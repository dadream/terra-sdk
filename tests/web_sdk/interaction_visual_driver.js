'use strict'
const mouseSamples=require('./mouse_samples')

// Product negative cases for the two observed failures. The visual phase
// uses real submitted buffers/texture identities and an untimed GPU
// witness; the orbit phase measures trusted input with no pixel readback.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const viewer='window.__terraProductDemo?.viewer'
const nearRange=1609.0307747332129, farRange=6791.229460335199
const close=(a,b,t=.02)=>Math.abs(a-b)<=t
module.exports=async({evaluate,call,deadline})=>{
 const dir=process.env.TERRA_PRODUCT_CASE_DIR,kind=path.basename(dir).includes('outward')?'outward':'orbit'
 const report={schema:'terra.web-interaction-visual.v1',kind,status:'failed',actions:[],visual:[]}
 const save=()=>fs.writeFileSync(path.join(dir,'case.json'),JSON.stringify(report,null,2)+'\n')
 const sample=()=>evaluate(`(()=>{
  const v=${viewer};if(!v)return null
  const r=v.runtime,s=r.scene,n=s.navigation,p=s.pipeline,c=p.displayedCut?.spec,st=v.getStatus()
  return {at:performance.now(),view:v.camera.getView(),ground:r.cameraGround,intent:r.requestedCamera,
   phase:n.phase,desired:n.version,presented:c?.viewVersion,preview:s.previewVersion,cut:c?.id,draws:p.lastDrawCount,
   scene:st.scene,active:r.interactionActive,pending:!!r.cameraGround?.pending,sampling:!!r.eyeGround.sampling,
   imageryWork:!!s.imageryWork,fade:!!p.fading,
   rootBridges:p.surfaceMetrics.rootBridges,
   capacityStops:n.metrics.capacityStops,error:st.error}
 })()`)
 const current=s=>s.scene.coverage.current&&s.presented===s.desired&&s.preview===s.desired
 const terminal=s=>current(s)&&s.phase==='settled'&&!s.pending&&!s.active&&!s.imageryWork&&!s.fade
 async function until(label,predicate,ms=30000){
  const end=Math.min(Date.now()+ms,deadline-13000);let s
  do{s=await sample();if(s?.error)throw Error(s.error);if(s&&predicate(s))return s;await sleep(50)}while(Date.now()<end)
  throw Error(label+' timeout: '+JSON.stringify(s))
 }
 const point=(x=.62,y=.69)=>evaluate(`(()=>{const b=document.querySelector('canvas').getBoundingClientRect();return{x:b.x+b.width*${x},y:b.y+b.height*${y}}})()`)
 const label=name=>evaluate(`(()=>{window.__visualAudit.label=${JSON.stringify(name)};return performance.now()})()`)
 async function wheel(delta,count){const p=await point();for(let i=0;i<count;i++){await call('Input.dispatchMouseEvent',{type:'mouseWheel',...p,deltaX:0,deltaY:delta});await sleep(30)}}
 async function pan(){
  const p=await point()
  await call('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'left',buttons:1,clickCount:1})
  try{
   for(let dx=10;dx<=30;dx+=10){
    await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x+dx,y:p.y,button:'left',buttons:1})
    await sleep(45)
   }
  }finally{
   await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x+30,y:p.y,button:'left',buttons:0,clickCount:1})
  }
 }
 async function tilt(amount,steps=24,interval=12){
  const p=await point(.55,.55)
  await call('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'right',buttons:2,clickCount:1})
  for(let i=1;i<=steps;i++){
   await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x,y:p.y-amount/.2*i/steps,button:'right',buttons:2})
   await sleep(interval)
  }
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x,y:p.y-amount/.2,button:'right',buttons:0,clickCount:1})
 }
 async function act(name,fn,wait=75){
  const before=await sample(),row={name,before,start:await label(name)}
  report.actions.push(row);await fn();row.end=await evaluate('performance.now()')
  await sleep(wait);row.after=await sample();save();return row
 }
 const setDelay=on=>evaluate(`fetch('/__interrupt-delay/${on?1:0}',{method:'POST'}).then(r=>r.ok)`)
 async function coldTarget(){
  // Startup can leave spare ancestors in the pool. Evict only L14 before
  // the gesture. Keep all finer tiles and observe normal delivery thereafter.
  report.coldTarget=await evaluate(`(()=>{
   const pool=${viewer}.runtime.scene.imageryPool
   let evicted=0
   for(const s of pool.slots.values())if(s.level===14&&s.state==='resident'&&!s.fadePinCount&&pool.retireTile(s))++evicted
   return {evicted,levels:pool.occupiedLevels}
  })()`)
  const levels=report.coldTarget.levels
  assert(!levels.includes(14)&&levels.includes(15)&&levels.includes(17),'Expected cold L14 and warm L15/L17: '+levels)
 }
 async function inspectVisual(name,final){
  return evaluate(`(()=>{
   const a=window.__visualAudit,rows=a.pixels.filter(x=>x.label===${JSON.stringify(name)})
   const target=rows.findLast(x=>x.current&&x.target&&x.cut===${JSON.stringify(final.cut)})
   if(!target)throw Error('Final actual pixel witness absent')
   const tag=(m,i)=>m[i]+m[i+1]*256+m[i+2]*65536
   // Independently reconstruct the available parent chain of each
   // depth-tested destination texture, including its source generation.
   const parents=target.tags.map(t=>{
    if(!t)return []
    const [kind,source,z,r,c]=t.texture.split('/'),keys=[]
    for(let j=Number(z);j>=0;--j){
     const scale=2**(z-j)
     keys.push([kind,source,j,Math.floor(r/scale),Math.floor(c/scale)].join('/'))
    }
    return keys
   })
   let last
   const result=rows.map(x=>{
    const m=x.map,t=target.map,compare=x.current&&!x.fading&&x.geometry===target.geometry&&
     Math.abs(x.range-target.range)<.001
    // Test the ground retained at the off-center wheel pivot as well
    // as every overlapping pixel after the wheel stops. The candidate's
    // own level cap is not an independent lower bound on image quality.
    const stopped=Math.abs(x.range-target.range)<.001,w=x.width,h=m.length/4/w
    const expected=compare&&parents.map(keys=>x.target||x.label==='outward-warm'?keys[0]:keys.find(k=>x.resident.has(k)))
    const parent=compare&&x.tags.map(t=>{
     if(!t)return
     const [kind,source,z,r,c]=t.texture.split('/')
     return [kind,source,z-1,Math.floor(r/2),Math.floor(c/2)].join('/')
    })
    let over=0,missingParent=0,wrongAncestor=0,compared=0,regressed=0,retained=0,pivot=0,blurred=0,bridge=0
    for(let y=Math.floor(.28*h);y<.34*h;y++)for(let u=Math.floor(.59*w);u<.65*w;u++){
     const i=(y*w+u)*4
     if(!m[i+3]||!t[i+3])continue
     ++pivot
     const actual=x.tags[tag(m,i)],id=tag(t,i),wanted=target.tags[id]
     if(actual.imagery<wanted.imagery){
      ++blurred
      // At an intermediate stop, allow exactly the direct parent
      // while the target is cold or blending in. Do not mask a drop
      // below that parent or the loss of an available target.
      if(!x.target&&actual.imagery===wanted.imagery-1&&
         (actual.texture===parents[id][1]&&!x.resident.has(wanted.texture)||
          x.fading&&actual.texture===wanted.texture))++bridge
     }
    }
    if(stopped)for(let i=0;i<m.length;i+=4){
     if(!m[i+3]||!t[i+3])continue
     const actual=x.tags[tag(m,i)],id=tag(t,i),wanted=target.tags[id]
     if(!actual.terrain||!wanted.terrain)continue
     const prev=last&&last.tags[tag(last.map,i)]
     if(prev?.terrain){
      ++retained
      if(actual.imagery<Math.min(prev.imagery,wanted.imagery))++regressed
     }
     if(!compare)continue
     ++compared
     if(actual.imagery>wanted.imagery){
      ++over
      if(!x.target&&parent[tag(m,i)]===wanted.texture&&!x.resident.has(wanted.texture)&&
         !x.resident.has(parents[id][1]))++missingParent
     }
     if(actual.texture!==expected[id])++wrongAncestor
    }
    if(stopped)last=x
    return {cut:x.cut,current:x.current,range:x.range,step:x.step,cover:x.cover,target:x.target,pivot,blurred,bridge,retained,regressed,
     imagery:x.all.imagery,pixels:x.all.pixels,covered:x.all.covered,wrongSource:x.all.wrongSource,
     rootTerrain:x.all.terrain['0']||0,rootImagery:x.all.imagery['0']||0,compared,over,missingParent,wrongAncestor}
   })
   a.pixels=a.pixels.filter(x=>x.label!==${JSON.stringify(name)})
   return result
  })()`)
 }
 function verifyVisual(rows,warm){
  assert(rows.length>=5,'Missing dynamic outward pixel witnesses')
  for(const step of [1,4,8,12])assert(rows.some(x=>x.step===step),'No actual wheel step '+step)
  for(const r of rows){
   assert(r.covered>=r.pixels*.99&&r.wrongSource===0,'Lost ground / wrong source: '+JSON.stringify(r))
   assert(r.rootTerrain<=r.covered*.05&&r.rootImagery<=r.covered*.05,'Global root in local outward preview: '+JSON.stringify(r))
   // At notch eight (~4.2 km) the original L17 must already be gone.
   // A missing local parent can leave an island outside the wheel pivot.
   if(r.step>=8)assert(!r.imagery[17],'Old L17 during pullback: '+JSON.stringify(r))
   assert(r.pivot>100&&r.blurred<=r.pivot*.001,'Wheel pivot fell below the destination level: '+JSON.stringify(r))
   assert(r.regressed<=Math.max(8,r.retained*.001),'Retained ground flashed to a coarser ancestor: '+JSON.stringify(r))
   if(r.compared){
    assert(r.over<=Math.max(8,r.compared*.0001),'Old overfine interior survived: '+JSON.stringify(r))
    assert(r.wrongAncestor<=Math.max(8,r.compared*.001),'Inconsistent or unnecessarily coarse ancestor: '+JSON.stringify(r))
   }
  }
  assert(rows.some(x=>x.cover),'Prepared local cover never actually painted')
  assert(rows.some(x=>x.current&&x.compared>0),'No same-geometry comparison')
  assert(rows.some(x=>x.retained>0),'No consecutive pixel witnesses at the destination pose')
  assert(rows.some(x=>x.current&&x.target),'Exact target not published')
  if(warm)assert(new Set(rows.filter(x=>x.current&&x.compared>0).map(x=>x.cut)).size===1,'Warm exact target passed through an avoidable intermediate')
 }
 function orbitMetrics(row,target,direction,limit=140){
  const t=report.trace, lo=row.start, hi=row.end+80
  const frames=t.frames.filter(f=>f.label===row.name&&f.at>=lo&&f.at<=hi)
  const moves=mouseSamples(t.events.filter(e=>e.label===row.name))
  assert(moves.length&&frames.length>3,'Missing trusted orbit sample')
  const start=row.before.view.tiltDegrees
  let last=start,changes=0,maxJump=0,longestHold=0,positionAt=moves[0].at,first=null
  for(const f of frames){
   assert(close(f.view.rangeMeters,row.before.view.rangeMeters,.02),'Orbit changed distance')
   const delta=f.view.tiltDegrees-last
   assert(delta*direction>=-.04,'Orbit changed in the wrong direction')
   if(Math.abs(delta)>.05){changes++;maxJump=Math.max(maxJump,Math.abs(delta));longestHold=Math.max(longestHold,Math.max(0,f.at-positionAt));positionAt=f.at;if(first===null)first=f.at;last=f.view.tiltDegrees}
  }
  assert(first!==null&&first-moves[0].at<=limit,'Pose stayed frozen after input')
  assert(changes>=Math.min(12,moves.length-1),'Too few actual pose changes: '+changes)
  assert(longestHold<=limit&&maxJump<=8.5,'Pose hold/jump: '+longestHold+'/'+maxJump)
  assert(close(row.after.view.tiltDegrees,target,.15),'Latest visible tilt not reached')
  const gaps=frames.slice(1).map((f,i)=>f.at-frames[i].at)
  const receipts=t.flushes.filter(f=>f.label===row.name).map(f=>t.frames.find(x=>x.at>=f.applied)?.at-f.input)
  assert(gaps.every(x=>x<=120)&&receipts.every(x=>Number.isFinite(x)&&x<=120),'Input/display stalled')
  const q=(a,p)=>a.slice().sort((x,y)=>x-y)[Math.ceil(a.length*p)-1]
  return {changes,firstMs:first-moves[0].at,longestHoldMs:longestHold,maxJumpDegrees:maxJump,frameGapP95:q(gaps,.95),frameGapMax:Math.max(...gaps),
   inputP95:q(receipts,.95),inputMax:Math.max(...receipts),triangleRange:[Math.min(...frames.map(x=>x.triangles)),Math.max(...frames.map(x=>x.triangles))]}
 }
 try{
  await until('initial root',s=>s.draws>0)
  await evaluate(fs.readFileSync(path.join(__dirname,'pan_quality_oracle.js'),'utf8')+'\ntrue')
  await evaluate(`(()=>{
   const v=${viewer},r=v.runtime,s=r.scene,p=s.pipeline,n=s.navigation,h=p.renderHAL
   const a=window.__visualAudit={kind:${JSON.stringify(kind)},label:'initial',frames:[],guards:[],events:[],flushes:[],proofs:[],decisions:[],pixels:[],keys:new Set(),geometry:new Map(),delay:false,active:true}
   const push=(k,v)=>{if(a.active&&a[k].length<6000)a[k].push({label:a.label,...v})}
   const draw=h.drawBatch.bind(h),render=s.render.bind(s);let submission
   a.checkTarget=()=>{
    const cut=p.displayedCut,spec=cut.spec,buffers=spec.resources.filter(r=>r.kind==='buffer')
    const missing=buffers.filter(r=>{
     const e=cut.pinnedByName.get(r.key)
     return !e?.available||e.epoch!==p.surfaceEpoch||!e.pins.has(cut)||e.state!=='resident'||
      e.descriptor.kind!==r.kind||e.descriptor.bytes!==r.bytes
    })
    const result=buffers.length>0&&!missing.length&&spec.images===s.images&&cut!==p.rootCut
    push('decisions',{kind:'resident-target',id:spec.id,result,coherence:spec.imageryCoherence,
      error:spec.imageryError,missing:missing.slice(0,8).map(r=>r.key)})
    return result
   }
   h.drawBatch=(frame,offscreen)=>{const ok=draw(frame,offscreen);if(ok&&!offscreen)submission={...frame,draws:frame.draws.slice()};return ok}
   a.read=(identity=false)=>window.panQualityOracle(s,submission,true,false,identity)
   a.restart=[]
   a.sweep=[]
   s.render=function(time){
    const ok=render(time)
    if(!ok||!a.active||!submission)return ok
    const c=p.lastPaintedCut||p.displayedCut,spec=c?.spec,view=v.camera.getView()
    const sweep=a.label==='outward-sweep'
    if(sweep||a.label.startsWith('restart-')){
     // The regular histogram takes the coarser level during a fade. A
     // cached fine texture on either sampler can therefore go unnoticed.
     const incoming={},outgoing={}
     const level=key=>Number(key.split('/')[2])+(key.endsWith('/children')?1:0)
     const {all,center,levelMap:m,tags}=window.panQualityOracle(s,submission,true,sweep,true,(t,n)=>{
      const sub=typeof t.part==='object'
      const prev=sub?t.part.previousTextureKey:t.draw.previous?.[t.part]?.textureKey
      const mix=sub?t.part.mix:t.draw.quadMix?.[t.part]??t.draw.mix
      const z=level(t.texture)
      incoming[z]=(incoming[z]||0)+n
      if(prev&&mix<1){
       const old=level(prev)
       outgoing[old]=(outgoing[old]||0)+n
      }
     })
     if(sweep){
      const w=h.gl.drawingBufferWidth,i=4*(Math.floor(h.gl.drawingBufferHeight*.31)*w+Math.floor(w*.62))
      const pivot=tags[m[i]+256*m[i+1]+65536*m[i+2]]
      push('sweep',{at:performance.now(),cut:spec.id,range:view.rangeMeters,pivot:pivot&&level(pivot.texture),
       incoming,outgoing,wrongSource:all.wrongSource,coverage:all.covered/all.pixels,root:c===p.rootCut})
      return ok
     }
     push('restart',{cut:spec.id,view,imagery:all.imagery,center:center.imagery,incoming,outgoing,wrongSource:all.wrongSource})
    }
    push('frames',{at:performance.now(),view,draws:submission.draws.length,triangles:submission.draws.reduce((i,d)=>i+d.count/3,0),cut:spec?.id,root:c===p.rootCut})
    if(a.kind!=='outward'||!a.label.startsWith('outward-')||!spec||c===p.rootCut)return ok
    const current=c===p.displayedCut&&spec.viewVersion===n.version&&s.previewVersion===n.version
    const step=Math.round(Math.log(view.rangeMeters/${nearRange})/.12)
    const pulse=a.label.startsWith('outward-stop-'),end=pulse?Number(a.label.split('-').pop()):12
    let key
    if((pulse?step===end:[1,4,8,12].includes(step))&&!a.keys.has(a.label+'-step-'+step))key=a.label+'-step-'+step
    else if(current&&step===end){
     if(!p.fading)key=a.label+'-cut-'+spec.id+(spec.coherentTarget?'-target':'')
     if((!key||a.keys.has(key))&&!spec.coherentTarget&&a.pixels.length<14&&performance.now()-a.lastRead>250)
      key=a.label+'-delivery-'+s.imageryPool.residencyVersion
    }
    if(!key||a.keys.has(key)||a.pixels.length>=30)return ok
    a.keys.add(key);a.lastRead=performance.now()
    const g=JSON.stringify(spec.draws.map(d=>[d.positions,d.uv,d.cell,d.indices,d.origin]))
    if(!a.geometry.has(g))a.geometry.set(g,a.geometry.size+1)
    const witness=window.panQualityOracle(s,submission,true,true,true),{levelMap,...counts}=witness
    const resident=new Set()
    for(const tile of s.imageryPool.slots.values())if(tile.state==='resident')resident.add(tile.textureKey)
    a.pixels.push({label:a.label,cut:spec.id,current,range:view.rangeMeters,step,fading:!!p.fading,resident,width:h.gl.drawingBufferWidth,
     cover:!spec.coherentTarget&&step<12,target:!!spec.coherentTarget,geometry:a.geometry.get(g),map:levelMap,...counts})
    return ok
   }
   const guard=r.guardCamera.bind(r);r.guardCamera=function(c){const out=guard(c);if(!c||c===r.camera)push('guards',{at:performance.now(),view:v.camera.getView(),ground:{...r.cameraGround}});return out}
   const ctrl=v.interactionController,flush=ctrl.flush.bind(ctrl)
   ctrl.flush=function(){const input=ctrl.pending?.inputTimeMs;try{return flush()}finally{if(Number.isFinite(input))push('flushes',{input,applied:performance.now()})}}
   for(const type of ['pointerdown','pointerrawupdate','pointermove','pointerup','wheel'])document.querySelector('canvas').addEventListener(type,e=>{
    if(type==='pointerup'||type==='wheel'||e.buttons)push('events',{at:performance.now(),type,trusted:e.isTrusted,pointerId:e.pointerId,x:e.clientX,y:e.clientY})
   },{capture:true,passive:true})
   const exact=s.queryTerrain.bind(s);s.queryTerrain=(...args)=>{a.terminalQueries=(a.terminalQueries||0)+1;return exact(...args)}
   const query=s.queryGround.bind(s)
   s.queryGround=(x,y,o={})=>{
    if(!a.delay)return query(x,y,o)
    const signal=o?.signal;push('proofs',{type:'start',at:performance.now(),x,y})
    const actual=query(x,y,o);let timer,abort
    const delay=new Promise((resolve,reject)=>{
     abort=()=>{clearTimeout(timer);reject(Object.assign(Error('cancelled resident sample delivery'),{name:'AbortError'}))}
     if(signal?.aborted)abort();else {signal?.addEventListener('abort',abort);timer=setTimeout(resolve,550)}
    })
    return Promise.allSettled([actual,delay]).then(rows=>{const failed=rows.find(x=>x.status==='rejected');if(failed)throw failed.reason;return rows[0].value})
     .then(value=>{push('proofs',{type:'end',at:performance.now()});return value},error=>{push('proofs',{type:error.name==='AbortError'?'cancel':'fail',at:performance.now()});throw error})
     .finally(()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort)})
   }
   const coord=a.kind==='outward'?{longitudeDegrees:117.10241663871307,latitudeDegrees:36.202857536350905,heightMeters:0}:
    {longitudeDegrees:117.09897222222222,latitudeDegrees:36.20588888888889,heightMeters:0}
   v.camera.setView({...v.camera.getView(),target:coord,rangeMeters:a.kind==='outward'?${nearRange}:4202.3,tiltDegrees:45,headingDegrees:0})
   return true
  })()`)
  report.initial=await until('initial precise view',s=>terminal(s)&&close(s.view.rangeMeters,kind==='outward'?nearRange:4202.3),45000)
  if(path.basename(dir).startsWith('interaction-outward-scale-')){
   // A narrow foreground band needs L14, the rest fits L13. Keep the
   // real request window and delays, with no timed pixel readbacks.
   assert.equal(report.initial.scene.imagery.coherence.uniformLevel,17)
   assert(await setDelay(true))
   const move=await act('scale',()=>wheel(120,21))
   const far=await until('regional pullback',s=>terminal(s)&&close(s.view.rangeMeters,nearRange*Math.exp(21*.12),.03))
   assert(await setDelay(false))
   const tileCount=await evaluate(viewer+'.runtime.scene.settledImagery.settled.targetTiles.length')
   const pixels=await evaluate('window.__visualAudit.read(true)')
   report.scale={tileCount,elapsedMs:far.at-move.end,far,pixels}
   save()
   assert(tileCount<=110&&report.scale.elapsedMs<=11000,'Pullback loaded a full screen at foreground density')
   assert(far.scene.imagery.coherence.coherent&&far.scene.imagery.targetMet&&far.scene.imagery.errorPixels<=1.25)
   assert(pixels.spatial.coherent&&!pixels.all.wrongSource&&pixels.all.covered>=pixels.all.pixels*.99)
   assert.deepEqual(Object.keys(pixels.all.imagery),['13','14'])
   assert(pixels.all.imagery[13]>.95*pixels.all.covered&&pixels.all.imagery[14]>0)
   await act('return-inward',()=>wheel(-120,21))
   report.final=await until('restore near',s=>terminal(s)&&close(s.view.rangeMeters,nearRange,.03))
   assert.equal(report.final.scene.imagery.coherence.uniformLevel,17)
  }else if(path.basename(dir).startsWith('interaction-outward-sweep-')){
   // One unbroken 17.25-notch pullback with a cold destination.
   assert.equal(report.initial.scene.imagery.coherence.uniformLevel,17)
   assert(await setDelay(true))
   await coldTarget()
   const range=nearRange*Math.exp(17.25*.12)
   const sweep=await act('outward-sweep',async()=>{await wheel(120,17);await wheel(30,1)})
   try{
    report.final=await until('continuous pullback',s=>terminal(s)&&close(s.view.rangeMeters,range,.03),30000)
   }finally{
    report.sweep=await evaluate('window.__visualAudit.sweep')
    save()
   }
   let sawMiddle=false,sawTarget=false,clearedFine=false,clearedMiddle=false,firstMiddle
   for(const f of report.sweep){
    assert(!f.root&&!f.wrongSource&&f.coverage>=.99&&f.pivot,'Lost coverage during sweep')
    if(f.range>=3300)assert(!f.incoming[17],'Old L17 interior persisted: '+JSON.stringify(f))
    if(f.at>sweep.end+2000)assert(!f.incoming[15]&&!f.outgoing[15],'Late parent replacement: '+JSON.stringify(f))
    if(f.pivot===15){sawMiddle=true;firstMiddle??=f.at}
    if(f.at>firstMiddle+400)assert(!f.outgoing[17],'L17 fade persisted: '+JSON.stringify(f))
    if(sawMiddle)assert(!f.incoming[17]&&!f.incoming[16],'Fine imagery rebound: '+JSON.stringify(f))
    if(clearedFine)assert(!f.outgoing[17],'Old fade restarted: '+JSON.stringify(f))
    if(sawTarget)assert.equal(f.pivot,14,'Measured level lost on replacement: '+JSON.stringify(f))
    if(clearedMiddle)assert(!f.incoming[15]&&!f.outgoing[15],'Intermediate imagery rebound: '+JSON.stringify(f))
    if(sawMiddle&&!f.outgoing[17])clearedFine=true
    if(close(f.range,range,.03)&&f.pivot===14)sawTarget=true
    if(sawTarget&&!f.incoming[15]&&!f.outgoing[15])clearedMiddle=true
   }
   assert(sawMiddle&&sawTarget&&clearedFine&&clearedMiddle&&new Set(report.sweep.map(f=>f.cut)).size>1)
   assert.equal(report.final.scene.imagery.coherence.uniformLevel,14)
  }else if(kind==='outward'){
   report.nearPixels=await evaluate('window.__visualAudit.read()')
   assert((report.nearPixels.all.imagery['17']||0)>=report.nearPixels.all.covered*.999,'Starting surface not fully fine')
   assert(await setDelay(true))
   const initial=await act('outward-cold',()=>wheel(120,12))
   assert(close(initial.after.view.rangeMeters,farRange,.03))
   const cold=await until('cold current target',terminal,50000)
   const rows=await inspectVisual('outward-cold',cold);report.visual.push({name:'cold',rows,final:cold});save();verifyVisual(rows,false)
   assert(await setDelay(false))
   await act('return-inward',()=>wheel(-120,12))
   await until('revisit near',s=>terminal(s)&&close(s.view.rangeMeters,nearRange,.03),35000)
   report.revisitPixels=await evaluate('window.__visualAudit.read()')
   assert((report.revisitPixels.all.imagery['17']||0)>=report.revisitPixels.all.covered*.999,'Returned starting surface not fully fine')
   assert(await setDelay(true))
   await act('outward-warm',()=>wheel(120,12))
   report.final=await until('warm current target',terminal,45000)
   assert(await evaluate('window.__visualAudit.checkTarget()'),'Warm outward target lost a pinned GPU buffer or its source')
   const warm=await inspectVisual('outward-warm',report.final);report.visual.push({name:'warm',rows:warm,final:report.final});save();verifyVisual(warm,true)
   // Stop after one notch, then cross the next two zoom levels with
   // pauses. The cached wider footprint must not cap a closer view.
   assert(await setDelay(false))
   await act('return-before-stops',()=>wheel(-120,12))
   await until('near before stops',s=>terminal(s)&&close(s.view.rangeMeters,nearRange,.03),35000)
   assert(await setDelay(true))
   report.stops=[]
   let previous=0
   for(const end of [1,6,12]){
    const name='outward-stop-'+end
    await act(name,()=>wheel(120,end-previous))
    report.final=await until(name,s=>terminal(s)&&close(s.view.rangeMeters,nearRange*Math.exp(end*.12),.03),45000)
    const rows=await inspectVisual(name,report.final)
    report.stops.push({end,rows,final:report.final});save()
    assert(rows.length>=2&&rows.some(x=>x.target&&x.current&&x.retained>0),'Missing stop witnesses')
    for(const r of rows){
     assert(r.covered>=r.pixels*.99&&!r.wrongSource,'Invalid stopped frame')
     assert(r.pivot>100&&r.blurred-r.bridge<=r.pivot*.001&&r.regressed<=Math.max(8,r.retained*.001),
       'Outward notch flashed at stop '+end+': '+JSON.stringify(r))
     // If the direct parent is resident, a fine child must not win.
     assert(r.over-r.missingParent<=Math.max(8,r.compared*.0001)&&
       r.wrongAncestor-r.missingParent<=Math.max(8,r.compared*.001),'Stale imagery at stop '+end+': '+JSON.stringify(r))
    }
    previous=end
   }
   // Leave the settled L15 view with L17 still cached. Check both the
   // reprojected surface and the first frames of replacement geometry.
   assert(await setDelay(false))
   const base=report.final.view
   report.restart=[]
   for(const [name,gesture] of [['pan',pan],['wheel',()=>wheel(-120,1)],['tilt',()=>tilt(1,1)],['coarsen',()=>wheel(120,6)]]){
    if(name!=='pan'){
     await label('restore')
     await evaluate(viewer+'.camera.setView('+JSON.stringify(base)+')')
     await until('restored far view',s=>terminal(s)&&close(s.view.rangeMeters,farRange))
    }
    const key='restart-'+name
    assert(await evaluate(viewer+'.runtime.scene.imageryPool.occupiedLevels.includes(17)'))
    // Cross another level without preloading it. Inspect the entire
    // delivery interval, including frames after the wheel has stopped.
    const coarsen=name==='coarsen'
    if(coarsen){
     assert(await setDelay(true))
     await coldTarget()
    }
    const action=await act(key,gesture)
    const end=await until(key,s=>terminal(s)&&s.presented!==action.before.presented,coarsen?50000:30000)
    const frames=await evaluate('window.__visualAudit.restart.filter(f=>f.label==='+JSON.stringify(key)+')')
    report.restart.push({name,frames,end});save()
    assert(frames.length&&frames.some(f=>f.cut!==action.before.cut),'Missing replacement surface for '+key)
    const im=end.scene.imagery
    if(coarsen){
     // The distant edge fits L13. The entire center still needs L14.
     assert(im.targetMet&&im.errorPixels<=1.25&&im.coherence.coherent&&im.coherence.measured)
     assert.equal(im.coherence.maximumLevel,14)
     assert(im.coherence.minimumLevel>=13)
     const center=frames.at(-1).center
     assert(center[14]>=.999*Object.values(center).reduce((a,b)=>a+b,0))
    }else assert.equal(im.coherence.uniformLevel,15)
    for(const f of frames){
     const covered=Object.values(f.center).reduce((a,b)=>a+b,0)
     const aligned=(f.center[15]||0)+(coarsen?(f.center[14]||0)+(f.center[13]||0):0)
     // The center spans half of each axis. Beyond a 2x pullback it
     // includes new ground outside the previous view.
     const retained=Math.min(1,(2*farRange/f.view.rangeMeters)**2)
     assert(!f.wrongSource&&covered>0&&aligned>=.99*retained*covered,'Lost settled coverage during '+key)
     assert(Object.keys(f.incoming).length,'Missing visible imagery during '+key)
     for(const levels of [f.imagery,f.incoming,f.outgoing])
      assert(Object.keys(levels).every(z=>Number(z)<=15),'Old detail during '+key+' '+JSON.stringify(f))
    }
   }
  }else{
   const cold=await act('cold-flatten',()=>tilt(40),150)
   await until('cold flattened latest',s=>Math.abs(s.view.tiltDegrees-85)<.1,4000)
   const back=await act('pullback',()=>tilt(-40),100)
   await evaluate(`(()=>{
    const v=${viewer},r=v.runtime,s=r.scene
    v.camera.setView({...v.camera.getView(),target:{longitudeDegrees:117.09553350832016,latitudeDegrees:36.208915026810814,heightMeters:0},
      rangeMeters:${farRange},tiltDegrees:45,headingDegrees:0});return true
   })()`)
   await until('new orbit accepted',s=>close(s.view.rangeMeters,farRange,.03)&&close(s.view.tiltDegrees,45),5000)
   // Delay a genuine resident sample, then browse without waiting for it.
   // The asynchronous sample may update a local floor, never replay input.
   await evaluate(`(()=>{const r=${viewer}.runtime;window.__visualAudit.delay=true;
     const v=${viewer}.camera.getView();window.__visualAudit.residentReceipt=r.scene.queryGround(v.target.longitudeDegrees,v.target.latitudeDegrees);return true})()`)
   const blocked=await act('resident-sample-delayed-flatten',()=>tilt(40,8,22),30)
   assert(Math.abs(blocked.after.view.tiltDegrees-85)<.15&&!blocked.after.ground.pending,
     'Browse flatten waited for resident sample')
   const pull=await act('new-pullback',()=>tilt(-blocked.after.view.tiltDegrees,18,12),100)
   assert(pull.after.view.tiltDegrees<.1,'New pullback inherited stale requested tilt')
   await sleep(650)
   assert((await sample()).view.tiltDegrees<.1,'Late resident sample restored stale tilt')
   await evaluate('window.__visualAudit.residentReceipt.then(()=>true)')
   await evaluate('window.__visualAudit.delay=false;true')
   report.final=await until('final accepted surface',terminal,35000)
   report.trace=await evaluate('(({frames,guards,events,flushes,proofs,decisions})=>({frames,guards,events,flushes,proofs,decisions}))(window.__visualAudit)')
   report.orbit={cold:orbitMetrics(cold,85,1),pullback:orbitMetrics(back,45,-1),newPullback:orbitMetrics(pull,0,-1)}
   assert(report.trace.proofs.some(x=>x.type==='end'),'Delayed resident sample was not exercised')
   for(const g of report.trace.guards)if(Number.isFinite(g.ground?.minimumEyeHeightMeters))
    assert(g.ground.eyeHeightMeters+.01>=g.ground.minimumEyeHeightMeters,'Resident camera floor violated')
  }
  if(!report.trace)report.trace=await evaluate('(({frames,guards,events,flushes,proofs,decisions})=>({frames,guards,events,flushes,proofs,decisions}))(window.__visualAudit)')
  assert(report.trace.events.length&&report.trace.events.every(e=>e.trusted))
  if(kind==='outward')assert(report.trace.frames.every(f=>!f.label.startsWith('outward-')||!f.root),
   'A submitted outward frame discarded the local surface')
  assert(report.final.scene.coverage.current&&report.final.scene.terrain.targetMet)
  assert(report.final.scene.imagery.targetMet||report.final.scene.limitationReasons.every(x=>x==='source-level'))
  assert(report.initial.rootBridges===report.final.rootBridges&&report.initial.capacityStops===report.final.capacityStops)
  assert.equal(await evaluate('window.__visualAudit.terminalQueries||0'),0,'Ordinary orbit invoked independent height proof')
  report.status='passed'
 }catch(e){report.error=String(e)}
 finally{
  try{if(!report.trace)report.trace=await evaluate('window.__visualAudit?(({frames,guards,events,flushes,proofs,decisions})=>({frames,guards,events,flushes,proofs,decisions}))(window.__visualAudit):null')}catch(e){report.traceError=String(e)}
  try{report.cleanup=await evaluate(`(async()=>{const v=${viewer};if(window.__visualAudit)window.__visualAudit.active=false;window.__terraProductDemo.destroy();await v.destroy();
   const p=v.diagnostics.snapshot().resources;return{cpu:p.cpuBytes,gpu:p.gpuBytes,requests:p.physicalInFlight,core:p.coreDrained}})()`)
   assert.deepEqual(report.cleanup,{cpu:0,gpu:0,requests:0,core:true})
  }catch(e){report.status='failed';report.cleanupError=String(e)}
  save();await evaluate('document.documentElement.dataset.terraEvidenceStatus='+JSON.stringify(report.status))
 }
}
