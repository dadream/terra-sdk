'use strict'

// Real Wasm, navigation and residency. The platform records all image and
// GPU ownership locally, including transfers cancelled during source changes.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {Blob} = require('node:buffer')
const {TerraViewer, createTmsImagerySource, createXyzImagerySource} = require('../../sdk/js/api/viewer_api')
const {LightweightViewerRuntime, modelManifest} = require('../../sdk/js/runtime/lightweight_viewer')
const {TaskRunner} = require('../../sdk/js/runtime/task_runner')
const {TerrainCoreFacade} = require('../../adapters/wasm/lightweight/core_facade')
const {instantiate} = require('../../adapters/wasm/lightweight/terra_abi')
const {createBrowserImageDecoder} = require('../../adapters/browser/image_decode')
const {bindAttribution} = require('../../adapters/browser/attribution')
const {manifest} = require('../../testdata/benchmarks/taian-interaction/records.json')
const catalogue = require('../../testdata/miniprogram/navigation_terrain/terrain-records.json')
const bytes = fs.readFileSync('testdata/miniprogram/navigation_terrain/terrain-records.bin')
const records = new Map(catalogue.records.filter(r => r.status === 200).map(r => [r.key.join('/'),r]))
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAQAAAAEAAQAAAAB0CZXLAAAAH0lEQVR4nO3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAvg0hAAAB8Wch7gAAAABJRU5ErkJggg==','base64')
const reply = (data,status=200,headers={}) => ({promise:Promise.resolve({status,data,headers}),supportsPhysicalAbort:false,abort(){}})
const geodetic = createTmsImagerySource({id:'geo',attribution:'Land survey',url:'/geo/{z}/{x}/{y}',texture:{maximum_level:1}})
const mercator = createXyzImagerySource({id:'xyz',attribution:'Survey',url:'/xyz/{z}/{x}/{y}',maximumLevel:2})
const origin = 'https://terrain.invalid'

function platformForTest(wasm) {
  const handles = new Set()
  const counts = {terrain:0,images:0,decoders:0,decoded:0,disposed:0,textureUploads:0,aborted:0}
  const renderer = {
    webgl2:true, maximumTextureSize:4096, setViewport(){},
    stats:() => ({epoch:1,resources:handles.size,completions:0}),
    canUpload:() => true, canRetire:() => true, poll(){}, finishPending(){},
    needsBlockingCompletion:() => false, hasPollableCompletion:() => false,
    onContextChange:() => () => {},
    uploadBatch(items) {
      const batch = items.map(({kind}) => {
        const handle = {kind}
        handles.add(handle)
        if (kind === 'texture') ++counts.textureUploads
        return handle
      })
      return {accepted:true,handles:batch,completion:Promise.resolve({epoch:1,reason:'fence'})}
    },
    retire(batch) {
      for (const handle of batch) assert(handles.delete(handle))
      return Promise.resolve({epoch:1,reason:'fence'})
    },
    drawBatch(frame) {
      for (const draw of frame.draws) {
        assert(handles.has(draw.positions) && handles.has(draw.indices))
        if (draw.terrainOnly) assert(draw.shaded && !draw.bindings && !draw.subtiles && !draw.mercator)
        else for (const b of draw.bindings) assert(handles.has(b.texture))
      }
      return true
    },
    destroy() { assert.equal(handles.size,0) }
  }
  return {counts,profile:'desktop',createRenderer:() => renderer,
    createTasks:() => new TaskRunner({nowMs:() => performance.now(),setTimer:setTimeout,clearTimer:clearTimeout,
      scheduleFrame:setImmediate,cancelFrame:clearImmediate}),
    createCore:async (options,tasks) => new TerrainCoreFacade({tasks,core:await instantiate(wasm,options)}),
    createDecoder() {
      ++counts.decoders
      return createBrowserImageDecoder({Blob,async createImageBitmap(){
        ++counts.decoded
        return {width:256,height:256,close(){++counts.disposed}}
      }})
    },
    transport:{fetch(url){
      ++counts.terrain
      const fields = url.split('/'), kind = fields.at(-4) === 'roots' ? 1 : 2
      assert(url.startsWith(origin + '/terra/v1/datasets/globe/'))
      const row = records.get([kind,...fields.slice(-3)].join('/'))
      if (row) return reply(bytes.subarray(row.offset,row.offset+row.bytes))
      assert.equal(kind,2)
      return reply(Buffer.from('{"error":{"code":"patch_not_found"}}'),404,{'x-terra-no-descendants':'1'})
    }},
    imageTransport:{fetch(url) {
      ++counts.images
      if (!url.startsWith('/slow/')) return reply(png)
      let reject
      const promise = new Promise((resolve,fail) => {reject=fail})
      return {promise,supportsPhysicalAbort:true,abort(){
        ++counts.aborted
        reject(Object.assign(Error('Cancelled'),{name:'AbortError'}))
      }}
    }}}
}

async function until(viewer, predicate) {
  const end = performance.now() + 12000
  for (;;) {
    const status = viewer.getStatus()
    if (status.error || performance.now() > end) assert.fail(JSON.stringify(status))
    if (predicate(status)) return status
    await new Promise(resolve => setTimeout(resolve,4))
  }
}

async function exercise(wasm,reference) {
  const platform = platformForTest(wasm), {counts} = platform
  const viewer = await TerraViewer.create({mode:'globe',imagery:false,canvas:{},serviceOrigin:origin,
    ...(reference ? {terrain:false} : {manifest:{...manifest,textures:[]}}),
    viewport:{width:192,height:128,devicePixelRatio:1},
    createRuntime:options => LightweightViewerRuntime.create(options,platform)})
  const scene = viewer.runtime.scene, pipeline = scene.pipeline
  const label = {textContent:'host'}
  const unbind = bindAttribution(viewer,{attributionContainer:label})
  const settle = id => until(viewer,s => s.imageryId === id && s.scene.settled)
  async function terrainOnly() {
    const state = await settle('none')
    assert(state.scene.ready && state.scene.terrain.targetMet && state.scene.imagery.targetMet)
    assert.equal(state.renderer.mode,'terrain')
    assert.equal(state.scene.imagery.errorPixels,0)
    assert.deepEqual(state.imageryAttributions,[])
    assert.equal(label.textContent,'')
    assert.deepEqual([state.renderer.textures.active,state.renderer.textures.queued],[0,0])
    assert(pipeline.displayedCut.spec.terrainOnly && !scene.imageryWork)
    assert.equal(viewer.diagnostics.snapshot().imagery.resident,0)
    await until(viewer,() => !pipeline.gpuTextureBytes && !pipeline.poolTextureByHandle.size)
  }
  try {
    await terrainOnly()
    assert.equal(counts.decoders + counts.images + counts.decoded + counts.textureUploads,0)
    assert.equal(counts.terrain === 0,reference)
    if (reference) return
    const initial = viewer.runtime.renderedSurfaceRevision
    viewer.camera.zoomBy(.8)
    await terrainOnly()
    assert(viewer.runtime.renderedSurfaceRevision > initial)
    for (const source of [geodetic,mercator]) {
      viewer.imagery.setSource(source)
      assert.equal(viewer.getStatus().requestedImageryId,source.id)
      const current = await settle(source.id)
      assert.equal(current.imageryAttribution,source.attribution)
      assert.equal(label.textContent,source.attribution)
      assert(pipeline.gpuTextureBytes && counts.decoded && counts.textureUploads)
      viewer.setImagerySource(false)
      assert.equal(viewer.getStatus().requestedImageryId,'none')
      assert.equal(viewer.getStatus().imageryId,source.id)
      assert.equal(viewer.getStatus().imageryAttribution,source.attribution)
      await terrainOnly()
    }
    const before = counts.images
    viewer.imagery.setSource({...geodetic,resolveTile:tile => '/slow/'+tile.column})
    await until(viewer,() => counts.images > before)
    viewer.imagery.setSource(false)
    await terrainOnly()
    assert(counts.aborted)
    const version = scene.navigation.version
    viewer.imagery.setSource(false)
    assert.equal(scene.navigation.version,version)
    const prior = {...counts}
    viewer.pause()
    viewer.resume()
    viewer.camera.setTilt(15)
    await terrainOnly()
    for (const key of ['images','decoded','textureUploads']) assert.equal(counts[key],prior[key])
    assert.equal(counts.decoders,1)
  } finally {
    unbind()
    await viewer.destroy()
    assert.equal(label.textContent,'host')
    assert.equal(counts.decoded,counts.disposed)
    const state = pipeline.stats()
    assert.equal(state.cpuBytes + state.gpuBytes,0)
  }
}

async function main() {
  const wasm = fs.readFileSync(process.argv[2])
  assert.equal(modelManifest(manifest,{mode:'globe'}).texture.id,manifest.textures[0].id)
  assert.throws(() => modelManifest(manifest,{mode:'planar',imagery:false}),/globe mode/)
  assert.throws(() => modelManifest({...manifest,textures:[]},{mode:'globe'}),/texture descriptor/)
  await exercise(wasm,false)
  await exercise(wasm,true)
  console.log('Terrain-only globe, zero tile work, attribution, source handoff, abort, terrain and destroy verified')
}

main().catch(error => {console.error(error);process.exitCode=1})
