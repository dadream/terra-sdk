const {invariant} = require('../core/terra_globe_common')
const {ResourceWaitQueue} = require('./resource_wait_queue')

// One credit per synchronous native production/RPC. Cancellation is not a
// receipt: retain every issued credit until completion or producer termination.
class NativeRecordBudget {
  constructor(ledger, bytes = 0, provider = null) {
    this.ledger = ledger
    this.actual = bytes
    this.credits = new Set()
    this.queue = new ResourceWaitQueue()
    this.resident = ledger.reserve('terrain-record-native', bytes)
    if (!this.resident) throw Object.assign(new Error('Native record capacity is occupied'), {status: 9})
    this.resident.mark('resident')
    this.unsubscribe = ledger.subscribe(() => this.queue.wake())
    this.unregister = provider && ledger.reclamation.register({
      revision: provider.revision,
      reclaim: needed => this.resident && this.actual ? provider.trim(needed) : 0,
      failed: provider.failed
    })
  }

  begin(bytes, reset = false) {
    if (!this.resident || this.retiring) throw Object.assign(new Error('Native record producer is closed'), {name: 'AbortError'})
    if (this.ledger.maximumBytes && bytes > this.ledger.maximumBytes)
      throw Object.assign(new Error('Native record exceeds the shared resource limit'), {status: 9})
    let credit
    if (reset) {
      // Native manifest reset releases all decoded records before producing its
      // zero input. Transfer only settled ownership, never another RPC's credit.
      // The ledger protects the source and transfers atomically on admission;
      // old payload remains charged until the reset's actual ownership receipt.
      this.resident.mark('reserved')
      try {
        credit = this.ledger.reserve('terrain-record-native', bytes, [], [],
          [{lease: this.resident, bytes: Math.min(bytes, this.resident.bytes)}])
      } finally { this.resident.mark('resident') }
    } else credit = this.ledger.reserve('terrain-record-native', bytes)
    if (credit) this.credits.add(credit)
    return credit
  }

  runReset(bytes, produce) { return this.run(bytes, produce, true) }

  run(bytes, produce, reset = false) {
    const execute = credit => {
      try {
        if (!this.resident || this.retiring || !this.credits.has(credit))
          throw Object.assign(new Error('Native record producer is closed'), {name: 'AbortError'})
        const result = produce(credit.bytes)
        if (result && typeof result.then === 'function') return result.finally(() => this.finish(credit))
        this.finish(credit)
        return result
      } catch (error) { this.finish(credit); throw error }
    }
    const credit = this.begin(bytes, reset)
    if (credit) return execute(credit)
    const waiting = this.queue.wait(() => this.begin(bytes, reset))
    const promise = waiting.promise.then(execute)
    promise.cancel = waiting.cancel
    return promise
  }

  observe(bytes) {
    const funded = this.resident && this.resident.bytes +
      Array.from(this.credits).reduce((sum, credit) => sum + credit.bytes, 0)
    invariant(this.resident && Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= funded,
      'Native record allocation exceeded its credit')
    this.actual = bytes
    if (bytes < this.resident.bytes) this.resident.resize(bytes)
  }

  finish(credit) {
    if (this.retiring) return
    if (!this.credits.delete(credit)) return
    this.resident.merge(credit)
    // Other issued operations can already be represented by this receipt.
    // Their credit remains held until their own terminal reply.
    if (this.actual < this.resident.bytes) this.resident.resize(this.actual)
    // An equal-size reset returns reusable resident ownership without freeing
    // ledger bytes. That is still an admission event for a subsequent reset.
    this.queue.wake()
  }

  retire() {
    this.retiring = true
    if (this.unregister) this.unregister()
    if (this.unsubscribe) this.unsubscribe()
    this.unregister = this.unsubscribe = null
    this.queue.wake()
  }

  stats() { return {residentBytes: this.actual, creditedBytes: (this.resident ? this.resident.bytes : 0) +
    Array.from(this.credits).reduce((n, c) => n + c.bytes, 0), waiting: this.queue.pending.length} }

  close() {
    if (this.unregister) this.unregister()
    if (this.unsubscribe) this.unsubscribe()
    this.unregister = this.unsubscribe = null
    this.credits.forEach(credit => credit.release())
    this.credits.clear()
    if (this.resident) this.resident.release()
    this.resident = null; this.actual = 0
    this.queue.wake()
  }
}

module.exports = {NativeRecordBudget}
