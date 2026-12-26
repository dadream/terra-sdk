'use strict'
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const {once} = require('node:events')
const {setTimeout: wait} = require('node:timers/promises')
const {terrainGateway, snapshot} = require('../../scripts/terrain_gateway')
const {fnv1a64} = require('../../sdk/js/core/viewer_common')

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}
async function close(server) {
  if (!server?.listening) return
  const done = once(server, 'close')
  server.close()
  server.closeAllConnections()
  await done
}
async function until(test) {
  for (let i = 0; i < 150; ++i) {
    if (test()) return
    await wait(10)
  }
  assert.fail('Expected pending requests to settle')
}
async function run() {
  const output = path.resolve(__dirname, '../../viewer_verify_output')
  const folder = fs.mkdtempSync(path.join(output, 'terrain-gateway-'))
  const prefix = folder + '/globe'
  const manifest = require('../../testdata/miniprogram/lightweight_terrain/records.json').manifest
  const source = fs.readFileSync(path.resolve(__dirname, '../../testdata/miniprogram/golden/globe_root_0_record.bin'))
  const header = Buffer.alloc(26)
  header.write('TBT1')
  header.writeUInt32LE(1, 4)
  header[8] = 1
  header.writeUInt32LE(source.length, 22)
  const binary = Buffer.concat([header, source])
  fs.writeFileSync(prefix + '.bootstrap.bin', binary)
  fs.writeFileSync(prefix + '.availability.json', JSON.stringify({root_patch_count:8,
    max_detail_record_level:20, max_reconstructable_level:21, prefix_closed:true,
    unreachable_count:0, missing_parent_count:0}))
  const assets = snapshot(prefix, 'a'.repeat(64))
  assert.notEqual(assets.id, snapshot(prefix, 'b'.repeat(64)).id)
  const sockets = new Set(), outstanding = new Set(), requests = []
  const origin = http.createServer((req, res) => {
    requests.push(req.url)
    assert(!req.headers.cookie && !req.headers.authorization)
    if (req.url.endsWith('/8')) return // Cancellation.
    if (req.url.endsWith('/6')) {
      res.writeHead(404, {'X-Terra-No-Descendants':'1', 'X-Terra-Checksum':'invalid'})
      return res.end('{"error":{"code":"patch_not_found","descendants":"none"}}')
    }
    if (req.url.endsWith('/5')) {
      res.writeHead(404, {'X-Terra-No-Descendants':'1'})
      return res.end('{"error":{"code":"patch_not_found"}}')
    }
    if (req.url.endsWith('/9')) { res.writeHead(404); return res.end('{"error":{"code":"patch_not_found"}}') }
    if (req.headers['if-none-match'] === '"record"') { res.writeHead(304); return res.end() }
    const data = req.url.endsWith('/manifest') ? Buffer.from(JSON.stringify(manifest)) : source
    res.writeHead(200, {'Cache-Control':'public, max-age=120, immutable', 'ETag':'"record"', 'Age':'11',
      'X-Terra-Checksum':req.url.endsWith('/7') ? 'invalid' : 'fnv1a64:' + fnv1a64(data)})
    setTimeout(() => res.end(data), 20)
  })
  origin.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)) })
  let gateway, proxy, relay, workstation
  try {
    const address = await listen(origin)
    assert.throws(() => terrainGateway(address, outstanding, {concurrency:0}))
    gateway = terrainGateway(address, outstanding, {assets, maxBytes:65536, concurrency:2})
    proxy = http.createServer((req, res) => {
      if (!gateway.handle(req, res)) { res.writeHead(400); res.end() }
    })
    const site = await listen(proxy)
    async function call(url, opts = {}) {
      const r = await fetch(site + url, {signal: AbortSignal.timeout(3000), ...opts})
      return {code:r.status, body:Buffer.from(await r.arrayBuffer()), etag:r.headers.get('etag'),
        policy:r.headers.get('cache-control'), age:r.headers.get('age')}
    }
    const base = '/terra/v1/datasets/globe/'
    const {body, etag} = await call(base + 'manifest')
    const m = JSON.parse(body)
    assert.equal(m.availability.max_reconstructable_level, 21)
    assert.equal(m.availability.prefix_closed, true)
    assert.equal(m.content_revision, assets.id)
    assert.equal((await call(base + 'manifest', {headers:{'if-none-match':etag}})).code, 304)
    assert.deepEqual((await call(m.bootstrap.url)).body, binary)
    assert.equal(m.bootstrap.checksum,'fnv1a64:' + fnv1a64(binary))
    assert.equal((await call(m.bootstrap.url.replace(assets.id, 'globe-' + '0'.repeat(16)))).code,404)
    const tile = m.endpoints.root.split('{')[0] + '-1/2/'
    const n = requests.length
    const results = await Promise.all(Array.from({length:6}, () => call(tile + '3', {headers:{cookie:'private'}})))
    for (const result of results) assert.deepEqual(result.body, source)
    assert.equal(requests.length, n + 1)
    assert.equal(requests.at(-1),base + 'roots/-1/2/3')
    const cached = await call(tile + '3',{method:'HEAD'})
    assert.equal(cached.body.length,0)
    assert.equal(cached.age,'11')
    assert.match(cached.policy,/immutable/)
    assert.equal(requests.length,n+1)
    assert.equal((await call(base + 'roots/-1/2/3')).policy, 'public, max-age=60, must-revalidate')
    assert.equal((await call(tile + '4', {headers:{'if-none-match':'"record"'}})).code,304)
    assert.equal((await call(tile + '7')).code,502)
    for (let i=0; i<2; ++i) assert.equal((await call(tile + '9')).code,404)
    assert.equal(requests.filter(p=>p.endsWith('/9')).length,2)
    const absent = tile.replace('/roots/', '/patches/') + '9'
    for (let i = 0; i < 2; ++i) assert.equal(JSON.parse((await call(absent)).body).error.descendants, 'none')
    assert.equal(requests.filter(p=>p.endsWith('/9')).length,3)
    assert.equal(JSON.parse((await call(base + 'patches/-1/2/9')).body).error.descendants, undefined)
    relay = terrainGateway(site, outstanding)
    workstation = http.createServer((req, res) => relay.handle(req, res))
    const local = await listen(workstation)
    const terminal = await fetch(local + absent)
    assert.equal(terminal.status,404)
    assert.equal((await terminal.json()).error.descendants,'none')
    assert.equal(relay.stats().entries,1)
    relay.close()
    relay = terrainGateway(address, outstanding)
    for (const suffix of ['5','6']) {
      const bad = await fetch(local + absent.slice(0, -1) + suffix)
      assert.equal(bad.status,502)
      await bad.arrayBuffer()
    }
    assert.equal(relay.stats().entries,0)
    const controllers = [new AbortController(),new AbortController()]
    const cancelling = controllers.map(c => assert.rejects(call(tile + '8',{signal:c.signal}), {name:'AbortError'}))
    await until(() => requests.at(-1).endsWith('/8') && gateway.stats().shared === 6)
    controllers[0].abort()
    await cancelling[0]
    assert.equal(gateway.stats().pending,1)
    controllers[1].abort()
    await cancelling[1]
    await until(() => !gateway.stats().pending && !sockets.size && !outstanding.size)
    assert(gateway.stats().bytes <= 65536)
    console.log('Terrain gateway version, cache, revalidation, sharing, cancellation and validation passed')
  } finally {
    relay?.close()
    await close(workstation)
    gateway?.close()
    await close(proxy)
    await close(origin)
    for (const file of ['.bootstrap.bin', '.availability.json']) fs.unlinkSync(prefix + file)
    fs.rmdirSync(folder)
  }
}
run().catch(e => { console.error(e); process.exitCode = 1 })
