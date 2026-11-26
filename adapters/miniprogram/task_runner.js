'use strict'

const {TaskRunner} = require('../../sdk/js/runtime/task_runner')

function createMiniProgramTaskRunner(canvas, host, options = {}) {
  if (!canvas || typeof canvas.requestAnimationFrame !== 'function' || typeof canvas.cancelAnimationFrame !== 'function')
    throw Error('Mini Program TaskRunner requires the canvas frame clock')
  const api = host || (typeof wx === 'undefined' ? null : wx)
  const clock = api && typeof api.getPerformance === 'function' ? api.getPerformance() :
    (typeof performance === 'undefined' ? null : performance)
  // A coarse host clock is supported by TaskRunner's monotonic clamp and
  // mandatory step-count ceiling. No Worker or DOM capability is required.
  return new TaskRunner({
    nowMs: clock && typeof clock.now === 'function' ? () => clock.now() : () => Date.now(),
    scheduleFrame: callback => canvas.requestAnimationFrame(callback),
    cancelFrame: handle => canvas.cancelAnimationFrame(handle),
    setTimer: (callback, delay) => setTimeout(callback, delay),
    clearTimer: handle => clearTimeout(handle)
  }, options)
}

module.exports = {createMiniProgramTaskRunner}
