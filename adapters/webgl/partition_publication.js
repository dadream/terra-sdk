const {textureKeyString: key} = require('../../sdk/js/core/terra_globe_common')

// Dependencies of one display cut, without mesh ownership or GL handles.
// Mesh keys include their immutable generation. The renderer reuses these
// groups when preparing each atomic mesh footprint.
class PartitionPublication {
  constructor(geometry, imageReady, groupFor) {
    this.geometry = geometry
    this.imageReady = imageReady
    this.groupFor = groupFor
    this.clear()
  }

  clear() { this.meshes = new Map(); this.pending = new Map() }

  prepare(draws) {
    this.clear()
    for (const draw of draws) {
      const id = draw.geometryKey
      if (!this.meshes.has(id)) this.meshes.set(id, [])
      this.meshes.get(id).push(draw)
      const group = draw.imageryTarget ? this.groupFor(draw) : id
      if (!this.pending.has(group)) this.pending.set(group, new Set())
      this.pending.get(group).add(id)
    }
    this.advance()
    return this.meshes
  }

  ready(group) { return !this.pending.has(group) }

  advance() {
    if (!this.pending.size) return false
    const ready = new Set()
    for (const [id, draws] of this.meshes) {
      const geometry = this.geometry(id)
      // Replacing any world group needs the complete mesh UV footprint.
      if (geometry && draws.every(draw =>
        (!draw.imageryClipCell || geometry.partitions.has(key(draw.texture))) &&
        (!draw.imageryTarget || this.imageReady(key(draw.imageryTarget))))) ready.add(id)
    }
    let changed = false
    for (const [group, meshes] of this.pending) if (Array.from(meshes).every(id => ready.has(id))) {
      this.pending.delete(group)
      changed = true
    }
    return changed
  }
}

module.exports = {PartitionPublication}
