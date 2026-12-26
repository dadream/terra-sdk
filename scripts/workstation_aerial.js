'use strict'

const https = require('https')
const {aerialSources, root} = require('./workstation_aerial_sources')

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

function sendTile(res, {status, headers, data}, counts) {
  if (status !== 200) {
    if (status >= 500) ++counts.upstream5xx
    if (status === 404 || status === 410) ++counts.missing
    else if (status === 401 || status === 403) ++counts.denied
    else if (status === 429) ++counts.rateLimited
    else ++counts.errors
    const hint = headers['retry-after']
    const retry = /^\d{1,9}$/.test(hint) ? Number(hint) : Math.ceil((Date.parse(hint) - Date.now()) / 1000)
    return send(res, [401, 403, 404, 410, 429, 500, 502, 503, 504].includes(status) ? status : 502,
      empty, retry >= 0 ? {'Retry-After': String(retry)} : {})
  }
  if (/^\s*no-tile\s*$/i.test(headers['x-ve-tile-info'])) {
    ++counts.missing
    return send(res, 200, empty, {'X-VE-Tile-Info': 'no-tile'})
  }
  if (/^\s*true\s*$/i.test(headers['blank-tile'])) {
    ++counts.missing
    return send(res, 200, empty, {'Blank-Tile': 'true'})
  }
  const type = headers['content-type']?.split(';')[0].trim().toLowerCase()
  const image = type === 'image/jpeg' && data[0] === 255 && data[1] === 216 ||
    type === 'image/png' && data[0] === 137 && data.toString('ascii', 1, 4) === 'PNG'
  if (!image) { ++counts.invalid; ++counts.errors; return send(res, 502) }
  ++counts.images
  send(res, 200, data, {'Content-Type': type})
}

function workstationAerial(env, upstream, tools = {}) {
  const sources = aerialSources(env, tools.read)
  const active = new Set(), sockets = new Set(), ready = new Map(), pending = new Map()
  const client = tools.client || httpsClient(upstream, sockets, env)
  const enabled = Array.from(sources.keys())
  const modes = Object.fromEntries(enabled.map(id => [id, id === 'bing-aerial'
    ? (env.TERRA_LOCAL_BING === 'powermap' ? 'local-template' : 'metadata') : 'xyz']))
  const started = Date.now()
  const perSource = Object.fromEntries(enabled.map(id => [id, {discovery: 0, tiles: 0,
    images: 0, bytes: 0, missing: 0, denied: 0, rateLimited: 0, cancelled: 0, errors: 0,
    reused: 0, timeouts: 0, connectTimeouts: 0, headerTimeouts: 0, bodyTimeouts: 0,
    upstream5xx: 0, invalid: 0, reset: 0, reusedResets: 0, tunnelFailures: 0}]))
  let closed = false
  function options(req) { return !closed && loopback(req) ? enabled : [] }
  async function handle(req, res) {
    if (closed || !loopback(req)) return send(res, 403)
    if (req.method !== 'GET') return send(res, 405)
    if (req.url === root + 'status') return send(res, 200, JSON.stringify({
      enabled, modes, started, activeRequests: active.size, openSockets: sockets.size,
      activeUpstreamRequests: upstream.size, dataRequests: tools.dataRequests?.() || 0, perSource
    }), json)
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
    async function discover(url) {
      const result = await client.request(url, 1024 * 1024, signal, id, counts)
      if (result.status !== 200) throw Object.assign(Error('Discovery failed'), {status: result.status})
      return JSON.parse(result.data.toString('utf8'))
    }
    try {
      if (!path) {
        ++counts.discovery
        pending.set(id, controller)
        const provider = await sources.get(id)(discover)
        if (signal.aborted || pending.get(id) !== controller) return send(res, 409)
        ready.set(id, provider)
        return send(res, 200, JSON.stringify(provider.description), json)
      }
      const provider = ready.get(id)
      if (!provider) return send(res, 409)
      const tile = coordinates(path)
      if (!tile || (provider.description.kind === 'metadata') !== !path.includes('/')) return send(res, 400)
      let target
      try { target = provider.resolve(...tile) } catch { return send(res, 400) }
      ++counts.tiles
      const reply = await client.request(target, 512 * 1024, signal, id, counts)
      counts.bytes += reply.data.length
      if (signal.aborted) ++counts.cancelled
      else sendTile(res, reply, counts)
    } catch (error) {
      const status = [401, 403, 429].includes(error?.status) ? error.status : 502
      if (signal.aborted) ++counts.cancelled
      else if (status === 401 || status === 403) ++counts.denied
      else if (status === 429) ++counts.rateLimited
      else {
        ++counts.errors
        if (error?.code === 'ECONNRESET') ++counts.reset
        if (error?.code === 'ERR_PROXY_TUNNEL') ++counts.tunnelFailures
      }
      send(res, status, '{"error":"imagery_unavailable"}\n', json)
    } finally {
      if (pending.get(id) === controller) pending.delete(id)
      active.delete(controller)
      res.off('close', cancel)
      req.off('aborted', cancel)
    }
  }
  function close() {
    closed = true
    for (const controller of active) controller.abort()
    client.close()
    ready.clear(); pending.clear()
  }
  return {root, options, handle, close}
}

module.exports = {workstationAerial, createAgent, httpsClient}
