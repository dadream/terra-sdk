const surface = require('../../sdk/js/terrain/terra_surface_plan')

// The caller supplies an earlier measurement of this immutable mesh and view.
// Clipped projective regions are already exact; only whole-block derivative
// bounds need tightening. Reuse their output objects, not another triangle cache.
function* refineMeasurements(model, origin, context, previous) {
  const projected = [], loose = new Set()
  for (const region of previous.regions) {
    if (region.projection) projected.push(region)
    else loose.add(region.uv)
  }
  if (!projected.length) return yield* surface.surfaceMeasurements(model, origin, context, false, true)
  if (!loose.size) return Object.assign({}, previous, {refinable: false})
  const blocks = model.blocks.filter(block => loose.has(block.uv))
  // Identity ties each summary to its immutable block. Foreign summaries must
  // take the complete measurement path rather than silently omit a block.
  if (blocks.length !== loose.size) return yield* surface.surfaceMeasurements(model, origin, context, false, true)
  // Preserve the model's native-view getters across cooperative yields.
  const selected = Object.assign(Object.create(model), {blocks})
  const tightened = yield* surface.surfaceMeasurements(selected, origin, context, false, true)
  const regions = tightened.regions.concat(projected)
  return Object.assign({}, previous, {
    regions, refinable: false,
    pixelsPerUv: regions.reduce((error, region) => Math.max(error, region.pixelsPerUv), 0),
    // This remains a conservative ordering hint; SSE uses the exact regions.
    centerDistance: Math.min(previous.centerDistance, tightened.centerDistance)
  })
}

module.exports = {refineMeasurements}
