const { ImageryAdapter } = require('./terra_imagery_adapter')
const wasmLoader = require('./terra_wasm')
const common = require('./terra_globe_common')
const { TerraWebGlRenderer } = require('./terra_webgl_renderer')
const { MeshFrames } = require('./terra_mesh_frames')
const ground = require('./terra_ground')
const { cameraSnapshot } = require('./terra_camera_snapshot')
const { textureCellTransform } = require('./terra_texture_tiles')
const surfacePlan = require('./terra_surface_plan')

const STATUS_OK = 0
const STATUS_BUFFER_TOO_SMALL = 6
const TRANSFORM_PLANAR = 1
const TRANSFORM_CYLINDRICAL = 2
const REQUEST_ROOT = 1
const REQUEST_DETAIL = 2
const DEFAULT_FOV_RADIANS = 30.0 * (3.14 / 180.0)
const DEGREES_TO_RADIANS = Math.PI / 180
const RADIANS_TO_DEGREES = 180 / Math.PI
const MIN_TILT_RADIANS = -80 * DEGREES_TO_RADIANS
const MAX_TILT_RADIANS = 0
const ANIMATION_LOD_INTERVAL_MS = 200
const DEFAULT_CAMERA_SETTLE_DELAY_MS = 160
const DEFAULT_TERRAIN_REFRESH_BATCH_MS = 24
const DEFAULT_TERRAIN_REFRESH_MAXIMUM_DELAY_MS = 120

const ABI_LAYOUT = {
  manifest: 72,
  viewport: 24,
  camera: 32,
  cameraSnapshot: 160,
  key: 16,
  texture: 16,
  request: 24,
  decision: 32,
  draw: 88,
  frame: [208, 216, 224],
  stats: 56,
  atmosphereParameters: 32,
  atmosphereResult: 72
}

function normalizeAtmosphereOptions(value) {
  const input = value || {}
  const result = {
    enabled: input.enabled !== false,
    sunEnabled: input.sunEnabled !== false,
    fogEnabled: input.fogEnabled === true,
    fogDensityMultiplier: input.fogDensityMultiplier === undefined
      ? 1 : common.finiteNumber(input.fogDensityMultiplier, 'Fog density'),
    sunAzimuthDegrees: input.sunAzimuthDegrees === undefined
      ? 135 : common.finiteNumber(input.sunAzimuthDegrees, 'Sun azimuth'),
    sunZenithDegrees: input.sunZenithDegrees === undefined
      ? 35 : common.finiteNumber(input.sunZenithDegrees, 'Sun zenith'),
    turbidity: input.turbidity === undefined
      ? 2 : common.finiteNumber(input.turbidity, 'Atmosphere turbidity'),
    exposure: input.exposure === undefined
      ? 1 : common.finiteNumber(input.exposure, 'Atmosphere exposure')
  }
  common.invariant(result.sunZenithDegrees >= 0 &&
    result.sunZenithDegrees <= 120 && result.turbidity >= 1 &&
    result.turbidity <= 20 && result.exposure > 0 && result.exposure <= 8 &&
    result.fogDensityMultiplier >= 0 && result.fogDensityMultiplier <= 10,
  'Atmosphere options are outside supported ranges')
  return result
}

function terrainRequestPriority(request) {
  return request && request.kind === REQUEST_ROOT
    ? 0x7fffffff : 0x40000000
}

function orderTerrainRequests(requests) {
  return (requests || []).map((request, index) => ({
    request,
    index,
    priority: terrainRequestPriority(request)
  })).sort((left, right) =>
    right.priority - left.priority || left.index - right.index)
    .map((item) => item.request)
}

function statusError(operation, status, detail) {
  const suffix = detail ? `: ${detail}` : ''
  return new Error(
    `${operation} failed with Terra status ${status}${suffix}`)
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

function monotonicNow() {
  return typeof performance !== 'undefined' &&
    typeof performance.now === 'function' ? performance.now() : Date.now()
}

function recordTiming(target, elapsedMs) {
  target.count += 1
  target.lastMs = elapsedMs
  target.averageMs += (elapsedMs - target.averageMs) / target.count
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

function requestWithWx(options) {
  common.invariant(typeof wx !== 'undefined' && typeof wx.request === 'function',
    'wx.request is unavailable')
  let request = null
  let rejectPromise = null
  let settled = false
  const promise = new Promise((resolve, reject) => {
    rejectPromise = reject
    request = wx.request({
      url: options.url,
      method: options.method || 'GET',
      responseType: options.responseType,
      timeout: options.timeout || 15000,
      success(response) {
        settled = true
        resolve(response)
      },
      fail(error) {
        settled = true
        reject(new Error(error && error.errMsg ? error.errMsg : 'wx.request failed'))
      }
    })
  })
  return {
    promise,
    abort() {
      if (!settled) {
        settled = true
        if (request && typeof request.abort === 'function') {
          request.abort()
        }
        rejectPromise(new Error('Terrain request was cancelled'))
      }
    }
  }
}

function parseJsonResponse(response, operation) {
  common.invariant(response && response.statusCode >= 200 && response.statusCode < 300,
    `${operation} returned an unsuccessful HTTP status`)
  if (typeof response.data === 'string') {
    return JSON.parse(response.data)
  }
  common.invariant(response.data && typeof response.data === 'object',
    `${operation} did not return JSON`)
  return response.data
}

function manifestForImagerySource(rawManifest, source, expectedKind) {
  common.invariant(source && typeof source.id === 'string' && source.id.length > 0,
    'Imagery source ID is required')
  common.invariant(typeof source.resolveTile === 'function',
    'Imagery source resolver is required')
  const expectedKinds = Array.isArray(expectedKind)
    ? expectedKind : [expectedKind]
  common.invariant(!source.tileScheme ||
    expectedKinds.indexOf(source.tileScheme) >= 0,
  `Imagery tile scheme must be ${expectedKinds.join(' or ')}`)
  const textures = Array.isArray(rawManifest.textures)
    ? rawManifest.textures : []
  const configuredTexture = source.texture &&
    expectedKinds.indexOf(source.texture.kind) >= 0 ? source.texture : null
  const base = configuredTexture || textures.find((texture) => texture &&
    expectedKinds.indexOf(texture.kind) >= 0)
  common.invariant(base,
    `Manifest has no ${expectedKinds.join(' or ')} texture descriptor`)
  const texture = Object.assign({}, base, { id: source.id })
  if (source.matrixLevelOffset !== undefined) {
    common.invariant(Number.isInteger(source.matrixLevelOffset) &&
      source.matrixLevelOffset >= 0 && source.matrixLevelOffset <= 28,
    'Imagery matrix level offset is invalid')
    texture.matrix_level_offset = source.matrixLevelOffset
  }
  if (source.maximumLevel !== undefined) {
    common.invariant(Number.isInteger(source.maximumLevel) &&
      source.maximumLevel >= 0 && source.maximumLevel <= 28,
    'Imagery maximum level is invalid')
    texture.maximum_level = source.maximumLevel
  }
  if (source.minimumLevel !== undefined) {
    common.invariant(source.minimumLevel === 0,
      'Imagery minimum level must be zero in V1')
  }
  return Object.assign({}, rawManifest, { textures: [texture] })
}

class TerraAbi {
  constructor(module) {
    common.invariant(module && module.exports, 'Terra Wasm module is required')
    this.module = module
    this.exports = module.exports
    this.layout = this.readLayout()
    this.incrementalLayout = this.readIncrementalLayout()
    this.imageryLayout = this.readImageryLayout()
    this.context = this.module.call('terra_create')
    common.invariant(this.context, 'terra_create returned null')
  }

  readLayout() {
    const exported = {
      manifest: 'terra_sizeof_terrain_manifest_v3',
      viewport: 'terra_sizeof_viewport_v1',
      camera: 'terra_sizeof_camera_v1',
      cameraSnapshot: 'terra_sizeof_camera_snapshot_v1',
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
      const supported = Array.isArray(ABI_LAYOUT[name])
        ? ABI_LAYOUT[name].indexOf(layout[name]) >= 0
        : layout[name] === ABI_LAYOUT[name]
      common.invariant(supported,
        `Unsupported Terra ABI ${name} size: ${layout[name]}`)
    })
    return layout
  }

  alloc(size) {
    return this.module.alloc(size)
  }

  readImageryLayout() {
    const sizes = { options: 48, surface: 48, region: 168, hull_point: 16, draw: 32, quality: 48 }
    if (typeof this.exports.terra_plan_imagery !== 'function') return null
    Object.keys(sizes).forEach(name => common.invariant(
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
    if (typeof this.exports.terra_begin_imagery !== 'function') return this.planImagery(draws, measureDraw, options)
    const steps = this.imagerySteps(draws, measureDraw, Object.assign({}, options, { incremental: true }))
    try {
      let result = steps.next()
      while (!result.done) {
        if (options && options.yieldWork) await options.yieldWork()
        else await new Promise(resolve => setTimeout(resolve, 0))
        result = steps.next()
      }
      return result.value
    } finally { steps.return() }
  }

  *imagerySteps(draws, measureDraw, options) {
    common.invariant(this.imageryLayout, 'Core imagery planning is unavailable')
    const value = options || {}, descriptor = value.descriptor || {}
    this.imageryAdapter = new ImageryAdapter(descriptor)
    if (value.continuation) return this.continueImagery(draws, value)
    const signature = JSON.stringify(descriptor)
    if (this.imagerySignature !== signature || value.resetHistory) {
      this.resetImagery()
      this.imagerySignature = signature
    }
    const surfaces = [], regions = [], hull = []
    draws.forEach((draw, index) => {
      const m = measureDraw(draw)
      if (!m.visible) return
      const surface = { draw, index, firstRegion: regions.length, firstHull: hull.length }
      const items = m.regions || [{ uv: m.bounds || m.model.bounds, pixelsPerUv: m.pixelsPerUv }]
      regions.push(...items)
      hull.push(...(m.model && m.model.hull || []))
      surface.regionCount = regions.length - surface.firstRegion
      surface.hullCount = hull.length - surface.firstHull
      surfaces.push(surface)
    })
    const pointers = []
    const alloc = bytes => {
      if (!bytes) return 0
      const pointer = this.alloc(bytes); pointers.push(pointer); return pointer
    }
    try {
      const optionPointer = alloc(48), surfacePointer = alloc(surfaces.length * 48)
      const regionPointer = alloc(regions.length * 168), hullPointer = alloc(hull.length * 16)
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
      surfaces.forEach((surface, i) => {
        const offset = surfacePointer + i * 48, tile = surface.draw.textureNode
        view.setUint32(offset, 48, true); view.setUint32(offset + 4, surface.index, true)
        view.setUint32(offset + 8, tile.level, true); view.setInt32(offset + 12, tile.root, true)
        view.setInt32(offset + 16, tile.row, true); view.setInt32(offset + 20, tile.column, true)
        view.setUint32(offset + 24, surface.firstRegion, true); view.setUint32(offset + 28, surface.regionCount, true)
        view.setUint32(offset + 32, surface.firstHull, true); view.setUint32(offset + 36, surface.hullCount, true)
        view.setUint32(offset + 40, value.detached ? 0 : surface.draw.resourceId || 0, true); view.setUint32(offset + 44, 0, true)
      })
      regions.forEach((region, i) => {
        const offset = regionPointer + i * 168, uv = region.uv
        ;[uv.minimumU, uv.minimumV, uv.maximumU, uv.maximumV, region.pixelsPerUv]
          .forEach((number, j) => view.setFloat64(offset + j * 8, number, true))
        ;(region.projection || new Array(9).fill(0)).forEach((n,j) => view.setFloat64(offset + 40 + j*8, n, true))
        ;(region.triangle || [[0,0],[0,0],[0,0]]).flat().forEach((n,j) => view.setFloat64(offset + 112 + j*8, n, true))
        view.setFloat64(offset + 160, region.numeratorBound === undefined ? -1 : region.numeratorBound, true)
      })
      hull.forEach((point, i) => {
        view.setFloat64(hullPointer + i * 16, point[0], true)
        view.setFloat64(hullPointer + i * 16 + 8, point[1], true)
      })
      const method = value.incremental ? 'terra_begin_imagery' : 'terra_plan_imagery'
      requireStatus(this.module.call(method, this.context, optionPointer,
        surfacePointer, surfaces.length, regionPointer, regions.length, hullPointer, hull.length),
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
        common.invariant(source, 'Core imagery returned an invalid draw index')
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
      common.invariant(textureCount === view.getUint32(qualityPointer + 32, true),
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
        planningComplete: !(flags & 32), limitedByPartitionBudget: !!(flags & 16),
        limitedByTextureBudget: !!(flags & 1), limitedByLevel: !!(flags & 4), limitedByProjection: !!(flags & 8),
        meetsTarget: maximum <= requested * 1.001, spatialCut: true, planner: 'terra-core',
        cachedNodeCount: view.getUint32(qualityPointer + 40, true)
      } }
    } finally { this.free(qualityPointer) }
  }

  acceptImagery(plan, epoch) {
    if (typeof this.exports.terra_accept_imagery !== 'function') return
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
      budget: ['terra_sizeof_update_budget_v2', 32],
      state: ['terra_sizeof_update_state_v2', 104],
      mesh: ['terra_sizeof_mesh_resource_v2', 104],
      receipt: ['terra_sizeof_frame_receipt_v2', 16]
    }
    const functions = ['terra_update_step', 'terra_get_update_state',
      'terra_get_mesh_resources', 'terra_get_mesh_position_view',
      'terra_get_mesh_texture_view', 'terra_present_frame']
      .concat(Object.values(sizes).map(value => value[0]))
    if (!functions.every(name => typeof this.exports[name] === 'function')) {
      return null
    }
    const result = {}
    Object.keys(sizes).forEach(name => {
      result[name] = this.module.call(sizes[name][0])
      common.invariant(result[name] === sizes[name][1],
        `Unsupported Terra incremental ABI ${name} size: ${result[name]}`)
    })
    return result
  }

  free(pointer) {
    this.module.free(pointer)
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
      common.invariant(required <= rgbaCapacity,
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

  loadManifest(manifest) {
    common.invariant(manifest.transform === 'cylindrical'
      ? manifest.texture.kind === 'global-geodetic'
      : manifest.texture.kind !== 'global-geodetic' && JSON.stringify(manifest.texture.bounds) ===
        JSON.stringify([[manifest.minimumU, manifest.minimumV], [manifest.maximumU, manifest.maximumV]]),
    'Imagery coordinate model or extent does not match terrain')
    this.imageryAdapter = new ImageryAdapter(manifest.texture)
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
      requireStatus(this.module.call('terra_load_terrain_manifest', this.context, pointer),
        'terra_load_terrain_manifest')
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
    const pointer = this.alloc(this.layout.camera)
    try {
      const view = this.module.refreshMemory().dataView
      view.setUint32(pointer, this.layout.camera, true)
      view.setFloat64(pointer + 8, camera.distance, true)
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
    requireStatus(this.module.call('terra_set_planar_level', this.context,
      targetLevel), 'terra_set_planar_level')
  }

  update(lodThreshold) {
    const status = this.module.call('terra_update', this.context, lodThreshold)
    if (status !== STATUS_OK) {
      throw statusError('terra_update', status, this.lastError())
    }
    return this.getFrame()
  }

  updateStep(lodThreshold, options) {
    if (!this.incrementalLayout) return this.update(lodThreshold)
    const value = options || {}
    if (value.meshBudgetBytes && typeof this.exports.terra_set_terrain_mesh_budget === 'function') {
      requireStatus(this.module.call('terra_set_terrain_mesh_budget', this.context,
        value.meshBudgetBytes), 'terra_set_terrain_mesh_budget')
    }
    const changes = value.maximumChangeCount === undefined ? 32 : value.maximumChangeCount
    const priorities = value.maximumPriorityUpdateCount === undefined
      ? 256 : value.maximumPriorityUpdateCount
    const milliseconds = value.maximumElapsedMs === undefined ? 4 : value.maximumElapsedMs
    const nodes = value.maximumNodeCount === undefined ? 0 : value.maximumNodeCount
    common.invariant(Number.isInteger(changes) && changes >= 0 && changes <= 0xffffffff &&
      Number.isInteger(priorities) && priorities >= 0 && priorities <= 0xffffffff &&
      Number.isFinite(milliseconds) && milliseconds >= 0 &&
      Number.isInteger(nodes) && nodes >= 0 && nodes <= 65536,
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
      view.setUint32(pointer + 28, 0, true)
      const status = this.module.call('terra_update_step', this.context,
        lodThreshold, pointer)
      if (status !== STATUS_OK) {
        throw statusError('terra_update_step', status, this.lastError())
      }
      return this.getFrame()
    } finally {
      this.free(pointer)
    }
  }

  getUpdateState() {
    if (!this.incrementalLayout) return null
    const pointer = this.alloc(this.incrementalLayout.state)
    try {
      let view = this.module.refreshMemory().dataView
      view.setUint32(pointer, this.incrementalLayout.state, true)
      requireStatus(this.module.call('terra_get_update_state', this.context,
        pointer), 'terra_get_update_state')
      view = this.module.refreshMemory().dataView
      return {
        sequence: readU64(view, pointer + 8),
        meshRevision: readU64(view, pointer + 16),
        meshBytes: readU64(view, pointer + 24),
        decodedRecordBytes: readU64(view, pointer + 32),
        legacyBufferBytes: readU64(view, pointer + 40),
        priorityUpdateCount: view.getUint32(pointer + 48, true),
        pendingPriorityUpdateCount: view.getUint32(pointer + 52, true),
        budgetExhausted: view.getUint32(pointer + 56, true) !== 0,
        heightBytes: readU64(view, pointer + 64),
        heightBuildCount: view.getUint32(pointer + 72, true),
        requestedLodThreshold: view.getFloat32(pointer + 80, true),
        feasibleLodThreshold: view.getFloat32(pointer + 84, true),
        topologyNodeCount: view.getUint32(pointer + 88, true),
        maximumTopologyNodeCount: view.getUint32(pointer + 92, true),
        limitedByCapacity: view.getUint32(pointer + 96, true) !== 0,
        achievedLodError: typeof this.exports.terra_get_terrain_error === 'function'
          ? this.module.call('terra_get_terrain_error', this.context) : null,
        noDataRecordCount: typeof this.exports.terra_get_no_data_count === 'function'
          ? this.module.call('terra_get_no_data_count', this.context) : 0
      }
    } finally {
      this.free(pointer)
    }
  }

  getMeshResources() {
    common.invariant(this.incrementalLayout, 'Incremental mesh API is unavailable')
    const buffer = this.copyVector('terra_get_mesh_resources', this.incrementalLayout.mesh)
    const view = new DataView(buffer)
    const result = []
    for (let offset = 0; offset < buffer.byteLength; offset += this.incrementalLayout.mesh) {
      const draw = this.imageryAdapter.prepareDraw(readDraw(view, offset + 16))
      draw.resourceId = view.getUint32(offset + 4, true)
      draw.positionFloatCount = view.getUint32(offset + 8, true)
      draw.textureFloatCount = view.getUint32(offset + 12, true)
      common.invariant(draw.resourceId > 0 &&
        draw.positionFloatCount === draw.vertexCount * 3 &&
        draw.textureFloatCount === draw.vertexCount * 2,
      'Incremental mesh descriptor is invalid')
      result.push(draw)
    }
    return result
  }

  copyMeshResource(draw) {
    common.invariant(this.incrementalLayout && draw &&
      Number.isInteger(draw.resourceId) && draw.resourceId > 0 &&
      draw.resourceId <= 0xffffffff, 'Mesh resource ID is invalid')
    const copy = (name, count) => {
      const pointer = this.module.call(name, this.context, draw.resourceId)
      const byteLength = count * 4
      const memory = this.module.refreshMemory().bytes
      common.invariant(Number.isSafeInteger(byteLength) && byteLength > 0 &&
        pointer > 0 && pointer + byteLength <= memory.byteLength,
      `${name} returned an invalid mesh view`)
      return new Float32Array(memory.slice(pointer, pointer + byteLength).buffer)
    }
    return {
      resourceId: draw.resourceId,
      positions: copy('terra_get_mesh_position_view', draw.positionFloatCount),
      textureUv: copy('terra_get_mesh_texture_view', draw.textureFloatCount)
    }
  }

  presentFrame(sequence) {
    if (!this.incrementalLayout) return
    common.invariant(Number.isSafeInteger(sequence) && sequence > 0,
      'Frame receipt sequence is invalid')
    const pointer = this.alloc(this.incrementalLayout.receipt)
    try {
      const view = this.module.refreshMemory().dataView
      view.setUint32(pointer, this.incrementalLayout.receipt, true)
      view.setUint32(pointer + 4, 2, true)
      view.setUint32(pointer + 8, sequence % 4294967296, true)
      view.setUint32(pointer + 12, Math.floor(sequence / 4294967296), true)
      requireStatus(this.module.call('terra_present_frame', this.context,
        pointer), 'terra_present_frame')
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
      view = this.module.refreshMemory().dataView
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
        expectedDrawCount: this.layout.frame >= 216
          ? view.getUint32(pointer + 208, true) : 0,
        omittedDrawCount: this.layout.frame >= 216
          ? view.getUint32(pointer + 212, true) : 0,
        coverageDrawCount: this.layout.frame >= 224
          ? view.getUint32(pointer + 216, true) : 0,
        coverageComplete: this.layout.frame >= 224
          ? view.getUint32(pointer + 220, true) !== 0 : false
      }
    } finally {
      this.free(pointer)
    }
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

  getDrawRanges() {
    const buffer = this.copyVector('terra_get_draw_ranges', this.layout.draw)
    const view = new DataView(buffer)
    const result = []
    for (let offset = 0; offset < buffer.byteLength; offset += this.layout.draw) {
      result.push(this.imageryAdapter.prepareDraw(readDraw(view, offset)))
    }
    return result
  }

  getPositions(count) {
    return new Float32Array(this.copyVectorView(
      'terra_get_position_buffer_view', 'terra_get_position_buffer', count, 4))
  }

  getTextureUv(count) {
    return new Float32Array(this.copyVectorView(
      'terra_get_texture_uv_buffer_view', 'terra_get_texture_uv_buffer',
      count, 4))
  }

  getIndices() {
    return new Uint16Array(this.copyVector('terra_get_index_buffer', 2))
  }

  submitRecord(kind, key, bytes) {
    const keyPointer = this.alloc(this.layout.key)
    const dataPointer = this.alloc(bytes.byteLength)
    try {
      let memory = this.module.refreshMemory()
      writeKey(memory.dataView, keyPointer, key)
      memory.bytes.set(bytes, dataPointer)
      requireStatus(this.module.call('terra_submit_record', this.context, kind,
        keyPointer, dataPointer, bytes.byteLength), 'terra_submit_record')
    } finally {
      this.free(dataPointer)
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
      requireStatus(this.module.call('terra_no_data_record', this.context, pointer), 'terra_no_data_record')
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

  copyVectorView(viewFunctionName, copyFunctionName, count, elementSize) {
    if (!Number.isInteger(count) || count < 0 ||
        typeof this.exports[viewFunctionName] !== 'function') {
      return this.copyVector(copyFunctionName, elementSize)
    }
    if (count === 0) {
      return new ArrayBuffer(0)
    }
    const pointer = this.module.call(viewFunctionName, this.context)
    common.invariant(pointer,
      `${viewFunctionName} returned null for ${count} elements`)
    const byteLength = count * elementSize
    const memory = this.module.refreshMemory().bytes
    common.invariant(Number.isSafeInteger(byteLength) &&
      pointer >= 0 && pointer + byteLength <= memory.byteLength,
      `${viewFunctionName} returned an invalid view`)
    return memory.slice(pointer, pointer + byteLength).buffer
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

  copyVector(functionName, elementSize) {
    const countPointer = this.alloc(4)
    try {
      let memory = this.module.refreshMemory()
      memory.dataView.setUint32(countPointer, 0, true)
      const status = this.module.call(functionName, this.context, 0, 0,
        countPointer)
      requireStatus(status, `${functionName} sizing`,
        [STATUS_OK, STATUS_BUFFER_TOO_SMALL])
      memory = this.module.refreshMemory()
      const count = memory.dataView.getUint32(countPointer, true)
      if (count === 0) {
        return new ArrayBuffer(0)
      }
      const byteLength = count * elementSize
      const pointer = this.alloc(byteLength)
      try {
        requireStatus(this.module.call(functionName, this.context, pointer,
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
    if (this.context) {
      this.module.call('terra_destroy', this.context)
      this.context = 0
    }
  }
}

function defaultCamera(radius, width, height, fovRadians) {
  const aspect = width / height
  const halfFov = Math.atan(Math.tan(fovRadians / 2) * Math.min(aspect, 1))
  return {
    distance: 1.05 * radius / Math.sin(halfFov),
    tiltRadians: 0,
    yawRadians: 0
  }
}

function geographicCamera(radius, width, height, fovRadians, target) {
  const camera = defaultCamera(radius, width, height, fovRadians)
  camera.longitudeDegrees = 0
  camera.latitudeDegrees = 0
  if (!target) {
    return camera
  }
  const longitude = common.finiteNumber(target.longitudeDegrees,
    'Initial target longitude')
  const latitude = common.finiteNumber(target.latitudeDegrees,
    'Initial target latitude')
  common.invariant(longitude >= -180 && longitude <= 180,
    'Initial target longitude is outside [-180, 180]')
  common.invariant(latitude >= -90 && latitude <= 90,
    'Initial target latitude is outside [-90, 90]')
  camera.longitudeDegrees = longitude
  camera.latitudeDegrees = latitude
  return camera
}

function wrapDegrees(value) {
  return ((value + 180) % 360 + 360) % 360 - 180
}

function wrapRadians(value) {
  const fullTurn = Math.PI * 2
  return ((value + Math.PI) % fullTurn + fullTurn) % fullTurn - Math.PI
}

function planarCamera(manifest, width, height, fovRadians, tiltRadians,
  initialTarget) {
  const terrainWidth = manifest.maximumU - manifest.minimumU
  const terrainHeight = manifest.maximumV - manifest.minimumV
  const aspect = width / height
  const tangent = Math.tan(fovRadians / 2)
  const verticalDistance = 0.5 * terrainHeight / tangent
  const horizontalDistance = 0.5 * terrainWidth / (tangent * aspect)
  const target = initialTarget || {}
  const x = target.x === undefined
    ? 0.5 * (manifest.minimumU + manifest.maximumU)
    : common.finiteNumber(target.x, 'Initial planar target X')
  const y = target.y === undefined
    ? 0.5 * (manifest.minimumV + manifest.maximumV)
    : common.finiteNumber(target.y, 'Initial planar target Y')
  common.invariant(x >= manifest.minimumU && x <= manifest.maximumU &&
    y >= manifest.minimumV && y <= manifest.maximumV,
  'Initial planar target is outside dataset bounds')
  return {
    distance: 1.2 * Math.max(verticalDistance, horizontalDistance),
    tiltRadians,
    yawRadians: 0,
    x,
    y
  }
}

class TerraGlobeRuntime {
  constructor(options) {
    this.options = options || {}
    this.canvas = this.options.canvas
    common.invariant(this.canvas, 'A Mini Program canvas is required')
    this.fovRadians = this.options.verticalFovRadians || DEFAULT_FOV_RADIANS
    this.terrainPixelError = this.options.terrainPixelError === undefined
      ? 1.25 : common.finiteNumber(this.options.terrainPixelError,
        'Terrain pixel error')
    this.imageryPixelError = this.options.imageryPixelError === undefined
      ? 1.25 : common.finiteNumber(this.options.imageryPixelError,
        'Imagery pixel error')
    common.invariant(this.terrainPixelError > 0 &&
      this.terrainPixelError <= 16 && this.imageryPixelError > 0 &&
      this.imageryPixelError <= 16,
    'Terrain and imagery pixel errors are outside supported ranges')
    this.frameQuality = {
      terrainPixelError: this.terrainPixelError,
      verticalFovRadians: this.fovRadians
    }
    this.cameraSettleDelayMs = this.options.cameraSettleDelayMs === undefined
      ? DEFAULT_CAMERA_SETTLE_DELAY_MS
      : common.clamp(common.finiteNumber(
        this.options.cameraSettleDelayMs, 'Camera settle delay'), 0, 500)
    this.terrainRefreshBatchMs = this.options.terrainRefreshBatchMs === undefined
      ? DEFAULT_TERRAIN_REFRESH_BATCH_MS
      : common.clamp(common.finiteNumber(
        this.options.terrainRefreshBatchMs,
        'Terrain refresh batch delay'), 0, 100)
    this.terrainRefreshMaximumDelayMs =
      this.options.terrainRefreshMaximumDelayMs === undefined
        ? DEFAULT_TERRAIN_REFRESH_MAXIMUM_DELAY_MS
        : common.clamp(common.finiteNumber(
          this.options.terrainRefreshMaximumDelayMs,
          'Terrain refresh maximum delay'), 0, 500)
    this.terrainRefreshMaximumDelayMs = this.terrainRefreshBatchMs === 0
      ? 0
      : Math.max(this.terrainRefreshBatchMs,
        this.terrainRefreshMaximumDelayMs)
    this.serviceOrigin = this.options.serviceOrigin || ''
    this.request = this.options.request || requestWithWx
    this.maximumTerrainRequests = Number.isInteger(
      this.options.maximumTerrainRequests)
      ? common.clamp(this.options.maximumTerrainRequests, 1, 8)
      : 4
    this.maximumTextureRequests = Number.isInteger(
      this.options.maximumTextureRequests)
      ? common.clamp(this.options.maximumTextureRequests, 1, 8)
      : this.maximumTerrainRequests
    this.maximumTerrainRetries = Number.isInteger(
      this.options.maximumTerrainRetries)
      ? common.clamp(this.options.maximumTerrainRetries, 0, 5)
      : 2
    this.terrainRetryDelayMs = this.options.terrainRetryDelayMs === undefined
      ? 400
      : Math.max(0, common.finiteNumber(this.options.terrainRetryDelayMs,
        'Terrain retry delay'))
    this.maximumRefreshRetries = Number.isInteger(
      this.options.maximumRefreshRetries)
      ? common.clamp(this.options.maximumRefreshRetries, 0, 3)
      : 1
    this.atmosphere = normalizeAtmosphereOptions(this.options.atmosphere)
    this.desiredRequests = new Map()
    this.retries = new Map()
    this.terrainRetryTimers = new Map()
    this.failedRequests = new Map()
    this.failureExpiry = new Map()
    this.recordCache = new common.LruCache({
      maximumEntries: this.options.maximumRecordEntries || 256,
      maximumBytes: this.options.recordCacheBytes || 8 * 1024 * 1024
    })
    this.scheduler = new common.RequestScheduler(this.maximumTerrainRequests)
    this.diagnosticTimes = new Map()
    this.diagnostics = []
    this.refreshPending = false
    this.refreshing = false
    this.settleRefreshScheduled = false
    this.destroyed = false
    this.paused = false
    this.manifest = null
    this.abi = null
    this.renderer = null
    this.budget = null
    this.camera = null
    this.lastFrame = null
    this.lastSurface = null
    this.meshFrames = new MeshFrames()
    this.presentedFrame = null
    this.presentedSurface = null
    this.lastError = ''
    this.cameraAnimation = null
    this.cameraRefreshTimer = null
    this.interactionRefreshTimer = null
    this.terrainRefreshTimer = null
    this.imageryContinuationTimer = null
    this.terrainRefreshStartedAt = 0
    this.interactionActive = false
    this.cameraPreviewDirty = false
    this.cameraRevision = 0
    this.cameraSignature = ''
    this.consecutiveRefreshFailures = 0
    this.performanceStats = {
      fullUpdate: { count: 0, lastMs: 0, averageMs: 0 },
      lodUpdate: { count: 0, lastMs: 0, averageMs: 0 },
      frameRead: { count: 0, lastMs: 0, averageMs: 0 },
      rendererSetFrame: { count: 0, lastMs: 0, averageMs: 0 },
      cameraPreview: { count: 0, lastMs: 0, averageMs: 0 }
    }
  }

  static async create(options) {
    const runtime = new TerraGlobeRuntime(options)
    try { await runtime.initialize(); return runtime }
    catch (error) { runtime.destroy(); throw error }
  }

  async initialize() {
    const rawManifest = this.options.manifest || await this.fetchManifest()
    this.manifest = this.validateRuntimeManifest(rawManifest)
    const viewport = this.options.viewport || { width: 1, height: 1, devicePixelRatio: 1 }
    this.budget = common.deriveFrameBudget(viewport, {}, this.frameQuality)
    this.canvas.width = this.budget.physicalWidth
    this.canvas.height = this.budget.physicalHeight
    const rendererOptions = {
      urlForTile: (tile) => this.textureUrl(tile),
      onDiagnostic: (kind, detail) => this.diagnostic(kind, detail),
      onContextChange: (event) => this.contextChanged(event),
      onPresented: (sequence) => this.presentMeshFrame(sequence),
      partitionSurface: (this.options.workerUrl &&
        (this.options.workerFactory || typeof Worker !== 'undefined')) ||
        (this.options.abi && this.options.abi.isWorker)
        ? async (resourceId, cells, geometry) => {
          if (geometry && this.abi.generation !== undefined &&
              (geometry.key !== `mesh:${this.abi.generation}:${resourceId}` ||
                !this.meshFrames.resources.has(resourceId))) {
            return surfacePlan.partitionSurfaceAsync(geometry.model, cells)
          }
          const parts = await this.abi.partitionSurface(resourceId, cells)
          return parts || surfacePlan.partitionSurfaceAsync(geometry.model, cells)
        } : null,
      planImagery: (draws, measure, options) => this.abi && this.abi.imageryLayout && !this.abi.isWorker
        ? this.abi.planImagery(draws, measure, options) : null,
      requestRender: () => this.scheduleRender(),
      onImageryCapacityChange: () => this.refreshImagery(),
      geometryCacheBytes: this.budget.geometryCacheBytes,
      partitionCacheBytes: this.budget.partitionCacheBytes,
      managedResources: true,
      workerPlanning: Boolean(this.options.workerUrl &&
        (this.options.workerFactory || typeof Worker !== 'undefined') ||
        this.options.abi && this.options.abi.isWorker),
      fetchTextures: this.options.fetchTextures,
      textureCacheBytes: this.budget.textureCacheBytes,
      maximumTextureEntries: this.budget.maximumTextureEntries,
      uploadBudgetMs: this.budget.uploadBudgetMs,
      mode: this.renderMode,
      textureDescriptor: this.manifest.texture,
      devicePixelRatio: this.budget.devicePixelRatio,
      imageryPixelError: this.imageryPixelError,
      terrainBoundImagery: this.options.terrainBoundImagery === true,
      maximumImagerySubdivisionLevels:
        this.options.maximumImagerySubdivisionLevels,
      maximumImageryDraws: this.options.maximumImageryDraws,
      heightRange: this.options.heightRange,
      atmosphereCapable: this.manifest.transform === 'cylindrical',
      atmosphereEnabled: this.atmosphere.enabled &&
        this.manifest.transform === 'cylindrical',
      planetRadius: this.manifest.radius,
      maximumTextureRequests: Math.max(1, Math.min(
        this.maximumTextureRequests, this.budget.maximumConcurrentRequests)),
      maximumTextureRetries: this.options.maximumTextureRetries,
      textureRetryDelayMs: this.options.textureRetryDelayMs
    }
    const rendererFactory = this.options.rendererFactory ||
      ((canvas, options) => new TerraWebGlRenderer(canvas, options))
    this.renderer = rendererFactory(this.canvas, rendererOptions)
    const rendererMethods = ['capabilities', 'resize', 'setFrame', 'render',
      'stats', 'destroy']
    rendererMethods.forEach((name) => common.invariant(
      this.renderer && typeof this.renderer[name] === 'function',
      `Terra renderer is missing ${name}`))
    this.budget = common.deriveFrameBudget(viewport,
      this.renderer.capabilities(), this.frameQuality)
    this.applyBudget()
    this.canvas.width = this.budget.physicalWidth
    this.canvas.height = this.budget.physicalHeight
    this.renderer.resize(this.budget.physicalWidth, this.budget.physicalHeight)
    if (this.options.abi) {
      this.abi = this.options.abi
    } else if (this.options.workerUrl &&
        (this.options.workerFactory || typeof Worker !== 'undefined')) {
      this.abi = await this.createWorker()
    } else {
      const module = this.options.terraModule || (this.options.wasmUrl
        ? await wasmLoader.instantiateTerraWasmBytes(await (await fetch(this.options.wasmUrl)).arrayBuffer())
        : await wasmLoader.instantiateTerraWasm(this.options.wasmPath))
      this.abi = new TerraAbi(module)
    }
    const abiMethods = this.requiredAbiMethods()
    abiMethods.forEach((name) => common.invariant(
      this.abi && typeof this.abi[name] === 'function',
      `Terra ABI is missing ${name}`))
    await this.abi.loadManifest(this.manifest)
    this.abi.setViewport(this.budget.physicalWidth, this.budget.physicalHeight,
      this.fovRadians)
    this.configureAbi()
    this.applyAtmosphere()
    this.camera = this.createInitialCamera()
    this.refresh()
  }

  createWorker(wasmBytes) {
    return require('./terra_worker_client').TerrainWorkerClient.create({
      workerUrl: this.options.workerUrl, wasmUrl: this.options.wasmUrl,
      workerFactory: this.options.workerFactory,
      workerTimeoutMs: this.options.workerTimeoutMs,
      wasmBytes: wasmBytes && wasmBytes.slice(0),
      onFatal: error => { this.recoverWorker(error) },
      onError: error => {
        this.lastError = common.redactSensitiveText(error.message || String(error))
        this.diagnostic('terrain_worker_failed', { message: this.lastError })
        this.publishState()
      }
    })
  }

  async recoverWorker(error) {
    if (this.destroyed || this.workerRecovering || !this.abi || !this.abi.destroyed) return
    this.lastError = common.redactSensitiveText(error.message || String(error))
    this.diagnostic('terrain_worker_failed', { message: this.lastError })
    if (Date.now() - (this.workerRecoveryAt || 0) > 30000) this.workerRecoveryCount = 0
    const old = this.abi
    this.workerRecovering = true
    this.scheduler.pause()
    this.scheduler.clear()
    this.desiredRequests.clear()
    this.terrainRetryTimers.forEach(timer => clearTimeout(timer))
    this.terrainRetryTimers.clear()
    this.cancelCameraRefresh(); this.cancelTerrainRefresh(); this.cancelInteractionRefresh()
    clearTimeout(this.imageryContinuationTimer)
    this.imageryContinuationTimer = null
    let next
    try {
      // Termination rejects all old RPCs. Let their finally blocks finish before
      // replacing ownership; retain the renderer's last CPU/GPU display cut.
      while (this.refreshing || this.imageryRefreshing || this.presentingSequence) {
        await new Promise(resolve => setTimeout(resolve, 0))
        if (this.destroyed) return
      }
      while ((this.workerRecoveryCount || 0) < 3 && !this.destroyed) {
        this.workerRecoveryAt = Date.now()
        this.workerRecoveryCount = (this.workerRecoveryCount || 0) + 1
        await new Promise(resolve => setTimeout(resolve, this.workerRecoveryCount * 100))
        if (this.destroyed) return
        try {
          next = await this.createWorker(old.wasmBytes)
          await next.loadManifest(this.manifest)
          break
        } catch (failure) {
          if (next) next.destroy()
          next = null
          this.lastError = common.redactSensitiveText(failure.message || String(failure))
        }
      }
      if (!next || this.destroyed) { if (next) next.destroy(); return }
      this.abi = next
      this.abi.setViewport(this.budget.physicalWidth, this.budget.physicalHeight, this.fovRadians)
      this.meshFrames.clear()
      this.presentedFrame = null; this.presentedSurface = null
      this.lastFrame = null; this.lastSurface = null
      this.failedRequests.clear(); this.failureExpiry.clear(); this.retries.clear()
      if (this.renderer.resetWorker) this.renderer.resetWorker()
      this.configureAbi(); this.applyAtmosphere()
      this.refreshPending = true
      this.imageryRefreshPending = false
      this.lastError = ''
      this.diagnostic('terrain_worker_recovered', { attempt: this.workerRecoveryCount })
    } catch (failure) {
      if (next) next.destroy()
      this.lastError = common.redactSensitiveText(failure.message || String(failure))
    } finally {
      this.workerRecovering = false
      if (!this.destroyed && !this.abi.destroyed && !this.paused) {
        this.scheduler.resume()
        this.refreshPending = false
        this.scheduleRefresh()
      }
      if (!this.destroyed && this.abi.destroyed) this.diagnostic('terrain_worker_recovery_failed',
        {message: this.lastError, attempts: this.workerRecoveryCount || 0})
      if (!this.destroyed) this.publishState()
    }
  }

  validateRuntimeManifest(rawManifest) {
    const imagery = this.options.imagery || null
    if (imagery && typeof imagery.resolveTile === 'function') {
      this.textureUrlResolver = imagery.resolveTile
      return common.validateManifest(manifestForImagerySource(
        rawManifest, imagery, 'global-geodetic'), imagery.id)
    }
    if (imagery && imagery.texture) {
      common.invariant(typeof imagery.textureId === 'string' &&
        imagery.textureId.length > 0, 'Imagery profile texture ID is required')
      common.invariant(typeof imagery.urlForTile === 'function',
        'Imagery profile URL resolver is required')
    }
    const manifestForValidation = imagery && imagery.texture
      ? Object.assign({}, rawManifest, { textures: [imagery.texture] })
      : rawManifest
    this.textureUrlResolver = imagery && imagery.texture && imagery.urlForTile
    return common.validateManifest(manifestForValidation,
      imagery && imagery.texture ? imagery.textureId : this.options.textureId)
  }

  requiredAbiMethods() {
    if (this.abi && this.abi.isWorker) {
      return ['loadManifest', 'setViewport', 'setCamera', 'step', 'getCameraSnapshot',
        'submitRecord', 'failRecord', 'retryRecord', 'destroy', 'presentFrame', 'discardFrame']
    }
    const methods = ['loadManifest', 'setViewport', 'setCamera', 'update',
      'getRequests', 'getDrawRanges', 'getPositions', 'getTextureUv',
      'getIndices', 'getCameraSnapshot', 'submitRecord', 'failRecord',
      'retryRecord', 'destroy']
    if (this.manifest && this.manifest.transform === 'cylindrical') {
      methods.splice(3, 0, 'setGlobeTarget')
    }
    return methods
  }

  configureAbi() {}

  applyAtmosphere() {
    if (!this.renderer) return
    if (typeof this.renderer.setAtmosphereEnabled === 'function') {
      this.renderer.setAtmosphereEnabled(this.atmosphere.enabled)
    }
    if (this.atmosphere.enabled && this.abi &&
      typeof this.abi.computeAtmosphere === 'function' &&
      typeof this.renderer.setAtmosphere === 'function') {
      const atmosphere = this.abi.computeAtmosphere(this.atmosphere)
      if (atmosphere && typeof atmosphere.then === 'function') {
        const revision = this.atmosphere
        atmosphere.then(result => {
          if (this.destroyed || revision !== this.atmosphere) return
          this.installAtmosphere(result)
          this.scheduleRender()
        }).catch(error => this.diagnostic('atmosphere_failed', { message: error.message }))
        return
      }
      this.installAtmosphere(atmosphere)
    }
  }

  installAtmosphere(atmosphere) {
    if (atmosphere) {
      atmosphere.sunVisible = atmosphere.sunVisible &&
        this.atmosphere.sunEnabled
      atmosphere.fogEnabled = this.atmosphere.fogEnabled
      atmosphere.fogDensityMultiplier =
        this.atmosphere.fogDensityMultiplier
      this.renderer.setAtmosphere(atmosphere)
    }
  }

  getAtmosphere() {
    return Object.assign({}, this.atmosphere)
  }

  setAtmosphere(value) {
    common.invariant(this.manifest &&
      this.manifest.transform === 'cylindrical',
    'Atmosphere is only available in globe mode')
    common.invariant(value && typeof value === 'object',
      'Atmosphere options are required')
    this.atmosphere = normalizeAtmosphereOptions(
      Object.assign({}, this.atmosphere, value))
    this.applyAtmosphere()
    this.scheduleRender()
    this.publishState()
    return this.getAtmosphere()
  }

  createInitialCamera() {
    return geographicCamera(this.manifest.radius,
      this.budget.physicalWidth, this.budget.physicalHeight, this.fovRadians,
      this.options.initialTarget)
  }

  async fetchManifest() {
    common.invariant(this.serviceOrigin, 'Terrain service origin is required')
    const url = common.joinServiceUrl(this.serviceOrigin,
      this.options.manifestPath || '/terra/v1/datasets/globe/manifest')
    const task = this.request({ url, method: 'GET', timeout: 15000 })
    const response = await task.promise
    return parseJsonResponse(response, 'Terrain manifest request')
  }

  resize(viewport) {
    common.invariant(!this.destroyed, 'Terra globe runtime is destroyed')
    this.budget = common.deriveFrameBudget(viewport,
      this.renderer.capabilities(), this.frameQuality)
    this.applyBudget()
    this.canvas.width = this.budget.physicalWidth
    this.canvas.height = this.budget.physicalHeight
    this.renderer.resize(this.budget.physicalWidth, this.budget.physicalHeight)
    this.abi.setViewport(this.budget.physicalWidth, this.budget.physicalHeight,
      this.fovRadians)
    this.refresh()
  }

  applyBudget() {
    const maximumTerrainRequests = Math.max(1, Math.min(
      this.maximumTerrainRequests, this.budget.maximumConcurrentRequests))
    this.scheduler.maximumConcurrent = maximumTerrainRequests
    if (this.renderer && typeof this.renderer.setBudget === 'function') {
      this.renderer.setBudget({
        geometryCacheBytes: this.budget.geometryCacheBytes,
        partitionCacheBytes: this.budget.partitionCacheBytes,
        textureCacheBytes: this.budget.textureCacheBytes,
        maximumTextureEntries: this.budget.maximumTextureEntries,
        uploadBudgetMs: this.budget.uploadBudgetMs,
        devicePixelRatio: this.budget.devicePixelRatio,
        maximumTextureRequests: Math.max(1, Math.min(
          this.maximumTextureRequests, this.budget.maximumConcurrentRequests))
      })
    }
  }

  viewMode() {
    return this.manifest.transform === 'planar' ? 'planar' : 'globe'
  }

  rangeLimits() {
    return {
      minimum: this.manifest.radius * 1.001,
      maximum: this.manifest.radius * 20
    }
  }

  normalizeView(view) {
    common.invariant(view && typeof view === 'object', 'ViewState is required')
    common.invariant(!view.schema || view.schema === 'terra.view-state.v1',
      'ViewState schema is unsupported')
    const mode = this.viewMode()
    common.invariant(!view.mode || view.mode === mode,
      `ViewState mode must be ${mode}`)
    const target = view.target || {}
    const longitudeDegrees = common.finiteNumber(
      target.longitudeDegrees, 'View target longitude')
    const latitudeDegrees = common.finiteNumber(
      target.latitudeDegrees, 'View target latitude')
    common.invariant(longitudeDegrees >= -180 && longitudeDegrees <= 180 &&
      latitudeDegrees >= -90 && latitudeDegrees <= 90,
    'View target is outside globe bounds')
    const limits = this.rangeLimits()
    const rangeMeters = common.finiteNumber(view.rangeMeters, 'View range')
    common.invariant(rangeMeters >= limits.minimum &&
      rangeMeters <= limits.maximum, 'View range is outside runtime limits')
    const headingDegrees = common.finiteNumber(
      view.headingDegrees, 'View heading')
    const tiltDegrees = common.finiteNumber(view.tiltDegrees, 'View tilt')
    common.invariant(tiltDegrees >= 0 && tiltDegrees <= 80,
      'View tilt is outside [0, 80]')
    return {
      schema: 'terra.view-state.v1',
      mode,
      target: {
        longitudeDegrees,
        latitudeDegrees,
        heightMeters: target.heightMeters === undefined ? 0 :
          common.finiteNumber(target.heightMeters, 'View target height')
      },
      rangeMeters,
      headingDegrees: wrapDegrees(headingDegrees),
      tiltDegrees
    }
  }

  getView() {
    return {
      schema: 'terra.view-state.v1',
      mode: this.viewMode(),
      target: {
        longitudeDegrees: this.camera.longitudeDegrees,
        latitudeDegrees: this.camera.latitudeDegrees,
        heightMeters: 0
      },
      rangeMeters: this.camera.distance,
      headingDegrees: wrapDegrees(this.camera.yawRadians * RADIANS_TO_DEGREES),
      tiltDegrees: this.camera.tiltRadians === 0 ? 0 :
        -this.camera.tiltRadians * RADIANS_TO_DEGREES
    }
  }

  assignView(view) {
    this.camera.longitudeDegrees = view.target.longitudeDegrees
    this.camera.latitudeDegrees = view.target.latitudeDegrees
    this.camera.distance = view.rangeMeters
    this.camera.yawRadians = view.headingDegrees * DEGREES_TO_RADIANS
    this.camera.tiltRadians = -view.tiltDegrees * DEGREES_TO_RADIANS
  }

  interpolateView(start, target, t, headingDelta) {
    return {
      schema: 'terra.view-state.v1',
      mode: start.mode,
      target: {
        longitudeDegrees: start.target.longitudeDegrees +
          wrapDegrees(target.target.longitudeDegrees -
            start.target.longitudeDegrees) * t,
        latitudeDegrees: start.target.latitudeDegrees +
          (target.target.latitudeDegrees - start.target.latitudeDegrees) * t,
        heightMeters: start.target.heightMeters +
          (target.target.heightMeters - start.target.heightMeters) * t
      },
      rangeMeters: start.rangeMeters +
        (target.rangeMeters - start.rangeMeters) * t,
      headingDegrees: start.headingDegrees + headingDelta * t,
      tiltDegrees: start.tiltDegrees +
        (target.tiltDegrees - start.tiltDegrees) * t
    }
  }

  setView(view, options) {
    const normalized = this.normalizeView(view)
    const animation = options || {}
    if (animation.animate) {
      this.animateView(normalized, animation.durationMs)
      return normalized
    }
    this.cancelAnimation()
    this.assignView(normalized)
    this.refresh()
    return this.getView()
  }

  animateView(target, durationMs) {
    this.cancelAnimation()
    const start = this.getView()
    const duration = common.clamp(durationMs === undefined ? 250 :
      common.finiteNumber(durationMs, 'Animation duration'), 0, 3000)
    if (duration === 0) {
      this.assignView(target)
      this.refresh()
      return
    }
    const startedAt = Date.now()
    const headingDelta = wrapDegrees(
      target.headingDegrees - start.headingDegrees)
    const step = () => {
      if (!this.cameraAnimation) {
        return
      }
      const now = Date.now()
      const elapsed = now - startedAt
      const linear = common.clamp(elapsed / duration, 0, 1)
      const t = 1 - Math.pow(1 - linear, 3)
      const view = this.interpolateView(start, target, t, headingDelta)
      this.assignView(view)
      const lodRefreshDue = linear >= 1 ||
        now - this.cameraAnimation.lastLodRefreshAt >=
          ANIMATION_LOD_INTERVAL_MS
      if (lodRefreshDue) {
        this.cameraAnimation.lastLodRefreshAt = now
        this.refresh()
      } else if (!this.previewCamera()) {
        this.refresh()
      }
      if (linear >= 1) {
        this.cameraAnimation = null
        this.cameraEvent('camerasettle', { view: this.getView() })
      } else {
        this.cameraAnimation.timer = setTimeout(step, 16)
      }
    }
    this.cameraAnimation = {
      lastLodRefreshAt: startedAt,
      timer: setTimeout(step, 0)
    }
  }

  cancelAnimation() {
    if (!this.cameraAnimation) {
      return false
    }
    clearTimeout(this.cameraAnimation.timer)
    this.cameraAnimation = null
    this.cameraEvent('animationcancel', { view: this.getView() })
    return true
  }

  cameraEvent(type, detail) {
    if (typeof this.options.onCameraEvent === 'function') {
      this.options.onCameraEvent(type, detail || {})
    }
  }

  panGround(deltaX, deltaY) {
    const dpr = Math.max(1, this.budget.devicePixelRatio || 1)
    const width = this.budget.physicalWidth / dpr, height = this.budget.physicalHeight / dpr
    const snapshot = cameraSnapshot(this.manifest, this.camera,
      { width: this.budget.physicalWidth, height: this.budget.physicalHeight, fovRadians: this.fovRadians })
    const ray = (x, y) => ground.cameraRay(snapshot, x, y, width, height, this.fovRadians)
    const globe = this.manifest.transform === 'cylindrical'
    const hit = r => ground.surfaceHit(this.presentedSurface, r) || (globe
      ? ground.sphereHit(r, this.manifest.radius)
      : (r.direction[2] < -1e-8 ? r.origin.map((v, i) => v - r.origin[2] / r.direction[2] * r.direction[i]) : null))
    const anchor = hit(ray(width / 2, height / 2))
    const moved = hit(ray(width / 2 + deltaX, height / 2 + deltaY))
    if (!anchor || !moved) return false
    if (!globe) {
      this.camera.x = common.clamp(this.camera.x + anchor[0] - moved[0], this.manifest.minimumU, this.manifest.maximumU)
      this.camera.y = common.clamp(this.camera.y + anchor[1] - moved[1], this.manifest.minimumV, this.manifest.maximumV)
      return true
    }
    const lon = this.camera.longitudeDegrees * DEGREES_TO_RADIANS
    const lat = this.camera.latitudeDegrees * DEGREES_TO_RADIANS
    const target = [Math.sin(lon) * Math.cos(lat), Math.sin(lat), Math.cos(lon) * Math.cos(lat)]
    const rotated = ground.rotateBetween(target, moved, anchor)
    if (!rotated) return false
    this.camera.longitudeDegrees = wrapDegrees(Math.atan2(rotated[0], rotated[2]) * RADIANS_TO_DEGREES)
    this.camera.latitudeDegrees = common.clamp(Math.asin(common.clamp(rotated[1], -1, 1)) * RADIANS_TO_DEGREES, -85, 85)
    return true
  }

  constrainCamera() {
    if (this.manifest.transform !== 'cylindrical') return false
    const signature = [this.camera.longitudeDegrees, this.camera.latitudeDegrees,
      this.camera.distance, this.camera.tiltRadians, this.camera.yawRadians,
      this.presentedSurface && this.presentedSurface.updateState && this.presentedSurface.updateState.meshRevision].join('|')
    if (signature === this.clearanceSignature) return false
    const clearance = this.options.minimumTerrainClearanceMeters === undefined
      ? 200 : common.finiteNumber(this.options.minimumTerrainClearanceMeters, 'Terrain clearance')
    common.invariant(clearance >= 0 && clearance <= 10000, 'Terrain clearance is invalid')
    let changed = false
    for (let pass = 0; pass < 2; ++pass) {
      const snapshot = cameraSnapshot(this.manifest, this.camera, {
        width: this.budget.physicalWidth, height: this.budget.physicalHeight, fovRadians: this.fovRadians })
      const radius = this.manifest.radius, length = Math.hypot(...snapshot.cameraPosition)
      const up = snapshot.cameraPosition.map(v => v / length)
      const surface = ground.surfaceHit(this.presentedSurface,
        { origin: up.map(v => v * (radius + 100000)), direction: up.map(v => -v) })
      const elevation = surface ? Math.max(0, Math.hypot(...surface) - radius) : 0
      this.cameraGround = { eyeHeightMeters: length - radius, terrainHeightMeters: elevation,
        minimumClearanceMeters: clearance, terrainSampleAvailable: Boolean(surface) }
      const height = elevation + clearance
      if (length - radius >= height - 0.01) break
      const c = radius * Math.cos(this.camera.tiltRadians)
      const q = 2 * radius * height + height * height
      this.camera.distance = Math.min(this.rangeLimits().maximum, radius + q / (Math.sqrt(c * c + q) + c))
      changed = true
    }
    this.clearanceSignature = changed ? null : signature
    return changed
  }

  applyPanPixels(deltaX, deltaY) {
    if (this.panGround(deltaX, deltaY)) return
    const radius = this.manifest.radius
    const devicePixelRatio = Math.max(1, this.budget.devicePixelRatio || 1)
    const viewportHeight = Math.max(1,
      this.budget.physicalHeight / devicePixelRatio)
    const altitude = Math.max(radius * 0.001,
      this.camera.distance - radius)
    const metersPerPixel = 2 * altitude * Math.tan(this.fovRadians / 2) /
      viewportHeight
    const tiltScale = 1 / Math.max(0.25,
      Math.cos(Math.abs(this.camera.tiltRadians)))
    const localEast = -deltaX * metersPerPixel
    const localNorth = deltaY * metersPerPixel * tiltScale
    const heading = this.camera.yawRadians
    const east = localEast * Math.cos(heading) +
      localNorth * Math.sin(heading)
    const north = -localEast * Math.sin(heading) +
      localNorth * Math.cos(heading)
    const latitudeRadians = this.camera.latitudeDegrees * DEGREES_TO_RADIANS
    const longitudeRadius = radius * Math.max(Math.cos(latitudeRadians),
      Math.cos(85 * DEGREES_TO_RADIANS))
    this.camera.longitudeDegrees = wrapDegrees(
      this.camera.longitudeDegrees + east / longitudeRadius *
        RADIANS_TO_DEGREES)
    this.camera.latitudeDegrees = common.clamp(
      this.camera.latitudeDegrees + north / radius * RADIANS_TO_DEGREES,
      -85, 85)
  }

  applyZoomScale(value, name) {
    const scale = common.finiteNumber(value, name || 'Zoom scale')
    common.invariant(scale > 0, `${name || 'Zoom scale'} must be positive`)
    const radius = this.manifest.radius
    const limits = this.rangeLimits()
    const previousAltitude = Math.max(limits.minimum - radius,
      this.camera.distance - radius)
    const nextAltitude = common.clamp(previousAltitude * scale,
      limits.minimum - radius, limits.maximum - radius)
    this.camera.distance = radius + nextAltitude
    return nextAltitude / previousAltitude
  }

  applyInteraction(change) {
    const value = change || {}
    this.cancelAnimation()
    const panX = common.finiteNumber(value.xPixels || 0,
      'Interaction pan X')
    const panY = common.finiteNumber(value.yPixels || 0,
      'Interaction pan Y')
    const headingDegrees = common.finiteNumber(
      value.headingDegrees || 0, 'Heading delta')
    const tiltDegrees = common.finiteNumber(
      value.tiltDegrees || 0, 'Tilt delta')
    const zoomChanged = value.zoomScale !== undefined && value.zoomScale !== 1
    if (panX || panY) {
      this.applyPanPixels(panX, panY)
    }
    if (zoomChanged) {
      const effectiveScale = this.applyZoomScale(value.zoomScale,
        'Interaction zoom scale')
      if (value.anchor) {
        const dpr = Math.max(1, this.budget.devicePixelRatio || 1)
        const width = this.budget.physicalWidth / dpr
        const height = this.budget.physicalHeight / dpr
        const anchorScale = 1 - 1 / effectiveScale
        this.applyPanPixels(
          (common.finiteNumber(value.anchor.x, 'Zoom anchor X') - width / 2) *
            anchorScale,
          (common.finiteNumber(value.anchor.y, 'Zoom anchor Y') - height / 2) *
            anchorScale)
      }
    }
    this.camera.yawRadians = wrapRadians(this.camera.yawRadians +
      headingDegrees * DEGREES_TO_RADIANS)
    this.camera.tiltRadians = common.clamp(this.camera.tiltRadians -
      tiltDegrees * DEGREES_TO_RADIANS, MIN_TILT_RADIANS, MAX_TILT_RADIANS)
    const changed = panX || panY || zoomChanged ||
      headingDegrees || tiltDegrees
    if (!changed) return
    if (this.interactionActive && this.previewCamera()) {
      this.scheduleInteractionRefresh()
      return
    }
    this.refresh()
  }

  cancelCameraRefresh() {
    if (this.cameraRefreshTimer === null) {
      return
    }
    clearTimeout(this.cameraRefreshTimer)
    this.cameraRefreshTimer = null
  }

  scheduleCameraRefresh() {
    if (this.destroyed || this.paused) {
      this.cameraPreviewDirty = true
      this.refreshPending = true
      return
    }
    if (!this.previewCamera()) {
      this.refresh()
      return
    }
    if (this.cameraRefreshTimer !== null) return
    this.cameraRefreshTimer = setTimeout(() => {
      this.cameraRefreshTimer = null
      if (this.destroyed) return
      if (this.paused || this.interactionActive) {
        this.refreshPending = true
        return
      }
      this.refresh()
    }, this.cameraSettleDelayMs)
  }

  panBy(change) {
    const value = change || {}
    this.cancelAnimation()
    this.applyPanPixels(common.finiteNumber(value.xPixels, 'Pan X'),
      common.finiteNumber(value.yPixels, 'Pan Y'))
    this.scheduleCameraRefresh()
  }

  zoomBy(scale, options) {
    this.cancelAnimation()
    const effectiveScale = this.applyZoomScale(scale, 'Zoom scale')
    const anchor = options && options.anchor
    if (anchor) {
      const dpr = Math.max(1, this.budget.devicePixelRatio || 1)
      const width = this.budget.physicalWidth / dpr
      const height = this.budget.physicalHeight / dpr
      const anchorScale = 1 - 1 / effectiveScale
      this.applyPanPixels(
        (common.finiteNumber(anchor.x, 'Zoom anchor X') - width / 2) *
          anchorScale,
        (common.finiteNumber(anchor.y, 'Zoom anchor Y') - height / 2) *
          anchorScale)
    }
    this.scheduleCameraRefresh()
  }

  orbitBy(change) {
    const value = change || {}
    this.cancelAnimation()
    this.camera.yawRadians = wrapRadians(this.camera.yawRadians +
      common.finiteNumber(value.headingDegrees || 0, 'Heading delta') *
        DEGREES_TO_RADIANS)
    this.camera.tiltRadians = common.clamp(this.camera.tiltRadians -
      common.finiteNumber(value.tiltDegrees || 0, 'Tilt delta') *
        DEGREES_TO_RADIANS, MIN_TILT_RADIANS, MAX_TILT_RADIANS)
    this.scheduleCameraRefresh()
  }

  setTilt(tiltDegrees) {
    const value = common.finiteNumber(tiltDegrees, 'Tilt')
    common.invariant(value >= 0 && value <= 80,
      'Tilt is outside [0, 80]')
    this.cancelAnimation()
    this.camera.tiltRadians = -value * DEGREES_TO_RADIANS
    this.scheduleCameraRefresh()
  }

  reset() {
    this.cancelAnimation()
    this.camera = geographicCamera(this.manifest.radius,
      this.budget.physicalWidth, this.budget.physicalHeight, this.fovRadians,
      this.options.initialTarget)
    this.refresh()
  }

  retryFailed() {
    common.invariant(!this.destroyed, 'Terra globe runtime is destroyed')
    if (this.abi && this.abi.isWorker && this.abi.destroyed) {
      this.workerRecoveryCount = 0
      this.recoverWorker(new Error('Retry terrain Worker'))
      return true
    }
    const terrainFailures = Array.from(this.failedRequests.entries())
    const terrainRetry = terrainFailures.length || this.retries.size
    const textureRetry = this.renderer &&
      typeof this.renderer.retryTextures === 'function' &&
      this.renderer.retryTextures()
    if (!terrainRetry && !textureRetry) {
      return false
    }
    terrainFailures.forEach(([key, request]) => {
      try {
        this.abi.retryRecord(request.kind, request.key)
        this.failedRequests.delete(key)
        this.failureExpiry.delete(key)
      } catch (error) {
        this.diagnostic('terrain_retry_record_failed', {
          key, message: error.message || String(error)
        })
      }
    })
    this.retries.clear()
    this.lastError = ''
    if (terrainRetry) {
      this.refresh()
    } else {
      this.scheduleRender()
      this.publishState()
    }
    return true
  }

  zoom(scale) {
    this.zoomBy(scale)
  }

  setTargetDegrees(longitudeDegrees, latitudeDegrees) {
    const longitude = common.finiteNumber(longitudeDegrees,
      'Target longitude')
    const latitude = common.finiteNumber(latitudeDegrees, 'Target latitude')
    common.invariant(longitude >= -180 && longitude <= 180,
      'Target longitude is outside [-180, 180]')
    common.invariant(latitude >= -90 && latitude <= 90,
      'Target latitude is outside [-90, 90]')
    this.camera.longitudeDegrees = longitude
    this.camera.latitudeDegrees = latitude
    this.refresh()
  }

  moveSurfacePixels(deltaX, deltaY) {
    this.panBy({ xPixels: deltaX, yPixels: deltaY })
  }

  applyCamera(change) {
    const value = change || {}
    if (value.zoomScale !== undefined) {
      this.applyZoomScale(value.zoomScale, 'Zoom scale')
    }
    if (value.tiltDelta !== undefined) {
      this.camera.tiltRadians = common.clamp(
        this.camera.tiltRadians +
          common.finiteNumber(value.tiltDelta, 'Tilt delta'),
        MIN_TILT_RADIANS, MAX_TILT_RADIANS)
    }
    if (value.yawDelta !== undefined) {
      this.camera.yawRadians = wrapRadians(this.camera.yawRadians +
        common.finiteNumber(value.yawDelta, 'Yaw delta'))
    }
    this.scheduleCameraRefresh()
  }

  setTiltRadians(value) {
    this.setTilt(-common.finiteNumber(value, 'Tilt') * RADIANS_TO_DEGREES)
  }

  tilt45() {
    this.setTiltRadians(-Math.PI / 4)
  }

  rotateYaw(delta) {
    this.camera.yawRadians = wrapRadians(this.camera.yawRadians +
      common.finiteNumber(delta, 'Yaw'))
    this.scheduleCameraRefresh()
  }

  topDown() {
    this.camera.tiltRadians = 0
    this.scheduleCameraRefresh()
  }

  northUp() {
    this.camera.yawRadians = 0
    this.scheduleCameraRefresh()
  }

  focusInitialTarget(distanceScale) {
    const scale = distanceScale === undefined
      ? 1.45
      : common.finiteNumber(distanceScale, 'Focus distance scale')
    common.invariant(scale >= 1.001 && scale <= 20,
      'Focus distance scale is outside [1.001, 20]')
    const target = this.options.initialTarget || {
      longitudeDegrees: 0,
      latitudeDegrees: 0
    }
    this.camera.longitudeDegrees = common.finiteNumber(
      target.longitudeDegrees, 'Initial target longitude')
    this.camera.latitudeDegrees = common.finiteNumber(
      target.latitudeDegrees, 'Initial target latitude')
    this.camera.distance = this.manifest.radius * scale
    this.camera.tiltRadians = 0
    this.camera.yawRadians = 0
    this.refresh()
  }

  synchronizeCameraRevision() {
    if (!this.camera || !this.budget) {
      return this.cameraRevision
    }
    const target = this.manifest.transform === 'cylindrical'
      ? [this.camera.longitudeDegrees, this.camera.latitudeDegrees]
      : [this.camera.x, this.camera.y]
    this.constrainCamera()
    const signature = target.concat([
      this.camera.distance,
      this.camera.tiltRadians,
      this.camera.yawRadians,
      this.budget.physicalWidth,
      this.budget.physicalHeight,
      this.manifest.texture.id, this.manifest.texture.matrix_level_offset,
      this.manifest.texture.maximum_level,
      this.imageryRevision || 0
    ]).join('|')
    if (signature !== this.cameraSignature) {
      this.failureExpiry.forEach((expires, key) => {
        if (expires > Date.now()) return
        const request = this.failedRequests.get(key)
        if (request && this.abi) this.abi.retryRecord(request.kind, request.key)
        this.failedRequests.delete(key)
        this.failureExpiry.delete(key)
      })
      this.cameraSignature = signature
      this.retries.clear()
      this.consecutiveRefreshFailures = 0
      this.cameraRevision += 1
    }
    return this.cameraRevision
  }

  applyNativeCamera() {
    this.synchronizeCameraRevision()
    if (this.manifest.transform === 'cylindrical') {
      this.abi.setGlobeTarget(this.camera.longitudeDegrees, this.camera.latitudeDegrees)
    } else this.abi.setPlanarTarget(this.camera.x, this.camera.y)
    this.abi.setCamera(this.camera)
  }

  previewCamera() {
    if (!this.lastFrame || !this.abi ||
      typeof this.abi.getCameraSnapshot !== 'function' ||
      !this.renderer || typeof this.renderer.setCameraFrame !== 'function') {
      return false
    }
    const startedAt = monotonicNow()
    try {
      this.applyNativeCamera()
      const snapshot = this.abi.getCameraSnapshot()
      this.lastFrame = Object.assign({}, this.lastFrame, snapshot)
      if (this.presentedFrame) this.presentedFrame = Object.assign({}, this.presentedFrame, snapshot)
      this.renderer.setCameraFrame(snapshot)
      this.cameraPreviewDirty = true
      if (this.abi.isWorker) this.scheduleImageryContinuation()
      recordTiming(this.performanceStats.cameraPreview,
        monotonicNow() - startedAt)
      this.lastError = ''
      this.scheduleRender()
      return true
    } catch (error) {
      this.diagnostic('camera_preview_failed', {
        message: common.redactSensitiveText(error.message || String(error))
      })
      return false
    }
  }

  cancelInteractionRefresh() {
    if (this.interactionRefreshTimer !== null) clearTimeout(this.interactionRefreshTimer)
    this.interactionRefreshTimer = null
  }

  scheduleInteractionRefresh() {
    if (this.destroyed || this.paused || !this.interactionActive ||
        this.interactionRefreshTimer !== null) return
    // Keep the camera path responsive and bound planning to at most one pending
    // latest-camera update. I/O completions use the same coalesced wake-up.
    const delay = Math.max(120, Math.min(500,
      this.performanceStats.fullUpdate.lastMs * 4))
    this.interactionRefreshTimer = setTimeout(() => {
      this.interactionRefreshTimer = null
      if (this.destroyed || this.paused || !this.interactionActive) return
      if (!this.cameraPreviewDirty && !this.refreshPending) return
      this.refreshPending = false
      this.refresh()
    }, delay)
  }

  setInteractionActive(active) {
    const next = Boolean(active)
    if (this.interactionActive === next) {
      return
    }
    this.interactionActive = next
    if (!next) this.cancelInteractionRefresh()
    if (this.renderer && typeof this.renderer.setInteractionActive === 'function') {
      this.renderer.setInteractionActive(next)
    }
    const settleRefresh = !next &&
      (this.cameraPreviewDirty || this.refreshPending)
    if (settleRefresh) {
      this.cancelCameraRefresh()
      this.cameraPreviewDirty = false
      this.scheduleSettledRefresh()
      return
    }
    this.publishState()
  }

  setDebugRendering(options) {
    if (this.renderer && typeof this.renderer.setDebugOptions === 'function') {
      this.renderer.setDebugOptions(options)
      this.publishState()
    }
  }

  scheduleImageryContinuation(delayMs = 16) {
    if (this.destroyed || this.paused || this.imageryContinuationTimer !== null) return
    this.imageryContinuationTimer = setTimeout(() => {
      this.imageryContinuationTimer = null
      this.refreshImagery()
    }, delayMs)
  }

  async refreshImagery() {
    if (this.destroyed || this.paused || this.workerRecovering || this.abi && this.abi.destroyed) return
    if (!this.abi || !this.abi.isWorker || !this.renderer.setImageryPlan) {
      this.cameraSignature = ''
      this.scheduleRefresh()
      return
    }
    if (this.imageryRefreshing) { this.imageryRefreshPending = true; return }
    const surface = this.meshFrames.candidate || this.meshFrames.presented
    if (!surface) return
    const revision = this.cameraRevision, source = this.imageryRevision || 0
    const options = this.renderer.imageryPlanningOptions()
    const signature = value => JSON.stringify(Object.assign({}, value, {admissionRevision: undefined}))
    const planningSignature = signature(options)
    this.imageryRefreshing = true
    this.imageryRefreshPending = false
    const applyResult = (result, streaming) => {
      if (result.superseded) { this.imageryRefreshPending = true; return }
      if (this.destroyed || this.paused) return
      if (source !== (this.imageryRevision || 0) ||
          planningSignature !== signature(this.renderer.imageryPlanningOptions())) {
        // Source and capacity changes need a fresh plan. A partition eviction
        // alone can reuse this snapshot; GPU admission still checks its bytes.
        if (streaming && this.abi.cancelImagery) {
          this.imageryRefreshPending = true
          this.abi.cancelImagery()
        } else this.scheduleImageryContinuation()
        return
      }
      if (result.pending) { if (!streaming) this.scheduleImageryContinuation(4); return }
      const currentSurface = this.meshFrames.candidate || this.meshFrames.presented
      if (!currentSurface) return
      const currentCamera = result.viewRevision === undefined ? revision === this.cameraRevision :
        result.viewRevision === this.abi.viewRevision
      const nativePlan = result.imageryPlan, quality = nativePlan.quality
      // Coarse snapshots can span terrain publications. The renderer validates
      // every current immutable resource before calling that plan complete.
      const currentView = currentCamera && (quality.coarsening ||
        (surface === currentSurface || result.sequence === currentSurface.frame.sequence) &&
        (result.meshRevision === undefined || result.meshRevision === currentSurface.updateState.meshRevision))
      const plan = Object.assign({}, nativePlan, {
        draws: currentView ? nativePlan.draws : nativePlan.draws.map(draw =>
          Object.assign({}, draw, {imageryCapacityCoarsened: false})),
        quality: Object.assign({}, quality,
        {planningComplete: quality.planningComplete !== false && currentView,
          cameraCurrent: currentCamera,
          coarsening: Boolean(quality.coarsening && currentCamera)})})
      if (this.renderer.setImageryPlan(currentSurface.frame.sequence, plan,
        currentCamera ? result.measurements : []) === false) {
        this.scheduleImageryContinuation()
        return
      }
      if (streaming) { this.scheduleRender(); return }
      if (result.continuation) this.scheduleImageryContinuation(4)
      else if (plan.quality.planningComplete === false || this.renderer.current &&
          this.renderer.current.imageryPlan.quality.planningComplete === false) this.scheduleImageryContinuation()
      this.scheduleRender()
    }
    try {
      const result = await this.abi.planImagery(surface.frame.sequence, options, value => applyResult(value, true))
      applyResult(result, false)
    } catch (error) {
      if (!this.destroyed && !this.workerRecovering) {
        this.diagnostic('imagery_refresh_failed', { message: error.message })
        if (!this.abi.destroyed) this.scheduleImageryContinuation()
      }
    } finally {
      this.imageryRefreshing = false
      if (this.imageryRefreshPending && !this.destroyed && !this.paused) this.refreshImagery()
    }
  }

  async refresh() {
    if (this.destroyed || this.workerRecovering || this.abi && this.abi.destroyed) {
      return
    }
    this.cancelCameraRefresh()
    if (this.paused) {
      this.refreshPending = true
      return
    }
    if (this.refreshing) {
      this.refreshPending = true
      return
    }
    const candidate = this.meshFrames.candidate
    if (candidate && (candidate.frame.coverageComplete !== false ||
        this.presentingSequence === candidate.frame.sequence)) {
      this.refreshPending = true
      return
    }
    const startedAt = monotonicNow()
    this.refreshing = true
    try {
      // An incomplete coverage cut cannot receive a display receipt. New
      // records or a camera change must be able to replace it while the last
      // presented cut remains owned and visible.
      if (candidate) {
        if (this.abi.isWorker) await this.abi.discardFrame(candidate.frame.sequence)
        this.meshFrames.discard(candidate.frame.sequence)
        if (this.destroyed) return
        if (this.paused) { this.refreshPending = true; return }
      }
      this.applyNativeCamera()
      let phaseStartedAt = monotonicNow()
      const incremental = this.abi.incrementalLayout &&
        typeof this.renderer.setMeshFrame === 'function'
      const revision = this.cameraRevision
      let meshFrame
      const updateBudget = common.terrainResourceBudget(this.manifest.patchDimension,
        this.budget, this.options.terrainUpdateBudget)
      if (this.abi.isWorker) {
        const packet = await this.abi.step(this.budget.lodThreshold,
          updateBudget, this.meshFrames,
          this.renderer.imageryPlanningOptions && this.renderer.imageryPlanningOptions())
        if (this.destroyed) return
        if (packet.superseded) { this.refreshPending = true; return }
        if (this.paused || revision !== this.cameraRevision) {
          await this.abi.discardFrame(packet.frame.sequence)
          this.refreshPending = true
          return
        }
        meshFrame = this.meshFrames.adopt(packet)
      } else {
        meshFrame = incremental ? this.meshFrames.read(this.abi,
          this.budget.lodThreshold, updateBudget) : null
      }
      const frame = meshFrame ? meshFrame.frame : this.abi.update(this.budget.lodThreshold)
      recordTiming(this.performanceStats.lodUpdate,
        monotonicNow() - phaseStartedAt)
      phaseStartedAt = monotonicNow()
      const requests = meshFrame && meshFrame.requests || this.abi.getRequests()
      const draws = meshFrame ? meshFrame.draws : this.abi.getDrawRanges()
      const positions = meshFrame ? null : this.abi.getPositions(frame.positionFloatCount)
      const textureUv = meshFrame ? null : this.abi.getTextureUv(frame.textureFloatCount)
      const indices = meshFrame ? meshFrame.indices : this.abi.getIndices()
      recordTiming(this.performanceStats.frameRead,
        monotonicNow() - phaseStartedAt)
      this.lastFrame = frame
      this.lastSurface = meshFrame || { draws, positions, textureUv, indices }
      phaseStartedAt = monotonicNow()
      if (meshFrame) {
        this.renderer.setMeshFrame(frame, draws, meshFrame.resources, indices,
          meshFrame.updateState, meshFrame.imageryPlan, meshFrame.measurements)
        if (draws.length === 0) this.presentMeshFrame(frame.sequence)
        if (this.abi.isWorker && this.renderer.setImageryPlan) this.imageryRefreshPending = true
      } else {
        this.renderer.setFrame(frame, draws, positions, textureUv, indices)
      }
      recordTiming(this.performanceStats.rendererSetFrame,
        monotonicNow() - phaseStartedAt)
      this.cameraPreviewDirty = false
      this.syncTerrainRequests(requests)
      this.lastError = ''
      this.consecutiveRefreshFailures = 0
      recordTiming(this.performanceStats.fullUpdate,
        monotonicNow() - startedAt)
      this.scheduleRender()
      if (frame.decisionsComplete === false && (requests.length === 0 || meshFrame &&
        (meshFrame.updateState.pendingPriorityUpdateCount > 0 || meshFrame.updateState.budgetExhausted))) {
        this.scheduleRefresh()
      }
      this.publishState()
    } catch (error) {
      recordTiming(this.performanceStats.fullUpdate,
        monotonicNow() - startedAt)
      this.lastError = common.redactSensitiveText(error.message || String(error))
      this.diagnostic('runtime_refresh_failed', { message: this.lastError })
      this.consecutiveRefreshFailures += 1
      if (this.consecutiveRefreshFailures <= this.maximumRefreshRetries) {
        this.scheduleRefresh()
      }
      this.publishState()
    } finally {
      this.refreshing = false
      if (this.imageryRefreshPending) this.refreshImagery()
      if (this.refreshPending) {
        this.refreshPending = false
        this.scheduleRefresh()
      }
    }
  }

  async presentMeshFrame(sequence) {
    if (this.destroyed || !this.meshFrames.candidate ||
        this.meshFrames.candidate.frame.sequence !== sequence ||
        this.presentingSequence === sequence) return
    this.presentingSequence = sequence
    try {
      await this.abi.presentFrame(sequence)
      if (this.destroyed || !this.meshFrames.present(sequence)) return
      this.presentedFrame = this.meshFrames.presented.frame
      if (this.cameraPreviewDirty) this.presentedFrame = Object.assign({},
        this.presentedFrame, this.abi.getCameraSnapshot())
      this.presentedSurface = this.meshFrames.presented
      if (this.constrainCamera()) { this.previewCamera(); this.refreshPending = true }
      if (this.refreshPending) {
        this.refreshPending = false
        this.scheduleRefresh()
      }
    } catch (error) {
      if (!this.destroyed) this.diagnostic('frame_receipt_failed', { message: error.message })
    } finally {
      this.presentingSequence = null
      if (this.imageryRefreshPending) this.refreshImagery()
    }
  }

  scheduleRefresh() {
    if (this.destroyed) {
      return
    }
    if (this.paused || this.interactionActive) {
      this.refreshPending = true
      if (this.interactionActive) this.scheduleInteractionRefresh()
      return
    }
    if (this.refreshing) {
      this.refreshPending = true
      return
    }
    if (this.refreshPending) {
      return
    }
    this.refreshPending = true
    const refresh = () => {
      if (this.destroyed || this.paused || this.interactionActive) {
        return
      }
      this.refreshPending = false
      this.refresh()
    }
    if (this.canvas &&
      typeof this.canvas.requestAnimationFrame === 'function') {
      this.canvas.requestAnimationFrame(refresh)
    } else {
      setTimeout(refresh, 0)
    }
  }

  scheduleTerrainRefresh() {
    if (this.destroyed || this.terrainRefreshTimer !== null) {
      return
    }
    if (this.terrainRefreshStartedAt === 0) {
      this.terrainRefreshStartedAt = Date.now()
    }
    const flush = () => {
      this.terrainRefreshTimer = null
      if (this.destroyed) {
        this.terrainRefreshStartedAt = 0
        return
      }
      const requests = this.scheduler.stats()
      const elapsed = Date.now() - this.terrainRefreshStartedAt
      if (requests.active === 0 && requests.queued === 0 ||
        elapsed >= this.terrainRefreshMaximumDelayMs) {
        this.terrainRefreshStartedAt = 0
        this.scheduleRefresh()
        return
      }
      const remaining = this.terrainRefreshMaximumDelayMs - elapsed
      this.terrainRefreshTimer = setTimeout(flush,
        Math.min(this.terrainRefreshBatchMs, remaining))
    }
    this.terrainRefreshTimer = setTimeout(flush,
      this.terrainRefreshBatchMs)
  }

  cancelTerrainRefresh() {
    if (this.terrainRefreshTimer !== null) {
      clearTimeout(this.terrainRefreshTimer)
      this.terrainRefreshTimer = null
    }
    this.terrainRefreshStartedAt = 0
  }

  scheduleSettledRefresh() {
    if (this.destroyed) {
      return
    }
    this.refreshPending = true
    if (this.settleRefreshScheduled) {
      return
    }
    this.settleRefreshScheduled = true
    const settle = () => {
      setTimeout(() => {
        this.settleRefreshScheduled = false
        if (this.destroyed || this.paused || this.interactionActive) {
          return
        }
        if (!this.refreshPending) {
          return
        }
        this.refreshPending = false
        this.refresh()
      }, 0)
    }
    if (this.canvas &&
      typeof this.canvas.requestAnimationFrame === 'function') {
      this.canvas.requestAnimationFrame(settle)
    } else {
      setTimeout(settle, 0)
    }
  }

  scheduleRender() {
    if (this.destroyed || this.paused || !this.renderer) {
      return
    }
    if (this.renderScheduled) {
      return
    }
    this.renderScheduled = true
    const render = () => {
      this.renderScheduled = false
      if (!this.destroyed && !this.paused) {
        this.renderer.render()
        this.publishState()
      }
    }
    if (this.canvas && typeof this.canvas.requestAnimationFrame === 'function') {
      this.canvas.requestAnimationFrame(render)
    } else {
      setTimeout(render, 0)
    }
  }

  syncTerrainRequests(requests) {
    const ordered = orderTerrainRequests(requests)
    const desired = new Set(ordered.map(request => common.patchKeyString(request.kind, request.key)))
    this.desiredRequests.clear()
    ordered.forEach(request => this.desiredRequests.set(common.patchKeyString(request.kind, request.key), request))
    this.scheduler.cancelExcept(desired)
    ordered.forEach((request) => {
      const key = common.patchKeyString(request.kind, request.key)
      desired.add(key)
      this.desiredRequests.set(key, request)
      const cached = this.recordCache.get(key)
      if (cached) {
        if (this.abi.isWorker) {
          const owner = this.abi
          this.scheduler.enqueue(key, () => ({
            promise: owner.submitRecord(request.kind, request.key, cached)
              .then(() => this.scheduleTerrainRefresh()).catch(error => {
                if (owner !== this.abi || owner.destroyed) return
                this.recordCache.delete(key)
                this.handleTerrainFailure(key, request, this.cameraRevision, error)
              }), abort() {}
          }), terrainRequestPriority(request))
          return
        }
        try {
          this.abi.submitRecord(request.kind, request.key, cached)
          this.scheduleRefresh()
        } catch (error) {
          this.recordCache.delete(key)
          this.diagnostic('record_cache_rejected', { key, message: error.message })
        }
        return
      }
      if (!this.failedRequests.has(key)) {
        this.enqueueTerrainRequest(key, request, this.cameraRevision)
      }
    })
    this.failedRequests.forEach((request, key) => {
      if (!desired.has(key) && this.failedRequests.size > 1024) {
        this.failedRequests.delete(key)
        this.failureExpiry.delete(key)
        this.retries.delete(key)
      }
    })
    this.scheduler.cancelExcept(desired)
  }

  enqueueTerrainRequest(key, request, revision) {
    this.scheduler.enqueue(key,
      () => this.startTerrainRequest(key, request, revision),
      terrainRequestPriority(request))
  }

  startTerrainRequest(key, request, revision) {
    const owner = this.abi
    const endpoint = request.kind === REQUEST_ROOT
      ? this.manifest.rootEndpoint
      : this.manifest.detailEndpoint
    const url = common.joinServiceUrl(this.serviceOrigin,
      common.replaceTemplate(endpoint, request.key))
    let task
    try {
      task = this.request({
        url,
        method: 'GET',
        responseType: 'arraybuffer',
        timeout: 15000
      })
      common.invariant(task && task.promise,
        'Terrain request must return a cancellable promise')
    } catch (error) {
      this.handleTerrainFailure(key, request, revision, error)
      return { promise: Promise.resolve(), abort() {} }
    }
    const submitted = task.promise.then(async (response) => {
      if (this.destroyed) {
        return
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        const error = new Error(
          `Terrain record returned HTTP ${response.statusCode}`)
        error.statusCode = response.statusCode
        if (request.kind === REQUEST_DETAIL && response.statusCode === 404) {
          try {
            const data = response.data
            const body = typeof data === 'string' ? data : (data instanceof ArrayBuffer
              ? String.fromCharCode(...new Uint8Array(data).subarray(0, 4096)) : data)
            error.noData = (typeof body === 'string' ? JSON.parse(body) : body).code === 'patch_not_found'
          } catch (_) { /* Unrecognized responses remain failures. */ }
        }
        throw error
      }
      const bytes = common.validateRecordPayload(response.data, response.header)
      this.recordCache.set(key, bytes.slice(), bytes.byteLength)
      if (!this.desiredRequests.has(key) || owner !== this.abi || owner.destroyed) {
        return
      }
      await this.abi.submitRecord(request.kind, request.key, bytes)
      this.retries.delete(key)
      this.scheduleTerrainRefresh()
    }).catch((error) => {
      if (owner === this.abi && !owner.destroyed) this.handleTerrainFailure(key, request, revision, error)
    })
    // Keep the request slot until decode/submission finishes in the Worker;
    // otherwise fast network completions can queue unbounded record copies.
    return { promise: submitted, abort: () => task.abort() }
  }

  handleTerrainFailure(key, request, revision, error) {
    if (this.destroyed || this.paused || !this.desiredRequests.has(key) ||
      (error && error.name === 'AbortError') ||
      /cancelled|aborted/.test(error && error.message ? error.message : '')) {
      return
    }
    if (revision !== this.cameraRevision) {
      this.scheduleRefresh()
      return
    }
    if (error && error.noData && typeof this.abi.noDataRecord === 'function') {
      Promise.resolve(this.abi.noDataRecord(request.key)).then(() => {
        this.retries.delete(key)
        this.scheduleTerrainRefresh()
      }).catch(failure => this.diagnostic('terrain_no_data_recording_failed', { key, message: failure.message }))
      return
    }
    const attempt = (this.retries.get(key) || 0) + 1
    this.retries.set(key, attempt)
    const unavailable = error && (error.statusCode === 404 || error.statusCode === 410)
    if (!unavailable && attempt <= this.maximumTerrainRetries) {
      const delay = attempt * this.terrainRetryDelayMs
      const timer = setTimeout(() => {
        this.terrainRetryTimers.delete(key)
        if (!this.destroyed && !this.paused && revision === this.cameraRevision &&
          this.desiredRequests.has(key)) {
          this.enqueueTerrainRequest(key, request, revision)
        }
      }, delay)
      const previous = this.terrainRetryTimers.get(key)
      if (previous) clearTimeout(previous)
      this.terrainRetryTimers.set(key, timer)
      this.diagnostic('terrain_retry', { key, attempt,
        message: error && error.message ? error.message : String(error) })
      return
    }
    this.failedRequests.set(key, request)
    this.failureExpiry.set(key, unavailable ? Infinity : Date.now() + 30000)
    try {
      this.abi.failRecord(request.kind, request.key)
    } catch (failure) {
      this.diagnostic('terrain_failure_recording_failed', {
        key, message: failure.message || String(failure) })
    }
    this.diagnostic('terrain_request_failed', { key,
      message: error && error.message ? error.message : String(error) })
    this.scheduleTerrainRefresh()
  }

  textureUrl(tile) {
    tile = new ImageryAdapter(this.manifest.texture).requestTile(tile)
    const url = this.textureUrlResolver
      ? this.textureUrlResolver(tile)
      : common.replaceTemplate(this.manifest.texture.url_template, {
        z: tile.matrix,
        x: tile.column,
        y: tile.row
      })
    common.invariant(common.isAllowedResourceUrl(url),
      'Texture URL must use HTTPS or loopback HTTP')
    return url
  }

  contextChanged(event) {
    this.diagnostic(event.lost ? 'webgl_context_lost' : 'webgl_context_restored', {})
    if (!event.lost) {
      this.scheduleRefresh()
    }
    this.publishState()
  }

  diagnostic(kind, detail) {
    const now = Date.now()
    const previous = this.diagnosticTimes.get(kind) || 0
    if (now - previous < 2000) {
      return
    }
    this.diagnosticTimes.set(kind, now)
    const sanitizedDetail = common.sanitizeDiagnosticDetail(detail)
    this.diagnostics.push({ kind, detail: sanitizedDetail, at: now })
    if (this.diagnostics.length > 32) {
      this.diagnostics.shift()
    }
    if (typeof this.options.onDiagnostic === 'function') {
      this.options.onDiagnostic(kind, sanitizedDetail)
    }
  }

  state() {
    const renderer = this.renderer ? this.renderer.stats() : null
    return {
      schema: 'terra.miniprogram.globe-runtime.v1',
      datasetId: this.manifest && this.manifest.datasetId,
      imageryId: this.manifest && this.manifest.texture.id,
      radiusMeters: this.manifest && this.manifest.radius,
      frame: this.lastFrame && {
        sequence: this.lastFrame.sequence,
        decisionsComplete: this.lastFrame.decisionsComplete,
        patchCount: this.lastFrame.patchCount,
        requestCount: this.lastFrame.requestCount,
        loadedRecordCount: this.lastFrame.loadedRecordCount,
        failedRecordCount: this.lastFrame.failedRecordCount,
        drawCount: this.lastFrame.drawCount,
        vertexCount: this.lastFrame.vertexCount
      },
      camera: this.camera && Object.assign({}, this.camera),
      cameraGround: this.cameraGround || null,
      view: this.camera && this.getView(),
      budget: this.budget,
      resources: this.lastSurface && this.lastSurface.updateState || null,
      terrain: Object.assign(this.recordCache.stats(), this.scheduler.stats(), {
        failedRequestCount: this.failedRequests.size
      }),
      atmosphere: this.getAtmosphere(),
      performance: {
        fullUpdate: Object.assign({}, this.performanceStats.fullUpdate),
        lodUpdate: Object.assign({}, this.performanceStats.lodUpdate),
        frameRead: Object.assign({}, this.performanceStats.frameRead),
        rendererSetFrame: Object.assign({}, this.performanceStats.rendererSetFrame),
        cameraPreview: Object.assign({}, this.performanceStats.cameraPreview),
        wasmMemoryBytes: this.abi &&
          typeof this.abi.memoryBytes === 'function'
          ? this.abi.memoryBytes() : 0
      },
      renderer,
      contextLost: this.renderer ? this.renderer.contextLost : false,
      paused: this.paused,
      error: this.lastError,
      diagnostics: this.diagnostics.slice(-8)
    }
  }

  publishState() {
    if (typeof this.options.onState === 'function') {
      this.options.onState(this.state())
    }
  }

  pause() {
    if (this.destroyed || this.paused) {
      return
    }
    this.paused = true
    if (this.abi && this.abi.cancelImagery) this.abi.cancelImagery()
    this.refreshPending = true
    this.scheduler.pause()
    this.terrainRetryTimers.forEach(timer => clearTimeout(timer))
    this.terrainRetryTimers.clear()
    this.cancelCameraRefresh()
    this.cancelTerrainRefresh()
    if (this.renderer.setPaused) this.renderer.setPaused(true)
    this.cancelInteractionRefresh()
    this.cancelAnimation()
    clearTimeout(this.imageryContinuationTimer)
    this.imageryContinuationTimer = null
  }

  resume() {
    if (this.destroyed || !this.paused) {
      return
    }
    this.paused = false
    this.scheduler.resume()
    if (this.renderer.setPaused) this.renderer.setPaused(false)
    if (this.refreshPending) {
      this.settleRefreshScheduled = false
      this.refreshPending = false
      this.refresh()
    } else {
      this.scheduleRender()
    }
  }

  destroy() {
    clearTimeout(this.imageryContinuationTimer)
    this.imageryContinuationTimer = null
    this.cancelAnimation()
    this.cancelCameraRefresh()
    this.cancelInteractionRefresh()
    this.cancelTerrainRefresh()
    this.destroyed = true
    this.scheduler.clear()
    this.terrainRetryTimers.forEach(timer => clearTimeout(timer))
    this.terrainRetryTimers.clear()
    this.recordCache.clear()
    this.meshFrames.clear()
    if (this.renderer) {
      this.renderer.destroy()
    }
    if (this.abi) {
      this.abi.destroy()
    }
  }
}

class TerraPlanarRuntime extends TerraGlobeRuntime {
  constructor(options) {
    super(options)
    this.atmosphere.enabled = false
    this.planarLevel = Number.isInteger(this.options.planarLevel)
      ? common.clamp(this.options.planarLevel, 0, 2)
      : 1
    this.defaultTiltRadians = this.options.initialTiltRadians === undefined
      ? -Math.PI / 4
      : common.finiteNumber(this.options.initialTiltRadians,
        'Initial planar tilt')
    this.renderMode = this.options.renderMode === 'height' ? 'height' : 'texture'
  }

  static async create(options) {
    const runtime = new TerraPlanarRuntime(options)
    try { await runtime.initialize(); return runtime }
    catch (error) { runtime.destroy(); throw error }
  }

  validateRuntimeManifest(rawManifest) {
    const imagery = this.options.imagery || null
    if (imagery && typeof imagery.resolveTile === 'function') {
      this.textureUrlResolver = imagery.resolveTile
      return common.validatePlanarManifest(manifestForImagerySource(
        rawManifest, imagery, ['planar-tms', 'planar-single']), imagery.id)
    }
    this.textureUrlResolver = null
    return common.validatePlanarManifest(rawManifest, this.options.textureId)
  }

  requiredAbiMethods() {
    return super.requiredAbiMethods().concat(['setPlanarTarget',
      'setPlanarLevel'])
  }

  configureAbi() {
    this.abi.setPlanarLevel(this.planarLevel)
  }

  createInitialCamera() {
    return planarCamera(this.manifest, this.budget.physicalWidth,
      this.budget.physicalHeight, this.fovRadians, this.defaultTiltRadians,
      this.options.initialTarget)
  }

  rangeLimits() {
    const width = this.manifest.maximumU - this.manifest.minimumU
    const height = this.manifest.maximumV - this.manifest.minimumV
    const diagonal = Math.sqrt(width * width + height * height)
    return { minimum: diagonal * 0.25, maximum: diagonal * 20 }
  }

  normalizeView(view) {
    common.invariant(view && typeof view === 'object', 'ViewState is required')
    common.invariant(!view.schema || view.schema === 'terra.view-state.v1',
      'ViewState schema is unsupported')
    common.invariant(!view.mode || view.mode === 'planar',
      'ViewState mode must be planar')
    const target = view.target || {}
    const x = common.finiteNumber(target.x, 'View target X')
    const y = common.finiteNumber(target.y, 'View target Y')
    common.invariant(x >= this.manifest.minimumU &&
      x <= this.manifest.maximumU && y >= this.manifest.minimumV &&
      y <= this.manifest.maximumV,
    'View target is outside planar bounds')
    const limits = this.rangeLimits()
    const rangeMeters = common.finiteNumber(view.rangeMeters, 'View range')
    common.invariant(rangeMeters >= limits.minimum &&
      rangeMeters <= limits.maximum, 'View range is outside runtime limits')
    const tiltDegrees = common.finiteNumber(view.tiltDegrees, 'View tilt')
    common.invariant(tiltDegrees >= 0 && tiltDegrees <= 80,
      'View tilt is outside [0, 80]')
    return {
      schema: 'terra.view-state.v1',
      mode: 'planar',
      target: {
        x,
        y,
        height: target.height === undefined ? 0 :
          common.finiteNumber(target.height, 'View target height')
      },
      rangeMeters,
      headingDegrees: wrapDegrees(common.finiteNumber(
        view.headingDegrees, 'View heading')),
      tiltDegrees
    }
  }

  getView() {
    return {
      schema: 'terra.view-state.v1',
      mode: 'planar',
      target: { x: this.camera.x, y: this.camera.y, height: 0 },
      rangeMeters: this.camera.distance,
      headingDegrees: wrapDegrees(this.camera.yawRadians * RADIANS_TO_DEGREES),
      tiltDegrees: this.camera.tiltRadians === 0 ? 0 :
        -this.camera.tiltRadians * RADIANS_TO_DEGREES
    }
  }

  assignView(view) {
    this.camera.x = view.target.x
    this.camera.y = view.target.y
    this.camera.distance = view.rangeMeters
    this.camera.yawRadians = view.headingDegrees * DEGREES_TO_RADIANS
    this.camera.tiltRadians = -view.tiltDegrees * DEGREES_TO_RADIANS
  }

  interpolateView(start, target, t, headingDelta) {
    return {
      schema: 'terra.view-state.v1',
      mode: 'planar',
      target: {
        x: start.target.x + (target.target.x - start.target.x) * t,
        y: start.target.y + (target.target.y - start.target.y) * t,
        height: start.target.height +
          (target.target.height - start.target.height) * t
      },
      rangeMeters: start.rangeMeters +
        (target.rangeMeters - start.rangeMeters) * t,
      headingDegrees: start.headingDegrees + headingDelta * t,
      tiltDegrees: start.tiltDegrees +
        (target.tiltDegrees - start.tiltDegrees) * t
    }
  }

  applyPanPixels(deltaX, deltaY) {
    if (this.panGround(deltaX, deltaY)) return
    const dpr = Math.max(1, this.budget.devicePixelRatio || 1)
    const cssHeight = Math.max(1, this.budget.physicalHeight / dpr)
    const unitsPerPixel = 2 * this.camera.distance *
      Math.tan(this.fovRadians / 2) / cssHeight
    const yaw = this.camera.yawRadians
    const localX = -deltaX * unitsPerPixel
    const localY = deltaY * unitsPerPixel
    const worldX = localX * Math.cos(yaw) + localY * Math.sin(yaw)
    const worldY = -localX * Math.sin(yaw) + localY * Math.cos(yaw)
    this.camera.x = common.clamp(this.camera.x + worldX,
      this.manifest.minimumU, this.manifest.maximumU)
    this.camera.y = common.clamp(this.camera.y + worldY,
      this.manifest.minimumV, this.manifest.maximumV)
  }

  reset() {
    this.cancelAnimation()
    this.camera = this.createInitialCamera()
    this.refresh()
  }

  birdView() {
    this.camera.tiltRadians = 0
    this.camera.yawRadians = 0
    this.refresh()
  }

  tilt45() {
    this.camera.tiltRadians = -Math.PI / 4
    this.camera.yawRadians = 0
    this.refresh()
  }

  zoom(scale) {
    this.zoomBy(scale)
  }

  setRenderMode(mode) {
    common.invariant(mode === 'texture' || mode === 'height',
      'Planar render mode is unsupported')
    this.renderMode = mode
    if (this.renderer && typeof this.renderer.setMode === 'function') {
      this.renderer.setMode(mode)
    }
    this.scheduleRender()
    this.publishState()
  }

  textureUrl(tile) {
    if (this.textureUrlResolver) {
      const resolved = this.textureUrlResolver(tile)
      common.invariant(typeof resolved === 'string' && resolved.length > 0,
        'Planar texture URL resolver returned an empty URL')
      return resolved
    }
    const endpoint = this.manifest.texture.url_template
    const expanded = this.manifest.texture.kind === 'planar-tms'
      ? common.replaceTemplate(endpoint, {
        z: tile.level,
        x: tile.column,
        y: tile.row
      })
      : endpoint
    return /^https:\/\//.test(expanded) ||
      /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(expanded)
      ? expanded
      : common.joinServiceUrl(this.serviceOrigin, expanded)
  }

  state() {
    const result = super.state()
    result.schema = 'terra.miniprogram.planar-runtime.v1'
    result.planarLevel = this.planarLevel
    result.renderMode = this.renderMode
    return result
  }
}

module.exports = {
  ABI_LAYOUT,
  REQUEST_DETAIL,
  REQUEST_ROOT,
  STATUS_BUFFER_TOO_SMALL,
  STATUS_OK,
  TerraAbi,
  TerraGlobeRuntime,
  TerraPlanarRuntime,
  defaultCamera,
  geographicCamera,
  normalizeAtmosphereOptions,
  orderTerrainRequests,
  planarCamera,
  parseJsonResponse,
  terrainRequestPriority,
  requestWithWx
}
