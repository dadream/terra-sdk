'use strict'

// Optional same-origin transport for a measured set of img-c tiles. The
// upstream still receives standard, individually bounded GETs. No tile cache
// or idle upstream connection survives a batch.
const http = require('node:http')
const endpoint = '/terra/v1/imagery/tianditu/img-c/'
const contentType = 'application/vnd.terra.tiles-v1'
const tileLimit = 512 * 1024
const maxCount = 512
const maxBatches = 4
// Aim for ~0.5 s of queued payload on a 4 Mbit/s link. This is a
// scheduling estimate. tileLimit and the process-wide slot cap remain hard.
const windowBytes = 256 * 1024
const idleMs = 4000

function pathsFor(body) {
  if (!body.length || body.length > 12 * maxCount || body.length % 12) return
  const paths = new Set()
  for (let i = 0; i < body.length; i += 12) {
    const z = body.readUInt32LE(i), x = body.readUInt32LE(i + 4), y = body.readUInt32LE(i + 8)
    if (z > 17 || x >= 2 ** (z + 1) || y >= 2 ** z) return
    paths.add(endpoint + z + '/' + x + '/' + y + '.jpg')
  }
  if (paths.size === body.length / 12) return [...paths]
}

function readTile(origin, path, agent, active, outstanding) {
  return new Promise(resolve => {
    const request = http.get(new URL(path, origin), {
      agent, headers: {'user-agent': 'TerraWorkstationWeb/20261006', accept: 'image/jpeg'}
    })
    outstanding.add(request)
    active.add(request)
    let status, bytes
    // One attempt per tile. A silent connection must not pin the last
    // record for most of the 20 s batch deadline. Progress resets the timer.
    const expire = () => { status = 504; request.destroy() }
    const connectDeadline = setTimeout(expire, idleMs)
    request.once('socket', socket => {
      if (socket.connecting) socket.once('connect', () => clearTimeout(connectDeadline))
      else clearTimeout(connectDeadline)
    })
    request.setTimeout(idleMs, expire)
    request.on('response', response => {
      const code = response.statusCode
      if (code !== 200) {
        status = code >= 400 && code <= 599 ? code : 502
        response.destroy()
        return
      }
      if (Number(response.headers['content-length']) > tileLimit) return response.destroy()
      const chunks = []
      let total = 0
      response.on('error', () => request.destroy())
      response.on('data', chunk => {
        total += chunk.length
        if (total > tileLimit) response.destroy()
        else chunks.push(chunk)
      })
      response.on('end', () => {
        if (response.complete && total > 0 && total <= tileLimit) {
          status = 200
          bytes = Buffer.concat(chunks, total)
        }
      })
    })
    request.on('error', () => request.destroy())
    request.on('close', () => {
      clearTimeout(connectDeadline)
      outstanding.delete(request)
      active.delete(request)
      resolve({status: status || 502, bytes})
    })
  })
}

function imageryGateway(origin, outstanding, concurrency = 32) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 64)
    throw Error('Invalid imagery concurrency')
  const batches = new Set()
  let running = 0
  let estimate = 0, samples = 0

  function pump() {
    // Begin with eight probes. Share the window across simultaneous views,
    // including during cancellation. A single large record can always run.
    const slots = samples >= 4 ? Math.max(1, Math.floor(windowBytes / estimate)) : 8
    while (running < Math.min(concurrency, slots)) {
      const batch = [...batches].find(b => b.paths && b.next < b.paths.length && !b.paused)
      if (!batch) return
      // Round-robin across views. A stalled response blocks only its own queue.
      batches.delete(batch)
      batches.add(batch)
      const i = batch.next++
      const started = performance.now()
      ++running
      readTile(origin, batch.paths[i], batch.agent, batch.active, outstanding).then(({status, bytes}) => {
        if (!batches.has(batch)) return
        if (bytes) estimate += (bytes.length - estimate) / Math.min(8, ++samples)
        const header = Buffer.alloc(16)
        header.writeUInt16LE(i)
        header.writeUInt16LE(status, 2)
        header.writeUInt32LE(bytes?.length || 0, 4)
        header.writeUInt32LE(Math.round((started - batch.start) * 1000), 8)
        header.writeUInt32LE(Math.round((performance.now() - batch.start) * 1000), 12)
        const out = batch.res
        out.cork()
        const ok = out.write(header)
        if (!ok || out.writableNeedDrain) batch.paused = true
        if (bytes && !out.write(bytes)) batch.paused = true
        out.uncork()
        if (++batch.completed === batch.paths.length) {
          batch.close()
          out.end()
        }
      }).catch(() => batch.res.destroy()).finally(() => {
        --running
        pump()
      })
    }
  }

  function handle(req, res) {
    const reject = code => { req.resume(); res.writeHead(code, {'Cache-Control': 'no-store'}); res.end() }
    // No credentials, arbitrary URLs, query strings or cross-origin requests.
    if (!req.headers.host || req.headers['content-type'] !== contentType ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') ||
        !['http://', 'https://'].some(p => req.headers.origin === p + req.headers.host)) return reject(403)
    const length = Number(req.headers['content-length'])
    if (!Number.isInteger(length) || length < 12 || length > 12 * maxCount || length % 12) return reject(400)
    if (batches.size >= maxBatches) return reject(503)
    const batch = {res, next: 0, completed: 0, active: new Set(), paused: false,
      agent: new http.Agent({keepAlive: true, maxSockets: concurrency, maxFreeSockets: 4})}
    batches.add(batch)
    const deadline = setTimeout(() => res.destroy(), 20000)
    batch.close = () => {
      if (!batches.delete(batch)) return
      if (!batches.size) samples = estimate = 0
      clearTimeout(deadline)
      for (const r of batch.active) r.destroy()
      batch.agent.destroy()
    }
    res.on('close', batch.close)
    res.on('error', batch.close)
    res.on('drain', () => { batch.paused = false; pump() })
    req.on('error', batch.close)
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      if (!batches.has(batch)) return
      const paths = pathsFor(Buffer.concat(chunks))
      if (!paths) return reject(400)
      batch.start = performance.now()
      res.writeHead(200, {'Content-Type': contentType, 'Cache-Control': 'no-store',
        'X-Terra-Batch-Start-Ms': String(performance.timeOrigin + batch.start),
        'X-Content-Type-Options': 'nosniff', 'X-Accel-Buffering': 'no'})
      res.flushHeaders()
      batch.paths = paths
      pump()
    })
  }
  return {handle, close() {
    for (const b of batches) {
      b.close()
      b.res.destroy()
    }
  }}
}

module.exports = {imageryGateway, endpoint, contentType, pathsFor}
