'use strict'

const assert = require('node:assert/strict')
const {computeSettledTarget, auditCoherence} = require('../../sdk/js/imagery/imagery_planner')
const {tileKey, parentCell} = require('../../sdk/js/imagery/terra_imagery_adapter')

// Exercise both sides of a wrapped map and the limits of non-square grids.
// The last case deliberately exceeds signed and unsigned 32-bit cell IDs.
const shapes = [[1, 1], [2, 1], [4, 2], [3, 5], [17, 11]]
const cold = {hasResident: () => false}
const bytes = 65536
function check(rows, options) {
  const plan = computeSettledTarget(rows, options)
  assert.deepEqual(plan.coherence, auditCoherence(plan.targetTiles, {measured: options.measured}))
  assert(plan.coherence.coherent)
  assert.equal(plan.assignments.size, plan.groups.length)
  for (const g of plan.groups) {
    const t = plan.assignments.get(g.key)
    assert.equal(plan.tiles.get(t.key), t)
    assert.equal(t.key, tileKey(t))
    assert.equal(t.row, Math.floor(g.row / 2 ** (g.level - t.level)))
    assert.equal(t.column, Math.floor(g.column / 2 ** (g.level - t.level)))
  }
  return plan
}

for (const [columns, height] of shapes) for (let level = 22; level <= 28; ++level) {
  const size = 2 ** level, count = columns * height
  const rootTiles = Array.from({length: count}, (_, i) => ({
    level: 0, column: i % columns, row: Math.floor(i / columns)
  }))
  const options = {maximumLevel: level, maximumTiles: count + 8, tileBytes: bytes, rootTiles,
    targetPixelError: 1.25, measured: true, residency: cold}
  const west = [], east = []
  for (let i = 0; i < 4; ++i) {
    const x = i % 2, y = Math.floor(i / 2)
    west.push({level, row: y, column: x, rootError: size, pixels: 1})
    east.push({level, row: height * size - 2 + y, column: columns * size - 2 + x,
      rootError: size / 2, pixels: 2})
  }
  const rows = west.flatMap((t, i) => [t, east[3 - i]])
  rows.push({...east[2], rootError: size / 4, pixels: 3})
  const left = tileKey(parentCell(west[0], level - 1))
  const right = tileKey(parentCell(east[0], level - 1))
  const plan = check(rows, options)
  assert.deepEqual(plan.targetKeys, new Set([...west.map(tileKey), right]))
  assert.equal(plan.tiles.get(right).pixels, 11)
  assert.equal(plan.estimatedBytes, (count + 5) * bytes)
  assert.equal(plan.imageryError, 1)
  assert.deepEqual(check([...rows].reverse(), options).targetTiles, plan.targetTiles)

  const uniform = check(rows, {...options, measured: false})
  assert.deepEqual(uniform.targetKeys, new Set(rows.map(tileKey)))
  const missing = check(rows, {...options, unavailable: new Set([tileKey(west[0])])})
  assert.deepEqual(missing.targetKeys, new Set([left, right]))
  assert.equal(missing.tiles.get(left).limit, 'missing')
  assert(missing.imageryMissing)
  const limited = check(rows, {...options, maximumTiles: count + 2})
  assert.deepEqual(limited.targetKeys, new Set([left, right]))
  assert.equal(limited.tiles.get(left).limit, 'budget')
  assert(limited.tileLimited)
  assert.equal(limited.imageryError, 2)
}

// The composed cell occupies its four children's imagery domain. Its key
// is distinct from the ordinary parent key, including during the audit.
const atlas = check([{level: 27, row: 1, column: 2, rootError: 2 ** 28}],
  {maximumLevel: 28, maximumTiles: 8, canCompose: true, measured: true})
assert.deepEqual([...atlas.targetKeys], ['27/1/2/children'])
assert.equal(atlas.coherence.uniformLevel, 28)
console.log('High-zoom imagery targets, ancestry, limits and coherence passed')
