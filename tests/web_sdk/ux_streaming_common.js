'use strict'

// Shared telemetry, WebGL-safe pixel oracle gating, foreground regression
// analysis, and hard-gate scoring for the Terra SDK UX & Streaming Evaluation
// Suite. Purely observational: never modifies SDK scheduling, budgets, or GL
// rendering behavior.

function percentile(values, fraction) {
  if (!values || !values.length) return null
  const sorted = values.slice().sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))
  return sorted[index]
}

function summarizeDistribution(values) {
  if (!values || !values.length) {
    return { count: 0, min: null, p50: null, p95: null, p99: null, max: null }
  }
  const sorted = values.slice().sort((a, b) => a - b)
  const pick = p => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))]
  return {
    count: sorted.length,
    min: sorted[0],
    p50: pick(0.5),
    p95: pick(0.95),
    p99: pick(0.99),
    max: sorted[sorted.length - 1]
  }
}

function weightedPercentileFromHistogram(hist, fraction) {
  const entries = Object.entries(hist || {})
    .map(([k, v]) => [Number(k), Number(v)])
    .filter(([k, v]) => Number.isFinite(k) && v > 0)
    .sort((a, b) => a[0] - b[0])
  if (!entries.length) return null
  const total = entries.reduce((sum, [, v]) => sum + v, 0)
  if (!total) return null
  const target = total * fraction
  let acc = 0
  for (const [level, count] of entries) {
    acc += count
    if (acc >= target) return level
  }
  return entries[entries.length - 1][0]
}

function round(value, digits = 2) {
  if (!Number.isFinite(value)) return null
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

// Builds a self-contained browser bootstrap script intended for
// Page.addScriptToEvaluateOnNewDocument so frame #0 instrumentation attaches on
// the exact tick window.__terraProductDemo is assigned, with zero missed frames.
function buildBootstrapScript(panQualityOracleSource, tileTrace = false) {
  return `(() => {
  if (window.__terraUxEvalBootstrapped) return
  window.__terraUxEvalBootstrapped = true
  try { performance.setResourceTimingBufferSize(30000) } catch (_) {}

  // Load the independent GPU pixel witness (panQualityOracle).
  ${panQualityOracleSource}

  const evalState = window.__terraUxEval = {
    bootAt: performance.now(),
    attachedAt: null,
    viewerCreatedAt: null,
    phase: 'boot',
    phaseMarks: [],
    frames: [],
    transitions: [],
    events: [],
    flushes: [],
    stages: [],
    overviewPasses: [],
    network: [],
    witnesses: [],
    errors: [],
    autoWitness: { enabled: false, maxCaptures: 16, captures: 0, seenSigs: new Set(), retryScheduled: false },
    oracleStats: {
      attempted: 0,
      executed: 0,
      deferredForValidating: 0,
      skippedForValidating: 0,
      oracleCallsWhileValidating: 0,
      totalOracleMs: 0,
      maxOracleMs: 0
    },
    lastSubmission: null,
    lastPaintedCut: null,
    lastRootCut: null,
    lastFrameSummary: null,
    lastSig: null,
    firstPaintAt: null,
    firstDetailAt: null,
    drawMeta: new WeakMap(),
    wrappedTransports: new WeakSet()
  }

  function parseImageryLevel(textureKey) {
    if (typeof textureKey !== 'string') return -1
    const parts = textureKey.split('/')
    if (parts[0] !== 'imagery') return -1
    const z = Number(parts[2])
    if (!Number.isFinite(z)) return -1
    return z + (textureKey.endsWith('/children') ? 1 : 0)
  }

  function parseTerrainLevel(posKey) {
    if (typeof posKey !== 'string') return -1
    const parts = posKey.split('/')
    const level = Number(parts[1])
    return Number.isFinite(level) ? level : -1
  }

  function indexCutDraws(plan, isRoot) {
    if (!plan || !plan.resolved || !plan.spec || !plan.spec.draws) return
    const first = plan.resolved[0]
    if (first && evalState.drawMeta.has(first)) return
    for (let i = 0; i < plan.resolved.length; ++i) {
      const draw = plan.resolved[i]
      const spec = plan.spec.draws[i]
      if (!draw || !spec) continue
      const terrainLevel = parseTerrainLevel(spec.positions)
      const quadLevels = []
      const quadKeys = []
      for (let q = 0; q < 4; ++q) {
        const b = spec.bindings && spec.bindings[q]
        const key = b ? b.texture : ''
        quadKeys.push(key)
        quadLevels.push(parseImageryLevel(key))
      }
      evalState.drawMeta.set(draw, {
        isRoot: !!isRoot,
        terrainLevel,
        quadLevels,
        quadKeys,
        cutId: plan.spec.id
      })
    }
  }

  function summarizeDrawsSafe(scene, submission) {
    const p = scene.pipeline
    const root = p.rootCut
    const painted = p.lastPaintedCut || p.displayedCut
    if (root) indexCutDraws(root, true)
    if (painted) indexCutDraws(painted, painted === root)
    if (p.displayedCut && p.displayedCut !== painted) indexCutDraws(p.displayedCut, p.displayedCut === root)

    const draws = submission.draws || []
    const paintedOnly = draws
    let detailDraws = 0
    let maxTerrainLevel = 0
    let maxImageryLevel = 0
    let minNonRootImageryLevel = Infinity
    let weightedLevelSum = 0
    let weightedCount = 0
    let nonRootQuads = 0
    let rootQuads = 0
    const hist = {}
    const textures = new Set()

    for (let i = 0; i < paintedOnly.length; ++i) {
      const draw = paintedOnly[i]
      const meta = evalState.drawMeta.get(draw)
      if (!meta) continue
      if (!meta.isRoot && meta.terrainLevel > 0) ++detailDraws
      if (meta.terrainLevel > maxTerrainLevel) maxTerrainLevel = meta.terrainLevel
      const subs = Array.isArray(draw.subtiles) && draw.subtiles.length ? draw.subtiles : null
      if (subs) {
        for (let s = 0; s < subs.length; ++s) {
          const st = subs[s]
          const key = st && typeof st.textureKey === 'string' ? st.textureKey : null
          const level = key ? parseImageryLevel(key) : -1
          if (key) textures.add(key)
          if (level < 0) continue
          const w = st.count > 0 ? st.count : 1
          hist[level] = (hist[level] || 0) + 1
          weightedLevelSum += level * w
          weightedCount += w
          if (level > maxImageryLevel) maxImageryLevel = level
          if (level > 0) {
            ++nonRootQuads
            if (level < minNonRootImageryLevel) minNonRootImageryLevel = level
          } else {
            ++rootQuads
          }
        }
      } else for (let q = 0; q < 4; ++q) {
        // Support both legacy static spec bindings and future decoupled dynamic draw bindings.
        let level = meta.quadLevels[q]
        let key = meta.quadKeys[q]
        const dyn = draw.bindings && draw.bindings[q]
        if (dyn && typeof dyn.textureKey === 'string' && dyn.textureKey !== key) {
          key = dyn.textureKey
          level = parseImageryLevel(key)
        }
        if (key) textures.add(key)
        if (level < 0) continue
        hist[level] = (hist[level] || 0) + 1
        weightedLevelSum += level
        weightedCount += 1
        if (level > maxImageryLevel) maxImageryLevel = level
        if (level > 0) {
          ++nonRootQuads
          if (level < minNonRootImageryLevel) minNonRootImageryLevel = level
        } else {
          ++rootQuads
        }
      }
    }
    evalState.tileTrace?.bind(textures)
    const meanImageryLevel = weightedCount ? weightedLevelSum / weightedCount : 0
    const isRootOnly = !painted || painted === root || detailDraws === 0
    const cutId = painted && painted.spec ? painted.spec.id : null
    const viewVersion = painted && painted.spec ? painted.spec.viewVersion : null
    const sig = [
      cutId,
      detailDraws,
      maxTerrainLevel,
      maxImageryLevel,
      nonRootQuads,
      Math.round(meanImageryLevel * 10),
      textures.size
    ].join(':')
    return {
      cutId,
      viewVersion,
      isRootOnly,
      totalDraws: draws.length,
      rootPrefixDraws: 0,
      detailDraws,
      maxTerrainLevel,
      maxImageryLevel,
      minNonRootImageryLevel: Number.isFinite(minNonRootImageryLevel) ? minNonRootImageryLevel : 0,
      meanImageryLevel: Math.round(meanImageryLevel * 100) / 100,
      nonRootQuads,
      rootQuads,
      uniqueTextures: textures.size,
      levelHistogram: hist,
      sig
    }
  }

  function classifyUrl(url) {
    let pathname = ''
    try { pathname = new URL(url, location.href).pathname } catch (_) { pathname = String(url || '') }
    if (pathname.includes('/terra/v1/datasets/') && (pathname.includes('/patches/') || pathname.includes('/detail/') || pathname.includes('/roots/'))) {
      return { kind: 'terrain', pathname, isRoot: pathname.includes('/roots/') }
    }
    if (pathname.includes('/terra/v1/imagery/')) {
      const m = pathname.match(/\\/terra\\/v1\\/imagery\\/([^/]+(?:\\/[^/]+)?)\\/(\\d+)\\/(\\d+)\\/(\\d+)/)
      return { kind: 'imagery', pathname, level: m ? Number(m[2]) : null }
    }
    if (pathname.includes('/manifest')) {
      return { kind: 'manifest', pathname }
    }
    return { kind: 'other', pathname }
  }

  // Preserve the individual upstream responses in the scorecard when the
  // proxy multiplexes them over one HTTP connection. The first/last times
  // remain measured at the browser and server occupancy is kept separate.
  const tracedBatches = new WeakMap()
  function wrapBatch(transport) {
    if (!transport.fetchBatch || tracedBatches.get(transport) === transport.fetchBatch) return
    const batch = transport.fetchBatch.bind(transport)
    transport.fetchBatch = function (urls, maxBytes, emit) {
      const label = evalState.phase
      const startedAt = performance.now()
      const rows = urls.map(url => {
        const info = classifyUrl(url)
        return {level: info.level, tile: evalState.tileTrace?.start(info.pathname, true)}
      })
      function record(i, status, size, start, end, aborted, origin) {
        const row = rows[i]
        if (!row) return
        rows[i] = null
        const at = performance.now()
        if (row.tile) Object.assign(row.tile, {status, end: at, aborted})
        if (evalState.network.length < 30000) evalState.network.push({
          label, kind: 'imagery', level: row.level, status, aborted, bytes: size, startAt: startedAt,
          endAt: at, durationMs: at - startedAt, batch: startedAt, upstreamStart: start, upstreamEnd: end, origin
        })
      }
      const task = batch(urls, maxBytes, (i, status, bytes, start, end, origin) => {
        record(i, status, bytes.byteLength, start, end, false, origin)
        emit(i, status, bytes, start, end)
      })
      task.promise.catch(error => rows.forEach((r, i) => {
        if (r) record(i, 0, 0, null, null, error?.name === 'AbortError')
      }))
      return task
    }
    tracedBatches.set(transport, transport.fetchBatch)
  }

  function wrapTransport(transport) {
    if (!transport || typeof transport.fetch !== 'function' || evalState.wrappedTransports.has(transport)) return
    evalState.wrappedTransports.add(transport)
    wrapBatch(transport)
    const origFetch = transport.fetch.bind(transport)
    transport.fetch = function (url, options) {
      const info = classifyUrl(url)
      const tile = info.kind === 'imagery' && evalState.tileTrace?.start(info.pathname)
      const startedAt = performance.now()
      const label = evalState.phase
      const handle = origFetch(url, options)
      if (handle && handle.promise && typeof handle.promise.then === 'function') {
        handle.promise.then(
          response => {
            wrapBatch(transport)
            if (tile) Object.assign(tile, {status: response?.status, end: performance.now()})
            if (evalState.network.length < 30000) {
              evalState.network.push({
                label,
                kind: info.kind,
                isRoot: !!info.isRoot,
                level: info.level ?? null,
                status: response && Number.isFinite(response.status) ? response.status : 0,
                aborted: false,
                startAt: startedAt,
                endAt: performance.now(),
                durationMs: performance.now() - startedAt,
                bytes: response?.data?.byteLength ?? response?.body?.byteLength ?? 0
              })
            }
          },
          error => {
            const aborted = !!(error && (error.name === 'AbortError' || error.code === 'aborted'))
            if (tile) tile.aborted = aborted
            if (evalState.network.length < 30000) {
              evalState.network.push({
                label,
                kind: info.kind,
                isRoot: !!info.isRoot,
                level: info.level ?? null,
                status: error && Number.isFinite(error.status) ? error.status : 0,
                aborted,
                errorName: error ? (error.name || error.code || 'Error') : 'Error',
                startAt: startedAt,
                endAt: performance.now(),
                durationMs: performance.now() - startedAt,
                bytes: 0
              })
            }
          }
        )
      }
      return handle
    }
  }

  function runSafeOracleSync(tag, options = {}) {
    const demo = window.__terraProductDemo
    const v = demo && demo.viewer
    if (!v || !v.runtime || !v.runtime.scene) return { executed: false, skippedReason: 'no_viewer' }
    const s = v.runtime.scene
    const p = s.pipeline
    const hal = p && p.renderHAL
    if (!hal) return { executed: false, skippedReason: 'no_hal' }

    evalState.oracleStats.attempted += 1
    // CRITICAL WebGL SAFETY GATE: NEVER run panQualityOracle while hal.validating === true.
    if (hal.validating) {
      evalState.oracleStats.skippedForValidating += 1
      return {
        executed: false,
        skippedReason: 'hal_validating',
        at: performance.now(),
        tag,
        label: evalState.phase,
        drawSummary: evalState.lastFrameSummary
      }
    }
    const sub = evalState.lastSubmission
    const currentPainted = p.lastPaintedCut || p.displayedCut
    if (!sub || !sub.draws || !sub.draws.length || !p.displayedCut || !currentPainted ||
        evalState.lastPaintedCut !== currentPainted || evalState.lastRootCut !== p.rootCut || p.surfaceLost) {
      return {
        executed: false,
        skippedReason: 'submission_not_current',
        at: performance.now(),
        tag,
        label: evalState.phase,
        drawSummary: evalState.lastFrameSummary
      }
    }
    if (hal.validating) {
      evalState.oracleStats.oracleCallsWhileValidating += 1
      return { executed: false, skippedReason: 'hal_validating_race' }
    }

    const t0 = performance.now()
    try {
      const committed = options.committed !== undefined ? !!options.committed : true
      const identity = !!options.identity
      const w = window.panQualityOracle(s, sub, committed, true, false)
      const raw = w.levelMap
      delete w.levelMap
      const gl = hal.gl
      const width = gl.drawingBufferWidth
      const height = gl.drawingBufferHeight
      // WebGL gl.readPixels row 0 is the BOTTOM edge of the viewport (near foreground).
      const fgRows = Math.max(1, Math.floor(height * 0.35))
      const fgImagery = {}
      const fgTerrain = {}
      let fgCovered = 0
      let fgPixels = fgRows * width
      for (let y = 0; y < fgRows; ++y) {
        const rowOff = y * width * 4
        for (let x = 0; x < width; ++x) {
          const off = rowOff + x * 4
          if (!raw[off + 3]) continue
          ++fgCovered
          const tl = raw[off] - 1
          const il = raw[off + 1] - 1
          fgTerrain[tl] = (fgTerrain[tl] || 0) + 1
          fgImagery[il] = (fgImagery[il] || 0) + 1
        }
      }
      let spatial = null
      if (identity && !hal.validating) {
        const idW = window.panQualityOracle(s, sub, committed, false, true)
        spatial = idW.spatial
      }
      const durationMs = performance.now() - t0
      evalState.oracleStats.executed += 1
      evalState.oracleStats.totalOracleMs += durationMs
      evalState.oracleStats.maxOracleMs = Math.max(evalState.oracleStats.maxOracleMs, durationMs)

      const allCovered = Math.max(1, w.all.covered)
      const fgCoveredSafe = Math.max(1, fgCovered)
      const pickHistPct = (hist, frac) => {
        const entries = Object.entries(hist).map(([k, c]) => [Number(k), c]).filter(([k, c]) => c > 0).sort((a, b) => a[0] - b[0])
        if (!entries.length) return null
        const total = entries.reduce((a, b) => a + b[1], 0)
        const target = total * frac
        let acc = 0
        for (const [k, c] of entries) { acc += c; if (acc >= target) return k }
        return entries[entries.length - 1][0]
      }
      const fgLevels = Object.keys(fgImagery).map(Number).filter(Number.isFinite)
      const fgNonZeroLevels = fgLevels.filter(z => z > 0)
      const allImgLevels = Object.keys(w.all.imagery).map(Number).filter(Number.isFinite)
      const record = {
        executed: true,
        at: performance.now(),
        tag,
        label: evalState.phase,
        durationMs: Math.round(durationMs * 100) / 100,
        view: v.camera.getView(),
        cutId: currentPainted.spec ? currentPainted.spec.id : null,
        draws: sub.draws.length,
        rootPrefix: 0,
        all: {
          pixels: w.all.pixels,
          covered: w.all.covered,
          coveredPct: Math.round(10000 * w.all.covered / Math.max(1, w.all.pixels)) / 100,
          wrongSource: w.all.wrongSource,
          l0TerrainPct: Math.round(10000 * (w.all.terrain[0] || 0) / allCovered) / 100,
          l0ImageryPct: Math.round(10000 * (w.all.imagery[0] || 0) / allCovered) / 100,
          maxImageryLevel: allImgLevels.length ? Math.max(...allImgLevels) : -1,
          p50ImageryLevel: pickHistPct(w.all.imagery, 0.5),
          terrain: w.all.terrain,
          imagery: w.all.imagery
        },
        foreground: {
          pixels: fgPixels,
          covered: fgCovered,
          l0TerrainPct: Math.round(10000 * (fgTerrain[0] || 0) / fgCoveredSafe) / 100,
          l0ImageryPct: Math.round(10000 * (fgImagery[0] || 0) / fgCoveredSafe) / 100,
          p50Level: pickHistPct(fgImagery, 0.5),
          p90Level: pickHistPct(fgImagery, 0.9),
          maxLevel: fgLevels.length ? Math.max(...fgLevels) : -1,
          minNonZeroLevel: fgNonZeroLevels.length ? Math.min(...fgNonZeroLevels) : -1,
          imagery: fgImagery
        },
        spatial,
        gpu: {
          totalBytes: p.gpuBytes,
          textureBytes: p.gpuTextureBytes,
          geometryBytes: p.gpuBytes - p.gpuTextureBytes - (p.gpuFeedbackBytes || 0),
          feedbackBytes: p.gpuFeedbackBytes || 0
        }
      }
      evalState.witnesses.push(record)
      return record
    } catch (error) {
      evalState.errors.push({ at: performance.now(), where: 'safeOracle:' + tag, error: String(error) })
      return { executed: false, skippedReason: 'oracle_error', error: String(error), tag }
    }
  }

  evalState.requestSafeOracle = async function (tag, options = {}) {
    const maxWaitMs = Number.isFinite(options.maxWaitMs) ? options.maxWaitMs : 350
    const start = performance.now()
    const demo = window.__terraProductDemo
    const p = demo && demo.viewer && demo.viewer.runtime && demo.viewer.runtime.scene && demo.viewer.runtime.scene.pipeline
    const hal = p && p.renderHAL
    if (!hal) return { executed: false, skippedReason: 'no_hal' }

    let waited = false
    while (performance.now() - start < maxWaitMs) {
      const currentPainted = p.lastPaintedCut || p.displayedCut
      const subReady = !!(evalState.lastSubmission && currentPainted &&
        evalState.lastPaintedCut === currentPainted && evalState.lastRootCut === p.rootCut)
      if (!hal.validating && subReady) {
        const res = runSafeOracleSync(tag, options)
        res.waitedForValidatingMs = waited ? Math.round((performance.now() - start) * 100) / 100 : 0
        return res
      }
      if (hal.validating && !waited) {
        waited = true
        evalState.oracleStats.deferredForValidating += 1
      }
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    const res = runSafeOracleSync(tag, options)
    res.waitedForValidatingMs = Math.round((performance.now() - start) * 100) / 100
    return res
  }

  evalState.enableAutoCutWitness = function (enabled, maxCaptures = 16) {
    evalState.autoWitness.enabled = !!enabled
    evalState.autoWitness.maxCaptures = maxCaptures
    evalState.autoWitness.captures = 0
    evalState.autoWitness.seenSigs.clear()
    evalState.autoWitness.retryScheduled = false
  }

  function snapshotCounters(viewer) {
    const r = viewer.runtime
    const s = r.scene
    const p = s.pipeline
    const n = s.navigation
    const d = viewer.diagnostics.snapshot()
    const netTerrain = evalState.network.filter(x => x.kind === 'terrain')
    const netImagery = evalState.network.filter(x => x.kind === 'imagery')
    return {
      at: performance.now(),
      exchanges: n.metrics ? n.metrics.exchanges : 0,
      terrainNavRequests: n.metrics ? n.metrics.requests : 0,
      captures: n.metrics ? n.metrics.captures : 0,
      capacityStops: n.metrics ? n.metrics.capacityStops : 0,
      navEvictions: n.metrics ? n.metrics.evictions : 0,
      lruHits: p.metrics ? p.metrics.cacheHits : 0,
      lruEvictions: p.metrics ? p.metrics.evicted : 0,
      requestsStarted: p.metrics ? p.metrics.started : 0,
      requestsCompleted: p.metrics ? p.metrics.completed : 0,
      imagesDecoded: p.metrics ? p.metrics.imagesDecoded : 0,
      surfaceFailures: p.surfaceMetrics ? p.surfaceMetrics.surfaceFailures : 0,
      cutsPublished: p.surfaceMetrics ? p.surfaceMetrics.cutsPublished : 0,
      rootBridges: p.surfaceMetrics ? p.surfaceMetrics.rootBridges : 0,
      progressiveImageryCuts: p.surfaceMetrics ? (p.surfaceMetrics.progressiveImageryCuts || 0) : 0,
      textureCacheHits: p.surfaceMetrics ? (p.surfaceMetrics.textureCacheHits || 0) : 0,
      textureCacheEvictions: p.surfaceMetrics ? (p.surfaceMetrics.textureCacheEvictions || 0) : 0,
      geometryCacheHits: p.surfaceMetrics ? (p.surfaceMetrics.geometryCacheHits || 0) : 0,
      geometryCacheEvictions: p.surfaceMetrics ? (p.surfaceMetrics.geometryCacheEvictions || 0) : 0,
      maximumAtomicMs: d.tasks ? d.tasks.maximumAtomicMs : 0,
      atomicOverruns: d.tasks ? d.tasks.overruns : 0,
      netTerrainCount: netTerrain.length,
      netImageryCount: netImagery.length,
      stageEvents: evalState.stages.length,
      overviewPasses: evalState.overviewPasses.length
    }
  }

  evalState.setPhase = function (label) {
    evalState.phase = label
    const v = window.__terraProductDemo && window.__terraProductDemo.viewer
    const mark = { label, at: performance.now(), counters: v ? snapshotCounters(v) : null }
    evalState.phaseMarks.push(mark)
    return mark
  }

  evalState.countResidentTexturesByLevel = function () {
    const v = window.__terraProductDemo && window.__terraProductDemo.viewer
    if (!v) return {}
    const p = v.runtime.scene.pipeline
    const counts = {}
    if (!p || !p.gpuEntries) return counts
    for (const entry of p.gpuEntries.values()) {
      const desc = entry && entry.descriptor
      if (!desc || desc.kind !== 'texture' || !entry.available || entry.state !== 'resident') continue
      const z = parseImageryLevel(desc.key)
      if (z >= 0) counts[z] = (counts[z] || 0) + 1
    }
    return counts
  }

  evalState.getState = function () {
    const v = window.__terraProductDemo && window.__terraProductDemo.viewer
    if (!v) return null
    const r = v.runtime, s = r.scene, n = s.navigation, p = s.pipeline
    const c = p.displayedCut && p.displayedCut.spec
    const st = v.getStatus()
    const d = v.diagnostics.snapshot()
    const gpuTotal = p.gpuBytes || 0
    const gpuTex = p.gpuTextureBytes || 0
    const gpuFb = p.gpuFeedbackBytes || 0
    const gpuGeom = Math.max(0, gpuTotal - gpuTex - gpuFb)
    const desired = n.version
    const presented = c ? c.viewVersion : null
    const current = !!(st.scene && st.scene.coverage && st.scene.coverage.current &&
      presented === desired && s.previewVersion === desired)
    const settled = !!(current && n.phase === 'settled' && !r.interactionActive &&
      !(r.cameraGround && r.cameraGround.pending) && !s.imageryWork && !p.fading &&
      st.scene && (st.scene.ready || st.scene.status === 'ready' || st.scene.status === 'source-limited'))
    return {
      at: performance.now(),
      phase: evalState.phase,
      view: v.camera.getView(),
      navPhase: n.phase,
      desired,
      presented,
      preview: s.previewVersion,
      current,
      settled,
      ready: !!(st.scene && st.scene.ready),
      sceneStatus: st.scene ? st.scene.status : null,
      limitationReasons: st.scene ? st.scene.limitationReasons : [],
      waitingReasons: st.scene ? st.scene.waitingReasons : [],
      sourceId: s.adapter && s.adapter.source ? s.adapter.source.id : null,
      draws: p.lastDrawCount || 0,
      cutId: c ? c.id : null,
      isRoot: p.displayedCut === p.rootCut,
      imageryWork: !!s.imageryWork,
      imageryFailure: s.imageryFailure?.version === desired ? {
        name: s.imageryFailure.error?.name,
        code: s.imageryFailure.error?.code,
        status: s.imageryFailure.error?.status,
        stack: String(s.imageryFailure.error?.stack || '').replace(/https?:[^\\s)]+/g, '<source>').slice(0, 650)
      } : null,
      residency: d.imagery,
      fading: !!p.fading,
      halValidating: !!(p.renderHAL && p.renderHAL.validating),
      viewport: [r.budget.cssWidth, r.budget.cssHeight],
      gpuBytes: gpuTotal,
      gpuGeometryBytes: gpuGeom,
      gpuTextureBytes: gpuTex,
      gpuFeedbackBytes: gpuFb,
      cpuBytes: typeof p.cpuBytes === 'function' ? p.cpuBytes() : (d.resources ? d.resources.cpuBytes : 0),
      limits: st.resources ? st.resources.limits : null,
      physicalInFlight: p.physicalInFlight || 0,
      lruHits: p.metrics ? p.metrics.cacheHits : 0,
      lruEvictions: p.metrics ? p.metrics.evicted : 0,
      surfaceFailures: p.surfaceMetrics ? p.surfaceMetrics.surfaceFailures : 0,
      rootBridges: p.surfaceMetrics ? p.surfaceMetrics.rootBridges : 0,
      capacityStops: n.metrics ? n.metrics.capacityStops : 0,
      exchanges: n.metrics ? n.metrics.exchanges : 0,
      maximumAtomicMs: d.tasks ? d.tasks.maximumAtomicMs : 0,
      inputToSubmit: d.frameCoordinator ? d.frameCoordinator.inputToSubmit : null,
      lastFrame: evalState.lastFrameSummary,
      error: st.error || null
    }
  }

  function attachViewer(viewer) {
    if (!viewer || viewer.__uxEvalAttached) return
    viewer.__uxEvalAttached = true
    evalState.attachedAt = performance.now()
    const r = viewer.runtime
    const s = r.scene
    const p = s.pipeline
    const n = s.navigation
    const hal = p.renderHAL

    ${tileTrace ? ';(' + require('./ux_tile_trace').attachTileTrace.toString() + ')(evalState, s);' : ''}
    // Observe existing GL work only. No additional reads, fences or queries.
    evalState.slowUploads = []
    for (const name of ['uploadError', 'startFence']) {
      if (typeof hal[name] !== 'function') continue
      const original = hal[name]
      hal[name] = function (...args) {
        const start = performance.now()
        try { return original.apply(this, args) } finally {
          const elapsed = performance.now() - start
          if (elapsed > 1 && evalState.slowUploads.length < 32) {
            const group = hal.uploadGroup
            evalState.slowUploads.push({label: evalState.phase, name, start, elapsed,
              drawAge: start - hal.lastDrawAt, draw: hal.drawVersion, lastUploadDraw: group?.drawVersion,
              active: !!r.tasks.workPriority, preview: !!r.tasks.isPreviewActive?.(),
              interrupted: !!group?.interrupted, interactive: !!group?.policy.interactive,
              buffers: !!group?.hasBuffers, entries: group?.count})
          }
        }
      }
    }

    // Wrap transports non-invasively to observe every terrain 200/404 and imagery fetch.
    wrapTransport(p.transport)
    if (p.sources && typeof p.sources.values === 'function') {
      for (const owner of p.sources.values()) wrapTransport(owner && owner.transport)
    }
    if (typeof p.createSource === 'function') {
      const origCreateSource = p.createSource.bind(p)
      p.createSource = function (identity, transport) {
        if (transport) wrapTransport(transport)
        return origCreateSource(identity, transport)
      }
    }

    // Feature-detected hook: observe overviewCamera blocking passes if present.
    if (n && typeof n.converge === 'function') {
      const origConverge = n.converge.bind(n)
      n.converge = async function (...args) {
        const overviewCamera = args[5]
        if (!overviewCamera) return origConverge(...args)
        const startAt = performance.now()
        const label = evalState.phase
        const entry = { label, startAt, endAt: null, durationMs: null, rangeMeters: overviewCamera.range, status: 'running' }
        evalState.overviewPasses.push(entry)
        try {
          const result = await origConverge(...args)
          entry.endAt = performance.now()
          entry.durationMs = entry.endAt - startAt
          entry.status = result === true ? 'completed' : String(result)
          return result
        } catch (error) {
          entry.endAt = performance.now()
          entry.durationMs = entry.endAt - startAt
          entry.status = error && error.name === 'AbortError' ? 'aborted' : 'error'
          throw error
        }
      }
    }

    // Feature-detected hook: observe cut staging and cancellation if present.
    if (typeof p.stageCut === 'function') {
      const origStage = p.stageCut.bind(p)
      p.stageCut = function (spec, options) {
        const label = evalState.phase
        const ticket = origStage(spec, options)
        const stageRow = {
          label,
          type: 'start',
          at: performance.now(),
          id: spec && spec.id,
          version: spec && spec.viewVersion,
          tiles: spec && spec.tiles ? spec.tiles.size : 0,
          zoomOverview: !!(spec && spec.zoomOverview),
          localGapPreview: !!(spec && spec.localGapPreview)
        }
        if (evalState.stages.length < 4000) evalState.stages.push(stageRow)
        if (ticket && ticket.promise && typeof ticket.promise.then === 'function') {
          ticket.promise.then(
            () => {
              if (evalState.stages.length < 4000) {
                evalState.stages.push({ label, type: 'presented', at: performance.now(), id: spec && spec.id, version: spec && spec.viewVersion })
              }
            },
            error => {
              if (evalState.stages.length < 4000) {
                evalState.stages.push({
                  label,
                  type: 'cancelled',
                  at: performance.now(),
                  id: spec && spec.id,
                  version: spec && spec.viewVersion,
                  code: error && (error.code || error.name)
                })
              }
            }
          )
        }
        return ticket
      }
    }

    // Observe input controller flushes for accurate input-to-submit attribution.
    const ctrl = viewer.interactionController
    if (ctrl && typeof ctrl.flush === 'function') {
      const origFlush = ctrl.flush.bind(ctrl)
      ctrl.flush = function () {
        const inputTime = ctrl.pending && ctrl.pending.inputTimeMs
        const at = performance.now()
        try { return origFlush() }
        finally {
          if (Number.isFinite(inputTime) && evalState.flushes.length < 8000) {
            evalState.flushes.push({ label: evalState.phase, input: inputTime, at, applied: performance.now() })
          }
        }
      }
    }

    // Observe every drawBatch & scene.render without any GL calls.
    const origDrawBatch = hal.drawBatch.bind(hal)
    hal.drawBatch = function (frame, offscreen) {
      const ok = origDrawBatch(frame, offscreen)
      if (ok && !offscreen) {
        evalState.lastSubmission = { ...frame, draws: frame.draws.slice() }
      }
      return ok
    }

    const origRender = s.render.bind(s)
    s.render = function (time) {
      const ok = origRender(time)
      if (!ok || !evalState.lastSubmission) return ok
      const now = performance.now()
      evalState.lastPaintedCut = p.lastPaintedCut || p.displayedCut
      evalState.lastRootCut = p.rootCut
      const summary = summarizeDrawsSafe(s, evalState.lastSubmission)
      const view = viewer.camera.getView()
      const gpuTotal = p.gpuBytes || 0
      const gpuTex = p.gpuTextureBytes || 0
      const gpuFb = p.gpuFeedbackBytes || 0
      const gpuGeom = Math.max(0, gpuTotal - gpuTex - gpuFb)
      evalState.tileTrace?.geometry(gpuGeom)
      const frameRow = {
        at: now,
        label: evalState.phase,
        view,
        desired: n.version,
        presented: summary.viewVersion,
        cutId: summary.cutId,
        isRootOnly: summary.isRootOnly,
        draws: summary.totalDraws,
        rootPrefix: summary.rootPrefixDraws,
        detailDraws: summary.detailDraws,
        maxTerrainLevel: summary.maxTerrainLevel,
        maxImageryLevel: summary.maxImageryLevel,
        minNonRootImageryLevel: summary.minNonRootImageryLevel,
        meanImageryLevel: summary.meanImageryLevel,
        nonRootQuads: summary.nonRootQuads,
        rootQuads: summary.rootQuads,
        uniqueTextures: summary.uniqueTextures,
        sig: summary.sig,
        gpuBytes: gpuTotal,
        gpuGeometryBytes: gpuGeom,
        gpuTextureBytes: gpuTex,
        halValidating: !!hal.validating
      }
      evalState.lastFrameSummary = frameRow
      if (evalState.firstPaintAt === null && summary.totalDraws > 0) evalState.firstPaintAt = now
      if (evalState.firstDetailAt === null && (summary.maxImageryLevel >= 1 || summary.detailDraws > 0)) evalState.firstDetailAt = now
      if (evalState.frames.length < 15000) evalState.frames.push(frameRow)
      if (summary.sig !== evalState.lastSig) {
        evalState.lastSig = summary.sig
        if (evalState.transitions.length < 4000) {
          evalState.transitions.push({ ...frameRow, levelHistogram: summary.levelHistogram })
        }
        // Optional safe auto-witness on cut/level transitions (ONLY when !hal.validating).
        const aw = evalState.autoWitness
        if (aw.enabled && aw.captures < aw.maxCaptures && !aw.seenSigs.has(summary.sig)) {
          if (!hal.validating) {
            aw.seenSigs.add(summary.sig)
            aw.captures += 1
            runSafeOracleSync('auto-cut-' + aw.captures, { committed: true, identity: false })
          } else if (!aw.retryScheduled) {
            aw.retryScheduled = true
            evalState.oracleStats.deferredForValidating += 1
          }
        }
      } else if (evalState.autoWitness.enabled && evalState.autoWitness.retryScheduled && !hal.validating) {
        const aw = evalState.autoWitness
        aw.retryScheduled = false
        if (aw.captures < aw.maxCaptures && !aw.seenSigs.has(summary.sig)) {
          aw.seenSigs.add(summary.sig)
          aw.captures += 1
          runSafeOracleSync('auto-cut-deferred-' + aw.captures, { committed: true, identity: false })
        }
      }
      return ok
    }

    const canvas = document.querySelector('canvas')
    if (canvas) {
      for (const type of ['pointerdown', 'pointermove', 'pointerup', 'wheel']) {
        canvas.addEventListener(type, e => {
          if ((type !== 'pointermove' || e.buttons) && evalState.events.length < 10000) {
            evalState.events.push({
              label: evalState.phase,
              input: e.timeStamp,
              at: performance.now(),
              type,
              trusted: e.isTrusted,
              button: e.button,
              deltaY: e.deltaY || 0,
              x: e.clientX,
              y: e.clientY
            })
          }
        }, { capture: true, passive: true })
      }
    }
  }

  let demoRef = window.__terraProductDemo
  if (demoRef && demoRef.viewer) {
    evalState.viewerCreatedAt = performance.now()
    attachViewer(demoRef.viewer)
  } else {
    Object.defineProperty(window, '__terraProductDemo', {
      configurable: true,
      enumerable: true,
      get() { return demoRef },
      set(val) {
        demoRef = val
        if (val && val.viewer) {
          evalState.viewerCreatedAt = performance.now()
          attachViewer(val.viewer)
        }
      }
    })
  }
})()`
}

// Compute progressive visual improvement steps & longest freeze gap between
// startAt and endAt from recorded frame transitions.
// `baselineFrame` must represent the rendered state AT `startAt` (immediately
// after user input ends) so frustum culling of an old cut during motion is
// never miscounted as post-input refinement.
function analyzeProgressiveSteps(frames, startAt, endAt, baselineFrame) {
  const windowFrames = frames.filter(f => f.at >= startAt && f.at <= endAt)
  if (!windowFrames.length) {
    return {
      ttfiMs: null,
      ttfiImageryMs: null,
      progressiveStepCount: 0,
      progressiveImageryStepCount: 0,
      maxVisualFreezeMs: Math.max(0, endAt - startAt),
      improvementTimestamps: []
    }
  }
  const anchor = baselineFrame || windowFrames[0]
  let prevSig = anchor.sig
  let bestCut = anchor.cutId
  let bestMaxImg = anchor.maxImageryLevel
  let bestMeanImg = anchor.meanImageryLevel
  let bestDetailDraws = anchor.detailDraws
  let bestTextures = anchor.uniqueTextures

  const improvements = []
  let imagerySteps = 0
  let firstImageryAt = null

  for (const f of windowFrames) {
    if (f.sig === prevSig) continue
    prevSig = f.sig
    if (f.isRootOnly) continue

    const sameCut = f.cutId === bestCut
    const imageryLevelUp = f.maxImageryLevel > bestMaxImg
    const meanImageryUp = f.meanImageryLevel >= bestMeanImg + 0.25 && f.maxImageryLevel >= bestMaxImg
    const moreDetailTextures = f.uniqueTextures >= bestTextures + 4 && f.maxImageryLevel >= bestMaxImg
    const imageryImproved = imageryLevelUp || meanImageryUp || moreDetailTextures
    const newCutWithDetail = !sameCut && f.maxImageryLevel >= Math.max(1, bestMaxImg - 1) &&
      (f.detailDraws > bestDetailDraws || f.maxTerrainLevel > (anchor.maxTerrainLevel || 0) || imageryImproved)

    if (imageryImproved || newCutWithDetail) {
      if (imageryImproved) {
        ++imagerySteps
        if (firstImageryAt === null) firstImageryAt = f.at
      }
      improvements.push({
        at: f.at,
        offsetMs: round(f.at - startAt),
        kind: imageryImproved ? 'imagery' : 'geometry',
        cutId: f.cutId,
        maxImageryLevel: f.maxImageryLevel,
        meanImageryLevel: f.meanImageryLevel,
        detailDraws: f.detailDraws,
        uniqueTextures: f.uniqueTextures
      })
      bestCut = f.cutId
      bestMaxImg = Math.max(bestMaxImg, f.maxImageryLevel)
      bestMeanImg = Math.max(bestMeanImg, f.meanImageryLevel)
      bestDetailDraws = Math.max(bestDetailDraws, f.detailDraws)
      bestTextures = Math.max(bestTextures, f.uniqueTextures)
    }
  }

  let maxFreeze = 0
  let cursor = startAt
  for (const step of improvements) {
    maxFreeze = Math.max(maxFreeze, step.at - cursor)
    cursor = step.at
  }
  maxFreeze = Math.max(maxFreeze, endAt - cursor)

  return {
    ttfiMs: improvements.length ? round(improvements[0].at - startAt) : null,
    ttfiImageryMs: firstImageryAt !== null ? round(firstImageryAt - startAt) : null,
    progressiveStepCount: improvements.length,
    progressiveImageryStepCount: imagerySteps,
    maxVisualFreezeMs: round(maxFreeze),
    improvementTimestamps: improvements
  }
}

// Compute foreground level regression metrics across pixel witnesses and
// continuous every-frame draw telemetry. Separates L0 uncovered horizon from
// true non-root foreground clarity collapse (e.g., L15/L16 -> L3).
function analyzeForegroundRegression(preTiltWitness, postTiltWitnesses, postTiltFrames, preTiltDrawFrame) {
  const preFgP50 = preTiltWitness && preTiltWitness.executed ? preTiltWitness.foreground.p50Level : null
  const preFgP90 = preTiltWitness && preTiltWitness.executed ? preTiltWitness.foreground.p90Level : null
  const preAllMax = preTiltWitness && preTiltWitness.executed ? preTiltWitness.all.maxImageryLevel : null
  const preDrawMax = preTiltDrawFrame ? preTiltDrawFrame.maxImageryLevel : (preFgP50 || 0)

  let minNonBlankFgP50 = Infinity
  let minAllMaxPixel = Infinity
  let worstCollapseWitness = null
  for (const w of postTiltWitnesses) {
    if (!w || !w.executed) continue
    if (w.all.maxImageryLevel >= 0 && w.all.maxImageryLevel < minAllMaxPixel) {
      minAllMaxPixel = w.all.maxImageryLevel
    }
    // Non-blank witness (L0 < 50% in foreground): isolates L15->L3 collapse from L0 horizon blank.
    if (w.foreground.l0ImageryPct < 50 && w.foreground.p50Level !== null && w.foreground.p50Level < minNonBlankFgP50) {
      minNonBlankFgP50 = w.foreground.p50Level
      worstCollapseWitness = {
        tag: w.tag,
        at: w.at,
        cutId: w.cutId,
        fgP50: w.foreground.p50Level,
        fgP90: w.foreground.p90Level,
        fgMax: w.foreground.maxLevel,
        allMax: w.all.maxImageryLevel,
        fgL0Pct: w.foreground.l0ImageryPct,
        allL0ImageryPct: w.all.l0ImageryPct
      }
    }
  }

  let minPostDrawMax = Infinity
  let collapseTotalMs = 0
  let collapseFrames = 0
  let worstDrawFrame = null
  const collapseThreshold = Math.max(1, (preFgP50 ?? preDrawMax) - 3)
  let prevAt = null
  let inCollapse = false

  for (const f of postTiltFrames) {
    if (f.maxImageryLevel < minPostDrawMax) {
      minPostDrawMax = f.maxImageryLevel
      worstDrawFrame = {
        at: f.at,
        cutId: f.cutId,
        isRootOnly: f.isRootOnly,
        maxImageryLevel: f.maxImageryLevel,
        meanImageryLevel: f.meanImageryLevel,
        draws: f.draws
      }
    }
    const collapsedNow = preDrawMax >= 8 && f.maxImageryLevel <= collapseThreshold
    if (collapsedNow) {
      ++collapseFrames
      if (!inCollapse) {
        inCollapse = true
      } else if (prevAt !== null) {
        collapseTotalMs += Math.max(0, f.at - prevAt)
      }
    } else if (inCollapse) {
      if (prevAt !== null) collapseTotalMs += Math.max(0, f.at - prevAt)
      inCollapse = false
    }
    prevAt = f.at
  }

  const nonBlankFgDrop = (preFgP50 !== null && Number.isFinite(minNonBlankFgP50))
    ? Math.max(0, preFgP50 - minNonBlankFgP50) : null
  const allMaxPixelDrop = (preAllMax !== null && Number.isFinite(minAllMaxPixel))
    ? Math.max(0, preAllMax - minAllMaxPixel) : null
  const drawDrop = (preDrawMax > 0 && Number.isFinite(minPostDrawMax))
    ? Math.max(0, preDrawMax - minPostDrawMax) : null
  const collapsed = (nonBlankFgDrop !== null && nonBlankFgDrop >= 3) ||
    (allMaxPixelDrop !== null && allMaxPixelDrop >= 3) ||
    (drawDrop !== null && drawDrop >= 3)

  return {
    preTiltFgP50Level: preFgP50,
    preTiltFgP90Level: preFgP90,
    preTiltAllMaxLevel: preAllMax,
    preTiltMaxDrawImageryLevel: preDrawMax,
    minPostTiltNonBlankFgP50Level: Number.isFinite(minNonBlankFgP50) ? minNonBlankFgP50 : null,
    minPostTiltAllMaxPixelLevel: Number.isFinite(minAllMaxPixel) ? minAllMaxPixel : null,
    minPostTiltMaxDrawImageryLevel: Number.isFinite(minPostDrawMax) ? minPostDrawMax : null,
    foregroundNonBlankDropLevels: nonBlankFgDrop,
    allMaxPixelDropLevels: allMaxPixelDrop,
    drawLevelMaxDropLevels: drawDrop,
    foregroundCollapseDetected: collapsed,
    foregroundCollapseFrames: collapseFrames,
    foregroundCollapseDurationMs: round(collapseTotalMs),
    worstCollapseWitness,
    worstDrawFrame
  }
}

// Compute trusted input-to-submit latency by matching DOM wheel/pointermove
// events to the first subsequent submitted frame reflecting motion (or flush).
function analyzeInputLatency(events, flushes, frames, labelFilter) {
  const evs = events.filter(e => (!labelFilter || e.label === labelFilter) &&
    (e.type === 'wheel' || e.type === 'pointermove'))
  const fs = frames.filter(f => !labelFilter || f.label === labelFilter)
  const fl = flushes.filter(f => !labelFilter || f.label === labelFilter)
  const lags = [], dispatch = [], queued = [], submission = []
  for (const e of evs) {
    if (Number.isFinite(e.input) && e.input <= e.at) dispatch.push(e.at - e.input)
    const frame = fs.find(f => f.at >= e.at)
    if (frame) lags.push(frame.at - e.at)
  }
  const flushLags = []
  for (const f of fl) {
    const frame = fs.find(fr => fr.at >= f.applied)
    const event = evs.find(e => e.input === f.input && e.at <= f.at)
    if (event) queued.push(f.at - event.at)
    if (frame) {
      flushLags.push(frame.at - f.input)
      submission.push(frame.at - f.at)
    }
  }
  return {
    eventCount: evs.length,
    allTrusted: evs.length > 0 && evs.every(e => e.trusted),
    dispatchMs: summarizeDistribution(dispatch),
    queueMs: summarizeDistribution(queued),
    applyAndSubmitMs: summarizeDistribution(submission),
    eventToSubmitMs: summarizeDistribution(lags),
    flushToSubmitMs: summarizeDistribution(flushLags)
  }
}

// Relative to the last input, split waiting for the final successful request
// from the subsequent decode/upload/draw tail. Times include browser queuing.
function requestWindow(events, releaseAt, settledAt) {
  const completed = events.filter(x => x.status === 200 && !x.aborted &&
    Number.isFinite(x.startAt) && Number.isFinite(x.endAt) && x.endAt <= settledAt)
  if (!completed.length || !Number.isFinite(releaseAt)) return null
  const starts = completed.map(x => x.startAt)
  const ends = completed.map(x => x.endAt).sort((a, b) => a - b)
  const last = ends[ends.length - 1]
  return {
    completed: ends.length,
    firstStartMs: round(Math.min(...starts) - releaseAt),
    lastStartMs: round(Math.max(...starts) - releaseAt),
    p95EndMs: round(ends[Math.ceil(ends.length * 0.95) - 1] - releaseAt),
    lastEndMs: round(last - releaseAt),
    afterLastMs: round(settledAt - last)
  }
}

// Sum occupied network time independent of the SDK's queue. Dividing by
// observed peak concurrency gives an optimistic time at the measured load,
// if the same transfers were perfectly packed and service times unchanged.
function transferWindow(transfers, start, end) {
  const edges = []
  let occupied = 0, active = 0, peak = 0
  for (const [at, sent, done] of transfers) {
    if (at < start || done > end || !(done > sent)) continue
    edges.push([sent, 1], [done, -1])
    occupied += done - sent
  }
  for (const [, delta] of edges.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    active += delta
    peak = Math.max(peak, active)
  }
  return peak ? {count: edges.length / 2, peak, occupiedMs: round(occupied),
    packedMs: round(occupied / peak)} : null
}

function summarizeNetworkWindow(networkEvents, labelFilter, releaseAt, settledAt, transfers = []) {
  const rows = labelFilter ? networkEvents.filter(x => x.label === labelFilter) : networkEvents
  const terrain = rows.filter(x => x.kind === 'terrain')
  const imagery = rows.filter(x => x.kind === 'imagery')
  const t200 = terrain.filter(x => x.status === 200).length
  const t404 = terrain.filter(x => x.status === 404).length
  const tAborted = terrain.filter(x => x.aborted).length
  const tCompleted = t200 + t404
  const i200 = imagery.filter(x => x.status === 200).length
  const iAborted = imagery.filter(x => x.aborted).length
  const batchRows = imagery.filter(x => Number.isFinite(x.batch))
  const failures = {}
  for (const row of batchRows) if (!row.aborted && row.status !== 200)
    failures[row.status] = (failures[row.status] || 0) + 1
  // Use one server clock for all overlapping batches. Browser queue time
  // cannot be added to server offsets without skewing peak concurrency.
  const streamed = batchRows.filter(x => Number.isFinite(x.origin) && x.origin > 0 && x.upstreamEnd > x.upstreamStart)
  const levels = {}
  for (const request of imagery) if (request.status === 200) {
    levels[request.level] = (levels[request.level] || 0) + 1
  }
  return {
    windows: {
      terrain: requestWindow(terrain, releaseAt, settledAt),
      imagery: requestWindow(imagery, releaseAt, settledAt),
      batch: batchRows.length ? {
        requests: new Set(batchRows.map(x => x.batch)).size,
        tiles: batchRows.length, aborted: batchRows.filter(x => x.aborted).length,
        errors: batchRows.filter(x => !x.aborted && x.status !== 200).length,
        failures,
        bytes: batchRows.reduce((sum, x) => sum + x.bytes, 0),
        upstream: transferWindow(streamed.map(x => [x.origin, x.origin + x.upstreamStart, x.origin + x.upstreamEnd]), 0, Infinity)
      } : null,
      imageryTransfers: Number.isFinite(settledAt)
        ? transferWindow(transfers, Math.min(...imagery.map(x => x.startAt)), settledAt) : null
    },
    terrain200: t200,
    terrain404: t404,
    terrainAborted: tAborted,
    terrainTotal: terrain.length,
    terrain404Ratio: tCompleted ? round(t404 / tCompleted, 4) : 0,
    terrainLatencyMs: summarizeDistribution(terrain.filter(x => !x.aborted && x.status > 0).map(x => x.durationMs)),
    imagery200: i200,
    imageryByLevel: levels,
    imageryAborted: iAborted,
    imageryTotal: imagery.length,
    imageryLatencyMs: summarizeDistribution(imagery.filter(x => !x.aborted && x.status === 200).map(x => x.durationMs))
  }
}

// Target product UX & streaming hard gates (evaluated identically in offline
// reproducible mode and bounded live validation mode).
const TARGET_GATES = {
  startup: {
    ttfpMsMax: 1200,
    ttfiMsMax: 2000,
    ttTargetMsMaxRealistic: 4000,
    ttTargetMsMaxFast: 2500
  },
  zoomDeep: {
    ttfiMsMax: 500,
    ttTargetMsMaxRealistic: 2500,
    ttTargetMsMaxFast: 1500,
    maxVisualFreezeMsMax: 500,
    minProgressiveStepsWhenSlow: 2,
    slowLegThresholdMs: 600,
    terrain404CountMax: 16,
    terrain404RatioMax: 0.15,
    overviewCameraBlockingMsMax: 0,
    inputToSubmitP95MsMax: 16.7,
    maximumAtomicMsMax: 2.5,
    gpuPeakMiBMax: 240
  },
  tiltHorizon: {
    maxL0TerrainPct: 10.0,
    maxL0ImageryPct: 10.0,
    foregroundMaxDropLevels: 2,
    foregroundCollapseDurationMsMax: 0,
    horizonFirstDetailMsMax: 800,
    ttTargetMsMaxRealistic: 3000,
    ttTargetMsMaxFast: 1800,
    terrain404CountMax: 20,
    terrain404RatioMax: 0.15,
    peakGpuGeometryMiBMax: 30,
    peakGpuTotalMiBMax: 240,
    inputToSubmitP95MsMax: 16.7,
    maximumAtomicMsMax: 2.5
  },
  mixedInterruptTail: {
    inputToSubmitP95MsMax: 16.7,
    maximumAtomicMsMax: 2.5,
    minProgressiveStepsDuringSlowLoad: 2,
    surfaceFailuresMax: 0,
    minAbortedOrCancelledWork: 1,
    minLruHitRatio: 0.20,
    maxLruEvictions: 100
  }
}

function gate(id, passed, observed, threshold, detail = '') {
  return { id, passed: !!passed, observed, threshold, detail }
}

module.exports = {
  TARGET_GATES,
  percentile,
  summarizeDistribution,
  weightedPercentileFromHistogram,
  round,
  buildBootstrapScript,
  analyzeProgressiveSteps,
  analyzeForegroundRegression,
  analyzeInputLatency,
  summarizeNetworkWindow,
  gate
}
