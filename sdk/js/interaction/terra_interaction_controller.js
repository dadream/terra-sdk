const DEFAULT_OPTIONS = {
  mode: 'move',
  rotateEnabled: true,
  tiltEnabled: true,
  inertiaEnabled: true,
  deadZonePixels: 4,
  inertiaMinimumPixelsPerMs: 0.08,
  inertiaMaximumDurationMs: 320,
  inertiaDecayPerFrame: 0.84
}
const WHEEL_SETTLE_MS = 140

function finite(value, name) {
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be finite`)
  }
  return value
}

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value))
}

function normalizePointers(pointers) {
  if (!Array.isArray(pointers) || pointers.length > 2) {
    throw new Error('Interaction pointers must contain zero to two entries')
  }
  return pointers.map((pointer, index) => ({
    id: String(pointer.id === undefined ? index : pointer.id),
    x: finite(pointer.x, 'Pointer X'),
    y: finite(pointer.y, 'Pointer Y')
  })).sort((left, right) => left.id.localeCompare(right.id))
}

function samePointerIds(left, right) {
  return left.length === right.length && left.every(
    (pointer, index) => pointer.id === right[index].id)
}

function centroid(pointers) {
  const sum = pointers.reduce((value, pointer) => ({
    x: value.x + pointer.x,
    y: value.y + pointer.y
  }), { x: 0, y: 0 })
  return { x: sum.x / pointers.length, y: sum.y / pointers.length }
}

function distance(pointers) {
  if (pointers.length < 2) {
    return 0
  }
  return Math.hypot(pointers[1].x - pointers[0].x,
    pointers[1].y - pointers[0].y)
}

function angleDegrees(pointers) {
  if (pointers.length < 2) {
    return 0
  }
  return Math.atan2(pointers[1].y - pointers[0].y,
    pointers[1].x - pointers[0].x) * 180 / Math.PI
}

function wrapDegrees(value) {
  return ((value + 180) % 360 + 360) % 360 - 180
}

class TerraInteractionController {
  constructor(camera, options) {
    if (!camera || typeof camera.panBy !== 'function' ||
      typeof camera.zoomBy !== 'function' ||
      typeof camera.orbitBy !== 'function') {
      throw new Error('Interaction camera is incomplete')
    }
    this.camera = camera
    this.options = Object.assign({}, DEFAULT_OPTIONS)
    this.active = null
    this.pending = null
    this.frameHandle = null
    this.inertia = null
    this.wheelActivity = null
    this.destroyed = false
    this.gesture = 0
    this.setOptions(options || {})
    this.requestFrame = this.options.requestFrame ||
      ((callback) => setTimeout(() => callback(this.now()), 16))
    this.cancelFrame = this.options.cancelFrame || (handle => clearTimeout(handle))
    this.now = this.options.now || Date.now
    // Browser timer functions require their Window receiver. Calling a stored
    // native function as this.setTimer would bind the controller instead.
    this.setTimer = this.options.setTimer || ((callback, delay) => setTimeout(callback, delay))
    this.clearTimer = this.options.clearTimer || (handle => clearTimeout(handle))
  }

  setOptions(options) {
    const value = options || {}
    if (value.mode !== undefined && value.mode !== 'move' &&
      value.mode !== 'look') {
      throw new Error('Interaction mode must be move or look')
    }
    const numeric = ['deadZonePixels', 'inertiaMinimumPixelsPerMs',
      'inertiaMaximumDurationMs', 'inertiaDecayPerFrame']
    numeric.forEach((name) => {
      if (value[name] !== undefined) {
        finite(value[name], name)
      }
    })
    Object.assign(this.options, value)
    this.options.deadZonePixels = Math.max(0, this.options.deadZonePixels)
    this.options.inertiaMaximumDurationMs = clamp(
      this.options.inertiaMaximumDurationMs, 0, 1000)
    this.options.inertiaDecayPerFrame = clamp(
      this.options.inertiaDecayPerFrame, 0, 0.99)
  }

  begin(packet) {
    this.requireActiveRuntime()
    const pointers = normalizePointers(packet && packet.pointers)
    const timeMs = finite(packet && packet.timeMs, 'Interaction time')
    const requestedMode = packet && packet.mode
    if (requestedMode !== undefined && requestedMode !== 'move' &&
      requestedMode !== 'look') {
      throw new Error('Interaction packet mode must be move or look')
    }
    if (!pointers.length) {
      throw new Error('Interaction begin requires at least one pointer')
    }
    this.cancelMotion()
    // A new pointer gesture ends the wheel burst, not its already accepted
    // input. Preserve pending displacement when the user changes gestures
    // before the next animation frame.
    this.flush()
    const continuing = Boolean(this.active)
    this.finishActive(false)
    this.finishWheel(false)
    this.pending = null
    this.cancelScheduledFrame()
    if (typeof this.camera.cancelAnimation === 'function') {
      this.camera.cancelAnimation()
    }
    this.active = {
      gesture: ++this.gesture,
      ids: pointers.map((pointer) => pointer.id),
      canTap: !continuing && pointers.length === 1,
      semantic: pointers.length === 2 ? 'pinch' :
        (requestedMode || this.options.mode),
      startPointers: pointers,
      lastPointers: pointers,
      startedAt: timeMs,
      lastTime: timeMs,
      moved: false,
      velocityX: 0,
      velocityY: 0
    }
    if (this.active.semantic === 'look' && this.options.onOrbitBegin)
      this.options.onOrbitBegin(this.active.gesture)
  }

  update(packet) {
    this.requireActiveRuntime()
    const pointers = normalizePointers(packet && packet.pointers)
    const timeMs = finite(packet && packet.timeMs, 'Interaction time')
    if (!pointers.length) {
      this.end({ pointers, timeMs })
      return
    }
    if (!this.active || !samePointerIds(
      pointers, this.active.lastPointers)) {
      this.begin({ pointers, timeMs })
      return
    }
    const elapsed = Math.max(1, timeMs - (this.active.moved ? this.active.lastTime : this.active.startedAt))
    this.active.inputTimeMs = timeMs
    this.active.receivedAtMs = packet.receivedAtMs
    if (this.active.semantic === 'pinch') {
      this.updatePinch(pointers)
    } else {
      this.updateSingle(pointers, elapsed)
    }
    this.active.lastPointers = pointers
    this.active.lastTime = timeMs
  }

  updateSingle(pointers, elapsed) {
    const previous = (this.active.moved ? this.active.lastPointers : this.active.startPointers)[0]
    const current = pointers[0]
    const dx = current.x - previous.x
    const dy = current.y - previous.y
    const start = this.active.startPointers[0]
    const travel = Math.hypot(current.x - start.x, current.y - start.y)
    if (!this.active.moved && travel < this.options.deadZonePixels) {
      return
    }
    this.markActiveMoved()
    this.active.velocityX = dx / elapsed
    this.active.velocityY = dy / elapsed
    if (this.active.semantic === 'look') {
      this.queue({
        headingDegrees: this.options.rotateEnabled ? dx * 0.25 : 0,
        tiltDegrees: this.options.tiltEnabled ? -dy * 0.2 : 0,
        orbitGesture: this.active.gesture
      })
    } else {
      this.queue({ xPixels: dx, yPixels: dy, panAnchor: {x: previous.x, y: previous.y, gesture:this.active.gesture} })
    }
  }

  updatePinch(pointers) {
    const active = this.active, start = active.startPointers
    const previous = active.moved ? active.lastPointers : start
    const previousDistance = distance(previous)
    const currentDistance = distance(pointers)
    const previousCenter = centroid(previous)
    const currentCenter = centroid(pointers)
    const initial = centroid(start), initialDistance = distance(start)
    const span = Math.abs(currentDistance - initialDistance)
    const twist = wrapDegrees(angleDegrees(pointers) - angleDegrees(start))
    const arc = Math.abs(twist) * Math.PI / 360 * Math.max(currentDistance, initialDistance)
    const dx = currentCenter.x - initial.x, dy = currentCenter.y - initial.y
    const dead = this.options.deadZonePixels
    if (!active.moved) {
      if (Math.max(Math.hypot(dx,dy), span, arc) < dead) return
      const a = pointers[0].y - start[0].y, b = pointers[1].y - start[1].y
      // Pointer Events deliver the contacts separately. Defer the first
      // unpaired vertical sample even on a low-rate touch panel.
      const vertical = this.options.tiltEnabled && Math.abs(dx) * 2 < Math.abs(dy) &&
        Math.abs(start[1].x - start[0].x) > initialDistance * .6
      if (vertical && !active.waitForPair && (Math.hypot(pointers[0].x - start[0].x, a) < dead ||
          Math.hypot(pointers[1].x - start[1].x, b) < dead)) {
        active.waitForPair = true
        return
      }
      active.tilting = vertical && a * b > 0 && span <= Math.max(4, Math.abs(dy) * .4) &&
        Math.abs(a - b) <= Math.max(4, Math.abs(dy) * .5)
      if (active.tilting && this.options.onOrbitBegin) this.options.onOrbitBegin(active.gesture)
    }
    this.markActiveMoved()
    if (active.tilting) {
      this.queue({tiltDegrees: -(currentCenter.y - previousCenter.y) * .2, orbitGesture: active.gesture})
      return
    }
    const zoomScale = previousDistance > 0 && currentDistance > 0
      ? previousDistance / currentDistance
      : 1
    let headingDegrees = 0
    if (this.options.rotateEnabled && currentDistance > dead && previousDistance > dead &&
        (active.rotating || Math.abs(twist) >= 3 && arc >= dead)) {
      headingDegrees = active.rotating ? wrapDegrees(angleDegrees(pointers) - angleDegrees(previous)) : twist
      active.rotating = true
    }
    this.queue({
      xPixels: currentCenter.x - previousCenter.x,
      yPixels: currentCenter.y - previousCenter.y,
      panAnchor: {...previousCenter, gesture:this.active.gesture},
      zoomScale,
      anchor: currentCenter,
      headingDegrees,
      tiltDegrees: 0
    })
  }

  end(packet) {
    this.requireActiveRuntime()
    const pointers = normalizePointers(packet && packet.pointers)
    finite(packet && packet.timeMs, 'Interaction time')
    if (!this.active) {
      return
    }
    if (pointers.length && samePointerIds(pointers, this.active.lastPointers)) {
      return
    }
    if (pointers.length) {
      // Rebase immediately so the next one-finger delta is neither lost
      // nor measured from the old pinch center.
      this.begin({pointers, timeMs: packet.timeMs})
      return
    }
    this.flush()
    const completed = this.active
    this.finishActive(true)
    if (!completed.moved) {
      if (!completed.canTap) { this.settle(); return }
      const point = completed.lastPointers[0]
      this.emit('tap', { x: point.x, y: point.y })
      if (typeof this.options.onTap === 'function') {
        this.options.onTap({ x: point.x, y: point.y })
      }
      this.settle()
      return
    }
    if (completed.semantic === 'move' && this.options.inertiaEnabled) {
      // A stationary hold explicitly stops the drag. A release may arrive
      // long after the last move packet; do not replay that stale velocity.
      const quiet = Math.max(0, packet.timeMs - completed.lastTime)
      const weight = Math.max(0, 1 - quiet / 120)
      this.startInertia(completed.velocityX * weight, completed.velocityY * weight,
        {...completed.lastPointers[0], gesture:completed.gesture})
    } else {
      this.settle()
    }
  }

  cancel() {
    if (this.destroyed) {
      return
    }
    this.pending = null
    this.cancelScheduledFrame()
    this.cancelMotion()
    this.finishWheel(false)
    this.finishActive(false)
    this.settle()
  }

  wheel(packet) {
    this.requireActiveRuntime()
    const delta = finite(packet.deltaPixels, 'Wheel delta')
    const timeMs = finite(packet.timeMs, 'Interaction time')
    const anchor = {x: finite(packet.anchor.x, 'Anchor X'), y: finite(packet.anchor.y, 'Anchor Y')}
    if (!delta) return
    this.cancelMotion()
    if (this.camera.cancelAnimation) this.camera.cancelAnimation()
    const previous = this.wheelActivity
    if (previous) this.clearTimer(previous.timer)
    const activity = this.wheelActivity = {timer: null, repeated: previous !== null}
    if (!previous) this.emit('interactionstart', {semantic: 'zoom'})
    if (this.destroyed || this.wheelActivity !== activity) return
    if (activity.repeated && !this.active && this.options.onWheelInput) this.options.onWheelInput()
    this.queue({zoomScale: Math.exp(clamp(delta * 0.001, -20, 20)), anchor, wheelStart: !previous}, timeMs, packet.receivedAtMs)
    activity.timer = this.setTimer(() => {
      if (this.wheelActivity !== activity) return
      // Apply a final pending input before settlement, even if rendering was
      // delayed. Reentrant input owns a new activity and must retain its timer.
      this.flush()
      if (this.wheelActivity === activity) this.finishWheel(true)
    }, WHEEL_SETTLE_MS)
  }

  finishWheel(settle) {
    if (!this.wheelActivity) return
    this.clearTimer(this.wheelActivity.timer)
    this.wheelActivity = null
    this.emit('interactionend', {semantic: 'zoom', allowInertia: false})
    if (settle) this.settle()
  }

  settle() {
    if (!this.active && !this.inertia && !this.wheelActivity) this.emit('camerasettle', {})
  }

  queue(change, timeMs, receivedAtMs) {
    if (timeMs === undefined && this.active) {
      timeMs = this.active.inputTimeMs
      receivedAtMs = this.active.receivedAtMs
    }
    if (!this.pending) {
      this.pending = {
        xPixels: 0,
        yPixels: 0,
        zoomScale: 1,
        anchor: null,
        headingDegrees: 0,
        tiltDegrees: 0
      }
    }
    this.pending.xPixels += change.xPixels || 0
    this.pending.yPixels += change.yPixels || 0
    if (!this.pending.panAnchor) this.pending.panAnchor = change.panAnchor
    this.pending.zoomScale *= change.zoomScale || 1
    if (change.wheelStart) this.pending.wheelStart = true
    this.pending.anchor = change.anchor || this.pending.anchor
    this.pending.headingDegrees += change.headingDegrees || 0
    this.pending.tiltDegrees += change.tiltDegrees || 0
    if (change.orbitGesture !== undefined) this.pending.orbitGesture = change.orbitGesture
    if (Number.isFinite(timeMs) && !Number.isFinite(this.pending.inputTimeMs)) {
      this.pending.inputTimeMs = timeMs
      this.pending.receivedAtMs = receivedAtMs
    }
    if (this.frameHandle === null) {
      this.frameHandle = this.requestFrame(() => {
        this.frameHandle = null
        this.flush()
      }, timeMs)
    }
  }

  flush() {
    if (!this.pending) {
      return false
    }
    this.cancelScheduledFrame()
    const change = this.pending
    this.pending = null
    // Merge input without dropping displacement. Camera bounds constrain the
    // resulting view; a display callback's frequency must not change intent.
    if (typeof this.camera.applyInteraction === 'function') {
      this.camera.applyInteraction(change, Boolean(!this.active && this.wheelActivity && this.wheelActivity.repeated))
    } else {
      if (change.xPixels || change.yPixels) {
        this.camera.panBy(change)
      }
      if (change.zoomScale !== 1) {
        this.camera.zoomBy(change.zoomScale, { anchor: change.anchor })
      }
      if (change.headingDegrees || change.tiltDegrees) {
        this.camera.orbitBy(change)
      }
    }
    if (this.options.onInputApplied && Number.isFinite(change.inputTimeMs)) {
      this.options.onInputApplied(change.inputTimeMs, change.receivedAtMs)
    }
    this.emit('camerachange', {})
    this.settle()
    return true
  }

  startInertia(velocityX, velocityY, anchor) {
    const speed = Math.hypot(velocityX, velocityY)
    if (speed < this.options.inertiaMinimumPixelsPerMs ||
      this.options.inertiaMaximumDurationMs === 0) {
      this.settle()
      return
    }
    const startedAt = this.now()
    let previousAge = 0
    const decay = this.options.inertiaDecayPerFrame
    if (decay === 0) { this.settle(); return }
    const rate = -Math.log(decay) / (1000 / 60)
    const duration = Math.min(this.options.inertiaMaximumDurationMs,
      this.options.inertiaMinimumPixelsPerMs > 0
        ? Math.log(speed / this.options.inertiaMinimumPixelsPerMs) / rate : Infinity)
    const inertia = this.inertia = { velocityX, velocityY, frame: null }
    const step = (timestamp) => {
      if (this.inertia !== inertia) {
        return
      }
      const now = Number.isFinite(timestamp) ? timestamp : this.now()
      const age = clamp(now - startedAt, previousAge, duration)
      const integrated = (Math.exp(-rate * previousAge) - Math.exp(-rate * age)) / rate
      previousAge = age
      const dx = velocityX * integrated, dy = velocityY * integrated
      this.queue({xPixels: dx, yPixels: dy, panAnchor: anchor}, null)
      // Apply the final integral before declaring settlement. No tail is lost
      // when a delayed frame crosses the inertia deadline.
      this.flush()
      // Camera/event listeners may cancel or replace the active inertia.
      if (this.inertia !== inertia) return
      if (age >= duration) {
        this.inertia = null
        this.settle()
        return
      }
      this.inertia.frame = this.requestFrame(step)
    }
    this.inertia.frame = this.requestFrame(step)
  }

  cancelMotion() {
    if (this.inertia) {
      this.cancelFrame(this.inertia.frame)
      this.inertia = null
      this.emit('animationcancel', {})
    }
  }

  cancelScheduledFrame() {
    if (this.frameHandle !== null) {
      this.cancelFrame(this.frameHandle)
      this.frameHandle = null
    }
  }

  markActiveMoved() {
    if (!this.active || this.active.moved) {
      return
    }
    this.active.moved = true
    this.emit('interactionstart', { semantic: this.active.semantic })
  }

  finishActive(allowInertia) {
    if (!this.active) {
      return
    }
    const completed = this.active
    this.active = null
    if (completed.moved) {
      this.emit('interactionend', {
        semantic: completed.semantic,
        allowInertia
      })
    }
  }

  emit(type, detail) {
    if (typeof this.options.onEvent === 'function') {
      this.options.onEvent(type, detail || {})
    }
  }

  requireActiveRuntime() {
    if (this.destroyed) {
      throw new Error('Interaction controller is destroyed')
    }
  }

  destroy() {
    if (this.destroyed) {
      return
    }
    this.cancel()
    this.destroyed = true
  }
}

module.exports = {
  DEFAULT_OPTIONS,
  TerraInteractionController,
  normalizePointers
}
