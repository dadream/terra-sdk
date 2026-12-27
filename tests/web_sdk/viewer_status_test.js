'use strict'
const assert = require('assert')
const status = require('../../apps/site/demo/viewer_status')

const stats = {
  tasks: {maximumAtomicMs: 1.97, maximumAtomicOperation: 'core-step'},
  resources: {terrainCache: {http200: 12, http404: 2}, inputWorkspaceBytes: 1572864, lruBytes: 1048576},
  imagery: {resident: 11, loading: 3, cacheHits: 4, targetTiles: 5, evictions: 2},
  renderer: {lastSubtileDrawCalls: 21, subtileIndexBytes: 524288}
}
const lines = status.streamingLines(stats, key => key.split('.').pop())
assert.deepStrictEqual(lines, ['atomic 2.0 ms · core-step', 'terrain HTTP 200/404 12/2',
  'residency 11/3 · tileHits 80.0%', 'subtiles 21 · evictions 2',
  'workspace 1.5 MiB · LRU 1.0 MiB', 'staticIndex 0.5 MiB'])
const storage = {nodes: 8192, maximumNodes: 8192, recordBytes: 4919328, maximumRecordBytes: 20 << 20,
  heightBytes: 58773000, maximumHeightBytes: 80 << 20, pendingHeights: 22}
assert.deepStrictEqual(status.streamingLines({...stats, navigation:{storage}},
  key => key.split('.').pop()).slice(2, 4), ['terrainNodes 8192/8192 · pendingHeights 22',
    'terrainRecords 4.7/20.0 MiB · terrainHeights 56.1/80.0 MiB'])
stats.imagery.targetTiles = 0
assert(status.streamingLines(stats, key => key)[2].endsWith('—'))
assert(status.streamingLines({...stats, imagery: {...stats.imagery, targetTiles: 5, cacheHits: undefined}},
  key => key)[2].endsWith('—'))
stats.imagery.streams = {active:2, pending:7, received:90, errors:1, cancelled:8, bytes:1048576}
assert.deepStrictEqual(status.streamingLines(stats, key => key.split('.').pop()).slice(2, 4),
  ['streamActive 2/7 · 1.0 MiB', 'streamTotals 90/1/8'])

assert.strictEqual(status.distance(null), '—')
assert.strictEqual(status.distance(0), '0 米')
assert.strictEqual(status.distance(12345, true), '12.3 km')
assert.strictEqual(status.groundHeight(), '—')
assert.strictEqual(status.groundHeight({terrainHeightMeters: null}), '—')
assert.strictEqual(status.groundHeight({terrainHeightMeters: 0, constraintSource: 'reference-sphere'}), '—')
assert.strictEqual(status.groundHeight({terrainHeightMeters: 0, constraintSource: 'rendered-surface'}), '0 米')
assert.strictEqual(status.groundHeight({terrainHeightMeters: -5.5, constraintSource: 'rendered-surface'}, true), '-5.5 m')
assert.strictEqual(status.groundHeight({terrainHeightMeters: 1280, constraintSource: 'resident-region'}), '≈ 1.28 公里')
assert.strictEqual(status.center({ mode: 'globe', target: {
  latitudeDegrees: -12.5, longitudeDegrees: 179.9999999
} }), '12°30′00.0″S 180°00′00.0″E')
assert.strictEqual(status.center({ mode: 'globe', position: { latitudeDegrees: 0, longitudeDegrees: -1 } }), '0°00′00.0″N 1°00′00.0″W')
assert.strictEqual(status.center({ mode: 'planar', target: { x: 12.34, y: -9.87 } }), '12.3, -9.9')
assert.strictEqual(status.center({ mode: 'globe', target: {} }), '—')

const planar = { mode: 'planar', rangeMeters: 1000, target: { x: 10, y: 20 } }
const projected = status.scale(planar, null, ([x, y]) => ({ x: x / 2, y: y / 2, visible: true }))
assert.strictEqual(projected.meters, 200)
assert.strictEqual(projected.pixels, 100)
assert.strictEqual(status.scale(planar, null, () => ({ x: 0, y: 0, visible: false })), null)
assert.strictEqual(status.scale(planar, null, () => { throw new Error('no frame') }), null)
assert.strictEqual(status.scale({ mode: 'globe', position: { longitudeDegrees: 0, latitudeDegrees: 0 } }, 6371000, () => {}), null)
const points = []
const globe = status.scale({ mode: 'globe', rangeMeters: 100000,
  target: { longitudeDegrees: 179.999, latitudeDegrees: 45, heightMeters: 100 }
}, 6371000, point => { points.push(point); return { x: points.length * 40, y: 0, visible: true } })
assert(globe && globe.meters > 0)
assert(points[1][0] >= -180 && points[1][0] <= 180)
assert(points[1][0] < 0, 'eastward projection should cross the date line')
assert.strictEqual(points[1][2], 100)
// The visible map UI updates on invalidation even while diagnostics are closed.
// Virtual time proves ownership only, not real frame or rendering performance.
let clock = 0, nextTimer = 0, statusReads = 0, diagnosticReads = 0, statusRenders = 0, debugRenders = 0
const timers = new Map(), events = new Map()
const viewer = {
  on(type, listener) { events.set(type, listener) },
  off(type, listener) { assert.strictEqual(events.get(type), listener); events.delete(type) },
  getStatus() { return {revision: ++statusReads} },
  diagnostics: {snapshot() { return {diagnostics: ++diagnosticReads} }}
}
const options = {
  setTimer(callback, delay) { const id = ++nextTimer; timers.set(id, {callback, at: clock + delay}); return id },
  clearTimer(id) { timers.delete(id) },
  onStatus(value) { assert(value.revision); ++statusRenders },
  onDiagnostics(value) { assert(value.diagnostics); ++debugRenders }
}
function advance(milliseconds) {
  const end = clock + milliseconds
  for (;;) {
    const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
    if (!due) break
    timers.delete(due[0]); clock = due[1].at; due[1].callback()
  }
  clock = end
}
const observer = status.observe(viewer, options)
assert.strictEqual(statusReads, 1)
advance(1000)
assert.strictEqual(statusReads, 1, 'An idle hidden HUD polled status')
for (let i = 0; i < 100; ++i) events.get('statechange')()
events.get('camerachange')(); events.get('cameramotion')()
assert.strictEqual(timers.size, 1, 'State notifications were not coalesced')
advance(250)
assert.strictEqual(statusReads, 2)
assert.strictEqual(diagnosticReads, 0, 'Hidden HUD collected diagnostics')
observer.setDebugVisible(true)
advance(500)
assert.strictEqual(diagnosticReads, 3)
observer.setDebugVisible(false)
advance(1000)
assert.strictEqual(diagnosticReads, 3, 'Closing HUD did not stop its timer')
observer.setDebugVisible(true)
observer.setActive(false)
events.get('statechange')()
advance(1000)
assert.strictEqual(diagnosticReads, 4, 'Hidden document kept collecting diagnostics')
assert.strictEqual(statusReads, 2)
observer.setActive(true)
assert.strictEqual(statusReads, 3)
assert.strictEqual(diagnosticReads, 5)
events.get('statechange')()
observer.destroy()
assert.strictEqual(events.size, 0)
assert.strictEqual(timers.size, 0, 'Destroyed observer retained callbacks')
advance(1000)
assert.strictEqual(statusRenders, 3)
assert.strictEqual(debugRenders, 5)
const background = status.observe(viewer, {...options, active: false})
background.setDebugVisible(true)
background.refresh() // Language changed in another tab.
events.get('statechange')()
advance(500)
assert.deepStrictEqual([statusReads, diagnosticReads, timers.size], [3, 5, 0])
background.setActive(true)
background.refresh()
assert.deepStrictEqual([statusReads, diagnosticReads, timers.size], [5, 7, 1])
background.destroy()
assert.strictEqual(timers.size, 0)
assert.throws(() => status.observe(viewer, {...options, onStatus() { throw Error('initial render') }}), /initial render/)
assert.strictEqual(events.size, 0, 'An initial render exception leaked subscriptions')
let reentrant
const reentrantOptions = Object.assign({}, options, {onDiagnostics() { reentrant.destroy() }})
reentrant = status.observe(viewer, reentrantOptions)
reentrant.setDebugVisible(true)
assert.strictEqual(timers.size, 0, 'Diagnostic callback resurrected a destroyed observer')
// A live readout must not replace a text node while native selection is
// starting or held. Fake only DOM ownership here; the product browser gate
// independently exercises actual mouse selection and clipboard commands.
const listen = () => {
  const events = new Map()
  return {events, addEventListener(type, fn) { events.set(type, fn) },
    removeEventListener(type, fn) { assert.strictEqual(events.get(type), fn); events.delete(type) }}
}
const doc = listen(), win = listen()
doc.defaultView = win
const releases = new Map()
let releaseId = 0, content = 'initial', replacements = 0, selected = false
Object.assign(win, {
  setTimeout(fn) { const id=++releaseId; releases.set(id,fn); return id },
  clearTimeout(id) { releases.delete(id) },
  getSelection() { return {isCollapsed: !selected, rangeCount: selected ? 1 : 0,
    getRangeAt() { return {intersectsNode: element => element === root} },
    removeAllRanges() { selected=false }} }
})
const root = {ownerDocument:doc,isConnected:true,contains:target=>target===root,
  get textContent() { return content },set textContent(value) { ++replacements; content=value }}
const readout = status.preserveText([root])
readout.write(root,'initial')
assert.strictEqual(replacements,0,'Identical readout replaced its text node')
doc.events.get('pointerdown')({button:0,target:root,pointerId:1})
readout.write(root,'tick one');readout.write(root,'newest')
assert.strictEqual(content,'initial','Pointerdown did not protect the future selection')
selected=true
win.events.get('pointerup')({pointerId:1})
for (const fn of releases.values()) fn()
releases.clear()
assert.strictEqual(content,'initial','Pointerup erased the selected text')
selected=false;doc.events.get('selectionchange')()
assert.strictEqual(content,'newest')
assert.strictEqual(replacements,1,'Queued updates were not coalesced')
readout.setPaused(true);readout.write(root,'paused update')
assert.strictEqual(content,'newest')
readout.setPaused(false)
assert.strictEqual(content,'paused update')
selected=true;readout.write(root,'released')
readout.release()
assert(!selected && content==='released')
doc.events.get('pointerdown')({button:0,target:root,pointerId:2})
win.events.get('pointerup')({pointerId:2})
readout.write(root,'must not apply')
readout.destroy()
assert.strictEqual(releases.size,0)
assert.strictEqual(doc.events.size+win.events.size,0)
assert.strictEqual(content,'released')

// Exercise the browser camera facade and its actual walk start/stop notifications.
// A deferred local height query keeps cancellation pending until its producer exits.
async function walkControls() {
  const {LightweightViewerRuntime} = require('../../sdk/js/runtime/lightweight_viewer')
  const {TerraViewer} = require('../../adapters/browser/lightweight_viewer')
  const buttons = {'#walk-enter': {}, '#walk-forward': {}, '#walk-stop': {}, '#walk-exit': {}}
  const panel = {hidden: true, querySelector: id => buttons[id]}
  const disabled = () => Object.values(buttons).map(button => button.disabled)
  const notifications = []
  const runtime = new LightweightViewerRuntime({onStateChange() {
    status.updateWalkControls(panel, map.camera, runtime.getView())
    notifications.push(disabled())
  }}, {}, {radius: 6371000, texture: {id: 'blue-marble', kind: 'global-geodetic'}}, {})
  let now = 0, nextFrame, finishQuery
  runtime.frameClock = {now: () => now, enqueueWork: (_, fn) => fn(),
    request(_, fn) { nextFrame = fn; return 1 }, cancel() {}, destroy() {}}
  runtime.setInteractionActive = () => {} // Teardown releases the pointer controller without a renderer.
  runtime.getView = () => ({schema: 'terra.eye-view.v1', mode: 'globe', headingDegrees: 0, pitchDegrees: -5,
    position: {longitudeDegrees: 117, latitudeDegrees: 36, heightMeters: 520}})
  runtime.queryTerrain = () => new Promise(resolve => { finishQuery = resolve })
  const map = new TerraViewer(runtime, runtime.options)
  status.updateWalkControls(panel, null) // Closed panel does not read the camera.
  panel.hidden = false
  status.updateWalkControls(panel, null, {schema: 'terra.view-state.v2'})
  assert.deepStrictEqual(disabled(), [false, true, true, true])
  status.updateWalkControls(panel, map.camera)
  assert.deepStrictEqual(disabled(), [true, false, true, false])
  const stopped = assert.rejects(map.camera.walkBy({forwardMeters: 5}), {code: 'camera_walk_cancelled'})
  assert.strictEqual(map.camera.getWalkState().pending, true)
  now = 16
  nextFrame()
  assert.strictEqual(map.camera.getWalkState().state, 'terrain-wait')
  assert.strictEqual(map.camera.stopWalking(), true)
  assert.strictEqual(map.camera.getWalkState().pending, true)
  finishQuery()
  await stopped
  assert.strictEqual(map.camera.getWalkState().pending, false)
  assert.deepStrictEqual(notifications, [[true, true, false, false], [true, true, false, false], [true, false, true, false]])
  await map.destroy()
}
walkControls().then(() => console.log('Map status, walking controls, hidden HUD, pause and teardown passed'),
  error => { console.error(error); process.exitCode = 1 })
