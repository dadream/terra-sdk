const assert = require('assert')
const {browserRequest} = require('../../adapters/browser/browser_request')

module.exports = async function () {
  const original = {fetch: global.fetch, setTimeout: global.setTimeout, clearTimeout: global.clearTimeout,
    AbortController: global.AbortController}
  // The repository's Wasm build image has Node 12, without browser globals.
  if (!global.AbortController) global.AbortController = class {
    constructor() {this.signal = {aborted: false}}
    abort() {this.signal.aborted = true}
  }
  const timers = new Map()
  let id = 0, signal, consume, started
  const deferred = () => {
    let resolve, reject
    const promise = new Promise((yes, no) => {resolve = yes; reject = no})
    return {promise, resolve, reject}
  }
  const reset = () => {
    assert.strictEqual(timers.size, 0, 'Request deadline leaked after settlement')
    started = deferred(); consume = deferred()
    global.fetch = async (url, options) => {
      signal = options.signal
      assert.strictEqual(url, 'https://terrain.example/record')
      assert.strictEqual(options.cache, 'no-store')
      started.resolve()
      return {status: 200, headers: new Map([['content-type', 'application/octet-stream']]),
        arrayBuffer: () => consume.promise, text: () => consume.promise}
    }
  }
  global.setTimeout = (callback, delay) => {
    assert.strictEqual(delay, 15)
    timers.set(++id, callback)
    return id
  }
  global.clearTimeout = key => timers.delete(key)
  const deadline = () => {
    assert.strictEqual(timers.size, 1)
    Array.from(timers.values())[0]()
  }
  const options = {url: 'https://terrain.example/record', responseType: 'arraybuffer', timeout: 15}
  try {
    reset()
    const success = browserRequest(options), bytes = new Uint8Array([1, 2, 3]).buffer
    await started.promise
    consume.resolve(bytes)
    assert.deepStrictEqual(await success.promise,
      {statusCode: 200, data: bytes, header: {'content-type': 'application/octet-stream'}})
    success.abort()
    assert.strictEqual(signal.aborted, false, 'Abort after settlement changed a completed task')

    reset()
    const json = browserRequest(Object.assign({}, options, {responseType: undefined}))
    await started.promise
    consume.resolve('{"schema":"manifest"}')
    assert.deepStrictEqual((await json.promise).data, {schema: 'manifest'})

    for (const first of ['deadline', 'cancel']) {
      reset()
      const task = browserRequest(options)
      await started.promise
      const expected = first === 'deadline' ? 'TimeoutError' : 'AbortError'
      const rejection = assert.rejects(task.promise, error => error.name === expected)
      if (first === 'deadline') {deadline(); task.abort()}
      else {task.abort(); deadline()}
      assert(signal.aborted)
      // Exercise late body completion even if a custom fetch ignores abort.
      consume.resolve(bytes)
      await rejection
    }

    reset()
    const stalledBody = browserRequest(options)
    await started.promise
    const rejection = assert.rejects(stalledBody.promise, error => error.name === 'TimeoutError')
    deadline()
    consume.reject(Object.assign(new Error('The operation was aborted'), {name: 'AbortError'}))
    await rejection

    reset()
    global.fetch = () => {throw new Error('transport unavailable')}
    await assert.rejects(browserRequest(options).promise, /transport unavailable/)
    assert.strictEqual(timers.size, 0)
  } finally {
    Object.assign(global, original)
  }
}
