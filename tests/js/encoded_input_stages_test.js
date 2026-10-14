const assert = require('assert')
const {EncodedTextureStore} = require('../../adapters/browser/encoded_texture_store')
const {ResourceLedger} = require('../../sdk/js/resources/resource_ledger')
const {textureByteSize} = require('../../adapters/webgl/texture_store')
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

async function verify() {
  const headers = [], readers = [], cancelled = new Set()
  const nativeSetTimeout = global.setTimeout, nativeClearTimeout = global.clearTimeout, timers = new Set()
  global.setTimeout = (callback, milliseconds, ...args) => {
    let handle
    handle = nativeSetTimeout(() => { timers.delete(handle); callback(...args) }, milliseconds)
    if (milliseconds > 10000 && milliseconds <= 15000) timers.add(handle)
    return handle
  }
  global.clearTimeout = handle => { timers.delete(handle); nativeClearTimeout(handle) }
  const renderer = {canvas: {ownerDocument: {}}, gl: {deleteTexture() {}}, presentedTextures: new Map(),
    resourceLedger: new ResourceLedger(400000), requestResources() {}, requestRender() {},
    options: {managedResources: true, textureDescriptor: {tile_size: 16},
      fetchTextures: (url, {signal}) => new Promise(resolve => {
        const id = headers.length
        headers.push(() => resolve({ok: true, headers: {get: () => 'image/png'}, body: {
          cancel: async () => {cancelled.add(id)},
          getReader: () => ({read: () => signal.aborted ? Promise.resolve({done: true}) :
            new Promise(done => {readers.push(() => done({done: true}))}),
          cancel: async () => {cancelled.add(id)}, releaseLock() {}})
        }}))
      })}}
  const store = new EncodedTextureStore(renderer, {urlForTile: () => 'https://test.invalid/image',
    maximumBytes: 400000, maximumEntries: 32, maximumConcurrent: 3,
    maximumRetries: 0, prefetchAncestors: false, directTargets: true})
  try {
    store.sync(Array.from({length: 3}, (_, column) => ({texture: {level: 3, matrix: 3, row: 0, column}})), [])
    await tick(); await tick()
    assert.strictEqual(headers.length, 3, 'Header latency monopolized body credit and blocked the third network slot')
    assert.strictEqual(timers.size, 3)
    assert.strictEqual(store.inputBytes, 0)
    assert.strictEqual(store.pipelineBytes(), store.minimumWorkspaceBytes(), 'Headers have no funded serial continuation')
    assert.strictEqual(store.cache.reservedBytes, 3 * textureByteSize(16,16))
    headers.forEach(resolve => resolve())
    await tick(); await tick()
    assert.strictEqual(readers.length, 2, 'An unfunded third body started reading')
    assert.strictEqual(store.inputBytes, store.maximumInputBytes)
    assert.strictEqual(store.stats().waitingBodies, 1)
    assert.strictEqual(timers.size, 2, 'Local body backpressure was still charged to a network timeout')
    const ownedInputs = store.inputBytes
    store.setSource(() => 'https://replacement.invalid/image', [])
    await tick(); await tick()
    assert.strictEqual(store.stats().waitingBodies, 0)
    assert.strictEqual(timers.size, 0)
    assert.strictEqual(cancelled.size, 1, 'A waiting response body was left open')
    assert.strictEqual(store.inputBytes, ownedInputs, 'Source change refunded a reader before its acknowledgement')
    assert.strictEqual(renderer.resourceLedger.bytes, ownedInputs + 2 * textureByteSize(16,16))
    readers.forEach(resolve => resolve())
    await tick(); await tick()
    assert.strictEqual(store.inputBytes, 0)
    assert.strictEqual(renderer.resourceLedger.bytes, 0)
    assert.strictEqual(cancelled.size, 3)
  } finally {
    try {
      store.destroy()
      headers.forEach(resolve => resolve())
      readers.forEach(resolve => resolve())
      await tick(); await tick()
      assert.strictEqual(renderer.resourceLedger.bytes, 0)
      assert.strictEqual(timers.size, 0)
    } finally { global.setTimeout = nativeSetTimeout; global.clearTimeout = nativeClearTimeout }
  }
  console.log('Independent header latency, funded body reads and cancellation receipts passed')
}
module.exports = verify
if (require.main === module) verify().catch(error => {console.error(error); process.exitCode = 1})
