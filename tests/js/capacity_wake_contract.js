const assert=require('assert')
module.exports=async({createRuntime,FakeAbi,settle})=>{
 const abi=new FakeAbi();abi.getRequests=()=>[]
 const {runtime}=await createRuntime({abi,canvas:{requestAnimationFrame:()=>1}})
 await settle(3)
 const before=runtime.meshFrames.presented,occupied=runtime.resourceLedger.reserve('old-native-payload',64)
 const update=abi.updateStep.bind(abi),advance=abi.advanceTerrain.bind(abi)
 let publications=0,recoveries=0
 abi.updateStep=(...args)=>{
  if(++publications===1){occupied.release();throw Object.assign(new Error('late refusal'),{status:9,requests:[],modelRevision:1})}
  return update(...args)
 }
 abi.advanceTerrain=(...args)=>{++recoveries;return advance(...args)}
 try{
  await runtime.refresh()
  assert.strictEqual(runtime.meshFrames.presented,before)
  await settle(10)
  assert.strictEqual(recoveries,1)
  assert.strictEqual(publications,2,'An unchanged coarsening round consumed the real capacity refund')
  assert(!runtime.meshCapacityBlocked)
 }finally{occupied.release();runtime.destroy();assert.strictEqual(runtime.resourceLedger.bytes,0)}
 console.log('Real capacity refund survives unchanged coarsening and reaches physical publication')
}
