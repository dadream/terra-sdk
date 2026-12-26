'use strict'

const assert = require('assert')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')
const {FramePipeline} = require('../../sdk/js/runtime/frame_pipeline')
const {quoteImage, maximumImageQuote} = require('../../sdk/js/imagery/image_decode_budget')
const {requireInspectedImage} = require('../../sdk/js/imagery/encoded_image')

// A real, transparent 1x1 PNG; malformed variants below are inspection tests.
const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=', 'base64'))
const limits = {maximumBytes: 96, maximumDimension: 1, maximumPixels: 1, expectedWidth: 1, expectedHeight: 1}
function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return {promise, resolve, reject}
}
function observe(promise) {
  const state = {settled: false}
  promise.then(value => Object.assign(state, {settled: true, value}), error => Object.assign(state, {settled: true, error}))
  return state
}
async function flush() { for (let i = 0; i < 40; ++i) await Promise.resolve() }
function setup(options = {}) {
  const timers = new Map(), frames = new Map(); let serial = 0
  const time = {nowMs: () => 0, setTimer(fn) { const id = ++serial; timers.set(id, fn); return id },
    clearTimer(id) { timers.delete(id) }, scheduleFrame(fn) { const id = ++serial; frames.set(id, fn); return id },
    cancelFrame(id) { frames.delete(id) }}
  async function step() {
    await flush()
    if (timers.size) { const [id, fn] = timers.entries().next().value; timers.delete(id); fn(); await flush() }
  }
  async function drain() {
    await flush(); let count = 0
    while (timers.size) { assert(++count < 1000, 'Pipeline is polling asynchronous work'); await step() }
  }
  const calls = [], decoded = [], disposals = [], owned = new Set()
  let active = 0, closed = false
  const transport = {fetch(url) {
    const row = {...deferred(), url, aborts: 0}; calls.push(row)
    return {promise: row.promise, supportsPhysicalAbort: false, abort() { ++row.aborts; return false }}
  }}
  const decoder = {baseBytes: 16, quote: quoteImage, maximumQuote: maximumImageQuote,
    canDecode: () => !closed && owned.size < 1,
    decode(data, info) {
      requireInspectedImage(info, data); assert(decoder.canDecode())
      const row = {...deferred(), info, data}; ++active
      const job = {promise: row.promise.finally(() => { --active })}; row.job = job; owned.add(job); decoded.push(row); return job
    },
    dispose(job) {
      assert(owned.has(job)); assert.strictEqual(active, 0)
      const row = {...deferred(), job}; disposals.push(row)
      return row.promise.then(() => { owned.delete(job) })
    },
    destroy() { assert.strictEqual(active, 0); assert.strictEqual(owned.size, 0); closed = true }
  }
  const tasks = new TaskRunner(time, {maximumSteps: 1})
  const p = new FramePipeline({tasks, transport, imageDecoder: decoder, maximumInputBytes: 320,
    maximumConcurrentRequests: 3, maximumConcurrentDecodes: 1, maximumImageEntries: 8, ...options})
  const source = p.createSource('images-v1')
  function request(key, extra = {}) {
    const handle = p.requestImage({source, key, url: '/' + key, maxBytes: 96, limits, ...extra})
    return {...handle, result: observe(handle.promise)}
  }
  function response(index, data = png, status = 200) { calls[index].resolve({status, data, headers: {}}) }
  function bitmap(index, extra = {}) { decoded[index].resolve({native: {id: index}, width: 1, height: 1, ...extra}) }
  async function clean() {
    const finish = p.destroy(); await drain(); await finish
    const state = p.stats()
    for (const key of ['logicalDemand', 'internalInputDemand', 'imageLogicalDemand', 'physicalInFlight', 'physicalDecodes',
      'imageRetirements', 'inspectingImages', 'entries', 'imageEntries', 'sources', 'queued', 'imageQueued', 'decodeQueued', 'inputBytes'])
      assert.strictEqual(state[key], 0, key + ' survived destruction')
    assert(state.peakInputBytes <= p.maximumInputBytes)
    assert.strictEqual(timers.size, 0); assert.strictEqual(frames.size, 0); assert(closed)
  }
  return {p, tasks, source, request, response, bitmap, decoded, disposals, calls, timers, step, drain, clean}
}

async function admissionAndRetirement() {
  const t = setup(), {p} = t
  const a = t.request('a'), b = t.request('b', {priority: 5})
  await t.drain(); assert.strictEqual(t.calls.length, 1); assert.strictEqual(t.calls[0].url, '/b')
  assert.strictEqual(p.stats().continuationBytes, 112); assert.strictEqual(p.stats().inputBytes, 320)
  t.response(0); await t.drain(); assert.strictEqual(t.decoded.length, 1); assert.strictEqual(t.calls.length, 1)
  assert.strictEqual(p.stats().physicalDecodes, 1); assert.strictEqual(p.stats().imageWorkBytes, 76)
  t.bitmap(0); await t.drain(); assert(b.result.value); assert(!a.result.settled)
  assert.strictEqual(p.stats().imageResidentBytes, 4); assert.strictEqual(p.stats().internalInputDemand, 1)
  b.result.value.release(); await t.drain()
  assert.strictEqual(t.disposals.length, 1); assert.strictEqual(t.calls.length, 1)
  assert.strictEqual(p.stats().inputBytes, 88); assert.strictEqual(p.stats().imageRetirements, 1)
  t.disposals[0].resolve(); await t.drain(); assert.strictEqual(t.calls.length, 2)
  assert.strictEqual(p.stats().inputBytes, 320) // Reclaimed cache funds the next whole continuation.
  t.response(1); await t.drain(); t.bitmap(1); await t.drain(); a.cancel(); await t.drain()
  t.disposals[1].resolve(); await t.drain(); await t.clean()
}

async function sharedInputsAndRenewal() {
  const t = setup(), {p, source} = t
  const raw = p.request({source, key: 'shared', url: '/shared', maxBytes: 96}), rawState = observe(raw.promise)
  const first = t.request('shared'), duplicate = t.request('shared')
  await t.drain(); assert.strictEqual(t.calls.length, 1)
  t.response(0); await t.drain(); assert.strictEqual(t.decoded.length, 1); assert(rawState.value)
  first.cancel(); duplicate.cancel(); const renewed = t.request('shared'); await t.drain()
  assert.strictEqual(p.stats().physicalDecodes, 1); assert.strictEqual(t.decoded.length, 1)
  t.bitmap(0); await t.drain(); assert(renewed.result.value); assert(first.result.error && duplicate.result.error)
  renewed.cancel(); const duringRetirement = t.request('shared'); await t.drain()
  assert(!duringRetirement.result.settled); assert.strictEqual(t.disposals.length, 1)
  t.disposals[0].resolve(); await t.drain()
  assert.strictEqual(t.decoded.length, 2); assert.strictEqual(t.calls.length, 1)
  // A raw consumer remains an independent pin across the image replacement.
  assert.strictEqual(p.stats().logicalDemand, 2)
  t.bitmap(1); await t.drain(); assert(duringRetirement.result.value)
  rawState.value.release(); duringRetirement.cancel(); await t.drain()
  t.disposals[1].resolve(); await t.drain(); await t.clean()
}

async function cancellationAndSourceFence() {
  const t = setup(), {p} = t
  const first = t.request('same'); await t.drain(); t.response(0); await t.drain()
  assert.strictEqual(t.decoded.length, 1); const held = p.stats().inputBytes
  p.releaseSource(t.source); assert.strictEqual(p.stats().inputBytes, held)
  assert.strictEqual(p.stats().internalInputDemand, 1)
  const replacement = p.createSource('images-v1'), next = t.request('same', {source: replacement})
  await t.drain(); assert.strictEqual(t.calls.length, 1); assert(first.result.error)
  t.bitmap(0); await t.drain(); assert(!next.result.settled); assert.strictEqual(p.stats().imageWorkBytes, 76)
  t.disposals[0].resolve(); await t.drain(); assert.strictEqual(t.calls.length, 2)
  t.response(1); await t.drain()
  const destroy = observe(p.destroy()); await t.drain(); assert(!destroy.settled)
  assert.strictEqual(p.stats().physicalDecodes, 1); assert.strictEqual(p.stats().residentBytes, 68)
  t.bitmap(1); await t.drain(); assert(!destroy.settled)
  assert.strictEqual(p.stats().imageRetirements, 1); t.disposals[1].resolve(); await t.drain()
  assert(destroy.settled && !destroy.error); assert(next.result.error); await t.clean()

  const waiting = setup(), cancel = waiting.request('waiting'); await waiting.drain(); cancel.cancel()
  assert.strictEqual(waiting.p.stats().continuationBytes, 0)
  assert.strictEqual(waiting.p.stats().physicalBytes, 192)
  const finish = observe(waiting.p.destroy()); await waiting.drain(); assert(!finish.settled)
  waiting.response(0); await waiting.drain(); assert(finish.settled); await waiting.clean()
}

async function cooperativeInspection() {
  const t = setup(), first = t.request('inspection')
  await t.drain(); t.response(0); await flush()
  assert.strictEqual(t.p.stats().inspectingImages, 1)
  first.cancel(); const renewed = t.request('inspection')
  await t.drain(); assert(first.result.error); assert.strictEqual(t.decoded.length, 1)
  t.bitmap(0); await t.drain(); renewed.cancel(); await t.drain(); t.disposals[0].resolve(); await t.drain(); await t.clean()

  const interrupted = setup(); const pending = interrupted.request('inspection')
  await interrupted.drain(); interrupted.response(0); await flush()
  const done = observe(interrupted.p.destroy()); await flush()
  assert(!done.settled); assert.strictEqual(interrupted.p.stats().residentBytes, 68)
  await interrupted.drain(); assert(done.settled); assert(pending.result.error)
  assert.strictEqual(interrupted.decoded.length, 0); await interrupted.clean()
}

async function failuresAndBounds() {
  for (const kind of ['http', 'metadata', 'decode', 'dimensions']) {
    const t = setup(), request = t.request(kind); await t.drain()
    t.response(0, kind === 'metadata' ? new Uint8Array([1, 2]) : png, kind === 'http' ? 404 : 200)
    await t.drain()
    if (kind === 'decode' || kind === 'dimensions') {
      if (kind === 'decode') t.decoded[0].reject(Error('native failed')); else t.bitmap(0, {width: 2})
      await t.drain(); assert.strictEqual(t.disposals.length, 1)
      assert.strictEqual(t.p.stats().imageWorkBytes, 76)
      t.disposals[0].resolve(); await t.drain()
    } else assert.strictEqual(t.decoded.length, 0)
    assert(request.result.error, kind); assert.strictEqual(t.p.stats().entries, 0); await t.clean()
  }
  const t = setup(), item = t.request('quarantined'); await t.drain(); t.response(0); await t.drain()
  t.bitmap(0); await t.drain(); item.cancel(); await t.drain()
  const held = t.p.stats().inputBytes
  t.disposals[0].reject(Error('native disposal unavailable')); await t.drain()
  assert.strictEqual(t.p.stats().inputBytes, held); assert.strictEqual(t.p.stats().imageEntries, 1)
  assert.throws(() => t.request('quarantined'), /disposal unavailable/)
  const failed = observe(t.p.destroy()); await t.drain(); assert(failed.error)
  assert.strictEqual(t.p.stats().inputBytes, held)
  const retry = observe(t.p.destroy()); await t.drain(); assert(!retry.settled)
  t.disposals[1].resolve(); await t.drain(); assert(retry.settled && !retry.error); await t.clean()

  const limited = setup({maximumDemands: 1, maximumImageEntries: 1})
  const only = limited.request('one')
  assert.throws(() => limited.request('two'), error => error.code === 'input_capacity')
  assert.throws(() => limited.p.request({source: limited.source, key: 'raw', url: '/raw', maxBytes: 96}), error => error.code === 'input_capacity')
  only.setPriority(20); await limited.drain(); assert.strictEqual(limited.calls.length, 1) // Internal lease is admitted at the public limit.
  only.cancel(); limited.response(0); await limited.drain(); await limited.clean()
  const shape = setup()
  assert.throws(() => shape.p.request({source: shape.source, key: 'raw', url: '/raw', maxBytes: 160}), error => error.code === 'input_capacity')
  assert.throws(() => shape.request('huge', {limits: {...limits, expectedWidth: undefined, maximumDimension: 100, maximumPixels: 10000}}), error => error.code === 'input_capacity')
  const one = shape.request('one')
  assert.throws(() => shape.request('one', {url: '/different'}), /inconsistent/)
  assert.throws(() => shape.p.request({source: shape.source, key: 'one', url: '/different', maxBytes: 96}), /inconsistent/)
  one.cancel(); await shape.clean()
}

async function providerHeaders() {
  const t = setup({maximumResidentInputBytes: 96})
  const cases = [
    [200, {'X-VE-Tile-Info': ' No-Tile '}, 410], [200, {'Blank-Tile': 'TRUE'}, 410],
    [404, {}, 404], [401, {}, 401], [403, {}, 403], [429, {'Retry-After': '5'}, 429],
    [503, {'X-VE-Tile-Info': 'no-tile'}, 503]
  ]
  for (const [status, headers, expected] of cases) {
    const item = t.request('same-tile')
    await t.drain()
    t.calls[t.calls.length - 1].resolve({status, headers, data: png})
    await t.drain()
    const error = item.result.error
    assert.strictEqual(error.status, expected)
    assert.strictEqual(error.retryable, status === 429 || status >= 500)
    if (status === 429) assert.strictEqual(error.retryAfterMs, 5000)
    assert.strictEqual(t.decoded.length, 0)
    assert.strictEqual(t.p.stats().entries, 0)
  }
  assert.strictEqual(t.p.stats().imageNoTile, 2)
  assert.strictEqual(t.p.stats().imageAuthErrors, 2)
  assert.strictEqual(t.p.stats().imageRateLimits, 1)
  assert.strictEqual(t.p.stats().imageServerErrors, 1)
  // A preview GET must not poison the byte cache for a later full request.
  const preview = t.p.requestImageInput({source: t.source, key: 'same-tile', url: '/same-tile', maxBytes: 96})
  await t.drain()
  t.calls[cases.length].resolve({status: 200, headers: {'blank-tile': 'true'}, data: png})
  await t.drain()
  const lease = await preview.promise
  assert.strictEqual(lease.status, 410)
  lease.release()
  assert.strictEqual(t.p.stats().entries, 0)
  const item = t.request('same-tile')
  await t.drain()
  t.calls[cases.length + 1].resolve({status: 200, headers: {'blank-tile': 'false'}, data: png})
  await t.drain()
  assert.strictEqual(t.decoded.length, 1)
  t.bitmap(0); await t.drain()
  item.result.value.release(); await t.drain()
  t.disposals[0].resolve(); await t.drain()
  await t.clean()
}

async function main() {
  await admissionAndRetirement(); await sharedInputsAndRenewal(); await cancellationAndSourceFence()
  await cooperativeInspection(); await failuresAndBounds(); await providerHeaders()
  console.log('FramePipeline images: funded continuations, shared leases, decode/disposal accounting, source fences, renewed demand, failed cleanup retry and destroyed-zero ownership passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
