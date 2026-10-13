const {invariant} = require('../../sdk/js/core/terra_globe_common')

// Projection regions dominate oblique-view messages. Transfer their numeric
// payload once instead of asking structured clone to walk every nested triangle,
// UV bound and projective matrix. Float64 preserves the planner's exact inputs;
// this is a transport layout, not quantization or another measurement model.
const REGION_WIDTH = 22

function packMeasurements(measurements) {
  const count = measurements.reduce((n, m) => n + (m.regions ? m.regions.length : 0), 0)
  const data = new Float64Array(count * REGION_WIDTH)
  let offset = 0
  const entries = measurements.map(measured => {
    const entry = Object.assign({}, measured)
    if (!measured.regions) return entry
    entry.regions = [offset / REGION_WIDTH, measured.regions.length]
    for (const region of measured.regions) {
      const flags = Number(Boolean(region.projection)) | Number(Boolean(region.triangle)) << 1 |
        Number(region.numeratorBound !== undefined) << 2
      const uv = region.uv
      data[offset] = flags
      data[offset + 1] = uv.minimumU; data[offset + 2] = uv.minimumV
      data[offset + 3] = uv.maximumU; data[offset + 4] = uv.maximumV
      data[offset + 5] = region.pixelsPerUv
      if (flags & 1) {
        invariant(region.projection.length === 9, 'Invalid projection transport matrix')
        data.set(region.projection, offset + 6)
      }
      if (flags & 2) {
        invariant(region.triangle.length === 3 && region.triangle.every(p => p.length === 2),
          'Invalid projection transport triangle')
        for (let i = 0; i < 3; ++i) data.set(region.triangle[i], offset + 15 + i * 2)
      }
      if (flags & 4) data[offset + 21] = region.numeratorBound
      offset += REGION_WIDTH
    }
    return entry
  })
  return {entries, data}
}

function unpackMeasurements(packet) {
  invariant(packet && Array.isArray(packet.entries) && packet.data instanceof Float64Array &&
    packet.data.length % REGION_WIDTH === 0, 'Invalid measurement transport')
  const data = packet.data
  let next = 0
  const measurements = packet.entries.map(entry => {
    const measured = Object.assign({}, entry)
    if (!entry.regions) return measured
    const [first, count] = entry.regions
    invariant(entry.regions.length === 2 && Number.isSafeInteger(first) && first === next &&
      Number.isSafeInteger(count) && count >= 0 && first + count <= data.length / REGION_WIDTH,
    'Invalid measurement transport span')
    next += count
    measured.regions = new Array(count)
    for (let i = 0; i < count; ++i) {
      const offset = (first + i) * REGION_WIDTH, flags = data[offset]
      invariant(Number.isInteger(flags) && flags >= 0 && flags <= 7, 'Invalid measurement transport flags')
      const region = {uv: {minimumU: data[offset + 1], minimumV: data[offset + 2],
        maximumU: data[offset + 3], maximumV: data[offset + 4]}, pixelsPerUv: data[offset + 5]}
      if (flags & 1) region.projection = Array.from(data.subarray(offset + 6, offset + 15))
      if (flags & 2) region.triangle = [[data[offset + 15], data[offset + 16]],
        [data[offset + 17], data[offset + 18]], [data[offset + 19], data[offset + 20]]]
      if (flags & 4) region.numeratorBound = data[offset + 21]
      measured.regions[i] = region
    }
    return measured
  })
  invariant(next * REGION_WIDTH === data.length, 'Unclaimed measurement transport regions')
  return measurements
}

// Region vectors are immutable Worker outputs. Consecutive partial/full
// snapshots may share them, even when their per-mesh metadata has changed.
// Keep only IDs in the producer's frame pair or its emitted immutable snapshot.
class MeasurementSender {
  constructor() { this.sequence = 0; this.regions = new Map() }
  clear() { this.regions.clear() }

  prepare(measurements, retainedIds) {
    const sequence = this.sequence + 1, keep = new Set(retainedIds), next = new Map()
    this.regions.forEach((value, id) => { if (keep.has(id)) next.set(id, value) })
    const ids = new Set()
    const entries = measurements.map(measured => {
      const id = measured.resourceId
      invariant(Number.isSafeInteger(id) && id > 0 && !ids.has(id),
        'Invalid measurement resource identity')
      ids.add(id)
      const entry = Object.assign({}, measured), previous = this.regions.get(id)
      if (!measured.regions) { next.delete(id); return entry }
      if (previous && previous.value === measured.regions) {
        delete entry.regions
        entry.regionRevision = previous.revision
        next.set(id, previous)
      } else {
        entry.regionRevision = sequence
        next.set(id, {revision: sequence, value: measured.regions})
      }
      return entry
    })
    const packet = Object.assign(packMeasurements(entries), {sequence, keep: Array.from(next.keys())})
    // A failed postMessage must not teach the next packet an unsent reference.
    return {packet, commit: () => {
      invariant(this.sequence + 1 === sequence, 'Stale measurement transmission')
      this.sequence = sequence; this.regions = next
    }}
  }
}

class MeasurementReceiver {
  constructor() {
    this.sequence = 0; this.regions = new Map()
    this.snapshots = 0; this.numericBytes = 0; this.reusedRegions = 0
  }
  clear() { this.regions.clear() }
  stats() {
    return {snapshots: this.snapshots, numericBytes: this.numericBytes, reusedRegions: this.reusedRegions,
      cachedMeshes: this.regions.size,
      cachedRegions: Array.from(this.regions.values()).reduce((n, entry) => n + entry.value.length, 0)}
  }

  receive(packet) {
    invariant(packet && packet.sequence === this.sequence + 1 && Array.isArray(packet.keep),
      'Invalid measurement sequence')
    const keep = new Set(packet.keep), next = new Map(), ids = new Set()
    invariant(keep.size === packet.keep.length && packet.keep.every(id => Number.isSafeInteger(id) && id > 0),
      'Invalid retained measurement identities')
    this.regions.forEach((value, id) => { if (keep.has(id)) next.set(id, value) })
    const measurements = unpackMeasurements(packet)
    let reused = 0
    for (const measured of measurements) {
      const id = measured.resourceId, revision = measured.regionRevision
      invariant(Number.isSafeInteger(id) && id > 0 && !ids.has(id), 'Invalid measurement resource identity')
      ids.add(id)
      if (revision === undefined) {
        invariant(!measured.regions && !keep.has(id), 'Unversioned measurement regions')
        next.delete(id)
      } else {
        invariant(Number.isSafeInteger(revision) && revision > 0 && revision <= packet.sequence && keep.has(id),
          'Invalid measurement revision')
        if (revision === packet.sequence) {
          invariant(Array.isArray(measured.regions), 'Missing new measurement regions')
          next.set(id, {revision, value: measured.regions})
        } else {
          const previous = this.regions.get(id)
          invariant(!measured.regions && previous && previous.revision === revision,
            'Unknown measurement reference')
          measured.regions = previous.value
          reused += previous.value.length
        }
        delete measured.regionRevision
      }
    }
    invariant(next.size === keep.size, 'Unknown retained measurement identity')
    // Reject a corrupt packet without partly replacing the last valid snapshot.
    this.sequence = packet.sequence; this.regions = next
    ++this.snapshots; this.numericBytes += packet.data.byteLength; this.reusedRegions += reused
    return measurements
  }
}

module.exports = {packMeasurements, unpackMeasurements, MeasurementSender, MeasurementReceiver}
