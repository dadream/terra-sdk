'use strict'

const assert = require('assert'), fs = require('fs'), path = require('path'), zlib = require('zlib')
const {inspectEncodedImage, requireInspectedImage} = require('../../sdk/js/imagery/encoded_image')
const {createBrowserImageDecoder} = require('../../adapters/browser/image_decode')
const {createMiniProgramImageDecoder} = require('../../adapters/miniprogram/image_decode')
const {maximumImageQuote, quoteImage} = require('../../sdk/js/imagery/image_decode_budget')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return {promise, resolve, reject}
}
function observe(promise) {
  const state = {settled: false}
  promise.then(value => Object.assign(state, {settled: true, value}), error => Object.assign(state, {settled: true, error}))
  return state
}
async function flush() { for (let i = 0; i < 32; ++i) await Promise.resolve() }
const data = fs.readFileSync(path.resolve(__dirname, '../../testdata/datasets/ps_1k/reference/texture/00/0000/0000/0000/0000.jpg'))
const limits = {maximumBytes: data.length, maximumDimension: 256, maximumPixels: 65536, expectedWidth: 256, expectedHeight: 256}
const iterator = inspectEncodedImage(data, limits)
let result
do { result = iterator.next() } while (!result.done)
const info = result.value

async function browser() {
  const calls = [], platform = {
    Blob: class { constructor(parts, options) { this.parts = parts; this.options = options } },
    createImageBitmap(blob, options) {
      assert.strictEqual(this, platform); assert.strictEqual(blob.parts[0], data)
      assert.strictEqual(blob.options.type, 'image/jpeg'); assert.strictEqual(options.imageOrientation, 'from-image')
      const call = deferred(); calls.push(call); return call.promise
    }
  }
  const hal = createBrowserImageDecoder(platform, {maximumConcurrent: 1})
  assert.throws(() => hal.decode(data, {...info}), /inspected/)
  assert.throws(() => hal.decode(new Uint8Array(data), info), /inspected/)
  requireInspectedImage(info, new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
  const job = hal.decode(data, info); assert(!hal.canDecode())
  const outcome = observe(job.promise), disposal = hal.dispose(job), disposed = observe(disposal)
  assert.strictEqual(disposal, hal.dispose(job)); await flush()
  assert.strictEqual(calls.length, 1); assert(!disposed.settled); assert.throws(() => hal.destroy(), /owns/)
  let closes = 0
  calls[0].resolve({width: 256, height: 256, close() { ++closes }})
  await flush(); assert(outcome.value); assert(disposed.settled); assert.strictEqual(closes, 1)
  await hal.dispose(job); assert.strictEqual(closes, 1); assert(hal.canDecode())

  const bad = hal.decode(data, info), badState = observe(bad.promise); await flush()
  let failClose = true
  calls[1].resolve({width: 512, height: 256, close() { if (failClose) throw Error('close unavailable'); ++closes }})
  await flush(); assert.strictEqual(badState.error.code, 'image_dimensions')
  await assert.rejects(hal.dispose(bad), /close unavailable/)
  assert.strictEqual(hal.stats().ownedJobs, 1); assert.throws(() => hal.destroy(), /owns/)
  failClose = false; await hal.dispose(bad); assert.strictEqual(hal.stats().ownedJobs, 0)
  const failed = hal.decode(data, info), failedState = observe(failed.promise); await flush()
  calls[2].reject(Error('corrupt pixels')); await flush(); assert(failedState.error)
  await hal.dispose(failed); hal.destroy(); assert(!hal.canDecode())
  assert.throws(() => hal.decode(data, info), /slot/)

  const allocation = createBrowserImageDecoder({Blob: class { constructor() { throw Error('allocation failure') } },
    createImageBitmap() { throw Error('must not decode') }})
  const failedAllocation = allocation.decode(data, info)
  await assert.rejects(failedAllocation.promise, /allocation failure/)
  assert.strictEqual(allocation.stats().ownedJobs, 1)
  await allocation.dispose(failedAllocation); allocation.destroy()
}

function validateResetPng(uri) {
  const bytes = Buffer.from(uri.split(',')[1], 'base64')
  assert.strictEqual(bytes.readUInt32BE(16), 1); assert.strictEqual(bytes.readUInt32BE(20), 1)
  const chunks = []; let offset = 8
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset), kind = bytes.toString('ascii', offset + 4, offset + 8)
    if (kind === 'IDAT') chunks.push(bytes.subarray(offset + 8, offset + 8 + length))
    offset += length + 12
  }
  assert.deepStrictEqual([...zlib.inflateSync(Buffer.concat(chunks))], [0, 0, 0, 0, 0])
}
async function mini() {
  const loads = [], images = [], platform = {arrayBufferToBase64(buffer) {
    assert.strictEqual(this, platform); assert.strictEqual(buffer.byteLength, data.byteLength)
    assert(Buffer.from(buffer).equals(data)); return Buffer.from(buffer).toString('base64')
  }}
  let throwAssignment = false
  const canvas = {createImage() {
    assert.strictEqual(this, canvas)
    const image = {set src(value) {
      if (throwAssignment) { throwAssignment = false; throw Error('src rejected') }
      loads.push({image, value, success: image.onload, fail: image.onerror})
    }}
    images.push(image); return image
  }}
  function finish(index, width, height, failure) {
    const row = loads[index]; Object.assign(row.image, {width, height})
    if (failure) row.fail({errMsg: failure}); else row.success()
  }
  const hal = createMiniProgramImageDecoder(canvas, platform, {maximumConcurrent: 1})
  const job = hal.decode(data, info), outcome = observe(job.promise)
  const disposal = observe(hal.dispose(job)); await flush()
  assert.strictEqual(loads.length, 1); assert(!hal.canDecode()); assert(!disposal.settled)
  finish(0, 256, 256); await flush(); assert(outcome.value); assert(!disposal.settled)
  assert.strictEqual(loads.length, 2); validateResetPng(loads[1].value)
  assert.strictEqual(hal.stats().activeDecodes, 0); assert.strictEqual(hal.stats().activeDisposals, 1)
  assert.throws(() => hal.decode(data, info), /slot/)
  finish(1, 1, 1); await flush(); assert(disposal.settled); assert(hal.canDecode())
  assert.strictEqual(images[0].onload, null); assert.strictEqual(images[0].onerror, null)
  const renewed = hal.decode(data, info), next = observe(renewed.promise); await flush()
  await hal.dispose(job) // Old job identity must never retire a reused slot.
  assert.strictEqual(loads.length, 3); assert.strictEqual(images.length, 1)
  loads[0].success(); await flush(); assert(!next.settled) // Late duplicate callback.
  finish(2, 128, 256); await flush(); assert.strictEqual(next.error.code, 'image_dimensions')
  const resetFailure = observe(hal.dispose(renewed)); await flush()
  finish(3, 0, 0, 'reset failed'); await flush(); assert(resetFailure.error)
  assert(!hal.canDecode()); assert.strictEqual(hal.stats().ownedJobs, 1)
  assert.throws(() => hal.destroy(), /owns/)
  const retry = observe(hal.dispose(renewed)); await flush(); finish(4, 1, 1); await flush()
  assert(retry.settled && !retry.error)
  throwAssignment = true
  const rejected = hal.decode(data, info); await assert.rejects(rejected.promise, /src rejected/)
  const rejectedDisposal = observe(hal.dispose(rejected)); await flush()
  finish(5, 1, 1); await flush(); assert(rejectedDisposal.settled)
  hal.destroy(); assert.strictEqual(hal.stats().poolImages, 0); assert(!hal.canDecode())
  assert.strictEqual(hal.stats().nativeMemoryReleaseObservable, false)
}

async function measuredDispatch() {
  let now = 0, timer = null, job
  const runner = new TaskRunner({nowMs: () => now, setTimer(fn) { timer = fn; return 1 }, clearTimer() { timer = null },
    scheduleFrame() { throw Error('Unexpected frame') }, cancelFrame() {}}, {maximumSliceMs: 2.5, maximumSteps: 8})
  const decoder = createBrowserImageDecoder({Blob: class { constructor() { now += 7 } }, createImageBitmap() {
    now += 3; return Promise.resolve({width: 256, height: 256, close() {}})
  }})
  const task = runner.runBackground((function* () { job = decoder.decode(data, info); yield })())
  const first = timer; timer = null; first()
  assert.strictEqual(runner.stats().maximumAtomicMs, 10, 'Native synchronous dispatch escaped TaskRunner timing')
  assert.strictEqual(runner.stats().overruns, 1)
  while (timer) { const callback = timer; timer = null; callback() }
  await task.promise; await job.promise; await decoder.dispose(job); decoder.destroy(); await runner.destroy()
}

async function main() {
  assert(maximumImageQuote(limits).workBytes >= quoteImage(info).workBytes)
  assert(maximumImageQuote(limits, true).workBytes >= quoteImage(info, true).workBytes)
  assert(quoteImage(info, true).residentBytes > quoteImage(info).residentBytes)
  assert.strictEqual(quoteImage(info, true).residentBytes, quoteImage(info, true).workBytes)
  assert.throws(() => maximumImageQuote({...limits, maximumBytes: Number.MAX_SAFE_INTEGER}), /range/)
  await browser(); await mini(); await measuredDispatch()
  console.log('ImageDecodeHAL: inspected byte identity, physical completion, dimension rejection, retained disposal failures, pooled reset, stale job fencing and cleanup passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
