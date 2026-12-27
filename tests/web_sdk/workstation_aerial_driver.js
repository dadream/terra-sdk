'use strict'

// Loaded by run_chromium_evidence.js with a private, temporary profile.
// Export only counters, SDK state flags and allowlisted source ids.
const fs = require('fs')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const names = ['bing-aerial', 'esri-world-imagery', 'blue-marble', 'tianditu-img-c', 'tianditu-img-w', 'none']

function guard(limit, duration, perView, originalSources) {
  const original = window.fetch.bind(window)
  const probe = window.__terraAerialProbe = {total: 0, terrain: 0, images: 0, blocked: false,
    tileHeaders: 0, abortedBeforeHeaders: 0, repeated: 0, maximumZ: -1}
  const seen = new Set(), totalLimit = limit * (perView ? 5 : 1)
  let start = 0
  if (perView) window.__terraBeginView = () => { start = probe.total }
  const until = performance.now() + duration
  window.fetch = function (resource, options) {
    const url = new URL(typeof resource === 'string' ? resource : resource.url || resource, location.href)
    const image = /^\/(?:__local\/imagery|terra\/v1\/imagery\/aerial)\//.test(url.pathname)
    const terrain = !image && url.pathname.startsWith('/terra/v1/')
    const originalTile = !image && url.pathname.startsWith('/terra/v1/imagery/')
    const batch = (image || originalTile) && url.pathname.endsWith('/batch')
    // Count every tile in a stream, for all providers.
    const cost = batch ? options?.body?.byteLength / 12 : 1
    if (url.origin !== location.origin || originalTile && (!originalSources ||
        !/^\/terra\/v1\/imagery\/(?:tianditu\/img-[cw]|blue-marble)\/(?:\d+\/\d+\/\d+\.jpg|batch)$/.test(url.pathname)) ||
        ((image || terrain) && (!Number.isInteger(cost) || cost < 1 || performance.now() > until ||
          probe.total + cost > totalLimit || probe.total - start + cost > limit))) {
      probe.blocked = true
      return Promise.reject(Error('Workstation traffic limit'))
    }
    if (terrain || image) {
      probe.total += cost
      if (terrain && !originalTile) probe.terrain += cost
      else probe.images += cost
    }
    const response = original(resource, options)
    if (image) {
      if (batch) {
        const data = options.body
        for (let i = 0; i < cost; ++i) {
          const z = data.getUint32(12*i, true), x = data.getUint32(12*i+4, true), y = data.getUint32(12*i+8, true)
          probe.maximumZ = Math.max(probe.maximumZ, z)
          const key = url.pathname.slice(0,-5) + z + '/' + x + '/' + y
          if (seen.has(key)) ++probe.repeated
          seen.add(key)
        }
      }
      const tile = /^\/(?:__local\/imagery|terra\/v1\/imagery\/aerial)\/[a-z-]+\/(?:(\d+)\/\d+\/\d+|([0-3]+))$/.exec(url.pathname)
      if (tile) {
        probe.maximumZ = Math.max(probe.maximumZ, tile[2] ? tile[2].length : Number(tile[1]))
        if (seen.has(url.pathname)) ++probe.repeated
        seen.add(url.pathname)
        response.then(() => { ++probe.tileHeaders },
          error => { if (error.name === 'AbortError') ++probe.abortedBeforeHeaders })
      }
    }
    return response
  }
}

function readState() {
  const counts = window.__terraAerialProbe
  if (location.pathname !== '/demo/globe/') return null
  if (!counts) return {probe: false}
  const error = document.getElementById('error-banner')
  const viewer = window.__terraProductDemo?.viewer
  const failed = !!error && !error.hidden
  if (!viewer) return {counts, failed}
  const status = viewer.getStatus()
  const {scene} = status
  const label = document.getElementById('attribution')
  const rect = label.getBoundingClientRect()
  const visible = rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < innerWidth &&
    rect.bottom > 0 && rect.top < innerHeight && getComputedStyle(label).visibility === 'visible'
  const credit = status.imageryAttribution
  const id = name => ['bing-aerial', 'esri-world-imagery', 'blue-marble', 'tianditu-img-c', 'tianditu-img-w', 'none'].includes(name) ? name : 'other'
  const diagnostic = viewer.diagnostics.snapshot()
  const safeReasons = reason => ['image-failure', 'imagery-source-data', 'imagery-budget', 'imagery-coherence',
    'source-level', 'terrain-budget', 'geometry-anchor-limit', 'view', 'coverage', 'terrain-requests',
    'imagery-requests', 'terrain-work', 'imagery-work', 'handoff', 'frame-work', 'precision', 'gpu-completion'].includes(reason)
  const errorText = String(scene.error || status.resources?.reason || (!error?.hidden && error?.textContent) || '')
  const failureClass = !errorText ? null : /HTTP (\d+)|timed out|capacity|converge|budget|(?:decode|invalid) image/i
    .exec(errorText)?.[0] || 'other'
  return {counts, failed: failed || scene.status === 'failed' || scene.limitationReasons.includes('image-failure'),
    failureClass, canRetry: !!error && !error.hidden && document.getElementById('retry-imagery')?.hidden === false,
    terrainMet: scene.terrain.targetMet, imageryMet: scene.imagery.targetMet,
    imageryError: scene.imagery.errorPixels, imageryTarget: scene.imagery.targetPixels,
    levelMin: scene.imagery.coherence?.minimumLevel, levelMax: scene.imagery.coherence?.maximumLevel,
    retries: diagnostic.resources?.imageRetries,
    displayed: id(status.imageryId), requested: id(status.requestedImageryId), covered: scene.coverage.available,
    current: scene.coverage.current, ready: scene.ready, draws: status.renderer.draws.submitted,
    attributionVisible: visible && !!credit && label.textContent === credit &&
      credit === status.imageryAttributions?.join(' · '), attributionCount: status.imageryAttributions?.length,
    terrainOnly: status.imageryId === 'none' && !credit && !label.textContent.trim() &&
      diagnostic.resources.gpuTextureBytes === 0 && diagnostic.resources.gpuGeometryBytes > 0,
    credit: {visible, width: rect.width, height: rect.height, domChars: label.textContent.length,
      statusChars: credit?.length, textMatch: label.textContent === credit,
      listMatch: credit === status.imageryAttributions?.join(' · ')},
    resident: diagnostic.imagery?.resident, loading: diagnostic.imagery?.loading, target: diagnostic.imagery?.targetTiles,
    requests: diagnostic.resources?.physicalInFlight, queued: diagnostic.resources?.queued,
    authErrors: diagnostic.resources?.imageAuthErrors, serverErrors: diagnostic.resources?.imageServerErrors,
    wait: scene.waitingReasons.filter(safeReasons), limitations: scene.limitationReasons.filter(safeReasons)}
}

function select(name) {
  const chooser = document.getElementById('imagery-profile')
  if (!chooser || chooser.disabled) return false
  chooser.value = name
  if (chooser.value !== name) return false
  chooser.dispatchEvent(new Event('change', {bubbles: true}))
  return true
}

// Record only numeric checks. No satellite imagery, DOM snapshots or
// upstream addresses may be persisted by a real provider test.
function moveTo({longitude, latitude, range, tilt, flight}) {
  const camera = window.__terraProductDemo.viewer.camera
  if (flight) camera.flyTo([longitude, latitude], {
    path: 'direct', durationMs: 750, rangeMeters: range, tiltDegrees: tilt, headingDegrees: 0
  })
  else camera.setView({mode: 'globe', schema: 'terra.view-state.v2',
    target: {longitudeDegrees: longitude, latitudeDegrees: latitude, heightMeters: 0},
    rangeMeters: range, tiltDegrees: tilt, headingDegrees: 0})
  return true
}

function groundProof({longitude, latitude, tilt, range, flight}) {
  const {viewer} = window.__terraProductDemo
  const {scene, view} = viewer.getStatus()
  if (!scene.coverage.current || (flight && !scene.camera.arrived) || !view.target ||
      Math.abs(view.target.longitudeDegrees - longitude) > .01 ||
      Math.abs(view.target.latitudeDegrees - latitude) > .01 ||
      Math.abs(view.tiltDegrees - tilt) > .1 || Math.abs(view.rangeMeters / range - 1) > .03) return null
  const rect = document.getElementById('terra-canvas').getBoundingClientRect()
  const center = {x: rect.width / 2, y: rect.height / 2}
  const hit = viewer.pickGround(center)
  if (hit?.mode !== 'globe' || hit.source !== 'rendered-surface') return null
  const screen = viewer.project(hit.coordinate)
  const error = Math.hypot(screen.x - center.x, screen.y - center.y)
  const longitudeError = Math.abs((hit.longitudeDegrees - longitude + 540) % 360 - 180)
  if (!screen.visible || !(error <= 1) || longitudeError > .4 || Math.abs(hit.latitudeDegrees - latitude) > .4 ||
      !Number.isFinite(hit.heightMeters)) return null
  return {longitude: hit.longitudeDegrees, latitude: hit.latitudeDegrees, heightMeters: hit.heightMeters,
    tilt: view.tiltDegrees, revision: hit.revision, errorCssPx: error, status: hit.status,
    imageryError: scene.imagery.errorPixels, terrainMet: scene.terrain.targetMet, imageryMet: scene.imagery.targetMet}
}

async function shutdown() {
  const demo = window.__terraProductDemo
  if (!demo) return null
  await demo.destroy()
  const r = demo.viewer.diagnostics.snapshot().resources
  return {cpu: r.cpuBytes, gpu: r.gpuBytes, requests: r.physicalInFlight,
    decodes: r.physicalDecodes, sources: r.sources, core: r.coreDrained}
}

module.exports = async ({call, evaluate, deadline, browserPid, navigate}) => {
  const file = process.env.TERRA_AERIAL_REPORT
  const sequence = JSON.parse(process.env.TERRA_AERIAL_SEQUENCE)
  const limit = Number(process.env.TERRA_AERIAL_LIMIT)
  const synthetic = process.env.TERRA_SYNTHETIC_AERIAL === '1'
  const recover = synthetic && process.env.TERRA_SYNTHETIC_RECOVERY === '1'
  const requireReady = process.env.TERRA_AERIAL_READY === '1'
  const tour = process.env.TERRA_AERIAL_TOUR === '1'
  const perView = process.env.TERRA_AERIAL_PER_VIEW === '1'
  const originalSources = sequence.includes('blue-marble') && sequence.includes('tianditu-img-c')
  const touch = synthetic && process.env.TERRA_SYNTHETIC_TOUCH === '1'
  const port = Number(process.env.TERRA_AERIAL_PORT)
  if (!sequence.length || sequence.some(id => !names.includes(id)) || !Number.isInteger(port) ||
      perView && (!tour || !requireReady || sequence.length !== 1) ||
      port < 1 || port > 65535 || !Number.isInteger(limit) || limit < 1 || limit > 512)
    throw Error('Invalid workstation test configuration')
  const report = {browserPid, steps: [], passed: false, cleanup: null}
  const save = () => fs.writeFileSync(file, JSON.stringify(report))
  save()
  let script, action = 'navigation'
  const stop = deadline - 15000
  try {
    const duration = stop - Date.now()
    if (!navigate) await call('Page.enable', {})
    if (touch) {
      await call('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 2})
      await call('Emulation.setDeviceMetricsOverride', {mobile: true, width: 640, height: 416, deviceScaleFactor: 1.25})
    }
    const source = '(' + guard.toString() + ')(' + [limit, duration, perView, originalSources].join(',') + ')'
    const url = 'http://127.0.0.1:' + port + '/demo/globe/?imagery=' + sequence[0] +
      (touch ? '&profile=mobile&embed=1' : '')
    if (navigate) await navigate(url, source)
    else {
      script = await call('Page.addScriptToEvaluateOnNewDocument', {source})
      await call('Page.navigate', {url})
    }
    for (let i = 0; i < sequence.length; ++i) {
      const name = sequence[i]
      action = 'selection'
      if (i && !await evaluate('(' + select.toString() + ')(' + JSON.stringify(name) + ')'))
        throw Error()
      let consecutive = 0, oldFrames = 0, pendingOldFrames = 0, firstCoverageMs
      const start = Date.now(), end = Math.min(stop, start + (requireReady ? 60000 : 35000))
      action = 'coverage'
      while (Date.now() < end) {
        await sleep(120)
        let state
        try { state = await evaluate('(' + readState.toString() + ')()') }
        catch (error) {
          if (i === 0 && /execution context/i.test(error.message)) continue
          throw error
        }
        if (!state) continue
        report.lastState = state
        if (state.probe === false) { action = 'probe-injection'; throw Error() }
        if (state.counts.blocked) { action = 'traffic-limit'; throw Error() }
        if (state.failed) {
          if (recover && !i && !report.retry && state.limitations?.includes('image-failure')) {
            if (!state.canRetry) continue
            report.retry = {failureClass: state.failureClass, counts: state.counts}
            await evaluate("document.getElementById('retry-imagery').click()")
            await sleep(300)
            continue
          }
          action = 'viewer-error'
          throw Error()
        }
        if (i && (!state.covered || ![name, sequence[i - 1]].includes(state.displayed))) {
          action = 'lost-coverage'; throw Error()
        }
        if (i && state.displayed === sequence[i - 1]) {
          if (state.displayed !== 'none' && !state.attributionVisible) { action = 'lost-attribution'; throw Error() }
          ++oldFrames
          if (state.requested === name) ++pendingOldFrames
        }
        const visible = state.displayed === name && state.requested === name && state.covered && state.current &&
          state.draws > 0 && (name === 'none' ? state.terrainOnly : state.attributionVisible && state.resident > 0)
        if (visible && firstCoverageMs === undefined) firstCoverageMs = Date.now() - start
        const showing = visible && (!(synthetic || requireReady) || state.ready)
        consecutive = showing ? consecutive + 1 : 0
        if (consecutive >= 2) {
          if (synthetic && i && !pendingOldFrames) { action = 'missing-source-handoff'; throw Error() }
          report.steps.push({...state, firstCoverageMs, oldFrames, pendingOldFrames, elapsedMs: Date.now() - start})
          save()
          break
        }
      }
      if (report.steps.length <= i) {
        const state = report.lastState
        action = !state ? 'navigation' : !state.displayed ? 'initialization' :
          state.requested !== name || state.displayed !== name ? 'source-mismatch' :
          !state.covered || !state.draws ? 'coverage' : !state.resident ? 'residency' :
          !state.attributionVisible ? 'attribution' : 'precision'
        throw Error()
      }
    }
    if (tour) {
      report.tour = []
      const poses = [
        {id: 'beijing', longitude: 116.4, latitude: 39.9, range: 2100000, tilt: 0},
        {id: 'taian', longitude: 117.1, latitude: 36.25, range: 150000, tilt: 0, flight: true},
        {id: 'horizon', longitude: 117.1, latitude: 36.25, range: 150000, tilt: 68},
        {id: 'dateline', longitude: 179.85, latitude: 15, range: 4200000, tilt: 0}
      ]
      for (const pose of poses) {
        action = pose.id
        const start = Date.now(), end = Math.min(stop, start + (perView ? 60000 : 30000))
        if (perView) await evaluate('(window.__terraBeginView(), true)')
        await evaluate('(' + moveTo.toString() + ')(' + JSON.stringify(pose) + ')')
        let arrived = false
        while (Date.now() < end) {
          await sleep(150)
          const state = report.lastState = await evaluate('(' + readState.toString() + ')()')
          if (state.counts.blocked) { action = 'traffic-limit'; throw Error() }
          if (state.failed || !state.covered || !state.attributionVisible || state.displayed !== sequence[0] ||
              state.requested !== sequence[0]) throw Error()
          if (Date.now() - start < 500 || !state.current || (requireReady && !state.ready)) continue
          const pick = await evaluate('(' + groundProof.toString() + ')(' + JSON.stringify(pose) + ')')
          if (!pick) continue
          report.tour.push({...state, pose: pose.id, elapsedMs: Date.now() - start, pick})
          save()
          arrived = true
          break
        }
        if (!arrived) throw Error()
      }
    }
    if (touch) {
      action = 'touch'
      report.touch = {emulated: true}
      await require('./mobile_touch_driver')({call, evaluate, report: report.touch})
    }
    if (recover && report.retry?.failureClass !== 'HTTP 503') { action = 'missing-recovery'; throw Error() }
    report.passed = true
  } catch {
    report.failure = action
  } finally {
    if (script) {
      try { await call('Page.removeScriptToEvaluateOnNewDocument', {identifier: script.identifier}) }
      catch { report.passed = false }
    }
    try {
      const result = report.cleanup = await evaluate('(' + shutdown.toString() + ')()')
      if (!result || result.core !== true ||
          [result.cpu, result.gpu, result.requests, result.decodes, result.sources].some(value => value !== 0))
        report.passed = false
    } catch { report.passed = false }
    save()
    await evaluate("document.documentElement.dataset.terraStatus = '" + (report.passed ? 'passed' : 'failed') + "'")
  }
}
