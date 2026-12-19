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
        if (interruptedAt !== undefined || !navigation.root || !rows.length) return handle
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
    const detailPublished = published.slice(1)
    assert(detailPublished.length >= reference.cuts.length, 'Expected progressive detail cuts')
    assert(navigation.metrics.checkpointsPublished >= 1, 'Streaming navigation did not emit incremental checkpoints')
    for (const ref of reference.cuts) {
      assert(detailPublished.some(row => row.count === ref.closedSurfaceCount && row.hash === ref.membershipSha256),
        'Missing converged cut matching reference ' + ref.threshold)
    }
    const finalCut = detailPublished[detailPublished.length - 1], expectedFinal = reference.cuts[reference.cuts.length - 1]
    assert.deepStrictEqual([finalCut.count, finalCut.hash], [expectedFinal.closedSurfaceCount, expectedFinal.membershipSha256])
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
    navigation.setView(camera, threshold, {}, {reuseDetailCut: reuseWheelCut, coveredPreview})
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
  function select({flightActive = true, reuseDisplayed = false, budget = {}, maxHorizonFragments = 150} = {}) {
    let selection
    const scene = {
      manifest: {radius: 6378000}, flightActive, preferVisible: true, targetPixelError: 1.25,
      maxHorizonFragments, adapter: {maximumDepth: 17, source: {tile_size: 256}},
      navigation: {setView(view, threshold, bud, options) {
        selection = {threshold, budget: bud, ...options}
      }}
    }
    TerrainScene.prototype.selectTerrain.call(scene, camera, exact, budget, reuseDisplayed)
    return selection
  }
  const flight = select({flightActive: true})
  assert.strictEqual(flight.threshold, INTERMEDIATE_TERRAIN_THRESHOLD)
  assert.strictEqual(flight.budget.horizonBaseRing, false)
  assert.strictEqual(flight.rememberView, false)
  assert.strictEqual(flight.reuseDetailCut, false)

  const browse = select({flightActive: false, reuseDisplayed: true, budget: {continuous: true}})
  assert.strictEqual(browse.threshold, exact)
  assert.strictEqual(browse.budget.horizonBaseRing, true)
  assert.strictEqual(browse.budget.maxHorizonFragments, 150)
  assert.strictEqual(browse.budget.continuous, true)
  assert.strictEqual(browse.reuseDetailCut, true)
  assert.strictEqual(browse.rememberView, true)

  // Keep the latest visible surface throughout a gesture. On release a
  // superseded local checkpoint must not block its final replacement.
  const source = {}, spec = {source, viewVersion: 18}, cancelled = []
  const stage = {spec, root: false}
  const pipeline = {displayedCut: {}, surfaceStage: stage, cancelSurfacePlan(s) { cancelled.push(s) }}
  const scene = {source, pipeline, specs: new WeakSet([spec]), manifest: {radius: 6378000},
    targetPixelError: 1.25, adapter: {maximumDepth: 17, source: {tile_size: 256}},
    navigation: {version: 18, setView() { ++this.version }}}
  const advance = () => TerrainScene.prototype.selectTerrain.call(scene, camera, exact, {continuous: true})
  scene.interactionActive = true
  advance()
  scene.interactionActive = false
  stage.root = true
  advance()
  stage.root = false
  spec.viewVersion = scene.navigation.version + 1
  advance()
  assert.strictEqual(cancelled.length, 0)
  advance()
  assert.deepStrictEqual(cancelled, [stage])
}

async function verifyArrivalLiveness() {
  const listen = () => () => {}
  const camera = {longitude: 116, latitude: 40, range: 12000, yaw: 0}
  const aborted = () => Object.assign(Error('Superseded operation'), {name: 'AbortError'})
  for (const failure of ['exchange', 'publish', 'stalled', 'persistent', 'pause', 'early-release', 'late-release']) {
    let attempts = 0, leases = 0, captures = 0, release
    const pipeline = {onSurfaceChange: listen, core: {onCaptureRelease(fn) { release = fn; return () => {} }},
      fetchTerrainRecord() { throw Error('No input needed for the resident arrival') }}
    const nav = new TerrainNavigation({pipeline, source: {}, recordUrl() {}, prioritizeInitialPrecision: true,
      async publish() {
        if (failure === 'persistent' || failure === 'publish' && attempts === 1) throw aborted()
      }})
    nav.root = {release() {}}
    nav.exchange = async (work, request) => {
      if (request.camera) {
        assert(++attempts <= 2, 'Repeated a failed arrival without a bound')
        if (attempts === 1 && failure === 'pause') nav.pause()
        if (attempts === 1 && (failure === 'exchange' || failure === 'pause')) throw aborted()
      }
      if (request.capture && ++captures === 1 && failure.endsWith('-release')) {
        // The worker can acknowledge a released capture before the pending
        // full-capacity reply reaches navigation, or after drive goes idle.
        if (failure === 'early-release') release()
        return {captureLimited: true, stats: {captures: 3}}
      }
      const lease = () => {
        ++leases
        return {draws: [{}], retain: lease, release() { --leases }}
      }
      return {state: {valid: true, snapshotReady: true, revision: 2, feasibleThreshold: .001},
        requests: [], requestsFinished: true, requestBatch: {converged: failure !== 'stalled' || attempts > 1},
        capture: request.capture ? lease() : null}
    }
    try {
      nav.setView(camera, .001)
      await nav.whenIdle()
      assert(!nav._ac && !nav._ap, failure + ' left the previous terrain input pool active')
      if (failure === 'pause') {
        assert.strictEqual(attempts, 1)
        nav.resume()
        await nav.whenIdle()
      }
      if (failure === 'late-release') {
        assert.strictEqual(nav.phase, 'waiting-capture')
        release()
        await nav.whenIdle()
      }
      assert.strictEqual(attempts, failure === 'early-release' ? 1 : 2, failure)
      assert(!nav.waitingForCapture)
      assert.strictEqual(nav.metrics.restarts, failure.endsWith('-release') || failure === 'pause' ? 0 : 1)
      if (failure === 'persistent') {
        assert.strictEqual(nav.phase, 'failed')
        assert(nav.error.retryable)
      } else {
        assert.strictEqual(nav.phase, 'settled', failure)
        assert.strictEqual(nav.displayVersion, nav.version)
      }
    } finally { await nav.destroy() }
    assert.strictEqual(leases, 0)
  }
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

async function verifyOutOfOrderStreamingAndCheckpoints() {
  const onChange = () => () => {}
  const deferreds = new Map(), submitted = [], captures = []
  let revision = 1, fetched = 0, released = 0, cancelledFetches = 0
  const missing404 = new Map()
  const makeDef = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return {promise, resolve, reject} }
  const pipeline = {
    terrainConcurrentRequests: 4, maximumConcurrentRequests: 4,
    core: {onCaptureRelease: onChange},
    onSurfaceChange: onChange,
    fetchTerrainRecord(row) {
      if (deferreds.size >= 4) return null
      assert(!deferreds.has(row.key), 'Duplicate in-flight terrain record')
      if (missing404.has(row.key)) {
        return {immediate: true, cancel() {}, promise: Promise.resolve({row, status: 404, missing: true,
          descendantTermination: missing404.get(row.key), release() {}})}
      }
      ++fetched
      const d = makeDef()
      deferreds.set(row.key, {row, ...d})
      return {immediate: false, promise: d.promise, cancel() { ++cancelledFetches; d.reject(Object.assign(Error('aborted'), {name: 'AbortError'})) }}
    },
    exchangeCore(request, rows = []) {
      const promise = (async () => {
        if (request.capture) {
          const cap = {revision, draws: [{slot: 0, level: 1, id: [0, 0, 0], fragment: 0}],
            retain() { return cap }, release() { ++released }}
          return {state: {valid: true, snapshotReady: true, revision, feasibleThreshold: request.threshold,
            workPending: false, capacityPending: false, topologyChanges: 0}, capture: cap, stats: {captures: 1}}
        }
        if (rows.length) {
          submitted.push(rows.map(r => [r.key, r.status, !!r.descendantTermination]))
          ++revision
          const pending = deferreds.size > 0
          return {
            state: {valid: true, snapshotReady: true, revision, feasibleThreshold: request.threshold,
              workPending: false, capacityPending: false, topologyChanges: 18, pendingHeights: 0, pendingInputs: pending ? 1 : 0},
            statuses: new Array(rows.length).fill(0), requests: [], requestsFinished: true,
            requestBatch: {converged: !pending}, stats: {captures: 0}
          }
        }
        const initialReqs = revision === 1 ? [0, 1, 2, 3, 4, 5].map(i => ({kind: 2, level: 3, id: [i, 0, 0],
          priority: 10 - i, status: 0, inputPresent: false, ready: false, failed: false})) : []
        const done = revision > 1 && deferreds.size === 0
        return {
          state: {valid: true, snapshotReady: true, revision, feasibleThreshold: request.threshold,
            workPending: false, capacityPending: false, topologyChanges: 0, pendingHeights: 0, pendingInputs: done ? 0 : 1},
          statuses: [], requests: initialReqs, requestsFinished: true,
          requestBatch: {converged: done}, stats: {captures: 0}
        }
      })()
      return {promise, cancel() {}, advance() {}}
    }
  }
  const nav = new TerrainNavigation({pipeline, source: {id: 1}, recordUrl: r => '/' + r.key,
    publish: async (cap, isRoot) => { captures.push({isRoot, rev: cap.revision}) }})
  nav.root = {release() {}}
  try {
    nav.setView({longitude: 0, latitude: 0, range: 10000, yaw: 0, tilt: 0, model: 0, verticalFov: .6, width: 800, height: 600}, .001)
    // Wait until all 4 fetches are launched in parallel.
    for (let i = 0; i < 40 && deferreds.size < 4; ++i) await new Promise(r => setImmediate(r))
    assert.strictEqual(deferreds.size, 4, 'TerrainFetchPool did not fill all 4 slots')
    // Settle keys 2 and 3 OUT OF ORDER while slow keys 0 and 1 remain in flight!
    const k2 = '2/3/2/0/0', k3 = '2/3/3/0/0', k0 = '2/3/0/0/0', k1 = '2/3/1/0/0'
    const d2 = deferreds.get(k2), d3 = deferreds.get(k3)
    deferreds.delete(k2); deferreds.delete(k3)
    d2.resolve({row: d2.row, status: 200, data: new Uint8Array(4), missing: false, descendantTermination: false, release() {}})
    d3.resolve({row: d3.row, status: 404, missing: true, descendantTermination: true, release() {}})
    await Promise.resolve()
    assert.equal(deferreds.size, 4, 'New requests must start before the next core exchange')
    assert(deferreds.has('2/3/4/0/0') && deferreds.has('2/3/5/0/0'))
    for (let i = 0; i < 40 && captures.length < 1; ++i) await new Promise(r => setImmediate(r))
    assert(submitted.length >= 1, 'Out-of-order arrivals did not submit while slow keys 0/1 were still in flight')
    assert.deepStrictEqual(submitted[0], [[k2, 0, false], [k3, 1, true]])
    assert(captures.length >= 1, 'Streaming checkpoint did not publish before network completion')
    assert(nav.metrics.checkpointsPublished >= 1)
    // Finish the refills plus the remaining slow keys 0 & 1 and converge.
    for (const k of ['2/3/4/0/0', '2/3/5/0/0']) {
      const d = deferreds.get(k)
      deferreds.delete(k)
      d.resolve({row: d.row, status: 200, data: new Uint8Array(4), release() {}})
    }
    const d0 = deferreds.get(k0), d1 = deferreds.get(k1)
    deferreds.delete(k0); deferreds.delete(k1)
    d0.resolve({row: d0.row, status: 200, data: new Uint8Array(4), missing: false, descendantTermination: false, release() {}})
    d1.resolve({row: d1.row, status: 200, data: new Uint8Array(4), missing: false, descendantTermination: false, release() {}})
    assert.strictEqual(await nav.whenIdle(), 'settled')
    assert.strictEqual(fetched, 6)
  } finally { await nav.destroy() }
}

const deadline=setTimeout(()=>{throw Error('Navigation did not drain')},170000)
verifyArrivalLiveness().then(verifyCapacityLiveness).then(verifyReciprocalZoomReturn).then(verifyCoveredWheelPreview).then(verifyCoveredFlightTransit).then(verifyOutOfOrderStreamingAndCheckpoints).then(() => main(false)).then(() => main(true)).then(() => console.log('terrain_navigation verified')).catch(error => { console.error(error); process.exitCode = 1 }).finally(()=>clearTimeout(deadline))
