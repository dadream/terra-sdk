'use strict'

// A stateful, headed-size Web product regression. Unlike basic_operations,
// only the starting view is programmed; every following camera change uses
// trusted browser input, including reversal before previous work finishes.
const fs = require('fs'), path = require('path'), assert = require('assert')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const viewer = 'window.__terraProductDemo?.viewer'
const rangeClose = (a, b) => Math.abs(a - b) <= Math.max(.01, b * .000001)
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const poseKey = s => JSON.stringify(s.view)
module.exports = async ({evaluate, call, deadline}) => {
  const dir = process.env.TERRA_PRODUCT_CASE_DIR
  const pressure = path.basename(dir).includes('pressure')
  const report = {schema:'terra.interaction-sequence.v1', status:'failed', actions:[], pressure}
  const save = () => fs.writeFileSync(path.join(dir, 'case.json'), JSON.stringify(report, null, 2) + '\n')
  const sample = () => evaluate(`(() => {
    const v=${viewer}; if(!v) return null
    const r=v.runtime,s=r.scene,n=s.navigation,p=s.pipeline,c=p.displayedCut?.spec,st=v.getStatus()
    const d=v.diagnostics.snapshot(),q=st.renderer.quality
    return {at:performance.now(),view:v.camera.getView(),intent:r.requestedCamera,ground:r.cameraGround,
      pending:!!r.cameraGround?.pending,sampling:!!r.eyeGround.sampling,active:!!r.interactionActive,
      viewport:[r.budget.cssWidth,r.budget.cssHeight],source:s.adapter.source.id,
      current:st.scene.coverage.current,scene:st.scene,phase:n.phase,draws:p.lastDrawCount,
      cut:c?.id,root:p.displayedCut===p.rootCut,desired:n.version,presented:c?.viewVersion,preview:s.previewVersion,
      imageryWork:!!s.imageryWork,fading:!!p.fading,geometryTarget:q.geometryTargetComplete,
      sourceLimited:c?.sourceLimited,tileLimited:c?.tileLimited,anchorLimited:c?.anchorLimited,
      imageryError:q.resolvedMaxPixelError,target:q.targetPixelError,maximum:s.adapter.source.maximumLevel,
      capacity:st.resources.limitedByCapacity,capacityStops:d.navigation.capacityStops,
      capacityReason:st.resources.reason,navError:n.error?{code:n.error.code,message:n.error.message}:null,
      rootBridges:d.resources.rootBridges,fallbacks:d.resources.projectionFallbacks,
      gpu:d.resources.gpuBytes,geometry:d.resources.gpuGeometryBytes,textures:d.resources.gpuTextureBytes,
      feedbackGpu:d.resources.gpuFeedbackBytes,surfaceLimit:p.maximumSurfaceGpuBytes,
      inputBytes:p.inputBytes(),inputCapacity:p.inputCapacity(),coreArenaBytes:p.coreArenaBytes,
      cpuResidentBytes:p.cpuResidentBytes,surfaceMetricBytes:p.surfaceMetricBytes,
      stage:p.surfaceStage&&{id:p.surfaceStage.spec.id,state:p.surfaceStage.state,pending:p.surfaceStage.pending,
        tiles:p.surfaceStage.spec.tiles.size,atlases:p.surfaceStage.spec.resources.filter(r=>r.key.endsWith('/children')).length},
      physical:p.physicalInFlight,decodes:p.physicalDecodes,imageQueue:p.imageQueue.length,
      surfacePreparing:p.surfacePreparing,surfaceWorkBytes:p.surfaceWorkBytes,
      navigationDebug:{runner:!!n.runner,work:n.work?.handles.size,latest:n.latest,metrics:n.metrics,
        captures:d.resources.core?.lastCoreStats?.captures,coreJobs:p.coreEntries.size,coreQueued:p.coreQueue.length,
        corePhysical:p.corePhysicalJobs,continuation:p.coreContinuationBytes},
      cover:p.flightCut?{id:p.flightCut.spec.id,zoom:!!p.flightCut.zoomCover,
        camera:p.flightCut.spec.camera,resources:p.flightCut.spec.resources.length}:null,
      feedback:Object.fromEntries(Object.entries(d.resources).filter(([k])=>k.startsWith('imageryFeedback'))),
      limits:st.resources.limits,input:d.frameCoordinator.inputToSubmit,error:st.error}
  })()`)
  async function until(label, predicate, ms = 10000) {
    let s
    const end = Math.min(Date.now() + ms, deadline - 8000)
    do {
      s = await sample()
      if (s?.error) throw Error(label + ': ' + s.error)
      if (s && predicate(s)) return s
      await sleep(60)
    } while (Date.now() < end)
    throw Error(label + ': timeout; last=' + JSON.stringify(s))
  }
  const terminal = s => s.current && s.preview === s.desired && s.presented === s.desired &&
    !s.active && !s.pending && !s.imageryWork && !s.fading && (s.phase === 'settled' || pressure && s.phase === 'limited')
  const pressureStop = s => pressure && !s.active && !s.pending && !s.imageryWork && !s.fading &&
    s.phase === 'limited' && s.capacity && s.scene.coverage.available
  function quality(s) {
    assert(!s.error && s.current && !s.root && s.draws > 0, 'No current local surface')
    assert(s.gpu <= s.limits.gpu && s.geometry <= s.limits.geometry && s.textures <= s.limits.textures, 'GPU budget exceeded')
    assert(s.gpu-s.feedbackGpu<=s.surfaceLimit,'Surface consumed feedback reservation')
    if (pressure) return
    assert.strictEqual(s.feedback.imageryFeedbackRetirementTimeout||0,report.initial.feedback.imageryFeedbackRetirementTimeout||0,
      'Default GPU feedback spent its deadline retiring cached resources')
    assert(s.geometryTarget && !s.capacity, 'Default profile did not meet terrain target')
    assert(s.scene.limitationReasons.every(reason => reason === 'source-level'),
      'Avoidable quality limitation: ' + s.scene.limitationReasons.join(', '))
    assert(Number.isFinite(s.imageryError) && (s.imageryError <= s.target * 1.001 ||
      s.sourceLimited && !s.tileLimited && !s.anchorLimited), 'Imagery did not reach target or actual source limit')
    assert.strictEqual(s.rootBridges, report.initial.rootBridges, 'Default profile used a global root bridge')
    assert.strictEqual(s.capacityStops, report.initial.capacityStops, 'Default profile stopped for native capacity')
  }
  const point = (fx=.55, fy=.72) => evaluate(`(() => {
    const b=document.querySelector('canvas').getBoundingClientRect()
    return {x:b.x+b.width*${fx},y:b.y+b.height*${fy}}
  })()`)
  async function drag(p, dx, dy, right = false, hold = 0, steps = 5) {
    const button = right ? 'right' : 'left', buttons = right ? 2 : 1
    const move = (type,x,y,mask) => call('Input.dispatchMouseEvent',{type,x,y,button,buttons:mask,clickCount:1})
    await move('mousePressed',p.x,p.y,buttons)
    for(let i=1;i<=steps;++i) {
      await move('mouseMoved',p.x+dx*i/steps,p.y+dy*i/steps,buttons)
      await sleep(26)
    }
    if(hold) await sleep(hold)
    const stopped = hold ? await sample() : null
    await move('mouseReleased',p.x+dx,p.y+dy,0)
    return stopped
  }
  async function tilt(degrees, heading = 0) {
    return drag(await point(.55,.55), heading/.25, -degrees/.2, true, 0, 8)
  }
  const wheel = (p, deltaY) => call('Input.dispatchMouseEvent',{type:'mouseWheel',...p,deltaX:0,deltaY})
  const reference = p => evaluate(`(() => {
    const v=${viewer},r=v.runtime,b=document.querySelector('canvas').getBoundingClientRect()
    const ray=r.zoomReference(r.camera,{x:${p.x}-b.x,y:${p.y}-b.y})
    if(!ray) return null
    const q=ray.point,len=Math.hypot(...q),c=[Math.atan2(q[0],q[2])*180/Math.PI,Math.asin(q[1]/len)*180/Math.PI,len-Math.fround(r.manifest.radius)]
    return {coordinate:c,before:v.project(c),screen:{x:${p.x}-b.x,y:${p.y}-b.y}}
  })()`)
  const pixels = (identity=false) => evaluate(`window.panQualityOracle(${viewer}.runtime.scene,window.__sequenceAudit.submission,false,false,${identity})`)
  async function action(name, fn, {settle=true, change=true, witness=false, fixedRange=true, allowPressureStop=false}={}) {
    const row={name,before:await sample(),status:'failed'}
    report.actions.push(row)
    try {
      await fn(row)
      if(change) await until(name+' applied',s=>poseKey(s)!==poseKey(row.before) ||
        s.source!==row.before.source || s.intent?.tiltRadians!==row.before.intent?.tiltRadians,4000)
      row.immediate=await sample()
      row.after=settle?await until(name+' current',s=>terminal(s)||allowPressureStop&&pressureStop(s),12000):row.immediate
      row.elapsedMs=row.after.at-row.before.at
      if(fixedRange) assert(rangeClose(row.after.view.rangeMeters,row.before.view.rangeMeters), name+' changed orbit range')
      if(settle) {
        const lastInput = await evaluate('window.__sequenceAudit.events.at(-1)?.at')
        const elapsed=Math.max(0,row.after.at-(lastInput??row.before.at))
        if(!terminal(row.after)) {
          // Explicitly retain a real small-profile admission failure. Do
          // not label this as convergence or accept it in the default case.
          assert(allowPressureStop&&pressureStop(row.after)&&['gpu_capacity','core_capacity'].includes(row.after.navError?.code))
          row.pressureStopMs=elapsed
          row.within1500Ms=false
          row.status='pressure-limited'
          return row
        }
        quality(row.after)
        row.convergenceMs=elapsed
        // Bounded product recovery, not a replacement for the formal 1.5 s
        // hardware replay (the pixel oracle and samples are not timed there).
        assert(row.convergenceMs<=5000, name+' did not recover a current surface within 5 s')
        row.within1500Ms=row.convergenceMs<=1500
      }
      if(witness) {
        const spatial=!pressure&&settle&&['rapid-recovered','flatten-85','near-horizon','pullback-topdown'].includes(name)
        row.pixels=await pixels(spatial)
        const c=row.pixels.center
        assert(c.covered>0 && row.pixels.all.wrongSource===0,name+' wrong or missing actual submitted surface')
        if(row.after.view.tiltDegrees<=45.01) assert(c.covered>=c.pixels*.99,name+' central hole')
        if(!pressure) {
          assert((c.terrain[0]||0)<=c.covered*.05,name+' global terrain painted over local detail')
          assert((c.imagery[0]||0)<=c.covered*.05,name+' global imagery painted over local detail')
        }
        if(spatial)assert(row.after.scene.imagery.coherence?.coherent&&row.pixels.spatial?.coherent,
          name+' has a settled geographic imagery overlap')
      }
      row.status='completed'
      return row
    } finally {
      save()
      console.log(name,row.status,row.after?.view.tiltDegrees,row.after?.view.rangeMeters,row.after?.scene.limitationReasons,row.convergenceMs)
    }
  }
  async function pan(name,dx,dy,fx=.55,fy=.72) {
    const row=await action(name,async row=>{
      const p=await point(fx,fy)
      row.reference=await reference(p)
      assert(row.reference,'Pan must start over ground')
      assert(distance(row.reference.before,row.reference.screen)<=1,'Projected ground grab is not in CSS pixels')
      row.held=await drag(p,dx,dy,false,180)
    },{witness:true})
    const after=await evaluate(`${viewer}.project(${JSON.stringify(row.reference.coordinate)})`)
    row.anchorDrift=distance(after,{x:row.reference.before.x+dx,y:row.reference.before.y+dy})
    assert(row.anchorDrift<=(row.before.view.tiltDegrees>70?5:2),name+' grabbed point drifted '+row.anchorDrift+' px')
    const a=row.held.view.target,b=row.after.view.target
    assert(Math.hypot(a.longitudeDegrees-b.longitudeDegrees,a.latitudeDegrees-b.latitudeDegrees)<1e-8,name+' restarted stale inertia')
    save()
    return row
  }
  async function wheelPair(prefix, fx, fy) {
    const p=await point(fx,fy), ref=await reference(p)
    assert(ref,'Wheel must start over ground')
    assert(distance(ref.before,ref.screen)<=1,'Projected wheel anchor is not in CSS pixels')
    const a=await action(prefix+'-in',()=>wheel(p,-120),{fixedRange:false})
    assert(rangeClose(a.after.view.rangeMeters,a.before.view.rangeMeters*Math.exp(-.12)),'Wheel in did not change physical range')
    const b=await action(prefix+'-out',()=>wheel(p,120),{fixedRange:false,witness:true})
    assert(rangeClose(b.after.view.rangeMeters,a.before.view.rangeMeters),'Reciprocal wheel accumulated range')
    const after=await evaluate(`${viewer}.project(${JSON.stringify(ref.coordinate)})`)
    b.anchorDrift=distance(after,ref.before)
    assert(b.anchorDrift<=(a.before.view.tiltDegrees>70?5:2),'Reciprocal wheel drift '+b.anchorDrift+' px')
    save()
  }
  try {
    report.first=await until('initial map',s=>s.draws>0,30000)
    await evaluate(fs.readFileSync(path.join(__dirname,'pan_quality_oracle.js'),'utf8')+'\ntrue')
    await evaluate(`(() => {
      const v=${viewer},r=v.runtime,s=r.scene,p=s.pipeline,n=s.navigation,hal=p.renderHAL
      const audit=window.__sequenceAudit={active:false,frames:[],guards:[],events:[],feedback:[],plans:[],submission:null}
      if(${pressure}){
        const build=s.build.bind(s), stage=p.stageCut.bind(p)
        s.build=function*(...args){
          const spec=yield* build(...args)
          if(args[4]&&audit.plans.length<300){
            const e=args[11]?.unitErrors,slots=spec.draws?.map(d=>d.slot)||[]
            audit.plans.push({type:'build',id:spec.id,version:args[3],draws:slots.length,
              slotMax:Math.max(-1,...slots),count:e?.length,positive:e?.filter(n=>n>0).length,
              tiles:spec.tiles?.size,error:spec.imageryError,mixed:spec.mixedImageLevels})
          }
          return spec
        }
        p.stageCut=(spec,options)=>{
          if(audit.plans.length<300)audit.plans.push({type:'stage',id:spec.id,version:spec.viewVersion,
            tiles:spec.tiles.size,error:spec.imageryError,coherence:spec.imageryCoherence,
            atlases:spec.resources.filter(r=>r.key.endsWith('/children')).length})
          return stage(spec,options)
        }
      }
      const drawBatch=hal.drawBatch.bind(hal),render=s.render.bind(s),guard=r.guardCamera.bind(r)
      const metadata=new WeakMap()
      if(hal.measureImagery){
        const measure=hal.measureImagery.bind(hal)
        hal.measureImagery=async(...args)=>{
          const stats=()=>({gpu:p.gpuBytes,input:p.inputBytes(),inputCapacity:p.inputCapacity(),
            idle:p.idleGpuAssets?.size,cover:p.flightCut?.spec.id,
            counters:Object.fromEntries(Object.entries(p.surfaceMetrics).filter(([k])=>k.startsWith('imageryFeedback')))})
          const row={at:performance.now(),version:args[3],cacheOnly:!!args[4]?.cacheOnly,before:stats()}
          audit.feedback.push(row)
          try{const result=await measure(...args);row.measured=!!result;return result}
          catch(e){row.error=String(e);throw e}
          finally{row.end=performance.now();row.after=stats()}
        }
      }
      hal.drawBatch=(frame,offscreen)=>{
        const result=drawBatch(frame,offscreen)
        if(result&&!offscreen)audit.submission={...frame,draws:frame.draws.slice()}
        return result
      }
      r.guardCamera=function(c){
        const active=!c||c===r.camera,ret=guard(c)
        if(active&&audit.active)audit.guards.push({at:performance.now(),range:r.camera.distance,tilt:-r.camera.tiltRadians*180/Math.PI,
          intent:r.requestedCamera?.distance,ground:{...r.cameraGround}})
        return ret
      }
      s.render=function(time){
        const result=render(time)
        if(result&&audit.active&&audit.submission){
          const cut=p.displayedCut,root=p.rootCut,st=v.getStatus()
          for(const c of new Set([root,cut,p.lastPaintedCut])) if(c&&!metadata.has(c.resolved[0]))
            c.resolved.forEach((draw,i)=>metadata.set(draw,{root:c===root,level:Math.max(...c.spec.draws[i].bindings.map(b=>Number(b.texture.split('/')[2])))}))
          let detail=0,imagery=0
          for(const draw of audit.submission.draws){const m=metadata.get(draw);if(m){if(!m.root)++detail;imagery=Math.max(imagery,m.level)}}
          audit.frames.push({at:performance.now(),view:v.camera.getView(),cut:cut?.spec.id,detail,imagery,root:cut===root,
            desired:n.version,presented:cut?.spec.viewVersion,current:st.scene.coverage.current,
            reasons:st.scene.limitationReasons,source:cut?.spec.images.identity,rootSource:root?.spec.images.identity,draws:audit.submission.draws.length})
        }
        return result
      }
      for(const type of ['pointerdown','pointermove','pointerup','wheel'])document.querySelector('canvas').addEventListener(type,e=>{
        if(audit.active&&(type!=='pointermove'||e.buttons))audit.events.push({at:performance.now(),type,trusted:e.isTrusted,x:e.clientX,y:e.clientY,
          deltaY:e.deltaY,button:e.button,acceptedTilt:type==='pointerdown'?v.camera.getView().tiltDegrees:undefined})
      },{capture:true,passive:true})
      const terminalQuery=s.queryTerrain.bind(s);s.queryTerrain=(...args)=>{audit.terminalQueries=(audit.terminalQueries||0)+1;return terminalQuery(...args)}
      v.camera.setView({...v.camera.getView(),target:{longitudeDegrees:117.09897222222222,latitudeDegrees:36.20588888888889,heightMeters:0},
        rangeMeters:4202.3,headingDegrees:0,tiltDegrees:45})
      return true
    })()`)
    report.initial=await until('Taian at 4202.3 m',s=>rangeClose(s.view.rangeMeters,4202.3)&&terminal(s),30000)
    assert(report.initial.viewport[0]>=1600&&report.initial.viewport[1]>=800,'Actual viewport too small for the handoff regression')
    quality(report.initial)
    report.initialPixels=await pixels()
    await evaluate('window.__sequenceAudit.active=true;true')
    let lastPullbackTarget=45
    for(let i=0;i<3;++i) {
      await action('rapid-flatten-'+i,()=>tilt(40),{settle:false})
      const pull=await action('rapid-pullback-'+i,()=>tilt(-40),{settle:false})
      if(pressure){
        // The smaller profile can still reach a represented terrain limit.
        // A new pullback spends its 40 degrees from the accepted pose at
        // actual pointerdown, never from the unaccepted flatten request.
        const start=await evaluate("window.__sequenceAudit.events.findLast(e=>e.type==='pointerdown'&&e.button===2)?.acceptedTilt")
        assert(Number.isFinite(start),'Missing accepted orbit gesture origin')
        lastPullbackTarget=Math.max(0,start-40)
        pull.acceptedGestureOrigin=start
        pull.expectedTilt=lastPullbackTarget
        assert(Math.abs(pull.after.view.tiltDegrees-lastPullbackTarget)<.01,'Pressure pullback retained unaccepted tilt debt')
        save()
      }
    }
    const reverse=await action('rapid-recovered',async()=>{}, {change:false,witness:true,allowPressureStop:pressure})
    assert(Math.abs(reverse.after.view.tiltDegrees-lastPullbackTarget)<.01,'Rapid reversal retained hidden tilt debt')
    assert(rangeClose(reverse.after.view.rangeMeters,4202.3),'Repeated flattening ratcheted the orbit range')
    const warm=await action('flatten-85',()=>tilt(pressure?85-reverse.after.view.tiltDegrees:40),{witness:true,allowPressureStop:pressure})
    if(!pressure)assert(Math.abs(warm.after.view.tiltDegrees-85)<.01,'Warm flatten did not reach 85 degrees')
    if(!pressure) {
      await pan('oblique-horizontal',35,0)
      await pan('oblique-horizontal-reverse',-35,0)
      await pan('oblique-vertical',0,24)
      await pan('oblique-vertical-reverse',0,-24)
      await pan('oblique-diagonal',18,12)
      await pan('oblique-diagonal-reverse',-18,-12)
      await wheelPair('oblique-wheel',.55,.70)
      const edge=await action('near-horizon',()=>tilt(4.5),{witness:true})
      assert(edge.after.view.tiltDegrees>=85 && edge.after.view.tiltDegrees<=89.5,'Unexpected near-horizon tilt')
      if(Number.isFinite(edge.after.ground.minimumEyeHeightMeters))
        assert(edge.after.ground.eyeHeightMeters+.01>=edge.after.ground.minimumEyeHeightMeters,'Accepted eye violated resident ground floor')
      // The optional current-representation sample must also reconcile an
      // actual low eye after geometry publication, not just report a floor.
      await until('resident eye sample drained',s=>!s.sampling&&s.current,5000)
      edge.residentEye=await evaluate(`(async()=>{const v=${viewer},r=v.runtime,p=r.scene.snapshot.cameraPosition
        const length=Math.hypot(...p),lon=Math.atan2(p[0],p[2])*180/Math.PI,lat=Math.asin(p[1]/length)*180/Math.PI
        const sample=await v.sampleTerrain([lon,lat]);return {sample,height:length-r.manifest.radius,clearance:r.cameraGround.minimumClearanceMeters}})()`)
      if(edge.residentEye.sample.status==='available')
        assert(edge.residentEye.height+.1>=edge.residentEye.sample.heightMeters+edge.residentEye.clearance,
          'Eye penetrated the sampled resident ground after reconciliation')
      save()
    }
    const beforePullback=await sample()
    if(pressure) {
      assert(report.initial.capacity||report.actions.some(a=>a.status==='pressure-limited'||a.after?.capacity||a.after?.scene?.status==='capacity-limited'),'Pressure case did not exercise capacity')
      const recovered=await action('pressure-recovery-topdown-zoom-out',async()=>{
        await tilt(-89.5)
        const p=await point(.5,.5);for(let i=0;i<6;++i){await wheel(p,220);await sleep(70)}
      },{fixedRange:false,witness:true})
      assert(recovered.after.current&&recovered.after.view.rangeMeters>3*4202.3&&recovered.after.view.tiltDegrees<.01,'Pressure mode remained on old view')
      await pan('pressure-recovered-pan',24,14,.65,.65)
    } else {
      const pull=await action('pullback-45',()=>tilt(45+beforePullback.intent.tiltRadians*180/Math.PI),{witness:true})
      assert(Math.abs(pull.after.view.tiltDegrees-45)<.01,'Pullback did not respond at the safety limit')
      await pan('mid-tilt-diagonal',24,-18,.72,.66)
      await action('pullback-topdown',()=>tilt(-45),{witness:true})
      await pan('topdown-horizontal',30,0,.71,.62)
      await pan('topdown-vertical',0,-24,.31,.7)
      await pan('topdown-diagonal',-24,20,.69,.64)
      await wheelPair('topdown-wheel',.72,.42)
      // Start the next gesture before the wheel idle timer has expired.
      const mixed=await action('mixed-wheel-pan-flatten',async()=>{
        const p=await point(.61,.68)
        await wheel(p,-120)
        await drag(p,-18,15,false,160,3)
        await tilt(45,12)
      },{fixedRange:false,witness:true})
      assert(rangeClose(mixed.after.view.rangeMeters,mixed.before.view.rangeMeters*Math.exp(-.12)),'Gesture switch lost wheel input')
      assert(Math.abs(mixed.after.view.tiltDegrees-45)<.01,'Mixed gesture lost orientation')
      await action('mixed-pullback-wheel-reverse',async()=>{
        await tilt(-45,-12)
        await wheel(await point(.61,.68),120)
      },{fixedRange:false,witness:true})
      assert(rangeClose(report.actions.at(-1).after.view.rangeMeters,mixed.before.view.rangeMeters),'Mixed reversal accumulated range')
    }
    report.final=await sample()
    report.trace=await evaluate('(({frames,guards,events,feedback,plans})=>({frames,guards,events,feedback,plans}))(window.__sequenceAudit)')
    assert(report.trace.events.length>0&&report.trace.events.every(e=>e.trusted),'No trusted real-input trace')
    assert(report.trace.frames.length>0&&report.trace.frames.every(f=>f.draws>0&&f.source===f.rootSource),'Missing frame or mixed source generations')
    if(!pressure) {
      assert(report.trace.frames.every(f=>f.detail>0&&f.imagery>0),'A submitted interaction frame discarded local detail')
      assert(report.trace.guards.every(g=>Number.isFinite(g.range)&&Number.isFinite(g.tilt)),'Invalid camera pose')
      assert(report.trace.frames.every(f=>f.current||!f.reasons.some(r=>r==='imagery-budget'||r==='geometry-anchor-limit'||r==='source-level')),'Old imagery limitation leaked into a new view')
    }
    assert.equal(await evaluate('window.__sequenceAudit.terminalQueries||0'),0,'Browse sequence invoked independent height proof')
    report.status='passed'
  } catch(error) {
    report.error=String(error)
    if(report.actions.length&&report.actions.at(-1).status==='failed')report.actions.at(-1).error=report.error
  } finally {
    try {
      if(!report.trace)report.trace=await evaluate('window.__sequenceAudit?(({frames,guards,events,feedback,plans})=>({frames,guards,events,feedback,plans}))(window.__sequenceAudit):null')
      report.cleanup=await evaluate(`(async()=>{
        const v=${viewer};if(!v)throw Error('Viewer not available')
        if(window.__sequenceAudit)window.__sequenceAudit.active=false
        window.__terraProductDemo.destroy();await v.destroy()
        const d=v.diagnostics.snapshot().resources
        return {cpu:d.cpuBytes,gpu:d.gpuBytes,requests:d.physicalInFlight,core:d.coreDrained}
      })()`)
      assert.deepStrictEqual(report.cleanup,{cpu:0,gpu:0,requests:0,core:true})
    } catch(error) {report.status='failed';report.cleanupError=String(error)}
    save()
    await evaluate('document.documentElement.dataset.terraEvidenceStatus='+JSON.stringify(report.status))
  }
}
