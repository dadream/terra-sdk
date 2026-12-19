'use strict'

const assert = require('assert')
const {
  DEFAULT_DIMENSION, DESKTOP_MAX_SUBTILE_DEPTH, MINI_MAX_SUBTILE_DEPTH, EVEN_UV_PATTERNS, PATTERN_CORNERS,
  vertexIndex, uvCellToLattice, latticeToUvCell, patternContainsCell, evenPatternUv,
  createSubtileIndexTable, subtileCell, subtileUvTransform, emitSubtileSlices
} = require('../../sdk/js/terrain/subtile_index_table')
const {quadrantLayoutSteps, nativeEvenLayout, remapPositions} = require('../../sdk/js/terrain/quadrant_mesh')
const {geometryMetric, prepareImageryProjection, extractPatchCorners, subtileErrorEstimate} = require('../../sdk/js/terrain/imagery_error')
const {createSurfaceProgram} = require('../../adapters/webgl/lightweight_surface')
const {WebGLRenderHAL} = require('../../adapters/webgl/render_hal')
const visibleDemand = require('../../adapters/webgl/visible_imagery_demand')

function finish(iter) { let r; do { r = iter.next() } while (!r.done); return r.value }

// Exact port of sdk/src/frame/mesh.cpp:9-65 make_triangular_patch_strip_indices(N).
function makeNativeStrip(dimension) {
  const out = []
  let current = 0
  for (let y = 0; y < dimension; ++y) {
    const width = dimension - y
    const nextRow = current + width + 1
    const first = current + width
    if (out.length) out.push(out[out.length - 1], first, first)
    out.push(first)
    for (let x = width; x > 0; --x) out.push(nextRow + x - 1, current + x - 1)
    current = nextRow
  }
  assert.strictEqual(out.length, dimension * (dimension + 5) - 3)
  return Uint16Array.from(out)
}

function extractStripTriangles(strip) {
  const tris = []
  for (let offset = 2; offset < strip.length; ++offset) {
    const odd = offset & 1
    const a = strip[offset - 2 + odd], b = strip[offset - 1 - odd], c = strip[offset]
    if (a === b || b === c || a === c) continue
    tris.push([a, b, c])
  }
  return tris
}

// Canonical directed triangle key preserving exact cyclic winding order (no flip allowed!).
function windingKey(a, b, c) {
  if (a < b && a < c) return `${a},${b},${c}`
  if (b < a && b < c) return `${b},${c},${a}`
  return `${c},${a},${b}`
}

function testByteBudgets() {
  const desktop = createSubtileIndexTable({dimension: 64, maxDepth: DESKTOP_MAX_SUBTILE_DEPTH})
  assert.strictEqual(desktop.vertexCount, 2145)
  assert.strictEqual(desktop.triangleCount, 4096)
  assert.strictEqual(desktop.indexCount, 12288)
  assert.strictEqual(desktop.bytesPerLevel, 24576)
  assert.strictEqual(desktop.totalBytes, 122880, 'Desktop k=1..5 must be exact 120 KiB')
  assert.strictEqual(desktop.descriptors().length, 5)

  const mini = createSubtileIndexTable({dimension: 64, maxDepth: MINI_MAX_SUBTILE_DEPTH})
  assert.strictEqual(mini.totalBytes, 73728, 'Mini k=1..3 must be exact 72 KiB')
  assert.strictEqual(mini.descriptors().length, 3)
}

function testExactLatticeProof() {
  const N = DEFAULT_DIMENSION
  const strip = makeNativeStrip(N)
  const nativeTris = extractStripTriangles(strip)
  assert.strictEqual(nativeTris.length, N * N, 'Native 64x64 CBDAM lattice must have 4,096 triangles')
  const nativeSet = new Set(nativeTris.map(([a, b, c]) => windingKey(a, b, c)))
  assert.strictEqual(nativeSet.size, 4096)

  const table = createSubtileIndexTable({dimension: N, maxDepth: 5})
  for (let pattern = 0; pattern < EVEN_UV_PATTERNS; ++pattern) {
    const uv = evenPatternUv(pattern, N)
    assert.strictEqual(uv.length, 2145 * 2)

    for (let k = 1; k <= 5; ++k) {
      const g = 1 << k
      const level = table.levels[k]
      const slices = table.listSlices(pattern, k)
      assert.strictEqual(slices.length, (g * (g + 1)) >> 1)

      const seenTris = new Set()
      const seenOffsets = new Uint8Array(level.indices.length)
      const sliceByCell = new Map()
      const boundaryVertsByEdge = new Map()
      let totalIndices = 0

      for (const slice of slices) {
        assert.strictEqual(slice.byteOffset, slice.offset * 2)
        assert.strictEqual(slice.count % 3, 0)
        // Confirm getSlice round-trips identically with listSlices.
        const looked = table.getSlice(pattern, k, slice.subCol, slice.subRow)
        assert.deepStrictEqual(looked, slice)
        const [lx, ly] = uvCellToLattice(pattern, k, slice.subCol, slice.subRow)
        assert.deepStrictEqual(latticeToUvCell(pattern, k, lx, ly), [slice.subCol, slice.subRow])
        sliceByCell.set(`${slice.subCol},${slice.subRow}`, slice)

        const uMin = slice.subCol / g, uMax = (slice.subCol + 1) / g
        const vMin = slice.subRow / g, vMax = (slice.subRow + 1) / g
        const cellVerts = new Set()

        for (let i = slice.offset; i < slice.offset + slice.count; i += 3) {
          for (let j = 0; j < 3; ++j) {
            assert.strictEqual(seenOffsets[i + j], 0, 'Overlapping slice offset')
            seenOffsets[i + j] = 1
          }
          const a = level.indices[i], b = level.indices[i + 1], c = level.indices[i + 2]
          assert(a < 2145 && b < 2145 && c < 2145)
          const key = windingKey(a, b, c)
          assert(nativeSet.has(key), `Unknown or flipped triangle ${key} at pattern=${pattern} k=${k}`)
          assert(!seenTris.has(key), `Duplicate triangle ${key} at pattern=${pattern} k=${k}`)
          seenTris.add(key)

          for (const v of [a, b, c]) {
            const u = uv[v * 2], vv = uv[v * 2 + 1]
            assert(u >= uMin - 1e-7 && u <= uMax + 1e-7, `Vertex u=${u} outside [${uMin},${uMax}] at p=${pattern} k=${k}`)
            assert(vv >= vMin - 1e-7 && vv <= vMax + 1e-7, `Vertex v=${vv} outside [${vMin},${vMax}] at p=${pattern} k=${k}`)
            cellVerts.add(v)
          }
        }
        totalIndices += slice.count
        boundaryVertsByEdge.set(`${slice.subCol},${slice.subRow}`, cellVerts)

        // Verify affine UV transform maps every vertex in this slice into [0, 1]^2
        // for exact tile, intermediate ancestor, anchor tile, and coarse root L=0.
        for (const [anchorDepth, anchorRow, anchorCol, levelOffset] of [[10, 340, 820, 1], [11, 681, 1641, 1]]) {
          const anchor = [anchorDepth, anchorRow, anchorCol]
          const exactTile = subtileCell(anchor, levelOffset, k, slice.subCol, slice.subRow)
          // L=20 (d=10) reaches internal levels 12..16 (WMTS 13..17); L=22 (d=11) reaches 13..17 (WMTS 14..18).
          assert.strictEqual(exactTile.level, anchorDepth + levelOffset + k)
          for (const tile of [
            exactTile,
            {level: anchorDepth + levelOffset, row: anchorRow, column: anchorCol},
            {level: 0, row: 0, column: Math.floor(anchorCol / (2 ** (anchorDepth + levelOffset)))}
          ]) {
            const xform = subtileUvTransform(anchor, levelOffset, tile)
            for (const v of cellVerts) {
              const tu = uv[v * 2] * xform[0] + xform[2]
              const tv = uv[v * 2 + 1] * xform[1] + xform[3]
              assert(tu >= -1e-6 && tu <= 1 + 1e-6 && tv >= -1e-6 && tv <= 1 + 1e-6,
                `Affine UV out of bounds (${tu},${tv}) for tile L=${tile.level}`)
            }
          }
        }
      }

      // Exact 4,096 triangle coverage & exact 12,288 index partition.
      assert.strictEqual(totalIndices, 12288)
      assert.strictEqual(seenTris.size, 4096)
      for (let i = 0; i < seenOffsets.length; ++i) assert.strictEqual(seenOffsets[i], 1)

      // Exact boundary vertex identity across every shared interior dyadic seam.
      const step = N >> k
      for (const slice of slices) {
        const right = sliceByCell.get(`${slice.subCol + 1},${slice.subRow}`)
        if (right) {
          const uSeam = (slice.subCol + 1) / g
          const leftEdge = [...boundaryVertsByEdge.get(`${slice.subCol},${slice.subRow}`)].filter(v => Math.abs(uv[v * 2] - uSeam) < 1e-7).sort((a, b) => a - b)
          const rightEdge = [...boundaryVertsByEdge.get(`${slice.subCol + 1},${slice.subRow}`)].filter(v => Math.abs(uv[v * 2] - uSeam) < 1e-7).sort((a, b) => a - b)
          assert.strictEqual(leftEdge.length, step + 1)
          assert.deepStrictEqual(leftEdge, rightEdge, 'Horizontal seam vertex mismatch')
        }
        const bottom = sliceByCell.get(`${slice.subCol},${slice.subRow + 1}`)
        if (bottom) {
          const vSeam = (slice.subRow + 1) / g
          const topEdge = [...boundaryVertsByEdge.get(`${slice.subCol},${slice.subRow}`)].filter(v => Math.abs(uv[v * 2 + 1] - vSeam) < 1e-7).sort((a, b) => a - b)
          const botEdge = [...boundaryVertsByEdge.get(`${slice.subCol},${slice.subRow + 1}`)].filter(v => Math.abs(uv[v * 2 + 1] - vSeam) < 1e-7).sort((a, b) => a - b)
          assert.strictEqual(topEdge.length, step + 1)
          assert.deepStrictEqual(topEdge, botEdge, 'Vertical seam vertex mismatch')
        }
      }
    }
  }
}

function testNativeLayoutMetricParity() {
  const N = DEFAULT_DIMENSION, strip = makeNativeStrip(N)
  const vertexCount = 2145
  const rawPos = new Float32Array(vertexCount * 3)
  let v = 0
  for (let y = 0; y <= N; ++y) for (let x = 0; x <= N - y; ++x, ++v) {
    const fx = x / N, fy = y / N
    rawPos[v * 3] = fx * 1000
    rawPos[v * 3 + 1] = fy * 1000
    rawPos[v * 3 + 2] = 50 * Math.sin(fx * 3.1) * Math.cos(fy * 2.7)
  }
  const pack4 = pos => {
    const out = new Float32Array(pos.length / 3 * 4)
    for (let i = 0; i < pos.length / 3; ++i) {
      out[i * 4] = pos[i * 3]; out[i * 4 + 1] = pos[i * 3 + 1]; out[i * 4 + 2] = pos[i * 3 + 2]
    }
    return out
  }
  for (let pattern = 0; pattern < EVEN_UV_PATTERNS; ++pattern) {
    const uv = evenPatternUv(pattern, N)
    const quad = finish(quadrantLayoutSteps(uv, strip))
    const nat = nativeEvenLayout(uv, pattern, N)
    assert.strictEqual(nat.uv.length / 2, 2145, 'Native even layout must have zero seam vertex duplication')
    assert(quad.uv.length / 2 > 2145)
    assert.strictEqual(nat.splitTriangles, 0)

    const quadPos = remapPositions(quad, rawPos)
    const natPos = remapPositions(nat, rawPos)
    assert.deepStrictEqual(natPos, rawPos)

    const mQuad = finish(geometryMetric(quad, pack4(quadPos)))
    const mNat = finish(geometryMetric(nat, pack4(natPos)))
    assert.strictEqual(mNat.length, mQuad.length)
    for (let i = 0; i < mNat.length; ++i) {
      if (!Number.isFinite(mQuad[i])) assert.strictEqual(mNat[i], mQuad[i])
      else assert(Math.abs(mNat[i] - mQuad[i]) <= 1e-10, `Metric mismatch at p=${pattern} idx=${i}: ${mNat[i]} vs ${mQuad[i]}`)
    }
  }
}

function testHierarchicalMixedKCullingAndCoalescing() {
  const N = DEFAULT_DIMENSION, strip = makeNativeStrip(N)
  const nativeSet = new Set(extractStripTriangles(strip).map(([a, b, c]) => windingKey(a, b, c)))
  const table = createSubtileIndexTable({dimension: N, maxDepth: 5})
  const anchor = [10, 340, 820] // L=20 even patch, anchorLevel = 11 with levelOffset=1

  // 1. Mixed-k adaptive emission (no culling, all exact tiles resident):
  // Corner near (0,0) gets high error (descends to k=4..5), far region gets low error (stops at k=1..2).
  // Prove the mixed-k union STILL covers exact 4,096 triangles with 0 duplicates and 0 gaps!
  for (let pattern = 0; pattern < EVEN_UV_PATTERNS; ++pattern) {
    const [cu, cv] = PATTERN_CORNERS[pattern]
    const res = emitSubtileSlices({
      table, pattern, anchor, levelOffset: 1, maxImageryLevel: 17, targetPixelError: 1.25,
      emitDesired: true,
      evaluateCell(k, sc, sr) {
        const u = (sc + 0.5) / (1 << k), v = (sr + 0.5) / (1 << k)
        const dist = Math.hypot(u - cu, v - cv)
        return {visible: true, unitError: dist < 0.35 ? 24 : dist < 0.7 ? 6 : 2}
      },
      resolveResident: cell => ({level: cell.level, row: cell.row, column: cell.column, handle: {id: `${cell.level}/${cell.row}/${cell.column}`}, textureKey: `imagery/1/${cell.level}/${cell.row}/${cell.column}`})
    })
    assert(res.slices.length > 3 && res.slices.length < 120, `Expected compact mixed-k draw count, got ${res.slices.length}`)
    assert(res.maxDepthReached >= 4)
    const depths = new Set(res.slices.map(s => s.k))
    assert(depths.size >= 2, 'Expected mixed k depths in adaptive emission')

    const seen = new Set()
    for (const s of res.slices) {
      const idx = table.levels[s.k].indices
      for (let i = s.offset; i < s.offset + s.count; i += 3) {
        const key = windingKey(idx[i], idx[i + 1], idx[i + 2])
        assert(nativeSet.has(key) && !seen.has(key))
        seen.add(key)
      }
    }
    assert.strictEqual(seen.size, 4096, `Mixed-k partition must cover exact 4096 triangles at pattern=${pattern}`)
  }

  // 2. Resident-ancestor coalescing: when only L0 root is resident, all k=1..5 demand collapses to ONE draw!
  const rootTile = {level: 0, row: 0, column: 0, handle: {id: 'root0'}, textureKey: 'imagery/1/0/0/0'}
  const coalesced = emitSubtileSlices({
    table, pattern: 0, anchor, levelOffset: 1, maxImageryLevel: 17, targetPixelError: 1.25,
    emitDesired: true,
    evaluateCell: () => ({visible: true, unitError: 32}), // wants k=5 everywhere
    resolveResident: () => rootTile
  })
  assert.strictEqual(coalesced.slices.length, 1, 'Uniform L0 ancestor must coalesce to 1 whole-patch draw')
  assert.strictEqual(coalesced.slices[0].wholePatch, true)
  assert.strictEqual(coalesced.slices[0].offset, 0)
  assert.strictEqual(coalesced.slices[0].count, 12288)
  assert(coalesced.desiredCells.length === 528, 'Desired demand still records fine k=5 leaves while coalescing draws')
  assert(coalesced.coalescedNodes > 100)

  // 3. Partial coalescing + frustum culling:
  // Cull right half (u >= 0.5) using real metric + projection + corners!
  const uv0 = evenPatternUv(0, N)
  const nat0 = nativeEvenLayout(uv0, 0, N)
  const pos = new Float32Array(2145 * 3)
  let vi = 0
  for (let y = 0; y <= N; ++y) for (let x = 0; x <= N - y; ++x, ++vi) {
    pos[vi * 3] = (x / N) * 100 // x in [0, 100]
    pos[vi * 3 + 1] = (y / N) * 100 // y in [0, 100]
    pos[vi * 3 + 2] = 0
  }
  const packed = new Float32Array(2145 * 4)
  for (let i = 0; i < 2145; ++i) { packed[i * 4] = pos[i * 3]; packed[i * 4 + 1] = pos[i * 3 + 1]; packed[i * 4 + 2] = pos[i * 3 + 2] }
  const metric = finish(geometryMetric(nat0, packed))
  const corners = extractPatchCorners(pos, N, 3, 0.01)
  // Camera at (0, 0, 20) looking down -z; frustum covers roughly x in [-20, 20], y in [-20, 20].
  const snapshot = {
    projectionView: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -1, 20],
    viewMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -20, 0, 0, 0, 1],
    nearPlane: 0.1
  }
  const projection = prepareImageryProjection(snapshot, {width: 640, height: 640, verticalFov: Math.PI / 2})
  // Offscreen cell (u in [0.5, 1] -> x in [50, 100]) must be culled!
  assert.strictEqual(subtileErrorEstimate(metric, 0, 1, 1, 0, [0, 0, 0], projection, 256, corners).visible, false)
  assert.strictEqual(subtileErrorEstimate(metric, 0, 1, 0, 0, [0, 0, 0], projection, 256, corners).visible, true)

  const culled = emitSubtileSlices({
    table, pattern: 0, anchor, levelOffset: 1, maxImageryLevel: 17, targetPixelError: 0.5,
    metric, origin: [0, 0, 0], projection, tileSize: 256, corners,
    resolveResident: cell => ({level: cell.level, row: cell.row, column: cell.column, handle: {id: 't'}, textureKey: `imagery/1/${cell.level}/${cell.row}/${cell.column}`})
  })
  assert(culled.culledCells > 0, 'Offscreen cells must be culled')
  assert(culled.slices.length > 0 && culled.slices.every(s => s.subCol / (1 << s.k) < 0.5 && s.subRow / (1 << s.k) < 0.5),
    'All emitted slices must intersect the visible frustum')
}

function testFeedbackDecoding() {
  for (const g of [2, 4, 8, 16]) {
    // Include every finite, nonnegative half value, zeroes, and slot gaps.
    const data = new Uint16Array(0x7c00 + g * g)
    for (let i = 0; i < 0x7c00; ++i) data[i + g * g] = i
    const {errors, subErrors} = visibleDemand.unpackFeedback(data, g)
    const expected = new Float32Array(data.length / (g * g) * 4)
    assert.strictEqual(subErrors?.length, g === 2 ? undefined : data.length)
    for (let i = 0; i < data.length; ++i) {
      const bits = data[i], exp = bits >> 10
      const value = ((exp ? 1024 : 0) + (bits & 1023)) * 2 ** (Math.max(1, exp) - 25)
      if (subErrors) assert.strictEqual(subErrors[i], value)
      const x = i % g, y = Math.floor(i / g) % g
      const q = Math.floor(i / (g * g)) * 4 + Math.floor(x * 2 / g) + 2 * Math.floor(y * 2 / g)
      expected[q] = Math.max(expected[q], value)
    }
    assert.deepStrictEqual(errors, expected)
  }
}

async function testWebGL1AndWebGL2SubtileHAL() {
  // Confirm composeImagery is deleted and measureImagery remains exported.
  assert.strictEqual(typeof visibleDemand.measureImagery, 'function')
  assert.strictEqual(visibleDemand.composeImagery, undefined)

  for (const webgl2 of [false, true]) {
    let serial = 0, activeUnit = 0
    const sources = [], deletedBuffers = [], boundTextures = new Map(), draws = [], enabledAttrs = new Set()
    const transforms = {}
    const gl = {
      NO_ERROR: 0, ALREADY_SIGNALED: 3, CONDITION_SATISFIED: 4, TIMEOUT_EXPIRED: 5, WAIT_FAILED: 6,
      MAX_TEXTURE_SIZE: 7, ARRAY_BUFFER: 8, ELEMENT_ARRAY_BUFFER: 9,
      VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
      HIGH_FLOAT: 5, MAX_TEXTURE_IMAGE_UNITS: 6, TEXTURE_2D: 10, TEXTURE0: 100,
      BLEND: 11, CULL_FACE: 12, DEPTH_TEST: 13, LEQUAL: 14, BACK: 15, CW: 16, CCW: 17,
      COLOR_BUFFER_BIT: 1, DEPTH_BUFFER_BIT: 2, TRIANGLES: 4, UNSIGNED_SHORT: 5, FLOAT: 6, UNSIGNED_BYTE: 7, BYTE: 28,
      FRAMEBUFFER: 8, STATIC_DRAW: 9, RGBA: 18, RGBA8: 29, TEXTURE_MIN_FILTER: 19, TEXTURE_MAG_FILTER: 20,
      TEXTURE_WRAP_S: 21, TEXTURE_WRAP_T: 22, LINEAR: 23, CLAMP_TO_EDGE: 24,
      UNPACK_FLIP_Y_WEBGL: 25, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 26, UNPACK_COLORSPACE_CONVERSION_WEBGL: 27, NONE: 0,
      lost: false, queries: 0, elemBuf: null,
      isContextLost() { return this.lost },
      getShaderPrecisionFormat: () => ({precision: 23}),
      // WebGL1 test proves 2-sampler sub-tile path works with ONLY 2 texture units!
      getParameter: name => name === 7 ? 4096 : name === 6 ? (webgl2 ? 16 : 2) : 0,
      getExtension: () => null,
      createShader: type => ({type}),
      shaderSource(s, src) { s.src = src; sources.push(src) },
      compileShader() {}, getShaderParameter: () => true, deleteShader() {},
      createProgram: () => ({id: ++serial}), attachShader() {}, bindAttribLocation() {}, linkProgram() {},
      getProgramParameter: () => true, deleteProgram() {},
      getUniformLocation: (_, name) => name, getAttribLocation: (_, name) => name === 'a_position' ? 0 : name === 'a_uv' ? 1 : name === 'a_normal' ? 3 : 2,
      createBuffer: () => ({id: ++serial, kind: 'buffer'}),
      createTexture: () => ({id: ++serial, kind: 'texture'}),
      bindBuffer(target, buf) { if (target === this.ELEMENT_ARRAY_BUFFER) this.elemBuf = buf },
      bufferData() {}, bindTexture(_, tex) { boundTextures.set(activeUnit, tex) },
      pixelStorei() {}, texParameteri() {}, texImage2D() {}, texSubImage2D() {},
      activeTexture(u) { activeUnit = u - 100 },
      bindFramebuffer() {}, disable() {}, enable() {}, depthFunc() {}, depthMask() {}, clearColor() {}, clear() {},
      useProgram() {}, uniformMatrix4fv() {}, uniform1f() {}, uniform1i() {}, uniform3f() {}, uniform3fv() {},
      uniform4fv(name, data) { transforms[name] = Array.from(data) },
      enableVertexAttribArray(i) { enabledAttrs.add(i) }, disableVertexAttribArray(i) { enabledAttrs.delete(i) }, vertexAttribPointer() {},
      drawElements(mode, count, type, offset) {
        draws.push({mode, count, type, offset, elemBuf: this.elemBuf, unit0: boundTextures.get(0), unit1: boundTextures.get(1),
          rect:transforms.u_tile_xform, previousRect:transforms.u_old_xform})
      },
      deleteBuffer(b) { assert(!this.lost); deletedBuffers.push(b) },
      deleteTexture() {}, flush() {}, finish() {},
      getError() { ++this.queries; return 0 }
    }
    if (webgl2) {
      gl.texStorage2D = () => {}
      gl.fenceSync = () => ({ready: true})
      gl.clientWaitSync = () => gl.ALREADY_SIGNALED
      gl.deleteSync = () => {}
    }

    // Verify sub-tile shader has 0 `discard`, uses 2 samplers, and uses textureGrad (WebGL2) / texture2D (WebGL1).
    const prog = createSurfaceProgram(gl, {subtile: true})
    const fragSrc = sources[sources.length - 1]
    assert(!fragSrc.includes('discard'), 'Subtile shader must have zero discard')
    assert(fragSrc.includes('u_texture0, u_old0') && !fragSrc.includes('u_texture1'))
    assert(webgl2 ? fragSrc.includes('textureGrad(') : fragSrc.includes('texture2D('))
    prog.destroy()

    // On WebGL1 with 2 units, 4-quadrant program must still reject < 8 units.
    if (!webgl2) assert.throws(() => createSurfaceProgram(gl, {}), /eight texture units/)

    const hal = new WebGLRenderHAL(gl, {nowMs: () => 0})
    const pos = {kind: 'buffer', target: 'vertex', bytes: 2145 * 12, data: new Float32Array(2145 * 3)}
    const uv = {kind: 'buffer', target: 'vertex', bytes: 2145 * 8, data: evenPatternUv(0, 64)}
    const pix = {kind: 'texture', width: 1, height: 1, bytes: 4, pixels: new Uint8Array([1, 2, 3, 255])}
    const geom = hal.uploadBatch([pos, uv])
    const texA = hal.uploadBatch([pix]), texB = hal.uploadBatch([pix])
    if (webgl2) { while (hal.stats().completions) hal.poll() } else hal.finishPending('pressure')
    await Promise.all([geom.completion, texA.completion, texB.completion])

    // Explicit Mini (72 KiB) then Desktop (120 KiB) preallocation byte accounting.
    assert.strictEqual(hal.ensureSubtileIndexBuffers(MINI_MAX_SUBTILE_DEPTH), 73728)
    assert.strictEqual(hal.stats().subtileIndexBytes, 73728)
    assert.strictEqual(hal.stats().subtileIndexBuffers, 3)
    assert.strictEqual(hal.ensureSubtileIndexBuffers(DESKTOP_MAX_SUBTILE_DEPTH), 122880)
    assert.strictEqual(hal.stats().subtileIndexBytes, 122880)
    assert.strictEqual(hal.stats().subtileIndexBuffers, 5)

    const table = createSubtileIndexTable({dimension: 64, maxDepth: 5})
    const s1 = table.getSlice(0, 1, 0, 0)
    const s2 = table.getSlice(0, 2, 2, 0)
    const draw = {
      positions: geom.handles[0], uv: geom.handles[1], vertexCount: 2145, origin: [0, 0, 0], shaded: false,
      subtiles: [
        {k: s1.k, subCol: s1.subCol, subRow: s1.subRow, offset: s1.offset, byteOffset: s1.byteOffset, count: s1.count,
          texture: texA.handles[0], rect: [2, 2, 0, 0], mix: 1},
        {k: s2.k, subCol: s2.subCol, subRow: s2.subRow, offset: s2.offset, byteOffset: s2.byteOffset, count: s2.count,
          texture: texB.handles[0], rect: [4, 4, -2, 0], previousTexture: texA.handles[0], previousRect: [2, 2, 0, 0], mix: 0.4}
      ]
    }
    hal.prepareDraw(draw)
    const queriesBefore = gl.queries
    assert(hal.drawBatch({projection: new Float32Array(16), draws: [draw]}))
    assert.strictEqual(enabledAttrs.size, 0, 'Default VAO must not leak enabled vertex attrib arrays after subtile drawBatch')
    assert.strictEqual(gl.queries, queriesBefore, 'Subtile drawBatch must never call gl.getError()')
    assert.strictEqual(draws.length, 2)
    assert.strictEqual(draws[0].count, s1.count)
    assert.strictEqual(draws[0].offset, s1.byteOffset)
    assert.strictEqual(draws[1].count, s2.count)
    assert.strictEqual(draws[1].offset, s2.byteOffset)
    assert.strictEqual(draws[1].unit0, hal.resources.get(texB.handles[0]).native)
    assert.strictEqual(draws[1].unit1, hal.resources.get(texA.handles[0]).native)
    assert.strictEqual(hal.stats().subtileDrawCalls, 2)
    assert.deepStrictEqual(draws[0].rect, draw.subtiles[0].rect, 'First slice must initialize the UV transform')
    assert.deepStrictEqual(draws[1].rect, draw.subtiles[1].rect)
    assert.deepStrictEqual(draws[1].previousRect, draw.subtiles[1].previousRect)
    // The next frame starts with a different transform than the last slice.
    assert(hal.drawBatch({projection: new Float32Array(16), draws: [draw]}))
    assert.deepStrictEqual(draws[2].rect, draw.subtiles[0].rect, 'Stale UV transform carried across frames')
    assert.deepStrictEqual(draws[3].previousRect, draw.subtiles[1].previousRect)

    // On WebGL2 (16 units), verify a mixed frame combining a standard 4-quadrant draw + sub-tile draw!
    if (webgl2) {
      const cellBuf = {kind: 'buffer', target: 'vertex', bytes: 2145 * 2, data: new Uint8Array(2145 * 2)}
      const idxBuf = {kind: 'buffer', target: 'index', bytes: 6, data: new Uint16Array([0, 1, 2])}
      const extra = hal.uploadBatch([cellBuf, idxBuf])
      while (hal.stats().completions) hal.poll()
      await extra.completion
      const quadDraw = {
        positions: geom.handles[0], uv: geom.handles[1], cell: extra.handles[0], indices: extra.handles[1],
        cellType: 'uint8', count: 3, vertexCount: 2145, origin: [0, 0, 0], shaded: false,
        bindings: Array.from({length: 4}, () => ({texture: texA.handles[0], rect: [1, 1, 0, 0]})), mix: 1
      }
      const qBefore = gl.queries, drawsBefore = draws.length
      assert(hal.drawBatch({projection: new Float32Array(16), draws: [quadDraw, draw]}))
      assert.strictEqual(gl.queries, qBefore, 'Mixed quadrant + subtile drawBatch must never call gl.getError()')
      assert.strictEqual(draws.length - drawsBefore, 3, 'Mixed batch must emit 1 quadrant draw + 2 subtile draws')
      assert.deepStrictEqual(draws[drawsBefore + 1].rect, draw.subtiles[0].rect)
      const retireExtra = hal.retire(extra.handles)
      while (hal.stats().completions) hal.poll()
      await retireExtra
    }

    // Retiring texA must fail in-memory without calling gl.getError().
    const queriesBeforeStale = gl.queries
    const retireA = hal.retire(texA.handles)
    assert.throws(() => hal.drawBatch({projection: new Float32Array(16), draws: [draw]}), err => err.code === 'stale_gpu_handle')
    assert.strictEqual(gl.queries, queriesBeforeStale)
    if (webgl2) { while (hal.stats().completions) hal.poll() } else hal.finishPending('destroy')
    await retireA

    hal.releaseDraw(draw)
    const retireRest = hal.retire(geom.handles.concat(texB.handles))
    if (webgl2) { while (hal.stats().completions) hal.poll() } else hal.finishPending('destroy')
    await retireRest
    const deletedBeforeDestroy = deletedBuffers.length
    hal.destroy()
    assert.strictEqual(hal.stats().subtileIndexBytes, 0)
    assert.strictEqual(hal.stats().subtileIndexBuffers, 0)
    assert.strictEqual(deletedBuffers.length - deletedBeforeDestroy, 5, 'All 5 static subtile IBOs must be deleted on destroy()')

    // Context loss must zero subtileIndexBytes without calling gl.deleteBuffer().
    const halLost = new WebGLRenderHAL(gl, {nowMs: () => 0})
    assert.strictEqual(halLost.ensureSubtileIndexBuffers(MINI_MAX_SUBTILE_DEPTH), 73728)
    const deletedBeforeLoss = deletedBuffers.length
    gl.lost = true
    halLost.contextLost()
    assert.strictEqual(halLost.stats().subtileIndexBytes, 0)
    assert.strictEqual(halLost.stats().subtileIndexBuffers, 0)
    assert.strictEqual(deletedBuffers.length, deletedBeforeLoss, 'Must not delete GL buffers after context loss')
    halLost.destroy()
  }
}

async function main() {
  testByteBudgets()
  testExactLatticeProof()
  testNativeLayoutMetricParity()
  testHierarchicalMixedKCullingAndCoalescing()
  testFeedbackDecoding()
  await testWebGL1AndWebGL2SubtileHAL()
  console.log('Dyadic subtile slice proof (patterns 0..3 x k=1..5, 4096 tris, 0 cracks, mixed-k culling/coalescing, WebGL1+2 HAL zero-leak) passed')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
