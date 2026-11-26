'use strict'

// Intrusive priority heap. Cancellation removes the queued item immediately;
// no tombstones accumulate when a moving camera repeatedly replaces demand.
class RequestQueue {
  constructor() { this.rows = [] }
  get length() { return this.rows.length }
  peek() { return this.rows[0] }
  before(a, b) { return a.priority > b.priority || a.priority === b.priority && a.serial < b.serial }
  swap(a, b) {
    const row = this.rows[a]; this.rows[a] = this.rows[b]; this.rows[b] = row
    this.rows[a].queueIndex = a; row.queueIndex = b
  }
  update(row) {
    let index = row.queueIndex
    if (index < 0) return
    while (index > 0) {
      const parent = (index - 1) >> 1
      if (!this.before(this.rows[index], this.rows[parent])) break
      this.swap(index, parent); index = parent
    }
    for (;;) {
      const left = index * 2 + 1, right = left + 1
      let best = index
      if (left < this.rows.length && this.before(this.rows[left], this.rows[best])) best = left
      if (right < this.rows.length && this.before(this.rows[right], this.rows[best])) best = right
      if (best === index) break
      this.swap(index, best); index = best
    }
  }
  add(row) {
    if (row.queueIndex >= 0) throw Error('Request is already queued')
    row.queueIndex = this.rows.length; this.rows.push(row); this.update(row)
  }
  remove(row) {
    const index = row.queueIndex
    if (index < 0) return
    const last = this.rows.pop(); row.queueIndex = -1
    if (last !== row) { this.rows[index] = last; last.queueIndex = index; this.update(last) }
  }
}
module.exports = {RequestQueue}
