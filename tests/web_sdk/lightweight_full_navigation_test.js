'use strict'

// Capture the actual union before an admission failure cancels the plan.
// A post-failure peak cannot include a surface that was never admitted.
function traceHandoffs(scene, report, reference, cuts) {
  const p = scene.pipeline, nav = scene.navigation
  const handoffs = report.handoffs = []
  const describe = plan => plan && ({revision:plan.spec.revision, draws:plan.spec.draws.length,
    error:plan.spec.achievedError, bytes:plan.bytes})
  function record(plan, rejected) {
    const seen = new Map()
    let geometry = 0, textures = 0
    const add = part => {
      for (const {descriptor:d} of part?.rows || []) {
        if (seen.has(d.identity)) continue
        seen.set(d.identity,d.bytes)
        if (d.kind === 'texture') textures += d.bytes
        else geometry += d.bytes
      }
    }
    add(p.rootCut)
    add(plan)
    const targetGeometry = geometry
    add(p.displayedCut)
    handoffs.push({displayed:describe(p.displayedCut), proposed:describe(plan), rejected,
      targetGeometry, geometry, textures, total:geometry+textures, entries:seen.size,
      checkpoints:nav.metrics.checkpointsPublished})
    if (rejected && !report.handoff) {
      const keys = part => part?.rows.map(r=>r.descriptor.identity)
      report.handoff = {threshold:reference.cuts[report.cases.length]?.threshold,
        root:describe(p.rootCut),displayed:describe(p.displayedCut),candidate:describe(plan),
        union:{geometry,texture:textures,entries:seen.size,total:geometry+textures},
        resources:{bytes:[...seen],held:[...p.gpuEntries.keys()],root:keys(p.rootCut),
          displayed:keys(p.displayedCut),proposed:keys(plan)},
        presented:cuts.map(({count,visible})=>({count,visible})),navigation:{...nav.metrics},
        resident:p.stats(), limits:{geometry:p.maximumGeometryBytes, texture:p.maximumTextureBytes,
          total:p.maximumSurfaceGpuBytes, entries:p.maximumSurfaceEntries}}
    }
  }
  const admit = p._adp, fail = p._fsp
  p._adp = function (plan) {record(plan,false);return admit.call(this,plan)}
  p._fsp = function (plan,err) {
    if (plan.admission?.overflow) {
      try {record(plan,true)} catch (diagnostic) {report.diagnosticError=String(diagnostic)}
    }
    return fail.call(this,plan,err)
  }
}

// Model a delayed core reply one quarter of the way from the middle
// cut to the finest cut. Cross the high-pitch checkpoint interval without
// changing any terrain data, selection limits or GPU accounting.
function delayRefinement(scene, report, previous, target) {
  const nav = scene.navigation, exchange = nav.exchange
  const threshold = previous.patches + (target.patches - previous.patches) / 4
  const held = scene.pipeline.displayedCut
  nav.exchange = async function (...args) {
    const result = await exchange.apply(this,args)
    const {patchCount,revision,snapshotReady} = result.state
    if (!report.pause && snapshotReady && patchCount >= threshold && patchCount < target.patches) {
      const start = performance.now()
      await new Promise(resolve=>setTimeout(resolve,900))
      report.pause = {revision,patchCount,elapsedMs:performance.now()-start,
        retained:scene.pipeline.displayedCut===held}
    }
    return result
  }
}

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
    traceHandoffs(scene,report,reference,cuts)
    const delayed = new URLSearchParams(location.search).get('handoff') === 'delayed'
    // This is a membership comparison with capture_batch_surface's original
    // full CBDAM traversal. Match that traversal including its horizon policy.
    for(const expected of reference.cuts) {
      const stress = delayed && expected===reference.cuts[2]
      const before = report.handoffs.length
      if (stress) delayRefinement(scene,report,reference.cuts[1],expected)
      // The visible renderer may go straight to the requested precision.
      // Request every frozen precision explicitly and verify its exact cut.
      scene.setView(camera,expected.threshold,{meshBytes:16*1048576,heightOperations:1,priorityUpdates:128,
        horizonBaseRing:false,terminalCurvatureOnly:false})
      assert(await scene.whenIdle()==='settled','Full navigation failed: '+JSON.stringify(errors))
      if (stress) {
        assert(report.pause?.retained && report.pause.elapsedMs >= 850,'Prior surface did not cover the delayed reply')
        assert(report.handoffs.length===before+1 && !report.handoffs[before].rejected,
          'Precision-only refinement staged an intermediate mesh')
      }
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
