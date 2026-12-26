const assert = require('assert')
const {surfaceHit, surfaceHeight} = require('../reference/sdk/js/terrain/terra_ground')

module.exports = function verifyGroundSurface() {
  const ray = (x, y, z = 1000) => ({origin:[x,y,z],direction:[0,0,-1]})
  const fixture = (height = 100, options = {}) => {
    const ArrayType = options.ArrayType || Float32Array
    const resource = {positions:new ArrayType([0,0,height, 10,0,height+20,
      0,10,height+30, 10,10,height+50]),textureUv:new ArrayType([0,0,1,0,0,1,1,1])}
    const draw = {resourceId:1,origin:options.origin || [0,0,0],firstIndex:1,indexCount:4,flags:0}
    return {draws:[draw],indices:new Uint16Array(options.reverse?[3,1,0,3,2]:[3,0,1,2,3]),
      resources:new Map([[1,resource]])}
  }
  const close = (actual, expected) => {
    assert(actual, 'A covered point has no ground hit')
    for (let i=0;i<3;++i) assert(Math.abs(actual[i]-expected[i])<1e-8,
      `Ground intersection differs at axis ${i}: ${actual[i]} / ${expected[i]}`)
  }
  let queries = 0
  // Analytic sloping plane, both triangle windings, shared edge and vertices.
  // Ray direction and the large world translation vary independently of UVs.
  const worldOrigins = [[0,0,0],[6378000,-500000,1200]]
  for (const ArrayType of [Float32Array,Float64Array])
  for (const origin of worldOrigins) for (const reverse of [false,true]) {
    const surface = fixture(100,{ArrayType,origin,reverse})
    for (const x of [0,1,3,5,9,10]) for (const y of [0,2,5,8,10]) {
      const point = [x+origin[0],y+origin[1],100+2*x+3*y+origin[2]]
      const vectors = [[0,0,-1],[0,0,1]]
      // The exact AABB test need not accept a rounded oblique edge contact.
      if (x>0 && x<10 && y>0 && y<10) vectors.push([0.2,-0.3,-1])
      for (const vector of vectors) {
        const length = Math.hypot(...vector), direction = vector.map(v=>v/length)
        const input = {origin:point.map((v,i)=>v-200*direction[i]),direction}
        close(surfaceHit(surface,input),point)
        assert.strictEqual(surfaceHit(surface,input,190),null,'Distance limit was ignored')
        ++queries
      }
    }
  }
  const surface = fixture()
  assert.strictEqual(surfaceHit(null,ray(2,3)),null)
  assert.strictEqual(surfaceHit({...surface,resources:new Map()},ray(2,3)),null)
  assert.strictEqual(surfaceHit(surface,ray(-1,2)),null)
  assert.strictEqual(surfaceHit(surface,ray(2,3,0)),null,'A hit behind the ray was accepted')
  assert.strictEqual(surfaceHit(surface,{origin:[2,3,1000],direction:[1,0,2]}),null,'Parallel ray hit a plane')
  assert.strictEqual(surfaceHit(surface,ray(2,3),887),null,'Maximum distance must be exclusive')
  close(surfaceHit(surface,ray(2,3),888),[2,3,113])
  close(surfaceHit(surface,ray(2,3,113)),[2,3,113])
  for (const ArrayType of [Float32Array,Float64Array]) {
    const hit = surfaceHit(surface,{origin:new ArrayType([2,3,1000]),direction:new ArrayType([0,0,-1])})
    assert(hit instanceof ArrayType,'Ground hit changed the ray origin array type')
    close(hit,[2,3,113])
  }
  assert.strictEqual(surfaceHeight(surface,[2,3]),113)

  // Clip to two disjoint UV cells; a closer clipped triangle must leave the
  // farther valid surface available. Include the cell boundary tolerance.
  surface.draws[0].cells = new Float64Array([4,0,0, 4,-3,-3])
  close(surfaceHit(surface,ray(1,1)),[1,1,105])
  close(surfaceHit(surface,ray(9,9)),[9,9,145])
  close(surfaceHit(surface,ray(2.5,2.5)),[2.5,2.5,112.5])
  close(surfaceHit(surface,ray(2.5+2e-8,1)),[2.5+2e-8,1,108+4e-8])
  assert.strictEqual(surfaceHit(surface,ray(2.5+3e-8,1)),null,'UV boundary tolerance was widened')
  assert.strictEqual(surfaceHit(surface,ray(5,5)),null,'A clipped-out UV region was accepted')
  const back = fixture(0)
  surface.resources.set(2,back.resources.get(1))
  surface.draws.push({...back.draws[0],resourceId:2})
  close(surfaceHit(surface,ray(5,5)),[5,5,25])

  // Stencil-only background never replaces submitted detail, regardless of
  // draw order or a coarse approximation that is closer to the ray origin.
  const detail = fixture(100), background = fixture(500)
  detail.resources.set(2,background.resources.get(1))
  const detailDraw = detail.draws[0], backgroundDraw = {...background.draws[0],resourceId:2,flags:1}
  detail.stencil = true
  for (const draws of [[detailDraw,backgroundDraw],[backgroundDraw,detailDraw]]) {
    detail.draws = draws
    close(surfaceHit(detail,ray(2,3)),[2,3,113])
    assert.strictEqual(surfaceHit(detail,ray(2,3),400),null)
  }
  detail.stencil = false
  close(surfaceHit(detail,ray(2,3)),[2,3,513])

  // Parallel/degenerate triangles and the determinant threshold retain their
  // original classification. No nearest-vertex fallback is permitted.
  for (const size of [0,5e-6,2e-5]) {
    const s = {indices:new Uint16Array([0,1,2]),draws:[{resourceId:1,origin:[0,0,0],firstIndex:0,indexCount:3}],
      resources:new Map([[1,{positions:new Float64Array([0,0,0,size,0,0,0,size,0]),
        textureUv:new Float64Array([0,0,1,0,0,1])}]])}
    const input = ray(size/4,size/4,1)
    if (size===2e-5) close(surfaceHit(s,input),[size/4,size/4,0])
    else assert.strictEqual(surfaceHit(s,input),null)
  }

  // Resource views may change between synchronous queries. Do not retain the
  // borrowed positions across calls, even if the topology/bounds are shared.
  const changing = fixture(), resource = changing.resources.get(1)
  const first = resource.positions, second = first.slice()
  for (let i=2;i<second.length;i+=3) second[i]+=1
  let current = first
  Object.defineProperty(resource,'positions',{get:()=>current})
  close(surfaceHit(changing,ray(2,3)),[2,3,113])
  current = second
  close(surfaceHit(changing,ray(2,3)),[2,3,114])
  console.log('Ground surface: analytic rays, distance, UV cells, stencil ordering, degenerate triangles and refreshed views passed',JSON.stringify({queries}))
}
