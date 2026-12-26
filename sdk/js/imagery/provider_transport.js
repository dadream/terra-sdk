'use strict'

const {abortError, headerObject} = require('../transport/hal_response')

function retryAfterMs(headers) {
  const hint = headers?.['retry-after']?.trim()
  if (!hint) return undefined
  const delay = /^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - Date.now()
  return Number.isFinite(delay) && delay >= 0 ? delay : undefined
}

// Only batch through a host that already normalizes no-tile placeholders
// and supplies per-tile Retry-After values. Retries always use regular GET
// slots, so a burst of late failures cannot bypass pipeline backpressure.
function providerTransport(transport, tasks, metrics) {
  let resumeAt = 0
  const clock = () => tasks.nowMs()
  const limit = 2000
  const retries = new Map()
  function retry(url) {
    const entry = retries.get(url)
    if (entry && clock() - entry.at < 20000) return entry
    retries.delete(url)
  }
  return {
    get canBatch() {
      if (transport.providerBatches && transport.canBatch)
        return url => resumeAt <= clock() && !retry(url) && transport.canBatch(url)
    },
    fetchBatch(urls, maxBytes, emit) {
      return transport.fetchBatch(urls, maxBytes, (i, status, data, start, end, origin, retryMs) => {
        if (status === 410) ++metrics.imageNoTile
        if (status === 401 || status === 403) ++metrics.imageAuthErrors
        if (status === 429 || status >= 500) {
          const at = clock() + (retryMs ?? (status === 429 ? 1000 : 250))
          if (status === 429) {
            ++metrics.imageRateLimits
            resumeAt = Math.max(resumeAt, at)
          } else ++metrics.imageServerErrors
          const url = urls[i]
          if (at - clock() <= limit && retries.size < 512 && url.length <= 512) {
            retries.set(url, {at, gateway:status === 502 || status === 504})
            // Missing input, not a terminal absence. The measured queue
            // re-admits just this tile instead of restarting the batch.
            return emit(i, undefined, data)
          }
        }
        emit(i, status, data)
      })
    },
    fetch(url, options) {
    let job, cancelTimer, cancelled = false
    function wait(delay) {
      return new Promise((resolve, reject) => {
        const handle = tasks.platform.setTimer(() => { cancelTimer = null; resolve() }, delay)
        cancelTimer = () => { tasks.platform.clearTimer(handle); reject(abortError()) }
      })
    }
    async function run() {
      const prior = retry(url)
      retries.delete(url)
      if (prior && prior.at > clock()) await wait(Math.ceil(prior.at - clock()))
      let previousGateway = prior?.gateway
      for (let attempt = prior ? 1 : 0; ; ++attempt) {
        const remaining = Math.ceil(resumeAt - clock())
        if (remaining > 0) {
          if (remaining <= limit) await wait(remaining)
          if (cancelled) throw abortError()
          if (resumeAt > clock()) return {status: 429, data: new Uint8Array(0),
            headers: {'retry-after': String(Math.ceil((resumeAt - clock()) / 1000))}}
        }
        if (cancelled) throw abortError()
        if (attempt) ++metrics.imageRetries
        let response
        try {
          job = transport.fetch(url, options)
          response = await job.promise
        } catch (error) {
          job = null
          if (cancelled || error?.name === 'AbortError') throw abortError()
          if (attempt || error?.retryable === false) throw error
          await wait(250)
          continue
        } finally { job = null }
        if (cancelled) throw abortError()
        const {status} = response
        if (status !== 429 && status < 500) return response
        // A gateway can time out before an origin has answered. Permit a
        // third GET only after two consecutive gateway failures. Never
        // extend this allowance to rate limits, 503 or transport errors.
        const gateway = status === 502 || status === 504
        const delay = retryAfterMs(headerObject(response.headers)) ?? (status === 429 ? 1000 : 250 * (attempt + 1))
        if (status === 429) resumeAt = Math.max(resumeAt, clock() + delay)
        if (attempt >= (gateway && previousGateway ? 2 : 1) || delay > limit) return response
        previousGateway = gateway
        if (status === 429) ++metrics.imageRateLimits
        else {
          ++metrics.imageServerErrors
          await wait(delay)
        }
      }
    }
    return {promise: run(), get supportsPhysicalAbort() { return !job || job.supportsPhysicalAbort },
      abort() {
        if (cancelled) return false
        cancelled = true
        if (cancelTimer) cancelTimer()
        return job ? job.abort() : true
      }}
  }}
}

module.exports = {providerTransport, retryAfterMs}
