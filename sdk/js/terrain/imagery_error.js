'use strict'

// Each quadrant has four spatial bins. Every triangle contributes its complete
// bounds and Jacobian to one bin, including triangles crossing a bin edge.
const bins = 4, fields = 7, metricBytes = 4 * bins * fields * Float64Array.BYTES_PER_ELEMENT
const retainedBounds = new WeakMap()
function* geometryMetric(layout, packed) {
  const positions = new Float32Array(packed.buffer, packed.byteOffset, packed.byteLength / 4)
  const metric = new Float64Array(4 * bins * fields)
  for (let i = 0; i < metric.length; i += fields) {
    metric.fill(Infinity, i, i + 3); metric.fill(-Infinity, i + 3, i + 6)
  }
  for (let i = 0; i < layout.indices.length; i += 3) {
    const a = layout.indices[i], b = layout.indices[i+1], c = layout.indices[i+2]
    const uv = layout.uv, qx = layout.cells[a*2], qy = layout.cells[a*2+1]
    const right = uv[a*2]+uv[b*2]+uv[c*2] > 3*(qx*.5+.25)
    const bottom = uv[a*2+1]+uv[b*2+1]+uv[c*2+1] > 3*(qy*.5+.25)
    const off = ((qx+qy*2)*bins + Number(right) + 2*Number(bottom))*fields
    const u1 = uv[b*2]-uv[a*2], u2 = uv[c*2]-uv[a*2], v1 = uv[b*2+1]-uv[a*2+1], v2 = uv[c*2+1]-uv[a*2+1]
    const det = u1*v2-u2*v1
    let uu = 0, vv = 0, cross = 0
    for (let axis = 0; axis < 3; ++axis) {
      const p = positions[a*4+axis], q = positions[b*4+axis], r = positions[c*4+axis]
      metric[off+axis] = Math.min(metric[off+axis], p, q, r)
      metric[off+3+axis] = Math.max(metric[off+3+axis], p, q, r)
      if (!det) continue
      const du = ((q-p)*v2 - (r-p)*v1)/det, dv = ((r-p)*u1 - (q-p)*u2)/det
      uu += du*du; vv += dv*dv; cross += du*dv
    }
    if (det) {
      // Largest singular value of the 3x2 world-space derivative. The
      // symmetric 2x2 Gram matrix has this closed-form maximum eigenvalue.
      const delta = uu-vv, twiceCross = 2*cross
      const squared = delta*delta + twiceCross*twiceCross
      const radius = Number.isFinite(squared) ? Math.sqrt(squared) : Math.hypot(delta,twiceCross)
      const squaredNorm = (uu+vv+radius)*.5
      metric[off+6] = Math.max(metric[off+6], squaredNorm)
    }
    if (i % 192 === 0) yield
  }
  // The square root is monotone, so only the maximum in each bin needs it.
  for (let i = 6; i < metric.length; i += fields) metric[i] = Math.sqrt(metric[i])
  return metric
}

// Bounds of the actual indexed triangles, in world coordinates. A retained
// cut also serves input poses for which native visibility is already stale.
function fragmentBounds(metric, origin) {
  if (!metric) return null
  const box=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]
  for(let i=0;i<metric.length;i+=fields) for(let axis=0;axis<3;++axis) {
    box[axis]=Math.min(box[axis],origin[axis]+metric[i+axis])
    box[axis+3]=Math.max(box[axis+3],origin[axis]+metric[i+axis+3])
  }
  return box.every(Number.isFinite)?box:null
}

// A funded geometry metric remains immutable until its GPU entry is retired.
// Imagery-only cuts and repeated views can use the same world-space bounds.
function retainedFragmentBounds(metric, origin) {
  if (!metric) return null
  const x = origin[0], y = origin[1], z = origin[2]
  const previous = retainedBounds.get(metric)
  if (previous && Object.is(previous.x, x) && Object.is(previous.y, y) && Object.is(previous.z, z))
    return previous.bounds
  const bounds = fragmentBounds(metric, origin)
  if (bounds) Object.freeze(bounds)
  retainedBounds.set(metric, {x, y, z, bounds})
  return bounds
}

function frustumSides(matrix) {
  const sides=[]
  for(const row of [0,4]) for(const sign of [-1,1]) {
    const plane=[]
    for(let axis=0;axis<4;++axis) plane.push(matrix[12+axis]+sign*matrix[row+axis])
    // Guard the absolute-to-camera-relative Float32 conversion in the shader.
    for(let axis=0;axis<3;++axis)plane.push(axis+(plane[axis]>0?3:0))
    plane.push(plane[3]+16*(Math.abs(plane[0])+Math.abs(plane[1])+Math.abs(plane[2])))
    sides.push(plane)
  }
  return sides
}

function frustumVisibility(matrix, sides = frustumSides(matrix)) {
  return box=>{
    if (!box) return true
    for (let side = 0; side < sides.length; ++side) {
      const p = sides[side]
      if (p[7]+p[0]*box[p[4]]+p[1]*box[p[5]]+p[2]*box[p[6]]<0) return false
    }
    return true
  }
}

function prepareImageryProjection(snapshot, camera, halfY = Math.tan((camera.verticalFov || Math.PI / 6) / 2)) {
  const halfX = halfY * camera.width / camera.height
  return {snapshot, camera, sides: frustumSides(snapshot.projectionView), focal: camera.height / (2 * halfY),
    diagonal: Math.sqrt(1 + halfX*halfX + halfY*halfY)}
}

function projectedTexelBound(metric, quadrant, origin, snapshot, camera, binding, tileSize, projection) {
  if (!metric) return Infinity
  if (!projection) projection = prepareImageryProjection(snapshot, camera)
  let result = 0
  const count = metric.length / (4 * fields)
  for (let bin = 0; bin < count; ++bin) {
    const i = (quadrant * count + bin) * fields
    if (metric[i+6]) result = Math.max(result, binBound(metric,i,origin,snapshot,projection,binding,tileSize))
  }
  return result
}

function binBound(metric,i,origin,snapshot,projection,binding,tileSize) {
  // The native draw can intersect the view even when an individual quadrant
  // lies entirely outside it. Test the extreme corner against each side of
  // the homogeneous frustum before charging it any screen error.
  const sides = projection.sides
  for (let side = 0; side < sides.length; ++side) {
    const p = sides[side]
    const support = p[3] + p[0] * (origin[0] + metric[i+p[4]]) +
      p[1] * (origin[1] + metric[i+p[5]]) + p[2] * (origin[2] + metric[i+p[6]])
    if (support < -1) return 0
  }
  const view = snapshot.viewMatrix
  let depth = -view[11]
  for (let j = 0; j < 3; ++j) {
    const z = -view[8+j]
    depth += z * (origin[j] + metric[i + (z < 0 ? 3 : 0) + j])
  }
  // Visible points are clipped to near and |x/z|,|y/z| <= tan(fov/2).
  return metric[i+6] * projection.focal * projection.diagonal /
    (Math.max(snapshot.nearPlane, depth) * 2 * binding.uvScale * tileSize)
}
module.exports = {geometryMetric, prepareImageryProjection, projectedTexelBound, fragmentBounds, retainedFragmentBounds,
  frustumVisibility, metricBytes}
