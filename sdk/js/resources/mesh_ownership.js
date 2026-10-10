// Position/UV payload belongs to one allocation, regardless of how many frame,
// renderer or background-job references borrow it. Retiring a frame does not
// release bytes still used by one of those borrowers.
function ownMesh(resource, lease) {
  if (!lease || lease.bytes !== resource.positions.byteLength + resource.textureUv.byteLength) {
    if (lease) lease.release()
    throw new Error('Mesh payload differs from its reservation')
  }
  let references = 1, retired = false
  const release = () => { if (--references === 0) lease.release() }
  const ownership = {
    hold() {
      if (!references) throw new Error('Mesh payload has been released')
      ++references
      let held = true
      return () => { if (held) { held = false; release() } }
    },
    retire() {
      if (retired) return
      retired = true
      lease.mark('retired')
      release()
    }
  }
  try {
    Object.defineProperty(resource, 'ownership', {value: ownership})
    lease.mark('resident')
  } catch (error) { lease.release(); throw error }
  return resource
}

function holdMeshes(resources) {
  const releases = []
  try {
    for (const resource of resources) {
      if (resource && resource.ownership) releases.push(resource.ownership.hold())
    }
  } catch (error) { releases.forEach(release => release()); throw error }
  return () => { releases.splice(0).forEach(release => release()) }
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

module.exports = {ownMesh, holdMeshes, ownMeshWork}
