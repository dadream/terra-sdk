'use strict'
const assert = require('node:assert/strict')
const {ImageryPlanner, computeSettledTarget, planProgressiveWaves, auditCoherence} = require('../../sdk/js/imagery/imagery_planner')
const {ImageryResidencyPool} = require('../../sdk/js/imagery/imagery_residency_pool')
const {TileBindingResolver} = require('../../sdk/js/imagery/tile_binding_resolver')
const {ImageryAdapter} = require('../../sdk/js/imagery/terra_imagery_adapter')
const {rgbaBytes} = require('../../sdk/js/imagery/texture_bytes')

const normal = rgbaBytes(256, 256, false)
const composed = rgbaBytes(512, 512, false)
const low = 'imagery/0/6/1/2', high = 'imagery/0/7/3/5', root = 'imagery/0/0/0/0'
const binding = (texture, scale = 1, u = 0, v = 0) => ({texture, rect: [scale, scale, u, v]})

function plan({demands, budget = 8, missing = [], maximumLevel = 17, canCompose = true, targetPixelError = 1.25, reverse = false} = {}) {
  const input = reverse ? demands.slice().reverse() : demands
  const result = computeSettledTarget(input, {
    maximumLevel,
    targetPixelError,
    maximumTiles: 512,
    maximumTextureBytes: budget * normal,
    tileBytes: normal,
    composedTileBytes: composed,
    canCompose,
    rootTiles: [{level: 0, row: 0, column: 0}],
    unavailable: new Set(missing),
    measured: true
  })
  assert(result.coherence.coherent, JSON.stringify(result.coherence))
  assert.equal(result.coherence.overlaps, 0)
  assert(result.estimatedBytes <= budget * normal, 'Target exceeded texture byte budget')
  assert(auditCoherence(result.targetTiles, {measured: true}).coherent)
  return result
}

{
  // 1. Uniform L6 / L7 / L10 settled target selection with zero overlaps.
  const baseDemands = [
    {cell: {level: 7, row: 3, column: 4}, rootError: 0.24 * 2 ** 7, maxLevel: 7, centerWeight: 1},
    {cell: {level: 7, row: 3, column: 5}, rootError: 0.5 * 2 ** 7, maxLevel: 7, centerWeight: 1}
  ]
  const u6 = plan({demands: baseDemands})
  assert.equal(u6.coherence.uniformLevel, 6)
  assert.deepEqual([...u6.targetKeys], ['6/1/2'])
  assert(u6.imageryError <= 1.25)

  // Tighter pixel demand upgrades uniformly to L7 without leaving an overlapping L6 parent.
  const demands7 = [
    {cell: {level: 7, row: 3, column: 4}, rootError: 0.24 * 2 ** 7, maxLevel: 7, centerWeight: 1},
    {cell: {level: 7, row: 3, column: 5}, rootError: 0.9 * 2 ** 7, maxLevel: 7, centerWeight: 1}
  ]
  const u7 = plan({demands: demands7})
  assert.equal(u7.coherence.uniformLevel, 7)
  assert.deepEqual([...u7.targetKeys].sort(), ['7/3/4', '7/3/5'])
  assert(u7.imageryError <= 1.25)

  // Uniform L10 overview cut (Taian 131 km equivalent).
  const demands10 = []
  for (let r = 0; r < 2; ++r) for (let c = 0; c < 2; ++c)
    demands10.push({cell: {level: 10, row: 300 + r, column: 1680 + c}, rootError: 0.95 * 2 ** 10, maxLevel: 10, centerWeight: 1})
  const u10 = plan({demands: demands10, budget: 16})
  assert.equal(u10.coherence.uniformLevel, 10)
  assert.equal(u10.targetTiles.length, 4)
  assert.equal(u10.coherence.overlaps, 0)
  assert(u10.imageryError <= 1.25)

  // 2. Budget or missing-tile fallback keeps parent domain coherent (no mixed parent + child).
  for (const options of [{budget: 2}, {missing: ['7/3/4']}]) {
    const fallback = plan({demands: demands7, ...options})
    assert.equal(fallback.coherence.uniformLevel, 6)
    assert.deepEqual([...fallback.targetKeys], ['6/1/2'])
    assert(fallback.imageryError > 1.25)
    assert(fallback.tileLimited || fallback.imageryMissing)
  }

  // 3. Composed /children atlas satisfies uniform L7 when geometry anchor caps at L6.
  const atlas = plan({
    demands: [{cell: {level: 6, row: 1, column: 2}, rootError: 1.8 * 2 ** 6, maxLevel: 6, centerWeight: 1}],
    budget: 8,
    canCompose: true
  })
  assert.equal(atlas.coherence.uniformLevel, 7)
  assert.deepEqual([...atlas.targetKeys], ['6/1/2/children'])
  assert(atlas.imageryError <= 1.25)

  // 4. Overlap-free adaptive spatial cut across wide near-horizon geographic scales (L4 + L12).
  const mixedDemands = [
    {cell: {level: 4, row: 0, column: 0}, rootError: 0.8 * 2 ** 4, maxLevel: 4, centerWeight: 0.5},
    {cell: {level: 12, row: 3000, column: 3000}, rootError: 0.8 * 2 ** 12, maxLevel: 12, centerWeight: 1}
  ]
  const mixed = plan({demands: mixedDemands, budget: 64})
  assert.equal(mixed.coherence.uniformLevel, null)
  assert.equal(mixed.coherence.minimumLevel, 4)
  assert.equal(mixed.coherence.maximumLevel, 12)
  assert.equal(mixed.coherence.overlaps, 0)
  assert(mixed.imageryError <= 1.25)
  const reversed = plan({demands: mixedDemands, budget: 64, reverse: true})
  assert.deepEqual([...mixed.targetKeys].sort(), [...reversed.targetKeys].sort())

  // Geometry split within the same geographic cell must not alter its planned tile cut.
  const splitDemands = [
    {cell: {level: 7, row: 3, column: 4}, rootError: 0.24 * 2 ** 7, maxLevel: 7, centerWeight: 1},
    {cell: {level: 7, row: 3, column: 4}, rootError: 0.18 * 2 ** 7, maxLevel: 7, centerWeight: 1},
    {cell: {level: 7, row: 3, column: 5}, rootError: 0.9 * 2 ** 7, maxLevel: 7, centerWeight: 1}
  ]
  const split = plan({demands: splitDemands})
  assert.deepEqual([...u7.targetKeys].sort(), [...split.targetKeys].sort())

  // 5. auditCoherence detects ancestor/descendant and atlas overlaps on draw bindings.
  const conflict = [
    {visible: true, imageryMask: 1, bindings: Array(4).fill(binding(low))},
    {visible: true, imageryMask: 1, bindings: Array(4).fill(binding(high))}
  ]
  const directAudit = auditCoherence(conflict)
  assert(!directAudit.coherent && directAudit.overlaps > 0)
  conflict[0].bindings = Array(4).fill(binding(low + '/children'))
  const atlasAudit = auditCoherence(conflict)
  assert(!atlasAudit.coherent && atlasAudit.overlaps > 0, 'Atlas overlap was missed')
  const provisional = auditCoherence([
    {visible: true, imageryMask: 1, bindings: Array(4).fill(binding(root))},
    {visible: true, imageryMask: 1, bindings: Array(4).fill(binding(high))}
  ], {provisionalRoots: true})
  assert(provisional.coherent && provisional.uniformLevel === 7)

  // 6. planProgressiveWaves schedules cold wave0 before wave1 and baseRingTiles at priority -10.
  const planner = new ImageryPlanner({maximumLevel: 17, targetPixelError: 1.25, maximumTiles: 64, tileBytes: normal})
  const pool = new ImageryResidencyPool({sourceToken: {}, imageryVersion: 0, epoch: 1, maximumTextureBytes: 16 * normal, tileSize: 256, mipmaps: false})
  pool.admitTile({level: 0, row: 0, column: 0, handle: {id: 'r0'}, pinnedByRoot: true})
  const wavePlan = planner.plan(demands10, pool, {
    rootTiles: [{level: 0, row: 0, column: 0}],
    baseRingTiles: [
      {level: 8, row: 75, column: 420}, // Already queued by wave0 -> must be deduplicated out of idleWarm
      {level: 8, row: 76, column: 421},
      {level: 9, row: 155, column: 845}
    ]
  })
  assert(wavePlan.wave0.length > 0 && wavePlan.wave0.every(t => t.priority >= 1000 && t.wave === 0))
  assert.equal(wavePlan.wave1.length, 4)
  assert.equal(wavePlan.idleWarm.length, 2)
  assert(wavePlan.idleWarm.every(t => t.priority === -10 && t.wave === 2))

  // 7. TileBindingResolver preserves fine foreground tiles without downward ancestor collapse.
  const adapter = new ImageryAdapter({id: 'test', kind: 'global-geodetic', minimum_level: 0, maximum_level: 17,
    matrix_level_offset: 0, tile_size: 256, level_zero_columns: 2, level_zero_rows: 1, bounds: [[-180, -90], [180, 90]]})
  pool.admitTile({level: 0, row: 0, column: 1, handle: {id: 'r1'}, pinnedByRoot: true})
  pool.admitTile({level: 6, row: 1, column: 2, handle: {id: 't6'}})
  pool.admitTile({level: 7, row: 3, column: 5, handle: {id: 't7'}})
  const resolver = new TileBindingResolver({pool, adapter, fadeDurationMs: 150, nowMs: () => 0})
  const cut = {
    draws: [
      {visible: true, quadrantCells: Array(4).fill({level: 7, row: 3, column: 5}), bindings: Array(4).fill({texture: null, rect: [1, 1, 0, 0]})},
      {visible: true, quadrantCells: Array(4).fill({level: 7, row: 3, column: 4}), bindings: Array(4).fill({texture: null, rect: [1, 1, 0, 0]})}
    ]
  }
  resolver.resolveCut(cut, {nowMs: 0, frameSerial: 1, maxLevel: 17, enableFade: false})
  assert.equal(cut.draws[0].bindings[0].texture.id, 't7', 'Fine resident tile must stay bound')
  assert.equal(cut.draws[1].bindings[0].texture.id, 't6', 'Sibling without L7 falls back to L6 parent')
  resolver.destroy(); pool.destroy()
}
console.log('Geographic imagery cut: uniform L6/L7/L10, adaptive spatial cut, atlas sharing, wave planning and auditCoherence passed')
