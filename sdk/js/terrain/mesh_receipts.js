// Ordered receipts keep native, Worker and host ownership in step. At most one
// retirement is in flight and one newer display snapshot is pending. Full frame
// acknowledgement follows them; a reset invalidates all completions in flight.
class MeshReceipts {
  constructor(frames, owner, onError) {
    this.frames = frames
    this.owner = owner
    this.onError = onError
    this.generation = 0
    this.clear()
  }

  clear() {
    ++this.generation
    this.tail = Promise.resolve()
    this.pending = null
    this.flushing = null
  }

  enqueue(operation) {
    const generation = this.generation, owner = this.owner()
    const valid = () => generation === this.generation && owner &&
      this.owner() === owner && !owner.destroyed
    const result = this.tail.then(() => valid() ? operation(owner, valid) : false)
    this.tail = result.catch(() => {})
    return result
  }

  retire(sequence, resources) {
    this.pending = {sequence, retained: new Set(resources.keys())}
    if (this.flushing) return this.flushing
    const generation = this.generation
    const result = this.enqueue(async (owner, valid) => {
      try {
        while (this.pending && valid()) {
          const {sequence, retained} = this.pending
          this.pending = null
          const candidate = this.frames.candidate, displayed = this.frames.presented
          if (!candidate || candidate.frame.sequence !== sequence || !displayed) continue
          const ids = Array.from(displayed.resources.keys()).filter(id =>
            !retained.has(id) && !candidate.resources.has(id))
          if (!ids.length) continue
          this.frames.validateRetirement(sequence, ids)
          await owner.retireMeshes(sequence, ids)
          if (!valid()) return false
          this.frames.retire(sequence, ids)
        }
        return true
      } finally {
        if (generation === this.generation) { this.flushing = null; this.pending = null }
      }
    }).catch(error => {
      if (generation === this.generation) this.onError(error)
      return false
    })
    this.flushing = result
    return result
  }

  present(sequence) {
    return this.enqueue(async (owner, valid) => {
      await owner.presentFrame(sequence)
      return valid() && this.frames.present(sequence)
    })
  }
}

module.exports = { MeshReceipts }
