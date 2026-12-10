'use strict'

const GROUP_DRAW_QUIET_MS = 34
const ACTIVE_DRAW_QUIET_MS = 6
const DISPLAY_END_GUARD_MS = 1.25
const INITIAL_FRAME_PERIOD_MS = 1000 / 60

// The fence has already completed. If shutdown closes the scheduler before
// this check runs, validate once here so the physical batch can still drain.
async function validateFencedUpload(tasks, check) {
  let started = false
  try {
    return await tasks.runBackground((function* () {
      started = true
      return check()
    })()).promise
  } catch (error) {
    if (started) throw error
    return check()
  }
}
// The upload's receipt covers earlier commands. If terrain was submitted
// afterwards, use one empty receipt from the same bounded completion pool.
// A wall-clock timeout cannot make a pending draw safe for getError().
async function validateAfterDraw(tasks, hal, check, version, epoch, interruptedGroup, quietGroup = true) {
  // The caller has already received the upload fence. During endpoint
  // preparation, a moving camera keeps replacing its draw fence. Waiting
  // for each replacement can leave the completed upload unpublished.
  if (tasks.landingPreparation && !interruptedGroup) return validateFencedUpload(tasks, check)
  const initialBlendEnd = hal.blendEnd, drainVersion = hal.drainVersion
  let probe = null, checked, waitForQuiet, probeDuringMotion = false
  let displayObserver = null, observedDisplayStart, probeDisplayStart
  let displayPeriod = INITIAL_FRAME_PERIOD_MS
  function active() {
    return !checked && !tasks.destroyed && !hal.lost && hal.epoch === epoch && hal.drainVersion === drainVersion
  }
  function validate() {
    if (!checked) {
      try { checked = {result:check()} }
      catch (error) { checked = {error} }
    }
    return checked
  }
  function discard() {
    if (probe && hal.completions.has(probe)) hal.complete(probe, 'draw-probe-discarded')
    probe = null
    probeDuringMotion = false
    probeDisplayStart = undefined
  }
  function startDrawProbe(duringMotion = false, displayStart) {
    discard()
    if (!hal.canRetire()) return
    version = hal.drawVersion
    probe = hal.startFence([])
    probeDuringMotion = duringMotion
    probeDisplayStart = displayStart
  }
  function interruptedIdle() {
    return interruptedGroup && quietGroup && interruptedGroup()
  }
  function drawSubmitted() {
    if (!active() || version === hal.drawVersion || interruptedIdle()) return
    // Coalesce newer interactive draws while this receipt is pending.
    // Once it signals, the newest draw still needs its own receipt.
    if (interruptedGroup && !quietGroup && probe && probe.mode === 'sync' && hal.completions.has(probe)) return
    const now = tasks.nowMs()
    // Wait through the initial blend without allowing a later cut to move
    // this gate. Draws on either side still use the displayed resources.
    if (now < initialBlendEnd && hal.blendEnd > now) return
    startDrawProbe()
  }
  function pendingInterruptedDraw() {
    if (!probe && version === hal.drawVersion) return false
    if (probe || hal.completions.size) hal.poll()
    if (!active()) return false
    if (version !== hal.drawVersion) {
      // Retain the outstanding receipt and coalesce later draws. An elapsed
      // deadline cannot authorize a synchronous query before the latest draw.
      if (probe && probe.mode === 'sync' && hal.completions.has(probe)) return true
      startDrawProbe()
    }
    return !probe || (probe.mode === 'sync' && hal.completions.has(probe))
  }
  function pending() {
    if (!active()) return false
    if (interruptedIdle()) return pendingInterruptedDraw()
    // A group can outlive its gesture. Give the final submission the same
    // short quiet window used by an idle group before a synchronous query.
    if (interruptedGroup && !quietGroup && !tasks.workPriority && !tasks.isPreviewActive?.()) {
      waitForQuiet = GROUP_DRAW_QUIET_MS - (tasks.nowMs() - hal.lastDrawAt)
      if (waitForQuiet > 0) return true
    }
    // Let the browser submit the last canvas frame before a synchronous
    // context query. Elapsed time alone cannot replace the draw's fence.
    if (interruptedGroup && quietGroup && tasks.nowMs() - hal.lastDrawAt < GROUP_DRAW_QUIET_MS) return true
    if (!probe && version === hal.drawVersion) return false
    if (probe || hal.completions.size) hal.poll()
    if (!active()) return false
    drawSubmitted()
    // Only an unavailable or failed sync object falls back to the error
    // query. A pending sync keeps the unpublished upload and its credit.
    return !probe || (probe.mode === 'sync' && hal.completions.has(probe))
  }
  function canPollDuringMotion(drawAge) {
    // Motion can begin while an interrupted idle upload is still draining.
    return active() && interruptedGroup && (!quietGroup || interruptedGroup()) && tasks.runUploadValidation &&
      (tasks.workPriority || tasks.isPreviewActive?.()) && drawAge < GROUP_DRAW_QUIET_MS &&
      (!probe || probe.mode === 'sync')
  }
  function observeDisplayFrame(at) {
    displayObserver = null
    const previous = observedDisplayStart
    observedDisplayStart = undefined
    if (!canPollDuringMotion(tasks.nowMs() - hal.lastDrawAt)) return
    if (Number.isFinite(previous) && at > previous) displayPeriod = Math.min(at - previous, INITIAL_FRAME_PERIOD_MS)
    observedDisplayStart = at
    displayObserver = tasks.platform.scheduleFrame(observeDisplayFrame)
  }
  function onDraw() {
    // Normal idle groups may only query once the last submitted draw is
    // quiet. Pending checks obtain its receipt then. An interrupted idle
    // group still gets its current-display-frame receipt via the poll lane.
    if (interruptedGroup && quietGroup) return
    if (!canPollDuringMotion(tasks.nowMs() - hal.lastDrawAt)) drawSubmitted()
  }
  function validateFromPoll() {
    const now = tasks.nowMs(), drawAge = now - hal.lastDrawAt
    if (!canPollDuringMotion(drawAge)) return
    const platform = tasks.platform
    if (platform.scheduleFrame && platform.cancelFrame) {
      // The document timeline can still refer to the prior frame while the
      // compositor runs the new one. Watch the owning window's frame directly.
      if (displayObserver === null) displayObserver = platform.scheduleFrame(observeDisplayFrame)
      if (!Number.isFinite(observedDisplayStart)) {
        waitForQuiet = ACTIVE_DRAW_QUIET_MS
        return null
      }
    }
    const displayStart = observedDisplayStart ?? platform.displayTime?.()
    const displayAge = Number.isFinite(displayStart) ? Math.max(0, now - displayStart) : drawAge
    const quietAge = Math.min(drawAge, displayAge)
    const quietMs = Math.min(ACTIVE_DRAW_QUIET_MS, displayPeriod / 2)
    const frameGuard = Math.min(DISPLAY_END_GUARD_MS, displayPeriod / 8)
    // Issuing a receipt only queues work. Start it before the synchronous
    // query is eligible so the GPU and the poll can finish in this frame.
    const interruptedInteractive = !quietGroup && interruptedGroup()
    const probeFrame = interruptedInteractive ? displayStart : undefined
    // The compositor can enqueue work in a new display frame even when the
    // last SDK draw is unchanged. For interrupted interactive groups, issue
    // the receipt after the quiet window in the observed frame.
    const earliest = interruptedInteractive || probeDuringMotion && version === hal.drawVersion ? quietMs : quietMs / 2
    // The next display frame can start before this window's callback runs.
    // A late continuation must wait for a fresh callback before querying GL.
    if (Number.isFinite(observedDisplayStart) && displayAge >= displayPeriod - frameGuard) {
      waitForQuiet = Math.max(2, displayPeriod - displayAge + earliest)
      return null
    }
    if (quietAge < earliest) {
      waitForQuiet = earliest - quietAge
      return null
    }
    let fallback = false
    tasks.runUploadValidation(() => {
      if (probe) hal.poll()
      if (!active()) { fallback = true; return }
      if (probe && probe.mode !== 'sync') { fallback = true; return }
      if (probe && hal.completions.has(probe)) return
      if (!probeDuringMotion || version !== hal.drawVersion || probeDisplayStart !== probeFrame) {
        const now = tasks.nowMs()
        if (version !== hal.drawVersion && now < initialBlendEnd && hal.blendEnd > now) return
        // The compositor may enqueue work after the draw and upload receipts.
        // Request a fresh receipt from this frame before querying errors.
        startDrawProbe(true, probeFrame)
        if (probe && probe.mode !== 'sync') fallback = true
      } else validate()
    })
    return fallback ? undefined : checked || null
  }
  try {
    if (active()) hal.onValidationDraw = onDraw
    for (;;) {
      waitForQuiet = 0
      const polled = validateFromPoll()
      const done = polled !== undefined ? polled : await validateFencedUpload(tasks, () => {
        if (pending()) return null
        discard()
        return validate()
      })
      if (done) {
        if ('error' in done) throw done.error
        return done.result
      }
      const remainingBlend = Math.min(initialBlendEnd, hal.blendEnd) - tasks.nowMs()
      const delay = waitForQuiet > 0 ? Math.min(16, waitForQuiet) :
        probe || !(remainingBlend > 2) ? 2 : Math.min(16, remainingBlend)
      await new Promise(resolve => tasks.platform.setTimer(resolve, delay))
    }
  } finally {
    if (hal.onValidationDraw === onDraw) hal.onValidationDraw = null
    if (displayObserver !== null) tasks.platform.cancelFrame(displayObserver)
    discard()
  }
}
module.exports = {validateFencedUpload, validateAfterDraw}
