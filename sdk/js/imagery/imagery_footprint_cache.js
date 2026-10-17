const {textureKeyString: key} = require('../core/terra_globe_common')

// Optional numeric footprint plans, never terrain/image owners. A plan can be
// reused only while its immutable inputs and every observed decision agree.
// Readiness outside those decisions cannot change that mesh's footprint; its
// goals still participate in the global presentation cut on every invocation.
class ImageryFootprintCache {
  constructor(ledger) {
    this.ledger = ledger
    this.entries = new Map()
    this.ids = new WeakMap()
    this.serial = 0
    this.bytes = 0
    this.maximumBytes = 1024 * 1024
    this.reusedMeshes = this.builtMeshes = this.reclaims = this.fundingRefusals = 0
  }

  id(object) {
    if (!this.ids.has(object)) this.ids.set(object, ++this.serial)
    return this.ids.get(object)
  }

  stamp(kind, value) {
    return kind === 'measurement' ? this.id(value) : kind === 'fallback' ? key(value) : value
  }

  fund(entry, bytes) {
    const total = this.bytes + bytes
    // A disposable optimization must not reclaim terrain, images or producer
    // credit. Real owners may reclaim this cache at any later admission.
    if (total > this.maximumBytes || this.ledger.maximumBytes &&
        this.ledger.bytes + bytes > this.ledger.maximumBytes) { ++this.fundingRefusals; return false }
    if (this.lease) {
      if (!this.lease.resize(total)) return false
    } else {
      const lease = this.ledger.reserveDisposable('imagery-footprints', total,
        () => { ++this.reclaims; this.clear() })
      if (!lease) return false
      this.lease = lease
    }
    this.bytes = total
    entry.bytes += bytes
    return true
  }

  release(entry) {
    this.bytes -= entry.bytes
    entry.bytes = 0
    if (!this.bytes) {
      if (this.lease) this.lease.release()
      this.lease = null
    } else this.lease.resize(this.bytes)
  }

  clear() {
    this.entries.clear()
    this.bytes = 0
    if (this.lease) this.lease.release()
    this.lease = null
    this.scope = null
  }

  stats() {
    return {reusedMeshes:this.reusedMeshes, builtMeshes:this.builtMeshes,
      reclaims:this.reclaims, fundingRefusals:this.fundingRefusals,
      accountedBytes:this.bytes, maximumBytes:this.maximumBytes, meshes:this.entries.size}
  }

  collect(draws, context, read, build, emit) {
    // Container copies and other meshes changing membership are not a view
    // change. Each entry checks its actual input identities/order and reads.
    const scope = context
    if (scope !== this.scope) { this.clear(); this.scope = scope }
    const groups = new Map(), plans = new Map()
    draws.forEach((draw, index) => {
      if (!groups.has(draw.geometryKey)) groups.set(draw.geometryKey, [])
      groups.get(draw.geometryKey).push(index)
    })
    for (const [id, entry] of this.entries) if (!groups.has(id)) {
      this.entries.delete(id); this.release(entry)
    }
    for (const [id, indices] of groups) {
      const signature = indices.map(index => {
        const draw = draws[index]
        return [index, this.id(draw), key(draw.sourceTexture || draw.texture),
          key(draw.texture), !!draw.imageryCapacityCoarsened].join(':')
      }).join('|')
      let entry = this.entries.get(id)
      if (entry && (entry.signature !== signature || entry.dependencies.some(d =>
          !Object.is(d.stamp, this.stamp(d.kind, read(d.kind, d.arg, d.level)))))) {
        this.entries.delete(id); this.release(entry); entry = null
      }
      if (entry) { ++this.reusedMeshes; plans.set(id, {rows:entry.rows, cursor:0}); continue }
      ++this.builtMeshes
      entry = {signature, dependencies:[], bytes:0}
      let caching = this.fund(entry, 64 + signature.length * 2 + String(id).length * 2)
      const probe = (kind, arg, level) => {
        const value = read(kind, arg, level)
        if (caching) {
          const stamp = this.stamp(kind, value)
          const bytes = 64 + (typeof arg === 'string' ? arg.length * 2 : 0) +
            (typeof stamp === 'string' ? stamp.length * 2 : 0)
          if (this.fund(entry, bytes)) entry.dependencies.push({kind, arg, level, stamp})
          else { this.release(entry); entry.dependencies = []; caching = false }
        }
        return value
      }
      try {
        const rows = build(indices, probe)
        if (caching && this.fund(entry, rows.length * Float64Array.BYTES_PER_ELEMENT)) {
          entry.rows = new Float64Array(rows)
          this.entries.set(id, entry)
          plans.set(id, {rows:entry.rows, cursor:0})
        } else {
          if (caching) this.release(entry)
          plans.set(id, {rows, cursor:0})
        }
      } catch (error) { if (entry.bytes) this.release(entry); throw error }
    }
    // Grouping work must not change draw order. Each row starts with its input
    // index, followed by tile L/M/R/C and the three source UV transform values.
    draws.forEach((draw, index) => {
      const plan = plans.get(draw.geometryKey)
      while (plan.cursor < plan.rows.length && plan.rows[plan.cursor] === index) {
        emit(plan.rows, plan.cursor)
        plan.cursor += 8
      }
    })
  }
}

module.exports = {ImageryFootprintCache}
