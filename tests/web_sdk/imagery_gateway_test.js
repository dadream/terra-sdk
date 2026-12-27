'use strict'

// No remote hosts: geodetic bytes come from a loopback fixture, provider
// metadata and HTTPS images come from an injected client.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const http = require('node:http')
const {EventEmitter, once} = require('node:events')
const {execFileSync} = require('node:child_process')
const {setTimeout: wait} = require('node:timers/promises')
const {workstationAerial} = require('../../scripts/workstation_aerial')
const {imageryGateway, providerType} = require('../../scripts/workstation_imagery')
const {tileCache, lifetime} = require('../../scripts/imagery_tile_cache')
const {enableImageryStream} = require('../../adapters/browser/imagery_stream')
const {createBrowserTransport} = require('../../adapters/browser/transport')
const {providerTransport} = require('../../sdk/js/imagery/provider_transport')

const secret = 'sentinel-private-key'
const image = require('node:fs').readFileSync(path.resolve(__dirname,
  '../../testdata/datasets/ps_1k/reference/texture/00/0000/0000/0000/0000.jpg'))
const fresh = {'cache-control':'public, max-age=3600','content-type':'image/jpeg'}
const tile = {status:200, type:'image/jpeg', data:image, headers:fresh}
async function listen(server) {
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  return 'http://127.0.0.1:' + server.address().port
}
async function close(server) {
  if (!server.listening) return
  const stop = once(server,'close')
  server.close()
  server.closeAllConnections()
  await stop
}

async function cacheBehavior(dir) {
  const id = 'bing-aerial', url = 'https://example.invalid/tile?key=' + secret
  const persistent = {TERRA_IMAGERY_CACHE_DIR:dir}
  const age = headers => lifetime(headers, 60, Date.now())
  for (const flag of ['private','no-cache','no-store','max-age=0','s-maxage=0'])
    assert.equal(age({'cache-control':'max-age=100, ' + flag}),0)
  assert.equal(age({}),0)
  assert.equal(age({...fresh,vary:'Cookie'}),0)
  assert.equal(age({...fresh,'set-cookie':secret}),0)
  assert.equal(age({'cache-control':'max-age=300, s-maxage=45',age:'10'}),35)
  const first = tileCache(persistent)
  const ctl = new AbortController(), other = new AbortController()
  let release, signal
  const one = first.read(id,url,s => { signal = s; return new Promise(r => { release = r }) },ctl.signal)
  const two = first.read(id,url,assert.fail,other.signal)
  ctl.abort()
  assert.equal((await one).status,499)
  for (let i = 0; i < 200 && !release; ++i) await wait(10)
  assert.equal(signal?.aborted,false)
  release(tile)
  assert.equal((await two).cache,'miss')
  assert.equal((await first.read(id,url,assert.fail,other.signal)).cache,'memory')
  assert.equal(first.stats[id].joined,1)
  await first.close()
  const files = await fs.readdir(path.join(dir,'BING'))
  assert.equal(files.length,1)
  assert(!files[0].includes(secret))
  const file = path.join(dir,'BING',files[0])
  assert.deepEqual(await fs.readFile(file),image)
  const warm = tileCache(persistent)
  assert.equal((await warm.read(id,url,assert.fail,other.signal)).cache,'disk')
  assert.equal(warm.stats[id].diskHits,1)
  assert.equal(warm.stats[id].diskErrors,0)
  await warm.close()
  await fs.writeFile(file,Buffer.from([255,216,255,218]))
  const again = tileCache(persistent)
  assert.equal((await again.read(id,url,async () => tile,other.signal)).cache,'miss')
  assert.equal(again.stats[id].diskErrors,1)
  assert.equal((await again.read(id,url + '2',async () => tile,other.signal)).cache,'miss')
  await again.close()

  let fetches = 0
  const memory = tileCache({TERRA_IMAGERY_MEMORY_MIB:'1', TERRA_IMAGERY_TTL_SECONDS_BLUE_MARBLE:'0'})
  const cap = Math.floor(1048576 / image.length)
  for (let key = 0; key <= cap; ++key)
    await memory.read(id,key,async () => { ++fetches; return tile },other.signal)
  for (const key of [cap,0]) await memory.read(id,key,async () => { ++fetches; return tile },other.signal)
  assert.equal(fetches,cap + 2)
  assert.equal(memory.stats[id].bytes,cap * image.length)
  for (const bad of [image.subarray(0,-2),Buffer.from([255,216,255,217])]) {
    const res = await memory.read(id,'bad',async () => ({...tile,data:bad}),other.signal)
    assert.equal(res.status,502)
    assert(res.invalid)
  }
  for (const headers of [fresh,{'cache-control':'max-age=60, private'}]) {
    const source = headers === fresh ? 'blue-marble' : id
    for (let i = 0; i < 2; ++i)
      await memory.read(source,'y',async () => { ++fetches; return {...tile,headers} },other.signal)
  }
  assert.equal(fetches,cap + 6)
  const cancel = new AbortController()
  let aborted = false
  const job = memory.read(id,'cancel',s => new Promise(resolve => {
    s.addEventListener('abort', () => { aborted = true; resolve(tile) })
  }),cancel.signal)
  cancel.abort()
  assert.equal((await job).status,499)
  assert(aborted)
  await memory.close()
}

async function bingModeIsolation() {
  const cache = tileCache(), host = 'gateway.example.invalid', id = 'bing-aerial'
  let requests = 0
  const client = {close() {}, async request(target) {
    ++requests
    if (target.pathname.includes('/Metadata/')) return {status:403, data:Buffer.from(secret)}
    return tile
  }}
  // Share one cache across independent deployments and a rollback.
  async function open(generation, key) {
    const api = workstationAerial({TERRA_IMAGERY_PUBLIC_ORIGIN:'https://' + host,
      TERRA_BING_AERIAL_GENERATION:generation, BING_MAPS_KEY:key}, new Set(), {client,read:assert.fail})
    try {
      const req = Object.assign(new EventEmitter(), {method:'GET',headers:{host},url:api.root + id})
      const res = Object.assign(new EventEmitter(), {
        writeHead(status) { this.status = status }, end(body) { this.body = body }
      })
      await api.handle(req,res)
      assert(!res.body.includes(secret))
      const job = api.prepare(id,[1,0,0])
      if (key) {
        assert.equal(res.status,403)
        assert.equal(job.status,409)
        return
      }
      assert.equal(res.status,200)
      return (await job.run(new AbortController().signal,cache)).cache
    } finally { api.close() }
  }
  try {
    assert.equal(await open('1'),'miss')
    assert.equal(await open('2'),'miss')
    assert.equal(await open('1'),'memory')
    await open('1',secret)
    assert.equal(requests,3)
  } finally { await cache.close() }
}

async function fixedAerialBehavior() {
  const id = 'bing-aerial', generation = '987654321', pending = new Set(), calls = []
  const tools = {read:assert.fail, client:{close() {}, async request(target) {
    calls.push(target)
    return tile
  }}}
  let gateway, aerial
  const server = http.createServer((req,res) => gateway.accepts(req)
    ? gateway.handle(req,res) : aerial.handle(req,res))
  try {
    const origin = await listen(server)
    const env = {TERRA_IMAGERY_PUBLIC_ORIGIN:origin, TERRA_BING_AERIAL_GENERATION:generation,
      TERRA_LOCAL_BING:'powermap', TERRA_BING_HTTPS_PROXY:'invalid', TERRA_BING_LABELS:'1',
      TERRA_BING_MAX_LEVEL:'4', TERRA_BING_ATTRIBUTION:secret, TERRA_ESRI_TOKEN:secret}
    for (const invalid of ['0','012','-1','1.2',' 2','3\n','1234567890','123&token=' + secret,'https://example.invalid'])
      assert.throws(() => workstationAerial({...env, TERRA_BING_AERIAL_GENERATION:invalid}, pending, tools),
        {message:'Invalid Bing Aerial generation'})
    const local = workstationAerial({TERRA_BING_AERIAL_GENERATION:generation}, pending, tools)
    assert.equal(local.prepare(id,[1,0,0]).status,404)
    local.close()
    aerial = workstationAerial(env, pending, tools)
    gateway = imageryGateway(origin,pending,8,{aerial,env})
    const base = origin + aerial.root + id
    const descriptor = await fetch(base)
    assert.equal(descriptor.status,200)
    assert.equal(descriptor.headers.get('cache-control'),'no-store')
    assert.deepEqual(await descriptor.json(), {kind:'xyz', options:{id, projection:'EPSG:3857',
      url:aerial.root + id + '/{z}/{x}/{y}', minimumLevel:1, maximumLevel:19, tileSize:256,
      attribution:'© Microsoft Bing'}})
    assert.equal(calls.length,0)
    const headers = {origin, 'content-type':providerType}
    const post = body => fetch(base + '/batch',{method:'POST',headers,body})
    for (const suffix of ['/0','/0/0/0','/20/1/2','/1/0/0?src=bad'])
      assert.equal((await fetch(base + suffix)).status,400)
    for (const values of [[0,0,0],[1,2,0],[1,0,2],[20,0,0]]) {
      const record = Buffer.alloc(12)
      values.forEach((v,i) => record.writeUInt32LE(v,i * 4))
      assert.equal((await post(record)).status,400)
    }
    assert.equal(calls.length,0)
    const root = await fetch(base + '/1/0/0')
    assert.equal(root.headers.get('x-terra-imagery-stream'),'2')
    assert.equal(root.headers.get('x-terra-cache'),'miss')
    assert.equal((await root.arrayBuffer()).byteLength,image.length)
    const body = Buffer.alloc(12 * 6)
    const tiles = [[1,0,0],[1,1,0],[1,0,1],[1,1,1],[3,3,5],[19,524287,0]]
    tiles.flat().forEach((v,i) => body.writeUInt32LE(v,i * 4))
    const stream = await post(body)
    assert.equal(stream.status,200)
    assert.equal(stream.headers.get('content-type'),providerType)
    assert.equal((await stream.arrayBuffer()).byteLength,tiles.length * (20 + image.length))
    assert.equal(gateway.stats.perSource[id].memoryHits,1)
    assert.equal(calls.length,tiles.length)
    const expected = new Set(['0','1','2','3','213','1'.repeat(19)])
    for (const target of calls) {
      const key = /^\/tiles\/a([0-3]+)\.jpeg$/.exec(target.pathname)?.[1]
      assert(expected.delete(key))
      assert(target.protocol === 'https:' && target.hostname === 'ecn.t' + key.at(-1) + '.tiles.virtualearth.net')
      assert(!target.username && !target.password && !target.port && !target.hash)
      assert(target.search === '?g=' + generation)
    }
    assert(!expected.size)
  } finally {
    await gateway?.close()
    aerial?.close()
    await close(server)
    assert.equal(pending.size,0)
  }
}

async function gatewayBehavior() {
  const calls = [], json = body => ({status:200,data:Buffer.from(JSON.stringify(body))})
  const client = {close() {}, async request(url) {
    calls.push(url.pathname)
    if (url.pathname.includes('/Metadata/')) return json({
      copyright:'Test',resourceSets:[{resources:[{imageUrl:'https://t0.test.virtualearth.net/{quadkey}?key=' + secret,
        imageWidth:256,imageHeight:256,zoomMin:1,zoomMax:18}]}]
    })
    if (url.pathname === '/MapServer') return json({copyrightText:'Test 2',
      tileInfo:{rows:256,cols:256,spatialReference:{wkid:3857},lods:[0,1,2,3,4].map(level => ({level}))}})
    if (url.pathname === '/103') return {...tile,headers:{...fresh,'x-ve-tile-info':'no-tile'}}
    if (url.pathname === '/MapServer/tile/3/1/2') return {...tile,headers:{...fresh,'blank-tile':'true'}}
    if (url.pathname === '/MapServer/tile/3/1/3') return {status:429,headers:{'retry-after':'3'}, data:Buffer.alloc(0)}
    if (url.pathname === '/MapServer/tile/3/1/4') return {status:503,headers:{}, data:Buffer.alloc(0)}
    return tile
  }}
  const upstream = http.createServer((req,res) => {
    calls.push(req.url)
    res.writeHead(200,fresh)
    res.end(image)
  })
  let gateway,aerial
  const pending = new Set()
  const server = http.createServer((req,res) => {
    if (gateway.accepts(req)) return gateway.handle(req,res)
    return aerial.handle(req,res)
  })
  try {
    const src = await listen(upstream), origin = await listen(server)
    const env = {TERRA_IMAGERY_PUBLIC_ORIGIN:origin, TERRA_LOCAL_BING:'powermap', BING_MAPS_KEY:secret,
      TERRA_BING_HTTPS_PROXY:'invalid', TERRA_ESRI_MAPSERVER:'https://test.arcgis.com/MapServer', TERRA_ESRI_TOKEN:secret}
    const disallowed = workstationAerial({...env,BING_MAPS_KEY:''},pending,{client,read:assert.fail})
    assert.deepEqual(disallowed.options({headers:{host:new URL(origin).host}}),['esri-world-imagery'])
    disallowed.close()
    aerial = workstationAerial({...env,TERRA_BING_AERIAL_GENERATION:'1'},pending,{client,read:assert.fail})
    gateway = imageryGateway(src,pending,16,{aerial})
    assert.equal((await fetch(origin + '/__local/imagery/status')).status,404)
    assert.equal((await fetch(origin + aerial.root + 'status')).status,404)
    const air = aerial.root + 'bing-aerial', world = aerial.root + 'esri-world-imagery'
    for (const name of [air,world]) {
      assert.equal((await fetch(origin + name,{headers:{origin:'https://other.invalid'}})).status,403)
      const reply = await fetch(origin + name)
      const body = await reply.text()
      assert.equal(reply.status,200)
      assert(body.includes(name) && !body.includes(secret) && !body.includes('__local'))
    }
    assert.equal((await fetch(origin + air + '/10/0/0')).status,400)
    assert.equal((await fetch(origin + world + '/0/0/2')).status,400)
    assert.equal((await fetch(origin + world + '/1/1/0?u=bad')).status,400)
    const requests = []
    const platform = {AbortController,setTimeout,clearTimeout,fetch:(url,opts) => {
      requests.push({url,method:opts.method})
      return fetch(new URL(url,origin),{...opts,headers:{...opts.headers,origin}})
    }}
    const transport = createBrowserTransport(platform)
    enableImageryStream(transport, platform, origin, {})
    const metrics = {imageNoTile:0,imageRateLimits:0,imageServerErrors:0,imageRetries:0}
    const tasks = {nowMs:() => performance.now(),platform:{setTimer:setTimeout,clearTimer:clearTimeout}}
    const providers = providerTransport(transport,tasks,metrics)
    const blue = origin + '/terra/v1/imagery/blue-marble/'
    const tdt = origin + '/terra/v1/imagery/tianditu/img-c/'
    for (const [base,root,rows] of [[blue,'0/0/0.jpg',['2/1/0.jpg','2/2/1.jpg']],
      [tdt,'0/1/0.jpg',['2/1/0.jpg','2/2/1.jpg']],[air + '/','0',['01','103']],
      [world + '/','0/0/0',['2/1/1','3/2/1']]]) {
      const provider = base.startsWith('/'), t = provider ? providers : transport
      assert(!t.canBatch?.(base + root))
      const reply = await t.fetch(base + root,{maxBytes:image.length}).promise
      assert.equal(reply.status,200)
      assert(reply.headers.etag)
      assert.equal(reply.headers['cross-origin-resource-policy'],provider ? 'same-origin' : 'cross-origin')
      assert(reply.headers['cache-control'].startsWith(provider ? 'private,' : 'public,'))
      assert(t.canBatch(base + root))
      const urls = rows.map(p => base + p)
      const n = calls.length
      for (let pass = 0; pass < 2; ++pass) {
        const values = []
        await t.fetchBatch(urls,image.length,(i,status,data) => {
          values[i] = [status,data.length]
        }).promise
        assert.deepEqual(values,[[200,image.length],provider ? [410,0] : [200,image.length]])
        assert.equal(calls.length,n + 2 + (provider ? pass : 0))
      }
      const single = await t.fetch(urls[0],{maxBytes:image.length}).promise
      assert.equal(single.headers['x-terra-cache'],'memory')
      const before = calls.length
      const check = await fetch(new URL(urls[0],origin), {headers:{'if-none-match':single.headers.etag,
        'cache-control':'max-age=0'}})
      assert.equal(check.status,304)
      assert.equal(calls.length,before)
      const bypass = await fetch(new URL(urls[0],origin), {cache:'no-store'})
      assert.equal(bypass.status,200)
      assert.equal((await bypass.arrayBuffer()).byteLength,image.length)
      assert.equal(bypass.headers.get('cache-control'),'no-store')
      assert.equal(calls.length,before + 1)
    }
    // A workstation using the public gateway as its geodetic upstream
    // negotiates a fresh stream locally and inherits the remaining TTL.
    const local = imageryGateway(origin,pending)
    const proxy = http.createServer((req,res) => local.handle(req,res))
    try {
      const prefix = await listen(proxy)
      const before = calls.length
      for (const path of ['tianditu/img-c/02/0001/00','blue-marble/2/1/0.jpg']) {
        for (const layer of ['miss','memory']) {
          const reply = await fetch(prefix + '/terra/v1/imagery/' + path)
          assert.equal(reply.status,200)
          assert.equal(reply.headers.get('x-terra-imagery-stream'),'1')
          assert.equal(reply.headers.get('x-terra-cache'),layer)
          assert.equal((await reply.arrayBuffer()).byteLength,image.length)
        }
      }
      assert.equal(calls.length,before)
    } finally {
      await local.close()
      await close(proxy)
    }
    assert.equal(metrics.imageNoTile,4)
    assert.equal(requests.filter(r => r.method === 'POST').length,8)
    assert.throws(() => transport.fetchBatch([air + '/1',world + '/1/0/0'],512,assert.fail),/coordinates/)
    const statuses = []
    await providers.fetchBatch([world + '/3/3/1'],image.length,(_,s) => statuses.push(s)).promise
    assert.deepEqual(statuses,[429])
    assert(!providers.canBatch(world + '/3/2/0'))
    const n = calls.length
    assert.equal((await providers.fetch(world + '/2/1/1',{maxBytes:image.length}).promise).status,429)
    assert.equal(calls.length,n)
    const other = providerTransport(transport,tasks,metrics)
    const failed = world + '/3/4/1'
    await other.fetchBatch([failed],image.length,(_,s) => statuses.push(s)).promise
    assert.deepEqual(statuses,[429,undefined])
    assert.equal((await other.fetch(failed,{maxBytes:image.length}).promise).status,503)
    assert.equal(metrics.imageRetries,1)
    const blocked = await fetch(origin + world + '/batch',{method:'POST',body:Buffer.alloc(12),
      headers:{origin:'https://other.invalid','content-type':providerType}})
    assert.equal(blocked.status,403)
    assert.equal(gateway.stats.active,0)
    assert(!JSON.stringify(gateway.stats).includes(secret))
  } finally {
    await gateway?.close()
    aerial?.close()
    await Promise.all([close(server),close(upstream)])
    assert.equal(pending.size,0)
  }
}

async function main() {
  const output = path.resolve(__dirname,'../../viewer_verify_output')
  execFileSync('mountpoint',['-q',output])
  await fs.readdir(output)
  const dir = await fs.mkdtemp(path.join(output,'imagery-gateway-'))
  try {
    await cacheBehavior(dir)
    await bingModeIsolation()
    await fixedAerialBehavior()
    await gatewayBehavior()
  } finally {
    await fs.rm(dir,{recursive:true,force:true})
  }
  console.log('Four-source streaming, Bing discovery and fixed generation, cache isolation, disk integrity, dedup, placeholders and retry passed')
}
main().catch(e => { console.error(e); process.exitCode = 1 })
