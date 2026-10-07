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
      const previousCandidate = this.frames.candidate
      try {
        this.abi.setViewport(message.viewport.width, message.viewport.height, message.viewport.fovRadians)
        if (message.camera.longitudeDegrees !== undefined) {
          this.abi.setGlobeTarget(message.camera.longitudeDegrees, message.camera.latitudeDegrees)
        } else {
          this.abi.setPlanarTarget(message.camera.x, message.camera.y)
        }
        this.abi.setCamera(message.camera)
        const result = this.frames.read(this.abi, message.threshold, message.budget)
        const resident = new Set(message.residentIds)
        const additions = []
        const prepared = new Set()
        result.draws.forEach(draw => {
          draw.geometryKey = `mesh:${draw.resourceId}`
          if (prepared.has(draw.resourceId)) return
          prepared.add(draw.resourceId)
          const resource = result.resources.get(draw.resourceId)
          if (!resource.model) resource.model = surfacePlan.prepareSurface(resource.positions,
            resource.textureUv, result.indices, draw.firstIndex, draw.indexCount)
          if (resident.has(draw.resourceId)) return
          // One transfer per new content ID. The host retains its CPU resource for
          // background measurement and partitioning; the receiver owns the copy.
          additions.push({ resourceId: draw.resourceId,
            positions: resource.positions.slice(), textureUv: resource.textureUv.slice(),
            model: { blocks: resource.model.blocks, bounds: resource.model.bounds, hull: resource.model.hull } })
        })
        let imageryPlan = null
        let measurements = []
        const planningSignature = JSON.stringify([result.updateState.meshRevision,
          message.camera, message.viewport, message.imagery])
        if (message.imagery && !message.imagery.terrainBound &&
            planningSignature === this.planningSignature) {
          imageryPlan = this.lastImageryPlan
          measurements = this.lastMeasurements
        } else if (message.imagery && !message.imagery.terrainBound) {
          const descriptor = message.imagery.descriptor
          const context = surfacePlan.projectionContext(result.frame,
            Object.assign({}, message.viewport, { devicePixelRatio: message.imagery.devicePixelRatio }),
            require('./terra_webgl_renderer').invertMatrix4(result.frame.projectionView))
          const measured = new Map()
          const sourceDraws = result.draws.filter(draw => !(draw.flags & 1)).map(draw =>
            Object.assign({}, draw, { texture: Object.assign({}, draw.texture,
              { matrix: draw.texture.level + descriptor.matrix_level_offset }) }))
          const measure = draw => {
            if (!measured.has(draw.resourceId)) {
              const model = result.resources.get(draw.resourceId).model
              measured.set(draw.resourceId, Object.assign(
                surfacePlan.measureSurface(model, draw.origin, context), { bounds: model.bounds, model }))
            }
            return measured.get(draw.resourceId)
          }
          imageryPlan = this.abi.imageryLayout
            ? this.abi.planImagery(sourceDraws, measure, message.imagery)
            : planImageryFrontier(result.frame, sourceDraws, null, null, message.viewport, descriptor,
              Object.assign({}, message.imagery, { previousLevels: this.imageryLevels, measureDraw: measure }))
          imageryPlan = surfacePlan.fitImageryPartitionBudget(imageryPlan, message.imagery,
            draw => result.resources.get(draw.resourceId).model,
            options => this.abi.imageryLayout ? this.abi.planImagery(sourceDraws, measure, options)
              : planImageryFrontier(result.frame, sourceDraws, null, null, message.viewport, descriptor,
                Object.assign(options, { previousLevels: new Map(), measureDraw: measure })))
          this.imageryLevels = imageryPlan.levels
          measurements = Array.from(measured, ([resourceId, m]) => ({ resourceId,
            pixelsPerUv: m.pixelsPerUv, visible: m.visible, centerDistance: m.centerDistance,
            regions: m.regions, bounds: m.bounds }))
        }
        this.planningSignature = planningSignature
        this.lastImageryPlan = imageryPlan
        this.lastMeasurements = measurements
        return { frame: result.frame, draws: result.draws, updateState: result.updateState, imageryPlan, measurements,
          requests: this.abi.getRequests(), additions,
          indices: message.needsIndices ? result.indices.slice() : null,
          memoryBytes: this.abi.memoryBytes() }
      } catch (error) {
        if (!previousCandidate) this.discardFailedStep()
        throw error
      }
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
      return surfacePlan.partitionSurface(resource.model, message.cells)
    }
    if (message.type === 'discard') return this.frames.discard(message.sequence)
    if (message.type === 'call') {
      const allowed = ['loadManifest', 'setPlanarLevel', 'submitRecord', 'failRecord',
        'retryRecord', 'computeAtmosphere']
      common.invariant(allowed.includes(message.method), 'Unsupported Worker method')
      if (message.method === 'loadManifest') {
        this.frames.clear(); this.imageryLevels.clear(); this.planningSignature = null
        this.lastImageryPlan = null
      }
      return this.abi[message.method](...message.args)
    }
    if (message.type === 'destroy') {
      this.frames.clear()
      this.abi.destroy()
      this.destroyed = true
      return true
    }
    throw new Error('Unsupported terrain Worker message')
  }

  discardFailedStep() {
    if (this.frames.candidate) this.frames.discard(this.frames.candidate.frame.sequence)
    this.planningSignature = null
    this.lastImageryPlan = null
    this.lastMeasurements = null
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

function install(scope) {
  const host = new TerrainWorkerHost()
  let chain = Promise.resolve()
  scope.onmessage = event => {
    const message = event.data
    chain = chain.then(async () => {
      const previousCandidate = host.frames.candidate
      try {
        const value = await host.handle(message)
        scope.postMessage({ id: message.id, value }, transferList(value))
      } catch (error) {
        if (message.type === 'step' && !previousCandidate) host.discardFailedStep()
        scope.postMessage({ id: message.id, error: common.redactSensitiveText(error.message || String(error)) })
      }
    })
  }
}

module.exports = { TerrainWorkerHost, transferList, install }
