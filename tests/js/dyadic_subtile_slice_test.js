'use strict'

const assert = require('assert')
const {
  DEFAULT_DIMENSION, DESKTOP_MAX_SUBTILE_DEPTH, MINI_MAX_SUBTILE_DEPTH, EVEN_UV_PATTERNS, PATTERN_CORNERS,
  vertexIndex, uvCellToLattice, latticeToUvCell, metricCorners, patternContainsCell, evenPatternUv,
  createSubtileIndexTable, subtileCell, subtileUvTransform, scanSubtileDemand, emitSubtileSlices
} = require('../../sdk/js/terrain/subtile_index_table')
const {quadrantLayoutSteps, nativeEvenLayout, nativeEvenLayoutSteps, remapPositions} = require('../../sdk/js/terrain/quadrant_mesh')
const {geometryMetric, prepareImageryProjection, extractPatchCorners, subtileErrorEstimate, subtileBox} = require('../../sdk/js/terrain/imagery_error')
const {createSurfaceProgram} = require('../../adapters/webgl/lightweight_surface')
const {WebGLRenderHAL} = require('../../adapters/webgl/render_hal')
const visibleDemand = require('../../adapters/webgl/visible_imagery_demand')

// A deep patch and the quadrant path must place every ancestor in
// identical texture coordinates, including the last column at the seam.
{
  const {cellRectangle, parentCell} = require('../../sdk/js/imagery/terra_imagery_adapter')
  for (const level of [1,14,24,31,40]) {
    const size = 2 ** level
    const patch = {level,row:size-1,column:size*2-1}
    for (let z=0; z<=level; ++z) {
      const tile = parentCell(patch,z), u = 2 ** (z-level)
      const expected = [u,u,1-u,1-u]
      assert.deepStrictEqual(cellRectangle(patch,tile),expected)
      assert.deepStrictEqual(subtileUvTransform([level-1,patch.row,patch.column],1,tile),new Float32Array(expected))
    }
  }
}
const {ImageryResidencyPool} = require('../../sdk/js/imagery/imagery_residency_pool')
const {TileBindingResolver} = require('../../sdk/js/imagery/tile_binding_resolver')
const {oddSubtileLayoutSteps, oddSubtileRanges} = require('../../sdk/js/terrain/odd_subtile_layout')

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
    const steps = nativeEvenLayoutSteps(uv, pattern, N)
    let result, pauses = 0
    while (!(result = steps.next()).done) ++pauses
    assert(pauses >= 16, 'The cold 64-cell layout must yield between groups of rows')
    assert.deepStrictEqual(result.value, nat)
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
    table: {...table, getSlice() { assert.fail('A coalesced child built a discarded slice') }},
    pattern: 0, anchor, levelOffset: 1, maxImageryLevel: 17, targetPixelError: 1.25,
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

  const previous = [{id: 'old-west'}, {id: 'old-east'}]
  const fading = emitSubtileSlices({
    table, pattern: 0, anchor, levelOffset: 1, maxSubGridDepth: 2,
    evaluateCell: () => ({visible: true, unitError: 32}),
    resolveResident: cell => ({...rootTile, mix: .4, previousTile: rootTile, previousHandle: previous[(cell.column >> 1) & 1]})
  })
  assert.strictEqual(fading.slices.length, 3, 'Adjacent fades with different old textures must not merge')
  for (const s of fading.slices) {
    assert.strictEqual(s.previousTexture, previous[s.subCol])
    assert.deepStrictEqual(s.previousRect, subtileUvTransform(anchor, 1, rootTile))
    assert.strictEqual(s.mix, .4)
  }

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
  // A diagonal quadrant need not start with an occupied bin. Reuse one
  // numeric destination across empty, coarse, and single-bin cells.
  const bins = new Float64Array(16 * 7).fill(Infinity), scratch = new Float64Array(7)
  bins.set([1, 2, 3, 8, 8, 8, 7], 7)
  bins.set([2, 1, 4, 5, 9, 10, 13], 21)
  assert.deepStrictEqual(Array.from(subtileBox(bins, 0, 1, 0, 0, null, scratch)), [1, 1, 3, 8, 9, 10, 13])
  assert.equal(subtileBox(bins, 0, 2, 0, 0, null, scratch), null)
  assert.deepStrictEqual(Array.from(subtileBox(bins, 0, 2, 1, 0, null, scratch)), [1, 2, 3, 8, 8, 8, 7])
  // Offscreen cell (u in [0.5, 1] -> x in [50, 100]) must be culled!
  assert.strictEqual(subtileErrorEstimate(metric, 0, 1, 1, 0, [0, 0, 0], projection, 256, corners).visible, false)
  assert.strictEqual(subtileErrorEstimate(metric, 0, 1, 0, 0, [0, 0, 0], projection, 256, corners).visible, true)
  const sample = {}
  const measure = (m, c) => subtileErrorEstimate(m, 0, 1, c, 0, [0, 0, 0], projection, 256, corners, sample)
  assert.strictEqual(measure(metric, 0), sample)
  assert(sample.visible && Number.isFinite(sample.unitError) && sample.unitError > 0)
  assert.deepStrictEqual(measure(metric, 1), {visible: false, unitError: 0})
  assert.deepStrictEqual(measure(null, 0), {visible: true, unitError: Infinity})

  const culled = emitSubtileSlices({
    table, pattern: 0, anchor, levelOffset: 1, maxImageryLevel: 17, targetPixelError: 0.5,
    metric, origin: [0, 0, 0], projection, tileSize: 256, corners,
    resolveResident: cell => ({level: cell.level, row: cell.row, column: cell.column, handle: {id: 't'}, textureKey: `imagery/1/${cell.level}/${cell.row}/${cell.column}`})
  })
  assert(culled.culledCells > 0, 'Offscreen cells must be culled')
  assert(culled.slices.length > 0 && culled.slices.every(s => s.subCol / (1 << s.k) < 0.5 && s.subRow / (1 << s.k) < 0.5),
    'All emitted slices must intersect the visible frustum')
  const cut = {table, projection, levelOffset:1, target:.5, depth:table.maxDepth, source:{maximum_level:17, tile_size:256},
    stack:[], sample:{}, worst:0, steps:0}
  const draw = {slot:0, anchor, uvPattern:0, worldOrigin:[0,0,0], imageryMask:0}
  const patch = {draw, metric, corners, centerWeight:1, anchorLevel:anchor[0]+1, maxLevel:17}
  const demand = finish(scanSubtileDemand(cut, patch))
  assert.deepStrictEqual(demand.map(d => d.cell), culled.slices.map(s => s.cell))
  assert.strictEqual(cut.worst, Math.max(...demand.map(d => d.rootError)))
  assert.strictEqual(draw.imageryMask, 1)
  assert.strictEqual(cut.stack.length, 0)
  cut.feedback = {errors:[0,1,1,1]}
  assert.deepStrictEqual(finish(scanSubtileDemand(cut, patch)), [], 'The depth pass can prune the remaining quadrant')
  assert.strictEqual(cut.stack.length, 0)
  testStableSubtileBindings(metric, projection)
  testDiagonalBindings()
}

function testDiagonalBindings() {
  const pool = new ImageryResidencyPool({sourceToken:{}, imageryVersion:1, epoch:1, maximumTextureBytes:8*256*256*4})
  const resolver = new TileBindingResolver({pool, fadeDurationMs:150})
  const indices = finish(oddSubtileLayoutSteps([0, 0, 1, 0, .5, 1], [0, 1, 2])).buffers.indices
  const draw = {anchor:[0,0,0], indices:'diagonal', oddSub:oddSubtileRanges(indices),
    quadrantCells:Array.from({length:4}, (_, q) => ({level:1, row:q >> 1, column:q & 1}))}
  const cut = {draws:[draw]}
  const resolve = options => {
    resolver.resolveCut(cut, {force:true, enableFade:false, ...options})
    return draw.subtiles
  }
  const add = (level, column) => pool.admitTile({level, row:0, column, handle:{}}).slot.handle
  try {
    const root = add(0, 0), whole = resolve()
    const second = resolver.resolveCut(cut, {enableFade:true})
    assert.strictEqual(second.skipped, true, 'Enabling fade alone must not traverse every subtile again')
    assert.strictEqual(second.reboundQuadrants, 0)
    assert.strictEqual(draw.subtiles, whole)
    assert.strictEqual(resolve(), whole)
    const west = add(1, 0), first = resolve(), next = resolve()
    assert.deepStrictEqual(first.map(s => s.texture), [west, root, root, root])
    first.forEach((slice, i) => assert.strictEqual(next[i], slice))
    draw.indices = 'new-layout'
    const changed = resolve()
    changed.forEach((slice, i) => {
      assert.notStrictEqual(slice, first[i])
      assert.strictEqual(slice.indices, draw.indices)
    })
    const east = add(1, 1)
    const start = resolve({enableFade:true, nowMs:10})[1]
    const middle = resolve({enableFade:true, nowMs:85})[1]
    assert.notStrictEqual(start, middle)
    assert.strictEqual(start.mix, 0)
    assert.strictEqual(middle.previousTexture, root)
    assert.strictEqual(middle.texture, east)
    assert.strictEqual(middle.mix, .5)
    const end = resolve({enableFade:true, nowMs:160})[1]
    assert.strictEqual(end.previousTexture, undefined)
    assert.strictEqual(pool.fadePinnedCount, 0)
    assert.strictEqual(resolve()[1], end)
    const merged = resolve({maxLevel:0,allowDowngrade:true})
    assert.strictEqual(merged.length, 1)
    assert.strictEqual(merged[0].texture, root)
    assert.strictEqual(resolve({maxLevel:0,allowDowngrade:true})[0], merged[0])
    assert.strictEqual(resolve()[1].texture, east)
  } finally {
    resolver.destroy()
    pool.destroy()
  }
}

function testStableSubtileBindings(metric, projection) {
  const pool = new ImageryResidencyPool({sourceToken: {}, imageryVersion: 1, epoch: 1, maximumTextureBytes: 8 * 256 * 256 * 4})
  const resolver = new TileBindingResolver({pool, fadeDurationMs: 150})
  const add = (level, column) => pool.admitTile({level, row: 0, column, handle: {level, column, epoch: pool.epoch}}).slot.handle
  const draw = {anchor: [0, 0, 0], uvPattern: 0, subtileCapable: true, origin: [0, 0, 0], metric,
    quadrantCells: Array.from({length: 4}, (_, q) => ({level: 1, row: q >> 1, column: q & 1}))}
  const cut = {draws: [draw]}
  const resolve = options => {
    resolver.resolveCut(cut, {force: true, enableFade: false, targetPixelError: 1e6, ...options})
    return draw.subtiles
  }
  try {
    const root = add(0, 0), west = add(1, 0)
    const initial = resolve(), stable = resolve()
    assert.strictEqual(initial.length, 3)
    assert.deepStrictEqual(initial.map(s => s.texture), [west, root, root])
    for (let i = 0; i < stable.length; ++i) assert.strictEqual(stable[i], initial[i])
    assert.notStrictEqual(stable[1].rect, stable[2].rect, 'Sibling UV transforms must remain independent')
    const clipped = resolve({projection})
    assert.strictEqual(clipped.length, 1)
    assert.strictEqual(clipped[0], initial[0])
    assert.strictEqual(resolve().length, 3, 'Reprojection must expose the discarded cells again')
    const rootOnly = {maxLevel:0, allowDowngrade:true}
    const merged = resolve(rootOnly)
    assert.strictEqual(merged.length, 1)
    assert.strictEqual(merged[0].wholePatch, true)
    assert.strictEqual(resolve(rootOnly)[0], merged[0])
    assert.strictEqual(resolve()[0].texture, west)
    const east = add(1, 1)
    const start = resolve({enableFade: true, nowMs: 10})[1]
    const middle = resolve({enableFade: true, nowMs: 85})[1]
    assert.notStrictEqual(middle, start)
    assert.strictEqual(start.mix, 0)
    assert.strictEqual(middle.mix, .5)
    assert.strictEqual(middle.previousTexture, root)
    assert.strictEqual(middle.texture, east)
    const end = resolve({enableFade: true, nowMs: 160})[1]
    assert.strictEqual(end.previousTexture, undefined)
    assert.strictEqual(pool.fadePinnedCount, 0)
    const resized = resolve({subtileTable: createSubtileIndexTable({dimension: 32})})
    assert.strictEqual(resized[1].count * 4, end.count, 'A changed index range invalidates the previous slice')
    pool.setEpoch(2)
    add(0, 0); add(1, 0)
    const replacement = add(1, 1), restored = resolve()[1]
    assert.strictEqual(restored.textureKey, end.textureKey)
    assert.strictEqual(restored.texture, replacement)
    assert.notStrictEqual(restored.texture, east)
    add(0, 1)
    const moved = add(1, 2)
    draw.anchor = [0, 0, 1]
    for (const c of draw.quadrantCells) c.column += 2
    assert.strictEqual(resolve()[0].texture, moved)
  } finally {
    resolver.destroy()
    pool.destroy()
  }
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

async function testFeedbackTags(hal, draw) {
  const tags = [], images = {}, work = {check() {}, wait: p => p}
  let grid, invalid = 0, capacity = 8 << 20, links = 0, deletes = 0
  const renderHAL = Object.create(hal)
  renderHAL.gl = {...hal.gl, FRAMEBUFFER_COMPLETE: 1, checkFramebufferStatus: () => 1,
    linkProgram() { ++links }, deleteProgram() { ++deletes },
    createFramebuffer: Object, createRenderbuffer: Object, createVertexArray: Object,
    bindRenderbuffer() {}, renderbufferStorage() {}, framebufferRenderbuffer() {}, bindVertexArray() {},
    deleteFramebuffer() {}, deleteRenderbuffer() {}, deleteVertexArray() {}, deleteBuffer() {},
    viewport() {}, cullFace() {}, frontFace() {}, clearBufferuiv() {}, readPixels() {}, drawElements() {},
    uniform1ui(k, v) { if (k === 'grid') grid = v; else if (k === 'first') tags.push(v) },
    getBufferSubData(_, offset, data) {
      const last = tags.at(-1) + grid * grid - 1 + invalid
      // Two samples in the first bin, one background pixel, one last-bin sample.
      data.set([1, 0, 0, 60, 1, 0, 0, 64, 0, 0, 0, 0, last & 255, last >> 8, 0, 66])
    }}
  const plan = {spec: {images, revision: 3, viewVersion: 1}}
  const pipeline = {renderHAL, displayedCut: plan, surfaceMetrics: {peakGpuBytes: 0, peakSurfaceWorkBytes: 0},
    gpuBytes: 0, gpuFeedbackBytes: 0, maximumGpuBytes: 48, surfaceWorkBytes: 0,
    inputBytes: () => 0, inputCapacity: () => capacity, wake() {}, observeBytes() {}}
  const sc = {images, pipeline, previewVersion: 1, navigation: {version: 1}, view: {width: 4, height: 1},
    frame: {eyeOrigin: draw.origin, projection: new Float32Array(16), logDepth: 0},
    adapter: {source: {tile_size: 256}}, tasks: {runBackground: finish}}
  const measure = (cacheOnly = false, cacheQuadrants) =>
    visibleDemand.measureImagery(sc, plan.spec, work, 1, {cacheOnly, cacheQuadrants})
  const row = (slot, visible = true) => ({slot, visible, anchorOrigin: draw.origin, ...draw})
  for (const [n, g, slots = n + 17] of [[12, 16, 642], [159, 16, 848], [443, 8, 1398], [255, 16, 131072],
    [256, 8], [1023, 8], [1024, 4], [4095, 4], [4096, 2], [16383, 2], [16384, 0]]) {
    plan.resolved = [row(slots - 1), row(slots - 2, false), ...Array.from({length: n - 1}, (_, i) => row(i))]
    tags.length = 0
    const fb = await measure()
    if (!g) { assert.strictEqual(fb, null); assert.strictEqual(tags.length, 0); continue }
    const b = g * g, cells = n * b
    assert.strictEqual(fb.subGrid, g)
    assert.strictEqual(tags.length, n)
    assert(tags.every((v, i) => v === 1 + b * i && v + b <= 65536))
    assert.strictEqual(fb.subIndex[slots - 2], -1)
    assert.strictEqual(fb.subIndex[slots - 1], 0)
    assert.strictEqual(fb.subIndex[n - 2], n - 1)
    assert.strictEqual(fb.errors.length, slots * 4)
    assert.strictEqual(fb.errors[(slots - 1) * 4], 2)
    assert.strictEqual(fb.errors[(n - 2) * 4 + 3], 3)
    assert.strictEqual(fb.subErrors?.length, g > 2 ? cells : undefined)
    if (fb.subErrors) assert.strictEqual(fb.subErrors.at(-1), 3)
    assert.strictEqual(fb.pixels.length, cells)
    assert.strictEqual(fb.pixels[0], 2)
    assert.strictEqual(fb.pixels.at(-1), 1)
    assert.strictEqual(pipeline.surfaceWorkBytes, fb.errors.byteLength + fb.subIndex.byteLength +
      fb.pixels.byteLength + (fb.subErrors?.byteLength || 0))
    fb.release(); fb.release()
    assert.strictEqual(pipeline.surfaceWorkBytes, 0)
  }
  plan.resolved = [row(71), row(6, false), row(1)]
  const cpu = 72 * 18 + 512 * 10 + 16
  // Cross a grouped transfer, all internal block boundaries and a partial
  // final read. Check the same counts at the smaller, original input limit.
  const original = renderHAL.gl.getBufferSubData, block = 131072
  sc.view = {width: 512, height: 259}
  const size = sc.view.width * sc.view.height * 4
  pipeline.maximumGpuBytes = size * 3
  for (const blocks of [4, 1]) {
    const width = block * blocks
    capacity = cpu - 16 + width
    let cursor = 0
    renderHAL.gl.getBufferSubData = (_, offset, data, from, count) => {
      assert.strictEqual(offset, cursor)
      assert.strictEqual(data.byteLength, width)
      assert.strictEqual(count, Math.min(width, size - cursor))
      assert.strictEqual(pipeline.surfaceWorkBytes, capacity)
      const px = [1, 0, 0, 60]
      for (let j = 0; j < count; j += 4) data.set(px, j)
      data.set([0, 2, 0, 64], count - 4)
      cursor += count
    }
    const fb = await measure(false, false)
    assert.strictEqual(cursor, size)
    assert.strictEqual(fb.pixels[0], size / 4 - Math.ceil(size / width))
    assert.strictEqual(fb.pixels.at(-1), Math.ceil(size / width))
    assert.strictEqual(fb.subErrors.at(-1), 2)
    fb.release()
    assert.deepStrictEqual([pipeline.surfaceWorkBytes, pipeline.gpuBytes, renderHAL.validating], [0, 0, false])
  }
  sc.view = {width: 4, height: 1}
  pipeline.maximumGpuBytes = 48
  renderHAL.gl.getBufferSubData = original
  capacity = cpu - 1
  assert.strictEqual(await measure(), null)
  capacity = cpu
  let previewBytes = 1
  pipeline.hasActiveInputWorkspace = () => !!previewBytes
  pipeline.residentBytes = 0
  pipeline.inputBytes = () => previewBytes + pipeline.residentBytes
  const stale = measure(false, false)
  sc.previewVersion = 2
  await assert.rejects(stale, e => e.name === 'AbortError')
  sc.previewVersion = 1
  const pending = measure(false, false)
  assert.deepStrictEqual([pipeline.gpuBytes, pipeline.surfaceWorkBytes, renderHAL.validating], [0, 0, false])
  previewBytes = 0
  const recovered = await pending
  assert.strictEqual(recovered.pixels[0], 2, 'Transient preview credit must not force an estimated target')
  recovered.release()
  assert.strictEqual(pipeline.surfaceMetrics.imageryFeedbackInputLimited, 1)
  const idle = {}
  pipeline.residentBytes = 1
  pipeline.evictionCandidate = () => idle
  pipeline.canEvictLruFor = needed => needed === cpu && pipeline.residentBytes > 0
  pipeline.forget = entry => { assert.strictEqual(entry, idle); --pipeline.residentBytes }
  capacity = cpu - 1
  assert.strictEqual(await measure(false, false), null)
  assert.strictEqual(pipeline.residentBytes, 1, 'A permanent limit must leave the encoded cache intact')
  capacity = cpu
  const reclaimed = await measure(false, false)
  assert.strictEqual(pipeline.residentBytes, 0)
  reclaimed.release()
  invalid = 1
  assert.strictEqual(await measure(), null)
  assert.strictEqual(pipeline.surfaceMetrics.imageryFeedbackFailures, 1)
  assert.deepStrictEqual([pipeline.gpuBytes, pipeline.gpuFeedbackBytes, pipeline.surfaceWorkBytes, renderHAL.validating], [0, 0, 0, false])
  capacity *= 2; invalid = 0
  let cached, released = 0, jobs = 0
  pipeline.cachePreparedBytes = (_, key, data) => { cached = data }
  pipeline.borrowPreparedBytes = () => cached && {data: cached, release() { ++released }}
  sc.tasks.runBackground = iter => {
    ++jobs
    assert.deepStrictEqual([renderHAL.validating, pipeline.gpuBytes, pipeline.gpuFeedbackBytes], [false, 0, 0])
    return finish(iter)
  }
  const fine = await measure(false, false)
  assert.strictEqual(jobs, 0, 'Fine feedback must be able to skip the quadrant-only copy')
  assert.strictEqual(cached, undefined)
  fine.release()
  const measured = await measure(), reused = await measure(true, false)
  assert.deepStrictEqual([fine.errors, fine.subErrors, fine.pixels, fine.subIndex],
    [measured.errors, measured.subErrors, measured.pixels, measured.subIndex])
  assert.deepStrictEqual(reused.errors, measured.errors)
  assert.strictEqual(reused.subIndex, undefined)
  measured.release(); reused.release()
  plan.resolved[1].visible = true; plan.resolved[2].visible = false
  assert.strictEqual(await measure(true), null, 'Same submitted count with different slots cannot reuse feedback')
  assert.strictEqual(released, 2)

  capacity = 2 << 20
  plan.resolved = Array.from({length:4096}, (_, i) => row(i))
  const coarse = await measure(false, false), submitted = tags.length
  const hit = await measure(false, false)
  assert.strictEqual(coarse.subGrid, 2)
  assert.strictEqual(tags.length, submitted, 'A 2×2 cache hit needs no GL pass')
  assert.deepStrictEqual(hit.errors, coarse.errors)
  coarse.release(); hit.release()

  // A new upload can own GL while an obsolete CPU cache job unwinds.
  plan.resolved = [row(0), row(1)]
  const previous = cached
  sc.tasks.runBackground = iter => {
    assert.strictEqual(renderHAL.validating, false)
    renderHAL.validating = true
    sc.previewVersion = 2
    return finish(iter)
  }
  await assert.rejects(measure(), e => e.name === 'AbortError')
  assert.strictEqual(cached, previous)
  assert.strictEqual(renderHAL.validating, true)
  assert.deepStrictEqual([pipeline.gpuBytes, pipeline.gpuFeedbackBytes, pipeline.surfaceWorkBytes], [0, 0, 0])
  assert.deepStrictEqual([links, deletes], [1, 0], 'All feedback grids share a linked program')
  assert(hal.programs.has(visibleDemand.measureImagery))
  return () => assert.equal(deletes, 1, 'Destroy the feedback program with the owning GL epoch')
}

async function testWebGL1AndWebGL2SubtileHAL() {
  // Confirm composeImagery is deleted and measureImagery remains exported.
  assert.strictEqual(typeof visibleDemand.measureImagery, 'function')
  assert.strictEqual(visibleDemand.composeImagery, undefined)

  for (const webgl2 of [false, true]) {
    let feedbackReleased
    let serial = 0, activeUnit = 0
    const sources = [], deletedBuffers = [], boundTextures = new Map(), draws = [], enabledAttrs = new Set()
    const transforms = {}, unitChanges = [], packedRects = []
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
      activeTexture(u) { activeUnit = u - 100; unitChanges.push(activeUnit) },
      bindFramebuffer() {}, disable() {}, enable() {}, depthFunc() {}, depthMask() {}, clearColor() {}, clear() {},
      useProgram() {}, uniformMatrix4fv() {}, uniform1f() {}, uniform1i() {},
      uniform3f(name, x, y, z) { transforms[name] = [x, y, z].map(Math.fround) },
      uniform3fv(name, data) { transforms[name] = Array.from(data) },
      uniform4f(name, x, y, z, w) { transforms[name] = [x, y, z, w].map(Math.fround) },
      uniform4fv(name, data) {
        if (name === 'u_tile_xform') packedRects.push(data)
        transforms[name] = Array.from(data)
      },
      enableVertexAttribArray(i) { enabledAttrs.add(i) }, disableVertexAttribArray(i) { enabledAttrs.delete(i) }, vertexAttribPointer() {},
      drawElements(mode, count, type, offset) {
        draws.push({mode, count, type, offset, elemBuf: this.elemBuf, unit0: boundTextures.get(0), unit1: boundTextures.get(1),
          rect:transforms.u_tile_xform, previousRect:transforms.u_old_xform, origin:transforms.u_origin})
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

    // Exercise the lazy allocation used by drawBatch. Repeated levels
    // must return the existing buffer and charge its bytes exactly once.
    const loadLevels = (renderer, depth) => {
      let bytes = 0
      for (let k = 1; k <= depth; ++k) {
        const buffer = renderer.ensureSubtileIndexBuffer(k)
        assert.strictEqual(renderer.ensureSubtileIndexBuffer(k), buffer)
        bytes += buffer.bytes
      }
      return bytes
    }
    assert.strictEqual(loadLevels(hal, MINI_MAX_SUBTILE_DEPTH), 73728)
    assert.strictEqual(hal.stats().subtileIndexBytes, 73728)
    assert.strictEqual(hal.stats().subtileIndexBuffers, 3)
    assert.strictEqual(loadLevels(hal, DESKTOP_MAX_SUBTILE_DEPTH), 122880)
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

    // Adjacent subtiles can switch textures without repeatedly reselecting
    // the same GL unit. Mixing typed and plain transforms must never write
    // scratch data into a resolver-owned array.
    const a = new Float32Array([.25, .25, .125, .375]), b = new Float64Array([2, 2, -1, 0])
    const origin = new Float64Array([.00031, -5012.125, 1111.333])
    const adjacent = {...draw, origin, subtiles: [
      {...draw.subtiles[0], rect: a}, {...draw.subtiles[0], texture: texB.handles[0], rect: b},
      {...draw.subtiles[0], rect: a}
    ]}
    unitChanges.length = 0
    assert(hal.drawBatch({projection: new Float32Array(16), draws: [adjacent]}))
    assert.deepStrictEqual(unitChanges, [0, 1, 0])
    assert.deepStrictEqual(draws.slice(-3).map(d => d.unit0), [texA, texB, texA].map(t => hal.resources.get(t.handles[0]).native))
    assert.deepStrictEqual(draws.slice(-3).map(d => d.rect), [Array.from(a), Array.from(b), Array.from(a)])
    assert(packedRects.at(-1) === a && packedRects.at(-2) === a, 'Forward packed transforms without copying or boxing')
    assert.deepStrictEqual(draws.at(-1).origin, Array.from(origin, Math.fround))
    assert.deepStrictEqual(Array.from(a), [.25, .25, .125, .375])
    a[2] = .5
    assert(hal.drawBatch({projection: new Float32Array(16), draws: [adjacent]}))
    assert.deepStrictEqual(draws.at(-3).rect, Array.from(a))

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
      feedbackReleased = await testFeedbackTags(hal, quadDraw)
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
    feedbackReleased?.()
    assert.strictEqual(hal.stats().subtileIndexBytes, 0)
    assert.strictEqual(hal.stats().subtileIndexBuffers, 0)
    assert.strictEqual(deletedBuffers.length - deletedBeforeDestroy, 5, 'All 5 static subtile IBOs must be deleted on destroy()')

    // Context loss must zero subtileIndexBytes without calling gl.deleteBuffer().
    const halLost = new WebGLRenderHAL(gl, {nowMs: () => 0})
    assert.strictEqual(loadLevels(halLost, MINI_MAX_SUBTILE_DEPTH), 73728)
    const deletedBeforeLoss = deletedBuffers.length
    gl.lost = true
    halLost.contextLost()
    assert.strictEqual(halLost.stats().subtileIndexBytes, 0)
    assert.strictEqual(halLost.stats().subtileIndexBuffers, 0)
    assert.strictEqual(deletedBuffers.length, deletedBeforeLoss, 'Must not delete GL buffers after context loss')
    halLost.destroy()
  }
}

function testMetricCornerBounds() {
  const metric = new Float64Array(16 * 7)
  // A sloping, asymmetric patch with one outlier to exercise the padding.
  for (let i = 0; i < 16; ++i) for (let a = 0; a < 3; ++a) {
    const value = (a + 1) * (i * i - 80) / 8
    metric[i * 7 + a] = value - (i === 9 ? 12 : .25)
    metric[i * 7 + 3 + a] = value + .5
  }
  for (let p = 0; p < 4; ++p) {
    const corners = metricCorners(metric, p)
    assert.strictEqual(corners, metricCorners(metric, p))
    const offset = (x, y) => {
      const [u, v] = latticeToUvCell(p, 2, x, y)
      return (Math.floor(v / 2) * 8 + Math.floor(u / 2) * 4 + v % 2 * 2 + u % 2) * 7
    }
    let padding = 0
    for (let a = 0; a < 3; ++a) {
      const midpoint = i => (metric[i + a] + metric[i + 3 + a]) / 2
      const m = midpoint(offset(0, 0)), dx = (midpoint(offset(2, 0)) - m) / 2
      const dy = (midpoint(offset(0, 2)) - m) / 2, base = m - (dx + dy) / 2
      assert.deepStrictEqual([corners[a], corners[3 + a], corners[6 + a]], [base, base + dx * 4, base + dy * 4])
      for (let y = 0; y < 4; ++y) for (let x = 0; x + y < 4; ++x) {
        const idx = offset(x, y) + a, values = []
        for (const u of [x, x + 1]) for (const v of [y, y + 1]) if (u + v <= 4) values.push(base + dx * u + dy * v)
        padding = Math.max(padding, Math.min(...values) - metric[idx], metric[idx + 3] - Math.max(...values))
      }
    }
    assert.equal(corners[9], padding)
    const incomplete = metric.slice()
    incomplete[offset(2, 0)] = Infinity
    assert.equal(metricCorners(incomplete, p), null)
  }
  assert.equal(metricCorners(metric, 4), null)
}

async function main() {
  testMetricCornerBounds()
  testByteBudgets()
  testExactLatticeProof()
  testNativeLayoutMetricParity()
  testHierarchicalMixedKCullingAndCoalescing()
  testFeedbackDecoding()
  await testWebGL1AndWebGL2SubtileHAL()
  console.log('Dyadic subtile slice proof (patterns 0..3 x k=1..5, 4096 tris, 0 cracks, mixed-k culling/coalescing, WebGL1+2 HAL zero-leak) passed')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
