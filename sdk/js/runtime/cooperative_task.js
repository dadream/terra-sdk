// Resumable CPU work owns its iterator until completion/cancellation. A slice
// returns to its scheduler; yielding to the host alone is not task fairness.
class CooperativeTask {
  constructor(iterator, maximumSteps = 8) {
    this.maximumSteps = maximumSteps
    this.iterator = iterator
    this.done = false
    this.value = null
  }

  step() {
    if (this.done) return {done: true, value: this.value}
    const started = Date.now()
    try {
      let result, steps = 0
      do {
        result = this.iterator.next()
        ++steps
      } while (!result.done && steps < this.maximumSteps && Date.now() - started < 4)
      if (result.done) {
        this.done = true
        this.value = result.value
        this.iterator = null
      }
      return {done: this.done, value: this.value}
    } catch (error) { this.cancel(); throw error }
  }

  cancel() {
    const iterator = this.iterator
    this.iterator = null
    this.done = true
    this.value = null
    if (iterator) iterator.return()
  }

  async run(yieldWork) {
    try {
      for (;;) {
        const result = this.step()
        if (result.done) return result.value
        if (yieldWork) await yieldWork()
        else await new Promise(resolve => setTimeout(resolve, 0))
      }
    } finally { if (!this.done) this.cancel() }
  }
}

module.exports = { CooperativeTask }
