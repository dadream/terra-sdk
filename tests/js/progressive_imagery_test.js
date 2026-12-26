'use strict'

const assert = require('node:assert/strict')
const {ImageryResidencyPool} = require('../../sdk/js/imagery/imagery_residency_pool')
const {TileBindingResolver} = require('../../sdk/js/imagery/tile_binding_resolver')
const {computeSettledTarget, indexSettledTarget, planProgressiveWaves, planRegionalWarming, planForegroundWarming, planSourceCoverage, withForegroundParents, gestureRequests, auditCoherence} = require('../../sdk/js/imagery/imagery_planner')
const {rgbaBytes} = require('../../sdk/js/imagery/texture_bytes')
const {TerrainScene} = require('../../sdk/js/terrain/terrain_scene')
const {TerrainWork} = require('../../sdk/js/terrain/terrain_navigation')
const {ImageryStreamQueue} = require('../../sdk/js/imagery/imagery_stream_queue')

const tileBytes = rgbaBytes(256, 256, false)
const source = {id: 'test-source'}

// One near band can require twice the density of its neighbours. On
// pullback preserve the demanding band without refining the whole view.
{
  const {previewLevel, planPreview, outwardLevel} = require('../../sdk/js/imagery/imagery_planner')
  const pool = new ImageryResidencyPool({sourceToken:source,maximumTextureBytes:32*tileBytes})
  const opts = {measured:true, maximumTiles:32, residency:pool, targetPixelError:1.25}
  const rows = Array.from({length:8}, (_,i)=>({
    level:14, row:i%2, column:i>>1, pixels:100, rootError:2**14*(i===0 ? .8 : .6)
  }))
  const plan = computeSettledTarget(rows,opts)
  assert.equal(plan.tiles.size,5)
  assert(plan.coherence.coherent && !plan.tileLimited && plan.imageryError<=1.25)
  assert(plan.tiles.has('13/0/1') && plan.tiles.has('14/0/0'))
  assert.equal(computeSettledTarget(rows.map(g=>({...g,rootError:2**14*.8})),opts).tiles.size,8)
  assert.equal(computeSettledTarget(rows,{...opts,measured:false}).tiles.size,8)
  const camera = {range:1609,longitude:117,latitude:36,yaw:0,tilt:-.78,verticalFov:.52,width:1920,height:937}
  const view = {...camera,range:6023}
  const cells = [0,1,2,3].map(column=>({level:17,row:0,column,pixels:3}))
  pool.uniformViews = [{camera,level:17,error:1.039,target:1.25,tiles:cells}]
  assert.equal(previewLevel(pool,view)(cells[0]).level,15)
  const preview = planPreview(view,6378000,{maximum_level:17},1.25,null,pool,new Set())
  assert.deepEqual(preview.tiles.map(t=>t.key),['15/0/0'])
  const starts = gestureRequests({requests:[{level:17},{level:16},{level:15},{level:13}]},pool,view,null,8,6378000)
  assert.deepEqual(starts.map(t=>t.level),[15,13])
  assert.equal(previewLevel(pool,camera)(cells[0]).level,17)
  const lookup = indexSettledTarget(plan,pool,17).lookup
  const measured = previewLevel(pool,view,lookup)
  assert.equal(measured(rows[0]).level,14)
  assert.equal(previewLevel(pool,view)(rows[7]).level,13)
  assert.equal(previewLevel(pool,camera)(cells[0]).level,17)
  const waves = planProgressiveWaves(plan,pool,{hasFiner:t=>t.key==='14/1/1'})
  assert.equal(waves.wave1[0].key,'14/1/1')
  const mixed = {camera:view,level:14,lookup,error:plan.peakError}
  pool.uniformViews = [mixed,...pool.uniformViews]
  const pan = {...view,longitude:117.001}
  assert.equal(previewLevel(pool,pan)(rows[7]).level,13)
  assert.equal(outwardLevel(pan,mixed,true),14)
  assert.equal(outwardLevel(pan,mixed),undefined)
  assert.equal(outwardLevel(camera,mixed,true),undefined)
  // During a same-pose terrain handoff a newly measured band may fit
  // L13. Do not take a warm L14 through L12 while its L13 is still cold.
  pool.uniformViews = [{camera,level:16}]
  pool.admitTile({level:12,row:0,column:0,handle:{}})
  pool.admitTile({...rows[4],handle:{}})
  assert(computeSettledTarget(rows,opts).tiles.has('14/0/2'))
  // One outward notch can keep the original foreground level while
  // measurement discovers a coarser band along its far edge.
  pool.uniformViews = [{camera,level:14}]
  assert(computeSettledTarget(rows,opts).tiles.has('14/0/2'))
  pool.admitTile({level:13,row:0,column:1,handle:{}})
  assert(computeSettledTarget(rows,opts).tiles.has('13/0/1'))
  // A previous mixed cut exposed a warm child over a warm parent.
  // Keep that already displayed measured detail across the handoff.
  pool.uniformViews = [{camera,level:15,lookup}]
  assert(computeSettledTarget(rows,{...opts,preview:c=>c}).tiles.has('14/0/2'))
  pool.uniformViews = [{camera,level:14}]
  assert(computeSettledTarget(rows,{...opts,preview:c=>c}).tiles.has('14/0/2'))
  // Once the new foreground is beyond the prepared bridge, a stray
  // cached L14 must not force its cold siblings into an L13 band.
  pool.uniformViews = [{camera,level:17}]
  assert(computeSettledTarget(rows,{...opts,preview:c=>c}).tiles.has('13/0/1'))
  for(const g of [...rows,{level:13,row:0,column:1}])pool.admitTile({...g,handle:{}})
  assert.equal(computeSettledTarget(rows,opts).coherence.uniformLevel,14)
  pool.destroy()
}

// A previous near-nadir scale slightly above the rounding boundary
// overpredicts detail at the edges. Keep its center first, then verify
// the measured cut and its reverse-zoom lookup independently.
{
  const {inwardZoom, zoomFootprint, planPreview, previewLevel} = require('../../sdk/js/imagery/imagery_planner')
  const camera = {range:45000,longitude:117,latitude:36,tilt:0,yaw:0,width:1920,height:1080,verticalFov:.52}
  const view = {...camera,range:7438}
  const last = {camera,level:12,error:.9}
  const grid = {maximum_level:17,level_zero_rows:1,level_zero_columns:2}
  const pool = new ImageryResidencyPool({sourceToken:source, maximumTextureBytes:128*tileBytes})
  pool.uniformViews = [last]
  assert(inwardZoom(view,last))
  assert(!inwardZoom(view,undefined))
  for (const change of [{width:960},{height:720},{tilt:-.1},{yaw:.2},{range:45000},{model:1},{verticalFov:1}])
    assert(!inwardZoom({...view,...change},last))
  assert(!inwardZoom({...view,tilt:-1},{camera:{...camera,tilt:-1}}))
  const preview = () => planPreview(view,6378000,grid,1.25,null,pool,new Set())
  const full = zoomFootprint(view,last,6378000,grid,1.25)
  assert(full.length > 32)
  const shared = preview()
  assert.equal(shared.level,14)
  assert.equal(shared.tiles.length,4)
  for (const p of shared.tiles) {
    assert.equal(p.level,14)
    assert(full.some(t => (t.column >> 1) === p.column && (t.row >> 1) === p.row))
  }
  last.error = 1.18
  assert.deepEqual(preview().tiles,full)
  const cells = Array.from({length:32},(_,i) => ({
    level:15,column:i>>2,row:i%4,pixels:50,rootError:2**15*(i===0 ? .8 : .6)
  }))
  const opts = {residency:pool,measured:true,adjacentOnly:true}
  const result = computeSettledTarget(cells,opts)
  assert.equal(result.tiles.size,11)
  assert(result.regionalSavings && result.imageryError <= 1.25 && result.coherence.coherent)
  const {lookup} = indexSettledTarget(result,pool,17)
  assert.equal(previewLevel(pool,view,lookup)(cells[0]).level,15)
  assert.equal(previewLevel(pool,view)(cells[31]).level,14)
  assert.equal(previewLevel(pool,camera)(cells[0]).level,12)
  for (const options of [{measured:false},{residency:null}])
    assert.equal(computeSettledTarget(cells,{...opts,...options}).coherence.uniformLevel,15)
  const wide = cells.map((g,i) => i ? {...g,rootError:2**15*.25} : g)
  assert.equal(computeSettledTarget(wide,opts).coherence.uniformLevel,15)
  for (const g of cells) pool.admitTile({...g,handle:{}})
  assert.equal(computeSettledTarget(cells,opts).coherence.uniformLevel,15)
  pool.destroy()
}

// A measured close-up can have holes in both intermediate levels even
// when every fine tile is ready. Reproduce the first outward wheel burst.
{
  const {previewLevel, planPreview} = require('../../sdk/js/imagery/imagery_planner')
  const pool = new ImageryResidencyPool({sourceToken:source, maximumTextureBytes:32*tileBytes})
  const add = (level,column) => pool.admitTile({level,row:0,column,handle:{level,column}})
  const camera = {width:1920,height:1080,verticalFov:.5,range:1609.03,yaw:0,tilt:-Math.PI/4,longitude:117,latitude:36}
  const view = i => ({...camera, range:camera.range*Math.exp(.12*i)})
  const cells = [0,1,4,5].map(column=>({level:17,row:0,column,rootError:2**17*1.037,pixels:200}))
  const settled = computeSettledTarget(cells,{measured:true,maximumLevel:17})
  pool.uniformViews = [{camera,level:17,error:settled.peakError,target:1.25,tiles:settled.targetTiles}]
  const resolver = new TileBindingResolver({pool})
  const cut = {draws:[{visible:true,quadrantCells:cells}]}
  const levels = (i,measured) => {
    resolver.resolveCut(cut,{maxLevel:17,targetByCell:previewLevel(pool,view(i),measured),enableFade:false})
    return cut.draws[0].bindings.map(b=>b.texture.level)
  }
  add(0,0); add(13,0); add(15,1)
  for(const c of cells)add(17,c.column)
  const plan = opts => planProgressiveWaves(settled,pool,{preparePullback:true,...opts})
  assert.deepEqual(plan().wave0.map(t=>t.key),['15/0/0'])
  assert.equal(plan({unavailable:new Set(['15/0/0'])}).wave0.length,0)
  assert.equal(plan({preparePullback:false}).wave0.length,0)
  add(15,0); add(16,0)
  assert.equal(plan().requests.length,0)
  assert.deepEqual(levels(4),[17,17,17,17])
  for(const i of [5,8,12,15])assert.deepEqual(levels(i),[15,15,15,15])
  // A cached L16 just outside the measured L17 footprint enters the
  // viewport without an L15 or L14 parent during the next wheel burst.
  add(16,4)
  const edge = {draws:[{quadrantCells:[0,4,8,9].map(column=>({level:17,row:0,column}))}]}
  for(const i of [4,5,8,12,15]){
    resolver.resolveCut(edge,{maxLevel:17,targetByCell:previewLevel(pool,view(i)),enableFade:false})
    assert.deepEqual(edge.draws[0].bindings.map(b=>b.texture.level),i===4?[17,17,16,16]:[15,15,13,13])
  }
  assert.deepEqual(levels(5,16),[16,16,15,15])
  add(16,2)
  assert.deepEqual(levels(5),[16,16,16,16])
  // A complete first step still needs its own parent on a longer burst.
  pool.retireTile(pool.getResident(15,0,0))
  assert.deepEqual(plan().wave0.map(t=>t.key),['15/0/0'])
  add(15,0)
  assert.deepEqual(levels(12),[15,15,15,15])
  assert.deepEqual(levels(0),[17,17,17,17])
  // The four largest parents already in cache must not hide the fifth.
  pool.uniformViews[0].tiles=[0,4,8,12,16].map(column=>({level:17,row:0,column,pixels:100-column}))
  add(15,2); add(15,3)
  const preview=planPreview(view(12),6378000,{maximum_level:17},1.25,null,pool,new Set())
  assert.deepEqual(preview.tiles.map(t=>t.key),['15/0/4'])
  resolver.destroy()
  pool.destroy()
}

// The edge has only L8, the center has L17. A fourfold pullback uses
// L15 where available and must not impose L8 on the entire view.
{
  const {previewLevel} = require('../../sdk/js/imagery/imagery_planner')
  const pool = new ImageryResidencyPool({sourceToken:source, maximumTextureBytes:16*tileBytes})
  const add = (level,column) => pool.admitTile({level,row:0,column,handle:{level,column}}).slot
  add(0,0); add(17,0); add(17,4); add(15,1); add(8,0)
  const camera = {width:1920,height:1080,verticalFov:.5,range:1600,yaw:0,tilt:-.7,longitude:117,latitude:36}
  const far = {...camera,range:6800}
  pool.uniformViews = [{camera,level:17}]
  const preview = previewLevel(pool,far)
  assert(!previewLevel(pool,{...far,tilt:-1.2}))
  const resolver = new TileBindingResolver({pool})
  const cut = {draws:[{visible:true,quadrantCells:[0,4,8,12].map(column=>({level:17,row:0,column}))}]}
  const levels = () => {
    resolver.resolveCut(cut,{maxLevel:17,targetByCell:preview,enableFade:false})
    return cut.draws[0].bindings.map(b=>b.texture.level)
  }
  assert.deepEqual(levels(),[17,15,8,8])
  const center = add(15,0)
  assert.deepEqual(levels(),[15,15,8,8])
  // The preferred L16 is cold. L15 already covers the same area as
  // the old L17 interior and is also the level in the neighbouring cell.
  const nearer = previewLevel(pool,{...camera,range:3306})
  resolver.resolveCut(cut,{maxLevel:17,targetByCell:nearer,enableFade:false})
  assert.deepEqual(cut.draws[0].bindings.map(b=>b.texture.level),[15,15,8,8])
  // Keep moving before L15 settles. Even with L16 and L17 in cache,
  // cold L14 must keep using L15 across geometry replacements.
  const middle = add(16,0)
  const finalView = {...camera, range:12751}
  assert.equal(previewLevel(pool,finalView),preview)
  const measured = previewLevel(pool,finalView,14)
  for (const surface of [cut, {draws:[{quadrantCells:cut.draws[0].quadrantCells}]}]) {
    resolver.resolveCut(surface,{maxLevel:17,targetByCell:measured})
    assert.deepEqual(surface.draws[0].bindings.map(b=>b.texture.level),[15,15,8,8])
    assert.equal(surface.activeFadeCount,0)
  }
  assert.equal(previewLevel(pool,finalView),measured)
  assert.equal(previewLevel(pool,far),preview)
  assert.equal(pool.uniformViews[0].level,17)
  pool.retireTile(middle)
  pool.uniformViews = [{camera:far,level:15}, ...pool.uniformViews]
  for (const view of [{...far,longitude:117.001}, {...far,range:far.range*Math.exp(-.12)},
    {...far,tilt:-.72}, {...far,yaw:.05}]) {
    const target = previewLevel(pool,view)
    assert.equal(target,preview)
    const replacement = {draws:[{quadrantCells:cut.draws[0].quadrantCells}]}
    resolver.resolveCut(replacement,{maxLevel:17,targetByCell:target})
    assert.deepEqual(replacement.draws[0].bindings.map(b=>b.texture.level),[15,15,8,8])
  }
  assert.equal(previewLevel(pool,camera)(cut.draws[0].quadrantCells[0]).level,17)
  // A second outward step requests cold L14. Both the reprojected cut
  // and new geometry must hold L15 even though L17 is still resident.
  const wider = previewLevel(pool,{...far,range:far.range*2.1})
  const pullBack = surface => {
    resolver.resolveCut(surface,{maxLevel:17,targetByCell:wider,enableFade:false})
    return surface.draws[0].bindings.map(b=>b.texture.level)
  }
  assert.deepEqual(pullBack(cut),[15,15,8,8])
  const next = {draws:[{quadrantCells:cut.draws[0].quadrantCells}]}
  assert.deepEqual(pullBack(next),[15,15,8,8])
  add(14,1)
  assert.deepEqual(pullBack(next),[15,15,14,14])
  pool.retireTile(center,'replaced')
  assert.deepEqual(pullBack(next),[17,15,14,14])
  add(14,0)
  assert.deepEqual(pullBack(next),[14,14,14,14])
  resolver.resolveCut(next,{targetByCell:previewLevel(pool,camera),enableFade:false})
  assert.equal(next.draws[0].bindings[0].texture.level,17)
  assert.deepEqual(levels(),[17,15,14,14])
  pool.setEpoch(2)
  assert.equal(previewLevel(pool,finalView),undefined)
  resolver.destroy()
  pool.destroy()
}

// Compare incremental residency changes with a fresh index. Siblings,
// independent branches, replacements and atlases can share a grid key.
{
  const make = () => new ImageryResidencyPool({sourceToken:source,maximumTextureBytes:48*tileBytes})
  let p = make()
  const add = (level, column, atlas = false) => p.admitTile({level,row:0,column,atlas,handle:{level,column}}).slot
  const first = add(6,0)
  const r = new TileBindingResolver({pool:p})
  function check() {
    const rebuilt = new TileBindingResolver({pool:p})
    assert.deepEqual(r._ra(), rebuilt._ra())
    rebuilt.destroy()
  }
  const index = r._ra()
  assert.equal(index.size, 6)
  add(6,1)
  const other = add(6,32)
  add(6,32,true)
  check()
  assert.equal(index.size,11)
  p.retireTile(other)
  p.retireTile(first)
  assert.equal(r._ra(),index)
  assert.equal(index.size,6)
  check()
  add(6,1)
  add(4,1)
  check()
  p.setEpoch(1)
  assert.equal(r._ra().size,0)
  p.setEpoch(2)
  add(8,2)
  check()
  const prev = p
  p = make()
  add(3,2)
  r.setPool(p)
  prev.destroy()
  check()
  p.retireAll()
  check()
  r.destroy()
  p.destroy()
}

// A camera move and an unrelated image completion can arrive in one frame.
// Keep an intact patch bound, but revisit clipped patches and changed cells.
function verifyReprojectedDelta() {
  const pool = new ImageryResidencyPool({sourceToken: source, imageryVersion: 1, epoch: 1,
    maximumTextureBytes: 12 * tileBytes, tileSize: 256, mipmaps: false, retireHandle() {}})
  const add = (level, column) => pool.admitTile({level, row: 0, column,
    handle: {level, column}, pinnedByRoot: !level}).slot
  const root = add(0, 0)
  const resolver = new TileBindingResolver({pool})
  const cut = {draws: [0, 1, 2].map(column => ({
    subtileCapable: true, uvPattern: 0, anchor: [2, 0, column],
    quadrantCells: Array.from({length: 4}, (_, q) => ({level: 3, row: q >> 1, column: column * 2 + (q & 1)}))
  }))}
  try {
    const options = () => ({enableFade: false, projection: {}})
    resolver.resolveCut(cut, options())
    const [unchanged, clipped, updated] = cut.draws
    const previous = cut.draws.map(draw => draw.subtiles)
    resolver.cuts.get(cut).subs.get(1).culled = true
    const detail = add(2, 2)
    resolver.resolveCut(cut, options())
    assert.equal(unchanged.subtiles, previous[0], 'Unrelated tile triggered a full rebind during reprojection')
    assert.notEqual(clipped.subtiles, previous[1])
    assert.equal(clipped.subtiles[0].texture, root.handle)
    assert.equal(updated.subtiles[0].texture, detail.handle)
    const state = resolver.cuts.get(cut).subs.get(1)
    state.culled = true
    clipped.bounds = [20, 20, 20, 30, 30, 30]
    const before = state.generation
    const hidden = () => ({enableFade:false, projection:{intersectsBounds: b => b !== clipped.bounds}})
    resolver.resolveCut(cut, hidden())
    const returning = add(2, 1)
    resolver.resolveCut(cut, hidden())
    assert.equal(state.generation, before, 'Offscreen clipped patch was subdivided after camera movement')
    resolver.resolveCut(cut, options())
    assert.equal(clipped.subtiles[0].texture, returning.handle, 'Reveal must resolve new detail even without a new pool delta')
    const first = unchanged.subtiles
    add(3, 0)
    resolver.resolveCut(cut, options())
    assert.notEqual(unchanged.subtiles, first, 'A newly resident descendant must affect its patch')
    const actual = cut.draws.map(draw => draw.subtiles.map(s => [s.texture, ...s.rect]))
    resolver.resolveCut(cut, {...options(), force: true})
    assert.deepEqual(cut.draws.map(draw => draw.subtiles.map(s => [s.texture, ...s.rect])), actual)
    // Only the center and left cells may require work on leaving a
    // settled view. The left cell has finer residents than its target.
    const st = resolver.cuts.get(cut)
    resolver.resolveCut(cut, {...options(), settledCoherent:true, allowDowngrade:true,
      targetByCell: cell => cell.column === 0 ? root : null})
    assert.equal(unchanged.subtiles[0].texture, root.handle)
    st.subs.get(1).culled = true
    const measured = {settledCoherent:true,allowDowngrade:true,settledTargets:new Map(),
      settledAncestors:new Set(),targetByCell:cell => cell.column === 0 ? root : null}
    resolver.resolveCut(cut, {...options(),...measured})
    const locked = cut.draws.map((_,i) => st.subs.get(i).generation)
    add(3, 6)
    resolver.resolveCut(cut, {...options(),...measured})
    assert.deepEqual(cut.draws.map((_,i) => st.subs.get(i).generation - locked[i]), [0,0,0])
    assert.equal(unchanged.subtiles[0].texture, root.handle)
    st.subs.get(1).culled = true
    // An unrelated prewarm response can arrive just before the first gesture.
    // It cannot justify revisiting the complete, already optimal right tile.
    add(3, 7)
    const beforeUnlock = cut.draws.map((_,i) => st.subs.get(i).generation)
    resolver.resolveCut(cut, options())
    assert.deepEqual(cut.draws.map((_,i) => st.subs.get(i).generation - beforeUnlock[i]), [1,1,0])
    assert.deepEqual(cut.draws.map(draw => draw.subtiles.map(s => [s.texture, ...s.rect])), actual)
    resolver.resolveCut(cut, {...options(), force:true})
    assert.deepEqual(cut.draws.map(draw => draw.subtiles.map(s => [s.texture, ...s.rect])), actual)

    // The same transition with a child under the right tile must upgrade it.
    resolver.resolveCut(cut, {...options(), settledCoherent:true, allowDowngrade:true})
    const fine = add(3, 4)
    resolver.resolveCut(cut, options())
    assert(updated.subtiles.some(s => s.texture === fine.handle))
    const current = updated.subtiles.map(s => [s.texture,...s.rect])
    resolver.resolveCut(cut, {...options(), force:true})
    assert.deepEqual(updated.subtiles.map(s => [s.texture,...s.rect]), current)
  } finally { resolver.destroy(); pool.destroy() }
}
verifyReprojectedDelta()

// Same settled target, different visible footprint and resident ancestors.
// Plot order, projection and ingress transport must not decide who wins.
{
  const pool = new ImageryResidencyPool({sourceToken: source, maximumTextureBytes: 32 * tileBytes})
  const put = (level, column) => pool.admitTile({level, column, row: 0, handle: {}})
  put(0, 0)
  put(7, 0)
  put(6, 1)
  const leaf = (column, pixels, centerWeight = .5) =>
    ({cell: {level: 8, column, row: 0}, rootError: 256, pixels, centerWeight})
  const demands = [leaf(0, 100), leaf(4, 75), leaf(16, 1), leaf(32, 1), leaf(48, 1), leaf(64, 1)]
  const plan = rows => planProgressiveWaves(computeSettledTarget(rows), pool)
  const first = plan(demands)
  assert.equal(first.wave1[0].column, 4, 'Two levels of gain beat one with slightly more pixels')
  assert.equal(first.wave1[0].centerWeight, .5)
  assert.deepEqual(first.requests.slice(0, 5).map(t => t.wave), [0, 1, 1, 1, 0])
  assert(first.requests.every((r, i) => !i || first.requests[i - 1].priority > r.priority))
  assert.deepEqual(plan(demands.slice().reverse()).requests, first.requests)
  put(7, 2)
  assert.equal(plan(demands).wave1[0].column, 0, 'Re-evaluate gain after a parent arrives')
  assert.equal(plan([leaf(0, 100, .2), leaf(4, 75)]).wave1[0].column, 4)
  const shared = computeSettledTarget([leaf(4, 20), leaf(4, 30)])
  assert.equal(shared.targetTiles[0].pixels, 50)
  const measured = computeSettledTarget([leaf(44, 800), leaf(45, 550),
    {cell:{level:4, row:0, column:8}, rootError:16, pixels:3}], {measured:true})
  assert.equal(measured.coherence.maximumLevel, 8)
  const bridge = planProgressiveWaves(measured, pool)
  assert.equal(bridge.wave0[0].key, '7/0/22', 'Sharpen both foreground leaves with one parent')
  assert.equal(bridge.wave0.filter(t => t.level === 7).length, 1)
  assert(bridge.wave0.some(t => t.level === 2), 'Keep a broad horizon bridge')
  assert.deepEqual(new Set(bridge.wave1.map(t => t.key)), measured.targetKeys)
  const shoulder = computeSettledTarget([leaf(44, 800), leaf(45, 550),
    ...[30,31,34].map(column => ({cell:{level:7,row:0,column},rootError:128,pixels:300})),
    {cell:{level:4, row:0, column:8}, rootError:16, pixels:3}], {measured:true})
  const edges = planProgressiveWaves(shoulder, pool)
  assert(edges.wave0.some(t => t.key === '6/0/15'), 'Both visible edge cells can use their immediate parent')
  assert(!edges.desiredKeys.has('6/0/17'), 'A single visible child should finish in one GET')
  assert.equal(edges.wave1[0].key, '7/0/34', 'An isolated leaf owns the complete measured improvement')
  assert.deepEqual(new Set(edges.wave1.map(t => t.key)), shoulder.targetKeys)
  assert.equal(planProgressiveWaves(measured, pool, {gapOffsetLevels:2}).wave0[0].level, 6)
  put(4, 1)
  const deficit = computeSettledTarget([leaf(16, 160), leaf(96, 30)], {measured:true})
  assert.equal(planProgressiveWaves(deficit, pool).wave0[0].column, 24,
    'The bridge from L0 to L6 removes more visible error than the larger L4 region')
  assert.equal(planProgressiveWaves(deficit, pool, {gapThresholdLevels:99}).wave1[0].column, 96,
    'When there is no bridge the final request owns the entire measured gain')
  const high = planProgressiveWaves(computeSettledTarget([48,64,80,96].map(x => leaf(x, 8)), {measured:true}), pool)
  assert.deepEqual(high.requests.map(t => t.wave), [0,1,0,1,0,1,0,1],
    'Large measured deficits can use half the starts while the detail stream keeps moving')
  // The first terrain cut after a pivot already has parents under each
  // band. A broad middle-distance patch can otherwise delay every fine
  // leaf. Keep a distant bridge and the very same set of final requests.
  put(6, 6)
  put(5, 2)
  const layer = (level, column, pixels) => ({cell:{level,row:0,column},rootError:2**level,centerWeight:.5,pixels})
  const footprint = [leaf(0, 200), layer(7, 12, 300), layer(6, 4, 500), layer(4, 6, 1)]
  const estimate = planProgressiveWaves(computeSettledTarget(footprint), pool)
  const exact = planProgressiveWaves(computeSettledTarget(footprint, {measured:true}), pool)
  assert.deepEqual(estimate.wave1.map(t => t.level), [6, 7, 8, 4])
  assert.deepEqual(exact.wave1.map(t => t.level), [8, 7, 6, 4])
  assert.deepEqual(exact.desiredKeys, estimate.desiredKeys)
  assert.equal(exact.requests[0].level, 2)
  const broad = [...footprint.slice(0, 2), layer(6, 4, 850), footprint[3]]
  assert.equal(planProgressiveWaves(computeSettledTarget(broad, {measured:true}), pool).wave1[0].level, 6,
    'A large visible gain can outweigh the nearest band')
  const local = pixels => planProgressiveWaves(computeSettledTarget([
    leaf(0, 100), leaf(6, pixels), layer(4, 6, 1)
  ], {measured:true}), pool)
  assert.equal(local(55).wave1[0].column, 0, 'Finish a large parent-covered block before a modest two-level gain')
  assert.equal(local(75).wave1[0].column, 6, 'A larger two-level gain must still win')
  const paired = planProgressiveWaves(computeSettledTarget([
    leaf(0, 170), leaf(48, 200), leaf(49, 150), layer(4, 6, 1)
  ], {measured:true}), pool)
  assert(paired.wave0.some(t => t.key === '7/0/24'))
  assert.deepEqual(paired.wave1.filter(t => t.level === 8).map(t => t.column), [48, 0, 49],
    'Rank equally covered leaves by visible gain even when the shared parent is arriving')
  const pitched = planProgressiveWaves(computeSettledTarget([
    ...Array.from({length:8}, (_, x) => leaf(x, 100)),
    ...[4,8,12].map(x => layer(4, x, 1))
  ], {measured:true}), pool)
  assert.deepEqual(pitched.requests.slice(0, 9).map(t => t.wave), [0,1,1,1,1,1,1,1,0],
    'A distant band starts immediately and keeps a share of the next window')
  assert.equal(pitched.requests.length, pitched.wave0.length + pitched.wave1.length)
  {
    const {checkpointRequests} = require('../../sdk/js/imagery/imagery_planner')
    const regional = new ImageryResidencyPool({sourceToken:source,maximumTextureBytes:32*tileBytes})
    regional.admitTile({level:0,row:0,column:0,handle:{}})
    const target = computeSettledTarget([leaf(0,200),layer(4,6,1),layer(4,12,1),
      layer(5,8,100),layer(5,9,90)],{measured:true})
    const cold = planProgressiveWaves(target,regional)
    regional.admitTile({level:1,row:0,column:0,handle:{}})
    const warm = planProgressiveWaves(target,regional)
    assert.equal(cold.requests.length-warm.requests.length,1)
    assert(cold.desiredKeys.has('2/0/1') && !warm.desiredKeys.has('2/0/1'))
    assert(warm.wave0.some(t => t.key==='2/0/3'),'Keep the root-only horizon bridge')
    assert(warm.wave0.some(t => t.key==='3/0/2'),'Two children still share their parent')
    assert.deepEqual(new Set(warm.wave1.map(t => t.key)),target.targetKeys)
    assert(checkpointRequests(warm.requests,target,1.25,256).some(t => t.key==='4/0/6'))
    regional.destroy()
  }
  const camera = {range:8000, longitude:102, latitude:26, tilt:0, yaw:0, height:768, width:1024, verticalFov:.6}
  const from = {uniformViews:[{camera}]}, tilt = {...camera, tilt:-.4}
  assert.deepEqual(gestureRequests(high, from, tilt, null, 8), high.wave0.slice(0, 2))
  assert.deepEqual(gestureRequests(high, from, tilt, null, 1), high.wave0.slice(0, 1))
  const partial = {...from, finestResident:t => ({effectiveLevel:t === high.wave0[0] ? t.level - 2 : 0})}
  assert.deepEqual(gestureRequests(high, partial, tilt, {turning:true}, 8), [high.wave0[1]],
    'Keep covering the root-only horizon while a moving predictor serves the near band')
  partial.finestResident = t => ({effectiveLevel:t.level - 3})
  assert.deepEqual(gestureRequests(high, partial, tilt, {turning:true}, 8), high.wave0.slice(0, 2))
  partial.finestResident = () => null
  assert.deepEqual(gestureRequests(high, partial, tilt, {turning:true}, 1), high.wave0.slice(0, 1))
  const zoom = {...camera, range:4000}
  assert.deepEqual(gestureRequests(high, from, zoom, null, 8, 6378000), [])
  assert.deepEqual(gestureRequests(high, from, {...zoom, range:7500}, null, 8, 6378000), [])
  for (const change of [{longitude:102.1},{range:8000},{range:7500,longitude:102.001},{tilt:-.4},{width:980}])
    assert.deepEqual(gestureRequests(high, from, {...zoom,...change}, null, 8, 6378000),
      high.requests.slice(0, 2), 'Do not suppress newly exposed edges')
  for (const change of [{yaw:.3},{longitude:101},{range:7000},{height:760},{tilt:0}])
    assert.deepEqual(gestureRequests(high, from, {...tilt,...change}, null, 8), high.requests.slice(0, 2))
  const band = [44, 45, 46].map(column => leaf(column, 1).cell)
  const predicted = withForegroundParents(band, pool, new Set(['7/0/23']))
  assert.equal(predicted[0].key, '7/0/22')
  assert.deepEqual(predicted.slice(1), band)
  assert.deepEqual(withForegroundParents(band, pool, new Set()), predicted, 'Skip a bridge for an isolated child')
  const wide = Array.from({length:24}, (_, i) => leaf(44 + i, 1).cell)
  const spread = withForegroundParents(wide, pool, new Set())
  assert.deepEqual(spread.slice(0, 4).map(t => t.level), [7, 7, 7, 8])
  assert.deepEqual(spread.slice(4, 12).map(t => t.level), [7, 7, 7, 7, 7, 7, 7, 8])
  assert.deepEqual(spread.filter(t => t.level === 8), wide, 'Keep center-out order within the near band')
  const tagged = wide.map((r,i) => ({...r, weight:i === 4 ? 5 : 1}))
  assert.equal(withForegroundParents(tagged, pool, new Set())[0].key, '7/0/24',
    'Rank a shared parent by the combined coverage of all visible children')
  put(7, 22)
  assert.deepEqual(withForegroundParents(band, pool, new Set(['7/0/23'])), band)
  put(6, 12)
  assert.equal(withForegroundParents([leaf(48, 5).cell, leaf(49, 5).cell], pool, new Set())[0].key, '7/0/24',
    'One shared parent improves both leaves waiting two levels below target')
  pool.destroy()
}

// Sparse visibility counts come from the depth-tested readback. A large
// projected quadrant may have just one visible pixel after occlusion.
{
  const cells = Array.from({length: 4}, (_, q) => ({level: 8, row: q >> 1, column: q & 1}))
  const draws = [{visible: true, slot: 0, worldOrigin: [0, 0, 0], quadrantCells: cells}]
  const scene = {adapter: {source: {maximum_level: 17}}, targetPixelError: 1.25, pipeline: {geometryMetric() {}}}
  const proj = {snapshot: {projectionView: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]}, camera: {range: 1}}
  const fb = {subGrid: 4, errors: [1, 1, 1, 0], pixels: [1,0,2,3, 0,0,4,5, 8,7,0,0, 6,5,0,0]}
  const scan = TerrainScene.prototype._demands.call(scene, {spec: {draws}}, proj, fb)
  let result
  do {result = scan.next()} while (!result.done)
  assert.deepEqual(result.value.demands.map(x => x.pixels), [1, 14, 26])
  assert.equal(draws[0].imageryMask, 7)
  const subIndex = new Int16Array(648).fill(-1), errors = new Float32Array(4 * subIndex.length)
  subIndex[640] = 0
  draws[0].slot = 640
  errors.set(fb.errors, 640 * 4)
  function areas(data) {
    const steps = TerrainScene.prototype._demands.call(scene, {spec:{draws}}, proj, data)
    do {result = steps.next()} while (!result.done)
    return result.value.demands.map(x => x.pixels)
  }
  assert.deepEqual(areas({...fb, errors, subIndex}), [1,14,26])
  assert.deepEqual(areas({subGrid:2, errors, subIndex, pixels:[1,14,26,0]}), [1,14,26])
  assert.deepEqual(areas({errors}), [0,0,0])
  subIndex[640] = -1
  assert.deepEqual(areas({...fb, errors, subIndex}), [0,0,0])
}

// During a switch, requests for the incoming source cannot share the
// descriptor cache of the still displayed source. Mini uses no cache.
{
  const tile = {level: 0, row: 0, column: 0}
  const incoming = {id: 'new-source'}
  const scene = {images: source, adapter: {source: {tile_size: 256}, requestTile: t => t},
    resolveTile: () => '/new/0/0/0', _idsc: new Map([['0/0/0', {old: true}]])}
  const request = src => TerrainScene.prototype._texFor.call(scene, tile, '0/0/0', src).imageRequest
  assert.equal(request(incoming).source, incoming)
  assert.equal(scene._idsc.get('0/0/0').old, true)
  delete scene._idsc
  assert.equal(request(source).source, source)
}

// 1. Progressive Wave-0 gap fill + Wave-1 streaming into ImageryResidencyPool
// updates draw bindings in-place without whole-cut restaging or L3 collapse.
{
  const retired = []
  const pool = new ImageryResidencyPool({
    sourceToken: source, imageryVersion: 1, epoch: 1,
    maximumTextureBytes: 64 * tileBytes, tileSize: 256, mipmaps: false,
    retireHandle: h => retired.push(h)
  })
  const rootSlot = pool.admitTile({level: 0, row: 0, column: 0, handle: {id: 'root-0'}, pinnedByRoot: true}).slot
  // Startup L3 residue + sharp foreground L15 tile already resident.
  pool.admitTile({level: 3, row: 0, column: 0, handle: {id: 'startup-l3'}})
  const fgSlot = pool.admitTile({level: 15, row: 0, column: 0, handle: {id: 'fg-l15'}}).slot

  const demands = [
    {cell: {level: 15, row: 0, column: 0}, rootError: 1.0 * 2 ** 15, centerWeight: 1},
    {cell: {level: 12, row: 0, column: 1}, rootError: 1.0 * 2 ** 12, centerWeight: 0.6}
  ]
  const settled = computeSettledTarget(demands, {
    maximumLevel: 17, targetPixelError: 1.25, maximumTiles: 64,
    maximumTextureBytes: 64 * tileBytes, tileBytes,
    rootTiles: [{level: 0, row: 0, column: 0}]
  })
  const waves = planProgressiveWaves(settled, pool, {rootTiles: [{level: 0, row: 0, column: 0}]})
  const {doms, anc, lookup} = indexSettledTarget(settled, pool, 17)
  assert.equal(doms, settled.tiles)
  assert.equal(anc.size, 15, 'The L12 and L15 paths share their L11 ancestor and its parents')
  assert.equal(lookup(demands[0].cell), doms.get('15/0/0'))
  assert.equal(lookup({level:16, row:1, column:17}), doms.get('12/0/1'))
  assert.equal(lookup({level:16, row:0, column:32000}), rootSlot)
  assert(waves.wave0.length >= 1, 'Deep gap must enqueue a Wave-0 coarse ancestor')
  assert(waves.wave1.length >= 1, 'Missing target tile must enqueue in Wave-1')
  assert(!waves.allTargetTilesResident)

  const cut = {
    draws: [
      {quadrantCells: Array(4).fill({level: 15, row: 0, column: 0}), bindings: [null, null, null, null]},
      {quadrantCells: Array(4).fill({level: 12, row: 0, column: 1}), bindings: [null, null, null, null]}
    ]
  }
  const resolver = new TileBindingResolver({pool, fadeDurationMs: 150})
  resolver.registerCut(cut)
  resolver.resolveCut(cut, {nowMs: 90, maxLevel: 3, enableFade: false})
  assert.equal(cut.draws[0].bindings[0].texture.id, 'startup-l3')
  // Lifting the preview cap must expose resident detail even if no tile arrived.
  resolver.resolveCut(cut, {nowMs: 100, frameSerial: 1, enableFade: false})
  assert.equal(cut.draws[0].bindings[0].texture, fgSlot.handle, 'Foreground L15 must stay sharp (never collapse to L3)')
  const pins = new Map()
  for (const slot of resolver.getBoundSlots(cut))
    pins.set(slot.textureKey, {handle:slot.handle, available:true, poolOwned:true})
  const mirrored = new Set(pins.keys())
  assert(resolver.matchesBindings(cut, mirrored, pins))
  pins.get(fgSlot.textureKey).handle = {id:'stale'}
  assert(!resolver.matchesBindings(cut, mirrored, pins))
  pins.get(fgSlot.textureKey).handle = fgSlot.handle

  // Admit Wave-0 ancestor and verify progressive improvement without downgrading L15.
  for (const req of waves.wave0) {
    pool.admitTile({level: req.level, row: req.row, column: req.column, handle: {id: 'w0-' + req.key}})
  }
  const step1 = resolver.resolveCut(cut, {nowMs: 140, frameSerial: 2, enableFade: true})
  assert(step1.reboundQuadrants > 0, 'Wave-0 arrival must progressively advance horizon draw bindings')
  assert(!resolver.matchesBindings(cut, mirrored, pins), 'New or fading slots need fresh pins')
  assert.equal(cut.draws[0].bindings[0].texture, fgSlot.handle, 'Wave-0 arrival must never downgrade foreground L15')
  assert(cut.draws[1].bindings[0].texture !== rootSlot.handle)

  // Admit remaining Wave-1 target tiles and lock coherent cut at rest.
  for (const req of waves.wave1) {
    pool.admitTile({level: req.level, row: req.row, column: req.column, handle: {id: 'w1-' + req.key}})
  }
  resolver.resolveCut(cut, {
    nowMs: 300, frameSerial: 3, targetByCell: settled.assignments,
    settledCoherent: true, allowDowngrade: true, enableFade: false, force: true
  })
  const audit = auditCoherence(cut.draws)
  assert(audit.coherent && audit.overlaps === 0, 'Settled cut must be geographically coherent')

  resolver.destroy()
  pool.destroy()
  assert.equal(pool.gpuTextureBytes, 0)
  assert(retired.length >= 4, 'destroy() must retire every pool handle')
}

// 2. Under tight texture capacity, per-tile LRU eviction frees old-view tiles
// cleanly without needing a whole-cut double-texture handoff or root bridge.
{
  const pool = new ImageryResidencyPool({
    sourceToken: source, imageryVersion: 1, epoch: 1,
    maximumTextureBytes: 5 * tileBytes, tileSize: 256, mipmaps: false
  })
  pool.admitTile({level: 0, row: 0, column: 0, handle: {id: 'r0'}, pinnedByRoot: true})
  pool.advanceFrame(1)
  for (let i = 0; i < 4; ++i) {
    const res = pool.admitTile({level: 2, row: 0, column: i, handle: {id: 'old-' + i}})
    assert(res.admitted)
    pool.markUsed(res.slot, 1)
  }
  assert.equal(pool.gpuTextureBytes, 5 * tileBytes)
  // Next view advances frame serial and admits 4 new tiles one-by-one via LRU eviction.
  pool.advanceFrame(2)
  const newKeys = new Set(['2/1/0', '2/1/1', '2/1/2', '2/1/3'])
  pool.markDesired(newKeys, 2)
  for (let i = 0; i < 4; ++i) {
    const res = pool.admitTile({level: 2, row: 1, column: i, handle: {id: 'new-' + i}, desiredVersion: 2})
    assert(res.admitted, 'Per-tile admission must succeed via LRU eviction')
    assert(pool.gpuTextureBytes <= 5 * tileBytes)
  }
  assert.equal(pool.evictions, 4)
  for (let i = 0; i < 4; ++i) assert(pool.hasResident(2, 1, i))
  assert(pool.hasResident(0, 0, 0), 'Pinned L0 root must survive LRU eviction')
  pool.destroy()
  assert.equal(pool.gpuTextureBytes, 0)
}

// A speculative ancestor touched more recently than the reverse-orbit
// footprint must not displace that footprint. Neither is permanently pinned.
{
  const pool = new ImageryResidencyPool({sourceToken: source, imageryVersion: 1, epoch: 1,
    maximumTextureBytes: 3 * tileBytes, tileSize: 256, mipmaps: false})
  const add = level => pool.admitTile({level, row: 0, column: 0, handle: {level}}).slot
  add(0)
  const previous = add(15)
  pool.markDesired([previous.key])
  pool.markSettled([previous.key])
  const preview = add(11)
  pool.markUsed(preview, pool.advanceFrame())
  // Neither tile is explicitly requested by the next selection yet.
  pool.markDesired([])
  pool.advanceFrame()
  assert.deepEqual(pool.evictForBytes(tileBytes), [preview])
  assert.deepEqual(pool.evictForBytes(tileBytes), [])
  pool.markUsed(previous, pool.currentFrameSerial)
  assert.deepEqual(pool.evictForBytes(tileBytes, {allowPreviousView: true}), [])
  assert.deepEqual(pool.evictForBytes(tileBytes, {allowCurrentFrame: true}), [previous])
  assert.equal(pool.residentCount, 1)
  const away = add(12), back = add(13)
  pool.markSettled([away.key, back.key])
  pool.advanceFrame()
  const excludeKeys = new Set([back.key])
  assert.equal(pool.needsPreviousView(excludeKeys, tileBytes), false, 'A shared view fits beside the pinned root')
  assert.equal(pool.needsPreviousView(new Set([back.key, 'new']), tileBytes), true, 'An additional target must borrow space')
  assert.deepEqual(pool.evictForBytes(2 * tileBytes, {allowPreviousView: true, excludeKeys}), [away])
  assert.equal(pool.getResident(13, 0, 0, false), back)
  pool.destroy()
}

// Hold the terrain checkpoint while the current cut already has all imagery.
// Also simulate pointer-up during a yielding demand scan: the obsolete
// unmeasured target must never enter the request queue.
async function checkpoint(releaseDuringScan, pressure = false, releaseDuringTransfer = false, handoffs = 0) {
  const stale = pressure && handoffs > 0
  const root = {level: 0, row: 0, column: 0}
  const cell = {level: 12, row: 0, column: 0}
  const pool = new ImageryResidencyPool({sourceToken: source, imageryVersion: 1, epoch: 1,
    maximumTextureBytes: (pressure ? 4 : 8) * tileBytes, tileSize: 256, mipmaps: false})
  pool.admitTile({...root, handle: {id: 'root'}, pinnedByRoot: true})
  pool.admitTile({...root, level: 2, handle: {id: 'preview'}})
  const sharp = pool.admitTile({...cell, handle: {id: 'sharp'}}).slot
  let prior
  if (pressure) {
    prior = pool.admitTile({...cell, column: 1, handle: {id: 'reverse'}}).slot
    const keys = new Set([sharp.key, prior.key])
    pool.markDesired(keys)
    pool.markSettled(keys)
    pool.advanceFrame()
  }
  const resolver = new TileBindingResolver({pool})
  const draws = [{visible: true, quadrantCells: Array(4).fill(cell)}]
  const cut = {draws}
  const spec = {draws, dynamicBindings: true, images: source, viewVersion: 7, revision: 3, previewTarget: () => ({...root,level:2}),
    groundCapture: {retain() {return this}, release() {}}}
  const plan = {spec}
  resolver.resolveCut(cut, {maxLevel: 2, enableFade: false})
  assert.equal(draws[0].bindings[0].texture.id, 'preview')
  let measurements = 0, waits = 0, releases = 0, started = 0, cancelled = 0
  const scene = {
    images: source, preferVisible: true, interactionActive: releaseDuringScan && !pressure, previewVersion: 7,
    imageTransport: {}, manifest: {}, _nw: new Set(), _prb: 0,
    navigation: {version: 7, phase: 'refining', view: {threshold: .001}},
    selectionProjection: {}, targetPixelError: 1.25, maximumTiles: 8, mipmaps: false,
    adapter: {source: {tile_size: 256, maximum_level: 17}, rootTiles: () => [root]},
    pipeline: {displayedCut: plan, gpuBytes: 0, gpuTextureBytes: 0, gpuFeedbackBytes: 0,
      poolTextureCapacity: () => ({availableBytes: 0}), maximumConcurrentRequests: 2,
      maximumSurfaceGpuBytes: 8 * tileBytes, renderHAL: {measureImagery() {
        ++measurements
        return {release() {++releases}}
      }}},
    tasks: {nowMs: () => 100, runBackground: iterator => ({promise:Promise.resolve(iterator.next().value), cancel() {}})},
    tileResolver: resolver, _pf: 0, _pFor: () => pool, _wrap: () => cut,
    _sync() {}, _subO() {}, _wFr() {}, scheduleFrame() {},
    *_demands(p, projection, feedback) {
      if (!releaseDuringTransfer) this.interactionActive = false
      if (started < handoffs) return {demands: [{cell: {...cell, column:2}, rootError:2 ** 12}]}
      if (pressure && !stale && this.navigation.phase === 'refining') {
        assert(feedback, 'Exercise a measured but nonfinal cut')
        return {demands: [0, 2, 3].map(column => ({cell: {...cell, column}, rootError: 2 ** 12}))}
      }
      const requested = feedback || !releaseDuringScan ? cell : {...cell, column: 1}
      return {demands: [{cell: requested, rootError: 2 ** 12}]}
    },
    async _admit(pool, tile, priority, work, options) {
      if (handoffs) {
        // A new terrain checkpoint can replace an estimate in every wave.
        // None of these handoffs is a failed request for the final view.
        const revision = spec.revision + ++started
        this.pipeline.displayedCut = {spec:{...spec, revision}}
        this._id = {rev:revision, ver:7, aErr:stale ? .001 : .01}
        if (stale) {
          assert(options.noEvict && measurements === 1, 'The old cut should already have feedback')
          let cancel
          const promise = new Promise((resolve, reject) => {
            cancel = () => { ++cancelled; reject(Object.assign(Error('replaced'), {name:'AbortError'})) }
          })
          queueMicrotask(() => TerrainScene.prototype._wakeNav.call(this))
          return work.wait({promise, cancel})
        }
        return {admitted:false, reason:'aborted'}
      }
      if (releaseDuringTransfer) {
        assert(this.interactionActive, 'The measured target is already resident')
        if (!started++) queueMicrotask(() => {
          this.interactionActive = false
          TerrainScene.prototype._wakeNav.call(this)
        })
        let cancel
        const promise = new Promise((resolve, reject) => {
          cancel = () => { ++cancelled; reject(Object.assign(Error('preview'), {name:'AbortError'})) }
        })
        return work.wait({promise, cancel})
      }
      assert(pressure && options.noEvict, 'Unexpected eviction for a temporary demand')
      return {admitted:false, reason:'capacity'}
    },
    _waitNav() {
      ++waits
      assert.equal(waits, 1)
      if (pressure) {
        assert.equal(pool.getResident(12, 0, 1, false), prior, 'A provisional plan borrowed the reverse view')
        assert.equal(pool.settledVersion, prior.lastSettled)
        this.navigation.phase = 'settled'
        return
      }
      assert.equal(pool.settledVersion, undefined, 'A provisional checkpoint displaced the settled view')
      assert.equal(this.pipeline.displayedCut.spec.previewTarget, undefined)
      assert.equal(draws[0].bindings[0].texture, sharp.handle)
      this.navigation.phase = 'settled'
    }
  }
  try {
    const work = new TerrainWork()
    const stream = TerrainScene.prototype._stream.call(scene, 3, 7, releaseDuringScan ? .001 : .01, work)
    if (stale) {
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(cancelled, 1, 'A measured provisional GET blocked the final cut')
    }
    if (releaseDuringTransfer) {
      await new Promise(resolve => setImmediate(resolve))
      assert(started > 0 && started <= scene.pipeline.maximumConcurrentRequests)
      assert.equal(cancelled, started, 'A stale transfer held up measurement after pointer-up')
      assert.equal(measurements, 1)
    }
    await stream
    assert.equal(work.handles.size, 0)
    assert.equal(waits, 1)
    assert.equal(measurements, stale ? 2 : Number(releaseDuringScan))
    assert.equal(releases, measurements)
    if (handoffs) assert.equal(started, handoffs, 'Lost the last terrain checkpoint')
    assert(scene.pipeline.displayedCut.spec.coherentTarget)
    assert.equal(pool.settledVersion, pool.desiredVersion)
  } finally {
    resolver.destroy()
    pool.destroy()
  }
}

// A distant jump first visits several coarse cuts. Keep transfers going
// without filling every socket with estimates that the next cut replaces.
async function coarseJump() {
  const pool = new ImageryResidencyPool({sourceToken:source, imageryVersion:1, epoch:1,
    maximumTextureBytes:64*tileBytes, tileSize:256, mipmaps:false})
  const root = {level:0, row:0, column:0}, work = new TerrainWork(), starts = []
  pool.admitTile({...root, pinnedByRoot:true, handle:{}})
  pool.markSettled(new Set(['0/0/0']))
  const capture = {retain() {return this}, release() {}}
  const spec = {revision:1, dynamicBindings:true, images:source, viewVersion:2, draws:[{visible:true}], groundCapture:capture}
  const scene = {
    _nw:new Set(), _prb:0, previewVersion:2, images:source, preferVisible:true, targetPixelError:1.25,
    selectionProjection:{}, view:{tilt:0}, manifest:{radius:6378137}, _pFor:() => pool,
    navigation:{version:2, phase:'refining', view:{threshold:.001}},
    adapter:{global:true, source:{tile_size:256, maximum_level:17}, rootTiles:() => [root]},
    pipeline:{displayedCut:{spec}, gpuBytes:0, gpuTextureBytes:0, gpuFeedbackBytes:0,
      maximumSurfaceGpuBytes:pool.maximumTextureBytes, poolTextureCapacity:() => ({availableBytes:63*tileBytes}),
      imageryConcurrentRequests:8, renderHAL:{measureImagery:assert.fail}},
    tasks:{runBackground:iterator => ({promise:Promise.resolve(iterator.next().value), cancel(){}})},
    *_demands() { return {demands:Array.from({length:24}, (_,column) => ({cell:{level:11,row:0,column},rootError:2048}))} },
    _admit(p, t, priority, pass) {
      let finish
      const promise = new Promise(resolve => {finish = () => resolve({admitted:false,reason:'aborted'})})
      starts.push(finish)
      return pass.wait({promise, cancel:finish})
    }
  }
  const job = TerrainScene.prototype._stream.call(scene, 1, 2, .01, work)
  try {
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(starts.length, 2)
    starts[1]()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(starts.length, 3, 'One slow response cannot block the coarse preview')
  } finally {
    work.cancel()
    await assert.rejects(job, {name:'AbortError'})
    assert.equal(work.handles.size, 0)
    pool.destroy()
  }
}

// One Mercator selection publishes a rough cut, another estimate and
// a small measured footprint. Only a superseded key can be cancelled.
async function providerHandoff(outcome) {
  const starts = [], admitted = [], seen = new Set()
  let work, job
  const root = {level:0,row:0,column:0}, owner = {entries:new Map(), transport:{}, requiresImageHeaders:true}
  const pool = new ImageryResidencyPool({sourceToken:source,maximumTextureBytes:32*tileBytes})
  pool.admitTile({...root,handle:{},pinnedByRoot:true})
  const cut = revision => ({spec:{images:source, dynamicBindings:true, revision, viewVersion:2, achievedError:revision===3 ? .001 : .01,
    draws:[{visible:true,mercator:true}], groundCapture:{retain() {return this}, release() {}}}})
  const turn = () => new Promise(resolve => setImmediate(resolve))
  const pipeline = {
    displayedCut:cut(1), imageryConcurrentRequests:8, gpuBytes:0, gpuTextureBytes:0, gpuFeedbackBytes:0,
    maximumSurfaceGpuBytes:32*tileBytes, poolTextureCapacity:() => ({availableBytes:31*tileBytes}),
    surfaceMetrics:{}, renderHAL:{async measureImagery() {
      // A provider can answer during the new cut's depth readback.
      if (outcome === 410) { starts[0].finish(410); await turn() }
      return {release(){}}
    }}, sources:new Map([[source,owner]]),
    requestImageInput({key}) {
      const h = {key, setPriority() {h.adopted = true}}
      h.promise = new Promise((resolve,reject) => {
        h.finish = status => {
          h.done = true
          if (status === 200) seen.add(key)
          if (status instanceof Error) reject(status)
          else resolve({status,release() {}})
        }
        h.cancel = () => {h.cancelled = true; reject(Object.assign(Error('stale'),{name:'AbortError'}))}
      })
      starts.push(h)
      return h
    }
  }
  const scene = {
    pipeline, _nw:new Set(), _mt:new Set(), _prb:0, previewVersion:2, images:source, preferVisible:true,
    interactionActive:false, targetPixelError:1.25, maximumTiles:32, selectionProjection:{}, view:{}, manifest:{},
    navigation:{version:2, phase:'refining', view:{threshold:.001}}, _pFor:() => pool,
    adapter:{global:true, mercator:true, source:{tile_size:256,maximum_level:17},rootTiles:() => [root]},
    tasks:{nowMs:() => 100,runBackground:iterator => ({promise:Promise.resolve(iterator.next().value),cancel(){}})},
    _texFor:r => ({imageRequest:r}), scheduleFrame() {}, _wFr() {}, _subO() {}, _sync() {}, _wrap:p => p.spec,
    tileResolver:{resolveCut(spec, {settledTargets}) {
      spec.draws[0].subtiles = [...settledTargets.keys()].map(textureKey => ({target:true,textureKey}))
    }},
    *_demands(plan) {
      const columns = plan.spec.revision === 1 ? [0,1,2,3] : [0,2,3]
      return {demands:columns.map(column => ({cell:{level:2,column,row:0},rootError:4}))}
    },
    async _admit(p,t) {
      assert(seen.has(t.key), 'No duplicate GET through the decode path')
      admitted.push(t.key)
      return p.admitTile({...t,handle:{}})
    }
  }
  if (outcome === 503) {
    Object.setPrototypeOf(scene,TerrainScene.prototype)
    Object.assign(scene,{imageryJobs:new Set(),submitted:1,onState:status => {scene.status = status}})
    Object.assign(scene.navigation,{metrics:{},latest:{},preparedVersion:2,invalidate:assert.fail})
    Object.assign(pipeline,{queue:[],imageQueue:[]})
    scene.refineImagery(1,2,.01)
    work = scene.imageryWork
    job = [...scene.imageryJobs][0]
  } else {
    work = new TerrainWork()
    job = TerrainScene.prototype._stream.call(scene,1,2,.01,work)
  }
  job.catch(() => {})
  const timeout = setTimeout(() => assert.fail('Mercator handoff stalled on '+outcome),2000)
  const replace = async (rev,aErr) => {
    pipeline.displayedCut = cut(rev)
    scene._id = {rev,aErr,ver:2}
    TerrainScene.prototype._wakeNav.call(scene)
    await turn()
  }
  try {
    await turn()
    assert.deepEqual(starts.map(h => h.key),['2/0/0','2/0/1'])
    await replace(2,.01)
    assert(starts[0].adopted && !starts[0].cancelled && starts[1].cancelled)
    assert.equal(starts.length,3,'Keep the two-GET coarse window')
    scene.navigation.phase = 'settled'
    await replace(3,.001)
    if (outcome === 410) await turn()
    assert.deepEqual(starts.slice(0,4).map(h => h.key),['2/0/0','2/0/1','2/0/2','2/0/3'])
    assert(starts[2].adopted)
    if (outcome === 'cancel') {
      work.cancel()
      TerrainScene.prototype._wakeNav.call(scene)
      await assert.rejects(job,{name:'AbortError'})
      assert(starts.every(h => h.cancelled))
    } else if (outcome === 'rejected' || [401,403,429].includes(outcome)) {
      starts[0].finish(outcome === 'rejected' ? Error('exhausted') : outcome)
      await assert.rejects(job,outcome === 'rejected' ? /exhausted/ : {status:outcome,retryable:outcome===429})
      assert.deepEqual(admitted,[])
      assert.equal(starts.length,4)
    } else if (outcome === 503) {
      const {LightweightViewerRuntime} = require('../../sdk/js/runtime/lightweight_viewer')
      const {TerraViewer} = require('../../sdk/js/api/viewer_api')
      const runtime = Object.assign(Object.create(LightweightViewerRuntime.prototype), {
        scene,profile:{name:'desktop'},debugOptions:{},manifest:{texture:{}},budget:{devicePixelRatio:1,lodThreshold:.001},
        frameClock:{pendingState:() => ({})},getView() {},getTerrainState() {}
      })
      const viewer = Object.assign(Object.create(TerraViewer.prototype),{mode:'globe',runtime})
      starts[0].finish(503)
      starts[2].finish(200)
      starts[3].finish(200)
      await turn()
      assert.equal(starts[4].key,'1/0/0')
      starts[4].finish(200)
      await job
      assert.equal(scene._mt.size,0)
      assert.equal(scene.status.error.status,503)
      const failed = viewer.getSceneState()
      assert(failed.coverage.available && !failed.ready && !failed.imagery.targetMet)
      assert.deepEqual(failed.limitationReasons,['image-failure'])
      assert.equal(failed.imagery.errorPixels,2)
      scene._mt.add('9/2/5')
      viewer.retryFailed()
      await turn()
      assert.equal(starts.length,6)
      assert.equal(starts[5].key,'2/0/0','Only the failed child needs a new GET')
      starts[5].finish(200)
      await Promise.all(scene.imageryJobs)
      assert(scene._mt.has('9/2/5'))
      assert.equal(scene.imageryFailure,null)
      assert(viewer.getSceneState().ready)
    } else {
      if (outcome !== 410) starts[0].finish(outcome)
      await turn()
      if (outcome !== 200) {
        assert(scene._mt.has('2/0/0'))
        assert.equal(starts.at(-1).key,'1/0/0')
        assert.equal(starts.length,5,'A negative result survives handoff without another transfer')
      }
      for (const h of starts) if (!h.done && !h.cancelled) h.finish(200)
      await job
      assert(pipeline.displayedCut.spec.coherentTarget)
      assert.equal(pipeline.displayedCut.spec.imageryMissing,outcome !== 200)
      assert.deepEqual(admitted.sort(),[outcome === 200 ? '2/0/0' : '1/0/0','2/0/2','2/0/3'])
    }
  } finally {
    work.cancel()
    TerrainScene.prototype._wakeNav.call(scene)
    await job.catch(() => {})
    await turn()
    clearTimeout(timeout)
    assert.equal(work.handles.size,0)
    pool.destroy()
  }
}

// A displayed cut can be replaced while waiting for the depth fence.
// Only its feedback becomes obsolete. The next cut still needs all 12
// leaves. Reopening the transport here discards most of a zoom download.
async function readbackHandoff(change, clock) {
  const work = new TerrainWork(), requests = [], received = [], measured = []
  const zoom = change === 'zoom'
  const wide = ['checkpoint', 'tail', 'uniform', 'final'].includes(change)
  const pool = new ImageryResidencyPool({sourceToken:source, imageryVersion:1, epoch:1,
    maximumTextureBytes:(wide ? 96 : 64)*tileBytes, tileSize:256, mipmaps:false})
  const root = {level:0, row:0, column:0}
  pool.admitTile({...root, pinnedByRoot:true, handle:{}})
  for (let column = 0; column < 3; ++column) pool.admitTile({level:2, row:0, column, handle:{}})
  const demands = Array.from({length:wide ? 32 : 12}, (_,column) =>
    ({cell:{level:wide ? 6 : 4,row:0,column},rootError:wide ? 64 : 16}))
  if (wide) {
    for (let column = 0; column < 12; ++column) pool.admitTile({level:4, row:0, column, handle:{}})
    for (let i = 0; i < 8; ++i)
      pool.admitTile({level:2, row:1+(i>>2), column:i&3, handle:{}})
    pool.markSettled(pool.slots.keys())
    // All three near bands and the bridges are eligible. In the distant
    // band two leaves occupy a large area but only one meets the target.
    if (change !== 'uniform') for (let i = 0; i < 17; ++i)
      demands.push({cell:{level:3,row:2+(i>>3),column:i&7},rootError:i===1 ? 16 : 8,pixels:i<2 ? 2048 : 8})
  }
  let captures = 0, feedback = 0
  const cut = revision => ({spec:{dynamicBindings:true, revision, viewVersion:2, images:source, achievedError:.001,
    draws:[{visible:true}], groundCapture:{revision, retain() {++captures; return this}, release() {--captures}}}})
  const hal = {epoch:1, async measureImagery(s, capture) {
    measured.push(capture.revision)
    if (capture.revision === 2) {
      await Promise.resolve()
      if (change !== 'none') s.pipeline.displayedCut = cut(3)
      if (change === 'published') s._id = {ver:2, rev:3, aErr:.001}
      if (change === 'camera') s.navigation.version++
      if (change === 'context') hal.epoch++
      if (change === 'cancel') work.cancel()
      throw Object.assign(Error('stale readback'), {name:'AbortError'})
    }
    ++feedback
    return {release() {--feedback}}
  }}
  const scene = {
    _nw:new Set(), _prb:0, previewVersion:2, images:source, preferVisible:true, targetPixelError:1.25,
    maximumTiles:64, mipmaps:false, selectionProjection:{}, view:{tilt:0}, manifest:{radius:6378137}, _pFor:() => pool,
    navigation:{version:2, phase:'refining', view:{threshold:.001}}, interactionActive:false,
    adapter:{global:true, source:{tile_size:256, maximum_level:17}, rootTiles:() => [root]},
    pipeline:{displayedCut:cut(1), surfaceMetrics:{}, gpuBytes:0, gpuTextureBytes:0, gpuFeedbackBytes:0,
      maximumSurfaceGpuBytes:pool.maximumTextureBytes, poolTextureCapacity:() => ({availableBytes:60*tileBytes}),
      imageryConcurrentRequests:8, renderHAL:hal, sources:new Map([[source, {entries:new Map(),transport:{canBatch:() => true}}]]),
      requestImageBatch(src, specs, emit) {
        const h = {emit, specs, cancelled:false}
        h.promise = new Promise((resolve, reject) => {
          h.finish = () => resolve({release(){}})
          h.cancel = () => {h.cancelled = true; reject(Error('cancelled'))}
        })
        requests.push(h)
        return h
      }},
    tasks:{nowMs:() => 100, runBackground:iterator => ({promise:Promise.resolve(iterator.next().value), cancel(){}})},
    scheduleFrame() {},
    _texFor:t => ({imageRequest:t}),
    *_demands() { return {demands} },
    async _admit(p, tile) {
      received.push(tile.key)
      return wide || zoom ? p.admitTile({...tile,handle:{}}) : {admitted:true, alreadyResident:true}
    }
  }
  if (zoom) {
    // Three holes in a coarse zoom cut. Two remain useful as coverage
    // when the next terrain revision exposes the fine grid.
    demands.length = 3
    pool.markSettled(pool.slots.keys())
    scene.pipeline.sources.get(source).transport = {}
    scene.pipeline.requestImageInput = ({key}) => {
      const h = {key, cancelled:false, setPriority() {}}
      h.promise = new Promise((resolve, reject) => {
        h.finish = () => resolve({status:200, release(){}})
        h.cancel = () => {h.cancelled = true; reject(Error('cancelled'))}
      })
      requests.push(h)
      return h
    }
    const stream = new ImageryStreamQueue(scene.pipeline, source, new TerrainWork())
    const tiles = [0, 8].map(column => ({level:6, row:0, column, key:'6/0/'+column}))
    stream.prefetch(tiles, t => t, assert.fail)
    scene._zoom = {level:6, stream}
  }
  if (change === 'final') scene.navigation.phase = 'settled'
  if (clock) {
    scene.tasks.platform = clock
    scene.tasks.nowMs = clock.nowMs
    scene.scheduleFrame = clock.scheduleFrame
  }
  const job = TerrainScene.prototype._stream.call(scene, 1, 2, .001, work)
  const rejected = assert.rejects(job, {name:'AbortError'})
  try {
    await new Promise(resolve => setImmediate(resolve))
    if (zoom) {
      const byKey = k => requests.find(h => h.key === k)
      assert.equal(requests.length, 5)
      assert.equal(received.length, 0, 'Do not admit an input before its response')
      const retained = ['6/0/0','4/0/0','4/0/1']
      demands.length = 0
      for (let column = 0; column < 8; ++column)
        demands.push({cell:{level:6,row:0,column},rootError:64})
      scene.pipeline.displayedCut = cut(3)
      scene._id = {ver:2,rev:3,aErr:.001}
      TerrainScene.prototype._wakeNav.call(scene)
      await new Promise(resolve => setImmediate(resolve))
      assert.deepEqual(measured, [1,3])
      assert(byKey('6/0/8').cancelled && byKey('4/0/2').cancelled)
      const live = requests.filter(h => !h.cancelled)
      assert.equal(live.length, 8)
      for (const key of retained) {
        assert(!byKey(key).cancelled, 'Retain the active GET for '+key)
        byKey(key).finish()
      }
      await new Promise(resolve => setImmediate(resolve))
      assert.deepEqual(received.sort(), [...retained].sort())
      assert.equal(new Set(requests.map(h => h.key)).size, requests.length, 'No aborted tile restarted')
      return
    }
    assert.equal(requests.length, 1)
    if (wide) {
      const first = requests[0]
      if (clock) return await clock.replay(first, received)
      if (change === 'uniform' || change === 'final') {
        assert.equal(first.specs.length, demands.length)
        return
      }
      assert.equal(first.specs.length, 33)
      assert.deepEqual(first.specs.filter(t => t.level < 6).map(t => t.key), ['3/2/0'])
      const tail = change === 'tail' ? 8 : 0
      first.specs.slice(tail).forEach((_, i) => first.emit(i+tail, 200))
      if (!tail) first.finish()
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(requests.length, 2, 'A slow terrain checkpoint must continue to stream imagery')
      assert.deepEqual(measured, [1])
      assert.equal(received.length, 33-tail)
      assert.equal(requests[1].specs.length, 16)
      assert.equal(new Set(requests.flatMap(h => h.specs.map(t => t.key))).size, 49,
        'Refill skips received and pending tiles without losing any of the original target')
      if (tail) {
        assert(!first.cancelled)
        for (let i = 0; i < tail; ++i) first.emit(i, 200)
        await new Promise(resolve => setImmediate(resolve))
        assert.equal(received.length, 33)
        assert.equal(new Set(received).size, 33, 'Route every late tile to the current consumer exactly once')
      }
      assert.equal(scene.settledImagery.settled.residentAtPlan, 0, 'Refill is not an initial cache hit')
      return
    }
    assert.equal(requests[0].specs.length, 12)
    scene.pipeline.displayedCut = cut(2)
    scene._id = {ver:2, rev:2, aErr:.001}
    TerrainScene.prototype._wakeNav.call(scene)
    await new Promise(resolve => setImmediate(resolve))
    if (change === 'published' || change === 'displayed') {
      assert.deepEqual(measured, [1,2,3])
      assert.equal(requests.length, 1)
      assert(!requests[0].cancelled)
      requests[0].emit(0, 200)
      await new Promise(resolve => setImmediate(resolve))
      assert.deepEqual(received, [requests[0].specs[0].key])
    } else {
      assert.deepEqual(measured, [1,2])
      assert(requests[0].cancelled)
    }
  } finally {
    work.cancel()
    TerrainScene.prototype._wakeNav.call(scene)
    await rejected
    pool.destroy()
    assert.deepEqual([work.handles.size, captures, feedback], [0,0,0])
  }
}

async function keepDisplayedSource() {
  let released = false, timeout
  const clock = {setTimer(fn, delay) {assert.equal(delay,150); timeout = fn; return 1},
    clearTimer(id) {assert.equal(id,1); timeout = null}}
  const profile = (id, maximum_level) => ({id, kind:'global-geodetic', minimum_level:0, maximum_level,
    matrix_level_offset:0, tile_size:256, level_zero_columns:2, level_zero_rows:1, bounds:[[-180,-90],[180,90]]})
  const scene = new TerrainScene({manifest:{datasetId:'world',radius:6378137,patchDimension:8},
    imagery:profile('detail',17), recordUrl:assert.fail, tileUrl:assert.fail, maximumTileBytes:65536,
    tasks:{nowMs:() => 0, runBackground:assert.fail, destroy(){}, platform:clock}, transport:{fetch:assert.fail},
    core:{memoryBudget:() => ({maximumBytes:1,released}), onCaptureRelease:() => () => {},
      exchange:assert.fail, exchangeQuote:assert.fail, recordWorkspaceBytes:assert.fail,
      destroy(){released = true}, stats:() => ({closed:released})}})
  try {
    const previous = scene._cimg = scene.images
    const plan = {resolved:[], pinnedByName:new Map(),
      spec:{draws:[], resources:[], images:previous, dynamicBindings:true}}
    const settled = scene.settledImagery = {plan, images:previous, locked:true, lookup:() => null}
    const adapter = scene.adapter, resolver = scene.tileResolver, original = resolver.resolveCut
    let limit, target
    resolver.resolveCut = function(cut, options) {
      limit = options.maxLevel; target = options.targetByCell
      return original.call(this, cut, options)
    }
    scene.setImagerySource(profile('overview',7), assert.fail)
    scene._resB(plan, {time:0})
    assert.equal(limit, 17, 'Pending overview must not cap the detailed source')
    assert.equal(target, settled.lookup)
    assert.equal(resolver.adapter, adapter)
    const pending = scene._sp, token = scene.images
    const tiles = [0,1,2,3,4,5].map(row => ({row,level:7,column:3,pixels:10,handle:{},url:'old'}))
    tiles.push({level:8,row:9,column:7,pixels:50}, {level:0,row:0,column:0,pixels:100})
    const hints = planSourceCoverage(tiles, adapter, scene.adapter)
    assert.deepEqual(hints.map(h => h.key), ['7/4/3','7/0/3','7/1/3','7/2/3'])
    assert.equal(hints[0].weight,60)
    assert(hints.every(h => !h.handle && !h.url))
    assert.deepEqual(planSourceCoverage(tiles, {...adapter,levelOffset:0}, scene.adapter), [])
    assert.deepEqual(planSourceCoverage(tiles, adapter, {...scene.adapter,global:false}), [])
    const view = {range:12000,longitude:117,latitude:36,tilt:-.5}
    scene.view = plan.spec.camera = view
    scene.preferVisible = true
    plan.spec.previewTarget = () => ({level:13,row:0,column:0})
    scene.imageryProjection = {camera:{...view, tilt:-1.25}}
    scene._resB(plan, {time:1})
    assert.equal(target, undefined, 'Changing pitch must unlock the previous measured bindings')
    assert.equal(limit, 17, 'Allow resident near detail while the replacement geometry is pending')
    scene.imageryProjection = {camera:view}
    scene._resB(plan, {time:2})
    assert.equal(target, settled.lookup, 'The original pose must still use its settled terrain target')
    // A replacement may already be staged with the range estimate when
    // feedback from the displayed cut corrects it for the same projection.
    const {previewLevel} = require('../../sdk/js/imagery/imagery_planner')
    const staged = {resolved:[], pinnedByName:new Map(), spec:{...plan.spec, draws:[]}}
    const measured = previewLevel(scene.imageryPool,view,12)
    scene._resB(staged, {time:3})
    assert.equal(target, measured)
    assert.equal(target({level:15,row:0,column:0}).level,12)
    assert.equal(pending.measuredPreview,undefined)
    scene.imageryProjection = null
    delete plan.spec.previewTarget
    settled.settled = {targetTiles:tiles}
    const requests = []
    const saved = scene._admit
    scene._admit = (pool, tile, priority, work, options) => {
      assert.equal(pool, pending)
      requests.push([tile.level, !!options.noEvict])
      return Promise.resolve({})
    }
    await scene._roots(pending,scene.adapter,new TerrainWork())
    assert.deepEqual(requests, [[0,false],[0,false],[7,true],[7,true],[7,true],[7,true]])
    scene.view = {...view, longitude:115}
    await scene._roots(pending,scene.adapter,new TerrainWork())
    assert.deepEqual(requests.slice(6), [[0,false],[0,false]], 'A changed pose invalidates old coverage')
    scene.view = view
    for (const release of ['timeout','change','cancel','receipt']) {
      let finish
      const slow = new Promise(resolve => { finish = resolve })
      scene._admit = (p, tl) => tl.level ? slow : Promise.resolve()
      const work = new TerrainWork()
      let handed = false
      const ready = scene._roots(pending,scene.adapter,work).then(() => {handed = true})
      await new Promise(r => setImmediate(r))
      assert(!handed && timeout)
      if (release === 'change') scene._wakeNav()
      else if (release === 'timeout') timeout()
      else if (release === 'cancel') work.cancel()
      else finish()
      if (release === 'cancel') await assert.rejects(ready,{name:'AbortError'})
      else await ready
      assert(!timeout && !scene._nw.size, 'No stale handoff timer or navigation listener')
      finish()
      await Promise.all(scene.imageryJobs)
    }
    scene._admit = saved
    scene.view = null
    const p = scene.pipeline
    p.surfaceEpoch = 1
    p.notifySurface('lost')
    p.surfaceEpoch = 2
    p.notifySurface('restored')
    assert.equal(scene._pFor(token), pending)
    assert.equal(pending.epoch, 2)
    assert.equal(scene.settledImagery, null)
    scene._resB({root:true, spec:{images:token,dynamicBindings:true}}, {time:1})
    assert.equal(resolver.pool, pending)
    assert.equal(resolver.adapter.source.maximum_level, 7)
    scene._rps()
    assert(!p.sources.has(previous))
    assert(p.sources.has(token))
    // A successful post-restore cut can be the last one before destroy.
    scene.settledImagery = {plan:staged, images:token, locked:true, lookup:measured}
  } finally { await scene.destroy() }
  assert.equal(scene.destroy(), scene.closing)
  assert.equal(scene.settledImagery, null, 'A closed scene retained its measured plan and tile lookup')
}

async function warmAfterFinalFrame() {
  const pool = new ImageryResidencyPool({sourceToken: source, imageryVersion: 1, epoch: 1,
    maximumTextureBytes: 64 * tileBytes, tileSize: 256, mipmaps: false})
  const adapter = {levelOffset:1, source:{maximum_level:17, level_zero_rows:1, level_zero_columns:2}}
  const view = {latitude:90, longitude:-180}
  const spec = {draws:[{baseRing:true, anchor:[13,0,0]}], imageryCoherence:{maximumLevel:15}}
  const pendingSlot = pool.beginTile({level:13, row:0, column:0})
  const warm = planRegionalWarming(spec, view, adapter, pool, new Set(['10/0/0']))
  assert.equal(warm.length + 1, 20, 'Already requested coverage occupies one of the 20 regional slots')
  assert.equal(new Set(warm.map(t => t.key)).size, warm.length)
  assert(warm.every(t => t.priority === -10 && t.row >= 0 && !['13/0/0','10/0/0'].includes(t.key)))
  assert(warm.some(t => t.key === '13/0/16383'), 'Neighbor wraps across the date line')
  const ready = new Set(warm.map(t => t.key))
  const resident = {hasInFlight:k => k === '13/0/0', hasResident:(z,y,x) => ready.has(z+'/'+y+'/'+x)}
  const afterPivot = () => planRegionalWarming(spec, {...view, yaw:Math.PI, tilt:-1.36}, adapter, resident, new Set(['10/0/0']))
  assert.deepStrictEqual(afterPivot(), [], 'A second pivot must not widen a complete region or start another upload')
  ready.delete(warm[3].key)
  assert.deepStrictEqual(afterPivot().map(t => t.key), [warm[3].key], 'Replenish an evicted tile without reloading the region')
  pool.cancelTile(pendingSlot)
  const pending = []
  const timers = new Map()
  let next = 0
  const platform = {
    setTimer(fn, ms) { assert.equal(ms, 150); timers.set(next, fn); return next++ },
    clearTimer(id) { timers.delete(id) }
  }
  function runWarmTimer() {
    assert.equal(timers.size, 1)
    const [fn] = timers.values()
    timers.clear()
    fn()
  }
  const scene = Object.assign(Object.create(TerrainScene.prototype), {
    tasks: {platform},
    images: source, imageryPool: pool, imageryJobs: new Set(), _mt: new Set(),
    manifest: {radius: 6378000}, navigation: {version: 7}, preferVisible: true,
    view: {longitude: 117, latitude: 36, range: 6000},
    adapter: {global: true, source: {tile_size: 256, maximum_level: 17, level_zero_rows: 1, level_zero_columns: 2}},
    pipeline: {displayedCut: {spec: {id: 1, images: source, draws: [], imageryCoherence: {maximumLevel: 15}}},
      poolTextureCapacity: () => ({availableBytes: 64 * tileBytes})},
    async _stream() {},
    onImageryIdle() {
      assert.equal(this.imageryWork, null)
      this.setRegionalWarmingReady(true)
    },
    _admit(p, tile, priority, work, options) {
      assert.equal(priority, -10)
      assert.equal(options.noEvict, true)
      return new Promise(resolve => pending.push(resolve))
    }
  })
  scene.refineImagery(3, 7, .001)
  await Promise.all([...scene.imageryJobs])
  assert.equal(pending.length, 0, 'No speculation during the last foreground fade')
  assert.equal(timers.size, 1)
  scene.setRegionalWarmingReady(false)
  assert.equal(timers.size, 0, 'A gesture cancels the scheduled speculation, including timer zero')
  scene.setRegionalWarmingReady(true)
  runWarmTimer()
  assert.equal(pending.length, 2)
  const oldJobs = [...scene.imageryJobs]
  scene.setRegionalWarmingReady(false)
  scene.setRegionalWarmingReady(true)
  runWarmTimer()
  await Promise.resolve()
  pending.splice(0, 2).forEach(resolve => resolve())
  await Promise.all(oldJobs)
  assert.equal(scene.regionalWarmingActive, 2, 'Old receipts must not clear the next warm job')
  scene.setRegionalWarmingReady(false)
  pending.forEach(resolve => resolve())
  await Promise.all([...scene.imageryJobs])
  assert.equal(scene.regionalWarmingActive, 0)
  assert.equal(scene.imageryJobs.size, 0)
  pool.destroy()
}

async function cancelledCapacityWait() {
  const pool = new ImageryResidencyPool({sourceToken: source, imageryVersion: 1, epoch: 1,
    maximumTextureBytes: 2 * tileBytes, tileSize: 256, mipmaps: false})
  const work = new TerrainWork(), scene = {
    poolSlots:new Map(), _texFor:() => ({bytes:tileBytes}),
    _cap() {return work.wait({promise:Promise.resolve(true), cancel() {}})}
  }
  const task = TerrainScene.prototype._admit.call(scene, pool, {level:2,row:0,column:0}, 1, work)
  work.cancel()
  await assert.rejects(task, e => e.name === 'AbortError')
  assert.equal(pool.slots.size, 0, 'A cancelled capacity check leaked a loading slot')
  pool.destroy()
}

async function sharedAdmissionCancelled() {
  const pool = new ImageryResidencyPool({sourceToken:source, imageryVersion:1, epoch:1,
    maximumTextureBytes:2 * tileBytes, tileSize:256, mipmaps:false})
  const cell = {level:12, row:2048, column:4096}
  const slot = pool.beginTile({...cell, bytes:tileBytes, state:'loading'})
  const scene = Object.assign(Object.create(TerrainScene.prototype), {
    poolSlots:new Map([[slot,{promise:new Promise(() => {})}]]), _texFor:() => ({bytes:tileBytes})
  })
  const work = new TerrainWork()
  const joined = scene._admit(pool, cell, 1, work)
  work.cancel()
  await assert.rejects(Promise.race([joined, new Promise(resolve => setImmediate(resolve))]), e => e.name === 'AbortError')
  assert.equal(work.handles.size, 0)
  assert(pool.hasInFlight(slot.key), 'The producer is independent of the cancelled waiter')
  pool.destroy()
}

async function avoidGuardCollision() {
  const pool = new ImageryResidencyPool({sourceToken:source, maximumTextureBytes:4 * tileBytes})
  const calls = []
  const scene = Object.assign(Object.create(TerrainScene.prototype), {
    manifest:{radius:6378137}, view:{latitude:0, longitude:0, yaw:0, range:7400},
    adapter:{source:{level_zero_rows:1, level_zero_columns:2}},
    _mt:new Set(), imageryJobs:new Set(), async _admit(p, tile) { calls.push(tile.key) }
  })
  const tiles = planForegroundWarming(scene.view, scene.adapter.source, scene.manifest.radius, 12, pool, scene._mt)
  const wide = {...scene.view, longitude:117.0989722222, latitude:36.20588889, range:6000,
    width:1919, height:936, verticalFov:Math.PI/6}
  const coverage = planForegroundWarming(wide, scene.adapter.source, scene.manifest.radius, 13, pool, scene._mt)
  assert.deepEqual(coverage.map(t => t.key), ['13/2449/13520','13/2449/13521','13/2449/13522'],
    'The wide near edge reaches the third column over Taian')
  assert.equal(planForegroundWarming({...wide,yaw:Math.PI}, scene.adapter.source, scene.manifest.radius,
    13, pool, new Set(coverage.map(t => t.key))).length, 3)
  const work = new TerrainWork()
  scene._warmTiles(pool, tiles, new Set(['12/2048/4096']), work)
  await Promise.all(scene.imageryJobs)
  assert.deepEqual(calls, ['12/2048/4095'], 'Speculative guards must not own a visible bridge')
  work.cancel()
  pool.destroy()
}

async function geometryShortfall() {
  const mib = 1024 * 1024
  for (const retiring of [0, mib / 2, mib]) {
    const pipeline = {maximumSurfaceGpuBytes:216*mib, gpuBytes:224*mib, gpuFeedbackBytes:16*mib}
    const calls = [], pool = {}
    const scene = Object.assign(Object.create(TerrainScene.prototype), {
      pipeline, _pret:new Set(), _prb:0, imageryPool:pool, _prune() {},
      _evict(target, bytes) {
        assert.equal(target, pool)
        calls.push(bytes)
        pipeline.gpuBytes -= bytes
        return [bytes]
      }
    })
    if (retiring) {
      pipeline.retirePoolTexture = () => Promise.resolve().then(() => { pipeline.gpuBytes -= retiring })
      scene._ret({}, retiring)
    }
    assert(await scene._cap(pool, 9*mib, new TerrainWork(), null, true))
    assert.deepEqual(calls, retiring === mib ? [] : [mib - retiring],
      'The incoming cut needs just one more MiB. Retire only the remaining deficit.')
  }
}

async function flightCoverage() {
  let releases = 0, stages = 0, reusable = false, restricted = true
  const cut = {draws:[], retain(){return this}, release(){++releases}}
  const pipeline = {surfaceMetrics:{obsoleteProjectionPlans:0}, gpuEntries:new Map(),
    stageCut(spec){++stages; spec.release();return {promise:Promise.resolve()}}}
  const scene = {flightActive:true, manifest:{radius:1}, pipeline, specs:new Set(),
    frame:{viewVersion:2, reusesProjection(spec, staged){ assert.equal(staged,true);return reusable }},
    _pFor(){return {}}, _roots(){}, cancelImagery(){}, layouts(){}, navigation:{version:2},
    build(){return {viewRestricted:restricted, viewVersion:1, resources:[], draws:[]}},
    tasks:{runBackground(spec){return {promise:Promise.resolve(spec)}}}}
  const publish = () => TerrainScene.prototype.publish.call(scene,cut,false,new TerrainWork(),1,0)
  assert.equal(await publish(), false)
  assert.equal(stages, 0)
  assert.equal(releases, 1)
  scene.flightActive = false
  assert.equal(await publish(), false)
  assert.equal(stages, 0)
  reusable = true
  await publish()
  reusable = restricted = false
  await publish()
  assert.equal(stages, 2)
  assert.equal(releases, 6)
  assert.equal(pipeline.surfaceMetrics.obsoleteProjectionPlans, 2)
}

// No more responses arrive during the long tail. A stationary camera
// must still present tiles received just after the previous frame.
async function delayedImageryFrame() {
  const timers = new Map(), frames = []
  let now = 100, serial = 0
  const advance = ms => {
    now += ms
    for (const [id, timer] of [...timers]) if (timer.at <= now && timers.delete(id)) timer.fn()
  }
  await readbackHandoff('final', {
    nowMs: () => now,
    scheduleFrame() { frames.push(now) },
    setTimer(fn, ms) { timers.set(++serial, {fn, at:now + ms}); return serial },
    clearTimer(id) { timers.delete(id) },
    async replay(batch, received) {
      let next = 0
      const arrive = async count => {
        for (let i = 0; i < count; ++i) batch.emit(next++, 200)
        await new Promise(resolve => setImmediate(resolve))
        assert.equal(received.length, next)
      }
      await arrive(1)
      assert.deepEqual(frames, [100], 'Present the first tile immediately')
      advance(20)
      await arrive(4)
      assert.equal(timers.size, 1, 'Bound the wait even when the remaining tiles stall')
      advance(39)
      assert.deepEqual(frames, [100])
      advance(1)
      assert.deepEqual(frames, [100, 160], 'Present the quiet burst within 60 ms of the last frame')
      advance(10)
      await arrive(11)
      assert.equal(timers.size, 1)
      assert.deepEqual(frames, [100, 160])
      advance(5)
      await arrive(1)
      assert.deepEqual(frames, [100, 160, 175])
      assert.equal(timers.size, 0, 'An early presentation must clear its pending timer')
      advance(10)
      await arrive(4)
      assert.equal(timers.size, 1)
      // The shared fixture cancels the selection while its batch is pending.
    }
  })
  assert.equal(timers.size, 0, 'Cancelling the selection must clear its pending timer')
  advance(1000)
  assert.deepEqual(frames, [100, 160, 175])
}

Promise.all([flightCoverage(), coarseJump(), keepDisplayedSource(), checkpoint(false), checkpoint(true), checkpoint(true, true), checkpoint(true, false, true),
  ...[200,401,403,404,410,429,503,'rejected','cancel'].map(providerHandoff),
  ...['zoom', 'published', 'displayed', 'camera', 'context', 'cancel', 'none', 'checkpoint', 'tail', 'uniform', 'final'].map(change => readbackHandoff(change)),
  delayedImageryFrame(),
  checkpoint(false, false, false, 28), checkpoint(true, true, false, 1),
  cancelledCapacityWait(), sharedAdmissionCancelled(), avoidGuardCollision(), geometryShortfall(), warmAfterFinalFrame()]).then(() =>
  console.log('Progressive imagery, held checkpoints, gesture release, coherent settle and tight-budget LRU passed')
).catch(error => {console.error(error); process.exitCode = 1})
