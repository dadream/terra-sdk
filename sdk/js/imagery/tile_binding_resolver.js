'use strict'
const {invariant} = require('../core/viewer_common')
const {tileKey, cellCovers, cellRectangle, cellFromBinding} = require('./terra_imagery_adapter')

const DEFAULT_FADE_DURATION_MS = 150
const mkB = (c, s) => Object.freeze({texture: s.handle, rect: Object.freeze(cellRectangle(c, s)), textureKey: s.textureKey})

function qCells(d, a) {
  if (d.quadrantCells?.length === 4) return d.quadrantCells
  if (a && d.anchor?.length >= 3) return [0, 1, 2, 3].map(q => a.quadrantCell(d.anchor, q))
  if (d.bindings?.length === 4 && (typeof d.bindings[0]?.textureKey === 'string' || typeof d.bindings[0]?.texture === 'string'))
    return [0, 1, 2, 3].map(q => cellFromBinding(d.bindings[q]))
  throw Error('cells')
}

class TileBindingResolver {
  constructor({pool: p, adapter: a = null, fadeDurationMs: f = DEFAULT_FADE_DURATION_MS, nowMs: nm = () => 0} = {}) {
    invariant(p?.finestResident && p?.onDelta && Number.isFinite(f) && f >= 0 && typeof nm === 'function', 'resolver')
    Object.assign(this, {pool: p, adapter: a, fadeDurationMs: f, nowMs: nm, cuts: new Map(), activeFadeCount: 0, destroyed: false})
    this._u = p.onDelta(d => this.onPoolDelta(d))
  }
  _ok() { if (this.destroyed) throw Error('destroyed') }
  _st(cut, a = this.adapter) {
    let st = this.cuts.get(cut); if (st) return st
    invariant(Array.isArray(cut?.draws), 'draws')
    const ds = cut.draws, qs = new Array(ds.length * 4)
    for (let i = 0; i < ds.length; ++i) {
      const cs = qCells(ds[i], a)
      for (let q = 0; q < 4; ++q) qs[i * 4 + q] = {c: cs[q], s: null, b: null, ps: null, pb: null, t: -1, m: 1}
      if (ds[i].bindings?.length !== 4) ds[i].bindings = [null, null, null, null]
      ds[i].previous = ds[i].quadMix = null; ds[i].mix = 1
    }
    this.cuts.set(cut, st = {cut, qs, ref: new Map(), fad: new Set(), af: 0, dir: true, full: true, add: []})
    Object.assign(cut, {boundSourceToken: null, boundImageryVersion: -1, boundEpoch: -1, boundResidencyVersion: -1, activeFadeCount: 0})
    return st
  }
  registerCut(cut, a = this.adapter) { this._ok(); this._st(cut, a); return cut }
  _ref(st, s, d) { if (s) { const n = (st.ref.get(s) || 0) + d; n <= 0 ? st.ref.delete(s) : st.ref.set(s, n) } }
  _cf(st, qs, u) {
    if (!qs.ps) return
    if (u) this.pool.unpinFade(qs.ps)
    qs.ps = qs.pb = null; qs.t = -1; qs.m = 1; --st.af; --this.activeFadeCount
  }
  _uf(st) { for (const di of [...st.fad]) { for (let q = 0; q < 4; ++q) this._cf(st, st.qs[di * 4 + q], 1); this._sd(st, di, st.cut.draws[di]) } }
  _sd(st, di, d) {
    const b = di * 4; let any = false, mm = 1
    for (let q = 0; q < 4; ++q) { const x = st.qs[b + q]; if (x.ps) { any = true; if (x.m < mm) mm = x.m } }
    if (!any) { st.fad.delete(di); d.previous = d.quadMix = null; d.mix = 1; return }
    st.fad.add(di); const pr = [null, null, null, null], qm = [1, 1, 1, 1]
    for (let q = 0; q < 4; ++q) { const x = st.qs[b + q]; pr[q] = x.pb || x.b; qm[q] = x.ps ? x.m : 1 }
    d.previous = pr; d.mix = mm; d.quadMix = qm
  }
  _as(st, di, q, nx, now, ef, sc) {
    const t = this, qs = st.qs[di * 4 + q], d = st.cut.draws[di], pr = qs.s, p = t.pool
    if (pr === nx) { if (nx && qs.b?.texture !== nx.handle) { d.bindings[q] = qs.b = mkB(qs.c, nx); return true } return false }
    const f = !!(pr && nx && ef && !sc && t.fadeDurationMs > 0 && pr.sourceToken === p.sourceToken &&
      pr.epoch === p.epoch && pr.state === 'resident' && pr.handle !== nx.handle && qs.b)
    t._ref(st, pr, -1); t._ref(st, nx, 1)
    const pb = qs.b; qs.s = nx; qs.b = nx ? mkB(qs.c, nx) : null; d.bindings[q] = qs.b
    if (f) {
      if (qs.ps) p.unpinFade(qs.ps); else { ++st.af; ++t.activeFadeCount }
      qs.ps = pr; qs.pb = pb; qs.t = now; qs.m = 0; p.pinFade(pr)
    } else t._cf(st, qs, 1)
    t._sd(st, di, d); return true
  }
  _pk(qs, ml, tgt, sc, ad) {
    const p = this.pool, pr = qs.s
    const ok = !!(pr && pr.sourceToken === p.sourceToken && pr.epoch === p.epoch && pr.state === 'resident' && cellCovers(pr, qs.c))
    if (sc && tgt) {
      const x = tgt.get ? tgt.get(tileKey(qs.c)) : typeof tgt === 'function' ? tgt(qs.c) : null
      if (x) { const ex = p.getResident(x.level, x.row, x.column, !!x.atlas); if (ex) return ex }
    }
    const c = p.finestResident(qs.c, ml)
    return ok && !ad && (!c || pr.effectiveLevel > c.effectiveLevel || (c.effectiveLevel === pr.effectiveLevel && c.key === pr.key)) ? pr : c
  }
  _sf(st, now) {
    if (!st.af) return false
    const t = this, p = t.pool, dur = t.fadeDurationMs; let ch = false
    for (const di of [...st.fad]) {
      for (let q = 0; q < 4; ++q) {
        const qs = st.qs[di * 4 + q], pr = qs.ps; if (!pr) continue
        const inv = pr.state !== 'resident' || pr.epoch !== p.epoch || pr.sourceToken !== p.sourceToken
        if (inv || dur <= 0 || now - qs.t >= dur) t._cf(st, qs, !inv)
        else qs.m = Math.max(0, Math.min(1, (now - qs.t) / dur))
        ch = true
      }
      t._sd(st, di, st.cut.draws[di])
    }
    st.cut.activeFadeCount = st.af; return ch
  }
  _tc(st, fs) {
    const p = this.pool
    for (const s of st.ref.keys()) p.markUsed(s, fs)
    if (st.af) for (const di of st.fad) for (let q = 0; q < 4; ++q) if (st.qs[di * 4 + q].ps) p.markUsed(st.qs[di * 4 + q].ps, fs)
  }
  onPoolDelta(d) {
    const t = this, p = t.pool; if (t.destroyed || d?.pool !== p) return
    const ev = d.evicted?.length ? d.evicted : null, ad = d.added?.length ? d.added : null
    const es = ev?.length > 1 ? new Set(ev) : null, e1 = ev?.length === 1 ? ev[0] : null, hit = s => e1 ? s === e1 : !!es?.has(s)
    for (const st of t.cuts.values()) {
      const cut = st.cut
      if (ev) {
        if (st.af || ev.some(s => st.ref.has(s))) {
          for (let di = 0; di < cut.draws.length; ++di) {
            let m = false
            for (let q = 0; q < 4; ++q) {
              const qs = st.qs[di * 4 + q]
              if (qs.ps && hit(qs.ps)) { t._cf(st, qs, 0); m = true }
              if (qs.s && hit(qs.s)) { t._as(st, di, q, d.contextLost ? null : p.finestResident(qs.c), t.nowMs(), false, false); m = true }
            }
            if (m) t._sd(st, di, cut.draws[di])
          }
          cut.activeFadeCount = st.af
        }
        if (!ad && !st.dir && !d.contextLost && cut.boundSourceToken === p.sourceToken && cut.boundEpoch === p.epoch)
          cut.boundResidencyVersion = p.residencyVersion
      }
      if (ad) { st.dir = true; if (!st.full) { st.add.push(...ad); if (st.add.length > 32) { st.full = true; st.add.length = 0 } } }
    }
  }
  setPool(nx, a = this.adapter) {
    const t = this; t._ok(); invariant(nx?.finestResident && nx?.onDelta, 'pool')
    if (nx === t.pool) { if (a !== undefined) t.adapter = a; return }
    t._u?.()
    for (const st of t.cuts.values()) { t._uf(st); st.dir = st.full = true; st.add.length = 0; st.cut.activeFadeCount = 0 }
    t.pool = nx; if (a !== undefined) t.adapter = a; t._u = nx.onDelta(d => t.onPoolDelta(d))
  }
  resolveCut(cut, o = {}) {
    const t = this; t._ok()
    const {nowMs: nm, frameSerial: fs, maxLevel: ml = Infinity, targetByCell: tgt = null, settledCoherent: sc = false,
      allowDowngrade: ad = false, enableFade: ef = true, force: f = false, adapter: a = t.adapter} = o
    const st = t._st(cut, a), p = t.pool, now = nm ?? t.nowMs()
    const ss = cut.boundSourceToken === p.sourceToken && cut.boundImageryVersion === p.imageryVersion && cut.boundEpoch === p.epoch
    if (!f && ss && cut.boundResidencyVersion === p.residencyVersion && !st.dir && !sc) {
      const ch = st.af ? t._sf(st, now) : false; if (fs !== undefined) t._tc(st, fs)
      return {changed: ch, reboundQuadrants: 0, activeFades: st.af, skipped: !ch && !st.af}
    }
    const flt = (f || !ss || st.full || sc || ad || !st.add.length) ? null : st.add; let rb = 0
    for (let di = 0; di < cut.draws.length; ++di) for (let q = 0; q < 4; ++q) {
      const qs = st.qs[di * 4 + q]
      if (flt && qs.s?.state === 'resident' && qs.s.epoch === p.epoch && !flt.some(s => cellCovers(s, qs.c))) continue
      if (t._as(st, di, q, t._pk(qs, ml, tgt, sc, ad), now, ef, sc)) ++rb
    }
    const fa = t._sf(st, now); st.dir = st.full = false; st.add.length = 0
    Object.assign(cut, {boundSourceToken: p.sourceToken, boundImageryVersion: p.imageryVersion,
      boundEpoch: p.epoch, boundResidencyVersion: p.residencyVersion, activeFadeCount: st.af})
    if (fs !== undefined) t._tc(st, fs)
    return {changed: rb > 0 || fa, reboundQuadrants: rb, activeFades: st.af, skipped: false}
  }
  getBoundSlots(cut) {
    const st = this.cuts.get(cut); if (!st) return []
    const r = new Set(st.ref.keys())
    if (st.af) for (const di of st.fad) for (let q = 0; q < 4; ++q) if (st.qs[di * 4 + q].ps) r.add(st.qs[di * 4 + q].ps)
    return [...r]
  }
  releaseCut(cut) {
    const st = this.cuts.get(cut); if (!st) return false
    this._uf(st); st.ref.clear(); st.fad.clear(); this.cuts.delete(cut); cut.activeFadeCount = 0; return true
  }
  destroy() {
    if (this.destroyed) return
    this._u?.(); this._u = null; for (const c of [...this.cuts.keys()]) this.releaseCut(c)
    this.cuts.clear(); this.activeFadeCount = 0; this.destroyed = true
  }
  stats() { return {trackedCuts: this.cuts.size, activeFadeCount: this.activeFadeCount, fadeDurationMs: this.fadeDurationMs, destroyed: this.destroyed} }
}

module.exports = {TileBindingResolver, DEFAULT_FADE_DURATION_MS}
