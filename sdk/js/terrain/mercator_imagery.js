'use strict'
const {isEvenPattern, metricCorners, patternContainsCell} = require('./subtile_index_table')
const {feedbackValue, subtileErrorEstimate, geometryMetric} = require('./imagery_error')
const {abortError} = require('../transport/hal_response')
const {mercatorCoverage, tileRange, parentCandidate, MERCATOR_MAX_LATITUDE} = require('../imagery/mercator_projection')
const {tileKey} = require('../imagery/terra_imagery_adapter')

// Direct/WebGL1 paths can reuse the already quoted metric allocation while
// the layout and packed vertices are still owned. Do not retain positions.
function projectedGeometry(job, layout, patch, tasks, origin, radius) {
  let cancelled = false, pass
  return {
    cancel() { cancelled = true; return pass ? pass.cancel() : job.cancel() },
    promise:job.promise.then(async payload => {
      if (!payload.metric) return payload
      try {
        if (cancelled) throw abortError()
        pass = tasks.runBackground(geometryMetric(layout,payload.data,patch,payload.metric,origin,radius), 'mercator-metric')
        await pass.promise
        return payload
      } catch (error) { payload.release?.(); throw error }
    })
  }
}

// A coarse leaf can be sampled in only one corner. When another leaf
// forces a higher common zoom, projecting the entire coarse rectangle
// would request rows outside the measured view. Bound all positive bins,
// including disconnected islands. Keep the leaf's original worst error.
function visibleBounds(patch, k, x, y, fb, slot, whole) {
  const grid = fb?.subGrid, errors = fb?.subErrors
  if (!errors || !grid || grid <= 2 ** k) return whole
  const n = grid >> k, left = x*n, top = y*n
  const first = (fb.subIndex ? fb.subIndex[slot] : slot)*grid*grid + top*grid + left
  if (errors[first] && errors[first+(n-1)*(grid+1)]) return whole
  let x0 = n, y0 = n, x1 = 0, y1 = 0
  for (let j = 0; j < n; ++j) for (let i = 0; i < n; ++i) {
    if (!(errors[first+j*grid+i] > 0)) continue
    x0 = Math.min(x0,i); y0 = Math.min(y0,j)
    x1 = Math.max(x1,i+1); y1 = j+1
  }
  return y1 ? mercatorCoverage(patch,Math.log2(grid),left+x0,top+y0,left+x1,top+y1) : null
}

// First estimate local scale in geographic bins. A WebGL2 sample already
// contains the derivative of Mercator y. If measurement is unavailable
// on this path, the fixed-size Wasm metric gives the conservative bound
// ||J diag(1,cos(phi))|| <= ||J|| for every point of each clipped bin.
// Multiplying the scalar by cos(phi) would understate horizontal error.
function* collectMercatorDemand(scene, draws, projection, feedback) {
  const {adapter, targetPixelError:target, maxSubGridDepth:depth, mercatorRowTrigger:trigger = Infinity} = scene
  const {maximum_level:maximum, matrix_level_offset:first, tile_size:size} = adapter.source
  const leaves = [], stack = [], sample = {}, mat = projection.snapshot.projectionView
  const project = (p, i) => mat[i+3] + mat[i]*p[0] + mat[i+1]*p[1] + mat[i+2]*p[2]
  let worst = 0, steps = 0, pole = false
  for (const draw of draws) {
    draw.imageryMask = 0
    if (!draw.visible) continue
    const {slot, uvPattern:pattern, worldOrigin:p, mercator:patch} = draw
    const metric = feedback ? null : scene.pipeline.geometryMetric(scene.source, draw.positions)
    const corners = metric?.envelope ? null : metricCorners(metric, pattern), even = isEvenPattern(pattern)
    const base = draw.anchor[0] + adapter.levelOffset, scale = 2 ** base
    const maxLevel = Math.min(maximum, base + (feedback || metric ? depth : 1))
    const w = project(p, 12), range = projection.camera.range
    const screenSpan = metric?.envelope ?
      2*Math.atan(range*Math.tan((projection.camera.verticalFov||Math.PI/6)/2)/metric.envelope.radius) : Infinity
    if (metric?.envelope && (patch.top===0 || patch.bottom===1) &&
        (patch.top===patch.bottom || Math.abs(projection.camera.latitude)>=MERCATOR_MAX_LATITUDE)) pole = true
    const near = w > 0 && range > 0 ? Math.min(2, Math.max(.125, range/w)) : 1
    const centerWeight = near / (1 + Math.min(8, w > 0 ? Math.hypot(project(p, 0), project(p, 4)) / w : 4))
    for (let q = 0; q < 4; ++q) stack.push(1, q&1, q>>1)
    while (stack.length) {
      const y = stack.pop(), x = stack.pop(), k = stack.pop()
      if (++steps % 16 === 0) yield
      if (even && !patternContainsCell(pattern, k, x, y)) continue
      const error = feedback ? 2 * feedbackValue(feedback, slot, k, x, y) :
        subtileErrorEstimate(metric, pattern, k, x, y, p, projection, size, corners, sample).unitError
      if (!(error > 0)) continue
      const whole = mercatorCoverage(patch,k,x,y)
      if (!whole) { pole = true; continue }
      if ((base + k < maxLevel && error > target * 2 ** k) || (k < depth && patch.span > screenSpan * 2 ** k)) {
        for (let q = 0; q < 4; ++q) stack.push(k+1, 2*x+(q&1), 2*y+(q>>1))
        continue
      }
      const bounds = visibleBounds(patch,k,x,y,feedback,slot,whole)
      if (!bounds) { pole = true; continue }
      const rootError = error * scale
      worst = Math.max(worst, rootError)
      draw.imageryMask |= 1 << ((x >> (k-1)) + 2*(y >> (k-1)))
      leaves.push({bounds, whole, rootError, maxLevel, centerWeight, pixels:feedbackValue(feedback, slot, k, x, y, true)})
    }
  }
  if (!leaves.length) return {demands:[], polarOnly:feedback ? feedback.polarPixels > 0 : pole}
  const levelFor = e => Math.max(0, Math.ceil(Math.log2(e / target)))
  const uniform = Math.min(maximum, levelFor(worst))
  // Try the common finest level on the actual visible footprint, not the
  // whole parent tiles. Abort enumeration as soon as it cannot fit. The
  // local pass has at most one source column per bin, even near a pole.
  function* collect(common) {
    const groups = new Map()
    let rowExperiment = false, clipped = false
    for (const leaf of leaves) {
      const {rootError, centerWeight, pixels, bounds, maxLevel} = leaf
      if (common && maxLevel < uniform) return null
      const level = common ? uniform : Math.min(maxLevel, levelFor(rootError))
      const zoom = level + first, range = tileRange(bounds, zoom)
      // Preserve the conservative uniform budget test. Clipping a few
      // rows must not promote the entire horizon from a regional target
      // to a much more expensive common zoom. Count hidden keys once for
      // that test, but give them no pixels, error, or transport demand.
      const budget = common && bounds !== leaf.whole ? tileRange(leaf.whole,zoom) : range
      if (common && budget.count > scene.maximumTiles) return null
      const minimumLevel = common && feedback && Number.isFinite(trigger)
        ? parentCandidate(bounds, zoom, first, rootError / 2 ** level, target, trigger) - first : level
      if (minimumLevel < level) rowExperiment = true
      for (let row = budget.y0; row < budget.y1; ++row) for (let column = budget.x0; column < budget.x1; ++column) {
        if (++steps % 32 === 0) yield
        const cell = {level, row, column}, key = tileKey(cell)
        let g = groups.get(key)
        if (common && groups.size >= scene.maximumTiles && g === undefined) return null
        if (budget !== range && (row < range.y0 || row >= range.y1 || column < range.x0 || column >= range.x1)) {
          if (g === undefined) { groups.set(key,null); clipped = true }
          continue
        }
        if (!g) {
          groups.set(key, g = {cell, rootError, centerWeight, pixels:0, maxLevel, minimumLevel})
        } else {
          g.rootError = Math.max(g.rootError, rootError)
          g.maxLevel = Math.min(g.maxLevel, maxLevel)
          g.minimumLevel = Math.max(g.minimumLevel, minimumLevel)
          g.centerWeight = Math.max(g.centerWeight, centerWeight)
        }
        g.pixels += pixels / range.count
      }
    }
    const demands = [...groups.values()]
    return {demands:clipped ? demands.filter(Boolean) : demands, rowExperiment}
  }
  return (yield* collect(true)) || (yield* collect(false))
}

// Keep the measured scale on this source's pool only. Mercator draws walk
// the source tree directly. Neither geographic row predictions nor an old
// tile lookup are valid inputs to a new projected cut.
function rememberMercatorView(pool, camera, settled, drawn, target) {
  const plan = settled.coherence
  if (!drawn.measured || !drawn.coherent || !plan.measured || !plan.coherent ||
      !Number.isFinite(settled.imageryError) || settled.imageryError > target || !(drawn.maximumLevel > 0) ||
      plan.minimumLevel !== drawn.minimumLevel || plan.maximumLevel !== drawn.maximumLevel) return
  pool.mercatorView = {camera, level:drawn.maximumLevel, error:settled.peakError,
    target, mixed:drawn.uniformLevel === null}
}

module.exports = {collectMercatorDemand, projectedGeometry, rememberMercatorView}
