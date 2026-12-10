'use strict'
const {rgbaBytes} = require('../../sdk/js/imagery/texture_bytes')

const {ViewerEnvironment, sunDirection} = require('./viewer_environment')
const {createSurfaceProgram} = require('./lightweight_surface')
const {SurfaceVertexArrays, locations} = require('./surface_vertex_arrays')
const desktopWeb = typeof TERRA_DESKTOP_WEB === 'undefined' || TERRA_DESKTOP_WEB
const maximumIdleSurfaceVertexArrays = 512
const uploadCheckpointChanged = Symbol('upload checkpoint changed')

function fault(code, message) { return Object.assign(Error(message), {code}) }
function positive(value, maximum, label) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw Error('Invalid ' + label)
  return value
}
function finite(values, length, label) {
  if (!values || values.length !== length) throw Error('Invalid ' + label)
  for (let index = 0; index < length; ++index) if (!Number.isFinite(values[index])) throw Error('Nonfinite ' + label)
}

// Keep the uniform value last sent for this surface batch. Adjacent fragments
// can refer to different textures with identical sampling rectangles.
function updateRect(values, offset, rect) {
  if (values[offset] === rect[0] && values[offset + 1] === rect[1] &&
      values[offset + 2] === rect[2] && values[offset + 3] === rect[3]) return false
  values.set(rect, offset)
  return true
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
    this.programs = new Map(); this.epoch = 1; this.serial = 0; this.drawVersion = 0; this.blendEnd = 0; this.drainVersion = 0; this.lost = false; this.destroyed = false
    this.metrics = {uploads: 0, uploadFailures: 0, drawCalls: 0, landingCopies: 0, completionPolls: 0,
      blockingFinishes: 0, maximumFinishMs: 0, peakResources: 0, peakCompletions: 0, validationQueries: 0,
      uploadValidationGroups: 0, groupedUploadBatches: 0, peakValidationGroupBatches: 0}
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
    this.vertexArrays = this.webgl2 && typeof gl.createVertexArray === 'function' &&
      typeof gl.bindAttribLocation === 'function' ?
      new SurfaceVertexArrays(gl, this.resources, desktopWeb ? maximumIdleSurfaceVertexArrays : 0) : null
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
    this.vertexArrays = null
    this.landingTarget = null
    // WebGL invalidates the old context's objects; never delete those handles
    // through a restored context or infer that one delete proved GPU drainage.
    this.resources.clear(); this.preparedDraws = new WeakSet(); this.programs.clear(); this.environmentPass = null
    for (const completion of this.completions) completion.resolve({epoch: completion.epoch, reason: 'context-lost'})
    this.completions.clear()
    this.flushUploadGroup()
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
    const group = this.uploadGroup
    return (!this.validating || this.canJoinUploadGroup(count) &&
      group.policy === this.uploadGrouping.select() && (!group.policy.interactive || this.nowMs() < group.collectUntil)) &&
      Number.isInteger(count) && count > 0 && count <= this.maximumBatch && !this.destroyed && !this.lost &&
      (group && group.transferred || this.hasCompletionCredit()) && this.resources.size + count <= this.maximumResources
  }
  canJoinUploadGroup(count) {
    const group = this.uploadGroup
    return !!group && !group.closed && group.count + count <= group.policy.maximumEntries
  }
  get collectingUploads() { return !!this.uploadGroup && !this.uploadGroup.sealed }
  flushUploadGroup(acceptMore = false) {
    const group = this.uploadGroup
    if (!group) return
    if (!acceptMore) group.closed = true
    this.sealUploadGroup(group)
  }
  interruptUploadGroup() {
    if (!this.uploadGroup) return
    this.uploadGroup.interrupted = true
    this.flushUploadGroup()
  }
  hasCompletionCredit() {
    const group = this.uploadGroup
    const reserved = group && group.transferred && !group.sealed ? 1 : 0
    return this.completions.size + reserved < this.maximumCompletions
  }
  canRetire() { return !this.destroyed && (this.lost || this.hasCompletionCredit()) }
  uploadBatch(items, defer) {
    this.usable()
    if (!Array.isArray(items) || !items.length || items.length > this.maximumBatch) throw Error('Invalid upload batch size')
    if (this.validating && !(defer && this.canJoinUploadGroup(items.length)))
      throw fault('gpu_capacity', 'WebGL work is awaiting validation')
    if (this.resources.size + items.length > this.maximumResources) throw fault('gpu_capacity', 'GL handle limit is full')
    if (!(this.uploadGroup && this.uploadGroup.transferred) && !this.hasCompletionCredit())
      throw fault('gpu_capacity', 'GL completion limit is full')
    for (const item of items) this.checkUpload(item)
    // canUpload gates newly admitted work during a policy transition. An
    // already selected batch keeps the group’s original admission and receipt.
    const policy = defer && this.webgl2 && this.validateAfterFence && this.uploadGrouping &&
      (this.uploadGroup ? this.uploadGroup.policy : this.uploadGrouping.select())
    const grouped = policy && items.length <= policy.maximumEntries
    const gl = this.gl, handles = [], epoch = this.epoch
    let error = null
    try {
      for (const item of items) {
        const native = item.kind === 'buffer' ? gl.createBuffer() : gl.createTexture()
        if (!native) throw fault('gpu_allocation', 'GL resource allocation failed')
        const handle = Object.freeze({id: ++this.serial, epoch, kind: item.kind, bytes: item.bytes})
        const row = {kind: item.kind, target: item.target, bytes: item.bytes, width: item.width, height: item.height,
          native, handle, state: grouped ? 'uploading' : 'resident'}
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
          if (this.webgl2 && gl.texStorage2D) {
            const levels = item.mipmaps ? 1 + Math.floor(Math.log2(Math.max(item.width, item.height))) : 1
            gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, item.width, item.height)
            if (item.pixels) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, item.width, item.height, gl.RGBA, gl.UNSIGNED_BYTE, item.pixels)
            else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, item.image.native)
          } else if (item.pixels) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, item.width, item.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, item.pixels)
          else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, item.image.native)
          if (item.mipmaps) gl.generateMipmap(gl.TEXTURE_2D)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, item.mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        }
      }
    } catch (failure) { error = failure }
    if (grouped && this.epoch === epoch) return this.groupUpload(items.length, handles, error, epoch, policy)
    const validate = confirmed => this.finishUpload(handles, this.uploadError(error, epoch), confirmed, epoch)
    if (error || !defer || !this.validateAfterFence || !this.webgl2)
      return validate()
    this.validating = true
    const drawAtUpload = this.drawVersion
    const confirmed = this.fence([])
    const ready = confirmed.then(() => this.validateAfterFence(() => {
      this.validating = false
      if (this.epoch !== epoch || this.lost)
        return {accepted:false,handles:[],error:fault('context_lost','Context changed before upload validation'),completion:confirmed}
      return validate(confirmed)
    }, drawAtUpload, epoch))
    return {ready,completion:ready.then(result=>result.completion)}
  }
  uploadError(error, epoch) {
    const gl = this.gl
    if (this.epoch !== epoch || this.lost) return fault('context_lost', 'Context lost during upload')
    try {
      // Drain the finite error set so a failed group cannot poison its successor.
      for (let remaining = 8; remaining; --remaining) {
        const code = gl.getError(); ++this.metrics.validationQueries
        if (code === gl.NO_ERROR) break
        if (!error) error = fault('gpu_upload', 'GL upload batch failed: ' + code)
      }
    } catch (failure) { error = error || failure }
    if (gl.isContextLost()) this.contextLost()
    return this.epoch !== epoch ? fault('context_lost', 'Context lost during upload') : error
  }
  finishUpload(handles, error, confirmed, epoch) {
    ++this.metrics.uploads
    this.metrics.peakResources = Math.max(this.metrics.peakResources, this.resources.size)
    if (error) ++this.metrics.uploadFailures
    if (this.epoch !== epoch || this.lost)
      return {accepted:false, error, handles:[], completion:confirmed || Promise.resolve({epoch, reason:'context-lost'})}
    for (const handle of handles) {
      const row = this.resources.get(handle)
      if (!error) row.state = 'resident'
      else if (confirmed) {
        // No later draw can reference an unpublished handle.
        if (row.kind === 'buffer') this.gl.deleteBuffer(row.native); else this.gl.deleteTexture(row.native)
        this.resources.delete(handle)
      } else row.state = 'retiring'
    }
    const completion = confirmed || this.fence(error ? handles : [])
    if (this.lost) return {accepted:false, error:fault('context_lost', 'Context lost during completion setup'), handles:[], completion}
    return {accepted:!error, error, handles:Object.freeze(handles), completion}
  }
  groupUpload(count, handles, error, epoch, policy) {
    let group = this.uploadGroup, transferStarted
    if (!group) {
      const collectUntil = policy.interactive ? this.nowMs() + policy.delayMs : Infinity
      group = {epoch, policy, collectUntil, count:0, batches:[], error:null, timer:null, sealed:false, closed:false,
        drawVersion:this.drawVersion}
      if (policy.interactive) {
        group.transferred = new Promise(resolve => { group.resolveTransfer = resolve })
        transferStarted = new Promise(resolve => { group.resolveTransferStarted = resolve })
      }
      this.uploadGroup = group; this.validating = true
      group.timer = this.uploadGrouping.schedule(() => this.sealUploadGroup(group), policy.delayMs)
    }
    let resolve
    const ready = new Promise(done => { resolve = done })
    const batch = {handles, resolve}
    group.batches.push(batch); group.count += count; group.error = group.error || error
    group.drawVersion = this.drawVersion
    // Interactive groups close before issuing their shared fence. Idle
    // producers can return their own payload credit while the group grows.
    const transferred = batch.transferred = group.transferred || this.fence([])
    if (group.error || group.count === group.policy.maximumEntries) this.flushUploadGroup()
    return {ready, transferred, transferStarted, completion:ready.then(result => result.completion)}
  }
  sealUploadGroup(group) {
    if (group.sealed) return
    group.sealed = true
    if (group.policy.interactive) group.closed = true
    this.uploadGrouping.cancel(group.timer)
    if (group.transferred) {
      // This fence also covers draws already submitted when the group closed.
      group.drawVersion = this.drawVersion
      group.resolveTransfer(this.lost || group.epoch !== this.epoch ?
        {epoch:group.epoch, reason:'context-lost'} : this.fence([]))
      group.resolveTransferStarted()
    }
    const finish = error => {
      group.closed = true
      ++this.metrics.uploadValidationGroups
      this.metrics.groupedUploadBatches += group.batches.length
      this.metrics.peakValidationGroupBatches = Math.max(this.metrics.peakValidationGroupBatches, group.batches.length)
      this.uploadGroup = null; this.validating = false
      for (const batch of group.batches)
        batch.resolve(this.finishUpload(batch.handles, error, batch.transferred, group.epoch))
    }
    this.checkUploadGroup(group).then(finish, finish)
  }
  async checkUploadGroup(group) {
    for (;;) {
      // Wait for the batch to receive its fence even if creating that fence
      // caused synchronous context loss.
      await Promise.resolve()
      const count = group.batches.length
      await (group.transferred || Promise.all(group.batches.map(batch => batch.transferred)))
      const query = () => {
        // WebGL error state belongs to the context. Never consume errors
        // from a later upload before its own fence can prove it completed.
        if (group.batches.length !== count) return uploadCheckpointChanged
        group.closed = true
        return this.uploadError(group.error, group.epoch)
      }
      if (group.batches.length !== count) continue
      const error = this.lost || this.epoch !== group.epoch ? query() :
        await this.validateAfterFence(query, group.drawVersion, group.epoch, () => group.interrupted, !group.policy.interactive)
      if (error !== uploadCheckpointChanged) return error
    }
  }
  resource(handle, kind) {
    const row = this.resources.get(handle)
    if (!row || handle.epoch !== this.epoch || row.state !== 'resident' || kind && row.kind !== kind)
      throw fault('stale_gpu_handle', 'Unknown, retiring or stale GL handle')
    return row
  }
  retire(handles, maximumVertexArrayDeletes = Infinity) {
    if (!Array.isArray(handles) || handles.length > this.maximumBatch) throw Error('Invalid retirement batch')
    if (!handles.length) return Promise.resolve({epoch: this.epoch, reason: 'empty'})
    if (this.lost) return Promise.resolve({epoch: this.epoch, reason: 'context-lost'})
    this.usable()
    if (!this.hasCompletionCredit()) throw fault('gpu_capacity', 'GL completion limit is full')
    const retiring = new Set(handles)
    if (retiring.size !== handles.length) throw Error('Duplicate retirement handle')
    const rows = handles.map(handle => this.resource(handle))
    // Idle vertex arrays can share an index or UV buffer. Release them before
    // requesting its fence, with a bounded number of GL calls per frame step.
    if (this.vertexArrays && !this.vertexArrays.releaseRetiring(retiring, maximumVertexArrayDeletes)) return null
    for (const row of rows) row.state = 'retiring'
    return this.fence(handles.slice())
  }
  fence(retiring) { return this.startFence(retiring).promise }
  startFence(retiring) {
    const gl = this.gl, completion = {epoch: this.epoch, retiring, sync: null, query: null, mode: 'finish'}
    completion.promise = new Promise(resolve => { completion.resolve = resolve })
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
    return completion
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
  poll(complete = true) {
    if (this.destroyed || this.lost) return
    if (this.gl.isContextLost()) { this.contextLost(); return }
    if (!complete) return
    const gl = this.gl
    let count = 0
    const limit = Math.min(this.maximumPolls, this.completions.size)
    for (const completion of this.completions) {
      if (++count > limit) break
      ++this.metrics.completionPolls
      try {
        if (completion.mode === 'sync') {
          const status = gl.clientWaitSync(completion.sync, 0, 0)
          if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
            this.complete(completion, 'fence')
          }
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
    if (reason === 'destroy') this.flushUploadGroup()
    ++this.drainVersion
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
    if (desktopWeb && this.landingTarget && (this.landingTarget.width !== width || this.landingTarget.height !== height))
      this.releaseLandingTarget()
    this.gl.viewport(0, 0, width, height)
  }
  initializeLandingTarget(reserveBytes) {
    const gl = this.gl
    if (!desktopWeb || !this.webgl2 || typeof gl.getContextAttributes !== 'function' || this.landingTarget) return
    const attributes = gl.getContextAttributes(), width = gl.drawingBufferWidth, height = gl.drawingBufferHeight
    // The existing reserve charges 12 bytes per default pixel. Add one RGBA8
    // color and one depth attachment only where both can fit at this viewport.
    if (!attributes || attributes.antialias || attributes.alpha || attributes.stencil || !width || !height ||
        20 * width * height + 65536 > reserveBytes) return
    const depthBits = gl.getParameter(gl.DEPTH_BITS)
    if (depthBits !== 16 && depthBits !== 24) return
    const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), draw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)
    const bound = gl.getParameter(gl.RENDERBUFFER_BINDING)
    const framebuffer = gl.createFramebuffer(), color = gl.createRenderbuffer(), depth = gl.createRenderbuffer()
    this.landingTarget = {framebuffer, color, depth, width, height, token:null}
    try {
      if (!framebuffer || !color || !depth) { this.releaseLandingTarget(); return }
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
      gl.bindRenderbuffer(gl.RENDERBUFFER, color)
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color)
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth)
      gl.renderbufferStorage(gl.RENDERBUFFER, depthBits === 24 ? gl.DEPTH24_STENCIL8 : gl.DEPTH_COMPONENT16, width, height)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, depthBits === 24 ? gl.DEPTH_STENCIL_ATTACHMENT : gl.DEPTH_ATTACHMENT,
        gl.RENDERBUFFER, depth)
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) this.releaseLandingTarget()
    } finally {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw)
      gl.bindRenderbuffer(gl.RENDERBUFFER, bound)
    }
  }
  releaseLandingTarget() {
    const target = this.landingTarget
    if (!target) return
    this.landingTarget = null
    if (this.lost) return
    const gl = this.gl
    gl.deleteFramebuffer(target.framebuffer)
    gl.deleteRenderbuffer(target.color)
    gl.deleteRenderbuffer(target.depth)
  }
  drawLandingChunk(frame, target, first, last) {
    if (target !== this.landingTarget) return false
    const gl = this.gl, stencil = gl.isEnabled(gl.STENCIL_TEST)
    if (stencil) gl.disable(gl.STENCIL_TEST)
    try { return this.drawBatch(frame, {target, first, last}) }
    finally {
      if (!this.lost) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        if (stencil) gl.enable(gl.STENCIL_TEST)
      }
    }
  }
  prepareDraw(draw, positionKey, usesPosition) {
    this.validateDraw(draw)
    this.preparedDraws.add(draw)
    return this.vertexArrays ? this.vertexArrays.prepare(draw, positionKey, usesPosition) : false
  }
  releaseDraw(draw) {
    this.preparedDraws.delete(draw)
    if (this.vertexArrays) this.vertexArrays.release(draw)
  }
  validateDraw(draw) {
    const positions = this.resource(draw.positions, 'buffer'), uv = this.resource(draw.uv, 'buffer')
    const cell = this.resource(draw.cell, 'buffer'), indices = this.resource(draw.indices, 'buffer')
    const cellType = draw.cellType, cellBytes = cellType === 'uint8' ? 2 : 8
    if (cellType !== undefined && cellType !== 'uint8' && cellType !== 'float32' ||
        positions.target !== 'vertex' || uv.target !== 'vertex' || cell.target !== 'vertex' || indices.target !== 'index' ||
        !Number.isInteger(draw.count) || draw.count < 1 || draw.count % 3 || draw.count * 2 > indices.bytes ||
        !Number.isInteger(draw.vertexCount) || draw.vertexCount < 1 || positions.bytes < draw.vertexCount * (draw.shaded ? 16 : 12) ||
        uv.bytes < draw.vertexCount * 8 || cell.bytes < draw.vertexCount * cellBytes) throw Error('Invalid draw buffer extents')
    finite(draw.origin, 3, 'relative origin')
    if (!Array.isArray(draw.bindings) || draw.bindings.length !== 4 ||
        draw.previous && (!Array.isArray(draw.previous) || draw.previous.length !== 4)) throw Error('Four imagery bindings required')
    if (draw.mix !== undefined && (!Number.isFinite(draw.mix) || draw.mix < 0 || draw.mix > 1)) throw Error('Invalid fade')
    this.validateBindings(draw.bindings)
    if (draw.previous) this.validateBindings(draw.previous)
  }
  validateBindings(bindings) {
    for (let index = 0; index < 4; ++index) {
      const binding = bindings[index]
      this.resource(binding.texture, 'texture')
      finite(binding.rect, 4, 'ancestor rectangle')
    }
  }
  surfaceProgram(shaded, logarithmic, heightColor = shaded) {
    const key = (logarithmic ? 1 : 0) + (shaded ? 2 : 0) + (heightColor ? 4 : 0)
    let program = this.programs.get(key)
    if (!program) {
      program = createSurfaceProgram(this.gl, {quadrantAttribute:true, logDepth:logarithmic, shaded, heightColor,
        locations:this.vertexArrays ? locations : undefined})
      this.programs.set(key, program)
    }
    return program
  }
  prewarmGlobePrograms() {
    for (const logarithmic of [false, true]) {
      if (this.lost || this.destroyed) break
      try { this.surfaceProgram(true, logarithmic, !desktopWeb || !this.webgl2) }
      catch (_) {
        // If an unused variant fails to compile, its normal draw still owns
        // reporting the error. Do not make the current projection unavailable.
        if (this.gl.isContextLost()) this.contextLost()
      }
    }
  }
  drawBatch(frame, offscreen) {
    const {projection, draws, clearColor = [0.02, 0.04, 0.07, 1], logDepth = 0, cull = 'none'} = frame
    const rootDepthPrefix = desktopWeb && frame.rootDepthPrefix !== undefined ? frame.rootDepthPrefix : 0
    this.usable(); finite(projection, 16, 'projection'); finite(clearColor, 4, 'clear color')
    if (!Array.isArray(draws) || draws.length > 65536 || !Number.isFinite(logDepth) || logDepth < 0 ||
        desktopWeb && (!Number.isInteger(rootDepthPrefix) || rootDepthPrefix < 0 || rootDepthPrefix > draws.length) ||
        !['none', 'cw', 'ccw'].includes(cull)) throw Error('Invalid draw batch')
    const gl = this.gl, retained = desktopWeb && !offscreen && frame.landingToken && this.landingTarget
    if (retained && retained.token === frame.landingToken && retained.width === gl.drawingBufferWidth &&
        retained.height === gl.drawingBufferHeight) {
      const {width, height} = retained
      retained.token = null
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, retained.framebuffer)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
      ++this.metrics.landingCopies
      return this.finishDraw(frame)
    }
    for (const draw of draws) if (!this.preparedDraws.has(draw)) this.validateDraw(draw)
    const shaded = Boolean(draws.length && draws[0].shaded)
    const heightMode = shaded && frame.debug && frame.debug.mode === 'height'
    const heightColor = shaded && (!desktopWeb || !this.webgl2 || Boolean(heightMode))
    const program = this.surfaceProgram(shaded, logDepth > 0, heightColor)
    gl.bindFramebuffer(gl.FRAMEBUFFER, offscreen ? offscreen.target.framebuffer : null)
    gl.disable(gl.BLEND)
    if (cull === 'none') gl.disable(gl.CULL_FACE)
    else { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(cull === 'cw' ? gl.CW : gl.CCW) }
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true)
    if (!offscreen || offscreen.first) {
      gl.clearColor(...clearColor); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      if (frame.environment || frame.overlays) {
        if (!this.environmentPass) this.environmentPass = new ViewerEnvironment(gl)
        this.environmentPass.background(frame)
        if (cull !== 'none') gl.enable(gl.CULL_FACE)
      }
    }
    gl.useProgram(program.program)
    gl.uniformMatrix4fv(program.uniforms.projection, false, projection)
    if (heightColor) {
      gl.uniform1f(program.uniforms.radius, frame.radius || 0)
      gl.uniform1f(program.uniforms.mode, heightMode ? 1 : 0)
    }
    if (shaded) {
      const e = frame.environment
      gl.uniform1f(program.uniforms.light, e && e.enabled && e.sunEnabled ? 1 : 0)
      gl.uniform3fv(program.uniforms.sun, e ? sunDirection(e) : [0,0,1])
      gl.uniform1f(program.uniforms.fog, e && e.enabled && e.fogEnabled ? .00002 * e.fogDensityMultiplier : 0)
    }
    if (logDepth > 0) gl.uniform1f(program.uniforms.log_depth, logDepth)
    if (!desktopWeb || !program.samplersAssigned) {
      for (let index = 0; index < 4; ++index) {
        gl.uniform1i(program.uniforms['texture' + index], index); gl.uniform1i(program.uniforms['old' + index], index + 4)
      }
      if (desktopWeb) program.samplersAssigned = true
    }
    const rects = new Float32Array(16), previousRects = new Float32Array(16)
    const scalarOrigin = desktopWeb && typeof gl.uniform3f === 'function'
    const originUniform = desktopWeb && !scalarOrigin ? new Float32Array(3) : null
    // The environment pass can change GL state between frames. Within a
    // surface batch, consecutive terrain fragments share layouts and tiles.
    const boundTextures = []
    let lastDraw, boundArray, lastMix
    const bindTexture = (unit, handle) => {
      if (boundTextures[unit] === handle) return
      const row = this.resources.get(handle)
      if (!row || handle.epoch !== this.epoch || row.state !== 'resident' || row.kind !== 'texture')
        throw fault('stale_gpu_handle', 'Unknown, retiring or stale GL handle')
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, row.native)
      boundTextures[unit] = handle
    }
    let depthPrefix = rootDepthPrefix || -1
    try {
      for (const draw of draws) {
        // Root colors fill gaps in the moving cut. Keep its own depth tests
        // coherent, then give every covered pixel to the selected terrain.
        if (desktopWeb && depthPrefix-- === 0) gl.clear(gl.DEPTH_BUFFER_BIT)
        const mesh = this.vertexArrays && this.vertexArrays.draws.get(draw)
        if (mesh && mesh.shaded === shaded) {
          gl.bindVertexArray(mesh.vao)
          boundArray = mesh
        } else {
          if (boundArray) { gl.bindVertexArray(null); lastDraw = null; boundArray = null }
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
          }
          if (!lastDraw || draw.indices !== lastDraw.indices) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.resources.get(draw.indices).native)
        }
        if (desktopWeb ? heightMode : shaded) gl.uniform3fv(program.uniforms.world, draw.worldOrigin)
        const origin = draw.origin, previousOrigin = desktopWeb && lastDraw && lastDraw.origin
        if (!previousOrigin || !Object.is(origin[0], previousOrigin[0]) ||
            !Object.is(origin[1], previousOrigin[1]) || !Object.is(origin[2], previousOrigin[2])) {
          // WebGL converts the camera-relative coordinates at submission.
          if (scalarOrigin) gl.uniform3f(program.uniforms.origin, origin[0], origin[1], origin[2])
          else {
            if (originUniform) originUniform.set(origin)
            gl.uniform3fv(program.uniforms.origin, originUniform || origin)
          }
        }
        const mix = draw.mix === undefined ? 1 : draw.mix
        if (mix !== lastMix) { gl.uniform1f(program.uniforms.mix, mix); lastMix = mix }
        let rectChanged = !lastDraw, previousChanged = !lastDraw
        const bindings = draw.bindings
        const sameBindings = desktopWeb && draw.immutableBindings && lastDraw && bindings === lastDraw.bindings
        // Initialize all samplers once for the batch. Only a fade samples
        // previous imagery after that first draw.
        const bindPrevious = !desktopWeb || !lastDraw || mix < 1
        if (!sameBindings || bindPrevious) {
          for (let index = 0; index < 4; ++index) {
            const current = bindings[index]
            if (!sameBindings) {
              bindTexture(index,current.texture)
              if (updateRect(rects, index * 4, current.rect)) rectChanged = true
            }
            if (bindPrevious) {
              const previous = draw.previous ? draw.previous[index] : current
              bindTexture(index+4,previous.texture)
              if (updateRect(previousRects,index*4,previous.rect)) previousChanged = true
            }
          }
        }
        if (rectChanged) gl.uniform4fv(program.uniforms['rect[0]'], rects)
        if (previousChanged) gl.uniform4fv(program.uniforms['old_rect[0]'], previousRects)
        gl.drawElements(gl.TRIANGLES, draw.count, gl.UNSIGNED_SHORT, 0); ++this.metrics.drawCalls
        lastDraw = draw
      }
    } finally { if (boundArray) gl.bindVertexArray(null) }
    if (this.environmentPass && (!offscreen || offscreen.last)) this.environmentPass.overlays(frame)
    if (offscreen) {
      if (gl.isContextLost()) { this.contextLost(); return false }
      return true
    }
    return this.finishDraw(frame)
  }
  finishDraw(frame) {
    if (this.gl.isContextLost()) { this.contextLost(); return false }
    ++this.drawVersion
    this.lastDrawAt = this.nowMs()
    this.blendEnd = frame.blendEnd || 0
    if (desktopWeb && this.onValidationDraw) this.onValidationDraw()
    return !desktopWeb || !this.lost
  }
  destroy() {
    if (this.resources.size || this.completions.size || this.validating || (this.vertexArrays && this.vertexArrays.meshes.size))
      throw fault('gpu_owned', 'RenderHAL still owns resources or completions')
    if (this.destroyed) return
    if (desktopWeb) this.releaseLandingTarget()
    if (!this.lost) for (const program of this.programs.values()) program.destroy()
    if (this.environmentPass && !this.lost) this.environmentPass.destroy()
    this.environmentPass = null; this.programs.clear(); this.destroyed = true; this.listeners.clear()
    const canvas = this.gl.canvas
    if (canvas && typeof canvas.removeEventListener === 'function') {
      canvas.removeEventListener('webglcontextlost', this.onLost); canvas.removeEventListener('webglcontextrestored', this.onRestored)
    }
  }
  needsBlockingCompletion() {
    if (!this.completions.size) return false
    for (const completion of this.completions) if (completion.mode === 'finish') return true
    return false
  }
  hasPollableCompletion() {
    if (!this.completions.size) return false
    for (const completion of this.completions) if (completion.mode !== 'finish') return true
    return false
  }
  stats() {
    let fallbackCompletions = 0
    for (const completion of this.completions) if (completion.mode === 'finish') ++fallbackCompletions
    return {...this.metrics, resources: this.resources.size, completions: this.completions.size, programs: this.programs.size,
      fallbackCompletions, maximumResources: this.maximumResources, vertexArrays: this.vertexArrays ? this.vertexArrays.meshes.size : 0,
      vertexArrayRebindings: this.vertexArrays ? this.vertexArrays.rebindings : 0,
      epoch: this.epoch, lost: this.lost, destroyed: this.destroyed,
      retirementMode: this.webgl2 ? 'fence' : this.timerTarget ? 'timer-query' : 'blocking-pressure-fallback'}
  }
}

module.exports = {WebGLRenderHAL}
