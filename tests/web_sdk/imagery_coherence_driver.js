'use strict'

// The December 8 Taian ready-mosaic counterexample, followed by real wheel
// and orbit motion, a warm revisit, and a source change. The image fixture
// deliberately differs across pyramid levels; settle is checked using GPU
// texture identities, not the planner's own coherence assertion.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const viewer='window.__terraProductDemo?.viewer'
const target={longitudeDegrees:117+4/60+8.9/3600,latitudeDegrees:36+13/60+21.2/3600,heightMeters:0}
const range=131368.6
module.exports=async({evaluate,call,deadline})=>{
 const dir=process.env.TERRA_PRODUCT_CASE_DIR,report={schema:'terra.imagery-coherence-product.v1',status:'failed',poses:[],actions:[]}
 const save=()=>fs.writeFileSync(path.join(dir,'case.json'),JSON.stringify(report,null,2)+'\n')
 const sample=()=>evaluate(`(()=>{const v=${viewer};if(!v)return null;const s=v.runtime.scene,p=s.pipeline,c=p.displayedCut?.spec
   return {at:performance.now(),view:v.camera.getView(),scene:v.getStatus().scene,source:c?.images.identity,
     working:!!s.imageryWork,fade:!!p.fading,draws:p.lastDrawCount,cut:c?.id,textureBytes:p.gpuTextureBytes,
     gpuBytes:p.gpuBytes,phase:s.navigation.phase,error:v.getStatus().error}
 })()`)
 const terminal=s=>s.scene.coverage.current&&!s.working&&!s.fade&&s.scene.settled&&s.phase==='settled'
 async function until(label,predicate,ms=42000){
  const end=Math.min(Date.now()+ms,deadline-12000);let s
  do{s=await sample();if(s?.error){
    report.failure={label,state:s,details:await evaluate(`(()=>{const n=${viewer}.runtime.scene.navigation,p=n.pipeline
      return {version:n.version,metrics:n.metrics,latest:n.latest,cause:n.error?.cause?.code||n.error?.cause?.name,
        terrainInFlight:p.terrainPhysicalInFlight,inputs:p.inputBytes(),capacity:p.inputCapacity()}})()`)}
    throw Error(s.error)
  }if(s&&predicate(s))return s;await sleep(40)}while(Date.now()<end)
  throw Error(label+' timeout: '+JSON.stringify(s))
 }
 const setView=(tilt=0)=>evaluate(`${viewer}.camera.setView({...(${viewer}.camera.getView()),target:${JSON.stringify(target)},rangeMeters:${range},tiltDegrees:${tilt},headingDegrees:0});true`)
 const point=()=>evaluate(`(()=>{const b=document.querySelector('canvas').getBoundingClientRect();return{x:b.x+b.width*.5,y:b.y+b.height*.5}})()`)
 const mark=name=>evaluate(`window.__coherenceAudit.label=${JSON.stringify(name)};performance.now()`)
 async function wheel(delta,count){
  const p=await point()
  for(let i=0;i<count;i++){await call('Input.dispatchMouseEvent',{type:'mouseWheel',...p,deltaX:0,deltaY:delta});await sleep(35)}
 }
 async function tilt(amount){
  const p=await point(),dy=-amount/.2
  await call('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'right',buttons:2,clickCount:1})
  for(let i=1;i<=12;++i){
   await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x,y:p.y+dy*i/12,button:'right',buttons:2})
   await sleep(12)
  }
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y+dy,button:'right',buttons:0,clickCount:1})
 }
 async function action(name,fn){
  const a={name,before:await sample(),start:await mark(name)}
  report.actions.push(a);await fn();a.end=await evaluate('performance.now()');save()
  return a
 }
 async function checkpoint(name,predicate,expectedLevel,limited=false){
  const s=await until(name,s=>terminal(s)&&predicate(s))
  const witness=await evaluate(`window.panQualityOracle(${viewer}.runtime.scene,window.__coherenceAudit.sub,true,false,true)`)
  const png=await call('Page.captureScreenshot',{format:'png',fromSurface:true})
  fs.writeFileSync(path.join(dir,name+'.png'),Buffer.from(png.data,'base64'))
  report.poses.push({name,state:s,witness});save()
  assert(s.scene.terrain.targetMet&&s.scene.imagery.coherence?.coherent)
  assert(witness.all.covered>=witness.all.pixels*.99&&witness.all.wrongSource===0)
  assert(witness.spatial.coherent,'Submitted imagery contains overlapping geographic domains '+JSON.stringify(witness.spatial))
  assert((witness.all.imagery[0]||0)<=witness.all.covered*.0001,'Unexpected root-level imagery island')
  if(limited)assert(s.scene.status==='source-limited')
  else assert(s.scene.status==='ready'&&s.scene.imagery.errorPixels<=1.25)
  if(expectedLevel!==undefined){
   assert.equal(s.scene.imagery.coherence.uniformLevel,expectedLevel)
   assert.deepEqual(Object.keys(witness.all.imagery).filter(x=>x!=='0'),[String(expectedLevel)])
  }
  return s
 }
 try{
  await until('initial surface',s=>s.draws>0,24000)
  await evaluate(fs.readFileSync(path.join(__dirname,'pan_quality_oracle.js'),'utf8')+'\ntrue')
  await evaluate(`(()=>{
    const v=${viewer},s=v.runtime.scene,p=s.pipeline,h=p.renderHAL,n=s.navigation
    const a=window.__coherenceAudit={label:'initial',frames:[],events:[],sub:null}
    const db=h.drawBatch.bind(h),render=s.render.bind(s)
    h.drawBatch=(f,off)=>{const ok=db(f,off);if(ok&&!off)a.sub={...f,draws:f.draws.slice()};return ok}
    s.render=function(time){
      const ok=render(time),c=p.lastPaintedCut||p.displayedCut
      if(ok&&a.frames.length<10000)a.frames.push({at:performance.now(),label:a.label,view:v.camera.getView(),
        draws:p.lastDrawCount,cut:c?.spec.id,root:c===p.rootCut,source:c?.spec.images.identity,
        rootSource:p.rootCut?.spec.images.identity,current:c?.spec.viewVersion===n.version&&s.previewVersion===n.version})
      return ok
    }
    for(const type of ['wheel','pointermove'])document.querySelector('canvas').addEventListener(type,e=>{
      if(type==='wheel'||e.buttons)a.events.push({type,label:a.label,at:performance.now(),trusted:e.isTrusted})
    },{capture:true,passive:true})
    return true
  })()`)
  await mark('screenshot');await setView()
  const start=await checkpoint('screenshot',s=>Math.abs(s.view.rangeMeters-range)<.1,10)
  const zoom=await action('zoom-in',()=>wheel(-120,4))
  zoom.after=await checkpoint('zoom-in',s=>s.view.rangeMeters<range*.8)
  const out=await action('zoom-out',()=>wheel(120,4))
  out.after=await checkpoint('zoom-out',s=>s.view.rangeMeters>zoom.after.view.rangeMeters*1.2)
  assert(Math.abs(out.after.view.rangeMeters/range-1)<.01,'Reciprocal wheel did not restore range')
  const orbit=await action('flatten',()=>tilt(45))
  orbit.after=await checkpoint('oblique',s=>s.view.tiltDegrees>44.9)
  const back=await action('pullback',()=>tilt(-45))
  back.after=await checkpoint('pullback',s=>s.view.tiltDegrees<.1)
  await mark('warm-revisit');await setView()
  await checkpoint('warm-revisit',s=>Math.abs(s.view.rangeMeters-range)<.1&&s.view.tiltDegrees<.01,10)
  async function source(id){
   await evaluate(`(()=>{const v=${viewer};v.imagery.setSource(window.TerraWebSdk.imagery.resolveImageryProfile(${JSON.stringify(id)},'',${JSON.stringify(id)},location.origin));return true})()`)
  }
  const blue=await action('source-blue-marble',()=>source('blue-marble'))
  blue.after=await checkpoint('source-blue-marble',s=>s.source==='blue-marble',7,true)
  const tdt=await action('source-tianditu',()=>source('tianditu-img-c'))
  tdt.after=await checkpoint('source-tianditu',s=>s.source==='tianditu-img-c',10)
  const trace=await evaluate('(({frames,events})=>({frames,events}))(window.__coherenceAudit)')
  report.trace=trace
  assert(trace.events.length===32&&trace.events.every(e=>e.trusted),'Missing trusted wheel/orbit events')
  assert(trace.frames.every(f=>f.draws>0&&f.source===f.rootSource),'Interaction submitted a missing/wrong-source surface')
  const lags=[]
  for(const a of report.actions.filter(x=>['zoom-in','zoom-out','flatten','pullback'].includes(x.name))){
    const events=trace.events.filter(e=>e.label===a.name),base=a.before.view
    const frame=trace.frames.find(f=>f.label===a.name&&f.at>=events[0].at&&
      (Math.abs(f.view.rangeMeters-base.rangeMeters)>.1||Math.abs(f.view.tiltDegrees-base.tiltDegrees)>.01))
    assert(frame,'No actual accepted pose in '+a.name)
    a.firstMotionMs=frame.at-events[0].at
    lags.push(a.firstMotionMs)
    assert(a.firstMotionMs<=150,'Image work blocked ordinary input '+a.name)
  }
  report.firstMotionMaxMs=Math.max(...lags)
  report.status='passed'
 }catch(e){report.error=String(e)}
 finally{
  try{report.cleanup=await evaluate(`(async()=>{const v=${viewer};window.__terraProductDemo.destroy();await v.destroy();const r=v.diagnostics.snapshot().resources;
    return{cpu:r.cpuBytes,gpu:r.gpuBytes,requests:r.physicalInFlight,core:r.coreDrained}})()`)
    assert.deepEqual(report.cleanup,{cpu:0,gpu:0,requests:0,core:true})}
  catch(e){report.status='failed';report.cleanupError=String(e)}
  save();await evaluate('document.documentElement.dataset.terraEvidenceStatus='+JSON.stringify(report.status))
 }
}
