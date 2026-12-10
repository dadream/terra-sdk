'use strict'

const assert = require('assert')
const fs = require('fs')
const path = require('path')
const {createBrowserTransport} = require('../../adapters/browser/transport')
const {createBrowserImageDecoder, browserDecodeConcurrency} = require('../../adapters/browser/image_decode')
const {composeImagery} = require('../../adapters/webgl/visible_imagery_demand')
const {inspectEncodedImage} = require('../../sdk/js/imagery/encoded_image')
const {rgbaBytes} = require('../../sdk/js/imagery/texture_bytes')
const {FramePipeline} = require('../../sdk/js/runtime/frame_pipeline')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')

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

  // Default fetch uses browser HTTP cache ('default').
  const terrainReq = transport.fetch('/terra/v1/datasets/globe/detail/10/0/0/0', {maxBytes: 64})
  await flush()
  assert.strictEqual(calls.length, 1)
  assert.strictEqual(calls[0].options.cache, 'default')
  calls[0].resolve(okResponse(new Uint8Array([1, 2, 3])))
  const terrainRes = await terrainReq.promise
  assert.deepStrictEqual([...terrainRes.data], [1, 2, 3])
  assert.strictEqual(timers.size, 0)

  // Explicit cache: 'no-store' probe is honored.
  const noStoreReq = transport.fetch('/terra/v1/datasets/globe/manifest', {maxBytes: 64, cache: 'no-store'})
  await flush()
  assert.strictEqual(calls.length, 2)
  assert.strictEqual(calls[1].options.cache, 'no-store')
  calls[1].resolve(okResponse(new Uint8Array([4])))
  await noStoreReq.promise

  // Explicit cache: 'no-cache' and cacheMode alias are honored.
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

  // Constructor-level default cache override still allows per-request override.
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

  // Invalid cache mode fails fast before scheduling native fetch or timers.
  assert.throws(() => transport.fetch('/bad', {maxBytes: 64, cache: 'invalid-mode'}), /cache mode/i)
  assert.throws(() => createBrowserTransport(host, {cache: 'bogus'}), /cache mode/i)
  assert.strictEqual(timers.size, 0)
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

  // Default desktop concurrency = 6.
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

  // Settle out of order: 4 succeeds, 2 fails, 0 returns non-disposable object, rest succeed.
  calls[4].resolve({width: 256, height: 256, close() { ++closed }})
  calls[2].reject(Error('corrupt tile'))
  calls[0].resolve({width: 256, height: 256}) // Missing close() must not poison dispose()!
  await flush()
  assert.strictEqual(decoder.stats().activeDecodes, 3)
  assert(decoder.canDecode(), 'Settling decodes must free active slots immediately')

  // Verify job 4 resolved, job 2 & 0 rejected cleanly.
  const img4 = await jobs[4].promise
  assert.strictEqual(img4.width, 256)
  await assert.rejects(jobs[2].promise, /corrupt tile/)
  await assert.rejects(jobs[0].promise, /without disposal/)

  // Start disposal on still-pending job 5 before it resolves.
  const earlyDispose = decoder.dispose(jobs[5])
  assert.strictEqual(decoder.stats().activeDisposals, 1)
  assert.throws(() => decoder.destroy(), /owns/)

  // Resolve remaining jobs 1, 3, 5.
  for (const idx of [1, 3, 5]) calls[idx].resolve({width: 256, height: 256, close() { ++closed }})
  await flush()
  await earlyDispose
  await Promise.all(jobs.map(job => decoder.dispose(job)))

  // All 4 valid bitmaps closed (jobs 1, 3, 4, 5), 0 leaks, clean destroy.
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

  // Verify mobile (3) and mini (2) profile caps.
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

function withMockOffscreenCanvas(fn) {
  const previous = global.OffscreenCanvas
  const instances = []
  global.OffscreenCanvas = class MockOffscreenCanvas {
    constructor(width, height) {
      this.width = width
      this.height = height
      this.draws = []
      instances.push(this)
    }
    getContext(kind) {
      assert.strictEqual(kind, '2d')
      return {
        drawImage: (native, x, y) => {
          assert(this.width > 0 && this.height > 0, 'Must not draw to released OffscreenCanvas')
          this.draws.push({native, x, y})
        }
      }
    }
  }
  return Promise.resolve().then(() => fn(instances)).finally(() => {
    if (previous === undefined) delete global.OffscreenCanvas
    else global.OffscreenCanvas = previous
  })
}

function makeMockScene(requestImage) {
  const tileSize = 256
  return {
    adapter: {source: {tile_size: tileSize}},
    imageryVersion: 1,
    images: {id: 1},
    mipmaps: true,
    maximumTileBytes: 512 * 1024,
    texture(child, rowKey) {
      return {
        imageRequest: {
          key: rowKey,
          child,
          url: `/tile/${child.level}/${child.row}/${child.column}.png`
        }
      }
    },
    pipeline: {
      imageDecoder: {maximumQuote: () => ({workBytes: 512 * 1024, residentBytes: 256 * 1024})},
      checkedQuote: q => q,
      canReserveInputWorkspace: () => true,
      requestImage
    }
  }
}

async function testComposeImageryParallelAndCleanup() {
  const unhandled = []
  const onUnhandled = reason => unhandled.push(reason)
  process.on('unhandledRejection', onUnhandled)
  try {
    await withMockOffscreenCanvas(async canvases => {
      // 1. Parallel launch & out-of-order completion + immediate per-child lease release.
      {
        const started = []
        let activeLeases = 0
        const scene = makeMockScene((req, internalGpu) => {
          assert.strictEqual(internalGpu, true)
          const pending = deferred()
          let released = false, cancelled = false
          ++activeLeases
          const record = {
            req,
            pending,
            get released() { return released },
            get cancelled() { return cancelled },
            resolve(native) {
              pending.resolve({
                native,
                width: 256,
                height: 256,
                release() {
                  if (!released) { released = true; --activeLeases }
                }
              })
            }
          }
          started.push(record)
          return {
            promise: pending.promise,
            cancel() {
              if (!cancelled) {
                cancelled = true
                if (!released) { released = true; --activeLeases }
                pending.reject(Object.assign(new Error('Request cancelled'), {name: 'AbortError'}))
              }
            }
          }
        })

        const desc = composeImagery(scene, 'imagery/1/5/2/3', {level: 5, row: 2, column: 3})
        const job = desc.prepare()
        // ALL 4 child requests MUST have started immediately in parallel before any resolves!
        assert.strictEqual(started.length, 4, 'composeImagery must start all 4 child requests in parallel')
        assert.strictEqual(activeLeases, 4)

        // Resolve out of order (3, 1, 0, 2) and verify each lease releases right away.
        started[3].resolve('child-3'); await flush()
        assert.strictEqual(started[3].released, true, 'Child 3 lease must release immediately after draw')
        assert.strictEqual(activeLeases, 3)

        started[1].resolve('child-1'); await flush()
        assert.strictEqual(activeLeases, 2)

        started[0].resolve('child-0'); await flush()
        started[2].resolve('child-2')
        const result = await job.promise
        assert.strictEqual(activeLeases, 0, 'All 4 child leases must be released')
        assert.strictEqual(result.image.width, 512)
        assert.strictEqual(result.image.height, 512)
        const canvas = result.image.native
        assert.deepStrictEqual(canvas.draws, [
          {native: 'child-3', x: 256, y: 256},
          {native: 'child-1', x: 256, y: 0},
          {native: 'child-0', x: 0, y: 0},
          {native: 'child-2', x: 0, y: 256}
        ])
        result.release()
        assert.strictEqual(canvas.width, 0)
        assert.strictEqual(canvas.height, 0)
      }

      // 2. Explicit cancellation cancels all pending handles, releases resolved images & canvas.
      {
        const started = []
        let activeLeases = 0
        const scene = makeMockScene(req => {
          const pending = deferred()
          let released = false, cancelled = false
          ++activeLeases
          const record = {
            req, pending,
            get released() { return released },
            get cancelled() { return cancelled },
            resolve(native) {
              pending.resolve({
                native, width: 256, height: 256,
                release() { if (!released) { released = true; --activeLeases } }
              })
            }
          }
          started.push(record)
          return {
            promise: pending.promise,
            cancel() {
              if (!cancelled) {
                cancelled = true
                if (!released) { released = true; --activeLeases }
                pending.reject(Object.assign(new Error('Request cancelled'), {name: 'AbortError'}))
              }
            }
          }
        })

        const desc = composeImagery(scene, 'imagery/1/5/4/5', {level: 5, row: 4, column: 5})
        const beforeCount = canvases.length
        const job = desc.prepare()
        assert.strictEqual(started.length, 4)
        // Resolve child 0, also resolve child 1 right before cancel (same microtask race!).
        started[0].resolve('c0'); await flush()
        assert.strictEqual(activeLeases, 3)
        started[1].resolve('c1')
        job.cancel()
        await assert.rejects(job.promise, error => error.name === 'AbortError')
        await flush()
        assert.strictEqual(activeLeases, 0, 'Zero child leases may leak on cancel')
        assert.strictEqual(started[2].cancelled, true)
        assert.strictEqual(started[3].cancelled, true)
        assert.strictEqual(canvases[beforeCount].width, 0, 'Canvas must be released on cancel')
      }

      // 3. Partial sibling failure (HTTP 404 on child 1) cancels pending siblings & releases resolved images.
      {
        const started = []
        let activeLeases = 0
        const scene = makeMockScene(req => {
          const pending = deferred()
          let released = false, cancelled = false
          ++activeLeases
          const record = {
            req, pending,
            get released() { return released },
            get cancelled() { return cancelled },
            resolve(native) {
              pending.resolve({
                native, width: 256, height: 256,
                release() { if (!released) { released = true; --activeLeases } }
              })
            },
            reject(err) {
              if (!released) { released = true; --activeLeases }
              pending.reject(err)
            }
          }
          started.push(record)
          return {
            promise: pending.promise,
            cancel() {
              if (!cancelled) {
                cancelled = true
                if (!released) { released = true; --activeLeases }
                pending.reject(Object.assign(new Error('Request cancelled'), {name: 'AbortError'}))
              }
            }
          }
        })

        const desc = composeImagery(scene, 'imagery/1/6/1/2', {level: 6, row: 1, column: 2})
        const beforeCount = canvases.length
        const job = desc.prepare()
        started[0].resolve('ok-0'); await flush()
        // Child 2 resolves in the same tick that Child 1 fails with image_http.
        started[2].resolve('ok-2')
        started[1].reject(Object.assign(new Error('Image request returned HTTP 404'), {code: 'image_http', status: 404}))
        await assert.rejects(job.promise, error => error.code === 'image_http' && error.imageKey === 'imagery/1/6/1/2')
        await flush()
        assert.strictEqual(activeLeases, 0, 'Zero child leases may leak on partial failure')
        assert.strictEqual(started[3].cancelled, true, 'Pending sibling 3 must be cancelled on failure')
        assert.strictEqual(canvases[beforeCount].width, 0, 'Canvas must be released on failure')
      }

      // 4. Synchronous requestImage throw on child 2 cleans up children 0 & 1 with zero unhandled rejections.
      {
        const started = []
        let activeLeases = 0, callIndex = 0
        const scene = makeMockScene(req => {
          if (callIndex++ === 2) throw Object.assign(new Error('Image entry count is full'), {code: 'input_capacity'})
          const pending = deferred()
          let released = false, cancelled = false
          ++activeLeases
          const record = {req, pending, get cancelled() { return cancelled }}
          started.push(record)
          return {
            promise: pending.promise,
            cancel() {
              if (!cancelled) {
                cancelled = true
                if (!released) { released = true; --activeLeases }
                pending.reject(Object.assign(new Error('Request cancelled'), {name: 'AbortError'}))
              }
            }
          }
        })

        const desc = composeImagery(scene, 'imagery/1/7/0/0', {level: 7, row: 0, column: 0})
        const job = desc.prepare()
        await assert.rejects(job.promise, error => error.code === 'input_capacity')
        await flush()
        assert.strictEqual(started.length, 2)
        assert.strictEqual(started[0].cancelled, true)
        assert.strictEqual(started[1].cancelled, true)
        assert.strictEqual(activeLeases, 0)
      }
    })

    // 5. Real FramePipeline tight-capacity test: parallel composeImagery MUST NOT deadlock when
    //    inputCapacity fits atlas workspace + only 1 child at a time.
    await withMockOffscreenCanvas(async () => {
      const png = Uint8Array.from(Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=',
        'base64'
      ))
      let now = 0
      const timers = new Map()
      let timerId = 0
      const tasks = new TaskRunner({
        nowMs: () => now,
        setTimer(fn) { const id = ++timerId; timers.set(id, fn); return id },
        clearTimer(id) { timers.delete(id) },
        scheduleFrame() { throw Error('Unexpected frame') },
        cancelFrame() {}
      }, {maximumSliceMs: 10, maximumSteps: 32})
      async function pump() {
        for (let round = 0; round < 64; ++round) {
          await flush(4)
          if (!timers.size) break
          const [id, fn] = timers.entries().next().value
          timers.delete(id)
          now += 1
          fn()
        }
      }

      let closed = 0, fetched = 0
      const decoder = createBrowserImageDecoder({
        Blob: class {},
        createImageBitmap: async () => ({width: 1, height: 1, close() { ++closed }})
      }, {maximumConcurrent: 6})
      const maxBytes = 96
      const limits = {maximumBytes: maxBytes, maximumDimension: 1, maximumPixels: 1, expectedWidth: 1, expectedHeight: 1}
      const oneChildBytes = 2 * maxBytes + decoder.maximumQuote(limits).workBytes
      const atlasWorkspace = 2 * rgbaBytes(2, 2, false)
      // Tight inputCapacity: fits atlas workspace + strictly ONE child (NOT two!).
      const pipeline = new FramePipeline({
        tasks,
        transport: {
          fetch() {
            ++fetched
            return {
              promise: Promise.resolve({status: 200, data: png, headers: {}}),
              supportsPhysicalAbort: false,
              abort() { return false }
            }
          }
        },
        imageDecoder: decoder,
        maximumConcurrentRequests: 6,
        maximumConcurrentDecodes: 6,
        maximumInputBytes: atlasWorkspace + oneChildBytes + 32,
        maximumCpuBytes: 64 * 1024 * 1024
      })
      const source = pipeline.createSource('tight-compose')
      const scene = {
        adapter: {source: {tile_size: 1}},
        imageryVersion: 1,
        images: source,
        mipmaps: false,
        maximumTileBytes: maxBytes,
        pipeline,
        texture(child, rowKey) {
          return {
            imageRequest: {
              source,
              key: rowKey,
              url: `/tile/${child.level}/${child.row}/${child.column}.png`,
              maxBytes,
              limits
            }
          }
        }
      }
      assert.strictEqual(composeImagery.available(scene), true)
      const desc = composeImagery(scene, 'imagery/1/0/0/0', {level: 0, row: 0, column: 0})
      const job = desc.prepare()
      let settled = null
      job.promise.then(value => { settled = {value} }, error => { settled = {error} })
      for (let i = 0; i < 64 && !settled; ++i) await pump()
      assert(settled && settled.value, `Tight-capacity composeImagery deadlocked or failed: ${settled?.error}`)
      assert.strictEqual(fetched, 4)
      assert.strictEqual(settled.value.image.native.draws.length, 4)
      settled.value.release()
      await pump()
      const destroyPromise = pipeline.destroy()
      for (let i = 0; i < 64 && timers.size; ++i) await pump()
      await destroyPromise
      assert.strictEqual(closed, 4, 'All 4 decoded child bitmaps must be closed')
      assert.strictEqual(decoder.stats().destroyed, true)
      assert.strictEqual(pipeline.stats().inputBytes, 0)
    })

    await flush()
    assert.deepStrictEqual(unhandled, [], `Unexpected unhandled rejections: ${unhandled}`)
  } finally {
    process.off('unhandledRejection', onUnhandled)
  }
}

async function main() {
  await testTransportHttpCache()
  await testParallelImageDecode()
  await testComposeImageryParallelAndCleanup()
  console.log('Browser transport cache, parallel image decode (6/3/2), and parallel composeImagery cleanup passed')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
