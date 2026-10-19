const { textureKeyString: key } = require('../core/terra_globe_common')
const { parentTextureTile, descendantTextureTile } = require('./terra_texture_tiles')

const same = (a, b) => key(a) === key(b)

// World tile cells, independent of mesh IDs and camera/plan publication. Only
// submitted cells survive endFrame; downloaded candidates never own display.
class ImageryPresentation {
  constructor(duration = 200) {
    this.duration = Math.max(0, duration)
    this.clear()
  }

  clear() {
    this.cells = new Map()
    this.active = 0
    this.setGoals([])
  }

  setGoals(tiles) {
    this.goals = new Map(tiles.map(tile => [key(tile), tile]))
    this.goalBranches = new Set()
    this.goals.forEach(tile => {
      for (let parent = parentTextureTile(tile); parent; parent = parentTextureTile(parent)) {
        const id = key(parent)
        if (this.goalBranches.has(id)) break // The entire ancestor path is already present.
        this.goalBranches.add(id)
      }
    })
  }

  beginFrame(now) {
    this.now = now
    this.next = new Map()
    this.branches = new Map()
    this.cells.forEach(state => {
      // A branch splits unless ALL of its descendants' two endpoints equal
      // the destination. Keep that exact predicate once per world branch,
      // rather than retaining/scanning its complete descendant list per mesh.
      const a = key(state.a), b = key(state.b), endpoint = a === b ? a : null
      let parent = parentTextureTile(state.cell)
      while (parent) {
        const id = key(parent)
        const previous = this.branches.get(id)
        this.branches.set(id, previous === undefined || previous === endpoint ? endpoint : null)
        parent = parentTextureTile(parent)
      }
    })
  }

  // A coarse destination must keep the old child footprints while fading: an
  // individual child image cannot be stretched over the whole parent region.
  cover(cell, target, visit, intersects) {
    // A mesh borrows this world cut only on its immutable footprint. Prune
    // before descent; filtering leaves repeats unrelated fine trees per mesh.
    if (intersects && !intersects(cell)) return
    // All meshes use one world-cell cut. A coarse fragment must split around a
    // finer ready goal and use that goal on the shared footprint.
    // Ancestors at or below the target level cannot improve that destination.
    for (let tile = cell; tile && tile.level > target.level; tile = parentTextureTile(tile)) {
      const goal = this.goals.get(key(tile))
      if (goal && goal.level > target.level) target = goal
    }
    const id = key(cell), endpoint = this.branches.get(id)
    if (this.goalBranches.has(id) || endpoint !== undefined && endpoint !== key(target)) {
      for (let row = 0; row < 2; ++row) for (let column = 0; column < 2; ++column) {
        this.cover(descendantTextureTile(cell, 1, row, column), target, visit, intersects)
      }
    } else visit(cell, target)
  }

  previous(cell) {
    for (let tile = cell; tile; tile = parentTextureTile(tile)) {
      const state = this.cells.get(key(tile))
      if (state) return state
    }
    return null
  }

  group(cell, target) {
    const prior = this.previous(cell)
    return key(prior && target.level < Math.max(prior.a.level, prior.b.level)
      ? target : parentTextureTile(target) || target)
  }

  resolve(cell, target, resident, ready = true) {
    const id = key(cell)
    if (this.next.has(id)) return this.next.get(id)
    let state = this.previous(cell)
    if (!state || !resident(state.a) || !resident(state.b)) {
      state = { cell, a: target, b: target, alpha: 1, goal: 1, at: this.now }
    } else {
      state = Object.assign({}, state, {cell})
      // The prior frame's blend is the starting value, including when the next
      // target is a third tile. No unbounded chain of textures is retained.
      if (!same(state.a, state.b)) {
        const delta = this.duration ? Math.max(0, this.now - state.at) / this.duration : 1
        state.alpha = state.goal ? Math.min(1, state.alpha + delta) : Math.max(0, state.alpha - delta)
        if (state.alpha === state.goal) {
          state.a = state.b = state.goal ? state.b : state.a
          state.alpha = 1
        }
      }
      if (ready) {
        if (same(state.a, state.b)) {
          if (!same(state.b, target)) {
            state.a = state.b; state.b = target; state.alpha = this.duration ? 0 : 1
            state.goal = 1
          }
        } else if (same(target, state.a)) state.goal = 0
        else if (same(target, state.b)) state.goal = 1
        // A third target remains only in the current candidate cut. Finish this
        // pair, then start the latest candidate on the next submitted frame.
      }
      state.at = this.now
      if (!this.duration) { state.a = state.b; state.alpha = 1 }
    }
    this.next.set(id, state)
    return state
  }

  endFrame() {
    this.cells = this.next
    this.active = 0
    this.cells.forEach(state => { if (!same(state.a, state.b)) ++this.active })
    return this.active
  }
}

module.exports = { ImageryPresentation }
