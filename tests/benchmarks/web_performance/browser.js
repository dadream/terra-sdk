'use strict'

// All timestamps in this trace use the page's monotonic clock. Instrument only
// the benchmark instance; the measured Web release is the immutable public bundle.
window.bench = {ready:false}
void (async () => {
  const config = await (await fetch('/config')).json()
  const trace = config.trace
  let frameNumber=0, frameHandle
  const frameTimes=[]
  function nextFrame(time) {
    ++frameNumber;frameTimes.push(time);frameHandle=requestAnimationFrame(nextFrame)
  }
  frameHandle=requestAnimationFrame(nextFrame)
  const sdk = window.TerraWebSdk
  const canvas = document.querySelector('canvas')
  const sourceFor=id=>sdk.imagery.resolveImageryProfile(id,'',id,location.origin)
  const otherSource=config.source==='blue-marble'?'tianditu-img-c':'blue-marble'
  const imagery = sourceFor(config.variant==='switch-source'?otherSource:config.source)
  if (config.group === 'T') imagery.resolveTile = () => location.origin + '/solid.png'
  const viewer = await sdk.viewer.TerraViewer.create({canvas, mode:'globe', profile:'desktop', imagery,
    serviceOrigin:location.origin, workerUrl:config.execution === 'worker' ? '/terra_worker.js' : null,
    wasmUrl:'/terra_sdk.wasm', initialView:trace.view, viewport:trace.viewport, verticalFovRadians:trace.verticalFovRadians,
    ...(config.variant==='product-quality'?{}:{terrainPixelError:trace.terrainPixelError, imageryPixelError:trace.imageryPixelError})})
  const runtime = viewer.runtime, scene = runtime.scene, pipeline = scene.pipeline, nav = scene.navigation
  // Preserve the original source's anchor demand in native terrain selection.
  // Geometry binds only the immutable root pair when fine publication is disabled.
  if (config.group === 'T') scene.refineImagery = () => {}
  if (config.wheelDefault) {
    document.documentElement.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
  }
  const binding = sdk.viewer.bindInteraction(viewer,canvas,
    config.wheelDefault ? {wheelDefault:config.wheelDefault} : undefined)
  const gl = runtime.hal.gl
  const gpu = gl.getExtension('WEBGL_debug_renderer_info')
  const report = {config, environment:{userAgent:navigator.userAgent, dpr:devicePixelRatio,
    width:gl.drawingBufferWidth, height:gl.drawingBufferHeight, renderer:gpu && gl.getParameter(gpu.UNMASKED_RENDERER_WEBGL),
    webgl:gl.getParameter(gl.VERSION), schedulerPostTask:typeof window.scheduler?.postTask === 'function'},
    phases:[], cuts:[], frames:[], inputs:[], jobs:[], longTasks:[]}
  let lastSpec, lastInputView, appliedCount=0, phase='startup', lastChange, lastMotionAt
  const now = () => performance.now()
  if (config.profileActions) {
    report.actionTimes = {}
    function observe(owner, name, label) {
      const original = owner[name]
      if (typeof original !== 'function') return
      owner[name] = function (...args) {
        const key = label ? label(...args) : name
        const rows = report.actionTimes[phase] || (report.actionTimes[phase] = {})
        const row = rows[key] || (rows[key] = {calls:0, overBudget:0, totalMs:0, maximumMs:0})
        const start = now()
        try { return original.apply(this,args) }
        finally {
          const ms = now()-start
          ++row.calls
          if (ms>2.5) ++row.overBudget
          row.totalMs += ms
          row.maximumMs = Math.max(row.maximumMs,ms)
        }
      }
    }
    observe(pipeline,'advanceSurface',action=>action.kind)
    observe(pipeline,'advanceCore',action=>action.kind)
    for (const name of ['startDecode','start','prepareCpuAsset']) observe(pipeline,name)
    for (const name of ['getError','bufferData','texImage2D','generateMipmap','clientWaitSync','fenceSync'])
      observe(gl,name)
  }
  report.ticks=[]
  const clock=runtime.frameClock,tick=clock.tick.bind(clock)
  clock.tick=()=>{
    const start=now()
    try{return tick()}finally{report.ticks.push({phase,start,ms:now()-start})}
  }
  let arrivedAt
  const motionListener=viewer.on('cameramotion', event=>{
    if(event.mode==='idle' && event.progress===1) arrivedAt=now()
    if (event.mode === 'flying' && event.reason === 'started' && !event.waitingForSurface &&
        report.flightStarts?.[phase] === null) report.flightStarts[phase] = now()
  })
  report.backgroundTimers=[]
  traceTaskTimers(runtime.tasks.platform, report.backgroundTimers, () => phase, now)
  const frame = () => new Promise(requestAnimationFrame)
  const observer = new PerformanceObserver(list => {
    for (const item of list.getEntries()) report.longTasks.push({at:item.startTime,ms:item.duration})
  })
  observer.observe({type:'longtask',buffered:false})
  performance.setResourceTimingBufferSize(30000)
  const recordWheel = event => {
    lastInputView = runtime.camera.distance
    const rect=canvas.getBoundingClientRect()
    report.inputs.push({phase,x:event.clientX-rect.left,y:event.clientY-rect.top,time:event.timeStamp,arrival:now(),nextFrame:frameNumber+1,delta:event.deltaY,trusted:event.isTrusted})
  }
  canvas.addEventListener('wheel',recordWheel,{capture:true,passive:true})
  // Registered after the SDK listener. Observe cancellation without making
  // an otherwise passive canvas wait for the main thread.
  const policyReceipt = event => {
    const input = report.inputs.at(-1)
    input.cancelable = event.cancelable
    input.prevented = event.defaultPrevented
  }
  if (config.wheelDefault) canvas.addEventListener('wheel',policyReceipt,{passive:true})
  const recorder = config.recordGeometry ? window.geometryFixture.recorder(scene) : null
  let switchedAt,firstNewSourceCut
  let previousGeometry, focusSpec, focusFrame, focusMinimum, focusTexture
  const render = scene.render.bind(scene)
  scene.render = time => {
    const begin = now(), submitted = render(time), end = now()
    if (!submitted) return false
    const spec = pipeline.displayedCut.spec
    const view = runtime.camera
    if (lastInputView !== undefined && view.distance !== lastInputView) {
      while(appliedCount < report.inputs.length) {
        const input=report.inputs[appliedCount++]
        input.submitted=end;input.submittedFrame=frameNumber
      }
      lastInputView = undefined
    }
    if(recorder && previousGeometry!==spec.groundCapture) {
      recorder.snapshot(phase,end)
      previousGeometry=spec.groundCapture
    }
    if (lastSpec !== spec) {
      const levels = {}
      if(switchedAt!=null && spec.images===scene.images){
        const wrong=spec.draws.some(d=>[...d.bindings,...(d.previous||[])].some(b=>
          Number(b.texture.split('/')[1])!==scene.imageryVersion))
        if(wrong) report.wrongSource=true
        if(firstNewSourceCut==null) {firstNewSourceCut=end;report.firstNewSourceMs=end-switchedAt}
      }
      for (const draw of spec.draws) if(draw.visible) for (const b of draw.bindings) {
        const z = b.texture.split('/')[2]
        levels[z] = (levels[z] || 0) + 1
      }
      report.cuts.push({at:end,phase,id:spec.id,desired:nav.version,presented:spec.viewVersion,
        revision:spec.revision,draws:spec.draws.length,levels,imagerySSE:spec.imageryError,
        terrainThreshold:spec.achievedError,sourceLimited:spec.sourceLimited,tileLimited:spec.tileLimited})
      lastSpec = spec
    }
    let focusedDetailTexture
    if ((config.group === 'I' || config.group === 'J') && phase.startsWith('measure-') &&
        spec.imageryError === null && !pipeline.fading &&
        spec.viewVersion === nav.version && scene.previewVersion === nav.version) {
      const minimum = (config.route === 'W1' || config.route === 'W1X') && phase.endsWith('near') ? 4 : 1
      if (spec !== focusSpec || scene.frame !== focusFrame || minimum !== focusMinimum) {
        focusSpec = spec
        focusFrame = scene.frame
        focusMinimum = minimum
        focusTexture = window.focusedDetailTexture(scene, minimum)
      }
      focusedDetailTexture = focusTexture || undefined
    }
    report.frames.push({phase,begin,end,frameNumber,desired:nav.version,cut:spec.id,range:view.distance,
      longitude:view.longitudeDegrees,latitude:view.latitudeDegrees,yaw:view.yawRadians,fade:pipeline.fading,
      focusedDetailTexture})
    if (lastChange !== scene.snapshot) { lastMotionAt=end;lastChange=scene.snapshot }
    return true
  }
  // Capture the measured path from resource selection through GPU acceptance.
  for (const [owner,method] of [[pipeline,'request'],[pipeline,'requestImage'],[pipeline,'stageCut']]) {
    const original = owner[method].bind(owner)
    owner[method] = (...args) => {
      const start=now(), handle=original(...args), arg=args[0]
      if (method === 'stageCut' || arg.key?.startsWith('imagery/')) {
        const row={method,phase,start,key:arg.key || arg.id}
        report.jobs.push(row)
        handle.promise.then(()=>{row.end=now()}, e=>{row.end=now();row.error=e.name})
      }
      return handle
    }
  }
  function state() {
    const cut = pipeline.displayedCut?.spec
    const current = !!cut && cut.viewVersion===nav.version && scene.previewVersion===nav.version
    const threshold = runtime.budget.lodThreshold
    const terrain = current && Number.isFinite(cut.achievedError) && cut.achievedError <= threshold*1.001 && nav.phase==='settled'
    const image = current && Number.isFinite(cut.imageryError) && cut.imageryError <= scene.targetPixelError && !pipeline.fading
    return {current,terrain,image,phase:nav.phase,cut:cut?.id,ground:cut?.achievedError,threshold,
      imageError:cut?.imageryError,sourceLimited:cut?.sourceLimited,tileLimited:cut?.tileLimited,
      error:runtime.selection?.error?.message || nav.error?.message,imageFailure:runtime.selection?.phase==='imagery-limited',
      pending:!!scene.imageryWork}
  }
  async function settle(name,origin) {
    let begin=null, key=null, sample
    const start = now()
    let limitedFrom=null
    do {
      sample=state()
      if (/failed/.test(sample.phase)) break
      if(sample.current && (config.group==='I' || sample.terrain) && (config.group==='T' || sample.image) && !sample.pending) {
        if (key!==sample.cut || begin===null) { begin=now();key=sample.cut }
        if (now()-begin>=250) break
      } else {
        begin=null
        if (!sample.pending && (sample.phase==='limited' || sample.imageFailure)) break
        if (!sample.pending && sample.phase==='settled' && (sample.sourceLimited || sample.tileLimited) && !pipeline.fading) {
          if(limitedFrom===null || key!==sample.cut) { limitedFrom=now();key=sample.cut }
          if(now()-limitedFrom>=250) break
        } else limitedFrom=null
      }
      await frame()
    } while (now()-start<(config.recordGeometry?90000:30000))
    const ended=now()
    const projected=pipeline.displayedCut?.spec
    let topology=null
    if(projected) {
      const closed=projected.groundCapture.draws
      const membership=projected.draws.filter(d=>d.visible).map(d=>d.positions.split('/').slice(1,6).join('/')).sort().join('\n')
      const hash=await crypto.subtle.digest('SHA-256', new TextEncoder().encode(membership))
      topology={sha256:Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join(''),
        members:closed.length,visible:closed.filter(d=>d.visible).length,drawn:projected.draws.length,
        revision:projected.revision,projectedOnly:!!projected.viewRestricted}
    }
    const row={name,origin,finished:ended,topology,stableFromMs:begin===null?null:begin-origin,
      limitedFromMs:limitedFrom===null?null:limitedFrom-origin,
      stable:begin!==null && ended-begin>=250,state:sample,view:viewer.camera.getView(),
      diagnostics:viewer.diagnostics.snapshot(),memoryBudget:runtime.budget.maximumResourceBytes}
    if(config.group==='I') {
      const counter=row.diagnostics.navigation
      if(!report.initialTerrain) report.initialTerrain={exchanges:counter.exchanges,requests:counter.requests}
      if(counter.exchanges!==report.initialTerrain.exchanges || counter.requests!==report.initialTerrain.requests)
        throw Error('Imagery replay performed terrain work during measurement')
    }
    report.phases.push(row)
    return row
  }
  window.bench = {ready:true,config,report,
    async initial(){
      if(config.group==='I') {
        report.geometrySetup = []
        const mark = stage => report.geometrySetup.push({stage,at:now()})
        mark('waiting for roots')
        while(!nav.root) await frame()
        // Hold native terrain while the already verified archive is copied
        // into the browser. Resume only after installing the replay geometry.
        nav.pause()
        report.reference=[]
        report.geometry=await window.geometryFixture.replay(scene,report.reference,mark,config.rootMetricProof)
        viewer.camera.setView(trace.view)
      }
      if(config.variant==='cold-flight') return
      return settle('initial',now())
    },
    begin(name){
      report.priorAtomicMaxMs=Math.max(report.priorAtomicMaxMs||0,runtime.tasks.metrics.maximumAtomicMs)
      runtime.tasks.metrics.maximumAtomicMs=0
      phase=name;lastMotionAt=null
      if(config.variant==='switch-source' && name.endsWith('beijing-near')) {
        switchedAt=now();firstNewSourceCut=null
        viewer.imagery.setSource(sourceFor(config.source))
      }
      return now()
    },
    async wheelEnd(name) {
      const last=report.inputs.at(-1)
      if (!last || !last.trusted || last.phase!==name) throw Error('Missing trusted wheel delivery')
      if (config.wheelDefault) {
        const inputs = report.inputs.filter(input => input.phase === name)
        const allow = config.wheelDefault === 'allow'
        const delivered = inputs.every(input => typeof input.prevented === 'boolean')
        const matched = allow ? inputs.every(input => !input.prevented) :
          inputs.some(input => input.prevented) && inputs.every(input => !input.cancelable || input.prevented)
        if (!delivered || !matched) throw Error('Canvas wheel cancellation differs from requested policy')
      }
      await settle(name,last.time)
      if (config.wheelDefault) {
        const viewport = {x:scrollX,y:scrollY,scale:visualViewport.scale,dpr:devicePixelRatio}
        report.phases.at(-1).viewportAfterWheel = viewport
        if (viewport.x || viewport.y || viewport.scale !== 1 || viewport.dpr !== trace.viewport.devicePixelRatio)
          throw Error('Ordinary wheel input moved the host page')
      }
    },
    async motion(motion,index) {
      const start=now(), name=motion.name || 'reverse-'+index
      phase=name;arrivedAt=null
      if (!report.motionStart) report.motionStart = {}
      report.motionStart[name] = start
      if(motion.kind==='flight') {
        if (!report.flightStarts) report.flightStarts = {}
        report.flightStarts[name] = null
        const base=trace.view
        viewer.camera.flyTo(motion.coordinate,{path:motion.path,durationMs:motion.durationMs,
          rangeMeters:base.rangeMeters,tiltDegrees:base.tiltDegrees,headingDegrees:base.headingDegrees})
        if(config.variant==='reverse-flight' && index===0) {
          while(now()-start<motion.durationMs/2) await frame()
          if(viewer.motionController.state().mode==='idle') throw Error('Flight ended before reversal')
          const target=base.target
          viewer.camera.flyTo([target.longitudeDegrees,target.latitudeDegrees,target.heightMeters],{path:motion.path,
            durationMs:motion.durationMs,rangeMeters:base.rangeMeters,tiltDegrees:base.tiltDegrees,headingDegrees:base.headingDegrees})
          report.reversedAt=now()
        }
        do {await frame()} while(viewer.motionController.state().mode!=='idle' && now()-start<motion.durationMs*2+5000)
      } else if(motion.kind==='log-zoom') {
        const from=viewer.camera.getView(),target=motion.view.rangeMeters
        let last=-1
        do {
          await frame()
          const tick=Math.min(motion.samples,Math.floor((now()-start)/motion.durationMs*motion.samples))
          if(tick!==last) viewer.camera.setView({...from,rangeMeters:tick===motion.samples?target:
            from.rangeMeters*Math.pow(target/from.rangeMeters,tick/motion.samples)})
          last=tick
        } while(last<motion.samples)
      } else if(motion.kind==='oblique-reverse') {
        if (!report.requestedHeadings) report.requestedHeadings=[]
        let last=-1
        do {
          await frame()
          const tick=Math.min(motion.samples,Math.floor((now()-start)/motion.durationMs*motion.samples))
          if(tick!==last) {
            const view=TerraNavigationScenarios.reverseView(trace.view,motion.headingDegrees,tick/motion.samples)
            const request={phase,tick,yaw:view.headingDegrees*Math.PI/180,frameNumber,firstFrameIndex:report.frames.length}
            request.at=now()
            viewer.camera.setView(view)
            report.requestedHeadings.push(request)
          }
          last=tick
        } while(last<motion.samples)
      } else throw Error('Unexpected motion '+motion.kind)
      if(motion.kind==='flight' && !arrivedAt) throw Error('Flight did not report arrival')
      await settle(name,motion.kind==='flight'?arrivedAt:now())
    },
    async reset() {
      phase='warm-reset';if(config.variant==='switch-source') viewer.imagery.setSource(sourceFor(otherSource));viewer.camera.setView(trace.view);await settle(phase,now())
      viewer.diagnostics.reset()
    },
    mask(){return window.coverageMask(scene)},
    async saveGeometry(){if(recorder)report.geometry=await recorder.finish()},
    async close() {
      viewer.off('cameramotion',motionListener);canvas.removeEventListener('wheel',recordWheel,true)
      canvas.removeEventListener('wheel',policyReceipt)
      observer.disconnect();binding.destroy();cancelAnimationFrame(frameHandle);report.frameTimes=frameTimes
      report.transport=performance.getEntriesByType('resource').filter(e=>e.name.includes('/terra/v1/')).map(
        e=>({url:new URL(e.name).pathname,start:e.startTime,dns:e.domainLookupEnd-e.domainLookupStart,connect:e.connectEnd-e.connectStart,request:e.requestStart,firstByte:e.responseStart,end:e.responseEnd,bytes:e.encodedBodySize}))
      let timeout
      try {
        await Promise.race([viewer.destroy(),new Promise((_,reject)=>{
          timeout=setTimeout(()=>{
            report.cleanupTimeout={resources:pipeline.stats(),tasks:{...runtime.tasks.metrics},phase:nav.phase}
            reject(Error('SDK destruction exceeded 15 seconds'))
          },15000)
        })])
      } finally {clearTimeout(timeout)}
      const r=viewer.diagnostics.snapshot().resources
      report.cleanup={cpu:r.cpuBytes,gpu:r.gpuBytes,requests:r.physicalInFlight,core:r.coreDrained}
      return report
    }}
})().catch(e=>{window.bench.error=e.stack||String(e)})
