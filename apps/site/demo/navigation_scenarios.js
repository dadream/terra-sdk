(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory()
  else root.TerraNavigationScenarios = factory()
})(typeof self === 'undefined' ? this : self, function () {
  'use strict'
  const active = new WeakSet()
  const names = ['flight', 'oblique', 'roam']

  async function run(viewer, name, options) {
    const value = options || {}
    if (!names.includes(name)) throw new Error('Unknown navigation scenario: ' + name)
    if (active.has(viewer)) throw new Error('A navigation scenario is already running')
    if (viewer.camera.getView().mode !== 'globe') throw new Error('Navigation scenarios require globe mode')
    const duration = value.durationMs === undefined ? 8000 : value.durationMs
    if (!Number.isFinite(duration) || duration < 500 || duration > 60000) throw new Error('Scenario duration must be 500..60000ms')
    const now = value.now || (() => performance.now())
    const requestFrame = value.requestFrame || (callback => requestAnimationFrame(callback))
    const cancelFrame = value.cancelFrame || (id => cancelAnimationFrame(id))
    const original = viewer.camera.getView(), initial = viewer.getState()
    const radius = initial.radiusMeters
    const signal = value.signal
    if (signal && signal.aborted) throw new Error('Navigation scenario cancelled')
    active.add(viewer)
    let frame = null, timeout = null, abort = null
    const report = { schema: 'terra.navigation-evidence.v2', scenario: name,
      datasetId: initial.datasetId, imageryId: initial.imageryId,
      viewport: initial.budget, durationMs: 0, samples: [], blankSamples: 0,
      missingSamples: 0, maximumWasmBytes: 0, maximumTextureBytes: 0,
      maximumTextureReservedBytes: 0, maximumTextureAccountedBytes: 0, maximumHandoffWaitMs: 0,
      targetMetSamples: 0, limitedSamples: 0,
      terrainPublicationCount: 0, terrainMeshChangeCount: 0,
      // This baseline deliberately records the currently supported orbit view.
      // It must not be presented as acceptance of a pedestrian-height camera.
      cameraModel: 'orbit', requestedDurationMs: duration }
    const base = { schema: 'terra.view-state.v2', mode: 'globe',
      target: { longitudeDegrees: 116.5623, latitudeDegrees: 40.74863, heightMeters: 0 },
      rangeMeters: radius * (name === 'flight' ? 0.08 : 0.0015),
      headingDegrees: 14.5, tiltDegrees: name === 'oblique' ? 76.3 : 30 }
    let presentedSequence = initial.terrainSelection && initial.terrainSelection.presentedSequence
    let modelRevision = initial.terrainSelection && initial.terrainSelection.presentedModelRevision
    const sample = elapsed => {
      const state = viewer.getState(), renderer = state.renderer || {}, quality = renderer.quality || {}
      const textures = renderer.textures || {}, drawn = renderer.draws && renderer.draws.submitted || 0
      const selection = state.terrainSelection || {}
      const handoff = renderer.transition && renderer.transition.handoff
      if (selection.presentedSequence !== undefined && selection.presentedSequence !== presentedSequence) {
        ++report.terrainPublicationCount; presentedSequence = selection.presentedSequence
      }
      if (selection.presentedModelRevision !== undefined && selection.presentedModelRevision !== modelRevision) {
        ++report.terrainMeshChangeCount; modelRevision = selection.presentedModelRevision
      }
      if (!drawn) ++report.blankSamples
      if (quality.missingCount > 0) ++report.missingSamples
      if (quality.targetMet) ++report.targetMetSamples
      if (quality.limitedByBudget) ++report.limitedSamples
      report.maximumWasmBytes = Math.max(report.maximumWasmBytes, state.performance && state.performance.wasmMemoryBytes || 0)
      report.maximumTextureBytes = Math.max(report.maximumTextureBytes, textures.bytes || 0)
      report.maximumTextureReservedBytes = Math.max(report.maximumTextureReservedBytes, textures.reservedBytes || 0)
      report.maximumTextureAccountedBytes = Math.max(report.maximumTextureAccountedBytes,
        (textures.bytes || 0) + (textures.reservedBytes || 0))
      report.maximumHandoffWaitMs = Math.max(report.maximumHandoffWaitMs, handoff && handoff.waitMs || 0)
      report.samples.push({ timeMs: elapsed, view: state.view, draws: drawn,
        errorPx: Number.isFinite(quality.resolvedMaxPixelError) ? quality.resolvedMaxPixelError : null,
        state: quality.state, active: textures.active, queued: textures.queued,
        terrainSelection: selection, terrainProgress: state.terrainProgress,
        terrainRecords: state.frame && state.frame.loadedRecordCount,
        handoff, partitions: renderer.transition && renderer.transition.partitions,
        localReplacement: renderer.transition && renderer.transition.localReplacement,
        gpuSubmission: renderer.transition && renderer.transition.gpuSubmission,
        resourceMemory: state.resourceMemory,
        measurementHistory: state.performance && state.performance.workerMeasurementHistory,
        textureReservedBytes: textures.reservedBytes || 0,
        missing: quality.missingCount, transitioning: quality.transitioningCells,
        eyeHeightMeters: state.cameraGround && state.cameraGround.eyeHeightMeters })
    }
    try {
      viewer.camera.cancelAnimation()
      viewer.diagnostics.reset()
      viewer.camera.setView(base)
      if (name === 'flight') viewer.camera.flyTo([2.35, 48.86, 0], {
        path: 'staged', durationMs: duration * 0.8, rangeMeters: radius * 0.015, tiltDegrees: 45 })
      if (name === 'oblique') viewer.camera.startOrbit([116.5623, 40.74863, 0], {
        rangeMeters: base.rangeMeters, tiltDegrees: 76.3, speedDegreesPerSecond: 18 })
      const started = now()
      let lastSample = -Infinity
      await new Promise((resolve, reject) => {
        abort = () => reject(new Error('Navigation scenario cancelled'))
        if (signal) signal.addEventListener('abort', abort, { once: true })
        timeout = setTimeout(() => reject(new Error('Navigation scenario display clock stalled')), duration + 10000)
        const step = () => {
          frame = null
          try {
            const elapsed = now() - started, progress = Math.min(1, elapsed / duration)
            if (name === 'roam') viewer.camera.setView(Object.assign({}, base, {
              target: { longitudeDegrees: 116.5623 + Math.sin(progress * Math.PI * 2) * 0.5,
                latitudeDegrees: 40.74863 + Math.sin(progress * Math.PI) * 0.3, heightMeters: 0 },
              rangeMeters: 12000 * Math.pow(32, Math.sin(progress * Math.PI)),
              headingDegrees: 14.5 + 40 * Math.sin(progress * Math.PI * 2),
              tiltDegrees: 30 + 20 * Math.sin(progress * Math.PI) }))
            if (elapsed - lastSample >= Math.max(100, duration / 200)) {
              sample(elapsed); lastSample = elapsed
            }
            if (progress >= 1) { report.durationMs = elapsed; resolve(); return }
            frame = requestFrame(step)
          } catch (error) { reject(error) }
        }
        frame = requestFrame(step)
      })
      report.performance = viewer.diagnostics.snapshot()
      report.finalView = viewer.camera.getView()
      return report
    } finally {
      if (frame !== null) cancelFrame(frame)
      clearTimeout(timeout)
      if (signal && abort) signal.removeEventListener('abort', abort)
      viewer.camera.cancelAnimation()
      active.delete(viewer)
      if (value.restore !== false && !(signal && signal.aborted)) viewer.camera.setView(original)
    }
  }
  return { names, run }
})
