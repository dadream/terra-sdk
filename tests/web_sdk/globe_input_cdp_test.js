const assert=require('assert')
const run=require('./globe_input_cdp')

async function main() {
  let time=100000,complete,release=0,prepared=false
  const moves=[],receipts=[]
  await run({deadline:time+20000,now:()=>time,sleep:async ms=>{time+=ms},
    onReady:async()=>{prepared=true},
    evaluate:async expression=>{
      if(expression==='window.__terraInputProbe || null')return {ready:true,durationMs:8000,x:100,y:100,distance:576}
      complete=expression
    },
    call:async (method,event)=>{
      assert(prepared,'Trusted input started before diagnostic preparation')
      assert.strictEqual(method,'Input.dispatchMouseEvent')
      if(event.type==='mouseReleased')++release
      if(event.type!=='mouseMoved'||event.buttons!==2)return
      moves.push(event)
      // No motion receipt arrives until every input has been sent. Waiting
      // on each receipt would deadlock and stretch the declared trajectory.
      await new Promise(resolve=>{
        receipts.push(resolve)
        if(moves.length===248)receipts.splice(0).forEach(done=>done())
      })
    }})
  assert.strictEqual(moves.length,248)
  assert.strictEqual(time,108000)
  assert.strictEqual(moves[moves.length-1].timestamp,108)
  assert.strictEqual(moves[moves.length-1].x,100)
  assert.strictEqual(release,1)
  assert(complete.includes('"done":true'))
  assert(complete.includes('"sentDurationMs":8000'))

  release=0
  await assert.rejects(run({deadline:time+20000,now:()=>time,sleep:async ms=>{time+=ms},
    evaluate:async ()=>({ready:true,durationMs:8000,x:100,y:100,distance:576}),
    call:async (method,event)=>{
      if(event.type==='mouseReleased')++release
      if(event.type==='mouseMoved'&&event.buttons===2)throw Error('dispatch failed')
    }}),/dispatch failed/)
  assert.strictEqual(release,1,'Failed input retained the pressed button')
  await assert.rejects(run({deadline:time+20000,now:()=>time,
    evaluate:async()=>({ready:true,durationMs:8000,x:100,y:100,distance:576}),
    onReady:async()=>{throw Error('profile failed')},
    call:async()=>{throw Error('Input started after failed preparation')}}),/profile failed/)
  console.log('Trusted input keeps its declared cadence despite delayed receipts, preserves timestamps and releases failed gestures')
}
const watchdog=setTimeout(()=>{console.error('Trusted input test stalled');process.exit(1)},2000)
main().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>clearTimeout(watchdog))
