'use strict'

const {ViewCamera, PlanarViewCamera, normalizeAtmosphereOptions, wrapDegrees} = require('../camera/view_camera')
const {TerrainWalk} = require('../camera/terrain_walk')
const {cameraRay, rotateBetween, sphereHit} = require('../camera/camera_rays')
const {groundEnvelope, groundIntersection, constrainDescent} = require('../terrain/ground_envelope')
const {lightweightProfile} = require('./lightweight_profile')
const {cameraSnapshot} = require('../camera/terra_camera_snapshot')
const {demandOptions, groundPoints} = require('../terrain/ground_points')
const {FrameCoordinator} = require('./frame_coordinator')
const {TerrainScene} = require('../terrain/terrain_scene')
const {manifestForImagerySource} = require('../imagery/manifest_source')
const {clamp, invariant, finiteNumber, validateManifest, validatePlanarManifest, deriveFrameBudget,
  joinServiceUrl, replaceTemplate, isAllowedResourceUrl} = require('../core/viewer_common')

const radians = Math.PI / 180
function modelManifest(raw, options) {
  const globe = options.mode === 'globe', custom = options.imagery && options.imagery.resolveTile
  const data = custom ? manifestForImagerySource(raw, options.imagery, globe ? 'global-geodetic' : ['planar-tms', 'planar-single']) : raw
  const manifest = (globe ? validateManifest : validatePlanarManifest)(data, custom ? options.imagery.id : options.textureId)
  manifest.contentRevision = raw.content_revision
  manifest.heightSafety = raw.height_safety
  manifest.declaredMaximumDataLevel = raw.levels && raw.levels.maximum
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
    this.walkController = new TerrainWalk(this)
    this.groundDemands = {options: demandOptions(options.terrainNavigation)}
    this.heightQueries = {peek: () => null, query: (x, y, config) => this.queryTerrain(x, y, config)}
  }

  static async create(options, platform) {
    const profile = lightweightProfile(options.profile || platform.profile, options)
    const raw = options.manifest || await platform.manifest(joinServiceUrl(options.serviceOrigin,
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
    this.frameClock = new FrameCoordinator({now: () => this.tasks.nowMs(),
      requestFrame: cb => this.tasks.scheduleFrame(cb), cancelFrame: id => this.tasks.cancelFrame(id),
      setTask: (cb, delay) => p.setTimer(cb, delay), clearTask: id => p.clearTimer(id),
      render: time => this.scene.render(time), onError: error => { this.scene.pause(); this.setStatus({phase: 'failed', error}) }})
    this.hal = platform.createRenderer(this.tasks)
    this.updateViewport(options.viewport || {width: 1, height: 1})
    this.camera = this.createInitialCamera()
    if (options.initialView) this.assignView(this.normalizeView(options.initialView))
    this.core = await platform.createCore({...profile.core, radius: manifest.radius, dimension: manifest.patchDimension,
      heightScale: manifest.heightScale, maximumDataLevel: manifest.declaredMaximumDataLevel,
      planarLevel: options.planarLevel, bounds: [manifest.minimumU, manifest.minimumV, manifest.maximumU, manifest.maximumV]}, this.tasks)
    this.decoder = platform.createDecoder()
    this.scene = new TerrainScene({...profile.pipeline, shaded: true, manifest, tasks: this.tasks, core: this.core, renderHAL: this.hal,
      transport: platform.transport, imageTransport: platform.imageTransport, imageDecoder: this.decoder, targetPixelError: this.budget.terrainPixelError * this.budget.devicePixelRatio,
      imagery: manifest.texture, maximumTileBytes: options.maximumTileBytes || 512 * 1024,
      recordUrl: row => joinServiceUrl(options.serviceOrigin, replaceTemplate(row.kind === 1 ? manifest.rootEndpoint :
        manifest.detailEndpoint, {z: row.level, i: row.id[0], j: row.id[1], k: row.id[2]})),
      tileUrl: tile => this.textureUrl(tile), requestPresentation: () => this.frameClock.invalidate(),
      onState: status => this.setStatus(status), onFrame: snapshot => this.present(snapshot)})
    this.scene.environment = this.atmosphere; this.scene.debug = this.debugOptions
    this.renderer = {setImagerySource: (descriptor, url) => this.scene.setImagerySource(descriptor, url),
      setOverlays: value => { this.scene.overlays = value; this.scene.scheduleFrame() }}
    this.refresh()
  }

  switchImagerySource(descriptor, source) {
    const resolver = source.resolveTile
    this.scene.setImagerySource(descriptor, tile => {
      const url = resolver(tile)
      invariant(isAllowedResourceUrl(url), 'Texture URL must use HTTPS or loopback HTTP')
      return url
    })
    this.manifest.texture = descriptor; this.textureUrlResolver = resolver; this.refresh()
  }
  textureUrl(tile) {
    const url = this.textureUrlResolver ? this.textureUrlResolver(tile) :
      replaceTemplate(this.manifest.texture.url_template, {z: tile.matrix, x: tile.column, y: tile.row})
    invariant(isAllowedResourceUrl(url), 'Texture URL must use HTTPS or loopback HTTP')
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
  cameraInput() {
    if (this.manifest.radius && this.groundDemands.options.enabled) this.guardCamera()
    const c = this.camera
    return {width: this.budget.physicalWidth, height: this.budget.physicalHeight, verticalFov: this.fovRadians,
      model: c.model === 'eye' ? 1 : 0, longitude: this.manifest.radius ? c.longitudeDegrees : c.x,
      latitude: this.manifest.radius ? c.latitudeDegrees : c.y, range: c.distance,
      targetHeight: c.targetHeightMeters, tilt: c.tiltRadians, yaw: c.yawRadians}
  }
  previewCamera() {
    if (!this.scene || this.destroyed || this.paused) return false
    this.frameClock.markCamera()
    this.lastFrame = this.scene.preview(this.cameraInput())
    return true
  }
  refresh() {
    if (this.destroyed || this.paused || !this.scene) return
    this.frameClock.markCamera()
    this.scene.targetPixelError = (this.options.imageryPixelError || this.budget.terrainPixelError) * this.budget.devicePixelRatio
    this.scene.setView(this.cameraInput(), this.budget.lodThreshold)
    this.lastFrame = this.scene.snapshot
  }
  scheduleRefresh() { this.frameClock.enqueueWork('selection', () => this.refresh()) }
  scheduleCameraRefresh() { if (this.previewCamera()) this.scheduleRefresh() }
  scheduleInteractionRefresh() { this.frameClock.enqueueWork('selection', () => this.refresh(), 70) }
  setInteractionActive(active) {
    this.interactionActive = active
    if (!active && !this.paused && !this.destroyed) this.scheduleRefresh()
  }
  setStatus(status) {
    this.selection = status
    if (status.error && this.options.onDiagnostic)
      this.options.onDiagnostic(status.phase, {code: status.error.code, message: status.error.message})
    this.publishState()
  }
  present(snapshot) {
    this.lastFrame = snapshot
    const spec = this.scene.pipeline.displayedCut.spec
    if (this.displayId !== spec.id) {
      this.displayId = spec.id
      this.renderedSurfaceRevision = spec.revision; this.samples.clear()
    }
    this.publishState()
  }
  publishState() {
    if (this.destroyed || !this.frameClock || !this.options.onStateChange && !this.options.onState) return
    this.frameClock.enqueueWork('viewer-state', () => {
      if (this.options.onStateChange) this.options.onStateChange()
      if (this.options.onState) this.options.onState(this.status())
    })
  }
  panGround(dx, dy) {
    const snapshot = this.lastFrame
    if (!snapshot) return false
    const {cssWidth: w, cssHeight: h} = this.budget
    const ray = (x, y) => cameraRay(snapshot, x, y, w, h, this.fovRadians)
    const center = ray(w / 2, h / 2), moved = ray(w / 2 + dx, h / 2 + dy)
    const c = this.camera, radius = this.manifest.radius
    if (!radius) {
      const hit = r => r.direction[2] < -1e-8 && r.origin.map((v, i) =>
        v - (r.origin[2] - c.targetHeightMeters) * r.direction[i] / r.direction[2])
      const a = hit(center), b = hit(moved)
      if (!a || !b) return false
      c.x = clamp(c.x + a[0] - b[0], this.manifest.minimumU, this.manifest.maximumU)
      c.y = clamp(c.y + a[1] - b[1], this.manifest.minimumV, this.manifest.maximumV)
      return true
    }
    const coord = [c.longitudeDegrees, c.latitudeDegrees], sample = this.samples.get(coord.join(','))
    const height = sample && sample.heightMeters !== null ? sample.heightMeters : c.targetHeightMeters
    const anchor = sphereHit(center, radius + height)
    if (!anchor) return false
    const radial = point => Math.hypot(...point)
    const heightAt = point => {
      const magnitude = radial(point)
      const g = this.scene.groundGrid.sample(Math.atan2(point[0], point[2]) / radians, Math.asin(point[1] / magnitude) / radians)
      return g ? g.heightMeters : NaN
    }
    const distance = Math.hypot(...anchor.map((v, i) => v - moved.origin[i]))
    const interval = [Math.max(0, distance * .5), Math.min(distance * 1.5, -moved.direction.reduce((sum,v,i)=>sum+v*moved.origin[i],0))]
    const off = groundIntersection(moved, interval, heightAt, radius, anchor)
    const lon = coord[0] * radians, lat = coord[1] * radians
    const next = rotateBetween([Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lon) * Math.cos(lat)], off, anchor)
    if (!next) return false
    c.longitudeDegrees = wrapDegrees(Math.atan2(next[0], next[2]) / radians)
    c.latitudeDegrees = Math.asin(clamp(next[1], -1, 1)) / radians
    return true
  }
  applyPanPixels(dx, dy) { this.panGround(dx, dy) }
  guardCamera() {
    const camera = this.camera, radius = this.manifest.radius, rules = this.groundDemands.options
    const snapshot = cameraSnapshot(this.manifest, camera, {width: this.budget.physicalWidth,
      height: this.budget.physicalHeight, fovRadians: this.fovRadians})
    const {eye, eyeHeightMeters} = groundPoints(snapshot, radius, rules.lookAheadMeters)
    const point = [eye.u, eye.v], sample = this.samples.get(point.join(','))
    let bound = groundEnvelope(this.manifest, point, sample)
    const grid = this.scene.groundGrid.sample(eye.u, eye.v)
    if (grid && Number.isFinite(grid.upperMeters)) bound = {status: 'bounded', upperMeters: grid.upperMeters}
    const clearance = this.options.minimumTerrainClearanceMeters === undefined ? 2 : this.options.minimumTerrainClearanceMeters
    const previous = Number.isFinite(this.acceptedEyeHeight) ? this.acceptedEyeHeight : eyeHeightMeters
    const guarded = bound.status === 'bounded' || eyeHeightMeters <= rules.activationHeightMeters
    const height = guarded ? constrainDescent(Math.min(previous, rules.activationHeightMeters), eyeHeightMeters, clearance, bound) : eyeHeightMeters
    if (height > eyeHeightMeters + .001) {
      const horizontal = camera.distance * Math.sin(camera.tiltRadians), vertical = camera.distance * Math.cos(camera.tiltRadians)
      camera.targetHeightMeters += (height - eyeHeightMeters) * (2 * radius + height + eyeHeightMeters) /
        (Math.sqrt((radius + height) ** 2 - horizontal * horizontal) + radius + camera.targetHeightMeters + vertical)
    }
    this.acceptedEyeHeight = height
    this.cameraGround = {eyeHeightMeters: height, minimumClearanceMeters: clearance, constraintSource: bound.status,
      upperMeters: bound.upperMeters, pending: guarded && bound.status === 'unknown'}
  }
  getTerrainState() { return {...this.cameraGround, phase: this.scene.navigation.phase, revision: this.renderedSurfaceRevision} }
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
    const result = await this.scene.queryGround(x, y)
    return {status: result.heightMeters === null ? 'unavailable' : 'available', source: 'cbdam-cache',
      heightMeters: result.heightMeters, sampleSpacingMeters: result.sampleSpacingMeters || null,
      level: result.geometryLevel === undefined ? null : result.geometryLevel, dataLevel: result.dataLevel === undefined ? null : result.dataLevel,
      revision: result.revision || this.renderedSurfaceRevision}
  }
  sampleRenderedSurface(x, y) {
    const key = [x, y].join(','), cached = this.samples.get(key), revision = this.renderedSurfaceRevision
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
  queryTerrain(x, y, options) { return this.scene.queryTerrain(x, y, options) }
  diagnosticsSnapshot() { return {frameCoordinator: this.frameClock.snapshot(true), tasks: this.tasks.stats(),
    navigation: {...this.scene.navigation.metrics}, resources: this.scene.pipeline.stats(), renderer: this.hal.stats()} }
  resetDiagnostics() { this.frameClock.resetMetrics() }
  status() {
    const scene = this.scene, nav = scene.navigation, pool = scene.pipeline, spec = pool.displayedCut && pool.displayedCut.spec
    const current = Boolean(spec && spec.viewVersion === nav.version), stable = nav.phase === 'settled' && !scene.imageryWork
    const phase = this.selection || {}, error = phase.phase === 'failed' && phase.error
    return {profile: this.profile.name, radiusMeters: this.manifest.radius,
      viewport: {width: this.budget.physicalWidth, height: this.budget.physicalHeight,
        devicePixelRatio: this.budget.devicePixelRatio}, paused: this.paused, contextLost: pool.surfaceLost, error: error && error.message || null,
      view: this.getView(), transform: this.manifest.transform, datasetId: this.manifest.datasetId, camera: {...this.camera},
      budget: this.budget, terrain: {active: pool.physicalInFlight, queued: pool.queue.length},
      terrainSelection: {desiredViewRevision: nav.version, preparedViewRevision: nav.preparedVersion,
        presentedViewRevision: spec && spec.viewVersion, presentedModelRevision: this.renderedSurfaceRevision},
      resources: {limitedByCapacity: nav.phase === 'limited', reason: nav.error && nav.error.message, requestedLodThreshold: this.budget.lodThreshold,
        achievedLodError: spec && spec.achievedError, pendingPriorityUpdateCount: nav.latest && nav.latest.pendingPriorities},
      frame: {patchCount: nav.latest && nav.latest.patchCount, requestCount: nav.metrics.requests}, imageryId: this.manifest.texture.id,
      renderer: {mode: this.debugOptions.mode, contextLost: pool.surfaceLost, draws: {submitted: scene.submitted || 0}, quality: {
        cameraCurrent: current, terrainSelectionCurrent: current, covered: !!spec, missingCount: spec ? 0 : null,
        settled: stable && current && !this.interactionActive, geometryTargetComplete: stable && current, quiescent: stable, planningComplete: stable, interactionActive: !!this.interactionActive,
        limitationReasons: [spec && spec.tileLimited && 'imagery-budget', spec && spec.sourceLimited && 'source-level',
          phase.phase === 'imagery-limited' && 'image-failure'].filter(Boolean),
        targetPixelError: scene.targetPixelError / this.budget.devicePixelRatio, resolvedMaxPixelError: spec && Number.isFinite(spec.imageryError) ? spec.imageryError / this.budget.devicePixelRatio : null,
        targetMet: stable && current && !nav.latest.capacityPending && Number.isFinite(spec.imageryError) && spec.imageryError <= scene.targetPixelError},
      textures: {active: pool.physicalDecodes, queued: pool.imageQueue.length}, transition: {
        gpuSubmission: {pending: pool.surfacePendingUploads}, handoff: {phase: spec ? 'presented' : 'pending'}}},
      performance: {frameCoordinator: this.frameClock.pendingState()}, cameraGround: this.getTerrainState()}
  }
  state() { return {...this.status(), pipeline: this.scene.pipeline.stats(), performance: this.diagnosticsSnapshot()} }
  pause() {
    if (this.paused || this.destroyed) return
    this.paused = true; this.walkController.cancel(); this.cancelAnimation(); this.scene.pause(); this.frameClock.setPaused(true)
  }
  resume() {
    if (!this.paused || this.destroyed) return
    this.paused = false; this.frameClock.setPaused(false); this.scene.resume(); this.refresh()
  }
  destroy() {
    if (!this.closing) {
      this.destroyed = true; this.walkController.cancel()
      if (this.cameraAnimation) this.cancelAnimation()
      if (this.frameClock) this.frameClock.destroy()
      this.closing = (async () => {
        if (this.scene) await this.scene.destroy()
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
