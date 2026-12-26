const assert = require('assert')
const {ResourceLedger} = require('../reference/sdk/js/resources/resource_ledger')
const {ResourceCache} = require('../reference/sdk/js/resources/resource_cache')
const {TerraWebGlRenderer} = require('../reference/adapters/webgl/terra_webgl_renderer')

module.exports = async function () {
  // The prepared-target provider isolates the admission boundary. Renderer,
  // destination borrowing and producer credit are real SDK implementations.
  for (const invalidated of [false, true]) {
    const ledger = new ResourceLedger(64), cache = new ResourceCache({ledger, owner: 'geometry'})
    let outputs, credit, producer
    try {
      const target = cache.reserve('existing', 4)
      assert(target && target.commit(new Uint8Array(4))); target.cancel()

      // Releasing destinations must not refund a separate running producer.
      producer = cache.reserveBatch(new Map([['existing', 4]]), 8, 'running-producer')
      assert(producer); producer.release()
      assert(producer.credit.active && producer.credit.bytes === 8)
      assert.strictEqual(ledger.bytes, 12)
      producer.credit.release()

      const renderer = Object.create(TerraWebGlRenderer.prototype)
      renderer.textures = {reserveCandidateDemand: () => ({valid: () => !invalidated,
        release() {}, accept() {}, prepareAcceptance() {}, quote: () => ({})})}
      renderer.prepareMeshOutputs = () => ({closed: false, release() {}, async admit(packet, bytes) {
        assert.strictEqual(bytes, 0)
        const batch = cache.reserveBatch(new Map([['existing', 4]]), bytes, 'mesh-transfer')
        assert(batch); credit = batch.credit
        return batch
      }})
      const packet = {draws: [{resourceId: 1}], imageryPlan: {draws: []}}
      if (invalidated) await assert.rejects(renderer.admitCandidate(packet), error => error.status === 9)
      else {
        outputs = await renderer.admitCandidate(packet)
        assert(outputs.valid(), 'Closing unused producer credit revoked paid destinations')
      }
      assert(credit && !credit.active && credit.bytes === 0,
        'Candidate admission retained unused producer credit')
      if (outputs) { outputs.release(); outputs.release() }
      cache.clear()
      assert.strictEqual(ledger.bytes, 0)
      assert.strictEqual(ledger.leases.size, 0, 'Zero-byte producer handles survived candidate cleanup')
    } finally {
      if (outputs) outputs.release()
      if (credit) credit.release()
      if (producer) { producer.release(); producer.credit.release() }
      cache.clear()
    }
    assert.strictEqual(ledger.bytes, 0)
    assert.strictEqual(ledger.leases.size, 0)
  }
}
