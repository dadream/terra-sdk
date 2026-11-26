'use strict'

const {maximumEncodedRecordBytes} = require('../../../sdk/js/terrain/terrain_record')

const WORKER_PROTOCOL = 2, MAXIMUM_BATCH = 4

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
  if (request.advance === false && (request.camera || records.length)) throw Error('New camera/input requires a numeric advance')
  return {threshold: request.threshold, records, camera: request.camera && {...request.camera},
    budget: {...request.budget}, requestBatches, advance: request.advance !== false, capture: !!request.capture}
}
function geometryQuote(dimension, layout, worker = false) {
  const vertices = layout && layout.uv && layout.uv.length / 2
  limit(vertices, 65536, 'quadrant vertex count')
  if (!layout.sources || !layout.weights || layout.sources.length !== vertices * 3 || layout.weights.length !== vertices * 3)
    throw Error('Invalid quadrant source mapping')
  const bytes = vertices * 12, sourceVertices = (dimension + 1) * (dimension + 2) / 2
  // Output + driver envelope, sampled source, and one bounded ABI sample.
  // Worker additionally reserves a full source while ownership is in transit.
  return {bytes, workspaceBytes: bytes * 2 + sourceVertices * (worker ? 24 : 12) + 256 * 20, sourceVertices}
}
function sharedSelection(patterns, maximumBytes) {
  if (!Array.isArray(patterns) || !patterns.length || patterns.length > 9 || new Set(patterns).size !== patterns.length ||
      patterns.some(value => value !== 0xffffffff && (!Number.isInteger(value) || value < 0 || value > 7))) throw Error('Invalid shared buffer selection')
  limit(maximumBytes, Number.MAX_SAFE_INTEGER, 'shared buffer credit')
  return patterns.slice()
}
function wireError(error) {
  return {name: error.name || 'Error', message: String(error.message || error).slice(0, 2048),
    code: error.code, retryable: !!error.retryable}
}
function fromWireError(value) {
  return Object.assign(Error(value.message), {name: value.name || 'Error', code: value.code, retryable: !!value.retryable})
}

module.exports = {WORKER_PROTOCOL, MAXIMUM_BATCH, limit, capacity, exchangeRequest, geometryQuote,
  sharedSelection, wireError, fromWireError}
