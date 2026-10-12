const {invariant} = require('../../sdk/js/core/terra_globe_common')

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

// Validate each program's declared interface in one place. Shader names stay
// explicit; camel-case properties are only the host-side binding convention.
function locations(gl, program, attributes, uniforms, label) {
  const bind = (names, attribute) => {
    const result = {}
    for (const name of names.split(' ')) {
      const value = attribute ? gl.getAttribLocation(program, 'a_' + name) : gl.getUniformLocation(program, 'u_' + name)
      invariant(attribute ? value >= 0 : value !== null, 'WebGL ' + label + ' shader locations are incomplete')
      result[name.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase())] = value
    }
    return result
  }
  return {attributes: bind(attributes, true), uniforms: bind(uniforms, false)}
}

function initializePrograms(renderer, providedGl) {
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
    try { gl = renderer.canvas.getContext(type, attributes) } catch (_) { /* unsupported context type */ }
  }
  if (!gl) {
    throw new Error('WebGL context creation failed')
  }
  renderer.gl = gl
  renderer.asyncGpu = ['fenceSync', 'clientWaitSync', 'deleteSync', 'flush'].every(name => typeof gl[name] === 'function')
  renderer.program = createProgram(gl)
  renderer.visibility = renderer.options.createTerrainVisibility && renderer.options.createTerrainVisibility(renderer)
  if (renderer.atmosphereCapable) {
    renderer.atmosphereProgram = createProgram(gl, ATMOSPHERE_VERTEX_SHADER, ATMOSPHERE_FRAGMENT_SHADER)
  }
  renderer.overlayProgram = createProgram(gl, OVERLAY_VERTEX_SHADER, OVERLAY_FRAGMENT_SHADER)
  const terrain = locations(gl, renderer.program, 'position uv',
    'projection_view origin height_origin cell_uv_scale cell_uv_offset uv_scale uv_offset texture old_texture old_uv_scale old_uv_offset texture_mix render_mode height_range debug_mode texture_state fog_density fog_color', 'terrain')
  renderer.attributes = terrain.attributes; renderer.uniforms = terrain.uniforms
  if (renderer.atmosphereProgram) {
    const sky = locations(gl, renderer.atmosphereProgram, 'clip_position',
      'inverse_projection_view camera_scaled east north up sun_direction sun_visible sky_texture', 'atmosphere')
    renderer.atmosphereAttributes = sky.attributes; renderer.atmosphereUniforms = sky.uniforms
  }
  const overlay = locations(gl, renderer.overlayProgram, 'position', 'origin projection_view point_size color', 'overlay')
  renderer.overlayAttributes = overlay.attributes; renderer.overlayUniforms = overlay.uniforms
  renderer.indexBuffer = null
  renderer.uploadedIndices = null
  renderer.overlayBuffer = null
  renderer.overlayData = null
  renderer.preparedIndices = null
  renderer.fallbackTexture = renderer.createFallbackTexture()
  if (renderer.atmosphereProgram) {
    renderer.atmosphereBuffer = renderer.allocateResources('atmosphere', resources =>
      resources.buffer(gl.ARRAY_BUFFER, new Float32Array([
        -1, -1, 3, -1, -1, 3
      ])))
    renderer.atmosphereTexture = renderer.createAtmosphereTexture()
    renderer.uploadedAtmosphere = renderer.atmosphere
  }
  gl.enable(gl.DEPTH_TEST)
  gl.depthFunc(gl.LEQUAL)
  gl.disable(gl.CULL_FACE)
  gl.clearColor(0.025, 0.045, 0.07, 1.0)
}

module.exports = {initializePrograms}
