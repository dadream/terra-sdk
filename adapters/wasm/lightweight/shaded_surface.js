'use strict'

const {metricBytes} = require('../../../sdk/js/terrain/imagery_error')
const {capacity} = require('./core_contract')

const NORMALS = 1, PACK = 2, METRIC = 3
const geometryHeaderBytes = 80
const copyBatchBytes = 65536
const sampleBatch = 256, vertexBatch = 512, triangleBatch = 256
const nativeCallsPerStep = 1

function reserve(layout, sourceVertices) {
  const {sources, weights, uv, cells, indices} = layout
  const vertices = uv.length / 2
  if (!(sources instanceof Uint16Array) || !(weights instanceof Float64Array) ||
      !(uv instanceof Float32Array) || !(cells instanceof Uint8Array) || cells.length !== uv.length ||
      !(indices instanceof Uint16Array) || indices.length % 3)
    throw Error('Invalid shaded terrain layout')
  const inputs = [sources, weights, uv, cells, indices]
  const sizes = [sourceVertices * 12, ...inputs.map(view => view.byteLength),
    sourceVertices * 3, vertices * 16, metricBytes]
  let bytes = geometryHeaderBytes
  const offsets = sizes.map(size => {
    const offset = bytes
    bytes += Math.ceil(size / 8) * 8
    return offset
  })
  return {inputs, sizes, offsets, bytes, vertices}
}

function step(core, header, pass, first, count) {
  if (core.exports.terra_prepare_geometry(header, pass, first, count) !== 0)
    throw Error('Invalid sampled terrain geometry')
}

function* prepareRange(core, header, pass, size, batch) {
  for (let first = 0; first < size;) {
    const end = Math.min(size, first + batch * nativeCallsPerStep)
    while (first < end) {
      const count = Math.min(batch, end - first)
      step(core, header, pass, first, count)
      first += count
    }
    yield
  }
}

function* shadedSurface(core, handle, slot, layout, shading) {
  if (!shading.origin || shading.origin.length !== 3) throw Error('Invalid terrain normal origin')
  const dimension = core.dimension, sourceVertices = (dimension + 1) * (dimension + 2) / 2
  const {inputs, sizes, offsets, bytes, vertices} = reserve(layout, sourceVertices)
  const header = core.exports.terra_alloc(bytes)
  if (!header) throw capacity('Wasm arena cannot hold the terrain preparation workspace')
  try {
    const pointers = offsets.map(offset => header + offset)
    core.refresh()
    core.u32(header, [...pointers, dimension, vertices, layout.indices.length, shading.globe ? 1 : 0, 0])
    core.f64(header + 56, shading.origin)
    // A scheduler step can copy adjacent layout inputs within one byte limit.
    let copyCredit = copyBatchBytes
    for (let i = 0; i < inputs.length; ++i) {
      const input = inputs[i]
      const source = new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      for (let first = 0; first < source.length;) {
        const count = Math.min(copyCredit, source.length - first)
        const row = count === source.length ? source : source.subarray(first, first + count)
        new Uint8Array(core.memory.buffer, pointers[i + 1] + first, count).set(row)
        first += count
        copyCredit -= count
        if (!copyCredit) { copyCredit = copyBatchBytes; yield }
      }
    }
    if (copyCredit !== copyBatchBytes) yield
    for (let first = 0; first < sourceVertices;) {
      const end = Math.min(sourceVertices, first + sampleBatch * nativeCallsPerStep)
      while (first < end) {
        const count = Math.min(sampleBatch, end - first), workspace = core.workspace()
        core.ok('terra_sample_surface', handle, slot, first, count, workspace)
        const source = core.get32(workspace), size = core.get32(workspace + 8)
        if (size !== count * 12) throw Error('Missing captured terrain positions')
        new Uint8Array(core.memory.buffer).copyWithin(pointers[0] + first * 12, source, source + size)
        first += count
      }
      yield
    }
    yield* prepareRange(core, header, NORMALS, sourceVertices, vertexBatch)
    yield* prepareRange(core, header, PACK, vertices, vertexBatch)
    const triangles = layout.indices.length / 3
    if (!triangles) step(core, header, METRIC, 0, 0)
    else yield* prepareRange(core, header, METRIC, triangles, triangleBatch)
    const data = new Uint8Array(sizes[7])
    for (let first = 0; first < data.length; first += copyBatchBytes) {
      const size = Math.min(copyBatchBytes, data.length - first)
      data.set(new Uint8Array(core.memory.buffer, pointers[7] + first, size), first)
      if (first + size < data.length) yield
    }
    const metric = new Float64Array(core.memory.buffer, pointers[8], metricBytes / Float64Array.BYTES_PER_ELEMENT).slice()
    return {data, metric}
  } finally {
    // No Wasm view escapes a step or the released job. A fatal core is
    // discarded by the facade because a trap can invalidate its allocator.
    if (!core.failure) core.exports.terra_free(header)
  }
}

module.exports = {shadedSurface}
