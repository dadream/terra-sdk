'use strict'

const {requireInspectedImage} = require('./encoded_image')

function imageLimits(options) {
  if (!options || !Number.isSafeInteger(options.maximumBytes) || options.maximumBytes < 1 ||
      !Number.isInteger(options.maximumDimension) || options.maximumDimension < 1 || options.maximumDimension > 16384 ||
      !Number.isSafeInteger(options.maximumPixels) || options.maximumPixels < 1)
    throw Error('Invalid image decode limits')
  for (const key of ['expectedWidth', 'expectedHeight'])
    if (options[key] !== undefined && (!Number.isInteger(options[key]) || options[key] < 1 || options[key] > options.maximumDimension))
      throw Error('Invalid expected image dimensions')
  if (options.maximumComponentBits !== undefined &&
      (!Number.isInteger(options.maximumComponentBits) || options.maximumComponentBits < 1 || options.maximumComponentBits > 16))
    throw Error('Invalid maximum image component bits')
  return Object.freeze({maximumBytes: options.maximumBytes, maximumDimension: options.maximumDimension,
    maximumPixels: options.maximumPixels, expectedWidth: options.expectedWidth, expectedHeight: options.expectedHeight,
    maximumComponentBits: options.maximumComponentBits})
}
function imageQuote(encodedBytes, pixels, componentBits, mini) {
  // Reserve RGBA16 for 16-bit sources, RGBA8 otherwise. Decoder internals and
  // engine caches remain platform overhead; this is an admitted payload/copy
  // envelope, not a claim about measured native heap or immediate RSS return.
  const pixelBytes = pixels * (componentBits > 8 ? 8 : 4)
  const uriBytes = mini ? 2 * (Math.ceil(encodedBytes / 3) * 4 + 64) : 0
  const workBytes = encodedBytes + 3 * uriBytes + 2 * pixelBytes
  // Canvas Image exposes a load callback, not ImageBitmap's decoded-pixel
  // receipt. Some engines defer pixel work until upload. Keep its whole work
  // envelope through upload and replacement, even after the load callback.
  const residentBytes = mini ? workBytes : pixelBytes
  if (!Number.isSafeInteger(workBytes) || workBytes < residentBytes || residentBytes < 1)
    throw Error('Image footprint exceeds the supported accounting range')
  return Object.freeze({workBytes, residentBytes})
}
function quoteImage(info, mini = false) {
  requireInspectedImage(info)
  return imageQuote(info.encodedBytes, info.width * info.height, info.componentBits, mini)
}
function maximumImageQuote(options, mini = false) {
  const value = imageLimits(options)
  const pixels = Math.min(value.maximumPixels,
    (value.expectedWidth || value.maximumDimension) * (value.expectedHeight || value.maximumDimension))
  return imageQuote(value.maximumBytes, pixels, value.maximumComponentBits === undefined ? 16 : value.maximumComponentBits, mini)
}
function checkDecodedShape(image, width, height) {
  if (!image || image.width !== width || image.height !== height)
    throw Object.assign(Error('Decoded image dimensions differ from the inspected input'), {code: 'image_dimensions', retryable: false})
}

module.exports = {imageLimits, quoteImage, maximumImageQuote, checkDecodedShape}
