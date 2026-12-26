'use strict'

// Chromium emulation exercises browser event ordering on the staged site.
// Never use this as an iOS/Android device receipt.
const assert = require('assert')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

module.exports = async ({call, evaluate, report}) => {
  const view = () => evaluate('window.__terraProductDemo.viewer.camera.getView()')
  const state = await evaluate('window.__terraProductDemo.viewer.getStatus().profile')
  assert.strictEqual(state, 'mobile')
  const anchor = {x: 342, y: 210}
  const surface = await evaluate('window.__terraProductDemo.viewer.pickGround(' + JSON.stringify(anchor) + ')')
  assert(surface?.coordinate)
  async function gesture(span, turn, lift) {
    for (let step = 0; step <= 6; ++step) {
      const u = step / 6, angle = turn * Math.PI / 180 * u, radius = 60 + span * u
      const touchPoints = [-1,1].map((side, id) => ({id: id + 1, x: anchor.x + side * radius * Math.cos(angle),
        y: anchor.y + side * radius * Math.sin(angle) - lift * u}))
      await call('Input.dispatchTouchEvent', {type: step ? 'touchMove' : 'touchStart', touchPoints})
      await sleep(20)
    }
    await call('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []})
    await sleep(350)
  }
  const angleDelta = (a, b) => Math.abs((a.headingDegrees - b.headingDegrees + 540) % 360 - 180)
  const start = await view()
  await gesture(24, 0, 0)
  const zoom = await view()
  report.zoomRatio = zoom.rangeMeters / start.rangeMeters
  assert(report.zoomRatio < .9 && angleDelta(zoom, start) < .2 && Math.abs(zoom.tiltDegrees - start.tiltDegrees) < .2)
  const projected = await evaluate('window.__terraProductDemo.viewer.project(' + JSON.stringify(surface.coordinate) + ')')
  report.anchorErrorPixels = Math.hypot(projected.x - anchor.x, projected.y - anchor.y)
  assert(report.anchorErrorPixels < 3)
  await gesture(0, 30, 0)
  const turn = await view()
  report.turnDegrees = angleDelta(turn, zoom)
  assert(report.turnDegrees > 20 && Math.abs(turn.tiltDegrees - zoom.tiltDegrees) < .2)
  await gesture(0, 0, 36)
  const tilted = await view()
  report.tiltDegrees = tilted.tiltDegrees - turn.tiltDegrees
  assert(report.tiltDegrees > 4 && angleDelta(tilted, turn) < .2)
  await call('Emulation.setDeviceMetricsOverride', {mobile: true, width: 416, height: 640, deviceScaleFactor: 1.25})
  // CDP acknowledges the device resize before the browser delivers its
  // resize event. Observe the applied Viewer viewport on the local fixture.
  const started = Date.now()
  let viewport
  do {
    await sleep(50)
    viewport = await evaluate('window.__terraProductDemo.viewer.getStatus().viewport')
  } while (viewport.height <= viewport.width && Date.now() - started < 3000)
  report.resizeMs = Date.now() - started
  report.resizedWithin400Ms = report.resizeMs <= 400
  report.portrait = viewport.height > viewport.width
  report.dpr = viewport.devicePixelRatio
  assert(report.portrait && Math.abs(report.dpr - 1.25) < .01)
  const result = await evaluate('(async () => { const capture = await window.__terraProductDemo.finishDeviceReport();' +
    'return {profile:capture.session.profile, cleanup:capture.cleanup, blocked:window.__terraAerialProbe.blocked} })()')
  assert(!result.blocked && result.profile === 'mobile' && result.cleanup.coreDrained && !result.cleanup.physicalInFlight)
  report.profile = result.profile
}
