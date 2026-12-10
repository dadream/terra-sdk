'use strict'

function yawDistance(a, b) {
  const angle = a.yaw-b.yaw
  return Math.abs(Math.atan2(Math.sin(angle),Math.cos(angle)))
}

// An orbit owns world-space coverage around its accepted pivot. Pitch is an
// orientation change, just like heading, and does not invalidate that coverage.
// Exact pose reuse must additionally compare BOTH orientation components.
function sameOrbit(a,b) {
  return !!(a&&b&&!a.model&&!b.model&&a.width===b.width&&a.height===b.height&&a.verticalFov===b.verticalFov&&
    Math.abs(a.longitude-b.longitude)<1e-8&&Math.abs(a.latitude-b.latitude)<1e-8&&
    Math.abs(a.targetHeight-b.targetHeight)<.01&&Math.abs(a.range-b.range)<Math.max(.01,b.range*1e-7))
}

function orientationDistance(a,b) {
  return Math.hypot(yawDistance(a,b),a.tilt-b.tilt)
}

module.exports={sameOrbit,orientationDistance}
