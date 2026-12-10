'use strict'

const assert = require('node:assert/strict')
const {ImageryResidencyPool} = require('../../sdk/js/imagery/imagery_residency_pool')
const {TileBindingResolver} = require('../../sdk/js/imagery/tile_binding_resolver')
const {computeSettledTarget, planProgressiveWaves, auditCoherence} = require('../../sdk/js/imagery/imagery_planner')
const {rgbaBytes} = require('../../sdk/js/imagery/texture_bytes')

const tileBytes = rgbaBytes(256, 256, false)
const source = {id: 'test-source'}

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
  resolver.resolveCut(cut, {nowMs: 100, frameSerial: 1, enableFade: false})
  assert.equal(cut.draws[0].bindings[0].texture, fgSlot.handle, 'Foreground L15 must stay sharp (never collapse to L3)')

  // Admit Wave-0 ancestor and verify progressive improvement without downgrading L15.
  for (const req of waves.wave0) {
    pool.admitTile({level: req.level, row: req.row, column: req.column, handle: {id: 'w0-' + req.key}})
  }
  const step1 = resolver.resolveCut(cut, {nowMs: 140, frameSerial: 2, enableFade: true})
  assert(step1.reboundQuadrants > 0, 'Wave-0 arrival must progressively advance horizon draw bindings')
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

console.log('Progressive decoupled imagery residency, anti-collapse guard, coherent settle, and tight-budget LRU passed')
