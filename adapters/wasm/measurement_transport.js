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

module.exports = {packMeasurements, unpackMeasurements}
