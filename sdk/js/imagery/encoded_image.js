'use strict'

const inspected = new WeakMap()
const pngDepths = {0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16]}
const crcTable = new Int32Array(256)
for (let byte = 0; byte < 256; ++byte) {
  let crc = byte
  for (let bit = 0; bit < 8; ++bit) crc = crc & 1 ? 0xedb88320 ^ crc >>> 1 : crc >>> 1
  crcTable[byte] = crc
}
function invalid(message) { return Object.assign(Error(message), {code: 'invalid_image', retryable: false}) }
function unsupported(message) { return Object.assign(Error(message), {code: 'unsupported_image', retryable: false}) }
function requireBytes(data, offset, count, end = data.length) {
  if (offset < 0 || count < 0 || offset + count > end) throw invalid('Truncated image metadata')
}
function be16(data, offset) { return data[offset] * 256 + data[offset + 1] }
function be32(data, offset) { return data[offset] * 16777216 + data[offset + 1] * 65536 + data[offset + 2] * 256 + data[offset + 3] }
function text(data, offset, length) { return String.fromCharCode(...data.subarray(offset, offset + length)) }

function dimensions(width, height, bits, mimeType, data, limits) {
  if (!width || !height || width > limits.maximumDimension || height > limits.maximumDimension ||
      width * height > limits.maximumPixels ||
      limits.expectedWidth !== undefined && width !== limits.expectedWidth ||
      limits.expectedHeight !== undefined && height !== limits.expectedHeight)
    throw Object.assign(Error('Image dimensions exceed or differ from the admitted shape'), {code: 'image_dimensions', retryable: false})
  return Object.freeze({width, height, componentBits: bits, mimeType, encodedBytes: data.byteLength, rgba8Bytes: width * height * 4})
}

// Georeferenced tiles have a fixed orientation. Do not silently allow host
// decoders to rotate/mirror them differently. IFD0 has a bounded metadata walk;
// thumbnail/sub-IFD payloads are not interpreted as the primary image shape.
function verifyOrientation(data, start, end) {
  requireBytes(data, start, 8, end)
  const order = text(data, start, 2)
  if (order !== 'II' && order !== 'MM') throw invalid('Invalid EXIF byte order')
  const u16 = offset => {
    requireBytes(data, offset, 2, end)
    return order === 'MM' ? be16(data, offset) : data[offset] + data[offset + 1] * 256
  }
  const u32 = offset => {
    requireBytes(data, offset, 4, end)
    return order === 'MM' ? be32(data, offset) : data[offset] + data[offset + 1] * 256 + data[offset + 2] * 65536 + data[offset + 3] * 16777216
  }
  if (u16(start + 2) !== 42) throw invalid('Invalid EXIF TIFF header')
  const relative = u32(start + 4)
  if (relative < 8) throw invalid('Invalid EXIF directory offset')
  const directory = start + relative, count = u16(directory)
  if (count > 512) throw unsupported('EXIF directory exceeds the bounded metadata scan')
  requireBytes(data, directory + 2, count * 12 + 4, end)
  let found = false
  for (let i = 0; i < count; ++i) {
    const row = directory + 2 + i * 12
    if (u16(row) !== 0x112) continue
    if (found || u16(row + 2) !== 3 || u32(row + 4) !== 1) throw invalid('Invalid EXIF orientation')
    found = true
    if (u16(row + 8) !== 1) throw unsupported('Georeferenced image orientation must be unrotated')
  }
}

// Keep the integer loop out of the generator's suspended state. The outer
// iterator still bounds each chunk of inspection to at most 16 KiB.
function crcSlice(data, first, last, crc) {
  for (let i = first; i < last; ++i) crc = crcTable[(crc ^ data[i]) & 255] ^ crc >>> 8
  return crc
}

function* png(data, limits) {
  let offset = 8, info = null, pixels = false, palette = false
  while (offset < data.length) {
    requireBytes(data, offset, 12)
    const length = be32(data, offset), begin = offset + 8, end = begin + length
    const kind = String.fromCharCode(data[offset + 4], data[offset + 5], data[offset + 6], data[offset + 7])
    requireBytes(data, begin, length + 4)
    if (!/^[A-Za-z]{4}$/.test(kind)) throw invalid('Invalid PNG chunk type')
    let crc = -1
    for (let index = offset + 4; index < end; index += 16384) {
      crc = crcSlice(data, index, Math.min(end, index + 16384), crc)
      if (index + 16384 <= end) yield index + 16384
    }
    if (((crc ^ 0xffffffff) >>> 0) !== be32(data, end)) throw invalid('PNG chunk checksum differs from its payload')
    if (!info && kind !== 'IHDR') throw invalid('PNG must start with IHDR')
    if (kind === 'IHDR') {
      if (info || length !== 13) throw invalid('Invalid or repeated PNG image header')
      const bits = data[begin + 8], color = data[begin + 9]
      if (!pngDepths[color] || !pngDepths[color].includes(bits) || data[begin + 10] || data[begin + 11] || data[begin + 12] > 1)
        throw invalid('Invalid PNG pixel format')
      info = dimensions(be32(data, begin), be32(data, begin + 4), bits, 'image/png', data, limits)
    } else if (kind === 'PLTE') {
      if (palette || pixels || !length || length > 768 || length % 3) throw invalid('Invalid PNG palette')
      palette = true
    } else if (kind === 'IDAT') pixels = true
    else if (kind === 'IEND') {
      if (length || !pixels || end + 4 !== data.length) throw invalid('Invalid PNG end')
      return info
    } else if (['acTL', 'fcTL', 'fdAT'].includes(kind)) throw unsupported('Animated images are not terrain tiles')
    else if (kind === 'eXIf') verifyOrientation(data, begin, end)
    else if (kind[0] === kind[0].toUpperCase()) throw unsupported('Unsupported critical PNG chunk')
    offset = end + 4
    yield offset // At most 16 KiB of CRC work or one bounded IFD per step.
  }
  throw invalid('PNG has no image end')
}

// Keep the hot byte walk out of the suspended generator. Stop before any
// marker prefix, including a stuffed byte or a fill run across a slice.
function entropyEnd(data, offset, end) {
  while (offset < end && data[offset] !== 0xff) ++offset
  return offset
}

function* jpeg(data, limits) {
  let offset = 2, info = null, entropy = false, scan = false, components = 0, work = 0
  while (offset < data.length) {
    let marker
    if (entropy) {
      const next = entropyEnd(data, offset, Math.min(data.length, offset + 16384 - work))
      work += next - offset
      offset = next
      if (work === 16384) { work = 0; yield offset; continue }
      if (offset === data.length) break
      ++offset
      if (++work === 16384) { work = 0; yield offset }
      while (offset < data.length && data[offset] === 0xff) {
        ++offset
        if (++work >= 16384) { work = 0; yield offset }
      }
      requireBytes(data, offset, 1); marker = data[offset++]
      if (++work >= 16384) { work = 0; yield offset }
      if (marker === 0 || marker >= 0xd0 && marker <= 0xd7) continue
      entropy = false
    } else {
      if (data[offset++] !== 0xff) throw invalid('Invalid JPEG marker boundary')
      while (offset < data.length && data[offset] === 0xff) {
        ++offset
        if (++work >= 16384) { work = 0; yield offset }
      }
      requireBytes(data, offset, 1); marker = data[offset++]
    }
    if (marker === 0xd9) {
      if (!info || !scan || offset !== data.length) throw invalid('Invalid JPEG end')
      return info
    }
    if (!marker || marker === 1 || marker >= 0xd0 && marker <= 0xd8) throw invalid('Unexpected standalone JPEG marker')
    requireBytes(data, offset, 2)
    const length = be16(data, offset), begin = offset + 2, end = offset + length
    if (length < 2) throw invalid('Invalid JPEG segment length')
    requireBytes(data, offset, length)
    if (marker === 0xc0 || marker === 0xc2) {
      if (info || length < 8) throw invalid('Invalid or repeated JPEG frame')
      const bits = data[begin]; components = data[begin + 5]
      if (bits !== 8 || ![1, 3].includes(components)) throw unsupported('Unsupported JPEG component format')
      if (length !== 8 + 3 * components) throw invalid('Invalid JPEG frame length')
      info = dimensions(be16(data, begin + 3), be16(data, begin + 1), bits, 'image/jpeg', data, limits)
    } else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) || marker === 0xde || marker === 0xdf)
      throw unsupported('Unsupported hierarchical or arithmetic JPEG')
    else if (marker === 0xdc) throw unsupported('Deferred or redefined JPEG height is unsupported')
    else if (marker === 0xda) {
      if (!info || length < 6 || !data[begin] || data[begin] > components || length !== 6 + 2 * data[begin])
        throw invalid('Invalid JPEG scan header')
      scan = true; entropy = true
    } else if (marker === 0xe1 && length >= 8 && text(data, begin, 6) === 'Exif\0\0')
      verifyOrientation(data, begin + 6, end)
    offset = end
    yield offset // Walk all scans: a later frame/DNL cannot change admitted size.
  }
  throw invalid('JPEG has no image end')
}

// Run this iterator through TaskRunner before invoking a native image decoder.
// It validates bounded static PNG / baseline-or-progressive JPEG tile shapes;
// native decoding must still validate pixels and match the resulting dimensions.
function* inspectEncodedImage(data, limits) {
  if (!ArrayBuffer.isView(data) || data.BYTES_PER_ELEMENT !== 1 || !limits ||
      !Number.isSafeInteger(limits.maximumBytes) || limits.maximumBytes < 1 ||
      !Number.isInteger(limits.maximumDimension) || limits.maximumDimension < 1 || limits.maximumDimension > 16384 ||
      !Number.isSafeInteger(limits.maximumPixels) || limits.maximumPixels < 1)
    throw invalid('Invalid bounded image input')
  if (!data.byteLength || data.byteLength > limits.maximumBytes) throw invalid('Encoded image exceeds its admitted bytes')
  for (const field of ['expectedWidth', 'expectedHeight'])
    if (limits[field] !== undefined && (!Number.isInteger(limits[field]) || limits[field] < 1)) throw invalid('Invalid expected image shape')
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  let info
  if (bytes.length >= 8 && be32(bytes, 0) === 0x89504e47 && be32(bytes, 4) === 0x0d0a1a0a) info = yield* png(bytes, limits)
  else if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) info = yield* jpeg(bytes, limits)
  else throw unsupported('Only static PNG and baseline/progressive JPEG tiles are supported')
  inspected.set(info, {buffer: bytes.buffer, offset: bytes.byteOffset, bytes: bytes.byteLength})
  return info
}

function requireInspectedImage(info, data) {
  const receipt = info && inspected.get(info)
  if (!receipt || data && (!ArrayBuffer.isView(data) || data.BYTES_PER_ELEMENT !== 1 ||
      data.buffer !== receipt.buffer || data.byteOffset !== receipt.offset || data.byteLength !== receipt.bytes))
    throw invalid('Image decode requires the inspected immutable input')
  return info
}

module.exports = {inspectEncodedImage, requireInspectedImage}
