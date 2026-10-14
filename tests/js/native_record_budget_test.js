const assert = require('assert')
const {ResourceLedger} = require('../../sdk/js/resources/resource_ledger')
const {NativeRecordBudget} = require('../../sdk/js/resources/native_record_budget')
const {TerrainWorkerClient} = require('../../adapters/wasm/terra_worker_client')

async function main() {
  const ledger = new ResourceLedger(100), budget = new NativeRecordBudget(ledger)
  let replyA, replyB
  const a = budget.run(40, () => new Promise(resolve => {replyA = resolve}))
  const b = budget.run(40, () => new Promise(resolve => {replyB = resolve}))
  budget.observe(70)
  replyB(); await b
  assert.strictEqual(ledger.bytes, 80, 'One receipt prematurely refunded another producer')
  replyA(); await a
  assert.strictEqual(ledger.bytes, 70)
  let produced = 0
  const waiting = budget.run(40, () => {++produced; budget.observe(90)})
  await Promise.resolve()
  assert.strictEqual(produced, 0, 'Unfunded record production started')
  budget.observe(50)
  await waiting
  assert.strictEqual(ledger.bytes, 90)
  const cancelled = budget.run(40, () => {throw new Error('cancelled producer ran')})
  cancelled.cancel()
  await assert.rejects(cancelled, /cancelled/)
  assert.strictEqual(ledger.bytes, 90)
  assert.throws(() => budget.observe(91), /exceeded its credit/)
  budget.observe(40)
  const failed = budget.run(30, () => {budget.observe(40); return Promise.reject(new Error('bad record'))})
  await assert.rejects(failed, /bad record/)
  assert.strictEqual(ledger.bytes, 40)
  budget.close(); assert.strictEqual(ledger.bytes, 0)

  // A rejected RPC is not the end of an asynchronous platform producer.
  // Native record and mesh work both remain funded until termination receipt.
  let client, terminate, posted
  const shared = new ResourceLedger(100)
  const worker = {
    postMessage(message) {posted = message},
    terminate() {return new Promise(resolve => {terminate = resolve})}
  }
  client = new TerrainWorkerClient(worker, {workerTimeoutMs: 1000})
  client.setResourceLedger(shared)
  client.nativeBudget.begin(shared.reserve('mesh-native', 20))
  client.manifest = {patchDimension: 2}
  const request = client.produceRecord(36, 'submitRecord', [])
  let releasedInput = false
  request.catch(() => {releasedInput = true})
  const rejected = assert.rejects(request, /destroyed/)
  assert.strictEqual(posted.recordCreditBytes, 36)
  const terminated = client.destroy()
  await Promise.resolve()
  assert(!releasedInput, 'RPC rejection allowed input credit to return before termination')
  client.nativeBudget.finish()
  assert.strictEqual(shared.bytes, 56, 'Termination in progress refunded native producers')
  terminate(); await terminated; await rejected
  assert(releasedInput)
  assert.strictEqual(shared.bytes, 0)

  // Replies report actual native ownership even when the operation fails.
  let receive
  const owned = new ResourceLedger(100)
  const remote = new TerrainWorkerClient({terminate() {}, postMessage(message) {
    receive = () => remote.receive({id: message.id, nativeRevision: 1, nativeBytes: 0,
      recordBytes: 20, error: 'decode failed'})
  }})
  remote.setResourceLedger(owned)
  const failure = remote.produceRecord(40, 'submitRecord', [])
  const checked = assert.rejects(failure, /decode failed/)
  assert.strictEqual(owned.bytes, 40)
  receive(); await checked
  assert.strictEqual(owned.bytes, 20, 'Failed RPC lost actual retained native ownership')
  remote.destroy(); assert.strictEqual(owned.bytes, 0)
  console.log('Native record grants, queued cancellation, concurrent receipts and producer termination passed')
}
const deadline = setTimeout(() => {console.error('Native record credit contract did not finish'); process.exit(1)}, 10000)
main().catch(error => {console.error(error); process.exitCode = 1}).finally(() => clearTimeout(deadline))
