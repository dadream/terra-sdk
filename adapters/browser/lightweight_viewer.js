'use strict'

const api = require('../../sdk/js/api/viewer_api')
const {validateAfterDraw} = require('./fenced_validation')
const {LightweightViewerRuntime} = require('../../sdk/js/runtime/lightweight_viewer')
const {viewerRequestTransport, viewerManifest} = require('../../sdk/js/transport/viewer_request')
const {TerrainCoreFacade} = require('../wasm/lightweight/core_facade')
const {TerrainCoreWorkerFacade} = require('../wasm/lightweight/core_worker_facade')
const {instantiateViewer} = require('../wasm/lightweight/terra_abi')
const {viewerRenderHAL} = require('../webgl/viewer_render_hal')
const {createBrowserTaskRunner} = require('./task_runner')
const {createBrowserTransport, loadTerrainWasm} = require('./transport')
const {createBrowserImageDecoder, browserDecodeConcurrency} = require('./image_decode')
const {browserRequest} = require('./browser_request')
const {bindInteraction} = require('./interaction')
const {bindAttribution} = require('./attribution')
const {measureImagery} = require('../webgl/visible_imagery_demand')

const idleUploadGroup = Object.freeze({maximumEntries:2048, delayMs:250, textureDelayMs:48, interactive:false})
const interactiveUploadGroup = Object.freeze({maximumEntries:32, delayMs:16, interactive:true})

async function createRuntime(options) {
  const canvas = options.canvas, view = canvas && canvas.ownerDocument && canvas.ownerDocument.defaultView
  if (!view) throw Error('Web viewer requires a canvas and its owning window')
  const cacheMode = options.cacheMode
  const http = createBrowserTransport(view, {cacheMode}), request = options.request || browserRequest
  const imagePlatform = options.fetchTextures ? {fetch: options.fetchTextures, AbortController: view.AbortController,
    setTimeout: view.setTimeout.bind(view), clearTimeout: view.clearTimeout.bind(view)} : view
  const wasmUrl = new view.URL(options.wasmUrl || 'terra_sdk.wasm', canvas.ownerDocument.baseURI).href
  const profile = view.matchMedia && view.matchMedia('(pointer: coarse)').matches ? 'mobile' : 'desktop'
  const effectiveProfile = options.profile || profile
  const desktop = effectiveProfile === 'desktop'
  const imageTransport = createBrowserTransport(imagePlatform, {cacheMode})
  // A desktop host can decorate its own transport after all option overrides.
  if (desktop) options.configureImageTransport?.(imageTransport, imagePlatform, view.location?.origin, options)
  const maximumConcurrentDecodes = browserDecodeConcurrency(effectiveProfile)
  const worker = options.workerUrl && (options.workerFactory || view.Worker)
  let rawManifest = options.manifest || options.dataset || null
  return LightweightViewerRuntime.create(options, {
    profile,
    reportError: typeof view.reportError === 'function' ? error => view.reportError(error) : undefined,
    transport: options.request ? viewerRequestTransport(request) :
      desktop ? createBrowserTransport(view, {shareDeadlines: true, cacheMode}) : http,
    imageTransport,
    manifest: async url => { rawManifest = await viewerManifest(request, url); return rawManifest },
    createTasks: () => createBrowserTaskRunner(canvas, {frameWorkBudgetMs:desktop ? (worker ? 8 : 12) : undefined,
      idleWorkBudgetMs: desktop && worker ? 5 : undefined}),
    createDecoder: () => createBrowserImageDecoder(view, {maximumConcurrent: maximumConcurrentDecodes}),
    createRenderer: tasks => {
      const hal = viewerRenderHAL(canvas, tasks, options)
      if (hal.webgl2 && desktop) {
        hal.validateAfterFence = (check, version, epoch, interruptedGroup, quietGroup) =>
          validateAfterDraw(tasks, hal, check, version, epoch, interruptedGroup, quietGroup)
        hal.uploadGrouping = {
          select: () => !tasks.workPriority && !tasks.isPreviewActive() ?
            idleUploadGroup : interactiveUploadGroup,
          schedule: (callback, delayMs) => tasks.platform.setTimer(callback, delayMs),
          cancel: handle => tasks.platform.clearTimer(handle)
        }
      }
      if (hal.webgl2) hal.measureImagery = measureImagery
      return hal
    },
    async createCore(config, tasks) {
      const avail = rawManifest && rawManifest.availability
      const availMax = avail && (Number.isInteger(avail.data_max_level) ? avail.data_max_level :
        Number.isInteger(avail.max_data_level) ? avail.max_data_level : undefined)
      let maxLevel = config.maximumDataLevel
      if (availMax !== undefined) maxLevel = maxLevel === undefined ? availMax : Math.min(maxLevel, availMax)
      if (options.terrainDataMaxLevel !== undefined)
        maxLevel = maxLevel === undefined ? options.terrainDataMaxLevel : Math.min(maxLevel, options.terrainDataMaxLevel)
      const coreConfig = maxLevel === config.maximumDataLevel ? config : {...config, maximumDataLevel: maxLevel}
      if (options.workerUrl && (options.workerFactory || view.Worker)) {
        const worker = options.workerFactory ? options.workerFactory(options.workerUrl) : new view.Worker(options.workerUrl)
        let facade
        try {
          const regularLayouts = desktop && options.maximumResourceBytes === undefined && coreConfig.radius > 0 && coreConfig.dimension === 64
          const packedCaptures = desktop && coreConfig.radius > 0 && options.maximumResourceBytes === undefined
          facade = new TerrainCoreWorkerFacade({worker, tasks, regularLayouts, packedCaptures})
          worker.postMessage({type: 'initialize', url: wasmUrl, config: coreConfig})
          await facade.ready; return facade
        } catch (error) {
          try { if (facade) await facade.destroy(); else worker.terminate() } catch (cleanup) { error.cleanupError = cleanup }
          throw error
        }
      }
      const bytes = await loadTerrainWasm(http, wasmUrl)
      // A 64-cell desktop globe typically grows to 31 MiB during the first
      // cut. Reserve the first working set before starting the geometry jobs.
      if (desktop && coreConfig.radius > 0 && coreConfig.dimension === 64 && coreConfig.maximumMemoryBytes >= 32 * 1048576)
        coreConfig.initialMemoryBytes = 32 * 1048576
      const raw = await instantiateViewer(bytes, coreConfig, {webAssembly: view.WebAssembly})
      // LOD checks its deadline between edits. Reserve headroom for the
      // last height reconstruction and for packing the result on Direct.
      try { return new TerrainCoreFacade({tasks, core: raw, maximumLodStepMs: Math.min(desktop ? .6 : 1, tasks.maximumSliceMs / 2)}) } catch (error) { raw.destroy(); throw error }
    }
  })
}
class TerraViewer extends api.TerraViewer {
  static create(options) { return super.create({...options, createRuntime}) }
  constructor(runtime, options) {
    super(runtime, options)
    this.removeAttribution = bindAttribution(this, options)
  }
  destroy() {
    if (!this.destroyed) this.removeAttribution?.()
    return super.destroy()
  }
}
module.exports = {...api, TerraViewer, bindInteraction}
