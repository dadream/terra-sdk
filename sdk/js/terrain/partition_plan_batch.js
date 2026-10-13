const {CooperativeTask} = require('../runtime/cooperative_task')

// One bounded lane across many small cost tasks. Only the current row owns
// scratch/model input; each slice drains scalar costs without a host round trip
// to start the next mesh. Cancellation closes the active child before returning.
class PartitionPlanBatch {
  constructor(rows, create) {
    this.completed = []
    this.work = new CooperativeTask(this.steps(rows, create), 64)
  }

  *steps(rows, create) {
    for (const row of rows) {
      const input = create(row)
      try {
        input.task.maximumSteps = 1
        let result
        do {
          result = input.task.step()
          if (!result.done) yield
        } while (!result.done)
        this.completed.push({resourceId: row.draw.resourceId, source: input.source, prices: result.value})
      } finally {
        try { input.task.cancel() } finally { input.release() }
      }
      yield
    }
  }

  step() {
    const result = this.work.step()
    return {done: result.done, value: {rows: this.completed.splice(0)}}
  }

  cancel() { this.cancelled = true; this.work.cancel(); this.completed.length = 0 }

  async run(onRows, yieldWork = () => new Promise(resolve => setTimeout(resolve, 0))) {
    try {
      for (;;) {
        if (this.cancelled) return null
        const result = this.step()
        if (onRows(result.value.rows) === false) return null
        if (result.done) return true
        await yieldWork()
      }
    } finally { this.cancel() }
  }
}

module.exports = {PartitionPlanBatch}
