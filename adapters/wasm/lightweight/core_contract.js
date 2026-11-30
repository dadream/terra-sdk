'use strict'

const {metricBytes} = require('../../../sdk/js/terrain/imagery_error')

const {maximumEncodedRecordBytes} = require('../../../sdk/js/terrain/terrain_record')

const WORKER_PROTOCOL = 3, MAXIMUM_BATCH = 4

function limit(value, maximum, name) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw Error('Invalid ' + name)
  return value
}
function capacity(message) { return Object.assign(Error(message), {code: 'core_capacity', retryable: true}) }
function exchangeRequest(request, dimension) {
  if (!request || !Number.isFinite(request.threshold) || request.threshold <= 0 ||
      request.records && (!Array.isArray(request.records) || request.records.length > 2)) throw Error('Invalid numeric exchange')
  const records = (request.records || []).map(row => {
    if (!row || !Array.isArray(row.id) || row.id.length !== 3 ||
        row.id.some(value => !Number.isInteger(value) || value < -2147483648 || value > 2147483647))
      throw Error('Invalid terrain record identity')
    if (row.data && (!ArrayBuffer.isView(row.data) ||
        row.data.byteLength > maximumEncodedRecordBytes(dimension, row.kind))) throw Error('Record exceeds bounded exchange input')
    return {kind: row.kind, level: row.level, id: row.id.slice(), status: row.status,
      descendantTermination: !!row.descendantTermination,
      data: row.data && new Uint8Array(row.data.buffer, row.data.byteOffset, row.data.byteLength)}
  })
  const requestBatches = limit(request.requestBatches === undefined ? 1 : request.requestBatches, 8, 'request batch count')
  const evictions = request.evictions || []
  if (!Array.isArray(evictions) || evictions.length > 128 || evictions.some(row => !row ||
      !Number.isInteger(row.level) || row.level < 0 || row.level > 40 ||
      !Array.isArray(row.id) || row.id.length !== 3 || !row.id.every(Number.isInteger) ||
      (row.node ? row.level === 0 : row.kind !== 2))) throw Error('Invalid numeric eviction batch')
  if (request.advance === false && (request.camera || records.length || evictions.length)) throw Error('New camera/input requires a numeric advance')
  const height = request.height
  if (height && (!['begin', 'step', 'end'].includes(height.action) || !Number.isInteger(height.id) ||
      height.id <= 0 || height.id > 0xffffffff || records.length > 1 || height.action !== 'step' && records.length ||
      height.action === 'begin' && (![height.u, height.v, height.sampleSpacingMeters].every(Number.isFinite) ||
        height.sampleSpacingMeters <= 0 || !Number.isInteger(height.maximumLevel) || height.maximumLevel < 0 ||
        height.maximumLevel > 39 || !Number.isSafeInteger(height.maximumBytes) || height.maximumBytes <= 0 ||
        height.maximumBytes > 32 * 1048576))) throw Error('Invalid independent height request')
  return {threshold: request.threshold, records, height: height && {...height}, camera: request.camera && {...request.camera},
    evictions: evictions.map(row => ({level: row.level, id: row.id.slice(), node: !!row.node, kind: row.node ? 0 : row.kind})),
    budget: {...request.budget}, requestBatches, discover: request.discover !== false, advance: request.advance !== false, capture: !!request.capture}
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
function sharedSelection(patterns, maximumBytes) {
  if (!Array.isArray(patterns) || !patterns.length || patterns.length > 9 || new Set(patterns).size !== patterns.length ||
      patterns.some(value => value !== 0xffffffff && (!Number.isInteger(value) || value < 0 || value > 7))) throw Error('Invalid shared buffer selection')
  limit(maximumBytes, Number.MAX_SAFE_INTEGER, 'shared buffer credit')
  return patterns.slice()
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

module.exports = {WORKER_PROTOCOL, MAXIMUM_BATCH, limit, capacity, exchangeRequest, geometryQuote,
  sharedSelection, uvQuote, wireError, fromWireError}
