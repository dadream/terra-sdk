'use strict'

// All continuous coordinates and matrix bounds stay double precision until
// the final patch-local uniforms. A CBDAM anchor is one of 4x2 * 2^depth
// geographic cells. It never straddles the antimeridian.
const TAU = 2 * Math.PI
const LIMIT = Math.atan(Math.sinh(Math.PI))
const MERCATOR_MAX_LATITUDE = 360 * LIMIT / TAU

function mercatorY(phi) {
  if (phi >= LIMIT) return 0
  if (phi <= -LIMIT) return 1
  return .5 - Math.asinh(Math.tan(phi)) / TAU
}

function mercatorPatch(anchor, first) {
  const n = 4 * 2 ** anchor[0], span = TAU / n
  const north = (.25 - anchor[1] / n) * TAU
  const ref = Math.max(-LIMIT, Math.min(LIMIT, north - span / 2))
  return {
    n, first, column: anchor[2], north, span, y: mercatorY(ref),
    top: mercatorY(north), bottom: mercatorY(north-span),
    // The shader takes differences from the clamped patch midpoint. Keep
    // entirely polar intervals outside [0,1] without large float offsets.
    uniforms: new Float32Array([span, Math.tan(Math.PI / 4 + ref / 2),
      Math.min(2, Math.max(-1, (north - LIMIT) / span)),
      Math.min(2, Math.max(-1, (north + LIMIT) / span))])
  }
}

// Half-open intervals on both axes. x=1 terminates the eastmost patch;
// the next patch starts at x=0. Neither the poles nor y ever wrap.
function mercatorCoverage(patch, depth, x, y, xEnd = x + 1, yEnd = y + 1) {
  const step = 2 ** -depth
  const bottom = mercatorY(patch.north - patch.span * yEnd * step)
  const top = mercatorY(patch.north - patch.span * y * step)
  if (!(top < bottom)) return null
  return {left: (patch.column + x * step) / patch.n,
    right: (patch.column + xEnd * step) / patch.n, top, bottom}
}

function tileRange(bounds, zoom) {
  const n = 2 ** zoom
  const x0 = Math.floor(bounds.left * n), x1 = Math.ceil(bounds.right * n)
  const y0 = Math.floor(bounds.top * n), y1 = Math.ceil(bounds.bottom * n)
  return {x0, x1, y0, y1, count: (x1 - x0) * (y1 - y0)}
}

function intersectsMercatorPatch(patch, tile) {
  const n = 2 ** (patch.first + tile.level), scale = n / patch.n
  return patch.top < patch.bottom && tile.column < (patch.column + 1) * scale &&
    tile.column + 1 > patch.column * scale && tile.row < patch.bottom * n && tile.row + 1 > patch.top * n
}

// Bound the difference between the analytic sphere and the piecewise
// linear surface. Include the actual height, position quantization and any
// vertex deviation. Each second derivative of a unit-sphere component is
// at most one. The interpolation remainder after barycentric averaging
// is bounded by the sum of angular variances (each <= range^2/4).
function* sphereEnvelope(patch, radius, origin, pos, uv, diameter2) {
  let residual = 0
  for (let i = 0; i < uv.length; i += 2) {
    const lat = patch.north - patch.span * uv[i+1]
    const lon = (patch.column + uv[i]) * patch.span - Math.PI, c = radius * Math.cos(lat)
    residual = Math.max(residual,
      Math.abs(origin[0]+pos[2*i]-c*Math.sin(lon)),
      Math.abs(origin[1]+pos[2*i+1]-radius*Math.sin(lat)),
      Math.abs(origin[2]+pos[2*i+2]-c*Math.cos(lon)))
    if (!(i & 511)) yield
  }
  return {patch, radius, pad:residual + .25*radius*patch.span*patch.span*diameter2 + 2}
}

// Intersect the cached geometry box with a tighter geographic envelope
// for this bin, excluding the polar cap. Without this step a WebGL1 view
// at 88 degrees can inherit distant imagery behind the edge of the cap.
function clipSourceBox({patch, radius, pad}, k, col, row, origin, box) {
  const step = patch.span * 2 ** -k
  const top = Math.min(LIMIT,patch.north-row*step), bottom = Math.max(-LIMIT,patch.north-(row+1)*step)
  if (bottom >= top) return false
  const lat = (top+bottom)/2, lon = patch.column*patch.span + (col+.5)*step - Math.PI
  const dx = step/2, dy = (top-bottom)/2
  const c = radius*Math.cos(lat), s = radius*Math.sin(lat), u = Math.cos(lon), v = Math.sin(lon)
  const slack = pad + .5*radius*(dx+dy)**2
  const intersect = (i, center, extent) => {
    const local = center - origin[i]
    box[i] = Math.max(box[i],local-extent-slack)
    box[i+3] = Math.min(box[i+3],local+extent+slack)
    return box[i] <= box[i+3]
  }
  return intersect(0,c*v,Math.abs(c*u)*dx+Math.abs(s*v)*dy) && intersect(1,s,c*dy) &&
    intersect(2,c*u,Math.abs(c*v)*dx+Math.abs(s*u)*dy)
}

// The row trigger is a cost hint only. The worst screen footprint of a
// source texel doubles along both axes when moving up one matrix level.
function parentCandidate(bounds, zoom, floor, error, target, trigger) {
  let range = tileRange(bounds, zoom)
  if (!(range.y1 - range.y0 > trigger) || !(error > 0) || !Number.isFinite(error)) return zoom
  const end = Math.max(floor, zoom - 2)
  while (zoom > end && 2 * error <= target) {
    const next = tileRange(bounds, zoom - 1)
    if (next.count >= range.count) break
    range = next
    --zoom
    error *= 2
  }
  return zoom
}

// Inverse projection of a source row edge in patch-local geographic UV.
// The first/last rows include the polar caps for drawing only. Their
// samples are replaced by an independent opaque cap in the fragment shader.
function rowBoundary(patch, y) {
  if (y <= 0) return -1
  if (y >= 1) return 2
  return (patch.north - Math.atan(Math.sinh((.5 - y) * TAU))) / patch.span
}

function projectedRect(patch, tile) {
  const matrix = 2 ** (patch.first + tile.level), scale = matrix / patch.n
  return new Float32Array([scale, scale,
    patch.column * scale - tile.column, patch.y * matrix - tile.row])
}

module.exports = {MERCATOR_MAX_LATITUDE, mercatorPatch, mercatorY, mercatorCoverage, tileRange, intersectsMercatorPatch,
  sphereEnvelope, clipSourceBox,
  parentCandidate, rowBoundary, projectedRect}
