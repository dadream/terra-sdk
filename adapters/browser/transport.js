'use strict'

const {abortError, requestOptions, contentLength, headerObject, responseStatus} = require('../../sdk/js/transport/hal_response')
const {responseSizeError} = require('../../sdk/js/transport/response_limits')
const {appendBodyChunk, getResponseHeaders} = require('./response_body')

// Requests own separate abort signals and physical completions. Their absolute
// deadlines can share one native alarm without holding a completed request.
function createDeadlineQueue(platform) {
  const clock = platform.performance
  if (!clock || typeof clock.now !== 'function') return null
  const pending = new Set()
  let lastTime = -Infinity, alarm = null

  function time() {
    const sample = clock.now()
    if (!Number.isFinite(sample) || sample < lastTime) return null
    return lastTime = sample
  }

  function arm(at, now) {
    if (alarm && alarm.at <= at) return
    const delay = Math.min(2147483647, Math.ceil(at - now))
    const next = {at, handle: platform.setTimeout(() => fire(next), delay)}
    if (alarm) platform.clearTimeout(alarm.handle)
    alarm = next
  }

  function fire(owned) {
    if (alarm !== owned) return
    alarm = null
    // When the clock is temporarily invalid, the elapsed native alarm still
    // gives a lower bound for its own deadline.
    const now = time() ?? (lastTime = Math.max(lastTime, owned.at))
    const expired = []
    let earliest = Infinity
    for (const row of pending) {
      if (row.at <= now) {
        pending.delete(row)
        expired.push(row)
      } else earliest = Math.min(earliest, row.at)
    }
    if (earliest !== Infinity) arm(earliest, now)
    expired.sort((a, b) => a.at - b.at)
    for (const row of expired) row.expire()
  }

  return {
    schedule(expire, delay) {
      const now = time()
      if (now === null) return null
      const row = {at: now + delay, expire}
      arm(row.at, now)
      pending.add(row)
      return row
    },
    remove(row) {
      pending.delete(row)
      if (alarm && !pending.size) {
        platform.clearTimeout(alarm.handle)
        alarm = null
      }
    }
  }
}

const VALID_CACHE_MODES = ['default', 'no-store', 'reload', 'no-cache', 'force-cache', 'only-if-cached']
function resolveCacheMode(value, fallback = 'default') {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || !VALID_CACHE_MODES.includes(value)) throw Error('Invalid fetch cache mode')
  return value
}

function checkPlatform(platform) {
  for (const name of ['fetch', 'AbortController', 'setTimeout', 'clearTimeout'])
    if (!platform || typeof platform[name] !== 'function') throw Error('Browser transport needs ' + name)
}

function createBrowserTransport(platform, {shareDeadlines = false, cache, cacheMode} = {}) {
  checkPlatform(platform)
  const defaultCache = resolveCacheMode(cache !== undefined ? cache : cacheMode)
  const deadlines = shareDeadlines ? createDeadlineQueue(platform) : null
  return streamTransport(platform, deadlines, options => resolveCacheMode(
    options && (options.cache !== undefined ? options.cache : options.cacheMode), defaultCache))
}

// The numeric worker downloads one Wasm file using the browser's default cache.
function createBinaryTransport(platform) {
  checkPlatform(platform)
  return streamTransport(platform)
}

// Keep the existing response bound for small modules and unbundled hosts.
// The release build supplies the local file length, never an HTTP header.
const maximumWasmBytes = typeof TERRA_WEB_WASM_BYTES === 'number' && TERRA_WEB_WASM_BYTES > 180 * 1024
  ? TERRA_WEB_WASM_BYTES : 180 * 1024
async function loadTerrainWasm(transport, url) {
  const result = await transport.fetch(url, {maxBytes: maximumWasmBytes}).promise
  if (result.status !== 200) throw Error('Terrain Wasm returned HTTP ' + result.status)
  return result.data
}

function streamTransport(platform, deadlines, cacheFor) {
  return {
    fetch(url, options) {
      const {maxBytes, timeoutMs, headers} = requestOptions(options)
      const requestCache = cacheFor ? cacheFor(options) : 'default'
      const method = options.method || 'GET'
      const controller = new platform.AbortController()
      let reason = null, settled = false
      function abort(error) {
        if (settled || reason) return false
        reason = error; controller.abort(); return true
      }
      const expire = () => abort(Object.assign(new Error('Request timed out'), {name: 'TimeoutError'}))
      const deadline = deadlines && deadlines.schedule(expire, timeoutMs)
      const timer = deadline ? null : platform.setTimeout(expire, timeoutMs)
      const send = () => {
        const init = {method, headers, signal: controller.signal, cache: requestCache}
        // Fetch rejects this cache mode even for local URLs unless the request is same-origin.
        if (requestCache === 'only-if-cached') init.mode = 'same-origin'
        return platform.fetch(url, init)
      }
      const promise = Promise.resolve().then(() => {
        if (reason) throw reason
        return method === 'GET' ? getResponseHeaders(send, controller.signal) : send()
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
            let count = 0
            for (;;) {
              if (reason) throw reason
              const next = await reader.read()
              if (reason) throw reason
              if (next.done) { complete = true; break }
              if (!ArrayBuffer.isView(next.value) || next.value.BYTES_PER_ELEMENT !== 1) throw Error('Nonbinary response chunk')
              bytes = appendBodyChunk(bytes, count, next.value, maxBytes, declared ?? 0)
              count += next.value.byteLength
            }
            if (count !== bytes.length) bytes = bytes.slice(0, count)
          }
          // The collector already owns an exact byte array and normalized headers.
          const status = responseStatus(response.status)
          if (bytes.byteLength > maxBytes) throw responseSizeError()
          return {status, headers, data: bytes, byteLength: bytes.byteLength}
        } finally {
          // One cleanup boundary also covers header/reader/collector failures
          // before the first read; no failed preparation can strand a body.
          if (reader) {
            try { if (!complete) await reader.cancel().catch(() => {}) }
            finally { reader.releaseLock() }
          } else if (response.body && !complete) await response.body.cancel().catch(() => {})
        }
      }).catch(error => { throw reason || error }).finally(() => {
        settled = true
        if (deadline) deadlines.remove(deadline)
        else platform.clearTimeout(timer)
      })
      // Abort requests cancellation; only this physical promise settles the
      // owner's network slot. The HAL never races it against a logical timeout.
      return {promise, supportsPhysicalAbort: true, abort: () => abort(abortError())}
    }
  }
}
module.exports = {createBrowserTransport, createBinaryTransport, loadTerrainWasm}
