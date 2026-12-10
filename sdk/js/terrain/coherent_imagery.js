'use strict'
const {rgbaBytes} = require('../imagery/texture_bytes')
const {surfaceBinding} = require('../runtime/frame_surfaces')
const {abortError} = require('../transport/hal_response')
const {tileKey, parentCell, cellRectangle, cellFromBinding} = require('../imagery/terra_imagery_adapter')
const {computeSettledTarget, auditCoherence} = require('../imagery/imagery_planner')

const footprint = b => cellFromBinding(b), rectangle = (c, t) => cellRectangle(c, t)
function* auditImageryCut(draws, provisionalRoots = false) { yield; return auditCoherence(draws, {provisionalRoots}) }
function* closeResidentCut(spec) {
  const act = new Set(), up = new Map()
  for (const d of spec.draws) { for (let q = 0; d.visible && q < 4; ++q) if (d.imageryMask === undefined || (d.imageryMask & (1 << q))) act.add(d.bindings[q].texture); yield }
  for (const k of act) {
    const [a, g, z, y, x] = k.split('/'), s = `${a}/${g}/${z}/${y}/${x}/children`
    if (k !== s && act.has(s)) up.set(k, {p: s, t: {level: +z, row: +y, column: +x}})
  }
  if (!up.size) return spec
  const nm = new Set(), tl = new Set([...spec.tiles].filter(k => k.startsWith('0/')))
  for (const d of spec.draws) {
    for (let q = 0; q < 4; ++q) {
      let b = d.bindings[q]; const u = up.get(b.texture)
      if (u) b = d.bindings[q] = surfaceBinding(u.p, rectangle(footprint(b), u.t))
      nm.add(b.texture); tl.add(b.texture.split('/').slice(2).join('/'))
    }
    yield
  }
  spec.resources = spec.resources.filter(r => r.kind !== 'texture' || nm.has(r.key))
  spec.tiles = tl; spec.imageryError = null; return spec
}
function* cohereImagery(sc, sp, errs, unav, meas = false) {
  const pl = sc.pipeline, src = sc.adapter.source, mx = src.maximum_level, sz = src.tile_size
  const nB = rgbaBytes(sz, sz, sc.mipmaps), cB = rgbaBytes(2 * sz, 2 * sz, sc.mipmaps), cmp = pl.renderHAL.composeImagery
  const canC = !!cmp && 2 * sz <= pl.renderHAL.maximumTextureSize && (!cmp.available || cmp.available(sc))
  const px = 'imagery/' + sc.imageryVersion + '/', old = new Map(), bs = new Map()
  const rt = pl.rootForImages ? pl.rootForImages(sp.images) : pl.rootCut; if (!rt) return sp
  for (const r of sp.resources) { old.set(r.key, r); if (r.kind !== 'texture') bs.set(r.key, r); yield }
  for (const r of rt.spec.resources) { if (!bs.has(r.key)) bs.set(r.key, r); yield }
  const dm = [], by = new Map()
  for (const d of sp.draws) {
    let mk = 0
    for (let q = 0; q < 4; ++q) {
      const b = d.bindings[q], e = d.visible ? errs[4 * d.slot + q] || 0 : 0; if (!(e > 0)) continue
      mk |= 1 << q; const c = footprint(b), k = tileKey(c); dm.push({cell: c, rootError: e * 2 ** c.level})
      let r = by.get(k); if (!r) by.set(k, r = {c, l: []}); r.l.push([d, q])
    }
    d.imageryMask = mk; yield
  }
  if (!dm.length) { sp.imageryCoherence = {coherent: false, measured: meas}; return sp }
  let gp = 0, tx = 0; const rts = []
  for (const r of bs.values()) {
    gp += r.bytes
    if (r.kind === 'texture') {
      tx += r.bytes; const [, , z, y, x] = r.key.split('/')
      if (z === '0' && !r.key.endsWith('/children')) rts.push({level: 0, row: +y, column: +x})
    }
  }
  const st = computeSettledTarget(dm, {maximumLevel: mx, targetPixelError: sc.targetPixelError, maximumTiles: sc.maximumTiles,
    maximumTextureBytes: Math.min(pl.maximumTextureBytes, pl.maximumSurfaceGpuBytes - (gp - tx), sc.maximumTiles * nB),
    tileBytes: nB, composedTileBytes: cB, canCompose: canC, rootTiles: rts, rootTileCount: rts.length, unavailable: unav, measured: meas})
  const rs = new Map(), dom = new Map()
  for (const r of sp.resources) if (r.kind !== 'texture') rs.set(r.key, r)
  for (const [ck, t] of st.assignments) {
    if (sc.images !== sp.images) throw abortError()
    const k = px + tileKey(t); dom.set(`${t.level}/${t.row}/${t.column}`, t)
    if (!rs.has(k)) rs.set(k, old.get(k) || bs.get(k) || (t.atlas ? cmp(sc, k, t) : sc.texture(t, k)))
    const en = by.get(ck), b = surfaceBinding(k, rectangle(en.c, t))
    for (const [d, q] of en.l) { d.bindings[q] = b; yield }
  }
  const tl = new Set(rt.spec.tiles)
  for (const d of sp.draws) {
    d.previous = undefined
    for (let q = 0; q < 4; ++q) {
      let b = d.bindings[q]
      if (!(d.imageryMask & (1 << q))) {
        const c = footprint(b); let t
        if (d.visible) for (let l = Math.min(c.level, mx); l >= 0; --l) { t = dom.get(tileKey(parentCell(c, l))); if (t) break }
        t = t || parentCell(c, 0); b = d.bindings[q] = surfaceBinding(px + tileKey(t), rectangle(c, t))
      }
      if (!rs.has(b.texture)) rs.set(b.texture, old.get(b.texture) || bs.get(b.texture))
      tl.add(b.texture.slice(px.length))
    }
    yield
  }
  sp.resources = [...rs.values()]; sp.tiles = tl; sp.fade = sp.fadeNewTexturesOnly = false
  Object.assign(sp, {imageryError: st.imageryError, tileLimited: st.tileLimited, anchorLimited: st.anchorLimited,
    sourceLimited: st.sourceLimited, imageryMissing: st.imageryMissing, imageryCoherence: auditCoherence(sp.draws, {measured: meas})})
  sp.mixedImageLevels = sp.imageryCoherence.uniformLevel === null; return sp
}
module.exports = {cohereImagery, auditImageryCut, closeResidentCut, footprint, rectangle}
