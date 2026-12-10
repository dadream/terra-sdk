'use strict'

const {invariant, clamp, finiteNumber} = require('../core/viewer_common')
const eyeView = require('./eye_view')
const DEGREES_TO_RADIANS = Math.PI / 180, RADIANS_TO_DEGREES = 180 / Math.PI
const MIN_TILT_RADIANS = -89.5 * DEGREES_TO_RADIANS, MAX_TILT_RADIANS = 0
const ANIMATION_LOD_INTERVAL_MS = 200

function defaultCamera(radius, width, height, fovRadians) {
  const aspect = width / height
  const halfFov = Math.atan(Math.tan(fovRadians / 2) * Math.min(aspect, 1))
  return {
    distance: 1.05 * radius / Math.sin(halfFov) - radius,
    targetHeightMeters: 0,
    tiltRadians: 0,
    yawRadians: 0
  }
}

function targetHeight(value, radius) {
  const height = finiteNumber(value === undefined ? 0 : value, 'Target height')
  invariant(height > -radius && height <= radius * 20, 'Target height is outside globe limits')
  return height
}

function geographicCamera(radius, width, height, fovRadians, target) {
  const camera = defaultCamera(radius, width, height, fovRadians)
  camera.longitudeDegrees = 0
  camera.latitudeDegrees = 0
  if (!target) {
    return camera
  }
  const longitude = finiteNumber(target.longitudeDegrees,
    'Initial target longitude')
  const latitude = finiteNumber(target.latitudeDegrees,
    'Initial target latitude')
  invariant(longitude >= -180 && longitude <= 180,
    'Initial target longitude is outside [-180, 180]')
  invariant(latitude >= -90 && latitude <= 90,
    'Initial target latitude is outside [-90, 90]')
  camera.longitudeDegrees = longitude
  camera.latitudeDegrees = latitude
  camera.targetHeightMeters = targetHeight(target.heightMeters, radius)
  return camera
}

function wrapDegrees(value) {
  return ((value + 180) % 360 + 360) % 360 - 180
}

function wrapRadians(value) {
  const fullTurn = Math.PI * 2
  return ((value + Math.PI) % fullTurn + fullTurn) % fullTurn - Math.PI
}

function planarCamera(manifest, width, height, fovRadians, tiltRadians,
  initialTarget) {
  const terrainWidth = manifest.maximumU - manifest.minimumU
  const terrainHeight = manifest.maximumV - manifest.minimumV
  const aspect = width / height
  const tangent = Math.tan(fovRadians / 2)
  const verticalDistance = 0.5 * terrainHeight / tangent
  const horizontalDistance = 0.5 * terrainWidth / (tangent * aspect)
  const target = initialTarget || {}
  const x = target.x === undefined
    ? 0.5 * (manifest.minimumU + manifest.maximumU)
    : finiteNumber(target.x, 'Initial planar target X')
  const y = target.y === undefined
    ? 0.5 * (manifest.minimumV + manifest.maximumV)
    : finiteNumber(target.y, 'Initial planar target Y')
  invariant(x >= manifest.minimumU && x <= manifest.maximumU &&
    y >= manifest.minimumV && y <= manifest.maximumV,
  'Initial planar target is outside dataset bounds')
  return {
    distance: 1.2 * Math.max(verticalDistance, horizontalDistance),
    targetHeightMeters: finiteNumber(target.heightMeters === undefined ? 0 : target.heightMeters, 'Initial target height'),
    tiltRadians,
    yawRadians: 0,
    x,
    y
  }
}

function normalizeAtmosphereOptions(value) {
  const input = value || {}
  const result = {
    enabled: input.enabled !== false,
    sunEnabled: input.sunEnabled !== false,
    fogEnabled: input.fogEnabled === true,
    fogDensityMultiplier: input.fogDensityMultiplier === undefined
      ? 1 : finiteNumber(input.fogDensityMultiplier, 'Fog density'),
    sunAzimuthDegrees: input.sunAzimuthDegrees === undefined
      ? 135 : finiteNumber(input.sunAzimuthDegrees, 'Sun azimuth'),
    sunZenithDegrees: input.sunZenithDegrees === undefined
      ? 35 : finiteNumber(input.sunZenithDegrees, 'Sun zenith'),
    turbidity: input.turbidity === undefined
      ? 2 : finiteNumber(input.turbidity, 'Atmosphere turbidity'),
    exposure: input.exposure === undefined
      ? 1 : finiteNumber(input.exposure, 'Atmosphere exposure')
  }
  invariant(result.sunZenithDegrees >= 0 &&
    result.sunZenithDegrees <= 120 && result.turbidity >= 1 &&
    result.turbidity <= 20 && result.exposure > 0 && result.exposure <= 8 &&
    result.fogDensityMultiplier >= 0 && result.fogDensityMultiplier <= 10,
  'Atmosphere options are outside supported ranges')
  return result
}

class ViewCamera {
  createInitialCamera() {
    return geographicCamera(this.manifest.radius,
      this.budget.physicalWidth, this.budget.physicalHeight, this.fovRadians,
      this.options.initialTarget)
  }

  viewMode() {
    return this.manifest.transform === 'planar' ? 'planar' : 'globe'
  }

  rangeLimits() {
    return {
      minimum: 0.1,
      maximum: this.manifest.radius * 19
    }
  }

  normalizeView(view) {
    invariant(view && typeof view === 'object', 'ViewState is required')
    if (view.schema === eyeView.SCHEMA) return eyeView.normalize(view, this.manifest.radius)
    invariant(!view.schema || view.schema === 'terra.view-state.v2',
      'ViewState schema is unsupported')
    const mode = this.viewMode()
    invariant(!view.mode || view.mode === mode,
      `ViewState mode must be ${mode}`)
    const target = view.target || {}
    const longitudeDegrees = finiteNumber(
      target.longitudeDegrees, 'View target longitude')
    const latitudeDegrees = finiteNumber(
      target.latitudeDegrees, 'View target latitude')
    invariant(longitudeDegrees >= -180 && longitudeDegrees <= 180 &&
      latitudeDegrees >= -90 && latitudeDegrees <= 90,
    'View target is outside globe bounds')
    const limits = this.rangeLimits()
    const rangeMeters = finiteNumber(view.rangeMeters, 'View range')
    invariant(rangeMeters >= limits.minimum &&
      rangeMeters <= limits.maximum, 'View range is outside runtime limits')
    const headingDegrees = finiteNumber(
      view.headingDegrees, 'View heading')
    const tiltDegrees = finiteNumber(view.tiltDegrees, 'View tilt')
    invariant(tiltDegrees >= 0 && tiltDegrees <= 89.5,
      'View tilt is outside [0, 89.5]')
    return {
      schema: 'terra.view-state.v2',
      mode,
      target: {
        longitudeDegrees,
        latitudeDegrees,
        heightMeters: targetHeight(target.heightMeters, this.manifest.radius)
      },
      rangeMeters,
      headingDegrees: wrapDegrees(headingDegrees),
      tiltDegrees
    }
  }

  getView() {
    if (this.camera.model === 'eye') return eyeView.fromCamera(this.camera)
    return {
      schema: 'terra.view-state.v2',
      mode: this.viewMode(),
      target: {
        longitudeDegrees: this.camera.longitudeDegrees,
        latitudeDegrees: this.camera.latitudeDegrees,
        heightMeters: this.camera.targetHeightMeters
      },
      rangeMeters: this.camera.distance,
      headingDegrees: wrapDegrees(this.camera.yawRadians * RADIANS_TO_DEGREES),
      tiltDegrees: this.camera.tiltRadians === 0 ? 0 :
        -this.camera.tiltRadians * RADIANS_TO_DEGREES
    }
  }

  editCamera(kind) { return this.camera }
  replaceCamera(camera) { this.camera = camera }

  assignView(view) {
    const camera = this.editCamera('absolute')
    if (view.schema === eyeView.SCHEMA) { Object.assign(camera, eyeView.toCamera(view)); return }
    camera.model = 'orbit'
    camera.longitudeDegrees = view.target.longitudeDegrees
    camera.latitudeDegrees = view.target.latitudeDegrees
    camera.distance = view.rangeMeters
    camera.targetHeightMeters = view.target.heightMeters
    camera.yawRadians = view.headingDegrees * DEGREES_TO_RADIANS
    camera.tiltRadians = -view.tiltDegrees * DEGREES_TO_RADIANS
  }

  interpolateView(start, target, t, headingDelta) {
    if (start.schema === eyeView.SCHEMA) return eyeView.interpolate(start, target, t, headingDelta)
    return {
      schema: 'terra.view-state.v2',
      mode: start.mode,
      target: {
        longitudeDegrees: start.target.longitudeDegrees +
          wrapDegrees(target.target.longitudeDegrees -
            start.target.longitudeDegrees) * t,
        latitudeDegrees: start.target.latitudeDegrees +
          (target.target.latitudeDegrees - start.target.latitudeDegrees) * t,
        heightMeters: start.target.heightMeters +
          (target.target.heightMeters - start.target.heightMeters) * t
      },
      rangeMeters: start.rangeMeters +
        (target.rangeMeters - start.rangeMeters) * t,
      headingDegrees: start.headingDegrees + headingDelta * t,
      tiltDegrees: start.tiltDegrees +
        (target.tiltDegrees - start.tiltDegrees) * t
    }
  }

  setView(view, options, flightStep = false) {
    const normalized = this.normalizeView(view)
    const animation = options || {}
    invariant(!animation.animate || normalized.schema === this.getView().schema,
      'Animated view changes require the same camera model')
    this.walkController.cancel()
    if (animation.animate) {
      this.animateView(normalized, animation.durationMs)
      return normalized
    }
    this.cancelAnimation()
    this.assignView(normalized)
    const desktop = this.profile && this.profile.name === 'desktop'
    if (this.previewCamera()) {
      if (this.cameraPreviewChanged === false) return this.getView()
      if (desktop) this.frameClock.submitCameraPreview()
      // The visible camera advances on each eligible frame. Coalesce full
      // selection during a flight or successive public camera previews.
      const continuous = desktop && this.tasks && this.tasks.isPreviewActive && this.tasks.isPreviewActive()
      if (desktop && (flightStep || continuous)) this.scheduleInteractionRefresh(false, !flightStep)
      else this.scheduleRefresh()
    } else this.refresh()
    return this.getView()
  }

  animateView(target, durationMs) {
    this.cancelAnimation()
    const start = this.getView()
    const duration = clamp(durationMs === undefined ? 250 :
      finiteNumber(durationMs, 'Animation duration'), 0, 3000)
    if (duration === 0) {
      this.assignView(target)
      this.refresh()
      return
    }
    const startedAt = this.frameClock.now()
    const headingDelta = wrapDegrees(
      target.headingDegrees - start.headingDegrees)
    const step = () => {
      if (!this.cameraAnimation) {
        return
      }
      const now = this.frameClock.now()
      const elapsed = now - startedAt
      const linear = clamp(elapsed / duration, 0, 1)
      const t = 1 - Math.pow(1 - linear, 3)
      const view = this.interpolateView(start, target, t, headingDelta)
      this.assignView(view)
      const lodRefreshDue = linear >= 1 ||
        now - this.cameraAnimation.lastLodRefreshAt >=
          ANIMATION_LOD_INTERVAL_MS
      if (lodRefreshDue) this.cameraAnimation.lastLodRefreshAt = now
      const previewed = this.previewCamera()
      if (!previewed || lodRefreshDue && this.cameraPreviewChanged !== false) this.scheduleRefresh()
      if (linear >= 1) {
        this.cameraAnimation = null
        this.cameraEvent('camerasettle', { view: this.getView() })
      } else {
        this.cameraAnimation.frame = this.frameClock.request('animation', step)
      }
    }
    this.cameraAnimation = {
      lastLodRefreshAt: startedAt,
      frame: this.frameClock.request('animation', step)
    }
  }

  cancelAnimation() {
    if (!this.cameraAnimation) {
      return false
    }
    this.frameClock.cancel(this.cameraAnimation.frame)
    this.cameraAnimation = null
    this.cameraEvent('animationcancel', { view: this.getView() })
    return true
  }

  cameraEvent(type, detail) {
    if (typeof this.options.onCameraEvent === 'function') {
      this.options.onCameraEvent(type, detail || {})
    }
  }

  applyZoomScale(value, name, anchor) {
    invariant(this.camera.model !== 'eye', 'Zoom requires an orbit view')
    const scale = finiteNumber(value, name || 'Zoom scale')
    invariant(scale > 0, `${name || 'Zoom scale'} must be positive`)
    const limits = this.rangeLimits(), previous = this.camera.distance
    this.camera.distance = clamp(previous * scale, limits.minimum, limits.maximum)
    const effectiveScale = this.camera.distance / previous
    if (anchor) {
      const dpr = Math.max(1, this.budget.devicePixelRatio || 1)
      const anchorScale = 1 - 1 / effectiveScale
      const dx = (finiteNumber(anchor.x, 'Zoom anchor X') - this.budget.physicalWidth / dpr / 2) * anchorScale
      const dy = (finiteNumber(anchor.y, 'Zoom anchor Y') - this.budget.physicalHeight / dpr / 2) * anchorScale
      if (dx || dy) this.applyPanPixels(dx, dy)
    }
    return effectiveScale
  }

  applyInteraction(change, continuousWheel = false) {
    const value = change || {}
    this.cancelAnimation()
    if (this.camera.model === 'eye') {
      const camera = this.editCamera('orbit')
      const scale = this.fovRadians / this.budget.physicalHeight * (this.budget.devicePixelRatio || 1)
      camera.yawRadians = wrapRadians(camera.yawRadians +
        finiteNumber(value.headingDegrees || 0, 'Look heading') * DEGREES_TO_RADIANS -
        finiteNumber(value.xPixels || 0, 'Look X') * scale)
      camera.tiltRadians = clamp(camera.tiltRadians -
        finiteNumber(value.tiltDegrees || 0, 'Look pitch') * DEGREES_TO_RADIANS -
        finiteNumber(value.yPixels || 0, 'Look Y') * scale, -179.5 * DEGREES_TO_RADIANS, -0.5 * DEGREES_TO_RADIANS)
      if (this.previewCamera()) this.scheduleInteractionRefresh()
      else this.refresh()
      return
    }
    const panX = finiteNumber(value.xPixels || 0,
      'Interaction pan X')
    const panY = finiteNumber(value.yPixels || 0,
      'Interaction pan Y')
    const headingDegrees = finiteNumber(
      value.headingDegrees || 0, 'Heading delta')
    const tiltDegrees = finiteNumber(
      value.tiltDegrees || 0, 'Tilt delta')
    const zoomChanged = value.zoomScale !== undefined && value.zoomScale !== 1
    const changed = panX || panY || zoomChanged || headingDegrees || tiltDegrees
    if (!changed) return
    const camera = this.editCamera(zoomChanged ? 'zoom' : headingDegrees || tiltDegrees ? 'orbit' : 'pan',
      value.orbitGesture, tiltDegrees)
    if (panX || panY) {
      this.applyPanPixels(panX, panY, value.panAnchor)
    }
    if (zoomChanged) this.applyZoomScale(value.zoomScale, 'Interaction zoom scale', value.anchor, !!value.wheelStart)
    camera.yawRadians = wrapRadians(camera.yawRadians +
      headingDegrees * DEGREES_TO_RADIANS)
    camera.tiltRadians = clamp(camera.tiltRadians -
      tiltDegrees * DEGREES_TO_RADIANS, MIN_TILT_RADIANS, MAX_TILT_RADIANS)
    if (this.interactionActive && this.previewCamera()) {
      this.scheduleInteractionRefresh(continuousWheel && zoomChanged && !panX && !panY && !headingDegrees && !tiltDegrees)
      return
    }
    this.refresh()
  }

  panBy(change) {
    if (this.camera.model === 'eye') { this.applyInteraction(change); return }
    const value = change || {}
    this.cancelAnimation()
    this.editCamera('pan')
    this.applyPanPixels(finiteNumber(value.xPixels, 'Pan X'),
      finiteNumber(value.yPixels, 'Pan Y'), value.panAnchor)
    this.scheduleCameraRefresh()
  }

  zoomBy(scale, options) {
    invariant(this.camera.model !== 'eye', 'Zoom requires an orbit view')
    this.cancelAnimation()
    this.applyZoomScale(scale, 'Zoom scale', options && options.anchor)
    this.scheduleCameraRefresh()
  }

  orbitBy(change) {
    if (this.camera.model === 'eye') { this.applyInteraction(change); return }
    const value = change || {}
    this.cancelAnimation()
    const camera = this.editCamera('orbit', null, value.tiltDegrees || 0)
    camera.yawRadians = wrapRadians(camera.yawRadians +
      finiteNumber(value.headingDegrees || 0, 'Heading delta') *
        DEGREES_TO_RADIANS)
    camera.tiltRadians = clamp(camera.tiltRadians -
      finiteNumber(value.tiltDegrees || 0, 'Tilt delta') *
        DEGREES_TO_RADIANS, MIN_TILT_RADIANS, MAX_TILT_RADIANS)
    this.scheduleCameraRefresh()
  }

  setTilt(tiltDegrees) {
    invariant(this.camera.model !== 'eye', 'Use eye view pitch or orbitBy to look in eye mode')
    const value = finiteNumber(tiltDegrees, 'Tilt')
    invariant(value >= 0 && value <= 89.5,
      'Tilt is outside [0, 89.5]')
    this.cancelAnimation()
    this.editCamera('orbit', null).tiltRadians = -value * DEGREES_TO_RADIANS
    this.scheduleCameraRefresh()
  }

  reset() {
    this.walkController.cancel()
    this.cancelAnimation()
    this.replaceCamera(geographicCamera(this.manifest.radius,
      this.budget.physicalWidth, this.budget.physicalHeight, this.fovRadians,
      this.options.initialTarget))
    this.refresh()
  }

  topDown() {
    this.editCamera('orbit', null).tiltRadians = 0
    this.scheduleCameraRefresh()
  }

  northUp() {
    this.editCamera('orbit', null).yawRadians = 0
    this.scheduleCameraRefresh()
  }
}

class PlanarViewCamera extends ViewCamera {
  createInitialCamera() {
    return planarCamera(this.manifest, this.budget.physicalWidth,
      this.budget.physicalHeight, this.fovRadians, this.defaultTiltRadians,
      this.options.initialTarget)
  }

  rangeLimits() {
    const width = this.manifest.maximumU - this.manifest.minimumU
    const height = this.manifest.maximumV - this.manifest.minimumV
    const diagonal = Math.sqrt(width * width + height * height)
    return { minimum: 0.1, maximum: diagonal * 20 }
  }

  normalizeView(view) {
    invariant(view && typeof view === 'object', 'ViewState is required')
    invariant(!view.schema || view.schema === 'terra.view-state.v2',
      'ViewState schema is unsupported')
    invariant(!view.mode || view.mode === 'planar',
      'ViewState mode must be planar')
    const target = view.target || {}
    const x = finiteNumber(target.x, 'View target X')
    const y = finiteNumber(target.y, 'View target Y')
    invariant(x >= this.manifest.minimumU &&
      x <= this.manifest.maximumU && y >= this.manifest.minimumV &&
      y <= this.manifest.maximumV,
    'View target is outside planar bounds')
    const limits = this.rangeLimits()
    const rangeMeters = finiteNumber(view.rangeMeters, 'View range')
    invariant(rangeMeters >= limits.minimum &&
      rangeMeters <= limits.maximum, 'View range is outside runtime limits')
    const tiltDegrees = finiteNumber(view.tiltDegrees, 'View tilt')
    invariant(tiltDegrees >= 0 && tiltDegrees <= 89.5,
      'View tilt is outside [0, 89.5]')
    return {
      schema: 'terra.view-state.v2',
      mode: 'planar',
      target: {
        x,
        y,
        heightMeters: target.heightMeters === undefined ? 0 :
          finiteNumber(target.heightMeters, 'View target height')
      },
      rangeMeters,
      headingDegrees: wrapDegrees(finiteNumber(
        view.headingDegrees, 'View heading')),
      tiltDegrees
    }
  }

  getView() {
    return {
      schema: 'terra.view-state.v2',
      mode: 'planar',
      target: { x: this.camera.x, y: this.camera.y, heightMeters: this.camera.targetHeightMeters },
      rangeMeters: this.camera.distance,
      headingDegrees: wrapDegrees(this.camera.yawRadians * RADIANS_TO_DEGREES),
      tiltDegrees: this.camera.tiltRadians === 0 ? 0 :
        -this.camera.tiltRadians * RADIANS_TO_DEGREES
    }
  }

  assignView(view) {
    this.camera.x = view.target.x
    this.camera.y = view.target.y
    this.camera.distance = view.rangeMeters
    this.camera.targetHeightMeters = view.target.heightMeters
    this.camera.yawRadians = view.headingDegrees * DEGREES_TO_RADIANS
    this.camera.tiltRadians = -view.tiltDegrees * DEGREES_TO_RADIANS
  }

  interpolateView(start, target, t, headingDelta) {
    return {
      schema: 'terra.view-state.v2',
      mode: 'planar',
      target: {
        x: start.target.x + (target.target.x - start.target.x) * t,
        y: start.target.y + (target.target.y - start.target.y) * t,
        heightMeters: start.target.heightMeters +
          (target.target.heightMeters - start.target.heightMeters) * t
      },
      rangeMeters: start.rangeMeters +
        (target.rangeMeters - start.rangeMeters) * t,
      headingDegrees: start.headingDegrees + headingDelta * t,
      tiltDegrees: start.tiltDegrees +
        (target.tiltDegrees - start.tiltDegrees) * t
    }
  }

  applyPanPixels(deltaX, deltaY, anchor) {
    if (this.panGround(deltaX, deltaY, anchor)) return
    const dpr = Math.max(1, this.budget.devicePixelRatio || 1)
    const cssHeight = Math.max(1, this.budget.physicalHeight / dpr)
    const unitsPerPixel = 2 * this.camera.distance *
      Math.tan(this.fovRadians / 2) / cssHeight
    const yaw = this.camera.yawRadians
    const localX = -deltaX * unitsPerPixel
    const localY = deltaY * unitsPerPixel
    const worldX = localX * Math.cos(yaw) + localY * Math.sin(yaw)
    const worldY = -localX * Math.sin(yaw) + localY * Math.cos(yaw)
    this.camera.x = clamp(this.camera.x + worldX,
      this.manifest.minimumU, this.manifest.maximumU)
    this.camera.y = clamp(this.camera.y + worldY,
      this.manifest.minimumV, this.manifest.maximumV)
  }

  reset() {
    this.cancelAnimation()
    this.camera = this.createInitialCamera()
    this.refresh()
  }
}

module.exports = {ViewCamera, PlanarViewCamera, normalizeAtmosphereOptions, wrapDegrees}
