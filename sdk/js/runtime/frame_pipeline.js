'use strict'

const {abortError, requestOptions, headerObject, normalizeResponse} = require('../transport/hal_response')
const {RequestQueue} = require('./request_queue')
const {inspectEncodedImage} = require('../imagery/encoded_image')
const {providerTransport, retryAfterMs} = require('../imagery/provider_transport')
const {imageLimits, checkDecodedShape} = require('../imagery/image_decode_budget')
const {surfaceMethods} = require('./frame_surfaces')
const {coreMethods} = require('./frame_core')
const {cpuAssetMethods} = require('./frame_cpu_assets')

function capacityError(message) { return Object.assign(Error(message), {code: 'input_capacity', retryable: true}) }
function classifyImage(response, metrics) {
  const {headers, status} = response
  // Some providers send a perfectly decodable placeholder with status 200.
  // Normalize before preview GETs can enter the encoded LRU or start decoding.
  if (status === 200 && (headers['x-ve-tile-info']?.trim().toLowerCase() === 'no-tile' ||
      headers['blank-tile']?.trim().toLowerCase() === 'true')) {
    ++metrics.imageNoTile
    response.status = 410
  } else if (status === 401 || status === 403) ++metrics.imageAuthErrors
  else if (status === 429) ++metrics.imageRateLimits
  else if (status >= 500) ++metrics.imageServerErrors
}
function imageHttpError(lease, key) {
  const {status, headers} = lease
  const retryable = status === 429 || status >= 500
  const error = Object.assign(Error('Image request returned HTTP ' + status),
    {code: 'image_http', status, imageKey: key, retryable})
  if (retryable) error.retryAfterMs = retryAfterMs(headers)
  return error
}
function positive(value, maximum, label) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw Error('Invalid ' + label)
  return value
}
function label(value, maximum, name) {
  if (typeof value !== 'string' || !value || value.length > maximum) throw Error('Invalid ' + name)
  return value
}

// Single owner for inputs, native images, complete cuts and GPU lifetimes.
// Leases are valid until release;
// logical cancellation never proves that native work or disposal has finished.
class FramePipeline {
  constructor(options) {
    const {tasks, transport, maximumConcurrentRequests = 6, terrainConcurrentRequests, imageryConcurrentRequests,
      maximumInputBytes = 8 * 1024 * 1024, maximumResidentInputBytes = 0,
      maximumCpuBytes = 64 * 1024 * 1024, maximumEntries = 4096, maximumDemands = 8192, maximumSources = 16,
      imageDecoder = null, maximumConcurrentDecodes = 2, maximumImageEntries = 256} = options
    for (const method of ['runBackground', 'destroy'])
      if (!tasks || typeof tasks[method] !== 'function') throw Error('Pipeline requires TaskRunner ' + method)
    if (!transport || typeof transport.fetch !== 'function') throw Error('Pipeline requires TransportHAL')
    this.tasks = tasks; this.transport = transport
    this.maximumConcurrentRequests = positive(maximumConcurrentRequests, 256, 'request concurrency')
    this._splitPools = terrainConcurrentRequests !== undefined || imageryConcurrentRequests !== undefined
    this.terrainConcurrentRequests = positive(terrainConcurrentRequests ?? this.maximumConcurrentRequests, 256, 'terrain request concurrency')
    this.imageryConcurrentRequests = positive(imageryConcurrentRequests ?? this.maximumConcurrentRequests, 256, 'imagery request concurrency')
    this.maximumInputBytes = positive(maximumInputBytes, Number.MAX_SAFE_INTEGER, 'input byte budget')
    if (!Number.isSafeInteger(maximumResidentInputBytes) || maximumResidentInputBytes < 0 ||
        maximumResidentInputBytes >= this.maximumInputBytes)
      throw Error('Invalid resident input byte budget')
    this.maximumResidentInputBytes = maximumResidentInputBytes
    this.maximumCpuBytes = positive(maximumCpuBytes, Number.MAX_SAFE_INTEGER, 'CPU byte budget')
    this.maximumEntries = positive(maximumEntries, 65536, 'entry limit')
    this.maximumDemands = positive(maximumDemands, 65536, 'demand limit')
    this.maximumSources = positive(maximumSources, 256, 'source limit')
    this.maximumConcurrentDecodes = positive(maximumConcurrentDecodes, 32, 'image concurrency')
    this.maximumImageEntries = positive(maximumImageEntries, 4096, 'image entry limit')
    this.imageDecoder = null; this.decoderBaseBytes = 0
    if (imageDecoder) this.attachImageDecoder(imageDecoder)
    this.imageEntries = new Set(); this.imageQueue = new RequestQueue(); this.decodeQueue = new RequestQueue()
    this.imageLogicalDemand = 0; this.internalInputDemand = 0; this.internalImageDemand = 0; this.inspectingImages = 0
    this.physicalDecodes = 0; this.imageRetirements = 0
    this.continuationBytes = 0; this.imageWorkBytes = 0; this.imageResidentBytes = 0
    this.sources = new Map(); this.entries = new Set(); this.queue = new RequestQueue()
    this.imageryInputs = new RequestQueue()
    this.serial = 0; this.pump = null; this.lruHead = null; this.lruTail = null
    this.recentPrepared = null
    this.logicalDemand = 0; this.physicalInFlight = 0; this.nonAbortableInFlight = 0
    this.physicalBytes = 0; this.residentBytes = 0; this.lruBytes = 0; this.destroyed = false; this.tasksDrained = false
    this.admissionLimited = false; this.failure = null; this.drainSettled = false; this.decoderDestroyed = !imageDecoder
    this.metrics = {started: 0, completed: 0, cacheHits: 0, evicted: 0, abandonedReused: 0,
      renewedAfterAbort: 0, abortFailures: 0, peakPhysicalInFlight: 0, peakInputBytes: this.decoderBaseBytes, peakEntries: 0,
      imagesDecoded: 0, imageDisposalFailures: 0, peakPhysicalDecodes: 0, peakImageEntries: 0,
      imageNoTile: 0, imageAuthErrors: 0, imageRateLimits: 0, imageServerErrors: 0, imageRetries: 0}
    this.drained = new Promise((resolve, reject) => { this.resolveDrained = resolve; this.rejectDrained = reject })
    this.initializeCore(options)
    this.initializeCpuAssets(options)
    this.initializeSurfaces(options)
    this.observeBytes()
  }
  attachImageDecoder(decoder) {
    if (this.destroyed || this.imageDecoder) throw Error('Image decoder already attached or pipeline destroyed')
    for (const method of ['quote', 'maximumQuote', 'canDecode', 'decode', 'dispose', 'destroy'])
      if (typeof decoder[method] !== 'function') throw Error('Invalid ImageDecodeHAL ' + method)
    if (!Number.isSafeInteger(decoder.baseBytes) || decoder.baseBytes < 0 || decoder.baseBytes >= this.maximumInputBytes ||
        this.metrics && this.inputBytes() + decoder.baseBytes > this.inputCapacity())
      throw capacityError('Image decoder pool exceeds the input budget')
    this.imageDecoder = decoder; this.decoderBaseBytes = decoder.baseBytes; this.decoderDestroyed = false
    if (this.metrics) this.observeBytes()
  }
  nextSerial() {
    if (this.serial === Number.MAX_SAFE_INTEGER) throw Error('Pipeline identity space exhausted')
    return ++this.serial
  }
  createSource(identity, transport = this.transport, requiresImageHeaders = false) {
    if (this.destroyed) throw Error('Pipeline destroyed')
    label(identity, 1024, 'source')
    if (!transport || typeof transport.fetch !== 'function') throw Error('Invalid transport')
    if (this.sources.size === this.maximumSources) throw capacityError('Sources full')
    const token = Object.freeze({id: this.nextSerial(), identity})
    if (requiresImageHeaders) transport = providerTransport(transport, this.tasks, this.metrics)
    this.sources.set(token, {active: true, transport, requiresImageHeaders,
      entries: new Map(), images: new Map(), assets: new Map(), physical:0, queued:0})
    return token
  }
  prepareInput({source, key, url, maxBytes, timeoutMs, headers, priority = 0}) {
    if (this.destroyed) throw Error('Pipeline destroyed')
    const owner = this.sources.get(source)
    if (!owner) throw Error('Unknown or released source')
    label(key, 1024, 'key'); label(url, 8192, 'URL')
    if (!Number.isFinite(priority)) throw Error('Invalid priority')
    const options = requestOptions({maxBytes, timeoutMs, headers})
    const workspaceBytes = options.maxBytes * 2
    if (!Number.isSafeInteger(workspaceBytes) || !this.canReserveInputWorkspace(workspaceBytes))
      throw capacityError('Workspace exceeds input budget')
    options.headers = headerObject(options.headers)
    const headerKeys = Object.keys(options.headers).sort()
    if (headerKeys.length > 32 || headerKeys.reduce((sum, name) => sum + name.length + options.headers[name].length, 0) > 16384)
      throw Error('Headers exceed limit')
    Object.freeze(options.headers)
    const signature = JSON.stringify([url, maxBytes, options.timeoutMs, headerKeys.map(name => [name, options.headers[name]])])
    const prepared = {owner, key, url, options, signature, workspaceBytes, priority}
    this.checkInputIdentity(prepared)
    return prepared
  }
  checkInputIdentity({owner, key, signature}) {
    if (!owner.active) throw Error('Unknown or released source')
    const entry = owner.entries.get(key)
    if (entry && entry.signature !== signature) throw Error('Content identity inconsistent')
    const image = owner.images.get(key)
    if (image && image.prepared.signature !== signature) throw Error('Content identity inconsistent')
  }
  requireDemand() {
    if (this.logicalDemand - this.internalInputDemand + this.imageLogicalDemand - this.internalImageDemand +
        this.coreLogicalDemand + this.cpuLogicalDemand - this.internalCpuDemand >= this.maximumDemands)
      throw capacityError('Demand full')
  }
  request(spec) { return this.requestInput(this.prepareInput(spec)).handle }
  rawQueue(entry) { return entry.imagery ? this.imageryInputs : this.queue }
  requestImageInput(spec, priority) {
    const prepared = this.prepareInput({...spec, priority})
    prepared.imagery = true
    return this.requestInput(prepared).handle
  }
  // Derived buffers use private symbol keys, share the byte-cache LRU and
  // release their credit through the same leases as a completed input.
  cachePreparedBytes(source, key, data) {
    const owner = this.sources.get(source)
    if (typeof key !== 'symbol' || !(data instanceof ArrayBuffer) || !data.byteLength)
      throw Error('Invalid prepared buffer')
    if (this.destroyed || !owner) return false
    const previous = owner.entries.get(key)
    if (previous && previous.consumers.size) return false
    return this.storeIdle(owner, key, key, {data, byteLength: data.byteLength}, previous)
  }
  storeIdle(owner, key, signature, response, previous) {
    // A failed replacement leaves the earlier measurement available.
    if (!previous && this.entries.size >= this.maximumEntries) return false
    if (this.inputBytes() - (previous ? previous.response.byteLength : 0) + response.byteLength > this.inputCapacity()) return false
    if (previous) this.forget(previous)
    const entry = {owner, key, signature, state: 'ready', queueIndex: -1, consumers: new Set(),
      response, done: Promise.resolve(), finish() {}, cacheable: true, fresh: key !== signature}
    owner.entries.set(key, entry); this.entries.add(entry); this.residentBytes += response.byteLength
    if (!entry.fresh) this.recentPrepared = entry
    this.metrics.peakEntries = Math.max(this.metrics.peakEntries, this.entries.size)
    this.addLru(entry); this.observeBytes()
    return true
  }
  // One physical stream fills the existing encoded-input LRU. Its scratch
  // reservation covers a response chunk, one tile and its request table.
  // Delivery still goes through the regular image admission and decode path.
  requestImageBatch(source, requests, ready) {
    const owner = this.sources.get(source)
    if (!owner?.active || !requests.length || requests.length > 512) return null
    // Provider adapters must explicitly negotiate per-tile availability.
    if (owner.requiresImageHeaders && !requests.every(r => owner.transport.canBatch?.(r.url))) return null
    const maxBytes = requests[0].maxBytes
    const workspaceBytes = 1048576 + 65536 + maxBytes
    if (!this.canStartInput(owner, true) || !this.canReserveInputWorkspace(workspaceBytes) ||
        this.entries.size >= this.maximumEntries || this.destroyed) return null
    const key = Symbol()
    let admission
    try {
      admission = this.requestInput({owner, key, signature:key, workspaceBytes, imagery:true, priority:0, options:{maxBytes}})
    } catch (error) {
      if (error.code === 'input_capacity') return null
      throw error
    }
    const {entry, handle} = admission
    const counts = owner.streams || (owner.streams = {active:0, pending:0, received:0, errors:0, cancelled:0, bytes:0})
    let pending = requests.length
    ++counts.active
    counts.pending += pending
    handle.done.then(() => {
      --counts.active
      counts.pending -= pending
      if (entry.abandoned || entry.startedAt === undefined && entry.state === 'released') counts.cancelled += pending
      else counts.errors += pending
    })
    // The normal cooperative input queue waits for transient decode/mesh
    // workspaces instead of switching a whole cut back to serial GETs.
    entry.launch = () => owner.transport.fetchBatch(requests.map(r => r.url), maxBytes, (i, status, data) => {
      if (!owner.active || entry.abandoned || entry.state !== 'physical') return
      const spec = requests[i]
      --pending
      --counts.pending
      if (status === 200) { ++counts.received; counts.bytes += data.byteLength }
      else ++counts.errors
      if (status === 200 && !owner.entries.has(spec.key)) {
        const response = normalizeResponse(status, data, {}, maxBytes)
        Object.freeze(response.headers)
        Object.freeze(response)
        this.storeIdle(owner, spec.key, this.prepareInput(spec).signature, response)
      }
      ready(i, status)
    })
    return handle
  }
  borrowPreparedBytes(source, key) {
    const owner = this.sources.get(source)
    if (typeof key !== 'symbol' || this.destroyed || !owner || !owner.entries.has(key)) return null
    return this.requestInput({owner, key, signature: key, priority: 0}, true).handle
  }
  requestInput(prepared, internal = false) {
    const {owner, key, url, options, signature, workspaceBytes, priority} = prepared
    let entry = owner.entries.get(key)
    if (entry && entry.signature !== signature) throw Error('Content identity has inconsistent request parameters')
    if (!internal) this.requireDemand()
    if (!entry) {
      if (this.entries.size === this.maximumEntries) {
        if (this.lruHead) this.forget(this.evictionCandidate())
        else throw capacityError('Input entry count is full')
      }
      entry = {owner, key, url, options, signature, workspaceBytes, imagery:prepared.imagery, serial: this.nextSerial(), priority,
        state: 'queued', queueIndex: -1, consumers: new Set(), task: null, response: null, cacheable: false,
        abandoned: false, abortAttempted: false, lru: false, previous: null, next: null}
      entry.done = new Promise(resolve => { entry.finish = resolve })
      owner.entries.set(key, entry); this.entries.add(entry); this.rawQueue(entry).add(entry); ++owner.queued
      this.metrics.peakEntries = Math.max(this.metrics.peakEntries, this.entries.size)
    }
    const consumer = {active: true, delivered: false, priority, internal}
    const promise = new Promise((resolve, reject) => { consumer.resolve = resolve; consumer.reject = reject })
    entry.consumers.add(consumer); ++this.logicalDemand
    if (internal) ++this.internalInputDemand
    if (entry.state === 'ready') {
      if (entry.fresh) entry.fresh = false
      else ++this.metrics.cacheHits
      this.removeLru(entry); this.deliver(entry, consumer)
    } else {
      this.reprioritize(entry); this.wake()
    }
    const handle = {promise, done: entry.done, cancel: () => this.release(entry, consumer), setPriority: value => {
      if (!Number.isFinite(value)) throw Error('Invalid request priority')
      if (consumer.active) { consumer.priority = value; this.reprioritize(entry); this.wake() }
    }}
    return {handle, entry}
  }
  reprioritize(entry) {
    entry.priority = -Infinity
    for (const consumer of entry.consumers) entry.priority = Math.max(entry.priority, consumer.priority)
    this.rawQueue(entry).update(entry)
  }
  deliver(entry, consumer) {
    consumer.delivered = true
    const response = entry.response
    consumer.resolve(Object.freeze({...response, release: options => {
      if (consumer.active && options && options.cache === false) entry.cacheable = false
      this.release(entry, consumer)
    }}))
  }
  release(entry, consumer) {
    if (!consumer.active) return
    consumer.active = false; entry.consumers.delete(consumer); --this.logicalDemand
    if (consumer.internal) --this.internalInputDemand
    if (!consumer.delivered) consumer.reject(abortError())
    if (entry.consumers.size) this.reprioritize(entry)
    else if (entry.state === 'queued') this.forget(entry)
    else if (entry.state === 'physical') this.abort(entry)
    else if (entry.state === 'ready') {
      if (entry.cacheable && entry.owner.active && !this.destroyed) this.addLru(entry)
      else this.forget(entry, false)
    }
    this.wake()
  }
  abort(entry) {
    entry.abandoned = true
    if (entry.abortAttempted || !entry.task) return
    entry.abortAttempted = true
    try { entry.task.abort() } catch (_) { ++this.metrics.abortFailures }
    // No credit changes here, even for an adapter advertising physical abort.
  }
  addLru(entry) {
    if (entry.lru) return
    entry.lru = true; entry.previous = this.lruTail
    if (this.lruTail) this.lruTail.next = entry; else this.lruHead = entry
    this.lruTail = entry
    if (entry.response) this.lruBytes += entry.response.byteLength
  }
  removeLru(entry) {
    if (!entry.lru) return
    if (entry.previous) entry.previous.next = entry.next; else this.lruHead = entry.next
    if (entry.next) entry.next.previous = entry.previous; else this.lruTail = entry.previous
    entry.lru = false; entry.previous = null; entry.next = null
    if (entry.response) this.lruBytes -= entry.response.byteLength
  }
  evictionCandidate() {
    // Reconstructing the most recent geometry measurement costs a GPU pass.
    // Prefer another idle input when available. A lone measurement is evictable.
    const first = this.lruHead
    return first && first === this.recentPrepared && first.next ? first.next : first
  }
  forget(entry, evict = true) {
    if (entry.state === 'physical' || entry.consumers.size) throw Error('Cannot release owned input')
    if (entry.state === 'queued') --entry.owner.queued
    this.rawQueue(entry).remove(entry); this.removeLru(entry)
    if (this.recentPrepared === entry) this.recentPrepared = null
    if (entry.response) { this.residentBytes -= entry.response.byteLength; if (evict) ++this.metrics.evicted }
    entry.response = null; entry.state = 'released'
    entry.owner.entries.delete(entry.key); this.entries.delete(entry); entry.finish()
  }
  inputWorkspaceBytes() {
    return this.physicalBytes + this.decoderBaseBytes +
      this.continuationBytes + this.imageWorkBytes + this.imageResidentBytes +
      this.surfaceWorkBytes + this.coreContinuationBytes + this.cpuWorkBytes
  }
  hasInputProducer() {
    return this.terrainPhysicalInFlight > 0 || this.physicalInFlight > 0 || this.physicalDecodes > 0 || this.inspectingImages > 0 ||
      this.imageRetirements > 0 || this.surfacePreparing > 0 || this.surfacePendingUploads > 0 ||
      this.surfaceUploads.length > 0 || this.corePhysicalJobs > 0 || this.cpuPhysicalJobs > 0
  }
  hasActiveInputWorkspace() {
    return this.hasInputProducer() || this.coreContinuationBytes > 0 || this.continuationBytes > 0
  }
  canEvictLruFor(neededBytes = 0, needsEntry = false) {
    if (!this.lruHead) return false
    if (needsEntry) return true
    if (!this.maximumResidentInputBytes) return true
    if (this.residentBytes > this.maximumResidentInputBytes) return true
    // Protect cached responses up to maximumResidentInputBytes while transient
    // workspaces are active. Only allow evicting protected LRU if no transient
    // work is active to free space and this single operation cannot fit.
    return !this.hasActiveInputWorkspace() && this.inputBytes() + neededBytes > this.inputCapacity()
  }
  inputBytes() {
    return this.residentBytes + this.inputWorkspaceBytes()
  }
  inputCapacity() { return Math.min(this.maximumInputBytes, this.maximumCpuBytes - this.coreArenaBytes - this.cpuResidentBytes - this.surfaceMetricBytes) }
  canReserveInputWorkspace(bytes) {
    const needed = bytes + this.decoderBaseBytes
    if (needed > this.maximumInputBytes) return false
    while (needed > this.inputCapacity() && this.idleCpuAssets.size)
      this.dropCpuAsset(this.idleCpuAssets.values().next().value)
    return needed <= this.inputCapacity()
  }
  cpuBytes() { return this.coreArenaBytes + this.cpuResidentBytes + this.surfaceMetricBytes + this.inputBytes() }
  observeBytes() {
    this.metrics.peakInputBytes = Math.max(this.metrics.peakInputBytes, this.inputBytes())
    this.metrics.peakCpuBytes = Math.max(this.metrics.peakCpuBytes || 0, this.cpuBytes())
  }
  canStartInput(owner, isImage = false, priority = 0) {
    if (!this._splitPools) return this.physicalInFlight < this.maximumConcurrentRequests
    // Keep speculative GETs queued while terrain competes for sockets.
    // settle() wakes the queue as soon as the last competing transfer
    // leaves, even if every preview request is still in the long tail.
    if (isImage && priority < 0 && this.terrainActive && this.physicalInFlight + this.terrainPhysicalInFlight > owner.physical)
      return owner.physical < Math.ceil(this.imageryConcurrentRequests / 4)
    return owner.physical < (isImage ? this.imageryConcurrentRequests : this.terrainConcurrentRequests)
  }
  action() {
    if (this.destroyed) return null
    const surface = this.surfaceAction()
    if (surface) return surface
    const decode = this.decodeQueue.peek()
    if (decode && this.physicalDecodes < this.maximumConcurrentDecodes && this.imageDecoder.canDecode())
      return {kind: 'decode', entry: decode}
    const image = this.imageQueue.peek(), raw = this.queue.peek(), encoded = this.imageryInputs.peek()
    const core = this.coreCandidate(), cpu = this.cpuCandidate()
    if (!core && !cpu && !image && !raw && !encoded) return null
    let texture = null
    if (image) {
      const input = image.owner.entries.get(image.key), needsRequest = !input || input.state === 'queued'
      const needsEntry = !input && this.entries.size >= this.maximumEntries
      if ((!needsRequest || this.canStartInput(image.owner, true, image.priority)) && (!needsEntry || this.lruHead))
        texture = {kind: 'image', entry: image, bytes: image.maximumQuote.workBytes + (needsRequest ? image.prepared.workspaceBytes : 0), needsEntry}
    }
    // A saturated imagery source must not hide a terrain record that
    // has its own free physical slot, or vice versa.
    const input = raw && this.canStartInput(raw.owner) && {kind: 'input', entry: raw, bytes: raw.workspaceBytes}
    const imagery = encoded && this.canStartInput(encoded.owner, true, encoded.priority) &&
      {kind: 'input', entry: encoded, bytes: encoded.workspaceBytes}
    if (!core && !cpu && !texture && !input && !imagery) return null
    // All five heads share one credit snapshot. Compare only funded work
    // using the request heap's priority and FIFO tie break.
    const used = this.inputBytes(), capacity = this.inputCapacity()
    let best = null, bytes = 0, needsEntry = false
    for (const candidate of [core, cpu, texture, input, imagery]) {
      if (!candidate) continue
      if (!candidate.needsEntry && used + candidate.bytes <= capacity) {
        if (!best || this.queue.before(candidate.entry, best.entry)) best = candidate
      } else {
        if (candidate.needsEntry) needsEntry = true
        bytes = Math.max(bytes, candidate.bytes)
      }
    }
    if (best) return best
    // The LRU victim is independent of which blocked head needs room.
    return this.canEvictLruFor(bytes, needsEntry) ? {kind: 'evict', entry: this.evictionCandidate()} : this.idleCpuEviction()
  }
  onInputCapacity(callback) {
    // Prepared geometry still owns input credit between CPU preparation
    // and GPU submission. Only wait if some producer can release credit.
    if (this.destroyed || !this.hasInputProducer()) return
    if (!this.inputWaiters) this.inputWaiters = new Set()
    this.inputWaiters.add(callback)
    return () => this.inputWaiters.delete(callback)
  }
  wake() {
    if (this.inputWaiters?.size) for (const notify of this.inputWaiters) notify()
    const action = this.action()
    this.admissionLimited = (this.queue.length + this.imageryInputs.length + this.imageQueue.length + this.decodeQueue.length + this.coreQueue.length + this.cpuQueue.length > 0) && !action
    if (this.pump || !action) return
    const pipeline = this
    const handle = this.tasks.runBackground((function* () {
      for (;;) {
        const next = pipeline.action()
        if (!next) break
        if (next.kind.startsWith('surface-')) pipeline.advanceSurface(next)
        else if (next.kind.startsWith('core-')) pipeline.advanceCore(next)
        else if (next.kind === 'cpu-prepare') pipeline.prepareCpuAsset(next.entry)
        else if (next.kind === 'cpu-evict') pipeline.dropCpuAsset(next.entry)
        else if (next.kind === 'evict') pipeline.forget(next.entry)
        else if (next.kind === 'decode') pipeline.startDecode(next.entry)
        else if (next.kind === 'image') pipeline.admitImage(next.entry)
        else pipeline.start(next.entry)
        yield next.kind // Attribute the slowest cooperative step to its operation.
      }
    })(), 'pipeline')
    this.pump = handle
    handle.promise.then(() => { this.pump = null; this.wake() }, error => {
      this.pump = null
      if (!this.destroyed) { this.failure = error; this.destroy().catch(() => {}) }
    })
  }
  start(entry) {
    this.rawQueue(entry).remove(entry); entry.state = 'physical'; entry.abandoned = false; entry.abortAttempted = false
    --entry.owner.queued; ++entry.owner.physical
    entry.startedAt = this.tasks.nowMs?.()
    ++this.physicalInFlight; this.physicalBytes += entry.workspaceBytes; ++this.metrics.started
    this.metrics.peakPhysicalInFlight = Math.max(this.metrics.peakPhysicalInFlight, this.physicalInFlight)
    this.observeBytes()
    let task, contractError = null
    try { task = entry.launch ? entry.launch() : entry.owner.transport.fetch(entry.url, {...entry.options, priority: entry.priority}) }
    catch (error) { this.settle(entry, error); return }
    if (!task || !task.promise || typeof task.promise.then !== 'function') {
      this.settle(entry, Error('TransportHAL did not return a physical promise')); return
    }
    if (typeof task.abort !== 'function' || typeof task.supportsPhysicalAbort !== 'boolean')
      contractError = Error('Invalid TransportHAL cancellation contract')
    entry.task = task; entry.nonAbortable = task.supportsPhysicalAbort !== true
    if (entry.nonAbortable) ++this.nonAbortableInFlight
    if (!entry.consumers.size || this.destroyed || !entry.owner.active) this.abort(entry)
    Promise.resolve(task.promise).then(response => this.settle(entry, contractError, response), error => this.settle(entry, error))
  }
  settle(entry, error, response) {
    if (!error) {
      try {
        response = normalizeResponse(response.status, response.data, response.headers, entry.options.maxBytes)
        if (entry.imagery || entry.owner.images.has(entry.key)) classifyImage(response, this.metrics)
        Object.freeze(response.headers); Object.freeze(response)
      } catch (failure) { error = failure }
    }
    --this.physicalInFlight; this.physicalBytes -= entry.workspaceBytes; ++this.metrics.completed
    --entry.owner.physical
    const elapsed = this.tasks.nowMs?.() - entry.startedAt
    if (!error && !entry.abandoned && response?.status === 200 && Number.isFinite(elapsed) && elapsed >= 0) {
      const old = entry.owner.responseMs
      entry.owner.responseMs = old === undefined ? elapsed : .75 * old + .25 * elapsed
    }
    if (entry.nonAbortable) --this.nonAbortableInFlight
    entry.nonAbortable = false; entry.task = null
    if (error && entry.abandoned && entry.consumers.size && entry.owner.active && !this.destroyed) {
      // Demand renewed while an old abort was draining. Retry only after that
      // physical request has settled; never expose its cancellation to the new
      // owner or create a second uncounted producer for the same content.
      entry.state = 'queued'; ++this.metrics.renewedAfterAbort; this.rawQueue(entry).add(entry); ++entry.owner.queued
    } else if (!error && entry.owner.active && !this.destroyed) {
      entry.state = 'ready'; entry.response = response; this.residentBytes += response.byteLength
      entry.cacheable = response.status >= 200 && response.status < 300
      if (entry.abandoned && (entry.cacheable || entry.consumers.size)) ++this.metrics.abandonedReused
      for (const consumer of entry.consumers) this.deliver(entry, consumer)
      entry.finish()
      if (!entry.consumers.size) {
        if (entry.cacheable) this.addLru(entry); else this.forget(entry, false)
      }
    } else {
      entry.state = 'failed'
      for (const consumer of entry.consumers) {
        consumer.active = false; --this.logicalDemand; consumer.reject(error || abortError())
        if (consumer.internal) --this.internalInputDemand
      }
      entry.consumers.clear(); this.forget(entry)
    }
    this.wake(); this.finishDestroy()
  }
  checkedQuote(value) {
    if (!value || !Number.isSafeInteger(value.workBytes) || !Number.isSafeInteger(value.residentBytes) ||
        value.residentBytes < 1 || value.workBytes < value.residentBytes) throw Error('Invalid image footprint')
    return Object.freeze({workBytes: value.workBytes, residentBytes: value.residentBytes})
  }
  requestImage(spec, internalGpu = false) {
    if (!this.imageDecoder) throw Error('Pipeline has no ImageDecodeHAL')
    const prepared = this.prepareInput(spec), limits = imageLimits(spec.limits)
    if (limits.maximumBytes !== prepared.options.maxBytes) throw Error('Image and transport byte limits differ')
    const maximumQuote = this.checkedQuote(this.imageDecoder.maximumQuote(limits))
    if (!this.canReserveInputWorkspace(maximumQuote.workBytes + prepared.workspaceBytes))
      throw capacityError('One image continuation and response workspace exceed the input budget')
    const signature = JSON.stringify([prepared.signature, limits]), owner = prepared.owner
    let entry = owner.images.get(prepared.key)
    if (entry && entry.signature !== signature) throw Error('Image identity has inconsistent decode limits')
    if (entry && entry.state === 'quarantined') throw entry.cleanupError
    if (!internalGpu) this.requireDemand()
    if (!entry) {
      if (this.imageEntries.size >= this.maximumImageEntries) throw capacityError('Image entry count is full')
      entry = {owner, key: prepared.key, prepared, limits, maximumQuote, signature,
        serial: this.nextSerial(), priority: prepared.priority, queueIndex: -1, state: 'queued',
        consumers: new Set(), input: null, inputLease: null, inspection: null, info: null,
        quote: null, job: null, image: null, chargeKind: null, charge: 0, cacheInput: true}
      owner.images.set(entry.key, entry); this.imageEntries.add(entry); this.imageQueue.add(entry)
      this.metrics.peakImageEntries = Math.max(this.metrics.peakImageEntries, this.imageEntries.size)
    }
    const consumer = {active: true, delivered: false, priority: prepared.priority, internalGpu}
    const promise = new Promise((resolve, reject) => { consumer.resolve = resolve; consumer.reject = reject })
    entry.consumers.add(consumer); ++this.imageLogicalDemand
    if (internalGpu) ++this.internalImageDemand
    if (entry.state === 'ready') this.deliverImage(entry, consumer)
    this.prioritizeImage(entry); this.wake()
    return {promise, cancel: () => this.releaseImage(entry, consumer), setPriority: priority => {
      if (!Number.isFinite(priority)) throw Error('Invalid image priority')
      if (consumer.active) { consumer.priority = priority; this.prioritizeImage(entry); this.wake() }
    }}
  }
  prioritizeImage(entry) {
    entry.priority = -Infinity
    for (const consumer of entry.consumers) entry.priority = Math.max(entry.priority, consumer.priority)
    if (entry.state === 'queued') this.imageQueue.update(entry)
    if (entry.state === 'decodeQueued') this.decodeQueue.update(entry)
    if (entry.input && Number.isFinite(entry.priority)) entry.input.setPriority(entry.priority)
  }
  imageCharge(entry, kind, bytes) {
    if (entry.chargeKind) this[entry.chargeKind] -= entry.charge
    entry.chargeKind = kind; entry.charge = bytes
    if (kind) this[kind] += bytes
    this.observeBytes()
  }
  admitImage(entry) {
    this.imageQueue.remove(entry); entry.state = 'waitingInput'
    this.imageCharge(entry, 'continuationBytes', entry.maximumQuote.workBytes)
    try {
      // A cancelled transfer can be renewed before its abort drains. Its
      // retry must still compete with imagery, even without a preview GET.
      const input = this.requestInput({...entry.prepared, imagery: true, priority: entry.priority}, true)
      entry.input = input.handle
      input.handle.promise.then(lease => {
        if (entry.state === 'released') { lease.release(); return }
        entry.inputLease = lease
        if (lease.status < 200 || lease.status >= 300) {
          entry.cacheInput = false
          this.failImage(entry, imageHttpError(lease, entry.key))
        } else this.inspectImage(entry)
      }, error => { if (entry.state !== 'released') this.failImage(entry, error) })
      // Reserve both continuation and response before any dispatch. An admitted
      // image must not sit behind unfunded raw work and deadlock its own decode.
      if (input.entry.state === 'queued') this.start(input.entry)
    } catch (error) { this.failImage(entry, error) }
  }
  inspectImage(entry) {
    if (!entry.consumers.size || this.destroyed || !entry.owner.active) { this.dropImage(entry); return }
    entry.state = 'inspecting'
    try {
      entry.inspection = this.tasks.runBackground(inspectEncodedImage(entry.inputLease.data, entry.limits), 'image-inspection')
    } catch (error) { this.failImage(entry, error); return }
    ++this.inspectingImages
    entry.inspection.promise.then(info => this.finishInspection(entry, null, info), error => this.finishInspection(entry, error))
  }
  finishInspection(entry, error, info) {
    entry.inspection = null; --this.inspectingImages
    if (!entry.consumers.size || this.destroyed || !entry.owner.active) this.dropImage(entry)
    else if (error && error.name === 'AbortError') this.inspectImage(entry) // Renewed demand after cooperative cancellation.
    else if (error) { entry.cacheInput = false; this.failImage(entry, error) }
    else {
      try {
        entry.quote = this.checkedQuote(this.imageDecoder.quote(info))
        if (entry.quote.workBytes > entry.maximumQuote.workBytes) throw Error('Inspected image exceeds its continuation reservation')
        entry.info = info; this.imageCharge(entry, 'continuationBytes', entry.quote.workBytes)
        entry.state = 'decodeQueued'; this.decodeQueue.add(entry)
      } catch (failure) { this.failImage(entry, failure) }
    }
    this.wake(); this.finishDestroy()
  }
  startDecode(entry) {
    this.decodeQueue.remove(entry); entry.state = 'decoding'
    this.imageCharge(entry, 'imageWorkBytes', entry.quote.workBytes); ++this.physicalDecodes
    this.metrics.peakPhysicalDecodes = Math.max(this.metrics.peakPhysicalDecodes, this.physicalDecodes)
    try {
      entry.job = this.imageDecoder.decode(entry.inputLease.data, entry.info)
      if (!entry.job || !entry.job.promise || typeof entry.job.promise.then !== 'function')
        throw Error('ImageDecodeHAL did not return a physical promise')
    } catch (error) { this.finishDecode(entry, error); return }
    Promise.resolve(entry.job.promise).then(image => this.finishDecode(entry, null, image), error => this.finishDecode(entry, error))
  }
  finishDecode(entry, error, image) {
    --this.physicalDecodes
    if (!error) {
      try {
        checkDecodedShape(image, entry.info.width, entry.info.height)
        if (!image.native) throw Error('ImageDecodeHAL returned no uploadable image')
      } catch (failure) { error = failure }
    }
    if (error) { entry.cacheInput = false; this.failImage(entry, error) }
    else if (!entry.consumers.size || this.destroyed || !entry.owner.active) this.retireImage(entry)
    else {
      entry.image = image; entry.state = 'ready'; ++this.metrics.imagesDecoded
      this.imageCharge(entry, 'imageResidentBytes', entry.quote.residentBytes)
      for (const consumer of entry.consumers) this.deliverImage(entry, consumer)
    }
    this.wake(); this.finishDestroy()
  }
  deliverImage(entry, consumer) {
    consumer.delivered = true
    consumer.resolve(Object.freeze({native: entry.image.native, width: entry.image.width, height: entry.image.height,
      release: () => this.releaseImage(entry, consumer)}))
  }
  releaseImage(entry, consumer) {
    if (!consumer.active) return
    consumer.active = false; entry.consumers.delete(consumer); --this.imageLogicalDemand
    if (consumer.internalGpu) --this.internalImageDemand
    if (!consumer.delivered) consumer.reject(abortError())
    if (entry.consumers.size) this.prioritizeImage(entry)
    else if (entry.state === 'inspecting') entry.inspection.cancel()
    else if (entry.state === 'ready') this.retireImage(entry)
    else if (['queued', 'waitingInput', 'decodeQueued'].includes(entry.state)) this.dropImage(entry)
    // Decoding and disposal continue with their bytes and native slot charged.
    this.wake()
  }
  _failImgC(entry, error) {
    for (const c of entry.consumers) {
      c.active = false; --this.imageLogicalDemand
      if (c.internalGpu) --this.internalImageDemand
      if (!c.delivered) c.reject(error)
    }
    entry.consumers.clear()
  }
  failImage(entry, error) {
    this._failImgC(entry, error)
    if (entry.job) this.retireImage(entry); else this.dropImage(entry)
  }
  releaseImageInput(entry) {
    if (entry.inputLease) entry.inputLease.release({cache: entry.cacheInput})
    else if (entry.input) entry.input.cancel()
    entry.input = null; entry.inputLease = null
  }
  dropImage(entry) {
    if (entry.job || entry.inspection || entry.consumers.size) throw Error('Cannot release owned image')
    if (entry.state === 'queued') this.imageQueue.remove(entry)
    if (entry.state === 'decodeQueued') this.decodeQueue.remove(entry)
    this.imageCharge(entry, null, 0); this.releaseImageInput(entry)
    entry.state = 'released'; entry.info = null; entry.image = null
    entry.owner.images.delete(entry.key); this.imageEntries.delete(entry)
    this.wake(); this.finishDestroy()
  }
  retireImage(entry) {
    if (entry.state === 'retiring') return
    entry.state = 'retiring'; ++this.imageRetirements
    // Ready images keep their resident reservation; failed/abandoned decodes
    // keep the larger work reservation until the separate disposal receipt.
    Promise.resolve().then(() => this.imageDecoder.dispose(entry.job)).then(() => {
      --this.imageRetirements; entry.job = null; entry.image = null; entry.info = null; entry.cleanupError = null
      this.imageCharge(entry, null, 0); this.releaseImageInput(entry)
      if (entry.consumers.size && entry.owner.active && !this.destroyed) {
        entry.state = 'queued'; this.imageQueue.add(entry)
      } else this.dropImage(entry)
      this.wake(); this.finishDestroy()
    }, error => {
      --this.imageRetirements; ++this.metrics.imageDisposalFailures
      entry.state = 'quarantined'; entry.cleanupError = error
      this._failImgC(entry, error)
      this.wake(); this.finishDestroy()
    })
  }
  releaseSource(token) {
    const source = this.sources.get(token)
    if (!source) return
    this.releaseSurfaceSource(token)
    this.releaseCoreSource(token)
    this.sources.delete(token); source.active = false
    this.releaseCpuSource(source)
    // An upload keeps its delivered image until its own receipt. An old
    // source cannot deliver a pending image, including a disposal-time renewal.
    for (const entry of source.images.values())
      for (const consumer of entry.consumers) if (!consumer.internalGpu || !consumer.delivered) this.releaseImage(entry, consumer)
    for (const entry of source.entries.values()) {
      for (const consumer of entry.consumers) if (!consumer.internal) this.release(entry, consumer)
      // Image inspection/decoding/disposal may still read these bytes after
      // the source becomes stale. Its protected lease owns the final release.
      if (!entry.consumers.size) {
        if (entry.state === 'physical') this.abort(entry)
        else if (entry.state !== 'released') this.forget(entry, false)
      }
    }
    this.wake()
  }
  destroy() {
    if (!this.destroyed) {
      this.destroyed = true
      this.destroySurfaces()
      for (const token of this.sources.keys()) this.releaseSource(token)
      // Core/Worker jobs can still need this TaskRunner to drain a local
      // preparation or cancellation. Stop them before closing the scheduler.
      this.destroyCore().then(() => this.tasks.destroy()).then(() => {
        this.tasksDrained = true; this.finishDestroy()
      }, error => { this.failure = error; this.tasksDrained = true; this.finishDestroy() })
    } else if (this.drainSettled && [...this.imageEntries].some(entry => entry.state === 'quarantined')) {
      this.drainSettled = false
      this.drained = new Promise((resolve, reject) => { this.resolveDrained = resolve; this.rejectDrained = reject })
      for (const entry of this.imageEntries) if (entry.state === 'quarantined') this.retireImage(entry)
    }
    return this.drained
  }
  finishDestroy() {
    if (this.destroyed && !this.drainSettled && this.tasksDrained && this.coreStopFailure && !this.coreDrained) {
      this.drainSettled = true; this.rejectDrained(this.coreStopFailure); return
    }
    if (!this.destroyed || this.drainSettled || !this.tasksDrained || this.physicalInFlight || this.terrainFetchBytes ||
        this.inspectingImages || this.physicalDecodes || this.imageRetirements || !this.coreDrained || this.coreEntries.size || this.cpuAssets.size) return
    const retained = [...this.imageEntries].find(entry => entry.state === 'quarantined')
    if (retained) { this.drainSettled = true; this.rejectDrained(retained.cleanupError); return }
    if (this.imageEntries.size || this.entries.size) return
    try { if (!this.finishSurfaceDestroy()) return }
    catch (error) { this.failure = error }
    if (!this.decoderDestroyed) {
      try { this.imageDecoder.destroy(); this.decoderDestroyed = true; this.decoderBaseBytes = 0 }
      catch (error) { this.failure = error }
    }
    this.drainSettled = true
    if (this.failure) this.rejectDrained(this.failure); else this.resolveDrained()
  }
  inputCounts(source) {
    const owner = this.sources.get(source)
    return {active:owner?.physical || 0, queued:owner?.queued || 0}
  }
  stats() {
    return {...this.metrics, ...this.surfaceStats(), ...this.coreStats(), ...this.cpuAssetStats(), logicalDemand: this.logicalDemand, physicalInFlight: this.physicalInFlight,
      nonAbortableInFlight: this.nonAbortableInFlight, queued: this.queue.length + this.imageryInputs.length, entries: this.entries.size,
      sources: this.sources.size, physicalBytes: this.physicalBytes, residentBytes: this.residentBytes,
      lruBytes: this.lruBytes, maximumResidentInputBytes: this.maximumResidentInputBytes,
      inputWorkspaceBytes: this.inputWorkspaceBytes(),
      inputBytes: this.inputBytes(), cpuBytes: this.cpuBytes(), maximumCpuBytes: this.maximumCpuBytes,
      admissionLimited: this.admissionLimited, destroyed: this.destroyed,
      imageLogicalDemand: this.imageLogicalDemand, internalInputDemand: this.internalInputDemand, internalImageDemand: this.internalImageDemand,
      imageEntries: this.imageEntries.size, imageQueued: this.imageQueue.length, decodeQueued: this.decodeQueue.length,
      inspectingImages: this.inspectingImages, physicalDecodes: this.physicalDecodes, imageRetirements: this.imageRetirements,
      decoderBaseBytes: this.decoderBaseBytes, continuationBytes: this.continuationBytes,
      imageWorkBytes: this.imageWorkBytes, imageResidentBytes: this.imageResidentBytes}
  }
}
Object.assign(FramePipeline.prototype, surfaceMethods)
Object.assign(FramePipeline.prototype, coreMethods)
Object.assign(FramePipeline.prototype, cpuAssetMethods)
module.exports = {FramePipeline}
