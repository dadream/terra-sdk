const {hiddenResources} = require('../../sdk/js/terrain/visibility_evidence')
const {projectedViewChange} = require('./imagery_view_change')
const { ImageryAdapter } = require('../../sdk/js/imagery/terra_imagery_adapter')
const loader = require('./terra_wasm')
const common = require('../../sdk/js/core/terra_globe_common')
const surfacePlan = require('../../sdk/js/terrain/terra_surface_plan')
const {PartitionFitCache} = require('../../sdk/js/terrain/partition_fit_cache')
const {ImageryInputWorkspace, imageryWorkKind} = require('../../sdk/js/resources/imagery_input_workspace')
const { surfaceIds, selectReplacementGroups } = require('../../sdk/js/terrain/surface_replacement')
const { MeshFrames } = require('../../sdk/js/terrain/terra_mesh_frames')
const { holdMeshes, ownMeshWork } = require('../../sdk/js/resources/mesh_ownership')
const { TerrainEpoch } = require('../../sdk/js/terrain/terra_terrain_epoch')
const { SurfaceMeasurementCache } = require('../../sdk/js/terrain/surface_measurement_cache')
const { WORKER_PROTOCOL } = require('./worker_protocol')
const {MeasurementSender} = require('./measurement_transport')
const {createMeshTransferTask} = require('./mesh_transfer_preparation')
const { WorkerTurn } = require('./worker_turn')
const {createPreparedPartitionBatch} = require('./prepared_partitions')
const {residentPartitionPlan} = require('./resident_partition_plan')
const { refineMeasurements } = require('./measurement_refinement')
const { parentTextureTile, textureCellTransform } = require('../../sdk/js/imagery/terra_texture_tiles')

function partitionWork(type) { return ['partition', 'partition-plan', 'mesh-partition-plan', 'partition-group-plan'].includes(type) }

function exportMeasurements(measured) {
  return Array.from(measured, ([resourceId, m]) => ({resourceId,
    pixelsPerUv: m.pixelsPerUv, visible: m.visible, centerDistance: m.centerDistance,
    regions: m.regions, bounds: m.bounds, hull: m.hull}))
}

function measurementPreview(draws, measured, options) {
  const tiles = new Set(), result = [], target = options.targetPixelError || 1.25
  draws.forEach(draw => {
    const m = measured.get(draw.resourceId)
    if (!m || !m.visible) return
    let tile = draw.texture
    const delta = Math.ceil(Math.log2(m.pixelsPerUv / ((options.descriptor.tile_size || 256) * target)))
    // A terrain sampling anchor may be deeper than the physical image source.
    // Preview requests must obey the same source limit as the final core cut.
    const level = Math.min(options.descriptor.maximum_level,
      Number.isFinite(delta) ? Math.max(0, tile.level + Math.min(0, delta)) : tile.level)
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
    this.frames = new MeshFrames(undefined, 'mesh-worker')
    this.terrainEpoch = new TerrainEpoch()
    this.nextTerrainWorkId = 1
    this.destroyed = false
    this.imageryLevels = new Set()
    this.latestViewRevision = 0
    this.admissionEpoch = 0
    this.imageryPlanRevision = 0
    this.measurementHistory = new SurfaceMeasurementCache()
    this.publishedMeasurements = new Map()
    this.partitionJobs = new Map()
    this.partitionFitCache = new PartitionFitCache()
  }

  observeView(message) {
    if (message.revision < this.latestViewRevision) return
    if (message.revision > this.latestViewRevision) this.latestViewAt = Date.now()
    this.latestViewRevision = message.revision
    this.latestView = message
  }

  describePendingMesh() {
    const result = this.pendingMesh.result
    return {sequence: result.frame.sequence,
      modelRevision: result.updateState.modelRevision, updateState: result.updateState,
      selectionViewRevision: this.pendingMesh.message.viewRevision,
      frame: this.pendingMesh.prepared ? Object.assign({}, result.frame, {
        projectionView:result.frame.projectionView.slice(), cameraPosition:result.frame.cameraPosition.slice()}) :
        {coverageComplete: result.frame.coverageComplete, omittedDrawCount: result.frame.omittedDrawCount},
      nativePlan: result.nativePlan,
      boundaryBytes: result.boundaryBytes, replacementPlan: result.replacementPlan,
      draws: result.draws, requests: this.abi.getRequests()}
  }

  terrainSlice(bytes) {
    const pending = this.pendingTerrain, message = pending.message
    const previousCandidate = this.frames.candidate
    try {
      this.abi.setViewport(message.viewport.width, message.viewport.height, message.viewport.fovRadians)
      if (message.camera.longitudeDegrees !== undefined) {
        this.abi.setGlobeTarget(message.camera.longitudeDegrees, message.camera.latitudeDegrees)
      } else this.abi.setPlanarTarget(message.camera.x, message.camera.y)
      this.abi.setCamera(message.camera)
      const value = this.abi.heightSlice(bytes, () => message.type === 'advance'
        ? this.abi.advanceTerrain(message.threshold, message.budget)
        : this.abi.prepareMeshFrame(message.threshold, message.budget))
      if (value.heightPending) return Object.assign({}, value, {workId: pending.id})
      this.pendingTerrain = null
      if (message.type === 'advance') {
        this.terrainEpoch.finish(value)
        return {progress: value, selectionViewRevision: message.viewRevision,
          requests: this.abi.getRequests(), memoryBytes: this.abi.memoryBytes()}
      }
      const result = this.frames.describePacket(this.abi, value)
      const displayed = this.frames.presented
      const beforeIds = displayed ? surfaceIds(displayed.draws) : []
      const boundaryBytes = result.replacementPlan && result.replacementPlan.atomic
        ? this.abi.replacementWorkBytes(result.nativePlan, beforeIds) : 0
      this.pendingMesh = {result, message, beforeIds, planId: result.nativePlan.id}
      result.boundaryBytes = boundaryBytes
      this.terrainEpoch.finish(result.updateState)
      return this.describePendingMesh()
    } catch (error) {
      this.pendingTerrain = null; this.terrainEpoch.clear(); this.abi.discardTerrainWork()
      if (message.type === 'step' && !previousCandidate) this.discardFailedStep()
      throw error
    }
  }

  async handle(message) {
    common.invariant(!this.destroyed, 'Terrain Worker is destroyed')
    if (message.type === 'initialize') {
      common.invariant(message.protocol === WORKER_PROTOCOL, 'Terrain Worker protocol mismatch')
      common.invariant(!this.abi, 'Terrain Worker is already initialized')
      const module = this.options.abi ? null : await loader.instantiateTerraWasmBytes(message.bytes)
      this.abi = this.options.abi || new (require('./terra_abi').TerraAbi)(module)
      common.invariant(this.abi.incrementalLayout, 'Terrain Worker requires the incremental ABI')
      return { ready: true, protocol: WORKER_PROTOCOL }
    }
    common.invariant(this.abi, 'Terrain Worker is not initialized')
    if (message.type === 'advance' || message.type === 'step') {
      common.invariant(!this.pendingTerrain, 'Terrain production is already pending')
      if (message.type === 'step') common.invariant(!this.pendingMesh, 'A mesh transfer is awaiting admission')
      const selection = this.terrainEpoch.begin(message, this.latestView)
      this.pendingTerrain = {id: this.nextTerrainWorkId++, message: selection}
      return this.terrainSlice(0)
    }
    if (message.type === 'terrain-continue') {
      common.invariant(this.pendingTerrain && this.pendingTerrain.id === message.workId,
        'Stale terrain production continuation')
      common.invariant(Number.isSafeInteger(message.heightCreditBytes) && message.heightCreditBytes >= 0 &&
        message.heightCreditBytes <= 32 * 1024 * 1024, 'Terrain continuation requires height credit')
      return this.terrainSlice(message.heightCreditBytes)
    }
    if (message.type === 'terrain-cancel') {
      if (!this.pendingTerrain || this.pendingTerrain.id !== message.workId) return false
      this.abi.discardTerrainWork(); this.pendingTerrain = null; this.terrainEpoch.clear()
      return true
    }
    if (message.type === 'trim-imagery-references') {
      common.invariant(Number.isSafeInteger(message.needed) && message.needed > 0 &&
        typeof message.restart === 'boolean', 'Imagery reference trim requires a byte deficit')
      return this.abi.reclaimImageryReferenceSlice(message.needed, message.restart)
    }
    if (message.type === 'trim-heights') {
      common.invariant(Number.isSafeInteger(message.needed) && message.needed > 0,
        'Height cache trim requires a byte deficit')
      return this.abi.reclaimHeights(message.needed)
    }
    if (message.type === 'replacement') {
      const pending = this.pendingMesh
      common.invariant(pending && pending.result.nativePlan.id === message.planId &&
        message.maximumBytes >= pending.result.boundaryBytes, 'Stale or uncredited boundary plan')
      const task = this.abi.createReplacementTask(pending.result.nativePlan, pending.beforeIds, message.maximumBytes)
      try {
        const proof = await task.run(this.yieldWork)
        common.invariant(this.pendingMesh === pending && proof, 'Boundary planning was cancelled')
        pending.result.replacementPlan = proof
        return proof
      } finally { task.cancel() }
    }
    if (message.type === 'select-groups') {
      const pending = this.pendingMesh
      common.invariant(pending && pending.result.nativePlan.id === message.planId &&
        pending.result.replacementPlan && !pending.result.replacementPlan.atomic,
        'Stale mesh group selection')
      if (!pending.proof) pending.proof = pending.result.replacementPlan
      if (pending.prepared) {
        const groups = new Set(message.groups)
        const available = id => pending.prepared.surface.resources.has(id) || this.frames.resources.has(id)
        common.invariant(pending.proof.groups.every((group, index) =>
          (groups.has(index) ? group.after : group.before).every(available)),
        'Late selection requires an unprepared mesh')
      }
      const result = this.abi.selectMeshGroups(pending.result.nativePlan, message.groups)
      result.replacementPlan = selectReplacementGroups(pending.proof, message.groups)
      pending.result = result
      if (pending.prepared) {
        common.invariant(result.nativePlan.additionalBytes === 0,
          'Late selection requires new native allocation')
        const task = pending.productionTask = this.abi.createMeshTask(result, 0)
        try {
          const produced = await task.run(this.yieldWork)
          common.invariant(produced && this.pendingMesh === pending, 'Late mesh selection was cancelled')
          pending.prepared.reselect(result)
        } finally {
          if (pending.productionTask === task) pending.productionTask = null
          task.cancel()
        }
      }
      return this.describePendingMesh()
    }
    if (message.type === 'materialize') {
      common.invariant(Array.isArray(message.residentTextureIds) && message.residentTextureIds.every(id =>
        Number.isSafeInteger(id) && id > 0), 'Invalid resident UV identities')
      const pending = this.pendingMesh
      common.invariant(pending && pending.result.frame.sequence === message.sequence &&
        pending.planId === message.planId && !pending.prepared,
        'Stale mesh transfer')
      common.invariant(!pending.result.boundaryBytes || pending.result.replacementPlan,
        'A complete-cut or boundary proof must precede mesh production')
      common.invariant(Number.isSafeInteger(message.maximumNativeBytes) &&
        message.maximumNativeBytes >= (pending.result.nativePlan ? pending.result.nativePlan.additionalBytes : 0) &&
        message.maximumNativeBytes <= 0xffffffff, 'Native mesh production is not credited')
      try {
        if (!pending.transferTask) {
          if (!pending.productionTask) pending.productionTask = this.abi.createMeshTask(pending.result, message.maximumNativeBytes)
          const produced = pending.productionTask.step()
          if (!produced.done) return {pending: true}
          common.invariant(produced.value && this.pendingMesh === pending, 'Mesh production was cancelled')
          pending.productionTask = null
          pending.transferTask = createMeshTransferTask(this.abi, this.frames, pending.result,
            pending.message, message.residentTextureIds)
        }
        const prepared = pending.transferTask.step()
        if (!prepared.done) return {pending: true}
        common.invariant(prepared.value && this.pendingMesh === pending, 'Mesh preparation was cancelled')
        pending.prepared = prepared.value
        return prepared.value.transfer
      } catch (error) {
        this.discardFailedStep()
        throw error
      }
    }
    if (message.type === 'commit-mesh') {
      const pending = this.pendingMesh
      common.invariant(pending && pending.planId === message.planId && pending.prepared,
        'Stale mesh acceptance')
      const updateState = pending.prepared.accept()
      // Publication transfers the SAME immutable imagery job to the display
      // owner. Its remaining refinement must not restart with the new RPC lane.
      if (this.imageryJob && this.imageryJob.planId === pending.planId) {
        this.imageryJob.planId = 0
        this.imageryJob.message.planId = undefined
      }
      this.pendingMesh = null
      return {updateState}
    }
    if (message.type === 'imagery') {
      if (message.outputGrant && !message.outputGranted) {
        if (!this.imageryOutputWorkspace || !this.imageryOutputWorkspace.grant(message.outputGrant)) return {superseded:true}
        message.outputGranted = true
      }
      if (message.referenceGrant && !message.referenceGranted) {
        if (!this.imageryReferenceWorkspace || !this.imageryReferenceWorkspace.grant(message.referenceGrant)) return {superseded:true}
        message.referenceGranted = true
      }
      if (message.inputGrant && !message.inputGranted) {
        if (!this.imageryInputWorkspace || !this.imageryInputWorkspace.grant(message.inputGrant)) return {superseded:true}
        message.inputGranted = true
      }
      const result = message.planId ? this.pendingMesh && this.pendingMesh.planId === message.planId &&
        this.pendingMesh.prepared && this.pendingMesh.prepared.surface : this.frames.candidate || this.frames.presented
      common.invariant(result && result.frame.sequence === message.sequence,
        `Stale Worker imagery frame (requested ${message.planId || 0}/${message.sequence}, ` +
        `prepared ${this.pendingMesh && this.pendingMesh.planId || 0}/${result && result.frame.sequence || 0})`)
      if (!this.imageryJob) this.checkView(message)
      if (this.latestView && this.latestView.snapshot) message = Object.assign({}, message,
        this.latestView, {type: 'imagery', viewRevision: this.latestView.revision})
      if (this.imageryJob && ((this.imageryJob.planId || 0) !== (message.planId || 0) ||
          message.planId && (this.imageryJob.result.meshIdentity !== result.meshIdentity ||
          this.imageryJob.result.updateState.modelRevision !== result.updateState.modelRevision))) {
        this.adoptImageryCandidate(result, message)
      }
      const range = Math.max(0.1, Number(message.camera.distance) || 0)
      const scale = range * Math.tan((message.viewport.fovRadians || Math.PI / 3) / 2) /
        Math.max(1, message.viewport.height)
      const previous = this.imageryJob
      const previousFrame = previous ? previous.result.frame : this.lastPlanningFrame
      if (!this.projectionChange || this.projectionChange.frame !== previousFrame ||
          this.projectionChange.revision !== message.viewRevision) {
        this.projectionChange = {frame:previousFrame, revision:message.viewRevision,
          value:projectedViewChange(result.draws,
            draw => result.resources.get(draw.resourceId) && result.resources.get(draw.resourceId).model,
            previousFrame, message.snapshot)}
      }
      const projectedChange = this.projectionChange.value
      if (this.observedScale !== scale) {
        this.observedScale = scale
        this.scaleChangedAt = Date.now()
      }
      const ratio = previous ? scale / previous.scale : 1
      const scaleChanged = ratio >= 4 || ratio <= 0.25 ||
        Date.now() - this.scaleChangedAt >= 160 && (ratio > 1.1 || ratio < 1 / 1.1)
      const before = previous && previous.message.camera
      const angle = (a,b) => Math.abs(Math.atan2(Math.sin((a||0)-(b||0)), Math.cos((a||0)-(b||0))))
      const orientationChanged = before && (angle(before.tiltRadians,message.camera.tiltRadians) > 0.08 ||
        angle(before.yawRadians,message.camera.yawRadians) > 0.15)
      const radians = Math.PI / 180
      const latitude = ((before && before.latitudeDegrees || 0) + (message.camera.latitudeDegrees || 0)) * radians / 2
      const displacement = before ? Math.hypot(
        angle((before.longitudeDegrees||0)*radians,(message.camera.longitudeDegrees||0)*radians) * Math.cos(latitude),
        ((before.latitudeDegrees||0)-(message.camera.latitudeDegrees||0))*radians) * (this.manifest.radius || 0) : 0
      const footprintChanged = displacement > Math.max(1, range * Math.tan(message.viewport.fovRadians / 2))
      // Small continuous moves keep the immutable snapshot progressing. Once
      // input is quiet, spending seconds finishing an older camera prevents
      // both current-view precision and reuse across later terrain publications.
      // Rebase once to that settled revision, never on same-view topology work.
      const settledView = previous && !previous.settlementRebased && this.latestView && this.latestView.snapshot &&
        this.latestView.revision === message.viewRevision && this.latestViewAt !== undefined &&
        Date.now() - this.latestViewAt >= 160
      let settlementRebased = false
      // Keep useful work through small movements, but do not finish a near-ground
      // snapshot after a scale jump. CPU models, partitions and native history
      // remain reusable; only the obsolete camera-dependent work is retired.
      // A private mesh candidate already owns a bounded production window.
      // Finish its first usable spatial cut before following another camera;
      // otherwise repeated horizon/scale changes can restart its projection or
      // native input forever while blocking all terrain publication. The reply
      // retains the measured view revision, and displayed imagery resumes the
      // latest camera after commit. Source/pixel-ratio changes still invalidate
      // incompatible measurements and every output keeps its actual admission.
      const producingCandidate = previous && message.planId && previous.planId === message.planId
      if (previous && (JSON.stringify(previous.message.imagery.descriptor) !== JSON.stringify(message.imagery.descriptor) ||
          (previous.message.imagery.devicePixelRatio || 1) !== (message.imagery.devicePixelRatio || 1) ||
          !producingCandidate && previous.viewRevision !== message.viewRevision &&
          (settledView || (projectedChange ? projectedChange.rebase : scaleChanged || orientationChanged || footprintChanged)))) {
        if (settledView && previous.viewRevision !== message.viewRevision) {
          settlementRebased = true
          this.imagerySettledRebases = (this.imagerySettledRebases || 0) + 1
        }
        this.clearPlanning()
      }
      if (this.imageryJob) {
        // Freeze projection, not admission policy. A resumed request may carry
        // newly granted or reduced capacity while this camera is still being
        // measured. The native/partition signatures invalidate only those
        // stages; shared exact measurements and suspended iterators survive.
        // Descriptor/pixel-ratio changes invalidate projection above instead.
        this.imageryJob.message.imagery = Object.assign({}, message.imagery)
      }
      if (!this.imageryJob) {
        this.checkView(message)
        // Finish one bounded snapshot across pointer changes and terrain
        // publications. Its immutable resources live only until this job ends.
        this.imageryJob = {
          planId: message.planId || 0,
          result: Object.assign({}, result, {frame: Object.assign({}, result.frame, message.snapshot)}),
          releaseMeshes: holdMeshes(result.resources.values()),
          message: Object.assign({}, message, {viewRevision: undefined}),
          viewRevision: message.viewRevision, scale, started: Date.now(), exact: new Set(), precise: new Map(),
          // Finish this replacement through intermittent small input as well.
          // Major projected changes still supersede an obsolete footprint.
          settlementRebased,
          coarsening: (projectedChange && projectedChange.coarsening !== null
            ? projectedChange.coarsening : scale > (this.imageryScale || scale) * 1.1) ||
            this.coarseningRevision != null && this.coarseningRevision === message.viewRevision
        }
        this.publishedMeasurements.clear()
        this.lastPlanningFrame = this.imageryJob.result.frame
        this.coarseningRevision = this.imageryJob.coarsening ? message.viewRevision : null
        this.imageryScale = scale
      }
      const job = this.imageryJob
      // Finish this immutable cut through terrain publications. Retargeting an
      // active measurement on every new mesh can starve refinement forever.
      // The next epoch adopts new terrain; major view changes still cancel above.
      try {
        let plan, round = 0
        const started = Date.now()
        // Continue bounded background slices while the main thread is drawing.
        // Publish the first usable demand immediately; controls and queued work
        // can interrupt every slice, without a render/RPC round trip per slice.
        do {
          plan = await this.planImagery(job.result, job.message)
          if (plan.imageryPlan && plan.imageryPlan.quality.planningComplete === false) plan.continuation = true
          // A remote grant can arrive only after this RPC returns. Preserve the
          // cursor and send its quote instead of spending the batch on waits.
          if (imageryWorkKind(plan) || plan.candidateReady || plan.imageryPlan && !job.published || !(plan.pending || plan.continuation) ||
              ++round >= 8 || Date.now() - started >= 32 || !this.yieldWork ||
              this.latestViewRevision > message.viewRevision) break
        } while (await this.yieldWork() !== false)
        if (plan.imageryPlan) job.published = true
        if (!plan.pending && !plan.continuation) this.clearImageryJob()
        if (plan.imageryPlan) plan.imageryPlan.quality.coarsening = job.coarsening
        const m = this.measurementJob, bounds = m && m.boundsIndex < m.draws.length
        return Object.assign({sequence: message.sequence, viewRevision: job.viewRevision,
          measurementHistory: this.measurementHistory.stats(),
          cameraPlanAgeMs: Date.now() - job.started,
          settledRebases: this.imagerySettledRebases || 0,
          modelRevision: job.result.updateState.modelRevision, meshIdentity: job.result.meshIdentity}, plan, plan.pending ? {
          progress: m ? {stage: bounds ? 'coverage' : 'measurement',
            index: bounds ? m.boundsIndex : m.index, measured: m.measured.size}
            : {stage: this.imageryTask ? 'input' : 'partition-budget'}
        } : null)
      } catch (error) { this.clearPlanning(); throw error }
    }
    if (message.type === 'retain') {
      const prepared = this.frames.prepareRetention(message.sequence, message.draws)
      this.abi.retainMeshes(message.sequence, message.draws)
      this.frames.commitRetention(prepared)
      return true
    }
    if (message.type === 'present') {
      common.invariant(this.frames.candidate &&
        this.frames.candidate.frame.sequence === message.sequence, 'Stale Worker frame receipt')
      this.abi.presentFrame(message.sequence)
      this.frames.present(message.sequence)
      return true
    }
    if (partitionWork(message.type)) {
      if (message.type === 'partition') common.invariant(Number.isSafeInteger(message.maximumBytes) && message.maximumBytes >= 0,
        'Partition output credit is required')
      let job = this.partitionJobs.get(message.id)
      if (!job) {
        if (message.type === 'mesh-partition-plan') {
          const pending = this.pendingMesh
          common.invariant(pending && pending.result.nativePlan.id === message.planId && Array.isArray(message.rows),
            'Stale prepared partition batch')
          const draws = new Map(pending.result.draws.map(draw => [draw.resourceId, draw])), seen = new Set()
          const rows = message.rows.map(row => {
            common.invariant(draws.has(row.resourceId) && !seen.has(row.resourceId) && Array.isArray(row.cells),
              `Invalid prepared partition batch member (${row.resourceId}, selected=${draws.has(row.resourceId)}, duplicate=${seen.has(row.resourceId)})`)
            seen.add(row.resourceId)
            return {draw: draws.get(row.resourceId), cells: row.cells}
          })
          job = createPreparedPartitionBatch(this.abi, message.planId, rows, this.frames.indices,
            message.maximumBytes, row => {
              const resource = this.frames.resources.get(row.draw.resourceId) ||
                pending.prepared && pending.prepared.surface.resources.get(row.draw.resourceId)
              return resource && resource.model ? {model: resource.model, release: holdMeshes([resource])} : null
            })
          job.releaseMeshes = () => {} // Each child releases its own model/scratch.
        } else if (message.type === 'partition-group-plan') {
          job = residentPartitionPlan(message.rows, this.frames.resources)
        } else {
          const resource = this.frames.resources.get(message.resourceId)
          // A started job owns its immutable model across terrain publications.
          // A not-yet-started retired model can be prepared by its renderer owner.
          if (!resource || !resource.model) return null
          job = message.type === 'partition-plan' ? surfacePlan.createPartitionPlanTask(resource.model, message.cells)
            : surfacePlan.createPartitionTask(resource.model, message.cells, message.maximumBytes)
          job.releaseMeshes = holdMeshes([resource])
        }
        this.partitionJobs.set(message.id, job)
      }
      try {
        if (message.type === 'mesh-partition-plan') common.invariant(this.pendingMesh &&
          this.pendingMesh.result.nativePlan.id === message.planId, 'Stale prepared partition batch')
        const result = job.step()
        if (!result.done) return Object.assign({pending: true},
          ['mesh-partition-plan', 'partition-group-plan'].includes(message.type) ? result.value : null)
        this.partitionJobs.delete(message.id)
        job.releaseMeshes()
        return result.value
      } catch (error) { this.cancelPartition(message.id); throw error }
    }
    if (message.type === 'discard-plan') {
      if (!this.pendingMesh || this.pendingMesh.planId !== message.planId) return false
      this.discardPendingMesh()
      return true
    }
    if (message.type === 'trim-records') {
      common.invariant(Number.isSafeInteger(message.needed) && message.needed > 0,
        'Record cache trim requires a byte deficit')
      return this.abi.reclaimRecords(message.needed)
    }
    if (message.type === 'trim-native') {
      common.invariant(Number.isSafeInteger(message.needed) && message.needed > 0,
        'Native cache trim requires a byte deficit')
      return this.abi.reclaimNative(message.needed)
    }
    if (message.type === 'discard') {
      if (this.planSequence === message.sequence && !this.imageryJob) this.clearPlanning()
      return this.frames.discard(message.sequence)
    }
    if (message.type === 'call') {
      const allowed = ['loadManifest', 'setPlanarLevel', 'submitRecord', 'failRecord',
        'noDataRecord', 'retryRecord', 'computeAtmosphere', 'sampleTerrain',
        'getHeightQueryRegion', 'beginHeightQuery', 'stepHeightQuery', 'submitHeightQueryRecord', 'heightQueryUnavailable', 'endHeightQuery']
      common.invariant(allowed.includes(message.method), 'Unsupported Worker method')
      const recordProduction = ['loadManifest', 'submitRecord'].includes(message.method)
      if (recordProduction) common.invariant(Number.isSafeInteger(message.recordCreditBytes) && message.recordCreditBytes >= 0 &&
        message.recordCreditBytes <= 16 * 1024 * 1024, 'Worker record production requires credit')
      if (message.method === 'loadManifest') {
        this.abi.discardTerrainWork(); this.pendingTerrain = null
        this.clearPartitions()
        this.discardPendingMesh()
        this.terrainEpoch.clear()
        this.imageryScale = null
        this.coarseningRevision = null
        this.frames.clear(); this.imageryLevels.clear(); this.clearPlanning()
        this.measurementHistory.clear(); this.lastPlanningFrame = null
        this.admissionSignature = null
      }
      if (recordProduction) {
        const result = await this.abi[message.method](...message.args, message.recordCreditBytes)
        if (message.method === 'loadManifest') this.manifest = message.args[0]
        return result
      }
      return this.abi[message.method](...message.args)
    }
    if (message.type === 'destroy') {
      this.abi.discardTerrainWork(); this.pendingTerrain = null
      this.discardPendingMesh()
      this.clearPartitions()
      this.terrainEpoch.clear()
      this.frames.clear()
      this.clearPlanning()
      this.measurementHistory.clear()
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

  adoptImageryCandidate(result, message) {
    const job = this.imageryJob
    const demand = value => JSON.stringify({...value,
      visibility:undefined, refineBounds:undefined, admissionRevision:undefined})
    if (job.viewRevision !== message.viewRevision ||
        demand(job.message.imagery) !== demand(message.imagery)) {
      this.clearPlanning()
      return
    }
    const changed = job.result.meshIdentity !== result.meshIdentity
    // Global topology revision is publication metadata. Only changed immutable
    // members invalidate this view's native input and fitted imagery cut.
    const release = holdMeshes(result.resources.values())
    try {
      if (changed) {
        // A cut is not the lifetime of its immutable member measurements. Keep
        // shared meshes and their unfinished projection/refinement iterators;
        // invalidate only the native cut input and UV fit built from old members.
        this.clearImageryCut()
        const measurement = this.measurementJob
        if (measurement) for (const [name, id] of [
          ['work', measurement.resourceId], ['boundsWork', measurement.boundsResourceId]]) {
          if (measurement[name] && !result.resources.has(id)) {
            measurement[name].return(); measurement[name] = null
          }
        }
        for (const values of [job.exact, job.precise]) {
          for (const id of values.keys()) if (!result.resources.has(id)) values.delete(id)
        }
      }
    } catch (error) { release(); this.clearPlanning(); throw error }
    const previous = job.releaseMeshes
    job.result = Object.assign({}, result, {frame:Object.assign({}, result.frame, job.message.snapshot)})
    job.releaseMeshes = release
    previous()
    job.planId = message.planId || 0
    job.message.planId = message.planId
  }

  cancelPartition(id) {
    const job = this.partitionJobs.get(id)
    if (job) { job.cancel(); job.releaseMeshes() }
    this.partitionJobs.delete(id)
  }

  clearPartitions() {
    for (const id of this.partitionJobs.keys()) this.cancelPartition(id)
  }

  async planImagery(result, message) {
    const sliceStarted = Date.now()
    const expired = () => Date.now() - sliceStarted >= 4
    let plan = null, measurements = [], admissionPending = false
    this.checkView(message)
    const yieldWork = async () => {
      if (this.yieldWork) await this.yieldWork()
      else await new Promise(resolve => setTimeout(resolve, 0))
      this.checkView(message)
    }
    const { imagery, camera, viewport } = message, { frame, resources } = result
    const meshIdentity = result.meshIdentity
    const modelFor = draw => resources.get(draw.resourceId).model
    const epoch = this.imageryJob, coarse = epoch.coarsening, abi = this.abi
    const signature = JSON.stringify([meshIdentity, camera, viewport,
      imagery && [imagery.descriptor, imagery.devicePixelRatio, imagery.maximumTextures,
        imagery.maximumDraws, imagery.targetPixelError, imagery.resetHistory, imagery.terrainBound,
        imagery.visibility, imagery.refineBounds]])
    if (imagery && !imagery.terrainBound) {
      const same = signature === this.planningSignature
      const admission = JSON.stringify([signature, imagery])
      const workSignature = JSON.stringify([signature, {...imagery, admissionRevision:undefined}])
      const admissionChanged = admission !== this.admissionSignature
      if (same && !admissionChanged && this.lastImageryPlan && this.lastImageryPlan.quality.planningComplete !== false) {
        this.planSequence = frame.sequence
        return { imageryPlan: this.lastImageryPlan, measurements: this.lastMeasurements,
          candidateReady: Boolean(epoch.planId) }
      }
      const descriptor = imagery.descriptor
      let sourceDraws = this.imagerySourceDraws, measured = this.imageryMeasurements
      const measurementSignature = JSON.stringify([camera,
        viewport, descriptor, imagery.devicePixelRatio])
      if (this.measurementJob || measurementSignature !== this.measurementSignature ||
          meshIdentity !== this.measurementMeshIdentity) {
        if (!this.measurementJob || this.measurementJob.signature !== measurementSignature) {
          if (this.measurementJob) for (const key of ['work', 'boundsWork']) {
            if (this.measurementJob[key]) this.measurementJob[key].return()
          }
          measured = measurementSignature === this.measurementSignature && measured ? measured :
            this.measurementHistory.get(measurementSignature) || new Map()
          this.measurementJob = { signature: measurementSignature, index: 0, measured,
            bounds: new Map(measured), boundsIndex: 0,
            context: surfacePlan.projectionContext(frame,
              Object.assign({}, viewport, { devicePixelRatio: imagery.devicePixelRatio }),
              require('../../sdk/js/math/matrix').invertMatrix4(frame.projectionView)) }
          this.imageryMeasurements = measured
          this.measurementSignature = measurementSignature
          this.publishedMeasurements.clear()
        }
        const job = this.measurementJob
        measured = job.measured
        // Immutable content IDs keep their measured surface when another patch
        // refines. Retain only resources still owned by the two display cuts.
        for (const values of [measured, job.bounds]) {
          for (const id of values.keys()) if (!resources.has(id)) values.delete(id)
        }
        if (!job.draws || job.meshIdentity !== meshIdentity) {
          job.index = 0
          job.boundsIndex = 0
          job.meshIdentity = meshIdentity
          const adapter = new ImageryAdapter(descriptor)
          job.draws = result.draws.filter(draw => !(draw.flags & 1)).map(draw => adapter.prepareDraw(draw))
          for (const name of ['work', 'boundsWork']) {
            const id = name === 'work' ? job.resourceId : job.boundsResourceId
            if (job[name] && !job.draws.some(draw => draw.resourceId === id)) {job[name].return(); job[name] = null}
          }
          if (job.work) job.draws.sort((a,b) => Number(b.resourceId === job.resourceId) - Number(a.resourceId === job.resourceId))
        }
        sourceDraws = job.draws
        // The box/derivative bound never scans triangles. It can safely release
        // oversampled imagery and start coverage I/O before exact measurement.
        while (job.boundsIndex < sourceDraws.length) {
          const draw = sourceDraws[job.boundsIndex], id = draw.resourceId
          if (job.bounds.has(id)) { ++job.boundsIndex; continue }
          const model = modelFor(draw)
          if (job.boundsWork && job.boundsResourceId !== id) {
            job.boundsWork.return(); job.boundsWork = null
          }
          if (!job.boundsWork) {
            job.boundsResourceId = id
            job.boundsWork = ownMeshWork(surfacePlan.surfaceMeasurements(model, draw.origin, job.context, true),
              [resources.get(id)])
          }
          const next = job.boundsWork.next()
          if (next.done) {
            job.bounds.set(id, Object.assign(next.value, {bounds: model.bounds, hull: model.hull,
              conservative: next.value.visible}))
            job.boundsWork = null; ++job.boundsIndex; job.boundsDirty = true
          }
          if (expired()) break
        }
        if (job.boundsDirty && (job.boundsIndex === sourceDraws.length ||
            job.bounds.size >= (job.boundsPublished || 0) + 4)) {
          job.boundsDirty = false; job.boundsPublished = job.bounds.size
          const bounded = new Map([...job.bounds, ...measured])
          const preview = measurementPreview(sourceDraws, bounded, imagery)
          return this.partialImagery(preview, bounded)
        }
        if (job.boundsIndex < sourceDraws.length || expired()) return {pending: true}
        while (job.index < sourceDraws.length) {
          const draw = sourceDraws[job.index], id = draw.resourceId
          if (measured.has(id)) { ++job.index; continue }
          // A finite upper bound can drive the Native SSE pyramid directly.
          // Infinite near-plane bounds still need exact clipping.
          const bound = job.bounds.get(id)
          if (!epoch.exact.has(id) && Number.isFinite(bound.pixelsPerUv)) {
            measured.set(id, bound); ++job.index
            if (expired()) return {pending: true}
            continue
          }
          const model = modelFor(draw)
          if (!job.work) {
            if (coarse) epoch.exact.add(id)
            job.resourceId = id
            const previous = epoch.precise.get(id)
            job.work = ownMeshWork(previous
              ? refineMeasurements(model, draw.origin, job.context, previous)
              : surfacePlan.surfaceMeasurements(model, draw.origin, job.context, false, epoch.precise.has(id)), [resources.get(id)])
          }
          const next = job.work.next()
          if (next.done) {
            measured.set(id, Object.assign(next.value, { bounds: model.bounds, hull: model.hull }))
            if (epoch.precise.has(id)) epoch.precise.set(id, null)
            job.work = null; ++job.index
          }
          if (expired()) {
            if (measured.size >= (job.publishedCount || 0) + 4) {
              const preview = measurementPreview(sourceDraws, measured, imagery)
              job.publishedCount = measured.size
              if (preview.draws.length) {
                return this.partialImagery(preview, measured)
              }
            }
            return {pending: true}
          }
        }
        this.measurementJob = null
        this.imagerySourceDraws = sourceDraws
        this.measurementMeshIdentity = meshIdentity
        this.rememberMeasurements(measurementSignature, measured, resources)
      }
      if (this.partitionFit && this.partitionFit.signature !== workSignature) {
        this.partitionFit.work.return(); this.partitionFit = null
      }
      if (this.imageryTask && this.imageryTask.signature !== workSignature) {
        this.imageryTask.task.cancel(); this.imageryTask = null
      }
      // Retirement receipts can make a blocked cut affordable without changing
      // its input or policy. Finish the funded native/UV work before reopening
      // admission; otherwise every released partition cancels the next slice.
      // Real policy changes cancel incompatible work above immediately.
      if (admissionChanged && !this.imageryTask && !this.partitionFit) {
        if (abi.acceptImagery) abi.acceptImagery(null, ++this.admissionEpoch)
        this.admissionSignature = admission
      }
      admissionPending = admission !== this.admissionSignature
      const hidden = hiddenResources(imagery.visibility, frame, result.draws, viewport)
      const invisible = {visible: false, pixelsPerUv: 0, centerDistance: 0, regions: []}
      const measure = draw => hidden.has(draw.resourceId) ? invisible : measured.get(draw.resourceId)
      if (this.partitionFit) plan = this.partitionFit.plan
      else {
        if (!this.imageryTask) {
          this.nextImageryInputId = (this.nextImageryInputId || 0) + 1
          this.imageryInputWorkspace = new ImageryInputWorkspace(this.nextImageryInputId)
          this.imageryReferenceWorkspace = null
          this.imageryOutputWorkspace = null
          this.imageryTask = {signature: workSignature,
            task: abi.createImageryTask(sourceDraws, measure,
              Object.assign({}, imagery, {maximumRounds: 1, continuation: same, detached: true, yieldWork,
                inputWorkspace:this.imageryInputWorkspace, referenceWorkspace:() => {
                  this.nextImageryInputId = (this.nextImageryInputId || 0) + 1
                  return this.imageryReferenceWorkspace = new ImageryInputWorkspace(this.nextImageryInputId)
                }, outputWorkspace:() => {
                  this.nextImageryInputId = (this.nextImageryInputId || 0) + 1
                  return this.imageryOutputWorkspace = new ImageryInputWorkspace(this.nextImageryInputId)
                }}))}
        }
        const next = await this.imageryTask.task.step()
        if (!next.done) return {pending: true, inputWork:this.imageryInputWorkspace.quote(),
          referenceWork:this.imageryReferenceWorkspace && this.imageryReferenceWorkspace.quote(),
          outputWork:this.imageryOutputWorkspace && this.imageryOutputWorkspace.quote()}
        plan = next.value
        this.imageryTask = null
      }
      if (plan.quality.rebuilding) {
        // Native's temporary roots are coverage, not replacement demand. Keep
        // useful preview/fine requests alive and resume the measured cut before
        // fitting partitions. Do not confuse this with usable partial refinement.
        this.planningSignature = signature
        this.lastImageryPlan = plan
        return {pending: true}
      }
      if (!this.partitionFit) {
        this.partitionFit = { signature: workSignature, plan: plan,
          work: ownMeshWork(this.partitionFitCache.fit(plan, imagery,
            modelFor), resources.values()) }
        // A candidate is not request demand until its complete UV footprint has
        // been priced. Publishing here starts I/O for a cut this same fit may
        // replace, revoking useful requests even without a camera/model change.
        // Keep previous demand while the bounded fit yields. Fitted incremental
        // cuts can still publish below; they need not reach final SSE first.
      }
      if (expired()) return { pending: true }
      for (;;) {
        const next = this.partitionFit.work.next()
        if (next.done) { plan = next.value; this.partitionFit = null; break }
        if (expired()) return { pending: true }
      }
      this.checkView(message)
      // Tighten blocking regions first, in every navigation mode. If they still
      // fail, measurementRefinements also checks passing bounds: their excess
      // demand can occupy shared quota. A safe cut needs no whole-view scan.
      const refinements=surfacePlan.measurementRefinements(plan,measure,imagery.refineBounds)
      if(refinements.length) {
        // This complete, fitted native cut already has safe coverage. A
        // private terrain candidate may admit it now, while tighter projection
        // measurements continue after publication. Partial measurement previews
        // above never carry this milestone.
        const admitted = epoch.planId ? {candidateReady:true, continuation:true,
          imageryPlan:Object.assign({},plan,{revision:++this.imageryPlanRevision,
            quality:Object.assign({},plan.quality,{planningComplete:false})}),
          measurements:exportMeasurements(measured)} : null
        for(const draw of refinements) {
          if (!measured.has(draw.resourceId)) continue
          if (!measured.get(draw.resourceId).conservative) epoch.precise.set(draw.resourceId, measured.get(draw.resourceId))
          epoch.exact.add(draw.resourceId)
          measured.delete(draw.resourceId)
        }
        this.measurementMeshIdentity=this.planningSignature=null
        return admitted || {pending:true}
      }
      if (plan.quality.planningComplete !== false && abi.acceptImagery) {
        abi.acceptImagery(plan, this.admissionEpoch)
      }
      plan.quality.occludedMeshCount = hidden.size
      plan.quality.visibilityRevision = hidden.size ? imagery.visibility.revision : 0
      plan.quality.refinableMeasurementCount = new Set(plan.draws
        .filter(draw => (measure(draw) || {}).refinable).map(draw => draw.resourceId)).size
      this.imageryLevels = plan.levels
      measurements = this.exportMeasurements(measured)
      plan.quality.measurementRegionCount = Array.from(measured.values()).reduce((n,m)=>n+(m.regions || []).length,0)
    }
    this.planningSignature = signature
    this.planSequence = frame.sequence
    this.lastImageryPlan = plan
    if (plan) plan.revision = ++this.imageryPlanRevision
    this.lastMeasurements = this.imageryMeasurements ? exportMeasurements(this.imageryMeasurements) : measurements
    if (!epoch.planId && coarse && plan && plan.quality.planningComplete === false &&
        plan.quality.meetsTarget === false) return {pending: true}
    // Preview deltas are not consumer receipts: the renderer can retain an old
    // cut and its measurements instead. Publish completed demand with its full
    // supporting snapshot, including revisions of already-known resource IDs.
    return { imageryPlan: plan, candidateReady:Boolean(epoch.planId), continuation:admissionPending,
      measurements: epoch.planId || plan && plan.quality.planningComplete !== false
        ? this.lastMeasurements : measurements }
  }

  partialImagery(plan, measured) {
    plan.revision = ++this.imageryPlanRevision
    return {continuation: true, imageryPlan: plan, measurements: this.exportMeasurements(measured)}
  }

  exportMeasurements(measured) {
    const changed = new Map()
    measured.forEach((value,id) => {
      if(this.publishedMeasurements.get(id) !== value) changed.set(id,value)
      this.publishedMeasurements.set(id,value)
    })
    return exportMeasurements(changed)
  }

  rememberMeasurements(signature, measured, resources) {
    this.measurementHistory.remember(signature, measured, resources)
  }

  discardPendingMesh() {
    const pending = this.pendingMesh
    this.pendingMesh = null
    if (pending && pending.productionTask) pending.productionTask.cancel()
    if (pending && pending.transferTask) pending.transferTask.cancel()
    if (pending && pending.prepared) {
      if (this.imageryJob && this.imageryJob.planId === pending.planId) this.clearPlanning()
      pending.prepared.release()
    }
    if (pending) this.abi.discardMeshPlan(pending.result.nativePlan)
  }

  discardFailedStep() {
    this.discardPendingMesh()
    if (this.frames.candidate) this.frames.discard(this.frames.candidate.frame.sequence)
    // A cancelled terrain publication does not invalidate immutable resources
    // already owned by the independent imagery snapshot.
  }

  clearImageryJob() {
    if (this.imageryJob) this.imageryJob.releaseMeshes()
    this.imageryJob = null
  }

  cancelImageryInputGrant(id) {
    const workspace = [this.imageryInputWorkspace, this.imageryReferenceWorkspace, this.imageryOutputWorkspace].find(value => value && value.id === id)
    if (!workspace || workspace.finished) return
    if (this.imageryTask) this.imageryTask.task.cancel()
    this.imageryTask = null
    this.imageryInputWorkspace = this.imageryReferenceWorkspace = this.imageryOutputWorkspace = null
  }

  clearImageryCut() {
    if (this.imageryTask) this.imageryTask.task.cancel()
    this.imageryTask = null
    this.imageryInputWorkspace = this.imageryReferenceWorkspace = this.imageryOutputWorkspace = null
    if (this.partitionFit) this.partitionFit.work.return()
    this.partitionFit = null
    this.partitionFitCache.clear()
    this.planSequence = null
    this.planningSignature = null
    this.lastImageryPlan = null
    this.lastMeasurements = null
  }

  clearPlanning() {
    this.clearImageryJob()
    this.clearImageryCut()
    if (this.measurementJob && this.measurementJob.work) this.measurementJob.work.return()
    if (this.measurementJob && this.measurementJob.boundsWork) this.measurementJob.boundsWork.return()
    this.measurementJob = null
    this.imagerySourceDraws = null
    this.imageryMeasurements = null
    this.measurementSignature = null
    this.publishedMeasurements.clear()
  }
}

function transferList(value) {
  const result = [], seen = new Set(), buffers = new Set()
  const visit = item => {
    if (!item || typeof item !== 'object' || seen.has(item)) return
    seen.add(item)
    if (ArrayBuffer.isView(item)) {
      if (!buffers.has(item.buffer)) {buffers.add(item.buffer); result.push(item.buffer)}
    } else if (Array.isArray(item)) item.forEach(visit)
    else if (typeof item === 'object') Object.keys(item).forEach(key => visit(item[key]))
  }
  visit(value)
  return result
}

function install(scope, options) {
  const host = new TerrainWorkerHost(options), controls = [], work = []
  const turn = new WorkerTurn(scope)
  const measurementSender = new MeasurementSender()
  let running = false, draining = false
  const nativeBytes = () => host.abi && !host.destroyed ? host.abi.meshPayloadBytes() : 0
  const nativeRevision = () => host.abi ? host.abi.nativeRevision : 0
  const heightBytes = () => host.abi && !host.destroyed ? host.abi.heightPayloadBytes() : 0
  const imageryBytes = () => host.abi && !host.destroyed ? host.abi.imageryPayloadBytes() : 0
  const imageryOutputBytes = () => host.abi && !host.destroyed ? host.abi.imageryOutputPayloadBytes() : 0
  const imageryReferenceRevision = () => host.abi ? host.abi.imageryReferenceRevision || 0 : 0
  const imageryReferenceBytes = () => host.abi && !host.destroyed ? host.abi.imageryReferencePayloadBytes() : 0
  const imageryInputBytes = () => host.abi && !host.destroyed ? host.abi.imageryInputPayloadBytes() : 0
  const recordBytes = () => host.abi && !host.destroyed ? host.abi.recordPayloadBytes() : 0
  const streams = new Map(), partitions = new Map()
  const respond = async message => {
    const previousCandidate = host.frames.candidate
    const measurementReset = message.type === 'destroy' || message.type === 'call' && message.method === 'loadManifest'
    if (measurementReset) measurementSender.clear()
    try {
      if (message.type === 'cancel-imagery') {
        host.clearPlanning()
        measurementSender.clear()
        scope.postMessage({type: 'native-ownership', measurementReset: true,
          nativeBytes: nativeBytes(), nativeRevision: nativeRevision(), recordBytes: recordBytes(), heightBytes: heightBytes(), imageryBytes: imageryBytes(), imageryOutputBytes: imageryOutputBytes(), imageryInputBytes: imageryInputBytes(), imageryReferenceBytes: imageryReferenceBytes(), imageryReferenceRevision: imageryReferenceRevision()})
        return
      }
      if (message.type === 'destroy' || message.type === 'call' && message.method === 'loadManifest') {
        partitions.forEach(job => { job.cancelled = true })
      }
      if (message.stream && message.type === 'imagery' && !message.planId) {
        const surface = host.frames.candidate || host.frames.presented
        if (surface) message.sequence = surface.frame.sequence
      }
      let value
      if (!message.cancelled) value = await host.handle(message)
      if (message.cancelled) {
        if (partitionWork(message.type)) host.cancelPartition(message.id)
        else if (!message.rebase) host.clearPlanning()
        else if (message.inputGrant || message.referenceGrant || message.outputGrant)
          host.cancelImageryInputGrant((message.inputGrant || message.referenceGrant || message.outputGrant).id)
        value = {superseded: true}
      }
      const inputReceipt = message.inputGrant && (!host.imageryInputWorkspace ||
        host.imageryInputWorkspace.id !== message.inputGrant.id || host.imageryInputWorkspace.finished)
      const referenceReceipt = message.referenceGrant && (!host.imageryReferenceWorkspace ||
        host.imageryReferenceWorkspace.id !== message.referenceGrant.id || host.imageryReferenceWorkspace.finished)
      const outputReceipt = message.outputGrant && (!host.imageryOutputWorkspace ||
        host.imageryOutputWorkspace.id !== message.outputGrant.id || host.imageryOutputWorkspace.finished)
      if ((inputReceipt || referenceReceipt || outputReceipt) && value) value.inputReceipt = true
      const progress = Boolean(!message.cancelled && value &&
        !value.candidateReady && !imageryWorkKind(value) && !inputReceipt && !referenceReceipt && !outputReceipt &&
        (partitionWork(message.type) || message.type === 'materialize' ? value.pending
          : message.stream && (value.pending || value.continuation)))
      // The consumer still receives the complete supporting snapshot. Unchanged
      // immutable regions use references to successfully transmitted versions.
      const transmission = value && value.measurements
        ? measurementSender.prepare(value.measurements, new Set([...host.frames.resources.keys(),
          ...(host.pendingMesh && host.pendingMesh.prepared ? host.pendingMesh.prepared.surface.resources.keys() : [])])) : null
      if (transmission) value = Object.assign({}, value, {measurements: transmission.packet})
      scope.postMessage({ id: message.id, value, progress, measurementReset,
        nativeBytes: nativeBytes(), nativeRevision: nativeRevision(), recordBytes: recordBytes(), heightBytes: heightBytes(), imageryBytes: imageryBytes(), imageryOutputBytes: imageryOutputBytes(), imageryInputBytes: imageryInputBytes(), imageryReferenceBytes: imageryReferenceBytes(), imageryReferenceRevision: imageryReferenceRevision() }, transferList(value))
      if (transmission) transmission.commit()
      if (progress) work.push(message)
      else { streams.delete(message.id); partitions.delete(message.id) }
    } catch (error) {
      if (partitionWork(message.type)) host.cancelPartition(message.id)
      if (['step', 'replacement', 'materialize'].includes(message.type) && !previousCandidate) host.discardFailedStep()
      streams.delete(message.id)
      partitions.delete(message.id)
      scope.postMessage(error.superseded
        ? { id: message.id, measurementReset, value: { superseded: true }, nativeBytes: nativeBytes(), nativeRevision: nativeRevision(), recordBytes: recordBytes(), heightBytes: heightBytes(), imageryBytes: imageryBytes(), imageryOutputBytes: imageryOutputBytes(), imageryInputBytes: imageryInputBytes(), imageryReferenceBytes: imageryReferenceBytes(), imageryReferenceRevision: imageryReferenceRevision() }
        : { id: message.id, measurementReset, error: common.redactSensitiveText(error.message || String(error)),
          status: error.status, requests: error.requests, nativeBytes: nativeBytes(), nativeRevision: nativeRevision(), recordBytes: recordBytes(), heightBytes: heightBytes(), imageryBytes: imageryBytes(), imageryOutputBytes: imageryOutputBytes(), imageryInputBytes: imageryInputBytes(), imageryReferenceBytes: imageryReferenceBytes(), imageryReferenceRevision: imageryReferenceRevision() })
    }
  }
  const drainControls = async () => {
    if (draining) return
    draining = true
    try {
      const started = Date.now()
      while (controls.length) {
        const urgent = controls.findIndex(m => ['retain', 'present', 'discard', 'discard-plan'].includes(m.type))
        await respond(controls.splice(urgent < 0 ? 0 : urgent, 1)[0])
        if (Date.now() - started >= 4) break
      }
    } finally { draining = false }
  }
  host.yieldWork = async () => {
    await turn.wait()
    await drainControls()
    // Coarsening owns a bounded turn even with same-view work queued. New
    // camera notifications still interrupt it at the next slice boundary.
    return !work.length || host.coarseningRevision === host.latestViewRevision
  }
  const pump = async () => {
    if (running) return
    running = true
    try {
      while (work.length || controls.length) {
        await drainControls()
        if (work.length) {
          const isTerrain = m => m.type === 'step' || m.type === 'advance' || m.type === 'terrain-continue' || m.type === 'replacement' || m.type === 'materialize'
          const terrain = work.findIndex(isTerrain)
          const background = work.findIndex(m => !isTerrain(m))
          const index = terrain >= 0 && (!host.backgroundTurn || background < 0) ? terrain :
            background >= 0 ? background : 0
          host.backgroundTurn = isTerrain(work[index])
          await respond(work.splice(index, 1)[0])
          // A stream owns no timer when idle. Between bounded batches allow
          // view notifications, receipts and new work to enter the queue.
          if (work.length) await turn.wait()
        }
      }
    } finally { running = false; turn.close() }
  }
  scope.onmessage = event => {
    const message = event.data
    if (message.type === 'cancel-imagery') {
      if (message.all) {
        streams.forEach(stream => { stream.cancelled = true; stream.rebase = false })
        // A compatible rebase may be idle between RPCs while still owning a
        // projection iterator. Release it at a task boundary, never mid-slice.
        work.push({type: 'cancel-imagery'})
        pump()
        return
      }
      const stream = streams.get(message.id)
      if (stream) {
        stream.cancelled = true
        stream.rebase = message.rebase === true
      }
      return
    }
    if (message.type === 'cancel-partition') {
      const job = partitions.get(message.id)
      if (job) { job.cancelled = true; host.cancelPartition(message.id) }
      return
    }
    if (partitionWork(message.type)) partitions.set(message.id, message)
    if (message.stream) streams.set(message.id, message)
    if (message.type === 'view') {
      host.observeView(message)
      return
    }
    const control = ['retain', 'present', 'discard', 'discard-plan', 'terrain-cancel', 'trim-heights', 'trim-imagery-references'].includes(message.type) ||
      message.type === 'call' && ['submitRecord', 'failRecord', 'noDataRecord', 'retryRecord', 'computeAtmosphere',
        'submitHeightQueryRecord', 'heightQueryUnavailable', 'endHeightQuery'].includes(message.method)
    ;(control ? controls : work).push(message)
    pump()
  }
}

module.exports = { TerrainWorkerHost, transferList, install }
