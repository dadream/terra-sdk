'use strict'
const assert = require('node:assert/strict')
const {ImageryGrid, tileKey, createXyzImagerySource} = require('../../sdk/js/imagery/terra_imagery_adapter')
const {mercatorY, mercatorPatch, mercatorCoverage, tileRange, rowBoundary, parentCandidate, clipSourceBox,
  projectedRect, MERCATOR_MAX_LATITUDE} = require('../../sdk/js/imagery/mercator_projection')
const {collectMercatorDemand, rememberMercatorView} = require('../../sdk/js/terrain/mercator_imagery')
const {geometryMetric} = require('../../sdk/js/terrain/imagery_error')
const {getSubtileIndexTable} = require('../../sdk/js/terrain/subtile_index_table')
const {ImageryResidencyPool} = require('../../sdk/js/imagery/imagery_residency_pool')
const {TileBindingResolver} = require('../../sdk/js/imagery/tile_binding_resolver')
const {computeSettledTarget, indexSettledTarget, planSourceCoverage, auditCoherence, lastMeasuredView, inwardZoom,
  outwardLevel, planProgressiveWaves} = require('../../sdk/js/imagery/imagery_planner')
const {rgbaBytes} = require('../../sdk/js/imagery/texture_bytes')

function finish(steps) {
  let r
  do { r = steps.next() } while (!r.done)
  return r.value
}
function grid(first=0) {
  return new ImageryGrid(createXyzImagerySource({id:'fixture',url:'https://fixture.invalid/{z}/{x}/{y}',
    minimumLevel:first,maximumLevel:28}).texture)
}
const target = 1.25
assert(Math.abs(MERCATOR_MAX_LATITUDE - 85.0511287798066) < 1e-12)
assert.equal(mercatorY(Math.PI / 2), 0)
assert.equal(mercatorY(-Math.PI / 2), 1)
assert.equal(mercatorY(0), .5)
assert.equal(mercatorCoverage(mercatorPatch([12,0,0],0),0,0,0),null)
assert.deepEqual(tileRange({left:0,right:.5,top:.25,bottom:.5},3),{x0:0,x1:4,y0:2,y1:4,count:8})
for (const first of [0,1]) {
  const adapter=grid(first)
  assert.equal(adapter.rootTiles().length,4**first)
  assert.throws(()=>adapter.bind({level:0,row:0,column:0}),/projected/)
  for (const depth of [0,1,12,26]) {
    const n = 4*2**depth
    for (const row of [0,n/4-1,n/4,n/2-1]) for (const col of [0,n/2-1,n/2,n-1]) {
      const anchor=[depth,row,col]
      const root=adapter.quadrantCell(anchor,3)
      assert.deepEqual(root,{level:0,row:first*Number(row>=n/4),column:first*Number(col>=n/2)})
      const p=mercatorPatch(anchor,first), b=mercatorCoverage(p,0,0,0)
      if (b) {
        assert.equal(tileRange(b,first).count,1)
        assert.deepEqual([b.left,b.right],[col/n,(col+1)/n])
      }
    }
  }
}
assert.deepEqual(planSourceCoverage([{level:4,row:1,column:1}],grid(1),{global:true,levelOffset:1,source:{tile_size:256}}),[])

// A steep oblique triangle retains the horizontal column and cross term.
// Reuse the same quoted geometry metric without altering its position box.
{
  const layout = {uv:[0,0,.125,0,0,.125],cells:[0,0,0,0,0,0],indices:[0,1,2]}
  const data = new Float32Array([0,0,0,0, 1,0,0,0, 1,2,4,0])
  const patch = mercatorPatch([4,1,0],0)
  const metric = finish(geometryMetric(layout,data)), raw = metric.slice()
  assert.equal(finish(geometryMetric(layout,data,patch,metric)),metric)
  const c = Math.cos(patch.north-.125*patch.span)
  const singular = 8*Math.sqrt((1+21*c*c+Math.hypot(1-21*c*c,2*c))/2)
  assert.deepEqual(metric.slice(0,6),raw.slice(0,6))
  assert(Math.abs(metric[6]-singular)<1e-12 && metric[6]>8 && metric[6]<raw[6])
}

// Check the CPU angular clipping envelope against actual barycentric
// samples with relief and a nonzero world origin in both hemispheres.
for (const anchor of [[0,0,0],[0,1,3],[4,1,63],[4,30,0],[18,17190,1048575]]) {
  const patch=mercatorPatch(anchor,0),radius=6378137,origin=[1234000,-4132000,2145000]
  const uv=[.11,.14,.17,.14,.11,.19],pos=new Float32Array(12)
  for (let i=0;i<3;++i) {
    const lat=patch.north-patch.span*uv[2*i+1],lon=patch.span*(patch.column+uv[2*i])-Math.PI
    const r=radius+[2000,-300,420][i],c=r*Math.cos(lat)
    const xyz=[c*Math.sin(lon),r*Math.sin(lat),c*Math.cos(lon)]
    for (let j=0;j<3;++j) pos[i*4+j]=xyz[j]-origin[j]
  }
  const metric=finish(geometryMetric({uv,cells:[0,0,0,0,0,0],indices:[0,1,2]},pos,patch,undefined,origin,radius))
  for (let i=0;i<=10;++i) for (let j=0;j<=10-i;++j) {
    const at=(v,stride,k)=>(v[k]*(10-i-j)+v[k+stride]*i+v[k+2*stride]*j)/10
    const u=at(uv,2,0),v=at(uv,2,1)
    const box=[-2e7,-2e7,-2e7,2e7,2e7,2e7]
    assert(clipSourceBox(metric.envelope,6,Math.floor(64*u),Math.floor(64*v),origin,box))
    for (let k=0;k<3;++k) assert(at(pos,4,k)>=box[k] && at(pos,4,k)<=box[k+3])
  }
}

const band=mercatorCoverage(mercatorPatch([4,1,4],0),0,0,0)
assert(Math.abs(band.top*64-1.306)<.001 && Math.abs(band.bottom*64-8.391)<.001)
assert.deepEqual([6,5,4].map(z=>tileRange(band,z).count),[8,5,3])
assert(tileRange(band,14).y1 - tileRange(band,14).y0 > 1800)
const fourRows={left:0,right:1/64,top:12.1/64,bottom:15.9/64}
assert.equal(parentCandidate(fourRows,6,0,.5,target,3),5)
assert.equal(parentCandidate(fourRows,6,0,.5,target,4),6)
for (const [error,expected] of [[.3,4],[.3125,4],[.31250001,5],[.4,5],[.625,5],[.62500001,6],[.70,6],[Infinity,6],[NaN,6],[0,6]]) {
  for (const trigger of [3,4]) assert.equal(parentCandidate(band,6,0,error,target,trigger),expected)
  assert.equal(parentCandidate(band,6,0,error,target,Infinity),6)
}

// One foreground cell fixes the common level at z6. The other covers
// exactly 78.75..84.375 degrees, and must pass a two-axis quality test.
const projection = {snapshot:{projectionView:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]},camera:{range:1}}
const scene = {adapter:grid(),targetPixelError:target,maxSubGridDepth:6,maximumTiles:96}
const draws = [[3,0,2],[3,7,2]].map((anchor,slot)=>({anchor,slot,visible:true,worldOrigin:[0,0,0],mercator:mercatorPatch(anchor,0)}))
const demand = (error,trigger) => finish(collectMercatorDemand({...scene,mercatorRowTrigger:trigger},draws,projection,
  {errors:[0,0,error,0,0,0,1,0],pixels:[0,0,48,0,0,0,12,0]}))
for (const [error,lowest,rows] of [[.3,4,3],[.4,5,5],[.7,6,8]]) for (const trigger of [Infinity,4,3]) {
  const {demands,rowExperiment}=demand(error,trigger)
  assert.equal(demands.length,10)
  assert.equal(demands.reduce((n,d)=>n+d.pixels,0),60)
  const opts={rowExperiment,maximumLevel:28,targetPixelError:target,measured:true}
  const plan=computeSettledTarget(demands,{...opts,residency:rowExperiment && {hasResident:()=>false}})
  assert(plan.coherence.coherent && plan.imageryError<=target)
  assert.equal(plan.coherence.minimumLevel,trigger===Infinity?6:lowest)
  assert.equal(plan.targetTiles.length,trigger===Infinity?10:rows+2)
  const warm=computeSettledTarget(demands,{...opts,residency:{hasResident:z=>z===6}})
  assert.equal(warm.coherence.uniformLevel,6,'Cold parent would cost extra requests')
  const capped=computeSettledTarget(demands,{maximumLevel:28,targetPixelError:target,maximumTiles:1,rootTileCount:1})
  assert(capped.tileLimited && capped.imageryError>target && capped.coherence.coherent)
}
assert(finish(collectMercatorDemand(scene,draws,projection,{errors:Array(8).fill(0),polarPixels:35})).polarOnly)

// A single parent can cover an actual no-data child and a transiently
// failed sibling. Report both causes, and ignore unrelated failed inputs.
{
  const cells = [0,1].map(column=>({cell:{level:2,row:0,column},rootError:4}))
  const fault = Error('transport'), failures = new Map([['2/0/0',fault]])
  const plan = keys=>computeSettledTarget(cells,{measured:true,unavailable:new Set(keys),failures})
  const mixed = plan(['2/0/0','2/0/1'])
  assert(mixed.imageryMissing && mixed.imageryFailure === fault && !mixed.anchorLimited)
  assert.equal(mixed.imageryError,2)
  assert.equal(plan(['2/0/1']).imageryFailure,undefined)
  assert.equal(plan(['2/0/0']).imageryMissing,false)
}

// One visible bin at high latitude and a small foreground force zoom 8.
// The measured footprint must survive slot remapping and disconnected
// samples. Preserve the full error bound and count each pixel once.
for (const g of [4,8,16]) for (const islands of [false,true]) {
  const size = g*g, fb = {subGrid:g, subIndex:Int16Array.of(1,0),
    subErrors:new Float32Array(2*size), pixels:new Uint32Array(2*size)}
  const wanted = new Set()
  function sample(slot,x,y,error,count) {
    const i = size*fb.subIndex[slot]+y*g+x
    fb.subErrors[i] = error
    fb.pixels[i] = count
    const range = tileRange(mercatorCoverage(draws[slot].mercator,Math.log2(g),x,y),8)
    for (let r = range.y0; r < range.y1; ++r) for (let c = range.x0; c < range.x1; ++c)
      wanted.add('8/'+r+'/'+c)
  }
  sample(0,0,g/2,.3,120)
  sample(1,0,g/2,4,400)
  if (islands) sample(0,g/2-1,g-2,.9,37)
  const {demands} = finish(collectMercatorDemand({...scene,maximumTiles:512},draws,projection,fb))
  const plan = computeSettledTarget(demands,{maximumTiles:512,measured:true})
  assert.equal(plan.coherence.uniformLevel,8)
  assert.equal(plan.imageryError,1)
  assert(Math.abs(demands.reduce((n,d)=>n+d.pixels,0)-(islands ? 557 : 520)) < 1e-8)
  for (const key of wanted) assert(plan.targetKeys.has(key),key)
  if (!islands) {
    assert.deepEqual(plan.targetKeys,wanted)
    assert.equal(plan.targetKeys.size,({4:40,8:12,16:8})[g])
    const local = computeSettledTarget(finish(collectMercatorDemand(scene,draws,projection,fb)).demands,
      {maximumTiles:scene.maximumTiles,measured:true})
    assert(local.imageryError <= target && local.coherence.coherent && !local.tileLimited)
    assert.equal(local.coherence.minimumLevel,4,'Clipping must not promote the original budget-limited horizon')
    assert.equal(local.coherence.maximumLevel,8)
    assert(local.targetKeys.size < plan.targetKeys.size)
  }
}

// Identical synthetic foreground, near/oblique budgets and cache state.
// Frame times belong to the real WebGL test, not this deterministic replay.
const cost=[]
for (const trigger of [Infinity,4,3]) {
  const counts=[],errors=[]
  for (const lat of [75,80,85,-75,-80,-85]) for(const delta of [-.2,0,.2]) {
    const z=12,n=2**z,y=Math.floor((90-lat-delta)*n/360),anchor=[z-3,Math.floor(y/2),n/2-1]
    const d={visible:true,slot:0,anchor,mercator:mercatorPatch(anchor,0),worldOrigin:[0,0,0]}
    const near={...draws[1],anchor:[z-3,n/8,0],mercator:mercatorPatch([z-3,n/8,0],0)}
    for (const error of [.30,.4,.6,.7,1.25]) {
      const fb={errors:[0,0,0,0,1.25,0,0,0]}
      fb.errors[1+2*(y&1)]=error
      const {demands,rowExperiment}=finish(collectMercatorDemand({...scene,mercatorRowTrigger:trigger},[d,near],projection,fb))
      const plan=computeSettledTarget(demands,{maximumLevel:28,targetPixelError:target,measured:true,
        rowExperiment,residency:rowExperiment && {hasResident:()=>false}})
      assert(plan.coherence.coherent && plan.imageryError<=target)
      counts.push(plan.targetTiles.length);errors.push(plan.imageryError)
    }
  }
  counts.sort((a,b)=>a-b)
  cost.push({trigger:Number.isFinite(trigger)?trigger:'off',cases:counts.length,tiles:counts.reduce((a,b)=>a+b,0),
    p95Tiles:counts[Math.ceil(.95*counts.length)-1],maxError:Math.max(...errors)})
}
assert(cost[1].tiles<cost[0].tiles && cost[2].tiles<=cost[1].tiles)
console.log('Mercator synthetic zoom/latitude sweep',JSON.stringify(cost))

function choose(draw,x,y) {
  const hits=draw.subtiles.filter(({clip:[l,t,r,b],wholePatch,k,subCol,subRow}) =>
    x>=l && x<r && y>=t && y<b && (wholePatch ||
      Math.floor(x*2**k)===subCol && Math.floor(y*2**k)===subRow))
  assert.equal(hits.length,1,'A projected interval overlapped or left a gap at '+[x,y])
  return hits[0]
}

// Synthetic WebGL feedback around 36 N. The middle patch requires z16 at
// 4 km, while the surrounding patches meet the same threshold at z15.
// Both z0 and z1 starting matrices must give the same physical cut.
for (const first of [0,1]) for (const start of [8000,2000]) {
  const adapter=grid(first), rootTiles=adapter.rootTiles(), tileBytes=rgbaBytes(256,256,true)
  const maximumTextureBytes=384*tileBytes
  const pool=new ImageryResidencyPool({sourceToken:{},maximumTextureBytes,mipmaps:true})
  const resolver=new TileBindingResolver({pool,adapter})
  const admit=t=>pool.admitTile({...t,handle:{id:tileKey(t)}}).slot
  for (const root of rootTiles) admit(root)
  const patches=[], errors=[]
  for (let y=-1;y<=1;++y) for (let x=-1;x<=1;++x) {
    const anchor=[13,4915+y,26980+x]
    patches.push({anchor,slot:patches.length,visible:true,worldOrigin:[0,0,0],count:3,indices:{},
      mercator:mercatorPatch(anchor,first)})
    errors.push(...Array(4).fill(x||y ? .55 : 1.15))
  }
  const cut={draws:patches}, camera={range:4000,tilt:0,yaw:0,width:1920,height:1080,verticalFov:.52}
  const opts={maximumTiles:384,maximumTextureBytes,tileBytes,rootTiles,measured:true,
    maximumLevel:adapter.source.maximum_level,targetPixelError:target}
  function select(view, overrides={}) {
    const last=lastMeasuredView(pool), out=outwardLevel(view,last,true)!==undefined
    const {demands}=finish(collectMercatorDemand({...scene,adapter,maximumTiles:384},patches,
      {...projection,camera:view},{errors:errors.map(v=>v*camera.range/view.range),pixels:Array(36).fill(100)}))
    return computeSettledTarget(demands,{...opts,residency:(out||inwardZoom(view,last))&&pool,adjacentOnly:!out,...overrides})
  }
  function present(view, plan) {
    for (const t of plan.targetTiles) if (!pool.hasResident(t.level,t.row,t.column)) admit(t)
    const {doms,anc}=indexSettledTarget(plan,pool,opts.maximumLevel)
    resolver.resolveCut(cut,{force:true,settledCoherent:true,settledTargets:doms,settledAncestors:anc})
    const slices=patches.flatMap(p=>p.subtiles)
    assert(slices.every(s=>s.target && s.mix===1 && !s.previousTexture))
    const drawn=auditCoherence(slices.map(s=>s.textureKey),{measured:true})
    assert.deepEqual(drawn,plan.coherence)
    rememberMercatorView(pool,view,plan,drawn,target)
  }
  const cold=select(camera)
  assert.equal(cold.targetTiles.length,48)
  assert.equal(cold.coherence.uniformLevel,16-first)
  const previous={...camera,range:start}
  present(previous,select(previous))
  assert.equal(lastMeasuredView(pool).level,(start===8000?15:17)-first)
  assert(!pool.uniformViews,'A projected scale must not feed geographic preview prediction')
  assert.equal(select({...camera,yaw:.2}).coherence.uniformLevel,16-first)
  assert.equal(select(camera,{measured:false}).coherence.uniformLevel,16-first)
  const warm=select(camera)
  assert(warm.regionalSavings && warm.imageryError<=target && warm.coherence.coherent)
  assert.equal(warm.targetTiles.filter(t=>t.level===16-first).length,8)
  assert.equal(warm.targetTiles.filter(t=>t.level===15-first).length,10)
  assert.equal(planProgressiveWaves(warm,pool).wave1.length,start===8000?8:18)
  assert.equal(warm.estimatedBytes,(18+rootTiles.length)*tileBytes)
  const limited=select(camera,{maximumTextureBytes:(rootTiles.length+1)*tileBytes})
  assert(limited.tileLimited && limited.estimatedBytes<=(rootTiles.length+1)*tileBytes)
  const missing=warm.targetTiles.find(t=>t.level===16-first)
  const fallback=select(camera,{unavailable:new Set([missing.key])})
  assert(fallback.imageryMissing && fallback.coherence.coherent && !fallback.targetKeys.has(missing.key))
  present(camera,warm)
  assert(lastMeasuredView(pool).mixed)
  const next=new ImageryResidencyPool({sourceToken:{},maximumTextureBytes})
  assert(!lastMeasuredView(next))
  rememberMercatorView(next,camera,warm,warm.coherence,target)
  next.retireAll('source_switch')
  assert(!lastMeasuredView(next) && lastMeasuredView(pool).mixed)
  next.destroy()
  assert.deepEqual(select(camera).targetKeys,warm.targetKeys)
  assert.equal(planProgressiveWaves(warm,pool).requests.length,0)
  for (const d of patches) for (let i=0;i<12;++i) for (let j=0;j<12;++j) {
    const u=(i+.5)/12,v=(j+.5)/12, s=choose(d,u,v), p=d.mercator
    const n=2**(first+s.cell.level)
    assert.equal(s.cell.row,Math.floor(mercatorY(p.north-p.span*v)*n))
    assert.equal(s.cell.column,Math.floor((p.column+u)*n/p.n))
    if (d.slot===4) assert.equal(s.cell.level,16-first)
  }
  for (const t of cold.targetTiles) if (!pool.hasResident(t.level,t.row,t.column)) admit(t)
  assert.equal(select(camera).coherence.uniformLevel,16-first,'Never demote a fully resident view for marginal savings')
  assert(pool.peakGpuTextureBytes<=maximumTextureBytes)
  pool.setEpoch(1)
  assert(!lastMeasuredView(pool))
  rememberMercatorView(pool,camera,warm,{...warm.coherence,measured:false},target)
  rememberMercatorView(pool,camera,warm,{...warm.coherence,coherent:false},target)
  rememberMercatorView(pool,camera,fallback,fallback.coherence,target)
  assert(!lastMeasuredView(pool))
  assert.equal(select(camera).coherence.uniformLevel,16-first)
  resolver.destroy();pool.destroy()
}

// Include more than 100 resident rows in a single column of one patch,
// plus a polar cap and unrefined columns covered by a common ancestor.
{
  const adapter=grid(), pool=new ImageryResidencyPool({sourceToken:{},maximumTextureBytes:128*1048576})
  const resolver=new TileBindingResolver({pool,adapter}),anchor=[2,0,15],patch=mercatorPatch(anchor,0)
  const bounds=mercatorCoverage(patch,0,0,0),z=9,n=2**z,{y0,y1}=tileRange(bounds,z)
  assert(y1-y0>100)
  pool.admitTile({level:0,row:0,column:0,handle:{}})
  for (let row=y0;row<y1;++row) pool.admitTile({level:z,row,column:n-1,handle:{}})
  const draw={anchor,mercator:patch,count:3,indices:{}}
  resolver.resolveCut({draws:[draw]},{maxLevel:z,maxSubGridDepth:6})
  for (let row=y0;row<y1;++row) {
    const y=rowBoundary(patch,(row/n+Math.min((row+1)/n,bounds.bottom))/2)
    const s=choose(draw,1-.5*patch.n/n,y)
    assert.equal(s.cell.row,row)
    assert.equal(s.cell.column,n-1)
    assert.equal(choose(draw,.25,y).cell.level,0)
  }
  resolver.destroy();pool.destroy()
}
for (const first of [0,1]) {
  const adapter=grid(first), pool=new ImageryResidencyPool({sourceToken:{},imageryVersion:17,maximumTextureBytes:32*1048576})
  const resolver=new TileBindingResolver({pool,adapter,fadeDurationMs:100})
  const admit=c=>pool.admitTile({...c,handle:{id:tileKey(c)}}).slot
  for (const root of adapter.rootTiles()) admit(root)
  const anchor=[4,1,63], patch=mercatorPatch(anchor,first), draw={anchor,mercator:patch,count:3,indices:{id:1}}
  const cut={draws:[draw]}, options={maxLevel:6-first,nowMs:0}
  resolver.resolveCut(cut,options)
  assert.equal(draw.subtiles.length,1)
  const tiles=Array.from({length:8},(_,i)=>admit({level:6-first,column:63,row:i+1}))
  resolver.resolveCut(cut,options)
  assert.equal(draw.subtiles.length,8)
  assert.equal(pool.fadePinnedCount,8)
  resolver.resolveCut(cut,{...options,nowMs:50})
  for (let i=0;i<500;++i) {
    const y=(i+.5)/500, s=choose(draw,.5,y)
    assert.equal(s.mix,.5)
    assert.equal(s.cell.row,Math.floor(mercatorY(patch.north-patch.span*y)*64))
    assert.equal(s.texture,tiles[s.cell.row-1].handle)
    assert(s.previousTexture && s.previousRect && s.previousTextureKey)
    assert.deepEqual(s.rect,projectedRect(patch,s.cell))
  }
  for (let y=2;y<=8;++y) assert.equal(choose(draw,.5,Math.fround(rowBoundary(patch,y/64))).cell.row,y)
  resolver.resolveCut(cut,{...options,nowMs:101})
  assert.equal(pool.fadePinnedCount,0)
  const locked=indexSettledTarget({tiles:new Map(tiles.map(s=>[s.key,s])),assignments:new Map()},pool,6-first)
  resolver.resolveCut(cut,{...options,settledCoherent:true,settledTargets:locked.doms,settledAncestors:locked.anc})
  assert(draw.subtiles.every(s=>s.target && s.mix===1 && !s.previousTexture))
  pool.retireTile(tiles[2])
  assert.equal(choose(draw,.5,rowBoundary(patch,3.5/64)).cell.level,0)
  assert(draw.subtiles.every(s=>s.texture!==tiles[2].handle && !s.previousTexture))
  pool.setEpoch(1)
  assert.equal(draw.subtiles.length,0)
  assert.equal([...resolver.getBoundSlots(cut)].length,0)
  resolver.destroy();pool.destroy()
}

// A native even mesh reuses dyadic index ranges with disjoint projected
// clips, including the seam between two columns. No new vertex buffers.
{
  const pool = new ImageryResidencyPool({sourceToken:{},maximumTextureBytes:32*1048576})
  const adapter=grid(), resolver=new TileBindingResolver({pool,adapter})
  const anchor=[3,0,31], patch=mercatorPatch(anchor,0)
  pool.admitTile({level:0,column:0,row:0,handle:{}})
  for (let row=0;row<9;++row) for (let column=62;column<64;++column)
    pool.admitTile({level:6,row,column,handle:{}})
  const draw={anchor,mercator:patch,count:12288,indices:{},subtileCapable:true,uvPattern:0}
  resolver.resolveCut({draws:[draw]},{subtileTable:getSubtileIndexTable(6)})
  for (let j=0;j<64;++j) for (let i=0;i<64-j;++i) {
    const u=(i+.25)/64,v=(j+.25)/64,s=choose(draw,u,v)
    assert.equal(s.cell.column,62+Math.floor(u*2))
    assert.equal(s.cell.row,Math.floor(mercatorY(patch.north-patch.span*v)*64))
  }
  resolver.destroy();pool.destroy()
}

console.log('Mercator coverage, pole/antimeridian, quality-gated parent candidates, bounded samplers, fades and eviction passed')
