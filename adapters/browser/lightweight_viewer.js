'use strict'

const api = require('../../sdk/js/api/viewer_api')
const {LightweightViewerRuntime} = require('../../sdk/js/runtime/lightweight_viewer')
const {viewerRequestTransport, viewerManifest} = require('../../sdk/js/transport/viewer_request')
const {TerrainCoreFacade} = require('../wasm/lightweight/core_facade')
const {TerrainCoreWorkerFacade} = require('../wasm/lightweight/core_worker_facade')
const {instantiate} = require('../wasm/lightweight/terra_abi')
const {viewerRenderHAL} = require('../webgl/viewer_render_hal')
const {createBrowserTaskRunner} = require('./task_runner')
const {createBrowserTransport} = require('./transport')
const {createBrowserImageDecoder} = require('./image_decode')
const {browserRequest} = require('./browser_request')
const {bindInteraction} = require('./interaction')

async function createRuntime(options) {
  const canvas = options.canvas, view = canvas && canvas.ownerDocument && canvas.ownerDocument.defaultView
  if (!view) throw Error('Web viewer requires a canvas and its owning window')
  const http = createBrowserTransport(view), request = options.request || browserRequest
  const imagePlatform = options.fetchTextures ? {fetch: options.fetchTextures, AbortController: view.AbortController,
    setTimeout: view.setTimeout.bind(view), clearTimeout: view.clearTimeout.bind(view)} : view
  const wasmUrl = new view.URL(options.wasmUrl || 'terra_sdk.wasm', canvas.ownerDocument.baseURI).href
  return LightweightViewerRuntime.create(options, {
    profile: view.matchMedia && view.matchMedia('(pointer: coarse)').matches ? 'mobile' : 'desktop',
    transport: options.request ? viewerRequestTransport(request) : http, imageTransport: createBrowserTransport(imagePlatform),
    manifest: url => viewerManifest(request, url), createTasks: () => createBrowserTaskRunner(canvas),
    createDecoder: () => createBrowserImageDecoder(view),
    createRenderer: tasks => viewerRenderHAL(canvas, tasks, options),
    async createCore(config, tasks) {
      if (options.workerUrl && (options.workerFactory || view.Worker)) {
        const worker = options.workerFactory ? options.workerFactory(options.workerUrl) : new view.Worker(options.workerUrl)
        let facade
        try {
          facade = new TerrainCoreWorkerFacade({worker, tasks})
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
      try { return new TerrainCoreFacade({tasks, core: raw}) } catch (error) { raw.destroy(); throw error }
    }
  })
}
class TerraViewer extends api.TerraViewer {
  static create(options) { return super.create({...options, createRuntime}) }
}
module.exports = {...api, TerraViewer, bindInteraction}
