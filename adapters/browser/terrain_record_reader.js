'use strict'

// Download the next ordered pair while its predecessor changes the native
// revision. Both pairs reserve their own response and continuation credit.
function createRecordReader(navigation, work, queue, loading, finalPair) {
  const pipeline = navigation.pipeline
  if (pipeline.maximumConcurrentRequests < 4 || pipeline.maximumCoreJobs < 2) return null
  let next = navigation.takePair(queue), prepared = null
  function cancel() {
    if (!prepared) return
    work.handles.delete(prepared)
    prepared.cancel()
    prepared = null
  }
  return {
    take: () => next,
    cancel,
    async exchange(rows) {
      const pending = navigation.exchange(work, queue.length ? loading : finalPair, rows, prepared, cancel)
      prepared = null
      next = navigation.takePair(queue)
      if (next.length && pipeline.coreEntries.size < pipeline.maximumCoreJobs) {
        try {
          prepared = navigation.inputJob(queue.length ? loading : finalPair, next, true)
          work.handles.add(prepared)
          prepared.promise.catch(() => {}) // The ordered consumer observes the error when it takes this pair.
        } catch (error) {
          if (error.code !== 'core_capacity' && error.code !== 'input_capacity') {
            await pending
            throw error
          }
        }
      }
      return pending
    }
  }
}
module.exports = {createRecordReader}
