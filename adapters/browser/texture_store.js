const { TextureStore } = require('../webgl/texture_store')
const { ImageTextureStore } = require('../webgl/image_texture_store')
const { EncodedTextureStore } = require('./encoded_texture_store')

function createTextureStore(renderer, options) {
  const descriptor = renderer.options.textureDescriptor
  // Arbitrary planar images retain their existing dimension/recovery contract.
  if (!descriptor || descriptor.kind !== 'global-geodetic') return new TextureStore(renderer, options)
  const encoded = renderer.options.fetchTextures !== false && renderer.canvas.ownerDocument &&
    typeof createImageBitmap === 'function' && typeof Blob === 'function' && typeof fetch === 'function'
  return encoded ? new EncodedTextureStore(renderer, options) : new ImageTextureStore(renderer, options)
}

module.exports = { createTextureStore }
