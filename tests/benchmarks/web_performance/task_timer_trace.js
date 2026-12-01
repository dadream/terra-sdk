'use strict'

function traceTaskTimers(platform, records, phase, now) {
  const setTimer = platform.setTimer
  platform.setTimer = function (callback, delay, ...options) {
    if (delay > 0) return setTimer.call(this, callback, delay, ...options)
    const queued = now()
    return setTimer.call(this, function (...args) {
      records.push({phase:phase(), wait:now()-queued, priority:options[0] || null})
      return callback.apply(this, args)
    }, delay, ...options)
  }
}

if (typeof module !== 'undefined') module.exports = {traceTaskTimers}
