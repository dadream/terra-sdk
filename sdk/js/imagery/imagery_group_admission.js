// Unstarted destinations belong to the group, not the request queue. Once a
// producer takes a reservation, only its actual completion may release it.
class ImageryGroupAdmission {
  constructor(cache) {
    this.cache = cache
    this.pending = new Map()
  }

  admit(children, bytes, failed) {
    const requests = []
    let missing = false
    for (const [key] of children) {
      if (failed.has(key)) continue
      const entry = this.cache.entries.get(key) || this.cache.reservations.get(key)
      missing = missing || !entry
      requests.push([key, entry ? entry.byteSize : bytes])
    }
    if (!missing) return true
    const batch = this.cache.reserveBatch(requests, 0, this.cache.owner)
    if (!batch) return false
    for (const [key] of requests) {
      const reservation = batch.take(key)
      if (reservation) this.pending.set(key, reservation)
    }
    batch.release()
    batch.credit.release()
    return true
  }

  take(key) {
    const reservation = this.pending.get(key)
    this.pending.delete(key)
    return reservation
  }

  retain(wanted, queued) {
    for (const [key, reservation] of this.pending) {
      if (wanted.has(key)) continue
      queued.delete(key)
      reservation.cancel()
      this.pending.delete(key)
    }
  }
}

module.exports = { ImageryGroupAdmission }
