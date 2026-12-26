'use strict'

const assert = require('assert')
const {shadedVertices} = require('../reference/sdk/js/terrain/surface_normals')
const {geometryMetric, projectedTexelBound} = require('../../sdk/js/terrain/imagery_error')
const {rgbaBytes} = require('../../sdk/js/imagery/texture_bytes')
const {lightweightProfile} = require('../../sdk/js/runtime/lightweight_profile')
const {groundEnvelope} = require('../../sdk/js/terrain/ground_envelope')
const {GroundGrid} = require('../../sdk/js/terrain/ground_grid')

function finish(iterator) { let item; do { item=iterator.next() } while(!item.done); return item.value }
const layout={uv:new Float32Array([0,0, .5,0, 0,.5]), cells:new Uint8Array(6),indices:new Uint16Array([0,1,2]),
  sources:new Uint16Array([0,0,0, 1,1,1, 2,2,2]), weights:new Float32Array([1,0,0, 1,0,0, 1,0,0])}
const data=finish(shadedVertices(layout,new Float32Array([0,0,0, 1,0,2, 0,1,0]),1,[0,0,0],false))
assert.strictEqual(data.byteLength,48)
const normals = new Int8Array(data.buffer)
for (let i=0;i<3;++i) {
  assert(Math.abs(normals[16*i+12]/127 + 2/Math.sqrt(5))<.009)
  assert.strictEqual(normals[16*i+13],0)
  assert(Math.abs(normals[16*i+14]/127 - 1/Math.sqrt(5))<.009)
}
const metric=finish(geometryMetric(layout,data))
assert(Math.abs(metric[6]-Math.sqrt(20))<1e-12)
assert.strictEqual(metric.byteLength,require('../../sdk/js/terrain/imagery_error').metricBytes)
const snapshot={projectionView:[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,-1,12],viewMatrix:[1,0,0,0,0,1,0,0,0,0,1,-12,0,0,0,1],nearPlane:.1}
const camera={width:320,height:180,verticalFov:Math.PI/3}
const {fragmentBounds,frustumVisibility}=require('../../sdk/js/terrain/imagery_error')
const intersects=frustumVisibility(snapshot.projectionView)
assert(intersects(fragmentBounds(metric,[0,0,0])))
assert(!intersects(fragmentBounds(metric,[400,0,0])))
assert(intersects(null))
const flatUV={...layout,uv:new Float32Array(layout.uv.length)}
const flatMetric=finish(geometryMetric(flatUV,data))
assert.deepStrictEqual(fragmentBounds(flatMetric,[1,2,3]),[1,2,3,2,3,5])
// Tiny explicit UV triangles and large Float32 positions still have a
// representable world derivative when its fourth power exceeds Number.MAX_VALUE.
const edge = 2 ** -136
const narrow = {...layout, uv:new Float32Array([0,0, edge,0, 0,edge])}
const large = new Float32Array([0,0,0,0, 1e38,0,0,0, 0,0,0,0])
const extreme = finish(geometryMetric(narrow, large))[6]
assert(Number.isFinite(extreme) && Math.abs(extreme / (large[4] / edge) - 1) < 1e-14)
const high=projectedTexelBound(metric,0,[0,0,0],snapshot,camera,{uvScale:1},256)
assert(high>0 && projectedTexelBound(metric,0,[0,0,0],snapshot,camera,{uvScale:.5},256)===2*high)
assert.strictEqual(projectedTexelBound(metric,1,[0,0,0],snapshot,camera,{uvScale:1},256),0)
assert.strictEqual(projectedTexelBound(metric,0,[40,0,0],snapshot,camera,{uvScale:1},256),0)
assert(projectedTexelBound(metric,0,[11,0,0],snapshot,camera,{uvScale:1},256)>0)
// Project unit UV directions at a grid of barycentric points. Every local
// screen derivative must be bounded even for an oblique terrain triangle.
const focal=camera.height/(2*Math.tan(camera.verticalFov/2))
for(let u=0;u<=.5;u+=.05) for(let v=0;u+v<=.5;v+=.05) {
  const depth=12-4*u
  for(let angle=0;angle<2*Math.PI;angle+=.1) {
    const du=Math.cos(angle),dv=Math.sin(angle)
    const dx=focal*(2*du*depth+2*u*4*du)/(depth*depth)
    const dy=focal*(2*dv*depth+2*v*4*du)/(depth*depth)
    assert(Math.hypot(dx,dy)/512 <= high+1e-12)
  }
}
// M3 removed legacy firstDetailTiles / primeLandingTexture / cancelLandingTexture patches
// in favor of decoupled ImageryResidencyPool + idle regional horizon warming (priority -10).
{
  const {TerrainScene}=require('../../sdk/js/terrain/terrain_scene')
  assert.strictEqual(TerrainScene.prototype.firstDetailTiles,undefined)
  assert.strictEqual(TerrainScene.prototype.primeLandingTexture,undefined)
  assert.strictEqual(TerrainScene.prototype.cancelLandingTexture,undefined)
  assert.strictEqual(typeof TerrainScene.prototype.setRegionalWarmingReady,'function')
}

// Pool-backed build preserves per-quadrant ancestor rectangles, composed
// /children atlas UVs, and sparse native slot IDs without staging textures.
{
  const {TerrainScene}=require('../../sdk/js/terrain/terrain_scene')
  const {ImageryAdapter}=require('../../sdk/js/imagery/terra_imagery_adapter')
  const {ImageryResidencyPool}=require('../../sdk/js/imagery/imagery_residency_pool')
  const imageSource={}
  const pool=new ImageryResidencyPool({sourceToken:imageSource,imageryVersion:1,epoch:0,maximumTextureBytes:64*1048576,tileSize:256,mipmaps:false})
  pool.admitTile({level:0,row:0,column:0,handle:{id:'r0'},pinnedByRoot:true})
  pool.admitTile({level:0,row:0,column:1,handle:{id:'r1'},pinnedByRoot:true})
  pool.admitTile({level:1,row:0,column:0,handle:{id:'t1'}})
  const scene=Object.create(TerrainScene.prototype)
  Object.assign(scene,{adapter:new ImageryAdapter({id:'test',kind:'global-geodetic',minimum_level:0,maximum_level:4,
    matrix_level_offset:0,tile_size:256,level_zero_columns:2,level_zero_rows:1,bounds:[[-180,-90],[180,90]]}),
    images:imageSource,imageryVersion:1,maximumTiles:32,targetPixelError:1.25,manifest:{radius:6378000},
    view:camera,snapshot:{...snapshot,cameraPosition:[0,0,6379000]},serial:0,groundIndexes:new WeakMap(),
    imageryPool:pool,retiredPools:new Map(),
    resolveTile:tile=>'/'+tile.level+'/'+tile.column+'/'+tile.row,
    pipeline:{rootForImages(){return null},geometryMetric:()=>metric,core:{geometryQuote:()=>({bytes:48,workspaceBytes:128})}}})
  const fragment={level:0,id:[0,0,0],fragment:0,visible:true,anchor:[0,0,0],heightRevision:1,uvPattern:0,origin:[0,0,0]}
  const capture={draws:[fragment,{...fragment,fragment:1}],revision:1}
  const spec=finish(scene.build(capture,new Map([['0',{value:{buffers:layout}}]]),false,1))
  const {resolveQuadrant} = require('../../sdk/js/runtime/frame_surfaces')
  function quadrants(cut) {
    const d = cut.draws[0]
    return [0,1,2,3].map(q => cut[resolveQuadrant](d,q))
  }
  const plain = quadrants(spec)
  assert.strictEqual(plain[0].textureKey,'imagery/1/1/0/0')
  assert.strictEqual(plain[0].texture.id,'t1')
  assert.strictEqual(new Set(plain.map(b=>b.rect.join('/'))).size,4)
  assert(spec.resources.every(r=>r.kind!=='texture'),'Geometry build must not stage imagery textures')
  const {TileBindingResolver} = require('../../sdk/js/imagery/tile_binding_resolver')
  const {getSubtileIndexTable} = require('../../sdk/js/terrain/subtile_index_table')
  scene._st = getSubtileIndexTable(3,64)
  const native = finish(scene.build(capture,new Map([['n0',{value:{buffers:layout}}]]),false,1))
  const first = native.draws[0]
  assert(first.subtileCapable && !first.subtiles)
  assert.deepEqual(quadrants(native),plain)
  for (const draw of native.draws) draw.bindings = [0,1,2,3].map(q => native[resolveQuadrant](draw,q))
  // A finer slot arrived after building geometry, before the first projection.
  const detail = pool.admitTile({level:2,row:0,column:0,handle:{id:'new'}}).slot
  const resolver = new TileBindingResolver({pool,adapter:scene.adapter})
  resolver.resolveCut(native,{subtileTable:scene._st, enableFade:false})
  assert(first.subtiles.some(s=>s.texture===detail.handle))
  assert(first.subtiles.some(s=>s.texture.id==='t1'))
  resolver.destroy()
  pool.retireTile(detail,'replaced')
  scene._st = null
  // A source switch followed by an immediate pullback must not treat a
  // single shared ancestor as the last completed local footprint.
  const outward = () => finish(scene.build(capture,new Map([['0',{value:{buffers:layout}}]]),false,1))
  scene.preferVisible=true
  assert.strictEqual(outward().previewTarget,undefined)
  pool.markSettled(new Set(['1/0/0']))
  assert.strictEqual(outward().previewTarget,undefined,'A single resident ancestor cannot limit the whole view')
  scene.view={...camera,range:400,longitude:0,latitude:0,tilt:0,yaw:0}
  pool.uniformViews=[{camera:{...scene.view,range:100},level:3}]
  const preview=outward().previewTarget
  assert.deepEqual(preview({level:3,row:0,column:2}),{level:1,row:0,column:0})
  scene.preferVisible=false
  pool.admitTile({level:1,row:0,column:0,atlas:true,handle:{id:'a1'}})
  const atlas=finish(scene.build(capture,new Map([['0',{value:{buffers:layout}}]]),false,1))
  const composed = quadrants(atlas)
  assert.equal(composed[0].textureKey,'imagery/1/1/0/0/children')
  assert.equal(composed[0].texture.id,'a1')
  assert.deepEqual(composed[0].rect,plain[0].rect)
  assert.deepEqual(quadrants(spec),composed, 'A cut awaiting upload must see the newer atlas')
  const sparse={draws:[{...fragment,slot:37},{...fragment,fragment:1,slot:211}],revision:2}
  const spSpec=finish(scene.build(sparse,new Map([['0',{value:{buffers:layout}}]]),false,2))
  assert.deepStrictEqual(spSpec.draws.map(d=>d.slot),[37,211],'Sparse native slots lost')
  pool.setEpoch(1)
  assert.equal(pool.settledVersion,undefined,'A restored pool must establish its own coverage')
}
{
  const {ImageryResidencyPool}=require('../../sdk/js/imagery/imagery_residency_pool')
  const images={},epoch=7
  const pool=new ImageryResidencyPool({sourceToken:images,imageryVersion:2,epoch,
    maximumTextureBytes:192*1048576,tileSize:256,mipmaps:true})
  for(let i=0;i<500;++i)pool.admitTile({level:15,row:0,column:i,handle:{id:'t-'+i}})
  assert.equal(pool.admitTile({level:14,row:1,column:1,atlas:true,handle:{id:'atlas'}}).admitted,true)
  assert(pool.gpuTextureBytes<=192*1048576)
  assert.equal(pool.admitTile({level:15,row:1,column:2,epoch:epoch-1,handle:{id:'stale'}}).admitted,false)
  assert.equal(pool.finestResident({level:15,row:0,column:410}).key,'15/0/410')
  assert.equal(pool.finestResident({level:15,row:2,column:2}).key,'14/1/1/children')
  pool.destroy()
  assert.equal(pool.gpuTextureBytes,0)
}
assert.strictEqual(rgbaBytes(256,256,true),349524)
assert.strictEqual(rgbaBytes(3,5,true),(15+2+1)*4)
const mini=lightweightProfile('mini')
assert.strictEqual(mini.pipeline.maximumCpuBytes+mini.pipeline.maximumGpuBytes+mini.framebufferBytes,96*1048576)

const MiB = 1024 * 1024
const browserDesktop = lightweightProfile('desktop')
assert.strictEqual(browserDesktop.pipeline.maximumGeometryBytes, 80 * MiB)
assert.strictEqual(browserDesktop.pipeline.maximumGpuBytes, 240 * MiB)
assert.strictEqual(browserDesktop.pipeline.maximumSurfaceGpuBytes, 216 * MiB)
assert.strictEqual(browserDesktop.pipeline.maximumCpuBytes, 208 * MiB)
assert.strictEqual(browserDesktop.pipeline.maximumInputBytes, 24 * MiB)
assert.strictEqual(browserDesktop.pipeline.maximumResidentInputBytes, 12 * MiB)
assert.strictEqual(browserDesktop.pipeline.maximumTextureBytes, 192 * MiB)
assert.strictEqual(browserDesktop.maxHorizonFragments, 150)
assert.strictEqual(browserDesktop.pipeline.maxHorizonFragments, 150)
assert.strictEqual(browserDesktop.pipeline.maximumCpuBytes + browserDesktop.pipeline.maximumGpuBytes +
  browserDesktop.framebufferBytes, 480 * MiB)
assert.strictEqual(browserDesktop.pipeline.maximumTiles, 512)
const formerDesktop = lightweightProfile('desktop', {maximumResourceBytes: 416 * MiB,
  maximumTerrainMeshBytes: 80 * MiB, maximumImageryBytes: 136 * MiB})
assert.strictEqual(formerDesktop.pipeline.maximumGpuBytes, 200 * MiB)
assert.strictEqual(formerDesktop.pipeline.maximumSurfaceGpuBytes, 200 * MiB)
const pressureDesktop = lightweightProfile('desktop', {maximumResourceBytes: 384 * MiB})
assert.strictEqual(pressureDesktop.pipeline.maximumGpuBytes, 168 * MiB)
assert.strictEqual(pressureDesktop.pipeline.maximumSurfaceGpuBytes, 168 * MiB)
const explicit = lightweightProfile('desktop',{maximumResourceBytes:456*MiB})
assert.strictEqual(explicit.pipeline.maximumGpuBytes,216*MiB)
assert.strictEqual(explicit.pipeline.maximumSurfaceGpuBytes,216*MiB)
assert.strictEqual(explicit.pipeline.maximumCpuBytes,208*MiB)
assert.strictEqual(pressureDesktop.pipeline.maximumCpuBytes, 184 * MiB)
assert.strictEqual(pressureDesktop.pipeline.maximumInputBytes, 16 * MiB)
assert.strictEqual(lightweightProfile('desktop', {maximumResourceBytes: 400 * MiB})
  .pipeline.maximumGpuBytes, 184 * MiB)
assert.strictEqual(browserDesktop.core.heightBytes, 80 * MiB)
assert.strictEqual(browserDesktop.core.recordBytes, 20 * MiB)
assert.strictEqual(lightweightProfile('mobile').pipeline.maximumGeometryBytes, 24 * MiB)
assert.strictEqual(lightweightProfile('mobile').pipeline.maxHorizonFragments, 72)
assert.strictEqual(lightweightProfile('mini').pipeline.maxHorizonFragments, 48)
assert.strictEqual(lightweightProfile('desktop', {maximumTerrainMeshBytes: 64 * MiB})
  .pipeline.maximumGeometryBytes, 64 * MiB)
const grid = new GroundGrid({})
grid.grid={lon:179,lat:10,dx:1,dy:1,values:new Float64Array(81).fill(728),ceilings:new Float64Array(81).fill(900),revision:4}
assert.strictEqual(grid.sample(-179,10).upperMeters,900); assert.strictEqual(grid.sample(-179.4,10).upperMeters,null)
assert.strictEqual(grid.sample(140,10),null)
assert.strictEqual(groundEnvelope({datasetId:'x'},[0,0]).status,'unknown')
{
  const {DRAW_BYTES} = require('../../adapters/wasm/lightweight/draw_pages')
  const {PackedCaptureDraws} = require('../../adapters/wasm/lightweight/packed_capture_draws')
  const {TerrainScene} = require('../../sdk/js/terrain/terrain_scene')
  const metrics = {packedCaptureRows:0, decodedCaptureRows:0, packedCaptureBytes:0, peakPackedCaptureBytes:0}
  const rows = new PackedCaptureDraws(2, 4, metrics)
  for (const [page, slots] of [[0, [3, 5]], [1, [9, 13]]]) {
    const view = new DataView(new ArrayBuffer(slots.length * DRAW_BYTES))
    rows.addPage(page, view)
    for (const [i, slot] of slots.entries()) {
      const offset = i * DRAW_BYTES
      view.setUint32(offset, slot, true)
      view.setUint32(offset + 24, 1, true)
      view.setFloat64(offset + 88, slot * 10, true)
      rows.addRow(page, offset, false)
    }
  }
  rows.retain()
  const capture = {drawTable:rows, get draws() { throw Error('Ground sampling expanded the capture') }}
  const scene = Object.create(TerrainScene.prototype)
  assert.throws(() => scene.capturedDraw(capture, 6), /does not belong/)
  assert.strictEqual(metrics.decodedCaptureRows, 0)
  const found = scene.capturedDraw(capture, 9)
  assert.strictEqual(found.maximum, 90)
  assert.strictEqual(scene.capturedDraw(capture, 9), found)
  assert.strictEqual(metrics.decodedCaptureRows, 1)
  rows.release()
  assert.strictEqual(metrics.packedCaptureBytes, 0)
}
console.log('Shaded position stride, terrain gradient, projective texture bound, mip and framebuffer budgets passed')

const limited = lightweightProfile('desktop', {maximumResourceBytes:64*1048576,maximumImageryBytes:524288,
  maximumTerrainMeshBytes:1048576,maximumTextureRequests:1})
assert(limited.pipeline.maximumCpuBytes+limited.pipeline.maximumGpuBytes+limited.framebufferBytes<=64*1048576)
assert.strictEqual(limited.pipeline.maximumTextureBytes,524288)
assert.strictEqual(limited.pipeline.maximumGeometryBytes,1048576)
assert.strictEqual(limited.pipeline.maximumConcurrentRequests,1)
const defaults = lightweightProfile('desktop').pipeline
const wider = lightweightProfile('desktop', {maximumTextureRequests:48}).pipeline
assert.equal(defaults.imageryConcurrentRequests,8)
assert.equal(wider.imageryConcurrentRequests,48)
for (const k of ['maximumCpuBytes','maximumGpuBytes','maximumInputBytes','maximumConcurrentDecodes','terrainConcurrentRequests'])
  assert.equal(wider[k],defaults[k])
assert.equal(lightweightProfile('desktop',{maximumTextureRequests:99}).pipeline.imageryConcurrentRequests,48)
assert.equal(lightweightProfile('mobile',{maximumTextureRequests:48}).pipeline.imageryConcurrentRequests,6)
assert.throws(()=>lightweightProfile('desktop',{maximumTextureRequests:0}))
assert.throws(()=>lightweightProfile('mini',{maximumResourceBytes:1024}))
