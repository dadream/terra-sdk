'use strict'

// Offline R3 experiment. Pass the release's web/terra_sdk.wasm. Count mock
// transport requests only. No live service, wire-byte or time measurements.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path')
const {digest, datasetIdentity} = require('../headless_scheduling/records')
const {instantiate} = require('../../../adapters/wasm/lightweight/terra_abi')
const {TerrainCoreFacade} = require('../../../adapters/wasm/lightweight/core_facade')
const {TaskRunner} = require('../../../sdk/js/runtime/task_runner')
const {FramePipeline} = require('../../../sdk/js/runtime/frame_pipeline')
const {TerrainNavigation} = require('../../../sdk/js/terrain/terrain_navigation')
const {isMissingTerrainRecord} = require('../../../sdk/js/terrain/terrain_record')
const base = path.resolve(__dirname, '../../../testdata/miniprogram')
const catalogue = require(base + '/navigation_terrain/terrain-records.json')
const capture = require(base + '/navigation_terrain/capture.json')
const pack = require(base + '/lightweight_terrain/records.json')
const raw = fs.readFileSync(base + '/navigation_terrain/terrain-records.bin')
const wasm = fs.readFileSync(process.argv[2])
assert.equal(digest(raw), catalogue.sha256)
assert.equal(pack.fixtureSha256, catalogue.sha256)
assert.equal(datasetIdentity(pack), pack.datasetSha256)
assert.equal(digest(Buffer.from(JSON.stringify(pack.manifest))), pack.manifestSha256)
assert.equal(pack.manifest.availability, undefined)
const records = new Map()
for (const row of [...catalogue.records, ...pack.records]) {
  const key = row.key.join('/')
  assert(!records.has(key) && [200,404].includes(row.status))
  const data = raw.subarray(row.offset, row.offset+row.bytes)
  if (row.bytes) assert.equal(digest(data), row.sha256)
  else assert(row.status===404 && row.sha256===null) // Verified status-only supplement.
  if (row.status===404) assert(row.key[0]===2 && (!row.bytes || isMissingTerrainRecord(data)))
  records.set(key, {...row, data: row.bytes ? data : Buffer.from('{"error":{"code":"patch_not_found"}}')})
}

async function replay(view, [width,height], known) {
  const [longitude,latitude,range,tilt,heading] = view
  const verticalFov = capture.prefetchFovRadians
  const camera = {width,height,verticalFov,longitude,latitude,range,tilt:-tilt*Math.PI/180,yaw:heading*Math.PI/180}
  const tasks = new TaskRunner({nowMs:()=>performance.now(),setTimer:fn=>setImmediate(fn),clearTimer:clearImmediate,
    scheduleFrame(){throw Error('Unexpected display frame')},cancelFrame(){}})
  const core = new TerrainCoreFacade({tasks,core:await instantiate(wasm, {radius:capture.radiusMeters,
    heightScale:catalogue.heightScale,maximumDataLevel:pack.manifest.levels.maximum,
    maximumNodes:65536, heightBytes:64<<20,recordBytes:16<<20,maximumMemoryBytes:96<<20})})
  const calls = new Map()
  const pipeline = new FramePipeline({tasks,core,maximumCpuBytes:100<<20,transport:{fetch(url){
    const key = url.slice(1), [kind,level,...id] = key.split('/').map(Number)
    const row = records.get([kind,...id].join('/'))
    assert(row, 'Uncaptured key '+key)
    assert(!calls.has(key), 'Duplicate transport '+key)
    calls.set(key,{level,...row})
    return {promise:Promise.resolve({status:row.status,data:row.data,headers:{}}),abort(){}}
  }}})
  const source = pipeline.createSource(catalogue.sha256)
  // Only cache one exact DETAIL identity. In particular a plain v1 miss
  // proves nothing about descendants, siblings or a different dataset.
  for (const key of known) pipeline.setNegativeTerrain(source,key,false)
  let failure
  const nav = new TerrainNavigation({source,pipeline,recordUrl:row=>'/'+row.key,publish:async()=>{},
    onState:state=>{if(state.error) failure=state.error}})
  try {
    nav.setView(camera,2*Math.tan(verticalFov/2)*1.25/height,{meshBytes:16<<20,heightOperations:1,priorityUpdates:128})
    assert.equal(await nav.whenIdle(),'settled',failure?.message)
    const cut = nav.display.draws.map(d=>[d.level,...d.id,d.fragment,...d.anchor,d.minimum,d.maximum].join('/')).sort()
    assert(cut.length>0)
    const sample = await core.queryHeight(nav.display,longitude,latitude).promise
    assert(Number.isFinite(sample?.heightMeters))
    assert.equal(calls.size,pipeline.terrainHttp200+pipeline.terrainHttp404)
    return {calls,cut:digest(Buffer.from(cut.join('\n'))),draws:cut.length,height:sample.heightMeters,
      hits:pipeline.terrainNegativeHits,successes:pipeline.terrainHttp200}
  } finally {
    await nav.destroy(); await pipeline.destroy()
    assert.equal(pipeline.stats().cpuBytes,0)
    assert.equal(core.stats().jobs+core.stats().captures+tasks.stats().pendingTasks,0)
  }
}

async function sweep(name,viewport,views) {
  const runs = []
  for (const view of views) {
    const cold = await replay(view,viewport,[])
    const missing = [...cold.calls].filter(([,r])=>r.status===404&&r.level<=4).map(([k])=>k)
    assert(missing.every(k=>cold.calls.get(k).bytes>0), 'Shallow mask requires preserved 404 bodies')
    runs.push({view,cold,missing})
  }
  const total = {name,viewport,views:runs.length,viewsWithHits:0,cold:0,successes:0,
    missingByLevel:[0,0,0,0,0],uniqueMissing:new Set(runs.flatMap(r=>r.missing)).size,
    seededFromOtherViews:0,seededFromSameView:0}
  for (const run of runs) {
    const {view,cold,missing} = run
    async function compare(keys) {
      const mask = new Set(keys)
      const test = await replay(view,viewport,mask)
      for (const k of ['draws','cut','height','successes']) assert.equal(test[k],cold[k],k)
      assert.deepEqual([...test.calls.keys()].sort(),[...cold.calls.keys()].filter(k=>!mask.has(k)).sort())
      const avoided = missing.filter(k=>mask.has(k))
      assert.equal(test.hits,avoided.length)
      return test.calls.size
    }
    total.cold+=cold.calls.size; total.successes+=cold.successes
    if (missing.length) ++total.viewsWithHits
    for (const key of missing) ++total.missingByLevel[cold.calls.get(key).level]
    total.seededFromOtherViews+=await compare(runs.filter(v=>v!==run).flatMap(v=>v.missing))
    // Reusing the very same view's answers is an idealized upper bound.
    total.seededFromSameView+=await compare(missing)
  }
  return total
}

async function main() {
  const frontier = capture.terrainModelFrontierSupplement.views
  const overview = frontier.filter(v=>v[2]===20000000)
  assert.equal(overview.length,40)
  // These two selected ocean views deliberately exercise L3/L4 absences.
  // The fixtures do not cover all 40 closer views or a full desktop viewport.
  const ocean = frontier.filter(([x,y,r])=>r===6378000&&y===-45&&(x===45||x===90))
  assert.equal(ocean.length,2)
  const results = [
    await sweep('overview',[384,216],overview),
    await sweep('ocean-stress',[256,160],ocean),
    await sweep('Beijing',[640,360],[capture.prefetchViews[1],[116.5623,40.74863,9567,76.3,68.27680000002681]])
  ]
  assert(results[1].missingByLevel[4]>0)
  assert(results[2].cold>results[2].successes && results[2].cold===results[2].seededFromSameView)
  console.log(JSON.stringify({schema:'terra.shallow-availability.offline.v1',wasm:digest(wasm),
    fixture:pack.datasetSha256,terrainCssPixels:1.25,results},null,2))
}
main().catch(error=>{console.error(error);process.exitCode=1})
