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
    let busy = false
    const renderer = {canvas: {ownerDocument: {}}, gl: {deleteTexture() {}}, presentedTextures: new Map(),
      resourceLedger: new ResourceLedger(400000), options: {managedResources: true, textureDescriptor: {tile_size: 16},
        fetchTextures: async () => {
          assert(store.cache.reservedBytes >= store.requestBytes(), 'I/O began without encoded/GPU staging credit')
          ++requests; return response()
        }},
      requestResources() { ++wakeups }, requestRender() {},
      uploadTexture(image, width, height, commit, cancel) {
        assert(image && !image.closed)
        assert(!uploads.some(upload => upload.image === image), 'Image staged again before its upload receipt')
        if (busy) { cancel(); return false }
        busy = true
        uploads.push({image, commit: texture => {busy=false; return commit(texture)}, cancel: () => {busy=false; cancel()}})
        return true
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
    assert.strictEqual(decodes.length, 0, 'Network completion decoded without an upload consumer')
    const entry = store.cache.entries.get(key)
    assert(entry && entry.value.blob)
    assert.strictEqual(entry.byteSize, resident)
    store.prepareUploads(); await tick()
    for (let i = 0; i < 5; ++i) store.prepareUploads()
    assert.strictEqual(decodes.length, 1, 'Preparation started more than one decode without a GPU consumer')
    await completeDecode()
    for (let i = 0; i < 5; ++i) store.prepareUploads()
    assert.strictEqual(uploads.length, 0, 'CPU preparation submitted a GPU upload')
    assert.strictEqual(decodes.length, 0, 'A ready image failed to hold the decode slot')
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

    // An upload cancellation releases pixels but keeps the encoded recovery
    // source. The next GPU generation must enter the same bounded decoder.
    store.restoreContext(); store.processUploads(Infinity); await tick(); await completeDecode()
    store.processUploads(Infinity)
    uploads.shift().cancel()
    assert(entry.value.blob && !entry.value.image)
    assert.strictEqual(entry.byteSize, resident)
    store.restoreContext(); store.processUploads(Infinity); await tick(); await completeDecode()
    store.processUploads(Infinity)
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
    failing.sync([{texture: tile}], []); await tick()
    failing.processUploads(Infinity); await tick(); await completeDecode()
    failing.processUploads(Infinity); uploads.shift().commit({id: 4})
    failing.renderer.presentedTextures.set(key, tile); failing.refreshProtection()
    failing.restoreContext(); failing.processUploads(Infinity); await tick(); await completeDecode(true)
    assert(failing.failed.has(key), 'Recovery decode failure was hidden')
    assert.strictEqual(failing.cache.bytes + failing.cache.reservedBytes, 0)
    failing.destroy()

    const pair = makeStore(), second = {...tile, matrix: 1}
    pair.sync([{texture: tile}, {texture: second}], [])
    await tick(); await tick(); await tick()
    assert.strictEqual(pair.cache.entries.size, 2)
    assert.strictEqual(decodes.length, 0)
    pair.processUploads(Infinity); await tick(); await completeDecode(); pair.processUploads(Infinity)
    pair.processUploads(Infinity); await tick()
    assert.strictEqual(decodes.length, 1, 'An accepted upload did not allow the next decode to overlap')
    await completeDecode(); pair.processUploads(Infinity); await tick()
    assert.strictEqual(decodes.length, 0, 'A full ready slot started another decode')
    assert.strictEqual(pair.stats().decodedBytes, 2048)
    assert.strictEqual(pair.stats().decodePhase, 'upload')
    uploads.shift().commit({id: 5})
    pair.processUploads(Infinity)
    uploads.shift().commit({id: 6})
    pair.renderer.presentedTextures.set(key,tile)
    pair.renderer.presentedTextures.set('0/1/0/0',second); pair.refreshProtection()
    pair.restoreContext(); pair.processUploads(Infinity); await tick()
    assert.strictEqual(decodes.length, 1, 'Recovery decoded the whole visible cut at once')
    await completeDecode(); pair.processUploads(Infinity); await tick()
    assert.strictEqual(decodes.length, 1, 'Recovery could not prepare one image behind an accepted upload')
    await completeDecode()
    uploads.shift().commit({id: 7})
    pair.processUploads(Infinity)
    while (uploads.length) uploads.shift().commit({id: 7})
    assert.strictEqual(pair.stats().decodedBytes, 0)
    pair.destroy()

    // Cancelling the submitted image must not cancel or close the next ready
    // image. A rejected attempt for that next image retains its decode slot.
    const interrupted = makeStore()
    interrupted.sync([{texture: tile}, {texture: second}], [])
    await tick(); await tick(); await tick()
    interrupted.processUploads(Infinity); await tick(); await completeDecode()
    interrupted.processUploads(Infinity); await tick(); await completeDecode()
    interrupted.processUploads(Infinity)
    const cancelled = uploads.shift(), nextImage = interrupted.preparing.entry.value.image
    cancelled.cancel()
    assert.strictEqual(cancelled.image.closed, 1)
    assert.strictEqual(nextImage.closed, 0)
    assert.strictEqual(interrupted.stats().decodedBytes, 1024)
    interrupted.sync([{texture: second}], [])
    interrupted.processUploads(Infinity); uploads.shift().commit({id: 11})
    assert.strictEqual(interrupted.stats().decodedBytes, 0)
    interrupted.destroy()

    const backlog = makeStore()
    const tiles = Array.from({length: 8}, (_,column) => ({level: 2, matrix: 3, row: 0, column}))
    backlog.sync(tiles.map(texture => ({texture})), [])
    for (let i = 0; i < 30 && backlog.cache.entries.size < 8; ++i) await tick()
    assert.strictEqual(backlog.cache.entries.size, 8, 'The network queue did not fill independently')
    assert.strictEqual(decodes.length, 0)
    backlog.processUploads(Infinity); await tick(); await completeDecode(); backlog.processUploads(Infinity)
    await tick(); await completeDecode()
    for (let i = 0; i < 5; ++i) { backlog.processUploads(Infinity); await tick() }
    assert.strictEqual(decodes.length, 0, 'An upload stall decoded the remaining backlog')
    assert.strictEqual(backlog.stats().decodedBytes, 2048)
    assert.strictEqual(uploads.length, 1)
    for (let i = 0; i < 8; ++i) {
      assert.strictEqual(uploads.length, 1)
      uploads.shift().commit({id: 20+i})
      backlog.processUploads(Infinity); await tick()
      if (decodes.length) await completeDecode()
      assert(backlog.stats().decodedBytes <= 2048, 'Decode/upload overlap exceeded its bound')
    }
    assert(tiles.every(tile => backlog.gpuReady([tile.level,tile.matrix,tile.row,tile.column].join('/'))))
    assert.strictEqual(backlog.stats().decodedBytes, 0)
    backlog.destroy()

    const switched = makeStore()
    switched.sync([{texture: tile}], []); await tick()
    switched.processUploads(Infinity); await tick()
    switched.renderer.options.textureDescriptor.tile_size = 32
    switched.setSource(() => 'https://replacement.invalid', [])
    const oldCredit = switched.cache.bytes
    assert(oldCredit > 0)
    await completeDecode()
    assert.strictEqual(switched.cache.bytes, 0)
    switched.sync([{texture: tile}], []); await tick()
    switched.processUploads(Infinity); await tick(); await completeDecode(false,32)
    switched.processUploads(Infinity); uploads.shift().commit({id: 8})
    assert.strictEqual(switched.cache.bytes, textureByteSize(32,32) + 100)
    switched.destroy()

    // Moving away after decode must release the lane, while keeping useful
    // encoded content available for a later return without another download.
    const moving = makeStore()
    moving.sync([{texture: tile}, {texture: second}], []); await tick(); await tick()
    moving.processUploads(Infinity); await tick(); await completeDecode()
    const stale = moving.cache.entries.get(key), staleImage = stale.value.image
    const fetched = requests
    moving.sync([{texture: second}], [])
    moving.processUploads(Infinity); await tick()
    assert.strictEqual(staleImage.closed, 1)
    assert.strictEqual(stale.byteSize, resident)
    assert(stale.value.blob && !stale.value.image)
    assert.strictEqual(decodes.length, 1, 'A no-longer-uploadable image monopolized decoding')
    await completeDecode(); moving.processUploads(Infinity); uploads.shift().commit({id: 9})
    moving.sync([{texture: tile}], [])
    moving.processUploads(Infinity); await tick(); await completeDecode()
    moving.processUploads(Infinity); uploads.shift().commit({id: 10})
    assert.strictEqual(requests, fetched)
    moving.destroy()

    // An obsolete submitted upload keeps its bitmap and credit through the
    // receipt even though the next source may already have encoded content.
    const replaced = makeStore()
    replaced.sync([{texture: tile}], []); await tick()
    replaced.processUploads(Infinity); await tick(); await completeDecode(); replaced.processUploads(Infinity)
    const submitted = uploads.shift(), oldImage = submitted.image, owned = replaced.cache.bytes
    replaced.setSource(() => 'https://replacement.invalid', [])
    assert.strictEqual(oldImage.closed, 0)
    assert.strictEqual(replaced.cache.bytes, owned)
    assert.strictEqual(replaced.preparing, null)
    submitted.cancel()
    assert.strictEqual(oldImage.closed, 1)
    assert.strictEqual(replaced.cache.bytes, 0)
    replaced.destroy()

    const invalid = makeStore()
    invalid.sync([{texture: tile}], []); await tick()
    invalid.processUploads(Infinity); await tick(); await completeDecode(false,32)
    assert(invalid.failed.has(key), 'Invalid dimensions did not enter the failure policy')
    assert.strictEqual(invalid.cache.bytes, 0)
    assert.strictEqual(invalid.preparing, null)
    invalid.destroy()

    const dying = makeStore()
    dying.sync([{texture: tile}], []); await tick()
    dying.processUploads(Infinity); await tick()
    dying.destroy()
    assert(dying.cache.bytes > 0, 'Destroy refunded a running decoder')
    await completeDecode()
    assert.strictEqual(dying.cache.bytes, 0)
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
