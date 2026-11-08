// Injected only by the bounded browser runner; the ordinary app runs no test traffic.
void (async function () {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const until = async (predicate, limit, label) => {
    const deadline = performance.now() + limit
    while (performance.now() < deadline) {
      if (predicate()) return
      await wait(100)
    }
    throw new Error('Timed out: ' + label)
  }
  const assert = (condition, message) => { if (!condition) throw new Error(message) }
  const element = id => document.getElementById(id)
  const near = (actual, expected, tolerance = .1) => Math.abs(actual - expected) <= tolerance
  try {
    await until(() => window.__terraProductDemo && window.__terraProductDemo.viewer.getState().frame &&
      window.__terraProductDemo.viewer.getState().frame.drawCount > 0, 60000, 'terrain rendering')
    const demo = window.__terraProductDemo, viewer = demo.viewer
    assert(viewer.getSceneState().schema === 'terra.scene-state.v1', 'public scene contract unavailable')
    const embed = new URLSearchParams(location.search).get('embed') === '1'
    if (embed) {
      assert(getComputedStyle(document.querySelector('.workspace-panel')).display === 'none', 'embedded workspace visible')
      assert(getComputedStyle(document.querySelector('.navigation-tools')).display === 'none', 'embedded navigation visible')
    } else {
      const nav = document.querySelector('.navigation-tools').getBoundingClientRect()
      const status = document.querySelector('.status-bar').getBoundingClientRect()
      assert(nav.right <= innerWidth && nav.left >= 0 && nav.bottom <= status.top + 1, 'navigation overlaps status or viewport')
      assert(status.bottom <= innerHeight + 1 && status.left === 0 && status.right <= innerWidth, 'status bar outside viewport')
      await until(() => element('center-position').textContent !== '—', 5000, 'center coordinates')
      if (demo.mode === 'globe') {
        await until(() => element('camera-height').textContent !== '—', 5000, 'camera altitude')
        if (innerWidth <= 720) {
          assert(element('workspace-content').hidden, 'mobile workspace should start collapsed')
          element('workspace-toggle').click()
          assert(!element('workspace-content').hidden, 'mobile workspace did not open')
        }
        const start = viewer.camera.getView()
        viewer.camera.setView(Object.assign({}, start, {headingDegrees: 50, tiltDegrees: 40}))
        await until(() => element('compass-needle').style.transform.includes('-50'), 5000, 'compass heading')
        element('north-up').click()
        assert(near(viewer.camera.getView().headingDegrees, 0), 'north-up did not reset heading')
        element('top-down').click()
        assert(near(viewer.camera.getView().tiltDegrees, 0), 'top-down did not flatten the view')
        element('top-down').click()
        assert(near(viewer.camera.getView().tiltDegrees, 45), 'tilt did not restore perspective')
        const previousRange = viewer.camera.getView().rangeMeters
        element('zoom-in').click()
        assert(viewer.camera.getView().rangeMeters < previousRange, 'zoom-in did not change range')
        const orbitView = viewer.camera.getView()
        viewer.camera.setView({schema: 'terra.eye-view.v1', mode: 'globe',
          position: {longitudeDegrees: 116.4, latitudeDegrees: 39.9, heightMeters: 10000},
          headingDegrees: 0, pitchDegrees: -30})
        await until(() => element('center-label').textContent === '相机位置' && element('flight-start').disabled,
          5000, 'eye-view status and flight availability')
        viewer.camera.setView(orbitView)
        await until(() => element('center-label').textContent === '中心', 5000, 'orbit-view status')
        element('debug-toggle').click()
        assert(!element('debug-panel').hidden && !element('scenario-controls').hidden, 'diagnostic scenarios unavailable')
        assert(document.querySelector('option[value="oblique-reverse"]'), 'reverse scenario unavailable')
        assert(element('scene-readiness').textContent.includes(':'), 'scene readiness status missing')
        element('debug-toggle').click()
        element('environment-toggle').click()
        assert(!element('environment-panel').hidden, 'environment settings unavailable')
        element('environment-close').click()
        if (innerWidth > 720) {
          viewer.camera.setView({schema: 'terra.view-state.v2', mode: 'globe',
            target: {longitudeDegrees: 116.4074, latitudeDegrees: 39.9042, heightMeters: 0},
            rangeMeters: 500000, headingDegrees: 0, tiltDegrees: 30})
          element('flight-destination').value = 'paris'
          await until(() => !element('flight-start').disabled, 5000, 'flight button')
          element('flight-start').click()
          await until(() => viewer.camera.getMotionState().mode === 'flying', 3000, 'flight start')
          await wait(500)
          assert(viewer.camera.pauseMotion(), 'flight pause unavailable')
          const pausedView = JSON.stringify(viewer.camera.getView())
          await wait(250)
          assert(JSON.stringify(viewer.camera.getView()) === pausedView, 'paused flight moved')
          assert(viewer.camera.resumeMotion(), 'flight resume unavailable')
          element('flight-stop').click()
          assert(viewer.camera.getMotionState().mode === 'idle', 'flight did not stop')
          assert(element('flight-status').textContent.includes('停止'), 'stopped flight status missing')
          element('flight-start').click()
          await until(() => viewer.camera.getMotionState().mode === 'flying', 3000, 'flight restart')
          element('zoom-in').click()
          assert(viewer.camera.getMotionState().mode === 'idle' && element('flight-status').textContent.includes('停止'),
            'navigation did not interrupt the flight')
          element('flight-start').click()
          const phases = new Set()
          await until(() => {
            const motion = viewer.camera.getMotionState()
            if (motion.mode === 'flying') phases.add(motion.phase)
            return motion.reason === 'flying_complete'
          }, 30000, 'flight completion')
          await until(() => element('flight-status').textContent.includes('已到达'), 5000, 'arrival status')
          assert(viewer.getSceneState().camera.arrived, 'camera arrival was not exposed by the SDK')
          const target = viewer.camera.getView().target
          assert(near(target.longitudeDegrees, 2.2945, .01) && near(target.latitudeDegrees, 48.8584, .01), 'flight endpoint mismatch')
          assert(phases.has('ascend') && phases.has('cruise') && phases.has('descend'), 'staged flight phases missing: ' + [...phases])
          assert(element('flight-progress').value === 100, 'flight progress did not complete')
          assert(element('flight-stop').disabled && !element('flight-start').disabled, 'flight controls did not return to idle')
          window.TerraSiteI18n.setLanguage('en', false)
          assert(element('flight-status').textContent.includes('Arrived'), 'flight status did not translate')
          window.TerraSiteI18n.setLanguage('zh-CN', false)
          document.body.dataset.uiControlsStatus = 'passed'
          // Cache coverage and flight arrival can precede actual presentation.
          // Keep the bounded endpoint window and fail its capture if the SDK
          // still reports preparation, publication or completion dependencies.
          await until(() => {
            const scene = viewer.getSceneState()
            document.body.dataset.uiSceneReady = String(scene.ready)
            document.body.dataset.uiSceneStatus = scene.status
            return scene.ready === true
          }, 35000, 'destination scene readiness')
          const finalState = viewer.getState()
          document.body.dataset.uiImageryCoverage = String(finalState.renderer.quality.targetCoverage || 0)
          document.body.dataset.uiImageryState = finalState.renderer.textures.state || ''
          document.body.dataset.uiImageryLevels = [finalState.renderer.quality.selectedLevelMaximum, finalState.renderer.quality.resolvedLevelMaximum].join('/')
        }
      } else {
        assert(getComputedStyle(document.querySelector('.workspace-panel')).display !== 'none', 'planar interaction controls unavailable')
        assert(document.querySelector('.interaction-settings').open, 'planar interaction controls not expanded')
        const previousRange = viewer.camera.getView().rangeMeters
        element('zoom-in').click()
        assert(viewer.camera.getView().rangeMeters < previousRange, 'planar zoom did not change range')
      }
    }
    document.body.dataset.uiControlsStatus = 'passed'
    document.documentElement.dataset.terraEvidenceStatus = 'passed'
  } catch (error) {
    document.body.dataset.uiError = error.message
    document.documentElement.dataset.terraEvidenceStatus = 'failed'
  }
})()
