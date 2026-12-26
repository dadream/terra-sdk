const assert = require('assert')
const {AsyncGl,FakeCanvas,frame} = require('./support/webgl_fixture')

module.exports = function(Renderer) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'performance')
  let now = 0
  Object.defineProperty(globalThis, 'performance', {configurable:true,value:{now:() => now}})
  const wakes = [], gl = new AsyncGl()
  let r
  try {
    r = new Renderer(new FakeCanvas(gl), {mode:'height', requestRender() {},
      requestResources: delay => wakes.push(delay), maximumResourceBytes:4*1024*1024,
      urlForTile:() => {throw Error('Unexpected resource-turn network')}})
    r.textures.scheduler.pause()
    r.setMeshFrame({...frame(),sequence:1}, [], new Map(), new Uint16Array(0), {modelRevision:1})
    r.renderRequested = false; r.resourcesRequested = true
    const originalUpload = r.updateGpuResources, originalPoll = r.pollGpuResources,
      originalPartitions = r.processPartitionUploads, originalPump = r.pumpPartitionRequests, calls = []
    const step = (name, cost, limit) => {
      if (limit !== undefined) assert(now < limit, 'Started '+name+' after the host deadline')
      calls.push(name); now += cost
    }
    r.pollGpuResources = () => {step('receipt', 1); return true}
    r.partitionGroups.advanceSelection = limit => step('selection', 1, limit)
    r.resourceReceiptDirty = true
    r.textures.advance = () => step('admission', 2)
    r.textures.prepareUploads = () => step('decode', 1)
    r.pumpPartitionRequests = () => step('partition', 1)
    r.prepareGeometry = () => step('geometry', 1)
    r.coverageImages.advance = limit => step('coverage', 2, limit)
    r.worldDisplay.advance = limit => step('world', 4, limit)
    r.updateGpuResources = limit => step('upload', 2, limit)

    r.advanceResources(4)
    assert.deepStrictEqual(calls, ['receipt','selection','admission'],
      'Resource work started another producer after exhausting the host budget')
    assert(wakes.includes(0), 'Deferred CPU work has no continuation')
    r.resourceStages.cursor = 10
    r.advanceResources(8)
    assert.deepStrictEqual(calls.slice(3), ['receipt','world'], 'World preparation lost its opportunity')
    r.advanceResources(13)
    assert.deepStrictEqual(calls.slice(5), ['receipt','upload','selection'],
      'An expensive world phase starved GPU uploads or receipt consumption')

    // A job entering late in the coordinator's host slice gets only what is
    // left. It must not start a fresh four milliseconds of downstream phases.
    r.resourceStages.cursor = 0; now = 20; calls.length = 0
    r.pollGpuResources = () => {step('receipt', 2); return true}
    r.advanceResources(21)
    assert.deepStrictEqual(calls, ['receipt'])
    r.paused = true; calls.length = 0; r.advanceResources(30)
    assert.deepStrictEqual(calls, []); r.paused = false

    // An expired upload opportunity retains its demand and creates no empty
    // allocation receipt/fence. The next fair opportunity can still own it.
    r.resourcesRequested = true
    const batches = r.submissions.batches.length
    originalUpload.call(r, now)
    assert(r.resourcesRequested && r.submissions.batches.length === batches)

    // Dispatch owns a CPU phase. An upload must not silently start another
    // request/pricing batch after consuming its own shared slice.
    r.pumpPartitionRequests = () => assert.fail('UV upload implicitly dispatched CPU preparation')
    r.uploadBatch = {}
    try { originalPartitions.call(r, now + 4) } finally { r.uploadBatch = null }
    const queue = r.partitionQueue, active = r.partitionActive
    r.partitionQueue = [{}]; r.partitionActive = null
    r.prunePartitionRequests = () => assert.fail('Expired partition dispatch touched its request tree')
    try { originalPump.call(r, now) } finally { r.partitionQueue = queue; r.partitionActive = active }
    r.pumpPartitionRequests = limit => step('partition', 1, limit)

    // Auxiliary preparation can consume the remainder before any upload
    // producer starts. Keep that opportunity at the head of the next slice;
    // clearing demand here would strand the queued mesh indefinitely.
    r.pollGpuResources = originalPoll; r.updateGpuResources = originalUpload
    r.resourceStages.cursor = 11; r.uploadPhase = 0; now = 40
    r.stageAuxiliaryResources = () => { now += 4 }
    let uploadVisits = 0
    r.processUploads = () => { ++uploadVisits }
    r.processPartitionUploads = r.textures.processUploads = () => {}
    wakes.length = 0
    r.advanceResources(44)
    assert(r.resourcesRequested, 'Exhausted upload preparation discarded mesh demand')
    assert.strictEqual(uploadVisits, 0)
    assert.strictEqual(r.resourceStages.cursor, 11, 'An unstarted upload lost its fair continuation')
    assert(wakes.includes(0))
    assert.strictEqual(r.submissions.batches.length, batches, 'CPU-only preparation created an empty GPU fence')
    r.stageAuxiliaryResources = () => {}
    assert.notStrictEqual(r.advanceResourceStage(11, now + 4, now), false)
    assert.strictEqual(uploadVisits, 1, 'Deferred upload could not resume')

    // A failed allocation behind an unrelated draw owns its delayed retry.
    // Do not issue the same allocation again in a later phase of this turn.
    r.pollGpuResources = originalPoll; r.updateGpuResources = originalUpload
    r.resourceStages.cursor = 11; r.resourcesRequested = true
    r.coverageImages.advance = () => assert.fail('Allocation failure continued coverage work')
    r.worldDisplay.advance = () => assert.fail('Allocation failure continued world work')
    let failures = 0
    r.onDiagnostic = kind => {if (kind === 'webgl_allocation_failed') ++failures}
    r.stageAuxiliaryResources = () => {throw Error('Synthetic allocation failure')}
    r.submissions.batches.push({drawn:true,poll:() => false,cancel() {}})
    wakes.length = 0
    r.advanceResources(now + 4)
    assert.strictEqual(failures, 1)
    assert(wakes.length > 0 && wakes.every(delay => delay === 16), 'Failed allocation became an immediate retry loop')
  } finally {
    if (r) {r.destroy(); assert.strictEqual(r.resourceLedger.bytes, 0)}
    if (descriptor) Object.defineProperty(globalThis, 'performance', descriptor)
    else delete globalThis.performance
  }
  console.log('Renderer resource phases share host credit, preserve upload fairness and release ownership')
}

if (require.main === module)
  module.exports(require('../reference/adapters/webgl/terra_webgl_renderer').TerraWebGlRenderer)
