'use strict'

const assert = require('assert')
const vm = require('vm')
const {normalizeResponse} = require('../../sdk/js/transport/hal_response')
const {createBrowserTransport} = require('../../adapters/browser/transport')
const {createMiniProgramTransport, createCloudbaseTransport} = require('../../adapters/miniprogram/transport')

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return {promise, resolve, reject}
}
async function flush() { for (let i = 0; i < 16; ++i) await Promise.resolve() }
function observe(promise) {
  const state = {done: false}
  promise.then(value => Object.assign(state, {done: true, value}), error => Object.assign(state, {done: true, error}))
  return state
}
function browserHost() {
  const timers = new Map(), calls = []; let serial = 0
  const host = {
    AbortController: class { constructor() { this.signal = {aborted: false} } abort() { this.signal.aborted = true } },
    fetch(url, options) { assert.strictEqual(this, host); const result = deferred(); calls.push({url, options, ...result}); return result.promise },
    setTimeout(callback, delay) { assert.strictEqual(this, host); assert(delay > 0); const id = ++serial; timers.set(id, callback); return id },
    clearTimeout(id) { assert.strictEqual(this, host); timers.delete(id) }
  }
  return {host, timers, calls}
}
function miniHost(settings = {}) {
  const calls = []
  const host = {request(options) {
    assert.strictEqual(this, host)
    const call = {options, aborts: 0, detached: 0, headers: null}
    const task = {abort() { assert.strictEqual(this, task); ++call.aborts; if (settings.abortThrows) throw Error('abort failed') },
      onHeadersReceived(callback) { call.headers = callback; if (settings.attachThrows) throw Error('attach failed') },
      offHeadersReceived(callback) { assert.strictEqual(callback, call.headers); ++call.detached; if (settings.detachThrows) throw Error('detach failed') }}
    calls.push(call); return task
  }}
  return {host, calls}
}

async function sharedDeadlines() {
  const {host, calls, timers} = browserHost()
  let time = 0
  host.performance = {now: () => time}
  const transport = createBrowserTransport(host, {shareDeadlines: true, cacheMode: 'no-cache'})
  const first = observe(transport.fetch('/a', {maxBytes: 4, timeoutMs: 12}).promise)
  const next = transport.fetch('/b', {maxBytes: 4, timeoutMs: 30, cache: 'reload'})
  await flush()
  assert.strictEqual(timers.size, 1)
  assert.deepStrictEqual(calls.map(c => c.options.cache), ['no-cache', 'reload'])
  time = 12
  const [[id, expire]] = timers
  timers.delete(id); expire()
  assert(calls[0].options.signal.aborted)
  assert(!calls[1].options.signal.aborted)
  assert(!first.done)
  assert.strictEqual(timers.size, 1)
  calls[0].reject(Error('native timeout completed'))
  calls[1].resolve({status: 204})
  assert.deepStrictEqual(await next.promise, normalizeResponse(204, new Uint8Array(0), {}, 4))
  await flush()
  assert.strictEqual(first.error.name, 'TimeoutError')
  assert.strictEqual(timers.size, 0)
}

async function main() {
  await sharedDeadlines()
  const text = 'a\u00e9\u4e2d\ud83d\ude03\ud800z\udc00', expected = Buffer.from(text)
  assert.deepStrictEqual(Buffer.from(normalizeResponse(200, text, {}, expected.length).data), expected)
  assert.throws(() => normalizeResponse(200, text, {}, expected.length - 1), error => error.code === 'response_too_large')
  const large = new Uint8Array(128); large.set([1, 2, 255], 31)
  const slice = normalizeResponse(200, large.subarray(31, 34), {}, 3)
  assert.strictEqual(slice.data.buffer.byteLength, 3)
  large[31] = 99; assert.strictEqual(slice.data[0], 1)
  assert.deepStrictEqual([...normalizeResponse(200, vm.runInNewContext('new Uint8Array([3,4]).buffer'), {}, 2).data], [3, 4])
  assert.throws(() => normalizeResponse(200, {}, {}, 32), error => error.code === 'invalid_response')
  const problem = normalizeResponse(404, {error: {code: 'patch_not_found'}, unbounded: {toJSON() { throw Error('unbounded object visited') }}}, {}, 128)
  assert.deepStrictEqual(JSON.parse(Buffer.from(problem.data).toString()), {error: {code: 'patch_not_found'}})
  assert.throws(() => normalizeResponse(200, new Uint8Array(2), {'Content-Length': '999999999999999999999'}, 32), error => error.code === 'response_too_large')

  const browser = browserHost(), transport = createBrowserTransport(browser.host)
  assert.throws(() => transport.fetch('/invalid', {maxBytes: 0}))
  assert.throws(() => transport.fetch('/invalid', {maxBytes: 16, timeoutMs: 0}))
  const before = transport.fetch('/before', {maxBytes: 16}), beforeState = observe(before.promise)
  assert(before.abort()); await flush()
  assert(beforeState.error.name === 'AbortError'); assert.strictEqual(browser.calls.length, 0); assert.strictEqual(browser.timers.size, 0)
  const during = transport.fetch('/during', {maxBytes: 16}), duringState = observe(during.promise)
  await flush(); assert(during.supportsPhysicalAbort); assert(during.abort()); assert(!during.abort())
  await flush(); assert(!duringState.done); assert.strictEqual(browser.timers.size, 1)
  assert(browser.calls[0].options.signal.aborted)
  browser.calls[0].reject(Error('native fetch exited')); await flush()
  assert.strictEqual(duringState.error.name, 'AbortError'); assert.strictEqual(browser.timers.size, 0)

  const timeout = transport.fetch('/timeout', {maxBytes: 16, timeoutMs: 7}), timeoutState = observe(timeout.promise)
  await flush(); [...browser.timers.values()][0](); await flush(); assert(!timeoutState.done)
  browser.calls[1].reject(Error('native timeout completed')); await flush()
  assert.strictEqual(timeoutState.error.name, 'TimeoutError'); assert.strictEqual(browser.timers.size, 0)

  const oversized = transport.fetch('/oversized', {maxBytes: 4}), oversizedState = observe(oversized.promise)
  const cancelled = deferred(); let cancelCalls = 0, released = 0
  await flush()
  browser.calls[2].resolve({status: 200, headers: {}, body: {getReader() { return {
    read: () => Promise.resolve({done: false, value: new Uint8Array(5)}),
    cancel() { ++cancelCalls; return cancelled.promise }, releaseLock() { ++released }
  } }}})
  await flush(); assert.strictEqual(cancelCalls, 1); assert(!oversizedState.done); assert.strictEqual(released, 0)
  cancelled.resolve(); await flush(); assert.strictEqual(oversizedState.error.code, 'response_too_large')
  assert.strictEqual(released, 1); assert.strictEqual(browser.timers.size, 0)

  const declared = transport.fetch('/declared', {maxBytes: 4}), declaredState = observe(declared.promise)
  const bodyClosed = deferred(); let readers = 0
  await flush(); browser.calls[3].resolve({status: 200, headers: {'Content-Length': '5'}, body: {
    getReader() { ++readers }, cancel() { return bodyClosed.promise }
  }})
  await flush(); assert(!declaredState.done); assert.strictEqual(readers, 0)
  bodyClosed.resolve(); await flush(); assert.strictEqual(declaredState.error.code, 'response_too_large')

  const normal = transport.fetch('/normal', {maxBytes: 8}), normalState = observe(normal.promise)
  const chunks = [new Uint8Array([1, 2]), new Uint8Array([3])]; let normalCancelled = 0
  await flush(); browser.calls[4].resolve({status: 200, headers: {'X-Test': 'ok'}, body: {getReader() { return {
    read() { return Promise.resolve(chunks.length ? {value: chunks.shift(), done: false} : {done: true}) },
    cancel() { ++normalCancelled; return Promise.resolve() }, releaseLock() { ++released }
  }}}})
  await flush(); assert.deepStrictEqual([...normalState.value.data], [1, 2, 3]); assert.strictEqual(normalState.value.headers['x-test'], 'ok')
  assert.deepStrictEqual(normalState.value, normalizeResponse(200, new Uint8Array([1, 2, 3]), {'X-Test': 'ok'}, 8))
  assert.strictEqual(normalState.value.data.buffer.byteLength, 3)
  assert.strictEqual(normalCancelled, 0); assert.strictEqual(browser.timers.size, 0)

  // The bounded collector allocates on the first chunk, using the declared
  // size as a hint. Allocation failure must cancel and await the locked
  // stream before another read or settlement of the physical promise.
  const allocation = transport.fetch('/allocation', {maxBytes: 8}), allocationState = observe(allocation.promise)
  const allocationClosed = deferred(); let allocationCancelled = 0, allocationReleased = 0, allocationReads = 0
  const NativeBytes = global.Uint8Array
  await flush()
  try {
    global.Uint8Array = class extends NativeBytes {
      constructor(size) { if (size === 8) throw Error('collector allocation failed'); super(size) }
    }
    browser.calls[5].resolve({status: 200, headers: {'Content-Length': '8'}, body: {getReader() { return {
      read() {
        if (++allocationReads > 1) throw Error('Unfunded collector attempted another read')
        return Promise.resolve({value: new NativeBytes([1]), done: false})
      },
      cancel() { ++allocationCancelled; return allocationClosed.promise },
      releaseLock() { ++allocationReleased }
    }}}})
    await flush(); assert.strictEqual(allocationCancelled, 1); assert(!allocationState.done)
    assert.strictEqual(allocationReleased, 0)
    allocationClosed.resolve(); await flush()
    assert.strictEqual(allocationState.error.message, 'collector allocation failed')
    assert.strictEqual(allocationReads, 1)
    assert.strictEqual(allocationReleased, 1); assert.strictEqual(browser.timers.size, 0)
  } finally { global.Uint8Array = NativeBytes; allocationClosed.resolve() }

  const malformed = transport.fetch('/headers', {maxBytes: 8}), malformedState = observe(malformed.promise)
  const malformedClosed = deferred(); let malformedCancelled = 0
  await flush(); browser.calls[6].resolve({status: 200, headers: {forEach() { throw Error('header iteration failed') }}, body: {
    cancel() { ++malformedCancelled; return malformedClosed.promise },
    getReader() { throw Error('Reader must not be reached') }
  }})
  await flush(); assert.strictEqual(malformedCancelled, 1); assert(!malformedState.done)
  malformedClosed.resolve(); await flush(); assert.strictEqual(malformedState.error.message, 'header iteration failed')
  assert.strictEqual(browser.timers.size, 0)

  const recovery = browserHost(), retryTransport = createBrowserTransport(recovery.host)
  const recovered = retryTransport.fetch('/lost', {maxBytes: 16})
  await flush()
  recovery.calls[0].reject(new TypeError('Failed to fetch')); await flush()
  assert.strictEqual(recovery.calls.length, 2)
  assert.strictEqual(recovery.calls[0].options.signal, recovery.calls[1].options.signal)
  assert.strictEqual(recovery.timers.size, 1)
  recovery.calls[1].resolve({status: 204, headers: {}})
  assert.strictEqual((await recovered.promise).status, 204)
  assert.strictEqual(recovery.timers.size, 0)
  const failed = observe(retryTransport.fetch('/persistent', {maxBytes: 16}).promise)
  await flush()
  for (const i of [2, 3]) { recovery.calls[i].reject(new TypeError('Failed to fetch')); await flush() }
  assert.strictEqual(failed.error.name, 'TypeError')
  assert.strictEqual(recovery.calls.length, 4)
  const stopped = retryTransport.fetch('/stopped', {maxBytes: 16}), stopState = observe(stopped.promise)
  await flush(); stopped.abort()
  recovery.calls[4].reject(new TypeError('Aborted by the host')); await flush()
  assert.strictEqual(stopState.error.name, 'AbortError')
  assert.strictEqual(recovery.calls.length, 5)
  assert.strictEqual(recovery.timers.size, 0)

  const mini = miniHost(), wxTransport = createMiniProgramTransport(mini.host)
  const request = wxTransport.fetch('/record', {maxBytes: 16, timeoutMs: 21}), state = observe(request.promise)
  const call = mini.calls[0]
  assert.strictEqual(call.options.timeout, 21); assert.strictEqual(call.options.responseType, 'arraybuffer')
  call.options.success({statusCode: 200, data: new Uint8Array([4, 5]).buffer, header: {}})
  await flush(); assert(!state.done); assert(!request.abort(), 'A completed valid body remains reusable before native complete')
  call.options.complete(); await flush(); assert.deepStrictEqual([...state.value.data], [4, 5]); assert.strictEqual(call.detached, 1)
  const abort = wxTransport.fetch('/abort', {maxBytes: 16}), abortState = observe(abort.promise)
  assert(abort.abort()); assert.strictEqual(mini.calls[1].aborts, 1)
  mini.calls[1].options.fail({errMsg: 'request:fail abort'}); await flush(); assert(!abortState.done)
  mini.calls[1].options.complete(); await flush(); assert.strictEqual(abortState.error.name, 'AbortError')
  const earlySize = wxTransport.fetch('/size', {maxBytes: 16}), earlySizeState = observe(earlySize.promise)
  mini.calls[2].headers({header: {'Content-Length': '17'}}); assert.strictEqual(mini.calls[2].aborts, 1)
  await flush(); assert(!earlySizeState.done); mini.calls[2].options.complete(); await flush()
  assert.strictEqual(earlySizeState.error.code, 'response_too_large')

  // Listener/abort errors must never manufacture a native completion receipt.
  const unusual = miniHost({attachThrows: true, detachThrows: true, abortThrows: true})
  const unusualRequest = createMiniProgramTransport(unusual.host).fetch('/unusual', {maxBytes: 16})
  const unusualState = observe(unusualRequest.promise)
  await flush(); assert(!unusualState.done); assert(!unusualRequest.abort()); await flush(); assert(!unusualState.done)
  unusual.calls[0].options.fail({errMsg: 'native error'}); unusual.calls[0].options.complete(); await flush()
  assert.strictEqual(unusualState.error.name, 'AbortError'); assert.strictEqual(unusual.calls[0].detached, 1)

  const cloudCalls = [], cloud = {callContainer(options) {
    assert.strictEqual(this, cloud); const result = deferred(); cloudCalls.push({options, ...result}); return result.promise
  }}
  const config = {envId: 'fixture', serviceName: 'terra'}, cloudTransport = createCloudbaseTransport({cloud}, config)
  config.envId = 'mutated'
  const skipped = cloudTransport.fetch('/skip', {maxBytes: 16}), skippedState = observe(skipped.promise)
  assert(!skipped.supportsPhysicalAbort); assert(skipped.abort()); await flush()
  assert.strictEqual(skippedState.error.name, 'AbortError'); assert.strictEqual(cloudCalls.length, 0)
  const late = cloudTransport.fetch('https://data.example?x=1#fragment', {maxBytes: 16, headers: {'X-WX-SERVICE': 'wrong'}}), lateState = observe(late.promise)
  await flush(); assert(!late.abort()); await flush(); assert(!lateState.done)
  assert.strictEqual(cloudCalls[0].options.path, '/?x=1'); assert.strictEqual(cloudCalls[0].options.config.env, 'fixture')
  assert.strictEqual(cloudCalls[0].options.header['x-wx-service'], 'terra')
  assert.strictEqual(Object.keys(cloudCalls[0].options.header).length, 1)
  cloudCalls[0].resolve({statusCode: 200, data: new Uint8Array([7, 8]).buffer, header: {}}); await flush()
  assert.deepStrictEqual([...lateState.value.data], [7, 8], 'Logical cancellation must preserve a valid dispatched response')
  assert.throws(() => cloudTransport.fetch('//elsewhere/path', {maxBytes: 16}))
  assert.throws(() => cloudTransport.fetch('/bad\\path', {maxBytes: 16}))
  const cloudSize = cloudTransport.fetch('/too-big', {maxBytes: 2}), cloudSizeState = observe(cloudSize.promise)
  await flush(); cloudCalls[1].resolve({statusCode: 200, data: new Uint8Array(3).buffer}); await flush()
  assert.strictEqual(cloudSizeState.error.code, 'response_too_large')
  console.log('Transport HAL: bounded bodies, UTF-8, stream retirement, native complete, timeout, receiver binding and non-abortable late results passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
