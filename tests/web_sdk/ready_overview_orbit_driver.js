'use strict'
const mouseSamples=require('./mouse_samples')

// The two reported field poses. A ready overview is checked at its actual
// sampled GPU levels; the orbit case deliberately starts before refinement
// completes. Only physical terrain receipts are delayed; ordinary browsing
// must never depend on independent terminal reconstruction.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const viewer='window.__terraProductDemo?.viewer'
module.exports=async({evaluate,call,deadline})=>{
 const dir=process.env.TERRA_PRODUCT_CASE_DIR,wide=path.basename(dir).includes('wide-ready')
 const report={schema:'terra.ready-overview-cold-orbit.v1',kind:wide?'overview':'cold-orbit',status:'failed',poses:[],actions:[]}
 const save=()=>fs.writeFileSync(path.join(dir,'case.json'),JSON.stringify(report,null,2)+'\n')
 const state=()=>evaluate(`(()=>{const v=${viewer};if(!v)return null;const r=v.runtime,s=r.scene,p=s.pipeline,n=s.navigation,st=v.getStatus(),c=p.displayedCut?.spec
   return {at:performance.now(),view:v.camera.getView(),ground:r.cameraGround,scene:st.scene,phase:n.phase,
    draws:p.lastDrawCount,root:p.displayedCut===p.rootCut,current:c?.viewVersion===n.version&&s.previewVersion===n.version,
    working:!!s.imageryWork,fade:!!p.fading,sampling:!!r.eyeGround.sampling,
    pending:!!r.cameraGround?.pending,
    requests:p.physicalInFlight,cacheHits:p.metrics.cacheHits,cpu:p.cpuBytes(),gpu:p.gpuBytes,
    capacityStops:p.surfaceMetrics.capacityStops,rootBridges:p.surfaceMetrics.rootBridges,error:st.error,
    imageryCoherence:c?.imageryCoherence,imageError:c?.imageryError}
 })()`)
 const ready=s=>s.phase==='settled'&&s.current&&!s.working&&!s.fade&&s.scene.status==='ready'
 async function until(label,predicate,ms=40000) {
  const end=Math.min(Date.now()+ms,deadline-11000);let s
  do{s=await state();if(s?.error)throw Error(label+': '+s.error);if(s&&predicate(s))return s;await sleep(35)}while(Date.now()<end)
  throw Error(label+' timeout: '+JSON.stringify(s))
 }
 const setView=(target,range,tilt,heading=0)=>evaluate(`${viewer}.camera.setView({...(${viewer}.camera.getView()),target:${JSON.stringify(target)},rangeMeters:${range},tiltDegrees:${tilt},headingDegrees:${heading}});true`)
 const setDelay=on=>evaluate(`fetch('/__interrupt-delay/${on?1:0}',{method:'POST'}).then(r=>r.ok)`)
 const close=(a,b,t=.1)=>Math.abs(a-b)<t
 async function mark(label){return evaluate(`window.__fieldAudit.label=${JSON.stringify(label)};performance.now()`)}
 async function drag(amount,steps=12){
   const p=await evaluate(`(()=>{const c=document.querySelector('canvas').getBoundingClientRect();return{x:c.x+c.width*.56,y:c.y+c.height*.56}})()`)
   const end=p.y-amount/.2
   await call('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'right',buttons:2,clickCount:1})
   for(let i=1;i<=steps;i++){
     await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x,y:p.y+(end-p.y)*i/steps,button:'right',buttons:2})
     await sleep(12)
   }
   await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:end,button:'right',buttons:0,clickCount:1})
 }
 try{
   await until('initial root',s=>s.draws>0,24000)
   if(wide)await evaluate(fs.readFileSync(path.join(__dirname,'pan_quality_oracle.js'),'utf8')+'\ntrue')
   await evaluate(`(()=>{
    const v=${viewer},r=v.runtime,s=r.scene,p=s.pipeline,n=s.navigation,h=p.renderHAL
    const a=window.__fieldAudit={label:'initial',frames:[],guards:[],proofs:[],events:[],sub:null};let serial=0
    const push=(k,row)=>{if(a[k].length<10000)a[k].push({label:a.label,...row})}
    const batch=h.drawBatch.bind(h)
    h.drawBatch=(f,off)=>{const ok=batch(f,off);if(ok&&!off)a.sub={...f,draws:f.draws.slice()};return ok}
    const render=s.render.bind(s)
    s.render=function(time){const ok=render(time);if(ok)push('frames',{at:performance.now(),tilt:-r.camera.tiltRadians*180/Math.PI,
      requested:-r.requestedCamera.tiltRadians*180/Math.PI,range:r.camera.distance,phase:n.phase,draws:p.lastDrawCount,
      root:p.displayedCut===p.rootCut,ground:{...r.cameraGround}});return ok}
    const guard=r.guardCamera.bind(r)
    r.guardCamera=function(c){const result=guard(c);if(!c||c===r.camera)push('guards',{at:performance.now(),ground:{...r.cameraGround},phase:n.phase});return result}
    const query=s.queryTerrain.bind(s)
    s.queryTerrain=function(...args){const id=++serial,at=performance.now();push('proofs',{type:'begin',id,at})
      const job=query(...args);job.then(x=>push('proofs',{type:'end',id,at:performance.now(),ms:performance.now()-at,terminal:!!x.terminalRegion}),
      e=>push('proofs',{type:'end',id,at:performance.now(),ms:performance.now()-at,error:String(e)}));return job}
    const canvas=document.querySelector('canvas')
    for(const type of ['pointerrawupdate','pointermove','pointerdown','pointerup'])canvas.addEventListener(type,e=>{
      if(type==='pointerup'||e.buttons)push('events',{type,at:performance.now(),trusted:e.isTrusted,pointerId:e.pointerId,x:e.clientX,y:e.clientY})
    },{capture:true,passive:true})
    return true
   })()`)
   if(wide){
     const target={longitudeDegrees:114+37/60+16.6/3600,latitudeDegrees:36+9/60+16.5/3600,heightMeters:0}
     for(const [name,tilt] of [['topdown',0],['oblique',45],['revisit',0]]){
       await mark(name);await setView(target,1600397.6,tilt)
       const pose=await until(name,s=>ready(s)&&close(s.view.rangeMeters,1600397.6)&&close(s.view.tiltDegrees,tilt))
       const pixel=await evaluate(`window.panQualityOracle(${viewer}.runtime.scene,window.__fieldAudit.sub,true,false,true)`)
       const image=await call('Page.captureScreenshot',{format:'png',fromSurface:true})
       fs.writeFileSync(path.join(dir,name+'.png'),Buffer.from(image.data,'base64'))
       report.poses.push({name,pose,pixel});save()
       assert(pixel.all.covered>=pixel.all.pixels*.99&&pixel.all.wrongSource===0)
       const nonRoot=Object.entries(pixel.all.imagery).filter(([z])=>z!=='0')
       assert(nonRoot.length===1&&nonRoot[0][0]==='7','Settled overview contains mixed source levels: '+JSON.stringify(pixel.all))
       assert((pixel.all.imagery['0']||0)<=pixel.all.covered*.0001,'Unnecessary overview root pixels')
       assert(pose.scene.terrain.targetMet&&pose.scene.imagery.targetMet&&pose.imageError<=1.25)
       assert(pose.scene.imagery.coherence?.coherent&&pixel.spatial.coherent)
       assert.equal(pose.imageryCoherence.uniformLevel,7)
     }
   }else{
     const target={longitudeDegrees:117+7/60+9.9/3600,latitudeDegrees:36+13/60+47.3/3600,heightMeters:0}
     assert(await setDelay(true));const placementStart=await mark('approach')
     await setView(target,11917.5,54.2)
     // The initial absolute placement must not wait for a terrain proof.
     const initial=await until('cold refining accepted 54.2',s=>close(s.view.rangeMeters,11917.5,.01)&&close(s.view.tiltDegrees,54.2,.05)&&s.draws>0&&s.phase!=='settled',35000)
     report.initial=initial
     let placement
     for(let i=0;i<30&&!Number.isFinite(placement);++i){
       placement=await evaluate(`window.__fieldAudit.frames.find(f=>f.label==='approach'&&Math.abs(f.range-11917.5)<.01&&Math.abs(f.tilt-54.2)<.05)?.at`)
       if(!Number.isFinite(placement))await sleep(20)
     }
     assert(Number.isFinite(placement),'No actual cold placement submission')
     report.placementMs=placement-placementStart
     assert(report.placementMs<=150,'Cold absolute placement waited for terrain')
     save()
     assert.notEqual(initial.phase,'settled','Cold path accidentally tested only after refinement')
     async function action(name,amount,start,target,limit) {
       const a={name,before:await state(),start:await mark(name)}
       report.actions.push(a);await drag(amount)
       a.reached=await until(name,s=>close(s.view.tiltDegrees,target,.15),limit+2000)
       const trace=await evaluate('(({frames,guards,events,proofs})=>({frames,guards,events,proofs}))(window.__fieldAudit)')
       const events=mouseSamples(trace.events.filter(e=>e.label===name)),frames=trace.frames.filter(f=>f.label===name)
       assert(events.length===12&&events.every(e=>e.trusted),'Missing real pointer input')
       const first=frames.find(f=>Math.abs(f.tilt-start)>.05)
       assert(first,'No visual change after trusted orbit gesture')
       a.firstMotionMs=first.at-events[0].at
       a.latestPoseMs=a.reached.at-events[0].at
       // A frame receipt alone is insufficient: for each real pointer
       // packet find the first submission that includes its accepted
       // displacement (possibly coalesced with a newer packet).
       const lags=events.map((event,i)=>{
         const wanted=start+amount*(i+1)/events.length
         const frame=frames.find(f=>f.at>=event.at&&(f.tilt-wanted)*Math.sign(amount)>=-.05)
         return frame&&frame.at-event.at
       })
       assert(lags.every(Number.isFinite),'Input had no submitted accepted pose')
       lags.sort((a,b)=>a-b)
       a.acceptedPoseP95Ms=lags[Math.ceil(lags.length*.95)-1]
       a.acceptedPoseMaxMs=lags.at(-1)
       assert(a.acceptedPoseMaxMs<=100,'Accepted pose lagged behind input')
       a.maxHoldMs=0;a.maxJump=0;let last=start,at=events[0].at
       for(const f of frames){
         assert(close(f.range,11917.5,.02),'Terrain constraint consumed zoom distance')
         assert(!f.ground.pending,'Ordinary browsing waited for a ground proof')
         if(Math.abs(f.tilt-last)>.05){
           assert((f.tilt-last)*Math.sign(amount)>-.04,'Stale proof moved camera backwards')
           a.maxJump=Math.max(a.maxJump,Math.abs(f.tilt-last));a.maxHoldMs=Math.max(a.maxHoldMs,f.at-at);last=f.tilt;at=f.at
         }
       }
       save()
       assert(a.firstMotionMs<=100&&a.latestPoseMs<=limit&&a.maxHoldMs<=150&&a.maxJump<=8.5,
         'Resident camera stalled accepted pose: '+JSON.stringify({name,first:a.firstMotionMs,latest:a.latestPoseMs,hold:a.maxHoldMs,jump:a.maxJump}))
     }
     await action('cold-flatten',19.2,54.2,73.4,750)
     assert(await setDelay(false))
     await action('pullback',-19.2,73.4,54.2,1000)
     // Retain substantial visible geometry, then change the orbit heading
     // to enter an unproven path while a new terrain selection is running.
     report.dense=await until('dense initial view',s=>ready(s)&&!s.root&&s.draws>=40,55000)
     await mark('dense-approach')
     assert(await setDelay(true))
     await setView(target,11917.5,54.2,1)
     const dense=await until('dense refining',s=>!s.root&&s.draws>=40&&s.phase!=='settled'&&close(s.view.headingDegrees,1,.01),5000)
     report.denseRefining=dense;save()
     await action('dense-flatten',19.2,54.2,73.4,750)
     assert(await setDelay(false))
     await action('dense-pullback',-19.2,73.4,54.2,1000)
     report.final=await until('final current',ready,50000)
     report.trace=await evaluate('(({frames,guards,events,proofs})=>({frames,guards,events,proofs}))(window.__fieldAudit)')
     assert.equal(report.trace.proofs.length,0,'Ordinary camera triggered independent terrain reconstruction')
     assert(report.trace.guards.every(x=>!x.ground.pending),'Ordinary input waited for ground')
     for(const {ground:g} of report.trace.guards)if(Number.isFinite(g.minimumEyeHeightMeters))
       assert(g.eyeHeightMeters+.01>=g.minimumEyeHeightMeters,'Violated resident camera floor')
   }
   report.status='passed'
 }catch(e){report.error=String(e)}
 finally{
   try{report.trace=await evaluate('window.__fieldAudit?(({frames,guards,events,proofs})=>({frames,guards,events,proofs}))(window.__fieldAudit):null')}catch(e){report.traceError=String(e)}
   try{report.cleanup=await evaluate(`(async()=>{const v=${viewer};window.__terraProductDemo.destroy();await v.destroy();const p=v.diagnostics.snapshot().resources;
     return{cpu:p.cpuBytes,gpu:p.gpuBytes,requests:p.physicalInFlight,core:p.coreDrained}})()`);assert.deepEqual(report.cleanup,{cpu:0,gpu:0,requests:0,core:true})}
   catch(e){report.status='failed';report.cleanupError=String(e)}
   save();await evaluate('document.documentElement.dataset.terraEvidenceStatus='+JSON.stringify(report.status))
 }
}
