'use strict'

const {abortError, requestOptions, headerObject, normalizeResponse} = require('../transport/hal_response')
const {RequestQueue} = require('./request_queue')

function capacityError(message) { return Object.assign(Error(message), {code: 'input_capacity', retryable: true}) }
function positive(value, maximum, label) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw Error('Invalid ' + label)
  return value
}
function label(value, maximum, name) {
  if (typeof value !== 'string' || !value || value.length > maximum) throw Error('Invalid ' + name)
  return value
}

// Single owner for the new pipeline's input lifecycle. Cut/render/decode owners
// are added to this pipeline at cutover; this module is not a second production
// runtime. A lease exposes read-only bytes valid until release/cancel/destroy.
class FramePipeline {
  constructor({tasks, transport, maximumConcurrentRequests = 6, maximumInputBytes = 8 * 1024 * 1024,
    maximumEntries = 4096, maximumDemands = 8192, maximumSources = 16}) {
    for (const method of ['runBackground', 'destroy'])
      if (!tasks || typeof tasks[method] !== 'function') throw Error('Pipeline requires TaskRunner ' + method)
    if (!transport || typeof transport.fetch !== 'function') throw Error('Pipeline requires TransportHAL')
    this.tasks = tasks; this.transport = transport
    this.maximumConcurrentRequests = positive(maximumConcurrentRequests, 256, 'request concurrency')
    this.maximumInputBytes = positive(maximumInputBytes, Number.MAX_SAFE_INTEGER, 'input byte budget')
    this.maximumEntries = positive(maximumEntries, 65536, 'entry limit')
    this.maximumDemands = positive(maximumDemands, 65536, 'demand limit')
    this.maximumSources = positive(maximumSources, 256, 'source limit')
    this.sources = new Map(); this.entries = new Set(); this.queue = new RequestQueue()
    this.serial = 0; this.pump = null; this.lruHead = null; this.lruTail = null
    this.logicalDemand = 0; this.physicalInFlight = 0; this.nonAbortableInFlight = 0
    this.physicalBytes = 0; this.residentBytes = 0; this.destroyed = false; this.tasksDrained = false
    this.admissionLimited = false; this.failure = null
    this.metrics = {started: 0, completed: 0, cacheHits: 0, evicted: 0, abandonedReused: 0,
      renewedAfterAbort: 0, abortFailures: 0, peakPhysicalInFlight: 0, peakInputBytes: 0, peakEntries: 0}
    this.drained = new Promise((resolve, reject) => { this.resolveDrained = resolve; this.rejectDrained = reject })
  }
  nextSerial() {
    if (this.serial === Number.MAX_SAFE_INTEGER) throw Error('Pipeline identity space exhausted')
    return ++this.serial
  }
  createSource(identity) {
    if (this.destroyed) throw Error('Pipeline is destroyed')
    label(identity, 1024, 'source identity')
    if (this.sources.size === this.maximumSources) throw capacityError('Source count is full')
    const token = Object.freeze({id: this.nextSerial(), identity})
    this.sources.set(token, {active: true, entries: new Map()})
    return token
  }
  request({source, key, url, maxBytes, timeoutMs, headers, priority = 0}) {
    if (this.destroyed) throw Error('Pipeline is destroyed')
    const owner = this.sources.get(source)
    if (!owner) throw Error('Unknown or released source')
    label(key, 1024, 'content key'); label(url, 8192, 'request URL')
    if (!Number.isFinite(priority)) throw Error('Invalid request priority')
    const options = requestOptions({maxBytes, timeoutMs, headers})
    // The browser collector and exact-size result can coexist. Reserve both
    // before dispatch. Native browser/WX socket and allocator overhead is not
    // represented as a JS-managed payload or a measured device memory total.
    const workspaceBytes = options.maxBytes * 2
    if (!Number.isSafeInteger(workspaceBytes) || workspaceBytes > this.maximumInputBytes)
      throw capacityError('One response workspace exceeds the input budget')
    options.headers = headerObject(options.headers)
    const headerKeys = Object.keys(options.headers).sort()
    if (headerKeys.length > 32 || headerKeys.reduce((sum, name) => sum + name.length + options.headers[name].length, 0) > 16384)
      throw Error('Request headers exceed the metadata limit')
    Object.freeze(options.headers)
    const signature = JSON.stringify([url, maxBytes, options.timeoutMs, headerKeys.map(name => [name, options.headers[name]])])
    let entry = owner.entries.get(key)
    if (entry && entry.signature !== signature) throw Error('Content identity has inconsistent request parameters')
    if (this.logicalDemand === this.maximumDemands) throw capacityError('Logical demand count is full')
    if (!entry) {
      if (this.entries.size === this.maximumEntries) {
        if (this.lruHead) this.forget(this.lruHead)
        else throw capacityError('Input entry count is full')
      }
      entry = {owner, key, url, options, signature, workspaceBytes, serial: this.nextSerial(), priority,
        state: 'queued', queueIndex: -1, consumers: new Set(), task: null, response: null, cacheable: false,
        abandoned: false, abortAttempted: false, lru: false, previous: null, next: null}
      entry.done = new Promise(resolve => { entry.finish = resolve })
      owner.entries.set(key, entry); this.entries.add(entry); this.queue.add(entry)
      this.metrics.peakEntries = Math.max(this.metrics.peakEntries, this.entries.size)
    }
    const consumer = {active: true, delivered: false, priority}
    const promise = new Promise((resolve, reject) => { consumer.resolve = resolve; consumer.reject = reject })
    entry.consumers.add(consumer); ++this.logicalDemand
    if (entry.state === 'ready') {
      ++this.metrics.cacheHits; this.removeLru(entry); this.deliver(entry, consumer)
    } else {
      this.reprioritize(entry); this.wake()
    }
    return {promise, done: entry.done, cancel: () => this.release(entry, consumer), setPriority: value => {
      if (!Number.isFinite(value)) throw Error('Invalid request priority')
      if (consumer.active) { consumer.priority = value; this.reprioritize(entry); this.wake() }
    }}
  }
  reprioritize(entry) {
    entry.priority = -Infinity
    for (const consumer of entry.consumers) entry.priority = Math.max(entry.priority, consumer.priority)
    this.queue.update(entry)
  }
  deliver(entry, consumer) {
    consumer.delivered = true
    const response = entry.response
    consumer.resolve(Object.freeze({...response, release: options => {
      if (consumer.active && options && options.cache === false) entry.cacheable = false
      this.release(entry, consumer)
    }}))
  }
  release(entry, consumer) {
    if (!consumer.active) return
    consumer.active = false; entry.consumers.delete(consumer); --this.logicalDemand
    if (!consumer.delivered) consumer.reject(abortError())
    if (entry.consumers.size) this.reprioritize(entry)
    else if (entry.state === 'queued') this.forget(entry)
    else if (entry.state === 'physical') this.abort(entry)
    else if (entry.state === 'ready') {
      if (entry.cacheable && entry.owner.active && !this.destroyed) this.addLru(entry)
      else this.forget(entry)
    }
    this.wake()
  }
  abort(entry) {
    entry.abandoned = true
    if (entry.abortAttempted || !entry.task) return
    entry.abortAttempted = true
    try { entry.task.abort() } catch (_) { ++this.metrics.abortFailures }
    // No credit changes here, even for an adapter advertising physical abort.
  }
  addLru(entry) {
    if (entry.lru) return
    entry.lru = true; entry.previous = this.lruTail
    if (this.lruTail) this.lruTail.next = entry; else this.lruHead = entry
    this.lruTail = entry
  }
  removeLru(entry) {
    if (!entry.lru) return
    if (entry.previous) entry.previous.next = entry.next; else this.lruHead = entry.next
    if (entry.next) entry.next.previous = entry.previous; else this.lruTail = entry.previous
    entry.lru = false; entry.previous = null; entry.next = null
  }
  forget(entry) {
    if (entry.state === 'physical' || entry.consumers.size) throw Error('Cannot release owned input')
    this.queue.remove(entry); this.removeLru(entry)
    if (entry.response) { this.residentBytes -= entry.response.byteLength; ++this.metrics.evicted }
    entry.response = null; entry.state = 'released'
    entry.owner.entries.delete(entry.key); this.entries.delete(entry); entry.finish()
  }
  canProgress() {
    const entry = this.queue.peek()
    return !this.destroyed && entry && this.physicalInFlight < this.maximumConcurrentRequests &&
      (this.physicalBytes + this.residentBytes + entry.workspaceBytes <= this.maximumInputBytes || this.lruHead)
  }
  wake() {
    this.admissionLimited = this.queue.length > 0 && !this.canProgress()
    if (this.pump || !this.canProgress()) return
    const pipeline = this
    const handle = this.tasks.runBackground((function* () {
      while (pipeline.canProgress()) {
        const entry = pipeline.queue.peek()
        if (pipeline.physicalBytes + pipeline.residentBytes + entry.workspaceBytes > pipeline.maximumInputBytes)
          pipeline.forget(pipeline.lruHead)
        else pipeline.start(entry)
        yield // One native dispatch or one cache eviction per cooperative step.
      }
    })())
    this.pump = handle
    handle.promise.then(() => { this.pump = null; this.wake() }, error => {
      this.pump = null
      if (!this.destroyed) { this.failure = error; this.destroy().catch(() => {}) }
    })
  }
  start(entry) {
    this.queue.remove(entry); entry.state = 'physical'; entry.abandoned = false; entry.abortAttempted = false
    ++this.physicalInFlight; this.physicalBytes += entry.workspaceBytes; ++this.metrics.started
    this.metrics.peakPhysicalInFlight = Math.max(this.metrics.peakPhysicalInFlight, this.physicalInFlight)
    this.metrics.peakInputBytes = Math.max(this.metrics.peakInputBytes, this.physicalBytes + this.residentBytes)
    let task, contractError = null
    try { task = this.transport.fetch(entry.url, {...entry.options, priority: entry.priority}) }
    catch (error) { this.settle(entry, error); return }
    if (!task || !task.promise || typeof task.promise.then !== 'function') {
      this.settle(entry, Error('TransportHAL did not return a physical promise')); return
    }
    if (typeof task.abort !== 'function' || typeof task.supportsPhysicalAbort !== 'boolean')
      contractError = Error('Invalid TransportHAL cancellation contract')
    entry.task = task; entry.nonAbortable = task.supportsPhysicalAbort !== true
    if (entry.nonAbortable) ++this.nonAbortableInFlight
    if (!entry.consumers.size || this.destroyed || !entry.owner.active) this.abort(entry)
    Promise.resolve(task.promise).then(response => this.settle(entry, contractError, response), error => this.settle(entry, error))
  }
  settle(entry, error, response) {
    if (!error) {
      try {
        response = normalizeResponse(response.status, response.data, response.headers, entry.options.maxBytes)
        Object.freeze(response.headers); Object.freeze(response)
      } catch (failure) { error = failure }
    }
    --this.physicalInFlight; this.physicalBytes -= entry.workspaceBytes; ++this.metrics.completed
    if (entry.nonAbortable) --this.nonAbortableInFlight
    entry.nonAbortable = false; entry.task = null
    if (error && entry.abandoned && entry.consumers.size && entry.owner.active && !this.destroyed) {
      // Demand renewed while an old abort was draining. Retry only after that
      // physical request has settled; never expose its cancellation to the new
      // owner or create a second uncounted producer for the same content.
      entry.state = 'queued'; ++this.metrics.renewedAfterAbort; this.queue.add(entry)
    } else if (!error && entry.owner.active && !this.destroyed) {
      entry.state = 'ready'; entry.response = response; this.residentBytes += response.byteLength
      entry.cacheable = response.status >= 200 && response.status < 300
      if (entry.abandoned && (entry.cacheable || entry.consumers.size)) ++this.metrics.abandonedReused
      for (const consumer of entry.consumers) this.deliver(entry, consumer)
      entry.finish()
      if (!entry.consumers.size) {
        if (entry.cacheable) this.addLru(entry); else this.forget(entry)
      }
    } else {
      entry.state = 'failed'
      for (const consumer of entry.consumers) {
        consumer.active = false; --this.logicalDemand; consumer.reject(error || abortError())
      }
      entry.consumers.clear(); this.forget(entry)
    }
    this.wake(); this.finishDestroy()
  }
  releaseSource(token) {
    const source = this.sources.get(token)
    if (!source) return
    this.sources.delete(token); source.active = false
    for (const entry of source.entries.values()) {
      for (const consumer of entry.consumers) this.release(entry, consumer)
      if (entry.state === 'physical') this.abort(entry)
      else if (entry.state !== 'released') this.forget(entry)
    }
    this.wake()
  }
  destroy() {
    if (!this.destroyed) {
      this.destroyed = true
      for (const token of this.sources.keys()) this.releaseSource(token)
      Promise.resolve(this.tasks.destroy()).then(() => {
        this.tasksDrained = true; this.finishDestroy()
      }, error => { this.failure = error; this.tasksDrained = true; this.finishDestroy() })
    }
    return this.drained
  }
  finishDestroy() {
    if (!this.destroyed || !this.tasksDrained || this.physicalInFlight) return
    if (this.failure) this.rejectDrained(this.failure)
    else this.resolveDrained()
  }
  stats() {
    return {...this.metrics, logicalDemand: this.logicalDemand, physicalInFlight: this.physicalInFlight,
      nonAbortableInFlight: this.nonAbortableInFlight, queued: this.queue.length, entries: this.entries.size,
      sources: this.sources.size, physicalBytes: this.physicalBytes, residentBytes: this.residentBytes,
      inputBytes: this.physicalBytes + this.residentBytes, admissionLimited: this.admissionLimited, destroyed: this.destroyed}
  }
}
module.exports = {FramePipeline}
