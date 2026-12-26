const assert = require('assert')

const { TerraInteractionController } = require(
  '../../sdk/js/interaction/terra_interaction_controller')
const {bindInteraction} = require('../../adapters/browser/interaction')
const {TerraMiniProgramInteractionAdapter} = require('../../adapters/miniprogram/terra_miniprogram_interaction')

class FrameClock {
  constructor() {
    this.time = 0
    this.nextId = 1
    this.callbacks = new Map()
    this.timers = new Map()
  }

  request(callback) {
    const id = this.nextId++
    this.callbacks.set(id, callback)
    return id
  }

  cancel(id) {
    this.callbacks.delete(id)
  }

  setTimer(callback, delay) {
    const id = this.nextId++
    this.timers.set(id, {callback, due: this.time + delay})
    return id
  }

  clearTimer(id) { this.timers.delete(id) }

  advance(milliseconds) {
    const end = this.time + milliseconds
    while (true) {
      const next = [...this.timers].filter(([, timer]) => timer.due <= end)
        .sort((a, b) => a[1].due - b[1].due)[0]
      if (!next) break
      this.time = next[1].due
      this.timers.delete(next[0])
      next[1].callback()
    }
    this.time = end
  }

  tick(milliseconds) {
    this.advance(milliseconds === undefined ? 16 : milliseconds)
    const callbacks = Array.from(this.callbacks.values())
    this.callbacks.clear()
    callbacks.forEach((callback) => callback(this.time))
  }
}

class FakeCamera {
  constructor() {
    this.changes = []
    this.cancelCount = 0
  }

  panBy(change) { this.changes.push({ pan: change }) }
  zoomBy(scale, options) { this.changes.push({ zoom: scale, options }) }
  orbitBy(change) { this.changes.push({ orbit: change }) }
  applyInteraction(change) { this.changes.push(Object.assign({}, change)) }
  cancelAnimation() { this.cancelCount += 1 }
}

function pointer(id, x, y) {
  return { id, x, y }
}

function create(options) {
  const clock = new FrameClock()
  const camera = new FakeCamera()
  const events = []
  const controller = new TerraInteractionController(camera, Object.assign({
    requestFrame: (callback) => clock.request(callback),
    cancelFrame: (id) => clock.cancel(id),
    now: () => clock.time,
    setTimer: (callback, delay) => clock.setTimer(callback, delay),
    clearTimer: id => clock.clearTimer(id),
    onEvent: (type, detail) => events.push({ type, detail })
  }, options))
  return { camera, clock, controller, events }
}

function testMoveDeadZoneAndFrameMerge() {
  const pairs = []
  const value = create({ inertiaEnabled: false, onInputApplied: (...args) => pairs.push(args) })
  value.controller.begin({ pointers: [pointer(1, 10, 10)], timeMs: 0 })
  assert(!value.events.some((event) => event.type === 'interactionstart'))
  value.controller.update({ pointers: [pointer(1, 12, 11)], timeMs: 10 })
  value.clock.tick()
  assert.strictEqual(value.camera.changes.length, 0)
  assert(!value.events.some((event) => event.type === 'interactionstart'))
  value.controller.update({ pointers: [pointer(1, 20, 15)], timeMs: 20, receivedAtMs: 25 })
  value.controller.update({ pointers: [pointer(1, 40, 25)], timeMs: 30, receivedAtMs: 31 })
  assert(value.events.some((event) => event.type === 'interactionstart'))
  assert.strictEqual(value.camera.changes.length, 0)
  value.clock.tick()
  assert.strictEqual(value.camera.changes.length, 1)
  assert.strictEqual(value.camera.changes[0].xPixels, 30)
  assert.strictEqual(value.camera.changes[0].yPixels, 15)
  assert.deepStrictEqual(value.camera.changes[0].panAnchor, {x: 10, y: 10, gesture:1})
  assert.deepStrictEqual(pairs, [[20, 25]])
  value.controller.end({ pointers: [], timeMs: 40 })
  assert(value.events.some((event) => event.type === 'interactionstart'))
  assert(value.events.some((event) => event.type === 'interactionend'))
  assert(value.events.some((event) => event.type === 'camerasettle'))
}

function testTapDoesNotActivateInteraction() {
  const value = create({ inertiaEnabled: false })
  value.controller.begin({ pointers: [pointer(1, 10, 10)], timeMs: 0 })
  value.controller.end({ pointers: [], timeMs: 20 })
  assert(!value.events.some((event) => event.type === 'interactionstart'))
  assert(!value.events.some((event) => event.type === 'interactionend'))
  assert(value.events.some((event) => event.type === 'tap'))
  assert(value.events.some((event) => event.type === 'camerasettle'))
}

function testMergedInputPreservesDisplacement() {
  const value = create({
    inertiaEnabled: false
  })
  value.controller.begin({ pointers: [pointer(1, 0, 0)], timeMs: 0 })
  value.controller.update({ pointers: [pointer(1, 200, -200)], timeMs: 16 })
  value.clock.tick()
  assert.strictEqual(value.camera.changes[0].xPixels, 200)
  assert.strictEqual(value.camera.changes[0].yPixels, -200)
  value.controller.update({ pointers: [pointer(1, 201, -199)], timeMs: 32 })
  value.clock.tick()
  assert.strictEqual(value.camera.changes[1].xPixels, 1)
  assert.strictEqual(value.camera.changes[1].yPixels, 1)
}

function testPinchAndPointerRestart() {
  const value = create({ inertiaEnabled: false })
  value.controller.begin({
    pointers: [pointer(1, 10, 10), pointer(2, 30, 10)], timeMs: 0
  })
  value.controller.update({
    pointers: [pointer(1, 5, 10), pointer(2, 35, 20)], timeMs: 16
  })
  value.clock.tick()
  const pinch = value.camera.changes[0]
  assert(pinch.zoomScale < 1)
  assert.deepStrictEqual(pinch.anchor, { x: 20, y: 15 })
  assert.deepStrictEqual(pinch.panAnchor, {x: 20, y: 10, gesture:1})
  assert.notStrictEqual(pinch.headingDegrees, 0)

  value.controller.update({ pointers: [pointer(1, 6, 11)], timeMs: 32 })
  assert.strictEqual(value.camera.changes.length, 1)
  value.controller.update({ pointers: [pointer(1, 16, 11)], timeMs: 48 })
  value.clock.tick()
  assert.strictEqual(value.camera.changes.length, 2)
  assert.strictEqual(value.camera.changes[1].xPixels, 10)
}

function testTouchTransitions() {
  const {controller, camera, clock, events} = create({inertiaEnabled: false})
  const both = [pointer(1, 0, 0), pointer(2, 100, 0)]
  controller.begin({pointers: both, timeMs: 0})
  // Pure rotation changes neither the midpoint nor the span.
  controller.update({pointers: [pointer(2, 50, 50), pointer(1, 50, -50)], timeMs: 10})
  clock.tick()
  assert.strictEqual(camera.changes[0].headingDegrees, 90)
  assert.strictEqual(camera.changes[0].zoomScale, 1)
  assert.strictEqual(camera.changes[0].tiltDegrees, 0)
  controller.end({pointers:[pointer(2, 50, 50)], timeMs: 18})
  controller.update({pointers:[pointer(2, 56, 50)], timeMs: 27})
  controller.end({pointers: [], timeMs: 30})
  assert.strictEqual(camera.changes[1].xPixels, 6)
  assert.strictEqual(camera.changes[1].panAnchor.x, 50)
  controller.begin({pointers: both, timeMs: 32})
  controller.end({pointers: [both[0]], timeMs: 35})
  controller.end({pointers: [], timeMs: 40})
  assert(!events.some(event => event.type === 'tap'), 'Pinch release must not select the map')
  controller.begin({pointers: both, timeMs: 50})
  controller.update({pointers: [pointer(1, -15, 1), pointer(2, 115, -1)], timeMs: 60})
  clock.tick()
  assert.strictEqual(camera.changes[2].headingDegrees, 0)
  assert.strictEqual(camera.changes[2].tiltDegrees, 0)
  assert.deepStrictEqual(camera.changes[2].anchor, {x: 50, y: 0})
  controller.destroy()
}

function testBrowserAndMiniTouch() {
  const {controller, camera, clock} = create({inertiaEnabled: false})
  const listeners = new Map(), captured = new Set()
  const canvas = {style: {touchAction: 'pan-y'}, getBoundingClientRect: () => ({left: 15, top: 40}),
    addEventListener(name, fn) { listeners.set(name, fn) }, removeEventListener(name) { listeners.delete(name) },
    setPointerCapture(id) { captured.add(id) }, hasPointerCapture(id) { return captured.has(id) },
    releasePointerCapture(id) { captured.delete(id) }}
  const binding = bindInteraction({interaction: controller}, canvas, {now: () => clock.time})
  const send = (name, pointerId, x, y) => listeners.get(name)({pointerId, pointerType: 'touch',
    clientX: x + 15, clientY: y + 40, timeStamp: clock.time, preventDefault() {}})
  assert.strictEqual(canvas.style.touchAction, 'none')
  send('pointerdown', 1, 0, 40); send('pointerdown', 2, 100, 40)
  send('pointermove', 1, 0, 30); send('pointermove', 2, 100, 30); clock.tick()
  assert.strictEqual(camera.changes[0].tiltDegrees, 2)
  assert.strictEqual(camera.changes[0].headingDegrees, 0)
  assert.strictEqual(camera.changes[0].yPixels, 0)
  send('pointerup', 1, 0, 30)
  send('pointermove', 2, 110, 30); clock.tick()
  assert.strictEqual(camera.changes[1].xPixels, 10)
  send('pointercancel', 2, 110, 30)
  send('pointerdown', 1, 0, 50); send('pointerdown', 2, 100, 50)
  send('pointermove', 1, 0, 18); send('pointermove', 2, 100, 18); clock.tick()
  assert.strictEqual(camera.changes[2].tiltDegrees, 6.4)
  assert.strictEqual(camera.changes[2].headingDegrees, 0)
  send('pointercancel', 1, 0, 18)
  binding.destroy()
  assert.strictEqual(canvas.style.touchAction, 'pan-y')
  assert.strictEqual(captured.size + listeners.size + clock.callbacks.size, 0)
  const adapter = new TerraMiniProgramInteractionAdapter(controller, {canvasRect: () => ({left: 15, top: 40})})
  adapter.begin({touches: [{identifier: 2, clientX: 15, clientY: 50}], timeStamp: 80})
  adapter.begin({touches: [{identifier: 2, x: 0, y: 10}, {identifier: 3, x: 100, y: 10}], timeStamp: 85})
  adapter.update({touches: [{identifier: 2, clientX: 5, clientY: 50},
    {identifier: 3, clientX: 125, clientY: 50}, {identifier: 4, x: 120, y: 11}], timeStamp: 98})
  adapter.end({touches: [{identifier: 2, x: -10, y: 10}], timeStamp: 105})
  assert.deepStrictEqual(camera.changes[3].anchor, {x: 50, y: 10})
  assert.strictEqual(camera.changes[3].zoomScale, 100 / 120)
  adapter.destroy(); controller.destroy()
}

function testRefreshIndependentInertia() {
  function travel(hz) {
    const {controller, camera, clock} = create()
    controller.begin({pointers: [pointer(1, 0, 0)], timeMs: 0})
    controller.update({pointers: [pointer(1, 25, 0)], timeMs: 16})
    controller.end({pointers: [], timeMs: 16})
    for (let i = 0; i < hz; ++i) clock.tick(1000 / hz)
    assert.strictEqual(clock.callbacks.size, 0)
    controller.destroy()
    return camera.changes.reduce((total, change) => total + change.xPixels, 0)
  }
  assert(Math.abs(travel(60) - travel(120)) < 1e-8)
  assert(Math.abs(travel(90) - travel(144)) < 1e-8)
}

function testLookAndCancel() {
  const value = create({ mode: 'move', inertiaEnabled: false })
  value.controller.begin({
    pointers: [pointer(7, 10, 10)], timeMs: 0, mode: 'look'
  })
  value.controller.update({ pointers: [pointer(7, 30, 30)], timeMs: 16 })
  value.clock.tick()
  assert.strictEqual(value.camera.changes[0].headingDegrees, 5)
  assert.strictEqual(value.camera.changes[0].tiltDegrees, -4)
  value.controller.update({ pointers: [pointer(7, 60, 60)], timeMs: 32 })
  value.controller.cancel()
  value.clock.tick()
  assert.strictEqual(value.camera.changes.length, 1)
}

function testFiniteInertiaAndNewTouchCancellation() {
  const value = create({
    inertiaMinimumPixelsPerMs: 0.05,
    inertiaMaximumDurationMs: 64,
    inertiaDecayPerFrame: 0.5
  })
  value.controller.begin({ pointers: [pointer(1, 0, 0)], timeMs: 0 })
  value.controller.update({ pointers: [pointer(1, 20, 0)], timeMs: 16 })
  value.clock.tick()
  value.controller.end({ pointers: [], timeMs: 17 })
  value.clock.tick()
  value.clock.tick()
  assert(value.camera.changes.length >= 2)
  value.controller.begin({ pointers: [pointer(2, 1, 1)], timeMs: 60 })
  const count = value.camera.changes.length
  value.clock.tick(100)
  assert.strictEqual(value.camera.changes.length, count)
  assert(value.events.some((event) => event.type === 'animationcancel'))
  value.controller.destroy()
  assert.throws(() => value.controller.begin({
    pointers: [pointer(3, 0, 0)], timeMs: 200
  }), /destroyed/)
}

function testWheelBurstSettlement() {
  const value = create(), {controller, clock, camera, events} = value
  const count = type => events.filter(event => event.type === type).length
  let expectedLogScale = 0
  for (let frame = 0; frame < 60; ++frame) {
    const deltaPixels = frame < 35 ? -80 : 65
    expectedLogScale += deltaPixels * .001
    controller.wheel({deltaPixels, timeMs: clock.time, anchor: {x: 100, y: 75}})
    clock.tick()
    assert.strictEqual(count('camerasettle'), 0, 'A wheel frame prematurely settled the active burst')
    assert.strictEqual(clock.timers.size, 1, 'Wheel events accumulated idle timers')
  }
  assert.strictEqual(count('interactionstart'), 1)
  assert.strictEqual(camera.changes[0].wheelStart, true)
  assert(camera.changes.slice(1).every(change => !change.wheelStart))
  assert(Math.abs(camera.changes.reduce((n, change) => n + Math.log(change.zoomScale), 0) - expectedLogScale) < 1e-10,
    'Burst reversal lost wheel displacement')
  clock.advance(123)
  assert.strictEqual(count('camerasettle'), 0)
  clock.advance(1)
  assert.strictEqual(count('camerasettle'), 1)
  assert.strictEqual(count('interactionend'), 1)
  assert.strictEqual(clock.timers.size + clock.callbacks.size, 0)
  controller.wheel({deltaPixels: 0, timeMs: clock.time, anchor: {x: 100, y: 75}})
  assert.strictEqual(clock.timers.size, 0, 'Zero displacement extended interaction')
  controller.destroy()
}

function testWheelGestureBoundaryWithMergedPackets() {
  const {controller, clock, camera} = create()
  const wheel = (deltaPixels, receivedAtMs) => controller.wheel({deltaPixels,timeMs:clock.time,receivedAtMs,anchor:{x:100,y:75}})
  wheel(-120, 2)
  clock.advance(3)
  wheel(-120, 4)
  clock.tick()
  assert.strictEqual(camera.changes[0].wheelStart, true, 'Merged packets lost the gesture boundary')
  assert.strictEqual(camera.changes[0].receivedAtMs, 2)
  wheel(120)
  clock.tick()
  assert(!camera.changes[1].wheelStart, 'Reversal within the same gesture began a new one')
  clock.advance(140)
  wheel(120)
  clock.tick()
  assert.strictEqual(camera.changes[2].wheelStart, true, 'New outward gesture inherited the previous burst')
  controller.destroy()
}

function testLookGestureOwnership() {
  const beginnings=[],{controller,clock,camera}=create({onOrbitBegin:id=>beginnings.push(id)})
  controller.begin({pointers:[pointer(1,100,100)],timeMs:0,mode:'look'})
  controller.update({pointers:[pointer(1,100,90)],timeMs:10})
  controller.update({pointers:[pointer(1,100,80)],timeMs:15})
  clock.tick()
  assert.strictEqual(camera.changes[0].orbitGesture,beginnings[0])
  controller.end({pointers:[],timeMs:20})
  controller.begin({pointers:[pointer(1,100,80)],timeMs:25,mode:'look'})
  controller.update({pointers:[pointer(1,100,100)],timeMs:30})
  clock.tick()
  assert.notStrictEqual(beginnings[0],beginnings[1])
  assert.strictEqual(camera.changes[1].orbitGesture,beginnings[1])
  controller.destroy()
}

function testWheelDelayedFrameAndTeardown() {
  for (const end of ['idle', 'cancel', 'destroy', 'pointer']) {
    const {controller, clock, camera, events} = create({inertiaEnabled: false})
    controller.wheel({deltaPixels: -120, timeMs: 0, anchor: {x: 5, y: 6}})
    if (end === 'cancel' || end === 'destroy') controller[end]()
    else if (end === 'pointer') controller.begin({pointers: [pointer(1, 0, 0)], timeMs: 0})
    clock.advance(140)
    assert.strictEqual(camera.changes.length, end === 'idle' || end === 'pointer' ? 1 : 0,
      'Delayed wheel input was dropped or applied after cancellation')
    assert.strictEqual(clock.timers.size + clock.callbacks.size, 0)
    if (end === 'pointer') {
      assert(!events.some(event => event.type === 'camerasettle'), 'Wheel timeout settled an active pointer')
      controller.end({pointers: [], timeMs: clock.time})
    }
    assert.strictEqual(events.filter(event => event.type === 'camerasettle').length, 1)
    controller.destroy()
  }
}

function testWheelInputDuringSettlementFlush() {
  const {controller, camera, clock, events} = create()
  let repeat = true
  camera.applyInteraction = change => {
    camera.changes.push(change)
    if (repeat) {
      repeat = false
      controller.wheel({deltaPixels: 20, timeMs: clock.time, anchor: {x: 0, y: 0}})
    }
  }
  controller.wheel({deltaPixels: 10, timeMs: 0, anchor: {x: 0, y: 0}})
  clock.advance(140)
  assert(!events.some(event => event.type === 'camerasettle'), 'A previous timeout ended reentrant input')
  clock.advance(140)
  assert.strictEqual(camera.changes.length, 2)
  assert.strictEqual(events.filter(event => event.type === 'camerasettle').length, 1)
  assert.strictEqual(clock.timers.size + clock.callbacks.size, 0)
  controller.destroy()
}

function testHeldDragDoesNotRestartInertia() {
  const value = create({inertiaMinimumPixelsPerMs: .01})
  value.controller.begin({pointers:[pointer(1,10,10)],timeMs:0})
  value.controller.update({pointers:[pointer(1,58,10)],timeMs:16})
  value.clock.tick()
  value.clock.advance(700)
  const count=value.camera.changes.length
  value.controller.end({pointers:[],timeMs:value.clock.time})
  value.clock.tick(250)
  assert.strictEqual(value.camera.changes.length,count)
  assert.strictEqual(value.clock.callbacks.size,0)
  value.controller.destroy()
}

function testDefaultTimersDoNotBindController() {
  const originalSet = global.setTimeout, originalClear = global.clearTimeout
  const clock = new FrameClock()
  global.setTimeout = function (callback, delay) {
    'use strict'
    assert.strictEqual(this, undefined, 'Native timer was called with the controller as receiver')
    return clock.setTimer(callback, delay)
  }
  global.clearTimeout = function (id) {
    'use strict'
    assert.strictEqual(this, undefined, 'Native cancellation was called with the controller as receiver')
    clock.clearTimer(id)
  }
  try {
    const camera = new FakeCamera(), controller = new TerraInteractionController(camera)
    controller.wheel({deltaPixels: -10, timeMs: 0, anchor: {x: 0, y: 0}})
    controller.wheel({deltaPixels: -10, timeMs: 1, anchor: {x: 0, y: 0}})
    clock.advance(140)
    assert.strictEqual(camera.changes.length, 1)
    assert.strictEqual(clock.timers.size, 0)
    controller.wheel({deltaPixels: 10, timeMs: 141, anchor: {x: 0, y: 0}})
    controller.destroy()
    assert.strictEqual(clock.timers.size, 0)
  } finally { global.setTimeout = originalSet; global.clearTimeout = originalClear }
}

function main() {
  testMoveDeadZoneAndFrameMerge()
  testTapDoesNotActivateInteraction()
  testMergedInputPreservesDisplacement()
  testPinchAndPointerRestart()
  testTouchTransitions()
  testBrowserAndMiniTouch()
  testRefreshIndependentInertia()
  testLookAndCancel()
  testFiniteInertiaAndNewTouchCancellation()
  testHeldDragDoesNotRestartInertia()
  testWheelBurstSettlement()
  testWheelGestureBoundaryWithMergedPackets()
  testLookGestureOwnership()
  testWheelDelayedFrameAndTeardown()
  testWheelInputDuringSettlementFlush()
  testDefaultTimersDoNotBindController()
  console.log('Mini Program interaction controller tests passed.')
}

main()
