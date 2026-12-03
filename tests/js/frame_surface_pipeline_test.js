'use strict'

const assert = require('assert')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')
const {FramePipeline} = require('../../sdk/js/runtime/frame_pipeline')
const {createBrowserImageDecoder} = require('../../adapters/browser/image_decode')
const {WebGLRenderHAL} = require('../../adapters/webgl/render_hal')

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return {promise, resolve, reject}
}
function observe(promise) {
  const state = {settled: false}
  promise.then(value => Object.assign(state, {settled: true, value}), error => Object.assign(state, {settled: true, error}))
  return state
}
async function flush() { for (let i = 0; i < 32; ++i) await Promise.resolve() }
function setup({maximumGpuBytes = 220, maximumInputBytes = 160, maximumCompletions = 8,
  maximumSurfaceEntries = 8192, maximumTextureBytes = maximumGpuBytes, retainGeometry = false, retainTextures = false, fallback = false, imageDecoder = null,
  transport = {fetch() { throw Error('Unexpected request') }}} = {}) {
  const timers = new Map(), frames = new Map(); let serial = 0
  const clock = {nowMs: () => 0, setTimer(fn) { const id = ++serial; timers.set(id, fn); return id }, clearTimer(id) { timers.delete(id) },
    scheduleFrame(fn) { const id = ++serial; frames.set(id, fn); return id }, cancelFrame(id) { frames.delete(id) }}
  async function drain() {
    await flush(); let count = 0
    while (timers.size) {
      assert(++count < 10000, 'Surface pipeline polled work without an event')
      const [id, fn] = timers.entries().next().value; timers.delete(id); fn(); await flush()
    }
  }
  const jobs = [], handles = new Set(), submitted = [], released = [], listeners = new Set()
  let epoch = 1, lost = false, stopped = false
  const hal = {maximumCompletions, failUpload: false, maximumBatch: 4,
    canUpload: () => !lost && !stopped && jobs.length < maximumCompletions,
    canRetire: () => !stopped && jobs.length < maximumCompletions,
    uploadBatch(items) {
      for (const item of items) WebGLRenderHAL.prototype.checkUpload.call({maximumTextureSize: 4096}, item)
      assert(hal.canUpload()); const next = items.map(item => ({id: ++serial, epoch, kind: item.kind})); next.forEach(handle => handles.add(handle))
      const job = {...deferred(), retiring: hal.failUpload ? next : [], ready: false}; jobs.push(job)
      const accepted = !hal.failUpload; hal.failUpload = false
      return {accepted, error: accepted ? null : Error('injected GPU upload failure'), handles: next, completion: job.promise}
    },
    retire(values) {
      assert(hal.canRetire()); values.forEach(value => assert(handles.has(value)))
      const job = {...deferred(), retiring: values, ready: false}; jobs.push(job); return job.promise
    },
    poll() {
      if (jobs.length && jobs[0].ready) {
        const job = jobs.shift(); job.retiring.forEach(handle => handles.delete(handle)); job.resolve({epoch, reason: 'fence'})
      }
    },
    finishPending(reason) {
      assert(['destroy', 'pressure'].includes(reason))
      while (jobs.length) { jobs[0].ready = true; hal.poll() }
    },
    needsBlockingCompletion: () => fallback && jobs.length > 0,
    hasPollableCompletion: () => !fallback && jobs.length > 0,
    stats: () => ({completions: jobs.length, fallbackCompletions: fallback ? jobs.length : 0,
      resources: handles.size, retirementMode: fallback ? 'blocking-pressure-fallback' : 'fence', lost, epoch}),
    drawBatch(frame) {
      assert(!lost)
      for (const draw of frame.draws) {
        for (const field of ['positions', 'uv', 'cell', 'indices']) assert(handles.has(draw[field]), 'Displayed a retired buffer')
        for (const binding of draw.bindings) assert(handles.has(binding.texture), 'Displayed a retired texture')
      }
      submitted.push(frame.draws.length); return true
    },
    onContextChange(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    lose() {
      lost = true; ++epoch; handles.clear()
      while (jobs.length) jobs.shift().resolve({epoch: epoch - 1, reason: 'context-lost'})
      for (const fn of listeners) fn({lost, epoch})
    },
    restore() { lost = false; for (const fn of listeners) fn({lost, epoch}) },
    destroy() { assert.strictEqual(jobs.length, 0); assert.strictEqual(handles.size, 0); stopped = true }
  }
  const tasks = new TaskRunner(clock, {maximumSteps: 3})
  const p = new FramePipeline({tasks, transport, imageDecoder, renderHAL: hal,
    maximumGpuBytes, maximumTextureBytes, maximumInputBytes, maximumSurfaceEntries, retainGeometry, retainTextures, maximumUploadBatch: 2, validateCut: cut => {
      const ordered = cut.draws.slice().sort((a, b) => a.interval[0] - b.interval[0])
      return ordered.length === cut.fragments && ordered[0].interval[0] === 0 && ordered[ordered.length - 1].interval[1] === 1 &&
        ordered.every((draw, index) => index === 0 || ordered[index - 1].interval[1] === draw.interval[0])
    }})
  const source = p.createSource('surfaces-v1')
  function cut(id, count, options = {}) {
    function buffer(name, bytes, target = 'vertex') {
      return {key: name, kind: 'buffer', target, bytes, *prepare() {
        yield; return {data: target === 'index' ? new Uint16Array(bytes / 2) : new Float32Array(bytes / 4)}
      }}
    }
    const resources = [buffer('uv', 24), buffer('cell', 24), buffer('indices', 6, 'index'),
      {key: 'root-image', kind: 'texture', bytes: 4, width: 1, height: 1, *prepare() { yield; return {pixels: new Uint8Array([1, 2, 3, 255])} }}]
    const draws = []
    for (let i = 0; i < count; ++i) {
      const name = id + '/' + i; resources.push(buffer(name, 36))
      draws.push({positions: name, uv: 'uv', cell: 'cell', indices: 'indices', count: 3, vertexCount: 3, origin: [0, 0, 0],
        interval: [i / count, (i + 1) / count], bindings: Array.from({length: 4}, () => ({texture: 'root-image', rect: [1, 1, 0, 0]}))})
    }
    const spec = {id, source, resources, draws, fragments: count, release() { released.push(id) }, ...options}
    return {spec, start(root = false) { const h = p.stageCut(spec, {root}); return {...h, result: observe(h.promise)} }}
  }
  async function gpu() {
    jobs.forEach(job => { job.ready = true })
    const callbacks = [...frames.entries()]
    for (const [id, fn] of callbacks) { frames.delete(id); fn() }
    await drain()
  }
  async function ready() {
    await drain()
    for (let i = 0; i < 100 && !p.stats().stagingReady; ++i) {
      assert(jobs.length || timers.size || frames.size, 'Staging deadlocked')
      await gpu()
    }
    assert(p.stats().stagingReady, 'Whole cut did not become ready')
  }
  function draw() { return p.renderFrame({projection: new Float32Array(16)}) }
  async function clean() {
    const done = p.destroy(); await drain(); await done
    const stats = p.stats()
    for (const name of ['gpuBytes', 'gpuEntries', 'surfaceWorkBytes', 'surfacePreparing', 'surfacePlanning', 'surfaceClosures',
      'surfacePendingUploads', 'surfacePendingRetirements', 'inputBytes', 'internalImageDemand', 'imageEntries',
      'cpuBytes', 'cpuResidentBytes', 'cpuAssets', 'internalCpuDemand']) assert.strictEqual(stats[name], 0, name + ' leaked')
    assert(stats.peakGpuBytes <= maximumGpuBytes); assert(stats.peakInputBytes <= maximumInputBytes)
    assert.strictEqual(timers.size, 0); assert.strictEqual(frames.size, 0); assert(stopped)
  }
  return {p, hal, jobs, frames, handles, released, submitted, cut, drain, gpu, ready, draw, clean}
}

async function closedHandoffAndBridge() {
  const t = setup(), root = t.cut('root', 1).start(true)
  await t.ready(); assert(!root.result.settled); assert.strictEqual(t.p.stats().displayedCut, null)
  t.draw(); await t.drain(); assert.strictEqual(root.result.value, 'root')
  root.cancel(); assert.strictEqual(t.p.stats().displayedCut, 'root', 'A published handle cancelled displayed ownership')
  const fine = t.cut('fine', 2).start()
  await t.drain(); t.draw(); assert.strictEqual(t.submitted[t.submitted.length - 1], 1, 'Partial staging appeared')
  await t.ready(); t.draw(); await t.drain(); assert.strictEqual(fine.result.value, 'fine')
  const target = t.cut('target', 3).start()
  await t.drain(); assert(!target.result.settled); t.draw(); await t.drain()
  assert.strictEqual(t.p.stats().displayedCut, 'root'); assert.strictEqual(t.p.stats().rootBridges, 1)
  await t.ready(); t.draw(); await t.drain(); assert.strictEqual(target.result.value, 'target')
  assert.deepStrictEqual(t.submitted, [1, 1, 2, 1, 3])
  await t.clean(); assert.deepStrictEqual(t.released.slice().sort(), ['fine', 'root', 'target'])
}

async function failureAndCancellation() {
  const t = setup({maximumInputBytes: 512}), root = t.cut('root', 1).start(true)
  await t.ready(); t.draw(); await t.drain(); assert(root.result.value)
  t.hal.failUpload = true
  const failed = t.cut('failed', 2).start(); await t.drain()
  assert(failed.result.error); assert.strictEqual(t.p.stats().displayedCut, 'root')
  const charged = t.p.stats().gpuBytes
  assert(charged > 94, 'Failed batch refunded physical allocation before completion')
  t.draw(); assert.strictEqual(t.submitted[t.submitted.length - 1], 1)
  for (let i = 0; i < 10 && t.jobs.length; ++i) await t.gpu()
  assert.strictEqual(t.p.stats().gpuBytes, 94)
  const partial = t.cut('partial', 2), invalid = {...partial.spec, draws: partial.spec.draws.slice(0, 1)}
  assert.throws(() => t.p.stageCut(invalid), /complete closed cut/)
  const cancelled = t.cut('cancelled', 2).start(); cancelled.cancel(); await t.drain()
  assert(cancelled.result.error); assert.strictEqual(t.p.stats().gpuBytes, 94)
  await t.clean()
}

async function projectedZoomCoverage() {
  const t=setup()
  t.cut('world',1).start(true);await t.ready();t.draw()
  t.cut('visible',2,{viewRestricted:true,viewVersion:1}).start()
  await t.ready();t.p.renderFrame({viewVersion:1})
  assert.strictEqual(t.p.lastDrawCount,2)
  t.p.renderFrame({viewVersion:2,reusesProjection:()=>true})
  assert.strictEqual(t.p.lastDrawCount,3)
  assert.strictEqual(t.p.displayedCut.spec.id,'visible')
  t.p.renderFrame({viewVersion:3,reusesProjection:()=>false,visible:()=>false})
  assert.strictEqual(t.p.lastDrawCount,1)
  assert.strictEqual(t.p.displayedCut,t.p.rootCut)
  await t.clean()
}

async function reuseIdleGeometry() {
  const t = setup({retainGeometry:true, maximumGpuBytes:220, maximumInputBytes:512})
  async function show(id, count, root=false) {
    const cut=t.cut(id,count).start(root)
    await t.ready(); t.draw(); await t.drain()
    assert.strictEqual(cut.result.value,id)
  }
  await show('root',1,true)
  await show('a',1)
  const handle=[...t.p.gpuEntries.values()].find(e=>e.descriptor.key==='a/0').handle
  await show('b',1)
  assert(t.handles.has(handle))
  await show('a',1)
  assert.strictEqual([...t.p.gpuEntries.values()].find(e=>e.descriptor.key==='a/0').handle,handle)
  // The target and permanent root fit, while retaining a and b would exceed
  // the existing GPU budget. The root bridge and idle eviction must cooperate.
  const target=t.cut('c',3).start()
  await t.drain(); t.draw(); await t.ready(); t.draw(); await t.drain()
  assert.strictEqual(target.result.value,'c')
  assert(t.p.stats().geometryCacheHits>0 && t.p.stats().geometryCacheEvictions>0)
  await t.clean()
}

async function reuseIdleTextures() {
  const t = setup({retainTextures:true, maximumGpuBytes:512, maximumTextureBytes:12})
  async function show(id, root=false) {
    const cut=t.cut(id,1)
    const key='image/'+id
    cut.spec.resources.find(r=>r.kind==='texture').key=key
    for(const binding of cut.spec.draws[0].bindings) binding.texture=key
    const stage=cut.start(root)
    await t.ready(); t.draw(); await t.drain()
    assert.strictEqual(stage.result.value,id)
    return [...t.p.gpuEntries.values()].find(entry=>entry.descriptor.key===key).handle
  }
  await show('root',true)
  const a=await show('a')
  await show('b')
  assert.strictEqual(await show('a'),a)
  await show('c')
  assert(t.p.stats().gpuTextureBytes<=12)
  assert(t.p.stats().textureCacheHits>0 && t.p.stats().textureCacheEvictions>0)
  await t.clean()
}

async function retirementBeforeUploadReceipt() {
  const t = setup({maximumInputBytes:512})
  t.cut('root',1).start(true)
  await t.ready(); t.draw(); await t.drain()
  const barrier = deferred(), upload = t.hal.uploadBatch.bind(t.hal)
  t.hal.uploadBatch = items => {
    const batch = upload(items)
    return {...batch, completion:Promise.all([batch.completion,barrier.promise])}
  }
  const staged = t.cut('superseded',2).start()
  await t.ready()
  staged.cancel()
  await t.drain()
  while (t.jobs.length) await t.gpu()
  assert(t.p.stats().gpuBytes>94)
  barrier.resolve()
  await t.drain()
  assert.strictEqual(t.p.stats().gpuBytes,94,'Retirement preceding the upload receipt stranded its credit')
  await t.clean()
}

async function contextAndCompletionPressure() {
  const t = setup({maximumCompletions: 1}), rootSpec = t.cut('root', 1)
  const root = rootSpec.start(true); await t.ready(); t.draw(); await t.drain(); assert(root.result.value)
  const pending = t.cut('pending', 2).start(); await t.drain(); t.hal.lose(); await t.drain()
  assert(pending.result.error); assert.strictEqual(t.p.stats().gpuBytes, 0); assert.strictEqual(t.p.stats().inputBytes, 0)
  assert.strictEqual(t.p.stats().displayedCut, null); assert(!t.draw())
  t.hal.restore(); const restored = t.cut('restored-root', 1).start(true)
  await t.ready(); t.draw(); await t.drain(); assert(restored.result.value)
  await t.clean()
}

async function immediateContextRestore() {
  // A large old cut is still unpinning while the small replacement is ready
  // to plan. Its last upload resolves after loss+restore in the same turn.
  const t = setup({maximumGpuBytes: 10000, maximumInputBytes: 4096})
  t.cut('old', 100).start(true); await t.ready(); t.draw(); await t.drain()
  const last = [...t.p.gpuEntries.values()].find(entry => entry.descriptor.key === 'old/99')
  assert(last.uploadPending)
  t.hal.lose(); t.hal.restore()
  const next = t.cut('restored', 1)
  next.spec.resources[4].key = 'old/99'; next.spec.draws[0].positions = 'old/99'
  const result = next.start(true); await t.ready(); t.draw(); await t.drain()
  assert.strictEqual(result.result.value, 'restored'); assert.strictEqual(t.p.stats().gpuBytes, 94)
  await t.clean()
}

async function admissionAndFallback() {
  const t = setup({maximumGpuBytes: 1024, maximumSurfaceEntries: 6, maximumCompletions: 1, fallback: true})
  const root = t.cut('root', 1).start(true)
  await t.drain(); assert(t.p.stats().stagingReady, 'Fence allocation fallback stranded prepared work')
  assert.strictEqual(t.frames.size, 0, 'Fallback-only receipts polled RAF indefinitely')
  t.draw(); await t.drain(); assert(root.result.value)
  const tooMany = t.cut('new', 2).start(); await t.drain()
  assert(tooMany.result.error && /handle capacity/.test(tooMany.result.error.message))
  assert.strictEqual(t.p.stats().gpuBytes, 94, 'Unfundable root/target handles began preparation')
  await t.clean()

  const test = setup({maximumGpuBytes: 1024})
  const initial = test.cut('root', 1).start(true); await test.ready(); test.draw(); await test.drain(); assert(initial.result.value)
  while (test.jobs.length) await test.gpu()
  const invalid = test.cut('invalid-producer', 1)
  invalid.spec.resources[invalid.spec.resources.length - 1].prepare = function* () {
    return {bytes: 40, target: 'vertex', data: new Float32Array(10)} // Admitted extent is 36 bytes.
  }
  const failed = invalid.start(); await test.drain()
  assert(failed.result.error && /buffer upload/.test(failed.result.error.message), 'Producer enlarged its admitted GPU allocation')
  assert.strictEqual(test.p.stats().displayedCut, 'root'); await test.clean()

  const storm = setup()
  for (let i = 0; i < 8; ++i) storm.cut('cancel-' + i, 1).start()
  assert.throws(() => storm.cut('overflow', 1).start(), /metadata capacity/)
  await storm.drain(); assert.strictEqual(storm.p.stats().surfacePlans, 1, 'Cancelled cut metadata did not drain')
  await storm.clean()
}

async function imageUploadOwnership() {
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=', 'base64'))
  for (const cancelDuringDecode of [false, true]) {
    let closes = 0, requests = 0
    const native = deferred()
    const decoder = createBrowserImageDecoder({Blob: class {}, createImageBitmap: () => native.promise})
    const t = setup({maximumInputBytes: 384, imageDecoder: decoder, transport: {fetch() {
      ++requests; return {promise: Promise.resolve({status: 200, data: png, headers: {}}), supportsPhysicalAbort: false, abort() { return false }}
    }}})
    const imagery = t.p.createSource('image-source'), root = t.cut('image-root', 1)
    const index = root.spec.resources.findIndex(row => row.key === 'root-image')
    root.spec.resources[index] = {...root.spec.resources[index], prepare: undefined,
      imageRequest: {source: imagery, key: 'image', url: '/image', maxBytes: 96,
        limits: {maximumBytes: 96, maximumDimension: 1, maximumPixels: 1, expectedWidth: 1, expectedHeight: 1}}}
    const pending = root.start(true); await t.drain()
    for (let i = 0; i < 10 && !decoder.stats().activeDecodes; ++i) await t.gpu()
    assert.strictEqual(requests, 1); assert.strictEqual(decoder.stats().activeDecodes, 1)
    if (cancelDuringDecode) {
      const destroyed = observe(t.p.destroy()); await t.drain()
      assert(!destroyed.settled); assert.strictEqual(closes, 0)
      native.resolve({width: 1, height: 1, close() { ++closes }})
      await t.drain(); assert(destroyed.settled && !destroyed.error); assert(pending.result.error)
    } else {
      native.resolve({width: 1, height: 1, close() { ++closes }})
      await t.ready(); t.draw(); await t.drain(); assert(pending.result.value)
      assert.strictEqual(t.p.stats().internalImageDemand, 1); assert.strictEqual(closes, 0)
      const charged = t.p.stats().inputBytes
      t.p.releaseSource(imagery); await t.drain()
      assert.strictEqual(closes, 0); assert.strictEqual(t.p.stats().inputBytes, charged, 'Source release freed pixels still used by GPU upload')
      for (let i = 0; i < 20 && decoder.stats().ownedJobs; ++i) await t.gpu()
      assert.strictEqual(closes, 1); assert.strictEqual(t.p.stats().internalImageDemand, 0); t.draw()
    }
    await t.clean(); assert.strictEqual(closes, 1)
  }
}

async function physicalGeometryPreparation() {
  for (const destroy of [false, true]) {
    const t = setup({maximumGpuBytes: 1024, maximumInputBytes: 1024}), native = deferred()
    let cancelled = 0, payloadReleased = 0
    const cut = t.cut('worker-geometry', 1)
    const input = t.p.requestCpuAsset({source: cut.spec.source, key: 'layout', footprint: {bytes: 36, workspaceBytes: 36},
      *prepare() { return {buffers: {data: new Float32Array(9)}} }})
    await t.drain(); const asset = await input.promise
    cut.spec.cpuAssets = [asset]
    cut.spec.resources[4].prepare = () => ({promise: native.promise, cancel() { ++cancelled }})
    const handle = cut.start(true); asset.release(); await t.drain()
    assert.strictEqual(t.p.stats().surfacePreparing, 1)
    let stopped
    if (destroy) stopped = observe(t.p.destroy())
    else handle.cancel()
    await t.drain()
    assert(handle.result.error && cancelled === 1)
    assert.strictEqual(t.p.stats().surfaceWorkBytes >= 72, true, 'Logical cancellation refunded physical geometry work')
    assert.strictEqual(t.released.length, 0, 'Core capture released before its sampling job completed')
    assert.strictEqual(t.p.stats().cpuResidentBytes, 36, 'Cut cancellation released its borrowed CPU layout')
    if (destroy) assert(!stopped.settled, 'Destroy ignored a Worker preparation job')
    native.resolve({data: new Float32Array(9), release() { ++payloadReleased }})
    await t.drain()
    if (!destroy) {
      assert.strictEqual(t.released.length, 0, 'Cut released CPU dependencies before earlier GPU uploads completed')
      assert.strictEqual(t.p.stats().cpuResidentBytes, 36)
      for (let i = 0; i < 20 && t.jobs.length; ++i) await t.gpu()
    }
    assert.strictEqual(payloadReleased, 1); assert.deepStrictEqual(t.released, ['worker-geometry'])
    assert.strictEqual(t.p.stats().cpuResidentBytes, 0)
    await t.clean()
    if (destroy) assert(stopped.settled && !stopped.error)
  }
}

async function main() {
  await closedHandoffAndBridge(); await failureAndCancellation(); await contextAndCompletionPressure(); await immediateContextRestore()
  await admissionAndFallback(); await imageUploadOwnership()
  await physicalGeometryPreparation(); await retirementBeforeUploadReceipt(); await projectedZoomCoverage(); await reuseIdleGeometry(); await reuseIdleTextures()
  console.log('FramePipeline surfaces: whole-cut admission, no partial publication, root bridge, failed upload retention, context fencing and drained ownership passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
