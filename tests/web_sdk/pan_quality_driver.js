'use strict'
const assert=require('assert'),fs=require('fs'),path=require('path')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))

module.exports=async ({evaluate,call,deadline})=>{
  const dir=process.env.TERRA_PRODUCT_CASE_DIR,name=path.basename(dir)
  const [,group,execution]=name.split('-')
  const sourceCeiling=name.endsWith('-blue-marble')
  const report={name,group,execution,sourceCeiling,status:'failed',poses:[]}
  const viewer='window.__terraProductDemo?.viewer'
  const state=()=>evaluate(`(()=>{
    const v=${viewer};if(!v)return null
    const r=v.runtime,s=r.scene,p=s.pipeline,n=s.navigation,c=p.displayedCut?.spec,view=v.camera.getView()
    const current=!!c&&c.viewVersion===n.version&&s.previewVersion===n.version&&!r.interactionActive
    const ground=current&&n.phase==='settled'&&Number.isFinite(c.achievedError)&&c.achievedError<=r.budget.lodThreshold*1.001&&!n.latest?.capacityPending
    const ceiling=${sourceCeiling}&&c?.sourceLimited&&!c?.tileLimited
    const image=current&&Number.isFinite(c.imageryError)&&(c.imageryError<=s.targetPixelError||ceiling)&&!p.fading&&!s.imageryWork
    return {time:performance.now(),target:view.target,range:view.rangeMeters,view: n.version,presented:c?.viewVersion,
      preview:s.previewVersion,root:p.displayedCut===p.rootCut,draws:p.lastDrawCount,phase:n.phase,ground,image,current,
      error:v.getStatus().error,cut:c?.id,restricted:c?.viewRestricted,imageryError:c?.imageryError,terrainError:c?.achievedError,
      sourceLimited:c?.sourceLimited,sourceMaximum:s.adapter.source.maximum_level,
      clearanceConstrained:!!r.cameraGround?.constrained}
  })()`)
  const settled=s=>s.draws>0&&!s.root&&s.current&&!s.clearanceConstrained&&(group==='imagery'||s.ground)&&(group==='terrain'||s.image)
  async function until(label,accept,ms=30000){
    let s
    const end=Math.min(deadline-10000,Date.now()+ms)
    do{
      s=await state()
      if(s?.error)throw Error(label+': '+s.error)
      if(s&&accept(s))return s
      await sleep(40)
    }while(Date.now()<end)
    throw Error(label+' timed out: '+JSON.stringify(s))
  }
  const screenshot=async label=>{
    const r=await call('Page.captureScreenshot',{format:'png',fromSurface:true})
    fs.writeFileSync(path.join(dir,label+'.png'),Buffer.from(r.data,'base64'))
  }
  function fraction(h,level,pixels){return Object.entries(h).reduce((n,[z,count])=>n+(+z>=level?count:0),0)/pixels}
  function lowerLevel(h,pixels){
    const levels=Object.keys(h).map(Number).sort((a,b)=>b-a)
    let count=0
    for(const z of levels){count+=h[z];if(count>=pixels*.9)return z}
    return -1
  }
  function checkPixels(label,before,actual){
    assert.strictEqual(actual.all.wrongSource,0,label+' drew a different source')
    assert(actual.all.covered>=before.all.covered*.995,label+' lost geographic surface coverage')
    assert(actual.center.covered>=before.center.covered*.995,label+' lost central surface coverage')
    for(const kind of ['terrain','imagery']){
      if(kind==='terrain'&&group==='imagery'||kind==='imagery'&&group==='terrain')continue
      const level=lowerLevel(before.center[kind],before.center.pixels)
      assert(level>=(kind==='terrain'?1:4),label+' initial view was not detailed: '+JSON.stringify(before.center))
      const minimum=Math.max(kind==='terrain'?1:4,level-1)
      const ratio=fraction(actual.center[kind],minimum,actual.center.pixels)
      const baseline=fraction(before.center[kind],minimum,before.center.pixels)
      assert(ratio>=baseline*.90,label+' degraded the overlapping '+kind+' pixels: '+ratio+' versus '+baseline+' at L'+minimum)
    }
  }
  const readPixels=()=>evaluate(`window.panQualityOracle(${viewer}.runtime.scene,window.__panProbe.submission)`)
  const trace=()=>evaluate('window.__panProbe.trace')
  const start=()=>evaluate(`(()=>{
    const v=${viewer},t=window.__panProbe
    v.diagnostics.reset()
    t.trace={frames:[],events:[],start:performance.now(),initial:v.camera.getView().target}
    return t.trace.start
  })()`)
  const metrics=()=>evaluate(`(()=>{
    const v=${viewer},d=v.diagnostics.snapshot()
    return {input:d.frameCoordinator.inputToSubmit,frame:d.frameCoordinator.frame,
      exchanges:d.navigation.exchanges,requests:d.navigation.requests,capacityStops:d.navigation.capacityStops,
      textureEvictions:d.resources.textureCacheEvictions,geometryEvictions:d.resources.geometryCacheEvictions,
      panFrames:d.resources.projectedPanFrames,panPublications:d.resources.projectedPanPublications,
      projectionFallbacks:d.resources.projectionFallbacks,obsoleteStages:d.resources.obsoleteProjectionStages}
  })()`)
  function verifyTrace(label,t){
    const samples=t.events.filter(e=>e.type==='pointermove'||e.type==='pointerrawupdate')
    const up=t.events.find(e=>e.type==='pointerup')
    assert(samples.some(e=>e.type==='pointermove')&&samples.every(e=>e.trusted)&&up?.trusted,label+' did not use trusted DOM input')
    // The SDK may have already submitted the pose before pointermove.
    // Check the first dispatch of every physical sample, including raw
    // samples coalesced into one pointermove and unmatched fallback moves.
    const moves=[]
    let raw
    for(const e of samples){
      if(e.type==='pointerrawupdate')raw=e
      else{
        const duplicate=raw&&raw.pointerId===e.pointerId&&raw.x===e.x&&raw.y===e.y
        raw=null
        if(duplicate)continue
      }
      moves.push(e)
    }
    const changed=t.frames.filter(f=>f.longitude!==t.initial.longitudeDegrees||f.latitude!==t.initial.latitudeDegrees)
    assert(changed.length>0,label+' did not move the camera')
    assert(t.frames.length>1&&t.frames.every(f=>!f.rootOnly&&f.detail>0),label+' submitted the roots without local detail')
    if(group!=='terrain')assert(t.frames.every(f=>f.imageryLevel>=4),label+' submitted a root-texture-only view')
    const receipts=moves.map(e=>{
      const f=t.frames.find(f=>f.at>=e.at&&(f.longitude!==e.longitude||f.latitude!==e.latitude))
      assert(f,label+' did not submit the changed camera for a pointer move')
      return {dispatchMs:f.at-e.at,eventMs:f.at-e.timestamp,
        missedDrawableFrame:f.frameNumber>e.nextDrawableFrame}
    })
    const percentile=(values,p)=>{
      const sorted=values.slice().sort((a,b)=>a-b)
      return sorted[Math.ceil(p*sorted.length)-1]
    }
    return {up:up.at,receipts,dispatchP95Ms:percentile(receipts.map(r=>r.dispatchMs),.95),
      eventP95Ms:percentile(receipts.map(r=>r.eventMs),.95),
      missedDrawableFrames:receipts.filter(r=>r.missedDrawableFrame).length}
  }
  async function drag(point,offsets,quality){
    const inject=(type,x,y,buttons)=>call('Input.dispatchMouseEvent',{type,x,y,button:'left',buttons,clickCount:1})
    await inject('mousePressed',point.x,point.y,1)
    for(let i=0;i<offsets.length;++i){
      const [x,y]=offsets[i]
      await inject('mouseMoved',point.x+x,point.y+y,1)
      if(quality&&i===0){
        let changed=false
        const end=Date.now()+2000
        while(Date.now()<end&&!changed){
          changed=await evaluate('window.__panProbe.trace.frames.some(f=>f.longitude!==window.__panProbe.trace.initial.longitudeDegrees||f.latitude!==window.__panProbe.trace.initial.latitudeDegrees)')
          if(!changed)await sleep(10)
        }
        assert(changed,'The first pan move was not submitted')
        await quality('first')
      }else if(quality&&i===offsets.length-1)await quality('edge')
      await sleep(32)
    }
    const [x,y]=offsets.at(-1)
    await inject('mouseReleased',point.x+x,point.y+y,0)
  }
  try {
    await until('initial root',s=>s.draws>0)
    assert.strictEqual(await evaluate(`!!${viewer}.runtime.hal.webgl2`),true,'Pan pixel oracle requires WebGL2')
    const targets=await call('Target.getTargets')
    assert.strictEqual(targets.targetInfos.filter(t=>t.type==='worker').length,execution==='worker'?1:0)
    await evaluate(fs.readFileSync(path.join(__dirname,'pan_quality_oracle.js'),'utf8')+'\ntrue')
    await evaluate(`(()=>{
      const v=${viewer},r=v.runtime,s=r.scene,p=s.pipeline,n=s.navigation,hal=p.renderHAL
      const probe=window.__panProbe={submission:null,trace:null,frameNumber:0}
      function nextFrame(){++probe.frameNumber;probe.frameHandle=requestAnimationFrame(nextFrame)}
      probe.frameHandle=requestAnimationFrame(nextFrame)
      const drawMeta=new WeakMap(),drawBatch=hal.drawBatch.bind(hal),render=s.render.bind(s)
      hal.drawBatch=(frame,offscreen)=>{
        const shown=drawBatch(frame,offscreen)
        if(shown&&!offscreen)probe.submission={...frame,draws:frame.draws.slice()}
        return shown
      }
      s.render=function(time){
        const success=render(time),t=probe.trace
        if(success&&t){
          const plan=p.displayedCut,root=p.rootCut,draws=probe.submission.draws
          for(const cut of new Set([root,plan,p.lastPaintedCut]))if(cut&&!drawMeta.has(cut.resolved[0])){
            cut.resolved.forEach((d,i)=>{
              const spec=cut.spec.draws[i]
              drawMeta.set(d,{root:cut===root,level:Math.max(...spec.bindings.map(b=>Number(b.texture.split('/')[2])))})
            })
          }
          let detail=0,imageryLevel=0
          for(const d of draws){const m=drawMeta.get(d);if(m&&!m.root){++detail;imageryLevel=Math.max(imageryLevel,m.level)}}
          const target=v.camera.getView().target
          t.frames.push({at:performance.now(),frameNumber:probe.frameNumber,longitude:target.longitudeDegrees,latitude:target.latitudeDegrees,
            rootOnly:detail===0,detail,imageryLevel,cut:plan.spec.id,version:n.version,presented:plan.spec.viewVersion,
            preview:s.previewVersion,phase:n.phase})
        }
        return success
      }
      for(const type of ['pointerdown','pointerrawupdate','pointermove','pointerup']){
        document.querySelector('canvas').addEventListener(type,e=>{
          if(probe.trace&&(type==='pointerup'||e.buttons)){
            const target=v.camera.getView().target
            probe.trace.events.push({at:performance.now(),timestamp:e.timeStamp,type,trusted:e.isTrusted,pointerId:e.pointerId,x:e.clientX,y:e.clientY,
              longitude:target.longitudeDegrees,latitude:target.latitudeDegrees,nextDrawableFrame:probe.frameNumber+1})
          }
        },{capture:true,passive:true})
      }
      v.on('camerasettle',()=>probe.trace?.events.push({at:performance.now(),type:'camerasettle'}))
      if(${JSON.stringify(group)}==='terrain'){
        s.refineImagery=()=>{}
        // Start a new source generation with no resident fine images.
        const source=window.TerraWebSdk.imagery.resolveImageryProfile('tianditu-img-c','','tianditu-img-c',location.origin)
        v.imagery.setSource(source)
      }
      return true
    })()`)
    for(const tilt of [0,45]){
      const row={tilt};report.poses.push(row)
      await evaluate(`(()=>{
        const v=${viewer}
        window.__panProbe.trace=null
        v.camera.setView({...v.camera.getView(),target:{longitudeDegrees:116.5623,latitudeDegrees:40.7486,heightMeters:0},
          rangeMeters:14000,tiltDegrees:${tilt},headingDegrees:0})
        return true
      })()`)
      row.initial=await until('detailed pan start',s=>settled(s)&&s.restricted&&Math.abs(s.range-14000)<.01)
      if(group==='imagery'){
        // Isolate imagery on the already verified real native geometry.
        // Keep a capture lease; no native terrain exchanges or new geometry
        // production are permitted during the measured pan.
        await evaluate(`(()=>{
          const v=${viewer},runtime=v.runtime,s=runtime.scene,p=s.pipeline,n=s.navigation,probe=window.__panProbe
          // Independent height queries are terrain work too. Hold the
          // already accepted pose and exclude them from the imagery-only
          // segment; the joint operation gate keeps clearance enabled.
          const previousClearance=runtime.groundDemands.options.enabled
          runtime.groundDemands.options.enabled=false
          const held=p.displayedCut.spec.groundCapture.retain(),error=p.displayedCut.spec.achievedError
          const previousConverge=n.converge,previousPrepare=p.prepareSurfaceEntry,recent=n.recentViews.slice()
          let geometryPreparations=0
          p.prepareSurfaceEntry=function(entry){
            if(entry.descriptor.kind==='buffer')++geometryPreparations
            return previousPrepare.call(this,entry)
          }
          n.converge=async(view,version,work,root)=>{
            if(root)throw Error('Imagery-only pan requested native roots')
            work.check();n.preparedVersion=version
            await n.publish(held,false,work,version,error)
            work.check()
            const next=held.retain();n.display?.release();n.display=next
            n.displayVersion=version;n.displayCamera=view.camera;n.displayError=error
            return true
          }
          probe.frozen=()=>({geometryPreparations,revision:held.revision})
          probe.unfreeze=()=>{n.converge=previousConverge;p.prepareSurfaceEntry=previousPrepare;n.recentViews=recent;
            runtime.groundDemands.options.enabled=previousClearance;held.release();probe.unfreeze=null}
          return true
        })()`)
      }
      // Repaint the settled cut after installing the witness.
      await evaluate(`(()=>{${viewer}.runtime.scene.scheduleFrame();return true})()`)
      await sleep(50)
      row.before=await readPixels()
      if(group==='terrain')assert.strictEqual(fraction(row.before.all.imagery,1,row.before.all.pixels),0,'Terrain-only case contains fine imagery')
      if(sourceCeiling)assert(fraction(row.before.center.imagery,row.initial.sourceMaximum,row.before.center.pixels)>=.9,
        'The source-ceiling case never reached the available maximum texture level')
      const point=await evaluate(`(()=>{
        const b=document.querySelector('canvas').getBoundingClientRect()
        return {x:Math.round(b.x+b.width*.55),y:Math.round(b.y+b.height*.52)}
      })()`)
      await screenshot(tilt+'-before')
      const beforeMetrics=await metrics()
      // Readbacks interrupt the probe's input cadence. Disable only its
      // inertia; the separate continuous replay uses normal inertia.
      await evaluate(`${viewer}.interaction.setOptions({inertiaEnabled:false});true`)
      await start()
      row.witness={}
      await drag(point,[[8,2],[32,8],[64,16]],async label=>{
        // Pixel probes are deliberately outside the timed gesture.
        await sleep(20)
        row.witness[label]=await readPixels()
        checkPixels(tilt+' '+label,row.before,row.witness[label])
        await screenshot(tilt+'-'+label)
      })
      await until('quality probe settled',settled)
      row.witnessTrace=await trace();verifyTrace(tilt+' witness',row.witnessTrace)
      row.timedBefore=await readPixels()
      await evaluate(`${viewer}.interaction.setOptions({inertiaEnabled:true});true`)
      await start()
      const offsets=[...Array.from({length:16},(_,i)=>[(i+1)*9,(i+1)*2.25]),
        ...Array.from({length:12},(_,i)=>[144-(i+1)*14,36-(i+1)*3.5])]
      await drag(point,offsets)
      row.final=await until('timed pan settled',settled)
      row.trace=await trace()
      row.inputReceipt=verifyTrace(tilt+' continuous reverse',row.trace)
      row.settleMs=row.final.time-row.inputReceipt.up
      row.metrics=await metrics()
      assert(row.metrics.input.count>0,'No input-to-submit samples')
      assert.strictEqual(row.metrics.capacityStops,beforeMetrics.capacityStops,'Terrain capacity stopped a local pan')
      assert.strictEqual(row.metrics.projectionFallbacks,beforeMetrics.projectionFallbacks,'Local pan fell back to global roots')
      row.after=await readPixels()
      checkPixels(tilt+' final',row.timedBefore,row.after)
      if(sourceCeiling)assert(fraction(row.after.center.imagery,row.final.sourceMaximum,row.after.center.pixels)>=.9,
        'The source-ceiling pan lost available maximum-level imagery')
      if(group==='terrain')assert.strictEqual(fraction(row.after.all.imagery,1,row.after.all.pixels),0,'Terrain-only pan fetched fine imagery')
      if(group==='imagery'){
        row.frozen=await evaluate('window.__panProbe.frozen()')
        assert.strictEqual(row.metrics.exchanges,beforeMetrics.exchanges,'Imagery pan ran native terrain selection')
        assert.strictEqual(row.metrics.requests,beforeMetrics.requests,'Imagery pan requested terrain')
        assert.strictEqual(row.frozen.geometryPreparations,0,'Imagery pan prepared new geometry')
        await evaluate('window.__panProbe.unfreeze();true')
      }
      row.timingTargetMet=row.settleMs<=1500&&row.metrics.input.p95Ms<=16.7
      row.drawableFrameTargetMet=row.inputReceipt.dispatchP95Ms<=16.7&&row.inputReceipt.missedDrawableFrames===0
      await screenshot(tilt+'-after')
    }
    report.status='passed'
  }catch(error){report.error=String(error)}
  finally{
    try{
      report.cleanup=await evaluate(`(async()=>{
        const v=${viewer};if(!v)throw Error('Viewer not available')
        if(window.__panProbe)cancelAnimationFrame(window.__panProbe.frameHandle)
        window.__panProbe?.unfreeze?.()
        window.__terraProductDemo.destroy();await v.destroy()
        const p=v.diagnostics.snapshot().resources
        return {cpu:p.cpuBytes,gpu:p.gpuBytes,requests:p.physicalInFlight,core:p.coreDrained}
      })()`)
      assert.deepStrictEqual(report.cleanup,{cpu:0,gpu:0,requests:0,core:true})
    }catch(error){report.status='failed';report.cleanupError=String(error)}
    fs.writeFileSync(path.join(dir,'case.json'),JSON.stringify(report,null,2))
    await evaluate('document.documentElement.dataset.terraEvidenceStatus='+JSON.stringify(report.status))
  }
}
