// Runs only when explicitly injected by the bounded evidence runner. The normal
// demo never starts automation or extra data traffic on its own.
void (async function () {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const deadline = performance.now() + 45000
  // Observe the test's existing traffic. Keep bounded numeric samples only;
  // source URLs may contain credentials and must never enter the evidence.
  const network = new Map()
  const observer = new PerformanceObserver(list => {
    list.getEntries().forEach(entry => {
      const path = new URL(entry.name, location.href).pathname
      const kind = path.includes('/imagery/') ? 'imagery' :
        path.includes('/terrain/') || path.includes('/datasets/') ? 'terrain' : 'other'
      if (!network.has(kind)) network.set(kind, {count: 0, transferBytes: 0,
        statusUnknown: 0, httpErrors: 0, samples: []})
      const bucket = network.get(kind)
      ++bucket.count
      bucket.transferBytes += entry.transferSize
      if (!entry.responseStatus) ++bucket.statusUnknown
      else if (entry.responseStatus >= 400) ++bucket.httpErrors
      const sample = {durationMs: entry.duration,
        requestToFirstByteMs: entry.responseStart > 0 ? entry.responseStart - entry.requestStart : null,
        queuedMs: entry.requestStart > 0 ? entry.requestStart - entry.startTime : null}
      if (bucket.samples.length < 2048) bucket.samples.push(sample)
      else bucket.samples[(bucket.count - 1) % 2048] = sample
    })
  })
  observer.observe({type: 'resource', buffered: true})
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
      result.textContent = JSON.stringify({schema: 'terra.deployed-navigation-evidence.v2', reports})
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
          gpuSubmission: finalState.renderer.transition.gpuSubmission,
          resourceMemory: finalState.resourceMemory,
          textureReservations: finalState.renderer.textures.reservedBytes,
          resources: finalState.resources, error: finalState.error,
          refreshing: runtime.refreshing, refreshPending: runtime.refreshPending,
          candidateSequence: runtime.meshFrames.candidate && runtime.meshFrames.candidate.frame.sequence,
          workerPending: Array.from(runtime.abi.pending || [], ([id, job]) => ({id, type: job.type}))})
      }
    } while (!selectionCaughtUp && performance.now() < settleDeadline)
    result.textContent = JSON.stringify({schema: 'terra.deployed-navigation-evidence.v2', reports,
      finalSelection: finalState.terrainSelection, finalQuality: finalState.renderer.quality,
      settleDurationMs: performance.now() - settleStarted, settleSamples, finalState})
    if (!selectionCaughtUp) throw new Error('Stopped camera selection did not catch up')
    const selectionDurationMs = performance.now() - settleStarted
    const convergenceStarted = performance.now(), convergenceDeadline = convergenceStarted + 20000
    const convergenceSamples = []
    let stableSamples = 0
    do {
      await wait(200)
      finalState = demo.viewer.getState()
      const runtime = demo.viewer.runtime, renderer = finalState.renderer
      const quality = renderer.quality, selection = finalState.terrainSelection
      const measured = Number.isFinite(quality.resolvedMaxPixelError)
      const admitted = quality.state === 'limited' && quality.limitationReasons.length > 0 &&
        measured && quality.resolvedMaxPixelError <= quality.feasiblePixelError * 1.001
      const converged = quality.covered && quality.quiescent && measured &&
        (quality.ready || admitted) && selection.presentedViewRevision === selection.desiredViewRevision &&
        !runtime.refreshing && !runtime.meshFrames.candidate && !finalState.error
      stableSamples = converged ? stableSamples + 1 : 0
      convergenceSamples.push({timeMs: performance.now() - convergenceStarted, selection, quality,
        textures: renderer.textures, handoff: renderer.transition.handoff,
        partitions: renderer.transition.partitions, resources: finalState.resources,
        gpuSubmission: renderer.transition.gpuSubmission,
        resourceMemory: finalState.resourceMemory,
        terrain: finalState.terrain, terrainProgress: finalState.terrainProgress,
        refreshing: runtime.refreshing, refreshPending: runtime.refreshPending,
        workerPending: Array.from(runtime.abi.pending || [], ([id, job]) => ({id, type: job.type}))})
      result.textContent = JSON.stringify({schema: 'terra.deployed-navigation-evidence.v2', reports,
        finalSelection: selection, finalQuality: quality, settleDurationMs: selectionDurationMs, settleSamples,
        convergenceDurationMs: performance.now() - convergenceStarted, convergenceSamples, finalState})
    } while (stableSamples < 2 && performance.now() < convergenceDeadline)
    if (stableSamples < 2) throw new Error('Stopped camera imagery did not converge')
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
  } finally {
    observer.disconnect()
    const summaries = {}
    const quantiles = values => {
      const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
      const at = p => sorted.length ? sorted[Math.ceil(sorted.length * p) - 1] : null
      return {count: sorted.length, p50: at(0.5), p95: at(0.95), max: at(1)}
    }
    network.forEach((bucket, kind) => {
      summaries[kind] = {count: bucket.count, transferBytes: bucket.transferBytes,
        statusUnknown: bucket.statusUnknown, httpErrors: bucket.httpErrors,
        retainedSamples: bucket.samples.length,
        durationMs: quantiles(bucket.samples.map(sample => sample.durationMs)),
        requestToFirstByteMs: quantiles(bucket.samples.map(sample => sample.requestToFirstByteMs)),
        queuedMs: quantiles(bucket.samples.map(sample => sample.queuedMs))}
    })
    const details = document.createElement('pre')
    details.id = 'navigation-network'; details.hidden = true
    details.textContent = JSON.stringify({scope: 'window resource timings, including buffered entries', summaries})
    document.body.appendChild(details)
  }
})()
