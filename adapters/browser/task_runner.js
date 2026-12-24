'use strict'

const {TaskRunner} = require('../../sdk/js/runtime/task_runner')

const {createBrowserTaskTimers} = require('./task_timers')

// Two public camera previews within three 60 Hz periods can come from an
// application driving the camera directly, outside a gesture or flyTo.
const PREVIEW_GAP_MS = 50
const MOTION_TURNS_PER_FRAME = 4

class BrowserTaskRunner extends TaskRunner {
  setPresentationDemand(pending) {
    this.presentationPending = pending
  }

  noteImagerySwitch() {
    if (this.platform.idleWorkBudgetMs !== undefined && !this.workPriority && !this.isPreviewActive())
      this.paceIdle = true
  }

  noteCameraPreview() {
    this.paceIdle = false
    if (this.workPriority || !this.platform.displayTime) return
    const now = this.nowMs()
    if (now - this.lastPreview <= PREVIEW_GAP_MS) this.previewUntil = now + PREVIEW_GAP_MS
    this.lastPreview = now
  }

  cameraPreviewDeadline() { return this.previewUntil }

  isPreviewActive() {
    return this.previewUntil !== undefined && this.nowMs() < this.previewUntil
  }

  currentWorkFrame(moving = this.workPriority || this.isPreviewActive()) {
    const paced = moving || this.paceIdle
    const frame = paced && !this.destroyed && this.platform.displayTime && this.platform.displayTime()
    if (!Number.isFinite(frame)) return null
    if (this.workFrame !== frame) {
      this.workFrame = frame
      if (this.suspendedWorkFrame !== frame) this.suspendedWorkFrame = undefined
      this.frameWorkMs = 0
      this.frameForegroundMs = 0
      this.frameTurns = 0
    }
    return frame
  }

  recordForegroundWork(ms) {
    if (this.platform.frameWorkBudgetMs !== undefined && this.currentWorkFrame() !== null)
      this.frameForegroundMs += ms
  }

  runUploadValidation(validate) {
    if (this.destroyed || this.running) return
    const frame = this.currentWorkFrame(), total = this.platform.frameWorkBudgetMs ?? Infinity
    if (frame !== null && this.frameForegroundMs + this.frameWorkMs + this.maximumSliceMs > total) return
    const started = this.nowMs()
    this.running = true
    try { validate() }
    finally {
      const elapsed = this.nowMs() - started
      this.recordAtomic(elapsed, this.workPriority || this.isPreviewActive() ? 'interactive-validation' : 'upload-validation')
      if (frame !== null) this.frameWorkMs += elapsed
      this.running = false
      this.wake()
    }
  }

  turn() {
    const preview = !this.workPriority && this.isPreviewActive()
    const moving = this.workPriority || preview
    const frame = this.currentWorkFrame(moving)
    // A full idle slice can span the point at which the browser needs to
    // finish incremental marking. Give it a task boundary during bulk loads.
    // Nested setTimeout is clamped, so keep the portable fallback unchanged.
    if (frame === null) return super.turn(this.platform.loadingSliceMs)
    const total = this.platform.frameWorkBudgetMs ?? Infinity
    const start = this.nowMs()
    // The host may already have spent time on the display frame before any
    // SDK callback runs. Reserve the closing part of an active frame for
    // presentation even when our own callbacks have unused work credit.
    const reserve = this.suspendedWorkFrame !== frame && (!this.presentationPending || this.presentationPending())
    const elapsed = reserve ? Math.max(0, start - frame) : 0
    const allowance = moving ? this.maximumSliceMs : this.platform.idleWorkBudgetMs
    const credit = Math.min(allowance, total - this.frameForegroundMs) - this.frameWorkMs
    const remaining = Math.min(credit, total - elapsed)
    // Short Worker replies can repeatedly wake the renderer during a preview
    // or flight. Returning to idle releases the turn limit immediately.
    const boundedTurns = preview || this.flightTransit
    if (remaining <= 0 || boundedTurns && this.frameTurns >= MOTION_TURNS_PER_FRAME) {
      // Several individually short postTask turns can otherwise fill a single
      // interaction frame. A bounded timer also lets a suspended RAF drain.
      this.resumeFrame = this.platform.scheduleFrame(() => this.resumeBackground())
      this.timer = this.platform.setTimer(() => this.resumeBackground(frame), 50)
      return
    }
    ++this.frameTurns
    try { super.turn(Math.min(this.maximumSliceMs, remaining)) }
    finally { this.frameWorkMs += this.nowMs() - start }
  }

  resumeBackground(suspendedFrame) {
    if (this.resumeFrame === undefined) return
    this.platform.cancelFrame(this.resumeFrame)
    this.platform.clearTimer(this.timer)
    this.resumeFrame = undefined
    this.timer = null
    // Only the timeout for an unchanged frame refills its budget. A draw
    // callback can already have charged the new display frame before resume.
    if (Number.isFinite(suspendedFrame) && suspendedFrame === this.workFrame) {
      this.suspendedWorkFrame = suspendedFrame
      this.workFrame = undefined
    }
    this.wake()
  }

  setInteractionActive(active, flying = false) {
    this.flightTransit = active && flying
    if (active) this.paceIdle = false
    this.lastPreview = this.previewUntil = undefined
    if (!active) this.suspendedWorkFrame = undefined
    super.setInteractionActive(active)
    if (!active) this.resumeBackground()
  }

  destroy() {
    this.setInteractionActive(false)
    return super.destroy()
  }
}

function createBrowserTaskRunner(canvas, options = {}) {
  const view = canvas && canvas.ownerDocument && canvas.ownerDocument.defaultView
  if (!view || !view.performance || typeof view.performance.now !== 'function' ||
      typeof view.requestAnimationFrame !== 'function' || typeof view.cancelAnimationFrame !== 'function' ||
      typeof view.setTimeout !== 'function' || typeof view.clearTimeout !== 'function')
    throw Error('Browser TaskRunner requires the canvas owning window and its clock')
  // Keep native receivers in their owning realm, including iframe canvases.
  const timeline = canvas.ownerDocument.timeline
  const {frameWorkBudgetMs, idleWorkBudgetMs, ...limits} = options
  return new BrowserTaskRunner({
    nowMs: () => view.performance.now(),
    displayTime: timeline ? () => timeline.currentTime : null,
    loadingSliceMs: frameWorkBudgetMs && typeof view.scheduler?.postTask === 'function' && view.AbortController
      ? Math.min(limits.maximumSliceMs ?? 2.5, .8) : undefined,
    scheduleFrame: callback => view.requestAnimationFrame(callback),
    cancelFrame: handle => view.cancelAnimationFrame(handle),
    frameWorkBudgetMs, idleWorkBudgetMs,
    ...createBrowserTaskTimers(view)
  }, {maximumSteps:1024, ...limits})
}

module.exports = {createBrowserTaskRunner}
