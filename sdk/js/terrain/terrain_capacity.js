// Admission failure describes a physical byte deficit after reclaimable owners
// have been considered. A smaller CBDAM cut can release native, host and GPU
// geometry, while keeping the old display until a complete replacement exists.
class TerrainCapacity {
  constructor(preferred, minimum, ledger) {
    this.preferred = this.bytes = preferred
    this.minimum = minimum
    this.ledger = ledger
    this.reductions = this.restorations = 0
  }

  refuse(shortfall, view, selectedBytes = this.bytes) {
    if (!Number.isSafeInteger(shortfall) || shortfall <= 0) return false
    const next = Math.max(this.minimum, Math.min(this.bytes, selectedBytes || this.bytes) - Math.ceil(shortfall / 3))
    if (next >= this.bytes) return false
    this.bytes = next; this.refusedView = view; ++this.reductions
    return true
  }

  select(view) {
    // Do not oscillate as our own coarsening returns its bytes. Reopen the
    // preferred cut only for a new view with room for a full three-owner mesh
    // generation. Actual heights and every production group still need grants.
    const available = this.ledger.maximumBytes - this.ledger.bytes
    if (this.bytes < this.preferred && view !== this.refusedView &&
        (!this.ledger.maximumBytes || available >= 3 * this.preferred)) {
      this.bytes = this.preferred; ++this.restorations
    }
    return this.bytes
  }

  stats() {return {workingMeshBytes: this.bytes, preferredMeshBytes: this.preferred,
    reductions: this.reductions, restorations: this.restorations}}
}

module.exports = {TerrainCapacity}
