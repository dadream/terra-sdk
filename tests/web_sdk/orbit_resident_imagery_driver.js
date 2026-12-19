'use strict'

// Exact December 10 field counterexample. Saturate the actual texture pool,
// visit a different heading, then return to a completely resident view.
// The oracle observes physical GPU bindings during publication, not just
// the final Ready label. The fixture delays images, never camera input.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const viewer='window.__terraProductDemo?.viewer'
const target={longitudeDegrees:117+5/60+38.9/3600,latitudeDegrees:36+14/60+25/3600,heightMeters:0}
const range=10783.4
const angular=(a,b)=>Math.abs(Math.atan2(Math.sin((a-b)*Math.PI/180),Math.cos((a-b)*Math.PI/180))*180/Math.PI)
module.exports=async({evaluate,call,deadline})=>{
 const dir=process.env.TERRA_PRODUCT_CASE_DIR,report={schema:'terra.orbit-resident-imagery.v1',status:'failed',actions:[]}
 const save=()=>fs.writeFileSync(path.join(dir,'case.json'),JSON.stringify(report,null,2)+'\n')
 const sample=()=>evaluate(`(()=>{
   const v=${viewer};if(!v)return null;const r=v.runtime,s=r.scene,p=s.pipeline,c=p.displayedCut?.spec,n=s.navigation,st=v.getStatus()
   return {at:performance.now(),view:v.camera.getView(),scene:st.scene,phase:n.phase,desired:n.version,presented:c?.viewVersion,
     preview:s.previewVersion,working:!!s.imageryWork,active:!!r.interactionActive,draws:p.lastDrawCount,cut:c?.id,
     viewport:[s.view.width,s.view.height],poolTextures:p.stats().poolTextures,texture:p.gpuTextureBytes,geometry:p.gpuBytes-p.gpuTextureBytes-p.gpuFeedbackBytes,
     gpu:p.gpuBytes,limits:st.resources.limits,bridges:p.surfaceMetrics.rootBridges,
     residency:v.diagnostics.snapshot().imagery,
     images:st.renderer.textures,error:st.error}
 })()`)
 const terminal=s=>s&&s.scene.ready&&s.phase==='settled'&&s.scene.coverage.current&&!s.working&&!s.active&&
   s.presented===s.desired&&s.preview===s.desired
 async function until(label,predicate,ms=25000){
  let s;const end=Math.min(Date.now()+ms,deadline-12000)
  do{s=await sample();if(s?.error)throw Error(label+': '+s.error);if(s&&predicate(s))return s;await sleep(50)}while(Date.now()<end)
  throw Error(label+' timeout '+JSON.stringify(s))
 }
 async function yaw(degrees,steps){
  const p=await evaluate(`(()=>{const b=document.querySelector('canvas').getBoundingClientRect();return{x:b.x+b.width*.5,y:b.y+b.height*.55}})()`)
  const dx=degrees/.25
  await call('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'right',buttons:2,clickCount:1})
  for(let i=1;i<=steps;i++){
   await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x+dx*i/steps,y:p.y,button:'right',buttons:2})
   await sleep(24)
  }
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x+dx,y:p.y,button:'right',buttons:0,clickCount:1})
 }
 try{
  await until('initial map',s=>s.draws>0,26000)
  await evaluate(fs.readFileSync(path.join(__dirname,'pan_quality_oracle.js'),'utf8')+'\ntrue')
  await evaluate(`(()=>{
   const v=${viewer},r=v.runtime,s=r.scene,p=s.pipeline,h=p.renderHAL,n=s.navigation
   const a=window.__orbitResidentAudit={label:'initial',heading:null,frames:[],stages:[],events:[],witnesses:[],errors:[],ready:[],kinds:new Map(),seen:new Set()}
   const root=k=>k.split('/')[2]==='0'&&!k.endsWith('/children')
   const pool=()=>({texture:p.gpuTextureBytes,gpu:p.gpuBytes,geometry:p.gpuBytes-p.gpuTextureBytes-p.gpuFeedbackBytes,
     limits:[p.maximumTextureBytes,p.maximumGpuBytes,p.maximumGeometryBytes],rootBridges:p.surfaceMetrics.rootBridges})
   const push=(k,row)=>a[k].push({label:a.label,at:performance.now(),...row})
   const ip=s.imageryPool,mark=ip.markSettled,evict=ip.evictForBytes,desired=ip.markDesired
   a.residency=[]
   ip.markSettled=function(keys){
     push('residency',{op:'settled',version:ip.desiredVersion,size:keys.size,phase:n.phase})
     return mark.call(ip,keys)
   }
   ip.markDesired=function(keys,...args){
     const version=desired.call(ip,keys,...args)
     push('residency',{op:'desired',version,size:keys.size,phase:n.phase})
     return version
   }
   ip.evictForBytes=function(bytes,options){
     const retired=evict.call(ip,bytes,options)
     if(a.lastTarget&&retired.length){
       const lost=retired.filter(tile=>a.lastTarget.has(tile.key)).length
       if(lost){
         const epoch=ip.desiredVersion,old=a.residency.at(-1)
         const mode=options?.allowCurrentFrame?'current':options?.allowPreviousView?'previous':'normal'
         if(old?.op==='evict'&&old.version===epoch&&old.mode===mode&&old.label===a.label)old.lost+=lost
         else push('residency',{op:'evict',version:epoch,mode,lost,phase:n.phase,previous:ip.settledVersion,
           desired:options?.excludeKeys?.size,measured:s.settledImagery?.settled?.coherence?.measured})
       }
     }
     return retired
   }
   // Independent domain lookup over actual resident entries, including
   // composite textures whose geographic domain differs from sample level.
   const missedRoots=spec=>{
     const prefix='imagery/'+s.imageryVersion+'/',resident=new Set(),missed=new Map()
     for(const e of p.gpuEntries.values()){
       const d=e.descriptor
       if(d.kind==='texture'&&e.available&&e.state==='resident'&&e.epoch===p.surfaceEpoch&&
         (d.imageSource===s.images||d.imageRequest?.source===s.images)&&d.key.startsWith(prefix))resident.add(d.key)
     }
     for(const d of spec.draws)for(let q=0;d.visible&&q<4;++q)if(d.imageryMask&(1<<q)){
       const b=d.bindings[q]
       if(!root(b.texture))continue
       const [, ,z,y,x]=b.texture.split('/').map(Number),depth=Math.round(-Math.log2(b.rect[0])),f=2**depth
       const level=z+depth,row=Math.round((y+b.rect[3])*f),column=Math.round((x+b.rect[2])*f),cell=[level,row,column].join('/')
       for(let l=level;l>=0;--l){
         const a=2**(level-l),key=prefix+[l,Math.floor(row/a),Math.floor(column/a)].join('/')
         if(resident.has(key+'/children')||l>0&&resident.has(key)){
           missed.set(cell,resident.has(key+'/children')?key+'/children':key);break
         }
       }
     }
     return {count:missed.size,examples:[...missed].slice(0,6)}
   }
   const build=s.build.bind(s)
   s.build=function*(...args){const spec=yield* build(...args);if(spec?.id)a.kinds.set(spec.id,args[4]?'fine':'geometry');return spec}
   const stage=p.stageCut.bind(p)
   p.stageCut=(spec,options)=>{
     const kind=options?.root?'root':a.kinds.get(spec.id)||'wave'
     push('stages',{id:spec.id,version:spec.viewVersion,kind,quality:spec.imageryError,heading:spec.camera?.yaw*180/Math.PI,
       missed:kind==='geometry'?missedRoots(spec):{count:0},coherence:spec.imageryCoherence,pool:pool()})
     return stage(spec,options)
   }
   if(typeof p.admitPoolTexture==='function'){
     const admit=p.admitPoolTexture.bind(p);const waveCounts=new Map()
     p.admitPoolTexture=(desc,prio)=>{const h=admit(desc,prio)
       h.promise.then(()=>{
         const c=p.displayedCut?.spec;if(!c||a.label==='initial')return
         const k=a.label+'/'+c.id,nCount=(waveCounts.get(k)||0)+1;waveCounts.set(k,nCount)
         if(nCount===2&&(p.surfaceMetrics.progressiveImageryCuts||0)>=2)
           push('stages',{id:c.id,version:c.viewVersion,kind:'wave',quality:c.imageryError,heading:c.camera?.yaw*180/Math.PI,missed:{count:0},coherence:c.imageryCoherence,pool:pool()})
       },()=>{});return h}
   }
   const notify=p.notifySurface.bind(p)
   p.notifySurface=function(kind){
     const c=p.surfaceStage
     if(kind==='ready'&&c)push('ready',{id:c.spec.id,version:c.spec.viewVersion,missingTextureBytes:c.admission?.missingTextures,
       pool:pool()})
     return notify(kind)
   }
   const db=h.drawBatch.bind(h),render=s.render.bind(s);let sub
   h.drawBatch=(frame,off)=>{const ok=db(frame,off);if(ok&&!off)sub={...frame,draws:frame.draws.slice()};return ok}
   s.render=function(time){
     const ok=render(time);if(!ok||!sub)return ok
     const c=p.lastPaintedCut||p.displayedCut,vw=v.camera.getView()
     push('frames',{cut:c.spec.id,heading:vw.headingDegrees,range:vw.rangeMeters,tilt:vw.tiltDegrees,
       desired:n.version,version:c.spec.viewVersion,draws:p.lastDrawCount,root:c===p.rootCut,
       current:c===p.displayedCut&&c.spec.viewVersion===n.version&&s.previewVersion===n.version,
       cover:c!==p.displayedCut,pool:pool(),source:c.spec.images===p.rootCut.spec.images})
     const angle=a.heading===null?Infinity:Math.abs(Math.atan2(Math.sin((vw.headingDegrees-a.heading)*Math.PI/180),Math.cos((vw.headingDegrees-a.heading)*Math.PI/180)))
     const settled=!!(c===p.displayedCut&&c.spec.viewVersion===n.version&&s.previewVersion===n.version&&c.spec.imageryCoherence?.coherent)
     const seenKey=c.spec.id+'/'+(settled?'settled':'initial')
     if(angle>1e-7||a.seen.has(seenKey))return ok
     a.seen.add(seenKey)
     try{
       const w=window.panQualityOracle(s,sub,true,false,true)
       const overlaps=w.spatial.overlaps.filter(([x,y])=>!root(x)&&!root(y))
       const coarse=new Set(overlaps.map(([x])=>x)),byLayout={}
       for(const d of c.spec.draws)for(const st of d.subtiles||[]){
         if(!coarse.has(st.textureKey))continue
         const k=[d.baseRing?'ring':'front',d.oddSub?'odd':'even',d.anchor[0],st.k].join('/')
         byLayout[k]=(byLayout[k]||0)+1
       }
       const missing=overlaps.filter(([x,y])=>{
         const [z,r,c]=y.split('/').slice(2).map(Number)
         return !s.imageryPool.hasResident(z,r,c,false)
       }).length
       const nonRootAncestor=!settled&&(!!s.imageryWork||c.spec.imageryError===null)&&Object.entries(w.all.imagery).some(([z,cnt])=>Number(z)>0&&cnt>0)
       push('witnesses',{cut:c.spec.id,cover:c!==p.displayedCut,heading:vw.headingDegrees,quality:c.spec.imageryError,
         current:c===p.displayedCut&&c.spec.viewVersion===n.version&&s.previewVersion===n.version,
         gap:nonRootAncestor,witness:w,nonRootOverlaps:overlaps,missing,byLayout})
     }catch(error){push('errors',{cut:c.spec.id,error:String(error)})}
     return ok
   }
   for(const type of ['pointerdown','pointermove','pointerup'])document.querySelector('canvas').addEventListener(type,e=>{
     if(type!=='pointermove'||e.buttons)push('events',{type,trusted:e.isTrusted})
   },{capture:true,passive:true})
   return true
  })()`)
  await evaluate(`${viewer}.camera.setView({...(${viewer}.camera.getView()),target:${JSON.stringify(target)},rangeMeters:${range},tiltDegrees:45,headingDegrees:0});true`)
  report.initial=await until('Taian initial exact pose',s=>terminal(s)&&Math.abs(s.view.rangeMeters-range)<.1,40000)
  assert(report.initial.viewport[0]>=1600&&report.initial.viewport[1]>=800)
  await evaluate(`(async()=>{const r=await fetch('/__interrupt-delay/1',{method:'POST'});if(!r.ok)throw Error('Missing delay fixture');return true})()`)
  // The first four turns reproduce the measured 192 MiB saturation. Two
  // resident returns include a long trusted drag, not just a public setter.
  const turns=[[15,1],[45,1],[90,1],[90,1],[-90,8],[90,8]]
  for(let i=0;i<turns.length;i++){
   const [degrees,steps]=turns[i],label='yaw-'+(i+1),before=await sample(),heading=before.view.headingDegrees+degrees
   const row={label,degrees,steps,before,warm:i>=4};report.actions.push(row)
   row.reuse=await evaluate(`(()=>{
     const a=window.__orbitResidentAudit,s=${viewer}.runtime.scene,p=s.imageryPool
     a.label=${JSON.stringify(label)};a.heading=${heading};a.seen.clear()
     const current=s.settledImagery?.settled?.targetKeys,prior=a.lastTarget
     a.lastTarget=current
     if(!current||!prior)return null
     return {combined:new Set([...current,...prior]).size,previous:prior.size,
       retained:[...prior].filter(k=>p.slots.get(k)?.state==='resident').length}
   })()`)
   await yaw(degrees,steps)
   row.after=await until(label,s=>terminal(s)&&Math.abs(Math.atan2(Math.sin((s.view.headingDegrees-heading)*Math.PI/180),Math.cos((s.view.headingDegrees-heading)*Math.PI/180)))<1e-7,30000)
   assert(angular(row.after.view.headingDegrees,heading)<1e-5,'Accepted yaw changed')
   assert(Math.abs(row.after.view.rangeMeters-range)<.01&&Math.abs(row.after.view.tiltDegrees-45)<.00001,'Yaw changed range or tilt')
   save();console.log(label,row.after.view.headingDegrees,row.after.texture/1048576,'poolTextures',row.after.poolTextures)
  }
  report.trace=await evaluate(`(({frames,stages,events,witnesses,errors,ready,residency})=>({frames,stages,events,witnesses,errors,ready,residency}))(window.__orbitResidentAudit)`)
  const t=report.trace
  assert(t.events.length&&t.events.every(e=>e.trusted)&&!t.errors.length)
  assert(t.frames.every(f=>f.draws>0&&f.source&&f.pool.texture<=f.pool.limits[0]&&f.pool.gpu<=f.pool.limits[1]&&f.pool.geometry<=f.pool.limits[2]))
  assert(report.actions.every(a=>a.after.bridges===report.initial.bridges),'Local rotation used a global root bridge')
  assert(Math.max(...t.frames.map(f=>f.pool.texture))>=190*1048576,'Texture-pressure counterexample was not exercised')
  const omitted=t.stages.filter(s=>s.kind==='geometry'&&s.label!=='initial'&&s.missed.count)
  assert(!omitted.length,'Resident texture was replaced by a root: '+JSON.stringify(omitted[0]))
  assert(t.witnesses.every(w=>w.witness.all.wrongSource===0),'Wrong-source pixels submitted during orbit')
  for(const row of report.actions){
   const ws=t.witnesses.filter(w=>w.label===row.label)
   assert(ws.length,'No submitted pixel witness for '+row.label)
   const last=ws.at(-1),all=last.witness.all
   assert(!last.nonRootOverlaps.length,'Settled pose overlapped non-root geographic domains')
   if(row.warm)assert(ws.every(w=>!w.nonRootOverlaps.length),'Warm return overlapped non-root geographic domains')
   assert(last.current&&last.witness.spatial.coherent&&(all.imagery[0]||0)<=all.covered*.0001,'Final cut has coarse islands')
   const events=t.events.filter(e=>e.label===row.label)
   row.recoveryMs=row.after.at-events.at(-1).at
   if(row.warm){
     assert(row.reuse&&row.reuse.retained===row.reuse.previous,
       'Reverse orbit lost the previous view before input: '+row.label+' '+JSON.stringify(row.reuse))
     const level=row.after.scene.imagery.coherence.uniformLevel
     assert(Number.isInteger(level)&&ws.every(w=>Object.entries(w.witness.all.imagery).reduce((sum,[z,count])=>
       sum+(Number(z)<level?count:0),0)<=w.witness.all.covered*.0001),
       'Warm orbit briefly reduced resident detail: '+row.label+' '+JSON.stringify(ws.map(w=>[w.cut,w.witness.all.imagery])))
     const final=t.ready.find(x=>x.id===row.after.cut)
     assert(final?.missingTextureBytes===0,'Warm return required a new texture upload')
   }
  }
  assert(t.witnesses.some(w=>w.gap),'No local ancestor coverage was published under the measured image delay')
  assert(t.stages.some(s=>s.kind==='wave'),'Fine image regions did not publish progressively')
  report.status='passed'
 }catch(error){report.error=String(error)}
 finally{
  try{if(!report.trace)report.trace=await evaluate(`window.__orbitResidentAudit?(({frames,stages,events,witnesses,errors,ready})=>({frames,stages,events,witnesses,errors,ready}))(window.__orbitResidentAudit):null`)}catch(error){report.traceError=String(error)}
  try{report.cleanup=await evaluate(`(async()=>{const v=${viewer};if(window.__orbitResidentAudit)window.__orbitResidentAudit.heading=null;
    window.__terraProductDemo.destroy();await v.destroy();const r=v.diagnostics.snapshot().resources;
    return{cpu:r.cpuBytes,gpu:r.gpuBytes,requests:r.physicalInFlight,core:r.coreDrained}})()`)
    assert.deepEqual(report.cleanup,{cpu:0,gpu:0,requests:0,core:true})
  }catch(error){report.status='failed';report.cleanupError=String(error)}
  save();await evaluate('document.documentElement.dataset.terraEvidenceStatus='+JSON.stringify(report.status))
 }
}
