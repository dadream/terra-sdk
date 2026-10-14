// Each physical allocation has one lease. Dependencies keep their own lease;
// retiring a producer cannot refund data still borrowed by frames or GPU work.
function ownPayload(resource, lease, bytes, dispose = () => {}) {
  if (!lease || lease.bytes !== bytes) {
    if (lease) lease.release()
    dispose()
    throw new Error('Payload differs from its reservation')
  }
  let references = 1, retired = false
  const borrowers = new Set()
  lease.reclaimWith = () => {
    if (!retired || !borrowers.size) return null
    const owners = Array.from(borrowers, borrower => borrower.owner)
    return owners.every(Boolean) ? owners : null
  }
  const changed = () => { if (lease.reclaimWith() && lease.availabilityChanged) lease.availabilityChanged() }
  const release = () => { if (--references === 0) { dispose(); lease.release() } }
  const ownership = {
    hold() {
      if (!references) throw new Error('Mesh payload has been released')
      ++references
      const borrower = {owner: null}
      borrowers.add(borrower)
      let held = true
      const done = () => {
        if (held) { held = false; borrowers.delete(borrower); release(); changed() }
      }
      done.ownedBy = owner => { if (held) { borrower.owner = owner; changed() } }
      return done
    },
    retire() {
      if (retired) return
      retired = true
      lease.mark('retired')
      release()
      changed()
    }
  }
  try {
    Object.defineProperty(resource, 'ownership', {value: ownership})
    lease.mark('resident')
  } catch (error) { dispose(); lease.release(); throw error }
  return resource
}

function ownMesh(resource, lease) {
  const release = resource.uvResource ? resource.uvResource.ownership.hold() : () => {}
  if (release.ownedBy) release.ownedBy(lease)
  return ownPayload(resource, lease, resource.positions.byteLength, release)
}

function holdMeshes(resources) {
  const releases = []
  try {
    for (const resource of resources) {
      if (resource && resource.ownership) releases.push(resource.ownership.hold())
    }
  } catch (error) { releases.forEach(release => release()); throw error }
  const release = () => { releases.splice(0).forEach(done => done()) }
  release.ownedBy = owner => releases.forEach(done => done.ownedBy(owner))
  return release
}

function ownMeshWork(work, resources) {
  const release = holdMeshes(resources)
  return {
    next() {
      try { const result = work.next(); if (result.done) release(); return result }
      catch (error) { release(); throw error }
    },
    return() { try { return work.return() } finally { release() } }
  }
}

module.exports = {ownPayload, ownMesh, holdMeshes, ownMeshWork}
