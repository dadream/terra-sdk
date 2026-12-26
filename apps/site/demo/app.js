(function () {
  'use strict'

  const sdk = window.TerraWebSdk
  const i18n = window.TerraSiteI18n
  const viewerStatus = window.TerraViewerStatus
  const canvas = document.getElementById('terra-canvas')
  const mode = document.body.dataset.mode
  const isGlobe = mode === 'globe'
  const parameters = new URLSearchParams(window.location.search)
  const embedded = parameters.get('embed') === '1'
  const publicHttp = window.location.protocol === 'http:' &&
    !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(window.location.hostname)
  const sdkOrigin = publicHttp ? 'http://127.0.0.1' : window.location.origin
  const elements = {
    mode: document.getElementById('mode-label'),
    workspaceTitle: document.getElementById('workspace-title'),
    workspaceToggle: document.getElementById('workspace-toggle'),
    workspaceContent: document.getElementById('workspace-content'),
    flightDestination: document.getElementById('flight-destination'),
    flightStart: document.getElementById('flight-start'),
    flightStop: document.getElementById('flight-stop'),
    flightStatus: document.getElementById('flight-status'),
    flightPercent: document.getElementById('flight-percent'),
    flightProgress: document.getElementById('flight-progress'),
    flightPhases: document.getElementById('flight-phases'),
    compass: document.getElementById('compass-needle'),
    viewMode: document.getElementById('view-mode-label'),
    cameraHeightLabel: document.getElementById('camera-height-label'),
    cameraHeight: document.getElementById('camera-height'),
    centerLabel: document.getElementById('center-label'),
    center: document.getElementById('center-position'),
    groundHeight: document.getElementById('ground-height'),
    groundPick: document.getElementById('ground-pick'),
    scaleReadout: document.getElementById('scale-readout'),
    scaleLabel: document.getElementById('scale-label'),
    scaleRule: document.getElementById('scale-rule'),
    runtime: document.getElementById('runtime-status'),
    frame: document.getElementById('frame-status'),
    attribution: document.getElementById('attribution'),
    debug: document.getElementById('debug-panel'),
    debugText: document.getElementById('debug-text'),
    debugCopy: document.getElementById('debug-copy'),
    debugPause: document.getElementById('debug-pause'),
    debugCopyStatus: document.getElementById('debug-copy-status'),
    sceneReadiness: document.getElementById('scene-readiness'),
    scenarioControls: document.getElementById('scenario-controls'),
    scenarioName: document.getElementById('scenario-name'),
    scenarioRun: document.getElementById('scenario-run'),
    scenarioStop: document.getElementById('scenario-stop'),
    scenarioReport: document.getElementById('scenario-report'),
    scenarioStatus: document.getElementById('scenario-status'),
    error: document.getElementById('error-banner'),
    errorMessage: document.getElementById('error-message'),
    retryImagery: document.getElementById('retry-imagery'),
    imagery: document.getElementById('imagery-profile'),
    reset: document.getElementById('reset-view'),
    debugToggle: document.getElementById('debug-toggle'),
    environmentToggle: document.getElementById('environment-toggle'),
    environmentPanel: document.getElementById('environment-panel'),
    environmentClose: document.getElementById('environment-close'),
    atmosphereEnabled: document.getElementById('atmosphere-enabled'),
    sunEnabled: document.getElementById('sun-enabled'),
    fogEnabled: document.getElementById('fog-enabled'),
    observeSun: document.getElementById('observe-sun'),
    sunAzimuth: document.getElementById('sun-azimuth'),
    sunAzimuthValue: document.getElementById('sun-azimuth-value'),
    sunZenith: document.getElementById('sun-zenith'),
    sunZenithValue: document.getElementById('sun-zenith-value'),
    turbidity: document.getElementById('atmosphere-turbidity'),
    turbidityValue: document.getElementById('atmosphere-turbidity-value'),
    exposure: document.getElementById('atmosphere-exposure'),
    exposureValue: document.getElementById('atmosphere-exposure-value'),
    fogDensity: document.getElementById('fog-density'),
    fogDensityValue: document.getElementById('fog-density-value'),
    move: document.getElementById('mode-move'),
    look: document.getElementById('mode-look')
  }
  const state = {
    viewer: null,
    lifetime: new AbortController(),
    interactionMode: 'move',
    debugVisible: false,
    debugPaused: false,
    debugCopying: false,
    debugCopyResult: null,
    flightTracking: false,
    flightPhase: 'ready',
    flightProgress: 0,
    statusObserver: null,
    scaleSignature: null,
    scale: null,
    environmentFrame: null,
    resizeObserver: null,
    destroyed: false
  }
  if (!sdk || !viewerStatus || !i18n) {
    document.documentElement.dataset.terraStatus = 'failed'
    elements.runtime.textContent = i18n ? text('demo.status.failed') : '失败'
    elements.errorMessage.textContent = i18n ? text('demo.error.assets') : '未能加载地图组件，请刷新页面重试。'
    elements.error.hidden = false
    return
  }
  const debugReadout = viewerStatus.preserveText([elements.debugText])
  const liveReadouts = viewerStatus.preserveText([
    document.querySelector('.status-bar'), document.querySelector('.runtime-badge'),
    elements.frame, elements.flightStatus.parentElement, elements.sceneReadiness,
    elements.scenarioStatus, elements.error
  ])

  const destinations = {
    paris: { coordinate: [2.2945, 48.8584, 0], label: 'paris' },
    beijing: { coordinate: [116.5623, 40.7486, 0], label: 'beijing' },
    suzhou: { coordinate: [120.6321, 31.3240, 0], label: 'suzhou' },
    singapore: { coordinate: [103.8607, 1.2834, 0], label: 'singapore' },
    'new-york': { coordinate: [-73.9857, 40.7484, 0], label: 'newYork' }
  }

  function text(key) {
    return i18n ? i18n.t(key) : key
  }

  function updateStaticLabels() {
    if (!elements.groundPick.hidden) renderPickedGround()
    if (state.scenarioPhase) liveReadouts.write(elements.scenarioStatus, text('demo.scenario.' + state.scenarioPhase))
    elements.workspaceTitle.textContent = text(isGlobe ? 'demo.workspace' : 'demo.workspace.planar')
    elements.mode.textContent = isGlobe
      ? text('demo.globe') : text('demo.planar')
    liveReadouts.write(elements.cameraHeightLabel, text(isGlobe ? 'demo.cameraHeight' : 'demo.cameraRange'))
    const resetLabel = text(isGlobe ? 'demo.globe' : 'demo.reset')
    elements.reset.textContent = resetLabel
    elements.reset.title = resetLabel
    elements.reset.setAttribute('aria-label', resetLabel)
    if (!state.viewer) {
      liveReadouts.write(elements.runtime, document.documentElement.dataset.terraStatus === 'failed'
        ? text('demo.status.failed') : text('demo.status.initializing'))
      liveReadouts.write(elements.frame, `${text('demo.frame')} -`)
    }
    updateDebugControls()
  }

  document.body.dataset.embed = embedded ? 'true' : 'false'
  updateStaticLabels()
  window.addEventListener('terra-language-change', () => {
    updateStaticLabels()
    if (state.statusObserver) state.statusObserver.refresh()
    else renderFlight()
  }, {signal: state.lifetime.signal})

  function installCanvasAdapter() {
    canvas.createImage = () => {
      const image = new Image()
      image.decoding = 'async'
      if (publicHttp) {
        const descriptor = Object.getOwnPropertyDescriptor(
          window.HTMLImageElement.prototype, 'src')
        if (!descriptor || typeof descriptor.get !== 'function' ||
            typeof descriptor.set !== 'function') {
          throw new Error('Browser image URL adapter is unavailable')
        }
        Object.defineProperty(image, 'src', {
          configurable: true,
          enumerable: descriptor.enumerable,
          get() { return descriptor.get.call(image) },
          set(value) {
            descriptor.set.call(image, rewriteLoopbackUrl(value))
          }
        })
      }
      return image
    }
  }

  function rewriteLoopbackUrl(value) {
    if (!publicHttp) return value
    const parsed = new URL(value, window.location.href)
    if (parsed.origin === sdkOrigin) {
      return `${parsed.pathname}${parsed.search}`
    }
    return value
  }

  function browserRequest(options) {
    // A simulated S4 request may reach this adapter after its delay expires.
    if (state.destroyed) throw new DOMException('Viewer closed', 'AbortError')
    const task = sdk.transport.browserRequest(Object.assign({}, options,
      {url: rewriteLoopbackUrl(options.url)}))
    if (!options.responseType || options.url.endsWith('/bootstrap.bin')) state.manifestRequest = task
    return task
  }

  const localNames = new Map([['bing-aerial', 'Bing Aerial'], ['esri-world-imagery', 'Esri World Imagery']])
  const providers = document.querySelector('meta[name="terra-local-imagery"]')
  const enabled = new Set(providers?.content.split(','))
  const aerialRoot = providers?.dataset.root === '/terra/v1/imagery/aerial/'
    ? providers.dataset.root : '/__local/imagery/'
  const localProfiles = new Map()
  let imageryRevision = 0

  function imageryProfile(name) {
    if (!isGlobe) {
      return sdk.imagery.resolvePlanarImageryProfile(sdkOrigin)
    }
    if (localNames.has(name)) {
      if (!localProfiles.has(name)) throw Error(localNames.get(name) + ' unavailable')
      return localProfiles.get(name)
    }
    const supported = name === 'tianditu-img-c'
      ? 'tianditu-img-c' : 'blue-marble'
    return sdk.imagery.resolveImageryProfile(
      supported, '', supported, sdkOrigin)
  }

  async function loadImagery(name) {
    state.imageryRequest?.abort()
    if (!isGlobe || !localNames.has(name)) return imageryProfile(name)
    if (!enabled.has(name)) throw Error(localNames.get(name) + ' unavailable')
    const request = new AbortController()
    state.imageryRequest = request
    const timeout = setTimeout(() => request.abort(), 15000)
    try {
      const result = await fetch(aerialRoot + name, {signal: request.signal, cache: 'no-store'})
      if (!result.ok) throw Error(localNames.get(name) + ' HTTP ' + result.status)
      const {kind, options} = await result.json()
      if (options?.id !== name) throw Error('Invalid imagery descriptor')
      const source = kind === 'metadata'
        ? await sdk.viewer.createBingMapsImagerySource({...options, signal: request.signal})
        : sdk.viewer.createXyzImagerySource(options)
      if (request.signal.aborted || state.imageryRequest !== request) throw Error('Imagery loading cancelled')
      localProfiles.set(name, source)
      return source
    } finally {
      clearTimeout(timeout)
      if (state.imageryRequest === request) state.imageryRequest = null
    }
  }

  function viewport() {
    const rect = canvas.getBoundingClientRect()
    return {
      width: Math.max(1, Math.round(rect.width)),
      height: Math.max(1, Math.round(rect.height)),
      devicePixelRatio: Math.min(2, Math.max(1, window.devicePixelRatio || 1))
    }
  }

  function setInteractionMode(value) {
    state.interactionMode = value
    elements.move.setAttribute('aria-pressed', value === 'move' ? 'true' : 'false')
    elements.look.setAttribute('aria-pressed', value === 'look' ? 'true' : 'false')
  }

  function command(id, callback) {
    document.getElementById(id).addEventListener('click', () => {
      if (!state.viewer) return
      stopManualFlight()
      try {
        Promise.resolve(callback(state.viewer)).catch(error => {
          if (!['camera_walk_cancelled', 'terrain_query_cancelled'].includes(error.code)) showError(error)
        })
      } catch (error) {
        showError(error)
      }
    })
  }

  function environmentOptions() {
    return {
      enabled: elements.atmosphereEnabled.checked,
      sunEnabled: elements.sunEnabled.checked,
      fogEnabled: elements.fogEnabled.checked,
      sunAzimuthDegrees: Number(elements.sunAzimuth.value),
      sunZenithDegrees: Number(elements.sunZenith.value),
      turbidity: Number(elements.turbidity.value),
      exposure: Number(elements.exposure.value),
      fogDensityMultiplier: Number(elements.fogDensity.value)
    }
  }

  function updateEnvironmentControls() {
    const atmosphereEnabled = elements.atmosphereEnabled.checked
    elements.sunEnabled.disabled = !atmosphereEnabled
    elements.fogEnabled.disabled = !atmosphereEnabled
    elements.sunAzimuth.disabled = !atmosphereEnabled ||
      !elements.sunEnabled.checked
    elements.sunZenith.disabled = !atmosphereEnabled ||
      !elements.sunEnabled.checked
    elements.turbidity.disabled = !atmosphereEnabled
    elements.exposure.disabled = !atmosphereEnabled
    elements.fogDensity.disabled = !atmosphereEnabled ||
      !elements.fogEnabled.checked
    elements.sunAzimuthValue.value = `${elements.sunAzimuth.value}°`
    elements.sunZenithValue.value = `${elements.sunZenith.value}°`
    elements.turbidityValue.value =
      Number(elements.turbidity.value).toFixed(1)
    elements.exposureValue.value =
      Number(elements.exposure.value).toFixed(1)
    elements.fogDensityValue.value =
      `${Number(elements.fogDensity.value).toFixed(1)}×`
  }

  function scheduleEnvironmentUpdate() {
    updateEnvironmentControls()
    if (!state.viewer || !isGlobe || state.environmentFrame !== null) return
    state.environmentFrame = window.requestAnimationFrame(() => {
      state.environmentFrame = null
      if (!state.viewer) return
      try {
        state.viewer.environment.setAtmosphere(environmentOptions())
      } catch (error) {
        showError(error)
      }
    })
  }

  function setEnvironmentPanelVisible(visible) {
    const next = Boolean(visible) && isGlobe
    elements.environmentPanel.hidden = !next
    elements.environmentToggle.setAttribute('aria-expanded',
      next ? 'true' : 'false')
    if (next && state.debugVisible) {
      setDebugVisible(false)
      if (state.viewer) {
        state.viewer.debug.setRendering({ textureState: false })
      }
    }
  }

  function wireEnvironmentControls() {
    elements.environmentToggle.addEventListener('click', () =>
      setEnvironmentPanelVisible(elements.environmentPanel.hidden))
    elements.environmentClose.addEventListener('click', () =>
      setEnvironmentPanelVisible(false))
    const controls = [elements.atmosphereEnabled, elements.sunEnabled,
      elements.fogEnabled, elements.sunAzimuth, elements.sunZenith,
      elements.turbidity, elements.exposure, elements.fogDensity]
    controls.forEach((control) =>
      control.addEventListener('input', scheduleEnvironmentUpdate))
    elements.observeSun.addEventListener('click', () => {
      if (!state.viewer || !isGlobe) return
      try {
        const runtimeState = state.viewer.getStatus()
        const view = state.viewer.camera.getView()
        const radius = Number(runtimeState.radiusMeters)
        if (!Number.isFinite(radius) || radius <= 0) {
          throw new Error('Globe radius is unavailable')
        }
        elements.atmosphereEnabled.checked = true
        elements.sunEnabled.checked = true
        elements.sunAzimuth.value = '25'
        elements.sunZenith.value = '89'
        updateEnvironmentControls()
        state.viewer.environment.setAtmosphere(environmentOptions())
        state.viewer.camera.setView(Object.assign({}, view, {
          rangeMeters: 30000,
          headingDegrees: Number(elements.sunAzimuth.value),
          tiltDegrees: 83
        }), { animate: true, durationMs: 1200 })
        setEnvironmentPanelVisible(false)
      } catch (error) {
        showError(error)
      }
    })
    updateEnvironmentControls()
  }

  function stopManualFlight() {
    if (!state.flightTracking) return
    state.flightTracking = false
    state.flightPhase = 'stopped'
    if (state.viewer) state.viewer.camera.stopMotion()
    renderFlight()
  }

  function renderFlight(motion) {
    if (state.flightTracking && motion) {
      if (motion.mode === 'flying') {
        state.flightPhase = ['ascend', 'cruise', 'descend', 'direct', 'arc'].includes(motion.phase)
          ? motion.phase : 'direct'
        state.flightProgress = Math.round(Math.max(0, Math.min(1, motion.progress || 0)) * 100)
        state.flightStaged = motion.path === 'staged'
      } else {
        state.flightTracking = false
        state.flightPhase = motion.reason === 'flying_complete' ? 'arrived' : 'stopped'
        if (state.flightPhase === 'arrived') state.flightProgress = 100
      }
    }
    let label = text('demo.flight.' + state.flightPhase)
    if (state.flightPhase === 'arrived' && state.flightDestination) {
      label += ' · ' + text('demo.destination.' + state.flightDestination.label)
    }
    liveReadouts.write(elements.flightStatus, label)
    liveReadouts.write(elements.flightPercent, state.flightPhase === 'ready' ? '' : state.flightProgress + '%')
    elements.flightProgress.value = state.flightProgress
    elements.flightPhases.hidden = !state.flightStaged
    const eyeMode = state.viewer && state.viewer.camera.getView().schema === 'terra.eye-view.v1'
    elements.flightStart.disabled = !state.viewer || Boolean(eyeMode) || Boolean(state.scenarioController) || state.flightTracking
    elements.flightStop.disabled = !state.flightTracking
  }

  function wireFlight() {
    const setWorkspaceVisible = visible => {
      elements.workspaceContent.hidden = !visible
      elements.workspaceToggle.setAttribute('aria-expanded', visible ? 'true' : 'false')
    }
    setWorkspaceVisible(!window.matchMedia('(max-width: 720px)').matches)
    if (!isGlobe) document.querySelector('.interaction-settings').open = true
    elements.workspaceToggle.addEventListener('click', () =>
      setWorkspaceVisible(elements.workspaceContent.hidden))
    elements.flightStart.addEventListener('click', () => {
      if (!state.viewer || state.scenarioController || state.flightTracking) return
      const destination = destinations[elements.flightDestination.value]
      if (!destination) return
      try {
        state.viewer.camera.flyTo(destination.coordinate, {
          path: 'auto', rangeMeters: 14000, tiltDegrees: 45, headingDegrees: 0
        })
        state.flightDestination = destination
        state.flightProgress = 0
        state.flightTracking = true
        renderFlight(state.viewer.camera.getMotionState())
      } catch (error) { showError(error) }
    })
    elements.flightStop.addEventListener('click', stopManualFlight)
    renderFlight()
  }

  function updateMapStatus(current, view) {
    const english = i18n && i18n.language === 'en'
    const eyeMode = view.schema === 'terra.eye-view.v1'
    const altitude = isGlobe
      ? (current.cameraGround && current.cameraGround.eyeHeightMeters)
      : view.rangeMeters
    elements.compass.style.transform = `rotate(${-Number(view.headingDegrees || 0)}deg)`
    const topView = !eyeMode && Math.abs(view.tiltDegrees || 0) < 1
    const viewAction = text(topView ? 'demo.view.tilt' : 'demo.view.top')
    elements.viewMode.textContent = viewAction
    document.getElementById('top-down').title = viewAction
    document.getElementById('top-down').setAttribute('aria-label', viewAction)
    const signature = JSON.stringify([view, current.viewport, current.radiusMeters, Boolean(current.frame)])
    if (signature !== state.scaleSignature) {
      state.scaleSignature = signature
      state.scale = viewerStatus.scale(view, current.radiusMeters, coordinate => state.viewer.project(coordinate))
    }
    const scale = state.scale
    // Keep the complete footer (including its layout) stable during a drag
    // over coordinates or altitude, then apply only the latest values.
    liveReadouts.render('map', () => {
      viewerStatus.setText(elements.cameraHeight, viewerStatus.distance(altitude, english))
      viewerStatus.setText(elements.centerLabel, text(eyeMode ? 'demo.eyePosition' : 'demo.center'))
      viewerStatus.setText(elements.center, viewerStatus.center(view))
      viewerStatus.setText(elements.groundHeight, viewerStatus.groundHeight(current.cameraGround, english))
      elements.scaleReadout.hidden = !scale
      if (scale) {
        elements.scaleReadout.title = text('demo.scale')
        viewerStatus.setText(elements.scaleLabel, '≈ ' + viewerStatus.distance(scale.meters, english))
        elements.scaleRule.style.width = Math.round(scale.pixels) + 'px'
      }
    })
  }

  function updateDebugControls() {
    viewerStatus.setText(elements.debugPause, text(state.debugPaused ? 'demo.debug.resume' : 'demo.debug.pause'))
    elements.debugPause.setAttribute('aria-pressed', String(state.debugPaused))
    elements.debugCopy.disabled = state.debugCopying || !elements.debugText.textContent
    viewerStatus.setText(elements.debugCopyStatus, state.debugCopyResult ? text(state.debugCopyResult) : '')
  }

  function setDebugPaused(paused) {
    state.debugPaused = Boolean(paused)
    const frozen = state.debugPaused || state.debugCopying
    debugReadout.setPaused(frozen)
    updateDebugControls()
    if (state.statusObserver) state.statusObserver.setDebugVisible(state.debugVisible && !frozen)
  }

  function setDebugVisible(visible) {
    state.debugVisible = Boolean(visible)
    elements.debug.hidden = !state.debugVisible
    elements.scenarioControls.hidden = !state.debugVisible || !isGlobe
    elements.debugToggle.setAttribute('aria-pressed', String(state.debugVisible))
    if (!state.debugVisible) {
      state.debugCopying = false
      state.debugCopyResult = null
      debugReadout.release()
      setDebugPaused(false)
    } else if (state.statusObserver) {
      viewerStatus.updateWalkControls(elements.scenarioControls, state.viewer.camera)
      state.statusObserver.setDebugVisible(!state.debugPaused)
    }
  }

  async function copyDiagnostics() {
    if (state.destroyed || !state.debugVisible || state.debugCopying || !elements.debugText.textContent) return
    const copy = state.debugCopying = {}
    const current = () => !state.destroyed && state.debugCopying === copy
    state.debugCopyResult = null
    setDebugPaused(state.debugPaused)
    try {
      const result = await viewerStatus.copyText(elements.debugText, current)
      if (!current()) return
      state.debugCopyResult = result === 'copied' ? 'demo.debug.copied' :
        result === 'selected' ? 'demo.debug.copyManual' : 'demo.debug.copyUnavailable'
    } finally {
      if (current()) {
        state.debugCopying = false
        setDebugPaused(state.debugPaused)
      }
    }
  }

  function wireControls() {
    let orbitView = null, enterController = null
    const leaveGround = () => {
      if (enterController) enterController.abort()
      enterController = null
      if (!state.viewer) return
      state.viewer.camera.stopWalking()
      if (orbitView) state.viewer.camera.setView(orbitView)
      orbitView = null
    }
    command('walk-enter', async viewer => {
      if (!isGlobe || viewer.camera.getView().schema === 'terra.eye-view.v1') return
      if (enterController) enterController.abort()
      const controller = enterController = new AbortController(), view = viewer.camera.getView()
      try {
        const point = view.target
        const terrain = await viewer.queryTerrain([point.longitudeDegrees, point.latitudeDegrees], {signal: controller.signal})
        if (controller.signal.aborted || viewer !== state.viewer) return
        if (!terrain.available) throw new Error('Terrain unavailable at the requested ground position')
        orbitView = view
        viewer.camera.setView({schema: 'terra.eye-view.v1', mode: 'globe', position: {
          longitudeDegrees: point.longitudeDegrees, latitudeDegrees: point.latitudeDegrees, heightMeters: terrain.heightMeters + 2},
          headingDegrees: view.headingDegrees, pitchDegrees: -5})
      } finally { if (enterController === controller) enterController = null }
    })
    command('walk-forward', viewer => viewer.camera.walkBy({forwardMeters: 5}))
    command('walk-stop', viewer => viewer.camera.stopWalking())
    command('walk-exit', leaveGround)
    elements.move.addEventListener('click', () => setInteractionMode('move'))
    elements.look.addEventListener('click', () => setInteractionMode('look'))
    command('pan-left', (viewer) => viewer.camera.panBy({ xPixels: -64, yPixels: 0 }))
    command('pan-right', (viewer) => viewer.camera.panBy({ xPixels: 64, yPixels: 0 }))
    command('pan-up', (viewer) => viewer.camera.panBy({ xPixels: 0, yPixels: -64 }))
    command('pan-down', (viewer) => viewer.camera.panBy({ xPixels: 0, yPixels: 64 }))
    command('zoom-out', (viewer) => viewer.camera.zoomBy(1.28))
    command('zoom-in', (viewer) => viewer.camera.zoomBy(0.78))
    command('top-down', (viewer) => {
      const view = viewer.camera.getView()
      if (Math.abs(view.tiltDegrees || 0) < 1) viewer.camera.setTilt(45)
      else viewer.camera.topDown()
    })
    command('tilt-45', (viewer) => viewer.camera.setTilt(45))
    command('rotate-left', (viewer) => viewer.camera.orbitBy({
      headingDegrees: -15, tiltDegrees: 0
    }))
    command('rotate-right', (viewer) => viewer.camera.orbitBy({
      headingDegrees: 15, tiltDegrees: 0
    }))
    command('north-up', (viewer) => viewer.camera.northUp())
    command('reset-view', (viewer) => {
      leaveGround()
      if (isGlobe) viewer.camera.showGlobe()
      else viewer.camera.reset()
    })
    elements.debugToggle.addEventListener('click', () => {
      if (!state.viewer) return
      const next = !state.debugVisible
      if (next) setEnvironmentPanelVisible(false)
      setDebugVisible(next)
    })
    elements.debugPause.addEventListener('click', () => setDebugPaused(!state.debugPaused))
    elements.debugCopy.addEventListener('click', copyDiagnostics)
    elements.retryImagery.addEventListener('click', () => {
      const viewer = state.viewer
      if (!viewer || state.destroyed || !viewer.getStatus().scene.limitationReasons.includes('image-failure')) return
      elements.error.hidden = true
      try {
        viewer.retryFailed()
        state.statusObserver?.refresh()
      } catch (error) { showError(error) }
    }, {signal: state.lifetime.signal})
    elements.imagery.addEventListener('change', async () => {
      if (!state.viewer || !isGlobe) return
      const revision = ++imageryRevision
      try {
        const name = elements.imagery.value
        elements.error.hidden = true
        liveReadouts.write(elements.runtime, text('demo.status.loading'))
        const imagery = await loadImagery(name)
        if (state.destroyed || revision !== imageryRevision) return
        state.viewer.imagery.setSource(imagery)
        // Attribution follows the source actually published by the SDK.
        const url = new URL(window.location.href)
        url.searchParams.set('imagery', name)
        window.history.replaceState(null, '', url)
      } catch (error) {
        if (state.destroyed || revision !== imageryRevision) return
        const status = state.viewer.getStatus()
        elements.imagery.value = status.requestedImageryId || status.imageryId
        showError(error)
      }
    })
  }

  function renderPickedGround() {
    const hit = state.groundHit
    const label = text('demo.pick.' + (hit?.status || 'none'))
    const point = hit && (isGlobe
      ? number(hit.longitudeDegrees, 6) + '°, ' + number(hit.latitudeDegrees, 6) + '°'
      : 'X ' + number(hit.x, 2) + ', Y ' + number(hit.y, 2))
    elements.groundPick.textContent = hit ? label + ' · ' + point + ' · ' + number(hit.heightMeters, 1) + ' m' : label
    elements.groundPick.hidden = false
  }

  function wireGroundPick() {
    if (embedded) return
    const options = {signal: state.lifetime.signal, passive: true}
    // Do not read GPU depth during drag, pinch, orbit or long press.
    let start
    const moved = e => Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5
    canvas.addEventListener('pointerdown', e => {
      elements.groundPick.hidden = true
      start = e.isPrimary && e.button === 0 ? {id:e.pointerId, x:e.clientX, y:e.clientY, time:e.timeStamp} : null
    }, options)
    canvas.addEventListener('pointermove', e => {
      if (start && (start.id !== e.pointerId || moved(e))) start = null
    }, options)
    canvas.addEventListener('pointercancel', () => { start = null }, options)
    canvas.addEventListener('pointerup', e => {
      const tap = start && start.id === e.pointerId && !moved(e) && e.timeStamp - start.time < 500
      start = null
      if (!tap) return
      const rect = canvas.getBoundingClientRect()
      state.groundHit = state.viewer.pickGround({x:e.clientX - rect.left, y:e.clientY - rect.top})
      renderPickedGround()
    }, options)
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') elements.groundPick.hidden = true
    }, options)
  }

  function wirePointerInteraction() {
    wireGroundPick()
    canvas.addEventListener('pointerdown', releaseReadoutSelection)
    state.inputBinding = sdk.viewer.bindInteraction(state.viewer, canvas, {
      earlyMouse: isGlobe,
      wheelDefault: isGlobe && !embedded && window.top === window ? 'allow' : 'prevent',
      mode: () => state.interactionMode, onStart: stopManualFlight
    })
  }

  function releaseReadoutSelection() {
    debugReadout.release()
    liveReadouts.release()
  }

  function number(value, digits) {
    return Number.isFinite(value) ? value.toFixed(digits) : '-'
  }

  function renderStatus(current) {
    const view = current.view || {}, eyeMode = view.schema === 'terra.eye-view.v1'
    viewerStatus.updateWalkControls(elements.scenarioControls, state.viewer.camera, view)
    for (const id of ['zoom-in', 'zoom-out', 'top-down', 'tilt-45', 'observe-sun'])
      document.getElementById(id).disabled = eyeMode
    updateMapStatus(current, view)
    renderFlight(current.cameraMotion)
    const frame = current.frame, renderer = current.renderer
    liveReadouts.write(elements.frame, [
      text('demo.patches') + ' ' + (frame.patchCount ?? '—'),
      text('demo.draws') + ' ' + renderer.draws.submitted,
      current.imageryId
    ].join(' · '))
    const scene = current.scene
    const label = text('demo.status.' + (scene.status === 'inactive' && current.contextLost ? 'contextLost' : scene.status))
    liveReadouts.write(elements.runtime, label)
    liveReadouts.write(elements.sceneReadiness, text('demo.scene.label') + ': ' + label)
    document.documentElement.dataset.terraStatus = scene.status
    if (scene.limitationReasons.includes('image-failure')) {
      const reason = scene.error || current.resources.reason
      showError(reason || text('demo.error.imagery'), true, true)
    } else if (scene.error) showError(scene.error, true)
    else if (state.sceneError) {
      state.sceneError = false
      elements.error.hidden = true
    }
  }

  function diagnostics(snapshot) {
    const timing = snapshot.frameCoordinator, resources = snapshot.resources
    const status = state.viewer.getStatus(), limits = status.resources.limits || {}, core = resources.core?.lastCoreStats || {}
    const mib = bytes => number(bytes / 1048576, 1)
    const ground = status.cameraGround || {}
    const p95 = series => series?.windowCount ? number(series.p95Ms, 1) + ' ms' : '—'
    const value = [
      text('demo.debug.modeLabel') + ' ' + status.profile + ' · ' + status.scene.status,
      text('demo.imagery') + ' ' + (status.imageryId || '—'),
      text(status.view.schema === 'terra.eye-view.v1' ? 'demo.eyePosition' : 'demo.center') + ' ' + viewerStatus.center(status.view),
      ...(Number.isFinite(status.view.rangeMeters) ? [text('demo.debug.range') + ' ' + number(status.view.rangeMeters, 1) + ' m'] : []),
      ...(isGlobe ? [text('demo.debug.heading') + ' ' + number(status.view.headingDegrees, 1) + '° · ' +
        (Number.isFinite(status.view.pitchDegrees) ? text('demo.debug.pitch') + ' ' + number(status.view.pitchDegrees, 1) :
          text('demo.debug.tilt') + ' ' + number(status.view.tiltDegrees, 1)) + '°'] : []),
      text('demo.draws') + ' ' + status.renderer.draws.submitted,
      text('demo.debug.handoff') + ' ' + status.renderer.transition.handoff.phase,
      text('demo.debug.inputSubmit') + ' ' + p95(timing.inputToSubmit),
      text('demo.debug.receivedSubmit') + ' ' + p95(timing.receivedToSubmit),
      'CPU ' + mib(resources.cpuBytes) + '/' + mib(limits.cpu) + ' MiB · GPU ' +
        mib(resources.gpuBytes) + '/' + mib(limits.gpu) + ' MiB',
      text('demo.debug.geometry') + ' ' + mib(resources.gpuGeometryBytes) + '/' + mib(limits.geometry) + ' MiB · ' +
        text('demo.textures') + ' ' + mib(resources.gpuTextureBytes) + '/' + mib(limits.textures) + ' MiB',
      ...(resources.gpuFeedbackBytes ? [text('demo.debug.feedback') + ' ' + mib(resources.gpuFeedbackBytes) + ' MiB'] : []),
      text('demo.debug.activeQueued') + ' · ' + text('demo.debug.terrain') + ' ' +
        (status.terrain.active || 0) + '/' + (status.terrain.queued || 0) + ' · ' + text('demo.imagery') + ' ' +
        (status.renderer.textures.active || 0) + '/' + (status.renderer.textures.queued || 0) +
        ' · ' + text('demo.debug.pending') + ' ' + (status.renderer.textures.pendingResources || 0),
      ...viewerStatus.streamingLines(snapshot, text),
      text('demo.debug.wasmMemory') + ' ' + mib(core.wasmMemoryBytes) + '/' + mib(core.wasmMaximumBytes) + ' MiB',
      ...(ground.constrained ? [text('demo.debug.constraint') + ' ' + number(ground.requestedTiltDegrees, 1) + '° → ' +
        number(ground.acceptedTiltDegrees, 1) + '° · ' + number(ground.requestedRangeMeters, 1) + ' → ' +
        number(ground.acceptedRangeMeters, 1) + ' m · ' + (ground.requestedConstraintSource || 'unknown') +
        ' → ' + (ground.constraintSource || 'unknown')] : []),
      ...(ground.sampling ? [text('demo.debug.groundSample')] : []),
      ...status.scene.waitingReasons, ...status.scene.limitationReasons,
      ...[status.scene.error, status.resources.reason].filter(Boolean).map(sdk.common.redactSensitiveText)
    ].join('\n')
    debugReadout.render('diagnostics', () => {
      viewerStatus.setText(elements.debugText, value)
      updateDebugControls()
    })
  }

  function showError(error, sceneError = false, retryImagery = false) {
    if (state.destroyed) return
    const message = sdk.common.redactSensitiveText(error.message || String(error))
    state.sceneError = sceneError
    elements.error.hidden = false
    elements.retryImagery.hidden = !retryImagery
    liveReadouts.write(elements.errorMessage, message)
    liveReadouts.write(elements.runtime, text('demo.status.failed'))
    document.documentElement.dataset.terraStatus = 'failed'
  }

  // Once loss has been requested, even a stopped S5 must restore the live
  // canvas. Only page teardown can abandon restoration and drop the handlers.
  function restoreContext() {
    return new Promise((resolve, reject) => {
      const signal = state.lifetime.signal
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
      const extension = gl && gl.getExtension('WEBGL_lose_context')
      if (!extension) return reject(Error(text('demo.scenario.contextUnavailable')))
      let restore
      const done = error => {
        clearTimeout(deadline)
        clearTimeout(restore)
        canvas.removeEventListener('webglcontextlost', lost)
        canvas.removeEventListener('webglcontextrestored', restored)
        signal.removeEventListener('abort', cancel)
        if (error) reject(error)
        else resolve()
      }
      const cancel = () => done(Error('Navigation scenario cancelled'))
      const restored = () => done()
      const lost = event => {
        event.preventDefault()
        restore = setTimeout(() => {
          try { extension.restoreContext() } catch (error) { done(error) }
        }, 32)
      }
      const deadline = setTimeout(() => done(Error(text('demo.scenario.contextTimeout'))), 5000)
      if (signal.aborted) return cancel()
      canvas.addEventListener('webglcontextlost', lost)
      canvas.addEventListener('webglcontextrestored', restored)
      signal.addEventListener('abort', cancel)
      try { extension.loseContext() } catch (error) { done(error) }
    })
  }

  function scenarioPhase(phase) {
    state.scenarioPhase = phase
    liveReadouts.write(elements.scenarioStatus, text('demo.scenario.' + phase))
  }

  async function runScenario(name) {
    if (!state.viewer || state.scenarioController) return null
    if (name === 'S6' && parameters.get('profile') !== 'mini') {
      const url = new URL(window.location.href)
      url.searchParams.set('profile','mini'); url.searchParams.set('scenario','S6'); window.location.assign(url.href)
      return null
    }
    stopManualFlight()
    const controller = new AbortController()
    state.scenarioController = controller
    renderFlight()
    elements.scenarioName.value = name
    elements.scenarioName.disabled = true
    if (name === 'S5') elements.imagery.disabled = true
    elements.scenarioRun.disabled = true
    elements.scenarioStop.disabled = false
    elements.scenarioReport.disabled = true
    state.scenarioResult = null
    try {
      if (window.TerraLightweightScenarios.names.includes(name)) {
        scenarioPhase('motion')
        const host = {
          signal: controller.signal, input: 'DOM wheel', frame: cb => requestAnimationFrame(cb), cancelFrame: id => cancelAnimationFrame(id),
          now: () => performance.now(), fault: state.fault, firstSource: imageryProfile(elements.imagery.value),
          get restore() { return !state.destroyed },
          wheel: delta => canvas.dispatchEvent(new WheelEvent('wheel', {deltaY:delta, clientX:canvas.clientWidth/2, clientY:canvas.clientHeight/2, cancelable:true})),
          restoreContext
        }
        if (name === 'S5') {
          const url = parameters.get('reprojectedTiles')
          if (!url) throw Error(text('demo.scenario.S5Source'))
          host.secondSource = sdk.viewer.createTmsImagerySource({id: 'mercator-4326', url,
            texture: {level_zero_columns: 4, level_zero_rows: 2, crs: 'EPSG:4326'}})
        }
        const report = await window.TerraLightweightScenarios.run(state.viewer, name, host)
        scenarioPhase('complete')
        state.scenarioResult = report
        elements.scenarioReport.disabled = false
        return report
      }
      const configuration = name === 'oblique-reverse' ? await fetch('/demo/oblique-reverse.json',
        {signal: controller.signal, cache: 'no-store'}).then(response => {
          if (!response.ok) throw new Error('Scenario configuration unavailable')
          return response.json()
        }) : undefined
      const report = await window.TerraNavigationScenarios.run(state.viewer, name, {
        signal: controller.signal, configuration, onPhase: scenarioPhase
      })
      state.scenarioResult = report
      elements.scenarioReport.disabled = false
      return report
    } catch (error) {
      scenarioPhase(controller.signal.aborted ? 'cancelled' : 'failed')
      state.scenarioResult = error.report || null
      elements.scenarioReport.disabled = !state.scenarioResult
      throw error
    } finally {
      state.scenarioController = null
      renderFlight()
      elements.scenarioName.disabled = false
      if (name === 'S5' && !state.destroyed) elements.imagery.disabled = !isGlobe
      elements.scenarioRun.disabled = false
      elements.scenarioStop.disabled = true
    }
  }

  function wireScenarios() {
    if (!parameters.get('reprojectedTiles')) {
      const option = elements.scenarioName.querySelector('[value="S5"]')
      option.disabled = true
      option.dataset.i18n = 'demo.scenario.S5Source'
      option.textContent = text(option.dataset.i18n)
    }
    elements.scenarioRun.addEventListener('click', () => {
      runScenario(elements.scenarioName.value).catch(error => {
        if (error.message !== 'Navigation scenario cancelled') showError(error)
      })
    })
    elements.scenarioStop.addEventListener('click', () => {
      if (state.scenarioController) state.scenarioController.abort()
    })
    elements.scenarioReport.addEventListener('click', () => {
      if (!state.scenarioResult) return
      const blob = new Blob([JSON.stringify(state.scenarioResult, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob), link = document.createElement('a')
      link.href = url; link.download = 'terra-' + state.scenarioResult.scenario + '.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    })
  }

  function destroy() {
    if (state.destroyed) return state.closing
    state.destroyed = true
    state.lifetime.abort()
    state.imageryRequest?.abort()
    state.manifestRequest?.abort()
    if (state.scenarioController) state.scenarioController.abort()
    if (state.statusObserver) state.statusObserver.destroy()
    debugReadout.destroy()
    liveReadouts.destroy()
    canvas.removeEventListener('pointerdown', releaseReadoutSelection)
    if (state.environmentFrame !== null) {
      window.cancelAnimationFrame(state.environmentFrame)
      state.environmentFrame = null
    }
    if (state.resizeObserver) state.resizeObserver.disconnect()
    if (state.inputBinding) state.inputBinding.destroy()
    const viewer = state.viewer
    state.viewer = null
    elements.imagery.disabled = true
    // An in-progress create owns the SDK until it settles. Never bind a
    // late viewer to the page, and let explicit callers await actual cleanup.
    state.closing = viewer ? viewer.destroy() : state.creating?.then(late => late.destroy(), () => {})
    return state.closing
  }

  function resizeViewport() {
    if (!state.viewer || state.suspended) return
    const next = viewport(), previous = state.viewport
    // Even a no-op resize ends the SDK gesture and starts a new selection.
    if (next.width === previous.width && next.height === previous.height &&
        next.devicePixelRatio === previous.devicePixelRatio) return
    state.viewer.resize(next)
    state.viewport = next
  }

  function visibilityChanged(event) {
    const suspended = event.type === 'pagehide' || document.hidden
    if (!state.viewer || state.suspended === suspended) return
    state.suspended = suspended
    if (suspended) {
      state.statusObserver.setActive(false)
      if (state.scenarioController) state.scenarioController.abort()
      stopManualFlight()
      state.viewer.pause()
    } else {
      state.viewer.resume()
      resizeViewport()
      state.statusObserver.setActive(true)
    }
  }

  async function main() {
    installCanvasAdapter()
    wireControls()
    wireFlight()
    wireEnvironmentControls()
    wireScenarios()
    if (isGlobe) for (const [name, label] of localNames)
      if (enabled.has(name)) elements.imagery.add(new Option(label, name))
    const requested = parameters.get('imagery')
    const requestedImagery = requested === 'tianditu-img-c' || isGlobe && localNames.has(requested)
      ? requested : 'blue-marble'
    elements.imagery.value = requestedImagery
    const cacheMode = new Map([['cold', 'reload'], ['revalidate', 'no-cache'],
      ['disabled', 'no-store']]).get(parameters.get('cache')) || 'default'
    const manifestPath = isGlobe ? '/terra/v1/datasets/globe/manifest' : '/terra/v1/datasets/ps-1k/manifest'
    // Dispatch both independent discoveries before waiting for either one.
    const metadata = browserRequest({url: sdkOrigin + manifestPath, maximumResponseBytes: 1024 * 1024,
      timeout: 15000, cacheMode})
    const [imagery, response] = await Promise.all([loadImagery(requestedImagery), metadata.promise])
    if (state.destroyed) return
    if (response.statusCode !== 200 || !response.data) throw Error('Terrain manifest unavailable')
    state.fault = window.TerraLightweightScenarios.faultControl(browserRequest, setTimeout)
    const options = {
      mode,
      canvas,
      serviceOrigin: sdkOrigin,
      manifest: response.data,
      cacheMode,
      wasmUrl: '/assets/terra_sdk.wasm',
      fetchTextures: (url, options) => state.destroyed
        ? Promise.reject(new DOMException('Viewer closed', 'AbortError'))
        : fetch(rewriteLoopbackUrl(url), options),
      workerUrl: '/assets/terra_worker.js' +
        new URL(document.currentScript && document.currentScript.src ||
          document.querySelector('script[src*="app.js"]').src, window.location.href).search,
      request: state.fault.request,
      imagery,
      attributionContainer: elements.attribution,
      viewport: viewport(),
      interaction: { inertiaEnabled: true }
    }
    options.webgl1 = parameters.get('webgl') === '1'
    const profile = parameters.get('profile')
    if (['mini', 'mobile', 'desktop'].includes(profile)) options.profile = profile
    if (profile === 'mini' || parameters.get('execution') === 'direct') options.workerUrl = null
    if (isGlobe) {
      if (parameters.get('transport') !== 'get') options.configureImageTransport = window.TerraWorkstationImagery
      if (parameters.get('bootstrap') === '0') options.terrainBootstrap = false
      options.initialTarget = {
        longitudeDegrees: 116.4074,
        latitudeDegrees: 39.9042
      }
      options.atmosphere = environmentOptions()
      const maxLevelParam = parameters.get('terrainDataMaxLevel')
      if (maxLevelParam !== null && /^\d+$/.test(maxLevelParam)) {
        options.terrainDataMaxLevel = Number(maxLevelParam)
      } else if (!response.data.availability && response.data.dataset_id === 'globe' &&
          (window.location.port === '18766' || publicHttp)) {
        options.terrainDataMaxLevel = 21
      }
    }
    state.creating = sdk.viewer.TerraViewer.create(options)
    const viewer = await state.creating
    state.creating = state.manifestRequest = null
    if (state.destroyed) return
    state.viewer = viewer
    state.viewport = options.viewport
    state.suspended = document.hidden
    if (state.suspended) viewer.pause()
    wirePointerInteraction()
    elements.imagery.disabled = !isGlobe
    state.resizeObserver = new ResizeObserver(resizeViewport)
    state.resizeObserver.observe(canvas)
    window.addEventListener('resize', resizeViewport, {signal: state.lifetime.signal})
    state.statusObserver = viewerStatus.observe(viewer, {
      active: !document.hidden, onStatus: renderStatus, onDiagnostics: diagnostics
    })
    document.addEventListener('visibilitychange', visibilityChanged, {signal: state.lifetime.signal})
    window.__terraProductDemo = {
      mode,
      viewer: state.viewer,
      publicHttpAdapter: publicHttp,
      finishDeviceReport: () => window.TerraLightweightScenarios.finishCapture(viewer, {
        execution: options.workerUrl && window.Worker ? 'worker' : 'direct',
        webAssembly: 'WebAssembly', terrainOrigin: location.origin, imageryOrigin: location.origin, destroy
      }),
      runScenario,
      destroy
    }
    if (parameters.get('scenario') === 'S6' && parameters.get('profile') === 'mini') await runScenario('S6')
  }

  window.addEventListener('pagehide', event => {
    if (event.persisted) visibilityChanged(event)
    else destroy()
  }, {signal: state.lifetime.signal})
  window.addEventListener('pageshow', visibilityChanged, {signal: state.lifetime.signal})
  main().catch(error => {
    if (state.destroyed || error.message === 'Navigation scenario cancelled') return
    showError(error)
    if (!window.__terraProductDemo) return destroy()
  })
})()
