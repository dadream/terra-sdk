const assert = require('assert')
const fs = require('fs')
const path = require('path')
const {MeshFrames} = require('../../sdk/js/terrain/terra_mesh_frames')
const {MeshReceipts} = require('../../sdk/js/terrain/mesh_receipts')
const {surfaceIds} = require('../../sdk/js/terrain/surface_replacement')
const reference = require('../js/reference/surface_replacement')

// Flat and mountainous versions of the same real CBDAM records exercise both
// independent groups and a boundary dependency which cannot be split safely.
module.exports = async function verifyMeshGroups(abi, worker, ledger) {
  let boundaryRuns = 0
  const operation = worker ? 'send' : 'createReplacementTask', original = abi[operation]
  abi[operation] = function(...args) {
    if (!worker || args[0].type === 'replacement') ++boundaryRuns
    return original.apply(this,args)
  }
  const frames = new MeshFrames(ledger)
  const receipts = new MeshReceipts(frames, () => abi, error => {throw error})
  const budget = {maximumChangeCount: 32, maximumPriorityUpdateCount: 256, maximumElapsedMs: 0}
  const read = () => worker ? abi.step(0.005, budget, frames) : frames.read(abi, 0.005, budget)
  const present = packet => receipts.present(packet.frame.sequence)
  const normalize = groups => groups.map(g => [g.before.slice().sort((a,b)=>a-b),
    g.after.slice().sort((a,b)=>a-b)]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))
  const verifyProof = async packet => {
    const surface = value => Object.assign({}, value, {meshResources: value.resources})
    const proof = await reference.createReplacementTask(surface(frames.presented), surface(packet), false).run()
    assert(proof, 'Mixed meshes do not establish complete safe boundaries')
    assert.deepStrictEqual(normalize(packet.replacementPlan.groups), normalize(proof.map(g => ({
      before:g.before.map(d=>d.resourceId), after:g.after.map(d=>d.resourceId)}))))
  }
  const verifyImagery = async packet => {
    if (!worker) return
    const options = {descriptor: {kind: 'planar-tms', matrix_level_offset: 0,
      minimum_level: 0, maximum_level: 0, tile_size: 256, level_zero_columns: 1,
      level_zero_rows: 1, bounds: [[0,0],[1025,1025]]}, targetPixelError: 1.25,
      maximumTextures: 16, maximumDraws: 32, devicePixelRatio: 1, terrainBound: false}
    const measured = new Set()
    for(let i=0;i<256;++i) {
      const value=await abi.planImagery(packet.frame.sequence,options)
      assert.strictEqual(value.meshIdentity,packet.meshIdentity)
      for(const item of value.measurements || []) measured.add(item.resourceId)
      if (!value.pending && !value.continuation) {
        assert(value.imageryPlan.draws.every(d=>packet.resources.has(d.resourceId)),
          'A same-model partial publication reused retired imagery geometry')
        assert(surfaceIds(packet.draws).every(id=>measured.has(id)),
          'Same-model group progress skipped new resource measurements')
        return
      }
    }
    throw new Error('Group imagery planning did not finish')
  }
  try {
    for (const shared of [false, true]) for (const flat of [true, false]) {
      frames.clear()
      frames.ledger.setLimit(0)
      budget.maximumMeshBytes = 0
      await abi.loadManifest({formatVersion: 1, patchDimension: 64, transform: 'planar',
        heightScale: flat ? 1e-14 : 0.0000976563,
        minimumU: 0, minimumV: 0, maximumU: 1025, maximumV: 1025, radius: 0,
        texture: {kind: 'planar-tms', matrix_level_offset: 0, minimum_level: 0, maximum_level: 0,
          tile_size: 256, level_zero_columns: 1, level_zero_rows: 1, bounds: [[0,0],[1025,1025]]}})
      await abi.setPlanarLevel(1)
      abi.setPlanarTarget(600,400); abi.setViewport(640,360,Math.PI/6)
      abi.setCamera({distance:3000,tiltRadians:-0.3,yawRadians:0})
      for (let i=0;i<4;++i) {
        const packet = await read()
        const requests = worker ? packet.requests : abi.getRequests()
        for (const r of requests) await abi.submitRecord(r.kind,r.key,fs.readFileSync(path.join(__dirname,
          '../../testdata/miniprogram/golden', r.kind===1 ? 'planar_root_record.bin' : 'planar_root_detail_record.bin')))
        await present(packet)
        if (packet.draws.length===4 && !requests.length) break
      }
      const old = frames.presented
      assert.strictEqual(old.draws.length,4)
      const size = old.draws[0].vertexCount*20
      await abi.setPlanarLevel(0)
      let targetIds
      if (!worker) {
        const packet=abi.prepareMeshFrame(0.005,budget), before=surfaceIds(old.draws)
        assert.strictEqual(abi.reuseReplacementPlan(packet.nativePlan,before),null,
          'A different target reused an obsolete boundary proof')
        const bytes=abi.replacementWorkBytes(packet.nativePlan,before)
        const proof=await abi.createReplacementTask(packet.nativePlan,before,bytes).run()
        assert.strictEqual(proof.groups.length,flat ? 2 : 1)
        targetIds=surfaceIds(packet.draws)
        assert.deepStrictEqual(abi.reuseReplacementPlan(packet.nativePlan,before),proof)
        assert.throws(()=>abi.reuseReplacementPlan(packet.nativePlan,[0xffffffff]),e=>e.status===2)
        assert.throws(()=>abi.reuseReplacementPlan(packet.nativePlan,[before[0],before[0]]),e=>e.status===1)
        const payload=abi.meshPayloadBytes(), sequence=abi.getFrame().sequence
        for (const ids of [[],[proof.groups.length],[0,0]])
          assert.throws(()=>abi.selectMeshGroups(packet.nativePlan,ids),e=>e.status===1)
        for(let i=0;i<proof.groups.length;++i) {
          const mixed=abi.selectMeshGroups(packet.nativePlan,[i])
          assert.strictEqual(abi.meshPayloadBytes(),payload,'Selection generated uncredited mesh arrays')
          assert.strictEqual(abi.getFrame().sequence,sequence,'Trial group selection published a frame')
          const expected=new Set(proof.groups.flatMap((g,j)=>i===j?g.after:g.before))
          assert.deepStrictEqual(surfaceIds(mixed.draws),Array.from(expected).sort((a,b)=>a-b))
        }
        abi.discardMeshPlan(packet.nativePlan)
        assert.throws(()=>abi.selectMeshGroups(packet.nativePlan,[0]),e=>e.status===2)
      }
      budget.maximumMeshBytes=size*4
      const copied=frames.copiedBytes
      await assert.rejects(read,e=>e.status===9)
      assert.strictEqual(frames.copiedBytes,copied,'Refused groups copied meshes')
      assert.strictEqual(frames.presented,old)
      assert.strictEqual(frames.candidate,null)
      budget.maximumMeshBytes=shared ? 0 : size*5
      if (shared) frames.ledger.setLimit(size*(4*(worker ? 3 : 2)+4)-1)
      if(!flat) {
        await assert.rejects(read,e=>e.status===9,'An indivisible mountainous boundary was partially produced')
        assert.strictEqual(frames.copiedBytes,copied)
        frames.ledger.setLimit(0)
        budget.maximumMeshBytes=size*6
        const packet=await read()
        assert.strictEqual(packet.draws.length,2)
        assert.strictEqual(packet.updateState.pendingMeshGroups,0)
        await verifyProof(packet); await present(packet)
        continue
      }
      for (const target of [0,1]) {
        await abi.setPlanarLevel(target)
        const before=frames.presented, first=await read()
        assert.strictEqual(first.draws.length,3)
        assert.strictEqual(first.updateState.pendingMeshGroups,1)
        assert.strictEqual(first.frame.decisionsComplete,false,'Partial production claimed target convergence')
        assert(first.frame.coverageComplete)
        assert.strictEqual(first.additions.length,target===0?1:2,'Unselected groups generated payload')
        assert(first.draws.some(d=>before.resources.has(d.resourceId)),'Unselected old coverage was lost')
        if (!shared) assert(first.updateState.meshBytes<=budget.maximumMeshBytes)
        assert.strictEqual(frames.ledger.stats().overBudgetBytes,0)
        await verifyProof(first); await verifyImagery(first); await present(first)
        if (worker) await abi.send({type:'trim-native'})
        else abi.trimMeshCache()
        assert.strictEqual(abi.nativeBudget.actual,size*3,
          'Persistent proof retained retired or unselected native arrays')
        const scans=boundaryRuns
        const next=await read()
        assert.strictEqual(boundaryRuns,scans,'A fixed target rescanned complete boundaries after a partial receipt')
        assert.strictEqual(next.updateState.modelRevision,first.updateState.modelRevision)
        assert.strictEqual(next.updateState.pendingMeshGroups,0)
        assert.strictEqual(next.frame.decisionsComplete,true)
        assert.strictEqual(next.draws.length,target===0?2:4)
        if (!worker && target===0) assert.deepStrictEqual(surfaceIds(next.draws),targetIds,
          'Metadata continuation changed immutable target IDs after cancellation/cache reclamation')
        if (!shared) assert(next.updateState.meshBytes<=budget.maximumMeshBytes)
        assert.strictEqual(frames.ledger.stats().overBudgetBytes,0)
        await verifyProof(next); await verifyImagery(next); await present(next)
        const stable=await read()
        assert.strictEqual(stable.additions.length,0)
        assert.strictEqual(stable.updateState.pendingMeshGroups,0)
        await present(stable)
      }
      assert(!frames.ledger.stats().reservedBytes,'Group production retained temporary credit')
    }
  } finally {frames.clear(); frames.ledger.setLimit(0); abi[operation]=original}
}
