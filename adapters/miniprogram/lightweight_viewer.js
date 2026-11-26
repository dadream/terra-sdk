'use strict'

const api = require('../../sdk/js/api/viewer_api')
const {LightweightViewerRuntime} = require('../../sdk/js/runtime/lightweight_viewer')
const {viewerRequestTransport, viewerManifest} = require('../../sdk/js/transport/viewer_request')
const {TerrainCoreFacade} = require('../wasm/lightweight/core_facade')
const {instantiate} = require('../wasm/lightweight/terra_abi')
const {viewerRenderHAL} = require('../webgl/viewer_render_hal')
const {createMiniProgramTransport} = require('./transport')
const {createMiniProgramImageDecoder} = require('./image_decode')
const {createMiniProgramTaskRunner} = require('./task_runner')
const {requestWithWx} = require('./wx_request')

function createRuntime(options) {
  const host = options.platform || wx, canvas = options.canvas
  const request = options.request || requestWithWx, http = createMiniProgramTransport(host)
  return LightweightViewerRuntime.create(options, {profile: 'mini', transport: options.request ? viewerRequestTransport(request) : http,
    imageTransport: http, manifest: url => viewerManifest(request, url), createTasks: () => createMiniProgramTaskRunner(canvas, host),
    createDecoder: () => createMiniProgramImageDecoder(canvas, host, {maximumConcurrent: 1}),
    createRenderer: tasks => viewerRenderHAL(canvas, tasks, options),
    async createCore(config, tasks) {
      const engine = options.webAssembly || (typeof WXWebAssembly !== 'undefined' && WXWebAssembly)
      const raw = await instantiate(options.wasmPath || 'wasm/terra_sdk.wasm', config, {webAssembly: engine})
      try { return new TerrainCoreFacade({core: raw, tasks}) } catch (error) { raw.destroy(); throw error }
    }
  })
}
class TerraViewer extends api.TerraViewer {
  static create(options) { return super.create({...options, createRuntime}) }
}
module.exports = {...api, TerraViewer}
