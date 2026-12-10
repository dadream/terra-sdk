'use strict'
const fs=require('fs'),path=require('path'),assert=require('assert')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const viewer='window.__terraProductDemo?.viewer'
module.exports=async ({evaluate,call,deadline})=>{
 const dir=process.env.TERRA_PRODUCT_CASE_DIR
 const report={status:'failed',actions:[]}
 const planar=path.basename(dir).includes('planar')
 const sample=()=>evaluate(`(()=>{
  const v=${viewer};if(!v)return null
  const r=v.runtime,s=r.scene,n=s.navigation,p=s.pipeline,c=p.displayedCut?.spec,view=v.camera.getView()
  const current=!!c&&c.images===s.images&&c.viewVersion===n.version&&s.previewVersion===n.version
  const terrain=current&&n.phase==='settled'&&Number.isFinite(c.achievedError)&&c.achievedError<=r.budget.lodThreshold*1.001&&!n.latest?.capacityPending
  const image=current&&Number.isFinite(c.imageryError)&&(c.imageryError<=s.targetPixelError||(s.adapter.source.id==='blue-marble'||!r.manifest.radius)&&c.sourceLimited&&!c.tileLimited)&&!p.fading&&!s.imageryWork
  return {at:performance.now(),view,viewport:[r.budget.cssWidth,r.budget.cssHeight],source:s.adapter.source.id,
    generation:s.imageryVersion,cut:c?.id,root:p.displayedCut===p.rootCut,restricted:c?.viewRestricted,
    desired:n.version,presented:c?.viewVersion,preview:s.previewVersion,phase:n.phase,terrain,image,
    current,active:r.interactionActive,draws:p.lastDrawCount,terrainError:c?.achievedError,
    imageryError:c?.imageryError,sourceLimited:c?.sourceLimited,sourceMaximum:s.adapter.source.maximum_level,
    eyeHeight:r.manifest.radius?Math.hypot(...s.snapshot.cameraPosition)-r.manifest.radius:s.snapshot.cameraPosition[2],
    ground:r.cameraGround,committedSource:c?.images.identity,statusSource:v.getStatus().imageryId,
    groundSampling:!!r.eyeGround?.sampling,
    textureLevels:[...new Set(c?.draws.flatMap(d=>d.bindings.map(b=>Number(b.texture.split('/')[2])))||[])],
    fixed:r.manifest.radius?[v.project([116.55,40.7486,0]),v.project([116.57,40.7486,0])]:[v.project([290,300,0]),v.project([310,300,0])],
    error:v.getStatus().error}
 })()`)
 const ready=s=>s&&s.draws>0&&!s.root&&s.current&&s.terrain&&s.image&&!s.active&&!s.ground?.constrained
 async function until(label,test,ms=18000){
  const end=Math.min(Date.now()+ms,deadline-8000)
  let s
  do{ s=await sample();if(s?.error)throw Error(label+': '+s.error);if(test(s))return s;await sleep(35) }while(Date.now()<end)
  throw Error(label+' timed out: '+JSON.stringify(s))
 }
 const snapshotKey=s=>JSON.stringify([s.view.target.longitudeDegrees??s.view.target.x,s.view.target.latitudeDegrees??s.view.target.y,s.view.target.heightMeters,
    s.view.rangeMeters,s.view.headingDegrees,s.view.tiltDegrees,...s.viewport,s.generation])
 const capture=async label=>{
  const data=await call('Page.captureScreenshot',{format:'png',fromSurface:true})
  fs.writeFileSync(path.join(dir,label+'.png'),Buffer.from(data.data,'base64'))
 }
 async function pose(tilt=0,heading=0){
  await evaluate(`(()=>{
    const v=${viewer},s=v.runtime.scene
    window.__basicAudit.trace=null
    if(!${planar}&&s.adapter.source.id!=='tianditu-img-c')
      v.imagery.setSource(window.TerraWebSdk.imagery.resolveImageryProfile('tianditu-img-c','','tianditu-img-c',location.origin))
    v.camera.setView({...v.camera.getView(),target:${planar?'{x:300,y:300,heightMeters:0}':'{longitudeDegrees:116.5623,latitudeDegrees:40.7486,heightMeters:0}'},
      rangeMeters:${planar?200:14000},headingDegrees:${heading},tiltDegrees:${tilt}})
    return true
  })()`)
  return until('detailed initial pose',s=>ready(s)&&Math.abs(s.view.rangeMeters-(planar?200:14000))<.01,30000)
 }
 const point=(fx=.5,fy=.5)=>evaluate(`(()=>{const b=document.querySelector('canvas').getBoundingClientRect();return {x:b.x+b.width*${fx},y:b.y+b.height*${fy}}})()`)
 async function click(id){
  const p=await evaluate(`(()=>{const b=document.getElementById(${JSON.stringify(id)}).getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()`)
  for(const [type,buttons] of [['mousePressed',1],['mouseReleased',0]])await call('Input.dispatchMouseEvent',{type,...p,button:'left',buttons,clickCount:1})
 }
 async function wheel(p,deltaY){
  await call('Input.dispatchMouseEvent',{type:'mouseWheel',...p,deltaX:0,deltaY})
 }
 async function drag(p,offsets,right=false,hold=0,row=null){
  const button=right?'right':'left',buttons=right?2:1
  const inject=(type,x,y,mask)=>call('Input.dispatchMouseEvent',{type,x,y,button,buttons:mask,clickCount:1})
  await inject('mousePressed',p.x,p.y,buttons)
  for(const [x,y] of offsets){await inject('mouseMoved',p.x+x,p.y+y,buttons);await sleep(33)}
  if(hold){
   row.beforeHold=await sample()
   await sleep(hold)
   row.beforeRelease=await sample()
  }
  const [x,y]=offsets.at(-1)
  await inject('mouseReleased',p.x+x,p.y+y,0)
 }
 const metrics=()=>evaluate(`(()=>{
  const d=${viewer}.diagnostics.snapshot();return {input:d.frameCoordinator.inputToSubmit,
    capacityStops:d.navigation.capacityStops,textureEvictions:d.resources.textureCacheEvictions,
    geometryEvictions:d.resources.geometryCacheEvictions,rootBridges:d.resources.rootBridges,
    fallbacks:d.resources.projectionFallbacks,obsoleteStages:d.resources.obsoleteProjectionStages}
 })()`)
 async function reference(){
  return evaluate(`(async()=>{
   const v=${viewer},view=v.camera.getView(),p=${planar?'[320,300]':'[116.5900,40.7486]'}
   const t=await v.queryTerrain(p)
   const coordinate=[...p,t.available?t.heightMeters:view.target.heightMeters]
   const projected=v.project(coordinate),b=document.querySelector('canvas').getBoundingClientRect()
   return {coordinate,terrainHeight:t.available,projected,point:{x:b.x+projected.x,y:b.y+projected.y}}
  })()`)
 }
 async function action(name,fn,{tilt=0,heading=0,witness=false,anchor=false}={}){
  const row={name,tilt,heading,witness,anchor,status:'failed'}
  report.actions.push(row)
  try{
   row.before=await pose(tilt,heading)
   if(!planar)assert(!row.before.ground?.pending,'Normal browse pose waited for terrain proof')
   const key=snapshotKey(row.before)
   if(anchor)row.anchorBefore=await reference()
   row.beforeMetrics=await metrics()
   if(witness)row.beforePixels=await evaluate('window.panQualityOracle('+viewer+'.runtime.scene,window.__basicAudit.submission,true)')
   await evaluate(`(()=>{
    const v=${viewer},r=v.runtime,s=r.scene
    v.diagnostics.reset()
    window.__basicAudit.trace={start:performance.now(),key:${JSON.stringify(key)},frames:[],events:[],selections:[],cancelled:[],witness:${witness}}
    performance.setResourceTimingBufferSize(10000)
    return true
   })()`)
   await fn(row)
   if(name!=='wheel-reversal')await until('operation changed pose/source',s=>s&&snapshotKey(s)!==key,12000)
   else await sleep(140)
   row.after=await until('operation settled',ready,20000)
   if(anchor)row.anchorAfter=await evaluate(`${viewer}.project(${JSON.stringify(row.anchorBefore.coordinate)})`)
   row.afterMetrics=await metrics()
   row.trace=await evaluate(`(()=>{
     const t=window.__basicAudit.trace
     t.network=performance.getEntriesByType('resource').filter(e=>e.startTime>=t.start&&e.name.includes('/terra/v1/')).map(e=>({path:new URL(e.name).pathname,status:e.responseStatus,ms:e.duration,start:e.startTime}))
     window.__basicAudit.trace=null
     return t
   })()`)
   const frames=row.trace.frames
   assert(frames.some(f=>f.pose!==key),name+' did not submit a changed camera')
   // Observe the real submitted buffers, not just the navigation phase.
   assert(frames.every(f=>!f.rootOnly&&f.detail>0),name+' replaced local detail with global roots')
   assert(frames.every(f=>f.rootSource===f.committedSource),name+' mixed source generations')
   assert(frames.every(f=>f.statusSource===f.committedSource),name+' misreported committed imagery')
   assert.strictEqual(row.afterMetrics.capacityStops,row.beforeMetrics.capacityStops,name+' stopped for terrain capacity')
   assert.strictEqual(row.afterMetrics.rootBridges,row.beforeMetrics.rootBridges,name+' used a global root bridge')
   assert.strictEqual(row.afterMetrics.fallbacks,row.beforeMetrics.fallbacks,name+' fell back to roots')
   assert.strictEqual(row.after.view.target.heightMeters,row.before.view.target.heightMeters,name+' changed the orbit pivot height')
   const zoomIn=name==='zoom-in-button'||name.startsWith('wheel-in-')
   const zoomOut=name==='zoom-out-button'||name.startsWith('wheel-out-')
   const spacing=s=>Math.hypot(s.fixed[0].x-s.fixed[1].x,s.fixed[0].y-s.fixed[1].y)
   row.screenScale=spacing(row.after)/spacing(row.before)
   if(zoomIn)assert(row.after.eyeHeight<row.before.eyeHeight&&row.screenScale>1.04,name+' did not physically zoom in')
   if(zoomOut)assert(row.after.eyeHeight>row.before.eyeHeight&&row.screenScale<.96,name+' did not physically zoom out')
   if(name==='wheel-reversal') {
     assert(Math.abs(row.after.view.rangeMeters/row.before.view.rangeMeters-1)<.001,'Reciprocal wheel changed the range')
     assert(Math.abs(row.screenScale-1)<.005,'Reciprocal wheel changed physical scale')
   }
   if(anchor) {
     row.anchorDrift=Math.hypot(row.anchorBefore.projected.x-row.anchorAfter.x,row.anchorBefore.projected.y-row.anchorAfter.y)
     assert(row.anchorDrift<=2,name+' moved the actual anchored world point by '+row.anchorDrift+' pixels')
   }
   if(row.beforeRelease) {
     const p=row.beforeRelease.view.target,q=row.after.view.target
     assert(Math.hypot((q.longitudeDegrees??q.x)-(p.longitudeDegrees??p.x),
       (q.latitudeDegrees??q.y)-(p.latitudeDegrees??p.y))<1e-8,'Releasing a stationary held drag restarted inertia')
   }
   if(!planar && !name.startsWith('source-switch'))assert(frames.every(f=>f.imagery>0),name+' discarded all fine imagery')
   if(witness) {
     const w=row.trace.firstWitness
     assert(w&&!row.trace.witnessError,name+' lacked a GPU pixel witness')
     assert(w.center.covered>=w.center.pixels*.99&&w.center.wrongSource===0,name+' left a central hole or mixed source pixels')
     assert((w.center.terrain[0]||0)<=w.center.pixels*.05,name+' painted global root terrain over central detail')
     if(!name.startsWith('source-switch'))assert((w.center.imagery[0]||0)<=w.center.pixels*.05,name+' painted L0 texture over central detail')
   }
   if(planar)assert(row.after.textureLevels.includes(row.after.sourceMaximum),'Planar did not reach the available source level')
   assert(row.trace.events.some(e=>e.trusted)||name==='resize-window'||name.startsWith('source-switch'),name+' lacked real input')
   row.status='completed'
  }catch(e){
   row.error=String(e)
   try{row.trace=await evaluate('window.__basicAudit.trace');await evaluate('window.__basicAudit.trace=null;true')}catch{}
  }finally{
   fs.writeFileSync(path.join(dir,'case.json'),JSON.stringify(report,null,2))
   console.log(name,row.status,row.error||'')
  }
 }
 try{
  report.first=await until('first map',s=>s&&s.draws>0,30000)
  report.browser=await evaluate(`(()=>{
   const gl=document.querySelector('canvas').getContext('webgl2'),i=gl.getExtension('WEBGL_debug_renderer_info')
   return {userAgent:navigator.userAgent,renderer:gl.getParameter(i.UNMASKED_RENDERER_WEBGL)}
  })()`)
  await evaluate(fs.readFileSync(path.join(__dirname,'pan_quality_oracle.js'),'utf8')+'\ntrue')
  await evaluate(`(()=>{
   const v=${viewer},r=v.runtime,s=r.scene,p=s.pipeline,n=s.navigation,hal=p.renderHAL
   const audit=window.__basicAudit={trace:null,submission:null}
   const meta=new WeakMap(),drawBatch=hal.drawBatch.bind(hal),render=s.render.bind(s)
   hal.drawBatch=(frame,offscreen)=>{
    const ok=drawBatch(frame,offscreen)
    if(ok&&!offscreen)audit.submission={...frame,draws:frame.draws.slice()}
    return ok
   }
   s.render=function(time){
    const old=p.displayedCut,frame=s.frame
    const reusable=old&&frame?.reusesProjection?!!frame.reusesProjection(old.spec,false):null
    const ok=render(time),t=audit.trace
    if(ok&&t){
     const plan=p.displayedCut,root=p.rootCut,view=v.camera.getView()
     for(const c of new Set([root,plan,p.lastPaintedCut]))if(c&&!meta.has(c.resolved[0])){
      c.resolved.forEach((draw,i)=>{
       const d=c.spec.draws[i]
       meta.set(draw,{root:c===root,terrain:Number(d.positions.split('/')[1]),imagery:Math.max(...d.bindings.map(b=>Number(b.texture.split('/')[2])))})
      })
     }
     let detail=0,imagery=0,terrain=0
     for(const d of audit.submission.draws){const m=meta.get(d);if(m){if(!m.root)++detail;terrain=Math.max(terrain,m.terrain);imagery=Math.max(imagery,m.imagery)}}
     const pose=JSON.stringify([view.target.longitudeDegrees??view.target.x,view.target.latitudeDegrees??view.target.y,view.target.heightMeters,view.rangeMeters,view.headingDegrees,view.tiltDegrees,r.budget.cssWidth,r.budget.cssHeight,s.imageryVersion])
     const row={at:performance.now(),pose,view,viewport:[r.budget.cssWidth,r.budget.cssHeight],generation:s.imageryVersion,
       rootOnly:detail===0,detail,imagery,terrain,cut:plan.spec.id,root:plan===root,restricted:plan.spec.viewRestricted,
       matchedSource:plan.spec.images===s.images,committedSource:plan.spec.images.identity,rootSource:root.spec.images.identity,statusSource:v.getStatus().imageryId,previousReusable:reusable,previousCut:old?.spec.id,
       desired:n.version,presented:plan.spec.viewVersion,preview:s.previewVersion,phase:n.phase,
       rootDepthPrefix:audit.submission.rootDepthPrefix||0,draws:audit.submission.draws.length,fade:p.fading,
       current:s.previewVersion===n.version&&plan.spec.viewVersion===n.version,
       terrainError:plan.spec.achievedError,imageryError:plan.spec.imageryError}
     t.frames.push(row)
     if(t.witness&&pose!==t.key&&!t.firstWitness){
      try{t.firstWitness=window.panQualityOracle(s,audit.submission,true)}catch(e){t.witnessError=String(e)}
     }
    }
    return ok
   }
   const select=n.setView.bind(n)
   n.setView=(...args)=>{const old=n.version,r=select(...args);audit.trace?.selections.push({at:performance.now(),prior:old,next:n.version});return r}
   const cancel=p.cancelSurfacePlan.bind(p)
   p.cancelSurfacePlan=plan=>{audit.trace?.cancelled.push({at:performance.now(),id:plan.spec.id,state:plan.state,version:plan.spec.viewVersion});return cancel(plan)}
   for(const type of ['pointerdown','pointermove','pointerup','wheel','click']){
    document.addEventListener(type,e=>{
     const t=audit.trace
     if(t&&(type!=='pointermove'||e.buttons))t.events.push({at:performance.now(),stamp:e.timeStamp,type,x:e.clientX,y:e.clientY,deltaY:e.deltaY,button:e.button,trusted:e.isTrusted})
    },{capture:true,passive:true})
   }
   for(const type of ['interactionstart','interactionend','camerasettle'])
    v.on(type,e=>audit.trace?.events.push({at:performance.now(),type,semantic:e.semantic}))
   return true
  })()`)
  await action('zoom-in-button',()=>click('zoom-in'),{witness:true})
  await action('zoom-out-button',()=>click('zoom-out'),{witness:true})
  await action('wheel-in-center',async()=>wheel(await point(),-120))
  await action('wheel-out-center',async()=>wheel(await point(),120))
  await action('wheel-in-cursor',row=>wheel(row.anchorBefore.point,-120),{anchor:true})
  await action('wheel-out-cursor',row=>wheel(row.anchorBefore.point,120),{anchor:true})
  await action('wheel-reversal',async()=>{const p=await point(.72,.44);for(const d of [-120,-120,120,120]){await wheel(p,d);await sleep(35)}})
  await action('right-drag-yaw',async()=>drag(await point(.57,.52),[[8,0],[32,0],[64,0]],true),{tilt:45,witness:true})
  await action('right-drag-tilt',async()=>drag(await point(.57,.52),[[0,-16],[0,-32],[0,-48],[0,-64]],true),{witness:true})
  await action('tilt-toggle-button',()=>click('top-down'))
  await action('hold-before-release',async row=>drag(await point(.55,.52),[[16,0],[32,0],[48,0]],false,700,row))
  await action('resize-window',async()=>call('Emulation.setDeviceMetricsOverride',{width:1000,height:600,deviceScaleFactor:1,mobile:false}))
  await call('Emulation.clearDeviceMetricsOverride')
  await sleep(150)
  if(!planar)await action('source-switch-tianditu-to-blue-marble',()=>evaluate(`(()=>{
    const select=document.querySelector('#imagery-profile');select.value='blue-marble';select.dispatchEvent(new Event('change'));return true
  })()`),{witness:true})
  assert(report.actions.every(row=>row.status==='completed'),'One or more basic operations failed')
  report.status='passed'
 }catch(e){report.error=String(e)}
 finally{
  try{
   report.cleanup=await evaluate(`(async()=>{
    const v=${viewer};if(!v)throw Error('No viewer')
    window.__basicAudit.trace=null
    window.__terraProductDemo.destroy();await v.destroy()
    const d=v.diagnostics.snapshot().resources
    return {cpu:d.cpuBytes,gpu:d.gpuBytes,requests:d.physicalInFlight,core:d.coreDrained}
   })()`)
   assert.deepStrictEqual(report.cleanup,{cpu:0,gpu:0,requests:0,core:true})
  }catch(e){report.status='failed';report.cleanupError=String(e)}
  fs.writeFileSync(path.join(dir,'case.json'),JSON.stringify(report,null,2)+'\n')
  await evaluate('document.documentElement.dataset.terraEvidenceStatus='+JSON.stringify(report.status==='passed'?'passed':'failed'))
 }
}
