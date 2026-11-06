const assert = require('assert')
const {sceneState} = require('../../sdk/js/runtime/scene_state')
const {bindInteraction} = require('../../adapters/browser/interaction')
const {FrameCoordinator} = require('../../sdk/js/runtime/frame_coordinator')

function ready() {
  return {resources: {achievedLodError: 1, requestedLodThreshold: 1.25},
    terrainSelection: {desiredViewRevision: 4, preparedViewRevision: 4, presentedViewRevision: 4},
    renderer: {draws: {submitted: 2}, textures: {}, quality: {covered: true, missingCount: 0,
      cameraCurrent: true, terrainSelectionCurrent: true, geometryTargetComplete: true,
      targetMet: true, resolvedMaxPixelError: 1, targetPixelError: 1.25, settled: true, quiescent: true},
    transition: {gpuSubmission: {pending: false}, handoff: {phase: 'presented'}}}}
}
const state = ready(), original = JSON.stringify(state)
assert.strictEqual(sceneState(state).ready, true)
assert.strictEqual(JSON.stringify(state), original, 'Reading status mutated scheduling state')
state.cameraMotion = {mode: 'idle', progress: 1, reason: 'flying_complete'}
state.renderer.quality.targetMet = false
state.renderer.quality.resolvedMaxPixelError = 12
assert.strictEqual(sceneState(state).camera.arrived, true)
assert.strictEqual(sceneState(state).ready, false, 'Camera arrival accepted incomplete imagery')
state.renderer.quality.limitationReasons = ['source-level']
assert.strictEqual(sceneState(state).status, 'source-limited')
assert.strictEqual(sceneState(state).ready, false)
state.resources.limitedByCapacity = true
assert.strictEqual(sceneState(state).status, 'capacity-limited')
for (const change of [s => {s.terrainSelection.presentedViewRevision = 3},
  s => {s.renderer.transition.gpuSubmission.pending = true},
  s => {s.cameraGround = {demand: {active: true, revision: 2, pending: true}}},
  s => {s.renderer.quality.resolvedMaxPixelError = Infinity},
  s => {s.paused = true}, s => {s.error = 'failure'}]) {
  const s = ready(); change(s); assert.strictEqual(sceneState(s).ready, false)
}

// DOM cancellation must never become pointer-up inertia; wheel units and all
// listeners/captures belong to this optional binding, not the application.
const listeners = new Map(), pointers = new Set(), calls = []
const canvas = {addEventListener(k, fn) {listeners.set(k, fn)}, removeEventListener(k) {listeners.delete(k)},
  getBoundingClientRect: () => ({left: 10, top: 20, height: 600}),
  setPointerCapture: id => pointers.add(id), hasPointerCapture: id => pointers.has(id),
  releasePointerCapture: id => pointers.delete(id)}
const viewer = {camera: {getView: () => ({schema: 'terra.view-state.v2'})}, interaction: {}}
for (const name of ['begin', 'update', 'end', 'wheel', 'cancel']) viewer.interaction[name] = p => calls.push([name, p])
const binding = bindInteraction(viewer, canvas, {now: () => 100})
const event = {pointerId: 1, clientX: 110, clientY: 220, timeStamp: 90, preventDefault() {}}
listeners.get('pointerdown')(event)
assert.deepStrictEqual(calls[0][1].pointers, [{id: 1, x: 100, y: 200}])
listeners.get('pointercancel')(event)
assert.strictEqual(calls[calls.length - 1][0], 'cancel')
assert.strictEqual(pointers.size, 0)
listeners.get('wheel')({...event, deltaY: 3, deltaMode: 1})
assert.strictEqual(calls[calls.length - 1][1].deltaPixels, 48)
assert.strictEqual(calls[calls.length - 1][1].timeMs, 90)
listeners.get('pointerdown')(event)
binding.destroy(); binding.destroy()
assert.strictEqual(listeners.size, 0); assert.strictEqual(pointers.size, 0)

let now = 100, frame, submitted = false
const clock = new FrameCoordinator({now: () => now, requestFrame(fn) {frame = fn; return 1},
  cancelFrame() {frame = null}, render: () => submitted})
clock.markInput(20); clock.markInput(90); clock.invalidate(); frame()
assert.strictEqual(clock.snapshot(true).inputToSubmit.count, 0, 'No draw recorded as an input response')
submitted = true; now = 120; clock.invalidate(); frame()
assert.strictEqual(clock.snapshot(true).inputToSubmit.lastMs, 100, 'Merged input lost its oldest timestamp')
assert.strictEqual(clock.snapshot(true).inputToApply.maximumMs, 80)
clock.markInput(110); clock.setPaused(true); clock.setPaused(false)
now = 1000; clock.invalidate(); frame()
assert.strictEqual(clock.snapshot(true).inputToSubmit.count, 1, 'Pause retained a stale input marker')
clock.destroy()
console.log('Scene precision, arrival separation, browser input ownership and response metric boundaries passed')
