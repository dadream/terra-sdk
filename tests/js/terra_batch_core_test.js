'use strict'
const assert = require('assert'), fs = require('fs'), path = require('path')
const {instantiate, STATUS} = require('../../adapters/wasm/lightweight/terra_abi')

async function main() {
  const [wasmPath, oldWasmPath] = process.argv.slice(2)
  assert(wasmPath && oldWasmPath, 'Expected batch Wasm and previous ABI Wasm')
  const config = {radius: 6378000, heightScale: .015625}
  await assert.rejects(instantiate(fs.readFileSync(oldWasmPath), config), /Unsupported terrain batch ABI/)
  const core = await instantiate(fs.readFileSync(wasmPath), config)
  try {
    const camera = {width: 640, height: 360, longitude: 0, latitude: 0, range: 12756000}
    core.setCamera(camera)
    assert.throws(() => core.setCamera({...camera, width: 1.5}), /Invalid integer/)
    assert.throws(() => core.setCamera({...camera, targetHeight: NaN}), /Invalid numeric/)
    const state = core.step(.1, {topologyChanges: 0})
    const requests = core.readRequests(state.revision, true).requests.filter(row => row.kind === 1)
    assert.strictEqual(requests.length, 8)
    const directory = path.resolve(__dirname, '../../testdata/miniprogram/navigation_terrain')
    const catalogue = JSON.parse(fs.readFileSync(path.join(directory, 'terrain-records.json')))
    const payload = fs.readFileSync(path.join(directory, 'terrain-records.bin'))
    assert.deepStrictEqual(core.submitRecords([{...requests[0], status: 1}]), [STATUS.invalid])
    assert.deepStrictEqual(core.submitRecords([{...requests[0], data: new Uint8Array([0, 0, 0])}]), [STATUS.badRecord])
    for (let i = 0; i < requests.length; i += 2) {
      const inputs = requests.slice(i, i + 2).map(row => {
        const input = catalogue.records.find(record => record.key.join('/') === [row.kind, ...row.id].join('/'))
        assert(input && input.status === 200)
        return {...row, data: payload.subarray(input.offset, input.offset + input.bytes)}
      })
      assert.deepStrictEqual(core.submitRecords(inputs), [0, 0])
    }
    let ready
    for (let i = 0; i < 20; ++i) ready = core.step(.1, {topologyChanges: 0})
    const cut = core.beginCut(ready.revision)
    assert(!core.captureCut(cut.handle, 1).complete)
    core.step(.1, {topologyChanges: 0})
    assert.throws(() => core.captureCut(cut.handle, 1), /status 3/)
    assert(core.stats().captureMetadataBytes > 0, 'Failed partial capture silently refunded held inputs')
    core.releaseCut(cut.handle)
    ready = core.step(.1, {topologyChanges: 0})
    const complete = core.beginCut(ready.revision)
    assert(core.captureCut(complete.handle, 8).complete)
    const draw = core.readDraws(complete.handle).draws.find(row => row.valid)
    const before = core.sampleSurface(complete.handle, draw.slot, 0, 256)
    // Force actual memory.grow while the native snapshot owns its inputs.
    // Borrowed views detach; offsets/leases remain usable after reacquisition.
    const oldView = new Uint8Array(core.memory.buffer)
    core.memory.grow(1)
    assert.strictEqual(oldView.byteLength, 0)
    const after = core.sampleSurface(complete.handle, draw.slot, 0, 256)
    assert.deepStrictEqual(after, before)
    assert.deepStrictEqual(core.evict([{level: draw.level, id: draw.id, node: true}]), [STATUS.invalid],
      'Permanent root coverage was evicted')
    core.releaseCut(complete.handle)
    assert.strictEqual(core.stats().captures, 0)
  } finally {
    const memory = core.memory
    core.destroy()
    assert.strictEqual(core.memory, null)
    const prefix = new Uint8Array(memory.buffer, 0, 256).slice()
    assert.throws(() => core.setCamera({width: 1, height: 1}), /destroyed/)
    assert.throws(() => core.step(.1), /destroyed/)
    assert.throws(() => core.submitRecords([]), /destroyed/)
    assert.deepStrictEqual(new Uint8Array(memory.buffer, 0, 256), prefix, 'Use after destroy wrote to freed workspace')
  }
  core.destroy()
  console.log('Terrain batch ABI lifecycle and memory-view contract passed')
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1 })
