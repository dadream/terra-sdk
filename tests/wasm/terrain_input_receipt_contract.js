const assert=require('assert')
const fs=require('fs'),path=require('path'),crypto=require('crypto')
const createOwner=require('./support/terrain_owner')
const {MeshFrames}=require('../reference/sdk/js/terrain/terra_mesh_frames')
const {LocalTerrainExecution}=require('../reference/adapters/wasm/local_terrain_execution')
const {drawMembership,copyReceipt}=require('../reference/sdk/js/terrain/terrain_input_diagnostics')
const {samePacketReceipt,sameSelectionReceipt,validatePacketReceipt,validateReselection}=
  require('../reference/adapters/wasm/terrain_receipts')
const {surfaceIds}=require('../reference/sdk/js/terrain/surface_replacement')

const manifest={formatVersion:1,patchDimension:64,transform:'cylindrical',heightScale:1/512,
  minimumU:-180,minimumV:-90,maximumU:180,maximumV:90,radius:6378000,
  texture:{kind:'global-geodetic',matrix_level_offset:0,minimum_level:0,maximum_level:8,
    tile_size:256,level_zero_columns:2,level_zero_rows:1,bounds:[[-180,-90],[180,90]]}}
const budget={maximumChangeCount:32,maximumPriorityUpdateCount:256,maximumElapsedMs:0}
const camera={distance:20000000,tiltRadians:0,yawRadians:0,longitudeDegrees:116.5623,latitudeDegrees:40.74863}
const viewport={width:640,height:360,fovRadians:Math.PI/4}

// Normalize only process/host identity. All Native call, input and spatial
// fields must match for the same completed Direct/Worker operation sequence.
function semanticReceipt(receipt) {
  const result=copyReceipt(receipt)
  delete result.selection.ownerGeneration;delete result.selection.selectionViewRevision
  return result
}

async function verify(bytes,worker,corrupt,referenceBoundaryBytes) {
  const abi=await createOwner(bytes,worker),frames=new MeshFrames(),snapshots=[]
  const root=fs.readFileSync(path.join(__dirname,'../../testdata/miniprogram/golden/globe_root_0_record.bin'))
  let local,background=null,interleave=false,corrupted=false,prepared=null,groupSelections=0,boundaryBytes=0
  const view=()=>({camera,viewport,revision:3})
  const read=()=>worker?abi.step(1,budget,frames):local.step(1,budget,{viewRevision:view().revision})
  const present=async packet=>{await abi.presentFrame(packet.frame.sequence);frames.present(packet.frame.sequence)}
  const inspect=packet=>{
    validatePacketReceipt(packet,abi.receiptOwnerGeneration,true)
    assert(packet.packetReceipt.selection.input,'Globe fixture omitted actual consumed inputs')
    assert.deepStrictEqual(drawMembership(packet.draws),{
      terrain:packet.packetReceipt.terrain,coverage:packet.packetReceipt.coverage})
    snapshots.push(semanticReceipt(packet.packetReceipt))
  }
  frames.onPreparation=packet=>{prepared=copyReceipt(packet.packetReceipt)}
  try {
    await abi.loadManifest(manifest)
    abi.setViewport(viewport.width,viewport.height,viewport.fovRadians)
    abi.setGlobeTarget(camera.longitudeDegrees,camera.latitudeDegrees);abi.setCamera(camera)
    if(!worker)local=new LocalTerrainExecution(abi,frames,manifest,view)
    const empty=await read();inspect(empty)
    assert.strictEqual(empty.requests.filter(r=>r.kind===1).length,8)
    await present(empty)
    for(const request of empty.requests)if(request.kind===1)await abi.submitRecord(request.kind,request.key,root)
    const loaded=await read();inspect(loaded);await present(loaded)
    assert(loaded.draws.length>0&&loaded.frame.coverageComplete,'Real record fixture did not produce terrain')
    const stable=await read();inspect(stable);await present(stable)
    assert(stable.packetReceipt.selection.input.counts.roots===8)

    if(worker) {
      const send=abi.send
      abi.send=async function(message,...args) {
        if(interleave&&message.type==='commit-mesh') {
          interleave=false
          background=(await abi.advanceTerrain(2,budget)).progress.selectionReceipt
        }
        const result=await send.call(this,message,...args)
        if(corrupt&&!corrupted&&message.type===corrupt&&result.packetReceipt) {
          corrupted=true
          const receipt=copyReceipt(result.packetReceipt)
          if(corrupt==='step')receipt.terrain.digest='0'.repeat(64)
          else ++receipt.selection.selectionCallId
          return Object.assign({},result,{packetReceipt:receipt,updateState:Object.assign({},result.updateState,
            {packetReceipt:copyReceipt(receipt),selectionReceipt:copyReceipt(receipt.selection)})})
        }
        return result
      }
    } else {
      const create=abi.createMeshTask
      abi.createMeshTask=function(...args) {
        const task=create.apply(this,args),run=task.run
        task.run=async function(...runArgs) {
          if(interleave){interleave=false;background=(await abi.advanceTerrain(2,budget)).selectionReceipt}
          return run.apply(this,runArgs)
        }
        return task
      }
    }
    if(corrupt) {
      await assert.rejects(read(),/receipt/,'A malformed real Worker reply reached accepted terrain')
      assert(corrupted,'Corruption did not cross the requested protocol boundary')
      assert.strictEqual(frames.candidate,null,'Rejected packet became a host candidate')
      assert.strictEqual(frames.presented,stable,'Receipt rejection changed the displayed owner')
    } else {
      interleave=true
      const held=await read();inspect(held)
      assert(background&&background.selectionCallId>prepared.selection.selectionCallId)
      assert.strictEqual(background.requestedThreshold,2)
      samePacketReceipt(held.packetReceipt,prepared)
      assert.strictEqual(held.packetReceipt.selection.requestedThreshold,1)
      assert.strictEqual(held.packetReceipt.selection.selectionViewRevision,worker?abi.viewRevision:3)
      await present(held)

      // A successful same-group reselection is still a distinct plan version;
      // its consumed input and core decision remain the original snapshot.
      const packet=worker?await abi.requestTerrain({type:'step',threshold:1,budget,
        viewRevision:abi.viewRevision,camera:Object.assign({},abi.camera,abi.target),viewport:abi.viewport,
        generation:abi.generation,residentIds:Array.from(frames.resources.keys()),needsIndices:false}):
        await abi.prepareMeshFrame(1,budget)
      let credit
      try {
        const before=surfaceIds(frames.presented.draws),plan=packet.nativePlan
        // The production host skips boundary work for identical resources.
        // Deliberately exercise the native reselection path using the quote
        // obtained from the same Direct fixture, not an arbitrary allowance.
        const bytes=boundaryBytes=worker?referenceBoundaryBytes:abi.replacementWorkBytes(plan,before)
        credit=await (worker?abi.reserveNativeWork('terrain-boundary-work',bytes):frames.reserveNativeWork('terrain-boundary-work',bytes))
        assert(credit)
        const proof=worker?await abi.send({type:'replacement',planId:plan.id,maximumBytes:bytes,
          packetReceipt:copyReceipt(packet.packetReceipt)}):
          await abi.createReplacementTask(plan,before,bytes).run()
        const groups=proof.groups.map((_,index)=>index)
        const selected=worker?await abi.send({type:'select-groups',planId:plan.id,groups,
          packetReceipt:copyReceipt(packet.packetReceipt)}):abi.selectMeshGroups(plan,groups)
        validatePacketReceipt(selected,abi.receiptOwnerGeneration,true)
        validateReselection(packet.packetReceipt,selected.packetReceipt)
        sameSelectionReceipt(packet.packetReceipt.selection,selected.packetReceipt.selection)
        assert.strictEqual(selected.packetReceipt.planSelectionRevision,2)
        ++groupSelections
        const repeated=worker?await abi.send({type:'select-groups',planId:plan.id,groups,
          packetReceipt:copyReceipt(selected.packetReceipt)}):abi.selectMeshGroups(plan,groups)
        validatePacketReceipt(repeated,abi.receiptOwnerGeneration,true)
        validateReselection(selected.packetReceipt,repeated.packetReceipt)
        sameSelectionReceipt(packet.packetReceipt.selection,repeated.packetReceipt.selection)
        assert.strictEqual(repeated.packetReceipt.planSelectionRevision,3)
        assert.strictEqual(packet.packetReceipt.planSelectionRevision,1,'Reselection mutated an old packet')
        ++groupSelections
      } finally {
        if(credit)credit.release()
        if(worker)await abi.send({type:'discard-plan',planId:packet.nativePlan.id})
        else abi.discardMeshPlan(abi.meshSelection)
      }
    }
  } finally {
    if(local)local.destroy()
    frames.clear();abi.destroy()
    if(abi.termination)await abi.termination
    assert.strictEqual(frames.ledger.bytes,0,'Input receipt validation retained native/host ownership')
    assert.strictEqual(frames.ledger.leases.size,0,'Input receipt validation retained empty leases')
    if(worker)assert.strictEqual(abi.pending.size,0,'Receipt validation left a live Worker request')
  }
  return {snapshots,groupSelections,corrupted,boundaryBytes}
}

module.exports=async bytes=>{
  const direct=await verify(bytes,false),worker=await verify(bytes,true,null,direct.boundaryBytes)
  assert.deepStrictEqual(worker.snapshots,direct.snapshots,'Completed Direct/Worker receipts diverged')
  assert.strictEqual(direct.groupSelections,2);assert.strictEqual(worker.groupSelections,2)
  for(const boundary of ['step','materialize','commit-mesh'])await verify(bytes,true,boundary)
  console.log('Real Wasm receipt parity, frozen plans, reselection and rejected Worker teardown passed',
    JSON.stringify({sha256:crypto.createHash('sha256').update(bytes).digest('hex'),completed:direct.snapshots.length,
      reselected:4,rejectedReplies:3}))
}
if(require.main===module)module.exports(fs.readFileSync(process.argv[2])).catch(error=>{
  console.error(error);process.exitCode=1
})
