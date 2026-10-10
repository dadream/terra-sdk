const assert = require('assert')
const {MeshFrames} = require('../../sdk/js/terrain/terra_mesh_frames')
const {MeshReceipts} = require('../../sdk/js/terrain/mesh_receipts')
const {TerrainWorkerHost, install} = require('../../adapters/wasm/terra_worker_host')
const {TerrainWorkerClient} = require('../../adapters/wasm/terra_worker_client')

function packet(sequence, ids, added = ids) {
  return {frame: {sequence}, draws: ids.map(resourceId => ({resourceId})),
    indices: new Uint16Array([0, 1, 2]), additions: added.map(resourceId => ({resourceId,
      positions: new Float32Array(9), textureUv: new Float32Array(6)}))}
}
function fixture() {
  const frames = new MeshFrames()
  frames.adopt(packet(1, [1, 2, 3, 4])); frames.present(1)
  frames.adopt(packet(2, [4, 5, 6], [5, 6]))
  return frames
}
const ids = map => Array.from(map.keys()).sort((a, b) => a - b)
const retained = values => new Map(values.map(id => [id, true]))
const deferred = () => {
  let resolve, reject
  const promise = new Promise((a, b) => {resolve = a; reject = b})
  return {promise, resolve, reject}
}

function testAdmission() {
  const frames = new MeshFrames()
  frames.adopt(packet(1, [1])); frames.present(1)
  const displayed = frames.presented, mesh = frames.resources.get(1), indices = frames.indices
  const copied = frames.copiedBytes
  const unchanged = () => {
    assert.strictEqual(frames.presented, displayed)
    assert.strictEqual(frames.candidate, null)
    assert.strictEqual(frames.resources.get(1), mesh)
    assert.deepStrictEqual(ids(frames.resources), [1])
    assert.strictEqual(frames.indices, indices)
    assert.strictEqual(frames.copiedBytes, copied)
  }
  const invalid = [packet(2, [1, 2]), packet(2, [2], [2, 2]),
    packet(2, [2], [2, 3]), packet(2, [2, 3], [2])]
  const malformed = packet(2, [2])
  malformed.additions[0].textureUv = new Float32Array(4)
  invalid.push(malformed)
  for (const value of invalid) { assert.throws(() => frames.adopt(value)); unchanged() }
  const next = packet(2, [1, 2, 3], [2, 3])
  const abi = {
    updateStep: () => next.frame, getUpdateState: () => ({}),
    getMeshResources: () => next.draws,
    copyMeshResource(draw) {
      if (draw.resourceId === 3) throw new Error('mesh copy failed')
      return next.additions.find(value => value.resourceId === draw.resourceId)
    },
    getIndices() { throw new Error('Existing indices should be reused') }
  }
  assert.throws(() => frames.read(abi, 1, {}), /mesh copy failed/)
  unchanged()
  let copies = 0
  abi.copyMeshResource = draw => { ++copies; return next.additions.find(value => value.resourceId === draw.resourceId) }
  next.draws.push({resourceId: 2})
  const accepted = frames.read(abi, 1, {})
  assert.strictEqual(copies, 2, 'Repeated draws copied the same resource again')
  assert.strictEqual(accepted.resources.get(1), mesh)
  assert.strictEqual(accepted.indices, indices)
  assert.strictEqual(frames.copiedBytes, copied + 120)
  assert.deepStrictEqual(ids(frames.resources), [1, 2, 3])
  assert(frames.present(2))
}

async function main() {
  testAdmission()
  const frames = fixture(), candidate = frames.candidate
  const snapshot = Object.assign({}, frames.presented)
  for (const [sequence, resources] of [[1, [1]], [2, [1, 4]], [2, [1, 99]],
    [2, [1, 1]], [2, [0]], [2, [-1]], [2, [1.5]], [2, [0x100000000]]]) {
    assert.throws(() => frames.retire(sequence, resources))
    assert.deepStrictEqual(ids(frames.resources), [1, 2, 3, 4, 5, 6], 'Invalid retirement mutated ownership')
  }
  frames.retire(2, [1])
  assert.deepStrictEqual(ids(frames.presented.resources), [2, 3, 4])
  assert.deepStrictEqual(frames.presented.additions.map(r => r.resourceId), [2, 3, 4])
  assert.deepStrictEqual(frames.presented.draws.map(r => r.resourceId), [2, 3, 4])
  assert(!frames.resources.has(1) && frames.candidate === candidate)
  assert.strictEqual(frames.retiredBytes, 60)
  assert.strictEqual(frames.retiredCount, 1)
  assert.deepStrictEqual(ids(snapshot.resources), [1, 2, 3, 4], 'Display retirement invalidated an active immutable job')
  assert.strictEqual(snapshot.draws.length, 4)
  assert.throws(() => frames.retire(2, [1]), /previously presented/)
  assert.strictEqual(frames.presented.frame.sequence, 1, 'Local receipt acknowledged the complete candidate')

  const events = [], wait = deferred(), entered = deferred(), errors = []
  const queued = fixture()
  let owner = {async retireMeshes(sequence, values) {
    events.push(['retire', sequence, values])
    if (events.length === 1) {entered.resolve(); await wait.promise}
  }, async presentFrame(sequence) { events.push(['present', sequence]) }}
  const receipts = new MeshReceipts(queued, () => owner, error => errors.push(error))
  const first = receipts.retire(2, retained([2, 3, 4, 5]))
  await entered.promise
  const second = receipts.retire(2, retained([3, 4, 5]))
  receipts.retire(2, retained([4, 5, 6]))
  assert.strictEqual(first, second, 'An unbounded RPC queue grew behind retirement')
  const full = receipts.present(2)
  await Promise.resolve()
  assert.strictEqual(events.length, 1, 'Full receipt overtook an in-flight local receipt')
  assert(queued.resources.has(1), 'Host released its mesh before owner acknowledgement')
  wait.resolve()
  assert(await full)
  await first
  assert.deepStrictEqual(events, [['retire', 2, [1]], ['retire', 2, [2, 3]], ['present', 2]])
  assert.deepStrictEqual(ids(queued.resources), [4, 5, 6])
  assert.strictEqual(queued.retiredBytes, 180)
  assert.strictEqual(errors.length, 0)

  const failed = fixture()
  owner = {async retireMeshes() {throw new Error('owner failed')}, async presentFrame() {}}
  const retry = new MeshReceipts(failed, () => owner, error => errors.push(error))
  assert.strictEqual(await retry.retire(2, retained([2, 3, 4, 5])), false)
  assert(failed.resources.has(1), 'Failed RPC released CPU ownership')
  assert.strictEqual(errors.length, 1)
  assert(await retry.present(2), 'Full receipt could not recover from local failure')
  assert.deepStrictEqual(ids(failed.resources), [4, 5, 6])

  const reset = fixture(), oldWait = deferred(), oldEntered = deferred()
  owner = {async retireMeshes() {oldEntered.resolve(); await oldWait.promise}, presentFrame() {}}
  const generations = new MeshReceipts(reset, () => owner, error => errors.push(error))
  const old = generations.retire(2, retained([2, 3, 4, 5]))
  await oldEntered.promise
  generations.clear(); reset.clear()
  // Reuse the numeric IDs/sequence in a new Worker; old completion must do nothing.
  Object.assign(reset, fixture())
  owner = {async retireMeshes() {}, async presentFrame() {}}
  oldWait.resolve()
  assert.strictEqual(await old, false)
  assert(reset.resources.has(1))
  assert(await generations.retire(2, retained([2, 3, 4, 5])))
  assert(!reset.resources.has(1))
  assert(await generations.present(2))

  let nativeRetired = 0
  const host = new TerrainWorkerHost()
  host.frames = fixture()
  host.abi = {retireMeshes(sequence, values) {nativeRetired += values.length}, presentFrame() {}}
  const active = Object.assign({}, host.frames.presented)
  await assert.rejects(host.handle({type: 'retire', sequence: 2, ids: [1, 5]}))
  assert.strictEqual(nativeRetired, 0, 'Worker validated after mutating the native owner')
  await host.handle({type: 'retire', sequence: 2, ids: [1]})
  assert.strictEqual(nativeRetired, 1)
  assert(!host.frames.resources.has(1) && active.resources.has(1))
  await host.handle({type: 'present', sequence: 2})
  assert.deepStrictEqual(ids(host.frames.resources), [4, 5, 6])

  // Both receipts must outrank background work and retain their FIFO order.
  const order = [], gate = deferred(), inWork = deferred()
  const original = TerrainWorkerHost.prototype.handle
  TerrainWorkerHost.prototype.handle = async function (message) {
    if (message.type === 'busy') {inWork.resolve(); await gate.promise; await this.yieldWork()}
    order.push(message.type)
    return true
  }
  let client
  try {
    const scope = {postMessage: message => worker.onmessage({data: message})}
    const worker = {postMessage: message => scope.onmessage({data: message}), terminate() {}}
    install(scope)
    client = new TerrainWorkerClient(worker)
    const busy = client.send({type: 'busy'})
    await inWork.promise
    const background = client.send({type: 'background'})
    const local = client.retireMeshes(2, [1])
    const complete = client.presentFrame(2)
    gate.resolve()
    await Promise.all([busy, background, local, complete])
    assert.deepStrictEqual(order, ['retire', 'present', 'busy', 'background'])
  } finally {
    if (client) client.destroy()
    TerrainWorkerHost.prototype.handle = original
  }
  console.log('Local mesh ownership, immutable jobs, receipt ordering, failure and reset contracts passed.')
}
const deadline = setTimeout(() => {
  console.error('Mesh receipt contract did not finish'); process.exit(1)
}, 10000)
main().catch(error => { console.error(error.stack); process.exitCode = 1 }).finally(() => clearTimeout(deadline))
