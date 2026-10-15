const {invariant} = require('../core/terra_globe_common')

// Reclamation is an independent, bounded producer lane. Planning can make
// protected inputs eligible again, but must not keep restarting a scan forever.
async function reclaimImageryReferences(owner, needed, slice, yieldWork) {
  const revision = owner.imageryReferenceRevision || 0
  const stats = owner.imageryReferenceReclamation || (owner.imageryReferenceReclamation = {scans:0, slices:0, bytes:0, interrupted:0})
  ++stats.scans
  let released = 0, restart = true
  for (;;) {
    if (owner.destroyed || owner.context === 0) return released
    const result = await slice(needed - released, restart)
    invariant(result && Number.isSafeInteger(result.releasedBytes) && result.releasedBytes >= 0 &&
      typeof result.pending === 'boolean', 'Invalid imagery reclamation receipt')
    ++stats.slices; stats.bytes += result.releasedBytes; released += result.releasedBytes
    if (released >= needed || !result.pending) return released
    if ((owner.imageryReferenceRevision || 0) !== revision) { ++stats.interrupted; return released }
    restart = false
    await yieldWork()
  }
}

module.exports = {reclaimImageryReferences}
