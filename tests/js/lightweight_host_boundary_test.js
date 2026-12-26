'use strict'

const fs = require('fs')
const path = require('path')
const acorn = require('acorn')
const assert = require('assert')

const hostNames = new Set(['window', 'document', 'fetch', 'requestAnimationFrame', 'cancelAnimationFrame',
  'HTMLElement', 'Image', 'OffscreenCanvas', 'Worker', 'globalThis', 'self'])

function references(source) {
  const failures = []
  function visit(node, parent, field) {
    if (!node || !node.type) return
    if (node.type === 'Identifier' && hostNames.has(node.name)) {
      const property = field === 'property' && parent.type === 'MemberExpression' ||
        field === 'key' && (parent.type === 'Property' || parent.type === 'MethodDefinition')
      if (!property || parent.computed) failures.push(node.name + ' at line ' + node.loc.start.line)
    }
    for (const [key, child] of Object.entries(node)) {
      if (Array.isArray(child)) child.forEach(entry => visit(entry, node, key))
      else visit(child, node, key)
    }
  }
  visit(acorn.parse(source, {ecmaVersion: 2020, locations: true}))
  return failures
}

function check(directory) {
  for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
    const name = path.join(directory, entry.name)
    if (entry.isDirectory()) check(name)
    else if (name.endsWith('.js')) {
      const failures = references(fs.readFileSync(name, 'utf8'))
      assert.deepStrictEqual(failures, [], name + ': ' + failures.join(', '))
    }
  }
}

assert.strictEqual(references('transport.fetch(url); ({fetch(url) {return url}})').length, 0)
assert.strictEqual(references('typeof requestAnimationFrame; new Worker(url); ({fetch})').length, 3)
check('sdk/js')
check('adapters/wasm/lightweight')

const {moduleGraph, webSources} = require('../../scripts/sdk_modules')
function privateModule(consumer, entries = {}, source = 'module.exports = {use,extra}') {
  return webSources([['a.js', {source: consumer, dependencies: {'./b': 'b.js'}}],
    ['b.js', {source, dependencies: {}}]], {main: 'a.js', ...entries})[1]
}
assert.strictEqual(privateModule("const {use: local} = require('./b')"), 'module.exports = {use}')
const full = 'module.exports = {use,extra}'
for (const consumer of [
  "const {use} = require('./b'); const namespace = require('./b')",
  "const {use, ...more} = require('./b')",
  "const {['use']: use} = require('./b')",
  "const {use} = require('./b'); function more() { return require('./b') }"
]) assert.strictEqual(privateModule(consumer), full)
assert.strictEqual(privateModule("const {use} = require('./b')", {api: 'b.js'}), full)
for (const source of ['module.exports = {use,other: extra}', 'module.exports = {use, ...more}',
  'module.exports = {use,extra}; exports.sideEffect()'])
  assert.strictEqual(privateModule("const {use} = require('./b')", {}, source), source)
const {browser, worker, mini} = require('../../scripts/stage_lightweight_sdk')
const shipped = moduleGraph(process.cwd(), {...browser, ...worker})
const shippedPaths = new Set([...shipped.keys(), ...moduleGraph(process.cwd(), mini).keys()])
// Test-only implementations belong in tests/reference. The only remaining
// standalone sources are the Emscripten clock and the host's stream adapter.
const hostOnly = new Set(['adapters/wasm/clock.js', 'adapters/browser/imagery_stream.js'])
function checkRuntimeTree(directory) {
  for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
    const file = directory + '/' + entry.name
    if (entry.isDirectory()) checkRuntimeTree(file)
    else if (file.endsWith('.js')) assert(shippedPaths.has(file) || hostOnly.has(file),
      'Unowned JavaScript in the SDK tree: ' + file)
  }
}
checkRuntimeTree('sdk/js')
checkRuntimeTree('adapters')
for (const retired of ['adapters/webgl/world_display_plan.js', 'sdk/js/resources/resource_ledger.js',
  'adapters/webgl/terra_webgl_renderer.js', 'adapters/wasm/terra_globe_runtime.js']) {
  assert(!shipped.has(retired), 'Retired module in desktop Web package: ' + retired)
}

// Run the actual private export transform before minification, without staging a release.
function pageReaders(entries) {
  const graph = [...moduleGraph(process.cwd(), entries)]
  const sources = webSources(graph, entries), readers = {}
  for (const file of ['request_pages', 'draw_pages']) {
    const index = graph.findIndex(([id]) => id === 'adapters/wasm/lightweight/' + file + '.js')
    const mod = {}
    Function('module', sources[index])(mod)
    Object.assign(readers, mod.exports)
  }
  return readers
}
const packed = pageReaders(worker), viewer = pageReaders(browser), mixed = pageReaders({...browser, ...worker})
for (const name of ['REQUEST_BYTES', 'REQUEST_PAGE_ROWS', 'MAXIMUM_REQUEST_PAGES', 'DRAW_BYTES', 'DRAW_PAGE_ROWS'])
  assert(Number.isInteger(packed[name]) && packed[name] === viewer[name], name)
for (const name of ['readRequestRow', 'unpackRequestPages', 'readDrawRow']) {
  assert.strictEqual(packed[name], undefined, name)
  assert.strictEqual(typeof viewer[name], 'function', name)
  assert.strictEqual(typeof mixed[name], 'function', name)
}

// A numeric exchange must pass packed=true to both ABI reads and return
// transferable pages. The mixed graph, like Direct, must retain all readers.
async function exchangePages() {
  const {TerrainCoreWorkerEndpoint} = require('../../adapters/wasm/lightweight/core_worker_endpoint')
  const {TerrainCoreExecutor} = require('../../adapters/wasm/lightweight/core_facade')
  const {PackedBatchCore} = require('../../adapters/wasm/lightweight/packed_abi')
  const {ViewerBatchCore, TerrainBatchCore} = require('../../adapters/wasm/lightweight/terra_abi')
  const requests = new Uint8Array(packed.REQUEST_BYTES), draws = new Uint8Array(packed.DRAW_BYTES)
  requests[0] = 2; draws[0] = 3; draws[24] = 1
  // Exercise the real page readers with one shared scratch area. Each
  // numeric call replaces its predecessor's bytes before the reply leaves.
  function pageCore(Core) {
    return Object.assign(Object.create(Core.prototype), {
      scratch: 0, memory: {buffer: new ArrayBuffer(64 + draws.length)},
      ok(name) {
        this.heapBytes.fill(0)
        this.view.setUint32(0, 1, true)
        this.view.setUint32(8, 3, true)
        this.heapBytes.set(name === 'terra_read_draws' ? draws : requests, 64)
      }
    })
  }
  const wire = pageCore(PackedBatchCore), direct = pageCore(TerrainBatchCore)
  const rows = direct.readRequests(1, true).requests
  const objects = direct.readDraws(1).draws
  const web = pageCore(ViewerBatchCore)
  assert.strictEqual(web.sampleSurface, undefined)
  assert.deepStrictEqual([...web.unpackRequestPages([web.readRequests(1, true, 1, 1, true).requests])], rows)
  assert.deepStrictEqual(web.readDraws(1).draws, objects)
  assert.deepStrictEqual(web.readDraws(1, 0, 1, true).draws, draws)
  assert.deepStrictEqual(direct.readRequests(1, true, 1, 1, true).requests, requests)
  assert.deepStrictEqual(direct.readDraws(1, 0, 1, true).draws, draws)
  const core = {
    dimension: 64, stats() {}, cameraSnapshot() {}, releaseCut() {}, destroy() {},
    step: () => ({valid: true, snapshotReady: true, patchCount: 1, revision: 1}),
    beginCut: () => ({handle: 1, complete: true}),
    readRequests(rev, begin, n, max, raw) { assert.strictEqual(raw, true); return wire.readRequests(rev, begin, n, max, raw) },
    readDraws(handle, first, n, raw) { assert.strictEqual(raw, true); return wire.readDraws(handle, first, n, raw) }
  }
  const tasks = {destroy() {}, runBackground(steps) {
    let result
    do { result = steps.next() } while (!result.done)
    return {promise: Promise.resolve(result.value)}
  }}
  let reply
  const endpoint = new TerrainCoreWorkerEndpoint({tasks, facade: new TerrainCoreExecutor({tasks, core}),
    port: {subscribe() {}, postMessage(m, tx) { if (m.type === 'results') reply = {result: m.results[0], tx} }}})
  try {
    endpoint.receive({type: 'batch', operations: [{id: 1, method: 'exchange', request: {threshold: 1, capture: true}}]})
    await new Promise(resolve => setImmediate(resolve))
    assert.ifError(reply.result.error)
    const {value} = reply.result
    wire.heapBytes.fill(0)
    assert.deepStrictEqual(reply.tx, [requests.buffer, draws.buffer])
    assert.strictEqual(reply.tx[0], value.requests[0].buffer)
    assert.strictEqual(reply.tx[1], value.capture.pages[0].buffer)
    assert.strictEqual([...viewer.unpackRequestPages(value.requests)][0].kind, 2)
    assert.deepStrictEqual([...direct.unpackRequestPages(value.requests)], rows)
    assert.deepStrictEqual([...mixed.unpackRequestPages(value.requests)], [...viewer.unpackRequestPages(value.requests)])
    const view = new DataView(value.capture.pages[0].buffer)
    assert(packed.validDraw(view, 0))
    assert.deepStrictEqual(objects[0], viewer.readDrawRow(view, 0))
    assert.strictEqual(packed.drawSlot(view, 0), mixed.readDrawRow(view, 0).slot)
  } finally { await endpoint.stop() }
}
exchangePages().catch(error => { console.error(error); process.exitCode = 1 })
