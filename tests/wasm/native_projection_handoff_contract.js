const assert=require('assert'),fs=require('fs'),path=require('path')
const {TerraAbi}=require('../reference/adapters/wasm/terra_abi')
const {LocalTerrainExecution}=require('../reference/adapters/wasm/local_terrain_execution')
const {MeshFrames}=require('../reference/sdk/js/terrain/terra_mesh_frames')
const {cameraSnapshot}=require('../../sdk/js/camera/terra_camera_snapshot')
const {releaseMeasurements}=require('../reference/sdk/js/terrain/measurement_rows')
const {Cleanup}=require('../reference/sdk/js/runtime/cleanup')

// Force suspension before any Native fitting, then change the view. Observe
// the actual matrix and revision entering real Wasm, not just reply labels.
module.exports=async function(module) {
  const abi=new TerraAbi(module),frames=new MeshFrames()
  const descriptor={kind:'planar-tms',matrix_level_offset:0,minimum_level:0,maximum_level:0,
    tile_size:256,level_zero_columns:1,level_zero_rows:1,bounds:[[0,0],[1025,1025]]}
  const manifest={formatVersion:1,patchDimension:64,transform:'planar',heightScale:0.0000976563,
    minimumU:0,minimumV:0,maximumU:1025,maximumV:1025,radius:0,texture:descriptor}
  let camera={x:512.5,y:512.5,distance:2296.4303426508686,tiltRadians:-Math.PI/4,yawRadians:0},revision=1
  const viewport={width:640,height:360,fovRadians:Math.PI/6}
  const imagery={descriptor,targetPixelError:1.25,maximumTextures:1,maximumDraws:1024,
    maximumPartitionBytes:4*1024*1024,devicePixelRatio:1,terrainBound:false,refineBounds:true}
  const budget={maximumChangeCount:16,maximumPriorityUpdateCount:256,maximumElapsedMs:0}
  const execution=new LocalTerrainExecution(abi,frames,manifest,()=>({revision,camera,viewport,
    snapshot:cameraSnapshot(manifest,camera,viewport)}))
  const measure=abi.createNativeSurfaceMeasurementTask
  let packet,result,expected,measurements=0,holds=0,releases=0,clock=0
  abi.createNativeSurfaceMeasurementTask=function(model,context,options) {
    assert(expected,'Native fitting started before the forced hint suspension')
    assert.deepStrictEqual(Array.from(context.matrix),Array.from(expected.projectionView),
      'Native fitting received the obsolete hint matrix')
    assert.strictEqual(options.viewRevision,2,'Native fitting received an obsolete epoch revision')
    ++measurements
    return measure.apply(this,arguments)
  }
  try {
    abi.loadManifest(manifest);abi.setPlanarLevel(1);abi.setPlanarTarget(camera.x,camera.y)
    abi.setViewport(viewport.width,viewport.height,viewport.fovRadians);abi.setCamera(camera)
    for(let turn=0;turn<8;++turn) {
      packet=await execution.step(1,budget,{viewRevision:1})
      for(const request of packet.requests)abi.submitRecord(request.kind,request.key,
        fs.readFileSync(path.join(__dirname,'../../testdata/miniprogram/golden',
          request.kind===1?'planar_root_record.bin':'planar_root_detail_record.bin')))
      try{abi.presentFrame(packet.frame.sequence);assert(frames.present(packet.frame.sequence))}
      finally{releaseMeasurements(packet.measurements)}
      if(packet.draws.length===4&&!packet.requests.length)break
    }
    assert.strictEqual(packet.draws.length,4)
    const preparation=execution.preparation,hold=preparation.holdSurface
    preparation.lastPlanningFrame=packet.frame
    preparation.now=()=>{clock+=4;return clock}
    preparation.holdSurface=source=>{
      ++holds;const release=hold(source)
      return ()=>{++releases;release()}
    }
    result=await execution.planImagery(packet.frame.sequence,imagery)
    assert(result.pending&&result.progress.stage==='projection')
    assert.strictEqual(measurements,0)
    const captured=preparation.projectionWork.view.snapshot.projectionView.slice()
    camera={...camera,distance:camera.distance*.8,yawRadians:.2};revision=2
    expected=cameraSnapshot(manifest,camera,viewport)
    assert.notDeepStrictEqual(Array.from(expected.projectionView),Array.from(captured))
    abi.setCamera(camera);execution.observeView()
    for(let turn=0;turn<2048;++turn) {
      releaseMeasurements(result.measurements)
      result=await execution.planImagery(packet.frame.sequence,imagery)
      if(!result.pending&&!result.continuation)break
    }
    assert(result.imageryPlan&&result.imageryPlan.quality.planningComplete)
    assert(measurements>0,'Fixture never entered the real Native measurement kernel')
    assert.strictEqual(result.viewRevision,2)
    assert.strictEqual(preparation.projectionChange.revision,1,'The old hint was relabeled as current')
    assert(preparation.imageryMeasurements.size>0)
    assert([...preparation.imageryMeasurements.values()].every(value=>value.viewRevision===2))
    assert.strictEqual(holds,1,'Stage handoff acquired another source loan')
    assert.strictEqual(releases,1,'Completed Native fitting retained the transferred source loan')
  } finally {
    const cleanup=new Cleanup()
    if(result)cleanup.run(()=>releaseMeasurements(result.measurements))
    abi.createNativeSurfaceMeasurementTask=measure
    cleanup.run(()=>execution.destroy());cleanup.run(()=>frames.clear());cleanup.run(()=>abi.destroy())
    cleanup.run(()=>assert.strictEqual(frames.ledger.bytes,0))
    cleanup.finish()
  }
  assert.strictEqual(frames.ledger.bytes,0)
  console.log('Real Native projection handoff: captured hint retained, current matrix/revision enters Wasm, unchanged source loan transfers and zero teardown passed')
}
