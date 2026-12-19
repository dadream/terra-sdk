'use strict'

const GROUP_QUIET_MS = 34, ACTIVE_QUIET_MS = 6, END_GUARD_MS = 1.25, FRAME_MS = 1000 / 60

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
  let probe = null, checked, waitMs = 0, inMotion = false, obs = null, obsStart, probeFrame, period = FRAME_MS
  const active = () => !checked && !tasks.destroyed && !hal.lost && hal.epoch === epoch && hal.drainVersion === drainVersion
  const validate = () => { if (!checked) { try { checked = {result: check()} } catch (error) { checked = {error} } } return checked }
  const discard = () => { if (probe && hal.completions.has(probe)) hal.complete(probe, 'draw-probe-discarded'); probe = null; inMotion = false; probeFrame = undefined }
  const startProbe = (motion = false, frame) => { discard(); if (!hal.canRetire()) return; version = hal.drawVersion; probe = hal.startFence([]); inMotion = motion; probeFrame = frame }
  // An idle texture batch can outlive the next gesture's first draw.
  // Use the frame budget for that receipt as well as for geometry.
  const canMotion = age => active() && (!interruptedGroup || !quietGroup || interruptedGroup()) && tasks.runUploadValidation &&
    (tasks.workPriority || tasks.isPreviewActive?.()) && age < GROUP_QUIET_MS && (!probe || probe.mode === 'sync')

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
    if (interruptedGroup && quietGroup) return
    if (!canMotion(tasks.nowMs() - hal.lastDrawAt)) drawSubmitted()
  }
  function pending() {
    if (!active()) return false
    if (!interruptedGroup && !tasks.workPriority) {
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
      // Even the first texture pair can contend with compositor work
      // submitted after the transfer fence. Probe once more on idle WebGL2.
      if (!idleGeometry && (interruptedGroup || tasks.workPriority)) return false
      // The transfer fence can predate work submitted by the compositor.
      // Probe again after the quiet period before synchronously checking GL.
      if (hal.completions.size) hal.poll()
      if (!active() || !hal.canRetire()) return false
      startProbe()
      return true
    }
    if (probe || hal.completions.size) hal.poll()
    if (!active()) return false
    if (version !== hal.drawVersion) {
      if (probe?.mode === 'sync' && hal.completions.has(probe)) return true
      startProbe()
    }
    return !probe || (probe.mode === 'sync' && hal.completions.has(probe))
  }
  function pollMotion() {
    const now = tasks.nowMs(), drawAge = now - hal.lastDrawAt
    if (!canMotion(drawAge)) return
    const plat = tasks.platform
    if (plat.scheduleFrame && plat.cancelFrame) {
      if (obs === null) obs = plat.scheduleFrame(onFrame)
      if (!Number.isFinite(obsStart)) { waitMs = ACTIVE_QUIET_MS; return null }
    }
    const start = obsStart ?? plat.displayTime?.(), dispAge = Number.isFinite(start) ? Math.max(0, now - start) : drawAge
    const quiet = Math.min(ACTIVE_QUIET_MS, period / 2), guard = Math.min(END_GUARD_MS, period / 8)
    const intInter = !quietGroup && interruptedGroup?.(), frame = intInter ? start : undefined
    const earliest = intInter || inMotion && version === hal.drawVersion ? quiet : quiet / 2
    if (Number.isFinite(obsStart) && dispAge >= period - guard) { waitMs = Math.max(2, period - dispAge + earliest); return null }
    if (Math.min(drawAge, dispAge) < earliest) { waitMs = earliest - Math.min(drawAge, dispAge); return null }
    if (inMotion && version === hal.drawVersion) {
      waitMs = presentationDelay(drawAge, period)
      if (waitMs > 0) return null
    }
    let fb = false
    tasks.runUploadValidation(() => {
      if (probe) hal.poll()
      if (!active() || (probe && probe.mode !== 'sync')) { fb = true; return }
      if (probe && hal.completions.has(probe)) return
      if (!inMotion || version !== hal.drawVersion || probeFrame !== frame) { startProbe(true, frame); if (probe && probe.mode !== 'sync') fb = true }
      else validate()
    })
    return fb ? undefined : checked || null
  }
  try {
    if (active()) hal.onValidationDraw = onDraw
    if (version === 0 && active() && !tasks.workPriority && tasks.platform.scheduleFrame && tasks.platform.cancelFrame) {
      // A transfer fence covers this context only. At cold start Chromium
      // may still be presenting the initial canvas on the compositor.
      const platform = tasks.platform
      await new Promise(resolve => {
        const frame = platform.scheduleFrame(() => {
          platform.clearTimer(timer)
          // The callback runs before the compositor presents. No lastDrawAt
          // exists yet to keep the first error query out of that interval.
          if (active() && hal.drawVersion === 0) platform.setTimer(resolve, ACTIVE_QUIET_MS)
          else resolve()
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
