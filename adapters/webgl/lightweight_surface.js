'use strict'

// Phase 1 prototype. Production keeps its current renderer until the coverage,
// depth, handoff and same-quality performance gates have passed.
function ancestorRect(tile, ancestor) {
  for (const value of [tile, ancestor]) {
    if (!value || !Number.isInteger(value.level) || value.level < 0 || value.level > 30 ||
        !Number.isSafeInteger(value.column) || value.column < 0 || value.column >= 2 ** (value.level + 1) ||
        !Number.isSafeInteger(value.row) || value.row < 0 || value.row >= 2 ** value.level) throw Error('Invalid tile coordinates')
  }
  const delta = tile.level - ancestor.level, extent = 2 ** delta
  if (delta < 0 || Math.floor(tile.column / extent) !== ancestor.column ||
      Math.floor(tile.row / extent) !== ancestor.row) throw Error('Texture is not an ancestor of the tile')
  return [1 / extent, 1 / extent,
    (tile.column - ancestor.column * extent) / extent,
    (tile.row - ancestor.row * extent) / extent]
}

function childBindings(anchor, ancestors) {
  if (!Array.isArray(ancestors) || ancestors.length !== 4) throw Error('Four texture bindings are required')
  return ancestors.map((ancestor, index) => ancestorRect({level: anchor.level + 1,
    column: 2 * anchor.column + index % 2, row: 2 * anchor.row + (index >> 1)}, ancestor))
}

function createSurfaceProgram(gl, options = {}) {
  const webgl2 = typeof gl.texStorage2D === 'function'
  const subtile = Boolean(options.subtile)
  const quadAttr = !subtile && Boolean(options.quadrantAttribute)
  const heightColor = options.shaded && options.heightColor !== false
  const precision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)
  if (!precision || precision.precision < 23) throw Error('Lightweight surface requires fragment highp precision')
  const requiredUnits = subtile ? 2 : 8
  if (gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) < requiredUnits)
    throw Error(subtile ? 'Lightweight subtile surface requires two texture units' : 'Lightweight surface requires eight texture units')
  if (options.logDepth && !webgl2 && !gl.getExtension('EXT_frag_depth'))
    throw Error('Logarithmic depth is unavailable')
  const header = webgl2 ? '#version 300 es\n' : ''
  const attribute = webgl2 ? 'in' : 'attribute', vertexOut = webgl2 ? 'out' : 'varying'
  const fragmentIn = webgl2 ? 'in' : 'varying', centroid = webgl2 ? 'centroid ' : ''
  const vertex = `${header}precision highp float;
${attribute} vec3 a_position;
${attribute} vec2 a_uv;
${quadAttr ? attribute+' vec2 a_cell;\n'+vertexOut+' mediump vec2 v_cell;' : ''}
${options.shaded ? attribute+' vec4 a_normal;\n'+vertexOut+' mediump vec3 v_normal;' : ''}
${heightColor ? vertexOut+' highp float v_height;\nuniform vec3 u_world;uniform float u_radius;' : ''}
uniform mat4 u_projection;
uniform vec3 u_origin;
${centroid}${vertexOut} highp vec2 v_uv;
${vertexOut} highp vec2 v_footprint;
${vertexOut} highp float v_eye_depth;
void main() {
  gl_Position = u_projection * vec4(a_position + u_origin, 1.0);
  ${options.shaded ? 'v_normal = a_normal.xyz;' : ''}
  ${heightColor ? 'vec3 world = u_world + a_position; v_height = u_radius > 0.0 ? length(world) - u_radius : world.z;' : ''}
  v_uv = a_uv;
  ${quadAttr ? 'v_cell = a_cell;' : ''}
  v_footprint = a_uv;
  v_eye_depth = gl_Position.w;
}`
  let body, samplerDecls, rectDecls
  if (subtile) {
    samplerDecls = 'uniform sampler2D u_texture0, u_old0;'
    rectDecls = 'uniform vec4 u_tile_xform, u_old_xform;'
    const sampleSub = (name, xform) => webgl2
      ? `textureGrad(${name}, v_uv * ${xform}.xy + ${xform}.zw, dx * ${xform}.xy, dy * ${xform}.xy)`
      : `texture2D(${name}, v_uv * ${xform}.xy + ${xform}.zw)`
    body = `${webgl2 ? 'vec2 dx = dFdx(v_footprint), dy = dFdy(v_footprint);' : ''}
  vec4 color = ${sampleSub('u_texture0', 'u_tile_xform')};
  if (u_mix < 1.0) color = mix(${sampleSub('u_old0', 'u_old_xform')}, color, u_mix);`
  } else {
    samplerDecls = Array.from({length: 4}, (_, i) => `uniform sampler2D u_texture${i}, u_old${i};`).join('\n')
    rectDecls = 'uniform vec4 u_rect[4], u_old_rect[4];'
    const sample = (name, rect) => webgl2
      ? `textureGrad(${name}, cell * ${rect}.xy + ${rect}.zw, dx * ${rect}.xy, dy * ${rect}.xy)`
      : `texture2D(${name}, cell * ${rect}.xy + ${rect}.zw)`
    const branch = index => `{
    vec2 cell = v_uv * 2.0 - vec2(${index % 2}.0, ${index >> 1}.0);
    color = ${sample('u_texture' + index, 'u_rect[' + index + ']')};
    if (u_mix < 1.0) color = mix(${sample('u_old' + index, 'u_old_rect[' + index + ']')}, color, u_mix);
  }`
    body = `${webgl2 ? 'vec2 dx = dFdx(v_footprint) * 2.0, dy = dFdy(v_footprint) * 2.0;' : ''}
  vec4 color;
  if (${quadAttr ? 'v_cell' : 'v_uv'}.y < 0.5) {
    if (${quadAttr ? 'v_cell' : 'v_uv'}.x < 0.5) ${branch(0)} else ${branch(1)}
  } else {
    if (${quadAttr ? 'v_cell' : 'v_uv'}.x < 0.5) ${branch(2)} else ${branch(3)}
  }`
  }
  const fragment = `${header}${options.logDepth && !webgl2 ? '#extension GL_EXT_frag_depth : require\n' : ''}precision highp float;
${centroid}${fragmentIn} highp vec2 v_uv;
${fragmentIn} highp vec2 v_footprint;
${fragmentIn} highp float v_eye_depth;
${quadAttr ? fragmentIn+' mediump vec2 v_cell;' : ''}
${webgl2 ? 'out vec4 pixel;' : ''}
${samplerDecls}
${rectDecls}
uniform float u_mix;
${options.shaded ? fragmentIn+' mediump vec3 v_normal;\nuniform vec3 u_sun; uniform float u_fog, u_light;' : ''}
${heightColor ? fragmentIn+' highp float v_height;\nuniform float u_mode;' : ''}
${options.logDepth ? 'uniform float u_log_depth;' : ''}
void main() {
  ${body}
  ${heightColor ? 'if (u_mode > 0.5) {float h=clamp((v_height+100.)/4000.,0.,1.);color.rgb=mix(vec3(.10,.32,.17),vec3(.93,.88,.76),h);}' : ''}
  ${options.shaded ? `color.rgb *= mix(1.,.37+.63*max(dot(normalize(v_normal),u_sun),0.),u_light);
  color.rgb=mix(color.rgb,vec3(.58,.68,.79),1.-exp(-u_fog*max(0.,v_eye_depth)));` : ''}
  ${webgl2 ? 'pixel' : 'gl_FragColor'} = color;
  ${options.logDepth ? `${webgl2 ? 'gl_FragDepth' : 'gl_FragDepthEXT'} = clamp(log2(1.0 + v_eye_depth) * u_log_depth, 0.0, 1.0);` : ''}
}`
  let program = null
  const shaders = []
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type)
      if (!shader) throw Error('Shader allocation failed')
      shaders.push(shader); gl.shaderSource(shader, source); gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader))
    }
    program = gl.createProgram()
    if (!program) throw Error('Program allocation failed')
    shaders.forEach(shader => gl.attachShader(program, shader))
    if (options.locations) for (const [name, index] of Object.entries(options.locations))
      if (!subtile || name !== 'cell') gl.bindAttribLocation(program, index, 'a_' + name)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
    const uniformNames = ['projection', 'origin', 'mix', 'log_depth', 'sun', 'fog', 'light',
      ...(heightColor ? ['world', 'radius', 'mode'] : []),
      ...(subtile ? ['tile_xform', 'old_xform', 'texture0', 'old0'] : [
        'rect[0]', 'old_rect[0]',
        ...Array.from({length: 4}, (_, i) => 'texture' + i),
        ...Array.from({length: 4}, (_, i) => 'old' + i)
      ])]
    const uniforms = {}
    for (const name of uniformNames) uniforms[name] = gl.getUniformLocation(program, 'u_' + name)
    return {program, webgl2, subtile, uniforms,
      attributes: {position: gl.getAttribLocation(program, 'a_position'), uv: gl.getAttribLocation(program, 'a_uv'),
        cell: subtile ? -1 : gl.getAttribLocation(program, 'a_cell'), normal: gl.getAttribLocation(program, 'a_normal')},
      // Physical textures use CLAMP_TO_EDGE, LINEAR in WebGL1 (no mipmaps).
      // Do not inset an ancestor's spatial subrectangle by half a texel.
      destroy() { if (program) gl.deleteProgram(program); program = null }}
  } catch (error) {
    if (program) gl.deleteProgram(program)
    throw error
  } finally { shaders.forEach(shader => gl.deleteShader(shader)) }
}

module.exports = {ancestorRect, childBindings, createSurfaceProgram}
