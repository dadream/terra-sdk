'use strict'

const {TaskRunner} = require('../../../sdk/js/runtime/task_runner')
const {TerrainCoreExecutor} = require('./core_facade')
const {TerrainCoreWorkerEndpoint} = require('./core_worker_endpoint')
const {wireError} = require('./core_contract')

function installTerrainCoreWorker(scope, {createCore, taskOptions, facadeOptions, timers} = {}) {
  if (!scope || typeof scope.addEventListener !== 'function' || typeof scope.postMessage !== 'function' ||
      typeof scope.close !== 'function' || typeof createCore !== 'function') throw Error('Invalid terrain Worker bootstrap')
  let stopRequested = false, core = null, tasks = null, facade = null
  // A destroy can arrive while the module is loading asynchronously. Install
  // this listener before the first await so that early stop cannot disappear.
  const startup = event => { if (event.data && event.data.type === 'stop') stopRequested = true }
  scope.addEventListener('message', startup)
  const ready = (async () => {
    core = await createCore()
    tasks = new TaskRunner({nowMs: () => scope.performance.now(),
      setTimer: (callback, delay) => scope.setTimeout(callback, delay), clearTimer: handle => scope.clearTimeout(handle), ...timers,
      scheduleFrame() { throw Error('Numeric Worker cannot schedule a render frame') }, cancelFrame() {}}, taskOptions)
    facade = new TerrainCoreExecutor({...facadeOptions, core, tasks})
    const endpoint = new TerrainCoreWorkerEndpoint({facade, tasks, port: {
        postMessage: (message, transfers) => scope.postMessage(message, transfers), close: () => scope.close(),
        subscribe(callback) {
          const listener = event => callback(event.data)
          scope.addEventListener('message', listener); return () => scope.removeEventListener('message', listener)
        }
    }})
    core = tasks = facade = null // Endpoint owns the initialized execution environment.
    scope.removeEventListener('message', startup)
    // Endpoint.stop reports its own failure. Do not turn a failed numeric
    // shutdown into a successful startup-cleanup ACK in the catch below.
    if (stopRequested) endpoint.stop()
    return endpoint
  })()
  ready.catch(async error => {
    scope.removeEventListener('message', startup)
    let cleaned = false
    try {
      if (facade) await facade.destroy()
      else if (core) core.destroy()
      if (tasks) await tasks.destroy()
      core = facade = tasks = null; cleaned = true
    } catch (_) { /* A failed cleanup must not issue a stopped receipt. */ }
    try {
      scope.postMessage({type: 'failure', error: wireError(error)})
      if (cleaned) scope.postMessage({type: 'stopped', stats: {jobs: 0, captures: 0, closed: true, lastCoreStats: null}})
    } catch (_) { /* The host needs a native stop receipt or must quarantine. */ }
    scope.close()
  })
  return ready
}

module.exports = {installTerrainCoreWorker}
