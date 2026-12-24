'use strict'

const {TerrainWork} = require('./terrain_navigation')
const {groundEnvelope} = require('./ground_envelope')
const count = 9, half = 4, rad = Math.PI / 180
const wrap = x => ((x + 180) % 360 + 360) % 360 - 180

class GroundGrid {
  constructor(scene) { this.scene = scene; this.work = null; this.pending = null; this.grid = null; this.serial = 0 }
  cancel(clear = true) { ++this.serial; if (this.work) this.work.cancel(); if (clear) this.grid = null }
  describe(reference, longitude, latitude, sample) {
    const {manifest} = this.scene, draw = this.scene.capturedDraw(reference, sample.slot)
    const value = {datasetId:manifest.datasetId, contentRevision:manifest.contentRevision, longitude, latitude,
      status:'approximate', heightMeters:sample.heightMeters, maximumMeters:draw.maximum, minimumMeters:draw.minimum,
      dataLevel:draw.dataLevel, geometryLevel:draw.level, sampleSpacingMeters:draw.sampleSpacingMeters, revision:reference.revision}
    value.envelope = groundEnvelope(manifest, [longitude, latitude], value)
    return value
  }
  async query(lon, lat, {signal} = {}) {
    const scene = this.scene, capture = scene.groundCapture()
    if (!capture || scene.closed)
      return {status:'pending', heightMeters:null, envelope:groundEnvelope(scene.manifest, [lon, lat])}
    const reference = capture.retain()
    let cancel
    try {
      const job = scene.pipeline.core.queryHeight(reference, lon, lat)
      cancel = () => job.cancel()
      if (signal) { signal.addEventListener('abort', cancel); if (signal.aborted) cancel() }
      const sample = await job.promise
      return sample ? this.describe(reference, lon, lat, sample) : {status:'unavailable', heightMeters:null}
    } finally {
      if (signal && cancel) signal.removeEventListener('abort', cancel)
      reference.release()
    }
  }
  update(camera) {
    this.cancel(false)
    if (!this.scene.manifest.radius || camera.range > 50000 || this.scene.closed) { this.grid = null; return }
    const serial = this.serial, work = this.work = new TerrainWork(), scene = this.scene
    const cut = scene.pipeline.displayedCut
    if (!cut) return
    const reference = cut.spec.groundCapture.retain(), radius = scene.manifest.radius
    const step = Math.max(2, Math.min(1000, Math.max(100, camera.range) / 16)) / (radius * rad)
    const dx = step / Math.max(.02, Math.cos(camera.latitude * rad))
    const grid = {lon: camera.longitude, lat: camera.latitude, dx, dy: step, revision: reference.revision,
      values: new Float64Array(count * count).fill(NaN), ceilings: new Float64Array(count * count).fill(NaN)}
    const job = (async () => {
      try {
        for (let i = 0; i < grid.values.length; ++i) {
          work.check()
          const lon = wrap(grid.lon + (i % count - half) * dx), lat = grid.lat + (Math.floor(i / count) - half) * step
          if (Math.abs(lat) > 90) continue
          const sample = await work.wait(scene.pipeline.core.queryHeight(reference, lon, lat))
          if (!sample) continue
          grid.values[i] = sample.heightMeters
          const bounds = this.describe(reference, lon, lat, sample).envelope
          if (bounds.status === 'bounded') grid.ceilings[i] = bounds.upperMeters
        }
        if (serial === this.serial && !scene.closed) this.grid = grid
      } catch (error) { if (error.name !== 'AbortError' && !scene.closed) scene.onState({phase: 'ground-limited', error}) }
      finally { reference.release(); if (this.work === work) this.work = null }
    })()
    this.pending = Promise.all([this.pending, job]).then(() => {})
  }
  sample(lon, lat) {
    const g = this.grid
    if (!g) return null
    const x = half + wrap(lon - g.lon) / g.dx, y = half + (lat - g.lat) / g.dy
    if (x < 0 || x > count - 1 || y < 0 || y > count - 1) return null
    const i = Math.min(Math.floor(x), count - 2), j = Math.min(Math.floor(y), count - 2), k = j * count + i
    const fx = x - i, fy = y - j
    const height = (1-fy)*((1-fx)*g.values[k]+fx*g.values[k+1])+fy*((1-fx)*g.values[k+count]+fx*g.values[k+count+1])
    if (!Number.isFinite(height)) return null
    // Interior interpolation supports grabbing only. A bound established at a
    // particular grid point is used for clearance only at that very point.
    const index = Math.round(y) * count + Math.round(x), exact = Math.abs(x-Math.round(x))<1e-9 && Math.abs(y-Math.round(y))<1e-9
    return {heightMeters: height, revision: g.revision, upperMeters: exact && Number.isFinite(g.ceilings[index]) ? g.ceilings[index] : null}
  }
  async destroy() { this.cancel(); await this.pending }
}
module.exports = {GroundGrid}
