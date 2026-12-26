'use strict'

// Interactive UX & Streaming Evaluation Driver (CDP trusted input).
// Supports both offline reproducible mode and explicit opt-in bounded --live-18766
// validation mode. Enforces strict !hal.validating WebGL oracle safety and full
// viewer.destroy() cleanup on every exit path.

const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const {
  TARGET_GATES,
  round,
  buildBootstrapScript,
  analyzeProgressiveSteps,
  analyzeForegroundRegression,
  analyzeInputLatency,
  analyzeZoomProgress,
  domInputGate,
  mixedProgressGate,
  summarizeNetworkWindow,
  gate
} = require('./ux_streaming_common')

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// Taian benchmark focus present in frozen taian-interaction records and live 49 upstream.
const TAIAN_TARGET = {
  longitudeDegrees: 117.09897222222222,
  latitudeDegrees: 36.20588888888889,
  heightMeters: 0
}

const MiB = 1024 * 1024

module.exports = async ({ evaluate, call, deadline }) => {
  const dir = process.env.TERRA_UX_CASE_DIR
  const scenario = process.env.TERRA_UX_SCENARIO || 'ux-startup-cold'
  const targetUrl = process.env.TERRA_UX_TARGET_URL
  const networkProfile = process.env.TERRA_UX_NETWORK_PROFILE || 'realistic'
  const captureScreenshots = process.env.TERRA_UX_SCREENSHOTS !== '0'
  const isFastProfile = networkProfile === 'fast'

  assert(dir, 'TERRA_UX_CASE_DIR is required')
  assert(targetUrl, 'TERRA_UX_TARGET_URL is required')

  const report = {
    schema: 'terra.ux-streaming-eval.v1',
    scenario,
    targetUrl,
    networkProfile,
    harnessPassed: false,
    gatesPassed: false,
    gates: [],
    metrics: {},
    checkpoints: {},
    cleanup: null,
    oracleStats: null,
    error: null,
    cleanupError: null
  }

  const save = () => fs.writeFileSync(path.join(dir, 'case.json'), JSON.stringify(report, null, 2) + '\n')

  async function safeEval(expr) {
    for (let attempt = 0; attempt < 20; ++attempt) {
      try {
        return await evaluate(expr)
      } catch (error) {
        if (/execution context/i.test(String(error))) {
          await sleep(80)
          continue
        }
        throw error
      }
    }
    return evaluate(expr)
  }

  const getState = () => safeEval('window.__terraUxEval ? window.__terraUxEval.getState() : null')

  async function waitUntil(label, predicate, timeoutMs = 45000, pollMs = 50) {
    const end = Math.min(Date.now() + timeoutMs, deadline - 15000)
    let state = null
    while (Date.now() < end) {
      state = await getState()
      if (state && state.error) throw new Error(label + ': viewer error: ' + state.error)
      if (state && predicate(state)) return state
      await sleep(pollMs)
    }
    throw new Error(label + ' timeout after ' + timeoutMs + 'ms; last=' + JSON.stringify(state))
  }

  const setPhase = label => safeEval(`window.__terraUxEval.setPhase(${JSON.stringify(label)})`)

  const safeOracle = (tag, options = {}) => safeEval(
    `window.__terraUxEval.requestSafeOracle(${JSON.stringify(tag)}, ${JSON.stringify(options)})`
  )

  async function screenshot(name) {
    if (!captureScreenshots) return
    try {
      const res = await call('Page.captureScreenshot', { format: 'png', fromSurface: true })
      fs.writeFileSync(path.join(dir, name + '.png'), Buffer.from(res.data, 'base64'))
    } catch (_) {
      // Screenshot capture is diagnostic only; never fail cleanup or measurements.
    }
  }

  async function canvasPoint(fx = 0.5, fy = 0.5) {
    return safeEval(`(() => {
      const b = document.querySelector('canvas').getBoundingClientRect()
      return { x: b.x + b.width * ${fx}, y: b.y + b.height * ${fy}, width: b.width, height: b.height }
    })()`)
  }

  async function trustedWheelBurst(count, deltaY = -120, spacingMs = 22, fx = 0.5, fy = 0.5, captureTail = false) {
    const p = await canvasPoint(fx, fy)
    const startAt = await safeEval(captureTail ? 'window.__terraUxEval.beginFixedPose()' : 'performance.now()')
    for (let i = 0; i < count; ++i) {
      await call('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: p.x,
        y: p.y,
        deltaX: 0,
        deltaY
      })
      if (i + 1 < count) await sleep(spacingMs)
    }
    // Reuse the wheel-end timestamp request. Only observe zoom after the burst.
    const endAt = await safeEval(scenario === 'ux-zoom-deep' ? 'window.__terraUxEval.beginFixedPose()' : 'performance.now()')
    return { startAt, endAt, count, deltaY }
  }

  async function trustedDrag({ dx = 0, dy = 0, right = false, steps = 16, stepMs = 18, fx = 0.5, fy = 0.65, onMidStep = null }) {
    const p = await canvasPoint(fx, fy)
    const button = right ? 'right' : 'left'
    const mask = right ? 2 : 1
    const startAt = await safeEval('performance.now()')
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button, buttons: mask, clickCount: 1 })
    const midIndex = Math.max(1, Math.floor(steps / 2))
    for (let i = 1; i <= steps; ++i) {
      await call('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: p.x + dx * i / steps,
        y: p.y + dy * i / steps,
        button,
        buttons: mask
      })
      await sleep(stepMs)
      if (onMidStep && i === midIndex) await onMidStep(i)
    }
    await call('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: p.x + dx,
      y: p.y + dy,
      button,
      buttons: 0,
      clickCount: 1
    })
    const endAt = await safeEval('performance.now()')
    return { startAt, endAt, steps }
  }

  async function setViewAndSettle(label, target, rangeMeters, tiltDegrees, headingDegrees = 0, timeoutMs = 55000) {
    await setPhase('setup-' + label)
    await safeEval(`(() => {
      const v = window.__terraProductDemo.viewer
      v.camera.setView({
        ...v.camera.getView(),
        target: ${JSON.stringify(target)},
        rangeMeters: ${rangeMeters},
        tiltDegrees: ${tiltDegrees},
        headingDegrees: ${headingDegrees}
      })
      return true
    })()`)
    return waitUntil(
      'settle ' + label,
      s => s.settled &&
        Math.abs(s.view.rangeMeters - rangeMeters) <= Math.max(10, rangeMeters * 0.005) &&
        Math.abs(s.view.tiltDegrees - tiltDegrees) <= 0.5,
      timeoutMs
    )
  }

  async function fetchTelemetrySlice() {
    return safeEval(`(() => {
      const e = window.__terraUxEval
      const v = window.__terraProductDemo && window.__terraProductDemo.viewer
      const d = v ? v.diagnostics.snapshot() : null
      const p = v ? v.runtime.scene.pipeline : null
      const n = v ? v.runtime.scene.navigation : null
      return {
        bootAt: e.bootAt,
        viewerCreatedAt: e.viewerCreatedAt,
        attachedAt: e.attachedAt,
        firstPaintAt: e.firstPaintAt,
        firstDetailAt: e.firstDetailAt,
        phaseMarks: e.phaseMarks,
        frames: e.frames,
        transitions: e.transitions,
        events: e.events,
        flushes: e.flushes,
        stages: e.stages,
        overviewPasses: e.overviewPasses,
        network: e.network,
        // Extract aggregate timings after the gesture. Do not export tile
        // URLs, provider parameters or headers to the test process.
        imageryTransfers: performance.getEntriesByType('resource')
          .filter(r => r.name.includes('/terra/v1/imagery/') && !r.name.endsWith('/batch') && r.transferSize > 0 &&
            r.requestStart > 0 && r.responseEnd > r.requestStart &&
            (r.responseStatus === undefined || r.responseStatus === 200))
          .map(r => [r.startTime, r.requestStart, r.responseEnd]),
        witnesses: e.witnesses,
        oracleStats: e.oracleStats,
        errors: e.errors,
        diagnostics: d,
        pipelineMetrics: p ? { ...p.metrics } : null,
        surfaceMetrics: p ? { ...p.surfaceMetrics } : null,
        navMetrics: n ? { ...n.metrics } : null
      }
    })()`)
  }

  function peakGpuForFrames(frames) {
    let peakTotal = 0, peakGeom = 0, peakTex = 0, peakDraws = 0
    for (const f of frames) {
      if (f.gpuBytes > peakTotal) peakTotal = f.gpuBytes
      if (f.gpuGeometryBytes > peakGeom) peakGeom = f.gpuGeometryBytes
      if (f.gpuTextureBytes > peakTex) peakTex = f.gpuTextureBytes
      if (f.draws > peakDraws) peakDraws = f.draws
    }
    return {
      peakDraws,
      peakGpuTotalMiB: round(peakTotal / MiB, 2),
      peakGpuGeometryMiB: round(peakGeom / MiB, 2),
      peakGpuTextureMiB: round(peakTex / MiB, 2)
    }
  }

  let scriptIdentifier = null
  try {
    const oracleSrc = fs.readFileSync(path.join(__dirname, 'pan_quality_oracle.js'), 'utf8')
    const bootstrapSrc = buildBootstrapScript(oracleSrc, process.env.TERRA_UX_TRACE_TILES === '1',
      scenario === 'ux-mixed-interrupt-tail' || scenario === 'ux-zoom-deep')

    await call('Page.enable', {})
    const added = await call('Page.addScriptToEvaluateOnNewDocument', { source: bootstrapSrc })
    scriptIdentifier = added.identifier
    await call('Page.navigate', { url: targetUrl })

    // Wait for page bootstrap + TerraViewer creation.
    await waitUntil('viewer created', s => s !== null, 30000, 25)
    report.viewport = (await getState()).viewport
    report.graphics = await safeEval(`(() => {
      const c = document.querySelector('canvas'), gl = c.getContext('webgl2') || c.getContext('webgl')
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info')
      return {
        webgl: c.getContext('webgl2') ? 2 : 1,
        version: gl ? gl.getParameter(gl.VERSION) : null,
        devicePixelRatio: window.devicePixelRatio,
        userAgent: navigator.userAgent,
        renderer: gl ? gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) : null
      }
    })()`)

    // =========================================================================
    // SCENARIO 1: ux-startup-cold
    // =========================================================================
    if (scenario === 'ux-startup-cold') {
      const settled = await waitUntil('cold startup settled', s => s.settled, 50000, 40)
      const witness = await safeOracle('startup-settled', { committed: true, identity: true })
      await screenshot('startup-settled')
      const trace = await fetchTelemetrySlice()
      const net = summarizeNetworkWindow(trace.network, null, 0, settled.at, trace.imageryTransfers)
      const gpu = peakGpuForFrames(trace.frames)
      const ttfpMs = round(trace.firstPaintAt !== null ? trace.firstPaintAt : null)
      const ttfiMs = round(trace.firstDetailAt !== null ? trace.firstDetailAt : null)
      const ttTargetMs = round(settled.at)
      const ttTargetLimit = isFastProfile ? TARGET_GATES.startup.ttTargetMsMaxFast : TARGET_GATES.startup.ttTargetMsMaxRealistic
      const surfaceFailures = trace.surfaceMetrics ? trace.surfaceMetrics.surfaceFailures : 0

      report.checkpoints.settled = witness
      report.metrics = {
        ttfpMs,
        ttfiMs,
        ttTargetMs,
        viewerCreatedAtMs: round(trace.viewerCreatedAt),
        initialRangeMeters: round(settled.view.rangeMeters, 1),
        settledDraws: settled.draws,
        settledImageryLevels: witness.executed ? witness.all.imagery : null,
        network: net,
        gpu,
        lru: {
          hits: trace.pipelineMetrics ? trace.pipelineMetrics.cacheHits : 0,
          evictions: trace.pipelineMetrics ? trace.pipelineMetrics.evicted : 0
        },
        maximumAtomicMs: round(trace.diagnostics?.tasks?.maximumAtomicMs),
        maximumAtomicOperation: trace.diagnostics?.tasks?.maximumAtomicOperation,
        surfaceFailures,
        errors: trace.errors.length
      }

      report.gates = [
        gate('startup.ttfpMs', ttfpMs !== null && ttfpMs <= TARGET_GATES.startup.ttfpMsMax, ttfpMs, `<= ${TARGET_GATES.startup.ttfpMsMax} ms`),
        gate('startup.ttfiMs', ttfiMs !== null && ttfiMs <= TARGET_GATES.startup.ttfiMsMax, ttfiMs, `<= ${TARGET_GATES.startup.ttfiMsMax} ms`),
        gate('startup.ttTargetMs', ttTargetMs <= ttTargetLimit, ttTargetMs, `<= ${ttTargetLimit} ms`),
        gate('startup.surfaceFailures', surfaceFailures === 0, surfaceFailures, '== 0'),
        gate('startup.zeroErrors', trace.errors.length === 0, trace.errors.length, '== 0'),
        gate('startup.wrongSourcePixels', witness.executed && witness.all.wrongSource === 0, witness.executed ? witness.all.wrongSource : 'skipped', '== 0')
      ]

    // =========================================================================
    // SCENARIO 2: ux-zoom-deep (45 km -> 7.4 km, then crossing 5 km -> ~2.85 km)
    // =========================================================================
    } else if (scenario === 'ux-zoom-deep') {
      await waitUntil('cold startup settled', s => s.settled, 50000, 50)
      await setViewAndSettle('mid-altitude-45km', TAIAN_TARGET, 45000, 0, 0, 55000)
      report.checkpoints.before45km = await safeOracle('before-45km', { committed: true })
      await screenshot('before-45km')

      async function runZoomLeg(legName, notches, spacingMs) {
        const mark = await setPhase(legName)
        await safeEval('window.__terraProductDemo.viewer.diagnostics.reset(); true')
        const beforeState = await getState()
        const burst = await trustedWheelBurst(notches, -120, spacingMs, 0.5, 0.5)
        // Anchor baselineFrame right at wheel-end so frustum culling of the old
        // cut during wheeling is never miscounted as post-input refinement.
        const postWheelState = await getState()
        const baselineFrame = postWheelState.lastFrame
        const settled = await waitUntil(legName + ' settled', s => s.settled, 65000, 40)
        const afterDiag = await safeEval('window.__terraProductDemo.viewer.diagnostics.snapshot()')
        const afterCounters = await setPhase(legName + '-witness')
        const witness = await safeOracle(legName + '-settled', { committed: true, identity: true })
        await screenshot(legName + '-settled')
        const trace = await fetchTelemetrySlice()

        const legFrames = trace.frames.filter(f => f.label === legName)
        const prog = analyzeProgressiveSteps(legFrames, burst.endAt, settled.at, baselineFrame)
        const net = summarizeNetworkWindow(trace.network, legName, burst.endAt, settled.at, trace.imageryTransfers)
        const input = analyzeInputLatency(trace.events, trace.flushes, legFrames, legName)
        const gpu = peakGpuForFrames(legFrames)
        const overviewPasses = trace.overviewPasses.filter(o => o.label === legName)
        const overviewStages = trace.stages.filter(s => s.label === legName && s.zoomOverview).length
        const overviewBlockingMs = round(overviewPasses.reduce((sum, o) => sum + (o.durationMs || 0), 0))
        const ttTargetMs = round(settled.at - burst.endAt)
        const exchangesDelta = (afterCounters.counters.exchanges || 0) - (mark.counters.exchanges || 0)
        const lruHitsDelta = (afterCounters.counters.lruHits || 0) - (mark.counters.lruHits || 0)
        const lruEvictionsDelta = (afterCounters.counters.lruEvictions || 0) - (mark.counters.lruEvictions || 0)
        const surfaceFailuresDelta = (afterCounters.counters.surfaceFailures || 0) - (mark.counters.surfaceFailures || 0)
        const maxAtomicMs = round(afterDiag?.tasks?.maximumAtomicMs)
        const sdkInputP95 = round(afterDiag?.frameCoordinator?.inputToSubmit?.p95Ms)
        const inputP95 = input.flushToSubmitMs.p95 !== null ? round(input.flushToSubmitMs.p95)
          : (input.eventToSubmitMs.p95 !== null ? round(input.eventToSubmitMs.p95) : sdkInputP95)

        return {
          legName,
          startRangeMeters: round(beforeState.view.rangeMeters, 1),
          endRangeMeters: round(settled.view.rangeMeters, 1),
          wheelBurstDurationMs: round(burst.endAt - burst.startAt),
          ttfiMs: prog.ttfiMs,
          ttfiImageryMs: prog.ttfiImageryMs,
          ttTargetMs,
          progressiveStepCount: prog.progressiveStepCount,
          progressiveImageryStepCount: prog.progressiveImageryStepCount,
          maxVisualFreezeMs: prog.maxVisualFreezeMs,
          fixedPose: analyzeZoomProgress(witness.fixedProgress, input, settled, burst.endAt),
          improvementTimeline: prog.improvementTimestamps.slice(0, 20),
          terrain200: net.terrain200,
          terrain404: net.terrain404,
          terrainTotal: net.terrainTotal,
          terrain404Ratio: net.terrain404Ratio,
          imagery200: net.imagery200,
          imageryByLevel: net.imageryByLevel,
          residency: afterDiag?.imagery,
          requestWindows: net.windows,
          imageryLatencyMs: net.imageryLatencyMs,
          overviewCameraPasses: overviewPasses.length,
          overviewCameraStages: overviewStages,
          overviewCameraBlockingMs: overviewBlockingMs,
          workerExchanges: exchangesDelta,
          inputTimings: input,
          inputToSubmitP95Ms: inputP95,
          inputToSubmitMaxMs: round(input.flushToSubmitMs.max ?? input.eventToSubmitMs.max),
          sdkInputToSubmitP95Ms: sdkInputP95,
          allInputTrusted: input.allTrusted,
          maximumAtomicMs: maxAtomicMs,
          maximumAtomicOperation: afterDiag?.tasks?.maximumAtomicOperation,
          lifetimeMaximumAtomicMs: round(afterDiag?.tasks?.lifetimeMaximumAtomicMs),
          lifetimeMaximumAtomicOperation: afterDiag?.tasks?.lifetimeMaximumAtomicOperation,
          gpu,
          lru: {
            hits: lruHitsDelta,
            evictions: lruEvictionsDelta,
            hitRatio: (lruHitsDelta + lruEvictionsDelta) > 0
              ? round(lruHitsDelta / (lruHitsDelta + lruEvictionsDelta), 4) : 1
          },
          surfaceFailures: surfaceFailuresDelta,
          settledWitness: witness
        }
      }

      // 15 notches * -120 => 45,000 * exp(-1.8) ≈ 7,438 m
      const leg1 = await runZoomLeg('zoom-45km-to-7.4km', 15, 18)
      // 9 notches * -120 => 7,438 * exp(-1.08) ≈ 2,526 m in ~112 ms (crosses 5 km overviewCamera trigger!)
      const leg2 = await runZoomLeg('zoom-7.4km-to-2.5km', 9, 14)

      report.metrics = { leg1, leg2 }
      report.checkpoints.settledLeg1 = leg1.settledWitness
      report.checkpoints.settledLeg2 = leg2.settledWitness

      const g = TARGET_GATES.zoomDeep
      const ttTargetMax = isFastProfile ? g.ttTargetMsMaxFast : g.ttTargetMsMaxRealistic
      for (const leg of [leg1, leg2]) {
        const pfx = leg.legName
        const needsProgressive = leg.ttTargetMs > g.slowLegThresholdMs
        report.gates.push(
          gate(`${pfx}.ttfiMs`, leg.ttfiMs !== null && leg.ttfiMs <= g.ttfiMsMax, leg.ttfiMs, `<= ${g.ttfiMsMax} ms`),
          gate(`${pfx}.ttTargetMs`, leg.ttTargetMs <= ttTargetMax, leg.ttTargetMs, `<= ${ttTargetMax} ms`),
          gate(`${pfx}.maxVisualFreezeMs`, leg.maxVisualFreezeMs <= g.maxVisualFreezeMsMax, leg.maxVisualFreezeMs, `<= ${g.maxVisualFreezeMsMax} ms`),
          gate(`${pfx}.progressiveImagerySteps`, !needsProgressive || leg.progressiveImageryStepCount >= g.minProgressiveStepsWhenSlow,
            leg.progressiveImageryStepCount, needsProgressive ? `>= ${g.minProgressiveStepsWhenSlow}` : 'N/A (fast)'),
          gate(`${pfx}.terrain404Count`, leg.terrain404 <= g.terrain404CountMax, leg.terrain404, `<= ${g.terrain404CountMax}`),
          gate(`${pfx}.terrain404Ratio`, leg.terrain404Ratio <= g.terrain404RatioMax, leg.terrain404Ratio, `<= ${g.terrain404RatioMax}`),
          gate(`${pfx}.overviewCameraBlockingMs`, leg.overviewCameraBlockingMs <= g.overviewCameraBlockingMsMax && leg.overviewCameraPasses === 0,
            { blockingMs: leg.overviewCameraBlockingMs, passes: leg.overviewCameraPasses }, `<= ${g.overviewCameraBlockingMsMax} ms (0 passes)`),
          gate(`${pfx}.inputToSubmitP95Ms`, leg.inputToSubmitP95Ms !== null && leg.inputToSubmitP95Ms <= g.inputToSubmitP95MsMax,
            leg.inputToSubmitP95Ms, `<= ${g.inputToSubmitP95MsMax} ms`),
          domInputGate(`${pfx}.domToSubmitP95Ms`, leg.inputTimings, g.inputToSubmitP95MsMax),
          gate(`${pfx}.maximumAtomicMs`, leg.maximumAtomicMs !== null && leg.maximumAtomicMs <= g.maximumAtomicMsMax,
            leg.maximumAtomicMs, `<= ${g.maximumAtomicMsMax} ms`),
          gate(`${pfx}.gpuPeakMiB`, leg.gpu.peakGpuTotalMiB <= g.gpuPeakMiBMax,
            leg.gpu.peakGpuTotalMiB, `<= ${g.gpuPeakMiBMax} MiB`),
          gate(`${pfx}.surfaceFailures`, leg.surfaceFailures === 0, leg.surfaceFailures, '== 0')
        )
      }

    // =========================================================================
    // SCENARIO 3: ux-tilt-horizon (Cold startup L3 cache -> 0°->78° -> 78°->0° -> warm 0°->78° + orbit)
    // =========================================================================
    } else if (scenario === 'ux-tilt-horizon') {
      // 1. Cold startup settled at global view so startup L3 tiles remain in GPU cache.
      await waitUntil('cold startup settled', s => s.settled, 50000, 50)
      const startupResidentByLevel = await safeEval('window.__terraUxEval.countResidentTexturesByLevel()')

      // 2. Settled near-ground top-down view (0°, 6.0 km) over Taian.
      await setViewAndSettle('topdown-6km', TAIAN_TARGET, 6000, 0, 0, 60000)
      const preTiltResidentByLevel = await safeEval('window.__terraUxEval.countResidentTexturesByLevel()')
      const preTiltState = await getState()
      const preTiltWitness = await safeOracle('pre-tilt-topdown', { committed: true, identity: true })
      await screenshot('pre-tilt-topdown')

      // 3. Cold tilt 0° -> 78° with mid-drag, release, +500ms, +1500ms, +3000ms, auto-cut, and settled witnesses.
      const coldMark = await setPhase('cold-tilt-0-to-78')
      await safeEval('window.__terraProductDemo.viewer.diagnostics.reset(); true')
      let midDragWitness = null
      const coldDrag = await trustedDrag({
        dx: 0,
        dy: -78 / 0.2,
        right: true,
        steps: 26,
        stepMs: 18,
        fx: 0.5,
        fy: 0.72,
        onMidStep: async () => {
          midDragWitness = await safeOracle('tilt-mid-drag', { committed: true, maxWaitMs: 120 })
        }
      })
      const releaseAt = coldDrag.endAt
      // Enable safe auto-witness on every distinct cut/level transition after release
      // (strictly gated on !hal.validating!) so any transient L15/L16->L3 collapse is caught.
      await safeEval('window.__terraUxEval.enableAutoCutWitness(true, 18); true')

      const wRelease = await safeOracle('tilt-release', { committed: true, maxWaitMs: 200, tiltPoint: 'release' })
      // CDP encodes the screenshot independently from Runtime.evaluate.
      // Continue sampling actual ready states during PNG encoding.
      const screenshots = [screenshot('tilt-release')]

      // Observe convergence during the mandatory three-second witness window.
      // Sampling only after the last screenshot puts a 3 s floor on ttTarget.
      // Keep the start of the final uninterrupted settled interval for this cut.
      let settledSince = null
      const sampleTilt = state => {
        if (!state || !state.settled) settledSince = null
        else if (!settledSince || settledSince.desired !== state.desired ||
          settledSince.cutId !== state.cutId) settledSince = state
        return !!settledSince
      }
      const waitOffset = async (offsetMs, tag) => {
        for (;;) {
          const state = await getState()
          if (!state || state.error) throw new Error('cold tilt: ' + (state?.error || 'viewer unavailable'))
          sampleTilt(state)
          const remaining = releaseAt + offsetMs - state.at
          if (remaining <= 5) break
          await sleep(Math.min(50, remaining))
        }
        return safeOracle(tag, { committed: true, maxWaitMs: 250, tiltPoint: 'plus' + offsetMs + 'ms' })
      }
      let w500, w1500, w3000
      try {
        w500 = await waitOffset(500, 'tilt-+500ms')
        w1500 = await waitOffset(1500, 'tilt-+1500ms')
        screenshots.push(screenshot('tilt-+1500ms'))
        w3000 = await waitOffset(3000, 'tilt-+3000ms')
      } finally {
        await Promise.all(screenshots)
      }

      const coldConfirmed = await waitUntil('cold tilt 78 settled', sampleTilt, 70000, 50)
      const coldSettled = settledSince
      await safeEval('window.__terraUxEval.enableAutoCutWitness(false); true')
      const coldEndMark = await setPhase('cold-tilt-witness')
      const wSettled = await safeOracle('tilt-settled', { committed: true, identity: true, tiltPoint: 'settled' })
      await screenshot('tilt-settled')
      const coldDiag = await safeEval('window.__terraProductDemo.viewer.diagnostics.snapshot()')

      // 4. Pullback 78° -> 0°
      await setPhase('pullback-78-to-0')
      await trustedDrag({ dx: 0, dy: 78 / 0.2, right: true, steps: 20, stepMs: 16, fx: 0.5, fy: 0.30 })
      await waitUntil('pullback 0 settled', s => s.settled && s.view.tiltDegrees < 0.5, 50000, 50)

      // 5. Warm re-tilt 0° -> 78° (ZERO pixel readbacks during drag for pure inputToSubmit P95!)
      const warmMark = await setPhase('warm-retilt-0-to-78')
      await safeEval('window.__terraProductDemo.viewer.diagnostics.reset(); true')
      const warmDrag = await trustedDrag({ dx: 0, dy: -78 / 0.2, right: true, steps: 20, stepMs: 16, fx: 0.5, fy: 0.72 })
      const warmAfterDrag = await getState()
      const warmSettled = await waitUntil('warm retilt 78 settled', s => s.settled, 50000, 40)
      const warmDiag = await safeEval('window.__terraProductDemo.viewer.diagnostics.snapshot()')
      await setPhase('warm-retilt-witness')
      const wWarmSettled = await safeOracle('warm-retilt-settled', { committed: true })

      // 6. Warm heading orbit +60° at 78° (ZERO pixel readbacks during drag!)
      await setPhase('warm-orbit-heading')
      await safeEval('window.__terraProductDemo.viewer.diagnostics.reset(); true')
      const orbitDrag = await trustedDrag({ dx: 60 / 0.25, dy: 0, right: true, steps: 16, stepMs: 16, fx: 0.40, fy: 0.55 })
      const orbitSettled = await waitUntil('warm orbit settled', s => s.settled, 50000, 40)
      const orbitDiag = await safeEval('window.__terraProductDemo.viewer.diagnostics.snapshot()')
      await setPhase('warm-orbit-witness')
      const wOrbitSettled = await safeOracle('warm-orbit-settled', { committed: true })

      const trace = await fetchTelemetrySlice()
      const coldFrames = trace.frames.filter(f => f.label === 'cold-tilt-0-to-78')
      const postReleaseFrames = coldFrames.filter(f => f.at >= releaseAt)
      const coldWitnesses = trace.witnesses.filter(w => w.label === 'cold-tilt-0-to-78' || w.tag === 'tilt-settled')
      const postReleaseWitnesses = coldWitnesses.filter(w => w.at >= releaseAt)

      const checkpointMap = {
        midDrag: midDragWitness,
        release: wRelease,
        plus500ms: w500,
        plus1500ms: w1500,
        plus3000ms: w3000,
        settled: wSettled
      }
      const l0TerrainPct = {}
      const l0ImageryPct = {}
      for (const [k, w] of Object.entries(checkpointMap)) {
        l0TerrainPct[k] = w && w.executed ? w.all.l0TerrainPct : null
        l0ImageryPct[k] = w && w.executed ? w.all.l0ImageryPct : null
      }
      const timedKeys = ['midDrag', 'release', 'plus500ms', 'plus1500ms', 'plus3000ms']
      if (wSettled.screenDetail) for (const k of timedKeys.slice(1)) {
        const sample = checkpointMap[k]
        if (!sample?.executed) wSettled.screenDetail[k] = {unavailable: sample?.skippedReason || 'skipped'}
      }
      const validL0Terrain = timedKeys.map(k => l0TerrainPct[k]).filter(Number.isFinite)
      const validL0Imagery = timedKeys.map(k => l0ImageryPct[k]).filter(Number.isFinite)
      const maxL0TerrainPct = validL0Terrain.length ? Math.max(...validL0Terrain) : null
      const maxL0ImageryPct = validL0Imagery.length ? Math.max(...validL0Imagery) : null

      const fgReg = analyzeForegroundRegression(
        preTiltWitness,
        postReleaseWitnesses,
        postReleaseFrames,
        preTiltState.lastFrame
      )

      // Horizon first detail:
      // 1) horizonL0ClearedMs: first witness after release with L0 imagery < 30% (even if L3 blur)
      // 2) horizonFirstDetailMs: first witness after release with L0 imagery < 30% AND NOT collapsed (fgP50 >= preTilt - 2 or max >= 8)
      const clearedWitness = postReleaseWitnesses.find(w => w.executed && w.all.l0ImageryPct < 30)
      const minDetailLevel = Math.max(8, (fgReg.preTiltFgP50Level || 12) - 2)
      const trueDetailWitness = postReleaseWitnesses.find(w =>
        w.executed && w.all.l0ImageryPct < 30 && (w.foreground.p50Level ?? 0) >= minDetailLevel
      )
      const horizonL0ClearedMs = clearedWitness ? round(clearedWitness.at - releaseAt) : null
      const horizonFirstDetailMs = trueDetailWitness ? round(trueDetailWitness.at - releaseAt) : round(coldSettled.at - releaseAt)

      const coldNet = summarizeNetworkWindow(trace.network, 'cold-tilt-0-to-78', releaseAt, coldSettled.at, trace.imageryTransfers)
      const coldGpu = peakGpuForFrames(coldFrames)
      const coldTtTargetMs = round(coldSettled.at - releaseAt)

      const warmFrames = trace.frames.filter(f => f.label === 'warm-retilt-0-to-78')
      const warmNet = summarizeNetworkWindow(trace.network, 'warm-retilt-0-to-78',
        warmDrag.endAt, warmSettled.at, trace.imageryTransfers)
      const warmProg = analyzeProgressiveSteps(warmFrames, warmDrag.endAt, warmSettled.at, warmAfterDrag.lastFrame)
      const warmInput = analyzeInputLatency(trace.events, trace.flushes, warmFrames, 'warm-retilt-0-to-78')
      const warmInputP95 = round(warmInput.flushToSubmitMs.p95 ?? warmInput.eventToSubmitMs.p95 ?? warmDiag?.frameCoordinator?.inputToSubmit?.p95Ms)

      const orbitFrames = trace.frames.filter(f => f.label === 'warm-orbit-heading')
      const orbitNet = summarizeNetworkWindow(trace.network, 'warm-orbit-heading',
        orbitDrag.endAt, orbitSettled.at, trace.imageryTransfers)
      const orbitInput = analyzeInputLatency(trace.events, trace.flushes, orbitFrames, 'warm-orbit-heading')
      const orbitInputP95 = round(orbitInput.flushToSubmitMs.p95 ?? orbitInput.eventToSubmitMs.p95 ?? orbitDiag?.frameCoordinator?.inputToSubmit?.p95Ms)

      const coldSurfaceFailures = (coldEndMark.counters.surfaceFailures || 0) - (coldMark.counters.surfaceFailures || 0)
      const totalSurfaceFailures = trace.surfaceMetrics ? trace.surfaceMetrics.surfaceFailures : 0
      const maxAtomicMs = round(Math.max(
        coldDiag?.tasks?.maximumAtomicMs || 0,
        warmDiag?.tasks?.maximumAtomicMs || 0,
        orbitDiag?.tasks?.maximumAtomicMs || 0
      ))

      report.checkpoints = {
        preTilt: preTiltWitness,
        ...checkpointMap,
        autoCutWitnesses: postReleaseWitnesses.filter(w => w.tag.startsWith('auto-cut')).map(w => ({
          tag: w.tag,
          offsetMs: round(w.at - releaseAt),
          cutId: w.cutId,
          l0TerrainPct: w.all.l0TerrainPct,
          l0ImageryPct: w.all.l0ImageryPct,
          fgP50: w.foreground.p50Level,
          fgMax: w.foreground.maxLevel,
          allMax: w.all.maxImageryLevel,
          gpuTotalMiB: round(w.gpu.totalBytes / MiB, 2),
          gpuGeomMiB: round(w.gpu.geometryBytes / MiB, 2)
        })),
        warmSettled: wWarmSettled,
        orbitSettled: wOrbitSettled
      }

      report.metrics = {
        startupResidentTexturesByLevel: startupResidentByLevel,
        preTiltResidentTexturesByLevel: preTiltResidentByLevel,
        startupL3PresentBeforeTilt: (preTiltResidentByLevel['3'] || 0) > 0,
        coldTilt: {
          releaseAt,
          foregroundComparison: 'Screen positions stay fixed while terrain features may move.',
          achievedTiltDegrees: round(coldSettled.view.tiltDegrees, 2),
          l0TerrainPctByCheckpoint: l0TerrainPct,
          l0ImageryPctByCheckpoint: l0ImageryPct,
          maxL0TerrainPct,
          maxL0ImageryPct,
          foregroundRegression: fgReg,
          horizonL0ClearedMs,
          horizonFirstDetailMs,
          ttTargetMs: coldTtTargetMs,
          confirmedAfterWitnessMs: round(coldConfirmed.at - releaseAt),
          terrain200: coldNet.terrain200,
          terrain404: coldNet.terrain404,
          terrain404Ratio: coldNet.terrain404Ratio,
          imagery200: coldNet.imagery200,
          imageryByLevel: coldNet.imageryByLevel,
          imageryLatencyMs: coldNet.imageryLatencyMs,
          requestWindows: coldNet.windows,
          residency: coldDiag?.imagery,
          workerExchanges: (coldEndMark.counters.exchanges || 0) - (coldMark.counters.exchanges || 0),
          gpu: coldGpu,
          surfaceFailures: coldSurfaceFailures
        },
        warmRetilt: {
          network: warmNet,
          residency: warmDiag?.imagery,
          ttfiMs: warmProg.ttfiMs,
          ttTargetMs: round(warmSettled.at - warmDrag.endAt),
          inputTimings: warmInput,
          inputToSubmitP95Ms: warmInputP95,
          sdkInputToSubmitP95Ms: round(warmDiag?.frameCoordinator?.inputToSubmit?.p95Ms),
          gpu: peakGpuForFrames(warmFrames)
        },
        warmOrbit: {
          network: orbitNet,
          residency: orbitDiag?.imagery,
          ttTargetMs: round(orbitSettled.at - orbitDrag.endAt),
          inputTimings: orbitInput,
          inputToSubmitP95Ms: orbitInputP95,
          sdkInputToSubmitP95Ms: round(orbitDiag?.frameCoordinator?.inputToSubmit?.p95Ms),
          gpu: peakGpuForFrames(orbitFrames)
        },
        maximumAtomicMs: maxAtomicMs,
        lifetimeMaximumAtomicMs: round(orbitDiag?.tasks?.lifetimeMaximumAtomicMs),
        lifetimeMaximumAtomicOperation: orbitDiag?.tasks?.lifetimeMaximumAtomicOperation,
        maximumAtomicOperation: [coldDiag, warmDiag, orbitDiag].map(d => d?.tasks)
          .sort((a, b) => (b?.maximumAtomicMs || 0) - (a?.maximumAtomicMs || 0))[0]?.maximumAtomicOperation,
        totalSurfaceFailures,
        lru: {
          hits: trace.pipelineMetrics ? trace.pipelineMetrics.cacheHits : 0,
          evictions: trace.pipelineMetrics ? trace.pipelineMetrics.evicted : 0
        }
      }

      const g = TARGET_GATES.tiltHorizon
      const ttTargetMax = isFastProfile ? g.ttTargetMsMaxFast : g.ttTargetMsMaxRealistic
      report.gates = [
        gate('tilt.maxL0TerrainPct', maxL0TerrainPct !== null && maxL0TerrainPct <= g.maxL0TerrainPct, maxL0TerrainPct, `<= ${g.maxL0TerrainPct}%`),
        gate('tilt.maxL0ImageryPct', maxL0ImageryPct !== null && maxL0ImageryPct <= g.maxL0ImageryPct, maxL0ImageryPct, `<= ${g.maxL0ImageryPct}%`),
        gate('tilt.noForegroundCollapse', !fgReg.foregroundCollapseDetected,
          {
            nonBlankFgDrop: fgReg.foregroundNonBlankDropLevels,
            allMaxPixelDrop: fgReg.allMaxPixelDropLevels,
            drawDrop: fgReg.drawLevelMaxDropLevels,
            collapsedLevel: fgReg.minPostTiltNonBlankFgP50Level,
            collapseDurationMs: fgReg.foregroundCollapseDurationMs
          },
          `drop <= ${g.foregroundMaxDropLevels} levels, collapseMs == 0`),
        gate('tilt.horizonFirstDetailMs', horizonFirstDetailMs !== null && horizonFirstDetailMs <= g.horizonFirstDetailMsMax,
          horizonFirstDetailMs, `<= ${g.horizonFirstDetailMsMax} ms`),
        gate('tilt.ttTargetMs', coldTtTargetMs <= ttTargetMax, coldTtTargetMs, `<= ${ttTargetMax} ms`),
        gate('tilt.terrain404Count', coldNet.terrain404 <= g.terrain404CountMax, coldNet.terrain404, `<= ${g.terrain404CountMax}`),
        gate('tilt.terrain404Ratio', coldNet.terrain404Ratio <= g.terrain404RatioMax, coldNet.terrain404Ratio, `<= ${g.terrain404RatioMax}`),
        gate('tilt.peakGpuGeometryMiB', coldGpu.peakGpuGeometryMiB <= g.peakGpuGeometryMiBMax,
          coldGpu.peakGpuGeometryMiB, `<= ${g.peakGpuGeometryMiBMax} MiB`),
        gate('tilt.peakGpuTotalMiB', coldGpu.peakGpuTotalMiB <= g.peakGpuTotalMiBMax,
          coldGpu.peakGpuTotalMiB, `<= ${g.peakGpuTotalMiBMax} MiB`),
        gate('tilt.warmRetiltInputP95Ms', warmInputP95 !== null && warmInputP95 <= g.inputToSubmitP95MsMax,
          warmInputP95, `<= ${g.inputToSubmitP95MsMax} ms`),
        gate('tilt.warmOrbitInputP95Ms', orbitInputP95 !== null && orbitInputP95 <= g.inputToSubmitP95MsMax,
          orbitInputP95, `<= ${g.inputToSubmitP95MsMax} ms`),
        domInputGate('tilt.warmRetiltDomToSubmitP95Ms', warmInput, g.inputToSubmitP95MsMax),
        domInputGate('tilt.warmOrbitDomToSubmitP95Ms', orbitInput, g.inputToSubmitP95MsMax),
        gate('tilt.maximumAtomicMs', maxAtomicMs <= g.maximumAtomicMsMax, maxAtomicMs, `<= ${g.maximumAtomicMsMax} ms`),
        gate('tilt.surfaceFailures', totalSurfaceFailures === 0, totalSurfaceFailures, '== 0')
      ]

    // =========================================================================
    // SCENARIO 4: ux-mixed-interrupt-tail (Continuous zoom+pan+tilt+switch under tail latency)
    // =========================================================================
    } else if (scenario === 'ux-mixed-interrupt-tail') {
      await waitUntil('cold startup settled', s => s.settled, 50000, 50)
      await setViewAndSettle('mixed-start-18km', TAIAN_TARGET, 18000, 20, 0, 55000)

      const startMark = await setPhase('mixed-interrupt-burst')
      await safeEval('window.__terraProductDemo.viewer.diagnostics.reset(); true')
      const beforeBurst = await getState()
      const burstStartAt = beforeBurst.at

      // Continuous impatient gesture stream WITHOUT waiting for settle between actions.
      await trustedWheelBurst(6, -120, 22, 0.5, 0.5)
      await sleep(450)
      await trustedDrag({ dx: 110, dy: 60, right: false, steps: 8, stepMs: 20, fx: 0.52, fy: 0.58 })
      await sleep(450)
      await trustedDrag({ dx: 30 / 0.25, dy: -45 / 0.2, right: true, steps: 12, stepMs: 18, fx: 0.5, fy: 0.65 })
      await sleep(700)

      // Mid-load imagery source switch to Blue Marble then back to Tianditu.
      await safeEval(`(() => {
        const v = window.__terraProductDemo.viewer
        v.imagery.setSource(window.TerraWebSdk.imagery.resolveImageryProfile('blue-marble', '', 'blue-marble', location.origin))
        return true
      })()`)
      await sleep(550)
      await safeEval(`(() => {
        const v = window.__terraProductDemo.viewer
        v.imagery.setSource(window.TerraWebSdk.imagery.resolveImageryProfile('tianditu-img-c', '', 'tianditu-img-c', location.origin))
        return true
      })()`)
      await sleep(350)

      // Pullback + zoom-out to recover final settled view.
      await trustedDrag({ dx: 0, dy: 35 / 0.2, right: true, steps: 10, stepMs: 18, fx: 0.5, fy: 0.35 })
      await trustedWheelBurst(4, 120, 22, 0.5, 0.5, true)

      const settleMark = await setPhase('mixed-interrupt-settle')
      const finalSettled = await waitUntil('mixed final settled', s => s.settled && s.sourceId === 'tianditu-img-c', 70000, 50)
      const afterDiag = await safeEval('window.__terraProductDemo.viewer.diagnostics.snapshot()')
      const endMark = await setPhase('mixed-witness')
      const finalWitness = await safeOracle('mixed-settled', { committed: true, identity: true })
      await screenshot('mixed-settled')

      const trace = await fetchTelemetrySlice()
      const activeLabels = new Set(['mixed-interrupt-burst', 'mixed-interrupt-settle'])
      const runFrames = trace.frames.filter(f => activeLabels.has(f.label))
      const burstFrames = trace.frames.filter(f => f.label === 'mixed-interrupt-burst')
      const runEvents = trace.events.filter(e => activeLabels.has(e.label))
      const runFlushes = trace.flushes.filter(f => activeLabels.has(f.label))
      const input = analyzeInputLatency(runEvents, runFlushes, runFrames, null)
      const inputP95 = round(input.flushToSubmitMs.p95 ?? input.eventToSubmitMs.p95 ?? afterDiag?.frameCoordinator?.inputToSubmit?.p95Ms)

      const progSlow = analyzeProgressiveSteps(runFrames, burstStartAt, finalSettled.at, beforeBurst.lastFrame)
      // The gated window spans two source changes and a pullback. Report the
      // final view separately to reveal refinement below an earlier zoom peak.
      const lastSubmit = input.complete ? Math.max(...input.receipts.map(e => e.submitted)) : null
      const tailStart = lastSubmit ?? settleMark.at
      const tailAnchor = runFrames.findLast(f => f.at <= tailStart)
      const tail = analyzeProgressiveSteps(runFrames, tailStart, finalSettled.at, tailAnchor)
      const fixedGate = mixedProgressGate(finalWitness.fixedProgress, lastSubmit, finalSettled.at)
      const net = summarizeNetworkWindow(trace.network.filter(x => activeLabels.has(x.label)), null)
      const cancelledStages = trace.stages.filter(s => activeLabels.has(s.label) && s.type === 'cancelled').length
      const abortedRequests = net.terrainAborted + net.imageryAborted
      const abortedOrCancelled = cancelledStages + abortedRequests

      const lruHits = (endMark.counters.lruHits || 0) - (startMark.counters.lruHits || 0)
      const lruEvictions = (endMark.counters.lruEvictions || 0) - (startMark.counters.lruEvictions || 0)
      const lruTotal = lruHits + lruEvictions
      const lruHitRatio = lruTotal > 0 ? round(lruHits / lruTotal, 4) : 1
      const surfaceFailures = (endMark.counters.surfaceFailures || 0) - (startMark.counters.surfaceFailures || 0)
      const maxAtomicMs = round(afterDiag?.tasks?.maximumAtomicMs)
      const gpu = peakGpuForFrames(runFrames)

      report.checkpoints.settled = finalWitness
      if (process.env.TERRA_UX_TRACE_TILES === '1') {
        report.burstChanges = [beforeBurst.lastFrame, ...burstFrames]
          .filter((f, i, a) => f && f.sig !== a[i - 1]?.sig).slice(0, 180)
          .map(f => [round(f.at - burstStartAt), f.cutId, f.maxImageryLevel,
            f.meanImageryLevel, f.detailDraws, f.uniqueTextures])
      }
      report.metrics = {
        burstDurationMs: round(settleMark.at - burstStartAt),
        settleAfterBurstMs: round(finalSettled.at - settleMark.at),
        inputTimings: input,
        inputToSubmitP95Ms: inputP95,
        inputToSubmitMaxMs: round(input.flushToSubmitMs.max ?? input.eventToSubmitMs.max),
        sdkInputToSubmitP95Ms: round(afterDiag?.frameCoordinator?.inputToSubmit?.p95Ms),
        allInputTrusted: input.allTrusted,
        eventCount: input.eventCount,
        maximumAtomicMs: maxAtomicMs,
        maximumAtomicOperation: afterDiag?.tasks?.maximumAtomicOperation,
        lifetimeMaximumAtomicMs: round(afterDiag?.tasks?.lifetimeMaximumAtomicMs),
        lifetimeMaximumAtomicOperation: afterDiag?.tasks?.lifetimeMaximumAtomicOperation,
        progressiveStepsDuringSlowLoad: progSlow.progressiveStepCount,
        maxVisualFreezeMs: progSlow.maxVisualFreezeMs,
        improvementTimeline: progSlow.improvementTimestamps.slice(0, 20),
        postBurst: {
          lastSubmit,
          settledAfterSubmitMs: lastSubmit === null ? null : round(finalSettled.at - lastSubmit),
          visibleTargetMs: fixedGate.observed === null ? null : round(finalWitness.fixedProgress.readyAt - lastSubmit),
          fixedPoseProgressiveSteps: fixedGate.observed,
          initialLevel: tailAnchor?.maxImageryLevel,
          finalLevel: finalSettled.lastFrame?.maxImageryLevel,
          progressiveSteps: tail.progressiveStepCount,
          progressiveImagerySteps: tail.progressiveImageryStepCount,
          maxVisualFreezeMs: tail.maxVisualFreezeMs,
          improvementTimeline: tail.improvementTimestamps.slice(0, 20)
        },
        cancelledStages,
        abortedRequests,
        abortedOrCancelledWork: abortedOrCancelled,
        surfaceFailures,
        lru: {
          hits: lruHits,
          evictions: lruEvictions,
          hitRatio: lruHitRatio,
          sessionTotalHits: trace.pipelineMetrics ? trace.pipelineMetrics.cacheHits : 0,
          sessionTotalEvictions: trace.pipelineMetrics ? trace.pipelineMetrics.evicted : 0
        },
        network: net,
        gpu,
        burstFrameCount: burstFrames.length,
        finalSettled: finalSettled.settled,
        finalWrongSourcePixels: finalWitness.executed ? finalWitness.all.wrongSource : null
      }

      const g = TARGET_GATES.mixedInterruptTail
      report.gates = [
        gate('mixed.inputToSubmitP95Ms', inputP95 !== null && inputP95 <= g.inputToSubmitP95MsMax, inputP95, `<= ${g.inputToSubmitP95MsMax} ms`),
        domInputGate('mixed.domToSubmitP95Ms', input, g.inputToSubmitP95MsMax),
        gate('mixed.maximumAtomicMs', maxAtomicMs !== null && maxAtomicMs <= g.maximumAtomicMsMax, maxAtomicMs, `<= ${g.maximumAtomicMsMax} ms`),
        gate('mixed.progressiveSteps', progSlow.progressiveStepCount >= g.minProgressiveStepsDuringSlowLoad,
          progSlow.progressiveStepCount, `>= ${g.minProgressiveStepsDuringSlowLoad}`),
        fixedGate,
        gate('mixed.surfaceFailures', surfaceFailures <= g.surfaceFailuresMax, surfaceFailures, `<= ${g.surfaceFailuresMax}`),
        gate('mixed.cleanCancellation', abortedOrCancelled >= g.minAbortedOrCancelledWork,
          { cancelledStages, abortedRequests }, `>= ${g.minAbortedOrCancelledWork}`),
        gate('mixed.lruHitRatio', lruHitRatio >= g.minLruHitRatio, lruHitRatio, `>= ${g.minLruHitRatio}`),
        gate('mixed.lruEvictions', lruEvictions <= g.maxLruEvictions, lruEvictions, `<= ${g.maxLruEvictions}`),
        gate('mixed.finalSettled', finalSettled.settled, finalSettled.settled, '== true'),
        gate('mixed.finalWrongSourcePixels', finalWitness.executed && finalWitness.all.wrongSource === 0,
          finalWitness.executed ? finalWitness.all.wrongSource : 'skipped', '== 0')
      ]
    } else {
      throw new Error('Unknown TERRA_UX_SCENARIO: ' + scenario)
    }

    // Global WebGL safety gate enforced across EVERY scenario.
    report.oracleStats = await safeEval('window.__terraUxEval ? window.__terraUxEval.oracleStats : null')
    report.slowUploads = await safeEval('window.__terraUxEval?.slowUploads || []')
    if (networkProfile === 'live-18766' && process.env.TERRA_UX_TERRAIN_CATALOGS) {
      // Inspect buffered same-origin patch responses once, after the measured gestures.
      const rows = await safeEval(String.raw`performance.getEntriesByType('resource').flatMap(r => {
        if (!r.name.startsWith(location.origin + '/terra/v1/datasets/globe/patches/')) return []
        const m = new URL(r.name).pathname.match(/^\/terra\/v1\/datasets\/globe\/patches\/(-?\d+)\/(-?\d+)\/(-?\d+)$/)
        return m ? [{key: [2, ...m.slice(1).map(Number)], status: r.responseStatus ?? null}] : []
      })`)
      const known = new Set()
      for (const file of JSON.parse(process.env.TERRA_UX_TERRAIN_CATALOGS)) {
        for (const r of JSON.parse(fs.readFileSync(file, 'utf8')).records) known.add(r.key.join('/'))
      }
      report.fixtureOutsideCapturePatches = rows.filter(r => !known.has(r.key.join('/')))
    }
    if (process.env.TERRA_UX_TRACE_TILES === '1') report.tiles = await safeEval('window.__terraUxEval.tileTrace.finish()')
    report.gates.push(
      gate(
        'webgl.zeroOracleWhileValidating',
        report.oracleStats && report.oracleStats.oracleCallsWhileValidating === 0,
        report.oracleStats ? report.oracleStats.oracleCallsWhileValidating : 'missing',
        '== 0'
      )
    )
    report.gatesPassed = report.gates.every(row => row.passed)
    report.harnessPassed = true
  } catch (error) {
    report.error = String(error && error.stack ? error.stack : error)
    report.harnessPassed = false
    try {
      report.failureState = await getState()
      report.requestErrors = await safeEval(`(window.__terraUxEval?.network || [])
        .filter(row => !row.aborted && (row.errorName || !row.status || row.status >= 500))
        .slice(-16).map(({label,kind,level,status,errorName,durationMs}) =>
          ({label,kind,level,status,errorName,durationMs}))`)
    } catch (_) {}
  } finally {
    if (scriptIdentifier) {
      try { await call('Page.removeScriptToEvaluateOnNewDocument', { identifier: scriptIdentifier }) } catch (_) {}
    }
    try {
      if (!report.oracleStats) {
        report.oracleStats = await safeEval('window.__terraUxEval ? window.__terraUxEval.oracleStats : null')
      }
    } catch (_) {}
    try {
      report.cleanup = await safeEval(`(async () => {
        if (window.__terraUxEval) window.__terraUxEval.enableAutoCutWitness(false)
        const demo = window.__terraProductDemo
        const v = demo && demo.viewer
        if (!v) return { cpu: 0, gpu: 0, requests: 0, core: true, note: 'viewer_not_created' }
        demo.destroy()
        await v.destroy()
        const r = v.diagnostics.snapshot().resources
        return { cpu: r.cpuBytes, gpu: r.gpuBytes, requests: r.physicalInFlight, core: r.coreDrained }
      })()`)
      assert.deepStrictEqual(
        { cpu: report.cleanup.cpu, gpu: report.cleanup.gpu, requests: report.cleanup.requests, core: report.cleanup.core },
        { cpu: 0, gpu: 0, requests: 0, core: true }
      )
      report.gates.push(gate('cleanup.zeroResources', true, report.cleanup, '{cpu:0,gpu:0,requests:0,core:true}'))
    } catch (error) {
      report.harnessPassed = false
      report.cleanupError = String(error)
      report.gates.push(gate('cleanup.zeroResources', false, report.cleanup || report.cleanupError, '{cpu:0,gpu:0,requests:0,core:true}'))
    }
    report.gatesPassed = report.harnessPassed && report.gates.every(row => row.passed)
    save()
    try {
      await safeEval('document.documentElement.dataset.terraEvidenceStatus = ' + JSON.stringify(report.harnessPassed ? 'passed' : 'failed'))
    } catch (_) {}
  }
}
