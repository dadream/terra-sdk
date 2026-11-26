'use strict'

const assert = require('assert')
const {WebGLRenderHAL} = require('../../adapters/webgl/render_hal')

function observe(promise) {
  const result = {settled: false}
  promise.then(value => Object.assign(result, {settled: true, value}), error => Object.assign(result, {settled: true, error}))
  return result
}
async function flush() { for (let i = 0; i < 12; ++i) await Promise.resolve() }
function platform(mode = 'sync', options = {}) {
  let serial = 0, time = 0
  const tokens = [], deleted = [], errors = [], listeners = new Map()
  const gl = {NO_ERROR: 0, OUT_OF_MEMORY: 1, INVALID_VALUE: 2, ALREADY_SIGNALED: 3, CONDITION_SATISFIED: 4,
    TIMEOUT_EXPIRED: 5, WAIT_FAILED: 6, MAX_TEXTURE_SIZE: 7, ARRAY_BUFFER: 8, ELEMENT_ARRAY_BUFFER: 9,
    canvas: {addEventListener(name, fn) { listeners.set(name, fn) }, removeEventListener(name) { listeners.delete(name) }},
    lost: false, queries: 0, allocation: 0, failAllocation: 0, throwUpload: false, failUpload: false,
    getParameter: name => name === 7 ? 4096 : 0, isContextLost() { return this.lost },
    createBuffer() { return ++this.allocation === this.failAllocation ? null : {id: ++serial, kind: 'buffer'} },
    createTexture() { return ++this.allocation === this.failAllocation ? null : {id: ++serial, kind: 'texture'} },
    bindBuffer() {}, bindTexture() {}, pixelStorei() {}, texParameteri() {},
    bufferData() {
      if (this.throwUpload) { this.throwUpload = false; throw Error('native upload exception') }
      if (this.failUpload) { this.failUpload = false; errors.push(1, 2) }
    },
    texImage2D(...args) { if (args[args.length - 1].invalid) errors.push(2) },
    getError() { ++this.queries; return errors.length ? errors.shift() : 0 },
    deleteBuffer(value) { assert(!this.lost); deleted.push(value) }, deleteTexture(value) { assert(!this.lost); deleted.push(value) },
    flush() {}, finish() { time += 11; for (const token of tokens) token.ready = true },
    deleteSync(token) { assert(!this.lost); token.deleted = true },
    viewport() {}, getExtension: () => null
  }
  if (mode === 'sync') {
    gl.fenceSync = () => {
      if (options.loseOnFence) { gl.lost = true; return null }
      if (options.noFence) return null
      const token = {ready: false}; tokens.push(token); return token
    }
    gl.clientWaitSync = (token, flags, timeout) => {
      assert.strictEqual(flags, 0); assert.strictEqual(timeout, 0)
      return token.failed ? gl.WAIT_FAILED : token.ready ? gl.ALREADY_SIGNALED : gl.TIMEOUT_EXPIRED
    }
  } else if (mode === 'query') {
    const timer = {TIMESTAMP_EXT: 11, TIME_ELAPSED_EXT: 12, QUERY_COUNTER_BITS_EXT: 13, QUERY_RESULT_AVAILABLE_EXT: 14,
      getQueryEXT(target) { assert.strictEqual(this, timer); return target === 11 ? 0 : 64 },
      createQueryEXT() { const token = {ready: false}; tokens.push(token); return token },
      beginQueryEXT(target, token) { assert.strictEqual(target, 12); token.started = true }, endQueryEXT() {},
      getQueryObjectEXT(token, query) { assert.strictEqual(query, 14); return token.ready },
      deleteQueryEXT(token) { assert(!gl.lost); token.deleted = true }}
    gl.getExtension = name => name === 'EXT_disjoint_timer_query' ? timer : null
  }
  const hal = new WebGLRenderHAL(gl, {nowMs: () => time, maximumPolls: 1, ...options})
  return {gl, hal, tokens, deleted, listeners, signal() { for (const token of tokens) token.ready = true }}
}
const buffer = () => ({kind: 'buffer', target: 'vertex', bytes: 12, data: new Float32Array([1, 2, 3])})
const pixels = () => ({kind: 'texture', width: 1, height: 1, bytes: 4, pixels: new Uint8Array([1, 2, 3, 255])})

async function acceptedAndRetired() {
  const p = platform(), {hal, gl} = p
  const upload = hal.uploadBatch([buffer(), pixels()]), completed = observe(upload.completion)
  assert(upload.accepted); assert.strictEqual(hal.stats().resources, 2); assert.strictEqual(gl.queries, 1)
  const retired = observe(hal.retire(upload.handles))
  assert.throws(() => hal.resource(upload.handles[0]), error => error.code === 'stale_gpu_handle')
  assert.throws(() => hal.destroy(), /still owns/)
  hal.poll(); await flush(); assert(!completed.settled && !retired.settled)
  assert.strictEqual(p.deleted.length, 0)
  p.signal(); hal.poll(); await flush()
  assert(completed.settled !== retired.settled, 'One poll exceeded its one-receipt budget')
  assert.strictEqual(p.deleted.length, retired.settled ? 2 : 0)
  hal.poll(); await flush(); assert(completed.settled && retired.settled); assert.strictEqual(p.deleted.length, 2)
  assert.strictEqual(hal.stats().resources, 0); assert.strictEqual(hal.stats().completions, 0)
  assert(p.tokens.every(token => token.deleted)); hal.destroy(); assert.strictEqual(p.listeners.size, 0)
}

async function failedBatch() {
  for (const reason of ['allocation', 'gl-error', 'throw', 'native-image']) {
    const p = platform(), {hal, gl} = p
    const root = hal.uploadBatch([pixels()]); p.signal(); hal.poll(); await root.completion
    let items = [buffer(), pixels()]
    if (reason === 'allocation') gl.failAllocation = gl.allocation + 2
    if (reason === 'gl-error') gl.failUpload = true
    if (reason === 'throw') gl.throwUpload = true
    if (reason === 'native-image') items = [{kind: 'texture', bytes: 4, width: 1, height: 1, image: {width: 1, height: 1, native: {invalid: true}}}]
    const failed = hal.uploadBatch(items), cleanup = observe(failed.completion)
    assert(!failed.accepted && failed.error, reason)
    assert.strictEqual(hal.resource(root.handles[0]).kind, 'texture', 'Failed candidate invalidated old coverage')
    assert.strictEqual(p.deleted.length, 0); assert(!cleanup.settled)
    for (const handle of failed.handles) assert.throws(() => hal.resource(handle), /stale|retiring/)
    p.signal(); hal.poll(); await flush(); assert(cleanup.settled)
    assert.strictEqual(hal.stats().resources, 1)
    // All prior GL errors were consumed at the failed transaction boundary.
    const next = hal.uploadBatch([buffer()]); assert(next.accepted); p.signal(); hal.poll(); await next.completion
    const retire = hal.retire(root.handles.concat(next.handles)); p.signal(); hal.poll(); await retire; hal.destroy()
  }
}

async function contextFence() {
  const p = platform(), {hal, gl} = p, changes = []
  hal.onContextChange(value => changes.push(value))
  const upload = hal.uploadBatch([buffer()]), done = observe(upload.completion)
  gl.lost = true; hal.poll(); await flush()
  assert(done.settled); assert.strictEqual(done.value.reason, 'context-lost')
  assert.strictEqual(hal.stats().resources, 0); assert.strictEqual(p.deleted.length, 0)
  assert(!p.tokens[0].deleted); assert.throws(() => hal.uploadBatch([buffer()]), /lost/)
  gl.lost = false; hal.contextRestored(); assert.strictEqual(changes.length, 2)
  assert.strictEqual(hal.stats().epoch, 2); assert.throws(() => hal.resource(upload.handles[0]), /stale/)
  const next = hal.uploadBatch([buffer()]); p.signal(); hal.poll(); await next.completion
  const retirement = hal.retire(next.handles); hal.finishPending('destroy'); await retirement; hal.destroy()

  const duringFence = platform('sync', {loseOnFence: true})
  const failed = duringFence.hal.uploadBatch([buffer()])
  assert(!failed.accepted); assert.strictEqual((await failed.completion).reason, 'context-lost')
  duringFence.hal.destroy()
}

async function completionModes() {
  const query = platform('query'), uploaded = query.hal.uploadBatch([pixels()]), done = observe(uploaded.completion)
  query.hal.poll(); await flush(); assert(!done.settled)
  query.signal(); query.hal.poll(); await flush(); assert.strictEqual(done.value.reason, 'query')
  const retire = query.hal.retire(uploaded.handles); query.signal(); query.hal.poll(); await retire; query.hal.destroy()
  for (const p of [platform('none'), platform('sync', {noFence: true})]) {
    const result = p.hal.uploadBatch([buffer()]), observed = observe(result.completion)
    assert.strictEqual(p.hal.stats().fallbackCompletions, 1)
    p.hal.poll(); await flush(); assert(!observed.settled)
    assert.throws(() => p.hal.finishPending('idle'), /pressure or destroy/)
    p.hal.finishPending('pressure'); await flush(); assert.strictEqual(observed.value.reason, 'finish-pressure')
    const retirement = p.hal.retire(result.handles); p.hal.finishPending('destroy'); await retirement
    assert.strictEqual(p.hal.stats().blockingFinishes, 2); assert.strictEqual(p.hal.stats().maximumFinishMs, 11); p.hal.destroy()
  }
  const capped = platform('sync', {maximumCompletions: 1}), batch = capped.hal.uploadBatch([buffer()])
  assert.throws(() => capped.hal.uploadBatch([pixels()]), /completion limit/)
  assert.throws(() => capped.hal.retire(batch.handles), /completion limit/)
  assert(capped.hal.resource(batch.handles[0])) // Failed admission did not mutate ownership.
  capped.signal(); capped.hal.poll(); await batch.completion
  const retired = capped.hal.retire(batch.handles); capped.signal(); capped.hal.poll(); await retired; capped.hal.destroy()

  const fair = platform('sync'), first = fair.hal.uploadBatch([buffer()]), second = fair.hal.uploadBatch([pixels()])
  fair.tokens[0].failed = true; fair.tokens[1].ready = true
  fair.hal.poll(); await flush(); assert.strictEqual(fair.hal.stats().fallbackCompletions, 1)
  fair.hal.poll(); await second.completion
  assert.strictEqual(fair.hal.stats().completions, 1, 'Failed head receipt starved a later completion')
  fair.hal.finishPending('pressure'); await first.completion
  const end = fair.hal.retire(first.handles.concat(second.handles)); fair.hal.finishPending('destroy'); await end; fair.hal.destroy()
}

async function main() {
  await acceptedAndRetired(); await failedBatch(); await contextFence(); await completionModes()
  console.log('RenderHAL: bounded validated uploads, retained failed batches, asynchronous GPU receipts, context epochs, query/fence modes and measured finish fallback passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
