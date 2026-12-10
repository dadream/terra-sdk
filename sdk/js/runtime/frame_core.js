'use strict'

const {RequestQueue} = require('./request_queue')
const {abortError} = require('../transport/hal_response')
const {maximumEncodedRecordBytes, isMissingTerrainRecord, MAXIMUM_HEIGHT_RECORD_BATCH} = require('../terrain/terrain_record')

function capacity(message) { return Object.assign(Error(message), {code: 'core_capacity', retryable: true}) }

function ready(pipeline, entry) {
  entry.state = 'ready'
  if (!entry.deferAdvance) pipeline.coreQueue.add(entry)
}

// Numeric input continuation belongs to the same FramePipeline budget as
// downloads, image decode and GPU preparation. The facade owns execution and
// immutable captures; it neither fetches inputs nor admits byte reservations.
const coreMethods = {
  initializeCore({core = null, maximumCoreJobs = 16} = {}) {
    if (!Number.isInteger(maximumCoreJobs) || maximumCoreJobs < 1 || maximumCoreJobs > 256) throw Error('Invalid core job capacity')
    if (core) for (const name of ['exchange', 'exchangeQuote', 'recordWorkspaceBytes', 'destroy', 'stats', 'memoryBudget'])
      if (typeof core[name] !== 'function') throw Error('Invalid CoreFacade ' + name)
    this.core = core; this.maximumCoreJobs = Math.min(maximumCoreJobs, core && core.maximumControlJobs || maximumCoreJobs)
    this.coreEntries = new Set(); this.coreQueue = new RequestQueue(); this.coreContinuationBytes = 0
    this.coreLogicalDemand = 0; this.corePhysicalJobs = 0; this.coreDrained = !core; this.coreStopFailure = null
    const memory = core ? core.memoryBudget() : {maximumBytes: 0}
    if (!memory || !Number.isSafeInteger(memory.maximumBytes) || memory.maximumBytes < 0 || memory.released ||
        memory.maximumBytes + this.decoderBaseBytes >= this.maximumCpuBytes)
      throw capacity('Numeric memory arena exceeds the supplied CPU budget')
    this.coreArenaBytes = memory.maximumBytes
  },
  exchangeCore(request, records = [], priority = 0, deferAdvance = false) {
    if (this.destroyed || !this.core) throw Error('Numeric pipeline is unavailable')
    if (!request || request.records && request.records.length || !Array.isArray(records) ||
        records.length > (request.height ? MAXIMUM_HEIGHT_RECORD_BATCH : 2) || !Number.isFinite(priority)) throw Error('Invalid funded numeric exchange')
    if (records.length > this.maximumConcurrentRequests)
      throw capacity('Split this record batch to fit request concurrency')
    if (this.coreEntries.size >= this.maximumCoreJobs) throw capacity('Numeric input job capacity is full')
    this.requireDemand(); this.core.exchangeQuote(request)
    if (request.advance === false && records.length) throw Error('New inputs require a numeric advance')
    const seen = new Set()
    const rows = records.map(row => {
      if (!row || !Array.isArray(row.id) || row.id.length !== 3) throw Error('Invalid terrain input identity')
      const maximum = maximumEncodedRecordBytes(this.core.dimension, row.kind)
      const prepared = this.prepareInput({...row, maxBytes: row.maxBytes === undefined ? maximum : row.maxBytes})
      if (prepared.options.maxBytes > maximum) throw Error('Terrain input exceeds the codec envelope')
      const identity = row.source.id + '/' + row.key
      if (seen.has(identity)) throw Error('Duplicate terrain input in one batch')
      seen.add(identity)
      return {source: row.source, prepared, record: {kind: row.kind, level: row.level, id: row.id.slice()}}
    })
    const continuation = rows.reduce((sum, row) => sum + this.core.recordWorkspaceBytes(row.prepared.options.maxBytes), 0)
    if (!Number.isSafeInteger(continuation) || continuation < 0 ||
        !this.canReserveInputWorkspace(continuation + rows.reduce((sum, row) => sum + row.prepared.workspaceBytes, 0)))
      throw capacity('Terrain inputs and their continuation exceed the input budget')
    const entry = {request: {...request, camera: request.camera && {...request.camera}, budget: {...request.budget}}, rows,
      continuation, charge: 0, priority, serial: this.nextSerial(), queueIndex: -1, state: 'queued',
      inputs: [], pending: 0, error: null, job: null, cancelled: false, deferAdvance}
    const promise = new Promise((resolve, reject) => { entry.resolve = resolve; entry.reject = reject })
    this.coreEntries.add(entry); this.coreQueue.add(entry); ++this.coreLogicalDemand; this.wake()
    return {promise, cancel: () => this.cancelCoreEntry(entry), advance: () => {
      if (!entry.deferAdvance) return
      entry.deferAdvance = false
      if (entry.state === 'ready') { this.coreQueue.add(entry); this.wake() }
    }}
  },
  coreCandidate() {
    const entry = this.coreQueue.peek()
    if (!entry) return null
    if (entry.state === 'ready') return {kind: 'core-start', entry, bytes: 0}
    let bytes = entry.continuation, requests = 0, missing = 0
    for (const row of entry.rows) {
      const input = row.prepared.owner.entries.get(row.prepared.key)
      if (!input || input.state === 'queued') { bytes += row.prepared.workspaceBytes; ++requests }
      if (!input) ++missing
    }
    if (this.physicalInFlight + requests > this.maximumConcurrentRequests) return null
    return {kind: 'core-admit', entry, bytes, needsEntry: this.entries.size + missing > this.maximumEntries}
  },
  advanceCore(action) {
    const entry = action.entry
    this.coreQueue.remove(entry)
    if (action.kind === 'core-start') { this.startCoreEntry(entry); return }
    entry.state = 'waitingInput'; entry.charge = entry.continuation; this.coreContinuationBytes += entry.charge; this.observeBytes()
    try {
      for (const row of entry.rows) {
        const input = this.requestInput(row.prepared, true), owned = {handle: input.handle, input: input.entry, lease: null, row}
        entry.inputs.push(owned); ++entry.pending
        input.handle.promise.then(lease => { owned.lease = lease; this.coreInputReady(entry) }, error => this.coreInputReady(entry, error))
        // The admission above reserved every response and its continuation.
        if (input.entry.state === 'queued') this.start(input.entry)
      }
      if (!entry.pending) ready(this, entry)
    } catch (error) {
      entry.error = error
      for (const owned of entry.inputs) owned.handle.cancel()
      if (!entry.pending) this.finishCoreEntry(entry, error)
    }
  },
  coreInputReady(entry, error) {
    --entry.pending
    if (error) {
      entry.error = entry.error || error
      for (const owned of entry.inputs) owned.handle.cancel()
    }
    if (!entry.pending) {
      if (entry.error || entry.cancelled || this.destroyed) this.finishCoreEntry(entry, entry.error || abortError())
      else ready(this, entry)
    }
    this.wake(); this.finishDestroy()
  },
  startCoreEntry(entry) {
    try {
      const records = entry.inputs.map(owned => {
        const lease = owned.lease
        if (lease.status === 200) return {...owned.row.record, data: lease.data}
        if (owned.row.record.kind === 2 && lease.status === 404 && isMissingTerrainRecord(lease.data))
          return {...owned.row.record, status: 1} // A local missing detail never terminates descendants.
        if (entry.request.height) return {...owned.row.record, status: 2}
        throw Object.assign(Error('Terrain record returned HTTP ' + lease.status), {code: 'terrain_http', status: lease.status})
      })
      const request = {...entry.request, records}, quote = this.core.exchangeQuote(request)
      if (!quote || !Number.isSafeInteger(quote.workspaceBytes) || quote.workspaceBytes < 0 || quote.workspaceBytes > entry.charge)
        throw Error('Numeric exchange exceeds its admitted continuation')
      this.coreContinuationBytes += quote.workspaceBytes - entry.charge; entry.charge = quote.workspaceBytes
      entry.job = this.core.exchange(request); entry.state = 'physical'; ++this.corePhysicalJobs
      entry.job.promise.then(value => this.finishCoreEntry(entry, null, value), error => this.finishCoreEntry(entry, error))
    } catch (error) { this.finishCoreEntry(entry, error) }
  },
  cancelCoreEntry(entry) {
    if (entry.cancelled || !this.coreEntries.has(entry)) return
    entry.cancelled = true
    if (entry.job) entry.job.cancel()
    else {
      for (const owned of entry.inputs) owned.handle.cancel()
      if (!entry.pending) this.finishCoreEntry(entry, abortError())
    }
  },
  finishCoreEntry(entry, error, value) {
    if (!this.coreEntries.delete(entry)) return
    if (entry.state === 'physical') --this.corePhysicalJobs
    if (entry.cancelled && !error) error = abortError()
    if (error && value && value.capture) value.capture.release()
    this.coreQueue.remove(entry)
    for (let i = 0; i < entry.inputs.length; ++i) {
      const owned = entry.inputs[i], lease = owned.lease
      if (lease) {
        // The display and independent height session address the same exact
        // terrain records. Do not let a display consumer or an obsolete
        // query invalidate another consumer's verified receipt. A local
        // patch_not_found is also an input (zero residual), not a transport
        // error. All receipts remain in the existing, evictable byte LRU.
        if (!error && (entry.request.height || value?.statuses?.[i] === 0) &&
            (lease.status === 200 || owned.row.record.kind === 2 &&
             lease.status === 404 && isMissingTerrainRecord(lease.data))) {
          owned.input.terrainReceipt = true
          owned.input.cacheable = true
        }
        lease.release({cache: !!owned.input.terrainReceipt})
      }
      owned.handle.cancel()
    }
    this.coreContinuationBytes -= entry.charge; --this.coreLogicalDemand
    entry.charge = 0; entry.inputs.length = 0; entry.rows.length = 0; entry.job = entry.request = null; entry.state = 'released'
    if (error) entry.reject(error); else entry.resolve(value)
    this.wake(); this.finishDestroy()
  },
  releaseCoreSource(source) {
    for (const entry of this.coreEntries) if (entry.rows.some(row => row.source === source)) this.cancelCoreEntry(entry)
  },
  async destroyCore() {
    for (const entry of this.coreEntries) this.cancelCoreEntry(entry)
    if (!this.core) return
    const failed = error => { this.coreStopFailure = this.coreStopFailure || error; this.failure = this.failure || error }
    let stopped = false
    try { await this.core.destroy(); stopped = true }
    catch (error) { failed(error) }
    try {
      if (this.core.memoryBudget().released) {
        this.coreArenaBytes = 0; this.coreDrained = stopped || !!this.core.stats().closed
      } else failed(Error('Numeric arena has no release receipt'))
    } catch (error) { failed(error) }
  },
  coreStats() {
    return {coreJobs: this.coreEntries.size, coreLogicalDemand: this.coreLogicalDemand, corePhysicalJobs: this.corePhysicalJobs,
      coreContinuationBytes: this.coreContinuationBytes, coreArenaBytes: this.coreArenaBytes, coreDrained: this.coreDrained,
      core: this.core && this.core.stats()}
  }
}

module.exports = {coreMethods}
