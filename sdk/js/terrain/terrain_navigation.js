'use strict'

const {captureDraws} = require('./capture_draws')

const {abortError} = require('../transport/hal_response')
const {RequestQueue} = require('../runtime/request_queue')

const INTERMEDIATE_TERRAIN_THRESHOLD = .006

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

// Include every camera field consumed by the numeric core.
function sameCamera(a, b) {
  // A zoom followed by its reciprocal can change range by one floating-point
  // rounding unit. The request still uses the actual incoming camera below.
  const sameRange = Math.abs(a.range - b.range) <= Number.EPSILON * Math.max(a.range, b.range)
  return a.longitude === b.longitude && a.latitude === b.latitude && a.targetHeight === b.targetHeight &&
    a.yaw === b.yaw && sameRange && a.tilt === b.tilt && a.model === b.model && a.verticalFov === b.verticalFov &&
    a.width === b.width && a.height === b.height
}

const identity = ({kind, level, id}) => `${kind}/${level}/${id[0]}/${id[1]}/${id[2]}`

function recordHash(level, id) {
  // Keep the Map key within the signed small-integer range on the Web.
  const hash = Math.imul(level, 0x9e3779b1) ^ Math.imul(id[0], 0x85ebca77) ^
    Math.imul(id[1], 0xc2b2ae3d) ^ Math.imul(id[2], 0x27d4eb2f)
  return hash >> 1
}

// Most cursor rows already have inputs. Check their exact coordinates without
// constructing a request key, and retain insertion order for eviction.
class KnownTerrainRecords {
  constructor() { this.buckets = new Map(); this.ordered = new Set() }
  get size() { return this.ordered.size }
  values() { return this.ordered.values() }
  clear() { this.buckets.clear(); this.ordered.clear() }
  find({level, id}) {
    const bucket = this.buckets.get(recordHash(level, id))
    if (!bucket) return null
    for (let i = 0; i < bucket.length; ++i) {
      const entry = bucket[i]
      const row = entry.row, other = row.id
      if (row.level === level && other[0] === id[0] && other[1] === id[1] && other[2] === id[2]) return entry
    }
    return null
  }
  track(row, version, maximum) {
    const known = this.find(row)
    if (known) { known.row = row; known.version = version; return }
    if (this.size >= maximum) return
    const hash = recordHash(row.level, row.id), entry = {row, version}
    const bucket = this.buckets.get(hash)
    if (bucket) bucket.push(entry)
    else this.buckets.set(hash, [entry])
    this.ordered.add(entry)
  }
  delete(row) {
    const entry = this.find(row)
    if (!entry) return
    const hash = recordHash(row.level, row.id), bucket = this.buckets.get(hash)
    bucket.splice(bucket.indexOf(entry), 1)
    if (!bucket.length) this.buckets.delete(hash)
    this.ordered.delete(entry)
  }
}

// The numeric revision owns its discovery cursor. Finish or deliberately
// truncate that cursor before submitting inputs, which advances the revision.
// Camera events overwrite one pending view; a stable scene owns no timer.
class TerrainNavigation {
  constructor({pipeline, source, recordUrl, publish, onState = () => {}, maximumRequests = 1024,
    maximumTracked = 4096, rootFragments = 16, createRecordReader = null, prioritizeInitialPrecision = false}) {
    if (!pipeline || !source || typeof recordUrl !== 'function' || typeof publish !== 'function' ||
        !Number.isInteger(maximumRequests) || maximumRequests < 2 || maximumRequests > 8192 ||
        !Number.isInteger(maximumTracked) || maximumTracked < maximumRequests || maximumTracked > 65536)
      throw Error('Invalid terrain navigation options')
    Object.assign(this, {pipeline, source, recordUrl, publish, onState, maximumRequests, maximumTracked, rootFragments,
      createRecordReader, prioritizeInitialPrecision})
    this.version = 0; this.requested = false; this.paused = false; this.closed = false; this.lost = false
    this.runner = null; this.work = null; this.root = null; this.display = null; this.restore = false
    this.recentViews = []
    this.known = new KnownTerrainRecords(); this.phase = 'idle'; this.error = null
    this.metrics = {requests: 0, exchanges: 0, captures: 0, capacityStops: 0, evictions: 0}
    this.releaseSerial = 0; this.waitingForCapture = false
    this.unsubscribeCapture = pipeline.core.onCaptureRelease(() => {
      ++this.releaseSerial
      if (this.waitingForCapture) { this.waitingForCapture = false; this.invalidate() }
    })
    this.unsubscribe = pipeline.onSurfaceChange(event => {
      if (event === 'lost') {
        this.recentViews.length = 0; this.lost = true; this.restore = true
        if (this.view) this.view.reuseDetailCut = false
        if (this.work) this.work.cancel()
      }
      if (event === 'restored') { this.lost = false; this.invalidate() }
    })
  }
  state(phase, error = null) {
    this.phase = phase; this.error = error
    this.onState({phase, error, version: this.version})
  }
  setView(camera, threshold, budget = {}, preparedLanding = false, reuseDetailCut = false, coveredPreview = false,
    rememberView = true, overviewCamera = null) {
    if (this.closed || !camera || !Number.isFinite(threshold) || threshold <= 0) throw Error('Invalid terrain view')
    this.view = {camera: {...camera}, threshold, budget: {...budget}, preparedLanding, reuseDetailCut, coveredPreview, rememberView, overviewCamera}
    ++this.version
    this.invalidate()
  }
  findResidentView(camera, threshold) {
    if (this.closed || this.lost || !this.root) return null
    const required = Math.fround(threshold)
    return this.recentViews.find(entry => sameCamera(camera, entry.camera) &&
      entry.threshold <= required && entry.evictions === this.metrics.evictions)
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
        let overviewReady = false
        if (view.overviewCamera) {
          const threshold = Math.max(view.threshold, .002)
          const budget = {...view.budget}
          if (this.nativeMeshBudget) budget.meshBytes = Math.min(this.nativeMeshBudget,budget.meshBytes || this.nativeMeshBudget)
          if (budget.imageryAnchorSpan) budget.imageryAnchorSpan *= threshold / view.threshold *
            Math.tan(view.overviewCamera.verticalFov/2) / Math.tan(view.camera.verticalFov/2)
          try {
            overviewReady = await this.converge({...view,camera:view.overviewCamera,threshold,budget},
              version,work,false,false,view.overviewCamera) === true
          } catch (error) {
            work.check()
            if (error.name === 'AbortError') throw error
            this.metrics.overviewFailures = (this.metrics.overviewFailures || 0) + 1
          }
          work.check()
          if (!overviewReady && this.phase !== 'refining') this.state('refining')
        }
        // Coherent intermediate cuts also cover a cold long-distance jump.
        const previous = this.displayCamera, camera = view.camera
        const jump = !previous || Math.abs(camera.longitude - previous.longitude) > 1 ||
          Math.abs(camera.latitude - previous.latitude) > 1 || Math.abs(camera.yaw - previous.yaw) > .5 ||
          Math.max(camera.range / previous.range, previous.range / camera.range) > 2
        // Remember two settled viewpoints across a return flight. Only the
        // camera and achieved precision survive; reconstruct under today's
        // budgets and retain the permanent roots throughout.
        const returning = this.findResidentView(camera, view.threshold)
        const residentOnly = Boolean(returning)
        // A compatible GPU projection may outlive navigation's numerical
        // capture lease. Validate the final cut directly in that case, too:
        // a new coarse overview would hide the already displayed detail.
        const direct = overviewReady || view.preparedLanding || this.prioritizeInitialPrecision && !previous ||
          view.reuseDetailCut || this.display && !jump || residentOnly
        const coarseThreshold = view.coveredPreview ? INTERMEDIATE_TERRAIN_THRESHOLD : .02
        const thresholds = direct ? [view.threshold] : new Set([Math.max(coarseThreshold, view.threshold),
          Math.max(INTERMEDIATE_TERRAIN_THRESHOLD, view.threshold), view.threshold])
        for (const threshold of thresholds) {
          work.check()
          const budget = {...view.budget}
          const available = this.nativeMeshBudget
          if (available) budget.meshBytes = Math.min(available, budget.meshBytes || available)
          if (budget.imageryAnchorSpan) budget.imageryAnchorSpan *= threshold / view.threshold
          const complete = await this.converge({...view, threshold, budget}, version, work, false, residentOnly)
          if (complete === 'needs-input') {
            work.check()
            this.recentViews = this.recentViews.filter(entry => entry !== returning)
            this.requested = true
            break
          }
          // A warm local gesture keeps the finer displayed world surface
          // instead of presenting an inferior coarse numerical capture.
          // Do not remember or claim a presentation for that capture.
          if (complete === 'projected') break
          if (!complete) break
          if (view.rememberView && threshold === view.threshold && this.version === version &&
              this.displayError <= Math.fround(threshold)) {
            this.recentViews = this.recentViews.filter(entry => !sameCamera(camera, entry.camera))
            this.recentViews.unshift({camera, threshold: this.displayError, evictions: this.metrics.evictions})
            this.recentViews.length = Math.min(this.recentViews.length, 2)
          }
        }
        if (!this.requested && this.phase === 'refining') this.state('settled')
      } catch (error) {
        if (error.name !== 'AbortError') this.state(error.retryable ? 'limited' : 'failed', error)
      } finally { if (this.work === work) this.work = null }
    }
  }
  takePair(queue) {
    const rows = []
    while (queue.length && rows.length < Math.min(2, this.pipeline.maximumConcurrentRequests)) {
      const row = queue.peek()
      queue.remove(row)
      rows.push(row)
    }
    return rows
  }
  inputJob(request, rows, deferAdvance = false) {
    const inputs = rows.map(row => ({...row, source: this.source, url: this.recordUrl(row)}))
    const priority = rows.length ? rows[0].priority : 0
    return this.pipeline.exchangeCore(request, inputs, priority, deferAdvance)
  }
  async exchange(work, request, rows = [], prepared = null, onRetry = null) {
    work.check(); ++this.metrics.exchanges
    for (let attempt = 0; ; ++attempt) {
      try {
        const job = prepared || this.inputJob(request, rows)
        if (prepared) { prepared.advance(); prepared = null }
        const result = await work.wait(job)
        this.latest = result.state
        return result
      } catch (error) {
        work.check()
        if (attempt >= 2 || !(error.status >= 500 || error.name === 'TimeoutError')) throw error
        if (onRetry) onRetry()
      }
    }
  }
  async discover(work, request, current, root, version) {
    const missing = new Map(), queue = new RequestQueue(), readyRoots = new Set()
    let serial = 0, capacity = false
    let borrowed = false
    const consider = row => {
      if (root && row.kind !== 1) return
      const known = row.kind === 2 && this.known.find(row)
      if (known) known.version = version
      if (row.status === 2) { capacity = true; return }
      if (row.status !== 0 || row.failed) throw Error('Invalid terrain dependency ' + identity(row))
      if (root && row.ready) readyRoots.add(identity(row))
      if (row.inputPresent) return
      const key = identity(row)
      const entry = missing.get(key)
      if (entry) { entry.priority = Math.max(entry.priority, row.priority); queue.update(entry) }
      else if (missing.size < this.maximumRequests) {
        const item = {...row, id: borrowed ? row.id.slice() : row.id, key, serial: ++serial, queueIndex: -1}
        missing.set(key, item); queue.add(item)
      }
    }
    while (current.state.snapshotReady) {
      const requests = current.requests
      borrowed = typeof requests.visitBorrowedRows === 'function'
      if (borrowed) requests.visitBorrowedRows(consider)
      else for (const row of requests) consider(row)
      if (current.requestsFinished || missing.size === this.maximumRequests) break
      current = await this.exchange(work, {...request, advance: false})
    }
    return {current, queue, capacity, rootsReady: readyRoots.size * 2 === this.rootFragments}
  }
  async converge(view, version, work, root, residentOnly = false, overviewCamera = null) {
    const request = {threshold: view.threshold, requestBatches: 4, advanceToSnapshot: !root, combineResidentCheckpoints: residentOnly,
      budget: root ? {...view.budget, topologyChanges: 0} : view.budget}
    // A discovery cursor fixes this batch of inputs. Delay topology and
    // priority updates until its last pair has reached the numeric core.
    const loading = {...request, budget: {...request.budget, topologyChanges: 0, priorityUpdates: 0}, discover: false}
    let stalled = false, capacityStalled = false
    let current = await this.exchange(work, {...request, camera: view.camera})
    for (;;) {
      work.check()
      if (!current.state.valid) throw Error('Invalid numeric navigation state')
      const found = await this.discover(work, request, current, root, version)
      current = found.current
      // A remembered destination can still lose inputs independently of the
      // last display. Restore progressive coverage before waiting for I/O.
      if (residentOnly && (found.queue.length || found.capacity || current.state.capacityPending)) return 'needs-input'
      let limited = found.capacity, submitted = false
      const finalPair = {...request, discover: false}
      const reader = this.createRecordReader && this.createRecordReader(this, work, found.queue, loading, finalPair)
      try {
        while (!limited) {
          const rows = reader ? reader.take() : this.takePair(found.queue)
          if (!rows.length) break
          const result = reader ? await reader.exchange(rows) :
            await this.exchange(work, found.queue.length ? loading : finalPair, rows)
          this.metrics.requests += rows.length; submitted = true
          for (let i = 0; i < rows.length; ++i) {
            const status = result.statuses[i], row = rows[i]
            if (status === 2) limited = true
            else if (status !== 0) throw Error('Terrain codec rejected ' + row.key + ' with status ' + status)
            else if (row.kind === 2) this.known.track(row, version, this.maximumTracked)
          }
          current = result
        }
      } finally { if (reader) reader.cancel() }
      const state = current.state
      // A native frontier can remain workPending when its bounded storage
      // prevents the next split, even with no record or height work left.
      // Require two consecutive no-progress exchanges, not elapsed time.
      const blocked = !submitted && state.snapshotReady && state.workPending && state.capacityPending &&
        !state.topologyChanges && !state.priorityUpdates && !state.pendingPriorities &&
        !state.heightOperations && !state.heightsBuilt && !state.inputChanges &&
        !state.pendingHeights && !state.pendingInputs
      const exhausted = blocked && capacityStalled
      capacityStalled = blocked
      if (limited || state.capacityPending && state.pendingHeights && !state.heightsBuilt || exhausted) {
        const evictions = []
        for (const item of this.known.values()) {
          if (item.version === version || !item.row.level) continue
          evictions.push({...item.row, node: true})
          // A pinned record remains eligible on a later view.
          item.version = version
          if (evictions.length === 32) break
        }
        if (evictions.length) {
          capacityStalled = false
          current = await this.exchange(work, {...request, evictions})
          current.evicted.forEach((status, index) => {
            if (!status) { this.known.delete(evictions[index]); ++this.metrics.evictions }
          })
          continue
        }
        ++this.metrics.capacityStops
        this.state('limited', Object.assign(Error(exhausted ?
          'Terrain selection blocked by storage capacity (' + state.nodeCount + ' nodes)' :
          'Terrain storage capacity reached'), {code: 'core_capacity', retryable: true}))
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
          const count = captureDraws(capture).length
          if (!count || root && count !== this.rootFragments) throw Error('Incomplete terrain root coverage')
          this.preparedVersion = version
          // Every imagery-only publication of this capture must keep its
          // own precision, including while a finer numeric revision is busy.
          const achievedError = root ? null : result.state.feasibleThreshold
          const presented=await this.publish(capture, root, work, version, achievedError, overviewCamera)
          work.check()
          if(presented===false&&!root)return 'projected'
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
    this.root = this.display = null; this.known.clear(); this.recentViews.length = 0
  }
}

module.exports = {TerrainNavigation, TerrainWork, INTERMEDIATE_TERRAIN_THRESHOLD}
