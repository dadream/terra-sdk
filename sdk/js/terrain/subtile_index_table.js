'use strict'
const {subtileErrorEstimate, feedbackValue} = require('./imagery_error')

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
// A geometry metric groups the 4x4 bins by quadrant. Reuse the mapping
// for each orientation and evaluate triangular boundary bins at three
// vertices, in the same order as subtileBox.
const cornerTables = PATTERN_CORNERS.map((_, p) => {
  const bins = new Uint8Array(16)
  for (let i = 0; i < bins.length; ++i) {
    const [x, y] = latticeToUvCell(p, 2, i & 3, i >> 2)
    bins[i] = (((x >> 1) + (y >> 1) * 2) * 4 + (x & 1) + 2 * (y & 1)) * 7
  }
  return {bins, cache:new WeakMap()}
})

function metricCorners(m, p) {
  if (!m || !isEvenPattern(p)) return null
  const {bins, cache} = cornerTables[p], prior = cache.get(m)
  if (prior !== undefined) return prior
  const i = bins[0], j = bins[2], k = bins[8]
  if (!Number.isFinite(m[i]) || !Number.isFinite(m[j]) || !Number.isFinite(m[k])) {
    cache.set(m, null)
    return null
  }
  const c = new Float64Array(10)
  for (let a = 0; a < 3; ++a) {
    const center = m[i + a] + m[i + 3 + a]
    const dx = m[j + a] + m[j + 3 + a] - center, dy = m[k + a] + m[k + 3 + a] - center
    const v = center * .5 - .125 * dx - .125 * dy
    c[a] = v; c[3 + a] = v + dx; c[6 + a] = v + dy
  }
  let pad = 0
  for (let y = 0; y < 4; ++y) for (let x = 0; x + y < 4; ++x) {
    const bin = bins[x + 4 * y], count = x + y === 3 ? 3 : 4
    if (!Number.isFinite(m[bin])) continue
    for (let a = 0; a < 3; ++a) {
      const v = c[a], dx = (c[3 + a] - v) * .25, dy = (c[6 + a] - v) * .25
      let lo = Infinity, hi = -Infinity
      for (let pt = 0; pt < count; ++pt) {
        const b = v + dx * (x + (pt & 1)) + dy * (y + (pt >> 1))
        if (b < lo) lo = b
        if (b > hi) hi = b
      }
      pad = Math.max(pad, lo - m[bin + a], m[bin + 3 + a] - hi)
    }
  }
  c[9] = pad
  cache.set(m, c)
  return c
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
  const mk = (k, subCol, subRow, lx, ly, offset, count, out = {}) => {
    out.k = k; out.subCol = subCol; out.subRow = subRow; out.lx = lx; out.ly = ly
    out.offset = offset; out.byteOffset = offset * 2; out.count = count; return out
  }
  const getSlice = (p, k, c, r, out) => {
    const lv = isEvenPattern(p) && levels[k]; if (!lv || c < 0 || r < 0 || c >= lv.grid || r >= lv.grid) return null
    const m = lv.grid - 1, lx = p === 0 ? c : p === 1 ? m - c : p === 2 ? m - r : r
    const ly = p === 0 ? r : p === 1 ? m - r : p === 2 ? c : m - c
    if (lx + ly >= lv.grid) return null
    const i = ly * lv.grid + lx; return mk(k, c, r, lx, ly, lv.offsets[i], lv.counts[i], out)
  }
  const whole = Object.freeze({k: 1, subCol: -1, subRow: -1, offset: 0, byteOffset: 0, count: indexCount, wholePatch: true})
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
    levels: Object.freeze(levels), getSlice, whole, listSlices, descriptors})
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
  // Dyadic scales are exact for both parent and child transforms.
  const scale = 2 ** (t.level - a[0] - lo)
  o[0] = o[1] = scale; o[2] = a[2] * scale - t.column; o[3] = a[1] * scale - t.row
  return o
}
const clampCell = (c, m) => { if (c.level <= m) return c; const s = 2 ** (c.level - m); return {level: m, row: Math.floor(c.row / s), column: Math.floor(c.column / s)} }
const sameBind = (a, b) => b && (a.textureKey ?? a.handle ?? a.texture) === (b.textureKey ?? b.handle ?? b.texture) &&
  (a.mix ?? 1) === (b.mix ?? 1) && ((a.mix ?? 1) >= 1 ||
  (a.previousTextureKey ?? a.previousHandle ?? a.previousTexture) === (b.previousTextureKey ?? b.previousHandle ?? b.previousTexture))

function bindSubtile(b, cell, tile, anchor, lo, indices, old) {
  // Callers supply prior slices only for the same geographic anchor. A
  // diagonal split can still change its index buffer or range. Only reuse
  // immutable, fully resolved tiles, never a per-frame fade.
  if (old && tile?.mix === 1 && old.tile === tile && old.indices === indices &&
      old.k === b.k && old.subCol === b.subCol && old.subRow === b.subRow &&
      old.offset === b.offset && old.byteOffset === b.byteOffset && old.count === b.count &&
      old.cell.level === cell.level && old.cell.row === cell.row && old.cell.column === cell.column) return old
  const s = {k: b.k, subCol: b.subCol, subRow: b.subRow, offset: b.offset, byteOffset: b.byteOffset, count: b.count,
    cell, mix: tile?.mix ?? 1, rect: subtileUvTransform(anchor, lo, tile || cell)}
  if (b.wholePatch) s.wholePatch = true
  if (indices) s.indices = indices
  if (tile) {
    s.tile = tile; s.texture = tile.handle ?? tile.texture
    if (tile.textureKey !== undefined) s.textureKey = tile.textureKey
    if (s.mix < 1) {
      const previous = tile.previousHandle ?? tile.previousTexture
      if (previous !== undefined) {
        s.previousTexture = previous
        s.previousRect = tile.previousTile ? subtileUvTransform(anchor, lo, tile.previousTile) : (tile.previousRect || s.rect)
        if (tile.previousTextureKey !== undefined) s.previousTextureKey = tile.previousTextureKey
      }
    }
  }
  return s
}

// Selection and rendering must stop at the same dyadic level. Selection
// can additionally prune occluded cells and request a uniform second pass.
const depthLimit = (table, depth, maxLevel, anchor) =>
  Math.max(1, Math.min(table.maxDepth, depth, maxLevel - anchor))
const isLeaf = (k, maxK, unitError, target) => k >= maxK || unitError / (1 << k) <= target

function* scanSubtileDemand(cut, patch, uniform = 0) {
  const {table, levelOffset, source, projection, feedback, target, depth, stack, sample} = cut
  const {draw, metric, corners, centerWeight, anchorLevel, maxLevel} = patch
  const {slot, uvPattern: pattern, anchor} = draw
  const limit = uniform ? Math.min(uniform, source.maximum_level) : source.maximum_level
  const maxK = depthLimit(table, depth, limit, anchorLevel), scale = 2 ** anchorLevel
  const items = []
  for (let y = 1; y >= 0; --y) for (let x = 1; x >= 0; --x)
    if (patternContainsCell(pattern, 1, x, y)) stack.push(1, x, y)
  while (stack.length) {
    const r = stack.pop(), c = stack.pop(), k = stack.pop()
    if (++cut.steps % 12 === 0) yield
    const visible = feedback ? feedbackValue(feedback, slot, k, c, r) : Infinity
    if (!(visible > 0)) continue
    subtileErrorEstimate(metric, pattern, k, c, r, draw.worldOrigin, projection, source.tile_size, corners, sample)
    if (!sample.visible) continue
    const error = Math.min(sample.unitError, 2 * visible)
    if (!uniform) draw.imageryMask |= 1 << (((r >> (k - 1)) << 1) | (c >> (k - 1)))
    if (anchorLevel + k >= uniform && isLeaf(k, maxK, error, target)) {
      if (!(error > 0)) continue
      const cell = clampCell(subtileCell(anchor, levelOffset, k, c, r), limit)
      const rootError = error * scale
      if (rootError > cut.worst) cut.worst = rootError
      items.push({cell, rootError, centerWeight, maxLevel, pixels: feedbackValue(feedback, slot, k, c, r, true)})
    } else for (let dy = 1; dy >= 0; --dy) for (let dx = 1; dx >= 0; --dx) {
      const x = c * 2 + dx, y = r * 2 + dy
      if (patternContainsCell(pattern, k + 1, x, y)) stack.push(k + 1, x, y)
    }
  }
  return items
}

function emitSubtileSlices({
  table = getSubtileIndexTable(), pattern: p, anchor: a, levelOffset: lo = 0, maxImageryLevel: mx = 18,
  maxSubGridDepth: md = table.maxDepth, targetPixelError: err = 1.25, tileSize: ts = 256,
  evaluateCell, metric, origin, projection, corners, resolveResident: rr, emitDesired, coalesceWholePatch = true
}, previous = null) {
  if (!isEvenPattern(p)) throw Error('Invalid pattern')
  const aL = a[0] + lo, maxK = depthLimit(table, md, mx, aL)
  const desiredCells = emitDesired ? [] : null
  const sample = evaluateCell ? null : {}
  const evFn = evaluateCell || ((k, c, r) => subtileErrorEstimate(metric, p, k, c, r, origin, projection, ts, corners, sample))
  let culledCells = 0, coalescedNodes = 0, maxDepthReached = 0
  // Coalesce complete sibling ranges before building UV transforms. A root
  // fallback can cover hundreds of visible leaves with just one draw.
  const leaves = [], stride = 5 // depth, column, row, requested cell, resident tile
  const canMerge = (start, maxLv) => {
    const head = leaves[start + 4]
    if (leaves.length - start < 2 * stride || !head || !(head.level <= maxLv)) return false
    for (let i = start + stride + 4; i < leaves.length; i += stride) if (!sameBind(head, leaves[i])) return false
    return true
  }
  function descend(k, c, r) {
    // The resolver supplies prior slices only for the same anchor. A camera
    // change can still expose, hide or split any cell, so always evaluate it.
    const prev = previous?.[leaves.length / stride]
    const cell = prev?.k === k && prev.subCol === c && prev.subRow === r && prev.cell?.level === aL + k
      ? prev.cell : subtileCell(a, lo, k, c, r)
    const ev = evFn(k, c, r, cell)
    if (!ev?.visible) { ++culledCells; return }
    if (isLeaf(k, maxK, ev.unitError, err)) {
      const t = clampCell(cell, mx); if (desiredCells) desiredCells.push(t)
      if (k > maxDepthReached) maxDepthReached = k
      leaves.push(k, c, r, t, rr ? rr(t, t.level) : null)
      return
    }
    const start = leaves.length, culledBefore = culledCells
    for (let dy = 0; dy < 2; ++dy) for (let dx = 0; dx < 2; ++dx) {
      const nc = c * 2 + dx, nr = r * 2 + dy
      if (!patternContainsCell(p, k + 1, nc, nr)) continue
      descend(k + 1, nc, nr)
    }
    if (rr && culledBefore === culledCells && canMerge(start, cell.level)) {
      ++coalescedNodes
      leaves.length = start + stride
      leaves[start] = k; leaves[start + 1] = c; leaves[start + 2] = r; leaves[start + 3] = clampCell(cell, mx)
    }
  }
  for (let sr = 0; sr < 2; ++sr) for (let sc = 0; sc < 2; ++sc) {
    if (!patternContainsCell(p, 1, sc, sr)) continue
    descend(1, sc, sr)
  }
  const slices = [], descriptor = {}
  if (coalesceWholePatch && rr && !culledCells && canMerge(0, aL)) {
    ++coalescedNodes
    slices.push(bindSubtile(table.whole, clampCell({level: aL, row: a[1], column: a[2]}, mx), leaves[4], a, lo,
      undefined, previous?.[0]))
  } else for (let i = 0; i < leaves.length; i += stride) {
    const cell = leaves[i + 3], tile = leaves[i + 4], old = previous?.[slices.length]
    const b = table.getSlice(p, leaves[i], leaves[i + 1], leaves[i + 2], descriptor)
    slices.push(bindSubtile(b, desiredCells ? {...cell} : cell, tile, a, lo, undefined, old))
  }
  return {slices, desiredCells, culledCells, coalescedNodes, maxDepthReached}
}

module.exports = {DEFAULT_DIMENSION, DESKTOP_MAX_SUBTILE_DEPTH, MINI_MAX_SUBTILE_DEPTH, EVEN_UV_PATTERNS,
  PATTERN_CORNERS, isEvenPattern, vertexIndex, uvCellToLattice, latticeToUvCell, metricCorners, patternContainsCell,
  evenPatternUv, createSubtileIndexTable, getSubtileIndexTable, subtileCell, subtileUvTransform, bindSubtile, scanSubtileDemand, emitSubtileSlices}
