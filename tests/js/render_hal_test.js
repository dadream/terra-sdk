'use strict'

const assert = require('assert')
const {WebGLRenderHAL} = require('../../adapters/webgl/render_hal')
const {createSurfaceProgram} = require('../../adapters/webgl/lightweight_surface')
const {SurfaceVertexArrays, locations} = require('../../adapters/webgl/surface_vertex_arrays')
const {validateAfterDraw} = require('../../adapters/browser/fenced_validation')
const {measureImagery} = require('../../adapters/webgl/visible_imagery_demand')
const {sunDirection} = require('../../adapters/webgl/viewer_environment')

{
  const sun = (sunAzimuthDegrees, sunZenithDegrees, center) =>
    sunDirection({sunAzimuthDegrees,sunZenithDegrees},center)
  const close = (a,b) => assert(a.every((x,i)=>Math.abs(x-b[i])<1e-10), a+' != '+b)
  close(sun(0,0),[0,0,1])
  close(sun(90,90,{longitude:90,latitude:0}),[0,0,-1])
  close(sun(0,90,{longitude:0,latitude:90}),[0,0,-1])
  for (const [longitude,latitude] of [[117.1,36.2],[-75,-34],[180,0],[0,-90]]) {
    const lon=longitude*Math.PI/180,lat=latitude*Math.PI/180
    const up=[Math.sin(lon)*Math.cos(lat),Math.sin(lat),Math.cos(lon)*Math.cos(lat)]
    close(sun(135,0,{longitude,latitude}),up)
    for(const z of [35,89,115]){
      const direction=sun(25,z,{longitude,latitude})
      close([Math.hypot(...direction),direction.reduce((dot,x,i)=>dot+x*up[i],0)],[1,Math.cos(z*Math.PI/180)])
    }
  }
}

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

async function boundedTextureGroup() {
  let time = 0, alarm, delay
  const p = platform('sync',{nowMs:() => time, maximumBatch:2}), {hal,gl} = p
  const policy = {interactive:false, maximumEntries:64, delayMs:250, textureDelayMs:48}
  hal.uploadGrouping = {select:() => policy, schedule(callback, ms) {alarm = callback; delay = ms}, cancel() {}}
  hal.validateAfterFence = async check => check()
  for (const [entry,deadline,flushEarly] of [[pixels,48],[buffer,250],[pixels,48,true],[buffer,250,true]]) {
    const batch = hal.uploadBatch([entry()], true)
    const count = gl.queries
    assert.equal(delay, deadline)
    hal.lastDrawAt = time - 90
    assert.equal(hal.canFlushUploads(), true, 'Never wait for an image after the last response')
    assert.equal(hal.canFlushUploads(true), entry === buffer, 'Only a lone idle image can wait for the next one')
    hal.lastDrawAt = time - 8
    assert.equal(hal.canFlushUploads(true), true, 'Keep streaming during visible progress')
    if (flushEarly) {
      hal.flushUploadGroup(true)
      assert.equal(hal.canUpload(), entry === pixels, 'A late image cannot extend a flushed terrain presentation')
      if (entry === buffer) assert.throws(() => hal.uploadBatch([pixels()], true), /validating/)
    } else {
      time += 48
      assert.equal(hal.canUpload(), entry === buffer)
      alarm()
      assert.equal(hal.canFlushUploads(true), false)
    }
    await flush()
    assert.equal(gl.queries,count, 'No GL validation before a physical receipt')
    p.signal(); hal.poll()
    const receipt = await batch.ready
    assert(receipt.accepted && hal.canUpload())
    assert.equal(gl.queries,count+1, 'Validate every group exactly once')
    const retirement = hal.retire(receipt.handles)
    p.signal(); hal.poll()
    await retirement
  }
  // A burst can span many one-texture calls in the same timer window.
  // Geometry still needs the whole cut and uses the larger policy limit.
  for (const entry of [pixels, buffer]) {
    const before = gl.queries
    const first = hal.uploadBatch([entry(), entry()], true)
    hal.lastDrawAt = time - 90
    assert.equal(hal.canFlushUploads(true), true)
    const second = hal.uploadBatch([entry(), entry()], true)
    assert.equal(hal.canFlushUploads(true), entry === buffer)
    if (entry === buffer) hal.flushUploadGroup()
    assert.equal(hal.canUpload(), false)
    p.signal()
    hal.poll()
    await flush()
    assert.equal(gl.queries, before, 'A batch still needs the last transfer receipt')
    hal.poll()
    const receipts = await Promise.all([first.ready, second.ready])
    assert(receipts.every(r => r.accepted))
    assert.equal(gl.queries, before + 1)
    for (const r of receipts) {
      const retired = hal.retire(r.handles)
      p.signal(); hal.poll(); await retired
    }
  }
  hal.destroy()
}

async function feedbackAfterUpload() {
  for (const entry of [buffer, pixels]) {
    const p = platform(), {hal, gl} = p
    const policy = {interactive:false, maximumEntries:64, delayMs:250}
    hal.uploadGrouping = {select:() => policy, schedule() {}, cancel() {}}
    hal.validateAfterFence = async check => check()
    const batch = hal.uploadBatch([entry()], true), group = hal.uploadGroup
    const images = {}, spec = {revision:1, viewVersion:1, images}
    const cut = {spec, resolved:[{slot:0, visible:true, subtiles:[]}]}
    let wakes = 0
    const pipeline = {renderHAL:hal, displayedCut:cut, gpuBytes:0, maximumGpuBytes:1e6,
      inputBytes:() => 0, inputCapacity:() => 1e6, wake() { ++wakes }}
    const scene = {images, pipeline, navigation:{version:1}, previewVersion:1, view:{width:64,height:64}}
    const feedback = measureImagery(scene, {revision:1}, {check() {}}, 1)
    assert(group.closed && group.sealed)
    assert.equal(!!group.interrupted, entry === buffer)
    assert.equal(gl.queries, 0, 'The GL error query still needs its receipt')
    p.signal(); hal.poll()
    const receipt = await batch.ready
    assert(receipt.accepted && !hal.validating && !hal.canUpload(), 'Reserve the next gap for depth feedback')
    ++scene.previewVersion
    await assert.rejects(feedback, e => e.name === 'AbortError')
    assert(hal.canUpload() && wakes === 1, 'A cancelled measurement must unblock queued uploads')
    const retirement = hal.retire(receipt.handles)
    p.signal(); hal.poll()
    await retirement
    hal.destroy()
  }
}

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

async function coldTextureValidation(suspended, period = 16, useClock = false, firstFenceMs = 0, idle = false) {
  const start = idle ? period * 10 + 4 : 0
  let now = start, probes = 0, issuedAt
  const scheduled = new Set(), checks = []
  const schedule = (callback, delay) => {
    const item = {callback, at:now + delay}
    scheduled.add(item)
    return item
  }
  const tasks = {
    nowMs:() => now,
    platform:{setTimer:schedule, clearTimer:h => scheduled.delete(h),
      displayTime:useClock ? () => now - now % period : undefined,
      scheduleFrame:cb => schedule(() => cb(now), suspended ? 200 : period), cancelFrame:h => scheduled.delete(h)},
    runBackground:iter => ({promise:Promise.resolve(iter.next().value)})
  }
  const hal = {epoch:1, drawVersion:idle ? 1 : 0, lastDrawAt:idle ? start - 90 : undefined,
    completions:new Set(), canRetire:() => true,
    startFence() { const sync = {mode:'sync', at:now}; ++probes; issuedAt = now; this.completions.add(sync); return sync },
    poll() {
      if (probes === 1 && now < issuedAt + firstFenceMs) return
      this.completions.clear()
    }}
  const result = observe(validateAfterDraw(tasks, hal, () => checks.push(now), hal.drawVersion, 1))
  // An initialized canvas can issue a fence before scheduling a timer.
  await flush()
  for (let i = 0; i < 32 && !result.settled; ++i) {
    const next = [...scheduled].sort((a,b) => a.at - b.at)[0]
    assert(next)
    scheduled.delete(next)
    now = next.at
    next.callback()
    await flush()
  }
  assert.equal(result.value, 1)
  assert.equal(probes, firstFenceMs >= period || idle && firstFenceMs > 6 ? 2 : 1)
  if (idle) {
    if (firstFenceMs <= 6) assert.equal(issuedAt, start, 'Issue a non-blocking probe before the synchronous window opens')
    assert(checks[0] >= start + firstFenceMs && checks[0] <= start + 25)
    assert(checks[0] % period <= period - 6, 'Preserve the full end margin after an idle frame')
  } else assert(checks[0] >= (suspended ? 34 : 2 * period) && checks[0] <= 40 + firstFenceMs)
  if (useClock) {
    const phase = checks[0] % period / period
    assert.equal(Math.floor(checks[0] / period), Math.floor(issuedAt / period), 'Stale compositor receipt')
    assert(phase >= .36 && phase < (firstFenceMs ? 1 - 2.5 / period : .64), 'A cold error query must not block either end of a display frame')
  }
  assert.equal(scheduled.size, 0)
  assert.equal(hal.completions.size, 0)
}

function shaderStatusAndCleanup() {
  for (const failure of [null, 'vertex', 'fragment', 'link']) {
    const calls = [], deleted = []
    const gl = {
      VERTEX_SHADER: 'vertex', FRAGMENT_SHADER: 'fragment', getShaderPrecisionFormat: () => ({precision: 23}),
      getParameter: () => 8, createShader: kind => kind, shaderSource() {}, compileShader: kind => calls.push(kind),
      createProgram: () => 'program', attachShader() {}, linkProgram: () => calls.push('link'),
      getProgramParameter() { calls.push('status'); return !failure },
      getShaderParameter(kind) { calls.push('diagnostic'); return kind !== failure },
      getShaderInfoLog: kind => kind + ' failure', getProgramInfoLog: () => 'link failure',
      deleteShader: kind => deleted.push(kind), deleteProgram: p => deleted.push(p),
      getUniformLocation() {}, getAttribLocation() {}
    }
    if (failure) assert.throws(() => createSurfaceProgram(gl), {message:failure + ' failure'})
    else createSurfaceProgram(gl).destroy()
    assert.deepStrictEqual(calls.slice(0, 4), ['vertex', 'fragment', 'link', 'status'])
    assert.strictEqual(calls.includes('diagnostic'), Boolean(failure))
    assert.deepStrictEqual(deleted.sort(), ['fragment', 'program', 'vertex'])
  }
}

async function quietUploadChecksOnlyLastDraw(extraDraws = 8) {
  let now = 0
  const events = [], receipts = [], checks = []
  const tasks = {
    nowMs: () => now,
    platform: {
      setTimer(callback, delay) { events.push({at:now + delay, callback}) }
    },
    runBackground(iterator) { return {promise:Promise.resolve(iterator.next().value)} }
  }
  const hal = {
    epoch:1, drawVersion:0, lastDrawAt:0, blendEnd:0, completions:new Set(),
    canRetire: () => true,
    startFence() {
      const receipt = {mode:'sync', draw:this.drawVersion, at:now}
      receipts.push(receipt)
      this.completions.add(receipt)
      return receipt
    },
    poll() {
      for (const receipt of this.completions) if (now > receipt.at) this.complete(receipt)
    },
    complete(receipt) { this.completions.delete(receipt) }
  }
  for (let frame = 1; frame <= extraDraws; ++frame) {
    events.push({at:frame * 16, callback() {
      hal.lastDrawAt = now
      ++hal.drawVersion
      hal.onValidationDraw?.()
      assert.equal(checks.length,0,'An idle upload cannot validate amid fresh draws')
    }})
  }
  const done = observe(validateAfterDraw(tasks, hal, () => checks.push(now), 0, 1, () => false, true))
  await flush()
  for (let turn = 0; turn < 128 && !done.settled; ++turn) {
    events.sort((a,b) => a.at - b.at)
    const next = events.shift()
    assert(next,'The receipt must schedule another check')
    now = next.at
    next.callback()
    await flush()
  }
  assert.equal(done.value,1)
  assert.equal(receipts.length,1)
  assert.equal(receipts[0].draw,extraDraws)
  assert(receipts[0].at >= hal.lastDrawAt + 34)
  assert(checks[0] > receipts[0].at,'Query must follow the real draw receipt')
  assert.equal(hal.completions.size,0)
  assert.equal(hal.onValidationDraw,null)
}

async function interruptedGeometryNearVsync() {
  let now = 0
  const events = [], queries = []
  const tasks = {
    nowMs:() => now,
    platform:{displayTime:() => now - now % 16,
      setTimer(callback, delay) { events.push({at:now + delay, callback}) }},
    runBackground:it => ({promise:Promise.resolve(it.next().value)})
  }
  const hal = {
    epoch:1, drawVersion:1, lastDrawAt:0, completions:new Set(), canRetire:() => true,
    startFence() {
      const probe = {mode:'sync'}
      this.completions.add(probe)
      return probe
    },
    poll() { if (now >= 48) this.completions.clear() },
    complete(probe) { this.completions.delete(probe) }
  }
  const done = observe(validateAfterDraw(tasks, hal, () => queries.push(now), 1, 1, () => true, true))
  await flush()
  for (let i = 0; i < 48 && !done.settled; ++i) {
    const next = events.shift()
    assert(next)
    now = next.at < 48 ? next.at : Math.max(48.5, next.at)
    if (now >= 48) hal.lastDrawAt = 33
    next.callback()
    await flush()
  }
  assert.equal(done.value, 1)
  assert(queries[0] >= 57 && queries[0] < 65, 'Do not validate an interrupted group during presentation')
  assert.equal(hal.completions.size, 0)
}

async function uploadValidationFrameWindow({suspended = false, lateFrame = false, early = false,
  interrupted = false, interruptedInteractive = false, textureOnly = false, blending = false, fading = false,
  freshDraw = false, redraw = false, loseContext = false, readyAt = 0} = {}) {
  const framePeriod = 1000 / 60
  let now = early ? 101 : 98.8, frameCount = early ? 1 : 0
  const events = [], probes = [], checks = []
  const tasks = {
    nowMs: () => now,
    workPriority: fading ? undefined : 'background',
    platform: {
      displayTime: () => early ? 100 : 84,
      scheduleFrame(callback) {
        const index = frameCount++, time = 100 + index * framePeriod
        const at = suspended ? Infinity : time + (lateFrame && index === 1 ? 2.6 : 0)
        const frame = {at, frame: true, callback: () => callback(time)}
        events.push(frame)
        return frame
      },
      cancelFrame(frame) { frame.cancelled = true },
      setTimer(callback, delay) { events.push({at: now + delay, callback}) }
    },
    runUploadValidation(callback) { callback() },
    runBackground(iterator) { return {promise: Promise.resolve(iterator.next().value)} }
  }
  const hal = {
    epoch: 1, drawVersion: 7, lastDrawAt: early ? 100 : lateFrame ? 95 : 84.8, blending, completions: new Set(),
    canRetire: () => true,
    startFence() {
      const probe = {mode: 'sync'}
      this.completions.add(probe)
      probes.push(now)
      return probe
    },
    poll() { if (now >= readyAt && (!lateFrame || now >= 117)) this.completions.clear() },
    complete(probe) { this.completions.delete(probe) }
  }
  const done = observe(validateAfterDraw(tasks, hal, () => {
    if (hal.epoch !== 1) throw Error('stale epoch')
    return checks.push(now)
  }, 7, 1,
    textureOnly ? undefined : () => interrupted || interruptedInteractive, textureOnly || interrupted || blending))
  function draw() {
    hal.lastDrawAt = now
    ++hal.drawVersion
    hal.onValidationDraw()
    assert.equal(checks.length, 0, 'Do not validate inside the draw callback')
    assert.equal(probes.length, suspended ? 0 : 1, 'Never duplicate a pending probe or start one on a suspended clock')
  }
  if (freshDraw) events.push({at:102.5, callback:draw})
  if (redraw) events.push({at:102.6, callback:draw})
  if (loseContext) events.push({at:102.7, callback() { ++hal.epoch; hal.completions.clear() }})
  for (let turn = 0; turn < 24 && !done.settled; ++turn) {
    events.sort((a, b) => a.at - b.at)
    const event = events.shift()
    assert(event && Number.isFinite(event.at), 'Validation stalled while browser frames were suspended')
    now = event.at
    event.callback()
    await flush()
  }
  if (!loseContext) assert.strictEqual(done.value, 1)
  if (loseContext) {
    assert.match(done.error.message, /stale epoch/)
    assert.deepStrictEqual(checks, [])
    assert.deepStrictEqual(probes, [102.5])
  } else if (suspended) {
    assert(checks[0] >= hal.lastDrawAt + 34)
    assert.strictEqual(probes.length, fading || freshDraw ? 1 : 0)
    if (probes.length) assert(probes[0] >= hal.lastDrawAt + 34 && probes[0] < checks[0])
  } else if (interruptedInteractive && lateFrame) {
    assert.strictEqual(probes.length, 2)
    assert(probes[0] >= 106 && probes[0] < 100 + framePeriod)
    assert(probes[1] >= 106 + framePeriod)
    assert(checks[0] >= probes[1] && checks[0] < hal.lastDrawAt + 34)
  } else {
    const nextFrame = fading && (lateFrame || readyAt >= 100 + framePeriod)
    const presenting = freshDraw && fading
    assert.strictEqual(probes.length, 1 + Number(redraw || nextFrame) + Number(presenting))
    if (presenting) assert(probes[1] >= hal.lastDrawAt + 6 && probes[1] < checks[0],
      'A fresh fade draw needs a post-draw receipt before checking GL')
    if (nextFrame) assert(probes.at(-1) >= 106 + framePeriod && checks[0] > probes.at(-1),
      'A receipt from the last display frame cannot cover this compositor pass')
    if (redraw) assert(probes[1] > hal.lastDrawAt && probes[1] < checks[0], 'Only a fresh probe can cover a replacement draw')
    if (freshDraw) assert.equal(probes[0], 102.5, 'The draw issues its receipt without another timer')
    else assert(probes[0] >= 103 && probes[0] < 106, 'The draw receipt must start before the validation window')
    if (freshDraw && fading) assert(checks[0] >= hal.lastDrawAt + 6,
      'An early texture receipt must not collide with presentation of a new fade frame')
    if (freshDraw && !fading) assert(checks[0] >= hal.lastDrawAt + 6 && checks[0] < 100 + framePeriod - 6,
      'An active draw still needs the post-draw and end-of-frame margins')
    if (readyAt) {
      const end = 100 + Math.ceil((readyAt - 100) / framePeriod) * framePeriod
      assert(checks[0] >= readyAt && checks[0] <= end - 2.5, 'Use a signalled receipt within the remaining frame credit')
    }
    const opening = 106 + (lateFrame ? framePeriod : 0)
    if (early && readyAt <= 100 + framePeriod) assert(checks[0] < 100 + framePeriod, 'Receipt waited a full extra frame')
    assert(checks[0] >= opening && checks[0] < hal.lastDrawAt + 34,
      'Validation must complete within a current frame after the draw receipt')
  }
  for (const time of checks) {
    const age = time - hal.lastDrawAt
    assert(age < .75 * framePeriod || age >= 1.5 * framePeriod,
      'Do not synchronously validate while the previous draw is being presented')
  }
  assert.strictEqual(hal.completions.size, 0)
  assert.strictEqual(hal.onValidationDraw, null)
  assert(events.some(event => event.frame && event.cancelled))
  assert(events.every(event => event.frame && event.cancelled))
}

function rebindIdleVertexArray() {
  const resources = new Map(), deleted = []
  let bound = null, vertexBuffer, created = 0, fail = false
  const gl = {ARRAY_BUFFER:1, ELEMENT_ARRAY_BUFFER:2, FLOAT:3, BYTE:4, UNSIGNED_BYTE:5,
    createVertexArray() { ++created; return {attributes: new Map()} },
    bindVertexArray(vao) { bound = vao },
    enableVertexAttribArray() {},
    bindBuffer(target, buffer) {
      if (target === this.ARRAY_BUFFER) vertexBuffer = buffer
      else bound.indices = buffer
    },
    vertexAttribPointer(index, size, type, normalized, stride, offset) {
      if (fail) throw Error('attribute rejected')
      bound.attributes.set(index, {buffer:vertexBuffer, size, type, normalized, stride, offset})
    },
    deleteVertexArray(vao) { deleted.push(vao) }
  }
  function draw(shaded) {
    const result = {shaded, cellType:'uint8'}
    for (const name of ['positions', 'uv', 'cell', 'indices']) {
      const handle = {}
      resources.set(handle, {native:handle, state:'resident'})
      result[name] = handle
    }
    return result
  }
  const arrays = new SurfaceVertexArrays(gl, resources, 1)
  const first = draw(true), second = draw(true)
  assert(arrays.prepare(first))
  const vao = arrays.draws.get(first).vao
  arrays.release(first)
  assert(arrays.prepare(second))
  assert.strictEqual(arrays.draws.get(second).vao, vao)
  assert.strictEqual(arrays.meshes.has(first.positions), false)
  assert.strictEqual(created, 1)
  assert.strictEqual(arrays.rebindings, 1)
  for (const [name, index] of Object.entries(locations))
    assert.strictEqual(vao.attributes.get(index).buffer, name === 'normal' || name === 'position' ? second.positions : second[name])
  assert.strictEqual(vao.attributes.get(locations.normal).offset, 12)
  assert.strictEqual(vao.indices, second.indices)
  assert.strictEqual(arrays.prepare({...second, uv:first.uv}), false, 'Cannot rebind an active array')
  arrays.release(second)
  assert(arrays.releaseRetiring(new Set(Object.keys(first).map(name=>first[name])), 0))
  assert.strictEqual(deleted.length, 0)
  assert.strictEqual(arrays.releaseRetiring(new Set([second.positions]), 0), false)
  const unshaded = draw(false)
  assert(arrays.prepare(unshaded))
  assert.notStrictEqual(arrays.draws.get(unshaded).vao, vao)
  assert.strictEqual(created, 2)
  assert(arrays.releaseRetiring(new Set([second.positions]), 1))
  assert.deepStrictEqual(deleted, [vao])
  arrays.release(unshaded)
  fail = true
  assert.throws(()=>arrays.prepare(draw(false)), /attribute rejected/)
  assert.strictEqual(arrays.meshes.size, 0)
  assert.strictEqual(arrays.idle.size, 0)
  assert.strictEqual(deleted.length, 2)
  assert.strictEqual(bound, null)

  fail = false
  const protectedArrays = new SurfaceVertexArrays(gl, resources, 4)
  const kept = draw(true), replaceable = draw(true), fresh = draw(true)
  assert(protectedArrays.prepare(kept, 'kept'))
  assert(protectedArrays.prepare(replaceable, 'replaceable'))
  const replaced = protectedArrays.draws.get(replaceable).vao
  protectedArrays.release(kept)
  protectedArrays.release(replaceable)
  const priorCreates = created
  assert(protectedArrays.prepare(fresh, 'fresh', (name, handle) => name === 'kept' && handle === kept.positions))
  assert.strictEqual(created, priorCreates, 'The cut can rebind an idle array before the cache is full')
  assert.strictEqual(protectedArrays.draws.get(fresh).vao, replaced)
  assert(protectedArrays.idle.has(kept.positions), 'The same cut needs the older idle array')
  assert(protectedArrays.prepare(kept, 'kept'))
  assert.strictEqual(created, priorCreates)
  protectedArrays.release(kept)
  protectedArrays.release(fresh)
  assert(protectedArrays.releaseRetiring(new Set([kept.positions,fresh.positions]), 2))
  assert.strictEqual(protectedArrays.meshes.size, 0)
}

async function dynamicBindingValidationInDrawBatch() {
  for (const mode of ['sync', 'none']) {
    const p = platform(mode), {hal, gl} = p
    const bound = new Map()
    let activeUnit = 0
    Object.assign(gl, {
      VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
      HIGH_FLOAT: 5, MAX_TEXTURE_IMAGE_UNITS: 6, TEXTURE_2D: 10, TEXTURE0: 100,
      BLEND: 11, CULL_FACE: 12, DEPTH_TEST: 13, LEQUAL: 14, BACK: 15, CW: 16, CCW: 17,
      COLOR_BUFFER_BIT: 1, DEPTH_BUFFER_BIT: 2, TRIANGLES: 4, UNSIGNED_SHORT: 5, FLOAT: 6, UNSIGNED_BYTE: 7,
      FRAMEBUFFER: 8, STATIC_DRAW: 9, RGBA: 18, TEXTURE_MIN_FILTER: 19, TEXTURE_MAG_FILTER: 20,
      TEXTURE_WRAP_S: 21, TEXTURE_WRAP_T: 22, LINEAR: 23, CLAMP_TO_EDGE: 24,
      UNPACK_FLIP_Y_WEBGL: 25, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 26, UNPACK_COLORSPACE_CONVERSION_WEBGL: 27, NONE: 0,
      getShaderPrecisionFormat: () => ({precision: 23}),
      getParameter: name => name === 7 ? 4096 : name === 6 ? 16 : 0,
      createShader: () => ({}), shaderSource() {}, compileShader() {}, getShaderParameter: () => true, deleteShader() {},
      createProgram: () => ({}), attachShader() {}, linkProgram() {}, getProgramParameter: () => true, deleteProgram() {},
      getUniformLocation: (_, name) => name, getAttribLocation: () => 0,
      bindFramebuffer() {}, disable() {}, enable() {}, depthFunc() {}, depthMask() {}, clearColor() {}, clear() {},
      useProgram() {}, uniformMatrix4fv() {}, uniform1f() {}, uniform1i() {}, uniform3f() {}, uniform3fv() {}, uniform4f() {}, uniform4fv() {},
      enableVertexAttribArray() {}, vertexAttribPointer() {}, drawElements() {},
      activeTexture(unit) { activeUnit = unit - 100 },
      bindTexture(_, tex) { bound.set(activeUnit, tex) }
    })
    const pos = {kind: 'buffer', target: 'vertex', bytes: 48, data: new Float32Array(12)}
    const uv = {kind: 'buffer', target: 'vertex', bytes: 24, data: new Float32Array(6)}
    const cell = {kind: 'buffer', target: 'vertex', bytes: 24, data: new Float32Array(6)}
    const idx = {kind: 'buffer', target: 'index', bytes: 6, data: new Uint16Array([0, 1, 2])}
    const geom = hal.uploadBatch([pos, uv, cell, idx])
    const texA = hal.uploadBatch([pixels()])
    const texB = hal.uploadBatch([pixels()])
    if (mode === 'sync') { p.signal(); while (hal.stats().completions) hal.poll() }
    else hal.finishPending('pressure')
    await Promise.all([geom.completion, texA.completion, texB.completion])

    const bind = handle => Array.from({length: 4}, () => ({texture: handle, rect: [1, 1, 0, 0]}))
    const draw = {
      positions: geom.handles[0], uv: geom.handles[1], cell: geom.handles[2], indices: geom.handles[3],
      count: 3, vertexCount: 3, origin: [0, 0, 0], shaded: false,
      bindings: bind(texA.handles[0]), previous: null, mix: 1
    }
    const priorArrays = hal.vertexArrays
    hal.vertexArrays = {prepare: () => assert.fail('Allocated a quadrant VAO for projected slices')}
    for (const flags of [{subtileCapable:true}, {oddSub:{}}]) {
      assert.strictEqual(hal.prepareDraw({...draw,...flags}), false)
      assert.throws(() => hal.prepareDraw({...draw,...flags,count:6}), /extents/)
    }
    hal.vertexArrays = priorArrays
    hal.prepareDraw(draw)
    const queriesBefore = gl.queries
    const projection = new Float32Array(16)
    assert(hal.drawBatch({projection, draws: [draw]}))
    assert.strictEqual(gl.queries, queriesBefore, 'drawBatch must never call gl.getError()')

    // A terrain-only shader must not sample even a temporary white texture.
    const terrain = {...draw, shaded:true, terrainOnly:true, bindings:null, worldOrigin:[0,0,6378000]}
    const shaders = []
    gl.shaderSource = (_, text) => shaders.push(text)
    gl.uniform1i = () => assert.fail('Unexpected terrain sampler')
    bound.clear()
    assert(hal.drawBatch({projection, radius:6378000, draws:[terrain]}))
    assert.equal(bound.size,0)
    assert.equal(shaders.length,2)
    assert(!shaders.some(text => /sampler2D|textureGrad|texture2D/.test(text)))
    assert(shaders.some(text => text.includes('smoothstep') && text.includes('normalize(v_normal)')))
    assert.throws(() => hal.drawBatch({projection,draws:[{...terrain,bindings:draw.bindings}]}),/terrain-only/)
    gl.uniform1i = () => {}

    // Swap bindings in-place to newly resident pool texture B + cross-fade from A -> succeeds with zero gl.getError().
    draw.previous = bind(texA.handles[0])
    draw.bindings = bind(texB.handles[0])
    draw.mix = 0.5
    assert(hal.drawBatch({projection, draws: [draw]}))
    assert.strictEqual(gl.queries, queriesBefore, 'In-place pool binding draw called gl.getError()')
    assert.strictEqual(bound.get(0), hal.resources.get(texB.handles[0]).native)
    assert.strictEqual(bound.get(4), hal.resources.get(texA.handles[0]).native)

    // At (248,87) in Firefox's north-pole fixture the left triangle owns
    // the pixel, but its UV is 0.125002056. Only the two non-aligned row
    // boundaries should reach the fragment discard test for that range.
    const clips = []
    gl.uniform4f = (name, ...values) => { if (name === 'u_clip') clips.push(values) }
    gl.uniform4fv = (name, values) => { if (name === 'u_clip') clips.push([...values]) }
    const sample = {indices: draw.indices, count: 3, offset: 0, texture: texB.handles[0], rect: [1,1,0,0],
      k: 3, subCol: 0, subRow: 1, clip: new Float32Array([-1,.21825081,.125,.240637])}
    const projected = {...draw, mercator: {uniforms:[1,1,0,1]}, subtiles: [
      sample, {...sample, subCol: 1, clip: [.125,.125,.25,.25]},
      {...sample, clip: [.0625,.125,.12499,.25]}, {...sample, wholePatch: true}
    ]}
    assert(hal.drawBatch({projection, draws: [projected]}))
    assert.deepStrictEqual(clips, [
      [-1,sample.clip[1],2,sample.clip[3]], [-1,-1,2,2], [.0625,-1,.12499,2], [...sample.clip]
    ])
    assert.strictEqual(sample.clip[2], .125, 'Logical source coverage must remain unchanged')
    assert.strictEqual(gl.queries, queriesBefore)

    // Retiring texA must immediately fail in-memory handle validation if still referenced by draw.previous.
    const retireA = hal.retire(texA.handles)
    assert.throws(() => hal.drawBatch({projection, draws: [draw]}), error => error.code === 'stale_gpu_handle')
    assert.strictEqual(gl.queries, queriesBefore, 'Stale handle rejection must be pure in-memory without gl.getError()')

    // Unbinding retired texA allows drawing with texB cleanly.
    draw.previous = null
    draw.mix = 1
    assert(hal.drawBatch({projection, draws: [draw]}))
    if (mode === 'sync') { p.signal(); while (hal.stats().completions) hal.poll() }
    else hal.finishPending('destroy')
    await retireA

    hal.releaseDraw(draw)
    const retireRest = hal.retire(geom.handles.concat(texB.handles))
    if (mode === 'sync') { p.signal(); while (hal.stats().completions) hal.poll() }
    else hal.finishPending('destroy')
    await retireRest
    hal.destroy()
  }
}

async function main() {
  shaderStatusAndCleanup()
  await boundedTextureGroup()
  await feedbackAfterUpload()
  rebindIdleVertexArray()
  await acceptedAndRetired(); await failedBatch(); await contextFence(); await completionModes()
  await dynamicBindingValidationInDrawBatch()
  await coldTextureValidation(false)
  await coldTextureValidation(true)
  await coldTextureValidation(false, 16, true)
  await coldTextureValidation(false, 8, true)
  await coldTextureValidation(false, 8, true, 8)
  await coldTextureValidation(false, 16, true, 5)
  await coldTextureValidation(false, 16, true, 32)
  await coldTextureValidation(false, 1000 / 60, true, 0, true)
  await coldTextureValidation(false, 1000 / 60, true, 8, true)
  await quietUploadChecksOnlyLastDraw()
  await quietUploadChecksOnlyLastDraw(0)
  await interruptedGeometryNearVsync()
  await uploadValidationFrameWindow()
  await uploadValidationFrameWindow({early:true})
  await uploadValidationFrameWindow({early:true, freshDraw:true})
  await uploadValidationFrameWindow({early:true, freshDraw:true, interrupted:true})
  await uploadValidationFrameWindow({early:true, freshDraw:true, interruptedInteractive:true})
  await uploadValidationFrameWindow({early:true, freshDraw:true, interruptedInteractive:true, redraw:true})
  await uploadValidationFrameWindow({early:true, freshDraw:true, interruptedInteractive:true, loseContext:true})
  await uploadValidationFrameWindow({early:true, freshDraw:true, textureOnly:true})
  // The next drag frame would supersede a receipt that becomes ready
  // eleven milliseconds into the current display interval.
  await uploadValidationFrameWindow({early:true, readyAt:111})
  await uploadValidationFrameWindow({suspended:true, freshDraw:true})
  await uploadValidationFrameWindow({suspended: true})
  await uploadValidationFrameWindow({interrupted: true})
  // A new gesture can arrive during an idle texture batch's transfer.
  await uploadValidationFrameWindow({textureOnly: true})
  await uploadValidationFrameWindow({textureOnly: true, fading: true, early: true})
  await uploadValidationFrameWindow({textureOnly: true, fading: true, early: true, freshDraw: true})
  await uploadValidationFrameWindow({textureOnly: true, fading: true, early: true, freshDraw: true, readyAt:111})
  await uploadValidationFrameWindow({blending: true, fading: true, early: true, freshDraw: true, readyAt:111})
  await uploadValidationFrameWindow({textureOnly: true, fading: true, early: true, freshDraw: true, readyAt:128})
  await uploadValidationFrameWindow({textureOnly: true, fading: true, early: true, freshDraw: true, readyAt:120})
  await uploadValidationFrameWindow({blending: true, fading: true, early: true, freshDraw: true, readyAt:128})
  await uploadValidationFrameWindow({textureOnly: true, fading: true, lateFrame: true})
  await uploadValidationFrameWindow({textureOnly: true, fading: true, suspended: true})
  await uploadValidationFrameWindow({textureOnly: true, lateFrame: true})
  await uploadValidationFrameWindow({textureOnly: true, suspended: true})
  await uploadValidationFrameWindow({lateFrame: true})
  await uploadValidationFrameWindow({lateFrame: true, interruptedInteractive: true})
  console.log('RenderHAL: bounded validated uploads, retained failed batches, asynchronous GPU receipts, context epochs, query/fence modes and measured finish fallback passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
