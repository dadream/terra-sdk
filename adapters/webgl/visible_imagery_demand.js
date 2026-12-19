'use strict'
const {reuseDemand, rememberDemand} = require('./resident_imagery_demand')
const vert = '#version 300 es\nlayout(location=0)in vec3 pos;layout(location=1)in vec2 uv;uniform mat4 projection;uniform vec3 origin;out vec2 coord;out float eye;void main(){gl_Position=projection*vec4(pos+origin,1.);eye=gl_Position.w;coord=uv;}'
const frag = '#version 300 es\nprecision highp float;precision highp int;in vec2 coord;in float eye;uniform float texels,depthFactor;uniform uint first,grid;out uvec4 pixel;void main(){float r=gl_FragCoord.w;vec2 dx=(dFdx(coord*r)-coord*dFdx(r))/r,dy=(dFdy(coord*r)-coord*dFdy(r))/r;float a=dot(dx,dx),b=dot(dy,dy),c=dot(dx,dy),e=sqrt(.5*(a+b+length(vec2(a-b,2.*c))))/(abs(dx.x*dy.y-dx.y*dy.x)*texels);uint bx=min(grid-1u,uint(max(coord.x,0.)*float(grid))),by=min(grid-1u,uint(max(coord.y,0.)*float(grid))),t=first+by*grid+bx,h=packHalf2x16(vec2(e,0.))&65535u;if(unpackHalf2x16(h).x<e)++h;pixel=uvec4(t&255u,t>>8u,h&255u,h>>8u);gl_FragDepth=depthFactor>0.?clamp(log2(1.+eye)*depthFactor,0.,1.):gl_FragCoord.z;}'
const halfVal = c => { const e = c >> 10, f = c & 1023; return e ? (1 + f / 1024) * 2 ** (e - 15) : f * 2 ** -24 }

// Expand only covered samples. TypedArray.from with a mapper materializes
// iterator values for the entire readback, including empty grid cells.
function unpackFeedback(max, g) {
  const b = g * g, h = g >> 1
  const errors = new Float32Array(max.length / b * 4)
  const subErrors = g > 2 ? new Float32Array(max.length) : undefined
  for (let i = 0; i < max.length; ++i) {
    if (!max[i]) continue
    const v = halfVal(max[i])
    if (!subErrors) { errors[i] = v; continue }
    subErrors[i] = v
    const j = i % b, q = Math.floor(i / b) * 4 + (j % g >= h ? 1 : 0) + (j >= b >> 1 ? 2 : 0)
    if (v > errors[q]) errors[q] = v
  }
  return {errors, subErrors}
}

async function measureImagery(sc, cap, wk, ver, {cacheOnly = false} = {}) {
  const pl = sc.pipeline, hal = pl.renderHAL, G = hal.gl, ep = hal.epoch, plan = pl.displayedCut, sp = plan && plan.spec
  if (!sp || sp.images !== sc.images || sc.previewVersion !== ver || hal.lost || sp.revision !== cap.revision || sp.viewVersion !== ver) return null
  const wait = () => new Promise(r => setTimeout(r, 4))
  const turn = () => typeof scheduler !== 'undefined' ? scheduler.postTask(() => {}, {priority: 'background'}) : wait()
  const cur = () => {
    wk.check()
    if (hal.epoch !== ep || hal.lost || pl.displayedCut !== plan || sc.images !== sp.images || sc.navigation.version !== ver || sc.previewVersion !== ver)
      throw Object.assign(Error('Stale'), {name: 'AbortError'})
  }
  const rows = plan.resolved, {width: w, height: h} = sc.view, pxB = w * h * 4
  let slots = 0; for (const d of rows) slots = Math.max(slots, d.slot + 1)
  if (!Number.isSafeInteger(slots) || slots <= 0 || slots * 4 >= 65536) return null
  const g = slots * 256 < 65536 ? 16 : slots * 64 < 65536 ? 8 : slots * 16 < 65536 ? 4 : 2, b = g * g
  const gpu = pxB * 3, ckB = Math.min(131072, pxB), outB = slots * (g > 2 ? (b + 4) * 4 : 16), cpu = outB + ckB + slots * b * 2
  const res = g === 2 || cacheOnly ? await reuseDemand(sc, plan, slots, wk, cur) : null
  try { cur() } catch (e) { if (res) res.release(); throw e }
  if (res) return res
  if (cacheOnly) return null
  const deny = k => { pl.surfaceMetrics[k] = (pl.surfaceMetrics[k] || 0) + 1; return null }
  if (pl.inputBytes() + cpu > pl.inputCapacity()) return deny('imageryFeedbackInputLimited')
  if (gpu > pl.maximumGpuBytes) return deny('imageryFeedbackGpuLimited')
  const dl = performance.now() + 250
  while (pl.gpuBytes + gpu > pl.maximumGpuBytes || hal.validating) {
    cur()
    if (pl.failure || performance.now() >= dl) return deny(hal.validating ? 'imageryFeedbackValidationTimeout' : 'imageryFeedbackRetirementTimeout')
    if (hal.validating) { await wait(); continue }
    if (!pl.surfacePendingRetirements && !pl.surfaceRetirements?.length) {
      let need = pl.gpuBytes + gpu - pl.maximumGpuBytes, n = 0
      if (!pl.idleGpuAssets?.size) return deny('imageryFeedbackNoIdleCredit')
      for (const e of pl.idleGpuAssets) {
        cur(); if (pl.gpuBytes + gpu <= pl.maximumGpuBytes) break
        pl.advanceSurface({kind: 'surface-evict', entry: e})
        if ((need -= e.descriptor.bytes) <= 0) break
        if (++n % pl.maximumUploadBatch === 0) { pl.wake(); await turn() }
      }
      pl.wake()
    }
    await wait()
  }
  cur(); if (pl.inputBytes() + cpu > pl.inputCapacity()) return deny('imageryFeedbackInputLimited')
  hal.validating = true; pl.gpuBytes += gpu; pl.gpuFeedbackBytes += gpu; pl.surfaceWorkBytes += cpu; pl.observeBytes()
  pl.surfaceMetrics.peakGpuBytes = Math.max(pl.surfaceMetrics.peakGpuBytes, pl.gpuBytes)
  pl.surfaceMetrics.peakSurfaceWorkBytes = Math.max(pl.surfaceMetrics.peakSurfaceWorkBytes, pl.surfaceWorkBytes)
  let fb, col, dep, pk, vao, pg, fn, iss = false, ret = false, chk = false
  async function drain() {
    if (!iss || hal.epoch !== ep || G.isContextLost()) return
    if (!fn) { fn = G.fenceSync(G.SYNC_GPU_COMMANDS_COMPLETE, 0); G.flush() }
    if (!fn) { G.finish(); iss = false; throw Error('f') }
    for (;;) {
      if (hal.epoch !== ep || G.isContextLost()) return
      const st = G.clientWaitSync(fn, 0, 0)
      if (st === G.WAIT_FAILED) { G.finish(); iss = false; throw Error('f') }
      if (st !== G.TIMEOUT_EXPIRED) { iss = false; return }
      await wait()
    }
  }
  try {
    cur()
    fb = G.createFramebuffer(); col = G.createRenderbuffer(); dep = G.createRenderbuffer(); pk = G.createBuffer(); vao = G.createVertexArray(); pg = G.createProgram()
    if (!fb || !col || !dep || !pk || !vao || !pg) throw Error('a')
    for (const [t, s] of [[G.VERTEX_SHADER, vert], [G.FRAGMENT_SHADER, frag]]) {
      const sh = G.createShader(t); if (!sh) throw Error('s')
      G.shaderSource(sh, s); G.compileShader(sh); G.attachShader(pg, sh); G.deleteShader(sh)
    }
    G.linkProgram(pg); if (!G.getProgramParameter(pg, G.LINK_STATUS)) throw Error(G.getProgramInfoLog(pg))
    const L = Object.fromEntries(['projection', 'origin', 'texels', 'depthFactor', 'first', 'grid'].map(k => [k, G.getUniformLocation(pg, k)]))
    G.bindFramebuffer(G.FRAMEBUFFER, fb)
    for (const [rb, fm, tg] of [[col, G.RGBA8UI, G.COLOR_ATTACHMENT0], [dep, G.DEPTH_COMPONENT24, G.DEPTH_ATTACHMENT]]) {
      G.bindRenderbuffer(G.RENDERBUFFER, rb); G.renderbufferStorage(G.RENDERBUFFER, fm, w, h); G.framebufferRenderbuffer(G.FRAMEBUFFER, tg, G.RENDERBUFFER, rb)
    }
    if (G.checkFramebufferStatus(G.FRAMEBUFFER) !== G.FRAMEBUFFER_COMPLETE) throw Error('fb')
    G.bindBuffer(G.PIXEL_PACK_BUFFER, pk); G.bufferData(G.PIXEL_PACK_BUFFER, pxB, G.STREAM_READ); G.bindBuffer(G.PIXEL_PACK_BUFFER, null)
    G.depthMask(true); G.clearBufferuiv(G.COLOR, 0, new Uint32Array(4)); G.clear(G.DEPTH_BUFFER_BIT); iss = true
    G.bindVertexArray(vao); G.enableVertexAttribArray(0); G.enableVertexAttribArray(1)
    G.useProgram(pg); G.uniformMatrix4fv(L.projection, false, sc.frame.projection)
    G.uniform1f(L.depthFactor, sc.frame.logDepth); G.uniform1f(L.texels, 2 * sc.adapter.source.tile_size); G.uniform1ui(L.grid, g)
    const org = new Float32Array(3), eye = sc.frame.eyeOrigin; let i = 0
    while (i < rows.length) {
      cur(); G.bindFramebuffer(G.FRAMEBUFFER, fb); G.bindVertexArray(vao); G.useProgram(pg)
      G.viewport(0, 0, w, h); G.disable(G.BLEND); G.enable(G.CULL_FACE); G.cullFace(G.BACK); G.frontFace(G.CW)
      G.enable(G.DEPTH_TEST); G.depthMask(true); G.depthFunc(G.LEQUAL); const t0 = performance.now()
      do {
        const d = rows[i++]; if (!d.visible || (!d.indices && !Array.isArray(d.subtiles))) continue
        for (let a = 0; a < 3; ++a) org[a] = d.anchorOrigin[a] - eye[a]
        G.uniform3fv(L.origin, org); G.uniform1ui(L.first, 1 + b * d.slot)
        G.bindBuffer(G.ARRAY_BUFFER, hal.resource(d.positions, 'buffer').native); G.vertexAttribPointer(0, 3, G.FLOAT, false, d.shaded ? 16 : 0, 0)
        G.bindBuffer(G.ARRAY_BUFFER, hal.resource(d.uv, 'buffer').native); G.vertexAttribPointer(1, 2, G.FLOAT, false, 0, 0)
        const dim = d.subtileDimension || 64
        G.bindBuffer(G.ELEMENT_ARRAY_BUFFER, d.indices ? hal.resource(d.indices, 'buffer').native : hal.ensureSubtileIndexBuffer(1, dim).native)
        G.drawElements(G.TRIANGLES, d.indices ? d.count : dim * dim * 3, G.UNSIGNED_SHORT, 0)
      } while (i < rows.length && performance.now() - t0 < 1.25)
      G.bindVertexArray(null); G.bindFramebuffer(G.FRAMEBUFFER, null); if (i < rows.length) await turn()
    }
    cur(); G.bindFramebuffer(G.FRAMEBUFFER, fb); G.bindBuffer(G.PIXEL_PACK_BUFFER, pk)
    G.readPixels(0, 0, w, h, G.RGBA_INTEGER, G.UNSIGNED_BYTE, 0); G.bindBuffer(G.PIXEL_PACK_BUFFER, null); G.bindFramebuffer(G.FRAMEBUFFER, null)
    await drain(); cur()
    const max = new Uint16Array(slots * b), ck = new Uint8Array(ckB); let cov = 0
    let slice = performance.now()
    for (let o = 0; o < pxB; o += ckB) {
      cur(); const n = Math.min(pxB - o, ckB)
      G.bindBuffer(G.PIXEL_PACK_BUFFER, pk); G.getBufferSubData(G.PIXEL_PACK_BUFFER, o, ck, 0, n); G.bindBuffer(G.PIXEL_PACK_BUFFER, null)
      for (let j = 0; j < n; j += 4) {
        const t = ck[j] + ck[j + 1] * 256; if (!t) continue
        const v = ck[j + 2] + ck[j + 3] * 256; if (t > max.length || !v || v >= 0x7c00) throw Error('s')
        ++cov; if (v > max[t - 1]) max[t - 1] = v
      }
      if (performance.now() - slice >= 1 && o + n < pxB) { await turn(); slice = performance.now() }
    }
    cur(); if (!cov || G.getError() !== G.NO_ERROR) throw Error('m')
    chk = true
    const {errors, subErrors} = unpackFeedback(max, g)
    await rememberDemand(sc, plan, slots, errors, wk, cur); cur(); ret = true
    return {errors, subErrors, subGrid: g, release() { pl.surfaceWorkBytes -= outB; pl.wake() }}
  } catch (e) {
    cur(); if (e.name === 'AbortError') throw e
    pl.surfaceMetrics.imageryFeedbackFailures = (pl.surfaceMetrics.imageryFeedbackFailures || 0) + 1; return null
  } finally {
    try { await drain() } finally {
      try {
        if (hal.epoch === ep && !G.isContextLost()) {
          G.bindFramebuffer(G.FRAMEBUFFER, null); G.bindVertexArray(null); G.bindBuffer(G.PIXEL_PACK_BUFFER, null)
          if (fn) G.deleteSync(fn); G.deleteBuffer(pk); G.deleteVertexArray(vao); G.deleteFramebuffer(fb)
          G.deleteRenderbuffer(col); G.deleteRenderbuffer(dep); G.useProgram(null); G.deleteProgram(pg)
          if (!chk) for (let i = 0; i < 8 && G.getError() !== G.NO_ERROR; ++i) {}
        }
      } finally { hal.validating = false; pl.gpuBytes -= gpu; pl.gpuFeedbackBytes -= gpu; pl.surfaceWorkBytes -= cpu - (ret ? outB : 0); pl.wake() }
    }
  }
}
module.exports = {measureImagery, unpackFeedback}
