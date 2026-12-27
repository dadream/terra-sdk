'use strict'
const {rgbaBytes} = require('../../sdk/js/imagery/texture_bytes')
const {pickGroundDepth} = require('./ground_pick')
const {getSubtileIndexTable, DEFAULT_DIMENSION, DESKTOP_MAX_SUBTILE_DEPTH, MINI_MAX_SUBTILE_DEPTH} = require('../../sdk/js/terrain/subtile_index_table')
const {ViewerEnvironment, sunDirection} = require('./viewer_environment')
const {createSurfaceProgram} = require('./lightweight_surface')
const {SurfaceVertexArrays, locations} = require('./surface_vertex_arrays')
const desktopWeb = typeof TERRA_DESKTOP_WEB === 'undefined' || TERRA_DESKTOP_WEB
const maxIdleVao = 512, ckChg = Symbol('u')
const fault = (code, msg) => Object.assign(Error(msg), {code})
const pos = (v, mx, l) => { if (!Number.isSafeInteger(v) || v < 1 || v > mx) throw Error('Invalid ' + l); return v }
const fin = (a, n, l) => { if (!a || a.length !== n) throw Error('Invalid ' + l); for (let i = 0; i < n; ++i) if (!Number.isFinite(a[i])) throw Error('Nonfinite ' + l) }
const sameR = (v, o, r) => v[o] === r[0] && v[o + 1] === r[1] && v[o + 2] === r[2] && v[o + 3] === r[3]
const updR = (v, o, r) => sameR(v, o, r) ? false : (v.set(r, o), true)
const tileRect = (g, u, r, prev) => {
  if (prev && sameR(prev, 0, r)) return prev
  if (r instanceof Float32Array) g.uniform4fv(u, r)
  else g.uniform4f(u, r[0], r[1], r[2], r[3])
  return r
}

// A shared index edge already assigns the fragment to exactly one mesh
// range. Rasterization snaps vertices to a subpixel grid, while interpolated
// UVs can land just across that edge. Clipping it again can discard the
// only fragment. Preserve every boundary that actually cuts a triangle.
function tileClip(g, u, s) {
  const c = s.clip
  if (s.wholePatch) return g.uniform4fv(u, c)
  const n = 1 << s.k
  g.uniform4f(u, c[0]*n === s.subCol ? -1 : c[0], c[1]*n === s.subRow ? -1 : c[1],
    c[2]*n === s.subCol+1 ? 2 : c[2], c[3]*n === s.subRow+1 ? 2 : c[3])
}

class WebGLRenderHAL {
  constructor(gl, {nowMs, maximumResources = 8192, maximumBatch = 32, maximumPolls = 8, maximumCompletions = 256} = {}) {
    if (!gl || typeof gl.createBuffer !== 'function' || typeof nowMs !== 'function') throw Error('Invalid RenderHAL')
    Object.assign(this, {gl, nowMs, maximumResources: pos(maximumResources, 65536, 'GL'), maximumBatch: pos(maximumBatch, 128, 'batch'),
      maximumPolls: pos(maximumPolls, 128, 'polls'), maximumCompletions: pos(maximumCompletions, 4096, 'completions'),
      preparedDraws: new WeakSet(), resources: new Map(), completions: new Set(), listeners: new Set(),
      programs: new Map(), subtileBuffers: new Map(), subtileIndexBytes: 0,
      _rts: new Float32Array(16), _prts: new Float32Array(16), _orgU: new Float32Array(3), _bTex: new Array(8),
      epoch: 1, serial: 0, drawVersion: 0, drainVersion: 0, lost: false, destroyed: false,
      metrics: {uploads: 0, uploadFailures: 0, drawCalls: 0, subtileDrawCalls: 0, completionPolls: 0,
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
    this.lost = true; ++this.epoch; this.vertexArrays = this.environmentPass = null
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
    return !this.feedbackWaiters && (!this.validating || this.canJoinUploadGroup(n) && g.policy === this.uploadGrouping.select() && this.nowMs() < g.collectUntil) &&
      Number.isInteger(n) && n > 0 && n <= this.maximumBatch && !this.destroyed && !this.lost &&
      (g && g.transferred || this.hasCompletionCredit()) && this.resources.size + n <= this.maximumResources
  }
  canJoinUploadGroup(n) { const g = this.uploadGroup; return !!g && !g.closed && g.count + n <= g.policy.maximumEntries }
  canFlushUploads(more) {
    const g = this.uploadGroup, delay = more && g?.policy.textureDelayMs
    return !!g && !g.sealed && !(delay && g.count === 1 && !g.hasBuffers && this.nowMs() - this.lastDrawAt >= delay)
  }
  flushUploadGroup(more = false) {
    const g = this.uploadGroup
    if (!g) return
    // An explicit flush after the last terrain upload must make forward
    // progress even when more images arrive between the fence and validation.
    if (!more || g.hasBuffers) g.closed = true
    this.sealUploadGroup(g)
  }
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
    const buffers = hs.some(h => h.kind === 'buffer')
    if (!g) {
      // After an idle gap only the first image may wait for a second one, until this deadline.
      const delay = buffers ? pol.delayMs : pol.textureDelayMs ?? pol.delayMs
      g = {epoch: ep, policy: pol, collectUntil: pol.interactive || !buffers && pol.textureDelayMs ? this.nowMs() + delay : Infinity, count: 0, batches: [], error: null, timer: null, sealed: false, closed: false, drawVersion: this.drawVersion}
      if (pol.interactive) { g.transferred = new Promise(r => { g.resolveTransfer = r }); ts = new Promise(r => { g.resolveTransferStarted = r }) }
      this.uploadGroup = g; this.validating = true; g.timer = this.uploadGrouping.schedule(() => this.sealUploadGroup(g), delay)
    }
    let resolve; const ready = new Promise(r => { resolve = r }), b = {handles: hs, resolve}
    g.batches.push(b); g.count += n; g.error = g.error || err; g.drawVersion = this.drawVersion
    if (buffers) g.hasBuffers = true
    const tr = b.transferred = g.transferred || this.fence([])
    // A terrain cut publishes its buffers together. Allow a second batch
    // of textures to overlap the first transfer before closing the group.
    if (g.error || g.count === g.policy.maximumEntries || !g.hasBuffers && g.count >= 2 * this.maximumBatch) this.flushUploadGroup()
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
      // Idle texture batches have individual transfer fences. Validate after
      // the last receipt, including a draw fence if the scene has advanced.
      // Waiting for quiet here would serialize every batch behind the fade.
      const quiet = g.hasBuffers || g.policy.interactive || g.interrupted
      const e = this.lost || this.epoch !== g.epoch ? q() : await this.validateAfterFence(q, g.drawVersion, g.epoch, quiet ? () => g.interrupted : undefined, !g.policy.interactive)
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
  setViewport(w, h) { this.usable(); this.gl.viewport(0, 0, pos(w, 32768, 'w'), pos(h, 32768, 'h')) }
  ensureSubtileIndexBuffer(k, d = DEFAULT_DIMENSION) {
    this.usable(); const key = d === DEFAULT_DIMENSION ? k : d + ':' + k; let e = this.subtileBuffers.get(key); if (e) return e
    const lv = getSubtileIndexTable(Math.max(k, desktopWeb ? DESKTOP_MAX_SUBTILE_DEPTH : MINI_MAX_SUBTILE_DEPTH), d).levels[k]
    if (!lv) throw Error('depth')
    const g = this.gl, nat = g.createBuffer(); if (!nat) throw fault('gpu_allocation', 'alloc')
    g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, nat); g.bufferData(g.ELEMENT_ARRAY_BUFFER, lv.indices, g.STATIC_DRAW)
    e = {native: nat, bytes: lv.bytes, indexCount: lv.indices.length, k, dimension: d}
    this.subtileBuffers.set(key, e); this.subtileIndexBytes += lv.bytes; return e
  }
  prepareDraw(d, pk, up) {
    this.validateDraw(d); this.preparedDraws.add(d)
    // Projected slices are resolved at draw time. The quadrant VAO
    // cannot be reused for either kind of dynamic index range.
    return this.vertexArrays && !d.mercator && !d.subtileCapable && !d.oddSub && !Array.isArray(d.subtiles)
      ? this.vertexArrays.prepare(d, pk, up) : false
  }
  releaseDraw(d) { this.preparedDraws.delete(d); if (this.vertexArrays) this.vertexArrays.release(d) }
  validateDraw(d) {
    const p = this.resource(d.positions, 'buffer'), u = this.resource(d.uv, 'buffer')
    if (p.target !== 'vertex' || u.target !== 'vertex' || !Number.isInteger(d.vertexCount) || d.vertexCount < 1 ||
        p.bytes < d.vertexCount * (d.shaded ? 16 : 12) || u.bytes < d.vertexCount * 8) throw Error('extents')
    fin(d.origin, 3, 'origin')
    if (d.mix !== undefined && (!Number.isFinite(d.mix) || d.mix < 0 || d.mix > 1)) throw Error('fade')
    if (d.terrainOnly && (!d.shaded || d.bindings || d.previous || d.subtiles || d.mercator)) throw Error('Invalid terrain-only draw')
    if (Array.isArray(d.subtiles)) {
      const dm = d.subtileDimension || DEFAULT_DIMENSION, mx = dm * dm * 3
      for (const s of d.subtiles) {
        if (d.mercator) fin(s.clip, 4, 'clip')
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
    if (d.terrainOnly) return
    if (!Array.isArray(d.bindings) || d.bindings.length !== 4 || d.previous && (!Array.isArray(d.previous) || d.previous.length !== 4)) throw Error('bindings')
    this.validateBindings(d.bindings); if (d.previous) this.validateBindings(d.previous)
  }
  validateBindings(bs) { for (let i = 0; i < 4; ++i) { this.resource(bs[i].texture, 'texture'); fin(bs[i].rect, 4, 'rect') } }
  surfaceProgram(sh, lg, hc = sh, sub = false, mercator = false, terrainOnly = false) {
    const k = (lg ? 1 : 0) + (sh ? 2 : 0) + (hc ? 4 : 0) + (sub ? 8 : 0) + (mercator ? 16 : 0) + (terrainOnly ? 32 : 0)
    let p = this.programs.get(k)
    if (!p) this.programs.set(k, p = createSurfaceProgram(this.gl, {quadrantAttribute: !sub, subtile: sub, mercator, terrainOnly, logDepth: lg, shaded: sh, heightColor: hc, locations: this.vertexArrays ? locations : undefined}))
    return p
  }
  prewarmGlobePrograms() {
    for (const s of [false, true]) for (const l of [false, true]) {
      if (this.lost || this.destroyed) break
      try { this.surfaceProgram(true, l, !desktopWeb || !this.webgl2, s) } catch (_) { if (this.gl.isContextLost()) this.contextLost() }
    }
  }
  pickGroundDepth(frame, draws, x, y) { return pickGroundDepth(this, frame, draws, x, y) }
  drawBatch(frame) {
    const beforeSubtiles = this.metrics.subtileDrawCalls
    const {projection, draws, clearColor = [0.02, 0.04, 0.07, 1], logDepth = 0, cull = 'none'} = frame
    this.usable(); fin(projection, 16, 'proj'); fin(clearColor, 4, 'clear')
    if (!Array.isArray(draws) || draws.length > 65536 || !Number.isFinite(logDepth) || logDepth < 0 || !['none', 'cw', 'ccw'].includes(cull)) throw Error('batch')
    for (let i = 0; i < draws.length; ++i) if (!this.preparedDraws.has(draws[i])) this.validateDraw(draws[i])
    const g = this.gl, sh = Boolean(draws.length && draws[0].shaded), hm = sh && frame.debug && frame.debug.mode === 'height'
    const terrain = !!draws[0]?.terrainOnly
    const hc = sh && (terrain || !desktopWeb || !this.webgl2 || Boolean(hm))
    g.bindFramebuffer(g.FRAMEBUFFER, null); g.disable(g.BLEND)
    if (cull === 'none') g.disable(g.CULL_FACE); else { g.enable(g.CULL_FACE); g.cullFace(g.BACK); g.frontFace(cull === 'cw' ? g.CW : g.CCW) }
    g.enable(g.DEPTH_TEST); g.depthFunc(g.LEQUAL); g.depthMask(true)
    g.clearColor(...clearColor); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT)
    const sunV = frame.environment ? sunDirection(frame.environment, frame.globeCenter) : [0, 0, 1]
    if (frame.environment || frame.overlays) {
      if (!this.environmentPass) this.environmentPass = new ViewerEnvironment(g)
      this.environmentPass.background(frame, sunV); if (cull !== 'none') g.enable(g.CULL_FACE)
    }
    const rts = this._rts, prts = this._prts, bTex = this._bTex; bTex.fill(undefined)
    let actP, mode, unit, lastD, bArr, lastM, lastEl, txV, oxV, defV = false
    const act = (sub, mercator) => {
      const next = mercator ? 2 : sub
      if (mode === next) return actP
      const p = actP = this.surfaceProgram(sh, logDepth > 0, hc, sub, mercator, terrain)
      mode = next; lastD = lastEl = txV = oxV = null; lastM = undefined
      g.useProgram(p.program); g.uniformMatrix4fv(p.uniforms.projection, false, projection)
      if (hc) { g.uniform1f(p.uniforms.radius, frame.radius || 0); g.uniform1f(p.uniforms.mode, hm ? 1 : 0) }
      if (sh) {
        const e = frame.environment; g.uniform1f(p.uniforms.light, e && e.enabled && e.sunEnabled ? 1 : 0)
        g.uniform3fv(p.uniforms.sun, sunV); g.uniform1f(p.uniforms.fog, e && e.enabled && e.fogEnabled ? .00002 * e.fogDensityMultiplier : 0)
      }
      if (logDepth > 0) g.uniform1f(p.uniforms.log_depth, logDepth)
      if (!terrain && (!desktopWeb || !p.samplersAssigned)) {
        for (let i = 0, n = sub ? 1 : 4; i < n; ++i) { g.uniform1i(p.uniforms['texture' + i], i); g.uniform1i(p.uniforms['old' + i], i + n) }
        if (desktopWeb) p.samplersAssigned = true
      }
      return p
    }
    const resN = (h, k) => this.resource(h, k).native
    const attribute = (loc, h, count, type = g.FLOAT, stride = 0) => {
      g.bindBuffer(g.ARRAY_BUFFER, resN(h, 'buffer'))
      if (!lastD) g.enableVertexAttribArray(loc)
      g.vertexAttribPointer(loc, count, type, false, stride, 0)
    }
    const bT = (u, h) => {
      if (bTex[u] === h) return
      if (unit !== u) { g.activeTexture(g.TEXTURE0 + u); unit = u }
      g.bindTexture(g.TEXTURE_2D, resN(h, 'texture')); bTex[u] = h
    }
    try {
      for (let di = 0; di < draws.length; ++di) {
        const d = draws[di], sub = Array.isArray(d.subtiles)
        if (sub && !d.subtiles.length) continue
        const p = act(sub, !!d.mercator), m = !sub && this.vertexArrays && this.vertexArrays.draws.get(d)
        if (m && m.shaded === sh) { g.bindVertexArray(m.vao); bArr = m }
        else {
          defV = true
          if (bArr) { g.bindVertexArray(null); lastD = null; bArr = null; lastEl = null }
          attribute(p.attributes.position, d.positions, 3, g.FLOAT, sh ? 16 : 0)
          if (sh) { if (!lastD) g.enableVertexAttribArray(p.attributes.normal); g.vertexAttribPointer(p.attributes.normal, 4, g.BYTE, true, 16, 12) }
          if (!terrain && (!lastD || d.uv !== lastD.uv)) attribute(p.attributes.uv, d.uv, 2)
          if (!terrain && !sub && (!lastD || d.cell !== lastD.cell || d.cellType !== lastD.cellType))
            attribute(p.attributes.cell, d.cell, 2, d.cellType === 'uint8' ? g.UNSIGNED_BYTE : g.FLOAT)
          if (!sub && (!lastD || d.indices !== lastD.indices)) g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, resN(d.indices, 'buffer'))
        }
        if (terrain || (desktopWeb ? hm : sh)) g.uniform3fv(p.uniforms.world, d.worldOrigin)
        const o = d.origin, pv = desktopWeb && lastD && lastD.origin, mx = d.mix ?? 1
        if (!pv || !Object.is(o[0], pv[0]) || !Object.is(o[1], pv[1]) || !Object.is(o[2], pv[2])) {
          this._orgU.set(o); g.uniform3fv(p.uniforms.origin, this._orgU)
        }
        if (terrain) {
          g.drawElements(g.TRIANGLES, d.count, g.UNSIGNED_SHORT, 0); ++this.metrics.drawCalls; lastD = d
          continue
        }
        if (sub) {
          if (d.mercator) g.uniform4fv(p.uniforms.mercator, d.mercator.uniforms)
          const dm = d.subtileDimension || DEFAULT_DIMENSION
          for (let i = 0; i < d.subtiles.length; ++i) {
            const s = d.subtiles[i], el = s.indices ? resN(s.indices, 'buffer') : this.ensureSubtileIndexBuffer(s.k, dm).native
            if (d.mercator) tileClip(g, p.uniforms.clip, s)
            if (lastEl !== el) { g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, el); lastEl = el }
            bT(0, s.texture)
            txV = tileRect(g, p.uniforms.tile_xform, s.rect, txV)
            const sm = s.mix ?? mx; if (sm !== lastM) { g.uniform1f(p.uniforms.mix, sm); lastM = sm }
            if (!desktopWeb || !oxV || sm < 1) {
              bT(1, s.previousTexture || s.texture)
              oxV = tileRect(g, p.uniforms.old_xform, s.previousRect || s.rect, oxV)
            }
            g.drawElements(g.TRIANGLES, s.count, g.UNSIGNED_SHORT, s.byteOffset ?? s.offset * 2)
            ++this.metrics.drawCalls; ++this.metrics.subtileDrawCalls
          }
          lastD = d; continue
        }
        if (mx !== lastM) { g.uniform1f(p.uniforms.mix, mx); lastM = mx }
        let rC = !lastD, pC = !lastD; const bs = d.bindings, bP = !desktopWeb || !lastD || mx < 1
        for (let i = 0; i < 4; ++i) {
          const cur = bs[i]; bT(i, cur.texture); if (updR(rts, i * 4, cur.rect)) rC = true
          if (bP) { const pv = d.previous ? d.previous[i] : cur; bT(i + 4, pv.texture); if (updR(prts, i * 4, pv.rect)) pC = true }
        }
        if (rC) g.uniform4fv(p.uniforms['rect[0]'], rts); if (pC) g.uniform4fv(p.uniforms['old_rect[0]'], prts)
        g.drawElements(g.TRIANGLES, d.count, g.UNSIGNED_SHORT, 0); ++this.metrics.drawCalls; lastD = d
      }
    } finally { if (bArr) g.bindVertexArray(null); if (defV && g.disableVertexAttribArray) for (let i = 0; i < 4; ++i) g.disableVertexAttribArray(i) }
    this.metrics.lastSubtileDrawCalls = this.metrics.subtileDrawCalls - beforeSubtiles
    if (this.environmentPass) this.environmentPass.overlays(frame)
    if (desktopWeb) this.blending = frame.blendEnd > frame.time
    return this.finishDraw()
  }
  finishDraw() {
    if (this.gl.isContextLost()) { this.contextLost(); return false }
    ++this.drawVersion; this.lastDrawAt = this.nowMs()
    if (desktopWeb && this.onValidationDraw) this.onValidationDraw()
    return !desktopWeb || !this.lost
  }
  destroy() {
    if (this.resources.size || this.completions.size || this.validating || (this.vertexArrays && this.vertexArrays.meshes.size))
      throw fault('gpu_owned', 'RenderHAL still owns resources')
    if (this.destroyed) return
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
