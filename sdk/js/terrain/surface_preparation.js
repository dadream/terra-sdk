const {CooperativeTask} = require('../runtime/cooperative_task')
const {surfaceBlockSteps} = require('./surface_blocks')
const {uvHull} = require('./surface_regions')

// Only completed topology is shared. Cancellation must not publish a partially
// populated strip or boundary to another surface using the same index buffer.
const topologyCache = new WeakMap()
function* triangleSteps(indices, first, count, vertexCount) {
  let cached = topologyCache.get(indices)
  if (!cached) { cached = new Map(); topologyCache.set(indices, cached) }
  const key = first + '/' + count + '/' + vertexCount
  if (cached.has(key)) return cached.get(key)
  const values = []
  for (let i = 2; i < count; ++i) {
    if (i % 64 === 0) yield
    const a = indices[first + i - 2], b = indices[first + i - 1], c = indices[first + i]
    if (a >= vertexCount || b >= vertexCount || c >= vertexCount ||
        a === b || b === c || a === c) continue
    if (i % 2) values.push(b, a, c)
    else values.push(a, b, c)
  }
  const result = new Uint16Array(values), edges = new Map()
  for (let i = 0; i < result.length; i += 3) {
    if (i && i % 192 === 0) yield
    for (let e = 0; e < 3; ++e) {
      const a = result[i + e], b = result[i + (e + 1) % 3]
      const edge = Math.min(a, b) * vertexCount + Math.max(a, b)
      edges.set(edge, (edges.get(edge) || 0) + 1)
    }
  }
  const boundary = new Set()
  let visited = 0
  for (const [edge, count] of edges) {
    if (++visited % 192 === 0) yield
    if (count === 1) {
      boundary.add(Math.floor(edge / vertexCount)); boundary.add(edge % vertexCount)
    }
  }
  result.boundary = Array.from(boundary)
  cached.set(key, result)
  return result
}

function drain(work) {
  let result
  do { result = work.next() } while (!result.done)
  return result.value
}

function triangles(indices, first, count, vertexCount) {
  return drain(triangleSteps(indices, first, count, vertexCount))
}

// A source may borrow Wasm memory. Read views after each yield and return
// getters, never the typed-array view from a previous slice.
function* prepareSurfaceSteps(source, indices, firstIndex, indexCount) {
  const vertexCount = source.positions.length / 3
  const faces = yield* triangleSteps(indices, firstIndex, indexCount, vertexCount)
  const bounds = {minimumU: Infinity, minimumV: Infinity,
    maximumU: -Infinity, maximumV: -Infinity}
  for (let first = 0; first < vertexCount; first += 256) {
    if (first) yield
    const uv = source.uv, end = Math.min(vertexCount, first + 256)
    for (let i = first * 2; i < end * 2; i += 2) {
      bounds.minimumU = Math.min(bounds.minimumU, uv[i]); bounds.maximumU = Math.max(bounds.maximumU, uv[i])
      bounds.minimumV = Math.min(bounds.minimumV, uv[i + 1]); bounds.maximumV = Math.max(bounds.maximumV, uv[i + 1])
    }
  }
  const model = {faces, bounds}
  Object.defineProperties(model, {
    positions: {enumerable: true, configurable: true, get: () => source.positions},
    uv: {enumerable: true, configurable: true, get: () => source.uv}
  })
  model.blocks = yield* surfaceBlockSteps(model, bounds, 4, null)
  // CBDAM boundaries have at most three patch edges (768 vertices at D256).
  model.hull = uvHull(source.uv, faces.boundary)
  return model
}

function createSurfaceTask(source, indices, firstIndex, indexCount) {
  return new CooperativeTask(prepareSurfaceSteps(source, indices, firstIndex, indexCount))
}
function prepareSurface(positions, uv, indices, firstIndex, indexCount) {
  return drain(prepareSurfaceSteps({positions, uv}, indices, firstIndex, indexCount))
}

module.exports = {triangles, prepareSurface, prepareSurfaceSteps, createSurfaceTask}
