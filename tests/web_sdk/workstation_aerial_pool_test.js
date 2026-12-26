'use strict'

// Exercise actual Node socket ownership on loopback. A stalled CONNECT has
// no ClientRequest.socket yet. Never connect to a map provider in this test.
const assert = require('node:assert/strict')
const http = require('node:http')
const {once} = require('node:events')
const {setTimeout: delay} = require('node:timers/promises')
const {httpsClient, createAgent} = require('../../scripts/workstation_aerial')

async function cancelPendingTunnel(duringTls) {
  const proxy = http.createServer()
  const pending = new Set(), sockets = new Set(), inbound = new Set()
  const controller = new AbortController()
  proxy.on('connection', socket => {
    inbound.add(socket)
    socket.on('error', () => {})
    socket.on('end', () => socket.end())
    socket.on('close', () => inbound.delete(socket))
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  const connected = once(proxy, 'connect')
  const address = '127.0.0.1:' + proxy.address().port
  const client = httpsClient(pending, sockets, {TERRA_BING_HTTPS_PROXY: 'http://' + address})
  const counts = {timeouts: 0, reused: 0}
  try {
    const result = assert.rejects(client.request(new URL('https://' + address), 100,
      controller.signal, 'bing-aerial', counts))
    const [, peer] = await connected
    peer.resume()
    if (duringTls) {
      peer.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      await once(peer, 'data')
    }
    assert.equal(pending.size, 1)
    assert(sockets.size > 0)
    controller.abort()
    await result
    for (let i = 0; i < 100 && (pending.size || sockets.size || inbound.size); ++i) await delay(10)
    assert.deepEqual([pending.size, sockets.size, inbound.size, counts.timeouts], [0, 0, 0, 0])
  } finally {
    controller.abort()
    client.close()
    for (const peer of inbound) peer.destroy()
    proxy.close()
  }
}

async function main() {
  const agent = createAgent('esri-world-imagery', {})
  assert.equal(agent.keepAlive, true)
  assert.equal(agent.maxTotalSockets, 12)
  agent.destroy()
  if (typeof http.setGlobalProxyFromEnv === 'function') {
    await cancelPendingTunnel(false)
    await cancelPendingTunnel(true)
  }
  console.log('Aerial TLS pool and pending tunnel cancellation passed')
}

const deadline = setTimeout(() => { throw Error('Pending tunnel did not drain') }, 5000)
main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => clearTimeout(deadline))
