const assert = require('assert')
const fs = require('fs')
const path = require('path')
const {MeshFrames} = require('../../sdk/js/terrain/terra_mesh_frames')
const {MeshReceipts} = require('../../sdk/js/terrain/mesh_receipts')

// The same real mesh lifetime contract runs directly in Wasm and over a Worker.
module.exports = async function verifyRetirement(abi, worker) {
  const frames = new MeshFrames(), errors = []
  const receipts = new MeshReceipts(frames, () => abi, e => errors.push(e))
  const manifest = {formatVersion: 1, patchDimension: 64, transform: 'planar',
    heightScale: 0.0000976563, minimumU: 0, minimumV: 0, maximumU: 1025, maximumV: 1025,
    radius: 0, texture: {kind: 'planar-tms', matrix_level_offset: 0, maximum_level: 0,
      minimum_level: 0, tile_size: 256, level_zero_columns: 1, level_zero_rows: 1,
      bounds: [[0, 0], [1025, 1025]]}}
  await abi.loadManifest(manifest)
  await abi.setPlanarLevel(1)
  abi.setPlanarTarget(600, 400); abi.setViewport(640, 360, Math.PI / 6)
  abi.setCamera({distance: 3000, tiltRadians: -0.3, yawRadians: 0})
  const budget = {maximumChangeCount: 32, maximumPriorityUpdateCount: 256, maximumElapsedMs: 0}
  const read = async () => worker ? frames.adopt(await abi.step(0.005, budget, frames)) : frames.read(abi, 0.005, budget)
  for (let i = 0; i < 4; ++i) {
    const cut = await read()
    const requests = worker ? cut.requests : abi.getRequests()
    for (const request of requests) {
      const file = request.kind === 1 ? 'planar_root_record.bin' : 'planar_root_detail_record.bin'
      await abi.submitRecord(request.kind, request.key,
        fs.readFileSync(path.join(__dirname, '../../testdata/miniprogram/golden', file)))
    }
    await receipts.present(cut.frame.sequence)
    if (cut.draws.length === 4 && !requests.length) break
  }
  assert.strictEqual(frames.presented.draws.length, 4)
  const previous = Array.from(frames.presented.resources.keys())
  await abi.setPlanarLevel(0)
  const cut = await read(), sequence = cut.frame.sequence
  assert.strictEqual(cut.draws.length, 2)
  assert(previous.every(id => !cut.resources.has(id)), 'Fixture did not replace the old topology')
  await assert.rejects(async () => abi.retireMeshes(sequence, [previous[0], cut.draws[0].resourceId]))
  await assert.rejects(async () => abi.retireMeshes(sequence - 1, [previous[0]]))
  const displayed = new Map([...frames.presented.resources, ...cut.resources])
  displayed.delete(previous[0])
  assert(await receipts.retire(sequence, displayed))
  assert.strictEqual(errors.length, 0)
  assert(!frames.resources.has(previous[0]) && frames.resources.has(previous[1]))
  assert(frames.candidate === cut && frames.presented.frame.sequence < sequence)
  await assert.rejects(async () => abi.retireMeshes(sequence, [previous[0]]),
    worker ? /previously presented/ : /Terra status 2/)
  if (worker) {
    const cells = [{key: 'whole', bounds: {minimumU: 0, maximumU: 1, minimumV: 0, maximumV: 1}}]
    assert.strictEqual(await abi.createPartitionTask(previous[0], cells, 8 * 1024 * 1024).promise, null,
      'Worker retained a released CPU mesh')
    assert((await abi.createPartitionTask(previous[1], cells, 8 * 1024 * 1024).promise).length > 0,
      'Worker released an unsubmitted neighbour')
  } else {
    assert.deepStrictEqual(abi.getMeshResources(), cut.draws, 'Local receipt mutated the candidate')
  }
  assert(await receipts.present(sequence))
  assert.strictEqual(frames.resources.size, 2)
  await abi.setPlanarLevel(1)
  const returned = await read()
  assert.strictEqual(returned.draws.length, 4)
  assert.strictEqual(returned.additions.length, 4, 'Returning to an evicted host cut skipped its transfer')
  assert(await receipts.present(returned.frame.sequence))
}
