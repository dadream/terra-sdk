'use strict'

const {RequestQueue} = require('./request_queue')
const {abortError} = require('../transport/hal_response')
const {imageLimits} = require('../imagery/image_decode_budget')
const {rgbaBytes} = require('../imagery/texture_bytes')
const {sameOrbit,orientationDistance} = require('../camera/orbit_coverage')

// Group small bookkeeping loops for already validated desktop assets.
const RESIDENT_BATCH_SIZE = 8
const FADE_DURATION_MS = 150
const EVICTION_GRACE_MS = 1000 / 60
const DRAW_BUFFERS = ['positions', 'uv', 'cell', 'indices']
const sharedBindings = new WeakSet()
const resolvedTextures = new WeakMap()
const surfaceRows = new WeakMap()
const desktopFlight = typeof TERRA_DESKTOP_WEB === 'undefined' || TERRA_DESKTOP_WEB

function coversFrame(spec, frame, root, staging) {
  const flightImages = frame.flightImages
  return !spec.viewRestricted || spec.viewVersion === frame.viewVersion ||
    (flightImages && spec.images === flightImages && root && root.spec.images === flightImages) ||
    (frame.reusesProjection && frame.reusesProjection(spec, staging))
}

function surfaceBinding(texture, rect) {
  const binding = Object.freeze({texture, rect:Object.freeze(rect)})
  sharedBindings.add(binding)
  return binding
}

function surfaceBuffer(value) {
  const position = Object.freeze(value)
  surfaceRows.set(position, null)
  return position
}

function surfaceImage(value) {
  const request = value.imageRequest
  Object.freeze(request.limits)
  Object.freeze(request)
  surfaceRows.set(value, null)
  return Object.freeze(value)
}

function snapshotBinding(binding) {
  return sharedBindings.has(binding) ? binding :
    Object.freeze({...binding, rect:Object.freeze(Array.from(binding.rect))})
}

function sameBindings(values, snapshot) {
  return snapshot && values[0] === snapshot[0] && values[1] === snapshot[1] &&
    values[2] === snapshot[2] && values[3] === snapshot[3]
}

function residentEntry(entry, epoch) {
  return entry && entry.available && entry.state === 'resident' && entry.epoch === epoch
}
function residencyChanged() {
  return Object.assign(Error('A resource of the prepared cut is no longer resident'), {code:'surface_residency_changed'})
}
function capacity(message) { return Object.assign(Error(message), {code: 'gpu_capacity', retryable: true}) }
function named(value) { return typeof value === 'string' && value.length > 0 && value.length <= 1024 }
function key(source, name) { return source.id + '/' + name }
function surfaceUploadWeight(descriptor) {
  if (descriptor.kind === 'texture') {
    const pixels = (descriptor.width || 256) * (descriptor.height || 256)
    const scale = Math.max(1, Math.ceil(pixels / (256 * 256)))
    return (descriptor.mipmaps ? 4 : 2) * scale
  }
  return 1
}

function addSurfaceEntry(pipeline, row, priority) {
  const entry = {...row, serial: pipeline.nextSerial(), priority, queueIndex: -1, state: 'queued', pins: new Set(),
    epoch: pipeline.surfaceEpoch, handle: null, payload: null, producer: null, workspace: 0, available: false, uploadPending: false}
  pipeline.gpuEntries.set(row.descriptor.identity, entry)
  if(row.descriptor.kind==='texture')pipeline.gpuTextureEntries?.add(entry)
  ++pipeline.surfaceVersion
  return entry
}

function clearFlightCut(pipeline) {
  if (!pipeline.flightCut) return
  const cut = pipeline.flightCut
  pipeline.flightCut = null; ++pipeline.surfaceVersion
  pipeline.cancelSurfacePlan(cut)
}

function clearOrbitCut(pipeline,cut=pipeline.orbitCuts.at(-1)) {
  if(!cut)return
  const index=pipeline.orbitCuts.indexOf(cut)
  if(index<0)return
  pipeline.orbitCuts.splice(index,1);++pipeline.surfaceVersion
  pipeline.cancelSurfacePlan(cut)
}

// Methods of FramePipeline, split into a module to keep input and GPU code
// readable. There is no second scheduler, resource ledger or budget owner.
const surfaceMethods = {
  initializeSurfaces({renderHAL = null, maximumGpuBytes = 64 * 1024 * 1024,
    maximumSurfaceGpuBytes = maximumGpuBytes,
    maximumGeometryBytes = maximumSurfaceGpuBytes, maximumTextureBytes = maximumSurfaceGpuBytes,
    retainGeometry = false, retainTextures = false, maximumSurfaceEntries = 8192, maximumSurfacePlans = 8,
    maximumUploadBatch = 4, maximumSurfacePreparations = maximumSurfaceEntries, validateCut = null} = {}) {
    for (const [value, maximum] of [[maximumGpuBytes, Number.MAX_SAFE_INTEGER], [maximumSurfaceEntries, 65536],
      [maximumSurfacePlans, 64], [maximumUploadBatch, 32], [maximumSurfaceGpuBytes, maximumGpuBytes],
      [maximumGeometryBytes, maximumSurfaceGpuBytes], [maximumTextureBytes, maximumSurfaceGpuBytes]])
      if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw Error('Invalid surface capacity')
    if (desktopFlight && (!Number.isSafeInteger(maximumSurfacePreparations) || maximumSurfacePreparations < 1 || maximumSurfacePreparations > 65536))
      throw Error('Invalid surface preparation limit')
    if (renderHAL) {
      for (const method of ['uploadBatch', 'retire', 'canUpload', 'canRetire', 'poll', 'finishPending',
        'needsBlockingCompletion', 'hasPollableCompletion', 'drawBatch', 'stats', 'destroy', 'onContextChange'])
        if (typeof renderHAL[method] !== 'function') throw Error('Invalid RenderHAL ' + method)
      if (typeof validateCut !== 'function') throw Error('Surface pipeline requires a topology validator')
    }
    this.renderHAL = renderHAL; this.maximumGpuBytes = maximumGpuBytes
    this.maximumSurfaceGpuBytes = maximumSurfaceGpuBytes
    this.maximumGeometryBytes = maximumGeometryBytes; this.maximumTextureBytes = maximumTextureBytes; this.gpuTextureBytes = 0
    this.maximumSurfaceEntries = Math.min(maximumSurfaceEntries, renderHAL && renderHAL.stats().maximumResources || maximumSurfaceEntries)
    this.maximumSurfacePlans = maximumSurfacePlans
    if (desktopFlight) this.maximumSurfacePreparations = maximumSurfacePreparations
    this.maximumUploadBatch = Math.min(maximumUploadBatch, renderHAL && renderHAL.maximumBatch || maximumUploadBatch); this.validateCut = validateCut
    this.retainGeometry = retainGeometry; this.retainTextures = retainTextures
    this.idleGpuAssets = retainGeometry || retainTextures ? new Set() : null
    this.idleGpuTextures = desktopFlight && retainTextures ? new Set() : null
    this.gpuTextureEntries=desktopFlight&&retainTextures?new Set():null
    this.gpuEntries = new Map(); this.surfacePlans = new Set(); this.surfaceWork = new RequestQueue(); this.surfaceUploads = new RequestQueue()
    this.surfaceRetirements = new RequestQueue()
    this.poolTextureEntries = new Set(); this.poolTextureByHandle = new Map(); this.poolTextureBytes = 0
    this.surfaceUploadCostPerWeight = 0
    this.surfaceStage = null; this.displayedCut = null; this.rootCut = null; this.replacementRoot = null; this.cancelSurfacePoll = null; this.surfaceSlotWaiters = new Set()
    if (desktopFlight) {
      this.flightCut = null
      this.orbitCuts = []
      this.surfaceRestGeneration = 0
      this.surfaceRestPose = null
    }
    this.surfaceMetricBytes = 0; this.gpuBytes = 0; this.gpuFeedbackBytes = 0; this.surfaceWorkBytes = 0; this.surfacePendingUploads = 0; this.surfacePendingRetirements = 0
    this.surfacePreparing = 0; this.surfacePlanning = 0; this.surfaceClosures = 0; this.surfaceVersion = 0
    this.surfaceEpoch = renderHAL ? renderHAL.stats().epoch : 0
    this.surfaceLost = false; this.surfaceDestroyed = !renderHAL; this.surfaceBridge = false
    this.surfaceListeners = new Set()
    this.surfaceMetrics = {geometryCacheHits:0, geometryCacheEvictions:0, textureCacheHits:0, textureCacheEvictions:0, peakGpuBytes: 0, peakSurfaceWorkBytes: 0, cutsPublished: 0, rootBridges: 0, surfaceFailures: 0,
      projectedPanFrames:0, projectedPanPublications:0, projectionFallbacks:0, obsoleteProjectionStages:0, surfaceSlotWaits:0, peakUploadBatchWeight:0}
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
  primeTexture(source, texture) {
    if (!desktopFlight || !this.retainTextures || this.surfaceLost || this.destroyed ||
        this.surfacePlans.size + 1 >= this.maximumSurfacePlans) return null
    const spec = {id: texture.key, source, resources: [texture], draws: []}
    return this.stageCut(spec, {priority: -1, warmTexture: true})
  },
  canAdmitPoolTexture(bytes) {
    if (this.destroyed || !this.renderHAL || this.surfaceLost) return false
    if (!Number.isSafeInteger(bytes) || bytes < 1) return false
    return this.gpuEntries.size < this.maximumSurfaceEntries &&
      this.gpuBytes + bytes <= this.maximumGpuBytes &&
      this.gpuBytes - this.gpuFeedbackBytes + bytes <= this.maximumSurfaceGpuBytes &&
      this.gpuTextureBytes + bytes <= this.maximumTextureBytes
  },
  poolTextureCapacity() {
    const surfaceAvailable = Math.max(0, Math.min(
      this.maximumGpuBytes - this.gpuBytes,
      this.maximumSurfaceGpuBytes - (this.gpuBytes - this.gpuFeedbackBytes)))
    const textureAvailable = Math.max(0, this.maximumTextureBytes - this.gpuTextureBytes)
    return {
      usedBytes: this.poolTextureBytes,
      gpuTextureBytes: this.gpuTextureBytes,
      maximumTextureBytes: this.maximumTextureBytes,
      availableBytes: Math.min(surfaceAvailable, textureAvailable),
      availableEntries: Math.max(0, this.maximumSurfaceEntries - this.gpuEntries.size)
    }
  },
  poolTextureEntry(handle) {
    return this.poolTextureByHandle.get(handle) || null
  },
  admitPoolTexture(descriptor, priority = 0) {
    if (this.destroyed || !this.renderHAL) throw Error('Surface pipeline is unavailable')
    if (this.surfaceLost) throw Object.assign(Error('GL context is lost'), {code: 'context_lost', retryable: true})
    if (!descriptor || !named(descriptor.key) || (descriptor.kind !== undefined && descriptor.kind !== 'texture') ||
        !Number.isFinite(priority) || !Number.isInteger(descriptor.width) || !Number.isInteger(descriptor.height) ||
        descriptor.width < 1 || descriptor.height < 1 ||
        (typeof descriptor.prepare !== 'function') === !descriptor.imageRequest)
      throw Error('Invalid pool texture descriptor')
    const mipmaps = !!descriptor.mipmaps
    const expectedBytes = rgbaBytes(descriptor.width, descriptor.height, mipmaps)
    const bytes = descriptor.bytes === undefined ? expectedBytes : descriptor.bytes
    if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes !== expectedBytes || bytes > this.maximumSurfaceGpuBytes)
      throw Error('Invalid pool texture shape')
    const workspace = descriptor.workspaceBytes === undefined ? bytes * 2 : descriptor.workspaceBytes
    const nestedImageBytes = descriptor.nestedImageBytes || 0
    if (!Number.isSafeInteger(nestedImageBytes) || nestedImageBytes < 0 || (nestedImageBytes && descriptor.imageRequest))
      throw Error('Invalid nested imagery continuation quote')
    if (!Number.isSafeInteger(workspace) || workspace < bytes * 2 ||
        !this.canReserveInputWorkspace(workspace + nestedImageBytes))
      throw capacity('Surface preparation and driver workspace exceed the input budget')
    let imageRequest = null, imageWorkBytes = 0
    if (descriptor.imageRequest) {
      if (!this.imageDecoder) throw Error('Image resources require ImageDecodeHAL')
      const input = this.prepareInput(descriptor.imageRequest)
      const limits = imageLimits(descriptor.imageRequest.limits)
      if (limits.maximumBytes !== input.options.maxBytes || limits.expectedWidth !== descriptor.width || limits.expectedHeight !== descriptor.height)
        throw Error('Texture shape differs from image admission limits')
      const quote = this.checkedQuote(this.imageDecoder.maximumQuote(limits))
      imageWorkBytes = quote.workBytes
      if (!this.canReserveInputWorkspace(workspace + imageWorkBytes + input.workspaceBytes))
        throw capacity('Image input, decode and upload continuation do not fit together')
      imageRequest = Object.freeze({...descriptor.imageRequest, ...input.options, limits})
    }
    const imageSource = imageRequest ? imageRequest.source : descriptor.imageSource
    if (imageSource && !this.sources.has(imageSource)) throw Error('Unknown texture source')
    const poolSource = descriptor.source || imageSource
    if (!poolSource || !this.sources.has(poolSource)) throw Error('Unknown pool texture source')
    if (!this.canAdmitPoolTexture(bytes)) throw capacity('Pool texture exceeds GPU texture capacity')
    const serial = this.nextSerial()
    const identity = 'pool/' + key(poolSource, descriptor.key) + '#' + serial
    const fullDescriptor = Object.freeze({...descriptor, kind: 'texture', bytes, mipmaps, imageRequest, imageSource,
      imageWorkBytes, nestedImageBytes, workspaceBytes: workspace, identity})
    let poolResolve, poolReject
    const promise = new Promise((resolve, reject) => { poolResolve = resolve; poolReject = reject })
    const entry = {descriptor: fullDescriptor, signature: null, serial, priority, queueIndex: -1, state: 'queued',
      pins: new Set(), epoch: this.surfaceEpoch, handle: null, payload: null, producer: null, workspace: 0,
      available: false, uploadPending: false, poolOwned: true, poolActive: true, poolSource,
      poolResolve, poolReject, poolRetireResolves: null}
    this.gpuBytes += bytes; this.gpuTextureBytes += bytes; this.poolTextureBytes += bytes
    this.surfaceMetrics.peakGpuBytes = Math.max(this.surfaceMetrics.peakGpuBytes, this.gpuBytes)
    this.gpuEntries.set(identity, entry); this.poolTextureEntries.add(entry); ++this.surfaceVersion
    this.surfaceWork.add(entry); this.wake()
    return {
      promise,
      cancel: () => this.cancelPoolTexture(entry),
      setPriority: value => {
        if (!Number.isFinite(value)) throw Error('Invalid pool texture priority')
        if (!entry.poolActive || entry.state === 'released') return
        entry.priority = value
        if (entry.state === 'queued' && entry.queueIndex >= 0) this.surfaceWork.update(entry)
        else if (entry.state === 'prepared' && entry.queueIndex >= 0) this.surfaceUploads.update(entry)
        if (entry.producer && typeof entry.producer.setPriority === 'function') entry.producer.setPriority(value)
        this.wake()
      }
    }
  },
  failPoolTexture(entry, error) {
    const reject = entry.poolReject
    entry.poolResolve = entry.poolReject = null
    if (reject) reject(error)
  },
  cancelPoolTexture(entry) {
    if (!entry || !entry.poolActive) return
    entry.poolActive = false
    this.failPoolTexture(entry, abortError())
    this.retireSurfaceEntry(entry)
    if (this.destroyed) this.flushSurfaceDestroy()
    this.wake(); this.finishDestroy()
  },
  retirePoolTexture(handle, bytes) {
    if (!handle) return Promise.resolve()
    const entry = this.poolTextureByHandle.get(handle)
    if (!entry) return Promise.resolve()
    if (bytes !== undefined && bytes !== entry.descriptor.bytes)
      throw Error('Pool texture retirement byte count mismatch')
    entry.poolActive = false
    if (entry.state === 'released' || this.surfaceLost || entry.epoch !== this.surfaceEpoch) {
      this.poolTextureByHandle.delete(handle)
      return Promise.resolve()
    }
    const promise = new Promise(resolve => {
      if (!entry.poolRetireResolves) entry.poolRetireResolves = []
      entry.poolRetireResolves.push(resolve)
    })
    this.retireSurfaceEntry(entry)
    if (this.destroyed) this.flushSurfaceDestroy()
    this.wake()
    return promise
  },
  rootForImages(images) {
    return this.replacementRoot && this.replacementRoot.spec.images === images ? this.replacementRoot : this.rootCut
  },
  releaseZoomCover() {
    if (desktopFlight && this.flightCut?.zoomCover) clearFlightCut(this)
  },
  releaseOrbitCover() { if(desktopFlight)while(this.orbitCuts.length)clearOrbitCut(this) },
  waitForSurfaceSlot() {
    let resolve, reject
    const promise = new Promise((yes, no) => { resolve = yes; reject = no })
    const waiter = {resolve, reject}
    const cancel = () => { if (this.surfaceSlotWaiters.delete(waiter)) reject(abortError()) }
    if (this.destroyed || this.surfaceLost) reject(abortError())
    else if (this.surfacePlans.size < this.maximumSurfacePlans) resolve()
    else {
      this.surfaceSlotWaiters.add(waiter)
      ++this.surfaceMetrics.surfaceSlotWaits
    }
    return {promise, cancel}
  },
  releaseSurfaceSlots(error = null) {
    if (!error && this.surfacePlans.size >= this.maximumSurfacePlans) return
    for (const waiter of this.surfaceSlotWaiters) error ? waiter.reject(error) : waiter.resolve()
    this.surfaceSlotWaiters.clear()
  },
  stageCut(spec, {root = false, priority = 0, ownsDraws = false, warmTexture = false} = {}) {
    if (this.destroyed || !this.renderHAL) throw Error('Surface pipeline is unavailable')
    if (!spec || !named(spec.id) || !this.sources.has(spec.source) || !Array.isArray(spec.resources) ||
        !spec.resources.length || spec.resources.length > this.maximumSurfaceEntries || !Array.isArray(spec.draws) ||
        spec.draws.length > 32768 || !Number.isFinite(priority) ||
        (warmTexture ? root || spec.draws.length || spec.resources.length !== 1 ||
          !spec.resources[0]?.imageRequest : !this.validateCut(spec))) throw Error('A complete closed cut is required')
    if (!warmTexture && this.surfaceStage) this.cancelSurfacePlan(this.surfaceStage)
    if (root && this.replacementRoot) this.cancelSurfacePlan(this.replacementRoot)
    if(desktopFlight&&this.surfacePlans.size>=this.maximumSurfacePlans&&this.orbitCuts.length)clearOrbitCut(this)
    if (this.surfacePlans.size >= this.maximumSurfacePlans) {
      const error = capacity('Cut metadata capacity is full')
      if ([...this.surfacePlans].some(plan => plan.state === 'cancelled' || plan.state === 'closed' || plan.warmTexture))
        error.code = 'surface_plan_pending'
      throw error
    }
    const cpuAssets = this.borrowCpuAssets(spec.cpuAssets || [])
    const plan = {spec, root, priority, state: 'planning', rows: [], draws: [], bytes: 0, textureBytes: 0, pending: 0, activePreparations: 0,
      evictionTimer: null, evictionConfirmed: false, cpuAssets, activePayloads: 0, pinnedByName: new Map(), releaseCalled: false, referenceCleanup: false, version: -1,
      warmTexture}
    plan.promise = new Promise((resolve, reject) => { plan.resolve = resolve; plan.reject = reject })
    this.surfacePlans.add(plan)
    if (!warmTexture) this.surfaceStage = plan
    const pipeline = this
    ++this.surfacePlanning
    plan.task = this.tasks.runBackground((function* () {
      const seen = new Map()
      let residentRows = 0
      for (const value of spec.resources) {
        if (!value || !named(value.key) || seen.has(value.key) || !['buffer', 'texture'].includes(value.kind) ||
            !Number.isSafeInteger(value.bytes) || value.bytes < 1 || value.bytes > pipeline.maximumSurfaceGpuBytes ||
            (typeof value.prepare !== 'function') === !value.imageRequest) throw Error('A surface resource requires exactly one producer')
        if (value.kind === 'buffer' && !['vertex', 'index'].includes(value.target)) throw Error('Invalid surface buffer target')
        if (value.kind === 'texture' && (!Number.isInteger(value.width) || !Number.isInteger(value.height) ||
            value.width < 1 || value.height < 1 || value.bytes !== rgbaBytes(value.width, value.height, value.mipmaps))) throw Error('Invalid surface texture shape')
        const workspace = value.workspaceBytes === undefined ? value.bytes * 2 : value.workspaceBytes
        const nestedImageBytes=value.nestedImageBytes||0
        if (!Number.isSafeInteger(nestedImageBytes)||nestedImageBytes<0||nestedImageBytes&&
            (value.kind!=='texture'||value.imageRequest)) throw Error('Invalid nested imagery continuation quote')
        if (!Number.isSafeInteger(workspace) || workspace < value.bytes * 2 ||
            !pipeline.canReserveInputWorkspace(workspace+nestedImageBytes))
          throw capacity('Surface preparation and driver workspace exceed the input budget')
        const cached = desktopFlight && surfaceRows.get(value)
        let row = cached
        if (row && row.source === spec.source) {
          if (row.input) {
            pipeline.checkInputIdentity(row.input)
            if (!pipeline.canReserveInputWorkspace(workspace + row.descriptor.imageWorkBytes + row.input.workspaceBytes))
              throw capacity('Image input, decode and upload continuation do not fit together')
          }
        } else {
          let imageRequest = null, imageSignature = null, imageWorkBytes = 0
          let input = null
          if (value.imageRequest) {
            if (!pipeline.imageDecoder || value.kind !== 'texture') throw Error('Image resources require ImageDecodeHAL')
            input = pipeline.prepareInput(value.imageRequest)
            const limits = imageLimits(value.imageRequest.limits)
            if (limits.maximumBytes !== input.options.maxBytes || limits.expectedWidth !== value.width || limits.expectedHeight !== value.height)
              throw Error('Texture shape differs from image admission limits')
            const quote = pipeline.checkedQuote(pipeline.imageDecoder.maximumQuote(limits))
            imageWorkBytes = quote.workBytes
            if (!pipeline.canReserveInputWorkspace(workspace + imageWorkBytes + input.workspaceBytes))
              throw capacity('Image input, decode and upload continuation do not fit together')
            imageRequest = Object.freeze({...value.imageRequest, ...input.options, limits})
            imageSignature = [imageRequest.source.id, imageRequest.key, input.signature, limits]
          }
          const imageSource = imageRequest ? imageRequest.source : value.imageSource
          if (imageSource && (value.kind !== 'texture' || !pipeline.sources.has(imageSource))) throw Error('Unknown texture source')
          const descriptor = Object.freeze({...value, imageRequest, imageSource, imageWorkBytes,nestedImageBytes,
            workspaceBytes: workspace, identity: key(spec.source, value.key)})
          const signature = JSON.stringify([value.kind, value.target, value.bytes, value.width, value.height, !!value.mipmaps, workspace,nestedImageBytes, imageSignature, imageSource && imageSource.id])
          row = {descriptor, signature}
          if (desktopFlight && cached !== undefined) {
            // Each cut still admits the bytes and pins its own resources.
            row.source = spec.source
            row.input = input
            surfaceRows.set(value, row)
          }
        }
        const {descriptor, signature} = row
        const existing = pipeline.gpuEntries.get(descriptor.identity)
        if (existing && existing.signature !== signature) throw Error('GPU content identity changed without a new key')
        plan.rows.push(row); seen.set(value.key, row)
        plan.bytes += descriptor.bytes
        if (descriptor.kind === 'texture') plan.textureBytes += descriptor.bytes
        if (cached !== row || !residentEntry(existing, pipeline.surfaceEpoch) || ++residentRows === RESIDENT_BATCH_SIZE) {
          residentRows = 0
          yield
        }
      }
      if (residentRows) yield
      const snapshotBindings = values => {
        let canReuse = ownsDraws
        for (const binding of values) {
          const poolBacked = spec.dynamicBindings && binding && pipeline.poolTextureByHandle.has(binding.handle || binding.texture)
          if (!binding || (!seen.has(binding.texture) && !poolBacked) || !binding.rect || binding.rect.length !== 4) throw Error('Cut draw has an undeclared texture')
          if (canReuse && !sharedBindings.has(binding)) canReuse = false
        }
        return Object.freeze(canReuse ? values : values.map(snapshotBinding))
      }
      let lastBindings, copiedDraws = 0
      for (const draw of spec.draws) {
        for (const name of DRAW_BUFFERS) if (!draw || !seen.has(draw[name])) throw Error('Cut draw has an undeclared buffer')
        const {bindings: values, previous} = draw
        if (!Array.isArray(values) || values.length !== 4 || previous &&
            (!Array.isArray(previous) || previous.length !== 4)) throw Error('Cut requires four coverage bindings')
        // Compare against the frozen copies. A mutable input never matches
        // its copy, even when two draws refer to the same source array.
        const bindings = desktopFlight && sameBindings(values, lastBindings) ? lastBindings : snapshotBindings(values)
        if (desktopFlight) lastBindings = bindings
        const before = desktopFlight && previous === values ? bindings : previous && snapshotBindings(previous)
        const origin = ownsDraws && Array.isArray(draw.origin) && Object.isFrozen(draw.origin) ?
          draw.origin : Object.freeze(Array.from(draw.origin || []))
        // TerrainScene transfers its finalized draw records. Other callers may
        // keep using their input, so the default still snapshots every record.
        const snapshot = ownsDraws ? draw : {...draw}
        snapshot.origin = origin; snapshot.bindings = bindings; snapshot.previous = before
        plan.draws.push(Object.freeze(snapshot))
        if (!ownsDraws || ++copiedDraws === RESIDENT_BATCH_SIZE) {
          copiedDraws = 0
          yield
        }
      }
      plan.resourceNames = seen
      plan.state = 'waiting'
      if (!warmTexture) pipeline.auditSurfacePlan(plan)
    })())
    plan.task.promise.then(() => {
      --this.surfacePlanning; plan.task = null
      if (warmTexture && plan.state === 'waiting') this.admitWarmTexture(plan)
      this.wake(); this.finishDestroy()
    }, error => {
      --this.surfacePlanning; plan.task = null
      if (plan.state !== 'cancelled') this.failSurfacePlan(plan, error)
      this.closeSurfacePlan(plan); this.finishDestroy()
    })
    return {promise: plan.promise, cancel: () => {
      if (plan !== this.displayedCut && plan !== this.rootCut) this.cancelSurfacePlan(plan)
    }}
  },
  admitWarmTexture(plan) {
    const row = plan.rows[0], {descriptor} = row
    // Optional arrival imagery may use available credit. The displayed cut
    // and its replacement keep their own priority and requests.
    if (this.destroyed || this.surfaceLost || this.surfaceStage?.state === 'admitting' ||
        !this.sources.has(plan.spec.source) || !this.sources.has(descriptor.imageSource) ||
        this.gpuEntries.has(descriptor.identity) || this.gpuEntries.size >= this.maximumSurfaceEntries ||
        this.gpuBytes + descriptor.bytes > this.maximumGpuBytes ||
        this.gpuBytes - this.gpuFeedbackBytes + descriptor.bytes > this.maximumSurfaceGpuBytes ||
        this.gpuTextureBytes + descriptor.bytes > this.maximumTextureBytes) {
      plan.resolve(null)
      this.cancelSurfacePlan(plan)
      return
    }
    this.gpuBytes += descriptor.bytes; this.gpuTextureBytes += descriptor.bytes
    this.surfaceMetrics.peakGpuBytes = Math.max(this.surfaceMetrics.peakGpuBytes, this.gpuBytes)
    const entry = addSurfaceEntry(this, row, plan.priority)
    plan.state = 'preparing'
    this.pinSurfaceEntry(plan, entry, row)
    this.surfaceWork.add(entry)
  },
  auditSurfacePlan(plan) {
    if (plan.audit || plan.state !== 'waiting' || this.destroyed || this.surfaceLost) return
    const pipeline = this, version = this.surfaceVersion
    ++this.surfacePlanning
    plan.audit = this.tasks.runBackground((function* () {
      const root = plan.root ? pipeline.rootCut : pipeline.rootForImages(plan.spec.images), displayed = pipeline.displayedCut
      const handoff = root && root === pipeline.replacementRoot
      let bytes = root ? root.bytes : 0, textures = root ? root.textureBytes : 0, count = root ? root.rows.length : 0
      // A displayed detail cut was admitted against the current permanent root.
      // Its recorded union includes every byte needed until the next frame.
      const displayCoverage = !handoff && displayed && displayed !== root ? displayed.admission.coverage : null
      let displayOnlyBytes = displayCoverage ? displayCoverage.bytes - bytes : 0, displayOnlyTextures = displayCoverage ? displayCoverage.textures - textures : 0
      let displayOnlyCount = displayCoverage ? displayCoverage.count - count : 0
      let missingBytes = 0, missingCount = 0, missingTextures = 0, retiring = false, visited = 0
      for (const row of plan.rows) {
        const descriptor = row.descriptor, textureBytes = descriptor.kind === 'texture' ? descriptor.bytes : 0
        const entry = pipeline.gpuEntries.get(descriptor.identity)
        if (plan.spec.residentOnly && !residentEntry(entry, pipeline.surfaceEpoch)) throw residencyChanged()
        if (!entry || !entry.pins.has(root)) {
          bytes += descriptor.bytes; textures += textureBytes; ++count
          if (!handoff && entry && entry.pins.has(displayed)) {
            displayOnlyBytes -= descriptor.bytes; displayOnlyTextures -= textureBytes; --displayOnlyCount
          }
        }
        if (!entry) { missingBytes += descriptor.bytes; missingTextures += textureBytes; ++missingCount }
        else if (entry.epoch !== pipeline.surfaceEpoch || ['retiring', 'retireQueued'].includes(entry.state)) retiring = true
        if (++visited % 16 === 0) yield
      }
      const exceedsPools = (total, images) => images > pipeline.maximumTextureBytes || total - images > pipeline.maximumGeometryBytes ||
        total > pipeline.maximumSurfaceGpuBytes
      if (exceedsPools(bytes, textures)) throw capacity('Root coverage and the complete target cut require ' +
        (bytes - textures) + '/' + pipeline.maximumGeometryBytes + ' geometry bytes and ' +
        textures + '/' + pipeline.maximumTextureBytes + ' texture bytes, with ' + pipeline.maximumSurfaceGpuBytes + ' surface GPU bytes available')
      if (count > pipeline.maximumSurfaceEntries) throw capacity('Root coverage and the complete target cut exceed GPU handle capacity')
      let eviction = []
      let dropFlight = false,dropOrbit=false,orbitPressure=false
      if (pipeline.idleGpuAssets) {
        let totalExcess = Math.max(pipeline.gpuBytes + missingBytes - pipeline.maximumGpuBytes,
          pipeline.gpuBytes - pipeline.gpuFeedbackBytes + missingBytes - pipeline.maximumSurfaceGpuBytes)
        let textureExcess = pipeline.gpuTextureBytes + missingTextures - pipeline.maximumTextureBytes
        let geometryExcess = pipeline.gpuBytes - pipeline.gpuTextureBytes - pipeline.gpuFeedbackBytes + missingBytes - missingTextures - pipeline.maximumGeometryBytes
        let excessEntries = pipeline.gpuEntries.size + missingCount - pipeline.maximumSurfaceEntries
        // Repricing a superseded cut can overlap a physical retirement fence.
        // Count its future release only when choosing further victims. Admission
        // still uses the full physical totals until the fence actually returns.
        if (pipeline.surfacePendingRetirements || pipeline.surfaceRetirements.length) {
          for (const entry of pipeline.gpuEntries.values()) {
            if (totalExcess <= 0 && excessEntries <= 0 && geometryExcess <= 0 && textureExcess <= 0) break
            if (entry.state === 'retiring' || entry.state === 'retireQueued') {
              const descriptor = entry.descriptor
              if (!plan.resourceNames.has(descriptor.key) || descriptor.identity !== key(plan.spec.source, descriptor.key)) {
                totalExcess -= descriptor.bytes; --excessEntries
                if (descriptor.kind === 'texture') textureExcess -= descriptor.bytes
                else geometryExcess -= descriptor.bytes
              }
            }
            if (++visited % 16 === 0) yield
          }
        }
        const needsSpace = () => totalExcess > 0 || excessEntries > 0 || geometryExcess > 0 || textureExcess > 0
        const selectIdle = (entry, selected) => {
          const texture = entry.descriptor.kind === 'texture', size = entry.descriptor.bytes
          if (totalExcess <= 0 && excessEntries <= 0 && (texture ? textureExcess : geometryExcess) <= 0) return
          selected.push(entry); totalExcess -= size; --excessEntries
          if (texture) textureExcess -= size
          else geometryExcess -= size
        }
        // Keep the two latest settled geometry sets available for re-entry.
        // Under geometry-only pressure, a turn can use the same ordering as
        // a flight without changing the selection of texture victims.
        const geometryPressure = geometryExcess > 0 && totalExcess <= 0 && textureExcess <= 0 && excessEntries <= 0
        const retained = desktopFlight && (plan.spec.flightTransit || geometryPressure) ? [] : null
        const restFloor = pipeline.surfaceRestGeneration - 1
        for (const entry of pipeline.idleGpuAssets) {
          if (!needsSpace()) break
          const wanted = entry.cacheOwner === plan.spec.source && plan.resourceNames.has(entry.descriptor.key)
          if (!wanted) {
            if (retained && entry.restingGeneration && entry.restingGeneration >= restFloor) retained.push(entry)
            else selectIdle(entry, eviction)
          }
          if (++visited % 16 === 0) yield
        }
        if (retained && retained.length && needsSpace()) {
          const required = []
          for (const entry of retained) {
            if (!needsSpace()) break
            selectIdle(entry, required)
            if (++visited % 16 === 0) yield
          }
          // Retirement consumes this list from its end.
          if (required.length) eviction = required.concat(eviction)
        }
        if (desktopFlight)
          dropFlight = pipeline.flightCut && (totalExcess > 0 || excessEntries > 0 || geometryExcess > 0 || textureExcess > 0)
        if(desktopFlight)orbitPressure=!!pipeline.orbitCuts.length&&needsSpace()
      }
      if (handoff) {
        // Price both source generations during an atomic handoff. Root and
        // detail share geometry; do not count an entry twice.
        const active = [pipeline.rootCut, displayed]
        for (let i = 0; i < active.length; ++i) {
          const cut = active[i]
          if (!cut || i && cut === active[0]) continue
          for (const entry of cut.pinnedByName.values()) {
            if (entry.poolOwned) continue
            const d = entry.descriptor
            if (!entry.pins.has(root) && !(i && entry.pins.has(active[0])) &&
                !plan.resourceNames.has(d.key)) {
              displayOnlyBytes += d.bytes; ++displayOnlyCount
              if (d.kind === 'texture') displayOnlyTextures += d.bytes
            }
            if (++visited % 16 === 0) yield
          }
        }
      }
      if(orbitPressure) {
        // A full physical pool may include superseded publications that
        // still own their cleanup/retirement receipts. Do not throw away a
        // useful orientation because those temporary pins have not drained.
        // Price the actual union of all mandatory and optional cover owners.
        let extraBytes=0,extraTextures=0;const extra=new Set()
        for(const cover of pipeline.orbitCuts)for(const entry of cover.pinnedByName.values()) {
          if(entry.poolOwned)continue
          const d=entry.descriptor
          if(!entry.pins.has(root)&&!entry.pins.has(displayed)&&
            !(plan.resourceNames.has(d.key)&&d.identity===key(plan.spec.source,d.key))&&!extra.has(entry)) {
            extra.add(entry);extraBytes+=d.bytes;if(d.kind==='texture')extraTextures+=d.bytes
          }
          if(++visited%16===0)yield
        }
        dropOrbit=exceedsPools(bytes+displayOnlyBytes+extraBytes,textures+displayOnlyTextures+extraTextures)||
          count+displayOnlyCount+extra.size>pipeline.maximumSurfaceEntries
      }
      const bridge = exceedsPools(bytes + displayOnlyBytes, textures + displayOnlyTextures) ||
        count + displayOnlyCount > pipeline.maximumSurfaceEntries
      if (plan.spec.residentOnly && (eviction.length || dropFlight || dropOrbit || bridge)) throw residencyChanged()
      if (desktopFlight&&plan.spec.preserveCoverage&&bridge)
        throw capacity('Local coverage handoff exceeds GPU capacity')
      plan.admission = {eviction, missingBytes, missingTextures, missingCount, retiring, coverage: {bytes, textures, count}, bridge}
      if (desktopFlight) {plan.admission.dropFlight = dropFlight;plan.admission.dropOrbit=dropOrbit}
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
    if (this.surfaceRetirements.length && this.renderHAL.canRetire()) return {kind: 'surface-retire-batch'}
    if (this.surfaceUploads.length && this.renderHAL.canUpload())
      return {kind: 'surface-upload'}
    const queued = this.surfaceWork.peek()
    if (desktopFlight && this.renderHAL.collectingUploads && !queued && !this.surfacePreparing && !this.surfaceUploads.length)
      return {kind:'surface-validate-uploads'}
    if (queued) {
      const cost = this.surfacePreparationCost(queued)
      if (cost !== null && this.inputBytes() + cost <= this.inputCapacity()) return {kind: 'surface-prepare', entry: queued}
      // A full transfer slot or active upload will wake the pump when its
      // credit returns. Reclaim cached assets only for a persistent deficit.
      if (cost !== null && this.inputBytes() - this.surfaceWorkBytes + cost > this.inputCapacity()) {
        if (this.canEvictLruFor(cost, false)) return {kind: 'evict', entry: this.evictionCandidate()}
        const cpuEviction = this.idleCpuEviction()
        if (cpuEviction) return cpuEviction
        if (this.idleGpuAssets && this.inputCapacity()<this.maximumInputBytes &&
            !this.surfacePendingRetirements && !this.surfaceRetirements.length) {
          for(const entry of this.idleGpuAssets) if(entry.metric)return {kind:'surface-evict',entry}
        }
      }
    }
    const plan = this.surfaceStage
    const waitingForArrival = plan && plan.spec.arcLanding && plan.spec.viewVersion !== this.frameViewVersion
    if (plan && plan.state === 'waiting') {
      if (plan.version !== this.surfaceVersion) this.auditSurfacePlan(plan)
      // Before arrival the future cut can share resident data without
      // displacing the current flight or starting speculative GPU uploads.
      else if (plan.admission && (!waitingForArrival || (!plan.admission.missingCount &&
          !plan.admission.bridge && !plan.admission.dropFlight && !plan.admission.dropOrbit && !plan.admission.eviction.length))) {
        if (desktopFlight && plan.admission.dropFlight && this.flightCut) return {kind: 'surface-drop-flight'}
        if(desktopFlight&&plan.admission.dropOrbit&&this.orbitCuts.length) {
          const camera=plan.spec.camera
          const cut=this.orbitCuts.reduce((a,b)=>sameOrbit(a.spec.camera,camera)&&
            (!sameOrbit(b.spec.camera,camera)||orientationDistance(a.spec.camera,camera)<orientationDistance(b.spec.camera,camera))?b:a)
          return {kind:'surface-drop-orbit',cut}
        }
        if (plan.admission.bridge) {
          const replacingSource = plan.root && this.rootCut && this.displayedCut !== this.rootCut &&
            plan.spec.source === this.rootCut.spec.source && plan.spec.images !== this.rootCut.spec.images
          if (replacingSource || this.replacementRoot && !plan.root && this.replacementRoot.spec.images === plan.spec.images)
            this.failSurfacePlan(plan, capacity('Atomic imagery handoff exceeds GPU capacity'))
          else if (!this.rootCut || this.rootCut === this.displayedCut) this.failSurfacePlan(plan, capacity('No resident root bridge fits the replacement'))
          else if (!this.surfaceBridge) { this.surfaceBridge = true; this.notifySurface('bridge') }
        } else if (!plan.admission.retiring && this.gpuBytes + plan.admission.missingBytes <= this.maximumGpuBytes &&
            this.gpuBytes - this.gpuFeedbackBytes + plan.admission.missingBytes <= this.maximumSurfaceGpuBytes &&
            this.gpuTextureBytes + plan.admission.missingTextures <= this.maximumTextureBytes &&
            this.gpuBytes - this.gpuTextureBytes - this.gpuFeedbackBytes + plan.admission.missingBytes - plan.admission.missingTextures <= this.maximumGeometryBytes &&
            this.gpuEntries.size + plan.admission.missingCount <= this.maximumSurfaceEntries) return {kind: 'surface-admit', plan}
        else if (plan.admission.eviction.length) {
          const eviction = plan.admission.eviction
          // Let a newer camera supersede a large speculative replacement
          // before it retires more resident resources than one upload batch.
          if (!plan.root && this.displayedCut && !plan.evictionConfirmed && eviction.length > this.maximumUploadBatch) {
            if (plan.evictionTimer === null) return {kind: 'surface-confirm-eviction', plan}
          } else return {kind: 'surface-evict', entry: eviction[eviction.length - 1], eviction}
        }
        // Unpinning queues retirement directly. Wait for that receipt; no
        // cache-wide scan or repeated retirement of an already queued row.
      }
    }
    if ((this.renderHAL.validating || queued || this.surfaceUploads.length || this.surfaceRetirements.length || plan && plan.state === 'waiting' && !waitingForArrival) &&
        this.renderHAL.needsBlockingCompletion())
      return {kind: 'surface-pressure'}
    return null
  },
  addIdleGpuAsset(entry) {
    this.idleGpuAssets.add(entry)
    if (entry.descriptor.kind === 'texture') this.idleGpuTextures?.add(entry)
  },
  removeIdleGpuAsset(entry) {
    if (!this.idleGpuAssets?.delete(entry)) return false
    if (entry.descriptor.kind === 'texture') this.idleGpuTextures?.delete(entry)
    return true
  },
  advanceSurface(action) {
    if (action.kind === 'surface-admit') this.admitSurfacePlan(action.plan)
    else if (desktopFlight && action.kind === 'surface-drop-flight') clearFlightCut(this)
    else if(desktopFlight&&action.kind==='surface-drop-orbit')clearOrbitCut(this,action.cut)
    else if (action.kind === 'surface-prepare') this.prepareSurfaceEntry(action.entry)
    else if (desktopFlight && action.kind === 'surface-validate-uploads') this.renderHAL.flushUploadGroup(true)
    else if (action.kind === 'surface-confirm-eviction') {
      const plan = action.plan
      plan.evictionTimer = this.tasks.platform.setTimer(() => {
        plan.evictionTimer = null
        plan.evictionConfirmed = true
        this.wake()
      }, EVICTION_GRACE_MS)
    }
    else if (action.kind === 'surface-evict') {
      // Queue one funded batch before the pump submits its retirement fence.
      // Input-workspace reclamation still selects a single idle entry.
      const count = action.eviction ? Math.min(action.eviction.length, this.maximumUploadBatch) : 1
      for (let i = 0; i < count; ++i) {
        const entry = action.eviction ? action.eviction.pop() : action.entry
        if (this.removeIdleGpuAsset(entry)) {
          ++this.surfaceMetrics[entry.descriptor.kind === 'texture' ? 'textureCacheEvictions' : 'geometryCacheEvictions']
          this.retireSurfaceEntry(entry)
        }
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
      let residentTextures = desktopFlight && plan.spec.fadeNewTexturesOnly
      let residentRows = 0
      for (const row of plan.rows) {
        let entry = pipeline.gpuEntries.get(row.descriptor.identity)
        const resident = residentEntry(entry, pipeline.surfaceEpoch)
        if (plan.spec.residentOnly && !resident) throw residencyChanged()
        if (residentTextures && row.descriptor.kind === 'texture' &&
            (!entry || !entry.available || entry.state !== 'resident')) residentTextures = false
        if (!entry) {
          entry = addSurfaceEntry(pipeline, row, plan.priority)
          plan.uninstalledBytes -= row.descriptor.bytes
          if (row.descriptor.kind === 'texture') plan.uninstalledTextures -= row.descriptor.bytes
        }
        if (pipeline.removeIdleGpuAsset(entry))
          ++pipeline.surfaceMetrics[entry.descriptor.kind === 'texture' ? 'textureCacheHits' : 'geometryCacheHits']
        pipeline.pinSurfaceEntry(plan, entry, row)
        if (!desktopFlight || !resident || ++residentRows === RESIDENT_BATCH_SIZE) {
          residentRows = 0
          yield
        }
      }
      if (residentTextures) plan.skipFade = true
      plan.resourceNames = null
      plan.state = 'preparing'
      if (!plan.pending) {
        pipeline.resolveDraws(plan)
        return
      }
      for (const entry of plan.pinnedByName.values()) {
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
  pinSurfaceEntry(plan, entry, row) {
    const name = row.descriptor.key
    if (plan.pinnedByName.has(name)) return
    if (!entry.available) {
      entry.descriptor = row.descriptor
      ++plan.pending
    }
    entry.pins.add(plan); plan.pinnedByName.set(name, entry)
  },
  pinAdmittingSurfaceEntry(entry) {
    const plan = this.surfaceStage
    if (!plan || plan.state !== 'admitting' || entry.pins.has(plan) ||
        this.destroyed || this.surfaceLost || entry.epoch !== this.surfaceEpoch) return
    const row = plan.resourceNames.get(entry.descriptor.key)
    // Pin a quoted asset before a prior owner's receipt or cleanup can
    // change its residency while cooperative admission installs the pins.
    if (row && row.descriptor.identity === entry.descriptor.identity)
      this.pinSurfaceEntry(plan, entry, row)
  },
  prepareSurfaceEntry(entry) {
    this.surfaceWork.remove(entry); entry.state = 'preparing'
    entry.workspace = entry.descriptor.workspaceBytes; this.surfaceWorkBytes += entry.workspace; this.observeBytes()
    this.surfaceMetrics.peakSurfaceWorkBytes = Math.max(this.surfaceMetrics.peakSurfaceWorkBytes, this.surfaceWorkBytes)
    const plan = entry.poolOwned ? null : entry.pins.values().next().value
    if (plan) { entry.preparingPlan = plan; ++plan.activePreparations; entry.payloadPlan = plan; ++plan.activePayloads }
    ++this.surfacePreparing
    try {
      if (entry.descriptor.imageRequest) {
        const request = entry.descriptor.imageRequest
        entry.producer = this.requestImage({...request, priority: entry.priority}, true)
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
    // Finish a wave of producers before time-slicing more geometry. Image
    // continuations keep their own admission rules and downstream reservation.
    if (!request) return !desktopFlight || this.surfacePreparing < this.maximumSurfacePreparations ?
      entry.descriptor.workspaceBytes+(entry.descriptor.nestedImageBytes||0) : null
    const owner = this.sources.get(request.source)
    if (!owner) return entry.descriptor.workspaceBytes // Dispatch reports the released source and closes the plan.
    const image = owner.images.get(request.key)
    if (image && image.state !== 'queued') return entry.descriptor.workspaceBytes
    if (!image && this.imageEntries.size >= this.maximumImageEntries) return null
    const input = owner.entries.get(request.key), needsRequest = !input || input.state === 'queued'
    if (needsRequest && this.physicalInFlight >= this.maximumConcurrentRequests) return null
    if (!input && this.entries.size >= this.maximumEntries && !this.lruHead) return null
    return entry.descriptor.workspaceBytes + entry.descriptor.imageWorkBytes + (needsRequest ? 2 * request.maxBytes : 0)
  },
  *hasResidentCutResources(spec) {
    let checked = 0
    for (const resource of spec.resources) {
      const entry = this.gpuEntries.get(key(spec.source, resource.key))
      if (!residentEntry(entry, this.surfaceEpoch)) return false
      const resident = entry.descriptor
      if (resident.kind !== resource.kind || resident.bytes !== resource.bytes ||
          resource.imageRequest && (resident.imageRequest?.source !== resource.imageRequest.source ||
            resident.imageRequest.url !== resource.imageRequest.url)) return false
      if (++checked % 16 === 0) yield
    }
    return true
  },
  geometryMetric(source, name) {
    const entry = this.gpuEntries.get(key(source, name))
    return entry && entry.metric
  },
  surfacePrepared(entry, error, payload) {
    const plan = entry.preparingPlan
    entry.preparingPlan = null
    if (plan) { --plan.activePreparations; this.closeSurfacePlan(plan) }
    --this.surfacePreparing; entry.producer = null
    const stale = entry.epoch !== this.surfaceEpoch
    if (!entry.poolOwned) this.pinAdmittingSurfaceEntry(entry)
    const owned = entry.poolOwned ? entry.poolActive : entry.pins.size > 0
    if (error || !owned || this.destroyed || this.surfaceLost || stale) {
      if (payload && typeof payload.release === 'function') payload.release()
      this.releaseSurfaceWorkspace(entry)
      if (error && error.name === 'AbortError' && owned && !this.destroyed && !this.surfaceLost && !stale) {
        entry.state = 'queued'; this.surfaceWork.add(entry)
      } else {
        if (entry.poolOwned) this.failPoolTexture(entry, error || abortError())
        else if (error) for (const owner of [...entry.pins]) this.failSurfacePlan(owner, error)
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
    const nowMs = this.tasks.nowMs ? () => this.tasks.nowMs() : () => 0
    const started = nowMs()
    const interactive = !!(this.tasks.workPriority || this.tasks.isPreviewActive?.())
    const baseMaxWeight = interactive ? 4 : 8
    const adaptiveMaxWeight = this.surfaceUploadCostPerWeight > 0
      ? Math.max(4, Math.floor(1.5 / this.surfaceUploadCostPerWeight))
      : baseMaxWeight
    const maximumWeight = Math.min(baseMaxWeight, adaptiveMaxWeight)
    const entries = []
    let weight = 0
    while (entries.length < this.maximumUploadBatch && this.surfaceUploads.length && this.renderHAL.canUpload(entries.length + 1)) {
      const entry = this.surfaceUploads.peek()
      const entryWeight = surfaceUploadWeight(entry.descriptor)
      if (entries.length > 0 && (weight + entryWeight > maximumWeight || nowMs() - started >= 1.5)) break
      this.surfaceUploads.remove(entry); entries.push(entry); weight += entryWeight
    }
    if (!entries.length) return
    this.surfaceMetrics.peakUploadBatchWeight = Math.max(this.surfaceMetrics.peakUploadBatchWeight || 0, weight)
    let batch
    try {
      batch = this.renderHAL.uploadBatch(entries.map(entry => ({...entry.descriptor,
        data: entry.payload && entry.payload.data, pixels: entry.payload && entry.payload.pixels, image: entry.payload && entry.payload.image})), true)
    }
    catch (error) {
      for (const entry of entries) {
        this.releaseSurfaceWorkspace(entry)
        if (entry.poolOwned) this.failPoolTexture(entry, error)
        else for (const owner of [...entry.pins]) this.failSurfacePlan(owner, error)
        this.dropSurfaceEntry(entry)
      }
      return
    }
    const elapsed = nowMs() - started
    if (elapsed > 0 && weight > 0) {
      const sample = elapsed / weight
      this.surfaceUploadCostPerWeight = this.surfaceUploadCostPerWeight > 0
        ? 0.7 * this.surfaceUploadCostPerWeight + 0.3 * sample
        : sample
    }
    ++this.surfacePendingUploads
    for (const entry of entries) { entry.uploadPending = true; entry.state = 'uploading' }
    const install = result => {
      for (let index = 0; index < entries.length; ++index) {
        const entry = entries[index]
        if (!entry.poolOwned) this.pinAdmittingSurfaceEntry(entry)
        if (result.accepted) {
          entry.handle = result.handles[index]; entry.available = true
          if (entry.poolOwned) {
            this.poolTextureByHandle.set(entry.handle, entry)
            if (entry.poolActive && !this.destroyed && !this.surfaceLost && entry.epoch === this.surfaceEpoch) {
              entry.state = 'resident'
              const resolve = entry.poolResolve
              entry.poolResolve = entry.poolReject = null
              if (resolve) resolve(Object.freeze({handle: entry.handle, epoch: entry.epoch, bytes: entry.descriptor.bytes, key: entry.descriptor.key}))
            } else {
              this.failPoolTexture(entry, abortError())
              this.retireSurfaceEntry(entry)
              this.wake()
            }
          } else {
            for (const plan of entry.pins) {
              if (!--plan.pending && plan.state === 'preparing') this.resolveDraws(plan)
            }
          }
        } else {
          if (entry.poolOwned) this.failPoolTexture(entry, result.error)
          else for (const owner of [...entry.pins]) this.failSurfacePlan(owner, result.error)
        }
      }
      this.scheduleSurfacePoll()
    }
    if (batch.ready) batch.ready.then(install)
    else install(batch)
    if (desktopFlight && batch.transferStarted) batch.transferStarted.then(() => {
      this.wake(); this.scheduleSurfacePoll()
    })
    if (desktopFlight && batch.transferred) batch.transferred.then(() => {
      for (const entry of entries) this.releaseSurfaceWorkspace(entry)
      this.wake()
    })
    batch.completion.then(() => {
      --this.surfacePendingUploads
      for (const entry of entries) {
        entry.uploadPending = false; this.releaseSurfaceWorkspace(entry)
        // Retirement can finish while this upload still owns its workspace.
        // The last receipt releases the entry once both physical owners are gone.
        if (!entry.handle || this.surfaceLost || entry.epoch !== this.surfaceEpoch) this.dropSurfaceEntry(entry)
        else if (!['retiring', 'retireQueued'].includes(entry.state)) {
          entry.state = 'resident'
          const keep = entry.poolOwned ? entry.poolActive : (entry.pins.size > 0 || !!(this.idleGpuAssets && this.idleGpuAssets.has(entry)))
          if (this.destroyed || !keep) this.retireSurfaceEntry(entry)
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
    this.removeIdleGpuAsset(entry)
    this.gpuTextureEntries?.delete(entry)
    if (entry.poolOwned) this.poolTextureEntries.delete(entry)
    if (entry.queueIndex >= 0) (entry.state === 'prepared' ? this.surfaceUploads : entry.state === 'retireQueued' ? this.surfaceRetirements : this.surfaceWork).remove(entry)
    if (this.gpuEntries.get(entry.descriptor.identity) === entry) {
      this.gpuEntries.delete(entry.descriptor.identity); this.gpuBytes -= entry.descriptor.bytes; ++this.surfaceVersion
      if (entry.descriptor.kind === 'texture') this.gpuTextureBytes -= entry.descriptor.bytes
      if (entry.poolOwned) this.poolTextureBytes -= entry.descriptor.bytes
    }
    if (entry.metric) { this.surfaceMetricBytes -= entry.metric.byteLength; entry.metric = null }
    entry.state = 'released'
    if (entry.poolOwned && entry.poolRetireResolves) {
      const resolves = entry.poolRetireResolves; entry.poolRetireResolves = null
      for (const resolve of resolves) resolve()
    }
  },
  retireSurfaceEntry(entry) {
    if (!entry.poolOwned && entry.pins.size || ['retiring', 'retireQueued'].includes(entry.state)) return
    if (!entry.poolOwned) {
      this.pinAdmittingSurfaceEntry(entry)
      if (entry.pins.size) return
    }
    if (entry.producer) { entry.producer.cancel(); return }
    if (!entry.handle) {
      if (entry.uploadPending) return
      this.releaseSurfaceWorkspace(entry); this.dropSurfaceEntry(entry); return
    }
    entry.state = 'retireQueued'; entry.available = false; this.surfaceRetirements.add(entry)
    const waiting = this.surfaceStage
    if (waiting && waiting.state === 'waiting' &&
        waiting.resourceNames.get(entry.descriptor.key)?.descriptor.identity === entry.descriptor.identity) ++this.surfaceVersion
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
    try {
      completion = this.renderHAL.retire(entries.map(entry => entry.handle),
        this.destroyed ? Infinity : this.maximumUploadBatch)
    }
    catch (error) {
      for (const entry of entries) this.surfaceRetirements.add(entry)
      if (error.code === 'gpu_capacity') { this.scheduleSurfacePoll(); return }
      this.failure = error; return
    }
    if (!completion) {
      for (const entry of entries) this.surfaceRetirements.add(entry)
      return
    }
    for (const entry of entries) entry.state = 'retiring'
    ++this.surfacePendingRetirements
    completion.then(() => {
      --this.surfacePendingRetirements
      for (const entry of entries) {
        if (entry.poolOwned && entry.handle) this.poolTextureByHandle.delete(entry.handle)
        entry.handle = null; this.dropSurfaceEntry(entry)
      }
      this.wake(); this.finishDestroy()
    }, error => { --this.surfacePendingRetirements; this.failure = error; this.finishDestroy() })
    this.scheduleSurfacePoll()
  },
  stopSurfacePoll() {
    if (this.cancelSurfacePoll) this.cancelSurfacePoll()
    this.cancelSurfacePoll = null
  },
  scheduleSurfacePoll() {
    if (this.cancelSurfacePoll !== null || this.destroyed || this.surfaceLost ||
        !this.renderHAL.hasPollableCompletion()) return
    const poll = () => {
      this.cancelSurfacePoll = null
      try { this.renderHAL.poll() } catch (error) { this.failure = error; this.destroy().catch(() => {}) }
      this.wake(); this.scheduleSurfacePoll()
    }
    if (this.renderHAL.validating) {
      // A validation fence gates the next batch. Probe without blocking or
      // imposing an entire display interval on each group of buffers.
      const timer = this.tasks.platform.setTimer(poll, 2)
      this.cancelSurfacePoll = () => this.tasks.platform.clearTimer(timer)
    } else {
      const frame = this.tasks.scheduleFrame(poll)
      this.cancelSurfacePoll = () => this.tasks.cancelFrame(frame)
    }
  },
  resolveDraws(plan) {
    if (plan.resolveTask || plan.state !== 'preparing') return
    if (plan.warmTexture) {
      plan.resolve(plan.spec.id)
      this.cancelSurfacePlan(plan)
      return
    }
    const pipeline = this
    plan.resolved = []; plan.visible = []
    ++this.surfacePlanning
    plan.resolveTask = this.tasks.runBackground((function* () {
      const resource = name => {
        const entry = plan.pinnedByName.get(name)
        if (!entry || !entry.available || !entry.pins.has(plan)) throw Error('Closed cut lost a required GPU resource')
        return entry
      }
      const usesPosition = desktopFlight ? (name, handle) => plan.pinnedByName.get(name)?.handle === handle : null
      // The plan owns its GPU pins throughout resolution and presentation.
      // Resolve a shared texture rectangle once within this ownership scope.
      const dynamicBindings = !!plan.spec.dynamicBindings
      const resolvedBindings = new WeakMap()
      const resolveBinding = binding => {
        if (dynamicBindings) {
          const poolHandle = binding.handle || (pipeline.poolTextureByHandle.has(binding.texture) ? binding.texture : null)
          if (poolHandle) {
            const entry = pipeline.poolTextureByHandle.get(poolHandle)
            if (!entry || !entry.available || entry.epoch !== pipeline.surfaceEpoch) throw Error('Closed cut lost a required GPU resource')
            return Object.freeze({...binding, texture: poolHandle})
          }
        }
        if (!sharedBindings.has(binding)) return Object.freeze({...binding, texture:resource(binding.texture).handle})
        let value = resolvedBindings.get(binding)
        if (!value) {
          const texture = resource(binding.texture)
          if (desktopFlight && pipeline.retainTextures) {
            // The binding is immutable. Its physical handle belongs to this
            // GPU entry, and every new cut still proves its own pin first.
            let bindings = resolvedTextures.get(texture)
            if (!bindings) resolvedTextures.set(texture, bindings = new WeakMap())
            value = bindings.get(binding)
            if (!value || value.texture !== texture.handle) {
              value = Object.freeze({texture:texture.handle, rect:binding.rect})
              bindings.set(binding, value)
            }
          } else value = Object.freeze({texture:texture.handle, rect:binding.rect})
          resolvedBindings.set(binding, value)
        }
        return value
      }
      const bindings = values => Object.freeze(values.map(resolveBinding))
      let lastBindings, lastResolvedBindings
      for (const draw of plan.draws) {
        const position = resource(draw.positions)
        const bounds = plan.spec.fragmentBounds && plan.spec.fragmentBounds(position.metric, draw.origin)
        const values = draw.bindings
        // Share the complete set when all four immutable bindings match.
        if (!desktopFlight || !sameBindings(values, lastBindings)) {
          lastBindings = values
          lastResolvedBindings = bindings(values)
        }
        const current = dynamicBindings ? Array.from(lastResolvedBindings) : lastResolvedBindings
        const resolved = {...draw, bounds, positions: position.handle, uv: resource(draw.uv).handle, cell: resource(draw.cell).handle,
          indices: resource(draw.indices).handle, anchorOrigin: draw.origin,
          origin: desktopFlight ? draw.origin.slice() : new Float64Array(draw.origin),
          bindings: current, previous: dynamicBindings ? null : (desktopFlight && draw.previous === values ? current : draw.previous && bindings(draw.previous))}
        if (desktopFlight && !dynamicBindings) resolved.immutableBindings = true
        if (pipeline.renderHAL.prepareDraw && pipeline.renderHAL.prepareDraw(resolved, draw.positions, usesPosition))
          plan.ownsDrawState = true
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
    // Keep synchronous context loss detection and let an already scheduled
    // desktop callback drain the receipts.
    this.renderHAL.poll(!desktopFlight || this.cancelSurfacePoll === null)
    if (this.surfaceLost) return false
    let staged = this.surfaceStage
    // Do not replace visible detail with a globe of root textures merely
    // because the user chose another imagery source. Admit the new roots
    // offscreen, then publish them together with the new-source detail.
    if (!this.surfaceBridge && staged?.root && staged.state === 'ready' &&
        this.rootCut && this.displayedCut !== this.rootCut &&
        staged.spec.source === this.rootCut.spec.source && staged.spec.images !== this.rootCut.spec.images) {
      this.replacementRoot = staged
      this.surfaceStage = null
      ++this.surfaceVersion
      staged.resolve(staged.spec.id)
      staged = null
      this.wake()
    }
    const waitingForArrival = staged && staged.spec.arcLanding && staged.spec.viewVersion !== frame.viewVersion
    const viewChanged = this.frameViewVersion !== frame.viewVersion
    this.frameViewVersion = frame.viewVersion
    if (viewChanged && staged && staged.spec.arcLanding && !waitingForArrival) this.wake()
    let next = this.surfaceBridge ? this.rootCut : staged && staged.state === 'ready' && !waitingForArrival ? staged : this.displayedCut
    const flightImages = frame.flightImages
    if (next && !coversFrame(next.spec, frame, this.rootForImages(next.spec.images), next === this.surfaceStage)) {
      if (next === this.surfaceStage) {
        ++this.surfaceMetrics.obsoleteProjectionStages
        this.cancelSurfacePlan(next)
        next = this.displayedCut
        if (next && !coversFrame(next.spec, frame, this.rootCut, false)) next = this.rootCut
      } else next = this.rootCut
    }
    if (!next) return false
    const oldProjection = next.spec.viewRestricted && next.spec.viewVersion !== frame.viewVersion
    const flight = desktopFlight && oldProjection && flightImages && this.flightCut?.spec.flightCoverage &&
      this.flightCut.spec.images === flightImages
    const zoomCover = desktopFlight && oldProjection && !flightImages && next === this.displayedCut &&
      this.flightCut?.zoomCover && this.flightCut.spec.images === next.spec.images &&
      frame.zoomCover?.(this.flightCut.spec,next.spec)
    let orbitCover=null
    if(desktopFlight&&oldProjection&&!flightImages&&next===this.displayedCut)
      for(const cut of this.orbitCuts)if(cut.spec.images===next.spec.images&&frame.orbitCover?.(cut.spec,(orbitCover||next).spec))orbitCover=cut
    const painted = (flight || zoomCover) && next === this.displayedCut ? this.flightCut : orbitCover||next
    const projectedPan = desktopFlight && oldProjection && painted === next && frame.reprojectsPan && frame.reprojectsPan(next.spec)
    let mix = 1
    if (!zoomCover && !orbitCover && next.spec.fade && !(desktopFlight && next.skipFade) && Number.isFinite(frame.time)) {
      if (next.fadeStart === undefined) next.fadeStart = frame.time
      mix = Math.min(1, Math.max(0, (frame.time - next.fadeStart) / FADE_DURATION_MS))
    }
    this.fading = mix < 1
    const root = this.rootForImages(painted.spec.images)
    const fillFlightCoverage = desktopFlight && root && painted !== root && flightImages &&
      painted.spec.images === flightImages && root.spec.images === flightImages
    const picture = desktopFlight && frame.landingPicture
    const copyLanding = picture && next === picture.stage && next === staged && painted === next &&
      !oldProjection && !flightImages && mix === 1
    let rootDepthPrefix = 0
    const draws = copyLanding ? picture.draws : next.visible
    if (copyLanding) next.visible = draws
    else {
      draws.length = 0
      // A projected cut can leave a raster seam even at its own pose.
      // Keep same-source root color under it without masking its relief.
      const fillProjectedCoverage = desktopFlight && root && painted !== root && (!oldProjection || projectedPan || zoomCover || orbitCover) &&
        painted.spec.viewRestricted && root.spec.source === painted.spec.source && root.spec.images === painted.spec.images
      if (root && root.spec.images === painted.spec.images &&
          (fillFlightCoverage || fillProjectedCoverage || oldProjection && painted === next)) {
        for (const draw of root.resolved) {
          for (let axis = 0; axis < 3; ++axis)
            draw.origin[axis] = draw.anchorOrigin[axis] - (frame.eyeOrigin ? frame.eyeOrigin[axis] : 0)
          draws.push(draw)
        }
      }
      rootDepthPrefix = fillFlightCoverage || fillProjectedCoverage ? draws.length : 0
      for (const draw of painted.resolved) {
        // The permanent globe is also the fallback for a new camera. Submit
        // every root and let GL clip it independently of the capture's view.
        if (!next.root && frame.visible && !frame.visible(draw)) continue
        for (let axis = 0; axis < 3; ++axis)
          draw.origin[axis] = draw.anchorOrigin[axis] - (frame.eyeOrigin ? frame.eyeOrigin[axis] : 0)
        if (zoomCover||orbitCover) draw.mix = 1
        else if (next.spec.fade && draw.previous) draw.mix = mix
        draws.push(draw)
      }
    }
    let blendEnd = this.fading ? next.fadeStart + FADE_DURATION_MS : 0
    if (!copyLanding && typeof frame.resolveBindings === 'function') {
      const bindingState = frame.resolveBindings(painted, frame, draws)
      if (bindingState === true) {
        this.fading = true
        if (Number.isFinite(frame.time)) blendEnd = Math.max(blendEnd, frame.time + FADE_DURATION_MS)
      } else if (bindingState && typeof bindingState === 'object') {
        if (bindingState.fading) this.fading = true
        if (Number.isFinite(bindingState.blendEnd)) blendEnd = Math.max(blendEnd, bindingState.blendEnd)
        else if (bindingState.fading && Number.isFinite(frame.time)) blendEnd = Math.max(blendEnd, frame.time + FADE_DURATION_MS)
      }
    }
    const submission = {...frame, draws, blendEnd}
    if (desktopFlight) {
      submission.rootDepthPrefix = rootDepthPrefix
      if (copyLanding) submission.landingToken = picture.token
    }
    if (!this.renderHAL.drawBatch(submission)) return false
    if (desktopFlight) {
      this.lastPaintedCut = painted
      if (zoomCover) this.surfaceMetrics.zoomCoverFrames = (this.surfaceMetrics.zoomCoverFrames || 0) + 1
      if(orbitCover)this.surfaceMetrics.orbitCoverFrames=(this.surfaceMetrics.orbitCoverFrames||0)+1
    }
    this.lastDrawCount = draws.length
    if (projectedPan) ++this.surfaceMetrics.projectedPanFrames
    if (next !== this.displayedCut) {
      const old = this.displayedCut, previousRoot = this.rootCut
      if (projectedPan) ++this.surfaceMetrics.projectedPanPublications
      if (!this.surfaceBridge && old && old !== previousRoot && next === previousRoot) ++this.surfaceMetrics.projectionFallbacks
      this.displayedCut = next; next.state = 'displayed'; ++this.surfaceMetrics.cutsPublished
      if (desktopFlight && this.retainGeometry && next.spec.restingPose) {
        if (next.spec.restingPose !== this.surfaceRestPose) {
          this.surfaceRestPose = next.spec.restingPose
          ++this.surfaceRestGeneration
        }
        next.restingGeneration = this.surfaceRestGeneration
      }
      const handoff = !next.root && this.replacementRoot && next.spec.images === this.replacementRoot.spec.images
      if (handoff) {
        this.rootCut = this.replacementRoot
        this.rootCut.state = 'displayed'
        this.replacementRoot = null
        ++this.surfaceVersion
      } else if (next.root) this.rootCut = next
      if (this.surfaceBridge) { ++this.surfaceMetrics.rootBridges; this.surfaceBridge = false; ++this.surfaceVersion }
      else if (next === this.surfaceStage) { this.surfaceStage = null; next.resolve(next.spec.id) }
      if (old && old !== this.rootCut) {
        const zoomParent = desktopFlight && !next.root && old.spec.images === next.spec.images &&
          old.spec.camera && next.spec.camera && !old.spec.camera.model && !next.spec.camera.model &&
          old.spec.camera.range >= next.spec.camera.range * 1.5 &&
          old.spec.camera.range <= next.spec.camera.range * 9 &&
          Math.abs(old.spec.camera.tilt-next.spec.camera.tilt)<.12 &&
          Math.abs(old.spec.camera.yaw-next.spec.camera.yaw)<.2 &&
          (old.spec.zoomOverview || old.spec.imageryError !== null && old.spec.imageryError !== undefined)
        if (desktopFlight && (old.spec.flightCoverage || zoomParent) && !next.root && old.spec.images === next.spec.images) {
          clearFlightCut(this)
          this.flightCut = old; ++this.surfaceVersion
          if (zoomParent) old.zoomCover = true
          // GPU buffers remain owned by the cut. Its captured Wasm revision
          // must be free before navigation can select another view.
          old.spec.groundCapture?.release(); old.spec.groundCapture = null; old.spec.release = null
        } else if(desktopFlight&&!next.root&&old.spec.orbitDetail&&next.spec.localOrbit&&old.spec.images===next.spec.images&&
          sameOrbit(old.spec.camera,next.spec.camera)&&orientationDistance(old.spec.camera,next.spec.camera)>1e-7) {
          // Keep up to two already rendered local orientations. They own real GPU
          // handles, but not a scarce native capture lease. Admission can
          // relinquish it under actual (not estimated) handoff pressure.
          this.orbitCuts.unshift(old);++this.surfaceVersion
          if(this.orbitCuts.length>2)clearOrbitCut(this)
          if(old.spec.groundCapture){old.spec.groundCapture.release();old.spec.groundCapture=null;old.spec.release=null}
          old.spec.groundIndex=null
        } else this.cancelSurfacePlan(old)
      }
      if (desktopFlight && (next.root || handoff) && this.flightCut && next.spec.images !== this.flightCut.spec.images) clearFlightCut(this)
      if(desktopFlight)for(const cover of this.orbitCuts.slice())if(cover.spec.images!==next.spec.images||
        next.spec.orbitDetail&&sameOrbit(cover.spec.camera,next.spec.camera)&&orientationDistance(cover.spec.camera,next.spec.camera)<1e-7)clearOrbitCut(this,cover)
      if ((next.root || handoff) && previousRoot && previousRoot !== old && previousRoot !== next) this.cancelSurfacePlan(previousRoot)
      this.wake()
    }
    return true
  },
  failSurfacePlan(plan, error) {
    if (['cancelled', 'closed'].includes(plan.state)) return
    if (error.code !== 'surface_residency_changed') ++this.surfaceMetrics.surfaceFailures
    plan.reject(error); this.cancelSurfacePlan(plan)
  },
  cancelSurfacePlan(plan) {
    if (['cancelled', 'closed'].includes(plan.state)) return
    plan.state = 'cancelled'; plan.reject(abortError())
    if(desktopFlight&&this.orbitCuts.includes(plan)){this.orbitCuts.splice(this.orbitCuts.indexOf(plan),1);++this.surfaceVersion}
    if (this.replacementRoot === plan) { this.replacementRoot = null; ++this.surfaceVersion }
    if (this.surfaceStage === plan) {
      if (desktopFlight && this.renderHAL.interruptUploadGroup) this.renderHAL.interruptUploadGroup()
      this.surfaceStage = null; this.surfaceBridge = false
    }
    if (plan.task) plan.task.cancel()
    if (plan.resolveTask) plan.resolveTask.cancel()
    if (plan.audit) plan.audit.cancel()
    if (plan.evictionTimer !== null) {
      this.tasks.platform.clearTimer(plan.evictionTimer)
      plan.evictionTimer = null
    }
    if (plan.uninstalledBytes) { this.gpuBytes -= plan.uninstalledBytes; plan.uninstalledBytes = 0 }
    if (plan.uninstalledTextures) { this.gpuTextureBytes -= plan.uninstalledTextures; plan.uninstalledTextures = 0 }
    // Unpin only this cut's references and yield between them. The custom
    // return() continues cleanup even if TaskRunner.destroy cancels it before
    // the first next(); a not-yet-started generator's finally would be skipped.
    const pipeline = this
    const cleanup = (function* () {
      if (plan.ownsDrawState) for (const draw of plan.resolved) {
        pipeline.renderHAL.releaseDraw(draw)
        yield
      }
      for (const [name, entry] of plan.pinnedByName) {
        if (entry.poolOwned) {
          entry.pins?.delete(plan)
          plan.pinnedByName.delete(name)
          continue
        }
        if (desktopFlight && plan.restingGeneration && entry.descriptor.kind === 'buffer' &&
            !(entry.restingGeneration >= plan.restingGeneration))
          entry.restingGeneration = plan.restingGeneration
        entry.pins.delete(plan); plan.pinnedByName.delete(name)
        if (!entry.pins.size) {
          const imageSource = entry.descriptor.imageSource
          const retain = entry.descriptor.kind === 'texture' ? pipeline.retainTextures : pipeline.retainGeometry
          if (retain && entry.available && (!imageSource || pipeline.sources.has(imageSource)) &&
              pipeline.sources.has(plan.spec.source) && !pipeline.destroyed && !pipeline.surfaceLost) {
            entry.cacheOwner = plan.spec.source
            if (entry.descriptor.prepare !== null) entry.descriptor = {...entry.descriptor, prepare:null}
            pipeline.addIdleGpuAsset(entry); ++pipeline.surfaceVersion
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
      plan.cpuAssets = []; --this.surfaceClosures; this.surfacePlans.delete(plan)
      this.releaseSurfaceSlots(); this.finishDestroy()
    }
    Promise.resolve().then(() => { if (typeof plan.spec.release === 'function') return plan.spec.release() }).then(() => finished(), finished)
  },
  releaseSurfaceSource(source) {
    if (this.replacementRoot && (this.replacementRoot.spec.source === source || this.replacementRoot.spec.images === source))
      this.cancelSurfacePlan(this.replacementRoot)
    if (desktopFlight && this.flightCut && (this.flightCut.spec.source === source || this.flightCut.spec.images === source)) clearFlightCut(this)
    if(desktopFlight)for(const cover of this.orbitCuts.slice())if(cover.spec.source===source||cover.spec.images===source)clearOrbitCut(this,cover)
    if (this.idleGpuAssets) for (const entry of this.idleGpuAssets) if (entry.cacheOwner === source ||
        entry.descriptor.imageSource === source) {
      this.removeIdleGpuAsset(entry); this.retireSurfaceEntry(entry)
    }
    if (this.surfaceStage && (this.surfaceStage.spec.source === source ||
        this.surfaceStage.rows.some(row => row.descriptor.imageSource === source)))
      this.cancelSurfacePlan(this.surfaceStage)
    if (desktopFlight) for (const plan of this.surfacePlans)
      if (plan.warmTexture && (plan.spec.source === source || plan.spec.resources[0].imageRequest.source === source))
        this.cancelSurfacePlan(plan)
    for (const entry of [...this.poolTextureEntries]) {
      if (entry.poolSource === source || entry.descriptor.imageSource === source) {
        entry.poolActive = false
        this.failPoolTexture(entry, abortError())
        this.retireSurfaceEntry(entry)
      }
    }
  },
  surfaceContextChanged(event) {
    this.surfaceLost = event.lost; this.surfaceEpoch = event.epoch
    if (event.lost) {
      this.releaseSurfaceSlots(abortError())
      this.stopSurfacePoll()
      // The runtime retains immutable core captures and explicitly restages
      // root/current cuts after restoration. Old GL epochs never become valid.
      this.displayedCut = this.rootCut = this.replacementRoot = null
      if (desktopFlight) {this.flightCut=null;this.orbitCuts.length=0}
      for (const plan of [...this.surfacePlans]) this.cancelSurfacePlan(plan)
      for (const entry of [...this.poolTextureEntries]) {
        entry.poolActive = false
        this.failPoolTexture(entry, abortError())
        if (entry.producer) entry.producer.cancel()
        if (entry.handle) this.poolTextureByHandle.delete(entry.handle)
        if (entry.poolRetireResolves) {
          const resolves = entry.poolRetireResolves; entry.poolRetireResolves = null
          for (const resolve of resolves) resolve()
        }
      }
      this.poolTextureByHandle.clear()
      for (const entry of [...this.gpuEntries.values()]) {
        entry.handle = null; entry.available = false
        if (!entry.uploadPending && !entry.producer) { this.releaseSurfaceWorkspace(entry); this.dropSurfaceEntry(entry) }
      }
    }
    this.notifySurface(this.surfaceLost ? 'lost' : 'restored')
    this.wake(); this.finishDestroy()
  },
  destroySurfaces() {
    this.releaseSurfaceSlots(abortError())
    this.surfaceListeners.clear()
    if (!this.renderHAL) return
    this.stopSurfacePoll()
    this.displayedCut = this.rootCut = this.replacementRoot = null
    if (desktopFlight) {this.flightCut=null;this.orbitCuts.length=0}
    if (this.idleGpuAssets) {
      for (const entry of this.idleGpuAssets) this.retireSurfaceEntry(entry)
      this.idleGpuAssets.clear()
      this.idleGpuTextures?.clear()
    }
    for (const plan of [...this.surfacePlans]) this.cancelSurfacePlan(plan)
    for (const entry of [...this.poolTextureEntries]) {
      entry.poolActive = false
      this.failPoolTexture(entry, abortError())
      this.retireSurfaceEntry(entry)
    }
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
        this.gpuEntries.size || this.surfacePlans.size || this.poolTextureEntries.size || this.poolTextureByHandle.size) return false
    this.renderHAL.destroy(); this.surfaceDestroyed = true
    if (this.unsubscribeSurface) this.unsubscribeSurface()
    return true
  },
  surfaceStats() {
    return {...this.surfaceMetrics, gpuBytes: this.gpuBytes, gpuTextureBytes: this.gpuTextureBytes, poolTextureBytes: this.poolTextureBytes,
      poolTextures: this.poolTextureEntries.size, gpuFeedbackBytes:this.gpuFeedbackBytes,
      gpuGeometryBytes: this.gpuBytes - this.gpuTextureBytes - this.gpuFeedbackBytes,
      maximumSurfaceGpuBytes: this.maximumSurfaceGpuBytes,
      gpuEntries: this.gpuEntries.size, surfaceMetricBytes: this.surfaceMetricBytes, surfaceWorkBytes: this.surfaceWorkBytes,
      surfacePreparing: this.surfacePreparing, surfacePlanning: this.surfacePlanning, surfaceClosures: this.surfaceClosures,
      surfacePlans: this.surfacePlans.size,
      surfacePendingUploads: this.surfacePendingUploads, surfacePendingRetirements: this.surfacePendingRetirements,
      displayedCut: this.displayedCut && this.displayedCut.spec.id, stagingCut: this.surfaceStage && this.surfaceStage.spec.id,
      stagingReady: !!this.surfaceStage && this.surfaceStage.state === 'ready', surfaceLost: this.surfaceLost}
  }
}

module.exports = {surfaceMethods, surfaceBinding, surfaceBuffer, surfaceImage}
