(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory()
  else root.TerraWorkstationImagery = factory().enableImageryStream
})(typeof self === 'undefined' ? this : self, function () {
  'use strict'

  // Only a proxy advertising this response format can opt in. Requests and
  // replies carry numeric tile coordinates and ordinals, never other URLs.
  const media = 'application/vnd.terra.tiles-v1'
  const providerMedia = 'application/vnd.terra.tiles-v2'
  const route = '/terra/v1/imagery/tianditu/img-c/'
  const mercator = '/terra/v1/imagery/tianditu/img-w/'
  const blue = '/terra/v1/imagery/blue-marble/'

  function enableImageryStream(transport, platform, origin, options) {
    const service = (options.serviceOrigin || origin || '').replace(/\/$/, '')
    // Public HTTP demo hosts rewrite the SDK loopback alias before fetch.
    // The browser also enforces same-origin on the actual POST.
    if (!origin || !(service === origin || options.fetchTextures && service === 'http://127.0.0.1') ||
        options.maximumTextureRequests !== undefined || options.cacheMode && options.cacheMode !== 'default') return
    const paths = [route, blue, mercator]
    for (const prefix of ['/__local/imagery/', '/terra/v1/imagery/aerial/'])
      for (const id of ['bing-aerial','esri-world-imagery']) paths.push(prefix + id + '/')
    const roots = paths.flatMap(path => [service + path,path])
    const streams = new Map()
    const eligible = url => {
      for (const root of streams.keys()) if (coordinates(url,root)) return root
    }
    const get = transport.fetch
    transport.fetch = (url, init) => {
      const task = get(url, init)
      const root = roots.find(p => url.startsWith(p))
      if (!root || streams.has(root)) return task
      const tile = coordinates(url,root), aerial = isProvider(root)
      if (tile && tile[0] <= (aerial ? 1 : 0)) task.promise.then(response => {
        if (response.status !== 200 || response.headers?.['x-terra-imagery-stream'] !== (aerial ? '2' : '1')) return
        streams.set(root, imageryStream(platform,root))
        if (aerial) transport.providerBatches = true
        if (transport.fetchBatch) return
        transport.canBatch = url => !!eligible(url)
        transport.fetchBatch = (urls, ...args) => {
          const stream = streams.get(eligible(urls[0]))
          if (!stream) throw Error('Unsupported batch source')
          return stream(urls,...args)
        }
      }, () => {})
      return task
    }
  }

  function isProvider(root) {
    return !root.endsWith(route) && !root.endsWith(blue)
  }

  function coordinates(url, root) {
    if (!url || !url.startsWith(root)) return
    const rest = url.slice(root.length), aerial = isProvider(root)
    if (aerial && root.endsWith('bing-aerial/') && /^[0-3]{1,28}$/.test(rest)) {
      let x = 0, y = 0
      for (const c of rest) { x = 2 * x + (c & 1); y = 2 * y + (c >> 1) }
      return [rest.length,x,y]
    }
    const wmts = root.endsWith(mercator)
    const jpeg = !aerial || wmts
    if (jpeg && !rest.endsWith('.jpg')) return
    const path = jpeg ? rest.slice(0,-4) : rest
    if (!/^(0|[1-9]\d?)\/(0|[1-9]\d{0,8})\/(0|[1-9]\d{0,8})$/.test(path)) return
    const [z,x,y] = path.split('/').map(Number)
    if (wmts && (z < 1 || z > 18)) return
    if (z <= (aerial ? 28 : root.endsWith(blue) ? 7 : 17) &&
        x < 2 ** (z + (aerial ? 0 : 1)) && y < 2 ** z) return [z,x,y]
  }

  function imageryStream(platform, root) {
    const aerial = isProvider(root), type = aerial ? providerMedia : media
    return (urls, maxBytes, emit) => {
      if (!urls.length || urls.length > 512) throw Error('Invalid tile count')
      const body = new DataView(new ArrayBuffer(urls.length * 12))
      for (let i = 0; i < urls.length; ++i) {
        const m = coordinates(urls[i], root)
        if (!m) throw Error('Invalid tile coordinates')
        for (let j = 0; j < 3; ++j) body.setUint32(i * 12 + 4 * j, m[j], true)
      }
      const controller = new platform.AbortController()
      const abort = () => controller.abort()
      const timer = platform.setTimeout(abort, 20000)
      const read = async () => {
        const response = await platform.fetch(root + 'batch', {
          method: 'POST', body, headers: {'Content-Type': type},
          signal: controller.signal, mode: 'same-origin', redirect: 'error', cache: 'no-store'
        })
        const invalid = () => { throw Error('Invalid tile stream') }
        if (response.status !== 200 || response.headers.get('content-type') !== type) {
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
            const header = new DataView((await take(aerial ? 20 : 16)).buffer)
            const i = header.getUint16(0, true), status = header.getUint16(2, true), size = header.getUint32(4, true)
            if (seen.has(i) || i >= urls.length || size > maxBytes ||
                (status === 200 ? !size : status < 400 || status > 599 || size !== 0)) invalid()
            seen.add(i)
            const bytes = await take(size)
            if (controller.signal.aborted) invalid()
            const retry = aerial ? header.getUint32(16,true) : 0xffffffff
            emit(i, status, bytes, header.getUint32(8, true) / 1000, header.getUint32(12, true) / 1000,
              origin, retry === 0xffffffff ? undefined : retry * 1000)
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
