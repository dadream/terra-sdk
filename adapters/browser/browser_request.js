'use strict'

const {createBrowserTransport} = require('./transport')

// The viewer supplies its own cache policy. Standalone diagnostic callers
// keep the uncached default while sharing the same bounded stream reader.
let http
function browserRequest(options) {
  if (!http) http = createBrowserTransport(globalThis, {cache: 'no-store'})
  const binary = options.responseType === 'arraybuffer'
  const task = http.fetch(options.url, {method: options.method, headers: options.header,
    timeoutMs: options.timeout, maxBytes: options.maximumResponseBytes, cacheMode: options.cacheMode})
  const promise = task.promise.then(({data, headers, status}) => {
    const value = binary ? data.buffer : data.length ? JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(data)) : null
    return {statusCode: status, data: value, header: {...headers}}
  })
  return {...task, promise}
}

module.exports = {browserRequest}
