const assert = require('assert')
const { install, TerrainWorkerHost } = require('../../apps/miniprogram/utils/terra_worker_host')
const surfacePlan = require('../../apps/miniprogram/utils/terra_surface_plan')

async function main() {
  const events = [], responses = new Map()
  let nextId = 1, entered, planning = 0, begun = 0
  const abi = {
    incrementalLayout: true, imageryLayout: true,
    setViewport() {}, setCamera() {}, setGlobeTarget() {},
    updateStep() { return { sequence: 1, projectionView: new Float64Array([
      1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]), cameraPosition: [0,0,2] } },
    getUpdateState: () => ({ meshRevision: 1 }),
    getMeshResources: () => [{ resourceId: 1, flags: 0, firstIndex: 0, indexCount: 3,
      origin: [0,0,0], texture: { level: 0, matrix: 0, row: 0, column: 0 } }],
    copyMeshResource: () => ({ resourceId: 1, positions: new Float32Array([0,0,0,1,0,0,0,1,0]),
      textureUv: new Float32Array([0,0,1,0,0,1]) }),
    getIndices: () => new Uint16Array([0,1,2]), getRequests: () => [], memoryBytes: () => 0,
    presentFrame() { events.push('receipt') },
    submitRecord() { events.push('data') },
    async planImageryAsync(draws, measure, options) {
      if (!options.continuation) ++begun
      if (++planning > 1) {
        events.push('planning')
        entered()
        await options.yieldWork()
        await options.yieldWork()
      }
      events.push('planned')
      return { draws, levels: new Set(), quality: { planningComplete: true } }
    }
  }
  const scope = { postMessage(message) {
    const response = responses.get(message.id)
    responses.delete(message.id)
    if (message.error) response.reject(new Error(message.error))
    else response.resolve(message.value)
  } }
  install(scope, { abi })
  function send(message) {
    const id = nextId++
    return new Promise((resolve, reject) => {
      responses.set(id, { resolve, reject })
      scope.onmessage({ data: Object.assign({ id }, message) })
    })
  }
  async function planUntilDone(message) {
    let result
    for (let i = 0; i < 100; ++i) {
      result = await send(message)
      if (!result.pending && !result.continuation) return result
    }
    throw new Error('Worker fixture planning did not finish')
  }
  await send({ type: 'initialize' })
  scope.onmessage({ data: { type: 'view', revision: 1 } })
  const imagery = { descriptor: { matrix_level_offset: 0 }, maximumTextures: 32 }
  const view = { camera: { longitudeDegrees: 0, latitudeDegrees: 0 },
    viewport: { width: 100, height: 100 }, viewRevision: 1 }
  await send(Object.assign({ type: 'step', threshold: 1, budget: {}, residentIds: [], imagery }, view))
  assert.strictEqual(planning, 0, 'Terrain I/O must be published before imagery planning')
  await planUntilDone(Object.assign({ type: 'imagery', sequence: 1, imagery }, view))
  let started = new Promise(resolve => { entered = resolve })
  const update = planUntilDone(Object.assign({ type: 'imagery', sequence: 1,
    imagery: Object.assign({}, imagery, { maximumTextures: 64 }) }, view))
  await started
  const receipt = send({ type: 'present', sequence: 1 })
  const data = send({ type: 'call', method: 'submitRecord', args: [] })
  await Promise.all([receipt, data, update])
  assert(events.indexOf('receipt') < events.lastIndexOf('planned'), 'Receipt waited for the whole imagery job')
  assert(events.indexOf('data') < events.lastIndexOf('planned'), 'Data arrival waited for the whole imagery job')
  started = new Promise(resolve => { entered = resolve })
  const stale = planUntilDone(Object.assign({ type: 'imagery', sequence: 1,
    imagery: Object.assign({}, imagery, { maximumTextures: 128 }) }, view))
  await started
  scope.onmessage({ data: { type: 'view', revision: 2 } })
  const partitions = send({type: 'partition', resourceId: 1, viewRevision: 1,
    cells: [{key: 'all', bounds: {minimumU: 0, maximumU: 1, minimumV: 0, maximumV: 1}}]})
  const completed = await stale
  assert.strictEqual(completed.superseded, undefined, 'Pointer movement cancelled a started imagery snapshot')
  assert.strictEqual(completed.viewRevision, 1, 'A completed old snapshot was mislabeled as the new view')
  assert((await partitions).length > 0, 'Pointer movement cancelled immutable texture partitions')
  assert.strictEqual((await send(Object.assign({type: 'step'}, view))).superseded, true,
    'Obsolete terrain work must still be cancelled')
  assert.strictEqual(responses.size, 0)
  planning = 0
  const host = new TerrainWorkerHost({ abi })
  async function planHost(message) {
    for (let i = 0; i < 100; ++i) {
      const result = await host.handle(message)
      if (!result.pending && !result.continuation) return result
    }
    throw new Error('Host fixture planning did not finish')
  }
  await host.handle({ type: 'initialize' })
  await host.handle(Object.assign({ type: 'step', threshold: 1, budget: {}, residentIds: [], imagery }, view))
  await planHost(Object.assign({type: 'imagery', sequence: 1, imagery}, view))
  assert(host.imageryMeasurements.size > 0)
  const measured = host.imageryMeasurements
  const beginCount = begun
  await planHost(Object.assign({ type: 'imagery', sequence: 1,
    imagery: Object.assign({}, imagery, { admissionRevision: 1 }) }, view))
  assert.strictEqual(host.imageryMeasurements, measured, 'Resource admission invalidated unchanged screen measurements')
  assert.strictEqual(begun, beginCount, 'Resource admission recopied unchanged native demand')
  await host.handle({ type: 'discard', sequence: 1 })
  assert.strictEqual(host.imageryMeasurements, null, 'Discarded imagery planning retained mesh resources')
  assert.strictEqual(host.imagerySourceDraws, null)
  assert.strictEqual(await host.handle({type: 'partition', resourceId: 99, cells: []}), null,
    'Retired Worker resources must allow partitioning the retained renderer model')
  planning = 0
  await host.handle(Object.assign({ type: 'step', threshold: 1, budget: {}, residentIds: [], imagery }, view))
  await planHost(Object.assign({type: 'imagery', sequence: 1, imagery}, view))
  await host.handle({ type: 'present', sequence: 1 })
  let batches = 0, receipts = 0
  abi.getUpdateState = () => ({ meshRevision: 1, budgetExhausted: ++batches < 5 })
  abi.presentFrame = () => { ++receipts }
  await host.handle(Object.assign({ type: 'step', threshold: 1, budget: {}, residentIds: [1], imagery }, view))
  assert(batches > 1 && batches <= 5, 'Unchanged-cut work must advance within the batch time limit')
  assert.strictEqual(receipts, 0, 'Background continuation falsely acknowledged GPU presentation')
  await host.handle({type: 'present', sequence: 1})
  while (batches < 5) {
    await host.handle(Object.assign({type: 'step', threshold: 1, budget: {}, residentIds: [1], imagery}, view))
    await host.handle({type: 'present', sequence: 1})
  }
  const retainedMeasurement = host.imageryMeasurements.get(1)
  abi.getUpdateState = () => ({meshRevision: 2, budgetExhausted: false})
  await host.handle(Object.assign({type: 'step', threshold: 1, budget: {}, residentIds: [1], imagery}, view))
  assert.strictEqual(host.imageryMeasurements.get(1), retainedMeasurement,
    'Refinement elsewhere invalidated an unchanged mesh screen measurement')
  let absentCalls = 0
  abi.noDataRecord = () => { ++absentCalls }
  await host.handle({type: 'call', method: 'noDataRecord', args: [{}]})
  assert.strictEqual(absentCalls, 1, 'Confirmed missing detail must reach the native owner')
  await host.handle({type: 'present', sequence: 1})
  host.clearPlanning()
  const clock = Date.now, measure = surfacePlan.surfaceMeasurements
  let ticks = 0, visits = 0, pending = 0
  const projectionMatrices = []
  try {
    Date.now = () => ++ticks
    surfacePlan.surfaceMeasurements = function* (...args) {
      if (!args[3]) {
        projectionMatrices.push(args[2].matrix[0])
        for (let i = 0; i < 50; ++i) { ++visits; yield }
      }
      return yield* measure(...args)
    }
    let plan
    const snapshot = {projectionView: new Float64Array([2,0,0,0,0,2,0,0,0,0,1,0,0,0,0,1]),
      cameraPosition: [0,0,2]}
    let latestView = Object.assign({}, view, {snapshot})
    do {
      plan = await host.handle(Object.assign({type: 'imagery', sequence: 1, imagery}, latestView))
      if (plan.pending || plan.continuation) {
        ++pending
        ticks += 200 // Time waiting between RPCs must not retire pure-pan work.
        latestView = Object.assign({}, view, {viewRevision: pending + 1,
          camera: {longitudeDegrees: pending, latitudeDegrees: 0}})
        host.latestViewRevision = latestView.viewRevision
        abi.getUpdateState = () => ({meshRevision: pending + 2})
        await host.handle(Object.assign({type: 'step', threshold: 1, budget: {}, residentIds: [1]}, latestView))
        await host.handle({type: 'present', sequence: 1})
        host.discardFailedStep()
        await host.handle({type: 'call', method: 'submitRecord', args: []})
      }
      assert(pending < 100, 'Measurement continuation restarted instead of retaining progress')
    } while (plan.pending || plan.continuation)
    assert(pending > 2, 'A long near-surface measurement must return between time slices')
    assert.strictEqual(visits, 50, 'Continuation repeated already measured work')
    assert(plan.cameraPlanAgeMs > 1000, 'The pan fixture must outlive the former age cutoff')
    assert.strictEqual(plan.viewRevision, view.viewRevision)
    assert.deepStrictEqual(projectionMatrices, [2],
      'Imagery used the old terrain camera or restarted its snapshot after movement')
    assert.strictEqual(host.imageryJob, null, 'Completed snapshot retained an extra terrain cut')
  } finally { Date.now = clock; surfacePlan.surfaceMeasurements = measure }
  host.latestViewRevision = view.viewRevision
  let priorities = 0
  abi.getUpdateState = () => ({meshRevision: 2, pendingPriorityUpdateCount: Math.max(0, 40 - ++priorities)})
  let publications = 0
  while (priorities < 40) {
    const packet = await host.handle(Object.assign({type: 'step', threshold: 1, budget: {}, residentIds: [1]}, view))
    await host.handle({type: 'present', sequence: packet.frame.sequence})
    ++publications
    assert(publications < 45, 'Incomplete priorities prevented subsequent terrain advancement')
  }
  assert(publications > 1, 'The priority fixture must span more than one publication')
  const streaming = new TerrainWorkerHost({abi: Object.assign({}, abi, {
    getUpdateState: () => ({meshRevision: 1}),
    getMeshResources: () => Array.from({length: 8}, (_, i) => ({resourceId: i + 1,
      flags: 0, firstIndex: 0, indexCount: 3, origin: [0,0,0],
      texture: {level: 2, matrix: 2, row: 0, column: i}}))
  })})
  await streaming.handle({type: 'initialize'})
  await streaming.handle(Object.assign({type: 'step', threshold: 1, budget: {}, residentIds: []}, view))
  const realClock = Date.now
  try {
    let now = 0, preview
    Date.now = () => ++now
    for (let i = 0; i < 30; ++i) {
      preview = await streaming.handle(Object.assign({type: 'imagery', sequence: 1,
        imagery: Object.assign({}, imagery, {maximumTextures: 3})}, view))
      if (preview.imageryPlan && preview.imageryPlan.quality.measurementPending) break
    }
    assert(preview.continuation, 'Measured regions waited for the whole view before publishing demand')
    assert(streaming.measurementJob && streaming.measurementJob.measured.size < 8)
    assert(preview.imageryPlan.draws.length > 0)
    assert(preview.imageryPlan.draws.every(draw => !draw.imageryClipCell &&
      draw.texture.level <= draw.sourceTexture.level), 'Measurement preview required new terrain partitions')
    assert(new Set(preview.imageryPlan.draws.map(draw => JSON.stringify(draw.texture))).size <= 3)
  } finally { Date.now = realClock; streaming.clearPlanning() }
  const nativeContinuations = []
  const refining = new TerrainWorkerHost({abi: Object.assign({}, abi, {
    getUpdateState: () => ({meshRevision: 1}),
    async planImageryAsync(draws, measure, options) {
      nativeContinuations.push(options.continuation)
      return {draws, levels: new Set(), quality: {planningComplete: nativeContinuations.length >= 3}}
    }
  })})
  await refining.handle({type: 'initialize'})
  await refining.handle(Object.assign({type: 'step', threshold: 1, budget: {}, residentIds: []}, view))
  let refined
  for (let i = 0; i < 100; ++i) {
    refined = await refining.handle(Object.assign({}, view, {type: 'imagery', sequence: 1, imagery,
      viewRevision: i + 1, camera: {longitudeDegrees: i, latitudeDegrees: 0}}))
    if (refined.imageryPlan && refined.imageryPlan.quality.planningComplete === false) {
      assert(refined.continuation && refining.imageryJob,
        'An unfinished Native round retired the persistent camera snapshot')
    }
    if (!refined.pending && !refined.continuation) break
  }
  assert(refined.imageryPlan.quality.planningComplete, 'Native refinement never completed during pan')
  assert.deepStrictEqual(nativeContinuations, [false, true, true],
    'Pointer movement restarted Native demand between refinement rounds')
  assert.strictEqual(refined.viewRevision, view.viewRevision)
  assert.strictEqual(refining.imageryJob, null)
  const zoom = new TerrainWorkerHost({abi: Object.assign({}, abi, {
    getUpdateState: () => ({meshRevision:1}),
    planImageryAsync: async draws => ({draws,levels:new Set(),quality:{planningComplete:true}})
  })})
  await zoom.handle({type:'initialize'})
  zoom.manifest = {radius:6371000}
  await zoom.handle(Object.assign({type:'step',threshold:1,budget:{},residentIds:[]},view))
  const precise = surfacePlan.surfaceMeasurements, clockBeforeZoom = Date.now
  try {
    let now = 0, obsoleteVisits = 0
    Date.now = () => ++now
    surfacePlan.surfaceMeasurements = function* (...args) {
      if (!args[3] && args[2].matrix[0] === 2) {
        for (let i=0;i<50;++i) { ++obsoleteVisits; yield }
      }
      return yield* precise(...args)
    }
    const request = (revision,range,scale) => Object.assign({},view,{
      type:'imagery',sequence:1,imagery,viewRevision:revision,
      camera:{distance:zoom.manifest.radius+range},
      snapshot:{projectionView:new Float64Array([scale,0,0,0,0,scale,0,0,0,0,1,0,0,0,0,1]),
        cameraPosition:[0,0,range]}})
    await zoom.handle(request(1,100,2))
    await zoom.handle(request(1,100,2))
    assert(obsoleteVisits>0 && obsoleteVisits<50)
    const beforeZoom = obsoleteVisits
    zoom.latestViewRevision=2
    zoom.latestView=Object.assign(request(2,1e8,0.00001),{type:'view',revision:2})
    const global = await zoom.handle(request(1,100,2))
    assert.strictEqual(global.viewRevision,2,'Global coverage waited for obsolete near-ground work')
    assert(global.continuation && global.imageryPlan.quality.coarsening)
    assert.strictEqual(obsoleteVisits,beforeZoom,'Scale change continued obsolete triangle measurement')
    assert(global.measurements.every(m=>m.pixelsPerUv<1),'New coverage used the old projection')
    zoom.latestViewRevision=3
    zoom.latestView=Object.assign(request(3,100,2),{type:'view',revision:3})
    const reversed = await zoom.handle(request(3,100,2))
    assert.strictEqual(reversed.viewRevision,3,'A zoom reversal completed the wrong camera epoch')
    assert.strictEqual(reversed.imageryPlan.quality.coarsening,false)
  } finally {Date.now=clockBeforeZoom;surfacePlan.surfaceMeasurements=precise;zoom.clearPlanning()}
  console.log('Worker checkpoints, receipt priority, and latest-camera contracts passed.')
}
const deadline = setTimeout(() => {console.error('Worker scheduling test did not finish'); process.exit(1)}, 10000)
main().catch(error => { console.error(error.stack); process.exitCode = 1 }).finally(() => clearTimeout(deadline))
