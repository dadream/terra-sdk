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
    const reports = [], result = document.createElement('pre')
    result.id = 'navigation-evidence'; result.hidden = true
    document.body.appendChild(result)
    for (const name of ['roam', 'flight', 'oblique']) {
      document.getElementById('scenario-name').value = name
      const report = await demo.runScenario(name)
      reports.push(report)
      result.textContent = JSON.stringify({schema: 'terra.deployed-navigation-evidence.v1', reports})
      if (!report || report.blankSamples || report.missingSamples ||
          report.performance.runtime.frameCoordinator.submit.count < 4) throw new Error(name + ': deployed navigation coverage failed')
      if (!report.performance.runtime.fullUpdate.count || !report.terrainPublicationCount || !report.terrainMeshChangeCount) {
        throw new Error(name + ': terrain updates starved during deployed navigation')
      }
    }
    const settleStarted = performance.now(), settleDeadline = settleStarted + 10000
    const settleSamples = []
    let finalState, selectionCaughtUp = false
    do {
      await wait(100)
      finalState = demo.viewer.getState()
      const selection = finalState.terrainSelection
      selectionCaughtUp = finalState.renderer.quality.terrainSelectionCurrent &&
        selection.presentedViewRevision === selection.desiredViewRevision
      if (!settleSamples.length || performance.now() - settleStarted - settleSamples[settleSamples.length - 1].timeMs >= 500) {
        const runtime = demo.viewer.runtime
        settleSamples.push({timeMs: performance.now() - settleStarted, selection,
          handoff: finalState.renderer.transition.handoff,
          partitions: finalState.renderer.transition.partitions,
          textureReservations: finalState.renderer.textures.reservedBytes,
          resources: finalState.resources, error: finalState.error,
          refreshing: runtime.refreshing, refreshPending: runtime.refreshPending,
          candidateSequence: runtime.meshFrames.candidate && runtime.meshFrames.candidate.frame.sequence,
          workerPending: Array.from(runtime.abi.pending || [], ([id, job]) => ({id, type: job.type}))})
      }
    } while (!selectionCaughtUp && performance.now() < settleDeadline)
    result.textContent = JSON.stringify({schema: 'terra.deployed-navigation-evidence.v1', reports,
      finalSelection: finalState.terrainSelection, finalQuality: finalState.renderer.quality,
      settleDurationMs: performance.now() - settleStarted, settleSamples, finalState})
    if (!selectionCaughtUp) throw new Error('Stopped camera selection did not catch up')
    const panel = document.getElementById('scenario-controls')
    if (panel.hidden || document.getElementById('scenario-report').disabled) throw new Error('Scenario controls did not complete')
    demo.viewer.pause()
    document.documentElement.dataset.terraEvidenceStatus = 'passed'
  } catch (error) {
    document.documentElement.dataset.terraEvidenceStatus = 'failed'
    document.body.dataset.navigationError = error.message
    if (demo) {
      const runtime = demo.viewer.runtime, renderer = runtime && runtime.renderer
      const details = document.createElement('pre')
      details.id = 'navigation-failure'; details.hidden = true
      details.textContent = JSON.stringify({state: demo.viewer.getState(), runtime: runtime && {
        refreshing: runtime.refreshing, refreshPending: runtime.refreshPending,
        interactionActive: runtime.interactionActive, cameraPreviewDirty: runtime.cameraPreviewDirty,
        presentingSequence: runtime.presentingSequence,
        candidateSequence: runtime.meshFrames.candidate && runtime.meshFrames.candidate.frame.sequence,
        workerPending: Array.from(runtime.abi.pending || [], ([id, job]) => ({id, type: job.type})),
        rendererSequence: renderer.current && renderer.current.frame.sequence,
        displaySequence: renderer.displaySurface && renderer.displaySurface.current.frame.sequence,
        submittedSequence: renderer.submittedSequence,
        uploadQueue: renderer.uploadQueue.length
      }})
      document.body.appendChild(details)
    }
    if (demo) demo.viewer.pause()
  }
})()
