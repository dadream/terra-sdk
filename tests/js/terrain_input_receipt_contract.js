const assert=require('assert')
const {TerraAbi}=require('../reference/adapters/wasm/terra_abi')
const {TERRA_ABI_VERSION}=require('../reference/adapters/wasm/terra_wasm')
const {drawMembership,copyReceipt}=require('../reference/sdk/js/terrain/terrain_input_diagnostics')
const {attachPacketReceipt}=require('./reference/terrain_receipt_fixture')
const {bindPacketReceipt,copyPacketReceipt,validatePacketReceipt,validateReselection,
  validateTransfer,samePacketReceipt}=require('../reference/adapters/wasm/terrain_receipts')
const {TerrainWorkerClient}=require('../reference/adapters/wasm/terra_worker_client')
const {selectionReceipt}=require('./reference/terrain_receipt_fixture')

// Exercise the actual reader with explicit Wasm32 offsets, independently of
// the C++ struct writer. A new state must not mutate an already-read plan.
function readerContract() {
  const buffer=new ArrayBuffer(1024),view=new DataView(buffer),base=32,state=base+264
  const draws=[{resourceId:7,textureResourceId:9,key:{level:2,i:-3,j:4,k:0},fragment:1,
    flags:0,firstIndex:0,indexCount:3},
  {resourceId:8,textureResourceId:10,key:{level:0,i:1,j:0,k:0},fragment:0,
    flags:1,firstIndex:3,indexCount:3}]
  const members=drawMembership(draws),u32=(p,v)=>view.setUint32(p,v,true)
  const sha=(p,value)=>new Uint8Array(buffer,p,32).set(Buffer.from(value,'hex'))
  u32(base,632);u32(base+4,TERRA_ABI_VERSION);u32(base+8,3)
  u32(state,368);u32(state+4,3);u32(state+8,7);u32(state+16,19)
  view.setFloat32(state+80,0.25,true);u32(state+100,1)
  const s=state+104,p=state+272
  u32(s,168);u32(s+4,1);u32(s+8,11);u32(s+16,2);u32(s+24,4);u32(s+32,9)
  u32(s+40,3);[8,6,2,16,2,1].forEach((n,i)=>u32(s+44+i*4,n))
  sha(s+72,'a'.repeat(64));sha(s+104,members.coverage.digest);sha(s+136,members.terrain.digest)
  u32(p,96);u32(p+4,1);u32(p+8,3);u32(p+12,1);u32(p+16,3)
  u32(p+20,members.terrain.count);u32(p+24,members.coverage.count)
  sha(p+32,members.terrain.digest);sha(p+64,members.coverage.digest)
  let discarded=0
  const abi=Object.assign(Object.create(TerraAbi.prototype),{context:1,receiptOwnerGeneration:5,
    module:{refreshMemory:()=>({dataView:view}),call:()=>0},
    readFrame:()=>({sequence:7}),getMeshResources:()=>draws,
    discardMeshPlan:()=>{++discarded}})
  const packet=abi.readMeshPlan(base)
  assert.deepStrictEqual(packet.packetReceipt.terrain,members.terrain)
  assert.deepStrictEqual(packet.packetReceipt.coverage,members.coverage)
  assert.strictEqual(packet.packetReceipt.pendingMeshGroups,1)
  assert(packet.packetReceipt.mixed)
  assert.deepStrictEqual(packet.updateState.selectionReceipt.input.counts,
    {roots:8,details:6,unavailable:2,heightRanges:16})
  assert.strictEqual(packet.updateState.selectionReceipt.selectionViewRevision,null)
  bindPacketReceipt(packet,5,23)
  const frozen=copyPacketReceipt(packet.packetReceipt)
  u32(s+8,12);sha(s+72,'b'.repeat(64))
  const latest=abi.readUpdateState(state,false)
  assert.strictEqual(latest.selectionReceipt.selectionCallId,12)
  assert.strictEqual(latest.selectionReceipt.input.digest,'b'.repeat(64))
  samePacketReceipt(packet.packetReceipt,frozen)
  // A valid old plan remains committable after a different completed input.
  packet.nativePlan.produced=true;abi.meshSelection=packet.nativePlan
  abi.nativeCall=()=>0
  abi.getUpdateState=()=>Object.assign({},packet.updateState,{selectionReceipt:copyReceipt(frozen.selection),
    packetReceipt:copyReceipt(frozen)})
  abi.commitMeshFrame(packet)
  samePacketReceipt(packet.packetReceipt,frozen)
  assert.strictEqual(packet.nativePlan,null)
  sha(p+32,'0'.repeat(64))
  assert.throws(()=>abi.readMeshPlan(base),/membership receipt differs/)
  assert.strictEqual(discarded,1,'Invalid native metadata retained its private plan')
  u32(s+40,6)
  const planar=abi.readSelectionReceipt(view,s,0.25)
  assert(planar.planar&&planar.input===null&&planar.coreAll)
  u32(s+40,0)
  const invalid=abi.readSelectionReceipt(view,s,0.25)
  assert.strictEqual(invalid.input,null);assert.strictEqual(invalid.coreAll,null)
  u32(state+4,2)
  assert.throws(()=>abi.readUpdateState(state,false),/state layout/)
}

function protocolContract() {
  const selected=attachPacketReceipt({sequence:7,frame:{sequence:7},nativePlan:{id:3},
    draws:[{resourceId:4,textureResourceId:9,key:{level:3,i:4,j:-1,k:0},fragment:1,
      firstIndex:0,indexCount:3,flags:0}]},{selectionOptions:{ownerGeneration:5,selectionViewRevision:9}})
  validatePacketReceipt(selected,5,true)
  const next=JSON.parse(JSON.stringify(selected));++next.packetReceipt.planSelectionRevision
  next.updateState.packetReceipt=copyPacketReceipt(next.packetReceipt)
  validateReselection(selected.packetReceipt,next.packetReceipt)
  assert.throws(()=>validateReselection(next.packetReceipt,next.packetReceipt),/group selection receipt/)
  for(const corrupt of [
    r=>++r.selection.selectionCallId,r=>++r.selection.controllerGeneration,r=>++r.selection.ownerGeneration,
    r=>++r.selection.selectionViewRevision,r=>{r.selection.input.digest='2'.repeat(64)},
    r=>++r.planSelectionRevision,r=>++r.sequence,r=>++r.pendingMeshGroups,
    r=>{r.terrain.digest='3'.repeat(64)}]) {
    const transferred=JSON.parse(JSON.stringify(selected));corrupt(transferred.packetReceipt)
    transferred.updateState.packetReceipt=copyPacketReceipt(transferred.packetReceipt)
    transferred.updateState.selectionReceipt=copyReceipt(transferred.packetReceipt.selection)
    assert.throws(()=>validateTransfer(selected,transferred),/receipt/)
  }
  const wrongMember=JSON.parse(JSON.stringify(selected));++wrongMember.draws[0].key.i
  assert.throws(()=>validatePacketReceipt(wrongMember,5,true),/membership receipt differs/)
  assert.throws(()=>validateTransfer(selected,wrongMember),/selected packet/)
  assert.throws(()=>validatePacketReceipt(selected,6,true),/another operation/)
  const missing=copyPacketReceipt(selected.packetReceipt);delete missing.pendingMeshGroups
  assert.throws(()=>copyPacketReceipt(missing),/Invalid terrain packet/)
}

async function advanceContract() {
  const reply=()=>({selectionViewRevision:9,progress:{packetReceipt:null,
    selectionReceipt:selectionReceipt([],{ownerGeneration:5,selectionViewRevision:9})}})
  const client=Object.assign(Object.create(TerrainWorkerClient.prototype),{
    receiptOwnerGeneration:5,viewRevision:10,camera:{},target:{},viewport:{},
    requestTerrain:async()=>reply()})
  // An active scan may finish an older view after newer pointer input. Its
  // frozen reply, rather than the newest desired view, owns the receipt.
  client.requestTerrain=async()=>{client.viewRevision=11;return reply()}
  assert.strictEqual((await client.advanceTerrain(1,{})).selectionViewRevision,9)
  for(const corrupt of [
    ()=>undefined,
    ()=>({selectionViewRevision:9}),
    value=>{delete value.progress.selectionReceipt;return value},
    value=>{delete value.progress.packetReceipt;return value},
    value=>{value.progress.packetReceipt={};return value},
    value=>{++value.progress.selectionReceipt.ownerGeneration;return value},
    value=>{++value.progress.selectionReceipt.selectionViewRevision;return value}
  ]) {
    client.requestTerrain=async()=>corrupt(reply())
    await assert.rejects(client.advanceTerrain(1,{}),/terrain progress|another operation/i)
  }
  client.requestTerrain=async()=>({superseded:true})
  assert.deepStrictEqual(await client.advanceTerrain(1,{}),{superseded:true})
}

module.exports=()=>{readerContract();protocolContract()}
module.exports.advanceContract=advanceContract
if(require.main===module)(async()=>{
  module.exports();await advanceContract()
  console.log('Terrain receipt ABI reader and operation validation passed')
})().catch(error=>{console.error(error);process.exitCode=1})
