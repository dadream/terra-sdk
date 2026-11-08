const {invariant} = require('../../sdk/js/core/terra_globe_common')
const {drawMembership} = require('../../sdk/js/terrain/terrain_input_diagnostics')

const integer = (value, minimum = 0) => Number.isSafeInteger(value) && value >= minimum
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

function copySummary(value) {
  invariant(value && digest(value.digest) && integer(value.count), 'Invalid terrain membership receipt')
  return {digest:value.digest,count:value.count}
}

function copySelectionReceipt(value) {
  invariant(value && value.schema === 'terra.terrain-selection.v1' &&
    integer(value.ownerGeneration) && integer(value.controllerGeneration,1) && integer(value.selectionCallId,1) &&
    integer(value.recordRevision) && integer(value.heightRevision) &&
    (value.selectionViewRevision === null || integer(value.selectionViewRevision)) &&
    Number.isFinite(value.requestedThreshold) && value.requestedThreshold >= 0 && typeof value.planar === 'boolean',
  'Invalid terrain selection receipt')
  let input = null
  if (value.input !== null) {
    const source = value.input, counts = source && source.counts
    invariant(source && source.schema === 'terra.lod-input.v2' && source.digestAlgorithm === 'sha256' &&
      digest(source.digest) && counts && ['roots','details','unavailable','heightRanges'].every(k => integer(counts[k])),
    'Invalid terrain input receipt')
    input = {schema:source.schema,digestAlgorithm:source.digestAlgorithm,digest:source.digest,
      counts:{roots:counts.roots,details:counts.details,unavailable:counts.unavailable,heightRanges:counts.heightRanges}}
  }
  invariant(!value.planar || input === null, 'Planar selection cannot claim LOD resource inputs')
  invariant((value.coreAll === null) === (value.coreVisible === null), 'Incomplete terrain core receipt')
  return {schema:value.schema,ownerGeneration:value.ownerGeneration,controllerGeneration:value.controllerGeneration,
    selectionCallId:value.selectionCallId,recordRevision:value.recordRevision,heightRevision:value.heightRevision,
    selectionViewRevision:value.selectionViewRevision,requestedThreshold:value.requestedThreshold,planar:value.planar,
    input,coreAll:value.coreAll === null ? null : copySummary(value.coreAll),
    coreVisible:value.coreVisible === null ? null : copySummary(value.coreVisible)}
}

function copyPacketReceipt(value) {
  invariant(value && value.schema === 'terra.terrain-packet.v1' && integer(value.planId,1) &&
    integer(value.planSelectionRevision,1) && integer(value.sequence) && integer(value.pendingMeshGroups) && typeof value.mixed === 'boolean',
  'Invalid terrain packet receipt')
  return {schema:value.schema,selection:copySelectionReceipt(value.selection),planId:value.planId,
    planSelectionRevision:value.planSelectionRevision,sequence:value.sequence,pendingMeshGroups:value.pendingMeshGroups,mixed:value.mixed,
    terrain:copySummary(value.terrain),coverage:copySummary(value.coverage)}
}

function sameSelectionReceipt(expected, actual) {
  invariant(JSON.stringify(copySelectionReceipt(expected)) === JSON.stringify(copySelectionReceipt(actual)),
    'Mismatched terrain selection receipt')
}

function samePacketReceipt(expected, actual) {
  invariant(JSON.stringify(copyPacketReceipt(expected)) === JSON.stringify(copyPacketReceipt(actual)),
    'Mismatched terrain packet receipt')
}

// Bind the operation's captured host identity once. Never obtain its view or
// source from whichever operation happens to be newest when a reply arrives.
function bindStateReceipt(state, ownerGeneration, viewRevision) {
  if (!state.selectionReceipt) {
    invariant(state.selectionReceipt === null && state.packetReceipt === null, 'Missing terrain state receipt')
    return state
  }
  const selection = copySelectionReceipt(Object.assign({},state.selectionReceipt,
    {ownerGeneration,selectionViewRevision:viewRevision}))
  state.selectionReceipt = selection
  if (state.packetReceipt) state.packetReceipt = copyPacketReceipt(Object.assign({},state.packetReceipt,{selection}))
  return state
}

function bindPacketReceipt(packet, ownerGeneration, viewRevision) {
  bindStateReceipt(packet.updateState,ownerGeneration,viewRevision)
  packet.packetReceipt = copyPacketReceipt(packet.updateState.packetReceipt)
  return packet
}

function validatePacketReceipt(packet, ownerGeneration, verifyMembers = false) {
  const receipt = copyPacketReceipt(packet.packetReceipt)
  invariant(packet.updateState && packet.updateState.packetReceipt, 'Missing terrain packet state receipt')
  samePacketReceipt(receipt,packet.updateState.packetReceipt)
  sameSelectionReceipt(receipt.selection,packet.updateState.selectionReceipt)
  const sequence = packet.sequence === undefined ? packet.frame && packet.frame.sequence : packet.sequence
  invariant(receipt.sequence === sequence && receipt.sequence === packet.updateState.sequence &&
    receipt.pendingMeshGroups === packet.updateState.pendingMeshGroups &&
    (!packet.nativePlan || receipt.planId === packet.nativePlan.id) &&
    (ownerGeneration === undefined || receipt.selection.ownerGeneration === ownerGeneration),
  'Terrain packet receipt belongs to another operation')
  if (verifyMembers) {
    const members = drawMembership(packet.draws)
    invariant(JSON.stringify(members.terrain) === JSON.stringify(receipt.terrain) &&
      JSON.stringify(members.coverage) === JSON.stringify(receipt.coverage), 'Terrain packet membership receipt differs from its draws')
  }
  return receipt
}

function validateReselection(previous, next) {
  sameSelectionReceipt(previous.selection,next.selection)
  invariant(previous.planId === next.planId && previous.sequence === next.sequence &&
    next.planSelectionRevision === previous.planSelectionRevision + 1, 'Invalid terrain group selection receipt')
}

function validateTransfer(selected, transferred) {
  samePacketReceipt(selected.packetReceipt,transferred.packetReceipt)
  validatePacketReceipt(transferred,selected.packetReceipt.selection.ownerGeneration)
  invariant(Array.isArray(transferred.draws) && transferred.draws.length === selected.draws.length &&
    transferred.draws.every((draw,index) => {
      const before = selected.draws[index]
      return ['resourceId','textureResourceId','flags','firstIndex','indexCount','fragment'].every(k => draw[k] === before[k]) &&
        ['level','i','j','k'].every(k => draw.key && before.key && draw.key[k] === before.key[k])
    }), 'Terrain transfer differs from its selected packet')
}

module.exports = {copySelectionReceipt,copyPacketReceipt,sameSelectionReceipt,samePacketReceipt,
  bindStateReceipt,bindPacketReceipt,validatePacketReceipt,validateReselection,validateTransfer}
