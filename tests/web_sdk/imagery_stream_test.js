'use strict'

const assert = require('node:assert/strict')
const {enableImageryStream, imageryStream, route} = require('../../adapters/browser/imagery_stream')
const {ImageryStreamQueue} = require('../../sdk/js/imagery/imagery_stream_queue')
const {zoomFootprint, retainsZoom, planPreview} = require('../../sdk/js/imagery/imagery_planner')
const {TerrainWork} = require('../../sdk/js/terrain/terrain_navigation')
const {TerrainScene} = require('../../sdk/js/terrain/terrain_scene')
const {contentType, pathsFor, endpoint} = require('../../scripts/workstation_imagery')

async function browserBoundary() {
  const {moduleGraph} = require('../../scripts/sdk_modules')
  const {browser, worker} = require('../../scripts/stage_lightweight_sdk')
  const siteAdapter = 'adapters/browser/imagery_stream.js'
  const root = require('node:path').resolve(__dirname, '../..')
  assert(!moduleGraph(root, {...browser, ...worker}).has(siteAdapter))

  // Load the stand-alone site script. Its presence alone must not affect SDK consumers.
  const host = {URL, location:new URL('http://localhost:18766'), setTimeout, clearTimeout, AbortController}
  require('node:vm').runInNewContext(require('node:fs').readFileSync(root + '/' + siteAdapter, 'utf8'), {self:host})
  const configureImageTransport = host.TerraWorkstationImagery
  assert.equal(typeof configureImageTransport, 'function')
  const {TerraViewer} = require('../../adapters/browser/lightweight_viewer')
  const {LightweightViewerRuntime} = require('../../sdk/js/runtime/lightweight_viewer')
  const create = LightweightViewerRuntime.create
  const canvas = {ownerDocument:{defaultView:host, baseURI:host.location.href}}
  async function probe(options, advertised = true) {
    host.fetch = async (_, init) => {
      assert.equal(init.method, 'GET')
      assert.equal(init.cache, options.cacheMode || 'default')
      return new Response(null, {headers:advertised ? {'X-Terra-Imagery-Stream':'1'} : {}})
    }
    // Stop before creating any renderer, worker or real network request.
    let transport
    LightweightViewerRuntime.create = (_, platform) => {
      transport = platform.imageTransport
      throw Error('transport captured')
    }
    await assert.rejects(TerraViewer.create({mode:'globe', canvas, ...options}), /transport captured/)
    const url = (options.serviceOrigin || host.location.origin) + route + '0/0/0.jpg'
    await transport.fetch(url, {maxBytes:8}).promise
    return !!transport.fetchBatch
  }
  try {
    assert(!await probe({}))
    assert(!await probe({configureImageTransport}, false))
    assert(!await probe({configureImageTransport, cacheMode:'no-store'}))
    assert(!await probe({configureImageTransport, maximumTextureRequests:48}))
    assert(!await probe({configureImageTransport, profile:'mobile'}))
    assert(await probe({configureImageTransport}))
    assert(await probe({configureImageTransport, serviceOrigin:'http://127.0.0.1',
      fetchTextures:(...args) => host.fetch(...args)}))
  } finally { LightweightViewerRuntime.create = create }
}

function record(index, status, bytes) {
  const out = Buffer.alloc(16 + bytes.length)
  out.writeUInt16LE(index)
  out.writeUInt16LE(status, 2)
  out.writeUInt32LE(bytes.length, 4)
  out.writeUInt32LE(500, 8)
  out.writeUInt32LE(1000, 12)
  out.set(bytes, 16)
  return out
}
async function negotiation() {
  const origin = 'http://localhost', root = origin + route
  const advertised = {status:200, headers:{'x-terra-imagery-stream':'1'}}
  async function probe(options = {}, response = advertised, path = root + '0/0/0.jpg') {
    const transport = {fetch: () => ({promise:Promise.resolve(response)})}
    enableImageryStream(transport, {}, origin, options)
    assert.equal(transport.fetchBatch, undefined)
    await transport.fetch(path).promise
    return transport
  }
  for (const options of [{maximumTextureRequests:1}, {cacheMode:'no-store'}, {serviceOrigin:'http://else.invalid'}])
    assert.equal((await probe(options)).fetchBatch, undefined)
  assert.equal((await probe({}, {status:200})).fetchBatch, undefined)
  assert.equal((await probe({}, {...advertised, status:404})).fetchBatch, undefined)
  assert.equal((await probe({}, advertised, root + '4/1/2.jpg')).fetchBatch, undefined)
  const t = await probe()
  assert(t.canBatch(root + '4/1/2.jpg'))
  const w = origin + '/terra/v1/imagery/tianditu/img-w/'
  const v2 = {status:200, headers:{'x-terra-imagery-stream':'2'}}
  for (const bad of ['0/0/0.jpg','1/0/2.jpg','1/2/0.jpg','2/2/2.jpg','1/0/0'])
    assert.equal((await probe({},v2,w+bad)).fetchBatch, undefined)
  assert.equal((await probe({},advertised,w+'1/1/1.jpg')).fetchBatch, undefined)
  const stream = await probe({},v2,w+'1/1/1.jpg')
  assert(stream.providerBatches && stream.canBatch(w+'18/262143/262143.jpg'))
  for (const bad of ['19/0/0.jpg','18/262144/0.jpg','18/0/262144.jpg','01/0/0.jpg','1/0/0.jpg?tk=x'])
    assert(!stream.canBatch(w+bad))
  assert(!stream.canBatch(root+'1/0/0.jpg'))
  for (const path of [root + '4/1/2.jpg?x', root + '18/1/2.jpg', origin + '/other/4/1/2.jpg'])
    assert(!t.canBatch(path))
}

async function framing() {
  const root = 'http://localhost' + route
  const urls = [root + '3/1/3.jpg', root + '3/9/2.jpg']
  const a = record(0, 404, []), b = record(1, 200, [1, 2, 3])
  let chunks, calls = 0, timers = 0
  const transport = imageryStream({
    AbortController, setTimeout() { return ++timers }, clearTimeout() { --timers },
    async fetch(path, options) {
      ++calls
      assert.equal(path, root + 'batch')
      assert.equal(options.mode, 'same-origin')
      assert.equal(options.redirect, 'error')
      assert.equal(options.headers['Content-Type'], contentType)
      assert.deepEqual(pathsFor(Buffer.from(options.body.buffer)), urls.map(u => new URL(u).pathname))
      return new Response(new ReadableStream({start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk)
        controller.close()
      }}), {headers:{'Content-Type': contentType}})
    }
  }, root)
  assert.equal(route, endpoint)
  for (const url of ['0/0/0.jpg?q=1', '../tile', '1/4/0.jpg', '18/0/0.jpg', '0/1/1.jpg'])
    assert.throws(() => transport([root + url], 3, () => {}), /coordinates/)
  assert.equal(calls, 0)
  const seen = []
  chunks = [...Buffer.concat([b, a])].map(x => Uint8Array.of(x))
  await transport(urls, 3, (i, s, data, begin, end) => seen.push([i, s, [...data], begin, end])).promise
  assert.deepEqual(seen, [[1, 200, [1, 2, 3], .5, 1], [0, 404, [], .5, 1]])
  for (chunks of [[a], [b, b], [a, b, a], [Buffer.concat([a, b, a])], [a, b.subarray(0, 18)],
    [record(2, 500, [])], [record(1, 200, [])], [record(0, 500, [1])], [record(0, 200, [1, 2, 3, 4])]]) {
    await assert.rejects(transport(urls, 3, () => {}).promise, /Invalid tile stream/)
  }
  chunks = [a, b]
  const cancelled = transport(urls, 3, () => assert.fail('delivery after abort'))
  cancelled.abort()
  await assert.rejects(cancelled.promise, /Invalid tile stream/)
  assert.equal(timers, 0)
}

async function carryAcrossCuts() {
  const source = {}, work = new TerrainWork(), requests = [], errors = []
  const owner = {transport:{canBatch: url => url !== '/other'}, entries:new Map([['cached', true]])}
  const p = {sources:new Map([[source, owner]]), requestImageBatch(src, specs, emit) {
    assert.equal(src, source)
    const h = {emit, specs}
    h.promise = new Promise((resolve, reject) => { h.resolve = resolve; h.cancel = () => reject(Error('offline')) })
    requests.push(h)
    return h
  }}
  const stream = new ImageryStreamQueue(p, source, work)
  const attach = q => stream.attach(q, t => t, (t, code) => errors.push([t.key, code]), () => {})
  const tiles = Array.from({length:15}, (_, i) => ({key:String(i)}))
  const other = {key:'ordinary', url:'/other'}, first = [other, ...tiles, {key:'cached'}]
  attach(first)
  assert.deepEqual(first, [other, {key:'cached'}])
  requests[0].emit(0, 200)
  assert.equal(first[2], tiles[0])
  stream.detach()
  const next = [{key:'1', wave:1}, {key:'2'}, {key:'3'}, {key:'new'}]
  const current = attach(next)
  assert.deepEqual(next, [])
  assert.deepEqual(requests[1].specs, [{key:'new'}])
  requests[0].emit(1, 200)
  requests[0].emit(2, 404)
  requests[0].emit(5, 200) // no longer requested
  requests[1].emit(0, 200)
  assert(stream.waiting)
  requests[1].resolve({release() {}})
  requests[0].cancel()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(errors, [['2', 404]])
  assert.deepEqual(next, [{key:'1', wave:1}, {key:'new'}, {key:'3'}])
  assert.equal(current.waiting.size, 0)
  assert.equal(stream.handles.size, 0)
  assert.equal(work.handles.size, 0)
  assert(!stream.waiting)
  const retry = [...tiles]
  attach(retry)
  assert.deepEqual(retry, tiles)
  stream.close()
}

async function receivedPreview() {
  const source = {}, work = new TerrainWork(), entries = new Map(), ready = [], handles = []
  const owner = {entries, transport:{canBatch:() => true}}
  const p = {sources:new Map([[source, owner]]), imageryConcurrentRequests:2, requestImageBatch(_, specs, emit) {
    const h = {specs, emit}
    h.promise = new Promise((resolve, reject) => {
      h.resolve = () => resolve({release() {}})
      h.cancel = () => reject(Error('cancelled'))
    })
    handles.push(h)
    return h
  }}
  const stream = new ImageryStreamQueue(p, source, work)
  const tiles = Array.from({length:15}, (_, i) => ({key:String(i)}))
  const resolve = t => ({key:'input/' + t.key})
  const send = (i, status = 200, available = true) => {
    if (available && status === 200) entries.set(handles[0].specs[i].key, {state:'ready'})
    handles[0].emit(i, status)
  }
  stream.prefetch(tiles, resolve, t => ready.push(t.key), assert.fail)
  send(0)
  send(1, 404)
  send(2, 200, false)
  assert.deepEqual(ready, ['0'], 'Only available successful records may trigger a preview')
  stream.prefetch(tiles.slice(4), resolve, t => ready.push('new/' + t.key), assert.fail)
  for (let i = 3; i < 13; i++) send(i)
  assert.equal(ready.length, 8, 'The same bounded preview allowance spans both estimates')
  assert.deepEqual(ready.slice(1), tiles.slice(4, 11).map(t => 'new/' + t.key))
  const q = tiles.slice(13), errors = []
  stream.attach(q, resolve, (t, code) => errors.push([t.key, code]), () => {})
  assert.equal(handles.length, 1)
  send(13, 200, false)
  send(14, 404)
  assert.deepEqual(q, [tiles[13]], 'A measured tile can still fall back to GET')
  assert.deepEqual(errors, [['14', 404]])
  assert(stream.waiting)
  handles[0].resolve()
  await new Promise(resolve => setImmediate(resolve))
  assert(!stream.waiting)
  entries.clear()
  stream.prefetch(tiles, resolve, assert.fail, assert.fail)
  handles[1].cancel()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(work.handles.size + stream.pending.size + stream.handles.size, 0)
  assert(!stream.waiting)
  stream.close()
}

function forecast() {
  const view = {width:1700, height:937, verticalFov:Math.PI / 6, yaw:0, tilt:0, latitude:36,
    longitude:179.9999, range:7400}
  const before = {camera:{...view, range:45000}, error:.9, level:12}
  assert(retainsZoom(view, {...view, longitude:-179.999}, 6378137))
  assert(retainsZoom(view, {...view, latitude:view.latitude - .005}, 6378137))
  assert(retainsZoom(view, {...view, tilt:-.2, yaw:.1}, 6378137, true))
  assert(!retainsZoom(view, {...view, tilt:-1}, 6378137, true))
  assert(!retainsZoom(view, {...view, tilt:-.2, range:7300}, 6378137, true))
  assert(retainsZoom(view, {...view, range:3000}, 6378137, false, true))
  for (const next of [{range:8000}, {range:1600}, {range:3000, latitude:36.005}, {range:3000, tilt:-.02}])
    assert(!retainsZoom(view, {...view, ...next}, 6378137, false, true))
  for (const change of [{latitude:view.latitude + .02}, {range:7500}, {yaw:.1}, {tilt:-1}, {width:300}, {targetHeight:120}])
    assert(!retainsZoom(view, {...view, ...change}, 6378137))
  const grid = {maximum_level:17, level_zero_rows:1, level_zero_columns:2}
  const project = changes => zoomFootprint({...view, ...changes}, before, 6378137, grid, 1.25)
  const tiles = project({})
  assert(tiles.length >= 12 && tiles.length <= 160)
  assert(tiles.every(t => t.level === 15 && t.column >= 0 && t.column < 65536))
  assert(tiles.some(t => t.column === 65535) && tiles.some(t => t.column === 0))
  assert.equal(new Set(tiles.map(t => t.key)).size, tiles.length)
  const nearer = zoomFootprint({...view, range:2500}, {camera:view, error:.8, level:15}, 6378137, grid, 1.25)
  assert(nearer.length > 12 && nearer.every(t => t.level === 16))
  const slanted = {...view, tilt:Math.PI / 9, range:18000}
  const center = zoomFootprint({...slanted,range:8900}, {camera:slanted,error:.9,level:14}, 6378137, grid, 1.25)
  assert(center.length >= 12 && center.length < tiles.length)
  assert(center.every(t => t.level === 15 && t.column >= 0 && t.column < 65536))
  assert.deepEqual(zoomFootprint({...slanted,range:8900,yaw:1}, {camera:slanted,error:.9,level:14}, 6378137, grid, 1.25), [])
  const tilt = (yaw, latitude = 36, range = 7400) => zoomFootprint({...view, range, latitude, yaw, tilt:-1.36},
    {camera:view, error:1, level:15}, 6378137, grid, 1.25)
  const band = tilt(0), south = (90 - view.latitude) * 65536 / 180
  assert(band.length >= 12 && band.length <= 160)
  assert(band.every(t => t.level === 16 && t.row > south && t.column >= 0 && t.column < 131072))
  assert(tilt(Math.PI).every(t => t.row < south))
  assert(tilt(Math.PI / 2)[0].column < 131071)
  const width = (band, key) => new Set(band.map(t => t[key])).size
  const rotated = tilt(Math.PI / 2)
  assert(width(rotated, 'row') > width(rotated, 'column') && width(band, 'row') < width(band, 'column'),
    'The near band follows screen orientation across the date line')
  assert.equal(new Set(rotated.map(t => t.key)).size, rotated.length)
  const mixed = zoomFootprint({...view, tilt:-1.14, yaw:.5, range:8900},
    {camera:{...view, range:18000, tilt:-.35}, error:.85, level:14}, 6378137, grid, 1.25)
  assert(mixed.length >= 12 && mixed.every(t => t.level === 15 && t.weight > 0))
  assert(mixed.every((t,i) => !i || mixed[i - 1].weight >= t.weight))
  const first = {uniformViews:[{camera:{...view, range:18000, tilt:-.35}, error:.85, level:14}],
    finestResident:() => ({effectiveLevel:14}), hasResident:() => false}
  const pivot = {...view, tilt:-.8, yaw:.4, range:8900}
  const rotating = v => planPreview(v, 6378137, grid, 1.25, null, first, new Set(), true)
  const lead = rotating(pivot)
  assert.equal(lead.tiles.length, 8)
  assert(lead.tiles.every(t => t.level === 15), 'Prefer actual detail when all parents are resident')
  const outer = zoomFootprint(pivot, first.uniformViews[0], 6378137, grid, 1.25, null, true)[10]
  const pending = new Set([outer.key, lead.tiles[0].key, '15/1/1'])
  const revised = planPreview(pivot, 6378137, grid, 1.25, null, first, new Set(), true, null, pending)
  assert.deepEqual(revised.tiles, [...lead.tiles, outer], 'Keep only in-flight leaves still inside the near band')
  const ahead = planPreview(pivot, 6378137, grid, 1.25, null, first, new Set(), true,
    {...pivot, tilt:-.7, yaw:.35})
  assert.deepEqual(ahead, rotating({...pivot, tilt:pivot.tilt - pivot.verticalFov / 2, yaw:pivot.yaw + pivot.verticalFov / 4}))
  const pitchAhead = (v, changes) => planPreview(v, 6378137, grid, 1.25, null, first, new Set(), true,
    {...v, tilt:v.tilt + .10, ...changes})
  assert.deepEqual(pitchAhead(pivot), rotating({...pivot, tilt:pivot.tilt - pivot.verticalFov}))
  const fast = {...pivot, tilt:-.62}
  assert.deepEqual(planPreview(fast, 6378137, grid, 1.25, null, first, new Set(), true, {...fast, tilt:-.46}),
    rotating({...fast, tilt:-1.4 + Math.min(.08, fast.verticalFov / 8)}), 'Keep the last predicted row inside a fast pivot')
  const nearLimit = {...pivot, tilt:-1.39}
  assert.deepEqual(pitchAhead(nearLimit), rotating(nearLimit), 'Never predict backwards near the pitch limit')
  // The Taian sweep crosses the next row at the pitch limit. The first
  // socket window should cover the band still on screen when released.
  const taian = {...view, width:1919, height:936, longitude:117.0989722222, latitude:36.20588889, range:6000}
  const prior = {camera:taian, level:15, error:1.029296875}
  const ridge = {sample:() => ({minimum:112, maximum:142, span:1200})}
  const pitch = d => ({...taian, tilt:-d*Math.PI/180})
  const request = planPreview(pitch(39), 6378137, grid, 1.25, ridge,
    {uniformViews:[prior], finestResident:() => ({effectiveLevel:13}), hasResident:() => false},
    new Set(), true, pitch(30))
  const released = zoomFootprint(pitch(78), prior, 6378137, grid, 1.25, ridge)
  const begin = (before, terrain = ridge) => planPreview(pitch(24), 6378137, grid, 1.25, terrain,
    {uniformViews:[prior], finestResident:() => ({effectiveLevel:13}), hasResident:() => false},
    new Set(), true, before)
  for (const terrain of [null, ridge, ...[250, 500].map(h => ({sample:() => ({minimum:h, maximum:h, span:0})}))]) {
    const initial = begin(pitch(15), terrain)
    const goal = zoomFootprint(pitch(78), prior, 6378137, grid, 1.25, terrain)
    const earlyStop = zoomFootprint(pitch(69), prior, 6378137, grid, 1.25, terrain)
    assert.equal(initial.tiles.length, terrain?.sample().minimum === 500 ? 7 : 12)
    assert(initial.tiles.every(t => earlyStop.some(c => c.level === t.level+1 &&
      (c.row >> 1) === t.row && (c.column >> 1) === t.column)), 'Do not trade away the shorter sweep')
    assert(initial.tiles.every(t => t.level === 15 && t.count > 1))
    assert(initial.tiles.every(t => goal.some(c => c.level === t.level+1 &&
      (c.row >> 1) === t.row && (c.column >> 1) === t.column)), 'A rapid pitch should start useful shared parents')
  }
  assert(!begin(pitch(21)) && !begin(pitch(0)) && !begin({...pitch(15), yaw:.01}) &&
    !begin({...pitch(15), range:6400}), 'Only an established rapid pitch-only turn may start a window early')
  const releaseAt = (angle, moving) => planPreview(pitch(angle), 6378137, grid, 1.25, ridge,
    {uniformViews:[prior], finestResident:t => ({effectiveLevel:t.column % 2 ? 15 : 13}), hasResident:() => false},
    new Set(), moving, moving ? pitch(angle-9) : undefined, new Set())
  for (const angle of [60, 69, 78]) {
    const sweep = releaseAt(angle, true)
    assert(sweep.tiles.every(t => t.count > 1), 'Do not extrapolate fine detail past a moving pivot')
    const pose = zoomFootprint(pitch(angle), prior, 6378137, grid, 1.25, ridge)
    const covered = pose.slice(0, 16).filter(t => t.column % 2).slice(0, 8)
    const after = releaseAt(angle, false)
    assert(covered.length > 4 && covered.length <= 8)
    assert.deepEqual(after.tiles.slice(0, covered.length), covered)
    assert.equal(after.tiles.length, 32)
    assert.equal(new Set(after.tiles.map(t => t.key)).size, 32)
    assert(after.tiles.every(t => t.count || pose.some(c => c.key === t.key)))
  }
  const firstParents = request.tiles.slice(0, 6)
  assert.equal(firstParents.length, 6)
  assert(firstParents.every(t => released.some(c => c.level === t.level+1 &&
    (c.row >> 1) === t.row && (c.column >> 1) === t.column)), 'First requests must overlap the released near band')
  assert.deepEqual(planPreview(fast, 6378137, grid, 1.25, null, first, new Set(), true, {...fast, tilt:-.60}),
    rotating({...fast, tilt:fast.tilt - 9 * (-.6 - fast.tilt)}), 'Limit the prediction for a small adjustment')
  assert.deepEqual(pitchAhead(pivot, {latitude:pivot.latitude - .001}), rotating({...pivot, tilt:pivot.tilt - pivot.verticalFov / 2}))
  const steep = {...pivot, tilt:-1.3}
  assert.deepEqual(pitchAhead(steep, {yaw:steep.yaw-.05}), rotating({...steep, tilt:-1.4, yaw:steep.yaw+.05}),
    'Stop extrapolating the heading when the predicted pitch reaches its limit')
  assert(!rotating({...pivot, tilt:-.42}), 'A small turn should not reissue the zoom center')
  assert.deepEqual(tilt(0, 89), [])
  assert.deepEqual(tilt(0, 36, 16000), [])
  const overHill = span => zoomFootprint({...view, tilt:-1.36}, {camera:view, error:1, level:15},
    6378137, grid, 1.25, {sample:() => ({minimum:300, maximum:500, span})})
  assert(overHill(1000)[0].row > band[0].row, 'Elevation shifts a low-angle foreground toward the eye')
  assert.deepEqual(overHill(90000), band, 'Ignore coarse regional bounds')
  for (const change of [{tilt:-.5}, {yaw:.2}, {model:1}, {latitude:89}, {range:30000}, {width:800}])
    assert.deepEqual(project(change), [])
}

async function getPreview(previousProxy = false) {
  const source = {}, work = new TerrainWork(), tasks = [], released = [], ready = []
  const owner = {transport:{}, entries:new Map()}
  if (previousProxy) owner.transport.canBatch = url => url.startsWith(route)
  const tileSpec = t => ({key:t.key, source, url:'/normal/' + t.key})
  const p = {sources:new Map([[source, owner]]), imageryConcurrentRequests:2, requestImageInput(spec, priority) {
    assert.equal(spec.source, source)
    const h = {key:spec.key, priority, setPriority(p) {this.priority = p}}
    if (owner.entries.has(spec.key)) return {...h, cancel() {}, promise:Promise.resolve({status:200, release() {}})}
    h.promise = new Promise((resolve, reject) => {
      h.finish = (status = 200) => resolve({status, release:() => released.push(spec.key)})
      h.cancel = () => reject(Error('cancelled'))
    })
    tasks.push(h)
    return h
  }}
  const s = new ImageryStreamQueue(p, source, work)
  const q = Array.from({length:30}, (_, i) => ({key:String(i)}))
  const cached = ['a','b','c','d'].map(key => ({key}))
  for (const t of cached) owner.entries.set(t.key, true)
  q.unshift(cached[0], cached[1])
  q.splice(4, 0, cached[2], cached[3])
  s.prefetch(q, tileSpec, tile => ready.push(tile.key))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(ready, ['a','b'], 'A pan can bind cached zoom inputs without a network request')
  assert.deepEqual(tasks.map(t => t.key), ['0', '1'])
  assert.equal(q.length, 34)
  tasks[0].finish()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(released, ['0'])
  assert.deepEqual(ready, ['a','b','0','c','d'])
  assert.equal(s.handles.size, 2)
  assert.deepEqual(tasks.map(t => t.key), ['0', '1', '2'])
  assert.equal(tasks[2].priority, -1)
  const incoming = [cached[0], {key:'2',priority:40}, {key:'1',priority:39}, {key:'3',priority:38}]
  const next = s.attach(incoming, tileSpec, assert.fail, () => {})
  assert.equal(tasks[1].priority, 39)
  assert.equal(tasks[2].priority, 40)
  assert.deepEqual(tasks.map(t => t.key), ['0','1','2'])
  tasks[2].finish()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(incoming.shift().key, '2')
  next.pull()
  assert.deepEqual(incoming.map(t => t.key), ['a'], 'Measured admissions still consume cached inputs')
  assert.deepEqual(tasks.map(t => t.key), ['0','1','2','3'])
  s.detach()
  const newest = [{key:'3',priority:5}]
  s.attach(newest, tileSpec, assert.fail, () => {})
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(s.handles.size, 1, 'The superseded GET must be cancelled')
  assert.equal(tasks[3].priority, 5)
  s.close()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(work.handles.size + s.handles.size, 0)
  assert(work.cancelled)
  assert.deepEqual(ready, ['a','b','0','c','d'], 'Demand adoption must stop unmeasured admissions')

  p.imageryConcurrentRequests = 8
  p.terrainActive = true
  p.physicalInFlight = 4
  const preview = new TerrainWork(), limited = new ImageryStreamQueue(p, source, preview)
  limited.prefetch(q, tileSpec, assert.fail)
  assert.equal(limited.handles.size, 8, 'Queue preview work for the pipeline to pace')
  const nextOwner = new TerrainWork()
  nextOwner.handles.add(preview)
  limited.work = nextOwner
  limited.attach(q.slice(), tileSpec, assert.fail, () => {})
  assert.equal(limited.handles.size, 8, 'Once measured all requested slots can be used')
  limited.close()
  await new Promise(resolve => setImmediate(resolve))
  assert(!nextOwner.cancelled && preview.cancelled)
  assert.equal(limited.handles.size + preview.handles.size + nextOwner.handles.size, 0)
  assert.equal(limited.pending.size, 0)

  // Source replacement can cancel work after HTTP delivery and before
  // TerrainWork.wait() dispatches the GET continuation.
  const stale = new ImageryStreamQueue(p, source, nextOwner), replies = [], late = [{key:'x'}, {key:'y'}]
  stale.attach(late, tileSpec, t => replies.push(t.key), () => replies.push('signal'))
  tasks.at(-2).finish(404)
  tasks.at(-1).finish()
  nextOwner.cancel()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(replies, [])
  assert.deepEqual(late, [])
  assert.deepEqual(released.slice(-2), ['x','y'])
  assert.equal(stale.pending.size + stale.handles.size + nextOwner.handles.size, 0)
  stale.close()

  // After orbit release every speculative slot may be on the wrong side.
  // Aborting that entire window must refill it even with no common key.
  p.imageryConcurrentRequests = 2
  const draining = new ImageryStreamQueue(p, source, new TerrainWork())
  const started = tasks.length, placed = []
  const handoff = [{key:'first'}, {key:'second'}, {key:'unsent'}]
  draining.attach(handoff, tileSpec, assert.fail, assert.fail)
  draining.detach(t => placed.push(t.key))
  owner.entries.set('first', {state:'ready'})
  tasks[started].finish()
  tasks[started+1].finish()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(placed, ['first'], 'Cached arrivals can be shown while the replacement cut is measured')
  assert.equal(tasks.length, started+2, 'Do not start unsent demand from an obsolete cut')
  assert.equal(draining.handles.size + draining.work.handles.size, 0)
  draining.close()
  const turn = new ImageryStreamQueue(p, source, new TerrainWork())
  turn.prefetch([{key:'near-a'}, {key:'near-b'}], tileSpec, assert.fail)
  const received = []
  turn.prefetch([{key:'new-a'}, {key:'new-b'}], tileSpec, t => received.push(t.key))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(tasks.slice(-2).map(t => t.key), ['new-a','new-b'])
  tasks.at(-1).finish()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(received, ['new-b'])
  turn.close()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(turn.handles.size + turn.work.handles.size, 0)

}

async function centerPreview() {
  const source = {}, owner = {transport:{}, entries:new Map()}, requests = [], admitted = []
  const view = {width:1700, height:937, verticalFov:Math.PI / 6, yaw:0, tilt:-.35, latitude:36,
    longitude:117, range:8900}
  const pool = {sourceToken:source, maximumTextureBytes:100, gpuTextureBytes:40, hasResident:() => false,
    uniformViews:[{camera:{...view, range:18000}, error:.9, level:14}]}
  let frames = 0
  const scene = {_warmTiles:TerrainScene.prototype._warmTiles, preferVisible:true, interactionActive:true, images:source, imageryPool:pool,
    imageryJobs:new Set(), view, targetPixelError:1.25, manifest:{radius:6378137}, _mt:new Set(),
    adapter:{global:true, source:{maximum_level:17, level_zero_rows:1, level_zero_columns:2}},
    pipeline:{sources:new Map([[source, owner]]), imageryConcurrentRequests:8, terrainActive:true, physicalInFlight:5,
      requestImageInput(spec) {
        const h = {key:spec.key, setPriority(p) { this.priority = p }}
        h.promise = new Promise((resolve, reject) => {
          h.finish = () => resolve({status:200, release() {}})
          h.cancel = () => { h.cancelled = true; reject(Error('cancelled')) }
        })
        requests.push(h)
        return h
      }},
    _texFor:tile => ({imageRequest:tile}), scheduleFrame:() => ++frames,
    async _admit(p, tile, priority, work, options) {
      admitted.push({p, tile, priority, work, options})
      return {admitted:true}
    }}
  const resolve = scene._texFor
  for (const failAt of [2, 9]) {
    let calls = 0
    scene._texFor = tile => {
      if (++calls === failAt) throw Error('Cell outside the configured URL template')
      return resolve(tile)
    }
    TerrainScene.prototype.previewZoom.call(scene)
    if (failAt > 8) requests.shift().finish()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(calls, failAt)
    assert.equal(scene._zoom, null)
    assert(requests.length && requests.every(h => h.cancelled), 'A resolver failure must close every outstanding GET')
    assert.equal(scene.imageryJobs.size, 0)
    assert.equal(frames, 0)
    requests.length = admitted.length = 0
  }
  scene._texFor = resolve
  TerrainScene.prototype.previewZoom.call(scene)
  assert.equal(requests.length, 8)
  scene.pipeline.physicalInFlight = owner.physical = 1
  for (let i = 0; i < 33; ++i) {
    requests[i].finish()
    await new Promise(resolve => setImmediate(resolve))
    if (i === 0) assert.equal(requests.length, 9, 'An idle network can serve the second preview cohort')
  }
  assert.equal(admitted.length, 32)
  assert.equal(frames, 32)
  assert(admitted.every(x => x.options.noEvict && x.tile.level === 15 && x.p === pool))
  requests[33].finish()
  TerrainScene.prototype._stopZoom.call(scene)
  await new Promise(resolve => setImmediate(resolve))
  assert(admitted[0].work.cancelled)
  assert.equal(scene.imageryJobs.size, 0)
  assert.equal(frames, 32)
  const previous = pool.uniformViews[0] = {camera:{...view, range:7400, tilt:0}, error:1, level:15}
  scene.view = {...previous.camera, tilt:-1.36}
  const band = zoomFootprint(scene.view, previous, scene.manifest.radius, scene.adapter.source, 1.25)
  assert(band.length >= 44)
  const hits = new Set(band.slice(0, 32).map(r => r.key))
  pool.hasResident = (z,y,x) => hits.has(z+'/'+y+'/'+x)
  const count = requests.length
  TerrainScene.prototype.previewZoom.call(scene)
  assert.equal(requests.length, count, 'A resident foreground must not fund speculative edge GETs')
  for (const r of band.slice(12)) hits.delete(r.key)
  pool.finestResident = () => ({effectiveLevel:15})
  TerrainScene.prototype.previewZoom.call(scene)
  assert.equal(requests.length, count, 'Defer uncertain edge detail on a warm return until the depth pass')
  hits.clear()
  pool.finestResident = () => ({effectiveLevel:12})
  TerrainScene.prototype.previewZoom.call(scene, true)
  assert.equal(requests.length, count + 8)
  const turn = scene._zoom.stream
  assert(requests.slice(count).every(h => h.key.startsWith('15/')))
  assert(turn.current.waiting.size > 8 && turn.current.waiting.size <= 16,
    'Refill moving coverage from the next shared parents without increasing physical GET concurrency')
  const first = turn.current
  requests[count].finish()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(turn.left, 31)
  scene.view = {...scene.view, tilt:-1.38}
  TerrainScene.prototype.previewZoom.call(scene, true)
  assert.equal(turn.current, first, 'Small angular steps must not churn in-flight requests')
  scene._zoom.view = {...scene.view, tilt:-1.15}
  TerrainScene.prototype.previewZoom.call(scene, true)
  assert.notEqual(turn.current, first)
  assert.equal(scene._zoom.stream, turn)
  TerrainScene.prototype.previewZoom.call(scene)
  assert.equal(turn.left, 31, 'Replanning must preserve the admission limit across the gesture')
  assert(requests.slice(count + 1).every(h => !h.cancelled && h.priority === 0),
    'A released pivot should keep and promote shared parents')
  assert.equal(scene._zoom.stream, turn, 'Release keeps common requests and revises the remaining window')
  assert(!scene._zoom.turning)
  TerrainScene.prototype._stopZoom.call(scene)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(turn.handles.size + turn.work.handles.size, 0)
  // Use one center window for a deep rolling zoom, then expand the same
  // stream at the exact stopping pose. No automatic refill while moving.
  // Close to the scale boundary only shared parents are safe to start.
  // A larger zoom still expands to a full detail window on release.
  for (const [range, starts, level] of [[7438, 4, 14], [6000, 8, 15]]) {
    requests.length = admitted.length = 0
    pool.hasResident = () => false
    pool.uniformViews = [{camera:{...view, range:45000, tilt:0}, error:.9, level:12}]
    scene.view = {...view, range:19427, tilt:0}
    TerrainScene.prototype.previewZoom.call(scene, false, {...scene.view, range:27845})
    const center = scene._zoom.stream
    assert.equal(requests.length, 8)
    assert(requests.every(h => h.key.startsWith('13/')))
    requests[0].finish()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(requests.length, 8)
    const pose = scene.view
    scene.view = {...pose, range}
    TerrainScene.prototype.previewZoom.call(scene, false, pose)
    assert.equal(requests.length, 8)
    TerrainScene.prototype.previewZoom.call(scene)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(scene._zoom.stream, center)
    assert.equal(center.left, 31)
    assert(requests.slice(1, 8).every(h => h.cancelled))
    assert.equal(requests.length, 8 + starts)
    assert(requests.slice(8).every(h => h.key.startsWith(level + '/')))
    TerrainScene.prototype._stopZoom.call(scene)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(center.handles.size + center.work.handles.size, 0)
  }
}

async function main() {
  await browserBoundary()
  await negotiation()
  forecast()
  await framing()
  await carryAcrossCuts()
  await receivedPreview()
  await getPreview()
  await getPreview(true)
  await centerPreview()
  console.log('Imagery stream framing, cut replacement, cancellation and GET recovery passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
