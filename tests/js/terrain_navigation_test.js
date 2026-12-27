'use strict'

const assert = require('assert'), fs = require('fs'), path = require('path')
const {performance} = require('perf_hooks')
const {RequestQueue} = require('../../sdk/js/runtime/request_queue')
const {TerrainNavigation, TerrainWork, TerrainFetchPool, INTERMEDIATE_TERRAIN_THRESHOLD} = require('../../sdk/js/terrain/terrain_navigation')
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
    navigation.displayVersion = version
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

}

async function verifyArrivalLiveness() {
  const listen = () => () => {}
  const camera = {longitude: 116, latitude: 40, range: 12000, yaw: 0}
  const aborted = () => Object.assign(Error('Superseded operation'), {name: 'AbortError'})
  for (const failure of ['exchange', 'publish', 'stalled', 'persistent', 'pause', 'early-release', 'late-release',
    'merged', 'superseded', 'currentError']) {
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
        if (attempts === 1 && ['merged', 'superseded', 'currentError'].includes(failure)) {
          nav.setView({...camera, yaw:.15}, .001, {continuous:true})
          if (failure === 'superseded') throw Error('old camera response failed')
        }
        if (attempts === 2 && failure === 'currentError') throw Error('current camera response failed')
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
      assert.strictEqual(nav.metrics.restarts, ['exchange', 'publish', 'stalled', 'persistent'].includes(failure) ? 1 : 0)
      if (failure === 'currentError') {
        assert.equal(nav.phase, 'failed')
        assert.match(nav.error.message, /current camera response failed/)
        continue
      }
      if (failure === 'merged' || failure === 'superseded') {
        assert(nav.findResidentView({...camera, yaw:.15}, .001))
        assert(!nav.findResidentView(camera, .001))
      }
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

// One settled coarse revision, a delayed input and a final fine revision.
// A superseding gesture or a lost display must still get the first preview.
async function verifyPrecisionHandoffs() {
  const camera={longitude:116,latitude:40,range:9500,yaw:0,tilt:-1.3,width:1280,height:720}
  const listen=()=>()=>{}
  for (const mode of ['refine','move','continuous','active','release','flight','lost','optional','final','single']) {
    const attempted=[]
    let clock=0, revision=1, leases=0
    const pipeline={core:{onCaptureRelease:listen},onSurfaceChange:listen,tasks:{nowMs:()=>clock},
      fetchTerrainRecord:row=>({promise:Promise.resolve({row,data:new Uint8Array(4),release(){}}),cancel(){}})}
    const nav=new TerrainNavigation({source:{},pipeline,recordUrl:()=>'/fixture',prioritizeInitialPrecision:true,
      publish(cap) {
        attempted.push(cap.revision)
        if (cap.revision===2 && (mode==='optional'||mode==='single') || cap.revision===3 && mode==='final')
          throw Object.assign(Error('capacity'),{code:'gpu_capacity',retryable:true,handoff:mode!=='single'})
        pipeline.displayedCut={spec:{groundCapture:cap}}
      }})
    nav.root={release(){}}
    nav.exchange=async (work,request,rows=[])=>{
      const fine=request.threshold===.001
      if (rows.length) {revision=2;clock+=900}
      else if (fine&&!request.capture&&!request.camera) revision=3
      const state={valid:true,snapshotReady:true,revision,feasibleThreshold:request.threshold,
        topologyChanges:rows.length?16:0,workPending:fine&&revision<3}
      if (request.capture) {
        ++leases
        const capture={revision,draws:[{}],retain(){++leases;return this},release(){--leases}}
        return {state,capture}
      }
      const requests=fine&&revision===1?[{kind:2,level:1,id:[0,0,0],status:0,priority:1}]:[]
      return {state,requests,requestsFinished:true,statuses:rows.map(()=>0),requestBatch:{converged:!state.workPending}}
    }
    try {
      nav.setView(camera,.006,{continuous:mode==='release'},{rememberView:mode!=='flight'})
      assert.equal(await nav.whenIdle(),'settled')
      pipeline.interactionActive=mode==='active'
      const moved=['move','optional','single'].includes(mode)
      nav.setView(moved?{...camera,yaw:.1}:camera,.001,{continuous:mode==='continuous'})
      if (mode==='lost') pipeline.displayedCut=null
      const phase=await nav.whenIdle()
      assert.equal(phase,mode==='final'||mode==='single'?'limited':'settled',mode)
      assert.deepEqual(attempted,mode==='single'?[1,2]:mode==='refine'||mode==='final'?[1,3]:[1,2,3],mode)
      assert.equal(nav.display.revision,phase==='limited'?1:3,mode)
    } finally {await nav.destroy()}
    assert.equal(leases,0,mode)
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

async function verifyOutOfOrderStreamingAndCheckpoints(hold = '', waitForOldRequests = false) {
  const onChange = () => () => {}
  const deferreds = new Map(), submitted = [], captures = [], cameras = []
  let revision = 1, fetched = 0, released = 0, cancelledFetches = 0
  const missing404 = new Map()
  const makeDef = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return {promise, resolve, reject} }
  let wake, waiting = waitForOldRequests, clock = 0
  const pipeline = {
    tasks:{nowMs:() => clock},
    terrainConcurrentRequests: 4, maximumConcurrentRequests: 4,
    onInputCapacity(callback) {
      assert(waiting && !wake)
      wake = callback
      return () => { wake = null }
    },
    core: {onCaptureRelease: onChange},
    onSurfaceChange: onChange,
    fetchTerrainRecord(row) {
      if (waiting || deferreds.size >= 4) return null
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
        if (request.camera) cameras.push(request.camera)
        if (request.capture) {
          if (hold === 'changedView') await display.promise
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
              workPending: hold === 'local' && revision === 3, capacityPending: false, topologyChanges: hold === 'changedView' ? 1 : 18,
              pendingHeights: 0, pendingInputs: pending ? 1 : 0},
            statuses: new Array(rows.length).fill(0), requests: [], requestsFinished: true,
            requestBatch: {converged: !pending}, stats: {captures: 0}
          }
        }
        if (hold === 'local' && revision === 3) clock = 400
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
  const display = makeDef()
  let cancelledDisplays = 0
  const nav = new TerrainNavigation({pipeline, source: {id: 1}, recordUrl: r => '/' + r.key,
    publish: async (cap, isRoot, work, version) => {
      captures.push({isRoot, rev: cap.revision, version, clock})
      if (hold === 'earlyFailure') throw Error('early checkpoint failure')
      if (hold === 'local') return
      if (hold === 'expensive') { clock += 300; return }
      if (hold && captures.length === 1) await work.wait({promise:display.promise, cancel() {
        ++cancelledDisplays
        if (hold === 'cancelledView') display.reject(Object.assign(Error('view changed'), {name:'AbortError'}))
        else display.resolve()
      }})
    }})
  nav.root = {release() {}}
  try {
    nav.setView({longitude: 0, latitude: 0, range: 10000, yaw: 0, tilt: 0, model: 0, verticalFov: .6, width: 800, height: 600}, .001, {},
      {reuseDetailCut:Boolean(hold)})
    if (waitForOldRequests) {
      await new Promise(r => setImmediate(r))
      assert.equal(typeof wake, 'function')
      assert.equal(nav.phase, 'refining')
      assert.equal(nav.metrics.exchanges, 1, 'A full physical window must not spin the core')
      assert.equal(nav.metrics.restarts, 0)
      waiting = false
      wake()
    }
    // Wait until all 4 fetches are launched in parallel.
    for (let i = 0; i < 40 && deferreds.size < 4; ++i) await new Promise(r => setImmediate(r))
    assert.strictEqual(deferreds.size, 4, 'TerrainFetchPool did not fill all 4 slots')
    assert(!wake, 'Release the temporary capacity listener as soon as a transfer can start')
    // Settle keys 2 and 3 OUT OF ORDER while slow keys 0 and 1 remain in flight!
    const k2 = '2/3/2/0/0', k3 = '2/3/3/0/0', k0 = '2/3/0/0/0', k1 = '2/3/1/0/0'
    const d2 = deferreds.get(k2), d3 = deferreds.get(k3)
    deferreds.delete(k2); deferreds.delete(k3)
    d2.resolve({row: d2.row, status: 200, data: new Uint8Array(4), missing: false, descendantTermination: false, release() {}})
    d3.resolve({row: d3.row, status: 404, missing: true, descendantTermination: true, release() {}})
    await Promise.resolve()
    assert.equal(deferreds.size, 4, 'New requests must start before the next core exchange')
    assert(deferreds.has('2/3/4/0/0') && deferreds.has('2/3/5/0/0'))
    if (hold === 'changedView') {
      for (let i = 0; i < 40 && !submitted.length; ++i) await new Promise(r => setImmediate(r))
      assert.deepEqual(captures, [])
      assert.equal(cameras.length, 1)
      nav.setView({...cameras[0], yaw:.25}, .001, {continuous:true}, {reuseDetailCut:true})
      display.resolve()
      for (let i = 0; i < 40 && cameras.length < 2; ++i) await new Promise(r => setImmediate(r))
      assert.equal(cameras[1]?.yaw, .25, 'A camera change during capture must wake selection before old GETs finish')
      assert.equal(cancelledFetches, 0)
      return
    }
    for (let i = 0; i < 40 && captures.length < 1; ++i) await new Promise(r => setImmediate(r))
    assert(submitted.length >= 1, 'Out-of-order arrivals did not submit while slow keys 0/1 were still in flight')
    assert.deepStrictEqual(submitted[0], [[k2, 0, false], [k3, 1, true]])
    assert(captures.length >= 1, 'Streaming checkpoint did not publish before network completion')
    if (hold === 'expensive' || hold === 'local') {
      const submit = async (i, at) => {
        clock = at
        const key = '2/3/' + i + '/0/0', d = deferreds.get(key)
        deferreds.delete(key)
        d.resolve({row:d.row, status:200, data:new Uint8Array(4), release() {}})
        await new Promise(resolve => setImmediate(resolve))
      }
      if (hold === 'local') {
        await submit(4, 300)
        assert.equal(captures[1].clock, 400, 'Run the ready LOD step first, then publish before a network wait')
        await submit(5, 410)
      } else {
        assert.equal(clock, 300)
        await submit(4, 600)
        assert.equal(submitted.length, 2)
        assert.equal(captures.length, 1, 'Do not immediately stage another costly intermediate cut')
        await submit(5, 800)
      }
      assert.equal(captures.length, 2, 'Expose continued progress while slow inputs remain')
      await submit(0, clock + 1)
      await submit(1, clock + 1)
      assert.equal(await nav.whenIdle(), 'settled')
      assert.equal(captures.length, 3, 'Final availability bypasses the intermediate cooldown')
      assert.equal(captures[2].rev, revision)
      return
    }
    if (!hold) assert(nav.metrics.checkpointsPublished >= 1)
    if (hold === 'earlyFailure') {
      for (let i = 0; i < 40 && !nav.error; ++i) await new Promise(r => setImmediate(r))
      assert.equal(nav.phase, 'failed', 'An early checkpoint rejection must not sleep on an unrelated GET')
      assert.match(nav.error.message, /early checkpoint failure/)
      assert.equal(released, 1)
      assert.equal(cancelledFetches, 4)
      return
    }
    if (hold === 'cancelledView' || hold === 'afterDraw' || hold === 'endGesture' || hold === 'stagedView') {
      // A displayed intermediate surface can still have a presentation
      // wait after the GPU stage has gone away (the Beijing wheel case).
      pipeline.interactionActive = hold === 'endGesture' || hold === 'stagedView'
      if (pipeline.interactionActive)
        pipeline.surfaceStage = {spec:{viewVersion:nav.version, viewRestricted:hold === 'stagedView'}}
      nav.setView({...cameras[0], yaw:.25}, .001, {continuous:true}, {reuseDetailCut:true})
      if (hold === 'stagedView') {
        assert.equal(cancelledDisplays, 1, 'A stale restricted projection cannot enter the next view')
        pipeline.surfaceStage = null
        pipeline.interactionActive = false
      }
      if (hold === 'endGesture') {
        assert.equal(cancelledDisplays, 0, 'Keep intermediate presentation available during movement')
        const scene = Object.assign(Object.create(TerrainScene.prototype), {
          _ia:true, navigation:nav, previewZoom() {}, _wakeNav() {}})
        scene.interactionActive = false
        pipeline.interactionActive = false
      }
      assert.equal(cancelledDisplays, 1, 'Release every old wait without an externally triggered timeout')
      // The mock clock never advances. Neither an artificial cooldown nor a
      // pending terrain GET may block the stopped pose's first checkpoint.
      for (let i = 0; i < 40 && captures.length < 2; ++i) await new Promise(r => setImmediate(r))
      assert.equal(captures.length, 2)
      assert.equal(captures[1].version, nav.version)
      assert.equal(cancelledFetches, 0)
      assert.equal(nav.displayVersion, nav.version)
      assert.equal(nav.metrics.checkpointsPublished, 1, 'A cancelled receipt cannot replace the displayed cut')
      return
    }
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
    if (hold) {
      for (let i = 0; i < 40 && submitted.length < 2; ++i) await new Promise(r => setImmediate(r))
      assert.equal(submitted.flat().length, 6, 'Covered view must accept heights while its GPU checkpoint is pending')
      assert.equal(captures.length, 1, 'A second capture must wait for the first presentation')
      assert.equal(nav.metrics.checkpointsPublished, 0)
      if (hold === 'failure') {
        display.reject(Error('checkpoint rejected'))
        assert.equal(await nav.whenIdle(), 'failed')
        assert.match(nav.error.message, /checkpoint rejected/)
        assert.equal(released, 1)
        return
      }
      if (hold === 'cancel') {
        nav.pause()
        await nav.whenIdle()
        assert.equal(nav.metrics.captures, 0)
        assert.equal(released, 1)
        return
      }
      display.resolve()
    }
    assert.strictEqual(await nav.whenIdle(), 'settled')
    if (hold) assert.deepEqual(captures.map(x => x.rev), [2,3])
    assert.strictEqual(fetched, 6)
  } finally { display.resolve(); await nav.destroy() }
}

// A new snapshot changes priorities while two requests from the previous
// snapshot still fill the window. A response submitted to the core must not
// restart when another response frees a socket before the next snapshot.
async function verifyStreamingHandoff() {
  const active = new Map(), started = [], released = []
  const pool = new TerrainFetchPool({
    fetchTerrainRecord(row) {
      if (active.size === 2) return null
      started.push(row.key)
      const promise = new Promise(resolve => active.set(row.key, () => {
        active.delete(row.key)
        resolve({row, release: () => released.push(row.key)})
      }))
      return {promise, cancel: () => active.delete(row.key)}
    }
  }, {}, row => row.key, new TerrainWork())
  const queue = keys => {
    const q = new RequestQueue()
    for (const key of keys) q.add({key, priority:-q.length, queueIndex:-1})
    return q
  }
  pool.pump(queue('ab'))
  const next = queue('cdab')
  pool.pump(next)
  active.get('a')()
  await Promise.resolve()
  assert.deepStrictEqual(started, ['a', 'b', 'c'])
  const [handoff] = pool.takeArrived()
  assert.strictEqual(handoff.row.key, 'a')
  active.get('b')()
  await Promise.resolve()
  active.get('c')()
  await Promise.resolve()
  assert.deepStrictEqual(started, ['a', 'b', 'c', 'd'], 'Repeated terrain GET during the core exchange')
  assert.strictEqual(next.length, 0)
  handoff.release()
  pool.pump(queue('bca'))
  assert.deepStrictEqual(started, ['a', 'b', 'c', 'd', 'a'], 'Fresh demand must remain eligible after handoff')
  pool.cancel()
  assert.deepStrictEqual(released, ['a','b','c'])
  assert.strictEqual(active.size, 0)
}

const deadline=setTimeout(()=>{throw Error('Navigation did not drain')},170000)
verifyStreamingHandoff().then(verifyArrivalLiveness).then(verifyCapacityLiveness).then(verifyPrecisionHandoffs).then(verifyReciprocalZoomReturn).then(verifyCoveredWheelPreview).then(verifyCoveredFlightTransit)
  .then(async () => {
    await verifyOutOfOrderStreamingAndCheckpoints('', true)
    for (const hold of ['', 'success', 'failure', 'earlyFailure', 'expensive', 'local', 'changedView', 'cancelledView', 'afterDraw', 'endGesture', 'stagedView', 'cancel'])
      await verifyOutOfOrderStreamingAndCheckpoints(hold)
    await main(false)
    await main(true)
  }).then(() => console.log('terrain_navigation verified')).catch(error => { console.error(error); process.exitCode = 1 }).finally(()=>clearTimeout(deadline))
