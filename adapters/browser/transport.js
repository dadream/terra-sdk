'use strict'

const {abortError, requestOptions, contentLength, headerObject, normalizeResponse} = require('../../sdk/js/transport/hal_response')
const {responseSizeError} = require('../../sdk/js/transport/response_limits')

function createBrowserTransport(platform) {
  for (const name of ['fetch', 'AbortController', 'setTimeout', 'clearTimeout'])
    if (!platform || typeof platform[name] !== 'function') throw Error('Browser transport needs ' + name)
  return {
    fetch(url, options) {
      const {maxBytes, timeoutMs, headers} = requestOptions(options)
      const controller = new platform.AbortController()
      let reason = null, settled = false
      function abort(error) {
        if (settled || reason) return false
        reason = error; controller.abort(); return true
      }
      const timer = platform.setTimeout(() => abort(Object.assign(new Error('Request timed out'), {name: 'TimeoutError'})), timeoutMs)
      const promise = Promise.resolve().then(() => {
        if (reason) throw reason
        return platform.fetch(url, {method: 'GET', headers, signal: controller.signal, cache: 'no-store'})
      }).then(async response => {
        let reader = null, complete = false
        try {
          const headers = headerObject(response.headers), declared = contentLength(headers)
          if (reason) throw reason
          if (declared !== null && declared > maxBytes) throw responseSizeError()
          let bytes = new Uint8Array(0)
          if (response.body) {
            if (typeof response.body.getReader !== 'function') throw Error('Response requires a readable body')
            reader = response.body.getReader()
            const buffer = new Uint8Array(maxBytes)
            let count = 0
            for (;;) {
              if (reason) throw reason
              const next = await reader.read()
              if (reason) throw reason
              if (next.done) { complete = true; break }
              if (!ArrayBuffer.isView(next.value) || next.value.BYTES_PER_ELEMENT !== 1) throw Error('Nonbinary response chunk')
              if (next.value.byteLength > maxBytes - count) throw responseSizeError()
              buffer.set(next.value, count); count += next.value.byteLength
            }
            bytes = buffer.slice(0, count)
          }
          return normalizeResponse(response.status, bytes, headers, maxBytes)
        } finally {
          // One cleanup boundary also covers header/reader/collector failures
          // before the first read; no failed preparation can strand a body.
          if (reader) {
            try { if (!complete) await reader.cancel().catch(() => {}) }
            finally { reader.releaseLock() }
          } else if (response.body && !complete) await response.body.cancel().catch(() => {})
        }
      }).catch(error => { throw reason || error }).finally(() => {
        settled = true; platform.clearTimeout(timer)
      })
      // Abort requests cancellation; only this physical promise settles the
      // owner's network slot. The HAL never races it against a logical timeout.
      return {promise, supportsPhysicalAbort: true, abort: () => abort(abortError())}
    }
  }
}
module.exports = {createBrowserTransport}
