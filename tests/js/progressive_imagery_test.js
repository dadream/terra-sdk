'use strict'

const assert = require('node:assert/strict')
const {ImageryResidencyPool} = require('../../sdk/js/imagery/imagery_residency_pool')
const {TileBindingResolver} = require('../../sdk/js/imagery/tile_binding_resolver')
const {computeSettledTarget, indexSettledTarget, planProgressiveWaves, planRegionalWarming, planForegroundWarming, planSourceCoverage, withForegroundParents, gestureRequests, auditCoherence} = require('../../sdk/js/imagery/imagery_planner')
const {rgbaBytes} = require('../../sdk/js/imagery/texture_bytes')
const {TerrainScene} = require('../../sdk/js/terrain/terrain_scene')
const {TerrainWork} = require('../../sdk/js/terrain/terrain_navigation')

const tileBytes = rgbaBytes(256, 256, false)
const source = {id: 'test-source'}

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
    const first = unchanged.subtiles
    add(3, 0)
    resolver.resolveCut(cut, options())
    assert.notEqual(unchanged.subtiles, first, 'A newly resident descendant must affect its patch')
    const actual = cut.draws.map(draw => draw.subtiles.map(s => [s.texture, ...s.rect]))
    resolver.resolveCut(cut, {...options(), force: true})
    assert.deepEqual(cut.draws.map(draw => draw.subtiles.map(s => [s.texture, ...s.rect])), actual)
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
  const camera = {range:8000, longitude:102, latitude:26, tilt:0, yaw:0, height:768, width:1024, verticalFov:.6}
  const from = {uniformViews:[{camera}]}, tilt = {...camera, tilt:-.4}
  assert.deepEqual(gestureRequests(high, from, tilt, null, 8), high.wave0.slice(0, 2))
  assert.deepEqual(gestureRequests(high, from, tilt, null, 1), high.wave0.slice(0, 1))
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
  const spec = {draws, dynamicBindings: true, images: source, viewVersion: 7, revision: 3, coherentCap: 2,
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
      assert.equal(this.pipeline.displayedCut.spec.coherentCap, undefined)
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

// A displayed cut can be replaced while waiting for the depth fence.
// Only its feedback becomes obsolete. The next cut still needs all 12
// leaves. Reopening the transport here discards most of a zoom download.
async function readbackHandoff(change) {
  const work = new TerrainWork(), requests = [], received = [], measured = []
  const pool = new ImageryResidencyPool({sourceToken:source, imageryVersion:1, epoch:1,
    maximumTextureBytes:64*tileBytes, tileSize:256, mipmaps:false})
  const root = {level:0, row:0, column:0}
  pool.admitTile({...root, pinnedByRoot:true, handle:{}})
  for (let column = 0; column < 3; ++column) pool.admitTile({level:2, row:0, column, handle:{}})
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
    pipeline:{displayedCut:cut(1), gpuBytes:0, gpuTextureBytes:0, gpuFeedbackBytes:0,
      maximumSurfaceGpuBytes:pool.maximumTextureBytes, poolTextureCapacity:() => ({availableBytes:60*tileBytes}),
      imageryConcurrentRequests:8, renderHAL:hal, sources:new Map([[source, {entries:new Map(),transport:{canBatch:() => true}}]]),
      requestImageBatch(src, specs, emit) {
        const h = {emit, specs, cancelled:false}
        h.promise = new Promise((_, reject) => {
          h.cancel = () => {h.cancelled = true; reject(Error('cancelled'))}
        })
        requests.push(h)
        return h
      }},
    tasks:{runBackground:iterator => ({promise:Promise.resolve(iterator.next().value), cancel(){}})},
    _texFor:t => ({imageRequest:t}),
    *_demands() { return {demands:Array.from({length:12}, (_,column) => ({cell:{level:4,row:0,column},rootError:16}))} },
    async _admit(p, tile) { received.push(tile.key); return {admitted:true, alreadyResident:true} }
  }
  const job = TerrainScene.prototype._stream.call(scene, 1, 2, .001, work)
  const rejected = assert.rejects(job, {name:'AbortError'})
  try {
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(requests.length, 1)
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
    plan.spec.coherentCap = 13
    scene.imageryProjection = {camera:{...view, tilt:-1.25}}
    scene._resB(plan, {time:1})
    assert.equal(target, undefined, 'Changing pitch must unlock the previous measured bindings')
    assert.equal(limit, 17, 'Allow resident near detail while the replacement geometry is pending')
    scene.imageryProjection = {camera:view}
    scene._resB(plan, {time:2})
    assert.equal(target, settled.lookup, 'The original pose must still use its settled terrain target')
    scene.imageryProjection = null
    delete plan.spec.coherentCap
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
  } finally { await scene.destroy() }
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

Promise.all([coarseJump(), keepDisplayedSource(), checkpoint(false), checkpoint(true), checkpoint(true, true), checkpoint(true, false, true),
  ...['published', 'displayed', 'camera', 'context', 'cancel', 'none'].map(readbackHandoff),
  checkpoint(false, false, false, 28), checkpoint(true, true, false, 1),
  cancelledCapacityWait(), sharedAdmissionCancelled(), avoidGuardCollision(), geometryShortfall(), warmAfterFinalFrame()]).then(() =>
  console.log('Progressive imagery, held checkpoints, gesture release, coherent settle and tight-budget LRU passed')
).catch(error => {console.error(error); process.exitCode = 1})
