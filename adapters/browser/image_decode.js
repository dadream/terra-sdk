'use strict'

const {requireInspectedImage} = require('../../sdk/js/imagery/encoded_image')
const {quoteImage, maximumImageQuote, checkDecodedShape} = require('../../sdk/js/imagery/image_decode_budget')

const bitmapOptions = Object.freeze({imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'none'})
const BROWSER_DECODE_CONCURRENCY = Object.freeze({desktop: 6, mobile: 3, mini: 2})

function browserDecodeConcurrency(profile) {
  return Object.prototype.hasOwnProperty.call(BROWSER_DECODE_CONCURRENCY, profile)
    ? BROWSER_DECODE_CONCURRENCY[profile] : BROWSER_DECODE_CONCURRENCY.mini
}

function createBrowserImageDecoder(platform, {maximumConcurrent = BROWSER_DECODE_CONCURRENCY.desktop} = {}) {
  if (!platform || typeof platform.Blob !== 'function' || typeof platform.createImageBitmap !== 'function' ||
      !Number.isInteger(maximumConcurrent) || maximumConcurrent < 1 || maximumConcurrent > 32)
    throw Error('Invalid browser image decoder')
  const jobs = new Map()
  let active = 0, retiring = 0, destroyed = false
  return {
    baseBytes: 0,
    quote: info => quoteImage(info), maximumQuote: limits => maximumImageQuote(limits),
    canDecode: () => !destroyed && active < maximumConcurrent,
    decode(data, info) {
      requireInspectedImage(info, data)
      if (destroyed || active >= maximumConcurrent) throw Error('Browser decoder has no available slot')
      const {width, height, mimeType} = info
      const job = {}, state = {native: null, disposal: null}; jobs.set(job, state); ++active
      // Charge Blob creation and native setup to this same synchronous
      // step. A synchronous platform error still needs a disposal receipt.
      let result
      try {
        result = platform.createImageBitmap(new platform.Blob([data], {type: mimeType}), bitmapOptions)
      } catch (error) { result = Promise.reject(error) }
      job.promise = Promise.resolve(result).then(image => {
        if (!image || typeof image.close !== 'function') throw Error('Decoder returned an image without disposal')
        state.native = image
        checkDecodedShape(image, width, height)
        return Object.freeze({native: image, width, height})
      }).finally(() => { --active })
      return Object.freeze(job)
    },
    dispose(job) {
      const state = jobs.get(job)
      if (!state) return Promise.resolve()
      if (state.disposal) return state.disposal
      ++retiring
      // Even rejected decoding may have produced a mismatched native bitmap.
      // The owner retains the job and credit until this separate receipt.
      state.disposal = job.promise.catch(() => {}).then(() => {
        if (state.native) { state.native.close(); state.native = null }
        jobs.delete(job)
      }).finally(() => { --retiring; state.disposal = null })
      return state.disposal
    },
    destroy() {
      if (active || retiring || jobs.size) throw Error('Browser decoder still owns image jobs')
      destroyed = true
    },
    stats: () => ({activeDecodes: active, activeDisposals: retiring, ownedJobs: jobs.size, destroyed, maximumConcurrent})
  }
}

module.exports = {createBrowserImageDecoder, browserDecodeConcurrency, BROWSER_DECODE_CONCURRENCY}
