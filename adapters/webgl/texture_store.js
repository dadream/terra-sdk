const common = require('../../sdk/js/core/terra_globe_common')
const { monotonicNow } = require('../../sdk/js/diagnostics/timing')
const { ImageryPyramid } = require('../../sdk/js/imagery/terra_imagery_pyramid')
const { textureTileContains, parentTextureTile, ancestorTextureTiles, ancestorUvTransform } = require('../../sdk/js/imagery/terra_texture_tiles')

function isPowerOfTwo(value) {
  return value > 0 && (value & (value - 1)) === 0
}

function textureByteSize(width, height) {
  let mipWidth = Math.max(1, Number(width) || 1)
  let mipHeight = Math.max(1, Number(height) || 1)
  if (!isPowerOfTwo(mipWidth) || !isPowerOfTwo(mipHeight)) {
    return mipWidth * mipHeight * 4
  }
  let pixels = 0
  while (true) {
    pixels += mipWidth * mipHeight
    if (mipWidth === 1 && mipHeight === 1) break
    mipWidth = Math.max(1, Math.floor(mipWidth / 2))
    mipHeight = Math.max(1, Math.floor(mipHeight / 2))
  }
  return pixels * 4
}

function imageTask(canvas, url, timeoutMs, useFetch) {
  if (useFetch && canvas && canvas.ownerDocument && typeof createImageBitmap === 'function' &&
      (typeof useFetch === 'function' || typeof fetch === 'function')) {
    const requestImage = typeof useFetch === 'function' ? useFetch : fetch
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs || 15000)
    return { promise: requestImage(url, { signal: controller.signal }).then(async response => {
      if (!response.ok) {
        const error = new Error(`Texture returned HTTP ${response.status}`)
        error.status = response.status
        throw error
      }
      const image = await createImageBitmap(await response.blob())
      if (controller.signal.aborted) { image.close(); throw new Error('Texture image request was cancelled') }
      return image
    }).catch(error => {
      if (timedOut) throw new Error('Texture image request timed out')
      throw error
    }).finally(() => clearTimeout(timer)), abort() { controller.abort() } }
  }
  let image = null
  let settled = false
  let rejectPromise = null
  let timer = null
  const finish = () => {
    settled = true
    if (timer !== null) clearTimeout(timer)
    timer = null
    if (image) { image.onload = null; image.onerror = null }
  }
  const promise = new Promise((resolve, reject) => {
    rejectPromise = reject
    if (!canvas || typeof canvas.createImage !== 'function') {
      reject(new Error('Canvas image API is unavailable'))
      return
    }
    image = canvas.createImage()
    image.onload = () => {
      if (!settled) {
        finish()
        resolve(image)
      }
    }
    image.onerror = (error) => {
      if (!settled) {
        finish()
        reject(new Error('Texture image failed'))
      }
    }
    image.src = url
    if (!settled) timer = setTimeout(() => {
      finish()
      image.src = ''
      reject(new Error('Texture image request timed out'))
    }, timeoutMs || 15000)
  })
  return {
    promise,
    abort() {
      if (!settled) {
        finish()
        if (image) {
          image.src = ''
        }
        rejectPromise(new Error('Texture image request was cancelled'))
      }
    }
  }
}

class TextureStore {
  constructor(renderer, options) {
    this.renderer = renderer
    this.resourceBytes = (width, height) => textureByteSize(width, height) +
      (renderer.options.managedResources ? width * height * 4 : 0)
    this.canvas = renderer.canvas
    this.onDiagnostic = options.onDiagnostic || (() => {})
    this.scheduler = new common.RequestScheduler(options.maximumConcurrent || 3)
    this.protectedKeys = new Set()
    this.cache = new common.ResourceCache({
      maximumEntries: options.maximumEntries || 128,
      maximumBytes: options.maximumBytes || 32 * 1024 * 1024,
      dispose: (asset) => this.disposeAsset(asset),
      canEvict: (key) => !this.protectedKeys.has(key)
    })
    this.requestedMaximumBytes = this.cache.maximumBytes
    this.requestedMaximumEntries = this.cache.maximumEntries
    this.maximumRetries = Number.isInteger(options.maximumRetries)
      ? common.clamp(options.maximumRetries, 0, 3)
      : 2
    this.retryDelayMs = options.retryDelayMs === undefined
      ? 400
      : Math.max(0, common.finiteNumber(options.retryDelayMs,
        'Texture retry delay'))
    this.pyramid = new ImageryPyramid()
    this.desired = this.pyramid.desired
    this.targetDesired = new Map()
    this.retainedTargets = new Map()
    this.requiredChildren = this.pyramid.children
    this.requiredPriorities = this.pyramid.priorities
    this.currentRoots = this.pyramid.roots
    this.committedKeys = new Set()
    this.presentationKeys = new Set()
    this.frontierKeys = new Set()
    this.stagedKeys = new Set()
    this.transitionGroupParents = new Set()
    this.blockedByCapacity = false
    this.blockedGroupCount = 0
    this.blockedTileCount = 0
    this.admissionBlocked = new Set()
    this.transitionReserved = 0
    this.retries = new Map()
    this.failed = new Map()
    this.failureExpiry = new Map()
    this.prefetchAncestors = options.prefetchAncestors !== false
    this.directTargets = options.directTargets !== false
    this.configureSource(options.urlForTile, options.coverageTiles)
    this.retryTimers = new Map()
    this.retainedUntil = new Map()
    this.staleRequestGraceMs = options.staleRequestGraceMs === undefined
      ? 250
      : Math.max(0, common.finiteNumber(options.staleRequestGraceMs,
        'Texture request grace'))
    this.estimatedTileBytes = Math.max(1,
      Number(options.estimatedTileBytes) || this.resourceBytes(256, 256))
    this.transitionReserveEntries = Number.isInteger(
      options.transitionReserveEntries)
      ? Math.max(0, options.transitionReserveEntries) : null
    this.retainedTimer = null
    this.advanceTimer = null
    this.frameUsage = { exact: 0, fallback: 0, missing: 0 }
    this.generation = 0
  }

  configureSource(urlForTile, coverageTiles) {
    common.invariant(typeof urlForTile === 'function',
      'Texture URL resolver is required')
    this.urlForTile = urlForTile
    this.coverageTiles = Array.isArray(coverageTiles)
      ? coverageTiles.slice() : []
    this.coverageKeys = new Set(this.coverageTiles.map((tile) =>
      common.textureKeyString(tile)))
    const rootLevel = this.coverageTiles.reduce((result, tile) =>
      Math.min(result, tile.level), Number.POSITIVE_INFINITY)
    this.configuredRootTiles = this.coverageTiles.filter((tile) =>
      tile.level === rootLevel)
    this.configuredRootKeys = new Set(this.configuredRootTiles.map((tile) =>
      common.textureKeyString(tile)))
  }

  setSource(urlForTile, coverageTiles) {
    this.clear()
    this.configureSource(urlForTile, coverageTiles)
  }

  cacheCapacity() {
    const entryCapacity = this.requestedMaximumEntries > 0
      ? this.requestedMaximumEntries : Number.POSITIVE_INFINITY
    const byteCapacity = this.requestedMaximumBytes > 0
      ? Math.floor(this.requestedMaximumBytes / this.estimatedTileBytes)
      : Number.POSITIVE_INFINITY
    const capacity = Math.min(entryCapacity, byteCapacity)
    return Number.isFinite(capacity) ? Math.max(1, capacity) : Number.MAX_SAFE_INTEGER
  }

  targetCapacity() {
    const capacity = this.cacheCapacity()
    const coverageCount = Math.max(this.coverageKeys.size,
      this.prefetchAncestors ? 1 : 0)
    const coverage = Math.min(coverageCount,
      Math.max(0, capacity - 1))
    const configuredReserve = this.transitionReserveEntries === null
      ? (capacity >= 16 ? Math.floor(capacity / 8) : 0)
      : this.transitionReserveEntries
    const requestedReserve = Math.max(configuredReserve,
      this.prefetchAncestors ? 4 : 0)
    const transition = Math.min(requestedReserve,
      Math.max(0, capacity - coverage - 1))
    return Math.max(1, capacity - coverage - transition)
  }

  transitionCapacity() {
    const capacity = this.cacheCapacity()
    const coverageCount = Math.max(this.coverageKeys.size,
      this.prefetchAncestors ? 1 : 0)
    const coverage = Math.min(coverageCount,
      Math.max(0, capacity - 1))
    return Math.max(1, capacity - coverage - this.targetCapacity())
  }

  addRequiredPath(tile, priority, pixelError) {
    this.pyramid.addPath(tile, Number(priority) || 0, this.prefetchAncestors,
      this.directTargets, key => this.gpuReady(key), pixelError)
  }

  buildRequirementTree(draws, retainedDraws) {
    this.pyramid.begin()
    this.targetDesired.clear()
    this.retainedTargets.clear()
    this.requiredChildren.clear()
    this.requiredPriorities.clear()
    this.currentRoots.clear()

    this.coverageTiles.forEach((tile) =>
      this.addRequiredPath(tile, 100000 - tile.level * 1000))
    draws.forEach((draw) => {
      const tile = draw.texture
      const key = common.textureKeyString(tile)
      if (!draw.imageryCoverageDraw) {
        this.targetDesired.set(key, tile)
      }
      this.addRequiredPath(tile, 1000 + (Number(draw.imageryPriority) || 0),
        Math.max(1, Number(draw.imageryPixelError) || 1.25) /
          (this.renderer.options.imageryPixelError || 1.25))
    })
    const retained = Array.isArray(retainedDraws) ? retainedDraws : []
    retained.forEach((draw) => {
      const tile = draw.texture
      const key = common.textureKeyString(tile)
      // Presentation references protect resident fallbacks, not obsolete I/O.
      // A cached fine tile can be drawn directly from the presentation ledger.
      if (!this.cache.has(key)) return
      if (!draw.imageryCoverageDraw) {
        this.retainedTargets.set(key, tile)
      }
    })
    this.configuredRootTiles.forEach((tile) =>
      this.addRequiredPath(tile, 200000))
    this.pyramid.finish()
  }

  resourceGroups() {
    if (!this.directTargets) return Array.from(this.requiredChildren.entries())
    if (this.groupRevision === this.pyramid.revision) return this.groups
    // Request dependency and presentation adjacency are different relations.
    // A distant leaf can use the resident root for coverage without downloading
    // its ancestors, while at most four visible siblings are admitted together.
    const groups = new Map()
    this.requiredChildren.forEach(children => children.forEach((tile,key) => {
      const parent = parentTextureTile(tile) || tile
      const groupKey = common.textureKeyString(parent)
      if (!groups.has(groupKey)) groups.set(groupKey,new Map())
      groups.get(groupKey).set(key,tile)
    }))
    this.groupRevision = this.pyramid.revision
    this.groups = Array.from(groups.entries())
    return this.groups
  }

  coverageReady() {
    if (!this.currentRoots.size) return true
    for (const key of this.currentRoots.keys()) {
      if (!this.committedKeys.has(key) || !this.cache.has(key)) return false
    }
    return true
  }

  coarseCoverageReady() {
    if (!this.coverageKeys.size) return this.coverageReady()
    for (const key of this.coverageKeys) {
      if (!this.committedKeys.has(key) || !this.cache.has(key)) return false
    }
    return true
  }

  requiresResident(key) {
    return this.targetDesired.has(key) || this.retainedTargets.has(key) ||
      this.coverageKeys.has(key) || this.currentRoots.has(key)
  }

  recomputeCommitted() {
    const previous = this.committedKeys
    const committed = new Set()
    let rootsReady = this.currentRoots.size > 0
    this.currentRoots.forEach((tile, key) => {
      rootsReady = rootsReady && this.gpuReady(key) && !this.failed.has(key)
    })
    if (rootsReady) {
      this.currentRoots.forEach((tile, key) => committed.add(key))
    }
    if (this.groupSurface !== this.renderer.current || this.groupDraws !== this.renderer.renderDraws ||
        this.groupAdmission !== this.renderer.partitionAdmissionRevision ||
        this.groupGeneration !== this.renderer.partitionGeneration) {
      this.groupSurface = this.renderer.current
      this.groupDraws = this.renderer.renderDraws
      this.groupAdmission = this.renderer.partitionAdmissionRevision
      this.groupGeneration = this.renderer.partitionGeneration
      this.readyResourceGroups = new Set()
    }
    if (!this.readyResourceGroups) this.readyResourceGroups = new Set()

    const groups = this.resourceGroups().sort(
      (left, right) => {
        const leftChild = left[1].values().next().value
        const rightChild = right[1].values().next().value
        return leftChild.level - rightChild.level
      })
    groups.forEach(([parentKey, children]) => {
      if (this.directTargets ? !rootsReady : !committed.has(parentKey)) return
      // Adjacent visible children replace their parent together, after upload.
      const ready = key => (this.gpuReady(key) && !this.failed.has(key)) ||
        (previous.has(key) && !this.requiresResident(key))
      if (!Array.from(children.keys()).every(key => ready(key) || this.directTargets && this.failed.has(key))) return
      const groupKey = parentKey + ':' + Array.from(children.keys()).join(',')
      if (!this.readyResourceGroups.has(groupKey)) {
        if (!this.renderer.imageryGroupReady(children)) return
        this.readyResourceGroups.add(groupKey)
      }
      children.forEach((tile, key) => {
        const resident = this.gpuReady(key) && !this.failed.has(key)
        const logicalParent = previous.has(key) &&
          !this.requiresResident(key)
        if (resident || logicalParent) committed.add(key)
      })
    })
    this.committedKeys = committed
  }

  presentationKeyFor(tile) {
    const candidates = [tile].concat(ancestorTextureTiles(tile))
    for (let index = 0; index < candidates.length; ++index) {
      const key = common.textureKeyString(candidates[index])
      if (this.committedKeys.has(key) && this.cache.has(key)) return key
    }
    return null
  }

  presentationTileFor(tile) {
    const path = [tile].concat(ancestorTextureTiles(tile))
    return path.find(candidate => {
      const key = common.textureKeyString(candidate)
      return this.gpuReady(key) && (this.committedKeys.has(key) ||
        this.renderer.presentedTextures.has(key))
    }) || path[path.length - 1]
  }

  refreshProtection() {
    const previousProtection = new Set(this.protectedKeys)
    this.protectedKeys.clear()
    this.presentationKeys.clear()
    this.stagedKeys.clear()
    this.transitionGroupParents.clear()
    this.transitionReserved = 0
    this.currentRoots.forEach((tile, key) => this.protectedKeys.add(key))
    this.coverageKeys.forEach((key) => {
      if (this.committedKeys.has(key)) this.protectedKeys.add(key)
    })
    const protectPresentation = (tile) => {
      const key = this.presentationKeyFor(tile)
      if (!key) return
      this.presentationKeys.add(key)
      this.protectedKeys.add(key)
    }
    // Keep actual GPU submissions pinned until the next submission confirms
    // their replacement, including finer leaves beneath a cached coarse target.
    this.renderer.presentedTextures.forEach((tile, key) => {
      if (this.cache.has(key)) { this.presentationKeys.add(key); this.protectedKeys.add(key) }
    })
    this.targetDesired.forEach(protectPresentation)
    this.retainedTargets.forEach(protectPresentation)

    if (this.coverageReady()) {
      const capacity = this.transitionCapacity()
      this.frontierGroups().forEach((group) => {
        if (this.transitionReserved + group.groupSize > capacity) return
        this.transitionGroupParents.add(group.parentKey)
        this.transitionReserved += group.groupSize
        group.allChildren.forEach((tile, key) => {
          if (this.cache.has(key) && !this.committedKeys.has(key)) {
            this.stagedKeys.add(key)
            this.protectedKeys.add(key)
          }
        })
      })
    }
    this.protectedKeys.forEach((key) => {
      if (this.cache.has(key)) this.cache.get(key)
    })
    let protectedBytes = 0, protectedEntries = 0
    this.protectedKeys.forEach(key => {
      const entry = this.cache.entries.get(key)
      if (entry) { protectedBytes += entry.byteSize; ++protectedEntries }
    })
    if (protectedBytes <= this.requestedMaximumBytes &&
        protectedEntries <= this.requestedMaximumEntries) {
      this.cache.maximumBytes = this.requestedMaximumBytes
      this.cache.maximumEntries = this.requestedMaximumEntries
    }
    this.cache.evict()
    if (previousProtection.size !== this.protectedKeys.size ||
        Array.from(previousProtection).some(key => !this.protectedKeys.has(key))) {
      this.protectionRevision = (this.protectionRevision || 0) + 1
    }
  }

  frontierGroups() {
    if (!this.coverageReady()) {
      const roots = new Map()
      this.currentRoots.forEach((tile, key) => {
        if (!this.cache.has(key) && !this.failed.has(key)) {
          roots.set(key, tile)
        }
      })
      return roots.size ? [{ parentKey: null, children: roots,
        level: 0, priority: 1000000 }] : []
    }

    const groups = []
    this.resourceGroups().forEach(([parentKey, children]) => {
      if (!this.directTargets && !this.committedKeys.has(parentKey)) return
      let complete = children.size > 0
      const missing = new Map()
      let priority = Number.NEGATIVE_INFINITY
      let level = Number.POSITIVE_INFINITY
      let staged = 0
      let inFlight = 0
      children.forEach((tile, key) => {
        complete = complete && this.committedKeys.has(key) &&
          (!this.requiresResident(key) || this.cache.has(key))
        priority = Math.max(priority, this.requiredPriorities.get(key) || 0)
        level = Math.min(level, tile.level)
        if (this.cache.has(key) && !this.committedKeys.has(key)) staged += 1
        if (this.scheduler.active.has(key) || this.scheduler.queued.has(key)) {
          inFlight += 1
        }
        const needsResident = this.requiresResident(key)
        if (!this.failed.has(key) && !this.cache.has(key) &&
          (!this.committedKeys.has(key) || needsResident)) {
          missing.set(key, tile)
        }
      })
      if (!complete) {
        groups.push({ parentKey, children: missing, allChildren: children,
          groupSize: children.size, level, priority, staged, inFlight })
      }
    })
    groups.sort((left, right) =>
      Number(right.staged + right.inFlight > 0) -
        Number(left.staged + left.inFlight > 0) ||
      right.staged - left.staged ||
      right.priority - left.priority || left.level - right.level)
    return groups
  }

  scheduleFrontier() {
    this.frontierKeys.clear()
    this.blockedByCapacity = false
    this.blockedGroupCount = 0
    this.blockedTileCount = 0
    const groups = this.frontierGroups()
    if (!groups.length) return

    const bootstrapping = !this.coverageReady()
    groups.forEach((group) => {
      group.children.forEach((tile, key) => this.frontierKeys.add(key))
      if (!bootstrapping &&
        !this.transitionGroupParents.has(group.parentKey)) {
        this.blockedByCapacity = true
        this.blockedGroupCount += 1
        this.blockedTileCount += group.children.size
        return
      }
      const unscheduled = []
      group.children.forEach((tile, key) => {
        if (!this.scheduler.active.has(key) &&
          !this.scheduler.queued.has(key)) {
          unscheduled.push({ key, tile })
        }
      })
      unscheduled.sort((left, right) =>
        (this.requiredPriorities.get(right.key) || 0) -
        (this.requiredPriorities.get(left.key) || 0))
      unscheduled.forEach(({ key, tile }) => {
        const priority = bootstrapping ? 1000000 :
          500000 + Math.min(400000, this.requiredPriorities.get(key) || 0)
        this.schedule(key, tile, priority)
      })
    })
  }

  advance() {
    if (this.disposed || this.scheduler.paused) return
    this.recomputeCommitted()
    this.refreshProtection()
    const admission = [this.cache.revision, this.cache.maximumBytes,
      this.cache.maximumEntries, this.protectionRevision || 0].join(':')
    if (admission !== this.admissionSignature) {
      this.admissionBlocked.clear()
      this.admissionSignature = admission
    }
    this.scheduleFrontier()
    this.blockedByCapacity = this.blockedByCapacity || this.admissionBlocked.size > 0
    this.renderer.requestRender()
  }

  scheduleAdvance() {
    if (this.disposed || this.scheduler.paused) return
    if (this.advanceTimer) return
    this.advanceTimer = setTimeout(() => {
      this.advanceTimer = null
      this.advance()
    }, 0)
  }

  sync(draws, retainedDraws, coarsening = false) {
    this.admissionBlocked.clear()
    const previous = new Map(this.desired)
    this.buildRequirementTree(draws, retainedDraws)
    const desired = new Set(this.desired.keys())
    const now = Date.now()
    if (coarsening) this.retainedUntil.clear()
    previous.forEach((tile, key) => {
      if (!coarsening && !desired.has(key) && this.staleRequestGraceMs > 0) {
        this.retainedUntil.set(key, now + this.staleRequestGraceMs)
      }
    })
    desired.forEach((key) => this.retainedUntil.delete(key))
    const wanted = this.wantedKeys(now)
    this.scheduler.cancelExcept(wanted)
    this.cancelStaleRetries(wanted)
    this.advance()
    this.scheduleRetainedPrune()
  }

  wantedKeys(now) {
    const wanted = new Set(this.desired.keys())
    this.retainedUntil.forEach((expiresAt, key) => {
      if (expiresAt > now) {
        wanted.add(key)
      } else {
        this.retainedUntil.delete(key)
      }
    })
    return wanted
  }

  isWanted(key) {
    return this.desired.has(key) ||
      (this.retainedUntil.get(key) || 0) > Date.now()
  }

  scheduleRetainedPrune() {
    if (this.retainedTimer || !this.retainedUntil.size) {
      return
    }
    let next = Number.POSITIVE_INFINITY
    this.retainedUntil.forEach((expiresAt) => { next = Math.min(next, expiresAt) })
    this.retainedTimer = setTimeout(() => {
      this.retainedTimer = null
      const wanted = this.wantedKeys(Date.now())
      this.scheduler.cancelExcept(wanted)
      this.cancelStaleRetries(wanted)
      this.scheduleRetainedPrune()
    }, Math.max(1, next - Date.now()))
  }

  priorityForKey(key) {
    return this.requiredPriorities.get(key) || 0
  }

  schedule(key, tile, priority) {
    if (this.disposed || this.admissionBlocked.has(key)) return
    const generation = this.generation
    this.scheduler.enqueue(key, () => {
      // Reserve decoded-image and mipmapped GPU capacity before starting I/O.
      // The lease remains charged through fetch/decode, then becomes the cache
      // entry without a second allocation window.
      const reservation = this.cache.reserve(key, Math.ceil(this.estimatedTileBytes))
      if (!reservation) {
        this.admissionBlocked.add(key)
        this.blockedByCapacity = true
        return {promise: Promise.resolve(), abort() {}}
      }
      let url
      let task
      try {
        url = this.urlForTile(tile)
        task = imageTask(this.canvas, url, 15000, this.renderer.options.fetchTextures)
      } catch (error) {
        reservation.cancel()
        this.failed.set(key, tile)
        this.onDiagnostic('texture_request_failed', {
          key,
          message: error.message || String(error)
        })
        return {
          promise: Promise.resolve().then(() => this.scheduleAdvance()),
          abort() {}
        }
      }
      const promise = task.promise.then((image) => {
        if (generation !== this.generation || !this.isWanted(key)) {
          if (typeof image.close === 'function') image.close()
          return
        }
        const asset = {
          image,
          texture: null,
          width: Number(image.width) || 1,
          height: Number(image.height) || 1,
          url
        }
        const bytes = this.resourceBytes(asset.width, asset.height)
        if (bytes > this.estimatedTileBytes) {
          this.estimatedTileBytes = bytes
          if (this.renderer.options.onImageryCapacityChange) this.renderer.options.onImageryCapacityChange()
        }
        this.retries.delete(key)
        this.failed.delete(key)
        if (!reservation.resize(bytes) || !reservation.commit(asset)) {
          this.admissionBlocked.add(key)
          this.disposeAsset(asset)
          this.onDiagnostic('texture_admission_blocked', { key })
        }
        this.scheduleAdvance()
      }).catch((error) => {
        if (generation !== this.generation) {
          return
        }
        const message = error.message || String(error)
        if (/cancelled/.test(message) || error.name === 'AbortError' || !this.isWanted(key)) {
          return
        }
        const terminal = error.status === 404 || error.status === 410
        const attempt = (this.retries.get(key) || 0) + 1
        this.retries.set(key, attempt)
        if (!terminal && attempt <= this.maximumRetries) {
          this.scheduleRetry(key, tile, attempt)
          this.onDiagnostic('texture_retry', { key, attempt, message })
          this.renderer.requestRender()
          return
        }
        this.failed.set(key, tile)
        this.failureExpiry.set(key, terminal ? Infinity : Date.now() + 30000)
        this.onDiagnostic('texture_load_failed', { key, message })
        this.scheduleAdvance()
      }).finally(() => {
        const released = reservation.cancel()
        if (released) this.scheduleAdvance()
      })
      return {promise, abort: () => {
        task.abort()
        // Decode may finish after cancellation. Its promise closes late images;
        // the reservation stays charged until that work actually stops.
      }}
    }, priority)
  }

  scheduleRetry(key, tile, attempt) {
    if (this.retryTimers.has(key)) {
      return
    }
    const timer = setTimeout(() => {
      this.retryTimers.delete(key)
      if (this.isWanted(key) && !this.cache.has(key) &&
        !this.failed.has(key)) {
        this.schedule(key, tile, this.priorityForKey(key))
      }
    }, attempt * this.retryDelayMs)
    this.retryTimers.set(key, timer)
  }

  cancelStaleRetries(desired) {
    this.retryTimers.forEach((timer, key) => {
      if (!desired.has(key)) {
        clearTimeout(timer)
        this.retryTimers.delete(key)
      }
    })
    this.retries.forEach((value, key) => {
      if (!desired.has(key)) {
        this.retries.delete(key)
      }
    })
    this.failed.forEach((value, key) => {
      if ((this.failureExpiry.get(key) || Infinity) <= Date.now()) {
        this.failed.delete(key)
        this.failureExpiry.delete(key)
      }
    })
    if (this.failed.size > 1024) {
      for (const key of this.failed.keys()) {
        if (!desired.has(key)) { this.failed.delete(key); this.failureExpiry.delete(key) }
        if (this.failed.size <= 1024) break
      }
    }
  }

  retryFailed() {
    if (!this.failed.size && !this.retries.size) {
      return false
    }
    this.retryTimers.forEach((timer) => clearTimeout(timer))
    this.retryTimers.clear()
    this.retries.clear()
    this.failed.clear()
    this.failureExpiry.clear()
    this.advance()
    return true
  }

  uploadedTexture(asset) {
    return asset.texture || this.renderer.fallbackTexture
  }

  gpuReady(key) {
    const entry = this.cache.entries.get(key)
    return !!(entry && entry.value.texture && !this.renderer.contextLost)
  }

  processUploads(deadline) {
    if (this.renderer.contextLost) return
    const keys = new Set(this.currentRoots.keys())
    // Context recovery must restore the actual displayed cut, including fine
    // tiles retained beneath coarser planning targets. Keep uploads bounded.
    this.renderer.presentedTextures.forEach((tile, key) => keys.add(key))
    this.frontierGroups().forEach(group => {
      if (group.parentKey && !this.transitionGroupParents.has(group.parentKey)) return
      ;(group.allChildren || group.children).forEach((tile, key) => keys.add(key))
    })
    let uploaded = false
    let pending = false
    for (const key of keys) {
      const entry = this.cache.entries.get(key)
      if (!entry || entry.value.texture) continue
      if (monotonicNow() >= deadline) { pending = true; continue }
      const asset = entry.value
      asset.texture = this.renderer.uploadTexture(asset.image, asset.width, asset.height)
      uploaded = true
    }
    if (uploaded) this.advance()
    if (pending) this.renderer.requestRender()
  }

  beginFrame() {
    this.frameUsage = { exact: 0, fallback: 0, missing: 0 }
  }

  binding(cell, tile) {
    const asset = this.cache.get(common.textureKeyString(tile))
    if (!asset || !asset.texture || !textureTileContains(tile, cell)) return null
    return Object.assign({texture: asset.texture, resolvedTile: tile, resolvedLevel: tile.level,
      kind: tile.level === cell.level ? 'exact' : 'fallback'}, ancestorUvTransform(cell, tile))
  }

  get(tile, record = true) {
    const candidates = [tile].concat(ancestorTextureTiles(tile))
    for (let index = 0; index < candidates.length; ++index) {
      const candidate = candidates[index]
      const key = common.textureKeyString(candidate)
      if (!this.committedKeys.has(key) && !this.renderer.presentedTextures.has(key)) continue
      const asset = this.cache.get(key)
      if (!asset || !asset.texture) continue
      if (index === 0) {
        if (record) this.frameUsage.exact += 1
        return {
          texture: this.uploadedTexture(asset),
          scale: 1,
          offsetX: 0,
          offsetY: 0,
          exact: true,
          kind: 'exact',
          resolvedTile: candidate,
          resolvedLevel: tile.level
        }
      }
      const transform = ancestorUvTransform(tile, candidate)
      if (record) this.frameUsage.fallback += 1
      return Object.assign({
        texture: this.uploadedTexture(asset),
        exact: false,
        kind: 'fallback',
        resolvedTile: candidate,
        resolvedLevel: candidate.level
      }, transform)
    }
    if (record) this.frameUsage.missing += 1
    return {
      texture: this.renderer.fallbackTexture,
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      exact: false,
      kind: 'missing',
      resolvedLevel: -1
    }
  }

  restoreContext() {
    this.cache.values().forEach((asset) => {
      asset.texture = null
    })
    this.committedKeys.clear()
    this.advance()
  }

  setPaused(paused) {
    if (paused) {
      this.scheduler.pause()
      if (this.advanceTimer) clearTimeout(this.advanceTimer)
      if (this.retainedTimer) clearTimeout(this.retainedTimer)
      this.advanceTimer = null; this.retainedTimer = null
      this.retryTimers.forEach(timer => clearTimeout(timer))
      this.retryTimers.clear()
    } else {
      this.scheduler.resume()
      this.advance()
      this.scheduleRetainedPrune()
    }
  }

  disposeAsset(asset) {
    if (asset && asset.texture && this.renderer.gl) {
      this.renderer.gl.deleteTexture(asset.texture)
    }
    if (asset && asset.image && typeof asset.image.close === 'function') asset.image.close()
  }

  clear() {
    const maximumConcurrent = this.scheduler.maximumConcurrent
    const previousScheduler = this.scheduler
    this.generation += 1
    this.scheduler = new common.RequestScheduler(maximumConcurrent)
    previousScheduler.clear()
    if (this.retainedTimer) {
      clearTimeout(this.retainedTimer)
      this.retainedTimer = null
    }
    if (this.advanceTimer) {
      clearTimeout(this.advanceTimer)
      this.advanceTimer = null
    }
    this.retryTimers.forEach((timer) => clearTimeout(timer))
    this.retryTimers.clear()
    this.desired.clear()
    this.targetDesired.clear()
    this.retainedTargets.clear()
    this.requiredChildren.clear()
    this.requiredPriorities.clear()
    this.currentRoots.clear()
    this.committedKeys.clear()
    this.presentationKeys.clear()
    this.frontierKeys.clear()
    this.stagedKeys.clear()
    this.transitionGroupParents.clear()
    this.protectedKeys.clear()
    this.blockedByCapacity = false
    this.blockedGroupCount = 0
    this.blockedTileCount = 0
    this.transitionReserved = 0
    this.retries.clear()
    this.failed.clear()
    this.retainedUntil.clear()
    this.failureExpiry.clear()
    // An aborted browser decode can still own memory until its promise settles.
    // A source switch must not reuse those bytes for another simultaneous job.
    this.cache.clear({retainReservations: true})
    this.admissionBlocked.clear()
    this.pyramid.clear()
  }

  destroy() {
    this.disposed = true
    this.clear()
    this.scheduler.pause()
  }

  stats() {
    const capacity = this.cacheCapacity()
    let cachedDesired = 0
    this.desired.forEach((tile, key) => {
      if (this.cache.has(key)) cachedDesired += 1
    })
    const used = this.frameUsage.exact + this.frameUsage.fallback +
      this.frameUsage.missing
    let residentTarget = 0
    let cachedTarget = 0
    this.targetDesired.forEach((tile, key) => {
      if (this.cache.has(key)) residentTarget += 1
      if (this.cache.has(key) && this.committedKeys.has(key)) {
        cachedTarget += 1
      }
    })
    let cachedCoverage = 0
    this.coverageKeys.forEach((key) => {
      if (this.cache.has(key) && this.committedKeys.has(key)) {
        cachedCoverage += 1
      }
    })
    let cachedRoots = 0
    this.currentRoots.forEach((tile, key) => {
      if (this.cache.has(key) && this.committedKeys.has(key)) cachedRoots += 1
    })
    let blockedByFailure = false
    this.failed.forEach((tile, key) => {
      blockedByFailure = blockedByFailure || this.desired.has(key)
    })
    const scheduler = this.scheduler.stats()
    const coverageReady = this.coverageReady()
    const targetMissing = this.targetDesired.size - cachedTarget
    const stalledByCapacity = this.blockedByCapacity &&
      scheduler.active === 0 && scheduler.queued === 0 && targetMissing > 0
    const blockedAdmission = Array.from(this.admissionBlocked).some(key => this.desired.has(key))
    const state = blockedAdmission ? 'blocked-capacity' : blockedByFailure ? 'degraded'
      : (!coverageReady ? 'bootstrapping'
        : (targetMissing === 0 ? 'settled'
          : (stalledByCapacity ? 'blocked-capacity' : 'refining')))
    return Object.assign(this.cache.stats(), scheduler, {
      state,
      admissionBlocked: blockedAdmission,
      desired: this.desired.size,
      cachedDesired,
      desiredMissing: this.desired.size - cachedDesired,
      targetDesired: this.targetDesired.size,
      residentTarget,
      cachedTarget,
      targetMissing,
      supportDesired: Math.max(0,
        this.desired.size - this.targetDesired.size),
      rootDesired: this.currentRoots.size,
      cachedRoots,
      coverageReady,
      coarseCoverageReady: this.coarseCoverageReady(),
      coverageDesired: this.coverageKeys.size,
      cachedCoverage,
      committed: this.committedKeys.size,
      presentationTiles: this.presentationKeys.size,
      frontierTiles: this.frontierKeys.size,
      stagedTiles: this.stagedKeys.size,
      capacity,
      targetCapacity: this.targetCapacity(),
      transitionCapacity: this.transitionCapacity(),
      transitionGroups: this.transitionGroupParents.size,
      transitionReserved: this.transitionReserved,
      protected: this.protectedKeys.size,
      limitedByCapacity: this.targetDesired.size > this.targetCapacity(),
      limitedByPhysicalCapacity: this.targetDesired.size > capacity,
      blockedByCapacity: this.blockedByCapacity,
      blockedGroupCount: this.blockedGroupCount,
      blockedTileCount: this.blockedTileCount,
      blockedByFailure,
      failed: this.failed.size,
      fallbackRatio: used ? this.frameUsage.fallback / used : 0,
      missingRatio: used ? this.frameUsage.missing / used : 0,
      idle: scheduler.active === 0 && scheduler.queued === 0
    })
  }
}

module.exports = { TextureStore, textureByteSize, isPowerOfTwo }
