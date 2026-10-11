const assert = require('assert')
const { MessageChannel } = require('worker_threads')
const {MeshFrames} = require('../../sdk/js/terrain/terra_mesh_frames')
const { TerrainWorkerClient } = require('../../adapters/wasm/terra_worker_client')

async function main() {
  const views = []
  const atomic = new TerrainWorkerClient({postMessage: value => views.push(value), terminate() {}})
  atomic.setGlobeTarget(0, 0)
  atomic.setCamera({longitudeDegrees: 120, latitudeDegrees: 40, yawRadians: 1, distance: 6500000})
  assert.strictEqual(views.length, 2)
  assert.deepStrictEqual(views[1].camera, {longitudeDegrees: 120, latitudeDegrees: 40, yawRadians: 1, distance: 6500000},
    'A complete camera publication mixed old target coordinates with a new orientation')
  atomic.setGlobeTarget(120, 40)
  assert.strictEqual(views.length, 2, 'An unchanged target created a redundant view revision')
  atomic.destroy()
  const failedMessages = []
  const receiver = new TerrainWorkerClient({terminate() {}, postMessage(message) {
    failedMessages.push(message)
    Promise.resolve().then(() => receiver.receive({id: message.id, value: message.type === 'step'
      ? {sequence: 7, draws: [], missing: [], nativePlan: {id: 9, residentBytes: 0,
        additionalBytes: 0, reclaimableBytes: 0, maximumBytes: 67108864}} : message.type === 'materialize'
      ? {frame: {sequence: 7}, draws: [], additions: [{resourceId: 1}], indices: new Uint16Array(3)} : true}))
  }})
  try {
    await assert.rejects(receiver.step(1, {}, new MeshFrames()))
    assert.deepStrictEqual(failedMessages.map(m => m.type), ['step', 'materialize', 'discard-plan', 'discard'])
    assert.strictEqual(failedMessages[2].planId, 9)
    assert.strictEqual(failedMessages[3].sequence, 7, 'Failed preparation left the producer candidate held')
    assert.strictEqual(receiver.pending.size, 0)
  } finally { receiver.destroy() }
  const sent = []
  const partitionClient = new TerrainWorkerClient({postMessage: message => sent.push(message), terminate() {}})
  assert.throws(() => partitionClient.createPartitionTask(1, []), /credit is required/)
  const partition = partitionClient.createPartitionTask(1, [], 1024)
  assert.strictEqual(sent[0].maximumBytes, 1024)
  const partitionId = sent[0].id
  partitionClient.receive({id: partitionId, progress: true, value: {pending: true}})
  assert(partitionClient.pending.has(partitionId), 'A continuation closed the partition request')
  partition.cancel()
  assert.deepStrictEqual(sent[1], {type: 'cancel-partition', id: partitionId})
  partitionClient.receive({id: partitionId, value: []})
  assert.strictEqual(await partition.promise, null, 'A late completion overrode explicit cancellation')
  assert.strictEqual(partitionClient.pending.size, 0)
  const sample = partitionClient.sampleTerrain(116.4, 39.9)
  const message = sent[sent.length - 1]
  assert.deepStrictEqual(message.args, [116.4, 39.9])
  const rejectedQuery = assert.rejects(sample, /destroyed/)
  partitionClient.destroy()
  await rejectedQuery
  for (const failure of ['timeout', 'error', 'post']) {
    let terminated = 0, failures = 0
    const worker = { postMessage() { if (failure === 'post') throw new Error('post failed') },
      terminate() { ++terminated } }
    const client = new TerrainWorkerClient(worker, {workerTimeoutMs: 15, onFatal() { ++failures }})
    const first = client.send({type: 'step'})
    const second = client.send({type: 'imagery'})
    const rejected = Promise.all([assert.rejects(first), assert.rejects(second)])
    if (failure === 'error') worker.onerror({message: 'Worker failed'})
    await rejected
    assert.strictEqual(client.destroyed, true)
    assert.strictEqual(client.pending.size, 0)
    assert.strictEqual(terminated, 1)
    assert.strictEqual(failures, 1, 'Fatal failure must notify recovery exactly once')
    worker.onmessage({data: {id: 1, value: {frame: {sequence: 1}}}})
    client.destroy()
    assert.strictEqual(terminated, 1, 'Late replies or destruction must not resurrect a failed owner')
  }
  let initialized
  const original = new Uint8Array([1, 2, 3]).buffer
  const client = await TerrainWorkerClient.create({wasmBytes: original.slice(0),
    workerFactory: () => {
      const worker = {terminate() {}, postMessage(message, transfer) {
        const {port1, port2} = new MessageChannel()
        port2.once('message', value => {
          initialized = value
          port1.close(); port2.close()
          worker.onmessage({data: {id: message.id, value: {ready: true, protocol: message.protocol}}})
        })
        port1.postMessage(message, transfer)
      }}
      return worker
    }})
  assert.deepStrictEqual(Array.from(new Uint8Array(initialized.bytes)), [1, 2, 3])
  assert.deepStrictEqual(Array.from(new Uint8Array(client.wasmBytes)), [1, 2, 3],
    'Recovery must retain an owned Wasm copy after transfer')
  assert.strictEqual(original.byteLength, 3)
  client.destroy()
  let mismatchedTerminated = 0
  await assert.rejects(TerrainWorkerClient.create({wasmBytes: original.slice(0), workerFactory: () => {
    const worker = {terminate() { ++mismatchedTerminated }, postMessage(message) {
      Promise.resolve().then(() => worker.onmessage({data: {id: message.id, value: {ready: true}}}))
    }}
    return worker
  }}), /protocol mismatch/)
  assert.strictEqual(mismatchedTerminated, 1, 'A Worker without output-credit enforcement remained active')
  console.log('Worker timeout, fatal notification, late reply, and recovery bytes contracts passed.')
}
main().catch(error => { console.error(error.stack); process.exitCode = 1 })
