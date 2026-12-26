'use strict'

const {cameraRay, sphereHit} = require('../camera/camera_rays')

// Conservative slab test against the already retained world-space bounds.
// Include rounding of the eye-relative Float32 coordinates at the edges.
function intersects(ray, bounds) {
  if (!bounds) return true
  let entry = 0, exit = Infinity
  for (let i = 0; i < 3; ++i) {
    const low = bounds[i] - ray.origin[i], high = bounds[i+3] - ray.origin[i]
    const pad = Math.max(1, Math.abs(low), Math.abs(high)) * 1e-6
    const step = ray.direction[i]
    if (!step) {
      if (low > pad || high < -pad) return false
      continue
    }
    const a = (low - pad) / step, b = (high + pad) / step
    entry = Math.max(entry, Math.min(a, b))
    exit = Math.min(exit, Math.max(a, b))
    if (entry > exit) return false
  }
  return true
}

function pickDisplayedGround(runtime, {x, y}) {
  const frame = runtime.presented, pool = runtime.scene?.pipeline, cut = pool?.displayedCut
  if (!frame || runtime.destroyed || frame.budget !== runtime.budget || !cut || pool.surfaceLost ||
      frame.epoch !== pool.surfaceEpoch || frame.id !== cut.spec.id || !cut.visible?.length) return null
  const {budget, snapshot} = frame
  const {cssWidth, cssHeight, physicalWidth, physicalHeight} = budget
  if (x < 0 || x >= cssWidth || y < 0 || y >= cssHeight) return null
  const u = x / cssWidth, v = y / cssHeight
  const ray = cameraRay(snapshot, u * physicalWidth, v * physicalHeight,
    physicalWidth, physicalHeight, Math.fround(runtime.fovRadians))
  const reference = runtime.options.terrain === false, radius = runtime.manifest.radius
  const view = snapshot.viewMatrix, d = ray.direction
  const forward = -(d[0] * view[8] + d[1] * view[9] + d[2] * view[10])
  let world, depth
  if (reference) {
    // The context may already be invalid before the loss event reaches the pipeline.
    if (runtime.hal?.gl?.isContextLost?.()) return null
    world = sphereHit(ray, radius)
    if (!world) return null
    depth = Math.hypot(...world.map((p, i) => p - ray.origin[i])) * forward
  } else {
    const draws = cut.visible.filter(draw => draw.subtiles?.length !== 0 && intersects(ray, draw.bounds))
    if (!draws.length || !frame.projection) return null
    depth = runtime.hal.pickGroundDepth?.(frame, draws, 2*u-1, 1-2*v)
    if (!(depth > 0)) return null
    world = ray.origin.map((p, i) => p + d[i] * (depth / forward))
  }
  if (!Number.isFinite(depth) || depth < snapshot.nearPlane || depth > snapshot.farPlane) return null
  const revision = cut.spec.revision
  const result = {revision, source: reference ? 'reference-sphere' : 'rendered-surface',
    status: reference ? 'reference' : 'ready'}
  if (!radius) return {...result, mode: 'planar', x: world[0], y: world[1],
    heightMeters: world[2], coordinate: world}
  const longitudeDegrees = Math.atan2(world[0], world[2]) * 180 / Math.PI
  const latitudeDegrees = Math.atan2(world[1], Math.hypot(world[0], world[2])) * 180 / Math.PI
  const heightMeters = reference ? 0 : Math.hypot(...world) - radius
  return {...result, mode: 'globe', longitudeDegrees, latitudeDegrees, heightMeters,
    coordinate: [longitudeDegrees, latitudeDegrees, heightMeters]}
}

module.exports = {pickDisplayedGround}
