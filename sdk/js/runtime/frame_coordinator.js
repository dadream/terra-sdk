const { TimingSeries, monotonicNow } = require('../diagnostics/timing')
const displayPhases = ['animation', 'input']

// One display clock: animation -> input -> GPU submission -> notification.
// Background continuations use a separate bounded task queue. Display delivery
// is not a prerequisite for model preparation, uploads or completion receipts.
// Enqueuing work during either clock never recursively executes that phase.
class FrameCoordinator {
  constructor(options) {
    this.options = options
    this.now = options.now || monotonicNow
    this.setTask = options.setTask || ((callback, delay) => setTimeout(callback, delay))
    this.clearTask = options.clearTask || (handle => clearTimeout(handle))
    this.actors = { animation: new Map(), input: new Map() }
    this.work = new Map()
    this.nextId = 0
    this.frameHandle = null
    this.taskHandle = null
    this.pendingRender = false
    this.running = false
    this.paused = false
    this.destroyed = false
    this.pendingCameraAt = null
    this.pendingInputAt = this.pendingReceivedAt = null
    this.lastSubmittedAt = null
    this.lastDisplayTime = null
    this.lastSubmitMs = Infinity
    this.continuous = false
    this.metrics = {}
    for (const name of ['animation', 'input', 'queue', 'frameWait', 'submit', 'notify', 'frame', 'continuousInterval', 'cameraToSubmit', 'inputToSubmit', 'receivedToSubmit', 'inputToApply', 'workQueue', 'workTask']) {
      this.metrics[name] = new TimingSeries()
    }
  }

  request(phase, callback, inputTime) {
    if (!this.actors[phase]) throw new Error('Unknown frame phase: ' + phase)
    if (this.destroyed) return null
    const id = ++this.nextId
    this.actors[phase].set(id, { callback, queuedAt: this.now() })
    this.schedule()
    if (phase === 'input') this.submitInputPreview(inputTime)
    return id
  }

  cancel(id) {
    for (const phase of Object.values(this.actors)) phase.delete(id)
  }

  markCamera() {
    if (!this.paused && !this.destroyed && this.pendingCameraAt === null) this.pendingCameraAt = this.now()
  }

  markInput(timestamp, received) {
    const now = this.now()
    if (this.paused || this.destroyed || !Number.isFinite(timestamp) || timestamp < 0 || timestamp > now) return
    this.metrics.inputToApply.record(now - timestamp)
    // Pair both clocks with the same input even across a missed draw.
    if (this.pendingInputAt === null || timestamp < this.pendingInputAt) {
      this.pendingInputAt = timestamp
      this.pendingReceivedAt = Number.isFinite(received) && received >= timestamp && received <= now ? received : null
    }
  }

  invalidate() {
    if (this.destroyed) return
    this.pendingRender = true
    this.schedule()
  }

  hasPendingPresentation() {
    return this.pendingRender || this.actors.input.size > 0 || this.actors.animation.size > 0
  }

  submitCameraPreview(residentSurface = null) {
    const frame = this.frameHandle
    const ready = residentSurface ? 'residentQueued' : 'previewQueued'
    if (!frame || this.running || frame[ready] || !this.options.displayTime ||
        !(this.lastSubmitMs <= this.options.cameraPreviewBudgetMs)) return
    // An external animation callback may set a camera just after our rAF.
    // Coalesce synchronous setters and give that camera one early submission
    // per outstanding host frame. Animation and input actors retain rAF order.
    frame[ready] = true
    Promise.resolve().then(() => {
      if (this.frameHandle !== frame || !this.pendingRender ||
          this.actors.animation.size || this.actors.input.size || residentSurface && !residentSurface()) return
      // Camera changes retain normal display order. A ready cut on the
      // same geometry can use the remainder of the current display budget.
      const displayTime = this.options.displayTime()
      const interval = this.lastDisplayTime === null ? Infinity : displayTime - this.lastDisplayTime
      const elapsed = this.now() - displayTime
      const sameDisplay = residentSurface && interval === 0
      const budget = sameDisplay ? this.options.cameraPreviewBudgetMs :
        Math.min(this.options.cameraPreviewBudgetMs, interval)
      if (Number.isFinite(displayTime) && (interval > 0 || sameDisplay) &&
          elapsed >= 0 && elapsed + this.lastSubmitMs <= budget)
        this.tick()
    })
  }

  submitInputPreview(inputTime) {
    const frame = this.frameHandle
    if (!frame || this.running || frame.inputQueued || !this.options.displayTime ||
        !(this.lastSubmitMs <= this.options.cameraPreviewBudgetMs)) return
    // Coalesce synchronous pointer/wheel events in the current turn and submit
    // immediately on a fresh display frame instead of bouncing to the next rAF.
    frame.inputQueued = true
    Promise.resolve().then(() => {
      frame.inputQueued = false
      if (this.frameHandle !== frame || this.paused || this.destroyed || this.running ||
          !this.actors.input.size || this.actors.animation.size) return
      const displayTime = this.options.displayTime()
      const interval = this.lastDisplayTime === null ? Infinity : displayTime - this.lastDisplayTime
      // A browser event can arrive just after a background redraw. Spend
      // spare submission credit once, without accelerating inertia or rAF.
      // A terrain handoff can cost more than a camera-only draw. While
      // the pointer is moving, price the second submission with the last
      // input turn (including camera work). Expire it after three 60 Hz frames.
      const now = this.now()
      const estimate = now - this.inputFinishedAt <= 50 ? this.inputCost : this.lastSubmitMs
      const same = interval === 0 && Number.isFinite(inputTime) &&
        inputTime <= now && this.lastInputDisplay !== displayTime &&
        this.lastSubmitMs + estimate <= this.options.cameraPreviewBudgetMs
      if (Number.isFinite(displayTime) && (interval > 0 || same)) {
        this.lastInputDisplay = displayTime
        frame.previewDisplayTime = displayTime
        this.tick()
      }
    })
  }

  enqueueWork(key, callback, delay = 0) {
    if (this.destroyed) return
    if (!Number.isFinite(delay) || delay < 0) throw new Error('Invalid background work delay')
    const now = this.now()
    const previous = this.work.get(key)
    this.work.set(key, { callback, queuedAt: previous ? previous.queuedAt : now,
      dueAt: previous ? Math.min(previous.dueAt, now + delay) : now + delay })
    this.scheduleWork()
  }

  cancelWork(key) {
    this.work.delete(key)
    this.scheduleWork()
  }

  schedule() {
    if (this.destroyed || this.paused || this.running || this.frameHandle !== null) return
    // Token also rejects a host callback that arrives after cancellation.
    const token = { queuedAt: this.now() }
    this.frameHandle = token
    token.handle = this.options.requestFrame(() => {
      if (this.frameHandle !== token) return
      this.frameHandle = null
      if (!this.hasPendingPresentation()) return
      if (!this.actors.input.size && token.previewDisplayTime !== undefined && this.options.displayTime &&
          this.options.displayTime() === token.previewDisplayTime) {
        this.schedule()
        return
      }
      this.metrics.frameWait.record(this.now() - token.queuedAt)
      this.tick()
    })
  }

  invoke(callback, timestamp, deadline) {
    try { return callback(timestamp, deadline) }
    catch (error) {
      if (this.options.onError) this.options.onError(error)
      else throw error
    }
  }

  tick() {
    if (this.destroyed || this.paused) return
    this.running = true
    const startedAt = this.now()
    try {
      for (const phase of displayPhases) {
        const pending = this.actors[phase]
        if (!pending.size) continue
        const started = this.now()
        const jobs = Array.from(pending)
        for (const [id, job] of jobs) {
          if (this.destroyed || this.paused) return
          if (!pending.delete(id)) continue
          this.metrics.queue.record(this.now() - job.queuedAt)
          this.invoke(job.callback, startedAt)
        }
        if (jobs.length) this.metrics[phase].record(this.now() - started)
      }
      if (this.destroyed || this.paused) return
      if (this.pendingRender) {
        this.pendingRender = false
        const submittedAt = this.now()
        const cameraAt = this.pendingCameraAt
        const submitted = this.invoke(this.options.render, startedAt)
        const elapsed = this.now() - submittedAt
        this.metrics.submit.record(elapsed)
        if (submitted === true) {
          if (this.options.onFrameSubmitted) this.options.onFrameSubmitted(submittedAt + elapsed - startedAt)
          // Price a camera preview with the most recent successful draw.
          this.lastSubmitMs = elapsed
          if (this.continuous && this.lastSubmittedAt !== null) {
            this.metrics.continuousInterval.record(submittedAt - this.lastSubmittedAt)
          }
          this.lastSubmittedAt = submittedAt
          if (this.options.displayTime) this.lastDisplayTime = this.options.displayTime()
          if (this.pendingInputAt !== null) {
            this.inputFinishedAt = submittedAt + elapsed
            this.inputCost = this.inputFinishedAt - startedAt
            const end = this.now()
            this.metrics.inputToSubmit.record(end - this.pendingInputAt)
            if (this.pendingReceivedAt !== null) this.metrics.receivedToSubmit.record(end - this.pendingReceivedAt)
            this.pendingInputAt = this.pendingReceivedAt = null
          }
          if (cameraAt !== null) {
            this.metrics.cameraToSubmit.record(this.now() - cameraAt)
            this.pendingCameraAt = null
          }
        }
        if (!this.destroyed && !this.paused && this.options.notify) {
          const notifyAt = this.now()
          this.invoke(this.options.notify, startedAt)
          this.metrics.notify.record(this.now() - notifyAt)
        }
      }
    } finally {
      this.metrics.frame.record(this.now() - startedAt)
      this.running = false
      this.continuous = this.hasPendingPresentation()
      if (this.continuous) this.schedule()
      this.scheduleWork()
    }
  }

  scheduleWork() {
    if (this.working || this.paused || this.destroyed) return
    let dueAt = Infinity
    for (const job of this.work.values()) dueAt = Math.min(dueAt, job.dueAt)
    if (this.taskHandle && this.taskHandle.dueAt === dueAt) return
    if (this.taskHandle) this.clearTask(this.taskHandle.handle)
    this.taskHandle = null
    if (!this.work.size) return
    const token = {dueAt}
    this.taskHandle = token
    token.handle = this.setTask(() => {
      if (this.taskHandle !== token) return
      this.taskHandle = null
      if (this.paused || this.destroyed) return
      this.working = true
      const started = this.now()
      const jobs = Array.from(this.work).filter(([, job]) => job.dueAt <= started)
        .sort((a, b) => a[1].dueAt - b[1].dueAt)
      try {
        // At most one invocation of each captured key, with a 4ms host slice.
        // New/replaced continuations belong to another task, never this loop.
        for (const [key, job] of jobs) {
          if (this.paused || this.destroyed) break
          if (this.work.get(key) !== job) continue
          this.work.delete(key)
          this.metrics.workQueue.record(this.now() - job.queuedAt)
          const workStarted = this.now()
          this.invoke(job.callback, workStarted, started + 4)
          this.metrics.workTask.record(this.now() - workStarted)
          if (this.now() - started >= 4) break
        }
      } finally {
        this.working = false
        this.scheduleWork()
      }
    }, Math.max(0, dueAt - this.now()))
  }

  setPaused(paused) {
    this.paused = Boolean(paused)
    this.inputFinishedAt = undefined
    this.lastSubmittedAt = null
    this.pendingCameraAt = null
    this.pendingInputAt = this.pendingReceivedAt = null
    this.continuous = false
    if (this.paused) {
      if (this.frameHandle !== null) this.options.cancelFrame(this.frameHandle.handle)
      this.frameHandle = null
      if (this.taskHandle) this.clearTask(this.taskHandle.handle)
      this.taskHandle = null
    } else {
      if (this.hasPendingPresentation()) this.schedule()
      this.scheduleWork()
    }
  }

  pendingState() {
    return { displayClock: this.options.displayClock || 'custom',
      pendingAnimations: this.actors.animation.size, pendingInputs: this.actors.input.size,
      pendingWork: this.work.size, pendingRender: this.pendingRender }
  }

  snapshot(exact = false) {
    const result = this.pendingState()
    const now = this.now()
    for (const [name, series] of Object.entries(this.metrics)) result[name] = series.snapshot(now, exact)
    return result
  }

  resetMetrics() {
    for (const series of Object.values(this.metrics)) series.reset()
    this.lastSubmittedAt = null
    this.pendingCameraAt = null
    this.pendingInputAt = this.pendingReceivedAt = null
    this.continuous = false
  }

  destroy() {
    this.setPaused(true)
    this.destroyed = true
    this.pendingRender = false
    this.work.clear()
    for (const phase of Object.values(this.actors)) phase.clear()
  }
}

module.exports = { FrameCoordinator }
