'use strict'

const {DRAW_BYTES, DRAW_PAGE_ROWS, drawSlot, readDrawRow} = require('./draw_pages')

// Low two bits encode visibility (bit 0) and base-ring membership (bit 1).
// Remaining bits address a row in its received page regardless of sparse slots.
class PackedCaptureDraws {
  constructor(pageCount, maximumRows, metrics) {
    this.views = new Array(pageCount)
    this.addresses = new Uint32Array(Math.min(pageCount * DRAW_PAGE_ROWS, maximumRows))
    this.records = []
    this.length = 0
    this.visibleCount = 0
    this.baseRingCount = 0
    this.metrics = metrics
    this.bytes = this.addresses.byteLength
  }

  addPage(index, view) {
    this.views[index] = view
    this.bytes += view.byteLength
  }

  addRow(page, offset, visible, baseRing = false) {
    const tag = (visible ? 1 : 0) | (baseRing ? 2 : 0)
    this.addresses[this.length++] = 4 * (page * DRAW_PAGE_ROWS + offset / DRAW_BYTES) + tag
    if (visible) ++this.visibleCount
    else if (baseRing) ++this.baseRingCount
  }

  retain() {
    const m = this.metrics
    m.packedCaptureRows += this.length
    m.packedCaptureBytes += this.bytes
    m.peakPackedCaptureBytes = Math.max(m.peakPackedCaptureBytes, m.packedCaptureBytes)
  }

  drawAt(index, visibleOnly = false, includeBaseRing = false) {
    const existing = this.records[index]
    if (existing || this.full) {
      if (!visibleOnly) return existing
      return existing && (existing.visible || includeBaseRing && existing.baseRing) ? existing : undefined
    }
    if (index < 0 || index >= this.length) return undefined
    if (!this.addresses) throw Error('Released capture drawing metadata')
    const taggedAddress = this.addresses[index]
    if (visibleOnly && !(taggedAddress & (includeBaseRing ? 3 : 1))) return undefined
    const address = taggedAddress >>> 2
    const view = this.views[Math.floor(address / DRAW_PAGE_ROWS)]
    const row = readDrawRow(view, (address % DRAW_PAGE_ROWS) * DRAW_BYTES, this.records[index - 1])
    this.records[index] = row
    ++this.metrics.decodedCaptureRows
    return row
  }

  slotAt(index) {
    if (index < 0 || index >= this.length) return undefined
    const cached = this.records[index]
    if (cached) return cached.slot
    if (!this.addresses) throw Error('Released capture drawing metadata')
    const address = this.addresses[index] >>> 2
    const view = this.views[Math.floor(address / DRAW_PAGE_ROWS)]
    return drawSlot(view, (address % DRAW_PAGE_ROWS) * DRAW_BYTES)
  }

  materialize() {
    if (!this.full) {
      for (let i = 0; i < this.length; ++i) this.drawAt(i)
      this.full = Object.freeze(this.records)
      this.clearPacking()
    }
    return this.full
  }

  release() {
    this.clearPacking()
    if (!this.full) this.records.length = 0
  }

  clearPacking() {
    this.metrics.packedCaptureBytes -= this.bytes
    this.bytes = 0
    this.views.length = 0
    this.addresses = null
  }
}

module.exports = {PackedCaptureDraws}
