'use strict'

void (async()=>{
  const sdk=window.TerraWebSdk, report={schema:'terra.lightweight-b2.v1',status:'running',cases:[],cleanup:false}, owners=[]
  const tracing=new URL(location.href).searchParams.get('trace')==='1'
  const writeReport=()=>{ document.getElementById('report').textContent=JSON.stringify(report) }
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const json=async name=>(await fetch(name)).json()
  const same=(a,b)=>a&&b&&['headingDegrees','rangeMeters','tiltDegrees'].every(k=>Math.abs(a[k]-b[k])<1e-5) &&
    Object.keys(b.target).every(k=>Math.abs(a.target[k]-b.target[k])<1e-4)
  async function auditTiles(scene) {
    const plan=scene.pipeline.displayedCut, spec=plan.spec, visible=window.coverageMask(scene,true)
    const candidates=new Set(), supported=new Set(), drawn=new Set(), visibleKeys=[]
    const adapter=scene.adapter, {quadrantBinding}=window.tileAudit.scene
    const captured=new Map(spec.groundCapture.draws.map(d=>[[d.level,...d.id,d.fragment,d.heightRevision].join('/'),d]))
    let aboveTarget=0, actualMax=0
    for(const [i,draw] of spec.draws.entries()) {
      if(!scene.frame.visible(draw))continue
      const fragment=captured.get(draw.positions.split('/').slice(1,7).join('/'))
      if(!fragment)throw Error('Displayed geometry did not match its numeric capture')
      const metric=scene.pipeline.geometryMetric(scene.source,draw.positions)
      for(let q=0;q<4;++q) {
        const bound=level=>quadrantBinding(adapter,fragment,q,level)
        const unit=window.tileAudit.metric.projectedTexelBound(metric,q,fragment.origin,scene.snapshot,scene.view,{uvScale:1},adapter.source.tile_size)
        let level=0, tile=bound(0)
        while(unit>scene.targetPixelError*tile.uvScale && level<Math.min(fragment.anchor[0]+adapter.levelOffset+1,adapter.source.maximum_level))tile=bound(++level)
        const key=[tile.resource.level,tile.resource.row,tile.resource.column].join('/')
        candidates.add(key)
        if(visible.has(i*4+q)) {
          visibleKeys.push([fragment.level,...fragment.id,fragment.fragment,q].join('/'))
          supported.add(key);drawn.add(draw.bindings[q].texture)
          const error=unit/draw.bindings[q].rect[0]
          actualMax=Math.max(actualMax,error)
          if(error>scene.targetPixelError)++aboveTarget
        }
      }
    }
    const members=spec.draws.filter(d=>d.visible).map(d=>d.positions.split('/').slice(1,6).join('/')).sort().join('\n')
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(members))
    const topologySha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
    return {topologySha256,totalMembers:spec.draws.length,visibleQuadrants:visible.size,desiredTiles:candidates.size,
      visibleDesiredTiles:supported.size,visibleDrawnTiles:drawn.size,aboveTarget,actualMax,visibleKeys}
  }
  try {
    if(tracing){
      report.rendererTraceRequested=true
      await new Promise(resolve=>{window.startB2TraceReplay=resolve})
      delete window.startB2TraceReplay
    }
    const {config,dataset,options}=await json('case.json'), catalogue=await json('terrain.json')
    const payload=await (await fetch('terrain.bin')).arrayBuffer()
    const terrainOnly=options.b2TerrainOnly === true
    dataset.textures[0].url_template=location.origin+'/tile.png?z={z}&x={x}&y={y}'
    report.release=await json('candidate.json');report.configuration=config
    report.group=terrainOnly ? 'T' : 'J'
    report.postFlightLimitMs=terrainOnly ? 1000 : 1500
    report.atomicLimitMs=2.5
    report.observationMs=options.b2ObservationMs ?? config.acceptanceMs
    report.imagery='B1 local 256-pixel tile'
    for(const execution of ['direct','worker']) {
      performance.setResourceTimingBufferSize(4096)
      performance.clearResourceTimings()
      const canvas=document.createElement('canvas');document.body.prepend(canvas)
      const terrain=window.TerraNavigationTerrain.create(catalogue,payload,sdk.common.fnv1a64)
      const request=options.terrainUpstream ? input=>{
        const match=/\/(root|detail)\/(-?\d+)\/(-?\d+)\/(-?\d+)$/.exec(new URL(input.url).pathname)
        if(!match)throw Error('Unexpected acquisition record')
        const control=new AbortController()
        return {abort:()=>control.abort(),supportsPhysicalAbort:true,promise:fetch('/capture/'+match.slice(1).join('/'),{signal:control.signal})
          .then(async reply=>({statusCode:reply.status,data:await reply.arrayBuffer(),header:{}}))}
      } : terrain.request
      report.acquisition=Boolean(options.terrainUpstream)
      report.fixture={sha256:catalogue.sha256,originalSha256:catalogue.originalSha256||catalogue.sha256,count:catalogue.count}
      const row={execution,phases:[],diagnostics:[],blankSamples:0,coveredOnce:false};report.cases.push(row)
      let viewer, traceFrame, tracePhase
      try {
        viewer=await sdk.viewer.TerraViewer.create({mode:'globe',dataset,canvas,profile:'desktop',serviceOrigin:'https://terrain.example',
          request,wasmUrl:'terra_batch.wasm',workerUrl:execution==='worker'?'public-worker.js':null,
          initialView:config.view,viewport:config.viewport,verticalFovRadians:config.verticalFovRadians,
          terrainPixelError:config.terrainPixelError,imageryPixelError:config.imageryPixelError,
          onDiagnostic:(phase,detail)=>row.diagnostics.push({ms:performance.now(),phase,...detail})})
        const gl=canvas.getContext('webgl2'), debug=gl && gl.getExtension('WEBGL_debug_renderer_info')
        const hal=viewer.runtime.hal, check=hal.uploadError
        row.slowChecks=[]
        hal.uploadError=function(...args){
          const at=performance.now()
          try{return check.apply(this,args)}finally{
            const ms=performance.now()-at
            if(ms>1&&row.slowChecks.length<24)row.slowChecks.push({at,ms,age:at-hal.lastDrawAt,
              active:!!viewer.runtime.tasks.workPriority,group:hal.uploadGroup?.count,
              buffers:!!hal.uploadGroup?.hasBuffers,draw:hal.drawVersion,upload:hal.uploadGroup?.drawVersion})
          }
        }
        if(debug)row.renderer=gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
        if(tracing){
          const trace=row.rendererTrace={frameTimes:[],frames:[],phases:[],motionStart:{},slowSteps:[]}
          if(execution==='direct' && new URL(location.href).searchParams.get('coldTrace')==='1'){
            // Diagnostic runs only. Attribute the first few slow control
            // calls, without logging request contents or individual tiles.
            const core=viewer.runtime.core.core
            trace.cold=[]
            trace.coldUploads=[]
            for(const method of ['startFence','complete','uploadError']){
              const original=hal[method]
              hal[method]=function(...args){
                if(this.drawVersion||trace.coldUploads.length>=48)delete this[method]
                else trace.coldUploads.push({method,at:performance.now(),display:document.timeline.currentTime,
                  waiting:this.completions.size,group:this.uploadGroup?.count,buffers:this.uploadGroup?.hasBuffers})
                return original.apply(this,args)
              }
            }
            for(const method of ['step','setCamera','submitRecords','readRequests','stats','cameraSnapshot','beginCut','captureCut']){
              const fn=core[method]
              let n=0
              core[method]=function(...args){
                const start=performance.now(), bytes=this.memory.buffer.byteLength
                const result=fn.apply(this,args), end=performance.now()
                if(++n===64)delete this[method]
                if(end-start>.4 && trace.cold.length<40)
                  trace.cold.push({method,n,end,ms:end-start,growth:this.memory.buffer.byteLength-bytes})
                return result
              }
            }
          }
          const tasks=viewer.runtime.tasks, record=tasks.recordAtomic
          tasks.recordAtomic=function(ms,operation){
            if(ms>2 && trace.slowSteps.length<32)
              trace.slowSteps.push({end:performance.now(),ms,operation,phase:tracePhase})
            return record.call(this,ms,operation)
          }
          const onFrame=time=>{
            trace.frameTimes.push(time)
            traceFrame=requestAnimationFrame(onFrame)
          }
          traceFrame=requestAnimationFrame(onFrame)
          const scene=viewer.runtime.scene, render=scene.render.bind(scene)
          scene.render=time=>{
            const begin=performance.now(), submitted=render(time)
            if(submitted && tracePhase)trace.frames.push({phase:tracePhase,begin,end:performance.now()})
            return submitted
          }
        }
        // Keep the image source's native anchor policy and the root coverage,
        // while measuring terrain publication without fine imagery work.
        if(terrainOnly)viewer.runtime.scene.refineImagery=()=>{}
        const flightNames=['frame','submit','continuousInterval']
        const flightSeries=viewer.runtime.frameClock.metrics
        for(const name of flightNames)flightSeries[name].samples=new Float64Array(4096)
        const flightTimings=row.flightTimings=[]
        const flightCounts=()=>flightNames.map(name=>flightSeries[name].count)
        owners.push(viewer);viewer.diagnostics.reset()
        function observe() {
          const s=viewer.getStatus()
          if(s.scene.coverage.available)row.coveredOnce=true
          else if(row.coveredOnce)++row.blankSamples
          return s
        }
        async function settle(name,view,start=performance.now()) {
          const transitions=[],progress=[]
          let from=null, state, previous
          do {
            state=observe()
            const {terrain,imagery,waitingReasons,limitationReasons}=state.scene
            if(name==='after-flight' && progress.length<80) {
              const s=viewer.runtime.scene,p=s.pipeline,h=p.renderHAL
              progress.push({ms:Math.round(performance.now()-start),stage:p.surfaceStage?.state,
                view:s.navigation.version,stagingView:p.surfaceStage?.spec.viewVersion,continuous:!!s.navigation._ct,
                phase:s.navigation.phase,requested:s.navigation.requested,running:!!s.navigation.runner,
                working:!!s.navigation.work,retarget:!!s.navigation._tu,acceptsRetarget:!!s.navigation._ac,
                waitingForCapture:s.navigation.waitingForCapture,releases:s.navigation.releaseSerial,
                displayedView:s.navigation.displayVersion,preparedView:s.navigation.preparedVersion,
                captures:p.core?.captures?.size,fetching:s.navigation._ap?.inFlight.size,
                coreCaptures:p.core?.lastCoreStats?.captures,hasDisplay:!!s.navigation.display,
                retries:s.navigation.metrics.restarts,revision:s.navigation.latest?.revision,
                corePending:s.navigation.latest?.workPending,inputs:s.navigation.latest?.pendingInputs,
                geometry:p.gpuBytes-p.gpuTextureBytes-p.gpuFeedbackBytes,
                audit:!!p.surfaceStage?.audit,evict:p.surfaceStage?.admission?.eviction.length,
                retiring:p.surfacePendingRetirements,retireQueue:p.surfaceRetirements.length,
                evicted:p.surfaceMetrics.geometryCacheEvictions,
                cuts:p.surfaceMetrics.cutsPublished,preparing:p.surfacePreparing,
                textures:p.surfaceMetrics.progressiveImageryCuts||0,queued:p._pw.length,
                draws:h.drawVersion,uploads:h.metrics.uploads,validations:h.metrics.validationQueries,
                pendingGroup:h.uploadGroup?.count||0,exchanges:s.navigation.metrics.exchanges})
            }
            const key=JSON.stringify([terrain.targetMet,imagery.targetMet,waitingReasons,limitationReasons])
            if(key!==previous) {
              transitions.push({ms:performance.now()-start,terrain:terrain.targetMet,imagery:imagery.targetMet,
                waitingReasons,limitationReasons})
              previous=key
            }
            if(state.error || state.resources.limitedByCapacity)break
            const ready=terrainOnly ? terrain.targetMet && state.scene.coverage.current : state.scene.ready
            if(ready && same(state.view,view)){
              if(from===null)from=performance.now()
              if(performance.now()-from>=config.stableMs)break
            } else from=null
            await wait(100)
          }while(performance.now()-start<report.observationMs)
          row.phases.push({name,ms:performance.now()-start,stableFromMs:from===null?null:from-start,ready:from!==null&&performance.now()-from>=config.stableMs,
            transitions,progress,tileAudit:window.tileAudit?await auditTiles(viewer.runtime.scene):undefined,
            endpoint:same(state.view,view),scene:state.scene,terrain:state.resources,profile:state.profile})
          writeReport()
        }
        await settle('initial',config.view)
        for(const leg of window.TerraNavigationAcceptance.legs(config)) {
          const target=leg.view.target,motion=leg.motion
          if(motion.kind!=='direct-flight')throw Error('Expected frozen B1 direct flight')
          let arrived, endCounts
          const startCounts=flightCounts()
          const onArrival=state=>{
            if(state.reason==='flying_complete'){
              arrived=performance.now()
              if(tracing){
                row.rendererTrace.phases.push({name:tracePhase,origin:arrived})
                tracePhase=undefined
              }
              // The arrival event precedes its frame submission.
              queueMicrotask(()=>{endCounts=flightCounts()})
            }
          }
          viewer.on('cameramotion',onArrival)
          try {
            if(tracing){
              tracePhase='measure-b2-'+leg.index
              row.rendererTrace.motionStart[tracePhase]=performance.now()
            }
            viewer.camera.flyTo([target.longitudeDegrees,target.latitudeDegrees,target.heightMeters],{path:'direct',
              durationMs:motion.durationMs,headingDegrees:leg.view.headingDegrees,rangeMeters:leg.view.rangeMeters,tiltDegrees:leg.view.tiltDegrees})
            const deadline=performance.now()+motion.durationMs+1500
            while(arrived===undefined && performance.now()<deadline){observe();await wait(100)}
            if(arrived===undefined)throw Error('Frozen B2 flight did not arrive')
          } finally { viewer.off('cameramotion',onArrival) }
          await settle('after-flight',leg.view,arrived)
          flightTimings.push(Object.fromEntries(flightNames.map((name,index)=>{
            const series=flightSeries[name], start=startCounts[index], count=endCounts[index]-start
            const complete=count>0 && series.count-start<=series.samples.length
            const values=complete?Array.from({length:count},(_,i)=>series.samples[(start+i)%series.samples.length]).sort((a,b)=>a-b):[]
            const percentile=p=>values[Math.ceil(p*values.length)-1]??null
            return [name,{count,complete,p95Ms:percentile(.95),p99Ms:percentile(.99),
              over50Ms:values.filter(ms=>ms>50).length}]
          })))
        }
        const metrics=viewer.diagnostics.snapshot(),timing=metrics.frameCoordinator
        // Capture timing only after the measured phases. Include connection
        // setup separately so loopback stalls can be identified in the trace.
        const tiles=performance.getEntriesByType('resource').filter(e=>e.name.includes('/tile.png?'))
        row.textureNetwork={count:tiles.length,slowest:tiles.sort((a,b)=>b.duration-a.duration).slice(0,5).map(e=>({
          at:e.startTime,ms:e.duration,queueMs:e.requestStart-e.startTime,
          connectMs:e.connectEnd-e.connectStart,responseMs:e.responseStart-e.requestStart
        }))}
        Object.assign(row,{submit:timing.submit,frame:timing.frame,interval:timing.continuousInterval,
          atomic:metrics.tasks,resources:metrics.resources,records:terrain.stats()})
        const frameLimitMs=execution==='direct'?12:8
        row.accepted=!report.acquisition&&!row.records.missingKeys.length&&row.phases.every(p=>p.ready&&p.endpoint&&p.scene.terrain.targetMet&&(terrainOnly||p.scene.imagery.targetMet)&&
          (p.name==='initial'||p.stableFromMs<=report.postFlightLimitMs))&&row.coveredOnce&&!row.blankSamples&&
          Number.isFinite(metrics.tasks.maximumAtomicMs)&&metrics.tasks.maximumAtomicMs<=report.atomicLimitMs&&
          (metrics.tasks.lifetimeMaximumAtomicMs??metrics.tasks.maximumAtomicMs)<=report.atomicLimitMs&&
          timing.submit.count>0&&timing.submit.p95Ms<=frameLimitMs&&timing.frame.p95Ms<=frameLimitMs&&timing.frame.p99Ms<=12&&
          timing.frame.over50Ms===0&&timing.continuousInterval.over50Ms===0&&
          flightTimings.every(flight=>flight.frame.complete&&flight.submit.complete&&flight.continuousInterval.complete&&
            flight.submit.p95Ms<=frameLimitMs&&flight.frame.p95Ms<=frameLimitMs&&flight.frame.p99Ms<=12&&
            flight.frame.over50Ms===0&&flight.continuousInterval.over50Ms===0)
      }catch(error){row.error=error.stack||String(error);row.accepted=false}
      finally{
        if(tracing)cancelAnimationFrame(traceFrame)
        if(viewer)await viewer.destroy()
        canvas.remove()
      }
    }
    report.status=report.cases.every(c=>c.accepted)?'passed':'failed'
  }catch(error){report.status='failed';report.error=error.stack||String(error)}
  finally{
    try{for(const owner of owners)await owner.destroy();report.cleanup=owners.every(o=>o.diagnostics.snapshot().resources.coreDrained)}
    catch(error){report.status='failed';report.cleanupError=String(error)}
    writeReport();document.documentElement.dataset.terraStatus=report.status
    document.title='terra-lightweight-'+report.status
  }
})()
