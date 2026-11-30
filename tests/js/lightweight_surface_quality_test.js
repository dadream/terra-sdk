'use strict'

const assert = require('assert')
const {shadedVertices} = require('../../sdk/js/terrain/surface_normals')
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
// The first cold wave uses target tiles near the camera focus. A warm
// target can proceed through the regular complete-cut publication.
const firstWave=require('../../sdk/js/terrain/terrain_scene').TerrainScene.prototype.firstDetailTiles
const imageSource={}, entries=new Map(), cameraMatrix=[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]
const active={revision:7,images:imageSource,tiles:new Set(['0/0/0'])}
const waveScene={images:imageSource,snapshot:{projectionView:cameraMatrix},pipeline:{displayedCut:{spec:active},
  sources:new Map([[imageSource,{entries}]]),maximumConcurrentRequests:2}}
const waveCut={revision:7,draws:[4,1,3,0].map(x=>({visible:true,worldOrigin:[x,0,0],bindings:[{texture:'imagery/0/8/0/'+x}]}))}
assert.deepStrictEqual([...finish(firstWave.call(waveScene,waveCut))],['8/0/0','8/0/1'])
for(const draw of waveCut.draws) entries.set(draw.bindings[0].texture,{state:'ready'})
assert.strictEqual(finish(firstWave.call(waveScene,waveCut)),null)
assert.strictEqual(rgbaBytes(256,256,true),349524)
assert.strictEqual(rgbaBytes(3,5,true),(15+2+1)*4)
const mini=lightweightProfile('mini')
assert.strictEqual(mini.pipeline.maximumCpuBytes+mini.pipeline.maximumGpuBytes+mini.framebufferBytes,96*1048576)
const grid = new GroundGrid({})
grid.grid={lon:179,lat:10,dx:1,dy:1,values:new Float64Array(81).fill(728),ceilings:new Float64Array(81).fill(900),revision:4}
assert.strictEqual(grid.sample(-179,10).upperMeters,900); assert.strictEqual(grid.sample(-179.4,10).upperMeters,null)
assert.strictEqual(grid.sample(140,10),null)
assert.strictEqual(groundEnvelope({datasetId:'x'},[0,0]).status,'unknown')
console.log('Shaded position stride, terrain gradient, projective texture bound, mip and framebuffer budgets passed')

const limited = lightweightProfile('desktop', {maximumResourceBytes:64*1048576,maximumImageryBytes:524288,
  maximumTerrainMeshBytes:1048576,maximumTextureRequests:1})
assert(limited.pipeline.maximumCpuBytes+limited.pipeline.maximumGpuBytes+limited.framebufferBytes<=64*1048576)
assert.strictEqual(limited.pipeline.maximumTextureBytes,524288)
assert.strictEqual(limited.pipeline.maximumGeometryBytes,1048576)
assert.strictEqual(limited.pipeline.maximumConcurrentRequests,1)
assert.throws(()=>lightweightProfile('mini',{maximumResourceBytes:1024}))
