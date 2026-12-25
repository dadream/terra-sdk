'use strict'
const {isEvenPattern, metricCorners, scanSubtileDemand} = require('./subtile_index_table')
const {projectedTexelBound, feedbackValue} = require('./imagery_error')

const unit = Object.freeze({uvScale: 1})

// A quadrant from an odd patch can split once. Preserve the pixel count
// for each visible child so an occluded child never adds request priority.
function collectQuadrants(cut, patch, adapter, demands) {
  const {feedback, source, target, projection} = cut
  const {draw, metric, centerWeight} = patch
  const {slot, worldOrigin} = draw
  for (let q = 0; q < 4; ++q) {
    const error = feedback ? feedback.errors[4 * slot + q] :
      projectedTexelBound(metric, q, worldOrigin, projection.snapshot, projection.camera, unit, source.tile_size, projection)
    if (!(error > 0)) continue
    draw.imageryMask |= 1 << q
    const cell = draw.quadrantCells ? draw.quadrantCells[q] : adapter.quadrantCell(draw.anchor, q)
    const maxLevel = draw.oddSub ? Math.min(source.maximum_level, cell.level + 1) : cell.level
    const scale = 2 ** cell.level
    if (feedback?.subErrors && error > target && maxLevel > cell.level) {
      for (let y = 0; y < 2; ++y) for (let x = 0; x < 2; ++x) {
        const column = (q & 1) * 2 + x, row = (q >> 1) * 2 + y
        const rootError = feedbackValue(feedback, slot, 2, column, row) * scale
        if (!(rootError > 0)) continue
        cut.worst = Math.max(cut.worst, rootError)
        demands.push({cell: {level: maxLevel, row: cell.row * 2 + y, column: cell.column * 2 + x},
          rootError, centerWeight, maxLevel, pixels: feedbackValue(feedback, slot, 2, column, row, true)})
      }
    } else {
      const rootError = error * scale
      cut.worst = Math.max(cut.worst, rootError)
      demands.push({cell, rootError, centerWeight, maxLevel, pixels: feedbackValue(feedback, slot, 1, q & 1, q >> 1, true)})
    }
  }
}

// The first pass measures the local demand. Only rescan even patches
// when every visible patch can also represent the common finest level.
function* collectImageryDemand(scene, draws, projection, feedback) {
  const {adapter, pipeline, targetPixelError: target, maxSubGridDepth: depth, _st: table} = scene
  const {source, levelOffset} = adapter, {camera, snapshot} = projection
  const m = snapshot.projectionView, demands = [], patches = []
  const project = (p, r) => m[r + 3] + m[r] * p[0] + m[r + 1] * p[1] + m[r + 2] * p[2]
  const cut = {table, levelOffset, source, projection, feedback, target, depth, stack: [], sample: {}, steps: 0, worst: 0}
  for (let i = 0; i < draws.length; ++i) {
    if (i && !(i & 3)) yield
    const draw = draws[i]
    draw.imageryMask = 0
    if (!draw.visible) continue
    const metric = pipeline.geometryMetric(scene.source, draw.positions)
    const p = draw.worldOrigin, w = project(p, 12)
    const near = w > 0 && camera.range > 0 ? Math.min(2, Math.max(.125, camera.range / w)) : 1
    const centerWeight = near / (1 + Math.min(8, w > 0 ? Math.hypot(project(p, 0), project(p, 4)) / w : 4))
    if (draw.subtileCapable && table && isEvenPattern(draw.uvPattern) && metric) {
      const anchorLevel = draw.anchor[0] + levelOffset
      const patch = {draw, metric, corners: metricCorners(metric, draw.uvPattern), centerWeight, anchorLevel,
        maxLevel: Math.min(source.maximum_level, anchorLevel + depth)}
      patch.items = yield* scanSubtileDemand(cut, patch)
      patches.push(patch)
      yield
    } else collectQuadrants(cut, {draw, metric, centerWeight}, adapter, demands)
  }
  const level = Math.max(0, Math.min(source.maximum_level, Math.ceil(Math.log2(cut.worst / target))))
  const uniform = level > 0 && patches.length && patches.every(p => p.maxLevel >= level && level - p.anchorLevel <= 4) &&
    demands.every(d => d.maxLevel >= level)
  for (let i = 0; i < patches.length; ++i) {
    const patch = patches[i]
    if (uniform && patch.items.some(item => item.cell.level < level)) {
      demands.push(...(yield* scanSubtileDemand(cut, patch, level)))
      yield
    } else demands.push(...patch.items)
    if (!(i & 15)) yield
  }
  return {demands}
}

module.exports = {collectImageryDemand}
