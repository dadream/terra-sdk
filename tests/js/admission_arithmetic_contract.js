const assert = require('assert')
const {ResourceLedger} = require('../reference/sdk/js/resources/resource_ledger')

module.exports = function () {
  // Admission must agree with exact integer arithmetic before evicting any
  // victim. A temporary balance + request sum can exceed Number's precision
  // even though every input and the eventual funded balance are safe integers.
  for (const maximum of [128, Number.MAX_SAFE_INTEGER - 16,
      Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER]) {
    for (const refund of [1, 2, 7]) for (const explicit of [false, true]) {
      for (const requested of [refund, refund + 1]) {
        const ledger = new ResourceLedger(maximum)
        const pinned = ledger.reserve('pinned', maximum - refund)
        const victim = ledger.reserve('idle', refund)
        let disposals = 0
        victim.reclaimable = () => true
        victim.reclaim = () => { ++disposals; victim.release() }
        const exact = BigInt(maximum) - BigInt(refund) + BigInt(requested)
        const fits = exact <= BigInt(maximum), victims = explicit ? [victim] : []
        try {
          const before = ledger.stats()
          assert.strictEqual(ledger.canReserve(requested, victims), fits,
            'Admission feasibility disagrees with exact integer budget')
          assert.deepStrictEqual(ledger.stats(), before)
          assert.strictEqual(disposals, 0, 'Feasibility disposed a real allocation')
          const refusal = {}, credit = ledger.reserve('next', requested, victims, [], [], refusal)
          assert.strictEqual(Boolean(credit), fits, 'Admission disagrees with exact integer budget')
          if (fits) {
            assert.strictEqual(disposals, 1)
            assert(!victim.active)
            assert(Number.isSafeInteger(ledger.bytes))
            assert.strictEqual(BigInt(ledger.bytes), exact)
            assert(ledger.bytes <= maximum && ledger.highWaterBytes <= maximum)
          } else {
            assert(victim.active && pinned.active && disposals === 0,
              'Refused admission partially disposed its victims')
            assert.strictEqual(ledger.bytes, maximum)
            assert.strictEqual(refusal.reason, 'shared-budget')
            assert.strictEqual(BigInt(refusal.shortfallBytes), exact - BigInt(maximum))
          }
        } finally {
          for (const lease of Array.from(ledger.leases)) lease.release()
        }
        assert.strictEqual(ledger.bytes, 0)
        assert.strictEqual(ledger.leases.size, 0)
      }
    }
  }
}
