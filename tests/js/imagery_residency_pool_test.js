'use strict'

const assert = require('node:assert/strict')
const {imageLimits, maximumImageQuote} = require('../../sdk/js/imagery/image_decode_budget')
const {rgbaBytes} = require('../../sdk/js/imagery/texture_bytes')
const {
  ImageryAdapter,
  tileKey,
  parentCell,
  cellCovers,
  cellRectangle,
  cellFromBinding
} = require('../../sdk/js/imagery/terra_imagery_adapter')
const {ImageryResidencyPool} = require('../../sdk/js/imagery/imagery_residency_pool')
const {TileBindingResolver} = require('../../sdk/js/imagery/tile_binding_resolver')
const {
  ImageryPlanner,
  computeSettledTarget,
  planProgressiveWaves,
  auditCoherence
} = require('../../sdk/js/imagery/imagery_planner')

const TILE_BYTES = rgbaBytes(256, 256, true) // 349,524 B (desktop RGBA8 + mipmaps)

function makeHandle(id) {
  return Object.freeze({id, kind: 'texture'})
}

function makeAdapter() {
  return new ImageryAdapter({
    id: 'tdt-img',
    kind: 'global-geodetic',
    tile_size: 256,
    level_zero_columns: 2,
    level_zero_rows: 1,
    minimum_level: 0,
    maximum_level: 17,
    matrix_level_offset: 1,
    origin: 'top-left',
    bounds: [[-180, -90], [180, 90]]
  })
}

// 1. 8-bit image_decode_budget quote + backwards-compatible 16-bit default
function testDecodeBudget8Bit() {
  const base = {
    maximumBytes: 768 * 1024,
    maximumDimension: 256,
    maximumPixels: 256 * 256,
    expectedWidth: 256,
    expectedHeight: 256
  }
  const q16Default = maximumImageQuote(base)
  const q16Explicit = maximumImageQuote({...base, maximumComponentBits: 16})
  const q8 = maximumImageQuote({...base, maximumComponentBits: 8})
  assert.deepEqual(q16Default, q16Explicit, 'Default maximumComponentBits must remain 16 for backwards compatibility')
  assert.equal(q16Default.residentBytes, 256 * 256 * 8)
  assert.equal(q8.residentBytes, 256 * 256 * 4)
  assert.equal(q8.workBytes, base.maximumBytes + 2 * 256 * 256 * 4)
  assert(q8.workBytes < q16Default.workBytes, '8-bit RGBA8 quote must be strictly smaller than 16-bit RGBA16 quote')
  assert(q8.workBytes <= 1.35 * 1024 * 1024, 'Desktop 256px 8-bit decode workspace quote must be ~1.3 MiB')
  assert.equal(imageLimits({...base, maximumComponentBits: 8}).maximumComponentBits, 8)
  assert.throws(() => imageLimits({...base, maximumComponentBits: 0}), /component bits/)
  assert.throws(() => imageLimits({...base, maximumComponentBits: 32}), /component bits/)
}

// 2. Dyadic cell helpers & deep anchors (depth >= 27)
function testAdapterDyadicHelpers() {
  const adapter = makeAdapter()
  assert.deepEqual(adapter.rootTiles(), [{level: 0, row: 0, column: 0}, {level: 0, row: 0, column: 1}])
  const cell = adapter.quadrantCell([0, 0, 0], 3)
  assert.deepEqual(cell, {level: 2, row: 1, column: 1})
  assert.deepEqual(parentCell(cell, 1), {level: 1, row: 0, column: 0})
  assert.equal(cellCovers({level: 1, row: 0, column: 0}, cell), true)
  assert.equal(cellCovers({level: 1, row: 0, column: 1}, cell), false)
  assert.deepEqual(cellRectangle(cell, {level: 1, row: 0, column: 0}), [0.5, 0.5, 0.5, 0.5])
  assert.deepEqual(cellFromBinding({textureKey: 'imagery/0/1/0/0', rect: [0.5, 0.5, 0.5, 0.5]}), cell)

  // Deep anchor parity (depth = 27)
  const deepCell = adapter.quadrantCell([27, 100, 200], 3)
  assert.deepEqual(deepCell, {level: 29, row: 201, column: 401})
  const parent17 = parentCell(deepCell, 17)
  assert.equal(cellCovers(parent17, deepCell), true)
}

// 3. O(1) residentByLevel index, occupiedLevels, finestResident, state machine & epoch guard
function testResidencyIndexAndFinestResident() {
  let clock = 100
  const pool = new ImageryResidencyPool({
    sourceToken: {id: 'src-a'},
    imageryVersion: 2,
    epoch: 1,
    maximumTextureBytes: 10 * TILE_BYTES,
    tileSize: 256,
    mipmaps: true,
    nowMs: () => clock
  })

  // State machine transitions
  const queued = pool.beginTile({level: 10, row: 320, column: 1864, priority: 42})
  assert.equal(queued.state, 'queued')
  assert.equal(pool.hasInFlight('10/320/1864'), true)
  pool.setTileState(queued, 'loading')
  pool.setTileState(queued, 'decoding')
  pool.setTileState(queued, 'uploading')
  assert.equal(queued.state, 'uploading')

  // Stale epoch admission must be rejected
  const stale = pool.admitTile({level: 10, row: 320, column: 1864, handle: makeHandle('stale'), epoch: 0})
  assert.equal(stale.admitted, false)
  assert.equal(stale.reason, 'stale_epoch')

  // Admit L0 root, L5 ancestor, L10 target, L15 leaf
  const r0 = pool.admitTile({level: 0, row: 0, column: 1, handle: makeHandle('h0')})
  const r5 = pool.admitTile({level: 5, row: 10, column: 58, handle: makeHandle('h5')})
  const r10 = pool.admitTile({level: 10, row: 320, column: 1864, handle: makeHandle('h10')})
  const r15 = pool.admitTile({level: 15, row: 10240, column: 59648, handle: makeHandle('h15')})
  assert(r0.admitted && r5.admitted && r10.admitted && r15.admitted)
  assert.equal(r10.slot, queued, 'Admitting an in-flight tile reuses its slot')
  assert.equal(r10.slot.textureKey, 'imagery/2/10/320/1864')
  assert.deepEqual(pool.occupiedLevels, [15, 10, 5, 0])
  assert.equal(pool.gpuTextureBytes, 4 * TILE_BYTES)
  assert.equal(r0.slot.pinnedByRoot, true)
  assert.equal(r15.slot.pinnedByRoot, false)

  // finestResident walks dyadic ancestors cleanly
  const leaf = {level: 16, row: 20481, column: 119297}
  assert.equal(pool.finestResident(leaf).key, '15/10240/59648')
  assert.equal(pool.finestResident(leaf, 12).key, '10/320/1864')
  assert.equal(pool.finestResident(leaf, 8).key, '5/10/58')
  assert.equal(pool.finestResident(leaf, 4).key, '0/0/1')
  assert.strictEqual(pool.finestResident(leaf, 0), pool.getResident(0, 0, 1, false))
  assert.equal(pool.finestResident({level: 16, row: 0, column: 0}), null)

  // Optional /children atlas support (effectiveLevel = level + 1)
  const atlas = pool.admitTile({level: 10, row: 320, column: 1864, atlas: true, handle: makeHandle('h10c'), bytes: TILE_BYTES})
  assert(atlas.admitted)
  assert.equal(pool.finestResident(leaf, 11).key, '10/320/1864/children')
  assert.equal(pool.finestResident(leaf, 10).key, '10/320/1864')
  pool.retireTile(atlas.slot)
  assert.deepEqual(pool.occupiedAtlasLevels, [])

  // Cancel in-flight tile
  let cancelledKey = null
  pool.onCancelSlot = s => { cancelledKey = s.key }
  pool.beginTile({level: 12, row: 1, column: 2})
  assert.equal(pool.cancelTile('12/1/2'), true)
  assert.equal(cancelledKey, '12/1/2')
  assert.equal(pool.getSlot('12/1/2'), null)

  pool.destroy()
}

// 4. Per-tile admission & LRU eviction ordering (undesired -> oldest frame -> highest level)
//    + protection for pinnedByRoot, fadePinCount > 0, and currentFrameSerial
function testLruEvictionOrderAndProtection() {
  const retired = []
  const pool = new ImageryResidencyPool({
    sourceToken: {id: 'lru'},
    maximumTextureBytes: 5 * TILE_BYTES,
    tileSize: 256,
    mipmaps: true,
    retireHandle: (handle, slot) => retired.push({handle, key: slot.key})
  })

  pool.advanceFrame(1)
  pool.admitTile({level: 0, row: 0, column: 0, handle: makeHandle('root')}) // pinnedByRoot
  const desiredOld = pool.admitTile({level: 10, row: 0, column: 0, handle: makeHandle('des-old')}).slot
  const undesLowOld = pool.admitTile({level: 6, row: 0, column: 1, handle: makeHandle('undes-l6')}).slot
  const undesHighOld = pool.admitTile({level: 14, row: 0, column: 2, handle: makeHandle('undes-l14')}).slot
  const undesFade = pool.admitTile({level: 15, row: 0, column: 3, handle: makeHandle('undes-fade')}).slot

  pool.markUsed(desiredOld, 1)
  pool.markUsed(undesLowOld, 1)
  pool.markUsed(undesHighOld, 1)
  pool.markUsed(undesFade, 1)
  pool.pinFade(undesFade) // protected by active 150ms fade!

  // Mark only desiredOld as desired in generation 2
  pool.markDesired([desiredOld.key], 2)

  // Still on frame 1 -> nothing is < currentFrameSerial, so admission must fail cleanly!
  const blockedSameFrame = pool.admitTile({level: 8, row: 1, column: 1, handle: makeHandle('same-frame')})
  assert.equal(blockedSameFrame.admitted, false)
  assert.equal(blockedSameFrame.reason, 'capacity')
  assert.equal(retired.length, 0)

  // Advance to frame 2 -> evict order must be:
  // 1) undesHighOld (undesired, frame 1, level 14 > level 6) — NOT undesFade (fadePinned) & NOT root
  // 2) undesLowOld (undesired, frame 1, level 6)
  // 3) desiredOld (desired, frame 1, level 10)
  pool.advanceFrame(2)
  const add1 = pool.admitTile({level: 8, row: 1, column: 1, handle: makeHandle('n1')})
  assert.equal(add1.admitted, true)
  assert.deepEqual(add1.evicted.map(s => s.key), ['14/0/2'])
  assert.equal(pool.gpuTextureBytes, 5 * TILE_BYTES)

  const add2 = pool.admitTile({level: 8, row: 1, column: 2, handle: makeHandle('n2')})
  assert.equal(add2.admitted, true)
  assert.deepEqual(add2.evicted.map(s => s.key), ['6/0/1'])

  const add3 = pool.admitTile({level: 8, row: 1, column: 3, handle: makeHandle('n3')})
  assert.equal(add3.admitted, true)
  assert.deepEqual(add3.evicted.map(s => s.key), ['10/0/0'])

  // Remaining slots: root (pinned), undesFade (fadePin=1), n1/n2/n3 (used on frame 2).
  // Nothing evictable now!
  const blocked = pool.admitTile({level: 8, row: 1, column: 4, handle: makeHandle('n4')})
  assert.equal(blocked.admitted, false)
  assert.equal(blocked.reason, 'capacity')

  // Unpin fade -> now undesFade (frame 1) becomes evictable!
  pool.unpinFade(undesFade)
  const add4 = pool.admitTile({level: 8, row: 1, column: 4, handle: makeHandle('n4')})
  assert.equal(add4.admitted, true)
  assert.deepEqual(add4.evicted.map(s => s.key), ['15/0/3'])
  assert.equal(pool.hasResident(0, 0, 0), true, 'Root tile must never be evicted by LRU')
  assert(pool.peakGpuTextureBytes <= 5 * TILE_BYTES)

  pool.destroy()
}

// 5. Strict Pre-Retirement Unbind Invariant + TileBindingResolver synchronous eviction rebind
function testPreRetirementUnbindInvariant() {
  const events = []
  let cut
  const hRoot = makeHandle('root-0')
  const hDetail = makeHandle('detail-10')

  const pool = new ImageryResidencyPool({
    sourceToken: {id: 'unbind-test'},
    imageryVersion: 1,
    maximumTextureBytes: 2 * TILE_BYTES,
    tileSize: 256,
    mipmaps: true,
    retireHandle(handle, slot) {
      events.push({
        kind: 'retireHandle',
        key: slot.key,
        state: slot.state,
        boundHandleAtRetire: cut.draws[0].bindings[0].texture,
        boundKeyAtRetire: cut.draws[0].bindings[0].textureKey
      })
    }
  })

  const resolver = new TileBindingResolver({pool, fadeDurationMs: 150, nowMs: () => 0})
  cut = {
    draws: [{
      visible: true,
      quadrantCells: [
        {level: 10, row: 0, column: 0},
        {level: 10, row: 0, column: 1},
        {level: 10, row: 1, column: 0},
        {level: 10, row: 1, column: 1}
      ]
    }]
  }

  pool.advanceFrame(1)
  pool.admitTile({level: 0, row: 0, column: 0, handle: hRoot})
  pool.admitTile({level: 10, row: 0, column: 0, handle: hDetail})
  resolver.resolveCut(cut, {nowMs: 0, frameSerial: 1})
  assert.equal(cut.draws[0].bindings[0].texture, hDetail)

  // Observe delta BEFORE retireHandle fires
  pool.onDelta(delta => {
    if (delta.evicted.length && delta.reason === 'eviction') {
      const finest = pool.finestResident({level: 10, row: 0, column: 0})
      events.push({
        kind: 'onDelta',
        evictedKeys: delta.evicted.map(s => s.key),
        finestNow: finest ? finest.key : null,
        retireCalledSoFar: events.filter(e => e.kind === 'retireHandle').length,
        residencyVersion: pool.residencyVersion
      })
    }
  })

  // Advance frame so detail-10 is evictable; admit another tile to force eviction of detail-10
  pool.advanceFrame(2)
  const admitted = pool.admitTile({level: 10, row: 5, column: 5, handle: makeHandle('other-10')})
  assert.equal(admitted.admitted, true)

  const deltaEvt = events.find(e => e.kind === 'onDelta')
  const retireEvt = events.find(e => e.kind === 'retireHandle')
  assert(deltaEvt && retireEvt, 'Both onDelta and retireHandle must fire')
  assert.equal(deltaEvt.retireCalledSoFar, 0, 'onDelta MUST fire BEFORE retireHandle')
  assert.equal(deltaEvt.finestNow, '0/0/0', 'Evicted slot must already be removed from residentByLevel during onDelta')
  assert.equal(retireEvt.key, '10/0/0')
  assert.equal(retireEvt.state, 'retiring')
  assert.equal(retireEvt.boundHandleAtRetire, hRoot,
    'Draw MUST already be rebound to resident ancestor BEFORE retireHandle receives the evicted handle!')
  assert.equal(retireEvt.boundKeyAtRetire, 'imagery/1/0/0/0')

  resolver.destroy()
  pool.destroy()
}

// 6. Smooth 150ms Cross-Fade, FadePin Protection, Chained Fade, and Zero Idle Cost
function testCrossFadeAndZeroIdleCost() {
  let now = 1000
  const pool = new ImageryResidencyPool({
    sourceToken: {id: 'fade-src'},
    imageryVersion: 3,
    maximumTextureBytes: 4 * TILE_BYTES,
    tileSize: 256,
    mipmaps: true,
    nowMs: () => now
  })
  const resolver = new TileBindingResolver({pool, fadeDurationMs: 150, nowMs: () => now})
  const cut = {
    draws: [{
      visible: true,
      quadrantCells: [
        {level: 15, row: 0, column: 0},
        {level: 15, row: 0, column: 1},
        {level: 15, row: 1, column: 0},
        {level: 15, row: 1, column: 1}
      ]
    }]
  }

  pool.advanceFrame(1)
  const s0 = pool.admitTile({level: 0, row: 0, column: 0, handle: makeHandle('f-root')}).slot
  const s10 = pool.admitTile({level: 10, row: 0, column: 0, handle: makeHandle('f-10')}).slot
  const res1 = resolver.resolveCut(cut, {nowMs: now, frameSerial: 1, enableFade: false})
  assert.equal(res1.skipped, false)
  assert.equal(cut.draws[0].bindings[0].textureKey, 'imagery/3/10/0/0')
  assert.equal(cut.draws[0].previous, null)
  assert.equal(cut.draws[0].mix, 1)

  // Switching on fades after the first presentation must reuse this cut.
  const idle = resolver.resolveCut(cut, {nowMs: now + 16, frameSerial: 2})
  assert.equal(idle.skipped, true)
  assert.equal(idle.changed, false)
  assert.equal(s10.lastUsedFrame, 2, 'Idle fast-path still refreshes lastUsedFrame for bound slots')

  // Upgrade to L15 -> starts 150ms fade from L10 -> L15, pinning L10!
  now = 1100
  pool.advanceFrame(3)
  const s15 = pool.admitTile({level: 15, row: 0, column: 0, handle: makeHandle('f-15')}).slot
  const resUp = resolver.resolveCut(cut, {nowMs: now, frameSerial: 3})
  assert.equal(resUp.reboundQuadrants, 1)
  assert.equal(resUp.activeFades, 1)
  assert.equal(cut.draws[0].bindings[0].texture, s15.handle)
  assert.equal(cut.draws[0].previous[0].texture, s10.handle)
  assert.equal(cut.draws[0].previous[1].texture, s10.handle)
  assert.equal(cut.draws[0].mix, 0)
  assert.equal(s10.fadePinCount, 1, 'Old slot must be fade-pinned during 150ms cross-fade')

  // Mid-fade at t = 75ms -> mix = 0.5, and L10 MUST survive capacity pressure!
  now = 1175
  pool.advanceFrame(4)
  const mid = resolver.resolveCut(cut, {nowMs: now, frameSerial: 4})
  assert.equal(mid.activeFades, 1)
  assert.equal(cut.draws[0].mix, 0.5)
  assert.equal(pool.evictForBytes(TILE_BYTES).length, 0, 'Fade-pinned slot must not be evicted mid-fade')

  // Fade finishes at t = 150ms -> previous cleared, fadePinCount returns to 0
  now = 1250
  pool.advanceFrame(5)
  const done = resolver.resolveCut(cut, {nowMs: now, frameSerial: 5})
  assert.equal(done.activeFades, 0)
  assert.equal(cut.draws[0].previous, null)
  assert.equal(cut.draws[0].mix, 1)
  assert.equal(s10.fadePinCount, 0)
  assert.equal(pool.stats().fadePinnedCount, 0)

  // Chained fade (q1: L10 -> L12 -> L15 within 150ms) must not leak fadePinCount
  now = 1300
  const s12 = pool.admitTile({level: 12, row: 0, column: 0, handle: makeHandle('f-12')}).slot
  resolver.resolveCut(cut, {nowMs: now, frameSerial: 5})
  assert.equal(s10.fadePinCount, 3) // q1, q2, q3 all upgraded L10->L12
  now = 1350
  pool.advanceFrame(6)
  const s15b = pool.admitTile({level: 15, row: 0, column: 1, handle: makeHandle('f-15b')}).slot
  resolver.resolveCut(cut, {nowMs: now, frameSerial: 6})
  assert.equal(s10.fadePinCount, 2, 'Chained fade must unpin overwritten previousSlot (L10) for q1')
  assert.equal(s12.fadePinCount, 1, 'Chained fade must pin new previousSlot (L12) for q1')
  const {bindings, previous} = cut.draws[0]
  const bound = Array.from(resolver.getBoundSlots(cut))
  assert(bound.every(s => s.state === 'resident'))
  assert.deepStrictEqual(new Set(bound.map(s => s.handle)), new Set([...bindings, ...previous].map(b => b.texture)))

  // releaseCut mid-fade must release ALL fade pins cleanly
  resolver.releaseCut(cut)
  assert.equal(s10.fadePinCount, 0)
  assert.equal(s12.fadePinCount, 0)
  assert.equal(s0.fadePinCount, 0)
  assert.equal(pool.stats().fadePinnedCount, 0)
  assert.equal(resolver.activeFadeCount, 0)

  resolver.destroy()
  pool.destroy()
}

// 7. Monotonic Clarity Guard: L15 foreground NEVER regresses to L3 when L3 horizon tile arrives!
function testMonotonicClarityGuard() {
  const pool = new ImageryResidencyPool({
    sourceToken: {id: 'clarity-src'},
    imageryVersion: 5,
    maximumTextureBytes: 16 * TILE_BYTES,
    tileSize: 256,
    mipmaps: true
  })
  const resolver = new TileBindingResolver({pool, fadeDurationMs: 150, nowMs: () => 0})

  const fgCell = {level: 15, row: 10000, column: 20000}
  const hzCell = {level: 15, row: 0, column: 0}
  const cut = {
    draws: [
      {visible: true, quadrantCells: [fgCell, fgCell, fgCell, fgCell]},
      {visible: true, quadrantCells: [hzCell, hzCell, hzCell, hzCell]}
    ]
  }

  // Admit L0 roots + sharp L15 foreground
  pool.admitTile({level: 0, row: 0, column: 0, handle: makeHandle('r00')})
  pool.admitTile({level: 0, row: 0, column: 1, handle: makeHandle('r01')})
  const hFg15 = makeHandle('fg-15')
  pool.admitTile({level: 15, row: 10000, column: 20000, handle: hFg15})

  resolver.resolveCut(cut, {nowMs: 0})
  assert.equal(cut.draws[0].bindings[0].texture, hFg15)
  assert.equal(cut.draws[0].bindings[0].textureKey, 'imagery/5/15/10000/20000')
  assert.equal(cut.draws[1].bindings[0].textureKey, 'imagery/5/0/0/0')

  // Now an L3 ancestor covering BOTH horizon and foreground arrives during tilt/streaming!
  const l3Fg = parentCell(fgCell, 3)
  pool.admitTile({level: 3, row: l3Fg.row, column: l3Fg.column, handle: makeHandle('fg-l3')})
  pool.admitTile({level: 3, row: 0, column: 0, handle: makeHandle('hz-l3')})

  // Even if caller passes maxLevel: 3 during a coarse wave, Monotonic Clarity Guard
  // MUST retain L15 on foreground while upgrading horizon L0 -> L3!
  resolver.resolveCut(cut, {nowMs: 50, maxLevel: 3})
  assert.equal(cut.draws[0].bindings[0].texture, hFg15,
    'Monotonic Clarity Guard violated: L15 foreground regressed to L3!')
  assert.equal(cut.draws[0].bindings[0].textureKey, 'imagery/5/15/10000/20000')
  assert.equal(cut.draws[1].bindings[0].textureKey, 'imagery/5/3/0/0',
    'Horizon L0 gap should still upgrade to L3')

  // At rest (settledCoherent = true), explicit coherent uniform target (e.g. L10) IS allowed to lock uniformly
  const l10Fg = parentCell(fgCell, 10)
  const hFg10 = makeHandle('fg-10')
  pool.admitTile({level: 10, row: l10Fg.row, column: l10Fg.column, handle: hFg10})
  const targetByCell = new Map([[tileKey(fgCell), {level: 10, row: l10Fg.row, column: l10Fg.column, atlas: false}]])
  resolver.resolveCut(cut, {nowMs: 300, settledCoherent: true, targetByCell, enableFade: false})
  assert.equal(cut.draws[0].bindings[0].texture, hFg10,
    'Settled coherent lock at rest must bind exact coherent target level')
  assert.equal(cut.draws[0].bindings[0].textureKey, 'imagery/5/10/312/625')

  resolver.destroy()
  pool.destroy()
}

// 8. Atomic Source Switch + destroy() Zero-Leak Verification
function testAtomicSourceSwitchAndZeroLeak() {
  const retiredA = []
  const retiredB = []
  const adapter = makeAdapter()
  const roots = adapter.rootTiles()

  const options = {epoch: 1, maximumTextureBytes: 8 * TILE_BYTES, tileSize: 256, mipmaps: true}
  const poolA = new ImageryResidencyPool({
    ...options, sourceToken: {id: 'source-A'}, imageryVersion: 0,
    retireHandle: h => retiredA.push(h.id)
  })
  const resolver = new TileBindingResolver({pool: poolA, adapter, fadeDurationMs: 150, nowMs: () => 0})
  const cut = {draws: [{visible: true, anchor: [0, 0, 0]}]}

  for (const r of roots) poolA.admitTile({...r, handle: makeHandle(`A-0-${r.column}`)})
  poolA.admitTile({level: 2, row: 0, column: 0, handle: makeHandle('A-2-0-0')})
  resolver.resolveCut(cut, {nowMs: 0})
  assert.equal(cut.draws[0].bindings[0].textureKey, 'imagery/0/2/0/0')

  // Match TerrainScene's source switch. Allocate an independent pool with
  // the new source's tile size and keep the current image live until swap.
  const poolB = new ImageryResidencyPool({
    ...options, sourceToken: {id: 'source-B'}, imageryVersion: poolA.imageryVersion + 1, tileSize: 128,
    retireHandle: h => retiredB.push(h.id)
  })
  assert.equal(poolB.imageryVersion, 1)
  assert.equal(poolB.hasAllRoots(roots), false)
  for (const r of roots) poolB.admitTile({...r, handle: makeHandle(`B-0-${r.column}`)})
  assert.equal(poolB.hasAllRoots(roots), true)
  assert.equal(poolA.tileSize, 256)
  assert.equal(poolB.tileSize, 128)
  assert(poolB.gpuTextureBytes < poolA.gpuTextureBytes)
  // Active cut is still untouched on Source A
  assert.equal(cut.draws[0].bindings[0].texture.id, 'A-2-0-0')

  // Atomic 1-frame swap to stagingPool + retire old pool asynchronously
  resolver.setPool(poolB)
  resolver.resolveCut(cut, {nowMs: 100})
  assert.equal(cut.draws[0].bindings[0].texture.id, 'B-0-0')
  assert.equal(cut.draws[0].bindings[0].textureKey, 'imagery/1/0/0/0')
  assert.equal(cut.boundSourceToken, poolB.sourceToken)

  poolA.beginTile({level: 5, row: 1, column: 1})
  poolA.retireAll('source_switch')
  assert.equal(retiredA.length, 3, 'All 3 resident handles of old source must be retired')
  assert.equal(poolA.stats().residentCount, 0)
  assert.equal(poolA.stats().inFlightCount, 0)
  assert.equal(poolA.stats().gpuTextureBytes, 0)

  // Full destroy zero-leak check
  resolver.destroy()
  poolA.destroy()
  poolB.destroy()
  assert.equal(retiredB.length, 2)
  for (const stats of [poolA.stats(), poolB.stats()]) {
    assert.equal(stats.destroyed, true)
    assert.equal(stats.residentCount, 0)
    assert.equal(stats.inFlightCount, 0)
    assert.equal(stats.gpuTextureBytes, 0)
    assert.equal(stats.fadePinnedCount, 0)
    assert.equal(stats.rootPinnedCount, 0)
    assert.deepEqual(stats.occupiedLevels, [])
  }
  assert.equal(resolver.stats().destroyed, true)
  assert.equal(resolver.stats().trackedCuts, 0)
  assert.equal(resolver.stats().activeFadeCount, 0)
}

// 9. ImageryPlanner: Uniform L10/L7, Adaptive Oblique Frontier, Wave-0 Gap Fill, Coherence Audit
function testImageryPlannerAndCoherence() {
  const planner = new ImageryPlanner({
    maximumLevel: 17,
    targetPixelError: 1.25,
    maximumTiles: 128,
    maximumTextureBytes: 144 * 1024 * 1024,
    tileBytes: TILE_BYTES,
    rootTileCount: 2
  })

  // Case A: Taian 131km -> all visible quadrants need <= L10 (rootError ~ 1200 -> 1200/1024 = 1.17 <= 1.25)
  const taianDemands = []
  for (let i = 0; i < 16; ++i) {
    taianDemands.push({
      cell: {level: 10, row: 300 + (i >> 2), column: 800 + (i & 3)},
      rootError: i === 0 ? 1200 : 700,
      centerWeight: i === 5 ? 2.0 : 1.0
    })
  }
  const taianTarget = planner.computeTarget(taianDemands, {measured: true})
  assert.equal(taianTarget.coherence.coherent, true)
  assert.equal(taianTarget.coherence.uniformLevel, 10, 'Taian 131km must settle to uniform L10')
  assert.equal(taianTarget.coherence.overlaps, 0)
  assert.equal(taianTarget.coherence.measured, true)
  assert(taianTarget.imageryError <= 1.25)

  // Case B: 1600km overview -> uniform L7 (rootError ~ 150 -> 150/128 = 1.17 <= 1.25)
  const overviewDemands = Array.from({length: 8}, (_, i) => ({
    cell: {level: 7, row: 30 + (i >> 2), column: 100 + (i & 3)},
    rootError: 150
  }))
  const overviewTarget = planner.computeTarget(overviewDemands)
  assert.equal(overviewTarget.coherence.coherent, true)
  assert.equal(overviewTarget.coherence.uniformLevel, 7, '1600km overview must settle to uniform L7')
  assert.equal(overviewTarget.coherence.overlaps, 0)

  // Case C: High-tilt oblique view (horizon L4 + foreground L15) -> overlap-free adaptive spatial frontier
  const obliqueDemands = [
    {cell: {level: 4, row: 0, column: 0}, rootError: 18, centerWeight: 0.5},          // needs L4
    {cell: {level: 15, row: 10000, column: 20000}, rootError: 38000, centerWeight: 2} // needs L15
  ]
  const obliqueTarget = planner.computeTarget(obliqueDemands)
  assert.equal(obliqueTarget.coherence.coherent, true)
  assert.equal(obliqueTarget.coherence.uniformLevel, null)
  assert.equal(obliqueTarget.coherence.minimumLevel, 4)
  assert.equal(obliqueTarget.coherence.maximumLevel, 15)
  assert.equal(obliqueTarget.coherence.overlaps, 0)
  assert(obliqueTarget.imageryError <= 1.25)

  // Case D: Progressive waves (Wave-0 coarse gap fill + Wave-1 error*center priority + idle base ring)
  const pool = new ImageryResidencyPool({
    sourceToken: {id: 'plan-src'},
    maximumTextureBytes: 32 * TILE_BYTES,
    tileSize: 256,
    mipmaps: true
  })
  pool.admitTile({level: 0, row: 0, column: 0, handle: makeHandle('p-r0')})
  pool.admitTile({level: 0, row: 0, column: 1, handle: makeHandle('p-r1')})
  // Foreground is ALREADY sharp at L14 (within 1 level of L15 -> must NOT enqueue Wave-0!)
  const fg14 = parentCell({level: 15, row: 10000, column: 20000}, 14)
  pool.admitTile({...fg14, handle: makeHandle('p-fg14')})

  const waves = planProgressiveWaves(obliqueTarget, pool, {
    baseRingTiles: [{level: 8, row: 1, column: 2}]
  })
  assert.equal(waves.allTargetTilesResident, false)
  // Horizon (target L4, covered by L0 -> gap 4 >= 3) gets Wave-0 coarse ancestor at L2!
  // Foreground (target L15, covered by L14 -> gap 1 < 3) does NOT get Wave-0!
  assert.deepEqual(waves.wave0.map(r => r.key), ['2/0/0'])
  assert(waves.wave0[0].priority >= 1000)
  assert.equal(waves.wave1.length, 2)
  assert.equal(waves.wave1[0].key, '15/10000/20000', 'Higher error*centerWeight foreground leads Wave 1')
  assert.equal(waves.idleWarm.length, 1)
  assert.equal(waves.idleWarm[0].priority, -10)

  // Admit both target tiles -> allTargetTilesResident transitions to true!
  pool.admitTile({level: 4, row: 0, column: 0, handle: makeHandle('p-hz4')})
  pool.admitTile({level: 15, row: 10000, column: 20000, handle: makeHandle('p-fg15')})
  const settledWaves = planProgressiveWaves(obliqueTarget, pool)
  assert.equal(settledWaves.allTargetTilesResident, true)
  assert.equal(settledWaves.missingTargetCount, 0)

  // Case E: Coherence audit catches ancestor/descendant and atlas overlaps
  const conflictDraws = [
    {visible: true, bindings: Array(4).fill({textureKey: 'imagery/0/6/1/2'})},
    {visible: true, bindings: Array(4).fill({textureKey: 'imagery/0/7/3/5'})}
  ]
  const conflictAudit = auditCoherence(conflictDraws)
  assert.equal(conflictAudit.coherent, false)
  assert(conflictAudit.overlaps > 0)

  const atlasConflict = auditCoherence(['6/1/2', '6/1/2/children'])
  assert.equal(atlasConflict.coherent, false)
  assert(atlasConflict.overlaps > 0)

  pool.destroy()
}

function testSubtileFadeResidency() {
  const pool = new ImageryResidencyPool({sourceToken: {}, maximumTextureBytes: 12 * TILE_BYTES})
  const resolver = new TileBindingResolver({pool, fadeDurationMs: 150})
  const add = (level, row, column, name) => pool.admitTile({level, row, column, handle: makeHandle(name)}).slot
  const west = add(0, 0, 0, 'west'), east = add(0, 0, 1, 'east')
  const cut = {draws: [0, 1].map(x => ({
    anchor: [0, 0, x], uvPattern: 0, subtileCapable: true,
    quadrantCells: [0, 1, 2, 3].map(q => ({level: 1, row: q >> 1, column: 2 * x + (q & 1)}))
  }))}
  const [left, right] = cut.draws
  // The missing triangle corner has detail. The three drawn cells still
  // start from the same root, then all three fade away from it together.
  const corner = add(1, 1, 1, 'corner')
  resolver.resolveCut(cut, {nowMs: 0})
  const whole = right.subtiles
  const detail = [add(1, 0, 0, 'a'), add(1, 0, 1, 'b'), add(1, 1, 0, 'c')]
  resolver.resolveCut(cut, {nowMs: 10, force: true})
  assert.strictEqual(right.subtiles, whole, 'Unchanged whole-patch binding was rebuilt')
  assert.strictEqual(west.fadePinCount, 3)
  const marks = [], mark = pool.markUsed.bind(pool)
  pool.markUsed = (slot, frame) => { marks.push(slot); return mark(slot, frame) }
  resolver.resolveCut(cut, {nowMs: 50, frameSerial: 2})
  const expected = new Set([west, east, corner, ...detail])
  assert.deepStrictEqual(new Set(marks), expected)
  assert.strictEqual(marks.length, expected.size, 'The same old slot was scanned for each fading cell')
  const pins = new Map([...resolver.getBoundSlots(cut)].map(s => [s.textureKey, {poolOwned: true, available: true, handle: s.handle}]))
  const keys = new Set(pins.keys())
  assert(resolver.matchesBindings(cut, keys, pins))
  pins.get(west.textureKey).available = false
  assert(!resolver.matchesBindings(cut, keys, pins), 'A retiring previous texture lost its ownership check')
  pool.retireTile(west)
  assert.strictEqual(cut.activeFadeCount, 0)
  assert(left.subtiles.every(s => !s.previousTexture && s.mix === 1))
  assert(!new Set(resolver.getBoundSlots(cut)).has(west))
  const replacement = add(0, 0, 0, 'replacement')
  pool.retireTile(detail[1])
  assert.strictEqual(left.bindings[1].texture, replacement.handle)
  assert.strictEqual(right.subtiles, whole)
  pool.setEpoch(1)
  assert.strictEqual([...resolver.getBoundSlots(cut)].length, 0)
  assert(cut.draws.every(d => !d.subtiles.length))
  resolver.destroy(); pool.destroy()
}

// A pullback preview has selected L15 while the previous L17 view remains
// cached. Retiring L15 must preserve the preview rule even before the next draw.
function testPullbackParentRetirement() {
  const pool = new ImageryResidencyPool({sourceToken: {}, maximumTextureBytes: 8 * TILE_BYTES})
  const resolver = new TileBindingResolver({pool, fadeDurationMs: 150, nowMs: () => 0})
  const add = (level, name) => pool.admitTile({level, row: 0, column: 0, handle: makeHandle(name)}).slot
  const fallback = add(14, 'fallback'), parent = add(15, 'parent'), fine = add(17, 'fine')
  pool.uniformViews = [{level: 17}]
  const options = {maxLevel: 17, targetByCell: cell => parentCell(cell, 15), enableFade: true}
  const cuts = [false, true].map(subtileCapable => ({draws: [{
    anchor: [17, 0, 0], uvPattern: 0, subtileCapable,
    quadrantCells: [0, 1, 2, 3].map(q => ({level: 18, row: q >> 1, column: q & 1}))
  }]}))
  const resolve = nowMs => cuts.forEach(cut => resolver.resolveCut(cut, {...options, nowMs}))
  const check = (stage, current, previous, mix = 1) => {
    const [quad, patch] = cuts.map(cut => cut.draws[0])
    const sample = (texture, old, weight) => [texture.id, old?.id, weight]
    const expected = sample(current.handle, previous?.handle, mix)
    assert.deepEqual({
      quadrants: quad.bindings.map((b, q) => sample(b.texture, quad.previous?.[q].texture, quad.quadMix?.[q] ?? quad.mix)),
      subtiles: patch.subtiles.map(s => sample(s.texture, s.previousTexture, s.mix))
    }, {quadrants: Array(4).fill(expected), subtiles: [expected]}, stage)
    assert.equal(fine.fadePinCount, 0, stage)
  }
  try {
    resolve(0)
    check('pullback preview', parent)
    pool.retireTile(parent, 'replaced')
    check('synchronous retirement callback', fallback)
    resolve(16)
    check('next frame with fades enabled', fallback)
    const replacement = add(15, 'replacement')
    resolve(32)
    check('parent restored', replacement, fallback, 0)
    resolve(107)
    check('mid-fade', replacement, fallback, 0.5)
    // Under pressure, releasing the fade pins must not reselect L17.
    for (const cut of cuts) resolver.finishFades(cut)
    check('early fade release', replacement)
    assert.equal(pool.fadePinnedCount, 0)
    resolve(182)
    check('fade finished', replacement)
  } finally {
    resolver.destroy()
    pool.destroy()
  }
}

function testHighLevelSubtileIdentity() {
  // Neighboring rightmost tiles must stay distinct across the exact-integer
  // limit of the resolver's compact index, including a full root handoff.
  for (const level of [24, 25, 28]) {
    const pool = new ImageryResidencyPool({sourceToken: {}, maximumTextureBytes: 8 * TILE_BYTES})
    const resolver = new TileBindingResolver({pool, adapter: {levelOffset: 0, source: {maximum_level: 28, tile_size: 256}}})
    const x = 4 * 2 ** level - 2, y = 2 * 2 ** level - 2
    const cells = [0, 1, 2, 3].map(q => ({level, row: y + (q >> 1), column: x + (q & 1)}))
    const draw = {anchor: [level - 1, y / 2, x / 2], uvPattern: 0, subtileCapable: true, quadrantCells: cells}
    const cut = {draws: [draw]}, root = makeHandle('root')
    pool.admitTile({level: 0, row: 1, column: 3, handle: root})
    const fine = cells.slice(0, 3).map((cell, i) => {
      const handle = makeHandle('tile-' + i)
      pool.admitTile({...cell, handle})
      return handle
    })
    for (const maxLevel of [level, 0, level]) {
      resolver.resolveCut(cut, {maxLevel, allowDowngrade: true, enableFade: false})
      assert.deepStrictEqual(draw.subtiles.map(s => s.texture), maxLevel ? fine : [root])
      assert.strictEqual([...resolver.getBoundSlots(cut)].length, maxLevel ? 4 : 1)
    }
    resolver.destroy(); pool.destroy()
  }
}

testSubtileFadeResidency()
testPullbackParentRetirement()
testHighLevelSubtileIdentity()
testDecodeBudget8Bit()
testAdapterDyadicHelpers()
testResidencyIndexAndFinestResident()
testLruEvictionOrderAndProtection()
testPreRetirementUnbindInvariant()
testCrossFadeAndZeroIdleCost()
testMonotonicClarityGuard()
testAtomicSourceSwitchAndZeroLeak()
testImageryPlannerAndCoherence()
console.log('ImageryResidencyPool, TileBindingResolver, ImageryPlanner & 8-bit decode budget passed')
