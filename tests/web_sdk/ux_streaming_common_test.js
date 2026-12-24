'use strict'

const assert = require('node:assert/strict')
const {bindInteraction} = require('../../adapters/browser/interaction')
const {TerraInteractionController} = require('../../sdk/js/interaction/terra_interaction_controller')
const mouseSamples = require('./mouse_samples')
const {analyzeInputLatency, analyzeProgressiveSteps, analyzeZoomProgress, buildBootstrapScript, compareTiltForeground, domInputGate,
  mixedProgressGate, observeInputs, observeFixedPose, summarizeNetworkWindow, TARGET_GATES} = require('./ux_streaming_common')

const move = (type, x, at, pointerId = 1) => ({type, x, y: 0, at, pointerId})
const first = move('pointerrawupdate', 3, 7)
const second = move('pointerrawupdate', 5, 9)
const coalesced = move('pointermove', 5, 13)
const fallback = move('pointermove', 7, 20)
assert.deepEqual(mouseSamples([first, second, coalesced, fallback]), [first, second, fallback])
assert.deepEqual(mouseSamples([coalesced, fallback]), [coalesced, fallback])
assert.deepEqual(mouseSamples([second, move('pointerup', 5, 10), coalesced]), [second, coalesced])
assert.equal(mouseSamples([second, move('pointermove', 5, 13, 2)]).length, 2)

const label = 'zoom'
const input = analyzeInputLatency(
  [{label, type: 'wheel', trusted: true, input: 10, at: 40}],
  [{label, input: 10, at: 41, applied: 42}],
  [{label, at: 44}], label)
assert.equal(input.allTrusted, true)
assert.equal(input.dispatchMs.p95, 30)
assert.equal(input.queueMs.p95, 1)
assert.equal(input.applyAndSubmitMs.p95, 3)
assert.equal(input.eventToSubmitMs.p95, 4)
// Browser dispatch stays inside the end-to-end latency used by the gate.
assert.equal(input.flushToSubmitMs.p95, 34)
assert.equal(domInputGate('sdk', input, 16.7).passed, false) // no matched camera

// Exercise the browser observer with the real input binding/controller.
// No frame clock, timers, browser, or GL driver is needed.
const standardBootstrap = buildBootstrapScript(''), mixedBootstrap = buildBootstrapScript('', true, true)
assert.ok(!standardBootstrap.includes('observeFixedPose'))
assert.ok(mixedBootstrap.includes('observeFixedPose'))
new Function(standardBootstrap)
new Function(mixedBootstrap)

// Swapping foreground levels leaves the histogram unchanged but moves a
// two-level blur to a different screen pixel. Row 0 is the near foreground.
const base = {width: 4, height: 3, pixels: 4, images: {}, generation: 2, pose: 'a'}
const point = {...base, levels: Uint8Array.of(13, 15, 14, 15)}
const rgba = new Uint8Array(4 * 12)
for (const [i, z] of [15, 13, 15, 14].entries()) rgba.set([1, z + 1, 1, 255], i * 4)
const detail = compareTiltForeground({release: point,
  camera: {...point, pose: 'b'}, sized: {...point, width: 2, height: 6},
  switched: {...point, images: {}}, source: {...point, generation: 3},
  partial: {...point, unavailable: 'incomplete-foreground'}}, base, rgba)
assert.deepEqual(detail.release, {pixels: 4, exactlyOneLevel: 1, atLeastTwoLevels: 1,
  atLeastOneLevel: 2, atLeastOneLevelPct: 50,
  exactlyOneLevelPct: 25, atLeastTwoLevelsPct: 25})
assert.equal(detail.camera.unavailable, 'different-camera')
assert.equal(detail.sized.unavailable, 'different-size')
assert.equal(detail.switched.unavailable, 'different-source')
assert.equal(detail.source.unavailable, 'different-source')
assert.equal(detail.partial.unavailable, 'incomplete-foreground')
assert.equal(compareTiltForeground({release: point}, {...base, unavailable: 'incorrect-source'}, rgba)
  .release.unavailable, 'incorrect-source')
assert.equal(JSON.stringify(detail).includes('levels'), false)

// A 17 x 9 foreground gives the first cell four pixels and the last just one.
{
  const final = {...base, width: 17, height: 26, pixels: 153}
  const levels = new Uint8Array(final.pixels).fill(15)
  for (const i of [0, 1, 152]) levels[i] = 13
  for (const i of [17, 2, 19]) levels[i] = 14
  const samples = {plus1500ms: {...final, levels}}
  const raw = new Uint8Array(4 * final.pixels).fill(16)
  const pair = compareTiltForeground(samples, final, raw).plus1500ms
  assert.equal(pair.atLeastOneLevel, 6)
  assert.equal(pair.atLeastTwoLevels, 3)
  assert.deepEqual(pair.localGrid.atLeastOneLevel, [3, 2, ...new Array(125).fill(0), 1])
  assert.deepEqual(pair.localGrid.atLeastTwoLevels, [2, ...new Array(126).fill(0), 1])
  samples.plus1500ms.unavailable = 'incomplete-foreground'
  assert.deepEqual(compareTiltForeground(samples, final, raw).plus1500ms, {unavailable: 'incomplete-foreground'})
}

let clock, pose = {range: 100, yaw: 0}
const state = {phase: label, events: [], flushes: []}, frames = []
const scene = {view: pose, frame: {projection: [], eyeOrigin: []}, snapshot: {}}
const camera = {
  getView: () => pose, panBy() {}, zoomBy() {}, orbitBy() {},
  applyInteraction(c) {
    pose = scene.view = {range: pose.range * c.zoomScale, yaw: pose.yaw + c.headingDegrees}
    scene.frame = {projection: [], eyeOrigin: []}
    scene.snapshot = {}
  }
}
const ctrl = new TerraInteractionController(camera, {requestFrame: () => 1, cancelFrame() {}, setTimer: () => 1, clearTimer() {}})
const viewer = {camera, interaction: ctrl, interactionController: ctrl, runtime: {cameraInput: () => pose, scene}}
const listeners = {}
const canvas = {
  onpointerrawupdate: null, setPointerCapture() {}, getBoundingClientRect: () => ({left: 0, top: 0}),
  addEventListener(name, fn) { (listeners[name] ||= []).push(fn) }, removeEventListener() {}
}
const now = () => clock
const receipt = observeInputs(state, viewer, canvas, now)
const binding = bindInteraction(viewer, canvas, {now, earlyMouse: true})
function dispatch(type, timeStamp, at, clientX) {
  clock = at
  for (const fn of listeners[type]) fn({type, timeStamp, isTrusted: true, button: 2, buttons: 2, clientX,
    clientY: 0, pointerType: 'mouse', pointerId: 1, deltaY: -120, preventDefault() {}})
}
const draw = (at, options = {}) => frames.push({label, at, inputBatch: receipt({...scene.frame, snapshot: scene.snapshot, draws: [{}], ...options})})
const sample = () => analyzeInputLatency(state.events, state.flushes, frames, label)
dispatch('wheel', 10, 40, 0)
dispatch('wheel', 10, 42, 0) // coalesced, same timestamp but two arrivals
clock = 43; ctrl.flush()
draw(44, {projection: []})
draw(45, {draws: []})
draw(46, {snapshot: {}})
assert.equal(domInputGate('sdk', sample(), 16.7).passed, false)
draw(47)
const zoom = sample()
assert.deepEqual(zoom.receipts.map(e => e.dom), [40, 42])
assert.equal(zoom.effectiveDispatchMs.p95, 32)
assert.equal(zoom.domToSubmitMs.p95, 7)
assert.equal(zoom.timestampToSubmitMs.p95, 37)
assert.equal(domInputGate('sdk', zoom, 16.7).passed, true)
dispatch('pointerdown', 49, 50, 0)
dispatch('pointerrawupdate', 52, 53, 10)
clock = 54; ctrl.flush()
const prior = pose
dispatch('pointerrawupdate', 55, 56, 20)
clock = 57; ctrl.flush()
dispatch('pointermove', 56, 58, 20) // late duplicate, ignored by the binding
scene.view = prior
draw(59)
assert.equal(sample().complete, false)
scene.view = pose
draw(60) // two flushes, one draw of their combined pose
dispatch('pointerup', 61, 62, 22) // final displacement was delivered on release
draw(82)
const drag = sample()
assert.deepEqual(drag.receipts.slice(2).map(e => [e.type, e.submitted]),
  [['pointerrawupdate', 60], ['pointerrawupdate', 60], ['pointerup', 82]])
assert.equal(drag.complete, true)
assert.equal(drag.domToSubmitMs.p95, 20)
assert.equal(domInputGate('sdk', drag, 16.7).passed, false)
binding.destroy()
ctrl.destroy()

// A source switch and pullback may refine below a previous zoom peak. Keep
// the full-gesture gate unchanged and expose the tail as a separate diagnostic.
const level = (at, z) => ({at, sig: String(z), cutId: 1, maxImageryLevel: z, meanImageryLevel: z})
const mixed = [level(10, 15), level(20, 7), level(30, 12), level(40, 14)]
const full = analyzeProgressiveSteps(mixed, 0, 100, level(0, 14))
assert.equal(full.progressiveStepCount, 1)
assert.equal(full.maxVisualFreezeMs, 90)
assert.equal(analyzeProgressiveSteps(mixed, 20, 100, mixed[1]).progressiveStepCount, 2)

// The fixed-pose check uses only the final depth-tested regions. A whole
// patch may refine into subtiles, and four off-screen draws never count.
const oracle = {}
new Function('window', require('node:fs').readFileSync(require.resolve('./pan_quality_oracle'), 'utf8'))(oracle)
function tailEvidence(samples, {changeSource, splitEnd, incomplete, zoom} = {}) {
  const source = {id: 'tianditu-img-c', maximum_level: 17}
  const scene = {imageryVersion: 2, images: {}, adapter: {source}, snapshot: {}}
  const plan = {spec: {images: scene.images, id: 5}}
  const tail = observeFixedPose(scene, key => key ? Number(key.split('/')[2]) : -1)
  const draws = Array.from({length: 12}, () => ({}))
  const eyeOrigin = [1, 2, 3]
  let frame
  for (const [at, n, eye = 1, fading = false] of samples) {
    eyeOrigin[0] = eye
    draws.forEach((draw, i) => {
      if (splitEnd && i === 8) {
        draw.subtiles = at >= splitEnd
          ? [{wholePatch: true, textureKey: 'imagery/2/14/0/8', count: incomplete ? 9 : 6}]
          : [13, 15].map((z, subCol) => ({k: 1, subCol, subRow: 0, count: 3, textureKey: 'imagery/2/' + z + '/0/8'}))
        return
      }
      const base = 'imagery/2/12/0/' + i
      draw.subtiles = i < n || i >= 8 && at > 0
        ? [{k: 2, subCol: 1, subRow: 3, textureKey: 'imagery/2/14/0/' + i,
            previousTexture: fading, previousTextureKey: base, mix: fading ? 0.5 : 1}]
        : [{wholePatch: true, textureKey: base}]
    })
    frame = {draws, eyeOrigin, projection: [1, 2], snapshot: scene.snapshot}
    tail.submit(frame, plan, at)
  }
  if (changeSource) scene.imageryVersion++
  const visible = []
  const tags = [null, ...draws.map(draw => ({draw, part: draw.subtiles[0], texture: draw.subtiles[0].textureKey,
    terrain: 10, imagery: 14, match: 1}))]
  const width = splitEnd ? 28 : 8
  const raw = new Uint8Array(width * 4)
  for (let i = 0; i < width; ++i) raw.set([Math.min(9, i + 1), 0, 0, 255], i * 4)
  const {all} = oracle.panQualityCounts(raw, width, 1, tags, (item, count) => visible.push({...item, count}))
  return tail.finish(frame, plan, visible, all.covered, zoom)
}
const smooth = [[0, 0], [30, 0], [45, 4, 1, true], [100, 4], [240, 8]]
const progress = tailEvidence(smooth)
assert.equal(progress.finalTargets, 8)
assert.deepEqual(progress.steps.map(s => s.at), [100, 240])
assert.equal(tailEvidence(smooth, {changeSource: true}).verified, false)
assert.deepEqual(tailEvidence([[0, 0], [50, 4], [90, 0], [100, 4], [200, 8]]).steps.map(s => s.at), [200])
assert.deepEqual(tailEvidence([[0, 0], [50, 4], [90, 4, 2], [200, 8, 2]]).steps.map(s => s.at), [200])
assert.equal(progress.readyAt, 240)
assert.equal(mixedProgressGate(progress, 1, 601).passed, false) // earlier pose
assert.equal(mixedProgressGate(undefined, 0, 100).passed, false) // no identity pass
const single = tailEvidence([[0, 0], [600, 8], [1200, 8]])
assert.equal(single.readyAt, 600)
assert.equal(mixedProgressGate(single, 0, 1200).passed, true) // work continued after visible completion
assert.equal(mixedProgressGate(tailEvidence([[0, 0], [601, 8]]), 0, 1200).passed, false)
assert.equal(mixedProgressGate(tailEvidence([[0, 0], [100, 4], [601, 8]]), 0, 1200).passed, true)
assert.equal(mixedProgressGate(progress, null, 601).passed, false)
assert.equal(mixedProgressGate(tailEvidence([[0, 0], [100, 4], [640, 8]]), 0, 601).passed, false)

// A large stationary region with mixed L13/L15 subsets does not mask
// improvements elsewhere. A simultaneous potential downgrade still does.
const splitSequence = [[0, 0], [100, 4], [200, 8], [300, 8]]
const split = tailEvidence(splitSequence, {splitEnd: 300})
assert.equal(split.splitPixels, 20)
assert.equal(split.eligibleTargets, 8)
assert.deepEqual(split.steps.map(s => s.at), [100, 200])
assert.deepEqual(tailEvidence(splitSequence, {splitEnd: 200}).steps.map(s => s.at), [100])
const missing = tailEvidence(splitSequence, {splitEnd: 300, incomplete: true})
assert.equal(missing.uncertainPixels, 20)
assert.deepEqual(missing.steps, [])

// One visible tile can improve between historical steps. Restoring the
// previous high and waiting for background work must not create extra gains.
const zoomTail = tailEvidence([[40, 0], [100, 4], [140, 0], [180, 4], [220, 5], [530, 8], [910, 8]], {zoom: true})
const settled = {settled: true, at: 950, lastFrame: {at: 910}, cutId: 5}
const zoomInput = {complete: true, receipts: [{submitted: 5}, {submitted: 15}]}
assert.deepEqual(zoomTail.gains.map(g => [g.at, g.improvedPixels]), [[100, 4], [220, 1], [530, 3]])
assert.deepEqual(analyzeZoomProgress(zoomTail, zoomInput, settled, 10), {
  verified: true, lastSubmitAfterReleaseMs: 5, firstFixedFrameMs: 25, firstGainMs: 85, visibleTargetMs: 515,
  gainCount: 3, maxVisibleGainGapMs: 310, longestGapAfterSubmitMs: [205, 515],
  targetToLastDrawMs: 380, targetToSettledPollMs: 420
})
assert.equal(analyzeZoomProgress(zoomTail, {complete: false}, settled, 10).verified, false)
assert.equal(analyzeZoomProgress(zoomTail, zoomInput, {...settled, cutId: 6}, 10).verified, false)
assert.equal(analyzeZoomProgress(undefined, zoomInput, settled, 10).verified, false)
const ambiguous = tailEvidence([[40, 0], [100, 8], [150, 8]], {zoom: true, splitEnd: 150})
const bounds = analyzeZoomProgress(ambiguous, zoomInput, settled, 10)
assert.equal(bounds.reason, 'ambiguous-pixel-history')
assert.deepEqual(bounds.visibleTargetWindowMs, [85, 135])
assert.equal(bounds.targetToSettledPollMinMs, 800)
assert.equal(bounds.maxVisibleGainGapMs, undefined)
const late = tailEvidence([[40, 0], [450, 4], [480, 8]], {zoom: true})
assert.equal(analyzeZoomProgress(late, zoomInput, settled, 10).maxVisibleGainGapMs, 410)
const instant = analyzeZoomProgress(tailEvidence([[40, 8]], {zoom: true}), zoomInput, settled, 10)
assert.equal(instant.firstGainMs, null)
assert.equal(instant.maxVisibleGainGapMs, 0)

const request = {kind: 'imagery', label, status: 200, level: 10, startAt: 4, endAt: 12, durationMs: 8}
const {windows} = summarizeNetworkWindow([
  {...request, startAt: 2, endAt: 18, durationMs: 16},
  request,
  {...request, label: 'other', endAt: 19},
  {...request, aborted: true, endAt: 20},
  {...request, endAt: 21},
  {...request, kind: 'terrain', status: 404}
], label, 10, 20, [[1, 1, 3], [2, 4, 10], [4, 7, 12], [9, 10, 15], [17, 18, 21]])
assert.deepEqual(windows.imageryTransfers, {count: 3, peak: 2, occupiedMs: 16, packedMs: 8})
assert.deepEqual(windows.imagery, {
  completed: 2, firstStartMs: -8, lastStartMs: -6, p95EndMs: 8, lastEndMs: 8, afterLastMs: 2
})
assert.equal(windows.terrain, null)
const streamed = summarizeNetworkWindow([
  {...request, batch:4, origin:100, upstreamStart:0, upstreamEnd:6, bytes:6},
  {...request, batch:4, origin:100, upstreamStart:2, upstreamEnd:5, bytes:3},
  {...request, batch:5, origin:106, status:404, upstreamStart:0, upstreamEnd:2, bytes:0},
  {...request, batch:5, status:0, aborted:true, bytes:0}
], label, 10, 20)
assert.equal(streamed.imagery200, 2)
assert.equal(streamed.imageryAborted, 1)
assert.deepEqual(streamed.windows.batch, {requests:2, tiles:4, aborted:1, errors:1, bytes:9,
  failures:{404:1}, upstream:{count:3, peak:2, occupiedMs:11, packedMs:5.5}})
const failed = summarizeNetworkWindow([0, 502, 504, 504].map(status =>
  ({...request, status, batch:4, bytes:0})), label, 10, 20)
assert.deepEqual(failed.windows.batch.failures, {0:1, 502:1, 504:2})
assert.equal(TARGET_GATES.tiltHorizon.peakGpuGeometryMiBMax, 30)
assert.equal(TARGET_GATES.tiltHorizon.peakGpuTotalMiBMax, 240)
console.log('UX input timing, fixed-pose progress, request windows and M3 GPU thresholds passed')
