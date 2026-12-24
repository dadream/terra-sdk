'use strict'

const {metricBytes} = require('../../../sdk/js/terrain/imagery_error')

const {maximumEncodedRecordBytes, MAXIMUM_HEIGHT_RECORD_BATCH} = require('../../../sdk/js/terrain/terrain_record')
const {MAXIMUM_REQUEST_PAGES} = require('./request_pages')

const WORKER_PROTOCOL = 9, MAXIMUM_BATCH = 4, MAXIMUM_RECORD_BATCH = 32, TERRA_BATCH_ABI_VERSION = 55
const regularLayoutBudget = 1024 * 1024
const positionFields = ['sources', 'weights', 'uv']
const shadedFields = [...positionFields, 'indices', 'cells']

function standardLayoutBytes(dimension, pattern, layout) {
  if (dimension !== 64 || !Number.isInteger(pattern) || pattern < 0 || pattern > 7 ||
      !layout || Object.keys(layout).length !== shadedFields.length) return 0
  const candidates = pattern < 4
    ? [[13266, 53064, 17688, 24576, 4422], [12870, 51480, 17160, 24576, 4290]]
    : [[13836, 55344, 18448, 24960, 4612]]
  const types = [Uint16Array, Float64Array, Float32Array, Uint16Array, Uint8Array]
  for (const shapes of candidates) {
    let bytes = 0
    for (let i = 0; i < shadedFields.length; ++i) {
      const view = layout[shadedFields[i]]
      if (!(view instanceof types[i]) || !(view.buffer instanceof ArrayBuffer) ||
          view.byteOffset !== 0 || view.byteLength !== shapes[i] || view.buffer.byteLength !== shapes[i] ||
          view.buffer.resizable) { bytes = 0; break }
      bytes += view.byteLength
    }
    if (bytes) return bytes
  }
  return 0
}

function limit(value, maximum, name) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw Error('Invalid ' + name)
  return value
}
function capacity(message) { return Object.assign(Error(message), {code: 'core_capacity', retryable: true}) }
function exchangeRequest(request, dimension) {
  if (!request || !Number.isFinite(request.threshold) || request.threshold <= 0 ||
      request.records && (!Array.isArray(request.records) || request.records.length > (request.height ? MAXIMUM_HEIGHT_RECORD_BATCH : MAXIMUM_RECORD_BATCH))) throw Error('Invalid numeric exchange')
  const records = (request.records || []).map(row => {
    if (!row || !Array.isArray(row.id) || row.id.length !== 3 ||
        row.id.some(value => !Number.isInteger(value) || value < -2147483648 || value > 2147483647))
      throw Error('Invalid terrain record identity')
    if (row.data && (!ArrayBuffer.isView(row.data) ||
        row.data.byteLength > maximumEncodedRecordBytes(dimension, row.kind))) throw Error('Record exceeds bounded exchange input')
    return {kind: row.kind, level: row.level, id: row.id.slice(), status: row.status,
      descendantTermination: !!(row.descendantTermination || row.flags & 1),
      data: row.data && new Uint8Array(row.data.buffer, row.data.byteOffset, row.data.byteLength)}
  })
  const requestBatches = limit(request.requestBatches === undefined ? 1 : request.requestBatches, MAXIMUM_REQUEST_PAGES, 'request batch count')
  const evictions = request.evictions || []
  if (!Array.isArray(evictions) || evictions.length > 128 || evictions.some(row => !row ||
      !Number.isInteger(row.level) || row.level < 0 || row.level > 40 ||
      !Array.isArray(row.id) || row.id.length !== 3 || !row.id.every(Number.isInteger) ||
      (row.node ? row.level === 0 : row.kind !== 2))) throw Error('Invalid numeric eviction batch')
  if (request.advance === false && (request.camera || records.length || evictions.length)) throw Error('New camera/input requires a numeric advance')
  const height = request.height
  if (height && (!['begin', 'step', 'end'].includes(height.action) || !Number.isInteger(height.id) ||
      height.id <= 0 || height.id > 0xffffffff || height.action !== 'step' && records.length ||
      height.action === 'begin' && (![height.u, height.v, height.sampleSpacingMeters].every(Number.isFinite) ||
        height.sampleSpacingMeters <= 0 || !Number.isInteger(height.maximumLevel) || height.maximumLevel < 0 ||
        height.maximumLevel > 39 || !Number.isSafeInteger(height.maximumBytes) || height.maximumBytes <= 0 ||
        height.maximumBytes > 32 * 1048576))) throw Error('Invalid independent height request')
  const budget = {...request.budget}
  if (budget.horizonBaseRing !== undefined && typeof budget.horizonBaseRing !== 'boolean') throw Error('Invalid horizonBaseRing flag')
  if (budget.maxHorizonFragments !== undefined && budget.maxHorizonFragments !== 0) limit(budget.maxHorizonFragments, 1023, 'horizon base ring fragment limit')
  return {threshold: request.threshold, records, height: height && {...height}, camera: request.camera && {...request.camera},
    evictions: evictions.map(row => ({level: row.level, id: row.id.slice(), node: !!row.node, kind: row.node ? 0 : row.kind})),
    budget, requestBatches, advanceToSnapshot: request.advanceToSnapshot === true,
    combineResidentCheckpoints: request.combineResidentCheckpoints === true,
    discover: request.discover !== false, advance: request.advance !== false, capture: !!request.capture}
}
function geometryQuote(dimension, layout, worker = false, shading = null) {
  const vertices = layout && layout.uv && layout.uv.length / 2
  limit(vertices, 65536, 'quadrant vertex count')
  if (!layout.sources || !layout.weights || layout.sources.length !== vertices * 3 || layout.weights.length !== vertices * 3)
    throw Error('Invalid quadrant source mapping')
  const bytes = vertices * (shading ? 16 : 12), sourceVertices = (dimension + 1) * (dimension + 2) / 2
  // Output + driver envelope, sampled source, and one bounded ABI sample.
  // Worker additionally reserves a full source while ownership is in transit.
  return {bytes, workspaceBytes: bytes * 2 + sourceVertices * ((worker ? 24 : 12) + (shading ? 3 : 0)) + (shading ? metricBytes : 0) + 256 * 20, sourceVertices}
}
function releaseGeometryData() {
  const buffer = this.data.buffer
  if (buffer.byteLength) buffer.transfer(0)
}
function ownedGeometryPayload(payload, release = releaseGeometryData) {
  const {data} = payload, buffer = data.buffer
  // The uploader invokes release after the physical receipt. Return the
  // owned backing store promptly instead of retaining it until a GC.
  if (typeof buffer.transfer === 'function' && data.byteOffset === 0 && data.byteLength === buffer.byteLength)
    Object.defineProperty(payload, 'release', {value:release})
  return payload
}
function sharedSelection(patterns, maximumBytes) {
  if (!Array.isArray(patterns) || !patterns.length || patterns.length > 9 || new Set(patterns).size !== patterns.length ||
      patterns.some(value => value !== 0xffffffff && (!Number.isInteger(value) || value < 0 || value > 7))) throw Error('Invalid shared buffer selection')
  limit(maximumBytes, Number.MAX_SAFE_INTEGER, 'shared buffer credit')
  return patterns.slice()
}

// Both facades own the same logical jobs and capture references. The final
// release is local to the facade that owns the native handle or worker ID.
class CoreFacadeBase {
  constructor({tasks, maximumControlJobs = 32, maximumGeometryJobs = 8192, maximumDraws = 8192}) {
    Object.assign(this, {tasks,
      maximumControlJobs: limit(maximumControlJobs, 256, 'control queue capacity'),
      maximumGeometryJobs: limit(maximumGeometryJobs, 65536, 'geometry job capacity'),
      maximumDraws: limit(maximumDraws, 131072, 'capture draw capacity'),
      jobs: new Map(), geometryJobs: 0, serial: 0, captures: new Map(), leases: new WeakMap(),
      captureListeners: new Set(), destroyed: false, closed: false, failure: null})
    this.drained = new Promise((a, b) => { this.resolveDrained = a; this.rejectDrained = b })
  }
  trackJob(entry, lease) {
    // A job only needs a pin, not a second public lease and its closures.
    // Admit it after capacity checks and retain it through physical completion.
    if (lease) {
      entry.held = this.leaseState(lease)
      ++entry.held.references
    }
    this.jobs.set(entry.id, entry)
    if (!entry.control) ++this.geometryJobs
    this.metrics.peakJobs = Math.max(this.metrics.peakJobs, this.jobs.size)
    return new Promise((a, b) => { entry.resolve = a; entry.reject = b })
  }
  onCaptureRelease(fn) { this.captureListeners.add(fn); return () => this.captureListeners.delete(fn) }
  makeLease(st) {
    if (this.destroyed || st.closed) throw Error('Captured terrain is unavailable')
    ++st.references
    const {id, revision, drawTable} = st
    const lease = drawTable === undefined ? {id, revision, draws: st.draws} :
      {id, revision, drawTable, get draws() { return drawTable ? drawTable.materialize() : st.draws }}
    lease.retain = () => this.makeLease(this.leaseState(lease))
    lease.release = () => { if (this.leases.delete(lease)) this.releaseCapture(st) }
    this.leases.set(lease, st)
    return Object.freeze(lease)
  }
  releaseCapture(st) {
    if (!st.closed && --st.references === 0) this.closeCapture(st)
  }
  leaseState(lease) {
    if (this.nativeFailure) throw this.nativeFailure
    const st = this.leases.get(lease)
    if (this.destroyed || !st || st.closed) throw Error('Released or foreign capture lease')
    return st
  }
  surfaceState(lease, slot) {
    const st = this.leaseState(lease)
    if (!st.slots.has(slot)) throw Error('Capture does not contain the requested surface')
    return st
  }
  sharedBytes(selection, stats = this.lastCoreStats) {
    const uv = (this.dimension + 1) * (this.dimension + 2) / 2 * 8, index = stats.sharedBytes - 8 * uv
    return selection.reduce((s, p) => s + (p === 0xffffffff ? index : uv), 0)
  }
}

function uvQuote(dimension, worker = false) {
  const bytes = (dimension + 1) * (dimension + 2) / 2 * 8
  return {bytes, workspaceBytes: bytes * (worker ? 2 : 1) + 256 * 8}
}
function wireError(error) {
  return {name: error.name || 'Error', message: String(error.message || error).slice(0, 2048),
    code: error.code, retryable: !!error.retryable, operation: error.operation, wasmMemoryBytes: error.wasmMemoryBytes}
}
function fromWireError(value) {
  return Object.assign(Error(value.message), {name: value.name || 'Error', code: value.code, retryable: !!value.retryable,
    operation: value.operation, wasmMemoryBytes: value.wasmMemoryBytes})
}

module.exports = {CoreFacadeBase, WORKER_PROTOCOL, MAXIMUM_BATCH, MAXIMUM_RECORD_BATCH, TERRA_BATCH_ABI_VERSION, limit, capacity, exchangeRequest, geometryQuote, ownedGeometryPayload,
  sharedSelection, uvQuote, wireError, fromWireError, regularLayoutBudget, standardLayoutBytes, positionFields, shadedFields}
