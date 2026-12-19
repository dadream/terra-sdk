'use strict'

const assert = require('node:assert/strict')
const http = require('node:http')
const {once} = require('node:events')
const {setTimeout: wait} = require('node:timers/promises')
const {imageryGateway, endpoint, contentType} = require('../../scripts/workstation_imagery')
const {imageryStream} = require('../../adapters/browser/imagery_stream')

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}
async function shutdown(server) {
  if (!server.listening) return
  const closed = once(server, 'close')
  server.close()
  server.closeAllConnections()
  await closed
}
async function until(condition) {
  for (let trial = 0; trial < 200 && !condition(); ++trial) await wait(10)
  assert(condition(), 'Expected network cleanup or dispatch within two seconds')
}
async function test() {
  const outstanding = new Set(), paths = [], sockets = new Set()
  let active = 0, peak = 0, gateway
  const source = http.createServer((req, res) => {
    assert.equal(req.method, 'GET')
    assert.equal(req.headers.cookie, undefined)
    paths.push(req.url)
    peak = Math.max(peak, ++active)
    res.on('close', () => --active)
    const x = Number(req.url.split('/').at(-2))
    if (x >= 7) return // deliberately never responds
    if (x === 4) { res.writeHead(200, {'Content-Length': 600000}); res.end(); return }
    if (x === 5) { res.writeHead(302, {Location: '/forbidden'}); res.end(); return }
    if (x === 6) { res.writeHead(200); res.write(Buffer.alloc(524288)); res.end('!'); return }
    if (x === 2 || x === 3) { res.writeHead(x === 2 ? 404 : 503); res.end(); return }
    const timer = setTimeout(() => res.end(Buffer.from([x, x + 1])), x === 0 ? 120 : 1)
    res.on('close', () => clearTimeout(timer))
  })
  source.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)) })
  const proxy = http.createServer((req, res) => gateway.handle(req, res))
  try {
    const upstream = await listen(source)
    assert.throws(() => imageryGateway(upstream, outstanding, 65), /concurrency/)
    gateway = imageryGateway(upstream, outstanding, 2)
    const origin = await listen(proxy), root = origin + endpoint
    const post = (body, headers) => fetch(root + 'batch', {method:'POST', body, signal:AbortSignal.timeout(3000),
      headers:{origin, 'content-type':contentType, ...headers}})
    const empty = Buffer.alloc(12)
    for (const data of [Buffer.alloc(11), Buffer.alloc(24), Buffer.alloc(513 * 12), Buffer.alloc(12, 255)]) {
      assert.equal((await post(data)).status, 400)
    }
    assert.equal((await post(empty, {origin:'http://other.invalid'})).status, 403)
    assert.equal((await post(empty, {'content-type':'text/plain'})).status, 403)
    assert.deepEqual(paths, [])
    const transport = imageryStream({AbortController, clearTimeout, setTimeout,
      fetch: (url, options) => fetch(url, {...options, headers:{...options.headers, origin, cookie:'local=only'}})
    }, root)
    const request = indices => transport(indices.map(x => root + '4/' + x + '/2.jpg'), 512 * 1024,
      (i, status, data) => receipts.push([indices[i], status, [...data]]))
    const receipts = []
    await Promise.all([request([0, 1, 2, 3]).promise, request([4, 5, 6]).promise])
    assert(receipts.findIndex(r => r[0] === 1) < receipts.findIndex(r => r[0] === 0))
    assert.deepEqual(receipts.sort((a, b) => a[0] - b[0]), [[0, 200, [0, 1]], [1, 200, [1, 2]],
      [2, 404, []], [3, 503, []], [4, 502, []], [5, 502, []], [6, 502, []]])
    assert.deepEqual(paths.slice().sort(), Array.from({length:7}, (_, x) => endpoint + '4/' + x + '/2.jpg'))
    assert.equal(peak, 2)
    const stopped = () => !outstanding.size && !active && !sockets.size
    await until(stopped)
    const busy = [7, 10, 13, 16].map(i => request([i, i + 1, i + 2]))
    const aborted = busy.map(h => assert.rejects(h.promise))
    await until(() => active === 2)
    assert.equal((await post(empty)).status, 503)
    for (const h of busy) h.abort()
    await Promise.all(aborted)
    await until(stopped)
    assert.equal(receipts.length, 7)
    const last = request([8, 9, 10])
    const interrupted = assert.rejects(last.promise)
    await until(() => active === 2)
    gateway.close()
    await interrupted
    await until(stopped)
  } finally {
    gateway?.close()
    await Promise.all([shutdown(source), shutdown(proxy)])
  }
  console.log('Loopback gateway bounds, out-of-order records, status, backpressure and zero open upstream sockets passed')
}
test().catch(e => { console.error(e); process.exitCode = 1 })
