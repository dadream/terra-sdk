'use strict'
const assert = require('assert')
const fs = require('fs')
const path = require('path')

module.exports = async ({evaluate, call, deadline}) => {
  const dir = process.env.TERRA_PRODUCT_CASE_DIR
  const name = path.basename(dir)
  const source = name.endsWith('tianditu') ? 'tianditu-img-c' : 'blue-marble'
  const calibrated = process.env.TERRA_WHEEL_CALIBRATION === '1'
  const report = {name, source, samples:[], status:'failed'}
  const sleep = ms => new Promise(resolve => setTimeout(resolve,ms))
  const sample = () => evaluate(`(() => {
    const v=window.__terraProductDemo?.viewer
    if (!v) return null
    const scene=v.runtime.scene, p=scene.pipeline, cut=p.displayedCut?.spec, nav=scene.navigation
    const levels=cut?.draws.filter(d=>d.visible).flatMap(d=>(d.subtiles?.length?d.subtiles:d.bindings).map(b=>Number((b.textureKey||b.texture||'').split('/')[2]))).filter(Number.isFinite) || []
    const sourceDisplayed=cut?.resources.some(r=>r.imageRequest?.source===scene.images) || false
    const target=scene.settledImagery, tiles=target?.settled?.targetTiles
    return {time:performance.now(), view:nav.version, presented:cut?.viewVersion, phase:nav.phase, sourceDisplayed,
      preview:!!cut?.previewTarget, outward:scene._out, active:scene.interactionActive, visible:cut?.draws.filter(d=>d.visible).length,
      targetVersion:target?.version, locked:target?.locked, targetLevel:target?.settled?.coherence?.maximumLevel,
      wanted:tiles?.length, missing:tiles?.filter(t=>!scene.imageryPool.hasResident(t.level,t.row,t.column,false)).length,
      heldTerrainVersion:window.__wheelTerrainGate?.version,
      target:v.getStatus().view.target, motion:v.getStatus().cameraMotion, range:v.getStatus().view.rangeMeters, source:scene.adapter.source.id, level:Math.max(-1,...levels),
      cut:cut?.id, fade:p.fading, imageJobs:scene.imageryJobs.size, error:v.getStatus().error}
  })()`)
  async function waitFor(test,label,ms=30000) {
    const end=Math.min(deadline,Date.now()+ms)
    do {
      const state=await sample()
      if (state) { report.samples.push(state); if(test(state)) return state }
      await sleep(120)
    } while(Date.now()<end)
    throw Error(label+' timed out: '+JSON.stringify(report.samples.at(-1)))
  }
  async function capture(label,point) {
    const result=await call('Page.captureScreenshot',{format:'png',fromSurface:true,
      clip:{x:point.x-20,y:point.y-20,width:40,height:40,scale:1}})
    fs.writeFileSync(path.join(dir,label+'.png'),Buffer.from(result.data,'base64'))
  }
  async function verifyCenter(label) {
    const end=Math.min(deadline,Date.now()+30000)
    report.centerBindings=report.centerBindings || {}
    do {
      const center=await evaluate(`(() => {
        const scene=window.__terraProductDemo.viewer.runtime.scene, p=scene.pipeline, hal=p.renderHAL
        const version=scene.navigation.version, cut=p.displayedCut?.spec, frame=window.__wheelSubmission
        if(!frame || hal.validating || p.lastPaintedCut!==p.displayedCut ||
           !cut || cut.viewVersion!==version || cut.images!==scene.images) return null
        // The actual sub-tile draws bind pool entries, not four static
        // quadrant textures. The oracle validates every pinned GPU handle.
        const raw=window.panQualityOracle(scene,frame,false,true).levelMap
        const w=hal.gl.drawingBufferWidth, h=hal.gl.drawingBufferHeight, levels={}
        const left=Math.floor(w/2)-20, bottom=h-Math.floor(h/2)-20
        let fine=0
        for(let y=bottom;y<bottom+40;++y)for(let x=left;x<left+40;++x) {
          const i=4*(y*w+x), level=raw[i+1]-1
          levels[level]=(levels[level]||0)+1
          if(raw[i+3] && level>=4 && raw[i+2]===1) ++fine
        }
        return {version,source:scene.imageryVersion,levels,fine,pixels:1600}
      })()`)
      if (center) {
        report.centerBindings[label]=center
        if(center.fine>center.pixels*.6)return
      }
      await sleep(200)
    } while(Date.now()<end)
    throw Error('Current source detail missing at the canvas center: '+label)
  }
  try {
    await waitFor(s=>s.level>=0,'initial map')
    if(source==='tianditu-img-c') {
      await evaluate("const select=document.querySelector('#imagery-profile');select.value='tianditu-img-c';select.dispatchEvent(new Event('change'));true")
      await waitFor(s=>s.source===source && s.sourceDisplayed && s.level>=0,'switch to Tianditu')
    }
    if (!calibrated) {
      await evaluate(fs.readFileSync(path.join(__dirname,'pan_quality_oracle.js'),'utf8')+'\ntrue')
      await evaluate(`(() => {
        const hal=window.__terraProductDemo.viewer.runtime.scene.pipeline.renderHAL, draw=hal.drawBatch
        hal.drawBatch=function(frame,offscreen) {
          const ok=draw.call(this,frame,offscreen)
          if(ok&&!offscreen) window.__wheelSubmission={...frame,draws:frame.draws.slice()}
          return ok
        }
        window.__restoreWheelDraw=()=>{hal.drawBatch=draw;delete window.__wheelSubmission;delete window.__restoreWheelDraw}
        return true
      })()`)
    }
    const point=await evaluate("(()=>{const b=document.querySelector('canvas').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()")
    if(name.startsWith('flight-')) {
      const route=require('../../testdata/benchmarks/beijing-paris-return-v1.json')
      report.destinations=[]
      await evaluate('window.__terraProductDemo.viewer.camera.setView('+JSON.stringify(route.view)+');true')
      for(const leg of route.motions) {
        const options={path:leg.path,durationMs:leg.durationMs,rangeMeters:route.view.rangeMeters,
          headingDegrees:route.view.headingDegrees,tiltDegrees:route.view.tiltDegrees}
        await evaluate('window.__terraProductDemo.viewer.camera.flyTo('+JSON.stringify(leg.coordinate)+','+JSON.stringify(options)+');true')
        const target=await waitFor(s=>s.motion.mode==='idle' && s.motion.progress===1 && s.presented===s.view &&
          s.sourceDisplayed && s.level>=4 && !s.fade && !s.error &&
          Math.abs(s.target.longitudeDegrees-leg.coordinate[0])+Math.abs(s.target.latitudeDegrees-leg.coordinate[1])<.0001,
          leg.name+' detailed endpoint',60000)
        report.destinations.push({name:leg.name,...target})
        await verifyCenter(leg.name)
        await capture(leg.name,point)
      }
      report.status='passed'
      return
    }
    const before=await sample()
    // Model a slow next terrain refinement after a real intermediate cut has
    // reached the screen. Its imagery must become visible while terrain waits.
    if (calibrated) await evaluate(`(() => {
      const nav=window.__terraProductDemo.viewer.runtime.scene.navigation
      const publish=nav.publish
      nav.publish=async (cut,root,work,version,achievedError) => {
        await publish(cut,root,work,version,achievedError)
        if (root || version!==nav.version || nav.view.camera.range>=${before.range/100}) return
        let release
        const promise=new Promise(resolve=>{release=resolve})
        window.__wheelTerrainGate={version,release}
        try { await work.wait({promise,cancel:release});work.check() }
        finally { if(window.__wheelTerrainGate?.version===version) delete window.__wheelTerrainGate }
      }
      return true
    })()`)
    await capture('before',point)
    const deltas = [...Array(28).fill(-260),120,120]
    for (const [index, deltaY] of deltas.entries()) {
      await call('Input.dispatchMouseEvent',{type:'mouseWheel',...point,deltaX:0,deltaY})
      if ((index+1)%8===0) report.samples.push(await sample())
      await sleep(32)
    }
    const stop=Date.now()
    await waitFor(s=>s.source===source && s.sourceDisplayed && s.range<before.range/100 &&
      s.presented===s.view && s.level>=4 && !s.fade && (!calibrated || s.heldTerrainVersion===s.view),
      'current detailed imagery')
    report.firstDetailMs=Date.now()-stop
    // Read the actual center pixels. A high-level tile elsewhere in the view
    // does not prove that the Beijing tile reached the center of the canvas.
    if (calibrated) {
      let matched=false
      do {
        await capture('after',point)
        const png=fs.readFileSync(path.join(dir,'after.png')).toString('base64')
        const fraction=await evaluate(`(async()=>{
          const i=new Image();i.src='data:image/png;base64,${png}';await i.decode()
          const c=document.createElement('canvas');c.width=i.width;c.height=i.height
          const g=c.getContext('2d');g.drawImage(i,0,0)
          const data=g.getImageData(0,0,c.width,c.height).data;let count=0
          for(let n=0;n<data.length;n+=4) if(${source==='blue-marble'?'data[n+1]>1.5*data[n] && data[n+1]>1.5*data[n+2]':'data[n]>1.5*data[n+2] && data[n+1]>1.5*data[n+2]'}) ++count
          return count/(c.width*c.height)
        })()`)
        matched=fraction>.6
        if(!matched) await sleep(100)
      } while(!matched && Date.now()-stop<30000)
      assert(matched,'Beijing fine-level calibration pixels were not drawn')
    } else {
      await verifyCenter('after')
      report.centerVerifiedMs=Date.now()-stop
      await capture('after',point)
    }
    report.status='passed'
  } catch(error) { report.error=String(error) }
  finally {
    try {
      report.cleanup=await evaluate(`(async()=>{const v=window.__terraProductDemo.viewer
        window.__restoreWheelDraw?.()
        window.__wheelTerrainGate?.release()
        window.__terraProductDemo.destroy();await v.destroy()
        const p=v.diagnostics.snapshot().resources
        return {cpu:p.cpuBytes,gpu:p.gpuBytes,requests:p.physicalInFlight,core:p.coreDrained}})()`)
      assert.deepStrictEqual(report.cleanup,{cpu:0,gpu:0,requests:0,core:true})
    } catch(error) {report.status='failed';report.cleanupError=String(error)}
    fs.writeFileSync(path.join(dir,'case.json'),JSON.stringify(report,null,2))
    await evaluate('document.documentElement.dataset.terraEvidenceStatus='+JSON.stringify(report.status))
  }
}
