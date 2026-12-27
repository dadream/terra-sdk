'use strict'

// Revisit a global view after consuming more than one full native storage
// budget. Use real root and recorded DETAIL bytes, plus a synthetic sparse
// region where every absent DETAIL has a no-descendants proof.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {Worker, isMainThread, parentPort, workerData} = require('node:worker_threads')
const {instantiate} = require('../../adapters/wasm/lightweight/terra_abi')
const {TerrainCoreFacade} = require('../../adapters/wasm/lightweight/core_facade')
const {TerrainCoreWorkerEndpoint} = require('../../adapters/wasm/lightweight/core_worker_endpoint')
const {TerrainCoreWorkerFacade} = require('../../adapters/wasm/lightweight/core_worker_facade')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')
const {FramePipeline} = require('../../sdk/js/runtime/frame_pipeline')
const {lightweightProfile} = require('../../sdk/js/runtime/lightweight_profile')
const {TerrainNavigation} = require('../../sdk/js/terrain/terrain_navigation')

const profile = lightweightProfile('desktop')
const config = {...profile.core, radius:6378000, heightScale:.015625, maximumDataLevel:21}
const width = 1919, height = 936, verticalFov = Math.PI/6
const threshold = 2*Math.tan(verticalFov/2)*profile.sse/height
const budget = {terminalCurvatureOnly:true, horizonBaseRing:true, maxHorizonFragments:profile.maxHorizonFragments,
  maximumImageryAnchorDepth:15, imageryAnchorSpan:512*threshold}

function tasksForTest() {
  return new TaskRunner({nowMs:() => performance.now(),
    setTimer(fn,ms) {
      const timer = ms > 0 ? setTimeout(fn,ms) : setImmediate(fn)
      return () => ms > 0 ? clearTimeout(timer) : clearImmediate(timer)
    },
    clearTimer:cancel => cancel(),
    scheduleFrame() { throw Error('Numeric navigation requested a display frame') }, cancelFrame() {}})
}

async function endpoint() {
  const core = await instantiate(fs.readFileSync(workerData), config)
  const tasks = tasksForTest()
  const facade = new TerrainCoreFacade({core, tasks})
  new TerrainCoreWorkerEndpoint({facade, tasks, port:{
    postMessage:(value,transfers) => parentPort.postMessage(value,transfers),
    subscribe(callback) { parentPort.on('message',callback); return () => parentPort.removeListener('message',callback) }
  }})
}

async function exercise(wasm, execution) {
  const catalog = require('../../testdata/miniprogram/navigation_terrain/terrain-records.json')
  const binary = fs.readFileSync('testdata/miniprogram/navigation_terrain/terrain-records.bin')
  const records = new Map(catalog.records.filter(r => r.status === 200).map(r => [r.key.join('/'),r]))
  const tasks = tasksForTest()
  const worker = execution === 'worker' && new Worker(__filename, {workerData:wasm})
  let core, pipeline, navigation, closing
  let interrupt, cancelled = 0, peakNodes = 0, poses = 0
  const transport = {fetch(url) {
    if (interrupt) {
      interrupt()
      interrupt = null
      let reject
      const promise = new Promise((resolve, fail) => { reject = fail })
      return {promise, supportsPhysicalAbort:true, abort() {
        ++cancelled
        reject(Object.assign(Error('Superseded view'), {name:'AbortError'}))
      }}
    }
    const row = records.get(url)
    assert(row || url.startsWith('2/'), 'Missing root')
    const data = row ? binary.subarray(row.offset,row.offset+row.bytes) :
      Buffer.from('{"error":{"code":"patch_not_found"}}')
    const headers = row ? {} : {'x-terra-no-descendants':'1'}
    return {supportsPhysicalAbort:true, abort() {}, promise:Promise.resolve({status:row ? 200 : 404, data, headers})}
  }}
  try {
    if (worker) {
      core = new TerrainCoreWorkerFacade({worker, tasks, regularLayouts:true, packedCaptures:true})
      await core.ready
    } else core = new TerrainCoreFacade({core:await instantiate(fs.readFileSync(wasm),config),tasks,maximumLodStepMs:.6})
    pipeline = new FramePipeline({...profile.pipeline, tasks, core, transport})
    const source = pipeline.createSource('recorded-globe')
    navigation = new TerrainNavigation({source, pipeline, prioritizeInitialPrecision:true,
      recordUrl:row => [row.kind,...row.id].join('/'), publish:async () => {}})
    const nav = navigation
    const exchange = nav.exchange.bind(nav)
    let exchanges = 0
    nav.exchange = (...args) => {
      assert(++exchanges <= 2048, 'Repeated numeric work without convergence')
      return exchange(...args)
    }
    function select(longitude,latitude,range,tilt=0,yaw=0,continuous=false) {
      exchanges = 0
      nav.setView({width,height,verticalFov,longitude,latitude,range,
        tilt:-tilt*Math.PI/180, yaw:yaw*Math.PI/180}, threshold, {...budget,continuous})
    }
    // Interrupt before a numeric job executes and immediately after it
    // returns a native observation, both ahead of the pipeline's callback.
    const numeric = core.exchange.bind(core)
    let onStart, onReply
    core.exchange = request => {
      const job = numeric(request)
      if (onStart && request.camera) {
        queueMicrotask(onStart)
        onStart = null
      }
      if (!onReply || request.capture) return job
      return {...job, promise:job.promise.then(result => {
        if (onReply && result.requests) for (const row of result.requests) {
          if (row.kind !== 2 || row.inputPresent || row.status || nav.known.find(row)) continue
          onReply(row)
          onReply = null
          break
        }
        return result
      })}
    }
    async function check(label) {
      const phase = await nav.whenIdle()
      ++poses
      const {nodes,recordBytes,heightBytes} = core.stats().lastCoreStats
      peakNodes = Math.max(peakNodes,nodes)
      assert.equal(phase, 'settled', JSON.stringify({execution,label,error:nav.error?.message,
        nodes,recordBytes,heightBytes,known:nav.known.size,pendingHeights:nav.latest?.pendingHeights,
        evictions:nav.metrics.evictions,physical:pipeline.inputCounts(source)}))
      assert(nodes <= config.maximumNodes && recordBytes <= config.recordBytes && heightBytes <= config.heightBytes)
      assert.equal(nav.displayVersion, nav.version)
      assert.deepEqual(nav.displayCamera, nav.view.camera)
      assert(nav.display && nav.displayError <= Math.fround(threshold))
      assert(!nav.requested && !nav.runner && !nav.latest.pendingHeights)
      assert.deepEqual(pipeline.inputCounts(source), {active:0,queued:0})
    }
    async function revisit(label) {
      const longitude = 100 + 57/60 + .5/3600, latitude = 35 + 21/60 + 42.9/3600
      select(longitude,latitude,10700089.7)
      await check(label)
      const hit = await core.queryHeight(nav.display,longitude,latitude).promise
      assert(Number.isFinite(hit?.heightMeters), 'No surface under the camera after navigation')
      return hit.heightMeters
    }
    select(116.4074,39.9042,1.05*config.radius/Math.sin(verticalFov/2)-config.radius)
    await check('startup')
    const reference = await revisit('initial')
    onStart = () => nav.pause()
    select(-115,30,20000)
    await nav.whenIdle()
    assert(nav.paused && !nav.runner)
    assert.equal(pipeline.stats().coreJobs,0)
    nav.resume()
    for (const continuous of [false,true]) {
      const longitude = continuous ? 140 : -100
      let observed
      onReply = row => {
        observed = row
        select(longitude+1.5,12,10000,0,0,continuous)
      }
      select(longitude,12,10000)
      await check(continuous ? 'continuous interruption' : 'replacement')
      assert(observed, 'No fresh observation before the camera changed')
      const entry = nav.known.find(observed)
      assert(entry, 'Lost a native observation when its view was superseded')
      assert.deepEqual(entry.row,{level:observed.level,id:observed.id})
      assert.notEqual(entry.row.id,observed.id)
    }
    for (let i=0; i<48; ++i) {
      const longitude = (i*31.165+180)%360-180, latitude = (i*11.32)%110-55
      if (i%4 === 1) {
        // Stop a view after observation but before its first GET completes.
        const started = new Promise(resolve => { interrupt = resolve })
        select(longitude+1,latitude,9000,45)
        await Promise.race([started, nav.whenIdle()])
        interrupt = null
      }
      select(longitude,latitude,30000,68,i*31%360)
      await check('jump-' + i)
    }
    const heightAfter = await revisit('return')
    assert(Math.abs(reference-heightAfter) < .01, 'Ground changed after storage recycling')
    assert(cancelled > 0, 'Expected to cancel at least one old request')
    assert.equal(nav.metrics.capacityStops,0)
    console.log('Storage navigation', {execution,poses,cancelled,peakNodes,known:nav.known.size,
      evictions:nav.metrics.evictions, exchanges:nav.metrics.exchanges, heightAfter})
    onStart = () => { closing = nav.destroy() }
    select(-116,30,19000)
    await nav.whenIdle()
    assert(closing)
    await closing
    assert.equal(pipeline.stats().coreJobs,0)
  } finally {
    try {
      if (navigation) await (closing || navigation.destroy())
      if (pipeline) await pipeline.destroy()
      else if (core) await core.destroy()
      if (worker) assert.equal(worker.threadId,-1)
      if (pipeline) assert.equal(pipeline.stats().cpuBytes,0)
      if (core) assert.equal(core.stats().captures + core.stats().jobs,0)
    } finally {
      if (worker) await worker.terminate()
      await tasks.destroy()
      assert.equal(tasks.stats().pendingTasks,0)
    }
  }
}

async function main() {
  const [, , wasm, only] = process.argv
  assert(wasm && (!only || ['direct','worker'].includes(only)))
  for (const execution of only ? [only] : ['direct','worker']) await exercise(wasm,execution)
}
if (isMainThread) main().catch(error => { console.error(error); process.exitCode = 1 })
else endpoint().catch(error => { setImmediate(() => { throw error }) })
