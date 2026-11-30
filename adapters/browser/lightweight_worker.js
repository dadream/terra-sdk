'use strict'

const {createBrowserTaskTimers} = require('./task_timers')
const {installTerrainCoreWorker} = require('../wasm/lightweight/core_worker_bootstrap')
const {instantiate} = require('../wasm/lightweight/terra_abi')
const {createBrowserTransport} = require('./transport')

const maximumWasmBytes = 180 * 1024
async function loadTerrainWasm(transport, url) {
  const result = await transport.fetch(url, {maxBytes: maximumWasmBytes}).promise
  if (result.status !== 200) throw Error('Terrain Wasm returned HTTP ' + result.status)
  return result.data
}
function install(scope) {
  let config, url, resolve
  const setup = new Promise(done => { resolve = done })
  const start = event => {
    const message = event.data
    if (!message || !['initialize', 'stop'].includes(message.type)) return
    scope.removeEventListener('message', start)
    config = message.config; url = message.url; resolve()
  }
  scope.addEventListener('message', start)
  installTerrainCoreWorker(scope, {timers:createBrowserTaskTimers(scope), taskOptions:{maximumSteps:512}, async createCore() {
    await setup
    if (!config || typeof url !== 'string') throw Error('Numeric worker initialization was cancelled')
    return instantiate(await loadTerrainWasm(createBrowserTransport(scope), url), config)
  }}).catch(() => {})
}
module.exports = {install, loadTerrainWasm}
