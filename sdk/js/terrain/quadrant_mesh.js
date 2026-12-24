'use strict'
const plans = new WeakMap(), SB = 8192
function planningQuote(uv) {
  if (!(uv instanceof Float32Array) || !uv.length || uv.length % 2 || uv.length / 2 > 65536) throw Error('UV')
  return {bytes: 0, workspaceBytes: uv.length * 2 + SB}
}
const orig = p => { for (let i = 0; i < 3; ++i) if (p[i + 2] === 1) return i; return -1 }
function clip(inp, ax, gt) {
  const out = []
  for (let i = 0; i < inp.length; ++i) {
    const a = inp[i], b = inp[(i + 1) % inp.length], ia = gt ? a[ax] >= .5 : a[ax] <= .5, ib = gt ? b[ax] >= .5 : b[ax] <= .5
    if (ia) out.push(a)
    if (ia !== ib) { const t = (.5 - a[ax]) / (b[ax] - a[ax]), p = a.map((v, j) => v + (b[j] - v) * t); p[ax] = .5; out.push(p) }
  }
  return out
}
const half = (a, b, c) => a <= .5 && b <= .5 && c <= .5 ? 0 : a >= .5 && b >= .5 && c >= .5 ? 1 : -1

function* walk(uv, st, fi, ic, emit) {
  let triangles = 0, splitTriangles = 0
  const ids = [0, 0, 0], poly = [[0, 0, 1, 0, 0], [0, 0, 0, 1, 0], [0, 0, 0, 0, 1]], [p0, p1, p2] = poly, nv = uv.length / 2
  for (let o = 2; o < ic; ++o) {
    if (o % 64 === 0) yield
    const e = fi + o, d = o % 2
    ids[0] = st[e - 2 + d]; ids[1] = st[e - 1 - d]; ids[2] = st[e]
    if (Math.max(ids[0], ids[1], ids[2]) >= nv) throw Error('outside')
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[0] === ids[2]) continue
    ++triangles
    for (let i = 0; i < 3; ++i) { poly[i][0] = uv[ids[i] * 2]; poly[i][1] = uv[ids[i] * 2 + 1] }
    const x = half(p0[0], p1[0], p2[0]), y = half(p0[1], p1[1], p2[1])
    if (x >= 0 && y >= 0) {
      if ((p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]) !== 0) emit(ids, p0, p1, p2, x + 2 * y, true)
      continue
    }
    let pcs = 0
    for (let c = 0; c < 4; ++c) {
      const ps = clip(clip(poly, 0, Boolean(c % 2)), 1, Boolean(c >> 1))
      for (let i = 2; i < ps.length; ++i) {
        const p = ps[0], q = ps[i - 1], r = ps[i]
        if ((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) === 0) continue
        emit(ids, p, q, r, c, orig(p) >= 0 && orig(q) >= 0 && orig(r) >= 0); ++pcs
      }
    }
    if (pcs > 1) ++splitTriangles
  }
  return {triangles, splitTriangles}
}

function* planQuadrantLayoutSteps(uv, st, fi = 0, ic = st.length) {
  planningQuote(uv)
  if (!(st instanceof Uint16Array) || !Number.isInteger(fi) || !Number.isInteger(ic) || fi < 0 || ic < 3 || fi + ic > st.length) throw Error('geometry')
  for (let i = 0; i < uv.length; ++i) {
    if (!Number.isFinite(uv[i]) || uv[i] < 0 || uv[i] > 1) throw Error('UV')
    if (i % 512 === 511) yield
  }
  const seen = new Uint8Array(uv.length * 2), sol = [0, 0, 0, 0], clp = [0, 0, 0, 0]
  let vertices = 0
  const vt = (ids, p, c) => {
    const s = orig(p)
    if (s >= 0) { const k = ids[s] * 4 + c; if (seen[k]) return; seen[k] = 1 }
    if (++vertices > 65536) throw Error('Uint16')
  }
  const m = yield* walk(uv, st, fi, ic, (ids, p, q, r, c, u) => { vt(ids, p, c); vt(ids, q, c); vt(ids, r, c); (u ? sol : clp)[c] += 3 })
  const indices = sol.reduce((s, v, c) => s + v + clp[c], 0), bytes = vertices * 40 + indices * 2
  const plan = Object.freeze({vertices, indices, bytes, workspaceBytes: bytes + uv.length * 8 + SB, ...m})
  plans.set(plan, {uv, st, fi, ic, sol, clp}); return plan
}

function* buildQuadrantLayoutSteps(plan) {
  const s = plans.get(plan); if (!s) throw Error('plan')
  const {uv, st, fi, ic} = s, nv = plan.vertices
  const sources = new Uint16Array(nv * 3), weights = new Float64Array(nv * 3)
  const coords = new Float32Array(nv * 2), cells = new Uint8Array(nv * 2), indices = new Uint16Array(plan.indices)
  const org = new Int32Array(uv.length * 2).fill(-1), sol = [], clp = [], ends = []
  let cur = 0, vc = 0
  for (let c = 0; c < 4; ++c) { sol.push(cur); cur += s.sol[c]; clp.push(cur); cur += s.clp[c]; ends.push(cur) }
  const vt = (ids, p, c) => {
    const src = orig(p), k = src >= 0 ? ids[src] * 4 + c : -1
    if (k >= 0 && org[k] >= 0) return org[k]
    if (vc >= nv) throw Error('changed')
    const i = vc++
    for (let j = 0; j < 3; ++j) { sources[i * 3 + j] = ids[j]; weights[i * 3 + j] = p[j + 2] }
    coords[i * 2] = p[0]; coords[i * 2 + 1] = p[1]; cells[i * 2] = c % 2; cells[i * 2 + 1] = c >> 1
    if (k >= 0) org[k] = i
    return i
  }
  yield* walk(uv, st, fi, ic, (ids, p, q, r, c, u) => {
    const pos = u ? sol : clp, end = u ? ends[c] - s.clp[c] : ends[c]
    if (pos[c] + 3 > end) throw Error('changed')
    indices[pos[c]++] = vt(ids, p, c); indices[pos[c]++] = vt(ids, q, c); indices[pos[c]++] = vt(ids, r, c)
  })
  if (vc !== nv || sol.some((v, c) => v !== ends[c] - s.clp[c]) || clp.some((v, c) => v !== ends[c])) throw Error('changed')
  return {sources, weights, uv: coords, cells, indices, triangles: plan.triangles, splitTriangles: plan.splitTriangles}
}

function* quadrantLayoutSteps(uv, st, fi = 0, ic = st.length) {
  return yield* buildQuadrantLayoutSteps(yield* planQuadrantLayoutSteps(uv, st, fi, ic))
}

function* nativeEvenLayoutSteps(uv, p, d = 64) {
  if (!Number.isInteger(p) || p < 0 || p > 3 || !Number.isInteger(d) || d < 2 || (d & (d - 1))) throw Error('pattern')
  const n = ((d + 1) * (d + 2)) >> 1
  if (!(uv instanceof Float32Array) || uv.length !== n * 2) throw Error('UV')
  const sources = new Uint16Array(n * 3), weights = new Float64Array(n * 3), cells = new Uint8Array(n * 2)
  const h = d >> 1, rs = new Int32Array(d + 1)
  for (let y = 0, v = 0; y <= d; ++y) {
    rs[y] = v
    for (let x = 0; x <= d - y; ++x, ++v) {
      sources[v * 3] = v; weights[v * 3] = 1
      const lx = x > h ? 1 : 0, ly = y >= h ? 1 : 0
      cells[v * 2] = p === 0 ? lx : p === 1 ? 1 - lx : p === 2 ? ly : 1 - ly
      cells[v * 2 + 1] = p === 0 ? ly : p === 1 ? 1 - ly : p === 2 ? 1 - lx : lx
    }
    if ((y & 3) === 3) yield
  }
  const indices = new Uint16Array(d * d * 3)
  for (let ly = 0, c = 0; ly < 2; ++ly) for (let lx = 0; lx < 2 - ly; ++lx)
    for (let cy = ly * h, y1 = cy + h; cy < y1; ++cy) {
      const rA = rs[cy], rB = rs[cy + 1], mx = Math.min(lx * h + h, d - cy)
      for (let cx = lx * h; cx < mx; ++cx) {
        indices[c++] = rA + cx + 1; indices[c++] = rB + cx; indices[c++] = rA + cx
        if (cx + cy <= d - 2) { indices[c++] = rA + cx + 1; indices[c++] = rB + cx + 1; indices[c++] = rB + cx }
      }
      if ((cy & 3) === 3) yield
    }
  return {sources, weights, uv: uv.slice(), cells, indices, triangles: d * d, splitTriangles: 0, native: true, pattern: p, dimension: d}
}

function* remapPositionSteps(lay, pos, maxV = 256) {
  if (!Number.isInteger(maxV) || maxV < 1 || maxV > 1024) throw Error('quantum')
  const len = lay.uv.length / 2 * 3
  if (lay.native) { if (pos.length < len) throw Error('position'); return pos.slice(0, len) }
  const out = new Float32Array(len)
  for (let v = 0; v < len / 3; ++v) {
    for (let a = 0; a < 3; ++a) {
      let val = 0
      for (let j = 0; j < 3; ++j) {
        const src = lay.sources[v * 3 + j] * 3 + a; if (src >= pos.length) throw Error('position')
        val += pos[src] * lay.weights[v * 3 + j]
      }
      out[v * 3 + a] = val
    }
    if ((v + 1) % maxV === 0) yield
  }
  return out
}

function finish(w) { let s; do s = w.next(); while (!s.done); return s.value }
function remapPositions(lay, pos) { return finish(remapPositionSteps(lay, pos)) }
function nativeEvenLayout(uv, p, d) { return finish(nativeEvenLayoutSteps(uv, p, d)) }
module.exports = {planningQuote, planQuadrantLayoutSteps, buildQuadrantLayoutSteps, quadrantLayoutSteps, nativeEvenLayout, nativeEvenLayoutSteps, remapPositionSteps, remapPositions}
