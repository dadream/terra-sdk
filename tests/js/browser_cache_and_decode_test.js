'use strict'

const assert = require('assert')
const fs = require('fs')
const path = require('path')
const {createBrowserTransport, createBinaryTransport} = require('../../adapters/browser/transport')
const {loadTerrainWasm} = require('../../adapters/browser/lightweight_worker')
const {createBrowserImageDecoder, browserDecodeConcurrency} = require('../../adapters/browser/image_decode')
const visibleDemand = require('../../adapters/webgl/visible_imagery_demand')
const {inspectEncodedImage} = require('../../sdk/js/imagery/encoded_image')

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return {promise, resolve, reject}
}

async function flush(turns = 24) {
  for (let i = 0; i < turns; ++i) await Promise.resolve()
}

function browserHost() {
  const timers = new Map(), calls = []
  let serial = 0
  const host = {
    AbortController: class { constructor() { this.signal = {aborted: false} } abort() { this.signal.aborted = true } },
    fetch(url, options) {
      assert.strictEqual(this, host)
      const pending = deferred()
      calls.push({url, options, ...pending})
      return pending.promise
    },
    setTimeout(callback, delay) {
      assert.strictEqual(this, host)
      assert(delay > 0)
      const id = ++serial
      timers.set(id, callback)
      return id
    },
    clearTimeout(id) {
      assert.strictEqual(this, host)
      timers.delete(id)
    }
  }
  return {host, timers, calls}
}

function okResponse(bytes) {
  let delivered = false
  return {
    status: 200,
    headers: {'cache-control': 'public, max-age=31536000, immutable'},
    body: {
      getReader() {
        return {
          read() {
            if (delivered) return Promise.resolve({done: true})
            delivered = true
            return Promise.resolve({done: false, value: bytes})
          },
          cancel: () => Promise.resolve(),
          releaseLock() {}
        }
      }
    }
  }
}

async function testTransportHttpCache() {
  const {host, timers, calls} = browserHost()
  const transport = createBrowserTransport(host)

  const terrainReq = transport.fetch('/terra/v1/datasets/globe/detail/10/0/0/0', {maxBytes: 64})
  await flush()
  assert.strictEqual(calls.length, 1)
  assert.strictEqual(calls[0].options.cache, 'default')
  calls[0].resolve(okResponse(new Uint8Array([1, 2, 3])))
  const terrainRes = await terrainReq.promise
  assert.deepStrictEqual([...terrainRes.data], [1, 2, 3])
  assert.strictEqual(timers.size, 0)

  const noStoreReq = transport.fetch('/terra/v1/datasets/globe/manifest', {maxBytes: 64, cache: 'no-store'})
  await flush()
  assert.strictEqual(calls.length, 2)
  assert.strictEqual(calls[1].options.cache, 'no-store')
  calls[1].resolve(okResponse(new Uint8Array([4])))
  await noStoreReq.promise

  const revalReq = transport.fetch('/terra/v1/datasets/globe/manifest', {maxBytes: 64, cache: 'no-cache'})
  await flush()
  assert.strictEqual(calls[2].options.cache, 'no-cache')
  calls[2].resolve(okResponse(new Uint8Array([5])))
  await revalReq.promise

  const aliasReq = transport.fetch('/probe', {maxBytes: 64, cacheMode: 'no-store'})
  await flush()
  assert.strictEqual(calls[3].options.cache, 'no-store')
  calls[3].resolve(okResponse(new Uint8Array([6])))
  await aliasReq.promise

  const coldTransport = createBrowserTransport(host, {cache: 'no-store'})
  const coldDefault = coldTransport.fetch('/cold', {maxBytes: 64})
  await flush()
  assert.strictEqual(calls[4].options.cache, 'no-store')
  calls[4].resolve(okResponse(new Uint8Array([7])))
  await coldDefault.promise

  const coldOverride = coldTransport.fetch('/warm', {maxBytes: 64, cache: 'default'})
  await flush()
  assert.strictEqual(calls[5].options.cache, 'default')
  calls[5].resolve(okResponse(new Uint8Array([8])))
  await coldOverride.promise

  const cached = createBrowserTransport(host, {cacheMode: 'only-if-cached'})
  const cachedReq = cached.fetch('/terrain.wasm', {maxBytes: 64})
  await flush()
  assert.strictEqual(calls[6].options.cache, 'only-if-cached')
  assert.strictEqual(calls[6].options.mode, 'same-origin')
  calls[6].resolve(okResponse(new Uint8Array([9])))
  await cachedReq.promise
  const cdn = cached.fetch('https://tiles.example.org/a.jpg', {maxBytes: 64, cache: 'default'})
  await flush()
  assert.strictEqual(calls[7].options.mode, undefined, 'A cache override must preserve normal cross-origin GETs')
  calls[7].resolve(okResponse(new Uint8Array([10])))
  await cdn.promise

  assert.throws(() => transport.fetch('/bad', {maxBytes: 64, cache: 'invalid-mode'}), /cache mode/i)
  assert.throws(() => createBrowserTransport(host, {cache: 'bogus'}), /cache mode/i)
  assert.strictEqual(timers.size, 0)
}

async function testWorkerDownload() {
  const {host, timers, calls} = browserHost()
  const transport = createBinaryTransport(host)
  const limit = 180 * 1024
  const storage = new Uint8Array(limit + 2)
  storage[1] = 42
  const loaded = loadTerrainWasm(transport, '/terrain.wasm')
  await flush()
  assert.strictEqual(calls[0].options.cache, 'default')
  assert.strictEqual(calls[0].options.method, 'GET')
  const response = okResponse(storage.subarray(1, limit + 1))
  response.headers['Content-Length'] = '512' // Compressed length is a hint.
  calls[0].resolve(response)
  const bytes = await loaded
  storage[1] = 0
  assert.strictEqual(bytes[0], 42)
  assert.strictEqual(bytes.buffer.byteLength, limit)
  assert.strictEqual(timers.size, 0)
  for (const [response, expected] of [
    [okResponse(storage), {code: 'response_too_large'}],
    [{status: 200, headers: {'Content-Length': String(limit + 1)}}, {code: 'response_too_large'}],
    [{status: 600}, /Invalid HTTP response status/],
    [{status: 404}, /Terrain Wasm returned HTTP 404/]
  ]) {
    const request = loadTerrainWasm(transport, '/terrain.wasm')
    await flush()
    calls[calls.length - 1].resolve(response)
    await assert.rejects(request, expected)
    assert.strictEqual(timers.size, 0)
  }
}

async function testParallelImageDecode() {
  assert.strictEqual(browserDecodeConcurrency('desktop'), 6)
  assert.strictEqual(browserDecodeConcurrency('mobile'), 3)
  assert.strictEqual(browserDecodeConcurrency('mini'), 2)
  assert.strictEqual(browserDecodeConcurrency('unknown'), 2)

  const data = fs.readFileSync(path.resolve(__dirname, '../../testdata/datasets/ps_1k/reference/texture/00/0000/0000/0000/0000.jpg'))
  const limits = {maximumBytes: data.length, maximumDimension: 256, maximumPixels: 65536, expectedWidth: 256, expectedHeight: 256}
  const iter = inspectEncodedImage(data, limits)
  let step
  do { step = iter.next() } while (!step.done)
  const info = step.value

  const calls = []
  let closed = 0
  const platform = {
    Blob: class { constructor(parts, opts) { this.parts = parts; this.opts = opts } },
    createImageBitmap(blob, opts) {
      assert.strictEqual(this, platform)
      assert.strictEqual(blob.opts.type, 'image/jpeg')
      assert.strictEqual(opts.imageOrientation, 'from-image')
      const pending = deferred()
      calls.push(pending)
      return pending.promise
    }
  }

  const decoder = createBrowserImageDecoder(platform, {maximumConcurrent: browserDecodeConcurrency('desktop')})
  assert.strictEqual(decoder.stats().maximumConcurrent, 6)

  const jobs = []
  for (let i = 0; i < 6; ++i) {
    assert(decoder.canDecode(), `Expected decode slot ${i} available`)
    jobs.push(decoder.decode(data, info))
  }
  assert.strictEqual(decoder.canDecode(), false, '7th decode must not be admitted while 6 are active')
  assert.strictEqual(decoder.stats().activeDecodes, 6)
  assert.strictEqual(decoder.stats().ownedJobs, 6)
  assert.throws(() => decoder.decode(data, info), /slot/)

  await flush()
  assert.strictEqual(calls.length, 6, 'All 6 createImageBitmap calls should be in-flight concurrently')

  calls[4].resolve({width: 256, height: 256, close() { ++closed }})
  calls[2].reject(Error('corrupt tile'))
  calls[0].resolve({width: 256, height: 256})
  await flush()
  assert.strictEqual(decoder.stats().activeDecodes, 3)
  assert(decoder.canDecode(), 'Settling decodes must free active slots immediately')

  const img4 = await jobs[4].promise
  assert.strictEqual(img4.width, 256)
  await assert.rejects(jobs[2].promise, /corrupt tile/)
  await assert.rejects(jobs[0].promise, /without disposal/)

  const earlyDispose = decoder.dispose(jobs[5])
  assert.strictEqual(decoder.stats().activeDisposals, 1)
  assert.throws(() => decoder.destroy(), /owns/)

  for (const idx of [1, 3, 5]) calls[idx].resolve({width: 256, height: 256, close() { ++closed }})
  await flush()
  await earlyDispose
  await Promise.all(jobs.map(job => decoder.dispose(job)))

  assert.strictEqual(closed, 4)
  assert.deepStrictEqual(decoder.stats(), {
    activeDecodes: 0,
    activeDisposals: 0,
    ownedJobs: 0,
    destroyed: false,
    maximumConcurrent: 6
  })
  decoder.destroy()
  assert.strictEqual(decoder.stats().destroyed, true)
  assert.strictEqual(decoder.canDecode(), false)

  for (const [name, expected] of [['mobile', 3], ['mini', 2]]) {
    const profileCalls = []
    const profileDecoder = createBrowserImageDecoder({
      Blob: class {},
      createImageBitmap() { const p = deferred(); profileCalls.push(p); return p.promise }
    }, {maximumConcurrent: browserDecodeConcurrency(name)})
    const profileJobs = []
    for (let i = 0; i < expected; ++i) profileJobs.push(profileDecoder.decode(data, info))
    assert.strictEqual(profileDecoder.canDecode(), false)
    assert.throws(() => profileDecoder.decode(data, info), /slot/)
    for (const c of profileCalls) c.resolve({width: 256, height: 256, close() {}})
    await Promise.all(profileJobs.map(j => profileDecoder.dispose(j)))
    profileDecoder.destroy()
  }
}

async function main() {
  await testTransportHttpCache()
  await testWorkerDownload()
  await testParallelImageDecode()
  assert.strictEqual(visibleDemand.composeImagery, undefined, 'composeImagery must be deleted in M2')
  assert.strictEqual(typeof visibleDemand.measureImagery, 'function', 'measureImagery must remain exported')
  console.log('Browser transport cache, parallel image decode (6/3/2), and composeImagery deletion checks passed')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
