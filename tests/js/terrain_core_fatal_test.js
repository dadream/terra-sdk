'use strict'

const assert = require('assert'), fs = require('fs'), path = require('path')
const {Worker, isMainThread, parentPort, workerData} = require('worker_threads')
const {performance} = require('perf_hooks')
const {instantiate} = require('../../adapters/wasm/lightweight/terra_abi')
const {TerrainCoreFacade} = require('../../adapters/wasm/lightweight/core_facade')
const {TerrainCoreWorkerEndpoint} = require('../../adapters/wasm/lightweight/core_worker_endpoint')
const {TerrainCoreWorkerFacade} = require('../../adapters/wasm/lightweight/core_worker_facade')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')

const cap = 16 * 1024 * 1024
const base = {threshold: .001, budget: {topologyChanges: 0}}
const camera = {width: 640, height: 360, longitude: 0, latitude: 0, range: 12756000}
function runner() {
  return new TaskRunner({nowMs: () => performance.now(), setTimer: setTimeout, clearTimer: clearTimeout,
    scheduleFrame: setImmediate, cancelFrame: clearImmediate})
}
async function createCore(file, tasks, exhaust) {
  const core = await instantiate(fs.readFileSync(file), {radius: 6378000, heightScale: .015625, maximumMemoryBytes: cap})
  if (exhaust) {
    const submit = core.submitRecords.bind(core)
    core.submitRecords = rows => {
      if (rows.some(row => row.kind === 2)) {
        for (const size of [1048576, 4096, 256]) while (core.exports.terra_alloc(size)) { /* Fill the real bounded arena. */ }
      }
      return submit(rows)
    }
  }
  return new TerrainCoreFacade({core, tasks})
}
async function exhaust(facade) {
  const dir = path.resolve(__dirname, '../../testdata/miniprogram/navigation_terrain')
  const records = JSON.parse(fs.readFileSync(path.join(dir, 'terrain-records.json'))).records
  const binary = fs.readFileSync(path.join(dir, 'terrain-records.bin'))
  const input = (row, stored) => ({...row, data: binary.subarray(stored.offset, stored.offset + stored.bytes)})
  const initial = await facade.exchange({...base, camera}).promise
  const roots = Array.from(initial.requests).filter(row => row.kind === 1)
  assert.strictEqual(roots.length, 8)
  for (let first = 0; first < roots.length; first += 2) {
    const batch = roots.slice(first, first + 2).map(row => input(row,
      records.find(item => item.key.join('/') === [row.kind, ...row.id].join('/'))))
    assert.deepStrictEqual((await facade.exchange({...base, records: batch}).promise).statuses, [0, 0])
  }
  let lease
  for (let i = 0; i < 24 && !lease; ++i) lease = (await facade.exchange({...base, capture: true}).promise).capture
  assert(lease && lease.draws.length === 16)
  const held = lease.retain(), detail = records.find(item => item.key[0] === 2 && item.status === 200 &&
    roots.some(row => row.id.join('/') === item.key.slice(1).join('/')))
  assert(detail)
  const failure = facade.exchange({...base, records: [input({kind: 2, level: 0, id: detail.key.slice(1)}, detail)]})
  const queued = facade.exchange({...base, capture: true})
  const checks = await Promise.all([failure, queued].map(job => job.promise.then(() => null, error => error)))
  assert(checks.every(error => error && error.code === 'core_fatal'), 'A poisoned instance completed a queued operation')
  assert.strictEqual(checks[0].operation, 'terra_submit_records')
  assert.strictEqual(checks[0].wasmMemoryBytes, cap)
  assert.throws(() => facade.exchange(base), error => error.code === 'core_fatal' && !error.retryable)
  lease.release(); held.release()
  await facade.destroy()
  const state = facade.stats()
  assert(state.closed && state.lastCoreStats.fatal && !state.lastCoreStats.nativeStateValid && state.lastCoreStats.nativeDiscarded)
  assert.strictEqual(state.jobs + state.captures, 0)
  assert.deepStrictEqual(facade.memoryBudget(), {maximumBytes: cap, highWaterBytes: cap, released: true})
}
async function geometryTraps(file) {
  for (const operation of ['terra_sample_surface', 'terra_prepare_geometry']) {
    const core = await instantiate(fs.readFileSync(file), {radius: 6378000, heightScale: .015625, maximumMemoryBytes: cap})
    const invoke = operation === 'terra_sample_surface'
      ? () => core.samplePage(1, 0, 0, 256)
      : () => core.exports.terra_prepare_geometry(8, 1, 0, 512)
    let calls = 0
    core.nativeExports = {...core.nativeExports, [operation]() { ++calls; throw Error('injected geometry trap') }}
    try {
      assert.throws(invoke, e => e.code === 'core_fatal' && e.operation === operation && !e.retryable)
      assert.throws(invoke, e => e === core.failure)
      assert.throws(() => core.exports.terra_alloc(8), e => e === core.failure)
      assert.strictEqual(calls, 1)
    } finally { core.destroy() }
    assert(core.stats().nativeDiscarded)
  }
}
async function main() {
  const file = path.resolve(process.argv[2]), tasks = runner(), direct = await createCore(file, tasks, true)
  const healthy = await createCore(file, tasks, false), worker = new Worker(__filename, {workerData: file})
  const remote = new TerrainCoreWorkerFacade({worker, tasks})
  try {
    await remote.ready
    await geometryTraps(file)
    await exhaust(direct); await exhaust(remote)
    assert.strictEqual(remote.stats().stopReceipt, 'drain')
    assert.strictEqual(worker.threadId, -1)
    const recovered = await healthy.exchange({...base, camera}).promise
    assert.strictEqual(Array.from(recovered.requests).filter(row => row.kind === 1).length, 8)
  } finally {
    await Promise.all([direct.destroy(), remote.destroy(), healthy.destroy()])
    await worker.terminate(); await tasks.destroy()
  }
}
if (isMainThread) {
  const deadline=setTimeout(()=>{throw Error('Fatal isolation did not drain')},80000)
  main().then(() => console.log('terrain_core_fatal verified')).catch(error => { console.error(error); process.exitCode = 1 }).finally(()=>clearTimeout(deadline))
}
else (async () => {
  const tasks = runner(), facade = await createCore(workerData, tasks, true)
  new TerrainCoreWorkerEndpoint({facade, tasks, port: {
    postMessage: (value, transfers) => parentPort.postMessage(value, transfers),
    subscribe(listener) { parentPort.on('message', listener); return () => parentPort.removeListener('message', listener) }
  }})
})().catch(error => { setImmediate(() => { throw error }) })
