// Send a fixed 60-frame input schedule independently of protocol acknowledgments.
// The page separately records delivery time, trust, gaps and SDK settle events.
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))

async function dispatchWheels(call, probe, delta) {
  const pending=[],start=Date.now()
  let maximumAckMs=0,failure
  for(let frame=0;frame<60;++frame) {
    if(failure)break
    const wait=start+frame*1000/60-Date.now()
    if(wait>0)await sleep(wait)
    const sentAt=Date.now()
    pending.push(call('Input.dispatchMouseEvent',{type:'mouseWheel',x:probe.x,y:probe.y,
      deltaX:0,deltaY:delta(frame),timestamp:sentAt/1000}).then(()=>{
      maximumAckMs=Math.max(maximumAckMs,Date.now()-sentAt)
    },error=>{if(!failure)failure=error}))
  }
  const sentDurationMs=Date.now()-start
  await Promise.all(pending)
  if(failure)throw failure
  return {sent:pending.length,sentDurationMs,acknowledgedDurationMs:Date.now()-start,maximumAckMs}
}

module.exports = async function ({call, evaluate, deadline}) {
  let probe
  while(Date.now()<deadline) {
    probe=await evaluate('window.__terraWheelProbe || null')
    if(probe && probe.ready)break
    if(await evaluate('document.documentElement.dataset.terraEvidenceStatus === "failed"'))
      throw Error('Wheel preparation failed; see page report')
    await sleep(50)
  }
  if(!probe || !probe.ready || Date.now()+2000>deadline)throw Error('Wheel preparation timed out')
  const delivery=await dispatchWheels(call,probe,frame=>frame<30?probe.delta:-probe.delta)
  await evaluate('Object.assign(window.__terraWheelProbe,'+JSON.stringify({done:true,delivery})+')')
}
module.exports.dispatchWheels=dispatchWheels
