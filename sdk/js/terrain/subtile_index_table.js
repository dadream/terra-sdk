'use strict'
const {subtileErrorEstimate} = require('./imagery_error')

const DEFAULT_DIMENSION = 64, DESKTOP_MAX_SUBTILE_DEPTH = 5, MINI_MAX_SUBTILE_DEPTH = 3, EVEN_UV_PATTERNS = 4
const PATTERN_CORNERS = Object.freeze([[0,0,1,0,0,1],[1,1,0,1,1,0],[0,1,0,0,1,1],[1,0,1,1,0,0]].map(c => Object.freeze(c)))
const cache = new Map()
const isPow2 = n => Number.isInteger(n) && n >= 2 && !(n & (n - 1))
const isEvenPattern = p => Number.isInteger(p) && p >= 0 && p < 4
const vertexIndex = (x, y, d = DEFAULT_DIMENSION) => ((y * (2 * d + 3 - y)) >> 1) + x

function uvCellToLattice(p, k, c, r) {
  const m = (1 << k) - 1
  if (p === 0) return [c, r]; if (p === 1) return [m - c, m - r]
  if (p === 2) return [m - r, c]; if (p === 3) return [r, m - c]
  throw Error('Invalid pattern')
}
function latticeToUvCell(p, k, x, y) {
  const m = (1 << k) - 1
  if (p === 0) return [x, y]; if (p === 1) return [m - x, m - y]
  if (p === 2) return [y, m - x]; if (p === 3) return [m - y, x]
  throw Error('Invalid pattern')
}
function patternContainsCell(p, k, c, r) {
  const g = 1 << k
  if (c < 0 || r < 0 || c >= g || r >= g) return false
  if (p === 0) return c + r < g
  if (p === 1) return c + r >= g - 1
  if (p === 2) return c <= r
  if (p === 3) return r <= c
  throw Error('Invalid pattern')
}
function evenPatternUv(p, d = DEFAULT_DIMENSION) {
  if (!isEvenPattern(p) || !isPow2(d) || d > 256) throw Error('Invalid pattern')
  const c = PATTERN_CORNERS[p], out = new Float32Array((d + 1) * (d + 2))
  for (let y = 0, i = 0; y <= d; ++y) for (let x = 0; x <= d - y; ++x) {
    out[i++] = c[0] + (c[2] - c[0]) * x / d + (c[4] - c[0]) * y / d
    out[i++] = c[1] + (c[3] - c[1]) * x / d + (c[5] - c[1]) * y / d
  }
  return out
}
function buildLevel(d, k, rowStart) {
  const grid = 1 << k, step = d >> k, indices = new Uint16Array(d * d * 3)
  const offsets = new Int32Array(grid * grid).fill(-1), counts = new Int32Array(grid * grid)
  let cur = 0, cellCount = 0
  for (let ly = 0; ly < grid; ++ly) for (let lx = 0; lx < grid - ly; ++lx) {
    const start = cur, x0 = lx * step, y0 = ly * step, x1 = x0 + step, y1 = y0 + step
    for (let cy = y0; cy < y1; ++cy) {
      const rA = rowStart[cy], rB = rowStart[cy + 1], mx = Math.min(x1, d - cy)
      for (let cx = x0; cx < mx; ++cx) {
        indices[cur++] = rA + cx + 1; indices[cur++] = rB + cx; indices[cur++] = rA + cx
        if (cx + cy <= d - 2) { indices[cur++] = rA + cx + 1; indices[cur++] = rB + cx + 1; indices[cur++] = rB + cx }
      }
    }
    const i = ly * grid + lx; offsets[i] = start; counts[i] = cur - start; ++cellCount
  }
  return Object.freeze({k, grid, step, indices, bytes: indices.byteLength, offsets, counts, cellCount})
}
function createSubtileIndexTable({dimension: d = DEFAULT_DIMENSION, maxDepth = DESKTOP_MAX_SUBTILE_DEPTH} = {}) {
  const vertexCount = ((d + 1) * (d + 2)) >> 1
  if (!isPow2(d) || d > 256 || !Number.isInteger(maxDepth) || maxDepth < 1 || (1 << maxDepth) > d || vertexCount > 65536)
    throw Error('Invalid subtile table')
  const rowStart = new Int32Array(d + 1)
  for (let y = 0, r = 0; y <= d; ++y) { rowStart[y] = r; r += d + 1 - y }
  const levels = [null]; let totalBytes = 0
  for (let k = 1; k <= maxDepth; ++k) { const lv = buildLevel(d, k, rowStart); levels.push(lv); totalBytes += lv.bytes }
  const triangleCount = d * d, indexCount = triangleCount * 3, bytesPerLevel = indexCount * 2
  const mk = (k, subCol, subRow, lx, ly, offset, count) => ({k, subCol, subRow, lx, ly, offset, byteOffset: offset * 2, count})
  const getSlice = (p, k, c, r) => {
    const lv = isEvenPattern(p) && levels[k]; if (!lv || c < 0 || r < 0 || c >= lv.grid || r >= lv.grid) return null
    const [lx, ly] = uvCellToLattice(p, k, c, r); if (lx + ly >= lv.grid) return null
    const i = ly * lv.grid + lx; return mk(k, c, r, lx, ly, lv.offsets[i], lv.counts[i])
  }
  const wholePatchSlice = (k = 1) => ({k, subCol: -1, subRow: -1, offset: 0, byteOffset: 0, count: indexCount, wholePatch: true})
  const listSlices = (p, k) => {
    const lv = isEvenPattern(p) && levels[k], out = []; if (!lv) return out
    for (let ly = 0; ly < lv.grid; ++ly) for (let lx = 0; lx < lv.grid - ly; ++lx) {
      const [c, r] = latticeToUvCell(p, k, lx, ly), i = ly * lv.grid + lx
      out.push(mk(k, c, r, lx, ly, lv.offsets[i], lv.counts[i]))
    }
    return out
  }
  const descriptors = () => levels.slice(1).map(l => ({k: l.k, key: `subtile/index/${d}/${l.k}`, kind: 'buffer', target: 'index', bytes: l.bytes, data: l.indices}))
  return Object.freeze({dimension: d, maxDepth, vertexCount, triangleCount, indexCount, bytesPerLevel, totalBytes,
    levels: Object.freeze(levels), getSlice, wholePatchSlice, listSlices, descriptors})
}
function getSubtileIndexTable(maxDepth = DESKTOP_MAX_SUBTILE_DEPTH, dimension = DEFAULT_DIMENSION) {
  const key = dimension + ':' + maxDepth
  let t = cache.get(key); if (!t) cache.set(key, t = createSubtileIndexTable({dimension, maxDepth}))
  return t
}
function subtileCell(a, lo, k, c, r, o = {}) {
  const g = 1 << k; o.level = a[0] + lo + k; o.row = a[1] * g + r; o.column = a[2] * g + c; return o
}
function subtileUvTransform(a, lo, t, o = new Float32Array(4)) {
  const d = t.level - (a[0] + lo)
  if (d >= 0) { const s = 2 ** d; o[0] = o[1] = s; o[2] = a[2] * s - t.column; o[3] = a[1] * s - t.row }
  else { const inv = 2 ** (-d), s = 1 / inv; o[0] = o[1] = s; o[2] = (a[2] - t.column * inv) * s; o[3] = (a[1] - t.row * inv) * s }
  return o
}
const clampCell = (c, m) => { if (c.level <= m) return c; const s = 2 ** (c.level - m); return {level: m, row: Math.floor(c.row / s), column: Math.floor(c.column / s)} }
const sameBind = (a, b) => (a.textureKey ?? a.texture) === (b.textureKey ?? b.texture) && (a.mix ?? 1) === (b.mix ?? 1) &&
  ((a.mix ?? 1) >= 1 || (a.previousTextureKey ?? a.previousTexture) === (b.previousTextureKey ?? b.previousTexture))

function emitSubtileSlices({
  table = getSubtileIndexTable(), pattern: p, anchor: a, levelOffset: lo = 0, maxImageryLevel: mx = 18,
  maxSubGridDepth: md = table.maxDepth, targetPixelError: err = 1.25, tileSize: ts = 256,
  evaluateCell, metric, origin, projection, corners, resolveResident: rr, emitDesired, coalesceWholePatch = true
}) {
  if (!isEvenPattern(p)) throw Error('Invalid pattern')
  const aL = a[0] + lo, maxK = Math.max(1, Math.min(table.maxDepth, md, Math.max(1, mx - aL)))
  const desiredCells = emitDesired ? [] : null
  const evFn = evaluateCell || ((k, c, r) => subtileErrorEstimate(metric, p, k, c, r, origin, projection, ts, corners))
  let culledCells = 0, coalescedNodes = 0, maxDepthReached = 0
  const mkS = (b, cell, r, fadeFrom) => {
    const s = {k: b.k, subCol: b.subCol, subRow: b.subRow, offset: b.offset, byteOffset: b.byteOffset, count: b.count,
      cell: {level: cell.level, row: cell.row, column: cell.column}, mix: 1}
    if (b.wholePatch) s.wholePatch = true
    if (r) {
      s.texture = r.handle ?? r.texture; s.rect = subtileUvTransform(a, lo, r); s.tile = r
      if (r.textureKey !== undefined) s.textureKey = r.textureKey
      const f = fadeFrom || r, m = f.mix ?? 1; s.mix = m
      if (m < 1) {
        const pt = f.previousHandle ?? f.previousTexture
        if (pt !== undefined) {
          s.previousTexture = pt
          s.previousRect = f.previousTile ? subtileUvTransform(a, lo, f.previousTile) : (f.previousRect || s.rect)
          if (f.previousTextureKey !== undefined) s.previousTextureKey = f.previousTextureKey
        }
      }
    } else s.rect = subtileUvTransform(a, lo, clampCell(cell, mx))
    return s
  }
  // Append children in draw order. A complete, uniform subtree can replace
  // its suffix in place, without allocating intermediate arrays per cell.
  const slices = []
  const canMerge = (start, maxLv) => {
    const head = slices[start]
    if (slices.length - start < 2 || !head.tile || !(head.tile.level <= maxLv)) return false
    for (let i = start + 1; i < slices.length; ++i) if (!sameBind(head, slices[i])) return false
    return true
  }
  function descend(k, c, r) {
    const cell = subtileCell(a, lo, k, c, r), ev = evFn(k, c, r, cell)
    if (!ev?.visible) { ++culledCells; return }
    if (k >= maxK || cell.level >= mx || ev.unitError / (1 << k) <= err) {
      const t = clampCell(cell, mx); if (desiredCells) desiredCells.push(t)
      if (k > maxDepthReached) maxDepthReached = k
      slices.push(mkS(table.getSlice(p, k, c, r), t, rr ? rr(t, t.level) : null))
      return
    }
    const start = slices.length, culledBefore = culledCells
    for (let dy = 0; dy < 2; ++dy) for (let dx = 0; dx < 2; ++dx) {
      const nc = c * 2 + dx, nr = r * 2 + dy
      if (!patternContainsCell(p, k + 1, nc, nr)) continue
      descend(k + 1, nc, nr)
    }
    if (rr && culledBefore === culledCells && canMerge(start, cell.level)) {
      ++coalescedNodes
      const head = slices[start]
      slices.length = start
      slices.push(mkS(table.getSlice(p, k, c, r), clampCell(cell, mx), head.tile, head))
    }
  }
  for (let sr = 0; sr < 2; ++sr) for (let sc = 0; sc < 2; ++sc) {
    if (!patternContainsCell(p, 1, sc, sr)) continue
    descend(1, sc, sr)
  }
  if (coalesceWholePatch && rr && !culledCells && canMerge(0, aL)) {
    ++coalescedNodes
    return {slices: [mkS(table.wholePatchSlice(1), clampCell({level: aL, row: a[1], column: a[2]}, mx), slices[0].tile, slices[0])],
      desiredCells, culledCells, coalescedNodes, maxDepthReached}
  }
  return {slices, desiredCells, culledCells, coalescedNodes, maxDepthReached}
}

module.exports = {DEFAULT_DIMENSION, DESKTOP_MAX_SUBTILE_DEPTH, MINI_MAX_SUBTILE_DEPTH, EVEN_UV_PATTERNS,
  PATTERN_CORNERS, isEvenPattern, vertexIndex, uvCellToLattice, latticeToUvCell, patternContainsCell,
  evenPatternUv, createSubtileIndexTable, getSubtileIndexTable, subtileCell, subtileUvTransform, emitSubtileSlices}
