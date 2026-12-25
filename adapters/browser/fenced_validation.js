'use strict'

const GROUP_QUIET_MS = 34, ACTIVE_QUIET_MS = 6, FRAME_MS = 1000 / 60

// The browser's animation timestamp can advance before its previous draw
// has been presented. Keep the blocking GL query out of the presentation
// window as well as out of the input budget near the end of a frame.
function presentationDelay(age, period) {
  return age >= period * .75 ? Math.max(0, period * 1.5 - age) : 0
}

async function validateFencedUpload(tasks, check) {
  let started = false
  try { return await tasks.runBackground((function* () { started = true; return check() })(), 'upload-validation').promise }
  catch (e) { if (started) throw e; return check() }
}

async function validateAfterDraw(tasks, hal, check, version, epoch, interruptedGroup, quietGroup = true) {
  const drainVersion = hal.drainVersion
  let probe = null, checked, waitMs = 0, inMotion = false, obs = null, obsStart, probeFrame, period = FRAME_MS, idleDeadline, finalProbe
  const margin = () => Math.min(ACTIVE_QUIET_MS, period * .36)
  const gestureTail = () => !quietGroup && !tasks.flightTransit && !interruptedGroup?.() ? Math.min(3, margin()) : margin()
  const active = () => !checked && !tasks.destroyed && !hal.lost && hal.epoch === epoch && hal.drainVersion === drainVersion
  const validate = () => { if (!checked) { try { checked = {result: check()} } catch (error) { checked = {error} } } return checked }
  const discard = () => { if (probe && hal.completions.has(probe)) hal.complete(probe, 'draw-probe-discarded'); probe = null; inMotion = false; probeFrame = undefined }
  const startProbe = (motion = false, frame) => { discard(); if (!hal.canRetire()) return; version = hal.drawVersion; probe = hal.startFence([]); inMotion = motion; probeFrame = frame }
  // A terrain transfer can finish during an unrelated texture fade.
  // Use the same fresh draw receipt for both, otherwise the terrain cut
  // waits for every visible tile's fade to finish before it can advance.
  const canBlend = () => !interruptedGroup || hal.blending && !tasks.workPriority && !tasks.isPreviewActive?.()
  const canMotion = age => active() && (canBlend() || !quietGroup || interruptedGroup()) && tasks.runUploadValidation &&
    (tasks.workPriority || tasks.isPreviewActive?.() || canBlend() && tasks.platform.displayTime) &&
    age < GROUP_QUIET_MS && (!probe || probe.mode === 'sync')

  function onFrame(at) {
    obs = null; const prev = obsStart; obsStart = undefined
    if (!canMotion(tasks.nowMs() - hal.lastDrawAt)) return
    if (Number.isFinite(prev) && at > prev) period = Math.min(at - prev, FRAME_MS)
    obsStart = at; obs = tasks.platform.scheduleFrame(onFrame)
  }
  function drawSubmitted() {
    if (!active() || version === hal.drawVersion || (interruptedGroup && quietGroup && interruptedGroup())) return
    if (interruptedGroup && !quietGroup && probe?.mode === 'sync' && hal.completions.has(probe)) return
    startProbe()
  }
  function onDraw() {
    if (!canMotion(tasks.nowMs() - hal.lastDrawAt)) {
      if (!quietGroup || canBlend()) drawSubmitted()
      return
    }
    if (probe && hal.completions.has(probe)) return
    // Queue a receipt with the draw, never poll or query GL here. During
    // input, skip frames too late for both the post-draw and end margins.
    const frame = tasks.platform.displayTime?.()
    if ((tasks.workPriority || tasks.isPreviewActive?.()) &&
        (!Number.isFinite(frame) || hal.lastDrawAt < frame || hal.lastDrawAt - frame >= period - margin() - gestureTail())) return
    // A draw fence only covers the submitted commands. During an idle
    // fade the compositor can still be presenting them. Let pollMotion
    // take a fresh receipt after the post-draw margin before getError.
    startProbe(true, !quietGroup && interruptedGroup?.() ? frame : undefined)
  }
  function pending() {
    if (!active()) return false
    // A signaled transfer does not cover compositor work which can start
    // just after vsync. Keep both ends of a live display frame clear. Bound
    // clock-based deferral independently from the required fence lifetime.
    const now = tasks.nowMs(), frame = tasks.platform.displayTime?.()
    if (Number.isFinite(frame)) {
      const elapsed = now - frame, slack = margin()
      if (idleDeadline === undefined) idleDeadline = now + GROUP_QUIET_MS
      // For textures on a stationary view, start the asynchronous fence
      // earlier. Keep both margins for the synchronous error query, even
      // if the transfer and fence finished on this display frame.
      const idle = !interruptedGroup && !tasks.workPriority && now - hal.lastDrawAt >= GROUP_QUIET_MS
      const lead = idle && !probe ? slack / 2 : slack
      const tail = !idle && !tasks.workPriority && probeFrame === frame && probe?.mode === 'sync' ? Math.min(2.5, slack) : slack
      // A timer firing exactly at the margin can round down when the
      // callback timestamp is subtracted. Avoid a spurious extra timer.
      // After the deadline, still avoid the *start* of the next frame.
      // One extra leading margin is bounded even on a suspended timeline.
      if (elapsed >= 0 && elapsed < period && (elapsed + .001 < lead && now < idleDeadline + period ||
          elapsed >= period - tail && now < idleDeadline)) {
        waitMs = Math.max(1, (elapsed < lead ? 0 : period) + lead - elapsed)
        return true
      }
    }
    if ((!interruptedGroup || quietGroup && interruptedGroup()) && !tasks.workPriority) {
      // Texture-only transfers can complete during a fade. Give the draw
      // time to retire before issuing the final synchronous GL error query.
      const age = tasks.nowMs() - hal.lastDrawAt
      waitMs = Math.max(ACTIVE_QUIET_MS - age, presentationDelay(age, period))
      if (waitMs > 0) return true
    }
    if (interruptedGroup && !quietGroup && !tasks.workPriority && !tasks.isPreviewActive?.()) {
      waitMs = GROUP_QUIET_MS - (tasks.nowMs() - hal.lastDrawAt); if (waitMs > 0) return true
    }
    const idleGeometry = interruptedGroup && quietGroup && !interruptedGroup()
    if (idleGeometry && tasks.nowMs() - hal.lastDrawAt < GROUP_QUIET_MS) return true
    if (!probe && version === hal.drawVersion) {
      // A suspended frame clock cannot announce a new presentation.
      if (!idleGeometry && (interruptedGroup || tasks.workPriority) &&
          !(now >= frame && now - frame < period)) return false
      // The transfer fence can predate work submitted by the compositor.
      // Probe again after the quiet period before synchronously checking GL.
      if (hal.completions.size) hal.poll()
      if (!active() || !hal.canRetire()) return false
      startProbe(false, frame)
      return true
    }
    if (probe || hal.completions.size) hal.poll()
    if (!active()) return false
    // An idle probe issued on the previous vsync can already be signalled
    // when this frame's compositor pass starts. Cover that pass as well.
    if (probe?.mode === 'sync' && !finalProbe &&
        Number.isFinite(frame) && frame !== probeFrame && !hal.completions.has(probe)) {
      // Deadline expiry ends timer deferral. Take one last current receipt
      // instead of synchronously joining a new compositor pass.
      finalProbe = now >= idleDeadline
      startProbe(false, frame)
      return true
    }
    if (version !== hal.drawVersion) {
      if (probe?.mode === 'sync' && hal.completions.has(probe)) return true
      startProbe(false, frame)
    }
    return !probe || (probe.mode === 'sync' && hal.completions.has(probe))
  }
  function pollMotion() {
    const now = tasks.nowMs(), drawAge = now - hal.lastDrawAt
    if (!canMotion(drawAge)) return
    const plat = tasks.platform
    if (plat.scheduleFrame && plat.cancelFrame) {
      if (obs === null) obs = plat.scheduleFrame(onFrame)
      // A receipt can arrive early enough to probe this very display frame.
      // Starting only on the next RAF forfeits that interval on every drag.
      if (!Number.isFinite(obsStart)) {
        const start = plat.displayTime?.()
        if (!Number.isFinite(start) || now < start || now - start > ACTIVE_QUIET_MS || drawAge > ACTIVE_QUIET_MS) {
          waitMs = ACTIVE_QUIET_MS; return null
        }
        obsStart = start
      }
    }
    const start = obsStart ?? plat.displayTime?.(), dispAge = Number.isFinite(start) ? Math.max(0, now - start) : drawAge
    const quiet = margin()
    const intInter = !quietGroup && interruptedGroup?.()
    const blending = canBlend() && !tasks.workPriority && !tasks.isPreviewActive?.()
    const frame = intInter || blending ? start : undefined
    const earliest = intInter || inMotion && version === hal.drawVersion ? quiet : quiet / 2
    const fade = blending && inMotion
    // An unchanged draw can also retire in the interval yielded by the
    // fade. Its presentation exclusion ends 1.5 periods after submission,
    // often just beyond the normal six-ms margin on that second frame.
    // During a drag a fresh draw can arrive every frame. A current-frame
    // probe can use the extra slack after the full post-draw margin. Keep
    // at least one atomic step free before the next 60 Hz input frame.
    const current = inMotion && version === hal.drawVersion
    const tail = fade && current && (hal.lastDrawAt >= start || drawAge >= 1.5 * period)
      ? Math.min(2.5, quiet) : current && hal.lastDrawAt >= start ? gestureTail() : quiet
    if (Number.isFinite(obsStart) && dispAge >= period - tail) { waitMs = Math.max(2, period - dispAge + earliest); return null }
    // A transfer fence on a fade frame can signal before that draw's
    // compositor commands. Give it the same post-draw margin as input.
    if (dispAge < earliest || drawAge < earliest) {
      waitMs = earliest - Math.min(dispAge, drawAge); return null
    }
    // A signalled draw receipt can predate this frame's compositor work.
    // Cover that work with a new, empty fence as soon as the frame opens.
    // The presentation delay still applies to the synchronous check.
    const refresh = fade && version === hal.drawVersion && probeFrame !== frame
    if (!refresh && inMotion && version === hal.drawVersion) {
      waitMs = presentationDelay(drawAge, period)
      if (waitMs > 0) return null
    }
    let fb = false
    tasks.runUploadValidation(() => {
      if (probe) hal.poll()
      if (!active() || (probe && probe.mode !== 'sync')) { fb = true; return }
      if (!refresh && probe && hal.completions.has(probe)) return
      if (!inMotion || version !== hal.drawVersion || probeFrame !== frame) { startProbe(true, frame); if (probe && probe.mode !== 'sync') fb = true }
      else validate()
    })
    return fb ? undefined : checked || null
  }
  try {
    if (active()) hal.onValidationDraw = onDraw
    if (version === 0 && active() && !tasks.workPriority && tasks.platform.scheduleFrame && tasks.platform.cancelFrame) {
      // The first RAF precedes presentation of the newly sized canvas.
      // Wait across that presentation before the final GL probe, with a
      // timeout for hidden or suspended documents.
      const platform = tasks.platform
      await new Promise(resolve => {
        const done = () => { platform.clearTimer(timer); resolve() }
        let frame = platform.scheduleFrame(at => {
          if (active() && !hal.drawVersion) frame = platform.scheduleFrame(next => {
            if (next > at) period = Math.min(FRAME_MS, next - at)
            done()
          })
          else done()
        })
        const timer = platform.setTimer(() => { platform.cancelFrame(frame); resolve() }, 34)
      })
    }
    for (;;) {
      waitMs = 0
      const p = pollMotion()
      const done = p !== undefined ? p : await validateFencedUpload(tasks, () => pending() ? null : (discard(), validate()))
      if (done) { if ('error' in done) throw done.error; return done.result }
      await new Promise(r => tasks.platform.setTimer(r, waitMs > 0 ? Math.min(16, waitMs) : 2))
    }
  } finally {
    if (hal.onValidationDraw === onDraw) hal.onValidationDraw = null
    if (obs !== null) tasks.platform.cancelFrame(obs)
    discard()
  }
}

module.exports = {validateFencedUpload, validateAfterDraw}
