const assert=require('assert')
const {FakeGl,FakeCanvas}=require('./support/webgl_fixture')
const {descendantTextureTile,parentTextureTile,textureCellTransform}=require('../reference/sdk/js/imagery/terra_texture_tiles')
const {textureKeyString:key}=require('../reference/sdk/js/core/terra_globe_common')
const {ImageryPresentation}=require('../reference/sdk/js/imagery/terra_imagery_presentation')

function verifyWorldFallback(r,root,source,ancestor,seed) {
  const draw={geometryKey:'mesh:coverage',resourceId:1,texture:source,origin:[0,0,0],
    firstIndex:0,indexCount:3,vertexCount:3}
  const row={...draw,sourceTexture:source,imageryTarget:root,imageryClipCell:false,
    imageryCellScale:1,imageryCellOffsetX:0,imageryCellOffsetY:0}
  const world=r.worldDisplay,draws=[draw],get=r.geometry.get,current=r.current,renderDraws=r.renderDraws
  const geometry={partitions:new Map()}
  r.geometry.get=()=>geometry
  r.options.scheduledImagery=true;r.terrainBoundImagery=false;r.plannedCameraVersion=-1
  r.measureDraw=()=>({visible:true})
  const job={sourceDraws:draws,camera:r.cameraVersion,releases:[],used:1024,
    credit:r.resourceLedger.reserve('fixture-world-work',16384)}
  try {
    const work=world.buildCuts(job,[row],new ImageryPresentation(0),new Map(),bytes=>{
      job.used+=bytes;assert(job.used<=job.credit.bytes)
    })
    let step;do{step=work.next()}while(!step.done)
    const result=step.value,cut=result.cuts.get(draw.geometryKey),prepared=Object.freeze(cut.rows[0])
    const record={draws,aliases:new Set([draws]),cuts:result.cuts,coarseCuts:result.coarseCuts,
      generation:r.partitionGeneration,source:r.textures.generation,
      publication:result.publication,coarsePublication:result.coarsePublication}
    world.records.push(record)
    const checked=goals=>{record.draws=r.renderDraws=goals;record.aliases.add(goals)}
    const read=()=>world.read(draws)[0]
    assert.strictEqual(read(),prepared,'Unchanged resident fallback rebuilt its immutable descriptor')
    seed(ancestor,true)
    const finer=read()
    assert.deepStrictEqual(finer.texture,source)
    assert.deepStrictEqual(finer.sourceTexture,source)
    assert.deepStrictEqual(finer.imageryTarget,ancestor,'A newly resident ancestor was hidden by the old world cut')
    assert(finer.imageryResidentCoverage&&finer.imageryHandover)
    assert.strictEqual(finer.imageryCellScale,1)
    assert.strictEqual(finer.imageryCellOffsetX,0)
    assert.strictEqual(finer.imageryCellOffsetY,0)
    assert.strictEqual(finer.imageryPixelError,undefined,'Resident recovery invented a precision receipt')
    assert.strictEqual(prepared.imageryTarget.level,0,'Resident recovery mutated prepared world metadata')
    r.textures.cache.delete(key(ancestor))
    assert.strictEqual(read(),prepared,'Stable camera retained an evicted ancestor')
    // A numerical target can be complete before its world footprint replaces
    // this root mapping. Already resident coverage must still improve it.
    r.current={imageryPlan:{quality:{planningComplete:true}}}
    r.plannedCameraVersion=r.cameraVersion
    checked(draws)
    seed(ancestor,true)
    assert.deepStrictEqual(read().imageryTarget,ancestor,
      'Completing numerical planning stranded an unchanged source on its root image')
    let goal=source
    while(goal.level>3)goal=parentTextureTile(goal)
    const coarse={...draw,sourceTexture:source,texture:goal}
    r.renderDraws=[coarse]
    assert.strictEqual(read(),prepared,'Unchecked coarse goals revived the previous fine demand')
    checked(r.renderDraws)
    seed(source,true)
    assert.strictEqual(read(),prepared,'Coverage recovery exceeded the current coarser goal')
    seed(goal,true)
    assert.deepStrictEqual(read().imageryTarget,goal,'Current coarser coverage was not used')
    checked([coarse,{...draw,sourceTexture:source}])
    assert.deepStrictEqual(read().imageryTarget,goal,'Mixed goals exceeded the mesh\'s conservative coverage ceiling')
    cut.pressure=true
    assert.strictEqual(read(),prepared,'Resident recovery revoked an owned pressure handoff')
    cut.pressure=false;r.textures.blockedByCapacity=true
    assert.strictEqual(read(),prepared,'Resident recovery competed with capacity recovery')
    r.textures.blockedByCapacity=false
    assert.deepStrictEqual(read().imageryTarget,goal,'Capacity recovery did not reopen resident coverage')
    r.capacityHandover=new Map([[key(goal),goal]])
    assert.strictEqual(read(),prepared,'Transient capacity flags revoked a still-active handoff')
    r.capacityHandover.clear()
    assert.deepStrictEqual(read().imageryTarget,goal)
    checked([{...coarse,origin:[1,0,0]}])
    assert.strictEqual(read(),prepared,'Another immutable source supplied a recovery ceiling')
    checked([coarse])
    r.textures.cache.delete(key(goal));r.textures.cache.delete(key(source));r.textures.cache.delete(key(ancestor))
    assert.strictEqual(read(),prepared,'Complete numerical plan hid live ancestor retirement')
  } finally {world.clear();job.credit.release();r.geometry.get=get;r.current=current;r.renderDraws=renderDraws}
}

module.exports=function(Renderer) {
  for(const matrixOffset of [0,1,3]) {
    const r=new Renderer(new FakeCanvas(new FakeGl()),{mode:'texture',urlForTile:()=>null,
      textureDescriptor:{kind:'global-geodetic',level_zero_columns:2,level_zero_rows:1,
        matrix_level_offset:matrixOffset,tile_size:16,maximum_level:17}})
    const root={level:0,matrix:matrixOffset,row:0,column:1}
    const ancestor=descendantTextureTile(root,5,3,7),source=descendantTextureTile(ancestor,3,2,4)
    const pending=descendantTextureTile(ancestor,1,0,1)
    const seed=(tile,ready)=>r.textures.cache.set(key(tile),{texture:ready?{}:null,width:16,height:16},1364)
    try {
      seed(root,true);seed(ancestor,true);seed(pending,false)
      assert(!r.textures.availableKeys.has(key(ancestor)))
      // Terrain identifiers may carry a different matrix offset from the image
      // source. Neither the caller's tile nor unrelated draw fields may change.
      const draw={texture:Object.freeze({...source,matrix:source.level+7}),
        resourceId:1,geometryKey:'new-mesh',imageryClipCell:true}
      Object.freeze(draw)
      const coverage=r.residentImageryDraw(draw)
      assert.deepStrictEqual(coverage.texture,ancestor,
        'New terrain discarded a ready cached ancestor while awaiting its current-view measurement')
      assert.deepStrictEqual(coverage.sourceTexture,source)
      assert.deepStrictEqual(r.residentImageryTile(draw.texture),ancestor)
      const alternate=Object.freeze({...draw,texture:root,sourceTexture:draw.texture})
      assert.deepStrictEqual(r.residentImageryDraw(alternate,alternate.sourceTexture),coverage,
        'Explicit immutable source lookup changed the whole-mesh mapping')
      const t=textureCellTransform(source,ancestor)
      assert.strictEqual(coverage.imageryCellScale,t.scale)
      assert.strictEqual(coverage.imageryCellOffsetX,t.offsetX)
      assert.strictEqual(coverage.imageryCellOffsetY,t.offsetY)
      assert.strictEqual(coverage.imageryClipCell,false)
      assert.strictEqual(coverage.resourceId,draw.resourceId)
      assert.strictEqual(coverage.geometryKey,draw.geometryKey)
      assert.strictEqual(coverage.imageryPixelError,undefined,'Resident coverage invented a precision proof')
      assert.deepStrictEqual(r.rootImageryDraw(draw).texture,root,'Root recovery lost its stable contract')
      seed(source,true)
      const exact=r.residentImageryDraw(draw)
      assert.deepStrictEqual(exact.texture,source,'Exact GPU resident source lost to an ancestor')
      assert.strictEqual(exact.imageryCellScale,1)
      assert.strictEqual(exact.imageryCellOffsetX,0)
      assert.strictEqual(exact.imageryCellOffsetY,0)
      r.textures.cache.delete(key(source))
      r.textures.cache.delete(key(ancestor))
      assert.deepStrictEqual(r.residentImageryDraw(draw).texture,root,'Pending GPU upload became usable coverage')
      assert.deepStrictEqual(r.residentImageryDraw({texture:root}).texture,root,
        'Root-level draws lost their stable fallback')
      verifyWorldFallback(r,root,Object.freeze(source),ancestor,seed)
    } finally {r.destroy()}
    assert.strictEqual(r.resourceLedger.bytes,0)
  }
}
if(require.main===module)module.exports(require('../reference/adapters/webgl/terra_webgl_renderer').TerraWebGlRenderer)
