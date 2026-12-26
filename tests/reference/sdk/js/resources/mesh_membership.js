// Draw identity is immutable after its geometry keys have been assigned.
// Capture only scalar membership; residency and upload receipts stay live.
class MeshMembership {
  constructor() {
    this.entries = new WeakMap()
    this.empty = new Set()
  }

  read(draws) {
    if (!draws || !draws.length) return this.empty
    const captured = this.entries.get(draws)
    if (captured) return captured
    const keys = new Set()
    let complete = true
    for (const draw of draws) {
      const key = draw.geometryKey
      if (key) keys.add(key)
      else complete = false
    }
    // enqueueGeometry can still be assigning the keys of this same array.
    // An incomplete membership must never become a permanent ready snapshot.
    if (complete) this.entries.set(draws, keys)
    return keys
  }

  clear() { this.entries = new WeakMap() }
}

module.exports = {MeshMembership}
