const assert=require('assert')

// A real ledger notification can finish before the asynchronous producer
// reports its refusal. Observe the runtime consumer, independently of the
// producer's separately tested capacity-refusal receipt construction.
module.exports=async({createRuntime,FakeAbi,settle})=>{
  for(const worker of [false,true])for(const event of ['refund','eligibility','limit','park']) {
    const abi=new FakeAbi();abi.getRequests=()=>[];abi.imageryInputPayloadBytes=()=>0
    const {runtime,renderer}=await createRuntime({abi,canvas:{requestAnimationFrame:()=>1}})
    await settle(3)
    const ledger=runtime.resourceLedger,previous=ledger.reserve('imagery-predecessor',64)
    const shown=runtime.meshFrames.presented,revision=ledger.availabilityRevision
    let reject,requests=0,accepted=0,planning
    const execution={
      planImagery(){
        if(++requests===1)return new Promise((resolve,fail)=>{reject=fail})
        const credit=ledger.reserve('actual-imagery-retry',64)
        assert(credit,'Retry bypassed actual input admission')
        credit.release()
        return Promise.resolve({sequence:shown.frame.sequence,viewRevision:runtime.cameraRevision,
          imageryPlan:{draws:[],quality:{planningComplete:true}},measurements:[]})
      },destroy(){}
    }
    try {
      runtime.frameClock.work.clear()
      renderer.imageryPlanningOptions=()=>({})
      renderer.setImageryPlan=()=>{++accepted;return true}
      // A minimum/unchanged terrain quota cannot supply another relief pass.
      runtime.recoverSharedCapacity=()=>false
      if(worker) {
        abi.isWorker=true;abi.viewRevision=runtime.cameraRevision
        abi.planImagery=execution.planImagery
      }else runtime.localExecution=execution
      planning=runtime.refreshImagery()
      assert.strictEqual(requests,1)
      if(event==='refund')previous.release()
      if(event==='eligibility') {
        previous.reclaimable=()=>true;previous.reclaim=()=>previous.release()
        previous.availabilityChanged()
      }
      if(event==='limit')ledger.setLimit(ledger.maximumBytes+64)
      await settle(2) // deliver the notification before registering the wait
      assert(!runtime.imageryCapacityWait)
      reject(Object.assign(new Error('Controlled asynchronous input refusal'),
        {status:9,capacityRevision:event==='park'?ledger.availabilityRevision:revision,capacityShortfallBytes:64}))
      await planning
      await settle(30)
      if(event==='park') {
        assert.strictEqual(requests,1,'Unchanged capacity polled imagery production')
        assert.strictEqual(runtime.imageryContinuationTimer,null)
        previous.release();await settle(30)
      }
      assert.strictEqual(requests,2,'Capacity event was lost before refusal registration: '+(worker?'worker/':'direct/')+event)
      assert.strictEqual(accepted,1,'Resumed input did not publish exactly one current plan')
      assert(!runtime.imageryCapacityWait&&!runtime.imageryRefreshing&&!runtime.imageryRefreshPending)
      assert.strictEqual(runtime.meshFrames.presented,shown,'Input recovery replaced the displayed terrain owner')
      assert.strictEqual(runtime.lastError,'')
    } finally {
      if(reject)reject({superseded:true})
      if(planning)await planning
      abi.isWorker=false
      previous.release();runtime.destroy()
      assert.strictEqual(runtime.imageryContinuationTimer,null)
      assert.strictEqual(ledger.bytes,0)
    }
  }
  console.log('Imagery capacity wakes preserve early refunds/eligibility/limits, park unchanged input and retire all ownership')
}
