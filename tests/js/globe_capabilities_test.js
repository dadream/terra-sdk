const assert = require('assert')
const {sceneState} = require('../../sdk/js/runtime/scene_state')
const {LightweightViewerRuntime} = require('../../sdk/js/runtime/lightweight_viewer')
const {bindInteraction} = require('../../adapters/browser/interaction')
const {FrameCoordinator} = require('../../sdk/js/runtime/frame_coordinator')
const {TerrainNavigation} = require('../../sdk/js/terrain/terrain_navigation')
const {TerrainScene} = require('../../sdk/js/terrain/terrain_scene')
const {projectWorld} = require('../../sdk/js/api/viewer_api')

const identity = {projectionView:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}
assert.deepStrictEqual(projectWorld([.5,-.5,0],identity,
  {cssWidth:1920,cssHeight:1080,physicalWidth:1440,physicalHeight:810,devicePixelRatio:.75}),
  {x:1440,y:810,depth:0,visible:true},'Downscaled framebuffer changed CSS projection')

function ready() {
  return {resources: {achievedLodError: 1, requestedLodThreshold: 1.25},
    terrainSelection: {desiredViewRevision: 4, preparedViewRevision: 4, presentedViewRevision: 4},
    renderer: {draws: {submitted: 2}, textures: {}, quality: {covered: true, missingCount: 0,
      cameraCurrent: true, terrainSelectionCurrent: true, geometryTargetComplete: true,
      targetMet: true, resolvedMaxPixelError: 1, targetPixelError: 1.25, settled: true, quiescent: true},
    transition: {gpuSubmission: {pending: false}, handoff: {phase: 'presented'}}}}
}
const state = ready(), original = JSON.stringify(state)
assert.strictEqual(sceneState(state).ready, true)
assert.strictEqual(JSON.stringify(state), original, 'Reading status mutated scheduling state')
{
  const inconsistent=ready()
  inconsistent.renderer.quality.imageryCoherence={coherent:false,overlaps:1}
  const status=sceneState(inconsistent)
  assert(status.imagery.targetMet&&!status.ready)
  assert(status.limitationReasons.includes('imagery-coherence'))
  inconsistent.renderer.quality.imageryCoherence={coherent:true,overlaps:0,uniformLevel:10,measured:true}
  assert(sceneState(inconsistent).ready,'Independent coherence did not complete ready')
}
state.cameraMotion = {mode: 'idle', progress: 1, reason: 'flying_complete'}
state.renderer.quality.targetMet = false
state.renderer.quality.resolvedMaxPixelError = 12
assert.strictEqual(sceneState(state).camera.arrived, true)
assert.strictEqual(sceneState(state).ready, false, 'Camera arrival accepted incomplete imagery')

const runtime = {
  scene: {
    previewVersion:4,
    navigation: {phase: 'settled', version: 4, preparedVersion: 4, latest: {}, metrics: {}},
    pipeline: {displayedCut: {spec: {viewVersion: 4, achievedError: 1}}, queue: [], imageQueue: []},
    imageryWork: {}, submitted: 2, targetPixelError: 1.25
  },
  profile: {name: 'desktop'}, manifest: {texture: {}},
  budget: {lodThreshold: 1.25, devicePixelRatio: 1}, debugOptions: {},
  frameClock: {pendingState: () => ({})}, getView() {}, getTerrainState() {}
}
const groundWithImageryPending = sceneState(LightweightViewerRuntime.prototype.status.call(runtime))
{
  let diagnostic
  const viewer = Object.assign(Object.create(LightweightViewerRuntime.prototype), runtime, {
    scene:{...runtime.scene, navigation:{...runtime.scene.navigation}},
    options:{onDiagnostic(kind, detail) { diagnostic = {kind, ...detail} }},
    syncRegionalWarming() {}, publishState() {}
  })
  const error = Object.assign(Error('Tile failed ?tk=private&z=9'), {code:'image_http'})
  viewer.scene.imageryFailure = {version:4, images:viewer.scene.images, error}
  viewer.setStatus({phase:'imagery-limited', error})
  assert.deepStrictEqual(diagnostic, {kind:'imagery-limited', code:'image_http', message:'Tile failed ?tk=[redacted]&z=9'})
  assert.strictEqual(viewer.status().resources.reason, diagnostic.message)
  assert.strictEqual(viewer.status().error, null)
  const terrain = Error('Terrain failed token=private')
  viewer.scene.navigation.error = terrain
  viewer.setStatus({phase:'failed', error:terrain})
  assert.strictEqual(sceneState(viewer.status()).error, 'Terrain failed token=[redacted]')
  assert.strictEqual(viewer.status().resources.reason, 'Terrain failed token=[redacted]')
  assert.strictEqual(error.message, 'Tile failed ?tk=private&z=9')
  assert.strictEqual(terrain.message, 'Terrain failed token=private')
}
{
  const jobs = new Map()
  let submitted = 0
  const viewer = Object.assign(Object.create(LightweightViewerRuntime.prototype), {
    scene:{pipeline:{fading:true}}, hal:{validating:true, onValidationDraw() {}},
    frameClock:{invalidate() { ++submitted }, enqueueWork(key, fn, ms) {
      assert(ms > 0 && ms <= 17)
      jobs.set(key, fn)
    }}
  })
  viewer.requestPresentation(null, true)
  viewer.requestPresentation(null, true)
  assert.equal(jobs.size, 1)
  assert.equal(submitted, 0)
  viewer.requestPresentation()
  assert.equal(submitted, 1, 'Input and completed work must bypass a waiting fade')
  jobs.get('blend')()
  assert.equal(submitted, 2)
  viewer.scene.pipeline.fading = false
  jobs.get('blend')()
  assert.equal(submitted, 2, 'A finished transition must not redraw')
  viewer.scene.flightActive = true
  viewer.requestPresentation(null, true)
  assert.equal(submitted, 3, 'A flight keeps its display cadence')
  // A pending transfer or pixel readback has no draw validation hook.
  jobs.clear()
  viewer.hal.onValidationDraw = null
  viewer.scene.flightActive = false
  Object.assign(viewer.scene.pipeline, {fading:true, gpuFeedbackBytes:1024})
  viewer.requestPresentation(null, true)
  assert.equal(submitted, 3)
  assert.equal(jobs.size, 1)
  viewer.requestPresentation()
  assert.equal(submitted, 4, 'Input during a readback bypasses a queued fade')
  viewer.scene.pipeline.gpuFeedbackBytes = 0
  viewer.requestPresentation(null, true)
  assert.equal(submitted, 4, 'Waiting for a texture fence uses the same delay')
  viewer.hal.validating = false
  viewer.requestPresentation(null, true)
  assert.equal(submitted, 5, 'Normal fades resume after the pack buffer is released')
}
assert.strictEqual(groundWithImageryPending.terrain.targetMet, true)
assert.strictEqual(groundWithImageryPending.imagery.targetMet, false)
assert.strictEqual(groundWithImageryPending.ready, false)
{
  const viewer = {...runtime, scene:{...runtime.scene, pipeline:{
    ...runtime.scene.pipeline, inputCounts:() => ({active:2, queued:1}), physicalInFlight:4,
    queue:[{}], imageryInputs:new Array(6), decodeQueue:[], imageQueue:[]
  }}}
  const counts = () => LightweightViewerRuntime.prototype.status.call(viewer).renderer.textures
  assert.deepStrictEqual(counts(), {active:2, queued:6, pendingResources:0})
  viewer.scene.pipeline.terrainPhysicalInFlight = 2
  assert.equal(counts().active, 4, 'Terrain prefetch is counted by its owner outside the ordinary GET counter')
  viewer.scene.pipeline.terrainPhysicalInFlight = 0
  viewer.scene.regionalWarmingQueued = 18
  viewer.scene.pipeline.decodeQueue.push({})
  assert.equal(counts().queued, 7, 'Future warming work must not mask foreground GETs or decodes')
  viewer.scene.regionalWarmingActive = 2
  viewer.scene.pipeline.physicalInFlight = 3
  viewer.scene.pipeline.imageryInputs.length = 0
  assert.deepStrictEqual(counts(), {active:0, queued:0, pendingResources:0}, 'One active and one queued warm tile')
}
runtime.scene.previewVersion = null
assert.strictEqual(sceneState(LightweightViewerRuntime.prototype.status.call(runtime)).coverage.current,false,
  'An old projection was reported as current at a new preview')
runtime.scene.previewVersion = 4
// A previous cut's feasible-budget/source verdict belongs to its generation.
// Show a real current limitation, but not an obsolete one after input.
const limitedSpec = runtime.scene.pipeline.displayedCut.spec
Object.assign(limitedSpec,{imageryError:2,tileLimited:true,anchorLimited:true,sourceLimited:true})
runtime.scene.imageryWork = null
const statusOfRuntime = () => sceneState(LightweightViewerRuntime.prototype.status.call(runtime))
assert.strictEqual(statusOfRuntime().status,'capacity-limited')
runtime.scene.previewVersion = null
assert.deepStrictEqual(statusOfRuntime().limitationReasons,[])
runtime.scene.navigation.phase = 'limited'
assert.deepStrictEqual(statusOfRuntime().limitationReasons,[])
runtime.scene.previewVersion = 4
assert.strictEqual(statusOfRuntime().status,'capacity-limited')
runtime.scene.navigation.requested = true
assert.deepStrictEqual(statusOfRuntime().limitationReasons,[])

// A local pan changes geographic coordinates even for a one-pixel gesture.
// The renderer needs the previous detailed projection until its replacement
// is ready. Keeping coverage must not relabel it as current precision.
{
  const source = {}, images = {}, version = 4
  const camera = {longitude:116.5623, latitude:40.7486, targetHeight:6000, range:14000,
    yaw:0, tilt:0, model:0, width:880, height:517, verticalFov:Math.PI/6}
  let cancelled = 0
  const scene = Object.assign(Object.create(TerrainScene.prototype), {
    manifest:{transform:'cylindrical', radius:6378137}, preferVisible:true,
    source, images, groundGrid:{}, navigation:{version},
    pipeline:{rootCut:{spec:{source,images}}, rootForImages(){return this.rootCut}, renderHAL:{webgl2:true,setViewport(){}}},
    scheduleFrame(){}, cancelImagery(){++cancelled}
  })
  scene.preview(camera)
  scene.selectionProjection = scene.imageryProjection
  const spec = {camera,source,images,viewVersion:version,viewRestricted:true}
  const pan = {...camera, longitude:camera.longitude-.001}
  const before = cancelled
  scene.preview(pan)
  assert(scene.frame.reusesProjection(spec,false), 'A local pan discarded the displayed detailed cut')
  assert(scene.frame.reusesProjection(spec,true), 'A compatible pending cut was rejected during a local pan')
  assert.strictEqual(cancelled,before,'A compatible preview cancelled its existing imagery work')
  assert.strictEqual(scene.previewVersion,null)
  assert(!scene.frame.reusesProjection({...spec,viewVersion:version-1},true))
  assert(!scene.frame.reusesProjection({...spec,images:{}},false))
  assert(!scene.frame.reusesProjection({...spec,source:{}},false))
  scene.preview(pan, undefined, true)
  assert.strictEqual(cancelled,before+1,'A replacement selection retained obsolete imagery work')
  scene.preview({...pan, longitude:113.26, latitude:23.13})
  assert(!scene.frame.reusesProjection(spec,false),'A distant jump reused local detail')
  scene.preview({...pan, range:camera.range*2})
  assert(scene.frame.reusesProjection(spec,false),'A local zoom-out discarded world-space detail')
  scene.preview({...pan, tilt:-Math.PI/4})
  assert(scene.frame.reusesProjection(spec,false),'A local tilt discarded world-space detail')
  scene.preview({...pan, width:camera.width+1})
  assert(scene.frame.reusesProjection(spec,false),'A local viewport change discarded overlapping detail')
  const seam = {...camera, longitude:179.9999}
  scene.preview({...seam,longitude:-179.9999})
  assert(scene.frame.reusesProjection({...spec,camera:seam},false),'Antimeridian pan lost local detail')
  const tilted = {...camera, tilt:-Math.PI/4}
  scene.preview({...tilted,latitude:tilted.latitude+.002})
  assert(scene.frame.reusesProjection({...spec,camera:tilted},false),'Oblique local pan lost local detail')
}

const listenerError = Error('Flight listener failed')
let reported
const awaitingRoot = {options: {}, platform: {reportError: error => { reported = error }},
  initialFlightSurface() { throw listenerError }}
LightweightViewerRuntime.prototype.finishInitialFlightWait.call(awaitingRoot, 25)
assert.strictEqual(awaitingRoot.initialFlightSurface, null)
assert.strictEqual(reported, listenerError)

state.renderer.quality.limitationReasons = ['source-level']
assert.strictEqual(sceneState(state).status, 'source-limited')
assert.strictEqual(sceneState(state).ready, false)
state.resources.limitedByCapacity = true
assert.strictEqual(sceneState(state).status, 'capacity-limited')
for (const change of [s => {s.terrainSelection.presentedViewRevision = 3},
  s => {s.renderer.transition.gpuSubmission.pending = true},
  s => {s.cameraGround = {demand: {active: true, revision: 2, pending: true}}},
  s => {s.renderer.quality.resolvedMaxPixelError = Infinity},
  s => {s.paused = true}, s => {s.error = 'failure'}]) {
  const s = ready(); change(s); assert.strictEqual(sceneState(s).ready, false)
}

// DOM cancellation must never become pointer-up inertia; wheel units and all
// listeners/captures belong to this optional binding, not the application.
const listeners = new Map(), pointers = new Set(), calls = []
const canvas = {addEventListener(k, fn) {listeners.set(k, fn)}, removeEventListener(k) {listeners.delete(k)},
  getBoundingClientRect: () => ({left: 10, top: 20, height: 600}),
  setPointerCapture: id => pointers.add(id), hasPointerCapture: id => pointers.has(id),
  releasePointerCapture: id => pointers.delete(id)}
const viewer = {camera: {getView: () => ({schema: 'terra.view-state.v2'})}, interaction: {}}
for (const name of ['begin', 'update', 'end', 'wheel', 'cancel']) viewer.interaction[name] = p => calls.push([name, p])
let received = 100
const binding = bindInteraction(viewer, canvas, {now: () => received, onStart() {received += 4}})
const event = {pointerId: 1, clientX: 110, clientY: 220, timeStamp: 90, preventDefault() {}}
listeners.get('pointerdown')(event)
assert.deepStrictEqual(calls[0][1].pointers, [{id: 1, x: 100, y: 200}])
listeners.get('pointercancel')(event)
assert.strictEqual(calls[calls.length - 1][0], 'cancel')
assert.strictEqual(pointers.size, 0)
listeners.get('wheel')({...event, deltaY: 3, deltaMode: 1})
assert.strictEqual(calls[calls.length - 1][1].deltaPixels, 48)
assert.strictEqual(calls[calls.length - 1][1].timeMs, 90)
assert.strictEqual(calls.at(-1)[1].receivedAtMs, 104, 'Wheel timing must include work in the start hook')
listeners.get('pointerdown')(event)
binding.destroy(); binding.destroy()
assert.strictEqual(listeners.size, 0)
const early = bindInteraction(viewer, Object.assign(canvas, {onpointerrawupdate:null}), {earlyMouse:true, now: () => 100})
listeners.get('pointerdown')(event)
const startCalls = calls.length
const sample = {...event, pointerType:'mouse', buttons:1, clientX:112, timeStamp:92}
listeners.get('pointerrawupdate')(sample)
listeners.get('pointermove')({...event, clientX:111, timeStamp:91})
listeners.get('pointermove')(sample)
assert.strictEqual(calls.length, startCalls + 1)
assert.strictEqual(calls.at(-1)[1].timeMs, 92)
assert.strictEqual(calls.at(-1)[1].receivedAtMs, 100)
listeners.get('pointermove')({...sample, clientX:115, timeStamp:94})
assert.strictEqual(calls.length, startCalls + 2)
listeners.get('pointercancel')(event)
listeners.get('pointerdown')(event)
listeners.get('pointerrawupdate')({...sample, pointerType:'touch'})
listeners.get('pointermove')(sample)
assert.strictEqual(calls.length, startCalls + 5)
early.destroy()
assert.strictEqual(listeners.size, 0); assert.strictEqual(pointers.size, 0)

let now = 100, frame, submitted = false
const clock = new FrameCoordinator({now: () => now, requestFrame(fn) {frame = fn; return 1},
  cancelFrame() {frame = null}, render: () => submitted})
clock.markInput(20, 94); clock.markInput(90, 99); clock.invalidate(); frame()
assert.strictEqual(clock.snapshot(true).receivedToSubmit.count, 0)
assert.strictEqual(clock.snapshot(true).inputToSubmit.count, 0, 'No draw recorded as an input response')
submitted = true; now = 120; clock.invalidate(); frame()
assert.strictEqual(clock.snapshot(true).inputToSubmit.lastMs, 100, 'Merged input lost its oldest timestamp')
assert.strictEqual(clock.snapshot(true).inputToApply.maximumMs, 80)
assert.strictEqual(clock.snapshot(true).receivedToSubmit.lastMs, 26)
clock.markInput(110, 118); clock.setPaused(true); clock.setPaused(false)
now = 1000; clock.invalidate(); frame()
assert.strictEqual(clock.snapshot(true).inputToSubmit.count, 1, 'Pause retained a stale input marker')
for (const invalid of [undefined, 950, 1001, NaN]) {
  clock.markInput(980, invalid); clock.markInput(985, 995); clock.invalidate(); frame()
}
assert.strictEqual(clock.snapshot(true).inputToSubmit.count, 5)
assert.strictEqual(clock.snapshot(true).receivedToSubmit.count, 1, 'Paired different inputs or accepted wrong clock')
clock.markInput(980, 988); clock.resetMetrics(); clock.invalidate(); frame()
assert.strictEqual(clock.snapshot(true).receivedToSubmit.count, 0)
clock.destroy()
function createPreviewTestRuntime() {
  let now = 0, quietAt, angle, nextTimer = 0
  const pending = new Map(), selected = []
  const viewer = Object.create(LightweightViewerRuntime.prototype)
  const images = {}
  viewer.profile = {name:'desktop', maxHorizonFragments:150}
  viewer.budget = {lodThreshold:.001, terrainPixelError:1.25, devicePixelRatio:1}
  viewer.manifest = {radius:6378137}
  viewer.options = {}
  viewer.tasks = {cameraPreviewDeadline: () => quietAt, isPreviewActive: () => now < quietAt}
  viewer.scene = {flightActive:false, images, navigation:{version:5},
    pipeline:{surfaceStage:{state:'ready', spec:{viewVersion:5, images, viewRestricted:true}}},
    frame:{reusesProjection:() => true},
    setView: (camera, _threshold, budget) => selected.push([now, camera.yaw, Boolean(budget?.continuous)])}
  viewer.cameraInput = () => ({yaw:angle, tilt:0, range:10000, longitude:117, latitude:36})
  viewer.guardCamera = () => null
  viewer.frameClock = new FrameCoordinator({
    now:() => now, requestFrame:() => {}, cancelFrame:() => {},
    setTask(callback, delay) {
      const id = ++nextTimer
      pending.set(id,{callback, at:now+delay})
      return id
    },
    clearTask: id => pending.delete(id)
  })
  function advance(target) {
    for (;;) {
      const next = Array.from(pending).sort((a,b) => a[1].at - b[1].at)[0]
      if (!next || next[1].at > target) break
      const [id,timer] = next
      now = timer.at
      pending.delete(id)
      timer.callback()
    }
    now = target
  }
  function preview(at, value) {
    advance(at)
    quietAt = at+50
    angle = value
    viewer.scheduleInteractionRefresh(false,true)
  }
  return {advance, preview, viewer, selected}
}
{
  for (const end of ['keep','rotate','release','jump','zoom','pan','layout','turn','pitch','cancel']) {
    const {advance, preview, viewer, selected} = createPreviewTestRuntime()
    viewer.interactionActive = true
    const scene = viewer.scene
    scene.view = scene.pipeline.surfaceStage.spec.camera = {range:10000,latitude:36,longitude:117,tilt:1,yaw:0}
    if (end === 'layout' || end === 'cancel') {
      scene.navigation.work = {cancelled:end === 'cancel'}
      scene.pipeline.surfaceStage = null
      scene.selectionProjection = {camera:{...scene.view, longitude:117.000000000001}}
    }
    preview(0, 0)
    advance(10)
    if (end === 'jump') scene.frame.reusesProjection = () => false
    if (end === 'zoom') scene.view = {...scene.view,range:7000}
    if (end === 'turn') scene.view = {...scene.view,yaw:0.2}
    if (end === 'pitch') scene.view = {...scene.view,tilt:1.02}
    if (end === 'keep' || end === 'layout') scene.view = {...scene.view,yaw:0.04}
    if (end === 'pan') scene.view = {...scene.view,longitude:117.00001}
    preview(95, .15)
    advance(110)
    const early = ['jump','zoom','pan','turn','pitch','cancel'].includes(end)
    assert.equal(selected.length, early ? 2 : 1)
    if (end === 'rotate') scene.pipeline.surfaceStage = null
    if (end === 'release') {
      viewer.interactionActive = false
      viewer.scheduleRefresh(true)
    }
    advance(275)
    assert.equal(selected.length, 2, end)
    const [at, angle] = selected[1]
    assert.equal(angle, .15)
    if (end === 'keep' || end === 'layout') assert(at >= 250 && at < 267)
    if (end === 'release') assert.equal(at, 110)
    if (end === 'rotate') assert(at < 128)
    viewer.frameClock.destroy()
  }
}
{
  const {advance, preview, selected} = createPreviewTestRuntime()
  preview(32, 1)
  preview(64, 2)
  advance(113)
  assert.deepEqual(selected, [])
  advance(114)
  assert.deepEqual(selected, [[114, 2, false]], 'Preserved stage must yield at the final public preview deadline')
}
{
  const {advance, preview, selected} = createPreviewTestRuntime()
  for (let at=32; at<=128; at+=32) preview(at, at)
  advance(131)
  assert.deepEqual(selected, [])
  advance(132)
  assert.deepEqual(selected, [[132, 128, false]], 'Continued setters must retain the bounded 100 ms periodic cadence')
  advance(200)
  assert.equal(selected.length, 1, 'A selected camera has no leftover quiet timer')
}
{
  const {advance, preview, viewer, selected} = createPreviewTestRuntime()
  preview(32, 3)
  advance(40)
  viewer.refresh()
  advance(180)
  assert.deepEqual(selected, [[40, 3, false]], 'An independent refresh resolves the outstanding preview')
}
{
  const {advance, preview, viewer, selected} = createPreviewTestRuntime()
  viewer.interactionActive = true
  preview(32, 3)
  advance(32)
  assert.deepEqual(selected, [[32, 3, true]], 'First continuous drag refresh selects immediately without waiting')
  preview(64, 3.01)
  advance(131)
  assert.equal(selected.length, 1)
  advance(132)
  assert.deepEqual(selected, [[32, 3, true], [132, 3.01, true]], 'Continuous drag retains 100 ms streaming cadence')
}
async function testResidentTerrainLanding() {
  const threshold = Math.fround(.0005)
  const destination = {longitude:113.2644, latitude:23.1291, targetHeight:125, range:14000,
    tilt:0, yaw:0, model:0, verticalFov:Math.PI/6, width:1280, height:757}
  const start = {...destination, longitude:116.4074, latitude:39.9042}
  const navigation = new TerrainNavigation({
    source:{}, recordUrl:() => '', publish:() => {},
    pipeline:{core:{onCaptureRelease:() => () => {}}, onSurfaceChange:() => () => {}}
  })
  navigation.root = {}
  navigation.converge = async ({threshold}, version) => {
    navigation.displayVersion = version
    navigation.displayError = Math.fround(threshold)
    return true
  }
  const scene = {
    navigation, flightActive:false, manifest:{radius:6378000}, preferVisible:true, targetPixelError:1.25,
    maxHorizonFragments:150, adapter:{maximumDepth:12, source:{tile_size:256}}, images:{}, pipeline:{rootCut:{}},
    selectTerrain:TerrainScene.prototype.selectTerrain
  }
  for (const pose of [destination, start]) {
    scene.selectTerrain(pose, threshold, {})
    assert.strictEqual(await navigation.whenIdle(), 'settled')
  }
  scene.flightActive = true
  for (const longitude of [116, 115, 114]) {
    scene.selectTerrain({...destination, longitude}, threshold, {})
    assert.strictEqual(await navigation.whenIdle(), 'settled')
  }
  assert.deepStrictEqual(navigation.recentViews.map(entry => entry.camera), [start, destination])
  assert(!navigation.findResidentView({...destination, targetHeight:0}, threshold))
  assert(!navigation.findResidentView({...destination, width:1279}, threshold))
  assert(!navigation.findResidentView(destination, threshold/2))

  // M3 removes legacy updateFlightLanding/prepareLanding in favor of HorizonBaseRing
  // budget forwarding and edge-triggered idle regional warming.
  assert.strictEqual(LightweightViewerRuntime.prototype.updateFlightLanding, undefined)
  const warmStates = [], viewBudgets = []
  const runtimeScene = {
    flightActive:false, interactionActive:false, images:scene.images, previewVersion:1,
    imageryWork:null, imageryFailure:null, targetPixelError:1.25, navigation:{version:1, phase:'settled', latest:null},
    pipeline:{interactionActive:false, fading:false, surfacePendingUploads:0, surfaceLost:false,
      displayedCut:{spec:{images:scene.images, viewVersion:1, achievedError:threshold, imageryError:1.0, imageryCoherence:{coherent:true}}}},
    setRegionalWarmingReady(ready) { warmStates.push(ready) },
    manifest:scene.manifest, maxHorizonFragments:150, adapter:scene.adapter,
    setView(input, thr, budget) { TerrainScene.prototype.selectTerrain.call(this, input, thr, budget) }
  }
  runtimeScene.navigation.setView = (_, __, {horizonBaseRing, maxHorizonFragments, continuous, terminalCurvatureOnly}) => {
    assert.equal(terminalCurvatureOnly, true)
    viewBudgets.push({horizonBaseRing, maxHorizonFragments, ...(continuous ? {continuous} : {})})
  }
  const viewer = Object.assign(Object.create(LightweightViewerRuntime.prototype), {
    scene:runtimeScene, options:{}, profile:{name:'desktop', maxHorizonFragments:150}, manifest:scene.manifest,
    budget:{lodThreshold:threshold, terrainPixelError:1.25, devicePixelRatio:1},
    destroyed:false, paused:false, interactionActive:false, tasks:{},
    cameraInput:() => destination, guardCamera:() => null, publishState:() => {},
    frameClock:{now:() => 100, markCamera:() => {}}
  })
  viewer.refresh(true)
  assert.deepStrictEqual(viewBudgets.at(-1), {horizonBaseRing:true, maxHorizonFragments:150, continuous:true})
  viewer.setInteractionActive(true, false)
  assert.strictEqual(runtimeScene.interactionActive, true)
  assert.strictEqual(runtimeScene.pipeline.interactionActive, true)
  viewer.setInteractionActive(false, false)
  assert.strictEqual(runtimeScene.interactionActive, false)
  assert.strictEqual(runtimeScene.pipeline.interactionActive, false)
  assert.strictEqual(warmStates.at(-1), true)
  viewer.setInteractionActive(true, true)
  assert.strictEqual(runtimeScene.flightActive, true)
  assert.strictEqual(warmStates.at(-1), false)
  viewer.refresh(false)
  assert.deepStrictEqual(viewBudgets.at(-1), {horizonBaseRing:false, maxHorizonFragments:150})
}

testResidentTerrainLanding().then(() => {
  console.log('Scene precision, flight landing, browser input ownership and response metric boundaries passed')
}, error => {
  console.error(error)
  process.exitCode = 1
})
