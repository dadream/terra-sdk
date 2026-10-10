const common = require('../core/terra_globe_common')

// CPU copies are owned resources, rather than slices of a concatenated frame.
// Keep the displayed cut until its replacement has actually reached the GPU.
class MeshFrames {
  constructor() {
    this.resources = new Map()
    this.indices = null
    this.candidate = null
    this.presented = null
    this.copiedBytes = 0
    this.retiredCount = 0
    this.retiredBytes = 0
  }

  read(abi, threshold, budget) {
    common.invariant(!this.candidate, 'A mesh frame is awaiting presentation')
    const frame = abi.updateStep(threshold, budget)
    const updateState = abi.getUpdateState()
    const draws = abi.getMeshResources()
    const additions = new Map()
    draws.forEach(draw => {
      if (!this.resources.has(draw.resourceId) && !additions.has(draw.resourceId)) {
        additions.set(draw.resourceId, abi.copyMeshResource(draw))
      }
    })
    return this.adopt({frame, draws, indices: this.indices || abi.getIndices(),
      updateState, additions: Array.from(additions.values())})
  }

  present(sequence) {
    if (!this.candidate || this.candidate.frame.sequence !== sequence) return false
    this.presented = this.candidate
    this.candidate = null
    this.prune()
    return true
  }

  validateRetirement(sequence, ids) {
    common.invariant(this.candidate && this.candidate.frame.sequence === sequence,
      'Stale mesh retirement')
    common.invariant(Array.isArray(ids) && new Set(ids).size === ids.length && ids.every(id =>
      Number.isInteger(id) && id > 0 && id <= 0xffffffff && this.presented &&
      this.presented.resources.has(id) && !this.candidate.resources.has(id)),
    'Retirement must name only previously presented meshes outside the candidate')
  }

  retire(sequence, ids) {
    this.validateRetirement(sequence, ids)
    if (!ids.length) return
    const retired = new Set(ids), presented = this.presented
    // Existing immutable work snapshots keep their map until they finish.
    // Replacing this owner's map must not invalidate an imagery/partition job.
    presented.resources = new Map(presented.resources)
    ids.forEach(id => {
      const resource = presented.resources.get(id)
      this.retiredBytes += resource.positions.byteLength + resource.textureUv.byteLength
      ++this.retiredCount
      presented.resources.delete(id)
    })
    presented.draws = presented.draws.filter(draw => !retired.has(draw.resourceId))
    presented.additions = presented.additions.filter(resource => !retired.has(resource.resourceId))
    this.prune()
  }

  adopt(packet) {
    common.invariant(!this.candidate, 'A mesh frame is awaiting presentation')
    const indices = this.indices || packet.indices
    common.invariant(indices, 'Mesh frame indices are unavailable')
    const required = new Set(packet.draws.map(draw => draw.resourceId)), additions = new Map()
    let bytes = 0
    packet.additions.forEach(resource => {
      const id = resource.resourceId
      common.invariant(Number.isInteger(id) && id > 0 && id <= 0xffffffff &&
        required.has(id) && !this.resources.has(id) && !additions.has(id),
      'Mesh additions must be new resources required by the candidate')
      common.invariant(resource.positions instanceof Float32Array &&
        resource.textureUv instanceof Float32Array && resource.positions.length > 0 &&
        resource.positions.length % 3 === 0 && resource.textureUv.length * 3 === resource.positions.length * 2,
      'Mesh resource arrays are invalid')
      additions.set(id, resource)
      bytes += resource.positions.byteLength + resource.textureUv.byteLength
    })
    const resources = new Map(packet.draws.map(draw => {
      const resource = this.resources.get(draw.resourceId) || additions.get(draw.resourceId)
      common.invariant(resource, 'Mesh frame resource is unavailable')
      return [draw.resourceId, resource]
    }))
    // Validation and copying must finish before any owner changes. A failed
    // read/transfer cannot replace displayed content or retain partial additions.
    const candidate = Object.assign({}, packet, { resources, indices })
    additions.forEach((resource, id) => this.resources.set(id, resource))
    this.copiedBytes += bytes
    this.indices = indices
    this.candidate = candidate
    return this.candidate
  }

  discard(sequence) {
    if (!this.candidate || this.candidate.frame.sequence !== sequence) return false
    this.candidate = null
    this.prune()
    return true
  }

  prune() {
    const keep = new Set()
    ;[this.candidate, this.presented].forEach(frame => {
      if (frame) frame.draws.forEach(draw => keep.add(draw.resourceId))
    })
    this.resources.forEach((resource, id) => {
      if (!keep.has(id)) this.resources.delete(id)
    })
  }

  clear() {
    this.resources.clear()
    this.indices = null
    this.candidate = null
    this.presented = null
  }
}

module.exports = { MeshFrames }
