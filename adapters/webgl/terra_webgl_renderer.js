const { TextureStore, textureByteSize, isPowerOfTwo } = require('./texture_store')
const { allocateGl, GlSubmission, UploadBudget } = require('./gl_allocation')
const { SurfaceHandoff } = require('../../sdk/js/terrain/surface_handoff')
const { ResourceLedger } = require('../../sdk/js/resources/resource_ledger')
const { OutputTransaction } = require('../../sdk/js/resources/output_transaction')
const {MeshOutputPlan} = require('./mesh_output_plan')
const {PartitionPublication} = require('./partition_publication')
const { holdMeshes } = require('../../sdk/js/resources/mesh_ownership')
const { bindReplacementPlan } = require('../../sdk/js/terrain/surface_replacement')
const {drawSurface} = require('./surface_draw')
const {SurfaceCommands} = require('./surface_commands')
const {rendererStats} = require('./renderer_diagnostics')
const {initializePrograms} = require('./surface_programs')
const {normalized, defaultAtmosphere, renderAtmosphere, renderOverlays} = require('./surface_effects')
const { TimingSeries, recordTiming, monotonicNow } = require('../../sdk/js/diagnostics/timing')
const { invertMatrix4 } = require('../../sdk/js/math/matrix')
const { ImageryAdapter } = require('../../sdk/js/imagery/terra_imagery_adapter')
const {patchKeyString, ResourceCache,
  textureKeyString: tileKey, invariant} = require('../../sdk/js/core/terra_globe_common')
const surfacePlan = require('../../sdk/js/terrain/terra_surface_plan')
const { textureTileContains, parentTextureTile, globalCoverageTextureTiles, descendantTextureTile, textureCellTransform } = require('../../sdk/js/imagery/terra_texture_tiles')
const { ImageryPresentation } = require('../../sdk/js/imagery/terra_imagery_presentation')

const DRAW_FLAG_COVERAGE = 1

function geometryKey(draw) {
  if (draw.resourceId && draw.workerGeneration !== undefined) return `mesh:${draw.workerGeneration}:${draw.resourceId}`
  if (draw.resourceId) return `mesh:${draw.resourceId}`
  // Submitted terrain records are immutable within a runtime, so the CBDAM
  // patch and fragment identity is also the stable GPU mesh identity.
  return `${patchKeyString('geometry', draw.key)}:${draw.fragment}`
}

function partitionByteSize(part) {
  return part.positions.byteLength + part.uv.byteLength + part.indices.byteLength
}

// One spatial imagery cut for the whole visible surface. Geometry fragments
// only contribute bounds; they never independently choose a parent or child.
class TerraWebGlRenderer {
  constructor(canvas, options) {
    this.canvas = canvas
    this.options = options || {}
    this.terrainBoundImagery =
      this.options.terrainBoundImagery !== false
    this.mode = this.options.mode === 'height' ? 'height' : 'texture'
    this.heightRange = Array.isArray(this.options.heightRange)
      ? this.options.heightRange.slice(0, 2)
      : [-50, 350]
    this.onDiagnostic = this.options.onDiagnostic || (() => {})
    this.onContextChange = this.options.onContextChange || (() => {})
    this.requestRenderCallback = this.options.requestRender || (() => {})
    this.atmosphereCapable = this.options.atmosphereCapable === true
    this.atmosphereEnabled = this.options.atmosphereEnabled === true
    this.planetRadius = Number(this.options.planetRadius) || 6371000
    this.contextLost = false
    this.gl = null
    this.program = null
    this.attributes = null
    this.uniforms = null
    this.indexBuffer = null
    this.atmosphere = defaultAtmosphere()
    this.atmosphereProgram = null
    this.atmosphereBuffer = null
    this.atmosphereTexture = null
    this.atmosphereAttributes = null
    this.atmosphereUniforms = null
    this.overlayProgram = null
    this.overlayBuffer = null
    this.overlayData = null
    this.overlayAttributes = null
    this.overlayUniforms = null
    this.overlays = { points: [], route: null }
    this.fallbackTexture = null
    this.uploadQueue = []
    this.current = null
    this.renderedSurface = null
    this.renderDraws = []
    this.coverageDraws = []
    this.geometryCoverageDraws = []
    this.displaySurface = null
    this.handoff = new SurfaceHandoff()
    this.presentedTextures = new Map()
    this.presentation = new ImageryPresentation(this.options.textureTransitionMs)
    this.partitionPublication = new PartitionPublication(id => this.geometry.get(id),
      key => this.textures.gpuReady(key), draw => this.presentation.group(draw.texture, draw.imageryTarget))
    this.presentationBridges = []
    this.imageryLevels = new Map()
    this.cameraVersion = 0
    this.presentedCameraVersion = -1
    this.plannedCameraVersion = -1
    this.measurements = new Map()
    this.partitionBytes = 0
    this.partitionReservedBytes = 0
    this.partitionCapacityBytes = this.options.partitionCacheBytes || this.options.geometryCacheBytes || 16 * 1024 * 1024
    this.partitionQueue = []
    this.partitionUploads = []
    this.partitionActive = null
    this.partitionGeneration = 0
    this.interactionActive = false
    this.debugOptions = { textureState: false, webglErrors: false }
    this.geometryPinnedKeys = new Set()
    this.meshHolds = new Map()
    this.qualityStats = {
      targetPixelError: this.options.imageryPixelError || 1.25,
      measuredMaxPixelError: 0,
      desiredDrawCount: 0,
      renderedDrawCount: 0,
      limitedByBudget: false,
      terrainBound: this.terrainBoundImagery
    }
    this.pendingQualityStats = this.qualityStats
    this.performanceStats = {
      textureUploads: 0,
      partitionBuilds: 0,
      partitionQueueWait: new TimingSeries(),
      partitionTask: new TimingSeries(),
      render: new TimingSeries(),
      allocationValidation: new TimingSeries(),
      drawSubmissionWait: new TimingSeries(),
      resourceSubmissionWait: new TimingSeries(),
      geometryPrepare: new TimingSeries(),
      imageryRebuild: new TimingSeries(),
      frameIntervalMs: 0,
      framesPerSecond: 0,
      lastFrameAt: 0
    }
    this.drawStats = { submitted: 0, queued: 0 }
    this.resourceLedger = this.options.resourceLedger || new ResourceLedger()
    this.surfaceCommands = new SurfaceCommands(this.resourceLedger)
    this.partitionCpuBytes = 0
    this.geometry = new ResourceCache({
      ledger: this.resourceLedger, owner: 'geometry-gpu',
      // The entry count is an idle-cache target. Display handoff may
      // temporarily exceed that count, but every byte still needs admission.
      softEntryLimit: true,
      maximumEntries: this.options.managedResources ? 0 : (this.options.maximumGeometryEntries || 192),
      maximumBytes: this.options.geometryCacheBytes || 16 * 1024 * 1024,
      dispose: (value) => this.disposeGeometry(value),
      canEvict: (key) => !this.geometryPinnedKeys.has(key)
    })
    const createTextures = this.options.createTextureStore || ((renderer, options) => new TextureStore(renderer, options))
    this.textures = createTextures(this, {
      urlForTile: this.options.urlForTile,
      onDiagnostic: this.onDiagnostic,
      maximumConcurrent: this.options.maximumTextureRequests || 3,
      maximumEntries: this.options.maximumTextureEntries || 128,
      maximumBytes: this.options.textureCacheBytes || 32 * 1024 * 1024,
      estimatedTileBytes: textureByteSize(
        (this.options.textureDescriptor &&
          this.options.textureDescriptor.tile_size) || 256,
        (this.options.textureDescriptor &&
          this.options.textureDescriptor.tile_size) || 256) +
        (this.options.managedResources ? 4 * Math.pow(Number(this.options.textureDescriptor &&
          this.options.textureDescriptor.tile_size) || 256, 2) : 0),
      transitionReserveEntries: this.options.textureTransitionReserveEntries,
      maximumRetries: this.options.maximumTextureRetries,
      retryDelayMs: this.options.textureRetryDelayMs,
      staleRequestGraceMs: this.options.textureRequestGraceMs,
      prefetchAncestors: this.options.prefetchTextureAncestors !== false,
      directTargets: this.options.directTextureTargets !== false,
      coverageTiles: globalCoverageTextureTiles(
        this.options.textureDescriptor)
    })
    this.updateResourceLimit()
    this.releaseMemoryListener = this.resourceLedger.subscribe(() => {
      this.resourceAdmissionDirty = true
      if (!this.destroyed && !this.paused) this.requestResources()
    })
    this.handleContextLost = (event) => this.contextWasLost(event)
    this.handleContextRestored = () => this.contextWasRestored()
    if (canvas && typeof canvas.addEventListener === 'function') {
      canvas.addEventListener('webglcontextlost', this.handleContextLost)
      canvas.addEventListener('webglcontextrestored', this.handleContextRestored)
    }
    try { this.initialize(this.options.gl) }
    catch (error) { this.destroy(); throw error }
  }

  initialize(providedGl) { initializePrograms(this, providedGl) }

  capabilities() {
    const gl = this.gl
    return {
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      maxVertexAttribs: gl.getParameter(gl.MAX_VERTEX_ATTRIBS),
      version: gl.getParameter(gl.VERSION)
    }
  }

  allocateResources(label, build) {
    return allocateGl(this.gl, label, build, elapsed =>
      recordTiming(this.performanceStats.allocationValidation, elapsed))
  }

  stageResources(label, cost, build, publish, cancel = () => {}, redraw = true) {
    const commit = value => {
      const accepted = publish(value)
      if (accepted !== false && redraw) this.requestRender()
      return accepted
    }
    if (this.uploadBatch) {
      const accepted = this.uploadBatch.stage(label, build, commit, cancel, cost)
      if (!accepted) this.requestResources()
      return accepted
    }
    const batch = new GlSubmission(this.gl, elapsed =>
      recordTiming(this.performanceStats.allocationValidation, elapsed))
    try { batch.stage(label, build, commit, cancel); batch.commit(); return true }
    catch (error) { batch.cancel(); throw error }
  }

  checkContextLoss() {
    if (!this.contextLost && this.gl.isContextLost()) this.contextWasLost()
    return this.contextLost
  }

  resize(width, height) {
    if (!this.gl || this.contextLost) {
      return
    }
    this.surfaceCommands.clear()
    this.gl.viewport(0, 0, width, height)
    this.requestRender()
  }

  setBudget(budget) {
    const value = budget || {}
    if (Number.isFinite(value.devicePixelRatio) &&
      value.devicePixelRatio > 0) {
      this.options.devicePixelRatio = value.devicePixelRatio
    }
    if (Number.isFinite(value.uploadBudgetMs) && value.uploadBudgetMs > 0) {
      this.options.uploadBudgetMs = value.uploadBudgetMs
    }
    if (Number.isFinite(value.geometryCacheBytes) &&
      value.geometryCacheBytes > 0) {
      this.geometry.maximumBytes = this.current && this.options.managedResources ? Math.max(this.geometry.maximumBytes, value.geometryCacheBytes) : value.geometryCacheBytes
      this.options.geometryCacheBytes = value.geometryCacheBytes
      this.geometry.evict()
    }
    if (Number.isFinite(value.partitionCacheBytes) && value.partitionCacheBytes > 0) {
      this.options.partitionCacheBytes = value.partitionCacheBytes
      this.partitionCapacityBytes = this.current && this.options.managedResources ? Math.max(this.partitionCapacityBytes, value.partitionCacheBytes) : value.partitionCacheBytes
    }
    if (Number.isFinite(value.maximumTextureEntries) &&
      value.maximumTextureEntries > 0) {
      this.textures.requestedMaximumEntries = Math.max(1, Math.floor(value.maximumTextureEntries))
      this.textures.cache.maximumEntries = Math.max(this.textures.cache.maximumEntries, this.textures.requestedMaximumEntries)
      this.textures.cache.evict()
    }
    if (Number.isFinite(value.textureCacheBytes) &&
      value.textureCacheBytes > 0) {
      this.textures.requestedMaximumBytes = value.textureCacheBytes
      this.textures.cache.maximumBytes = Math.max(this.textures.cache.maximumBytes, value.textureCacheBytes)
      this.textures.cache.evict()
    }
    if (Number.isFinite(value.maximumTextureRequests) &&
      value.maximumTextureRequests > 0) {
      this.textures.scheduler.maximumConcurrent = Math.max(1,
        Math.floor(value.maximumTextureRequests))
    }
    this.updateResourceLimit()
    if (this.current) {
      this.rebuildImageryDraws()
      this.requestRender()
    }
  }

  updateResourceLimit() {
    this.requestedResourceBytes = this.geometry.maximumBytes + this.partitionCapacityBytes +
      this.textures.requestedMaximumBytes + (this.options.additionalResourceBytes || 0)
    // A resize cannot revoke ownership of an old displayed cut. Finish its
    // handoff before reducing the aggregate envelope, just like local caches.
    if (!this.current || this.displaySurface && this.displaySurface.current === this.current ||
        this.requestedResourceBytes > this.resourceLedger.maximumBytes) {
      this.resourceLedger.setLimit(this.requestedResourceBytes)
    }
  }

  retryTextures() {
    return this.textures.retryFailed()
  }

  setMode(mode) {
    invariant(mode === 'texture' || mode === 'height',
      'Renderer mode is unsupported')
    this.mode = mode
    this.partitionPublication.clear()
    this.requestRender()
  }

  setAtmosphereEnabled(enabled) {
    invariant(!enabled || this.atmosphereCapable,
      'Atmosphere is unavailable for this renderer')
    this.atmosphereEnabled = Boolean(enabled)
    this.requestRender()
  }

  setAtmosphere(value) {
    invariant(value && Number.isInteger(value.width) &&
      value.width > 0 && Number.isInteger(value.height) && value.height > 0 &&
      value.rgba && value.rgba.length === value.width * value.height * 4,
    'Atmosphere lookup texture is invalid')
    const atmosphere = {
      width: value.width,
      height: value.height,
      sunVisible: Boolean(value.sunVisible),
      fogEnabled: Boolean(value.fogEnabled),
      fogDensityMultiplier: Number.isFinite(value.fogDensityMultiplier)
        ? value.fogDensityMultiplier : 1,
      sunDirection: normalized(value.sunDirection),
      ambientColor: value.ambientColor.slice(0, 3),
      diffuseColor: value.diffuseColor.slice(0, 3),
      fogColor: value.fogColor.slice(0, 3),
      seaLevelFogDensity: value.seaLevelFogDensity,
      rgba: value.rgba
    }
    this.atmosphere = atmosphere
    this.requestRender()
  }

  setInteractionActive(active) {
    const next = Boolean(active)
    if (this.interactionActive === next) return
    this.interactionActive = next
    this.requestRender()
  }

  setDebugOptions(options) {
    this.debugOptions = Object.assign({}, this.debugOptions, options || {})
    this.requestRender()
  }

  setImagerySource(textureDescriptor, urlForTile) {
    invariant(textureDescriptor &&
      typeof urlForTile === 'function',
      'Imagery texture descriptor and URL resolver are required')
    const adapter = new ImageryAdapter(textureDescriptor)
    this.options.textureDescriptor = textureDescriptor
    if (this.current) this.current.draws = this.current.draws.map(draw => adapter.prepareDraw(draw))
    this.options.urlForTile = urlForTile
    if (this.current) this.current.imageryPlan = null
    if (this.current && this.options.workerPlanning) {
      const draws = this.current.draws.filter(draw => !(draw.flags & DRAW_FLAG_COVERAGE))
        .map(draw => this.rootImageryDraw(draw))
      this.current.imageryPlan = { draws, levels: new Map(), quality: {
        targetPixelError: this.options.imageryPixelError || 1.25,
        measuredMaxPixelError: Infinity, desiredDrawCount: draws.length,
        provisional: true, spatialCut: false } }
    }
    this.partitionGeneration += 1
    this.clearPartitionWork()
    this.geometry.values().forEach(geometry => this.releasePartitions(geometry))
    this.textures.setSource(urlForTile,
      globalCoverageTextureTiles(textureDescriptor))
    this.displaySurface = null
    this.presentedTextures.clear()
    this.presentation.clear()
    this.presentationBridges = []
    this.restoringPresentation = false
    this.imageryLevels.clear()
    this.rebuildImageryDraws()
    this.requestRender()
  }

  rootImageryDraw(draw) {
    const source = Object.assign({}, draw.texture, {matrix: draw.texture.level +
      (Number(this.options.textureDescriptor && this.options.textureDescriptor.matrix_level_offset) || 0)})
    let root = source
    while (root.level > 0) root = parentTextureTile(root)
    const t = textureCellTransform(source, root)
    return Object.assign({}, draw, {texture: root, sourceTexture: source,
      imageryCellScale: t.scale, imageryCellOffsetX: t.offsetX,
      imageryCellOffsetY: t.offsetY, imageryClipCell: false})
  }

  setPaused(paused) {
    this.paused = Boolean(paused)
    if (this.paused) { this.surfaceCommands.clear(); this.cancelPartitionTask(); this.clearReplacement(); this.partitionPublication.clear() }
    this.textures.setPaused(paused)
    if (!this.paused) this.requestRender()
  }

  geometryForDraw(draw) {
    const key = draw.geometryKey || geometryKey(draw)
    return this.geometry.get(key) || this.uploadQueue.find(item => item.key === key)
  }

  measureDraw(draw, tight = false) {
    const key = draw.geometryKey || geometryKey(draw)
    if (this.measurements.has(key) && (!tight || !this.measurements.get(key).refinable)) return this.measurements.get(key)
    const geometry = this.geometryForDraw(draw)
    const fromWorker = this.current && this.current.workerMeasurements &&
      this.current.workerMeasurements.get(draw.resourceId)
    const preview = this.plannedCameraVersion !== this.cameraVersion
    const measured = preview || this.options.workerPlanning && !this.terrainBoundImagery && !fromWorker
      ? this.terrainBoundImagery ? {pixelsPerUv:Infinity,visible:true,centerDistance:0} :
        surfacePlan.previewSurface(geometry && geometry.model, draw.origin, this.projectionContext) :
      fromWorker ? Object.assign({}, fromWorker) : geometry && geometry.model && this.projectionContext
      ? surfacePlan.measureSurface(geometry.model, draw.origin, this.projectionContext, tight)
      : { pixelsPerUv: Infinity, visible: true, centerDistance: 0 }
    if (geometry && geometry.model) {
      measured.bounds = geometry.model.bounds
      measured.hull = geometry.model.hull
    }
    this.measurements.set(key, measured)
    return measured
  }

  measureTextureDraw(draw, resolvedLevel) {
    if (this.visibility && this.visibility.hidden(draw.resourceId)) return 0
    const m = this.measureDraw(draw)
    const source = draw.sourceTexture || draw.texture
    const key = `${tileKey(source)}:${tileKey(draw.texture)}:${resolvedLevel}`
    if (!m.textureErrors) m.textureErrors = new Map()
    if (m.textureErrors.has(key)) return m.textureErrors.get(key)
    const t = textureCellTransform(source, draw.texture)
    const loU = -t.offsetX / t.scale, hiU = (1 - t.offsetX) / t.scale
    const loV = -t.offsetY / t.scale, hiV = (1 - t.offsetY) / t.scale
    const pixels = m.regions ? m.regions.reduce((maximum, region) => {
      const b = region.uv
      return b.maximumU > loU && b.minimumU < hiU && b.maximumV > loV && b.minimumV < hiV
        ? Math.max(maximum, surfacePlan.regionError(region, {minimumU:loU, maximumU:hiU, minimumV:loV, maximumV:hiV})) : maximum
    }, 0) : m.pixelsPerUv
    const error = pixels / ((Number(this.options.textureDescriptor && this.options.textureDescriptor.tile_size) || 256) *
      Math.pow(2, resolvedLevel - source.level))
    if (m.textureErrors.size >= 256) m.textureErrors.clear()
    m.textureErrors.set(key, error)
    return error
  }

  presentationDraws(draws, prepare = true) {
    if (this.meshOutputPlan && this.meshOutputPlan.valid()) {
      const cells = this.meshOutputPlan.draws(draws)
      return prepare ? this.preparePartitions(cells) : cells
    }
    const handover = this.capacityHandover || (this.capacityHandover = new Map())
    const currentCamera = this.plannedCameraVersion === this.cameraVersion
    const quality = this.current.imageryPlan && this.current.imageryPlan.quality
    const coarsening = currentCamera && quality && quality.coarsening
    if (!currentCamera) handover.clear()
    const finer = tile => Array.from(this.presentedTextures.values()).filter(child =>
      child.level > tile.level && textureTileContains(tile,child))
    handover.forEach((tile,key) => {
      if (!this.textures.targetDesired.has(key) || !finer(tile).length) handover.delete(key)
    })
    if (currentCamera && !handover.size && quality &&
        (this.textures.admissionBlocked.size || coarsening && this.textures.blockedByCapacity) &&
        (quality.planningComplete || coarsening)) {
      const groups = new Map()
      draws.forEach(draw => {
        const key = tileKey(draw.texture)
        if (!this.textures.targetDesired.has(key) || !this.measureDraw(draw).visible || !finer(draw.texture).length) return
        const fallback = this.textures.presentationTileFor(draw.texture)
        if (!this.textures.gpuReady(tileKey(fallback))) return
        const error = this.measureTextureDraw(draw,fallback.level)
        const previous = groups.get(key)
        groups.set(key,{tile:draw.texture,error:Math.max(error,previous ? previous.error : 0)})
      })
      const candidate = Array.from(groups.values()).filter(group => Number.isFinite(group.error))
        .sort((a,b)=>a.error-b.error)[0]
      // One local cell uses its ready ancestor to free slots for the demanded
      // cut. Keep the precision demand alive and pin old images until submission.
      if (candidate) handover.set(tileKey(candidate.tile),candidate.tile)
    }
    const branches = new Set()
    this.presentedTextures.forEach(tile => {
      if (!this.textures.cache.has(tileKey(tile))) return
      let parent = parentTextureTile(tile)
      while (parent) {
        branches.add(tileKey(parent))
        parent = parentTextureTile(parent)
      }
    })
    const result = []
    const visited = new Set()
    draws.forEach(draw => {
      if (!this.terrainBoundImagery && this.measureDraw(draw).visible === false) return
      const source = draw.sourceTexture || draw.texture
      const visit = tile => {
        if (!textureTileContains(source, tile) && !textureTileContains(tile, source)) return
        const measured = this.measureDraw(draw)
        const t = textureCellTransform(source, tile)
        if (measured.hull && !surfacePlan.intersectsCell(measured.hull, -t.offsetX / t.scale,
          -t.offsetY / t.scale, (1 - t.offsetX) / t.scale, (1 - t.offsetY) / t.scale)) return
        const loU=-t.offsetX/t.scale,hiU=(1-t.offsetX)/t.scale
        const loV=-t.offsetY/t.scale,hiV=(1-t.offsetY)/t.scale
        if (!this.terrainBoundImagery && measured.regions && !measured.regions.some(region => {
          const b=region.uv
          return b.maximumU>loU && b.minimumU<hiU && b.maximumV>loV && b.minimumV<hiV
        })) return
        const key = tileKey(tile)
        const drawKey = `${draw.geometryKey}:${key}`
        if (visited.has(drawKey)) return
        visited.add(drawKey)
        const exact = this.textures.availableKeys.has(key) && this.textures.cache.has(key)
        const coarseReady = currentCamera &&
          this.textures.gpuReady(key) && this.measureTextureDraw(draw, tile.level) <= (this.options.imageryPixelError || 1.25)
        const preserve = !(currentCamera && draw.imageryCapacityCoarsened && tile.level >= draw.texture.level) &&
          this.measureTextureDraw(draw, tile.level) > (this.options.imageryPixelError || 1.25) * 0.8
        if (branches.has(key) && (!exact || preserve) && !coarseReady && !handover.has(key)) {
          for (let row = 0; row < 2; ++row) for (let column = 0; column < 2; ++column) {
            visit(descendantTextureTile(tile, 1, row, column))
          }
          return
        }
        const transform = textureCellTransform(source, tile)
        result.push(Object.assign({}, draw, {
          texture: tile, sourceTexture: source,
          imageryCellScale: transform.scale,
          imageryCellOffsetX: transform.offsetX,
          imageryCellOffsetY: transform.offsetY,
          imageryClipCell: tile.level > source.level
        }))
      }
      visit(handover.has(tileKey(draw.texture)) ? draw.texture :
        this.textures.presentationTileFor(draw.texture))
    })
    if (!prepare) return result
    const cells = []
    const goals = new Map(result.map(draw => [draw, this.presentationBridges.find(goal =>
      textureTileContains(goal, draw.texture)) || this.textures.get(draw.texture, false).resolvedTile]))
    this.presentation.setGoals(Array.from(goals.values()).filter(Boolean))
    result.forEach(draw => {
      const goal = goals.get(draw)
      if (!goal) { cells.push(draw); return }
      const source = draw.sourceTexture || draw.texture
      this.presentation.cover(draw.texture, goal, (tile, target) => {
        const t = textureCellTransform(source, tile)
        const geometry = this.geometry.get(draw.geometryKey)
        if (geometry && !surfacePlan.intersectsCell(geometry.model.hull,
          -t.offsetX / t.scale, -t.offsetY / t.scale,
          (1 - t.offsetX) / t.scale, (1 - t.offsetY) / t.scale)) return
        const bridge = this.presentationBridges.find(goal => textureTileContains(goal, tile))
        cells.push(Object.assign({}, draw, {texture: tile, imageryTarget: target,
          imageryHandover: Boolean(bridge),
          imageryCellScale: t.scale, imageryCellOffsetX: t.offsetX,
          imageryCellOffsetY: t.offsetY, imageryClipCell: tile.level > source.level}))
      })
    })
    return this.preparePartitions(cells)
  }

  sourceUvScale() {
    // Leave at least 16 Float32 UV steps per source texel. Deeper cuts use
    // clipped vertices and interpolate normalized cell UV instead.
    return this.sourceUvPartitions ? 2 ** 19 / ((this.options.textureDescriptor || {}).tile_size || 256) : 0
  }

  partitionCell(draw) {
    const scale = draw.imageryCellScale
    return { key: tileKey(draw.texture), sourceUv: scale <= this.sourceUvScale(), bounds: {
      minimumU: -draw.imageryCellOffsetX / scale,
      maximumU: (1 - draw.imageryCellOffsetX) / scale,
      minimumV: -draw.imageryCellOffsetY / scale,
      maximumV: (1 - draw.imageryCellOffsetY) / scale
    } }
  }

  requestPartitionSet(geometry, cells, priority = 1) {
    if (!geometry.partitionPending) geometry.partitionPending = new Set()
    if (geometry.partitionBlocked && (geometry.partitionBlockedRevision !== (this.partitionAdmissionRevision || 0) ||
        geometry.partitionBlockedLedgerRevision !== this.resourceLedger.availabilityRevision ||
        geometry.partitionBlockedCamera !== this.cameraVersion ||
        geometry.partitionBlockedCapacity < this.partitionCapacityBytes)) geometry.partitionBlocked.clear()
    let queued = this.partitionQueue.find(job => job.geometry === geometry)
    if (queued) {
      const demanded = new Set(cells.map(cell => cell.key))
      queued.cells.forEach(cell => {
        if (demanded.has(cell.key)) cell.priority = Math.max(cell.priority, priority)
      })
    }
    const missing = []
    for (const cell of cells) {
      if (geometry.partitions.has(cell.key) || geometry.partitionPending.has(cell.key) ||
          geometry.partitionBlocked && geometry.partitionBlocked.has(cell.key)) continue
      geometry.partitionPending.add(cell.key)
      missing.push(Object.assign({}, cell, {priority, queuedAt: monotonicNow()}))
    }
    if (!missing.length) return
    if (queued) queued.cells.push(...missing)
    else this.partitionQueue.push({ geometry, cells: missing, generation: this.partitionGeneration })
    // Preparation changes no pixels. Wake the resource pump; publication of
    // usable partitions (including empty intersections) wakes presentation.
    this.requestResources()
  }

  pumpPartitionRequests() {
    if (this.partitionActive || this.partitionUploads.length || !this.partitionQueue.length || this.contextLost || this.paused) return
    // Elevate only the demanded cells. A handoff must not drag an unrelated
    // fine batch to the front merely because it shares the same terrain mesh.
    const prepared = (job, cell) => Boolean(this.meshOutputPlan && this.meshOutputPlan.has(job.geometry.key, cell.key))
    const compare = (a, b) => b.priority - a.priority || a.queuedAt - b.queuedAt
    this.partitionQueue.forEach(job => job.cells.sort((a,b) => Number(prepared(job,b))-Number(prepared(job,a)) || compare(a,b)))
    this.partitionQueue.sort((a, b) => Number(prepared(b,b.cells[0]))-Number(prepared(a,a.cells[0])) || compare(a.cells[0], b.cells[0]))
    const job = this.partitionQueue.shift()
    if (!this.geometryPinnedKeys.has(job.geometry.key)) {
      job.cells.forEach(cell => job.geometry.partitionPending.delete(cell.key))
      return
    }
    const count = Math.min(8, job.cells.filter(cell => cell.priority === job.cells[0].priority &&
      prepared(job,cell) === prepared(job,job.cells[0])).length)
    if (job.cells.length > count) {
      this.partitionQueue.push(Object.assign({}, job, { cells: job.cells.slice(count) }))
      job.cells = job.cells.slice(0, count)
    }
    job.releaseMesh = holdMeshes([job.geometry.resource])
    job.owner = this.geometry.entries.get(job.geometry.key)
    job.startedAt = monotonicNow()
    recordTiming(this.performanceStats.partitionQueueWait, job.startedAt - job.cells[0].queuedAt)
    this.partitionActive = job
    const valid = () => !job.cancelled && job.generation === this.partitionGeneration &&
      this.geometryPinnedKeys.has(job.geometry.key) && this.geometry.entries.get(job.geometry.key) === job.owner
    const run = planning => {
      const method = planning ? 'createPartitionPlanTask' : 'createPartitionTask'
      const task = this.options[method] && job.geometry.resourceId
        ? this.options[method](job.geometry.resourceId, job.cells, job.geometry, job.cpuBytes)
        : surfacePlan[method](job.geometry.model, job.cells, job.cpuBytes)
      job.cancel = () => task.cancel()
      return task.promise || task.run()
    }
    // First price immutable UV topology, without allocating output arrays.
    // Then admit CPU and GPU payload together, including shared-ledger pressure.
    Promise.resolve().then(() => {
      if (!valid()) return null
      const reserved = this.meshOutputPlan && this.meshOutputPlan.take(job.geometry.key, job.cells)
      if (!reserved) return run(true)
      job.output = reserved.output; job.cpuBytes = reserved.bytes
      return reserved.plan
    }).then(plan => {
      if (!valid() || !plan) return null
      invariant(Array.isArray(plan) && plan.length === job.cells.length && plan.every((item, i) =>
        item.key === job.cells[i].key && Number.isSafeInteger(item.bytes) && item.bytes >= 0),
      'Invalid partition output plan')
      let count = plan.length, bytes = plan.reduce((n, item) => n + item.bytes, 0)
      while (count && !job.output) {
        if (2 * bytes <= this.partitionCapacityBytes) {
          this.prunePartitions(2 * bytes, this.partitionCapacityBytes, job)
          if (this.partitionBytes + this.partitionReservedBytes + this.partitionCpuBytes + 2 * bytes <= this.partitionCapacityBytes)
            job.output = OutputTransaction.reserve(this.resourceLedger, bytes, bytes,
              'partition-output', 'partition-gpu', [job.owner.lease])
          if (job.output) break
        }
        bytes -= plan[--count].bytes
      }
      if (!job.output) { job.blocked = true; return null }
      if (count < job.cells.length) this.partitionQueue.unshift({geometry: job.geometry,
        generation: job.generation, cells: job.cells.slice(count)})
      job.cells = job.cells.slice(0, count)
      job.outputPlan = new Map(plan.slice(0, count).filter(item => item.bytes).map(item => [item.key, item.bytes]))
      if (job.cpuBytes === undefined) {
        job.cpuBytes = bytes
        this.partitionCpuBytes += bytes
        this.partitionReservedBytes += bytes
      }
      return run(false)
    }).then(parts => {
      if (!valid()) return
      if (!parts) {
        if (!job.blocked) job.cells.forEach(cell => job.geometry.partitionPending.delete(cell.key))
        return
      }
      if (parts.limited) { job.blocked = true; return }
      invariant(Array.isArray(parts), 'Invalid partition output')
      const expected = new Map(job.outputPlan)
      for (const part of parts) {
        invariant(part.cell && expected.get(part.cell.key) === partitionByteSize(part),
          'Partition output differs from its admitted plan')
        expected.delete(part.cell.key)
      }
      invariant(!expected.size, 'Partition output omitted an admitted cell')
      if (!parts.length) {
        // A proven empty intersection needs no GL submission or upload slot.
        job.cells.forEach(cell => {
          job.geometry.partitions.set(cell.key, {vertexCount: 0, indexCount: 0, byteSize: 0})
          job.geometry.partitionPending.delete(cell.key)
        })
        this.geometryPublicationPending = true
        this.requestResources()
        return
      }
      job.output.input.mark('resident')
      job.queued = true
      this.partitionUploads.push(Object.assign(job, {parts}))
    }).catch(error => {
      if (job.cancelled) return
      job.cells.forEach(cell => job.geometry.partitionPending.delete(cell.key))
      if (job.generation === this.partitionGeneration && this.geometryPinnedKeys.has(job.geometry.key)) {
        this.onDiagnostic('partition_prepare_failed', { message: error.message || String(error) })
      }
    }).finally(() => {
      if (!job.queued) this.releasePartitionInput(job)
      if (job.blocked) this.blockPartitionJob(job)
      recordTiming(this.performanceStats.partitionTask, monotonicNow() - job.startedAt)
      if (this.partitionActive === job) this.partitionActive = null
      if (!this.paused && !this.contextLost && !this.destroyed) this.requestResources()
    })
  }

  blockPartitionJob(job) {
    const geometry = job.geometry
    this.partitionBudgetLimited = true
    if (!geometry.partitionBlocked) geometry.partitionBlocked = new Set()
    geometry.partitionBlockedRevision = this.partitionAdmissionRevision || 0
    geometry.partitionBlockedLedgerRevision = this.resourceLedger.availabilityRevision
    geometry.partitionBlockedCamera = this.cameraVersion
    geometry.partitionBlockedCapacity = this.partitionCapacityBytes
    job.cells.forEach(cell => { geometry.partitionBlocked.add(cell.key); geometry.partitionPending.delete(cell.key) })
  }

  resizePartitionInput(job, bytes) {
    this.partitionCpuBytes += bytes - job.cpuBytes
    job.cpuBytes = bytes
    invariant(job.output.input.resize(bytes), 'Partition output reservation expired')
  }

  releasePartitionInput(job) {
    if (job.output) {
      this.partitionCpuBytes -= job.cpuBytes
      this.partitionReservedBytes -= job.output.output.bytes
      job.output.release(); job.output = null; job.cpuBytes = 0
    }
    if (job.releaseMesh) { job.releaseMesh(); job.releaseMesh = null }
    job.outputPlan = null
    job.parts = null
  }

  cancelPartitionTask(geometry) {
    const job = this.partitionActive
    if (!job || job.cancelled || geometry && job.geometry !== geometry) return
    job.cancelled = true
    if (job.output) job.output.retire()
    job.cells.forEach(cell => job.geometry.partitionPending.delete(cell.key))
    if (job.cancel) job.cancel()
  }

  clearPartitionWork() {
    this.partitionPublication.clear()
    if (this.meshOutputPlan) this.meshOutputPlan.release()
    this.cancelPartitionTask()
    this.partitionQueue.concat(this.partitionUploads).forEach(job => {
      job.cells.forEach(cell => job.geometry.partitionPending.delete(cell.key))
      this.releasePartitionInput(job)
    })
    this.partitionQueue = []; this.partitionUploads = []
  }

  syncPartitionDemand() {
    if (!this.partitionQueue.length && !this.partitionActive && !this.partitionUploads.length) return
    const retained = this.displaySurface && this.displaySurface.current !== this.current ? this.displaySurface.renderDraws : []
    this.partitionPublication.setHandoff(this.presentationDraws(this.renderDraws.concat(retained), false))
    this.prunePartitionRequests(true)
  }

  prunePartitionRequests(demand = false) {
    const needed = (job, cell) => this.meshOutputPlan && this.meshOutputPlan.protects(job.geometry.key, cell.key) || this.geometryPinnedKeys.has(job.geometry.key) &&
      (!demand || this.partitionPublication.wanted(job.geometry.key, cell.key))
    this.partitionQueue = this.partitionQueue.filter(job => {
      job.cells = job.cells.filter(cell => {
        if (needed(job, cell)) return true
        job.geometry.partitionPending.delete(cell.key)
        return false
      })
      return job.cells.length > 0
    })
    const active = this.partitionActive
    if (active && !active.cells.some(cell => needed(active, cell))) this.cancelPartitionTask()
    if (demand) this.partitionUploads = this.partitionUploads.filter(job => {
      if (job.cells.some(cell => needed(job, cell))) return true
      job.cells.forEach(cell => job.geometry.partitionPending.delete(cell.key))
      this.releasePartitionInput(job)
      return false
    })
  }

  processPartitionUploads(deadline) {
    while (this.partitionUploads.length && monotonicNow() < deadline) {
      const job = this.partitionUploads.shift()
      if (job.generation !== this.partitionGeneration ||
          !this.geometry.values().includes(job.geometry)) { this.releasePartitionInput(job); continue }
      const geometry = job.geometry
      const owner = this.geometry.entries.get(geometry.key)
      const parts = [], work = this.uploadBatch && this.uploadBatch.budget
      let bytes = 0, objects = 0
      for (const part of job.parts) {
        const size = partitionByteSize(part), count = +(part.indices.length > 0) + (part.positions.length ? 2 : 0)
        if (work && !work.fits(bytes + size, objects + count, parts.length === 0)) break
        parts.push(part); bytes += size; objects += count
      }
      if (!parts.length) {
        this.partitionUploads.unshift(job); this.requestResources(); break
      }
      invariant(job.output && job.output.output.bytes >= bytes, 'Partition GPU output was not admitted')
      const allocation = job.output.takeOutput(bytes)
      const gl = this.gl
      const pending = geometry.partitionPending
      const valid = () => !this.destroyed && !this.contextLost && job.generation === this.partitionGeneration &&
        geometry.partitionPending === pending && this.geometry.entries.get(geometry.key) === owner
      const clear = () => job.cells.forEach(cell => pending.delete(cell.key))
      let reserved = true
      const release = (retry = false) => {
        if (!reserved) return
        reserved = false
        if (retry) job.output.returnOutput(allocation)
        else { this.partitionReservedBytes -= bytes; allocation.release() }
      }
      this.stageResources('partition', {bytes, objects}, resources => {
        const uploaded = []
        for (const part of parts) {
          const byteSize = partitionByteSize(part)
          const buffers = {}
          if (part.positions.length) {
            buffers.positionBuffer = resources.buffer(gl.ARRAY_BUFFER, part.positions)
            buffers.uvBuffer = resources.buffer(gl.ARRAY_BUFFER, part.uv)
          }
          if (part.indices.length) buffers.indexBuffer = resources.buffer(gl.ELEMENT_ARRAY_BUFFER, part.indices)
          uploaded.push({key: part.cell.key, asset: Object.assign(buffers, {
            sourceUv: part.cell.sourceUv, indexCount: part.indices.length, vertexCount: part.positions.length / 3,
            byteSize, lastUsed: monotonicNow() })})
        }
        return uploaded
      }, uploaded => {
        if (!valid()) { release(); clear(); this.releasePartitionInput(job); return false }
        const actual = uploaded.reduce((n, item) => n + item.asset.byteSize, 0)
        if (this.partitionBytes + actual > this.partitionCapacityBytes) {
          release(true); this.partitionUploads.unshift(job); return false
        }
        uploaded.forEach(({key, asset}) => {
          this.releasePartition(geometry, key)
          if (asset.byteSize) {
            asset.allocation = allocation.split(asset.byteSize, 'resident')
            asset.allocation.reclaimWith = () => geometry.partitions.get(key) === asset ? [owner.lease] : null
            asset.allocation.reclaimable = () => geometry.partitions.get(key) === asset &&
              !(this.meshOutputPlan && this.meshOutputPlan.protects(geometry.key, key)) &&
              !this.geometryPinnedKeys.has(geometry.key) && !geometry.partitionPending.has(key) &&
              !this.textures.stagedKeys.has(key) && !this.textures.frontierKeys.has(key)
            asset.allocation.reclaim = () => this.releasePartition(geometry, key)
          }
          geometry.partitions.set(key, asset)
          geometry.partitionBytes = (geometry.partitionBytes || 0) + asset.byteSize
          this.partitionBytes += asset.byteSize
        })
        release()
        job.parts = job.parts.slice(uploaded.length)
        this.resizePartitionInput(job, job.parts.reduce((n, part) => n + partitionByteSize(part), 0))
        if (job.parts.length) {
          this.partitionUploads.unshift(job)
          this.requestResources()
        } else {
          this.releasePartitionInput(job)
          job.cells.forEach(cell => {
            if (!geometry.partitions.has(cell.key)) geometry.partitions.set(cell.key,
              {vertexCount: 0, indexCount: 0, byteSize: 0})
            geometry.partitionPending.delete(cell.key)
          })
          this.performanceStats.partitionBuilds += uploaded.length ? 1 : 0
          // A completed task may still be only part of a visible group.
          this.geometryPublicationPending = true
          this.requestResources()
        }
      }, () => {
        if (valid()) { release(true); this.partitionUploads.unshift(job) }
        else { release(); clear(); this.releasePartitionInput(job) }
      }, false)
      // Keep one partition job admitted at a time until its byte charge commits.
      break
    }
    this.partitionBudgetLimited = this.geometry.values().some(geometry =>
      this.geometryPinnedKeys.has(geometry.key) && geometry.partitionBlocked && geometry.partitionBlocked.size > 0)
    this.pumpPartitionRequests()
    if (!this.uploadBatch) this.textures.advance()
  }

  prunePartitions(incoming, capacity, job) {
    const idle = []
    const visible = new Set(this.displaySurface ? this.displaySurface.renderDraws.concat(
      this.displaySurface.geometryCoverageDraws || []).map(draw=>draw.geometryKey) : [])
    this.geometry.values().forEach(geometry => {
      const displayed = new Set((visible.has(geometry.key) ? geometry.partitionDraws || [] : []).filter(d => d.imageryClipCell)
        .map(d => tileKey(d.texture)))
      geometry.partitions.forEach((part, key) => {
        if (displayed.has(key) || this.meshOutputPlan && this.meshOutputPlan.protects(geometry.key, key) ||
            (geometry.partitionPending && geometry.partitionPending.has(key)) ||
            this.textures.stagedKeys.has(key) || this.textures.frontierKeys.has(key) ||
            (job && geometry === job.geometry && job.cells.some(cell => cell.key === key))) return
        idle.push({ geometry, key, part })
      })
    })
    idle.sort((a, b) => (a.part.lastUsed || 0) - (b.part.lastUsed || 0))
    for (const { geometry, key, part } of idle) {
      if (this.partitionBytes + this.partitionReservedBytes + this.partitionCpuBytes + incoming <= capacity) break
      this.releasePartition(geometry, key)
    }
  }

  releasePartition(geometry, key) {
    const part = geometry.partitions.get(key)
    if (!part) return
    geometry.partitions.delete(key)
    if (!this.contextLost) {
      if (part.positionBuffer) this.gl.deleteBuffer(part.positionBuffer)
      if (part.uvBuffer) this.gl.deleteBuffer(part.uvBuffer)
      if (part.indexBuffer) this.gl.deleteBuffer(part.indexBuffer)
    }
    if (part.allocation) part.allocation.release()
    geometry.partitionBytes -= part.byteSize || 0
    this.partitionBytes -= part.byteSize || 0
    if (part.byteSize) this.partitionAdmissionRevision = (this.partitionAdmissionRevision || 0) + 1
  }

  preparePartitions(draws) {
    const groups = this.partitionPublication.prepare(draws)
    const result = []
    groups.forEach((items, key) => {
      const geometry = this.geometry.get(key)
      if (!geometry) { result.push(...items); return }
      const cells = items.filter(draw => draw.imageryClipCell).map(draw => this.partitionCell(draw))
      this.requestPartitionSet(geometry, cells, 2)
      if (cells.every(cell => geometry.partitions.has(cell.key))) {
        geometry.partitionDraws = items
        result.push(...items)
      } else if (geometry.partitionDraws) {
        result.coveragePending = true
        result.push(...geometry.partitionDraws)
      } else {
        const source = items[0].sourceTexture || items[0].texture
        result.push(Object.assign({}, items[0], { texture: source, sourceTexture: source,
          imageryCellScale: 1, imageryCellOffsetX: 0, imageryCellOffsetY: 0, imageryClipCell: false }))
      }
    })
    // Visibility alone cannot keep queued UV output alive. These are the
    // complete display-preparation and candidate-handoff frontiers. Submitted
    // GPU partitions remain owned until their existing display receipt retires.
    this.prunePartitionRequests(true)
    return result
  }

  partitionForDraw(geometry, draw) {
    const part = geometry.partitions.get(tileKey(draw.texture))
    if (part) { part.lastUsed = monotonicNow(); if (part.allocation) part.allocation.touch() }
    return part || { vertexCount: 0, indexCount: 0 }
  }

  releasePartitions(geometry) {
    this.cancelPartitionTask(geometry)
    this.partitionQueue = this.partitionQueue.filter(job => job.geometry !== geometry)
    this.partitionUploads = this.partitionUploads.filter(job => {
      if (job.geometry !== geometry) return true
      this.releasePartitionInput(job); return false
    })
    if (geometry.partitions) geometry.partitions.forEach((part, key) => this.releasePartition(geometry, key))
    geometry.partitions = new Map()
    geometry.partitionPending = new Set()
    geometry.partitionBlocked = new Set()
    geometry.partitionDraws = null
    if (geometry.partitionBytes) this.partitionAdmissionRevision = (this.partitionAdmissionRevision || 0) + 1
    this.partitionBytes -= geometry.partitionBytes || 0
    geometry.partitionBytes = 0
  }

  rebuildImageryDraws() {
    this.partitionPublication.clear()
    if (!this.current) return
    const descriptor = this.options.textureDescriptor
    const matrixLevelOffset = Number.isInteger(
      descriptor && descriptor.matrix_level_offset)
      ? descriptor.matrix_level_offset : 0
    const sourceDraws = this.current.draws.map((draw) => {
      if (!draw.texture) return draw
      const matrix = draw.texture.level + matrixLevelOffset
      if (draw.texture.matrix === matrix) return draw
      return Object.assign({}, draw, {
        texture: Object.assign({}, draw.texture, { matrix })
      })
    })
    this.geometryCoverageDraws = sourceDraws.filter((draw) =>
      (draw.flags & DRAW_FLAG_COVERAGE) !== 0)
      .map((draw) => Object.assign({}, draw, {
        imageryCoverageDraw: true,
        imageryClipCell: false
      }))
    const targetDraws = sourceDraws.filter((draw) =>
      (draw.flags & DRAW_FLAG_COVERAGE) === 0)
    this.measurements.clear()
    // This pass measures the new view. Only immediate camera previews reuse
    // the displayed cut without running surface selection on the UI thread.
    this.plannedCameraVersion = this.current.imageryPlan &&
      this.current.imageryPlan.quality.cameraCurrent === false ? -1 : this.cameraVersion
    this.projectionContext = surfacePlan.projectionContext(this.current.frame, {
      width: this.canvas.width, height: this.canvas.height,
      devicePixelRatio: this.options.devicePixelRatio || 1
    }, invertMatrix4(this.current.frame.projectionView))
    let corePlan = this.mode === 'texture' && !this.current.imageryPlan && this.options.planImagery &&
      this.options.planImagery(targetDraws, draw => this.measureDraw(draw), this.imageryPlanningOptions())
    while(corePlan) {
      const refine=surfacePlan.measurementRefinements(corePlan,draw=>this.measureDraw(draw))
      if(!refine.length) break
      refine.forEach(draw=>this.measureDraw(draw,true))
      corePlan=this.options.planImagery(targetDraws,draw=>this.measureDraw(draw),this.imageryPlanningOptions())
    }
    const provisional = this.options.workerPlanning && !this.terrainBoundImagery && !this.current.imageryPlan ? {
      draws: targetDraws.map(draw => this.rootImageryDraw(draw)),
      levels: new Map(), quality: { targetPixelError: this.options.imageryPixelError || 1.25,
        measuredMaxPixelError: Infinity, desiredDrawCount: targetDraws.length,
        provisional: true, planningComplete: false, spatialCut: false }
    } : null
    let result = this.current.imageryPlan || (this.mode === 'texture' ? provisional || corePlan :
      {draws: targetDraws, levels: new Map(), quality: {}})
    invariant(result && result.quality && Array.isArray(result.draws), 'Imagery planner is required')
    if (!this.current.imageryPlan && !provisional && !this.terrainBoundImagery && this.options.managedResources) {
      result = surfacePlan.fitImageryPartitionBudget(result, this.imageryPlanningOptions(),
        draw => (this.geometryForDraw(draw) || {}).model)
    }
    this.imageryLevels = result.levels
    this.renderDraws = result.draws
    // Resolve fallback per region instead of overlaying a whole coarse mesh.
    this.coverageDraws = []
    result.quality.terrainBound = this.terrainBoundImagery
    result.quality.coverageDrawCount = 0
    this.pendingQualityStats = result.quality
    const retainedDraws = this.displaySurface &&
      this.displaySurface.current !== this.current
      ? (this.displaySurface.geometryCoverageDraws || []).concat(
        this.displaySurface.coverageDraws || [],
        this.displaySurface.renderDraws) : null
    const coarsening = result.quality.coarsening && this.plannedCameraVersion === this.cameraVersion
    this.textures.sync(this.geometryCoverageDraws.concat(
      this.coverageDraws, this.renderDraws), (retainedDraws || []).concat(
        Array.from(this.presentedTextures.values()).map(texture => ({ texture }))), Boolean(coarsening))
    if (coarsening) this.syncPartitionDemand()
    this.promoteCurrentSurfaceIfReady()
  }

  currentGeometryKeys() {
    if (!this.current) return new Set()
    return new Set(this.current.draws.map((draw) => draw.geometryKey)
      .filter((key) => Boolean(key)))
  }

  missingCurrentGeometryCount() {
    let missing = 0
    this.currentGeometryKeys().forEach((key) => {
      if (!this.geometry.has(key)) missing += 1
    })
    return missing
  }

  currentCoverageGeometryKeys() {
    return new Set(this.geometryCoverageDraws
      .map((draw) => draw.geometryKey)
      .filter((key) => Boolean(key)))
  }

  missingCurrentCoverageGeometryCount() {
    let missing = 0
    this.currentCoverageGeometryKeys().forEach((key) => {
      if (!this.geometry.has(key)) missing += 1
    })
    return missing
  }

  omittedCurrentGeometryCount() {
    return this.current && this.current.frame
      ? Math.max(0, Number(this.current.frame.omittedDrawCount) || 0) : 0
  }

  currentGeometryCoverageReady() {
    if (!this.current || !this.current.frame) return false
    if (typeof this.current.frame.coverageComplete === 'boolean') {
      return this.current.frame.coverageComplete
    }
    return this.omittedCurrentGeometryCount() === 0
  }

  currentGeometryReady() {
    if (!this.current || this.current.draws.length === 0) return false
    if (this.geometryCoverageDraws.length > 0 && (!this.displaySurface ||
        !(this.current.updateState && this.current.updateState.pendingMeshGroups) &&
        this.pendingQualityStats.coarsening && this.plannedCameraVersion === this.cameraVersion &&
        this.geometryCoverageDraws.every(draw => !this.measureDraw(draw).visible ||
          this.textures.presentationKeyFor(draw.texture)))) {
      return this.currentGeometryCoverageReady() && this.missingCurrentCoverageGeometryCount() === 0
    }
    return this.currentGeometryCoverageReady() && this.missingCurrentGeometryCount() === 0 &&
      this.omittedCurrentGeometryCount() === 0
  }

  currentSelectionReady() {
    return this.selectionEvaluated() && this.current.selectionCurrent !== false &&
      !(this.current.updateState && this.current.updateState.pendingMeshGroups)
  }

  selectionEvaluated() {
    return Boolean(this.current) && !(this.current.updateState &&
      this.current.updateState.pendingPriorityUpdateCount > 0)
  }

  currentTargetGeometryReady() {
    return Boolean(this.current && this.current.draws.some(draw =>
      !(draw.flags & DRAW_FLAG_COVERAGE))) &&
      this.missingCurrentGeometryCount() === 0 &&
      this.omittedCurrentGeometryCount() === 0
  }

  updateGeometryPins() {
    this.updateMeshHolds()
    const previousPins = this.geometryPinnedKeys
    const pinned = new Set()
    if (this.displaySurface && this.displaySurface.current) {
      this.displaySurface.current.draws.forEach((draw) => {
        if (draw.geometryKey) pinned.add(draw.geometryKey)
      })
    }
    this.currentGeometryKeys().forEach((key) => pinned.add(key))
    this.geometryPinnedKeys = pinned
    this.prunePartitionRequests()
    if (this.current && this.displaySurface && this.displaySurface.current === this.current) {
      const bytes = Array.from(pinned).reduce((total, key) => {
        const entry = this.geometry.entries.get(key)
        return total + (entry ? entry.byteSize : 0)
      }, 0)
      if (bytes <= this.options.geometryCacheBytes / 2) {
        this.geometry.maximumBytes = this.options.geometryCacheBytes
      }
      const capacity = this.options.partitionCacheBytes || this.options.geometryCacheBytes || 16 * 1024 * 1024
      this.prunePartitions(0, capacity)
      if (this.partitionBytes + this.partitionReservedBytes <= capacity) this.partitionCapacityBytes = capacity
      this.updateResourceLimit()
    }
    this.geometry.evict()
    if (this.uploadQueue.length && (previousPins.size !== pinned.size ||
        Array.from(previousPins).some(key => !pinned.has(key)))) this.requestResources()
    if (this.partitionBudgetLimited && this.partitionNotifiedRevision !== this.partitionAdmissionRevision &&
        this.options.onImageryPlanningChange) {
      this.partitionNotifiedRevision = this.partitionAdmissionRevision
      this.options.onImageryPlanningChange()
    }
  }

  updateMeshHolds() {
    const resources = new Set()
    ;[this.current && this.current.meshResources,
      this.displaySurface && this.displaySurface.current.meshResources,
      this.renderedSurface && this.renderedSurface.resources].forEach(map => {
      if (map) map.forEach(resource => resources.add(resource))
    })
    resources.forEach(resource => {
      if (!this.meshHolds.has(resource)) this.meshHolds.set(resource, holdMeshes([resource]))
    })
    this.meshHolds.forEach((release, resource) => {
      if (!resources.has(resource)) { this.meshHolds.delete(resource); release() }
    })
  }

  ensureCurrentGeometryQueued() {
    if (!this.current || this.missingCurrentGeometryCount() === 0) return
    const queued = new Set(this.uploadQueue.map((item) => item.key))
    let requiresQueue = false
    this.currentGeometryKeys().forEach((key) => {
      if (!this.geometry.has(key) && !queued.has(key) && !this.geometry.reservations.has(key)) requiresQueue = true
    })
    if (requiresQueue) {
      this.enqueueGeometry(this.current.draws)
    }
  }

  updatePresentationBridges() {
    this.presentationBridges = []
    if (this.meshOutputPlan && this.meshOutputPlan.valid()) return
    if (this.mode !== 'texture' || !this.presentation.duration || !this.displaySurface ||
        this.displaySurface.current === this.current ||
        this.plannedCameraVersion !== this.cameraVersion) return
    const goals = new Map(), targetError = this.options.imageryPixelError || 1.25
    this.renderDraws.forEach(draw => {
      if (!this.measureDraw(draw).visible) return
      const tile = draw.texture, key = tileKey(tile)
      const previous = goals.get(key)
      goals.set(key, {tile, error: Math.max(this.measureTextureDraw(draw, tile.level),
        previous ? previous.error : 0)})
    })
    // Different terrain fragments can demand nested tiles. Each submitted cell
    // follows its finest ready goal; an ancestor cannot also wait for that same
    // cell to become coarse. Keep settled goals as overrides during the fade.
    this.presentationBridges = Array.from(goals.values()).filter(({tile, error}) =>
      Number.isFinite(error) && error <= targetError && this.textures.gpuReady(tileKey(tile)))
      .map(goal => goal.tile).sort((a, b) => b.level - a.level)
    const pending = Array.from(this.presentation.cells.values()).some(state => {
      const tile = this.presentationBridges.find(goal => textureTileContains(goal, state.cell))
      return tile && tile.level < state.cell.level &&
        (tileKey(state.a) !== tileKey(tile) ||
         tileKey(state.b) !== tileKey(tile))
    })
    if (!pending) this.presentationBridges = []
    if (this.presentationBridges.length) {
      const displayed = new Set(this.displaySurface.current.draws.map(draw => draw.geometryKey))
      this.partitionQueue = this.partitionQueue.filter(job => {
        if (displayed.has(job.geometry.key)) return true
        job.cells = job.cells.filter(cell => {
          const values = cell.key.split('/').map(Number)
          const tile = {level: values[0], matrix: values[1], row: values[2], column: values[3]}
          const obsolete = this.presentationBridges.some(goal => goal.level < tile.level && textureTileContains(goal, tile))
          if (obsolete) job.geometry.partitionPending.delete(cell.key)
          return !obsolete
        })
        return job.cells.length > 0
      })
    }
  }

  promoteCurrentSurfaceIfReady() {
    if (this.heldCandidate) return this.handoff.wait('model-replacement')
    if (this.current && this.current.indices !== this.uploadedIndices &&
        (!this.preparedIndices || this.preparedIndices.source !== this.current.indices)) {
      return this.handoff.wait('index-upload')
    }
    this.updatePresentationBridges()
    if (!this.currentGeometryReady()) return this.handoff.wait(
      !this.currentGeometryCoverageReady() ? 'coverage-incomplete' :
        this.geometryBudgetLimited ? 'geometry-capacity' : 'geometry-upload',
      {missing: this.missingCurrentGeometryCount(), coverageMissing: this.missingCurrentCoverageGeometryCount()})
    if (this.presentationBridges.length && this.displaySurface &&
        this.displaySurface.current !== this.current) {
      // Fade on the already partitioned display mesh first. Reconstructing its
      // obsolete fine cells on a new coarse mesh can otherwise block both cuts.
      return this.handoff.wait('imagery-transition', {cells: this.presentationBridges.length})
    }
    const useGeometryCoverage = !this.currentTargetGeometryReady()
    // A complete GPU coarse cover can retire the old fine geometry pins. Do
    // not wait for fine uploads or rebuild their partitions once the current
    // measured coarsening view and its resident cover have passed the gates above.
    const renderDraws = useGeometryCoverage && this.pendingQualityStats.coarsening &&
      this.missingCurrentGeometryCount() > 0 ? this.coverageDraws : this.renderDraws
    this.partitionPublication.setHandoff([])
    if (!useGeometryCoverage && this.displaySurface && this.displaySurface.current !== this.current &&
        this.presentedTextures.size) {
      let compatible = true
      this.partitionPublication.setHandoff(this.presentationDraws(this.renderDraws, false)).forEach(draw => {
        if (!draw.imageryClipCell) return
        const geometry = this.geometry.get(draw.geometryKey), cell = this.partitionCell(draw)
        if (!geometry || !geometry.partitions.has(cell.key)) {
          compatible = false
          if (geometry) this.requestPartitionSet(geometry, [cell], 3)
        }
      })
      if (!compatible) {
        // No native receipt can be issued while the old cut still owns display.
        return this.handoff.wait(this.partitionBudgetLimited ? 'partition-capacity' : 'partition-build',
          {queued: this.partitionQueue.length, active: Boolean(this.partitionActive)})
      }
    }
    if (this.displaySurface &&
      this.displaySurface.current === this.current &&
      this.displaySurface.renderDraws === renderDraws &&
      this.displaySurface.coverageDraws === this.coverageDraws &&
      this.displaySurface.geometryCoverageDraws ===
        this.geometryCoverageDraws &&
      this.displaySurface.useGeometryCoverage === useGeometryCoverage) {
      this.handoff.ready()
      this.notifyPresented()
      return true
    }
    this.uploadIndexBuffer(this.current.indices)
    this.displaySurface = {
      current: this.current,
      renderDraws,
      coverageDraws: this.coverageDraws,
      geometryCoverageDraws: this.geometryCoverageDraws,
      useGeometryCoverage,
      quality: this.pendingQualityStats
    }
    this.updateGeometryPins()
    this.qualityStats = Object.assign({}, this.pendingQualityStats)
    this.textures.sync(this.geometryCoverageDraws.concat(
      this.coverageDraws, this.renderDraws),
      Array.from(this.presentedTextures.values()).map(texture => ({ texture })))
    this.handoff.ready()
    this.notifyPresented()
    return true
  }

  clearReplacement() {
    this.replacement = null
  }

  localReplacementSurface() {
    const displayed = this.displaySurface, current = this.current
    if (this.heldCandidate) return displayed
    if (!displayed || displayed.current === current ||
        current.frame.coverageComplete === false || displayed.useGeometryCoverage ||
        !current.meshResources || !displayed.current.meshResources ||
        current.indices !== displayed.current.indices ||
        (current.updateState && current.updateState.workerGeneration) !==
          (displayed.current.updateState && displayed.current.updateState.workerGeneration)) {
      this.clearReplacement()
      return displayed
    }
    if (!this.replacement || this.replacement.current !== current) {
      this.clearReplacement()
      this.replacement = {current, committed: new Set(),
        groups: bindReplacementPlan(current.replacementPlan, displayed.current, current)}
    }
    const plan = this.replacement
    if (!plan.groups) return displayed
    const blocked = new Set()
    this.partitionPublication.setHandoff(this.mode === 'texture' ? this.presentationDraws(this.renderDraws, false) : []).forEach(draw => {
      const geometry = this.geometry.get(draw.geometryKey)
      if (!geometry) { blocked.add(draw.geometryKey); return }
      if (draw.imageryClipCell) {
        const cell = this.partitionCell(draw)
        if (!geometry.partitions.has(cell.key)) {
          blocked.add(draw.geometryKey)
          this.requestPartitionSet(geometry, [cell], 3)
        }
      }
    })
    const selected = new Set(plan.committed)
    plan.groups.forEach((group, index) => {
      if (selected.has(index) || group.after.some(draw =>
        !this.geometry.has(draw.geometryKey) || blocked.has(draw.geometryKey))) return
      const fading = this.presentationBridges.length && group.before.some(draw => {
        const source = draw.sourceTexture || draw.texture
        return Array.from(this.presentation.cells.values()).some(state => {
          const goal = this.presentationBridges.find(tile => textureTileContains(tile, state.cell))
          return goal && (textureTileContains(source, state.cell) || textureTileContains(state.cell, source)) &&
            (tileKey(state.a) !== tileKey(goal) || tileKey(state.b) !== tileKey(goal))
        })
      })
      if (!fading) selected.add(index)
    })
    if (!selected.size) return displayed
    const afterKeys = new Set(), beforeKeys = new Set(), draws = []
    plan.groups.forEach((group, index) => {
      const next = selected.has(index), keys = next ? afterKeys : beforeKeys
      const items = next ? group.after : group.before
      items.forEach(draw => { keys.add(draw.geometryKey); draws.push(draw) })
    })
    const renderDraws = displayed.renderDraws.filter(draw => beforeKeys.has(draw.geometryKey))
      .concat(this.renderDraws.filter(draw => afterKeys.has(draw.geometryKey)))
    const coverage = displayed.geometryCoverageDraws || []
    if (!plan.mixed || !plan.proposed || selected.size !== plan.proposed.size ||
        Array.from(selected).some(index => !plan.proposed.has(index))) {
      const surfaceDraws = draws.concat(coverage)
      const resources = new Map(surfaceDraws.map(draw => [draw.resourceId,
        current.meshResources.get(draw.resourceId) || displayed.current.meshResources.get(draw.resourceId)]))
      plan.mixed = Object.assign({}, current, {draws: surfaceDraws, meshResources: resources})
    }
    plan.proposed = selected
    return {current: plan.mixed, renderDraws, coverageDraws: [], geometryCoverageDraws: coverage,
      useGeometryCoverage: false, quality: this.pendingQualityStats, replacement: plan}
  }

  notifyPresented() {
    if (this.heldCandidate || !this.current || !this.current.meshResources ||
        !this.displaySurface || this.displaySurface.current !== this.current ||
        this.submittedSequence !== this.current.frame.sequence ||
        !this.currentGeometryReady() ||
        this.presentedSequence === this.current.frame.sequence) return
    if (!this.handoff.submit(this.current.frame.sequence)) return
    this.presentedSequence = this.current.frame.sequence
    if (typeof this.options.onPresented === 'function') {
      this.options.onPresented(this.presentedSequence)
    }
  }

  imageryPlanningOptions() {
    return { descriptor: this.options.textureDescriptor,
      sourceUvScale: this.sourceUvScale(),
      targetPixelError: this.options.imageryPixelError || 1.25,
      maximumSubdivisionLevels: this.options.maximumImagerySubdivisionLevels,
      maximumDraws: this.options.maximumImageryDraws,
      maximumTextures: this.textures.targetCapacity(),
      visibility: this.visibility && this.visibility.snapshot(),
      maximumPartitionBytes: Math.floor((this.options.partitionCacheBytes ||
        this.options.geometryCacheBytes || 16 * 1024 * 1024) / 3),
      admissionRevision: this.partitionAdmissionRevision || 0,
      terrainBound: this.terrainBoundImagery,
      devicePixelRatio: this.options.devicePixelRatio || 1 }
  }

  setImageryPlan(sequence, plan, measurements) {
    if (!this.current || this.current.frame.sequence !== sequence) return false
    const targets = this.current.draws.filter(draw => !(draw.flags & DRAW_FLAG_COVERAGE))
    const targetIds = new Set(targets.map(draw => draw.resourceId))
    const resources = new Map(targets.map(draw => [draw.geometryKey, draw]))
    const previous = this.current.imageryPlan
    const sameView = previous && this.plannedCameraVersion === this.cameraVersion &&
      plan.quality.cameraCurrent !== false
    const retain = sameView && !previous.quality.provisional
    if (sameView && this.current.workerMeasurements) {
      const combined = new Map(this.current.workerMeasurements)
      measurements.forEach(m => combined.set(m.resourceId,m))
      measurements = Array.from(combined.values()).filter(m => targetIds.has(m.resourceId))
    }
    const stable = new Map()
    if (retain) previous.draws.forEach(draw => {
      // Measurement previews describe provisional demand. Do not replace an
      // already planned immutable surface with another root/upper-bound cut on
      // each terrain publication; that repeatedly cancels useful downloads.
      if (!resources.has(draw.geometryKey) || draw.imageryPixelError === undefined) return
      if (!stable.has(draw.geometryKey)) stable.set(draw.geometryKey, [])
      stable.get(draw.geometryKey).push(draw)
    })
    let candidates = plan.draws
    const retainedIds = new Set()
    if (stable.size) {
      const incoming = new Set(candidates.map(draw => draw.geometryKey))
      const invisible = new Set(measurements.filter(m => !m.visible || this.visibility && this.visibility.hidden(m.resourceId)).map(m => m.resourceId))
      const preview = plan.quality.measurementPending === true
      candidates = candidates.filter(draw => !preview || !stable.has(draw.geometryKey))
      stable.forEach((items, key) => {
        if ((preview || !incoming.has(key)) && !invisible.has(items[0].resourceId)) {
          candidates = candidates.concat(items)
          items.forEach(draw => retainedIds.add(draw.resourceId))
        }
      })
    }
    const currentMeasurements = this.current.workerMeasurements || new Map()
    measurements = measurements.filter(m => !retainedIds.has(m.resourceId)).concat(
      Array.from(retainedIds).filter(id => currentMeasurements.has(id)).map(id => currentMeasurements.get(id)))
    const measuredIds = new Set(measurements.map(m => m.resourceId))
    const invisibleIds = new Set(measurements.filter(m => m.visible === false || this.visibility && this.visibility.hidden(m.resourceId)).map(m => m.resourceId))
    const planned = new Set()
    const draws = candidates.filter(draw => resources.has(draw.geometryKey)).map(draw => {
      planned.add(draw.geometryKey)
      return draw
    })
    targets.forEach(draw => {
      if (planned.has(draw.geometryKey)) return
      draws.push(this.rootImageryDraw(draw))
    })
    // A demand cut is not a receipt for its measurement deltas. A new model
    // or dropped old-view result may leave holes at the consumer. Keep planning
    // pending so the Worker's completed snapshot can replay its measurements;
    // unknown preview error must never become a settled precision limitation.
    this.current.imageryPlan = Object.assign({}, plan, {draws,
      quality: Object.assign({}, plan.quality, {
        planningComplete: plan.quality.planningComplete !== false && !retainedIds.size && targets.every(draw =>
          this.options.workerPlanning
            ? measuredIds.has(draw.resourceId) && (planned.has(draw.geometryKey) || invisibleIds.has(draw.resourceId))
            : planned.has(draw.geometryKey) || measuredIds.has(draw.resourceId))})})
    this.current.workerMeasurements = new Map(measurements.filter(m =>
      targetIds.has(m.resourceId)).map(m => [m.resourceId, m]))
    this.current.planningSignature = JSON.stringify(Object.assign({}, this.imageryPlanningOptions(), {admissionRevision: undefined}))
    this.rebuildImageryDraws()
    this.requestRender()
    return true
  }

  resetWorker() {
    this.heldCandidate = null
    this.clearReplacement()
    this.handoff.clear()
    this.current = null
    this.presentedSequence = null
    this.clearGeometryUploads()
    this.partitionGeneration += 1
    this.clearPartitionWork()
    this.measurements.clear()
    this.updateGeometryPins()
  }

  holdCandidate(sequence) {
    const display = this.displaySurface
    if (this.heldCandidate || this.paused || this.contextLost || !this.current ||
        this.current.frame.sequence !== sequence || !display ||
        this.lastSubmittedSurface !== display.current) return null
    const token = {draws: display.current.draws, surface: display, discarded: false}
    this.heldCandidate = token
    this.clearReplacement()
    return token
  }

  discardCandidate(token) {
    if (this.heldCandidate !== token || token.discarded) return
    // CPU owners have acknowledged the mixed display and discarded the rest.
    // Surrender queued destinations BEFORE admitting its successor: a paused
    // upload must not reject a new reservation for the same immutable mesh.
    // Submitted work keeps its own input/credit until its completion callback.
    token.discarded = true
    const surface = token.surface
    this.current = Object.assign({}, surface.current, {frame: this.current.frame,
      updateState: null, selectionCurrent: false, imageryPlan: {
        draws: surface.renderDraws, levels: this.imageryLevels,
        quality: Object.assign({}, surface.quality, {planningComplete: false})}})
    this.handoff.clear()
    this.partitionGeneration += 1
    this.clearPartitionWork()
    this.clearGeometryUploads()
    this.updateGeometryPins()
    this.rebuildImageryDraws()
  }

  releaseCandidate(token) {
    if (this.heldCandidate !== token) return
    this.heldCandidate = null
    // A failed successor resumes only the acknowledged display. Retention
    // failure leaves the original candidate and all of its work unchanged.
    if (token.discarded) this.enqueueGeometry(this.current.draws)
    this.requestRender()
  }

  setMeshFrame(frame, draws, meshResources, indices, updateState, imageryPlan, measurements, presentation) {
    invariant(frame && Array.isArray(draws) && meshResources instanceof Map && indices,
      'Renderer mesh frame is incomplete')
    this.heldCandidate = null
    this.clearReplacement()
    this.handoff.prepare(frame.sequence)
    const selectionFrame = frame
    const selectionCurrent = !presentation || presentation.selectionCurrent
    const replacementPlan = presentation && presentation.replacementPlan
    const outputs = presentation && presentation.outputs
    if (presentation) frame = Object.assign({}, frame, presentation.camera)
    const previous = this.current
    const sameCamera = previous && frame.projectionView.every((v, i) =>
      v === previous.frame.projectionView[i]) && frame.cameraPosition.every((v, i) =>
      v === previous.frame.cameraPosition[i])
    const sameWorker = previous && previous.updateState && updateState &&
      previous.updateState.workerGeneration === updateState.workerGeneration
    const sameGeometry = sameWorker && previous.updateState.modelRevision === updateState.modelRevision &&
      previous.draws.length === draws.length &&
      previous.draws.every((draw, i) => draw.resourceId === draws[i].resourceId && draw.flags === draws[i].flags)
    const planningSignature = JSON.stringify(Object.assign({}, this.imageryPlanningOptions(), {admissionRevision: undefined}))
    const retainPlan = !imageryPlan && sameCamera && sameWorker && previous.imageryPlan &&
      !previous.imageryPlan.quality.provisional &&
      this.plannedCameraVersion === this.cameraVersion &&
      previous.planningSignature === planningSignature
    if (sameCamera && sameGeometry && this.plannedCameraVersion === this.cameraVersion &&
        previous.planningSignature === planningSignature) {
      this.enqueueGeometry(draws, outputs)
      this.updateGeometryPins()
      previous.frame = frame
      previous.selectionFrame = selectionFrame
      previous.selectionCurrent = selectionCurrent
      previous.updateState = updateState
      previous.replacementPlan = replacementPlan
      // Mesh identity does not imply imagery identity. A background planner can
      // finish refinement on this same cut while terrain I/O is stalled.
      const samePlan = imageryPlan === previous.imageryPlan || (imageryPlan &&
        previous.imageryPlan && imageryPlan.revision !== undefined &&
        imageryPlan.revision === previous.imageryPlan.revision)
      if (imageryPlan && !samePlan) {
        this.setImageryPlan(frame.sequence, imageryPlan, measurements || [])
      }
      this.requestRender()
      return
    }
    const knownMeasurements = sameCamera && sameWorker && this.plannedCameraVersion === this.cameraVersion
      ? new Map(previous.workerMeasurements || []) : new Map()
    ;(measurements || []).forEach(m => knownMeasurements.set(m.resourceId, m))
    const currentIds = new Set(draws.map(draw => draw.resourceId))
    for(const id of knownMeasurements.keys()) if(!currentIds.has(id)) knownMeasurements.delete(id)
    // Model identity owns geometry/visibility invalidation. Only a changed
    // projection or eye position invalidates the displayed camera epoch.
    if (!sameCamera) this.cameraVersion += 1
    this.current = { frame, selectionFrame, selectionCurrent, draws, meshResources, indices, updateState, imageryPlan, planningSignature,
      replacementPlan, workerMeasurements: knownMeasurements }
    let startedAt = monotonicNow()
    this.enqueueGeometry(draws, outputs)
    this.updateGeometryPins()
    recordTiming(this.performanceStats.geometryPrepare, monotonicNow() - startedAt)
    startedAt = monotonicNow()
    if (retainPlan) {
      // Keep same-camera downloads alive through terrain publications. Filter
      // the cut by immutable resources; new models still need measurement.
      this.setImageryPlan(frame.sequence, previous.imageryPlan,
        Array.from((previous.workerMeasurements || new Map()).values()))
    } else this.rebuildImageryDraws()
    recordTiming(this.performanceStats.imageryRebuild, monotonicNow() - startedAt)
    this.requestRender()
  }

  setCameraFrame(snapshot) {
    invariant(this.current && snapshot && snapshot.cameraPosition &&
      snapshot.projectionView, 'Renderer camera snapshot is incomplete')
    this.cameraVersion += 1
    this.partitionPublication.clear()
    this.current.selectionCurrent = false
    this.measurements.clear()
    this.current.frame = Object.assign({}, this.current.frame, {
      cameraPosition: snapshot.cameraPosition.slice(),
      projectionView: new Float64Array(snapshot.projectionView)
    })
    this.projectionContext = surfacePlan.projectionContext(this.current.frame, {
      width: this.canvas.width, height: this.canvas.height,
      devicePixelRatio: this.options.devicePixelRatio || 1
    }, invertMatrix4(this.current.frame.projectionView))
    this.syncPartitionDemand()
    this.requestRender()
  }

  setOverlays(overlays) {
    const value = overlays || {}
    this.overlays = {
      points: Array.isArray(value.points) ? value.points.slice() : [],
      route: value.route || null
    }
    this.requestRender()
  }

  requestRender() {
    this.renderRequested = true
    this.requestRenderCallback()
  }

  requestResources() {
    this.resourcesRequested = true
    this.requestRenderCallback()
  }

  render(force = true) {
    if (!this.gl || this.paused || this.checkContextLoss() || !this.current) return null
    if (force) this.renderRequested = true
    const startedAt = monotonicNow()
    if (this.resourceAdmissionDirty) {
      this.resourceAdmissionDirty = false
      this.textures.advance()
    }
    // CPU preparation does not depend on a previous GPU receipt. Its own
    // active/ready slots and output credit bound work ahead of the upload lane.
    if (this.resourcesRequested) {
      this.textures.prepareUploads()
      if (!this.heldCandidate) this.pumpPartitionRequests()
    }
    if (this.pendingSubmission) {
      const batch = this.pendingSubmission
      const uploaded = batch.items.length > 0
      try {
        if (!batch.poll()) { this.requestRenderCallback(); return null }
        recordTiming(this.performanceStats[batch.drawn ? 'drawSubmissionWait' : 'resourceSubmissionWait'],
          monotonicNow() - batch.startedAt)
        batch.commit()
      } catch (error) {
        batch.cancel(this.checkContextLoss())
        this.surfaceCommands.clear()
        this.onDiagnostic('webgl_allocation_failed', {message: error.message, error: error.glError})
      }
      this.pendingSubmission = null
      if (uploaded) {
        this.ensureCurrentGeometryQueued()
        this.textures.advance()
      }
    }
    // Uploaded geometry is preparation, not necessarily a changed display.
    // Evaluate complete boundary groups (and start their required partitions)
    // without putting another draw of the old cut ahead of every upload batch.
    if (this.geometryPublicationPending) {
      this.geometryPublicationPending = false
      const previous = this.displaySurface
      this.promoteCurrentSurfaceIfReady()
      const surface = this.localReplacementSurface()
      const geometryChanged = previous !== this.displaySurface || surface && surface.current !== this.lastSubmittedSurface
      if (geometryChanged) this.renderRequested = true
      if (this.partitionPublication.advance()) this.renderRequested = true
    }
    if (!this.renderRequested) {
      if (this.resourcesRequested) this.updateGpuResources()
      return null
    }
    // Coalesce resource-only changes for at most one display interval. Uploads
    // can complete several local groups without each group putting another
    // full terrain draw ahead of the remaining uploads. A waiting mesh handoff
    // and running fades share this bounded window: neither may block uploads
    // needed to finish that handoff or transition. Same-camera geometry groups
    // share this interval too; their readiness alone is not urgent input. A
    // real camera change or explicit redraw keeps priority. If uploads cannot
    // advance, submit the ready display now so its old owners can retire.
    if (!force && this.asyncGpu && this.resourcesRequested &&
        this.presentedCameraVersion === this.cameraVersion) {
      if (this.resourcePresentationDeadline === undefined) this.resourcePresentationDeadline = startedAt + 16
      if (monotonicNow() < this.resourcePresentationDeadline) {
        this.updateGpuResources()
        if (this.pendingSubmission) return null
      }
    }
    this.resourcePresentationDeadline = undefined
    this.renderRequested = false
    try {
      if (!this.asyncGpu) this.updateGpuResources()
      const result = this.renderSurface(force)
      // A frame with no uploads still consumes GPU time. Bound both kinds of
      // work so a later resource fence cannot inherit an unbounded draw queue.
      if (this.asyncGpu && !this.contextLost) this.updateGpuResources(this.surfaceDrawn)
      return this.surfaceDrawn ? result : null
    } finally { this.recordRender(startedAt) }
  }

  updateGpuResources(drawn = false) {
    this.resourcesRequested = false
    const uploadDeadline = monotonicNow() + (this.options.uploadBudgetMs || 6)
    const batch = new GlSubmission(this.gl, elapsed =>
      recordTiming(this.performanceStats.allocationValidation, elapsed),
      new UploadBudget(this.options.uploadBudgetBytes, this.options.uploadBudgetObjects))
    this.uploadBatch = batch
    let uploaded = false
    try {
      const stages = [() => this.stageAuxiliaryResources(), () => !this.heldCandidate && this.processUploads(uploadDeadline),
        () => !this.heldCandidate && this.processPartitionUploads(uploadDeadline), () => this.textures.processUploads(uploadDeadline)]
      const first = this.uploadPhase || 0
      this.uploadPhase = (first + 1) % stages.length
      for (let index = 0; index < stages.length && monotonicNow() < uploadDeadline; ++index) {
        stages[(first + index) % stages.length]()
      }
      uploaded = batch.items.length > 0
      this.lastUploadBudget = Object.assign({}, batch.budget)
      if (this.asyncGpu && batch.defer(drawn)) {
        this.pendingSubmission = batch
        uploaded = false
        this.requestRenderCallback()
      } else batch.commit()
    } catch (error) {
      batch.cancel()
      this.surfaceCommands.clear()
      uploaded = false
      // Failed allocations remain queued, never resident. Retain the display
      // cut; later resource/budget changes may retry the pending candidate.
      this.onDiagnostic('webgl_allocation_failed', {message: error.message, error: error.glError})
    } finally { this.uploadBatch = null }
    this.ensureCurrentGeometryQueued()
    if (uploaded) this.textures.advance()
  }

  stageAuxiliaryResources() {
    const gl = this.gl, indices = this.current.indices
    if (indices !== this.uploadedIndices && (!this.preparedIndices || this.preparedIndices.source !== indices)) {
      this.stageResources('indices', {bytes: indices.byteLength, objects: 1}, resources => resources.buffer(gl.ELEMENT_ARRAY_BUFFER, indices), buffer => {
        if (!this.current || this.current.indices !== indices) return false
        if (this.preparedIndices) gl.deleteBuffer(this.preparedIndices.buffer)
        this.preparedIndices = {source: indices, buffer}
      })
    }
    if (this.atmosphereProgram && this.uploadedAtmosphere !== this.atmosphere) {
      const value = this.atmosphere
      this.createAtmosphereTexture(value, texture => {
        if (value !== this.atmosphere) return false
        gl.deleteTexture(this.atmosphereTexture)
        this.atmosphereTexture = texture; this.uploadedAtmosphere = value
      })
    }
    this.prepareOverlays(this.current.frame.cameraPosition)
  }

  renderSurface(force = true) { return drawSurface(this, force) }

  submitDraws(surface) {
    if (this.renderedSurface === surface) return
    this.renderedSurface = surface
    this.updateMeshHolds()
    if (this.options.onDrawsSubmitted) this.options.onDrawsSubmitted(surface)
  }

  recordRender(startedAt) {
    const now = monotonicNow()
    recordTiming(this.performanceStats.render, now - startedAt)
    if (!this.surfaceDrawn) return
    if (this.performanceStats.lastFrameAt > 0) {
      const interval = now - this.performanceStats.lastFrameAt
      if (interval > 0 && interval <= 250) {
        const previous = this.performanceStats.frameIntervalMs
        this.performanceStats.frameIntervalMs = previous > 0
          ? previous * 0.85 + interval * 0.15 : interval
        this.performanceStats.framesPerSecond =
          1000 / this.performanceStats.frameIntervalMs
      } else if (interval > 250) {
        this.performanceStats.frameIntervalMs = 0
        this.performanceStats.framesPerSecond = 0
      }
    }
    this.performanceStats.lastFrameAt = now
  }

  renderAtmosphere(projectionView, cameraPosition) { return renderAtmosphere(this, projectionView, cameraPosition) }

  prepareOverlays(cameraPosition) {
    const gl = this.gl
    if (!this.overlays || (!this.overlays.points.length &&
      !(this.overlays.route && this.overlays.route.worlds.length))) {
      return
    }
    const route = this.overlays.route
    const routeCount = route && route.worlds.length >= 2 ? route.worlds.length : 0
    if (!this.overlayData || this.overlayData.source !== this.overlays ||
        cameraPosition.some((value, i) => value !== this.overlayData.camera[i])) {
      const worlds = (routeCount ? route.worlds : []).concat(this.overlays.points.map(point => point.world))
      const values = new Float32Array(worlds.length * 3)
      worlds.forEach((world, index) => {
        for (let axis = 0; axis < 3; ++axis) values[index * 3 + axis] = world[axis] - cameraPosition[axis]
      })
      const source = this.overlays, camera = Array.from(cameraPosition)
      try {
        this.stageResources('overlays', {bytes: values.byteLength, objects: 1}, resources => resources.buffer(gl.ARRAY_BUFFER, values), next => {
          if (this.overlays !== source) return false
          if (this.overlayBuffer) gl.deleteBuffer(this.overlayBuffer)
          this.overlayBuffer = next
          this.overlayData = {source, camera}
        })
      } catch (error) {
        this.onDiagnostic('webgl_allocation_failed', {message: error.message, error: error.glError})
      }
    }
  }

  renderOverlays(projectionView, cameraPosition) { return renderOverlays(this, projectionView, cameraPosition) }

  prepareMeshOutputs(packet) {
    if (!this.options.createPreparedPartitionTask || this.mode !== 'texture' || !this.displaySurface ||
        !this.presentation.cells.size) return null
    const shown = new Set(this.displaySurface.current.draws.map(geometryKey))
    if (packet.draws.every(draw => shown.has(geometryKey(draw)))) return null
    if (this.meshOutputPlan) this.meshOutputPlan.release()
    return this.meshOutputPlan = new MeshOutputPlan(this, packet, geometryKey)
  }

  reserveMeshOutputs(packet, producerBytes) {
    if (this.destroyed || this.paused || this.contextLost) return null
    const generation = this.partitionGeneration
    const outputs = this.geometry.reserveBatch(new Map(packet.draws.map(draw =>
      [geometryKey(draw), draw.vertexCount * 20])), producerBytes, 'mesh-transfer')
    if (!outputs) return null
    const valid = outputs.valid
    outputs.valid = () => !this.destroyed && !this.contextLost &&
      generation === this.partitionGeneration && valid()
    return outputs
  }

  enqueueGeometry(draws, outputs) {
    const wanted = new Set()
    const queued = new Map(this.uploadQueue.map(item => [item.key, item]))
    const additions = []
    for (let index = 0; index < draws.length; ++index) {
      const draw = draws[index]
      const key = geometryKey(draw)
      draw.geometryKey = key
      wanted.add(key)
      const reservation = outputs && outputs.take(key)
      if (queued.has(key) && reservation) queued.get(key).reservation = reservation
      if (this.geometry.has(key) || queued.has(key) || this.geometry.reservations.has(key) && !reservation) {
        if (reservation && !queued.has(key)) reservation.cancel()
        continue
      }
      const resource = this.current.meshResources.get(draw.resourceId)
      invariant(resource, 'Mesh resource is unavailable')
      const localPositions = resource.positions, localUv = resource.textureUv
      const model = resource.model || surfacePlan.prepareSurface(localPositions, localUv,
        this.current.indices, draw.firstIndex, draw.indexCount)
      const item = { key, resourceId: draw.resourceId, resource, positions: localPositions, uv: localUv, model, reservation }
      additions.push(item)
      queued.set(key, item)
    }
    this.uploadQueue = this.uploadQueue.filter(item => {
      if (wanted.has(item.key)) return true
      if (item.reservation) item.reservation.cancel()
      item.releaseMesh()
      return false
    })
    additions.forEach(item => { item.releaseMesh = holdMeshes([item.resource]) })
    this.uploadQueue.push(...additions)
  }

  clearGeometryUploads() {
    this.uploadQueue.forEach(item => {
      if (item.reservation) item.reservation.cancel()
      item.releaseMesh()
    })
    this.uploadQueue = []
  }

  processUploads(uploadDeadline) {
    this.geometryBudgetLimited = false
    const deadline = uploadDeadline === undefined
      ? monotonicNow() + (this.options.uploadBudgetMs || 6) : uploadDeadline
    while (this.uploadQueue.length && monotonicNow() <= deadline) {
      const item = this.uploadQueue.shift()
      if (this.geometry.has(item.key)) {
        if (item.reservation) item.reservation.cancel()
        item.releaseMesh()
        continue
      }
      const bytes = item.positions.byteLength + item.uv.byteLength
      const work = this.uploadBatch && this.uploadBatch.budget
      if (work && !work.fits(bytes, 2)) {
        ++work.deferred
        this.uploadQueue.unshift(item)
        break
      }
      const reservation = item.reservation && item.reservation.valid() ? item.reservation
        : this.geometry.reserve(item.key, bytes)
      if (!reservation) {
        this.uploadQueue.unshift(item)
        this.geometryBudgetLimited = true
        break
      }
      item.reservation = reservation
      const gl = this.gl
      const asset = {
        key: item.key,
        resource: item.resource,
        releaseMesh: item.releaseMesh,
        positionBuffer: null,
        uvBuffer: null,
        positions: item.positions,
        uv: item.uv,
        model: item.model,
        resourceId: item.resourceId || null,
        partitions: new Map()
      }
      const accepted = this.stageResources('geometry', {bytes, objects: 2}, resources => ({
          positionBuffer: resources.buffer(gl.ARRAY_BUFFER, item.positions),
          uvBuffer: resources.buffer(gl.ARRAY_BUFFER, item.uv)
        }), buffers => {
        Object.assign(asset, buffers)
        asset.releaseMesh.ownedBy(reservation.lease)
        const committed = reservation.commit(asset)
        if (committed) {
          this.geometryPublicationPending = true
          this.requestResources()
          this.resourceLedger.available()
        }
        if (!committed) asset.releaseMesh()
        return committed
      }, () => {
        asset.releaseMesh.ownedBy(null)
        if (!this.contextLost && !this.destroyed && reservation.valid() && this.currentGeometryKeys().has(item.key)) {
          this.uploadQueue.unshift(item)
        } else { reservation.cancel(); asset.releaseMesh() }
      }, false)
      if (!accepted) break
    }
    if (!this.uploadBatch) this.ensureCurrentGeometryQueued()
    if (this.uploadQueue.length && !this.geometryBudgetLimited) {
      this.requestResources()
    }
  }

  uploadIndexBuffer(indices) {
    if (!this.gl) {
      return
    }
    if (indices === this.uploadedIndices) return
    const next = this.preparedIndices && this.preparedIndices.source === indices ? this.preparedIndices.buffer :
      this.allocateResources('indices', resources => resources.buffer(this.gl.ELEMENT_ARRAY_BUFFER, indices))
    this.preparedIndices = null
    if (this.indexBuffer) this.gl.deleteBuffer(this.indexBuffer)
    this.indexBuffer = next
    this.uploadedIndices = indices
  }

  createFallbackTexture() {
    const gl = this.gl
    return this.allocateResources('fallback texture', resources => resources.texture(() => {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA,
        gl.UNSIGNED_BYTE, new Uint8Array([25, 68, 98, 255]))
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    }))
  }

  createAtmosphereTexture(atmosphere = this.atmosphere, publish) {
    const gl = this.gl
    const build = resources => resources.texture(() => {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA,
        atmosphere.width, atmosphere.height, 0, gl.RGBA,
        gl.UNSIGNED_BYTE, atmosphere.rgba)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    }, atmosphere.rgba.byteLength)
    return publish ? this.stageResources('atmosphere texture', {bytes: atmosphere.rgba.byteLength, objects: 1}, build, publish) :
      this.allocateResources('atmosphere texture', build)
  }

  uploadTexture(image, width, height, publish, cancel) {
    const gl = this.gl
    return this.stageResources('imagery texture', {bytes: textureByteSize(width, height), objects: 1}, resources => resources.texture(() => {
      this.performanceStats.textureUploads += 1
      // Surface-mesh V=0 is north; preserving the source's top row keeps rows aligned.
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
      const mipmapped = isPowerOfTwo(width) && isPowerOfTwo(height)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER,
        mipmapped ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      if (mipmapped) {
        gl.generateMipmap(gl.TEXTURE_2D)
      }
    }, textureByteSize(width, height)), publish, cancel, false)
  }

  contextWasLost(event) {
    if (event && typeof event.preventDefault === 'function') {
      event.preventDefault()
    }
    if (this.contextLost) return
    this.contextLost = true
    this.surfaceCommands.clear()
    if (this.visibility) this.visibility.destroy(true)
    this.visibility = null
    this.submitDraws(null)
    if (this.pendingSubmission) this.pendingSubmission.cancel(true)
    this.pendingSubmission = null
    this.preparedIndices = null
    this.clearReplacement()
    this.partitionGeneration += 1
    this.clearPartitionWork()
    this.onContextChange({ lost: true })
  }

  contextWasRestored() {
    try {
      // The browser already destroyed these handles. Clearing CPU ownership
      // must not pass handles from the lost generation into the new context.
      this.geometry.clear()
      this.contextLost = false
      this.partitionBudgetLimited = false
      this.geometryBudgetLimited = false
      this.clearGeometryUploads()
      this.displaySurface = null
      // GPU handles are lost, but the pinned image content and presentation
      // history are still valid. Release that history after uploads and the
      // corresponding partitions have been rebuilt and submitted.
      this.restoringPresentation = this.presentedTextures.size > 0
      this.presentedCameraVersion = -1
      this.initialize()
      this.textures.restoreContext()
      if (this.current) {
        this.enqueueGeometry(this.current.draws)
        this.updateGeometryPins()
      }
      this.onContextChange({ lost: false })
      this.requestRender()
    } catch (error) {
      this.contextLost = true
      this.onDiagnostic('webgl_context_restore_failed', {
        message: error.message || String(error)
      })
    }
  }

  disposeGeometry(value) {
    if (value && value.releaseMesh) value.releaseMesh()
    if (!value || !this.gl) {
      return
    }
    this.releasePartitions(value)
    if (value.positionBuffer && !this.contextLost) {
      this.gl.deleteBuffer(value.positionBuffer)
    }
    if (value.uvBuffer && !this.contextLost) {
      this.gl.deleteBuffer(value.uvBuffer)
    }
  }

  destroy() {
    this.surfaceCommands.clear()
    if (this.visibility) this.visibility.destroy(this.contextLost)
    this.visibility = null
    this.heldCandidate = null
    this.destroyed = true
    if (this.releaseMemoryListener) this.releaseMemoryListener()
    if (this.pendingSubmission) this.pendingSubmission.cancel(this.contextLost)
    this.pendingSubmission = null
    if (this.preparedIndices && !this.contextLost) this.gl.deleteBuffer(this.preparedIndices.buffer)
    this.preparedIndices = null
    this.clearReplacement()
    this.lastSubmittedSurface = null
    this.renderedSurface = null
    if (this.presentation) this.presentation.clear()
    this.partitionGeneration += 1
    this.clearPartitionWork()
    this.textures.destroy()
    this.geometry.clear()
    this.meshHolds.forEach(release => release())
    this.meshHolds.clear()
    this.clearGeometryUploads()
    if (this.canvas && typeof this.canvas.removeEventListener === 'function') {
      this.canvas.removeEventListener('webglcontextlost', this.handleContextLost)
      this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored)
    }
    if (this.gl) {
      if (this.indexBuffer) {
        this.gl.deleteBuffer(this.indexBuffer)
      }
      if (this.overlayBuffer) {
        this.gl.deleteBuffer(this.overlayBuffer)
      }
      if (this.atmosphereBuffer) {
        this.gl.deleteBuffer(this.atmosphereBuffer)
      }
      if (this.atmosphereTexture) {
        this.gl.deleteTexture(this.atmosphereTexture)
      }
      if (this.atmosphereProgram) {
        this.gl.deleteProgram(this.atmosphereProgram)
      }
      if (this.fallbackTexture) {
        this.gl.deleteTexture(this.fallbackTexture)
      }
      if (this.program) {
        this.gl.deleteProgram(this.program)
      }
      if (this.overlayProgram) {
        this.gl.deleteProgram(this.overlayProgram)
      }
    }
    this.gl = null
  }

  resetTimings() {
    for (const value of Object.values(this.performanceStats)) {
      if (value instanceof TimingSeries) value.reset()
    }
    this.performanceStats.lastFrameAt = 0
  }

  stats(exactTimings = false) { return rendererStats(this, exactTimings) }

}

module.exports = { TerraWebGlRenderer, geometryKey }
