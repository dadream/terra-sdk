const {NativePayloadBudget} = require('../../sdk/js/resources/native_payload_budget')
const {runHeightWork} = require('../../sdk/js/terrain/height_work')
const { ImageryAdapter } = require('../../sdk/js/imagery/terra_imagery_adapter')
const wasmLoader = require('./terra_wasm')
const { invariant } = require('../../sdk/js/core/terra_globe_common')
const { CooperativeTask } = require('../../sdk/js/runtime/cooperative_task')
const { NativeMeshBudget } = require('../../sdk/js/resources/native_mesh_budget')
const surfacePlan = require('../../sdk/js/terrain/terra_surface_plan')
const {createPreparedPartitionTask} = require('./prepared_partitions')
const {createPreparedSurfaceTask} = require('./prepared_surface')
const { textureCellTransform } = require('../../sdk/js/imagery/terra_texture_tiles')
const {terrainRecordBytes} = require('../../sdk/js/terrain/terrain_record')
const BOUNDARY = {
  bytes: 'terra_mesh_replacement_work_bytes', begin: 'terra_begin_mesh_replacement',
  step: 'terra_step_mesh_replacement', get: 'terra_get_mesh_replacement', end: 'terra_end_mesh_replacement'
}
const STATUS_OK = 0
const STATUS_BUFFER_TOO_SMALL = 6
const TRANSFORM_PLANAR = 1
const TRANSFORM_CYLINDRICAL = 2

const ABI_LAYOUT = {
  manifest: 72,
  viewport: 24,
  camera: 40,
  cameraSnapshot: 160,
  terrainSample: 64,
  heightQuery: 112,
  heightRegion: 104,
  key: 16,
  texture: 16,
  request: 24,
  decision: 32,
  draw: 88,
  frame: 224,
  stats: 56,
  atmosphereParameters: 32,
  atmosphereResult: 72
}

function statusError(operation, status, detail) {
  const suffix = detail ? `: ${detail}` : ''
  return Object.assign(new Error(
    `${operation} failed with Terra status ${status}${suffix}`), {status})
}

function requireStatus(status, operation, allowed) {
  const accepted = allowed || [STATUS_OK]
  if (accepted.indexOf(status) < 0) {
    throw statusError(operation, status)
  }
  return status
}

function readU64(view, offset) {
  return view.getUint32(offset, true) +
    view.getUint32(offset + 4, true) * 4294967296
}

function writeKey(view, pointer, key) {
  view.setUint32(pointer, key.level, true)
  view.setInt32(pointer + 4, key.i, true)
  view.setInt32(pointer + 8, key.j, true)
  view.setInt32(pointer + 12, key.k, true)
}

function readKey(view, pointer) {
  return {
    level: view.getUint32(pointer, true),
    i: view.getInt32(pointer + 4, true),
    j: view.getInt32(pointer + 8, true),
    k: view.getInt32(pointer + 12, true)
  }
}

function readDraw(view, offset) {
  return {
    fragment: view.getUint32(offset + 4, true),
    key: readKey(view, offset + 8),
    textureNode: {
      level: view.getUint32(offset + 24, true),
      root: view.getInt32(offset + 28, true),
      row: view.getInt32(offset + 32, true),
      column: view.getInt32(offset + 36, true)
    },
    firstVertex: view.getUint32(offset + 40, true),
    vertexCount: view.getUint32(offset + 44, true),
    firstIndex: view.getUint32(offset + 48, true),
    indexCount: view.getUint32(offset + 52, true),
    origin: [view.getFloat64(offset + 56, true),
      view.getFloat64(offset + 64, true), view.getFloat64(offset + 72, true)],
    flags: view.getUint32(offset + 80, true)
  }
}

class TerraAbi {
  constructor(module) {
    this.nativeRevision = 0
    invariant(module && module.exports, 'Terra Wasm module is required')
    this.module = module
    this.exports = module.exports
    this.layout = this.readLayout()
    this.incrementalLayout = this.readIncrementalLayout()
    this.imageryLayout = this.readImageryLayout()
    this.context = this.module.call('terra_create')
    invariant(this.context, 'terra_create returned null')
  }

  readLayout() {
    const exported = {
      manifest: 'terra_sizeof_terrain_manifest_v3',
      viewport: 'terra_sizeof_viewport_v1',
      camera: 'terra_sizeof_camera_v3',
      cameraSnapshot: 'terra_sizeof_camera_snapshot_v1',
      terrainSample: 'terra_sizeof_terrain_sample_v1',
      heightQuery: 'terra_sizeof_height_query_state_v1',
      heightRegion: 'terra_sizeof_height_region_v1',
      key: 'terra_sizeof_patch_key_v1',
      texture: 'terra_sizeof_texture_node_v3',
      request: 'terra_sizeof_request_v1',
      decision: 'terra_sizeof_patch_decision_v1',
      draw: 'terra_sizeof_draw_range_v1',
      frame: 'terra_sizeof_frame_v1',
      stats: 'terra_sizeof_stats_v1',
      atmosphereParameters: 'terra_sizeof_atmosphere_parameters_v1',
      atmosphereResult: 'terra_sizeof_atmosphere_result_v1'
    }
    const layout = {}
    Object.keys(exported).forEach((name) => {
      layout[name] = this.module.call(exported[name])
      const supported = layout[name] === ABI_LAYOUT[name]
      invariant(supported,
        `Unsupported Terra ABI ${name} size: ${layout[name]}`)
    })
    return layout
  }

  alloc(size) {
    return this.module.alloc(size)
  }

  readImageryLayout() {
    const sizes = { options: 48, surface: 48, region: 168, hull_point: 16, draw: 32, quality: 48 }
    Object.keys(sizes).forEach(name => invariant(
      this.module.call(`terra_sizeof_imagery_${name}_v${name === 'options' ? 4 : 3}`) === sizes[name],
      `Unsupported Terra imagery ${name} layout`))
    return sizes
  }

  planImagery(draws, measureDraw, options) {
    const steps = this.imagerySteps(draws, measureDraw, options)
    let result = steps.next()
    while (!result.done) result = steps.next()
    return result.value
  }

  async planImageryAsync(draws, measureDraw, options) {
    return this.createImageryTask(draws, measureDraw, options).run(options && options.yieldWork)
  }

  createImageryTask(draws, measureDraw, options) {
    return new CooperativeTask(this.imagerySteps(draws, measureDraw,
      Object.assign({}, options, {incremental: true})))
  }

  *imagerySteps(draws, measureDraw, options) {
    invariant(this.imageryLayout, 'Core imagery planning is unavailable')
    const value = options || {}, descriptor = value.descriptor || {}
    this.imageryAdapter = new ImageryAdapter(descriptor)
    if (value.continuation) return this.continueImagery(draws, value)
    const signature = JSON.stringify(descriptor)
    if (this.imagerySignature !== signature || value.resetHistory) {
      this.resetImagery()
      this.imagerySignature = signature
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
      const pointer = this.alloc(bytes); pointers.push(pointer); return pointer
    }
    try {
      const optionPointer = alloc(48), surfacePointer = alloc(surfaces.length * 48)
      const regionPointer = alloc(regionCount * 168), hullPointer = alloc(hullCount * 16)
      let view = this.module.refreshMemory().dataView
      view.setUint32(optionPointer, 48, true); view.setUint32(optionPointer + 4, wasmLoader.TERRA_ABI_VERSION, true)
      view.setUint32(optionPointer + 8, this.imageryAdapter.tileSize, true)
      view.setUint32(optionPointer + 12, this.imageryAdapter.maximumDepth, true)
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
        if (value.incremental && (i + 1) % 64 === 0) { yield; view = this.module.refreshMemory().dataView }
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
        if (value.incremental && written % 256 === 0) { yield; view = this.module.refreshMemory().dataView }
      }
      written = 0
      for (const surface of surfaces) for (const point of surface.hull) {
        view.setFloat64(hullPointer + written * 16, point[0], true)
        view.setFloat64(hullPointer + written * 16 + 8, point[1], true)
        ++written
        if (value.incremental && written % 256 === 0) { yield; view = this.module.refreshMemory().dataView }
      }
      const method = value.incremental ? 'terra_begin_imagery' : 'terra_plan_imagery'
      requireStatus(this.module.call(method, this.context, optionPointer,
        surfacePointer, surfaces.length, regionPointer, regionCount, hullPointer, hullCount),
      method)
      this.imagerySourceDrawCount = surfaces.length
      if (value.incremental) {
        const done = alloc(4)
        let rounds = 0
        do {
          requireStatus(this.module.call('terra_step_imagery', this.context, 16, 64, 4, done), 'terra_step_imagery')
          if (this.module.refreshMemory().dataView.getUint32(done, true) || ++rounds >= (value.maximumRounds || Infinity)) break
          yield
        } while (true)
      }
      return this.readImageryPlan(draws, value)
    } finally { pointers.forEach(pointer => this.free(pointer)) }
  }

  continueImagery(draws, options) {
    const pointer = this.alloc(4)
    try {
      requireStatus(this.module.call('terra_step_imagery', this.context, 16, 64, 4, pointer), 'terra_step_imagery')
      return this.readImageryPlan(draws, options)
    } finally { this.free(pointer) }
  }

  readImageryPlan(draws, value) {
    const qualityPointer = this.alloc(48)
    try {
      const buffer = this.copyVector('terra_get_imagery_draws', 32)
      const output = new DataView(buffer), result = []
      const selectedLevels = []
      for (let offset = 0; offset < buffer.byteLength; offset += 32) {
        const source = draws[output.getUint32(offset + 4, true)]
        invariant(source, 'Core imagery returned an invalid draw index')
        const node = { level: output.getUint32(offset + 8, true), root: output.getInt32(offset + 12, true),
          row: output.getInt32(offset + 16, true), column: output.getInt32(offset + 20, true) }
        const nodeError = output.getFloat64(offset + 24, true)
        const coarseRoot = node.level === 0 && this.imageryAdapter.levelOffset > 0 &&
          this.imageryAdapter.source.maximum_level >= this.imageryAdapter.levelOffset &&
          nodeError * Math.pow(2, this.imageryAdapter.levelOffset) <= (value.targetPixelError || 1.25)
        const binding = this.imageryAdapter.bind(node, coarseRoot ? 0 : undefined)
        const tile = binding.resource
        const t = textureCellTransform(source.texture, tile)
        const error = nodeError * this.imageryAdapter.tileSize / binding.effectivePixels
        selectedLevels.push(tile.level)
        result.push(Object.assign({}, source, { texture: tile, textureNode: node, binding, sourceTexture: source.texture,
          imageryCellScale: t.scale, imageryCellOffsetX: t.offsetX, imageryCellOffsetY: t.offsetY,
          imageryClipCell: tile.level > source.texture.level, imageryCoverageDraw: false,
          imageryPixelError: error, imageryPriority: error, imageryDesiredLevel: tile.level }))
      }
      let view = this.module.refreshMemory().dataView
      view.setUint32(qualityPointer, 48, true)
      requireStatus(this.module.call('terra_get_imagery_quality', this.context, qualityPointer), 'terra_get_imagery_quality')
      view = this.module.refreshMemory().dataView
      const requested = view.getFloat64(qualityPointer + 8, true)
      const maximum = result.reduce((m, draw) => Math.max(m, draw.imageryPixelError), 0)
      const feasible = Math.max(requested, maximum)
      const textureCount = new Set(result.map(draw => `${draw.texture.level}/${draw.texture.row}/${draw.texture.column}`)).size
      invariant(textureCount === view.getUint32(qualityPointer + 32, true),
        'Core and source adapter disagree about physical imagery resources')
      const flags = view.getUint32(qualityPointer + 44, true)
      result.forEach(draw => { draw.imageryCapacityCoarsened = !!(flags & 19) && draw.imageryPixelError > requested })
      return { draws: result, coverageDraws: [], levels: new Set(), quality: {
        targetPixelError: requested, feasiblePixelError: feasible, measuredMaxPixelError: maximum,
        sourceDrawCount: this.imagerySourceDrawCount, renderedDrawCount: result.length, desiredDrawCount: result.length,
        selectedTextureCount: textureCount, desiredTextureCount: textureCount,
        maximumTextureCount: value.maximumTextures || 214, desiredTextureCountIsUpperBound: false,
        selectedLevelMinimum: selectedLevels.length ? selectedLevels.reduce((a, b) => Math.min(a, b)) : null,
        selectedLevelMaximum: selectedLevels.length ? selectedLevels.reduce((a, b) => Math.max(a, b)) : null,
        clippedDrawCount: result.filter(draw => draw.imageryClipCell).length,
        coarsenedDrawCount: result.filter(draw => draw.texture.level < draw.sourceTexture.level).length,
        coverageDrawCount: 0, coverageGuaranteed: true, limitedByBudget: !!(flags & 19),
        planningComplete: !(flags & 32), rebuilding: !!(flags & 64), limitedByPartitionBudget: !!(flags & 16),
        limitedByTextureBudget: !!(flags & 1), limitedByLevel: !!(flags & 4), limitedByProjection: !!(flags & 8),
        meetsTarget: maximum <= requested * 1.001, spatialCut: true, planner: 'terra-core',
        cachedNodeCount: view.getUint32(qualityPointer + 40, true)
      } }
    } finally { this.free(qualityPointer) }
  }

  acceptImagery(plan, epoch) {
    const tiles = plan ? Array.from(new Map(plan.draws.flatMap(draw => this.imageryAdapter.nodesForResource(draw.texture).filter(node => node.root === draw.textureNode.root)).map(node => [`${node.level}/${node.row}/${node.column}`, node])).values()) : []
    const pointer = tiles.length ? this.alloc(tiles.length * 32) : 0
    try {
      const view = this.module.refreshMemory().dataView
      tiles.forEach((tile, i) => {
        const offset = pointer + i * 32
        view.setUint32(offset, 32, true); view.setUint32(offset + 4, 0, true)
        view.setUint32(offset + 8, tile.level, true); view.setInt32(offset + 12, tile.root, true)
        view.setInt32(offset + 16, tile.row, true); view.setInt32(offset + 20, tile.column, true)
        view.setFloat64(offset + 24, 0, true)
      })
      requireStatus(this.module.call('terra_accept_imagery', this.context, pointer, tiles.length, epoch), 'terra_accept_imagery')
    } finally { if (pointer) this.free(pointer) }
  }

  resetImagery() {
    requireStatus(this.module.call('terra_reset_imagery', this.context), 'terra_reset_imagery')
  }

  readIncrementalLayout() {
    const sizes = {
      budget: ['terra_sizeof_update_budget_v2', 40],
      state: ['terra_sizeof_update_state_v2', 104],
      plan: ['terra_sizeof_mesh_plan_v1', 368],
      mesh: ['terra_sizeof_mesh_resource_v3', 112],
      receipt: ['terra_sizeof_frame_receipt_v2', 16],
      replacement: ['terra_sizeof_replacement_member_v1', 12]
    }
    const functions = ['terra_prepare_mesh_frame', 'terra_get_prepared_mesh_resources', 'terra_get_prepared_mesh_uv', 'terra_get_prepared_mesh_positions',
      'terra_step_mesh_frame', 'terra_discard_mesh_plan', 'terra_mesh_payload_bytes',
      'terra_trim_mesh_cache', 'terra_select_mesh_groups', 'terra_reuse_mesh_replacement', 'terra_update_step', 'terra_advance_terrain', 'terra_get_update_state',
      'terra_get_mesh_resources', 'terra_get_mesh_position_view',
      'terra_get_mesh_texture_view', 'terra_acquire_mesh_resource', 'terra_release_mesh_resource',
      'terra_present_frame', 'terra_retain_meshes']
      .concat(Object.values(BOUNDARY), Object.values(sizes).map(value => value[0]))
    functions.forEach(name => invariant(typeof this.exports[name] === 'function',
      `Missing Terra incremental ABI function: ${name}`))
    const result = {}
    Object.keys(sizes).forEach(name => {
      result[name] = this.module.call(sizes[name][0])
      invariant(result[name] === sizes[name][1],
        `Unsupported Terra incremental ABI ${name} size: ${result[name]}`)
    })
    return result
  }

  free(pointer) {
    this.module.free(pointer)
  }

  setResourceLedger(ledger) {
    if (this.nativeBudget && this.nativeBudget.ledger !== ledger) {
      invariant(!this.nativeBudget.actual && !this.nativeBudget.credit,
        'Native mesh ledger cannot change while occupied')
      this.nativeBudget.close(); this.nativeBudget = null
    }
    if (!this.nativeBudget) this.nativeBudget = new NativeMeshBudget(ledger, this.meshPayloadBytes(), {
      revision: () => this.nativeRevision,
      trim: needed => this.reclaimNative(needed)
    })
    invariant(this.nativeBudget.ledger === ledger, 'Native mesh ledger cannot change')
    if (!this.recordBudget || this.recordBudget.ledger !== ledger) {
      invariant(!this.recordBudget || !this.recordBudget.credits.size && !this.recordBudget.queue.pending.length,
        'Native record ledger cannot change during production')
      const next = new NativePayloadBudget(ledger, 'terrain-record-native', this.recordPayloadBytes(), {
        revision: () => this.nativeRevision,
        trim: needed => this.reclaimRecords(needed)
      })
      if (this.recordBudget) this.recordBudget.close()
      this.recordBudget = next
    }
    if (!this.heightBudget || this.heightBudget.ledger !== ledger) {
      invariant(!this.heightBudget || !this.heightBudget.credits.size,
        'Native height ledger cannot change during production')
      const next = new NativePayloadBudget(ledger, 'terrain-height-native', this.heightPayloadBytes(), {
        revision: () => this.nativeRevision, trim: needed => this.reclaimHeights(needed)
      })
      if (this.heightBudget) this.heightBudget.close()
      this.heightBudget = next
    }
    return this.nativeBudget
  }

  recordPayloadBytes() {
    return this.context ? this.module.call('terra_record_payload_bytes', this.context) >>> 0 : 0
  }

  heightPayloadBytes() {
    return this.context ? this.module.call('terra_height_payload_bytes', this.context) >>> 0 : 0
  }

  reclaimHeights(needed) {
    const before = this.heightPayloadBytes()
    requireStatus(this.nativeCall('terra_trim_height_cache', this.context, Math.max(0, before - needed)),
      'terra_trim_height_cache')
    return before - this.heightPayloadBytes()
  }

  discardTerrainWork() {
    this.activeHeightWork = null
    if (this.context) requireStatus(this.nativeCall('terra_discard_terrain_work', this.context), 'terra_discard_terrain_work')
  }

  heightSlice(bytes, produce) {
    invariant(this.context, 'Native height producer is destroyed')
    requireStatus(this.module.call('terra_set_height_work_limit', this.context, bytes, 1), 'terra_set_height_work_limit')
    try { return produce() }
    catch (error) {
      if (error.status !== 10) throw error
      return {heightPending: true, heightWorkBytes: this.module.call('terra_height_work_bytes', this.context),
        requests: this.getRequests()}
    } finally {
      if (this.context) this.module.call('terra_set_height_work_limit', this.context, 0, 1)
    }
  }

  async heightWork(produce) {
    invariant(!this.activeHeightWork, 'A terrain selection is already active')
    const work = this.activeHeightWork = {}
    try {
      return await runHeightWork(bytes => {
        if (this.activeHeightWork !== work)
          throw Object.assign(new Error('Terrain selection was cancelled'), {name: 'AbortError'})
        return this.heightSlice(bytes, produce)
      }, this.heightBudget, () => {
        if (this.activeHeightWork === work) this.discardTerrainWork()
      }, () => new Promise(resolve => setTimeout(resolve, 0)))
    } finally { if (this.activeHeightWork === work) this.activeHeightWork = null }
  }

  reclaimRecords(needed) {
    const before = this.recordPayloadBytes()
    requireStatus(this.nativeCall('terra_trim_record_cache', this.context, Math.max(0, before - needed)),
      'terra_trim_record_cache')
    return before - this.recordPayloadBytes()
  }

  produceRecord(bytes, remoteCredit, produce, reset = false) {
    const run = credit => {
      invariant(this.context, 'Native record producer is destroyed')
      requireStatus(this.module.call('terra_set_record_work_limit', this.context, credit), 'terra_set_record_work_limit')
      try { return produce() }
      finally { if (this.context) this.module.call('terra_set_record_work_limit', this.context, 0) }
    }
    if (this.recordBudget) {
      invariant(remoteCredit === undefined, 'Managed production cannot receive external record credit')
      return reset ? this.recordBudget.runReset(bytes, run) : this.recordBudget.run(bytes, run)
    }
    return run(remoteCredit === undefined ? bytes : remoteCredit)
  }

  meshPayloadBytes() {
    return this.context ? this.module.call('terra_mesh_payload_bytes', this.context) >>> 0 : 0
  }

  nativeCall(name, ...args) {
    try { return this.module.call(name, ...args) }
    finally {
      // nativeCall wraps mesh allocation/ownership mutations. Trimming is a
      // response to pressure, not a reason to repeat an unchanged no-op scan.
      if (!['terra_trim_mesh_cache', 'terra_trim_record_cache', 'terra_trim_height_cache'].includes(name)) ++this.nativeRevision
      try {
        if (this.nativeBudget) this.nativeBudget.observe(this.meshPayloadBytes())
        if (this.recordBudget) this.recordBudget.observe(this.recordPayloadBytes())
        if (this.heightBudget) this.heightBudget.observe(this.heightPayloadBytes())
      } catch (error) { this.destroy(); throw error }
    }
  }

  trimMeshCache(maximumBytes = 0) {
    requireStatus(this.nativeCall('terra_trim_mesh_cache', this.context, maximumBytes), 'terra_trim_mesh_cache')
  }

  reclaimNative(needed) {
    const before = this.meshPayloadBytes()
    this.trimMeshCache(Math.max(0, before - needed))
    return before - this.meshPayloadBytes()
  }

  lastError() {
    const countPointer = this.alloc(4)
    try {
      let memory = this.module.refreshMemory()
      memory.dataView.setUint32(countPointer, 0, true)
      const sizing = this.module.call('terra_get_last_error', this.context,
        0, 0, countPointer)
      memory = this.module.refreshMemory()
      const count = memory.dataView.getUint32(countPointer, true)
      if (sizing !== STATUS_BUFFER_TOO_SMALL || count <= 1) {
        return ''
      }
      const pointer = this.alloc(count)
      try {
        const status = this.module.call('terra_get_last_error', this.context,
          pointer, count, countPointer)
        if (status !== STATUS_OK) {
          return ''
        }
        memory = this.module.refreshMemory()
        let result = ''
        for (let index = 0; index + 1 < count; ++index) {
          result += String.fromCharCode(memory.bytes[pointer + index])
        }
        return result
      } finally {
        this.free(pointer)
      }
    } catch (error) {
      return ''
    } finally {
      this.free(countPointer)
    }
  }

  computeAtmosphere(options) {
    const width = 256
    const height = 32
    const rgbaCapacity = width * height * 4
    const parametersPointer = this.alloc(this.layout.atmosphereParameters)
    const resultPointer = this.alloc(this.layout.atmosphereResult)
    const rgbaPointer = this.alloc(rgbaCapacity)
    try {
      let memory = this.module.refreshMemory()
      const view = memory.dataView
      view.setUint32(parametersPointer, this.layout.atmosphereParameters, true)
      view.setUint32(parametersPointer + 4, 0, true)
      view.setFloat32(parametersPointer + 8, options.sunAzimuthDegrees, true)
      view.setFloat32(parametersPointer + 12, options.sunZenithDegrees, true)
      view.setFloat32(parametersPointer + 16, options.turbidity, true)
      view.setFloat32(parametersPointer + 20, options.exposure, true)
      view.setUint32(parametersPointer + 24, width, true)
      view.setUint32(parametersPointer + 28, height, true)
      view.setUint32(resultPointer, this.layout.atmosphereResult, true)
      requireStatus(this.module.call('terra_compute_atmosphere',
        parametersPointer, resultPointer, rgbaPointer, rgbaCapacity),
      'terra_compute_atmosphere')
      memory = this.module.refreshMemory()
      const output = memory.dataView
      const color = (offset) => [
        output.getFloat32(resultPointer + offset, true),
        output.getFloat32(resultPointer + offset + 4, true),
        output.getFloat32(resultPointer + offset + 8, true)
      ]
      const required = output.getUint32(resultPointer + 68, true)
      invariant(required <= rgbaCapacity,
        'Atmosphere result exceeds the allocated buffer')
      return {
        width: output.getUint32(resultPointer + 4, true),
        height: output.getUint32(resultPointer + 8, true),
        sunVisible: output.getUint32(resultPointer + 12, true) !== 0,
        sunDirection: color(16),
        ambientColor: color(28),
        diffuseColor: color(40),
        fogColor: color(52),
        seaLevelFogDensity: output.getFloat32(resultPointer + 64, true),
        rgba: memory.bytes.slice(rgbaPointer, rgbaPointer + required)
      }
    } finally {
      this.free(rgbaPointer)
      this.free(resultPointer)
      this.free(parametersPointer)
    }
  }

  loadManifest(manifest, credit) {
    return this.produceRecord(4 * manifest.patchDimension * manifest.patchDimension, credit,
      () => this.loadManifestInput(manifest), true)
  }

  loadManifestInput(manifest) {
    invariant(manifest.transform === 'cylindrical'
      ? manifest.texture.kind === 'global-geodetic'
      : manifest.texture.kind !== 'global-geodetic' && JSON.stringify(manifest.texture.bounds) ===
        JSON.stringify([[manifest.minimumU, manifest.minimumV], [manifest.maximumU, manifest.maximumV]]),
    'Imagery coordinate model or extent does not match terrain')
    const imageryAdapter = new ImageryAdapter(manifest.texture)
    const pointer = this.alloc(this.layout.manifest)
    try {
      const view = this.module.refreshMemory().dataView
      view.setUint32(pointer, this.layout.manifest, true)
      view.setUint32(pointer + 4, wasmLoader.TERRA_ABI_VERSION, true)
      view.setUint32(pointer + 8, manifest.formatVersion, true)
      view.setUint32(pointer + 12, manifest.patchDimension, true)
      view.setUint32(pointer + 16,
        manifest.transform === 'planar' ? TRANSFORM_PLANAR : TRANSFORM_CYLINDRICAL, true)
      view.setFloat64(pointer + 24, manifest.heightScale, true)
      view.setFloat64(pointer + 32, manifest.minimumU, true)
      view.setFloat64(pointer + 40, manifest.minimumV, true)
      view.setFloat64(pointer + 48, manifest.maximumU, true)
      view.setFloat64(pointer + 56, manifest.maximumV, true)
      view.setFloat64(pointer + 64, manifest.radius, true)
      this.discardTerrainWork()
      requireStatus(this.nativeCall('terra_load_terrain_manifest', this.context, pointer),
        'terra_load_terrain_manifest')
      this.manifest = manifest
      this.imageryAdapter = imageryAdapter
    } finally {
      this.free(pointer)
    }
  }

  setViewport(width, height, fovRadians) {
    const pointer = this.alloc(this.layout.viewport)
    try {
      const view = this.module.refreshMemory().dataView
      view.setUint32(pointer, this.layout.viewport, true)
      view.setUint32(pointer + 4, width, true)
      view.setUint32(pointer + 8, height, true)
      view.setFloat64(pointer + 16, fovRadians, true)
      requireStatus(this.module.call('terra_set_viewport', this.context, pointer),
        'terra_set_viewport')
    } finally {
      this.free(pointer)
    }
  }

  setCamera(camera) {
    invariant(camera.model === undefined || camera.model === 'orbit' || camera.model === 'eye', 'Unknown camera model')
    const pointer = this.alloc(this.layout.camera)
    try {
      const view = this.module.refreshMemory().dataView
      view.setUint32(pointer, this.layout.camera, true)
      view.setUint32(pointer + 4, camera.model === 'eye' ? 1 : 0, true)
      view.setFloat64(pointer + 8, camera.distance, true)
      view.setFloat64(pointer + 32, camera.targetHeightMeters === undefined ? 0 : camera.targetHeightMeters, true)
      view.setFloat64(pointer + 16, camera.tiltRadians, true)
      view.setFloat64(pointer + 24, camera.yawRadians, true)
      requireStatus(this.module.call('terra_set_camera', this.context, pointer),
        'terra_set_camera')
    } finally {
      this.free(pointer)
    }
  }

  setGlobeTarget(longitudeDegrees, latitudeDegrees) {
    requireStatus(this.module.call('terra_set_globe_target', this.context,
      longitudeDegrees, latitudeDegrees), 'terra_set_globe_target')
  }

  setPlanarTarget(x, y) {
    requireStatus(this.module.call('terra_set_planar_target', this.context,
      x, y), 'terra_set_planar_target')
  }

  setPlanarLevel(targetLevel) {
    requireStatus(this.nativeCall('terra_set_planar_level', this.context,
      targetLevel), 'terra_set_planar_level')
  }

  update(lodThreshold) {
    invariant(!this.nativeBudget, 'Managed meshes require prepare/materialize')
    const status = this.module.call('terra_update', this.context, lodThreshold)
    if (status !== STATUS_OK) {
      throw statusError('terra_update', status, this.lastError())
    }
    return this.getFrame()
  }

  updateStep(lodThreshold, options) {
    invariant(!this.nativeBudget, 'Managed meshes require prepare/materialize')
    this.runTerrainStep('terra_update_step', lodThreshold, options)
    return this.getFrame()
  }

  prepareMeshFrame(lodThreshold, options) {
    return this.heightBudget ? this.heightWork(() => this.prepareMeshFrameRaw(lodThreshold, options))
      : this.prepareMeshFrameRaw(lodThreshold, options)
  }

  prepareMeshFrameRaw(lodThreshold, options) {
    const pointer = this.alloc(this.incrementalLayout.plan)
    try {
      this.module.refreshMemory().dataView.setUint32(pointer, this.incrementalLayout.plan, true)
      this.runTerrainStep('terra_prepare_mesh_frame', lodThreshold, options, pointer)
      return this.readMeshPlan(pointer)
    } finally { this.free(pointer) }
  }

  createPreparedPartitionTask(planId, draw, cells, indices, maximumBytes) {
    return createPreparedPartitionTask(this, planId, draw, cells, indices, maximumBytes)
  }

  createPreparedSurfaceTask(planId, draw, maximumBytes) {
    return createPreparedSurfaceTask(this, planId, draw, maximumBytes)
  }

  readMeshPlan(pointer) {
    const view = this.module.refreshMemory().dataView
    const nativePlan = {id: view.getUint32(pointer + 8, true),
      residentBytes: readU64(view, pointer + 16), additionalBytes: readU64(view, pointer + 24),
      reclaimableBytes: readU64(view, pointer + 32)}
    try {
      const updateState = this.readUpdateState(pointer + 264, false)
      nativePlan.maximumBytes = updateState.maximumMeshBytes
      return {nativePlan, frame: this.readFrame(pointer + 40), updateState,
        draws: this.getMeshResources(nativePlan.id)}
    } catch (error) { this.discardMeshPlan(nativePlan); throw error }
  }

  selectMeshGroups(plan, groups) {
    const pointer = this.alloc(this.incrementalLayout.plan + groups.length * 4)
    try {
      const view = this.module.refreshMemory().dataView
      view.setUint32(pointer, this.incrementalLayout.plan, true)
      const ids = pointer + this.incrementalLayout.plan
      groups.forEach((id, i) => view.setUint32(ids + i * 4, id, true))
      requireStatus(this.nativeCall('terra_select_mesh_groups', this.context, plan.id,
        ids, groups.length, pointer), 'terra_select_mesh_groups')
      return this.readMeshPlan(pointer)
    } finally { this.free(pointer) }
  }

  reuseReplacementPlan(plan, beforeIds) {
    const pointer = this.alloc(4 + beforeIds.length * 4)
    try {
      const view = this.module.refreshMemory().dataView
      beforeIds.forEach((id, i) => view.setUint32(pointer + 4 + i * 4, id, true))
      requireStatus(this.nativeCall('terra_reuse_mesh_replacement', this.context, plan.id,
        pointer + 4, beforeIds.length, pointer), 'terra_reuse_mesh_replacement')
      return this.module.refreshMemory().dataView.getUint32(pointer, true) ? this.readReplacementPlan(plan) : null
    } finally { this.free(pointer) }
  }

  readReplacementPlan(plan) {
    const bytes = this.copyVector(BOUNDARY.get, 12, [plan.id])
    const members = new DataView(bytes), groups = []
    for (let offset = 0; offset < bytes.byteLength; offset += 12) {
      const id = members.getUint32(offset, true), after = members.getUint32(offset + 4, true)
      invariant(id <= groups.length && after <= 1, 'Invalid boundary member')
      if (!groups[id]) groups[id] = {before: [], after: []}
      groups[id][after ? 'after' : 'before'].push(members.getUint32(offset + 8, true))
    }
    return {groups}
  }

  replacementWorkBytes(plan, beforeIds) {
    const bytes = this.module.call(BOUNDARY.bytes, this.context, plan.id, beforeIds.length)
    invariant(bytes > 0, 'Boundary capacity unavailable')
    return bytes
  }

  createReplacementTask(plan, beforeIds, maximumBytes) {
    return new CooperativeTask(this.replacementSteps(plan, beforeIds, maximumBytes), 64)
  }

  *replacementSteps(plan, beforeIds, maximumBytes) {
    const pointer = this.alloc(Math.max(4, beforeIds.length * 4)), complete = this.alloc(4)
    let begun = false
    try {
      const view = this.module.refreshMemory().dataView
      beforeIds.forEach((id, i) => view.setUint32(pointer + i * 4, id, true))
      requireStatus(this.module.call(BOUNDARY.begin, this.context,
        plan.id, pointer, beforeIds.length, maximumBytes), BOUNDARY.begin)
      begun = true
      for (;;) {
        requireStatus(this.module.call(BOUNDARY.step, this.context,
          plan.id, 512, complete), BOUNDARY.step)
        if (this.module.refreshMemory().dataView.getUint32(complete, true)) break
        yield
      }
      return this.readReplacementPlan(plan)
    } finally {
      if (begun) requireStatus(this.nativeCall(BOUNDARY.end, this.context, plan.id),
        BOUNDARY.end, [STATUS_OK, 2])
      this.free(complete); this.free(pointer)
    }
  }

  // Explicit synchronous callers drain the same production iterator. Runtime
  // owners keep its cooperative task so credit and cancellation span yields.
  materializeMeshFrame(packet, maximumBytes) {
    const work = this.meshProductionSteps(packet, maximumBytes)
    try { while (!work.next().done) {} } finally { work.return() }
  }

  createMeshTask(packet, maximumBytes) {
    return new CooperativeTask(this.meshProductionSteps(packet, maximumBytes), 64)
  }

  *meshProductionSteps(packet, maximumBytes) {
    const plan = packet.nativePlan
    invariant(plan && Number.isInteger(plan.additionalBytes) && plan.additionalBytes <= 0xffffffff,
      'Native mesh production credit is invalid')
    const credit = this.nativeBudget && this.nativeBudget.credit
    if (this.nativeBudget) invariant(credit && credit.bytes >= plan.additionalBytes,
      'Native mesh production is not credited')
    const bytes = maximumBytes === undefined ? plan.additionalBytes : maximumBytes
    const pointer = this.alloc(4)
    let complete = false
    try {
      for (;;) {
        invariant(this.context && packet.nativePlan === plan, 'Mesh production was cancelled')
        const status = this.nativeCall('terra_step_mesh_frame', this.context, plan.id, bytes, pointer)
        if (status !== STATUS_OK) {
          const error = statusError('terra_step_mesh_frame', status, this.lastError())
          if (status === 9) error.requests = this.getRequests()
          throw error
        }
        complete = Boolean(this.module.refreshMemory().dataView.getUint32(pointer, true))
        if (complete) {
          packet.nativePlan = null
          packet.updateState = this.getUpdateState()
          return packet
        }
        yield
      }
    } finally {
      this.free(pointer)
      if (!complete) {
        this.discardMeshPlan(plan)
        if (packet.nativePlan === plan) packet.nativePlan = null
      }
    }
  }

  discardMeshPlan(plan) {
    if (plan && this.context) requireStatus(this.nativeCall('terra_discard_mesh_plan', this.context, plan.id),
      'terra_discard_mesh_plan', [STATUS_OK, 2])
  }

  advanceTerrain(lodThreshold, options) {
    return this.heightBudget ? this.heightWork(() => this.advanceTerrainRaw(lodThreshold, options))
      : this.advanceTerrainRaw(lodThreshold, options)
  }

  advanceTerrainRaw(lodThreshold, options) {
    const pointer = this.alloc(this.incrementalLayout.state)
    try {
      this.module.refreshMemory().dataView.setUint32(pointer, this.incrementalLayout.state, true)
      this.runTerrainStep('terra_advance_terrain', lodThreshold, options, pointer)
      return this.readUpdateState(pointer, false)
    } finally { this.free(pointer) }
  }

  runTerrainStep(method, lodThreshold, options, progress = 0) {
    const value = options || {}
    if (value.meshBudgetBytes) {
      requireStatus(this.module.call('terra_set_terrain_mesh_budget', this.context,
        value.meshBudgetBytes), 'terra_set_terrain_mesh_budget')
    }
    const changes = value.maximumChangeCount === undefined ? 32 : value.maximumChangeCount
    const priorities = value.maximumPriorityUpdateCount === undefined
      ? 256 : value.maximumPriorityUpdateCount
    const milliseconds = value.maximumElapsedMs === undefined ? 4 : value.maximumElapsedMs
    const nodes = value.maximumNodeCount === undefined ? 0 : value.maximumNodeCount
    const meshBytes = value.maximumMeshBytes === undefined ? 0 : value.maximumMeshBytes
    invariant(Number.isInteger(changes) && changes >= 0 && changes <= 0xffffffff &&
      Number.isInteger(priorities) && priorities >= 0 && priorities <= 0xffffffff &&
      Number.isFinite(milliseconds) && milliseconds >= 0 &&
      Number.isInteger(nodes) && nodes >= 0 && nodes <= 65536 &&
      Number.isInteger(meshBytes) && meshBytes >= 0 && meshBytes <= 0xffffffff,
    'Incremental update budget is invalid')
    const pointer = this.alloc(this.incrementalLayout.budget)
    try {
      const view = this.module.refreshMemory().dataView
      view.setUint32(pointer, this.incrementalLayout.budget, true)
      view.setUint32(pointer + 4, 2, true)
      view.setUint32(pointer + 8, changes, true)
      view.setUint32(pointer + 12, priorities, true)
      view.setFloat64(pointer + 16, milliseconds, true)
      view.setUint32(pointer + 24, nodes, true)
      view.setUint32(pointer + 28, meshBytes, true)
      view.setUint32(pointer + 32, Number(Boolean(value.coarseningOnly)), true)
      const status = this.nativeCall(method, this.context, lodThreshold, pointer, progress)
      if (status !== STATUS_OK) {
        const error = statusError(method, status, this.lastError())
        if (status === 9) error.requests = this.getRequests()
        throw error
      }
    } finally {
      this.free(pointer)
    }
  }

  getUpdateState() {
    const pointer = this.alloc(this.incrementalLayout.state)
    try {
      let view = this.module.refreshMemory().dataView
      view.setUint32(pointer, this.incrementalLayout.state, true)
      requireStatus(this.module.call('terra_get_update_state', this.context,
        pointer), 'terra_get_update_state')
      return this.readUpdateState(pointer)
    } finally {
      this.free(pointer)
    }
  }

  readUpdateState(pointer, published = true) {
    const view = this.module.refreshMemory().dataView
    return {
      sequence: readU64(view, pointer + 8),
      modelRevision: readU64(view, pointer + 16),
      meshBytes: readU64(view, pointer + 24),
      decodedRecordBytes: readU64(view, pointer + 32),
      maximumMeshBytes: readU64(view, pointer + 40),
      priorityUpdateCount: view.getUint32(pointer + 48, true),
      pendingPriorityUpdateCount: view.getUint32(pointer + 52, true),
      budgetExhausted: view.getUint32(pointer + 56, true) !== 0,
      topologyChangeCount: view.getUint32(pointer + 60, true),
      heightBytes: readU64(view, pointer + 64),
      heightBuildCount: view.getUint32(pointer + 72, true),
      requestedLodThreshold: view.getFloat32(pointer + 80, true),
      feasibleLodThreshold: view.getFloat32(pointer + 84, true),
      topologyNodeCount: view.getUint32(pointer + 88, true),
      maximumTopologyNodeCount: view.getUint32(pointer + 92, true),
      limitedByCapacity: view.getUint32(pointer + 96, true) !== 0,
      pendingMeshGroups: view.getUint32(pointer + 100, true),
      achievedLodError: published
        ? this.module.call('terra_get_terrain_error', this.context) : null,
      noDataRecordCount: this.module.call('terra_get_no_data_count', this.context)
    }
  }

  getMeshResources(planId) {
    invariant(this.incrementalLayout, 'Incremental mesh API is unavailable')
    const buffer = this.copyVector(planId ? 'terra_get_prepared_mesh_resources' : 'terra_get_mesh_resources',
      this.incrementalLayout.mesh, planId ? [planId] : [])
    const view = new DataView(buffer)
    const result = []
    for (let offset = 0; offset < buffer.byteLength; offset += this.incrementalLayout.mesh) {
      const draw = this.imageryAdapter.prepareDraw(readDraw(view, offset + 24))
      draw.resourceId = view.getUint32(offset + 4, true)
      draw.positionFloatCount = view.getUint32(offset + 8, true)
      draw.textureFloatCount = view.getUint32(offset + 12, true)
      draw.textureResourceId = view.getUint32(offset + 16, true) + view.getUint32(offset + 20, true) * 4294967296
      invariant(draw.resourceId > 0 &&
        Number.isSafeInteger(draw.textureResourceId) && draw.textureResourceId > 0 &&
        draw.positionFloatCount === draw.vertexCount * 3 &&
        draw.textureFloatCount === draw.vertexCount * 2,
      'Incremental mesh descriptor is invalid')
      result.push(draw)
    }
    return result
  }

  borrowMeshResource(draw) {
    return require('./borrowed_mesh').borrowMesh(this, draw)
  }

  copyMeshResource(draw) {
    return {resourceId: draw.resourceId, textureResourceId: draw.textureResourceId,
      positions: this.copyMeshPositions(draw), textureUv: this.copyMeshUv(draw)}
  }

  copyMeshPositions(draw) { return this.copyMeshView(draw, 'terra_get_mesh_position_view', draw.positionFloatCount) }
  copyMeshUv(draw) { return this.copyMeshView(draw, 'terra_get_mesh_texture_view', draw.textureFloatCount) }

  copyMeshView(draw, name, count) {
    invariant(this.incrementalLayout && draw &&
      Number.isInteger(draw.resourceId) && draw.resourceId > 0 &&
      draw.resourceId <= 0xffffffff, 'Mesh resource ID is invalid')
    const pointer = this.module.call(name, this.context, draw.resourceId)
    const byteLength = count * 4
    const memory = this.module.refreshMemory().bytes
    invariant(Number.isSafeInteger(byteLength) && byteLength > 0 &&
      pointer > 0 && pointer + byteLength <= memory.byteLength,
    `${name} returned an invalid mesh view`)
    return new Float32Array(memory.slice(pointer, pointer + byteLength).buffer)
  }

  presentFrame(sequence) {
    this.meshReceipt('terra_present_frame', sequence)
  }

  retainMeshes(sequence, draws) {
    const ids = Array.from(new Set(draws.map(draw => draw.resourceId)))
    invariant(
      ids.every(id => Number.isInteger(id) && id > 0 && id <= 0xffffffff),
    'Mesh retention IDs are invalid')
    this.meshReceipt('terra_retain_meshes', sequence, ids.slice().sort((a, b) => a - b))
  }

  meshReceipt(name, sequence, ids = []) {
    invariant(Number.isSafeInteger(sequence) && sequence > 0,
      'Frame receipt sequence is invalid')
    const pointer = this.alloc(this.incrementalLayout.receipt + ids.length * 4)
    try {
      const view = this.module.refreshMemory().dataView
      view.setUint32(pointer, this.incrementalLayout.receipt, true)
      view.setUint32(pointer + 4, 2, true)
      view.setUint32(pointer + 8, sequence % 4294967296, true)
      view.setUint32(pointer + 12, Math.floor(sequence / 4294967296), true)
      const idPointer = pointer + this.incrementalLayout.receipt
      ids.forEach((id, i) => view.setUint32(idPointer + i * 4, id, true))
      requireStatus(this.nativeCall(name, this.context, pointer, idPointer, ids.length), name)
    } finally {
      this.free(pointer)
    }
  }

  getFrame() {
    const pointer = this.alloc(this.layout.frame)
    try {
      let view = this.module.refreshMemory().dataView
      view.setUint32(pointer, this.layout.frame, true)
      requireStatus(this.module.call('terra_get_frame', this.context, pointer),
        'terra_get_frame')
      return this.readFrame(pointer)
    } finally {
      this.free(pointer)
    }
  }

  readFrame(pointer) {
    const view = this.module.refreshMemory().dataView
    const projectionView = new Float64Array(16)
    for (let index = 0; index < projectionView.length; ++index) {
      projectionView[index] = view.getFloat64(pointer + 64 + index * 8, true)
    }
    return {
      sequence: readU64(view, pointer + 8),
      decisionsComplete: view.getUint32(pointer + 16, true) !== 0,
      patchCount: view.getUint32(pointer + 20, true),
      requestCount: view.getUint32(pointer + 24, true),
      loadedRecordCount: view.getUint32(pointer + 28, true),
      failedRecordCount: view.getUint32(pointer + 32, true),
      cameraPosition: [
        view.getFloat64(pointer + 40, true),
        view.getFloat64(pointer + 48, true),
        view.getFloat64(pointer + 56, true)
      ],
      projectionView,
      drawCount: view.getUint32(pointer + 192, true),
      vertexCount: view.getUint32(pointer + 196, true),
      positionFloatCount: view.getUint32(pointer + 200, true),
      textureFloatCount: view.getUint32(pointer + 204, true),
      expectedDrawCount: view.getUint32(pointer + 208, true),
      omittedDrawCount: view.getUint32(pointer + 212, true),
      coverageDrawCount: view.getUint32(pointer + 216, true),
      coverageComplete: view.getUint32(pointer + 220, true) !== 0
    }
  }

  heightQueryCall(method, args) {
    const pointer = this.alloc(this.layout.heightQuery)
    try {
      this.module.refreshMemory().dataView.setUint32(pointer, this.layout.heightQuery, true)
      requireStatus(this.module.call(method, this.context, ...args, pointer), method)
      const view = this.module.refreshMemory().dataView, sample = pointer + 24
      const available = view.getUint32(sample + 8, true) !== 0
      return {id: view.getUint32(pointer + 8, true), state: view.getUint32(pointer + 12, true),
        reasons: view.getUint32(pointer + 16, true),
        payloadBytes: readU64(view, pointer + 88), peakBytes: readU64(view, pointer + 96),
        maximumBytes: readU64(view, pointer + 104),
        sample: {available, heightMeters: available ? view.getFloat64(sample + 40, true) : null,
          sampleSpacingMeters: available ? view.getFloat64(sample + 48, true) : null,
          level: available ? view.getUint32(sample + 16, true) : null,
          dataLevel: available ? view.getUint32(sample + 32, true) : null,
          revision: readU64(view, sample + 56)}}
    } finally { this.free(pointer) }
  }

  beginHeightQuery(options) {
    return this.heightQueryCall('terra_begin_height_query', [options.u, options.v,
      options.sampleSpacingMeters, options.maximumLevel, options.maximumBytes])
  }
  stepHeightQuery(id, maximumWork = 32) {
    const result = this.heightQueryCall('terra_step_height_query', [id, maximumWork])
    const pointer = this.alloc(8 * this.layout.request + 4)
    try {
      const count = pointer + 8 * this.layout.request
      requireStatus(this.module.call('terra_get_height_query_requests', this.context, id, pointer, 8, count),
        'terra_get_height_query_requests')
      const view = this.module.refreshMemory().dataView
      result.requests = []
      for (let i = 0; i < view.getUint32(count, true); ++i) {
        const offset = pointer + i * this.layout.request
        result.requests.push({kind: view.getUint32(offset + 4, true), key: readKey(view, offset + 8)})
      }
      return result
    } finally { this.free(pointer) }
  }
  submitHeightQueryRecord(id, kind, key, bytes) {
    bytes = terrainRecordBytes(this.manifest, kind, bytes)
    const pointer = this.alloc(this.layout.key + bytes.byteLength)
    try {
      const memory = this.module.refreshMemory()
      writeKey(memory.dataView, pointer, key)
      memory.bytes.set(bytes, pointer + this.layout.key)
      requireStatus(this.module.call('terra_submit_height_query_record', this.context, id, kind, pointer,
        pointer + this.layout.key, bytes.byteLength), 'terra_submit_height_query_record')
    } finally { this.free(pointer) }
  }
  heightQueryUnavailable(id, kind, key, failed) {
    const pointer = this.alloc(this.layout.key)
    try {
      writeKey(this.module.refreshMemory().dataView, pointer, key)
      requireStatus(this.module.call('terra_height_query_unavailable', this.context, id, kind, pointer,
        failed ? 1 : 0), 'terra_height_query_unavailable')
    } finally { this.free(pointer) }
  }
  endHeightQuery(id) {
    requireStatus(this.module.call('terra_end_height_query', this.context, id), 'terra_end_height_query')
  }
  getHeightQueryRegion(id, maximumValues) {
    invariant(Number.isSafeInteger(maximumValues) && maximumValues > 0 && maximumValues <= 33153,
      'Invalid height region receiver credit')
    const pointer = this.alloc(this.layout.heightRegion + 4 + maximumValues * 4)
    try {
      let view = this.module.refreshMemory().dataView
      view.setUint32(pointer, this.layout.heightRegion, true)
      const count = pointer + this.layout.heightRegion, values = count + 4
      requireStatus(this.module.call('terra_get_height_query_region', this.context, id,
        pointer, values, maximumValues, count), 'terra_get_height_query_region')
      view = this.module.refreshMemory().dataView
      const length = view.getUint32(count, true)
      if (!length) return null
      return {dimension: view.getUint32(pointer + 8, true),
        corners: Array.from({length: 9}, (_, i) => view.getFloat64(pointer + 16 + i * 8, true)),
        geometrySpacingMeters: view.getFloat64(pointer + 88, true),
        heightScale: view.getFloat64(pointer + 96, true),
        heights: new Int32Array(this.module.refreshMemory().bytes.buffer, values, length).slice()}
    } finally { this.free(pointer) }
  }

  sampleTerrain(u, v) {
    const pointer = this.alloc(this.layout.terrainSample)
    try {
      let view = this.module.refreshMemory().dataView
      view.setUint32(pointer, this.layout.terrainSample, true)
      requireStatus(this.module.call('terra_sample_terrain',
        this.context, u, v, pointer), 'terra_sample_terrain')
      view = this.module.refreshMemory().dataView
      const available = view.getUint32(pointer + 8, true) !== 0
      return {status: available ? 'available' : 'unavailable', source: 'cbdam-cache',
        heightMeters: available ? view.getFloat64(pointer + 40, true) : null,
        sampleSpacingMeters: available ? view.getFloat64(pointer + 48, true) : null,
        level: available ? view.getUint32(pointer + 16, true) : null,
        dataLevel: available ? view.getUint32(pointer + 32, true) : null,
        revision: readU64(view, pointer + 56)}
    } finally { this.free(pointer) }
  }

  getCameraSnapshot() {
    const pointer = this.alloc(this.layout.cameraSnapshot)
    try {
      let view = this.module.refreshMemory().dataView
      view.setUint32(pointer, this.layout.cameraSnapshot, true)
      requireStatus(this.module.call('terra_get_camera_snapshot',
        this.context, pointer), 'terra_get_camera_snapshot')
      view = this.module.refreshMemory().dataView
      const projectionView = new Float64Array(16)
      for (let index = 0; index < projectionView.length; ++index) {
        projectionView[index] = view.getFloat64(
          pointer + 32 + index * 8, true)
      }
      return {
        cameraPosition: [
          view.getFloat64(pointer + 8, true),
          view.getFloat64(pointer + 16, true),
          view.getFloat64(pointer + 24, true)
        ],
        projectionView
      }
    } finally {
      this.free(pointer)
    }
  }

  getRequests() {
    const buffer = this.copyVector('terra_get_requests', this.layout.request)
    const view = new DataView(buffer)
    const result = []
    for (let offset = 0; offset < buffer.byteLength; offset += this.layout.request) {
      result.push({
        kind: view.getUint32(offset + 4, true),
        key: readKey(view, offset + 8)
      })
    }
    return result
  }

  getIndices(maximumCount) {
    return new Uint16Array(this.copyVector('terra_get_index_buffer', 2, [], maximumCount))
  }

  submitRecord(kind, key, bytes, credit) {
    bytes = terrainRecordBytes(this.manifest, kind, bytes)
    const dimension = this.manifest.patchDimension + (kind === 1 ? 1 : 0)
    return this.produceRecord(4 * dimension * dimension, credit,
      () => this.submitRecordInput(kind, key, bytes))
  }

  submitRecordInput(kind, key, bytes) {
    const keyPointer = this.alloc(this.layout.key + bytes.byteLength)
    const dataPointer = keyPointer + this.layout.key
    try {
      let memory = this.module.refreshMemory()
      writeKey(memory.dataView, keyPointer, key)
      memory.bytes.set(bytes, dataPointer)
      requireStatus(this.nativeCall('terra_submit_record', this.context, kind,
        keyPointer, dataPointer, bytes.byteLength), 'terra_submit_record')
    } finally {
      this.free(keyPointer)
    }
  }

  failRecord(kind, key) {
    const pointer = this.alloc(this.layout.key)
    try {
      writeKey(this.module.refreshMemory().dataView, pointer, key)
      requireStatus(this.module.call('terra_fail_record', this.context, kind,
        pointer), 'terra_fail_record')
    } finally {
      this.free(pointer)
    }
  }

  noDataRecord(key) {
    const pointer = this.alloc(this.layout.key)
    try {
      writeKey(this.module.refreshMemory().dataView, pointer, key)
      requireStatus(this.nativeCall('terra_no_data_record', this.context, pointer), 'terra_no_data_record')
    } finally { this.free(pointer) }
  }

  retryRecord(kind, key) {
    const pointer = this.alloc(this.layout.key)
    try {
      writeKey(this.module.refreshMemory().dataView, pointer, key)
      requireStatus(this.module.call('terra_retry_record', this.context, kind,
        pointer), 'terra_retry_record')
    } finally {
      this.free(pointer)
    }
  }

  memoryBytes() {
    if (this.module && typeof this.module.memoryBytes === 'function') {
      return this.module.memoryBytes()
    }
    if (this.module && this.module.exports && this.module.exports.memory) {
      return this.module.exports.memory.buffer.byteLength
    }
    return 0
  }

  copyVector(functionName, elementSize, prefix = [], maximumCount = Infinity) {
    const countPointer = this.alloc(4)
    try {
      let memory = this.module.refreshMemory()
      memory.dataView.setUint32(countPointer, 0, true)
      const status = this.module.call(functionName, this.context, ...prefix, 0, 0,
        countPointer)
      requireStatus(status, `${functionName} sizing`,
        [STATUS_OK, STATUS_BUFFER_TOO_SMALL])
      memory = this.module.refreshMemory()
      const count = memory.dataView.getUint32(countPointer, true)
      invariant(count <= maximumCount, 'Native vector exceeds its credited size')
      if (count === 0) {
        return new ArrayBuffer(0)
      }
      const byteLength = count * elementSize
      const pointer = this.alloc(byteLength)
      try {
        requireStatus(this.module.call(functionName, this.context, ...prefix, pointer,
          count, countPointer), functionName)
        memory = this.module.refreshMemory()
        return memory.bytes.slice(pointer, pointer + byteLength).buffer
      } finally {
        this.free(pointer)
      }
    } finally {
      this.free(countPointer)
    }
  }

  destroy() {
    this.activeHeightWork = null
    if (this.context) {
      this.module.call('terra_destroy', this.context)
      this.context = 0
      if (this.nativeBudget) this.nativeBudget.close()
      if (this.recordBudget) this.recordBudget.close()
      if (this.heightBudget) this.heightBudget.close()
    }
  }
}

module.exports = { TerraAbi, ABI_LAYOUT, STATUS_OK, STATUS_BUFFER_TOO_SMALL }
