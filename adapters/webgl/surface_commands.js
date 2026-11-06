// Exact visible command inputs. A zero-weight blend endpoint cannot change
// color; its resource ownership still belongs to the presentation cut. Object
// identities are weak and numeric comparison storage has a reclaimable charge.
class SurfaceCommands {
  constructor(ledger) {
    this.ledger = ledger
    this.ids = new WeakMap()
    this.serial = 0
  }

  id(object) {
    if (!object) return 0
    if (!this.ids.has(object)) this.ids.set(object, ++this.serial)
    return this.ids.get(object)
  }

  visit(r, plan, emit) {
    const id = object => this.id(object)
    const values = row => row.every(value => emit(value) !== false)
    const {relative, viewFrame, stencil, previewCoverage, commands} = plan
    if (!values([...relative, ...viewFrame.cameraPosition, r.cameraVersion,
      r.canvas.width, r.canvas.height, id(r.program), id(r.indexBuffer),
      Number(stencil), Number(Boolean(previewCoverage)), Number(r.mode === 'height'),
      ...r.heightRange, Number(r.debugOptions.textureState), Number(r.atmosphereEnabled),
      id(r.atmosphere), id(r.atmosphereProgram), id(r.atmosphereBuffer), id(r.atmosphereTexture),
      r.planetRadius, id(r.overlays), id(r.overlayBuffer), id(r.overlayProgram)])) return false
    for (const {draw, geometry, part, binding, oldBinding, alpha, scissor} of commands) {
      // Match the shader at the two exact endpoints only. Keep both samplers
      // for every intermediate blend, and keep the new binding's debug state:
      // diagnostic colors can change even while its image has zero weight.
      const color = alpha === 0 ? oldBinding : binding
      const oldColor = alpha === 0 || alpha === 1 ? color : oldBinding
      if (!values([id(geometry.positionBuffer), id(geometry.uvBuffer),
        id(part && part.positionBuffer), id(part && part.uvBuffer), id(part && part.indexBuffer),
        part ? part.vertexCount || 0 : -1, part ? part.indexCount || 0 : -1,
        draw.firstIndex, draw.indexCount, draw.flags || 0, Number(Boolean(draw.imageryDirectClip)), ...draw.origin,
        draw.imageryCellScale || 1, draw.imageryCellOffsetX || 0, draw.imageryCellOffsetY || 0,
        id(color.texture), color.scale, color.offsetX, color.offsetY,
        id(oldColor.texture), oldColor.scale, oldColor.offsetX, oldColor.offsetY,
        alpha === 0 ? 1 : alpha,
        binding.kind === 'exact' ? 0 : binding.kind === 'fallback' ? 1 : 2,
        ...(scissor || [-1,-1,-1,-1])])) return false
    }
    return true
  }

  matches(renderer, plan) {
    if (!this.values) return false
    let index = 0
    return this.visit(renderer, plan, value => value === this.values[index++]) && index === this.values.length
  }

  retain(renderer, plan) {
    if (this.matches(renderer, plan)) return
    // Fixed numeric record layout: frame fields followed by draw records.
    // Avoid scanning all draws to count them, and reuse an equally sized lease
    // during camera motion. The cache remains immediately reclaimable.
    const count = plan.relative.length + plan.viewFrame.cameraPosition.length + 20 + plan.commands.length * 31
    const bytes = count * Float64Array.BYTES_PER_ELEMENT
    if (!this.values || this.values.length !== count) {
      this.clear()
      // An optional display cache must never evict a terrain/image asset to fit.
      if (this.ledger.maximumBytes && this.ledger.bytes + bytes > this.ledger.maximumBytes) return
      this.lease = this.ledger.reserveDisposable('display-commands', bytes, () => this.clear())
      if (!this.lease) return
    }
    try {
      if (!this.values) this.values = new Float64Array(count)
      let index = 0
      this.visit(renderer, plan, value => { this.values[index++] = value })
      if (index !== count) throw Error('Display command layout changed')
    } catch (_) { this.clear() }
  }

  clear() {
    this.values = null
    if (this.lease) this.lease.release()
    this.lease = null
  }
}

module.exports = {SurfaceCommands}
