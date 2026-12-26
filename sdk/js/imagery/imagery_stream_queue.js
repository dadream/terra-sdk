'use strict'

// One camera selection can publish several increasingly accurate terrain
// cuts. Carry their common requests across cuts, but never across views.
class ImageryStreamQueue {
  constructor(pipeline, source, work) {
    this.pipeline = pipeline
    this.source = source
    this.work = work
    this.pending = new Set()
    this.handles = new Map()
    this.disabled = false
  }

  // A replacement cut of the same view can still use a measured response
  // during depth readback. Drain only unconsumed transfers. No refill.
  detach(receive) {
    const waiting = this.current?.waiting
    this.current = receive && waiting?.size ? {waiting, receive} : null
  }

  get waiting() {
    if (this.current?.waiting.size) return true
    // Validate EOF after the last record, but do not hold a complete
    // measured view open for an unrelated tail from a previous estimate.
    for (const remaining of this.handles.values()) if (remaining.size === 0) return true
    return false
  }

  close() {
    this.detach()
    if (this.previewOwner) {
      this.work.handles.delete(this.previewOwner)
      this.previewOwner.cancel()
      if (this.previewOwner === this.work) return
    }
    for (const h of this.handles.keys()) h.cancel()
  }

  // The view owns the prediction. A regular GET uses the same input key as
  // a later admission, so it can join the transfer or hit its encoded bytes.
  prefetch(queue, resolve, ready, failed, turning = false) {
    // Never block GET refills on an admission queue for a provisional view.
    this.previewOwner = this.work
    // A custom tile resolver can reject a speculative, off-screen cell.
    // Cancel the whole prediction, including GETs started before the error.
    // The regular, measured path still propagates its own resolver errors.
    const stop = () => { this.close(); failed?.() }
    try {
      const next = queue.slice()
      if (this.turning) {
        // A shared parent just outside the revised near band can still
        // serve several children. Let the measured view decide its fate.
        for (const key of this.pending) {
          const tile = this.current?.waiting.get(key)
          if (tile?.count && !next.some(t => t.key === key)) next.push(tile)
        }
        // A released pivot has a fixed footprint. Its requests may now
        // use the normal window, below measured detail and above warming.
        if (!turning) for (const t of next) t.priority = 0
      }
      this.turning = turning
      if (this.left === undefined) this.left = Math.min(32, this.pipeline.imageryConcurrentRequests * 4)
      const dest = this.attach(next, resolve)
      dest.ready = tile => { if (this.left > 0) { --this.left; ready(tile) } }
      dest.stop = stop
    } catch { stop() }
  }

  // A transfer can finish before the first measured cut, after adoption,
  // or while replacing the prediction. Notify only the current consumer.
  complete(key, status, available = true, error) {
    this.pending.delete(key)
    const current = this.current
    if (!current || this.work.cancelled) return
    const tile = current.waiting.get(key)
    if (tile) current.waiting.delete(key)
    if (current.receive) {
      if (tile && status === 200 && available) current.receive(tile)
    } else if (!current.signal) {
      // Do not start another request for a preview when the bytes could
      // not be cached. Even an obsolete GET frees a slot in the new window.
      try {
        if (tile && status === 200 && available) current.ready(tile)
        current.pull?.()
      } catch { current.stop() }
    } else {
      if (tile) {
        if (error || status !== undefined && status !== 200) current.failed(tile, status, error)
        else current.queue.push(tile)
      }
      current.signal()
    }
  }

  // A measured, coarser cut may fill a few holes before the next
  // terrain update. Keep the fine inputs already on the wire in this
  // view's queue. No speculative expansion or change of priority.
  retainDetail(queue, level, limit) {
    if (!level || queue.length > limit || this.pending.size > limit) return false
    for (const key of this.pending) {
      const tile = this.current?.waiting.get(key)
      if (tile?.level > level) queue.push(tile)
    }
    return true
  }

  // Keep the socket window independent of GPU preparation. A newer cut
  // adopts common inputs without waiting for a slow offscreen response.
  singles(owner, dest, resolve, limit = this.pipeline.imageryConcurrentRequests) {
    this.getOnly = true
    const p = this.pipeline, {queue, waiting} = dest
    const order = queue.splice(0)
    for (const tile of order) {
      const prior = dest.signal && this.detachedFailures?.get(tile.key)
      if (prior) {
        this.detachedFailures.delete(tile.key)
        dest.failed(tile, prior.status, prior.error)
      } else waiting.set(tile.key, tile)
    }
    for (const [h, key] of this.handles) {
      const tile = waiting.get(key)
      if (tile) h.setPriority(tile.priority ?? -1)
      else h.cancel()
    }
    let i = 0
    dest.pull = () => {
      while (!this.work.cancelled && i < order.length && this.handles.size < limit && queue.length < limit) {
        const tile = order[i++], key = tile.key
        if (this.pending.has(key) || !waiting.has(key)) continue
        const spec = resolve(tile)
        if (this.work.cancelled) return
        let h
        // A pan after a zoom can reuse an encoded center before the new
        // terrain is ready. Join its existing input lease on a preview.
        if (!dest.signal || !owner.entries.has(spec.key)) {
          try { h = p.requestImageInput(spec, tile.priority ?? -1) }
          catch (e) { if (e.code !== 'input_capacity') throw e }
        }
        if (!h) { waiting.delete(key); if (dest.signal) queue.push(tile); continue }
        this.pending.add(key)
        this.handles.set(h, key)
        const finish = (lease, error) => {
          this.handles.delete(h)
          lease?.release()
          // Provider requests have already used their bounded retry.
          // A rejection is not a missing batch record to fetch again.
          const failure = owner.requiresImageHeaders && error?.name !== 'AbortError' ? error : undefined
          // Successful bytes survive the readback in the encoded LRU.
          // A non-cacheable provider error must follow the same key too,
          // but never a different source, view or cancelled request.
          if (owner.requiresImageHeaders && !this.work.cancelled && !this.current?.signal &&
              (failure || lease && lease.status !== 200)) {
            if (!this.detachedFailures) this.detachedFailures = new Map()
            this.detachedFailures.set(key,{status:lease?.status,error:failure})
          }
          this.complete(key, lease?.status, !this.current?.receive || owner.entries.get(spec.key)?.state === 'ready', failure)
        }
        this.work.wait(h).then(finish, error => finish(null, error))
      }
    }
    dest.pull()
    return dest
  }

  attach(queue, resolve, failed, signal, limit) {
    const p = this.pipeline, source = this.source, owner = p.sources.get(source)
    const current = this.current = {waiting: new Map(), queue, failed, signal}
    if (this.getOnly || !owner.transport.canBatch) return this.singles(owner, current, resolve, limit)
    const tiles = [], requests = [], local = []
    let unsupported = false
    for (const tile of queue) {
      if (this.pending.has(tile.key)) {
        current.waiting.set(tile.key, tile)
        continue
      }
      const spec = resolve(tile)
      if (this.disabled || owner.entries.has(spec.key)) local.push(tile)
      else if (owner.transport.canBatch(spec.url)) { tiles.push(tile); requests.push(spec) }
      else { unsupported = true; local.push(tile) }
    }
    // A transport can outlive its source. A previous source's capability
    // must not disable ordinary GET scheduling for this view's other URLs.
    if (unsupported && !tiles.length && !this.handles.size) {
      this.getOnly = true
      return this.singles(owner, current, resolve, limit)
    }
    // Leave small sets on the normal GET path. The pipeline may decline a
    // stream under input pressure without changing the precision target.
    if (tiles.length >= (this.handles.size ? 1 : 12) && tiles.length <= 512 &&
        this.handles.size < (tiles.length >= 12 ? 4 : 2)) {
      const remaining = new Set(tiles.map(t => t.key))
      const h = p.requestImageBatch(source, requests, (i, status) => {
        const key = tiles[i].key
        remaining.delete(key)
        this.complete(key, status, owner.entries.get(requests[i].key)?.state === 'ready')
      })
      if (h) {
        for (const t of tiles) {
          this.pending.add(t.key)
          current.waiting.set(t.key, t)
        }
        this.handles.set(h, remaining)
        this.work.wait(h).then(lease => lease.release({cache: false}), () => {
          // A proxy can stop advertising the protocol while this page is
          // open. Retry only missing records using the ordinary GET path.
          this.disabled = true
          for (const key of remaining) this.complete(key)
        }).finally(() => {
          this.handles.delete(h)
          if (!this.work.cancelled) this.current?.signal?.()
        })
        queue.splice(0, queue.length, ...local)
        return current
      }
    }
    if (current.waiting.size) queue.splice(0, queue.length, ...queue.filter(t => !current.waiting.has(t.key)))
    return current
  }
}

// Present the first and last arrivals immediately. On a still view a fast
// burst can share a frame, but its last few tiles must not wait for another
// network response. One timer belongs to this pass, never to a tile.
function progressFrames(tasks, work, measured, present) {
  const clock = tasks.platform
  const batch = measured && clock?.setTimer ? 12 : 4
  let last = -Infinity, count = 0, timer = null
  const cancel = () => {
    if (timer != null) clock.clearTimer(timer)
    timer = null
    work.handles.delete(handle)
  }
  const flush = () => {
    cancel()
    if (work.cancelled) return
    count = 0
    last = tasks.nowMs()
    present()
  }
  const handle = {cancel, note(tail) {
    if (work.cancelled) return
    const remaining = 60 - (tasks.nowMs() - last)
    if (tail || ++count >= batch || remaining <= 0) flush()
    else if (measured && timer == null && clock?.setTimer) {
      timer = clock.setTimer(flush, remaining)
      work.handles.add(handle)
    }
  }}
  return handle
}

module.exports = {ImageryStreamQueue, progressFrames}
