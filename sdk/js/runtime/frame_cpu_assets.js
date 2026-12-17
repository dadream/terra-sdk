'use strict'

const {RequestQueue} = require('./request_queue')
const {abortError} = require('../transport/hal_response')

function capacity(message) { return Object.assign(Error(message), {code: 'cpu_capacity', retryable: true}) }
function quote(value) {
  if (!value || !Number.isSafeInteger(value.bytes) || value.bytes < 0 ||
      !Number.isSafeInteger(value.workspaceBytes) || value.workspaceBytes < value.bytes)
    throw Error('Invalid CPU asset footprint')
  return Object.freeze({bytes: value.bytes, workspaceBytes: value.workspaceBytes})
}
function payload(value, maximum) {
  if (!value || !value.buffers || typeof value.buffers !== 'object') throw Error('Missing CPU asset buffers')
  const rows = Object.entries(value.buffers), buffers = {}, allocations = new Set()
  if (rows.length > 32) throw Error('CPU asset buffer count exceeds its bound')
  let bytes = 0
  for (const [key, view] of rows) {
    if (!/^[a-zA-Z0-9_]{1,64}$/.test(key) || key === '__proto__' || !ArrayBuffer.isView(view) ||
        Object.prototype.toString.call(view.buffer) !== '[object ArrayBuffer]') throw Error('Invalid CPU asset buffer')
    if (!allocations.has(view.buffer)) { allocations.add(view.buffer); bytes += view.buffer.byteLength }
    buffers[key] = view
  }
  if (bytes > maximum) throw Error('CPU asset allocation exceeds its supplied credit')
  const metadata = value.metadata === undefined ? null : value.metadata
  // Private SDK producers may return a branded plan. Preserve its identity,
  // but forbid hidden binary payloads or unbounded object graphs in metadata.
  if (metadata !== null) {
    if (typeof metadata !== 'object' || Array.isArray(metadata) || Object.keys(metadata).length > 32)
      throw Error('Invalid CPU asset metadata')
    for (const item of Object.values(metadata))
      if (item !== null && typeof item !== 'boolean' && !(typeof item === 'number' && Number.isFinite(item)) &&
          !(typeof item === 'string' && item.length <= 1024)) throw Error('CPU asset metadata must be flat and bounded')
    Object.freeze(metadata)
  }
  return {bytes, value: Object.freeze({buffers: Object.freeze(buffers), metadata})}
}

// Methods of the existing FramePipeline, not a second allocator or scheduler.
// Producers are private SDK code. Their arrays are immutable while leased.
const cpuAssetMethods = {
  initializeCpuAssets({maximumCpuAssets = 64} = {}) {
    if (!Number.isInteger(maximumCpuAssets) || maximumCpuAssets < 1 || maximumCpuAssets > 1024)
      throw Error('Invalid CPU asset capacity')
    this.maximumCpuAssets = maximumCpuAssets; this.cpuAssets = new Set(); this.cpuQueue = new RequestQueue()
    this.idleCpuAssets = new Set()
    this.cpuLeases = new WeakMap(); this.cpuResidentBytes = 0; this.cpuWorkBytes = 0; this.cpuPhysicalJobs = 0
    this.cpuLogicalDemand = 0; this.internalCpuDemand = 0
    this.metrics.peakCpuResidentBytes = 0; this.metrics.peakCpuWorkBytes = 0; this.metrics.cpuCancelFailures = 0
  },
  requestCpuAsset({source, key, footprint, prepare, dependencies = [], priority = 0, cacheWhileIdle = false}) {
    if (this.destroyed) throw Error('Pipeline is destroyed')
    const owner = this.sources.get(source), cost = quote(footprint)
    if (!owner || typeof key !== 'string' || !key || key.length > 1024 || typeof prepare !== 'function' ||
        !Number.isFinite(priority) || !Array.isArray(dependencies) || dependencies.length > 32)
      throw Error('Invalid CPU asset request')
    if (cost.workspaceBytes > Math.min(this.maximumInputBytes, this.maximumCpuBytes - this.coreArenaBytes) - this.decoderBaseBytes)
      throw capacity('CPU preparation cannot fit its workspace')
    const borrowed = dependencies.map(lease => {
      const row = this.cpuLeases.get(lease)
      if (!row || !row.consumer.active || row.entry.state !== 'ready') throw Error('Released or foreign CPU dependency')
      return row.entry
    })
    const pinned = new Set(borrowed)
    let dependencyBytes = 0
    for (const dependency of pinned) {
      dependencyBytes += dependency.bytes
      for (const lease of dependency.dependencies) pinned.add(this.cpuLeases.get(lease).entry)
    }
    if (cost.workspaceBytes + dependencyBytes + this.coreArenaBytes + this.decoderBaseBytes > this.maximumCpuBytes)
      throw capacity('CPU preparation and its pinned dependencies cannot fit together')
    const signature = JSON.stringify([cost.bytes, cost.workspaceBytes, borrowed.map(entry => entry.serial)])
    let entry = owner.assets.get(key)
    if (entry && entry.signature !== signature) throw Error('CPU content identity changed without a new key')
    this.requireDemand()
    if (!entry) {
      while (this.cpuAssets.size >= this.maximumCpuAssets && this.idleCpuAssets.size)
        this.dropCpuAsset(this.idleCpuAssets.values().next().value)
      if (this.cpuAssets.size >= this.maximumCpuAssets) throw capacity('CPU asset metadata capacity is full')
      entry = {owner, key, footprint: cost, prepare, signature, priority, cacheWhileIdle, serial: this.nextSerial(), queueIndex: -1,
        state: 'queued', consumers: new Set(), dependencies: borrowed.map(value => this.retainCpuAsset(value, true)),
        job: null, abortAttempted: false, value: null, bytes: 0}
      owner.assets.set(key, entry); this.cpuAssets.add(entry); this.cpuQueue.add(entry)
    }
    const consumer = {active: true, delivered: false, internal: false, priority}
    const promise = new Promise((resolve, reject) => { consumer.resolve = resolve; consumer.reject = reject })
    this.idleCpuAssets.delete(entry)
    entry.consumers.add(consumer); ++this.cpuLogicalDemand
    if (entry.state === 'ready') this.deliverCpuAsset(entry, consumer)
    this.prioritizeCpuAsset(entry); this.wake()
    return {promise, cancel: () => this.releaseCpuAsset(entry, consumer)}
  },
  cpuAssetLease(entry, consumer) {
    const pipeline = this
    const lease = Object.freeze({key: entry.key, byteLength: entry.bytes,
      get value() { if (!consumer.active) throw Error('Released CPU asset lease'); return entry.value },
      retain() {
        if (!consumer.active || !entry.owner.active || pipeline.destroyed) throw Error('Released CPU asset lease')
        pipeline.requireDemand(); return pipeline.retainCpuAsset(entry)
      },
      release() { pipeline.releaseCpuAsset(entry, consumer) }})
    this.cpuLeases.set(lease, {entry, consumer}); return lease
  },
  retainCpuAsset(entry, internal = false) {
    const consumer = {active: true, delivered: true, internal, priority: entry.priority}
    entry.consumers.add(consumer); ++this.cpuLogicalDemand
    if (internal) ++this.internalCpuDemand
    return this.cpuAssetLease(entry, consumer)
  },
  borrowCpuAssets(leases) {
    if (!Array.isArray(leases) || leases.length > this.maximumCpuAssets) throw Error('Invalid CPU dependency list')
    const entries = leases.map(lease => {
      const row = this.cpuLeases.get(lease)
      if (!row || !row.consumer.active || row.entry.state !== 'ready') throw Error('Released or foreign CPU dependency')
      return row.entry
    })
    return [...new Set(entries)].map(entry => this.retainCpuAsset(entry, true))
  },
  deliverCpuAsset(entry, consumer) {
    consumer.delivered = true; consumer.resolve(this.cpuAssetLease(entry, consumer))
  },
  prioritizeCpuAsset(entry) {
    entry.priority = -Infinity
    for (const consumer of entry.consumers) entry.priority = Math.max(entry.priority, consumer.priority)
    if (entry.state === 'queued') this.cpuQueue.update(entry)
  },
  releaseCpuAsset(entry, consumer) {
    if (!consumer.active) return
    consumer.active = false; entry.consumers.delete(consumer); --this.cpuLogicalDemand
    if (consumer.internal) --this.internalCpuDemand
    if (!consumer.delivered) consumer.reject(abortError())
    if (entry.consumers.size) this.prioritizeCpuAsset(entry)
    else if (entry.state === 'physical') {
      if (!entry.abortAttempted) {
        entry.abortAttempted = true
        try { entry.job.cancel() } catch (_) { ++this.metrics.cpuCancelFailures }
      }
    } else if (entry.state === 'ready' && entry.cacheWhileIdle && entry.owner.active && !this.destroyed) {
      // At most eight canonical UV layouts. Idle entries keep their existing
      // byte charges and can be reclaimed before byte or metadata admission.
      if (this.idleCpuAssets.size >= 8) this.dropCpuAsset(this.idleCpuAssets.values().next().value)
      this.idleCpuAssets.add(entry)
    } else this.dropCpuAsset(entry)
    this.wake(); this.finishDestroy()
  },
  dropCpuAsset(entry) {
    if (entry.state === 'physical' || entry.consumers.size) throw Error('Cannot release owned CPU asset')
    if (entry.state === 'released') return
    this.idleCpuAssets.delete(entry)
    this.cpuQueue.remove(entry); this.cpuAssets.delete(entry); entry.owner.assets.delete(entry.key)
    this.cpuResidentBytes -= entry.bytes; entry.bytes = 0; entry.value = null; entry.prepare = null; entry.state = 'released'
    const dependencies = entry.dependencies; entry.dependencies = []
    for (const dependency of dependencies) dependency.release()
  },
  cpuCandidate() {
    const entry = this.cpuQueue.peek()
    return entry ? {kind: 'cpu-prepare', entry, bytes: entry.footprint.workspaceBytes} : null
  },
  idleCpuEviction() {
    if (this.idleCpuAssets.size && this.inputCapacity() < this.maximumInputBytes)
      return {kind: 'cpu-evict', entry: this.idleCpuAssets.values().next().value}
    return null
  },
  prepareCpuAsset(entry) {
    this.cpuQueue.remove(entry); entry.state = 'physical'; entry.abortAttempted = false
    this.cpuWorkBytes += entry.footprint.workspaceBytes; ++this.cpuPhysicalJobs; this.observeBytes()
    this.metrics.peakCpuWorkBytes = Math.max(this.metrics.peakCpuWorkBytes, this.cpuWorkBytes)
    let contractError = null
    try {
      const work = entry.prepare(entry.dependencies)
      entry.job = work && typeof work.next === 'function' ? this.tasks.runBackground(work, 'cpu-asset') : work
      if (!entry.job || !entry.job.promise || typeof entry.job.promise.then !== 'function')
        throw Error('Invalid physical CPU preparation job')
      if (typeof entry.job.cancel !== 'function') {
        contractError = Error('Missing physical CPU cancellation method')
        entry.job = {promise: entry.job.promise, cancel() {}}
      }
    } catch (error) { this.preparedCpuAsset(entry, error); return }
    Promise.resolve(entry.job.promise).then(value => this.preparedCpuAsset(entry, contractError, value), error => this.preparedCpuAsset(entry, error))
  },
  preparedCpuAsset(entry, error, value) {
    entry.job = null; --this.cpuPhysicalJobs; this.cpuWorkBytes -= entry.footprint.workspaceBytes
    let output
    if (!error && entry.consumers.size && !this.destroyed) {
      try { output = payload(value, entry.footprint.bytes) } catch (failure) { error = failure }
    }
    if (error && error.name === 'AbortError' && entry.consumers.size && !this.destroyed) {
      entry.state = 'queued'; this.cpuQueue.add(entry)
    } else if (output) {
      entry.state = 'ready'; entry.value = output.value; entry.bytes = output.bytes; entry.prepare = null
      this.cpuResidentBytes += entry.bytes; this.observeBytes()
      this.metrics.peakCpuResidentBytes = Math.max(this.metrics.peakCpuResidentBytes, this.cpuResidentBytes)
      for (const consumer of entry.consumers) this.deliverCpuAsset(entry, consumer)
    } else {
      entry.state = 'failed'
      for (const consumer of entry.consumers) {
        consumer.active = false; --this.cpuLogicalDemand
        if (consumer.internal) --this.internalCpuDemand
        if (!consumer.delivered) consumer.reject(error || abortError())
      }
      entry.consumers.clear(); this.dropCpuAsset(entry)
    }
    this.wake(); this.finishDestroy()
  },
  releaseCpuSource(source) {
    for (const entry of source.assets.values()) {
      if (this.idleCpuAssets.has(entry)) this.dropCpuAsset(entry)
      for (const consumer of entry.consumers) if (!consumer.internal) this.releaseCpuAsset(entry, consumer)
    }
  },
  cpuAssetStats() {
    return {cpuAssets: this.cpuAssets.size, idleCpuAssets: this.idleCpuAssets.size, cpuQueued: this.cpuQueue.length, cpuPhysicalJobs: this.cpuPhysicalJobs,
      cpuLogicalDemand: this.cpuLogicalDemand, internalCpuDemand: this.internalCpuDemand,
      cpuResidentBytes: this.cpuResidentBytes, cpuWorkBytes: this.cpuWorkBytes}
  }
}

module.exports = {cpuAssetMethods}
