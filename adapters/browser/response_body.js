'use strict'

const {responseSizeError} = require('../../sdk/js/transport/response_limits')

function appendBodyChunk(buffer, used, chunk, maximumBytes, declaredBytes) {
  const loaded = used + chunk.byteLength
  if (loaded > maximumBytes) throw responseSizeError()
  if (loaded > buffer.length) {
    // Content-Length may describe an encoded body. It is an allocation
    // hint while the request limit applies to the actual decoded bytes.
    const capacity = Math.min(maximumBytes, Math.max(loaded, declaredBytes, buffer.length * 2))
    const grown = new Uint8Array(capacity)
    if (used) grown.set(buffer.subarray(0, used))
    buffer = grown
  }
  buffer.set(chunk, used)
  return buffer
}

// Before headers there is no response body to retire. Both browser adapters
// permit one rejected GET to reconnect within its original signal and timer.
function getResponseHeaders(get, signal) {
  return Promise.resolve(get()).catch(error => {
    if (signal.aborted || error?.name !== 'TypeError') throw error
    return get()
  })
}

module.exports = {appendBodyChunk, getResponseHeaders}
