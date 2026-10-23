'use strict'

// Opt-in observation of the real producer. Keep only IDs/times/counters, never
// payload ownership; no additional timers, GPU queries, requests or retries.
function installPipelineTrace(renderer, now, bitmapHost = typeof window === 'object' ? window : null) {
  const trace = {schema:'terra.static-pipeline.v1', limit:4096, truncated:false,
    images:[], attempts:[], batches:[], groups:[], samples:[], work:{}}
  const restores = [], reservations = new WeakMap(), assets = new WeakMap(), images = new WeakMap()
  const attempts = new Map(), latest = new Map(), batches = new WeakMap(), groups = new WeakMap()
  const blobs = new WeakMap()
  const store = renderer.textures
  let closed = false
  const append = (name, row) => {
    if (closed) return null
    if (trace[name].length >= trace.limit) {trace.truncated = true; return null}
    trace[name].push(row); return row
  }
  const wrap = (object, name, operation) => {
    const descriptor = Object.getOwnPropertyDescriptor(object, name), original = object[name]
    if (typeof original !== 'function') throw Error('Missing trace boundary: ' + name)
    object[name] = function(...args) { return operation.call(this, original, args) }
    restores.push(() => {
      if (descriptor) Object.defineProperty(object, name, descriptor)
      else delete object[name]
    })
  }
  const groupRow = group => {
    if (!group || !group.future || groups.has(group)) return groups.get(group)
    const row = append('groups', {keys:Array.from(group.future.keys()), startedMs:now()})
    if (row) groups.set(group, row)
    return row
  }
  const work = (name, start) => {
    const key = name + ':' + Math.floor(start / 1000)
    const row = trace.work[key] || (trace.work[key] = {name, second:Math.floor(start / 1000), count:0, wallMs:0, maxMs:0})
    const duration = now() - start
    ++row.count; row.wallMs += duration; row.maxMs = Math.max(row.maxMs, duration)
  }
  if (bitmapHost && typeof bitmapHost.createImageBitmap === 'function') {
    wrap(bitmapHost, 'createImageBitmap', function(fn, args) {
      const row = blobs.get(args[0])
      if (row) row.bitmapCalledMs = now()
      const result = fn.apply(this, args)
      if (row) result.then(() => {if (!closed) row.bitmapObservedMs = now()},
        () => {if (!closed) row.bitmapFailedMs = now()})
      return result
    })
  }
  wrap(renderer, 'advanceResources', function(fn, args) {
    const start = now()
    try {return fn.apply(this, args)} finally {work('resources', start)}
  })
  wrap(store, 'reserveRequest', function(fn, args) {
    const key = args[0]
    let row = attempts.get(key)
    if (!row) {
      row = append('attempts', {key, firstMs:now(), refused:{}})
      if (row) attempts.set(key, row)
    }
    const result = fn.apply(this, args)
    if (result) reservations.set(result, key)
    else if (row) {
      const reason = this.preparationWaiting.has(key) ? 'preparation' :
        this.inputBlocked.has(key) ? 'input' : 'other'
      row.refused[reason] = (row.refused[reason] || 0) + 1
      row.lastRefusedMs = now()
    }
    return result
  })
  wrap(store, 'requestAsset', function(fn, args) {
    const row = append('images', {key:reservations.get(args[1]), requestMs:now()})
    if (row) latest.set(row.key, row)
    const result = fn.apply(this, args)
    if (row) result.promise.then(asset => {
      if (closed) return
      row.bodyMs = now(); assets.set(asset, row)
      if (asset.blob) blobs.set(asset.blob, row)
    }, error => {if (!closed) {row.failedMs = now(); row.failure = error.name || 'Error'}})
    return result
  })
  wrap(store, 'prepareAsset', function(fn, args) {
    const before = this.preparations.get(args[1]), result = fn.apply(this, args), task = this.preparations.get(args[1])
    const row = assets.get(args[1].value)
    if (row && task && task !== before && task.entry === args[1]) row.decodeStartMs = now()
    return result
  })
  wrap(store, 'finishPreparation', function(fn, args) {
    const asset = args[0].entry.value, row = assets.get(asset)
    if (row && asset.image) {row.decodedMs = now(); images.set(asset.image, row)}
    return fn.apply(this, args)
  })
  wrap(renderer, 'uploadTexture', function(fn, args) {
    const row = images.get(args[0])
    if (!row) return fn.apply(this, args)
    const publish = args[3], cancel = args[4]
    args[3] = function(...values) {if (!closed) row.gpuMs = now(); return publish.apply(this, values)}
    args[4] = function(...values) {if (!closed) row.cancelledUploadMs = now(); return cancel.apply(this, values)}
    const submitted = now(), result = fn.apply(this, args)
    if (result !== false) row.uploadMs = submitted
    else row.rejectedUploads = (row.rejectedUploads || 0) + 1
    return result
  })
  wrap(renderer.submissions, 'submit', function(fn, args) {
    const batch = args[0], labels = {}
    for (const item of batch.items) labels[item.label] = (labels[item.label] || 0) + 1
    const result = fn.apply(this, args)
    if (this.batches.includes(batch)) {
      const row = append('batches', {submittedMs:now(), drawn:Boolean(args[1]), labels,
        budget:batch.budget ? {...batch.budget} : null})
      if (row) batches.set(batch, row)
    }
    return result
  })
  wrap(renderer.submissions, 'poll', function(fn, args) {
    const complete = args[0]
    args[0] = function(batch) {
      const row = batches.get(batch)
      if (row && !closed) row.completedMs = now()
      return complete.apply(this, arguments)
    }
    return fn.apply(this, args)
  })
  wrap(renderer, 'renderSurface', function(fn, args) {
    const start = now(), result = fn.apply(this, args)
    work('render', start)
    if (this.surfaceDrawn) for (const key of this.presentedTextures.keys()) {
      const row = latest.get(key)
      if (row && row.gpuMs !== undefined && row.displayMs === undefined) row.displayMs = now()
    }
    return result
  })
  wrap(renderer.partitionGroups, 'prepareImagery', function(fn, args) {
    const result = fn.apply(this, args)
    groupRow(this.current)
    return result
  })
  wrap(renderer.partitionGroups, 'price', function(fn, args) {
    const row = groupRow(args[0]); if (row) row.selectionMs = now()
    return fn.apply(this, args)
  })
  wrap(renderer.partitionGroups, 'fund', function(fn, args) {
    const result = fn.apply(this, args), row = groupRow(args[0])
    if (row && args[0].pool) row.fundedMs = now()
    return result
  })
  return {
    trace,
    sample() {
      const counts = {encoded:0, ready:0, uploading:0, gpu:0}
      for (const entry of store.cache.entries.values()) {
        const asset = entry.value
        ++counts[asset.texture ? 'gpu' : asset.uploading ? 'uploading' : asset.image ? 'ready' : 'encoded']
      }
      append('samples', {timeMs:now(), ...counts, decoding:store.preparations.size,
        requests:store.scheduler.active.size, queued:store.scheduler.queued.size,
        waitingPreparation:store.preparationWaiting.size, waitingInput:store.inputBlocked.size,
        partitions:renderer.partitionQueue.length, partitionUploads:renderer.partitionUploads.length,
        group:Boolean(renderer.partitionGroups.current), worldPreparing:Boolean(renderer.worldDisplay.job),
        renderRequested:renderer.renderRequested, resourcesRequested:renderer.resourcesRequested,
        inputBytes:store.inputBytes, pipelineBytes:store.pipelineBytes(),
        uploads:renderer.submissions.uploading, display:renderer.submissions.batches.some(batch => batch.drawn)})
    },
    close() {if (!closed) {closed = true; restores.reverse().forEach(restore => restore())}}
  }
}
if (typeof module !== 'undefined') module.exports = {installPipelineTrace}
else window.TerraStaticPipeline = {installPipelineTrace}
