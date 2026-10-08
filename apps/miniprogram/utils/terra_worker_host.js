const loader = require('./terra_wasm')
const common = require('./terra_globe_common')
const surfacePlan = require('./terra_surface_plan')
const { MeshFrames } = require('./terra_mesh_frames')
const { planImageryFrontier } = require('./terra_imagery_frontier')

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
        for (let round = 1; round < 8 && result.updateState.pendingPriorityUpdateCount > 0; ++round) {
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
        for (let round = 1; round < 8 && displayed && result.updateState.budgetExhausted &&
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
          draw.geometryKey = `mesh:${draw.resourceId}`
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
        const { imageryPlan, measurements } = await this.planImagery(result, message)
        const frame = Object.assign({}, result.frame, {
          projectionView: result.frame.projectionView.slice(), cameraPosition: result.frame.cameraPosition.slice() })
        return { frame, draws: result.draws, updateState: result.updateState, imageryPlan, measurements,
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
      return Object.assign({ sequence: message.sequence }, await this.planImagery(result, message))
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
      common.invariant(resource && resource.model, 'Partition mesh resource is unavailable')
      return surfacePlan.partitionSurfaceAsync(resource.model, message.cells, this.yieldWork)
    }
    if (message.type === 'discard') {
      if (this.planSequence === message.sequence) this.clearPlanning()
      return this.frames.discard(message.sequence)
    }
    if (message.type === 'call') {
      const allowed = ['loadManifest', 'setPlanarLevel', 'submitRecord', 'failRecord',
        'noDataRecord', 'retryRecord', 'computeAtmosphere']
      common.invariant(allowed.includes(message.method), 'Unsupported Worker method')
      if (message.method === 'loadManifest') {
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
      if (measurementSignature !== this.measurementSignature ||
          result.updateState.meshRevision !== this.measurementMeshRevision) {
        const context = surfacePlan.projectionContext(result.frame,
          Object.assign({}, message.viewport, { devicePixelRatio: message.imagery.devicePixelRatio }),
          require('./terra_webgl_renderer').invertMatrix4(result.frame.projectionView))
        measured = measurementSignature === this.measurementSignature && measured ? measured : new Map()
        // Immutable content IDs keep their measured surface when another patch
        // refines. Retain only resources still owned by the two display cuts.
        for (const id of measured.keys()) if (!this.frames.resources.has(id)) measured.delete(id)
        sourceDraws = result.draws.filter(draw => !(draw.flags & 1)).map(draw =>
          Object.assign({}, draw, { texture: Object.assign({}, draw.texture,
            { matrix: draw.texture.level + descriptor.matrix_level_offset }) }))
        let started = Date.now()
        for (const draw of sourceDraws) {
          if (measured.has(draw.resourceId)) continue
          const model = result.resources.get(draw.resourceId).model
          measured.set(draw.resourceId, Object.assign(
            await surfacePlan.measureSurfaceAsync(model, draw.origin, context, yieldWork), { bounds: model.bounds, model }))
          if (Date.now() - started >= 4) { await yieldWork(); started = Date.now() }
        }
      }
      if (admissionChanged) {
        if (this.abi.acceptImagery) this.abi.acceptImagery(null, ++this.admissionEpoch)
        this.admissionSignature = admissionSignature
      }
      const measure = draw => measured.get(draw.resourceId)
      imageryPlan = this.abi.imageryLayout
        ? await (this.abi.planImageryAsync || this.abi.planImagery).call(this.abi, sourceDraws, measure,
          Object.assign({}, message.imagery, { maximumRounds: 1, continuation: same, yieldWork }))
        : planImageryFrontier(result.frame, sourceDraws, null, null, message.viewport, descriptor,
          Object.assign({}, message.imagery, { previousLevels: this.imageryLevels, measureDraw: measure }))
      imageryPlan = await surfacePlan.fitImageryPartitionBudgetAsync(imageryPlan, message.imagery,
        draw => result.resources.get(draw.resourceId).model, yieldWork)
      this.checkView(message)
      if (imageryPlan.quality.planningComplete !== false && this.abi.acceptImagery) {
        this.abi.acceptImagery(imageryPlan, this.admissionEpoch)
      }
      this.imageryLevels = imageryPlan.levels
      measurements = Array.from(measured, ([resourceId, m]) => ({ resourceId,
        pixelsPerUv: m.pixelsPerUv, visible: m.visible, centerDistance: m.centerDistance,
        regions: m.regions, bounds: m.bounds }))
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
    this.clearPlanning()
  }

  clearPlanning() {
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
    if (draining) {
      // Data and receipts may interrupt a partition batch; a second partition
      // cannot recursively enter the same cache job.
      for (;;) {
        const index = controls.findIndex(m => m.type !== 'partition')
        if (index < 0) return
        await respond(controls.splice(index, 1)[0])
      }
    }
    draining = true
    try {
      while (controls.length) {
        const urgent = controls.findIndex(m => m.type !== 'partition')
        await respond(controls.splice(urgent < 0 ? 0 : urgent, 1)[0])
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
        if (work.length) await respond(work.shift())
      }
    } finally { running = false }
  }
  scope.onmessage = event => {
    const message = event.data
    if (message.type === 'view') {
      host.latestViewRevision = Math.max(host.latestViewRevision, message.revision)
      return
    }
    const control = ['present', 'discard', 'partition'].includes(message.type) ||
      message.type === 'call' && ['submitRecord', 'failRecord', 'noDataRecord', 'retryRecord', 'computeAtmosphere'].includes(message.method)
    ;(control ? controls : work).push(message)
    pump()
  }
}

module.exports = { TerrainWorkerHost, transferList, install }
