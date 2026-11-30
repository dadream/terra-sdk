'use strict'

const {FramePipeline} = require('../runtime/frame_pipeline')
const {ImageryAdapter} = require('../imagery/terra_imagery_adapter')
const {cameraSnapshot} = require('../camera/terra_camera_snapshot')
const {depthEncoding, projectionMatrix} = require('../camera/depth_encoding')
const {sharedTables, explicitUV, layoutKey, planLayout, buildLayout} = require('./layout_assets')
const {TerrainNavigation, TerrainWork} = require('./terrain_navigation')
const {projectedTexelBound, fragmentBounds, frustumVisibility} = require('./imagery_error')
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
    onFrame = () => {}, requestPresentation = null, mipmaps = false, shaded = false, preferVisible = false, imageTransport, ...options}) {
    this.adapter = new ImageryAdapter(imagery)
    if (!manifest || !Number.isFinite(manifest.radius) || manifest.radius < 0 || typeof tileUrl !== 'function' ||
        !Number.isInteger(maximumTileBytes) || maximumTileBytes < 1 ||
        !Number.isInteger(maximumTiles) || maximumTiles < imagery.level_zero_rows * imagery.level_zero_columns)
      throw Error('Invalid terrain scene configuration')
    this.manifest = manifest; this.resolveTile = tileUrl; this.maximumTileBytes = maximumTileBytes
    this.targetPixelError = targetPixelError; this.maximumTiles = maximumTiles; this.onFrame = onFrame; this.onState = onState
    this.preferVisible = preferVisible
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
      publish: (cut, root, work, version, error) => this.publish(cut, root, work, version, false, error),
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
    const inView = frustumVisibility(snapshot.projectionView)
    this.frame = {projectionScale: [camera.height / (camera.width * tangent), 1 / tangent], projection: projectionMatrix(snapshot, depth), eyeOrigin: snapshot.cameraPosition, logDepth: depth.factor,
      // Moving an orbit camera forward along the same optical axis produces
      // a sub-frustum. Keep its detail over the permanent root coverage.
      reusesProjection: spec => {
        const past=spec.camera
        return past && !camera.model && camera.model===past.model && camera.range<=past.range &&
          Math.abs(camera.longitude-past.longitude)<1e-10 && Math.abs(camera.latitude-past.latitude)<1e-10 &&
          camera.targetHeight===past.targetHeight && camera.yaw===past.yaw && camera.tilt===past.tilt &&
          camera.width===past.width && camera.height===past.height && camera.verticalFov===past.verticalFov
      },
      cull: 'cw', visible: draw => draw.viewVersion === this.previewVersion ? draw.visible : inView(draw.bounds)}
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
  texture(tile, key) {
    const adapter = this.adapter, size = adapter.source.tile_size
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
  *build(capture, layouts, root, version, fine, unavailable, firstTiles = null, viewRestricted = false, tileLimit = this.maximumTiles, allocationError = this.targetPixelError) {
    const resources = new Map(), draws = [], tiles = new Set(), adapter = this.adapter
    // Geometry and imagery can publish at different rates. Rebind each new
    // quadrant to its finest displayed ancestor in the active source.
    const displayed = this.pipeline.displayedCut && this.pipeline.displayedCut.spec
    const resident = !root && displayed && displayed.images === this.images && displayed.tiles
    let residentLevel = 0
    if (resident) for (const id of resident) residentLevel = Math.max(residentLevel, parseInt(id, 10))
    let imageryError = 0, sourceLimited = false, tileLimited = false, fade = false, oversubscribed = false
    const buffer = (key, data, target = 'vertex') => {
      if (!resources.has(key)) resources.set(key, {key, kind: 'buffer', bytes: data.byteLength, target, *prepare() { return {data} }})
      return key
    }
    const bindingForDraw = binding => {
      const key = 'imagery/' + this.imageryVersion + '/' + tileId(binding.resource)
      if (!resources.has(key)) resources.set(key, this.texture(binding.resource, key))
      return {texture: key, rect: [binding.uvScale, binding.uvScale, ...binding.uvOffset]}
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
      for (let quadrant = 0; quadrant < 4; ++quadrant) {
        const ceiling = Math.min(draw.anchor[0] + adapter.levelOffset + 1, adapter.source.maximum_level)
        const unitError = draw.visible ? projectedTexelBound(metric, quadrant, draw.origin, this.snapshot, this.view,
          {uvScale: 1}, adapter.source.tile_size) : 0
        const bind = level => quadrantBinding(adapter, draw, quadrant, level)
        let ancestorLevel = Math.min(residentLevel, ceiling)
        while (ancestorLevel && !resident.has(tileId(bind(ancestorLevel).resource))) --ancestorLevel
        const ancestor = bind(ancestorLevel)
        let level = fine ? 0 : ancestorLevel, bound = fine ? bind(0) : ancestor
        if (fine && draw.visible && unitError > allocationError * bound.uvScale) {
          level = Math.min(ceiling, Math.ceil(Math.log2(unitError / (bound.uvScale * allocationError))))
          bound = bind(level)
        }
        while (firstTiles && level>ancestorLevel && !firstTiles.has(tileId(bound.resource))) bound=bind(--level)
        const desired = level
        while (level && !tiles.has(tileId(bound.resource)) && tiles.size >= tileLimit)
          bound = bind(--level)
        if (level < desired) oversubscribed = true
        while (level && unavailable.has(tileId(bound.resource))) bound = bind(--level)
        if (draw.visible) {
          const actual = unitError / bound.uvScale
          imageryError = Math.max(imageryError, actual)
          tileLimited = tileLimited || level < desired || allocationError > this.targetPixelError && level < ceiling && actual > this.targetPixelError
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
    if (!root && this.pipeline.rootCut) {
      let geometryBytes = 0
      const rootTextures = new Set()
      for (const row of resources.values()) if (row.kind === 'buffer') geometryBytes += row.bytes
      for (const row of this.pipeline.rootCut.spec.resources) {
        if (row.kind === 'texture') rootTextures.add(row.key)
        else if (!resources.has(row.key)) geometryBytes += row.bytes
      }
      const tileBytes = rgbaBytes(adapter.source.tile_size, adapter.source.tile_size, this.mipmaps)
      const slots = Math.floor(Math.min(this.pipeline.maximumTextureBytes,
        this.pipeline.maximumGpuBytes - geometryBytes) / tileBytes)
      const active = new Set([...tiles].map(id => 'imagery/' + this.imageryVersion + '/' + id))
      let permanent = 0
      for (const key of rootTextures) if (!active.has(key)) ++permanent
      if (!viewRestricted && (geometryBytes > this.pipeline.maximumGeometryBytes || fine && active.size + permanent > slots) &&
          capture.draws.some(draw => draw.visible) && capture.draws.some(draw => !draw.visible))
        return yield* this.build(capture, layouts, root, version, fine, unavailable, firstTiles, true, tileLimit, allocationError)
      if (fine && active.size + permanent > slots && slots - permanent >= adapter.source.level_zero_columns * adapter.source.level_zero_rows)
        return yield* this.build(capture, layouts, root, version, fine, unavailable, firstTiles, viewRestricted, slots - permanent, allocationError)
      // A depth-first traversal can spend the last slot before reaching the
      // centre of the screen. Coarsen the common error allowance until the
      // entire view fits, while reporting error against the original target.
      if (oversubscribed && allocationError < this.targetPixelError * 2 ** adapter.source.maximum_level)
        return yield* this.build(capture, layouts, root, version, fine, unavailable, firstTiles, viewRestricted, tileLimit, allocationError * 2)
      // Reserve complete coverage and primary textures first. A superseded
      // fade texture may be retained only in the remaining funded slots.
      if (fade) {
        const keep = new Set([...rootTextures, ...active])
        fade = false
        for (const draw of draws) {
          for (let q = 0; q < draw.previous.length; ++q) {
            const old = draw.previous[q]
            if (keep.has(old.texture) || keep.size < slots) keep.add(old.texture)
            else draw.previous[q] = draw.bindings[q]
            if (draw.previous[q].texture !== draw.bindings[q].texture) fade = true
          }
          yield
        }
        for (const [key,row] of resources) if (row.kind === 'texture' && !keep.has(key)) resources.delete(key)
      }
    }
    return {id: String(++this.serial), fragmentBounds, camera: this.view, revision: capture.revision, tiles, images: this.images, fade, viewRestricted, viewVersion: root ? -1 : version,
      imageryError: Number.isFinite(imageryError) ? imageryError : null, tileLimited, sourceLimited,
      source: this.source, resources: [...resources.values()], cpuAssets: [...layouts.values()],
      draws}
  }
  *firstDetailTiles(spec) {
    const shown=this.pipeline.displayedCut && this.pipeline.displayedCut.spec
    if (!shown || shown.images!==this.images || shown.revision!==spec.revision) return null
    const owner=this.pipeline.sources.get(this.images), candidates=new Map(), m=this.snapshot.projectionView
    for(const draw of spec.draws) {
      if(draw.visible) {
        const origin=draw.worldOrigin
        const coord=row=>m[row+3]+m[row]*origin[0]+m[row+1]*origin[1]+m[row+2]*origin[2]
        const w=coord(12), distance=w>0?Math.hypot(coord(0),coord(4))/w:Infinity
        for(const binding of draw.bindings) {
          const key=binding.texture, tile=key.split('/').slice(2).join('/')
          const cached=owner.entries.get(key)
          if(shown.tiles.has(tile) || cached && cached.state==='ready')continue
          if(!candidates.has(tile) || distance<candidates.get(tile)) candidates.set(tile,distance)
        }
      }
      yield
    }
    // Cover the focus with one request wave, then publish the complete cut.
    // Both stages use the same source, target tiles and normal resource limits.
    const count=this.pipeline.maximumConcurrentRequests
    if(candidates.size<=count)return null
    return new Set([...candidates].sort((a,b)=>a[1]-b[1]).slice(0,count).map(x=>x[0]))
  }
  async publish(cut, root, work, version, fine, achievedError) {
    work.check()
    if (!fine) this.cancelImagery()
    const capture = cut.retain(), layouts = new Map(), images = this.images
    try {
      await this.layouts(capture, work, layouts)
      const unavailable = fine ? new Set(this.missingTiles) : this.missingTiles
      const projected = !root && this.preferVisible && capture.draws.some(draw=>!draw.visible)
      const build = first => work.wait(this.tasks.runBackground(this.build(capture, layouts, root, version, fine, unavailable, first, projected)))
      let spec = await build()
      let firstTiles = fine && await work.wait(this.tasks.runBackground(this.firstDetailTiles(spec)))
      if(firstTiles) spec=await build(firstTiles)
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
      const retried = new Set()
      for (;;) {
        work.check()
        spec.achievedError = achievedError
        const held = capture.retain()
        spec.groundCapture = held
        spec.release = () => held.release()
        this.specs.add(spec)
        let stage
        try { stage = this.pipeline.stageCut(spec, {root}) }
        catch (error) { held.release(); throw error }
        try {
          // The stage already shares inputs, funds concurrent decode and
          // keeps the displayed cut pinned until all required tiles exist.
          await work.wait(stage)
          if(firstTiles) {
            firstTiles=null
            spec=await build()
            continue
          }
          break
        } catch (error) {
          work.check()
          if (!fine || error.code !== 'image_http') throw error
          const id = error.imageKey.split('/').slice(2).join('/')
          if (unavailable.has(id) || id.startsWith('0/')) throw error
          if (error.status === 404 || error.status === 410) {
            this.missingTiles.add(id); unavailable.add(id)
          } else if (error.status >= 500 && !retried.has(id)) retried.add(id)
          else unavailable.add(id)
          spec = await build(firstTiles)
        }
      }
      if (!root && !fine && version === this.navigation.version) this.refineImagery(capture, version, achievedError)
      if (root && images === this.images) { this.committedImages = images; this.retirePreviousSources() }
    } finally {
      for (const lease of layouts.values()) lease.release()
      capture.release()
    }
  }
  refineImagery(cut, version, achievedError) {
    const work = new TerrainWork()
    this.imageryWork = work
    const job = this.publish(cut, false, work, version, true, achievedError).catch(error => {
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
