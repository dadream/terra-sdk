'use strict'

// Differences of the decoded surface include the CBDAM elevation gradient.
// Neighbouring vertices in a fragment share a local origin, which cancels in
// the derivative even when the absolute camera position is millions of metres.
function* shadedVertices(layout, positions, dimension, origin, globe) {
  const count = (dimension + 1) * (dimension + 2) / 2
  if (positions.length !== count * 3 || !origin || origin.length !== 3) throw Error('Invalid terrain normal source')
  const normals = new Int8Array(count * 3)
  let row = 0
  for (let y = 0; y <= dimension; ++y) {
    const width = dimension + 1 - y
    const previousRow = y === 0 ? row : row - width - 1
    const nextRow = row + width
    for (let x = 0; x < width; ++x) {
      const vertex = row + x, at = vertex * 3
      const atRightEdge = x + 1 === width
      const left = x === 0 ? at : at - 3, right = atRightEdge ? at : at + 3
      const base = (previousRow + x) * 3, top = atRightEdge ? at : (nextRow + x) * 3
      // A triangle at the upper and right tips still has two independent edges.
      const a = left === right ? (previousRow + x + 1) * 3 : right
      const b = base === top ? (nextRow + x - 1) * 3 : top
      const ax = positions[a] - positions[left], ay = positions[a + 1] - positions[left + 1], az = positions[a + 2] - positions[left + 2]
      const bx = positions[b] - positions[base], by = positions[b + 1] - positions[base + 1], bz = positions[b + 2] - positions[base + 2]
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx
      const ux = globe ? origin[0] + positions[at] : 0, uy = globe ? origin[1] + positions[at + 1] : 0,
        uz = globe ? origin[2] + positions[at + 2] : 1
      let length = Math.sqrt(nx*nx + ny*ny + nz*nz)
      if (length < 1e-12) { nx = ux; ny = uy; nz = uz; length = Math.hypot(nx, ny, nz) || 1 }
      const scale = (nx * ux + ny * uy + nz * uz < 0 ? -127 : 127) / length
      normals[at] = Math.round(nx * scale); normals[at + 1] = Math.round(ny * scale); normals[at + 2] = Math.round(nz * scale)
      if ((vertex + 1) % 128 === 0) yield
    }
    row = nextRow
  }
  const vertices = layout.uv.length / 2, storage = new ArrayBuffer(vertices * 16)
  const floats = new Float32Array(storage), packed = new Int8Array(storage)
  for (let vertex = 0; vertex < vertices; ++vertex) {
    let x = 0, y = 0, z = 0, nx = 0, ny = 0, nz = 0
    for (let corner = 0; corner < 3; ++corner) {
      const i = vertex * 3 + corner, from = layout.sources[i] * 3, weight = layout.weights[i]
      if (from >= positions.length) throw Error('Normal source is outside the patch')
      x += positions[from] * weight; y += positions[from + 1] * weight; z += positions[from + 2] * weight
      nx += normals[from] * weight; ny += normals[from + 1] * weight; nz += normals[from + 2] * weight
    }
    floats[vertex * 4] = x; floats[vertex * 4 + 1] = y; floats[vertex * 4 + 2] = z
    const scale = 127 / (Math.sqrt(nx*nx + ny*ny + nz*nz) || 1), at = vertex * 16 + 12
    packed[at] = Math.round(nx * scale); packed[at + 1] = Math.round(ny * scale); packed[at + 2] = Math.round(nz * scale)
    if ((vertex + 1) % 128 === 0) yield
  }
  return new Uint8Array(storage)
}
module.exports = {shadedVertices}
