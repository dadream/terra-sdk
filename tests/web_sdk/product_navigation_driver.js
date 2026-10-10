// Runs only when explicitly injected by the bounded evidence runner. The normal
// demo never starts automation or extra data traffic on its own.
void (async function () {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const deadline = performance.now() + 45000
  let demo
  try {
    while (performance.now() < deadline) {
      demo = window.__terraProductDemo
      if (demo && demo.viewer.getState().renderer.draws.submitted > 0) break
      await wait(100)
    }
    if (!demo || !demo.viewer.getState().renderer.draws.submitted) throw new Error('Deployed demo did not render')
    document.getElementById('debug-toggle').click()
    document.getElementById('scenario-name').value = 'roam'
    const report = await demo.runScenario('roam')
    if (!report || report.blankSamples || report.missingSamples ||
        report.performance.runtime.frameCoordinator.submit.count < 4) throw new Error('Deployed navigation coverage failed')
    await wait(500)
    const panel = document.getElementById('scenario-controls')
    if (panel.hidden || document.getElementById('scenario-report').disabled) throw new Error('Scenario controls did not complete')
    const result = document.createElement('pre')
    result.id = 'navigation-evidence'; result.hidden = true
    result.textContent = JSON.stringify(report)
    document.body.appendChild(result)
    demo.viewer.pause()
    document.documentElement.dataset.terraEvidenceStatus = 'passed'
  } catch (error) {
    document.documentElement.dataset.terraEvidenceStatus = 'failed'
    document.body.dataset.navigationError = error.message
    if (demo) demo.viewer.pause()
  }
})()
