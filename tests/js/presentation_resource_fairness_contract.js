const assert = require('assert')
const {FrameCoordinator} = require('../../sdk/js/runtime/frame_coordinator')
const {CooperativeStages} = require('../reference/sdk/js/runtime/cooperative_stages')
const {FakeGl, FakeCanvas} = require('./support/webgl_fixture')

// Keep the real renderer resource entry points and host scheduler. GPU/CPU
// producers are observers here; the adjacent presentation_resources_contract
// verifies real cache ownership and GL submission independently.
module.exports = function (Renderer) {
  const originalPerformance = Object.getOwnPropertyDescriptor(global, 'performance')
  let active
  const fixtures = []
  Object.defineProperty(global, 'performance', {configurable: true,
    value: {now: () => active ? active.now : 0}})
  function fixture() {
    const state = {now: 0, serial: 0, turn: 0, step: 0, sync: [], wakes: [], deadlines: [],
      polls: 0, world: 0, selection: 0, prepares: 0, uploads: 0, pins: 0, renders: 0, errors: []}
    active = state
    const tasks = new Map(), frames = new Map(), r = Object.create(Renderer.prototype)
    const clock = new FrameCoordinator({now: () => state.now,
      setTask(callback, delay) {
        const id = ++state.serial
        tasks.set(id, {callback, due: state.now + delay}); return id
      },
      clearTask(id) {tasks.delete(id)},
      requestFrame(callback) {const id = ++state.serial; frames.set(id, callback); return id},
      cancelFrame(id) {frames.delete(id)},
      render() {assert.fail('Resource preparation depended on display delivery')},
      onError(error) {state.errors.push(error)}
    })
    Object.assign(r, {gl: {}, destroyed: false, paused: false, contextLost: false, mode: 'height',
      visibility: null, current: {imageryPlan: {quality: {coarsening: true}}},
      cameraVersion: 0, plannedCameraVersion: 0, presentationResourcesPending: false,
      presentationPreparationDue: false, resourcesRequested: false, geometryCoverageDraws: [],
      renderDraws: [], presentedTextures: new Map(), heldCandidate: {}, geometryPublicationPending: false,
      resourceAdmissionDirty: false, resourceReceiptDirty: false, renderRequested: false,
      asyncGpu: false, performanceStats: {},
      resourceStages: new CooperativeStages(13),
      checkContextLoss() {return this.contextLost},
      requestResourcesCallback(delay = 0) {
        state.wakes.push(delay)
        clock.enqueueWork('gpu', (started, deadline) => r.advanceResources(deadline), delay)
      },
      requestRenderCallback() {++state.renders},
      updateGpuResources() {++state.uploads; this.resourcesRequested = false},
      partitionGroups: {advanceSelection() {++state.selection}},
      coverageImages: {advance(deadline) {
        state.deadlines.push({turn: state.turn, started: state.now, coverage: deadline})
        state.now += 0.25
      }},
      worldDisplay: {advance(deadline) {
        ++state.world
        state.deadlines[state.deadlines.length - 1].world = deadline
      }},
      textures: {protectPresented() {++state.pins}, prepareUploads() {++state.prepares},
        refreshPresentation(retained, coarsening) {
          assert.strictEqual(retained[0].texture.step, state.step, 'Synchronization captured superseded display')
          assert.strictEqual(coarsening, r.plannedCameraVersion === r.cameraVersion)
          state.sync.push({step: state.step, turn: state.turn})
          state.now += 3
        }},
      submissions: {pending: true, uploading: false, poll() {++state.polls}}
    })
    const f = {r, state, clock, tasks, frames,
      display() {
        active = state
        ++state.step; r.cameraVersion = state.step
        r.plannedCameraVersion = state.step % 4 ? state.step : state.step - 1
        r.renderDraws = [{step: state.step}]
        r.presentedTextures = new Map([[state.step, {step: state.step}]])
        r.requestPresentationResources()
        assert.strictEqual(state.pins, state.step, 'Display did not immediately protect its ownership')
      },
      turn(at) {
        active = state
        assert.strictEqual(tasks.size, 1, 'Resource wake was lost or created multiple host callbacks')
        const [id, task] = [...tasks][0]
        tasks.delete(id)
        state.now = Math.max(state.now, task.due, at === undefined ? state.now : at)
        ++state.turn; task.callback()
      },
      close() {
        r.destroyed = true; clock.destroy()
        assert.strictEqual(tasks.size, 0); assert.strictEqual(frames.size, 0)
        assert.strictEqual(clock.snapshot().pendingWork, 0)
      }}
    fixtures.push(f)
    return f
  }
  try {
    const budget = fixture()
    budget.display(); budget.turn()
    assert.strictEqual(budget.state.now, 3)
    assert.strictEqual(budget.state.sync.length, 1)
    assert.strictEqual(budget.state.world + budget.state.selection, 0,
      'Reconciliation spent the following preparation slice in the same host task')
    assert.strictEqual(budget.state.polls, 1, 'Reconciliation postponed the independent GPU receipt')
    assert.strictEqual(budget.clock.snapshot().pendingWork, 1)
    budget.turn(100)
    assert.deepStrictEqual(budget.state.deadlines, [{turn: 2, started: 100, coverage: 101, world: 104}],
      'Preparation inherited the reconciliation deadline or expanded its original 1/4ms budgets')
    assert.strictEqual(budget.state.polls, 2)
    assert.strictEqual(budget.state.prepares, 1)
    assert.strictEqual(budget.state.uploads, 1, 'A pending draw fence suppressed the upload opportunity')
    budget.close()

    const continuous = fixture()
    for (let pair = 0; pair < 12; ++pair) {
      for (let phase = 0; phase < 2; ++phase) {continuous.display(); continuous.turn()}
      const s = continuous.state
      assert.strictEqual(s.sync.length, pair + 1)
      for (const name of ['world', 'selection', 'prepares', 'uploads']) {
        assert.strictEqual(s[name], pair + 1, 'Continuous presentation starved ' + name)
      }
      assert.strictEqual(s.polls, 2 * (pair + 1), 'Receipt polling waited for presentation reconciliation')
      assert(continuous.r.presentationResourcesPending)
      assert.strictEqual(continuous.clock.snapshot().pendingWork, 1,
        'The pending-GPU early return lost a newer presentation update')
    }
    for (const d of continuous.state.deadlines) {
      assert.strictEqual(d.coverage - d.started, 1)
      assert.strictEqual(d.world - d.started, 4)
    }
    assert.deepStrictEqual(continuous.state.errors, [])
    continuous.close()

    // The bounded display-offer return may request a delayed wake. Outstanding
    // reconciliation still needs a zero-delay successor, coalesced by the host.
    const offer = fixture()
    offer.display(); offer.turn(); offer.display()
    Object.assign(offer.r, {asyncGpu: true, renderRequested: true, renderedSurface: {},
      presentedCameraVersion: offer.r.cameraVersion, needsPreparedDisplay: () => true,
      resourcePresentationDeadline: 0, resourceDisplayOfferUntil: 100})
    offer.r.submissions.pending = false; offer.state.wakes = []
    offer.turn()
    assert.strictEqual(offer.state.world, 1)
    assert(offer.state.wakes[0] > 0 && offer.state.wakes[offer.state.wakes.length - 1] === 0)
    assert.strictEqual([...offer.tasks.values()][0].due, offer.state.now,
      'A display offer postponed already pending reconciliation')
    offer.close()

    for (const property of ['paused', 'contextLost', 'destroyed']) {
      const before = fixture()
      before.display(); before.r[property] = true
      const wakes = before.state.wakes.length
      before.turn(); before.r.requestResources()
      assert.strictEqual(before.state.wakes.length, wakes, 'Entry guard revived ' + property)
      assert.strictEqual(before.state.polls + before.state.world, 0)
      assert.strictEqual(before.tasks.size, 0)
      if (property !== 'destroyed') {
        before.r[property] = false; before.r.requestResources()
        before.turn(); before.turn(100)
        assert.strictEqual(before.state.world, 1, property + ' did not resume preparation')
        assert.strictEqual(before.state.deadlines[0].world, 104)
      }
      before.close()

      const during = fixture()
      during.display(); during.turn(); during.display()
      let stoppedAt
      during.r.worldDisplay.advance = () => {
        ++during.state.world; during.r[property] = true
        during.clock.cancelWork('gpu'); stoppedAt = during.state.wakes.length
      }
      during.turn()
      assert.strictEqual(during.state.wakes.length, stoppedAt, 'Finalization revived ' + property)
      assert.strictEqual(during.tasks.size, 0)
      during.close()
    }

    const failed = fixture()
    failed.display(); failed.turn(); failed.display()
    failed.r.partitionGroups.advanceSelection = () => {throw Error('synthetic preparation failure')}
    failed.turn()
    assert.strictEqual(failed.state.errors.length, 1)
    assert.match(failed.state.errors[0].message, /synthetic preparation failure/)
    assert(failed.r.presentationResourcesPending)
    assert.strictEqual(failed.clock.snapshot().pendingWork, 1,
      'An ordinary-task failure discarded a newer presentation update')
    failed.close()

    const real = new Renderer(new FakeCanvas(new FakeGl()), {mode: 'height', urlForTile: () => '',
      requestResources() {}, cancelResources() {}})
    try {
      assert.strictEqual(real.presentationPreparationDue, false)
      real.presentationPreparationDue = true; real.requestPresentationResources()
      real.setImagerySource({kind: 'global-geodetic', matrix_level_offset: 0, level_zero_columns: 2,
        level_zero_rows: 1, tile_size: 16, minimum_level: 0, maximum_level: 8,
        bounds: [[-180,-90], [180,90]]}, () => '')
      assert(!real.presentationResourcesPending && !real.presentationPreparationDue)
      real.presentationPreparationDue = true
    } finally {real.destroy()}
    assert(!real.presentationResourcesPending && !real.presentationPreparationDue)
    assert.strictEqual(real.resourceLedger.bytes, 0)
  } finally {
    for (const f of fixtures) f.close()
    if (originalPerformance) Object.defineProperty(global, 'performance', originalPerformance)
    else delete global.performance
  }
}

if (require.main === module) {
  module.exports(require('../reference/adapters/webgl/terra_webgl_renderer').TerraWebGlRenderer)
  console.log('Presentation resource fairness: original budgets, bounded progress and stopped callbacks passed')
}
