'use strict'

// Offline only. Use the existing captured CBDAM bytes and the same
// FramePipeline credit path as a viewer, including its height query cache.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {fnv1a64} = require('../../sdk/js/core/viewer_common')
const {loadTerrainBootstrap} = require('../../sdk/js/terrain/terrain_bootstrap')
const {modelManifest} = require('../../sdk/js/runtime/lightweight_viewer')
const {FramePipeline} = require('../../sdk/js/runtime/frame_pipeline')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')
const {TerrainNavigation} = require('../../sdk/js/terrain/terrain_navigation')
const {instantiate} = require('../../adapters/wasm/lightweight/terra_abi')
const {TerrainCoreFacade} = require('../../adapters/wasm/lightweight/core_facade')
const {TerraViewer} = require('../../adapters/browser/lightweight_viewer')
const {browserRequest} = require('../../adapters/browser/browser_request')
const {digest} = require('../benchmarks/headless_scheduling/records')

const origin = 'http://127.0.0.1:18766'
const url = '/terra/v1/datasets/globe-v2/bootstrap.bin'
const {manifest} = require('../../testdata/benchmarks/taian-interaction/records.json')
const identity = row => [row.kind, row.level, ...row.id].join('/')
const recordUrl = row => origin + '/' + identity(row)
const root = {kind: 1, level: 0, id: [-134217728, -134217728, 0],
  data: fs.readFileSync('testdata/miniprogram/golden/globe_root_0_record.bin')}
const detail = {...root, kind: 2, data: fs.readFileSync('testdata/miniprogram/golden/globe_root_0_detail_record.bin')}
const missing = {kind: 2, level: 4, id: [-100663296, -100663296, 134217728]}

function pack(rows) {
  const header = Buffer.from('TBT1....')
  header.writeUInt32LE(rows.length, 4)
  const parts = [header]
  for (const {kind, level, id, data} of rows) {
    const meta = Buffer.alloc(18)
    meta[0] = kind; meta[1] = level
    id.forEach((v, i) => meta.writeInt32LE(v, 2 + 4*i))
    meta.writeUInt32LE(data?.length || 0, 14)
    parts.push(meta)
    if (data) parts.push(data)
  }
  return Buffer.concat(parts)
}
function describe(data) { return {url, version:1, checksum:'fnv1a64:' + fnv1a64(data), bytes:data.length} }
function taskRunner() {
  return new TaskRunner({nowMs:()=>performance.now(), setTimer:fn=>setImmediate(fn), clearTimer:clearImmediate,
    scheduleFrame(){throw Error('Unexpected display frame')}, cancelFrame(){}})
}
function reply(status, data) {
  return {supportsPhysicalAbort:true, abort(){}, promise:Promise.resolve({status, headers:{}, data})}
}

async function configuration() {
  const bootstrap = describe(pack([root, detail, missing]))
  const model = (availability, options) => modelManifest({...manifest, bootstrap, availability}, {mode:'globe', ...options})
  const limits = {max_reconstructable_level:21, max_detail_record_level:20, data_max_level:20}
  assert.equal(model(limits).declaredMaximumDataLevel, 21)
  assert.equal(model(limits, {terrainDataMaxLevel:19}).declaredMaximumDataLevel, 19)
  assert.equal(model({data_max_level:0}).declaredMaximumDataLevel, 0)
  assert.equal(model({max_data_level:20}).declaredMaximumDataLevel, 20)
  assert.equal(model({max_detail_record_level:20}).declaredMaximumDataLevel, manifest.levels.maximum)
  for (const limit of [39, 40, 2.5, -1, '1'])
    assert.equal(model({max_reconstructable_level:limit}).declaredMaximumDataLevel, manifest.levels.maximum)
  assert.equal(model(limits).bootstrap, bootstrap)
  for (const opt of [{terrainBootstrap:false}, {terrain:false}]) assert.equal(model(limits, opt).bootstrap, undefined)
  await assert.rejects(TerraViewer.create({mode:'globe', terrainBootstrap:1}), /terrainBootstrap/)

  // Stop before allocating a renderer. The custom request hook must see the
  // viewer's cache policy and forward it through the regular browser adapter.
  const original = global.fetch
  try {
    for (const cacheMode of [undefined,'reload','no-cache','no-store','only-if-cached']) {
      let sent, received
      global.fetch = async (_, init) => { sent = init; return new Response('{}', {status:503}) }
      const canvas = {ownerDocument:{defaultView:global, baseURI:origin}}
      await assert.rejects(TerraViewer.create({canvas, mode:'globe', serviceOrigin:origin, cacheMode,
        request(opts){received=opts; return browserRequest({...opts,header:{'if-none-match':'"fixture"'}})}}), /503/)
      assert.equal(received.cacheMode, cacheMode || 'default')
      assert.equal(sent.cache, received.cacheMode)
      assert.equal(sent.headers['if-none-match'], '"fixture"')
      assert.equal(sent.mode, cacheMode === 'only-if-cached' ? 'same-origin' : undefined)
    }
    global.fetch = async () => new Response(Uint8Array.of(34,255,34))
    await assert.rejects(browserRequest({url, maximumResponseBytes:16}).promise,TypeError)
  } finally { global.fetch = original }
}

async function validateEnvelope() {
  const bytes = pack([root, detail, missing])
  let response, calls = 0, closed = false, jobs = 0
  const core = {dimension:64, stats:()=>({closed}), memoryBudget:()=>({maximumBytes:0,released:closed}),
    async destroy(){closed=true}, recordWorkspaceBytes:n=>n, exchangeQuote:()=>({workspaceBytes:0}),
    exchange(req){
      ++jobs
      assert.deepEqual(req.records.map(r=>r.status ?? 0), [0,0,1])
      assert.equal(req.records[2].descendantTermination, false)
      return {promise:Promise.resolve({statuses:[0,0,0]}),cancel(){}}
    }}
  const pipeline = new FramePipeline({core, tasks:taskRunner(), maximumInputBytes:1<<20,
    transport:{fetch(address, opts){
      if (address !== origin+url) return reply(200, root.data)
      ++calls
      assert.equal(opts.timeoutMs, 2000)
      assert.equal(opts.maxBytes, response.expected)
      if (response.error) throw Error('Offline')
      return reply(response.status || 200, response.data)
    }}})
  const source = pipeline.createSource('globe-v2')
  const scene = {pipeline, source, navigation:{recordUrl}}
  const load = (data, options={}, descriptor={}) => {
    const meta = {...describe(data), ...descriptor}
    response = {expected:meta.bytes, data, ...options}
    return loadTerrainBootstrap(scene, meta, origin)
  }
  try {
    for (const invalid of [{version:2},{bytes:0},{bytes:524289},{bytes:4194305},{checksum:'invalid'},
      {url:'//elsewhere.test/a'}, {url:'/../x'}, {url:'https://elsewhere.test/pack'}, {url:'/a\\b'}])
      assert.equal((await load(bytes, {}, invalid)).state, 'fallback')
    assert.equal(calls, 0)

    const excessive = Buffer.from(bytes); excessive.writeUInt32LE(4097,4)
    for (const [data, options, descriptor] of [
      [bytes, {error:true}], [bytes, {status:404}], [bytes, {}, {checksum:'fnv1a64:0000000000000000'}],
      [bytes, {}, {bytes:bytes.length-1}], [bytes, {}, {bytes:bytes.length+1}],
      [bytes.subarray(0, bytes.length-1)], [Buffer.concat([bytes, Buffer.alloc(1)])], [excessive],
      [Buffer.alloc(64)], [pack([root,missing,root])], [pack([missing, {...root,data:null}])],
      [pack([missing, {...root,level:1}])], [pack([missing, {...detail,kind:3}])],
      [pack([root,{...detail,level:5}])], [pack([root,{...missing,id:[-268435457,0,0]}])],
      [pack([root,{...detail,data:detail.data.subarray(0,8)}])], [pack([missing,{...detail,data:Buffer.alloc(10)}])]
    ]) {
      assert.equal((await load(data, options, descriptor)).state,'fallback')
      const stats = pipeline.stats()
      assert.equal(stats.inputBytes + stats.entries + stats.terrainCache.negativeEntries, 0)
    }
    const row = r => ({...r, key:identity(r), source, url:recordUrl(r)})
    const ordinary = await pipeline.fetchTerrainRecord(row(root)).promise
    assert(!ordinary.cached)
    ordinary.release()
    assert.deepEqual(await load(bytes), {state:'loaded',bytes:bytes.length,records:2,missing:1})
    const rows = [root,detail,missing].map(row)
    const cached = await Promise.all(rows.map(r=>pipeline.fetchTerrainRecord(r).promise))
    assert(cached.every(r=>r.cached))
    assert.equal(cached[2].descendantTermination, false)
    assert.equal(cached[0].data.buffer.byteLength, root.data.length)
    assert.equal(pipeline.stats().residentBytes, root.data.length + detail.data.length)
    for (const receipt of cached) receipt.release()
    await pipeline.exchangeCore({threshold:1}, rows).promise
    assert.equal(jobs,1)
    const other = pipeline.createSource('globe-v3')
    assert.equal(pipeline.getNegativeTerrain(other, identity(missing)), null)
    pipeline.releaseSource(source)
    assert.equal(pipeline.stats().terrainCache.negativeEntries + pipeline.stats().residentBytes,0)
  } finally {
    await pipeline.destroy()
    assert.equal(pipeline.stats().cpuBytes,0)
  }
}

async function replayWasm(wasm, snapshot) {
  const base = 'testdata/miniprogram/navigation_terrain/terrain-records'
  const catalog = JSON.parse(fs.readFileSync(base+'.json')), raw = fs.readFileSync(base+'.bin')
  assert.equal(digest(raw),catalog.sha256)
  const records = new Map(catalog.records.map(r=>[r.key.join('/'), r]))
  const fov = Math.PI/6, radius = 6378000
  async function replay(width, height, boot, longitude=116.4074, latitude=39.9042,
      range=1.05*radius/Math.sin(fov/2)-radius) {
    const tasks = taskRunner(), calls = new Map()
    const core = new TerrainCoreFacade({tasks, core:await instantiate(wasm, {radius, heightScale:catalog.heightScale,
      maximumDataLevel:21, maximumNodes:8192, heightBytes:64<<20, recordBytes:16<<20, maximumMemoryBytes:96<<20})})
    const pipeline = new FramePipeline({tasks,core,maximumCpuBytes:110<<20,transport:{fetch(address) {
      if (address === origin+url) return reply(200,boot)
      const key = address.slice(origin.length+1), [kind,level,...id] = key.split('/').map(Number)
      const record = records.get([kind,...id].join('/'))
      assert(record,'Uncaptured '+key)
      assert(!calls.has(key), 'Duplicate '+key)
      const data = raw.subarray(record.offset,record.offset+record.bytes)
      assert.equal(digest(data),record.sha256)
      calls.set(key,{kind,level,id,data:record.status===200 ? data : null})
      return reply(record.status,data)
    }}})
    const source = pipeline.createSource('globe-v2')
    let failure
    const nav = new TerrainNavigation({source,pipeline,recordUrl,prioritizeInitialPrecision:true,
      publish:async()=>{},onState:state=>{if(state.error) failure=state.error}})
    try {
      if (boot) assert.equal((await loadTerrainBootstrap({pipeline,source,navigation:nav},describe(boot),origin)).state,'loaded')
      const camera = {width,height,verticalFov:fov,longitude,latitude,range,tilt:0,yaw:0}
      nav.setView(camera,2*Math.tan(fov/2)*1.25/height,{meshBytes:64<<20,terminalCurvatureOnly:true,horizonBaseRing:true,
        maxHorizonFragments:150,maximumImageryAnchorDepth:15,imageryAnchorSpan:512*1.25*2*Math.tan(fov/2)/height})
      assert.equal(await nav.whenIdle(),'settled',failure?.message)
      const cut = nav.display.draws.map(d=>[d.level,...d.id,d.fragment,...d.anchor,d.minimum,d.maximum].join('/')).sort()
      const sample = await core.queryHeight(nav.display,camera.longitude,camera.latitude).promise
      assert(cut.length && Number.isFinite(sample?.heightMeters))
      assert(pipeline.stats().peakInputBytes <= pipeline.maximumInputBytes)
      return {calls, cut, sample:sample.heightMeters}
    } finally {
      await nav.destroy(); await pipeline.destroy()
      assert.equal(pipeline.stats().cpuBytes+core.stats().jobs+core.stats().captures+tasks.stats().pendingTasks,0)
    }
  }
  const desktop = await replay(1919,936)
  const shallow = [...desktop.calls.values()].filter(row=>row.level<=4)
  const boot = snapshot || pack(shallow)
  // Also compare a shorter prefix from exactly the same global export.
  // Preserve missing records verbatim when shrinking the prefix.
  let small
  if (snapshot) {
    const parts = [Buffer.from(snapshot.subarray(0,8))]
    for (let offset = 8; offset < snapshot.length;) {
      const end = offset + 18 + snapshot.readUInt32LE(offset + 14)
      assert(end <= snapshot.length)
      if (snapshot[offset+1] <= 2) parts.push(snapshot.subarray(offset, end))
      offset = end
    }
    small = Buffer.concat(parts)
    small.writeUInt32LE(parts.length - 1, 4)
  }
  for (const [width,height,baseline] of [[1919,936,desktop],[720,417,await replay(720,417)]]) {
    if (small) {
      const reduced = await replay(width,height,small)
      assert.deepEqual(reduced.cut,baseline.cut)
      assert.equal(reduced.sample,baseline.sample)
      assert.deepEqual([...reduced.calls.keys()].sort(),
        [...baseline.calls.values()].filter(row=>row.level>2).map(identity).sort())
      console.log('Verified L0–L2 terrain boot', {width,height,bytes:small.length,before:baseline.calls.size,after:reduced.calls.size+1})
    }
    const result = await replay(width,height,boot)
    assert.deepEqual(result.cut,baseline.cut)
    assert.equal(result.sample,baseline.sample)
    const deeper = [...baseline.calls.values()].filter(row=>row.level>4).map(identity)
    assert.deepEqual([...result.calls.keys()].sort(), deeper.sort())
    assert(result.calls.size+1 < baseline.calls.size)
    console.log('Verified offline terrain boot', {width,height,bytes:boot.length,before:baseline.calls.size,after:result.calls.size+1})
  }
  if (snapshot) {
    const capture = require('../../testdata/miniprogram/navigation_terrain/capture.json')
    const views = capture.terrainModelFrontierSupplement.views.filter(v=>v[2]===20000000)
    assert.equal(views.length,40)
    let before = 0, after = 0
    for (const [lon,lat,range] of views) {
      const baseline = await replay(384,216,null,lon,lat,range)
      const optimized = await replay(384,216,boot,lon,lat,range)
      assert.deepEqual(optimized.cut,baseline.cut)
      assert.equal(optimized.sample,baseline.sample)
      before += baseline.calls.size; after += 1+optimized.calls.size
      assert([...optimized.calls.values()].every(row=>row.level>4))
    }
    console.log('Global L0–L4 terrain boot', {views:views.length,before,after})
  }
}

async function main() {
  await configuration()
  await validateEnvelope()
  if (process.argv[2]) await replayWasm(fs.readFileSync(process.argv[2]),process.argv[3] && fs.readFileSync(process.argv[3]))
  console.log('Terrain bootstrap, exact misses, bounded admission, v1 fallback, cache policy and reconstruction levels passed')
}
main().catch(error=>{console.error(error);process.exitCode=1})
