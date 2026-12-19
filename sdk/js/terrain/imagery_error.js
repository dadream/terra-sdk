'use strict'
const B = 4, F = 7, metricBytes = 4 * B * F * 8, rBounds = new WeakMap()

function* geometryMetric(lay, packed) {
  const pos = new Float32Array(packed.buffer, packed.byteOffset, packed.byteLength / 4), m = new Float64Array(4 * B * F)
  for (let i = 0; i < m.length; i += F) { m.fill(Infinity, i, i + 3); m.fill(-Infinity, i + 3, i + 6) }
  const uv = lay.uv, idx = lay.indices, cls = lay.cells
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2], qx = cls[a * 2], qy = cls[a * 2 + 1]
    const rt = uv[a * 2] + uv[b * 2] + uv[c * 2] > 3 * (qx * .5 + .25), bt = uv[a * 2 + 1] + uv[b * 2 + 1] + uv[c * 2 + 1] > 3 * (qy * .5 + .25)
    const o = ((qx + qy * 2) * B + Number(rt) + 2 * Number(bt)) * F
    const u1 = uv[b * 2] - uv[a * 2], u2 = uv[c * 2] - uv[a * 2], v1 = uv[b * 2 + 1] - uv[a * 2 + 1], v2 = uv[c * 2 + 1] - uv[a * 2 + 1], det = u1 * v2 - u2 * v1
    let uu = 0, vv = 0, cr = 0
    for (let x = 0; x < 3; ++x) {
      const p = pos[a * 4 + x], q = pos[b * 4 + x], r = pos[c * 4 + x]
      m[o + x] = Math.min(m[o + x], p, q, r); m[o + 3 + x] = Math.max(m[o + 3 + x], p, q, r)
      if (!det) continue
      const du = ((q - p) * v2 - (r - p) * v1) / det, dv = ((r - p) * u1 - (q - p) * u2) / det
      uu += du * du; vv += dv * dv; cr += du * dv
    }
    if (det) {
      const dl = uu - vv, tc = 2 * cr, sq = dl * dl + tc * tc
      m[o + 6] = Math.max(m[o + 6], (uu + vv + (Number.isFinite(sq) ? Math.sqrt(sq) : Math.hypot(dl, tc))) * .5)
    }
    if (i % 192 === 0) yield
  }
  for (let i = 6; i < m.length; i += F) m[i] = Math.sqrt(m[i])
  return m
}

function fragmentBounds(m, o) {
  if (!m) return null
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  for (let i = 0; i < m.length; i += F) for (let a = 0; a < 3; ++a) { b[a] = Math.min(b[a], o[a] + m[i + a]); b[a + 3] = Math.max(b[a + 3], o[a] + m[i + a + 3]) }
  return b.every(Number.isFinite) ? b : null
}

function retainedFragmentBounds(m, o) {
  if (!m) return null
  const x = o[0], y = o[1], z = o[2], p = rBounds.get(m)
  if (p && Object.is(p.x, x) && Object.is(p.y, y) && Object.is(p.z, z)) return p.b
  const b = fragmentBounds(m, o); if (b) Object.freeze(b)
  rBounds.set(m, {x, y, z, b}); return b
}

function frustumSides(mat) {
  const s = []
  for (const r of [0, 4]) for (const sg of [-1, 1]) {
    const p = []
    for (let a = 0; a < 4; ++a) p.push(mat[12 + a] + sg * mat[r + a])
    for (let a = 0; a < 3; ++a) p.push(a + (p[a] > 0 ? 3 : 0))
    p.push(p[3] + 16 * (Math.abs(p[0]) + Math.abs(p[1]) + Math.abs(p[2])))
    s.push(p)
  }
  return s
}

const frustumVisibility = (mat, sides = frustumSides(mat)) => b => {
  if (!b) return true
  for (const p of sides) if (p[7] + p[0] * b[p[4]] + p[1] * b[p[5]] + p[2] * b[p[6]] < 0) return false
  return true
}

function prepareImageryProjection(snapshot, camera, hy = Math.tan((camera.verticalFov || Math.PI / 6) / 2)) {
  const hx = hy * camera.width / camera.height
  return {snapshot, camera, sides: frustumSides(snapshot.projectionView), focal: camera.height / (2 * hy), diagonal: Math.sqrt(1 + hx * hx + hy * hy)}
}

function projectedTexelBound(m, q, o, sn, cam, bd, ts, pr) {
  if (!m) return Infinity
  if (!pr) pr = prepareImageryProjection(sn, cam)
  let res = 0; const n = m.length / (4 * F)
  for (let b = 0; b < n; ++b) { const i = (q * n + b) * F; if (m[i + 6]) res = Math.max(res, binBound(m, i, o, sn, pr, bd, ts)) }
  return res
}

function binBound(m, i, o, sn, pr, bd, ts) {
  for (const p of pr.sides) if (p[3] + p[0] * (o[0] + m[i + p[4]]) + p[1] * (o[1] + m[i + p[5]]) + p[2] * (o[2] + m[i + p[6]]) < -1) return 0
  const v = sn.viewMatrix; let d = -v[11]
  for (let j = 0; j < 3; ++j) { const z = -v[8 + j]; d += z * (o[j] + m[i + (z < 0 ? 3 : 0) + j]) }
  return m[i + 6] * pr.focal * pr.diagonal / (Math.max(sn.nearPlane, d) * 2 * bd.uvScale * ts)
}

function extractPatchCorners(pos, d = 64, st = 3, pad = 0) {
  const last = ((d + 1) * (d + 2)) / 2 - 1, out = new Float64Array(10)
  for (let a = 0; a < 3; ++a) { out[a] = pos[a]; out[3 + a] = pos[d * st + a]; out[6 + a] = pos[last * st + a] }
  out[9] = pad; return out
}

function subtileBox(m, pat, k, sc, sr, cn = null, box = []) {
  if (!m) return null
  box[0] = box[1] = box[2] = Infinity
  box[3] = box[4] = box[5] = -Infinity
  box[6] = 0
  const sh = Math.max(0, k - 2), bx0 = k === 1 ? sc * 2 : sc >> sh, by0 = k === 1 ? sr * 2 : sr >> sh, sp = k === 1 ? 2 : 1
  for (let dy = 0; dy < sp; ++dy) for (let dx = 0; dx < sp; ++dx) {
    const bx = bx0 + dx, by = by0 + dy, i = (((bx >> 1) + (by >> 1) * 2) * B + (bx & 1) + 2 * (by & 1)) * F
    if (!Number.isFinite(m[i])) continue
    for (let a = 0; a < 3; ++a) { if (m[i + a] < box[a]) box[a] = m[i + a]; if (m[i + 3 + a] > box[3 + a]) box[3 + a] = m[i + 3 + a] }
    if (m[i + 6] > box[6]) box[6] = m[i + 6]
  }
  if (!Number.isFinite(box[0])) return null
  if (cn?.length >= 10 && cn[9] >= 0 && Number.isFinite(cn[9]) && k >= 2) {
    const g = 1 << k, mx = g - 1, pad = cn[9]
    const lx = pat === 0 ? sc : pat === 1 ? mx - sc : pat === 2 ? mx - sr : sr
    const ly = pat === 0 ? sr : pat === 1 ? mx - sr : pat === 2 ? sc : mx - sc
    const count = lx + ly === mx ? 3 : 4
    for (let a = 0; a < 3; ++a) {
      let lo = Infinity, hi = -Infinity; const p0 = cn[a], ex = (cn[3 + a] - p0) / g, ey = (cn[6 + a] - p0) / g
      for (let j = 0; j < count; ++j) {
        const value = p0 + ex * (lx + (j & 1)) + ey * (ly + (j >> 1))
        if (value < lo) lo = value
        if (value > hi) hi = value
      }
      box[a] = Math.max(box[a], lo - pad); box[3 + a] = Math.min(box[3 + a], hi + pad)
    }
  }
  return box
}

// Only the numeric result leaves this synchronous calculation. Direct callers
// of subtileBox still receive independent bounds.
const scratchBox = new Float64Array(7)
function subtileErrorEstimate(m, pat, k, sc, sr, o, pr, ts, cn = null) {
  if (!m || !pr) return {visible: true, unitError: Infinity}
  const box = subtileBox(m, pat, k, sc, sr, cn, scratchBox); if (!box) return {visible: false, unitError: 0}
  for (const p of pr.sides) if (p[3] + p[0] * (o[0] + box[p[4]]) + p[1] * (o[1] + box[p[5]]) + p[2] * (o[2] + box[p[6]]) < -1) return {visible: false, unitError: 0}
  const v = pr.snapshot.viewMatrix; let mn = -v[11], mx = -v[11]
  for (let j = 0; j < 3; ++j) { const z = -v[8 + j]; mn += z * (o[j] + box[(z < 0 ? 3 : 0) + j]); mx += z * (o[j] + box[(z < 0 ? 0 : 3) + j]) }
  if (mx < pr.snapshot.nearPlane) return {visible: false, unitError: 0}
  return {visible: true, unitError: box[6] * pr.focal * pr.diagonal / (Math.max(pr.snapshot.nearPlane, mn) * ts)}
}

module.exports = {geometryMetric, prepareImageryProjection, projectedTexelBound, fragmentBounds, retainedFragmentBounds,
  frustumVisibility, metricBytes, extractPatchCorners, subtileBox, subtileErrorEstimate}
