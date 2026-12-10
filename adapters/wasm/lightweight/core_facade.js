'use strict'

const {abortError} = require('../../../sdk/js/transport/hal_response')
const {remapPositionSteps} = require('../../../sdk/js/terrain/quadrant_mesh')
const {MAXIMUM_HEIGHT_RECORD_BATCH} = require('../../../sdk/js/terrain/terrain_record')
const {shadedSurface} = require('./shaded_surface')
const {limit, capacity, exchangeRequest, geometryQuote, ownedGeometryPayload, sharedSelection, uvQuote} = require('./core_contract')
const {REQUEST_PAGE_ROWS, unpackRequestPages} = require('./request_pages')
const {DRAW_BYTES, DRAW_PAGE_ROWS, drawSlot, validDraw} = require('./draw_pages')

// Exclusive numeric-core executor shared by the Direct and Worker adapters.
// FramePipeline supplies input/geometry workspace before dispatch. This layer
// owns physical jobs and capture references, not another byte-budget ledger.
class TerrainCoreFacade {
  constructor({core, tasks, maximumLodStepMs = 0, maximumControlJobs = 32, maximumGeometryJobs = 8192, maximumDraws = 8192}) {
    if (!core || !tasks || typeof tasks.runBackground !== 'function') throw Error('Invalid numeric core platform')
    if (!Number.isFinite(maximumLodStepMs) || maximumLodStepMs < 0) throw Error('Invalid terrain step duration')
    this.maximumLodStepMs = maximumLodStepMs
    this.core = core; this.tasks = tasks; this.dimension = core.dimension
    this.maximumControlJobs = limit(maximumControlJobs, 256, 'control queue capacity')
    this.maximumGeometryJobs = limit(maximumGeometryJobs, 65536, 'geometry job capacity')
    this.maximumDraws = limit(maximumDraws, 131072, 'capture draw capacity')
    this.captureListeners = new Set()
    this.jobs = new Map(); this.controls = []; this.activeControl = null; this.geometryJobs = 0
    this.captures = new Map(); this.leases = new WeakMap(); this.serial = 0; this.latest = null
    this.requestRevision = 0; this.requestStarted = false; this.requestFinished = false
    this.destroyed = false; this.closed = false; this.failure = null; this.lastCoreStats = core.stats()
    this.nativeFailure = null
    this.metrics = {exchanges: 0, capturesCreated: 0, geometryPrepared: 0, peakJobs: 0, peakCaptures: 0}
    this.drained = new Promise((resolve, reject) => { this.resolveDrained = resolve; this.rejectDrained = reject })
  }
  nextSerial() {
    if (this.serial === Number.MAX_SAFE_INTEGER) throw Error('Core job identity exhausted')
    return ++this.serial
  }
  job(factory, {control = false, cleanup = null, abandon = null} = {}) {
    if (this.nativeFailure) throw this.nativeFailure
    if (this.destroyed) throw Error('Core facade is destroyed')
    if (this.core.failure) throw this.core.failure
    if (control ? this.controls.length + Number(!!this.activeControl) >= this.maximumControlJobs : this.geometryJobs >= this.maximumGeometryJobs)
      throw capacity('Numeric core job capacity is full')
    const entry = {id: this.nextSerial(), factory, cleanup, abandon, control, cancelled: false, task: null}
    const promise = new Promise((resolve, reject) => { entry.resolve = resolve; entry.reject = reject })
    this.jobs.set(entry.id, entry); this.metrics.peakJobs = Math.max(this.metrics.peakJobs, this.jobs.size)
    if (control) { this.controls.push(entry); this.startControl() }
    else { ++this.geometryJobs; this.start(entry) }
    const id = entry.id
    return {promise, cancel: () => {
      const owned = this.jobs.get(id)
      if (!owned || owned.cancelled) return
      owned.cancelled = true
      if (owned.task) owned.task.cancel()
      else {
        const index = this.controls.indexOf(owned)
        if (index >= 0) this.controls.splice(index, 1)
        this.finished(owned, abortError())
      }
    }}
  }
  startControl() {
    if (this.activeControl || !this.controls.length || this.destroyed) return
    this.activeControl = this.controls.shift(); this.start(this.activeControl)
  }
  start(entry) {
    try { entry.task = this.tasks.runBackground(entry.factory()) }
    catch (error) { this.finished(entry, error); return }
    entry.task.promise.then(value => this.finished(entry, null, value), error => this.finished(entry, error))
  }
  finished(entry, error, value) {
    if (!this.jobs.delete(entry.id)) return
    if (entry.cancelled && !error) error = abortError()
    try {
      if (error && value && entry.abandon) entry.abandon(value)
      if (entry.cleanup) entry.cleanup(error, value)
    } catch (failure) { this.failure = failure; error = error || failure }
    entry.factory = entry.cleanup = entry.abandon = entry.task = null
    if (this.core && this.core.failure) {
      this.nativeFailure = this.core.failure
      this.lastCoreStats = this.core.stats()
      error = this.nativeFailure
    }
    if (entry.control) { if (this.activeControl === entry) this.activeControl = null }
    else --this.geometryJobs
    if (error) entry.reject(error); else entry.resolve(value)
    if (this.nativeFailure && !this.destroyed) this.destroy().catch(() => {})
    else this.startControl()
    this.finishDestroy()
  }
  exchange(request, transferPages = false) {
    const frozen = exchangeRequest(request, this.dimension)
    // Numeric planning cooperatively checks its clock between topology edits.
    // The browser main thread shares each scheduler slice with input and draws.
    const requestedMs = frozen.budget.maximumMilliseconds
    if (this.maximumLodStepMs && (requestedMs === undefined || requestedMs === 0 ||
        Number.isFinite(requestedMs) && requestedMs > this.maximumLodStepMs))
      frozen.budget.maximumMilliseconds = this.maximumLodStepMs
    const produced = {capture: null}
    return this.job(() => this.exchangeSteps(frozen, produced, transferPages), {control: true, cleanup: error => {
      if (error && produced.capture) produced.capture.release()
      produced.capture = null
    }})
  }
  exchangeQuote(request) {
    if (this.nativeFailure) throw this.nativeFailure
    if (this.destroyed) throw Error('Core facade is destroyed')
    if (this.core && this.core.failure) throw this.core.failure
    exchangeRequest(request, this.dimension); return {workspaceBytes: 0}
  }
  recordWorkspaceBytes(maximumBytes) { limit(maximumBytes, Number.MAX_SAFE_INTEGER, 'record credit'); return 0 }
  advanceSelection(request) {
    const state = this.core.step(request.threshold, request.budget)
    this.latest = state
    this.requestRevision = state.revision; this.requestStarted = false; this.requestFinished = false
    return state
  }
  *exchangeSteps(request, produced, transferPages) {
    if (request.height) {
      const query = {...request.height}
      // Fetch the independent frontier concurrently, but submit each receipt
      // to the single native height session in its deterministic order.
      let state = this.core.heightWork(query, request.records.slice(0, 1))
      for (let i = 1; i < request.records.length; ++i) {
        yield
        state = this.core.heightWork(query, [request.records[i]])
      }
      // Retain one cooperative continuation until a funded frontier or
      // waiting/completion state. Avoid thousands of empty core round trips;
      // each native step still yields to the display/task scheduler.
      for (let count = 1; state && state.state < 3 &&
          state.requests.length < MAXIMUM_HEIGHT_RECORD_BATCH && count < 512; ++count) {
        yield
        query.action = 'step'
        state = this.core.heightWork(query, [])
      }
      // Independent height work also advances the Wasm arena watermark.
      // A Worker exchange must never erase the layout/credit statistics
      // used by concurrent terrain and imagery publications.
      this.lastCoreStats = this.core.stats()
      return {height: state, statuses: [], stats: {...this.lastCoreStats}}
    }
    const evicted = request.evictions.length ? this.core.evict(request.evictions) : []
    const statuses = request.records.length ? this.core.submitRecords(request.records) : []
    if (request.camera) this.core.setCamera(request.camera)
    if (request.advance !== false) {
      if (this.maximumLodStepMs && request.records.length) {
        let resumed = false
        try { yield; resumed = true }
        finally {
          // A submitted record already changed the core. Refresh its
          // checkpoint before handing control to a different exchange.
          if (!resumed && !this.destroyed && !this.core.failure) this.advanceSelection(request)
        }
      }
      // A priority scan without a snapshot cannot expose a request cursor.
      // Yield after each native budget slice so cancellation and frames can run.
      const slices = request.advanceToSnapshot && request.discover && !request.capture &&
        !request.records.length && !request.evictions.length ? 8 : 1
      for (let i = 0; i < slices; ++i) {
        const state = this.advanceSelection(request)
        if (!state.valid || !state.workPending || state.capacityPending) break
        // On a return to resident terrain, a coherent checkpoint may still
        // have local topology work. Drain at most this exchange's slice limit
        // before enumerating its dependencies. Always expose data pressure.
        if (state.snapshotReady && (!request.combineResidentCheckpoints || state.pendingHeights ||
            state.pendingInputs || !(state.topologyChanges || state.priorityUpdates))) break
        yield
      }
    }
    if (!this.latest) throw Error('The core has not produced a state')
    ++this.metrics.exchanges; yield
    const pages = []; let batch = null
    if (request.discover && this.latest.snapshotReady && !this.requestFinished) for (let i = 0; i < request.requestBatches; ++i) {
      const {requests: rows, ...metadata} = this.core.readRequests(this.requestRevision, !this.requestStarted,
        REQUEST_PAGE_ROWS, 256, true)
      batch = metadata
      this.requestStarted = true; this.requestFinished = batch.finished
      if (rows.length) pages.push(rows)
      yield
      if (batch.finished) break
    }
    let capture = null, captureLimited = false
    if (request.capture && this.latest.snapshotReady) {
      if (this.captures.size >= 3 || this.latest.patchCount * 2 > this.maximumDraws) captureLimited = true
      else capture = yield* this.captureSteps(this.latest.revision, produced, transferPages)
    }
    this.lastCoreStats = this.core.stats()
    const requests = transferPages ? pages : unpackRequestPages(pages)
    const result = {state: {...this.latest}, camera: this.core.cameraSnapshot(), statuses, evicted, requests,
      requestBatch: batch, requestsFinished: this.requestFinished, capture, captureLimited, stats: {...this.lastCoreStats}}
    if (produced.capturePages) result.capturePages = produced.capturePages
    return result
  }
  *captureSteps(revision, produced, transferPages) {
    let progress = this.core.beginCut(revision), transferred = false
    const handle = progress.handle
    try {
      while (!progress.complete) {
        progress = this.core.captureCut(handle, 32)
        if (progress.status !== 0) return null
        yield
      }
      const draws = [], slots = new Set(); let first = 0, batch
      do {
        batch = this.core.readDraws(handle, first, DRAW_PAGE_ROWS, transferPages); first += batch.written
        if (transferPages) {
          if (first > this.maximumDraws) throw capacity('Complete capture metadata exceeds its capacity')
          const page = batch.draws
          if (page.length) draws.push(page)
          const view = new DataView(page.buffer, page.byteOffset, page.byteLength)
          for (let at = 0; at < page.length; at += DRAW_BYTES)
            if (validDraw(view, at)) slots.add(drawSlot(view, at))
        } else for (const draw of batch.draws) if (draw.valid) {
          if (draws.length >= this.maximumDraws) throw capacity('Complete capture metadata exceeds its capacity')
          draws.push(draw)
          slots.add(draw.slot)
        }
        yield
      } while (!batch.finished)
      const state = {handle, id: this.nextSerial(), revision, draws: transferPages ? null : Object.freeze(draws),
        slots, references: 0, closed: false}
      this.captures.set(handle, state); ++this.metrics.capturesCreated
      this.metrics.peakCaptures = Math.max(this.metrics.peakCaptures, this.captures.size)
      if (transferPages) produced.capturePages = draws
      produced.capture = this.makeLease(state); transferred = true
      return produced.capture
    } finally {
      if (!transferred) { this.core.releaseCut(handle); this.captures.delete(handle) }
    }
  }
  onCaptureRelease(listener) {
    this.captureListeners.add(listener)
    return () => this.captureListeners.delete(listener)
  }
  makeLease(state) {
    if (this.destroyed || state.closed) throw Error('Captured terrain is unavailable')
    ++state.references
    const owned = {state, active: true}, facade = this
    const lease = Object.freeze({id: state.id, revision: state.revision, draws: state.draws,
      retain() { return facade.makeLease(facade.leaseState(lease)) },
      release() {
        if (!owned.active) return
        owned.active = false
        if (!state.closed && --state.references === 0) facade.closeCapture(state)
      }})
    this.leases.set(lease, owned); return lease
  }
  leaseState(lease) {
    if (this.nativeFailure) throw this.nativeFailure
    const owned = this.leases.get(lease)
    if (this.destroyed || !owned || !owned.active || owned.state.closed) throw Error('Released or foreign capture lease')
    return owned.state
  }
  closeCapture(state) {
    try { this.core.releaseCut(state.handle) }
    finally { state.closed = true; state.references = 0; this.captures.delete(state.handle) }
    if (!this.destroyed) for (const listener of this.captureListeners) listener()
  }
  geometryQuote(layout, shading = null) {
    return geometryQuote(this.dimension, layout, false, shading)
  }
  *sampleSteps(state, slot, field) {
    const vertices = (this.dimension + 1) * (this.dimension + 2) / 2
    const components = field === 'uv' ? 2 : 3, data = new Float32Array(vertices * components)
    for (let first = 0; first < vertices; first += 256) {
      const count = Math.min(256, vertices - first)
      const part = this.core.sampleSurface(state.handle, slot, first, count, field)[field]
      if (!part || part.length !== count * components) throw Error('Missing captured terrain ' + field)
      data.set(part, first * components); yield
    }
    return data
  }
  uvQuote() { return uvQuote(this.dimension) }
  sampleUV(lease, slot) { return this.sample(lease, slot, 'uv') }
  queryHeight(lease, longitude, latitude) {
    const state = this.leaseState(lease)
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude))
      throw Error('Invalid terrain coordinate')
    const held = lease.retain(), facade = this
    try {
      return this.job(function* () {
        let first = 0
        for (;;) {
          const sample = facade.core.groundSample(state.handle, first, longitude, latitude)
          if (sample.found) return {slot: sample.slot, heightMeters: sample.heightMeters}
          if (sample.finished) return null
          first = sample.next; yield
        }
      }, {cleanup: () => held.release()})
    } catch (error) { held.release(); throw error }
  }
  samplePositions(lease, slot) { return this.sample(lease, slot, 'positions') }
  sample(lease, slot, field) {
    const state = this.leaseState(lease)
    if (!state.slots.has(slot)) throw Error('Capture does not contain the requested surface')
    const held = lease.retain(), facade = this
    try { return this.job(function* () { return {data: yield* facade.sampleSteps(state, slot, field)} },
      {cleanup: () => held.release()}) }
    catch (error) { held.release(); throw error }
  }
  prepareGeometry(lease, slot, layout, shading = null) {
    const state = this.leaseState(lease); this.geometryQuote(layout, shading)
    if (!state.slots.has(slot)) throw Error('Capture does not contain the requested surface')
    const held = lease.retain(), facade = this
    try {
      return this.job(function* () {
        let payload
        if (shading) payload = yield* shadedSurface(facade.core, state.handle, slot, layout, shading)
        else {
          const positions = yield* facade.sampleSteps(state, slot, 'positions')
          payload = {data: yield* remapPositionSteps(layout, positions), metric: null}
        }
        ++facade.metrics.geometryPrepared; return ownedGeometryPayload(payload)
      }, {cleanup: () => held.release()})
    } catch (error) { held.release(); throw error }
  }
  sharedQuote(patterns) {
    const selected = sharedSelection(patterns, Number.MAX_SAFE_INTEGER)
    const uvBytes = (this.dimension + 1) * (this.dimension + 2) / 2 * 8
    const indexBytes = this.lastCoreStats.sharedBytes - 8 * uvBytes
    const bytes = selected.reduce((sum, pattern) => sum + (pattern === 0xffffffff ? indexBytes : uvBytes), 0)
    return {bytes, workspaceBytes: bytes}
  }
  sharedBuffers(patterns, maximumBytes) {
    const facade = this, selected = sharedSelection(patterns, maximumBytes)
    return this.job(function* () {
      const uvBytes = (facade.dimension + 1) * (facade.dimension + 2) / 2 * 8
      const indexBytes = facade.core.stats().sharedBytes - 8 * uvBytes
      if (selected.reduce((sum, pattern) => sum + (pattern === 0xffffffff ? indexBytes : uvBytes), 0) > maximumBytes)
        throw capacity('Shared numeric copies exceed their supplied credit')
      const buffers = []
      for (const pattern of selected) { buffers.push({pattern, data: facade.core.sharedBuffer(pattern)}); yield }
      return buffers
    }, {control: true})
  }
  destroy() {
    if (!this.destroyed) {
      this.destroyed = true
      for (const entry of [...this.jobs.values()]) {
        entry.cancelled = true
        if (entry.task) entry.task.cancel()
        else this.finished(entry, abortError())
      }
      this.controls.length = 0; this.finishDestroy()
    }
    return this.drained
  }
  finishDestroy() {
    if (!this.destroyed || this.closed || this.jobs.size) return
    try {
      for (const state of this.captures.values()) {
        try { this.closeCapture(state) } catch (error) { if (!this.core.failure) throw error }
      }
      try { this.lastCoreStats = this.core.stats() }
      finally {
        try { this.core.destroy() }
        finally {
          if (this.core.failure) {
            this.nativeFailure = this.core.failure
            this.lastCoreStats = this.core.stats()
          }
          if (this.core.destroyed) this.core = null
        }
      }
    } catch (error) { this.failure = this.failure || error }
    this.closed = true
    if (this.failure) this.rejectDrained(this.failure); else this.resolveDrained()
  }
  memoryBudget() {
    return {maximumBytes: this.lastCoreStats.wasmMaximumBytes,
      highWaterBytes: this.core && this.core.memory ? this.core.memory.buffer.byteLength : this.lastCoreStats.wasmMemoryBytes,
      released: this.core === null}
  }
  stats() {
    return {...this.metrics, jobs: this.jobs.size, geometryJobs: this.geometryJobs, captures: this.captures.size,
      queuedControls: this.controls.length, activeControl: !!this.activeControl, destroyed: this.destroyed, closed: this.closed,
      lastCoreStats: {...this.lastCoreStats}}
  }
}

module.exports = {TerrainCoreFacade}
