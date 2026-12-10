'use strict'

const fs=require('fs'),path=require('path'),assert=require('node:assert/strict')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const viewer='window.__terraProductDemo?.viewer'
const target={longitudeDegrees:117+5/60+21.1/3600,latitudeDegrees:36+13/60+24.9/3600,heightMeters:0}
const range=8828.7

// The slow image fixture and independent GL readback intentionally test
// visual continuity, not the timed B2 gate. All gestures use trusted input.
module.exports=async({evaluate,call,deadline})=>{
 const dir=process.env.TERRA_PRODUCT_CASE_DIR,report={schema:'terra.orbit-tilt-continuity.v1',status:'failed',target,range,actions:[]}
 const save=()=>fs.writeFileSync(path.join(dir,'case.json'),JSON.stringify(report,null,2)+'\n')
 const sample=()=>evaluate(`(()=>{
   const v=${viewer};if(!v)return null;const r=v.runtime,s=r.scene,p=s.pipeline,n=s.navigation,c=p.displayedCut?.spec,st=v.getStatus()
   return {at:performance.now(),view:v.camera.getView(),scene:st.scene,phase:n.phase,desired:n.version,presented:c?.viewVersion,
     preview:s.previewVersion,working:!!s.imageryWork,active:!!r.interactionActive,draws:p.lastDrawCount,cut:c?.id,
     viewport:[s.view.width,s.view.height],texture:p.gpuTextureBytes,geometry:p.gpuBytes-p.gpuTextureBytes-p.gpuFeedbackBytes,
     gpu:p.gpuBytes,bridges:p.surfaceMetrics.rootBridges,limits:st.resources.limits,images:st.renderer.textures,
     covers:(p.orbitCuts||[]).map(c=>({id:c.spec.id,heading:c.spec.camera.yaw*180/Math.PI,tilt:-c.spec.camera.tilt*180/Math.PI})),error:st.error}
 })()`)
 const terminal=s=>s?.scene.ready&&s.phase==='settled'&&s.scene.coverage.current&&!s.working&&!s.active&&s.presented===s.desired&&s.preview===s.desired
 async function until(label,predicate,ms=30000,bridges){
  const end=Math.min(Date.now()+ms,deadline-12000);let s
  do{s=await sample();if(s?.error)throw Error(label+': '+s.error)
    if(bridges!==undefined&&s&&s.bridges!==bridges)throw Error(label+' used a global root bridge')
    if(s&&predicate(s))return s;await sleep(65)}while(Date.now()<end)
  throw Error(label+' timeout '+JSON.stringify(s))
 }
 async function drag(yaw,tilt,steps){
  const p=await evaluate(`(()=>{const b=document.querySelector('canvas').getBoundingClientRect();return{x:b.x+b.width*.5,y:b.y+b.height*.55}})()`)
  const dx=yaw/.25,dy=-tilt/.2
  await call('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'right',buttons:2,clickCount:1})
  for(let i=1;i<=steps;++i){await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x+dx*i/steps,y:p.y+dy*i/steps,button:'right',buttons:2});await sleep(24)}
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x+dx,y:p.y+dy,button:'right',buttons:0,clickCount:1})
 }
 try{
  await until('initial map',s=>s.draws>0,26000)
  await evaluate(fs.readFileSync(path.join(__dirname,'pan_quality_oracle.js'),'utf8')+'\ntrue')
  await evaluate(`(()=>{
   const v=${viewer},s=v.runtime.scene,p=s.pipeline,h=p.renderHAL,n=s.navigation
   const a=window.__tiltAudit={label:'initial',end:null,frames:[],stages:[],prices:[],poolAdmissions:[],events:[],witnesses:[],errors:[],kinds:new Map(),seen:new Set(),maps:[]}
   const push=(key,row)=>a[key].push({at:performance.now(),label:a.label,...row})
   const pool=()=>({texture:p.gpuTextureBytes,gpu:p.gpuBytes,geometry:p.gpuBytes-p.gpuTextureBytes-p.gpuFeedbackBytes,
     surface:p.gpuBytes-p.gpuFeedbackBytes,limits:[p.maximumTextureBytes,p.maximumGpuBytes,p.maximumGeometryBytes,p.maximumSurfaceGpuBytes]})
   const quote=(...specs)=>{const seen=new Map();for(const spec of specs)for(const d of spec?.resources||[])if(!seen.has(d.key))seen.set(d.key,d)
     let texture=0,geometry=0;for(const d of seen.values())if(d.kind==='texture')texture+=d.bytes;else geometry+=d.bytes
     return {texture,geometry,total:texture+geometry,entries:seen.size,fits:texture<=p.maximumTextureBytes&&geometry<=p.maximumGeometryBytes&&texture+geometry<=p.maximumSurfaceGpuBytes&&seen.size<=p.maximumSurfaceEntries}}
   const build=s.build.bind(s)
   s.build=function*(...args){const spec=yield* build(...args);if(spec?.id)a.kinds.set(spec.id,args[4]?'fine':'geometry');return spec}
   if(s.imageryHandoff){const price=s.imageryHandoff.bind(s);s.imageryHandoff=function*(target,shown,root,geometryOnly){
     const result=yield* price(target,shown,root,geometryOnly)
     if(!geometryOnly)push('prices',{id:target.id,shown:shown.id,final:quote(root,target),handoff:quote(root,shown,target),fits:result.fits})
     return result
   }}
   const stage=p.stageCut.bind(p)
   p.stageCut=(spec,options)=>{const root=p.rootForImages(spec.images)?.spec,shown=p.displayedCut?.spec
     push('stages',{id:spec.id,version:spec.viewVersion,kind:options?.root?'root':spec.residentOnly?'resident':spec.localGapPreview?'gap':a.kinds.get(spec.id)||'wave',
       tilt:-spec.camera?.tilt*180/Math.PI,heading:spec.camera?.yaw*180/Math.PI,coherence:spec.imageryCoherence,local:!!spec.localOrbit,
       achieved:spec.achievedError,preserve:!!spec.preserveCoverage,active:!!v.runtime.interactionActive,
       priorDetail:!!shown?.orbitDetail,priorError:shown?.achievedError,final:quote(root,spec),handoff:quote(root,shown,spec),pool:pool()})
     return stage(spec,options)
   }
   if(typeof p.admitPoolTexture==='function'){
     const admit=p.admitPoolTexture.bind(p)
     p.admitPoolTexture=(desc,prio)=>{const h=admit(desc,prio)
       h.promise.then(()=>push('poolAdmissions',{key:desc.key}),()=>{})
       return h}
   }
   const draw=h.drawBatch.bind(h),render=s.render.bind(s);let submitted
   h.drawBatch=(frame,off)=>{const ok=draw(frame,off);if(ok&&!off)submitted={...frame,draws:frame.draws.slice()};return ok}
   s.render=function(time){const ok=render(time);if(!ok||!submitted)return ok
     const c=p.lastPaintedCut||p.displayedCut,view=v.camera.getView(),active=!!v.runtime.interactionActive
     const row={cut:c.spec.id,view,active,root:c===p.rootCut,draws:p.lastDrawCount,revision:c.spec.revision,
       current:c===p.displayedCut&&c.spec.viewVersion===n.version&&s.previewVersion===n.version,
       source:c.spec.images===p.rootCut.spec.images,pool:pool()}
     push('frames',row)
     const end=a.end,near=end&&Math.abs(Math.atan2(Math.sin((view.headingDegrees-end.heading)*Math.PI/180),Math.cos((view.headingDegrees-end.heading)*Math.PI/180)))<1e-7&&Math.abs(view.tiltDegrees-end.tilt)<1e-7
     if(!end||!near)return ok
     const settled=!!(c===p.displayedCut&&c.spec.viewVersion===n.version&&s.previewVersion===n.version&&c.spec.imageryCoherence?.coherent)
     const key=c.spec.id+'/'+(settled?'settled':'initial')+'/'+view.headingDegrees+'/'+view.tiltDegrees
     if(a.seen.has(key))return ok;a.seen.add(key)
     try{
       const w=window.panQualityOracle(s,submitted,true,true,false),raw=w.levelMap;delete w.levelMap
       const levels=new Uint8Array(raw.length/4)
       for(let i=0;i<levels.length;++i)if(raw[4*i+3])levels[i]=raw[4*i+1]
       const prev=a.maps.at(-1);let overlap=0,regressed=0
       if(prev&&prev.revision===c.spec.revision)for(let i=0;i<levels.length;++i)if(prev.levels[i]&&levels[i]){
         ++overlap;if(prev.levels[i]>1&&levels[i]===1)++regressed
       }
       a.maps.push({levels,revision:c.spec.revision});if(a.maps.length>1)a.maps.shift()
       const identity=window.panQualityOracle(s,submitted,true,false,true)
       const nonRootOverlaps=identity.spatial.overlaps.filter(pair=>pair.every(k=>k.split('/')[2]!=='0'||k.endsWith('/children')))
       push('witnesses',{...row,settled,witness:w,nonRootOverlaps,overlap,regressed})
     }catch(error){push('errors',{cut:c.spec.id,error:String(error)})}
     return ok
   }
   for(const type of ['pointerdown','pointermove','pointerup'])document.querySelector('canvas').addEventListener(type,e=>{
     if(type!=='pointermove'||e.buttons)push('events',{type,trusted:e.isTrusted})
   },{capture:true,passive:true})
   return true
  })()`)
  await evaluate(`${viewer}.camera.setView({...(${viewer}.camera.getView()),target:${JSON.stringify(target)},rangeMeters:${range},tiltDegrees:45,headingDegrees:0});true`)
  report.initial=await until('Taian initial pose',s=>terminal(s)&&Math.abs(s.view.rangeMeters-range)<.1,40000)
  assert(report.initial.viewport[0]>=1600&&report.initial.viewport[1]>=800)
  await evaluate(`(async()=>{const r=await fetch('/__interrupt-delay/1',{method:'POST'});return r.ok})()`)
  // Fixed heading changes, combined flatten/turn, the exact reverse,
  // pure pitch in each direction, and another round trip under pressure.
  const turns=[[45,0,10],[45,35,16],[-45,-35,16],[0,35,16],[0,-35,16],[45,35,16],[-45,-35,16]]
  for(let i=0;i<turns.length;++i){
   const [yaw,tilt,steps]=turns[i],label='turn-'+(i+1),before=await sample(),heading=before.view.headingDegrees+yaw,angle=before.view.tiltDegrees+tilt
   const row={label,yaw,tilt,steps,before};report.actions.push(row)
   await evaluate(`(()=>{const a=window.__tiltAudit;a.label=${JSON.stringify(label)};a.end=${JSON.stringify({heading,tilt:angle})};a.seen.clear();a.maps=[];return true})()`)
   await drag(yaw,tilt,steps)
   row.after=await until(label,s=>terminal(s)&&Math.abs(s.view.tiltDegrees-angle)<1e-6&&Math.abs(Math.atan2(Math.sin((s.view.headingDegrees-heading)*Math.PI/180),Math.cos((s.view.headingDegrees-heading)*Math.PI/180)))<1e-7,34000,before.bridges)
   assert(Math.abs(row.after.view.rangeMeters-range)<.01&&Math.abs(row.after.view.target.heightMeters-before.view.target.heightMeters)<.01,'Orbit changed pivot or range')
   assert(Math.abs(row.after.view.target.longitudeDegrees-target.longitudeDegrees)<1e-8&&Math.abs(row.after.view.target.latitudeDegrees-target.latitudeDegrees)<1e-8)
   save();console.log(label,row.after.view.headingDegrees,row.after.view.tiltDegrees,row.after.texture/1048576)
  }
  report.trace=await evaluate(`(({frames,stages,prices,poolAdmissions,events,witnesses,errors})=>({frames,stages,prices,poolAdmissions,events,witnesses,errors}))(window.__tiltAudit)`)
  const t=report.trace,frames=t.frames.filter(f=>f.label!=='initial')
  assert(t.events.length&&t.events.every(e=>e.trusted)&&!t.errors.length)
  assert(frames.length&&frames.every(f=>!f.root&&f.draws>16&&f.source&&f.pool.texture<=f.pool.limits[0]&&f.pool.gpu<=f.pool.limits[1]&&f.pool.geometry<=f.pool.limits[2]&&f.pool.surface<=f.pool.limits[3]))
  assert(t.stages.filter(s=>s.label!=='initial').every(s=>s.handoff.fits),'An over-budget local stage was submitted')
  assert(t.stages.filter(s=>s.label!=='initial'&&s.active&&s.kind==='geometry'&&s.priorDetail).every(s=>s.achieved<=s.priorError),
    'Active orbit replaced settled geometry with a less expressive coarse cut')
  assert(t.poolAdmissions.filter(x=>x.label==='turn-2').length>=2,'Mixed pitch/heading did not stream progressive pool imagery')
  for(const action of report.actions){
   const ws=t.witnesses.filter(w=>w.label===action.label);assert(ws.length,'No actual same-pose witnesses')
   assert(ws.every(w=>!w.witness.all.wrongSource),'Wrong-source pixels submitted during orbit')
   assert(ws.every(w=>w.regressed<=w.overlap*.0001),'Imagery-only replacement returned already represented pixels to roots')
   const last=ws.at(-1),pixels=last.witness.all
   assert(!last.nonRootOverlaps.length,'Settled pose has mixed-level non-root geographic overlap')
   assert(last.current&&(pixels.imagery[0]||0)<=pixels.covered*.0001,'Final pose contains root islands')
   assert(action.after.scene.terrain.targetMet&&action.after.scene.imagery.targetMet&&action.after.scene.imagery.coherence.coherent)
  }
  // A frame timestamp is sampled immediately after the real submission,
  // before any optional endpoint readback. Match every trusted movement to
  // the first frame carrying its accepted pitch AND heading (not merely a
  // draw of the previous pose).
  const lags=[]
  for(const action of report.actions){
   const moves=t.events.filter(e=>e.label===action.label&&e.type==='pointermove')
   assert.equal(moves.length,action.steps)
   for(let i=0;i<moves.length;++i){
    const frame=frames.find(f=>{
     if(f.label!==action.label||f.at<moves[i].at)return false
     const radians=(f.view.headingDegrees-action.before.view.headingDegrees)*Math.PI/180
     const heading=Math.atan2(Math.sin(radians),Math.cos(radians))*180/Math.PI
     const tilt=f.view.tiltDegrees-action.before.view.tiltDegrees
     return (!action.yaw||heading*Math.sign(action.yaw)>=Math.abs(action.yaw)*(i+1)/moves.length-.001)&&
       (!action.tilt||tilt*Math.sign(action.tilt)>=Math.abs(action.tilt)*(i+1)/moves.length-.001)
    })
    assert(frame,'No accepted-pose submission for trusted movement')
    lags.push(frame.at-moves[i].at)
   }
  }
  lags.sort((a,b)=>a-b)
  report.inputAcceptance={samples:lags.length,p95Ms:lags[Math.ceil(lags.length*.95)-1],maximumMs:lags.at(-1)}
  assert(report.inputAcceptance.p95Ms<=16.7,'Combined orbit exceeded one-frame input P95')
  report.status='passed'
 }catch(error){report.error=String(error);console.log(report.error)}
 finally{
  try{if(!report.trace)report.trace=await evaluate(`window.__tiltAudit?(({frames,stages,prices,poolAdmissions,events,witnesses,errors})=>({frames,stages,prices,poolAdmissions,events,witnesses,errors}))(window.__tiltAudit):null`)}catch(error){report.traceError=String(error)}
  try{report.cleanup=await evaluate(`(async()=>{const v=${viewer};if(window.__tiltAudit)window.__tiltAudit.end=null;window.__terraProductDemo.destroy();await v.destroy();const r=v.diagnostics.snapshot().resources;return{cpu:r.cpuBytes,gpu:r.gpuBytes,requests:r.physicalInFlight,core:r.coreDrained}})()`);assert.deepEqual(report.cleanup,{cpu:0,gpu:0,requests:0,core:true})}catch(error){report.status='failed';report.cleanupError=String(error)}
  save();await evaluate('document.documentElement.dataset.terraEvidenceStatus='+JSON.stringify(report.status))
 }
}
