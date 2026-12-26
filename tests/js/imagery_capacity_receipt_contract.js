const assert=require('assert')
const {ResourceLedger}=require('../reference/sdk/js/resources/resource_ledger')
const {NativePayloadBudget}=require('../reference/sdk/js/resources/native_payload_budget')
const {LocalTerrainExecution}=require('../reference/adapters/wasm/local_terrain_execution')
const {TerrainWorkerClient}=require('../reference/adapters/wasm/terra_worker_client')

// A refused imagery transaction can retire a pre-existing input during final
// cleanup. This differs from returning its own scratch or an optional memo.
module.exports=async()=>{
  for(const backend of ['direct','worker'])for(const kind of ['predecessor','eligibility','temporary','memo']) {
    const ledger=new ResourceLedger(1000),budget=new NativePayloadBudget(ledger,'imagery-input-native',100)
    const displayed=ledger.reserve('displayed-owner',780)
    let previous,pinned=true,cleared=false
    if(kind==='memo')previous=ledger.reserveDisposable('memo',100,()=>previous.release())
    else if(kind!=='temporary')previous=ledger.reserve('previous-input',100)
    if(kind==='eligibility') {
      previous.reclaimable=()=>!pinned
      previous.reclaim=()=>previous.release()
    }
    const revision=ledger.availabilityRevision,bytes=kind==='memo'?200:100
    const clear=()=>{
      cleared=true
      if(kind==='eligibility'){pinned=false;previous.availabilityChanged()}
      else if(previous)previous.release()
    }
    const request=async()=>{
      if(kind==='temporary')previous=ledger.reserve('private-work',100)
      assert(previous&&previous.active)
      assert(!ledger.canReserve(bytes),'Fixture did not refuse the initial transaction')
      return {pending:true,inputWork:{id:1,bytes}}
    }
    const abi={imageryInputBudget:budget,observeImageryInput(){}}
    const execution=backend==='direct'?Object.assign(Object.create(LocalTerrainExecution.prototype),{
      abi,frames:{ledger,presented:{frame:{sequence:1}},resources:new Map()},
      preparation:{observeView(){},prepareImagery:request,inputReceipted:()=>false,
        clearPlanning:clear,finishMeasurementGrant(){}},
      view:()=>({revision:1}),cancelRevision:0,destroyed:false
    }):Object.assign(Object.create(TerrainWorkerClient.prototype),{
      imageryInputBudget:budget,imageryOperations:new Set(),getCameraSnapshot:()=>({}),
      camera:{},target:{},viewport:{},viewRevision:1,send:request,
      worker:{postMessage:clear},destroyed:false
    })
    try {
      await assert.rejects(execution.planImagery(1,{}),error=>{
        assert.strictEqual(error.status,9)
        assert(cleared,'Refusal preceded the transaction final disposer')
        assert(displayed.active,'Capacity recovery retired the display owner')
        const progress=kind==='predecessor'||kind==='eligibility'
        assert.strictEqual(error.capacityRevision,progress?revision:ledger.availabilityRevision,
          progress?'Final cleanup lost real capacity progress':'Private/memo cleanup manufactured a retry')
        if(progress) {
          assert(ledger.canReserve(bytes),'Real cleanup did not make the refused allocation possible')
          const retry=budget.begin(bytes)
          assert(retry,'A retry did not acquire the actual newly available capacity')
          budget.finish(retry)
        }
        return true
      })
      assert.strictEqual(budget.credits.size,0)
      if(backend==='worker')assert.strictEqual(execution.imageryOperations.size,0)
      else assert.strictEqual(execution.planning,false)
    } finally {
      if(previous)previous.release()
      budget.close();displayed.release()
    }
    assert.strictEqual(ledger.bytes,0)
    assert.strictEqual(ledger.leases.size,0)
  }
  console.log('Imagery refusal receipts preserve final refunds and eligibility without retrying private/memo cleanup')
}
if(require.main===module)module.exports().catch(error=>{console.error(error);process.exitCode=1})
