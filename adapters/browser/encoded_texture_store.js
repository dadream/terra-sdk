const { ProducedTextureStore } = require('../webgl/produced_texture_store')
const { ResourceWaitQueue } = require('../../sdk/js/resources/resource_wait_queue')
const { monotonicNow } = require('../../sdk/js/diagnostics/timing')

// Bounded asynchronous decoders feed the shared uploader through the funded
// cache. Completed pixels retain credit until their actual upload receipt.
class EncodedTextureStore extends ProducedTextureStore {
  constructor(renderer, options) {
    super(renderer, options)
    this.inputQueue = new ResourceWaitQueue()
    this.releaseInputListener = renderer.resourceLedger.subscribe(() => this.inputQueue.wake())
  }

  // Fetch headers occupy a bounded scheduler slot and a funded destination,
  // while bodies borrow the shared serial continuation only before reading.
  initialInputBytes() { return 0 }
  inputCapacityChanged() { if (this.inputQueue) this.inputQueue.wake() }

  configureDimensions() {
    const descriptor = this.renderer.options.textureDescriptor
    this.tileSize = Number(descriptor && descriptor.tile_size) || 256
    this.decodeBytes = this.tileSize * this.tileSize * 4
    this.decodeOverlapBytes = this.decodeBytes
    this.encodedLimit = Math.max(65536, this.decodeBytes * 2)
    // Match body capacity to the admitted network concurrency. A fixed pair
    // silently serializes larger request pools even with ample shared credit.
    this.inputEnvelopeBytes = this.encodedLimit * 2
    this.configurePipeline()
    this.estimatedTileBytes = this.resourceBytes(this.tileSize, this.tileSize)
  }

  configurePipeline() {
    // One four-child replacement can prepare together instead of serializing
    // browser callback latency. Smaller request profiles remain equally bounded.
    // This count grants no memory: every task still takes its pixel credit.
    this.maximumPreparationTasks = Math.min(4, this.scheduler.maximumConcurrent)
    this.maximumInputBytes = this.inputEnvelopeBytes * Math.max(2, this.scheduler.maximumConcurrent)
    this.maximumPipelineBytes = this.maximumInputBytes + 2 * this.decodeBytes
  }

  setMaximumConcurrent(value) {
    super.setMaximumConcurrent(value)
    // These are ceilings, not reservations. A reduction never refunds inputs
    // still owned by readers/decoders; new input waits for their receipts.
    this.configurePipeline()
    this.inputCapacityChanged()
  }

  validateImage(image, tileSize) {
    if (image.width === tileSize && image.height === tileSize) return image
    image.close()
    throw new Error('Texture dimensions differ from the imagery descriptor')
  }

  requestAsset(url, reservation) {
    const {tileSize, encodedLimit} = this
    const controller = new AbortController()
    let timedOut = false, waiting = null, timer = null, remainingMs = 15000, startedAt = 0
    const stopTimer = () => {
      if (timer !== null) {
        remainingMs = Math.max(0, remainingMs - (monotonicNow() - startedAt))
        clearTimeout(timer); timer = null
      }
    }
    const abort = () => { stopTimer(); controller.abort(); if (waiting) waiting.cancel() }
    const startTimer = () => {
      startedAt = monotonicNow()
      timer = setTimeout(() => { timedOut = true; abort() }, remainingMs)
    }
    startTimer()
    const request = typeof this.renderer.options.fetchTextures === 'function' ? this.renderer.options.fetchTextures : fetch
    const promise = Promise.resolve().then(() => request(url, {signal: controller.signal})).then(async response => {
      stopTimer()
      if (!response.ok) {
        if (response.body) await response.body.cancel().catch(() => {})
        throw Object.assign(new Error(`Texture returned HTTP ${response.status}`), {status: response.status})
      }
      if (!response.body || typeof response.body.getReader !== 'function') throw new Error('Texture response requires a readable body')
      // A response has not become SDK-owned image bytes yet. Do not pull the
      // stream until the complete bounded body/assembly envelope is acquired.
      try {
        if (controller.signal.aborted) throw new Error('Texture request cancelled')
        waiting = this.inputQueue.wait(() => this.startInput(reservation.input))
        await waiting.promise
        waiting = null
        if (controller.signal.aborted) throw new Error('Texture request cancelled')
        // Waiting for SDK credit is local backpressure, not a network timeout.
        startTimer()
      } catch (error) {
        await response.body.cancel().catch(() => {})
        throw error
      }
      const reader = response.body.getReader(), chunks = []
      let size = 0, complete = false
      try {
        for (;;) {
          const next = await reader.read()
          if (controller.signal.aborted) throw Object.assign(new Error('Texture request cancelled'), {name: 'AbortError'})
          if (next.done) { complete = true; break }
          size += next.value.byteLength
          if (size > encodedLimit) throw new Error('Encoded texture exceeds the bounded tile input')
          chunks.push(next.value)
        }
      } finally {
        if (!complete) await reader.cancel().catch(() => {})
        reader.releaseLock()
      }
      return new Blob(chunks, {type: response.headers.get('content-type') || ''})
    }).then(blob => {
      const input = reservation.input
      input.resize(blob.size)
      input.transferred = true
      return {blob, input, image: null, texture: null, width: tileSize, height: tileSize, url}
    }).catch(error => {
      if (timedOut) throw new Error('Texture image request timed out')
      throw error
    }).finally(stopTimer)
    return {promise, abort}
  }

  prepareAsset(key, entry) {
    const asset = entry.value
    if (asset.image) return true
    if (this.preparations.has(entry) || this.preparations.size >= this.maximumPreparationTasks || !asset.blob) return false
    const workspace = asset.input.workspace
    asset.decodeCredit = workspace.take(asset.width * asset.height * 4)
    if (!asset.decodeCredit) return false
    const release = this.cache.retain(key), generation = this.generation
    const task = {key, entry, release, cancelled: false, ready: false}
    this.preparations.set(entry, task)
    const current = () => !task.cancelled && generation === this.generation && this.cache.entries.get(key) === entry
    task.promise = Promise.resolve().then(() => createImageBitmap(asset.blob)).then(image => {
      if (!current()) { image.close(); return }
      asset.image = this.validateImage(image, asset.width)
      asset.decodeCredit.mark('resident')
      task.ready = true
    }).catch(error => {
      if (!current()) return
      const tile = this.desired.get(key) || this.renderer.presentedTextures.get(key)
      this.cache.delete(key)
      if (tile) this.requestFailed(key, tile, error, generation)
    }).finally(() => {
      // The cache owns completed pixels and their exact decode credit until
      // upload/eviction. Free only this decoder's slot; out-of-order completion
      // must not release a different decoder or an accepted GPU upload.
      this.finishPreparation(task)
      if (!this.disposed) {
        this.scheduleAdvance()
        this.renderer.requestResources()
      }
    })
    return false
  }

  destroy() {
    super.destroy()
    this.releaseInputListener()
  }

  stats() {
    return Object.assign(super.stats(), {waitingBodies: this.inputQueue.pending.length})
  }
}

module.exports = { EncodedTextureStore }
