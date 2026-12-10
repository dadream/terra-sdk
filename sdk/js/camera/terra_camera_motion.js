const {clamp, finiteNumber, invariant} = require('../core/viewer_common')

const DEGREES_TO_RADIANS = Math.PI / 180
const RADIANS_TO_DEGREES = 180 / Math.PI
const ARC_PREPARATION_MS = 180
const ARC_REVISIT_PREPARATION_MS = 240
const ARC_IMAGERY_PREPARATION_MS = 600

function wrapDegrees(value) {
  let result = value % 360
  if (result > 180) result -= 360
  if (result <= -180) result += 360
  return result
}

function smoothstep(value) {
  const t = clamp(value, 0, 1)
  return t * t * (3 - 2 * t)
}

function globeCoordinate(value, name) {
  invariant(Array.isArray(value) && value.length >= 2,
    `${name} must contain longitude and latitude`)
  const longitude = finiteNumber(value[0], `${name} longitude`)
  const latitude = finiteNumber(value[1], `${name} latitude`)
  const height = value.length > 2
    ? finiteNumber(value[2], `${name} height`) : 0
  invariant(longitude >= -180 && longitude <= 180 &&
    latitude >= -90 && latitude <= 90, `${name} is outside globe bounds`)
  return [longitude, latitude, height]
}

function cameraRange(value, radius, name) {
  const range = finiteNumber(value, name)
  invariant(range >= 0.1 && range <= radius * 19,
    `${name} is outside globe limits`)
  return range
}

function cameraTilt(value, name) {
  const tilt = finiteNumber(value, name)
  invariant(tilt >= 0 && tilt <= 89.5,
    `${name} is outside [0, 89.5]`)
  return tilt
}

function unitFromCoordinate(value) {
  const longitude = value[0] * DEGREES_TO_RADIANS
  const latitude = value[1] * DEGREES_TO_RADIANS
  const cosineLatitude = Math.cos(latitude)
  return [
    Math.sin(longitude) * cosineLatitude,
    Math.sin(latitude),
    Math.cos(longitude) * cosineLatitude
  ]
}

function coordinateFromUnit(value, height) {
  const length = Math.hypot(value[0], value[1], value[2]) || 1
  return [
    Math.atan2(value[0], value[2]) * RADIANS_TO_DEGREES,
    Math.asin(clamp(value[1] / length, -1, 1)) *
      RADIANS_TO_DEGREES,
    height
  ]
}

function angularDistance(left, right) {
  const a = unitFromCoordinate(left)
  const b = unitFromCoordinate(right)
  return Math.acos(clamp(
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1))
}

function normalized(value) {
  const length = Math.hypot(value[0], value[1], value[2]) || 1
  return value.map((component) => component / length)
}

function interpolateCoordinate(left, right, value) {
  const t = clamp(value, 0, 1)
  const a = unitFromCoordinate(left)
  const b = unitFromCoordinate(right)
  const angle = angularDistance(left, right)
  let unit
  if (t === 0) return left.slice()
  if (t === 1) return right.slice()
  if (angle < 0.000001) {
    unit = a.map((component, index) =>
      component + (b[index] - component) * t)
  } else if (Math.abs(Math.sin(angle)) < 0.000001) {
    const reference = Math.abs(a[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]
    const perpendicular = normalized([
      a[1] * reference[2] - a[2] * reference[1],
      a[2] * reference[0] - a[0] * reference[2],
      a[0] * reference[1] - a[1] * reference[0]
    ])
    unit = a.map((component, index) =>
      component * Math.cos(Math.PI * t) +
      perpendicular[index] * Math.sin(Math.PI * t))
  } else {
    const denominator = Math.sin(angle)
    const first = Math.sin((1 - t) * angle) / denominator
    const second = Math.sin(t * angle) / denominator
    unit = a.map((component, index) =>
      component * first + b[index] * second)
  }
  return coordinateFromUnit(unit, left[2] + (right[2] - left[2]) * t)
}

function bearingDegrees(left, right) {
  const startLongitude = left[0] * DEGREES_TO_RADIANS
  const endLongitude = right[0] * DEGREES_TO_RADIANS
  const startLatitude = left[1] * DEGREES_TO_RADIANS
  const endLatitude = right[1] * DEGREES_TO_RADIANS
  const deltaLongitude = endLongitude - startLongitude
  const y = Math.sin(deltaLongitude) * Math.cos(endLatitude)
  const x = Math.cos(startLatitude) * Math.sin(endLatitude) -
    Math.sin(startLatitude) * Math.cos(endLatitude) *
      Math.cos(deltaLongitude)
  return wrapDegrees(Math.atan2(y, x) * RADIANS_TO_DEGREES)
}

function routeMetrics(values, radius) {
  const coordinates = values.map((value, index) =>
    globeCoordinate(value, `Route coordinate ${index}`))
  invariant(coordinates.length >= 2,
    'Camera route must contain at least two coordinates')
  const cumulative = [0]
  for (let index = 1; index < coordinates.length; ++index) {
    cumulative.push(cumulative[index - 1] +
      angularDistance(coordinates[index - 1], coordinates[index]) * radius)
  }
  invariant(cumulative[cumulative.length - 1] > 0,
    'Camera route must have positive length')
  return {
    coordinates,
    cumulative,
    totalDistanceMeters: cumulative[cumulative.length - 1]
  }
}

function coordinateAtDistance(route, distance) {
  const value = clamp(distance, 0, route.totalDistanceMeters)
  let index = 1
  while (index < route.cumulative.length && route.cumulative[index] < value) {
    index += 1
  }
  if (index >= route.coordinates.length) {
    return route.coordinates[route.coordinates.length - 1].slice()
  }
  const startDistance = route.cumulative[index - 1]
  const segmentLength = route.cumulative[index] - startDistance
  const t = segmentLength > 0 ? (value - startDistance) / segmentLength : 1
  return interpolateCoordinate(route.coordinates[index - 1],
    route.coordinates[index], t)
}

class TerraCameraMotionController {
  constructor(camera, options) {
    const value = options || {}
    invariant(camera && typeof camera.getView === 'function' &&
      typeof camera.setView === 'function',
    'Camera motion controller requires getView and setView')
    this.camera = camera
    this.radius = finiteNumber(value.radius, 'Globe radius')
    invariant(this.radius > 0, 'Globe radius must be positive')
    this.verticalFovRadians = value.verticalFovRadians === undefined
      ? 45 * DEGREES_TO_RADIANS
      : finiteNumber(value.verticalFovRadians, 'Vertical field of view')
    invariant(this.verticalFovRadians > 0 &&
      this.verticalFovRadians < Math.PI,
    'Vertical field of view must be in (0, PI)')
    invariant(typeof value.requestFrame === 'function' &&
      typeof value.cancelFrame === 'function' && typeof value.now === 'function',
    'Camera motion requires an injected frame clock')
    this.requestFrame = value.requestFrame
    this.cancelFrame = value.cancelFrame
    this.now = value.now
    this.waitForFlightSurface = value.waitForFlightSurface
    this.onState = typeof value.onState === 'function' ? value.onState : null
    this.motion = null
    this.frameId = null
    this.destroyed = false
    this.lastState = {
      schema: 'terra.camera-motion-state.v2',
      mode: 'idle',
      progress: 0,
      paused: false,
      reason: 'initialized'
    }
  }

  state() {
    return Object.assign({}, this.lastState)
  }

  publish(mode, progress, paused, reason, detail) {
    this.lastState = Object.assign({}, detail || {}, {
      schema: 'terra.camera-motion-state.v2',
      mode,
      progress: clamp(progress || 0, 0, 1),
      paused: Boolean(paused),
      reason: reason || ''
    })
    if (this.onState) this.onState(this.state(), this.motion && this.motion.landing)
  }

  schedule() {
    if (!this.motion || this.frameId !== null || this.motion.paused || this.motion.startedAt === null) return
    this.frameId = this.requestFrame(() => {
      this.frameId = null
      this.tick()
    })
  }

  tick() {
    if (!this.motion || this.motion.paused || this.motion.startedAt === null) return
    const motion = this.motion
    const current = this.now()
    const elapsed = Math.max(0, current - motion.startedAt)
    const delta = Math.max(0, current - motion.previousAt)
    motion.previousAt = current
    const result = motion.step(elapsed, delta) || {}
    // Applications can stop, replace or pause motion in camera/state callbacks.
    if (this.motion !== motion || motion.paused) return
    this.publish(motion.mode, result.progress || 0, false, '',
      Object.assign({}, motion.detail, result.detail || {}))
    if (this.motion !== motion || motion.paused) return
    if (result.complete) {
      const mode = this.motion.mode
      this.motion = null
      this.publish('idle', 1, false, `${mode}_complete`,
        Object.assign({}, this.lastState, { mode: 'idle', progress: 1,
          paused: false, reason: `${mode}_complete`, phase: '' }))
      return
    }
    this.schedule()
  }

  start(mode, step, detail, landing) {
    invariant(!this.destroyed,
      'Camera motion controller is destroyed')
    this.stop('replaced')
    if (this.destroyed || this.motion) return
    const requestedAt = this.now()
    const motion = this.motion = {
      mode,
      step,
      startedAt: null,
      previousAt: null,
      paused: false,
      pausedAt: null,
      detail: detail || {},
      landing
    }
    if (mode === 'flying' && this.waitForFlightSurface) {
      const previousState = this.lastState
      try {
        motion.cancelSurfaceWait = this.waitForFlightSurface(rootPresentedAtMs => {
          if (this.motion !== motion) return
          motion.cancelSurfaceWait = null
          if (rootPresentedAtMs === null) { this.stop('surface_failed'); return }
          motion.detail = {...motion.detail, rootPresentedAtMs, requestToRootMs: rootPresentedAtMs - requestedAt}
          if (!motion.paused) this.beginDeferredMotion(motion, rootPresentedAtMs, 'started')
        })
        if (motion.cancelSurfaceWait) {
          this.publish(mode, 0, false, 'waiting_for_surface', {...motion.detail, waitingForSurface:true})
          return
        }
      } catch (error) {
        // A rejected request must release its own wait without stopping
        // a replacement accepted by a reentrant application callback.
        if (this.motion === motion) {
          this.motion = null
          if (motion.cancelSurfaceWait) motion.cancelSurfaceWait()
          if (this.frameId !== null) this.cancelFrame(this.frameId)
          this.frameId = null
          this.lastState = previousState
        }
        throw error
      }
    }
    this.beginMotion(motion, requestedAt, 'started')
  }

  beginDeferredMotion(motion, startedAt, reason) {
    try { this.beginMotion(motion, startedAt, reason) }
    catch (error) {
      if (this.motion === motion) {
        try { this.stop('start_failed') }
        catch { /* Preserve the original start error if the stop listener also throws. */ }
      }
      throw error
    }
  }

  beginMotion(motion, startedAt, reason) {
    motion.startedAt = motion.previousAt = startedAt
    this.publish(motion.mode, 0, false, reason, motion.detail)
    this.schedule()
  }

  flyTo(value, options) {
    const coordinate = globeCoordinate(value, 'Fly-to target')
    const settings = options || {}
    const start = this.camera.getView()
    const startCoordinate = [
      start.target.longitudeDegrees,
      start.target.latitudeDegrees,
      start.target.heightMeters || 0
    ]
    const targetRange = cameraRange(settings.rangeMeters === undefined ? 12000 :
      settings.rangeMeters, this.radius, 'Fly-to range')
    const targetTilt = settings.tiltDegrees === undefined
      ? 45 : cameraTilt(settings.tiltDegrees, 'Fly-to tilt')
    const targetHeading = settings.headingDegrees === undefined
      ? 0 : finiteNumber(settings.headingDegrees, 'Fly-to heading')
    const surfaceDistance = angularDistance(startCoordinate, coordinate) *
      this.radius
    const startHeight = start.rangeMeters
    const targetHeight = targetRange
    const requestedPath = settings.path || 'auto'
    invariant(['auto', 'direct', 'arc', 'staged'].indexOf(
      requestedPath) >= 0, 'Fly-to path is unsupported')
    const nearDistance = settings.nearDistanceMeters === undefined
      ? 50000 : Math.max(0, finiteNumber(
        settings.nearDistanceMeters, 'Fly-to near distance'))
    const farDistance = settings.farDistanceMeters === undefined
      ? 300000 : Math.max(nearDistance, finiteNumber(
        settings.farDistanceMeters, 'Fly-to far distance'))
    const path = requestedPath === 'auto'
      ? (surfaceDistance >= farDistance ? 'staged'
        : (surfaceDistance <= nearDistance ? 'direct' : 'arc'))
      : requestedPath
    const defaultDuration = path === 'staged'
      ? clamp(4500 + surfaceDistance / 250000 * 1000, 4500, 9000)
      : (path === 'arc'
        ? clamp(2000 + surfaceDistance / 150000 * 1000, 2000, 5000)
        : clamp(800 + surfaceDistance / 50000 * 1000, 800, 2500))
    const duration = settings.durationMs === undefined
      ? defaultDuration
      : clamp(finiteNumber(settings.durationMs,
        'Fly-to duration'), 0, 60000)
    const angle = surfaceDistance / this.radius
    const fitHeight = this.radius * Math.sin(Math.min(Math.PI, angle) / 2) /
      Math.tan(this.verticalFovRadians / 2) * 1.25
    const apexHeight = Math.max(startHeight, targetHeight,
      path === 'staged'
        ? Math.min(this.radius * 4, Math.max(120000, fitHeight))
        : Math.min(500000, Math.max(3000, surfaceDistance * 0.45)))
    const headingDelta = wrapDegrees(targetHeading - start.headingDegrees)
    const detail = {
      path,
      phase: path === 'staged' ? 'ascend' : path,
      surfaceDistanceMeters: surfaceDistance,
      cruiseRangeMeters: apexHeight
    }

    if (duration === 0) {
      this.stop('replaced')
      this.camera.setView(Object.assign({}, start, {
        target: {
          longitudeDegrees: coordinate[0],
          latitudeDegrees: coordinate[1],
          heightMeters: coordinate[2]
        },
        rangeMeters: targetRange,
        headingDegrees: targetHeading,
        tiltDegrees: targetTilt
      }))
      this.publish('idle', 1, false, 'flying_complete',
        Object.assign({}, detail, { phase: 'complete' }))
      return
    }

    const prepareArc = path === 'arc' && duration >= 1000
    const landing = (typeof TERRA_DESKTOP_WEB === 'undefined' || TERRA_DESKTOP_WEB) &&
      (prepareArc || path === 'direct' && duration >= 4000 && startHeight === targetRange && Math.abs(start.tiltDegrees - targetTilt) < 1e-10 &&
      coordinate.every((value, index) => Math.abs(value - startCoordinate[index]) < 1e-10) &&
      Math.abs(headingDelta) > 45) ? {
        progress: prepareArc ? 1 - ARC_PREPARATION_MS / duration : Math.max(.25, 1 - 6000 / duration),
        revisitProgress: prepareArc ? 1 - ARC_REVISIT_PREPARATION_MS / duration : undefined,
        imageryProgress: prepareArc ? 1 - ARC_IMAGERY_PREPARATION_MS / duration : undefined,
        prepareArc,
        view: {...start, target: {longitudeDegrees: coordinate[0], latitudeDegrees: coordinate[1], heightMeters: coordinate[2]},
          headingDegrees: targetHeading, rangeMeters: targetRange, tiltDegrees: targetTilt}
      } : null
    this.start('flying', (elapsed) => {
      const linear = clamp(elapsed / duration, 0, 1)
      let target
      let height
      let heading
      let tilt
      let phase = path
      if (path === 'staged') {
        if (linear < 0.25) {
          const phaseProgress = smoothstep(linear / 0.25)
          target = startCoordinate
          height = startHeight + (apexHeight - startHeight) * phaseProgress
          heading = start.headingDegrees
          tilt = start.tiltDegrees * (1 - phaseProgress)
          phase = 'ascend'
        } else if (linear < 0.75) {
          const phaseProgress = smoothstep((linear - 0.25) / 0.5)
          target = interpolateCoordinate(startCoordinate, coordinate,
            phaseProgress)
          height = apexHeight
          heading = start.headingDegrees + headingDelta * phaseProgress
          tilt = 0
          phase = 'cruise'
        } else {
          const phaseProgress = smoothstep((linear - 0.75) / 0.25)
          target = coordinate
          height = apexHeight + (targetHeight - apexHeight) * phaseProgress
          heading = start.headingDegrees + headingDelta
          tilt = targetTilt * phaseProgress
          phase = 'descend'
        }
      } else {
        const t = smoothstep(linear)
        target = interpolateCoordinate(startCoordinate, coordinate, t)
        height = path === 'arc'
          ? (t < 0.5
            ? startHeight + (apexHeight - startHeight) * smoothstep(t * 2)
            : apexHeight + (targetHeight - apexHeight) *
              smoothstep((t - 0.5) * 2))
          : startHeight + (targetHeight - startHeight) * t
        heading = start.headingDegrees + headingDelta * t
        tilt = start.tiltDegrees + (targetTilt - start.tiltDegrees) * t
      }
      this.camera.setView(Object.assign({}, start, {
        target: {
          longitudeDegrees: target[0],
          latitudeDegrees: target[1],
          heightMeters: target[2]
        },
        rangeMeters: height,
        headingDegrees: heading,
        tiltDegrees: tilt
      }))
      return {
        progress: linear,
        complete: linear >= 1,
        detail: { phase }
      }
    }, detail, landing)
  }

  startOrbit(value, options) {
    const coordinate = globeCoordinate(value, 'Orbit center')
    const settings = options || {}
    const directionName = settings.direction || 'clockwise'
    invariant(directionName === 'clockwise' ||
      directionName === 'counterclockwise', 'Orbit direction is unsupported')
    const direction = directionName === 'counterclockwise' ? -1 : 1
    const speed = settings.speedDegreesPerSecond === undefined
      ? 12 : finiteNumber(settings.speedDegreesPerSecond,
        'Orbit speed')
    invariant(speed > 0, 'Orbit speed must be positive')
    const start = this.camera.getView()
    const targetRange = cameraRange(settings.rangeMeters === undefined ? 12000 :
      settings.rangeMeters, this.radius, 'Orbit range')
    const targetTilt = settings.tiltDegrees === undefined
      ? 45 : cameraTilt(settings.tiltDegrees, 'Orbit tilt')
    let heading = start.headingDegrees
    this.start('orbiting', (elapsed, delta) => {
      heading = wrapDegrees(heading + direction * speed * delta / 1000)
      this.camera.setView(Object.assign({}, start, {
        target: {
          longitudeDegrees: coordinate[0],
          latitudeDegrees: coordinate[1],
          heightMeters: coordinate[2]
        },
        rangeMeters: targetRange,
        headingDegrees: heading,
        tiltDegrees: targetTilt
      }))
      return { progress: (elapsed * speed / 360000) % 1, complete: false }
    })
  }

  playRoute(values, options) {
    const settings = options || {}
    const route = routeMetrics(values, this.radius)
    const duration = settings.durationMs === undefined
      ? clamp(route.totalDistanceMeters / 500 * 1000, 8000, 15000)
      : clamp(finiteNumber(settings.durationMs,
        'Route duration'), 1, 3600000)
    const lookAhead = settings.lookAheadMeters === undefined
      ? 50 : Math.max(1, finiteNumber(settings.lookAheadMeters,
        'Route look-ahead distance'))
    const targetRange = cameraRange(settings.rangeMeters === undefined ? 10000 :
      settings.rangeMeters, this.radius, 'Route range')
    const targetTilt = settings.tiltDegrees === undefined
      ? 55 : cameraTilt(settings.tiltDegrees, 'Route tilt')
    const start = this.camera.getView()
    let heading = start.headingDegrees
    this.start('route-playing', (elapsed, delta) => {
      const progress = clamp(elapsed / duration, 0, 1)
      const distance = route.totalDistanceMeters * progress
      const target = coordinateAtDistance(route, distance)
      const ahead = coordinateAtDistance(route,
        Math.min(route.totalDistanceMeters, distance + lookAhead))
      const desiredHeading = bearingDegrees(target, ahead)
      const smoothing = 1 - Math.exp(-Math.max(delta, 1) / 250)
      heading = wrapDegrees(heading +
        wrapDegrees(desiredHeading - heading) * smoothing)
      this.camera.setView(Object.assign({}, start, {
        target: {
          longitudeDegrees: target[0],
          latitudeDegrees: target[1],
          heightMeters: target[2]
        },
        rangeMeters: targetRange,
        headingDegrees: heading,
        tiltDegrees: targetTilt
      }))
      return { progress, complete: progress >= 1 }
    })
  }

  pause() {
    if (!this.motion || this.motion.paused) return false
    this.motion.paused = true
    this.motion.pausedAt = this.now()
    if (this.frameId !== null) this.cancelFrame(this.frameId)
    this.frameId = null
    this.publish(this.motion.mode, this.lastState.progress, true, 'paused',
      this.lastState)
    return true
  }

  resume() {
    if (!this.motion || !this.motion.paused) return false
    const current = this.now()
    if (this.motion.startedAt !== null) {
      const pauseDuration = current - this.motion.pausedAt
      this.motion.startedAt += pauseDuration
      this.motion.previousAt = current
    }
    this.motion.paused = false
    this.motion.pausedAt = null
    if (this.motion.startedAt === null && !this.motion.cancelSurfaceWait) {
      this.beginDeferredMotion(this.motion, current, 'resumed')
      return true
    }
    this.publish(this.motion.mode, this.lastState.progress, false, 'resumed',
      this.lastState)
    this.schedule()
    return true
  }

  stop(reason) {
    if (!this.motion) {
      if (reason === 'interaction' && this.lastState.reason === 'flying_complete') {
        this.publish('idle', 0, false, reason)
      }
      return false
    }
    if (this.frameId !== null) this.cancelFrame(this.frameId)
    this.frameId = null
    const progress = this.lastState.progress, {cancelSurfaceWait} = this.motion
    this.motion = null
    if (cancelSurfaceWait) cancelSurfaceWait()
    this.publish('idle', progress, false, reason || 'stopped')
    return true
  }

  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    this.stop('destroyed')
  }
}

module.exports = {
  TerraCameraMotionController,
  angularDistance,
  bearingDegrees,
  coordinateAtDistance,
  interpolateCoordinate,
  routeMetrics,
  wrapDegrees
}
