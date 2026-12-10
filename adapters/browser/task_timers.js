'use strict'

// Nested zero-delay timers are clamped by the browser. Each continuation is
// already bounded by TaskRunner; post a cancellable host task between slices.
function createBrowserTaskTimers(scope) {
  const post = scope.scheduler && typeof scope.scheduler.postTask === 'function' &&
    typeof scope.AbortController === 'function'
  const report = error => { scope.setTimeout(() => { throw error }, 0) }
  return {
    setTimer(callback, delay, priority, cancellable = true) {
      if (delay > 0 || !post) return scope.setTimeout(callback, delay)
      if (!cancellable) return scope.scheduler.postTask(callback, {priority}).catch(report)
      const controller = new scope.AbortController()
      scope.scheduler.postTask(callback, {signal:controller.signal, priority}).catch(error => {
        if (!controller.signal.aborted) report(error)
      })
      return controller
    },
    clearTimer(handle) {
      if (handle && typeof handle.abort === 'function') handle.abort()
      else scope.clearTimeout(handle)
    }
  }
}
module.exports = {createBrowserTaskTimers}
