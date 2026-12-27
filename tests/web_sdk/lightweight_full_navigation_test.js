'use strict'

void (async () => {
  const api = window.TerraWebSdk, cases = [], report = {status: 'running', cases, cleanup: false}
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const camera = {width: 1280, height: 720, verticalFov: Math.PI/6, longitude: 116.5623, latitude: 40.74863,
    range: 9567, targetHeight: 0, tilt: -76.3*Math.PI/180, yaw: 68.27680000002681*Math.PI/180}
  const fixture = {id: 'fixed-root-image',kind:'global-geodetic',minimum_level:0,maximum_level:0,matrix_level_offset:0,
    tile_size:256,level_zero_columns:2,level_zero_rows:1,origin:'top-left',bounds:[[-180,-90],[180,90]]}
  const canvas = document.createElement('canvas')
  canvas.width=camera.width; canvas.height=camera.height; document.body.appendChild(canvas)
  let scene, core, tasks, hal, decoder
  try {
    const reference = (await (await fetch('expected.json')).json()).direct
    const gl = canvas.getContext('webgl2',{depth:true,antialias:false,alpha:false,preserveDrawingBuffer:true})
    assert(gl,'WebGL2 unavailable')
    tasks=api.tasks.createBrowserTaskRunner(canvas)
    hal=new api.renderHAL.WebGLRenderHAL(gl,{nowMs:()=>performance.now()})
    const bytes=await (await fetch('terra_batch.wasm')).arrayBuffer()
    core=new api.core.TerrainCoreFacade({tasks,core:await api.batchWasm.instantiate(bytes,{radius:6378000,heightScale:.015625,
      maximumNodes:65536,recordBytes:16*1048576,heightBytes:64*1048576,maximumMemoryBytes:96*1048576})})
    decoder=api.browserImage.createBrowserImageDecoder(window,{maximumConcurrent:1})
    const errors=[], transports=api.transport.createBrowserTransport(window), observed=new Set(), cuts=[]
    scene=new api.scene.TerrainScene({tasks,core,renderHAL:hal,imageDecoder:decoder,transport:transports,shaded:true,preferVisible:true,
      maximumCpuBytes:144*1048576,maximumInputBytes:16*1048576,maximumGpuBytes:128*1048576,maximumGeometryBytes:20*1048576,maximumTileBytes:32768,
      manifest:{datasetId:'globe',transform:'cylindrical',radius:6378000,patchDimension:64},imagery:fixture,
      recordUrl:row=>'/records/'+[row.kind,...row.id].join('_')+'.bin',tileUrl:()=>'/tile.jpg',
      onState:state=>{if(state.error)errors.push([state.phase,state.error.message])},
      onFrame:()=>{
        const published=scene.pipeline.displayedCut.spec, capture=published.groundCapture
        const expected=reference.cuts.find(c=>c.closedSurfaceCount===capture.draws.length)
        if(expected) assert(Math.abs(published.achievedError-expected.threshold)<1e-8,
          'Imagery publication changed terrain precision for revision '+capture.revision)
        if(observed.has(capture.revision))return
        observed.add(capture.revision)
        const draws=capture.draws, keys=draws.map(d=>[d.level,...d.id,d.fragment].join('/')).sort().join('\n')
        cuts.push({count:draws.length,visible:draws.filter(d=>d.visible).length,keys})
      }})
    // A timed checkpoint can become the predecessor of a frozen cut. Inspect
    // the actual union before rejection releases the candidate's resources.
    const pipeline=scene.pipeline, rejectPlan=pipeline._fsp
    pipeline._fsp=function(plan,error) {
      if(plan.admission?.overflow && !report.handoff) {
        try {
          const seen=new Set(), use={geometry:0,texture:0}
          const describe=cut=>{
            if(!cut)return null
            for(const {descriptor:d} of cut.rows)if(!seen.has(d.identity)){
              seen.add(d.identity)
              use[d.kind==='texture'?'texture':'geometry']+=d.bytes
            }
            return {revision:cut.spec.revision,draws:cut.spec.draws.length,error:cut.spec.achievedError}
          }
          report.handoff={threshold:reference.cuts[cases.length]?.threshold,
            root:describe(this.rootCut),displayed:describe(this.displayedCut),candidate:describe(plan),
            union:{...use,entries:seen.size,total:use.geometry+use.texture},
            limits:{geometry:this.maximumGeometryBytes,texture:this.maximumTextureBytes,
              entries:this.maximumSurfaceEntries,total:this.maximumSurfaceGpuBytes},
            presented:cuts.map(({count,visible})=>({count,visible})),navigation:{...scene.navigation.metrics}}
        } catch(diagnostic) { report.diagnosticError=String(diagnostic) }
      }
      return rejectPlan.call(this,plan,error)
    }
    // This is a membership comparison with capture_batch_surface's original
    // full CBDAM traversal. Match that traversal including its horizon policy.
    for(const expected of reference.cuts) {
      // The visible renderer may go straight to the requested precision.
      // Request every frozen precision explicitly and verify its exact cut.
      scene.setView(camera,expected.threshold,{meshBytes:16*1048576,heightOperations:1,priorityUpdates:128,
        horizonBaseRing:false,terminalCurvatureOnly:false})
      assert(await scene.whenIdle()==='settled','Full navigation failed: '+JSON.stringify(errors))
      const row=cuts.find(c=>c.count===expected.closedSurfaceCount)
      assert(row && row.visible===expected.visibleSurfaces,'Missing presented cut '+expected.closedSurfaceCount+' among '+cuts.map(c=>c.count))
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(row.keys))
      const membership=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')
      assert(membership===expected.membershipSha256,'Different cut membership')
      cases.push({count:row.count,visible:row.visible,membership})
    }
    const pixels=new Uint8Array(camera.width*camera.height*4)
    gl.readPixels(0,0,camera.width,camera.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
    let colored=0
    for(let i=0;i<pixels.length;i+=4) if(pixels[i]>40 || pixels[i+1]>40) ++colored
    const projected=scene.pipeline.displayedCut.spec
    const displayedCapture=projected.groundCapture.retain()
    assert(displayedCapture.revision===projected.revision,'Displayed surface lost its terrain lease')
    displayedCapture.release()
    assert(scene.pipeline.stats().peakGpuGeometryBytes<=20*1048576,'Dual-surface handoff exceeded the fixture quota')
    assert(projected.viewRestricted && projected.draws.length===reference.cuts[2].visibleSurfaces &&
      scene.pipeline.stats().gpuGeometryBytes<=20*1048576,'Visible-cut geometry exceeded its quota or dropped a visible member')
    scene.preview({...camera,yaw:camera.yaw+Math.PI})
    assert(scene.render(performance.now()),'Camera reversal did not submit a frame')
    assert(scene.pipeline.displayedCut===scene.pipeline.rootCut,'Camera reversal retained the previous direction’s local cut')
    assert(scene.submitted===16,'Camera reversal submitted '+scene.submitted+' of the 16 permanent roots')
    gl.readPixels(0,0,camera.width,camera.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
    let fallbackPixels=0
    for(let i=0;i<pixels.length;i+=4) if(pixels[i]>40 || pixels[i+1]>40) ++fallbackPixels
    assert(fallbackPixels>camera.width*camera.height*.4,'Complete root coverage disappeared on camera reversal')
    assert(!errors.length && gl.getError()===gl.NO_ERROR && colored>camera.width*camera.height*.4,'Full cut rendering failed: '+JSON.stringify(errors))
    Object.assign(report,{status:'passed',coloredPixels:colored,fallbackPixels,visibleGpuDraws:projected.draws.length,geometryReference:reference.baselineWasmSha256,
      imagery:'fixed 256-pixel root texture',resources:scene.pipeline.stats(),atomic:tasks.stats()})
  } catch(error){report.status='failed';report.error=error.stack||String(error)}
  finally {
    try {if(scene) await scene.destroy(); else for(const owner of [decoder,hal,core,tasks])if(owner)await owner.destroy()
      report.cleanup=!scene || scene.pipeline.stats().cpuBytes===0 && scene.pipeline.stats().gpuBytes===0
    } catch(error){report.status='failed';report.cleanupError=String(error)}
    canvas.remove();document.getElementById('report').textContent=JSON.stringify(report)
    document.documentElement.dataset.terraStatus=report.status;document.title='terra-lightweight-'+report.status
  }
})()
