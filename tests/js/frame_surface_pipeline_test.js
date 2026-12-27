'use strict'

const assert = require('assert')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')
const {FramePipeline} = require('../../sdk/js/runtime/frame_pipeline')
const {resolveQuadrant} = require('../../sdk/js/runtime/frame_surfaces')
const {TerrainFetchPool, TerrainWork} = require('../../sdk/js/terrain/terrain_navigation')
const {RequestQueue} = require('../../sdk/js/runtime/request_queue')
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
function setup({maximumGpuBytes = 220, maximumSurfaceGpuBytes = maximumGpuBytes, maximumGeometryBytes = maximumSurfaceGpuBytes, maximumInputBytes = 160, maximumCompletions = 8,
  maximumSurfaceEntries = 8192, maximumTextureBytes = maximumSurfaceGpuBytes, maximumUploadBatch = 2, retainGeometry = false, retainTextures = false, fallback = false, imageDecoder = null,
  maximumSurfacePreparations, core = null, transport = {fetch() { throw Error('Unexpected request') }}} = {}) {
  const timers = new Map(), frames = new Map(); let serial = 0, now = 0
  const clock = {nowMs: () => now, setTimer(fn) { const id = ++serial; timers.set(id, fn); return id }, clearTimer(id) { timers.delete(id) },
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
  const hal = {maximumCompletions, failUpload: false, maximumBatch: Math.max(4, maximumUploadBatch), webgl2: true,
    canUpload: () => !lost && !stopped && jobs.length < maximumCompletions,
    canRetire: () => !stopped && jobs.length < maximumCompletions,
    uploadBatch(items) {
      for (const item of items) WebGLRenderHAL.prototype.checkUpload.call({maximumTextureSize: 4096, webgl2: hal.webgl2}, item)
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
  const p = new FramePipeline({tasks, transport, core, imageDecoder, renderHAL: hal,
    maximumGpuBytes, maximumSurfaceGpuBytes, maximumGeometryBytes, maximumTextureBytes, maximumInputBytes, maximumSurfaceEntries,
    retainGeometry, retainTextures, maximumUploadBatch, maximumSurfacePreparations, validateCut: cut => {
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
    assert.strictEqual(p.destroy(), done, 'Repeated teardown must reuse the completed drain')
    assert.strictEqual(p.lastPaintedCut, null, 'A closed pipeline retained the last rendered plan')
    const stats = p.stats()
    for (const name of ['gpuBytes', 'gpuTextureBytes', 'poolTextureBytes', 'poolTextures', 'gpuEntries', 'surfaceWorkBytes', 'surfacePreparing', 'surfacePlanning', 'surfaceClosures',
      'surfacePendingUploads', 'surfacePendingRetirements', 'inputBytes', 'internalImageDemand', 'imageEntries',
      'cpuBytes', 'cpuResidentBytes', 'cpuAssets', 'internalCpuDemand']) assert.strictEqual(stats[name], 0, name + ' leaked')
    assert(stats.peakGpuBytes <= maximumGpuBytes); assert(stats.peakInputBytes <= maximumInputBytes)
    assert.strictEqual(timers.size, 0); assert.strictEqual(frames.size, 0); assert(stopped)
  }
  return {p, tasks, hal, jobs, frames, handles, released, submitted, cut, drain, gpu, ready, draw, clean,
    advanceClock(ms) { now += ms }}
}

// Taian 131368.6 m. An intermediate geometry cut has been prepared but the
// GL is still blocked. Selection must not exhaust its restart allowance
// while every HTTP slot is free and the input arena belongs to uploads.
async function checkpointBackpressure(reserve) {
  let closed = false
  const core = {dimension:2, exchange:assert.fail, exchangeQuote:assert.fail,
    recordWorkspaceBytes:() => 0, memoryBudget:() => ({maximumBytes:0,released:closed}),
    stats:() => ({closed}), destroy() { closed = true }}
  const data = new Uint8Array(8)
  const transport = {fetch() { return {promise:Promise.resolve({status:200,headers:{},data})} }}
  const t = setup({maximumInputBytes:268, core, transport})
  const p = t.p, c = t.cut('checkpoint', 3)
  const row = {source:c.spec.source, key:'root', url:'/root', kind:1,level:0,id:[0,0,0],maxBytes:32}
  p.terrainActive = true
  if (reserve) (await p.fetchTerrainRecord(row).promise).release()
  const canUpload = t.hal.canUpload
  t.hal.canUpload = () => false
  c.start(true)
  await t.drain()
  assert.equal(p.surfacePreparing + p.surfacePendingUploads + p.terrainPhysicalInFlight, 0)
  assert(p.surfaceUploads.length > 0)
  assert.equal(p.inputCapacity() - p.inputBytes() >= 64, reserve)
  const work = new TerrainWork(), pool = new TerrainFetchPool(p, row.source, r => r.url, work)
  const q = new RequestQueue()
  q.add({...row, key:'next', priority:1, serial:1, queueIndex:-1})
  pool.pump(q)
  const waiting = observe(pool.waitOne())
  await t.drain()
  assert.equal(waiting.settled,reserve)
  if (!reserve) assert.equal(p.inputWaiters.size,1)
  t.hal.canUpload = canUpload
  p.wake()
  await t.ready()
  await t.gpu()
  assert(waiting.settled && !waiting.error)
  assert.equal(pool.arrived.length,1)
  assert(!p.inputWaiters?.size)
  pool.cancel()
  t.draw()
  await t.clean()
}

async function cancelDuringPinning() {
  const t = setup({maximumGpuBytes: 1200})
  t.cut('base', 1).start(true); await t.ready(); t.draw(); await t.drain()
  const initial = t.p.stats()
  t.tasks.maximumSteps = 1
  const detail = t.cut('detail', 24).start(), plan = t.p.surfaceStage
  for (let i = 0; i < 256; ++i) {
    if (plan.state === 'admitting' && plan._ub > 0 && plan._ub < plan.admission.missingBytes) break
    t.tasks.turn(); await flush()
  }
  assert(plan._ub > 0 && plan._ub < plan.admission.missingBytes, 'Expected a partially pinned cut')
  detail.cancel(); await t.drain()
  assert.strictEqual(detail.result.error.name, 'AbortError')
  assert.strictEqual(plan.pinnedByName.size, 0)
  assert.strictEqual(t.p.stats().gpuBytes, initial.gpuBytes)
  assert.strictEqual(t.p.stats().gpuEntries, initial.gpuEntries)
  assert(t.draw())
  const retry = t.cut('detail', 24).start(); await t.ready(); t.draw(); await t.drain()
  assert.strictEqual(retry.result.value, 'detail')
  await t.clean()
}

async function relativeOriginsAndSnapshots() {
  const t = setup(), cut = t.cut('snapshot', 2, {dynamicBindings: true})
  const origin = Object.freeze([6378000.125, -3240000.375, 5.5])
  const [a, b] = cut.spec.draws
  a.origin = origin
  b.origin = origin.slice()
  cut.spec.resources.at(-1).workspaceBytes = 92
  cut.start(true); await t.ready()
  b.origin[0] = b.bindings[0].rect[0] = 42
  const eyeOrigin = [6378000, -3240000, 5]
  t.p.renderFrame({eyeOrigin})
  const [first, second] = t.p.displayedCut.resolved
  const pinned = t.p.displayedCut.pinnedByName
  assert.strictEqual(pinned.get(a.uv).signature, pinned.get(a.cell).signature)
  assert.notStrictEqual(pinned.get(a.uv).handle, pinned.get(a.cell).handle)
  assert.notStrictEqual(pinned.get(a.positions).signature, pinned.get(b.positions).signature,
    'Different workspace quotes must have different buffer signatures')
  for (const [input, draw] of [[a, first], [b, second]]) {
    assert.notStrictEqual(input, draw)
    assert.strictEqual(draw.positionsKey, input.positions)
    assert.notStrictEqual(draw.positions, input.positions)
    assert.notStrictEqual(input.bindings, draw.bindings)
    assert.equal(typeof input.indices, 'string')
    assert(Object.isFrozen(draw.anchorOrigin) && Object.isFrozen(draw.bindings[0]))
  }
  assert.strictEqual(first.anchorOrigin, origin)
  assert.deepStrictEqual(second.anchorOrigin, origin)
  assert.strictEqual(second.bindings[0].rect[0], 1)
  assert(!Object.isFrozen(second.bindings), 'Dynamic bindings must remain replaceable')
  for (const d of [first, second]) assert.deepStrictEqual(Array.from(d.origin), [.125, -.375, .5])
  t.draw()
  for (const d of [first, second]) assert.deepStrictEqual(Array.from(d.origin), origin)
  await t.clean()
}

async function closedHandoffAndFeedback(reserve = 0, feedback = 0) {
  const t = setup({maximumGpuBytes: 280 + reserve, maximumSurfaceGpuBytes: 280}), root = t.cut('root', 1).start(true)
  await t.ready(); assert(!root.result.settled); assert.strictEqual(t.p.stats().displayedCut, null)
  t.draw(); await t.drain(); assert.strictEqual(root.result.value, 'root')
  // Real scratch is charged to total GPU, never the geometry/texture or
  // surface quota. Unused scratch cannot be borrowed by a cut either.
  t.p.gpuBytes += feedback; t.p.gpuFeedbackBytes += feedback
  root.cancel(); assert.strictEqual(t.p.stats().displayedCut, 'root', 'A published handle cancelled displayed ownership')
  const fine = t.cut('fine', 2).start()
  await t.drain(); t.draw(); assert.strictEqual(t.submitted[t.submitted.length - 1], 1, 'Partial staging appeared')
  await t.ready(); t.draw(); await t.drain(); assert.strictEqual(fine.result.value, 'fine')
  const target = t.cut('target', 3).start()
  await t.ready(); t.draw(); await t.drain(); assert.strictEqual(target.result.value, 'target')
  assert.strictEqual(t.p.stats().rootBridges, 0)
  assert.deepStrictEqual(t.submitted, [1, 1, 2, 3])
  assert(t.p.gpuBytes <= 280 + reserve)
  assert(t.p.gpuBytes - t.p.gpuFeedbackBytes <= 280)
  t.p.gpuBytes -= feedback; t.p.gpuFeedbackBytes -= feedback
  await t.clean(); assert.deepStrictEqual(t.released.slice().sort(), ['fine', 'root', 'target'])
}

async function localHandoffRetainsCoverage() {
  const t = setup({maximumGpuBytes: 220})
  try {
    t.cut('local-root', 1).start(true); await t.ready(); t.draw(); await t.drain()
    t.cut('local-shown', 2).start(); await t.ready(); t.draw(); await t.drain()
    const next = t.cut('local-target', 3).start()
    await t.drain()
    assert.equal(next.result.error?.code, 'gpu_capacity')
    assert.equal(next.result.error.handoff, true)
    assert.equal(t.p.stats().displayedCut, 'local-shown')
    assert.equal(t.p.stats().rootBridges, 0)
    t.draw(); assert.equal(t.submitted.at(-1), 2)
  } finally { await t.clean() }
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
  const t = setup(), frames = []
  const drawBatch = t.hal.drawBatch
  t.hal.drawBatch = function(frame) {
    assert.strictEqual(frame.rootDepthPrefix, undefined, 'M3 single-pass rendering must not emit rootDepthPrefix')
    frames.push(frame.draws.slice())
    return drawBatch.call(this, frame)
  }
  t.cut('world', 1).start(true); await t.ready(); t.draw()
  const visCut = t.cut('visible', 2, {viewRestricted: true, viewVersion: 1})
  visCut.spec.draws[1].baseRing = true
  visCut.start()
  await t.ready(); t.p.renderFrame({viewVersion: 1})
  assert.strictEqual(t.p.lastDrawCount, 2)
  // Off-frustum baseRing draw stays rendered alongside in-frustum visible draws.
  t.p.renderFrame({viewVersion: 2, reusesProjection: () => true, visible: d => d === t.p.displayedCut.resolved[0]})
  assert.strictEqual(t.p.lastDrawCount, 2)
  assert.strictEqual(t.p.displayedCut.spec.id, 'visible')
  // Flight / non-reusable projection falls back cleanly to full-globe rootCut.
  t.p.renderFrame({viewVersion: 3, reusesProjection: () => false, visible: () => false})
  assert.strictEqual(t.p.lastDrawCount, 1)
  assert.strictEqual(t.p.displayedCut, t.p.rootCut)
  // During a source switch the new cut never exposes old root imagery.
  t.cut('new-source', 2, {viewRestricted: true, viewVersion: 4, images: {}}).start()
  await t.ready(); t.p.renderFrame({viewVersion: 4})
  assert.strictEqual(t.p.lastDrawCount, 2)
  assert.strictEqual(frames.at(-1).length, 2)
  await t.clean()
}

async function projectedPanCoverage() {
  const t = setup({maximumGpuBytes: 1024, maximumInputBytes: 512}), submissions = []
  const drawBatch = t.hal.drawBatch
  t.hal.drawBatch = function(frame) {
    assert.strictEqual(frame.rootDepthPrefix, undefined)
    submissions.push({draws: frame.draws.slice()})
    return drawBatch.call(this, frame)
  }
  t.cut('world', 1).start(true); await t.ready(); t.draw()
  t.cut('detail', 2, {viewRestricted: true, viewVersion: 1}).start(); await t.ready()
  t.p.renderFrame({viewVersion: 1})
  const original = t.p.displayedCut
  const pan = {viewVersion: null, reusesProjection: () => true, reprojectsPan: () => true,
    visible: draw => draw !== original.resolved[1]}
  t.p.renderFrame(pan)
  assert.strictEqual(t.p.displayedCut, original)
  assert.deepStrictEqual(submissions.at(-1).draws, [original.resolved[0]])
  assert.strictEqual(t.p.stats().projectionFallbacks, 0)
  const next = t.cut('neighbor', 2, {viewRestricted: true, viewVersion: 2}).start()
  await t.ready()
  t.p.renderFrame(pan); await t.drain()
  assert.strictEqual(next.result.value, 'neighbor', 'An admitted neighboring pan cut never published')
  assert.strictEqual(t.p.stats().projectedPanPublications, 1)
  assert.strictEqual(t.p.stats().projectedPanFrames, 2)
  assert.strictEqual(t.p.stats().obsoleteProjectionStages, 0)
  t.p.renderFrame({viewVersion: 3, reusesProjection: () => false})
  assert.strictEqual(t.p.displayedCut, t.p.rootCut)
  assert.strictEqual(t.p.stats().projectionFallbacks, 1)
  await t.clean()
}

async function reuseIdleGeometry() {
  const t = setup({retainGeometry:true, maximumGpuBytes:220, maximumInputBytes:512})
  t.hal.prepareDraw = (draw, key, usesPosition) => {
    assert(usesPosition(key, draw.positions), 'Resolution must protect all position buffers pinned by this cut')
    assert(!usesPosition(key, {}), 'A name alone does not establish a live position buffer')
    return false
  }
  async function show(id, count, root=false) {
    const cut=t.cut(id,count).start(root)
    await t.ready(); t.draw(); await t.drain()
    assert.strictEqual(cut.result.value,id)
  }
  await show('root',1,true)
  await show('a',1)
  const handle=[...t.p.gpuEntries.values()].find(e=>e.descriptor.key==='a/0').handle
  await show('b',1)
  const retained = [...t.p.idleGpuAssets].find(entry => entry.descriptor.key === 'a/0')
  const descriptor = retained.descriptor
  assert.strictEqual(descriptor.prepare, null)
  assert(t.handles.has(handle))
  await show('a',1)
  assert.strictEqual([...t.p.gpuEntries.values()].find(e=>e.descriptor.key==='a/0').handle,handle)
  await show('b',1)
  assert(t.p.idleGpuAssets.has(retained))
  assert.strictEqual(retained.descriptor, descriptor)
  // Target c (2 draws) + displayed b + root fit in 220 B only after evicting idle a.
  const target=t.cut('c',2).start()
  await t.ready(); t.draw(); await t.drain()
  assert.strictEqual(target.result.value,'c')
  assert.strictEqual(t.p.stats().rootBridges,0)
  assert(t.p.stats().geometryCacheHits>0 && t.p.stats().geometryCacheEvictions>0)
  await t.clean()
}

async function trimIdleGeometryBeforeHandoff() {
  const MiB = 1048576, target = 30 * MiB
  const t = setup({retainGeometry:true, maximumGpuBytes:48 * MiB, maximumInputBytes:64 * MiB})
  async function show(id, root = false, bytes = 36) {
    const cut = t.cut(id, 1, {dynamicBindings:true})
    const pos = cut.spec.resources.at(-1)
    pos.bytes = bytes
    pos.prepare = function* () { yield; return {data:new Float32Array(bytes / 4)} }
    const stage = cut.start(root)
    await t.ready(); t.draw(); await t.drain()
    assert.strictEqual(stage.result.value, id)
  }
  await show('root', true)
  await show('idle')
  await show('displayed')
  assert.strictEqual(t.p.idleGpuAssets.size, 1)
  // The shared buffers, root and displayed positions occupy 126 B. Only
  // the old idle position buffer would push the handoff above the target.
  await show('new', false, target - 128)
  assert(t.p.stats().peakGpuGeometryBytes <= target)
  assert.equal(t.p.stats().geometryCacheEvictions, 1)
  // Pinned handoff geometry can still use the real GPU budget.
  await show('next', false, 1024)
  assert(t.p.stats().peakGpuGeometryBytes > target)
  assert.equal(t.p.stats().rootBridges, 0)
  await t.clean()
}

async function retainIdleGeometryUnderCap() {
  const t = setup({retainGeometry:true, maximumGpuBytes:512, maximumGeometryBytes:198, maximumInputBytes:512})
  async function show(id, options = {}, root = false) {
    const stage = t.cut(id, 1, options).start(root)
    await t.ready(); t.draw(); await t.drain()
    assert.strictEqual(stage.result.value, id)
    return t.p.displayedCut.pinnedByName.get(id + '/0').handle
  }
  await show('root', {}, true)
  const first = await show('turn-a')
  const second = await show('turn-b')
  await show('turn-c')
  await show('turn-d')
  assert(!t.handles.has(first), 'Oldest idle geometry buffer was not evicted under cap')
  assert(t.handles.has(second) || t.p.stats().geometryCacheEvictions >= 1)
  assert(t.p.stats().geometryCacheEvictions >= 1)
  assert(t.p.stats().gpuGeometryBytes <= 198)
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
  const original = t.p.lastPaintedCut
  assert(original && original === t.p.displayedCut)
  const pending = t.cut('pending', 2).start(); await t.drain(); t.hal.lose(); await t.drain()
  assert(pending.result.error); assert.strictEqual(t.p.stats().gpuBytes, 0); assert.strictEqual(t.p.stats().inputBytes, 0)
  assert.strictEqual(t.p.lastPaintedCut, null, 'A lost context has no painted cut')
  assert.strictEqual(t.p.stats().displayedCut, null); assert(!t.draw())
  t.hal.restore(); const restored = t.cut('restored-root', 1).start(true)
  assert.strictEqual(t.p.lastPaintedCut, null)
  await t.ready(); t.draw(); await t.drain(); assert(restored.result.value)
  assert.notStrictEqual(t.p.lastPaintedCut, original)
  assert.strictEqual(t.p.lastPaintedCut, t.p.displayedCut)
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

// WebGL1 can lack both sync objects and EXT_disjoint_timer_query. A
// superseded plan holds a terrain capture until its upload payloads drain.
// If no input or GPU limit is reached, a subsequent view still needs that slot.
async function cancelledCaptureWithoutPollableFence() {
  const t = setup({maximumGpuBytes: 1024, maximumCompletions: 64, fallback: true,
    maximumInputBytes: 1024, retainGeometry: true})
  let pressure = 0
  const finish = t.hal.finishPending
  t.hal.finishPending = reason => { if (reason === 'pressure') ++pressure; finish(reason) }
  async function publish(id, root = false) {
    t.cut(id, 1).start(root)
    await t.ready()
    assert(t.draw())
    await t.drain()
  }
  await publish('root', true)
  await publish('north')
  assert(t.p.surfacePendingUploads > 0)
  assert.strictEqual(pressure, 0)
  await publish('antimeridian')
  assert.deepStrictEqual(t.released, ['north'], 'Cancelled capture stranded at the last WebGL1 upload')
  assert.strictEqual(pressure, 1, 'Only the cancelled capture requires a completion')
  for (let i = 0; i < 3; ++i) { assert(t.draw()); await t.drain() }
  assert.strictEqual(pressure, 1, 'Repeated draws must not force new finishes')
  assert.strictEqual(t.frames.size, 0)
  await publish('polar')
  assert.strictEqual(pressure, 1, 'The already completed antimeridian capture has no pending payloads')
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
  assert.throws(() => storm.cut('overflow', 1).start(), error=>error.code==='surface_plan_pending')
  const slot=storm.p.waitForSurfaceSlot(), waited=observe(slot.promise)
  const superseded=storm.p.waitForSurfaceSlot(), cancelled=observe(superseded.promise)
  superseded.cancel()
  await storm.drain()
  assert(waited.settled && !waited.error,'Physical cut release did not wake latest publication')
  assert(cancelled.error?.name==='AbortError')
  assert.strictEqual(storm.p.stats().surfacePlans,0,'Cancelled cut metadata did not drain')
  const latest=storm.cut('latest',1).start()
  await storm.ready();storm.draw();await storm.drain()
  assert.strictEqual(latest.result.value,'latest')
  assert.strictEqual(storm.p.stats().surfacePlans,1)
  await storm.clean()
}

// A Mini Program decoder's single native image remains busy after onload
// until the corresponding GPU transfer releases its pixels. WebGL1 may lack
// both fences and timer queries, so the next root tile has no event to await.
async function singleDecoderPressure() {
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=', 'base64'))
  const {createMiniProgramImageDecoder} = require('../../adapters/miniprogram/image_decode')
  for (const fallback of [true, false]) for (const mini of [true, false]) {
    const decoder = mini ? createMiniProgramImageDecoder({createImage() {
      return {width: 1, height: 1, set src(_) { queueMicrotask(() => this.onload()) }}
    }}, {arrayBufferToBase64: bytes => Buffer.from(bytes).toString('base64')}, {maximumConcurrent: 1}) :
      createBrowserImageDecoder({Blob: class {}, createImageBitmap: async () => ({width: 1, height: 1, close() {}})},
        {maximumConcurrent: 1})
    const t = setup({maximumInputBytes: 4096, maximumGpuBytes: 1024, maximumCompletions: 64, fallback,
      imageDecoder: decoder, transport: {fetch() {
        return {promise: Promise.resolve({status: 200, data: png, headers: {}}), supportsPhysicalAbort: false, abort() { return false }}
      }}})
    let pressure = 0
    const finish = t.hal.finishPending
    t.hal.finishPending = reason => { if (reason === 'pressure') ++pressure; finish(reason) }
    const imagery = t.p.createSource('two-roots'), root = t.cut('two-roots', 1)
    const limits = {maximumBytes: 96, maximumDimension: 1, maximumPixels: 1, expectedWidth: 1, expectedHeight: 1}
    const resource = key => ({kind: 'texture', key, width: 1, height: 1, bytes: 4,
      imageRequest: {source: imagery, key, url: '/' + key, maxBytes: 96, limits}})
    const index = root.spec.resources.findIndex(entry => entry.key === 'root-image')
    root.spec.resources[index] = resource('root-image')
    root.spec.resources.push(resource('second'))
    root.spec.draws[0].bindings[1].texture = 'second'
    root.start(true)
    await t.ready()
    assert(t.draw())
    await t.drain()
    assert.strictEqual(t.p.stats().imagesDecoded, 2)
    assert.strictEqual(pressure, mini && fallback ? 1 : 0, 'Unexpected blocking completion for decoder handoff')
    await t.clean()
  }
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

async function nestedImageContinuation() {
  const png=Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=','base64'))
  let requests=0
  const decoder=createBrowserImageDecoder({Blob:class {},createImageBitmap:async()=>({width:1,height:1,close(){}})})
  const limits={maximumBytes:96,maximumDimension:1,maximumPixels:1,expectedWidth:1,expectedHeight:1}
  const nested=192+decoder.maximumQuote(limits).workBytes
  // Without the downstream quote, four 128-byte atlas workspaces can
  // occupy the entire remaining input budget and strand every child.
  const t=setup({maximumGpuBytes:4096,maximumInputBytes:nested+144,imageDecoder:decoder,transport:{fetch(){
    ++requests;return {promise:Promise.resolve({status:200,data:png,headers:{}}),supportsPhysicalAbort:false,abort(){return false}}
  }}})
  const source=t.p.createSource('nested-atlas-images'),root=t.cut('root',1).start(true)
  await t.ready();t.draw();await t.drain();assert(root.result.value)
  const target=t.cut('atlas-target',4)
  for(let i=0;i<4;++i){
    const key='atlas/'+i,child={source,key:'child/'+i,url:'/child/'+i,maxBytes:96,limits}
    target.spec.resources.push({key,kind:'texture',bytes:64,width:4,height:4,imageSource:source,nestedImageBytes:nested,
      prepare(){
        const handle=t.p.requestImage(child,true)
        const promise=handle.promise.then(image=>{image.release();return {pixels:new Uint8Array(64)}})
        return {promise,cancel:()=>handle.cancel()}
      }})
    target.spec.draws[i].bindings=Array.from({length:4},()=>({texture:key,rect:[1,1,0,0]}))
  }
  const ticket=target.start();await t.ready();t.draw();await t.drain()
  assert(ticket.result.value==='atlas-target'&&requests===4,'Composite children did not drain')
  await t.clean()
}

async function terrainWhileImageryPending() {
  const pending = deferred()
  const decoder = createBrowserImageDecoder({Blob: class {}, createImageBitmap() { throw Error('unexpected decode') }})
  const t = setup({maximumSurfacePreparations: 1, maximumInputBytes: 1024, maximumGpuBytes: 512,
    imageDecoder: decoder, transport: {fetch() {
      return {promise: pending.promise, supportsPhysicalAbort: false, abort() { return false }}
    }}})
  t.cut('root', 1).start(true)
  await t.ready(); t.draw(); await t.drain()
  while (t.jobs.length) await t.gpu()
  const source = t.p.createSource('slow')
  const texture = observe(t.p.admitPoolTexture({source, key: 'slow', width: 1, height: 1,
    imageRequest: {source, key: 'slow', url: '/slow', maxBytes: 96,
      limits: {maximumBytes: 96, maximumDimension: 1, maximumPixels: 1, expectedWidth: 1, expectedHeight: 1}}}, 1).promise)
  await t.drain()
  assert.equal(t.p.stats().physicalInFlight, 1)
  const terrain = t.cut('detail', 2).start()
  await t.ready(); t.draw(); await t.drain()
  assert.equal(terrain.result.value, 'detail')
  assert.equal(t.p.stats().physicalInFlight, 1)
  assert.equal(texture.settled, false)
  t.p.releaseSource(source)
  pending.resolve({status: 404, data: new Uint8Array(), headers: {}})
  await t.drain()
  assert.equal(texture.error?.name, 'AbortError')
  while (t.jobs.length) await t.gpu()
  await t.clean()
}

async function decoupledPoolWarmingAndCancellation() {
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=', 'base64'))
  let requests = 0, closed = 0
  const lateResponse = deferred()
  const response = {status: 200, data: png, headers: {}}
  const decoder = createBrowserImageDecoder({Blob: class {}, createImageBitmap: async () =>
    ({width: 1, height: 1, close() { ++closed }})})
  const t = setup({maximumInputBytes: 384, maximumTextureBytes: 8, retainTextures: true, imageDecoder: decoder, transport: {fetch(url) {
    ++requests
    const promise = url === '/old-source' ? lateResponse.promise : Promise.resolve(response)
    return {promise, supportsPhysicalAbort: false, abort() { return false }}
  }}})
  const images = t.p.createSource('warming-images'), root = t.cut('root', 1)
  root.start(true); await t.ready(); t.draw(); await t.drain()
  while (t.jobs.length) await t.gpu()
  assert.strictEqual(t.p.primeTexture, undefined)
  const resource = (key, source = images) => ({source, key, kind: 'texture', bytes: 4, width: 1, height: 1,
    imageRequest: {source, key, url: '/' + key, maxBytes: 96,
      limits: {maximumBytes: 96, maximumDimension: 1, maximumPixels: 1, expectedWidth: 1, expectedHeight: 1}}})

  // Immediate cancel before fetch consumes zero requests.
  const cancelled = t.p.admitPoolTexture(resource('cancelled'), -10)
  const abort = observe(cancelled.promise)
  cancelled.cancel(); await t.drain()
  assert(abort.error && abort.error.name === 'AbortError')
  assert.strictEqual(requests, 0)

  // Source release aborts in-flight pool texture without leaking texture bytes.
  const old = t.p.createSource('superseded-warming-images')
  const stopping = observe(t.p.admitPoolTexture(resource('old-source', old), -10).promise)
  await t.drain()
  assert.strictEqual(t.p.stats().physicalInFlight, 1)
  t.p.releaseSource(old); await t.drain()
  assert(stopping.error && stopping.error.name === 'AbortError')
  lateResponse.resolve(response); await t.drain()
  assert.strictEqual(t.p.stats().physicalInFlight, 0)
  assert.strictEqual(t.p.stats().gpuTextureBytes, 4)
  assert.strictEqual(closed, 0)

  // Low-priority (-10) background regional warming admits into pool without touching displayedCut.
  const warm = t.p.admitPoolTexture(resource('horizon-warm'), -10)
  await t.drain()
  const tile = await warm.promise
  while (t.jobs.length) await t.gpu()
  const entry = t.p.poolTextureByHandle.get(tile.handle)
  assert(entry && entry.poolOwned && entry.available && entry.state === 'resident')
  assert.strictEqual(t.p.displayedCut.spec.id, 'root')
  assert.strictEqual(t.p.surfaceStage, null)
  assert.strictEqual(requests, 2); assert.strictEqual(closed, 1)

  // Capacity check prevents non-evicting overflow.
  assert.strictEqual(t.p.canAdmitPoolTexture(4), false)
  assert.throws(() => t.p.admitPoolTexture(resource('overflow'), -10), err => err.code === 'gpu_capacity')
  assert.strictEqual(t.p.stats().textureCacheEvictions, 0)

  const retirement = observe(t.p.retirePoolTexture(tile.handle, tile.bytes))
  await t.drain()
  while (t.jobs.length) await t.gpu()
  assert(retirement.settled && !retirement.error, 'Texture retirement did not observe its fence')
  await t.clean()
}

async function geometryFenceOwnership() {
  for (const mode of ['transfer', 'completion', 'wrong-epoch', 'cancel', 'lost', 'destroy', 'rejected']) {
    const t = setup({maximumGpuBytes: 1024, maximumInputBytes: 1024})
    const cut = t.cut('fences', 2), transfer = deferred(), next = deferred(), releases = []
    const [first, second] = cut.spec.resources.slice(-2)
    first.prepare = function*() {
      return {data: new Uint8Array(first.bytes), metric: new Float64Array(1), release(fenced) { releases.push(fenced === true) }}
    }
    // Keep the cut preparing while the first upload completes.
    second.prepare = () => ({promise: next.promise, cancel() { next.reject(Object.assign(Error(), {name: 'AbortError'})) }})
    const upload = t.hal.uploadBatch
    let posted = false
    t.hal.uploadBatch = items => {
      if (!items.some(item => item.key === first.key)) return upload(items)
      posted = true
      t.hal.failUpload = mode === 'rejected'
      const batch = upload(items)
      if (mode !== 'completion') batch.transferred = transfer.promise
      return batch
    }
    const owner = cut.start(true)
    await t.drain()
    assert(posted)
    assert.deepStrictEqual(releases, [], 'Upload submission cannot release its input')
    if (mode === 'cancel') owner.cancel()
    if (mode === 'lost') t.hal.lose()
    const closing = mode === 'destroy' ? t.p.destroy() : null
    if (mode === 'completion') {
      for (let i = 0; i < 8 && !releases.length; ++i) await t.gpu()
    }
    else transfer.resolve({reason: 'fence', epoch: mode === 'wrong-epoch' ? 99 : 1})
    await t.drain()
    assert.deepStrictEqual(releases, [mode === 'transfer' || mode === 'completion'], mode)
    next.resolve({data: new Uint8Array(second.bytes)})
    await t.clean()
    if (closing) await closing
    assert.strictEqual(releases.length, 1, 'Transfer and completion both released an output')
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

async function horizonBaseRingAndFlightFallback() {
  const t = setup({maximumGpuBytes: 360, maximumInputBytes: 1024, retainGeometry: true, retainTextures: true})
  const submittedDraws = []
  const origDraw = t.hal.drawBatch
  t.hal.drawBatch = function(frame) { submittedDraws.push(frame.draws.slice()); return origDraw.call(this, frame) }
  try {
    assert.strictEqual(t.p.orbitCuts, undefined)
    t.cut('orbit-root', 1).start(true); await t.ready()
    t.p.renderFrame({viewVersion: 0, projection: new Float32Array(16)}); await t.drain()
    const cut = t.cut('horizon-cut', 3, {viewVersion: 1, viewRestricted: true})
    cut.spec.draws[0].baseRing = false
    cut.spec.draws[1].baseRing = true
    cut.spec.draws[2].baseRing = false
    const staged = cut.start(); await t.ready()
    // Draw 0 visible, Draw 1 off-frustum but baseRing=true (MUST render), Draw 2 off-frustum & !baseRing (MUST cull).
    assert(t.p.renderFrame({viewVersion: 1, projection: new Float32Array(16),
      visible: d => d.positionsKey === 'horizon-cut/0'}))
    await t.drain()
    assert.strictEqual(staged.result.value, 'horizon-cut')
    assert.deepStrictEqual(submittedDraws.at(-1).map(d => d.positionsKey), ['horizon-cut/0', 'horizon-cut/1'])
    const {frustumVisibility} = require('../../sdk/js/terrain/imagery_error')
    const ring = t.p.displayedCut.resolved[1], resources = t.p.gpuBytes
    const submit = shift => {
      const matrix = [1,0,0,shift, 0,1,0,0, 0,0,1,0, 0,0,0,1]
      assert(t.p.renderFrame({viewVersion: 1, visible:d => d.positionsKey === 'horizon-cut/0',
        intersectsBounds:frustumVisibility(matrix)}))
      assert.equal(t.p.gpuBytes, resources)
      return submittedDraws.at(-1).includes(ring)
    }
    assert(submit(0), 'Unknown horizon bounds must stay visible')
    ring.bounds = [100,0,-1, 110,1,1]
    assert(!submit(0), 'Mesh entirely outside the current frustum')
    assert(submit(-84), 'Keep the conservative floating-point margin on each plane')
    assert(submit(-105), 'A new camera immediately exposes the same resident draw')
    assert.strictEqual(t.p.displayedCut.resolved[1], ring)
    // Non-reusable flight frame falls back cleanly to full-globe rootCut with zero rootBridges.
    assert(t.p.renderFrame({viewVersion: 2, projection: new Float32Array(16), reusesProjection: () => false}))
    assert.strictEqual(t.p.displayedCut, t.p.rootCut)
    assert.strictEqual(t.p.lastDrawCount, 1)
    assert.strictEqual(t.p.surfaceMetrics.rootBridges, 0)
    assert(t.p.gpuBytes <= 360)
  } finally { await t.clean() }
}

async function weightCappedUploadBatching() {
  const {rgbaBytes} = require('../../sdk/js/imagery/texture_bytes')
  const t = setup({maximumGpuBytes: 16 * 1024 * 1024, maximumInputBytes: 8 * 1024 * 1024, maximumUploadBatch: 16, maximumCompletions: 64})
  const batchSizes = []
  const origUpload = t.hal.uploadBatch.bind(t.hal)
  let simulateUploadMsPerItem = 0
  t.hal.uploadBatch = items => {
    batchSizes.push({count: items.length, kinds: items.map(item => item.kind + (item.mipmaps ? ':mip' : ''))})
    if (simulateUploadMsPerItem > 0) t.advanceClock(items.length * simulateUploadMsPerItem)
    return origUpload(items)
  }
  const source = t.p.createSource('weight-source')
  const mipBytes = rgbaBytes(16, 16, true)
  const plainBytes = rgbaBytes(16, 16, false)

  // M3 caps mipmapped textures to <= 1 per atomic batch even while idle to hold B2 <= 2.5 ms.
  const paused = []
  const origCanUpload = t.hal.canUpload
  t.hal.canUpload = () => false
  for (let i = 0; i < 4; ++i) {
    paused.push(t.p.admitPoolTexture({source, key: 'imagery/1/5/0/' + i, width: 16, height: 16, mipmaps: true, bytes: mipBytes,
      *prepare() { return {pixels: new Uint8Array(16 * 16 * 4)} }}))
  }
  await t.drain()
  assert.strictEqual(t.p.surfaceUploads.length, 4)
  t.hal.canUpload = origCanUpload
  t.p.wake()
  await t.drain()
  const results = await Promise.all(paused.map(h => h.promise))
  assert.deepStrictEqual(batchSizes.map(b => b.count), [1, 1, 1, 1], 'Mipmapped texture uploads must cap at 1 per atomic batch')
  assert(t.p.stats().peakUploadBatchWeight <= 6)

  // Interactive mode caps non-mipmapped textures to 1 per batch as well (busy && tex >= 1).
  batchSizes.length = 0
  t.tasks.setInteractionActive(true)
  t.hal.canUpload = () => false
  const interactiveHandles = []
  for (let i = 0; i < 3; ++i) {
    interactiveHandles.push(t.p.admitPoolTexture({source, key: 'imagery/1/6/0/' + i, width: 16, height: 16, mipmaps: false, bytes: plainBytes,
      *prepare() { return {pixels: new Uint8Array(16 * 16 * 4)} }}))
  }
  await t.drain()
  assert.strictEqual(t.p.surfaceUploads.length, 3)
  t.hal.canUpload = origCanUpload
  t.p.wake()
  await t.drain()
  const interactiveResults = await Promise.all(interactiveHandles.map(h => h.promise))
  assert.deepStrictEqual(batchSizes.map(b => b.count), [1, 1, 1], 'Interactive texture uploads must cap at 1 per atomic batch')
  t.tasks.setInteractionActive(false)

  // Geometry VBO buffers (weight 1) cap at <= 6 per idle batch even with maximumUploadBatch = 16.
  batchSizes.length = 0
  t.hal.canUpload = () => false
  const cut = t.cut('vbo-cap', 12).start(true)
  await t.drain()
  assert(t.p.surfaceUploads.length >= 12)
  t.hal.canUpload = origCanUpload
  t.p.wake()
  await t.ready(); t.draw(); await t.drain()
  assert.strictEqual(cut.result.value, 'vbo-cap')
  assert(batchSizes.every(b => b.count <= 6), 'Geometry VBO upload batch exceeded 6 buffers')

  // Adaptive timing guard: if non-mipmapped texture uploads take 1.0 ms each (3.0 ms for 3),
  // subsequent batches automatically tighten to 1 to stay under 1.4 ms target.
  batchSizes.length = 0
  simulateUploadMsPerItem = 1.0
  t.hal.canUpload = () => false
  const slowHandles = []
  for (let i = 0; i < 5; ++i) {
    slowHandles.push(t.p.admitPoolTexture({source, key: 'imagery/1/7/0/' + i, width: 16, height: 16, mipmaps: false, bytes: plainBytes,
      *prepare() { return {pixels: new Uint8Array(16 * 16 * 4)} }}))
  }
  await t.drain()
  t.hal.canUpload = origCanUpload
  t.p.wake()
  await t.drain()
  const slowResults = await Promise.all(slowHandles.map(h => h.promise))
  assert.strictEqual(batchSizes[0].count, 3)
  assert.strictEqual(batchSizes[1].count, 1, 'Adaptive timing guard did not tighten slow texture upload batch: ' + JSON.stringify(batchSizes))

  for (const res of [...results, ...interactiveResults, ...slowResults]) t.p.retirePoolTexture(res.handle, res.bytes)
  await t.drain()
  while (t.jobs.length) await t.gpu()
  await t.clean()
}

async function decoupledPoolTextureAndResolveBindings() {
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=', 'base64'))
  let closes = 0, requests = 0
  const decoder = createBrowserImageDecoder({Blob: class {}, createImageBitmap: async () => ({width: 1, height: 1, close() { ++closes }})})
  const t = setup({maximumGpuBytes: 1024, maximumTextureBytes: 16, maximumInputBytes: 512, maximumUploadBatch: 4,
    imageDecoder: decoder, transport: {fetch() {
      ++requests
      return {promise: Promise.resolve({status: 200, data: png, headers: {}}), supportsPhysicalAbort: false, abort() { return false }}
    }}})
  const root = t.cut('root', 1).start(true)
  await t.ready(); t.draw(); await t.drain()
  assert.strictEqual(root.result.value, 'root')
  while (t.jobs.length) await t.gpu()
  const baseGpuBytes = t.p.stats().gpuBytes
  const baseTextureBytes = t.p.stats().gpuTextureBytes
  const imagery = t.p.createSource('pool-imagery')

  // Admit a decoupled pool texture via imageRequest WITHOUT staging any new SurfacePlan.
  const spec = {source: imagery, key: 'imagery/1/10/2/3', width: 1, height: 1, mipmaps: false,
    imageRequest: {source: imagery, key: 'imagery/1/10/2/3', url: '/tile/10/2/3', maxBytes: 96,
      limits: {maximumBytes: 96, maximumDimension: 1, maximumPixels: 1, expectedWidth: 1, expectedHeight: 1}}}
  const admit = t.p.admitPoolTexture(spec, 5)
  assert.strictEqual(t.p.stats().poolTextureBytes, 4)
  assert.strictEqual(t.p.stats().gpuTextureBytes, baseTextureBytes + 4)
  await t.drain()
  const tile = await admit.promise
  assert.strictEqual(tile.bytes, 4); assert.strictEqual(tile.epoch, 1); assert.strictEqual(tile.key, 'imagery/1/10/2/3')
  assert.strictEqual(requests, 1)
  while (t.jobs.length) await t.gpu()
  assert.strictEqual(closes, 1, 'Decoded image lease must release after upload completion')

  // Telemetry check: pool texture is visible in gpuEntries with poolOwned=true, available=true, state='resident'.
  const entry = t.p.poolTextureByHandle.get(tile.handle)
  assert(entry && entry.poolOwned && entry.available && entry.state === 'resident')
  assert.strictEqual(entry.descriptor.kind, 'texture')
  assert.strictEqual(entry.descriptor.key, 'imagery/1/10/2/3')
  assert.strictEqual(t.p.gpuEntries.get(entry.descriptor.identity), entry)

  // Zero-restage resolveBindings updates draw bindings + mirrors poolOwned entry in plan.pinnedByName.
  const cutsBefore = t.p.stats().cutsPublished
  let resolveCalls = 0
  const ok = t.p.renderFrame({
    projection: new Float32Array(16),
    time: 100,
    resolveBindings(painted, frame) {
      ++resolveCalls
      const draw = painted.resolved[0]
      const oldBinding = draw.bindings[0]
      const nextBinding = Object.freeze({texture: tile.handle, rect: Object.freeze([1, 1, 0, 0])})
      draw.previous = [oldBinding, oldBinding, oldBinding, oldBinding]
      draw.bindings = [nextBinding, nextBinding, nextBinding, nextBinding]
      draw.mix = 0.5
      painted.pinnedByName.set(tile.key, {available: true, handle: tile.handle, pins: new Set([painted]), poolOwned: true, descriptor: {key: tile.key, kind: 'texture'}})
      return {fading: true, blendEnd: frame.time + 150}
    }
  })
  assert(ok)
  assert.strictEqual(resolveCalls, 1)
  assert.strictEqual(t.p.fading, true)
  assert.strictEqual(t.p.stats().cutsPublished, cutsBefore, 'resolveBindings must not restage a SurfacePlan')

  // Stage a geometry-only cut with spec.dynamicBindings = true referencing the pool handle directly (0 textures in spec.resources!),
  // then mutate draw.bindings[q] in-place inside resolveBindings (exact TileBindingResolver contract!).
  const geomOnly = t.cut('geom-only', 1, {dynamicBindings: true})
  geomOnly.spec.resources = geomOnly.spec.resources.filter(r => r.kind !== 'texture')
  geomOnly.spec.draws[0].bindings = Array.from({length: 4}, () => ({texture: tile.key, handle: tile.handle, rect: [1, 1, 0, 0]}))
  const expired = {retired:true}
  const geometry = geomOnly.spec.draws[0]
  geometry.bindings[1].handle = expired
  geometry.subtiles = [{texture: expired}]
  let fallbackCount = 0
  geomOnly.spec.fallbackBinding = (draw, q) => {
    ++fallbackCount
    assert(Object.isFrozen(draw) && Object.isFrozen(draw.bindings[q]))
    assert.strictEqual(q, 1)
    return geometry.bindings[0]
  }
  const geomStage = geomOnly.start()
  await t.ready()
  assert.strictEqual(fallbackCount, 1)
  assert.strictEqual(geometry.bindings[1].handle, expired)
  let mutatedInPlace = false
  t.p.renderFrame({
    projection: new Float32Array(16),
    time: 300,
    resolveBindings(painted) {
      const draw = painted.resolved[0]
      assert.strictEqual(draw.bindings[1].texture, tile.handle)
      assert(!draw.subtiles, 'Retired subtile slices must not reach the first frame')
      assert(!Object.isFrozen(draw.bindings), 'dynamicBindings cut must expose mutable per-draw bindings array')
      assert(!draw.immutableBindings)
      draw.bindings[0] = Object.freeze({texture: tile.handle, rect: Object.freeze([0.5, 0.5, 0, 0])})
      painted.pinnedByName.set(tile.key, {available: true, handle: tile.handle, pins: new Set([painted]), poolOwned: true, descriptor: {key: tile.key, kind: 'texture'}})
      mutatedInPlace = true
      return {fading: false}
    }
  })
  await t.drain()
  assert(mutatedInPlace)
  assert.strictEqual(geomStage.result.value, 'geom-only')
  assert.strictEqual(t.p.fading, false)
  assert.strictEqual(entry.state, 'resident', 'Pool texture must remain resident across cut changes')
  assert(t.handles.has(tile.handle))

  // The scene chooses the quadrants as soon as the geometry is ready. A
  // texture observed before the upload can already be gone by that point.
  const lateCut = (id, lookup) => {
    const cut = t.cut(id, 1, {dynamicBindings: true, [resolveQuadrant]: lookup})
    cut.spec.resources = cut.spec.resources.filter(r => r.kind !== 'texture')
    cut.spec.draws[0].bindings = new Array(4)
    return cut.start()
  }
  const resolved = []
  const upload = t.hal.canUpload
  t.hal.canUpload = () => false
  let chosen = expired
  const deferredCut = lateCut('deferred', (d, q) => {
    resolved.push(q)
    return Object.freeze({texture:chosen, rect:Object.freeze([1, 1, 0, 0])})
  })
  await t.drain()
  assert.deepStrictEqual(resolved, [])
  chosen = tile.handle
  t.hal.canUpload = upload
  t.p.wake()
  await t.ready()
  assert.deepStrictEqual(resolved, [0,1,2,3])
  t.p.renderFrame({projection:new Float32Array(16), time:325, resolveBindings(plan) {
    assert(plan.resolved[0].bindings.every(b => b.texture === chosen && Object.isFrozen(b)))
  }})
  await t.drain()
  assert.strictEqual(deferredCut.result.value, 'deferred')
  const lostCut = lateCut('expired', () => ({texture:expired, rect:[1,1,0,0]}))
  await t.drain()
  for (let i = 0; i < 20 && !lostCut.result.settled; ++i) await t.gpu()
  assert.match(String(lostCut.result.error), /Cut lost GPU resource/)
  assert.strictEqual(t.p.displayedCut.spec.id, 'deferred')

  // Replace geom-only cut to confirm cancelSurfacePlan skips poolOwned mirrors in pinnedByName without retiring the pool texture.
  const thirdCut = t.cut('third-geom', 1).start()
  await t.ready()
  t.p.renderFrame({projection: new Float32Array(16), time: 350, resolveBindings: () => ({fading: false})})
  await t.drain()
  assert.strictEqual(thirdCut.result.value, 'third-geom')
  assert.strictEqual(entry.state, 'resident', 'Pool texture must survive cancelSurfacePlan of a dynamicBindings cut')
  assert(t.handles.has(tile.handle))

  // Fenced retirement keeps bytes charged until GPU fence completes, then decrements to exact 0.
  const retired = observe(t.p.retirePoolTexture(tile.handle, tile.bytes))
  await t.drain()
  assert(!retired.settled, 'Pool texture retirement resolved before GPU fence completed')
  assert.strictEqual(t.p.stats().poolTextureBytes, 4, 'Bytes decremented before retirement fence')
  while (t.jobs.length) await t.gpu()
  assert(retired.settled && !retired.error)
  assert.strictEqual(t.p.stats().poolTextureBytes, 0)
  assert.strictEqual(t.p.stats().poolTextures, 0)
  assert.strictEqual(t.p.stats().gpuTextureBytes, baseTextureBytes)
  assert(!t.handles.has(tile.handle))

  // Capacity check & context loss drainage.
  assert(t.p.canAdmitPoolTexture(4))
  assert(!t.p.canAdmitPoolTexture(100))
  assert.throws(() => t.p.admitPoolTexture({...spec, key: 'imagery/1/10/9/9', width: 4, height: 4, imageRequest: undefined,
    *prepare() { return {pixels: new Uint8Array(64)} }}), error => error.code === 'gpu_capacity')

  // Admit + cancel while queued, and admit + context loss while resident -> exact 0 bytes.
  const origCanUpload = t.hal.canUpload
  t.hal.canUpload = () => false
  const cancelled = t.p.admitPoolTexture({...spec, key: 'imagery/1/11/0/0', imageRequest: undefined,
    *prepare() { return {pixels: new Uint8Array(4)} }})
  const cancelObs = observe(cancelled.promise)
  cancelled.cancel(); await t.drain()
  assert(cancelObs.error && cancelObs.error.name === 'AbortError')
  assert.strictEqual(t.p.stats().poolTextureBytes, 0)
  t.hal.canUpload = origCanUpload

  const live = t.p.admitPoolTexture({...spec, key: 'imagery/1/11/1/1', imageRequest: undefined,
    *prepare() { return {pixels: new Uint8Array(4)} }})
  await t.drain()
  const liveTile = await live.promise
  assert(t.handles.has(liveTile.handle))
  t.hal.lose(); await t.drain()
  assert.strictEqual(t.p.stats().poolTextureBytes, 0)
  assert.strictEqual(t.p.stats().poolTextures, 0)
  assert.strictEqual(t.p.stats().gpuBytes, 0)
  t.hal.restore()

  // Admit after restore and drain via destroy().
  const postRestore = t.p.admitPoolTexture({...spec, key: 'imagery/1/11/2/2', imageRequest: undefined,
    *prepare() { return {pixels: new Uint8Array(4)} }})
  await t.drain()
  const restoredTile = await postRestore.promise
  assert.strictEqual(restoredTile.epoch, 2)
  assert.strictEqual(baseGpuBytes > 0, true)
  await t.clean()
}

async function main() {
  await checkpointBackpressure(false)
  await checkpointBackpressure(true)
  await cancelDuringPinning()
  await relativeOriginsAndSnapshots()
  await geometryFenceOwnership()
  await closedHandoffAndFeedback(); await closedHandoffAndFeedback(100); await closedHandoffAndFeedback(100, 100)
  await localHandoffRetainsCoverage()
  await terrainWhileImageryPending()
  await failureAndCancellation(); await contextAndCompletionPressure(); await immediateContextRestore()
  await cancelledCaptureWithoutPollableFence()
  await singleDecoderPressure()
  await admissionAndFallback(); await imageUploadOwnership(); await nestedImageContinuation(); await decoupledPoolWarmingAndCancellation()
  await physicalGeometryPreparation(); await retirementBeforeUploadReceipt(); await projectedZoomCoverage(); await reuseIdleGeometry()
  await trimIdleGeometryBeforeHandoff()
  await projectedPanCoverage()
  await retainIdleGeometryUnderCap(); await reuseIdleTextures()
  await horizonBaseRingAndFlightFallback()
  await weightCappedUploadBatching()
  await decoupledPoolTextureAndResolveBindings()
  console.log('FramePipeline surfaces: whole-cut admission, no partial publication, HorizonBaseRing, decoupled pool, failed upload retention, context fencing and drained ownership passed')
}
const deadline = setTimeout(() => { throw Error('Surface pipeline did not drain') }, 30000)
main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => clearTimeout(deadline))
