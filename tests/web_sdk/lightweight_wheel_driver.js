void (async function () {
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const report={schema:'terra.lightweight-wheel.v1',status:'running',sdkProductAccepted:false,
    scope:'Trusted input functional baseline; CPU submit telemetry is not physical presentation latency',
    inputs:[],starts:[],settles:[]}
  let demo,canvas,onWheel,onStart,onSettle,onCamera
  try {
    const deadline=performance.now()+60000
    while(!window.__terraProductDemo && performance.now()<deadline)await sleep(50)
    demo=window.__terraProductDemo
    if(!demo)throw Error('Product viewer unavailable')
    const viewer=demo.viewer
    viewer.camera.setView({schema:'terra.view-state.v2',mode:'globe',target:{longitudeDegrees:117.1235,
      latitudeDegrees:36.21228,heightMeters:248.36358933330303},rangeMeters:25512000,headingDegrees:0,tiltDegrees:0})
    while((!viewer.getState().frame || !viewer.getState().renderer.draws.submitted) && performance.now()<deadline)await sleep(100)
    if(performance.now()>=deadline)throw Error('Initial submitted terrain unavailable')
    await sleep(300)
    const initial=viewer.camera.getView(),now=()=>performance.now()
    report.configuration=viewer.getState().budget
    report.minimumRangeMeters=initial.rangeMeters
    canvas=document.getElementById('terra-canvas')
    onWheel=event=>report.inputs.push({at:now(),eventTime:event.timeStamp,trusted:event.isTrusted,delta:event.deltaY})
    onStart=()=>report.starts.push(now());onSettle=()=>report.settles.push(now())
    onCamera=()=>{report.minimumRangeMeters=Math.min(report.minimumRangeMeters,viewer.camera.getView().rangeMeters)}
    canvas.addEventListener('wheel',onWheel)
    viewer.on('interactionstart',onStart);viewer.on('camerasettle',onSettle)
    viewer.on('camerachange',onCamera)
    viewer.diagnostics.reset()
    const box=canvas.getBoundingClientRect()
    window.__terraWheelProbe={ready:true,done:false,x:box.left+box.width/2,y:box.top+box.height/2,
      delta:Math.log(570.5214914279856/initial.rangeMeters)/30/.001}
    while(!window.__terraWheelProbe.done && performance.now()<deadline)await sleep(50)
    if(!window.__terraWheelProbe.done)throw Error('Input delivery incomplete')
    await sleep(600)
    const gaps=report.inputs.slice(1).map((event,i)=>event.at-report.inputs[i].at)
    report.delivery=window.__terraWheelProbe.delivery
    report.maximumDeliveryGapMs=Math.max(0,...gaps)
    report.inputDeltaSum=report.inputs.reduce((sum,event)=>sum+event.delta,0)
    report.initialView=initial;report.finalView=viewer.camera.getView()
    report.finalScene=viewer.getSceneState()
    report.diagnostics=viewer.diagnostics.snapshot()
    // Chromium can coalesce adjacent native wheel inputs. Preserve both counts;
    // a coalesced event is not an untrusted synthetic JavaScript dispatch.
    report.receivedTrusted=report.delivery.sent===60 && report.inputs.length>0 && report.inputs.every(event=>event.trusted)
    report.wheelActivityContract=report.receivedTrusted && report.maximumDeliveryGapMs<140 &&
      report.starts.length===1 && report.settles.length===1 &&
      report.settles[0]-report.inputs[report.inputs.length-1].at>=120
    report.rangeRelativeError=Math.abs(report.finalView.rangeMeters/initial.rangeMeters-1)
    report.status='collected'
  } catch(error) {
    report.status='failed';report.error=error.stack||String(error)
    if(demo)report.failureState=demo.viewer.getState()
  }
  finally {
    if(canvas && onWheel)canvas.removeEventListener('wheel',onWheel)
    if(demo) {
      if(onStart)demo.viewer.off('interactionstart',onStart)
      if(onSettle)demo.viewer.off('camerasettle',onSettle)
      if(onCamera)demo.viewer.off('camerachange',onCamera)
      report.cleanupErrors=[]
      for(const dispose of [()=>demo.destroy(),()=>{if(!demo.viewer.destroyed)demo.viewer.destroy()},
        ()=>{if(!demo.viewer.runtime.destroyed)demo.viewer.runtime.destroy()}]) {
        try {dispose()}catch(error){report.cleanupErrors.push(error.stack||String(error))}
      }
      report.destroyed=demo.viewer.destroyed && demo.viewer.runtime.destroyed
      const end=performance.now()+4000,ledger=demo.viewer.runtime.resourceLedger
      while(ledger.stats().bytes && performance.now()<end)await sleep(16)
      report.managedBytesAfterDestroy=ledger.stats().bytes
      if(report.managedBytesAfterDestroy) {report.status='failed';report.error='Owned managed resources did not drain'}
      if(report.cleanupErrors.length) {report.status='failed';report.error='Cleanup failed; see cleanupErrors'}
    }
    const output=document.createElement('pre');output.id='lightweight-report';output.textContent=JSON.stringify(report);document.body.appendChild(output)
    document.documentElement.dataset.terraEvidenceStatus=report.status==='collected'?'passed':'failed'
  }
})()
