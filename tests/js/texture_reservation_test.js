const assert = require('assert')
const { TextureStore } = require('../../adapters/webgl/texture_store')
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

async function main() {
  const decoder = global.createImageBitmap
  const abortController = global.AbortController
  // The repository's Wasm build image uses Node without browser globals.
  if (!abortController) global.AbortController = class {
    constructor() { this.signal = {aborted: false} }
    abort() { this.signal.aborted = true }
  }
  let finishDecode, closed = 0, requests = 0
  const renderer = {canvas: {ownerDocument: {}}, presentedTextures: new Map(),
    options: {managedResources: true, fetchTextures: async () => {
      ++requests
      return {ok: true, blob: async () => ({})}
    }}, requestRender() {}, imageryGroupReady: () => true}
  const store = new TextureStore(renderer, {urlForTile: () => 'https://tiles.example/image',
    maximumBytes: 611668, maximumEntries: 1, maximumConcurrent: 3,
    maximumRetries: 0, prefetchAncestors: false})
  global.createImageBitmap = () => new Promise(resolve => {
    finishDecode = () => resolve({width: 256, height: 256, close() { ++closed }})
  })
  const tile = {level: 0, matrix: 0, row: 0, column: 0}, key = '0/0/0/0'
  try {
    store.desired.set(key, tile)
    store.schedule(key, tile, 1)
    await tick()
    assert.strictEqual(requests, 1)
    assert.strictEqual(store.cache.stats().reservedBytes, 611668)
    assert.strictEqual(store.cache.stats().bytes, 0)
    assert(finishDecode)
    // Switching sources cancels I/O but cannot synchronously cancel a browser
    // decoder. Its lease must survive the source generation change.
    store.setSource(() => 'https://replacement.example/image', [])
    store.desired.set(key, tile)
    store.schedule(key, tile, 1)
    await tick()
    assert.strictEqual(requests, 1, 'A source switch reused memory still owned by a decoder')
    assert.strictEqual(store.cache.stats().reservedBytes, 611668)
    finishDecode()
    await tick(); await tick()
    assert.strictEqual(closed, 1, 'An obsolete decoded image was not closed')
    assert.strictEqual(store.cache.stats().reservedBytes, 0)
    assert.strictEqual(store.cache.stats().bytes, 0)
    store.advance()
    store.schedule(key, tile, 1)
    await tick()
    assert.strictEqual(requests, 2, 'Released capacity did not unblock the new source')
    finishDecode()
    await tick(); await tick()
    assert(store.cache.has(key))
    assert.strictEqual(store.cache.stats().reservedBytes, 0)
    assert.strictEqual(store.cache.stats().bytes, 611668)
    renderer.presentedTextures.set(key, tile)
    store.refreshProtection()
    const second = {level: 0, matrix: 0, row: 0, column: 1}
    store.desired.set('0/0/0/1', second)
    store.schedule('0/0/0/1', second, 1)
    await tick()
    assert.strictEqual(requests, 2, 'Pinned display capacity caused a doomed download/decode')
    assert(store.blockedByCapacity)
    assert.strictEqual(store.cache.stats().highWaterBytes, 611668)
  } finally {
    store.destroy()
    if (finishDecode) finishDecode()
    await tick(); await tick()
    if (decoder === undefined) delete global.createImageBitmap
    else global.createImageBitmap = decoder
    if (abortController === undefined) delete global.AbortController
    else global.AbortController = abortController
  }
  assert.strictEqual(closed, 2)
  assert.strictEqual(store.cache.stats().reservedBytes, 0)
  assert.strictEqual(store.scheduler.stats().active, 0)
  assert.strictEqual(store.advanceTimer, null)
  console.log('Texture pre-decode admission, source cancellation and pinned-capacity backpressure passed')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
