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
  // A resident subset changes the planner's input without allocating or
  // refunding a byte. A refusal of the old cut must not park this new cut;
  // republishing identical members still must not poll an unchanged refusal.
  for(const worker of [false,true]) {
    const abi=new FakeAbi();abi.getRequests=()=>[];abi.imageryInputPayloadBytes=()=>0
    abi.getMeshResources=()=>[1,2].map(resourceId=>({resourceId,vertexCount:3}))
    abi.copyMeshResource=draw=>({resourceId:draw.resourceId,
      positions:new Float32Array(9),textureUv:new Float32Array(6)})
    const {runtime,renderer}=await createRuntime({abi,canvas:{requestAnimationFrame:()=>1}})
    let requests=0,accepted=0
    try {
      await settle(3)
      await runtime.presentMeshFrame(runtime.meshFrames.candidate.frame.sequence)
      runtime.frameClock.work.clear()
      const frames=runtime.meshFrames,shown=frames.presented,ledger=runtime.resourceLedger
      assert.strictEqual(shown.draws.length,2)
      renderer.imageryPlanningOptions=()=>({})
      renderer.setImageryPlan=()=>{++accepted;return true}
      runtime.recoverSharedCapacity=()=>false
      const execution={planImagery(sequence) {
        if(++requests===1)return Promise.reject(Object.assign(Error('Old cut cannot acquire input'),
          {status:9,capacityRevision:ledger.availabilityRevision,capacityShortfallBytes:64}))
        const credit=ledger.reserve('changed-cut-input',64)
        assert(credit,'Changed input bypassed admission');credit.release()
        return Promise.resolve({sequence,viewRevision:runtime.cameraRevision,
          imageryPlan:{draws:[],quality:{planningComplete:true}},measurements:[]})
      },destroy(){}}
      if(worker) {
        abi.isWorker=true;abi.viewRevision=runtime.cameraRevision;abi.planImagery=execution.planImagery
      }else runtime.localExecution=execution
      await runtime.refreshImagery();await settle(30)
      assert.strictEqual(requests,1)
      assert(runtime.imageryCapacityWait)
      const bytes=ledger.bytes,availability=ledger.availabilityRevision
      const publish=draws=>frames.adopt({frame:{...shown.frame,sequence:shown.frame.sequence+1},
        updateState:{...shown.updateState,modelRevision:shown.updateState.modelRevision+1},
        draws,indices:shown.indices,additions:[]})
      publish(shown.draws)
      await runtime.refreshImagery();await settle(2)
      assert.strictEqual(requests,1,'An identical resident cut polled its refused input')
      frames.discard(frames.candidate.frame.sequence)
      publish(shown.draws.slice(0,1))
      assert.strictEqual(ledger.bytes,bytes)
      assert.strictEqual(ledger.availabilityRevision,availability,'Fixture manufactured a capacity wake')
      await runtime.refreshImagery();await settle(2)
      assert.strictEqual(requests,2,'A changed resident cut inherited the old input refusal')
      assert.strictEqual(accepted,1)
      assert(!runtime.imageryCapacityWait&&!runtime.imageryRefreshing&&!runtime.imageryRefreshPending)
      assert.strictEqual(frames.presented,shown,'Retry replaced the displayed terrain owner')
    } finally {
      abi.isWorker=false;runtime.destroy()
      assert.strictEqual(runtime.imageryContinuationTimer,null)
      assert.strictEqual(runtime.resourceLedger.bytes,0)
    }
  }
  console.log('Imagery capacity wakes preserve early refunds/eligibility/limits, park unchanged input and retire all ownership')
  console.log('Imagery refusal scope: a changed resident cut retries without a refund; identical publications stay parked')
}
