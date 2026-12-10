'use strict'

const {abortError} = require('../../../sdk/js/transport/hal_response')
const {metricBytes} = require('../../../sdk/js/terrain/imagery_error')
const {WORKER_PROTOCOL, MAXIMUM_BATCH, limit, capacity, exchangeRequest, geometryQuote, ownedGeometryPayload,
  sharedSelection, uvQuote, fromWireError, regularLayoutBudget, standardLayoutBytes, positionFields, shadedFields} = require('./core_contract')
const {unpackRequestPages} = require('./request_pages')
const {DRAW_BYTES, DRAW_PAGE_ROWS, drawSlot, readDrawRow} = require('./draw_pages')
const {PackedCaptureDraws} = require('./packed_capture_draws')

// Worker counterpart of TerrainCoreFacade. FramePipeline funds all copies
// before invoking a job. No promise settles merely because cancel was sent.
class TerrainCoreWorkerFacade {
  constructor({worker, tasks, maximumControlJobs = 32, maximumGeometryJobs = 8192, maximumDraws = 8192,
    stopTimeoutMs = 30000, onFailure = null, regularLayouts = false, packedCaptures = false}) {
    if (!worker || typeof worker.postMessage !== 'function' || typeof worker.terminate !== 'function' ||
        !tasks || typeof tasks.runBackground !== 'function') throw Error('Invalid numeric worker platform')
    this.worker = worker; this.tasks = tasks; this.onFailure = onFailure
    this.maximumControlJobs = limit(maximumControlJobs, 256, 'control queue capacity')
    this.maximumGeometryJobs = limit(maximumGeometryJobs, 65536, 'geometry job capacity')
    this.maximumDraws = limit(maximumDraws, 131072, 'capture draw capacity')
    this.stopTimeoutMs = limit(stopTimeoutMs, 300000, 'worker stop deadline')
    this.captureListeners = new Set()
    this.jobs = new Map(); this.queue = []; this.captures = new Map(); this.leases = new WeakMap()
    this.serial = 0; this.controlJobs = 0; this.geometryJobs = 0; this.pump = null
    this.regularLayouts = regularLayouts ? new WeakMap() : null
    this.registeredPatterns = 0
    this.packedCaptures = packedCaptures
    this.initialized = false; this.destroyed = false; this.closed = false; this.failure = null
    this.remoteStopped = false; this.stopReceipt = null; this.termination = null; this.terminationStarted = false; this.terminated = false
    this.terminationReturned = false; this.terminationObservable = false
    this.stopTimer = null; this.lastCoreStats = null; this.remoteStats = null
    this.metrics = {sentBatches: 0, receivedBatches: 0, peakBatch: 0, peakJobs: 0, geometryPrepared: 0,
      layoutCloneBytes: 0, layoutPacketCopyBytes: 0, layoutRegistrationBytes: 0, layoutReferences: 0,
      packedCaptureRows: 0, decodedCaptureRows: 0, packedCaptureBytes: 0, peakPackedCaptureBytes: 0}
    this.ready = new Promise((resolve, reject) => { this.resolveReady = resolve; this.rejectReady = reject })
    this.drained = new Promise((resolve, reject) => { this.resolveDrained = resolve; this.rejectDrained = reject })
    this.ready.catch(() => {}); this.drained.catch(() => {})
    const message = value => { try { this.receive(value) } catch (error) { this.fail(error) } }
    const error = value => this.fail(value instanceof Error ? value : value.error || Error(value.message || 'Numeric worker failed'))
    if (typeof worker.addEventListener === 'function') {
      const event = value => message(value.data)
      worker.addEventListener('message', event); worker.addEventListener('error', error); worker.addEventListener('messageerror', error)
      this.unsubscribe = () => {
        worker.removeEventListener('message', event); worker.removeEventListener('error', error); worker.removeEventListener('messageerror', error)
      }
    } else if (typeof worker.on === 'function' && typeof worker.removeListener === 'function') {
      const exit = code => this.exited(code)
      worker.on('message', message); worker.on('error', error); worker.on('messageerror', error); worker.on('exit', exit)
      this.unsubscribe = () => {
        worker.removeListener('message', message); worker.removeListener('error', error)
        worker.removeListener('messageerror', error); worker.removeListener('exit', exit)
      }
    } else throw Error('Worker has no supported event interface')
  }
  available() {
    if (this.failure) throw this.failure
    if (this.destroyed) throw Error('Core facade is destroyed')
    if (!this.initialized) throw Error('Numeric worker is not ready')
  }
  send(message, transfers = []) {
    try { this.worker.postMessage(message, transfers); return true }
    catch (error) { this.fail(error); return false }
  }
  job(method, packet, {held = null, layout = null, shading = null, pattern = undefined} = {}) {
    this.available()
    const control = method === 'exchange' || method === 'shared'
    if (control ? this.controlJobs >= this.maximumControlJobs : this.geometryJobs >= this.maximumGeometryJobs)
      throw capacity('Numeric worker job capacity is full')
    if (this.serial === Number.MAX_SAFE_INTEGER) throw Error('Numeric worker identity exhausted')
    const entry = {id: ++this.serial, method, packet, held, layout, shading, pattern, control, state: 'queued', task: null,
      cancelled: false, wireCapture: null}
    const promise = new Promise((resolve, reject) => { entry.resolve = resolve; entry.reject = reject })
    this.jobs.set(entry.id, entry); this.queue.push(entry)
    if (control) ++this.controlJobs; else ++this.geometryJobs
    this.metrics.peakJobs = Math.max(this.metrics.peakJobs, this.jobs.size)
    try { this.flush() } catch (error) { this.fail(error) }
    const id = entry.id
    return {promise, cancel: () => { const owned = this.jobs.get(id); if (owned) this.cancel(owned) }}
  }
  cancel(entry) {
    if (entry.cancelled) return
    entry.cancelled = true
    if (entry.state === 'queued') {
      this.queue.splice(this.queue.indexOf(entry), 1); this.finish(entry, abortError())
    } else if (entry.state === 'local') entry.task.cancel()
    else if (entry.state === 'remote' && !this.destroyed) this.send({type: 'cancel', id: entry.id})
  }
  flush() {
    if (this.pump || !this.queue.length || this.destroyed) return
    const facade = this, preparing = []
    this.pump = this.tasks.runBackground((function* () {
      try {
        while (facade.queue.length && !facade.destroyed) {
          while (preparing.length < MAXIMUM_BATCH && facade.queue.length && !facade.destroyed) {
            const entry = facade.queue.shift(); entry.state = 'preparing'
            const operation = {id: entry.id, method: entry.method, ...entry.packet}, transfers = []
            preparing.push({entry, operation, transfers})
            if (entry.method === 'exchange') operation.request = {...operation.request,
              records: operation.request.records.map(row => {
                if (!row.data) return row
                // Never detach the caller's borrowed input or a pooled Buffer.
                const data = new Uint8Array(row.data.byteLength); data.set(row.data); transfers.push(data.buffer)
                return {...row, data}
              })}
            yield
          }
          const operations = [], transfers = [], layouts = new Map()
          for (const row of preparing) {
            if (row.entry.cancelled || facade.destroyed) facade.finish(row.entry, abortError())
            else {
              const {entry,operation} = row
              if (entry.method === 'geometry') {
                facade.writeLayout(entry, operation, layouts, transfers)
                operation.shading = entry.shading
              }
              row.entry.state = 'remote'; row.entry.packet = null
              operations.push(row.operation); transfers.push(...row.transfers)
            }
          }
          preparing.length = 0
          if (operations.length) {
            ++facade.metrics.sentBatches; facade.metrics.peakBatch = Math.max(facade.metrics.peakBatch, operations.length)
            if (!facade.send({type: 'batch', operations}, transfers)) break
          }
          yield
        }
      } finally {
        for (const row of preparing) facade.finish(row.entry, abortError())
      }
    })())
    this.pump.promise.then(() => { this.pump = null; this.flush(); this.finishDestroy() }, error => {
      this.pump = null; this.fail(error); this.finishDestroy()
    })
  }
  writeLayout(entry, operation, layouts, transfers) {
    const {layout, shading, pattern} = entry
    if (this.regularLayouts && Number.isInteger(pattern) && pattern >= 0 && pattern <= 7) {
      if (this.regularLayouts.get(layout) === pattern) {
        operation.layoutPattern = pattern
        ++this.metrics.layoutReferences
        return
      }
      // The first shaded job already reserves all fields of this packet.
      const bytes = shading && !(this.registeredPatterns & (1 << pattern)) &&
        standardLayoutBytes(this.dimension, pattern, layout)
      if (bytes) {
        const registered = {}
        for (const field of shadedFields) {
          const source = layout[field], copy = new source.constructor(source)
          registered[field] = copy; transfers.push(copy.buffer)
        }
        operation.layoutPattern = pattern; operation.layout = registered
        this.regularLayouts.set(layout, pattern)
        this.registeredPatterns |= 1 << pattern
        this.metrics.layoutRegistrationBytes += bytes
        return
      }
    }
    let packet = layouts.get(layout)
    if (!packet) {
      packet = {}
      layouts.set(layout, packet)
    }
    for (const field of shading ? shadedFields : positionFields) {
      if (packet[field]) continue
      // Let postMessage clone an exact buffer directly. A subview must
      // never send its unrelated backing bytes.
      const view = layout[field]
      if (view.buffer instanceof ArrayBuffer && view.byteOffset === 0 && view.byteLength === view.buffer.byteLength) {
        packet[field] = view
        this.metrics.layoutCloneBytes += view.byteLength
      } else {
        packet[field] = new view.constructor(view)
        transfers.push(packet[field].buffer)
        this.metrics.layoutPacketCopyBytes += view.byteLength
      }
    }
    operation.layout = packet
  }
  exchangeQuote(request) {
    this.available()
    const frozen = exchangeRequest(request, this.dimension)
    return {workspaceBytes: frozen.records.reduce((sum, row) => sum + (row.data ? row.data.byteLength * 2 : 0), 0)}
  }
  recordWorkspaceBytes(maximumBytes) {
    limit(maximumBytes, Math.floor(Number.MAX_SAFE_INTEGER / 2), 'record credit'); return maximumBytes * 2
  }
  exchange(request) { this.available(); return this.job('exchange', {request: exchangeRequest(request, this.dimension)}) }
  geometryQuote(layout, shading = null) {
    this.available()
    const quote = geometryQuote(this.dimension,layout,true,shading)
    // Fund a complete packet copy even when sibling jobs share a layout.
    for (const field of shading ? shadedFields : positionFields) quote.workspaceBytes += layout[field].byteLength
    return quote
  }
  uvQuote() { this.available(); return uvQuote(this.dimension, true) }
  queryHeight(lease, longitude, latitude) {
    const state = this.leaseState(lease), held = lease.retain()
    try { return this.job('ground', {capture: state.id, longitude, latitude}, {held}) }
    catch (error) { held.release(); throw error }
  }
  sampleUV(lease, slot) {
    const state = this.leaseState(lease)
    if (!state.slots.has(slot)) throw Error('Capture does not contain the requested surface')
    const held = lease.retain()
    try { return this.job('uv', {capture: state.id, slot}, {held}) }
    catch (error) { held.release(); throw error }
  }
  prepareGeometry(lease, slot, layout, shading = null, pattern = undefined) {
    const state = this.leaseState(lease); this.geometryQuote(layout, shading)
    if (!state.slots.has(slot)) throw Error('Capture does not contain the requested surface')
    const held = lease.retain()
    try { return this.job('geometry', {capture: state.id, slot}, {held, layout, shading, pattern}) }
    catch (error) { held.release(); throw error }
  }
  sharedQuote(patterns) {
    this.available(); const selected = sharedSelection(patterns, Number.MAX_SAFE_INTEGER)
    const uvBytes = (this.dimension + 1) * (this.dimension + 2) / 2 * 8
    const indexBytes = this.lastCoreStats.sharedBytes - 8 * uvBytes
    const bytes = selected.reduce((sum, pattern) => sum + (pattern === 0xffffffff ? indexBytes : uvBytes), 0)
    return {bytes, workspaceBytes: bytes * 2}
  }
  sharedBuffers(patterns, maximumBytes) {
    const selected = sharedSelection(patterns, maximumBytes), quote = this.sharedQuote(selected)
    if (quote.workspaceBytes > maximumBytes) throw capacity('Shared numeric copies exceed their supplied credit')
    return this.job('shared', {patterns: selected, maximumBytes: quote.bytes})
  }
  receive(message) {
    if (!message || typeof message.type !== 'string') throw Error('Invalid numeric worker reply')
    if (message.type === 'captureReleased') {
      if (!this.destroyed) for (const listener of this.captureListeners) listener()
      return
    }
    if (message.type === 'ready') {
      if (this.initialized || message.protocol !== WORKER_PROTOCOL) throw Error('Unsupported numeric worker protocol')
      this.dimension = limit(message.dimension, 256, 'terrain dimension')
      this.maximumControlJobs = Math.min(this.maximumControlJobs, limit(message.maximumControlJobs, 256, 'remote control capacity'))
      this.maximumGeometryJobs = Math.min(this.maximumGeometryJobs, limit(message.maximumGeometryJobs, 65536, 'remote geometry capacity'))
      this.maximumDraws = Math.min(this.maximumDraws, limit(message.maximumDraws, 131072, 'remote draw capacity'))
      this.remoteStats = message.stats; this.lastCoreStats = message.stats.lastCoreStats; this.initialized = true
      if (!this.destroyed) this.resolveReady(this)
      return
    }
    if (message.type === 'failure') { this.fail(fromWireError(message.error), false); return }
    if (message.type === 'stopped') {
      this.remoteStats = message.stats; this.lastCoreStats = message.stats.lastCoreStats
      this.receipt('drain'); this.terminate(); return
    }
    if (this.remoteStopped) return
    if (message.type !== 'results' || !Array.isArray(message.results) || !message.results.length ||
        message.results.length > MAXIMUM_BATCH) throw Error('Invalid numeric worker result batch')
    ++this.metrics.receivedBatches
    for (const row of message.results) {
      const entry = this.jobs.get(row.id)
      if (!entry || entry.state !== 'remote') throw Error('Unowned numeric worker result')
      if (entry.method === 'exchange' && row.value && row.value.capture) entry.wireCapture = row.value.capture.id
      if (row.error || entry.cancelled) { this.finish(entry, row.error ? fromWireError(row.error) : abortError()); continue }
      if (entry.method === 'exchange' && row.value.requests) row.value.requests = unpackRequestPages(row.value.requests)
      if (entry.method === 'uv') {
        if (!row.value || !(row.value.data instanceof Float32Array) || row.value.data.length !== (this.dimension+1)*(this.dimension+2))
          throw Error('Invalid sampled UV transfer')
        this.finish(entry,null,row.value)
      } else if (entry.method === 'geometry') {
        const Type = entry.shading ? Uint8Array : Float32Array
        const bytes = entry.layout.uv.length / 2 * (entry.shading ? 16 : 12)
        const output = row.value
        if (!output || !(output.data instanceof Type) || output.data.byteLength!==bytes ||
            (entry.shading ? !(output.metric instanceof Float64Array) || output.metric.byteLength!==metricBytes : output.metric!==null))
          throw Error('Invalid prepared geometry transfer')
        ++this.metrics.geometryPrepared
        this.finish(entry,null,ownedGeometryPayload(output))
      } else if (entry.method === 'exchange' && row.value.capture) this.local(entry, this.captureResult(entry, row.value))
      else this.finish(entry, null, row.value)
    }
  }
  local(entry, iterator) {
    entry.state = 'local'; entry.task = this.tasks.runBackground(iterator)
    entry.task.promise.then(value => this.finish(entry, null, value), error => this.finish(entry, error))
  }
  *captureResult(entry, value) {
    const captured = value.capture
    if (!captured || !Number.isSafeInteger(captured.id) || captured.id <= 0 || this.captures.has(captured.id) ||
        !Array.isArray(captured.pages) || captured.pages.length > Math.ceil(this.maximumDraws / DRAW_PAGE_ROWS) ||
        this.captures.size >= 3)
      throw Error('Invalid worker capture metadata')
    // Validate every slot cooperatively before admitting a lease. The
    // desktop renderer can read visibility and counts without decoding rows
    // it will never ask to prepare.
    const draws = [], slots = new Set()
    const drawTable = this.packedCaptures ? new PackedCaptureDraws(captured.pages.length, this.maximumDraws, this.metrics) : null
    let previous, count = 0
    for (let i = 0; i < captured.pages.length; ++i) {
      const page = captured.pages[i]
      if (!(page instanceof Uint8Array) || !(page.buffer instanceof ArrayBuffer) || page.buffer.resizable ||
          page.byteOffset || page.byteLength !== page.buffer.byteLength || !page.length || page.length % DRAW_BYTES ||
          page.length > DRAW_BYTES * DRAW_PAGE_ROWS || count + page.length / DRAW_BYTES > this.maximumDraws)
        throw Error('Invalid worker draw page')
      const view = new DataView(page.buffer)
      if (drawTable) drawTable.addPage(i, view)
      for (let at = 0; at < page.length; at += DRAW_BYTES) {
        const slot = drawSlot(view, at)
        if (slot !== count++) throw Error('Invalid worker capture slot sequence')
        const flags = view.getUint32(at + 24, true)
        if (flags & 1) {
          slots.add(slot)
          if (drawTable) drawTable.addRow(i, at, Boolean(flags & 2))
          else {
            const draw = readDrawRow(view, at, previous)
            draws.push(draw)
            previous = draw
          }
        }
        if (count % 32 === 0) yield
      }
      captured.pages[i] = null
    }
    if (entry.cancelled || this.destroyed || this.remoteStopped) throw abortError()
    const state = {id: captured.id, revision: captured.revision, draws: Object.freeze(draws), drawTable,
      slots, references: 0, closed: false}
    if (drawTable) drawTable.retain()
    this.captures.set(state.id, state); entry.wireCapture = null
    return {...value, capture: this.makeLease(state)}
  }
  onCaptureRelease(listener) {
    this.captureListeners.add(listener)
    return () => this.captureListeners.delete(listener)
  }
  makeLease(state) {
    if (this.destroyed || state.closed) throw Error('Captured terrain is unavailable')
    ++state.references
    const owned = {state, active: true}, facade = this
    const lease = Object.freeze({id: state.id, revision: state.revision, drawTable: state.drawTable,
      get draws() { return state.drawTable ? state.drawTable.materialize() : state.draws },
      retain() { return facade.makeLease(facade.leaseState(lease)) },
      release() {
        if (!owned.active) return
        owned.active = false
        if (!state.closed && --state.references === 0) {
          state.closed = true; facade.captures.delete(state.id)
          if (state.drawTable) state.drawTable.release()
          if (!facade.remoteStopped) facade.send({type: 'release', capture: state.id})
        }
      }})
    this.leases.set(lease, owned); return lease
  }
  leaseState(lease) {
    const owned = this.leases.get(lease)
    if (this.destroyed || !owned || !owned.active || owned.state.closed) throw Error('Released or foreign capture lease')
    return owned.state
  }
  finish(entry, error, value) {
    if (!this.jobs.delete(entry.id)) return
    if (entry.cancelled && !error) error = abortError()
    if (error && value && value.capture) value.capture.release()
    if (entry.wireCapture && !this.remoteStopped) this.send({type: 'release', capture: entry.wireCapture})
    if (entry.held) entry.held.release()
    if (entry.method === 'exchange' && value) this.lastCoreStats = value.stats
    entry.packet = entry.task = entry.layout = entry.held = entry.wireCapture = null
    if (entry.control) --this.controlJobs; else --this.geometryJobs
    if (error) entry.reject(error); else entry.resolve(value)
    this.finishDestroy()
  }
  fail(error, force = true) {
    if (!this.failure) {
      this.failure = error
      if (this.onFailure) { try { this.onFailure(error) } catch (_) { /* Reporting cannot settle physical jobs. */ } }
    }
    this.destroy()
    if (force) this.terminate()
  }
  destroy() {
    if (!this.destroyed) {
      this.destroyed = true; this.rejectReady(abortError())
      for (const entry of [...this.jobs.values()]) this.cancel(entry)
      this.stopTimer = this.tasks.platform.setTimer(() => {
        this.stopTimer = null
        this.fail(Error('Numeric worker stop receipt timed out'))
      }, this.stopTimeoutMs)
      this.send({type: 'stop'})
    }
    this.finishDestroy(); return this.drained
  }
  receipt(kind) {
    if (this.remoteStopped) return
    if (!this.destroyed) {
      this.failure = this.failure || Error('Numeric worker stopped unexpectedly')
      this.destroy()
    }
    this.remoteStopped = true; this.stopReceipt = kind
    if (this.terminationReturned && !this.terminationObservable) this.terminated = true
    if (this.stopTimer !== null) { this.tasks.platform.clearTimer(this.stopTimer); this.stopTimer = null }
    for (const state of this.captures.values()) {
      state.closed = true; state.references = 0
      if (state.drawTable) state.drawTable.release()
    }
    this.captures.clear()
    for (const entry of [...this.jobs.values()]) if (entry.state === 'remote') this.finish(entry, this.failure || abortError())
    this.finishDestroy()
  }
  exited(code) {
    if (!this.destroyed) this.failure = Error('Numeric worker exited before shutdown: ' + code)
    this.terminated = true; this.terminationObservable = true; this.receipt('exit'); this.finishDestroy()
  }
  terminate() {
    if (this.terminationStarted || this.terminated) return
    this.terminationStarted = true
    try {
      const result = this.worker.terminate()
      this.terminationReturned = true
      if (result && typeof result.then === 'function') {
        this.termination = result; this.terminationObservable = true
        result.then(() => { this.receipt('termination'); this.terminated = true; this.finishDestroy() }, error => this.unproven(error))
      } else if (this.remoteStopped) { this.terminated = true; this.finishDestroy() }
      else this.unproven(Error('Worker termination has no observable completion receipt'))
    } catch (error) { this.unproven(error) }
  }
  unproven(error) {
    if (this.stopTimer !== null) { this.tasks.platform.clearTimer(this.stopTimer); this.stopTimer = null }
    this.failure = this.failure || error
    // Browser terminate() returns void. Without a preceding drained ACK it
    // cannot prove completion of borrowed work; retain those jobs/credits.
    this.rejectDrained(Object.assign(Error(error.message), {code: 'worker_stop_unproven'}))
  }
  finishDestroy() {
    if (!this.destroyed || this.closed || !this.remoteStopped || !this.terminated || this.jobs.size || this.pump) return
    this.closed = true
    if (this.unsubscribe) { this.unsubscribe(); this.unsubscribe = null }
    if (this.failure && this.failure.code !== 'core_fatal') this.rejectDrained(this.failure)
    else this.resolveDrained()
  }
  memoryBudget() {
    if (!this.initialized) throw Error('Numeric worker is not ready')
    const layoutReserve = this.regularLayouts && this.dimension === 64 ? regularLayoutBudget : 0
    // The numeric core permits at most three captures. Reserve each packed
    // copy and its dense address table even while a result is in transit.
    const captureReserve = this.packedCaptures ? 3 * this.maximumDraws * (DRAW_BYTES + Uint32Array.BYTES_PER_ELEMENT) : 0
    return {maximumBytes: this.lastCoreStats.wasmMaximumBytes + layoutReserve + captureReserve,
      highWaterBytes: this.lastCoreStats.wasmMemoryBytes + this.metrics.layoutRegistrationBytes + this.metrics.peakPackedCaptureBytes,
      released: this.remoteStopped}
  }
  stats() {
    return {...this.metrics, jobs: this.jobs.size, geometryJobs: this.geometryJobs, captures: this.captures.size,
      controlJobs: this.controlJobs, destroyed: this.destroyed, closed: this.closed,
      remoteStopped: this.remoteStopped, stopReceipt: this.stopReceipt, terminated: this.terminated,
      terminationObservable: this.terminationObservable,
      quarantinedJobs: this.failure && !this.remoteStopped ? this.jobs.size : 0,
      lastCoreStats: this.lastCoreStats && {...this.lastCoreStats}, remoteStats: this.remoteStats}
  }
}

module.exports = {TerrainCoreWorkerFacade}
