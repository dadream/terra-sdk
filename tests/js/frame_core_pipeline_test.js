'use strict'

const assert = require('assert')
const {FramePipeline} = require('../../sdk/js/runtime/frame_pipeline')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')
const {RequestQueue} = require('../../sdk/js/runtime/request_queue')
const {TerrainFetchPool, TerrainWork} = require('../../sdk/js/terrain/terrain_navigation')
const {isMissingTerrainRecord} = require('../../sdk/js/terrain/terrain_record')
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return {promise, resolve, reject} }
function observe(promise) {
  const result = {settled: false}
  promise.then(value => Object.assign(result, {settled: true, value}), error => Object.assign(result, {settled: true, error}))
  return result
}
async function microtasks() { for (let i = 0; i < 20; ++i) await Promise.resolve() }

function environment(maximumInputBytes = 256, {arenaBytes = 0, maximumCpuBytes, imageryConcurrentRequests} = {}) {
  const timers = new Map(), inputs = [], jobs = []; let serial = 0, stopping = false, closed = false
  const tasks = new TaskRunner({nowMs: () => 0,
    setTimer(fn) { const id = ++serial; timers.set(id, fn); return id }, clearTimer(id) { timers.delete(id) },
    scheduleFrame() { throw Error('No renderer attached') }, cancelFrame() {}}, {maximumSteps: 2})
  const stopped = deferred()
  const core = {dimension: 2, maximumControlJobs: 4,
    recordWorkspaceBytes: bytes => bytes * 2,
    exchangeQuote: request => ({workspaceBytes: (request.records || []).reduce((sum, row) => sum + (row.data ? row.data.byteLength * 2 : 0), 0)}),
    exchange(request) {
      assert(!stopping)
      const result = deferred(), job = {request, ...result, cancellations: 0, cancel() { ++this.cancellations }}
      jobs.push(job)
      result.promise.then(() => { jobs.splice(jobs.indexOf(job), 1); if (stopping && !jobs.length) { closed = true; stopped.resolve() } })
      return job
    },
    destroy() { stopping = true; if (!jobs.length) { closed = true; stopped.resolve() }; return stopped.promise },
    memoryBudget: () => ({maximumBytes: arenaBytes, highWaterBytes: Math.floor(arenaBytes / 2), released: closed}),
    stats: () => ({closed, jobs: jobs.length})}
  const pipeline = new FramePipeline({tasks, core, maximumInputBytes, maximumCpuBytes, maximumConcurrentRequests: 2, imageryConcurrentRequests,
    transport: {fetch(url) {
      const result = deferred(), input = {url, ...result, aborted: 0}; inputs.push(input)
      return {promise: result.promise, supportsPhysicalAbort: false, abort() { ++input.aborted; return false }}
    }}})
  const source = pipeline.createSource('terrain-test')
  const rows = [0, 1].map(index => ({source, key: 'root/' + index, url: '/root/' + index,
    kind: 1, level: 0, id: [index, 0, 0], maxBytes: 32}))
  async function drain() {
    await microtasks()
    for (let i = 0; timers.size; ++i) {
      assert(i < 1000, 'Pipeline did not drain')
      const [id, fn] = timers.entries().next().value; timers.delete(id); fn(); await microtasks()
    }
  }
  async function close() {
    const done = observe(pipeline.destroy()); await drain(); assert(done.settled && !done.error)
    const stats = pipeline.stats()
    assert.strictEqual(stats.inputBytes, 0); assert.strictEqual(stats.entries, 0); assert.strictEqual(stats.coreJobs, 0)
    assert.strictEqual(stats.cpuBytes, 0); assert.strictEqual(stats.coreArenaBytes, 0)
    assert.strictEqual(stats.coreContinuationBytes, 0); assert.strictEqual(stats.corePhysicalJobs, 0)
    assert.strictEqual(tasks.stats().pendingTasks, 0); assert.strictEqual(timers.size, 0)
  }
  return {pipeline, tasks, source, rows, inputs, jobs, core, drain, close}
}

async function jointAdmissionAndPhysicalCancellation() {
  const env = environment(256, {arenaBytes: 256, maximumCpuBytes: 512}), {pipeline, source, rows, inputs, jobs} = env
  assert.strictEqual(pipeline.stats().coreArenaBytes, 256, 'Only the current heap size was reserved instead of its growth limit')
  const raw = pipeline.request({source, key: 'held', url: '/held', maxBytes: 64})
  await env.drain(); inputs[0].resolve({status: 200, headers: {}, data: new Uint8Array(64)}); await env.drain()
  const lease = await raw.promise
  const work = pipeline.exchangeCore({threshold: 1}, rows), result = observe(work.promise)
  await env.drain()
  assert.strictEqual(inputs.length, 1, 'Terrain requests started without funded transfer continuation')
  lease.release(); await env.drain()
  assert.strictEqual(inputs.length, 3); assert.strictEqual(pipeline.stats().inputBytes, 256)
  assert.strictEqual(pipeline.stats().cpuBytes, 512)
  assert.strictEqual(pipeline.stats().coreContinuationBytes, 128)
  inputs[1].resolve({status: 200, headers: {}, data: new Uint8Array(8)})
  inputs[2].resolve({status: 200, headers: {}, data: new Uint8Array(12)})
  await env.drain()
  assert.strictEqual(jobs.length, 1); assert.strictEqual(pipeline.stats().inputBytes, 60)
  assert.strictEqual(pipeline.stats().internalInputDemand, 2)
  pipeline.releaseSource(source); await env.drain()
  assert.strictEqual(jobs[0].cancellations, 1)
  assert(!result.settled, 'Source release settled a still-running numeric job')
  assert.strictEqual(pipeline.stats().inputBytes, 60, 'Source release discarded protected borrowed records')
  let captureReleased = 0
  jobs[0].resolve({capture: {release() { ++captureReleased }}}); await env.drain()
  assert(result.error && result.error.name === 'AbortError'); assert.strictEqual(captureReleased, 1)
  assert.strictEqual(pipeline.stats().inputBytes, 0); assert.strictEqual(pipeline.stats().peakInputBytes, 256)
  assert.strictEqual(pipeline.stats().peakCpuBytes, 512)
  await env.close()
}

async function nonAbortableInputs() {
  const env = environment(), {pipeline, rows, inputs} = env
  const result = observe(pipeline.exchangeCore({threshold: 1}, rows).promise)
  await env.drain(); const stopped = observe(pipeline.destroy()); await env.drain()
  assert(result.error && result.error.name === 'AbortError')
  assert(!stopped.settled); assert.strictEqual(pipeline.stats().physicalInFlight, 2)
  assert.strictEqual(pipeline.stats().coreContinuationBytes, 0)
  assert.strictEqual(pipeline.stats().inputBytes, 128, 'Network work was refunded without a physical receipt')
  for (const input of inputs) { assert.strictEqual(input.aborted, 1); input.resolve({status: 200, headers: {}, data: new Uint8Array(8)}) }
  await env.drain(); assert(stopped.settled && !stopped.error); await env.close()
}

async function missingRecordSemantics() {
  const env = environment(512), {pipeline, rows, inputs, jobs} = env
  const body = Buffer.from('{"error":{"code":"patch_not_found"}}')
  assert(isMissingTerrainRecord(new DataView(body.buffer, body.byteOffset, body.byteLength)))
  assert(!isMissingTerrainRecord(Buffer.concat([body, Buffer.alloc(4096, 32), Buffer.from('invalid trailer')])))
  for (const [kind, status, data, accepted] of [[2,404,body,true], [1,404,body,false], [2,404,Buffer.from('{}'),false], [2,403,body,false]]) {
    const result = observe(pipeline.exchangeCore({threshold: 1}, [{...rows[0], key: 'record/' + inputs.length, kind, maxBytes: 64}]).promise)
    await env.drain(); inputs[inputs.length - 1].resolve({status, headers: {}, data}); await env.drain()
    if (accepted) {
      assert.strictEqual(jobs.length, 1); assert.strictEqual(jobs[0].request.records[0].status, 1)
      assert(!jobs[0].request.records[0].descendantTermination)
      jobs[0].resolve({statuses: [0]}); await env.drain(); assert(result.settled && !result.error)
    } else assert(result.error && result.error.code === 'terrain_http' && jobs.length === 0)
  }
  await env.close()
}

async function clearanceReceiptReuse() {
  const env = environment(2048), {pipeline, rows, inputs, jobs} = env
  const record = {...rows[0],kind:2,key:'clearance/detail',maxBytes:64}
  for (const [status,data,cacheable] of [
    [200,new Uint8Array(8),true],
    [404,Buffer.from('{"error":{"code":"patch_not_found"}}'),true],
    [404,Buffer.from('{"error":{"code":"gateway_failure"}}'),false]]) {
    const row = {...record,key:record.key+'/'+inputs.length}
    const height = () => pipeline.exchangeCore({threshold:1,height:{action:'step',id:1}},[row])
    const first=observe(height().promise)
    await env.drain()
    inputs.at(-1).resolve({status,headers:{},data})
    await env.drain();jobs[0].resolve({height:{state:3},statuses:[]});await env.drain()
    assert(first.settled&&!first.error)
    const count=inputs.length,second=pipeline.exchangeCore({threshold:1},[row])
    const result=observe(second.promise);await env.drain()
    assert.equal(inputs.length,count+(cacheable?0:1),'Wrong reuse of an exact terrain receipt')
    if(!cacheable) {
      inputs.at(-1).resolve({status,headers:{},data});await env.drain()
      assert(result.error&&result.error.code==='terrain_http')
      continue
    }
    // A display generation that is interrupted after borrowing the verified
    // receipt must not poison the independent safety producer's cache.
    second.cancel();jobs[0].resolve({statuses:[0]});await env.drain()
    assert(result.error)
    const third=observe(height().promise);await env.drain()
    assert.equal(inputs.length,count)
    jobs[0].resolve({height:{state:3},statuses:[]});await env.drain()
    assert(third.settled&&!third.error)
  }
  await env.close()
}

async function unprovenCoreStop() {
  const env = environment(), {pipeline, rows, inputs, jobs, core} = env
  const work = observe(pipeline.exchangeCore({threshold: 1}, rows).promise)
  await env.drain()
  for (const input of inputs) input.resolve({status: 200, headers: {}, data: new Uint8Array(8)})
  await env.drain()
  core.destroy = () => Promise.reject(Object.assign(Error('No worker receipt'), {code: 'worker_stop_unproven'}))
  const stopped = observe(pipeline.destroy()); await env.drain()
  assert(stopped.error && stopped.error.code === 'worker_stop_unproven')
  assert(!work.settled && pipeline.stats().corePhysicalJobs === 1 && pipeline.stats().inputBytes === 48)
  jobs[0].resolve({statuses: [0,0]}); await env.drain()
  assert(work.error); assert.strictEqual(pipeline.stats().inputBytes, 0)
  assert.strictEqual(env.tasks.stats().pendingTasks, 0)
}

async function unprovenArenaRelease() {
  for (const rejects of [false, true]) {
    const env = environment(256, {arenaBytes: 256, maximumCpuBytes: 512})
    env.core.destroy = () => rejects ? Promise.reject(Error('Native destroy failed')) : Promise.resolve()
    env.core.stats = () => ({closed: true, jobs: 0})
    const stopped = observe(env.pipeline.destroy()); await env.drain()
    assert(stopped.error, 'A closed flag was accepted as proof that the numeric arena was released')
    assert.strictEqual(env.pipeline.stats().coreArenaBytes, 256)
    assert.strictEqual(env.pipeline.stats().cpuBytes, 256)
    assert.strictEqual(env.tasks.stats().pendingTasks, 0)
  }
}

async function v11HeadersNegativeCacheAndIsolatedPools() {
  const timers = new Map(), terrainReqs = [], imageReqs = [], jobs = []; let serial = 0, closed = false
  const tasks = new TaskRunner({nowMs: () => 0,
    setTimer(fn) { const id = ++serial; timers.set(id, fn); return id }, clearTimer(id) { timers.delete(id) },
    scheduleFrame() { throw Error('No renderer attached') }, cancelFrame() {}}, {maximumSteps: 4})
  const core = {dimension: 2, maximumControlJobs: 8,
    recordWorkspaceBytes: bytes => bytes * 2,
    exchangeQuote: req => ({workspaceBytes: (req.records || []).reduce((s, r) => s + (r.data ? r.data.byteLength * 2 : 0), 0)}),
    exchange(req) {
      const d = deferred(), job = {request: req, ...d, cancel() {}}
      jobs.push(job); return job
    },
    destroy() { closed = true; return Promise.resolve() },
    memoryBudget: () => ({maximumBytes: 0, highWaterBytes: 0, released: closed}),
    stats: () => ({closed, jobs: jobs.length})}
  const makeTransport = list => ({fetch(url) {
    const d = deferred(), item = {url, ...d, aborted: 0}; list.push(item)
    return {promise: d.promise, supportsPhysicalAbort: true, abort() { ++item.aborted; return true }}
  }})
  const pipeline = new FramePipeline({tasks, core, transport: makeTransport(terrainReqs),
    maximumInputBytes: 64 * 1024, maximumCpuBytes: 128 * 1024,
    maximumConcurrentRequests: 2, imageryConcurrentRequests: 2, terrainConcurrentRequests: 4})
  const drain = async () => {
    await microtasks()
    for (let i = 0; timers.size; ++i) {
      assert(i < 1000); const [id, fn] = timers.entries().next().value; timers.delete(id); fn(); await microtasks()
    }
  }
  const terrainSrc = pipeline.createSource('terrain-pool')
  const imgSrc = pipeline.createSource('imagery-pool', makeTransport(imageReqs))
  // Fill all 4 terrain pool slots; imagery must remain 100% unblocked!
  const tHandles = []
  for (let i = 0; i < 4; ++i) {
    const h = pipeline.fetchTerrainRecord({source: terrainSrc, key: '2/5/' + i + '/0/0', url: '/p/' + i,
      kind: 2, level: 5, id: [i, 0, 0], maxBytes: 128}, 10 - i)
    assert(h && !h.immediate); tHandles.push(h)
  }
  assert.strictEqual(pipeline.stats().terrainPhysicalInFlight, 4)
  assert.strictEqual(pipeline.stats().physicalInFlight, 0, 'Terrain pool inflated shared imagery concurrency')
  assert.strictEqual(pipeline.fetchTerrainRecord({source: terrainSrc, key: '2/5/9/0/0', url: '/p/9',
    kind: 2, level: 5, id: [9, 0, 0], maxBytes: 128}), null, 'Terrain pool exceeded terrainConcurrentRequests')
  const imgReq = pipeline.request({source: imgSrc, key: 'img/0', url: '/img/0', maxBytes: 128})
  await drain()
  assert.strictEqual(imageReqs.length, 1, 'Imagery request was starved by active terrain pool')
  imageReqs[0].resolve({status: 200, headers: {}, data: new Uint8Array(4)}); await drain()
  const imgLease = await imgReq.promise; imgLease.release({cache: false})

  // Out-of-order settle: #2 with X-Terra-No-Descendants: 1, #1 plain v1 404, #3 HTTP 200, #0 HTTP 200.
  const body404 = Buffer.from('{"error":{"code":"patch_not_found"}}')
  terrainReqs[2].resolve({status: 404, headers: {'X-Terra-No-Descendants': '1'}, data: body404})
  terrainReqs[1].resolve({status: 404, headers: {}, data: body404})
  terrainReqs[3].resolve({status: 200, headers: {}, data: new Uint8Array(10)})
  terrainReqs[0].resolve({status: 200, headers: {}, data: new Uint8Array(6)})
  const settled = await Promise.all(tHandles.map(h => h.promise))
  assert.strictEqual(settled[2].missing, true); assert.strictEqual(settled[2].descendantTermination, true)
  assert.strictEqual(settled[1].missing, true); assert.strictEqual(settled[1].descendantTermination, false)
  assert.strictEqual(settled[3].status, 200); assert.strictEqual(settled[0].status, 200)
  assert.strictEqual(pipeline.stats().terrainCache.negativeEntries, 2)
  assert.equal(pipeline.stats().terrainCache.workspaceBytes, 48, 'Retain raw bytes and worker copies after network completion')
  for (const receipt of settled) { receipt.release(); receipt.release() }
  assert.equal(pipeline.stats().terrainCache.workspaceBytes, 0)

  // Negative cache hit must not issue a second HTTP request and preserves descendantTermination.
  const hit1 = pipeline.fetchTerrainRecord({source: terrainSrc, key: '2/5/2/0/0', url: '/p/2', kind: 2, level: 5, id: [2, 0, 0]})
  assert(hit1 && hit1.immediate)
  const hitVal = await hit1.promise
  assert.strictEqual(hitVal.descendantTermination, true)
  assert.strictEqual(terrainReqs.length, 4)
  assert.strictEqual(pipeline.stats().terrainCache.negativeHits, 1)

  // 32-record prefetched batch submission in one exchangeCore call.
  const batch32 = Array.from({length: 32}, (_, i) => ({source: terrainSrc, key: 'b/' + i, prefetched: true,
    kind: 2, level: 4, id: [i, 0, 0], status: 1, descendantTermination: i % 2 === 0}))
  const ex32 = pipeline.exchangeCore({threshold: 1, budget: {maximumDataLevel: 20}}, batch32)
  await drain()
  assert.strictEqual(jobs.length, 1); assert.strictEqual(jobs[0].request.records.length, 32)
  assert.strictEqual(jobs[0].request.records[0].descendantTermination, true)
  assert.strictEqual(jobs[0].request.records[1].descendantTermination, false)
  jobs[0].resolve({statuses: new Array(32).fill(0)}); await drain(); await ex32.promise

  // Verify 16,384-entry negative-404 LRU cap and exact 0 on destroy().
  for (let i = 0; i < 16400; ++i) pipeline.setNegativeTerrain(terrainSrc, 'neg/' + i, (i & 1) === 0)
  assert.strictEqual(pipeline.stats().terrainCache.negativeEntries, 16384)
  assert(pipeline.stats().terrainCache.negativeBytes <= 256 * 1024)
  assert.strictEqual(pipeline.getNegativeTerrain(terrainSrc, 'neg/0'), null, 'Oldest negative entry was not evicted')
  assert.deepStrictEqual(pipeline.getNegativeTerrain(terrainSrc, 'neg/16399'), {noDescendants: false})

  // Destroy while a terrain fetch is in flight must wait for physical drain and clear negative cache to 0.
  const inflight = pipeline.fetchTerrainRecord({source: terrainSrc, key: '2/6/0/0/0', url: '/p/inflight',
    kind: 2, level: 6, id: [0, 0, 0], maxBytes: 128})
  const inflightObs = observe(inflight.promise)
  const closing = observe(pipeline.destroy()); await drain()
  assert(inflightObs.error && inflightObs.error.name === 'AbortError')
  assert(!closing.settled, 'Destroy resolved before physical terrain fetch settled')
  assert.strictEqual(terrainReqs[4].aborted, 1)
  terrainReqs[4].resolve({status: 200, headers: {}, data: new Uint8Array(4)}); await drain()
  assert(closing.settled && !closing.error)
  assert.strictEqual(pipeline.stats().terrainCache.negativeEntries, 0)
  assert.strictEqual(pipeline.stats().terrainPhysicalInFlight, 0)
  assert.strictEqual(pipeline.stats().cpuBytes, 0)
}

async function fundedPrefetch(mode) {
  const env = environment(192), {pipeline:p, rows, inputs, jobs} = env
  const pending = rows.map(row => p.fetchTerrainRecord(row))
  assert.equal(p.stats().inputBytes, 192)
  for (const r of inputs) r.resolve({status:200, headers:{}, data:new Uint8Array(32)})
  const arrived = await Promise.all(pending.map(h => h.promise))
  assert.equal(p.stats().inputBytes, 192, 'No gap before batch submission')
  assert.equal(p.fetchTerrainRecord(rows[0]), null)
  const job = p.exchangeCore({threshold:1}, arrived.map(({row,data}) => ({...row, data, prefetched:true})))
  const result = observe(job.promise)
  assert.equal(p.stats().terrainCache.workspaceBytes, 64, 'Copy credit must move to the queued core job')
  if (mode === 'cancel') job.cancel()
  await env.drain()
  if (mode === 'cancel') {
    assert.equal(result.error.name, 'AbortError')
    assert.equal(jobs.length, 0)
  } else {
    assert.equal(jobs.length, 1)
    assert.equal(p.stats().inputBytes, 192, 'A full batch must not wait for duplicate credit')
    jobs[0].resolve({statuses:[0,0]})
    await env.drain()
    assert(result.settled && !result.error)
  }
  assert.equal(p.stats().inputBytes, 64)
  const done = observe(p.destroy())
  await env.drain()
  assert(!done.settled, 'Raw leases are still owned by navigation')
  arrived.forEach(x => x.release())
  await env.drain()
  assert(done.settled && !done.error)
  assert.equal(p.stats().cpuBytes, 0)
}

async function previewsYieldToTerrainPrefetch() {
  const env = environment(1024, {imageryConcurrentRequests:8}), {pipeline:p, inputs, rows} = env
  const source = p.createSource('imagery')
  p.terrainActive = true
  const terrain = p.fetchTerrainRecord(rows[0])
  const previews = Array.from({length:8}, (_, i) =>
    p.requestImageInput({source, key:'p'+i, url:'/p'+i, maxBytes:16}, -1))
  await env.drain()
  assert.equal(p.terrainPhysicalInFlight, 1)
  assert.equal(p.physicalInFlight, 2)
  assert.deepStrictEqual(inputs.map(r => r.url), ['/root/0','/p0','/p1'])
  const respond = r => r.resolve({status:200, headers:{}, data:new Uint8Array(4)})
  respond(inputs[0])
  await env.drain()
  assert.equal(inputs.length, 9, 'The last terrain receipt should wake the remaining preview GETs')
  inputs.slice(1).forEach(respond)
  await env.drain()
  for (const h of [terrain, ...previews]) (await h.promise).release()
  await env.close()
}

async function interruptedTerrainWindow(mode) {
  const {pipeline, rows, source, inputs, close} = environment(2048)
  const previous = rows.map(row => pipeline.fetchTerrainRecord(row))
  const receipts = previous.map(h => observe(h.promise))
  previous.forEach(h => h.cancel())
  await microtasks()
  assert(receipts.every(r => r.error?.name === 'AbortError'))
  assert.equal(pipeline.terrainPhysicalInFlight, 2, 'Physical slots outlive logical cancellation')
  const work = new TerrainWork(), pool = new TerrainFetchPool(pipeline, source, row => row.url, work)
  const q = new RequestQueue()
  q.add({...rows[0], url:'/next', key:'next', priority:1, serial:1, queueIndex:-1})
  pool.pump(q)
  assert.equal(pool.inFlight.size, 0)
  const waiting = observe(pool.waitOne())
  pipeline.wake()
  await microtasks()
  assert.equal(waiting.settled, false, 'An unrelated queue pulse cannot release a transport slot')
  assert.equal(pipeline.inputWaiters.size, 1)
  if (mode === 'cancel') work.cancel()
  if (mode === 'pose') pool.changeView()
  await microtasks()
  assert.equal(waiting.settled, mode !== 'continue')
  const ok = {status:200, headers:{}, data:new Uint8Array(8)}
  inputs[1].resolve(ok)
  await microtasks()
  assert.equal(pipeline.inputWaiters.size, 0)
  if (mode === 'continue') {
    assert.equal(inputs.length, 3, 'Use the first available slot without waiting for the slowest cancelled request')
    assert.equal(pipeline.terrainPhysicalInFlight, 2)
    assert.equal(inputs[2].url, '/next')
    inputs[2].resolve(ok)
    await microtasks()
    assert.equal(pool.arrived.length, 1)
  } else assert.equal(inputs.length, 2, 'Never start a superseded pose')
  assert(waiting.settled && !waiting.error)
  pool.cancel()
  inputs[0].resolve(ok)
  await microtasks()
  assert(!pipeline.onInputCapacity(assert.fail), 'No wait without a producer')
  await close()
}

async function main() {
  const limited = environment(256, {arenaBytes: 256, maximumCpuBytes: 320})
  assert.throws(() => limited.pipeline.exchangeCore({threshold: 1}, limited.rows), error => error.code === 'core_capacity')
  assert.throws(() => limited.pipeline.request({source: limited.source, key: 'large', url: '/large', maxBytes: 64}),
    error => error.code === 'input_capacity')
  assert.throws(() => new FramePipeline({tasks: limited.tasks, core: limited.core, transport: {fetch() {}},
    maximumCpuBytes: 128, renderHAL: {onContextChange() { throw Error('Installed an unowned listener') }}}), /arena/)
  await limited.drain(); assert.strictEqual(limited.inputs.length, 0); await limited.close()
  await jointAdmissionAndPhysicalCancellation(); await nonAbortableInputs(); await missingRecordSemantics(); await unprovenCoreStop()
  await clearanceReceiptReuse()
  await previewsYieldToTerrainPrefetch()
  await fundedPrefetch('success')
  await fundedPrefetch('cancel')
  for (const mode of ['continue','pose','cancel']) await interruptedTerrainWindow(mode)
  await unprovenArenaRelease()
  await v11HeadersNegativeCacheAndIsolatedPools()
  console.log('FramePipeline core: joint input/transfer admission, protected record leases, physical cancellation, strict local NoData, isolated terrain pool, X-Terra-No-Descendants, 16K negative cache and 32-record batch passed')
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1 })
