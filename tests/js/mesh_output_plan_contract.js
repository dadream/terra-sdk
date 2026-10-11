const assert = require('assert')
const {ResourceLedger} = require('../../sdk/js/resources/resource_ledger')
const {textureKeyString: key} = require('../../sdk/js/core/terra_globe_common')
const {descendantTextureTile: child} = require('../../sdk/js/imagery/terra_texture_tiles')

module.exports = async function verifyMeshOutputs(Renderer, canvas, settle) {
  const ledger = new ResourceLedger(), prices = []
  const r = new Renderer(canvas, {resourceLedger: ledger, urlForTile: () => '',
    geometryCacheBytes: 10000, partitionCacheBytes: 10000,
    createPreparedPartitionTask(id, draw, cells) {
      prices.push({id, draw, cells})
      return {promise: Promise.resolve(cells.map(c => ({key: c.key, bytes: 66}))), cancel() {}}
    },
    createPartitionPlanTask() { assert.fail('Pre-admitted UV was priced again') },
    createPartitionTask(id, cells, geometry, maximumBytes) {
      assert.strictEqual(maximumBytes, 66*cells.length)
      return {promise: Promise.resolve(cells.map(cell => ({cell, positions: new Float32Array(9),
        uv: new Float32Array(6), indices: new Uint16Array(3)}))), cancel() {}}
    }})
  const tile = {level: 0, matrix: 0, row: 0, column: 0}
  const old = {resourceId: 1, texture: tile, vertexCount: 3}
  const fresh = {resourceId: 2, texture: tile, vertexCount: 3}
  const packet = {draws: [fresh], nativePlan: {id: 10}}
  const leaf = child(tile, 1, 0, 0)
  let outputs, claimed
  try {
    r.geometry.set('mesh:1', {key: 'mesh:1', partitions: new Map()}, 60)
    r.geometryPinnedKeys.add('mesh:1')
    r.displaySurface = {current: {draws: [old]}, renderDraws: []}
    r.presentation.cells.set(key(leaf), {cell: leaf, a: tile, b: leaf})
    const plan = r.prepareMeshOutputs(packet)
    assert(plan && await plan.prepare(packet))
    const frozen = plan.draws(packet.draws)
    assert.strictEqual(frozen.length, 4)
    r.presentation.cells.clear()
    const finer = child(leaf, 3, 0, 0)
    r.presentation.cells.set(key(finer), {cell: finer, a: leaf, b: finer})
    assert.deepStrictEqual(plan.draws(packet.draws), frozen, 'Live refinement changed a pending handoff')
    const ready = r.textures.gpuReady
    r.textures.targetDesired.set(key(tile), tile)
    r.textures.gpuReady = id => id === key(tile)
    const measure = r.measureTextureDraw
    r.measureTextureDraw = () => 8
    r.cameraVersion = 2; r.plannedCameraVersion = 1
    assert.deepStrictEqual(plan.draws(packet.draws), frozen, 'Stale preview discarded fine handoff imagery')
    r.plannedCameraVersion = 2
    assert.deepStrictEqual(plan.draws(packet.draws), frozen, 'An unqualified ancestor discarded visible detail')
    r.measureTextureDraw = () => 1.2
    const coarse = plan.draws(packet.draws)
    assert.deepStrictEqual(coarse.map(d => d.texture), frozen.map(d => d.texture))
    assert(coarse.every(d => key(d.imageryTarget) === key(tile)), 'Frozen footprints prevented a ready coarsening fade')
    r.textures.targetDesired.clear(); r.textures.gpuReady = ready; r.measureTextureDraw = measure
    ledger.setLimit(707)
    assert.strictEqual(plan.reserve(packet, 60), null, 'UV destination omitted from joint admission')
    assert.strictEqual(ledger.bytes, 60)
    ledger.setLimit(708)
    outputs = plan.reserve(packet, 60)
    assert(outputs && outputs.valid())
    assert.strictEqual(ledger.reserve('competitor', 1), null)
    assert.strictEqual(outputs.credit.bytes, 60)
    assert.strictEqual(r.partitionCpuBytes, 264)
    assert.strictEqual(r.partitionReservedBytes, 264)
    const destination = outputs.take('mesh:2')
    const geometry = {key: 'mesh:2', resourceId: 2, partitions: new Map()}
    assert(destination.commit(geometry))
    r.geometryPinnedKeys.add('mesh:2')
    const cells = frozen.map(d => r.partitionCell(d))
    r.requestPartitionSet(geometry, cells)
    const reserve = ledger.reserve
    ledger.reserve = () => assert.fail('UV production attempted a second admission')
    try { r.pumpPartitionRequests(); await settle() } finally { ledger.reserve = reserve }
    assert.strictEqual(prices.length, 1)
    r.processPartitionUploads(Infinity)
    assert.strictEqual(geometry.partitions.size, 4)
    assert.strictEqual(r.partitionCpuBytes, 0)
    assert.strictEqual(r.partitionReservedBytes, 0)
    assert.strictEqual(r.partitionBytes, 264)
    r.prunePartitions(10000, 10000)
    assert.strictEqual(geometry.partitions.size, 4, 'Uploaded prerequisites evicted before the terrain receipt')
    r.renderRequested = false
    outputs.release()
    assert(r.renderRequested, 'Releasing the fixed handoff footprint left finer resident imagery asleep')
    r.renderRequested = false
    outputs.release()
    assert(!r.renderRequested, 'A repeated receipt scheduled another presentation')
    outputs.credit.release(); outputs = null
    assert(!r.meshOutputPlan)
    r.presentation.cells.clear()
    r.presentation.cells.set(key(leaf), {cell: leaf, a: tile, b: leaf})
    const reused = r.prepareMeshOutputs(packet)
    assert(await reused.prepare(packet))
    assert.strictEqual(prices.length, 1, 'Immutable resident partitions were priced again')
    ledger.setLimit(384)
    outputs = reused.reserve(packet, 0)
    assert(outputs && outputs.valid(), 'Already resident destinations needed duplicate output credit')
    r.prunePartitions(10000, 10000)
    assert.strictEqual(geometry.partitions.size, 4, 'Admission evicted borrowed destinations')
    outputs.release(); outputs.credit.release(); outputs = null
    r.prunePartitions(10000, 10000)
    assert.strictEqual(geometry.partitions.size, 0)

    // A receipt/cancel releases unclaimed outputs only. Work already holding
    // a child lease continues to own its bytes until its own cancellation ack.
    ledger.setLimit(0)
    const again = r.prepareMeshOutputs(packet)
    assert(again && await again.prepare(packet))
    outputs = again.reserve(packet, 60)
    assert(outputs)
    const owned = again.draws(packet.draws).map(d => r.partitionCell(d))
    claimed = again.take('mesh:2', owned.slice(0,1))
    assert(claimed)
    const keep = claimed.bytes
    r.setPaused(true)
    assert(!outputs.valid())
    r.renderRequested = false
    outputs.release(); outputs.credit.release(); outputs = null
    assert(!r.renderRequested, 'Paused handoff disposal scheduled drawing')
    assert.strictEqual(r.partitionCpuBytes, keep)
    assert.strictEqual(r.partitionReservedBytes, keep)
    r.releasePartitionInput({output: claimed.output, cpuBytes: keep})
    claimed = null
    assert.strictEqual(r.partitionCpuBytes, 0)
    assert.strictEqual(r.partitionReservedBytes, 0)
    r.setPaused(false)
    for (const flag of ['contextLost', 'destroyed']) {
      const invalid = r.prepareMeshOutputs(packet)
      r[flag] = true
      r.renderRequested = false
      invalid.release()
      assert(!r.renderRequested, flag + ' handoff disposal scheduled drawing')
      r[flag] = false
    }
  } finally {
    if (outputs) {outputs.release(); outputs.credit.release()}
    if (claimed) r.releasePartitionInput({output: claimed.output, cpuBytes: claimed.bytes})
    r.destroy()
  }
  assert.strictEqual(ledger.bytes, 0, 'Prepared handoff leaked resources')
}
