'use strict'

// For a short, nearly vertical zoom, scale the previous *measured* texel
// error and intersect the new footprint with the geographic grid. This is
// only an encoded input hint. Never issue GPU work or settle from a guess.
function zoomFootprint(view, previous, radius, grid, target) {
  if (!previous || !previous.error || !radius || view.model || view.range <= 0 || view.range > 70000) return []
  const before = previous.camera, ratio = before.range / view.range
  if (ratio < 4 || ratio > 12 || before.width !== view.width || before.height !== view.height ||
      before.verticalFov !== view.verticalFov || Math.abs(view.latitude) > 80 ||
      Math.max(Math.abs(view.tilt), Math.abs(view.yaw), Math.abs(before.tilt)) > .05) return []
  const level = previous.level + Math.ceil(Math.log2(ratio * previous.error / target))
  if (level <= previous.level || level > grid.maximum_level) return []
  const rows = grid.level_zero_rows * 2 ** level, cols = grid.level_zero_columns * 2 ** level
  const half = Math.tan(view.verticalFov / 2) * view.range / radius * 180 / Math.PI
  const centerR = (90 - view.latitude) * rows / 180, centerC = (180 + view.longitude) * cols / 360
  const h = half * rows / 180, w = half * view.width / view.height / Math.cos(view.latitude * Math.PI / 180) * cols / 360
  const first = Math.floor(centerR - h), last = Math.floor(centerR + h)
  const left = Math.floor(centerC - w), right = Math.floor(centerC + w)
  if (first < 0 || last >= rows || right - left >= cols || (last - first + 1) * (right - left + 1) > 160) return []
  const tiles = []
  for (let row = first; row <= last; ++row) for (let x = left; x <= right; ++x) {
    const column = (x + cols) % cols
    tiles.push({level, row, column, key: level + '/' + row + '/' + column,
      distance: (x + .5 - centerC) ** 2 + (row + .5 - centerR) ** 2})
  }
  return tiles.sort((a, b) => a.distance - b.distance)
}

// One camera selection can publish several increasingly accurate terrain
// cuts. Carry their common requests across cuts, but never across views.
class ImageryStreamQueue {
  constructor(pipeline, source, work) {
    this.pipeline = pipeline
    this.source = source
    this.work = work
    this.pending = new Set()
    this.handles = new Map()
    this.disabled = false
  }

  detach() { this.current = null }

  get waiting() {
    if (this.current?.waiting.size) return true
    // Validate EOF after the last record, but do not hold a complete
    // measured view open for an unrelated tail from a previous estimate.
    for (const remaining of this.handles.values()) if (!remaining.size) return true
    return false
  }

  close() {
    this.detach()
    for (const h of this.handles.keys()) h.cancel()
  }

  attach(queue, resolve, failed, signal) {
    const p = this.pipeline, source = this.source, owner = p.sources.get(source)
    const current = this.current = {waiting: new Map(), queue, failed, signal}
    const tiles = [], requests = [], local = []
    for (const tile of queue) {
      if (this.pending.has(tile.key)) {
        current.waiting.set(tile.key, tile)
        continue
      }
      const spec = resolve(tile)
      if (this.disabled || owner.entries.has(spec.key) || !owner.transport.canBatch(spec.url)) local.push(tile)
      else { tiles.push(tile); requests.push(spec) }
    }
    // Leave small sets on the normal GET path. The pipeline may decline a
    // stream under input pressure without changing the precision target.
    if (tiles.length >= (this.handles.size ? 1 : 12) && tiles.length <= 512 &&
        this.handles.size < (tiles.length >= 12 ? 4 : 2)) {
      const remaining = new Set(tiles.map(t => t.key))
      const h = p.requestImageBatch(source, requests, (i, status) => {
        const key = tiles[i].key
        remaining.delete(key)
        this.pending.delete(key)
        const dest = this.current, tile = dest?.waiting.get(key)
        if (!tile) return
        dest.waiting.delete(key)
        if (status === 200) dest.queue.push(tile)
        else dest.failed(tile, status)
        dest.signal()
      })
      if (h) {
        for (const t of tiles) {
          this.pending.add(t.key)
          current.waiting.set(t.key, t)
        }
        this.handles.set(h, remaining)
        this.work.wait(h).then(lease => lease.release({cache: false}), () => {
          // A proxy can stop advertising the protocol while this page is
          // open. Retry only missing records using the ordinary GET path.
          if (this.work.cancelled) return
          this.disabled = true
          const dest = this.current
          for (const key of remaining) {
            this.pending.delete(key)
            const tile = dest?.waiting.get(key)
            if (tile) {
              dest.waiting.delete(key)
              dest.queue.push(tile)
            }
          }
        }).finally(() => {
          this.handles.delete(h)
          this.current?.signal()
        })
        queue.splice(0, queue.length, ...local)
        return current
      }
    }
    if (current.waiting.size) queue.splice(0, queue.length, ...queue.filter(t => !current.waiting.has(t.key)))
    return current
  }
}

module.exports = {ImageryStreamQueue, zoomFootprint}
