const { invariant } = require('../core/terra_globe_common')
const {ResourceLedger} = require('../resources/resource_ledger')
const {surfaceIds, identityReplacementPlan, atomicReplacementPlan, selectReplacementGroups} = require('./surface_replacement')
const {ownMesh} = require('../resources/mesh_ownership')

// Each immutable resource owns a CPU copy or a loan from the native producer.
// Keep the displayed cut until its replacement has actually reached the GPU.
class MeshFrames {
  constructor(ledger = new ResourceLedger(), owner = 'mesh-host') {
    this.ledger = ledger
    this.owner = owner
    this.resources = new Map()
    this.indices = null
    this.candidate = null
    this.presented = null
    this.copiedBytes = 0
    this.retiredCount = 0
    this.retiredBytes = 0
    this.reserveOutputs = null // A headless owner has no renderer destination.
    this.onPreparation = null
    this.prepareOutputs = null
  }

  async read(abi, threshold, budget) {
    let credit, packet, native, outputs, failure
    const leases = new Map()
    try {
      native = abi.setResourceLedger(this.ledger)
      packet = this.describe(abi, threshold, budget)
      if (this.onPreparation) this.onPreparation(packet)
      const plan = packet.nativePlan
      const beforeIds = this.presented ? surfaceIds(this.presented.draws) : []
      const refine = async () => {
        const bytes = abi.replacementWorkBytes(plan, beforeIds)
        const scratch = await this.reserveNativeWork('terrain-boundary-work', bytes)
        if (!scratch) throw Object.assign(new Error('Boundary planning capacity is occupied'), {status: 9})
        let task
        try {
          task = this.replacementTask = abi.createReplacementTask(plan, beforeIds, bytes)
          const proof = await task.run()
          invariant(this.replacementTask === task && proof, 'Boundary planning was cancelled')
          return proof
        } finally { if (this.replacementTask === task) this.replacementTask = null; scratch.release() }
      }
      const admitted = await this.admitProduction(packet,
        value => this.missing(value.draws).reduce((n, draw) => n + draw.vertexCount * 20, 0),
        (bytes, acquire) => this.reserveNativeWork('mesh-transfer', bytes, acquire),
        groups => abi.selectMeshGroups(plan, groups), refine)
      packet = admitted.packet; credit = admitted.credit; outputs = admitted.outputs
      if (outputs && !outputs.valid()) throw Object.assign(new Error('Mesh destination was invalidated'), {status: 9})
      const missing = this.missing(packet.draws)
      native.begin(credit.split(packet.nativePlan.additionalBytes, 'reserved', 'mesh-native'))
      missing.forEach(draw => leases.set(draw.resourceId, credit.split(draw.vertexCount * 20, 'reserved', this.owner)))
      const result = this.copy(abi, Object.assign({}, packet, {outputs}), draw => {
        const lease = leases.get(draw.resourceId)
        leases.delete(draw.resourceId)
        try { return ownMesh(abi.copyMeshResource(draw), lease) }
        catch (error) { lease.release(); throw error }
      })
      outputs = null // The candidate now owns every unclaimed destination.
      return result
    } catch (error) {
      failure = error
      if (error.status === 9) {
        error.requests = abi.getRequests()
        error.modelRevision = packet && packet.updateState.modelRevision
      }
      throw error
    } finally {
      try { if (packet) abi.discardMeshPlan(packet.nativePlan) }
      finally {
        if (native) native.finish()
        if (credit) credit.release()
        if (outputs) outputs.release()
        leases.forEach(lease => lease.release())
        // Refunds from this failed attempt must not wake the same refusal.
        if (failure && failure.status === 9) failure.capacityRevision = this.ledger.availabilityRevision
      }
    }
  }

  reserveNativeWork(owner, bytes, acquire = () => this.ledger.reserve(owner, bytes)) {
    const lease = acquire()
    // Direct-Wasm admission remains synchronous when capacity is available.
    // Only a refused producer needs to await another owner's real refund.
    return lease || Promise.resolve(this.ledger.reclamation.pending).then(acquire)
  }

  async admitProduction(packet, copyBytes, reserve, select, refine) {
    let outputs
    const preparation = this.prepareOutputs && this.prepareOutputs(packet)
    let transferred = false
    try {
      const tryReserve = async value => {
        outputs = undefined
        const plan = value.nativePlan
        // A full candidate borrows cached targets which a smaller group may
        // release again. Native feasibility belongs to each selected cut;
        // rejecting the full candidate before group selection loses that path.
        if (plan.residentBytes + plan.additionalBytes - plan.reclaimableBytes > plan.maximumBytes) return null
        const bytes = plan.additionalBytes + copyBytes(value)
        if (preparation && !await preparation.prepare(value, bytes)) return null
        const acquire = preparation || this.reserveOutputs ? () => {
          outputs = preparation ? preparation.reserve(value, bytes) : this.reserveOutputs(value, bytes)
          return outputs && outputs.credit
        } : undefined
        return reserve(bytes, acquire)
      }
      const canMix = this.presented && this.presented.frame.coverageComplete !== false &&
        packet.frame && packet.frame.coverageComplete && !packet.frame.omittedDrawCount && packet.replacementPlan
      let groups, proof
      const refineGroups = async () => {
        if (packet.replacementPlan.atomic) {
          invariant(typeof refine === 'function', 'Partial production requires boundary refinement')
          packet.replacementPlan = await refine()
          invariant(packet.replacementPlan && !packet.replacementPlan.atomic,
            'Partial production requires a native boundary proof')
        }
        proof = packet.replacementPlan
        const draws = new Map(packet.draws.map(draw => [draw.resourceId, draw]))
        const before = new Map(this.presented.draws.map(draw => [draw.resourceId, draw]))
        const vertices = (ids, map) => ids.reduce((n, id) => n + map.get(id).vertexCount, 0)
        groups = proof.groups.map((group, index) => ({group, index,
          cost: vertices(group.after, draws), oldCost: vertices(group.before, before)}))
          .filter(({group}) => group.before.length !== group.after.length ||
            group.after.some(id => !group.before.includes(id)))
          .sort((a, b) => Number(b.cost < b.oldCost) - Number(a.cost < a.oldCost) || a.cost - b.cost || a.index - b.index)
      }
      const tryGroups = async indices => {
        const mixed = await select(indices)
        mixed.replacementPlan = selectReplacementGroups(proof, indices)
        const credit = await tryReserve(mixed)
        return credit ? {packet: mixed, credit, outputs} : null
      }
      let selectedBeforeFull = false
      if (canMix && preparation && preparation.needsLocalProduction && preparation.needsLocalProduction(packet)) {
        try { await refineGroups() }
        catch (error) {
          // A funded full production path may still fit when the additional
          // boundary workspace cannot. Refusal is not a false local proof.
          if (error.status !== 9) throw error
        }
        if (groups) {
          const indices = preparation.productionGroups(packet, groups)
          if (indices.length && indices.length < groups.length) {
            selectedBeforeFull = true
            const admitted = await tryGroups(indices)
            if (admitted) { transferred = true; return admitted }
            for (const {index} of groups) {
              if (indices.length === 1 && indices[0] === index) continue
              const admitted = await tryGroups([index])
              if (admitted) { transferred = true; return admitted }
            }
            // Trial selection mutates the native prepared cut. Restore the
            // complete target before pricing it as the last production path.
            packet = await select(groups.map(item => item.index).sort((a, b) => a - b))
            packet.replacementPlan = proof
          }
        }
      }
      let credit = await tryReserve(packet)
      if (credit) { transferred = true; return {packet, credit, outputs} }
      if (canMix && !selectedBeforeFull) {
        if (!groups) await refineGroups()
        for (const {index} of groups) {
          const admitted = await tryGroups([index])
          if (admitted) { transferred = true; return admitted }
        }
      }
      throw Object.assign(new Error('Mesh production capacity is occupied'),
        {status: 9, capacityRevision: this.ledger.availabilityRevision})
    } finally { if (preparation && !transferred) preparation.release() }
  }

  describe(abi, threshold, budget) {
    invariant(!this.candidate, 'A mesh frame is awaiting presentation')
    const packet = abi.prepareMeshFrame(threshold, budget)
    if (this.presented) packet.replacementPlan = identityReplacementPlan(this.presented.draws, packet.draws) ||
      abi.reuseReplacementPlan(packet.nativePlan, surfaceIds(this.presented.draws)) ||
      atomicReplacementPlan(this.presented.draws, packet.draws)
    return packet
  }

  copy(abi, packet, acquire, maximumNativeBytes) {
    const draws = packet.draws
    const additions = new Map()
    try {
      abi.materializeMeshFrame(packet, maximumNativeBytes)
      for (const draw of draws) {
        if (this.resources.has(draw.resourceId) || additions.has(draw.resourceId)) continue
        additions.set(draw.resourceId, acquire(draw))
      }
      return this.adopt(Object.assign({}, packet, {indices: this.indices || abi.getIndices(),
        additions: Array.from(additions.values())}))
    } catch (error) {
      additions.forEach(resource => resource.ownership.retire())
      throw error
    }
  }

  reserve(bytes) {
    const lease = this.ledger.reserve(this.owner, bytes)
    if (!lease) throw Object.assign(new Error('Mesh payload capacity is occupied'), {status: 9})
    return lease
  }

  missing(draws) {
    return Array.from(new Map(draws.filter(draw => !this.resources.has(draw.resourceId))
      .map(draw => [draw.resourceId, draw])).values())
  }

  present(sequence) {
    if (!this.candidate || this.candidate.frame.sequence !== sequence) return false
    if (this.candidate.outputs) this.candidate.outputs.release()
    this.presented = this.candidate
    this.candidate = null
    this.prune()
    return true
  }

  prepareRetention(sequence, draws) {
    const candidate = this.candidate, previous = this.presented
    invariant(candidate && candidate.frame.sequence === sequence && Array.isArray(draws),
      'Stale mesh retention')
    const resources = new Map()
    draws.forEach(draw => {
      const id = draw.resourceId
      const resource = candidate.resources.get(id) || previous && previous.resources.get(id)
      invariant(resource, 'Retained mesh has no presentation owner')
      resources.set(id, resource)
    })
    return {candidate, surface: Object.assign({}, candidate, {
      draws: draws.slice(), meshIdentity: surfaceIds(draws).join(','), resources, additions: [], partial: true})}
  }

  commitRetention(prepared) {
    invariant(this.candidate === prepared.candidate, 'Stale mesh retention')
    const surface = prepared.surface
    if (this.presented) this.presented.resources.forEach((resource, id) => {
      if (!surface.resources.has(id)) {
        this.retiredBytes += resource.positions.byteLength + resource.textureUv.byteLength
        ++this.retiredCount
      }
    })
    // The exact mixed cut owns old and new resources. Keep immutable jobs' maps
    // intact; a later candidate can be discarded without losing this display.
    this.presented = surface
    this.prune()
  }

  adopt(packet) {
    invariant(!this.candidate, 'A mesh frame is awaiting presentation')
    if (packet.outputs && !packet.outputs.valid())
      throw Object.assign(new Error('Mesh destination changed during production'), {status: 9})
    const indices = this.indices || packet.indices
    invariant(indices, 'Mesh frame indices are unavailable')
    const required = new Set(packet.draws.map(draw => draw.resourceId)), additions = new Map()
    let bytes = 0
    packet.additions.forEach(resource => {
      const id = resource.resourceId
      invariant(Number.isInteger(id) && id > 0 && id <= 0xffffffff &&
        required.has(id) && !this.resources.has(id) && !additions.has(id),
      'Mesh additions must be new resources required by the candidate')
      invariant(resource.positions instanceof Float32Array &&
        resource.textureUv instanceof Float32Array && resource.positions.length > 0 &&
        resource.positions.length % 3 === 0 && resource.textureUv.length * 3 === resource.positions.length * 2,
      'Mesh resource arrays are invalid')
      additions.set(id, resource)
      bytes += resource.positions.byteLength + resource.textureUv.byteLength
    })
    const resources = new Map(packet.draws.map(draw => {
      const resource = this.resources.get(draw.resourceId) || additions.get(draw.resourceId)
      invariant(resource, 'Mesh frame resource is unavailable')
      return [draw.resourceId, resource]
    }))
    // Validation and copying must finish before any owner changes. A failed
    // read/transfer cannot replace displayed content or retain partial additions.
    const candidate = Object.assign({}, packet, {resources, indices, meshIdentity: surfaceIds(packet.draws).join(',')})
    const owned = []
    try {
      additions.forEach(resource => {
        if (!resource.ownership) {
          ownMesh(resource, this.reserve(resource.positions.byteLength + resource.textureUv.byteLength))
          owned.push(resource)
        }
      })
    } catch (error) { owned.forEach(resource => resource.ownership.retire()); throw error }
    additions.forEach((resource, id) => this.resources.set(id, resource))
    this.copiedBytes += bytes
    this.indices = indices
    this.candidate = candidate
    return this.candidate
  }

  discard(sequence) {
    if (!this.candidate || this.candidate.frame.sequence !== sequence) return false
    if (this.candidate.outputs) this.candidate.outputs.release()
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
      if (!keep.has(id)) {
        this.resources.delete(id)
        resource.ownership.retire()
      }
    })
  }

  clear() {
    if (this.replacementTask) this.replacementTask.cancel()
    this.replacementTask = null
    for (const frame of [this.candidate, this.presented]) if (frame && frame.outputs) frame.outputs.release()
    this.resources.forEach(resource => resource.ownership.retire())
    this.resources.clear()
    this.indices = null
    this.candidate = null
    this.presented = null
  }
}

module.exports = { MeshFrames }
