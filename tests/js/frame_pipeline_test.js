'use strict'

const assert = require('assert')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')
const {FramePipeline} = require('../../sdk/js/runtime/frame_pipeline')
const {lightweightProfile} = require('../../sdk/js/runtime/lightweight_profile')
const {RequestQueue} = require('../../sdk/js/runtime/request_queue')
const {maximumImageQuote, quoteImage} = require('../../sdk/js/imagery/image_decode_budget')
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
  for (const name of ['logicalDemand', 'physicalInFlight', 'nonAbortableInFlight', 'queued', 'entries', 'sources', 'inputBytes', 'lruBytes', 'inputWorkspaceBytes'])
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

async function protectedResidentLruPartition() {
  const MiB = 1024 * 1024
  const desktop = lightweightProfile('desktop')
  assert.strictEqual(desktop.pipeline.maximumInputBytes, 24 * MiB)
  assert.strictEqual(desktop.pipeline.maximumResidentInputBytes, 12 * MiB)
  assert.strictEqual(desktop.pipeline.maximumConcurrentDecodes, 6)
  const mobile = lightweightProfile('mobile')
  assert.strictEqual(mobile.pipeline.maximumResidentInputBytes, 4 * MiB)
  assert.strictEqual(mobile.pipeline.maximumConcurrentDecodes, 3)
  const mini = lightweightProfile('mini')
  assert.strictEqual(mini.pipeline.maximumResidentInputBytes, 2 * MiB)
  assert.strictEqual(mini.pipeline.maximumConcurrentDecodes, 2)

  // Protected LRU partition: 128 B protected cache + 128 B transient workspace = 256 B total.
  const test = setup({maximumInputBytes: 256, maximumResidentInputBytes: 128, maximumConcurrentRequests: 4, maximumEntries: 16})
  const {pipeline: p, source: s, transport: t, time} = test
  const cachedKeys = ['k0', 'k1', 'k2']
  for (const key of cachedKeys) {
    const h = request(p, s, key, {maxBytes: 32})
    await time.drain()
    resolve(t.calls[t.calls.length - 1], 32)
    await time.drain()
    h.result.value.release()
  }
  assert.strictEqual(p.stats().residentBytes, 96)
  assert.strictEqual(p.stats().lruBytes, 96)
  assert.strictEqual(p.stats().evicted, 0)

  // Three concurrent requests each reserve 64 B workspace (192 B total > 160 B remaining).
  // Two start (128 B workspace + 96 B LRU = 224 <= 256), third waits WITHOUT evicting protected LRU.
  const w0 = request(p, s, 'w0', {maxBytes: 32, priority: 3})
  const w1 = request(p, s, 'w1', {maxBytes: 32, priority: 2})
  const w2 = request(p, s, 'w2', {maxBytes: 32, priority: 1})
  await time.drain()
  assert.strictEqual(p.stats().physicalInFlight, 2)
  assert.strictEqual(p.stats().admissionLimited, true)
  assert.strictEqual(p.stats().evicted, 0, 'Transient workspace evicted protected LRU entries')
  assert.strictEqual(p.stats().lruBytes, 96)

  // Cached entries remain cache hits while workspaces are saturated.
  const hit = request(p, s, 'k0', {maxBytes: 32})
  await flush()
  assert(hit.result.settled && hit.result.value)
  assert.strictEqual(p.stats().cacheHits, 1)
  hit.result.value.release()

  // Settling w0 frees workspace so w2 starts, still zero protected evictions.
  resolve(t.calls[3], 8); await time.drain()
  assert.strictEqual(p.stats().physicalInFlight, 2)
  assert.strictEqual(p.stats().evicted, 0)
  resolve(t.calls[4], 8); resolve(t.calls[5], 8); await time.drain()
  w0.result.value.release(); w1.result.value.release(); w2.result.value.release()
  assert.strictEqual(p.stats().residentBytes, 120)
  assert.strictEqual(p.stats().evicted, 0)

  // LRU growing above maximumResidentInputBytes (e.g. 120 + 32 = 152 > 128) may only trim excess down to 128.
  const extra = request(p, s, 'extra', {maxBytes: 32}); await time.drain()
  resolve(t.calls[6], 32); await time.drain(); extra.result.value.release()
  assert.strictEqual(p.stats().residentBytes, 152)
  const burst0 = request(p, s, 'b0', {maxBytes: 32, priority: 2})
  const burst1 = request(p, s, 'b1', {maxBytes: 32, priority: 1})
  await time.drain()
  assert.strictEqual(p.stats().physicalInFlight, 2)
  assert(p.stats().residentBytes <= 128 && p.stats().residentBytes >= 96,
    'Eviction must stop once residentBytes is back inside the protected partition')
  resolve(t.calls[7], 4); resolve(t.calls[8], 4); await time.drain()
  burst0.result.value.release({cache: false}); burst1.result.value.release({cache: false})

  // A single oversized request (160 B workspace > 128 B workspace partition) with zero active work
  // must evict minimum LRU to avoid deadlock rather than stalling forever.
  const oversized = request(p, s, 'oversized', {maxBytes: 80})
  await time.drain()
  assert.strictEqual(p.stats().physicalInFlight, 1)
  assert.strictEqual(p.stats().physicalBytes, 160)
  resolve(t.calls[9], 4); await time.drain()
  oversized.result.value.release({cache: false})
  assert(p.stats().peakInputBytes <= 256)
  // Releasing a retired source or destroying the pipeline must not inflate LRU eviction counters.
  const retiredSource = p.createSource('retired-source')
  const cached = request(p, retiredSource, 'r0', {maxBytes: 16}); await time.drain()
  resolve(t.calls[10], 8); await time.drain(); cached.result.value.release()
  const evictedBeforeRelease = p.stats().evicted
  p.releaseSource(retiredSource); await time.drain()
  assert.strictEqual(p.stats().evicted, evictedBeforeRelease, 'releaseSource inflated LRU eviction count')
  await clean(test)
  assert.strictEqual(p.stats().evicted, evictedBeforeRelease, 'destroy inflated LRU eviction count')
}

async function streamedInputs() {
  const test = setup({maximumInputBytes: 4 * 1048576, maximumConcurrentRequests: 1})
  const {pipeline: p, source, transport} = test
  const specs = ['a', 'b'].map(key => ({key, source, url:'/' + key, maxBytes:16}))
  let emit, task, aborts = 0
  transport.fetchBatch = (urls, limit, handler) => {
    assert.deepStrictEqual(urls, ['/a', '/b'])
    assert.strictEqual(limit, 16)
    emit = handler
    task = deferred()
    return {promise:task.promise, abort() { ++aborts }, supportsPhysicalAbort:true}
  }
  const arrived = []
  const start = () => p.requestImageBatch(source, specs, (i, status) => arrived.push([i, status]))
  const h = start()
  const streams = p.sources.get(source).streams
  assert.strictEqual(streams.pending, 2)
  await test.time.drain()
  assert.strictEqual(p.stats().physicalInFlight, 1)
  assert.strictEqual(start(), null)
  emit(1, 200, Uint8Array.of(4, 5))
  assert.strictEqual(p.stats().residentBytes, 2)
  const b = await p.request(specs[1]).promise
  assert.deepStrictEqual([...b.data], [4, 5])
  assert.strictEqual(p.stats().cacheHits, 0)
  b.release()
  const second = await p.request(specs[1]).promise
  assert.strictEqual(p.stats().cacheHits, 1)
  second.release({cache:false})
  emit(0, 404, new Uint8Array())
  resolve(task, 0, 204)
  const receipt = await h.promise
  receipt.release({cache:false})
  await h.done
  assert.deepStrictEqual(arrived, [[1, 200], [0, 404]])
  assert.deepStrictEqual(streams, {active:0, pending:0, received:1, errors:1, cancelled:0, bytes:2})
  assert.strictEqual(p.stats().entries, 0)
  assert.strictEqual(transport.calls.length, 0)
  const next = start()
  await test.time.drain()
  const cancelled = assert.rejects(next.promise, {name:'AbortError'})
  p.releaseSource(source)
  await cancelled
  assert.strictEqual(aborts, 1)
  assert.strictEqual(p.stats().physicalInFlight, 1)
  emit(0, 200, Uint8Array.of(6))
  assert.strictEqual(arrived.length, 2)
  task.reject(Error('closed'))
  await next.done
  assert.deepStrictEqual(streams, {active:0, pending:0, received:1, errors:1, cancelled:2, bytes:2})
  assert.strictEqual(p.stats().physicalInFlight, 0)
  await clean(test)
  const small = setup()
  assert.strictEqual(small.pipeline.requestImageBatch(small.source, specs, () => {}), null)
  await clean(small)
}

async function deferredBatchUnderPressure() {
  const test = setup({maximumInputBytes: 2 * 1048576, maximumConcurrentRequests: 2})
  const {pipeline: p, source, transport, time} = test
  const spec = {source, key:'tile', url:'/tile', maxBytes:524288}
  const active = request(p, source, 'mesh', {maxBytes:524288})
  await time.drain()
  let launched = 0
  transport.fetchBatch = (urls, limit, emit) => {
    ++launched
    emit(0, 200, Uint8Array.of(17))
    return {promise:Promise.resolve({status:204, data:new Uint8Array()}), abort() {}, supportsPhysicalAbort:true}
  }
  const launch = () => p.requestImageBatch(source, [spec], () => {})
  const discarded = launch()
  const cancelled = assert.rejects(discarded.promise, {name:'AbortError'})
  discarded.cancel()
  await cancelled
  const batch = launch()
  await time.drain()
  assert.equal(launched, 0)
  assert.equal(p.stats().queued, 1)
  resolve(transport.calls[0])
  await time.drain()
  active.result.value.release()
  const lease = await batch.promise
  lease.release({cache:false})
  assert.equal(launched, 1)
  const reply = await p.request(spec).promise
  assert.equal(reply.data[0], 17)
  reply.release()
  assert.equal(transport.calls.length, 1)
  assert(p.stats().peakInputBytes <= p.maximumInputBytes)
  await clean(test)
}

async function competingInputHeads() {
  const test = setup({maximumInputBytes: 64})
  const {pipeline: p, source, time, transport} = test, photos = p.createSource('images')
  const pinned = request(p, source, 'pinned', {maxBytes: 24})
  await time.drain(); resolve(transport.calls[0], 24); await time.drain()
  const image = (key, maxBytes, priority) => p.requestImageInput({source: photos, key, url: '/' + key, maxBytes}, priority)
  const first = image('first', 16, 5), second = request(p, source, 'second', {priority: 5})
  await time.drain()
  assert.deepStrictEqual(transport.calls.map(c => c.url), ['/pinned', '/first'], 'Equal priority must preserve FIFO across queues')
  const large = image('large', 24, 10)
  resolve(transport.calls[1]); await time.drain()
  assert.strictEqual(transport.calls[2].url, '/second', 'An unfunded high priority input must not block available work')
  resolve(transport.calls[2]); await time.drain()
  assert.strictEqual(transport.calls.length, 3)
  pinned.result.value.release(); await time.drain()
  assert.strictEqual(transport.calls[3].url, '/large')
  assert.strictEqual(p.stats().evicted, 1)
  resolve(transport.calls[3]); await time.drain()
  for (const h of [first, second, large]) (await h.promise).release()
  await clean(test)
}

async function disjointImageryInputs() {
  const test = setup({terrainConcurrentRequests:1, imageryConcurrentRequests:2})
  const {pipeline:p, source, time, transport} = test, photos = p.createSource('images')
  const get = (key, pr = 10) => p.requestImageInput({source:photos, key, url:'/' + key, maxBytes:16}, pr)
  const first = get('a'), second = get('b'), third = get('c')
  const terrain = request(p, source, 'terrain')
  await time.drain()
  assert.deepEqual(transport.calls.map(c => c.url), ['/a','/b','/terrain'])
  assert.equal(p.stats().queued, 1)
  const shared = request(p, photos, 'c')
  third.cancel()
  await assert.rejects(third.promise, e => e.name === 'AbortError')
  for (const c of transport.calls) resolve(c)
  await time.drain()
  assert.deepEqual(transport.calls.map(c => c.url), ['/a','/b','/terrain','/c'])
  resolve(transport.calls[3])
  await time.drain()
  for (const h of [first, second, terrain, shared]) (await h.promise).release()
  const hit = get('a')
  const lease = await hit.promise
  lease.release()
  assert.equal(transport.calls.length, 4)
  assert.throws(() => get('d', NaN), /Invalid priority/)
  await clean(test)
}

async function previewAfterTerrain() {
  const test = setup({terrainConcurrentRequests:2, imageryConcurrentRequests:8, maximumEntries:16, maximumInputBytes:512})
  const {pipeline:p, source, time, transport} = test, photos = p.createSource('images')
  p.terrainActive = true
  const terrain = request(p, source, 'terrain', {priority:1})
  const preview = Array.from({length:8}, (_, i) =>
    p.requestImageInput({source:photos, key:'p'+i, url:'/p'+i, maxBytes:16}, -1))
  await time.drain()
  assert.deepEqual(transport.calls.map(c => c.url), ['/terrain','/p0','/p1'])
  preview[5].setPriority(10)
  await time.drain()
  assert.equal(transport.calls[3].url, '/p5', 'A measured tile should adopt a pending preview')
  resolve(transport.calls[0])
  await time.drain()
  assert.deepEqual(p.inputCounts(photos), {active:8,queued:0}, 'Refill without waiting for a single image to finish')
  for (const c of transport.calls.slice(1)) resolve(c)
  await time.drain()
  for (const h of [terrain, ...preview]) (await h.promise).release()
  await clean(test)
}

async function imageRenewalDuringTerrain() {
  const imageDecoder = {baseBytes: 0, maximumQuote: maximumImageQuote, quote: quoteImage, canDecode: () => false,
    decode: assert.fail, dispose: assert.fail, destroy() {}}
  const test = setup({terrainConcurrentRequests: 3, imageryConcurrentRequests: 2, maximumInputBytes: 512, imageDecoder}, mockTransport(true))
  const {pipeline: p, source, transport, time} = test, photos = p.createSource('images')
  const image = (key, priority) => {
    const h = p.requestImage({source: photos, key, priority, url:'/' + key, maxBytes: 16,
      limits: {maximumBytes: 16, maximumDimension: 1, maximumPixels: 1}})
    return {...h, result: observe(h.promise)}
  }
  p.terrainActive = true
  const terrain = request(p, source, 'terrain'), a = image('a', -10), b = image('b', -10)
  await time.drain()
  assert.deepEqual(transport.calls.map(c => c.url), ['/terrain', '/a'], 'Decoded previews respect the speculative limit')
  b.setPriority(10)
  await time.drain()
  assert.equal(transport.calls[2].url, '/b', 'A measured request can promote a queued preview')
  a.cancel()
  const renewed = image('a', 10)
  await time.drain()
  assert.equal(a.result.error.name, 'AbortError')
  assert.equal(transport.calls[1].aborts, 1)
  const c = p.requestImageInput({source: photos, key: 'c', url: '/c', maxBytes: 16}, 20)
  const other = request(p, source, 'terrain2')
  transport.calls[1].reject(Error('Physical abort'))
  await time.drain()
  assert.equal(p.stats().renewedAfterAbort, 1)
  assert.deepEqual(transport.calls.map(c => c.url), ['/terrain', '/a', '/b', '/c', '/terrain2'],
    'The renewed image must wait for an image slot without blocking terrain')
  resolve(transport.calls[2], 4, 404)
  await time.drain()
  assert.equal(transport.calls[5].url, '/a')
  resolve(transport.calls[5], 4, 404)
  for (const index of [0, 3, 4]) resolve(transport.calls[index])
  await time.drain()
  for (const h of [renewed, b]) assert.equal(h.result.error.status, 404)
  for (const h of [terrain, other, c]) (await h.promise).release()
  await clean(test)
}

async function main() {
  queueContract()
  await imageRenewalDuringTerrain()
  await previewAfterTerrain()
  await competingInputHeads()
  await disjointImageryInputs()
  await streamedInputs()
  await deferredBatchUnderPressure()
  await priorityAndLateReuse(); await renewalAndSourceFence(); await byteAdmissionAndBounds()
  await protectedResidentLruPartition()
  await exceptionsAndDestroy(); await actualAdapters()
  console.log('FramePipeline inputs: deterministic priority, immediate queued cancellation, bounded physical slots/bytes, leases, source fencing, late reuse and drained destroy passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
