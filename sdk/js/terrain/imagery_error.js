'use strict'

// Per quadrant: local-space AABB and a conservative upper bound on the
// world-space Jacobian of POSITION with respect to the original anchor UV.
const metricBytes = 4 * 7 * 8
function* geometryMetric(layout, packed) {
  const positions = new Float32Array(packed.buffer, packed.byteOffset, packed.byteLength / 4)
  const metric = new Float64Array(28)
  for (let i = 0; i < 28; i += 7) {
    metric.fill(Infinity, i, i + 3); metric.fill(-Infinity, i + 3, i + 6)
  }
  for (let i = 0; i < layout.indices.length; i += 3) {
    const a = layout.indices[i], b = layout.indices[i+1], c = layout.indices[i+2]
    const off = (layout.cells[a*2] + layout.cells[a*2+1]*2)*7, uv = layout.uv
    const u1 = uv[b*2]-uv[a*2], u2 = uv[c*2]-uv[a*2], v1 = uv[b*2+1]-uv[a*2+1], v2 = uv[c*2+1]-uv[a*2+1]
    const det = u1*v2-u2*v1
    if (det !== 0) {
      let norm = 0
      for (let axis = 0; axis < 3; ++axis) {
        const p = positions[a*4+axis], q = positions[b*4+axis], r = positions[c*4+axis]
        metric[off+axis] = Math.min(metric[off+axis], p, q, r)
        metric[off+3+axis] = Math.max(metric[off+3+axis], p, q, r)
        const du = ((q-p)*v2 - (r-p)*v1)/det, dv = ((r-p)*u1 - (q-p)*u2)/det
        norm += du*du+dv*dv
      }
      metric[off+6] = Math.max(metric[off+6],Math.sqrt(norm))
    }
    if (i % 192 === 0) yield
  }
  return metric
}

function projectedTexelBound(metric, quadrant, origin, snapshot, camera, binding, tileSize) {
  if (!metric) return Infinity
  const i = quadrant * 7
  if (!metric[i+6]) return 0
  const view = snapshot.viewMatrix
  let depth = -view[11]
  const halfY = Math.tan((camera.verticalFov || Math.PI / 6) / 2), halfX = halfY * camera.width / camera.height
  for (let j = 0; j < 3; ++j) {
    const z = -view[8+j]
    depth += z * (origin[j] + metric[i + (z < 0 ? 3 : 0) + j])
  }
  // Visible points are clipped to near and |x/z|,|y/z| <= tan(fov/2).
  const focal = camera.height / (2 * halfY)
  return metric[i+6] * focal * Math.sqrt(1 + halfX*halfX + halfY*halfY) /
    (Math.max(snapshot.nearPlane, depth) * 2 * binding.uvScale * tileSize)
}
module.exports = {geometryMetric, projectedTexelBound, metricBytes}
