'use strict'

// Phase 1 ownership prototype. validateCut is the topology owner's complete
// closure check. Upload completion and physical retirement are separate receipts.
class ClosedCutPool {
  constructor({maximumBytes, validateCut, publish}) {
    if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1 ||
        typeof validateCut !== 'function' || typeof publish !== 'function') throw Error('Invalid closed-cut pool')
    this.maximumBytes = maximumBytes; this.validateCut = validateCut; this.submit = publish
    this.entries = new Map(); this.serial = 0; this.display = null; this.stage = null
    this.target = null; this.destroyed = false
  }

  cut(value) {
    if (!value || typeof value.id !== 'string' || !value.id || !Array.isArray(value.resources) ||
        !this.validateCut(value)) throw Error('Cut is not a complete closed surface')
    const seen = new Set()
    const resources = value.resources.map(resource => {
      if (!resource || typeof resource.key !== 'string' || seen.has(resource.key) ||
          !Number.isSafeInteger(resource.bytes) || resource.bytes < 1) throw Error('Invalid cut resource')
      const previous = this.entries.get(resource.key)
      if (previous && previous.bytes !== resource.bytes) throw Error('Resource content identity changed without a new key')
      seen.add(resource.key); return Object.freeze({key: resource.key, bytes: resource.bytes})
    })
    return Object.freeze({...value, resources: Object.freeze(resources)})
  }

  unionBytes(...cuts) {
    const required = new Map()
    for (const entry of this.entries.values())
      if ([...entry.pins.keys()].some(reason => reason.startsWith('external:'))) required.set(entry.key, entry.bytes)
    for (const cut of cuts) if (cut) for (const resource of cut.resources) {
      if (required.has(resource.key) && required.get(resource.key) !== resource.bytes) throw Error('Conflicting resource sizes')
      required.set(resource.key, resource.bytes)
    }
    return [...required.values()].reduce((sum, bytes) => sum + bytes, 0)
  }

  begin(value, bridgeValue) {
    if (this.destroyed) throw Error('Pool is destroyed')
    const target = this.cut(value), requiredBytes = this.unionBytes(this.display, target)
    let first = target
    if (requiredBytes > this.maximumBytes) {
      if (!bridgeValue) return {status: 'needs-bridge', requiredBytes}
      const bridge = this.cut(bridgeValue)
      if (this.unionBytes(this.display, bridge) > this.maximumBytes ||
          this.unionBytes(bridge, target) > this.maximumBytes)
        return {status: 'needs-capacity', requiredBytes}
      first = bridge
    }
    this.cancel()
    this.target = target; this.stage = {cut: first, admitted: false}
    return this.progress()
  }

  changePin(entry, reason, delta) {
    const next = (entry.pins.get(reason) || 0) + delta
    if (next < 0) throw Error('Pin reference underflow')
    if (next) entry.pins.set(reason, next); else entry.pins.delete(reason)
  }
  pin(key, reason) {
    const entry = this.entries.get(key)
    if (!entry || entry.state === 'retiring' || this.destroyed) throw Error('Cannot pin unavailable resource')
    this.changePin(entry, 'external:' + reason, 1)
  }
  unpin(key, reason) {
    const entry = this.entries.get(key)
    if (!entry) throw Error('Unknown pinned resource')
    this.changePin(entry, 'external:' + reason, -1)
  }

  progress() {
    if (!this.stage) return {status: this.destroyed ? 'destroyed' : 'idle'}
    const {cut} = this.stage
    if (!this.stage.admitted) {
      const wanted = new Set(cut.resources.map(resource => resource.key))
      const missingBytes = cut.resources.reduce((sum, resource) => sum + (this.entries.has(resource.key) ? 0 : resource.bytes), 0)
      if (this.bytes() + missingBytes > this.maximumBytes) {
        for (const entry of this.entries.values()) if (!wanted.has(entry.key) && !entry.pins.size) this.retire(entry)
        if (this.bytes() + missingBytes > this.maximumBytes) return {status: 'retirement-pending'}
      }
      if (cut.resources.some(resource => {
        const entry = this.entries.get(resource.key)
        return entry && entry.state === 'retiring'
      }))
        return {status: 'retirement-pending'}
      for (const resource of cut.resources) {
        let entry = this.entries.get(resource.key)
        if (!entry) {
          entry = {...resource, id: ++this.serial, state: 'reserved', started: false, pins: new Map()}
          this.entries.set(entry.key, entry)
        }
        entry.retireRequested = false
        this.changePin(entry, 'stage', 1)
      }
      this.stage.admitted = true
    }
    if (cut.resources.some(resource => this.entries.get(resource.key).failed)) return {status: 'upload-failed'}
    return {status: cut.resources.every(resource => this.entries.get(resource.key).state === 'resident') ? 'ready' : 'upload-pending'}
  }

  pending() {
    return [...this.entries.values()].filter(entry => entry.state === 'reserved' && !entry.started && !entry.failed)
      .map(({key, id, bytes}) => ({key, id, bytes}))
  }
  entry(ticket) {
    const entry = this.entries.get(ticket.key)
    if (!entry || entry.id !== ticket.id) throw Error('Stale resource receipt')
    return entry
  }
  start(ticket) {
    const entry = this.entry(ticket)
    if (entry.state !== 'reserved' || entry.started) throw Error('Upload already started')
    entry.started = true
  }
  complete(ticket) {
    const entry = this.entry(ticket)
    if (entry.state !== 'reserved' || !entry.started) throw Error('Upload has no physical task')
    entry.state = 'resident'
    if (this.destroyed || entry.retireRequested) this.retire(entry)
  }
  fail(ticket) {
    const entry = this.entry(ticket)
    if (entry.state !== 'reserved' || !entry.started) throw Error('Upload has no physical task')
    // Called only after the failed upload has released its native handles.
    entry.started = false; entry.failed = true
    if (!entry.pins.size || this.destroyed) this.entries.delete(entry.key)
  }
  retry(ticket) {
    const entry = this.entry(ticket)
    if (!entry.failed || entry.started || this.destroyed) throw Error('Resource is not retryable')
    entry.failed = false
  }

  publish() {
    if (this.progress().status !== 'ready') return false
    const next = this.stage.cut
    // A failed/context-lost submission cannot release the displayed cut.
    if (!this.submit(next, this.display)) return false
    for (const resource of next.resources) this.changePin(this.entries.get(resource.key), 'display', 1)
    if (this.display) for (const resource of this.display.resources) this.changePin(this.entries.get(resource.key), 'display', -1)
    for (const resource of next.resources) this.changePin(this.entries.get(resource.key), 'stage', -1)
    this.display = next; this.stage = null
    if (next !== this.target) this.stage = {cut: this.target, admitted: false}
    else this.target = null
    return true
  }

  cancel() {
    if (this.stage && this.stage.admitted) for (const resource of this.stage.cut.resources) {
      const entry = this.entries.get(resource.key)
      this.changePin(entry, 'stage', -1)
      // Queued work is cancellable; a started upload remains charged until it
      // completes, and can satisfy a later cut with the same content key.
      if (!entry.pins.size && entry.state === 'reserved' && !entry.started) this.entries.delete(entry.key)
    }
    this.stage = this.target = null
  }
  retire(entry) {
    if (entry.pins.size) throw Error('Cannot retire pinned resource')
    if (entry.state === 'reserved') {
      if (entry.started) entry.retireRequested = true
      else this.entries.delete(entry.key)
    } else entry.state = 'retiring'
  }
  retiring() {
    return [...this.entries.values()].filter(entry => entry.state === 'retiring').map(({key,id,bytes}) => ({key,id,bytes}))
  }
  release(ticket) {
    const entry = this.entry(ticket)
    if (entry.state !== 'retiring') throw Error('Physical retirement has not been requested')
    this.entries.delete(entry.key)
  }
  bytes() { return [...this.entries.values()].reduce((sum, entry) => sum + entry.bytes, 0) }
  destroy() {
    this.cancel(); this.destroyed = true; this.display = null
    for (const entry of this.entries.values()) { entry.pins.clear(); this.retire(entry) }
  }
  get drained() { return this.destroyed && this.entries.size === 0 }
}

module.exports = {ClosedCutPool}
