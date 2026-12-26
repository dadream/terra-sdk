'use strict'

const {RequestQueue} = require('../../../../../sdk/js/runtime/request_queue')

const batchSize = 16

class ImageryQueue extends RequestQueue {
  before(a, b) {
    if (a.priority !== b.priority) return a.priority > b.priority
    if (a.level !== b.level) return a.level < b.level
    if (a.row !== b.row) return a.row < b.row
    return a.column < b.column
  }
}

function appendMember(group, index, links) {
  if (group.last) links[group.last] = index
  else group.first = index
  group.last = index
  links[index] = 0
  ++group.references
}

function* enqueueChildren(queue, parent, links, demands, unavailable, targetPixelError) {
  const children = new Map()
  const firstLevel = parent.level + 1, noMissing = unavailable.size === 0
  let visited = 0
  for (let index = parent.first, following; index; index = following) {
    // Each demand belongs to one active group. Save the old successor
    // before moving the demand to its child, preserving insertion order.
    following = links[index]
    if (++visited % batchSize === 0) yield
    const {level, row, column, rootError} = demands[index - 1]
    const error = rootError / 2 ** parent.level
    if (!(error > targetPixelError)) continue
    for (let next = firstLevel; next <= level; ++next) {
      if (++visited % batchSize === 0) yield
      const scale = 2 ** (level - next)
      const y = Math.floor(row / scale), x = Math.floor(column / scale)
      // Immediate children of this parent have four distinct quadrants.
      // Keep a tile key for availability checks and any skipped level.
      const quadrant = noMissing && next === firstLevel
      const tileKey = quadrant && unavailable.size === 0 ? null : `${next}/${y}/${x}`
      if (tileKey && unavailable.has(tileKey)) continue
      const key = quadrant ? (y & 1) * 2 + (x & 1) : tileKey
      let child = children.get(key)
      if (!child) {
        child = {level: next, row: y, column: x, priority: error, parent, first: 0, last: 0, references: 0, queueIndex: -1}
        children.set(key, child)
      }
      appendMember(child, index, links)
      child.priority = Math.max(child.priority, error)
      break
    }
  }
  for (const child of children.values()) {
    queue.add(child)
    if (++visited % batchSize === 0) yield
  }
}

// Demands name the finest individually usable source tile for each quadrant.
// At any step a quadrant samples its assigned ancestor. Each referenced tile
// is charged once, and all permanent roots stay charged.
function* prioritizeImagery(demands, maximumTiles, rootTileCount, unavailable, targetPixelError) {
  if (maximumTiles < rootTileCount) throw RangeError('Imagery allowance cannot fund the permanent roots')
  const levels = new Uint8Array(demands.length)
  // Zero ends a chain. A slot is the corresponding demand index plus one.
  const links = new Uint32Array(demands.length + 1)
  const roots = new Map(), queue = new ImageryQueue()
  for (let i = 0; i < demands.length; ++i) {
    if (i % batchSize === 0) yield
    const {level, row, column, rootError} = demands[i]
    if (!level || !(rootError > targetPixelError)) continue
    const scale = 2 ** level
    const key = `${Math.floor(row / scale)}/${Math.floor(column / scale)}`
    let root = roots.get(key)
    if (!root) {
      root = {level: 0, first: 0, last: 0, references: 0}
      roots.set(key, root)
    }
    appendMember(root, i + 1, links)
  }
  for (const root of roots.values())
    yield* enqueueChildren(queue, root, links, demands, unavailable, targetPixelError)

  let tiles = rootTileCount
  while (queue.length) {
    yield
    const child = queue.peek()
    queue.remove(child)
    const {parent, references, level} = child
    // Each usable descendant has one usable parent along its source path.
    // Its first reference may replace a non-root tile used by this group.
    const replacesParent = parent.level > 0 && parent.references === references
    if (!replacesParent && tiles >= maximumTiles) continue
    if (!replacesParent) ++tiles
    parent.references -= references
    child.parent = null
    let visited = 0
    for (let index = child.first; index; index = links[index]) {
      levels[index - 1] = level
      if (++visited % batchSize === 0) yield
    }
    yield* enqueueChildren(queue, child, links, demands, unavailable, targetPixelError)
  }
  return levels
}

module.exports = {prioritizeImagery}
