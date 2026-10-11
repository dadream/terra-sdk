const { TextureStore, textureByteSize, isPowerOfTwo } = require('./texture_store')
const { allocateGl, GlSubmission, UploadBudget } = require('./gl_allocation')
const { SurfaceHandoff } = require('../../sdk/js/terrain/surface_handoff')
const { ResourceLedger } = require('../../sdk/js/resources/resource_ledger')
const { OutputTransaction } = require('../../sdk/js/resources/output_transaction')
const { holdMeshes } = require('../../sdk/js/resources/mesh_ownership')
const { bindReplacementPlan } = require('../../sdk/js/terrain/surface_replacement')
const { renderedSurface } = require('../../sdk/js/terrain/rendered_surface')
const { TimingSeries, recordTiming, monotonicNow } = require('../../sdk/js/diagnostics/timing')
const { invertMatrix4 } = require('../../sdk/js/math/matrix')
const { ImageryAdapter } = require('../../sdk/js/imagery/terra_imagery_adapter')
const common = require('../../sdk/js/core/terra_globe_common')
const { textureKeyString: tileKey, invariant } = common
const surfacePlan = require('../../sdk/js/terrain/terra_surface_plan')
const { planImageryFrontier } = require('../../sdk/js/imagery/terra_imagery_frontier')
const { textureTileContains, parentTextureTile, ancestorTextureTiles, texturePathFromRoot, globalCoverageTextureTiles, descendantTextureTile, textureTileAtDelta, textureCellTransform, ancestorUvTransform, drawUvBounds } = require('../../sdk/js/imagery/terra_texture_tiles')
const { ImageryPresentation } = require('../../sdk/js/imagery/terra_imagery_presentation')

const DRAW_FLAG_COVERAGE = 1

const VERTEX_SHADER = [
  'attribute vec3 a_position;',
  'attribute vec2 a_uv;',
  'uniform mat4 u_projection_view;',
  'uniform vec3 u_origin;',
  'uniform float u_height_origin;',
  'uniform vec2 u_cell_uv_scale;',
  'uniform vec2 u_cell_uv_offset;',
  'uniform vec2 u_uv_scale;',
  'uniform vec2 u_uv_offset;',
  'uniform vec2 u_old_uv_scale;',
  'uniform vec2 u_old_uv_offset;',
  'uniform float u_clip_cell;',
  'uniform float u_debug_mode;',
  'uniform float u_texture_state;',
  'uniform float u_fog_density;',
  'varying mediump vec2 v_cell_uv;',
  'varying mediump vec2 v_uv;',
  'varying mediump vec2 v_old_uv;',
  'varying mediump float v_height;',
  'varying mediump float v_fog_visibility;',
  'void main() {',
  '  vec3 relativePosition = a_position + u_origin;',
  '  gl_Position = u_projection_view * vec4(relativePosition, 1.0);',
  '  v_cell_uv = a_uv * u_cell_uv_scale + u_cell_uv_offset;',
  '  v_uv = v_cell_uv * u_uv_scale + u_uv_offset;',
  '  v_old_uv = v_cell_uv * u_old_uv_scale + u_old_uv_offset;',
  '  v_height = a_position.z + u_height_origin;',
  '  v_fog_visibility = exp(-u_fog_density * length(relativePosition));',
  '}'
].join('\n')

const FRAGMENT_SHADER = [
  'precision mediump float;',
  'uniform sampler2D u_texture;',
  'uniform sampler2D u_old_texture;',
  'uniform float u_texture_mix;',
  'uniform float u_render_mode;',
  'uniform vec2 u_height_range;',
  'uniform float u_clip_cell;',
  'uniform float u_debug_mode;',
  'uniform float u_texture_state;',
  'uniform vec3 u_fog_color;',
  'varying mediump vec2 v_cell_uv;',
  'varying mediump vec2 v_uv;',
  'varying mediump vec2 v_old_uv;',
  'varying mediump float v_height;',
  'varying mediump float v_fog_visibility;',
  'void main() {',
  '  if (u_render_mode > 0.5) {',
  '    float value = clamp((v_height - u_height_range.x) /',
  '      max(0.001, u_height_range.y - u_height_range.x), 0.0, 1.0);',
  '    vec3 low = vec3(0.08, 0.28, 0.42);',
  '    vec3 middle = vec3(0.35, 0.62, 0.30);',
  '    vec3 high = vec3(0.94, 0.91, 0.78);',
  '    gl_FragColor = vec4(value < 0.5 ? mix(low, middle, value * 2.0) :',
  '      mix(middle, high, (value - 0.5) * 2.0), 1.0);',
  '  } else {',
  '    if (u_clip_cell > 0.5 && (v_cell_uv.x < -0.0001 ||',
  '      v_cell_uv.x > 1.0001 || v_cell_uv.y < -0.0001 ||',
  '      v_cell_uv.y > 1.0001)) discard;',
  '    vec4 color = texture2D(u_texture, v_uv);',
  '    if (u_texture_mix < 1.0) color = mix(',
  '      texture2D(u_old_texture, v_old_uv), color, u_texture_mix);',
  '    if (u_debug_mode > 0.5) {',
  '      float edge = min(min(v_cell_uv.x, 1.0 - v_cell_uv.x),',
  '        min(v_cell_uv.y, 1.0 - v_cell_uv.y));',
  '      vec3 stateColor = u_texture_state < 0.5 ? vec3(0.1, 0.9, 0.4) :',
  '        (u_texture_state < 1.5 ? vec3(1.0, 0.65, 0.1) : vec3(1.0, 0.2, 0.2));',
  '      color.rgb = mix(color.rgb, stateColor, edge < 0.008 ? 0.85 : 0.12);',
  '    }',
  '    gl_FragColor = color;',
  '  }',
  '  gl_FragColor.rgb = mix(u_fog_color, gl_FragColor.rgb,',
  '    clamp(v_fog_visibility, 0.0, 1.0));',
  '}'
].join('\n')

const ATMOSPHERE_VERTEX_SHADER = [
  'attribute vec2 a_clip_position;',
  'varying highp vec2 v_clip_position;',
  'void main() {',
  '  v_clip_position = a_clip_position;',
  '  gl_Position = vec4(a_clip_position, 1.0, 1.0);',
  '}'
].join('\n')

const ATMOSPHERE_FRAGMENT_SHADER = [
  'precision highp float;',
  'uniform mat4 u_inverse_projection_view;',
  'uniform vec3 u_camera_scaled;',
  'uniform vec3 u_east;',
  'uniform vec3 u_north;',
  'uniform vec3 u_up;',
  'uniform vec3 u_sun_direction;',
  'uniform float u_sun_visible;',
  'uniform sampler2D u_sky_texture;',
  'varying highp vec2 v_clip_position;',
  'void main() {',
  '  vec4 nearPoint = u_inverse_projection_view *',
  '    vec4(v_clip_position, -1.0, 1.0);',
  '  vec4 farPoint = u_inverse_projection_view *',
  '    vec4(v_clip_position, 1.0, 1.0);',
  '  vec3 nearWorld = nearPoint.xyz / nearPoint.w;',
  '  vec3 farWorld = farPoint.xyz / farPoint.w;',
  '  vec3 ray = normalize(farWorld - nearWorld);',
  '  vec3 localRay = vec3(dot(ray, u_east), dot(ray, u_north),',
  '    dot(ray, u_up));',
  '  float azimuth = fract(atan(localRay.x, localRay.y) /',
  '    6.28318530718 + 1.0);',
  '  float zenith = clamp(acos(clamp(localRay.z, -1.0, 1.0)) /',
  '    1.57079632679, 0.0, 1.0);',
  '  vec3 sky = texture2D(u_sky_texture, vec2(azimuth, zenith)).rgb;',
  '  float cameraRadius = length(u_camera_scaled);',
  '  float shellRadius = 1.025;',
  '  float rayOffset = dot(u_camera_scaled, ray);',
  '  float closestRadius = sqrt(max(0.0, dot(u_camera_scaled,',
  '    u_camera_scaled) - rayOffset * rayOffset));',
  '  float discriminant = rayOffset * rayOffset -',
  '    (dot(u_camera_scaled, u_camera_scaled) - shellRadius * shellRadius);',
  '  float exitDistance = -rayOffset + sqrt(max(0.0, discriminant));',
  '  float intersects = step(0.0, discriminant) * step(0.0, exitDistance);',
  '  float limb = pow(clamp((shellRadius - closestRadius) /',
  '    (shellRadius - 1.0), 0.0, 1.0), 0.35);',
  '  float atmosphere = cameraRadius <= shellRadius ? 1.0 : intersects * limb;',
  '  vec3 color = mix(vec3(0.003, 0.007, 0.016), sky, atmosphere);',
  '  float sunAngle = dot(localRay, normalize(u_sun_direction));',
  '  float sunHalo = smoothstep(0.9903, 0.9992, sunAngle) *',
  '    u_sun_visible;',
  '  float sunDisc = smoothstep(0.9992, 0.9999, sunAngle) *',
  '    u_sun_visible;',
  '  color += vec3(1.0, 0.58, 0.18) * sunHalo * 0.28;',
  '  color = mix(color, vec3(1.0, 0.94, 0.72), sunDisc);',
  '  gl_FragColor = vec4(color, 1.0);',
  '}'
].join('\n')

const OVERLAY_VERTEX_SHADER = [
  'attribute vec3 a_position;',
  'uniform vec3 u_origin;',
  'uniform mat4 u_projection_view;',
  'uniform float u_point_size;',
  'void main() {',
  '  gl_Position = u_projection_view * vec4(a_position + u_origin, 1.0);',
  '  gl_PointSize = u_point_size;',
  '}'
].join('\n')

const OVERLAY_FRAGMENT_SHADER = [
  'precision mediump float;',
  'uniform vec4 u_color;',
  'void main() { gl_FragColor = u_color; }'
].join('\n')

function createShader(gl, type, source) {
  const shader = gl.createShader(type)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) || 'WebGL shader compilation failed'
    gl.deleteShader(shader)
    throw new Error(message)
  }
  return shader
}

function createProgram(gl, vertexSource = VERTEX_SHADER, fragmentSource = FRAGMENT_SHADER) {
  const vertex = createShader(gl, gl.VERTEX_SHADER, vertexSource)
  const fragment = createShader(gl, gl.FRAGMENT_SHADER, fragmentSource)
  const program = gl.createProgram()
  gl.attachShader(program, vertex)
  gl.attachShader(program, fragment)
  gl.linkProgram(program)
  gl.deleteShader(vertex)
  gl.deleteShader(fragment)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program) || 'WebGL program link failed'
    gl.deleteProgram(program)
    throw new Error(message)
  }
  return program
}

function colorComponents(value, opacity) {
  const match = /^#([0-9a-f]{6})$/i.exec(value || '')
  const color = match ? parseInt(match[1], 16) : 0x2f7de1
  return [
    ((color >> 16) & 255) / 255,
    ((color >> 8) & 255) / 255,
    (color & 255) / 255,
    opacity === undefined ? 1 : common.clamp(opacity, 0, 1)
  ]
}


function normalized(value) {
  const length = Math.hypot(value[0], value[1], value[2]) || 1
  return value.map((component) => component / length)
}

function cross(left, right) {
  return [
    left[1] * right[2] - left[2] * right[1],
    left[2] * right[0] - left[0] * right[2],
    left[0] * right[1] - left[1] * right[0]
  ]
}

function defaultAtmosphere() {
  return {
    width: 2,
    height: 2,
    sunVisible: true,
    fogEnabled: false,
    fogDensityMultiplier: 1,
    sunDirection: normalized([0.41, -0.41, 0.82]),
    ambientColor: [0.35, 0.55, 0.8],
    diffuseColor: [1, 0.92, 0.72],
    fogColor: [0.62, 0.72, 0.82],
    seaLevelFogDensity: 0.00002,
    rgba: new Uint8Array([
      42, 92, 168, 255, 46, 98, 176, 255,
      156, 184, 211, 255, 170, 193, 218, 255
    ])
  }
}

function geometryKey(draw) {
  if (draw.resourceId && draw.workerGeneration !== undefined) return `mesh:${draw.workerGeneration}:${draw.resourceId}`
  if (draw.resourceId) return `mesh:${draw.resourceId}`
  // Submitted terrain records are immutable within a runtime, so the CBDAM
  // patch and fragment identity is also the stable GPU mesh identity.
  return `${common.patchKeyString('geometry', draw.key)}:${draw.fragment}`
}

function partitionByteSize(part) {
  return part.positions.byteLength + part.uv.byteLength + part.indices.byteLength
}

function projectedDrawDimensions(frame, draw, positions, viewport) {
  if (!frame || !frame.projectionView || !frame.cameraPosition ||
    !positions || !viewport) {
    return { width: 0, height: 0, unclippedWidth: 0, unclippedHeight: 0,
      centerDistance: Number.POSITIVE_INFINITY }
  }
  const matrix = frame.projectionView
  let minimumX = Number.POSITIVE_INFINITY
  let maximumX = Number.NEGATIVE_INFINITY
  let minimumY = Number.POSITIVE_INFINITY
  let maximumY = Number.NEGATIVE_INFINITY
  let projected = 0
  for (let vertex = 0; vertex < draw.vertexCount; ++vertex) {
    const offset = (draw.firstVertex + vertex) * 3
    const x = positions[offset] + draw.origin[0]
    const y = positions[offset + 1] + draw.origin[1]
    const z = positions[offset + 2] + draw.origin[2]
    const clipX = matrix[0] * x + matrix[1] * y + matrix[2] * z + matrix[3]
    const clipY = matrix[4] * x + matrix[5] * y + matrix[6] * z + matrix[7]
    const clipW = matrix[12] * x + matrix[13] * y + matrix[14] * z + matrix[15]
    if (!Number.isFinite(clipW) || clipW <= 0.000001) continue
    const nx = clipX / clipW
    const ny = clipY / clipW
    minimumX = Math.min(minimumX, nx)
    maximumX = Math.max(maximumX, nx)
    minimumY = Math.min(minimumY, ny)
    maximumY = Math.max(maximumY, ny)
    projected += 1
  }
  if (!projected || maximumX < -1 || minimumX > 1 || maximumY < -1 ||
    minimumY > 1) {
    return { width: 0, height: 0, unclippedWidth: 0, unclippedHeight: 0,
      centerDistance: Number.POSITIVE_INFINITY }
  }
  const dpr = Math.max(1, viewport.devicePixelRatio || 1)
  const width = Math.max(1, viewport.width || 1) / dpr
  const height = Math.max(1, viewport.height || 1) / dpr
  const clippedMinimumX = Math.max(-1, minimumX)
  const clippedMaximumX = Math.min(1, maximumX)
  const clippedMinimumY = Math.max(-1, minimumY)
  const clippedMaximumY = Math.min(1, maximumY)
  const centerX = (clippedMinimumX + clippedMaximumX) * 0.5
  const centerY = (clippedMinimumY + clippedMaximumY) * 0.5
  return {
    width: (clippedMaximumX - clippedMinimumX) * width * 0.5,
    height: (clippedMaximumY - clippedMinimumY) * height * 0.5,
    unclippedWidth: (maximumX - minimumX) * width * 0.5,
    unclippedHeight: (maximumY - minimumY) * height * 0.5,
    centerDistance: Math.sqrt(centerX * centerX + centerY * centerY)
  }
}

function projectedDrawExtent(frame, draw, positions, viewport) {
  const dimensions = projectedDrawDimensions(frame, draw, positions, viewport)
  return Math.max(dimensions.width, dimensions.height)
}

function childBounds(candidate, levelDelta) {
  const scale = Math.pow(2, levelDelta)
  const epsilon = 0.000000001
  return {
    minimumColumn: common.clamp(Math.floor(candidate.uv.minimumU * scale),
      0, scale - 1),
    maximumColumn: common.clamp(Math.floor(
      candidate.uv.maximumU * scale - epsilon), 0, scale - 1),
    minimumRow: common.clamp(Math.floor(candidate.uv.minimumV * scale),
      0, scale - 1),
    maximumRow: common.clamp(Math.floor(
      candidate.uv.maximumV * scale - epsilon), 0, scale - 1)
  }
}

function childCount(candidate, levelDelta) {
  if (levelDelta < 0) return 1
  const bounds = childBounds(candidate, levelDelta)
  return (bounds.maximumColumn - bounds.minimumColumn + 1) *
    (bounds.maximumRow - bounds.minimumRow + 1)
}

function candidateTextureTiles(candidate, allocation) {
  if (!candidate.tileCache) candidate.tileCache = new Map()
  if (candidate.tileCache.has(allocation)) return candidate.tileCache.get(allocation)
  if (allocation < 0) {
    return [textureTileAtDelta(candidate.draw.texture, allocation)]
  }
  const bounds = childBounds(candidate, allocation)
  const result = []
  for (let row = bounds.minimumRow; row <= bounds.maximumRow; ++row) {
    for (let column = bounds.minimumColumn;
      column <= bounds.maximumColumn; ++column) {
      const scale = Math.pow(2, allocation)
      if (candidate.hull && !surfacePlan.intersectsCell(candidate.hull,
        column / scale, row / scale, (column + 1) / scale, (row + 1) / scale)) continue
      result.push(descendantTextureTile(candidate.draw.texture, allocation, row, column))
    }
  }
  candidate.tileCache.set(allocation, result)
  return result
}

function replaceTextureRefs(refs, previous, next) {
  previous.forEach((tile) => {
    const key = tileKey(tile)
    const count = refs.get(key) || 0
    if (count <= 1) refs.delete(key)
    else refs.set(key, count - 1)
  })
  next.forEach((tile) => {
    const key = tileKey(tile)
    refs.set(key, (refs.get(key) || 0) + 1)
  })
}

function replacementTextureCount(refs, previous, next) {
  const deltas = new Map()
  previous.forEach((tile) => {
    const key = tileKey(tile)
    deltas.set(key, (deltas.get(key) || 0) - 1)
  })
  next.forEach((tile) => {
    const key = tileKey(tile)
    deltas.set(key, (deltas.get(key) || 0) + 1)
  })
  let count = refs.size
  deltas.forEach((delta, key) => {
    const before = refs.get(key) || 0
    const after = before + delta
    if (before > 0 && after <= 0) count -= 1
    if (before <= 0 && after > 0) count += 1
  })
  return count
}

function candidatePriority(candidate) {
  const error = candidate.pixelError / Math.pow(2, candidate.allocated)
  const distance = Number.isFinite(candidate.centerDistance)
    ? candidate.centerDistance : 4
  return error / (1 + distance * 0.5)
}

function maximumTerrainTextureLevel(draw, draws) {
  let result = draw.texture.level
  const candidates = draws || []
  candidates.forEach((candidate) => {
    if (!candidate.key || !candidate.texture ||
      !textureTileContains(draw.texture, candidate.texture)) {
      return
    }
    const geometryLevel = Math.max(0, Number(candidate.key.level) || 0)
    result = Math.max(result, Math.floor(geometryLevel / 2))
  })
  return result
}

function terrainTextureLevelIndex(draws) {
  const result = new Map()
  ;(draws || []).forEach((draw) => {
    if (!draw.key || !draw.texture) return
    const geometryLevel = Math.max(0, Number(draw.key.level) || 0)
    let tile = draw.texture
    while (tile) {
      const key = tileKey(tile)
      result.set(key, Math.max(result.get(key) || tile.level,
        Math.floor(geometryLevel / 2)))
      tile = parentTextureTile(tile)
    }
  })
  return result
}

function refineImageryDraws(frame, draws, positions, textureUv, viewport,
  descriptor, options) {
  const value = options || {}
  const targetPixelError = value.targetPixelError || 1.25
  const maximumSubdivisionLevels = Number.isInteger(
    value.maximumSubdivisionLevels) ? value.maximumSubdivisionLevels : 6
  const additionalDraws = Number.isInteger(value.maximumDraws)
    ? Math.max(0, value.maximumDraws) : 512
  const maximumDraws = draws.length + additionalDraws
  const maximumTextures = Number.isInteger(value.maximumTextures)
    ? Math.max(1, value.maximumTextures) : Number.MAX_SAFE_INTEGER
  const tileSize = Number(descriptor && descriptor.tile_size) || 256
  const maximumLevel = Number.isInteger(descriptor && descriptor.maximum_level)
    ? descriptor.maximum_level : 0
  const terrainLevels = value.terrainBound
    ? terrainTextureLevelIndex(draws) : null
  const candidates = draws.map((draw, index) => {
    const measurement = value.measureDraw ? value.measureDraw(draw) : null
    const dimensions = measurement ? null : projectedDrawDimensions(frame, draw, positions, viewport)
    const uv = measurement && measurement.bounds || drawUvBounds(draw, textureUv)
    const uvWidth = Math.max(1 / tileSize, uv.maximumU - uv.minimumU)
    const uvHeight = Math.max(1 / tileSize, uv.maximumV - uv.minimumV)
    const pixelError = measurement ? measurement.pixelsPerUv / tileSize : Math.max(
      dimensions.unclippedWidth / (tileSize * uvWidth),
      dimensions.unclippedHeight / (tileSize * uvHeight))
    const available = Math.max(0, maximumLevel - draw.texture.level)
    const minimumAllocation = -draw.texture.level
    const terrainAvailable = value.terrainBound
      ? Math.max(0, Math.max(draw.texture.level,
        terrainLevels.get(tileKey(draw.texture)) || 0) -
        draw.texture.level)
      : available
    const maximumAllocation = Math.min(maximumSubdivisionLevels, available,
      terrainAvailable)
    const required = pixelError > 0
      ? Math.ceil(Math.log(pixelError / targetPixelError) / Math.log(2))
      : minimumAllocation
    let desired = common.clamp(required, minimumAllocation, maximumAllocation)
    const previous = value.previousLevels && value.previousLevels.get(geometryKey(draw))
    const previousDelta = previous === undefined ? minimumAllocation : previous - draw.texture.level
    // Coarsening has a separate threshold; actual quality is never relaxed.
    if (previousDelta > desired && pixelError > 0) {
      desired = Math.min(previousDelta, maximumAllocation, Math.max(desired,
        Math.ceil(Math.log(pixelError / (targetPixelError * 0.7)) / Math.LN2)))
    }
    const allocated = common.clamp(previous === undefined ? Math.min(0, desired)
      : previousDelta, minimumAllocation, desired)
    const candidate = {
      draw,
      index,
      uv,
      hull: measurement && measurement.hull,
      pixelError,
      centerDistance: measurement ? measurement.centerDistance : dimensions.centerDistance,
      required,
      desired,
      allocated
    }
    candidate.tiles = candidateTextureTiles(candidate, allocated)
    return candidate
  })
  const textureRefs = new Map()
  candidates.forEach((candidate) =>
    replaceTextureRefs(textureRefs, [], candidate.tiles))
  let drawCost = candidates.reduce((sum, candidate) =>
    sum + candidate.tiles.length, 0)

  while (textureRefs.size > maximumTextures || drawCost > maximumDraws) {
    let selected = null
    candidates.forEach((candidate) => {
      if (candidate.allocated <= -candidate.draw.texture.level) return
      const allocation = candidate.allocated - 1
      const tiles = candidateTextureTiles(candidate, allocation)
      const textureCount = replacementTextureCount(textureRefs,
        candidate.tiles, tiles)
      const priority = candidatePriority(candidate)
      const reduction = textureRefs.size - textureCount
      if (!selected || priority < selected.priority ||
        (priority === selected.priority && reduction > selected.reduction) ||
        (priority === selected.priority && reduction === selected.reduction &&
          candidate.index > selected.candidate.index)) {
        selected = { candidate, allocation, tiles, textureCount,
          priority, reduction }
      }
    })
    if (!selected) break
    drawCost += selected.tiles.length - selected.candidate.tiles.length
    replaceTextureRefs(textureRefs, selected.candidate.tiles, selected.tiles)
    selected.candidate.allocated = selected.allocation
    selected.candidate.tiles = selected.tiles
  }

  while (drawCost < maximumDraws) {
    let selected = null
    candidates.forEach((candidate) => {
      if (candidate.allocated >= candidate.desired) return
      const allocation = candidate.allocated + 1
      const tiles = candidateTextureTiles(candidate, allocation)
      const textureCount = replacementTextureCount(textureRefs,
        candidate.tiles, tiles)
      const nextDrawCost = drawCost + tiles.length - candidate.tiles.length
      if (textureCount > maximumTextures || nextDrawCost > maximumDraws) return
      const priority = candidatePriority(candidate)
      if (!selected || priority > selected.priority ||
        (priority === selected.priority &&
          candidate.centerDistance < selected.candidate.centerDistance) ||
        (priority === selected.priority &&
          candidate.centerDistance === selected.candidate.centerDistance &&
          candidate.index < selected.candidate.index)) {
        selected = { candidate, allocation, tiles, textureCount,
          nextDrawCost, priority }
      }
    })
    if (!selected) break
    replaceTextureRefs(textureRefs, selected.candidate.tiles, selected.tiles)
    selected.candidate.allocated = selected.allocation
    selected.candidate.tiles = selected.tiles
    drawCost = selected.nextDrawCost
  }

  const idealTextures = new Set()
  const desiredCountBound = candidates.reduce((sum, candidate) =>
    sum + childCount(candidate, candidate.desired), 0)
  const countIsUpperBound = desiredCountBound > Math.max(4096, Math.min(16384, maximumTextures * 4))
  if (!countIsUpperBound) candidates.forEach((candidate) => {
    candidateTextureTiles(candidate, candidate.desired).forEach((tile) =>
      idealTextures.add(tileKey(tile)))
  })
  const textureBudgetLimited = candidates.some(candidate => candidate.allocated < candidate.desired &&
    replacementTextureCount(textureRefs, candidate.tiles,
      candidateTextureTiles(candidate, candidate.allocated + 1)) > maximumTextures)
  const result = []
  const coverageDraws = []
  let maximumMeasuredError = 0
  let limitedByBudget = false
  let coarsenedDrawCount = 0
  let minimumSelectedLevel = Number.POSITIVE_INFINITY
  let maximumSelectedLevel = Number.NEGATIVE_INFINITY
  candidates.forEach((candidate) => {
    const measuredError = candidate.pixelError /
      Math.pow(2, candidate.allocated)
    maximumMeasuredError = Math.max(maximumMeasuredError, measuredError)
    limitedByBudget = limitedByBudget || candidate.allocated < candidate.desired
    if (candidate.allocated < 0) coarsenedDrawCount += 1
    if (candidate.allocated > 0) {
      const coverageTile = textureTileAtDelta(candidate.draw.texture,
        -candidate.draw.texture.level)
      const coverageTransform = textureCellTransform(candidate.draw.texture,
        coverageTile)
      coverageDraws.push(Object.assign({}, candidate.draw, {
        texture: coverageTile,
        imageryCellScale: coverageTransform.scale,
        imageryCellOffsetX: coverageTransform.offsetX,
        imageryCellOffsetY: coverageTransform.offsetY,
        imageryClipCell: false,
        imageryCoverageDraw: true,
        imageryPixelError: measuredError,
        imageryPriority: 1000000,
        imageryDesiredLevel: candidate.draw.texture.level + candidate.desired
      }))
    }
    candidate.tiles.forEach((tile) => {
      const transform = textureCellTransform(candidate.draw.texture, tile)
      minimumSelectedLevel = Math.min(minimumSelectedLevel, tile.level)
      maximumSelectedLevel = Math.max(maximumSelectedLevel, tile.level)
      result.push(Object.assign({}, candidate.draw, {
        texture: tile,
        sourceTexture: candidate.draw.texture,
        imageryCellScale: transform.scale,
        imageryCellOffsetX: transform.offsetX,
        imageryCellOffsetY: transform.offsetY,
        imageryClipCell: candidate.allocated > 0,
        imageryCoverageDraw: false,
        imageryPixelError: measuredError,
        imageryPriority: candidatePriority(candidate),
        imageryDesiredLevel: candidate.draw.texture.level + candidate.desired
      }))
    })
  })
  return {
    draws: result,
    coverageDraws,
    levels: new Map(candidates.map(c => [geometryKey(c.draw), c.draw.texture.level + c.allocated])),
    quality: {
      targetPixelError,
      measuredMaxPixelError: maximumMeasuredError,
      desiredDrawCount: candidates.reduce((sum, candidate) =>
        sum + childCount(candidate, candidate.desired), 0),
      sourceDrawCount: candidates.length,
      renderedDrawCount: result.length,
      coverageDrawCount: coverageDraws.length,
      clippedDrawCount: result.reduce((count, draw) =>
        count + (draw.imageryClipCell ? 1 : 0), 0),
      coverageGuaranteed: coverageDraws.length === candidates.filter(
        (candidate) => candidate.allocated > 0).length,
      desiredTextureCount: countIsUpperBound ? desiredCountBound : idealTextures.size,
      desiredTextureCountIsUpperBound: countIsUpperBound,
      selectedTextureCount: textureRefs.size,
      maximumTextureCount: maximumTextures,
      coarsenedDrawCount,
      selectedLevelMinimum: Number.isFinite(minimumSelectedLevel)
        ? minimumSelectedLevel : null,
      selectedLevelMaximum: Number.isFinite(maximumSelectedLevel)
        ? maximumSelectedLevel : null,
      limitedByTextureBudget: textureBudgetLimited,
      limitedByBudget,
      limitedByProjection: candidates.some(candidate => !Number.isFinite(candidate.pixelError)),
      limitedByLevel: candidates.some((candidate) =>
        candidate.required > candidate.desired),
      meetsTarget: maximumMeasuredError <= targetPixelError * 1.001
    }
  }
}

// One spatial imagery cut for the whole visible surface. Geometry fragments
// only contribute bounds; they never independently choose a parent or child.
class TerraWebGlRenderer {
  constructor(canvas, options) {
    this.canvas = canvas
    this.options = options || {}
    this.terrainBoundImagery =
      this.options.terrainBoundImagery !== false
    this.mode = this.options.mode === 'height' ? 'height' : 'texture'
    this.heightRange = Array.isArray(this.options.heightRange)
      ? this.options.heightRange.slice(0, 2)
      : [-50, 350]
    this.onDiagnostic = this.options.onDiagnostic || (() => {})
    this.onContextChange = this.options.onContextChange || (() => {})
    this.requestRenderCallback = this.options.requestRender || (() => {})
    this.atmosphereCapable = this.options.atmosphereCapable === true
    this.atmosphereEnabled = this.options.atmosphereEnabled === true
    this.planetRadius = Number(this.options.planetRadius) || 6371000
    this.contextLost = false
    this.gl = null
    this.program = null
    this.attributes = null
    this.uniforms = null
    this.indexBuffer = null
    this.atmosphere = defaultAtmosphere()
    this.atmosphereProgram = null
    this.atmosphereBuffer = null
    this.atmosphereTexture = null
    this.atmosphereAttributes = null
    this.atmosphereUniforms = null
    this.overlayProgram = null
    this.overlayBuffer = null
    this.overlayData = null
    this.overlayAttributes = null
    this.overlayUniforms = null
    this.overlays = { points: [], route: null }
    this.fallbackTexture = null
    this.uploadQueue = []
    this.current = null
    this.renderedSurface = null
    this.renderDraws = []
    this.coverageDraws = []
    this.geometryCoverageDraws = []
    this.displaySurface = null
    this.handoff = new SurfaceHandoff()
    this.presentedTextures = new Map()
    this.presentation = new ImageryPresentation(this.options.textureTransitionMs)
    this.presentationBridges = []
    this.imageryLevels = new Map()
    this.cameraVersion = 0
    this.presentedCameraVersion = -1
    this.plannedCameraVersion = -1
    this.measurements = new Map()
    this.partitionBytes = 0
    this.partitionReservedBytes = 0
    this.partitionCapacityBytes = this.options.partitionCacheBytes || this.options.geometryCacheBytes || 16 * 1024 * 1024
    this.partitionQueue = []
    this.partitionUploads = []
    this.partitionActive = null
    this.partitionGeneration = 0
    this.interactionActive = false
    this.debugOptions = { textureState: false, webglErrors: false }
    this.geometryPinnedKeys = new Set()
    this.meshHolds = new Map()
    this.qualityStats = {
      targetPixelError: this.options.imageryPixelError || 1.25,
      measuredMaxPixelError: 0,
      desiredDrawCount: 0,
      renderedDrawCount: 0,
      limitedByBudget: false,
      terrainBound: this.terrainBoundImagery
    }
    this.pendingQualityStats = this.qualityStats
    this.performanceStats = {
      textureUploads: 0,
      partitionBuilds: 0,
      partitionQueueWait: new TimingSeries(),
      partitionTask: new TimingSeries(),
      render: new TimingSeries(),
      allocationValidation: new TimingSeries(),
      submissionWait: new TimingSeries(),
      geometryPrepare: new TimingSeries(),
      imageryRebuild: new TimingSeries(),
      frameIntervalMs: 0,
      framesPerSecond: 0,
      lastFrameAt: 0
    }
    this.drawStats = { submitted: 0, queued: 0 }
    this.resourceLedger = this.options.resourceLedger || new ResourceLedger()
    this.partitionCpuBytes = 0
    this.geometry = new common.ResourceCache({
      ledger: this.resourceLedger, owner: 'geometry-gpu',
      // The entry count is an idle-cache target. Display handoff may
      // temporarily exceed that count, but every byte still needs admission.
      softEntryLimit: true,
      maximumEntries: this.options.managedResources ? 0 : (this.options.maximumGeometryEntries || 192),
      maximumBytes: this.options.geometryCacheBytes || 16 * 1024 * 1024,
      dispose: (value) => this.disposeGeometry(value),
      canEvict: (key) => !this.geometryPinnedKeys.has(key)
    })
    this.textures = new TextureStore(this, {
      urlForTile: this.options.urlForTile,
      onDiagnostic: this.onDiagnostic,
      maximumConcurrent: this.options.maximumTextureRequests || 3,
      maximumEntries: this.options.maximumTextureEntries || 128,
      maximumBytes: this.options.textureCacheBytes || 32 * 1024 * 1024,
      estimatedTileBytes: textureByteSize(
        (this.options.textureDescriptor &&
          this.options.textureDescriptor.tile_size) || 256,
        (this.options.textureDescriptor &&
          this.options.textureDescriptor.tile_size) || 256) +
        (this.options.managedResources ? 4 * Math.pow(Number(this.options.textureDescriptor &&
          this.options.textureDescriptor.tile_size) || 256, 2) : 0),
      transitionReserveEntries: this.options.textureTransitionReserveEntries,
      maximumRetries: this.options.maximumTextureRetries,
      retryDelayMs: this.options.textureRetryDelayMs,
      staleRequestGraceMs: this.options.textureRequestGraceMs,
      prefetchAncestors: this.options.prefetchTextureAncestors !== false,
      directTargets: this.options.directTextureTargets !== false,
      coverageTiles: globalCoverageTextureTiles(
        this.options.textureDescriptor)
    })
    this.updateResourceLimit()
    this.releaseMemoryListener = this.resourceLedger.subscribe(() => {
      this.resourceAdmissionDirty = true
      if (!this.destroyed && !this.paused) this.requestRender()
    })
    this.handleContextLost = (event) => this.contextWasLost(event)
    this.handleContextRestored = () => this.contextWasRestored()
    if (canvas && typeof canvas.addEventListener === 'function') {
      canvas.addEventListener('webglcontextlost', this.handleContextLost)
      canvas.addEventListener('webglcontextrestored', this.handleContextRestored)
    }
    try { this.initialize(this.options.gl) }
    catch (error) { this.destroy(); throw error }
  }

  initialize(providedGl) {
    const attributes = {
      alpha: false,
      antialias: true,
      depth: true,
      stencil: true,
      preserveDrawingBuffer: false
    }
    let gl = providedGl
    for (const type of ['webgl2', 'webgl']) {
      if (gl) break
      try { gl = this.canvas.getContext(type, attributes) } catch (_) { /* unsupported context type */ }
    }
    if (!gl) {
      throw new Error('WebGL context creation failed')
    }
    this.gl = gl
    this.asyncGpu = ['fenceSync', 'clientWaitSync', 'deleteSync', 'flush'].every(name => typeof gl[name] === 'function')
    this.program = createProgram(gl)
    if (this.atmosphereCapable) {
      this.atmosphereProgram = createProgram(gl, ATMOSPHERE_VERTEX_SHADER, ATMOSPHERE_FRAGMENT_SHADER)
    }
    this.overlayProgram = createProgram(gl, OVERLAY_VERTEX_SHADER, OVERLAY_FRAGMENT_SHADER)
    this.attributes = {
      position: gl.getAttribLocation(this.program, 'a_position'),
      uv: gl.getAttribLocation(this.program, 'a_uv')
    }
    this.uniforms = {
      projectionView: gl.getUniformLocation(this.program, 'u_projection_view'),
      origin: gl.getUniformLocation(this.program, 'u_origin'),
      heightOrigin: gl.getUniformLocation(this.program, 'u_height_origin'),
      cellUvScale: gl.getUniformLocation(this.program, 'u_cell_uv_scale'),
      cellUvOffset: gl.getUniformLocation(this.program, 'u_cell_uv_offset'),
      uvScale: gl.getUniformLocation(this.program, 'u_uv_scale'),
      uvOffset: gl.getUniformLocation(this.program, 'u_uv_offset'),
      clipCell: gl.getUniformLocation(this.program, 'u_clip_cell'),
      texture: gl.getUniformLocation(this.program, 'u_texture'),
      oldTexture: gl.getUniformLocation(this.program, 'u_old_texture'),
      oldUvScale: gl.getUniformLocation(this.program, 'u_old_uv_scale'),
      oldUvOffset: gl.getUniformLocation(this.program, 'u_old_uv_offset'),
      textureMix: gl.getUniformLocation(this.program, 'u_texture_mix'),
      renderMode: gl.getUniformLocation(this.program, 'u_render_mode'),
      heightRange: gl.getUniformLocation(this.program, 'u_height_range'),
      debugMode: gl.getUniformLocation(this.program, 'u_debug_mode'),
      textureState: gl.getUniformLocation(this.program, 'u_texture_state'),
      fogDensity: gl.getUniformLocation(this.program, 'u_fog_density'),
      fogColor: gl.getUniformLocation(this.program, 'u_fog_color')
    }
    if (this.atmosphereProgram) {
      this.atmosphereAttributes = {
        clipPosition: gl.getAttribLocation(
          this.atmosphereProgram, 'a_clip_position')
      }
      this.atmosphereUniforms = {
        inverseProjectionView: gl.getUniformLocation(
          this.atmosphereProgram, 'u_inverse_projection_view'),
        cameraScaled: gl.getUniformLocation(
          this.atmosphereProgram, 'u_camera_scaled'),
        east: gl.getUniformLocation(this.atmosphereProgram, 'u_east'),
        north: gl.getUniformLocation(this.atmosphereProgram, 'u_north'),
        up: gl.getUniformLocation(this.atmosphereProgram, 'u_up'),
        sunDirection: gl.getUniformLocation(
          this.atmosphereProgram, 'u_sun_direction'),
        sunVisible: gl.getUniformLocation(
          this.atmosphereProgram, 'u_sun_visible'),
        skyTexture: gl.getUniformLocation(
          this.atmosphereProgram, 'u_sky_texture')
      }
      invariant(this.atmosphereAttributes.clipPosition >= 0 &&
        this.atmosphereUniforms.inverseProjectionView &&
        this.atmosphereUniforms.cameraScaled &&
        this.atmosphereUniforms.east && this.atmosphereUniforms.north &&
        this.atmosphereUniforms.up &&
        this.atmosphereUniforms.sunDirection &&
        this.atmosphereUniforms.sunVisible &&
        this.atmosphereUniforms.skyTexture,
      'WebGL atmosphere shader locations are incomplete')
    }
    this.overlayAttributes = {
      position: gl.getAttribLocation(this.overlayProgram, 'a_position')
    }
    this.overlayUniforms = {
      origin: gl.getUniformLocation(this.overlayProgram, 'u_origin'),
      projectionView: gl.getUniformLocation(this.overlayProgram,
        'u_projection_view'),
      pointSize: gl.getUniformLocation(this.overlayProgram, 'u_point_size'),
      color: gl.getUniformLocation(this.overlayProgram, 'u_color')
    }
    invariant(this.attributes.position >= 0 && this.attributes.uv >= 0 &&
      this.uniforms.projectionView && this.uniforms.origin &&
      this.uniforms.heightOrigin && this.uniforms.uvScale &&
      this.uniforms.cellUvScale && this.uniforms.cellUvOffset &&
      this.uniforms.uvOffset && this.uniforms.clipCell &&
      this.uniforms.texture &&
      this.uniforms.renderMode && this.uniforms.heightRange &&
      this.uniforms.fogDensity && this.uniforms.fogColor,
    'WebGL terrain shader locations are incomplete')
    this.indexBuffer = null
    this.uploadedIndices = null
    this.overlayBuffer = null
    this.overlayData = null
    this.preparedIndices = null
    this.fallbackTexture = this.createFallbackTexture()
    if (this.atmosphereProgram) {
      this.atmosphereBuffer = this.allocateResources('atmosphere', resources =>
        resources.buffer(gl.ARRAY_BUFFER, new Float32Array([
          -1, -1, 3, -1, -1, 3
        ])))
      this.atmosphereTexture = this.createAtmosphereTexture()
      this.uploadedAtmosphere = this.atmosphere
    }
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.disable(gl.CULL_FACE)
    gl.clearColor(0.025, 0.045, 0.07, 1.0)
  }

  capabilities() {
    const gl = this.gl
    return {
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      maxVertexAttribs: gl.getParameter(gl.MAX_VERTEX_ATTRIBS),
      version: gl.getParameter(gl.VERSION)
    }
  }

  allocateResources(label, build) {
    return allocateGl(this.gl, label, build, elapsed =>
      recordTiming(this.performanceStats.allocationValidation, elapsed))
  }

  stageResources(label, cost, build, publish, cancel = () => {}) {
    if (this.uploadBatch) {
      const accepted = this.uploadBatch.stage(label, build, publish, cancel, cost)
      if (!accepted) this.requestRender()
      return accepted
    }
    const batch = new GlSubmission(this.gl, elapsed =>
      recordTiming(this.performanceStats.allocationValidation, elapsed))
    try { batch.stage(label, build, publish, cancel); batch.commit(); return true }
    catch (error) { batch.cancel(); throw error }
  }

  checkContextLoss() {
    if (!this.contextLost && this.gl.isContextLost()) this.contextWasLost()
    return this.contextLost
  }

  resize(width, height) {
    if (!this.gl || this.contextLost) {
      return
    }
    this.gl.viewport(0, 0, width, height)
    this.requestRender()
  }

  setBudget(budget) {
    const value = budget || {}
    if (Number.isFinite(value.devicePixelRatio) &&
      value.devicePixelRatio > 0) {
      this.options.devicePixelRatio = value.devicePixelRatio
    }
    if (Number.isFinite(value.uploadBudgetMs) && value.uploadBudgetMs > 0) {
      this.options.uploadBudgetMs = value.uploadBudgetMs
    }
    if (Number.isFinite(value.geometryCacheBytes) &&
      value.geometryCacheBytes > 0) {
      this.geometry.maximumBytes = this.current && this.options.managedResources ? Math.max(this.geometry.maximumBytes, value.geometryCacheBytes) : value.geometryCacheBytes
      this.options.geometryCacheBytes = value.geometryCacheBytes
      this.geometry.evict()
    }
    if (Number.isFinite(value.partitionCacheBytes) && value.partitionCacheBytes > 0) {
      this.options.partitionCacheBytes = value.partitionCacheBytes
      this.partitionCapacityBytes = this.current && this.options.managedResources ? Math.max(this.partitionCapacityBytes, value.partitionCacheBytes) : value.partitionCacheBytes
    }
    if (Number.isFinite(value.maximumTextureEntries) &&
      value.maximumTextureEntries > 0) {
      this.textures.requestedMaximumEntries = Math.max(1, Math.floor(value.maximumTextureEntries))
      this.textures.cache.maximumEntries = Math.max(this.textures.cache.maximumEntries, this.textures.requestedMaximumEntries)
      this.textures.cache.evict()
    }
    if (Number.isFinite(value.textureCacheBytes) &&
      value.textureCacheBytes > 0) {
      this.textures.requestedMaximumBytes = value.textureCacheBytes
      this.textures.cache.maximumBytes = Math.max(this.textures.cache.maximumBytes, value.textureCacheBytes)
      this.textures.cache.evict()
    }
    if (Number.isFinite(value.maximumTextureRequests) &&
      value.maximumTextureRequests > 0) {
      this.textures.scheduler.maximumConcurrent = Math.max(1,
        Math.floor(value.maximumTextureRequests))
    }
    this.updateResourceLimit()
    if (this.current) {
      this.rebuildImageryDraws()
      this.requestRender()
    }
  }

  updateResourceLimit() {
    this.requestedResourceBytes = this.geometry.maximumBytes + this.partitionCapacityBytes +
      this.textures.requestedMaximumBytes + (this.options.additionalResourceBytes || 0)
    // A resize cannot revoke ownership of an old displayed cut. Finish its
    // handoff before reducing the aggregate envelope, just like local caches.
    if (!this.current || this.displaySurface && this.displaySurface.current === this.current ||
        this.requestedResourceBytes > this.resourceLedger.maximumBytes) {
      this.resourceLedger.setLimit(this.requestedResourceBytes)
    }
  }

  retryTextures() {
    return this.textures.retryFailed()
  }

  setMode(mode) {
    invariant(mode === 'texture' || mode === 'height',
      'Renderer mode is unsupported')
    this.mode = mode
    this.requestRender()
  }

  setAtmosphereEnabled(enabled) {
    invariant(!enabled || this.atmosphereCapable,
      'Atmosphere is unavailable for this renderer')
    this.atmosphereEnabled = Boolean(enabled)
    this.requestRender()
  }

  setAtmosphere(value) {
    invariant(value && Number.isInteger(value.width) &&
      value.width > 0 && Number.isInteger(value.height) && value.height > 0 &&
      value.rgba && value.rgba.length === value.width * value.height * 4,
    'Atmosphere lookup texture is invalid')
    const atmosphere = {
      width: value.width,
      height: value.height,
      sunVisible: Boolean(value.sunVisible),
      fogEnabled: Boolean(value.fogEnabled),
      fogDensityMultiplier: Number.isFinite(value.fogDensityMultiplier)
        ? value.fogDensityMultiplier : 1,
      sunDirection: normalized(value.sunDirection),
      ambientColor: value.ambientColor.slice(0, 3),
      diffuseColor: value.diffuseColor.slice(0, 3),
      fogColor: value.fogColor.slice(0, 3),
      seaLevelFogDensity: value.seaLevelFogDensity,
      rgba: value.rgba
    }
    this.atmosphere = atmosphere
    this.requestRender()
  }

  setInteractionActive(active) {
    const next = Boolean(active)
    if (this.interactionActive === next) return
    this.interactionActive = next
    this.requestRender()
  }

  setDebugOptions(options) {
    this.debugOptions = Object.assign({}, this.debugOptions, options || {})
    this.requestRender()
  }

  setImagerySource(textureDescriptor, urlForTile) {
    invariant(textureDescriptor &&
      typeof urlForTile === 'function',
      'Imagery texture descriptor and URL resolver are required')
    const adapter = new ImageryAdapter(textureDescriptor)
    this.options.textureDescriptor = textureDescriptor
    if (this.current) this.current.draws = this.current.draws.map(draw => adapter.prepareDraw(draw))
    this.options.urlForTile = urlForTile
    if (this.current) this.current.imageryPlan = null
    if (this.current && this.options.workerPlanning) {
      const draws = this.current.draws.filter(draw => !(draw.flags & DRAW_FLAG_COVERAGE))
        .map(draw => this.rootImageryDraw(draw))
      this.current.imageryPlan = { draws, levels: new Map(), quality: {
        targetPixelError: this.options.imageryPixelError || 1.25,
        measuredMaxPixelError: Infinity, desiredDrawCount: draws.length,
        provisional: true, spatialCut: false } }
    }
    this.partitionGeneration += 1
    this.clearPartitionWork()
    this.geometry.values().forEach(geometry => this.releasePartitions(geometry))
    this.textures.setSource(urlForTile,
      globalCoverageTextureTiles(textureDescriptor))
    this.displaySurface = null
    this.presentedTextures.clear()
    this.presentation.clear()
    this.presentationBridges = []
    this.restoringPresentation = false
    this.imageryLevels.clear()
    this.rebuildImageryDraws()
    this.requestRender()
  }

  rootImageryDraw(draw) {
    const source = Object.assign({}, draw.texture, {matrix: draw.texture.level +
      (Number(this.options.textureDescriptor && this.options.textureDescriptor.matrix_level_offset) || 0)})
    let root = source
    while (root.level > 0) root = parentTextureTile(root)
    const t = textureCellTransform(source, root)
    return Object.assign({}, draw, {texture: root, sourceTexture: source,
      imageryCellScale: t.scale, imageryCellOffsetX: t.offsetX,
      imageryCellOffsetY: t.offsetY, imageryClipCell: false})
  }

  setPaused(paused) {
    this.paused = Boolean(paused)
    if (this.paused) { this.cancelPartitionTask(); this.clearReplacement() }
    this.textures.setPaused(paused)
    if (!this.paused) this.requestRender()
  }

  geometryForDraw(draw) {
    const key = draw.geometryKey || geometryKey(draw)
    return this.geometry.get(key) || this.uploadQueue.find(item => item.key === key)
  }

  measureDraw(draw) {
    const key = draw.geometryKey || geometryKey(draw)
    if (this.measurements.has(key)) return this.measurements.get(key)
    const geometry = this.geometryForDraw(draw)
    const fromWorker = this.current && this.current.workerMeasurements &&
      this.current.workerMeasurements.get(draw.resourceId)
    const preview = this.plannedCameraVersion !== this.cameraVersion
    const measured = preview || this.options.workerPlanning && !this.terrainBoundImagery && !fromWorker
      ? this.terrainBoundImagery ? {pixelsPerUv:Infinity,visible:true,centerDistance:0} :
        surfacePlan.previewSurface(geometry && geometry.model, draw.origin, this.projectionContext) :
      fromWorker ? Object.assign({}, fromWorker) : geometry && geometry.model && this.projectionContext
      ? surfacePlan.measureSurface(geometry.model, draw.origin, this.projectionContext)
      : { pixelsPerUv: Infinity, visible: true, centerDistance: 0 }
    if (geometry && geometry.model) {
      measured.bounds = geometry.model.bounds
      measured.hull = geometry.model.hull
    }
    this.measurements.set(key, measured)
    return measured
  }

  measureTextureDraw(draw, resolvedLevel) {
    const m = this.measureDraw(draw)
    const source = draw.sourceTexture || draw.texture
    const key = `${tileKey(source)}:${tileKey(draw.texture)}:${resolvedLevel}`
    if (!m.textureErrors) m.textureErrors = new Map()
    if (m.textureErrors.has(key)) return m.textureErrors.get(key)
    const t = textureCellTransform(source, draw.texture)
    const loU = -t.offsetX / t.scale, hiU = (1 - t.offsetX) / t.scale
    const loV = -t.offsetY / t.scale, hiV = (1 - t.offsetY) / t.scale
    const pixels = m.regions ? m.regions.reduce((maximum, region) => {
      const b = region.uv
      return b.maximumU > loU && b.minimumU < hiU && b.maximumV > loV && b.minimumV < hiV
        ? Math.max(maximum, surfacePlan.regionError(region, {minimumU:loU, maximumU:hiU, minimumV:loV, maximumV:hiV})) : maximum
    }, 0) : m.pixelsPerUv
    const error = pixels / ((Number(this.options.textureDescriptor && this.options.textureDescriptor.tile_size) || 256) *
      Math.pow(2, resolvedLevel - source.level))
    if (m.textureErrors.size >= 256) m.textureErrors.clear()
    m.textureErrors.set(key, error)
    return error
  }

  presentationDraws(draws, prepare = true) {
    const handover = this.capacityHandover || (this.capacityHandover = new Map())
    const currentCamera = this.plannedCameraVersion === this.cameraVersion
    const quality = this.current.imageryPlan && this.current.imageryPlan.quality
    const coarsening = currentCamera && quality && quality.coarsening
    if (!currentCamera) handover.clear()
    const finer = tile => Array.from(this.presentedTextures.values()).filter(child =>
      child.level > tile.level && textureTileContains(tile,child))
    handover.forEach((tile,key) => {
      if (!this.textures.targetDesired.has(key) || !finer(tile).length) handover.delete(key)
    })
    if (currentCamera && !handover.size && quality &&
        (this.textures.admissionBlocked.size || coarsening && this.textures.blockedByCapacity) &&
        (quality.planningComplete || coarsening)) {
      const groups = new Map()
      draws.forEach(draw => {
        const key = tileKey(draw.texture)
        if (!this.textures.targetDesired.has(key) || !this.measureDraw(draw).visible || !finer(draw.texture).length) return
        const fallback = this.textures.presentationTileFor(draw.texture)
        if (!this.textures.gpuReady(tileKey(fallback))) return
        const error = this.measureTextureDraw(draw,fallback.level)
        const previous = groups.get(key)
        groups.set(key,{tile:draw.texture,error:Math.max(error,previous ? previous.error : 0)})
      })
      const candidate = Array.from(groups.values()).filter(group => Number.isFinite(group.error))
        .sort((a,b)=>a.error-b.error)[0]
      // One local cell uses its ready ancestor to free slots for the demanded
      // cut. Keep the precision demand alive and pin old images until submission.
      if (candidate) handover.set(tileKey(candidate.tile),candidate.tile)
    }
    const branches = new Set()
    this.presentedTextures.forEach(tile => {
      if (!this.textures.cache.has(tileKey(tile))) return
      let parent = parentTextureTile(tile)
      while (parent) {
        branches.add(tileKey(parent))
        parent = parentTextureTile(parent)
      }
    })
    const result = []
    const visited = new Set()
    draws.forEach(draw => {
      if (!this.terrainBoundImagery && this.measureDraw(draw).visible === false) return
      const source = draw.sourceTexture || draw.texture
      const visit = tile => {
        if (!textureTileContains(source, tile) && !textureTileContains(tile, source)) return
        const measured = this.measureDraw(draw)
        const t = textureCellTransform(source, tile)
        if (measured.hull && !surfacePlan.intersectsCell(measured.hull, -t.offsetX / t.scale,
          -t.offsetY / t.scale, (1 - t.offsetX) / t.scale, (1 - t.offsetY) / t.scale)) return
        const loU=-t.offsetX/t.scale,hiU=(1-t.offsetX)/t.scale
        const loV=-t.offsetY/t.scale,hiV=(1-t.offsetY)/t.scale
        if (!this.terrainBoundImagery && measured.regions && !measured.regions.some(region => {
          const b=region.uv
          return b.maximumU>loU && b.minimumU<hiU && b.maximumV>loV && b.minimumV<hiV
        })) return
        const key = tileKey(tile)
        const drawKey = `${draw.geometryKey}:${key}`
        if (visited.has(drawKey)) return
        visited.add(drawKey)
        const exact = this.textures.availableKeys.has(key) && this.textures.cache.has(key)
        const coarseReady = currentCamera &&
          this.textures.gpuReady(key) && this.measureTextureDraw(draw, tile.level) <= (this.options.imageryPixelError || 1.25)
        const preserve = !(currentCamera && draw.imageryCapacityCoarsened && tile.level >= draw.texture.level) &&
          this.measureTextureDraw(draw, tile.level) > (this.options.imageryPixelError || 1.25) * 0.8
        if (branches.has(key) && (!exact || preserve) && !coarseReady && !handover.has(key)) {
          for (let row = 0; row < 2; ++row) for (let column = 0; column < 2; ++column) {
            visit(descendantTextureTile(tile, 1, row, column))
          }
          return
        }
        const transform = textureCellTransform(source, tile)
        result.push(Object.assign({}, draw, {
          texture: tile, sourceTexture: source,
          imageryCellScale: transform.scale,
          imageryCellOffsetX: transform.offsetX,
          imageryCellOffsetY: transform.offsetY,
          imageryClipCell: tile.level > source.level
        }))
      }
      visit(handover.has(tileKey(draw.texture)) ? draw.texture :
        this.textures.presentationTileFor(draw.texture))
    })
    if (!prepare) return result
    const cells = []
    const goals = new Map(result.map(draw => [draw, this.presentationBridges.find(goal =>
      textureTileContains(goal, draw.texture)) || this.textures.get(draw.texture, false).resolvedTile]))
    this.presentation.setGoals(Array.from(goals.values()).filter(Boolean))
    result.forEach(draw => {
      const goal = goals.get(draw)
      if (!goal) { cells.push(draw); return }
      const source = draw.sourceTexture || draw.texture
      this.presentation.cover(draw.texture, goal, (tile, target) => {
        const t = textureCellTransform(source, tile)
        const geometry = this.geometry.get(draw.geometryKey)
        if (geometry && !surfacePlan.intersectsCell(geometry.model.hull,
          -t.offsetX / t.scale, -t.offsetY / t.scale,
          (1 - t.offsetX) / t.scale, (1 - t.offsetY) / t.scale)) return
        const bridge = this.presentationBridges.find(goal => textureTileContains(goal, tile))
        cells.push(Object.assign({}, draw, {texture: tile, imageryTarget: target,
          imageryHandover: Boolean(bridge),
          imageryCellScale: t.scale, imageryCellOffsetX: t.offsetX,
          imageryCellOffsetY: t.offsetY, imageryClipCell: tile.level > source.level}))
      })
    })
    // A visible sibling group starts together, including every mesh fragment
    // intersecting it. Readiness is local; an unrelated slow group cannot stall
    // the rest of the view. Existing submitted cuts stay valid until then.
    this.presentationReady = new Map()
    cells.forEach(draw => {
      if (!draw.imageryTarget) return
      const group = this.presentation.group(draw.texture, draw.imageryTarget)
      const geometry = this.geometry.get(draw.geometryKey)
      const ready = geometry && (!draw.imageryClipCell ||
        geometry.partitions.has(tileKey(draw.texture)))
      this.presentationReady.set(group, this.presentationReady.get(group) !== false && Boolean(ready))
    })
    return this.preparePartitions(cells)
  }

  partitionCell(draw) {
    const scale = draw.imageryCellScale
    return { key: tileKey(draw.texture), bounds: {
      minimumU: -draw.imageryCellOffsetX / scale,
      maximumU: (1 - draw.imageryCellOffsetX) / scale,
      minimumV: -draw.imageryCellOffsetY / scale,
      maximumV: (1 - draw.imageryCellOffsetY) / scale
    } }
  }

  requestPartitionSet(geometry, cells, priority = 1) {
    if (!geometry.partitionPending) geometry.partitionPending = new Set()
    if (geometry.partitionBlocked && (geometry.partitionBlockedRevision !== (this.partitionAdmissionRevision || 0) ||
        geometry.partitionBlockedLedgerRevision !== this.resourceLedger.availabilityRevision ||
        geometry.partitionBlockedCamera !== this.cameraVersion ||
        geometry.partitionBlockedCapacity < this.partitionCapacityBytes)) geometry.partitionBlocked.clear()
    let queued = this.partitionQueue.find(job => job.geometry === geometry)
    if (queued) {
      const demanded = new Set(cells.map(cell => cell.key))
      queued.cells.forEach(cell => {
        if (demanded.has(cell.key)) cell.priority = Math.max(cell.priority, priority)
      })
    }
    const missing = []
    for (const cell of cells) {
      if (geometry.partitions.has(cell.key) || geometry.partitionPending.has(cell.key) ||
          geometry.partitionBlocked && geometry.partitionBlocked.has(cell.key)) continue
      geometry.partitionPending.add(cell.key)
      missing.push(Object.assign({}, cell, {priority, queuedAt: monotonicNow()}))
    }
    if (!missing.length) return
    if (queued) queued.cells.push(...missing)
    else this.partitionQueue.push({ geometry, cells: missing, generation: this.partitionGeneration })
    this.requestRender()
  }

  pumpPartitionRequests() {
    if (this.partitionActive || this.partitionUploads.length || !this.partitionQueue.length || this.contextLost || this.paused) return
    // Elevate only the demanded cells. A handoff must not drag an unrelated
    // fine batch to the front merely because it shares the same terrain mesh.
    const compare = (a, b) => b.priority - a.priority || a.queuedAt - b.queuedAt
    this.partitionQueue.forEach(job => job.cells.sort(compare))
    this.partitionQueue.sort((a, b) => compare(a.cells[0], b.cells[0]))
    const job = this.partitionQueue.shift()
    if (!this.geometryPinnedKeys.has(job.geometry.key)) {
      job.cells.forEach(cell => job.geometry.partitionPending.delete(cell.key))
      return
    }
    const count = Math.min(8, job.cells.filter(cell => cell.priority === job.cells[0].priority).length)
    if (job.cells.length > count) {
      this.partitionQueue.push(Object.assign({}, job, { cells: job.cells.slice(count) }))
      job.cells = job.cells.slice(0, count)
    }
    job.releaseMesh = holdMeshes([job.geometry.resource])
    job.owner = this.geometry.entries.get(job.geometry.key)
    job.startedAt = monotonicNow()
    recordTiming(this.performanceStats.partitionQueueWait, job.startedAt - job.cells[0].queuedAt)
    this.partitionActive = job
    const valid = () => !job.cancelled && job.generation === this.partitionGeneration &&
      this.geometryPinnedKeys.has(job.geometry.key) && this.geometry.entries.get(job.geometry.key) === job.owner
    const run = planning => {
      const method = planning ? 'createPartitionPlanTask' : 'createPartitionTask'
      const task = this.options[method] && job.geometry.resourceId
        ? this.options[method](job.geometry.resourceId, job.cells, job.geometry, job.cpuBytes)
        : surfacePlan[method](job.geometry.model, job.cells, job.cpuBytes)
      job.cancel = () => task.cancel()
      return task.promise || task.run()
    }
    // First price immutable UV topology, without allocating output arrays.
    // Then admit CPU and GPU payload together, including shared-ledger pressure.
    Promise.resolve().then(() => valid() ? run(true) : null).then(plan => {
      if (!valid() || !plan) return null
      invariant(Array.isArray(plan) && plan.length === job.cells.length && plan.every((item, i) =>
        item.key === job.cells[i].key && Number.isSafeInteger(item.bytes) && item.bytes >= 0),
      'Invalid partition output plan')
      let count = plan.length, bytes = plan.reduce((n, item) => n + item.bytes, 0)
      while (count) {
        if (2 * bytes <= this.partitionCapacityBytes) {
          this.prunePartitions(2 * bytes, this.partitionCapacityBytes, job)
          if (this.partitionBytes + this.partitionReservedBytes + this.partitionCpuBytes + 2 * bytes <= this.partitionCapacityBytes)
            job.output = OutputTransaction.reserve(this.resourceLedger, bytes, bytes,
              'partition-output', 'partition-gpu', [job.owner.lease])
          if (job.output) break
        }
        bytes -= plan[--count].bytes
      }
      if (!job.output) { job.blocked = true; return null }
      if (count < job.cells.length) this.partitionQueue.unshift({geometry: job.geometry,
        generation: job.generation, cells: job.cells.slice(count)})
      job.cells = job.cells.slice(0, count)
      job.outputPlan = new Map(plan.slice(0, count).filter(item => item.bytes).map(item => [item.key, item.bytes]))
      job.cpuBytes = bytes
      this.partitionCpuBytes += bytes
      this.partitionReservedBytes += bytes
      return run(false)
    }).then(parts => {
      if (!valid()) return
      if (!parts) {
        if (!job.blocked) job.cells.forEach(cell => job.geometry.partitionPending.delete(cell.key))
        return
      }
      if (parts.limited) { job.blocked = true; return }
      invariant(Array.isArray(parts), 'Invalid partition output')
      const expected = new Map(job.outputPlan)
      for (const part of parts) {
        invariant(part.cell && expected.get(part.cell.key) === partitionByteSize(part),
          'Partition output differs from its admitted plan')
        expected.delete(part.cell.key)
      }
      invariant(!expected.size, 'Partition output omitted an admitted cell')
      if (!parts.length) {
        // A proven empty intersection needs no GL submission or upload slot.
        job.cells.forEach(cell => {
          job.geometry.partitions.set(cell.key, {vertexCount: 0, indexCount: 0, byteSize: 0})
          job.geometry.partitionPending.delete(cell.key)
        })
        return
      }
      job.output.input.mark('resident')
      job.queued = true
      this.partitionUploads.push(Object.assign(job, {parts}))
    }).catch(error => {
      if (job.cancelled) return
      job.cells.forEach(cell => job.geometry.partitionPending.delete(cell.key))
      if (job.generation === this.partitionGeneration && this.geometryPinnedKeys.has(job.geometry.key)) {
        this.onDiagnostic('partition_prepare_failed', { message: error.message || String(error) })
      }
    }).finally(() => {
      if (!job.queued) this.releasePartitionInput(job)
      if (job.blocked) this.blockPartitionJob(job)
      recordTiming(this.performanceStats.partitionTask, monotonicNow() - job.startedAt)
      if (this.partitionActive === job) this.partitionActive = null
      if (!this.paused && !this.contextLost && !this.destroyed) this.requestRender()
    })
  }

  blockPartitionJob(job) {
    const geometry = job.geometry
    this.partitionBudgetLimited = true
    if (!geometry.partitionBlocked) geometry.partitionBlocked = new Set()
    geometry.partitionBlockedRevision = this.partitionAdmissionRevision || 0
    geometry.partitionBlockedLedgerRevision = this.resourceLedger.availabilityRevision
    geometry.partitionBlockedCamera = this.cameraVersion
    geometry.partitionBlockedCapacity = this.partitionCapacityBytes
    job.cells.forEach(cell => { geometry.partitionBlocked.add(cell.key); geometry.partitionPending.delete(cell.key) })
  }

  resizePartitionInput(job, bytes) {
    this.partitionCpuBytes += bytes - job.cpuBytes
    job.cpuBytes = bytes
    invariant(job.output.input.resize(bytes), 'Partition output reservation expired')
  }

  releasePartitionInput(job) {
    if (job.output) {
      this.partitionCpuBytes -= job.cpuBytes
      this.partitionReservedBytes -= job.output.output.bytes
      job.output.release(); job.output = null; job.cpuBytes = 0
    }
    if (job.releaseMesh) { job.releaseMesh(); job.releaseMesh = null }
    job.outputPlan = null
    job.parts = null
  }

  cancelPartitionTask(geometry) {
    const job = this.partitionActive
    if (!job || job.cancelled || geometry && job.geometry !== geometry) return
    job.cancelled = true
    if (job.output) job.output.retire()
    job.cells.forEach(cell => job.geometry.partitionPending.delete(cell.key))
    if (job.cancel) job.cancel()
  }

  clearPartitionWork() {
    this.cancelPartitionTask()
    this.partitionQueue.concat(this.partitionUploads).forEach(job => {
      job.cells.forEach(cell => job.geometry.partitionPending.delete(cell.key))
      this.releasePartitionInput(job)
    })
    this.partitionQueue = []; this.partitionUploads = []
  }

  partitionCellVisible(draw, cell) {
    if (this.terrainBoundImagery) return true
    const measured = this.measureDraw(draw), b = cell.bounds
    return measured.visible !== false && (!measured.regions || measured.regions.some(region => {
      const uv = region.uv
      return uv.maximumU > b.minimumU && uv.minimumU < b.maximumU &&
        uv.maximumV > b.minimumV && uv.minimumV < b.maximumV
    }))
  }

  prunePartitionRequests(visibility = true) {
    const draws = new Map()
    if (visibility) {
      if (this.displaySurface) this.displaySurface.current.draws.forEach(draw => draws.set(draw.geometryKey, draw))
      if (this.current) this.current.draws.forEach(draw => draws.set(draw.geometryKey, draw))
    }
    const needed = (job, cell) => this.geometryPinnedKeys.has(job.geometry.key) &&
      (!visibility || !draws.has(job.geometry.key) || this.partitionCellVisible(draws.get(job.geometry.key), cell))
    this.partitionQueue = this.partitionQueue.filter(job => {
      job.cells = job.cells.filter(cell => {
        if (needed(job, cell)) return true
        job.geometry.partitionPending.delete(cell.key)
        return false
      })
      return job.cells.length > 0
    })
    const active = this.partitionActive
    if (active && !active.cells.some(cell => needed(active, cell))) this.cancelPartitionTask()
  }

  processPartitionUploads(deadline) {
    while (this.partitionUploads.length && monotonicNow() < deadline) {
      const job = this.partitionUploads.shift()
      if (job.generation !== this.partitionGeneration ||
          !this.geometry.values().includes(job.geometry)) { this.releasePartitionInput(job); continue }
      const geometry = job.geometry
      const owner = this.geometry.entries.get(geometry.key)
      const parts = [], work = this.uploadBatch && this.uploadBatch.budget
      let bytes = 0, objects = 0
      for (const part of job.parts) {
        const size = partitionByteSize(part), count = size ? 3 : 0
        if (work && !work.fits(bytes + size, objects + count, parts.length === 0)) break
        parts.push(part); bytes += size; objects += count
      }
      if (!parts.length) {
        this.partitionUploads.unshift(job); this.requestRender(); break
      }
      invariant(job.output && job.output.output.bytes >= bytes, 'Partition GPU output was not admitted')
      const allocation = job.output.takeOutput(bytes)
      const gl = this.gl
      const pending = geometry.partitionPending
      const valid = () => !this.destroyed && !this.contextLost && job.generation === this.partitionGeneration &&
        geometry.partitionPending === pending && this.geometry.entries.get(geometry.key) === owner
      const clear = () => job.cells.forEach(cell => pending.delete(cell.key))
      let reserved = true
      const release = (retry = false) => {
        if (!reserved) return
        reserved = false
        if (retry) job.output.returnOutput(allocation)
        else { this.partitionReservedBytes -= bytes; allocation.release() }
      }
      this.stageResources('partition', {bytes, objects}, resources => {
        const uploaded = []
        for (const part of parts) {
          const byteSize = partitionByteSize(part)
          const buffers = byteSize ? {
            positionBuffer: resources.buffer(gl.ARRAY_BUFFER, part.positions),
            uvBuffer: resources.buffer(gl.ARRAY_BUFFER, part.uv),
            indexBuffer: resources.buffer(gl.ELEMENT_ARRAY_BUFFER, part.indices)
          } : {}
          uploaded.push({key: part.cell.key, asset: Object.assign(buffers, {
            indexCount: part.indices.length, vertexCount: part.positions.length / 3,
            byteSize, lastUsed: monotonicNow() })})
        }
        return uploaded
      }, uploaded => {
        if (!valid()) { release(); clear(); this.releasePartitionInput(job); return false }
        const actual = uploaded.reduce((n, item) => n + item.asset.byteSize, 0)
        if (this.partitionBytes + actual > this.partitionCapacityBytes) {
          release(true); this.partitionUploads.unshift(job); return false
        }
        uploaded.forEach(({key, asset}) => {
          this.releasePartition(geometry, key)
          if (asset.byteSize) {
            asset.allocation = allocation.split(asset.byteSize, 'resident')
            asset.allocation.reclaimWith = () => geometry.partitions.get(key) === asset ? [owner.lease] : null
            asset.allocation.reclaimable = () => geometry.partitions.get(key) === asset &&
              !this.geometryPinnedKeys.has(geometry.key) && !geometry.partitionPending.has(key) &&
              !this.textures.stagedKeys.has(key) && !this.textures.frontierKeys.has(key)
            asset.allocation.reclaim = () => this.releasePartition(geometry, key)
          }
          geometry.partitions.set(key, asset)
          geometry.partitionBytes = (geometry.partitionBytes || 0) + asset.byteSize
          this.partitionBytes += asset.byteSize
        })
        release()
        job.parts = job.parts.slice(uploaded.length)
        this.resizePartitionInput(job, job.parts.reduce((n, part) => n + partitionByteSize(part), 0))
        if (job.parts.length) this.partitionUploads.unshift(job)
        else {
          this.releasePartitionInput(job)
          job.cells.forEach(cell => {
            if (!geometry.partitions.has(cell.key)) geometry.partitions.set(cell.key,
              {vertexCount: 0, indexCount: 0, byteSize: 0})
            geometry.partitionPending.delete(cell.key)
          })
          this.performanceStats.partitionBuilds += uploaded.length ? 1 : 0
        }
      }, () => {
        if (valid()) { release(true); this.partitionUploads.unshift(job) }
        else { release(); clear(); this.releasePartitionInput(job) }
      })
      // Keep one partition job admitted at a time until its byte charge commits.
      break
    }
    this.partitionBudgetLimited = this.geometry.values().some(geometry =>
      this.geometryPinnedKeys.has(geometry.key) && geometry.partitionBlocked && geometry.partitionBlocked.size > 0)
    this.pumpPartitionRequests()
    if (!this.uploadBatch) this.textures.advance()
  }

  prunePartitions(incoming, capacity, job) {
    const idle = []
    const visible = new Set(this.displaySurface ? this.displaySurface.renderDraws.concat(
      this.displaySurface.geometryCoverageDraws || []).map(draw=>draw.geometryKey) : [])
    this.geometry.values().forEach(geometry => {
      const displayed = new Set((visible.has(geometry.key) ? geometry.partitionDraws || [] : []).filter(d => d.imageryClipCell)
        .map(d => tileKey(d.texture)))
      geometry.partitions.forEach((part, key) => {
        if (displayed.has(key) || (geometry.partitionPending && geometry.partitionPending.has(key)) ||
            this.textures.stagedKeys.has(key) || this.textures.frontierKeys.has(key) ||
            (job && geometry === job.geometry && job.cells.some(cell => cell.key === key))) return
        idle.push({ geometry, key, part })
      })
    })
    idle.sort((a, b) => (a.part.lastUsed || 0) - (b.part.lastUsed || 0))
    for (const { geometry, key, part } of idle) {
      if (this.partitionBytes + this.partitionReservedBytes + this.partitionCpuBytes + incoming <= capacity) break
      this.releasePartition(geometry, key)
    }
  }

  releasePartition(geometry, key) {
    const part = geometry.partitions.get(key)
    if (!part) return
    geometry.partitions.delete(key)
    if (!this.contextLost) {
      if (part.positionBuffer) this.gl.deleteBuffer(part.positionBuffer)
      if (part.uvBuffer) this.gl.deleteBuffer(part.uvBuffer)
      if (part.indexBuffer) this.gl.deleteBuffer(part.indexBuffer)
    }
    if (part.allocation) part.allocation.release()
    geometry.partitionBytes -= part.byteSize || 0
    this.partitionBytes -= part.byteSize || 0
    if (part.byteSize) this.partitionAdmissionRevision = (this.partitionAdmissionRevision || 0) + 1
  }

  preparePartitions(draws) {
    const groups = new Map()
    draws.forEach(draw => {
      if (!groups.has(draw.geometryKey)) groups.set(draw.geometryKey, [])
      groups.get(draw.geometryKey).push(draw)
    })
    const result = []
    groups.forEach((items, key) => {
      const geometry = this.geometry.get(key)
      if (!geometry) { result.push(...items); return }
      const cells = items.filter(draw => draw.imageryClipCell).map(draw => this.partitionCell(draw))
      this.requestPartitionSet(geometry, cells, 2)
      if (cells.every(cell => geometry.partitions.has(cell.key))) {
        geometry.partitionDraws = items
        result.push(...items)
      } else if (geometry.partitionDraws) {
        result.coveragePending = true
        result.push(...geometry.partitionDraws)
      } else {
        const source = items[0].sourceTexture || items[0].texture
        result.push(Object.assign({}, items[0], { texture: source, sourceTexture: source,
          imageryCellScale: 1, imageryCellOffsetX: 0, imageryCellOffsetY: 0, imageryClipCell: false }))
      }
    })
    return result
  }

  partitionForDraw(geometry, draw) {
    const part = geometry.partitions.get(tileKey(draw.texture))
    if (part) { part.lastUsed = monotonicNow(); if (part.allocation) part.allocation.touch() }
    return part || { vertexCount: 0, indexCount: 0 }
  }

  releasePartitions(geometry) {
    this.cancelPartitionTask(geometry)
    this.partitionQueue = this.partitionQueue.filter(job => job.geometry !== geometry)
    this.partitionUploads = this.partitionUploads.filter(job => {
      if (job.geometry !== geometry) return true
      this.releasePartitionInput(job); return false
    })
    if (geometry.partitions) geometry.partitions.forEach((part, key) => this.releasePartition(geometry, key))
    geometry.partitions = new Map()
    geometry.partitionPending = new Set()
    geometry.partitionBlocked = new Set()
    geometry.partitionDraws = null
    if (geometry.partitionBytes) this.partitionAdmissionRevision = (this.partitionAdmissionRevision || 0) + 1
    this.partitionBytes -= geometry.partitionBytes || 0
    geometry.partitionBytes = 0
  }

  rebuildImageryDraws() {
    if (!this.current) return
    const descriptor = this.options.textureDescriptor
    const matrixLevelOffset = Number.isInteger(
      descriptor && descriptor.matrix_level_offset)
      ? descriptor.matrix_level_offset : 0
    const sourceDraws = this.current.draws.map((draw) => {
      if (!draw.texture) return draw
      const matrix = draw.texture.level + matrixLevelOffset
      if (draw.texture.matrix === matrix) return draw
      return Object.assign({}, draw, {
        texture: Object.assign({}, draw.texture, { matrix })
      })
    })
    this.geometryCoverageDraws = sourceDraws.filter((draw) =>
      (draw.flags & DRAW_FLAG_COVERAGE) !== 0)
      .map((draw) => Object.assign({}, draw, {
        imageryCoverageDraw: true,
        imageryClipCell: false
      }))
    const targetDraws = sourceDraws.filter((draw) =>
      (draw.flags & DRAW_FLAG_COVERAGE) === 0)
    this.measurements.clear()
    // This pass measures the new view. Only immediate camera previews reuse
    // the displayed cut without running surface selection on the UI thread.
    this.plannedCameraVersion = this.current.imageryPlan &&
      this.current.imageryPlan.quality.cameraCurrent === false ? -1 : this.cameraVersion
    this.projectionContext = surfacePlan.projectionContext(this.current.frame, {
      width: this.canvas.width, height: this.canvas.height,
      devicePixelRatio: this.options.devicePixelRatio || 1
    }, invertMatrix4(this.current.frame.projectionView))
    const corePlan = !this.current.imageryPlan && !this.terrainBoundImagery && this.options.planImagery &&
      this.options.planImagery(targetDraws, draw => this.measureDraw(draw), this.imageryPlanningOptions())
    const provisional = this.options.workerPlanning && !this.terrainBoundImagery && !this.current.imageryPlan ? {
      draws: targetDraws.map(draw => this.rootImageryDraw(draw)),
      levels: new Map(), quality: { targetPixelError: this.options.imageryPixelError || 1.25,
        measuredMaxPixelError: Infinity, desiredDrawCount: targetDraws.length,
        provisional: true, planningComplete: false, spatialCut: false }
    } : null
    let result = this.current.imageryPlan || provisional || corePlan || (this.terrainBoundImagery ? refineImageryDraws : planImageryFrontier)(this.current.frame, targetDraws,
      null, null, {
        width: this.canvas.width,
        height: this.canvas.height,
        devicePixelRatio: this.options.devicePixelRatio || 1
      }, descriptor, {
        targetPixelError: this.options.imageryPixelError || 1.25,
        maximumSubdivisionLevels: this.options.maximumImagerySubdivisionLevels,
        maximumDraws: this.options.maximumImageryDraws,
        maximumTextures: this.textures.targetCapacity(),
        terrainBound: this.terrainBoundImagery,
        previousLevels: this.imageryLevels,
        measureDraw: draw => this.measureDraw(draw)
      })
    if (!this.current.imageryPlan && !provisional && !this.terrainBoundImagery && this.options.managedResources) {
      result = surfacePlan.fitImageryPartitionBudget(result, this.imageryPlanningOptions(),
        draw => (this.geometryForDraw(draw) || {}).model)
    }
    this.imageryLevels = result.levels
    this.renderDraws = result.draws
    // Resolve fallback per region instead of overlaying a whole coarse mesh.
    this.coverageDraws = []
    result.quality.terrainBound = this.terrainBoundImagery
    result.quality.coverageDrawCount = 0
    this.pendingQualityStats = result.quality
    const retainedDraws = this.displaySurface &&
      this.displaySurface.current !== this.current
      ? (this.displaySurface.geometryCoverageDraws || []).concat(
        this.displaySurface.coverageDraws || [],
        this.displaySurface.renderDraws) : null
    const coarsening = result.quality.coarsening && this.plannedCameraVersion === this.cameraVersion
    this.textures.sync(this.geometryCoverageDraws.concat(
      this.coverageDraws, this.renderDraws), (retainedDraws || []).concat(
        Array.from(this.presentedTextures.values()).map(texture => ({ texture }))), Boolean(coarsening))
    if (coarsening) {
      const retained = this.displaySurface && this.displaySurface.current !== this.current
        ? this.displaySurface.renderDraws : []
      const wanted = new Set(this.presentationDraws(this.renderDraws.concat(retained), false).filter(draw =>
        draw.imageryClipCell).map(draw => `${draw.geometryKey}:${tileKey(draw.texture)}`))
      this.partitionQueue = this.partitionQueue.filter(job => {
        job.cells = job.cells.filter(cell => {
          if (wanted.has(`${job.geometry.key}:${cell.key}`)) return true
          job.geometry.partitionPending.delete(cell.key)
          return false
        })
        return job.cells.length > 0
      })
    }
    this.promoteCurrentSurfaceIfReady()
  }

  currentGeometryKeys() {
    if (!this.current) return new Set()
    return new Set(this.current.draws.map((draw) => draw.geometryKey)
      .filter((key) => Boolean(key)))
  }

  missingCurrentGeometryCount() {
    let missing = 0
    this.currentGeometryKeys().forEach((key) => {
      if (!this.geometry.has(key)) missing += 1
    })
    return missing
  }

  currentCoverageGeometryKeys() {
    return new Set(this.geometryCoverageDraws
      .map((draw) => draw.geometryKey)
      .filter((key) => Boolean(key)))
  }

  missingCurrentCoverageGeometryCount() {
    let missing = 0
    this.currentCoverageGeometryKeys().forEach((key) => {
      if (!this.geometry.has(key)) missing += 1
    })
    return missing
  }

  omittedCurrentGeometryCount() {
    return this.current && this.current.frame
      ? Math.max(0, Number(this.current.frame.omittedDrawCount) || 0) : 0
  }

  currentGeometryCoverageReady() {
    if (!this.current || !this.current.frame) return false
    if (typeof this.current.frame.coverageComplete === 'boolean') {
      return this.current.frame.coverageComplete
    }
    return this.omittedCurrentGeometryCount() === 0
  }

  currentGeometryReady() {
    if (!this.current || this.current.draws.length === 0) return false
    if (this.geometryCoverageDraws.length > 0 && (!this.displaySurface ||
        !(this.current.updateState && this.current.updateState.pendingMeshGroups) &&
        this.pendingQualityStats.coarsening && this.plannedCameraVersion === this.cameraVersion &&
        this.geometryCoverageDraws.every(draw => !this.measureDraw(draw).visible ||
          this.textures.presentationKeyFor(draw.texture)))) {
      return this.currentGeometryCoverageReady() && this.missingCurrentCoverageGeometryCount() === 0
    }
    return this.currentGeometryCoverageReady() && this.missingCurrentGeometryCount() === 0 &&
      this.omittedCurrentGeometryCount() === 0
  }

  currentSelectionReady() {
    return this.selectionEvaluated() && this.current.selectionCurrent !== false &&
      !(this.current.updateState && this.current.updateState.pendingMeshGroups)
  }

  selectionEvaluated() {
    return Boolean(this.current) && !(this.current.updateState &&
      this.current.updateState.pendingPriorityUpdateCount > 0)
  }

  currentTargetGeometryReady() {
    return Boolean(this.current && this.current.draws.some(draw =>
      !(draw.flags & DRAW_FLAG_COVERAGE))) &&
      this.missingCurrentGeometryCount() === 0 &&
      this.omittedCurrentGeometryCount() === 0
  }

  updateGeometryPins() {
    this.updateMeshHolds()
    const previousPins = this.geometryPinnedKeys
    const pinned = new Set()
    if (this.displaySurface && this.displaySurface.current) {
      this.displaySurface.current.draws.forEach((draw) => {
        if (draw.geometryKey) pinned.add(draw.geometryKey)
      })
    }
    this.currentGeometryKeys().forEach((key) => pinned.add(key))
    this.geometryPinnedKeys = pinned
    this.prunePartitionRequests(false)
    if (this.current && this.displaySurface && this.displaySurface.current === this.current) {
      const bytes = Array.from(pinned).reduce((total, key) => {
        const entry = this.geometry.entries.get(key)
        return total + (entry ? entry.byteSize : 0)
      }, 0)
      if (bytes <= this.options.geometryCacheBytes / 2) {
        this.geometry.maximumBytes = this.options.geometryCacheBytes
      }
      const capacity = this.options.partitionCacheBytes || this.options.geometryCacheBytes || 16 * 1024 * 1024
      this.prunePartitions(0, capacity)
      if (this.partitionBytes + this.partitionReservedBytes <= capacity) this.partitionCapacityBytes = capacity
      this.updateResourceLimit()
    }
    this.geometry.evict()
    if (this.uploadQueue.length && (previousPins.size !== pinned.size ||
        Array.from(previousPins).some(key => !pinned.has(key)))) this.requestRender()
    if (this.partitionBudgetLimited && this.partitionNotifiedRevision !== this.partitionAdmissionRevision &&
        this.options.onImageryCapacityChange) {
      this.partitionNotifiedRevision = this.partitionAdmissionRevision
      this.options.onImageryCapacityChange()
    }
  }

  updateMeshHolds() {
    const resources = new Set()
    ;[this.current && this.current.meshResources,
      this.displaySurface && this.displaySurface.current.meshResources,
      this.renderedSurface && this.renderedSurface.resources].forEach(map => {
      if (map) map.forEach(resource => resources.add(resource))
    })
    resources.forEach(resource => {
      if (!this.meshHolds.has(resource)) this.meshHolds.set(resource, holdMeshes([resource]))
    })
    this.meshHolds.forEach((release, resource) => {
      if (!resources.has(resource)) { this.meshHolds.delete(resource); release() }
    })
  }

  ensureCurrentGeometryQueued() {
    if (!this.current || this.missingCurrentGeometryCount() === 0) return
    const queued = new Set(this.uploadQueue.map((item) => item.key))
    let requiresQueue = false
    this.currentGeometryKeys().forEach((key) => {
      if (!this.geometry.has(key) && !queued.has(key) && !this.geometry.reservations.has(key)) requiresQueue = true
    })
    if (requiresQueue) {
      this.enqueueGeometry(this.current.draws)
    }
  }

  updatePresentationBridges() {
    this.presentationBridges = []
    if (this.mode !== 'texture' || !this.presentation.duration || !this.displaySurface ||
        this.displaySurface.current === this.current ||
        this.plannedCameraVersion !== this.cameraVersion) return
    const goals = new Map(), targetError = this.options.imageryPixelError || 1.25
    this.renderDraws.forEach(draw => {
      if (!this.measureDraw(draw).visible) return
      const tile = draw.texture, key = tileKey(tile)
      const previous = goals.get(key)
      goals.set(key, {tile, error: Math.max(this.measureTextureDraw(draw, tile.level),
        previous ? previous.error : 0)})
    })
    // Different terrain fragments can demand nested tiles. Each submitted cell
    // follows its finest ready goal; an ancestor cannot also wait for that same
    // cell to become coarse. Keep settled goals as overrides during the fade.
    this.presentationBridges = Array.from(goals.values()).filter(({tile, error}) =>
      Number.isFinite(error) && error <= targetError && this.textures.gpuReady(tileKey(tile)))
      .map(goal => goal.tile).sort((a, b) => b.level - a.level)
    const pending = Array.from(this.presentation.cells.values()).some(state => {
      const tile = this.presentationBridges.find(goal => textureTileContains(goal, state.cell))
      return tile && tile.level < state.cell.level &&
        (tileKey(state.a) !== tileKey(tile) ||
         tileKey(state.b) !== tileKey(tile))
    })
    if (!pending) this.presentationBridges = []
    if (this.presentationBridges.length) {
      const displayed = new Set(this.displaySurface.current.draws.map(draw => draw.geometryKey))
      this.partitionQueue = this.partitionQueue.filter(job => {
        if (displayed.has(job.geometry.key)) return true
        job.cells = job.cells.filter(cell => {
          const values = cell.key.split('/').map(Number)
          const tile = {level: values[0], matrix: values[1], row: values[2], column: values[3]}
          const obsolete = this.presentationBridges.some(goal => goal.level < tile.level && textureTileContains(goal, tile))
          if (obsolete) job.geometry.partitionPending.delete(cell.key)
          return !obsolete
        })
        return job.cells.length > 0
      })
    }
  }

  promoteCurrentSurfaceIfReady() {
    if (this.heldCandidate) return this.handoff.wait('model-replacement')
    if (this.current && this.current.indices !== this.uploadedIndices &&
        (!this.preparedIndices || this.preparedIndices.source !== this.current.indices)) {
      return this.handoff.wait('index-upload')
    }
    this.updatePresentationBridges()
    if (!this.currentGeometryReady()) return this.handoff.wait(
      !this.currentGeometryCoverageReady() ? 'coverage-incomplete' :
        this.geometryBudgetLimited ? 'geometry-capacity' : 'geometry-upload',
      {missing: this.missingCurrentGeometryCount(), coverageMissing: this.missingCurrentCoverageGeometryCount()})
    if (this.presentationBridges.length && this.displaySurface &&
        this.displaySurface.current !== this.current) {
      // Fade on the already partitioned display mesh first. Reconstructing its
      // obsolete fine cells on a new coarse mesh can otherwise block both cuts.
      return this.handoff.wait('imagery-transition', {cells: this.presentationBridges.length})
    }
    const useGeometryCoverage = !this.currentTargetGeometryReady()
    // A complete GPU coarse cover can retire the old fine geometry pins. Do
    // not wait for fine uploads or rebuild their partitions once the current
    // measured coarsening view and its resident cover have passed the gates above.
    const renderDraws = useGeometryCoverage && this.pendingQualityStats.coarsening &&
      this.missingCurrentGeometryCount() > 0 ? this.coverageDraws : this.renderDraws
    if (!useGeometryCoverage && this.displaySurface && this.displaySurface.current !== this.current &&
        this.presentedTextures.size) {
      let compatible = true
      this.presentationDraws(this.renderDraws, false).forEach(draw => {
        if (!draw.imageryClipCell) return
        const geometry = this.geometry.get(draw.geometryKey), cell = this.partitionCell(draw)
        if (!geometry || !geometry.partitions.has(cell.key)) {
          compatible = false
          if (geometry) this.requestPartitionSet(geometry, [cell], 3)
        }
      })
      if (!compatible) {
        // No native receipt can be issued while the old cut still owns display.
        return this.handoff.wait(this.partitionBudgetLimited ? 'partition-capacity' : 'partition-build',
          {queued: this.partitionQueue.length, active: Boolean(this.partitionActive)})
      }
    }
    if (this.displaySurface &&
      this.displaySurface.current === this.current &&
      this.displaySurface.renderDraws === renderDraws &&
      this.displaySurface.coverageDraws === this.coverageDraws &&
      this.displaySurface.geometryCoverageDraws ===
        this.geometryCoverageDraws &&
      this.displaySurface.useGeometryCoverage === useGeometryCoverage) {
      this.handoff.ready()
      this.notifyPresented()
      return true
    }
    this.uploadIndexBuffer(this.current.indices)
    this.displaySurface = {
      current: this.current,
      renderDraws,
      coverageDraws: this.coverageDraws,
      geometryCoverageDraws: this.geometryCoverageDraws,
      useGeometryCoverage,
      quality: this.pendingQualityStats
    }
    this.updateGeometryPins()
    this.qualityStats = Object.assign({}, this.pendingQualityStats)
    this.textures.sync(this.geometryCoverageDraws.concat(
      this.coverageDraws, this.renderDraws),
      Array.from(this.presentedTextures.values()).map(texture => ({ texture })))
    this.handoff.ready()
    this.notifyPresented()
    return true
  }

  clearReplacement() {
    this.replacement = null
  }

  localReplacementSurface() {
    const displayed = this.displaySurface, current = this.current
    if (this.heldCandidate) return displayed
    if (!displayed || displayed.current === current ||
        current.frame.coverageComplete === false || displayed.useGeometryCoverage ||
        !current.meshResources || !displayed.current.meshResources ||
        current.indices !== displayed.current.indices ||
        (current.updateState && current.updateState.workerGeneration) !==
          (displayed.current.updateState && displayed.current.updateState.workerGeneration)) {
      this.clearReplacement()
      return displayed
    }
    if (!this.replacement || this.replacement.current !== current) {
      this.clearReplacement()
      this.replacement = {current, committed: new Set(),
        groups: bindReplacementPlan(current.replacementPlan, displayed.current, current)}
    }
    const plan = this.replacement
    if (!plan.groups) return displayed
    const blocked = new Set()
    ;(this.mode === 'texture' ? this.presentationDraws(this.renderDraws, false) : []).forEach(draw => {
      const geometry = this.geometry.get(draw.geometryKey)
      if (!geometry) { blocked.add(draw.geometryKey); return }
      if (draw.imageryClipCell) {
        const cell = this.partitionCell(draw)
        if (!geometry.partitions.has(cell.key)) {
          blocked.add(draw.geometryKey)
          this.requestPartitionSet(geometry, [cell], 3)
        }
      }
    })
    const selected = new Set(plan.committed)
    plan.groups.forEach((group, index) => {
      if (selected.has(index) || group.after.some(draw =>
        !this.geometry.has(draw.geometryKey) || blocked.has(draw.geometryKey))) return
      const fading = this.presentationBridges.length && group.before.some(draw => {
        const source = draw.sourceTexture || draw.texture
        return Array.from(this.presentation.cells.values()).some(state => {
          const goal = this.presentationBridges.find(tile => textureTileContains(tile, state.cell))
          return goal && (textureTileContains(source, state.cell) || textureTileContains(state.cell, source)) &&
            (tileKey(state.a) !== tileKey(goal) || tileKey(state.b) !== tileKey(goal))
        })
      })
      if (!fading) selected.add(index)
    })
    if (!selected.size) return displayed
    const afterKeys = new Set(), beforeKeys = new Set(), draws = []
    plan.groups.forEach((group, index) => {
      const next = selected.has(index), keys = next ? afterKeys : beforeKeys
      const items = next ? group.after : group.before
      items.forEach(draw => { keys.add(draw.geometryKey); draws.push(draw) })
    })
    const renderDraws = displayed.renderDraws.filter(draw => beforeKeys.has(draw.geometryKey))
      .concat(this.renderDraws.filter(draw => afterKeys.has(draw.geometryKey)))
    const coverage = displayed.geometryCoverageDraws || []
    if (!plan.mixed || !plan.proposed || selected.size !== plan.proposed.size ||
        Array.from(selected).some(index => !plan.proposed.has(index))) {
      const surfaceDraws = draws.concat(coverage)
      const resources = new Map(surfaceDraws.map(draw => [draw.resourceId,
        current.meshResources.get(draw.resourceId) || displayed.current.meshResources.get(draw.resourceId)]))
      plan.mixed = Object.assign({}, current, {draws: surfaceDraws, meshResources: resources})
    }
    plan.proposed = selected
    return {current: plan.mixed, renderDraws, coverageDraws: [], geometryCoverageDraws: coverage,
      useGeometryCoverage: false, quality: this.pendingQualityStats, replacement: plan}
  }

  notifyPresented() {
    if (this.heldCandidate || !this.current || !this.current.meshResources ||
        !this.displaySurface || this.displaySurface.current !== this.current ||
        this.submittedSequence !== this.current.frame.sequence ||
        !this.currentGeometryReady() ||
        this.presentedSequence === this.current.frame.sequence) return
    if (!this.handoff.submit(this.current.frame.sequence)) return
    this.presentedSequence = this.current.frame.sequence
    if (typeof this.options.onPresented === 'function') {
      this.options.onPresented(this.presentedSequence)
    }
  }

  imageryPlanningOptions() {
    return { descriptor: this.options.textureDescriptor,
      targetPixelError: this.options.imageryPixelError || 1.25,
      maximumSubdivisionLevels: this.options.maximumImagerySubdivisionLevels,
      maximumDraws: this.options.maximumImageryDraws,
      maximumTextures: this.textures.targetCapacity(),
      maximumPartitionBytes: Math.floor((this.options.partitionCacheBytes ||
        this.options.geometryCacheBytes || 16 * 1024 * 1024) / 3),
      admissionRevision: this.partitionAdmissionRevision || 0,
      terrainBound: this.terrainBoundImagery,
      devicePixelRatio: this.options.devicePixelRatio || 1 }
  }

  setImageryPlan(sequence, plan, measurements) {
    if (!this.current || this.current.frame.sequence !== sequence) return false
    const targets = this.current.draws.filter(draw => !(draw.flags & DRAW_FLAG_COVERAGE))
    const targetIds = new Set(targets.map(draw => draw.resourceId))
    const resources = new Map(targets.map(draw => [draw.geometryKey, draw]))
    const previous = this.current.imageryPlan
    const sameView = previous && this.plannedCameraVersion === this.cameraVersion &&
      plan.quality.cameraCurrent !== false
    const retain = sameView && !previous.quality.provisional
    if (sameView && this.current.workerMeasurements) {
      const combined = new Map(this.current.workerMeasurements)
      measurements.forEach(m => combined.set(m.resourceId,m))
      measurements = Array.from(combined.values()).filter(m => targetIds.has(m.resourceId))
    }
    const stable = new Map()
    if (retain) previous.draws.forEach(draw => {
      // Measurement previews describe provisional demand. Do not replace an
      // already planned immutable surface with another root/upper-bound cut on
      // each terrain publication; that repeatedly cancels useful downloads.
      if (!resources.has(draw.geometryKey) || draw.imageryPixelError === undefined) return
      if (!stable.has(draw.geometryKey)) stable.set(draw.geometryKey, [])
      stable.get(draw.geometryKey).push(draw)
    })
    let candidates = plan.draws
    const retainedIds = new Set()
    if (stable.size) {
      const incoming = new Set(candidates.map(draw => draw.geometryKey))
      const invisible = new Set(measurements.filter(m => !m.visible).map(m => m.resourceId))
      const preview = plan.quality.measurementPending === true
      candidates = candidates.filter(draw => !preview || !stable.has(draw.geometryKey))
      stable.forEach((items, key) => {
        if ((preview || !incoming.has(key)) && !invisible.has(items[0].resourceId)) {
          candidates = candidates.concat(items)
          items.forEach(draw => retainedIds.add(draw.resourceId))
        }
      })
    }
    const currentMeasurements = this.current.workerMeasurements || new Map()
    measurements = measurements.filter(m => !retainedIds.has(m.resourceId)).concat(
      Array.from(retainedIds).filter(id => currentMeasurements.has(id)).map(id => currentMeasurements.get(id)))
    const measuredIds = new Set(measurements.map(m => m.resourceId))
    const invisibleIds = new Set(measurements.filter(m => m.visible === false).map(m => m.resourceId))
    const planned = new Set()
    const draws = candidates.filter(draw => resources.has(draw.geometryKey)).map(draw => {
      planned.add(draw.geometryKey)
      return draw
    })
    targets.forEach(draw => {
      if (planned.has(draw.geometryKey)) return
      draws.push(this.rootImageryDraw(draw))
    })
    // A demand cut is not a receipt for its measurement deltas. A new model
    // or dropped old-view result may leave holes at the consumer. Keep planning
    // pending so the Worker's completed snapshot can replay its measurements;
    // unknown preview error must never become a settled precision limitation.
    this.current.imageryPlan = Object.assign({}, plan, {draws,
      quality: Object.assign({}, plan.quality, {
        planningComplete: plan.quality.planningComplete !== false && !retainedIds.size && targets.every(draw =>
          this.options.workerPlanning
            ? measuredIds.has(draw.resourceId) && (planned.has(draw.geometryKey) || invisibleIds.has(draw.resourceId))
            : planned.has(draw.geometryKey) || measuredIds.has(draw.resourceId))})})
    this.current.workerMeasurements = new Map(measurements.filter(m =>
      targetIds.has(m.resourceId)).map(m => [m.resourceId, m]))
    this.current.planningSignature = JSON.stringify(Object.assign({}, this.imageryPlanningOptions(), {admissionRevision: undefined}))
    this.rebuildImageryDraws()
    this.requestRender()
    return true
  }

  resetWorker() {
    this.heldCandidate = null
    this.clearReplacement()
    this.handoff.clear()
    this.current = null
    this.presentedSequence = null
    this.clearGeometryUploads()
    this.partitionGeneration += 1
    this.clearPartitionWork()
    this.measurements.clear()
    this.updateGeometryPins()
  }

  holdCandidate(sequence) {
    const display = this.displaySurface
    if (this.heldCandidate || this.paused || this.contextLost || !this.current ||
        this.current.frame.sequence !== sequence || !display ||
        this.lastSubmittedSurface !== display.current) return null
    const token = {current: this.current, draws: display.current.draws, surface: display}
    this.heldCandidate = token
    this.clearReplacement()
    return token
  }

  releaseCandidate(token, discarded = false) {
    if (this.heldCandidate !== token) return
    this.heldCandidate = null
    if (discarded) {
      // Publication can fail after CPU owners discard the old candidate. Only
      // the acknowledged mixed display may survive that transaction, including
      // context restoration. Never resume uploads/promotions of its remainder.
      const surface = token.surface
      this.current = Object.assign({}, surface.current, {frame: this.current.frame,
        updateState: null, selectionCurrent: false, imageryPlan: {
          draws: surface.renderDraws, levels: this.imageryLevels,
          quality: Object.assign({}, surface.quality, {planningComplete: false})}})
      this.handoff.clear()
      this.partitionGeneration += 1
      this.clearPartitionWork()
      this.enqueueGeometry(this.current.draws)
      this.updateGeometryPins()
      this.rebuildImageryDraws()
    }
    this.requestRender()
  }

  setMeshFrame(frame, draws, meshResources, indices, updateState, imageryPlan, measurements, presentation) {
    invariant(frame && Array.isArray(draws) && meshResources instanceof Map && indices,
      'Renderer mesh frame is incomplete')
    this.heldCandidate = null
    this.clearReplacement()
    this.handoff.prepare(frame.sequence)
    const selectionFrame = frame
    const selectionCurrent = !presentation || presentation.selectionCurrent
    const replacementPlan = presentation && presentation.replacementPlan
    const outputs = presentation && presentation.outputs
    if (presentation) frame = Object.assign({}, frame, presentation.camera)
    const previous = this.current
    const sameCamera = previous && frame.projectionView.every((v, i) =>
      v === previous.frame.projectionView[i]) && frame.cameraPosition.every((v, i) =>
      v === previous.frame.cameraPosition[i])
    const sameWorker = previous && previous.updateState && updateState &&
      previous.updateState.workerGeneration === updateState.workerGeneration
    const sameGeometry = sameWorker && previous.updateState.modelRevision === updateState.modelRevision &&
      previous.draws.length === draws.length &&
      previous.draws.every((draw, i) => draw.resourceId === draws[i].resourceId && draw.flags === draws[i].flags)
    const planningSignature = JSON.stringify(Object.assign({}, this.imageryPlanningOptions(), {admissionRevision: undefined}))
    const retainPlan = !imageryPlan && sameCamera && sameWorker && previous.imageryPlan &&
      !previous.imageryPlan.quality.provisional &&
      this.plannedCameraVersion === this.cameraVersion &&
      previous.planningSignature === planningSignature
    if (sameCamera && sameGeometry && this.plannedCameraVersion === this.cameraVersion &&
        previous.planningSignature === planningSignature) {
      this.enqueueGeometry(draws, outputs)
      this.updateGeometryPins()
      previous.frame = frame
      previous.selectionFrame = selectionFrame
      previous.selectionCurrent = selectionCurrent
      previous.updateState = updateState
      previous.replacementPlan = replacementPlan
      // Mesh identity does not imply imagery identity. A background planner can
      // finish refinement on this same cut while terrain I/O is stalled.
      const samePlan = imageryPlan === previous.imageryPlan || (imageryPlan &&
        previous.imageryPlan && imageryPlan.revision !== undefined &&
        imageryPlan.revision === previous.imageryPlan.revision)
      if (imageryPlan && !samePlan) {
        this.setImageryPlan(frame.sequence, imageryPlan, measurements || [])
      }
      this.requestRender()
      return
    }
    const knownMeasurements = sameCamera && sameWorker && this.plannedCameraVersion === this.cameraVersion
      ? new Map(previous.workerMeasurements || []) : new Map()
    ;(measurements || []).forEach(m => knownMeasurements.set(m.resourceId, m))
    const currentIds = new Set(draws.map(draw => draw.resourceId))
    for(const id of knownMeasurements.keys()) if(!currentIds.has(id)) knownMeasurements.delete(id)
    this.cameraVersion += 1
    this.current = { frame, selectionFrame, selectionCurrent, draws, meshResources, indices, updateState, imageryPlan, planningSignature,
      replacementPlan, workerMeasurements: knownMeasurements }
    let startedAt = monotonicNow()
    this.enqueueGeometry(draws, outputs)
    this.updateGeometryPins()
    recordTiming(this.performanceStats.geometryPrepare, monotonicNow() - startedAt)
    startedAt = monotonicNow()
    if (retainPlan) {
      // Keep same-camera downloads alive through terrain publications. Filter
      // the cut by immutable resources; new models still need measurement.
      this.setImageryPlan(frame.sequence, previous.imageryPlan,
        Array.from((previous.workerMeasurements || new Map()).values()))
    } else this.rebuildImageryDraws()
    recordTiming(this.performanceStats.imageryRebuild, monotonicNow() - startedAt)
    this.requestRender()
  }

  setCameraFrame(snapshot) {
    invariant(this.current && snapshot && snapshot.cameraPosition &&
      snapshot.projectionView, 'Renderer camera snapshot is incomplete')
    this.cameraVersion += 1
    this.current.selectionCurrent = false
    this.measurements.clear()
    this.current.frame = Object.assign({}, this.current.frame, {
      cameraPosition: snapshot.cameraPosition.slice(),
      projectionView: new Float64Array(snapshot.projectionView)
    })
    this.projectionContext = surfacePlan.projectionContext(this.current.frame, {
      width: this.canvas.width, height: this.canvas.height,
      devicePixelRatio: this.options.devicePixelRatio || 1
    }, invertMatrix4(this.current.frame.projectionView))
    this.prunePartitionRequests()
    this.requestRender()
  }

  setOverlays(overlays) {
    const value = overlays || {}
    this.overlays = {
      points: Array.isArray(value.points) ? value.points.slice() : [],
      route: value.route || null
    }
    this.requestRender()
  }

  requestRender() {
    this.renderRequested = true
    this.requestRenderCallback()
  }

  render(force = true) {
    if (!this.gl || this.paused || this.checkContextLoss() || !this.current) return null
    if (force) this.renderRequested = true
    const startedAt = monotonicNow()
    if (this.resourceAdmissionDirty) {
      this.resourceAdmissionDirty = false
      this.textures.advance()
    }
    if (this.pendingSubmission) {
      const batch = this.pendingSubmission
      const uploaded = batch.items.length > 0
      try {
        if (!batch.poll()) { this.requestRenderCallback(); return null }
        recordTiming(this.performanceStats.submissionWait, monotonicNow() - batch.startedAt)
        batch.commit()
      } catch (error) {
        batch.cancel(this.checkContextLoss())
        this.onDiagnostic('webgl_allocation_failed', {message: error.message, error: error.glError})
      }
      this.pendingSubmission = null
      if (uploaded) {
        this.ensureCurrentGeometryQueued()
        this.textures.advance()
      }
    }
    if (!this.renderRequested) return null
    this.renderRequested = false
    try {
      if (!this.asyncGpu) this.updateGpuResources()
      const result = this.renderSurface()
      // A frame with no uploads still consumes GPU time. Bound both kinds of
      // work so a later resource fence cannot inherit an unbounded draw queue.
      if (this.asyncGpu && !this.contextLost) this.updateGpuResources(true)
      return result
    } finally { this.recordRender(startedAt) }
  }

  updateGpuResources(drawn = false) {
    const uploadDeadline = monotonicNow() + (this.options.uploadBudgetMs || 6)
    const batch = new GlSubmission(this.gl, elapsed =>
      recordTiming(this.performanceStats.allocationValidation, elapsed),
      new UploadBudget(this.options.uploadBudgetBytes, this.options.uploadBudgetObjects))
    this.uploadBatch = batch
    let uploaded = false
    try {
      const stages = [() => this.stageAuxiliaryResources(), () => !this.heldCandidate && this.processUploads(uploadDeadline),
        () => !this.heldCandidate && this.processPartitionUploads(uploadDeadline), () => this.textures.processUploads(uploadDeadline)]
      const first = this.uploadPhase || 0
      this.uploadPhase = (first + 1) % stages.length
      for (let index = 0; index < stages.length && monotonicNow() < uploadDeadline; ++index) {
        stages[(first + index) % stages.length]()
      }
      uploaded = batch.items.length > 0
      this.lastUploadBudget = Object.assign({}, batch.budget)
      if (this.asyncGpu && batch.defer(drawn)) {
        this.pendingSubmission = batch
        uploaded = false
        this.requestRenderCallback()
      } else batch.commit()
    } catch (error) {
      batch.cancel()
      uploaded = false
      // Failed allocations remain queued, never resident. Retain the display
      // cut; later resource/budget changes may retry the pending candidate.
      this.onDiagnostic('webgl_allocation_failed', {message: error.message, error: error.glError})
    } finally { this.uploadBatch = null }
    this.ensureCurrentGeometryQueued()
    if (uploaded) this.textures.advance()
  }

  stageAuxiliaryResources() {
    const gl = this.gl, indices = this.current.indices
    if (indices !== this.uploadedIndices && (!this.preparedIndices || this.preparedIndices.source !== indices)) {
      this.stageResources('indices', {bytes: indices.byteLength, objects: 1}, resources => resources.buffer(gl.ELEMENT_ARRAY_BUFFER, indices), buffer => {
        if (!this.current || this.current.indices !== indices) return false
        if (this.preparedIndices) gl.deleteBuffer(this.preparedIndices.buffer)
        this.preparedIndices = {source: indices, buffer}
      })
    }
    if (this.atmosphereProgram && this.uploadedAtmosphere !== this.atmosphere) {
      const value = this.atmosphere
      this.createAtmosphereTexture(value, texture => {
        if (value !== this.atmosphere) return false
        gl.deleteTexture(this.atmosphereTexture)
        this.atmosphereTexture = texture; this.uploadedAtmosphere = value
      })
    }
    this.prepareOverlays(this.current.frame.cameraPosition)
  }

  renderSurface() {
    if (this.checkContextLoss()) return this.drawStats
    const gl = this.gl
    const current = this.current
    this.promoteCurrentSurfaceIfReady()
    const surface = this.localReplacementSurface()
    const viewFrame = current.frame
    const relative = common.rowMajorToWebGlMatrix(
      common.relativeProjectionView(viewFrame.projectionView,
        viewFrame.cameraPosition))
    const stencil = typeof gl.stencilFunc === 'function'
    if (stencil) { gl.stencilMask(255); gl.clearStencil(0) }
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | (stencil ? gl.STENCIL_BUFFER_BIT : 0))
    this.renderAtmosphere(relative, viewFrame.cameraPosition)
    if (!surface) {
      this.submitDraws(null)
      this.drawStats = { submitted: 0, queued: this.uploadQueue.length }
      return this.drawStats
    }
    gl.useProgram(this.program)
    gl.uniformMatrix4fv(this.uniforms.projectionView, false, relative)
    gl.uniform1i(this.uniforms.texture, 0)
    gl.uniform1i(this.uniforms.oldTexture, 1)
    gl.uniform1f(this.uniforms.renderMode, this.mode === 'height' ? 1 : 0)
    gl.uniform2f(this.uniforms.heightRange,
      this.heightRange[0], this.heightRange[1])
    const altitude = Math.max(0,
      Math.hypot.apply(null, viewFrame.cameraPosition) - this.planetRadius)
    const fogDensity = this.atmosphereEnabled && this.atmosphere.fogEnabled
      ? this.atmosphere.seaLevelFogDensity *
        this.atmosphere.fogDensityMultiplier * Math.exp(-altitude / 8000)
      : 0
    gl.uniform1f(this.uniforms.fogDensity, fogDensity)
    gl.uniform3f(this.uniforms.fogColor,
      this.atmosphere.fogColor[0], this.atmosphere.fogColor[1],
      this.atmosphere.fogColor[2])
    gl.activeTexture(gl.TEXTURE0)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer)
    this.textures.beginFrame()
    this.presentation.beginFrame(this.options.textureClock ? this.options.textureClock() : monotonicNow())
    const textureStatsBeforeRender = this.textures.stats()
    const targetTexturesReady = surface.current === current &&
      textureStatsBeforeRender.targetMissing === 0
    const targetTerrainDraws = this.mode === 'texture'
      ? this.presentationDraws(surface.renderDraws)
      : surface.current.draws.filter((draw) =>
        (draw.flags & DRAW_FLAG_COVERAGE) === 0)
    const previewCoverage = surface.useGeometryCoverage || targetTerrainDraws.coveragePending ||
      this.options.workerPlanning && !this.terrainBoundImagery &&
        (!current.imageryPlan || current.imageryPlan.quality.planningComplete === false) ||
      !this.currentSelectionReady() || (!surface.useGeometryCoverage &&
      (this.plannedCameraVersion !== this.cameraVersion || surface.current !== current))
    const geometryCoverageDraws = surface.useGeometryCoverage || previewCoverage
      ? (surface.geometryCoverageDraws || []) : []
    const imageryCoverageDraws = this.mode === 'texture' &&
      !targetTexturesReady ? (surface.coverageDraws || []) : []
    let submitted = 0
    const submittedDraws = []
    const terrainDraws = targetTerrainDraws.concat(geometryCoverageDraws)
      .filter(draw => this.terrainBoundImagery || this.measureDraw(draw).visible)
    if (previewCoverage && stencil) {
      gl.enable(gl.STENCIL_TEST)
      gl.stencilFunc(gl.ALWAYS, 1, 255)
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
    }
    let geometryCoverageDrawCount = 0
    const imageryCoverageDrawCount = imageryCoverageDraws.length
    const nextPresentedTextures = new Map()
    let maximumResolvedError = 0
    let fallbackCount = 0
    let missingCount = 0
    let minimumResolvedLevel = Number.POSITIVE_INFINITY
    let maximumResolvedLevel = Number.NEGATIVE_INFINITY
    for (let index = 0; index < terrainDraws.length; ++index) {
      const draw = terrainDraws[index]
      if (previewCoverage && stencil && (draw.flags & DRAW_FLAG_COVERAGE)) {
        // Fill only newly exposed pixels. A coarse root must never overwrite
        // detailed terrain or create z-fighting during camera-only motion.
        gl.stencilFunc(gl.EQUAL, 0, 255)
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
      }
      const geometry = this.geometry.get(draw.geometryKey)
      if (!geometry || !geometry.positionBuffer || !geometry.uvBuffer) {
        continue
      }
      const part = this.mode === 'texture' && draw.imageryClipCell
        ? this.partitionForDraw(geometry, draw) : null
      if (part && part.vertexCount === 0 && part.indexCount === 0) continue
      gl.bindBuffer(gl.ARRAY_BUFFER, geometry.positionBuffer)
      gl.enableVertexAttribArray(this.attributes.position)
      gl.vertexAttribPointer(this.attributes.position, 3, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, geometry.uvBuffer)
      gl.enableVertexAttribArray(this.attributes.uv)
      gl.vertexAttribPointer(this.attributes.uv, 2, gl.FLOAT, false, 0, 0)
      gl.uniform3f(this.uniforms.origin,
        draw.origin[0] - viewFrame.cameraPosition[0],
        draw.origin[1] - viewFrame.cameraPosition[1],
        draw.origin[2] - viewFrame.cameraPosition[2])
      gl.uniform1f(this.uniforms.heightOrigin, draw.origin[2])
      gl.uniform2f(this.uniforms.cellUvScale,
        draw.imageryCellScale || 1, draw.imageryCellScale || 1)
      gl.uniform2f(this.uniforms.cellUvOffset,
        draw.imageryCellOffsetX || 0, draw.imageryCellOffsetY || 0)
      gl.uniform1f(this.uniforms.clipCell,
        0)
      const candidate = draw.imageryHandover && this.textures.binding(draw.texture, draw.imageryTarget) ||
        this.textures.get(draw.imageryTarget &&
        textureTileContains(draw.imageryTarget, draw.texture) ? draw.imageryTarget : draw.texture, false)
      let binding = candidate.resolvedTile ? this.textures.binding(draw.texture, candidate.resolvedTile) : candidate
      let oldBinding = binding, alpha = 1
      if (binding.resolvedTile && !(draw.flags & DRAW_FLAG_COVERAGE)) {
        const state = this.presentation.resolve(draw.texture, binding.resolvedTile,
          tile => this.textures.gpuReady(tileKey(tile)),
          !this.presentationReady || this.presentationReady.get(
            this.presentation.group(draw.texture, binding.resolvedTile)) !== false)
        binding = this.textures.binding(draw.texture, state.b)
        oldBinding = this.textures.binding(draw.texture, state.a)
        alpha = state.alpha
        // Pin both ends even at alpha=0; the next upload pass may evict others.
        nextPresentedTextures.set(tileKey(state.a), state.a)
        nextPresentedTextures.set(tileKey(state.b), state.b)
      }
      const requested = draw.imageryTarget || draw.texture
      const usage = binding.resolvedLevel < 0 ? 'missing' :
        Math.min(binding.resolvedLevel, oldBinding.resolvedLevel) < requested.level ? 'fallback' : 'exact'
      this.textures.frameUsage[usage] += 1
      gl.uniform2f(this.uniforms.oldUvScale, oldBinding.scale, oldBinding.scale)
      gl.uniform2f(this.uniforms.oldUvOffset, oldBinding.offsetX, oldBinding.offsetY)
      gl.uniform1f(this.uniforms.textureMix, alpha)
      gl.uniform2f(this.uniforms.uvScale, binding.scale, binding.scale)
      gl.uniform2f(this.uniforms.uvOffset,
        binding.offsetX, binding.offsetY)
      gl.uniform1f(this.uniforms.debugMode,
        this.debugOptions.textureState ? 1 : 0)
      gl.uniform1f(this.uniforms.textureState,
        binding.kind === 'exact' ? 0 : (binding.kind === 'fallback' ? 1 : 2))
      if (binding.kind === 'fallback') fallbackCount += 1
      if (binding.kind === 'missing') missingCount += 1
      if (binding.resolvedLevel >= 0) {
        minimumResolvedLevel = Math.min(minimumResolvedLevel,
          Math.min(binding.resolvedLevel, oldBinding.resolvedLevel))
        maximumResolvedLevel = Math.max(maximumResolvedLevel,
          binding.resolvedLevel, oldBinding.resolvedLevel)
        maximumResolvedError = Math.max(maximumResolvedError,
          this.measureTextureDraw(draw, Math.min(binding.resolvedLevel, oldBinding.resolvedLevel)))
        if (binding.resolvedTile) nextPresentedTextures.set(
          tileKey(binding.resolvedTile), binding.resolvedTile)
      } else {
        maximumResolvedError = Number.POSITIVE_INFINITY
      }
      gl.activeTexture(gl.TEXTURE0 + 1)
      gl.bindTexture(gl.TEXTURE_2D, oldBinding.texture)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, binding.texture)
      if (part) {
        if (part.indexCount) {
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, part.indexBuffer)
          gl.drawElements(gl.TRIANGLES, part.indexCount, gl.UNSIGNED_SHORT, 0)
        }
        if (part.vertexCount) {
          gl.bindBuffer(gl.ARRAY_BUFFER, part.positionBuffer)
          gl.vertexAttribPointer(this.attributes.position, 3, gl.FLOAT, false, 0, 0)
          gl.bindBuffer(gl.ARRAY_BUFFER, part.uvBuffer)
          gl.vertexAttribPointer(this.attributes.uv, 2, gl.FLOAT, false, 0, 0)
          gl.drawArrays(gl.TRIANGLES, 0, part.vertexCount)
        }
      } else {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer)
        gl.drawElements(gl.TRIANGLE_STRIP, draw.indexCount, gl.UNSIGNED_SHORT, draw.firstIndex * 2)
      }
      submitted += 1
      submittedDraws.push([draw, Boolean(part)])
      if (draw.flags & DRAW_FLAG_COVERAGE) geometryCoverageDrawCount += 1
    }
    if (previewCoverage && stencil) gl.disable(gl.STENCIL_TEST)
    const terrainSubmitted = submitted
    submitted += this.renderOverlays(relative, viewFrame.cameraPosition)
    // A submission receipt records issued commands, not GPU completion. WebGL
    // retains resources referenced by queued commands after delete*. Context
    // loss and explicit debug validation must not publish the proposed cut.
    const lost = this.checkContextLoss()
    const error = !lost && this.debugOptions.webglErrors ? gl.getError() : gl.NO_ERROR
    if (lost || error !== gl.NO_ERROR) {
      if (!lost) this.onDiagnostic('webgl_error', { error })
      this.drawStats = { submitted: 0, queued: this.uploadQueue.length }
      return this.drawStats
    }
    this.submitDraws(renderedSurface(this.renderedSurface, surface.current, submittedDraws,
      Boolean(previewCoverage && stencil)))
    this.presentedCameraVersion = this.cameraVersion
    const changedPresentation = nextPresentedTextures.size !== this.presentedTextures.size ||
      Array.from(nextPresentedTextures.keys()).some(key => !this.presentedTextures.has(key))
    if (this.restoringPresentation) {
      const restored = Array.from(this.presentedTextures.keys()).every(key => this.textures.gpuReady(key)) &&
        !this.partitionActive && !this.partitionQueue.length && !this.partitionUploads.length
      if (restored) this.restoringPresentation = false
      else this.presentedTextures.forEach((tile, key) => nextPresentedTextures.set(key, tile))
    }
    this.presentation.endFrame()
    if (this.presentation.active) this.requestRender()
    this.presentedTextures = nextPresentedTextures
    if (changedPresentation) {
      this.textures.sync(this.geometryCoverageDraws.concat(this.renderDraws),
        Array.from(nextPresentedTextures.values()).map(texture => ({ texture })),
        Boolean(this.plannedCameraVersion === this.cameraVersion &&
          this.current.imageryPlan && this.current.imageryPlan.quality.coarsening))
    }
    const coverageSubmitted = geometryCoverageDrawCount
    if (coverageSubmitted > 0) {
      maximumResolvedError = Number.POSITIVE_INFINITY
    }
    this.drawStats = { submitted, queued: this.uploadQueue.length }
    this.qualityStats = Object.assign({}, surface.quality, {
      transitioningCells: this.presentation.active,
      resolvedMaxPixelError: maximumResolvedError,
      renderedDrawCount: terrainSubmitted,
      meetsTarget: Number.isFinite(maximumResolvedError) && maximumResolvedError <=
        surface.quality.targetPixelError * 1.001,
      limitedByGeometryBudget: this.partitionBudgetLimited,
      coverageSubmitted,
      geometryCoverageSubmitted: geometryCoverageDrawCount,
      imageryCoverageSubmitted: imageryCoverageDrawCount,
      fallbackCount,
      missingCount,
      resolvedLevelMinimum: Number.isFinite(minimumResolvedLevel)
        ? minimumResolvedLevel : null,
      resolvedLevelMaximum: Number.isFinite(maximumResolvedLevel)
        ? maximumResolvedLevel : null
    })
    if (terrainSubmitted > 0) {
      if (surface.replacement) {
        surface.replacement.committed = surface.replacement.proposed
        // The mixed cut now owns display. Retire the replaced GPU pins and
        // report its retained resources to the CPU/native owners. This frees
        // admission for the next independent group without increasing capacity.
        this.displaySurface = surface
        this.updateGeometryPins()
      }
      if (this.lastSubmittedSurface !== surface.current) {
        this.lastSubmittedSurface = surface.current
        if (this.options.onSurfaceSubmitted) {
          this.options.onSurfaceSubmitted(surface.current, Boolean(surface.replacement))
        }
      }
      if (!surface.replacement) this.submittedSequence = surface.current.frame.sequence
      this.notifyPresented()
    }
    return this.drawStats
  }

  submitDraws(surface) {
    if (this.renderedSurface === surface) return
    this.renderedSurface = surface
    this.updateMeshHolds()
    if (this.options.onDrawsSubmitted) this.options.onDrawsSubmitted(surface)
  }

  recordRender(startedAt) {
    const now = monotonicNow()
    recordTiming(this.performanceStats.render, now - startedAt)
    if (this.performanceStats.lastFrameAt > 0) {
      const interval = now - this.performanceStats.lastFrameAt
      if (interval > 0 && interval <= 250) {
        const previous = this.performanceStats.frameIntervalMs
        this.performanceStats.frameIntervalMs = previous > 0
          ? previous * 0.85 + interval * 0.15 : interval
        this.performanceStats.framesPerSecond =
          1000 / this.performanceStats.frameIntervalMs
      } else if (interval > 250) {
        this.performanceStats.frameIntervalMs = 0
        this.performanceStats.framesPerSecond = 0
      }
    }
    this.performanceStats.lastFrameAt = now
  }

  renderAtmosphere(projectionView, cameraPosition) {
    if (!this.atmosphereEnabled || !this.atmosphereProgram ||
      !this.atmosphereBuffer || !this.atmosphereTexture) {
      return
    }
    const gl = this.gl
    const inverse = invertMatrix4(projectionView)
    const up = normalized(cameraPosition)
    let east = normalized([up[2], 0, -up[0]])
    if (Math.hypot(east[0], east[1], east[2]) < 0.5) {
      east = [1, 0, 0]
    }
    const north = normalized(cross(up, east))
    gl.disable(gl.DEPTH_TEST)
    gl.depthMask(false)
    gl.useProgram(this.atmosphereProgram)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.atmosphereBuffer)
    gl.enableVertexAttribArray(this.atmosphereAttributes.clipPosition)
    gl.vertexAttribPointer(this.atmosphereAttributes.clipPosition,
      2, gl.FLOAT, false, 0, 0)
    gl.uniformMatrix4fv(
      this.atmosphereUniforms.inverseProjectionView, false, inverse)
    gl.uniform3f(this.atmosphereUniforms.cameraScaled,
      cameraPosition[0] / this.planetRadius,
      cameraPosition[1] / this.planetRadius,
      cameraPosition[2] / this.planetRadius)
    gl.uniform3f(this.atmosphereUniforms.east, east[0], east[1], east[2])
    gl.uniform3f(this.atmosphereUniforms.north,
      north[0], north[1], north[2])
    gl.uniform3f(this.atmosphereUniforms.up, up[0], up[1], up[2])
    gl.uniform3f(this.atmosphereUniforms.sunDirection,
      this.atmosphere.sunDirection[0], this.atmosphere.sunDirection[1],
      this.atmosphere.sunDirection[2])
    gl.uniform1f(this.atmosphereUniforms.sunVisible,
      this.atmosphere.sunVisible ? 1 : 0)
    gl.uniform1i(this.atmosphereUniforms.skyTexture, 0)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.atmosphereTexture)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.depthMask(true)
    gl.enable(gl.DEPTH_TEST)
  }

  prepareOverlays(cameraPosition) {
    const gl = this.gl
    if (!this.overlays || (!this.overlays.points.length &&
      !(this.overlays.route && this.overlays.route.worlds.length))) {
      return
    }
    const route = this.overlays.route
    const routeCount = route && route.worlds.length >= 2 ? route.worlds.length : 0
    if (!this.overlayData || this.overlayData.source !== this.overlays ||
        cameraPosition.some((value, i) => value !== this.overlayData.camera[i])) {
      const worlds = (routeCount ? route.worlds : []).concat(this.overlays.points.map(point => point.world))
      const values = new Float32Array(worlds.length * 3)
      worlds.forEach((world, index) => {
        for (let axis = 0; axis < 3; ++axis) values[index * 3 + axis] = world[axis] - cameraPosition[axis]
      })
      const source = this.overlays, camera = Array.from(cameraPosition)
      try {
        this.stageResources('overlays', {bytes: values.byteLength, objects: 1}, resources => resources.buffer(gl.ARRAY_BUFFER, values), next => {
          if (this.overlays !== source) return false
          if (this.overlayBuffer) gl.deleteBuffer(this.overlayBuffer)
          this.overlayBuffer = next
          this.overlayData = {source, camera}
        })
      } catch (error) {
        this.onDiagnostic('webgl_allocation_failed', {message: error.message, error: error.glError})
      }
    }
  }

  renderOverlays(projectionView, cameraPosition) {
    if (!this.overlayData || this.overlayData.source !== this.overlays) return 0
    const gl = this.gl, route = this.overlays.route
    const routeCount = route && route.worlds.length >= 2 ? route.worlds.length : 0
    gl.useProgram(this.overlayProgram)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.uniformMatrix4fv(this.overlayUniforms.projectionView, false,
      projectionView)
    gl.uniform3f(this.overlayUniforms.origin, ...this.overlayData.camera.map((value, axis) => value - cameraPosition[axis]))
    gl.bindBuffer(gl.ARRAY_BUFFER, this.overlayBuffer)
    gl.enableVertexAttribArray(this.overlayAttributes.position)
    gl.vertexAttribPointer(this.overlayAttributes.position, 3, gl.FLOAT,
      false, 0, 0)
    let submitted = 0
    if (routeCount) {
      const color = colorComponents(route.color, route.opacity)
      gl.uniform1f(this.overlayUniforms.pointSize, 1)
      gl.uniform4f(this.overlayUniforms.color,
        color[0], color[1], color[2], color[3])
      gl.lineWidth(common.clamp(route.widthPixels || 1, 1, 8))
      gl.drawArrays(gl.LINE_STRIP, 0, route.worlds.length)
      submitted += 1
    }
    if (this.overlays.points.length) {
      gl.uniform1f(this.overlayUniforms.pointSize, 12)
      gl.uniform4f(this.overlayUniforms.color, 0.1, 0.85, 0.95, 1)
      gl.drawArrays(gl.POINTS, routeCount, this.overlays.points.length)
      submitted += 1
    }
    gl.disable(gl.BLEND)
    gl.useProgram(this.program)
    return submitted
  }

  reserveMeshOutputs(packet, producerBytes) {
    if (this.destroyed || this.paused || this.contextLost) return null
    const generation = this.partitionGeneration
    const outputs = this.geometry.reserveBatch(new Map(packet.draws.map(draw =>
      [geometryKey(draw), draw.vertexCount * 20])), producerBytes, 'mesh-transfer')
    if (!outputs) return null
    const valid = outputs.valid
    outputs.valid = () => !this.destroyed && !this.contextLost &&
      generation === this.partitionGeneration && valid()
    return outputs
  }

  enqueueGeometry(draws, outputs) {
    const wanted = new Set()
    const queued = new Map(this.uploadQueue.map(item => [item.key, item]))
    const additions = []
    for (let index = 0; index < draws.length; ++index) {
      const draw = draws[index]
      const key = geometryKey(draw)
      draw.geometryKey = key
      wanted.add(key)
      const reservation = outputs && outputs.take(key)
      if (queued.has(key) && reservation) queued.get(key).reservation = reservation
      if (this.geometry.has(key) || queued.has(key) || this.geometry.reservations.has(key) && !reservation) {
        if (reservation && !queued.has(key)) reservation.cancel()
        continue
      }
      const resource = this.current.meshResources.get(draw.resourceId)
      invariant(resource, 'Mesh resource is unavailable')
      const localPositions = resource.positions, localUv = resource.textureUv
      const model = resource.model || surfacePlan.prepareSurface(localPositions, localUv,
        this.current.indices, draw.firstIndex, draw.indexCount)
      const item = { key, resourceId: draw.resourceId, resource, positions: localPositions, uv: localUv, model, reservation }
      additions.push(item)
      queued.set(key, item)
    }
    this.uploadQueue = this.uploadQueue.filter(item => {
      if (wanted.has(item.key)) return true
      if (item.reservation) item.reservation.cancel()
      item.releaseMesh()
      return false
    })
    additions.forEach(item => { item.releaseMesh = holdMeshes([item.resource]) })
    this.uploadQueue.push(...additions)
  }

  clearGeometryUploads() {
    this.uploadQueue.forEach(item => {
      if (item.reservation) item.reservation.cancel()
      item.releaseMesh()
    })
    this.uploadQueue = []
  }

  processUploads(uploadDeadline) {
    this.geometryBudgetLimited = false
    const deadline = uploadDeadline === undefined
      ? monotonicNow() + (this.options.uploadBudgetMs || 6) : uploadDeadline
    while (this.uploadQueue.length && monotonicNow() <= deadline) {
      const item = this.uploadQueue.shift()
      if (this.geometry.has(item.key)) {
        if (item.reservation) item.reservation.cancel()
        item.releaseMesh()
        continue
      }
      const bytes = item.positions.byteLength + item.uv.byteLength
      const work = this.uploadBatch && this.uploadBatch.budget
      if (work && !work.fits(bytes, 2)) {
        ++work.deferred
        this.uploadQueue.unshift(item)
        break
      }
      const reservation = item.reservation && item.reservation.valid() ? item.reservation
        : this.geometry.reserve(item.key, bytes)
      if (!reservation) {
        this.uploadQueue.unshift(item)
        this.geometryBudgetLimited = true
        break
      }
      item.reservation = reservation
      const gl = this.gl
      const asset = {
        key: item.key,
        resource: item.resource,
        releaseMesh: item.releaseMesh,
        positionBuffer: null,
        uvBuffer: null,
        positions: item.positions,
        uv: item.uv,
        model: item.model,
        resourceId: item.resourceId || null,
        partitions: new Map()
      }
      const accepted = this.stageResources('geometry', {bytes, objects: 2}, resources => ({
          positionBuffer: resources.buffer(gl.ARRAY_BUFFER, item.positions),
          uvBuffer: resources.buffer(gl.ARRAY_BUFFER, item.uv)
        }), buffers => {
        Object.assign(asset, buffers)
        asset.releaseMesh.ownedBy(reservation.lease)
        const committed = reservation.commit(asset)
        if (committed) this.resourceLedger.available()
        if (!committed) asset.releaseMesh()
        return committed
      }, () => {
        asset.releaseMesh.ownedBy(null)
        if (!this.contextLost && !this.destroyed && reservation.valid() && this.currentGeometryKeys().has(item.key)) {
          this.uploadQueue.unshift(item)
        } else { reservation.cancel(); asset.releaseMesh() }
      })
      if (!accepted) break
    }
    if (!this.uploadBatch) this.ensureCurrentGeometryQueued()
    if (this.uploadQueue.length && !this.geometryBudgetLimited) {
      this.requestRender()
    }
  }

  uploadIndexBuffer(indices) {
    if (!this.gl) {
      return
    }
    if (indices === this.uploadedIndices) return
    const next = this.preparedIndices && this.preparedIndices.source === indices ? this.preparedIndices.buffer :
      this.allocateResources('indices', resources => resources.buffer(this.gl.ELEMENT_ARRAY_BUFFER, indices))
    this.preparedIndices = null
    if (this.indexBuffer) this.gl.deleteBuffer(this.indexBuffer)
    this.indexBuffer = next
    this.uploadedIndices = indices
  }

  createFallbackTexture() {
    const gl = this.gl
    return this.allocateResources('fallback texture', resources => resources.texture(() => {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA,
        gl.UNSIGNED_BYTE, new Uint8Array([25, 68, 98, 255]))
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    }))
  }

  createAtmosphereTexture(atmosphere = this.atmosphere, publish) {
    const gl = this.gl
    const build = resources => resources.texture(() => {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA,
        atmosphere.width, atmosphere.height, 0, gl.RGBA,
        gl.UNSIGNED_BYTE, atmosphere.rgba)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    }, atmosphere.rgba.byteLength)
    return publish ? this.stageResources('atmosphere texture', {bytes: atmosphere.rgba.byteLength, objects: 1}, build, publish) :
      this.allocateResources('atmosphere texture', build)
  }

  uploadTexture(image, width, height, publish, cancel) {
    const gl = this.gl
    return this.stageResources('imagery texture', {bytes: textureByteSize(width, height), objects: 1}, resources => resources.texture(() => {
      this.performanceStats.textureUploads += 1
      // Surface-mesh V=0 is north; preserving the source's top row keeps rows aligned.
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
      const mipmapped = isPowerOfTwo(width) && isPowerOfTwo(height)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER,
        mipmapped ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      if (mipmapped) {
        gl.generateMipmap(gl.TEXTURE_2D)
      }
    }, textureByteSize(width, height)), publish, cancel)
  }

  contextWasLost(event) {
    if (event && typeof event.preventDefault === 'function') {
      event.preventDefault()
    }
    if (this.contextLost) return
    this.contextLost = true
    this.submitDraws(null)
    if (this.pendingSubmission) this.pendingSubmission.cancel(true)
    this.pendingSubmission = null
    this.preparedIndices = null
    this.clearReplacement()
    this.partitionGeneration += 1
    this.clearPartitionWork()
    this.onContextChange({ lost: true })
  }

  contextWasRestored() {
    try {
      // The browser already destroyed these handles. Clearing CPU ownership
      // must not pass handles from the lost generation into the new context.
      this.geometry.clear()
      this.contextLost = false
      this.partitionBudgetLimited = false
      this.geometryBudgetLimited = false
      this.clearGeometryUploads()
      this.displaySurface = null
      // GPU handles are lost, but the pinned image content and presentation
      // history are still valid. Release that history after uploads and the
      // corresponding partitions have been rebuilt and submitted.
      this.restoringPresentation = this.presentedTextures.size > 0
      this.presentedCameraVersion = -1
      this.initialize()
      this.textures.restoreContext()
      if (this.current) {
        this.enqueueGeometry(this.current.draws)
        this.updateGeometryPins()
      }
      this.onContextChange({ lost: false })
      this.requestRender()
    } catch (error) {
      this.contextLost = true
      this.onDiagnostic('webgl_context_restore_failed', {
        message: error.message || String(error)
      })
    }
  }

  disposeGeometry(value) {
    if (value && value.releaseMesh) value.releaseMesh()
    if (!value || !this.gl) {
      return
    }
    this.releasePartitions(value)
    if (value.positionBuffer && !this.contextLost) {
      this.gl.deleteBuffer(value.positionBuffer)
    }
    if (value.uvBuffer && !this.contextLost) {
      this.gl.deleteBuffer(value.uvBuffer)
    }
  }

  destroy() {
    this.heldCandidate = null
    this.destroyed = true
    if (this.releaseMemoryListener) this.releaseMemoryListener()
    if (this.pendingSubmission) this.pendingSubmission.cancel(this.contextLost)
    this.pendingSubmission = null
    if (this.preparedIndices && !this.contextLost) this.gl.deleteBuffer(this.preparedIndices.buffer)
    this.preparedIndices = null
    this.clearReplacement()
    this.lastSubmittedSurface = null
    this.renderedSurface = null
    if (this.presentation) this.presentation.clear()
    this.partitionGeneration += 1
    this.clearPartitionWork()
    this.textures.destroy()
    this.geometry.clear()
    this.meshHolds.forEach(release => release())
    this.meshHolds.clear()
    this.clearGeometryUploads()
    if (this.canvas && typeof this.canvas.removeEventListener === 'function') {
      this.canvas.removeEventListener('webglcontextlost', this.handleContextLost)
      this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored)
    }
    if (this.gl) {
      if (this.indexBuffer) {
        this.gl.deleteBuffer(this.indexBuffer)
      }
      if (this.overlayBuffer) {
        this.gl.deleteBuffer(this.overlayBuffer)
      }
      if (this.atmosphereBuffer) {
        this.gl.deleteBuffer(this.atmosphereBuffer)
      }
      if (this.atmosphereTexture) {
        this.gl.deleteTexture(this.atmosphereTexture)
      }
      if (this.atmosphereProgram) {
        this.gl.deleteProgram(this.atmosphereProgram)
      }
      if (this.fallbackTexture) {
        this.gl.deleteTexture(this.fallbackTexture)
      }
      if (this.program) {
        this.gl.deleteProgram(this.program)
      }
      if (this.overlayProgram) {
        this.gl.deleteProgram(this.overlayProgram)
      }
    }
    this.gl = null
  }

  resetTimings() {
    for (const value of Object.values(this.performanceStats)) {
      if (value instanceof TimingSeries) value.reset()
    }
    this.performanceStats.lastFrameAt = 0
  }

  stats(exactTimings = false) {
    const textureStats = this.textures.stats()
    const targetCoverage = textureStats.targetDesired > 0
      ? textureStats.cachedTarget / textureStats.targetDesired : 1
    const resolvedError = this.qualityStats.resolvedMaxPixelError
    const hasResolvedError = typeof resolvedError === 'number'
    const withinTransitionTolerance = !hasResolvedError ||
      (Number.isFinite(resolvedError) && resolvedError <=
        this.qualityStats.targetPixelError * 2)
    const displayingCurrent = Boolean(this.displaySurface &&
      this.displaySurface.current === this.current)
    const geometryCoverageReady = this.currentGeometryCoverageReady()
    const geometryWorkComplete = this.omittedCurrentGeometryCount() === 0 &&
      this.currentSelectionReady() && this.current.frame.decisionsComplete !== false &&
      !(this.current.frame.requestCount > 0)
    const geometryTargetComplete = geometryWorkComplete &&
      !(this.current.updateState && this.current.updateState.limitedByCapacity)
    const transitionCoverageSubmitted =
      (this.qualityStats.coverageSubmitted || 0) > 0
    const covered = !this.contextLost && this.lastSubmittedSurface === this.current &&
      textureStats.missingRatio === 0 && displayingCurrent &&
      this.currentGeometryReady()
    const resourceStable = !this.presentation.active && textureStats.targetMissing === 0 &&
      textureStats.stagedTiles === 0 && textureStats.frontierTiles === 0 &&
      geometryWorkComplete && this.qualityStats.planningComplete !== false
    const requestIdle = textureStats.active === 0 && textureStats.queued === 0
    const cameraCurrent = this.presentedCameraVersion === this.cameraVersion &&
      this.plannedCameraVersion === this.cameraVersion
    const targetMet = cameraCurrent && hasResolvedError && Number.isFinite(resolvedError) &&
      resolvedError <= this.qualityStats.targetPixelError * 1.001
    const ready = this.currentSelectionReady() && !this.interactionActive && !this.presentation.active && this.qualityStats.planningComplete !== false &&
      covered &&
      geometryTargetComplete &&
      this.currentTargetGeometryReady() &&
      !transitionCoverageSubmitted &&
      targetMet &&
      !textureStats.blockedByFailure &&
      textureStats.state !== 'blocked-capacity' &&
      !textureStats.limitedByCapacity &&
      targetCoverage >= 0.95 &&
      textureStats.fallbackRatio <= 0.05 &&
      (!hasResolvedError || Number.isFinite(resolvedError)) &&
      textureStats.failed === 0
    const settled = ready && resourceStable &&
      textureStats.fallbackRatio === 0
    const state = textureStats.blockedByFailure ? 'degraded'
      : (this.interactionActive ? 'interacting'
        : (textureStats.state === 'blocked-capacity' ? 'blocked-capacity'
          : (ready ? 'ready' : (!covered ? 'loading'
            : (!resourceStable || !cameraCurrent ? 'refining' : 'limited')))))
    const limitationReasons = []
    if (this.current && this.current.updateState && this.current.updateState.limitedByCapacity) limitationReasons.push('terrain-budget')
    if (!targetMet) {
      if (this.qualityStats.limitedByProjection) limitationReasons.push('projection')
      if (this.qualityStats.limitedByTextureBudget) limitationReasons.push('texture-budget')
      if (this.qualityStats.limitedByPartitionBudget || this.partitionBudgetLimited) limitationReasons.push('partition-budget')
      if (this.qualityStats.limitedByLevel) limitationReasons.push('source-level')
    }
    const quality = Object.assign({}, this.qualityStats, {
      limitationReasons,
      cameraCurrent,
      cameraVersion: this.cameraVersion,
      presentedCameraVersion: this.presentedCameraVersion,
      plannedCameraVersion: this.plannedCameraVersion,
      interactionActive: this.interactionActive,
      textureState: textureStats.state,
      coverageReady: textureStats.coverageReady,
      coarseCoverageReady: textureStats.coarseCoverageReady,
      limitedByCache: textureStats.limitedByCapacity,
      withinTransitionTolerance,
      targetCoverage,
      geometryCoverageReady,
      geometryTargetComplete,
      terrainSelectionCurrent: this.currentSelectionReady(),
      terrainLimitedByCapacity: Boolean(this.current && this.current.updateState && this.current.updateState.limitedByCapacity),
      terrainRequestedError: this.current && this.current.updateState && this.current.updateState.requestedLodThreshold,
      terrainNodeCount: this.current && this.current.updateState && this.current.updateState.topologyNodeCount,
      transitionCoverageSubmitted,
      covered,
      resourceStable,
      requestIdle,
      quiescent: resourceStable && requestIdle && cameraCurrent && !this.interactionActive,
      targetMet,
      state,
      ready,
      settled
    })
    return {
      geometry: this.geometry.stats(),
      textures: textureStats,
      quality,
      draws: this.drawStats,
      overlays: {
        points: this.overlays.points.length,
        routeVertices: this.overlays.route ?
          this.overlays.route.worlds.length : 0
      },
      atmosphere: {
        capable: this.atmosphereCapable,
        enabled: this.atmosphereEnabled,
        sunVisible: this.atmosphere.sunVisible,
        fogEnabled: this.atmosphere.fogEnabled,
        source: this.atmosphere.width > 2 ? 'terra-core' : 'fallback'
      },
      performance: {
        textureUploads: this.performanceStats.textureUploads,
        partitionBuilds: this.performanceStats.partitionBuilds,
        partitionQueueWait: this.performanceStats.partitionQueueWait.snapshot(undefined, exactTimings),
        partitionTask: this.performanceStats.partitionTask.snapshot(undefined, exactTimings),
        partitionBytes: this.partitionBytes,
        partitionReservedBytes: this.partitionReservedBytes,
        partitionCpuBytes: this.partitionCpuBytes,
        partitionCapacityBytes: this.partitionCapacityBytes,
        geometryCapacityBytes: this.geometry.maximumBytes,
        textureCapacityBytes: this.textures.cache.maximumBytes,
        render: this.performanceStats.render.snapshot(undefined, exactTimings),
        allocationValidation: this.performanceStats.allocationValidation.snapshot(undefined, exactTimings),
        submissionWait: this.performanceStats.submissionWait.snapshot(undefined, exactTimings),
        geometryPrepare: this.performanceStats.geometryPrepare.snapshot(undefined, exactTimings),
        imageryRebuild: this.performanceStats.imageryRebuild.snapshot(undefined, exactTimings),
        frameIntervalMs: this.performanceStats.frameIntervalMs,
        framesPerSecond: this.performanceStats.framesPerSecond
      },
      transition: {
        memory: this.resourceLedger.stats(),
        gpuSubmission: {
          asynchronous: this.asyncGpu,
          budget: this.lastUploadBudget || null,
          pending: Boolean(this.pendingSubmission),
          bytes: this.pendingSubmission ? this.pendingSubmission.items.reduce((n, item) => n + item.prepared.bytes, 0) : 0,
          waitMs: this.pendingSubmission ? monotonicNow() - this.pendingSubmission.startedAt : 0
        },
        handoff: this.handoff.snapshot(),
        localReplacement: this.replacement ? {
          preparing: Boolean(this.replacement.task),
          groups: this.replacement.groups ? this.replacement.groups.length : 0,
          submitted: this.replacement.committed.size
        } : null,
        partitions: {
          queuedCells: this.partitionQueue.reduce((n, job) => n + job.cells.length, 0),
          oldestQueuedMs: this.partitionQueue.reduce((n, job) => job.cells.reduce((age, cell) =>
            Math.max(age, monotonicNow() - cell.queuedAt), n), 0),
          activeMs: this.partitionActive ? monotonicNow() - this.partitionActive.startedAt : 0,
          uploading: this.partitionUploads.length
        },
        displayingPreviousFrame: Boolean(this.displaySurface &&
          this.displaySurface.current !== this.current),
        pendingGeometry: this.missingCurrentGeometryCount(),
        pendingCoverageGeometry: this.missingCurrentCoverageGeometryCount(),
        omittedGeometry: this.omittedCurrentGeometryCount(),
        expectedGeometry: this.current && this.current.frame
          ? Number(this.current.frame.expectedDrawCount) || 0 : 0,
        coverageGeometry: this.current && this.current.frame
          ? Number(this.current.frame.coverageDrawCount) || 0 : 0,
        coverageComplete: this.currentGeometryCoverageReady(),
        queuedGeometry: this.uploadQueue.length,
        pinnedGeometry: this.geometryPinnedKeys.size
      },
      mode: this.mode
    }
  }
}

module.exports = {
  ancestorTextureTiles,
  ancestorUvTransform,
  descendantTextureTile,
  globalCoverageTextureTiles,
  invertMatrix4,
  projectedDrawExtent,
  textureTileContains,
  maximumTerrainTextureLevel,
  refineImageryDraws,
  planImageryFrontier,
  TerraWebGlRenderer,
  geometryKey,
  isPowerOfTwo
}
