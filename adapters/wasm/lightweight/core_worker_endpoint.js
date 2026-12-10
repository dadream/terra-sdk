'use strict'

const {WORKER_PROTOCOL, MAXIMUM_BATCH, wireError, regularLayoutBudget, standardLayoutBytes} = require('./core_contract')
const {abortError} = require('../../../sdk/js/transport/hal_response')

// The worker owns one numeric executor. A result is a physical completion
// receipt, including cancellation; queued output buffers stay owned until sent
// or until the explicit stop handshake has discarded them.
class TerrainCoreWorkerEndpoint {
  constructor({facade, port, tasks}) {
    if (!facade || facade.tasks !== tasks || !port || typeof port.postMessage !== 'function' ||
        typeof port.subscribe !== 'function') throw Error('Invalid numeric worker endpoint')
    this.facade = facade; this.port = port; this.tasks = tasks
    this.jobs = new Map(); this.captures = new Map(); this.output = []; this.outputTask = null
    this.regularLayouts = []; this.regularLayoutBytes = 0
    this.lastId = 0; this.stopping = false; this.stopped = null; this.failure = null
    this.unsubscribeCapture = facade.onCaptureRelease && facade.onCaptureRelease(() => {
      if (!this.stopping) this.post({type: 'captureReleased'})
    })
    this.unsubscribe = port.subscribe(message => { try { this.receive(message) } catch (error) { this.fail(error) } })
    this.post({type: 'ready', protocol: WORKER_PROTOCOL, dimension: facade.dimension,
      maximumControlJobs: facade.maximumControlJobs, maximumGeometryJobs: facade.maximumGeometryJobs,
      maximumDraws: facade.maximumDraws, stats: facade.stats()})
  }
  post(message, transfers = []) { this.port.postMessage(message, transfers) }
  receive(message) {
    if (!message || typeof message.type !== 'string') throw Error('Invalid numeric worker message')
    if (message.type === 'stop') { this.stop(); return }
    if (this.stopping) return
    if (message.type === 'release') {
      const capture = this.captures.get(message.capture)
      if (capture) { capture.release(); this.captures.delete(message.capture) }
      return
    }
    if (message.type === 'cancel') {
      const entry = this.jobs.get(message.id)
      if (entry) {
        entry.cancelled = true
        if (entry.job) entry.job.cancel()
        else this.discardResult(entry)
      }
      return
    }
    if (message.type !== 'batch' || !Array.isArray(message.operations) || !message.operations.length ||
        message.operations.length > MAXIMUM_BATCH) throw Error('Invalid numeric worker batch')
    for (const operation of message.operations) {
      if (this.jobs.size >= this.facade.maximumControlJobs + this.facade.maximumGeometryJobs)
        throw Error('Numeric worker output capacity exceeded')
      if (!operation || !Number.isSafeInteger(operation.id) || operation.id <= this.lastId)
        throw Error('Invalid numeric worker operation identity')
      this.lastId = operation.id
      const layout = operation.method === 'geometry' ? this.resolveLayout(operation) : null
      const entry = {id: operation.id, method: operation.method, job: null, cancelled: false, value: null, error: null}
      this.jobs.set(entry.id, entry)
      try {
        if (operation.method === 'exchange') entry.job = this.facade.exchange(operation.request, true)
        else if (operation.method === 'shared') entry.job = this.facade.sharedBuffers(operation.patterns, operation.maximumBytes)
        else if (operation.method === 'geometry' || operation.method === 'uv' || operation.method === 'ground') {
          const capture = this.captures.get(operation.capture)
          if (!capture) throw Error('Released worker capture')
          if (operation.method === 'ground') entry.job = this.facade.queryHeight(capture, operation.longitude, operation.latitude)
          else entry.job = operation.method === 'uv' ? this.facade.sampleUV(capture, operation.slot) :
            this.facade.prepareGeometry(capture,operation.slot,layout,operation.shading)
        } else throw Error('Unknown numeric worker operation')
        entry.job.promise.then(value => this.complete(entry, null, value), error => this.complete(entry, error))
      } catch (error) { this.complete(entry, error) }
    }
  }
  resolveLayout({layout, layoutPattern}) {
    if (layoutPattern === undefined) return layout
    if (this.facade.dimension !== 64 || !Number.isInteger(layoutPattern) || layoutPattern < 0 || layoutPattern > 7)
      throw Error('Invalid regular worker layout pattern')
    const existing = this.regularLayouts[layoutPattern]
    if (!layout) {
      if (!existing) throw Error('Missing regular worker layout registration')
      return existing
    }
    const bytes = standardLayoutBytes(this.facade.dimension, layoutPattern, layout)
    if (existing || !bytes || this.regularLayoutBytes + bytes > regularLayoutBudget)
      throw Error('Invalid regular worker layout registration')
    this.regularLayoutBytes += bytes
    this.regularLayouts[layoutPattern] = layout
    return layout
  }
  discardResult(entry) {
    if (entry.value && entry.value.capture) {
      const id = entry.value.capture.id, lease = this.captures.get(id)
      if (lease) { lease.release(); this.captures.delete(id) }
    }
    entry.value = null; entry.error = abortError()
  }
  complete(entry, error, value) {
    entry.job = null; entry.error = error; entry.value = value
    if (error && error.code === 'core_fatal') { this.fail(error); return }
    if (value && value.capture) {
      const lease = value.capture; this.captures.set(lease.id, lease)
      const {capturePages, ...metadata} = value
      entry.value = {...metadata, capture: {id: lease.id, revision: lease.revision, pages: capturePages}}
    }
    if (entry.cancelled || this.stopping) this.discardResult(entry)
    if (!this.stopping) { this.output.push(entry); this.flush() }
  }
  flush() {
    if (this.outputTask || !this.output.length || this.stopping) return
    const endpoint = this
    this.outputTask = this.tasks.runBackground((function* () {
      while (endpoint.output.length) {
        const entries = endpoint.output.splice(0, MAXIMUM_BATCH), transfers = []
        const results = entries.map(entry => {
          if (!entry.error && (entry.method === 'geometry' || entry.method === 'uv')) {
            transfers.push(entry.value.data.buffer)
            if (entry.value.metric) transfers.push(entry.value.metric.buffer)
          }
          if (!entry.error && entry.method === 'shared') for (const row of entry.value) transfers.push(row.data.buffer)
          if (!entry.error && entry.method === 'exchange') {
            if (entry.value.requests) for (const page of entry.value.requests) transfers.push(page.buffer)
            if (entry.value.capture) for (const page of entry.value.capture.pages) transfers.push(page.buffer)
          }
          return {id: entry.id, value: entry.value, error: entry.error && wireError(entry.error)}
        })
        endpoint.post({type: 'results', results}, transfers)
        for (const entry of entries) { endpoint.jobs.delete(entry.id); entry.value = null }
        yield
      }
    })())
    this.outputTask.promise.then(() => { this.outputTask = null; this.flush() }, error => {
      this.outputTask = null
      if (!this.stopping) this.fail(error)
    })
  }
  fail(error) {
    if (!this.failure) {
      this.failure = error
      try { this.post({type: 'failure', error: wireError(error)}) } catch (_) { /* Stop receipt or host termination remains required. */ }
    }
    this.stop()
  }
  stop() {
    if (this.stopped) return this.stopped
    this.stopping = true
    this.stopped = (async () => {
      await this.facade.destroy()
      // All job continuations were queued before facade.destroy resolved.
      // Stop drops unsent results; the final receipt covers those operations.
      this.regularLayouts.length = 0; this.regularLayoutBytes = 0
      const stats = {...this.facade.stats(), regularLayoutBytes: this.regularLayoutBytes}
      this.jobs.clear(); this.captures.clear(); this.output.length = 0; this.facade = null
      await this.tasks.destroy()
      if (this.unsubscribeCapture) this.unsubscribeCapture()
      if (this.unsubscribe) { this.unsubscribe(); this.unsubscribe = null }
      this.post({type: 'stopped', stats})
      if (typeof this.port.close === 'function') this.port.close()
      return stats
    })()
    this.stopped.catch(error => {
      this.failure = this.failure || error
      try { this.post({type: 'failure', error: wireError(error)}) } catch (_) { /* No invented stop receipt. */ }
    })
    return this.stopped
  }
}

module.exports = {TerrainCoreWorkerEndpoint}
