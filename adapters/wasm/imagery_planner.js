const {ImageryAdapter} = require('../../sdk/js/imagery/terra_imagery_adapter')
const {invariant} = require('../../sdk/js/core/terra_globe_common')
const {CooperativeTask} = require('../../sdk/js/runtime/cooperative_task')
const {textureCellTransform} = require('../../sdk/js/imagery/terra_texture_tiles')
const wasmLoader = require('./terra_wasm')
const {requireStatus} = require('./abi_status')

// One owner for a persistent native tree, its source mapping and input snapshot.
// Distinct owners can interleave steps; a newer task cancels only this owner's
// previous packing/continuation. No terrain or image payload is duplicated here.
class ImageryPlanner {
  constructor(abi) {
    this.abi = abi
    this.tasks = new Set()
    this.closed = false
    const pointer = abi.alloc(4)
    try {
      requireStatus(abi.module.call('terra_open_imagery', abi.context, pointer), 'terra_open_imagery')
      this.id = abi.module.refreshMemory().dataView.getUint32(pointer, true)
      abi.imageryPlanners.add(this)
    } catch (error) {
      if (this.id) abi.module.call('terra_close_imagery', abi.context, this.id)
      throw error
    } finally { abi.free(pointer) }
  }

  assertOpen() { invariant(!this.closed && this.abi.context, 'Imagery planner is closed') }

  call(name, ...args) {
    this.assertOpen()
    requireStatus(this.abi.module.call(name, this.abi.context, this.id, ...args), name)
  }

  cancelTasks() { for (const task of Array.from(this.tasks)) task.cancel() }

  invalidate() {
    if (this.closed) return
    this.closed = true
    this.cancelTasks()
    this.input = this.adapter = this.output = null
    this.abi.imageryPlanners.delete(this)
  }

  destroy() {
    if (this.closed) return
    try { this.call('terra_close_imagery') }
    finally { this.invalidate() }
  }

  plan(draws, measureDraw, options) {
    this.assertOpen()
    this.cancelTasks()
    const steps = this.steps(draws, measureDraw, options)
    let result = steps.next()
    while (!result.done) result = steps.next()
    return result.value
  }

  createTask(draws, measureDraw, options) {
    this.assertOpen()
    this.cancelTasks()
    const owner = this
    let task
    function* work() {
      try { return yield* owner.steps(draws, measureDraw, {...options, incremental: true}) }
      finally { owner.tasks.delete(task) }
    }
    task = new CooperativeTask(work())
    const cancel = task.cancel.bind(task)
    task.cancel = () => { this.tasks.delete(task); cancel() }
    this.tasks.add(task)
    return task
  }

  *steps(draws, measureDraw, options) {
    invariant(this.abi.imageryLayout, 'Core imagery planning is unavailable')
    this.assertOpen()
    const value = options || {}, descriptor = value.descriptor || {}
    const signature = JSON.stringify(descriptor)
    if (value.continuation) {
      invariant(this.input && signature === this.signature, 'Imagery continuation has no matching input')
      return this.continuePlan(this.input.draws, this.input.options)
    }
    this.input = this.output = null
    this.adapter = new ImageryAdapter(descriptor)
    if (this.signature !== signature || value.resetHistory) {
      this.call('terra_reset_imagery')
      this.signature = signature
    }
    const surfaces = []
    let regionCount = 0, hullCount = 0
    for (let index = 0; index < draws.length; ++index) {
      const draw = draws[index]
      const m = measureDraw(draw)
      if (m.visible) {
        const regions = m.regions || [{ uv: m.bounds, pixelsPerUv: m.pixelsPerUv }]
        const hull = m.hull || []
        surfaces.push({draw, index, regions, hull, firstRegion: regionCount, firstHull: hullCount})
        regionCount += regions.length; hullCount += hull.length
      }
      if (value.incremental && (index + 1) % 64 === 0) yield
    }
    const pointers = []
    const alloc = bytes => {
      if (!bytes) return 0
      const pointer = this.abi.alloc(bytes); pointers.push(pointer); return pointer
    }
    try {
      const optionPointer = alloc(48), surfacePointer = alloc(surfaces.length * 48)
      const regionPointer = alloc(regionCount * 168), hullPointer = alloc(hullCount * 16)
      let view = this.abi.module.refreshMemory().dataView
      view.setUint32(optionPointer, 48, true); view.setUint32(optionPointer + 4, wasmLoader.TERRA_ABI_VERSION, true)
      view.setUint32(optionPointer + 8, this.adapter.tileSize, true)
      view.setUint32(optionPointer + 12, this.adapter.maximumDepth, true)
      view.setFloat64(optionPointer + 16, value.targetPixelError || 1.25, true)
      view.setUint32(optionPointer + 24, value.maximumTextures || 214, true)
      view.setUint32(optionPointer + 28, draws.length +
        (Number.isInteger(value.maximumDraws) ? value.maximumDraws : 512), true)
      view.setUint32(optionPointer + 32, descriptor.level_zero_columns, true)
      view.setUint32(optionPointer + 36, descriptor.level_zero_rows, true)
      view.setUint32(optionPointer + 40, descriptor.maximum_level, true)
      view.setUint32(optionPointer + 44, 0, true)
      for (let i = 0; i < surfaces.length; ++i) {
        const surface = surfaces[i]
        const offset = surfacePointer + i * 48, tile = surface.draw.textureNode
        view.setUint32(offset, 48, true); view.setUint32(offset + 4, surface.index, true)
        view.setUint32(offset + 8, tile.level, true); view.setInt32(offset + 12, tile.root, true)
        view.setInt32(offset + 16, tile.row, true); view.setInt32(offset + 20, tile.column, true)
        view.setUint32(offset + 24, surface.firstRegion, true); view.setUint32(offset + 28, surface.regions.length, true)
        view.setUint32(offset + 32, surface.firstHull, true); view.setUint32(offset + 36, surface.hull.length, true)
        view.setUint32(offset + 40, value.detached ? 0 : surface.draw.resourceId || 0, true); view.setUint32(offset + 44, 0, true)
        if (value.incremental && (i + 1) % 64 === 0) { yield; view = this.abi.module.refreshMemory().dataView }
      }
      let written = 0
      for (const surface of surfaces) for (const region of surface.regions) {
        const offset = regionPointer + written * 168, uv = region.uv
        view.setFloat64(offset, uv.minimumU, true); view.setFloat64(offset + 8, uv.minimumV, true)
        view.setFloat64(offset + 16, uv.maximumU, true); view.setFloat64(offset + 24, uv.maximumV, true)
        view.setFloat64(offset + 32, region.pixelsPerUv, true)
        for (let j = 0; j < 9; ++j) view.setFloat64(offset + 40 + j * 8, region.projection ? region.projection[j] : 0, true)
        for (let j = 0; j < 3; ++j) {
          view.setFloat64(offset + 112 + j * 16, region.triangle ? region.triangle[j][0] : 0, true)
          view.setFloat64(offset + 120 + j * 16, region.triangle ? region.triangle[j][1] : 0, true)
        }
        view.setFloat64(offset + 160, region.numeratorBound === undefined ? -1 : region.numeratorBound, true)
        ++written
        if (value.incremental && written % 256 === 0) { yield; view = this.abi.module.refreshMemory().dataView }
      }
      written = 0
      for (const surface of surfaces) for (const point of surface.hull) {
        view.setFloat64(hullPointer + written * 16, point[0], true)
        view.setFloat64(hullPointer + written * 16 + 8, point[1], true)
        ++written
        if (value.incremental && written % 256 === 0) { yield; view = this.abi.module.refreshMemory().dataView }
      }
      const method = value.incremental ? 'terra_begin_imagery' : 'terra_plan_imagery'
      requireStatus(this.abi.module.call(method, this.abi.context, this.id, optionPointer,
        surfacePointer, surfaces.length, regionPointer, regionCount, hullPointer, hullCount),
      method)
      this.sourceDrawCount = surfaces.length
      this.input = {draws: draws.slice(), options: value}
      if (value.incremental) {
        const done = alloc(4)
        let rounds = 0
        do {
          requireStatus(this.abi.module.call('terra_step_imagery', this.abi.context, this.id, 16, 64, 4, done), 'terra_step_imagery')
          if (this.abi.module.refreshMemory().dataView.getUint32(done, true) || ++rounds >= (value.maximumRounds || Infinity)) break
          yield
        } while (true)
      }
      return this.readPlan(draws, value)
    } finally { pointers.forEach(pointer => this.abi.free(pointer)) }
  }

  continuePlan(draws, options) {
    const pointer = this.abi.alloc(4)
    try {
      requireStatus(this.abi.module.call('terra_step_imagery', this.abi.context, this.id, 16, 64, 4, pointer), 'terra_step_imagery')
      return this.readPlan(draws, options)
    } finally { this.abi.free(pointer) }
  }

  readPlan(draws, value) {
    const qualityPointer = this.abi.alloc(56)
    try {
      let view = this.abi.module.refreshMemory().dataView
      view.setUint32(qualityPointer, 56, true)
      requireStatus(this.abi.module.call('terra_get_imagery_quality', this.abi.context, this.id, qualityPointer), 'terra_get_imagery_quality')
      view = this.abi.module.refreshMemory().dataView
      // Copy scalars before draw readback can allocate or grow Wasm memory.
      const requested = view.getFloat64(qualityPointer + 8, true)
      const textureCount = view.getUint32(qualityPointer + 32, true)
      const drawCount = view.getUint32(qualityPointer + 36, true)
      const cachedNodeCount = view.getUint32(qualityPointer + 40, true)
      const flags = view.getUint32(qualityPointer + 44, true)
      const revision = `${view.getUint32(qualityPointer + 52, true)}:${view.getUint32(qualityPointer + 48, true)}`
      if (!this.output || this.output.revision !== revision || this.output.requested !== requested) {
        const buffer = this.abi.copyVector('terra_get_imagery_draws', 32, [this.id])
        const output = new DataView(buffer), result = []
        const selectedLevels = []
        for (let offset = 0; offset < buffer.byteLength; offset += 32) {
          const source = draws[output.getUint32(offset + 4, true)]
          invariant(source, 'Core imagery returned an invalid draw index')
          const node = { level: output.getUint32(offset + 8, true), root: output.getInt32(offset + 12, true),
            row: output.getInt32(offset + 16, true), column: output.getInt32(offset + 20, true) }
          const nodeError = output.getFloat64(offset + 24, true)
          const coarseRoot = node.level === 0 && this.adapter.levelOffset > 0 &&
            this.adapter.source.maximum_level >= this.adapter.levelOffset &&
            nodeError * Math.pow(2, this.adapter.levelOffset) <= (value.targetPixelError || 1.25)
          const binding = this.adapter.bind(node, coarseRoot ? 0 : undefined)
          const tile = binding.resource
          const t = textureCellTransform(source.texture, tile)
          const error = nodeError * this.adapter.tileSize / binding.effectivePixels
          selectedLevels.push(tile.level)
          result.push(Object.assign({}, source, { texture: tile, textureNode: node, binding, sourceTexture: source.texture,
            imageryCellScale: t.scale, imageryCellOffsetX: t.offsetX, imageryCellOffsetY: t.offsetY,
            imageryClipCell: tile.level > source.texture.level, imageryCoverageDraw: false,
            imageryPixelError: error, imageryPriority: error, imageryDesiredLevel: tile.level,
            imageryCapacityCoarsened: !!(flags & 19) && error > requested }))
        }
        const textureCount = new Set(result.map(draw => `${draw.texture.level}/${draw.texture.row}/${draw.texture.column}`)).size
        this.output = {revision, draws: result, requested, capacity: !!(flags & 19), metrics: {
          measuredMaxPixelError: result.reduce((m, draw) => Math.max(m, draw.imageryPixelError), 0),
          renderedDrawCount: result.length, desiredDrawCount: result.length,
          selectedTextureCount: textureCount, desiredTextureCount: textureCount,
          selectedLevelMinimum: selectedLevels.length ? selectedLevels.reduce((a, b) => Math.min(a, b)) : null,
          selectedLevelMaximum: selectedLevels.length ? selectedLevels.reduce((a, b) => Math.max(a, b)) : null,
          clippedDrawCount: result.filter(draw => draw.imageryClipCell).length,
          coarsenedDrawCount: result.filter(draw => draw.texture.level < draw.sourceTexture.level).length
        }}
      }
      const snapshot = this.output, capacity = !!(flags & 19), metrics = snapshot.metrics
      invariant(metrics.selectedTextureCount === textureCount && snapshot.draws.length === drawCount,
        'Core and source adapter disagree about physical imagery resources')
      if (snapshot.capacity !== capacity) {
        // Previously returned plans own their rows. A changed diagnostic must
        // not mutate a snapshot retained by another stage of the pipeline.
        snapshot.draws = snapshot.draws.map(draw => ({...draw,
          imageryCapacityCoarsened: capacity && draw.imageryPixelError > requested}))
        snapshot.capacity = capacity
      }
      return { draws: snapshot.draws, coverageDraws: [], levels: new Set(), quality: {
        ...metrics, targetPixelError: requested,
        feasiblePixelError: Math.max(requested, metrics.measuredMaxPixelError),
        sourceDrawCount: this.sourceDrawCount,
        maximumTextureCount: value.maximumTextures || 214, desiredTextureCountIsUpperBound: false,
        coverageDrawCount: 0, coverageGuaranteed: true, limitedByBudget: capacity,
        planningComplete: !(flags & 32), rebuilding: !!(flags & 64), limitedByPartitionBudget: !!(flags & 16),
        limitedByTextureBudget: !!(flags & 1), limitedByLevel: !!(flags & 4), limitedByProjection: !!(flags & 8),
        meetsTarget: metrics.measuredMaxPixelError <= requested * 1.001, spatialCut: true, planner: 'terra-core',
        cachedNodeCount
      } }
    } finally { this.abi.free(qualityPointer) }
  }

  accept(plan, epoch) {
    this.assertOpen()
    const tiles = plan ? Array.from(new Map(plan.draws.flatMap(draw => this.adapter.nodesForResource(draw.texture).filter(node => node.root === draw.textureNode.root)).map(node => [`${node.level}/${node.row}/${node.column}`, node])).values()) : []
    const pointer = tiles.length ? this.abi.alloc(tiles.length * 32) : 0
    try {
      const view = this.abi.module.refreshMemory().dataView
      tiles.forEach((tile, i) => {
        const offset = pointer + i * 32
        view.setUint32(offset, 32, true); view.setUint32(offset + 4, 0, true)
        view.setUint32(offset + 8, tile.level, true); view.setInt32(offset + 12, tile.root, true)
        view.setInt32(offset + 16, tile.row, true); view.setInt32(offset + 20, tile.column, true)
        view.setFloat64(offset + 24, 0, true)
      })
      requireStatus(this.abi.module.call('terra_accept_imagery', this.abi.context, this.id, pointer, tiles.length, epoch), 'terra_accept_imagery')
    } finally { if (pointer) this.abi.free(pointer) }
  }

  reset() {
    this.assertOpen()
    this.cancelTasks()
    this.call('terra_reset_imagery')
    this.signature = null; this.input = this.output = null; this.sourceDrawCount = 0
  }

}

module.exports = {ImageryPlanner}
