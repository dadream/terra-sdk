'use strict'

// Revisit a global view after consuming more than one full native storage
// budget. Keep recorded positive inputs in both cases. A sparse source
// terminates every absent subtree. A dense source fills missing DETAIL
// records with a real zero residual to exercise host record eviction.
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

async function exercise(wasm, execution, scenario) {
  const dense = scenario === 'dense'
  const selection = dense ? {...budget,meshBytes:64<<20} : budget
  const catalog = require('../../testdata/miniprogram/navigation_terrain/terrain-records.json')
  const binary = fs.readFileSync('testdata/miniprogram/navigation_terrain/terrain-records.bin')
  const records = new Map(catalog.records.filter(r => r.status === 200).map(r => [r.key.join('/'),r]))
  const zero = records.get('2/-100663296/-100663296/-134217728')
  assert.equal(binary.subarray(zero.offset,zero.offset+zero.bytes).toString('hex'), '06000000804000800000')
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
    const row = records.get(url) || (dense && url.startsWith('2/') && zero)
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
    } else core = new TerrainCoreFacade({core:await instantiate(fs.readFileSync(wasm),config),tasks,
      maximumLodStepMs:dense ? 0 : .6})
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
        tilt:-tilt*Math.PI/180, yaw:yaw*Math.PI/180}, threshold, {...selection,continuous})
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
    const failures = []
    async function check(label) {
      const phase = await nav.whenIdle()
      ++poses
      const {nodes,recordBytes,heightBytes} = core.stats().lastCoreStats
      peakNodes = Math.max(peakNodes,nodes)
      if (phase !== 'settled') {
        failures.push({execution,scenario,label,phase,error:nav.error?.message,
          nodes,recordBytes,heightBytes,known:nav.known.size,pendingHeights:nav.latest?.pendingHeights,
          evictions:nav.metrics.evictions,physical:pipeline.inputCounts(source)})
        // On an old core, keep all failures up to the return pose so both
        // the first failed cut and the global view are available to diagnose.
        if (dense && phase === 'limited') return
        assert.fail(JSON.stringify(failures))
      }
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
      if (failures.length) assert.fail(JSON.stringify(failures))
      const hit = await core.queryHeight(nav.display,longitude,latitude).promise
      assert(Number.isFinite(hit?.heightMeters), 'No surface under the camera after navigation')
      return hit.heightMeters
    }
    if (dense) {
      // Match the production-data replay grid. Keep every stopped camera
      // in the gate, including offscreen dependencies needed for a full cut.
      const reference = await revisit('initial')
      const returns = []
      for (let i=0; i<75; ++i) {
        select(100+i%15,35+Math.floor(i/15),45000)
        await check('grid-' + (i+1))
        if (i === 24 || i === 74) {
          const heightAfter = await revisit('return-' + (i+1))
          assert(Math.abs(reference-heightAfter) < .01, 'Ground changed after storage recycling')
          returns.push({pose:poses,nodes:core.stats().lastCoreStats.nodes,heightAfter})
        }
      }
      assert(nav.metrics.evictions > 0, 'Dense route never exercised host eviction')
      assert.equal(nav.metrics.capacityStops,0)
      console.log('Storage navigation', {execution,scenario,poses,peakNodes,evictions:nav.metrics.evictions,returns})
      return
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
    console.log('Storage navigation', {execution,scenario,poses,cancelled,peakNodes,known:nav.known.size,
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
  const [, , wasm, only, scenario] = process.argv
  assert(wasm && (!only || ['direct','worker'].includes(only)))
  assert(!scenario || ['dense','sparse'].includes(scenario))
  for (const execution of only ? [only] : ['direct','worker']) {
    for (const mode of scenario ? [scenario] : ['dense','sparse']) await exercise(wasm,execution,mode)
  }
}
if (isMainThread) main().catch(error => { console.error(error); process.exitCode = 1 })
else endpoint().catch(error => { setImmediate(() => { throw error }) })
