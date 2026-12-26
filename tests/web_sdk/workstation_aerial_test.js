'use strict'

const assert = require('assert')
const {EventEmitter} = require('events')
const {workstationAerial, createAgent} = require('../../scripts/workstation_aerial')
const {createBingMapsImagerySource, createXyzImagerySource} = require('../../sdk/js/imagery/terra_imagery_adapter')

// Inject both the local template and the HTTPS client. No private files,
// credentials, sockets, upstream services or timers are used in these tests.
const secret = 'NOT_A_REAL_CREDENTIAL'
const bing = 'bing-aerial', esri = 'esri-world-imagery'
const app = "aerialPlain: 'http://t{0-3}.test.virtualearth.net/demo/{quadkey}?key=" + secret +
  "',\naerialLabels: 'https://{subdomain}.test.virtualearth.net/labels/{quadkey}'"
const picture = {status: 200, headers: {'content-type': 'image/jpeg', 'set-cookie': secret},
  data: Buffer.from([255,216,255,217])}
function json(body) {
  return {status: 200, headers: {}, data: Buffer.from(JSON.stringify(body))}
}
function setup(env = {}, read = () => app) {
  const calls = [], replies = []
  let closed = false
  const client = {async request(url, size, signal) {
    assert(!closed)
    assert.strictEqual(url.protocol, 'https:')
    calls.push({url, size, signal})
    const next = replies.shift()
    if (!next) throw Error(secret)
    return typeof next === 'function' ? next(signal) : next
  }, close() { closed = true }}
  const api = workstationAerial(env, new Set(), {client, read})
  const request = () => Object.assign(new EventEmitter(), {
    method: 'GET', socket: {remoteAddress: '::ffff:127.0.0.1', localPort: 18766},
    headers: {host: '127.0.0.1:18766', 'sec-fetch-site': 'same-origin', referer: 'http://127.0.0.1:18766/demo/globe/'}
  })
  async function get(route, changes = {}, onStart) {
    const req = Object.assign(request(), {url: api.root + route}, changes)
    const res = Object.assign(new EventEmitter(), {
      writeHead(status, headers) { this.status = status; this.headers = headers; this.headersSent = true },
      end(body) { this.body = body }
    })
    const job = api.handle(req, res)
    if (onStart) onStart(req, res)
    await job
    assert(!JSON.stringify(res.headers).includes(secret))
    assert(!String(res.body).includes(secret))
    assert.strictEqual(req.listenerCount('aborted'), 0)
    assert.strictEqual(res.listenerCount('close'), 0)
    return res
  }
  async function done() {
    const status = JSON.parse((await get('status')).body)
    assert.strictEqual(status.activeRequests, 0)
    assert.strictEqual(status.openSockets, 0)
    api.close(); assert(closed)
  }
  return {api, get, calls, replies, request, done}
}

async function isolation() {
  for (const proxy of ['https://bad.invalid', 'http://127.0.0.1/path', 'http://localhost.evil.invalid',
    'http://user:password@127.0.0.1', 'http://127.0.0.1/?key=' + secret, 'bad ' + secret]) {
    const config = {TERRA_BING_HTTPS_PROXY: proxy}
    assert.throws(() => createAgent(bing, config), /^Error: Expected a local Bing CONNECT proxy/)
    createAgent(esri, config).destroy()
  }
  if (typeof require('http').setGlobalProxyFromEnv === 'function')
    createAgent(bing, {TERRA_BING_HTTPS_PROXY: 'http://127.0.0.1:11111'}).destroy()
  const disabled = setup({BING_MAPS_KEY: secret}, () => assert.fail('No implicit local discovery'))
  assert.strictEqual((await disabled.get(bing)).status, 404)
  assert.deepStrictEqual(disabled.api.options(disabled.request()), [])
  await disabled.done()

  const t = setup({TERRA_LOCAL_BING: 'powermap'})
  assert.deepStrictEqual(t.api.options(t.request()), [bing])
  for (const headers of [
    {host: 'attacker.invalid:18766'}, {origin: 'null'}, {origin: 'http://localhost:18766'},
    {'sec-fetch-site': 'cross-site'}, {referer: 'http://127.0.0.1:18766.attacker.invalid/'}
  ]) assert.strictEqual((await t.get(bing, {headers: {...t.request().headers, ...headers}})).status, 403)
  const socket = {remoteAddress: '192.0.2.1', localPort: 18766}
  assert.strictEqual((await t.get(bing, {socket})).status, 403)
  assert.strictEqual((await t.get(bing, {method: 'POST'})).status, 405)
  assert.strictEqual((await t.get(bing + '/1/0/0')).status, 409)
  assert.strictEqual((await t.get(esri)).status, 404)
  const profile = JSON.parse((await t.get(bing)).body)
  assert.strictEqual(profile.kind, 'local-template')
  const source = createXyzImagerySource(profile.options)
  assert.strictEqual(source.resolveTile({level: 9, matrix: 10, column: 843, row: 388}),
    t.api.root + bing + '/10/843/388')
  for (const route of ['1/0/2','1/2/0','-1/2/0','0/0/0','20/0/0','1/0/0?url=https://attacker.invalid',
    '10/0/0/extra','10/0/','00/00/00','213','../../host'])
    assert((await t.get(bing + '/' + route)).status >= 400, route)
  assert.strictEqual(t.calls.length, 0)
  t.replies.push(picture)
  const tile = await t.get(bing + '/10/843/388')
  assert.strictEqual(tile.status, 200)
  assert.deepStrictEqual(tile.body, picture.data)
  assert.strictEqual(tile.headers['Cache-Control'], 'no-store')
  assert.strictEqual(t.calls[0].url.hostname, 't1.test.virtualearth.net')
  assert.strictEqual(t.calls[0].url.pathname, '/demo/1321001211')
  assert.strictEqual(t.calls[0].size, 512 * 1024)
  const counts = JSON.parse((await t.get('status')).body).perSource[bing]
  assert.deepStrictEqual([counts.discovery, counts.tiles, counts.images, counts.bytes], [1, 1, 1, picture.data.length])
  await t.done()
  const labels = setup({TERRA_LOCAL_BING: 'powermap', TERRA_BING_LABELS: '1'})
  await labels.get(bing)
  labels.replies.push(picture)
  await labels.get(bing + '/3/3/5')
  assert.strictEqual(labels.calls[0].url.hostname, 't3.test.virtualearth.net')
  assert.strictEqual(labels.calls[0].url.pathname, '/labels/213')
  await labels.done()
  const blocked = setup({TERRA_LOCAL_BING: 'powermap'}, () => app.replace('test.virtualearth.net','attacker.invalid'))
  assert.strictEqual((await blocked.get(bing)).status, 502)
  assert.strictEqual(blocked.calls.length, 0)
  await blocked.done()
}

async function discovery() {
  const t = setup({TERRA_LOCAL_BING: 'metadata', BING_MAPS_KEY: secret,
    TERRA_ESRI_MAPSERVER: 'https://test.arcgis.com/demo/MapServer', TERRA_ESRI_TOKEN: secret})
  t.replies.push(json({statusCode: 200, copyright: 'Test', traceId: secret, resourceSets: [{
    resources: [{imageUrl: 'https://{subdomain}.test.virtualearth.net/aerial/{quadkey}?key=' + secret,
      imageUrlSubdomains: ['a','b'], imageWidth: 256, imageHeight: 256, zoomMin: 1, zoomMax: 19,
      imageryProviders: [{attribution: 'Provider', coverageAreas: [
        {bbox: [-90,-180,90,180], zoomMin: 1, zoomMax: 19, debug: secret}
      ]}]}]
  }]}))
  const air = JSON.parse((await t.get(bing)).body)
  assert.strictEqual(air.kind, 'metadata')
  assert.strictEqual(t.calls[0].url.searchParams.get('key'), secret)
  assert.strictEqual(t.calls[0].size, 1024 * 1024)
  const source = await createBingMapsImagerySource(air.options)
  assert.strictEqual(source.resolveTile({level: 2, matrix: 3, column: 3, row: 5}), t.api.root + bing + '/213')
  assert.deepStrictEqual(source.getAttributions([{level: 0, row: 0, column: 0}]), ['Test','Provider'])
  t.replies.push({status: 200, headers: {'x-ve-tile-info': 'no-tile'}, data: Buffer.from(secret)})
  const missing = await t.get(bing + '/213')
  assert.strictEqual(missing.headers['X-VE-Tile-Info'], 'no-tile')
  assert.strictEqual(t.calls[1].url.pathname, '/aerial/213')
  t.replies.push(json({tileInfo: {rows: 256, cols: 256, spatialReference: {wkid: 102100},
    lods: [{level: 0}, {level: 1}, {level: 2}]}, copyrightText: 'Imagery credits', name: secret}))
  const world = JSON.parse((await t.get(esri)).body)
  assert.strictEqual(world.options.maximumLevel, 2)
  assert.strictEqual(world.options.attribution, 'Imagery credits')
  assert.strictEqual((await t.get(esri + '/3/0/0')).status, 400)
  t.replies.push({status: 200, headers: {'blank-tile': 'true'}, data: Buffer.from(secret)})
  const blank = await t.get(esri + '/2/1/3')
  assert.strictEqual(blank.headers['Blank-Tile'], 'true')
  assert.strictEqual(t.calls[3].url.pathname, '/demo/MapServer/tile/2/3/1')
  assert.strictEqual(t.calls[3].url.searchParams.get('blankTile'), 'false')
  assert.strictEqual(t.calls[3].url.searchParams.get('token'), secret)
  for (const status of [200, 302, 401, 403, 404, 429, 503]) {
    t.replies.push({status, headers: {'retry-after': '3', 'content-type': 'text/html'}, data: Buffer.from(secret)})
    const reply = await t.get(esri + '/2/1/3')
    assert.strictEqual(reply.status, status < 400 ? 502 : status)
    if (status === 429) assert.strictEqual(reply.headers['Retry-After'], '3')
  }
  t.replies.push(signal => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(Error(secret)))
  }))
  await t.get(esri + '/1/0/1', {}, (req, res) => res.emit('close'))
  assert(t.calls[t.calls.length - 1].signal.aborted)
  const status = JSON.parse((await t.get('status')).body)
  const counts = status.perSource[esri]
  assert.strictEqual(status.activeUpstreamRequests, 0)
  assert.deepStrictEqual([counts.denied, counts.rateLimited, counts.missing, counts.cancelled], [2, 1, 2, 1])
  t.replies.push(json({error: {code: 498, message: secret}}), json({statusCode: 403, errorDetails: [secret]}),
    {status: 429, headers: {}, data: Buffer.from(secret)})
  assert.strictEqual((await t.get(esri)).status, 401)
  assert.strictEqual((await t.get(bing)).status, 403)
  assert.strictEqual((await t.get(bing)).status, 429)
  await t.done()
}

async function main() {
  await isolation()
  await discovery()
  console.log('Workstation imagery isolation, authorized descriptors, tile routing and cancellation passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
