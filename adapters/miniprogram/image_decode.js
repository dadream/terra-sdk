'use strict'

const {requireInspectedImage} = require('../../sdk/js/imagery/encoded_image')
const {quoteImage, maximumImageQuote, checkDecodedShape} = require('../../sdk/js/imagery/image_decode_budget')

// A known 1x1 PNG replaces a released image. Completion is observable through
// onload, unlike assigning an empty src and assuming an active decoder stopped.
const EMPTY_IMAGE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII='

function createMiniProgramImageDecoder(canvas, platform, {maximumConcurrent = 2} = {}) {
  if (!canvas || typeof canvas.createImage !== 'function' || !platform || typeof platform.arrayBufferToBase64 !== 'function' ||
      !Number.isInteger(maximumConcurrent) || maximumConcurrent < 1 || maximumConcurrent > 32)
    throw Error('Invalid Mini Program image decoder')
  const slots = Array.from({length: maximumConcurrent}, () => ({image: null, busy: false}))
  const jobs = new Map()
  let active = 0, retiring = 0, destroyed = false
  function load(image, source, assigned) {
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = error => {
        if (settled) return
        settled = true; image.onload = null; image.onerror = null
        if (error) reject(error); else resolve()
      }
      image.onload = () => finish()
      image.onerror = error => finish(Object.assign(Error(error && (error.errMsg || error.message) || 'Native image decode failed'), {code: 'image_decode_failed'}))
      // Keep the slot owned even when assigning src throws. Disposal must
      // replace any previous content before this pooled object is reused.
      try { assigned(); image.src = source } catch (error) { finish(error) }
    })
  }
  return {
    // Idle pool content stays charged for this HAL's lifetime. This does not
    // claim visibility into the engine's global image cache or GC pages.
    baseBytes: maximumConcurrent * (EMPTY_IMAGE.length * 2 + 8),
    quote: info => quoteImage(info, true), maximumQuote: limits => maximumImageQuote(limits, true),
    canDecode: () => !destroyed && slots.some(slot => !slot.busy),
    decode(data, info) {
      requireInspectedImage(info, data)
      const slot = !destroyed && slots.find(value => !value.busy)
      if (!slot) throw Error('Mini Program decoder has no available slot')
      const {width, height, mimeType} = info
      const job = {}, state = {slot, assigned: false, disposal: null}; jobs.set(job, state); slot.busy = true; ++active
      let input = data
      // Base64 conversion/src setup is atomic native work. Keep dispatch in
      // the caller's measured task instead of hiding it in a microtask.
      job.promise = new Promise(resolve => {
        if (!slot.image) slot.image = canvas.createImage()
        const buffer = input.byteOffset === 0 && input.byteLength === input.buffer.byteLength ? input.buffer :
          new Uint8Array(input.buffer, input.byteOffset, input.byteLength).slice().buffer
        const source = 'data:' + mimeType + ';base64,' + platform.arrayBufferToBase64(buffer)
        input = null
        resolve(load(slot.image, source, () => { state.assigned = true }))
      }).then(() => {
        checkDecodedShape(slot.image, width, height)
        return Object.freeze({native: slot.image, width, height})
      }).finally(() => { input = null; --active })
      return Object.freeze(job)
    },
    dispose(job) {
      const state = jobs.get(job)
      if (!state) return Promise.resolve()
      if (state.disposal) return state.disposal
      ++retiring
      state.disposal = job.promise.catch(() => {}).then(async () => {
        // No physical cancellation is advertised for Canvas Image. Wait for
        // its callback first, including failed and dimension-mismatched loads.
        if (state.assigned) {
          await load(state.slot.image, EMPTY_IMAGE, () => {})
          checkDecodedShape(state.slot.image, 1, 1)
        }
        state.slot.busy = false; jobs.delete(job)
      }).finally(() => { --retiring; state.disposal = null })
      return state.disposal
    },
    destroy() {
      if (active || retiring || jobs.size) throw Error('Mini Program decoder still owns image jobs')
      destroyed = true
      for (const slot of slots) slot.image = null
    },
    stats: () => ({activeDecodes: active, activeDisposals: retiring, ownedJobs: jobs.size,
      poolImages: slots.filter(slot => slot.image).length, nativeMemoryReleaseObservable: false, destroyed})
  }
}

module.exports = {createMiniProgramImageDecoder}
