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
  await send({ type: 'initialize' })
  scope.onmessage({ data: { type: 'view', revision: 1 } })
  const imagery = { descriptor: { matrix_level_offset: 0 }, maximumTextures: 32 }
  const view = { camera: { longitudeDegrees: 0, latitudeDegrees: 0 },
    viewport: { width: 100, height: 100 }, viewRevision: 1 }
  await send(Object.assign({ type: 'step', threshold: 1, budget: {}, residentIds: [], imagery }, view))
  assert.strictEqual(planning, 0, 'Terrain I/O must be published before imagery planning')
  await send(Object.assign({ type: 'imagery', sequence: 1, imagery }, view))
  let started = new Promise(resolve => { entered = resolve })
  const update = send(Object.assign({ type: 'imagery', sequence: 1,
    imagery: Object.assign({}, imagery, { maximumTextures: 64 }) }, view))
  await started
  const receipt = send({ type: 'present', sequence: 1 })
  const data = send({ type: 'call', method: 'submitRecord', args: [] })
  await Promise.all([receipt, data, update])
  assert(events.indexOf('receipt') < events.lastIndexOf('planned'), 'Receipt waited for the whole imagery job')
  assert(events.indexOf('data') < events.lastIndexOf('planned'), 'Data arrival waited for the whole imagery job')
  started = new Promise(resolve => { entered = resolve })
  const stale = send(Object.assign({ type: 'imagery', sequence: 1,
    imagery: Object.assign({}, imagery, { maximumTextures: 128 }) }, view))
  await started
  scope.onmessage({ data: { type: 'view', revision: 2 } })
  assert.strictEqual((await stale).superseded, true, 'Old camera work continued through the next checkpoint')
  assert.strictEqual(responses.size, 0)
  planning = 0
  const host = new TerrainWorkerHost({ abi })
  await host.handle({ type: 'initialize' })
  await host.handle(Object.assign({ type: 'step', threshold: 1, budget: {}, residentIds: [], imagery }, view))
  await host.handle(Object.assign({type: 'imagery', sequence: 1, imagery}, view))
  assert(host.imageryMeasurements.size > 0)
  const measured = host.imageryMeasurements
  const beginCount = begun
  await host.handle(Object.assign({ type: 'imagery', sequence: 1,
    imagery: Object.assign({}, imagery, { admissionRevision: 1 }) }, view))
  assert.strictEqual(host.imageryMeasurements, measured, 'Resource admission invalidated unchanged screen measurements')
  assert.strictEqual(begun, beginCount, 'Resource admission recopied unchanged native demand')
  await host.handle({ type: 'discard', sequence: 1 })
  assert.strictEqual(host.imageryMeasurements, null, 'Discarded imagery planning retained mesh resources')
  assert.strictEqual(host.imagerySourceDraws, null)
  planning = 0
  await host.handle(Object.assign({ type: 'step', threshold: 1, budget: {}, residentIds: [], imagery }, view))
  await host.handle(Object.assign({type: 'imagery', sequence: 1, imagery}, view))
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
  try {
    Date.now = () => ++ticks
    surfacePlan.surfaceMeasurements = function* (...args) {
      for (let i = 0; i < 50; ++i) { ++visits; yield }
      return yield* measure(...args)
    }
    let plan
    do {
      plan = await host.handle(Object.assign({type: 'imagery', sequence: 1, imagery}, view))
      if (plan.pending) {
        ++pending
        await host.handle({type: 'call', method: 'submitRecord', args: []})
      }
      assert(pending < 100, 'Measurement continuation restarted instead of retaining progress')
    } while (plan.pending)
    assert(pending > 2, 'A long near-surface measurement must return between time slices')
    assert.strictEqual(visits, 50, 'Continuation repeated already measured work')
  } finally { Date.now = clock; surfacePlan.surfaceMeasurements = measure }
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
  console.log('Worker checkpoints, receipt priority, and latest-camera contracts passed.')
}
main().catch(error => { console.error(error.stack); process.exitCode = 1 })
