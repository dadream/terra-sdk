'use strict'

const assert = require('assert'), fs = require('fs'), path = require('path')
const {instantiate} = require('../../adapters/wasm/lightweight/terra_abi')
const {TerrainCoreFacade} = require('../../adapters/wasm/lightweight/core_facade')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')
const {quadrantLayoutSteps, remapPositions, nativeEvenLayout} = require('../../sdk/js/terrain/quadrant_mesh')
const {shadedVertices} = require('../reference/sdk/js/terrain/surface_normals')
const {oddSubtileLayoutSteps, oddSubtileRanges} = require('../../sdk/js/terrain/odd_subtile_layout')
const {metricBytes} = require('../../sdk/js/terrain/imagery_error')

// Give every adjacent counter a different value, including the high bit.
// The reserved uint32 in terra_progress must not shift either float.
{
  const {PackedBatchCore} = require('../../adapters/wasm/lightweight/packed_abi')
  const core = Object.create(PackedBatchCore.prototype)
  core.memory = {buffer:new ArrayBuffer(256)}
  core.scratch = 16
  core.ok = (name, pointer, output) => {
    const isStep = name === 'terra_step'
    assert(isStep || name === 'terra_get_stats')
    if (isStep) {
      assert.equal(core.get32(pointer + 12), 5)
      assert.equal(core.get32(pointer + 36), 4 | (100 << 8))
      core.u32(output,[3,1,11])
      core.view.setFloat32(output+56,.25,true)
      core.view.setFloat32(output+60,.75,true)
    }
    core.u32(isStep ? output+12 : pointer, Array.from({length:10}, (_,i) => 0x80000000+i))
  }
  const state = core.step(.25, Object.freeze({topologyChanges:5,horizonBaseRing:true,maxHorizonFragments:100}))
  const stats = core.stats()
  assert.equal(state.revision, 4294967299)
  assert(state.valid && state.snapshotReady && state.capacityPending && !state.workPending)
  assert.equal(state.requestedThreshold,.25)
  assert.equal(state.feasibleThreshold,.75)
  for (const [record,keys] of [
    [state,'patchCount nodeCount topologyChanges priorityUpdates pendingPriorities heightOperations heightsBuilt inputChanges pendingHeights pendingInputs'],
    [stats,'nodes recordBytes heightBytes workBytes recordPeak heightPeak captureMetadataBytes sharedBytes sampleWorkspaceBytes captures']
  ]) keys.split(' ').forEach((key,i) => assert.equal(record[key],0x80000000+i,key))
}

// A rotated, previously offscreen patch must be able to address a resident
// L15 tile from its L11 anchor without changing the covered surface.
function verifyOddLayout(original, {buffers, metadata}) {
  const {uv, indices, weights, sources, cells} = buffers
  assert.strictEqual(metadata.triangles, 4096)
  assert.strictEqual(metadata.splitTriangles, 512)
  assert.strictEqual(uv.length / 2, 2466)
  assert.strictEqual(indices.length, 4608 * 3)
  for (const data of Object.values(buffers)) assert.equal(data.byteLength, data.buffer.byteLength)
  assert(Object.values(buffers).reduce((n, x) => n + x.byteLength, 0) <= 220000)
  for (let i = 0; i < uv.length / 2; ++i) {
    for (let axis = 0; axis < 2; ++axis) {
      let coordinate = 0
      for (let j = i * 3; j < i * 3 + 3; ++j)
        coordinate += weights[j] * original[2 * sources[j] + axis]
      assert.strictEqual(coordinate, uv[2 * i + axis])
    }
  }
  let offset = 0, area = 0
  const triangles = new Set()
  function visit(cell) {
    assert.strictEqual(cell.offset, offset)
    assert.strictEqual(cell.byteOffset, 2 * offset)
    if (cell.children.length) cell.children.forEach(visit)
    else {
      assert(cell.k >= 4)
      const scale = 1 << cell.k
      for (const i of indices.subarray(offset, offset + cell.count)) {
        const x = uv[2 * i] * scale - cell.subCol, y = uv[2 * i + 1] * scale - cell.subRow
        assert(x >= 0 && x <= 1 && y >= 0 && y <= 1)
        assert.strictEqual(cells[2 * i], cell.subCol >> (cell.k - 1))
        assert.strictEqual(cells[2 * i + 1], cell.subRow >> (cell.k - 1))
      }
      for (; offset < cell.offset + cell.count; offset += 3) {
        const ids = [2 * indices[offset], 2 * indices[offset + 1], 2 * indices[offset + 2]]
        const [a, b, c] = ids
        const cross = (uv[b] - uv[a]) * (uv[c + 1] - uv[a + 1]) - (uv[b + 1] - uv[a + 1]) * (uv[c] - uv[a])
        assert(cross > 0)
        area += cross / 2
        triangles.add(ids.map(i => uv[i] + '/' + uv[i + 1]).sort().join(','))
      }
    }
    assert.strictEqual(offset, cell.offset + cell.count)
  }
  oddSubtileRanges(indices).quad.forEach(visit)
  assert.strictEqual(offset, indices.length)
  assert.strictEqual(triangles.size * 3, indices.length)
  assert.strictEqual(area, .25)
}

const observe = promise => {
  const result = {settled: false}
  promise.then(value => Object.assign(result, {settled: true, value}), error => Object.assign(result, {settled: true, error}))
  return result
}
async function flush() { for (let i = 0; i < 16; ++i) await Promise.resolve() }

async function main() {
  const wasmPath = process.argv[2]; assert(wasmPath, 'Expected actual batch Wasm')
  const timers = new Map(); let serial = 0
  const tasks = new TaskRunner({nowMs: () => 0,
    setTimer(callback) { const id = ++serial; timers.set(id, callback); return id }, clearTimer(id) { timers.delete(id) },
    scheduleFrame() { throw Error('Numeric work requested a rendering frame') }, cancelFrame() {}}, {maximumSteps: 3})
  async function turn() {
    await flush()
    if (timers.size) { const [id, callback] = timers.entries().next().value; timers.delete(id); callback() }
    await flush()
  }
  async function drain() {
    await flush()
    for (let count = 0; timers.size; ++count) { assert(count < 10000, 'Numeric facade failed to drain'); await turn() }
  }
  async function result(job) {
    const observed = observe(job.promise); await drain(); assert(observed.settled, 'Numeric job did not settle')
    if (observed.error) throw observed.error
    return observed.value
  }
  const core = await instantiate(fs.readFileSync(wasmPath), {radius: 6378000, heightScale: .015625})
  const facade = new TerrainCoreFacade({core, tasks, maximumControlJobs: 2, maximumGeometryJobs: 2})
  const camera = {width: 640, height: 360, longitude: 0, latitude: 0, range: 12756000}
  const base = {threshold: .1, budget: {topologyChanges: 0}}
  try {
    // A bounded Direct facade can be interrupted after camera setup,
    // before the first Wasm selection. A replacement must still get roots.
    const steps = tasks.maximumSteps
    tasks.maximumSteps = 1
    facade.maximumLodStepMs = 1
    const cold = facade.exchange({...base, camera: {...camera, longitude: 10}})
    const abandoned = observe(cold.promise)
    await turn()
    assert(!facade.latest && !abandoned.settled)
    cold.cancel()
    await drain()
    assert.strictEqual(abandoned.error.name, 'AbortError')
    tasks.maximumSteps = steps
    facade.maximumLodStepMs = 0
    const first = facade.exchange({...base, camera}), cancelled = facade.exchange(base), cancellation = observe(cancelled.promise)
    assert.throws(() => facade.exchange(base), error => error.code === 'core_capacity')
    cancelled.cancel(); await flush(); assert(cancellation.error && cancellation.error.name === 'AbortError')
    const initial = await result(first), roots = Array.from(initial.requests).filter(row => row.kind === 1)
    assert.strictEqual(roots.length, 8)
    const directory = path.resolve(__dirname, '../../testdata/miniprogram/navigation_terrain')
    const catalogue = JSON.parse(fs.readFileSync(path.join(directory, 'terrain-records.json')))
    const binary = fs.readFileSync(path.join(directory, 'terrain-records.bin'))
    // Submit all 8 roots in a single batched exchange and verify cooperative <=4 chunking.
    const submitChunks = []
    const origSubmit = core.submitRecords.bind(core)
    core.submitRecords = batch => { submitChunks.push(batch.length); return origSubmit(batch) }
    try {
      const records = roots.map(row => {
        const input = catalogue.records.find(item => item.key.join('/') === [row.kind, ...row.id].join('/'))
        assert(input && input.status === 200)
        return {...row, data: binary.subarray(input.offset, input.offset + input.bytes)}
      })
      assert.deepStrictEqual((await result(facade.exchange({...base, records}))).statuses, new Array(8).fill(0))
      assert.deepStrictEqual(submitChunks, [4, 4], 'Direct mode did not chunk submitRecords to <=4 per yield')
    } finally { core.submitRecords = origSubmit }
    let captured
    for (let i = 0; i < 20 && !captured; ++i) captured = (await result(facade.exchange({...base, capture: true}))).capture
    assert(captured && captured.draws.length === 16)
    assert.strictEqual(core.stats().captures, 1)
    const quote = core.stats().sharedBytes
    await assert.rejects(result(facade.sharedBuffers([0,1,2,3,4,5,6,7,0xffffffff], quote - 1)), /supplied credit/)
    const buffers = await result(facade.sharedBuffers([0,1,2,3,4,5,6,7,0xffffffff], quote))
    assert.strictEqual(buffers.reduce((sum, row) => sum + row.data.byteLength, 0), quote)
    const arrays = new Map(buffers.map(row => [row.pattern, row.data])), draw = captured.draws[0]
    for (const pattern of [4, 5, 6, 7]) {
      const uv = arrays.get(pattern)
      const strip = arrays.get(0xffffffff)
      const sliced = await result(tasks.runBackground(oddSubtileLayoutSteps(uv, strip, true)))
      verifyOddLayout(uv, sliced)
      assert.deepStrictEqual(sliced, await result(tasks.runBackground(oddSubtileLayoutSteps(uv, strip))))
    }
    const layout = await result(tasks.runBackground(quadrantLayoutSteps(arrays.get(draw.uvPattern), arrays.get(0xffffffff))))
    const geometryQuote = facade.geometryQuote(layout)
    assert(geometryQuote.workspaceBytes > geometryQuote.bytes * 2)

    // A sequential raw-ABI oracle obtains the same immutable input separately.
    // Production grants exclusive mutation ownership to the facade.
    const current = await result(facade.exchange(base)), oracle = core.beginCut(current.state.revision)
    const positions = new Float32Array(geometryQuote.sourceVertices * 3)
    let expected
    try {
      assert(core.captureCut(oracle.handle, 32).complete)
      for (let first = 0; first < geometryQuote.sourceVertices; first += 256) {
        const part = core.sampleSurface(oracle.handle, draw.slot, first, Math.min(256, geometryQuote.sourceVertices - first))
        positions.set(part.positions, first * 3)
      }
      expected = remapPositions(layout, positions)
    } finally { core.releaseCut(oracle.handle) }
    // A shaded job must refresh the heap between layout chunks, even when
    // another job grows memory while the original workspace is live.
    const shading = {origin: draw.origin, globe: true}
    const immutable = Object.freeze({...layout})
    const shaded = () => facade.prepareGeometry(captured, draw.slot, immutable, shading)
    const reference = await result(shaded())
    // Compare the complete packed payload including signed normal bytes.
    // Use the same captured positions for direct samples, clipped triangles
    // and split edges with fractional barycentric weights.
    const odd = await result(tasks.runBackground(oddSubtileLayoutSteps(arrays.get(4), arrays.get(0xffffffff))))
    for (const mesh of [layout, nativeEvenLayout(arrays.get(0), 0), odd.buffers]) {
      const packed = mesh === layout ? reference : await result(facade.prepareGeometry(captured, draw.slot, mesh, shading))
      const original = await result(tasks.runBackground(shadedVertices(mesh, positions, core.dimension, draw.origin, true)))
      assert.deepStrictEqual(packed.data, original)
      if (packed !== reference) packed.release?.()
    }
    assert.strictEqual(reference.data.byteLength, facade.geometryQuote(layout, shading).bytes)
    assert.strictEqual(reference.metric.byteLength, metricBytes)
    const xyz = new Float32Array(reference.data.buffer)
    for (let i = 0; i < expected.length; ++i) assert.strictEqual(xyz[i + Math.floor(i / 3)], expected[i])
    tasks.maximumSteps = 1
    const resumed = shaded()
    await turn()
    const oldHeap = core.heapBytes
    core.memory.grow(1)
    assert.strictEqual(oldHeap.byteLength, 0)
    assert.deepStrictEqual(await result(resumed), reference)
    assert.strictEqual(core.heapBytes.buffer, core.memory.buffer)
    assert.strictEqual(core.view.buffer, core.heapBytes.buffer)

    // A transfer must detach all previous views and move only an exact-size
    // backing store into an active job on this cut. Observe transfer itself,
    // so an accidental second allocation cannot pass via byte equality alone.
    facade.maximumLodStepMs = 1
    const descriptor = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'transfer')
    if (descriptor?.value) {
      const surrender = (payload, fenced = true) => {
        const buffer = payload.data.buffer, alias = new Uint8Array(buffer)
        let transferred
        Object.defineProperty(buffer, 'transfer', {value(...args) {
          transferred = descriptor.value.apply(this, args)
          return transferred
        }})
        payload.release(fenced); payload.release(fenced)
        assert.strictEqual(alias.byteLength, 0)
        return transferred
      }
      const prior = await result(shaded()), recipient = shaded()
      prior.data.fill(0xa5)
      await turn()
      const recycled = surrender(prior), reused = await result(recipient)
      assert.strictEqual(reused.data.buffer, recycled)
      assert.deepStrictEqual(reused, reference)
      const cancelled = shaded(), stopped = observe(cancelled.promise)
      await turn()
      const reclaimed = surrender(reused)
      assert.strictEqual(reclaimed.byteLength, reference.data.byteLength)
      cancelled.cancel(); await drain()
      assert.strictEqual(stopped.error.name, 'AbortError')
      assert.strictEqual(reclaimed.byteLength, 0, 'Cancelled geometry retained a transferred output')
      const point = {sources: layout.sources.subarray(0, 3), weights: layout.weights.subarray(0, 3),
        uv: layout.uv.subarray(0, 2), cells: layout.cells.subarray(0, 2), indices: new Uint16Array()}
      const other = (await result(facade.exchange({...base, advance: false, discover: false, capture: true}))).capture
      for (const mode of ['different-cut', 'different-size', 'not-fenced']) {
        const payload = await result(shaded()), small = mode === 'different-size'
        const target = facade.prepareGeometry(mode === 'different-cut' ? other : captured, draw.slot, small ? point : layout, shading)
        await turn()
        assert.strictEqual(surrender(payload, mode !== 'not-fenced').byteLength, 0, mode)
        const received = await result(target)
        assert.strictEqual(received.data.byteLength, small ? 16 : reference.data.byteLength)
        assert.strictEqual(surrender(received).byteLength, 0, 'Idle output was cached')
      }
      other.release()
      const denied = await result(shaded()), independent = shaded()
      await turn()
      Object.defineProperty(denied.data.buffer, 'transfer', {value() { throw Error('transfer denied') }})
      denied.release(true)
      const fresh = await result(independent)
      denied.data.fill(0xff)
      assert.deepStrictEqual(fresh, reference, 'A refused transfer left a live alias')
      fresh.release()
    }
    if (!descriptor || descriptor.configurable) {
      try {
        delete ArrayBuffer.prototype.transfer
        const fallback = await result(shaded())
        assert.strictEqual(fallback.release, undefined)
        assert.deepStrictEqual(fallback, reference)
      } finally { if (descriptor) Object.defineProperty(ArrayBuffer.prototype, 'transfer', descriptor) }
    }
    facade.maximumLodStepMs = 0
    tasks.maximumSteps = steps
    const renderLease = captured.retain(); captured.release(); captured.release()
    assert.throws(() => facade.prepareGeometry(captured, draw.slot, layout), /Released/)
    const prepared = facade.prepareGeometry(renderLease, draw.slot, layout)
    renderLease.release()
    assert.strictEqual(core.stats().captures, 1, 'Releasing the display owner invalidated its queued physical job')
    core.memory.grow(1)
    assert.deepStrictEqual((await result(prepared)).data, expected)
    assert.strictEqual(core.stats().captures, 0)

    // The split between reserving a native cut and copying its first page is
    // an interruptible point. No handle may survive cancellation there.
    facade.maximumLodStepMs = 1
    tasks.maximumSteps = 1
    const partial = facade.exchange({...base, advance: false, discover: false, capture: true})
    const interrupted = observe(partial.promise)
    await turn(); await turn()
    assert.strictEqual(core.stats().captures, 1)
    partial.cancel(); await drain()
    assert.strictEqual(interrupted.error.name, 'AbortError')
    assert.strictEqual(core.stats().captures, 0)
    facade.maximumLodStepMs = 0
    tasks.maximumSteps = steps

    // Metadata read failure after capture creation must release the newly
    // created native lease even though no result reaches the caller.
    const snapshot = core.cameraSnapshot
    core.cameraSnapshot = () => { throw Error('injected snapshot failure') }
    await assert.rejects(result(facade.exchange({...base, capture: true})), /snapshot failure/)
    core.cameraSnapshot = snapshot
    assert.strictEqual(core.stats().captures, 0, 'Failed control delivery leaked a capture slot')

    for (const stage of ['queued', 'sampling', 'shading']) {
      const capture = (await result(facade.exchange({...base, capture: true}))).capture
      assert(capture)
      const work = facade.prepareGeometry(capture, capture.draws[0].slot, layout, stage === 'shading' ? shading : null)
      const stopped = observe(work.promise)
      capture.release()
      if (stage !== 'queued') await turn()
      assert.strictEqual(core.stats().captures, 1)
      work.cancel()
      assert(!stopped.settled, 'Logical cancellation was reported as physical completion')
      await drain(); assert(stopped.error && stopped.error.name === 'AbortError')
      assert.strictEqual(core.stats().captures, 0, 'Cancelled preparation leaked its capture pin')
    }
    const leases = []
    for (let i = 0; i < 3; ++i) leases.push((await result(facade.exchange({...base, capture: true}))).capture)
    assert(leases.every(Boolean)); assert.strictEqual(core.stats().captures, 3)
    assert((await result(facade.exchange({...base, capture: true}))).captureLimited)
    leases[1].release()
    const replacement = (await result(facade.exchange({...base, capture: true}))).capture
    assert(replacement)
    const outstanding = facade.prepareGeometry(replacement, replacement.draws[0].slot, layout), observed = observe(outstanding.promise)
    const closing = observe(facade.destroy()); assert(!closing.settled)
    await drain(); assert(observed.error && observed.error.name === 'AbortError'); assert(closing.settled && !closing.error)
    for (const lease of leases.concat(replacement)) lease.release()
    assert.throws(() => replacement.retain(), /Released/)
    assert.throws(() => facade.exchange(base), /destroyed/)
    assert.strictEqual(facade.stats().jobs, 0); assert.strictEqual(facade.stats().captures, 0)
    assert.strictEqual(facade.stats().geometryJobs, 0); assert.strictEqual(timers.size, 0); assert(core.destroyed)
    assert.strictEqual(core.heapBytes, null)
    await tasks.destroy(); assert.strictEqual(tasks.stats().pendingTasks, 0)
    console.log('CoreFacade: actual Wasm exchanges, bounded capture leases, physical preparation, memory growth, cancellation and teardown passed')
  } finally {
    const closing = facade.destroy(); await drain(); await closing
    await tasks.destroy()
  }
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1 })
