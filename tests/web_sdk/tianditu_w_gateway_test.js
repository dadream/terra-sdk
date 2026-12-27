'use strict'

// Two real HTTP gateways on loopback. Only the external WMTS client is a
// fixture. Nothing in this test can dial a provider or use a host secret.
const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const {once} = require('node:events')
const fs = require('node:fs/promises')
const http = require('node:http')
const path = require('node:path')
const {setTimeout: wait} = require('node:timers/promises')
const {imageryGateway, providerType, contentType} = require('../../scripts/workstation_imagery')
const {imageryStream} = require('../../adapters/browser/imagery_stream')

const route = '/terra/v1/imagery/tianditu/img-w/', id = 'tianditu-img-w'
const secret = 'fixture-wmts-private'
const root = path.resolve(__dirname, '../..')

async function test() {
  const output = path.join(root, 'viewer_verify_output')
  execFileSync('mountpoint',['-q',output])
  await fs.readdir(output)
  const image = await fs.readFile(path.join(root,
    'testdata/datasets/ps_1k/reference/texture/00/0000/0000/0000/0000.jpg'))
  const dir = await fs.mkdtemp(path.join(output,'img-w-'))
  const outstanding = new Set(), calls = [], servers = [], gateways = []
  let cancelled = false, stopped = false
  const tiandituClient = {close() { stopped = true }, async request(url, max, signal, source) {
    const query = url.searchParams
    assert.equal(source,id)
    assert.equal(max,524288)
    assert.match(url.origin,/^https:\/\/t[0-7]\.tianditu\.gov\.cn$/)
    assert.equal(url.pathname,'/img_w/wmts')
    assert.equal(query.get('tk'),secret)
    assert.equal(query.get('TILEMATRIXSET'),'w')
    assert.equal(query.get('LAYER'),'img')
    const zxy = ['TILEMATRIX','TILECOL','TILEROW'].map(key => query.get(key)).join('/')
    calls.push(zxy)
    if (zxy === '3/1/4') return {status:429,headers:{'retry-after':'7'}}
    if (zxy === '3/2/4') return {status:404,headers:{}}
    if (zxy === '3/3/4') return {status:302,headers:{location:'https://other.invalid/?tk=' + secret}}
    if (zxy === '3/4/4') return {status:200,headers:{'content-type':'application/xml'},data:Buffer.from(secret)}
    if (zxy === '3/5/4') {
      await once(signal,'abort')
      cancelled = true
      throw Error('Cancelled')
    }
    await wait(10)
    const cookies = ['HWWAFSESID=' + secret, 'HWWAFSESTIME=1234']
    if (zxy === '3/7/4') cookies.push('session=' + secret)
    return {status:200,data:image,headers:{'content-type':'image/jpg; charset=binary',
      'set-cookie':cookies,
      'cache-control':zxy === '3/6/4' ? 'no-store' : zxy === '3/7/3' ? 'private, max-age=3600' : 'max-age=432000'}}
  }}
  async function host(upstream, opts) {
    const gateway = imageryGateway(upstream,outstanding,24,opts)
    gateways.push(gateway)
    const server = http.createServer((req,res) => gateway.handle(req,res))
    servers.push(server)
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    return 'http://127.0.0.1:' + server.address().port
  }
  try {
    const env = {TERRA_IMAGERY_PUBLIC_ORIGIN:'http://127.0.0.1',TIANDITU_TOKEN:secret,
      TERRA_IMAGERY_CACHE_DIR:dir, TERRA_IMAGERY_TTL_SECONDS_TIANDITU_W:'180'}
    const upstream = await host('http://127.0.0.1:1',{env,tiandituClient})
    const local = await host(upstream,{env:{TIANDITU_TOKEN:'ignored'},tiandituClient:{request:assert.fail}})
    const missing = await host('http://127.0.0.1:1',{env:{TERRA_IMAGERY_PUBLIC_ORIGIN:'http://127.0.0.1'},
      tiandituClient:{request:assert.fail,close() {}}})
    assert.equal((await fetch(missing + route + '1/0/0.jpg')).status,503)
    for (const origin of [upstream,local]) {
      const base = origin + route
      for (const [grid,epsg] of [['c',4490],['w',3857]]) {
        const name = 'tianditu-img-' + grid
        const info = await (await fetch(origin + '/terra/v1/imagery/' + name + '/manifest')).json()
        assert.equal(info.srs,'EPSG:' + epsg)
        assert.equal(info.id,name)
        assert.equal(info.url_level_offset,grid === 'w' ? 1 : 0)
        const prefix = origin === local ? origin : env.TERRA_IMAGERY_PUBLIC_ORIGIN
        assert.equal(info.url_template,prefix + '/terra/v1/imagery/tianditu/img-' + grid + '/{z}/{x}/{y}.jpg')
      }
      const post = (values, type = providerType, requestOrigin = origin) => {
        const body = Buffer.alloc(values.length * 4)
        values.forEach((v,i) => body.writeUInt32LE(v,i * 4))
        return fetch(base + 'batch',{method:'POST',body,headers:{origin:requestOrigin,'content-type':type}})
      }
      for (const invalid of ['1/0/0','01/0/0.jpg','0/0/0.jpg','1/2/0.jpg','2/0/4.jpg','19/0/0.jpg',
        '1/0/0.jpg?tk=invalid','1/0/0.jpg?url=https://other.invalid'])
        assert.equal((await fetch(base + invalid)).status,400)
      for (const invalid of [[0,0,0],[1,2,0],[1,0,2],[19,2,3],[1,0,0,1,0,0]])
        assert.equal((await post(invalid)).status,400)
      assert.equal((await post([1,0,0],contentType)).status,403)
      assert.equal((await post([1,0,0],providerType,'https://other.invalid')).status,403)
    }
    assert.deepEqual(calls,[])
    const base = local + route
    const tiles = await Promise.all([1,2].map(() => fetch(base + '1/1/0.jpg')))
    for (const res of tiles) {
      assert.equal(res.headers.get('x-terra-imagery-stream'),'2')
      assert.match(res.headers.get('cache-control'),/^public, max-age=/)
      assert.equal(res.headers.get('content-type'),'image/jpeg')
      assert.equal(res.headers.get('set-cookie'),null)
      assert(!JSON.stringify([...res.headers]).includes(secret))
      assert.deepEqual(Buffer.from(await res.arrayBuffer()),image)
    }
    assert.deepEqual(calls,['1/1/0'])
    const head = await fetch(base + '1/1/0.jpg',{method:'HEAD'})
    assert.equal(head.headers.get('x-terra-cache'),'memory')
    assert.equal((await head.arrayBuffer()).byteLength,0)
    const results = []
    const send = imageryStream({AbortController,setTimeout,clearTimeout,fetch:(url,opts) =>
      fetch(url,{...opts,headers:{...opts.headers,origin:local}})},base)
    const batch = paths => send(paths.map(key => base + key + '.jpg'),524288,
      (i,status,data,start,end,clock,retry) => results[i] = [status,data.length,retry])
    await batch(['1/1/0','18/262143/262143','3/1/4','3/2/4','3/3/4','3/4/4']).promise
    assert.deepEqual(results, [[200,image.length,undefined],[200,image.length,undefined],
      [429,0,7000],[404,0,undefined],[502,0,undefined],[502,0,undefined]])
    assert.equal(calls.filter(key => key === '1/1/0').length,1)
    assert(calls.includes('18/262143/262143'))
    assert.equal(gateways[1].stats.perSource[id].batches,1)
    for (const gateway of gateways.slice(0,2)) {
      assert.equal(gateway.stats.perSource[id].entries,2)
      assert.equal(gateway.stats.perSource['tianditu-img-c'].entries,0)
      assert(!JSON.stringify(gateway.stats).includes(secret))
    }
    const files = await fs.readdir(path.join(dir,'TIANDITU_W'))
    assert.equal(files.length,2)
    assert(files.every(name => !name.includes(secret)))
    for (const key of ['3/6/4','3/7/4','3/7/3']) {
      for (let i=0; i<2; ++i) {
        const response = await fetch(base + key + '.jpg')
        assert.equal(response.status,200)
        assert.equal(response.headers.get('cache-control'),'no-store')
        assert.equal(response.headers.get('set-cookie'),null)
        await response.arrayBuffer()
      }
      assert.equal(calls.filter(value => value === key).length,2)
    }
    const last = batch(['3/5/4']), error = assert.rejects(last.promise)
    for (let i=0; i<200 && !calls.includes('3/5/4'); ++i) await wait(10)
    last.abort()
    await error
    for (let i=0; i<200 && (!cancelled || outstanding.size); ++i) await wait(10)
    assert(cancelled)
    assert.equal(outstanding.size,0)
  } finally {
    await Promise.all(gateways.map(g => g.close()))
    for (const server of servers) {
      const done = once(server,'close')
      server.close()
      server.closeAllConnections()
      await done
    }
    await fs.rm(dir,{recursive:true,force:true})
  }
  assert(stopped)
  console.log('Tianditu W matrices, v2 status, two-hop cache, credentials and cancellation passed')
}
test().catch(error => { console.error(error); process.exitCode = 1 })
