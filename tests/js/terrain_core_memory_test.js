'use strict'

const assert = require('assert'), fs = require('fs')
const {instantiate} = require('../../adapters/wasm/lightweight/terra_abi')

async function main() {
  const bytes = fs.readFileSync(process.argv[2]), config = {radius: 6378000, heightScale: .015625}
  const module = await WebAssembly.compile(bytes)
  assert(WebAssembly.Module.imports(module).some(row => row.module === 'env' && row.name === 'memory' && row.kind === 'memory'),
    'The numeric binary does not use the host-bounded memory')
  const cases = []
  for (const maximumMiB of [16, 24, 48]) {
    const maximumMemoryBytes = maximumMiB * 1024 * 1024
    const core = await instantiate(bytes, {...config, maximumMemoryBytes})
    try {
      assert.strictEqual(core.stats().wasmMaximumBytes, maximumMemoryBytes)
      const view = new Uint8Array(core.memory.buffer), pointer = core.exports.terra_alloc(18 * 1024 * 1024)
      if (maximumMiB === 16) assert.strictEqual(pointer, 0, 'Native malloc exceeded the supplied memory limit')
      else {
        assert(pointer > 0); assert.strictEqual(view.byteLength, 0, 'Growing imported memory did not invalidate the old view')
        core.exports.terra_free(pointer)
      }
      const highWater = core.memory.buffer.byteLength
      assert(highWater <= maximumMemoryBytes)
      assert.strictEqual(core.exports.terra_alloc(64 * 1024 * 1024), 0, 'Oversized allocation bypassed the configured limit')
      assert.throws(() => core.memory.grow(maximumMiB * 16 + 1), RangeError)
      // Refusal does not corrupt the context or hide the retained high water.
      core.setCamera({width: 320, height: 180, longitude: 0, latitude: 0, range: 12756000})
      const state = core.step(.1, {topologyChanges: 0})
      assert(state.snapshotReady); assert.strictEqual(core.memory.buffer.byteLength, highWater)
      const requests = core.readRequests(state.revision, true)
      assert.strictEqual(requests.requests.filter(row => row.kind === 1).length, 8)
      cases.push({maximumMiB, highWater, refusedAboveLimit: true})
    } finally { core.destroy() }
  }
  for (const options of [{maximumMemoryBytes: 8 * 1024 * 1024}, {maximumMemoryBytes: 48 * 1024 * 1024 + 1},
    {initialMemoryBytes: 32 * 1024 * 1024, maximumMemoryBytes: 24 * 1024 * 1024}])
    await assert.rejects(instantiate(bytes, {...config, ...options}), /linear memory capacity/)

  // Exercise the injected platform/path contract using the actual Wasm engine.
  // This checks adapter receivers/imports, not WX device API availability.
  let memory = null, receivedPath = null
  const platform = {
    Memory: function (description) { memory = new WebAssembly.Memory(description); return memory },
    async instantiate(source, imports) {
      assert.strictEqual(this, platform); receivedPath = source; assert.strictEqual(imports.env.memory, memory)
      return WebAssembly.instantiate(bytes, imports)
    }
  }
  const core = await instantiate('/package/terrain.wasm', {...config, maximumMemoryBytes: 24 * 1024 * 1024}, {webAssembly: platform})
  assert.strictEqual(core.memory, memory); assert.strictEqual(receivedPath, '/package/terrain.wasm'); core.destroy()
  await assert.rejects(instantiate(bytes, config, {webAssembly: {instantiate: WebAssembly.instantiate}}), /needs Memory/)
  console.log('Terrain memory: actual imported-memory limits, native/host growth refusal, preserved context, high water and injected platform passed', JSON.stringify(cases))
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1 })
