const assert=require('assert')

// Exercise the real ordering wrapper with a deterministic host clock. Recovery
// and successful precision are distinct outcomes; neither a bypass nor a yield
// may satisfy the native contract's required three-mesh observation.
module.exports=async function(orderHandoff=require('../wasm/ordered_handoff_contract').orderHandoff) {
  const originalNow=Date.now,originalTimeout=global.setTimeout,tasks=new Map(),controls=[]
  let now=10000,serial=0
  Date.now=()=>now
  global.setTimeout=(callback,delay)=>{
    assert.strictEqual(delay,5,'Ordering samples changed their original interval')
    const id=++serial;tasks.set(id,{callback,at:now+delay});return id
  }
  const advance=async()=>{
    now+=5
    for(const [id,task]of Array.from(tasks))if(task.at<=now) {
      tasks.delete(id);task.callback()
    }
    for(let turn=0;turn<8;++turn)await Promise.resolve()
  }
  const fixture=()=>{
    const quality={sourceDrawCount:3,planningComplete:false,targetMet:false,measurementRegionCount:7}
    const calls=[],runtime={renderer:{stats:()=>({quality})},resourceLedger:{bytes:1234},
      meshFrames:{presented:{draws:[1,2,3].map(resourceId=>({resourceId}))}},
      async refresh(...args) {
        calls.push({args,recovery:Boolean(this.meshRecovery)})
        if(this.meshRecovery) {
          this.meshRecovery=null
          this.meshFrames.presented={draws:[{resourceId:1},{resourceId:2}]}
        }
      }}
    const originalRefresh=runtime.refresh,control=orderHandoff(runtime)
    controls.push({runtime,originalRefresh,control})
    return {runtime,quality,calls,control}
  }
  try {
    const f=fixture()
    f.runtime.meshRecovery={changed:false}
    const entering=f.runtime.refresh('entry-recovery')
    assert.strictEqual(f.calls.length,1,'Recovery at entry was blocked by a new barrier')
    await entering
    assert.strictEqual(f.control.evidence.attempts,0)
    assert.strictEqual(f.control.evidence.recoveryBypasses,1)
    assert(!f.control.evidence.completed,'A recovery bypass satisfied the precision observation')

    f.runtime.meshFrames.presented={draws:[3,4,5].map(resourceId=>({resourceId}))}
    const waiting=f.runtime.refresh('waiting-recovery')
    assert.strictEqual(f.calls.length,1,'The order barrier was bypassed without recovery')
    f.runtime.meshRecovery={changed:false}
    await advance()
    assert.strictEqual(f.calls.length,2,'Recovery appearing inside the barrier never reached the original refresh')
    await waiting
    assert(f.calls[1].recovery)
    assert.strictEqual(f.control.evidence.attempts,1)
    assert.strictEqual(f.control.evidence.yieldForRecovery,1)
    assert(!f.control.evidence.completed,'Yielding to recovery counted as completed imagery')

    f.runtime.meshFrames.presented={draws:[6,7,8].map(resourceId=>({resourceId}))}
    f.quality.planningComplete=f.quality.targetMet=true
    const completing=f.runtime.refresh('completed')
    assert.strictEqual(f.control.evidence.attempts,2,'Recovery did not clear the old attempt')
    assert.strictEqual(f.calls.length,2)
    await advance()
    assert(!f.control.evidence.completed,'Two complete samples satisfied a three-sample barrier')
    f.quality.targetMet=false
    await advance()
    f.quality.targetMet=true
    await advance();await advance()
    assert(!f.control.evidence.completed,'Nonconsecutive precision samples completed the order')
    await advance();await completing
    assert.strictEqual(f.calls.length,3)
    assert.strictEqual(f.control.evidence.completed,true)
    assert.deepStrictEqual(f.control.evidence.meshes,[6,7,8])
    assert.strictEqual(f.control.evidence.lastAttempt.outcome,'completed')
    assert.strictEqual(f.control.evidence.yieldForRecovery,1)

    // Another refresh can finish recovery between barrier samples. Remember
    // that event so the old attempt cannot resume on its superseded cut.
    const concurrent=fixture(),pending=concurrent.runtime.refresh('waiting')
    concurrent.runtime.meshRecovery={changed:false}
    const recovering=concurrent.runtime.refresh('recovery')
    assert.strictEqual(concurrent.calls.length,1)
    await recovering
    assert(!concurrent.runtime.meshRecovery)
    await advance()
    assert.strictEqual(concurrent.calls.length,2,'A completed recovery left the older waiter trapped')
    await pending
    assert.strictEqual(concurrent.control.evidence.yieldForRecovery,1)
    assert(!concurrent.control.evidence.completed)
  } finally {
    try {
      const closing=controls.map(({control})=>control.close())
      await advance();await Promise.all(closing)
      for(const {runtime,originalRefresh}of controls)assert.strictEqual(runtime.refresh,originalRefresh)
      assert.strictEqual(tasks.size,0,'The ordering test left a host callback alive')
    } finally {
      Date.now=originalNow;global.setTimeout=originalTimeout
    }
  }
}
if(require.main===module)module.exports().then(()=>{
  console.log('Ordered handoff allows recovery and still requires three consecutive precision samples')
}).catch(error=>{console.error(error);process.exitCode=1})
