const {textureKeyString: key, invariant} = require('../../sdk/js/core/terra_globe_common')
const {holdMeshes} = require('../../sdk/js/resources/mesh_ownership')
const {OutputTransaction} = require('../../sdk/js/resources/output_transaction')
const {ResourceWorkspace} = require('../../sdk/js/resources/resource_workspace')
const surface = require('../../sdk/js/terrain/terra_surface_plan')

// Price the entire publication dependency before producing its first array.
// Only one group owns unclaimed output credit; the renderer still produces and
// uploads small batches. Existing images/meshes are borrowed, never recharged.
class PartitionGroups {
  constructor(renderer) { this.renderer = renderer; this.current = null }

  valid(group) {
    const r = this.renderer
    return !group.closed && group.generation === r.partitionGeneration &&
      !r.destroyed && !r.contextLost && !r.paused && Array.from(group.rows.values()).every(row =>
        r.geometryPinnedKeys.has(row.geometry.key) && r.geometry.entries.get(row.geometry.key) === row.owner && row.geometry.partitions === row.partitions &&
        (!group.demand || row.cells.every(cell => r.partitionPublication.wanted(row.geometry.key, cell.key)) &&
          (r.partitionPublication.meshes.get(row.geometry.key) || []).every(draw => !draw.imageryClipCell ||
            group.required.has(row.geometry.key + ':' + key(draw.texture))))) &&
      group.images.every(([id, entry]) => r.textures.cache.entries.get(id) === entry)
  }

  refresh() {
    const group = this.current, r = this.renderer
    if (!group) return
    if (!this.valid(group)) { this.release(); return }
    if (!group.pool) return
    // A terrain handoff can supply the same immutable destination, or rebuild
    // the request queue while this group still owns credit. Reconcile both:
    // completed destinations refund credit; missing ones retain a producer.
    for (const [id, row] of group.rows) for (const cell of row.cells) {
      const label = id + ':' + cell.key
      if (!group.pending.has(label)) continue
      if (row.geometry.partitions.has(cell.key)) {
        const bytes = group.pending.get(label)
        group.pool.output.split(bytes).release()
        r.partitionReservedBytes -= bytes
        group.pending.delete(label)
      } else {
        if (row.geometry.partitionBlocked) row.geometry.partitionBlocked.delete(cell.key)
        r.requestPartitionSet(row.geometry, [cell], 2)
      }
    }
  }

  protects(id, cell) {
    const mesh = this.renderer.meshOutputPlan
    return Boolean(mesh && mesh.protects(id, cell) || this.current && !this.current.closed && this.current.required.has(id + ':' + cell))
  }
  rank(id, cell) {
    const mesh = this.renderer.meshOutputPlan
    return mesh && mesh.has(id, cell) ? 2 : Number(Boolean(this.current && !this.current.closed && this.current.pending.has(id + ':' + cell)))
  }

  take(id, cells) {
    const mesh = this.renderer.meshOutputPlan
    if (mesh && cells.every(cell => mesh.has(id, cell.key))) return mesh.take(id, cells)
    const group = this.current
    if (!group || !group.pool || !this.valid(group) || !cells.every(cell => group.pending.has(id + ':' + cell.key))) return null
    const plan = cells.map(cell => ({key: cell.key, bytes: group.pending.get(id + ':' + cell.key)}))
    const bytes = plan.reduce((n, item) => n + item.bytes, 0)
    cells.forEach(cell => group.pending.delete(id + ':' + cell.key))
    const input = bytes ? group.workspace.take(bytes) : group.pool.output.split(0, 'reserved', 'partition-output')
    invariant(input, 'Partition workspace is unavailable')
    const output = new OutputTransaction(input, group.pool.output.split(bytes))
    output.workspace = true
    return {plan, bytes, output}
  }

  count(id, cells, maximum) {
    if (this.rank(id, cells[0].key) === 2) return maximum
    const group = this.current
    let bytes = 0, count = 0
    while (count < maximum && (bytes += group.pending.get(id + ':' + cells[count].key)) <= group.workspace.availableBytes) ++count
    return count
  }

  prepare() {
    this.refresh()
    const mesh = this.renderer.meshOutputPlan
    if (mesh && this.renderer.partitionQueue.some(job => job.cells.some(cell => mesh.has(job.geometry.key, cell.key)))) return true
    if (this.current) {
      if (this.current.task) return false
      if (this.current.pending.size) return true
      this.release()
    }
    const r = this.renderer, first = r.partitionQueue[0]
    if (!first) return false
    const publication = r.partitionPublication
    const ids = Array.from(publication.pending.values()).find(ids => ids.has(first.geometry.key))
    const group = this.current = {rows: new Map(), required: new Set(), pending: new Map(), images: [],
      releases: [], generation: r.partitionGeneration, demand: Boolean(ids), task: null}
    const imageIds = new Set()
    for (const id of ids || [first.geometry.key]) {
      const owner = r.geometry.entries.get(id)
      if (!owner) { this.release(); return false }
      const draws = ids ? publication.meshes.get(id) : []
      const cells = ids ? draws.filter(draw => draw.imageryClipCell).map(draw => r.partitionCell(draw)) : first.cells
      const row = {geometry: owner.value, owner, partitions: owner.value.partitions, cells: Array.from(new Map(cells.map(cell => [cell.key, cell])).values())}
      group.rows.set(id, row)
      row.cells.forEach(cell => group.required.add(id + ':' + cell.key))
      group.releases.push(r.geometry.retain(id), holdMeshes([row.geometry.resource]))
      draws.forEach(draw => { if (draw.imageryTarget) imageIds.add(key(draw.imageryTarget)) })
    }
    for (const id of imageIds) {
      const entry = r.textures.cache.entries.get(id)
      if (!entry || !r.textures.gpuReady(id)) { this.release(); return false }
      group.images.push([id, entry]); group.releases.push(r.textures.cache.retain(id))
    }
    // The task remains the single planning lane through cancellation receipts.
    group.task = {cancel() {}}
    this.price(group).catch(error => {
      if (this.valid(group)) r.onDiagnostic('partition_prepare_failed', {message: error.message || String(error)})
    }).finally(() => {
      group.task = null
      if (!group.pool || !this.valid(group)) {
        const blocked = this.valid(group)
        this.release()
        // Releasing borrowed ownership changes availability. Record refusal
        // afterwards, otherwise our own refund immediately retries the group.
        if (blocked) {
          for (const row of group.rows.values()) r.blockPartitionJob(row)
          r.partitionQueue = r.partitionQueue.filter(job => {
            job.cells = job.cells.filter(cell => !group.required.has(job.geometry.key + ':' + cell.key))
            return job.cells.length > 0
          })
        }
      }
      if (!r.destroyed && !r.paused && !r.contextLost) { r.pumpPartitionRequests(); r.requestResources() }
    })
    return false
  }

  async price(group) {
    const r = this.renderer, keep = []
    let bytes = 0
    for (const [id, row] of group.rows) {
      if (!this.valid(group)) return
      const missing = row.cells.filter(cell => {
        const part = row.geometry.partitions.get(cell.key)
        if (part && part.allocation) keep.push(part.allocation)
        return !part && !(r.meshOutputPlan && r.meshOutputPlan.has(id, cell.key))
      })
      if (!missing.length) continue
      const task = group.task = r.options.createPartitionPlanTask && row.geometry.resourceId
        ? r.options.createPartitionPlanTask(row.geometry.resourceId, missing, row.geometry)
        : surface.createPartitionPlanTask(row.geometry.model, missing)
      const plan = await (task.promise || task.run())
      if (!this.valid(group)) return
      invariant(Array.isArray(plan) && plan.length === missing.length && plan.every((item, i) =>
        item.key === missing[i].key && Number.isSafeInteger(item.bytes) && item.bytes >= 0), 'Invalid partition output plan')
      for (const item of plan) { group.pending.set(id + ':' + item.key, item.bytes); bytes += item.bytes }
    }
    if (!this.valid(group)) return
    const sizes = Array.from(group.pending.values()).sort((a,b) => b-a)
    const minimum = sizes[0] || 0, preferred = sizes.slice(0,8).reduce((n,b) => n+b,0)
    if (bytes + minimum > r.partitionCapacityBytes) return
    r.prunePartitions(bytes + preferred, r.partitionCapacityBytes)
    const room = r.partitionCapacityBytes - r.partitionBytes - r.partitionReservedBytes - r.partitionCpuBytes - bytes
    if (room < minimum) return
    const reserve = work => OutputTransaction.reserve(r.resourceLedger, work, bytes, 'partition-output', 'partition-gpu', keep)
    const work = Math.min(preferred, room)
    group.pool = reserve(work) || (work > minimum ? reserve(minimum) : null)
    if (group.pool) {
      let charged = 0
      group.workspace = new ResourceWorkspace('partition-output', () => {
        r.partitionCpuBytes += group.workspace.bytes - charged
        charged = group.workspace.bytes
      })
      group.workspace.accept(group.pool.input)
      r.partitionReservedBytes += bytes
    }
  }

  release() {
    const group = this.current
    if (!group) return
    group.closed = true
    if (group.pool) {
      this.renderer.partitionReservedBytes -= group.pool.output.bytes
      group.workspace.retire(); group.pool.output.release(); group.pool = null
    }
    if (group.task) { group.task.cancel(); return }
    group.releases.splice(0).forEach(release => release())
    this.current = null
  }
}

module.exports = {PartitionGroups}
