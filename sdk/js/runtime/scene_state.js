// Read-only public scene contract. No requests, renderer mutation or retained
// payloads. Camera completion is independent of coverage and final precision.
function sceneState(state) {
  const renderer = state.renderer || {}, quality = renderer.quality || {}
  const resources = state.resources || {}, selection = state.terrainSelection || {}
  const transition = renderer.transition || {}, textures = renderer.textures || {}
  const work = state.performance && state.performance.frameCoordinator || {}
  const motion = state.cameraMotion || {mode: 'idle', progress: 0, paused: false}
  const current = selection.desiredViewRevision !== undefined &&
    selection.desiredViewRevision === selection.preparedViewRevision &&
    selection.desiredViewRevision === selection.presentedViewRevision &&
    quality.cameraCurrent === true && quality.terrainSelectionCurrent === true
  const covered = quality.covered === true && (renderer.draws || {}).submitted > 0 && quality.missingCount === 0
  const meets = (actual, target) => Number.isFinite(actual) && Number.isFinite(target) && actual <= target * 1.001
  const terrainMet = current && quality.geometryTargetComplete === true && !resources.limitedByCapacity &&
    meets(resources.achievedLodError, resources.requestedLodThreshold)
  const imageryMet = current && quality.targetMet === true &&
    meets(quality.resolvedMaxPixelError, quality.targetPixelError)
  const coherence = quality.imageryCoherence
  const coherent = !coherence || current && coherence.coherent === true
  const waiting = []
  if (!current) waiting.push('view')
  if (!covered) waiting.push('coverage')
  if (state.paused || state.contextLost) waiting.push('inactive')
  if (motion.mode !== 'idle' && !motion.paused) waiting.push('motion')
  if ((state.terrain || {}).active || (state.terrain || {}).queued) waiting.push('terrain-requests')
  if (textures.active || textures.queued) waiting.push('imagery-requests')
  if (quality.terrainWorkPending || resources.pendingMeshGroups || resources.pendingPriorityUpdateCount || resources.budgetExhausted) waiting.push('terrain-work')
  if (quality.imageryWorkPending ?? (!quality.quiescent || quality.planningComplete === false ||
      quality.measurementPending || quality.visibilityProofsPending)) waiting.push('imagery-work')
  if (quality.interactionActive) waiting.push('interaction')
  const ground = state.cameraGround || {}, demand = ground.demand
  if (ground.pending && ground.constrained) waiting.push('ground')
  if (demand && demand.active && (demand.pending || ground.appliedDemandRevision !== demand.revision ||
      ['eye', 'front'].some(role => demand[role] && demand[role].status === 'pending'))) waiting.push('ground')
  if (!transition.gpuSubmission || transition.gpuSubmission.pending) waiting.push('gpu-completion')
  if (!transition.handoff || transition.handoff.phase !== 'presented') waiting.push('handoff')
  const partitions = transition.partitions || {}
  if (partitions.queuedCells || partitions.uploading || partitions.activeMs) waiting.push('partitions')
  if (work.pendingAnimations || work.pendingInputs || work.pendingWork || work.pendingRender) waiting.push('frame-work')
  const limitations = [...(quality.limitationReasons || [])]
  if (ground.clearanceUnavailable) limitations.push('ground-envelope')
  if (resources.limitedByCapacity && !limitations.includes('terrain-budget')) limitations.push('terrain-budget')
  if (textures.blockedByFailure) limitations.push('image-failure')
  if (!coherent && current && !waiting.length && !limitations.includes('imagery-coherence'))
    limitations.push('imagery-coherence')
  const capacityLimited = limitations.some(reason => /budget|memory|capacity/.test(reason))
  const sourceLimited = limitations.length > 0 && limitations.every(reason => reason === 'source-level')
  const ready = !state.error && !waiting.length && terrainMet && imageryMet && coherent &&
    quality.settled === true && limitations.length === 0
  if (!ready && !waiting.length && !limitations.length && !state.error) waiting.push('precision')
  return {schema: 'terra.scene-state.v1', status: state.error ? 'failed' : state.paused || state.contextLost ? 'inactive' :
    ready ? 'ready' : capacityLimited ? 'capacity-limited' : sourceLimited ? 'source-limited' :
    limitations.length ? 'degraded' : covered ? 'refining' : 'loading',
  ready, settled: !state.error && !waiting.length,
  camera: {mode: motion.mode, paused: Boolean(motion.paused), progress: motion.progress || 0,
    arrived: motion.reason === 'flying_complete', reason: motion.reason || ''},
  coverage: {available: covered, current},
  terrain: {targetMet: terrainMet, error: resources.achievedLodError, target: resources.requestedLodThreshold},
  imagery: {targetMet: imageryMet, errorPixels: quality.resolvedMaxPixelError, targetPixels: quality.targetPixelError,
    coherence:coherence && {...coherence,coherent}},
  revisions: {desired: selection.desiredViewRevision, prepared: selection.preparedViewRevision,
    presented: selection.presentedViewRevision, model: selection.presentedModelRevision},
  waitingReasons: waiting, limitationReasons: limitations, error: state.error || null}
}
module.exports = {sceneState}
