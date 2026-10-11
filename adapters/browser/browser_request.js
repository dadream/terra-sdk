// Keep the deadline active through body consumption. AbortError alone cannot
// distinguish a deadline from cancellation by the request owner.
function browserRequest(options) {
  const controller = new AbortController()
  let reason = null, settled = false
  const abort = name => {
    if (settled || reason) return
    reason = name
    controller.abort()
  }
  const timer = setTimeout(() => abort('TimeoutError'), options.timeout || 15000)
  const promise = Promise.resolve().then(() => fetch(options.url, {
    method: options.method || 'GET', signal: controller.signal, cache: 'no-store'
  })).then(async response => {
    let data
    if (options.responseType === 'arraybuffer') data = await response.arrayBuffer()
    else {
      const text = await response.text()
      data = text ? JSON.parse(text) : null
    }
    if (reason) throw new Error('Request interrupted')
    const header = {}
    response.headers.forEach((value, name) => { header[name] = value })
    return {statusCode: response.status, data, header}
  }).catch(error => {
    if (reason) throw Object.assign(new Error(reason === 'TimeoutError'
      ? 'Browser request timed out' : 'Browser request was cancelled'), {name: reason})
    throw error
  }).finally(() => { settled = true; clearTimeout(timer) })
  return {promise, abort: () => abort('AbortError')}
}

module.exports = {browserRequest}
