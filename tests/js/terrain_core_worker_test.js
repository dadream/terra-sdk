'use strict'

const assert = require('assert'), fs = require('fs'), path = require('path')
const {Worker, isMainThread, parentPort, workerData} = require('worker_threads')
const {performance} = require('perf_hooks')
const {instantiate} = require('../../adapters/wasm/lightweight/terra_abi')
const {TerrainCoreFacade} = require('../../adapters/wasm/lightweight/core_facade')
const {TerrainCoreWorkerFacade} = require('../../adapters/wasm/lightweight/core_worker_facade')
const {TerrainCoreWorkerEndpoint} = require('../../adapters/wasm/lightweight/core_worker_endpoint')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')
const {quadrantLayoutSteps} = require('../../sdk/js/terrain/quadrant_mesh')

function runner() {
  return new TaskRunner({nowMs: () => performance.now(), setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: clearTimeout,
    scheduleFrame() { throw Error('Numeric worker requested a rendering frame') }, cancelFrame() {}}, {maximumSteps: 4})
}
const base = {threshold: .1, budget: {topologyChanges: 0}}
const camera = {width: 640, height: 360, longitude: 0, latitude: 0, range: 12756000}
const config = {radius: 6378000, heightScale: .015625}
const limits = {maximumControlJobs: 4, maximumGeometryJobs: 8}

async function exercise(facade, tasks, worker) {
  const initial = await facade.exchange({...base, camera}).promise
  const roots = initial.requests.filter(row => row.kind === 1)
  assert.strictEqual(roots.length, 8)
  const directory = path.resolve(__dirname, '../../testdata/miniprogram/navigation_terrain')
  const catalogue = JSON.parse(fs.readFileSync(path.join(directory, 'terrain-records.json')))
  const binary = fs.readFileSync(path.join(directory, 'terrain-records.bin')), frozen = Buffer.from(binary)
  for (let first = 0; first < roots.length; first += 2) {
    const records = roots.slice(first, first + 2).map(row => {
      const input = catalogue.records.find(item => item.key.join('/') === [row.kind, ...row.id].join('/'))
      assert(input && input.status === 200)
      return {...row, data: new DataView(binary.buffer, binary.byteOffset + input.offset, input.bytes)}
    })
    const request = {...base, records}, quote = facade.exchangeQuote(request)
    assert.strictEqual(quote.workspaceBytes, worker ? records.reduce((sum, row) => sum + row.data.byteLength * 2, 0) : 0)
    assert.deepStrictEqual((await facade.exchange(request).promise).statuses, [0, 0])
  }
  assert.deepStrictEqual(binary, frozen, 'Worker detached or modified borrowed input bytes')
  let capture
  for (let i = 0; i < 20 && !capture; ++i) capture = (await facade.exchange({...base, capture: true}).promise).capture
  assert(capture && capture.draws.length === 16)
  const patterns = [0, 1, 2, 3, 4, 5, 6, 7, 0xffffffff], quote = facade.sharedQuote(patterns)
  const arrays = new Map((await facade.sharedBuffers(patterns, quote.workspaceBytes).promise).map(row => [row.pattern, row.data]))
  const layouts = new Map()
  for (const draw of capture.draws) if (!layouts.has(draw.uvPattern))
    layouts.set(draw.uvPattern, await tasks.runBackground(quadrantLayoutSteps(arrays.get(draw.uvPattern), arrays.get(0xffffffff))).promise)
  const draws = capture.draws, held = capture.retain(); capture.release()
  assert.throws(() => facade.prepareGeometry(capture, draws[0].slot, layouts.get(draws[0].uvPattern)), /Released/)
  const geometry = []
  for (let first = 0; first < draws.length; first += 4) {
    const jobs = draws.slice(first, first + 4).map(draw => facade.prepareGeometry(held, draw.slot, layouts.get(draw.uvPattern)))
    if (first + 4 >= draws.length) held.release()
    geometry.push(...(await Promise.all(jobs.map(job => job.promise))).map(value => value.data))
  }
  assert.strictEqual(facade.stats().captures, 0)

  const leases = []
  for (let i = 0; i < 3; ++i) leases.push((await facade.exchange({...base, capture: true}).promise).capture)
  assert(leases.every(Boolean)); assert((await facade.exchange({...base, capture: true}).promise).captureLimited)
  leases[1].release()
  const replacement = (await facade.exchange({...base, capture: true}).promise).capture
  assert(replacement)
  const cancelled = facade.prepareGeometry(replacement, replacement.draws[0].slot, layouts.get(replacement.draws[0].uvPattern))
  const aborted = assert.rejects(cancelled.promise, error => error.name === 'AbortError')
  cancelled.cancel(); await aborted
  for (const lease of leases.concat(replacement)) lease.release()
  const controls = [facade.exchange(base), facade.exchange(base), facade.exchange(base), facade.exchange(base)]
  assert.throws(() => facade.exchange(base), error => error.code === 'core_capacity')
  const stopped = assert.rejects(controls[1].promise, error => error.name === 'AbortError')
  controls[1].cancel()
  await Promise.all([stopped, ...controls.filter((_, index) => index !== 1).map(job => job.promise)])
  return {draws: draws.map(draw => ({...draw})), geometry, stats: facade.stats()}
}

async function main() {
  const wasmPath = path.resolve(process.argv[2]), directTasks = runner(), hostTasks = runner()
  let direct, remote, worker
  const deadline = setTimeout(() => {
    console.error('Numeric Worker integration deadline exceeded'); process.exitCode = 1
    if (worker) worker.terminate()
  }, 30000)
  try {
    direct = new TerrainCoreFacade({core: await instantiate(fs.readFileSync(wasmPath), config), tasks: directTasks, ...limits})
    worker = new Worker(__filename, {workerData: {wasmPath}})
    remote = new TerrainCoreWorkerFacade({worker, tasks: hostTasks, ...limits})
    await remote.ready
    const [a, b] = await Promise.all([exercise(direct, directTasks, false), exercise(remote, hostTasks, true)])
    assert.deepStrictEqual(b.draws, a.draws)
    assert.deepStrictEqual(b.geometry, a.geometry)
    assert(b.stats.peakBatch > 1 && b.stats.peakBatch <= 4, 'Geometry requests were not batched')
    assert(b.stats.receivedBatches > 0)
    const outstanding = remote.exchange({...base, capture: true})
    const rejected = assert.rejects(outstanding.promise, error => error.name === 'AbortError')
    await remote.destroy(); await rejected
    assert(remote.stats().closed && remote.stats().remoteStopped && remote.stats().terminated)
    assert.strictEqual(remote.stats().jobs, 0); assert.strictEqual(remote.stats().captures, 0)
    assert.strictEqual(remote.stats().remoteStats.jobs, 0); assert.strictEqual(remote.stats().remoteStats.captures, 0)
    assert.strictEqual(worker.threadId, -1, 'Worker thread did not exit')
    await direct.destroy()
    await Promise.all([directTasks.destroy(), hostTasks.destroy()])
    assert.strictEqual(directTasks.stats().pendingTasks + hostTasks.stats().pendingTasks, 0)
    console.log('Core Worker: actual Wasm Direct/Worker geometry equality, exact subview transfers, batched jobs, capture leases, cancellation and verified thread exit passed')
  } finally {
    clearTimeout(deadline)
    if (remote) await remote.destroy().catch(() => {})
    if (worker) await worker.terminate()
    if (direct) await direct.destroy()
    await Promise.all([directTasks.destroy(), hostTasks.destroy()])
  }
}

if (isMainThread) main().catch(error => { console.error(error.stack || error); process.exitCode = 1 })
else (async () => {
  const core = await instantiate(fs.readFileSync(workerData.wasmPath), config), tasks = runner()
  core.memory.grow(1)
  const facade = new TerrainCoreFacade({core, tasks, ...limits})
  new TerrainCoreWorkerEndpoint({facade, tasks, port: {
    postMessage: (value, transfers) => parentPort.postMessage(value, transfers),
    subscribe(callback) { parentPort.on('message', callback); return () => parentPort.removeListener('message', callback) }
  }})
})().catch(error => { setImmediate(() => { throw error }) })
