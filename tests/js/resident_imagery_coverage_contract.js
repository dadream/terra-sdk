const assert=require('assert')
const {FakeGl,FakeCanvas}=require('./support/webgl_fixture')
const {descendantTextureTile,textureCellTransform}=require('../../sdk/js/imagery/terra_texture_tiles')
const {textureKeyString:key}=require('../../sdk/js/core/terra_globe_common')

module.exports=function(Renderer) {
  for(const matrixOffset of [0,1,3]) {
    const r=new Renderer(new FakeCanvas(new FakeGl()),{urlForTile:()=>null,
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
    } finally {r.destroy()}
    assert.strictEqual(r.resourceLedger.bytes,0)
  }
}
if(require.main===module)module.exports(require('../../adapters/webgl/terra_webgl_renderer').TerraWebGlRenderer)
