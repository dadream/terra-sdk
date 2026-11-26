'use strict'

const assert = require('assert')
const {installTerrainCoreWorker} = require('../../adapters/wasm/lightweight/core_worker_bootstrap')
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return {promise, resolve, reject} }
async function flush() { for (let i = 0; i < 30; ++i) await Promise.resolve() }
function scope() {
  const listeners = new Set(), messages = []
  return {listeners, messages, closed: 0, performance: {now: () => 0}, setTimeout, clearTimeout,
    addEventListener(type, listener) { assert.strictEqual(type, 'message'); listeners.add(listener) },
    removeEventListener(type, listener) { listeners.delete(listener) },
    postMessage(message) { messages.push(message) }, close() { ++this.closed; listeners.clear() },
    message(value) { for (const listener of listeners) listener({data: value}) }}
}
function core(failure = null) {
  return {dimension: 2, closed: false, stats: () => ({wasmMemoryBytes: 65536, captures: 0}),
    destroy() { if (failure) throw failure; this.closed = true }}
}
async function main() {
  {
    const platform = scope(), loading = deferred(), raw = core()
    const ready = installTerrainCoreWorker(platform, {createCore: () => loading.promise})
    platform.message({type: 'stop'}); loading.resolve(raw)
    const endpoint = await ready; await endpoint.stopped; await flush()
    assert(raw.closed && platform.closed === 1 && platform.listeners.size === 0)
    assert.deepStrictEqual(platform.messages.map(message => message.type), ['ready', 'stopped'])
    assert.strictEqual(platform.messages[1].stats.jobs, 0)
  }
  {
    const platform = scope()
    await assert.rejects(installTerrainCoreWorker(platform, {createCore: async () => { throw Error('Load failed') }}), /Load failed/)
    await flush()
    assert.deepStrictEqual(platform.messages.map(message => message.type), ['failure', 'stopped'])
    assert.strictEqual(platform.closed, 1)
  }
  {
    const platform = scope(), raw = core(Error('Native destroy failed')), loading = deferred()
    const ready = installTerrainCoreWorker(platform, {createCore: () => loading.promise})
    platform.message({type: 'stop'}); loading.resolve(raw)
    const endpoint = await ready
    await assert.rejects(endpoint.stopped, /Native destroy failed/); await flush()
    assert(!platform.messages.some(message => message.type === 'stopped'), 'Failed endpoint stop became a false bootstrap cleanup receipt')
    assert(platform.messages.some(message => message.type === 'failure'))
    assert.strictEqual(platform.closed, 0)
    // No genuine Worker was created in this fault-injection case.
    await endpoint.tasks.destroy(); platform.close()
  }
  {
    const platform = scope(), raw = core(Error('Cleanup failed'))
    raw.stats = () => { throw Error('Initialization failed') }
    await assert.rejects(installTerrainCoreWorker(platform, {createCore: async () => raw}), /Initialization failed/)
    await flush()
    assert.deepStrictEqual(platform.messages.map(message => message.type), ['failure'])
    assert.strictEqual(platform.closed, 1)
  }
  console.log('Core Worker bootstrap: early stop survives loading; startup/endpoint cleanup failures cannot forge a drained receipt')
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1 })
