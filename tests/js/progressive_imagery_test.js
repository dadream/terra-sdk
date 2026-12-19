'use strict'

const assert = require('node:assert/strict')
const {ImageryResidencyPool} = require('../../sdk/js/imagery/imagery_residency_pool')
const {TileBindingResolver} = require('../../sdk/js/imagery/tile_binding_resolver')
const {computeSettledTarget, planProgressiveWaves, auditCoherence} = require('../../sdk/js/imagery/imagery_planner')
const {rgbaBytes} = require('../../sdk/js/imagery/texture_bytes')
const {TerrainScene} = require('../../sdk/js/terrain/terrain_scene')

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
async function checkpoint(releaseDuringScan, pressure = false) {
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
  let measurements = 0, waits = 0, releases = 0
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
    tasks: {nowMs: () => 100, runBackground: iterator => iterator.next().value},
    tileResolver: resolver, _pf: 0, _pFor: () => pool, _wrap: () => cut,
    _sync() {}, _subO() {}, _wFr() {}, scheduleFrame() {},
    *_demands(p, projection, feedback) {
      this.interactionActive = false
      if (pressure && this.navigation.phase === 'refining') {
        assert(feedback, 'Exercise a measured but nonfinal cut')
        return {demands: [0, 2, 3].map(column => ({cell: {...cell, column}, rootError: 2 ** 12}))}
      }
      const requested = feedback || !releaseDuringScan ? cell : {...cell, column: 1}
      return {demands: [{cell: requested, rootError: 2 ** 12}]}
    },
    async _admit(pool, tile, priority, work, options) {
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
      assert.equal(spec.coherentCap, undefined)
      assert.equal(draws[0].bindings[0].texture, sharp.handle)
      this.navigation.phase = 'settled'
    }
  }
  try {
    await TerrainScene.prototype._stream.call(scene, 3, 7, releaseDuringScan ? .001 : .01, {check() {}, wait: x => x})
    assert.equal(waits, 1)
    assert.equal(measurements, Number(releaseDuringScan))
    assert.equal(releases, measurements)
    assert(spec.coherentTarget)
    assert.equal(pool.settledVersion, pool.desiredVersion)
  } finally {
    resolver.destroy()
    pool.destroy()
  }
}

async function warmAfterFinalFrame() {
  const pool = new ImageryResidencyPool({sourceToken: source, imageryVersion: 1, epoch: 1,
    maximumTextureBytes: 64 * tileBytes, tileSize: 256, mipmaps: false})
  const pending = []
  const scene = Object.assign(Object.create(TerrainScene.prototype), {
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
  assert.equal(pending.length, 2)
  const oldJobs = [...scene.imageryJobs]
  scene.setRegionalWarmingReady(false)
  scene.setRegionalWarmingReady(true)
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

Promise.all([checkpoint(false), checkpoint(true), checkpoint(true, true), warmAfterFinalFrame()]).then(() =>
  console.log('Progressive imagery, held checkpoints, gesture release, coherent settle and tight-budget LRU passed')
).catch(error => {console.error(error); process.exitCode = 1})
