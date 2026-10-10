const assert = require('assert')
const {ImageryAdapter, createTmsImagerySource, createWmtsImagerySource} = require('../../apps/miniprogram/utils/terra_imagery_adapter')
const {regionError} = require('../../apps/miniprogram/utils/terra_surface_plan')
const descriptor = {id:'test', kind:'global-geodetic', tile_size:256,
  level_zero_columns:2, level_zero_rows:1, minimum_level:0, maximum_level:17,
  matrix_level_offset:1, origin:'top-left', bounds:[[-180,-90],[180,90]]}
const adapter = new ImageryAdapter(descriptor), resources = new Set()
for(let row=0;row<2;++row) for(let column=0;column<4;++column) {
  const node={level:0,root:row*4+column,row,column}
  const native=adapter.bind(node)
  assert.deepStrictEqual(native.resource,{level:1,matrix:2,row,column})
  assert.strictEqual(native.effectivePixels,256)
  const coarse=adapter.bind(node,0)
  resources.add(JSON.stringify(coarse.resource))
  assert.strictEqual(coarse.effectivePixels,128)
  assert.deepStrictEqual(coarse.uvOffset,[column%2/2,row/2])
}
assert.strictEqual(resources.size,2)
assert.strictEqual(adapter.maximumDepth,16)
const original=adapter.samplingTile({level:8,row:100,column:300})
assert.deepStrictEqual(adapter.nodesForResource(original)[0],{level:8,root:1,row:100,column:300})
const tms=createTmsImagerySource({id:'tms',url:'https://example.invalid/{z}/{x}/{y}.jpg',
  texture:Object.assign({},descriptor,{origin:'bottom-left'})})
const tmsAdapter=new ImageryAdapter(tms.texture)
assert.strictEqual(tms.resolveTile(tmsAdapter.requestTile({level:1,row:0,column:3})), 'https://example.invalid/2/3/1.jpg')
const wmts=createWmtsImagerySource({id:'wmts',url:'https://example.invalid/wmts',layer:'satellite',matrixSet:'geo',
  texture:Object.assign({},descriptor,{matrix_ids:['coarse','world-eight']})})
const url=wmts.resolveTile(new ImageryAdapter(wmts.texture).requestTile({level:1,row:1,column:2}))
assert(url.includes('TILEMATRIX=world-eight') && url.includes('TILEROW=1') && url.includes('TILECOL=2'))
assert.throws(()=>new ImageryAdapter({...descriptor,level_zero_columns:1}),/align/)
assert.throws(()=>new ImageryAdapter({...descriptor,bounds:[[-180,-80],[180,80]]}),/world/)
const region={projection:[-500,1000,0,-500,0,0,1,0,1000],triangle:[[0,0],[1,0],[1,1]],pixelsPerUv:600000}
const far=regionError(region,{minimumU:0.5,maximumU:0.5078125,minimumV:0.09375,maximumV:0.1015625})
assert(far>50 && far<80)
assert(regionError(region,{minimumU:0.5,maximumU:0.501,minimumV:0,maximumV:0.001})>100000)
console.log('Imagery adapter, coarse resource sharing and local projective error passed')
