const { TextureStore, textureByteSize } = require('../webgl/texture_store')
const { ImageryGroupAdmission } = require('../../sdk/js/imagery/imagery_group_admission')
const { ResourceWorkspace } = require('../../sdk/js/resources/resource_workspace')

// Network completion publishes encoded content. One decode lane feeds the
// bounded GPU upload batch; each stage holds its pixels through its receipt.
class EncodedTextureStore extends TextureStore {
  constructor(renderer, options) {
    super(renderer, options)
    this.resourceBytes = textureByteSize
    this.cache.owner = 'imagery-gpu'
    this.preparing = null
    this.inputBytes = 0
    this.inputJobs = 0
    this.inputHighWaterBytes = 0
    this.inputBlocked = new Set()
    this.preparationWaiting = new Set()
    this.groupCapacityBlocked = new Set()
    this.requestGroups = new Map()
    this.groupAdmission = new ImageryGroupAdmission(this.cache)
    this.workspaces = new Set()
    this.workspace = null
    this.configureDimensions()
  }

  configureDimensions() {
    const descriptor = this.renderer.options.textureDescriptor
    this.tileSize = Number(descriptor && descriptor.tile_size) || 256
    this.decodeBytes = this.tileSize * this.tileSize * 4
    this.encodedLimit = Math.max(65536, this.decodeBytes * 2)
    // Two worst-case body/assembly envelopes; all downloaded and retained
    // inputs share this bound, independent of cache size or request count.
    this.maximumInputBytes = this.encodedLimit * 4
    this.maximumPipelineBytes = this.maximumInputBytes + 2 * this.decodeBytes
    this.estimatedTileBytes = this.resourceBytes(this.tileSize, this.tileSize)
  }

  setSource(urlForTile, coverageTiles) {
    super.setSource(urlForTile, coverageTiles)
    this.configureDimensions()
  }

  requestBytes() {
    return textureByteSize(this.tileSize, this.tileSize)
  }

  minimumWorkspaceBytes() { return this.encodedLimit * 2 }

  // Production shares a workspace, so the old per-tile staging fraction is
  // not its capacity. Physical destinations and bytes still require admission.
  transitionCapacity() { return this.cacheCapacity() }

  pipelineBytes() {
    let bytes = 0
    this.workspaces.forEach(workspace => { bytes += workspace.bytes })
    return bytes
  }

  updatePipelineLimit() {
    this.workspaces.forEach(workspace => {
      if (workspace.retired && !workspace.bytes) this.workspaces.delete(workspace)
    })
    this.cache.maximumBytes = Math.max(1, this.requestedMaximumBytes - this.pipelineBytes())
  }

  releaseIdleWorkspace() {
    if (!this.admitting && this.workspace && !this.inputJobs && !this.cache.reservations.size) this.workspace.trim()
  }

  admitGroup(children, workspaceBytes = this.encodedLimit * 2, outputs = null) {
    if (!this.workspace) {
      this.workspace = new ResourceWorkspace('imagery-production', () => this.updatePipelineLimit())
      this.workspaces.add(this.workspace)
    }
    const growth = Math.max(0, workspaceBytes - this.workspace.bytes)
    if (growth && this.pipelineBytes() + growth >= this.requestedMaximumBytes) return false
    // The local imagery limit includes both the GPU destinations and workspace.
    // reserveBatch checks their combined shared-ledger cost atomically.
    this.cache.maximumBytes = Math.max(1,
      this.requestedMaximumBytes - this.pipelineBytes() - growth)
    this.admitting = true
    try {
      return this.groupAdmission.admit(children, this.requestBytes(), this.failed,
        this.workspace, workspaceBytes, outputs)
    } finally {
      this.admitting = false
      this.updatePipelineLimit()
    }
  }

  releasePreparedGroup(children) {
    for (const id of children.keys()) {
      const pending = this.groupAdmission.take(id)
      if (pending) pending.cancel()
    }
    this.releaseIdleWorkspace()
  }

  reserveRequest(key) {
    const size = this.encodedLimit * 2
    if (this.inputBytes + size > this.maximumInputBytes) {
      this.inputBlocked.add(key)
      return null
    }
    if (!this.groupAdmission.pending.has(key) && this.cache.reservations.has(key)) {
      this.inputBlocked.add(key) // An older source still owns this physical key.
      return null
    }
    if (this.cache.has(key) || this.failed.has(key)) return null
    // A new request may overlap existing inputs only if one decoder can still
    // progress. Failure to grow leaves the admitted serial path available.
    const needed = (this.workspace ? this.workspace.bytes - this.workspace.availableBytes : 0) + size +
      (this.inputJobs ? this.decodeBytes : 0)
    if (needed > this.maximumPipelineBytes) {
      this.inputBlocked.add(key)
      return null
    }
    // Queueing demand owns no destinations. Once an input can start, reserve
    // its complete sibling group and that input's workspace in one transaction.
    const group = this.requestGroups.get(key) || new Map([[key, null]])
    // Roots and recovery restore an existing coverage contract. New detail
    // must fund its complete display footprint before the first network byte.
    if (this.renderer.partitionGroups && !this.recovering && !this.currentRoots.has(key) &&
        !this.groupAdmission.pending.has(key)) {
      const result = this.renderer.partitionGroups.prepareImagery(group,
        outputs => this.admitGroup(group, this.minimumWorkspaceBytes(), outputs))
      if (result !== 'ready') {
        if (result === 'waiting') this.preparationWaiting.add(key)
        return null
      }
    }
    // A changed viewport may add a sibling to the demand group while this
    // input already owns its destination. Grow only this input's workspace;
    // newly demanded siblings still need their own complete footprint price.
    const admitted = this.groupAdmission.pending.has(key) ? new Map([[key, group.get(key)]]) : group
    if (!this.admitGroup(admitted, needed)) {
      if (this.inputJobs) this.inputBlocked.add(key)
      return null
    }
    group.forEach((tile, id) => {
      this.protectedKeys.add(id)
      this.groupCapacityBlocked.delete(id)
      this.admissionBlocked.delete(id)
    })
    const workspace = this.workspace, credit = workspace.take(size)
    const reservation = this.groupAdmission.take(key)
    if (!reservation) { credit.release(); return null }
    ++this.inputJobs
    this.groupCapacityBlocked.forEach(id => this.admissionBlocked.delete(id))
    if (!this.admissionBlocked.size) this.blockedByCapacity = false
    this.inputBytes += size
    this.inputHighWaterBytes = Math.max(this.inputHighWaterBytes, this.inputBytes)
    const input = {bytes: size, workspace, transferred: false, released: false, resize: bytes => {
      if (bytes === input.bytes) return
      if (!credit.resize(bytes)) throw new Error('Imagery input exceeded its production credit')
      credit.mark('resident')
      this.inputBytes += bytes - input.bytes
      input.bytes = bytes
      this.inputBlocked.clear()
      this.scheduleAdvance()
    }, release: () => {
      if (input.released) return
      input.released = true
      credit.release()
      --this.inputJobs
      this.inputBytes -= input.bytes
      input.bytes = 0
      this.inputBlocked.clear()
      this.releaseIdleWorkspace()
      this.scheduleAdvance()
    }}
    const cancel = reservation.cancel
    reservation.input = input
    reservation.cancel = () => {
      if (!input.transferred) input.release()
      const released = cancel()
      this.releaseIdleWorkspace()
      return released
    }
    return reservation
  }

  requestBlocked(key) {
    // Temporary pipeline backpressure must not trigger capacity-driven
    // presentation coarsening or report a permanently infeasible target.
    if (this.inputBlocked.has(key) || this.preparationWaiting.has(key)) return
    this.groupCapacityBlocked.add(key)
    if (!this.inputJobs && !this.cache.reservations.size) super.requestBlocked(key)
  }

  schedule(key, tile, priority) {
    if (this.cache.has(key) || this.failed.has(key)) return
    if (this.desired.has(key) && !this.currentRoots.has(key) &&
        !this.requestGroups.has(key)) return
    if (!this.inputBlocked.has(key) && !this.preparationWaiting.has(key)) super.schedule(key, tile, priority)
  }

  assetBytes(asset) {
    return this.resourceBytes(asset.width, asset.height) +
      (!asset.input && asset.image ? asset.width * asset.height * 4 : 0)
  }

  validateImage(image, tileSize) {
    if (image.width === tileSize && image.height === tileSize) return image
    image.close()
    throw new Error('Texture dimensions differ from the imagery descriptor')
  }

  requestAsset(url, reservation) {
    const {tileSize, encodedLimit} = this
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; controller.abort() }, 15000)
    const request = typeof this.renderer.options.fetchTextures === 'function' ? this.renderer.options.fetchTextures : fetch
    const promise = Promise.resolve().then(() => request(url, {signal: controller.signal})).then(async response => {
      if (!response.ok) {
        if (response.body) await response.body.cancel().catch(() => {})
        throw Object.assign(new Error(`Texture returned HTTP ${response.status}`), {status: response.status})
      }
      if (!response.body || typeof response.body.getReader !== 'function') throw new Error('Texture response requires a readable body')
      const reader = response.body.getReader(), chunks = []
      let size = 0, complete = false
      try {
        for (;;) {
          const next = await reader.read()
          if (controller.signal.aborted) throw Object.assign(new Error('Texture request cancelled'), {name: 'AbortError'})
          if (next.done) { complete = true; break }
          size += next.value.byteLength
          if (size > encodedLimit) throw new Error('Encoded texture exceeds the bounded tile input')
          chunks.push(next.value)
        }
      } finally {
        if (!complete) await reader.cancel().catch(() => {})
        reader.releaseLock()
      }
      return new Blob(chunks, {type: response.headers.get('content-type') || ''})
    }).then(blob => {
      const input = reservation.input
      input.resize(blob.size)
      input.transferred = true
      return {blob, input, image: null, texture: null, width: tileSize, height: tileSize, url}
    }).catch(error => {
      if (timedOut) throw new Error('Texture image request timed out')
      throw error
    }).finally(() => clearTimeout(timer))
    return {promise, abort: () => controller.abort()}
  }

  uploadedAsset(key, entry) {
    const asset = entry.value
    if (!asset.blob) return // Externally supplied images remain their own recovery source.
    this.releasePixels(asset)
    asset.blob = null
    asset.input.release()
    asset.input = null
    this.cache.resize(key, this.assetBytes(asset), entry)
    this.uploadingAsset(key, entry)
  }

  releasePixels(asset) {
    if (asset.image) asset.image.close()
    asset.image = null
    if (asset.decodeCredit) asset.decodeCredit.release()
    asset.decodeCredit = null
  }

  uploadingAsset(key, entry) {
    // The accepted upload has its own cache hold. Decode one next image while
    // that GPU batch runs; a rejected upload keeps the ready slot occupied.
    if (this.preparing && this.preparing.entry === entry) this.finishPreparation(this.preparing)
  }

  cancelledAsset(key, entry) {
    // Rejection before staging leaves the ready slot intact. Once staging has
    // taken ownership, a cancellation receipt drops its pixels instead of
    // leaving an untracked decoded entry behind a newer view's decode slot.
    if (this.preparing && this.preparing.entry === entry) return
    const asset = entry.value
    if (asset.blob && asset.image) {
      this.releasePixels(asset)
    }
  }

  prepareAsset(key, entry) {
    const asset = entry.value
    if (asset.image) return true
    if (this.preparing || !asset.blob) return false
    const workspace = asset.input.workspace
    asset.decodeCredit = workspace.take(asset.width * asset.height * 4)
    if (!asset.decodeCredit) return false
    const release = this.cache.retain(key), generation = this.generation
    const task = {key, entry, release, cancelled: false, ready: false}
    this.preparing = task
    const current = () => !task.cancelled && generation === this.generation && this.cache.entries.get(key) === entry
    task.promise = Promise.resolve().then(() => createImageBitmap(asset.blob)).then(image => {
      if (!current()) { image.close(); return }
      asset.image = this.validateImage(image, asset.width)
      asset.decodeCredit.mark('resident')
      task.ready = true
    }).catch(error => {
      if (!current()) return
      const tile = this.desired.get(key) || this.renderer.presentedTextures.get(key)
      this.cache.delete(key)
      if (tile) this.requestFailed(key, tile, error, generation)
    }).finally(() => {
      if (!task.ready) this.finishPreparation(task)
      if (!this.disposed) {
        this.scheduleAdvance()
        this.renderer.requestResources()
      }
    })
    return false
  }

  finishPreparation(task) {
    if (this.preparing === task) this.preparing = null
    task.release()
  }

  retireObsoleteInputs(keys) {
    const task = this.preparing
    // Unsubmitted obsolete inputs must not fill the bounded pipeline while
    // the current view waits for admission. In-flight decoders retain their
    // retired entry until completion, just like submitted uploads.
    for (const [key, entry] of this.cache.entries) {
      if (!keys.has(key) && !entry.value.texture && !entry.value.uploading) this.cache.delete(key)
    }
    // An obsolete prepared image must not monopolize the lane. An in-flight
    // GPU submission owns another hold and keeps its input until its receipt.
    if (task && task.ready && !keys.has(task.key) && task.entry.holds === 1) {
      const asset = task.entry.value
      this.releasePixels(asset)
      this.finishPreparation(task)
    }
  }

  prepareUploads(keys = this.uploadKeys()) {
    if (this.disposed || this.renderer.contextLost || this.scheduler.paused) return
    this.retireObsoleteInputs(keys)
    // CPU preparation may run while an earlier draw waits for its GPU
    // receipt. Keep exactly one decode/ready slot, charged before decoding.
    if (this.preparing) return
    for (const key of keys) {
      const entry = this.cache.entries.get(key)
      if (!entry || entry.value.texture || entry.value.uploading || entry.value.image) continue
      this.prepareAsset(key, entry)
      if (this.preparing) break
    }
  }

  processUploads(deadline) {
    const keys = this.uploadKeys()
    this.prepareUploads(keys)
    super.processUploads(deadline, keys)
  }

  wantedKeys(now) {
    const keys = super.wantedKeys(now)
    if (this.recovering) this.renderer.presentedTextures.forEach((tile, key) => keys.add(key))
    return keys
  }

  isWanted(key) {
    return super.isWanted(key) || this.recovering && this.renderer.presentedTextures.has(key)
  }

  scheduleFrontier() {
    if (this.recovering) {
      this.recovering = Array.from(this.renderer.presentedTextures.keys()).some(key => !this.gpuReady(key))
      // Missing coverage gets the first slots, then the actual display,
      // before optional new target detail uses this same bounded pipeline.
      const recovery = new Map([...this.currentRoots, ...this.renderer.presentedTextures])
      Array.from(recovery).sort((a, b) => a[1].level - b[1].level).forEach(([key, tile]) => {
        if (!this.cache.has(key) && !this.failed.has(key) && !this.retryTimers.has(key) &&
            !this.scheduler.active.has(key) && !this.scheduler.queued.has(key)) {
          this.schedule(key, tile, 1000000 - tile.level)
        }
      })
    }
    super.scheduleFrontier()
    const producing = this.inputJobs > 0 || this.cache.reservations.size > 0
    if (producing) this.groupCapacityBlocked.forEach(key => this.admissionBlocked.delete(key))
    else this.groupCapacityBlocked.forEach(key => super.requestBlocked(key))
    // Another admitted group owns a complete production path and will refund
    // its headroom. Waiting for that receipt must not coarsen the display.
    if (producing && !this.admissionBlocked.size) this.blockedByCapacity = false
  }

  refreshProtection() {
    // Topology publication, a GPU receipt or changed demand can unblock the
    // single preparation lane. Merely queueing requests owns no resource.
    this.preparationWaiting.clear()
    super.refreshProtection()
    this.updatePipelineLimit()
    this.requestGroups.clear()
    const wanted = new Set(this.currentRoots.keys())
    // Roots keep scheduling priority without reserving all of their future
    // production. Eligibility is metadata; reserveRequest owns actual admission.
    this.currentRoots.forEach((tile, key) => {
      if (!this.cache.has(key) && !this.failed.has(key)) {
        this.requestGroups.set(key, new Map([[key, tile]]))
      }
    })
    for (const group of this.frontierGroups()) {
      if (group.parentKey === null || !this.transitionGroupParents.has(group.parentKey)) continue
      group.allChildren.forEach((tile, key) => {
        this.requestGroups.set(key, group.allChildren)
        wanted.add(key)
        // Protection must precede cache insertion: unrelated resource
        // admission can run before the next availability/advance callback.
        this.protectedKeys.add(key)
      })
    }
    this.groupAdmission.retain(wanted, this.scheduler.queued)
    this.groupCapacityBlocked.forEach(key => { if (!wanted.has(key)) this.groupCapacityBlocked.delete(key) })
    // Obsolete unsubmitted inputs have no display owner. Retire them before
    // pricing another request, otherwise their bytes can reject a feasible
    // source/view replacement even though the new group needs the same lane.
    this.retireObsoleteInputs(this.uploadKeys())
    this.releaseIdleWorkspace()
  }

  restoreContext() {
    // Uploaded images have no CPU recovery copy. The displayed cut remains
    // the authority, even when its fine tiles are absent from today's plan.
    for (const [key, entry] of this.cache.entries) {
      entry.value.texture = null
      if (!entry.value.blob && !entry.value.image) this.cache.delete(key)
    }
    this.recovering = true
    super.restoreContext()
  }

  setPaused(paused) {
    if (paused) this.groupAdmission.retain(new Set(), this.scheduler.queued)
    super.setPaused(paused)
    this.releaseIdleWorkspace()
  }

  clear() {
    this.recovering = false
    this.inputBlocked.clear()
    this.preparationWaiting.clear()
    this.groupCapacityBlocked.clear()
    this.requestGroups.clear()
    this.groupAdmission.retain(new Set(), this.scheduler.queued)
    if (this.workspace) this.workspace.retire()
    this.workspace = null
    if (this.preparing) {
      this.preparing.cancelled = true
      if (this.preparing.ready) this.finishPreparation(this.preparing)
    }
    super.clear()
  }

  disposeAsset(asset) {
    if (asset) this.releasePixels(asset)
    super.disposeAsset(asset)
    if (asset) {
      if (asset.input) asset.input.release()
      asset.input = asset.blob = asset.image = null
    }
  }

  stats() {
    const result = super.stats()
    let encodedBytes = 0, decodedBytes = 0
    for (const entry of [...this.cache.entries.values(), ...this.cache.retained]) {
      if (entry.value.blob) encodedBytes += entry.value.blob.size
      if (entry.value.image) decodedBytes += entry.value.width * entry.value.height * 4
    }
    result.encodedBytes = encodedBytes
    result.pipelineBytes = this.pipelineBytes()
    result.maximumPipelineBytes = this.maximumPipelineBytes
    result.minimumPipelineBytes = this.encodedLimit * 2
    result.inputBytes = this.inputBytes
    result.maximumInputBytes = this.maximumInputBytes
    result.inputHighWaterBytes = this.inputHighWaterBytes
    result.waitingInputRequests = this.inputBlocked.size
    result.recoveringPresentation = Boolean(this.recovering)
    if (this.recovering && Array.from(this.renderer.presentedTextures.keys()).some(key => this.failed.has(key))) {
      result.blockedByFailure = true
      result.state = 'degraded'
    }
    result.decodedBytes = decodedBytes
    result.preparingImages = this.preparing && !this.preparing.ready ? 1 : 0
    result.decodePhase = this.preparing ? this.preparing.ready ? 'upload' : 'decode' : 'idle'
    return result
  }
}

function createTextureStore(renderer, options) {
  const descriptor = renderer.options.textureDescriptor
  // Globe tiles have a fixed declared pixel size. Planar single images may be
  // arbitrary rectangles and keep their canvas image ownership contract.
  return descriptor && descriptor.kind === 'global-geodetic' &&
    renderer.options.fetchTextures !== false && renderer.canvas.ownerDocument &&
    typeof createImageBitmap === 'function' && typeof Blob === 'function' && typeof fetch === 'function'
    ? new EncodedTextureStore(renderer, options) : new TextureStore(renderer, options)
}

module.exports = { EncodedTextureStore, createTextureStore }
