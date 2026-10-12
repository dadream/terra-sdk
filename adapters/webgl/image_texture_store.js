const { ProducedTextureStore } = require('./produced_texture_store')
const { imageTask } = require('./texture_store')

// Canvas image APIs combine download and decode. Fund pixels before setting
// src, retain them through upload completion, then keep only GPU residency.
class ImageTextureStore extends ProducedTextureStore {
  configureDimensions() {
    const descriptor = this.renderer.options.textureDescriptor
    this.tileSize = Number(descriptor && descriptor.tile_size) || 256
    this.decodeBytes = this.tileSize * this.tileSize * 4
    this.inputEnvelopeBytes = this.decodeBytes
    this.decodeOverlapBytes = 0
    this.maximumInputBytes = this.maximumPipelineBytes = 2 * this.decodeBytes
    this.estimatedTileBytes = this.resourceBytes(this.tileSize, this.tileSize)
  }

  requestAsset(url, reservation) {
    const size = this.tileSize
    const task = imageTask(this.canvas, url, 15000, false)
    return {abort: task.abort, promise: task.promise.then(image => {
      if (image.width !== size || image.height !== size) {
        this.releasePixels({image})
        throw new Error('Texture dimensions differ from the imagery descriptor')
      }
      const input = reservation.input
      input.resize(size * size * 4)
      input.transferred = true
      return {input, image, texture: null, width: size, height: size, url}
    })}
  }

  prepareAsset(key, entry) { return Boolean(entry.value.image) }
}

module.exports = { ImageTextureStore }
