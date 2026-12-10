'use strict'

const assert = require('assert'), {EventEmitter} = require('events')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')
const {TerrainCoreWorkerFacade} = require('../../adapters/wasm/lightweight/core_worker_facade')
const {WORKER_PROTOCOL} = require('../../adapters/wasm/lightweight/core_contract')
const {DRAW_BYTES} = require('../../adapters/wasm/lightweight/draw_pages')

function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return {promise, resolve, reject} }
function observe(promise) {
  const result = {settled: false}
  promise.then(value => Object.assign(result, {settled: true, value}), error => Object.assign(result, {settled: true, error}))
  return result
}
async function microtasks() { for (let i = 0; i < 20; ++i) await Promise.resolve() }
const coreStats = {sharedBytes: 8 * 6 * 8 + 12, wasmMemoryBytes: 65536}
const remoteStats = {jobs: 0, captures: 0, lastCoreStats: coreStats}
function drawPage(count = 1, firstSlot = 0) {
  const bytes = new Uint8Array(count * DRAW_BYTES)
  const view = new DataView(bytes.buffer)
  for (let index = 0; index < count; ++index) {
    const offset = index * DRAW_BYTES
    view.setUint32(offset, firstSlot + index, true)
    view.setUint32(offset + 24, 1, true)
  }
  return bytes
}
const request = {threshold: 1, budget: {topologyChanges: 0}}
function layout(count = 3) {
  const weights = new Float64Array(count * 3)
  for (let i = 0; i < count; ++i) weights[i * 3] = 1
  return {uv: new Float32Array(count * 2), sources: new Uint16Array(count * 3), weights}
}

function environment(mode = 'promise') {
  const timers = new Map(); let serial = 0
  const tasks = new TaskRunner({nowMs: () => 0,
    setTimer(fn, ms) { const id = ++serial; timers.set(id, {fn, ms}); return id }, clearTimer(id) { timers.delete(id) },
    scheduleFrame() { throw Error('Unexpected RAF') }, cancelFrame() {}}, {maximumSteps: 1})
  class Worker extends EventEmitter {
    constructor() { super(); this.messages = []; this.calls = 0; this.exit = deferred(); this.failPost = false }
    postMessage(message, transfers) {
      if (this.failPost) throw Error('postMessage failed')
      this.messages.push({message, transfers})
    }
    terminate() {
      ++this.calls
      if (mode === 'throw') throw Error('terminate failed')
      return mode === 'promise' ? this.exit.promise : undefined
    }
  }
  const worker = new Worker(), failures = []
  const facade = new TerrainCoreWorkerFacade({worker, tasks, onFailure: error => failures.push(error)})
  worker.emit('message', {type: 'ready', protocol: WORKER_PROTOCOL, dimension: 2,
    maximumControlJobs: 4, maximumGeometryJobs: 4, maximumDraws: 64, stats: remoteStats})
  async function turn() {
    await microtasks()
    const timer = [...timers].find(([, value]) => value.ms === 0)
    if (timer) { timers.delete(timer[0]); timer[1].fn() }
    await microtasks()
  }
  async function drain() {
    await microtasks()
    for (let i = 0; [...timers.values()].some(value => value.ms === 0); ++i) { assert(i < 1000); await turn() }
  }
  function operation() {
    const batches = worker.messages.filter(row => row.message.type === 'batch')
    return batches[batches.length - 1].message.operations.slice(-1)[0]
  }
  function reply(id, value, error) { worker.emit('message', {type: 'results', results: [{id, value, error}]}) }
  async function capture() {
    const job = facade.exchange({...request, capture: true}); await drain()
    reply(operation().id, {capture: {id: 100 + operation().id, revision: 1, pages: [drawPage()]}, stats: coreStats})
    await drain(); return job.promise
  }
  async function close() {
    const closing = observe(facade.destroy())
    worker.emit('message', {type: 'stopped', stats: remoteStats}); worker.exit.resolve(0)
    if (mode === 'throw') worker.emit('exit', 0)
    await drain(); assert(closing.settled)
    await tasks.destroy(); assert.strictEqual(tasks.stats().pendingTasks, 0)
    assert.strictEqual(timers.size, 0); assert.strictEqual(facade.stats().jobs, 0)
    assert(facade.stats().closed); assert.strictEqual(worker.listenerCount('message'), 0)
  }
  return {worker, facade, tasks, failures, timers, turn, drain, operation, reply, capture, close}
}

async function cancelledResult() {
  const env = environment(), {facade, worker} = env
  try {
    const job = facade.exchange({...request, capture: true}), result = observe(job.promise)
    await env.drain(); const id = env.operation().id
    job.cancel(); await microtasks()
    assert(!result.settled && facade.stats().jobs === 1, 'Sending cancel refunded an active operation')
    env.reply(id, {capture: {id: 81, revision: 1, pages: [drawPage()]}, stats: coreStats})
    await env.drain(); assert(result.error && result.error.name === 'AbortError')
    assert(worker.messages.some(row => row.message.type === 'release' && row.message.capture === 81))
    assert.strictEqual(facade.stats().captures, 0)
  } finally { await env.close() }
}

async function invalidCapturePage() {
  const env = environment(), {facade, worker} = env
  try {
    const job = facade.exchange({...request, capture: true}), result = observe(job.promise)
    await env.drain()
    env.reply(env.operation().id, {capture: {id: 79, revision: 1, pages: [drawPage(1, 1)]}, stats: coreStats})
    await env.drain()
    assert.match(result.error.message, /capture slot sequence/)
    assert.strictEqual(facade.stats().captures, 0)
    assert(worker.messages.some(row => row.message.type === 'release' && row.message.capture === 79))
  } finally { await env.close() }
}

async function localCaptureCancellation() {
  const env = environment(), {facade, worker} = env
  try {
    const job = facade.exchange({...request, capture: true}), result = observe(job.promise)
    await env.drain()
    env.reply(env.operation().id, {capture: {id: 82, revision: 1, pages: [drawPage(64)]}, stats: coreStats})
    await env.turn()
    assert(!result.settled)
    job.cancel(); await microtasks()
    assert(!result.settled && !worker.messages.some(row => row.message.type === 'release'))
    await env.drain()
    assert(result.error && result.error.name === 'AbortError')
    assert.strictEqual(facade.stats().captures, 0)
    assert(worker.messages.some(row => row.message.type === 'release' && row.message.capture === 82))
  } finally { await env.close() }
}

async function geometryCancellation() {
  const env = environment(), {facade, worker} = env
  try {
    const value = await env.capture(), lease = value.capture
    const job = facade.prepareGeometry(lease, 0, layout(600)), result = observe(job.promise)
    lease.release(); await env.drain(); const id = env.operation().id
    assert.strictEqual(facade.stats().captures, 1)
    job.cancel(); await microtasks()
    assert(!result.settled && facade.stats().captures === 1, 'Cancelled preparation lost its physical capture pin')
    env.reply(id, {data: new Float32Array(1800), metric: null})
    await env.drain(); assert(result.error && result.error.name === 'AbortError')
    assert.strictEqual(facade.stats().captures, 0)
    assert.strictEqual(worker.messages.filter(row => row.message.type === 'release').length, 1)
  } finally { await env.close() }
}

async function failedTermination(mode, rejectReceipt = false) {
  const env = environment(mode), {facade, worker} = env
  try {
    const job = facade.exchange(request), result = observe(job.promise)
    await env.drain()
    worker.emit('error', Error('Worker execution failed'))
    const closing = observe(facade.destroy()); await microtasks()
    assert(!result.settled); assert.strictEqual(facade.stats().quarantinedJobs, 1)
    if (mode === 'promise' && !rejectReceipt) {
      assert(!closing.settled)
      worker.exit.resolve(1); await env.drain()
      assert(result.error && closing.error); assert(facade.stats().remoteStopped && facade.stats().closed)
    } else {
      if (rejectReceipt) worker.exit.reject(Error('Native termination receipt rejected'))
      await microtasks()
      assert(closing.error && closing.error.code === 'worker_stop_unproven')
      assert(!result.settled && !facade.stats().remoteStopped)
      assert.strictEqual(facade.stats().jobs, 1)
      // A later genuine exit/ACK is allowed to reclaim quarantined work. The
      // earlier failed destruction remains reported as failed.
      if (mode === 'void') worker.emit('message', {type: 'stopped', stats: remoteStats})
      else worker.emit('exit', 1)
      await env.drain(); assert(result.error); assert.strictEqual(facade.stats().jobs, 0)
    }
    assert.strictEqual(worker.calls, 1); assert.strictEqual(env.failures.length, 1)
  } finally { await env.close() }
}

async function drainedBrowserStop() {
  const env = environment('void'), {facade, worker} = env
  const lease = (await env.capture()).capture
  const remote = facade.prepareGeometry(lease, 0, layout()), stopped = observe(remote.promise)
  await env.drain()
  const closing = observe(facade.destroy()); await microtasks()
  assert(!closing.settled && !stopped.settled)
  worker.emit('message', {type: 'stopped', stats: remoteStats}); await env.drain()
  assert(closing.settled && !closing.error); assert(stopped.error)
  assert(facade.stats().closed && !facade.stats().terminationObservable)
  assert.strictEqual(facade.stats().lastCoreStats.wasmMemoryBytes, 65536, 'Drain ACK was misreported as measured Wasm deallocation')
  lease.release(); await env.close()
}

async function reportedWorkerFailure() {
  const env = environment('void'), {facade, worker} = env
  const result = observe(facade.exchange(request).promise); await env.drain()
  worker.emit('message', {type: 'failure', error: {name: 'Error', message: 'Endpoint failed'}})
  const closing = observe(facade.destroy()); await microtasks()
  assert.strictEqual(worker.calls, 0, 'A cooperative Worker was killed before it could return its stop receipt')
  assert(!result.settled && !closing.settled)
  worker.emit('message', {type: 'stopped', stats: remoteStats}); await env.drain()
  assert(result.error && closing.error && closing.error.message === 'Endpoint failed')
  assert(facade.stats().closed && facade.stats().quarantinedJobs === 0)
  await env.close()
}

async function main() {
  await cancelledResult(); await invalidCapturePage(); await localCaptureCancellation(); await geometryCancellation()
  await failedTermination('promise'); await failedTermination('void'); await failedTermination('throw')
  await failedTermination('promise', true); await drainedBrowserStop(); await reportedWorkerFailure()
  console.log('Core Worker receipts: cancellation retains physical jobs, local capture decode drains, observable exit reclaims, browser failure quarantines, and graceful ACK closes without claiming measured memory release')
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1 })
