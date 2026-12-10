'use strict'

const assert = require('assert')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')
const {FramePipeline} = require('../../sdk/js/runtime/frame_pipeline')
const {RequestQueue} = require('../../sdk/js/runtime/request_queue')
const {createCloudbaseTransport, createMiniProgramTransport} = require('../../adapters/miniprogram/transport')

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return {promise, resolve, reject}
}
function observe(promise) {
  const result = {settled: false}
  promise.then(value => Object.assign(result, {settled: true, value}), error => Object.assign(result, {settled: true, error}))
  return result
}
async function flush() { for (let i = 0; i < 24; ++i) await Promise.resolve() }
function clock() {
  const timers = new Map(), frames = new Map(); let serial = 0, turns = 0
  const platform = {nowMs: () => 0,
    setTimer(callback) { const id = ++serial; timers.set(id, callback); return id }, clearTimer(id) { timers.delete(id) },
    scheduleFrame(callback) { const id = ++serial; frames.set(id, callback); return id }, cancelFrame(id) { frames.delete(id) }}
  return {timers, frames, platform, async drain() {
    await flush(); let iterations = 0
    while (timers.size) {
      assert(++iterations < 1000, 'Pipeline polled pending asynchronous work')
      const [id, callback] = timers.entries().next().value; timers.delete(id); callback(); ++turns; await flush()
    }
    return turns
  }}
}
function mockTransport(supportsPhysicalAbort = false) {
  const calls = []
  return {calls, fetch(url, options) {
    const result = deferred(), call = {url, options, aborts: 0, ...result}; calls.push(call)
    return {promise: result.promise, supportsPhysicalAbort, abort() { ++call.aborts; return supportsPhysicalAbort }}
  }}
}
function setup(options = {}, transport = mockTransport()) {
  const time = clock(), tasks = new TaskRunner(time.platform, {maximumSteps: 1})
  const pipeline = new FramePipeline({tasks, transport, maximumConcurrentRequests: 2, maximumInputBytes: 128,
    maximumEntries: 8, maximumDemands: 16, ...options})
  const source = pipeline.createSource('dataset-v1')
  return {time, tasks, pipeline, source, transport}
}
function request(pipeline, source, key, options = {}) {
  const handle = pipeline.request({source, key, url: '/' + key, maxBytes: 16, ...options})
  return {...handle, result: observe(handle.promise), completion: observe(handle.done)}
}
function resolve(call, bytes = 4, status = 200) {
  call.resolve({status, headers: {}, data: new Uint8Array(bytes)})
}
async function clean(test) {
  const done = test.pipeline.destroy(); await test.time.drain(); await done
  const state = test.pipeline.stats()
  for (const name of ['logicalDemand', 'physicalInFlight', 'nonAbortableInFlight', 'queued', 'entries', 'sources', 'inputBytes'])
    assert.strictEqual(state[name], 0, name + ' survived destroy')
  assert.strictEqual(test.time.timers.size, 0); assert.strictEqual(test.time.frames.size, 0)
  assert.strictEqual(test.tasks.stats().pendingTasks, 0)
}

async function priorityAndLateReuse() {
  const test = setup(), {pipeline: p, source: s, transport: t, time} = test
  const a = request(p, s, 'a', {priority: 1}), b = request(p, s, 'b', {priority: 2}), c = request(p, s, 'c', {priority: 3})
  await time.drain(); assert.deepStrictEqual(t.calls.map(call => call.url), ['/c', '/b'])
  a.cancel(); b.cancel(); c.cancel(); await flush()
  assert.strictEqual(p.stats().logicalDemand, 0); assert.strictEqual(p.stats().queued, 0)
  assert.strictEqual(p.stats().physicalInFlight, 2); assert.strictEqual(p.stats().physicalBytes, 64)
  assert.deepStrictEqual(p.inputCounts(test.source), {active:2,queued:0})
  assert(a.completion.settled); assert(!b.completion.settled); assert(!c.completion.settled)
  const d = request(p, s, 'd', {priority: 4}); await time.drain()
  assert.strictEqual(t.calls.length, 2); assert(p.stats().admissionLimited)
  resolve(t.calls[0]); await time.drain(); assert.strictEqual(t.calls.length, 3)
  assert.strictEqual(p.stats().physicalInFlight, 2); assert.strictEqual(p.stats().residentBytes, 4)
  const reused = request(p, s, 'c'); await flush()
  assert(reused.result.settled); assert.strictEqual(p.stats().cacheHits, 1); assert.strictEqual(t.calls.length, 3)
  reused.result.value.release()
  resolve(t.calls[1], 4, 503); resolve(t.calls[2]); await time.drain()
  assert.strictEqual(p.stats().entries, 2, 'Unowned HTTP errors must not become permanent cache hits')
  assert.strictEqual(p.stats().abandonedReused, 1, 'Discarded late HTTP errors must not count as reused content')
  const d2 = request(p, s, 'd'); await flush()
  assert.strictEqual(d.result.value.data, d2.result.value.data)
  assert.strictEqual(p.stats().logicalDemand, 2)
  d.cancel(); assert.strictEqual(p.stats().logicalDemand, 1)
  d2.result.value.release({cache: false}); assert.strictEqual(p.stats().entries, 1)
  await clean(test)
}

async function renewalAndSourceFence() {
  const test = setup({}, mockTransport(true)), {pipeline: p, source: s, transport: t, time} = test
  const old = request(p, s, 'same'); await time.drain(); old.cancel()
  const renewed = request(p, s, 'same'); await time.drain()
  assert.strictEqual(t.calls.length, 1); assert.strictEqual(t.calls[0].aborts, 1)
  assert(!renewed.result.settled)
  t.calls[0].reject(Object.assign(Error('native abort completed'), {name: 'AbortError'})); await time.drain()
  assert.strictEqual(t.calls.length, 2); assert.strictEqual(p.stats().physicalInFlight, 1)
  assert(!renewed.result.settled); assert.strictEqual(p.stats().renewedAfterAbort, 1)
  resolve(t.calls[1]); await time.drain(); assert(renewed.result.value)
  renewed.result.value.release()

  const stale = request(p, s, 'stale'); await time.drain(); p.releaseSource(s)
  const replacement = p.createSource('dataset-v1') // Even an ABA name change has a new source identity.
  assert.throws(() => request(p, s, 'stale'), /released source/)
  const current = request(p, replacement, 'stale'); await time.drain()
  assert.strictEqual(p.stats().physicalInFlight, 2)
  resolve(t.calls[2]); await time.drain(); assert(!current.result.settled)
  assert(stale.result.error); assert.strictEqual(p.stats().residentBytes, 0)
  resolve(t.calls[3]); await time.drain(); assert(current.result.value)
  assert.strictEqual(p.stats().residentBytes, 4)
  await clean(test)
}

async function byteAdmissionAndBounds() {
  const test = setup({maximumInputBytes: 64, maximumEntries: 3}), {pipeline: p, source: s, transport: t, time} = test
  const pinned = request(p, s, 'pinned', {maxBytes: 24}); await time.drain(); resolve(t.calls[0], 24); await time.drain()
  const blocked = request(p, s, 'blocked', {maxBytes: 24}); await time.drain()
  assert.strictEqual(t.calls.length, 1); assert(p.stats().admissionLimited)
  assert.strictEqual(p.stats().inputBytes, 24, 'Pinned payload cannot be evicted to admit workspace')
  pinned.result.value.release(); await time.drain()
  assert.strictEqual(t.calls.length, 2); assert.strictEqual(p.stats().residentBytes, 0)
  assert.strictEqual(p.stats().physicalBytes, 48)
  resolve(t.calls[1], 24); await time.drain()
  assert(p.stats().peakInputBytes <= 64)
  assert.throws(() => request(p, s, 'oversized', {maxBytes: 33}), error => error.code === 'input_capacity')
  assert.throws(() => request(p, s, 'blocked', {maxBytes: 23}), /inconsistent/)
  const same = request(p, s, 'blocked', {maxBytes: 24}); await flush()
  assert.strictEqual(same.result.value.data, blocked.result.value.data)
  same.cancel(); blocked.result.value.release({cache: false})
  const queued = []
  for (let i = 0; i < 3; ++i) queued.push(request(p, s, 'q' + i))
  assert.throws(() => request(p, s, 'too-many'), error => error.code === 'input_capacity')
  queued.forEach(handle => handle.cancel()); await time.drain()
  assert.strictEqual(p.stats().entries, 0); assert.strictEqual(t.calls.length, 2)
  await clean(test)
}

async function exceptionsAndDestroy() {
  const transport = {fetch() { throw Error('dispatch failed') }}, test = setup({}, transport)
  const failed = request(test.pipeline, test.source, 'fail'); await test.time.drain()
  assert.strictEqual(failed.result.error.message, 'dispatch failed')
  assert.strictEqual(test.pipeline.stats().physicalInFlight, 0); assert(failed.completion.settled)
  await clean(test)

  const pending = setup(), {pipeline: p, source: s, time, transport: t} = pending
  const a = request(p, s, 'a'), b = request(p, s, 'b'), c = request(p, s, 'queued')
  pending.tasks.scheduleFrame(() => { throw Error('Destroyed pipeline retained frame') })
  await time.drain(); const done = p.destroy(), state = observe(done)
  assert.strictEqual(done, p.destroy()); await time.drain()
  assert(a.result.error && b.result.error && c.result.error)
  assert(!state.settled); assert.strictEqual(p.stats().physicalBytes, 64)
  resolve(t.calls[0]); await time.drain(); assert(!state.settled); assert.strictEqual(p.stats().physicalInFlight, 1)
  t.calls[1].reject(Error('network exit')); await time.drain(); assert(state.settled)
  await clean(pending)

  // An adapter contract error with a usable promise still owns physical work.
  const physical = deferred(), invalid = setup({}, {fetch: () => ({promise: physical.promise})})
  const bad = request(invalid.pipeline, invalid.source, 'invalid'); await invalid.time.drain()
  const draining = observe(invalid.pipeline.destroy()); await invalid.time.drain(); assert(!draining.settled)
  physical.resolve({status: 200, data: new Uint8Array(1)}); await invalid.time.drain()
  assert(draining.settled); assert(bad.result.error); await clean(invalid)
}

async function actualAdapters() {
  const calls = [], cloud = {callContainer() { const row = deferred(); calls.push(row); return row.promise }}
  const test = setup({maximumConcurrentRequests: 1}, createCloudbaseTransport({cloud}, {envId: 'test', serviceName: 'terra'}))
  const {pipeline: p, source: s, time} = test
  const first = request(p, s, 'first'); await time.drain(); first.cancel()
  const next = request(p, s, 'next'); await time.drain(); assert.strictEqual(calls.length, 1)
  assert.strictEqual(p.stats().nonAbortableInFlight, 1)
  calls[0].resolve({statusCode: 200, data: new Uint8Array([42]).buffer}); await time.drain()
  assert.strictEqual(calls.length, 2); assert.strictEqual(p.stats().abandonedReused, 1)
  const late = request(p, s, 'first'); await flush(); assert.strictEqual(late.result.value.data[0], 42)
  late.cancel(); calls[1].resolve({statusCode: 200, data: new Uint8Array(1).buffer}); await time.drain()
  next.cancel(); await clean(test)

  const nativeCalls = [], mini = setup({maximumConcurrentRequests: 1}, createMiniProgramTransport({request(options) {
    const row = {options, aborts: 0}; nativeCalls.push(row); return {abort() { ++row.aborts }}
  }}))
  const one = request(mini.pipeline, mini.source, 'one'); await mini.time.drain(); one.cancel()
  const two = request(mini.pipeline, mini.source, 'two'); await mini.time.drain()
  nativeCalls[0].options.fail({errMsg: 'abort'}); await mini.time.drain()
  assert.strictEqual(nativeCalls.length, 1); assert.strictEqual(mini.pipeline.stats().physicalInFlight, 1)
  nativeCalls[0].options.complete(); await mini.time.drain(); assert.strictEqual(nativeCalls.length, 2)
  nativeCalls[1].options.success({statusCode: 200, data: new Uint8Array([9]).buffer}); await mini.time.drain()
  assert(!two.result.settled); assert.strictEqual(mini.pipeline.stats().physicalInFlight, 1)
  nativeCalls[1].options.complete(); await mini.time.drain(); assert.strictEqual(two.result.value.data[0], 9)
  await clean(mini)
}

function queueContract() {
  const queue = new RequestQueue(), rows = new Set(); let seed = 127, serial = 0
  function random(n) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n }
  for (let i = 0; i < 4000; ++i) {
    const action = random(3), row = [...rows][random(Math.max(1, rows.size))]
    if (!row || action === 0) {
      const next = {serial: ++serial, priority: random(31), queueIndex: -1}; rows.add(next); queue.add(next)
    } else if (action === 1) { row.priority = random(31); queue.update(row) }
    else { rows.delete(row); queue.remove(row); assert.strictEqual(row.queueIndex, -1) }
    const ordered = [...rows].sort((a, b) => b.priority - a.priority || a.serial - b.serial)
    assert.strictEqual(queue.peek(), ordered[0]); assert.strictEqual(queue.length, rows.size)
  }
  for (const row of rows) queue.remove(row)
  assert.strictEqual(queue.length, 0)
}

async function main() {
  queueContract()
  await priorityAndLateReuse(); await renewalAndSourceFence(); await byteAdmissionAndBounds()
  await exceptionsAndDestroy(); await actualAdapters()
  console.log('FramePipeline inputs: deterministic priority, immediate queued cancellation, bounded physical slots/bytes, leases, source fencing, late reuse and drained destroy passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
