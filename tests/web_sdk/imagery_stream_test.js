'use strict'

const assert = require('node:assert/strict')
const {enableImageryStream, imageryStream, route} = require('../../adapters/browser/imagery_stream')
const {ImageryStreamQueue, zoomFootprint} = require('../../sdk/js/imagery/imagery_stream_queue')
const {TerrainWork} = require('../../sdk/js/terrain/terrain_navigation')
const {contentType, pathsFor, endpoint} = require('../../scripts/workstation_imagery')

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
  const owner = {transport:{canBatch: () => true}, entries:new Map([['cached', true]])}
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
  const first = [...tiles, {key:'cached'}]
  attach(first)
  assert.deepEqual(first, [{key:'cached'}])
  requests[0].emit(0, 200)
  assert.equal(first[1], tiles[0])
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

function forecast() {
  const view = {width:1700, height:937, verticalFov:Math.PI / 6, yaw:0, tilt:0, latitude:36,
    longitude:179.9999, range:7400}
  const before = {camera:{...view, range:45000}, error:.9, level:12}
  const grid = {maximum_level:17, level_zero_rows:1, level_zero_columns:2}
  const project = changes => zoomFootprint({...view, ...changes}, before, 6378137, grid, 1.25)
  const tiles = project({})
  assert(tiles.length >= 12 && tiles.length <= 160)
  assert(tiles.every(t => t.level === 15 && t.column >= 0 && t.column < 65536))
  assert(tiles.some(t => t.column === 65535) && tiles.some(t => t.column === 0))
  assert.equal(new Set(tiles.map(t => t.key)).size, tiles.length)
  for (const change of [{tilt:-.5}, {yaw:.2}, {model:1}, {latitude:89}, {range:30000}, {width:800}])
    assert.deepEqual(project(change), [])
}

async function main() {
  await negotiation()
  forecast()
  await framing()
  await carryAcrossCuts()
  console.log('Imagery stream framing, cut replacement, cancellation and GET recovery passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
