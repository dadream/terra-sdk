'use strict'

const cacheKey = Symbol('visible imagery demand'), ROW = 12
const hdr = (s, n, sl) => {
  const f = s.frame
  return [n, sl, s.pipeline.renderHAL.epoch, s.view.width, s.view.height, s.adapter.source.tile_size, f.logDepth, ...f.projection, ...f.eyeOrigin]
}

function* matchRows(sc, pl, sl, buf, wr, cur) {
  const rows = pl.resolved, h = hdr(sc, rows.length, sl), len = h.length + rows.length * ROW
  if (buf.byteLength !== 8 * len + 16 * sl) return null
  const st = new Float64Array(buf, 0, len)
  for (let i = 0; i < h.length; ++i) { if (wr) st[i] = h[i]; else if (st[i] !== h[i]) return null }
  const r = new Float64Array(ROW)
  for (let i = 0; i < rows.length; ++i) {
    if (!(i & 15)) { cur(); if (i) yield }
    const d = rows[i], o = h.length + i * ROW
    r[0] = d.positions.id; r[1] = d.uv.id; r[2] = d.cell.id; r[3] = d.indices.id
    r[4] = d.slot; r[5] = d.count; r[6] = d.shaded ? 1 : 0; r[7] = d.visible ? 1 : 0
    r[8] = d.cellType === 'uint8' ? 1 : 0; r[9] = d.anchorOrigin[0]; r[10] = d.anchorOrigin[1]; r[11] = d.anchorOrigin[2]
    if (wr) st.set(r, o)
    else for (let k = 0; k < ROW; ++k) if (st[o + k] !== r[k]) return null
  }
  cur(); return new Float32Array(buf, 8 * len, sl * 4)
}

async function reuseDemand(sc, pl, sl, wk, cur) {
  const p = sc.pipeline, h = p.borrowPreparedBytes?.(sc.images, cacheKey); if (!h) return null
  const ls = await wk.wait(h); let ok = false
  try {
    const errors = await wk.wait(sc.tasks.runBackground(matchRows(sc, pl, sl, ls.data, false, cur)))
    cur(); if (!errors) return null
    ok = true; p.surfaceMetrics.imageryFeedbackCacheHits = (p.surfaceMetrics.imageryFeedbackCacheHits || 0) + 1
    return {errors, release: ls.release}
  } finally { if (!ok) ls.release() }
}

async function rememberDemand(sc, pl, sl, errors, wk, cur) {
  const p = sc.pipeline; if (!p.cachePreparedBytes) return
  const sz = (hdr(sc, pl.resolved.length, sl).length + pl.resolved.length * ROW) * 8 + errors.byteLength
  if (p.inputBytes() + sz > p.inputCapacity()) return
  p.surfaceWorkBytes += sz; p.observeBytes()
  p.surfaceMetrics.peakSurfaceWorkBytes = Math.max(p.surfaceMetrics.peakSurfaceWorkBytes || 0, p.surfaceWorkBytes)
  let buf
  try {
    try { buf = new ArrayBuffer(sz) } catch (e) { if (e instanceof RangeError) return; throw e }
    const dst = await wk.wait(sc.tasks.runBackground(matchRows(sc, pl, sl, buf, true, cur)))
    cur(); dst.set(errors)
  } finally { p.surfaceWorkBytes -= sz; p.wake() }
  p.cachePreparedBytes(sc.images, cacheKey, buf)
}

module.exports = {reuseDemand, rememberDemand}
