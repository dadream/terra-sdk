const assert = require('assert')
const {ResourceLedger} = require('../../sdk/js/resources/resource_ledger')
const surface = require('../../sdk/js/terrain/terra_surface_plan')
const {textureKeyString: key} = require('../../sdk/js/core/terra_globe_common')
const {descendantTextureTile: child} = require('../../sdk/js/imagery/terra_texture_tiles')

function fixture(Renderer, canvas, options) {
  const ledger = new ResourceLedger(), r = new Renderer(canvas, Object.assign({
    resourceLedger: ledger, urlForTile: () => '', geometryCacheBytes: 10000, partitionCacheBytes: 10000
  }, options))
  const tile = {level: 0, matrix: 0, row: 0, column: 0}, leaf = child(tile, 1, 0, 0)
  const draw = resourceId => ({resourceId, texture: tile, vertexCount: 3})
  const model = surface.prepareSurface(new Float32Array([0,0,0,1,0,0,0,1,0]),
    new Float32Array([0,0,1,0,0,1]), new Uint16Array([0,1,2]), 0, 3)
  const geometry = {key: 'mesh:1', resourceId: 1, model, partitions: new Map()}
  r.geometry.set('mesh:1', geometry, 60)
  r.geometryPinnedKeys.add('mesh:1')
  r.displaySurface = {current: {draws: [draw(1)]}, renderDraws: []}
  r.presentation.cells.set(key(leaf), {cell: leaf, a: tile, b: leaf})
  const packet = {draws: [draw(1), draw(2)], nativePlan: {id: 20}}
  return {r, ledger, geometry, model, packet}
}

module.exports = async function verifyResidentPreparation(Renderer, canvas) {
  // Both direct and Worker-backed resident pricing must match independent
  // scratch-only UV pricing. New meshes still use the prepared Native path.
  for (const worker of [false, true]) {
    const sampled = [], resident = []
    let f, outputs
    f = fixture(Renderer, canvas, {
      createPreparedPartitionTask(id, draw, cells) {
        sampled.push(draw.resourceId)
        const task = surface.createUvPartitionPlanTask(f.model.uv, f.model.faces, cells)
        return {promise: task.run(), cancel: () => task.cancel()}
      },
      createPartitionPlanTask: worker ? (id, cells, geometry) => {
        resident.push(id)
        assert.strictEqual(geometry, f.geometry)
        assert.strictEqual(f.r.geometry.entries.get('mesh:1').holds, 1, 'Resident cost work has no input owner')
        const task = surface.createPartitionPlanTask(geometry.model, cells)
        return {promise: task.run(), cancel: () => task.cancel()}
      } : null
    })
    const {r, ledger, packet, geometry} = f
    try {
      const plan = r.prepareMeshOutputs(packet)
      const cells = plan.draws([packet.draws[0]]).map(d => r.partitionCell(d))
      const expected = new Map((await surface.createUvPartitionPlanTask(f.model.uv, f.model.faces, cells).run())
        .map(item => [item.key, item.bytes]))
      assert(await plan.prepare(packet, 120))
      assert.deepStrictEqual(sampled, [2], 'A resident mesh was sampled from Native again')
      assert.deepStrictEqual(resident, worker ? [1] : [])
      assert.deepStrictEqual(plan.rows.get('mesh:1').prices, expected)
      assert.deepStrictEqual(plan.rows.get('mesh:2').prices, expected)
      assert.strictEqual(r.geometry.entries.get('mesh:1').holds, 0)
      assert.strictEqual(r.meshPreparationStats.last.residentMeshes, 1)
      assert.strictEqual(r.meshPreparationStats.last.sampledMeshes, 1)
      const before = surface.partitionCacheStats()
      assert.deepStrictEqual(await surface.createPartitionPlanTask(geometry.model, cells).run(),
        Array.from(expected, ([key, bytes]) => ({key, bytes})))
      assert(surface.partitionCacheStats().hits >= before.hits + cells.length,
        'Resident preparation did not share the immutable UV cost cache')
      outputs = plan.reserve(packet, 120)
      assert(outputs && outputs.valid())
      assert.strictEqual(outputs.credit.bytes, 120)
    } finally {
      if (outputs) {outputs.release(); outputs.credit.release()}
      r.destroy()
    }
    assert.strictEqual(ledger.bytes, 0)
  }

  // An evicted/paused input stays charged until a delayed cancellation receipt.
  let entered, complete, cancelled = false
  const started = new Promise(resolve => {entered = resolve})
  const f = fixture(Renderer, canvas, {
    createPreparedPartitionTask() {assert.fail('Cancellation started another mesh')},
    createPartitionPlanTask() {
      entered()
      return {promise: new Promise(resolve => {complete = resolve}), cancel() {cancelled = true}}
    }
  })
  const {r, ledger, packet} = f
  const pending = r.prepareMeshOutputs(packet).prepare(packet, 120)
  try {
    await started
    r.geometry.delete('mesh:1')
    assert.strictEqual(r.geometry.stats().retainedEntries, 1)
    assert.strictEqual(ledger.bytes, 60)
    r.setPaused(true)
    assert(cancelled)
    assert.strictEqual(ledger.bytes, 60, 'Pause refunded an input before its cancellation receipt')
    complete(null)
    assert.strictEqual(await pending, false)
    assert.strictEqual(ledger.bytes, 0)
    assert.strictEqual(r.geometry.stats().retainedEntries, 0)
  } finally {
    if (complete) complete(null)
    await pending
    r.destroy()
  }
}
