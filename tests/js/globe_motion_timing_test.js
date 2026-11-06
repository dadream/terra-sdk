const assert = require('assert')
const {TerraInteractionController} = require('../../sdk/js/interaction/terra_interaction_controller')
const {TerraCameraMotionController} = require('../../sdk/js/camera/terra_camera_motion')

function clock() {
  let time = 0, id = 0
  const jobs = new Map()
  return {now: () => time, requestFrame(fn) { jobs.set(++id, fn); return id },
    cancelFrame(key) { jobs.delete(key) },
    tick(dt) { time += dt; const pending = [...jobs.values()]; jobs.clear(); pending.forEach(fn => fn(time)) },
    get pending() { return jobs.size } }
}
function input() {
  const host = clock(), changes = []
  const camera = {panBy() {}, zoomBy() {}, orbitBy() {}, cancelAnimation() {},
    applyInteraction(change) { changes.push({...change}) }}
  return {host, changes, controller: new TerraInteractionController(camera,
    {...host, now: host.now, inertiaEnabled: false, deadZonePixels: 0})}
}
function drag(steps, mode) {
  const f = input(), packet = (x, timeMs) => ({pointers: [{id: 1, x, y: 0}], timeMs})
  f.controller.begin({...packet(0, 0), mode})
  for (let i = 1; i <= steps; ++i) {
    f.controller.update(packet(240 * i / steps, 240 * i / steps)); f.host.tick(240 / steps)
  }
  f.controller.end({pointers: [], timeMs: 240})
  const result = f.changes.reduce((sum, c) => sum + (mode === 'look' ? c.headingDegrees : c.xPixels), 0)
  f.controller.destroy(); assert.strictEqual(f.host.pending, 0)
  return result
}
function flight() {
  const host = clock()
  let view = {schema: 'terra.view-state.v2', mode: 'globe', target: {
    longitudeDegrees: 116.5623, latitudeDegrees: 40.74863, heightMeters: 0},
  rangeMeters: 9567, tiltDegrees: 76.3, headingDegrees: 14.5}
  const controller = new TerraCameraMotionController({getView: () => view, setView: v => { view = v }},
    {...host, now: host.now, radius: 6378137})
  controller.flyTo([2.2945, 48.8584, 0], {path: 'staged', durationMs: 1000})
  return {host, controller, view: () => view}
}
const cases = {
  'drag preserves displacement across event frequencies'() {
    for (const steps of [1, 4, 24]) assert(Math.abs(drag(steps, 'move') - 240) < 1e-9)
  },
  'rotation preserves angle across event frequencies'() {
    for (const steps of [1, 4, 24]) assert(Math.abs(drag(steps, 'look') - 60) < 1e-9)
  },
  'pointer IDs may be omitted for a portable pinch packet'() {
    const f = input()
    f.controller.begin({pointers: [{x: 0, y: 0}, {x: 20, y: 0}], timeMs: 0})
    f.controller.update({pointers: [{x: 0, y: 0}, {x: 40, y: 0}], timeMs: 16})
    f.host.tick(16)
    assert.strictEqual(f.changes[0].zoomScale, .5)
    f.controller.destroy(); assert.strictEqual(f.host.pending, 0)
  },
  'inertia integrates the same path at different frame cadences'() {
    const totals = []
    for (const cadence of [8, 16, 40, 500]) {
      const f = input()
      f.controller.setOptions({inertiaEnabled: true})
      f.controller.begin({pointers: [{id: 1, x: 0, y: 0}], timeMs: 0})
      f.controller.update({pointers: [{id: 1, x: 20, y: 0}], timeMs: 16})
      f.host.tick(16); f.controller.end({pointers: [], timeMs: 16})
      for (let n = 0; n < 100 && f.host.pending; ++n) f.host.tick(cadence)
      totals.push(f.changes.reduce((sum, c) => sum + c.xPixels, 0))
      assert.strictEqual(f.host.pending, 0); f.controller.destroy()
    }
    for (const total of totals) assert(Math.abs(total - totals[0]) < 1e-8)
  },
  'staged flight follows elapsed time after a delayed frame'() {
    const f = flight()
    try {
      f.host.tick(0); f.host.tick(1000)
      assert.strictEqual(f.controller.state().mode, 'idle')
      assert.strictEqual(f.view().target.longitudeDegrees, 2.2945)
      assert.strictEqual(f.host.pending, 0)
    } finally { f.controller.destroy() }
  },
  'interaction listeners can cancel inertia during camera application'() {
    const f = input()
    f.controller.setOptions({inertiaEnabled: true})
    f.controller.begin({pointers: [{id: 1, x: 0, y: 0}], timeMs: 0})
    f.controller.update({pointers: [{id: 1, x: 20, y: 0}], timeMs: 16})
    f.host.tick(16); f.controller.end({pointers: [], timeMs: 16})
    f.controller.setOptions({onEvent(type) { if (type === 'camerachange') f.controller.cancel() }})
    f.host.tick(16)
    assert.strictEqual(f.host.pending, 0)
    assert.strictEqual(f.controller.inertia, null)
    f.controller.destroy()
  },
  'flyTo supports pause, resume and cancellation without stale callbacks'() {
    const f = flight()
    try {
      f.host.tick(0); f.host.tick(200)
      assert.strictEqual(f.controller.pause(), true)
      const paused = JSON.stringify(f.view())
      f.host.tick(5000); assert.strictEqual(JSON.stringify(f.view()), paused)
      assert.strictEqual(f.controller.resume(), true)
      f.host.tick(800); assert.strictEqual(f.controller.state().mode, 'idle')
      assert.strictEqual(f.view().target.longitudeDegrees, 2.2945)
      assert.strictEqual(f.host.pending, 0)
    } finally { f.controller.destroy() }
  },
  'state listeners can cancel a flight without an obsolete completion'() {
    const f = flight()
    f.controller.onState = state => { if (state.progress > 0) f.controller.stop('listener') }
    f.host.tick(1000)
    assert.strictEqual(f.controller.state().reason, 'listener')
    assert.strictEqual(f.host.pending, 0)
    f.controller.destroy()
  },
  'manual movement invalidates arrival at the previous flight target'() {
    const f = flight()
    f.host.tick(1000)
    assert.strictEqual(f.controller.state().reason, 'flying_complete')
    f.controller.stop('interaction')
    assert.strictEqual(f.controller.state().reason, 'interaction')
    f.controller.destroy()
  }
}
let failures = 0
for (const [name, run] of Object.entries(cases)) {
  try { run(); console.log('PASS ' + name) }
  catch (error) { ++failures; console.error('FAIL ' + name + ': ' + error.message) }
}
if (failures) process.exitCode = 1
