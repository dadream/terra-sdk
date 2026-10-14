const {textureKeyString: key, invariant} = require('../../sdk/js/core/terra_globe_common')
const {parentTextureTile, descendantTextureTile, textureCellTransform} = require('../../sdk/js/imagery/terra_texture_tiles')
const {OutputTransaction} = require('../../sdk/js/resources/output_transaction')
const {ResourceWorkspace} = require('../../sdk/js/resources/resource_workspace')
const {UploadBudget} = require('./gl_allocation')
const {meshPartitionSource} = require('./mesh_partition_source')
const {intersectsCell} = require('../../sdk/js/terrain/terra_surface_plan')
const {geometryRequests} = require('./geometry_cache')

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
    this.inherited = new Map()
    this.borrowed = new Map()
    const images = new Set()
    this.states.forEach(state => {
      images.add(key(state.a)); images.add(key(state.b))
      for (let tile = parentTextureTile(state.cell); tile; tile = parentTextureTile(tile)) this.branches.add(key(tile))
    })
    for (const draw of renderer.displaySurface.current.draws) {
      if (draw.flags & 1) continue
      const id = geometryKey(draw), geometry = renderer.geometry.get(id)
      if (geometry && geometry.model) this.inherited.set(id, geometry)
    }
    this.releaseImages = Array.from(images, id => renderer.textures.cache.retain(id)).filter(Boolean)
  }

  valid() {
    const r = this.renderer
    return !this.closed && !r.destroyed && !r.contextLost && !r.paused &&
      this.mode === r.mode && this.generation === r.partitionGeneration
  }

  productionWindow() {
    return new UploadBudget(this.renderer.options.uploadBudgetBytes, this.renderer.options.uploadBudgetObjects)
  }

  geometryCost(draws) {
    const missing = new Map(Array.from(geometryRequests(draws, this.geometryKey))
      .filter(([key]) => !this.renderer.geometry.has(key)))
    return {bytes: Array.from(missing.values()).reduce((sum, bytes) => sum + bytes, 0), objects: missing.size}
  }

  needsLocalProduction(packet) {
    const cost = this.geometryCost(packet.draws)
    // This is only a known upload-work lower bound. UV prices and all actual
    // memory destinations are still checked after selecting a complete cut.
    const window = this.productionWindow(), requested = !window.fits(cost.bytes, cost.objects, false)
    this.production = {requested, bytes: cost.bytes, objects: cost.objects,
      maximumBytes: window.maximumBytes, maximumObjects: window.maximumObjects}
    return requested
  }

  productionGroups(packet, groups) {
    const draws = new Map(packet.draws.map(draw => [draw.resourceId, draw]))
    const window = this.productionWindow(), selected = []
    for (const {group, index} of groups) {
      const cost = this.geometryCost(group.after.map(id => draws.get(id)))
      // Coarsening has priority among groups which fit. An oversized first
      // group must not block independent work that can publish this window.
      if (!window.fits(cost.bytes, cost.objects, false)) continue
      window.take(cost.bytes, cost.objects)
      selected.push(index)
    }
    // When none fit, one indivisible group still progresses alone. Its seam
    // dependency cannot be split merely to meet a preferred work window.
    if (!selected.length && groups.length) {
      const {group, index} = groups[0], cost = this.geometryCost(group.after.map(id => draws.get(id)))
      window.take(cost.bytes, cost.objects)
      selected.push(index)
    }
    this.production = Object.assign({}, this.production, {groups: groups.length,
      preferredGroups: selected.length, preferredBytes: window.bytes, preferredObjects: window.objects})
    return selected.sort((a, b) => a - b)
  }

  draws(draws) {
    const r = this.renderer, result = [], seen = new Set()
    for (const draw of draws) {
      const id = this.geometryKey(draw)
      if (seen.has(id) || draw.flags & 1) continue
      seen.add(id)
      const source = draw.sourceTexture || draw.texture
      const geometry = this.inherited.get(id)
      const visit = tile => {
        const t = textureCellTransform(source, tile)
        // This is the complete immutable hull, never a camera-cropped set of
        // visible regions. New camera areas remain part of the handoff proof.
        if (geometry && geometry.model.hull && !intersectsCell(geometry.model.hull,
          -t.offsetX / t.scale, -t.offsetY / t.scale, (1 - t.offsetX) / t.scale, (1 - t.offsetY) / t.scale)) return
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
        const cell = Object.assign({}, draw, {geometryKey: id, sourceTexture: source, texture: tile,
          imageryTarget: target, imageryHandover: true, imageryCellScale: t.scale,
          imageryCellOffsetX: t.offsetX, imageryCellOffsetY: t.offsetY, imageryClipCell: tile.level > source.level})
        const parent = meshPartitionSource(r, geometry, cell)
        if (parent) {
          cell.imageryDirectClip = true
          cell.imageryIndexCell = parent.cell
          if (parent.part) this.borrowed.set(id + ':' + parent.cell, {geometry, key: parent.cell, part: parent.part})
        }
        result.push(cell)
      }
      visit(source)
    }
    return result
  }

  async admit(packet, producerBytes) {
    if (!this.valid()) return null
    const r = this.renderer, rows = new Map()
    const stats = r.meshPreparationStats || (r.meshPreparationStats = {
      attempts: 0, refusedBeforePricing: 0, refusedAfterPricing: 0, pricedMeshes: 0, pricedCells: 0,
      residentMeshes: 0, sampledMeshes: 0, batches: 0, progressSlices: 0})
    const current = this.attempt = stats.last = {planId: this.planId,
      meshes: new Set(packet.draws.map(this.geometryKey)).size,
      producerBytes, knownPartitionBytes: 0, pricedMeshes: 0, residentMeshes: 0, sampledMeshes: 0,
      batches: 0, progressSlices: 0, production: this.production, state: 'checking'}
    ++stats.attempts
    this.capacityShortfallBytes = 0
    const footprint = this.draws(packet.draws)
    current.inheritedMeshes = new Set(footprint.filter(draw => this.inherited.has(draw.geometryKey)).map(draw => draw.geometryKey)).size
    current.directCoverageCells = footprint.filter(draw => draw.imageryDirectClip).length
    for (const draw of footprint) {
      if (!draw.imageryClipCell || draw.imageryDirectClip) continue
      if (!rows.has(draw.geometryKey)) rows.set(draw.geometryKey, {draw, cells: []})
      rows.get(draw.geometryKey).cells.push(r.partitionCell(draw))
    }
    this.required = rows
    const requests = geometryRequests(packet.draws, this.geometryKey)
    const workspace = this.preparationWorkspace = new ResourceWorkspace('mesh-preparation')
    this.preparationHolds = []
    for (const id of requests.keys()) {
      const hold = r.geometry.retain(id)
      if (hold) this.preparationHolds.push(hold)
    }
    let scratchBytes = 0
    const unpriced = () => Array.from(rows, ([id, row]) => ({geometryKey: id, draw: row.draw,
      cells: row.cells.filter(cell => !this.rows.get(id).prices.has(cell.key))})).filter(row => row.cells.length)
    for (const [id, row] of rows) {
      if (!this.rows.has(id)) this.rows.set(id, {prices: new Map()})
      const geometry = r.geometry.get(id), prices = this.rows.get(id).prices
      for (const cell of row.cells) {
        const part = geometry && geometry.partitions.get(cell.key)
        if (part) prices.set(cell.key, part.byteSize || 0)
      }
    }
    const fundKnown = () => {
      if (!this.valid()) return false
      const {bytes, reused} = this.requirements(true)
      current.knownPartitionBytes = bytes
      this.reused = reused
      if (r.partitionReservedBytes + r.partitionCpuBytes + 2 * bytes > r.partitionCapacityBytes) return false
      const plan = r.geometry.planBatch(requests, producerBytes + 2 * bytes + r.indices.quote(packet),
        Array.from(reused.values(), item => item.part.allocation).filter(Boolean))
      if (!plan) return false
      // Pricing and materialization are sequential stages of the same work.
      // Fund their maximum, not their sum. Unknown UV costs are a lower bound;
      // completed prices grow the owned envelope before more pricing proceeds.
      const needed = Math.max(plan.bytes, scratchBytes)
      const growth = Math.max(0, needed - workspace.bytes)
      if (growth) {
        const refusal = {}
        let credit = r.resourceLedger.reserve(workspace.owner, growth, plan.victims, plan.keep, [], refusal)
        if (!credit && r.textures.withdrawShare && r.textures.withdrawShare(true)) {
          // Unused imagery grants refund immediately. Displayed images keep
          // their holds until a complete coarser replacement is submitted.
          if (r.options.onImageryPlanningChange) r.options.onImageryPlanningChange()
          credit = r.resourceLedger.reserve(workspace.owner, growth, plan.victims, plan.keep, [], refusal)
        }
        if (!credit) { this.capacityShortfallBytes = refusal.shortfallBytes || 0; return false }
        this.capacityShortfallBytes = 0
        workspace.accept(credit)
      }
      current.fundedBytes = workspace.bytes
      current.scratchBytes = scratchBytes
      return true
    }
    const refuse = () => {
      if (this.valid()) {
        ++stats[current.pricedMeshes ? 'refusedAfterPricing' : 'refusedBeforePricing']
        current.state = 'refused'
      } else current.state = 'cancelled'
      return null
    }
    try {
      const initial = unpriced()
      if (initial.length) {
        invariant(typeof r.options.meshPartitionWorkspaceBytes === 'function', 'Prepared UV workspace quote is required')
        scratchBytes = r.options.meshPartitionWorkspaceBytes(initial)
      }
      r.resourceLedger.size(scratchBytes)
      if (!fundKnown()) {
        const pending = r.resourceLedger.reclamation.pending
        if (pending) await pending
        if (!fundKnown()) return refuse()
      }
      for (;;) {
        const batch = unpriced()
        if (!batch.length) break
        if (!this.valid()) return null
        let cursor = 0, stopped = false, task, value
        const scratch = scratchBytes ? workspace.take(scratchBytes) : null
        invariant(!scratchBytes || scratch, 'Prepared UV workspace was not funded')
        current.state = 'pricing'; ++current.batches; ++stats.batches
        try {
          if (scratch) scratch.mark('resident')
          task = this.task = r.options.createMeshPartitionPlanTask(this.planId, batch, completed => {
            if (!this.valid()) return false
            ++current.progressSlices; ++stats.progressSlices
            if (!completed.length) return true
            for (const result of completed) {
              const row = batch[cursor++]
              invariant(row && result.resourceId === row.draw.resourceId &&
                ['resident', 'sampled'].includes(result.source) && Array.isArray(result.prices) &&
                result.prices.length === row.cells.length && result.prices.every((item, i) =>
                  item.key === row.cells[i].key && Number.isSafeInteger(item.bytes) && item.bytes >= 0),
              'Invalid prepared UV costs')
              const prices = this.rows.get(row.geometryKey).prices
              result.prices.forEach(item => prices.set(item.key, item.bytes))
              ++stats.pricedMeshes; stats.pricedCells += row.cells.length; ++current.pricedMeshes
              const source = result.source + 'Meshes'
              ++stats[source]; ++current[source]
            }
            // Stop at a bounded producer slice if the complete known output no
            // longer fits. The running scratch keeps its loan until its receipt.
            stopped = !fundKnown()
            return !stopped
          }, scratch)
          value = await task.promise
        } finally {
          if (this.task === task) this.task = null
          if (scratch) scratch.release()
        }
        if (!this.valid() || !value && !stopped) return null
        if (!fundKnown()) {
          const pending = r.resourceLedger.reclamation.pending
          if (pending) await pending
          if (!fundKnown()) return refuse()
        }
        invariant(stopped || cursor === batch.length, 'Incomplete prepared UV batch')
      }
      current.state = 'priced'
      // A successful quote must leave this continuation with all destinations
      // funded. Yielding a boolean here lets another producer spend the same
      // capacity before MeshFrames can acquire the complete replacement group.
      const outputs = this.fund(packet, producerBytes)
      if (outputs) return outputs
      const pending = r.resourceLedger.reclamation.pending
      if (!pending) return null
      await pending
      return this.fund(packet, producerBytes)
    } finally { this.releasePreparation() }
  }

  releasePreparation() {
    if (this.preparationWorkspace) this.preparationWorkspace.retire()
    this.preparationWorkspace = null
    if (this.preparationHolds) this.preparationHolds.splice(0).forEach(release => release())
  }

  requirements(partial = false) {
    const r = this.renderer, missing = new Map(), reused = new Map(this.borrowed)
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

  fund(packet, producerBytes) {
    if (!this.valid()) return null
    const r = this.renderer, {missing, reused, bytes} = this.requirements()
    this.attempt.state = 'capacity-refused'
    this.reused = reused // Local eviction must preserve these destinations too.
    if (2 * bytes > r.partitionCapacityBytes) return null
    r.prunePartitions(2 * bytes, r.partitionCapacityBytes)
    if (r.partitionBytes + r.partitionReservedBytes + r.partitionCpuBytes + 2 * bytes > r.partitionCapacityBytes) return null
    const refusal = {}
    const indexBytes = r.indices.quote(packet)
    const outputs = this.preparationWorkspace.fund(0, funding => r.geometry.reserveBatch(geometryRequests(packet.draws,
      this.geometryKey), producerBytes + 2 * bytes + indexBytes, 'mesh-transfer',
      Array.from(reused.values(), item => item.part.allocation).filter(Boolean), funding, refusal))
    if (!outputs) { this.capacityShortfallBytes = refusal.shortfallBytes || 0; return null }
    r.indices.fund(outputs, indexBytes)
    this.capacityShortfallBytes = 0
    if (r.textures.resourceShare) r.textures.resourceShare.pressured = false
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

  protects(id, cell) { return !this.closed && (this.reused.has(id + ':' + cell) || this.requiredKeys.has(id + ':' + cell) ||
    this.borrowed.has(id + ':' + cell)) }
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
    this.releasePreparation()
    const r = this.renderer
    if (this.pool) {
      r.partitionCpuBytes -= this.pool.input.bytes; r.partitionReservedBytes -= this.pool.output.bytes
      this.pool.release()
    }
    this.releaseImages.splice(0).forEach(release => release())
    this.rows.clear(); this.pending.clear(); this.reused.clear(); this.requiredKeys.clear(); this.inherited.clear(); this.borrowed.clear()
    if (r.meshOutputPlan === this) {
      r.meshOutputPlan = null
      // The submitted cut can now refine beyond its frozen handoff footprint.
      // A receipt may be the last event when every desired image is resident.
      if (active) r.requestRender()
    }
  }
}

module.exports = {MeshOutputPlan}
