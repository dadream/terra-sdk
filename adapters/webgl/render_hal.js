'use strict'
const {rgbaBytes} = require('../../sdk/js/imagery/texture_bytes')

const {ViewerEnvironment, sunDirection} = require('./viewer_environment')
const {createSurfaceProgram} = require('./lightweight_surface')

function fault(code, message) { return Object.assign(Error(message), {code}) }
function positive(value, maximum, label) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw Error('Invalid ' + label)
  return value
}
function finite(values, length, label) {
  if (!values || values.length !== length) throw Error('Invalid ' + label)
  for (let index = 0; index < length; ++index) if (!Number.isFinite(values[index])) throw Error('Nonfinite ' + label)
}

// GL handle/command adapter only. Admission, pins and byte credits belong to
// FramePipeline. A successful upload is command acceptance, not GPU completion.
class WebGLRenderHAL {
  constructor(gl, {nowMs, maximumResources = 8192, maximumBatch = 32, maximumPolls = 8, maximumCompletions = 256} = {}) {
    if (!gl || typeof gl.createBuffer !== 'function' || typeof nowMs !== 'function') throw Error('Invalid RenderHAL platform')
    this.gl = gl; this.nowMs = nowMs
    this.maximumResources = positive(maximumResources, 65536, 'GL resource limit')
    this.maximumBatch = positive(maximumBatch, 128, 'upload batch limit')
    this.maximumPolls = positive(maximumPolls, 128, 'completion poll limit')
    this.maximumCompletions = positive(maximumCompletions, 4096, 'completion limit')
    this.preparedDraws = new WeakSet(); this.resources = new Map(); this.completions = new Set(); this.listeners = new Set()
    this.programs = new Map(); this.epoch = 1; this.serial = 0; this.lost = false; this.destroyed = false
    this.metrics = {uploads: 0, uploadFailures: 0, drawCalls: 0, completionPolls: 0,
      blockingFinishes: 0, maximumFinishMs: 0, peakResources: 0, peakCompletions: 0, validationQueries: 0}
    this.configure()
    this.onLost = event => { if (event && event.preventDefault) event.preventDefault(); this.contextLost() }
    this.onRestored = () => this.contextRestored()
    if (gl.canvas && typeof gl.canvas.addEventListener === 'function') {
      gl.canvas.addEventListener('webglcontextlost', this.onLost)
      gl.canvas.addEventListener('webglcontextrestored', this.onRestored)
    }
  }
  configure() {
    const gl = this.gl
    this.webgl2 = typeof gl.fenceSync === 'function'
    this.fragmentDepth = this.webgl2 || !!gl.getExtension('EXT_frag_depth')
    this.maximumTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE)
    this.timer = !this.webgl2 && gl.getExtension('EXT_disjoint_timer_query')
    this.timerTarget = this.timer && this.timer.getQueryEXT(this.timer.TIMESTAMP_EXT, this.timer.QUERY_COUNTER_BITS_EXT) > 0 ? 'timestamp' :
      this.timer && this.timer.getQueryEXT(this.timer.TIME_ELAPSED_EXT, this.timer.QUERY_COUNTER_BITS_EXT) > 0 ? 'elapsed' : null
  }
  usable() {
    if (this.destroyed) throw fault('renderer_destroyed', 'RenderHAL is destroyed')
    if (this.lost || this.gl.isContextLost()) { this.contextLost(); throw fault('context_lost', 'GL context is lost') }
  }
  onContextChange(listener) {
    if (typeof listener !== 'function') throw Error('Invalid context listener')
    this.listeners.add(listener); return () => this.listeners.delete(listener)
  }
  contextLost() {
    if (this.lost || this.destroyed) return
    this.lost = true; ++this.epoch
    // WebGL invalidates the old context's objects; never delete those handles
    // through a restored context or infer that one delete proved GPU drainage.
    this.resources.clear(); this.preparedDraws = new WeakSet(); this.programs.clear(); this.environmentPass = null
    for (const completion of this.completions) completion.resolve({epoch: completion.epoch, reason: 'context-lost'})
    this.completions.clear()
    for (const listener of this.listeners) listener({lost: true, epoch: this.epoch})
  }
  contextRestored() {
    if (!this.lost || this.destroyed || this.gl.isContextLost()) return
    this.configure(); this.lost = false
    for (const listener of this.listeners) listener({lost: false, epoch: this.epoch})
  }
  checkUpload(item) {
    if (!item || !['buffer', 'texture'].includes(item.kind)) throw Error('Invalid upload kind')
    const bytes = positive(item.bytes, Number.MAX_SAFE_INTEGER, 'upload bytes')
    if (item.kind === 'buffer') {
      if (!['vertex', 'index'].includes(item.target) || !ArrayBuffer.isView(item.data) || item.data.byteLength !== bytes ||
          item.target === 'index' && (!(item.data instanceof Uint16Array) || bytes % 2)) throw Error('Invalid buffer upload')
    } else {
      positive(item.width, this.maximumTextureSize, 'texture width'); positive(item.height, this.maximumTextureSize, 'texture height')
      if (item.mipmaps && !this.webgl2 || bytes !== rgbaBytes(item.width, item.height, item.mipmaps)) throw Error('RGBA8 texture quote differs from its shape')
      if (item.pixels) {
        if (!ArrayBuffer.isView(item.pixels) || item.pixels.BYTES_PER_ELEMENT !== 1 || item.pixels.byteLength !== item.width * item.height * 4)
          throw Error('Invalid RGBA8 pixels')
      } else if (!item.image || item.image.width !== item.width || item.image.height !== item.height || !item.image.native)
        throw Error('Invalid uploadable image lease')
    }
  }
  canUpload(count = 1) {
    return Number.isInteger(count) && count > 0 && count <= this.maximumBatch && !this.destroyed && !this.lost &&
      this.completions.size < this.maximumCompletions && this.resources.size + count <= this.maximumResources
  }
  canRetire() { return !this.destroyed && (this.lost || this.completions.size < this.maximumCompletions) }
  uploadBatch(items) {
    this.usable()
    if (!Array.isArray(items) || !items.length || items.length > this.maximumBatch) throw Error('Invalid upload batch size')
    if (this.resources.size + items.length > this.maximumResources) throw fault('gpu_capacity', 'GL handle limit is full')
    if (this.completions.size >= this.maximumCompletions) throw fault('gpu_capacity', 'GL completion limit is full')
    for (const item of items) this.checkUpload(item)
    const gl = this.gl, handles = [], epoch = this.epoch
    let error = null
    try {
      for (const item of items) {
        const native = item.kind === 'buffer' ? gl.createBuffer() : gl.createTexture()
        if (!native) throw fault('gpu_allocation', 'GL resource allocation failed')
        const handle = Object.freeze({id: ++this.serial, epoch, kind: item.kind, bytes: item.bytes})
        const row = {kind: item.kind, target: item.target, bytes: item.bytes, width: item.width, height: item.height,
          native, handle, state: 'resident'}
        // Keep only GL metadata, never caller payloads or producer closures.
        this.resources.set(handle, row); handles.push(handle)
        if (item.kind === 'buffer') {
          const target = item.target === 'index' ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER
          gl.bindBuffer(target, native); gl.bufferData(target, item.data, gl.STATIC_DRAW)
        } else {
          gl.bindTexture(gl.TEXTURE_2D, native)
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
          gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
          if (item.pixels) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, item.width, item.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, item.pixels)
          else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, item.image.native)
          if (item.mipmaps) gl.generateMipmap(gl.TEXTURE_2D)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, item.mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        }
      }
    } catch (failure) { error = failure }
    // One validation boundary per bounded upload batch, never per draw. An
    // HTML/native Image load callback does not guarantee texImage2D succeeded.
    try {
      // Successful batches issue one query. Failed batches drain the finite
      // error set so a previous error cannot poison an unrelated later upload.
      for (let remaining = 8; remaining; --remaining) {
        const code = gl.getError(); ++this.metrics.validationQueries
        if (code === gl.NO_ERROR) break
        if (!error) error = fault('gpu_upload', 'GL upload batch failed: ' + code)
      }
    } catch (failure) { error = error || failure }
    if (gl.isContextLost() || this.epoch !== epoch) {
      this.contextLost(); error = fault('context_lost', 'Context lost during upload')
    }
    ++this.metrics.uploads
    this.metrics.peakResources = Math.max(this.metrics.peakResources, this.resources.size)
    if (error) ++this.metrics.uploadFailures
    if (this.lost) return {accepted: false, error, handles: [], completion: Promise.resolve({epoch, reason: 'context-lost'})}
    if (error) for (const handle of handles) this.resources.get(handle).state = 'retiring'
    const completion = this.fence(error ? handles : [])
    if (this.lost) return {accepted: false, error: fault('context_lost', 'Context lost during completion setup'), handles: [], completion}
    return {accepted: !error, error, handles: Object.freeze(handles), completion}
  }
  resource(handle, kind) {
    const row = this.resources.get(handle)
    if (!row || handle.epoch !== this.epoch || row.state !== 'resident' || kind && row.kind !== kind)
      throw fault('stale_gpu_handle', 'Unknown, retiring or stale GL handle')
    return row
  }
  retire(handles) {
    if (!Array.isArray(handles) || handles.length > this.maximumBatch) throw Error('Invalid retirement batch')
    if (!handles.length) return Promise.resolve({epoch: this.epoch, reason: 'empty'})
    if (this.lost) return Promise.resolve({epoch: this.epoch, reason: 'context-lost'})
    this.usable()
    if (this.completions.size >= this.maximumCompletions) throw fault('gpu_capacity', 'GL completion limit is full')
    if (new Set(handles).size !== handles.length) throw Error('Duplicate retirement handle')
    const rows = handles.map(handle => this.resource(handle))
    for (const row of rows) row.state = 'retiring'
    return this.fence(handles.slice())
  }
  fence(retiring) {
    const gl = this.gl, completion = {epoch: this.epoch, retiring, sync: null, query: null, mode: 'finish'}
    const promise = new Promise((resolve, reject) => { completion.resolve = resolve; completion.reject = reject })
    // Allocation failure must retain physical credit. Pressure/destroy can use
    // the explicit, measured finish fallback instead of fabricating a receipt.
    try {
      if (this.webgl2) {
        completion.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
        if (completion.sync) completion.mode = 'sync'
      } else if (this.timerTarget) {
        completion.query = this.timer.createQueryEXT()
        if (completion.query) {
          if (this.timerTarget === 'timestamp') this.timer.queryCounterEXT(completion.query, this.timer.TIMESTAMP_EXT)
          else { this.timer.beginQueryEXT(this.timer.TIME_ELAPSED_EXT, completion.query); this.timer.endQueryEXT(this.timer.TIME_ELAPSED_EXT) }
          completion.mode = 'query'
        }
      }
    } catch (_) { completion.mode = 'finish' }
    this.completions.add(completion)
    try { gl.flush() } catch (_) { completion.mode = 'finish' }
    this.metrics.peakCompletions = Math.max(this.metrics.peakCompletions, this.completions.size)
    if (gl.isContextLost()) this.contextLost()
    return promise
  }
  complete(completion, reason) {
    const gl = this.gl
    for (const handle of completion.retiring) {
      const row = this.resources.get(handle)
      if (!row) continue
      if (row.kind === 'buffer') gl.deleteBuffer(row.native); else gl.deleteTexture(row.native)
      this.resources.delete(handle)
    }
    if (completion.sync) gl.deleteSync(completion.sync)
    if (completion.query) this.timer.deleteQueryEXT(completion.query)
    this.completions.delete(completion); completion.resolve({epoch: completion.epoch, reason})
  }
  poll() {
    if (this.destroyed || this.lost) return
    if (this.gl.isContextLost()) { this.contextLost(); return }
    const gl = this.gl
    let count = 0
    const limit = Math.min(this.maximumPolls, this.completions.size)
    for (const completion of this.completions) {
      if (++count > limit) break
      ++this.metrics.completionPolls
      try {
        if (completion.mode === 'sync') {
          const status = gl.clientWaitSync(completion.sync, 0, 0)
          if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) this.complete(completion, 'fence')
          else if (status === gl.WAIT_FAILED) completion.mode = 'finish'
        } else if (completion.mode === 'query') {
          // Availability proves completion even if a disjoint event invalidates
          // the elapsed-time value. No duration is read or used as a receipt.
          if (this.timer.getQueryObjectEXT(completion.query, this.timer.QUERY_RESULT_AVAILABLE_EXT)) this.complete(completion, 'query')
        }
      } catch (_) { completion.mode = 'finish' }
      // A broken or slow receipt must not starve later receipts in the bounded
      // polling window. Physical credit is retained until a real completion.
      if (this.completions.delete(completion)) this.completions.add(completion)
    }
    if (gl.isContextLost()) this.contextLost()
  }
  finishPending(reason) {
    if (!['pressure', 'destroy'].includes(reason)) throw Error('Blocking finish requires pressure or destroy')
    if (!this.completions.size || this.lost) return
    if (this.gl.isContextLost()) { this.contextLost(); return }
    const began = this.nowMs(); this.gl.finish()
    ++this.metrics.blockingFinishes
    this.metrics.maximumFinishMs = Math.max(this.metrics.maximumFinishMs, this.nowMs() - began)
    if (this.gl.isContextLost()) { this.contextLost(); return }
    for (const completion of this.completions) this.complete(completion, 'finish-' + reason)
  }
  setViewport(width, height) {
    this.usable(); positive(width, 32768, 'viewport width'); positive(height, 32768, 'viewport height')
    this.gl.viewport(0, 0, width, height)
  }
  prepareDraw(draw) {
    this.validateDraw(draw)
    this.preparedDraws.add(draw)
  }
  validateDraw(draw) {
    const positions = this.resource(draw.positions, 'buffer'), uv = this.resource(draw.uv, 'buffer')
    const cell = this.resource(draw.cell, 'buffer'), indices = this.resource(draw.indices, 'buffer')
    const cellBytes = draw.cellType === 'uint8' ? 2 : 8
    if (draw.cellType !== undefined && !['uint8', 'float32'].includes(draw.cellType) ||
        [positions, uv, cell].some(row => row.target !== 'vertex') || indices.target !== 'index' ||
        !Number.isInteger(draw.count) || draw.count < 1 || draw.count % 3 || draw.count * 2 > indices.bytes ||
        !Number.isInteger(draw.vertexCount) || draw.vertexCount < 1 || positions.bytes < draw.vertexCount * (draw.shaded ? 16 : 12) ||
        uv.bytes < draw.vertexCount * 8 || cell.bytes < draw.vertexCount * cellBytes) throw Error('Invalid draw buffer extents')
    finite(draw.origin, 3, 'relative origin')
    if (!Array.isArray(draw.bindings) || draw.bindings.length !== 4 ||
        draw.previous && (!Array.isArray(draw.previous) || draw.previous.length !== 4)) throw Error('Four imagery bindings required')
    if (draw.mix !== undefined && (!Number.isFinite(draw.mix) || draw.mix < 0 || draw.mix > 1)) throw Error('Invalid fade')
    for (const binding of draw.bindings.concat(draw.previous || [])) { this.resource(binding.texture, 'texture'); finite(binding.rect, 4, 'ancestor rectangle') }
  }
  drawBatch(frame) {
    const {projection, draws, clearColor = [0.02, 0.04, 0.07, 1], logDepth = 0, cull = 'none'} = frame
    this.usable(); finite(projection, 16, 'projection'); finite(clearColor, 4, 'clear color')
    if (!Array.isArray(draws) || draws.length > 65536 || !Number.isFinite(logDepth) || logDepth < 0 ||
        !['none', 'cw', 'ccw'].includes(cull)) throw Error('Invalid draw batch')
    for (const draw of draws) if (!this.preparedDraws.has(draw)) this.validateDraw(draw)
    const gl = this.gl, shaded = draws.length && !!draws[0].shaded, key = (logDepth > 0 ? 1 : 0) + (shaded ? 2 : 0)
    let program = this.programs.get(key)
    if (!program) { program = createSurfaceProgram(gl, {quadrantAttribute: true, logDepth: logDepth > 0, shaded}); this.programs.set(key, program) }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.disable(gl.BLEND)
    if (cull === 'none') gl.disable(gl.CULL_FACE)
    else { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(cull === 'cw' ? gl.CW : gl.CCW) }
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true)
    gl.clearColor(...clearColor); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    if (frame.environment || frame.overlays) {
      if (!this.environmentPass) this.environmentPass = new ViewerEnvironment(gl)
      this.environmentPass.background(frame)
      if (cull !== 'none') gl.enable(gl.CULL_FACE)
    }
    gl.useProgram(program.program)
    gl.uniformMatrix4fv(program.uniforms.projection, false, projection)
    if (shaded) {
      const e = frame.environment
      gl.uniform1f(program.uniforms.radius, frame.radius || 0); gl.uniform1f(program.uniforms.mode, frame.debug && frame.debug.mode === 'height' ? 1 : 0)
      gl.uniform1f(program.uniforms.light, e && e.enabled && e.sunEnabled ? 1 : 0)
      gl.uniform3fv(program.uniforms.sun, e ? sunDirection(e) : [0,0,1])
      gl.uniform1f(program.uniforms.fog, e && e.enabled && e.fogEnabled ? .00002 * e.fogDensityMultiplier : 0)
    }
    if (logDepth > 0) gl.uniform1f(program.uniforms.log_depth, logDepth)
    for (let index = 0; index < 4; ++index) {
      gl.uniform1i(program.uniforms['texture' + index], index); gl.uniform1i(program.uniforms['old' + index], index + 4)
    }
    const rects = new Float32Array(16), previousRects = new Float32Array(16)
    // The environment pass can change GL state between frames. Within a
    // surface batch, consecutive terrain fragments share layouts and tiles.
    const boundTextures = []
    let lastDraw
    const bindTexture = (unit, handle) => {
      if (boundTextures[unit] === handle) return
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, this.resources.get(handle).native)
      boundTextures[unit] = handle
    }
    for (const draw of draws) {
      for (const [name, handle, size] of [['position', draw.positions, 3], ['uv', draw.uv, 2], ['cell', draw.cell, 2]]) {
        if (lastDraw && (name === 'uv' && draw.uv === lastDraw.uv ||
            name === 'cell' && draw.cell === lastDraw.cell && draw.cellType === lastDraw.cellType)) continue
        gl.bindBuffer(gl.ARRAY_BUFFER, this.resources.get(handle).native)
        if (!lastDraw) gl.enableVertexAttribArray(program.attributes[name])
        gl.vertexAttribPointer(program.attributes[name], size, name === 'cell' && draw.cellType === 'uint8' ? gl.UNSIGNED_BYTE : gl.FLOAT, false, name === 'position' && shaded ? 16 : 0, 0)
      }
      if (shaded) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.resources.get(draw.positions).native)
        gl.enableVertexAttribArray(program.attributes.normal); gl.vertexAttribPointer(program.attributes.normal, 4, gl.BYTE, true, 16, 12)
        gl.uniform3fv(program.uniforms.world, draw.worldOrigin)
      }
      if (!lastDraw || draw.indices !== lastDraw.indices) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.resources.get(draw.indices).native)
      gl.uniform3fv(program.uniforms.origin, draw.origin); gl.uniform1f(program.uniforms.mix, draw.mix === undefined ? 1 : draw.mix)
      for (let index = 0; index < 4; ++index) {
        const current = draw.bindings[index], previous = draw.previous ? draw.previous[index] : current
        bindTexture(index,current.texture)
        bindTexture(index + 4,previous.texture)
        rects.set(current.rect, index * 4); previousRects.set(previous.rect, index * 4)
      }
      gl.uniform4fv(program.uniforms['rect[0]'], rects); gl.uniform4fv(program.uniforms['old_rect[0]'], previousRects)
      gl.drawElements(gl.TRIANGLES, draw.count, gl.UNSIGNED_SHORT, 0); ++this.metrics.drawCalls
      lastDraw = draw
    }
    if (this.environmentPass) this.environmentPass.overlays(frame)
    if (gl.isContextLost()) { this.contextLost(); return false }
    return true
  }
  destroy() {
    if (this.resources.size || this.completions.size) throw fault('gpu_owned', 'RenderHAL still owns resources or completions')
    if (this.destroyed) return
    if (!this.lost) for (const program of this.programs.values()) program.destroy()
    if (this.environmentPass && !this.lost) this.environmentPass.destroy()
    this.environmentPass = null; this.programs.clear(); this.destroyed = true; this.listeners.clear()
    const canvas = this.gl.canvas
    if (canvas && typeof canvas.removeEventListener === 'function') {
      canvas.removeEventListener('webglcontextlost', this.onLost); canvas.removeEventListener('webglcontextrestored', this.onRestored)
    }
  }
  stats() {
    let fallbackCompletions = 0
    for (const completion of this.completions) if (completion.mode === 'finish') ++fallbackCompletions
    return {...this.metrics, resources: this.resources.size, completions: this.completions.size, programs: this.programs.size,
      fallbackCompletions, maximumResources: this.maximumResources,
      epoch: this.epoch, lost: this.lost, destroyed: this.destroyed,
      retirementMode: this.webgl2 ? 'fence' : this.timerTarget ? 'timer-query' : 'blocking-pressure-fallback'}
  }
}

module.exports = {WebGLRenderHAL}
