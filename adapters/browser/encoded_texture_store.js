const { ProducedTextureStore } = require('../webgl/produced_texture_store')

// Fetch keeps bounded encoded inputs; one decoder feeds the shared uploader.
class EncodedTextureStore extends ProducedTextureStore {
  configureDimensions() {
    const descriptor = this.renderer.options.textureDescriptor
    this.tileSize = Number(descriptor && descriptor.tile_size) || 256
    this.decodeBytes = this.tileSize * this.tileSize * 4
    this.decodeOverlapBytes = this.decodeBytes
    this.encodedLimit = Math.max(65536, this.decodeBytes * 2)
    // Two worst-case body/assembly envelopes; all downloaded and retained
    // inputs share this bound, independent of cache size or request count.
    this.inputEnvelopeBytes = this.encodedLimit * 2
    this.maximumInputBytes = this.inputEnvelopeBytes * 2
    this.maximumPipelineBytes = this.maximumInputBytes + 2 * this.decodeBytes
    this.estimatedTileBytes = this.resourceBytes(this.tileSize, this.tileSize)
  }

  validateImage(image, tileSize) {
    if (image.width === tileSize && image.height === tileSize) return image
    image.close()
    throw new Error('Texture dimensions differ from the imagery descriptor')
  }

  requestAsset(url, reservation) {
    const {tileSize, encodedLimit} = this
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; controller.abort() }, 15000)
    const request = typeof this.renderer.options.fetchTextures === 'function' ? this.renderer.options.fetchTextures : fetch
    const promise = Promise.resolve().then(() => request(url, {signal: controller.signal})).then(async response => {
      if (!response.ok) {
        if (response.body) await response.body.cancel().catch(() => {})
        throw Object.assign(new Error(`Texture returned HTTP ${response.status}`), {status: response.status})
      }
      if (!response.body || typeof response.body.getReader !== 'function') throw new Error('Texture response requires a readable body')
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
    }).finally(() => clearTimeout(timer))
    return {promise, abort: () => controller.abort()}
  }

  prepareAsset(key, entry) {
    const asset = entry.value
    if (asset.image) return true
    if (this.preparing || !asset.blob) return false
    const workspace = asset.input.workspace
    asset.decodeCredit = workspace.take(asset.width * asset.height * 4)
    if (!asset.decodeCredit) return false
    const release = this.cache.retain(key), generation = this.generation
    const task = {key, entry, release, cancelled: false, ready: false}
    this.preparing = task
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
      if (!task.ready) this.finishPreparation(task)
      if (!this.disposed) {
        this.scheduleAdvance()
        this.renderer.requestResources()
      }
    })
    return false
  }
}

module.exports = { EncodedTextureStore }
