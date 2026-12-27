'use strict'

const http = require('node:http')
const {pipeline} = require('node:stream/promises')
const {tileLimit} = require('./imagery_tile_cache')

// Inspect only v2 frame boundaries. Pass through record order, timestamps,
// retry hints and image bytes with downstream backpressure.
async function* frames(stream, count, stats) {
  const header = Buffer.alloc(20), seen = new Set()
  let offset = 0, remaining = 0
  for await (const chunk of stream) {
    let i = 0
    while (i < chunk.length) {
      if (remaining) {
        const data = chunk.subarray(i, i + remaining)
        i += data.length
        remaining -= data.length
        stats.bytes += data.length
        if (!remaining) ++stats.images
        yield data
        continue
      }
      const bytes = chunk.copy(header, offset, i, i + header.length - offset)
      i += bytes
      offset += bytes
      if (offset !== header.length) continue
      offset = 0
      const index = header.readUInt16LE(), status = header.readUInt16LE(2)
      remaining = header.readUInt32LE(4)
      if (index >= count || seen.has(index) || remaining > tileLimit ||
          (status === 200 ? !remaining : status < 400 || status > 599 || remaining))
        throw Error('Invalid gateway frame')
      seen.add(index)
      if (status === 404 || status === 410) ++stats.missing
      else if (status === 401 || status === 403) ++stats.denied
      else if (status === 429) ++stats.rateLimited
      else if (status !== 200) ++stats.errors
      yield Buffer.from(header)
    }
  }
  if (offset || remaining || seen.size !== count) throw Error('Incomplete gateway stream')
}

// Workstation only. Targets are built from a fixed origin, provider ID
// and validated coordinates. There is no redirect or local fallback.
module.exports = function relayClient(origin, root, upstream, sockets, describe) {
  const agent = new http.Agent({keepAlive:true, maxSockets:32, maxFreeSockets:4, timeout:750})
  async function open(url, signal, stats, {id, provider, body, type, bypass}) {
    if (url.origin !== origin || !url.pathname.startsWith(root) || url.search || url.hash)
      throw Error('Invalid gateway path')
    const submit = () => new Promise((resolve, reject) => {
      const headers = {'accept-encoding':'identity'}
      if (body) Object.assign(headers, {origin, 'content-type':type, 'content-length':body.length})
      if (bypass) headers['cache-control'] = 'no-cache'
      const req = http.request(url, {method:body ? 'POST' : 'GET', headers, agent, signal}, resolve)
      upstream.add(req)
      const timer = setTimeout(() => {
        ++stats.timeouts
        req.destroy(Object.assign(Error('Timeout'), {code:'ETIMEDOUT'}))
      }, body ? 20000 : 14000)
      req.once('socket', socket => {
        if (req.reusedSocket) ++stats.reused
        if (sockets.has(socket)) return
        sockets.add(socket)
        socket.once('close', () => sockets.delete(socket))
      })
      req.once('close', () => { clearTimeout(timer); upstream.delete(req) })
      req.once('error', reject)
      req.end(body)
    })
    const reply = await submit()
    // A restarted gateway has lost its ready table. Only a whole-request
    // HTTP 409 can trigger discovery, never a record inside a live stream.
    // Discovery itself has no provider argument and cannot recurse.
    if (reply.statusCode !== 409 || !provider) return reply
    reply.destroy()
    signal.throwIfAborted()
    try {
      await describe(id, signal, provider)
    } catch (error) {
      // A missing descriptor is not a 404 for an individual tile.
      if ([401,403,409,429,500,502,503,504].includes(error.status)) error.refreshStatus = error.status
      throw error
    }
    signal.throwIfAborted()
    return submit()
  }

  async function request(url, maximum, signal, id, stats, bypass, provider) {
    const res = await open(url,signal,stats,{id,provider,bypass})
    const {statusCode:status, headers} = res
    if (status !== 200 || Number(headers['content-length']) > maximum) {
      res.destroy()
      return {status:status === 200 ? 502 : status, headers, data:Buffer.alloc(0)}
    }
    const chunks = []
    let bytes = 0
    for await (const chunk of res) {
      bytes += chunk.length
      if (bytes > maximum) throw Error('Gateway response too large')
      chunks.push(chunk)
    }
    // Preserve the browser's private lifetime and validator. Such tiles
    // must never enter a second shared memory or disk cache.
    const policy = /^private, max-age=(\d{1,8})$/.exec(headers['cache-control'])
    const etag = /^"([0-9a-f]{64})"$/.exec(headers.etag)
    const age = Number(headers.age || 0)
    const start = Math.min(Date.parse(headers.date), Date.now() - 1000 * age)
    const privateCache = policy && etag && Number.isFinite(start) && age >= 0 && !bypass && !headers['set-cookie'] &&
      {expiry:start + 1000 * Number(policy[1]), digest:etag[1], cache:'relay'}
    return {status, headers, privateCache, data:Buffer.concat(chunks)}
  }

  async function batch(id, body, type, res, signal, stats, provider) {
    const count = body.length / 12
    stats.tiles += count
    const reject = (code, retry) => {
      ++stats.errors
      if (res.headersSent) return res.destroy()
      res.writeHead(code, {'Cache-Control':'no-store', ...(retry !== undefined && {'Retry-After':String(retry)})})
      res.end()
    }
    try {
      const reply = await open(new URL(root + id + '/batch',origin),signal,stats,{id,provider,body,type})
      const start = Number(reply.headers['x-terra-batch-start-ms'])
      if (reply.statusCode !== 200 || reply.headers['content-type'] !== type || !Number.isFinite(start)) {
        reply.destroy()
        return reject(reply.statusCode >= 400 && reply.statusCode <= 599 ? reply.statusCode : 502)
      }
      res.writeHead(200, {'Content-Type':type, 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff',
        'X-Terra-Batch-Start-Ms':String(start), 'X-Accel-Buffering':'no'})
      res.flushHeaders()
      await pipeline(reply, stream => frames(stream,count,stats), res, {signal})
    } catch (error) {
      if (res.writableFinished) return
      if (signal.aborted) ++stats.cancelled
      else reject(error.refreshStatus || 502, error.retry)
    }
  }
  return {request, batch, close:() => agent.destroy()}
}
