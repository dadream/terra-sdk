// Future imagery destinations constrain speculative terrain growth, not the
// quality target or an admitted publication. Feasibility spends no credit;
// every real producer still obtains its own grant.
class TerrainDemand {
  constructor(ledger) {
    this.ledger = ledger
    this.blocked = false
    this.pauses = this.resumptions = 0
  }

  update(view, demand) {
    const before = this.blocked
    // A new camera/source must be able to select its first surface. Within the
    // same view, incomplete replacement planning cannot erase known pressure.
    if (view !== this.view) {this.view = view; this.blocked = false}
    if (demand) this.blocked = !this.ledger.canReserve(demand.bytes, [], demand.keep)
    if (!before && this.blocked) ++this.pauses
    if (before && !this.blocked) ++this.resumptions
    return this.blocked
  }

  stats() {return {blocked: this.blocked, pauses: this.pauses, resumptions: this.resumptions}}
}

module.exports = {TerrainDemand}
