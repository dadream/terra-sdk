const assert = require('assert')
const { EncodedTextureStore } = require('../../adapters/browser/encoded_texture_store')
const { ResourceLedger } = require('../../sdk/js/resources/resource_ledger')
const { textureByteSize } = require('../../adapters/webgl/texture_store')
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

async function main() {
  const saved = {Blob: global.Blob, AbortController: global.AbortController, createImageBitmap: global.createImageBitmap}
  if (!global.Blob) global.Blob = class { constructor(chunks) { this.size = chunks.reduce((n,c) => n+c.byteLength,0) } }
  if (!global.AbortController) global.AbortController = class {
    constructor() { this.signal = {aborted: false} }
    abort() { this.signal.aborted = true }
  }
  const decodes = [], images = [], stores = [], uploads = []
  let requests = 0, cancelledBodies = 0, oversized = false, wakeups = 0
  global.createImageBitmap = blob => new Promise((resolve, reject) => {
    assert(blob && blob.size > 0)
    decodes.push({resolve: (size = 16) => {
      const image = {width: size, height: size, closed: 0, close() { assert.strictEqual(this.closed++, 0, 'Bitmap closed twice') }}
      images.push(image); resolve(image)
    }, reject})
  })
  const completeDecode = async (fail, size) => {
    const pending = decodes.shift(); assert(pending, 'Decoder did not start')
    if (fail) pending.reject(new Error('Decoder rejected the retained source'))
    else pending.resolve(size)
    await tick(); await tick()
  }
  const response = () => {
    let read = false
    return {ok: true, headers: {get: () => 'image/png'}, body: {getReader: () => ({
      read: async () => read ? {done: true} : (read = true, {done: false, value: new Uint8Array(oversized ? 65537 : 100)}),
      cancel: async () => { ++cancelledBodies }, releaseLock() {}
    })}}
  }
  const makeStore = () => {
    const renderer = {canvas: {ownerDocument: {}}, gl: {deleteTexture() {}}, presentedTextures: new Map(),
      resourceLedger: new ResourceLedger(400000), options: {managedResources: true, textureDescriptor: {tile_size: 16},
        fetchTextures: async () => { ++requests; return response() }},
      requestResources() { ++wakeups }, requestRender() {},
      uploadTexture(image, width, height, commit, cancel) {
        assert(image && !image.closed); uploads.push({image, commit, cancel}); return true
      }}
    const store = new EncodedTextureStore(renderer, {urlForTile: tile => 'https://imagery.invalid/' + tile.column,
      maximumEntries: 16, maximumBytes: 400000, maximumConcurrent: 1, maximumRetries: 0,
      prefetchAncestors: false, directTargets: true})
    stores.push(store)
    return store
  }
  const tile = {level: 0, matrix: 0, row: 0, column: 0}, key = '0/0/0/0'
  const gpu = textureByteSize(16,16), resident = gpu + 100
  try {
    const store = makeStore()
    store.sync([{texture: tile}], [])
    await tick()
    assert.strictEqual(store.cache.stats().reservedBytes, store.requestBytes(), 'I/O began without full staging credit')
    await completeDecode()
    const entry = store.cache.entries.get(key)
    assert(entry && entry.value.blob)
    assert.strictEqual(entry.byteSize, resident + 1024)
    store.processUploads(Infinity)
    assert.strictEqual(entry.value.image.closed, 0, 'CPU pixels were freed before GPU completion')
    uploads.shift().commit({id: 1})
    assert.strictEqual(entry.value.image, null)
    assert.strictEqual(entry.byteSize, resident)
    assert.strictEqual(store.cache.bytes, resident)
    assert.strictEqual(store.renderer.resourceLedger.bytes, resident)
    store.renderer.presentedTextures.set(key, tile); store.refreshProtection()
    const requestCount = requests

    store.restoreContext()
    store.renderer.resourceLedger.setLimit(resident)
    store.processUploads(Infinity)
    assert.strictEqual(decodes.length, 0, 'Context recovery decoded before receiving memory credit')
    assert.strictEqual(entry.byteSize, resident)
    store.renderer.resourceLedger.setLimit(400000)
    store.processUploads(Infinity)
    assert.strictEqual(entry.byteSize, resident + 1024)
    store.processUploads(Infinity)
    assert.strictEqual(decodes.length, 0) // Decoder starts at the next microtask.
    await tick()
    assert.strictEqual(decodes.length, 1, 'Recovery started duplicate decode jobs')
    await completeDecode()
    store.processUploads(Infinity)
    uploads.shift().commit({id: 2})
    assert.strictEqual(requests, requestCount, 'Recovery fetched an image with retained encoded content')
    assert.strictEqual(store.cache.bytes, resident)

    // A lost upload retains its decoded source for the next GPU generation.
    store.restoreContext(); store.processUploads(Infinity); await tick(); await completeDecode()
    store.processUploads(Infinity)
    uploads.shift().cancel()
    assert(entry.value.image && !entry.value.image.closed)
    store.restoreContext(); store.processUploads(Infinity)
    uploads.shift().commit({id: 3})
    assert.strictEqual(store.cache.bytes, resident)

    // Source replacement keeps an in-flight decoder's whole entry charged.
    store.restoreContext(); store.processUploads(Infinity); await tick()
    const heldBytes = store.cache.bytes
    store.setSource(() => 'https://replacement.invalid', [])
    assert.strictEqual(store.cache.bytes, heldBytes)
    assert.strictEqual(store.cache.stats().retainedEntries, 1)
    await completeDecode()
    assert.strictEqual(store.cache.bytes, 0)
    assert.strictEqual(store.renderer.resourceLedger.bytes, 0)
    store.destroy()

    const bounded = makeStore()
    oversized = true
    bounded.sync([{texture: tile}], [])
    await tick(); await tick()
    assert.strictEqual(cancelledBodies, 1, 'Oversized body was not cancelled')
    assert.strictEqual(decodes.length, 0, 'Oversized encoded source reached the decoder')
    assert.strictEqual(bounded.cache.bytes + bounded.cache.reservedBytes, 0)
    assert(bounded.failed.has(key))
    bounded.destroy(); oversized = false

    const failing = makeStore()
    failing.sync([{texture: tile}], []); await tick(); await completeDecode()
    failing.processUploads(Infinity); uploads.shift().commit({id: 4})
    failing.renderer.presentedTextures.set(key, tile); failing.refreshProtection()
    failing.restoreContext(); failing.processUploads(Infinity); await tick(); await completeDecode(true)
    assert(failing.failed.has(key), 'Recovery decode failure was hidden')
    assert.strictEqual(failing.cache.bytes + failing.cache.reservedBytes, 0)
    failing.destroy()

    const pair = makeStore(), second = {...tile, matrix: 1}
    pair.sync([{texture: tile}, {texture: second}], [])
    await tick(); await completeDecode(); await completeDecode()
    pair.processUploads(Infinity)
    while (uploads.length) uploads.shift().commit({id: 5})
    pair.renderer.presentedTextures.set(key,tile)
    pair.renderer.presentedTextures.set('0/1/0/0',second); pair.refreshProtection()
    pair.restoreContext(); pair.processUploads(Infinity); await tick()
    assert.strictEqual(decodes.length, 1, 'Recovery decoded the whole visible cut at once')
    await completeDecode(); pair.processUploads(Infinity); await tick()
    assert.strictEqual(decodes.length, 1, 'Remaining visible recovery did not advance')
    while (uploads.length) uploads.shift().commit({id: 6})
    await completeDecode(); pair.processUploads(Infinity)
    while (uploads.length) uploads.shift().commit({id: 7})
    assert.strictEqual(pair.stats().decodedBytes, 0)
    pair.destroy()

    const switched = makeStore()
    switched.sync([{texture: tile}], []); await tick()
    switched.renderer.options.textureDescriptor.tile_size = 32
    switched.setSource(() => 'https://replacement.invalid', [])
    const oldCredit = switched.cache.reservedBytes
    assert(oldCredit > 0)
    await completeDecode()
    assert.strictEqual(switched.cache.reservedBytes, 0)
    switched.sync([{texture: tile}], []); await tick(); await completeDecode(false,32)
    switched.processUploads(Infinity); uploads.shift().commit({id: 8})
    assert.strictEqual(switched.cache.bytes, textureByteSize(32,32) + 100)
    switched.destroy()

    const dying = makeStore()
    dying.sync([{texture: tile}], []); await tick()
    dying.destroy()
    assert(dying.cache.reservedBytes > 0, 'Destroy refunded a running decoder')
    await completeDecode()
    assert.strictEqual(dying.cache.reservedBytes, 0)
    assert(wakeups > 0)
  } finally {
    stores.forEach(store => store.destroy())
    while (decodes.length) { decodes.shift().resolve(); await tick() }
    while (uploads.length) uploads.shift().cancel()
    await tick()
    for (const name of Object.keys(saved)) {
      if (saved[name] === undefined) delete global[name]
      else global[name] = saved[name]
    }
  }
  assert(images.every(image => image.closed === 1), 'Decoded images survived teardown')
  assert(stores.every(store => store.renderer.resourceLedger.bytes === 0 && !store.preparing))
  console.log('Encoded imagery admission, fence lifetime, offline recovery, pressure, cancellation and failure passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
