'use strict'

const {normalizeResponse, requestOptions} = require('./hal_response')
const {MAXIMUM_METADATA_BYTES} = require('./response_limits')

function viewerRequestTransport(request) {
  return {fetch(url, options) {
    const {maxBytes, timeoutMs, headers} = requestOptions(options)
    const task = request({url, method: 'GET', responseType: 'arraybuffer',
      maximumResponseBytes: maxBytes, timeout: timeoutMs, header: headers})
    if (!task || typeof task.abort !== 'function' || !task.promise) throw Error('Invalid viewer request handle')
    return {supportsPhysicalAbort: task.supportsPhysicalAbort === true, abort: () => task.abort(),
      promise: Promise.resolve(task.promise).then(r => normalizeResponse(r.statusCode, r.data, r.header, maxBytes))}
  }}
}
async function viewerManifest(request, url) {
  const task = request({url, method: 'GET', maximumResponseBytes: MAXIMUM_METADATA_BYTES, timeout: 15000})
  const r = await task.promise
  if (!r || r.statusCode !== 200) throw Error('Terrain manifest returned HTTP ' + (r && r.statusCode))
  return typeof r.data === 'string' ? JSON.parse(r.data) : r.data
}
module.exports = {viewerRequestTransport, viewerManifest}
