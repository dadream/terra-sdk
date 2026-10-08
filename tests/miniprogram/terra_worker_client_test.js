const assert = require('assert')
const { MessageChannel } = require('worker_threads')
const { TerrainWorkerClient } = require('../../apps/miniprogram/utils/terra_worker_client')

async function main() {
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
          worker.onmessage({data: {id: message.id, value: {ready: true}}})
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
  console.log('Worker timeout, fatal notification, late reply, and recovery bytes contracts passed.')
}
main().catch(error => { console.error(error.stack); process.exitCode = 1 })
