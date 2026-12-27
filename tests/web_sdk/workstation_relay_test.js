'use strict'

// Exercise the real launcher against a loopback-only stand-in for 49.
// Production and local modes get control-plane requests only.
const assert = require('node:assert/strict')
const http = require('node:http')
const {spawn} = require('node:child_process')
const {once} = require('node:events')
const {setTimeout: wait} = require('node:timers/promises')
const {providerType} = require('../../scripts/workstation_imagery')
const {imageryStream} = require('../../adapters/browser/imagery_stream')

const status = '/__local/imagery/status', prefix = '/terra/v1/imagery/aerial/'
const ids = ['bing-aerial','esri-world-imagery']
const secret = 'private-fixture-setting'
const image = Buffer.from([255,216,1,2])
async function until(condition) {
  for (let i = 0; i < 300; ++i) {
    if (await condition()) return
    await wait(10)
  }
  assert.fail('Gateway did not start or drain')
}

async function workstation(settings, check) {
  const env = {HOST:'127.0.0.1', PORT:'0', TERRA_LOCAL_BING:'powermap', TERRA_ESRI_MAPSERVER:'invalid',
    TERRA_BING_HTTPS_PROXY:'invalid', TERRA_ESRI_TOKEN:secret, ...settings}
  const child = spawn(process.execPath, [require.resolve('../../scripts/serve_workstation_web')],
    {env, stdio:['ignore','pipe','inherit']})
  let log = ''
  child.stdout.on('data', chunk => { log += chunk })
  try {
    await until(() => /ready host=127\.0\.0\.1 port=(\d+) /.test(log))
    const origin = 'http://127.0.0.1:' + / port=(\d+)/.exec(log)[1]
    const request = (path, options) => fetch(origin + path, {redirect:'error',signal:AbortSignal.timeout(5000),...options})
    const state = async () => (await request(status)).json()
    await check(request, state, origin)
    assert(!log.includes(secret))
  } finally {
    if (child.exitCode === null && !child.signalCode) {
      const stopped = once(child, 'exit')
      child.kill()
      assert.equal((await stopped)[0],0)
    }
  }
}

async function test() {
  await workstation({}, async (request, state) => {
    const health = await (await request('/healthz')).json()
    assert.equal(health.aerialMode,'gateway')
    assert.equal(health.upstream,'http://49.233.185.96')
    assert.deepEqual(Object.values((await state()).modes),['gateway','gateway'])
    assert.equal((await request('/__local/imagery/bing-aerial')).status,404)
  })
  await workstation({TERRA_AERIAL_MODE:'local'}, async (request, state) => {
    assert.deepEqual(Object.values((await state()).modes),['local-template','xyz'])
    assert.equal((await request(prefix + ids[0])).status,404)
  })
  const transactions = [], sockets = new Set()
  let upstream, hold = false, corrupt = false, metadata = false, untrusted = false
  let conflicts = 0, discoveryStatus = 0, pauseDiscovery = false, releaseDiscovery
  function rejectStale(res) {
    if (!conflicts) return false
    --conflicts
    res.writeHead(409)
    res.end(secret)
    return true
  }
  const server = http.createServer(async (req,res) => {
    transactions.push(req.url)
    assert.equal(req.headers.host,new URL(upstream).host)
    for (const h of ['authorization','cookie','referer','x-private']) assert.equal(req.headers[h],undefined)
    if (req.url.endsWith('/manifest')) return res.end('globe')
    res.setHeader('Set-Cookie',secret)
    if (req.url.endsWith('/batch')) {
      assert.equal(req.method,'POST')
      assert.equal(req.headers.origin,upstream)
      assert.equal(req.headers['content-type'],providerType)
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      assert.deepEqual(Buffer.concat(chunks), Buffer.from(new Uint32Array([1,0,0,1,1,1]).buffer))
      if (rejectStale(res)) return
      if (hold) return
      res.writeHead(200,{'content-type':providerType,'x-terra-batch-start-ms':'1000'})
      const headers = Buffer.alloc(40)
      headers.writeUInt16LE(1)
      headers.writeUInt16LE(429,2)
      headers.writeUInt32LE(3,16)
      headers.writeUInt16LE(corrupt ? 1 : 0,20)
      headers.writeUInt16LE(200,22)
      headers.writeUInt32LE(image.length,24)
      headers.writeUInt32LE(0xffffffff,36)
      res.write(headers.subarray(0,7))
      await wait(5)
      return res.end(Buffer.concat([headers.subarray(7),image]))
    }
    const id = ids.find(name => req.url === prefix + name)
    if (id) {
      if (pauseDiscovery) {
        await new Promise(resolve => {
          releaseDiscovery = resolve
          res.once('close', resolve)
        })
        releaseDiscovery = undefined
        if (res.destroyed) return
      }
      if (discoveryStatus) { res.writeHead(discoveryStatus,{'Retry-After':'7'}); return res.end(secret) }
      res.setHeader('Content-Type','application/json')
      if (metadata) return res.end(JSON.stringify({kind:'metadata',options:{id, metadata:{
        copyright:'Bing', resourceSets:[{resources:[{imageUrl:prefix + id + '/{quadkey}',
          imageWidth:256,imageHeight:256,zoomMin:1,zoomMax:18,secret}]}]}}}))
      const url = (untrusted ? 'https://other.invalid' : '') + prefix + id + '/{z}/{x}/{y}'
      return res.end(JSON.stringify({kind:'xyz',options:{id, projection:'EPSG:3857', minimumLevel:1,
        maximumLevel:19, tileSize:256, attribution:'Fixture', url, secret}}))
    }
    if (rejectStale(res)) return
    res.removeHeader('Set-Cookie')
    res.writeHead(200, {'content-type':'image/jpeg','cache-control':'private, max-age=3600', age:'60',
      etag:'"' + 'a'.repeat(64) + '"'})
    res.end(image)
  })
  server.on('connection', socket => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)) })
  try {
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    const settings = {TERRA_LOCAL_FIXTURE_PORT:String(server.address().port), TERRA_IMAGERY_PUBLIC_ORIGIN:'invalid'}
    upstream = 'http://127.0.0.1:' + settings.TERRA_LOCAL_FIXTURE_PORT
    await workstation(settings, async (request,state) => {
      assert.deepEqual((await state()).enabled,[])
      assert.equal((await request(prefix + ids[0])).status,404)
      assert.equal(transactions.length,0)
    })
    await workstation({...settings,TERRA_AERIAL_MODE:'gateway'}, async (request,state,origin) => {
      const globe = '/terra/v1/datasets/globe/manifest'
      assert.equal(await (await request(globe)).text(),'globe')
      for (const tile of ['/terra/v1/imagery/blue-marble/0/0/0.jpg','/terra/v1/imagery/tianditu/img-c/0/0/0.jpg'])
        assert.equal((await request(tile)).status,200)
      assert.equal(transactions[0],globe)
      assert.equal(transactions.length,3)
      untrusted = true
      const blocked = await request(prefix + ids[0])
      assert.equal(blocked.status,502)
      assert(!(await blocked.text()).includes(secret))
      untrusted = false
      const headers = {cookie:secret,authorization:secret,'x-private':secret}
      let stream
      for (const id of ids) {
        const root = prefix + id, before = transactions.length
        assert.equal((await request(root,{headers:{origin:'http://other.invalid'}})).status,403)
        assert.equal((await request(root + '?private=1')).status,400)
        assert.equal((await request(root + '/1/0/0')).status,409)
        assert.equal(transactions.length,before)
        const descriptor = await request(root,{headers})
        assert.equal(descriptor.headers.get('set-cookie'),null)
        const text = await descriptor.text()
        assert(!text.includes(secret))
        assert.equal(JSON.parse(text).options.url,root + '/{z}/{x}/{y}')
        const first = await request(root + '/1/0/0',{headers})
        assert.equal(first.headers.get('x-terra-imagery-stream'),'2')
        assert.match(first.headers.get('cache-control'),/^private, max-age=/)
        assert(Number(first.headers.get('cache-control').split('=')[1]) <= 3540)
        assert.deepEqual(Buffer.from(await first.arrayBuffer()),image)
        assert.equal((await request(root + '/1/0/0')).status,200)
        const base = origin + root + '/'
        const received = []
        const transport = imageryStream({AbortController,setTimeout,clearTimeout,fetch:(url,opts) =>
          fetch(url,{...opts,headers:{...opts.headers,origin,...headers}})},base)
        stream = () => transport([base + '1/0/0',base + '1/1/1'],524288,
          (i,status,bytes,start,end,clock,retry) => received.push([i,status,bytes.length,clock,retry]))
        await stream().promise
        assert.deepEqual(received,[[1,429,0,1000,3000],[0,200,4,1000,undefined]])
        assert.deepEqual(transactions.slice(before),[root,root+'/1/0/0',root+'/1/0/0',root+'/batch'])
        const report = await state()
        assert.equal(report.perSource[id].images,3)
        assert.equal(report.perSource[id].rateLimited,1)
        assert.equal(report.imagery.perSource[id].batches,1)
        assert.equal(report.imagery.perSource[id].entries,0)
        assert(!JSON.stringify(report).includes(secret))
      }
      // The gateway restarted without the relay. Discover once and replay
      // the original GET or full batch only if the descriptor still agrees.
      const esri = prefix + ids[1], tile = esri + '/1/0/0', batch = esri + '/batch'
      conflicts = 1
      assert.equal((await request(tile,{headers})).status,200)
      assert.deepEqual(transactions.slice(-3),[tile,esri,tile])
      conflicts = 1
      await stream().promise
      assert.deepEqual(transactions.slice(-3),[batch,esri,batch])
      assert.equal((await state()).perSource[ids[1]].refreshes,2)
      conflicts = 2
      const conflict = await request(tile)
      assert.equal(conflict.status,409)
      assert.equal(await conflict.text(),'')
      assert.deepEqual(transactions.slice(-3),[tile,esri,tile])
      conflicts = 2
      await assert.rejects(stream().promise,/HTTP 409/)
      assert.deepEqual(transactions.slice(-3),[batch,esri,batch])
      for (const code of [401,409,429]) {
        conflicts = 1
        discoveryStatus = code
        const size = transactions.length
        const denied = await request(tile)
        assert.equal(denied.status,code)
        if (code === 429) assert.equal(denied.headers.get('retry-after'),'7')
        assert.equal(await denied.text(),'')
        assert.deepEqual(transactions.slice(size),[tile,esri])
      }
      discoveryStatus = 0
      // A joining batch and GET share discovery. Abandoning just the GET
      // must not cancel the batch or replay the abandoned GET.
      conflicts = 2
      pauseDiscovery = true
      const controller = new AbortController()
      const canceled = assert.rejects(request(tile,{signal:controller.signal}))
      await until(() => releaseDiscovery)
      const joined = stream(), start = transactions.length
      await until(() => transactions.length > start)
      controller.abort()
      await canceled
      await until(async () => (await state()).imagery.pending === 1)
      releaseDiscovery()
      await joined.promise
      assert.deepEqual(transactions.slice(-4),[tile,esri,batch,batch])
      // The final observer can cancel the underlying descriptor request.
      conflicts = 1
      const interrupted = stream(), drained = assert.rejects(interrupted.promise)
      await until(() => releaseDiscovery)
      interrupted.abort()
      await drained
      await until(() => !releaseDiscovery)
      assert.deepEqual(transactions.slice(-2),[batch,esri])
      pauseDiscovery = false
      corrupt = true
      await assert.rejects(stream().promise)
      hold = true
      const size = transactions.length, last = stream()
      const aborted = assert.rejects(last.promise)
      await until(() => transactions.length > size)
      last.abort()
      await aborted
      metadata = true
      const bing = prefix + ids[0]
      conflicts = 1
      assert.equal((await request(bing + '/1/0/0')).status,409)
      assert.equal((await request(bing + '/1/0/0')).status,409)
      assert.deepEqual(transactions.slice(-2),[bing + '/1/0/0',bing])
      const json = await (await request(bing)).text()
      assert(!json.includes(secret))
      assert.equal(JSON.parse(json).kind,'metadata')
      assert.equal((await request(bing + '/03')).status,200)
      assert.equal(transactions.at(-1),bing + '/03')
      await until(async () => {
        const o = await state()
        return !sockets.size && !o.activeRequests && !o.activeUpstreamRequests && !o.openSockets && !o.imagery.batches
      })
    })
  } finally {
    server.close()
    server.closeAllConnections()
  }
  console.log('Workstation routing, fixture isolation, gateway v2, 409 recovery, private cache and cancellation passed')
}
test().catch(error => { console.error(error); process.exitCode = 1 })
