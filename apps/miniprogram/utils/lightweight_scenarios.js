(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory()
  else root.TerraLightweightScenarios = factory()
})(typeof self === 'undefined' ? this : self, function() {
  'use strict'
  const names = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6']
  const miniCeiling = 96 * 1024 * 1024
  const active = new WeakSet()
  const place = (longitudeDegrees, latitudeDegrees, rangeMeters, tiltDegrees) => ({
    schema: 'terra.view-state.v2', mode: 'globe', target: {longitudeDegrees, latitudeDegrees, heightMeters: 0},
    rangeMeters, tiltDegrees, headingDegrees: 0})

  // Fault injection belongs to the demo transport. A cancelled simulated
  // callContainer retains the physical promise through the 300 ms deadline.
  function faultControl(request, setTimer) {
    let enabled = false, sequence = 0, inFlight = 0, peak = 0, counts
    return {enable(value) {
        enabled = value
        sequence = 0
        peak = inFlight
        counts = {serverErrors: 0, gatewayErrors: 0, missingDetails: 0}
      }, stats: () => ({inFlight, peak, sequence, ...counts}),
      request(options) {
        if (!enabled || options.responseType !== 'arraybuffer') return request(options)
        const n = ++sequence, injected = counts
        peak = Math.max(peak, ++inFlight)
        const promise = new Promise(resolve => setTimer(resolve, 300)).then(() => {
          if (n % 5 === 1) {
            ++injected.serverErrors
            return {statusCode: 500, data: ''}
          }
          if (n % 5 === 2) {
            ++injected.gatewayErrors
            return {statusCode: 404, data: '{"error":{"code":"gateway_route_missing"}}'}
          }
          if (n % 5 === 3 && /detail|patches/.test(options.url)) {
            ++injected.missingDetails
            return {statusCode: 404, data: '{"error":{"code":"patch_not_found"}}'}
          }
          return request(options).promise
        }).finally(() => { --inFlight })
        return {promise, supportsPhysicalAbort: false, abort() {}}
      }}
  }
  function measurement(viewer, metrics = viewer.diagnostics.snapshot()) {
    const {profile, budget} = viewer.getStatus()
    const {peakCpuBytes, peakGpuBytes, peakPhysicalInFlight} = metrics.resources
    const {framebufferReservedBytes, devicePixelRatio, terrainPixelError} = budget
    const {count, p95Ms, maximumMs} = metrics.frameCoordinator.frame
    return {profile, devicePixelRatio, terrainPixelError, peakCpuBytes, peakGpuBytes,
      framebufferReservedBytes, maximumManagedBytes: peakCpuBytes + peakGpuBytes + framebufferReservedBytes,
      maximumPhysical: peakPhysicalInFlight, frameTiming: {count, p95Ms, maximumMs}}
  }

  // Capture only measurements. Device identity, observed process memory and
  // the reviewer's decision come from a separate hardware review receipt.
  async function finishCapture(viewer, {execution, webAssembly, terrainOrigin, imageryOrigin, scenarios, destroy}) {
    const records = {}
    for (const name of names) {
      if (!scenarios?.[name]) continue
      const {metrics, error, final, ...summary} = scenarios[name]
      records[name] = summary
    }
    const origin = value => /^https?:\/\/[a-z\d.:[\]-]+\/?$/i.test(value) ? value : null
    const capture = {schema: 'terra.lightweight-capture.v1', capturedAt: new Date().toISOString(),
      execution, webAssembly, terrainOrigin: origin(terrainOrigin), imageryOrigin: origin(imageryOrigin),
      scenarios: records, session: measurement(viewer)}
    await destroy()
    const {cpuBytes, gpuBytes, physicalInFlight, physicalDecodes, sources, coreDrained} =
      viewer.diagnostics.snapshot().resources
    capture.cleanup = {cpuBytes, gpuBytes, physicalInFlight, physicalDecodes, sources, coreDrained}
    return capture
  }
  async function run(viewer, name, host) {
    if (!names.includes(name) || active.has(viewer) || !host || !host.frame) throw Error('Invalid or concurrent terrain scenario')
    const start = viewer.camera.getView(), environment = viewer.environment.getAtmosphere(), began = host.now()
    const result = {schema: 'terra.lightweight-scenario.v1', scenario: name, input: host.input || 'portable packets', frames: 0, minimumDraws: null,
      maximumPhysical: 0, maximumManagedBytes: 0, status: 'running', profile: viewer.getStatus().profile}
    let handle, rejectFrame
    const abort = () => {
      if (handle !== undefined) host.cancelFrame(handle)
      handle = undefined
      if (rejectFrame) rejectFrame(Error('Navigation scenario cancelled'))
    }
    const frame = () => new Promise((resolve, reject) => {
      rejectFrame = reject
      if (host.signal && host.signal.aborted) { abort(); return }
      handle = host.frame(time => {
        handle = undefined; rejectFrame = null
        try {
          const state = viewer.getStatus(), draws = (state.renderer.draws || {}).submitted || 0
          ++result.frames; result.minimumDraws = result.minimumDraws === null ? draws : Math.min(result.minimumDraws, draws)
          if (host.now() - began > (host.timeoutMs || 90000)) throw Error('Navigation scenario deadline exceeded')
          resolve(time)
        } catch (error) { reject(error) }
      })
    })
    const set = (...args) => viewer.camera.setView(place(...args))
    async function wheel() {
      set(116.4074,39.9042,25000000,0)
      for (let i=0;i<60;++i) {
        const time = await frame(), delta = i < 40 ? -225 : 110
        if (host.wheel) host.wheel(delta)
        else viewer.interaction.wheel({timeMs: time, deltaPixels: delta, anchor: host.center()})
      }
    }
    async function flight() {
      set(116.4074,39.9042,25000000,0); await frame()
      viewer.camera.flyTo([2.3522,48.8566,0], {rangeMeters:5000, tiltDegrees:45, durationMs:host.flightMs || 1800})
      do { await frame() } while (viewer.camera.getMotionState().mode !== 'idle')
      const view = viewer.camera.getView()
      if (Math.abs(view.target.longitudeDegrees - 2.3522) > .001 ||
          Math.abs(view.target.latitudeDegrees - 48.8566) > .001) throw Error('Flight missed its destination')
      const deadline = host.now() + 30000
      while (!viewer.getSceneState().coverage.current) {
        if (host.now() >= deadline) throw Error('Destination surface was not presented')
        await frame()
      }
    }
    try {
      active.add(viewer)
      if (host.signal) host.signal.addEventListener('abort', abort)
      viewer.diagnostics.reset()
      if (name === 'S1' || name === 'S6') await wheel()
      if (name === 'S2' || name === 'S6') await flight()
      if (name === 'S3') {
        set(116.5623,40.74863,9567,76.3)
        for (let i=0;i<48;++i) { await frame(); viewer.camera.orbitBy({headingDegrees:3,tiltDegrees:0})
          viewer.camera.panBy({xPixels:i<24?3:-3,yPixels:1}) }
      }
      if (name === 'S4') {
        if (!host.fault) throw Error('This run needs the injectable terrain transport')
        host.fault.enable(true); set(116.5623,40.74863,9567,76)
        for (let i=0;i<60;++i) {
          await frame()
          // S3 may already have cached the first destination.
          if (i === 30 && !host.fault.stats().sequence) set(121.47,31.23,9567,76)
          if (i%10===0) viewer.retryFailed()
        }
        const deadline = host.now() + 2000
        while (host.now() < deadline && !host.fault.stats().serverErrors) await frame()
        result.network = host.fault.stats()
        if (!result.network.serverErrors) throw Error('S4 did not exercise a terrain request')
      }
      if (name === 'S5') {
        if (!host.secondSource || host.secondSource.id === viewer.getStatus().imageryId || !host.restoreContext)
          throw Error('S5 needs an alternate source and the context-loss extension')
        viewer.camera.flyTo([2.3522,48.8566,0], {durationMs:1800, rangeMeters:25000000})
        await frame(); viewer.imagery.setSource(host.secondSource)
        viewer.environment.setAtmosphere({enabled:true, sunEnabled:true, sunZenithDegrees:115})
        await host.restoreContext()
        for (let i=0;i<20;++i) await frame()
        for (;;) {
          const current = viewer.getStatus()
          if (current.error) throw Error('S5 failed to present the restored imagery')
          if (!current.contextLost && current.imageryId === host.secondSource.id && current.scene.coverage.available) break
          await frame()
        }
        result.contextRestored = true
        result.sourceSwitched = true
      }
      const metrics = viewer.diagnostics.snapshot()
      Object.assign(result, measurement(viewer, metrics))
      if (name === 'S6' && (result.profile !== 'mini' || !(result.devicePixelRatio > 0 && result.devicePixelRatio <= 1.75) ||
          result.terrainPixelError !== 1.8 || !(result.maximumManagedBytes > 0 && result.maximumManagedBytes <= miniCeiling)))
        throw Error('S6 requires the mini profile within the 96 MiB managed ceiling')
      result.final = viewer.getSceneState(); result.metrics = metrics
      result.elapsedMs = host.now() - began; result.status = 'completed'
      return result
    } catch (error) { result.error = error.message; result.status='failed'; error.report=result; throw error }
    finally {
      if (host.signal) host.signal.removeEventListener('abort',abort)
      if (name==='S4' && host.fault) host.fault.enable(false)
      if (handle!==undefined) host.cancelFrame(handle)
      active.delete(viewer)
      if (host.restore !== false) {
        viewer.camera.cancelAnimation()
        viewer.environment.setAtmosphere(environment)
        if (name==='S5' && host.firstSource) viewer.imagery.setSource(host.firstSource)
        viewer.camera.setView(start)
      }
    }
  }
  function controller() {
    const listeners = new Set(), signal = {aborted:false, addEventListener:(_,fn)=>listeners.add(fn), removeEventListener:(_,fn)=>listeners.delete(fn)}
    return {signal, abort() {signal.aborted=true; for(const fn of listeners)fn(); listeners.clear()}}
  }
  return {names, run, faultControl, controller, finishCapture}
})
