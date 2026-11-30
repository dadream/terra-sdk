'use strict'

const assert = require('assert'), fs = require('fs'), path = require('path')
const {performance} = require('perf_hooks')
const {TerrainNavigation} = require('../../sdk/js/terrain/terrain_navigation')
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
const deadline=setTimeout(()=>{throw Error('Navigation did not drain')},170000)
main(false).then(() => main(true)).then(() => console.log('terrain_navigation verified')).catch(error => { console.error(error); process.exitCode = 1 }).finally(()=>clearTimeout(deadline))
