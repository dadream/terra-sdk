'use strict'

const api = require('../../sdk/js/api/viewer_api')
const {validateAfterDraw} = require('./fenced_validation')
const {LightweightViewerRuntime} = require('../../sdk/js/runtime/lightweight_viewer')
const {viewerRequestTransport, viewerManifest} = require('../../sdk/js/transport/viewer_request')
const {TerrainCoreFacade} = require('../wasm/lightweight/core_facade')
const {TerrainDirectGeometryFacade} = require('../wasm/lightweight/direct_geometry_facade')
const {TerrainCoreWorkerFacade} = require('../wasm/lightweight/core_worker_facade')
const {instantiate} = require('../wasm/lightweight/terra_abi')
const {viewerRenderHAL} = require('../webgl/viewer_render_hal')
const {createBrowserTaskRunner} = require('./task_runner')
const {createBrowserTransport} = require('./transport')
const {createBrowserImageDecoder, browserDecodeConcurrency} = require('./image_decode')
const {browserRequest} = require('./browser_request')
const {createRecordReader} = require('./terrain_record_reader')
const {bindInteraction} = require('./interaction')
const {measureImagery,composeImagery} = require('../webgl/visible_imagery_demand')

const idleUploadGroup = Object.freeze({maximumEntries:2048, delayMs:250, interactive:false})
const interactiveUploadGroup = Object.freeze({maximumEntries:32, delayMs:16, interactive:true})

async function createRuntime(options) {
  const canvas = options.canvas, view = canvas && canvas.ownerDocument && canvas.ownerDocument.defaultView
  if (!view) throw Error('Web viewer requires a canvas and its owning window')
  const http = createBrowserTransport(view), request = options.request || browserRequest
  const imagePlatform = options.fetchTextures ? {fetch: options.fetchTextures, AbortController: view.AbortController,
    setTimeout: view.setTimeout.bind(view), clearTimeout: view.clearTimeout.bind(view)} : view
  const wasmUrl = new view.URL(options.wasmUrl || 'terra_sdk.wasm', canvas.ownerDocument.baseURI).href
  const profile = view.matchMedia && view.matchMedia('(pointer: coarse)').matches ? 'mobile' : 'desktop'
  const effectiveProfile = options.profile || profile
  const desktop = effectiveProfile === 'desktop'
  const maximumConcurrentDecodes = browserDecodeConcurrency(effectiveProfile)
  const worker = options.workerUrl && (options.workerFactory || view.Worker)
  return LightweightViewerRuntime.create(options, {
    createRecordReader,
    profile,
    reportError: typeof view.reportError === 'function' ? error => view.reportError(error) : undefined,
    transport: options.request ? viewerRequestTransport(request) :
      desktop ? createBrowserTransport(view, {shareDeadlines: true}) : http,
    imageTransport: createBrowserTransport(imagePlatform),
    manifest: url => viewerManifest(request, url),
    createTasks: () => createBrowserTaskRunner(canvas, {frameWorkBudgetMs:desktop ? (worker ? 8 : 12) : undefined,
      idleWorkBudgetMs: desktop && worker ? 5 : undefined, landingCredit: desktop}),
    createDecoder: () => createBrowserImageDecoder(view, {maximumConcurrent: maximumConcurrentDecodes}),
    createRenderer: tasks => {
      const hal = viewerRenderHAL(canvas, tasks, options)
      if (hal.webgl2 && desktop) {
        hal.validateAfterFence = (check, version, epoch, interruptedGroup, quietGroup) =>
          validateAfterDraw(tasks, hal, check, version, epoch, interruptedGroup, quietGroup)
        hal.uploadGrouping = {
          select: () => tasks.landingPreparation || !tasks.workPriority && !tasks.isPreviewActive() ?
            idleUploadGroup : interactiveUploadGroup,
          schedule: (callback, delayMs) => tasks.platform.setTimer(callback, delayMs),
          cancel: handle => tasks.platform.clearTimer(handle)
        }
      }
      // Child-atlas preparation is a desktop capability. Small pressure
      // profiles use the same geographic cut with ordinary source leaves,
      // and report a real anchor limit rather than borrow desktop credit.
      if (desktop&&typeof OffscreenCanvas==='function') hal.composeImagery=composeImagery
      if (hal.webgl2) hal.measureImagery = measureImagery
      return hal
    },
    async createCore(config, tasks) {
      if (options.workerUrl && (options.workerFactory || view.Worker)) {
        const worker = options.workerFactory ? options.workerFactory(options.workerUrl) : new view.Worker(options.workerUrl)
        let facade
        try {
          const regularLayouts = desktop && options.maximumResourceBytes === undefined && config.radius > 0 && config.dimension === 64
          const packedCaptures = desktop && config.radius > 0 && options.maximumResourceBytes === undefined
          facade = new TerrainCoreWorkerFacade({worker, tasks, regularLayouts, packedCaptures})
          worker.postMessage({type: 'initialize', url: wasmUrl, config})
          await facade.ready; return facade
        } catch (error) {
          try { if (facade) await facade.destroy(); else worker.terminate() } catch (cleanup) { error.cleanupError = cleanup }
          throw error
        }
      }
      const r = await http.fetch(wasmUrl, {maxBytes: 180 * 1024}).promise
      if (r.status !== 200) throw Error('Terrain Wasm returned HTTP ' + r.status)
      const raw = await instantiate(r.data, config, {webAssembly: view.WebAssembly})
      const Facade = desktop && config.radius > 0 ? TerrainDirectGeometryFacade : TerrainCoreFacade
      try { return new Facade({tasks, core: raw, maximumLodStepMs: Math.min(1, tasks.maximumSliceMs / 2)}) } catch (error) { raw.destroy(); throw error }
    }
  })
}
class TerraViewer extends api.TerraViewer {
  static create(options) { return super.create({...options, createRuntime}) }
}
module.exports = {...api, TerraViewer, bindInteraction}
