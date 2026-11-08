const assert=require('assert')
const {TerrainWorkerHost,install}=require('./reference/measurement_host_fixture')

module.exports=async function verifyProjectionStream() {
  const original=TerrainWorkerHost.prototype.handle,packets=[],calls=new Map(),waiting=new Map()
  const scope={postMessage(packet) {
    packets.push(packet)
    if(packet.id===5&&packet.progress)scope.onmessage({data:{type:'cancel-imagery',id:5,rebase:true}})
    if(packet.id&&!packet.progress&&waiting.has(packet.id)) {
      const done=waiting.get(packet.id);waiting.delete(packet.id);done(packet)
    }
  }}
  TerrainWorkerHost.prototype.handle=async function(message) {
    const step=(calls.get(message.id)||0)+1;calls.set(message.id,step)
    if(message.id===1&&step===7)return {pending:true,progress:{stage:'measurement'}}
    if(message.id===1&&step===8)return {imageryPlan:{draws:[],quality:{planningComplete:true}}}
    const value={pending:true,continuation:true,progress:{stage:'projection',slices:step},
      preparationWork:{projectionStarts:message.id===1&&step>3?2:1}}
    if(message.id===4)value.inputWork={id:41,bytes:8}
    return value
  }
  const send=message=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{waiting.delete(message.id);reject(Error('Projection stream did not terminate'))},1000)
    waiting.set(message.id,packet=>{clearTimeout(timer);resolve(packet)})
    scope.onmessage({data:{type:'imagery',sequence:1,stream:true,...message}})
  })
  try {
    install(scope)
    const complete=await send({id:1})
    assert(complete.value.imageryPlan.quality.planningComplete)
    const first=packets.filter(p=>p.id===1)
    assert.strictEqual(calls.get(1),8,'Coalescing stopped or repeated real Worker continuations')
    assert.deepStrictEqual(first.filter(p=>p.value.progress&&p.value.progress.stage==='projection')
      .map(p=>p.value.preparationWork.projectionStarts),[1,2],
    'Worker emitted every CPU cursor or hid a new projection checkpoint')
    assert(first.some(p=>p.value.progress&&p.value.progress.stage==='measurement'),'Projection batching hid another stage')
    assert.strictEqual(first.filter(p=>!p.progress).length,1)
    const ordinary=await send({id:2,stream:false})
    assert(ordinary.value.pending&&!ordinary.progress,'An ordinary RPC response was suppressed')
    const receipted=await send({id:3,inputGrant:{id:31,bytes:8}})
    assert(receipted.value.pending&&receipted.value.inputReceipt&&!receipted.progress,
      'A projection cursor hid the actual allocation receipt')
    const quoted=await send({id:4})
    assert.deepStrictEqual(quoted.value.inputWork,{id:41,bytes:8})
    assert(!quoted.progress,'A projection cursor hid its required grant quote')
    const cancelled=await send({id:5})
    assert(cancelled.value.superseded&&!cancelled.progress,'A projection stream lost terminal cancellation')
    const count=packets.length
    await new Promise(resolve=>setTimeout(resolve,15))
    assert.strictEqual(packets.length,count,'An idle projection pump kept producing traffic')
    assert.strictEqual(waiting.size,0)
  } finally {
    TerrainWorkerHost.prototype.handle=original
    scope.onmessage=null
  }
  console.log('Worker projection streams: checkpoint progress, bounded continuation, other stages, quote/receipt, ordinary RPC, cancellation and idle stop passed')
}
if(require.main===module)module.exports().catch(error=>{console.error(error);process.exitCode=1})
