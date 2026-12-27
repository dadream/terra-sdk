'use strict'

// The browser sends a fixed provider path and numeric coordinates. No request
// can specify an origin, credentials, a redirect target or an upstream query.
const http = require('node:http')
const {tileCache, tileLimit} = require('./imagery_tile_cache')
const {coordinates, responseTile, sendTile, httpsClient} = require('./workstation_aerial')
const {parseTilePath, upstreamUrl, TIANDITU_PROFILES, sendImageryManifest} = require('../deploy/cloudbase/imagery/server')
const endpoint = '/terra/v1/imagery/tianditu/img-c/'
const mercator = '/terra/v1/imagery/tianditu/img-w/'
const blue = '/terra/v1/imagery/blue-marble/'
const contentType = 'application/vnd.terra.tiles-v1'
const providerType = 'application/vnd.terra.tiles-v2'
const maxCount = 512
const maxBatches = 4
const windowBytes = 256 * 1024
const idleMs = 4000

function geodetic(path, max) {
  const m = /^(\d{1,10})\/(\d{1,10})\/(\d{1,10})\.jpg$/.exec(path)
  if (m && +m[1] <= max && +m[2] < 2 ** (+m[1] + 1) && +m[3] < 2 ** +m[1]) return m.slice(1).map(Number)
}
function decode(body) {
  if (!body.length || body.length > 12 * maxCount || body.length % 12) return
  const seen = new Set(), tiles = []
  for (let i = 0; i < body.length; i += 12) {
    const xyz = [body.readUInt32LE(i), body.readUInt32LE(i + 4), body.readUInt32LE(i + 8)]
    if (xyz[0] > 28) return
    seen.add(xyz.join('/'))
    tiles.push(xyz)
  }
  if (seen.size === tiles.length) return tiles
}
function pathsFor(body) {
  const tiles = decode(body)
  if (tiles?.every(t => geodetic(t.join('/') + '.jpg',17))) return tiles.map(t => endpoint + t.join('/') + '.jpg')
}

function readTile(url, agent, outstanding, signal, timeout = idleMs) {
  return new Promise(resolve => {
    const request = http.get(url, {
      signal, agent, headers: {'user-agent': 'TerraWorkstationWeb/20261006', accept: 'image/jpeg'}
    })
    outstanding.add(request)
    let result
    // One attempt. The SDK owns retries and observes a per-tile status.
    const expire = () => { result = {status:504}; request.destroy() }
    const connectDeadline = setTimeout(expire, timeout)
    request.once('socket', socket => {
      if (socket.connecting) socket.once('connect', () => clearTimeout(connectDeadline))
      else clearTimeout(connectDeadline)
    })
    request.setTimeout(timeout, expire)
    request.on('response', response => {
      const status = response.statusCode, headers = response.headers
      response.on('error', () => request.destroy())
      if (status !== 200) {
        result = responseTile({status,headers})
        return response.destroy()
      }
      if (Number(headers['content-length']) > tileLimit) return response.destroy()
      const chunks = []
      let total = 0
      response.on('data', chunk => {
        total += chunk.length
        if (total > tileLimit) response.destroy()
        else chunks.push(chunk)
      })
      response.on('end', () => {
        if (response.complete && total > 0 && total <= tileLimit)
          result = responseTile({status,headers,data:Buffer.concat(chunks,total)})
      })
    })
    request.on('error', () => request.destroy())
    request.on('close', () => {
      clearTimeout(connectDeadline)
      outstanding.delete(request)
      resolve(result || {status:502})
    })
  })
}

// This upstream only receives fixed WMTS requests with a server-owned key.
// It sets these two edge cookies even on cacheable public imagery. Discard
// both, never replay them. Keep the generic cache veto for any other cookie,
// private/no-store policies, Vary and responses lacking explicit freshness.
function tiandituTile(reply) {
  const headers = {...reply.headers}
  const cookies = headers['set-cookie']
  if (Array.isArray(cookies) && cookies.length === 2 &&
      cookies.some(value => value.startsWith('HWWAFSESID=')) &&
      cookies.some(value => value.startsWith('HWWAFSESTIME='))) delete headers['set-cookie']
  if (/^image\/jpg(?:\s*;|$)/i.test(headers['content-type'])) headers['content-type'] = 'image/jpeg'
  return responseTile({...reply,headers})
}

function imageryGateway(origin, outstanding, concurrency = 32, {aerial, env = {}, onRequest, tiandituClient} = {}) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 64)
    throw Error('Invalid imagery concurrency')
  const cache = tileCache(env)
  // Only the public deployment may contact WMTS. Workstations and isolated
  // fixtures always use their fixed HTTP upstream, even with an inherited key.
  const wmts = env.TERRA_IMAGERY_PUBLIC_ORIGIN && (tiandituClient || httpsClient(outstanding,new Set(),{}))
  const agent = new http.Agent({keepAlive:true, maxSockets:concurrency, maxFreeSockets:4})
  const sessions = new Set(), routes = []
  const stats = {active:0, batches:0, pending:0, perSource:cache.stats}
  function register(prefix, id, max) {
    const provider = max === undefined, v2 = provider || prefix === mercator
    const counts = cache.stats[id]
    counts.batches = counts.tiles = counts.gets = 0
    routes.push({prefix,id,max,provider,v2,counts,active:0,estimate:0,samples:0,
      type:v2 ? providerType : contentType})
  }
  register(endpoint,'tianditu-img-c',17)
  register(mercator,'tianditu-img-w',18)
  Object.assign(cache.stats['tianditu-img-w'], {reused:0, reusedResets:0, timeouts:0,
    connectTimeouts:0, headerTimeouts:0, bodyTimeouts:0})
  register(blue,'blue-marble',7)
  if (aerial) {
    for (const id of ['bing-aerial','esri-world-imagery']) register(aerial.root + id + '/',id)
  }
  function routeFor(req) {
    return routes.find(route => req.url.startsWith(route.prefix))
  }
  const manifestRoute = /^\/terra\/v1\/imagery\/(tianditu-img-[cw])\/manifest$/
  function accepts(req) {
    if ((req.method === 'GET' || req.method === 'HEAD') && manifestRoute.test(req.url)) return true
    if (req.method === 'HEAD') return req.url.startsWith(mercator)
    if (!['GET','POST'].includes(req.method)) return false
    const route = routeFor(req)
    return !!route && (route.v2 || req.url !== route.prefix + 'manifest')
  }
  function prepare(route, tile, quad) {
    if (!tile) return {status:400}
    if (route.provider) return aerial.prepare(route.id,tile,quad)
    const path = typeof tile === 'string' ? tile : tile.join('/') + '.jpg'
    const w = route.prefix === mercator
    if (w) {
      const address = parseTilePath(mercator + path)
      if (!address) return {status:400}
      if (wmts) {
        if (!env.TIANDITU_TOKEN) return {status:503}
        const target = new URL(upstreamUrl(address, env.TIANDITU_TOKEN))
        const load = async signal => {
          try {
            const reply = await wmts.request(target,tileLimit,signal,route.id,route.counts)
            return tiandituTile(reply)
          } catch (error) { return {status:error?.code === 'ETIMEDOUT' ? 504 : 502} }
        }
        return {run(signal,bypass) {
          onRequest?.()
          return cache.read(route.id,target.href,load,signal,bypass)
        }}
      }
    } else if (!geodetic(path,route.max)) return {status:400}
    const url = new URL(route.prefix + path, origin)
    return {run(signal,bypass) {
      onRequest?.()
      return cache.read(route.id,url.href,s => readTile(url,agent,outstanding,s,w ? 15000 : idleMs),signal,bypass)
    }}
  }

  function emit(batch, i, tile, started) {
    if (!sessions.has(batch)) return
    const {status, data} = tile, {route,res} = batch
    if (data) route.estimate += (data.length - route.estimate) / Math.min(8, ++route.samples)
    if (!batch.post) return sendTile(batch.req,res,tile,route.v2 ? '2' : '1',!route.provider)
    // v2 keeps the v1 status framing and adds Retry-After in seconds. A
    // provider's no-tile/blank-tile was already converted into a 410.
    const header = Buffer.alloc(route.v2 ? 20 : 16)
    header.writeUInt16LE(i)
    header.writeUInt16LE(status, 2)
    header.writeUInt32LE(data?.length || 0, 4)
    header.writeUInt32LE(Math.round((started - batch.start) * 1000), 8)
    header.writeUInt32LE(Math.round((performance.now() - batch.start) * 1000), 12)
    if (route.v2) header.writeUInt32LE(tile.retry ?? 0xffffffff, 16)
    res.cork()
    if (!res.write(header)) batch.paused = true
    if (data && !res.write(data)) batch.paused = true
    res.uncork()
    if (++batch.completed === batch.jobs.length) {
      batch.close()
      res.end()
    }
  }

  function available(b) {
    if (!b.jobs || b.next >= b.jobs.length || b.paused) return false
    const r = b.route
    // Keep the adaptive window independent across sources. Large transfers
    // from one view must not stall another provider or a root GET.
    if (r.v2 && r.active >= 12) return false
    const slots = r.samples >= 4 ? Math.max(1, Math.floor(windowBytes / r.estimate)) : 8
    return !b.post || r.active < slots
  }
  function pump() {
    while (stats.active < concurrency) {
      const b = [...sessions].find(available)
      if (!b) return
      sessions.delete(b)
      sessions.add(b)
      const i = b.next++, started = performance.now()
      ++stats.active
      ++b.route.active
      ++b.route.counts.tiles
      const controller = new AbortController()
      b.active.add(controller)
      const job = b.jobs[i]
      const {signal} = controller
      const work = b.route.provider ? job.run(signal,cache,b.bypass) : job.run(signal,b.bypass)
      work.then(tile => emit(b,i,tile,started)).catch(() => b.res.destroy()).finally(() => {
        b.active.delete(controller)
        --stats.active
        --b.route.active
        if (!stats.active && !sessions.size) agent.destroy()
        pump()
      })
    }
  }

  function handle(req, res) {
    const manifest = manifestRoute.exec(req.url)
    if (manifest && accepts(req)) {
      const base = env.TERRA_IMAGERY_PUBLIC_ORIGIN || 'http://' + req.headers.host
      return sendImageryManifest(res, TIANDITU_PROFILES[manifest[1]], base, req.method === 'HEAD')
    }
    const route = routeFor(req), post = req.method === 'POST'
    const reject = code => { req.resume(); res.writeHead(code, {'Cache-Control':'no-store'}); res.end() }
    if (!route || !accepts(req)) return reject(404)
    const path = req.url.slice(route.prefix.length)
    if (route.provider && !aerial.allowed(req)) return reject(403)
    if (post) {
      if (path !== 'batch') return reject(404)
      if (!req.headers.host || req.headers['content-type'] !== route.type ||
          (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') ||
          !['http://','https://'].some(p => req.headers.origin === p + req.headers.host)) return reject(403)
      const length = Number(req.headers['content-length'])
      if (!Number.isInteger(length) || length < 12 || length > 12 * maxCount || length % 12) return reject(400)
      if (stats.batches >= maxBatches) return reject(503)
    }
    if (sessions.size >= 64) return reject(503)
    const b = {route,req,res,post,next:0,completed:0,active:new Set(),paused:false,
      bypass:!post && /\b(?:no-store|no-cache)\b/i.test(req.headers['cache-control'])}
    sessions.add(b)
    if (post) ++stats.batches
    stats.pending = sessions.size
    const deadline = setTimeout(() => res.destroy(),20000)
    b.close = () => {
      if (!sessions.delete(b)) return
      if (post) --stats.batches
      stats.pending = sessions.size
      if (![...sessions].some(s => s.route === route)) route.samples = route.estimate = 0
      clearTimeout(deadline)
      for (const c of b.active) c.abort()
      if (!stats.active && !sessions.size) agent.destroy()
    }
    res.on('close', b.close)
    res.on('error', b.close)
    res.on('drain', () => { b.paused = false; pump() })
    req.on('error', b.close)
    req.on('aborted', b.close)
    if (!post) {
      // img-c historically accepts both forms. Normalize before building
      // the upstream URL so equivalent requests share a single cache key.
      const tilePath = route.prefix === endpoint && !path.endsWith('.jpg') ? path + '.jpg' : path
      const coords = route.provider ? coordinates(tilePath) : route.prefix === mercator ? tilePath : geodetic(tilePath,route.max)
      const job = prepare(route, coords, !tilePath.includes('/'))
      if (job.status) return reject(job.status)
      b.jobs = [job]
      ++route.counts.gets
      return pump()
    }
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      if (!sessions.has(b)) return
      const body = Buffer.concat(chunks)
      const coords = decode(body)
      if (!coords) return reject(400)
      const jobs = coords.map(tile => prepare(route,tile))
      const invalid = jobs.find(t => t.status)
      if (invalid) return reject(invalid.status)
      ++route.counts.batches
      if (route.provider && aerial.batch) {
        // Keep v2 batching across the WAN. The public gateway owns the
        // adaptive provider window, cache and per-record timing.
        route.counts.tiles += coords.length
        const controller = new AbortController()
        b.active.add(controller)
        aerial.batch(route.id,body,route.type,res,controller.signal)
          .catch(() => res.destroy()).finally(b.close)
        return
      }
      b.start = performance.now()
      res.writeHead(200, {'Content-Type':route.type, 'Cache-Control':'no-store',
        'X-Terra-Batch-Start-Ms': String(performance.timeOrigin + b.start),
        'X-Content-Type-Options':'nosniff', 'X-Accel-Buffering':'no'})
      res.flushHeaders()
      b.jobs = jobs
      pump()
    })
  }
  return {accepts, handle, stats, close() {
    for (const b of sessions) {
      b.close()
      b.res.destroy()
    }
    agent.destroy()
    if (wmts) wmts.close()
    return cache.close()
  }}
}

module.exports = {imageryGateway, endpoint, contentType, providerType, pathsFor}
