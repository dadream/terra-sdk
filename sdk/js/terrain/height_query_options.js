'use strict'
const {finiteNumber, invariant} = require('../core/viewer_common')

function queryOptions(u, v, options = {}) {
  const value = {u: finiteNumber(u, 'Query U'), v: finiteNumber(v, 'Query V'),
    sampleSpacingMeters: finiteNumber(options.sampleSpacingMeters === undefined ? 30 : options.sampleSpacingMeters,
      'Query sample spacing'),
    maximumLevel: options.maximumLevel === undefined ? 39 : options.maximumLevel,
    maximumBytes: options.maximumBytes === undefined ? 2 * 1024 * 1024 : options.maximumBytes,
    timeoutMs: options.timeoutMs === undefined ? 30000 : options.timeoutMs}
  invariant(value.sampleSpacingMeters > 0 && Number.isInteger(value.maximumLevel) &&
    value.maximumLevel >= 0 && value.maximumLevel < 40 && Number.isSafeInteger(value.maximumBytes) &&
    value.maximumBytes > 0 && value.maximumBytes <= 32 * 1024 * 1024 &&
    Number.isFinite(value.timeoutMs) && value.timeoutMs > 0 && value.timeoutMs <= 120000,
  'Invalid terrain query options')
  if (options.signal) invariant(typeof options.signal.addEventListener === 'function' &&
    typeof options.signal.removeEventListener === 'function', 'Invalid terrain query abort signal')
  return value
}

module.exports = {queryOptions}
