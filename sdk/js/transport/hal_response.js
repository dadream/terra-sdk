'use strict'

const {responseLimit, responseSizeError} = require('./response_limits')

function abortError() { return Object.assign(new Error('Request cancelled'), {name: 'AbortError'}) }
function requestOptions(options = {}) {
  const maxBytes = responseLimit(options.maxBytes)
  const timeoutMs = options.timeoutMs === undefined ? 15000 : options.timeoutMs
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw Error('Invalid request timeout')
  return {maxBytes, timeoutMs, headers: options.headers || {}}
}
function contentLength(headers) {
  const value = headers && headers['content-length']
  return typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : null
}
function headerObject(source) {
  const result = Object.create(null)
  if (source && typeof source.forEach === 'function') source.forEach((value, key) => { result[String(key).toLowerCase()] = String(value) })
  else if (source) Object.keys(source).forEach(key => { result[key.toLowerCase()] = String(source[key]) })
  return result
}
function responseStatus(status) {
  if (!Number.isInteger(status) || status < 100 || status > 599) throw Error('Invalid HTTP response status')
  return status
}
// Mini Program does not require a DOM TextEncoder. Account UTF-8 before any
// output allocation, including astral characters and unpaired surrogates.
function utf8(text, maximum) {
  if (text.length > maximum) throw responseSizeError()
  let bytes = 0
  function walk(emit) {
    for (let i = 0; i < text.length; ++i) {
      let point = text.charCodeAt(i)
      if (point >= 0xd800 && point <= 0xdbff && i + 1 < text.length &&
          text.charCodeAt(i + 1) >= 0xdc00 && text.charCodeAt(i + 1) <= 0xdfff)
        point = 0x10000 + ((point - 0xd800) << 10) + text.charCodeAt(++i) - 0xdc00
      else if (point >= 0xd800 && point <= 0xdfff) point = 0xfffd
      if (point < 0x80) emit(point)
      else if (point < 0x800) { emit(0xc0 | (point >> 6)); emit(0x80 | (point & 63)) }
      else if (point < 0x10000) { emit(0xe0 | (point >> 12)); emit(0x80 | ((point >> 6) & 63)); emit(0x80 | (point & 63)) }
      else { emit(0xf0 | (point >> 18)); emit(0x80 | ((point >> 12) & 63)); emit(0x80 | ((point >> 6) & 63)); emit(0x80 | (point & 63)) }
    }
  }
  walk(() => { if (++bytes > maximum) throw responseSizeError() })
  const output = new Uint8Array(bytes); let offset = 0
  walk(value => { output[offset++] = value })
  return output
}
function normalizeResponse(status, data, rawHeaders, maximum) {
  responseLimit(maximum)
  responseStatus(status)
  const headers = headerObject(rawHeaders), declared = contentLength(headers)
  if (declared !== null && declared > maximum) throw responseSizeError()
  // Cloud gateways may supply a parsed problem despite arraybuffer mode. Keep
  // its machine code; never reserialize an arbitrarily large parsed object.
  if (status >= 400 && data && typeof data === 'object' && !ArrayBuffer.isView(data) &&
      Object.prototype.toString.call(data) !== '[object ArrayBuffer]') {
    const code = data.error && data.error.code
    data = typeof code === 'string' && code.length <= 128 ? JSON.stringify({error: {code}}) : ''
  }
  let bytes
  if (typeof data === 'string') bytes = utf8(data, maximum)
  else if (Object.prototype.toString.call(data) === '[object ArrayBuffer]') bytes = new Uint8Array(data)
  else if (ArrayBuffer.isView(data) && data.BYTES_PER_ELEMENT === 1) bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  else throw Object.assign(new Error('Transport requires a binary or text body'), {code: 'invalid_response', retryable: false})
  if (bytes.byteLength > maximum) throw responseSizeError()
  if (bytes.byteOffset || bytes.buffer.byteLength !== bytes.byteLength) bytes = bytes.slice()
  return {status, headers, data: bytes, byteLength: bytes.byteLength}
}

module.exports = {abortError, requestOptions, contentLength, headerObject, responseStatus, normalizeResponse}
