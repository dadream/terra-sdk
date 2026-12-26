'use strict'
const {reuseDemand, rememberDemand} = require('./resident_imagery_demand')
const {linkProgram} = require('./lightweight_surface')
const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1
const vert = '#version 300 es\nlayout(location=0)in vec3 pos;layout(location=1)in vec2 uv;uniform mat4 projection;uniform vec3 origin;out vec2 coord;out float eye;void main(){gl_Position=projection*vec4(pos+origin,1.);eye=gl_Position.w;coord=uv;}'
const fragment = mercator => `#version 300 es
precision highp float;precision highp int;in vec2 coord;in float eye;${mercator ? 'uniform vec4 patchBounds;' : ''}
uniform float texels,depthFactor;uniform uint first,grid;out uvec4 pixel;void main(){float r=gl_FragCoord.w;vec2 dx=(dFdx(coord*r)-coord*dFdx(r))/r,dy=(dFdy(coord*r)-coord*dFdy(r))/r;
// Differentiate continuous source UV while keeping the geographic grid
// for binning. The largest inverse singular value covers both axes.
${mercator ? 'float scale=1./cos(clamp(patchBounds.x-coord.y*patchBounds.y,-1.48442223,1.48442223));dx.y*=scale;dy.y*=scale;' : ''}
float a=dot(dx,dx),b=dot(dy,dy),c=dot(dx,dy),e=sqrt(.5*(a+b+length(vec2(a-b,2.*c))))/(abs(dx.x*dy.y-dx.y*dy.x)*texels);uint bx=min(grid-1u,uint(max(coord.x,0.)*float(grid))),by=min(grid-1u,uint(max(coord.y,0.)*float(grid))),t=first+by*grid+bx,h=packHalf2x16(vec2(e,0.))&65535u;if(unpackHalf2x16(h).x<e)++h;pixel=uvec4(t&255u,t>>8u,h&255u,h>>8u);
${mercator ? 'if(coord.y<patchBounds.z||coord.y>patchBounds.w)pixel=uvec4(255u,255u,0u,0u);' : ''}
gl_FragDepth=depthFactor>0.?clamp(log2(1.+eye)*depthFactor,0.,1.):gl_FragCoord.z;}`
const halfVal = c => { const e = c >> 10, f = c & 1023; return e ? (1 + f / 1024) * 2 ** (e - 15) : f * 2 ** -24 }

// Only the four cached quadrant bounds use capture slots. The fine grid
// and coverage counts stay in submission order, including occluded draws.
function unpackFeedback(max, g, subIndex) {
  const b = g * g, slots = subIndex ? subIndex.length : max.length / b
  const errors = new Float32Array(slots * 4), subErrors = g > 2 ? new Float32Array(max.length) : undefined
  for (let sl = 0; sl < slots; ++sl) {
    const id = subIndex ? subIndex[sl] : sl
    if (id < 0) continue
    for (let j = 0, i = id * b; j < b; ++j, ++i) {
      if (!max[i]) continue
      const v = halfVal(max[i]), q = sl * 4 + (j % g >= g / 2 ? 1 : 0) + (j >= b / 2 ? 2 : 0)
      if (subErrors) subErrors[i] = v
      if (v > errors[q]) errors[q] = v
    }
  }
  return {errors, subErrors}
}

const drawable = d => d.visible && (d.indices || Array.isArray(d.subtiles))
async function measureImagery(sc, cap, wk, ver, {cacheOnly = false, cacheQuadrants = true} = {}) {
  const pl = sc.pipeline, hal = pl.renderHAL, G = hal.gl, ep = hal.epoch, plan = pl.displayedCut, sp = plan && plan.spec
  if (!sp || sp.images !== sc.images || sc.previewVersion !== ver || hal.lost || sp.revision !== cap.revision || sp.viewVersion !== ver) return null
  const wait = () => new Promise(r => setTimeout(r, 4))
  // This pass holds the upload slot. At rest it must run at the same
  // priority as the terrain producer. Otherwise Direct can continuously
  // refill the normal task queue while every texture waits for feedback.
  const turn = () => typeof scheduler !== 'undefined' ? scheduler.postTask(() => {},
    {priority: sc.interactionActive || sc.flightActive ? 'background' : 'user-visible'}) : wait()
  const cur = () => {
    wk.check()
    if (hal.epoch !== ep || hal.lost || pl.displayedCut !== plan || sc.images !== sp.images || sc.navigation.version !== ver || sc.previewVersion !== ver)
      throw Object.assign(Error('Stale'), {name: 'AbortError'})
  }
  const rows = plan.resolved, {width: w, height: h} = sc.view, pxB = w * h * 4
  const mercator = !!sc.adapter?.mercator
  let slots = 0, count = 0, cacheable = !mercator
  for (const d of rows) {
    if (!Number.isInteger(d.slot) || d.slot < 0 || d.slot >= 131072) return null
    slots = Math.max(slots, d.slot + 1)
    if (drawable(d)) ++count
    if (!d.indices || !d.cell) cacheable = false
  }
  // 16-bit tags reserve zero for uncovered pixels. Keep one signed index
  // and four float bounds per slot, but pay for grids only on submitted draws.
  if (!count || count * 4 >= 65536) return null
  const g = count * 256 < 65536 ? 16 : count * 64 < 65536 ? 8 : count * 16 < 65536 ? 4 : 2, b = g * g, cells = count * b
  const gpu = pxB * 3, block = 131072, outB = slots * 18 + cells * (g > 2 ? 8 : 4)
  const fixed = outB + cells * 2
  let ckB = Math.min(block, pxB), cpu = fixed + ckB
  const res = cacheable && (g === 2 || cacheOnly) ? await reuseDemand(sc, plan, slots, wk, cur) : null
  try { cur() } catch (e) { if (res) res.release(); throw e }
  if (res) return res
  if (cacheOnly) return null
  const deny = k => { pl.surfaceMetrics[k] = (pl.surfaceMetrics[k] || 0) + 1; return null }
  if (gpu > pl.maximumGpuBytes) return deny('imageryFeedbackGpuLimited')
  // A preview decode may still own the input workspace for a few ticks.
  // Keep the same deadline for CPU credit, GPU retirement and upload fences.
  // No bytes or GL slot are reserved until all three are available.
  const crowded = () => pl.inputBytes() + cpu > pl.inputCapacity()
  const dl = performance.now() + 250
  while (pl.gpuBytes + gpu > pl.maximumGpuBytes || hal.validating || crowded()) {
    cur()
    const tight = crowded()
    if (tight && cpu > pl.maximumInputBytes) return deny('imageryFeedbackInputLimited')
    if (pl.failure || performance.now() >= dl) return deny(tight ? 'imageryFeedbackInputLimited' :
      hal.validating ? 'imageryFeedbackValidationTimeout' : 'imageryFeedbackRetirementTimeout')
    if (tight && !pl.hasActiveInputWorkspace?.()) {
      // Only idle encoded responses can be reclaimed. Keep them if even
      // dropping all of them would not free enough space for a measurement.
      if (pl.inputBytes() + cpu > pl.inputCapacity() + (pl.residentBytes || 0) ||
          !pl.canEvictLruFor?.(cpu)) return deny('imageryFeedbackInputLimited')
      for (let i = 0; i < 32 && crowded() && pl.canEvictLruFor(cpu); ++i) pl.forget(pl.evictionCandidate())
      if (crowded()) await turn()
      continue
    }
    if (hal.validating) {
      // A sequence of texture uploads can consume every gap between
      // polls. Seal the current group and reserve its next free slot for
      // depth feedback. Keep waiting for the real fence and GL check.
      const g = hal.uploadGroup
      if (!g) { await wait(); continue }
      if (g.hasBuffers) hal.interruptUploadGroup()
      else hal.flushUploadGroup()
      hal.feedbackWaiters = (hal.feedbackWaiters || 0) + 1
      try {
        while (hal.validating && !pl.failure && performance.now() < dl) { await wait(); cur() }
      } finally {
        if (!--hal.feedbackWaiters) pl.wake()
      }
      continue
    }
    if (!tight && !pl.surfacePendingRetirements && !pl.surfaceRetirements?.length) {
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
  cur()
  // Each getBufferSubData round trip can wait on the browser GPU process.
  // Combine transfers where there is input credit, but retain the original
  // cancellation granularity and bound each CPU scan separately.
  const wide = Math.min(4 * block, pxB)
  if (pl.inputBytes() + fixed + wide <= pl.inputCapacity()) { ckB = wide; cpu = fixed + ckB }
  hal.validating = true; pl.gpuBytes += gpu; pl.gpuFeedbackBytes += gpu; pl.surfaceWorkBytes += cpu; pl.observeBytes()
  pl.surfaceMetrics.peakGpuBytes = Math.max(pl.surfaceMetrics.peakGpuBytes, pl.gpuBytes)
  pl.surfaceMetrics.peakSurfaceWorkBytes = Math.max(pl.surfaceMetrics.peakSurfaceWorkBytes, pl.surfaceWorkBytes)
  let fb, col, dep, pk, vao, fn, result, failure, iss = false, ret = false, chk = false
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
    const key = mercator ? fragment : measureImagery
    if (!hal.programs.has(key))
      hal.programs.set(key, linkProgram(G, vert, fragment(mercator), ['projection', 'origin', 'texels', 'depthFactor', 'first', 'grid',
        ...(mercator ? ['patchBounds'] : [])]))
    const {program:pg, uniforms:L} = hal.programs.get(key)
    fb = G.createFramebuffer(); col = G.createRenderbuffer(); dep = G.createRenderbuffer(); pk = G.createBuffer(); vao = G.createVertexArray()
    if (!fb || !col || !dep || !pk || !vao) throw Error('a')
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
    const subIndex = new Int16Array(slots).fill(-1), org = new Float32Array(3), eye = sc.frame.eyeOrigin
    let i = 0, next = 0
    while (i < rows.length) {
      cur(); G.bindFramebuffer(G.FRAMEBUFFER, fb); G.bindVertexArray(vao); G.useProgram(pg)
      G.viewport(0, 0, w, h); G.disable(G.BLEND); G.enable(G.CULL_FACE); G.cullFace(G.BACK); G.frontFace(G.CW)
      G.enable(G.DEPTH_TEST); G.depthMask(true); G.depthFunc(G.LEQUAL); const t0 = performance.now()
      do {
        const d = rows[i++]; if (!drawable(d)) continue
        if (subIndex[d.slot] < 0) {
          if (next === count) throw Error('s')
          subIndex[d.slot] = next++
        }
        for (let a = 0; a < 3; ++a) org[a] = d.anchorOrigin[a] - eye[a]
        if (mercator) {
          const {north, span, uniforms} = d.mercator
          G.uniform4f(L.patchBounds, north, span, uniforms[2], uniforms[3])
        }
        G.uniform3fv(L.origin, org); G.uniform1ui(L.first, 1 + b * subIndex[d.slot])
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
    const max = new Uint16Array(cells), pixels = new Uint32Array(cells), ck = new Uint8Array(ckB); let cov = 0, polarPixels = 0
    // RGBA8UI encodes two little-endian 16-bit words. Read them from
    // the charged scratch buffer without copying or unpacking four bytes.
    const pairs = littleEndian ? new Uint16Array(ck.buffer) : null
    let slice = performance.now()
    for (let o = 0; o < pxB; o += ckB) {
      cur(); const n = Math.min(pxB - o, ckB)
      G.bindBuffer(G.PIXEL_PACK_BUFFER, pk); G.getBufferSubData(G.PIXEL_PACK_BUFFER, o, ck, 0, n); G.bindBuffer(G.PIXEL_PACK_BUFFER, null)
      for (let start = 0; start < n; start += block) {
        const end = Math.min(start + block, n)
        for (let j = start; j < end; j += 4) {
          const t = pairs ? pairs[j >> 1] : ck[j] + ck[j + 1] * 256; if (!t) continue
          // The product of draw count and grid area is a multiple of four
          // strictly below 65536, leaving this tag for opaque polar caps.
          if (t === 65535 && mercator) { ++polarPixels; continue }
          const v = pairs ? pairs[(j >> 1) + 1] : ck[j + 2] + ck[j + 3] * 256; if (t > max.length || !v || v >= 0x7c00) throw Error('s')
          ++cov; ++pixels[t - 1]; if (v > max[t - 1]) max[t - 1] = v
        }
        if (performance.now() - slice >= 1 && o + end < pxB) { await turn(); cur(); slice = performance.now() }
      }
    }
    cur(); if (!(cov + polarPixels) || G.getError() !== G.NO_ERROR) throw Error('m')
    chk = true
    const {errors, subErrors} = unpackFeedback(max, g, subIndex)
    result = {errors, subErrors, pixels, subIndex, subGrid: g, release() { if (ret) { ret = false; pl.surfaceWorkBytes -= outB; pl.wake() } }}
    if (mercator) result.polarPixels = polarPixels
  } catch (e) {
    failure = e
  } finally {
    try { await drain() } finally {
      try {
        if (hal.epoch === ep && !G.isContextLost()) {
          G.bindFramebuffer(G.FRAMEBUFFER, null); G.bindVertexArray(null); G.bindBuffer(G.PIXEL_PACK_BUFFER, null)
          if (fn) G.deleteSync(fn); G.deleteBuffer(pk); G.deleteVertexArray(vao); G.deleteFramebuffer(fb)
          G.deleteRenderbuffer(col); G.deleteRenderbuffer(dep); G.useProgram(null)
          if (!chk) for (let i = 0; i < 8 && G.getError() !== G.NO_ERROR; ++i) {}
        }
        ret = !!result
      } finally { hal.validating = false; pl.gpuBytes -= gpu; pl.gpuFeedbackBytes -= gpu; pl.surfaceWorkBytes -= cpu - (ret ? outB : 0); pl.wake() }
    }
  }
  // Cache matching can yield. Release the GL slot and readback scratch
  // first, keeping only the measured arrays charged to this operation.
  if (result) {
    try {
      cur()
      if (cacheable && (g === 2 || cacheQuadrants)) {
        await rememberDemand(sc, plan, slots, result.errors, wk, cur)
        cur()
      }
      return result
    } catch (e) { result.release(); failure = e }
  }
  cur()
  if (failure?.name === 'AbortError') throw failure
  return deny('imageryFeedbackFailures')
}
module.exports = {measureImagery, unpackFeedback}
