'use strict'
const {rgbaBytes} = require('../../sdk/js/imagery/texture_bytes')
const {getSubtileIndexTable, DEFAULT_DIMENSION, DESKTOP_MAX_SUBTILE_DEPTH, MINI_MAX_SUBTILE_DEPTH} = require('../../sdk/js/terrain/subtile_index_table')
const {ViewerEnvironment, sunDirection} = require('./viewer_environment')
const {createSurfaceProgram} = require('./lightweight_surface')
const {SurfaceVertexArrays, locations} = require('./surface_vertex_arrays')
const desktopWeb = typeof TERRA_DESKTOP_WEB === 'undefined' || TERRA_DESKTOP_WEB
const maxIdleVao = 512, ckChg = Symbol('u')
const fault = (code, msg) => Object.assign(Error(msg), {code})
const pos = (v, mx, l) => { if (!Number.isSafeInteger(v) || v < 1 || v > mx) throw Error('Invalid ' + l); return v }
const fin = (a, n, l) => { if (!a || a.length !== n) throw Error('Invalid ' + l); for (let i = 0; i < n; ++i) if (!Number.isFinite(a[i])) throw Error('Nonfinite ' + l) }
const updR = (v, o, r) => v[o] === r[0] && v[o + 1] === r[1] && v[o + 2] === r[2] && v[o + 3] === r[3] ? false : (v.set(r, o), true)

class WebGLRenderHAL {
  constructor(gl, {nowMs, maximumResources = 8192, maximumBatch = 32, maximumPolls = 8, maximumCompletions = 256} = {}) {
    if (!gl || typeof gl.createBuffer !== 'function' || typeof nowMs !== 'function') throw Error('Invalid RenderHAL')
    Object.assign(this, {gl, nowMs, maximumResources: pos(maximumResources, 65536, 'GL'), maximumBatch: pos(maximumBatch, 128, 'batch'),
      maximumPolls: pos(maximumPolls, 128, 'polls'), maximumCompletions: pos(maximumCompletions, 4096, 'completions'),
      preparedDraws: new WeakSet(), resources: new Map(), completions: new Set(), listeners: new Set(),
      programs: new Map(), subtileBuffers: new Map(), subtileIndexBytes: 0,
      epoch: 1, serial: 0, drawVersion: 0, blendEnd: 0, drainVersion: 0, lost: false, destroyed: false,
      metrics: {uploads: 0, uploadFailures: 0, drawCalls: 0, subtileDrawCalls: 0, landingCopies: 0, completionPolls: 0,
        blockingFinishes: 0, maximumFinishMs: 0, peakResources: 0, peakCompletions: 0, validationQueries: 0,
        uploadValidationGroups: 0, groupedUploadBatches: 0, peakValidationGroupBatches: 0}})
    this.configure()
    this.onLost = e => { if (e && e.preventDefault) e.preventDefault(); this.contextLost() }
    this.onRestored = () => this.contextRestored()
    if (gl.canvas && typeof gl.canvas.addEventListener === 'function') {
      gl.canvas.addEventListener('webglcontextlost', this.onLost); gl.canvas.addEventListener('webglcontextrestored', this.onRestored)
    }
  }
  configure() {
    const g = this.gl
    this.webgl2 = typeof g.fenceSync === 'function'
    this.vertexArrays = this.webgl2 && typeof g.createVertexArray === 'function' && typeof g.bindAttribLocation === 'function' ?
      new SurfaceVertexArrays(g, this.resources, desktopWeb ? maxIdleVao : 0) : null
    this.fragmentDepth = this.webgl2 || !!g.getExtension('EXT_frag_depth')
    this.maximumTextureSize = g.getParameter(g.MAX_TEXTURE_SIZE)
    const tm = this.timer = !this.webgl2 && g.getExtension('EXT_disjoint_timer_query')
    this.timerTarget = tm && tm.getQueryEXT(tm.TIMESTAMP_EXT, tm.QUERY_COUNTER_BITS_EXT) > 0 ? 'timestamp' :
      tm && tm.getQueryEXT(tm.TIME_ELAPSED_EXT, tm.QUERY_COUNTER_BITS_EXT) > 0 ? 'elapsed' : null
  }
  usable() {
    if (this.destroyed) throw fault('renderer_destroyed', 'destroyed')
    if (this.lost || this.gl.isContextLost()) { this.contextLost(); throw fault('context_lost', 'lost') }
  }
  onContextChange(fn) { if (typeof fn !== 'function') throw Error('listener'); this.listeners.add(fn); return () => this.listeners.delete(fn) }
  contextLost() {
    if (this.lost || this.destroyed) return
    this.lost = true; ++this.epoch; this.vertexArrays = this.landingTarget = this.environmentPass = null
    this.resources.clear(); this.preparedDraws = new WeakSet(); this.programs.clear(); this.subtileBuffers.clear(); this.subtileIndexBytes = 0
    for (const c of this.completions) c.resolve({epoch: c.epoch, reason: 'context-lost'})
    this.completions.clear(); this.flushUploadGroup()
    for (const f of this.listeners) f({lost: true, epoch: this.epoch})
  }
  contextRestored() {
    if (!this.lost || this.destroyed || this.gl.isContextLost()) return
    this.configure(); this.lost = false
    for (const f of this.listeners) f({lost: false, epoch: this.epoch})
  }
  checkUpload(it) {
    if (!it || (it.kind !== 'buffer' && it.kind !== 'texture')) throw Error('kind')
    const b = pos(it.bytes, Number.MAX_SAFE_INTEGER, 'bytes')
    if (it.kind === 'buffer') {
      if ((it.target !== 'vertex' && it.target !== 'index') || !ArrayBuffer.isView(it.data) || it.data.byteLength !== b ||
          it.target === 'index' && (!(it.data instanceof Uint16Array) || b % 2)) throw Error('Invalid buffer upload')
    } else {
      pos(it.width, this.maximumTextureSize, 'w'); pos(it.height, this.maximumTextureSize, 'h')
      if (it.mipmaps && !this.webgl2 || b !== rgbaBytes(it.width, it.height, it.mipmaps)) throw Error('texture')
      if (it.pixels) { if (!ArrayBuffer.isView(it.pixels) || it.pixels.BYTES_PER_ELEMENT !== 1 || it.pixels.byteLength !== it.width * it.height * 4) throw Error('pixels') }
      else if (!it.image || it.image.width !== it.width || it.image.height !== it.height || !it.image.native) throw Error('image')
    }
  }
  canUpload(n = 1) {
    const g = this.uploadGroup
    return (!this.validating || this.canJoinUploadGroup(n) && g.policy === this.uploadGrouping.select() && (!g.policy.interactive || this.nowMs() < g.collectUntil)) &&
      Number.isInteger(n) && n > 0 && n <= this.maximumBatch && !this.destroyed && !this.lost &&
      (g && g.transferred || this.hasCompletionCredit()) && this.resources.size + n <= this.maximumResources
  }
  canJoinUploadGroup(n) { const g = this.uploadGroup; return !!g && !g.closed && g.count + n <= g.policy.maximumEntries }
  get collectingUploads() { return !!this.uploadGroup && !this.uploadGroup.sealed }
  flushUploadGroup(more = false) { const g = this.uploadGroup; if (!g) return; if (!more) g.closed = true; this.sealUploadGroup(g) }
  interruptUploadGroup() { if (!this.uploadGroup) return; this.uploadGroup.interrupted = true; this.flushUploadGroup() }
  hasCompletionCredit() { const g = this.uploadGroup; return this.completions.size + (g && g.transferred && !g.sealed ? 1 : 0) < this.maximumCompletions }
  canRetire() { return !this.destroyed && (this.lost || this.hasCompletionCredit()) }
  uploadBatch(items, defer) {
    this.usable()
    if (!Array.isArray(items) || !items.length || items.length > this.maximumBatch) throw Error('batch')
    if (this.validating && !(defer && this.canJoinUploadGroup(items.length))) throw fault('gpu_capacity', 'validating')
    if (this.resources.size + items.length > this.maximumResources) throw fault('gpu_capacity', 'handle limit')
    if (!(this.uploadGroup && this.uploadGroup.transferred) && !this.hasCompletionCredit()) throw fault('gpu_capacity', 'completion limit')
    for (const it of items) this.checkUpload(it)
    const pol = defer && this.webgl2 && this.validateAfterFence && this.uploadGrouping && (this.uploadGroup ? this.uploadGroup.policy : this.uploadGrouping.select())
    const grp = pol && items.length <= pol.maximumEntries, g = this.gl, hs = [], ep = this.epoch
    let err = null
    try {
      for (const it of items) {
        const nat = it.kind === 'buffer' ? g.createBuffer() : g.createTexture()
        if (!nat) throw fault('gpu_allocation', 'alloc')
        const h = Object.freeze({id: ++this.serial, epoch: ep, kind: it.kind, bytes: it.bytes})
        this.resources.set(h, {kind: it.kind, target: it.target, bytes: it.bytes, width: it.width, height: it.height, native: nat, handle: h, state: grp ? 'uploading' : 'resident'})
        hs.push(h)
        if (it.kind === 'buffer') {
          const tg = it.target === 'index' ? g.ELEMENT_ARRAY_BUFFER : g.ARRAY_BUFFER
          g.bindBuffer(tg, nat); g.bufferData(tg, it.data, g.STATIC_DRAW)
        } else {
          g.bindTexture(g.TEXTURE_2D, nat); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false)
          g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); g.pixelStorei(g.UNPACK_COLORSPACE_CONVERSION_WEBGL, g.NONE)
          if (this.webgl2 && g.texStorage2D) {
            const lv = it.mipmaps ? 1 + Math.floor(Math.log2(Math.max(it.width, it.height))) : 1
            g.texStorage2D(g.TEXTURE_2D, lv, g.RGBA8, it.width, it.height)
            g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, it.width, it.height, g.RGBA, g.UNSIGNED_BYTE, it.pixels || it.image.native)
          } else if (it.pixels) g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, it.width, it.height, 0, g.RGBA, g.UNSIGNED_BYTE, it.pixels)
          else g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, it.image.native)
          if (it.mipmaps) g.generateMipmap(g.TEXTURE_2D)
          g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, it.mipmaps ? g.LINEAR_MIPMAP_LINEAR : g.LINEAR)
          g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR)
          g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE)
        }
      }
    } catch (f) { err = f }
    if (grp && this.epoch === ep) return this.groupUpload(items.length, hs, err, ep, pol)
    const val = cf => this.finishUpload(hs, this.uploadError(err, ep), cf, ep)
    if (err || !defer || !this.validateAfterFence || !this.webgl2) return val()
    this.validating = true; const dv = this.drawVersion, cf = this.fence([])
    const ready = cf.then(() => this.validateAfterFence(() => {
      this.validating = false
      return this.epoch !== ep || this.lost ? {accepted: false, handles: [], error: fault('context_lost', 'lost'), completion: cf} : val(cf)
    }, dv, ep))
    return {ready, completion: ready.then(r => r.completion)}
  }
  uploadError(err, ep) {
    const g = this.gl; if (this.epoch !== ep || this.lost) return fault('context_lost', 'lost')
    try {
      for (let r = 8; r; --r) {
        const c = g.getError(); ++this.metrics.validationQueries
        if (c === g.NO_ERROR) break; if (!err) err = fault('gpu_upload', 'GL ' + c)
      }
    } catch (f) { err = err || f }
    if (g.isContextLost()) this.contextLost()
    return this.epoch !== ep ? fault('context_lost', 'lost') : err
  }
  finishUpload(hs, err, cf, ep) {
    ++this.metrics.uploads; this.metrics.peakResources = Math.max(this.metrics.peakResources, this.resources.size)
    if (err) ++this.metrics.uploadFailures
    if (this.epoch !== ep || this.lost) return {accepted: false, error: err, handles: [], completion: cf || Promise.resolve({epoch: ep, reason: 'context-lost'})}
    for (const h of hs) {
      const r = this.resources.get(h)
      if (!err) r.state = 'resident'
      else if (cf) { r.kind === 'buffer' ? this.gl.deleteBuffer(r.native) : this.gl.deleteTexture(r.native); this.resources.delete(h) }
      else r.state = 'retiring'
    }
    const completion = cf || this.fence(err ? hs : [])
    return this.lost ? {accepted: false, error: fault('context_lost', 'lost'), handles: [], completion} : {accepted: !err, error: err, handles: Object.freeze(hs), completion}
  }
  groupUpload(n, hs, err, ep, pol) {
    let g = this.uploadGroup, ts
    if (!g) {
      g = {epoch: ep, policy: pol, collectUntil: pol.interactive ? this.nowMs() + pol.delayMs : Infinity, count: 0, batches: [], error: null, timer: null, sealed: false, closed: false, drawVersion: this.drawVersion}
      if (pol.interactive) { g.transferred = new Promise(r => { g.resolveTransfer = r }); ts = new Promise(r => { g.resolveTransferStarted = r }) }
      this.uploadGroup = g; this.validating = true; g.timer = this.uploadGrouping.schedule(() => this.sealUploadGroup(g), pol.delayMs)
    }
    let resolve; const ready = new Promise(r => { resolve = r }), b = {handles: hs, resolve}
    g.batches.push(b); g.count += n; g.error = g.error || err; g.drawVersion = this.drawVersion
    const tr = b.transferred = g.transferred || this.fence([])
    if (g.error || g.count === g.policy.maximumEntries) this.flushUploadGroup()
    return {ready, transferred: tr, transferStarted: ts, completion: ready.then(r => r.completion)}
  }
  sealUploadGroup(g) {
    if (g.sealed) return; g.sealed = true; if (g.policy.interactive) g.closed = true; this.uploadGrouping.cancel(g.timer)
    if (g.transferred) {
      g.drawVersion = this.drawVersion
      g.resolveTransfer(this.lost || g.epoch !== this.epoch ? {epoch: g.epoch, reason: 'context-lost'} : this.fence([]))
      g.resolveTransferStarted()
    }
    const fin = err => {
      g.closed = true; ++this.metrics.uploadValidationGroups; this.metrics.groupedUploadBatches += g.batches.length
      this.metrics.peakValidationGroupBatches = Math.max(this.metrics.peakValidationGroupBatches, g.batches.length)
      this.uploadGroup = null; this.validating = false
      for (const b of g.batches) b.resolve(this.finishUpload(b.handles, err, b.transferred, g.epoch))
    }
    this.checkUploadGroup(g).then(fin, fin)
  }
  async checkUploadGroup(g) {
    for (;;) {
      await Promise.resolve(); const n = g.batches.length
      await (g.transferred || Promise.all(g.batches.map(b => b.transferred)))
      const q = () => g.batches.length !== n ? ckChg : (g.closed = true, this.uploadError(g.error, g.epoch))
      if (g.batches.length !== n) continue
      const e = this.lost || this.epoch !== g.epoch ? q() : await this.validateAfterFence(q, g.drawVersion, g.epoch, () => g.interrupted, !g.policy.interactive)
      if (e !== ckChg) return e
    }
  }
  resource(h, kind) {
    const r = this.resources.get(h)
    if (!r || h.epoch !== this.epoch || r.state !== 'resident' || kind && r.kind !== kind) throw fault('stale_gpu_handle', 'stale or retiring handle')
    return r
  }
  retire(hs, maxDel = Infinity) {
    if (!Array.isArray(hs) || hs.length > this.maximumBatch) throw Error('retire')
    if (!hs.length) return Promise.resolve({epoch: this.epoch, reason: 'empty'})
    if (this.lost) return Promise.resolve({epoch: this.epoch, reason: 'context-lost'})
    this.usable(); if (!this.hasCompletionCredit()) throw fault('gpu_capacity', 'completion limit')
    const set = new Set(hs); if (set.size !== hs.length) throw Error('dup')
    const rows = hs.map(h => this.resource(h))
    if (this.vertexArrays && !this.vertexArrays.releaseRetiring(set, maxDel)) return null
    for (const r of rows) r.state = 'retiring'
    return this.fence(hs.slice())
  }
  fence(ret) { return this.startFence(ret).promise }
  startFence(ret) {
    const g = this.gl, c = {epoch: this.epoch, retiring: ret, sync: null, query: null, mode: 'finish'}
    c.promise = new Promise(r => { c.resolve = r })
    try {
      if (this.webgl2) { c.sync = g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0); if (c.sync) c.mode = 'sync' }
      else if (this.timerTarget) {
        c.query = this.timer.createQueryEXT()
        if (c.query) {
          if (this.timerTarget === 'timestamp') this.timer.queryCounterEXT(c.query, this.timer.TIMESTAMP_EXT)
          else { this.timer.beginQueryEXT(this.timer.TIME_ELAPSED_EXT, c.query); this.timer.endQueryEXT(this.timer.TIME_ELAPSED_EXT) }
          c.mode = 'query'
        }
      }
    } catch (_) { c.mode = 'finish' }
    this.completions.add(c); try { g.flush() } catch (_) { c.mode = 'finish' }
    this.metrics.peakCompletions = Math.max(this.metrics.peakCompletions, this.completions.size)
    if (g.isContextLost()) this.contextLost()
    return c
  }
  complete(c, reason) {
    const g = this.gl
    for (const h of c.retiring) { const r = this.resources.get(h); if (!r) continue; r.kind === 'buffer' ? g.deleteBuffer(r.native) : g.deleteTexture(r.native); this.resources.delete(h) }
    if (c.sync) g.deleteSync(c.sync); if (c.query) this.timer.deleteQueryEXT(c.query)
    this.completions.delete(c); c.resolve({epoch: c.epoch, reason})
  }
  poll(done = true) {
    if (this.destroyed || this.lost) return
    if (this.gl.isContextLost()) { this.contextLost(); return }
    if (!done) return
    const g = this.gl, lim = Math.min(this.maximumPolls, this.completions.size); let n = 0
    for (const c of this.completions) {
      if (++n > lim) break; ++this.metrics.completionPolls
      try {
        if (c.mode === 'sync') {
          const s = g.clientWaitSync(c.sync, 0, 0)
          if (s === g.ALREADY_SIGNALED || s === g.CONDITION_SATISFIED) this.complete(c, 'fence')
          else if (s === g.WAIT_FAILED) c.mode = 'finish'
        } else if (c.mode === 'query' && this.timer.getQueryObjectEXT(c.query, this.timer.QUERY_RESULT_AVAILABLE_EXT)) this.complete(c, 'query')
      } catch (_) { c.mode = 'finish' }
      if (this.completions.delete(c)) this.completions.add(c)
    }
    if (g.isContextLost()) this.contextLost()
  }
  finishPending(reason) {
    if (reason !== 'pressure' && reason !== 'destroy') throw Error('Requires pressure or destroy')
    if (reason === 'destroy') this.flushUploadGroup()
    ++this.drainVersion; if (!this.completions.size || this.lost) return
    if (this.gl.isContextLost()) { this.contextLost(); return }
    const t0 = this.nowMs(); this.gl.finish(); ++this.metrics.blockingFinishes
    this.metrics.maximumFinishMs = Math.max(this.metrics.maximumFinishMs, this.nowMs() - t0)
    if (this.gl.isContextLost()) { this.contextLost(); return }
    for (const c of this.completions) this.complete(c, 'finish-' + reason)
  }
  setViewport(w, h) {
    this.usable(); pos(w, 32768, 'w'); pos(h, 32768, 'h')
    if (desktopWeb && this.landingTarget && (this.landingTarget.width !== w || this.landingTarget.height !== h)) this.releaseLandingTarget()
    this.gl.viewport(0, 0, w, h)
  }
  initializeLandingTarget(resB) {
    const g = this.gl
    if (!desktopWeb || !this.webgl2 || typeof g.getContextAttributes !== 'function' || this.landingTarget) return
    const at = g.getContextAttributes(), w = g.drawingBufferWidth, h = g.drawingBufferHeight
    if (!at || at.antialias || at.alpha || at.stencil || !w || !h || 20 * w * h + 65536 > resB) return
    const db = g.getParameter(g.DEPTH_BITS); if (db !== 16 && db !== 24) return
    const rd = g.getParameter(g.READ_FRAMEBUFFER_BINDING), dr = g.getParameter(g.DRAW_FRAMEBUFFER_BINDING), bd = g.getParameter(g.RENDERBUFFER_BINDING)
    const fb = g.createFramebuffer(), col = g.createRenderbuffer(), dep = g.createRenderbuffer()
    this.landingTarget = {framebuffer: fb, color: col, depth: dep, width: w, height: h, token: null}
    try {
      if (!fb || !col || !dep) { this.releaseLandingTarget(); return }
      g.bindFramebuffer(g.FRAMEBUFFER, fb); g.bindRenderbuffer(g.RENDERBUFFER, col); g.renderbufferStorage(g.RENDERBUFFER, g.RGBA8, w, h)
      g.framebufferRenderbuffer(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.RENDERBUFFER, col)
      g.bindRenderbuffer(g.RENDERBUFFER, dep); g.renderbufferStorage(g.RENDERBUFFER, db === 24 ? g.DEPTH24_STENCIL8 : g.DEPTH_COMPONENT16, w, h)
      g.framebufferRenderbuffer(g.FRAMEBUFFER, db === 24 ? g.DEPTH_STENCIL_ATTACHMENT : g.DEPTH_ATTACHMENT, g.RENDERBUFFER, dep)
      if (g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE) this.releaseLandingTarget()
    } finally { g.bindFramebuffer(g.READ_FRAMEBUFFER, rd); g.bindFramebuffer(g.DRAW_FRAMEBUFFER, dr); g.bindRenderbuffer(g.RENDERBUFFER, bd) }
  }
  releaseLandingTarget() {
    const t = this.landingTarget; if (!t) return; this.landingTarget = null; if (this.lost) return
    const g = this.gl; g.deleteFramebuffer(t.framebuffer); g.deleteRenderbuffer(t.color); g.deleteRenderbuffer(t.depth)
  }
  drawLandingChunk(f, t, first, last) {
    if (t !== this.landingTarget) return false
    const g = this.gl, st = g.isEnabled(g.STENCIL_TEST); if (st) g.disable(g.STENCIL_TEST)
    try { return this.drawBatch(f, {target: t, first, last}) }
    finally { if (!this.lost) { g.bindFramebuffer(g.FRAMEBUFFER, null); if (st) g.enable(g.STENCIL_TEST) } }
  }
  ensureSubtileIndexBuffer(k, d = DEFAULT_DIMENSION, tbl = null) {
    this.usable(); const key = d + ':' + k; let e = this.subtileBuffers.get(key); if (e) return e
    const lv = (tbl || getSubtileIndexTable(Math.max(k, desktopWeb ? DESKTOP_MAX_SUBTILE_DEPTH : MINI_MAX_SUBTILE_DEPTH), d)).levels[k]
    if (!lv) throw Error('depth')
    const g = this.gl, nat = g.createBuffer(); if (!nat) throw fault('gpu_allocation', 'alloc')
    g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, nat); g.bufferData(g.ELEMENT_ARRAY_BUFFER, lv.indices, g.STATIC_DRAW)
    e = {native: nat, bytes: lv.bytes, indexCount: lv.indices.length, k, dimension: d}
    this.subtileBuffers.set(key, e); this.subtileIndexBytes += lv.bytes; return e
  }
  ensureSubtileIndexBuffers(md = desktopWeb ? DESKTOP_MAX_SUBTILE_DEPTH : MINI_MAX_SUBTILE_DEPTH, d = DEFAULT_DIMENSION) {
    this.usable(); const tbl = getSubtileIndexTable(md, d)
    for (let k = 1; k <= md; ++k) this.ensureSubtileIndexBuffer(k, d, tbl)
    return this.subtileIndexBytes
  }
  prepareDraw(d, pk, up) {
    this.validateDraw(d); this.preparedDraws.add(d)
    return this.vertexArrays && !Array.isArray(d.subtiles) ? this.vertexArrays.prepare(d, pk, up) : false
  }
  releaseDraw(d) { this.preparedDraws.delete(d); if (this.vertexArrays) this.vertexArrays.release(d) }
  validateDraw(d) {
    const p = this.resource(d.positions, 'buffer'), u = this.resource(d.uv, 'buffer')
    if (p.target !== 'vertex' || u.target !== 'vertex' || !Number.isInteger(d.vertexCount) || d.vertexCount < 1 ||
        p.bytes < d.vertexCount * (d.shaded ? 16 : 12) || u.bytes < d.vertexCount * 8) throw Error('extents')
    fin(d.origin, 3, 'origin')
    if (d.mix !== undefined && (!Number.isFinite(d.mix) || d.mix < 0 || d.mix > 1)) throw Error('fade')
    if (Array.isArray(d.subtiles)) {
      const dm = d.subtileDimension || DEFAULT_DIMENSION, mx = dm * dm * 3
      for (const s of d.subtiles) {
        this.resource(s.texture, 'texture'); fin(s.rect, 4, 'xform')
        if (s.previousTexture) { this.resource(s.previousTexture, 'texture'); fin(s.previousRect || s.rect, 4, 'xform') }
        if (s.mix !== undefined && (!Number.isFinite(s.mix) || s.mix < 0 || s.mix > 1)) throw Error('fade')
        if (!Number.isInteger(s.offset) || s.offset < 0 || !Number.isInteger(s.count) || s.count < 3 || s.count % 3) throw Error('slice')
        if (s.indices) { const i = this.resource(s.indices, 'buffer'); if (i.target !== 'index' || (s.offset + s.count) * 2 > i.bytes) throw Error('idx') }
        else if (!Number.isInteger(s.k) || s.k < 1 || (1 << s.k) > dm || s.offset + s.count > mx) throw Error('depth')
      }
      return
    }
    const c = this.resource(d.cell, 'buffer'), i = this.resource(d.indices, 'buffer'), ct = d.cellType
    if (ct !== undefined && ct !== 'uint8' && ct !== 'float32' || c.target !== 'vertex' || i.target !== 'index' ||
        !Number.isInteger(d.count) || d.count < 1 || d.count % 3 || d.count * 2 > i.bytes || c.bytes < d.vertexCount * (ct === 'uint8' ? 2 : 8)) throw Error('extents')
    if (!Array.isArray(d.bindings) || d.bindings.length !== 4 || d.previous && (!Array.isArray(d.previous) || d.previous.length !== 4)) throw Error('bindings')
    this.validateBindings(d.bindings); if (d.previous) this.validateBindings(d.previous)
  }
  validateBindings(bs) { for (let i = 0; i < 4; ++i) { this.resource(bs[i].texture, 'texture'); fin(bs[i].rect, 4, 'rect') } }
  surfaceProgram(sh, lg, hc = sh, sub = false) {
    const k = (lg ? 1 : 0) + (sh ? 2 : 0) + (hc ? 4 : 0) + (sub ? 8 : 0)
    let p = this.programs.get(k)
    if (!p) this.programs.set(k, p = createSurfaceProgram(this.gl, {quadrantAttribute: !sub, subtile: sub, logDepth: lg, shaded: sh, heightColor: hc, locations: this.vertexArrays ? locations : undefined}))
    return p
  }
  prewarmGlobePrograms() {
    for (const s of [false, true]) for (const l of [false, true]) {
      if (this.lost || this.destroyed) break
      try { this.surfaceProgram(true, l, !desktopWeb || !this.webgl2, s) } catch (_) { if (this.gl.isContextLost()) this.contextLost() }
    }
  }
  drawBatch(frame, off) {
    const {projection, draws, clearColor = [0.02, 0.04, 0.07, 1], logDepth = 0, cull = 'none'} = frame
    const rdp = desktopWeb && frame.rootDepthPrefix !== undefined ? frame.rootDepthPrefix : 0
    this.usable(); fin(projection, 16, 'proj'); fin(clearColor, 4, 'clear')
    if (!Array.isArray(draws) || draws.length > 65536 || !Number.isFinite(logDepth) || logDepth < 0 ||
        desktopWeb && (!Number.isInteger(rdp) || rdp < 0 || rdp > draws.length) || !['none', 'cw', 'ccw'].includes(cull)) throw Error('batch')
    const g = this.gl, ret = desktopWeb && !off && frame.landingToken && this.landingTarget
    if (ret && ret.token === frame.landingToken && ret.width === g.drawingBufferWidth && ret.height === g.drawingBufferHeight) {
      ret.token = null; g.bindFramebuffer(g.READ_FRAMEBUFFER, ret.framebuffer); g.bindFramebuffer(g.DRAW_FRAMEBUFFER, null)
      g.blitFramebuffer(0, 0, ret.width, ret.height, 0, 0, ret.width, ret.height, g.COLOR_BUFFER_BIT, g.NEAREST)
      g.bindFramebuffer(g.READ_FRAMEBUFFER, null); ++this.metrics.landingCopies; return this.finishDraw(frame)
    }
    for (const d of draws) if (!this.preparedDraws.has(d)) this.validateDraw(d)
    const sh = Boolean(draws.length && draws[0].shaded), hm = sh && frame.debug && frame.debug.mode === 'height'
    const hc = sh && (!desktopWeb || !this.webgl2 || Boolean(hm))
    g.bindFramebuffer(g.FRAMEBUFFER, off ? off.target.framebuffer : null); g.disable(g.BLEND)
    if (cull === 'none') g.disable(g.CULL_FACE); else { g.enable(g.CULL_FACE); g.cullFace(g.BACK); g.frontFace(cull === 'cw' ? g.CW : g.CCW) }
    g.enable(g.DEPTH_TEST); g.depthFunc(g.LEQUAL); g.depthMask(true)
    if (!off || off.first) {
      g.clearColor(...clearColor); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT)
      if (frame.environment || frame.overlays) {
        if (!this.environmentPass) this.environmentPass = new ViewerEnvironment(g)
        this.environmentPass.background(frame); if (cull !== 'none') g.enable(g.CULL_FACE)
      }
    }
    const rts = new Float32Array(16), prts = new Float32Array(16), tx = new Float32Array(4), ox = new Float32Array(4)
    const scO = desktopWeb && typeof g.uniform3f === 'function', orgU = desktopWeb && !scO ? new Float32Array(3) : null
    const sunV = sh ? (frame.environment ? sunDirection(frame.environment) : [0, 0, 1]) : null, bTex = []
    let actP = null, lastD, bArr, lastM, lastEl = null, txV = false, oxV = false
    const act = sub => {
      const p = this.surfaceProgram(sh, logDepth > 0, hc, sub); if (actP === p) return p
      actP = p; lastD = null; lastM = undefined; lastEl = null; txV = oxV = false
      g.useProgram(p.program); g.uniformMatrix4fv(p.uniforms.projection, false, projection)
      if (hc) { g.uniform1f(p.uniforms.radius, frame.radius || 0); g.uniform1f(p.uniforms.mode, hm ? 1 : 0) }
      if (sh) {
        const e = frame.environment; g.uniform1f(p.uniforms.light, e && e.enabled && e.sunEnabled ? 1 : 0)
        g.uniform3fv(p.uniforms.sun, sunV); g.uniform1f(p.uniforms.fog, e && e.enabled && e.fogEnabled ? .00002 * e.fogDensityMultiplier : 0)
      }
      if (logDepth > 0) g.uniform1f(p.uniforms.log_depth, logDepth)
      if (!desktopWeb || !p.samplersAssigned) {
        if (sub) { g.uniform1i(p.uniforms.texture0, 0); g.uniform1i(p.uniforms.old0, 1) }
        else for (let i = 0; i < 4; ++i) { g.uniform1i(p.uniforms['texture' + i], i); g.uniform1i(p.uniforms['old' + i], i + 4) }
        if (desktopWeb) p.samplersAssigned = true
      }
      return p
    }
    const resN = (h, k) => this.resource(h, k).native
    const bT = (u, h) => { if (bTex[u] !== h) { g.activeTexture(g.TEXTURE0 + u); g.bindTexture(g.TEXTURE_2D, resN(h, 'texture')); bTex[u] = h } }
    const setO = (p, d) => {
      if (desktopWeb ? hm : sh) g.uniform3fv(p.uniforms.world, d.worldOrigin)
      const o = d.origin, pv = desktopWeb && lastD && lastD.origin
      if (!pv || !Object.is(o[0], pv[0]) || !Object.is(o[1], pv[1]) || !Object.is(o[2], pv[2])) {
        if (scO) g.uniform3f(p.uniforms.origin, o[0], o[1], o[2])
        else { if (orgU) orgU.set(o); g.uniform3fv(p.uniforms.origin, orgU || o) }
      }
    }
    let dp = rdp || -1, defV = false
    try {
      for (const d of draws) {
        if (desktopWeb && dp-- === 0) g.clear(g.DEPTH_BUFFER_BIT)
        if (Array.isArray(d.subtiles)) {
          if (!d.subtiles.length) continue
          const p = act(true); defV = true
          if (bArr) { g.bindVertexArray(null); lastD = null; bArr = null; lastEl = null }
          g.bindBuffer(g.ARRAY_BUFFER, resN(d.positions, 'buffer'))
          if (!lastD) g.enableVertexAttribArray(p.attributes.position)
          g.vertexAttribPointer(p.attributes.position, 3, g.FLOAT, false, sh ? 16 : 0, 0)
          if (sh) { if (!lastD) g.enableVertexAttribArray(p.attributes.normal); g.vertexAttribPointer(p.attributes.normal, 4, g.BYTE, true, 16, 12) }
          if (!lastD || d.uv !== lastD.uv) {
            g.bindBuffer(g.ARRAY_BUFFER, resN(d.uv, 'buffer'))
            if (!lastD) g.enableVertexAttribArray(p.attributes.uv); g.vertexAttribPointer(p.attributes.uv, 2, g.FLOAT, false, 0, 0)
          }
          setO(p, d); const dm = d.subtileDimension || DEFAULT_DIMENSION, dM = d.mix ?? 1
          for (const s of d.subtiles) {
            const el = s.indices ? resN(s.indices, 'buffer') : this.ensureSubtileIndexBuffer(s.k, dm).native
            if (lastEl !== el) { g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, el); lastEl = el }
            bT(0, s.texture)
            if (!txV || updR(tx, 0, s.rect)) { g.uniform4fv(p.uniforms.tile_xform, tx); txV = true }
            const sm = s.mix ?? dM; if (sm !== lastM) { g.uniform1f(p.uniforms.mix, sm); lastM = sm }
            if (!desktopWeb || !oxV || sm < 1) {
              bT(1, s.previousTexture || s.texture)
              if (!oxV || updR(ox, 0, s.previousRect || s.rect)) { g.uniform4fv(p.uniforms.old_xform, ox); oxV = true }
            }
            g.drawElements(g.TRIANGLES, s.count, g.UNSIGNED_SHORT, s.byteOffset ?? s.offset * 2)
            ++this.metrics.drawCalls; ++this.metrics.subtileDrawCalls
          }
          lastD = d; continue
        }
        const p = act(false), m = this.vertexArrays && this.vertexArrays.draws.get(d)
        if (m && m.shaded === sh) { g.bindVertexArray(m.vao); bArr = m }
        else {
          if (bArr) { g.bindVertexArray(null); lastD = null; bArr = null }
          defV = true
          for (const [nm, h, sz] of [['position', d.positions, 3], ['uv', d.uv, 2], ['cell', d.cell, 2]]) {
            if (lastD && (nm === 'uv' && d.uv === lastD.uv || nm === 'cell' && d.cell === lastD.cell && d.cellType === lastD.cellType)) continue
            g.bindBuffer(g.ARRAY_BUFFER, this.resources.get(h).native); if (!lastD) g.enableVertexAttribArray(p.attributes[nm])
            g.vertexAttribPointer(p.attributes[nm], sz, nm === 'cell' && d.cellType === 'uint8' ? g.UNSIGNED_BYTE : g.FLOAT, false, nm === 'position' && sh ? 16 : 0, 0)
          }
          if (sh) { g.bindBuffer(g.ARRAY_BUFFER, this.resources.get(d.positions).native); g.enableVertexAttribArray(p.attributes.normal); g.vertexAttribPointer(p.attributes.normal, 4, g.BYTE, true, 16, 12) }
          if (!lastD || d.indices !== lastD.indices) g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, this.resources.get(d.indices).native)
        }
        setO(p, d); const mx = d.mix === undefined ? 1 : d.mix; if (mx !== lastM) { g.uniform1f(p.uniforms.mix, mx); lastM = mx }
        let rC = !lastD, pC = !lastD; const bs = d.bindings, same = desktopWeb && d.immutableBindings && lastD && bs === lastD.bindings, bP = !desktopWeb || !lastD || mx < 1
        if (!same || bP) for (let i = 0; i < 4; ++i) {
          const cur = bs[i]; if (!same) { bT(i, cur.texture); if (updR(rts, i * 4, cur.rect)) rC = true }
          if (bP) { const pv = d.previous ? d.previous[i] : cur; bT(i + 4, pv.texture); if (updR(prts, i * 4, pv.rect)) pC = true }
        }
        if (rC) g.uniform4fv(p.uniforms['rect[0]'], rts); if (pC) g.uniform4fv(p.uniforms['old_rect[0]'], prts)
        g.drawElements(g.TRIANGLES, d.count, g.UNSIGNED_SHORT, 0); ++this.metrics.drawCalls; lastD = d
      }
    } finally { if (bArr) g.bindVertexArray(null); if (defV && g.disableVertexAttribArray) for (let i = 0; i < 4; ++i) g.disableVertexAttribArray(i) }
    if (this.environmentPass && (!off || off.last)) this.environmentPass.overlays(frame)
    if (off) { if (g.isContextLost()) { this.contextLost(); return false } return true }
    return this.finishDraw(frame)
  }
  finishDraw(frame) {
    if (this.gl.isContextLost()) { this.contextLost(); return false }
    ++this.drawVersion; this.lastDrawAt = this.nowMs(); this.blendEnd = frame.blendEnd || 0
    if (desktopWeb && this.onValidationDraw) this.onValidationDraw()
    return !desktopWeb || !this.lost
  }
  destroy() {
    if (this.resources.size || this.completions.size || this.validating || (this.vertexArrays && this.vertexArrays.meshes.size))
      throw fault('gpu_owned', 'RenderHAL still owns resources')
    if (this.destroyed) return
    if (desktopWeb) this.releaseLandingTarget()
    if (!this.lost) {
      for (const p of this.programs.values()) p.destroy()
      for (const e of this.subtileBuffers.values()) this.gl.deleteBuffer(e.native)
    }
    this.subtileBuffers.clear(); this.subtileIndexBytes = 0
    if (this.environmentPass && !this.lost) this.environmentPass.destroy()
    this.environmentPass = null; this.programs.clear(); this.destroyed = true; this.listeners.clear()
    const c = this.gl.canvas
    if (c && typeof c.removeEventListener === 'function') { c.removeEventListener('webglcontextlost', this.onLost); c.removeEventListener('webglcontextrestored', this.onRestored) }
  }
  needsBlockingCompletion() { for (const c of this.completions) if (c.mode === 'finish') return true; return false }
  hasPollableCompletion() { for (const c of this.completions) if (c.mode !== 'finish') return true; return false }
  stats() {
    let fb = 0; for (const c of this.completions) if (c.mode === 'finish') ++fb
    return {...this.metrics, resources: this.resources.size, completions: this.completions.size, programs: this.programs.size,
      fallbackCompletions: fb, maximumResources: this.maximumResources, vertexArrays: this.vertexArrays ? this.vertexArrays.meshes.size : 0,
      vertexArrayRebindings: this.vertexArrays ? this.vertexArrays.rebindings : 0,
      subtileIndexBytes: this.subtileIndexBytes, subtileIndexBuffers: this.subtileBuffers.size,
      epoch: this.epoch, lost: this.lost, destroyed: this.destroyed,
      retirementMode: this.webgl2 ? 'fence' : this.timerTarget ? 'timer-query' : 'blocking-pressure-fallback'}
  }
}

module.exports = {WebGLRenderHAL}
