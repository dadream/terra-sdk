'use strict'

// Run the same browser driver against real staged assets and a local root-only
// CBDAM dataset. Replace both HTTPS providers with deterministic test data.
const fs = require('fs')
const path = require('path')
const http = require('http')
const {spawn} = require('child_process')
const {workstationAerial} = require('../../scripts/workstation_aerial')
const {imageryGateway} = require('../../scripts/workstation_imagery')

const site = fs.realpathSync(process.argv[2])
const manifest = require('../../testdata/miniprogram/lightweight_terrain/records.json').manifest
const catalogue = require('../../testdata/miniprogram/navigation_terrain/terrain-records.json')
const binary = fs.readFileSync('testdata/miniprogram/navigation_terrain/terrain-records.bin')
const tile = fs.readFileSync('testdata/datasets/ps_1k/reference/texture/00/0000/0000/0000/0000.jpg')
manifest.levels = {minimum: 0, maximum: 0}
const dataset = '/terra/v1/datasets/globe/'
const terrain = new Map([[dataset + 'manifest', Buffer.from(JSON.stringify(manifest))]])
for (const row of catalogue.records)
  if (row.key[0] === 1 && row.status === 200)
    terrain.set(dataset + 'roots/' + row.key.slice(1).join('/'), binary.subarray(row.offset, row.offset + row.bytes))
const packet = value => ({status: 200, data: Buffer.from(JSON.stringify(value))})
const recovery = process.argv.includes('--recovery')
let rootFailures = 0
const client = {
  async request(url) {
    if (url.pathname.includes('/Metadata/')) return packet({
      copyright: 'Fixture', resourceSets: [{resources: [{
        imageUrl: 'https://a.test.virtualearth.net/fixture/{quadkey}', imageWidth: 256, imageHeight: 256,
        zoomMin: 1, zoomMax: 4, imageryProviders: [{attribution: 'Visible', coverageAreas: [
          {bbox: [-90,-180,90,180], zoomMin: 1, zoomMax: 4}
        ]}]
      }]}]
    })
    if (url.pathname === '/MapServer') return packet({copyrightText: 'Fixture 2',
      tileInfo: {rows: 256, cols: 256, spatialReference: {wkid: 3857},
        lods: [0, 1, 2, 3, 4].map(level => ({level}))}})
    if (recovery && url.pathname === '/fixture/0' && rootFailures++ < 2)
      return {status: 503, data: Buffer.alloc(0), headers: {}}
    // Hold both roots long enough for the driver to observe the old frame
    // and its credits while the new request generation is already active.
    if (/^\/fixture\/[0-3]$|^\/MapServer\/tile\/0\/0\/0$/.test(url.pathname))
      await new Promise(resolve => setTimeout(resolve, 400))
    return {status: 200, data: tile, headers: {'content-type': 'image/jpeg'}}
  },
  close() {}
}
let dataRequests = 0
const api = workstationAerial({TERRA_LOCAL_BING: 'metadata', BING_MAPS_KEY: 'fixture',
  TERRA_ESRI_MAPSERVER: 'https://test.arcgis.com/MapServer'}, new Set(), {
  client, dataRequests: () => dataRequests
})
const gateway = imageryGateway('http://127.0.0.1:1', new Set(), 8, {aerial:api})
const types = {'.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript',
  '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml'}
const server = http.createServer((req, res) => {
  const route = new URL(req.url, 'http://localhost').pathname
  if (gateway.accepts(req)) return gateway.handle(req,res)
  if (route.startsWith(api.root)) return api.handle(req, res)
  if (terrain.has(route)) {
    ++dataRequests
    res.writeHead(200, {'Content-Type': route.endsWith('manifest') ? 'application/json' : 'application/octet-stream'})
    return res.end(terrain.get(route))
  }
  const asset = path.resolve(site, '.' + route + (route.endsWith('/') ? 'index.html' : ''))
  const type = types[path.extname(asset)]
  if (!asset.startsWith(site + path.sep) || !type || !fs.existsSync(asset)) { res.writeHead(404); return res.end() }
  res.writeHead(200, {'Content-Type': type + (type.startsWith('text/') ? '; charset=utf-8' : '')})
  if (route === '/demo/globe/') return res.end(fs.readFileSync(asset, 'utf8').replace('</head>',
    '<meta name="terra-local-imagery" content="' + api.options(req).join(',') + '"></head>'))
  res.end(fs.readFileSync(asset))
})
server.listen(0, '127.0.0.1', () => {
  const args = process.argv.slice(3), touch = args.includes('--touch')
  const run = spawn('python3', ['-B', 'scripts/verify_workstation_aerial.py', '--live-loopback',
    '--port', String(server.address().port), ...args.filter(value => value !== '--touch' && value !== '--recovery')], {
    stdio: 'inherit', env: {...process.env, TERRA_SYNTHETIC_AERIAL: '1',
      TERRA_SYNTHETIC_RECOVERY: recovery ? '1' : '0', TERRA_SYNTHETIC_TOUCH: touch ? '1' : '0'}
  })
  const stop = () => run.kill('SIGTERM')
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  run.on('close', code => {
    gateway.close()
    api.close()
    server.close()
    server.closeAllConnections()
    process.exitCode = code ?? 1
  })
})
