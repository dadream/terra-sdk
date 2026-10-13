const assert = require('assert')
const {TerrainWorkerHost} = require('../../adapters/wasm/terra_worker_host')

module.exports = async function () {
  const host = new TerrainWorkerHost({}), clock = Date.now
  let now = 0, closed = 0
  Date.now = () => now
  host.abi = {}
  host.manifest = {radius: 6378000}
  const snapshot = {projectionView: [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}
  host.frames.presented = {frame: {sequence:1, ...snapshot}, draws:[], resources:new Map(),
    updateState:{modelRevision:1}, meshIdentity:'same'}
  host.planImagery = async () => ({pending:true})
  const view = revision => ({type:'view', revision, snapshot,
    camera:{distance:1000, longitudeDegrees:revision*1e-7, latitudeDegrees:0},
    viewport:{height:360, width:640, fovRadians:1}})
  const plan = () => host.handle({sequence:1, imagery:{descriptor:{}},
    viewRevision:host.latestViewRevision, ...host.latestView, type:'imagery'})
  try {
    host.observeView(view(1))
    await plan()
    const first = host.imageryJob
    host.measurementJob = {draws:[], measured:new Map(), work:{return(){++closed}}}
    // Continuous movement must keep useful work, even across many revisions.
    for (let revision=2; revision<=25; ++revision) {
      now += 30; host.observeView(view(revision)); await plan()
      assert.strictEqual(host.imageryJob, first, 'Small continuous input restarted projection')
    }
    const changedAt = host.latestViewAt
    now += 159; host.observeView(view(25)); host.observeView(view(24)); await plan()
    assert.strictEqual(host.latestViewAt, changedAt, 'Duplicate/stale notifications postponed settlement')
    assert.strictEqual(host.imageryJob, first)
    ++now
    const result = await plan(), settled = host.imageryJob
    assert.notStrictEqual(settled, first, 'A quiet current view waited for obsolete projection to finish')
    assert.strictEqual(settled.viewRevision, 25)
    assert.strictEqual(result.viewRevision, 25)
    assert.strictEqual(result.settledRebases, 1)
    assert.strictEqual(closed, 1, 'Obsolete projection iterator retained borrowed inputs')
    host.measurementJob = {draws:[], measured:new Map(), work:{return(){++closed}}}
    for (let revision=2; revision<=30; ++revision) {
      now += 200; host.frames.presented.updateState = {modelRevision:revision}
      await plan()
      assert.strictEqual(host.imageryJob, settled, 'Same-view terrain work repeatedly rebased projection')
    }
    assert.strictEqual(host.imagerySettledRebases, 1)
    assert.strictEqual(closed, 1)
    // Input slower than the quiet interval must not cancel every replacement
    // before it can publish. Only one quiet rebase is allowed in this chain.
    for (let revision=26; revision<=40; ++revision) {
      host.observeView(view(revision)); now += 200; await plan()
      assert.strictEqual(host.imageryJob, settled, 'Intermittent small input starved the replacement')
    }
    assert.strictEqual(host.imagerySettledRebases, 1)
    // A large scale jump remains allowed to abandon this now-useless view.
    host.observeView({...view(41), camera:{...view(41).camera, distance:100000}})
    await plan()
    assert.notStrictEqual(host.imageryJob, settled, 'Progress protection blocked a large scale change')
    assert.strictEqual(host.imageryJob.viewRevision, 41)
    assert.strictEqual(closed, 2)
  } finally {host.clearPlanning(); Date.now = clock}
  assert.strictEqual(closed, 2)
  console.log('Quiet latest-view adoption, continuous input progress and same-view terrain reuse passed')
}
