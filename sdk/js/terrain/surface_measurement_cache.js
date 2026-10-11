// Projection results may outlive their terrain frame. Retain numeric metadata,
// never a model (which owns vertex arrays and derived acceleration structures).
// The byte limit counts the numeric payload, not JavaScript object overhead.
class SurfaceMeasurementCache {
  constructor(maximumBytes = 32768 * 168, maximumViews = 3) {
    if (![maximumBytes, maximumViews].every(value => Number.isSafeInteger(value) && value >= 0)) {
      throw new Error('Invalid projection history capacity')
    }
    this.maximumBytes = maximumBytes
    this.maximumViews = maximumViews
    this.views = new Map()
    this.bytes = 0
    this.highWaterBytes = 0
  }

  get(signature) {
    const view = this.views.get(signature)
    if (!view) return null
    this.views.delete(signature); this.views.set(signature, view)
    return new Map(view.values)
  }

  delete(signature) {
    const view = this.views.get(signature)
    if (view) this.bytes -= view.bytes
    this.views.delete(signature)
  }

  remember(signature, measured, resources) {
    for (const value of measured.values()) {
      if ('model' in value) throw new Error('Projection history cannot own a terrain model')
    }
    this.delete(signature)
    // A bounded history can reuse still-live immutable content IDs across views.
    // Prune dead IDs without mutating maps already borrowed by active work.
    for (const [key, view] of this.views) {
      for (const [id, entry] of view.costs) {
        if (resources.has(id)) continue
        view.regions -= (view.values.get(id).regions || []).length
        view.values.delete(id); view.costs.delete(id)
        view.bytes -= entry; this.bytes -= entry
      }
      if (!view.values.size) this.delete(key)
    }
    const view = {values: new Map(), costs: new Map(), bytes: 0, regions: 0}
    for (const [id, value] of measured) {
      if (value.conservative || !resources.has(id)) continue
      const bytes = 64 + (value.hull || []).length * 16 + (value.regions || []).length * 168
      // A large exact view may be partly reusable. Caching is optional; omission
      // does not alter its active measurements, SSE or presentation precision.
      if (view.bytes + bytes > this.maximumBytes) continue
      // Keep the transport projection schema only, even if a caller attaches
      // temporary diagnostics or a view-dependent memo to its active result.
      view.values.set(id, {pixelsPerUv: value.pixelsPerUv, visible: value.visible,
        centerDistance: value.centerDistance, bounds: value.bounds, hull: value.hull,
        regions: value.regions, refinable: value.refinable})
      view.costs.set(id, bytes); view.bytes += bytes
      view.regions += (value.regions || []).length
    }
    while (this.views.size && (this.views.size >= this.maximumViews ||
        this.bytes + view.bytes > this.maximumBytes)) this.delete(this.views.keys().next().value)
    if (view.values.size && this.maximumViews > 0) {
      this.views.set(signature, view); this.bytes += view.bytes
      this.highWaterBytes = Math.max(this.highWaterBytes, this.bytes)
    }
  }

  clear() { this.views.clear(); this.bytes = 0 }

  stats() {
    let entries = 0, regions = 0
    this.views.forEach(view => {
      entries += view.values.size
      regions += view.regions
    })
    return {views: this.views.size, entries, regions, numericPayloadBytes: this.bytes,
      maximumNumericPayloadBytes: this.maximumBytes, highWaterNumericPayloadBytes: this.highWaterBytes}
  }
}

module.exports = {SurfaceMeasurementCache}
