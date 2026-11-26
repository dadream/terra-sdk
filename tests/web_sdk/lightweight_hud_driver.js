void (async function () {
  const report = {schema:'terra.lightweight-hud.v1',status:'running',scope:'Real browser functional contract; programmatic input, not latency acceptance'}
  const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms))
  const check = (value,message) => {if(!value)throw Error(message)}
  async function until(predicate,deadline=5000) {
    const end=performance.now()+deadline
    while(performance.now()<end) {if(predicate())return;await sleep(50)}
    throw Error('HUD condition timed out')
  }
  let demo, originalState, originalProject
  try {
    await until(()=>{
      const demo=window.__terraProductDemo
      if(!demo)return false
      const status=demo.viewer.getStatus()
      return status.frame && status.renderer.draws.submitted>0
    },60000)
    demo=window.__terraProductDemo
    const viewer=demo.viewer, element=id=>document.getElementById(id)
    const status=viewer.getStatus(), full=viewer.getState()
    check(JSON.stringify(status.scene)===JSON.stringify(full.scene),'Compact status changed scene readiness semantics')
    check(!status.resourceMemory && !status.diagnostics && !status.renderer.performance,'Compact status retained diagnostic payloads')
    originalState=viewer.getState;originalProject=viewer.project
    let snapshots=0,projections=0
    viewer.getState=function(){++snapshots;return originalState.call(this)}
    viewer.project=function(value){++projections;return originalProject.call(this,value)}
    check(element('debug-panel').hidden,'HUD initially visible')
    await sleep(750)
    check(snapshots===0,'Hidden HUD collected full state')
    const view=viewer.camera.getView()
    viewer.camera.setView({...view,headingDegrees:55})
    await until(()=>element('compass-needle').style.transform.includes('-55'))
    check(element('center-position').textContent!=='—','Center status stopped with hidden HUD')
    check(snapshots===0,'Map UI fetched full diagnostics')
    element('debug-toggle').click();await sleep(600)
    check(snapshots>=3 && element('debug-panel').textContent.length>100,'Visible HUD did not collect diagnostics')
    element('debug-toggle').click()
    const closed=snapshots;await sleep(600)
    check(snapshots===closed,'Closing HUD retained diagnostics timer')
    element('debug-toggle').click();element('environment-toggle').click()
    const environment=snapshots;await sleep(600)
    check(element('debug-panel').hidden && snapshots===environment,'Environment panel left HUD polling')
    element('environment-close').click()
    viewer.pause();await sleep(400)
    projections=0;const pausedSnapshots=snapshots
    await sleep(750)
    check(projections===0,'Idle map status polled surface projections')
    check(snapshots===pausedSnapshots,'Paused hidden HUD polled full state')
    window.TerraSiteI18n.setLanguage('en',false)
    check(projections===0 && snapshots===pausedSnapshots,'Language change recomputed unchanged scale or hidden diagnostics')
    viewer.resume()
    check(JSON.stringify(viewer.getStatus().scene)===JSON.stringify(originalState.call(viewer).scene),'Resume status parity failed')
    report.status='passed';report.fullSnapshots=snapshots;report.hiddenIdleProjections=projections
  } catch(error) {report.status='failed';report.error=error.stack||String(error)}
  finally {
    if(demo) {
      if(originalState)demo.viewer.getState=originalState
      if(originalProject)demo.viewer.project=originalProject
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
    document.documentElement.dataset.terraEvidenceStatus=report.status
  }
})()
