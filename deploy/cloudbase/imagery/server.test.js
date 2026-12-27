'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const fsp = fs.promises
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const {
  BLUE_MARBLE_PROFILE,
  PLANAR_1K_PROFILE, cachePaths, createImageryServer, imageryManifest,
  parseStaticTilePath, parseTilePath, vicTmsTilePath
} = require('./server')

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43, 0xff, 0xd9])

function request(port, urlPath) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: urlPath }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => resolve({
        status: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks)
      }))
    }).on('error', reject)
  })
}

async function withProxy(options, callback) {
  const proxy = createImageryServer(Object.assign({
    host: '127.0.0.1',
    port: 0,
    token: 'test-token'
  }, options))
  await new Promise((resolve) => proxy.server.listen(0, '127.0.0.1', resolve))
  try {
    await callback(proxy.server.address().port, proxy)
  } finally {
    await new Promise((resolve) => proxy.server.close(resolve))
  }
}

function jpegResponse(status = 200, headers = {}) {
  return new Response(status === 200 ? JPEG : null, {
    status,
    headers: Object.assign({ 'Content-Type': 'image/jpeg' }, headers)
  })
}

test('validates img-c tile coordinates', () => {
  assert.deepEqual(parseTilePath(
    '/terra/v1/imagery/tianditu/img-c/3/15/7.jpg'),
  { level: 3, column: 15, row: 7 })
  assert.equal(parseTilePath(
    '/terra/v1/imagery/tianditu/img-c/3/16/7.jpg'), null)
  assert.equal(parseTilePath(
    '/terra/v1/imagery/tianditu/img-c/3/15/8.jpg'), null)
})

test('isolates C and W matrices for upstream coordinates, flights and cache paths', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'terra-tdt-grids-'))
  const base = '/terra/v1/imagery/tianditu/'
  const c = base + 'img-c/3/2/1.jpg', w = base + 'img-w/3/2/1.jpg'
  for (const bad of ['0/0/0.jpg','1/2/0.jpg','1/0/2.jpg','19/0/0.jpg','01/0/0.jpg','1/1/1'])
    assert.equal(parseTilePath(base + 'img-w/' + bad), null)
  assert.deepEqual(parseTilePath(base + 'img-w/18/262143/262143.jpg'),
    {level:18,column:262143,row:262143,matrixSet:'w'})
  const keys = []
  try {
    await withProxy({cacheRoot:dir, fetch:async (value, options) => {
      const url = new URL(value), query = url.searchParams
      assert.equal(url.protocol,'https:')
      assert.match(url.hostname,/^t[0-7]\.tianditu\.gov\.cn$/)
      assert.equal(query.get('TILEROW'),'1')
      assert.equal(query.get('TILECOL'),'2')
      assert.equal(query.get('tk'),'test-token')
      assert.equal(options.redirect,'error')
      keys.push([url.pathname,query.get('TILEMATRIXSET'),query.get('TILEMATRIX')])
      return jpegResponse()
    }}, async port => {
      const tiles = await Promise.all([c,w,c,w].map(route => request(port,route)))
      assert(tiles.every(tile => tile.status === 200))
      assert.deepEqual(keys.sort(),[['/img_c/wmts','c','4'],['/img_w/wmts','w','3']])
      for (const route of [c,w])
        assert.equal((await request(port,route)).headers['x-terra-cache'],'HIT-MEMORY')
    })
    const files = [c,w].map(route => cachePaths(dir,parseTilePath(route)))
    assert.notEqual(files[0].image,files[1].image)
    for (const file of files) {
      assert.deepEqual(await fsp.readFile(file.image),JPEG)
      assert(!(await fsp.readFile(file.metadata,'utf8')).includes('test-token'))
    }
  } finally { await fsp.rm(dir,{recursive:true,force:true}) }
})

test('maps public top-left tile rows to the VicTMS repository layout', () => {
  const tile = parseStaticTilePath(
    '/terra/v1/imagery/ps-1k/2/3/0.jpg')
  assert.equal(tile.profile.id, 'ps-1k')
  assert.equal(vicTmsTilePath('/data', tile), path.join('/data',
    'datasets', 'ps-1k', 'v1', 'imagery', 'ps-1k',
    '02', '0000', '0003', '0000', '0003.jpg'))
  assert.equal(parseStaticTilePath(
    '/terra/v1/imagery/ps-1k/2/4/0.jpg'), null)
  assert.equal(parseStaticTilePath(
    '/terra/v1/imagery/blue-marble/7/255/127.jpg').profile.id,
  'blue-marble')
})

test('returns a normalized imagery manifest with an absolute tile template',
  async () => {
    const manifest = imageryManifest(
      PLANAR_1K_PROFILE, 'https://imagery.example', 'ps-1k')
    assert.equal(manifest.schema, 'terra.imagery-manifest')
    assert.equal(manifest.kind, 'planar-tms')
    assert.equal(manifest.matrix.maximum_level, 2)
    assert.equal(manifest.url_template,
      'https://imagery.example/terra/v1/imagery/ps-1k/{z}/{x}/{y}.jpg')
  })

test('serves manifests and becomes ready with both static collections',
  async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'terra-imagery-'))
    const cacheRoot = path.join(root, 'cache')
    try {
      await Promise.all([PLANAR_1K_PROFILE, BLUE_MARBLE_PROFILE].map(
        (profile) => fsp.mkdir(path.join(root, profile.relativeRoot),
          { recursive: true })))
      await withProxy({ dataRoot: root, cacheRoot }, async (port) => {
        const ready = await request(port, '/readyz')
        assert.equal(ready.status, 200)
        assert.deepEqual(JSON.parse(ready.body), { ok: true })

        const response = await request(port,
          '/terra/v1/imagery/blue-marble/manifest')
        const manifest = JSON.parse(response.body)
        assert.equal(response.status, 200)
        assert.equal(response.headers['access-control-allow-origin'], '*')
        assert.equal(manifest.id, 'blue-marble')
        assert.equal(manifest.url_template,
          `http://127.0.0.1:${port}/terra/v1/imagery/blue-marble/` +
          '{z}/{x}/{y}.jpg')
        for (const [grid, srs, rows] of [['c', 'EPSG:4490', 1], ['w', 'EPSG:3857', 2]]) {
          const id = 'tianditu-img-' + grid
          const reply = await request(port, '/terra/v1/imagery/' + id + '/manifest')
          const layer = JSON.parse(reply.body)
          assert.equal(reply.status, 200)
          assert.equal(layer.id, id)
          assert.equal(layer.srs, srs)
          assert.equal(layer.matrix.level_zero_rows, rows)
          assert.equal(layer.matrix.matrix_level_offset, 1)
          assert.equal(layer.url_level_offset, grid === 'w' ? 1 : 0)
          assert.equal(layer.url_template, `http://127.0.0.1:${port}/terra/v1/imagery/tianditu/img-${grid}/` +
            '{z}/{x}/{y}.jpg')
        }
      })
    } finally {
      await fsp.rm(root, { recursive: true, force: true })
    }
  })

test('serves a static 1k JPEG through the canonical imagery route', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'terra-imagery-'))
  try {
    const tile = parseStaticTilePath(
      '/terra/v1/imagery/ps-1k/2/3/0.jpg')
    const file = vicTmsTilePath(root, tile)
    await fsp.mkdir(path.dirname(file), { recursive: true })
    await fsp.writeFile(file, JPEG)
    await withProxy({ dataRoot: root }, async (port) => {
      const response = await request(port,
        '/terra/v1/imagery/ps-1k/2/3/0.jpg')
      assert.equal(response.status, 200)
      assert.equal(response.headers['content-type'], 'image/jpeg')
      assert.equal(response.headers['x-terra-cache'], 'STATIC')
      assert.deepEqual(response.body, JPEG)
    })
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('stores JPEG with jpg suffix and serves the second request from cache',
  async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'terra-tdt-'))
    let fetchCount = 0
    try {
      await withProxy({
        cacheRoot: root,
        fetch: async () => {
          fetchCount += 1
          return jpegResponse(200, {
            'Content-Type': 'image/jpg',
            ETag: '"tile-v1"'
          })
        }
      }, async (port) => {
        const url = '/terra/v1/imagery/tianditu/img-c/3/10/4.jpg'
        const first = await request(port, url)
        const second = await request(port, url)
        assert.equal(first.status, 200)
        assert.equal(first.headers['content-type'], 'image/jpeg')
        assert.equal(first.headers['x-terra-cache'], 'MISS')
        assert.equal(second.headers['x-terra-cache'], 'HIT-MEMORY')
        assert.equal(fetchCount, 1)
        const files = cachePaths(root,
          { level: 3, column: 10, row: 4 })
        assert.equal(fs.existsSync(files.image), true)
        assert.equal(files.image.endsWith('.jpg'), true)
        assert.deepEqual(await fsp.readFile(files.image), JPEG)
      })
    } finally {
      await fsp.rm(root, { recursive: true, force: true })
    }
  })

test('uses an expired JPEG when upstream is unavailable', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'terra-tdt-'))
  try {
    const tile = { level: 2, column: 3, row: 1 }
    const files = cachePaths(root, tile)
    await fsp.mkdir(files.directory, { recursive: true })
    await fsp.writeFile(files.image, JPEG)
    const expired = new Date(Date.now() - 2000)
    await fsp.utimes(files.image, expired, expired)
    await withProxy({
      cacheRoot: root,
      ttlMs: 1000,
      staleIfErrorMs: 5000,
      fetch: async () => { throw new Error('offline') }
    }, async (port) => {
      const response = await request(port,
        '/terra/v1/imagery/tianditu/img-c/2/3/1.jpg')
      assert.equal(response.status, 200)
      assert.equal(response.headers['x-terra-cache'], 'STALE')
      assert.deepEqual(response.body, JPEG)
    })
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})
