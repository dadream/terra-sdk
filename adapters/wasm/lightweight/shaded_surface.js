'use strict'

const {metricBytes} = require('../../../sdk/js/terrain/imagery_error')
const {capacity} = require('./core_contract')

const NORMALS = 1, PACK = 2, METRIC = 3
const geometryHeaderBytes = 80
const copyBatchBytes = 65536
const sampleBatch = 256, vertexBatch = 512, triangleBatch = 256

function reserve(layout, sourceVertices) {
  const {sources, weights, uv, cells, indices} = layout
  const vertices = uv.length / 2
  if (!(sources instanceof Uint16Array) || !(weights instanceof Float64Array) ||
      !(uv instanceof Float32Array) || !(cells instanceof Uint8Array) || cells.length !== uv.length ||
      !(indices instanceof Uint16Array) || indices.length % 3)
    throw Error('Invalid shaded terrain layout')
  const inputs = [sources, weights, uv, cells, indices]
  // Replace byte counts with aligned offsets, then with absolute pointers.
  const pointers = [sourceVertices * 12, sources.byteLength, weights.byteLength, uv.byteLength, cells.byteLength, indices.byteLength,
    sourceVertices * 3, vertices * 16, metricBytes]
  let bytes = geometryHeaderBytes
  for (let i = 0; i < pointers.length; ++i) {
    const size = pointers[i]
    pointers[i] = bytes
    bytes += Math.ceil(size / 8) * 8
  }
  return {inputs, pointers, bytes, vertices, recycled: null}
}

function step(core, header, pass, first, count) {
  if (core.exports.terra_prepare_geometry(header, pass, first, count) !== 0)
    throw Error('Invalid sampled terrain geometry')
}

function* shadedSurface(core, handle, slot, layout, shading, waiting) {
  if (!shading.origin || shading.origin.length !== 3) throw Error('Invalid terrain normal origin')
  const dimension = core.dimension, sourceVertices = (dimension + 1) * (dimension + 2) / 2
  const work = reserve(layout, sourceVertices), {inputs, pointers, bytes, vertices} = work
  const before = core.memory.buffer.byteLength
  const header = core.exports.terra_alloc(bytes)
  if (!header) throw capacity('Wasm arena cannot hold the terrain preparation workspace')
  try {
    waiting?.add(work)
    for (let i = 0; i < pointers.length; ++i) pointers[i] += header
    pointers.push(dimension, vertices, layout.indices.length, shading.globe ? 1 : 0, 0)
    core.refresh()
    core.u32(header, pointers)
    core.f64(header + 56, shading.origin)
    if (core.memory.buffer.byteLength !== before) yield
    // A scheduler step can copy adjacent layout inputs within one byte limit.
    let copyCredit = copyBatchBytes
    for (let i = 0; i < inputs.length; ++i) {
      const input = inputs[i]
      const source = input instanceof Uint8Array ? input : new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      for (let first = 0; first < source.length;) {
        const count = Math.min(copyCredit, source.length - first)
        const row = count === source.length ? source : source.subarray(first, first + count)
        core.refresh()
        core.heapBytes.set(row, pointers[i + 1] + first)
        first += count
        copyCredit -= count
        if (!copyCredit) { copyCredit = copyBatchBytes; yield }
      }
    }
    if (copyCredit !== copyBatchBytes) yield
    for (let first = 0; first < sourceVertices; first += sampleBatch) {
      const count = Math.min(sampleBatch, sourceVertices - first), workspace = core.workspace()
      core.ok('terra_sample_surface', handle, slot, first, count, workspace)
      const source = core.get32(workspace), size = core.get32(workspace + 8)
      if (size !== count * 12) throw Error('Missing captured terrain positions')
      core.heapBytes.copyWithin(pointers[0] + first * 12, source, source + size)
      yield
    }
    // A single native call per step, without a generator for each pass.
    for (let pass = NORMALS; pass <= METRIC; ++pass) {
      const size = pass === NORMALS ? sourceVertices : pass === PACK ? vertices : layout.indices.length / 3
      const batch = pass === METRIC ? triangleBatch : vertexBatch
      if (!size && pass === METRIC) step(core, header, pass, 0, 0)
      for (let first = 0; first < size; first += batch) {
        step(core, header, pass, first, Math.min(batch, size - first))
        yield
      }
    }
    waiting?.delete(work)
    const data = new Uint8Array(work.recycled || vertices * 16)
    for (let first = 0; first < data.length; first += copyBatchBytes) {
      const size = Math.min(copyBatchBytes, data.length - first)
      data.set(new Uint8Array(core.memory.buffer, pointers[7] + first, size), first)
      if (first + size < data.length) yield
    }
    const metric = new Float64Array(core.memory.buffer, pointers[8], metricBytes / Float64Array.BYTES_PER_ELEMENT).slice()
    work.recycled = null
    return {data, metric}
  } finally {
    // No Wasm view escapes a step or the released job. A fatal core is
    // discarded by the facade because a trap can invalidate its allocator.
    waiting?.delete(work)
    if (!core.failure) core.exports.terra_free(header)
    if (work.recycled) work.recycled.transfer(0)
  }
}

module.exports = {shadedSurface}
