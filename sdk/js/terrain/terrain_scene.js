'use strict'
const {FramePipeline} = require('../runtime/frame_pipeline')
const {surfaceBuffer, surfaceImage} = require('../runtime/frame_surfaces')
const {ImageryAdapter, tileKey, parentCell, cellRectangle} = require('../imagery/terra_imagery_adapter')
const {ImageryResidencyPool} = require('../imagery/imagery_residency_pool')
const {TileBindingResolver} = require('../imagery/tile_binding_resolver')
const {computeSettledTarget, planProgressiveWaves, auditCoherence} = require('../imagery/imagery_planner')
const {cameraSnapshot} = require('../camera/terra_camera_snapshot')
const {depthEncoding, projectionMatrix} = require('../camera/depth_encoding')
const {sharedTables, explicitUV, layoutKey, planLayout, buildLayout} = require('./layout_assets')
const {TerrainNavigation, TerrainWork, INTERMEDIATE_TERRAIN_THRESHOLD} = require('./terrain_navigation')
const {prepareImageryProjection, projectedTexelBound, fragmentBounds, retainedFragmentBounds, frustumVisibility} = require('./imagery_error')
const {GroundGrid} = require('./ground_grid')
const {ResidentGroundIndex} = require('./resident_eye_ground')
const {captureDraws, drawAt, hasOffscreen, hasVisible} = require('./capture_draws')
const {TerrainHeightQueries} = require('./terrain_height_queries')
const {groundEnvelope} = require('./ground_envelope')
const {rgbaBytes} = require('../imagery/texture_bytes')
const {abortError} = require('../transport/hal_response')
const {sameOrbit, orientationDistance} = require('../camera/orbit_coverage')

const tileId = t => `${t.level}/${t.row}/${t.column}`
const unscaled = Object.freeze({uvScale: 1})
const poseKey = c => JSON.stringify([c.longitude, c.latitude, c.targetHeight, c.yaw, c.range, c.tilt, c.model, c.verticalFov, c.width, c.height])
const desktopFlight = typeof TERRA_DESKTOP_WEB === 'undefined' || TERRA_DESKTOP_WEB
const SCAN_BATCH = 4, FADE_MS = 150
const layoutDescriptors = new WeakMap()

function preparePosition() {
  const {capture, layouts, pipeline, shaded, globe} = this.positionInputs
  if (!capture) throw abortError()
  const d = drawAt(captureDraws(capture), this.positionIndex)
  return pipeline.core.prepareGeometry(capture, d.slot, layouts.get(layoutKey(d)).value.buffers, shaded ? {origin: d.origin, globe} : null, d.uvPattern)
}
const portablePosition = (p, cap, d, lay, sh) => () => p.core.prepareGeometry(cap, d.slot, lay, sh, d.uvPattern)
const layoutBuf = (key, data, target) => ({key, kind: 'buffer', bytes: data.byteLength, target, *prepare() { return {data} }})

function quadrantNode(a, q, o = {}) {
  const [d, r, c] = a
  o.level = d < 27 ? d + 1 : d
  o.row = d < 27 ? r * 2 + (q >> 1) : r
  o.column = d < 27 ? c * 2 + (q % 2) : c
  return o
}
function bindQuadrant(adapter, node, q, level, split, out) {
  const b = adapter.bind(node, level, out)
  if (!split) return b
  const s = b.uvScale / 2
  if (out) { b.uvScale = s; b.uvOffset[0] += (q % 2) * s; b.uvOffset[1] += (q >> 1) * s; return b }
  return {...b, uvScale: s, uvOffset: [b.uvOffset[0] + (q % 2) * s, b.uvOffset[1] + (q >> 1) * s]}
}
function quadrantBinding(adapter, draw, q, level) {
  return bindQuadrant(adapter, quadrantNode(draw.anchor, q), q, level, draw.anchor[0] >= 27)
}
function snapshotFor(manifest, c) {
  return cameraSnapshot(manifest, {distance: c.range, targetHeightMeters: c.targetHeight,
    model: c.model === 1 || c.model === 'eye' ? 'eye' : 'orbit', longitudeDegrees: c.longitude,
    latitudeDegrees: c.latitude, x: c.longitude, y: c.latitude, yawRadians: c.yaw || 0, tiltRadians: c.tilt || 0},
  {width: c.width, height: c.height, fovRadians: c.verticalFov || Math.PI / 6})
}
function overlapsProjection(past, c, snap, radius) {
  if (!past || c.model !== past.model || c.model || !radius) return false
  const pt = p => { const lo = p.longitude * Math.PI / 180, la = p.latitude * Math.PI / 180, r = radius + p.targetHeight
    return [r * Math.cos(la) * Math.sin(lo), r * Math.sin(la), r * Math.cos(la) * Math.cos(lo)] }
  const old = pt(past), cur = pt(c)
  if (Math.hypot(...old.map((v, i) => v - cur[i])) > Math.min(radius, 2 * Math.max(c.range, past.range))) return false
  const near = (p, m, pose) => {
    const d = -(m[8]*p[0] + m[9]*p[1] + m[10]*p[2] + m[11])
    if (d <= 0) return false
    const hy = Math.tan((pose.verticalFov || Math.PI / 6) / 2) * d * 1.5
    return Math.abs(m[0]*p[0] + m[1]*p[1] + m[2]*p[2] + m[3]) <= hy * pose.width / pose.height &&
      Math.abs(m[4]*p[0] + m[5]*p[1] + m[6]*p[2] + m[7]) <= hy
  }
  return near(old, snap.viewMatrix, c) || near(cur, snapshotFor({radius, transform: 'cylindrical'}, past).viewMatrix, past)
}

class TerrainScene {
  constructor({manifest, imagery, recordUrl, tileUrl, maximumTileBytes, targetPixelError = 1.25, maximumTiles = 96, onState = () => {},
    onFrame = () => {}, requestPresentation = null, mipmaps = false, shaded = false, preferVisible = false, createRecordReader = null, imageTransport, ...options}) {
    this.adapter = new ImageryAdapter(imagery)
    if (!manifest || !Number.isFinite(manifest.radius) || manifest.radius < 0 || typeof tileUrl !== 'function' ||
        !Number.isInteger(maximumTileBytes) || maximumTileBytes < 1 ||
        !Number.isInteger(maximumTiles) || maximumTiles < imagery.level_zero_rows * imagery.level_zero_columns)
      throw Error('Invalid terrain scene configuration')
    Object.assign(this, {manifest, resolveTile: tileUrl, maximumTileBytes, targetPixelError, maximumTiles, onFrame, onState,
      preferVisible, shaded, requestPresentation, mipmaps: mipmaps && !!options.renderHAL.webgl2,
      specs: new WeakSet(), serial: 0, imageryVersion: 0, frame: null, frameTask: null, paused: false, closed: false,
      imageryJobs: new Set(), imageryWork: null, imageryFailure: null, retiredSources: new Set(), retiredPools: new Map(),
      poolSlots: new Map(), pendingRetires: new Set(), pendingRetireBytes: 0, renderWaiters: new Set(), cutWrappers: new WeakMap(),
      trackedCuts: new Set(), poolFrame: 0, settledImagery: null, committedImages: null, missingTiles: new Set(),
      tasks: options.tasks, groundIndexes: new WeakMap()})
    if (desktopFlight) { this.imageDescriptors = new Map(); this.recentDetailedPoses = [] }
    this.pipeline = new FramePipeline({...options, validateCut: s => this.specs.has(s)})
    this.source = this.pipeline.createSource(manifest.datasetId)
    this.imageTransport = imageTransport || options.transport
    this.images = this.pipeline.createSource(imagery.id, this.imageTransport)
    this.imageryPool = this._makePool(this.images, 0, this.adapter)
    this.stagingPool = null
    this.tileResolver = new TileBindingResolver({pool: this.imageryPool, adapter: this.adapter, fadeDurationMs: FADE_MS, nowMs: () => this.tasks.nowMs()})
    this._bindPoolSync(this.imageryPool)
    this.groundGrid = new GroundGrid(this)
    this.heightQueries = new TerrainHeightQueries(this, recordUrl)
    this.unsubscribe = this.pipeline.onSurfaceChange(ev => {
      if (ev === 'lost') {
        if (desktopFlight) this.recentDetailedPoses.length = 0
        this.groundGrid.cancel(); this.cancelImagery(); this.cancelFrame(); this._cancelPoolSlots()
        this.settledImagery = null
        this.imageryPool.setEpoch(this.pipeline.surfaceEpoch, {retireHandles: false})
        if (this.stagingPool) { this.stagingPool.setEpoch(this.pipeline.surfaceEpoch, {retireHandles: false}); this.stagingPool.destroy(); this.stagingPool = null }
      } else if (ev === 'restored') {
        this.imageryPool.setEpoch(this.pipeline.surfaceEpoch, {retireHandles: false})
        if (this.view) this.pipeline.renderHAL.setViewport(this.view.width, this.view.height)
      } else {
        if (ev === 'ready' && desktopFlight && this.flightActive && !this.imageryWork) {
          const st = this.pipeline.surfaceStage, sp = st?.spec
          if (sp && sp.viewVersion === this.plannedLandingVersion && sp.images === this.images && sp.groundCapture && !sp.imageryCoherence?.coherent)
            this.refineImagery(sp.groundCapture, sp.viewVersion, sp.achievedError)
        }
        this.scheduleFrame(ev === 'ready')
      }
    })
    this.navigation = new TerrainNavigation({createRecordReader, pipeline: this.pipeline, source: this.source, recordUrl, rootFragments: manifest.radius ? 16 : 2,
      prioritizeInitialPrecision: desktopFlight && preferVisible && manifest.radius > 0,
      publish: (cut, root, work, ver, err) => this.publish(cut, root, work, ver, false, err),
      onState: st => {
        this.onState(st)
        if (this.shaded && (st.phase === 'settled' || st.phase === 'limited' && this.navigation.displayVersion === st.version))
          this.groundGrid.update(this.view)
        if (desktopFlight && st.phase === 'limited') this.resumeLimitedImagery(st.version)
      }})
  }
  _trackRetire(h, bytes) {
    const p = this.pipeline.retirePoolTexture(h, bytes)
    this.pendingRetires.add(p); this.pendingRetireBytes += bytes
    p.finally(() => { this.pendingRetires.delete(p); this.pendingRetireBytes = Math.max(0, this.pendingRetireBytes - bytes) })
    return p
  }
  _makePool(sourceToken, imageryVersion, adapter) {
    return new ImageryResidencyPool({sourceToken, imageryVersion, epoch: this.pipeline.surfaceEpoch,
      maximumTextureBytes: this.pipeline.maximumTextureBytes, tileSize: adapter.source.tile_size, mipmaps: this.mipmaps,
      retireHandle: (h, slot) => this._trackRetire(h, slot.bytes),
      onCancelSlot: s => this._cancelSlot(s), nowMs: () => this.tasks.nowMs()})
  }
  _bindPoolSync(pool) {
    if (this._unsubSync) { this._unsubSync(); this._unsubSync = null }
    this._unsubSync = pool.onDelta(d => {
      if (d.evicted?.length && pool === this.imageryPool)
        for (const w of this.trackedCuts) if (w.plan.spec.images === pool.sourceToken) this._syncPlan(w.plan, w)
    })
  }
  _poolFor(src) {
    return this.stagingPool?.sourceToken === src ? this.stagingPool
      : this.imageryPool?.sourceToken === src ? this.imageryPool : this.retiredPools.get(src) || null
  }
  _cancelSlot(slot) {
    const a = this.poolSlots.get(slot)
    if (a) { this.poolSlots.delete(slot); try { a.handle.cancel() } catch (_) {} }
  }
  _cancelPoolSlots(pool = null) {
    for (const [s, a] of [...this.poolSlots]) if (!pool || a.pool === pool) {
      this.poolSlots.delete(s); try { a.handle.cancel() } catch (_) {}
    }
  }
  _promoteStaging() {
    if (!this.stagingPool) return
    const old = this.imageryPool
    this.imageryPool = this.stagingPool; this.stagingPool = null
    if (old && !old.destroyed) this.retiredPools.set(old.sourceToken, old)
    this.tileResolver.setPool(this.imageryPool, this.adapter)
    this._bindPoolSync(this.imageryPool)
  }
  _wrapCut(plan) {
    let w = this.cutWrappers.get(plan)
    if (w) return w
    w = {plan, draws: plan.resolved, specDraws: plan.spec.draws, mirrorKeys: new Set(), synced: false,
      boundSourceToken: null, boundImageryVersion: -1, boundEpoch: -1, boundResidencyVersion: -1, activeFadeCount: 0}
    this.cutWrappers.set(plan, w); this.trackedCuts.add(w)
    this.tileResolver.registerCut(w, this.adapter)
    const rel = plan.spec.release
    plan.spec.release = () => {
      this.trackedCuts.delete(w)
      if (!this.tileResolver.destroyed) this.tileResolver.releaseCut(w)
      if (typeof rel === 'function') return rel()
    }
    return w
  }
  _mirror(plan, key, handle) {
    let m = plan.pinnedByName.get(key)
    if (!m || !m.poolOwned) plan.pinnedByName.set(key, {available: true, handle, pins: new Set([plan]), poolOwned: true, descriptor: {key, kind: 'texture'}})
    else { m.available = true; m.handle = handle; m.pins.add(plan) }
  }
  _syncPlan(plan, wrapper) {
    if (!plan?.resolved || !plan.spec?.draws) return
    const res = plan.resolved, sds = plan.spec.draws
    for (let i = 0; i < res.length; ++i) {
      const r = res[i], s = sds[i]
      if (!r || !s) continue
      for (let q = 0; q < 4; ++q) {
        const rb = r.bindings[q], key = rb?.textureKey || s.bindings[q]?.texture
        if (rb && typeof key === 'string') {
          if (!s.bindings[q] || s.bindings[q].texture !== key || s.bindings[q].rect !== rb.rect)
            s.bindings[q] = {texture: key, rect: rb.rect}
          if (!wrapper && rb.texture) this._mirror(plan, key, rb.texture)
        }
      }
      if (r.previous && r.mix < 1) {
        if (!s.previous) s.previous = [null, null, null, null]
        for (let q = 0; q < 4; ++q) {
          const pb = r.previous[q]
          if (pb?.textureKey && (!s.previous[q] || s.previous[q].texture !== pb.textureKey || s.previous[q].rect !== pb.rect))
            s.previous[q] = {texture: pb.textureKey, rect: pb.rect}
        }
      } else if (s.previous) s.previous = undefined
    }
    if (!plan.spec._sourceTagged) {
      plan.spec._sourceTagged = true
      plan.spec.resources.push({key: 'imagery-source/' + plan.spec.id, kind: 'texture', bytes: 0, imageRequest: {source: plan.spec.images}})
    }
    if (wrapper) {
      const nextKeys = new Set()
      for (const slot of this.tileResolver.getBoundSlots(wrapper)) {
        if (slot?.state !== 'resident' || !slot.handle) continue
        nextKeys.add(slot.textureKey); this._mirror(plan, slot.textureKey, slot.handle)
      }
      for (const k of wrapper.mirrorKeys) if (!nextKeys.has(k)) {
        const e = plan.pinnedByName.get(k)
        if (e?.poolOwned) { e.pins.delete(plan); plan.pinnedByName.delete(k) }
      }
      wrapper.mirrorKeys = nextKeys; wrapper.synced = true
      if (nextKeys.size) {
        const tiles = new Set()
        for (const rt of this.adapter.rootTiles()) tiles.add(tileId(rt))
        for (const k of nextKeys) tiles.add(k.slice(k.indexOf('/', k.indexOf('/') + 1) + 1))
        plan.spec.tiles = tiles
      }
    }
  }
  _pruneCuts(keep = null) {
    for (const w of [...this.trackedCuts]) {
      const p = w.plan
      if (p === keep || (p === this.pipeline.displayedCut && p.state !== 'closed' && p.state !== 'cancelled')) continue
      this.trackedCuts.delete(w); this.cutWrappers.delete(p)
      if (!this.tileResolver.destroyed) this.tileResolver.releaseCut(w)
    }
  }
  _resolveBindings(p, f) {
    if (!p?.spec?.dynamicBindings) return {fading: false}
    if (this.stagingPool && p.spec.images === this.stagingPool.sourceToken) this._promoteStaging()
    const rt = this.pipeline.rootForImages(p.spec.images)
    if (rt?.spec?.dynamicBindings && !rt.spec._rs) { this._syncPlan(rt, null); rt.spec._rs = true }
    if (this.trackedCuts.size > 1 || (this.trackedCuts.size === 1 && !this.cutWrappers.has(p))) this._pruneCuts(p)
    const pl = this.imageryPool
    if (p.root || !pl || pl.destroyed || p.spec.images !== pl.sourceToken) {
      if (!p.spec._rs) { this._syncPlan(p, null); if (p.root) p.spec._rs = true }
      return {fading: false}
    }
    const w = this._wrapCut(p), s = this.settledImagery?.plan === p && this.settledImagery.images === pl.sourceToken && this.settledImagery.locked ? this.settledImagery : null
    if (this.flightActive && w.synced && !w.activeFadeCount && w.boundResidencyVersion === pl.residencyVersion && w.boundSourceToken === pl.sourceToken && w.boundEpoch === pl.epoch && w.boundImageryVersion === pl.imageryVersion && (s ? w.sr === s : !w.sr)) return {fading: false}
    const fs = ++this.poolFrame; pl.advanceFrame(fs)
    const mx = this.adapter.source.maximum_level, ml = p.spec.coherentCap !== undefined ? p.spec.coherentCap : mx
    const o = s ? {nowMs: f.time, frameSerial: fs, maxLevel: mx, targetByCell: s.lookup, settledCoherent: true, allowDowngrade: true, enableFade: false, force: !w.synced || w.boundResidencyVersion !== pl.residencyVersion} : {nowMs: f.time, frameSerial: fs, maxLevel: ml, enableFade: w.synced}
    const r = this.tileResolver.resolveCut(w, o); w.sr = s
    if (r.changed || !w.synced) this._syncPlan(p, w)
    const fd = r.activeFades > 0; return {fading: fd, blendEnd: fd && Number.isFinite(f.time) ? f.time + FADE_MS : 0}
  }
  _waitAny(set, work) {
    let cancel, done = false
    const promise = new Promise((res, rej) => {
      cancel = () => { if (!done) { done = true; rej(abortError()) } }
      const ok = () => { if (!done) { done = true; res() } }
      for (const p of set) p.then(ok, ok)
    })
    return work.wait({promise, cancel})
  }
  _waitFrame(work) {
    if (this.closed || this.paused || !this.frame || this.pipeline.surfaceLost) return Promise.resolve()
    let resolve, reject
    const promise = new Promise((y, n) => { resolve = y; reject = n }), w = {resolve, reject}
    this.renderWaiters.add(w)
    this.scheduleFrame()
    return work.wait({promise, cancel: () => { if (this.renderWaiters.delete(w)) reject(abortError()) }})
  }
  _ensureCapacity(pool, bytes, work, excludeKeys = null, forGeom = false) {
    const pl = this.pipeline, fits = () => forGeom ? (pl.maximumSurfaceGpuBytes - (pl.gpuBytes - pl.gpuFeedbackBytes) >= bytes) : pl.canAdmitPoolTexture(bytes)
    this._pruneCuts()
    return (async () => {
      for (;;) {
        work.check(); if (this.closed || pool.destroyed) throw abortError()
        if (fits()) return true
        const av = forGeom ? (pl.maximumSurfaceGpuBytes - (pl.gpuBytes - pl.gpuFeedbackBytes)) : pl.poolTextureCapacity().availableBytes
        if (av + this.pendingRetireBytes >= bytes && this.pendingRetires.size) { await this._waitAny(this.pendingRetires, work); continue }
        const nd = Math.max(bytes, bytes - Math.max(0, av + this.pendingRetireBytes)), dv = pool.desiredVersion
        let ev = pool.evictForBytes(nd, {excludeKeys, desiredVersion: dv})
        if (!ev.length && pool.fadePinnedCount > 0 && pool === this.imageryPool) {
          for (const w of this.trackedCuts) if (w.plan.spec.images === pool.sourceToken && w.activeFadeCount > 0) {
            this.tileResolver.resolveCut(w, {nowMs: Infinity, enableFade: false, force: true}); this._syncPlan(w.plan, w)
          }
          ev = pool.evictForBytes(nd, {excludeKeys, desiredVersion: dv})
        }
        if (!ev.length) ev = pool.evictForBytes(nd, {excludeKeys, desiredVersion: dv, allowCurrentFrame: true})
        if (!ev.length && pool !== this.imageryPool && this.imageryPool && !this.imageryPool.destroyed) {
          const idv = this.imageryPool.desiredVersion + 1
          ev = this.imageryPool.evictForBytes(nd, {desiredVersion: idv})
          if (!ev.length) ev = this.imageryPool.evictForBytes(nd, {desiredVersion: idv, allowCurrentFrame: true})
        }
        if (fits()) return true
        if (this.pendingRetires.size) { await this._waitAny(this.pendingRetires, work); continue }
        if (!ev.length && desktopFlight && (pl.orbitCuts?.length || pl.flightCut?.zoomCover) &&
            (forGeom || pl.gpuBytes - pl.gpuFeedbackBytes + bytes > pl.maximumSurfaceGpuBytes || pl.gpuEntries.size >= pl.maximumSurfaceEntries)) {
          pl.releaseOrbitCover(); pl.releaseZoomCover(); continue
        }
        if (!ev.length) return false
      }
    })()
  }
  async _admitTile(pool, t, prio, work, {pinnedByRoot = false, excludeKeys = null, isRoot = false} = {}) {
    work.check(); const pl = this.pipeline, a = Boolean(t.atlas)
    const ex = pool.getResident(t.level, t.row, t.column, a)
    if (ex) { if (pinnedByRoot && !ex.pinnedByRoot) pool.pinRoot(ex, true); return {admitted: true, slot: ex, alreadyResident: true} }
    const key = `imagery/${pool.imageryVersion}/${tileKey(t)}`
    const desc = a ? pl.renderHAL.composeImagery(this, key, t) : this._texFor(t, key, pool.sourceToken)
    const slot = pool.beginTile({level: t.level, row: t.row, column: t.column, atlas: a, bytes: desc.bytes, priority: prio, pinnedByRoot, state: 'loading', desiredVersion: pool.desiredVersion})
    if (slot.state === 'resident') return {admitted: true, slot, alreadyResident: true}
    const dup = this.poolSlots.get(slot)
    if (dup) {
      await work.wait({promise: dup.promise, cancel: () => {}})
      const cur = pool.getResident(t.level, t.row, t.column, a)
      return cur ? {admitted: true, slot: cur} : {admitted: false, reason: 'aborted'}
    }
    let handle
    for (;;) {
      if (!await this._ensureCapacity(pool, desc.bytes, work, excludeKeys)) { pool.cancelTile(slot); return {admitted: false, reason: 'capacity'} }
      work.check()
      try { handle = pl.admitPoolTexture(desc, prio); break }
      catch (err) {
        if (err.code !== 'gpu_capacity') { pool.cancelTile(slot); throw err }
        if (this.pendingRetires.size) await this._waitAny(this.pendingRetires, work)
      }
    }
    const rec = {handle, pool, promise: handle.promise}; this.poolSlots.set(slot, rec)
    try {
      const up = await work.wait(handle)
      if (this.poolSlots.get(slot) === rec) this.poolSlots.delete(slot)
      if (work.cancelled || this.closed || pool.destroyed || pool.epoch !== up.epoch) { this._trackRetire(up.handle, up.bytes); pool.cancelTile(slot); throw abortError() }
      const ov = pool.gpuTextureBytes + up.bytes - pool.maximumTextureBytes
      if (ov > 0) {
        let ev = pool.evictForBytes(ov, {excludeKeys, desiredVersion: pool.desiredVersion})
        if (!ev.length && pool.fadePinnedCount > 0 && pool === this.imageryPool)
          for (const w of this.trackedCuts) if (w.plan.spec.images === pool.sourceToken && w.activeFadeCount > 0) {
            this.tileResolver.resolveCut(w, {nowMs: Infinity, enableFade: false, force: true}); this._syncPlan(w.plan, w)
          }
        if (pool.gpuTextureBytes + up.bytes > pool.maximumTextureBytes)
          pool.evictForBytes(pool.gpuTextureBytes + up.bytes - pool.maximumTextureBytes, {excludeKeys, desiredVersion: pool.desiredVersion, allowCurrentFrame: true})
      }
      const res = pool.admitTile({level: t.level, row: t.row, column: t.column, atlas: a, handle: up.handle, bytes: up.bytes, pinnedByRoot, priority: prio, epoch: up.epoch, desiredVersion: pool.desiredVersion})
      if (!res.admitted) { this._trackRetire(up.handle, up.bytes); pool.cancelTile(slot); return {admitted: false, reason: res.reason} }
      return {admitted: true, slot: res.slot}
    } catch (err) {
      if (this.poolSlots.get(slot) === rec) this.poolSlots.delete(slot)
      pool.cancelTile(slot)
      if (isRoot && err?.code === 'image_http') throw Error('Root imagery returned HTTP ' + err.status)
      throw err
    }
  }
  async _ensureRoots(pool, adapter, work) {
    const roots = adapter.rootTiles()
    if (!pool.hasAllRoots(roots)) await Promise.all(roots.map(t => this._admitTile(pool, t, 10000, work, {pinnedByRoot: true, isRoot: true})))
  }
  preview(c, projection, sel = false) {
    if (this.closed) throw Error('Terrain scene is destroyed')
    const pl = this.pipeline, df = desktopFlight
    if (this.groundGrid.work) this.groundGrid.cancel(false)
    const snap = projection || snapshotFor(this.manifest, c)
    const ov = past => df && this.preferVisible && !this.flightActive && pl.rootCut?.spec.source === this.source && overlapsProjection(past, c, snap, Math.fround(this.manifest.radius))
    const rep = s => s.viewRestricted && s.source === this.source && s.images === pl.rootForImages(s.images)?.spec.images && ov(s.camera)
    const zp = df && sel && pl.flightCut
    if (zp?.zoomCover && (Math.abs(zp.spec.camera.tilt - c.tilt) >= .12 || Math.abs(zp.spec.camera.yaw - c.yaw) >= .2 || !ov(zp.spec.camera))) pl.releaseZoomCover()
    if (df && pl.orbitCuts?.some(x => this.flightActive || !sameOrbit(x.spec.camera, c) || !ov(x.spec.camera))) pl.releaseOrbitCover()
    if ((!df || this.plannedLandingVersion === undefined || this.plannedLandingVersion !== this.navigation.version) && (sel || !ov(this.selectionProjection?.camera))) this.cancelImagery()
    const dep = depthEncoding(snap, pl.renderHAL.webgl2 || pl.renderHAL.fragmentDepth)
    if ((!this.view || this.view.width !== c.width || this.view.height !== c.height) && !pl.surfaceLost) pl.renderHAL.setViewport(c.width, c.height)
    this.snapshot = snap; this.view = {...c}; this.previewVersion = null
    const tan = Math.tan((c.verticalFov || Math.PI / 6) / 2)
    this.imageryProjection = prepareImageryProjection(snap, this.view, tan)
    const inV = frustumVisibility(snap.projectionView, this.imageryProjection.sides)
    this.frame = {projectionScale: [c.height / (c.width * tan), 1 / tan], projection: projectionMatrix(snap, dep), eyeOrigin: snap.cameraPosition, logDepth: dep.factor,
      resolveBindings: (p, f) => this._resolveBindings(p, f),
      reusesProjection: (s, st) => {
        if (st && (pl.rootForImages(s.images)?.spec.images !== s.images || s.images !== this.images || s.viewVersion !== this.navigation.version)) return false
        if (rep(s)) return true
        if (df && this.preferVisible && !this.flightActive) return false
        const p = s.camera
        return p && !c.model && c.model === p.model && c.range <= p.range && Math.abs(c.longitude - p.longitude) < 1e-10 && Math.abs(c.latitude - p.latitude) < 1e-10 &&
          c.targetHeight === p.targetHeight && c.tilt === p.tilt && (c.yaw === p.yaw || c.range === p.range) && c.width === p.width && c.height === p.height && c.verticalFov === p.verticalFov
      },
      reprojectsPan: rep,
      zoomCover: (s, sh) => !!(sh.camera && s.camera && c.range > sh.camera.range * 1.015 && c.range <= s.camera.range * 1.04 && Math.abs(c.tilt - s.camera.tilt) < .12 && Math.abs(c.yaw - s.camera.yaw) < .2 && ov(s.camera)),
      orbitCover: (s, sh) => !this.flightActive && sameOrbit(s.camera, c) && sameOrbit(sh.camera, c) && ov(s.camera) && orientationDistance(s.camera, c) + 1e-7 < orientationDistance(sh.camera, c),
      cull: 'cw', visible: d => d.viewVersion === this.previewVersion ? d.visible : inV(d.bounds)}
    this.scheduleFrame(); return snap
  }
  setView(c, thr, bud = {}, proj, ws = false, wp = false) {
    const p = this.selectionProjection?.camera, pl = this.pipeline, df = desktopFlight
    this.coherentOutward = Boolean(df && this.preferVisible && this.manifest.radius && !this.flightActive && !c.model && p && !p.model && (c.range > p.range * 1.000001 ||
      this.coherentOutward && c.range >= p.range * .999999 && Math.abs(c.tilt - p.tilt) < 1e-8 && Math.abs(c.yaw - p.yaw) < 1e-8 && Math.abs(c.longitude - p.longitude) < 1e-8 && Math.abs(c.latitude - p.latitude) < 1e-8))
    this.localOrbit = df && this.preferVisible && this.manifest.radius && !this.flightActive && (sameOrbit(p, c) && (orientationDistance(p, c) > 1e-7 || this.localOrbit))
    this.interactionPreview = wp; this.preview(c, proj, true); this.selectionProjection = this.imageryProjection
    const {displayedCut: dc, rootCut: rc, surfaceLost: sl, surfaceBridge: sb} = pl
    const ret = !this.flightActive && !sl && !sb && dc && rc && dc !== rc && dc.state === 'displayed' && rc.state === 'displayed' && dc.spec.images === rc.spec.images && dc.spec.source === this.source && rc.spec.source === this.source
    const cw = (ws || wp) && ret && this.frame.reusesProjection(dc.spec, false)
    const cp = cw && wp && Number.isFinite(dc.spec.achievedError) && dc.spec.achievedError <= Math.fround(INTERMEDIATE_TERRAIN_THRESHOLD)
    this.selectTerrain(c, thr, bud, false, Boolean(ret && this.frame.reprojectsPan(dc.spec) || cw && ws), Boolean(cp))
    this.frame.viewVersion = this.previewVersion = this.navigation.version
  }
  selectTerrain(c, thr, bud, ld = false, rd = false, cp = false) {
    const pl = this.pipeline, tt = desktopFlight && !ld && this.flightActive && this.preferVisible && this.manifest.radius && thr > 0 ? Math.max(thr, INTERMEDIATE_TERRAIN_THRESHOLD) : thr
    const ib = {maximumImageryAnchorDepth: Math.max(0, this.adapter.maximumDepth - 1), imageryAnchorSpan: 2 * this.adapter.source.tile_size * this.targetPixelError * 2 * Math.tan((c.verticalFov || Math.PI / 6) / 2) / c.height * (tt > thr ? tt / thr : 1)}
    const rc = pl.rootCut, ov = pl.flightCut?.spec.flightCoverage ? pl.flightCut : pl.displayedCut
    const ct = tt > thr && !pl.surfaceLost && !pl.surfaceBridge && rc?.state === 'displayed' && rc.spec.source === this.source && rc.spec.images === this.images && ov?.spec.flightCoverage && ov.spec.source === this.source && ov.spec.images === this.images
    this.navigation.setView(c, tt, {...ib, ...bud}, ld, rd, cp || Boolean(ct), !desktopFlight || !this.flightActive || ld, null)
  }
  hasDetailedPose(c) { return this.recentDetailedPoses.includes(poseKey(c)) }
  primeLandingTexture(ld, c) {
    this.cancelLandingTexture(); const pd = this.landingTexture = {landing: ld, handles: []}
    if (!this.adapter.global || !this.manifest.radius || this.hasDetailedPose(c)) return
    const s = this.adapter.source, sp = 4 * c.range * Math.tan(c.verticalFov / 2) * Math.max(1, c.width / c.height)
    const lv = Math.min(s.maximum_level, Math.floor(Math.log2(2 * Math.PI * this.manifest.radius / (sp * s.level_zero_columns)))); if (!(lv >= 1)) return
    const rs = s.level_zero_rows * 2 ** lv, cs = s.level_zero_columns * 2 ** lv, y = (90 - c.latitude) * rs / 180, x = (c.longitude + 180) * cs / 360
    const row = Math.min(rs - 1, Math.max(0, Math.floor(y))), col = Math.min(cs - 1, Math.max(0, Math.floor(x)))
    const ar = row + (y - row < .5 ? -1 : 1), ac = (col + (x - col < .5 ? -1 : 1) + cs) % cs
    for (const r of ar < 0 || ar >= rs ? [row] : [row, ar]) for (const co of [col, ac]) {
      if (pd.handles.length >= this.pipeline.maximumConcurrentRequests) return
      const t = {level: lv, row: r, column: co}
      try { const h = this.pipeline.primeTexture(this.source, this.texture(t, 'imagery/' + this.imageryVersion + '/' + tileId(t))); if (!h) return; pd.handles.push(h); h.promise.catch(() => {}) } catch (_) {}
    }
  }
  cancelLandingTexture() { if (this.landingTexture) for (const h of this.landingTexture.handles) h.cancel(); this.landingTexture = null }
  prepareLanding(c, thr, arc) {
    this.cancelImagery(); this.selectionProjection = prepareImageryProjection(snapshotFor(this.manifest, c), c)
    this.selectTerrain(c, thr, {}, true); this.plannedLandingVersion = this.flightLandingVersion = this.navigation.version
    this.arcLandingVersion = arc ? this.plannedLandingVersion : undefined; return this.plannedLandingVersion
  }
  discardLandingPicture() { this.landingPicture = null }
  canSubmitResidentCut(st) {
    const pl = this.pipeline
    if (!desktopFlight || !this.preferVisible || !this.manifest.radius || this.flightActive || !this.frame || pl.fading || st?.state !== 'ready' || st.admission?.missingCount !== 0) return false
    const sp = st.spec, sh = pl.displayedCut?.spec, cap = sp.groundCapture
    return cap && captureDraws(sh?.groundCapture) === captureDraws(cap) && sp.images === this.images && sh.images === this.images && (!sp.fade || st.skipFade) && sp.draws.length <= sh.draws.length && sp.viewVersion === this.navigation.version && (sp.viewVersion === this.frame.viewVersion || this.frame.reusesProjection(sp, true))
  }
  scheduleFrame(ready = false) {
    const pl = this.pipeline
    if (this.closed || this.paused || !this.frame || this.frameTask !== null || pl.surfaceLost) return
    if (this.requestPresentation) {
      const st = ready && pl.surfaceStage
      this.requestPresentation(st && this.canSubmitResidentCut(st) ? () => !this.closed && !this.paused && !pl.surfaceLost && pl.surfaceStage === st && this.canSubmitResidentCut(st) : null); return
    }
    this.frameTask = this.tasks.scheduleFrame(t => { this.frameTask = null; try { this.render(t) } catch (e) { this.onState({phase: 'failed', error: e}); this.pause() } })
  }
  render(time) {
    const pl = this.pipeline
    if (this.closed || this.paused || !this.frame || pl.surfaceLost) return false
    const ok = pl.renderFrame({...this.frame, flightImages: this.flightActive && this.images, time, environment: this.environment, debug: this.debug, radius: this.manifest.radius, snapshot: this.snapshot, overlays: this.overlays})
    if (ok) {
      if (pl.rootCut?.spec.images === this.images && this.committedImages !== this.images) { this.committedImages = this.images; this.retirePreviousSources() }
      this.submitted = pl.lastDrawCount
      for (const w of [...this.renderWaiters]) { this.renderWaiters.delete(w); w.resolve() }
      this.onFrame(this.snapshot, time); if (pl.fading) this.scheduleFrame()
    }
    return ok
  }
  cancelFrame() { for (const w of [...this.renderWaiters]) { this.renderWaiters.delete(w); w.reject(abortError()) } if (this.frameTask !== null) this.tasks.cancelFrame(this.frameTask); this.frameTask = null }
  _texFor(t, k, src) {
    const a = this.adapter, sz = a.source.tile_size, url = this.resolveTile(a.requestTile(t)), ds = desktopFlight && src === this.images && this.imageDescriptors, pr = ds?.get(k)
    if (pr && pr.imageRequest.url === url) return pr
    const d = {key: k, kind: 'texture', bytes: rgbaBytes(sz, sz, this.mipmaps), mipmaps: this.mipmaps, width: sz, height: sz,
      imageRequest: {key: k, source: src, url, maxBytes: this.maximumTileBytes, limits: {maximumBytes: this.maximumTileBytes, maximumDimension: sz, maximumPixels: sz * sz, expectedWidth: sz, expectedHeight: sz, maximumComponentBits: 8}}}
    if (!ds) return d
    if (ds.size >= this.maximumTiles * 2 && !pr) ds.delete(ds.keys().next().value)
    ds.set(k, surfaceImage(d)); return d
  }
  texture(t, k) { return this._texFor(t, k, this.images) }
  async layouts(cap, work, leases, vr) {
    const pl = this.pipeline, sh = await work.wait(sharedTables(pl, this.source)), uq = new Map()
    try {
      await work.wait(this.tasks.runBackground((function* () {
        const rows = captureDraws(cap); let c = 0
        for (let i = 0; i < rows.length; ++i) { const d = drawAt(rows, i, vr); if (d && !uq.has(layoutKey(d))) uq.set(layoutKey(d), d); if (++c % 8 === 0) yield }
      })()))
      for (const [k, d] of uq) {
        work.check(); let uv, pn
        try {
          if (d.uvPattern === 0xffffffff) uv = await work.wait(explicitUV(pl, this.source, cap, d))
          pn = await work.wait(planLayout(pl, this.source, sh, d.uvPattern, uv))
          leases.set(k, await work.wait(buildLayout(pl, this.source, pn, d.uvPattern)))
        } finally { if (pn) pn.release(); if (uv) uv.release() }
      }
    } finally { sh.release() }
  }
  *build(capture, layouts, root, version, fine, unavailable, _first = null, viewRestricted = false,
    _lim = this.maximumTiles, _err = this.targetPixelError, _fb = null, planCache = null) {
    const pool = this._poolFor(this.images)
    if (!pool || pool.destroyed) throw abortError()
    const resources = new Map(), draws = [], tiles = new Set(), adapter = this.adapter, images = this.images
    const meshes = new Map(), proj = planCache?.projection || this.selectionProjection || prepareImageryProjection(this.snapshot, this.view)
    const rows = captureDraws(capture), globe = this.manifest.radius > 0
    const posInputs = desktopFlight ? {capture, layouts, pipeline: this.pipeline, shaded: this.shaded, globe} : null
    const buf = (k, data, target = 'vertex') => {
      if (resources.has(k)) return k
      let d = desktopFlight && layoutDescriptors.get(data)
      if (!d || d.key !== k || d.target !== target) { d = layoutBuf(k, data, target); if (desktopFlight) layoutDescriptors.set(data, surfaceBuffer(d)) }
      resources.set(k, d); return k
    }
    for (const r of adapter.rootTiles()) tiles.add(tileId(r))
    const groundOk = globe && (root || Math.hypot(...proj.snapshot.cameraPosition) - this.manifest.radius <= 100000)
    const idx = groundOk && this.groundIndexes.get(rows), collectG = groundOk && !idx?.[Number(viewRestricted)]
    const gIndex = groundOk ? idx?.[Number(viewRestricted)] || new ResidentGroundIndex(this.manifest.radius) : null
    let geomBytes = 0
    for (let slot = 0; slot < rows.length; ++slot) {
      const draw = drawAt(rows, slot, viewRestricted)
      if (!draw) continue
      if (collectG) gIndex.add(draw)
      const k = layoutKey(draw); let m = meshes.get(k)
      if (!m) {
        const lay = layouts.get(k).value.buffers
        m = {lay, quote: this.pipeline.core.geometryQuote(lay, this.shaded ? {origin: draw.origin, globe} : null), uv: null, cell: null, idx: null}
        meshes.set(k, m); yield
      }
      const posKey = `position/${draw.level}/${draw.id.join('/')}/${draw.fragment}/${draw.heightRevision}/${k}/${this.shaded ? 16 : 12}`
      if (!resources.has(posKey)) {
        const d = {key: posKey, kind: 'buffer', target: 'vertex', bytes: m.quote.bytes, workspaceBytes: m.quote.workspaceBytes}
        if (posInputs) { d.prepare = preparePosition; d.positionInputs = posInputs; d.positionIndex = slot }
        else d.prepare = portablePosition(this.pipeline, capture, draw, m.lay, this.shaded ? {origin: draw.origin, globe} : null)
        resources.set(posKey, d); geomBytes += d.bytes
      }
      if (m.uv === null) {
        m.uv = buf('uv/' + k, m.lay.uv); m.cell = buf('cell/' + k, m.lay.cells); m.idx = buf('index/' + k, m.lay.indices, 'index')
        geomBytes += m.lay.uv.byteLength + m.lay.cells.byteLength + m.lay.indices.byteLength
      }
      const qCells = [null, null, null, null], bindings = [null, null, null, null]
      for (let q = 0; q < 4; ++q) {
        const cell = qCells[q] = adapter.quadrantCell(draw.anchor, q), rc = parentCell(cell, 0)
        const chosen = (!root && pool.finestResident(cell, adapter.source.maximum_level)) || pool.getResident(0, rc.row, rc.column, false)
        if (!chosen?.handle) throw abortError()
        tiles.add(chosen.key)
        bindings[q] = {texture: chosen.textureKey, handle: chosen.handle, rect: Object.freeze(cellRectangle(cell, chosen)), textureKey: chosen.textureKey}
      }
      draws.push({slot: draw.slot, anchor: draw.anchor, quadrantCells: qCells,
        positions: posKey, uv: m.uv, cell: m.cell, indices: m.idx, count: m.lay.indices.length, vertexCount: m.lay.uv.length / 2,
        cellType: 'uint8', shaded: this.shaded, worldOrigin: draw.origin, origin: draw.origin,
        bindings, visible: draw.visible, imageryMask: draw.visible ? 15 : 0, viewVersion: root ? -1 : version})
      if (slot % SCAN_BATCH === 0) yield
    }
    if (collectG) { const a = idx || []; a[Number(viewRestricted)] = gIndex; this.groundIndexes.set(rows, a) }
    if (this.images !== images) throw abortError()
    const rc = this.pipeline.rootForImages(images)
    if (!root && rc) {
      let total = geomBytes
      for (const r of rc.spec.resources) if (r.kind !== 'texture' && !resources.has(r.key)) total += r.bytes
      if (!viewRestricted && total > this.pipeline.maximumGeometryBytes && hasVisible(rows) && hasOffscreen(rows)) {
        if (posInputs) posInputs.capture = posInputs.layouts = posInputs.pipeline = null
        return yield* this.build(capture, layouts, root, version, fine, unavailable, null, true, _lim, _err, _fb, planCache)
      }
    }
    if (planCache) planCache.positionInputs = posInputs
    let coherentCap
    if (!root && this.coherentOutward && draws.length) {
      let cap = adapter.source.maximum_level
      for (;;) {
        let nextCap = cap
        for (const d of draws) if (d.visible) for (let q = 0; q < 4; ++q) {
          const ch = pool.finestResident(d.quadrantCells[q], cap)
          if (ch && ch.effectiveLevel < nextCap) nextCap = ch.effectiveLevel
        }
        if (nextCap === cap) break
        cap = nextCap
      }
      if (cap > 0) {
        coherentCap = cap
        for (const d of draws) if (d.visible) for (let q = 0; q < 4; ++q) {
          const cell = d.quadrantCells[q], rc = parentCell(cell, 0)
          const ch = pool.finestResident(cell, cap) || pool.getResident(0, rc.row, rc.column, false)
          if (ch?.handle) d.bindings[q] = {texture: ch.textureKey, handle: ch.handle, rect: Object.freeze(cellRectangle(cell, ch)), textureKey: ch.textureKey}
        }
      }
    }
    return {id: String(++this.serial), dynamicBindings: true, coherentCap,
      fragmentBounds: desktopFlight ? retainedFragmentBounds : fragmentBounds,
      camera: proj.camera, revision: capture.revision, tiles, images, fade: false, viewRestricted,
      viewVersion: root ? -1 : version, imageryError: null, tileLimited: false, sourceLimited: false,
      anchorLimited: false, imageryMissing: false, mixedImageLevels: false, composedImagery: false,
      source: this.source, resources: [...resources.values()], cpuAssets: [...layouts.values()], groundIndex: gIndex, draws}
  }
  *firstDetailTiles(spec, count = this.pipeline.maximumConcurrentRequests, progressive = false) {
    const sh = this.pipeline.displayedCut?.spec
    if (!sh || sh.images !== this.images || sh.revision !== spec.revision) return null
    const owner = this.pipeline.sources.get(this.images), cand = new Map(), m = this.snapshot.projectionView
    const pr = (p, r) => m[r + 3] + m[r] * p[0] + m[r + 1] * p[1] + m[r + 2] * p[2]
    for (const d of spec.draws) {
      if (d.visible) {
        const w = pr(d.worldOrigin, 12), dist = w > 0 ? Math.hypot(pr(d.worldOrigin, 0), pr(d.worldOrigin, 4)) / w : Infinity
        for (let q = 0; q < d.bindings.length; ++q) {
          const k = d.bindings[q].texture, cached = owner?.entries.get(k)
          if (!progressive && cached?.state === 'ready') continue
          const t = k.slice(k.indexOf('/', k.indexOf('/') + 1) + 1)
          if (!sh.tiles.has(t) && (cand.get(t) === undefined || dist < cand.get(t))) cand.set(t, dist)
        }
      }
      yield
    }
    if (!cand.size || cand.size <= count) return null
    return new Set([...cand].sort((a, b) => a[1] - b[1]).slice(0, count).map(x => x[0]))
  }
  async publish(cut, root, work, ver, _f, aErr) {
    let cap, lays = null, pc = {}; const pl = this.pipeline, df = desktopFlight
    try {
      work.check(); this.cancelImagery()
      const imgs = this.images, a = this.adapter, pool = this._poolFor(imgs)
      if (!pool || pool.destroyed) throw abortError()
      const st0 = pl.displayedCut?.spec
      if (df && !root && this.localOrbit && this.interactionPreview && st0?.orbitDetail && st0.images === imgs && sameOrbit(st0.camera, this.selectionProjection?.camera) && aErr > st0.achievedError && this.frame?.reprojectsPan(st0)) return false
      cap = cut.retain(); await this._ensureRoots(pool, a, work); work.check()
      const fc = df && !root && this.preferVisible && this.manifest.radius && aErr >= Math.fround(.02) && (!this.navigation.displayCamera || this.flightActive || this.flightLandingVersion === ver)
      const rows = captureDraws(cap)
      const cc = df && !root && !this.flightActive && !this.localOrbit && !pl.flightCut?.zoomCover &&
        (this.coherentOutward || this.view?.range <= 2500 && aErr <= Math.fround(this.navigation.view.threshold))
      const proj = !root && this.preferVisible && hasOffscreen(rows) && (df ? (!fc && !cc) : !this.manifest.radius || !this.flightActive && aErr > Math.fround(this.navigation.view.threshold))
      lays = new Map(); await this.layouts(cap, work, lays, proj); work.check()
      const spec = await work.wait(this.tasks.runBackground(this.build(cap, lays, root, ver, false, this.missingTiles, null, proj, this.maximumTiles, this.targetPixelError, null, pc)))
      work.check()
      if (root && this.shaded) {
        const nat = 12 * (this.manifest.patchDimension + 1) * (this.manifest.patchDimension + 2) / 2
        let rb = 0, big = nat
        for (const r of spec.resources) if (r.kind === 'buffer') { rb += r.bytes; if (r.key.startsWith('position/')) big = Math.max(big, r.bytes) }
        this.navigation.nativeMeshBudget = Math.max(1, Math.floor((pl.maximumGeometryBytes - rb) * nat / big))
      }
      let ng = 0
      for (const r of spec.resources) if (!pl.gpuEntries.has(this.source.id + '/' + r.key)) ng += r.bytes
      if (ng > pl.maximumSurfaceGpuBytes - (pl.gpuBytes - pl.gpuFeedbackBytes)) {
        if (df && pl.orbitCuts?.length) pl.releaseOrbitCover()
        await this._ensureCapacity(pool, ng, work, null, true)
      }
      const live = h => { const e = pl.poolTextureByHandle.get(h); return !!(e && e.available && e.epoch === pl.surfaceEpoch) }
      for (;;) {
        work.check(); spec.achievedError = aErr
        for (const d of spec.draws) for (let q = 0; q < 4; ++q) {
          if (live(d.bindings[q].handle)) continue
          const cell = d.quadrantCells[q], rc = parentCell(cell, 0)
          const ch = (!root && pool.finestResident(cell, spec.coherentCap ?? a.source.maximum_level)) || pool.getResident(0, rc.row, rc.column, false)
          if (!ch?.handle || !live(ch.handle)) throw abortError()
          d.bindings[q] = {texture: ch.textureKey, handle: ch.handle, rect: Object.freeze(cellRectangle(cell, ch)), textureKey: ch.textureKey}
        }
        if (df) {
          spec.flightCoverage = fc && !spec.viewRestricted; spec.flightTransit = !root && this.flightActive
          spec.arcLanding = !root && ver === this.arcLandingVersion; spec.localOrbit = !!(!root && !this.flightActive && this.localOrbit)
          const sh = pl.displayedCut?.spec
          spec.preserveCoverage = !!(spec.localOrbit && sh?.images === imgs && sameOrbit(sh.camera, spec.camera) && pl.displayedCut !== pl.rootCut)
          spec.restingPose = !root && !this.flightActive && aErr <= Math.fround(this.navigation.view.threshold) ? poseKey(spec.camera) : null
        }
        const held = cap.retain(); spec.groundCapture = held; spec.release = () => held.release(); this.specs.add(spec)
        let st
        try { st = pl.stageCut(spec, {root, ownsDraws: false}) }
        catch (e) { held.release(); if (e.code !== 'surface_plan_pending') throw e; await work.wait(pl.waitForSurfaceSlot()); continue }
        await work.wait(st); break
      }
      if (!root && ver === this.navigation.version && this.shouldRefineImagery(spec, ver) && !spec.imageryCoherence?.coherent) this.refineImagery(cap, ver, aErr)
    } finally {
      if (pc?.positionInputs) pc.positionInputs.capture = pc.positionInputs.layouts = pc.positionInputs.pipeline = null
      if (lays) for (const l of lays.values()) l.release()
      if (cap) cap.release()
    }
  }
  shouldRefineImagery(s, ver) {
    return !desktopFlight || !this.preferVisible || !this.manifest.radius || this.flightActive ||
      this.plannedLandingVersion === ver || this.previewVersion !== null ||
      !this.frame || !this.frame.reusesProjection(s, true) || orientationDistance(this.view, s.camera) < 1e-7
  }
  resumeLimitedImagery(ver) {
    const cut = this.pipeline.displayedCut, sp = cut?.spec
    if (!sp || sp.images !== this.images || sp.viewVersion !== ver || !sp.groundCapture || sp.imageryCoherence?.coherent || this.limitedRetry === sp) return
    this.limitedRetry = sp
    Promise.allSettled([...this.imageryJobs]).then(() => {
      if (!this.closed && !this.paused && this.navigation.version === ver && this.previewVersion === ver &&
          this.pipeline.displayedCut === cut && this.images === sp.images && !this.imageryWork)
        this.refineImagery(sp.groundCapture, ver, sp.achievedError)
    })
  }
  *_demands(plan, proj, fb) {
    const a = this.adapter, src = a.source, m = proj.snapshot.projectionView, demands = []
    const pr = (p, r) => m[r + 3] + m[r] * p[0] + m[r + 1] * p[1] + m[r + 2] * p[2]
    let lo = Infinity, hi = 0
    for (let i = 0; i < plan.spec.draws.length; ++i) {
      const d = plan.spec.draws[i]; if (!d.visible) { d.imageryMask = 0; continue }
      const metric = !fb ? this.pipeline.geometryMetric(this.source, d.positions) : null
      const w = pr(d.worldOrigin, 12), cw = 1 / (1 + Math.min(8, w > 0 ? Math.hypot(pr(d.worldOrigin, 0), pr(d.worldOrigin, 4)) / w : 4))
      let mask = 0
      for (let q = 0; q < 4; ++q) {
        const ue = fb ? (fb[4 * d.slot + q] || 0) : projectedTexelBound(metric, q, d.worldOrigin, proj.snapshot, proj.camera, unscaled, src.tile_size, proj)
        if (!(ue > 0)) continue
        mask |= 1 << q
        const cell = d.quadrantCells ? d.quadrantCells[q] : a.quadrantCell(d.anchor, q), re = ue * 2 ** cell.level
        const dl = Math.max(0, Math.min(src.maximum_level, Math.ceil(Math.log2(re / this.targetPixelError))))
        if (dl < lo) lo = dl; if (dl > hi) hi = dl
        demands.push({cell, rootError: re, centerWeight: cw})
      }
      d.imageryMask = mask; if (i % SCAN_BATCH === 0) yield
    }
    return {demands, minDemand: Number.isFinite(lo) ? lo : 0, maxDemand: hi}
  }
  async _streamImagery(cut, ver, aErr, work) {
    let cap, fb = null
    try {
      work.check(); cap = cut.retain()
      const pl = this.pipeline, imgs = this.images, a = this.adapter, src = a.source, pool = this._poolFor(imgs)
      const plan = pl.displayedCut?.spec?.viewVersion === ver ? pl.displayedCut : pl.surfaceStage?.spec?.viewVersion === ver ? pl.surfaceStage : null
      if (!pool || pool.destroyed || !plan || plan.root || !plan.spec?.dynamicBindings || plan.spec.images !== imgs || plan.spec.revision !== cap.revision) return
      const hal = pl.renderHAL, proj = this.selectionProjection || prepareImageryProjection(this.snapshot, this.view), rts = a.rootTiles()
      const tB = rgbaBytes(src.tile_size, src.tile_size, this.mipmaps), cB = rgbaBytes(2 * src.tile_size, 2 * src.tile_size, this.mipmaps)
      const canC = Boolean(hal.composeImagery && 2 * src.tile_size <= hal.maximumTextureSize && (!hal.composeImagery.available || hal.composeImagery.available(this)))
      const unav = new Set(this.missingTiles), ret = new Set(), cg = () => Math.max(0, pl.gpuBytes - pl.gpuTextureBytes - pl.gpuFeedbackBytes)
      let tBud = Math.min(pl.maximumTextureBytes, Math.max(rts.length * tB, pl.maximumSurfaceGpuBytes - cg()))
      const solve = async (errs, meas) => {
        const col = await work.wait(this.tasks.runBackground(this._demands(plan, proj, errs))); work.check()
        return {col, settled: computeSettledTarget(col.demands, {maximumLevel: src.maximum_level, targetPixelError: this.targetPixelError,
          maximumTiles: this.maximumTiles, maximumTextureBytes: tBud, tileBytes: tB, composedTileBytes: cB,
          canCompose: canC, rootTiles: rts, rootTileCount: rts.length, unavailable: unav, measured: meas})}
      }
      let col, settled
      if (desktopFlight && this.preferVisible && !this.flightActive && aErr <= Math.fround(this.navigation.view.threshold) && this.previewVersion === ver && hal.measureImagery && plan.spec.draws.some(d => d.visible)) {
        fb = await hal.measureImagery(this, cap, work, ver); work.check()
      }
      ;({col, settled} = await solve(fb?.errors || null, Boolean(fb)))
      if (!col.demands.length) { plan.spec.imageryCoherence = {coherent: false, measured: Boolean(fb)}; this.scheduleFrame(); return }
      const landing = this.flightLandingVersion === ver
      for (let att = 0; att < 16; ++att) {
        work.check(); if (this.images !== imgs || (pl.displayedCut !== plan && pl.surfaceStage !== plan) || pool.destroyed) return
        const wv = planProgressiveWaves(settled, pool, {unavailable: unav, rootTiles: rts, gapThresholdLevels: landing ? 99 : 3})
        pool.markDesired(wv.desiredKeys); this.settledImagery = {plan, images: imgs, version: ver, settled, lookup: null, locked: false}
        if (!wv.allTargetTilesResident) {
          const q = wv.requests.slice(), act = new Set(), conc = Math.max(pl.maximumConcurrentRequests, Math.min(48, Math.floor(tBud / (tB * 6))))
          const reqB = q.reduce((s, r) => s + (r.atlas ? cB : tB), 0)
          const def = Math.min(tBud, reqB) - pl.poolTextureCapacity().availableBytes - this.pendingRetireBytes
          if (def > 0) pool.evictForBytes(def, {excludeKeys: wv.desiredKeys, desiredVersion: pool.desiredVersion})
          let repl = false, tight = false, fatal = null, ab = 0, lp = -1
          const pump = () => {
            while (!repl && !tight && act.size < conc && q.length) {
              if (work.cancelled || this.closed || this.images !== imgs || (pl.displayedCut !== plan && pl.surfaceStage !== plan)) return
              const req = q.shift()
              if (unav.has(req.key) || pool.hasResident(req.level, req.row, req.column, Boolean(req.atlas))) continue
              const p = this._admitTile(pool, req, req.priority, work, {excludeKeys: req.wave === 0 ? wv.desiredKeys : settled.targetKeys}).then(res => {
                if (work.cancelled || this.closed || this.images !== imgs) return
                if (!res.admitted) { if (res.reason === 'capacity') tight = true; return }
                if (!res.alreadyResident) {
                  pl.surfaceMetrics.progressiveImageryCuts = (pl.surfaceMetrics.progressiveImageryCuts || 0) + 1
                  const now = this.tasks.nowMs()
                  if (!landing && (lp < 0 || now - lp >= 120 || (!q.length && act.size <= 1))) { lp = now; this.scheduleFrame() }
                }
              }, err => {
                if (work.cancelled || err.name === 'AbortError') return
                if (err.code === 'image_http') {
                  if (req.key.startsWith('0/')) throw err
                  if (err.status === 404 || err.status === 410) { this.missingTiles.add(req.key); unav.add(req.key); repl = true }
                  else if (err.status >= 500 && !ret.has(req.key)) { ret.add(req.key); q.push(req) }
                  else { unav.add(req.key); repl = true }
                  return
                }
                throw err
              })
              const tr = p.finally(() => act.delete(tr)); act.add(tr)
            }
          }
          while ((q.length || act.size) && !repl && !tight && !fatal) { work.check(); pump(); if (!act.size) break; await Promise.race([...act]).catch(e => { fatal = e }) }
          if (act.size) await Promise.allSettled([...act])
          if (fatal) throw fatal; work.check()
          if (tight) { tBud = Math.max(rts.length * tB, Math.floor(Math.min(tBud * 0.85, pl.maximumSurfaceGpuBytes - cg()))); ({col, settled} = await solve(fb?.errors || null, Boolean(fb))); continue }
          if (repl) { ({col, settled} = await solve(fb?.errors || null, Boolean(fb))); continue }
        }
        if (settled.targetTiles.some(t => !pool.hasResident(t.level, t.row, t.column, Boolean(t.atlas))) && att < 15) continue
        if (desktopFlight && !plan.spec.viewRestricted && !pl.flightCut?.zoomCover && !this.flightActive && plan.spec.camera?.range <= 2500 && a.global && this.manifest.radius) {
          const c = plan.spec.camera, sp = 4 * c.range * 4.5 * Math.tan((c.verticalFov || Math.PI / 6) / 2) * Math.max(1, c.width / c.height)
          const lv = Math.max(1, Math.min(src.maximum_level, Math.floor(Math.log2(2 * Math.PI * this.manifest.radius / (sp * src.level_zero_columns)))))
          const rs = src.level_zero_rows * 2 ** lv, cs = src.level_zero_columns * 2 ** lv
          const r0 = Math.min(rs - 1, Math.max(0, Math.floor((90 - c.latitude) * rs / 180))), c0 = Math.min(cs - 1, Math.max(0, Math.floor((c.longitude + 180) * cs / 360)))
          const cv = []
          for (let dr = -1; dr <= 1; ++dr) if (r0 + dr >= 0 && r0 + dr < rs) for (let dc = -1; dc <= 1; ++dc) cv.push({level: lv, row: r0 + dr, column: (c0 + dc + cs) % cs})
          if (lv > 2) cv.push(parentCell({level: lv, row: r0, column: c0}, lv - 2))
          await Promise.allSettled(cv.map(t => this._admitTile(pool, t, 50, work, {excludeKeys: settled.targetKeys})))
        }
        const doms = new Map(); for (const t of settled.targetTiles) doms.set(`${t.level}/${t.row}/${t.column}`, t)
        const lookup = cell => {
          const ex = settled.assignments.get(tileKey(cell)); if (ex) return ex
          for (let lv = Math.min(cell.level, src.maximum_level); lv >= 0; --lv) { const c = doms.get(tileKey(parentCell(cell, lv))); if (c) return c }
          return pool.finestResident(cell, src.maximum_level) || parentCell(cell, 0)
        }
        this.settledImagery = {plan, images: imgs, version: ver, settled, lookup, locked: true}
        const w = this._wrapCut(plan)
        this.tileResolver.resolveCut(w, {nowMs: this.tasks.nowMs(), frameSerial: ++this.poolFrame, maxLevel: src.maximum_level, targetByCell: lookup, settledCoherent: true, allowDowngrade: true, enableFade: false, force: true})
        this._syncPlan(plan, w)
        const coh = auditCoherence(plan.spec.draws, {measured: Boolean(fb)})
        Object.assign(plan.spec, {imageryError: settled.imageryError, tileLimited: settled.tileLimited, anchorLimited: settled.anchorLimited,
          sourceLimited: settled.sourceLimited, imageryMissing: settled.imageryMissing, imageryCoherence: coh, mixedImageLevels: coh.uniformLevel === null,
          coherentTarget: !!this.coherentOutward, coherentCap: undefined})
        if (desktopFlight) {
          plan.spec.orbitDetail = !!(!this.flightActive && !this.interactionPreview && this.preferVisible && this.manifest.radius &&
            plan.spec.viewRestricted && !plan.spec.camera.model && aErr <= Math.fround(this.navigation.view.threshold) &&
            coh.coherent && Number.isFinite(settled.imageryError) && !settled.tileLimited && !settled.anchorLimited)
          if (!this.flightActive && ver === this.navigation.version && this.images === imgs && !settled.tileLimited && !settled.sourceLimited && settled.imageryError !== null && settled.imageryError <= this.targetPixelError) {
            const pk = poseKey(plan.spec.camera); this.recentDetailedPoses = [pk, ...this.recentDetailedPoses.filter(x => x !== pk)].slice(0, 2)
          }
        }
        await this._waitFrame(work); break
      }
    } finally { if (fb) fb.release(); if (cap) cap.release() }
  }
  refineImagery(c, v, e) {
    const w = new TerrainWork(), im = this.images; this.imageryWork = w; this.imageryFailure = null
    const j = this._streamImagery(c, v, e, w).catch(er => { if (er.name !== 'AbortError' && !w.cancelled && v === this.navigation.version && this.images === im) { this.imageryFailure = {version: v, images: im, error: er}; this.onState({phase: 'imagery-limited', error: er}) } }).finally(() => { this.imageryJobs.delete(j); if (this.imageryWork === w) this.imageryWork = null })
    this.imageryJobs.add(j)
  }
  cancelImagery() { if (this.imageryWork) this.imageryWork.cancel() }
  queryTerrain(x, y, o) { return this.heightQueries.query(x, y, o) }
  capturedDraw(h, sl) {
    const rs = captureDraws(h), pk = !Array.isArray(rs); let lo = 0, hi = rs.length - 1
    while (lo < hi) { const m = (lo + hi) >>> 1; if ((pk ? rs.slotAt(m) : rs[m].slot) < sl) lo = m + 1; else hi = m }
    if ((pk ? rs.slotAt(lo) : rs[lo]?.slot) !== sl || !rs.length) throw Error('Ground sample does not belong to its captured cut')
    return drawAt(rs, lo)
  }
  groundCapture() { return this.pipeline.displayedCut?.spec.groundCapture || this.pipeline.rootCut?.spec.groundCapture }
  async queryGround(lon, lat, o = {}) {
    const c = this.groundCapture(); if (!c || this.closed) return {status: 'pending', heightMeters: null, envelope: groundEnvelope(this.manifest, [lon, lat])}
    const h = c.retain(); let cn
    try {
      const j = this.pipeline.core.queryHeight(h, lon, lat), sg = o.signal
      cn = () => j.cancel(); if (sg) { sg.addEventListener('abort', cn); if (sg.aborted) cn() }
      const v = await j.promise; if (!v) return {status: 'unavailable', heightMeters: null}
      const d = this.capturedDraw(h, v.slot), r = {datasetId: this.manifest.datasetId, contentRevision: this.manifest.contentRevision, longitude: lon, latitude: lat, status: 'approximate', heightMeters: v.heightMeters, maximumMeters: d.maximum, minimumMeters: d.minimum, dataLevel: d.dataLevel, geometryLevel: d.level, sampleSpacingMeters: d.sampleSpacingMeters, revision: h.revision}
      r.envelope = groundEnvelope(this.manifest, [lon, lat], r); return r
    } finally { if (o.signal && cn) o.signal.removeEventListener('abort', cn); h.release() }
  }
  setImagerySource(desc, url) {
    const a = new ImageryAdapter(desc), pl = this.pipeline
    if (typeof url !== 'function' || this.closed) throw Error('Invalid imagery source')
    if (desktopFlight) this.cancelLandingTexture()
    if (this.stagingPool) { this._cancelPoolSlots(this.stagingPool); this.stagingPool.destroy(); this.stagingPool = null }
    if (this.images !== this.committedImages) { if (this.imageryPool?.sourceToken === this.images) { this._cancelPoolSlots(this.imageryPool); this.imageryPool.retireAll('source_switch') } pl.releaseSource(this.images) }
    else this.retiredSources.add(this.images)
    const src = pl.createSource(desc.id, this.imageTransport)
    this.missingTiles.clear(); this.cancelImagery(); if (this.navigation.work) this.navigation.work.cancel()
    this.settledImagery = null; this.images = src; this.adapter = a; this.resolveTile = url
    if (desktopFlight) { this.imageDescriptors.clear(); this.recentDetailedPoses.length = 0 }
    this.stagingPool = this._makePool(src, ++this.imageryVersion, a); this.navigation.restore = true; this.navigation.invalidate()
  }
  retirePreviousSources() {
    for (const s of this.retiredSources) { const p = this.retiredPools.get(s); if (p) { this.retiredPools.delete(s); this._cancelPoolSlots(p); p.destroy() } this.pipeline.releaseSource(s) }
    this.retiredSources.clear()
    for (const [s, p] of [...this.retiredPools]) if (s !== this.images) { this.retiredPools.delete(s); this._cancelPoolSlots(p); p.destroy() }
  }
  retry() { this.missingTiles.clear(); this.navigation.invalidate() }
  pause() { this.paused = true; this.groundGrid.cancel(); this.cancelFrame(); this.cancelImagery(); if (desktopFlight) this.cancelLandingTexture(); this.navigation.pause() }
  resume() { this.paused = false; this.navigation.resume(); this.scheduleFrame() }
  async whenIdle() { await this.navigation.whenIdle(); await Promise.all(this.imageryJobs); return this.navigation.phase }
  destroy() {
    if (!this.closing) {
      this.closed = true; this.cancelFrame(); this.unsubscribe(); this.cancelImagery()
      if (this._unsubSync) { this._unsubSync(); this._unsubSync = null }
      if (desktopFlight) this.cancelLandingTexture(); this._cancelPoolSlots()
      this.closing = (async () => {
        await Promise.all([this.heightQueries.destroy(), this.groundGrid.destroy(), this.navigation.destroy(), ...this.imageryJobs])
        if (desktopFlight) this.imageDescriptors.clear()
        this.tileResolver.destroy(); this.imageryPool.destroy()
        if (this.stagingPool) { this.stagingPool.destroy(); this.stagingPool = null }
        for (const p of this.retiredPools.values()) p.destroy()
        this.retiredPools.clear(); this.trackedCuts.clear()
        await this.pipeline.destroy()
      })()
    }
    return this.closing
  }
}
module.exports = {TerrainScene, quadrantBinding, overlapsProjection}
