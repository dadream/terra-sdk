const {monotonicNow} = require('../../../../../sdk/js/diagnostics/timing')
const {TASK_WAIT} = require('./cooperative_task')

// A finite pipeline shares its host's deadline. Keep only the next stage,
// never a payload/callback snapshot: a resumed stage reads current ownership.
class CooperativeStages {
  constructor(count, now = monotonicNow) {
    if (!Number.isInteger(count) || count < 1) throw Error('Invalid cooperative stage count')
    this.count = count
    this.now = now
    this.cursor = 0
  }

  advance(deadline, visit) {
    let completed = 0
    while (completed < this.count && this.now() < deadline) {
      const result = visit(this.cursor, deadline)
      // A dependency owns its wake. A CPU continuation yields to another host
      // task at this same stage; neither can recursively retry in this slice.
      if (result === TASK_WAIT) return {pending: true, waiting: true}
      if (result === false) return {pending: true, waiting: false}
      this.cursor = (this.cursor + 1) % this.count
      ++completed
      // A completed phase can also own a delayed retry; resume its successor
      // so prerequisite receipt polling is not trapped behind that failure.
      if (result && result.waiting) return {pending: true, waiting: true}
    }
    return {pending: completed < this.count, waiting: false}
  }
}

module.exports = {CooperativeStages}
