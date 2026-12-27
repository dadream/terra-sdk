'use strict'

function ancestorRect(tile, ancestor) {
  for (const v of [tile, ancestor]) {
    if (!v || !Number.isInteger(v.level) || v.level < 0 || v.level > 30 ||
        !Number.isSafeInteger(v.column) || v.column < 0 || v.column >= 2 ** (v.level + 1) ||
        !Number.isSafeInteger(v.row) || v.row < 0 || v.row >= 2 ** v.level) throw Error('Invalid tile coordinates')
  }
  const d = tile.level - ancestor.level, e = 2 ** d
  if (d < 0 || Math.floor(tile.column / e) !== ancestor.column || Math.floor(tile.row / e) !== ancestor.row)
    throw Error('Texture is not an ancestor of the tile')
  return [1 / e, 1 / e, (tile.column - ancestor.column * e) / e, (tile.row - ancestor.row * e) / e]
}

function childBindings(anchor, ancestors) {
  if (!Array.isArray(ancestors) || ancestors.length !== 4) throw Error('Four texture bindings are required')
  return ancestors.map((a, i) => ancestorRect({level: anchor.level + 1, column: 2 * anchor.column + i % 2, row: 2 * anchor.row + (i >> 1)}, a))
}

function createSurfaceProgram(gl, options = {}) {
  const w2 = typeof gl.texStorage2D === 'function', sub = Boolean(options.subtile)
  const terrain = !!options.terrainOnly
  const qa = !terrain && !sub && Boolean(options.quadrantAttribute), hc = options.shaded && (terrain || options.heightColor !== false)
  const prec = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)
  if (!prec || prec.precision < 23) throw Error('Lightweight surface requires fragment highp precision')
  if (!terrain && gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) < (sub ? 2 : 8))
    throw Error(sub ? 'Lightweight subtile surface requires two texture units' : 'Lightweight surface requires eight texture units')
  if (options.logDepth && !w2 && !gl.getExtension('EXT_frag_depth')) throw Error('Logarithmic depth is unavailable')
  const hdr = w2 ? '#version 300 es\n' : '', attr = w2 ? 'in' : 'attribute', vo = w2 ? 'out' : 'varying'
  const fi = w2 ? 'in' : 'varying', cen = w2 ? 'centroid ' : ''
  const vs = `${hdr}precision highp float;
${attr} vec3 a_position;${attr} vec2 a_uv;
${qa ? `${attr} vec2 a_cell;${vo} mediump vec2 v_cell;` : ''}
${options.shaded ? `${attr} vec4 a_normal;${vo} mediump vec3 v_normal;` : ''}
${hc ? `${vo} highp float v_height;uniform vec3 u_world;uniform float u_radius;` : ''}
uniform mat4 u_projection;uniform vec3 u_origin;
${cen}${vo} highp vec2 v_uv;${vo} highp vec2 v_footprint;${vo} highp float v_eye_depth;
void main(){
  gl_Position=u_projection*vec4(a_position+u_origin,1.0);
  ${options.shaded ? 'v_normal=a_normal.xyz;' : ''}
  ${hc ? 'vec3 w=u_world+a_position;v_height=u_radius>0.0?length(w)-u_radius:w.z;' : ''}
  v_uv=a_uv;${qa ? 'v_cell=a_cell;' : ''}v_footprint=a_uv;v_eye_depth=gl_Position.w;
}`
  let body, samps, rects
  if (terrain) {
    if (!hc || sub || options.mercator) throw Error('Invalid terrain-only program')
    samps = rects = ''
    // A continuous ramp near sea level avoids seams from globe float rounding.
    body = `vec3 land=mix(vec3(.31,.48,.29),vec3(.71,.59,.44),smoothstep(100.,2900.,v_height));
  land=mix(land,vec3(.94,.95,.93),smoothstep(3000.,5400.,v_height));
  vec4 color=vec4(mix(vec3(.16,.35,.48),land,smoothstep(0.,45.,v_height)),1.);`
  } else if (sub) {
    samps = 'uniform sampler2D u_texture0, u_old0;'
    rects = 'uniform vec4 u_tile_xform, u_old_xform;'
    // Local log(tan) differences avoid losing subtexel offsets to float
    // cancellation at deep zoom. tan(a-b) = (tan(a)-t)/(1+t*tan(a)).
    if (options.mercator) rects += `
uniform vec4 u_mercator,u_clip;
float logOnePlus(float v){
  if(abs(v)>.4)return log(1.+v);
  float s=v/(2.+v), q=s*s;
  return 2.*s*(1.+q*(.3333333333+q*(.2+q*(.1428571429+q*(.1111111111+q*.0909090909)))));
}
vec2 projected(vec2 uv){
  vec2 y=clamp(vec2(uv.y,.5),u_mercator.zz,u_mercator.ww);
  float x=(y.x-y.y)*(.5*u_mercator.x),q=x*x;
  float t=abs(x)<.1?x*(1.+q*(.3333333333+q*(.1333333333+q*.053968254))):tan(x);
  return vec2(uv.x,(logOnePlus(u_mercator.y*t)-logOnePlus(-t/u_mercator.y))/u_mercator.x);
}`
    const uv = options.mercator ? 'projectedUV' : 'v_uv'
    const smp = (n, x) => w2 ? `textureGrad(${n},${uv}*${x}.xy+${x}.zw,dx*${x}.xy,dy*${x}.xy)` : `texture2D(${n},${uv}*${x}.xy+${x}.zw)`
    body = `${options.mercator ? `vec2 projectedUV=projected(v_uv);
  ${w2 ? 'vec2 dx=dFdx(projectedUV),dy=dFdy(projectedUV);' : ''}
  if(any(lessThan(v_uv,u_clip.xy))||any(greaterThanEqual(v_uv,u_clip.zw)))discard;` :
      w2 ? 'vec2 dx=dFdx(v_footprint),dy=dFdy(v_footprint);' : ''}
  vec4 color=${smp('u_texture0', 'u_tile_xform')};
  if(u_mix<1.0)color=mix(${smp('u_old0', 'u_old_xform')},color,u_mix);`
    if (options.mercator) body += `
  if(v_uv.y<u_mercator.z||v_uv.y>u_mercator.w)color=vec4(.83,.88,.91,1.);`
  } else {
    samps = 'uniform sampler2D u_texture0,u_old0,u_texture1,u_old1,u_texture2,u_old2,u_texture3,u_old3;'
    rects = 'uniform vec4 u_rect[4],u_old_rect[4];'
    const smp = (n, r) => w2 ? `textureGrad(${n},cell*${r}.xy+${r}.zw,dx*${r}.xy,dy*${r}.xy)` : `texture2D(${n},cell*${r}.xy+${r}.zw)`
    const br = i => `{vec2 cell=v_uv*2.0-vec2(${i % 2}.0,${i >> 1}.0);color=${smp('u_texture' + i, 'u_rect[' + i + ']')};if(u_mix<1.0)color=mix(${smp('u_old' + i, 'u_old_rect[' + i + ']')},color,u_mix);}`
    const sel = qa ? 'v_cell' : 'v_uv'
    body = `${w2 ? 'vec2 dx=dFdx(v_footprint)*2.0,dy=dFdy(v_footprint)*2.0;' : ''}
  vec4 color;if(${sel}.y<0.5){if(${sel}.x<0.5)${br(0)}else${br(1)}}else{if(${sel}.x<0.5)${br(2)}else${br(3)}}`
  }
  const fs = `${hdr}${options.logDepth && !w2 ? '#extension GL_EXT_frag_depth : require\n' : ''}precision highp float;
${cen}${fi} highp vec2 v_uv;${fi} highp vec2 v_footprint;${fi} highp float v_eye_depth;
${qa ? `${fi} mediump vec2 v_cell;` : ''}${w2 ? 'out vec4 pixel;' : ''}
${samps}${rects}uniform float u_mix;
${options.shaded ? `${fi} mediump vec3 v_normal;uniform vec3 u_sun;uniform float u_fog,u_light;` : ''}
${hc ? `${fi} highp float v_height;uniform float u_mode;` : ''}${options.logDepth ? 'uniform float u_log_depth;' : ''}
void main(){
  ${body}
  ${hc ? 'if(u_mode>0.5){float h=clamp((v_height+100.)/4000.,0.,1.);color.rgb=mix(vec3(.10,.32,.17),vec3(.93,.88,.76),h);}' : ''}
  ${options.shaded ? 'color.rgb*=mix(1.,.37+.63*max(dot(normalize(v_normal),u_sun),0.),u_light);color.rgb=mix(color.rgb,vec3(.58,.68,.79),1.-exp(-u_fog*max(0.,v_eye_depth)));' : ''}
  ${w2 ? 'pixel' : 'gl_FragColor'}=color;
  ${options.logDepth ? `${w2 ? 'gl_FragDepth' : 'gl_FragDepthEXT'}=clamp(log2(1.0+v_eye_depth)*u_log_depth,0.0,1.0);` : ''}
}`
  const names = ['projection', 'origin', 'mix', 'log_depth', 'sun', 'fog', 'light',
    ...(options.mercator ? ['mercator', 'clip'] : []),
    ...(hc ? ['world', 'radius', 'mode'] : []),
    ...(terrain ? [] : sub ? ['tile_xform', 'old_xform', 'texture0', 'old0'] : ['rect[0]', 'old_rect[0]', 'texture0', 'texture1', 'texture2', 'texture3', 'old0', 'old1', 'old2', 'old3'])]
  return linkProgram(gl, vs, fs, names, {webgl2:w2, subtile:sub, locations:options.locations})
}

// The feedback pass declares its own attribute locations in GLSL. Both
// passes retain their linked program and uniforms for a single GL epoch.
function linkProgram(gl, vs, fs, names, surface) {
  let program = null
  const shaders = []
  try {
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(type); if (!sh) throw Error('Shader allocation failed')
      shaders.push(sh); gl.shaderSource(sh, src); gl.compileShader(sh)
    }
    program = gl.createProgram(); if (!program) throw Error('Program allocation failed')
    for (const sh of shaders) gl.attachShader(program, sh)
    if (surface?.locations) for (const [nm, idx] of Object.entries(surface.locations)) if (!surface.subtile || nm !== 'cell') gl.bindAttribLocation(program, idx, 'a_' + nm)
    gl.linkProgram(program)
    // Link queues both stages before the first synchronous status query.
    // A failed compile also fails the link. Preserve its specific diagnostic.
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      for (const sh of shaders) if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(sh))
      throw Error(gl.getProgramInfoLog(program))
    }
    const uniforms = {}; for (const nm of names) uniforms[nm] = gl.getUniformLocation(program, surface ? 'u_' + nm : nm)
    const linked = {program, uniforms, destroy() { if (program) gl.deleteProgram(program); program = null }}
    if (!surface) return linked
    return {...linked, webgl2: surface.webgl2, subtile: surface.subtile,
      attributes: {position: gl.getAttribLocation(program, 'a_position'), uv: gl.getAttribLocation(program, 'a_uv'),
        cell: surface.subtile ? -1 : gl.getAttribLocation(program, 'a_cell'), normal: gl.getAttribLocation(program, 'a_normal')}}
  } catch (e) { if (program) gl.deleteProgram(program); throw e }
  finally { for (const sh of shaders) gl.deleteShader(sh) }
}

module.exports = {ancestorRect, childBindings, createSurfaceProgram, linkProgram}
