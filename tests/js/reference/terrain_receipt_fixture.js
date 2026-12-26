const {membershipDigest,drawMembership,copyReceipt}=require('../../reference/sdk/js/terrain/terrain_input_diagnostics')

function selectionReceipt(draws=[],options={}) {
  const all=membershipDigest(draws)
  return Object.assign({schema:'terra.terrain-selection.v1',ownerGeneration:1,controllerGeneration:1,
    selectionCallId:1,recordRevision:0,heightRevision:0,selectionViewRevision:null,requestedThreshold:1,planar:false,
    input:{schema:'terra.lod-input.v2',digestAlgorithm:'sha256',digest:'1'.repeat(64),
      counts:{roots:0,details:0,unavailable:0,heightRanges:0}},coreAll:all,coreVisible:all},options)
}

function packetReceipt(packet,options={}) {
  for(const draw of packet.draws) {
    if(!draw.key)draw.key={level:0,i:draw.resourceId||0,j:0,k:0}
    if(draw.fragment===undefined)draw.fragment=0
  }
  const sequence=packet.frame&&packet.frame.sequence!==undefined?packet.frame.sequence:packet.sequence||1
  const selection=options.selection||selectionReceipt(packet.draws,options.selectionOptions)
  const pendingMeshGroups=packet.updateState&&packet.updateState.pendingMeshGroups||0
  const receipt=Object.assign({schema:'terra.terrain-packet.v1',selection,sequence,
    planId:packet.nativePlan?packet.nativePlan.id:1,planSelectionRevision:1,pendingMeshGroups,mixed:false},drawMembership(packet.draws),options)
  delete receipt.selectionOptions
  packet.packetReceipt=copyReceipt(receipt)
  packet.updateState=Object.assign({},packet.updateState,{sequence,pendingMeshGroups:receipt.pendingMeshGroups,
    selectionReceipt:copyReceipt(selection),packetReceipt:copyReceipt(receipt)})
  return packet
}

function transportReply(message,value,ownerGeneration) {
  if(message.type==='step') {
    value.frame=Object.assign({sequence:value.sequence},value.frame)
    return packetReceipt(value,{selectionOptions:{ownerGeneration,selectionViewRevision:message.viewRevision||0}})
  }
  if(message.type==='materialize'||message.type==='commit-mesh') {
    value.packetReceipt=copyReceipt(message.packetReceipt)
    value.updateState=Object.assign({},value.updateState,{sequence:message.packetReceipt.sequence,
      pendingMeshGroups:message.packetReceipt.pendingMeshGroups,
      selectionReceipt:copyReceipt(message.packetReceipt.selection),packetReceipt:copyReceipt(message.packetReceipt)})
  }
  return value
}

// Existing fake native producers exercise ownership/scheduling, not C++ input
// hashing. Give those producers explicit deterministic receipts at their real
// prepare/reselect/advance/commit boundaries; production has no missing-field
// fallback. Tests that corrupt a receipt do so after these fixture boundaries.
function installReceiptFixture(abi) {
  if(abi.receiptFixtureInstalled)return abi
  abi.receiptFixtureInstalled=true
  if(abi.receiptOwnerGeneration===undefined)abi.receiptOwnerGeneration=1
  let serial=0,latest=null
  abi.makeTerrainSelectionReceipt=(draws=[],options={})=>{
    latest=selectionReceipt(draws,Object.assign({ownerGeneration:abi.receiptOwnerGeneration,selectionCallId:++serial},options))
    return copyReceipt(latest)
  }
  const plans=new Map(),map=(value,apply)=>value&&typeof value.then==='function'?value.then(apply):apply(value)
  const wrap=(name,apply)=>{
    const original=abi[name]
    if(original)abi[name]=function(...args){return map(original.apply(this,args),value=>apply(value,args))}
  }
  wrap('getUpdateState',value=>Object.assign({},value,{selectionReceipt:copyReceipt(latest),packetReceipt:null}))
  wrap('prepareMeshFrame',packet=>{
    if(!packet||packet.heightPending)return packet
    packetReceipt(packet,{selectionOptions:{ownerGeneration:abi.receiptOwnerGeneration,selectionCallId:++serial}})
    latest=copyReceipt(packet.packetReceipt.selection)
    plans.set(packet.nativePlan.id,copyReceipt(packet.packetReceipt))
    return packet
  })
  wrap('selectMeshGroups',(packet,[plan])=>{
    const before=plans.get(plan.id)
    packetReceipt(packet,{selection:before.selection,planSelectionRevision:before.planSelectionRevision+1,mixed:true})
    plans.set(plan.id,copyReceipt(packet.packetReceipt));return packet
  })
  wrap('advanceTerrain',state=>{
    if(!state||state.heightPending)return state
    latest=selectionReceipt([],{ownerGeneration:abi.receiptOwnerGeneration,selectionCallId:++serial})
    return Object.assign({},state,{selectionReceipt:copyReceipt(latest),packetReceipt:null})
  })
  const commit=abi.commitMeshFrame
  if(commit)abi.commitMeshFrame=function(packet) {
    const receipt=copyReceipt(packet.packetReceipt),result=commit.call(this,packet)
    latest=copyReceipt(receipt.selection)
    packet.updateState=Object.assign({},packet.updateState,{sequence:receipt.sequence,
      selectionReceipt:copyReceipt(receipt.selection),packetReceipt:copyReceipt(receipt)})
    return result
  }
  return abi
}

module.exports={selectionReceipt,packetReceipt,attachPacketReceipt:packetReceipt,installReceiptFixture,transportReply}
