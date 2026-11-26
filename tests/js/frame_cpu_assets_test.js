'use strict'

const assert = require('assert')
const {FramePipeline} = require('../../sdk/js/runtime/frame_pipeline')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')
const {planningQuote, planQuadrantLayoutSteps, buildQuadrantLayoutSteps} = require('../../sdk/js/terrain/quadrant_mesh')

function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return {promise, resolve, reject} }
function observe(promise) {
  const state = {settled: false}
  promise.then(value => Object.assign(state, {settled: true, value}), error => Object.assign(state, {settled: true, error}))
  return state
}
async function flush() { for (let i = 0; i < 16; ++i) await Promise.resolve() }
function environment(options = {}) {
  const timers = new Map(), network = []; let serial = 0
  const tasks = new TaskRunner({nowMs: () => 0,
    setTimer(fn) { const id = ++serial; timers.set(id, fn); return id }, clearTimer(id) { timers.delete(id) },
    scheduleFrame() { throw Error('CPU preparation requested rendering') }, cancelFrame() {}}, {maximumSteps: 2})
  const pipeline = new FramePipeline({tasks, maximumCpuBytes: 128, maximumInputBytes: 128, ...options,
    transport: {fetch() {
      const result = deferred(); network.push(result)
      return {promise: result.promise, supportsPhysicalAbort: false, abort() {}}
    }}})
  const source = pipeline.createSource('cpu-test')
  async function turn() {
    await flush()
    if (timers.size) { const [id, fn] = timers.entries().next().value; timers.delete(id); fn() }
    await flush()
  }
  async function drain() {
    await flush()
    for (let i = 0; timers.size; ++i) { assert(i < 10000, 'CPU pipeline failed to drain'); await turn() }
  }
  async function result(job) {
    const state = observe(job.promise); await drain(); assert(state.settled, 'Job is still waiting')
    if (state.error) throw state.error
    return state.value
  }
  async function close() {
    const closed = observe(pipeline.destroy()); await drain(); assert(closed.settled && !closed.error)
    for (const name of ['cpuBytes','cpuWorkBytes','cpuResidentBytes','cpuAssets','cpuPhysicalJobs','cpuLogicalDemand','internalCpuDemand'])
      assert.strictEqual(pipeline.stats()[name], 0, name + ' retained after destroy')
    assert.strictEqual(tasks.stats().pendingTasks, 0); assert.strictEqual(timers.size, 0)
  }
  function request(key, bytes, extra = {}) {
    return pipeline.requestCpuAsset({source, key, footprint: {bytes, workspaceBytes: bytes},
      *prepare() { return {buffers: {data: new Uint8Array(bytes)}} }, ...extra})
  }
  return {pipeline, source, tasks, network, turn, drain, result, close, request}
}

async function sharedOwnershipAndAdmission() {
  const env = environment(), {pipeline, source} = env
  const first = env.request('same', 64), second = env.request('same', 64)
  const a = await env.result(first), b = await second.promise
  assert.strictEqual(a.value.buffers.data, b.value.buffers.data)
  assert.strictEqual(pipeline.stats().cpuResidentBytes, 64)
  assert.throws(() => env.request('same', 65), /identity/)
  const retained = a.retain(); a.release(); assert.throws(() => a.value, /Released/)
  b.release(); assert.strictEqual(pipeline.stats().cpuResidentBytes, 64)
  const input = pipeline.request({source, key: 'network', url: '/record', maxBytes: 32})
  await env.drain(); assert.strictEqual(pipeline.stats().cpuBytes, 128)
  const waiting = env.request('next', 32), ready = observe(waiting.promise)
  await env.drain(); assert(!ready.settled); assert(pipeline.stats().admissionLimited)
  env.network[0].resolve({status: 200, headers: {}, data: new Uint8Array(32)})
  await env.drain(); assert(ready.settled && !ready.error)
  assert.strictEqual(pipeline.stats().cpuBytes, 128)
  ;(await input.promise).release({cache: false}); retained.release(); ready.value.release()
  assert.strictEqual(pipeline.stats().cpuBytes, 0)
  assert.strictEqual(pipeline.stats().peakCpuBytes, 128)
  await env.close()
}

async function dependencyLifetimeAndCancellation() {
  const env = environment(), {pipeline, source} = env
  const raw = await env.result(env.request('raw', 64)), physical = deferred(); let cancellations = 0, borrowed
  const output = env.request('output', 32, {footprint: {bytes: 32, workspaceBytes: 64}, dependencies: [raw],
    prepare(dependencies) { borrowed = dependencies[0]; return {promise: physical.promise, cancel() { ++cancellations }} }})
  raw.release(); await env.drain()
  assert.strictEqual(borrowed.value.buffers.data.length, 64)
  assert.strictEqual(pipeline.stats().cpuBytes, 128)
  const result = observe(output.promise); pipeline.releaseSource(source); await env.drain()
  assert(result.error && result.error.name === 'AbortError'); assert.strictEqual(cancellations, 1)
  assert.strictEqual(pipeline.stats().cpuBytes, 128, 'Cancellation refunded physical work or a borrowed dependency')
  const stopped = observe(pipeline.destroy()); await env.drain(); assert(!stopped.settled)
  assert.strictEqual(borrowed.value.buffers.data.length, 64)
  physical.resolve({buffers: {data: new Uint8Array(32)}}); await env.drain()
  assert(stopped.settled && !stopped.error); assert.throws(() => borrowed.value, /Released/)
  await env.close()
}

async function planningAndExactBackingStorage() {
  const env = environment({maximumCpuBytes: 32768, maximumInputBytes: 32768}), {pipeline} = env
  const raw = await env.result(env.request('raw', 40, {*prepare() {
    return {buffers: {uv: new Float32Array([0,0,1,0,0,1,1,1]), indices: new Uint16Array([0,1,2,3])}}
  }}))
  const planned = env.request('plan', 0, {footprint: planningQuote(raw.value.buffers.uv), dependencies: [raw],
    *prepare([lease]) {
      const {uv, indices} = lease.value.buffers
      return {buffers: {}, metadata: yield* planQuadrantLayoutSteps(uv, indices)}
    }})
  raw.release(); const plan = await env.result(planned), specification = plan.value.metadata
  const built = env.request('layout', specification.bytes, {footprint: specification, dependencies: [plan],
    *prepare([lease]) {
      const {triangles, splitTriangles, ...buffers} = yield* buildQuadrantLayoutSteps(lease.value.metadata)
      return {buffers, metadata: {triangles, splitTriangles}}
    }})
  plan.release(); const layout = await env.result(built)
  assert.strictEqual(layout.byteLength, specification.bytes)
  assert.strictEqual(layout.value.metadata.triangles, 2)
  assert.strictEqual(pipeline.stats().cpuResidentBytes, layout.byteLength + 40)
  layout.release(); assert.strictEqual(pipeline.stats().cpuAssets, 0)

  // Small views cannot hide a large pooled backing store from the reservation.
  await assert.rejects(env.result(env.request('oversize', 32, {*prepare() {
    return {buffers: {data: new Uint8Array(new ArrayBuffer(1024), 0, 32)}}
  }})), /supplied credit/)
  const alias = await env.result(env.request('alias', 64, {*prepare() {
    const buffer = new ArrayBuffer(64)
    return {buffers: {a: new Uint8Array(buffer, 0, 16), b: new Uint32Array(buffer, 16, 4)}}
  }}))
  assert.strictEqual(alias.byteLength, 64, 'Shared backing store was charged more than once within an asset')
  alias.release()
  await assert.rejects(env.result(env.request('hidden', 0, {*prepare() {
    return {buffers: {}, metadata: {hidden: new Uint8Array(16)}}
  }})), /flat and bounded/)
  await env.close()
}

async function failedContractsAndRenewedDemand() {
  const env = environment(), {pipeline} = env
  const raw = await env.result(env.request('raw', 96))
  assert.throws(() => env.request('impossible', 64, {dependencies: [raw]}), /pinned dependencies/)
  const foreign = environment(), other = await foreign.result(foreign.request('other', 16))
  assert.throws(() => env.request('foreign', 16, {dependencies: [other]}), /foreign/)
  other.release(); await foreign.close(); raw.release()
  const physical = deferred()
  const bad = observe(env.request('bad', 64, {prepare: () => physical}).promise)
  await env.drain(); assert(!bad.settled); assert.strictEqual(pipeline.stats().cpuWorkBytes, 64)
  physical.resolve({buffers: {data: new Uint8Array(64)}}); await env.drain()
  assert(bad.error && /cancellation/.test(bad.error.message)); assert.strictEqual(pipeline.stats().cpuBytes, 0)
  let calls = 0, cancelled = 0; const abandoned = deferred()
  const prepare = () => ++calls === 1 ? {promise: abandoned.promise, cancel() { ++cancelled }} :
    (function* () { return {buffers: {data: new Uint8Array(32)}} })()
  const old = env.request('renewed', 32, {prepare}), observed = observe(old.promise)
  await env.drain(); old.cancel()
  const replacement = env.request('renewed', 32, {prepare}); await env.drain()
  assert(observed.error && cancelled === 1 && calls === 1)
  abandoned.reject(Object.assign(Error('stopped'), {name: 'AbortError'}))
  const value = await env.result(replacement); assert.strictEqual(calls, 2); value.release()
  await env.close()
}

async function main() {
  await sharedOwnershipAndAdmission(); await dependencyLifetimeAndCancellation()
  await planningAndExactBackingStorage(); await failedContractsAndRenewedDemand()
  console.log('CPU assets: joint admission, exact backing storage, planned layouts, pinned dependencies, physical cancellation and drained destroy passed')
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1 })
