'use strict'
const{max:_mx,min:_mn,floor:_fl}=Math,{isInteger:_ii,isFinite:_if}=Number
const {rgbaBytes} = require('./texture_bytes')
const {RequestQueue} = require('../runtime/request_queue')
const {tileKey, parentCell} = require('./terra_imagery_adapter')

class FQ extends RequestQueue {
  before(a, b) { return a.error !== b.error ? a.error > b.error : a.level !== b.level ? a.level < b.level : a.row !== b.row ? a.row < b.row : a.column < b.column }
}
const cmp = (a, b) => b.priority - a.priority || a.level - b.level || a.row - b.row || a.column - b.column
const _dl = (e, t, m) => e > 0 && t > 0 ? _mx(0, _mn(m, Math.ceil(Math.log2(e / t)))) : 0
const mk = (c, k, x) => ({key: k, level: c.level, row: c.row, column: c.column, atlas: !!c.atlas, effectiveLevel: c.level + (c.atlas ? 1 : 0), ...x})
const bindG = (t, g, as) => { t.error = _mx(t.error, g.rootError / 2 ** t.effectiveLevel); t.centerWeight = _mx(t.centerWeight, g.centerWeight); as.set(g.key, t) }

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
  return {coherent: !ov && hi >= 0, uniformLevel: hi >= 0 && lo === hi ? hi : null,
    minimumLevel: hi >= 0 ? lo : null, maximumLevel: hi >= 0 ? hi : null, overlaps: ov, measured: !!m}
}

function _uc(gs, z, cc, u, pr) {
  const at = new Map()
  for (const g of gs) if (g.maxLevel < z) {
    if (!cc || g.maxLevel !== z - 1) return null
    if (!at.has(g.key)) { const t = {level: g.level, row: g.row, column: g.column, atlas: true}; if (!avail(t, u)) return null; at.set(g.key, t) }
  }
  let b = pr.base; const ts = new Map(), as = new Map()
  const addC = (c, g) => {
    const k = tileKey(c); let t = ts.get(k)
    if (!t) { if (!avail(c, u) || (b += pr.cost(c)) > pr.max) return false; ts.set(k, t = mk(c, k, {error: 0, centerWeight: 0, limit: null})) }
    bindG(t, g, as); return true
  }
  for (const g of gs) {
    if (g.level < z && g.maxLevel >= z) {
      const s = 2 ** (z - g.level)
      for (let dy = 0; dy < s; ++dy) for (let dx = 0; dx < s; ++dx)
        if (!addC({level: z, row: g.row * s + dy, column: g.column * s + dx}, g)) return null
      continue
    }
    const c = (z > 0 && g.level >= z - 1 && at.get(tileKey(parentCell(g, z - 1)))) || parentCell(g, z)
    if (!addC(c, g)) return null
  }
  return {assignments: as, tiles: ts, estimatedBytes: b}
}

function _ac(gs, mz, tg, cc, u, pr) {
  const rt = new Map(), q = new FQ(), as = new Map(), ts = new Map()
  const add = (m, c, g) => {
    const k = tileKey(c); let n = m.get(k)
    if (!n) m.set(k, n = {...c, key: k, atlas: false, error: 0, centerWeight: 0, members: [], whole: false, limit: null, queueIndex: -1})
    n.members.push(g); n.error = _mx(n.error, g.rootError / 2 ** n.level); n.centerWeight = _mx(n.centerWeight, g.centerWeight)
    if (g.maxLevel === n.level) n.whole = true
  }
  let b = pr.base
  const fin = (n, c = n) => {
    const k = tileKey(c); let t = ts.get(k)
    if (!t) ts.set(k, t = mk(c, k, {error: 0, centerWeight: n.centerWeight, limit: c.limit || n.limit || null}))
    for (const g of n.members) bindG(t, g, as); n.members.length = 0
  }
  for (const g of gs) add(rt, parentCell(g, 0), g)
  for (const n of rt.values()) { b += pr.cost(n); q.add(n) }
  while (q.length) {
    const n = q.peek(); q.remove(n)
    if (n.level === mz || n.error <= tg) { fin(n); continue }
    if (n.whole) {
      const a = {level: n.level, row: n.row, column: n.column, atlas: true, limit: 'anchor'}
      if (!cc) n.limit = 'anchor'
      else if (!avail(a, u)) n.limit = 'missing'
      else if (b - pr.cost(n) + pr.cost(a) > pr.max) n.limit = 'budget'
      else { b += pr.cost(a) - pr.cost(n); fin(n, a); continue }
      fin(n); continue
    }
    const ch = new Map()
    for (const g of n.members) {
      if (g.level > n.level) add(ch, parentCell(g, n.level + 1), g)
      else for (let dy = 0; dy < 2; ++dy) for (let dx = 0; dx < 2; ++dx)
        add(ch, {level: n.level + 1, row: n.row * 2 + dy, column: n.column * 2 + dx}, g)
    }
    let dl = -pr.cost(n), ok = true
    for (const c of ch.values()) { dl += pr.cost(c); if (!avail(c, u)) ok = false }
    if (!ok || b + dl > pr.max) { n.limit = ok ? 'budget' : 'missing'; fin(n) }
    else { b += dl; n.members.length = 0; for (const c of ch.values()) q.add(c) }
  }
  return {assignments: as, tiles: ts, estimatedBytes: b}
}

function computeSettledTarget(demands, o = {}) {
  const {maximumLevel: mz = 17, targetPixelError: tp = 1.25, maximumTiles: mt = 96, maximumTextureBytes: mb = Infinity,
    tileBytes: tb = rgbaBytes(256, 256, false), composedTileBytes: cb = rgbaBytes(512, 512, false),
    canCompose: cc = false, rootTiles: rt = null, rootTileCount: rc0 = 0, unavailable: u = null, measured: m = false} = o
  const gs = new Map(); let hi = 0
  if (demands) for (const it of demands) {
    if (!(it?.rootError > 0)) continue
    const c = it.cell || it; if (!_ii(c.level) || !_ii(c.row) || !_ii(c.column)) continue
    const ml = _ii(it.maxLevel) ? _mx(c.level, _mn(mz, it.maxLevel)) : c.level
    const k = tileKey(c); let g = gs.get(k)
    if (!g) gs.set(k, g = {key: k, level: c.level, maxLevel: ml, row: c.row, column: c.column, rootError: 0, centerWeight: 1})
    else if (ml < g.maxLevel) g.maxLevel = ml
    if (it.rootError > g.rootError) g.rootError = it.rootError
    if (_if(it.centerWeight) && it.centerWeight > g.centerWeight) g.centerWeight = it.centerWeight
    hi = _mx(hi, _dl(g.rootError, tp, mz))
  }
  if (!gs.size) return {groups: [], assignments: new Map(), targetTiles: [], targetKeys: new Set(),
    coherence: {coherent: false, uniformLevel: null, minimumLevel: null, maximumLevel: null, overlaps: 0, measured: !!m},
    imageryError: null, tileLimited: false, anchorLimited: false, sourceLimited: false, imageryMissing: false, estimatedBytes: 0}
  const rs = rt ? new Set(rt.map(tileKey)) : null, rc = rs ? rs.size : rc0
  const pr = {base: rc * tb, max: _mn(mb, mt * tb), cost: t => !t.level && !t.atlas && (rs ? rs.has(tileKey(t)) : rc > 0) ? 0 : (t.atlas ? cb : tb)}
  const list = [...gs.values()], plan = _uc(list, hi, cc, u, pr) || _ac(list, mz, tp, cc, u, pr)
  let ie = 0, tl = false, al = false, sl = false, im = false
  for (const g of list) {
    const t = plan.assignments.get(g.key), e = g.rootError / 2 ** t.effectiveLevel; if (e > ie) ie = e
    if (e > tp) { if (t.effectiveLevel >= mz) sl = true; else if (t.limit === 'budget') tl = true; else if (t.limit === 'missing') im = true; else al = true }
  }
  const targetTiles = [...plan.tiles.values()].map(t => ({...t, priority: t.error * t.centerWeight})).sort(cmp)
  return {groups: list, assignments: plan.assignments, targetTiles, targetKeys: new Set(targetTiles.map(t => t.key)),
    coherence: auditCoherence(targetTiles, {measured: m}), imageryError: _if(ie) ? ie : null,
    tileLimited: tl, anchorLimited: al, sourceLimited: sl, imageryMissing: im, estimatedBytes: plan.estimatedBytes}
}

function planProgressiveWaves(settled, pool, o = {}) {
  const {gapThresholdLevels: gt = 3, gapOffsetLevels: go = 2, wave0PriorityBase: wp = 1000, unavailable: u = null, rootTiles: rt = null, baseRingTiles: br = null} = o
  const w0 = new Map(), wave1 = [], dk = new Set(), tg = settled?.targetTiles || []; let rc = 0
  if (rt) for (const r of rt) dk.add(tileKey(r))
  for (const t of tg) {
    dk.add(t.key)
    if (pool?.getResident(t.level, t.row, t.column, !!t.atlas)) { ++rc; continue }
    const cw = t.centerWeight || 1, p = t.priority ?? t.error * cw
    wave1.push(mk(t, t.key, {priority: p, wave: 1, error: t.error, centerWeight: cw}))
    const cz = pool?.finestResident(t, t.effectiveLevel)?.effectiveLevel ?? -1
    if (cz <= t.effectiveLevel - gt) for (let z = _mx(1, t.effectiveLevel - go); z > cz && z < t.effectiveLevel; --z) {
      const a = parentCell(t, z), k = tileKey(a); if (u?.has(k)) continue
      if (!pool?.hasResident(z, a.row, a.column, false)) {
        const gp = wp + p, ex = w0.get(k)
        if (!ex) { w0.set(k, mk(a, k, {priority: gp, wave: 0, error: t.error, centerWeight: cw})); dk.add(k) }
        else if (gp > ex.priority) ex.priority = gp
      }
      break
    }
  }
  const wave0 = [...w0.values()].sort(cmp), idleWarm = []; wave1.sort(cmp)
  if (br?.length) {
    const seen = new Set(dk)
    for (const t of br) {
      const k = tileKey(t)
      if (seen.has(k) || u?.has(k) || pool?.hasResident(t.level, t.row, t.column, !!t.atlas)) continue
      seen.add(k); idleWarm.push(mk(t, k, {priority: -10, wave: 2, error: 0, centerWeight: 0}))
    }
  }
  return {settled, wave0, wave1, idleWarm, requests: [...wave0, ...wave1, ...idleWarm], desiredKeys: dk,
    allTargetTilesResident: tg.length > 0 && !wave1.length, residentTargetCount: rc, totalTargetCount: tg.length, missingTargetCount: wave1.length}
}

class ImageryPlanner {
  constructor(d = {}) { this.defaults = {...d} }
  computeTarget(d, o) { return computeSettledTarget(d, o ? {...this.defaults, ...o} : this.defaults) }
  plan(d, p, o) { const c = o ? {...this.defaults, ...o} : this.defaults; return planProgressiveWaves(computeSettledTarget(d, c), p, c) }
  audit(i, o) { return auditCoherence(i, o || {}) }
}

module.exports = {ImageryPlanner, computeSettledTarget, planProgressiveWaves, auditCoherence, _dl}
