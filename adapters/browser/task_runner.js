'use strict'

const {TaskRunner} = require('../../sdk/js/runtime/task_runner')

const {createBrowserTaskTimers} = require('./task_timers')

function createBrowserTaskRunner(canvas, options = {}) {
  const view = canvas && canvas.ownerDocument && canvas.ownerDocument.defaultView
  if (!view || !view.performance || typeof view.performance.now !== 'function' ||
      typeof view.requestAnimationFrame !== 'function' || typeof view.cancelAnimationFrame !== 'function' ||
      typeof view.setTimeout !== 'function' || typeof view.clearTimeout !== 'function')
    throw Error('Browser TaskRunner requires the canvas owning window and its clock')
  // Keep native receivers in their owning realm, including iframe canvases.
  return new TaskRunner({
    nowMs: () => view.performance.now(),
    scheduleFrame: callback => view.requestAnimationFrame(callback),
    cancelFrame: handle => view.cancelAnimationFrame(handle),
    ...createBrowserTaskTimers(view)
  }, {maximumSteps:512, ...options})
}

module.exports = {createBrowserTaskRunner}
