'use strict'

const plans = new WeakMap(), SCRATCH_BYTES = 8192

function planningQuote(uv) {
  if (!(uv instanceof Float32Array) || !uv.length || uv.length % 2 || uv.length / 2 > 65536)
    throw Error('Invalid quadrant source UV buffer')
  return {bytes: 0, workspaceBytes: uv.length / 2 * 4 + SCRATCH_BYTES}
}
function original(point) {
  for (let i = 0; i < 3; ++i) if (point[i + 2] === 1) return i
  return -1
}
function clip(input, axis, greater) {
  const output = []
  for (let i = 0; i < input.length; ++i) {
    const a = input[i], b = input[(i + 1) % input.length], insideA = greater ? a[axis] >= .5 : a[axis] <= .5
    const insideB = greater ? b[axis] >= .5 : b[axis] <= .5
    if (insideA) output.push(a)
    if (insideA !== insideB) {
      const t = (.5 - a[axis]) / (b[axis] - a[axis]), point = a.map((value, j) => value + (b[j] - value) * t)
      point[axis] = .5; output.push(point)
    }
  }
  return output
}

function containingHalf(a, b, c) {
  if (a <= .5 && b <= .5 && c <= .5) return 0
  if (a >= .5 && b >= .5 && c >= .5) return 1
  return -1
}

// Clip only one triangle at a time. Persistent storage is typed and priced;
// the small temporary polygon objects are bounded independently of cut size.
function* walkQuadrants(uv, strip, firstIndex, indexCount, emit) {
  let triangles = 0, splitTriangles = 0
  const ids = [0, 0, 0], polygon = [[0, 0, 1, 0, 0], [0, 0, 0, 1, 0], [0, 0, 0, 0, 1]]
  const [p0, p1, p2] = polygon
  for (let offset = 2; offset < indexCount; ++offset) {
    if (offset % 64 === 0) yield // Includes degenerate input; it cannot bypass the work quantum.
    const end = firstIndex + offset, odd = offset % 2
    ids[0] = strip[end - 2 + odd]; ids[1] = strip[end - 1 - odd]; ids[2] = strip[end]
    if (Math.max(ids[0], ids[1], ids[2]) >= uv.length / 2) throw Error('Quadrant index outside vertex buffer')
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[0] === ids[2]) continue
    ++triangles
    for (let i = 0; i < 3; ++i) {
      polygon[i][0] = uv[ids[i] * 2]
      polygon[i][1] = uv[ids[i] * 2 + 1]
    }
    const x = containingHalf(p0[0], p1[0], p2[0]), y = containingHalf(p0[1], p1[1], p2[1])
    if (x >= 0 && y >= 0) {
      // Neighboring quadrants can share an edge or vertex, but no area.
      const area = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0])
      if (area !== 0) emit(ids, p0, p1, p2, x + 2 * y, true)
      continue
    }
    let pieces = 0
    for (let cell = 0; cell < 4; ++cell) {
      const points = clip(clip(polygon, 0, Boolean(cell % 2)), 1, Boolean(cell >> 1))
      for (let i = 2; i < points.length; ++i) {
        const p = points[0], q = points[i - 1], r = points[i]
        if ((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) === 0) continue
        const uncut = original(p) >= 0 && original(q) >= 0 && original(r) >= 0
        emit(ids, p, q, r, cell, uncut); ++pieces
      }
    }
    if (pieces > 1) ++splitTriangles
  }
  return {triangles, splitTriangles}
}

// One immutable layout per UV pattern. Count it before requesting output
// credit, then fill exact arrays. There are no growing vertex/index JS lists
// and no final whole-layout conversion/flattening allocation.
function* planQuadrantLayoutSteps(uv, strip, firstIndex = 0, indexCount = strip.length) {
  planningQuote(uv)
  if (!(uv instanceof Float32Array) || !(strip instanceof Uint16Array) || uv.length%2 ||
      !Number.isInteger(firstIndex) || !Number.isInteger(indexCount) || firstIndex<0 ||
      indexCount<3 || firstIndex+indexCount>strip.length) throw Error('Invalid quadrant geometry')
  for (let i = 0; i < uv.length; ++i) {
    if (!Number.isFinite(uv[i]) || uv[i] < 0 || uv[i] > 1) throw Error('UV is outside its terrain anchor')
    if (i % 512 === 511) yield
  }
  const seen = new Uint8Array(uv.length / 2 * 4), solid = [0,0,0,0], clipped = [0,0,0,0]
  let vertices = 0
  function vertex(ids, point, cell) {
    const source = original(point)
    if (source >= 0) {
      const key = ids[source] * 4 + cell
      if (seen[key]) return
      seen[key] = 1
    }
    if (++vertices > 65536) throw Error('Quadrant layout exceeds Uint16 capacity')
  }
  const metrics = yield* walkQuadrants(uv, strip, firstIndex, indexCount, (ids, p, q, r, cell, uncut) => {
    vertex(ids, p, cell); vertex(ids, q, cell); vertex(ids, r, cell)
    ;(uncut ? solid : clipped)[cell] += 3
  })
  const indices = solid.reduce((sum, value, cell) => sum + value + clipped[cell], 0), bytes = vertices * 40 + indices * 2
  const plan = Object.freeze({vertices, indices, bytes, workspaceBytes: bytes + uv.length / 2 * 16 + SCRATCH_BYTES, ...metrics})
  plans.set(plan, {uv, strip, firstIndex, indexCount, solid, clipped})
  return plan
}

function* buildQuadrantLayoutSteps(plan) {
  const state = plans.get(plan)
  if (!state) throw Error('Unknown quadrant layout plan')
  const {uv, strip, firstIndex, indexCount} = state
  const sources = new Uint16Array(plan.vertices * 3), weights = new Float64Array(plan.vertices * 3)
  const coordinates = new Float32Array(plan.vertices * 2), cells = new Uint8Array(plan.vertices * 2), indices = new Uint16Array(plan.indices)
  const originals = new Int32Array(uv.length / 2 * 4); originals.fill(-1)
  const solid = [], clipped = [], ends = []; let cursor = 0, vertices = 0
  for (let cell = 0; cell < 4; ++cell) {
    solid.push(cursor); cursor += state.solid[cell]; clipped.push(cursor); cursor += state.clipped[cell]; ends.push(cursor)
  }
  function vertex(ids, point, cell) {
    const source = original(point), key = source >= 0 ? ids[source] * 4 + cell : -1
    if (key >= 0 && originals[key] >= 0) return originals[key]
    if (vertices >= plan.vertices) throw Error('Quadrant input changed after planning')
    const index = vertices++
    for (let j = 0; j < 3; ++j) { sources[index * 3 + j] = ids[j]; weights[index * 3 + j] = point[j + 2] }
    coordinates[index * 2] = point[0]; coordinates[index * 2 + 1] = point[1]
    cells[index * 2] = cell % 2; cells[index * 2 + 1] = cell >> 1
    if (key >= 0) originals[key] = index
    return index
  }
  yield* walkQuadrants(uv, strip, firstIndex, indexCount, (ids, p, q, r, cell, uncut) => {
    const positions = uncut ? solid : clipped, end = uncut ? ends[cell] - state.clipped[cell] : ends[cell]
    if (positions[cell] + 3 > end) throw Error('Quadrant input changed after planning')
    indices[positions[cell]++] = vertex(ids, p, cell)
    indices[positions[cell]++] = vertex(ids, q, cell)
    indices[positions[cell]++] = vertex(ids, r, cell)
  })
  if (vertices !== plan.vertices || solid.some((value, cell) => value !== ends[cell] - state.clipped[cell]) ||
      clipped.some((value, cell) => value !== ends[cell])) throw Error('Quadrant input changed after planning')
  return {sources, weights, uv: coordinates, cells, indices, triangles: plan.triangles, splitTriangles: plan.splitTriangles}
}

function* quadrantLayoutSteps(uv, strip, firstIndex = 0, indexCount = strip.length) {
  const plan = yield* planQuadrantLayoutSteps(uv, strip, firstIndex, indexCount)
  return yield* buildQuadrantLayoutSteps(plan)
}

function* remapPositionSteps(layout, positions, maximumVertices = 256) {
  if (!Number.isInteger(maximumVertices) || maximumVertices < 1 || maximumVertices > 1024)
    throw Error('Invalid position preparation quantum')
  const output=new Float32Array(layout.uv.length/2*3)
  for(let vertex=0;vertex<output.length/3;++vertex){
    for(let axis=0;axis<3;++axis){
      let value=0
      for(let j=0;j<3;++j){
        const source=layout.sources[vertex*3+j]*3+axis
        if(source>=positions.length)throw Error('Quadrant position source outside buffer')
        value+=positions[source]*layout.weights[vertex*3+j]
      }
      output[vertex*3+axis]=value
    }
    if((vertex+1)%maximumVertices===0)yield
  }
  return output
}

// Synchronous fixture/oracle helper; live preparation uses the yielding path.
function remapPositions(layout, positions) {
  const work=remapPositionSteps(layout,positions)
  let step;do{step=work.next()}while(!step.done)
  return step.value
}

module.exports={planningQuote,planQuadrantLayoutSteps,buildQuadrantLayoutSteps,quadrantLayoutSteps,remapPositionSteps,remapPositions}
