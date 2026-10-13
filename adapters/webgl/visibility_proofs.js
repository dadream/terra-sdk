const {offscreenCell} = require('../../sdk/js/terrain/visibility_footprint')
const {ownMeshWork} = require('../../sdk/js/resources/mesh_ownership')
const {monotonicNow} = require('../../sdk/js/diagnostics/timing')

// Optional CPU proof for losses the fast block test cannot classify. Results
// carry no mesh references; active generators borrow the existing mesh charge.
// Coverage changes preserve this work, but camera/model/source changes do not.
class VisibilityProofs {
  constructor(renderer) {
    this.renderer = renderer
    this.pending = new Map()
    this.clear()
  }

  clear() {
    this.pending.forEach(item => item.work.return())
    this.pending.clear()
    this.results = new Map()
    this.models = new WeakMap()
    this.nextModel = 0
    this.owner = null
  }

  synchronize() {
    const r = this.renderer
    if (r.paused || r.destroyed || r.contextLost || !r.current) { this.clear(); return false }
    if (this.owner !== r.current || this.version !== r.cameraVersion || this.generation !== r.partitionGeneration ||
        this.width !== r.canvas.width || this.height !== r.canvas.height) {
      this.clear()
      this.owner = r.current; this.version = r.cameraVersion; this.generation = r.partitionGeneration
      this.width = r.canvas.width; this.height = r.canvas.height
    }
    return true
  }

  check(key, x, y, scale) {
    if (!this.synchronize()) return false
    const r = this.renderer, geometry = r.geometry.get(key), model = geometry && geometry.model
    if (!model || !model.positions || !model.uv || !model.faces) return false
    const draw = r.current.draws.find(draw => draw.geometryKey === key && !(draw.flags & 1))
    if (!draw) return false
    if (!this.models.has(model)) this.models.set(model, ++this.nextModel)
    const id = `${this.models.get(model)}:${draw.origin.join(',')}:${scale}:${x}:${y}`
    if (this.results.has(id)) return this.results.get(id)
    // Pending/overflow means unknown, never permission to retain old evidence.
    if (!this.pending.has(id) && this.pending.size < 8) {
      const work = ownMeshWork(offscreenCell(model, draw, r.current.frame,
        {width: this.width, height: this.height}, {x, y, scale}), [geometry.resource])
      this.pending.set(id, {key, model, work})
      r.requestResources()
    }
    return false
  }

  advance() {
    if (!this.synchronize() || !this.pending.size) return
    const r = this.renderer, deadline = monotonicNow() + 2
    // At most eight 64-triangle steps. The existing host queue supplies the
    // next turn; no timer, GL query, mesh copy or display receipt is needed.
    for (let steps = 0; steps < 8 && this.pending.size; ++steps) {
      const [id, item] = this.pending.entries().next().value
      const geometry = r.geometry.get(item.key)
      if (!geometry || geometry.model !== item.model) {
        item.work.return(); this.pending.delete(id)
      } else {
        let result
        try { result = item.work.next() }
        catch (error) {
          item.work.return(); result = {done: true, value: false}
          r.onDiagnostic('terrain_visibility_proof_failed', {message: error.message})
        }
        if (result.done) {
          this.pending.delete(id)
          if (this.results.size >= 512) this.results.delete(this.results.keys().next().value)
          this.results.set(id, result.value === true)
          if (result.value === true) r.requestRender()
        }
      }
      if (monotonicNow() >= deadline) break
    }
    if (this.pending.size) r.requestResources()
  }
}

module.exports = {VisibilityProofs}
