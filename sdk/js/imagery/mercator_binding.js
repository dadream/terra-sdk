'use strict'
const {tileKey, parentCell} = require('./terra_imagery_adapter')
const {rowBoundary, projectedRect} = require('./mercator_projection')

function whole(draw) {
  return {indices:draw.indices, k:1, subCol:-1, subRow:-1, offset:0, byteOffset:0, count:draw.count, wholePatch:true}
}

function mercatorRootSlice(draw) {
  const cell = draw.quadrantCells[0], binding = draw.bindings[0]
  return {...whole(draw), cell, texture:binding.texture, textureKey:binding.textureKey,
    clip:new Float32Array([-1,-1,2,2]), rect:projectedRect(draw.mercator, cell), mix:1}
}

// Source x is dyadic but y is not. Restrict the index range using the
// original mesh grid, and cut the remaining boundary in the fragment stage.
// A shared edge is rounded once and belongs to the east/south interval.
function emitRanges(draw, table, l, t, r, b, emit) {
  const even = draw.subtileCapable && table
  const depth = even ? table.maxDepth : draw.oddSub ? 4 : 0
  const k = Math.min(depth, Math.floor(-Math.log2(Math.max(r - l, b - t))))
  if (k < 1) { emit(whole(draw)); return }
  const grid = 2 ** k, x = Math.floor(l * grid)
  for (let y = Math.floor(t * grid); y < b * grid; ++y) {
    if (even) {
      const range = table.getSlice(draw.uvPattern, k, x, y)
      if (range) emit(range)
    } else {
      let ranges = draw.oddSub.quad, part
      for (let j = 1; j <= k; ++j) {
        part = ranges.find(v => v.subCol === (x >> (k-j)) && v.subRow === (y >> (k-j)))
        if (!part) break
        ranges = part.children
      }
      if (part) emit({indices:draw.indices, k, subCol:x, subRow:y,
        offset:part.offset, byteOffset:part.byteOffset, count:part.count})
    }
  }
}

function resolveMercator(resolver, state, index, draw, options, now) {
  const sb = state.subs.get(index), pool = resolver.pool, patch = draw.mercator
  const {settledCoherent, settledTargets, settledAncestors, enableFade = true, maxLevel = Infinity} = options
  const locked = settledCoherent && settledTargets && settledAncestors
  const limit = patch.top === patch.bottom ? 0 : locked ? maxLevel :
    Math.min(maxLevel, draw.anchor[0] + 2 - patch.first + (options.maxSubGridDepth || 6))
  const previous = sb.cells, cells = new Map(), slots = new Set(), slices = []
  let mix = 1, fading = false
  function binding(slot) {
    if (cells.has(slot.key)) return cells.get(slot.key)
    let cs = previous.get(slot.key)
    if (cs?.s === slot) {
      if (cs.ps) resolver._advanceFade(state, cs, now, enableFade && !locked)
    } else {
      cs = {s:slot, ps:null, t:-1, m:1, rect:projectedRect(patch, slot)}
      if (enableFade && !locked && previous.size) {
        for (let z = slot.level - 1; z >= 0; --z) {
          const from = previous.get(tileKey(parentCell(slot, z)))?.s
          if (!resolver._fk(from, slot, true, false)) continue
          resolver._fade(state, cs, from, now)
          break
        }
      }
    }
    if (cs.ps) { fading = true; mix = Math.min(mix, cs.m) }
    cells.set(slot.key, cs); slots.add(slot)
    return cs
  }

  function emit(slot, l, t, r, b) {
    if (!slot?.handle) return
    const clip = new Float32Array([l || -1, t || -1, r === 1 ? 2 : r, b === 1 ? 2 : b])
    emitRanges(draw, options.subtileTable, l, t, r, b, range => {
      const cs = binding(slot)
      const s = {...range, clip, cell:slot, texture:slot.handle, textureKey:slot.textureKey,
        target:!!settledTargets?.has(slot.key), rect:cs.rect, mix:cs.m}
      if (cs.ps) {
        s.previousTexture = cs.ps.handle; s.previousTextureKey = cs.ps.textureKey
        s.previousRect = projectedRect(patch, cs.ps); s.fadeStart = cs.t
      }
      slices.push(s)
    })
  }

  // Traverse *source* ancestors, never geographic ancestors. One root
  // covers a complete CBDAM anchor for both z0 and z1 starting matrices.
  // Missing or unmeasured leaves inherit their closest resident ancestor.
  const leaves = []
  function visit(cell, ancestor, l, t, r, b) {
    const {level, row, column} = cell
    const slot = pool.getResident(level, row, column, false) || ancestor
    if (level >= limit || !(locked ? settledAncestors.has(tileKey(cell)) : resolver.hasFiner(cell))) {
      leaves.push({slot,l,t,r,b})
      return
    }
    const start = leaves.length
    const n = 2 ** (level + 1 + patch.first)
    const splitX = (2 * column + 1) * patch.n / n - patch.column
    const splitY = Math.fround(rowBoundary(patch, (2 * row + 1) / n))
    for (let dy = 0; dy < 2; ++dy) {
      const y0 = dy ? Math.max(t, splitY) : t, y1 = dy ? b : Math.min(b, splitY)
      if (y1 <= y0) continue
      for (let dx = 0; dx < 2; ++dx) {
        const x0 = dx ? Math.max(l, splitX) : l, x1 = dx ? r : Math.min(r, splitX)
        if (x1 > x0) visit({level:level+1, row:2*row+dy, column:2*column+dx}, slot, x0, y0, x1, y1)
      }
    }
    // A finer tile elsewhere in the same source ancestor may have caused
    // these splits. Collapse complete siblings sharing the same sampler.
    if (leaves.length > start + 1) {
      const first = leaves[start].slot
      for (let i = start + 1; i < leaves.length; ++i) if (leaves[i].slot !== first) return
      leaves.length = start
      leaves.push({slot:first,l,t,r,b})
    }
  }
  visit(sb.quadrants[0], null, 0, 0, 1, 1)
  for (const {slot,l,t,r,b} of leaves) emit(slot,l,t,r,b)
  for (const [key, cs] of previous) if (cells.get(key) !== cs) resolver._cf(state, cs, 1)
  for (const s of sb.slots) if (!slots.has(s)) resolver._ref(state, s, -1)
  for (const s of slots) if (!sb.slots.has(s)) resolver._ref(state, s, 1)
  if (fading) state.fad.add(index)
  else state.fad.delete(index)
  sb.cells = cells; sb.slots = slots
  draw.subtiles = slices; draw.mix = mix
  return true
}

module.exports = {resolveMercator, mercatorRootSlice}
