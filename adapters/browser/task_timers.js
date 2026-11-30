'use strict'

// Nested zero-delay timers are clamped by the browser. Each continuation is
// already bounded by TaskRunner; post a cancellable host task between slices.
function createBrowserTaskTimers(scope) {
  const post = scope.scheduler && typeof scope.scheduler.postTask === 'function' &&
    typeof scope.AbortController === 'function'
  return {
    setTimer(callback, delay) {
      if (delay > 0 || !post) return scope.setTimeout(callback, delay)
      const controller = new scope.AbortController()
      scope.scheduler.postTask(callback, {signal:controller.signal}).catch(error => {
        if (!controller.signal.aborted) scope.setTimeout(() => { throw error }, 0)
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
