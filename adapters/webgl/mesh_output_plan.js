const {textureKeyString: key, invariant} = require('../../sdk/js/core/terra_globe_common')
const {parentTextureTile, descendantTextureTile, textureCellTransform} = require('../../sdk/js/imagery/terra_texture_tiles')
const {OutputTransaction} = require('../../sdk/js/resources/output_transaction')
const {createPartitionPlanTask} = require('../../sdk/js/terrain/terra_surface_plan')

// One terrain publication inherits a fixed spatial imagery cut. Later imagery
// goals cannot enlarge its prerequisites while its meshes are being produced.
class MeshOutputPlan {
  constructor(renderer, packet, geometryKey) {
    this.renderer = renderer
    this.planId = packet.nativePlan.id
    this.geometryKey = geometryKey
    this.generation = renderer.partitionGeneration
    this.mode = renderer.mode
    this.states = new Map()
    renderer.presentation.cells.forEach(state => {
      // A completed coarsening fade no longer needs its old child footprint.
      const cell = key(state.a) === key(state.b) && state.b.level < state.cell.level ? state.b : state.cell
      this.states.set(key(cell), Object.assign({}, state, {cell}))
    })
    this.branches = new Set()
    this.rows = new Map()
    this.pending = new Map()
    this.requiredKeys = new Set()
    this.reused = new Map()
    const images = new Set()
    this.states.forEach(state => {
      images.add(key(state.a)); images.add(key(state.b))
      for (let tile = parentTextureTile(state.cell); tile; tile = parentTextureTile(tile)) this.branches.add(key(tile))
    })
    this.releaseImages = Array.from(images, id => renderer.textures.cache.retain(id)).filter(Boolean)
  }

  valid() {
    const r = this.renderer
    return !this.closed && !r.destroyed && !r.contextLost && !r.paused &&
      this.mode === r.mode && this.generation === r.partitionGeneration
  }

  draws(draws) {
    const r = this.renderer, result = [], seen = new Set()
    for (const draw of draws) {
      const id = this.geometryKey(draw)
      if (seen.has(id) || draw.flags & 1) continue
      seen.add(id)
      const source = draw.sourceTexture || draw.texture
      const visit = tile => {
        if (this.branches.has(key(tile))) {
          for (let row = 0; row < 2; ++row) for (let column = 0; column < 2; ++column)
            visit(descendantTextureTile(tile, 1, row, column))
          return
        }
        let state
        for (let parent = tile; parent && !state; parent = parentTextureTile(parent)) state = this.states.get(key(parent))
        const textures = this.renderer.textures
        let target
        // A provisional root is coverage, not permission to discard detail.
        // Coarsening needs current-view error proof on this geometry. Finer
        // goals outside the fixed footprint wait for the next handoff.
        for (let parent = tile; parent && !target; parent = parentTextureTile(parent))
          if (textures.targetDesired.has(key(parent)) && textures.gpuReady(key(parent)) &&
              (!state || parent.level >= Math.max(state.a.level, state.b.level) ||
                r.plannedCameraVersion === r.cameraVersion &&
                r.measureTextureDraw(draw, parent.level) <= (r.options.imageryPixelError || 1.25))) target = parent
        target = target || (state ? state.b : textures.presentationTileFor(tile))
        const t = textureCellTransform(source, tile)
        result.push(Object.assign({}, draw, {geometryKey: id, sourceTexture: source, texture: tile,
          imageryTarget: target, imageryHandover: true, imageryCellScale: t.scale,
          imageryCellOffsetX: t.offsetX, imageryCellOffsetY: t.offsetY, imageryClipCell: tile.level > source.level}))
      }
      visit(source)
    }
    return result
  }

  async prepare(packet, producerBytes) {
    if (!this.valid()) return false
    const r = this.renderer, rows = new Map()
    const stats = r.meshPreparationStats || (r.meshPreparationStats = {
      attempts: 0, refusedBeforePricing: 0, refusedAfterPricing: 0, pricedMeshes: 0, pricedCells: 0,
      residentMeshes: 0, sampledMeshes: 0})
    const current = this.attempt = stats.last = {planId: this.planId,
      meshes: new Set(packet.draws.map(this.geometryKey)).size,
      producerBytes, knownPartitionBytes: 0, pricedMeshes: 0, residentMeshes: 0, sampledMeshes: 0, state: 'checking'}
    ++stats.attempts
    for (const draw of this.draws(packet.draws)) {
      if (!draw.imageryClipCell) continue
      if (!rows.has(draw.geometryKey)) rows.set(draw.geometryKey, {draw, cells: []})
      rows.get(draw.geometryKey).cells.push(r.partitionCell(draw))
    }
    this.required = rows
    const requests = new Map(packet.draws.map(draw => [this.geometryKey(draw), draw.vertexCount * 20]))
    const feasible = async () => {
      const check = () => {
        if (!this.valid()) return false
        const {bytes, reused} = this.requirements(true)
        current.knownPartitionBytes = bytes
        // Unpriced cells contribute zero: this is only a rejection lower bound.
        // Keep old display ownership, borrowed destinations and pending work in
        // the estimate. Actual output credit is still acquired after all costs.
        return r.partitionReservedBytes + r.partitionCpuBytes + 2 * bytes <= r.partitionCapacityBytes &&
          r.geometry.canReserveBatch(requests, producerBytes + 2 * bytes,
            Array.from(reused.values(), item => item.part.allocation).filter(Boolean))
      }
      if (check()) return true
      const pending = r.resourceLedger.reclamation.pending
      if (pending) { await pending; if (check()) return true }
      if (this.valid()) {
        ++stats[current.pricedMeshes ? 'refusedAfterPricing' : 'refusedBeforePricing']
        current.state = 'refused'
      } else current.state = 'cancelled'
      return false
    }
    if (!await feasible()) return false
    for (const [id, row] of rows) {
      if (this.rows.has(id)) continue
      const geometry = r.geometry.get(id), prices = []
      const missing = row.cells.filter(cell => {
        const part = geometry && geometry.partitions.get(cell.key)
        if (part) prices.push({key: cell.key, bytes: part.byteSize || 0})
        return !part
      })
      if (missing.length) {
        if (!this.valid()) return false
        const cells = missing
        current.state = 'pricing'
        // An unchanged immutable resource already owns its UV model. Retain
        // its cache allocation through cancellation/retirement, then reuse the
        // same cost path and topology cache as imagery-only updates. Only new
        // geometry needs Native UV sampling before materialization.
        const release = geometry && geometry.model ? r.geometry.retain(id) : null
        let task, value
        try {
          task = this.task = release ? (r.options.createPartitionPlanTask && geometry.resourceId
            ? r.options.createPartitionPlanTask(geometry.resourceId, cells, geometry)
            : createPartitionPlanTask(geometry.model, cells))
            : r.options.createPreparedPartitionTask(this.planId, row.draw, cells)
          value = await (task.promise || task.run())
        } finally {
          if (release) release()
          if (this.task === task) this.task = null
        }
        if (!this.valid() || !value) return false
        invariant(value.length === cells.length && value.every((item, i) => item.key === cells[i].key &&
          Number.isSafeInteger(item.bytes) && item.bytes >= 0), 'Invalid prepared UV costs')
        ++stats.pricedMeshes; stats.pricedCells += cells.length; ++current.pricedMeshes
        const source = release ? 'residentMeshes' : 'sampledMeshes'
        ++stats[source]; ++current[source]
        prices.push(...value)
      }
      this.rows.set(id, {cells: row.cells, prices: new Map(prices.map(item => [item.key, item.bytes]))})
      if (!await feasible()) return false
    }
    current.state = 'priced'
    return this.valid()
  }

  requirements(partial = false) {
    const r = this.renderer, missing = new Map(), reused = new Map()
    let bytes = 0
    for (const [id, row] of this.required) {
      const entry = r.geometry.entries.get(id), geometry = entry && entry.value, priced = this.rows.get(id)
      for (const cell of row.cells) {
        const part = geometry && geometry.partitions.get(cell.key), label = id + ':' + cell.key
        if (part) reused.set(label, {geometry, key: cell.key, part})
        else if (priced && priced.prices.has(cell.key)) {
          const size = priced.prices.get(cell.key); missing.set(label, size); bytes += size
        } else invariant(partial, 'Mesh output cell was not priced')
      }
    }
    return {missing, reused, bytes}
  }

  reserve(packet, producerBytes) {
    if (!this.valid()) return null
    const r = this.renderer, {missing, reused, bytes} = this.requirements()
    this.attempt.state = 'capacity-refused'
    this.reused = reused // Local eviction must preserve these destinations too.
    if (2 * bytes > r.partitionCapacityBytes) return null
    r.prunePartitions(2 * bytes, r.partitionCapacityBytes)
    if (r.partitionBytes + r.partitionReservedBytes + r.partitionCpuBytes + 2 * bytes > r.partitionCapacityBytes) return null
    const outputs = r.geometry.reserveBatch(new Map(packet.draws.map(draw =>
      [this.geometryKey(draw), draw.vertexCount * 20])), producerBytes + 2 * bytes, 'mesh-transfer',
      Array.from(reused.values(), item => item.part.allocation).filter(Boolean))
    if (!outputs) return null
    this.attempt.state = 'admitted'
    this.pool = new OutputTransaction(outputs.credit.split(bytes, 'reserved', 'partition-output'),
      outputs.credit.split(bytes, 'reserved', 'partition-gpu'))
    this.pending = missing
    this.requiredKeys = new Set([...missing.keys(), ...reused.keys()])
    r.partitionCpuBytes += bytes; r.partitionReservedBytes += bytes
    const valid = outputs.valid, release = outputs.release
    outputs.valid = () => this.valid() && valid() && Array.from(reused.values()).every(item =>
      item.geometry.partitions.get(item.key) === item.part)
    outputs.release = () => { release(); this.release() }
    return outputs
  }

  protects(id, cell) { return !this.closed && (this.reused.has(id + ':' + cell) || this.requiredKeys.has(id + ':' + cell)) }
  has(id, cell) { return !this.closed && this.pending.has(id + ':' + cell) }
  take(id, cells) {
    if (!this.pool || !cells.every(cell => this.has(id, cell.key))) return null
    const plan = cells.map(cell => ({key: cell.key, bytes: this.pending.get(id + ':' + cell.key)}))
    const bytes = plan.reduce((sum, cell) => sum + cell.bytes, 0)
    cells.forEach(cell => this.pending.delete(id + ':' + cell.key))
    return {plan, bytes, output: new OutputTransaction(this.pool.input.split(bytes), this.pool.output.split(bytes))}
  }

  release() {
    if (this.closed) return
    const active = this.valid()
    this.closed = true
    if (this.attempt && ['checking', 'pricing'].includes(this.attempt.state)) this.attempt.state = 'cancelled'
    if (this.task) this.task.cancel()
    const r = this.renderer
    if (this.pool) {
      r.partitionCpuBytes -= this.pool.input.bytes; r.partitionReservedBytes -= this.pool.output.bytes
      this.pool.release()
    }
    this.releaseImages.splice(0).forEach(release => release())
    this.rows.clear(); this.pending.clear(); this.reused.clear(); this.requiredKeys.clear()
    if (r.meshOutputPlan === this) {
      r.meshOutputPlan = null
      // The submitted cut can now refine beyond its frozen handoff footprint.
      // A receipt may be the last event when every desired image is resident.
      if (active) r.requestRender()
    }
  }
}

module.exports = {MeshOutputPlan}
