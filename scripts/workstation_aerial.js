'use strict'

const https = require('https')
const {imageType, tileLimit} = require('./imagery_tile_cache')
const {aerialSources, relaySources, root: localRoot} = require('./workstation_aerial_sources')

const addresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const empty = Buffer.alloc(0)

function loopback(req) {
  if (!addresses.has(req.socket.remoteAddress)) return false
  const {host, origin, referer, 'sec-fetch-site': site} = req.headers
  const suffix = req.socket.localPort === 80 ? '' : ':' + req.socket.localPort
  if (!['localhost', '127.0.0.1', '[::1]'].some(local => host === local + suffix)) return false
  const expected = 'http://' + host
  if (origin && origin !== expected || site && site !== 'same-origin' && site !== 'none') return false
  return !referer || referer.startsWith(expected + '/')
}

function coordinates(path) {
  if (/^[0-3]{1,28}$/.test(path)) {
    let x = 0, y = 0
    for (const digit of path) { x = 2 * x + (digit & 1); y = 2 * y + (digit >> 1) }
    return [path.length, x, y]
  }
  if (!/^(0|[1-9]\d?)\/(0|[1-9]\d{0,8})\/(0|[1-9]\d{0,8})$/.test(path)) return
  const [z, x, y] = path.split('/').map(Number)
  if (z <= 28 && x < 2 ** z && y < 2 ** z) return [z, x, y]
}

// Reuse TLS connections within a burst. Each provider has its own pool and
// the default Agent key keeps host, port and TLS options separate.
const onTunnel = Symbol('onTunnel')
function createAgent(id, env) {
  const options = {keepAlive: true, maxFreeSockets: 2, maxSockets: 12, maxTotalSockets: 12, timeout: 12000}
  // Only route the selected service through an explicit local HTTP CONNECT
  // proxy. Do not pick up global settings, proxy credentials or URL paths.
  if (id === 'bing-aerial' && env.TERRA_BING_HTTPS_PROXY) {
    const invalid = () => { throw Error('Expected a local Bing CONNECT proxy on Node 24 with proxy support') }
    if (typeof require('http').setGlobalProxyFromEnv !== 'function') invalid()
    let proxy
    try { proxy = new URL(env.TERRA_BING_HTTPS_PROXY) } catch { invalid() }
    if (!['127.0.0.1', '[::1]'].includes(proxy.hostname) || proxy.protocol !== 'http:' ||
        proxy.username || proxy.password || proxy.search || proxy.hash || proxy.pathname !== '/') invalid()
    options.proxyEnv = {HTTPS_PROXY: proxy.origin}
  }
  const agent = new https.Agent(options)
  if (options.proxyEnv) {
    // Node assigns a proxied socket to ClientRequest only *after* CONNECT
    // and TLS. Aborting a request in that interval must also stop the tunnel.
    agent.createConnection = function (config, callback) {
      const socket = https.Agent.prototype.createConnection.call(this, config, callback)
      config[onTunnel]?.(socket)
      return socket
    }
  }
  return agent
}

function httpsClient(upstream, sockets, env) {
  const agents = new Map()
  function track(socket) {
    if (sockets.has(socket)) return
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  }
  function request(url, maximum, signal, id, counts) {
    if (!agents.has(id)) agents.set(id, {agent: createAgent(id, env), active: 0})
    const pool = agents.get(id)
    clearTimeout(pool.idle)
    return new Promise((resolve, reject) => {
      let tunnel, receivedHeaders = false
      const stop = () => tunnel?.destroy(Error('Tunnel cancelled'))
      const detach = () => {
        signal.removeEventListener('abort', stop)
        tunnel = undefined
      }
      const req = https.request(url, {agent: pool.agent, signal, rejectUnauthorized: true,
        [onTunnel](socket) {
          track(socket)
          tunnel = socket
          if (signal.aborted) stop()
          else signal.addEventListener('abort', stop, {once: true})
        },
        headers: {'accept-encoding': 'identity'}}, res => {
        receivedHeaders = true
        res.on('error', reject)
        if (+res.headers['content-length'] > maximum) { req.destroy(Error('Size')); return }
        const chunks = []
        let bytes = 0
        res.on('data', chunk => {
          bytes += chunk.length
          if (bytes > maximum) req.destroy(Error('Size'))
          else chunks.push(chunk)
        })
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers,
          data: Buffer.concat(chunks)}))
      })
      ++pool.active
      upstream.add(req)
      const timer = setTimeout(() => {
        if (!signal.aborted) {
          ++counts.timeouts
          if (receivedHeaders) ++counts.bodyTimeouts
          else if (!req.socket || req.socket.connecting || req.socket.secureConnecting) ++counts.connectTimeouts
          else ++counts.headerTimeouts
        }
        stop()
        req.destroy(Object.assign(Error('Timeout'), {code: 'ETIMEDOUT'}))
      }, 12000)
      req.once('socket', socket => {
        detach()
        track(socket)
        if (req.reusedSocket) ++counts.reused
      })
      req.once('close', () => {
        detach()
        upstream.delete(req)
        clearTimeout(timer)
        // Let the next frame reuse the last response's connection, including
        // across a terrain cut. Never keep an idle pool alive indefinitely.
        if (!--pool.active && agents.has(id))
          pool.idle = setTimeout(() => pool.agent.destroy(), 750).unref()
      })
      req.once('error', error => {
        if (!signal.aborted && req.reusedSocket && error.code === 'ECONNRESET') ++counts.reusedResets
        reject(error)
      })
      req.end()
    })
  }
  function close() {
    for (const pool of agents.values()) {
      clearTimeout(pool.idle)
      pool.agent.destroy()
    }
    agents.clear()
  }
  return {request, close}
}

const json = {'Content-Type': 'application/json; charset=utf-8'}
function send(res, status, data = empty, headers = {}) {
  if (res.destroyed || res.headersSent) return
  res.writeHead(status, {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin', ...headers})
  res.end(data)
}


function responseTile({status, headers = {}, data}) {
  if (status !== 200) {
    const hint = headers['retry-after']
    const retry = /^\d{1,9}$/.test(hint) ? Number(hint) : Math.ceil((Date.parse(hint) - Date.now()) / 1000)
    return {status: [401,403,404,410,429,500,502,503,504].includes(status) ? status : 502,
      retry:retry >= 0 ? Math.min(0xfffffffe,retry) : undefined}
  }
  // A placeholder can be a valid image. Normalize before caching or packing.
  if (/^\s*no-tile\s*$/i.test(headers['x-ve-tile-info']))
    return {status:410, missing:{'X-VE-Tile-Info':'no-tile'}}
  if (/^\s*true\s*$/i.test(headers['blank-tile']))
    return {status:410, missing:{'Blank-Tile':'true'}}
  const type = headers['content-type']?.split(';')[0].trim().toLowerCase()
  if (!type || !data?.length || data.length > tileLimit || imageType(data) !== type)
    return {status:502, invalid:true}
  return {status:200, data, type, headers}
}

function sendTile(req, res, tile, version, shareable = version === '1') {
  const headers = {'X-Terra-Imagery-Stream': version}
  // Preserve the public geodetic service's existing cross-origin image
  // consumers. Its edge provides CORS. Aerial routes stay same-origin.
  if (version === '1') headers['Cross-Origin-Resource-Policy'] = 'cross-origin'
  if (tile.retry !== undefined) headers['Retry-After'] = String(tile.retry)
  if (tile.missing) return send(res,200,empty,{...headers,...tile.missing})
  if (tile.status !== 200) return send(res,tile.status,empty,headers)
  headers['Content-Type'] = tile.type
  if (tile.expiry) {
    headers['X-Terra-Cache'] = tile.cache
    headers.ETag = '"' + tile.digest + '"'
    // Public image routes may feed a second gateway.
    // Aerial URLs are scoped to this deployment's authorization.
    const scope = shareable ? 'public' : 'private'
    headers['Cache-Control'] = scope + ', max-age=' + Math.max(0, Math.floor((tile.expiry - Date.now()) / 1000))
    if (req.headers['if-none-match'] === headers.ETag) return send(res,304,empty,headers)
  }
  headers['Content-Length'] = String(tile.data.length)
  send(res,200,tile.data,headers)
}

function workstationAerial(env, upstream, tools = {}) {
  const origin = tools.publicOrigin || env.TERRA_IMAGERY_PUBLIC_ORIGIN
  const relay = !origin && tools.relayOrigin
  const root = origin || relay ? '/terra/v1/imagery/aerial/' : localRoot
  if (origin) {
    const url = new URL(origin)
    if (url.origin !== origin || !['https:','http:'].includes(url.protocol)) throw Error('Invalid public origin')
    // Prefer authenticated discovery when configured. Never fall back to
    // another provider mode on authentication failure. Omit local settings,
    // including CONNECT and the workstation template.
    env = {TERRA_LOCAL_BING:env.BING_MAPS_KEY ? 'metadata' : undefined,
      BING_MAPS_KEY:env.BING_MAPS_KEY, TERRA_BING_LABELS:env.TERRA_BING_LABELS,
      TERRA_BING_AERIAL_GENERATION:env.BING_MAPS_KEY ? undefined : env.TERRA_BING_AERIAL_GENERATION,
      TERRA_ESRI_MAPSERVER:env.TERRA_ESRI_MAPSERVER, TERRA_ESRI_TOKEN:env.TERRA_ESRI_TOKEN}
  }
  const sources = relay ? relaySources(relay, root) : aerialSources(env, tools.read, root)
  const active = new Set(), sockets = new Set(), ready = new Map(), pending = new Map()
  const client = relay ? require('./workstation_aerial_relay')(relay, root, upstream, sockets, describe) :
    tools.client || httpsClient(upstream, sockets, env)
  const enabled = Array.from(sources.keys())
  const bingMode = env.TERRA_LOCAL_BING === 'powermap' ? 'local-template' :
    origin && env.TERRA_BING_AERIAL_GENERATION ? 'fixed-aerial' : 'metadata'
  const modes = Object.fromEntries(enabled.map(id => [id, relay ? 'gateway' : id === 'bing-aerial' ? bingMode : 'xyz']))
  const started = Date.now()
  const perSource = Object.fromEntries(enabled.map(id => [id, {discovery: 0, tiles: 0,
    images: 0, bytes: 0, missing: 0, denied: 0, rateLimited: 0, cancelled: 0, errors: 0,
    reused: 0, timeouts: 0, connectTimeouts: 0, headerTimeouts: 0, bodyTimeouts: 0,
    upstream5xx: 0, invalid: 0, reset: 0, reusedResets: 0, tunnelFailures: 0}]))
  let closed = false
  function allowed(req, page = false) {
    if (closed) return false
    if (!origin) return loopback(req)
    const {host, referer, 'sec-fetch-site':site} = req.headers
    return host === new URL(origin).host && (page ||
      (!req.headers.origin || req.headers.origin === origin) &&
      (!referer || referer.startsWith(origin + '/')) &&
      (!site || site === 'same-origin' || site === 'none'))
  }
  function options(req) { return allowed(req,true) ? enabled : [] }

  // A discovery is shared only while in progress. Each page gets a current
  // provider list and only the last cancelling observer can end a shared GET.
  async function describe(id, signal, previous) {
    const counts = perSource[id]
    if (!previous) ++counts.discovery
    // A concurrent request may already have refreshed this descriptor.
    // Never retry old coordinates under a different grid or attribution.
    const conflict = () => Object.assign(Error('Gateway descriptor changed'), {status:409})
    if (previous && previous !== ready.get(id)) {
      if (JSON.stringify(previous.description) !== JSON.stringify(ready.get(id)?.description)) throw conflict()
      return
    }
    let flight = pending.get(id)
    if (!flight) {
      if (previous) counts.refreshes = (counts.refreshes || 0) + 1
      const controller = new AbortController()
      flight = {controller, refs:0}
      pending.set(id, flight)
      const discover = async url => {
        const result = await client.request(url, 1024 * 1024, controller.signal, id, counts)
        if (result.status !== 200) throw Object.assign(Error('Discovery failed'), {
          status:result.status, retry:relay ? responseTile(result).retry : undefined})
        return JSON.parse(result.data.toString('utf8'))
      }
      flight.promise = Promise.resolve().then(() => sources.get(id)(discover)).then(provider => {
        if (controller.signal.aborted || closed) throw Error('Discovery cancelled')
        const description = JSON.stringify(provider.description)
        if ([env.BING_MAPS_KEY,env.TERRA_ESRI_TOKEN].some(key => key?.length >= 8 && description.includes(key)))
          throw Error('Invalid attribution')
        return {provider, description}
      }).finally(() => {
        if (pending.get(id) === flight) pending.delete(id)
      })
    }
    ++flight.refs
    const cancel = () => {
      if (!--flight.refs && pending.get(id) === flight) {
        pending.delete(id)
        flight.controller.abort()
      }
    }
    signal.addEventListener('abort', cancel, {once:true})
    try {
      const {provider, description} = await flight.promise
      if (closed || signal.aborted) throw Error('Discovery cancelled')
      if (previous && JSON.stringify(previous.description) !== description) {
        if (ready.get(id) === previous) ready.delete(id)
        throw conflict()
      }
      ready.set(id, provider)
      return description
    }
    finally { signal.removeEventListener('abort', cancel) }
  }

  // The SDK allows wrapping longitudes. The wire format requires canonical
  // coordinates for both individual requests and binary batch records.
  function prepare(id, tile, quad) {
    const provider = ready.get(id)
    if (!sources.has(id)) return {status:404}
    if (!provider) return {status:409}
    if (!tile || quad !== undefined && (provider.description.kind === 'metadata') !== quad)
      return {status:400}
    const n = 2 ** tile[0]
    if (tile[1] >= n || tile[2] >= n) return {status:400}
    let target
    try { target = provider.resolve(...tile) } catch { return {status:400} }
    const counts = perSource[id]
    const options = provider.description.options
    const size = options.tileSize || options.metadata.resourceSets[0].resources[0].imageWidth
    const identity = [modes[id], id === 'bing-aerial' ? env.BING_MAPS_KEY : undefined,target.href]
    async function load(signal, bypass) {
      try {
        const result = await client.request(target, tileLimit, signal, id, counts, bypass, provider)
        if (relay && result.status === 409) return {status:409}
        counts.bytes += result.data.length
        const tile = responseTile(result)
        if (tile.status === 200 && result.privateCache) Object.assign(tile, result.privateCache)
        return tile
      } catch (error) {
        if (relay && error?.refreshStatus) return {status:error.refreshStatus, retry:error.retry}
        if (error?.code === 'ECONNRESET') ++counts.reset
        if (error?.code === 'ERR_PROXY_TUNNEL') ++counts.tunnelFailures
        return {status:error?.code === 'ETIMEDOUT' ? 504 : 502}
      }
    }
    return {id, async run(signal, cache, bypass) {
      ++counts.tiles
      const reply = cache ? await cache.read(id,identity,s => load(s,bypass),signal,bypass,size) : await load(signal,bypass)
      const status = reply.status
      if (signal.aborted) ++counts.cancelled
      else if (status === 200) ++counts.images
      else if (status === 404 || status === 410) ++counts.missing
      else if (status === 401 || status === 403) ++counts.denied
      else if (status === 429) ++counts.rateLimited
      else {
        ++counts.errors
        if (reply.invalid) ++counts.invalid
        else if (status >= 500) ++counts.upstream5xx
      }
      return reply
    }}
  }
  async function handle(req, res) {
    if (!allowed(req)) return send(res, 403)
    if (req.method !== 'GET') return send(res, 405)
    if (!origin && req.url === localRoot + 'status') return send(res, 200, JSON.stringify({
      enabled, modes, started, activeRequests: active.size + (tools.imageryStats?.()?.pending || 0), openSockets: sockets.size,
      activeUpstreamRequests: upstream.size, dataRequests: tools.dataRequests?.() || 0,
      imagery:tools.imageryStats?.(), terrain:tools.terrainStats?.(), perSource
    }), json)
    if (!req.url.startsWith(root)) return send(res,404)
    const match = /^([a-z-]+)(?:\/([0-9/]+))?$/.exec(req.url.slice(root.length))
    if (!match || !sources.has(match[1])) return send(res, 404)
    if (active.size >= 64) return send(res, 429, empty, {'Retry-After': '1'})
    const [, id, path] = match
    const counts = perSource[id]
    const controller = new AbortController()
    const signal = controller.signal
    const cancel = () => controller.abort()
    active.add(controller)
    res.once('close', cancel)
    req.once('aborted', cancel)
    try {
      if (!path) return send(res,200,await describe(id,signal),json)
      const job = prepare(id,coordinates(path),!path.includes('/'))
      if (job.status) return send(res,job.status)
      // Standalone hosts using this handler have no stream endpoint.
      return sendTile(req,res,await job.run(signal),'0')
    } catch (error) {
      const status = [401, 403, 429].includes(error?.status) ? error.status : 502
      if (signal.aborted) ++counts.cancelled
      else if (status === 401 || status === 403) ++counts.denied
      else if (status === 429) ++counts.rateLimited
      else ++counts.errors
      send(res, status, '{"error":"imagery_unavailable"}\n', json)
    } finally {
      active.delete(controller)
      res.off('close', cancel)
      req.off('aborted', cancel)
    }
  }
  function close() {
    closed = true
    for (const controller of active) controller.abort()
    for (const flight of pending.values()) flight.controller.abort()
    client.close()
    ready.clear(); pending.clear()
  }
  const batch = relay ? (id, body, type, res, signal) =>
    client.batch(id, body, type, res, signal, perSource[id], ready.get(id)) : undefined
  return {root, options, handle, close, allowed, prepare, origin, batch}
}

module.exports = {workstationAerial, createAgent, httpsClient, coordinates, responseTile, sendTile}
