// Shared admission for explicitly owned allocations. This measures SDK payload
// ownership, not browser/process memory or GPU driver residency. Wasm heap and
// borrowed JS views must not be added here as if they were new allocations.
class ResourceLedger {
  constructor(maximumBytes = 0) {
    this.maximumBytes = this.size(maximumBytes)
    this.bytes = 0
    this.highWaterBytes = 0
    this.revision = 0
    this.availabilityRevision = 0
    this.clock = 0
    this.leases = new Set()
    this.listeners = new Set()
  }

  size(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('Invalid resource byte size')
    return bytes
  }

  subscribe(callback) { this.listeners.add(callback); return () => this.listeners.delete(callback) }
  available() {
    ++this.revision; ++this.availabilityRevision
    // Wake consumers after the whole cache/admission mutation. Synchronous
    // observers could otherwise allocate between eviction and reservation.
    if (this.notificationPending || !this.listeners.size) return
    this.notificationPending = true
    Promise.resolve().then(() => {
      this.notificationPending = false
      this.listeners.forEach(callback => callback())
    })
  }
  setLimit(bytes) {
    const before = this.maximumBytes
    this.maximumBytes = this.size(bytes)
    if (bytes !== before) this.available()
  }

  // Plan every victim before evicting anything. Failed admission is atomic,
  // including local-cache victims required independently of the shared limit.
  makeRoom(bytes, victims = [], keep = []) {
    const selected = new Set(victims)
    let projected = this.bytes + bytes
    for (const lease of selected) {
      if (!this.leases.has(lease) || !lease.reclaimable || !lease.reclaimable()) return false
      projected -= lease.bytes
    }
    if (this.maximumBytes && projected > this.maximumBytes) {
      const candidates = Array.from(this.leases).filter(lease => !selected.has(lease) &&
        !keep.includes(lease) && lease.reclaimable && lease.reclaimable())
        .sort((a, b) => a.touched - b.touched)
      for (const lease of candidates) {
        selected.add(lease); projected -= lease.bytes
        if (projected <= this.maximumBytes) break
      }
    }
    if (this.maximumBytes && projected > this.maximumBytes) return false
    selected.forEach(lease => lease.reclaim())
    return true
  }

  reserve(owner, bytes, victims, keep) {
    bytes = this.size(bytes)
    if (!this.makeRoom(bytes, victims, keep)) return null
    return this.create(owner, bytes, 'reserved')
  }

  create(owner, bytes, phase) {
    const ledger = this
    const lease = {
      owner, bytes, phase, touched: ++this.clock,
      touch() { lease.touched = ++ledger.clock },
      mark(value) {
        if (!ledger.leases.has(lease)) return
        if (!['reserved', 'resident', 'retired'].includes(value)) throw new Error('Invalid resource phase')
        lease.phase = value; ++ledger.revision
      },
      resize(value, victims = [], keep = []) {
        value = ledger.size(value)
        if (!ledger.leases.has(lease)) return false
        const delta = value - lease.bytes
        if (delta >= 0 && !ledger.makeRoom(delta, victims, keep.concat(lease))) return false
        lease.bytes = value; ledger.bytes += delta
        ledger.highWaterBytes = Math.max(ledger.highWaterBytes, ledger.bytes)
        ++ledger.revision
        if (delta < 0) ledger.available()
        return true
      },
      split(value, nextPhase = lease.phase, nextOwner = lease.owner) {
        value = ledger.size(value)
        if (!['reserved', 'resident', 'retired'].includes(nextPhase)) throw new Error('Invalid resource phase')
        if (!ledger.leases.has(lease) || value > lease.bytes) throw new Error('Invalid resource transfer')
        lease.bytes -= value; ledger.bytes -= value
        return ledger.create(nextOwner, value, nextPhase)
      },
      release() {
        if (!ledger.leases.delete(lease)) return false
        ledger.bytes -= lease.bytes; lease.bytes = 0
        ledger.available()
        return true
      }
    }
    this.leases.add(lease); this.bytes += bytes
    this.highWaterBytes = Math.max(this.highWaterBytes, this.bytes)
    ++this.revision
    return lease
  }

  stats() {
    const owners = Object.create(null), totals = {reserved: 0, resident: 0, retired: 0}
    for (const lease of this.leases) {
      const owner = owners[lease.owner] || (owners[lease.owner] = {reserved: 0, resident: 0, retired: 0})
      owner[lease.phase] += lease.bytes; totals[lease.phase] += lease.bytes
    }
    return {maximumBytes: this.maximumBytes, bytes: this.bytes, highWaterBytes: this.highWaterBytes,
      overBudgetBytes: this.maximumBytes ? Math.max(0, this.bytes - this.maximumBytes) : 0,
      reservedBytes: totals.reserved, residentBytes: totals.resident, retiredBytes: totals.retired, owners}
  }
}

module.exports = { ResourceLedger }
