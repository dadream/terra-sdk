const loader = require('./terra_wasm')
const common = require('./terra_globe_common')
const surfacePlan = require('./terra_surface_plan')
const { MeshFrames } = require('./terra_mesh_frames')
const { planImageryFrontier } = require('./terra_imagery_frontier')
const { parentTextureTile, textureCellTransform } = require('./terra_texture_tiles')

function exportMeasurements(measured) {
  return Array.from(measured, ([resourceId, m]) => ({resourceId,
    pixelsPerUv: m.pixelsPerUv, visible: m.visible, centerDistance: m.centerDistance,
    regions: m.regions, bounds: m.bounds}))
}

function measurementPreview(draws, measured, options) {
  const tiles = new Set(), result = [], target = options.targetPixelError || 1.25
  draws.forEach(draw => {
    const m = measured.get(draw.resourceId)
    if (!m || !m.visible) return
    let tile = draw.texture
    const delta = Math.ceil(Math.log2(m.pixelsPerUv / ((options.descriptor.tile_size || 256) * target)))
    const level = Number.isFinite(delta) ? Math.max(0, tile.level + Math.min(0, delta)) : tile.level
    while (tile.level > level) tile = parentTextureTile(tile)
    const key = common.textureKeyString(tile)
    if (!tiles.has(key) && tiles.size >= (options.maximumTextures || 214)) return
    tiles.add(key)
    const t = textureCellTransform(draw.texture, tile)
    result.push(Object.assign({}, draw, {texture: tile, sourceTexture: draw.texture,
      imageryCellScale: t.scale, imageryCellOffsetX: t.offsetX, imageryCellOffsetY: t.offsetY,
      imageryClipCell: false, imageryPriority: m.pixelsPerUv,
      imageryCapacityCoarsened: false}))
  })
  return {draws: result, levels: new Set(), quality: {targetPixelError: target,
    planningComplete: false, measurementPending: true, spatialCut: false,
    measuredMaxPixelError: Infinity, desiredDrawCount: result.length}}
}

class TerrainWorkerHost {
  constructor(options) {
    this.options = options || {}
    this.abi = null
    this.frames = new MeshFrames()
    this.destroyed = false
    this.imageryLevels = new Set()
    this.latestViewRevision = 0
    this.admissionEpoch = 0
    this.imageryPlanRevision = 0
  }

  async handle(message) {
    common.invariant(!this.destroyed, 'Terrain Worker is destroyed')
    if (message.type === 'initialize') {
      common.invariant(!this.abi, 'Terrain Worker is already initialized')
      const module = this.options.abi ? null : await loader.instantiateTerraWasmBytes(message.bytes)
      this.abi = this.options.abi || new (require('./terra_globe_runtime').TerraAbi)(module)
      common.invariant(this.abi.incrementalLayout, 'Terrain Worker requires the incremental ABI')
      return { ready: true }
    }
    common.invariant(this.abi, 'Terrain Worker is not initialized')
    if (message.type === 'step') {
      this.checkView(message)
      const previousCandidate = this.frames.candidate
      try {
        this.abi.setViewport(message.viewport.width, message.viewport.height, message.viewport.fovRadians)
        if (message.camera.longitudeDegrees !== undefined) {
          this.abi.setGlobeTarget(message.camera.longitudeDegrees, message.camera.latitudeDegrees)
        } else {
          this.abi.setPlanarTarget(message.camera.x, message.camera.y)
        }
        this.abi.setCamera(message.camera)
        let result = this.frames.read(this.abi, message.threshold, message.budget)
        // A retained cut is valid fallback, but is not a new visible selection.
        // Finish a bounded number of priority batches before paying for imagery
        // measurement and GPU publication. Yield between every native batch so
        // receipt and latest-camera messages can interrupt this work.
        const batchStarted = Date.now()
        for (let round = 1; round < 8 && Date.now() - batchStarted < 4 &&
          result.updateState.pendingPriorityUpdateCount > 0; ++round) {
          this.frames.discard(result.frame.sequence)
          if (this.yieldWork) await this.yieldWork()
          else await new Promise(resolve => setTimeout(resolve, 0))
          this.checkView(message)
          result = this.frames.read(this.abi, message.threshold, message.budget)
        }
        const displayed = this.frames.presented
        // Priority-only work can continue in the background without another GPU
        // receipt for the same content and camera. Keep each native batch bounded
        // and stop as soon as a new mesh, view, or request needs publication.
        for (let round = 1; round < 8 && Date.now() - batchStarted < 4 && displayed && result.updateState.budgetExhausted &&
          !result.frame.requestCount && result.updateState.meshRevision === displayed.updateState.meshRevision &&
          result.frame.projectionView.every((v, i) => v === displayed.frame.projectionView[i]) &&
          result.frame.cameraPosition.every((v, i) => v === displayed.frame.cameraPosition[i]); ++round) {
          this.frames.discard(result.frame.sequence)
          if (this.yieldWork) await this.yieldWork()
          else await new Promise(resolve => setTimeout(resolve, 0))
          this.checkView(message)
          result = this.frames.read(this.abi, message.threshold, message.budget)
        }
        const resident = new Set(message.residentIds)
        const additions = []
        const prepared = new Set()
        let started = Date.now()
        for (const draw of result.draws) {
          draw.workerGeneration = message.generation || 0
          draw.geometryKey = `mesh:${message.generation || 0}:${draw.resourceId}`
          if (prepared.has(draw.resourceId)) continue
          prepared.add(draw.resourceId)
          const resource = result.resources.get(draw.resourceId)
          if (!resource.model) resource.model = surfacePlan.prepareSurface(resource.positions,
            resource.textureUv, result.indices, draw.firstIndex, draw.indexCount)
          // One transfer per new content ID. The host retains its CPU resource for
          // background measurement and partitioning; the receiver owns the copy.
          if (!resident.has(draw.resourceId)) additions.push({ resourceId: draw.resourceId,
            positions: resource.positions.slice(), textureUv: resource.textureUv.slice(),
            model: { blocks: resource.model.blocks, bounds: resource.model.bounds, hull: resource.model.hull } })
          if (Date.now() - started >= 4) {
            if (this.yieldWork) await this.yieldWork()
            else await new Promise(resolve => setTimeout(resolve, 0))
            this.checkView(message)
            started = Date.now()
          }
        }
        const frame = Object.assign({}, result.frame, {
          projectionView: result.frame.projectionView.slice(), cameraPosition: result.frame.cameraPosition.slice() })
        // Publish terrain and its I/O immediately. Imagery has its own bounded
        // continuation and must not hold up a display receipt or data request.
        return { frame, draws: result.draws, updateState: result.updateState,
          requests: this.abi.getRequests(), additions,
          indices: message.needsIndices ? result.indices.slice() : null,
          memoryBytes: this.abi.memoryBytes() }
      } catch (error) {
        if (!previousCandidate) this.discardFailedStep()
        throw error
      }
    }
    if (message.type === 'imagery') {
      const result = this.frames.candidate || this.frames.presented
      common.invariant(result && result.frame.sequence === message.sequence, 'Stale Worker imagery frame')
      if (!this.imageryJob) this.checkView(message)
      if (this.latestView && this.latestView.snapshot) message = Object.assign({}, message,
        this.latestView, {type: 'imagery', viewRevision: this.latestView.revision})
      const range = Math.max(1, (Number(message.camera.distance) || 0) -
        (Number(this.manifest && this.manifest.radius) || 0))
      const scale = range * Math.tan((message.viewport.fovRadians || Math.PI / 3) / 2) /
        Math.max(1, message.viewport.height)
      const previous = this.imageryJob
      const scaleChanged = previous && (scale >= previous.scale * 4 || scale <= previous.scale / 4)
      // Keep useful work through small movements, but do not finish a near-ground
      // snapshot after a scale jump. CPU models, partitions and native history
      // remain reusable; only the obsolete camera-dependent work is retired.
      if (previous && (JSON.stringify(previous.message.imagery.descriptor) !== JSON.stringify(message.imagery.descriptor) ||
          previous.viewRevision !== message.viewRevision && scaleChanged)) {
        this.clearPlanning()
      }
      if (!this.imageryJob) {
        this.checkView(message)
        // Finish one bounded snapshot across pointer changes and terrain
        // publications. Its immutable resources live only until this job ends.
        this.imageryJob = {
          result: Object.assign({}, result, {frame: Object.assign({}, result.frame, message.snapshot)}),
          message: Object.assign({}, message, {viewRevision: undefined}),
          viewRevision: message.viewRevision, scale, started: Date.now(),
          coarsening: scale > (this.imageryScale || scale) * 2
        }
        this.imageryScale = scale
      }
      const job = this.imageryJob
      if (this.measurementJob && job.result.updateState.meshRevision !== result.updateState.meshRevision) {
        // Keep the camera epoch and completed per-resource measurements, but
        // follow the latest topology instead of finishing retired patches.
        job.result = Object.assign({}, result, {frame: Object.assign({}, result.frame, job.message.snapshot)})
      }
      try {
        const plan = await this.planImagery(job.result, job.message)
        if (plan.imageryPlan && plan.imageryPlan.quality.planningComplete === false) plan.continuation = true
        if (!plan.pending && !plan.continuation) this.imageryJob = null
        if (plan.imageryPlan) plan.imageryPlan.quality.coarsening = job.coarsening
        return Object.assign({sequence: message.sequence, viewRevision: job.viewRevision,
          cameraPlanAgeMs: Date.now() - job.started,
          meshRevision: job.result.updateState.meshRevision}, plan, plan.pending ? {
          progress: this.measurementJob ? {stage: this.measurementJob.boundsIndex < this.measurementJob.draws.length
            ? 'coverage' : 'measurement', index: this.measurementJob.boundsIndex < this.measurementJob.draws.length
            ? this.measurementJob.boundsIndex : this.measurementJob.index,
            measured: this.measurementJob.measured.size} : {stage: 'partition-budget'}
        } : null)
      } catch (error) { this.imageryJob = null; throw error }
    }
    if (message.type === 'present') {
      common.invariant(this.frames.candidate &&
        this.frames.candidate.frame.sequence === message.sequence, 'Stale Worker frame receipt')
      this.abi.presentFrame(message.sequence)
      this.frames.present(message.sequence)
      return true
    }
    if (message.type === 'partition') {
      const resource = this.frames.resources.get(message.resourceId)
      // A receipt may retire this CPU resource before its queued partition
      // request arrives. The renderer still owns the immutable display model.
      if (!resource || !resource.model) return null
      return surfacePlan.partitionSurfaceAsync(resource.model, message.cells, async () => {
        if (this.yieldWork) await this.yieldWork()
      })
    }
    if (message.type === 'discard') {
      if (this.planSequence === message.sequence && !this.imageryJob) this.clearPlanning()
      return this.frames.discard(message.sequence)
    }
    if (message.type === 'call') {
      const allowed = ['loadManifest', 'setPlanarLevel', 'submitRecord', 'failRecord',
        'noDataRecord', 'retryRecord', 'computeAtmosphere']
      common.invariant(allowed.includes(message.method), 'Unsupported Worker method')
      if (message.method === 'loadManifest') {
        this.manifest = message.args[0]
        this.imageryScale = null
        this.frames.clear(); this.imageryLevels.clear(); this.clearPlanning()
        this.admissionSignature = null
      }
      return this.abi[message.method](...message.args)
    }
    if (message.type === 'destroy') {
      this.frames.clear()
      this.clearPlanning()
      this.abi.destroy()
      this.destroyed = true
      return true
    }
    throw new Error('Unsupported terrain Worker message')
  }

  checkView(message) {
    if (message.viewRevision !== undefined && message.viewRevision < this.latestViewRevision) {
      const error = new Error('Superseded Worker view')
      error.superseded = true
      throw error
    }
  }

  async planImagery(result, message) {
    const sliceStarted = Date.now()
    let imageryPlan = null, measurements = []
    this.checkView(message)
    const yieldWork = async () => {
      if (this.yieldWork) await this.yieldWork()
      else await new Promise(resolve => setTimeout(resolve, 0))
      this.checkView(message)
    }
    const imagery = message.imagery
    const signature = JSON.stringify([result.updateState.meshRevision, message.camera, message.viewport,
      imagery && [imagery.descriptor, imagery.devicePixelRatio, imagery.maximumTextures,
        imagery.maximumDraws, imagery.targetPixelError, imagery.resetHistory, imagery.terrainBound]])
    if (message.imagery && !message.imagery.terrainBound) {
      const same = signature === this.planningSignature
      const admissionSignature = JSON.stringify([signature, message.imagery])
      const admissionChanged = admissionSignature !== this.admissionSignature
      if (same && !admissionChanged && this.lastImageryPlan && this.lastImageryPlan.quality.planningComplete !== false) {
        this.planSequence = result.frame.sequence
        return { imageryPlan: this.lastImageryPlan, measurements: this.lastMeasurements }
      }
      const descriptor = message.imagery.descriptor
      let sourceDraws = this.imagerySourceDraws, measured = this.imageryMeasurements
      const measurementSignature = JSON.stringify([message.camera,
        message.viewport, descriptor, message.imagery.devicePixelRatio])
      if (this.measurementJob || measurementSignature !== this.measurementSignature ||
          result.updateState.meshRevision !== this.measurementMeshRevision) {
        const jobSignature = measurementSignature
        if (!this.measurementJob || this.measurementJob.signature !== jobSignature) {
          if (this.measurementJob && this.measurementJob.work) this.measurementJob.work.return()
          measured = measurementSignature === this.measurementSignature && measured ? measured : new Map()
          this.measurementJob = { signature: jobSignature, index: 0, measured,
            bounds: new Map(), boundsIndex: 0,
            context: surfacePlan.projectionContext(result.frame,
              Object.assign({}, message.viewport, { devicePixelRatio: message.imagery.devicePixelRatio }),
              require('./terra_webgl_renderer').invertMatrix4(result.frame.projectionView)) }
          this.imageryMeasurements = measured
          this.measurementSignature = measurementSignature
        }
        const job = this.measurementJob
        measured = job.measured
        // Immutable content IDs keep their measured surface when another patch
        // refines. Retain only resources still owned by the two display cuts.
        for (const id of measured.keys()) if (!result.resources.has(id)) measured.delete(id)
        for (const id of job.bounds.keys()) if (!result.resources.has(id)) job.bounds.delete(id)
        if (!job.draws || job.meshRevision !== result.updateState.meshRevision) {
          job.index = 0
          job.boundsIndex = 0
          job.meshRevision = result.updateState.meshRevision
          job.draws = result.draws.filter(draw => !(draw.flags & 1)).map(draw =>
            Object.assign({}, draw, {texture: Object.assign({}, draw.texture,
              {matrix: draw.texture.level + descriptor.matrix_level_offset})}))
          const active = job.draws.findIndex(draw => draw.resourceId === job.resourceId)
          if (job.work && active < 0) {job.work.return(); job.work = null}
          else if (job.work) job.draws.unshift(job.draws.splice(active, 1)[0])
          if (job.boundsWork && !job.draws.some(draw => draw.resourceId === job.boundsResourceId)) {
            job.boundsWork.return(); job.boundsWork = null
          }
        }
        sourceDraws = job.draws
        // The box/derivative bound never scans triangles. It can safely release
        // oversampled imagery and start coverage I/O before exact measurement.
        while (job.boundsIndex < sourceDraws.length) {
          const draw = sourceDraws[job.boundsIndex]
          if (job.bounds.has(draw.resourceId)) { ++job.boundsIndex; continue }
          const model = result.resources.get(draw.resourceId).model
          if (job.boundsWork && job.boundsResourceId !== draw.resourceId) {
            job.boundsWork.return(); job.boundsWork = null
          }
          if (!job.boundsWork) {
            job.boundsResourceId = draw.resourceId
            job.boundsWork = surfacePlan.surfaceMeasurements(model, draw.origin, job.context, true)
          }
          const next = job.boundsWork.next()
          if (next.done) {
            job.bounds.set(draw.resourceId, Object.assign(next.value, {bounds: model.bounds, model}))
            job.boundsWork = null; ++job.boundsIndex; job.boundsDirty = true
          }
          if (Date.now() - sliceStarted >= 4) break
        }
        if (job.boundsDirty && (job.boundsIndex === sourceDraws.length ||
            job.bounds.size >= (job.boundsPublished || 0) + 4)) {
          job.boundsDirty = false; job.boundsPublished = job.bounds.size
          const bounded = new Map([...job.bounds, ...measured])
          const preview = measurementPreview(sourceDraws, bounded, message.imagery)
          preview.revision = ++this.imageryPlanRevision
          return {continuation: true, imageryPlan: preview, measurements: exportMeasurements(bounded)}
        }
        if (job.boundsIndex < sourceDraws.length || Date.now() - sliceStarted >= 4) return {pending: true}
        while (job.index < sourceDraws.length) {
          const draw = sourceDraws[job.index]
          if (measured.has(draw.resourceId)) { ++job.index; continue }
          const model = result.resources.get(draw.resourceId).model
          if (!job.work) {
            job.resourceId = draw.resourceId
            job.work = surfacePlan.surfaceMeasurements(model, draw.origin, job.context)
          }
          const next = job.work.next()
          if (next.done) {
            measured.set(draw.resourceId, Object.assign(next.value, { bounds: model.bounds, model }))
            job.work = null; ++job.index
          }
          if (Date.now() - sliceStarted >= 4) {
            if (measured.size >= (job.publishedCount || 0) + 4) {
              const preview = measurementPreview(sourceDraws, measured, message.imagery)
              job.publishedCount = measured.size
              if (preview.draws.length) {
                preview.revision = ++this.imageryPlanRevision
                return {continuation: true, imageryPlan: preview, measurements: exportMeasurements(measured)}
              }
            }
            return {pending: true}
          }
        }
        this.measurementJob = null
        this.imagerySourceDraws = sourceDraws
        this.imageryMeasurements = measured
        this.measurementSignature = measurementSignature
        this.measurementMeshRevision = result.updateState.meshRevision
      }
      if (admissionChanged) {
        if (this.abi.acceptImagery) this.abi.acceptImagery(null, ++this.admissionEpoch)
        this.admissionSignature = admissionSignature
      }
      const measure = draw => measured.get(draw.resourceId)
      if (this.partitionFit && this.partitionFit.signature !== admissionSignature) {
        this.partitionFit.work.return(); this.partitionFit = null
      }
      imageryPlan = this.partitionFit ? this.partitionFit.plan : this.abi.imageryLayout
        ? await (this.abi.planImageryAsync || this.abi.planImagery).call(this.abi, sourceDraws, measure,
          Object.assign({}, message.imagery, { maximumRounds: 1, continuation: same, yieldWork }))
        : planImageryFrontier(result.frame, sourceDraws, null, null, message.viewport, descriptor,
          Object.assign({}, message.imagery, { previousLevels: this.imageryLevels, measureDraw: measure }))
      if (!this.partitionFit) {
        this.partitionFit = { signature: admissionSignature, plan: imageryPlan,
          work: surfacePlan.fitPartitionSteps(imageryPlan, message.imagery,
            draw => result.resources.get(draw.resourceId).model) }
        // Publish usable demand before the exact partition estimate finishes.
        // Texture and GPU admission remain bounded; only the fitted cut is
        // accepted by the native controller and reported as planning complete.
        return {continuation: true, measurements: exportMeasurements(measured),
          imageryPlan: Object.assign({}, imageryPlan, {revision: ++this.imageryPlanRevision,
            quality: Object.assign({}, imageryPlan.quality, {
              planningComplete: false, partitionBudgetPending: true})})}
      }
      if (Date.now() - sliceStarted >= 4) return { pending: true }
      for (;;) {
        const next = this.partitionFit.work.next()
        if (next.done) { imageryPlan = next.value; this.partitionFit = null; break }
        if (Date.now() - sliceStarted >= 4) return { pending: true }
      }
      this.checkView(message)
      if (imageryPlan.quality.planningComplete !== false && this.abi.acceptImagery) {
        this.abi.acceptImagery(imageryPlan, this.admissionEpoch)
      }
      this.imageryLevels = imageryPlan.levels
      measurements = exportMeasurements(measured)
      this.imagerySourceDraws = sourceDraws
      this.imageryMeasurements = measured
      this.measurementSignature = measurementSignature
      this.measurementMeshRevision = result.updateState.meshRevision
    }
    this.planningSignature = signature
    this.planSequence = result.frame.sequence
    this.lastImageryPlan = imageryPlan
    if (imageryPlan) imageryPlan.revision = ++this.imageryPlanRevision
    this.lastMeasurements = measurements
    return { imageryPlan, measurements }
  }

  discardFailedStep() {
    if (this.frames.candidate) this.frames.discard(this.frames.candidate.frame.sequence)
    // A cancelled terrain publication does not invalidate immutable resources
    // already owned by the independent imagery snapshot.
  }

  clearPlanning() {
    this.imageryJob = null
    if (this.measurementJob && this.measurementJob.work) this.measurementJob.work.return()
    if (this.measurementJob && this.measurementJob.boundsWork) this.measurementJob.boundsWork.return()
    if (this.partitionFit) this.partitionFit.work.return()
    this.measurementJob = null
    this.partitionFit = null
    this.planSequence = null
    this.planningSignature = null
    this.lastImageryPlan = null
    this.lastMeasurements = null
    this.imagerySourceDraws = null
    this.imageryMeasurements = null
    this.measurementSignature = null
  }
}

function transferList(value) {
  const result = []
  const visit = item => {
    if (!item) return
    if (ArrayBuffer.isView(item)) {
      if (!result.includes(item.buffer)) result.push(item.buffer)
    } else if (Array.isArray(item)) item.forEach(visit)
    else if (typeof item === 'object') Object.keys(item).forEach(key => visit(item[key]))
  }
  visit(value)
  return result
}

function install(scope, options) {
  const host = new TerrainWorkerHost(options), controls = [], work = []
  let running = false, draining = false
  const respond = async message => {
    const previousCandidate = host.frames.candidate
    try {
      const value = await host.handle(message)
      scope.postMessage({ id: message.id, value }, transferList(value))
    } catch (error) {
      if (message.type === 'step' && !previousCandidate) host.discardFailedStep()
      scope.postMessage(error.superseded
        ? { id: message.id, value: { superseded: true } }
        : { id: message.id, error: common.redactSensitiveText(error.message || String(error)) })
    }
  }
  const drainControls = async () => {
    if (draining) return
    draining = true
    try {
      const started = Date.now()
      while (controls.length) {
        const urgent = controls.findIndex(m => m.type === 'present' || m.type === 'discard')
        await respond(controls.splice(urgent < 0 ? 0 : urgent, 1)[0])
        if (Date.now() - started >= 4) break
      }
    } finally { draining = false }
  }
  host.yieldWork = async () => {
    await new Promise(resolve => setTimeout(resolve, 0))
    await drainControls()
  }
  const pump = async () => {
    if (running) return
    running = true
    try {
      while (work.length || controls.length) {
        await drainControls()
        if (work.length) {
          const terrain = work.findIndex(m => m.type === 'step')
          const background = work.findIndex(m => m.type !== 'step')
          const index = terrain >= 0 && (!host.backgroundTurn || background < 0) ? terrain :
            background >= 0 ? background : 0
          host.backgroundTurn = work[index].type === 'step'
          await respond(work.splice(index, 1)[0])
        }
      }
    } finally { running = false }
  }
  scope.onmessage = event => {
    const message = event.data
    if (message.type === 'view') {
      host.latestViewRevision = Math.max(host.latestViewRevision, message.revision)
      if (message.revision === host.latestViewRevision) host.latestView = message
      return
    }
    const control = ['present', 'discard'].includes(message.type) ||
      message.type === 'call' && ['submitRecord', 'failRecord', 'noDataRecord', 'retryRecord', 'computeAtmosphere'].includes(message.method)
    ;(control ? controls : work).push(message)
    pump()
  }
}

module.exports = { TerrainWorkerHost, transferList, install }
