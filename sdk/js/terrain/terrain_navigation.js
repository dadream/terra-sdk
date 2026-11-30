'use strict'

const {abortError} = require('../transport/hal_response')
const {RequestQueue} = require('../runtime/request_queue')

// One generation may borrow several independent operations while assembling a
// cut. A cancelled operation keeps its own physical credit until it settles.
class TerrainWork {
  constructor() { this.handles = new Set(); this.cancelled = false }
  check() { if (this.cancelled) throw abortError() }
  async wait(handle) {
    this.handles.add(handle)
    if (this.cancelled) handle.cancel()
    try { return await handle.promise } finally { this.handles.delete(handle) }
  }
  cancel() {
    this.cancelled = true
    for (const handle of this.handles) handle.cancel()
  }
}

const identity = row => [row.kind, row.level, ...row.id].join('/')

// The numeric revision owns its discovery cursor. Finish or deliberately
// truncate that cursor before submitting inputs, which advances the revision.
// Camera events overwrite one pending view; a stable scene owns no timer.
class TerrainNavigation {
  constructor({pipeline, source, recordUrl, publish, onState = () => {}, maximumRequests = 1024,
    maximumTracked = 4096, rootFragments = 16}) {
    if (!pipeline || !source || typeof recordUrl !== 'function' || typeof publish !== 'function' ||
        !Number.isInteger(maximumRequests) || maximumRequests < 2 || maximumRequests > 8192 ||
        !Number.isInteger(maximumTracked) || maximumTracked < maximumRequests || maximumTracked > 65536)
      throw Error('Invalid terrain navigation options')
    Object.assign(this, {pipeline, source, recordUrl, publish, onState, maximumRequests, maximumTracked, rootFragments})
    this.version = 0; this.requested = false; this.paused = false; this.closed = false; this.lost = false
    this.runner = null; this.work = null; this.root = null; this.display = null; this.restore = false
    this.known = new Map(); this.phase = 'idle'; this.error = null
    this.metrics = {requests: 0, exchanges: 0, captures: 0, capacityStops: 0, evictions: 0}
    this.releaseSerial = 0; this.waitingForCapture = false
    this.unsubscribeCapture = pipeline.core.onCaptureRelease(() => {
      ++this.releaseSerial
      if (this.waitingForCapture) { this.waitingForCapture = false; this.invalidate() }
    })
    this.unsubscribe = pipeline.onSurfaceChange(event => {
      if (event === 'lost') { this.lost = true; this.restore = true; if (this.work) this.work.cancel() }
      if (event === 'restored') { this.lost = false; this.invalidate() }
    })
  }
  state(phase, error = null) {
    this.phase = phase; this.error = error
    this.onState({phase, error, version: this.version})
  }
  setView(camera, threshold, budget = {}) {
    if (this.closed || !camera || !Number.isFinite(threshold) || threshold <= 0) throw Error('Invalid terrain view')
    this.view = {camera: {...camera}, threshold, budget: {...budget}}; ++this.version
    this.invalidate()
  }
  invalidate() {
    if (this.closed || !this.view) return
    this.requested = true
    // Permanent roots are independent of the moving view. Let the first
    // network/upload complete even during a continuous gesture.
    if (this.work && this.phase !== 'roots' && this.phase !== 'restoring') this.work.cancel()
    if (this.runner || this.paused || this.lost) return
    this.runner = Promise.resolve().then(() => this.drive()).finally(() => {
      this.runner = null
      if (this.requested && !this.closed && !this.paused && !this.lost) this.invalidate()
    })
  }
  async whenIdle() { while (this.runner) await this.runner; return this.phase }
  pause() { this.paused = true; if (this.work) this.work.cancel() }
  resume() { this.paused = false; this.invalidate() }
  async drive() {
    while (this.requested && !this.closed && !this.paused && !this.lost) {
      this.requested = false
      const work = new TerrainWork(), view = this.view, version = this.version
      this.work = work
      try {
        if (this.restore) {
          this.state('restoring')
          if (this.root) await this.publish(this.root, true, work, version, null)
          // The restored root covers any pose. A view-restricted detail cut
          // can only be restored at its owning view; otherwise refine the
          // latest view directly, as a stale GPU stage would be cancelled.
          if (this.display && this.displayVersion === version && this.version === version)
            await this.publish(this.display, false, work, version, this.displayError)
          work.check(); this.restore = false
        }
        if (!this.root) {
          this.state('roots')
          await this.converge(view, version, work, true)
        }
        if (this.requested || !this.root) continue
        this.state('refining')
        // Coherent intermediate cuts also cover a cold long-distance jump.
        const previous = this.displayCamera, camera = view.camera
        const jump = !previous || Math.abs(camera.longitude - previous.longitude) > 1 ||
          Math.abs(camera.latitude - previous.latitude) > 1 || Math.abs(camera.yaw - previous.yaw) > .5 ||
          Math.max(camera.range / previous.range, previous.range / camera.range) > 2
        const thresholds = this.display && !jump ? [view.threshold] :
          new Set([Math.max(.02, view.threshold), Math.max(.006, view.threshold), view.threshold])
        for (const threshold of thresholds) {
          work.check()
          const budget = {...view.budget}
          const available = this.nativeMeshBudget
          if (available) budget.meshBytes = Math.min(available, budget.meshBytes || available)
          if (budget.imageryAnchorSpan) budget.imageryAnchorSpan *= threshold / view.threshold
          const complete = await this.converge({...view, threshold, budget}, version, work, false)
          if (!complete) break
        }
        if (!this.requested && this.phase === 'refining') this.state('settled')
      } catch (error) {
        if (error.name !== 'AbortError') this.state(error.retryable ? 'limited' : 'failed', error)
      } finally { if (this.work === work) this.work = null }
    }
  }
  async exchange(work, request, rows = []) {
    work.check(); ++this.metrics.exchanges
    const inputs = rows.map(row => ({...row, source: this.source, key: identity(row), url: this.recordUrl(row)}))
    const priority = rows.length ? rows[0].priority : 0
    for (let attempt = 0; ; ++attempt) {
      try {
        const result = await work.wait(this.pipeline.exchangeCore(request, inputs, priority))
        this.latest = result.state
        return result
      } catch (error) {
        work.check()
        if (attempt >= 2 || !(error.status >= 500 || error.name === 'TimeoutError')) throw error
      }
    }
  }
  async discover(work, request, current, root, version) {
    const missing = new Map(), queue = new RequestQueue(), readyRoots = new Set()
    let serial = 0, capacity = false
    while (current.state.snapshotReady) {
      for (const row of current.requests) {
        if (root && row.kind !== 1) continue
        const key = identity(row), known = this.known.get(key)
        if (known) known.version = version
        if (row.status === 2) { capacity = true; continue }
        if (row.status !== 0 || row.failed) throw Error('Invalid terrain dependency ' + key)
        if (root && row.ready) readyRoots.add(key)
        if (row.inputPresent) continue
        const entry = missing.get(key)
        if (entry) { entry.priority = Math.max(entry.priority, row.priority); queue.update(entry) }
        else if (missing.size < this.maximumRequests) {
          const item = {...row, serial: ++serial, queueIndex: -1}
          missing.set(key, item); queue.add(item)
        }
      }
      if (current.requestsFinished || missing.size === this.maximumRequests) break
      current = await this.exchange(work, {...request, advance: false})
    }
    return {current, queue, capacity, rootsReady: readyRoots.size * 2 === this.rootFragments}
  }
  async converge(view, version, work, root) {
    const request = {threshold: view.threshold, requestBatches: 4, budget: root ? {...view.budget, topologyChanges: 0} : view.budget}
    // A discovery cursor fixes this batch of inputs. Delay topology and
    // priority updates until its last pair has reached the numeric core.
    const loading = {...request, budget: {...request.budget, topologyChanges: 0, priorityUpdates: 0}, discover: false}
    let stalled = false
    let current = await this.exchange(work, {...request, camera: view.camera})
    for (;;) {
      work.check()
      if (!current.state.valid) throw Error('Invalid numeric navigation state')
      const found = await this.discover(work, request, current, root, version)
      current = found.current
      let limited = found.capacity, submitted = false
      while (found.queue.length && !limited) {
        const rows = []
        while (found.queue.length && rows.length < Math.min(2, this.pipeline.maximumConcurrentRequests)) {
          const next = found.queue.peek(); found.queue.remove(next); rows.push(next)
        }
        const result = await this.exchange(work, found.queue.length ? loading : {...request, discover: false}, rows)
        this.metrics.requests += rows.length; submitted = true
        for (let i = 0; i < rows.length; ++i) {
          const status = result.statuses[i], row = rows[i]
          if (status === 2) limited = true
          else if (status !== 0) throw Error('Terrain codec rejected ' + identity(row) + ' with status ' + status)
          else if (row.kind === 2 && (this.known.has(identity(row)) || this.known.size < this.maximumTracked))
            this.known.set(identity(row), {row, version})
        }
        current = result
      }
      const state = current.state
      if (limited || state.capacityPending && state.pendingHeights && !state.heightsBuilt) {
        const evictions = []
        for (const item of this.known.values()) {
          if (item.version === version || !item.row.level) continue
          evictions.push({...item.row, node: true})
          // A pinned record remains eligible on a later view.
          item.version = version
          if (evictions.length === 32) break
        }
        if (evictions.length) {
          current = await this.exchange(work, {...request, evictions})
          current.evicted.forEach((status, index) => {
            if (!status) { this.known.delete(identity(evictions[index])); ++this.metrics.evictions }
          })
          continue
        }
        ++this.metrics.capacityStops
        this.state('limited', Object.assign(Error('Terrain storage capacity reached'), {code: 'core_capacity', retryable: true}))
        return false
      }
      // The root pass deliberately forbids topology changes. A finer cut
      // already being possible must never prevent the complete roots from drawing.
      const ready = root ? found.rootsReady && !state.pendingHeights && !state.pendingInputs :
        !state.workPending && (current.requestBatch && current.requestBatch.converged || state.capacityPending)
      if (!submitted && state.snapshotReady && ready) {
        const serial = this.releaseSerial
        const result = await this.exchange(work, {...request, advance: false, discover: false, capture: true})
        const capture = result.capture
        if (!capture && result.captureLimited && result.stats.captures >= 3) {
          // A superseded publication can already be on screen while navigation
          // still owns its predecessor. The renderer owns its own reference.
          if (this.display && this.displayVersion !== version) {
            this.display.release()
            this.display = null
            continue
          }
          if (serial !== this.releaseSerial) continue
          this.waitingForCapture = true; this.state('waiting-capture'); return false
        }
        if (!capture) {
          this.state('limited', Object.assign(Error('Complete terrain capture unavailable'), {code: 'core_capacity', retryable: true}))
          return false
        }
        try {
          work.check()
          if (!capture.draws.length || root && capture.draws.length !== this.rootFragments) throw Error('Incomplete terrain root coverage')
          this.preparedVersion = version
          // Every imagery-only publication of this capture must keep its
          // own precision, including while a finer numeric revision is busy.
          const achievedError = root ? null : result.state.feasibleThreshold
          await this.publish(capture, root, work, version, achievedError)
          work.check()
          const held = capture.retain()
          if (root) this.root = held
          else { if (this.display) this.display.release(); this.display = held; this.displayVersion = version; this.displayCamera = view.camera; this.displayError = achievedError }
          ++this.metrics.captures
        } finally { capture.release() }
        return true
      }
      // No elapsed-time polling. Each turn consumes bounded native work or a
      // new revision after supplying records. A blocked frontier keeps the
      // last published cut and resumes on an explicit change/retry.
      // Discovery can enqueue reconstruction for a locally declared terminal
      // record after step() took its snapshot. Let the core consume that work
      // once before parking a frontier without any network demand.
      const unchanged = !submitted && state.snapshotReady && !state.workPending && !state.topologyChanges &&
        !state.inputChanges && !state.heightsBuilt && current.requestBatch && !current.requestBatch.converged
      if (unchanged && stalled) { this.state('waiting'); return false }
      stalled = Boolean(unchanged)
      current = await this.exchange(work, request)
    }
  }
  async destroy() {
    this.closed = true; this.requested = false; this.unsubscribe(); this.unsubscribeCapture()
    if (this.work) this.work.cancel()
    await this.whenIdle()
    if (this.display) this.display.release()
    if (this.root) this.root.release()
    this.root = this.display = null; this.known.clear()
  }
}

module.exports = {TerrainNavigation, TerrainWork}
