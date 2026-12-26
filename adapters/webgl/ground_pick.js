'use strict'

const {linkProgram} = require('./lightweight_surface')

// Reuse the displayed vertex and index buffers, including the original
// winding. A narrowed frustum puts the exact CSS ray at pixel (0.5, 0.5).
// Encode positive view depth as a base-2 mantissa and exponent. Reading the
// perspective depth buffer directly loses most of its precision at range.
function pickProgram(hal) {
  const g = hal.gl, modern = hal.webgl2
  const header = modern ? '#version 300 es\n' : ''
  const vertex = header + `
precision highp float;
${modern ? 'in' : 'attribute'} vec3 a_position;
uniform vec3 u_origin;
uniform mat4 u_projection;
uniform vec4 u_pick;
void main() {
  vec4 clip = u_projection * vec4(a_position + u_origin, 1.0);
  clip.xy = (clip.xy - u_pick.xy * clip.w) * u_pick.zw;
  gl_Position = clip;
}`
  const fragment = header + (!modern && hal.fragmentDepth ? '#extension GL_EXT_frag_depth : require\n' : '') + `
precision highp float;
${modern ? 'out vec4 color;' : ''}
uniform float u_logDepth;
void main() {
  float d = 1.0 / gl_FragCoord.w;
  float e = floor(log2(d));
  float m = floor(d * exp2(23.0 - e));
  if (m >= 16777216.0) { m = floor(m * 0.5); e += 1.0; }
  ${modern ? 'color' : 'gl_FragColor'} = vec4(mod(m, 256.0), mod(floor(m / 256.0), 256.0),
    floor(m / 65536.0), 128.0 + e) / 255.0;
  ${hal.fragmentDepth ? (modern ? 'gl_FragDepth' : 'gl_FragDepthEXT') +
    ' = u_logDepth > 0.0 ? log2(1.0 + d) * u_logDepth : gl_FragCoord.z;' : ''}
}`
  return linkProgram(g, vertex, fragment, ['origin', 'projection', 'pick', 'logDepth'],
    {webgl2: modern, locations: {position: 0}})
}

// A synchronous public pick may occur between an upload, a feedback pass and
// the next frame. Keep the one-pixel pass local, including on early returns.
function saveState(g, modern) {
  const get = name => g.getParameter(name)
  const frame = get(g.FRAMEBUFFER_BINDING), read = modern && get(g.READ_FRAMEBUFFER_BINDING)
  const viewport = get(g.VIEWPORT), program = get(g.CURRENT_PROGRAM)
  const tex = get(g.TEXTURE_BINDING_2D), rb = get(g.RENDERBUFFER_BINDING), array = get(g.ARRAY_BUFFER_BINDING)
  const pack = modern && get(g.PIXEL_PACK_BUFFER_BINDING), unpack = modern && get(g.PIXEL_UNPACK_BUFFER_BINDING)
  const mask = get(g.DEPTH_WRITEMASK), func = get(g.DEPTH_FUNC), clear = get(g.COLOR_CLEAR_VALUE)
  const face = get(g.FRONT_FACE), cull = get(g.CULL_FACE_MODE), colors = get(g.COLOR_WRITEMASK)
  const caps = [g.DITHER, g.BLEND, g.CULL_FACE, g.DEPTH_TEST, g.SCISSOR_TEST, g.STENCIL_TEST]
  const enabled = caps.map(cap => g.isEnabled(cap))
  const ext = !modern && g.getExtension('OES_vertex_array_object')
  const previous = modern ? get(g.VERTEX_ARRAY_BINDING) : ext && get(ext.VERTEX_ARRAY_BINDING_OES)
  // Without VAOs only the position attribute and index binding are touched.
  const attr = name => g.getVertexAttrib(0, name)
  const raw = !modern && !ext, index = raw && get(g.ELEMENT_ARRAY_BUFFER_BINDING)
  const buffer = raw && attr(g.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING), active = raw && attr(g.VERTEX_ATTRIB_ARRAY_ENABLED)
  const pointer = buffer && [attr(g.VERTEX_ATTRIB_ARRAY_SIZE), attr(g.VERTEX_ATTRIB_ARRAY_TYPE),
    attr(g.VERTEX_ATTRIB_ARRAY_NORMALIZED), attr(g.VERTEX_ATTRIB_ARRAY_STRIDE),
    g.getVertexAttribOffset(0, g.VERTEX_ATTRIB_ARRAY_POINTER)]
  let vao
  return {
    bind() {
      if (raw) return true
      vao = modern ? g.createVertexArray() : ext.createVertexArrayOES()
      if (!vao) return false
      if (modern) {
        g.bindVertexArray(vao)
        g.bindBuffer(g.PIXEL_PACK_BUFFER, null); g.bindBuffer(g.PIXEL_UNPACK_BUFFER, null)
      } else ext.bindVertexArrayOES(vao)
      return true
    },
    restore() {
      if (modern) {
        g.bindVertexArray(previous); if (vao) g.deleteVertexArray(vao)
        g.bindBuffer(g.PIXEL_PACK_BUFFER, pack); g.bindBuffer(g.PIXEL_UNPACK_BUFFER, unpack)
      } else if (ext) {
        ext.bindVertexArrayOES(previous); if (vao) ext.deleteVertexArrayOES(vao)
      } else {
        if (buffer) { g.bindBuffer(g.ARRAY_BUFFER, buffer); g.vertexAttribPointer(0, ...pointer) }
        if (active) g.enableVertexAttribArray(0); else g.disableVertexAttribArray(0)
        g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, index)
      }
      g.bindBuffer(g.ARRAY_BUFFER, array); g.bindRenderbuffer(g.RENDERBUFFER, rb)
      g.bindTexture(g.TEXTURE_2D, tex); g.useProgram(program)
      g.bindFramebuffer(g.FRAMEBUFFER, frame)
      if (modern && read !== frame) g.bindFramebuffer(g.READ_FRAMEBUFFER, read)
      g.viewport(...viewport); g.clearColor(...clear); g.colorMask(...colors)
      g.depthMask(mask); g.depthFunc(func); g.frontFace(face); g.cullFace(cull)
      caps.forEach((cap,i) => enabled[i] ? g.enable(cap) : g.disable(cap))
    }
  }
}

function attachDepth(g, modern, buffer) {
  const attach = (format, slot) => {
    g.renderbufferStorage(g.RENDERBUFFER, format, 1, 1)
    g.framebufferRenderbuffer(g.FRAMEBUFFER, slot, g.RENDERBUFFER, buffer)
    return g.checkFramebufferStatus(g.FRAMEBUFFER) === g.FRAMEBUFFER_COMPLETE
  }
  if (modern) return attach(g.DEPTH_COMPONENT24, g.DEPTH_ATTACHMENT)
  // At 44 km a 16-bit perspective depth code can span hundreds of metres.
  // Packed depth-stencil usually gives WebGL 1 the same 24 bits as the canvas.
  if (g.DEPTH_STENCIL && g.DEPTH_STENCIL_ATTACHMENT) {
    if (attach(g.DEPTH_STENCIL, g.DEPTH_STENCIL_ATTACHMENT)) return true
    g.framebufferRenderbuffer(g.FRAMEBUFFER, g.DEPTH_STENCIL_ATTACHMENT, g.RENDERBUFFER, null)
  }
  return attach(g.DEPTH_COMPONENT16, g.DEPTH_ATTACHMENT)
}

function pickGroundDepth(hal, frame, draws, x, y) {
  const g = hal.gl
  if (hal.destroyed || hal.lost || g.isContextLost()) return null
  if (!hal.programs.has(pickGroundDepth)) hal.programs.set(pickGroundDepth, pickProgram(hal))
  const {program, uniforms: loc} = hal.programs.get(pickGroundDepth)
  const {physicalWidth: w, physicalHeight: h} = frame.budget
  const state = saveState(g, hal.webgl2)
  const fb = g.createFramebuffer(), color = g.createTexture(), depth = g.createRenderbuffer()
  const pixel = new Uint8Array(4)
  try {
    if (!fb || !color || !depth || !state.bind()) return null
    g.bindFramebuffer(g.FRAMEBUFFER, fb)
    g.bindTexture(g.TEXTURE_2D, color)
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST)
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 1, 1, 0, g.RGBA, g.UNSIGNED_BYTE, null)
    g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, color, 0)
    g.bindRenderbuffer(g.RENDERBUFFER, depth)
    if (!attachDepth(g, hal.webgl2, depth)) return null
    g.viewport(0, 0, 1, 1)
    g.disable(g.DITHER); g.disable(g.BLEND)
    g.disable(g.SCISSOR_TEST); g.disable(g.STENCIL_TEST); g.colorMask(true, true, true, true)
    g.enable(g.DEPTH_TEST); g.depthMask(true); g.depthFunc(g.LEQUAL)
    if (frame.cull === 'none') g.disable(g.CULL_FACE)
    else { g.enable(g.CULL_FACE); g.cullFace(g.BACK); g.frontFace(frame.cull === 'cw' ? g.CW : g.CCW) }
    g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT)
    g.useProgram(program)
    g.uniformMatrix4fv(loc.projection, false, frame.projection)
    g.uniform4f(loc.pick, x, y, w, h)
    let factor = frame.logDepth || 0
    if (!factor && !hal.webgl2 && hal.fragmentDepth && frame.snapshot?.farPlane > 0 && g.getParameter(g.DEPTH_BITS) < 24)
      factor = 1 / Math.log2(1 + frame.snapshot.farPlane)
    g.uniform1f(loc.logDepth, factor)
    g.enableVertexAttribArray(0)
    for (const draw of draws) {
      if (!draw.indices || !draw.count) continue
      const o = draw.origin
      g.uniform3f(loc.origin, o[0], o[1], o[2])
      g.bindBuffer(g.ARRAY_BUFFER, hal.resource(draw.positions, 'buffer').native)
      g.vertexAttribPointer(0, 3, g.FLOAT, false, draw.shaded ? 16 : 0, 0)
      g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, hal.resource(draw.indices, 'buffer').native)
      g.drawElements(g.TRIANGLES, draw.count, g.UNSIGNED_SHORT, 0)
    }
    g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, pixel)
    return pixel[3] && !g.isContextLost() ?
      (pixel[0] + 256 * pixel[1] + 65536 * pixel[2]) * 2 ** (pixel[3] - 151) : null
  } finally {
    if (!g.isContextLost()) state.restore()
    g.deleteFramebuffer(fb); g.deleteTexture(color); g.deleteRenderbuffer(depth)
  }
}

module.exports = {pickGroundDepth}
