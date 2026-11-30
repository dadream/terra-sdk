'use strict'

const {FramePipeline} = require('../runtime/frame_pipeline')
const {ImageryAdapter} = require('../imagery/terra_imagery_adapter')
const {cameraSnapshot} = require('../camera/terra_camera_snapshot')
const {depthEncoding, projectionMatrix} = require('../camera/depth_encoding')
const {sharedTables, explicitUV, layoutKey, planLayout, buildLayout} = require('./layout_assets')
const {TerrainNavigation, TerrainWork} = require('./terrain_navigation')
const {projectedTexelBound} = require('./imagery_error')
const {GroundGrid} = require('./ground_grid')
const {TerrainHeightQueries} = require('./terrain_height_queries')
const {groundEnvelope} = require('./ground_envelope')
const {rgbaBytes} = require('../imagery/texture_bytes')

const tileId = tile => [tile.level, tile.row, tile.column].join('/')

function quadrantBinding(adapter, draw, quadrant, level) {
  const [depth, row, column] = draw.anchor
  if (depth < 27) return adapter.bind({level: depth + 1, row: row * 2 + (quadrant >> 1),
    column: column * 2 + (quadrant % 2)}, level)
  const bound = adapter.bind({level: depth, row, column}, level), scale = bound.uvScale / 2
  return {...bound, uvScale: scale, uvOffset: [bound.uvOffset[0] + (quadrant % 2) * scale,
    bound.uvOffset[1] + (quadrant >> 1) * scale]}
}

// The numeric capture retains the entire closed topology. Under geometry
// pressure the GPU can hold its visible projection and the complete roots.
class TerrainScene {
  constructor({manifest, imagery, recordUrl, tileUrl, maximumTileBytes, targetPixelError = 1.25, maximumTiles = 96, onState = () => {},
    onFrame = () => {}, requestPresentation = null, mipmaps = false, shaded = false, imageTransport, ...options}) {
    this.adapter = new ImageryAdapter(imagery)
    if (!manifest || !Number.isFinite(manifest.radius) || manifest.radius < 0 || typeof tileUrl !== 'function' ||
        !Number.isInteger(maximumTileBytes) || maximumTileBytes < 1 ||
        !Number.isInteger(maximumTiles) || maximumTiles < imagery.level_zero_rows * imagery.level_zero_columns)
      throw Error('Invalid terrain scene configuration')
    this.manifest = manifest; this.resolveTile = tileUrl; this.maximumTileBytes = maximumTileBytes
    this.targetPixelError = targetPixelError; this.maximumTiles = maximumTiles; this.onFrame = onFrame; this.onState = onState
    this.shaded = shaded; this.requestPresentation = requestPresentation; this.mipmaps = mipmaps && !!options.renderHAL.webgl2
    this.specs = new WeakSet(); this.serial = 0; this.imageryVersion = 0
    this.frame = null; this.frameTask = null; this.paused = false; this.closed = false
    this.imageryJobs = new Set(); this.imageryWork = null; this.roots = new Map(); this.retiredSources = new Set()
    this.pipeline = new FramePipeline({...options, validateCut: spec => this.specs.has(spec)})
    this.tasks = options.tasks
    this.source = this.pipeline.createSource(manifest.datasetId)
    this.imageTransport = imageTransport || options.transport
    this.images = this.pipeline.createSource(imagery.id, this.imageTransport)
    this.committedImages = null; this.missingTiles = new Set()
    this.groundGrid = new GroundGrid(this)
    this.heightQueries = new TerrainHeightQueries(this, recordUrl)
    this.unsubscribe = this.pipeline.onSurfaceChange(event => {
      if (event === 'lost') {
        this.groundGrid.cancel(); this.cancelImagery(); this.cancelFrame()
      } else if (event === 'restored') {
        if (this.view) this.pipeline.renderHAL.setViewport(this.view.width, this.view.height)
      } else this.scheduleFrame()
    })
    this.navigation = new TerrainNavigation({pipeline: this.pipeline, source: this.source, recordUrl, rootFragments: manifest.radius ? 16 : 2,
      publish: (cut, root, work, version) => this.publish(cut, root, work, version, false),
      onState: status => {
        this.onState(status)
        if (this.shaded && (status.phase === 'settled' || status.phase === 'limited' && this.navigation.displayVersion === status.version))
          this.groundGrid.update(this.view)
      }})
  }
  preview(camera) {
    if (this.closed) throw Error('Terrain scene is destroyed')
    if (this.groundGrid.work) this.groundGrid.cancel()
    this.cancelImagery()
    const snapshot = cameraSnapshot(this.manifest, {distance: camera.range, targetHeightMeters: camera.targetHeight,
      model: camera.model === 1 || camera.model === 'eye' ? 'eye' : 'orbit', longitudeDegrees: camera.longitude,
      latitudeDegrees: camera.latitude, x: camera.longitude, y: camera.latitude, yawRadians: camera.yaw || 0, tiltRadians: camera.tilt || 0},
    {width: camera.width, height: camera.height, fovRadians: camera.verticalFov || Math.PI / 6})
    const depth = depthEncoding(snapshot, this.pipeline.renderHAL.webgl2 || this.pipeline.renderHAL.fragmentDepth)
    if ((!this.view || this.view.width !== camera.width || this.view.height !== camera.height) && !this.pipeline.surfaceLost)
      this.pipeline.renderHAL.setViewport(camera.width, camera.height)
    this.snapshot = snapshot; this.view = {...camera}
    this.previewVersion = null
    const tangent = Math.tan((camera.verticalFov || Math.PI / 6) / 2)
    this.frame = {projectionScale: [camera.height / (camera.width * tangent), 1 / tangent], projection: projectionMatrix(snapshot, depth), eyeOrigin: snapshot.cameraPosition, logDepth: depth.factor,
      cull: 'cw', visible: draw => draw.viewVersion !== this.previewVersion || draw.visible}
    this.scheduleFrame()
    return snapshot
  }
  setView(camera, threshold, budget = {}) {
    this.preview(camera)
    const imageryBudget = {maximumImageryAnchorDepth: Math.max(0, this.adapter.maximumDepth - 1),
      imageryAnchorSpan: 2 * this.adapter.source.tile_size * this.targetPixelError * 2 * Math.tan((camera.verticalFov || Math.PI / 6) / 2) / camera.height}
    this.navigation.setView(camera, threshold, {...imageryBudget, ...budget})
    this.frame.viewVersion = this.previewVersion = this.navigation.version
  }
  scheduleFrame() {
    if (this.closed || this.paused || !this.frame || this.frameTask !== null || this.pipeline.surfaceLost) return
    if (this.requestPresentation) { this.requestPresentation(); return }
    this.frameTask = this.tasks.scheduleFrame(time => {
      this.frameTask = null
      try { this.render(time) }
      catch (error) { this.onState({phase: 'failed', error}); this.pause() }
    })
  }
  render(time) {
    if (this.closed || this.paused || !this.frame || this.pipeline.surfaceLost) return false
    const submitted = this.pipeline.renderFrame({...this.frame, time, environment: this.environment, debug: this.debug,
      radius: this.manifest.radius, snapshot: this.snapshot, overlays: this.overlays})
    if (submitted) { this.submitted = this.pipeline.lastDrawCount; this.onFrame(this.snapshot, time); if (this.pipeline.fading) this.scheduleFrame() }
    return submitted
  }
  cancelFrame() {
    if (this.frameTask !== null) this.tasks.cancelFrame(this.frameTask)
    this.frameTask = null
  }
  texture(binding) {
    const adapter = this.adapter, tile = binding.resource, size = adapter.source.tile_size
    const key = 'imagery/' + this.imageryVersion + '/' + tileId(tile)
    return {key, kind: 'texture', bytes: rgbaBytes(size, size, this.mipmaps), mipmaps: this.mipmaps, width: size, height: size,
      imageRequest: {key, source: this.images, url: this.resolveTile(adapter.requestTile(tile)), maxBytes: this.maximumTileBytes,
        limits: {maximumBytes: this.maximumTileBytes, maximumDimension: size, maximumPixels: size * size,
          expectedWidth: size, expectedHeight: size}}}
  }
  async layouts(capture, work, leases) {
    const shared = await work.wait(sharedTables(this.pipeline, this.source)), unique = new Map()
    try {
      await work.wait(this.tasks.runBackground((function* () {
        let count = 0
        for (const draw of capture.draws) {
          const key = layoutKey(draw)
          if (!unique.has(key)) unique.set(key, draw)
          if (++count % 32 === 0) yield
        }
      })()))
      for (const [key, draw] of unique) {
        work.check()
        let uv, plan
        try {
          if (draw.uvPattern === 0xffffffff) uv = await work.wait(explicitUV(this.pipeline, this.source, capture, draw))
          plan = await work.wait(planLayout(this.pipeline, this.source, shared, draw.uvPattern, uv))
          leases.set(key, await work.wait(buildLayout(this.pipeline, this.source, plan, draw.uvPattern)))
        } finally { if (plan) plan.release(); if (uv) uv.release() }
      }
    } finally { shared.release() }
  }
  *build(capture, layouts, root, version, fine, viewRestricted = false) {
    const resources = new Map(), draws = [], tiles = new Set(), adapter = this.adapter
    // Geometry and imagery can publish at different rates. Rebind each new
    // quadrant to its finest displayed ancestor in the active source.
    const displayed = this.pipeline.displayedCut && this.pipeline.displayedCut.spec
    const resident = !root && displayed && displayed.images === this.images && displayed.tiles
    let imageryError = 0, sourceLimited = false, tileLimited = false, fade = false
    const buffer = (key, data, target = 'vertex') => {
      if (!resources.has(key)) resources.set(key, {key, kind: 'buffer', bytes: data.byteLength, target, *prepare() { return {data} }})
      return key
    }
    const bindingForDraw = binding => {
      const texture = this.texture(binding)
      if (!resources.has(texture.key)) resources.set(texture.key, texture)
      return {texture: texture.key, rect: [binding.uvScale, binding.uvScale, ...binding.uvOffset]}
    }
    // Price every permanent root before assigning detail. Offscreen members
    // keep the same globe coverage when input changes before the next cut.
    for (let row = 0; row < adapter.source.level_zero_rows; ++row)
      for (let column = 0; column < adapter.source.level_zero_columns; ++column) tiles.add(tileId({level: 0, row, column}))
    for (const draw of capture.draws) {
      if (viewRestricted && !draw.visible) continue
      const key = layoutKey(draw), layout = layouts.get(key).value.buffers
      const shading = this.shaded ? {origin: draw.origin, globe: this.manifest.radius > 0} : null
      const quote = this.pipeline.core.geometryQuote(layout, shading)
      const position = 'position/' + [draw.level, ...draw.id, draw.fragment, draw.heightRevision, key, this.shaded ? 16 : 12].join('/')
      resources.set(position, {key: position, kind: 'buffer', target: 'vertex', bytes: quote.bytes, workspaceBytes: quote.workspaceBytes,
        prepare: () => this.pipeline.core.prepareGeometry(capture, draw.slot, layout, shading)})
      const metric = this.pipeline.geometryMetric(this.source, position), bindings = [], previous = []
      const errorAt = (q, binding) => projectedTexelBound(metric, q, draw.origin, this.snapshot, this.view, binding, adapter.source.tile_size)
      for (let quadrant = 0; quadrant < 4; ++quadrant) {
        const ceiling = Math.min(draw.anchor[0] + adapter.levelOffset + 1, adapter.source.maximum_level)
        const bind = level => quadrantBinding(adapter, draw, quadrant, level)
        let ancestorLevel = resident ? ceiling : 0
        while (ancestorLevel && !resident.has(tileId(bind(ancestorLevel).resource))) --ancestorLevel
        const ancestor = bind(ancestorLevel)
        let level = fine ? 0 : ancestorLevel, bound = fine ? bind(0) : ancestor
        while (fine && draw.visible && level < ceiling && errorAt(quadrant, bound) > this.targetPixelError)
          bound = bind(++level)
        const desired = level
        while (level && !tiles.has(tileId(bound.resource)) && tiles.size >= this.maximumTiles)
          bound = bind(--level)
        while (level && this.missingTiles.has(tileId(bound.resource))) bound = bind(--level)
        if (draw.visible) {
          const actual = errorAt(quadrant, bound)
          imageryError = Math.max(imageryError, actual)
          tileLimited = tileLimited || level < desired
          sourceLimited = sourceLimited || level === adapter.source.maximum_level && actual > this.targetPixelError
        }
        tiles.add(tileId(bound.resource))
        const current = bindingForDraw(bound)
        bindings.push(current)
        if (fine) {
          const old = bindingForDraw(ancestor)
          previous.push(old)
          fade = fade || old.texture !== current.texture
        }
      }
      draws.push({positions: position, uv: buffer('uv/' + key, layout.uv), cell: buffer('cell/' + key, layout.cells),
        indices: buffer('index/' + key, layout.indices, 'index'), count: layout.indices.length, vertexCount: layout.uv.length / 2,
        cellType: 'uint8', shaded: this.shaded, worldOrigin: draw.origin, origin: draw.origin, bindings, previous: fine ? previous : undefined, visible: draw.visible, viewVersion: root ? -1 : version})
      yield
    }
    if (!root && !viewRestricted && this.pipeline.rootCut) {
      let bytes = 0
      for (const row of resources.values()) if (row.kind === 'buffer') bytes += row.bytes
      for (const row of this.pipeline.rootCut.spec.resources)
        if (row.kind === 'buffer' && !resources.has(row.key)) bytes += row.bytes
      if (bytes > this.pipeline.maximumGeometryBytes && capture.draws.some(draw => draw.visible) && capture.draws.some(draw => !draw.visible))
        return yield* this.build(capture, layouts, root, version, fine, true)
    }
    return {id: String(++this.serial), revision: capture.revision, tiles, images: this.images, fade, groundCapture: capture, viewRestricted, viewVersion: root ? -1 : version,
      imageryError: Number.isFinite(imageryError) ? imageryError : null, tileLimited, sourceLimited,
      achievedError: !root && this.navigation.latest ? this.navigation.latest.feasibleThreshold : null, source: this.source, resources: [...resources.values()], cpuAssets: [...layouts.values()],
      draws, release: () => capture.release()}
  }
  async publish(cut, root, work, version, fine) {
    work.check()
    if (!fine) this.cancelImagery()
    const capture = cut.retain(), layouts = new Map(), images = this.images
    let transferred = false
    try {
      await this.layouts(capture, work, layouts)
      let spec = await work.wait(this.tasks.runBackground(this.build(capture, layouts, root, version, fine)))
      if (fine) {
        const checked = new Set()
        for (;;) {
          let missing = false
          for (const row of spec.resources) {
            const request = row.imageRequest
            if (!request || this.roots.has(row.key) || checked.has(row.key)) continue
            checked.add(row.key)
            let ok = false
            for (let attempt = 0; attempt < 2; ++attempt) {
              work.check()
              let input
              try {
                input = await work.wait(this.pipeline.request(request))
                ok = input.status === 200
                if (ok || input.status < 500) break
              } catch (error) {
                work.check()
                if (error.retryable || error.code === 'core_fatal') throw error
              } finally { if (input) input.release({cache: ok}) }
            }
            if (!ok) {
              this.missingTiles.add(row.key.split('/').slice(2).join('/')); missing = true
            }
          }
          if (!missing) break
          spec = await work.wait(this.tasks.runBackground(this.build(capture, layouts, root, version, fine)))
        }
      }
      if (root) for (const row of spec.resources) {
        if (!row.imageRequest || this.roots.has(row.key)) continue
        const lease = await work.wait(this.pipeline.request(row.imageRequest))
        if (lease.status !== 200) { lease.release({cache: false}); throw Error('Root imagery returned HTTP ' + lease.status) }
        this.roots.set(row.key, lease)
      }
      if (root && this.shaded) {
        const dimension = this.manifest.patchDimension
        const nativePositions = 12 * (dimension + 1) * (dimension + 2) / 2
        let rootBytes = 0, largestPositions = nativePositions
        for (const resource of spec.resources) {
          if (resource.kind !== 'buffer') continue
          rootBytes += resource.bytes
          if (resource.key.startsWith('position/')) largestPositions = Math.max(largestPositions, resource.bytes)
        }
        // The native LOD model charges xyz floats. The renderer also retains
        // roots and expands vertices for quadrant seams and packed normals.
        this.navigation.nativeMeshBudget = Math.max(1, Math.floor((this.pipeline.maximumGeometryBytes - rootBytes) *
          nativePositions / largestPositions))
      }
      work.check(); this.specs.add(spec)
      const stage = this.pipeline.stageCut(spec, {root})
      transferred = true
      await work.wait(stage)
      if (!root && !fine && version === this.navigation.version) this.refineImagery(capture, version)
      if (root && images === this.images) { this.committedImages = images; this.retirePreviousSources() }
    } finally {
      for (const lease of layouts.values()) lease.release()
      if (!transferred) capture.release()
    }
  }
  refineImagery(cut, version) {
    const work = new TerrainWork()
    this.imageryWork = work
    const job = this.publish(cut, false, work, version, true).catch(error => {
      if (error.name !== 'AbortError') this.onState({phase: 'imagery-limited', error})
    }).finally(() => { this.imageryJobs.delete(job); if (this.imageryWork === work) this.imageryWork = null })
    this.imageryJobs.add(job)
  }
  cancelImagery() { if (this.imageryWork) this.imageryWork.cancel() }
  queryTerrain(x, y, options) { return this.heightQueries.query(x, y, options) }
  capturedDraw(held, slot) {
    // Draws are ordered by native slot but may omit invalid fragments.
    let low = 0, high = held.draws.length - 1
    while (low < high) {
      const mid = (low + high) >>> 1
      if (held.draws[mid].slot < slot) low = mid + 1; else high = mid
    }
    const draw = held.draws[low]
    if (!draw || draw.slot !== slot) throw Error('Ground sample does not belong to its captured cut')
    return draw
  }
  async queryGround(longitude, latitude, options = {}) {
    const cut = this.pipeline.displayedCut && this.pipeline.displayedCut.spec.groundCapture
    if (!cut || this.closed) return {status: 'pending', heightMeters: null, envelope: groundEnvelope(this.manifest, [longitude, latitude])}
    const held = cut.retain()
    let cancel
    try {
      const job = this.pipeline.core.queryHeight(held, longitude, latitude), signal = options.signal
      cancel = () => job.cancel()
      if (signal) { signal.addEventListener('abort', cancel); if (signal.aborted) cancel() }
      const value = await job.promise
      if (!value) return {status: 'unavailable', heightMeters: null}
      const draw = this.capturedDraw(held, value.slot)
      const result = {datasetId: this.manifest.datasetId, contentRevision: this.manifest.contentRevision, longitude, latitude,
        status: 'approximate', heightMeters: value.heightMeters, maximumMeters: draw.maximum, minimumMeters: draw.minimum,
        dataLevel: draw.dataLevel, geometryLevel: draw.level, sampleSpacingMeters: draw.sampleSpacingMeters, revision: held.revision}
      result.envelope = groundEnvelope(this.manifest, [longitude, latitude], result)
      return result
    } finally {
      if (options.signal && cancel) options.signal.removeEventListener('abort', cancel)
      held.release()
    }
  }
  setImagerySource(descriptor, tileUrl) {
    const adapter = new ImageryAdapter(descriptor)
    if (typeof tileUrl !== 'function' || this.closed) throw Error('Invalid imagery source')
    if (this.images !== this.committedImages) {
      const prefix = 'imagery/' + this.imageryVersion + '/'
      for (const [key, lease] of this.roots) if (key.startsWith(prefix)) { lease.release({cache: false}); this.roots.delete(key) }
      this.pipeline.releaseSource(this.images)
    } else this.retiredSources.add(this.images)
    const source = this.pipeline.createSource(descriptor.id, this.imageTransport)
    this.missingTiles.clear(); this.cancelImagery(); if (this.navigation.work) this.navigation.work.cancel()
    this.images = source; this.adapter = adapter; this.resolveTile = tileUrl
    ++this.imageryVersion; this.navigation.restore = true; this.navigation.invalidate()
  }
  retirePreviousSources() {
    for (const source of this.retiredSources) this.pipeline.releaseSource(source)
    this.retiredSources.clear()
    const prefix = 'imagery/' + this.imageryVersion + '/'
    for (const [key, lease] of this.roots) if (!key.startsWith(prefix)) { lease.release({cache: false}); this.roots.delete(key) }
  }
  retry() { this.missingTiles.clear(); this.navigation.invalidate() }
  pause() { this.paused = true; this.groundGrid.cancel(); this.cancelFrame(); this.cancelImagery(); this.navigation.pause() }
  resume() { this.paused = false; this.navigation.resume(); this.scheduleFrame() }
  async whenIdle() { await this.navigation.whenIdle(); await Promise.all(this.imageryJobs); return this.navigation.phase }
  destroy() {
    if (!this.closing) {
      this.closed = true; this.cancelFrame(); this.unsubscribe(); this.cancelImagery()
      this.closing = (async () => {
        await Promise.all([this.heightQueries.destroy(), this.groundGrid.destroy(), this.navigation.destroy(), ...this.imageryJobs])
        for (const lease of this.roots.values()) lease.release({cache: false})
        this.roots.clear(); await this.pipeline.destroy()
      })()
    }
    return this.closing
  }
}

module.exports = {TerrainScene, quadrantBinding}
