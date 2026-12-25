'use strict'

const assert = require('assert'), fs = require('fs'), path = require('path')
const {inspectEncodedImage} = require('../../sdk/js/imagery/encoded_image')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')
const limits = {maximumBytes: 2 * 1024 * 1024, maximumDimension: 2048, maximumPixels: 2048 * 2048}

function inspect(data, overrides = {}) {
  const iterator = inspectEncodedImage(data, {...limits, ...overrides}), offsets = []
  for (let count = 0; count < 10000; ++count) {
    const result = iterator.next()
    if (result.done) return {info: result.value, offsets}
    offsets.push(result.value)
  }
  throw Error('Unbounded metadata scan')
}
function rejects(data, code, overrides) {
  assert.throws(() => inspect(data, overrides), error => error.code === code && error.retryable === false)
}
function pngChunk(kind, payload) {
  const header = Buffer.alloc(8); header.writeUInt32BE(payload.length); header.write(kind, 4)
  // Independent bit-at-a-time PNG CRC oracle. Synthetic IDAT still exercises
  // inspection only; it intentionally does not contain compressed pixels.
  const bytes = Buffer.concat([header.subarray(4), payload]), checksum = Buffer.alloc(4)
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; ++bit) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  }
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0)
  return Buffer.concat([header, payload, checksum])
}
function png(width = 16, height = 8, extra = []) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header),
    ...extra, pngChunk('IDAT', Buffer.from([1])), pngChunk('IEND', Buffer.alloc(0))])
}
function segment(marker, payload) {
  const header = Buffer.alloc(4); header[0] = 0xff; header[1] = marker; header.writeUInt16BE(payload.length + 2, 2)
  return Buffer.concat([header, payload])
}
function jpegFrame(width = 16, height = 8, progressive = false) {
  const header = Buffer.from([8, 0, 0, 0, 0, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0])
  header.writeUInt16BE(height, 1); header.writeUInt16BE(width, 3)
  return segment(progressive ? 0xc2 : 0xc0, header)
}
const scan = segment(0xda, Buffer.from([3, 1, 0, 2, 0, 3, 0, 0, 63, 0]))
function jpeg({width = 16, height = 8, progressive = false, before = [], after = [], entropy = Buffer.from([1, 2, 3])} = {}) {
  return Buffer.concat([Buffer.from([0xff, 0xd8]), ...before, jpegFrame(width, height, progressive), scan, entropy, ...after, Buffer.from([0xff, 0xd9])])
}
function tiff(orientation, little = true) {
  const bytes = Buffer.alloc(26), u16 = (value, offset) => little ? bytes.writeUInt16LE(value, offset) : bytes.writeUInt16BE(value, offset)
  const u32 = (value, offset) => little ? bytes.writeUInt32LE(value, offset) : bytes.writeUInt32BE(value, offset)
  bytes.write(little ? 'II' : 'MM'); u16(42, 2); u32(8, 4); u16(1, 8)
  u16(0x112, 10); u16(3, 12); u32(1, 14); u16(orientation, 18)
  return bytes
}

async function main() {
  const root = path.resolve(__dirname, '../..')
  const actualPng = fs.readFileSync(path.join(root, 'testdata/datasets/ps_1k/source/ps_texture_1k.png'))
  const actualJpeg = fs.readFileSync(path.join(root, 'testdata/datasets/ps_1k/reference/texture/00/0000/0000/0000/0000.jpg'))
  const p = inspect(actualPng), j = inspect(actualJpeg)
  assert.deepStrictEqual([p.info.width, p.info.height, p.info.componentBits, p.info.mimeType], [1024, 1024, 8, 'image/png'])
  assert.deepStrictEqual([j.info.width, j.info.height, j.info.componentBits, j.info.mimeType], [256, 256, 8, 'image/jpeg'])
  assert.strictEqual(p.info.rgba8Bytes, 4194304); assert.strictEqual(j.info.rgba8Bytes, 262144)
  assert.strictEqual(p.info.encodedBytes, actualPng.length)
  rejects(actualPng, 'image_dimensions', {expectedWidth: 256, expectedHeight: 256})
  rejects(actualJpeg, 'image_dimensions', {maximumPixels: 256 * 256 - 1})
  rejects(actualJpeg, 'invalid_image', {maximumBytes: actualJpeg.length - 1})
  assert.strictEqual(inspect(actualJpeg, {expectedWidth: 256, expectedHeight: 256}).info.width, 256)
  rejects(new Uint16Array(4), 'invalid_image'); rejects(Buffer.from('GIF89a'), 'unsupported_image')
  rejects(png(), 'invalid_image', {maximumDimension: 0})
  rejects(png(), 'invalid_image', {expectedWidth: NaN})

  for (const [width, height] of [[0, 8], [16, 0], [9999, 1], [1, 9999]]) rejects(png(width, height), 'image_dimensions')
  rejects(png(32, 32), 'image_dimensions', {maximumPixels: 1023})
  assert.strictEqual(inspect(png()).info.height, 8)
  for (const kind of ['acTL', 'fcTL', 'fdAT']) rejects(png(16, 8, [pngChunk(kind, Buffer.alloc(8))]), 'unsupported_image')
  rejects(png(16, 8, [pngChunk('IHDR', Buffer.alloc(13))]), 'invalid_image')
  rejects(png(16, 8, [pngChunk('TEST', Buffer.alloc(1))]), 'unsupported_image')
  rejects(png().subarray(0, -1), 'invalid_image')
  rejects(Buffer.concat([png(), Buffer.from([0])]), 'invalid_image')
  const hugeChunk = png(); hugeChunk.writeUInt32BE(0xffffffff, 33); rejects(hugeChunk, 'invalid_image')
  const invalidBits = png(); invalidBits[24] = 3; rejects(invalidBits, 'invalid_image')
  const corruptPayload = png(); corruptPayload[41] ^= 1; rejects(corruptPayload, 'invalid_image')
  for (const n of [16383, 16384, 16385, 32768]) {
    const payload = Buffer.alloc(n - 4, 0xe7)
    const bytes = png(16, 8, [pngChunk('iTXt', payload)])
    assert.equal(inspect(bytes).info.width, 16)
    bytes[41 + payload.length - 1] ^= 1
    rejects(bytes, 'invalid_image')
  }

  assert.strictEqual(inspect(jpeg()).info.width, 16)
  assert.strictEqual(inspect(jpeg({progressive: true})).info.height, 8)
  rejects(jpeg({width: 4096}), 'image_dimensions')
  rejects(jpeg({height: 0}), 'image_dimensions')
  rejects(jpeg({after: [jpegFrame(1000, 1000)]}), 'invalid_image')
  rejects(jpeg({after: [segment(0xdc, Buffer.from([0x10, 0]))]}), 'unsupported_image')
  rejects(jpeg({before: [segment(0xde, Buffer.alloc(8))]}), 'unsupported_image')
  rejects(jpeg().subarray(0, -1), 'invalid_image')
  rejects(Buffer.concat([jpeg(), Buffer.from([0])]), 'invalid_image')
  const wrongLength = jpeg(); wrongLength.writeUInt16BE(1, 4); rejects(wrongLength, 'invalid_image')
  // Repeated scans are valid for progressive data; entropy stuffing and restart
  // markers are not parsed as segment lengths or false frame headers.
  const repeated = jpeg({progressive: true, entropy: Buffer.from([0xff, 0, 0xc0, 0xff, 0xd0]),
    after: [scan, Buffer.from([4, 0xff, 0, 5])]})
  assert.strictEqual(inspect(repeated).info.width, 16)
  for (const n of [16382, 16383, 16384, 16385]) {
    const entropy = Buffer.concat([Buffer.alloc(n, 0x32), Buffer.from([0xff, 0, 0xff, 0xff, 0xd3])])
    const valid = jpeg({progressive: true, entropy, after: [scan, Buffer.alloc(16384)]})
    assert.strictEqual(inspect(valid).info.height, 8)
    rejects(valid.subarray(0, -1), 'invalid_image')
    rejects(jpeg({entropy: Buffer.alloc(n), after: [jpegFrame(16, 8)]}), 'invalid_image')
    rejects(jpeg({entropy, after: [segment(0xdc, Buffer.from([0x10, 0]))]}), 'unsupported_image')
  }

  for (const little of [false, true]) {
    const plain = tiff(1, little), rotated = tiff(6, little)
    assert.strictEqual(inspect(jpeg({before: [segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), plain]))]})).info.width, 16)
    assert.strictEqual(inspect(png(16, 8, [pngChunk('eXIf', plain)])).info.width, 16)
    rejects(jpeg({before: [segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), rotated]))]}), 'unsupported_image')
    rejects(png(16, 8, [pngChunk('eXIf', rotated)]), 'unsupported_image')
  }
  const beyond = tiff(1); beyond.writeUInt32LE(0xffffffff, 4)
  rejects(png(16, 8, [pngChunk('eXIf', beyond)]), 'invalid_image')

  const escaped = Buffer.alloc(256 * 1024)
  for (let i = 0; i < escaped.length; i += 2) escaped[i] = 0xff
  const longJpeg = jpeg({entropy: escaped}), long = inspect(longJpeg)
  assert(long.offsets.length > 10)
  let last = 0
  for (const offset of long.offsets) { assert(offset - last <= 16384 + 32, 'An entropy step scanned unbounded input'); last = offset }
  const longPng = inspect(png(16, 8, [pngChunk('iTXt', Buffer.alloc(256 * 1024))]))
  assert(longPng.offsets.length > 10)
  last = 0
  for (const offset of longPng.offsets) { assert(offset - last <= 16384 + 32, 'A PNG checksum step scanned unbounded input'); last = offset }

  // Real TaskRunner cancellation stops a long metadata walk before decode, with
  // no native image, asynchronous polling or leaked scheduled callback.
  const timers = new Map(); let serial = 0
  const runner = new TaskRunner({nowMs: () => 0,
    setTimer(callback) { const id = ++serial; timers.set(id, callback); return id }, clearTimer(id) { timers.delete(id) },
    scheduleFrame() { throw Error('Header scan unexpectedly scheduled rendering') }, cancelFrame() {}}, {maximumSteps: 2})
  const task = runner.runBackground(inspectEncodedImage(longJpeg, limits))
  const cancelled = assert.rejects(task.promise, error => error.name === 'AbortError')
  const first = timers.entries().next().value; timers.delete(first[0]); first[1]()
  assert.strictEqual(runner.stats().steps, 2); assert.strictEqual(runner.stats().pendingTasks, 1)
  task.cancel()
  while (timers.size) { const [id, callback] = timers.entries().next().value; timers.delete(id); callback() }
  await cancelled; await runner.destroy()
  assert.strictEqual(timers.size, 0); assert.strictEqual(runner.stats().pendingTasks, 0)
  console.log('Encoded image metadata: real PNG/JPEG, predecode dimension bounds, all-scan JPEG guards, static orientation, bounded cooperative scan and cancellation passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
