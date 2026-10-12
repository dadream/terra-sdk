const {visibilityBounds} = require('../../sdk/js/terrain/visibility_bounds')
const {visibilityMembers} = require('../../sdk/js/terrain/visibility_evidence')
const {visibilityCoverage} = require('../../sdk/js/terrain/visibility_coverage')

// Browser entry injects this observer. It shares the renderer's completion
// boundary; no private RAF, timer, framebuffer, terrain copy or GPU fence.
class TerrainVisibility {
  constructor(renderer) {
    this.renderer = renderer
    this.gl = renderer.gl
    this.pending = []
    const gl = this.gl, shaders = []
    try {
      this.program = gl.createProgram()
      for (const [type, source] of [[gl.VERTEX_SHADER, `#version 300 es
        precision highp float;
        uniform vec4 rectangle; uniform float depth;
        void main() {
          vec2 uv=vec2(gl_VertexID & 1, (gl_VertexID >> 1) & 1);
          gl_Position=vec4(mix(rectangle.xy,rectangle.zw,uv),depth,1.0);
        }`], [gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float; out vec4 color;
        void main() { color=vec4(0.0); }`]]) {
        const shader = gl.createShader(type)
        shaders.push(shader)
        gl.shaderSource(shader, source); gl.compileShader(shader)
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader))
        gl.attachShader(this.program, shader)
      }
      gl.linkProgram(this.program)
      if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(this.program))
      this.rectangle = gl.getUniformLocation(this.program, 'rectangle')
      this.depth = gl.getUniformLocation(this.program, 'depth')
    } catch (error) { this.destroy(); throw error }
    finally { shaders.forEach(shader => gl.deleteShader(shader)) }
  }

  valid() {
    const r = this.renderer
    return !r.contextLost && this.owner === r.current && this.version === r.cameraVersion &&
      this.width === r.canvas.width && this.height === r.canvas.height
  }

  snapshot() {
    if (!this.valid()) { this.reset(this.renderer.contextLost); return null }
    return this.evidence && this.evidence.hidden.length ? this.evidence : null
  }
  hidden(id) { return Boolean(this.snapshot() && this.hiddenIds.has(id)) }

  reset(lost = false) {
    if (!lost) this.pending.forEach(item => this.gl.deleteQuery(item.query))
    this.pending = []
    this.owner = this.evidence = null
    this.draws = null
    this.hiddenIds = new Set()
  }

  observe(surface, stencilEnabled, submitted) {
    const r = this.renderer, gl = this.gl
    this.invalidated = false
    if (r.interactionActive || surface.current !== r.current || r.heldCandidate) return
    // Affordable cuts need no extra GPU work. A sweep starts only from a
    // camera-current, capacity-limited plan; it never competes with pointer
    // previews or makes a settled all-visible view replan an identical cut.
    if (!this.valid() && (r.plannedCameraVersion !== r.cameraVersion ||
        !r.current.imageryPlan || !r.current.imageryPlan.quality.limitedByTextureBudget)) return
    // Image partitions can change the actually submitted occluders without a
    // new native mesh ID. Ignore only proven hidden members when comparing a
    // completed scene; their removal cannot remove a nearest visible surface.
    const scope = hidden => visibilityCoverage(submitted, r.geometry, hidden)
    const changed = this.valid() && this.scope !== scope(this.evidence ? this.hiddenIds : new Set())
    if (changed && this.snapshot()) {
      this.reset()
      this.invalidated = true
      if (r.options.onImageryPlanningChange) r.options.onImageryPlanningChange()
    }
    if (!this.valid() || changed) {
      this.reset()
      this.owner = r.current; this.version = r.cameraVersion
      this.width = r.canvas.width; this.height = r.canvas.height
      this.draws = r.current.draws.filter(draw => !(draw.flags & 1))
      this.index = 0
      // Demand uses resource IDs. Multiple instances at different origins
      // would need per-instance evidence; keep them unknown for this backend.
      this.failed = new Set(this.draws.map(draw => draw.resourceId)).size !== this.draws.length
      this.scope = scope(new Set())
    }
    if (this.failed || this.evidence) return
    try {
      // observe() runs only after the preceding shared GPU submission completed.
      // Query availability is still explicit; a delayed/failed query is unknown.
      if (this.pending.some(item => !gl.getQueryParameter(item.query, gl.QUERY_RESULT_AVAILABLE))) {
        if (Date.now() - this.started > 1000) throw new Error('Terrain visibility receipt timed out')
        r.requestRender(); return
      }
      for (const item of this.pending) {
        if (!gl.getQueryParameter(item.query, gl.QUERY_RESULT)) this.hiddenIds.add(item.id)
        gl.deleteQuery(item.query)
      }
      this.pending = []
      if (this.index === this.draws.length) {
        this.scope = scope(this.hiddenIds)
        this.evidence = {schema: 'terra.terrain-visibility.v1',
          projectionView: Array.from(r.current.frame.projectionView),
          cameraPosition: Array.from(r.current.frame.cameraPosition),
          members: visibilityMembers(this.draws), viewport: [this.width, this.height],
          hidden: Array.from(this.hiddenIds).sort((a, b) => a - b)}
        r.measurements.clear()
        if (this.hiddenIds.size) {
          if (r.options.onImageryPlanningChange) r.options.onImageryPlanningChange()
          r.requestRender()
        }
        return
      }
      gl.useProgram(this.program)
      gl.colorMask(false, false, false, false); gl.depthMask(false)
      gl.disable(gl.CULL_FACE); gl.disable(gl.STENCIL_TEST)
      // At most eight queries / 128 conservative blocks per submitted frame.
      const end = Math.min(this.draws.length, this.index + 8)
      for (; this.index < end; ++this.index) {
        const draw = this.draws[this.index], geometry = r.geometry.get(draw.geometryKey)
        const rectangles = geometry && visibilityBounds(geometry.model, draw, r.current.frame,
          {width: this.width, height: this.height})
        if (!rectangles) continue
        if (!rectangles.length) { this.hiddenIds.add(draw.resourceId); continue }
        const query = gl.createQuery()
        if (!query) throw new Error('Terrain visibility query allocation failed')
        this.pending.push({query, id: draw.resourceId})
        gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, query)
        try {
          for (const rectangle of rectangles) {
            gl.uniform4f(this.rectangle, ...rectangle.slice(0, 4))
            gl.uniform1f(this.depth, rectangle[4])
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
          }
        } finally { gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE) }
      }
      this.started = Date.now()
      r.requestRender()
    } catch (error) {
      this.reset()
      this.owner = r.current; this.version = r.cameraVersion
      this.failed = true
      r.onDiagnostic('terrain_visibility_unavailable', {message: error.message})
    } finally {
      gl.colorMask(true, true, true, true); gl.depthMask(true)
      gl.enable(gl.CULL_FACE)
      if (stencilEnabled) gl.enable(gl.STENCIL_TEST)
      gl.useProgram(r.program)
    }
  }

  destroy(lost = false) {
    this.reset(lost)
    if (this.program && !lost) this.gl.deleteProgram(this.program)
    this.program = null
  }
}

function createTerrainVisibility(renderer) {
  if (!renderer.options.workerPlanning || !renderer.asyncGpu ||
      typeof renderer.gl.createQuery !== 'function') return null
  try { return new TerrainVisibility(renderer) }
  catch (error) {
    renderer.onDiagnostic('terrain_visibility_unavailable', {message: error.message})
    return null
  }
}

module.exports = {TerrainVisibility, createTerrainVisibility}
