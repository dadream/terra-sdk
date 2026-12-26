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

// Serialized into the page. The SDK may consume pointerrawupdate before
// pointermove, or merge several events into one camera change. Tag the real
// inputs at queue() so a later duplicate or a dead-zone move earns no receipt.
function observeInputs(state, viewer, canvas, now) {
  const ctrl = viewer.interactionController, runtime = viewer.runtime, scene = runtime.scene
  let batch = 0, untracked = 0, appliedBatch = 0, pose
  for (const type of ['pointerdown', 'pointerrawupdate', 'pointermove', 'pointerup', 'wheel']) {
    canvas.addEventListener(type, e => {
      if ((type === 'pointermove' || type === 'pointerrawupdate') && !e.buttons || state.events.length >= 10000) return
      state.events.push({label: state.phase, input: e.timeStamp, at: now(), type, trusted: e.isTrusted,
        button: e.button, deltaY: e.deltaY || 0, x: e.clientX, y: e.clientY})
    }, {capture: true, passive: true})
  }
  const queue = ctrl.queue, flush = ctrl.flush
  ctrl.queue = function (change, time = this.active?.inputTimeMs) {
    if (!this.pending) { ++batch; untracked = 0 }
    if (Number.isFinite(time)) {
      const event = state.events[state.events.length - 1]
      if (event && event.input === time && !event.batch) event.batch = batch
      else ++untracked
    }
    return queue.apply(this, arguments)
  }
  ctrl.flush = function () {
    const input = this.pending?.inputTimeMs, at = now(), id = batch, missing = untracked
    const ok = flush.apply(this, arguments)
    if (Number.isFinite(input) && state.flushes.length < 8000) {
      state.flushes.push({label: state.phase, input, at, applied: now(), batch: id, untracked: missing})
      if (ok) { pose = runtime.cameraInput(); appliedBatch = id }
    }
    return ok
  }
  // A new camera can reproject an older *cut*. Its navigation version is
  // not evidence of the pose. Verify the successful on-screen draw used
  // the accepted camera's projection and eye before crediting the batch.
  return frame => {
    if (!pose || !frame.draws.length || frame.projection !== scene.frame?.projection ||
        frame.eyeOrigin !== scene.frame.eyeOrigin || frame.snapshot !== scene.snapshot) return
    for (const key in pose) if (scene.view[key] !== pose[key]) return
    pose = null
    return appliedBatch
  }
}

// Retain only binding changes on the final, fixed camera view. The
// existing untimed identity pass tells us which of these regions really won
// the depth test. No extra GL work or readbacks during the replay.
function observeFixedPose(scene, levelOf, meta) {
  const images = scene.images, generation = scene.imageryVersion
  const prefix = 'imagery/' + generation + '/'
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
  const levels = new Map()
  const levelFor = key => {
    if (!levels.has(key)) levels.set(key, levelOf(key))
    return levels.get(key)
  }
  let cut, pose, history, last, times, frames, fields
  function domain(part) {
    if (typeof part === 'number') return 4 + part
    if (part.wholePatch || part.subRow < 0) return 1
    let id = 1
    for (let k = part.k - 1; k >= 0; k--) id = 4 * id + 2 * (part.subRow >> k & 1) + (part.subCol >> k & 1)
    return id
  }
  function current(plan) {
    return plan?.spec.images === images && scene.images === images &&
      scene.imageryVersion === generation && scene.adapter.source.id === 'tianditu-img-c'
  }
  function submit(frame, plan, at) {
    if (!current(plan) || !frame.draws.length || frame.snapshot !== scene.snapshot) { cut = null; return }
    if (cut !== plan || frame.inputBatch || !same(pose.projection, frame.projection) ||
        !same(pose.eye, frame.eyeOrigin) || pose.depth !== frame.logDepth ||
        !same(last.draws, frame.draws) || last.rootDepthPrefix !== frame.rootDepthPrefix || last.cull !== frame.cull) {
      cut = plan
      pose = {projection: frame.projection.slice(), eye: frame.eyeOrigin.slice(), depth: frame.logDepth}
      history = new Map()
      times = []
      frames = fields = 0
    }
    last = frame
    frames++
    if (!history) return
    let changed = false
    for (const draw of frame.draws) {
      if (!history.has(draw)) history.set(draw, [])
      const changes = history.get(draw), previous = changes[changes.length - 1]?.keys
      const slots = draw.subtiles || draw.bindings
      let keys = previous?.length === slots.length * 3 ? null : []
      for (let i = 0; i < slots.length; i++) {
        const b = slots[i], id = domain(draw.subtiles ? b : i), j = i * 3
        let key = b.textureKey ?? meta.get(draw)?.quadKeys[i]
        // Match the pixel oracle's lower level throughout a fade.
        if (draw.subtiles ? b.previousTexture && b.mix < 1 : draw.previous && (draw.quadMix?.[i] ?? draw.mix) < 1) {
          const prior = draw.subtiles ? b.previousTextureKey : draw.previous[i].textureKey
          if (levelFor(prior) <= levelFor(key)) key = prior
        }
        if (!keys && (previous[j] !== id || previous[j+1] !== key || previous[j+2] !== b.count)) keys = previous.slice()
        if (keys) { keys[j] = id; keys[j+1] = key; keys[j+2] = b.count }
      }
      if (keys) {
        // Bound retained fields even if the viewer churns until timeout.
        fields += keys.length
        if (fields > (1 << 20)) { history = null; return }
        changes.push({index: times.length, keys})
        changed = true
      }
    }
    if (changed) times.push(at)
  }
  // A final parent may previously have been split into finer regions.
  // Only a complete partition of its triangle indices can bound the parent.
  function sample(keys, id, expectedIndices) {
    let lo = Infinity, hi = 0, indices = 0, split = ''
    for (let i = 0; i < keys.length; i += 3) {
      const cell = keys[i], key = keys[i+1]
      let inner = Math.max(id, cell), outer = Math.min(id, cell)
      while (inner > outer) inner >>= 2
      if (inner !== outer) continue
      if (!key?.startsWith(prefix)) return null
      const level = levelFor(key)
      if (level < 0) return null
      if (cell <= id) return {lo: level, hi: level, key}
      indices += keys[i+2]
      lo = Math.min(lo, level)
      hi = Math.max(hi, level)
      split += cell + ':' + level + ','
    }
    return indices && indices === expectedIndices ? {lo, hi, split} :
      {lo: 0, hi: scene.adapter.source.maximum_level, incomplete: true}
  }
  function finish(frame, plan, visible, covered, zoom = false) {
    const invalid = {verified: false}
    if (!current(plan) || cut !== plan || last !== frame || !covered || !history || !times.length) return invalid
    const rows = times.map(at => ({at, lower: 0, upper: 0, level: 0, added: 0, improvedPixels: 0}))
    const arrivals = new Map()
    let pixels = 0, splitPixels = 0, uncertainPixels = 0, ready = 0, ambiguousPixels = 0, earliest = 0
    for (const {draw, part, texture, imagery, match, count} of visible) {
      const changes = history.get(draw)
      if (!changes || match !== 1 || !texture.startsWith(prefix)) return invalid
      pixels += count
      const id = domain(part)
      const samples = changes.map(c => sample(c.keys, id, part.count))
      if (samples.includes(null)) return invalid
      const uncertain = samples.some(s => s.incomplete)
      if (uncertain) uncertainPixels += count
      if (zoom && samples.some(s => s.lo !== s.hi)) ambiguousPixels += count
      if (samples.some(s => s.split)) splitPixels += count
      let first = null, previous = -1, eligible = true, uncertainty = 0
      for (let j = 0; j < changes.length; j++) {
        const {index} = changes[j], {lo: level, hi, key, split} = samples[j], prior = samples[j-1]
        if (zoom && prior && level > prior.hi) rows[index].improvedPixels += count
        if (!key || level < previous || (first !== null && key !== texture)) eligible = false
        if (first === null && key === texture && level > previous) first = index
        previous = hi
        const end = changes[j+1]?.index ?? rows.length
        // Time the first submission that keeps every final visible target
        // through the end. Polling, cleanup and background work do not count.
        if (key !== texture || level !== imagery) ready = Math.max(ready, end)
        if (zoom && ((key && key !== texture) || imagery < level || imagery > hi)) earliest = Math.max(earliest, end)
        // The same split at the same pose changes zero pixels. When it
        // changes, subtract the previous upper bound from the new lower
        // bound. Summing these differences cannot overstate a net gain.
        if (!uncertain && prior && prior.split !== split) uncertainty += prior.hi - prior.lo
        for (let i = index; i < end; i++) {
          rows[i].level += level * count
          rows[i].lower += (level - uncertainty) * count
          rows[i].upper += (uncertain ? hi : level - uncertainty) * count
        }
      }
      const prior = arrivals.get(texture) ?? 0
      arrivals.set(texture, eligible && first > 0 && prior >= 0 ? Math.max(prior, first) : -1)
    }
    if (pixels !== covered || ready === rows.length) return invalid
    for (const i of arrivals.values()) if (i > 0) rows[i].added++
    const steps = []
    const gains = zoom ? [] : undefined
    let pending = 0, best = 0, previousAt = times[0]
    for (const row of rows) {
      // Include single-tile progress only on a new visible pixel-weighted
      // high. The four-target step rule below stays independent.
      if (zoom && row.at > times[0] && row.at <= times[ready] && row.lower > best) {
        gains.push({at: row.at, improvedPixels: row.improvedPixels, netLevelPixels: row.lower - best})
      }
      pending += row.added
      if (row.added && pending >= 4 && row.lower > best && row.at > previousAt) {
        steps.push({at: row.at, newTargets: pending, meanLevelLowerBound: row.level / pixels})
        previousAt = row.at
        pending = 0
      }
      best = Math.max(best, row.upper)
    }
    return {verified: true, generation, cutId: cut.spec.id, firstAt: times[0], readyAt: times[ready], frames,
      pixels, splitPixels, uncertainPixels, finalTargets: arrivals.size,
      ...(zoom && {ambiguousPixels, earliestReadyAt: times[earliest], gains,
        changedFrames: times.length, retainedBindings: fields / 3}),
      eligibleTargets: rows.reduce((sum, r) => sum + r.added, 0), steps}
  }
  return {submit, finish}
}

// Compare the lower 35% at fixed screen coordinates. Changing terrain can
// move the objects there. Never return the temporary level buffers.
function compareTiltForeground(samples, final, raw) {
  const result = {}
  for (const [name, sample] of Object.entries(samples)) {
    const unavailable = final.unavailable || sample.unavailable ||
      (sample.width !== final.width || sample.height !== final.height || sample.levels.length !== final.pixels
        ? 'different-size' : sample.pose !== final.pose ? 'different-camera' :
          sample.images !== final.images || sample.generation !== final.generation ? 'different-source' : null)
    if (unavailable) { result[name] = {unavailable}; continue }
    const pixels = sample.levels.length
    // Reuse the complete paired framebuffer. Bin integer rows from the
    // bottom so a non-divisible foreground height never splits a scanline.
    const width = final.width, height = pixels / width
    const columns = Math.min(16, width), rows = Math.min(8, height)
    const localGrid = name === 'plus1500ms' ? {width, height,
      atLeastOneLevel: new Array(columns * rows).fill(0),
      atLeastTwoLevels: new Array(columns * rows).fill(0)} : null
    let one = 0, two = 0
    for (let i = 0; i < pixels; i++) {
      const gap = raw[4 * i + 1] - 1 - sample.levels[i]
      if (gap === 1) one++
      else if (gap >= 2) two++
      if (localGrid && gap > 0) {
        const cell = Math.floor(Math.floor(i / width) * rows / height) * columns + Math.floor(i % width * columns / width)
        localGrid.atLeastOneLevel[cell]++
        if (gap >= 2) localGrid.atLeastTwoLevels[cell]++
      }
    }
    result[name] = {pixels, exactlyOneLevel: one, atLeastTwoLevels: two,
      atLeastOneLevel: one + two, atLeastOneLevelPct: 100 * (one + two) / pixels,
      exactlyOneLevelPct: 100 * one / pixels, atLeastTwoLevelsPct: 100 * two / pixels}
    if (localGrid) result[name].localGrid = localGrid
  }
  return result
}

// Builds a self-contained browser bootstrap script intended for
// Page.addScriptToEvaluateOnNewDocument so frame #0 instrumentation attaches on
// the exact tick window.__terraProductDemo is assigned, with zero missed frames.
function buildBootstrapScript(panQualityOracleSource, tileTrace = false, fixedPose = false) {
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
        if (row.tile) Object.assign(row.tile, {status, end: at, aborted, bytes: size})
        if (evalState.network.length < 30000) evalState.network.push({
          label, kind: 'imagery', level: row.level, status, aborted, bytes: size, startAt: startedAt,
          endAt: at, durationMs: at - startedAt, batch: startedAt, upstreamStart: start, upstreamEnd: end, origin
        })
      }
      const task = batch(urls, maxBytes, (i, status, bytes, start, end, origin, retryMs) => {
        record(i, status, bytes.byteLength, start, end, false, origin)
        emit(i, status, bytes, start, end, origin, retryMs)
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
            if (tile) Object.assign(tile, {status: response?.status, end: performance.now(),
              bytes: response?.data?.byteLength ?? response?.body?.byteLength ?? 0})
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

  let tiltSamples = {}
  function runSafeOracleSync(tag, options = {}, priorTilt = null) {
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
      const fgPixels = fgRows * width
      const levels = options.tiltPoint && !priorTilt ? new Uint8Array(fgPixels) : null
      for (let y = 0; y < fgRows; ++y) {
        const rowOff = y * width * 4
        for (let x = 0; x < width; ++x) {
          const off = rowOff + x * 4
          if (!raw[off + 3]) continue
          ++fgCovered
          const tl = raw[off] - 1
          const il = raw[off + 1] - 1
          if (levels) levels[off >> 2] = il
          fgTerrain[tl] = (fgTerrain[tl] || 0) + 1
          fgImagery[il] = (fgImagery[il] || 0) + 1
        }
      }
      let spatial = null, fixedProgress
      if (identity && !hal.validating) {
        const visible = evalState.tail && tag.endsWith('-settled') ? [] : null
        const idW = window.panQualityOracle(s, sub, committed, false, true,
          visible ? (item, count) => visible.push({...item, count}) : undefined)
        spatial = idW.spatial
        if (visible && committed && currentPainted === p.displayedCut && spatial?.coherent &&
            !w.all.wrongSource && !idW.all.wrongSource && idW.all.covered === w.all.covered) {
          fixedProgress = evalState.tail.finish(sub, currentPainted, visible, w.all.covered, tag.startsWith('zoom-'))
        }
        if (visible) evalState.tail = null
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
        fixedProgress,
        gpu: {
          totalBytes: p.gpuBytes,
          textureBytes: p.gpuTextureBytes,
          geometryBytes: p.gpuBytes - p.gpuTextureBytes - (p.gpuFeedbackBytes || 0),
          feedbackBytes: p.gpuFeedbackBytes || 0
        }
      }
      if (options.tiltPoint) {
        record.sampleAt = t0
        const spec = p.displayedCut.spec
        const validSource = committed && w.all.wrongSource === 0 && spec.images === s.images &&
          s.adapter.source.id === 'tianditu-img-c' &&
          Number(spec.draws[0].bindings[0].texture.split('/')[1]) === s.imageryVersion
        const sample = {width, height, pixels: fgPixels, levels, images: s.images, generation: s.imageryVersion,
          pose: JSON.stringify([record.view, sub.eyeOrigin, sub.projection, sub.logDepth]),
          unavailable: !validSource ? 'incorrect-source' :
            fgCovered !== fgPixels || fgImagery[-1] ? 'incomplete-foreground' : null}
        if (priorTilt) record.screenDetail = (${compareTiltForeground.toString()})(priorTilt, sample, raw)
        else tiltSamples[options.tiltPoint] = sample
      }
      evalState.witnesses.push(record)
      return record
    } catch (error) {
      evalState.errors.push({ at: performance.now(), where: 'safeOracle:' + tag, error: String(error) })
      return { executed: false, skippedReason: 'oracle_error', error: String(error), tag }
    }
  }

  evalState.requestSafeOracle = async function (tag, options = {}) {
    // Detach the four maps before the final request, including skip/error paths.
    const priorTilt = options.tiltPoint === 'settled' ? tiltSamples : null
    if (priorTilt) tiltSamples = {}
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
        const res = runSafeOracleSync(tag, options, priorTilt)
        res.waitedForValidatingMs = waited ? Math.round((performance.now() - start) * 100) / 100 : 0
        return res
      }
      if (hal.validating && !waited) {
        waited = true
        evalState.oracleStats.deferredForValidating += 1
      }
      // Back-to-back uploads may leave less than one timer tick between
      // validation groups. Wake on the real upload receipt and recheck
      // both the painted cut and hal.validating before reading anything.
      const receipt = hal.validating && evalState.lastUpload
      if (receipt) evalState.lastUpload = null
      await new Promise(resolve => {
        const timer = setTimeout(resolve, receipt ? Math.max(1, maxWaitMs - (performance.now() - start)) : 10)
        if (receipt) {
          const wake = () => { clearTimeout(timer); resolve() }
          receipt.then(wake, wake)
        }
      })
    }
    const res = runSafeOracleSync(tag, options, priorTilt)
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

  ${fixedPose ? `evalState.beginFixedPose = () => {
    const at = performance.now()
    const s = window.__terraProductDemo.viewer.runtime.scene
    evalState.tail = (${observeFixedPose.toString()})(s, parseImageryLevel, evalState.drawMeta)
    return at
  }` : ''}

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
    for (const name of ['uploadError', 'startFence', 'uploadBatch']) {
      if (typeof hal[name] !== 'function') continue
      const original = hal[name]
      hal[name] = function (...args) {
        const frame = r.tasks.platform.displayTime?.(), start = performance.now()
        try {
          const result = original.apply(this, args)
          if (name === 'uploadBatch' && result?.ready) evalState.lastUpload = result.ready
          return result
        } finally {
          const elapsed = performance.now() - start
          if (elapsed > 1 && evalState.slowUploads.length < 32) {
            const group = hal.uploadGroup
            evalState.slowUploads.push({label: evalState.phase, name, start, elapsed,
              drawAge: start - hal.lastDrawAt, frameAge: start - frame,
              draw: hal.drawVersion, lastUploadDraw: group?.drawVersion,
              active: !!r.tasks.workPriority, preview: !!r.tasks.isPreviewActive?.(),
              interrupted: !!group?.interrupted, interactive: !!group?.policy.interactive,
              buffers: !!group?.hasBuffers, entries: group?.count,
              batch: name === 'uploadBatch' ? args[0].map(item => item.kind) : undefined})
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

    const receipt = (${observeInputs.toString()})(evalState, viewer, document.querySelector('canvas'), () => performance.now())

    // Observe every drawBatch & scene.render without any GL calls.
    const origDrawBatch = hal.drawBatch.bind(hal)
    hal.drawBatch = function (frame, offscreen) {
      const ok = origDrawBatch(frame, offscreen)
      if (ok && !offscreen) {
        evalState.lastSubmission = { ...frame, draws: frame.draws.slice(), inputBatch: receipt(frame) }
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
      ${fixedPose ? `if (evalState.tail && !evalState.phase.endsWith('-witness')) {
        evalState.tail.submit(evalState.lastSubmission, evalState.lastPaintedCut, now)
      }` : ''}
      const view = viewer.camera.getView()
      const gpuTotal = p.gpuBytes || 0
      const gpuTex = p.gpuTextureBytes || 0
      const gpuFb = p.gpuFeedbackBytes || 0
      const gpuGeom = Math.max(0, gpuTotal - gpuTex - gpuFb)
      evalState.tileTrace?.geometry(gpuGeom)
      const frameRow = {
        at: now,
        label: evalState.phase,
        inputBatch: evalState.lastSubmission.inputBatch,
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

// Keep the original two distributions for comparisons. eventToSubmitMs
// starts at the DOM listener and credits any subsequent frame. The original
// end-to-end gate uses flushToSubmitMs, starting at the browser timestamp.
function analyzeInputLatency(events, flushes, frames, labelFilter) {
  const observed = events.filter(e => !labelFilter || e.label === labelFilter)
  const evs = observed.filter(e => e.type === 'wheel' || e.type === 'pointermove')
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
  // Only a submitted pose can acknowledge its inputs. If several flushes
  // preceded one submission, the latest pose includes all their motion.
  const accepted = observed.filter(e => e.batch)
  const receipts = []
  for (const e of accepted) {
    const f = fl.find(f => f.batch === e.batch)
    if (!e.trusted || !(e.input >= 0 && e.input <= e.at && e.at <= f?.at)) continue
    const frame = fs.find(row => row.inputBatch >= e.batch && row.at >= f.applied)
    if (frame) receipts.push({type: e.type, batch: e.batch, submittedBatch: frame.inputBatch,
      input: e.input, dom: e.at, applied: f.applied, submitted: frame.at})
  }
  const complete = receipts.length > 0 && receipts.length === accepted.length &&
    fl.every(f => !f.untracked && accepted.some(e => e.batch === f.batch && e.input === f.input)) &&
    observed.every(e => e.type !== 'wheel' || !e.deltaY || e.batch)
  return {
    eventCount: evs.length,
    allTrusted: evs.length > 0 && evs.every(e => e.trusted),
    acceptedInputs: accepted.length,
    complete,
    receipts,
    effectiveDispatchMs: summarizeDistribution(receipts.map(e => e.dom - e.input)),
    domToSubmitMs: summarizeDistribution(receipts.map(e => e.submitted - e.dom)),
    timestampToSubmitMs: summarizeDistribution(receipts.map(e => e.submitted - e.input)),
    dispatchMs: summarizeDistribution(dispatch),
    queueMs: summarizeDistribution(queued),
    applyAndSubmitMs: summarizeDistribution(submission),
    eventToSubmitMs: summarizeDistribution(lags),
    flushToSubmitMs: summarizeDistribution(flushLags)
  }
}

function domInputGate(id, input, max) {
  const p95 = round(input.domToSubmitMs.p95)
  return gate(id, input.complete && p95 !== null && p95 <= max, p95,
    `<= ${max} ms`, input.complete ? '' : `Incomplete input receipts (${input.receipts.length}/${input.acceptedInputs})`)
}

function mixedProgressGate(progress, lastSubmit, settledAt) {
  const required = TARGET_GATES.mixedInterruptTail.minProgressiveStepsDuringSlowLoad
  const verified = progress?.verified && Number.isFinite(lastSubmit) && lastSubmit <= progress.firstAt &&
    progress.firstAt <= progress.readyAt && progress.readyAt <= settledAt
  const fast = verified && progress.readyAt - lastSubmit <= TARGET_GATES.zoomDeep.slowLegThresholdMs
  const count = verified ? progress.steps.filter(s => s.at > lastSubmit && s.at <= progress.readyAt).length : null
  return gate('mixed.fixedPoseProgressiveSteps', fast || (verified && count >= required), count,
    fast ? 'N/A (fast)' : `>= ${required}`, verified ? '' : 'Missing fixed-pose evidence')
}

// Separate pre-cut time and the settled polling tail from the fixed-view
// interval. These diagnostics never feed the historical freeze gate.
function analyzeZoomProgress(progress, input, settled, releaseAt) {
  const invalid = reason => ({verified: false, reason})
  if (!progress?.verified || !Array.isArray(progress.gains)) return invalid('missing-pixel-identity')
  const {firstAt, earliestReadyAt, readyAt, gains} = progress
  const lastSubmit = input.complete ? Math.max(...input.receipts.map(r => r.submitted)) : null
  if (!Number.isFinite(lastSubmit)) return invalid('missing-input')
  const finalDraw = settled.lastFrame?.at
  if (!settled.settled || settled.cutId !== progress.cutId || !(releaseAt <= firstAt && lastSubmit <= firstAt &&
      firstAt <= earliestReadyAt && earliestReadyAt <= readyAt && readyAt <= finalDraw &&
      finalDraw <= settled.at)) return invalid('inconsistent-pose-window')
  let previous = firstAt, from = firstAt, to = firstAt
  for (const {at} of [...gains, {at: readyAt}]) {
    if (at - previous > to - from) { from = previous; to = at }
    previous = at
  }
  const timing = {lastSubmitAfterReleaseMs: round(lastSubmit - releaseAt),
    firstFixedFrameMs: round(firstAt - lastSubmit)}
  // A merged parent may hide earlier, differently detailed siblings. Keep
  // provable bounds, never report an exact interval from that history.
  if (progress.uncertainPixels || progress.ambiguousPixels || earliestReadyAt !== readyAt) {
    return {...invalid('ambiguous-pixel-history'), ...timing,
      visibleTargetWindowMs: [round(earliestReadyAt - lastSubmit), round(readyAt - lastSubmit)],
      targetToSettledPollMinMs: round(settled.at - readyAt),
      provenGains: gains.length, maxProvenGainGapMs: round(to - from)}
  }
  return {verified: true, ...timing,
    firstGainMs: gains.length ? round(gains[0].at - lastSubmit) : null,
    visibleTargetMs: round(readyAt - lastSubmit),
    gainCount: gains.length,
    maxVisibleGainGapMs: round(to - from),
    longestGapAfterSubmitMs: [round(from - lastSubmit), round(to - lastSubmit)],
    targetToLastDrawMs: round(finalDraw - readyAt),
    targetToSettledPollMs: round(settled.at - readyAt)}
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
  observeInputs,
  observeFixedPose,
  compareTiltForeground,
  buildBootstrapScript,
  analyzeProgressiveSteps,
  analyzeForegroundRegression,
  analyzeInputLatency,
  analyzeZoomProgress,
  domInputGate,
  mixedProgressGate,
  summarizeNetworkWindow,
  gate
}
