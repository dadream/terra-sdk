'use strict'

// Reuse a measured result only for identical shader inputs, ordered draws and
// live buffer identities in the same GL epoch. A slot labels four output cells.
const cacheKey = Symbol('visible imagery demand')
const rowLength = 12
function projection(scene, rows, slots) {
  const p = scene.frame, gl = scene.pipeline.renderHAL
  return [rows, slots, gl.epoch, scene.view.width, scene.view.height, scene.adapter.source.tile_size,
    p.logDepth, ...p.projection, ...p.eyeOrigin]
}

function* geometryMatches(scene, plan, slots, buffer, write, current) {
  const rows = plan.resolved, header = projection(scene, rows.length, slots)
  const length = header.length + rows.length * rowLength
  if (buffer.byteLength !== 8 * length + 16 * slots) return null
  const stored = new Float64Array(buffer, 0, length)
  for (let i = 0; i < header.length; ++i) {
    if (write) stored[i] = header[i]
    else if (stored[i] !== header[i]) return null
  }
  const row = new Float64Array(rowLength)
  for (let i = 0; i < rows.length; ++i) {
    if (i % 32 === 0) { current(); if (i) yield }
    const d = rows[i]
    row[0] = d.positions.id; row[1] = d.uv.id; row[2] = d.cell.id; row[3] = d.indices.id
    row[4] = d.slot; row[5] = d.count; row[6] = d.shaded ? 1 : 0; row[7] = d.visible ? 1 : 0
    row[8] = d.cellType === 'uint8' ? 1 : 0
    row[9] = d.anchorOrigin[0]; row[10] = d.anchorOrigin[1]; row[11] = d.anchorOrigin[2]
    const offset = header.length + i * rowLength
    if (write) stored.set(row, offset)
    else for (let k = 0; k < rowLength; ++k) if (stored[offset + k] !== row[k]) return null
  }
  current()
  return new Float32Array(buffer, 8 * length, slots * 4)
}

async function reuseDemand(scene, plan, slots, work, current) {
  const pool = scene.pipeline
  const handle = pool.borrowPreparedBytes && pool.borrowPreparedBytes(scene.images, cacheKey)
  if (!handle) return null
  const lease = await work.wait(handle)
  let retained = false
  try {
    const errors = await work.wait(scene.tasks.runBackground(geometryMatches(scene, plan, slots, lease.data, false, current)))
    current()
    if (!errors) return null
    retained = true
    pool.surfaceMetrics.imageryFeedbackCacheHits = (pool.surfaceMetrics.imageryFeedbackCacheHits || 0) + 1
    return {errors, release: lease.release}
  } finally { if (!retained) lease.release() }
}

async function rememberDemand(scene, plan, slots, errors, work, current) {
  const pool = scene.pipeline
  if (!pool.cachePreparedBytes) return
  const size = (projection(scene, plan.resolved.length, slots).length + plan.resolved.length * rowLength) * 8 + errors.byteLength
  if (pool.inputBytes() + size > pool.inputCapacity()) return
  pool.surfaceWorkBytes += size; pool.observeBytes()
  pool.surfaceMetrics.peakSurfaceWorkBytes = Math.max(pool.surfaceMetrics.peakSurfaceWorkBytes || 0, pool.surfaceWorkBytes)
  let buffer
  try {
    try { buffer = new ArrayBuffer(size) } catch (error) {
      if (error instanceof RangeError) return
      throw error
    }
    const target = await work.wait(scene.tasks.runBackground(geometryMatches(scene, plan, slots, buffer, true, current)))
    current(); target.set(errors)
  } finally { pool.surfaceWorkBytes -= size; pool.wake() }
  pool.cachePreparedBytes(scene.images, cacheKey, buffer)
}

module.exports = {reuseDemand, rememberDemand}
