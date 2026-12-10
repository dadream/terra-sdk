'use strict'

const {queryOptions} = require('./height_query_options')
const {MAXIMUM_HEIGHT_RECORD_BATCH} = require('./terrain_record')
const {TerrainWork} = require('./terrain_navigation')
const {abortError} = require('../transport/hal_response')

const reasons = ['no-data', 'request-failed', 'source-level', 'resource-budget', 'invalid-data']
class TerrainHeightQueries {
  constructor(scene, recordUrl) {
    this.scene = scene; this.recordUrl = recordUrl
    this.cache = new Map(); this.queue = new Set(); this.tail = Promise.resolve(); this.serial = 0
  }
  query(u, v, options = {}) {
    const config = queryOptions(u, v, options), scene = this.scene, manifest = scene.manifest
    if (scene.closed || this.closed || u < manifest.minimumU || u > manifest.maximumU ||
        v < manifest.minimumV || v > manifest.maximumV) throw Error('Height query is outside the active dataset')
    if (options.signal && options.signal.aborted) return Promise.reject(abortError())
    const key = [u, v, config.sampleSpacingMeters, config.maximumLevel, config.maximumBytes].join('/')
    const cached = this.cache.get(key)
    if (cached) return Promise.resolve({...cached, reasons: cached.reasons.slice(), cacheHit: true})
    if (this.queue.size >= 16 || this.serial >= 0xffffffff)
      throw Object.assign(Error('Height query queue is full'), {code: 'terrain_query_capacity'})
    const id = ++this.serial, work = new TerrainWork(), clock = scene.tasks.platform, signal = options.signal
    let failure, resolveCancel
    const cancellation = new Promise(resolve => { resolveCancel = resolve })
    const cancel = reason => { failure = reason; work.cancel(); resolveCancel() }
    const abort = () => cancel(abortError())
    const timer = clock.setTimer(() => cancel(Object.assign(Error('Height query timed out'), {name: 'TimeoutError'})), config.timeoutMs)
    this.queue.add(abort)
    if (signal) { signal.addEventListener('abort', abort); if (signal.aborted) abort() }
    const previous = this.tail
    const done = (async () => {
      let begun = false
      const exchange = (height, records = []) => scene.pipeline.exchangeCore({height, threshold: 1}, records, 100)
      try {
        await Promise.race([previous, cancellation]); work.check()
        begun = true
        let reply = await work.wait(exchange({action: 'begin', id, ...config}))
        while (reply.height.state < 4) {
          // Finish the bounded planning turn before pulling its ready
          // frontier. The pipeline reserves all response/copy credit and
          // shares the ordinary transport concurrency with display work.
          work.check()
          const rows = reply.height.state === 3 || reply.height.requests.length >= MAXIMUM_HEIGHT_RECORD_BATCH ?
            reply.height.requests : []
          if (!rows.length && reply.height.state === 3) throw Error('Height query stalled with an empty request frontier')
          let count = Math.min(rows.length, MAXIMUM_HEIGHT_RECORD_BATCH,
            Math.max(1, scene.pipeline.maximumConcurrentRequests - scene.pipeline.physicalInFlight))
          let job
          for (;;) {
            try {
              job = exchange({action: 'step', id}, rows.slice(0, count).map(row => ({...row, source: scene.source,
                key: [row.kind, row.level, ...row.id].join('/'), url: this.recordUrl(row)})))
              break
            } catch (error) {
              // A large patch/profile can fund fewer receipts. Negotiate
              // only synchronous admission; never replay a partial decode.
              if (count <= 1 || error.code !== 'core_capacity' && error.code !== 'input_capacity') throw error
              count = Math.floor(count / 2)
            }
          }
          reply = await work.wait(job)
        }
        work.check()
        const s = reply.height
        if (s.state === 7) throw Object.assign(Error('Height reconstruction failed'), {code: 'terrain_query_failed'})
        const result = {source: 'cbdam-query', status: s.state === 4 ? 'ready' : s.state === 5 ? 'limited' : 'unavailable',
          available: s.available, heightMeters: s.heightMeters, sampleSpacingMeters: s.sampleSpacingMeters,
          requestedSampleSpacingMeters: config.sampleSpacingMeters, verticalAccuracyMeters: null, level: s.level,
          dataLevel: s.dataLevel, reasons: reasons.filter((_, bit) => s.reasons & (1 << bit)),
          peakBytes: s.peakBytes, cacheHit: false, revision: id,
          terminalRegion: s.terminalRegion ? Object.freeze({maximumMeters: s.terminalRegion.maximumMeters,
            corners: Object.freeze(s.terminalRegion.corners.map(row => Object.freeze(row.slice())))}) : null}
        if (s.available && !(s.reasons & (2 | 8 | 16))) {
          if (this.cache.size >= 32) this.cache.delete(this.cache.keys().next().value)
          this.cache.set(key, {...result, reasons: result.reasons.slice()})
        }
        return result
      } catch (error) { throw failure || error }
      finally {
        clock.clearTimer(timer); if (signal) signal.removeEventListener('abort', abort)
        try {
          if (begun && !scene.pipeline.destroyed && !scene.pipeline.core.stats().closed)
            await exchange({action: 'end', id}).promise
        } finally { this.queue.delete(abort) }
      }
    })()
    this.tail = Promise.all([previous, done.catch(() => {})]).then(() => {})
    return done
  }
  async destroy() { this.closed = true; this.cache.clear(); for (const abort of this.queue) abort(); await this.tail }
}
module.exports = {TerrainHeightQueries}
