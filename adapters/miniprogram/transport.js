'use strict'

const {abortError, requestOptions, contentLength, headerObject, normalizeResponse} = require('../../sdk/js/transport/hal_response')
const {responseSizeError} = require('../../sdk/js/transport/response_limits')

function createMiniProgramTransport(platform) {
  if (!platform || typeof platform.request !== 'function') throw Error('Mini Program transport requires request')
  return {
    fetch(url, options) {
      const {maxBytes, timeoutMs, headers} = requestOptions(options)
      let task = null, outcome = null, error = null, settled = false, resolve, reject
      const promise = new Promise((yes, no) => { resolve = yes; reject = no })
      const onHeaders = event => {
        if (settled || error) return
        const length = contentLength(headerObject(event.header))
        if (length !== null && length > maxBytes) {
          error = responseSizeError()
          if (task && typeof task.abort === 'function') {
            try { task.abort() } catch (_) { /* Keep ownership until complete. */ }
          }
        }
      }
      function complete() {
        if (settled) return
        settled = true
        if (task && typeof task.offHeadersReceived === 'function') {
          try { task.offHeadersReceived(onHeaders) } catch (_) { /* Native completion is authoritative. */ }
        }
        task = null
        if (error) reject(error)
        else if (outcome) resolve(outcome)
        else reject(Error('Native request completed without an outcome'))
      }
      try {
        task = platform.request({url, method: 'GET', header: headers, responseType: 'arraybuffer', dataType: 'text', timeout: timeoutMs,
          success(response) {
            if (settled || error) return
            try { outcome = normalizeResponse(response.statusCode, response.data, response.header, maxBytes) }
            catch (failure) { error = failure }
          },
          fail(failure) { if (!settled && !error) error = Error(failure && failure.errMsg || 'Native request failed') },
          complete})
      } catch (failure) { error = failure; complete() }
      // Header notification is an optional early size check. Failure to attach
      // it is not completion of the already-started native request.
      if (!settled && task && typeof task.onHeadersReceived === 'function') {
        try { task.onHeadersReceived(onHeaders) } catch (_) { /* Validate the final body too. */ }
      }
      if (settled) task = null
      return {promise, supportsPhysicalAbort: !!(task && typeof task.abort === 'function'), abort() {
        if (settled || outcome || error || !task || typeof task.abort !== 'function') return false
        error = abortError()
        try { task.abort(); return true } catch (_) { return false }
      }}
    }
  }
}

function requestPath(url) {
  if (typeof url !== 'string' || !url) throw Error('Cloud request URL is required')
  if (/[\s\\]/.test(url)) throw Error('Invalid Cloud request URL')
  const match = /^https?:\/\/[^/?#]+([/?][^#]*)?(?:#.*)?$/i.exec(url)
  const suffix = match ? match[1] || '/' : url.split('#', 1)[0]
  const path = match && suffix[0] === '?' ? '/' + suffix : suffix
  if (path[0] !== '/' || path.slice(0, 2) === '//') throw Error('Cloud request requires an absolute path')
  return path
}

function createCloudbaseTransport(platform, config) {
  if (!platform || !platform.cloud || typeof platform.cloud.callContainer !== 'function' || !config ||
      typeof config.envId !== 'string' || !config.envId || typeof config.serviceName !== 'string' ||
      !/^[a-z][a-z0-9-]{0,62}$/.test(config.serviceName)) throw Error('Invalid CloudBase transport configuration')
  const {envId, serviceName} = config
  return {
    fetch(url, options) {
      const {maxBytes, timeoutMs, headers} = requestOptions(options), path = requestPath(url)
      let started = false, cancelled = false, settled = false
      const promise = Promise.resolve().then(() => {
        if (cancelled) throw abortError()
        started = true
        // Official WxCloud typings expose a Promise, not a RequestTask.
        return platform.cloud.callContainer({config: {env: envId}, path, method: 'GET',
          header: Object.assign(headerObject(headers), {'x-wx-service': serviceName}),
          responseType: 'arraybuffer', dataType: 'text', timeout: timeoutMs})
      }).then(response => normalizeResponse(response.statusCode, response.data, response.header, maxBytes))
        .finally(() => { settled = true })
      return {promise, supportsPhysicalAbort: false, abort() {
        // Before dispatch there is no native work to retain. Once dispatched,
        // preserve the physical promise and valid reusable late response. The
        // pipeline decides demand/source validity and releases its slot later.
        if (settled || started || cancelled) return false
        cancelled = true; return true
      }}
    }
  }
}

module.exports = {createMiniProgramTransport, createCloudbaseTransport}
