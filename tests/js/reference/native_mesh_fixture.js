const {NativeMeshBudget} = require('../../../sdk/js/resources/native_mesh_budget')
const {ownMesh} = require('../../../sdk/js/resources/mesh_ownership')

// Legacy JS fixtures own no actual native arrays. Real-Wasm and dedicated
// production-credit tests exercise nonzero native residency and failures.
module.exports = {
  nativeRevision: 0,
  borrowMeshResource(draw) {
    const resource = this.copyMeshResource(draw)
    return ownMesh(resource, {bytes: resource.positions.byteLength + resource.textureUv.byteLength,
      mark() {}, release() {}})
  },
  reuseReplacementPlan() { return null },
  setResourceLedger(ledger) {
    if (!this.nativeBudget) this.nativeBudget = new NativeMeshBudget(ledger)
    if (this.nativeBudget.ledger !== ledger) throw new Error('Fixture changed native ledger')
    return this.nativeBudget
  },
  meshPayloadBytes() { return 0 },
  trimMeshCache() {}
}
