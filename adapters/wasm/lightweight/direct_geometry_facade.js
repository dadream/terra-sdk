'use strict'

const {TerrainCoreFacade} = require('./core_facade')

// Sample metadata and its scratch storage are owned by this ABI turn.
// Copy into the job's positions before returning to the cooperative iterator.
function copyPositions(core, handle, slot, first, count, data) {
  const output = core.workspace()
  core.ok('terra_sample_surface', handle, slot, first, count, output)
  const offset = core.get32(output), bytes = core.get32(output + 8)
  if (bytes !== count * 12) throw Error('Missing captured terrain positions')
  data.set(new Float32Array(core.memory.buffer, offset, count * 3), first * 3)
}

class TerrainDirectGeometryFacade extends TerrainCoreFacade {
  *sampleSteps(state, slot, field) {
    if (field !== 'positions') return yield* super.sampleSteps(state, slot, field)
    const vertices = (this.dimension + 1) * (this.dimension + 2) / 2
    const data = new Float32Array(vertices * 3)
    for (let first = 0; first < vertices; first += 256) {
      copyPositions(this.core, state.handle, slot, first, Math.min(256, vertices - first), data)
      yield
    }
    return data
  }
}

module.exports = {TerrainDirectGeometryFacade}
