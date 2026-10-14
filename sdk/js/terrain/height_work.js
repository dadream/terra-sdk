const {invariant} = require('../core/terra_globe_common')

// A zero-credit step selects/discovers work. Each subsequent slice is funded
// separately; its actual receipt settles the grant before the next admission.
async function runHeightWork(step, budget, discard, yieldWork) {
  let result, complete = false, failure
  try {
    result = await step(0)
    while (result && result.heightPending) {
      const bytes = result.heightWorkBytes
      invariant(Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= 32 * 1024 * 1024,
        'Invalid native height production quote')
      if (yieldWork) await yieldWork()
      result = bytes ? await budget.tryRun(bytes, step) : await step(0)
    }
    complete = true
    return result
  } catch (error) {
    failure = error
    if (error.status === 9 && result) error.requests = result.requests || error.requests
    throw error
  } finally {
    if (!complete) await discard()
    if (failure && failure.status === 9) failure.capacityRevision = budget.ledger.availabilityRevision
  }
}

module.exports = {runHeightWork}
