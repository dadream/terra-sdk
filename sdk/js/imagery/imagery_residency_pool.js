'use strict'
const {invariant} = require('../core/viewer_common')
const {rgbaBytes} = require('./texture_bytes')
const {tileKey} = require('./terra_imagery_adapter')

const FLT = new Set(['queued', 'loading', 'decoding', 'uploading'])
const int = Number.isInteger, safe = Number.isSafeInteger
const bad = (z, y, x) => !(int(z) && z >= 0 && z <= 28 && int(y) && y >= 0 && int(x) && x >= 0)
const insD = (a, v) => { let i = 0; while (i < a.length && a[i] > v) ++i; if (a[i] !== v) a.splice(i, 0, v) }
const delV = (a, v) => { const i = a.indexOf(v); if (i >= 0) a.splice(i, 1) }
const cmpE = (a, b, dv) => (a.lastDesiredVersion >= dv ? 1 : 0) - (b.lastDesiredVersion >= dv ? 1 : 0) ||
  (a.lastSettled || 0) - (b.lastSettled || 0) ||
  a.lastUsedFrame - b.lastUsedFrame || b.effectiveLevel - a.effectiveLevel ||
  a.arrivedAtMs - b.arrivedAtMs || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
const CP = 'epoch maximumTextureBytes tileSize mipmaps retireHandle retireHandles onCancelSlot nowMs'.split(' ')
const ST = 'sourceToken imageryVersion epoch residencyVersion gpuTextureBytes peakGpuTextureBytes maximumTextureBytes residentCount fadePinnedCount rootPinnedCount admissions evictions destroyed'.split(' ')
const fnOrNull = v => !v || typeof v === 'function'

class ImageryResidencyPool {
  constructor(o = {}) {
    const {sourceToken: st, imageryVersion: iv = 0, epoch: ep = 0, maximumTextureBytes: mb, tileSize: ts = 256,
      mipmaps: mm = false, retireHandle: rh = null, retireHandles: rhs = null, onCancelSlot: oc = null, nowMs: nm = () => 0} = o
    invariant(st != null && int(iv) && iv >= 0 && int(ep) && ep >= 0 && safe(mb) && mb >= 1 && int(ts) && ts >= 1 && ts <= 16384 &&
      fnOrNull(rh) && fnOrNull(rhs) && fnOrNull(oc) && typeof nm === 'function', 'pool')
    Object.assign(this, {
      sourceToken: st, imageryVersion: iv, epoch: ep, maximumTextureBytes: mb, tileSize: ts, mipmaps: !!mm,
      retireHandle: rh, retireHandles: rhs, onCancelSlot: oc, nowMs: nm,
      slots: new Map(), residentByLevel: new Map(), occupiedLevels: [], residentAtlasByLevel: new Map(), occupiedAtlasLevels: [],
      retiring: new Set(), listeners: new Set(), residencyVersion: 0, currentFrameSerial: 0, desiredVersion: 0,
      gpuTextureBytes: 0, peakGpuTextureBytes: 0, residentCount: 0, fadePinnedCount: 0, rootPinnedCount: 0, admissions: 0, evictions: 0, destroyed: false
    })
  }
  _ok() { if (this.destroyed) throw Error('destroyed') }
  _sz(a) { const d = a ? this.tileSize * 2 : this.tileSize; return rgbaBytes(d, d, this.mipmaps) }
  _get(s) { return !s ? null : typeof s === 'string' ? this.slots.get(s) || null : this.slots.get(s.key) === s ? s : null }
  _emit(added, evicted, reason, cl) {
    const d = {added, evicted, reason, residencyVersion: this.residencyVersion, pool: this}
    if (cl !== undefined) d.contextLost = cl
    for (const f of [...this.listeners]) f(d)
  }
  _mk(k, z, y, x, a, b, st, rp, p, dv) {
    const t = this
    return {key: k, textureKey: `imagery/${t.imageryVersion}/${k}`, sourceToken: t.sourceToken, imageryVersion: t.imageryVersion,
      level: z, row: y, column: x, atlas: a, effectiveLevel: z + (a ? 1 : 0), bytes: b, state: st, epoch: t.epoch,
      handle: null, pinnedByRoot: rp, fadePinCount: 0, lastUsedFrame: -1, lastDesiredVersion: dv, priority: p, arrivedAtMs: -1}
  }
  _idx(s, add) {
    const t = s.atlas ? this.residentAtlasByLevel : this.residentByLevel, l = s.atlas ? this.occupiedAtlasLevels : this.occupiedLevels
    if (add) {
      let r = t.get(s.level); if (!r) { t.set(s.level, r = new Map()); insD(l, s.level) }
      let c = r.get(s.row); if (!c) r.set(s.row, c = new Map())
      c.set(s.column, s)
    } else {
      const r = t.get(s.level), c = r?.get(s.row)
      if (!c || c.get(s.column) !== s) return
      c.delete(s.column); if (!c.size) { r.delete(s.row); if (!r.size) { t.delete(s.level); delV(l, s.level) } }
    }
  }
  _ret(ch, r = 'eviction', notify = true, lost = false) {
    if (!ch.length) return []
    const t = this, h = []
    for (const s of ch) {
      t._idx(s, 0); if (t.slots.get(s.key) === s) t.slots.delete(s.key)
      if (s.pinnedByRoot) { s.pinnedByRoot = false; --t.rootPinnedCount }
      if (s.fadePinCount > 0) { t.fadePinnedCount -= s.fadePinCount; s.fadePinCount = 0 }
      s.state = 'retiring'; t.gpuTextureBytes -= s.bytes; --t.residentCount
      if (r === 'eviction') ++t.evictions
      if (s.handle != null) { h.push(s.handle); if (notify) t.retiring.add(s) }
    }
    ++t.residencyVersion; t._emit([], ch, r, lost)
    if (notify && h.length) {
      const fin = s => t.retiring.delete(s), w = (p, cb) => p?.then ? p.then(cb, cb) : cb()
      if (t.retireHandles) w(t.retireHandles(h, ch), () => ch.forEach(fin))
      else if (t.retireHandle) ch.forEach((s, i) => w(t.retireHandle(h[i], s), () => fin(s)))
      else ch.forEach(fin)
    }
    return ch
  }
  onDelta(f) { invariant(typeof f === 'function', 'fn'); this.listeners.add(f); return () => this.listeners.delete(f) }
  advanceFrame(n = this.currentFrameSerial + 1) { invariant(safe(n) && n >= this.currentFrameSerial, 'frame'); return (this.currentFrameSerial = n) }
  markUsed(s, f = this.currentFrameSerial) { const x = this._get(s); if (x?.state !== 'resident') return false; if (f > x.lastUsedFrame) x.lastUsedFrame = f; return true }
  // Give completed views priority over speculative ancestors on a reverse
  // drag. This is an eviction preference, never a pin or a second GPU cut.
  markSettled(keys) {
    this.settledVersion = this.desiredVersion
    for (const k of keys) {
      const s = this.slots.get(k)
      if (s?.state === 'resident') s.lastSettled = this.desiredVersion
    }
  }
  // A measured reverse orbit can fit alongside the current view even
  // when speculative ancestors temporarily occupy the remaining slots.
  // Only a disjoint or oversized target needs to borrow that space early.
  needsPreviousView(keys, bytes) {
    let demand = keys.size * bytes
    for (const s of this.slots.values()) {
      if (s.state === 'resident' && !keys.has(s.key) &&
          (s.pinnedByRoot || (s.lastSettled !== undefined && s.lastSettled === this.settledVersion)))
        demand += s.bytes
    }
    return demand > this.maximumTextureBytes
  }
  markDesired(it, dv = this.desiredVersion + 1) {
    invariant(safe(dv) && dv >= this.desiredVersion, 'dv'); this.desiredVersion = dv
    if (it) for (const v of it) { const s = this.slots.get(typeof v === 'string' ? v : v?.key || (v && tileKey(v))); if (s) s.lastDesiredVersion = dv }
    return dv
  }
  pinFade(s) { const x = this._get(s); if (x?.state !== 'resident') return false; ++x.fadePinCount; ++this.fadePinnedCount; return true }
  unpinFade(s) {
    const x = typeof s === 'string' ? this.slots.get(s) : s
    if (!x || x.sourceToken !== this.sourceToken || x.fadePinCount <= 0) return false
    --x.fadePinCount; --this.fadePinnedCount; return true
  }
  pinRoot(s, v = true) {
    const x = this._get(s); if (x?.state !== 'resident') return false
    const p = !!v; if (x.pinnedByRoot !== p) { x.pinnedByRoot = p; this.rootPinnedCount += p ? 1 : -1 }; return true
  }
  getSlot(k) { return this.slots.get(k) || null }
  getResident(z, y, x, a = false) {
    const s = (a ? this.residentAtlasByLevel : this.residentByLevel).get(z)?.get(y)?.get(x)
    return s?.state === 'resident' && s.epoch === this.epoch ? s : null
  }
  hasResident(z, y, x, a = false) { return !!this.getResident(z, y, x, a) }
  hasInFlight(k) { const s = this.slots.get(k); return !!(s && FLT.has(s.state)) }
  _scan(c, lvls, tbl, maxE, minE, off) {
    for (let i = 0; i < lvls.length; ++i) {
      const z = lvls[i], ef = z + off; if (ef <= minE) break; if (ef > maxE || z > c.level) continue
      const sc = 2 ** (c.level - z), s = tbl.get(z)?.get(Math.floor(c.row / sc))?.get(Math.floor(c.column / sc))
      if (s?.state === 'resident' && s.epoch === this.epoch) return s
    }
    return null
  }
  finestResident(c, ml = Infinity) {
    const t = this; if (!c || t.destroyed) return null
    const b = t._scan(c, t.occupiedLevels, t.residentByLevel, ml, -1, 0)
    return t.occupiedAtlasLevels.length ? t._scan(c, t.occupiedAtlasLevels, t.residentAtlasByLevel, ml, b ? b.effectiveLevel : -1, 1) || b : b
  }
  beginTile(o) {
    const t = this; t._ok()
    const z = o.level, y = o.row, x = o.column, a = !!o.atlas, st = o.state ?? 'queued', p = o.priority ?? 0, dv = o.desiredVersion
    invariant(!bad(z, y, x) && FLT.has(st), 'begin')
    const k = tileKey({level: z, row: y, column: x, atlas: a}), ex = t.slots.get(k)
    if (ex) { if (ex.state !== 'resident') { ex.priority = p; if (dv !== undefined) ex.lastDesiredVersion = dv } return ex }
    const b = o.bytes ?? t._sz(a); invariant(safe(b) && b >= 1, 'bytes')
    const s = t._mk(k, z, y, x, a, b, st, o.pinnedByRoot ?? (!z && !a), p, dv ?? t.desiredVersion)
    t.slots.set(k, s); return s
  }
  setTileState(s, nx, p) {
    this._ok(); invariant(FLT.has(nx), 'state')
    const x = this._get(s); if (!x || x.state === 'resident' || x.state === 'retiring') return null
    x.state = nx; if (p) for (const k of ['priority', 'lastDesiredVersion', 'bytes']) if (p[k] !== undefined) x[k] = p[k]
    return x
  }
  cancelTile(s) {
    const x = this._get(s); if (!x || x.state === 'resident' || x.state === 'retiring') return false
    this.slots.delete(x.key); this.onCancelSlot?.(x); return true
  }
  evictForBytes(req, {excludeKeys: ex, desiredVersion: dv = this.desiredVersion, allowCurrentFrame: ac, allowPreviousView: ap} = {}) {
    const t = this; t._ok(); if (!(req > 0)) return []
    const cs = []
    for (const s of t.slots.values())
      if (s.state === 'resident' && !s.pinnedByRoot && !s.fadePinCount &&
          (ac || (s.lastUsedFrame < t.currentFrameSerial &&
            (ap || s.lastSettled === undefined || s.lastSettled !== t.settledVersion))) && !ex?.has(s.key)) cs.push(s)
    if (!cs.length) return []
    cs.sort((a, b) => cmpE(a, b, dv))
    const out = []; let f = 0; for (const s of cs) { out.push(s); if ((f += s.bytes) >= req) break }
    return t._ret(out, 'eviction')
  }
  admitTile(o) {
    const t = this; t._ok()
    const z = o.level, y = o.row, x = o.column, a = !!o.atlas, h = o.handle, p = o.priority ?? 0, dv = o.desiredVersion
    invariant(!bad(z, y, x) && h != null, 'admit')
    if ((o.epoch ?? t.epoch) !== t.epoch) return {admitted: false, reason: 'stale_epoch', slot: null, evicted: []}
    const b = o.bytes ?? t._sz(a); invariant(safe(b) && b >= 1, 'bytes')
    if (b > t.maximumTextureBytes) return {admitted: false, reason: 'capacity', slot: null, evicted: []}
    const k = tileKey({level: z, row: y, column: x, atlas: a}), ex = t.slots.get(k)
    const rp = o.pinnedByRoot !== undefined ? !!o.pinnedByRoot : (ex ? ex.pinnedByRoot : (!z && !a))
    if (ex?.state === 'resident' && ex.handle === h) {
      if (ex.pinnedByRoot !== rp) t.pinRoot(ex, rp); ex.priority = p; if (dv !== undefined) ex.lastDesiredVersion = dv
      return {admitted: true, slot: ex, evicted: []}
    }
    const rep = ex?.state === 'resident', rb = rep ? ex.bytes : 0, over = () => t.gpuTextureBytes - rb + b - t.maximumTextureBytes
    let ev = []
    if (over() > 0) {
      ev = t.evictForBytes(over(), {excludeKeys: new Set([k]), desiredVersion: dv ?? t.desiredVersion})
      if (over() > 0) return {admitted: false, reason: 'capacity', slot: null, evicted: ev}
    }
    if (rep) t._ret([ex], 'replaced')
    const s = !rep && ex ? ex : t._mk(k, z, y, x, a, b, 'uploading', false, p, t.desiredVersion)
    Object.assign(s, {bytes: b, handle: h, epoch: t.epoch, state: 'resident', priority: p, arrivedAtMs: o.arrivedAtMs ?? t.nowMs()})
    if (dv !== undefined) s.lastDesiredVersion = dv
    if (s.lastUsedFrame < 0) s.lastUsedFrame = t.currentFrameSerial
    if (rp !== s.pinnedByRoot) { s.pinnedByRoot = rp; t.rootPinnedCount += rp ? 1 : -1 }
    t.slots.set(k, s); t.gpuTextureBytes += b
    if (t.gpuTextureBytes > t.peakGpuTextureBytes) t.peakGpuTextureBytes = t.gpuTextureBytes
    ++t.residentCount; ++t.admissions; t._idx(s, 1); ++t.residencyVersion; t._emit([s], [], 'admission')
    return {admitted: true, slot: s, evicted: ev}
  }
  retireTile(s, r = 'manual') { const x = this._get(s); return x?.state === 'resident' ? (this._ret([x], r), true) : false }
  hasAllRoots(r) { return Array.isArray(r) && r.length > 0 && r.every(x => this.hasResident(x.level, x.row, x.column, !!x.atlas)) }
  createStagingPool(o = {}) {
    this._ok(); const c = {imageryVersion: this.imageryVersion + 1}
    for (const k of CP) c[k] = this[k]
    return new ImageryResidencyPool({...c, ...o})
  }
  _drain(r, n, l) {
    this.uniformViews = null
    this.settledVersion = undefined
    const res = [], flt = []
    for (const s of this.slots.values()) if (s.state === 'resident') res.push(s); else if (FLT.has(s.state)) flt.push(s)
    for (const s of flt) { this.slots.delete(s.key); this.onCancelSlot?.(s) }
    return res.length ? this._ret(res, r, n, l) : res
  }
  setEpoch(nx, {retireHandles: rh = false} = {}) {
    invariant(int(nx) && nx >= this.epoch, 'epoch')
    if (!this._drain('context_lost', rh, true).length && nx !== this.epoch) ++this.residencyVersion
    this.epoch = nx
  }
  retireAll(r = 'source_switch') { return this._drain(r, true, false) }
  destroy() {
    const t = this; if (t.destroyed) return
    t._drain('destroy', true, false); t.listeners.clear(); t.slots.clear()
    t.residentByLevel.clear(); t.occupiedLevels.length = 0; t.residentAtlasByLevel.clear(); t.occupiedAtlasLevels.length = 0; t.destroyed = true
  }
  stats() {
    const t = this, o = {inFlightCount: 0, retiringCount: t.retiring.size, occupiedLevels: t.occupiedLevels.slice(), occupiedAtlasLevels: t.occupiedAtlasLevels.slice()}
    for (const k of ST) o[k] = t[k]
    for (const s of t.slots.values()) if (FLT.has(s.state)) ++o.inFlightCount
    return o
  }
}

module.exports = {ImageryResidencyPool}
