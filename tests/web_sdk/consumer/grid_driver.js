void (async () => {
  const report = {status:'failed', cases:[]}
  let map
  try {
    map = await mapReady
    const {viewer} = map
    const until = performance.now() + 25000
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame)
      const state = viewer.getStatus()
      if (state.scene.error) throw Error(state.scene.error)
      if (!state.scene.settled || !state.scene.coverage.current || state.imageryId !== 'grid') continue
      const hit = viewer.pickGround({x:state.viewport.width / 2, y:state.viewport.height / 2})
      if (!hit || state.imageryAttribution !== 'Terra · XYZ') throw Error('Missing grid sample or attribution')
      report.cases.push({host:'example', mode:'worker', hit})
      report.status = 'passed'
      break
    }
    if (!report.cases.length) throw Error('Grid timeout ' + JSON.stringify(viewer.getSceneState()))
  } catch (error) {
    report.error = error.stack || String(error)
  } finally {
    if (map) {
      await map.destroy()
      if (!map.viewer.diagnostics.snapshot().resources.coreDrained) report.status = 'failed'
    }
    const element = document.createElement('pre')
    element.id = 'report'
    element.textContent = JSON.stringify(report)
    document.body.appendChild(element)
    document.documentElement.dataset.terraEvidenceStatus = report.status
  }
})()
