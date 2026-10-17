const {NativePayloadBudget} = require('../../sdk/js/resources/native_payload_budget')
const {imageryWorkKind} = require('../../sdk/js/resources/imagery_input_workspace')
const {runHeightWork} = require('../../sdk/js/terrain/height_work')
const common = require('../../sdk/js/core/terra_globe_common')
const {terrainRecordBytes} = require('../../sdk/js/terrain/terrain_record')
const { cameraSnapshot } = require('../../sdk/js/camera/terra_camera_snapshot')
const surfacePlan = require('../../sdk/js/terrain/terra_surface_plan')
const {MeshCopyPlan} = require('../../sdk/js/resources/mesh_coordinates')
const {changedReplacementGroups} = require('../../sdk/js/terrain/surface_replacement')
const {NativeMeshBudget} = require('../../sdk/js/resources/native_mesh_budget')
const { WORKER_PROTOCOL } = require('./worker_protocol')
const {MeasurementReceiver} = require('./measurement_transport')
let nextGeneration = 1

class TerrainWorkerClient {
  constructor(worker, options) {
    this.worker = worker
    this.options = options || {}
    this.pending = new Map()
    this.nextId = 1
    this.destroyed = false
    this.incrementalLayout = true
    this.isWorker = true
    this.lastMemoryBytes = 0
    this.viewRevision = 0
    this.nativeRevision = 0
    this.imageryReferenceRevision = 0
    this.measurementReceiver = new MeasurementReceiver()
    this.generation = nextGeneration++
    worker.onmessage = event => this.receive(event.data)
    worker.onerror = event => {
      this.crash(new Error(event.message || 'Terrain Worker failed'))
    }
  }

  static async create(options) {
    const worker = options.workerFactory ? options.workerFactory(options.workerUrl) : new Worker(options.workerUrl)
    const client = new TerrainWorkerClient(worker, options)
    const controller = options.wasmBytes ? null : new AbortController()
    const timer = controller ? setTimeout(() => controller.abort(), 15000) : null
    try {
      let bytes = options.wasmBytes
      if (!bytes) {
        const response = await fetch(options.wasmUrl, { cache: 'no-store', signal: controller.signal })
        common.invariant(response.ok, `Worker Wasm returned HTTP ${response.status}`)
        bytes = await response.arrayBuffer()
      }
      client.wasmBytes = bytes.slice(0)
      const ready = await client.send({ type: 'initialize', protocol: WORKER_PROTOCOL, bytes }, [bytes])
      common.invariant(ready && ready.protocol === WORKER_PROTOCOL, 'Terrain Worker protocol mismatch')
      return client
    } catch (error) {
      client.destroy()
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  send(message, transfer, onProgress) {
    if (this.destroyed) return Promise.reject(new Error('Terrain Worker is destroyed'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timeout = () => {
        const error = new Error(`Terrain Worker ${message.type} timed out`)
        this.crash(error)
      }
      const timer = setTimeout(timeout, this.options.workerTimeoutMs || 30000)
      this.pending.set(id, { resolve, reject, timer, timeout, onProgress, type: message.type })
      try { this.worker.postMessage(Object.assign({ id }, message), transfer || []) }
      catch (error) { this.crash(error) }
    })
  }

  receive(message) {
    if (this.destroyed) return
    // Ownership reports remain authoritative after RPC cancellation. Idle
    // cancellation can also end the last native loan without another request.
    if (!Number.isSafeInteger(message.nativeRevision) || message.nativeRevision < this.nativeRevision ||
        !Number.isSafeInteger(message.recordBytes) || message.recordBytes < 0 ||
        !Number.isSafeInteger(message.heightBytes) || message.heightBytes < 0 ||
        !Number.isSafeInteger(message.imageryBytes) || message.imageryBytes < 0 ||
        !Number.isSafeInteger(message.imageryReferenceRevision) || message.imageryReferenceRevision < this.imageryReferenceRevision ||
        !Number.isSafeInteger(message.imageryReferenceBytes) || message.imageryReferenceBytes < 0 ||
        !Number.isSafeInteger(message.imageryOutputBytes) || message.imageryOutputBytes < 0 ||
        !Number.isSafeInteger(message.imageryInputBytes) || message.imageryInputBytes < 0) {
      this.crash(new Error('Terrain Worker native ownership revision is invalid')); return
    }
    this.nativeRevision = message.nativeRevision
    this.imageryReferenceRevision = message.imageryReferenceRevision
    if (this.nativeBudget) {
      try { this.nativeBudget.observe(message.nativeBytes) }
      catch (error) { this.crash(error); return }
    }
    if (this.recordBudget) {
      try { this.recordBudget.observe(message.recordBytes) }
      catch (error) { this.crash(error); return }
    }
    this.nativeRecordBytes = message.recordBytes
    if (this.heightBudget) {
      try { this.heightBudget.observe(message.heightBytes) }
      catch (error) { this.crash(error); return }
    }
    this.nativeHeightBytes = message.heightBytes
    this.nativeImageryBytes = message.imageryBytes
    if (this.imageryInputBudget) {
      try { this.imageryInputBudget.observe(message.imageryInputBytes) }
      catch (error) { this.crash(error); return }
    }
    if (this.imageryReferenceBudget) {
      try { this.imageryReferenceBudget.observe(message.imageryReferenceBytes) }
      catch (error) { this.crash(error); return }
    }
    this.nativeImageryReferenceBytes = message.imageryReferenceBytes
    this.nativeImageryInputBytes = message.imageryInputBytes
    if (this.imageryOutputBudget) {
      try { this.imageryOutputBudget.observe(message.imageryOutputBytes) }
      catch (error) { this.crash(error); return }
    }
    this.nativeImageryOutputBytes = message.imageryOutputBytes
    if (message.nativeBytes !== undefined) this.nativeBytes = message.nativeBytes
    if (message.measurementReset) this.measurementReceiver.clear()
    if (message.value && message.value.measurements) {
      try { message.value.measurements = this.measurementReceiver.receive(message.value.measurements) }
      catch (error) { this.crash(error); return }
    }
    // A cancelled RPC still advances the transport's reference state, even
    // though its result must not be adopted by the renderer.
    const pending = this.pending.get(message.id)
    if (!pending) return
    if (pending.type === 'imagery' && message.value && message.value.measurementHistory) {
      this.measurementHistory = message.value.measurementHistory
      this.imageryPlanning = {
        viewRevision: message.value.viewRevision, modelRevision: message.value.modelRevision,
        ageMs: message.value.cameraPlanAgeMs, settledRebases: message.value.settledRebases,
        stage: message.value.progress ? message.value.progress.stage :
          message.value.imageryPlan && message.value.imageryPlan.quality.planningComplete ? 'complete' : 'planning'
      }
    }
    clearTimeout(pending.timer)
    if (message.progress) {
      pending.timer = setTimeout(pending.timeout, this.options.workerTimeoutMs || 30000)
      try { if (pending.onProgress) pending.onProgress(message.value) }
      catch (error) {
        clearTimeout(pending.timer)
        this.pending.delete(message.id)
        this.worker.postMessage({type: 'cancel-imagery', id: message.id})
        pending.reject(error)
      }
      return
    }
    this.pending.delete(message.id)
    if (message.error) pending.reject(Object.assign(new Error(message.error),
      {status: message.status, requests: message.requests}))
    else pending.resolve(message.value)
  }

  fail(error) {
    this.pending.forEach(pending => { clearTimeout(pending.timer); pending.reject(error) })
    this.pending.clear()
  }

  crash(error) {
    if (this.destroyed) return
    this.destroyed = true
    this.terminateProducer(error)
    if (this.options.onFatal) this.options.onFatal(error)
  }

  async call(method, ...args) {
    return this.send({ type: 'call', method, args })
  }

  command(method, ...args) {
    this.call(method, ...args).catch(error => {
      if (!this.destroyed && this.options.onError) this.options.onError(error)
    })
  }

  loadManifest(manifest) {
    return this.produceRecord(4 * manifest.patchDimension * manifest.patchDimension,
      'loadManifest', [manifest])
  }

  produceRecord(bytes, method, args) {
    const reset = method === 'loadManifest'
    const send = recordCreditBytes => this.send({type: 'call', method, args, recordCreditBytes}).then(value => {
      if (reset) this.manifest = args[0]
      return value
    })
    if (!this.recordBudget) return send(bytes)
    return reset ? this.recordBudget.runReset(bytes, send) : this.recordBudget.run(bytes, send)
  }
  notifyView() {
    const signature = JSON.stringify([this.viewport, this.camera, this.target])
    if (signature === this.viewSignature || this.destroyed) return
    this.viewSignature = signature
    this.worker.postMessage({ type: 'view', revision: ++this.viewRevision,
      camera: Object.assign({}, this.camera, this.target), viewport: this.viewport,
      snapshot: this.manifest && this.camera && this.viewport ? this.getCameraSnapshot() : null })
  }
  setViewport(width, height, fovRadians) { this.viewport = { width, height, fovRadians }; this.notifyView() }
  setCamera(camera) {
    this.camera = Object.assign({}, camera)
    // A runtime camera contains its complete target. Publish it atomically so
    // the next selection cannot capture a new target with an old orientation.
    if (camera.longitudeDegrees !== undefined) {
      this.target = {longitudeDegrees: camera.longitudeDegrees, latitudeDegrees: camera.latitudeDegrees}
    } else if (camera.x !== undefined) this.target = {x: camera.x, y: camera.y}
    this.notifyView()
  }
  setGlobeTarget(longitudeDegrees, latitudeDegrees) { this.target = { longitudeDegrees, latitudeDegrees }; this.notifyView() }
  setPlanarTarget(x, y) { this.target = { x, y }; this.notifyView() }
  setPlanarLevel(level) { this.command('setPlanarLevel', level) }
  recordBytes(kind, bytes) {
    bytes = terrainRecordBytes(this.manifest, kind, bytes)
    // Structured clone includes the backing buffer, not only the visible view.
    return bytes.byteOffset || bytes.byteLength !== bytes.buffer.byteLength ? bytes.slice() : bytes
  }
  submitRecord(kind, key, bytes) {
    const dimension = this.manifest.patchDimension + (kind === 1 ? 1 : 0)
    return this.produceRecord(4 * dimension * dimension, 'submitRecord',
      [kind, key, this.recordBytes(kind, bytes)])
  }
  noDataRecord(key) { return this.call('noDataRecord', key) }
  failRecord(kind, key) { this.command('failRecord', kind, key) }
  retryRecord(kind, key) { this.command('retryRecord', kind, key) }
  computeAtmosphere(options) { return this.call('computeAtmosphere', options) }
  sampleTerrain(u, v) { return this.call('sampleTerrain', u, v) }
  beginHeightQuery(options) { return this.call('beginHeightQuery', options) }
  stepHeightQuery(id, maximumWork) { return this.call('stepHeightQuery', id, maximumWork) }
  submitHeightQueryRecord(id, kind, key, bytes) { return this.call('submitHeightQueryRecord', id, kind, key, this.recordBytes(kind, bytes)) }
  heightQueryUnavailable(id, kind, key, failed) { return this.call('heightQueryUnavailable', id, kind, key, failed) }
  endHeightQuery(id) { return this.call('endHeightQuery', id) }
  getHeightQueryRegion(id, maximumValues) { return this.call('getHeightQueryRegion', id, maximumValues) }
  getCameraSnapshot() {
    return cameraSnapshot(this.manifest, Object.assign({}, this.camera, this.target), this.viewport)
  }
  memoryBytes() { return this.lastMemoryBytes }
  imageryPayloadBytes() { return this.nativeImageryBytes || 0 }
  imageryOutputPayloadBytes() { return this.nativeImageryOutputBytes || 0 }
  reclaimImageryReferences(needed) {
    return require('../../sdk/js/resources/imagery_reference_reclamation').reclaimImageryReferences(this, needed,
      (bytes, restart) => this.send({type:'trim-imagery-references', needed:bytes, restart}),
      () => new Promise(resolve => setTimeout(resolve, 0)))
  }

  imageryReferencePayloadBytes() { return this.nativeImageryReferenceBytes || 0 }

  imageryInputPayloadBytes() { return this.nativeImageryInputBytes || 0 }
  presentFrame(sequence) { return this.send({ type: 'present', sequence }) }
  retainMeshes(sequence, draws) { return this.send({ type: 'retain', sequence, draws }) }
  discardFrame(sequence) { return this.send({ type: 'discard', sequence }) }
  createPartitionTask(resourceId, cells, maximumBytes) {
    common.invariant(Number.isSafeInteger(maximumBytes) && maximumBytes >= 0, 'Partition output credit is required')
    return this.partitionTask({type: 'partition', resourceId, cells, maximumBytes})
  }
  createPartitionPlanTask(resourceId, cells) {
    return this.partitionTask({type: 'partition-plan', resourceId, cells})
  }
  createPartitionGroupPlanTask(rows, onRows) {
    return this.partitionTask({type: 'partition-group-plan', rows}, value => onRows(value.rows))
  }
  createMeshPartitionPlanTask(planId, rows, maximumBytes, onRows) {
    return this.partitionTask({type: 'mesh-partition-plan', planId, maximumBytes,
      rows: rows.map(row => ({resourceId: row.draw.resourceId, cells: row.cells}))}, value => onRows(value.rows))
  }
  partitionTask(message, onProgress) {
    const id = this.nextId
    let cancelled = false, failure
    const cancel = () => {
      cancelled = true
      if (!this.destroyed && this.pending.has(id)) {
        try { this.worker.postMessage({type: 'cancel-partition', id}) }
        catch (error) { this.crash(error) }
      }
    }
    const progress = value => {
      if (!cancelled && onProgress) {
        try { if (onProgress(value) === false) cancel() }
        catch (error) { failure = error; cancel() }
      }
    }
    const promise = this.send(message, [], progress).then(result => {
      if (!(result && result.superseded)) progress(result)
      if (failure) throw failure
      return cancelled || result && result.superseded ? null : result
    })
    // A callback failure waits for the cancellation receipt too. The caller
    // must not refund work credit while the producer still owns its input.
    return {promise, cancel}
  }

  async planImagery(sequence, imagery, onProgress, planId) {
    const message = { stream: Boolean(onProgress), type: 'imagery', sequence, imagery, viewRevision: this.viewRevision,
      camera: Object.assign({}, this.camera, this.target), viewport: this.viewport,
      snapshot: this.getCameraSnapshot(), planId }
    try {
      let result = await this.send(message, [], onProgress)
      while (imageryWorkKind(result)) {
        const kind = imageryWorkKind(result)
        const quote = result[kind + 'Work']
        const budget = kind === 'output' ? this.imageryOutputBudget :
          kind === 'reference' ? this.imageryReferenceBudget : this.imageryInputBudget
        common.invariant(budget, 'Imagery production requires a shared ledger')
        common.invariant(Number.isSafeInteger(quote.id) && quote.id > 0 &&
          Number.isSafeInteger(quote.bytes) && quote.bytes > 0, 'Invalid imagery work quote')
        result = await budget.tryRun(quote.bytes, bytes =>
          this.send({...message, stream:true, [kind + 'Grant']:{id:quote.id, bytes}}, [], onProgress),
          kind === 'reference' ? Math.max(quote.bytes, 65536) : quote.bytes)
      }
      return result
    } catch (error) {
      if (!this.destroyed) this.cancelImagery()
      if (error.status === 9 && this.imageryInputBudget)
        error.capacityRevision = this.imageryInputBudget.ledger.availabilityRevision
      throw error
    }
  }

  cancelImagery(previous, next) {
    if (!previous && !next) {
      this.worker.postMessage({type: 'cancel-imagery', all: true})
      return
    }
    const signature = value => JSON.stringify(Object.assign({}, value,
      {visibility: undefined, admissionRevision: undefined}))
    const rebase = Boolean(previous && next && signature(previous) === signature(next))
    this.interruptImagery(rebase)
  }

  // End the RPC at a slice boundary while retaining compatible projection
  // work. The host validates the next candidate before reusing that snapshot.
  suspendImagery() { this.interruptImagery(true) }

  interruptImagery(rebase) {
    this.pending.forEach((pending, id) => {
      if (pending.type === 'imagery') this.worker.postMessage({type: 'cancel-imagery', id, rebase})
    })
  }

  async step(threshold, budget, frames, imagery) {
    this.setResourceLedger(frames.ledger)
    let selected = await this.requestTerrain({ type: 'step', threshold, budget, viewRevision: this.viewRevision,
      camera: Object.assign({}, this.camera, this.target), viewport: this.viewport,
      generation: this.generation,
      residentIds: Array.from(frames.resources.keys()), needsIndices: !frames.indices, imagery })
    if (selected.superseded) return selected
    if (frames.onPreparation) frames.onPreparation(selected)
    const target = selected
    let selectedGroups
    let native = selected.nativePlan
    const forecastRequired = frames.evaluateCandidate && imagery && !imagery.terrainBound
    const previous = frames.presented
    const unchangedSurface = forecastRequired && previous && previous.updateState &&
      previous.updateState.workerGeneration === this.generation &&
      previous.frame.coverageComplete && target.frame.coverageComplete &&
      !target.frame.omittedDrawCount && previous.draws.length === selected.draws.length &&
      selected.draws.every((draw, i) => ['resourceId', 'textureResourceId', 'flags', 'firstIndex', 'indexCount']
        .every(key => draw[key] === previous.draws[i][key]))
    // A metadata-only selection creates no new surface to map. Keep the owned
    // display footprint and let ordinary imagery planning follow the camera;
    // waiting for another private forecast would postpone the changed model
    // already progressing behind this identical cut. Output admission below
    // still protects existing geometry/UV and any actual destination work.
    const candidateImagery = forecastRequired && !unchangedSurface
    let boundaryBytes = candidateImagery && frames.presented &&
      frames.presented.frame.coverageComplete !== false && target.frame.coverageComplete &&
      !target.frame.omittedDrawCount && target.replacementPlan && target.replacementPlan.atomic
      ? target.boundaryBytes : 0
    const refine = async stageCredit => {
      let scratch
      try {
        const calculate = credit => this.send({type: 'replacement', planId: native.id, maximumBytes: credit.bytes})
        if (stageCredit) {
          const proof = await calculate(stageCredit)
          boundaryBytes = 0
          return proof
        }
        const refusal = {}
        scratch = await this.reserveNativeWork('terrain-boundary-work', selected.boundaryBytes,
          () => frames.ledger.reserve('terrain-boundary-work', selected.boundaryBytes, [], [], [], refusal))
        if (!scratch) throw Object.assign(new Error('Boundary planning capacity is occupied'),
          {status: 9, requests: selected.requests, modelRevision: selected.modelRevision,
            capacityShortfallBytes: refusal.shortfallBytes, capacityRevision: frames.ledger.availabilityRevision})
        const proof = await calculate(scratch)
        boundaryBytes = 0
        return proof
      } finally { if (scratch) scratch.release() }
    }
    selected.draws.forEach(draw => { draw.workerGeneration = this.generation })
    const boundaryStage = {
      get bytes() { return boundaryBytes },
      async run(credit) {
        target.replacementPlan = await refine(credit)
        common.invariant(target.replacementPlan && !target.replacementPlan.atomic,
          'Candidate production requires a complete boundary proof')
      }
    }
    let reservation, outputs, copies
    try {
      const admitted = await frames.admitProduction(selected, value => {
        value.draws.forEach(draw => { draw.workerGeneration = this.generation })
        const next = new MeshCopyPlan(frames, value.draws)
        if (copies) copies.release()
        copies = next
        return copies.bytes
      }, (bytes, acquire) => this.reserveNativeWork('mesh-transfer', bytes, acquire),
      groups => {
        selectedGroups = groups
        return this.send({type: 'select-groups', planId: native.id, groups})
      }, refine, boundaryStage)
      selected = admitted.packet; reservation = admitted.credit; outputs = admitted.outputs; native = selected.nativePlan
    }
    catch (error) {
      if (copies) copies.release()
      if (!this.destroyed) await this.send({type: 'discard-plan', planId: native.id})
      if (error.status === 9) { error.requests = selected.requests; error.modelRevision = selected.modelRevision;
        error.capacityRevision = frames.ledger.availabilityRevision }
      throw error
    }
    let result
    let failure
    const shrinkPreparedSelection = async () => {
      if (!frames.presented || frames.presented.frame.coverageComplete === false ||
          !target.frame.coverageComplete || target.frame.omittedDrawCount || !target.replacementPlan) return false
      if (target.replacementPlan.atomic) target.replacementPlan = await refine()
      common.invariant(target.replacementPlan && !target.replacementPlan.atomic,
        'Late selection requires a native boundary proof')
      const allowed = selectedGroups && new Set(selectedGroups)
      const groups = changedReplacementGroups(target.replacementPlan, frames.presented.draws, target.draws)
        .filter(item => !allowed || allowed.has(item.index))
      if (groups.length <= 1) return false
      // Nested subsets retain complete native seam groups and only discard
      // already produced members. No trial recreates an array released above.
      selectedGroups = groups.slice(0, Math.floor(groups.length / 2)).map(item => item.index).sort((a,b) => a-b)
      const next = await this.send({type:'select-groups', planId:native.id, groups:selectedGroups})
      next.draws.forEach(draw => {draw.workerGeneration = this.generation})
      result = copies.reselect(result, next)
      selected = next; native = next.nativePlan
      return true
    }
    try {
      if (outputs && !outputs.valid()) throw Object.assign(new Error('Mesh destination was invalidated'), {status: 9})
      this.nativeBudget.begin(reservation.split(native.additionalBytes, 'reserved', 'mesh-native'))
      copies.allocate(reservation)
      result = await this.send({type: 'materialize', sequence: selected.sequence, planId: native.id,
        maximumNativeBytes: native.additionalBytes, residentTextureIds: copies.residentTextureIds})
      this.nativeBudget.finish()
      // Inherited display images and their complete new-mesh UV footprint can
      // already be owned by the initial output transaction. That coverage
      // receipt allows geometry handoff; it makes no current-view SSE claim.
      // Missing images/destinations still require the private forecast below.
      const residentCoverage = outputs && outputs.hasResidentCoverage && outputs.hasResidentCoverage()
      if (candidateImagery && !residentCoverage) {
        if (outputs) { outputs.release(); outputs = null }
        if (frames.beginForecast) frames.beginForecast()
        for (;;) {
          try {
            let forecast
            do {
              forecast = await this.planImagery(selected.sequence, imagery, () => {}, native.id)
              if (forecast.superseded) throw Object.assign(new Error('Candidate forecast was superseded'), {superseded:true})
            } while (!forecast.candidateReady)
            common.invariant(forecast.imageryPlan && forecast.imageryPlan.quality.coverageGuaranteed &&
              !forecast.imageryPlan.quality.rebuilding,
            'Candidate imagery has no complete admitted cut')
            const members = new Set(selected.draws.map(draw => draw.resourceId))
            common.invariant(forecast.imageryPlan.draws.every(draw => members.has(draw.resourceId)),
              'Candidate imagery references another terrain selection')
            result.imageryPlan = forecast.imageryPlan
            result.measurements = forecast.measurements
            result.imageryViewRevision = forecast.viewRevision
            outputs = await frames.evaluateCandidate(Object.assign({}, selected, result, {nativePlan: native}), forecast)
            if (!outputs) throw Object.assign(new Error('Candidate imagery capacity is occupied'),
              {status:9, requests:selected.requests, modelRevision:selected.modelRevision})
            break
          } catch (error) {
            if (error.status !== 9 || !await shrinkPreparedSelection()) throw error
          }
        }
      }
      if (outputs && !outputs.valid()) throw Object.assign(new Error('Candidate outputs were invalidated'), {status:9})
      const accepted = await this.send({type:'commit-mesh', planId:native.id})
      result.updateState = accepted.updateState
      const indices = result.indices || frames.indices
      this.lastMemoryBytes = result.memoryBytes
      result.updateState.workerGeneration = this.generation
      const frame = copies.adopt(Object.assign({}, result, {outputs}), (resource, draw) => {
        resource.model = surfacePlan.attachSurface(resource.model, resource.positions,
          resource.textureUv, indices, draw.firstIndex, draw.indexCount)
      })
      outputs = null
      return frame
    } catch (error) {
      failure = error
      if (error.status === 9) {
        error.requests = selected.requests
        error.modelRevision = selected.modelRevision
        error.capacitySelectedBytes = require('../../sdk/js/resources/mesh_coordinates').meshCutBytes(selected.draws)
      }
      if (!this.destroyed) {
        await this.send({type: 'discard-plan', planId: native.id})
        await this.discardFrame(selected.sequence)
      }
      throw error
    } finally {
      this.nativeBudget.finish()
      reservation.release()
      if (outputs) outputs.release()
      copies.release()
      if (failure && failure.status === 9) failure.capacityRevision = frames.ledger.availabilityRevision
    }
  }

  setResourceLedger(ledger) {
    if (!this.imageryOutputBudget || this.imageryOutputBudget.ledger !== ledger) {
      common.invariant(!this.imageryOutputBudget || !this.imageryOutputBudget.credits.size,
        'Imagery output ledger cannot change during production')
      const next = new NativePayloadBudget(ledger, 'imagery-output-native', this.imageryOutputPayloadBytes())
      if (this.imageryOutputBudget) this.imageryOutputBudget.close()
      this.imageryOutputBudget = next
    }
    if (!this.imageryReferenceBudget || this.imageryReferenceBudget.ledger !== ledger) {
      common.invariant(!this.imageryReferenceBudget || !this.imageryReferenceBudget.credits.size,
        'Imagery reference ledger cannot change during production')
      const next = new NativePayloadBudget(ledger, 'imagery-reference-native', this.imageryReferencePayloadBytes(), {
        revision: () => this.imageryReferenceRevision,
        trim: needed => this.reclaimImageryReferences(needed),
        failed: error => { if (!this.destroyed && this.options.onError) this.options.onError(error) }
      })
      if (this.imageryReferenceBudget) this.imageryReferenceBudget.close()
      this.imageryReferenceBudget = next
    }
    if (!this.imageryInputBudget || this.imageryInputBudget.ledger !== ledger) {
      common.invariant(!this.imageryInputBudget || !this.imageryInputBudget.credits.size,
        'Imagery input ledger cannot change during production')
      const next = new NativePayloadBudget(ledger, 'imagery-input-native', this.imageryInputPayloadBytes())
      if (this.imageryInputBudget) this.imageryInputBudget.close()
      this.imageryInputBudget = next
    }
    if (this.nativeBudget && this.nativeBudget.ledger !== ledger) {
      common.invariant(!this.nativeBudget.actual && !this.nativeBudget.credit,
        'Native mesh ledger cannot change while occupied')
      this.nativeBudget.close(); this.nativeBudget = null
    }
    if (!this.nativeBudget) this.nativeBudget = new NativeMeshBudget(ledger, this.nativeBytes || 0, {
      revision: () => this.nativeRevision,
      trim: needed => this.send({type: 'trim-native', needed}),
      failed: error => { if (!this.destroyed && this.options.onError) this.options.onError(error) }
    })
    common.invariant(this.nativeBudget.ledger === ledger, 'Native mesh ledger cannot change')
    if (!this.recordBudget || this.recordBudget.ledger !== ledger) {
      common.invariant(!this.recordBudget || !this.recordBudget.credits.size && !this.recordBudget.queue.pending.length,
        'Native record ledger cannot change during production')
      const next = new NativePayloadBudget(ledger, 'terrain-record-native', this.nativeRecordBytes || 0, {
        revision: () => this.nativeRevision,
        trim: needed => this.send({type: 'trim-records', needed}),
        failed: error => { if (!this.destroyed && this.options.onError) this.options.onError(error) }
      })
      if (this.recordBudget) this.recordBudget.close()
      this.recordBudget = next
    }
    if (!this.heightBudget || this.heightBudget.ledger !== ledger) {
      common.invariant(!this.heightBudget || !this.heightBudget.credits.size,
        'Native height ledger cannot change during production')
      const next = new NativePayloadBudget(ledger, 'terrain-height-native', this.nativeHeightBytes || 0, {
        revision: () => this.nativeRevision,
        trim: needed => this.send({type: 'trim-heights', needed}),
        failed: error => { if (!this.destroyed && this.options.onError) this.options.onError(error) }
      })
      if (this.heightBudget) this.heightBudget.close()
      this.heightBudget = next
    }
  }

  async reserveNativeWork(owner, bytes, acquire = () => this.nativeBudget.ledger.reserve(owner, bytes)) {
    let lease = acquire()
    if (!lease) { await this.nativeBudget.ledger.reclamation.pending; lease = acquire() }
    return lease
  }

  closeNativeBudget() {
    if (this.imageryOutputBudget) this.imageryOutputBudget.close()
    this.measurementReceiver.clear()
    if (this.imageryReferenceBudget) this.imageryReferenceBudget.close()
    if (this.nativeBudget) this.nativeBudget.close()
    if (this.recordBudget) this.recordBudget.close()
    if (this.heightBudget) this.heightBudget.close()
    if (this.imageryInputBudget) this.imageryInputBudget.close()
  }

  terminateProducer(error) {
    if (this.imageryOutputBudget) this.imageryOutputBudget.retire()
    if (this.imageryReferenceBudget) this.imageryReferenceBudget.retire()
    if (this.nativeBudget) this.nativeBudget.retire()
    if (this.recordBudget) this.recordBudget.retire()
    if (this.heightBudget) this.heightBudget.retire()
    if (this.imageryInputBudget) this.imageryInputBudget.retire()
    const terminated = this.worker.terminate()
    const completed = () => { this.nativeImageryBytes = this.nativeImageryInputBytes = this.nativeImageryReferenceBytes = this.nativeImageryOutputBytes = 0; this.closeNativeBudget(); this.fail(error) }
    // Browser termination is synchronous; Node/platform adapters can return
    // an explicit termination receipt. Rejected RPCs do not refund producers.
    if (terminated && typeof terminated.then === 'function') {
      this.termination = terminated.then(completed)
      this.termination.catch(error => { if (this.options.onError) this.options.onError(error) })
    } else completed()
    return this.termination
  }

  requestTerrain(message) {
    common.invariant(this.heightBudget, 'Terrain production requires a shared ledger')
    let workId
    return runHeightWork(async bytes => {
      const result = await this.send(workId === undefined ? message
        : {type: 'terrain-continue', workId, heightCreditBytes: bytes})
      if (result.heightPending) {
        common.invariant(Number.isSafeInteger(result.workId) && result.workId > 0,
          'Invalid terrain work identity')
        workId = result.workId
      } else workId = undefined
      return result
    }, this.heightBudget, () => workId !== undefined && !this.destroyed
      ? this.send({type: 'terrain-cancel', workId}) : undefined)
  }

  async advanceTerrain(threshold, budget) {
    const result = await this.requestTerrain({type: 'advance', threshold, budget, viewRevision: this.viewRevision,
      camera: Object.assign({}, this.camera, this.target), viewport: this.viewport})
    this.lastMemoryBytes = result.memoryBytes
    return result
  }

  destroy() {
    if (this.destroyed) return this.termination
    this.destroyed = true
    return this.terminateProducer(new Error('Terrain Worker is destroyed'))
  }
}

module.exports = { TerrainWorkerClient }
