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
const config = {radius: 6378000, heightScale: .015625, maximumDataLevel: 2}
const limits = {maximumControlJobs: 4, maximumGeometryJobs: 8}

async function exercise(facade, tasks, worker) {
  const initial = await facade.exchange({...base, camera}).promise
  assert.strictEqual(typeof initial.requests.visitBorrowedRows, 'function')
  const roots = Array.from(initial.requests).filter(row => row.kind === 1)
  assert.strictEqual(roots.length, 8)
  const directory = path.resolve(__dirname, '../../testdata/miniprogram/navigation_terrain')
  const catalogue = JSON.parse(fs.readFileSync(path.join(directory, 'terrain-records.json')))
  const binary = fs.readFileSync(path.join(directory, 'terrain-records.bin')), frozen = Buffer.from(binary)
  // Submit all 8 root records in one Worker Protocol 9 batched exchange.
  const allRootRecords = roots.map(row => {
    const input = catalogue.records.find(item => item.key.join('/') === [row.kind, ...row.id].join('/'))
    assert(input && input.status === 200)
    return {...row, data: new DataView(binary.buffer, binary.byteOffset + input.offset, input.bytes)}
  })
  const batchRequest = {...base, budget: {...base.budget, maximumDataLevel: 2, terminalCurvatureOnly: true}, records: allRootRecords}
  const batchQuote = facade.exchangeQuote(batchRequest)
  assert.strictEqual(batchQuote.workspaceBytes, worker ? allRootRecords.reduce((sum, row) => sum + row.data.byteLength * 2, 0) : 0)
  assert.deepStrictEqual((await facade.exchange(batchRequest).promise).statuses, new Array(8).fill(0))
  assert.deepStrictEqual(binary, frozen, 'Worker detached or modified borrowed input bytes')
  assert.deepStrictEqual(Array.from(initial.requests).filter(row => row.kind === 1), roots)
  let capture
  for (let i = 0; i < 20 && !capture; ++i) capture = (await facade.exchange({...base, capture: true}).promise).capture
  assert(capture && capture.draws.length === 16)
  assert(Object.isFrozen(capture.draws))
  let sharedIds = 0
  for (const [index, draw] of capture.draws.entries()) {
    assert(Object.isFrozen(draw))
    assert(Object.isFrozen(draw.id) && Object.isFrozen(draw.anchor) && Object.isFrozen(draw.origin))
    if (!index) continue
    const previous = capture.draws[index - 1]
    for (const key of ['id', 'anchor', 'origin']) {
      const equal = draw[key].every((value, i) => Object.is(value, previous[key][i]))
      if (equal) {
        assert.strictEqual(draw[key], previous[key])
        if (key === 'id') ++sharedIds
      }
    }
  }
  assert(sharedIds > 0, 'Root fragments did not share immutable patch IDs')
  // A terminal height query can run while the terrain cut is retained.
  // Both successful and failed query exchanges must carry valid memory
  // statistics, or the following fine imagery layout quote loses its credit.
  for (const fail of [false, true]) {
    const id = fail ? 2 : 1, height = {action:'begin', id, u:116.56, v:40.75,
      sampleSpacingMeters:1, maximumLevel:2, maximumBytes:2*1024*1024}
    let reply = await facade.exchange({threshold:1, height}).promise, peakBatch=0
    for (let steps=0; reply.height.state<4 && steps<200; ++steps) {
      const rows=reply.height.state===3||reply.height.requests.length>=4?reply.height.requests.slice(0,4):[]
      const records=rows.map(row=>{
        const input=catalogue.records.find(item=>item.key.join('/')===[row.kind,...row.id].join('/'))
        assert(row.kind===2||input&&input.status===200)
        if(fail)return {...row,status:2}
        if(!input||input.status===404)return {...row,status:1}
        assert.equal(input.status,200)
        return {...row,data:new DataView(binary.buffer,binary.byteOffset+input.offset,input.bytes)}
      })
      peakBatch=Math.max(peakBatch,records.length)
      reply=await facade.exchange({threshold:1,height:{action:'step',id},records}).promise
      assert(Number.isFinite(reply.stats.sharedBytes), 'Height exchange erased native accounting')
    }
    assert(reply.height.state>=4)
    if (fail) assert.strictEqual(reply.height.terminalRegion,null)
    else {
      assert(reply.height.available && reply.height.terminalRegion)
      assert(peakBatch>1,'Independent height frontier never batched requests')
      assert(reply.height.terminalRegion.maximumMeters>=reply.height.heightMeters)
      assert.strictEqual(reply.height.terminalRegion.corners.length,3)
    }
    const end=await facade.exchange({threshold:1,height:{action:'end',id}}).promise
    assert(Number.isFinite(end.stats.sharedBytes))
  }
  const patterns = [0, 1, 2, 3, 4, 5, 6, 7, 0xffffffff], quote = facade.sharedQuote(patterns)
  const arrays = new Map((await facade.sharedBuffers(patterns, quote.workspaceBytes).promise).map(row => [row.pattern, row.data]))
  const bytes = [...arrays.values()].reduce((sum, view) => sum + view.byteLength, 0)
  assert.deepStrictEqual(quote, {bytes, workspaceBytes: bytes * (worker ? 2 : 1)})
  const short = () => facade.sharedBuffers(patterns, quote.workspaceBytes - 1)
  if (worker) assert.throws(short, error => error.code === 'core_capacity')
  else await assert.rejects(short().promise, error => error.code === 'core_capacity')
  const layouts = new Map()
  for (const draw of capture.draws) if (!layouts.has(draw.uvPattern))
    layouts.set(draw.uvPattern, await tasks.runBackground(quadrantLayoutSteps(arrays.get(draw.uvPattern), arrays.get(0xffffffff))).promise)
  const draws = capture.draws, held = capture.retain(); capture.release()
  assert.throws(() => facade.prepareGeometry(capture, draws[0].slot, layouts.get(draws[0].uvPattern)), /Released/)
  assert.throws(() => facade.sampleUV(held, -1), /requested surface/)
  assert.throws(() => facade.sampleUV({...held}, draws[0].slot), /foreign capture/)
  const geometry = [], batch = limits.maximumGeometryJobs
  for (let first = 0; first < draws.length; first += batch) {
    const jobs = draws.slice(first, first + batch).map(draw => facade.prepareGeometry(held, draw.slot, layouts.get(draw.uvPattern)))
    // Rejected work must not pin a capture. Accepted jobs outlive the last external lease.
    if (jobs.length === batch) assert.throws(() => facade.queryHeight(held, 0, 0), error => error.code === 'core_capacity')
    if (first + batch >= draws.length) {
      held.release(); held.release()
      assert.throws(() => held.retain(), /Released/)
      assert.strictEqual(facade.stats().captures, 1)
    }
    geometry.push(...(await Promise.all(jobs.map(job => job.promise))).map(value => value.data))
  }
  assert.strictEqual(facade.stats().captures, 0)

  const leases = []
  for (let i = 0; i < 3; ++i) leases.push((await facade.exchange({...base, capture: true}).promise).capture)
  assert(leases.every(Boolean)); assert((await facade.exchange({...base, capture: true}).promise).captureLimited)
  leases[1].release()
  const replacement = (await facade.exchange({...base, capture: true}).promise).capture
  assert(replacement)
  if (worker) {
    const table = replacement.drawTable
    assert(table && table.length === 16)
    const before = facade.stats().decodedCaptureRows
    const visible = []
    for (let i = 0; i < table.length; ++i) {
      const draw = table.drawAt(i, true)
      if (draw) visible.push(draw)
    }
    assert.strictEqual(facade.stats().decodedCaptureRows - before, table.visibleCount)
    assert.deepStrictEqual(visible, replacement.draws.filter(draw => draw.visible))
    assert.strictEqual(facade.stats().decodedCaptureRows - before, table.length)
    assert.strictEqual(replacement.draws, replacement.draws)
  }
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

async function startupFailure() {
  const tasks = runner()
  try {
    for (const cancel of [false, true]) {
      const worker = new (require('events').EventEmitter)()
      worker.postMessage = () => {}
      worker.terminate = () => Promise.resolve(0)
      const remote = new TerrainCoreWorkerFacade({worker, tasks, ...limits})
      if (cancel) {
        const shutdown = remote.destroy()
        remote.terminate()
        await assert.rejects(remote.ready, error => error.name === 'AbortError')
        await shutdown
      } else {
        worker.emit('message', {type:'ready', protocol:-1})
        await assert.rejects(remote.ready, /Unsupported numeric worker protocol/)
        await assert.rejects(remote.destroy(), /Unsupported numeric worker protocol/)
      }
      assert(remote.stats().terminated && remote.stats().closed)
    }
  } finally { await tasks.destroy() }
}

async function main() {
  await startupFailure()
  const wasmPath = path.resolve(process.argv[2]), directTasks = runner(), hostTasks = runner()
  let direct, remote, worker
  const deadline = setTimeout(() => {
    console.error('Numeric Worker integration deadline exceeded'); process.exitCode = 1
    if (worker) worker.terminate()
  }, 30000)
  try {
    direct = new TerrainCoreFacade({core: await instantiate(fs.readFileSync(wasmPath), config), tasks: directTasks, ...limits})
    worker = new Worker(__filename, {workerData: {wasmPath}})
    remote = new TerrainCoreWorkerFacade({worker, tasks: hostTasks, packedCaptures: true, ...limits})
    await remote.ready
    assert.strictEqual(remote.protocol, 9)
    assert.strictEqual(remote.maximumRecordBatch, 32)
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
    assert.strictEqual(remote.stats().packedCaptureBytes, 0)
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
