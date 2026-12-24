'use strict'

// Product interruption contract: real mouse input continues while numeric
// resident surface sampling and real decode/upload work are delayed.
const fs=require('fs'),path=require('path'),assert=require('assert')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const viewer='window.__terraProductDemo?.viewer'
const close=(a,b,t=.00001)=>Math.abs(a-b)<=Math.max(t,Math.abs(b)*1e-8)
module.exports=async({evaluate,call,deadline})=>{
 const dir=process.env.TERRA_PRODUCT_CASE_DIR
 const report={schema:'terra.interaction-interrupt.v1',status:'failed',actions:[],samples:[]}
 const save=()=>fs.writeFileSync(path.join(dir,'case.json'),JSON.stringify(report,null,2)+'\n')
 const sample=()=>evaluate(`(()=>{
  const v=${viewer};if(!v)return null
  const r=v.runtime,s=r.scene,n=s.navigation,p=s.pipeline,c=p.displayedCut?.spec,d=v.diagnostics.snapshot(),st=v.getStatus()
  return {at:performance.now(),view:v.camera.getView(),intent:r.requestedCamera,ground:r.cameraGround,
    pending:!!r.cameraGround?.pending,sampling:!!r.eyeGround.sampling,
    scene:st.scene,source:s.adapter.source.id,active:r.interactionActive,phase:n.phase,desired:n.version,
    presented:c?.viewVersion,preview:s.previewVersion,cut:c?.id,draws:p.lastDrawCount,root:p.displayedCut===p.rootCut,
    tiles:c?.tiles?.size,imageryError:c?.imageryError,imageryWork:!!s.imageryWork,fading:!!p.fading,
    poolInFlight:s.poolSlots?s.poolSlots.size:0,
    fineWaves:d.resources.progressiveImageryCuts||0,rootBridges:d.resources.rootBridges,capacityStops:d.navigation.capacityStops,
    physical:p.physicalInFlight,inputBytes:p.inputBytes(),inputCapacity:p.inputCapacity(),
    geometry:d.resources.gpuGeometryBytes,textures:d.resources.gpuTextureBytes,gpu:d.resources.gpuBytes,
    limits:st.resources.limits,terrainRequests:st.terrain,imageryRequests:st.renderer.textures,
    stage:p.surfaceStage?{id:p.surfaceStage.spec.id,version:p.surfaceStage.spec.viewVersion,state:p.surfaceStage.state,
      pending:p.surfaceStage.pending,coherence:p.surfaceStage.spec.imageryCoherence}:
      (s.imageryWork&&s.poolSlots?.size?{id:'pool-'+n.version,version:n.version,state:'preparing',
        pending:s.poolSlots.size,coherence:s.settledImagery?.settled?.coherence}:null),
    error:st.error}
 })()`)
 async function until(label,test,ms){
  let s;const end=Math.min(Date.now()+ms,deadline-12000)
  do{s=await sample();if(s?.error)throw Error(s.error)
    if(s&&report.samples.length<1500)report.samples.push({label,at:s.at,physical:s.physical,inputBytes:s.inputBytes,inputCapacity:s.inputCapacity,
      terrain:s.terrainRequests,imagery:s.imageryRequests,stage:s.stage,waves:s.fineWaves})
    if(s&&test(s))return s;await sleep(65)}while(Date.now()<end)
  throw Error(label+' timeout: '+JSON.stringify(s&&{view:s.view,ground:s.ground,scene:s.scene,stage:s.stage,fineWaves:s.fineWaves}))
 }
 const current=s=>s.scene.coverage.current&&s.presented===s.desired&&s.preview===s.desired
 const terminal=s=>current(s)&&s.phase==='settled'&&!s.pending&&!s.active&&!s.imageryWork&&!s.fading
 const point=(x=.62,y=.69)=>evaluate(`(()=>{const b=document.querySelector('canvas').getBoundingClientRect();return {x:b.x+b.width*${x},y:b.y+b.height*${y}}})()`)
 async function wheel(delta,count){const p=await point();for(let i=0;i<count;i++){await call('Input.dispatchMouseEvent',{type:'mouseWheel',...p,deltaX:0,deltaY:delta});await sleep(30)}}
 async function drag(dx,dy,right=false){
  const p=await point(right?.55:.60,right?.55:.72),button=right?'right':'left',buttons=right?2:1
  const send=(type,x,y,mask)=>call('Input.dispatchMouseEvent',{type,x,y,button,buttons:mask,clickCount:1})
  await send('mousePressed',p.x,p.y,buttons)
  for(let i=1;i<=6;i++){await send('mouseMoved',p.x+dx*i/6,p.y+dy*i/6,buttons);await sleep(22)}
  if(!right)await sleep(160)
  await send('mouseReleased',p.x+dx,p.y+dy,0)
 }
 async function action(name,fn){
  const row={name,before:await sample()};report.actions.push(row)
  await fn();await sleep(70);row.after=await sample();save()
  console.log(name,row.before.view.rangeMeters,'->',row.after.view.rangeMeters,row.before.view.tiltDegrees,'->',row.after.view.tiltDegrees,
   row.after.scene.status,row.after.pending,'waves',row.after.fineWaves)
  return row
 }
 function fixedAxes(row){
  assert(close(row.after.view.rangeMeters,row.before.view.rangeMeters),row.name+' changed range')
  assert(close(row.after.view.tiltDegrees,row.before.view.tiltDegrees),row.name+' changed tilt')
  const a=row.before.view.target,b=row.after.view.target
  assert(Math.hypot(a.longitudeDegrees-b.longitudeDegrees,a.latitudeDegrees-b.latitudeDegrees)>1e-7,row.name+' did not move')
 }
 try{
  await until('first globe',s=>s.draws>0,30000)
  await evaluate(`(()=>{
   const v=${viewer},r=v.runtime,s=r.scene,p=s.pipeline,n=s.navigation
   const a=window.__interruptAudit={active:false,events:[],frames:[],guards:[],proofs:[],stages:[],poolTiles:[],transfers:[],flushes:[],errors:[]}
   const push=(k,row)=>{if(a.active&&a[k].length<4000)a[k].push(row)}
   const render=s.render.bind(s);s.render=function(time){
    const ok=render(time)
    if(ok&&a.active){
     const c=p.displayedCut?.spec
     push('frames',{at:performance.now(),view:v.camera.getView(),cut:c?.id,version:c?.viewVersion,desired:n.version,
       draws:p.lastDrawCount,root:p.displayedCut===p.rootCut,tiles:c?.tiles?.size,error:c?.imageryError,
       waves:p.surfaceMetrics.progressiveImageryCuts||0,source:c?.images.identity,rootSource:p.rootCut?.spec.images.identity})
    }return ok}
   const guard=r.guardCamera.bind(r);r.guardCamera=function(c){const result=guard(c);if(!c||c===r.camera)
     push('guards',{at:performance.now(),ground:{...r.cameraGround},view:v.camera.getView(),intent:{...r.requestedCamera}})
     return result}
   const control=v.interactionController,flush=control.flush.bind(control)
   control.flush=function(){const input=control.pending?.inputTimeMs,at=performance.now(),beforeRange=r.camera.distance
     try{return flush()}finally{if(Number.isFinite(input))push('flushes',{at,input,applied:performance.now(),beforeRange})}}
   const exact=s.queryTerrain.bind(s);s.queryTerrain=(...args)=>{a.terminalQueries=(a.terminalQueries||0)+1;return exact(...args)}
   const query=s.queryGround.bind(s)
   s.queryGround=(x,y,options={})=>{
     // Delay only the delivery of a genuine resident sample. No terminal
     // query is part of normal browsing.
     if(!a.active)return query(x,y,options)
     const {signal}=options,at=performance.now()
     push('proofs',{type:'start',at,x,y})
     const actual=query(x,y,options)
     let timer,abort
     const delay=new Promise((resolve,reject)=>{
       abort=()=>{clearTimeout(timer);reject(Object.assign(Error('delayed resident sample cancelled'),{name:'AbortError'}))}
       if(signal?.aborted)abort()
       else{signal?.addEventListener('abort',abort);timer=setTimeout(resolve,500)}
     })
     return Promise.allSettled([actual,delay]).then(results=>{
       const failed=results.find(row=>row.status==='rejected')
       if(failed)throw failed.reason
       const value=results[0].value
       push('proofs',{type:'end',at:performance.now(),available:Number.isFinite(value.heightMeters)});return value
     }).catch(
       error=>{push('proofs',{type:error.name==='AbortError'?'cancel':'fail',at:performance.now(),message:error.message});throw error})
       .finally(()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort)})
   }
   const stage=p.stageCut.bind(p);p.stageCut=(spec,options)=>{const ticket=stage(spec,options)
     push('stages',{type:'start',at:performance.now(),id:spec.id,version:spec.viewVersion,tiles:spec.tiles?.size})
     ticket.promise.then(()=>push('stages',{type:'presented',at:performance.now(),id:spec.id,version:spec.viewVersion}),
       error=>push('stages',{type:error.name==='AbortError'?'cancelled':'failed',at:performance.now(),id:spec.id,version:spec.viewVersion,code:error.code||error.name}))
     return ticket}
   // GETs now fund encoded inputs before the short decode/upload window.
   // Observe the actual transport promise of this view. An invocation of
   // abort(), a 404 or an unrelated stage cancellation is not a receipt.
   const start=p.start.bind(p)
   p.start=entry=>{
     const at=performance.now(),version=n.version,result=start(entry)
     if(a.active&&entry.imagery&&entry.task){
       const row={at,version,key:entry.key}
       push('transfers',row)
       entry.task.promise.then(()=>{row.end=performance.now()},error=>{
         row.end=performance.now();row.error=error?.name
       })
     }
     return result
   }
   if(typeof p.admitPoolTexture==='function'){
     const admit=p.admitPoolTexture.bind(p)
     p.admitPoolTexture=(desc,prio)=>{const h=admit(desc,prio),ver=n.version
       push('poolTiles',{type:'start',at:performance.now(),key:desc.key,version:ver})
       h.promise.then(()=>push('poolTiles',{type:'admitted',at:performance.now(),key:desc.key,version:ver}),
         error=>push('poolTiles',{type:error?.name==='AbortError'?'cancelled':'failed',at:performance.now(),key:desc.key,version:ver,code:error?.code||error?.name}))
       return h}
   }
   for(const type of ['pointerdown','pointermove','pointerup','wheel'])document.querySelector('canvas').addEventListener(type,e=>{
     if(type!=='pointermove'||e.buttons)push('events',{at:performance.now(),type,trusted:e.isTrusted,delta:e.deltaY,x:e.clientX,y:e.clientY})
   },{capture:true,passive:true})
   v.camera.setView({...v.camera.getView(),target:{longitudeDegrees:117.09897222222222,latitudeDegrees:36.20588888888889,heightMeters:0},
     rangeMeters:4202.3,tiltDegrees:85,headingDegrees:0})
   return true
  })()`)
  report.initial=await until('initial high tilt',s=>terminal(s)&&close(s.view.rangeMeters,4202.3)&&close(s.view.tiltDegrees,85),35000)
  await evaluate(`(async()=>{const response=await fetch('/__interrupt-delay/1',{method:'POST'});if(!response.ok)throw Error('delay fixture');window.__interruptAudit.active=true;return true})()`)
  const out=await action('zoom-out-12',()=>wheel(120,12))
  assert(out.after.view.rangeMeters>4*4202.3,'Rapid outward zoom was blocked')
  fixedAxes(await action('pan-while-out-loading',()=>drag(64,24)))
  const down=await action('pullback-while-loading',()=>drag(0,175,true))
  assert(close(down.after.view.tiltDegrees,50,.02))
  const up=await action('reverse-flatten-while-loading',()=>drag(0,-175,true))
  assert(close(up.after.view.rangeMeters,out.after.view.rangeMeters))
  assert(close(up.after.view.tiltDegrees,85,.02),'Reverse tilt failed during refinement')
  const geometry=await until('geometry for newest outward view',s=>current(s)&&s.phase==='settled',16000)
  report.geometry=geometry
  // Interruption must happen during a physically funded, still incomplete
  // geographic replacement group. Two arbitrary polygon-level publications
  // are no longer a prerequisite: one atomic parent replacement can own
  // the entire remaining footprint.
  const partial=await until('funded geographic imagery group under delayed network',s=>current(s)&&s.imageryWork&&
    s.stage?.version===s.desired&&s.stage.state==='preparing'&&s.stage.pending>0&&s.stage.coherence?.coherent&&
    s.physical>=6&&!s.terrainRequests.active,22000)
  report.partial=partial
  assert(partial.tiles>0,'No displayed cover during delayed imagery streaming')
  assert(partial.rootBridges===report.initial.rootBridges)
  assert(report.samples.some(s=>s.label==='funded geographic imagery group under delayed network'&&s.physical>=6&&!s.terrain.active),
    'Six configured request slots were not funded in the delayed image wave')
  const incoming=await action('zoom-in-12-during-imagery',()=>wheel(-120,12))
  assert(!incoming.after.ground.pending&&close(incoming.after.view.rangeMeters,4202.3,.03),'Inward zoom waited for terrain proof')
  report.blockedZoom=incoming.after.ground
  const pan=await action('pan-after-inward-zoom',()=>drag(-64,-24))
  fixedAxes(pan)
  const held=await until('latest motion disposition',s=>!s.pending&&!s.active,12000)
  assert(close(held.view.rangeMeters,pan.after.view.rangeMeters)&&close(held.view.tiltDegrees,pan.after.view.tiltDegrees),
    'Obsolete sample applied another axis after the pan')
  await action('new-inward-wheel',()=>wheel(-120,4))
  // End the inward burst: unlike same-burst reciprocal packets, a new
  // outward gesture must start at the pose the user actually sees.
  await sleep(180)
  const rev=await action('outward-reversal',()=>wheel(120,1))
  // A resident correction may arrive between separate gestures. Use the
  // actual accepted origin, never a stale earlier snapshot.
  const origin=await evaluate(`window.__interruptAudit.flushes.find(f=>f.input>=${rev.before.at}&&f.at<=${rev.after.at})?.beforeRange`)
  assert(Number.isFinite(origin)&&close(rev.after.view.rangeMeters,origin*Math.exp(.12),.02),
    'Outward reversal did not take effect from the accepted gesture origin')
  const recovery=await action('pullback-to-topdown',async()=>drag(0,(await sample()).view.tiltDegrees/.2,true))
  assert(recovery.after.view.tiltDegrees<.02)
  report.final=await until('latest complete surface',terminal,40000)
  assert(report.final.scene.terrain.targetMet)
  assert(report.final.scene.imagery.targetMet||report.final.scene.limitationReasons.every(x=>x==='source-level'))
  report.trace=await evaluate('window.__interruptAudit')
  const wheelEvent=report.trace.events.find(e=>e.type==='wheel'&&e.at>=incoming.before.at&&e.at<=incoming.after.at)
  assert(wheelEvent?.trusted&&wheelEvent.delta<0,'Expected a trusted inward wheel during the interruption')
  const firstFlush=report.trace.flushes.find(f=>f.at>=wheelEvent.at&&f.input>=incoming.before.at&&f.at<=incoming.after.at)
  assert(firstFlush,'No reverse wheel flush inside the interruption')
  const superseded=t=>t.version===partial.desired&&t.at<=firstFlush.at&&t.end>=firstFlush.at&&
    t.end<=incoming.after.at&&t.error==='AbortError'
  report.interruptAt=firstFlush.at
  assert(report.trace.transfers.some(superseded),'No in-flight imagery transfer was cancelled by the reverse wheel')
  assert(report.final.scene.imagery.coherence?.coherent,'Latest settled image cut is not coherent')
  assert(report.trace.events.length&&report.trace.events.every(e=>e.trusted))
  assert(report.trace.frames.length&&report.trace.frames.every(f=>f.draws>0&&!f.root&&f.source===f.rootSource))
  assert(report.final.rootBridges===report.initial.rootBridges,'Default interaction used root bridge')
  assert(report.final.capacityStops===report.initial.capacityStops)
  assert.equal(report.trace.terminalQueries||0,0,'Ordinary interruption invoked independent height proof')
  const receipts=report.trace.flushes.map(f=>report.trace.frames.find(frame=>frame.at>=f.applied)?.at-f.input)
  assert(receipts.length&&receipts.every(ms=>Number.isFinite(ms)&&ms<=250),'Input stalled during resident sampling/imagery')
  report.inputReceiptMs={count:receipts.length,max:Math.max(...receipts),p95:receipts.sort((a,b)=>a-b)[Math.ceil(receipts.length*.95)-1]}
  report.status='passed'
 }catch(error){report.error=String(error)}
 finally{
  try{if(!report.trace)report.trace=await evaluate('window.__interruptAudit')}
  catch(e){report.traceError=String(e)}
  try{
   report.cleanup=await evaluate(`(async()=>{const v=${viewer};if(!v)throw Error('No viewer');if(window.__interruptAudit)window.__interruptAudit.active=false;
    window.__terraProductDemo.destroy();await v.destroy();const p=v.diagnostics.snapshot().resources
    return {cpu:p.cpuBytes,gpu:p.gpuBytes,requests:p.physicalInFlight,core:p.coreDrained}})()`)
   assert.deepStrictEqual(report.cleanup,{cpu:0,gpu:0,requests:0,core:true})
  }catch(e){report.status='failed';report.cleanupError=String(e)}
  save();await evaluate('document.documentElement.dataset.terraEvidenceStatus='+JSON.stringify(report.status))
 }
}
