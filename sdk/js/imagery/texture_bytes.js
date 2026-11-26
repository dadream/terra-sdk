'use strict'

function rgbaBytes(width, height, mipmaps = false) {
  if (![width, height].every(n => Number.isInteger(n) && n >= 1 && n <= 32768)) throw Error('Invalid texture dimensions')
  let bytes = 0
  for (;;) {
    bytes += width * height * 4
    if (!mipmaps || width === 1 && height === 1) return bytes
    width = Math.max(1, Math.floor(width / 2)); height = Math.max(1, Math.floor(height / 2))
  }
}
module.exports = {rgbaBytes}
