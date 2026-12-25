'use strict'

const assert = require('assert')
const {FrameCoordinator} = require('../../sdk/js/runtime/frame_coordinator')
const {TerrainScene} = require('../../sdk/js/terrain/terrain_scene')

function display() {
  let now = 0, visibleAt = 0, id = 0, cost = .4
  const requests = new Map(), draws = []
  const coordinator = new FrameCoordinator({now:() => now, displayTime:() => visibleAt,
    cameraPreviewBudgetMs:8,
    requestFrame(cb) { requests.set(++id,cb); return id },
    cancelFrame(handle) { requests.delete(handle) },
    render() { draws.push({begin:now, displayAt:visibleAt}); now += cost; return true }})
  function frame(at) {
    now = visibleAt = at
    const callbacks = [...requests.values()]
    requests.clear()
    for (const cb of callbacks) cb()
  }
  coordinator.invalidate(); frame(100)
  return {coordinator, draws, frame, setClock(t) { now=t }, setCost(t) { cost=t }}
}

async function verifyPresentations() {
  const good = display()
  const clock = good.coordinator
  good.setClock(101.1)
  clock.invalidate()
  clock.submitCameraPreview(() => true)
  await Promise.resolve()
  assert.deepEqual(good.draws.map(x => x.begin),[100,101.1],
    'Ready resident imagery should draw within the current display budget')
  clock.invalidate()
  clock.submitCameraPreview(() => true)
  await Promise.resolve()
  assert.equal(good.draws.length,2,'At most one ready cut may use the current display interval')
  good.frame(116.7)
  assert.equal(good.draws.length,3)
  clock.destroy()
  const input = display()
  input.setClock(102)
  const move = () => input.coordinator.invalidate()
  input.coordinator.request('input', move, 101)
  await Promise.resolve()
  assert.equal(input.draws.length, 2, 'A fresh pointer event can follow a cheap background draw')
  input.coordinator.request('input', move, 102)
  await Promise.resolve()
  assert.equal(input.draws.length, 2, 'Repeated events must coalesce until the next frame')
  input.frame(116.7)
  assert.equal(input.draws.length, 3)
  input.coordinator.destroy()
  // A short pointer turn, followed by a slower non-input redraw, then
  // a new move in the same display interval as that redraw.
  for (const mode of ['recent', 'stale', 'pause', 'expensive', 'combined', 'animation', 'failed']) {
    const h = display(), c = h.coordinator
    const draw = ts => { c.markInput(ts); c.invalidate() }
    h.setClock(101)
    h.setCost(mode === 'expensive' ? 5.5 : 2)
    const render = c.options.render
    if (mode === 'failed') c.options.render = () => (render(), false)
    c.request('input', () => { if (mode === 'combined') h.setClock(104); draw(101) }, 101)
    await Promise.resolve()
    c.options.render = render
    assert.equal(h.draws.length, 2)
    if (mode === 'pause') { c.setPaused(true); c.setPaused(false) }
    const at = mode === 'stale' ? 166.7 : 133.3
    c.invalidate()
    h.setCost(4.6)
    h.frame(at)
    assert.equal(h.draws.length, 3)
    let animated = false
    if (mode === 'animation') c.request('animation', () => { animated = true })
    h.setClock(at + 5)
    h.setCost(2)
    c.request('input', () => draw(at + 5), at + 5)
    await Promise.resolve()
    assert.equal(h.draws.length, mode === 'recent' ? 4 : 3, mode)
    assert(!animated)
    c.request('input', () => draw(at + 7), at + 7)
    await Promise.resolve()
    assert.equal(h.draws.length, mode === 'recent' ? 4 : 3, 'At most one early submission')
    h.frame(at + 16.7)
    assert.equal(h.draws.length, mode === 'recent' ? 5 : 4)
    assert.equal(animated, mode === 'animation')
    c.destroy()
  }
  for (const mode of ['camera','late','cancelled','input']) {
    const host = display(), coordinator = host.coordinator
    let active = true
    host.setClock(mode==='late'?108.1:101.1)
    if (mode==='input') coordinator.request('input',() => assert.equal(host.draws.length,1))
    coordinator.invalidate()
    if (mode==='camera') coordinator.submitCameraPreview()
    else coordinator.submitCameraPreview(() => active)
    if (mode==='cancelled') active=false
    await Promise.resolve()
    assert.equal(host.draws.length,1,mode+' should use the normal display callback')
    host.frame(116.7)
    assert.equal(host.draws.length,2)
    coordinator.destroy()
  }
  // Fresh display frame input preview submits via microtask without waiting for next rAF;
  // same-display input holds for the next display callback.
  const fresh = display()
  fresh.setClock(116.7)
  let ranInput = 0
  fresh.coordinator.request('input', () => { ++ranInput; fresh.coordinator.invalidate() })
  await Promise.resolve()
  assert.equal(ranInput, 0, 'Same-display input must hold for next display callback')
  fresh.frame(116.7)
  assert.equal(ranInput, 1)
  assert.equal(fresh.draws.length, 2)
  // Advance displayTime to a fresh frame before rAF arrives.
  const fresh2 = (() => {
    let now = 0, visibleAt = 0, id = 0
    const requests = new Map(), draws = []
    const coordinator = new FrameCoordinator({now:() => now, displayTime:() => visibleAt,
      cameraPreviewBudgetMs:8,
      requestFrame(cb) { requests.set(++id,cb); return id },
      cancelFrame(handle) { requests.delete(handle) },
      render() { draws.push({begin:now, displayAt:visibleAt}); now += .4; return true }})
    coordinator.invalidate()
    now = visibleAt = 100
    for (const cb of [...requests.values()]) { requests.clear(); cb() }
    return {coordinator, draws, set(t, d) { now = t; visibleAt = d }}
  })()
  fresh2.set(117.0, 116.7)
  fresh2.coordinator.request('input', () => fresh2.coordinator.invalidate())
  await Promise.resolve()
  assert.equal(fresh2.draws.length, 2, 'Fresh-display input preview should submit in the current turn')
  fresh.coordinator.destroy(); fresh2.coordinator.destroy()
}

function verifyReadyCut() {
  const calls = []
  const scene = Object.assign(Object.create(TerrainScene.prototype), {
    closed: false, paused: false, frame: {viewVersion: 17}, frameTask: null,
    pipeline: {surfaceLost: false},
    requestPresentation: arg => { calls.push(arg) }
  })
  assert.strictEqual(TerrainScene.prototype.canSubmitResidentCut, undefined)
  scene.scheduleFrame()
  assert.deepEqual(calls, [null])
  scene.paused = true; scene.scheduleFrame()
  scene.paused = false; scene.pipeline.surfaceLost = true; scene.scheduleFrame()
  scene.pipeline.surfaceLost = false; scene.frame = null; scene.scheduleFrame()
  assert.strictEqual(calls.length, 1)
}

module.exports = async function verifyResidentSurfaceSubmit() {
  await verifyPresentations()
  verifyReadyCut()
  console.log('Resident cut submission, frame budget, input order and stage replacement passed')
}
