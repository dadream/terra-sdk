'use strict'

// A prepared surface holds its buffers until it releases its draws. Multiple
// imagery cuts can reference one terrain mesh with different texture bindings.
const locations = {position:0, uv:1, cell:2, normal:3}
const maximumIdleSearch = 4

class SurfaceVertexArrays {
  constructor(gl, resources, maximumIdle = 0) {
    this.gl = gl
    this.resources = resources
    this.maximumIdle = maximumIdle
    this.idle = new Map()
    this.meshes = new Map()
    this.draws = new WeakMap()
    this.rebindings = 0
  }
  prepare(draw, positionKey, usesPosition) {
    if (this.draws.has(draw)) return true
    const shaded = !!draw.shaded
    let mesh = this.meshes.get(draw.positions)
    let reusable
    if (mesh && (mesh.uv !== draw.uv || mesh.cell !== draw.cell || mesh.indices !== draw.indices ||
        mesh.cellType !== draw.cellType || mesh.shaded !== shaded)) {
      if (mesh.users) return false
      if (mesh.shaded === shaded) {
        this.forgetIdle(draw.positions)
        reusable = mesh
      } else this.dropIdle(draw.positions, mesh)
      mesh = undefined
    }
    if (mesh) this.idle.delete(draw.positions)
    else {
      // The cut has already pinned all of its buffers. Keep idle arrays
      // for geometry it will prepare later, and repurpose the oldest
      // compatible array that the cut will not use.
      if (!reusable && this.maximumIdle && (usesPosition || this.idle.size >= this.maximumIdle)) {
        let checked = 0
        for (const [positions, idle] of this.idle) {
          if (idle.shaded === shaded && (!usesPosition || !usesPosition(idle.positionKey, positions))) {
            this.forgetIdle(positions)
            reusable = idle
            break
          }
          if (++checked === maximumIdleSearch) break
        }
      }
      const gl = this.gl, vao = reusable ? reusable.vao : gl.createVertexArray()
      if (!vao) return false
      try {
        gl.bindVertexArray(vao)
        gl.bindBuffer(gl.ARRAY_BUFFER, this.resources.get(draw.positions).native)
        gl.enableVertexAttribArray(locations.position)
        gl.vertexAttribPointer(locations.position, 3, gl.FLOAT, false, draw.shaded ? 16 : 0, 0)
        if (draw.shaded) {
          gl.enableVertexAttribArray(locations.normal)
          gl.vertexAttribPointer(locations.normal, 4, gl.BYTE, true, 16, 12)
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, this.resources.get(draw.uv).native)
        gl.enableVertexAttribArray(locations.uv)
        gl.vertexAttribPointer(locations.uv, 2, gl.FLOAT, false, 0, 0)
        gl.bindBuffer(gl.ARRAY_BUFFER, this.resources.get(draw.cell).native)
        gl.enableVertexAttribArray(locations.cell)
        gl.vertexAttribPointer(locations.cell, 2, draw.cellType === 'uint8' ? gl.UNSIGNED_BYTE : gl.FLOAT, false, 0, 0)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.resources.get(draw.indices).native)
      } catch (error) {
        gl.deleteVertexArray(vao)
        throw error
      } finally { gl.bindVertexArray(null) }
      mesh = reusable || {vao, positionKey, uv:null, cell:null, cellType:undefined, indices:null, shaded, users:0}
      mesh.positionKey = positionKey
      mesh.uv = draw.uv; mesh.cell = draw.cell; mesh.cellType = draw.cellType
      mesh.indices = draw.indices
      if (reusable) ++this.rebindings
      this.meshes.set(draw.positions, mesh)
    }
    ++mesh.users
    this.draws.set(draw, mesh)
    return true
  }
  release(draw) {
    const mesh = this.draws.get(draw)
    if (!mesh) return
    this.draws.delete(draw)
    if (--mesh.users) return
    const positions = draw.positions
    if (!this.maximumIdle || !this.isResident(positions) || !this.isResident(mesh.uv) ||
        !this.isResident(mesh.cell) || !this.isResident(mesh.indices)) {
      this.dropIdle(positions, mesh)
      return
    }
    this.idle.set(positions, mesh)
    if (this.idle.size <= this.maximumIdle) return
    const [oldestPositions, oldestMesh] = this.idle.entries().next().value
    this.dropIdle(oldestPositions, oldestMesh)
  }
  isResident(handle) {
    const row = this.resources.get(handle)
    return row && row.state === 'resident'
  }
  forgetIdle(positions) {
    this.idle.delete(positions)
    this.meshes.delete(positions)
  }
  dropIdle(positions, mesh) {
    this.forgetIdle(positions)
    this.gl.deleteVertexArray(mesh.vao)
  }
  releaseRetiring(handles, remainingDeletes) {
    for (const [positions, mesh] of this.idle) {
      if (!handles.has(positions) && !handles.has(mesh.uv) &&
          !handles.has(mesh.cell) && !handles.has(mesh.indices)) continue
      if (!remainingDeletes) return false
      this.dropIdle(positions, mesh)
      --remainingDeletes
    }
    return true
  }
}

module.exports = {SurfaceVertexArrays, locations}
