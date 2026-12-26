const assert=require('assert')
const {WorldDisplayPlan,visible}=require('../reference/adapters/webgl/world_display_plan')
const {ResourceLedger}=require('../reference/sdk/js/resources/resource_ledger')
const {EMPTY_ROWS}=require('../reference/sdk/js/terrain/measurement_rows')
const {textureKeyString:key}=require('../reference/sdk/js/core/terra_globe_common')

module.exports=function verifyWorldReadEligibility() {
  const root={level:0,matrix:1,row:0,column:0},tile={level:1,matrix:2,row:0,column:0}
  const source={geometryKey:'mesh:1',resourceId:1,textureResourceId:101,origin:[0,0,0],
    texture:root,sourceTexture:root,firstIndex:0,indexCount:3,vertexCount:3,flags:0}
  const identity=['mesh:1','0/1/0/0',101,1,0,3,3,0,0,0,0].join(':')
  const row={...source,texture:tile,imageryTarget:tile,imageryClipCell:true,imageryCellScale:2}
  const ledger=new ResourceLedger(16384),geometry={partitions:new Map([[key(tile),{}]])}
  let error=1.25,shown=true,measurements=0
  const r={renderDraws:[source],geometry:{get:()=>geometry,entries:new Map([['mesh:1',{value:geometry}]])},
    options:{imageryPixelError:1.25},terrainBoundImagery:false,sourceUvScale:()=>2,
    mode:'texture',partitionGeneration:1,textures:{generation:1},cameraVersion:1,plannedCameraVersion:1,
    current:{imageryPlan:{quality:{planningComplete:true}}},presentationBridges:[],resourceLedger:ledger,
    measureDraw:()=>({visible:shown}),measureTextureDraw:()=>{++measurements;return error},
    requestResources(){throw Error('A display query started production')},
    residentImageryDraw:(draw,texture)=>({...draw,texture})}
  const world=new WorldDisplayPlan(r),credit=ledger.reserve('fixture-world-work',8192)
  const job={camera:1,credit,used:0,outputs:new Set()}
  const own=(rows,coarsening=[])=>world.ownCut(job,'mesh:1',rows,new Set([identity]),coarsening,new Map(),
    bytes=>{job.used+=bytes})
  const target=own([row],[row]),coarse=own([{...source}]),submitted=own([{...row}])
  const record={aliases:new Set([r.renderDraws]),draws:r.renderDraws,cuts:new Map([['mesh:1',target]]),
    coarseCuts:new Map([['mesh:1',coarse]]),generation:1,source:1}
  world.records.push(record)
  const read=expected=>{
    const result=world.read(r.renderDraws)
    assert.strictEqual(result.chosen.get('mesh:1'),expected)
    return result
  }
  try {
    const first=read(target)
    assert.strictEqual(first[0],row,'Ready numeric descriptors were copied')
    error=1.25+1e-9;read(coarse)
    error=1.25;read(target)
    geometry.partitions.delete(key(tile));read(coarse)
    geometry.partitions.set(key(tile),{});read(target)
    error=10;r.presentationBridges=[tile];row.imageryHandover=true
    measurements=0;read(target)
    assert.strictEqual(measurements,0,'A current handover bridge lost its permitted footprint')
    r.cameraVersion=2;read(coarse)
    r.cameraVersion=1;r.presentationBridges=[];target.pressure=true
    measurements=0;read(target)
    assert.strictEqual(measurements,0,'Current pressure policy was measured as ordinary coarsening')
    r.cameraVersion=2;read(coarse)
    target.pressure=false;shown=false;measurements=0
    assert.strictEqual(read(target).length,0)
    assert.strictEqual(measurements,0,'Invisible coarsening invoked a density solve')
    shown=true;error=1;read(target)
    assert.strictEqual(first[0],row,'Later reads mutated a prior result')

    // An unready target/coarse successor must still use matching submitted
    // topology, with a temporary original-UV clip when that fallback is safe.
    world.commit(new Map([['mesh:1',submitted]]))
    geometry.partitions.clear();record.coarseCuts.clear()
    let result=read(submitted)
    assert(result.coveragePending&&result[0].imagerySourceCoverage)
    r.sourceUvPartitions=true
    result=read(submitted)
    assert(result[0].imageryDirectClip&&!result[0].imageryIndexCell)
    assert.notStrictEqual(result[0],submitted.rows[0])
    assert(!submitted.rows[0].imageryDirectClip,'A temporary fallback mutated its owned row')
    geometry.partitions.set(key(tile),{})
    assert.strictEqual(read(target)[0],row)

    // Visibility scans keep unknowns conservative, skip sparse array holes,
    // reject boundary-only UV contact and preserve the packed-row path.
    let measurement={visible:true}
    const view={terrainBoundImagery:false,measureDraw:()=>measurement},draw={}
    assert(visible(view,draw))
    measurement={visible:false};assert(!visible(view,draw))
    measurement={regions:[]};assert(!visible(view,draw))
    measurement={regions:EMPTY_ROWS};assert(!visible(view,draw))
    measurement={regions:[,{uv:{minimumU:.1,minimumV:.1,maximumU:.2,maximumV:.2}}]}
    assert(visible(view,draw))
    measurement.regions[1].uv.minimumU=1;assert(!visible(view,draw))
    assert.strictEqual(world.stats.slices,0,'A display query advanced a topology task')
  } finally {
    for(const cut of job.outputs)cut.ownership.retire()
    world.clear();credit.release()
  }
  assert.strictEqual(ledger.bytes,0,'Display eligibility retained cut ownership')
  assert.strictEqual(world.records.length+world.entries.size,0)
  console.log('World read eligibility: live partitions, errors, camera/bridge/pressure policy, submitted fallback, visibility and zero teardown passed')
}

if(require.main===module)module.exports()
