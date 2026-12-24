(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory()
  else root.TerraWorkstationImagery = factory().enableImageryStream
})(typeof self === 'undefined' ? this : self, function () {
  'use strict'

  // Only a proxy advertising this response format can opt in. Requests and
  // replies carry numeric tile coordinates and ordinals, never other URLs.
  const media = 'application/vnd.terra.tiles-v1'
  const route = '/terra/v1/imagery/tianditu/img-c/'

  function enableImageryStream(transport, platform, origin, options) {
    const service = (options.serviceOrigin || origin || '').replace(/\/$/, '')
    // Public HTTP demo hosts rewrite the SDK loopback alias before fetch.
    // The browser also enforces same-origin on the actual POST.
    if (!origin || !(service === origin || options.fetchTextures && service === 'http://127.0.0.1') ||
        options.maximumTextureRequests !== undefined || options.cacheMode && options.cacheMode !== 'default') return
    const root = service + route
    const get = transport.fetch
    transport.fetch = (url, init) => {
      const task = get(url, init)
      if (url.startsWith(root + '0/')) task.promise.then(response => {
        if (!transport.fetchBatch && response.status === 200 && response.headers?.['x-terra-imagery-stream'] === '1') {
          transport.canBatch = url => !!coordinates(url, root)
          transport.fetchBatch = imageryStream(platform, root)
        }
      }, () => {})
      return task
    }
  }

  function coordinates(url, root) {
    const m = url.startsWith(root) && /^(\d+)\/(\d+)\/(\d+)\.jpg$/.exec(url.slice(root.length))
    return m && +m[1] <= 17 && +m[2] < 2 ** (+m[1] + 1) && +m[3] < 2 ** +m[1] && m
  }

  function imageryStream(platform, root) {
    return (urls, maxBytes, emit) => {
      if (!urls.length || urls.length > 512) throw Error('Invalid tile count')
      const body = new DataView(new ArrayBuffer(urls.length * 12))
      for (let i = 0; i < urls.length; ++i) {
        const m = coordinates(urls[i], root)
        if (!m) throw Error('Invalid tile coordinates')
        for (let j = 0; j < 3; ++j) body.setUint32(i * 12 + 4 * j, +m[j + 1], true)
      }
      const controller = new platform.AbortController()
      const abort = () => controller.abort()
      const timer = platform.setTimeout(abort, 20000)
      const read = async () => {
        const response = await platform.fetch(root + 'batch', {
          method: 'POST', body, headers: {'Content-Type': media},
          signal: controller.signal, mode: 'same-origin', redirect: 'error', cache: 'no-store'
        })
        const invalid = () => { throw Error('Invalid tile stream') }
        if (response.status !== 200 || response.headers.get('content-type') !== media) {
          await response.body?.cancel()
          throw Error('Imagery batch HTTP ' + response.status)
        }
        const origin = Number(response.headers.get('x-terra-batch-start-ms'))
        const reader = response.body.getReader()
        let chunk, pos = 0, complete = false
        const take = async n => {
          const out = new Uint8Array(n)
          let at = 0
          while (at < n) {
            if (!chunk || pos === chunk.length) {
              const part = await reader.read()
              if (part.done || !part.value.length || part.value.length > 1048576) invalid()
              chunk = part.value
              pos = 0
            }
            const count = Math.min(n - at, chunk.length - pos)
            out.set(chunk.subarray(pos, pos + count), at)
            pos += count
            at += count
          }
          return out
        }
        try {
          const seen = new Set()
          while (seen.size < urls.length) {
            const header = new DataView((await take(16)).buffer)
            const i = header.getUint16(0, true), status = header.getUint16(2, true), size = header.getUint32(4, true)
            if (seen.has(i) || i >= urls.length || size > maxBytes ||
                (status === 200 ? !size : status < 400 || status > 599 || size !== 0)) invalid()
            seen.add(i)
            const bytes = await take(size)
            if (controller.signal.aborted) invalid()
            emit(i, status, bytes, header.getUint32(8, true) / 1000, header.getUint32(12, true) / 1000, origin)
          }
          if (pos !== chunk.length || !(await reader.read()).done) invalid()
          complete = true
          return {status: 204, data: new Uint8Array(0)}
        } finally {
          if (!complete) await reader.cancel().catch(() => {})
          reader.releaseLock()
        }
      }
      return {promise: read().finally(() => platform.clearTimeout(timer)), abort, supportsPhysicalAbort: true}
    }
  }

  return {route, imageryStream, enableImageryStream}
})
