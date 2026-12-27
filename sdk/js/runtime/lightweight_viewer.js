'use strict'

const {ViewCamera, PlanarViewCamera, normalizeAtmosphereOptions, wrapDegrees} = require('../camera/view_camera')
const {TerrainWalk} = require('../camera/terrain_walk')
const {cameraRay, rotateBetween, sphereHit} = require('../camera/camera_rays')
const {groundIntersection} = require('../terrain/ground_envelope')
const {ResidentEyeGround} = require('../terrain/resident_eye_ground')
const {lightweightProfile} = require('./lightweight_profile')
const {cameraSnapshot} = require('../camera/terra_camera_snapshot')
const {demandOptions} = require('../terrain/ground_points')
const {raiseEye, limitOrbitTilt, samePose, evaluatedCamera} = require('../camera/camera_clearance')
const {FrameCoordinator} = require('./frame_coordinator')
const {TerrainScene} = require('../terrain/terrain_scene')
const {loadTerrainBootstrap} = require('../terrain/terrain_bootstrap')
const {referenceManifest, referenceTransport, noTerrain, noTerrainQuery} = require('../terrain/reference_sphere')
const {pickDisplayedGround} = require('../terrain/pick_ground')
const {manifestForImagerySource, globeImageryKinds, planarImageryKinds} = require('../imagery/manifest_source')
const {createXyzImagerySource} = require('../imagery/terra_imagery_adapter')
const {registerImageryCredits, displayedImageryCredits} = require('../imagery/imagery_credits')
const {clamp, invariant, finiteNumber, validateManifest, validatePlanarManifest, deriveFrameBudget, noImagery,
  joinServiceUrl, replaceTemplate, isAllowedImageryUrl, redactSensitiveText, sanitizeDiagnosticDetail} = require('../core/viewer_common')

const radians = Math.PI / 180
const desktopFlight = typeof TERRA_DESKTOP_WEB === 'undefined' || TERRA_DESKTOP_WEB
const DRAG_STREAM_MS = 100
const DRAG_ANGLE_RAD = 5 * radians
const DRAG_RANGE_RATIO = 1.1
const resolvedImage = (scene, spec) => spec && Number.isFinite(spec.imageryError) &&
  spec.imageryError <= scene.targetPixelError * 1.001 &&
  (!desktopFlight || !spec.imageryCoherence || spec.imageryCoherence.coherent === true)
function modelManifest(raw, options) {
  const globe = options.mode === 'globe', custom = options.imagery
  invariant(globe || custom !== false, 'imagery: false requires globe mode')
  invariant(options.mercatorParentOptimization === undefined || typeof options.mercatorParentOptimization === 'boolean',
    'mercatorParentOptimization must be a boolean')
  const data = custom ? manifestForImagerySource(raw, options.imagery, globe ? globeImageryKinds : planarImageryKinds) : raw
  const manifest = (globe ? validateManifest : validatePlanarManifest)(data, custom ? options.imagery.id : options.textureId, custom === false)
  if (custom === false) manifest.previousTextures = raw.textures
  manifest.contentRevision = raw.content_revision
  manifest.heightSafety = raw.height_safety
  // DETAIL at level N refines the height surface to N+1. Only an explicit
  // reconstruction ceiling can stop both rendering and independent queries.
  const a = raw.availability
  const available = [a?.max_reconstructable_level, a?.data_max_level, a?.max_data_level]
    .find(n => Number.isInteger(n) && n >= 0 && n < 40)
  manifest.declaredMaximumDataLevel = Math.min(manifest.maximumDataLevel,
    available ?? 39, options.terrainDataMaxLevel ?? 39)
  if (globe && options.terrain !== false && options.terrainBootstrap !== false && raw.bootstrap)
    manifest.bootstrap = raw.bootstrap
  return manifest
}

class LightweightViewerRuntime extends ViewCamera {
  constructor(options, platform, manifest, profile) {
    super()
    Object.assign(this, {options, platform, manifest, profile, canvas: options.canvas, paused: false, destroyed: false,
      renderedSurfaceRevision: 0, pendingGround: new Map(), samples: new Map()})
    this.fovRadians = options.verticalFovRadians || Math.PI / 6
    this.defaultTiltRadians = manifest.radius ? 0 : -Math.PI / 4
    this.atmosphere = normalizeAtmosphereOptions(options.atmosphere)
    this.debugOptions = {mode: 'texture', wireframe: false}
    this.textureUrlResolver = options.imagery && options.imagery.resolveTile
    const grid = manifest.texture
    if (!this.textureUrlResolver && grid.kind === 'global-mercator') {
      this.textureUrlResolver = createXyzImagerySource({id: grid.id, url: grid.url_template,
        subdomains: grid.subdomains, tileSize: grid.tile_size, minimumLevel: grid.matrix_level_offset,
        maximumLevel: grid.matrix_level_offset + grid.maximum_level}).resolveTile
    }
    this.walkController = new TerrainWalk(this)
    this.groundDemands = {options: demandOptions(options.terrainNavigation)}
    this.heightQueries = {peek: () => null, query: (x, y, config) => this.queryTerrain(x, y, config)}
  }

  static async create(options, platform) {
    const profile = lightweightProfile(options.profile || platform.profile, options)
    invariant(options.terrain === undefined || options.terrain === false, 'Unknown terrain option')
    const raw = options.terrain === false ? referenceManifest(options) :
      options.manifest || await platform.manifest(joinServiceUrl(options.serviceOrigin,
      options.manifestPath || '/terra/v1/datasets/' + options.mode + '/manifest'))
    const manifest = modelManifest(raw, options)
    const Runtime = manifest.radius ? LightweightViewerRuntime : LightweightPlanarRuntime
    const runtime = new Runtime(options, platform, manifest, profile)
    try { await runtime.initialize(); return runtime }
    catch (error) {
      try { await runtime.destroy() } catch (cleanup) { error.cleanupError = cleanup }
      throw error
    }
  }

  async initialize() {
    const {platform, manifest, profile, options} = this
    this.tasks = platform.createTasks()
    const p = this.tasks.platform
    this.frameClock = new FrameCoordinator({now: () => this.tasks.nowMs(), displayTime:p.displayTime,
      cameraPreviewBudgetMs:p.frameWorkBudgetMs || this.tasks.maximumSliceMs,
      requestFrame: cb => this.tasks.scheduleFrame(cb), cancelFrame: id => this.tasks.cancelFrame(id),
      setTask: (cb, delay) => p.setTimer(cb, delay), clearTask: id => p.clearTimer(id),
      onFrameSubmitted: this.tasks.recordForegroundWork && (ms => this.tasks.recordForegroundWork(ms)),
      render: time => this.scene.render(time), onError: error => {
        this.presented = null
        this.scene.pause()
        this.setStatus({phase: 'failed', error})
      }})
    if (this.tasks.setPresentationDemand)
      this.tasks.setPresentationDemand(() => this.frameClock.hasPendingPresentation())
    this.hal = platform.createRenderer(this.tasks)
    this.updateViewport(options.viewport || {width: 1, height: 1})
    this.camera = this.createInitialCamera()
    if (options.initialView) this.assignView(this.normalizeView(options.initialView))
    if (desktopFlight && profile.name === 'desktop' && manifest.radius && this.hal.webgl2 && manifest.texture !== noImagery)
      this.hal.prewarmGlobePrograms?.()
    this.core = await platform.createCore({...profile.core, radius: manifest.radius, dimension: manifest.patchDimension,
      heightScale: manifest.heightScale, maximumDataLevel: manifest.declaredMaximumDataLevel,
      // Planar CBDAM has fixed level 0/1/2 cuts. Default to a cut that
      // can address the source's finest quadrant (level 2 needs depth 1).
      planarLevel: options.planarLevel ?? (manifest.texture.maximum_level > 1 ? 2 : 1), bounds: [manifest.minimumU, manifest.minimumV, manifest.maximumU, manifest.maximumV]}, this.tasks)
    this.decoder = manifest.texture === noImagery ? null : platform.createDecoder()
    this.scene = new TerrainScene({...profile.pipeline, shaded: true, manifest, tasks: this.tasks, core: this.core, renderHAL: this.hal,
      createRecordReader: profile.name === 'desktop' && platform.createRecordReader,
      referenceSphere: options.terrain === false,
      transport: options.terrain === false ? referenceTransport : platform.transport,
      imageTransport: platform.imageTransport || platform.transport, imageDecoder: this.decoder,
      targetPixelError: this.budget.terrainPixelError * this.budget.devicePixelRatio,
      mercatorRowTrigger:options.mercatorParentOptimization === true ? 4 : Infinity,
      imagery: manifest.texture, maximumTileBytes: options.maximumTileBytes ?? 512 * 1024,
      recordUrl: options.terrain === false ? row => row.kind === 1 ? manifest.rootEndpoint : manifest.detailEndpoint :
        row => joinServiceUrl(options.serviceOrigin, replaceTemplate(row.kind === 1 ? manifest.rootEndpoint :
        manifest.detailEndpoint, {z: row.level, i: row.id[0], j: row.id[1], k: row.id[2]})),
      tileUrl: tile => this.textureUrl(tile), requestPresentation: (resident, blend) => this.requestPresentation(resident, blend),
      onState: status => this.setStatus(status), onFrame: snapshot => this.present(snapshot),
      onImageryIdle: () => { this.syncRegionalWarming(); this.publishState() }})
    registerImageryCredits(this.scene.images, options.imagery || {attribution: manifest.texture.attribution})
    this.eyeGround = new ResidentEyeGround(this.scene,this.frameClock,
      ()=>this.frameClock.enqueueWork('camera-ground-surface',()=>this.scheduleCameraRefresh()))
    this.scene.environment = this.atmosphere; this.scene.debug = this.debugOptions
    this.scene.interactionActive = false
    if (this.scene.pipeline) this.scene.pipeline.interactionActive = false
    this.renderer = {setImagerySource: (descriptor, url) => this.scene.setImagerySource(descriptor, url),
      setOverlays: value => { this.scene.overlays = value; this.scene.scheduleFrame() }}
    if (manifest.bootstrap)
      this.scene.pipeline.terrainBootstrap = await loadTerrainBootstrap(this.scene, manifest.bootstrap, options.serviceOrigin)
    this.refresh()
  }

  // All ordinary gestures edit the latest accepted pose. A real represented
  // terrain limit saturates the input; there is no deferred proof/tilt debt.
  editCamera(kind, orbitGesture) {
    if (kind === 'absolute') this.panGrab = null
    if (!this.manifest.radius) return this.camera
    const freshOrbit = kind === 'orbit' && orbitGesture !== undefined &&
      (orbitGesture === null || orbitGesture !== this.orbitGesture)
    if (!this.requestedCamera || kind === 'absolute' || kind !== this.cameraIntentKind || freshOrbit) {
      this.requestedCamera = {...this.camera}
      this.zoomConstraint = null
    }
    if (kind === 'orbit' && orbitGesture !== undefined) this.orbitGesture = orbitGesture
    else if (kind !== 'orbit') this.orbitGesture = undefined
    this.cameraIntentKind = kind
    if (kind !== 'zoom') this.zoomConstraint = null
    return this.requestedCamera
  }
  replaceCamera(camera) {
    this.panGrab = null
    if (!this.manifest.radius) { this.camera = camera; return }
    this.requestedCamera = {...camera}
    this.cameraIntentKind = 'absolute'
    this.zoomConstraint = null
    this.orbitGesture = undefined
    if (!this.camera) this.camera = {...camera}
  }
  beginOrbitGesture(gesture) { this.editCamera('orbit',gesture) }

  switchImagerySource(descriptor, source) {
    if (source && this.decoder === null) {
      const decoder = this.platform.createDecoder()
      try { this.scene.pipeline.attachImageDecoder(decoder) } catch (error) { decoder.destroy(); throw error }
      this.decoder = decoder
    }
    const resolver = source && source.resolveTile
    this.scene.setImagerySource(descriptor, tile => {
      const url = resolver(tile)
      invariant(isAllowedImageryUrl(url), 'Invalid imagery URL')
      return url
    })
    registerImageryCredits(this.scene.images, source)
    this.manifest.previousTextures = source ? undefined : [this.manifest.texture]
    if (this.tasks.noteImagerySwitch) this.tasks.noteImagerySwitch()
    this.manifest.texture = descriptor; this.textureUrlResolver = resolver; this.refresh()
  }
  textureUrl(tile) {
    const url = this.textureUrlResolver ? this.textureUrlResolver(tile) :
      replaceTemplate(this.manifest.texture.url_template, {z: tile.matrix, x: tile.column, y: tile.row})
    invariant(isAllowedImageryUrl(url), 'Invalid imagery URL')
    return url
  }
  updateViewport(viewport) {
    const quality = Object.assign({terrainPixelError: this.options.terrainPixelError === undefined ? this.profile.sse : this.options.terrainPixelError}, this.options.quality,
      {verticalFovRadians: this.fovRadians})
    this.budget = deriveFrameBudget({...viewport, devicePixelRatio: Math.min(viewport.devicePixelRatio || 1, this.profile.dpr)},
      {maxTextureSize: this.hal.maximumTextureSize}, quality)
    // Reserve color/back buffer and depth at 12 bytes/pixel plus the small
    // persistent render buffers. The default framebuffer has MSAA disabled.
    const cap = (this.profile.framebufferBytes - 65536) / 12
    const scale = Math.min(1, Math.sqrt(cap / (this.budget.physicalWidth * this.budget.physicalHeight)))
    this.budget.physicalWidth = Math.max(1, Math.floor(this.budget.physicalWidth * scale))
    this.budget.physicalHeight = Math.max(1, Math.floor(this.budget.physicalHeight * scale))
    this.budget.devicePixelRatio = Math.min(this.budget.physicalHeight / this.budget.cssHeight, this.budget.physicalWidth / this.budget.cssWidth)
    this.budget.lodThreshold = clamp(this.budget.terrainPixelError * this.budget.devicePixelRatio / this.budget.physicalHeight *
      2 * Math.tan(this.fovRadians / 2), .00001, .05)
    this.budget.maximumResourceBytes = this.profile.pipeline.maximumCpuBytes + this.profile.pipeline.maximumGpuBytes + this.profile.framebufferBytes
    this.budget.framebufferReservedBytes = this.profile.framebufferBytes
    this.canvas.width = this.budget.physicalWidth
    this.canvas.height = this.budget.physicalHeight
  }
  resize(viewport) { invariant(!this.destroyed, 'Viewer is destroyed'); this.updateViewport(viewport); this.refresh() }
  cameraInput(c = this.camera) {
    return {width: this.budget.physicalWidth, height: this.budget.physicalHeight, verticalFov: this.fovRadians,
      model: c.model === 'eye' ? 1 : 0, longitude: this.manifest.radius ? c.longitudeDegrees : c.x,
      latitude: this.manifest.radius ? c.latitudeDegrees : c.y, range: c.distance,
      targetHeight: c.targetHeightMeters, tilt: c.tiltRadians, yaw: c.yawRadians}
  }
  previewCamera() {
    if (!this.scene || this.destroyed || this.paused) return false
    const projection = this.guardCamera(), input = this.cameraInput()
    const previous = this.scene.view
    this.cameraPreviewChanged = !previous || Object.keys(input).some(key => {
      return !Number.isFinite(previous[key]) || Math.abs(input[key] - previous[key]) >
        (key === 'range' || key === 'targetHeight' ? 1e-5 : 1e-10)
    })
    if (!this.cameraPreviewChanged) {
      // A blocked tilt/zoom is a real input but not a new rendering pose.
      // Do not cancel or supersede an already valid terrain/imagery cut.
      // Acknowledge active input on the accepted surface in this frame.
      if (this.interactionActive) this.scene.scheduleFrame()
      this.publishState()
      return true
    }
    this.frameClock.markCamera()
    this.lastFrame = this.scene.preview(input, projection)
    if (this.tasks.noteCameraPreview) this.tasks.noteCameraPreview()
    return true
  }
  refresh(continuous = false) {
    if (this.destroyed || this.paused || !this.scene) return
    this.previewSelectionAt = undefined
    // A new selection invalidates a pending view-restricted mesh. While
    // rotating, give a still usable mesh a bounded chance to be presented.
    // Camera submissions, incompatible projections and release never wait.
    const s = this.scene, active = desktopFlight && continuous && this.interactionActive && this.manifest.radius
    const p = active && s.pipeline?.surfaceStage?.spec, v = s.view, w = active && s.navigation.work
    const c = p ? p.viewRestricted && p.camera : w && !w.cancelled && s.selectionProjection?.camera
    if (c && !c.model && c.tilt === v.tilt && this.frameClock.now() - this.lastStreamSelectionAt < 250 && (!p || s.frame.reusesProjection(p, true))
        && Math.abs(c.range - v.range) < 1e-5 && Math.hypot(c.longitude - v.longitude, c.latitude - v.latitude) < 1e-10 && !this.poseDeltaSignificant(v, c))
      return this.frameClock.enqueueWork('selection', () => this.refresh(true), 1000 / 60)
    if (!s.flightActive) this.flightEnded = false
    this.frameClock.markCamera()
    this.scene.targetPixelError = (this.options.imageryPixelError || this.budget.terrainPixelError) * this.budget.devicePixelRatio
    const projection = this.guardCamera(), input = this.cameraInput()
    this.lastStreamCamera = input
    this.lastStreamSelectionAt = this.frameClock.now()
    const budget = continuous && (!this.manifest.radius || !this.scene.flightActive) ? {continuous:true} : undefined
    this.syncRegionalWarming(false)
    this.scene.setView(input, this.budget.lodThreshold, budget, projection)
    this.lastFrame = this.scene.snapshot
  }
  requestPresentation(resident, blend) {
    const fc = this.frameClock
    // Leave one interval for the whole transfer, including the time
    // before the draw receipt is armed. Upload checks and pixel readback
    // can both wait behind a swap. Camera and data changes bypass the wait.
    if (desktopFlight && blend && this.hal.validating && !this.scene.flightActive)
      return fc.enqueueWork('blend', () => { if (this.scene.pipeline.fading) fc.invalidate() }, 1000 / 60)
    fc.invalidate()
    if (resident) fc.submitCameraPreview(resident)
  }
  scheduleRefresh(continuous = false) {
    this.frameClock.enqueueWork('selection', () => this.refresh(continuous))
  }
  scheduleCameraRefresh() { if (this.previewCamera() && this.cameraPreviewChanged !== false) this.scheduleRefresh() }
  poseDeltaSignificant(a, b) {
    if (!a || !b) return true
    if (Math.abs((a.tilt || 0) - (b.tilt || 0)) >= DRAG_ANGLE_RAD || Math.abs((a.yaw || 0) - (b.yaw || 0)) >= DRAG_ANGLE_RAD ||
        a.range > 0 && b.range > 0 && Math.max(a.range / b.range, b.range / a.range) >= DRAG_RANGE_RATIO) return true
    return Math.hypot((a.longitude || 0) - (b.longitude || 0), (a.latitude || 0) - (b.latitude || 0)) *
      (this.manifest.radius ? radians * this.manifest.radius : 1) >= Math.max(1, (b.range || 0) * .1)
  }
  scheduleInteractionRefresh(_wheel = false, preview = false) {
    if (this.cameraPreviewChanged === false) return
    const now = this.frameClock.now(), fc = this.frameClock
    if (desktopFlight) {
      fc.cancelWork('zoom-preview')
      if (_wheel) fc.enqueueWork('zoom-preview', () => this.scene.previewZoom(), 65)
    }
    if (preview && !this.interactionActive && !this.scene.flightActive && typeof this.tasks.cameraPreviewDeadline === 'function') {
      const enqueue = (at, pAt = at + DRAG_STREAM_MS) => {
        this.previewSelectionAt = pAt
        fc.enqueueWork('selection', t => {
          const target = this.previewSelectionAt
          if (target === undefined) return
          if (t < target && this.tasks.cameraPreviewDeadline() > t) enqueue(t, target)
          else this.refresh(false)
        }, Math.max(0, Math.min(pAt, this.tasks.cameraPreviewDeadline() ?? at) - at))
      }
      enqueue(now, this.previewSelectionAt)
      return
    }
    this.previewSelectionAt = undefined
    const flight = this.scene.flightActive
    // Do not discard a globe cut that is still being prepared on every
    // flight sample. The visible pose keeps advancing independently.
    if (flight && (this.scene.pipeline.surfaceStage || this.scene.navigation.work)) return
    const cont = Boolean(this.interactionActive && !flight)
    const dt = this.lastStreamSelectionAt === undefined ? Infinity : now - this.lastStreamSelectionAt
    if (flight && (dt < 250 || !this.poseDeltaSignificant(this.cameraInput(), this.lastStreamCamera))) return
    const due = dt >= DRAG_STREAM_MS || cont && dt >= 80 && this.poseDeltaSignificant(this.cameraInput(), this.lastStreamCamera)
    fc.enqueueWork('selection', () => this.refresh(cont && !this.scene.flightActive), due ? 0 : Math.max(0, DRAG_STREAM_MS - dt))
  }
  isForegroundSettled() {
    if (this.destroyed || this.paused || this.interactionActive || !this.manifest.radius || !this.scene || this.scene.flightActive ||
        this.selection?.phase === 'failed' && this.selection.error) return false
    const sc = this.scene, nav = sc.navigation, pl = sc.pipeline, sp = pl.displayedCut?.spec
    if (!sp || sp.images !== sc.images || sp.viewVersion !== nav.version || sc.previewVersion !== nav.version ||
        nav.phase !== 'settled' || sc.imageryWork || pl.fading || pl.surfacePendingUploads || pl.surfaceLost ||
        sc.imageryFailure?.version === nav.version && sc.imageryFailure.images === sc.images ||
        this.cameraGround?.pending || nav.latest?.capacityPending) return false
    return Number.isFinite(sp.achievedError) && sp.achievedError <= Math.fround(this.budget.lodThreshold) * 1.001 &&
      resolvedImage(sc, sp)
  }
  syncRegionalWarming(override) {
    const ready = override === undefined ? this.isForegroundSettled() : Boolean(override)
    if (ready === this._warmingReady) return
    this._warmingReady = ready
    this.scene?.setRegionalWarmingReady?.(ready)
  }
  setInteractionActive(active, flying) {
    const wasInteraction = Boolean(this.interactionActive), wasFlight = Boolean(this.scene?.flightActive)
    this.interactionActive = active
    if (!active) this.panGrab = null
    const flight = Boolean(flying && this.profile.name === 'desktop')
    if (this.scene) {
      this.scene.interactionActive = Boolean(active)
      if (this.scene.pipeline) this.scene.pipeline.interactionActive = Boolean(active)
      if (flight && !wasFlight) this.eyeGround?.cancel()
      this.scene.flightActive = flight
    }
    if (wasFlight && !flight) this.flightEnded = true
    if (active) this.syncRegionalWarming(false)
    if (this.tasks.setInteractionActive) this.tasks.setInteractionActive(active, flight)
    if (active || this.paused || this.destroyed) return
    const needFlight = Boolean(this.flightEnded)
    this.flightEnded = false
    const scene = this.scene, phase = this.selection && this.selection.phase
    if (!needFlight && scene && scene.previewVersion === scene.navigation.version &&
        phase !== 'limited' && phase !== 'failed' && phase !== 'imagery-limited') {
      if (!scene.imageryWork && !resolvedImage(scene, scene.pipeline?.displayedCut?.spec))
        this.scheduleRefresh(wasInteraction && !wasFlight)
      this.syncRegionalWarming()
      this.publishState()
    } else this.scheduleRefresh(!needFlight && wasInteraction && !wasFlight)
  }
  setStatus(status) {
    this.selection = status
    if (this.initialFlightSurface && status.phase === 'failed' && !status.error?.retryable)
      this.finishInitialFlightWait(null)
    if (status.error && this.options.onDiagnostic) {
      const {code, message} = status.error
      this.options.onDiagnostic(status.phase, sanitizeDiagnosticDetail({code, message}))
    }
    this.syncRegionalWarming()
    this.publishState()
  }
  waitForInitialFlightSurface(ready) {
    if (!desktopFlight || this.profile.name !== 'desktop' || this.initialRootPresented || this.destroyed) return null
    const status = this.selection
    if (status?.phase === 'failed' && !status.error?.retryable)
      throw status.error || Error('The initial terrain surface failed')
    this.initialFlightSurface = ready
    return () => { if (this.initialFlightSurface === ready) this.initialFlightSurface = null }
  }
  finishInitialFlightWait(time) {
    const ready = this.initialFlightSurface
    this.initialFlightSurface = null
    if (!ready) return
    try { ready(time) }
    catch (error) {
      // A flight listener cannot invalidate the already submitted terrain.
      if (this.options.onDiagnostic) {
        try {
          this.options.onDiagnostic('camera-motion', {
            code: 'camera_motion_listener', message: redactSensitiveText(String(error?.message ?? error))
          })
          return
        } catch { /* Deliver the original error through the host if the diagnostic listener fails. */ }
      }
      if (this.platform.reportError) this.platform.reportError(error)
      else Promise.reject(error)
    }
  }
  present(snapshot) {
    this.lastFrame = snapshot
    const spec = this.scene.pipeline.displayedCut.spec
    // A camera proposal can update lastFrame before the next draw. Keep
    // only the identity and matrices of the last submitted terrain pass.
    const frame = this.scene.frame
    this.presented = {snapshot, budget: this.budget, epoch: this.scene.pipeline.surfaceEpoch,
      id: spec.id, projection: frame?.projection, logDepth: frame?.logDepth, cull: frame?.cull}
    if (this.displayId !== spec.id) {
      this.displayId = spec.id
      const groundChanged=this.displayGroundIndex!==spec.groundIndex||this.renderedSurfaceRevision!==spec.revision
      this.displayGroundIndex=spec.groundIndex
      if(this.renderedSurfaceRevision!==spec.revision){
        this.renderedSurfaceRevision = spec.revision; this.samples.clear()
      }
      // A genuinely changed terrain representation may tighten the
      // current local floor. Imagery-only commits cannot move the camera.
      if(groundChanged&&this.options.terrain!==false&&this.manifest.radius&&this.groundDemands.options.enabled&&!this.scene.flightActive&&
          this.cameraGround?.eyeHeightMeters<=this.groundDemands.options.activationHeightMeters)
        this.frameClock.enqueueWork('camera-ground-surface',()=>this.scheduleCameraRefresh())
    }
    if (desktopFlight && !this.initialRootPresented && this.scene.pipeline.rootCut && this.scene.submitted > 0) {
      this.initialRootPresented = true
      if (this.initialFlightSurface) this.finishInitialFlightWait(this.frameClock.now())
    }
    this.syncRegionalWarming()
    this.publishState()
  }
  publishState() {
    if (this.destroyed || !this.frameClock) return
    const {onState, onStateChange, needsStateChange} = this.options
    if (!onState && (!onStateChange || needsStateChange && !needsStateChange())) return
    this.frameClock.enqueueWork('viewer-state', () => {
      if (this.options.onStateChange) this.options.onStateChange()
      if (this.options.onState) this.options.onState(this.status())
    })
  }
  panGround(dx, dy, anchor) {
    if (!this.lastFrame) return false
    const actual = this.camera, desired = this.requestedCamera || actual
    const center = {x: this.budget.cssWidth / 2, y: this.budget.cssHeight / 2}
    // The grabbed point, not the viewport center, determines the translation.
    // In sky, use a center reference instead of an unbounded grazing ray.
    const gesture = anchor?.gesture
    const ref = gesture !== undefined && this.panGrab?.gesture === gesture ? this.panGrab :
      this.zoomReference(actual, anchor || center) || this.zoomReference(actual, center)
    if (!ref) return false
    const moved = {...actual}
    const target = {...ref, x: ref.x + dx, y: ref.y + dy, gesture}
    // Refining terrain must not move a grab to a different world point in
    // the middle of a drag (or its inertia). Start a new grab on new input.
    this.panGrab = gesture === undefined ? null : target
    this.reanchorZoom(moved, target)
    this.panProposal = moved
    if (this.manifest.radius) {
      // Shift the pivot by the accepted camera's movement without changing
      // the range or tilt axis of the gesture.
      desired.longitudeDegrees = wrapDegrees(desired.longitudeDegrees +
        wrapDegrees(moved.longitudeDegrees - actual.longitudeDegrees))
      desired.latitudeDegrees = clamp(desired.latitudeDegrees + moved.latitudeDegrees - actual.latitudeDegrees, -90, 90)
    } else {
      desired.x = moved.x
      desired.y = moved.y
    }
    return true
  }
  applyPanPixels(dx, dy, anchor) { this.panGround(dx, dy, anchor) }
  projectionFor(camera) {
    return cameraSnapshot(this.manifest, camera, {width: this.budget.physicalWidth,
      height: this.budget.physicalHeight, fovRadians: this.fovRadians})
  }

  // A zoom is anchored to a world point from the *old* accepted camera.
  // Reintersect the same screen ray after changing range (also after a
  // clearance correction), rather than translating with an obsolete scale.
  zoomReference(camera, anchor) {
    if (!anchor) return null
    const x = finiteNumber(anchor.x, 'Zoom anchor X'), y = finiteNumber(anchor.y, 'Zoom anchor Y')
    const {cssWidth: w, cssHeight: h} = this.budget
    const ray = cameraRay(this.projectionFor(camera), x, y, w, h, this.fovRadians)
    const radius = Math.fround(this.manifest.radius)
    if (!radius) {
      if (Math.abs(ray.direction[2]) < 1e-8) return null
      const t = (camera.targetHeightMeters - ray.origin[2]) / ray.direction[2]
      return t >= 0 ? {x, y, point: ray.origin.map((v, i) => v + t*ray.direction[i])} : null
    }
    if (this.options.terrain === false) {
      const point = sphereHit(ray, radius)
      return point && {x, y, point}
    }
    const hit = sphereHit(ray, radius + camera.targetHeightMeters)
    const fallback = hit || sphereHit(ray, radius)
    if (!fallback) return null
    const heightAt = p => {
      const length = Math.hypot(...p)
      const sample = this.scene.groundGrid.sample(Math.atan2(p[0], p[2]) / radians, Math.asin(p[1] / length) / radians)
      return sample ? sample.heightMeters : NaN
    }
    const distance = Math.hypot(...fallback.map((v, i) => v - ray.origin[i]))
    const closest = -ray.direction.reduce((sum, v, i) => sum+v*ray.origin[i], 0)
    const point = groundIntersection(ray, [Math.max(0, distance*.5), Math.min(distance*1.5, closest)],
      heightAt, radius, fallback)
    return point && {x, y, point}
  }
  reanchorZoom(camera, reference) {
    if (!reference) return
    const {cssWidth: w, cssHeight: h} = this.budget, {x, y, point} = reference
    const radius = this.manifest.radius
    for (let i = 0; i < (radius ? 3 : 1); ++i) {
      const ray = cameraRay(this.projectionFor(camera), x, y, w, h, this.fovRadians)
      if (!radius) {
        if (Math.abs(ray.direction[2]) < 1e-8) break
        const t = (point[2] - ray.origin[2]) / ray.direction[2]
        if (t < 0) break
        camera.x = clamp(camera.x + point[0] - ray.origin[0] - t*ray.direction[0], this.manifest.minimumU, this.manifest.maximumU)
        camera.y = clamp(camera.y + point[1] - ray.origin[1] - t*ray.direction[1], this.manifest.minimumV, this.manifest.maximumV)
      } else {
        const hit = sphereHit(ray, Math.hypot(...point))
        if (!hit) break
        const lon = camera.longitudeDegrees * radians, lat = camera.latitudeDegrees * radians
        const next = rotateBetween([Math.cos(lat)*Math.sin(lon), Math.sin(lat), Math.cos(lat)*Math.cos(lon)], hit, point)
        if (!next) break
        camera.longitudeDegrees = wrapDegrees(Math.atan2(next[0], next[2]) / radians)
        camera.latitudeDegrees = Math.asin(clamp(next[1], -1, 1)) / radians
        if (Math.hypot(...hit.map((v, j) => v - point[j])) < .01) break
      }
    }
  }
  applyZoomScale(value, name, anchor, newGesture = true) {
    invariant(this.camera.model !== 'eye', 'Zoom requires an orbit view')
    const scale = finiteNumber(value, name || 'Zoom scale')
    invariant(scale > 0, (name || 'Zoom scale') + ' must be positive')
    const camera = this.editCamera('zoom')
    // New outward gestures start at the accepted range. Packets remain
    // reciprocal until a represented ground limit saturates the range.
    if (newGesture && scale > 1 && camera.distance < this.camera.distance - 1e-5) {
      Object.assign(camera, this.panProposal || this.camera)
    }
    const reference = this.zoomReference(this.panProposal || this.camera, anchor), previous = camera.distance
    const limits = this.rangeLimits()
    camera.distance = clamp(previous * scale, limits.minimum, limits.maximum)
    this.reanchorZoom(camera, reference)
    this.zoomConstraint = {pose: {...camera}, reference}
    return camera.distance / previous
  }
  guardCamera(camera = this.camera) {
    this.panProposal = null
    const radius = Math.fround(this.manifest.radius), rules = this.groundDemands.options
    if (!radius) return this.projectionFor(camera)
    const active = camera === this.camera
    if (active && !this.requestedCamera) this.requestedCamera = {...camera}
    const desired = {...(active ? this.requestedCamera : camera)}
    if (!rules.enabled) {
      Object.assign(camera, desired)
      return this.projectionFor(camera)
    }
    const reference = active && samePose(desired, this.zoomConstraint?.pose) ? this.zoomConstraint.reference : null
    const retainRange = active && (this.cameraIntentKind === 'orbit' || this.cameraIntentKind === 'pan') && desired.model !== 'eye'
    const viewport = {width: this.budget.physicalWidth, height: this.budget.physicalHeight, fovRadians: this.fovRadians}
    const clearance = this.options.minimumTerrainClearanceMeters ?? 2
    invariant(Number.isFinite(clearance)&&clearance>=0,'Invalid terrain clearance')
    const requested = evaluatedCamera(this.manifest,desired,viewport)
    // Synthetic zero patches provide geometry, never observations of terrain.
    const useTerrain = this.options.terrain !== false
    const estimate = (state,pose) => useTerrain && state.eyeHeightMeters<=rules.activationHeightMeters ?
      this.eyeGround.estimate(state.eye,pose.distance) : {source:'reference-sphere',heightMeters:null}
    const requestedGround=estimate(requested,desired),accepted={...desired}
    let evaluated=requested, ground=requestedGround
    // Like Ratman, constrain the actual eye against the current representation.
    // When no estimate exists the reference sphere is only a provisional
    // floor. Neither this path nor its optional resident sampler asks for
    // independent terrain records or waits for terminal reconstruction.
    for(let i=0;i<3;++i){
      const floor=(ground.heightMeters??0)+clearance
      if(floor<=evaluated.eyeHeightMeters+.001)break
      if(!retainRange||!limitOrbitTilt(accepted,radius,floor))raiseEye(accepted,radius,floor)
      this.reanchorZoom(accepted,reference)
      evaluated=evaluatedCamera(this.manifest,accepted,viewport)
      ground=estimate(evaluated,accepted)
    }
    Object.assign(camera,accepted)
    if(active){
      const constrained=evaluated.eyeHeightMeters>requested.eyeHeightMeters+.001
      if(constrained){
        Object.assign(this.requestedCamera,accepted)
        this.zoomConstraint=null
      }
      this.cameraGround={eyeHeightMeters:evaluated.eyeHeightMeters,minimumClearanceMeters:clearance,
        terrainHeightMeters:ground.heightMeters,requestedTerrainHeightMeters:requestedGround.heightMeters,
        minimumEyeHeightMeters:(ground.heightMeters??0)+clearance,
        constraintSource:ground.source,requestedConstraintSource:requestedGround.source,
        pending:false,requestedEyeHeightMeters:requested.eyeHeightMeters,
        requestedRangeMeters:desired.distance,acceptedRangeMeters:accepted.distance,
        requestedTiltDegrees:-desired.tiltRadians/radians,acceptedTiltDegrees:-accepted.tiltRadians/radians,
        constraintKind:this.cameraIntentKind||'absolute',constrained}
      if(useTerrain&&!this.scene.flightActive)
        this.eyeGround.update(requested.eye,requested.eyeHeightMeters,requestedGround,rules.activationHeightMeters,clearance)
    }
    return evaluated.snapshot
  }
  getTerrainState() { return {pending:false,...this.cameraGround, sampling:!!this.eyeGround?.sampling,
    phase:this.scene.navigation.phase, revision:this.renderedSurfaceRevision} }
  retryTerrain() { this.scene.retry() }
  getAtmosphere() { return {...this.atmosphere} }
  setAtmosphere(options) {
    this.atmosphere = normalizeAtmosphereOptions({...this.atmosphere, ...options})
    this.scene.environment = this.atmosphere; this.scene.scheduleFrame()
    return this.getAtmosphere()
  }
  setDebugRendering(options = {}) {
    invariant(!options.mode || ['texture', 'height', 'terrain'].includes(options.mode), 'Unknown terrain render mode')
    this.debugOptions = {...this.debugOptions, ...options}; this.scene.debug = this.debugOptions; this.scene.scheduleFrame()
  }

  async sampleTerrain(x, y) {
    if (this.options.terrain === false) return noTerrain(x, y, this.renderedSurfaceRevision)
    const result = await this.scene.queryGround(x, y)
    return {status: result.heightMeters === null ? 'unavailable' : 'available', source: 'cbdam-cache',
      heightMeters: result.heightMeters, sampleSpacingMeters: result.sampleSpacingMeters || null,
      level: result.geometryLevel === undefined ? null : result.geometryLevel, dataLevel: result.dataLevel === undefined ? null : result.dataLevel,
      revision: result.revision || this.renderedSurfaceRevision}
  }
  sampleRenderedSurface(x, y) {
    const key = [x, y].join(','), cached = this.samples.get(key), revision = this.renderedSurfaceRevision
    if (this.options.terrain === false && revision) return {status: 'ready', heightMeters: 0, revision}
    const near = this.scene.groundGrid.sample(x, y)
    if (near && near.revision === revision) return {status: 'approximate', heightMeters: near.heightMeters, revision}
    if (cached) return {status: cached.status, heightMeters: cached.heightMeters, revision}
    if (revision && !this.pendingGround.has(key) && this.pendingGround.size < 16) {
      const pending = this.scene.queryGround(x, y).then(result => {
        if (this.destroyed || revision !== this.renderedSurfaceRevision || result.revision !== revision) return
        if (this.samples.size >= 128) this.samples.delete(this.samples.keys().next().value)
        this.samples.set(key, result)
        if (this.options.onSurfaceSample) this.frameClock.enqueueWork('ground-features', this.options.onSurfaceSample)
        this.publishState()
      }).catch(error => { if (!this.destroyed && error.name !== 'AbortError') this.setStatus({phase: 'ground-limited', error}) })
      this.pendingGround.set(key, pending)
      pending.finally(() => this.pendingGround.delete(key))
    }
    return {status: 'unavailable', heightMeters: null, revision}
  }
  queryTerrain(x, y, options) {
    return this.options.terrain === false ? noTerrainQuery(x, y, options, this.renderedSurfaceRevision) :
      this.scene.queryTerrain(x, y, options)
  }
  pickGround(point) { return pickDisplayedGround(this, point) }
  diagnosticsSnapshot() {
    const scene = this.scene, target = scene.settledImagery
    const pool = scene.imageryPool?.stats()
    const streams = scene.pipeline.sources?.get(scene.images)?.streams
    const plan = target?.version === scene.navigation.version && target.images === scene.images ? target.settled : null
    const resources = scene.pipeline.stats(), core = resources.core?.lastCoreStats, limits = this.profile.core
    return {frameCoordinator: this.frameClock.snapshot(true), tasks: this.tasks.stats(),
      navigation: {...scene.navigation.metrics, storage: core && {
        nodes: core.nodes, maximumNodes: limits.maximumNodes, recordBytes: core.recordBytes,
        maximumRecordBytes: limits.recordBytes, heightBytes: core.heightBytes, maximumHeightBytes: limits.heightBytes,
        pendingHeights: scene.navigation.latest?.pendingHeights ?? 0}},
      imagery: {resident: pool?.residentCount || 0, loading: pool?.inFlightCount || 0, evictions: pool?.evictions || 0,
        ...(streams ? {streams:{...streams}} : {}),
        cacheHits: plan?.residentAtPlan || 0, targetTiles: plan?.targetTiles.length || 0},
      resources, renderer: this.hal.stats()}
  }
  resetDiagnostics() {
    this.frameClock.resetMetrics()
    this.tasks.resetMetrics()
  }
  status() {
    const scene = this.scene, nav = scene.navigation, pool = scene.pipeline, spec = pool.displayedCut && pool.displayedCut.spec
    const current = Boolean(spec && spec.images === scene.images && spec.viewVersion === nav.version && scene.previewVersion === nav.version)
    const terrainSettled = nav.phase === 'settled'
    const geometryTargetComplete = terrainSettled && current
    const selectionCurrent = scene.previewVersion === nav.version && !nav.requested
    const limitedTerrain = selectionCurrent && nav.phase === 'limited'
    const stable = (terrainSettled || limitedTerrain) && !scene.imageryWork
    const limitedImagery = current && stable && Number.isFinite(spec.imageryError) && spec.imageryError > scene.targetPixelError
    const imageryCoherence = desktopFlight ? {...(current ? spec.imageryCoherence : null),
      coherent:current && !pool.fading && spec.imageryCoherence?.coherent===true} : undefined
    const phase = this.selection || {}, error = phase.phase === 'failed' && phase.error?.message
    const imageryFailure = nav.phase === 'failed' && nav.error?.code === 'image_http' ? nav.error :
      scene.imageryFailure?.version === nav.version && scene.imageryFailure.images === scene.images ?
        scene.imageryFailure.error : null
    const reason = selectionCurrent && nav.error?.message || imageryFailure?.message
    const terrain = pool.inputCounts?.(scene.source) || {active:pool.physicalInFlight,queued:pool.queue.length}
    const stage = pool.surfaceStage
    // Only warm admissions already in the pipeline can cover a queue
    // entry. The future requests on the regional list are not in it yet.
    const warm = scene.regionalWarmingActive || 0
    const active = (pool.physicalInFlight || 0) + (pool.terrainPhysicalInFlight || 0) - (terrain.active || 0) + (pool.physicalDecodes || 0)
    const queued = pool.queue.length - (terrain.queued || 0) + (pool.imageryInputs?.length || 0) +
      pool.imageQueue.length + (pool.decodeQueue?.length || 0)
    const imageryAttributions = displayedImageryCredits(pool.displayedCut, scene.images, this.presented)
    return {profile: this.profile.name, radiusMeters: this.manifest.radius,
      imageryAttributions, imageryAttribution: imageryAttributions.join(' · '),
      viewport: {width: this.budget.physicalWidth, height: this.budget.physicalHeight,
        devicePixelRatio: this.budget.devicePixelRatio}, paused: this.paused, contextLost: pool.surfaceLost, error: error ? redactSensitiveText(error) : null,
      view: this.getView(), transform: this.manifest.transform, datasetId: this.manifest.datasetId, camera: {...this.camera},
      budget: this.budget, terrain,
      terrainSelection: {desiredViewRevision: nav.version, preparedViewRevision: nav.preparedVersion,
        presentedViewRevision: spec && spec.viewVersion, presentedModelRevision: this.renderedSurfaceRevision},
      resources: {limitedByCapacity: limitedTerrain || current && !!nav.latest?.capacityPending &&
        spec.achievedError > Math.fround(this.budget.lodThreshold),
        limits: {cpu: pool.maximumCpuBytes, gpu: pool.maximumGpuBytes, geometry: pool.maximumGeometryBytes, textures: pool.maximumTextureBytes},
        reason: reason && redactSensitiveText(reason), requestedLodThreshold: this.budget.lodThreshold,
        achievedLodError: spec && spec.achievedError, pendingPriorityUpdateCount: nav.latest && nav.latest.pendingPriorities},
      frame: {patchCount: nav.latest && nav.latest.patchCount, requestCount: nav.metrics.requests}, imageryId: spec?.images?.identity || this.manifest.texture.id, requestedImageryId: this.manifest.texture.id,
      renderer: {mode: spec?.terrainOnly && this.debugOptions.mode === 'texture' ? 'terrain' : this.debugOptions.mode,
        contextLost: pool.surfaceLost, draws: {submitted: scene.submitted || 0}, quality: {
        cameraCurrent: current, terrainSelectionCurrent: current, covered: !!spec, missingCount: spec ? 0 : null,
        settled: stable && geometryTargetComplete && !this.interactionActive, geometryTargetComplete,
        quiescent: stable, planningComplete: stable, interactionActive: !!this.interactionActive,
        terrainWorkPending: !terrainSettled && !limitedTerrain && (nav.phase !== 'failed' || nav.requested), imageryWorkPending: !!scene.imageryWork,
        limitationReasons: [limitedImagery && spec.tileLimited && 'imagery-budget', limitedImagery && spec.sourceLimited && 'source-level',
          limitedImagery && spec.anchorLimited && 'geometry-anchor-limit',
          limitedImagery && spec.imageryMissing && 'imagery-source-data',
          desktopFlight && current && stable && !imageryCoherence.coherent && 'imagery-coherence',
          imageryFailure && 'image-failure'].filter(Boolean),
        imageryCoherence,
        targetPixelError: scene.targetPixelError / this.budget.devicePixelRatio, resolvedMaxPixelError: spec && Number.isFinite(spec.imageryError) ? spec.imageryError / this.budget.devicePixelRatio : null,
        targetMet: stable && current && !nav.latest.capacityPending && Number.isFinite(spec.imageryError) && spec.imageryError <= scene.targetPixelError},
      textures: {active: Math.max(0, active - warm),
        queued: Math.max(0, queued - Math.max(0, warm - active)),
        pendingResources: stage?.spec.viewVersion === nav.version && !stage.spec.terrainOnly ? stage.pending : 0}, transition: {
        gpuSubmission: {pending: pool.surfacePendingUploads}, handoff: {phase: spec ? 'presented' : 'pending'}}},
      performance: {frameCoordinator: this.frameClock.pendingState()}, cameraGround: this.getTerrainState()}
  }
  state() { return {...this.status(), pipeline: this.scene.pipeline.stats(), performance: this.diagnosticsSnapshot()} }
  pause() {
    if (this.paused || this.destroyed) return
    this.paused = true
    this.syncRegionalWarming(false)
    this.eyeGround?.pause()
    this.walkController.cancel(); this.cancelAnimation(); this.scene.pause(); this.frameClock.setPaused(true)
  }
  resume() {
    if (!this.paused || this.destroyed) return
    this.paused = false; this.eyeGround?.resume(); this.frameClock.setPaused(false); this.scene.resume(); this.refresh()
  }
  destroy() {
    if (!this.closing) {
      this.destroyed = true
      this.syncRegionalWarming(false)
      this.eyeGround?.cancel()
      this.displayGroundIndex = this.presented = null
      this.initialFlightSurface = null; this.walkController.cancel()
      if (this.cameraAnimation) this.cancelAnimation()
      if (this.frameClock) this.frameClock.destroy()
      this.closing = (async () => {
        if (this.scene) await Promise.all([this.eyeGround?.destroy(),this.scene.destroy()])
        else {
          let failure
          for (const owner of [this.decoder, this.hal, this.core, this.tasks]) if (owner) {
            try { await owner.destroy() } catch (error) { if (!failure) failure = error }
          }
          if (failure) throw failure
        }
        await Promise.all(this.pendingGround.values()); this.samples.clear()
      })()
    }
    return this.closing
  }
}
class LightweightPlanarRuntime extends LightweightViewerRuntime {}
for (const method of Object.getOwnPropertyNames(PlanarViewCamera.prototype))
  if (method !== 'constructor') Object.defineProperty(LightweightPlanarRuntime.prototype, method,
    Object.getOwnPropertyDescriptor(PlanarViewCamera.prototype, method))

module.exports = {LightweightViewerRuntime, modelManifest}
