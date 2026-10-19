const {invariant} = require('../../sdk/js/core/terra_globe_common')

// Projection regions dominate oblique-view messages. Transfer their numeric
// payload once instead of asking structured clone to walk every nested triangle,
// UV bound and projective matrix. Float64 preserves the planner's exact inputs;
// this is a transport layout, not quantization or another measurement model.
const REGION_BYTES = 176

// The same field schema as imagery region v4: 21 Float64 values followed by
// UInt32 presence/domain. Treat the composite wire as bytes, not NaN-shaped
// Float64 metadata; buffer transfer preserves every provenance bit.
function packMeasurements(measurements) {
  const count = measurements.reduce((n,m) => n + (m.regions ? m.regions.length : 0), 0)
  const data = new Uint8Array(count * REGION_BYTES), view = new DataView(data.buffer)
  let offset = 0
  const entries = measurements.map(measured => {
    const entry = Object.assign({}, measured)
    if (!measured.regions) return entry
    entry.regions = [offset / REGION_BYTES, measured.regions.length]
    for (const region of measured.regions) {
      const flags = Number(Boolean(region.projection)) | Number(Boolean(region.triangle)) << 1 |
        Number(region.numeratorBound !== undefined) << 2
      const uv = region.uv
      view.setFloat64(offset,uv.minimumU,true); view.setFloat64(offset+8,uv.minimumV,true)
      view.setFloat64(offset+16,uv.maximumU,true); view.setFloat64(offset+24,uv.maximumV,true)
      view.setFloat64(offset+32,region.pixelsPerUv,true)
      if (flags & 1) {
        invariant(region.projection.length === 9, 'Invalid projection transport matrix')
        for (let i=0;i<9;++i) view.setFloat64(offset+40+i*8,region.projection[i],true)
      }
      if (flags & 2) {
        invariant(region.triangle.length === 3 && region.triangle.every(p => p.length === 2),
          'Invalid projection transport triangle')
        for (let i=0;i<3;++i) for (let axis=0;axis<2;++axis)
          view.setFloat64(offset+112+i*16+axis*8,region.triangle[i][axis],true)
      }
      view.setFloat64(offset+160,flags & 4 ? region.numeratorBound : -1,true)
      const domain = region.domain === undefined ? 0xffffffff : region.domain
      invariant(Number.isInteger(domain) && domain >= 0 && domain <= 0xffffffff, 'Invalid measurement domain')
      view.setUint32(offset+168,flags,true); view.setUint32(offset+172,domain,true)
      offset += REGION_BYTES
    }
    return entry
  })
  return {entries,data}
}

function unpackMeasurements(packet) {
  invariant(packet && Array.isArray(packet.entries) && packet.data instanceof Uint8Array &&
    packet.data.byteOffset === 0 && packet.data.byteLength === packet.data.buffer.byteLength &&
    packet.data.byteLength % REGION_BYTES === 0, 'Invalid measurement transport')
  const data = packet.data, view = new DataView(data.buffer)
  let next = 0
  const measurements = packet.entries.map(entry => {
    const measured = Object.assign({},entry)
    if (!entry.regions) return measured
    const [first,count] = entry.regions
    invariant(entry.regions.length === 2 && Number.isSafeInteger(first) && first === next &&
      Number.isSafeInteger(count) && count >= 0 && first+count <= data.byteLength / REGION_BYTES,
    'Invalid measurement transport span')
    next += count
    measured.regions = new Array(count)
    for (let i=0;i<count;++i) {
      const offset = (first+i)*REGION_BYTES, flags = view.getUint32(offset+168,true)
      invariant(flags <= 7, 'Invalid measurement transport flags')
      const number = index => view.getFloat64(offset+index*8,true)
      const region = {uv:{minimumU:number(0),minimumV:number(1),maximumU:number(2),maximumV:number(3)},
        pixelsPerUv:number(4)}
      if (flags & 1) region.projection = Array.from({length:9},(_,j)=>number(5+j))
      if (flags & 2) region.triangle = Array.from({length:3},(_,j)=>[number(14+j*2),number(15+j*2)])
      if (flags & 4) region.numeratorBound = number(20)
      const domain = view.getUint32(offset+172,true)
      if (domain !== 0xffffffff) region.domain = domain
      measured.regions[i] = region
    }
    return measured
  })
  invariant(next*REGION_BYTES === data.byteLength, 'Unclaimed measurement transport regions')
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
