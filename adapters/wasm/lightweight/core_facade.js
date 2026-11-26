'use strict'

const {abortError} = require('../../../sdk/js/transport/hal_response')
const {remapPositionSteps} = require('../../../sdk/js/terrain/quadrant_mesh')
const {limit, capacity, exchangeRequest, geometryQuote, sharedSelection} = require('./core_contract')

// Exclusive numeric-core executor shared by the Direct and Worker adapters.
// FramePipeline supplies input/geometry workspace before dispatch. This layer
// owns physical jobs and capture references, not another byte-budget ledger.
class TerrainCoreFacade {
  constructor({core, tasks, maximumControlJobs = 32, maximumGeometryJobs = 8192, maximumDraws = 8192}) {
    if (!core || !tasks || typeof tasks.runBackground !== 'function') throw Error('Invalid numeric core platform')
    this.core = core; this.tasks = tasks; this.dimension = core.dimension
    this.maximumControlJobs = limit(maximumControlJobs, 256, 'control queue capacity')
    this.maximumGeometryJobs = limit(maximumGeometryJobs, 65536, 'geometry job capacity')
    this.maximumDraws = limit(maximumDraws, 131072, 'capture draw capacity')
    this.jobs = new Map(); this.controls = []; this.activeControl = null; this.geometryJobs = 0
    this.captures = new Map(); this.leases = new WeakMap(); this.serial = 0; this.latest = null
    this.requestRevision = 0; this.requestStarted = false; this.requestFinished = false
    this.destroyed = false; this.closed = false; this.failure = null; this.lastCoreStats = core.stats()
    this.metrics = {exchanges: 0, capturesCreated: 0, geometryPrepared: 0, peakJobs: 0, peakCaptures: 0}
    this.drained = new Promise((resolve, reject) => { this.resolveDrained = resolve; this.rejectDrained = reject })
  }
  nextSerial() {
    if (this.serial === Number.MAX_SAFE_INTEGER) throw Error('Core job identity exhausted')
    return ++this.serial
  }
  job(factory, {control = false, cleanup = null, abandon = null} = {}) {
    if (this.destroyed) throw Error('Core facade is destroyed')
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
    if (entry.control) { if (this.activeControl === entry) this.activeControl = null }
    else --this.geometryJobs
    if (error) entry.reject(error); else entry.resolve(value)
    this.startControl(); this.finishDestroy()
  }
  exchange(request) {
    const frozen = exchangeRequest(request, this.dimension)
    const produced = {capture: null}
    return this.job(() => this.exchangeSteps(frozen, produced), {control: true, cleanup: error => {
      if (error && produced.capture) produced.capture.release()
      produced.capture = null
    }})
  }
  exchangeQuote(request) { exchangeRequest(request, this.dimension); return {workspaceBytes: 0} }
  recordWorkspaceBytes(maximumBytes) { limit(maximumBytes, Number.MAX_SAFE_INTEGER, 'record credit'); return 0 }
  *exchangeSteps(request, produced) {
    const statuses = request.records.length ? this.core.submitRecords(request.records) : []
    if (request.camera) this.core.setCamera(request.camera)
    if (request.advance !== false) {
      this.latest = this.core.step(request.threshold, request.budget)
      this.requestRevision = this.latest.revision; this.requestStarted = false; this.requestFinished = false
    }
    if (!this.latest) throw Error('The core has not produced a state')
    ++this.metrics.exchanges; yield
    const requests = []; let batch = null
    if (this.latest.snapshotReady && !this.requestFinished) for (let i = 0; i < request.requestBatches; ++i) {
      batch = this.core.readRequests(this.requestRevision, !this.requestStarted, 128, 256)
      this.requestStarted = true; this.requestFinished = batch.finished
      requests.push(...batch.requests); yield
      if (batch.finished) break
    }
    let capture = null, captureLimited = false
    if (request.capture && this.latest.snapshotReady) {
      if (this.captures.size >= 3 || this.latest.patchCount * 2 > this.maximumDraws) captureLimited = true
      else capture = yield* this.captureSteps(this.latest.revision, produced)
    }
    this.lastCoreStats = this.core.stats()
    return {state: {...this.latest}, camera: this.core.cameraSnapshot(), statuses, requests,
      requestBatch: batch, requestsFinished: this.requestFinished, capture, captureLimited, stats: {...this.lastCoreStats}}
  }
  *captureSteps(revision, produced) {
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
        batch = this.core.readDraws(handle, first, 64); first += batch.written
        for (const draw of batch.draws) if (draw.valid) {
          if (draws.length >= this.maximumDraws) throw capacity('Complete capture metadata exceeds its capacity')
          draws.push(Object.freeze({...draw, id: Object.freeze(draw.id), origin: Object.freeze(draw.origin), anchor: Object.freeze(draw.anchor)}))
          slots.add(draw.slot)
        }
        yield
      } while (!batch.finished)
      const state = {handle, id: this.nextSerial(), revision, draws: Object.freeze(draws), slots, references: 0, closed: false}
      this.captures.set(handle, state); ++this.metrics.capturesCreated
      this.metrics.peakCaptures = Math.max(this.metrics.peakCaptures, this.captures.size)
      produced.capture = this.makeLease(state); transferred = true
      return produced.capture
    } finally {
      if (!transferred) { this.core.releaseCut(handle); this.captures.delete(handle) }
    }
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
    const owned = this.leases.get(lease)
    if (this.destroyed || !owned || !owned.active || owned.state.closed) throw Error('Released or foreign capture lease')
    return owned.state
  }
  closeCapture(state) {
    this.core.releaseCut(state.handle); state.closed = true; state.references = 0; this.captures.delete(state.handle)
  }
  geometryQuote(layout) {
    return geometryQuote(this.dimension, layout)
  }
  *samplePositionSteps(state, slot) {
    const vertices = (this.dimension + 1) * (this.dimension + 2) / 2
    const positions = new Float32Array(vertices * 3)
    for (let first = 0; first < vertices; first += 256) {
      const part = this.core.sampleSurface(state.handle, slot, first, Math.min(256, vertices - first))
      positions.set(part.positions, first * 3); yield
    }
    return positions
  }
  samplePositions(lease, slot) {
    const state = this.leaseState(lease)
    if (!state.slots.has(slot)) throw Error('Capture does not contain the requested surface')
    const held = lease.retain(), facade = this
    try { return this.job(function* () { return {data: yield* facade.samplePositionSteps(state, slot)} },
      {cleanup: () => held.release()}) }
    catch (error) { held.release(); throw error }
  }
  prepareGeometry(lease, slot, layout) {
    const state = this.leaseState(lease); this.geometryQuote(layout)
    if (!state.slots.has(slot)) throw Error('Capture does not contain the requested surface')
    const held = lease.retain(), facade = this
    try {
      return this.job(function* () {
        const positions = yield* facade.samplePositionSteps(state, slot)
        const data = yield* remapPositionSteps(layout, positions)
        ++facade.metrics.geometryPrepared; return {data}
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
      for (const state of this.captures.values()) this.closeCapture(state)
      this.lastCoreStats = this.core.stats(); this.core.destroy(); this.core = null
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
