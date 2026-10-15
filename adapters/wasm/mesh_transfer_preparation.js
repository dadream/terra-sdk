const {CooperativeTask} = require('../../sdk/js/runtime/cooperative_task')
const {holdMeshes} = require('../../sdk/js/resources/mesh_ownership')
const {prepareSurfaceSteps} = require('../../sdk/js/terrain/surface_preparation')

// Keep unfinished summaries private to this producer. Other Worker jobs can
// continue reading the last complete surface between preparation slices.
function* transferSteps(abi, frames, packet, message, residentTextureIds) {
  const resident = new Set(message.residentIds), residentTextures = new Set(residentTextureIds)
  const resources = new Map(), loans = [], holds = [], additions = [], textureAdditions = []
  const indices = frames.indices || abi.getIndices()
  const layouts = new Map()
  for (const resource of frames.resources.values()) if (resource.model && resource.model.layout)
    layouts.set(resource.textureResourceId, resource.model.layout)
  let adopted = false
  try {
    for (const draw of packet.draws) {
      draw.workerGeneration = message.generation || 0
      draw.geometryKey = `mesh:${message.generation || 0}:${draw.resourceId}`
      if (resources.has(draw.resourceId)) continue
      const resource = frames.resources.get(draw.resourceId) || abi.borrowMeshResource(draw)
      if (!frames.resources.has(draw.resourceId)) loans.push(resource)
      holds.push(holdMeshes([resource]))
      resources.set(draw.resourceId, resource)
      if (!resource.model) {
        resource.model = yield* prepareSurfaceSteps({
          get positions() { return resource.positions },
          get uv() { return resource.textureUv }
        }, indices, draw.firstIndex, draw.indexCount, layouts.get(draw.textureResourceId))
      }
      layouts.set(draw.textureResourceId, resource.model.layout)
      if (!resident.has(draw.resourceId)) {
        if (!residentTextures.has(draw.textureResourceId)) {
          textureAdditions.push({textureResourceId: draw.textureResourceId,
            workerGeneration: message.generation || 0, textureUv: resource.textureUv.slice()})
          residentTextures.add(draw.textureResourceId)
        }
        additions.push({resourceId: draw.resourceId, textureResourceId: draw.textureResourceId,
          positions: resource.positions.slice(),
          model: {blocks: resource.model.blocks, bounds: resource.model.bounds, hull: resource.model.hull}})
      }
      yield
    }
    const transfer = {frame: Object.assign({}, packet.frame, {
      projectionView: packet.frame.projectionView.slice(), cameraPosition: packet.frame.cameraPosition.slice()}),
    draws: packet.draws, replacementPlan: packet.replacementPlan,
    selectionViewRevision: message.viewRevision, requests: abi.getRequests(), additions, textureAdditions,
    indices: message.needsIndices ? indices.slice() : null, memoryBytes: abi.memoryBytes()}
    // Preparation may yield or fail after native generation has completed.
    // Keep the old native publication until every transfer/model is ready.
    const result = frames.adopt(Object.assign({}, packet, {indices, additions: loans, copiedBytes: 0}),
      candidate => { abi.commitMeshFrame(candidate); packet.nativePlan = null })
    adopted = true
    transfer.updateState = result.updateState
    return transfer
  } finally {
    if (!adopted) loans.forEach(resource => resource.ownership.retire())
    holds.forEach(release => release())
  }
}

function createMeshTransferTask(abi, frames, packet, message, residentTextureIds) {
  // A preparation yield now covers only 64 faces, not an entire mesh. Keep
  // the existing 4ms deadline while amortizing RPC receipts across these small
  // checkpoints; a turn still has an independent finite operation ceiling.
  return new CooperativeTask(transferSteps(abi, frames, packet, message, residentTextureIds), 64)
}

module.exports = {createMeshTransferTask}
