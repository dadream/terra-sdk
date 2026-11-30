'use strict'

const {RequestQueue} = require('./request_queue')
const {abortError} = require('../transport/hal_response')
const {imageLimits} = require('../imagery/image_decode_budget')
const {rgbaBytes} = require('../imagery/texture_bytes')

function capacity(message) { return Object.assign(Error(message), {code: 'gpu_capacity', retryable: true}) }
function named(value) { return typeof value === 'string' && value.length > 0 && value.length <= 1024 }
function key(source, name) { return source.id + '/' + name }

// Methods of FramePipeline, split into a module to keep input and GPU code
// readable. There is no second scheduler, resource ledger or budget owner.
const surfaceMethods = {
  initializeSurfaces({renderHAL = null, maximumGpuBytes = 64 * 1024 * 1024,
    maximumGeometryBytes = maximumGpuBytes, maximumTextureBytes = maximumGpuBytes,
    retainGeometry = false, retainTextures = false, maximumSurfaceEntries = 8192, maximumSurfacePlans = 8, maximumUploadBatch = 4, validateCut = null} = {}) {
    for (const [value, maximum] of [[maximumGpuBytes, Number.MAX_SAFE_INTEGER], [maximumSurfaceEntries, 65536],
      [maximumSurfacePlans, 64], [maximumUploadBatch, 32], [maximumGeometryBytes, maximumGpuBytes], [maximumTextureBytes, maximumGpuBytes]])
      if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw Error('Invalid surface capacity')
    if (renderHAL) {
      for (const method of ['uploadBatch', 'retire', 'canUpload', 'canRetire', 'poll', 'finishPending', 'drawBatch', 'stats', 'destroy', 'onContextChange'])
        if (typeof renderHAL[method] !== 'function') throw Error('Invalid RenderHAL ' + method)
      if (typeof validateCut !== 'function') throw Error('Surface pipeline requires a topology validator')
    }
    this.renderHAL = renderHAL; this.maximumGpuBytes = maximumGpuBytes
    this.maximumGeometryBytes = maximumGeometryBytes; this.maximumTextureBytes = maximumTextureBytes; this.gpuTextureBytes = 0
    this.maximumSurfaceEntries = Math.min(maximumSurfaceEntries, renderHAL && renderHAL.stats().maximumResources || maximumSurfaceEntries)
    this.maximumSurfacePlans = maximumSurfacePlans
    this.maximumUploadBatch = Math.min(maximumUploadBatch, renderHAL && renderHAL.maximumBatch || maximumUploadBatch); this.validateCut = validateCut
    this.retainGeometry = retainGeometry; this.retainTextures = retainTextures
    this.idleGpuAssets = retainGeometry || retainTextures ? new Set() : null
    this.gpuEntries = new Map(); this.surfacePlans = new Set(); this.surfaceWork = new RequestQueue(); this.surfaceUploads = new RequestQueue()
    this.surfaceRetirements = new RequestQueue()
    this.surfaceStage = null; this.displayedCut = null; this.rootCut = null; this.surfaceFrame = null
    this.surfaceMetricBytes = 0; this.gpuBytes = 0; this.surfaceWorkBytes = 0; this.surfacePendingUploads = 0; this.surfacePendingRetirements = 0
    this.surfacePreparing = 0; this.surfacePlanning = 0; this.surfaceClosures = 0; this.surfaceVersion = 0
    this.surfaceEpoch = renderHAL ? renderHAL.stats().epoch : 0
    this.surfaceLost = false; this.surfaceDestroyed = !renderHAL; this.surfaceBridge = false
    this.surfaceListeners = new Set()
    this.surfaceMetrics = {geometryCacheHits:0, geometryCacheEvictions:0, textureCacheHits:0, textureCacheEvictions:0, peakGpuBytes: 0, peakSurfaceWorkBytes: 0, cutsPublished: 0, rootBridges: 0, surfaceFailures: 0}
    if (renderHAL) this.unsubscribeSurface = renderHAL.onContextChange(event => this.surfaceContextChanged(event))
  },
  onSurfaceChange(listener) {
    if (typeof listener !== 'function' || this.destroyed) throw Error('Invalid surface listener')
    this.surfaceListeners.add(listener)
    return () => this.surfaceListeners.delete(listener)
  },
  notifySurface(kind) {
    for (const listener of this.surfaceListeners) listener(kind, this.surfaceEpoch)
  },
  stageCut(spec, {root = false, priority = 0} = {}) {
    if (this.destroyed || !this.renderHAL) throw Error('Surface pipeline is unavailable')
    if (this.surfacePlans.size >= this.maximumSurfacePlans) throw capacity('Cut metadata capacity is full while earlier cuts are closing')
    if (!spec || !named(spec.id) || !this.sources.has(spec.source) || !Array.isArray(spec.resources) ||
        !spec.resources.length || spec.resources.length > this.maximumSurfaceEntries || !Array.isArray(spec.draws) ||
        spec.draws.length > 32768 || !Number.isFinite(priority) || !this.validateCut(spec)) throw Error('A complete closed cut is required')
    const cpuAssets = this.borrowCpuAssets(spec.cpuAssets || [])
    if (this.surfaceStage) this.cancelSurfacePlan(this.surfaceStage)
    const plan = {spec, root, priority, state: 'planning', rows: [], draws: [], pending: 0, activePreparations: 0,
      cpuAssets, activePayloads: 0, held: new Set(), releaseCalled: false, referenceCleanup: false, version: -1}
    plan.promise = new Promise((resolve, reject) => { plan.resolve = resolve; plan.reject = reject })
    this.surfacePlans.add(plan); this.surfaceStage = plan
    const pipeline = this
    ++this.surfacePlanning
    plan.task = this.tasks.runBackground((function* () {
      const seen = new Set()
      for (const value of spec.resources) {
        if (!value || !named(value.key) || seen.has(value.key) || !['buffer', 'texture'].includes(value.kind) ||
            !Number.isSafeInteger(value.bytes) || value.bytes < 1 || value.bytes > pipeline.maximumGpuBytes ||
            (typeof value.prepare !== 'function') === !value.imageRequest) throw Error('A surface resource requires exactly one producer')
        if (value.kind === 'buffer' && !['vertex', 'index'].includes(value.target)) throw Error('Invalid surface buffer target')
        if (value.kind === 'texture' && (!Number.isInteger(value.width) || !Number.isInteger(value.height) ||
            value.width < 1 || value.height < 1 || value.bytes !== rgbaBytes(value.width, value.height, value.mipmaps))) throw Error('Invalid surface texture shape')
        const workspace = value.workspaceBytes === undefined ? value.bytes * 2 : value.workspaceBytes
        if (!Number.isSafeInteger(workspace) || workspace < value.bytes * 2 || workspace > pipeline.inputCapacity() - pipeline.decoderBaseBytes)
          throw capacity('Surface preparation and driver workspace exceed the input budget')
        let imageRequest = null, imageSignature = null
        if (value.imageRequest) {
          if (!pipeline.imageDecoder || value.kind !== 'texture') throw Error('Image resources require ImageDecodeHAL')
          const input = pipeline.prepareInput(value.imageRequest), limits = imageLimits(value.imageRequest.limits)
          if (limits.maximumBytes !== input.options.maxBytes || limits.expectedWidth !== value.width || limits.expectedHeight !== value.height)
            throw Error('Texture shape differs from image admission limits')
          const quote = pipeline.checkedQuote(pipeline.imageDecoder.maximumQuote(limits))
          if (workspace + quote.workBytes + input.workspaceBytes > pipeline.inputCapacity() - pipeline.decoderBaseBytes)
            throw capacity('Image input, decode and upload continuation do not fit together')
          imageRequest = Object.freeze({...value.imageRequest, ...input.options, limits})
          imageSignature = [imageRequest.source.id, imageRequest.key, input.signature, limits]
        }
        const descriptor = Object.freeze({...value, imageRequest, workspaceBytes: workspace, identity: key(spec.source, value.key)})
        const signature = JSON.stringify([value.kind, value.target, value.bytes, value.width, value.height, !!value.mipmaps, workspace, imageSignature])
        const existing = pipeline.gpuEntries.get(descriptor.identity)
        if (existing && existing.signature !== signature) throw Error('GPU content identity changed without a new key')
        plan.rows.push({descriptor, signature}); seen.add(value.key); yield
      }
      for (const draw of spec.draws) {
        for (const name of ['positions', 'uv', 'cell', 'indices']) if (!draw || !seen.has(draw[name])) throw Error('Cut draw has an undeclared buffer')
        if (!Array.isArray(draw.bindings) || draw.bindings.length !== 4 || draw.previous &&
            (!Array.isArray(draw.previous) || draw.previous.length !== 4)) throw Error('Cut requires four coverage bindings')
        for (const binding of draw.bindings.concat(draw.previous || []))
          if (!binding || !seen.has(binding.texture) || !binding.rect || binding.rect.length !== 4) throw Error('Cut draw has an undeclared texture')
        plan.draws.push(Object.freeze({...draw, origin: Object.freeze(Array.from(draw.origin || [])),
          bindings: Object.freeze(draw.bindings.map(binding => Object.freeze({...binding, rect: Object.freeze(Array.from(binding.rect))}))),
          previous: draw.previous && Object.freeze(draw.previous.map(binding => Object.freeze({...binding, rect: Object.freeze(Array.from(binding.rect))})))}))
        yield
      }
      plan.state = 'waiting'; pipeline.auditSurfacePlan(plan)
    })())
    plan.task.promise.then(() => { --this.surfacePlanning; plan.task = null; this.wake(); this.finishDestroy() }, error => {
      --this.surfacePlanning; plan.task = null
      if (plan.state !== 'cancelled') this.failSurfacePlan(plan, error)
      this.closeSurfacePlan(plan); this.finishDestroy()
    })
    return {promise: plan.promise, cancel: () => {
      if (plan !== this.displayedCut && plan !== this.rootCut) this.cancelSurfacePlan(plan)
    }}
  },
  auditSurfacePlan(plan) {
    if (plan.audit || plan.state !== 'waiting' || this.destroyed || this.surfaceLost) return
    const pipeline = this, version = this.surfaceVersion
    ++this.surfacePlanning
    plan.audit = this.tasks.runBackground((function* () {
      let missingBytes = 0, missingCount = 0, retiring = false, rootBytes = 0, displayBytes = 0
      let missingTextures = 0, textures = 0
      const wanted = new Map()
      for (const row of plan.rows) {
        wanted.set(row.descriptor.identity, row.descriptor.bytes)
        const textureBytes = row.descriptor.kind === 'texture' ? row.descriptor.bytes : 0
        textures += textureBytes
        const entry = pipeline.gpuEntries.get(row.descriptor.identity)
        if (!entry) { missingBytes += row.descriptor.bytes; missingTextures += textureBytes; ++missingCount }
        else if (entry.epoch !== pipeline.surfaceEpoch || ['retiring', 'retireQueued'].includes(entry.state)) retiring = true
        yield
      }
      let targetBytes = 0
      for (const bytes of wanted.values()) { targetBytes += bytes; yield }
      const shared = new Set(wanted.keys())
      if (pipeline.rootCut) for (const row of pipeline.rootCut.rows) {
        if (!shared.has(row.descriptor.identity)) {
          rootBytes += row.descriptor.bytes; shared.add(row.descriptor.identity)
          if (row.descriptor.kind === 'texture') textures += row.descriptor.bytes
        }
        yield
      }
      const rootTargetCount = shared.size
      const exceedsPools = total => textures > pipeline.maximumTextureBytes || total - textures > pipeline.maximumGeometryBytes ||
        total > pipeline.maximumGpuBytes
      if (exceedsPools(targetBytes + rootBytes)) throw capacity('Root coverage and the complete target cut require ' +
        (targetBytes + rootBytes - textures) + '/' + pipeline.maximumGeometryBytes + ' geometry bytes and ' +
        textures + '/' + pipeline.maximumTextureBytes + ' texture bytes, with ' + pipeline.maximumGpuBytes + ' total GPU bytes available')
      if (pipeline.displayedCut) for (const row of pipeline.displayedCut.rows) {
        if (!shared.has(row.descriptor.identity)) {
          displayBytes += row.descriptor.bytes; shared.add(row.descriptor.identity)
          if (row.descriptor.kind === 'texture') textures += row.descriptor.bytes
        }
        yield
      }
      if (rootTargetCount > pipeline.maximumSurfaceEntries) throw capacity('Root coverage and the complete target cut exceed GPU handle capacity')
      const eviction = []
      if (pipeline.idleGpuAssets) {
        let totalExcess = pipeline.gpuBytes + missingBytes - pipeline.maximumGpuBytes
        let textureExcess = pipeline.gpuTextureBytes + missingTextures - pipeline.maximumTextureBytes
        let geometryExcess = pipeline.gpuBytes - pipeline.gpuTextureBytes + missingBytes - missingTextures - pipeline.maximumGeometryBytes
        let count = pipeline.gpuEntries.size + missingCount - pipeline.maximumSurfaceEntries
        for (const entry of pipeline.idleGpuAssets) {
          if (totalExcess <= 0 && count <= 0 && geometryExcess <= 0 && textureExcess <= 0) break
          const texture = entry.descriptor.kind === 'texture', size = entry.descriptor.bytes
          if (!wanted.has(entry.descriptor.identity) && (totalExcess > 0 || count > 0 || (texture ? textureExcess : geometryExcess) > 0)) {
            eviction.push(entry); totalExcess -= size; --count
            if (texture) textureExcess -= size
            else geometryExcess -= size
          }
          yield
        }
      }
      plan.admission = {eviction, missingBytes, missingTextures, missingCount, retiring,
        bridge: exceedsPools(targetBytes + rootBytes + displayBytes) || shared.size > pipeline.maximumSurfaceEntries}
      plan.version = version
    })())
    plan.audit.promise.then(() => {
      --this.surfacePlanning; plan.audit = null; this.wake(); this.finishDestroy()
    }, error => {
      --this.surfacePlanning; plan.audit = null
      if (plan.state !== 'cancelled') this.failSurfacePlan(plan, error)
      this.closeSurfacePlan(plan); this.finishDestroy()
    })
  },
  surfaceAction() {
    if (!this.renderHAL || this.destroyed || this.surfaceLost) return null
    const state = this.renderHAL.stats()
    if (this.surfaceRetirements.length && this.renderHAL.canRetire()) return {kind: 'surface-retire-batch'}
    if (this.surfaceUploads.length && this.renderHAL.canUpload())
      return {kind: 'surface-upload'}
    const queued = this.surfaceWork.peek()
    if (queued) {
      const cost = this.surfacePreparationCost(queued)
      if (cost !== null && this.inputBytes() + cost <= this.inputCapacity()) return {kind: 'surface-prepare', entry: queued}
      // A full transfer slot or active upload will wake the pump when its
      // credit returns. Reclaim cached assets only for a persistent deficit.
      if (cost !== null && this.inputBytes() - this.surfaceWorkBytes + cost > this.inputCapacity()) {
        if (this.lruHead) return {kind: 'evict', entry: this.lruHead}
        if (this.idleGpuAssets && this.inputCapacity()<this.maximumInputBytes &&
            !this.surfacePendingRetirements && !this.surfaceRetirements.length) {
          for(const entry of this.idleGpuAssets) if(entry.metric)return {kind:'surface-evict',entry}
        }
      }
    }
    const plan = this.surfaceStage
    if (plan && plan.state === 'waiting') {
      if (plan.version !== this.surfaceVersion) this.auditSurfacePlan(plan)
      else if (plan.admission) {
        if (plan.admission.bridge) {
          if (!this.rootCut || this.rootCut === this.displayedCut) this.failSurfacePlan(plan, capacity('No resident root bridge fits the replacement'))
          else if (!this.surfaceBridge) { this.surfaceBridge = true; this.notifySurface('bridge') }
        } else if (!plan.admission.retiring && this.gpuBytes + plan.admission.missingBytes <= this.maximumGpuBytes &&
            this.gpuTextureBytes + plan.admission.missingTextures <= this.maximumTextureBytes &&
            this.gpuBytes - this.gpuTextureBytes + plan.admission.missingBytes - plan.admission.missingTextures <= this.maximumGeometryBytes &&
            this.gpuEntries.size + plan.admission.missingCount <= this.maximumSurfaceEntries) return {kind: 'surface-admit', plan}
        else if (plan.admission.eviction.length) return {kind:'surface-evict', entry:plan.admission.eviction[plan.admission.eviction.length-1], eviction:plan.admission.eviction}
        // Unpinning queues retirement directly. Wait for that receipt; no
        // cache-wide scan or repeated retirement of an already queued row.
      }
    }
    if ((queued || this.surfaceUploads.length || this.surfaceRetirements.length || plan && plan.state === 'waiting') &&
        state.completions && (state.fallbackCompletions || state.retirementMode === 'blocking-pressure-fallback'))
      return {kind: 'surface-pressure'}
    return null
  },
  advanceSurface(action) {
    if (action.kind === 'surface-admit') this.admitSurfacePlan(action.plan)
    else if (action.kind === 'surface-prepare') this.prepareSurfaceEntry(action.entry)
    else if (action.kind === 'surface-evict') {
      if (action.eviction) action.eviction.pop()
      if (this.idleGpuAssets.delete(action.entry)) {
        ++this.surfaceMetrics[action.entry.descriptor.kind === 'texture' ? 'textureCacheEvictions' : 'geometryCacheEvictions']
        this.retireSurfaceEntry(action.entry)
      }
    }
    else if (action.kind === 'surface-upload') this.uploadSurfaceBatch()
    else if (action.kind === 'surface-retire-batch') this.retireSurfaceBatch()
    else if (action.kind === 'surface-pressure') this.renderHAL.finishPending('pressure')
  },
  admitSurfacePlan(plan) {
    // Whole-cut credit is claimed before any producer runs. Metadata/pins are
    // installed cooperatively; cancellation refunds the uninstalled remainder.
    plan.state = 'admitting'; plan.uninstalledBytes = plan.admission.missingBytes
    plan.uninstalledTextures = plan.admission.missingTextures; this.gpuTextureBytes += plan.uninstalledTextures
    this.gpuBytes += plan.uninstalledBytes; this.surfaceMetrics.peakGpuBytes = Math.max(this.surfaceMetrics.peakGpuBytes, this.gpuBytes)
    const pipeline = this; ++this.surfacePlanning
    plan.task = this.tasks.runBackground((function* () {
      for (const row of plan.rows) {
        let entry = pipeline.gpuEntries.get(row.descriptor.identity)
        if (!entry) {
          entry = {...row, serial: pipeline.nextSerial(), priority: plan.priority, queueIndex: -1, state: 'queued', pins: new Set(),
            epoch: pipeline.surfaceEpoch, handle: null, payload: null, producer: null, workspace: 0, available: false, uploadPending: false}
          pipeline.gpuEntries.set(row.descriptor.identity, entry); ++pipeline.surfaceVersion
          plan.uninstalledBytes -= row.descriptor.bytes
          if (row.descriptor.kind === 'texture') plan.uninstalledTextures -= row.descriptor.bytes
        } else if (!entry.available) entry.descriptor = row.descriptor
        if (pipeline.idleGpuAssets && pipeline.idleGpuAssets.delete(entry))
          ++pipeline.surfaceMetrics[entry.descriptor.kind === 'texture' ? 'textureCacheHits' : 'geometryCacheHits']
        entry.pins.add(plan); plan.held.add(entry)
        if (!entry.available) ++plan.pending
        yield
      }
      plan.state = 'preparing'
      if (!plan.pending) pipeline.resolveDraws(plan)
      for (const entry of plan.held) {
        if (entry.state === 'queued' && entry.queueIndex < 0) pipeline.surfaceWork.add(entry)
        yield
      }
    })())
    plan.task.promise.then(() => {
      --this.surfacePlanning; plan.task = null; this.wake(); this.finishDestroy()
    }, error => {
      --this.surfacePlanning; plan.task = null
      if (plan.state !== 'cancelled') this.failSurfacePlan(plan, error)
      this.closeSurfacePlan(plan); this.finishDestroy()
    })
  },
  prepareSurfaceEntry(entry) {
    this.surfaceWork.remove(entry); entry.state = 'preparing'
    entry.workspace = entry.descriptor.workspaceBytes; this.surfaceWorkBytes += entry.workspace; this.observeBytes()
    this.surfaceMetrics.peakSurfaceWorkBytes = Math.max(this.surfaceMetrics.peakSurfaceWorkBytes, this.surfaceWorkBytes)
    const plan = entry.pins.values().next().value; entry.preparingPlan = plan; ++plan.activePreparations; ++this.surfacePreparing
    entry.payloadPlan = plan; ++plan.activePayloads
    try {
      if (entry.descriptor.imageRequest) {
        const request = entry.descriptor.imageRequest
        entry.producer = this.requestImage(request, true)
        // Reserve the upload workspace and admit the complete image
        // continuation in this same step; do not strand queued image demand
        // behind other surface work that consumes its downstream credit.
        const image = this.sources.get(request.source).images.get(request.key)
        if (image.state === 'queued') this.admitImage(image)
      } else {
        const work = entry.descriptor.prepare()
        // A CoreFacade/Worker job resolves only after physical preparation or
        // cancellation has finished. Logical cancel alone never refunds this
        // workspace. Direct CPU producers use the same owner's TaskRunner.
        entry.producer = work && typeof work.next === 'function' ? this.tasks.runBackground(work) : work
        if (!entry.producer || !entry.producer.promise || typeof entry.producer.promise.then !== 'function' ||
            typeof entry.producer.cancel !== 'function') throw Error('Invalid physical surface preparation job')
      }
    }
    catch (error) { this.surfacePrepared(entry, error); return }
    entry.producer.promise.then(payload => this.surfacePrepared(entry, null, entry.descriptor.imageRequest ?
      {image: payload, release: () => payload.release()} : payload), error => this.surfacePrepared(entry, error))
  },
  surfacePreparationCost(entry) {
    const request = entry.descriptor.imageRequest
    if (!request) return entry.descriptor.workspaceBytes
    const owner = this.sources.get(request.source)
    if (!owner) return entry.descriptor.workspaceBytes // Dispatch reports the released source and closes the plan.
    const image = owner.images.get(request.key)
    if (image && image.state !== 'queued') return entry.descriptor.workspaceBytes
    if (!image && this.imageEntries.size >= this.maximumImageEntries) return null
    const input = owner.entries.get(request.key), needsRequest = !input || input.state === 'queued'
    if (needsRequest && this.physicalInFlight >= this.maximumConcurrentRequests) return null
    if (!input && this.entries.size >= this.maximumEntries && !this.lruHead) return null
    const quote = this.checkedQuote(this.imageDecoder.maximumQuote(request.limits))
    return entry.descriptor.workspaceBytes + quote.workBytes + (needsRequest ? 2 * request.maxBytes : 0)
  },
  geometryMetric(source, name) {
    const entry = this.gpuEntries.get(key(source, name))
    return entry && entry.metric
  },
  surfacePrepared(entry, error, payload) {
    const plan = entry.preparingPlan
    entry.preparingPlan = null; --plan.activePreparations; --this.surfacePreparing; entry.producer = null
    this.closeSurfacePlan(plan)
    const stale = entry.epoch !== this.surfaceEpoch
    if (error || !entry.pins.size || this.destroyed || this.surfaceLost || stale) {
      if (payload && typeof payload.release === 'function') payload.release()
      this.releaseSurfaceWorkspace(entry)
      if (error && error.name === 'AbortError' && entry.pins.size && !this.destroyed && !this.surfaceLost && !stale) {
        entry.state = 'queued'; this.surfaceWork.add(entry)
      } else {
        if (error) for (const owner of [...entry.pins]) this.failSurfacePlan(owner, error)
        this.dropSurfaceEntry(entry)
      }
    } else {
      if (payload && payload.metric) {
        entry.metric = payload.metric; this.surfaceMetricBytes += entry.metric.byteLength
        this.surfaceWorkBytes -= entry.metric.byteLength; entry.workspace -= entry.metric.byteLength
      }
      entry.payload = payload; entry.state = 'prepared'; this.surfaceUploads.add(entry)
    }
    this.wake(); this.finishDestroy()
  },
  uploadSurfaceBatch() {
    const entries = []
    while (entries.length < this.maximumUploadBatch && this.surfaceUploads.length && this.renderHAL.canUpload(entries.length + 1)) {
      const entry = this.surfaceUploads.peek(); this.surfaceUploads.remove(entry); entries.push(entry)
    }
    let batch
    try {
      batch = this.renderHAL.uploadBatch(entries.map(entry => ({...entry.descriptor,
        data: entry.payload && entry.payload.data, pixels: entry.payload && entry.payload.pixels, image: entry.payload && entry.payload.image})))
    }
    catch (error) {
      for (const entry of entries) {
        this.releaseSurfaceWorkspace(entry)
        for (const owner of [...entry.pins]) this.failSurfacePlan(owner, error)
        this.dropSurfaceEntry(entry)
      }
      return
    }
    ++this.surfacePendingUploads
    for (const entry of entries) { entry.uploadPending = true; entry.state = 'uploading' }
    for (let index = 0; index < entries.length; ++index) {
      const entry = entries[index]
      if (batch.accepted) {
        entry.handle = batch.handles[index]; entry.available = true
        for (const plan of entry.pins) {
          if (!--plan.pending && plan.state === 'preparing') this.resolveDraws(plan)
        }
      } else for (const owner of [...entry.pins]) this.failSurfacePlan(owner, batch.error)
    }
    batch.completion.then(() => {
      --this.surfacePendingUploads
      for (const entry of entries) {
        entry.uploadPending = false; this.releaseSurfaceWorkspace(entry)
        // Retirement can finish while this upload still owns its workspace.
        // The last receipt releases the entry once both physical owners are gone.
        if (!entry.handle || this.surfaceLost || entry.epoch !== this.surfaceEpoch) this.dropSurfaceEntry(entry)
        else if (!['retiring', 'retireQueued'].includes(entry.state)) {
          entry.state = 'resident'
          if (this.destroyed || !entry.pins.size && !(this.idleGpuAssets && this.idleGpuAssets.has(entry))) this.retireSurfaceEntry(entry)
        }
      }
      if (this.destroyed) this.flushSurfaceDestroy()
      this.wake(); this.finishDestroy()
    }, error => { --this.surfacePendingUploads; this.failure = error; this.finishDestroy() })
    this.scheduleSurfacePoll()
  },
  releaseSurfaceWorkspace(entry) {
    this.surfaceWorkBytes -= entry.workspace; entry.workspace = 0
    if (entry.payload && typeof entry.payload.release === 'function') entry.payload.release()
    entry.payload = null
    if (entry.payloadPlan) {
      const plan = entry.payloadPlan; entry.payloadPlan = null; --plan.activePayloads; this.closeSurfacePlan(plan)
    }
  },
  dropSurfaceEntry(entry) {
    if (entry.producer || entry.uploadPending || entry.handle) return
    if (this.idleGpuAssets) this.idleGpuAssets.delete(entry)
    if (entry.queueIndex >= 0) (entry.state === 'prepared' ? this.surfaceUploads : entry.state === 'retireQueued' ? this.surfaceRetirements : this.surfaceWork).remove(entry)
    if (this.gpuEntries.get(entry.descriptor.identity) === entry) {
      this.gpuEntries.delete(entry.descriptor.identity); this.gpuBytes -= entry.descriptor.bytes; ++this.surfaceVersion
      if (entry.descriptor.kind === 'texture') this.gpuTextureBytes -= entry.descriptor.bytes
    }
    if (entry.metric) { this.surfaceMetricBytes -= entry.metric.byteLength; entry.metric = null }
    entry.state = 'released'
  },
  retireSurfaceEntry(entry) {
    if (entry.pins.size || ['retiring', 'retireQueued'].includes(entry.state)) return
    if (entry.producer) { entry.producer.cancel(); return }
    if (!entry.handle) {
      if (entry.uploadPending) return
      this.releaseSurfaceWorkspace(entry); this.dropSurfaceEntry(entry); return
    }
    entry.state = 'retireQueued'; entry.available = false; this.surfaceRetirements.add(entry)
    if (this.destroyed && this.surfaceRetirements.length >= this.maximumUploadBatch) {
      if (!this.renderHAL.canRetire()) this.renderHAL.finishPending('destroy')
      this.retireSurfaceBatch()
    }
  },
  retireSurfaceBatch() {
    const entries = []
    while (entries.length < this.maximumUploadBatch && this.surfaceRetirements.length) {
      const entry = this.surfaceRetirements.peek(); this.surfaceRetirements.remove(entry); entries.push(entry)
    }
    if (!entries.length) return
    let completion
    try { completion = this.renderHAL.retire(entries.map(entry => entry.handle)) }
    catch (error) {
      for (const entry of entries) this.surfaceRetirements.add(entry)
      if (error.code === 'gpu_capacity') { this.scheduleSurfacePoll(); return }
      this.failure = error; return
    }
    for (const entry of entries) entry.state = 'retiring'
    ++this.surfacePendingRetirements
    completion.then(() => {
      --this.surfacePendingRetirements
      for (const entry of entries) { entry.handle = null; this.dropSurfaceEntry(entry) }
      this.wake(); this.finishDestroy()
    }, error => { --this.surfacePendingRetirements; this.failure = error; this.finishDestroy() })
    this.scheduleSurfacePoll()
  },
  scheduleSurfacePoll() {
    const state = this.renderHAL.stats()
    if (this.surfaceFrame !== null || this.destroyed || this.surfaceLost || !state.completions ||
        state.fallbackCompletions === state.completions || state.retirementMode === 'blocking-pressure-fallback') return
    this.surfaceFrame = this.tasks.scheduleFrame(() => {
      this.surfaceFrame = null
      try { this.renderHAL.poll() } catch (error) { this.failure = error; this.destroy().catch(() => {}) }
      this.wake(); this.scheduleSurfacePoll()
    })
  },
  resolveDraws(plan) {
    if (plan.resolveTask || plan.state !== 'preparing') return
    const pipeline = this
    plan.resolved = []; plan.visible = []
    ++this.surfacePlanning
    plan.resolveTask = this.tasks.runBackground((function* () {
      const resource = name => {
        const entry = pipeline.gpuEntries.get(key(plan.spec.source, name))
        if (!entry || !entry.available || !entry.pins.has(plan)) throw Error('Closed cut lost a required GPU resource')
        return entry.handle
      }
      const bindings = values => Object.freeze(values.map(binding => Object.freeze({...binding, texture: resource(binding.texture)})))
      for (const draw of plan.draws) {
        const bounds = plan.spec.fragmentBounds && plan.spec.fragmentBounds(pipeline.geometryMetric(plan.spec.source,draw.positions),draw.origin)
        const resolved = {...draw, bounds, positions: resource(draw.positions), uv: resource(draw.uv), cell: resource(draw.cell),
          indices: resource(draw.indices), anchorOrigin: draw.origin, origin: new Float64Array(draw.origin),
          bindings: bindings(draw.bindings), previous: draw.previous && bindings(draw.previous)}
        if (pipeline.renderHAL.prepareDraw) pipeline.renderHAL.prepareDraw(resolved)
        plan.resolved.push(resolved); yield
      }
    })())
    plan.resolveTask.promise.then(() => {
      if (plan.state === 'preparing') { plan.state = 'ready'; pipeline.notifySurface('ready') }
    }, error => { if (plan.state !== 'cancelled') pipeline.failSurfacePlan(plan, error) }).finally(() => {
      --pipeline.surfacePlanning; plan.resolveTask = null
      pipeline.closeSurfacePlan(plan); pipeline.wake(); pipeline.finishDestroy()
    })
  },
  renderFrame(frame) {
    if (!this.renderHAL || this.destroyed || this.surfaceLost) return false
    this.renderHAL.poll()
    let next = this.surfaceBridge ? this.rootCut : this.surfaceStage && this.surfaceStage.state === 'ready' ? this.surfaceStage : this.displayedCut
    if (next && next.spec.viewRestricted && next.spec.viewVersion !== frame.viewVersion) {
      if (next === this.surfaceStage) this.cancelSurfacePlan(next)
      next = this.displayedCut
      if (next && next.spec.viewRestricted && next.spec.viewVersion !== frame.viewVersion &&
          !(frame.reusesProjection && frame.reusesProjection(next.spec))) next = this.rootCut
    }
    if (!next) return false
    const draws = next.visible
    draws.length = 0
    let mix = 1
    if (next.spec.fade && Number.isFinite(frame.time)) {
      if (next.fadeStart === undefined) next.fadeStart = frame.time
      mix = Math.min(1, Math.max(0, (frame.time - next.fadeStart) / 150))
    }
    this.fading = mix < 1
    const oldProjection=next.spec.viewRestricted && next.spec.viewVersion!==frame.viewVersion
    if (oldProjection && this.rootCut) {
      for(const draw of this.rootCut.resolved) {
        for(let axis=0;axis<3;++axis)draw.origin[axis]=draw.anchorOrigin[axis]-(frame.eyeOrigin?frame.eyeOrigin[axis]:0)
        draws.push(draw)
      }
    }
    for (const draw of next.resolved) {
      // The permanent globe is also the fallback for a new camera. Submit
      // every root and let GL clip it independently of the capture's view.
      if (!next.root && frame.visible && !frame.visible(draw)) continue
      for (let axis = 0; axis < 3; ++axis) draw.origin[axis] = draw.anchorOrigin[axis] - (frame.eyeOrigin ? frame.eyeOrigin[axis] : 0)
      if (next.spec.fade && draw.previous) draw.mix = mix
      draws.push(draw)
    }
    if (!this.renderHAL.drawBatch({...frame, draws})) return false
    this.lastDrawCount = draws.length
    if (next !== this.displayedCut) {
      const old = this.displayedCut, previousRoot = this.rootCut
      this.displayedCut = next; next.state = 'displayed'; ++this.surfaceMetrics.cutsPublished
      if (next.root) this.rootCut = next
      if (this.surfaceBridge) { ++this.surfaceMetrics.rootBridges; this.surfaceBridge = false; ++this.surfaceVersion }
      else if (next === this.surfaceStage) { this.surfaceStage = null; next.resolve(next.spec.id) }
      if (old && old !== this.rootCut) this.cancelSurfacePlan(old)
      if (next.root && previousRoot && previousRoot !== old && previousRoot !== next) this.cancelSurfacePlan(previousRoot)
      this.wake()
    }
    return true
  },
  failSurfacePlan(plan, error) {
    if (['cancelled', 'closed'].includes(plan.state)) return
    ++this.surfaceMetrics.surfaceFailures; plan.reject(error); this.cancelSurfacePlan(plan)
  },
  cancelSurfacePlan(plan) {
    if (['cancelled', 'closed'].includes(plan.state)) return
    plan.state = 'cancelled'; plan.reject(abortError())
    if (this.surfaceStage === plan) { this.surfaceStage = null; this.surfaceBridge = false }
    if (plan.task) plan.task.cancel()
    if (plan.resolveTask) plan.resolveTask.cancel()
    if (plan.audit) plan.audit.cancel()
    if (plan.uninstalledBytes) { this.gpuBytes -= plan.uninstalledBytes; plan.uninstalledBytes = 0 }
    if (plan.uninstalledTextures) { this.gpuTextureBytes -= plan.uninstalledTextures; plan.uninstalledTextures = 0 }
    // Unpin only this cut's references and yield between them. The custom
    // return() continues cleanup even if TaskRunner.destroy cancels it before
    // the first next(); a not-yet-started generator's finally would be skipped.
    const pipeline = this
    const cleanup = (function* () {
      for (const entry of plan.held) {
        entry.pins.delete(plan); plan.held.delete(entry)
        if (!entry.pins.size) {
          const image = entry.descriptor.imageRequest
          const retain = entry.descriptor.kind === 'texture' ? pipeline.retainTextures : pipeline.retainGeometry
          if (retain && entry.available && (!image || pipeline.sources.has(image.source)) &&
              pipeline.sources.has(plan.spec.source) && !pipeline.destroyed && !pipeline.surfaceLost) {
            entry.cacheOwner = plan.spec.source
            entry.descriptor = {...entry.descriptor, prepare:null}
            pipeline.idleGpuAssets.add(entry); ++pipeline.surfaceVersion
          } else pipeline.retireSurfaceEntry(entry)
        }
        yield
      }
    })()
    ++this.surfacePlanning
    const task = this.tasks.runBackground({[Symbol.iterator]() { return this }, next: () => cleanup.next(), return: () => cleanup.next()})
    const finished = error => {
      --this.surfacePlanning
      if (error && error.name !== 'AbortError') this.failure = error
      plan.referenceCleanup = true; this.closeSurfacePlan(plan); this.wake(); this.finishDestroy()
    }
    task.promise.then(() => finished(), finished)
  },
  closeSurfacePlan(plan) {
    if (!plan.referenceCleanup || plan.activePreparations || plan.activePayloads || plan.task || plan.resolveTask || plan.audit || plan.releaseCalled) return
    plan.releaseCalled = true; plan.state = 'closed'
    if (this.destroyed) this.flushSurfaceDestroy()
    ++this.surfaceClosures
    const finished = error => {
      if (error) this.failure = error
      for (const lease of plan.cpuAssets) lease.release()
      plan.cpuAssets = []; --this.surfaceClosures; this.surfacePlans.delete(plan); this.finishDestroy()
    }
    Promise.resolve().then(() => { if (typeof plan.spec.release === 'function') return plan.spec.release() }).then(() => finished(), finished)
  },
  releaseSurfaceSource(source) {
    if (this.idleGpuAssets) for (const entry of this.idleGpuAssets) if (entry.cacheOwner === source ||
        entry.descriptor.imageRequest && entry.descriptor.imageRequest.source === source) {
      this.idleGpuAssets.delete(entry); this.retireSurfaceEntry(entry)
    }
    if (this.surfaceStage && (this.surfaceStage.spec.source === source ||
        this.surfaceStage.rows.some(row => row.descriptor.imageRequest && row.descriptor.imageRequest.source === source)))
      this.cancelSurfacePlan(this.surfaceStage)
  },
  surfaceContextChanged(event) {
    this.surfaceLost = event.lost; this.surfaceEpoch = event.epoch
    if (event.lost) {
      if (this.surfaceFrame !== null) { this.tasks.cancelFrame(this.surfaceFrame); this.surfaceFrame = null }
      // The runtime retains immutable core captures and explicitly restages
      // root/current cuts after restoration. Old GL epochs never become valid.
      this.displayedCut = this.rootCut = null
      for (const plan of [...this.surfacePlans]) this.cancelSurfacePlan(plan)
      for (const entry of this.gpuEntries.values()) {
        entry.handle = null; entry.available = false
        if (!entry.uploadPending && !entry.producer) { this.releaseSurfaceWorkspace(entry); this.dropSurfaceEntry(entry) }
      }
    }
    this.notifySurface(this.surfaceLost ? 'lost' : 'restored')
    this.wake(); this.finishDestroy()
  },
  destroySurfaces() {
    this.surfaceListeners.clear()
    if (!this.renderHAL) return
    if (this.surfaceFrame !== null) { this.tasks.cancelFrame(this.surfaceFrame); this.surfaceFrame = null }
    this.displayedCut = this.rootCut = null
    if (this.idleGpuAssets) {
      for (const entry of this.idleGpuAssets) this.retireSurfaceEntry(entry)
      this.idleGpuAssets.clear()
    }
    for (const plan of [...this.surfacePlans]) this.cancelSurfacePlan(plan)
    // Plan cleanup queues bounded retirement batches. Later completions also
    // retire any orphaned upload; they keep their credits until that receipt.
    this.renderHAL.finishPending('destroy')
    this.flushSurfaceDestroy()
  },
  flushSurfaceDestroy() {
    while (this.surfaceRetirements.length) {
      if (!this.renderHAL.canRetire()) this.renderHAL.finishPending('destroy')
      const before = this.surfaceRetirements.length
      this.retireSurfaceBatch()
      if (this.surfaceRetirements.length >= before) break // Preserve a failed retirement for explicit failure reporting.
    }
    this.renderHAL.finishPending('destroy')
  },
  finishSurfaceDestroy() {
    if (!this.renderHAL || this.surfaceDestroyed) return true
    if (this.surfacePlanning || this.surfacePreparing || this.surfaceClosures || this.surfacePendingUploads || this.surfacePendingRetirements ||
        this.gpuEntries.size || this.surfacePlans.size) return false
    this.renderHAL.destroy(); this.surfaceDestroyed = true
    if (this.unsubscribeSurface) this.unsubscribeSurface()
    return true
  },
  surfaceStats() {
    return {...this.surfaceMetrics, gpuBytes: this.gpuBytes, gpuTextureBytes: this.gpuTextureBytes, gpuGeometryBytes: this.gpuBytes - this.gpuTextureBytes,
      gpuEntries: this.gpuEntries.size, surfaceMetricBytes: this.surfaceMetricBytes, surfaceWorkBytes: this.surfaceWorkBytes,
      surfacePreparing: this.surfacePreparing, surfacePlanning: this.surfacePlanning, surfaceClosures: this.surfaceClosures,
      surfacePlans: this.surfacePlans.size,
      surfacePendingUploads: this.surfacePendingUploads, surfacePendingRetirements: this.surfacePendingRetirements,
      displayedCut: this.displayedCut && this.displayedCut.spec.id, stagingCut: this.surfaceStage && this.surfaceStage.spec.id,
      stagingReady: !!this.surfaceStage && this.surfaceStage.state === 'ready', surfaceLost: this.surfaceLost}
  }
}

module.exports = {surfaceMethods}
