'use strict'
const{max:_mx,min:_mn,floor:_fl,abs}=Math,{isInteger:_ii,isFinite:_if}=Number
const {rgbaBytes} = require('./texture_bytes')
const {RequestQueue} = require('../runtime/request_queue')
const {tileKey, parentCell} = require('./terra_imagery_adapter')

class FQ extends RequestQueue {
  before(a, b) { return a.error !== b.error ? a.error > b.error : a.level !== b.level ? a.level < b.level : a.row !== b.row ? a.row < b.row : a.column < b.column }
}
const cmp = (a, b) => b.priority - a.priority || b.level - a.level || a.row - b.row || a.column - b.column
const _dl = (e, t, m) => e > 0 && t > 0 ? _mx(0, _mn(m, Math.ceil(Math.log2(e / t)))) : 0
const mk = (c, k, x) => ({key: k, level: c.level, row: c.row, column: c.column, atlas: !!c.atlas, effectiveLevel: c.level + (c.atlas ? 1 : 0), ...x})
function targetTile(c, key, limit) {
  return {key, level: c.level, row: c.row, column: c.column, atlas: !!c.atlas,
    effectiveLevel: c.level + (c.atlas ? 1 : 0), error: 0, centerWeight: 0, limit}
}

function bindG(t, g, as) {
  t.error = _mx(t.error, g.rootError / 2 ** t.effectiveLevel)
  t.centerWeight = _mx(t.centerWeight, g.centerWeight)
  // Each visible sample belongs to one leaf. Split coarse cell coverage
  // across descendants when a uniform settled level expands that cell.
  t.pixels = (t.pixels || 0) + g.pixels / 4 ** _mx(0, t.effectiveLevel - g.level)
  as.set(g.key, t)
}

function avail(t, u) {
  if (!u?.size) return true
  if (u.has(tileKey(t))) return false
  if (t.atlas) for (let y = 0; y < 2; ++y) for (let x = 0; x < 2; ++x) if (u.has(`${t.level + 1}/${2 * t.row + y}/${2 * t.column + x}`)) return false
  return true
}

function auditCoherence(inp, {provisionalRoots: pr = false, measured: m = false} = {}) {
  const dom = new Set(); let lo = Infinity, hi = -1
  const add = r => {
    const d = !r ? null : typeof r === 'string' ? (r.startsWith('imagery/') ? r.split('/').slice(2).join('/') : r) : _ii(r.level) ? tileKey(r) : null
    if (!d) return
    const a = d.endsWith('/children'), z = parseInt(d, 10)
    if (!_if(z) || (pr && !z && !a)) return
    dom.add(d); const ef = z + (a ? 1 : 0); if (ef < lo) lo = ef; if (ef > hi) hi = ef
  }
  if (inp) for (const it of inp) {
    if (Array.isArray(it?.bindings)) {
      if (it.visible === false) continue
      for (let q = 0; q < 4; ++q) if (it.imageryMask === undefined || (it.imageryMask & (1 << q))) {
        const b = it.bindings[q]; if (b) add(typeof b.textureKey === 'string' ? b.textureKey : b.texture)
      }
    } else add(it)
  }
  let ov = 0, ha = false; const sp = new Set()
  for (const d of dom) { const a = d.endsWith('/children'); if (a) ha = true; const b = a ? d.slice(0, -9) : d; sp.has(b) ? ++ov : sp.add(b) }
  if (hi > lo || ha) for (const k of sp) {
    const [z, y, x] = k.split('/').map(Number)
    for (let l = z - 1; l >= 0; --l) { const s = 2 ** (z - l); if (sp.has(`${l}/${_fl(y / s)}/${_fl(x / s)}`)) { ++ov; break } }
  }
  return coherence(lo, hi, ov, m)
}

function coherence(lo, hi, overlaps, measured) {
  return {coherent: !overlaps && hi >= 0, uniformLevel: hi >= 0 && lo === hi ? hi : null,
    minimumLevel: hi >= 0 ? lo : null, maximumLevel: hi >= 0 ? hi : null, overlaps, measured: !!measured}
}

// The planner's map already deduplicates target keys. Check every
// possible ancestor against a numeric row index instead of serializing and
// reparsing paths at every level. Atlases share a cell with their base
// tile and must retain the general overlap check.
function auditTargets(tiles, measured) {
  let lo = Infinity, hi = -1, overlaps = 0
  for (const t of tiles) {
    if (t.atlas) return auditCoherence(tiles, {measured})
    lo = _mn(lo, t.level)
    hi = _mx(hi, t.level)
  }
  if (lo < hi) {
    const levels = []
    for (const t of tiles) {
      const rows = levels[t.level] || (levels[t.level] = new Map())
      let columns = rows.get(t.row)
      if (!columns) rows.set(t.row, columns = new Set())
      columns.add(t.column)
    }
    for (const t of tiles) {
      let row = t.row, column = t.column
      for (let z = t.level - 1; z >= lo; --z) {
        row = _fl(row / 2); column = _fl(column / 2)
        if (levels[z]?.get(row)?.has(column)) { ++overlaps; break }
      }
    }
  }
  return coherence(lo, hi, overlaps, measured)
}

function _uc(gs, z, cc, u, pr) {
  const at = new Map()
  for (const g of gs) if (g.maxLevel < z) {
    if (!cc || g.maxLevel !== z - 1) return null
    if (!at.has(g.key)) { const t = {level: g.level, row: g.row, column: g.column, atlas: true}; if (!avail(t, u)) return null; at.set(g.key, t) }
  }
  let b = pr.base; const ts = new Map(), as = new Map(), scratch = {}
  const addC = (c, g) => {
    const k = tileKey(c); let t = ts.get(k)
    if (!t) { if (!avail(c, u) || (b += pr.cost(c)) > pr.max) return false; ts.set(k, t = targetTile(c, k, null)) }
    bindG(t, g, as); return true
  }
  for (const g of gs) {
    if (g.level < z && g.maxLevel >= z) {
      const s = 2 ** (z - g.level)
      for (let dy = 0; dy < s; ++dy) for (let dx = 0; dx < s; ++dx)
        if (!addC({level: z, row: g.row * s + dy, column: g.column * s + dx}, g)) return null
      continue
    }
    const c = (at.size && z > 0 && g.level >= z - 1 && at.get(tileKey(parentCell(g, z - 1, scratch)))) || parentCell(g, z, scratch)
    if (!addC(c, g)) return null
  }
  return {assignments: as, tiles: ts, estimatedBytes: b}
}

function _ac(gs, mz, tg, cc, u, pr, retain, rowExperiment) {
  const rt = new Map(), q = new FQ(), as = new Map(), ts = new Map()
  let imageryFailure
  const node = (level, row, column) => ({level, row, column, atlas: false, error: 0, members: [], whole: false, limit: null, queueIndex: -1})
  const add = (n, g) => {
    n.members.push(g)
    n.error = _mx(n.error, g.rootError)
    if (g.maxLevel === n.level) n.whole = true
  }
  const enqueue = n => {
    // All members share this divisor, so scale the maximum only once.
    n.error /= 2 ** n.level
    q.add(n)
  }
  let b = pr.base
  const fin = (n, c = n) => {
    const k = tileKey(c); let t = ts.get(k)
    if (!t) ts.set(k, t = targetTile(c, k, c.limit || n.limit || null))
    for (const g of n.members) bindG(t, g, as); n.members.length = 0
  }
  const parent = {}
  let root
  for (const g of gs) {
    const c = parentCell(g, 0, parent)
    if (!root || root.row !== c.row || root.column !== c.column) {
      const k = tileKey(c)
      root = rt.get(k)
      if (!root) rt.set(k, root = node(0, c.row, c.column))
    }
    add(root, g)
  }
  for (const n of rt.values()) { b += pr.cost(n); enqueue(n) }
  // Each split has only four possible children. Use their local quadrant
  // instead of allocating a string key and parent object per member per
  // level. Retain first-seen order for the priority queue.
  const buckets = [null, null, null, null], children = []
  const child = (n, row, column, g) => {
    const i = column - 2 * n.column + 2 * (row - 2 * n.row)
    let c = buckets[i]
    if (!c) {
      c = buckets[i] = node(n.level + 1, row, column)
      children.push(c)
    }
    add(c, g)
  }
  while (q.length) {
    const n = q.peek(); q.remove(n)
    if (n.level === mz || n.error <= tg && (!retain.size || !retain.has(tileKey(n))) &&
        (!rowExperiment || n.members.every(g => n.level >= g.minimumLevel))) { fin(n); continue }
    if (n.whole) {
      const a = {level: n.level, row: n.row, column: n.column, atlas: true, limit: 'anchor'}
      if (!cc) n.limit = 'anchor'
      else if (!avail(a, u)) n.limit = 'missing'
      else if (b - pr.cost(n) + pr.cost(a) > pr.max) n.limit = 'budget'
      else { b += pr.cost(a) - pr.cost(n); fin(n, a); continue }
      fin(n); continue
    }
    buckets.fill(null); children.length = 0
    const level = n.level + 1
    for (const g of n.members) {
      if (g.level > n.level) {
        // Shift the scale only. Large multi-root column numbers must stay doubles.
        const shift = g.level - level
        const scale = shift < 31 ? 1 << shift : 2 ** shift
        child(n, _fl(g.row / scale), _fl(g.column / scale), g)
      } else for (let dy = 0; dy < 2; ++dy) for (let dx = 0; dx < 2; ++dx)
        child(n, n.row * 2 + dy, n.column * 2 + dx, g)
    }
    let dl = -pr.cost(n), ok = true
    for (const c of children) { dl += pr.cost(c); if (!avail(c, u)) ok = false }
    if (!ok || b + dl > pr.max) {
      n.limit = ok ? 'budget' : 'missing'
      // Only a failed child actually blocking a required refinement is
      // a transport limitation. A failed preview may be irrelevant to
      // the final cut. Siblings can also include genuine no-data tiles.
      if (!ok && n.error > tg && pr.failures?.size) {
        n.limit = 'transport'
        for (const c of children) if (!avail(c,u)) {
          const error = pr.failures.get(tileKey(c))
          if (error) imageryFailure = error
          else n.limit = 'missing'
        }
      }
      fin(n)
    }
    else { b += dl; n.members.length = 0; for (const c of children) enqueue(c) }
  }
  return {assignments: as, tiles: ts, estimatedBytes: b, imageryFailure}
}

// Only the measured planner shares scale history. Gesture prediction and
// geographic warming depend on the geodetic footprint in uniformViews.
function lastMeasuredView(pool) {
  return pool?.mercatorView || pool?.uniformViews?.[0]
}

function computeSettledTarget(demands, o = {}) {
  const {maximumLevel: mz = 17, targetPixelError: tp = 1.25, maximumTiles: mt = 96, maximumTextureBytes: mb = Infinity,
    tileBytes: tb = rgbaBytes(256, 256, false), composedTileBytes: cb = rgbaBytes(512, 512, false),
    canCompose: cc = false, rootTiles: rt = null, rootTileCount: rc0 = 0, unavailable: u = null, measured: m = false} = o
  const gs = new Map(); let worst = 0
  if (demands) for (const it of demands) {
    if (!(it?.rootError > 0)) continue
    const c = it.cell || it; if (!_ii(c.level) || !_ii(c.row) || !_ii(c.column)) continue
    const ml = _ii(it.maxLevel) ? _mx(c.level, _mn(mz, it.maxLevel)) : c.level
    const k = tileKey(c); let g = gs.get(k)
    if (!g) gs.set(k, g = {key: k, level: c.level, maxLevel: ml, row: c.row, column: c.column, rootError: 0, centerWeight: 0, pixels: 0})
    else if (ml < g.maxLevel) g.maxLevel = ml
    if (o.rowExperiment) g.minimumLevel = _mx(g.minimumLevel || 0, it.minimumLevel ?? c.level)
    if (it.rootError > g.rootError) g.rootError = it.rootError
    g.centerWeight = _mx(g.centerWeight, _if(it.centerWeight) && it.centerWeight > 0 ? it.centerWeight : 1)
    if (_if(it.pixels) && it.pixels > 0) g.pixels += it.pixels
    worst = _mx(worst, g.rootError)
  }
  if (!gs.size) return {groups: [], assignments: new Map(), tiles: new Map(), targetTiles: [], targetKeys: new Set(),
    coherence: {coherent: false, uniformLevel: null, minimumLevel: null, maximumLevel: null, overlaps: 0, measured: !!m},
    imageryError: null, tileLimited: false, anchorLimited: false, sourceLimited: false, imageryMissing: false, estimatedBytes: 0}
  const rs = rt ? new Set(rt.map(tileKey)) : null, rc = rs ? rs.size : rc0
  const pr = {base: rc * tb, max: _mn(mb, mt * tb), failures:o.failures,
    cost: t => !t.level && !t.atlas && (rs ? rs.has(tileKey(t)) : rc > 0) ? 0 : (t.atlas ? cb : tb)}
  const hi = _dl(worst,tp,mz), list = [...gs.values()], uniform = _uc(list, hi, cc, u, pr)
  let plan = uniform
  if (!uniform || ((m || o.rowExperiment) && o.residency)) {
    // A later terrain cut can demote a band already visible at the
    // measured foreground level. A cold parent would take it down two
    // levels and then back up one. Preserve visible children at the
    // measured foreground level across a handoff, even on a warm stop.
    // Beyond the two-level bridge, the new footprint needs its own
    // measured scale. A cached child must not expand the distant band.
    const retain = new Set(), pool = o.residency, last = lastMeasuredView(pool)
    if (uniform && hi && !o.adjacentOnly && last?.level >= hi && hi >= last.level - 2) {
      for (const t of uniform.tiles.values()) if (!t.atlas && pool.hasResident(hi,t.row,t.column,false)) {
        const p = parentCell(t,hi-1)
        if (!pool.hasResident(p.level,p.row,p.column,false) || o.preview?.(t)?.level === hi)
          retain.add(tileKey(p))
      }
    }
    const regional = _ac(list, mz, tp, cc, u, pr, retain, uniform && o.rowExperiment)
    // Avoid changing a warm uniform view for marginal savings. A mixed
    // cut must save more than a quarter of the outstanding transfers
    // and satisfy the original error bound in every visible domain.
    const missing = p => {
      let count = 0
      for (const t of p.tiles.values())
        if (!o.residency.hasResident(t.level,t.row,t.column,t.atlas)) ++count
      return count
    }
    if (!uniform || (regional.tiles.size < uniform.tiles.size &&
        [...regional.tiles.values()].every(t => t.error <= tp && (!o.adjacentOnly || t.effectiveLevel >= hi - 1)) &&
        (o.rowExperiment ? missing(regional) <= missing(uniform) : missing(regional) < .75 * missing(uniform)))) plan = regional
  }
  let ie = 0, tl = false, al = false, sl = false, im = false
  for (const g of list) {
    const t = plan.assignments.get(g.key), e = g.rootError / 2 ** t.effectiveLevel; if (e > ie) ie = e
    if (e > tp) { if (t.effectiveLevel >= mz) sl = true; else if (t.limit === 'budget') tl = true; else if (t.limit === 'missing') im = true; else if (t.limit !== 'transport') al = true }
  }
  // Ranking needs current residency. Keep the same target objects as the
  // coverage assignments and sort only the missing requests below.
  const targetTiles = [...plan.tiles.values()]
  return {groups: list, assignments: plan.assignments, tiles: plan.tiles, targetTiles, targetKeys: new Set(plan.tiles.keys()),
    regionalSavings: !!uniform && plan !== uniform,
    peakError: worst / 2 ** hi,
    coherence: auditTargets(targetTiles, m), imageryError: _if(ie) ? ie : null,
    tileLimited: tl, anchorLimited: al, sourceLimited: sl, imageryMissing: im, imageryFailure:plan.imageryFailure, estimatedBytes: plan.estimatedBytes}
}

// Share this index between a measured preview and its final cut. Siblings
// share the rest of the path to the root.
function indexSettledTarget({tiles, assignments}, pool, level) {
  const anc = new Set(), parent = {}
  for (const tile of tiles.values()) {
    for (let z = tile.level - 1; z >= 0; --z) {
      const key = tileKey(parentCell(tile, z, parent))
      if (anc.has(key)) break
      anc.add(key)
    }
  }
  const lookup = cell => {
    const exact = assignments.get(tileKey(cell))
    if (exact) return exact
    for (let z = _mn(cell.level, level); z >= 0; --z) {
      const tile = tiles.get(tileKey(parentCell(cell, z, parent)))
      if (tile) return tile
    }
    return pool.finestResident(cell, level) || parentCell(cell, 0)
  }
  return {doms: tiles, anc, lookup}
}

function warmRequests(tiles, pool, unavailable, seen, limit = Infinity) {
  const out = []
  for (const t of tiles) {
    // Count the protected footprint, including existing and in-flight
    // coverage. A stationary pivot must not expand it by another full
    // window every time a new terrain cut reaches the screen.
    if (seen.size >= limit) break
    const k = tileKey(t)
    if (seen.has(k) || unavailable?.has(k)) continue
    seen.add(k)
    if (pool?.hasInFlight?.(k) || pool?.hasResident(t.level, t.row, t.column, !!t.atlas)) continue
    out.push(mk(t, k, {priority: -10, wave: 2, error: 0, centerWeight: 0}))
  }
  return out
}

// On a source change only carry across coordinates. Combine the coverage
// of old leaves sharing an ancestor in the new source's grid. Never carry
// over the old source's handles, URLs, missing flags, or readiness.
function planSourceCoverage(tiles, before, next) {
  if (!before.global || !next.global || !!before.mercator !== !!next.mercator || before.levelOffset !== next.levelOffset ||
      before.source.tile_size !== next.source.tile_size) return []
  return parentRequests(tiles,next.source.maximum_level).slice(0,4)
}

function parentRequests(tiles, level) {
  const cells = new Map()
  for (const t of tiles) {
    const z = _mn(t.level, level)
    if (!z) continue
    const c = parentCell(t, z), k = tileKey(c)
    let item = cells.get(k)
    if (!item) cells.set(k, item = {...c, key:k, weight:0, priority:-1})
    item.weight += t.pixels || 1
  }
  return [...cells.values()].sort((a,b) => b.weight - a.weight)
}

// Project the last measured worst texel, including the unused fraction
// of its pixel budget. A change in pitch or viewport needs a new sample.
function outwardLevel(view, last, keepMixed = false) {
  const c = last?.camera
  if (c && view && !view.model && c.model === view.model &&
      (view.range > c.range || keepMixed && (last.lookup || last.mixed) && view.range === c.range) &&
      c.tilt === view.tilt && c.yaw === view.yaw && c.width === view.width &&
      c.height === view.height && c.verticalFov === view.verticalFov) {
    const fraction = _mn(1,last.error / (last.target || 1.25) || 1)
    return _mx(0,last.level + Math.ceil(Math.log2(c.range * fraction / view.range)))
  }
}

function coveredAt(tiles, level, pool) {
  const scratch = {}
  return tiles.every(t => {
    const c = parentCell(t, level, scratch)
    return pool.hasResident(level, c.row, c.column, false)
  })
}

// Before depth feedback arrives, avoid showing a few cached intermediate
// tiles over a complete parent cover. Measured selections always win.
function pullbackLevel(view, last, pool) {
  const z = outwardLevel(view, last)
  if (z > 1 && z === last.level - 1 && !last.lookup && last.tiles?.length &&
      !coveredAt(last.tiles, z, pool) && coveredAt(last.tiles, z - 1, pool)) return z - 1
  return z
}

// Keep a measured, near-nadir wheel zoom eligible for the cheaper adjacent
// levels. A pitch change, a new projection or an unmeasured cut still needs
// the normal selection path. Pullbacks have their own replacement order.
function inwardZoom(view, last) {
  const c = last?.camera
  return !!(view && c && !view.model && c.model === view.model && view.range < c.range &&
    abs(view.tilt) < .5 && c.tilt === view.tilt && c.yaw === view.yaw &&
    c.width === view.width && c.height === view.height && c.verticalFov === view.verticalFov)
}

// Keep the measured scale across gesture and terrain handoffs. A missing
// parent still leaves finer residents usable, independently for each cell.
// Reuse each lookup so the resolver can skip unchanged patches on a pan.
const levelLookups = new Map()
function previewLevel(pool, view, level) {
  // All cuts for one projection share its camera snapshot. Keep GPU
  // feedback separate from settled history until the tiles are ready.
  if (level) pool.measuredPreview = {view, level}
  else if (view && pool.measuredPreview?.view === view) level = pool.measuredPreview.level
  if (!level) {
    const last = pool.uniformViews?.[0]
    if (!last || view.model) return
    const compatible = c => c.width === view.width && c.height === view.height &&
      c.verticalFov === view.verticalFov && c.model === view.model
    const prior = pool.uniformViews.find(({camera:v}) => compatible(v) &&
      v.yaw === view.yaw && v.tilt === view.tilt && abs(v.range-view.range)<.001 &&
      abs(v.longitude-view.longitude)+abs(v.latitude-view.latitude)<.00001)
    if (prior) level = prior.lookup || prior.level
    else {
      const c = last.camera
      // A large pitch change exposes a different foreground footprint.
      if (!compatible(c) || abs(c.tilt-view.tilt) > view.verticalFov / 2) return
      const steps = Math.log2(c.range / view.range)
      level = pullbackLevel(view,last,pool) ?? last.level + (steps > 0 ? Math.round(steps) : Math.ceil(steps))
      if (level === last.level && last.lookup) return last.lookup
    }
  }
  if (typeof level === 'function') return level
  if (level > 0) {
    // Once the old interior is completely covered, newly exposed ground
    // must not import finer islands from an unrelated cached view. If the
    // cover is incomplete, retain the normal per-cell fallback instead.
    const last = pool.uniformViews?.[0], bridge = last?.level - 2
    const ceiling = level <= bridge && !last.lookup && last.tiles?.length &&
      view.range > last.camera.range && coveredAt(last.tiles,bridge,pool) ? bridge : undefined
    const key = ceiling === undefined ? level : level + '/' + ceiling
    let lookup = levelLookups.get(key)
    if (!lookup) {
      const scratch = {}
      lookup = cell => cell.level >= level ? parentCell(cell,level,scratch) : null
      lookup.ceiling = ceiling
      levelLookups.set(key,lookup)
    }
    return lookup
  }
}

// A tilt can expose both sides of the near edge before the idle ring is
// ready. Use the same low-priority, unpinned tile policy for these guards.
function planForegroundWarming(v, src, radius, level, pool, unavailable) {
  const rows = src.level_zero_rows * 2 ** level, cols = src.level_zero_columns * 2 ** level
  const cos = Math.cos(v.yaw || 0), sin = Math.sin(v.yaw || 0), angle = v.range / radius * 180 / Math.PI
  const tiles = []
  // Half-way from the pivot to the eye the projected width is about
  // half that of the top-down view. A wide viewport can straddle three
  // columns even when its width is less than two whole tiles.
  const half = v.width && v.height && v.verticalFov ? Math.tan(v.verticalFov / 2) * v.width / (2 * v.height) : .2
  for (const x of [-half, 0, half]) {
    const row = _fl((90 - v.latitude + angle * (.55 * cos + x * sin)) * rows / 180)
    const col = _fl((v.longitude + 180 + angle * (x * cos - .55 * sin) / _mx(.01, Math.cos(v.latitude * Math.PI / 180))) * cols / 360)
    if (row >= 0 && row < rows) tiles.push({level, row, column: ((col % cols) + cols) % cols})
  }
  return warmRequests(tiles, pool, unavailable, new Set())
}

// A nearby tile can also be a horizon ancestor. Rank first so the nearest
// candidate wins even if a distant draw happens to share that ancestor.
function planRegionalWarming(spec, view, adapter, pool, unavailable) {
  const src = adapter.source, max = src.maximum_level, focus = spec.imageryCoherence?.maximumLevel || 11
  const near = _mn(max, _mx(11, _mn(13, focus - 2))), tiles = []
  function ring(level) {
    const n = 2 ** level, rows = src.level_zero_rows * n, cols = src.level_zero_columns * n
    const r = _mn(rows - 1, _mx(0, _fl((90 - view.latitude) * rows / 180)))
    const c = _mn(cols - 1, _mx(0, _fl((view.longitude + 180) * cols / 360)))
    for (let row = _mx(0, r - 1); row <= _mn(rows - 1, r + 1); ++row)
      for (let x = -1; x <= 1; ++x)
        tiles.push({level, row, column:(c + x + cols) % cols, distance:Math.hypot(x, row - r) * 100 / n})
  }
  if (!max) return []
  if (focus >= 12 && near > 10) ring(near)
  for (let z = _mn(max, 10); z >= _mn(max, 8); --z) ring(z)
  for (const d of spec.draws) if (d.baseRing) {
    const level = d.anchor[0] + adapter.levelOffset
    if (level < 1) continue
    const z = _mn(max, level, level >= 13 && focus >= 13 ? near : level >= 11 ? 10 : 9)
    const cell = parentCell({level, row:d.anchor[1], column:d.anchor[2]}, z)
    cell.distance = level >= 13 ? 1 : level >= 11 ? 2 : 3
    tiles.push(cell)
  }
  return warmRequests(tiles.sort((a, b) => a.distance - b.distance), pool, unavailable, new Set(), 20)
}

// The estimated center is still visible after a short pan. Measure from the
// original footprint, so successive small movements cannot drift forever.
function retainsZoom(before, view, radius, turning = false, inward = false) {
  const angle = turning ? before.verticalFov : 0
  if (before.model !== view.model || (before.range !== view.range &&
      !(inward && before.range > view.range && before.range <= 4 * view.range)) ||
      abs(view.tilt - before.tilt) > angle || abs(view.yaw - before.yaw) > angle ||
      before.width !== view.width || before.height !== view.height ||
      before.verticalFov !== view.verticalFov || before.targetHeight !== view.targetHeight) return false
  const x = ((view.longitude - before.longitude + 540) % 360 - 180) * Math.cos(before.latitude * Math.PI / 180)
  const room = inward && before.range > view.range ? _mn(before.range - view.range, view.range) : view.range
  return Math.hypot(x, view.latitude - before.latitude) * Math.PI / 180 * radius <=
    .5 * room * Math.tan(before.verticalFov / 2) * _mn(1, before.width / before.height)
}

// Use the last measured footprint only to start relevant requests early.
// The depth-tested pass still determines every settled binding and level.
function zoomFootprint(view, previous, radius, grid, target, ground, turning = false) {
  if (!previous?.error || !radius || view.model || view.range <= 0 || view.range > 70000) return []
  const before = previous.camera, ratio = before.range / view.range
  if (before.width !== view.width || before.height !== view.height ||
      before.verticalFov !== view.verticalFov || abs(view.latitude) > 80) return []
  const tilt = abs(view.tilt), f = Math.tan(view.verticalFov / 2)
  const oblique = view.tilt < (turning ? -.6 : -.9) && tilt < 1.45 &&
    abs(before.tilt) < .45 && ratio > .9 && ratio <= 3
  if (turning && !oblique) return []
  if (!oblique && (ratio < 1.8 || ratio > 12 || (turning ? tilt > .9 : tilt > .4 ||
      _mx(abs(view.tilt - before.tilt), abs(view.yaw - before.yaw)) > .05))) return []
  const scale = oblique ? (1 + .8 * f * Math.tan(tilt)) / (1 + .8 * f * Math.tan(abs(before.tilt))) : 1
  const level = previous.level + Math.ceil(Math.log2(ratio * scale * previous.error / target))
  if (level < previous.level || level === previous.level && (!oblique || turning) || level > grid.maximum_level) return []
  const rows = grid.level_zero_rows * 2 ** level, cols = grid.level_zero_columns * 2 ** level
  const aspect = view.width / view.height, deg = 180 / Math.PI / radius, lon = Math.cos(view.latitude * Math.PI / 180)
  const centerR = (90 - view.latitude) * rows / 180, centerC = (180 + view.longitude) * cols / 360
  if (oblique) {
    // Sample rays across the near part of the viewport. A geographic box
    // misses the sides on rotation and cannot follow the spread in depth.
    const c = Math.cos(tilt), s = Math.sin(tilt), cy = Math.cos(view.yaw), sy = Math.sin(view.yaw)
    const off = .8 * f * view.range * deg / (c + .8 * f * s)
    const bounds = ground?.sample(view.longitude - off * sy / lon, view.latitude - off * cy)
    let h = 0
    if (bounds && bounds.span < view.range) {
      const dh = (bounds.minimum + bounds.maximum) / 2 - (view.targetHeight || 0)
      if (abs(dh) < view.range * c) h = dh
    }
    const tiles = new Map()
    for (let i = 0; i < 10; ++i) {
      const y = (1 - i * .75 / 9) * f, denom = c + y * s
      const near = (view.range * y + h * (s - y * c)) * deg / denom
      const half = (view.range * c - h) * deg * f * aspect / denom
      for (let j = 0; j < 24; ++j) {
        // Sample both edges and one neighboring cell outside each. A
        // height change can move a second visible child into that band.
        const side = (2 * j - 23) / 21 * half
        const row = _fl(centerR + (near * cy + side * sy) * rows / 180)
        if (row < 0 || row >= rows) continue
        const column = (_fl(centerC + (side * cy - near * sy) * cols / 360 / lon) + cols) % cols
        const key = level + '/' + row + '/' + column
        let t = tiles.get(key)
        if (!t) tiles.set(key, t = {level, row, column, key, weight: 0})
        t.weight += denom
      }
    }
    return [...tiles.values()].sort((a, b) => b.weight - a.weight)
  }
  const half = (tilt > .05 || abs(view.yaw) > .05 ? .5 : .9) * f * view.range * deg
  const h = half * rows / 180, w = half * aspect / lon * cols / 360
  const first = _fl(centerR - h), last = _fl(centerR + h)
  const left = _fl(centerC - w), right = _fl(centerC + w)
  if (first < 0 || last >= rows || right - left >= cols || (last - first + 1) * (right - left + 1) > 160) return []
  const tiles = []
  for (let row = first; row <= last; ++row) for (let x = left; x <= right; ++x) {
    const column = (x + cols) % cols
    tiles.push({level, row, column, key: level + '/' + row + '/' + column,
      distance: (x + .5 - centerC) ** 2 + (row + .5 - centerR) ** 2})
  }
  return tiles.sort((a, b) => a.distance - b.distance)
}

// A predicted near band uses the same one-level bridge as an oblique cut.
// Preserve the estimated visible benefit within each level.
function withForegroundParents(tiles, pool, unavailable) {
  const parents = new Map()
  for (const r of tiles) {
    const z = r.level - 1
    if ((pool.finestResident(r)?.effectiveLevel ?? -1) >= z) continue
    const c = parentCell(r, z), key = tileKey(c)
    if (unavailable.has(key)) continue
    let parent = parents.get(key)
    if (!parent) parents.set(key, parent = {...c, key, count: 0, weight: 0})
    ++parent.count
    parent.weight += r.weight || 1
  }
  // A bridge only saves a start if it can serve multiple children.
  // Interleave full-resolution center detail with broad first coverage.
  const out = []
  let i = 0
  for (const tile of [...parents.values()].sort((a, b) => b.weight - a.weight)) if (tile.count > 1) {
    out.push(tile)
    if (out.length % 8 === 3) out.push(tiles[i++])
  }
  return out.concat(tiles.slice(i))
}

function planPreview(view, radius, grid, target, ground, pool, unavailable, turning, previous, pending) {
  const last = pool.uniformViews?.[0], out = pullbackLevel(view,last,pool)
  const missing = r => !unavailable.has(r.key) && !pool.hasResident(r.level, r.row, r.column, false)
  if (out && out < last.level && last.tiles) {
    // The old interior remains visible through a pullback. Start only
    // its largest shared parents, even before terrain feedback is ready.
    const tiles = parentRequests(last.tiles,out).filter(missing).slice(0,4)
    if (tiles.length) return {level:out, tiles, outward:true}
    return
  }
  // During a steady pivot the view keeps moving while the first requests
  // are on the wire. A pitch-only sweep shares the pivot and heading,
  // so the near edge can be covered ahead of a fast pitch change.
  // Shorten the prediction as soon as the heading changes. Release always
  // uses the actual view and then measured depth.
  const early = view.tilt >= -.6
  if (turning && previous && view.tilt > -1.4 && previous.tilt > view.tilt) {
    const delta = previous.tilt - view.tilt
    const yaw = (view.yaw - previous.yaw + 3 * Math.PI) % (2 * Math.PI) - Math.PI
    const pivot = abs(yaw) < 1e-6 && view.longitude === previous.longitude &&
      view.latitude === previous.latitude && view.targetHeight === previous.targetHeight && view.range === previous.range
    // During a fast, fixed-axis sweep a one-screen prediction still
    // starts requests for terrain the bottom edge has already passed.
    const fov = view.verticalFov
    // A fast, fixed-axis pivot can cross another screen before the
    // first response. Start only shared parents while still near nadir.
    if (early && (!pivot || delta < fov / 4 || -view.tilt < 2 * fov / 3 || previous.tilt > -fov / 4)) return
    const limit = pivot ? _mn(1.5 * fov, _mx(fov, 5 * delta)) : fov / 2
    // Near the pitch limit a whole input step can move the bottom row
    // outside the eventual viewport. Aim at the midpoint of that last
    // step, never behind the current pose. Release uses the exact tilt.
    const margin = pivot ? _mn(delta / 2, fov / 8) : 0
    const lead = _mn(_mx(0, 1.4 + view.tilt - margin), limit, delta * (pivot ? 9 : 6))
    view = {...view, tilt:view.tilt - lead, yaw:view.yaw + lead * _mx(-1, _mn(1, yaw / delta))}
  }
  const estimate = zoomFootprint(view, last, radius, grid, target, ground, turning)
  if (estimate.length < 12) return
  const oblique = estimate[0].weight > 0
  // A resident leading band is a successful prediction. Do not replace
  // those hits with lower-confidence edge requests on the return gesture.
  if (oblique) {
    const first = estimate.slice(0, 32).filter(missing)
    // Depth, rather than the predicted boundary, decides which holes in
    // a partly resident band are actually visible on a return gesture.
    if (first.length < 12 || _mn(32, estimate.length) - first.length >= 12) return
  }
  const tiles = estimate.filter(missing)
  const level = estimate[0].level
  const preview = (order, count) => {
    const next = order.slice(0, count)
    // Keep already-started detail while it still falls inside the next near
    // band. Do not restart it merely because it slid out of the first row.
    if (pending?.size && oblique)
      for (const t of tiles) if (pending.has(t.key) && !next.includes(t)) next.push(t)
    return {level, tiles:next}
  }
  if (turning) {
    // An early sweep can stop one screen short or continue to the
    // pitch limit. Keep only parents covering both forecasts, including
    // when relief shifts the lower rows. The second sample lies halfway
    // through the last fov/8 margin used above.
    const end = early && zoomFootprint({...view, tilt:-1.4 + view.verticalFov / 16},
      last, radius, grid, target, ground, true)
    const shared = withForegroundParents(tiles, pool, unavailable).filter(t => t.count &&
      (!end || end.some(r => r.level === t.level + 1 && (r.row >> 1) === t.row && (r.column >> 1) === t.column)))
    if (shared.length) return preview(shared, early ? 12 : 16)
    if (!early && last.camera.range >= 1.8 * view.range)
      return preview(tiles, 8)
    return
  }
  if (tiles.length >= 12) {
    if (!oblique) {
      // Near a change in scale the prior peak can predict one level too
      // fine over most of the screen. Shared parents sharpen the center
      // immediately. Let the depth pass decide which leaves need detail.
      const atLevel = last.error * last.camera.range / view.range * 2 ** (last.level - level)
      if (atLevel < .65 * target && level > last.level + 1) {
        const shared = parentRequests(tiles, level - 1).slice(0,4).filter(missing)
        if (shared.length) return {level: level - 1, tiles: shared}
        return
      }
      return {level, tiles}
    }
    const order = withForegroundParents(tiles, pool, unavailable)
    // On release the pitch is fixed. Promote up to one window of leaves
    // with resident parents, leaving room for new coverage in the preview.
    const front = pending ? tiles.slice(0, 16).filter(t => pool.finestResident(t)?.effectiveLevel === level - 1).slice(0, 8) : []
    return preview(front.concat(order.filter(t => !front.includes(t))), 32)
  }
}

function gestureRequests(waves, pool, view, preview, limit, radius) {
  // A uniform top-down view already covers the pivot. Between pitch
  // changes only bridge newly exposed ground. The moving footprint handles
  // the near band and the stationary depth pass selects the final leaves.
  const last = pool.uniformViews?.[0], p = last?.camera, out = pullbackLevel(view,last,pool)
  if (out !== undefined) return waves.requests.filter(t => t.level <= out && t.level < last.level).slice(0,_mn(2,limit))
  // When a centered zoom still fits the last measured footprint, its
  // center needs no new coverage. The moving edges may be gone by the time
  // another pair of speculative requests could reach the screen.
  if (radius > 0 && p && view && !view.model && abs(view.tilt) < .05 &&
      p.range > view.range && retainsZoom(p, view, radius, false, true)) return []
  const tilting = p && view && p.tilt > view.tilt && p.yaw === view.yaw && p.model === view.model &&
    p.longitude === view.longitude && p.latitude === view.latitude && p.targetHeight === view.targetHeight &&
    p.range === view.range && p.width === view.width && p.height === view.height && p.verticalFov === view.verticalFov
  const starts = (preview || tilting ? waves.wave0 : waves.requests).slice(0, _mn(2, limit))
  if (!tilting || !preview?.turning) return starts
  // A transient bridge can move off screen between pitch updates. Keep
  // filling root-only coverage and large deficits while the predicted
  // parents handle the near band. Release uses the full measured plan.
  return starts.filter(t => {
    const z = pool.finestResident(t)?.effectiveLevel
    return !z || t.level - z >= 3
  })
}

// A terrain checkpoint can invalidate barely visible or undersampled
// distant leaves. Keep bridges and the nearest three levels, then refill
// from the complete plan if no newer cut arrives.
function checkpointRequests(requests, settled, error, size) {
  const c = settled.coherence
  if (c.uniformLevel !== null) return requests.slice()
  return requests.filter(r => !r.wave || r.coverage || r.effectiveLevel >= c.maximumLevel - 2 ||
    r.error <= error && settled.tiles.get(r.key)?.pixels >= size ** 2 / 64)
}

function planProgressiveWaves(settled, pool, o = {}) {
  const {gapThresholdLevels: gt = 3, gapOffsetLevels: go = 2, wave0PriorityBase: wp = 1000, unavailable: u = null, rootTiles: rt = null, baseRingTiles: br = null} = o
  const w0 = new Map(), wave1 = [], dk = new Set(), tg = settled?.targetTiles || []; let rc = 0
  const depth = settled?.coherence
  // In a depth-tested oblique cut the most detailed band can be several
  // levels ahead of the horizon. Its immediate parent can sharpen four
  // children at once. Keep the coarser bridge elsewhere.
  const near = depth?.measured && depth.maximumLevel - depth.minimumLevel >= gt &&
    o.gapOffsetLevels === undefined ? depth.maximumLevel : -1
  if (rt) for (const r of rt) dk.add(tileKey(r))
  for (const t of tg) {
    dk.add(t.key)
    if (pool?.getResident(t.level, t.row, t.column, !!t.atlas)) { ++rc; continue }
    const cz = pool?.finestResident(t, t.effectiveLevel)?.effectiveLevel ?? -1
    // A measured oblique cut already covers the horizon. Favor the two
    // nearest bands in proportion to their linear sampling density, with
    // a fourfold limit. The coverage reservation below is unchanged.
    const band = near > 0 && t.pixels > 0 ? 2 ** _mn(2, _mx(0, t.effectiveLevel - near + 2)) : 1
    const cw = t.centerWeight || 1, p = (t.pixels || 1) * t.error * cw * band
    // A gap fill can remove the large initial deficit for many leaves.
    // Charge only the remaining improvement to the final request.
    // A depth-tested sample is an actual screen area. A four-level cap
    // there makes a pixel drawn from L0 look as urgent as one from L12
    // for an L16 target. Bound only the unmeasured estimate.
    const measured = depth?.measured && t.pixels > 0
    const deficit = t.effectiveLevel - _mx(0, cz)
    let gap = deficit
    // At a change of detail level the neighboring band can still occupy
    // a large part of the viewport. Bridge both bands by one level.
    const foreground = near > 0 && t.effectiveLevel >= near - 1
    const offset = foreground ? 1 : go
    if (cz <= t.effectiveLevel - gt) for (let z = _mx(1, t.effectiveLevel - offset); z > cz && z < t.effectiveLevel; --z) {
      const a = parentCell(t, z), k = tileKey(a); if (u?.has(k)) continue
      if (!pool?.hasResident(z, a.row, a.column, false)) {
        gap = t.effectiveLevel - z
        const gp = p * (2 ** (measured ? deficit : _mn(deficit, go + 2)) - 2 ** gap), ex = w0.get(k)
        if (!ex) { w0.set(k, mk(a, k, {priority: gp, wave: 0, error: t.error, centerWeight: cw,
          single: foreground || near > 0 && measured && cz > 0 ? wave1.length : -1})); dk.add(k) }
        else { ex.priority += gp; ex.single = -1 }
      }
      break
    }
    // In a pitched view, adjacent leaves can stay visibly mismatched
    // while unrelated two-level upgrades repeatedly take precedence.
    // Give the same continuity credit after a shared parent is scheduled
    // as when it is resident. Its weighted improvement is already in wave 0.
    const detail = p * (2 ** (measured ? gap : _mn(gap, 2)) - 1)
    wave1.push(mk(t, t.key, {priority: near > 0 && gap === 1 ? 2 * detail : detail, wave: 1, error: t.error, centerWeight: cw}))
  }
  // One measured child can finish in the same GET as its bridge. Outside
  // the foreground keep broad bridges for root-only gaps. When a finer
  // ancestor already covers this area, allow its single final leaf to
  // take the bridge's place even on an intermediate terrain checkpoint.
  for (const [key, tile] of w0) if (tile.single >= 0) {
    const leaf = wave1[tile.single]
    leaf.priority += tile.priority
    if (leaf.effectiveLevel < near - 1) leaf.coverage = true
    w0.delete(key)
    dk.delete(key)
  }
  // Hot leaves bypass gap filling. At the source ceiling, complete the
  // shared two-level bridge even where only one of its children was hot.
  const z = depth?.uniformLevel
  if (o.preparePullback && depth?.measured && z > 2) {
    for (const a of parentRequests(tg,z-2)) {
      const k = a.key
      if (dk.has(k) || u?.has(k)) continue
      dk.add(k)
      if (!pool.hasResident(a.level,a.row,a.column,false))
        w0.set(k,mk(a,k,{priority:0,wave:0,error:0,centerWeight:1,optional:true}))
    }
  }
  const wave0 = [...w0.values()].sort(cmp), idleWarm = br?.length ? warmRequests(br, pool, u, new Set(dk)) : []
  if (o.hasFiner) {
    // Keep bridge starts for newly exposed edges, but replace visible
    // fine islands before ordinary detail upgrades in the leaf queue.
    for (const t of wave1) t.replace = +o.hasFiner(t)
    wave1.sort((a,b) => b.replace-a.replace || cmp(a,b))
  } else wave1.sort(cmp)
  // Reserve one in eight starts for measured oblique coverage and one
  // in four elsewhere. Urgent bridges can still use half of the starts.
  // Rank the merged order so a downstream priority heap preserves it too.
  const requests = [], count = wave0.length + wave1.length
  for (let i = 0, j = 0; requests.length < count;) {
    const cover = i < wave0.length && (j === wave1.length || !(requests.length % (near > 0 ? 8 : 4)) ||
      depth?.measured && !(requests.length % 2) && wave0[i].priority > 4 * wave1[j].priority)
    const r = cover ? wave0[i++] : wave1[j++]
    r.priority = wp + count - requests.length
    requests.push(r)
  }
  requests.push(...idleWarm)
  return {settled, wave0, wave1, idleWarm, requests, desiredKeys: dk,
    allTargetTilesResident: tg.length > 0 && !wave1.length, residentTargetCount: rc, totalTargetCount: tg.length, missingTargetCount: wave1.length}
}

class ImageryPlanner {
  constructor(d = {}) { this.defaults = {...d} }
  computeTarget(d, o) { return computeSettledTarget(d, o ? {...this.defaults, ...o} : this.defaults) }
  plan(d, p, o) { const c = o ? {...this.defaults, ...o} : this.defaults; return planProgressiveWaves(computeSettledTarget(d, c), p, c) }
  audit(i, o) { return auditCoherence(i, o || {}) }
}

module.exports = {ImageryPlanner, computeSettledTarget, indexSettledTarget, planProgressiveWaves, planRegionalWarming, planForegroundWarming, planSourceCoverage, lastMeasuredView, previewLevel, outwardLevel, inwardZoom, planPreview, gestureRequests, checkpointRequests, zoomFootprint, retainsZoom, withForegroundParents, auditCoherence, _dl}
