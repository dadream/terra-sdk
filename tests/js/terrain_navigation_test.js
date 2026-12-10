'use strict'

const assert = require('assert'), fs = require('fs'), path = require('path')
const {performance} = require('perf_hooks')
const {TerrainNavigation, TerrainWork, INTERMEDIATE_TERRAIN_THRESHOLD} = require('../../sdk/js/terrain/terrain_navigation')
const {TerrainScene} = require('../../sdk/js/terrain/terrain_scene')
const {instantiate} = require('../../adapters/wasm/lightweight/terra_abi')
const {TerrainCoreFacade} = require('../../adapters/wasm/lightweight/core_facade')
const {FramePipeline} = require('../../sdk/js/runtime/frame_pipeline')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')
const {Records, digest} = require('../benchmarks/headless_scheduling/records')

async function main(interruptLoading) {
  const root = path.resolve(__dirname, '../..'), [wasmPath, referencePath] = process.argv.slice(2)
  const reference = JSON.parse(fs.readFileSync(referencePath)).direct, binary = fs.readFileSync(wasmPath)
  const tasks = new TaskRunner({nowMs: () => performance.now(), setTimer: fn => setImmediate(fn), clearTimer: clearImmediate,
    scheduleFrame() { throw Error('Headless navigation scheduled a display frame') }, cancelFrame() {}})
  const data = new Records(root, path.dirname(referencePath), {datasetId: 'globe', patchDimension: 64, radiusMeters: 6378000, heightScale: .015625},
    {records: path.join(root, 'testdata/miniprogram/lightweight_terrain/records.json')})
  const core = new TerrainCoreFacade({tasks, core: await instantiate(binary, {radius: 6378000, heightScale: .015625,
    maximumNodes: 65536, heightBytes: 64 * 1048576, recordBytes: 16 * 1048576, maximumMemoryBytes: 96 * 1048576})})
  const transport = {fetch(url) {
    const key = url.slice(1).split('/').map(Number)
    return {supportsPhysicalAbort: false, abort() {}, promise: data.serve({type: 'request', kind: key[0], key}, null).then(() => {
      const row = data.records.get(key.join('/'))
      const bytes = row.status === 404 ? Buffer.from('{"error":{"code":"patch_not_found"}}') :
        fs.readFileSync(row.file).subarray(row.offset, row.offset + row.bytes)
      return {status: row.status, headers: {}, data: bytes}
    })}
  }}
  const pipeline = new FramePipeline({tasks, core, transport, maximumCpuBytes: 100 * 1048576})
  const source = pipeline.createSource('offline'), published = [], phases = []
  const navigation = new TerrainNavigation({source, pipeline, recordUrl: row => '/' + [row.kind, ...row.id].join('/'),
    onState: status => phases.push(status),
    async publish(capture, isRoot, work, version) {
      const ids = capture.draws.map(draw => [draw.level, ...draw.id, draw.fragment].join('/')).sort()
      published.push({isRoot, version, count: ids.length, hash: digest(Buffer.from(ids.join('\n')))})
    }})
  try {
    const camera = {width: 1280, height: 720, longitude: 116.5623, latitude: 40.74863,
      range: 9567, tilt: -76.3 * Math.PI / 180, yaw: 68.27680000002681 * Math.PI / 180}
    const threshold = reference.cuts[2].threshold
    const budget = {meshBytes: 16 * 1048576, heightOperations: 1, priorityUpdates: 128}
    let interruptedAt
    if (interruptLoading) {
      const exchange = pipeline.exchangeCore.bind(pipeline)
      pipeline.exchangeCore = (request, rows, priority) => {
        const handle = exchange(request, rows, priority)
        if (interruptedAt !== undefined || !navigation.root || !rows.length ||
            request.budget.topologyChanges !== 0 || request.budget.priorityUpdates !== 0) return handle
        return {...handle, promise: handle.promise.then(result => {
          interruptedAt = published.length
          navigation.setView(camera, threshold, budget)
          return result
        })}
      }
    }
    navigation.setView({...camera, longitude: -77}, .1)
    navigation.setView(camera, threshold, budget)
    assert.strictEqual(await navigation.whenIdle(), 'settled', JSON.stringify(phases.map(p => [p.phase, p.error && p.error.message])))
    assert(published[0].isRoot && published[0].count === 16)
    if (interruptLoading) {
      assert.notStrictEqual(interruptedAt, undefined, 'No intermediate input pair was interrupted')
      const resumed = published.slice(interruptedAt), expected = reference.cuts[2]
      assert(resumed.length && resumed.every(cut => cut.version === navigation.version))
      const last = resumed[resumed.length - 1]
      assert.deepStrictEqual([last.count, last.hash], [expected.closedSurfaceCount, expected.membershipSha256])
      assert.strictEqual(data.network.requests, 0)
      return
    }
    assert.deepStrictEqual(published.slice(1).map(row => [row.count, row.hash]),
      reference.cuts.map(row => [row.closedSurfaceCount, row.membershipSha256]))
    const baseline = navigation.metrics.exchanges
    await new Promise(resolve => setImmediate(resolve))
    assert.strictEqual(navigation.metrics.exchanges, baseline, 'Idle scene is still advancing')
    const sample = await core.queryHeight(navigation.display, camera.longitude, camera.latitude).promise
    const draw = navigation.display.draws.find(row => row.slot === sample.slot)
    assert(draw && draw.minimum <= sample.heightMeters && sample.heightMeters <= draw.maximum && draw.sampleSpacingMeters > 0)
    // A source replacement restores roots while the camera's new view is
    // pending. A projected GPU stage for the old version cannot be displayed.
    const restored=published.length
    navigation.restore=true
    navigation.setView(camera,reference.cuts[2].threshold)
    await navigation.whenIdle()
    const replacement=published.slice(restored)
    assert(replacement[0].isRoot && replacement.some(row=>!row.isRoot))
    assert(replacement.every(row=>row.version===navigation.version),'Restored a stale projected cut')
    assert.strictEqual(navigation.phase,'settled')
    // A wheel event can supersede a cut after the renderer acquires its
    // ground reference and before navigation finishes publishing that cut.
    let visible = null, superseded = false
    const publish = navigation.publish
    navigation.publish = async (capture, root, work, version, error) => {
      await publish(capture, root, work, version, error)
      if (root) return
      const previous = visible
      visible = capture.retain()
      if (previous) previous.release()
      if (!superseded) {
        superseded = true
        navigation.setView(camera, reference.cuts[2].threshold)
      }
    }
    try {
      navigation.setView(camera, reference.cuts[2].threshold)
      assert.strictEqual(await navigation.whenIdle(), 'settled')
      assert(superseded && visible && navigation.displayVersion === navigation.version)
    } finally { if (visible) visible.release() }
    assert.strictEqual(data.network.requests, 0)
  } finally {
    await navigation.destroy(); await pipeline.destroy(); await data.close()
    assert.strictEqual(pipeline.stats().cpuBytes, 0)
    assert.strictEqual(core.stats().jobs + core.stats().captures + tasks.stats().pendingTasks, 0)
  }
}
async function verifyReciprocalZoomReturn() {
  const threshold = .0008849048627183709
  const near = {longitude: 116.4074, latitude: 39.9042, targetHeight: 6563.063011658378,
    range: 17081.69472935136, yaw: 0, tilt: 0, model: 0, verticalFov: .6, width: 1280, height: 757}
  const returnedRange = 17081.694729351362
  const farRange = 20292515.581252184
  const onChange = () => () => {}
  const navigation = new TerrainNavigation({
    pipeline: {core: {onCaptureRelease: onChange}, onSurfaceChange: onChange},
    source: {}, recordUrl() {}, publish() {}
  })
  navigation.root = {release() {}}
  const selections = []
  let missingResidentData = false
  navigation.converge = async (view, version, work, root, residentOnly) => {
    selections.push([view.camera.range, view.threshold, residentOnly])
    if (residentOnly && missingResidentData) return 'needs-input'
    navigation.displayCamera = view.camera
    navigation.displayError = Math.fround(view.threshold)
    return true
  }
  const select = async range => {
    navigation.setView({...near, range}, threshold)
    assert.strictEqual(await navigation.whenIdle(), 'settled')
  }
  try {
    await select(near.range)
    await select(farRange)
    selections.length = 0
    await select(returnedRange)
    assert.deepStrictEqual(selections, [[returnedRange, threshold, true]])
    await select(farRange)
    selections.length = 0
    missingResidentData = true
    await select(returnedRange)
    const progressive = [.02, INTERMEDIATE_TERRAIN_THRESHOLD, threshold]
    assert.deepStrictEqual(selections, [[returnedRange, threshold, true],
      ...progressive.map(error => [returnedRange, error, false])])
  } finally { await navigation.destroy() }
}

async function verifyCoveredWheelPreview() {
  const camera = {longitude: 116.4074, latitude: 39.9042, range: 14000, yaw: 0}
  const previous = {...camera, range: camera.range * 3}
  const onChange = () => () => {}
  const navigation = new TerrainNavigation({
    pipeline: {core: {onCaptureRelease: onChange}, onSurfaceChange: onChange},
    source: {}, recordUrl() {}, publish() {}
  })
  navigation.root = {release() {}}
  navigation.display = {release() {}}
  const thresholds = []
  navigation.converge = async view => {
    thresholds.push(view.threshold)
    navigation.displayCamera = view.camera
    navigation.displayError = Math.fround(view.threshold)
    return true
  }
  async function select(threshold, reuseWheelCut, coveredPreview) {
    navigation.displayCamera = previous
    navigation.recentViews.length = 0
    thresholds.length = 0
    navigation.setView(camera, threshold, {}, false, reuseWheelCut, coveredPreview)
    assert.strictEqual(await navigation.whenIdle(), 'settled')
    return thresholds.slice()
  }
  try {
    assert.deepStrictEqual(await select(.002, false, false), [.02, INTERMEDIATE_TERRAIN_THRESHOLD, .002])
    assert.deepStrictEqual(await select(.002, false, true), [INTERMEDIATE_TERRAIN_THRESHOLD, .002])
    assert.deepStrictEqual(await select(.0009, true, false), [.0009])
    // The visible GPU cut can survive the release of the navigation capture
    // during a pan. Do not replace it with a freshly selected coarse globe.
    navigation.display = null
    assert.deepStrictEqual(await select(.0009, true, false), [.0009])
  } finally { await navigation.destroy() }
}

function verifyCoveredFlightTransit() {
  const exact = .0009
  const camera = {width: 1280, height: 757, verticalFov: .5, range: 14000}
  function select({cached = false, coversGlobe = true, compatible = true, landing = false,
    lost = false, bridge = false, hasRoot = true} = {}) {
    const source = {}, images = {}
    let selection
    const scene = {
      manifest: {radius: 6378000}, flightActive: true, preferVisible: true, targetPixelError: 1.25,
      source, images, adapter: {maximumDepth: 17, source: {tile_size: 256}},
      navigation: {setView(view, threshold, budget, preparedLanding, reuseWheelCut, coveredPreview) {
        selection = {threshold, preparedLanding, coveredPreview}
      }},
      pipeline: {surfaceLost: lost, surfaceBridge: bridge}
    }
    const overview = {state: 'displayed', spec: {source, images: compatible ? images : {}, flightCoverage: coversGlobe}}
    scene.pipeline[cached ? 'flightCut' : 'displayedCut'] = overview
    if (hasRoot) scene.pipeline.rootCut = {state: 'displayed', spec: {source, images}}
    TerrainScene.prototype.selectTerrain.call(scene, camera, exact, {}, landing)
    return selection
  }
  const transit = {threshold: INTERMEDIATE_TERRAIN_THRESHOLD, preparedLanding: false}
  assert.deepStrictEqual(select(), {...transit, coveredPreview: true})
  assert.deepStrictEqual(select({cached: true}), {...transit, coveredPreview: true})
  for (const options of [{hasRoot: false}, {coversGlobe: false}, {compatible: false}, {lost: true}, {bridge: true}])
    assert.deepStrictEqual(select(options), {...transit, coveredPreview: false})
  assert.deepStrictEqual(select({landing: true}), {threshold: exact, preparedLanding: true, coveredPreview: false})
}

async function verifyCapacityLiveness() {
  const onChange = () => () => {}
  const nav = new TerrainNavigation({pipeline: {core: {onCaptureRelease: onChange}, onSurfaceChange: onChange},
    source: {}, recordUrl() {}, publish() { throw Error('Unexpected incomplete capture') }})
  const blocked = {valid: true, snapshotReady: true, workPending: true, capacityPending: true,
    nodeCount: 1569, topologyChanges: 0, priorityUpdates: 0, pendingPriorities: 0,
    heightOperations: 0, heightsBuilt: 0, inputChanges: 0, pendingHeights: 0, pendingInputs: 0}
  const result = state => ({state, requestBatch: {converged: false}})
  nav.discover = async (work, request, current) => ({current, queue: {length: 0}, capacity: false})
  let exchanges = 0
  nav.exchange = async () => {
    ++exchanges
    assert(exchanges <= 4, 'Native capacity frontier kept spinning')
    return result(exchanges === 2 ? {...blocked, topologyChanges: 1} : blocked)
  }
  try {
    assert.strictEqual(await nav.converge({camera: {}, threshold: .001, budget: {}}, 1, new TerrainWork(), false), false)
    assert.strictEqual(exchanges, 4, 'Stop only after consecutive blocked revisions')
    assert.strictEqual(nav.phase, 'limited')
    assert.strictEqual(nav.error.code, 'core_capacity')
    assert.strictEqual(nav.error.retryable, true)
    assert.strictEqual(nav.metrics.capacityStops, 1)
    // Resident retries retain the existing explicit input/eviction contract.
    exchanges = 0
    assert.strictEqual(await nav.converge({camera: {}, threshold: .001, budget: {}}, 2, new TerrainWork(), false, true), 'needs-input')
    assert.strictEqual(exchanges, 1)
  } finally { await nav.destroy() }
}

const deadline=setTimeout(()=>{throw Error('Navigation did not drain')},170000)
verifyCapacityLiveness().then(verifyReciprocalZoomReturn).then(verifyCoveredWheelPreview).then(verifyCoveredFlightTransit).then(() => main(false)).then(() => main(true)).then(() => console.log('terrain_navigation verified')).catch(error => { console.error(error); process.exitCode = 1 }).finally(()=>clearTimeout(deadline))
