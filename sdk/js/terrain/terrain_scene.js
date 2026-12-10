'use strict'

const {FramePipeline} = require('../runtime/frame_pipeline')
const {surfaceBinding, surfaceBuffer, surfaceImage} = require('../runtime/frame_surfaces')
const {ImageryAdapter} = require('../imagery/terra_imagery_adapter')
const {cameraSnapshot} = require('../camera/terra_camera_snapshot')
const {depthEncoding, projectionMatrix} = require('../camera/depth_encoding')
const {sharedTables, explicitUV, layoutKey, planLayout, buildLayout} = require('./layout_assets')
const {TerrainNavigation, TerrainWork, INTERMEDIATE_TERRAIN_THRESHOLD} = require('./terrain_navigation')
const {prepareImageryProjection, projectedTexelBound, fragmentBounds, retainedFragmentBounds, frustumVisibility} = require('./imagery_error')
const {prioritizeImagery} = require('./imagery_priority')
const {cohereImagery, auditImageryCut, closeResidentCut,footprint,rectangle} = require('./coherent_imagery')
const {GroundGrid} = require('./ground_grid')
const {ResidentGroundIndex} = require('./resident_eye_ground')
const {captureDraws, drawAt, hasOffscreen, hasVisible} = require('./capture_draws')
const {TerrainHeightQueries} = require('./terrain_height_queries')
const {groundEnvelope} = require('./ground_envelope')
const {rgbaBytes} = require('../imagery/texture_bytes')
const {abortError} = require('../transport/hal_response')
const {sameOrbit,orientationDistance} = require('../camera/orbit_coverage')

const tileId = tile => `${tile.level}/${tile.row}/${tile.column}`
const unscaledImagery = Object.freeze({uvScale: 1})
function poseKey({longitude, latitude, targetHeight, yaw, range, tilt, model, verticalFov, width, height}) {
  return JSON.stringify([longitude, latitude, targetHeight, yaw, range, tilt, model, verticalFov, width, height])
}
const desktopFlight = typeof TERRA_DESKTOP_WEB === 'undefined' || TERRA_DESKTOP_WEB
const RESOURCE_SCAN_BATCH = 16
const MAX_CACHED_ANCHORS = 1024
const MAX_CACHED_POSITIONS = 4096
const LANDING_DRAW_BATCH = 48
const residentImageryIndexes = new WeakMap()
// A useful complete local ancestor layer precedes the expensive leaf
// requests. The estimate is only for that preview, never final precision.
function localPreviewLevel(camera, radius, source, error) {
  const metres = 2 * Math.PI * radius / (source.level_zero_columns * source.tile_size)
  const focal = camera.height / (2 * Math.tan(camera.verticalFov / 2))
  return Math.max(0,Math.min(source.maximum_level,
    Math.ceil(Math.log2(metres * focal / (Math.max(1,camera.range) * error))) - 1))
}
// A layout lease owns its immutable arrays. Descriptor reuse follows that
// lifetime and is valid only for the same buffer role and content key.
const layoutResourceDescriptors = new WeakMap()
const cachedFeedbackRequested = Symbol('cached imagery feedback requested')
const rootImage=key=>key.split('/')[2]==='0'&&!key.endsWith('/children')
const imageLevel=key=>Number(key.split('/')[2])+(key.endsWith('/children')?1:0)
const imageParent=(cell,level)=>{const f=2**(cell.level-level);return {level,row:Math.floor(cell.row/f),column:Math.floor(cell.column/f)}}

function prepareTerrainPosition() {
  const {capture, layouts, pipeline, shaded, globe} = this.positionInputs
  if (!capture) throw abortError()
  const draw = drawAt(captureDraws(capture),this.positionIndex)
  const layout = layouts.get(layoutKey(draw)).value.buffers
  const shading = shaded ? {origin: draw.origin, globe} : null
  return pipeline.core.prepareGeometry(capture, draw.slot, layout, shading, draw.uvPattern)
}

function portablePositionProducer(pipeline, capture, draw, layout, shading) {
  const {slot, uvPattern} = draw
  return () => pipeline.core.prepareGeometry(capture, slot, layout, shading, uvPattern)
}

function layoutBufferDescriptor(key, data, target) {
  return {key, kind: 'buffer', bytes: data.byteLength, target, *prepare() { return {data} }}
}

function quadrantNode(anchor, quadrant, output = {}) {
  const [depth, row, column] = anchor
  output.level = depth < 27 ? depth + 1 : depth
  output.row = depth < 27 ? row * 2 + (quadrant >> 1) : row
  output.column = depth < 27 ? column * 2 + (quadrant % 2) : column
  return output
}

function* indexResidentImagery(resident) {
  const occupied = new Set(), residentRows = desktopFlight ? new Map() : null, atlasRows=desktopFlight ? new Map() : null
  let indexed = 0
  if (resident) for (const id of resident) {
    const level = parseInt(id, 10)
    if (level >= 0) {
      if (level>0&&!(typeof id==='string'&&id.endsWith('/children'))) occupied.add(level)
      if (residentRows && typeof id === 'string') {
        const [, rowText, columnText, suffix] = id.split('/')
        const row = Number(rowText), column = Number(columnText)
        const atlas=suffix==='children', table=atlas?atlasRows:residentRows
        if (Number.isSafeInteger(row) && Number.isSafeInteger(column) && id === `${level}/${row}/${column}${atlas?'/children':''}`) {
          let rows = table.get(level)
          if (!rows) table.set(level, rows = new Map())
          let columns = rows.get(row)
          if (!columns) rows.set(row, columns = new Map())
          columns.set(column, id)
        }
      }
    }
    if (desktopFlight && ++indexed % RESOURCE_SCAN_BATCH === 0) yield
  }
  return {residentLevels:[...occupied].sort((a,b)=>b-a), residentRows,atlasRows,
    atlasLevels:atlasRows?[...atlasRows.keys()].sort((a,b)=>b-a):[]}
}

function bindQuadrant(adapter, node, quadrant, level, splitParent, output) {
  const bound = adapter.bind(node, level, output)
  if (!splitParent) return bound
  const scale = bound.uvScale / 2
  if (output) {
    bound.uvScale = scale
    bound.uvOffset[0] += (quadrant % 2) * scale
    bound.uvOffset[1] += (quadrant >> 1) * scale
    return bound
  }
  return {...bound, uvScale: scale, uvOffset: [bound.uvOffset[0] + (quadrant % 2) * scale,
    bound.uvOffset[1] + (quadrant >> 1) * scale]}
}

function quadrantBinding(adapter, draw, quadrant, level) {
  return bindQuadrant(adapter, quadrantNode(draw.anchor, quadrant), quadrant, level, draw.anchor[0] >= 27)
}

function snapshotFor(manifest, camera) {
  return cameraSnapshot(manifest, {distance: camera.range, targetHeightMeters: camera.targetHeight,
    model: camera.model === 1 || camera.model === 'eye' ? 'eye' : 'orbit', longitudeDegrees: camera.longitude,
    latitudeDegrees: camera.latitude, x: camera.longitude, y: camera.latitude, yawRadians: camera.yaw || 0, tiltRadians: camera.tilt || 0},
  {width: camera.width, height: camera.height, fovRadians: camera.verticalFov || Math.PI / 6})
}

// Retain world-space fragments for overlapping orbit views. Shape changes
// (range, tilt, heading and viewport) are not topology changes. Reject
// disjoint/backside views; individual fragments are still frustum culled.
function overlapsProjection(past, camera, snapshot, radius) {
  if (!past || camera.model !== past.model || camera.model || !radius) return false
  const point = pose => {
    const lon = pose.longitude * Math.PI / 180, lat = pose.latitude * Math.PI / 180
    const r = radius + pose.targetHeight
    return [r * Math.cos(lat) * Math.sin(lon), r * Math.sin(lat), r * Math.cos(lat) * Math.cos(lon)]
  }
  const old = point(past), current = point(camera)
  const chord = Math.hypot(...old.map((v, i) => v - current[i]))
  // Do not reproject the opposite face of the globe or a distant flight.
  if (chord > Math.min(radius, 2 * Math.max(camera.range, past.range))) return false
  const nearView = (p, matrix, pose) => {
    const depth = -(matrix[8]*p[0] + matrix[9]*p[1] + matrix[10]*p[2] + matrix[11])
    if (depth <= 0) return false
    const halfY = Math.tan((pose.verticalFov || Math.PI / 6) / 2) * depth * 1.5
    return Math.abs(matrix[0]*p[0] + matrix[1]*p[1] + matrix[2]*p[2] + matrix[3]) <= halfY * pose.width / pose.height &&
      Math.abs(matrix[4]*p[0] + matrix[5]*p[1] + matrix[6]*p[2] + matrix[7]) <= halfY
  }
  // The second test also retains an old close-up inside a zoomed-out view
  // when its original pivot is just outside the new viewport (and vice versa).
  if (nearView(old, snapshot.viewMatrix, camera)) return true
  return nearView(current, snapshotFor({radius, transform: 'cylindrical'}, past).viewMatrix, past)
}

// The numeric capture retains the entire closed topology. Under geometry
// pressure the GPU can hold its visible projection and the complete roots.
class TerrainScene {
  constructor({manifest, imagery, recordUrl, tileUrl, maximumTileBytes, targetPixelError = 1.25, maximumTiles = 96, onState = () => {},
    onFrame = () => {}, requestPresentation = null, mipmaps = false, shaded = false, preferVisible = false, createRecordReader = null, imageTransport, ...options}) {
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
    if (desktopFlight) {
      this.bindingsByCapture = new WeakMap()
      this.imageDescriptors = new Map()
      this.recentDetailedPoses = []
    }
    this.frame = null; this.frameTask = null; this.paused = false; this.closed = false
    this.imageryJobs = new Set(); this.imageryWork = null; this.imageryFailure = null; this.roots = new Map(); this.retiredSources = new Set()
    this.pipeline = new FramePipeline({...options, validateCut: spec => this.specs.has(spec)})
    this.tasks = options.tasks
    this.source = this.pipeline.createSource(manifest.datasetId)
    this.imageTransport = imageTransport || options.transport
    this.images = this.pipeline.createSource(imagery.id, this.imageTransport)
    this.committedImages = null; this.missingTiles = new Set()
    this.groundGrid = new GroundGrid(this)
    this.groundIndexes = new WeakMap()
    this.heightQueries = new TerrainHeightQueries(this, recordUrl)
    this.unsubscribe = this.pipeline.onSurfaceChange(event => {
      if (event === 'lost') {
        if (desktopFlight) this.recentDetailedPoses.length = 0
        this.groundGrid.cancel(); this.cancelImagery(); this.cancelFrame()
      } else if (event === 'restored') {
        if (this.view) this.pipeline.renderHAL.setViewport(this.view.width, this.view.height)
      } else {
        if (desktopFlight && event === 'ready') this.prepareLandingPicture()
        this.scheduleFrame(event === 'ready')
      }
    })
    this.navigation = new TerrainNavigation({createRecordReader, pipeline: this.pipeline, source: this.source, recordUrl, rootFragments: manifest.radius ? 16 : 2,
      prioritizeInitialPrecision: desktopFlight && preferVisible && manifest.radius > 0,
      publish: (cut, root, work, version, error, overviewCamera) => this.publish(cut, root, work, version, false, error,null,overviewCamera),
      onState: status => {
        this.onState(status)
        if (this.shaded && (status.phase === 'settled' || status.phase === 'limited' && this.navigation.displayVersion === status.version))
          this.groundGrid.update(this.view)
        if(desktopFlight&&status.phase==='limited')this.resumeLimitedImagery(status.version)
      }})
  }
  preview(camera, projection, selecting = false) {
    if (this.closed) throw Error('Terrain scene is destroyed')
    if (this.groundGrid.work) this.groundGrid.cancel(false)
    const snapshot = projection || snapshotFor(this.manifest, camera)
    const projectionOverlap = past => {
      const root = this.pipeline.rootCut
      return desktopFlight && this.preferVisible && !this.flightActive && root &&
        root.spec.source === this.source &&
        overlapsProjection(past, camera, snapshot, Math.fround(this.manifest.radius))
    }
    const reprojectsPan = spec => spec.viewRestricted && spec.source === this.source &&
      spec.images === this.pipeline.rootForImages(spec.images)?.spec.images && projectionOverlap(spec.camera)
    // A cover of another orbit cannot assist this projection. Release its
    // pins before selecting the new cut, not after consuming the GPU handoff
    // or visible-demand feedback allowance. Idle bytes remain cacheable.
    const zoomParent = desktopFlight && selecting && this.pipeline.flightCut
    if (zoomParent?.zoomCover && (Math.abs(zoomParent.spec.camera.tilt-camera.tilt)>=.12 ||
        Math.abs(zoomParent.spec.camera.yaw-camera.yaw)>=.2 || !projectionOverlap(zoomParent.spec.camera)))
      this.pipeline.releaseZoomCover()
    if(desktopFlight&&this.pipeline.orbitCuts?.some(cut=>this.flightActive||!sameOrbit(cut.spec.camera,camera)||!projectionOverlap(cut.spec.camera)))
      this.pipeline.releaseOrbitCover()
    // Previewing a compatible neighboring pose does not supersede its
    // selection generation. Let that admitted imagery work finish, too.
    // A real new selection/source change still cancels obsolete work.
    if ((!desktopFlight || this.plannedLandingVersion === undefined || this.plannedLandingVersion !== this.navigation.version) &&
        (selecting || !projectionOverlap(this.selectionProjection?.camera))) this.cancelImagery()
    const depth = depthEncoding(snapshot, this.pipeline.renderHAL.webgl2 || this.pipeline.renderHAL.fragmentDepth)
    if ((!this.view || this.view.width !== camera.width || this.view.height !== camera.height) && !this.pipeline.surfaceLost)
      this.pipeline.renderHAL.setViewport(camera.width, camera.height)
    this.snapshot = snapshot; this.view = {...camera}
    this.previewVersion = null
    const tangent = Math.tan((camera.verticalFov || Math.PI / 6) / 2)
    this.imageryProjection = prepareImageryProjection(snapshot, this.view, tangent)
    const inView = frustumVisibility(snapshot.projectionView, this.imageryProjection.sides)
    this.frame = {projectionScale: [camera.height / (camera.width * tangent), 1 / tangent], projection: projectionMatrix(snapshot, depth), eyeOrigin: snapshot.cameraPosition, logDepth: depth.factor,
      // Reproject compatible orbit or translated detail with the new frustum
      // over permanent roots. A stale stage must still own the active selection.
      reusesProjection: (spec, staging) => {
        if (staging) {
          const root = this.pipeline.rootForImages(spec.images)
          if (!root || root.spec.images !== spec.images || spec.images !== this.images ||
              spec.viewVersion !== this.navigation.version) return false
        }
        if (reprojectsPan(spec)) return true
        // Flight transit has its own coverage and publication contract.
        if (desktopFlight && this.preferVisible && !this.flightActive) return false
        const past=spec.camera
        return past && !camera.model && camera.model===past.model && camera.range<=past.range &&
          Math.abs(camera.longitude-past.longitude)<1e-10 && Math.abs(camera.latitude-past.latitude)<1e-10 &&
          camera.targetHeight===past.targetHeight && camera.tilt===past.tilt &&
          (camera.yaw===past.yaw || camera.range===past.range) &&
          camera.width===past.width && camera.height===past.height && camera.verticalFov===past.verticalFov
      },
      reprojectsPan,
      zoomCover: (spec, shown) => !!(shown.camera && spec.camera &&
        camera.range > shown.camera.range * 1.015 && camera.range <= spec.camera.range * 1.04 &&
        Math.abs(camera.tilt-spec.camera.tilt)<.12 && Math.abs(camera.yaw-spec.camera.yaw)<.2 &&
        projectionOverlap(spec.camera)),
      orbitCover: (spec,shown) => !this.flightActive&&sameOrbit(spec.camera,camera)&&sameOrbit(shown.camera,camera)&&
        projectionOverlap(spec.camera)&&orientationDistance(spec.camera,camera)+1e-7<orientationDistance(shown.camera,camera),
      cull: 'cw', visible: draw => draw.viewVersion === this.previewVersion ? draw.visible : inView(draw.bounds)}
    this.scheduleFrame()
    return snapshot
  }
  setView(camera, threshold, budget = {}, projection, wheelSettled = false, wheelPreview = false) {
    const previous = this.selectionProjection?.camera
    const outward = desktopFlight && this.preferVisible && this.manifest.radius && !this.flightActive &&
      !camera.model && previous && !previous.model &&
      (camera.range > previous.range * 1.000001 ||
       this.coherentOutward && camera.range >= previous.range * .999999 &&
       Math.abs(camera.tilt-previous.tilt)<1e-8 && Math.abs(camera.yaw-previous.yaw)<1e-8 &&
       Math.abs(camera.longitude-previous.longitude)<1e-8 && Math.abs(camera.latitude-previous.latitude)<1e-8)
    this.coherentOutward = !!outward
    this.localOrbit = desktopFlight&&this.preferVisible&&this.manifest.radius&&!this.flightActive&&
      (sameOrbit(previous,camera)&&(orientationDistance(previous,camera)>1e-7||this.localOrbit))
    this.interactionPreview=wheelPreview
    this.preview(camera, projection, true)
    this.selectionProjection = this.imageryProjection
    const {displayedCut, rootCut, surfaceLost, surfaceBridge} = this.pipeline
    // A compatible detail cut and permanent roots can cover the quiet wheel
    // pose while the final terrain selection is prepared.
    const retainedDetail = !this.flightActive && !surfaceLost && !surfaceBridge &&
      displayedCut && rootCut && displayedCut !== rootCut &&
      displayedCut.state === 'displayed' && rootCut.state === 'displayed' &&
      displayedCut.spec.images === rootCut.spec.images &&
      displayedCut.spec.source === this.source && rootCut.spec.source === this.source
    const coveredWheelView = (wheelSettled || wheelPreview) && retainedDetail && this.frame.reusesProjection(displayedCut.spec, false)
    const coveredLocalView = retainedDetail && this.frame.reprojectsPan(displayedCut.spec)
    // Keep the current projection over the permanent roots while selecting
    // the next preview. Publishing a new global overview here would replace
    // detail that these two compatible cuts can already draw.
    const coveredPreview = coveredWheelView && wheelPreview &&
      Number.isFinite(displayedCut.spec.achievedError) && displayedCut.spec.achievedError <= Math.fround(INTERMEDIATE_TERRAIN_THRESHOLD)
    this.selectTerrain(camera, threshold, budget, false, Boolean(coveredLocalView || coveredWheelView && wheelSettled), Boolean(coveredPreview))
    this.frame.viewVersion = this.previewVersion = this.navigation.version
  }
  selectTerrain(camera, threshold, budget, landing = false, reuseDetailCut = false, coveredPreview = false) {
    // A travelling camera uses the native intermediate terrain level. The
    // arrival selects at the configured precision for the stationary view.
    const terrainThreshold = desktopFlight && !landing && this.flightActive && this.preferVisible && this.manifest.radius && threshold > 0
      ? Math.max(threshold, INTERMEDIATE_TERRAIN_THRESHOLD) : threshold
    const anchorScale = terrainThreshold > threshold ? terrainThreshold / threshold : 1
    const imageryBudget = {maximumImageryAnchorDepth: Math.max(0, this.adapter.maximumDepth - 1),
      imageryAnchorSpan: 2 * this.adapter.source.tile_size * this.targetPixelError * 2 * Math.tan((camera.verticalFov || Math.PI / 6) / 2) / camera.height * anchorScale}
    // An admitted transit overview and permanent roots already cover the
    // moving view. Reuse them while the next transit cut is being selected.
    const root = this.pipeline.rootCut
    const overview = this.pipeline.flightCut?.spec.flightCoverage ? this.pipeline.flightCut : this.pipeline.displayedCut
    const coveredTransit = terrainThreshold > threshold && !this.pipeline.surfaceLost && !this.pipeline.surfaceBridge &&
      root?.state === 'displayed' && root.spec.source === this.source && root.spec.images === this.images &&
      overview?.spec.flightCoverage && overview.spec.source === this.source && overview.spec.images === this.images
    // Preserve settled terrain endpoints during an arc. Transit cuts still
    // publish normally, but their coarse poses cannot replace the endpoints.
    const rememberView = !desktopFlight || !this.flightActive || landing
    let overviewCamera = null
    const previous = this.navigation.displayCamera, displayed = this.pipeline.displayedCut
    const broad = spec => spec?.camera && spec.images === this.images &&
      spec.camera.range >= camera.range*4.2 && spec.camera.range <= camera.range*9 &&
      Math.abs(spec.camera.tilt-camera.tilt)<.12 && Math.abs(spec.camera.yaw-camera.yaw)<.2 &&
      overlapsProjection(spec.camera,camera,this.snapshot,this.manifest.radius)
    // Prepare one bounded, wider local cut before entering a cold close-up.
    // This supplies an actual geographic parent cover for the next outward
    // gesture, rather than stitching an old fine island onto global roots.
    if (desktopFlight && this.preferVisible && this.manifest.radius && !camera.model && camera.range<=5000 &&
        !this.flightActive && !this.coherentOutward && !coveredPreview && !landing &&
        (!previous || previous.range>camera.range*1.5) &&
        !broad(this.pipeline.flightCut?.spec) && !broad(displayed?.spec))
      overviewCamera = {...camera,range:camera.range*4.5,verticalFov:Math.min(1.2,camera.verticalFov*1.5)}
    this.navigation.setView(camera, terrainThreshold, {...imageryBudget, ...budget}, landing, reuseDetailCut,
      coveredPreview || Boolean(coveredTransit), rememberView,overviewCamera)
  }
  hasDetailedPose(camera) {
    return this.recentDetailedPoses.includes(poseKey(camera))
  }
  primeLandingTexture(landing, camera) {
    this.cancelLandingTexture()
    const pending = this.landingTexture = {landing, handles:[]}
    if (!this.adapter.global || !this.manifest.radius || this.hasDetailedPose(camera)) return
    const source = this.adapter.source
    // Warm the parents surrounding the endpoint. A single centre tile can
    // leave most of the focus on root imagery when the view crosses its edges.
    const span = 4 * camera.range * Math.tan(camera.verticalFov / 2) * Math.max(1, camera.width / camera.height)
    const level = Math.min(source.maximum_level,
      Math.floor(Math.log2(2 * Math.PI * this.manifest.radius / (span * source.level_zero_columns))))
    if (!(level >= 1)) return
    const rows = source.level_zero_rows * 2 ** level, columns = source.level_zero_columns * 2 ** level
    const y = (90 - camera.latitude) * rows / 180, x = (camera.longitude + 180) * columns / 360
    const row = Math.min(rows - 1, Math.max(0, Math.floor(y)))
    const column = Math.min(columns - 1, Math.max(0, Math.floor(x)))
    const adjacentRow = row + (y - row < .5 ? -1 : 1)
    const adjacentColumn = (column + (x - column < .5 ? -1 : 1) + columns) % columns
    const rowRange = adjacentRow < 0 || adjacentRow >= rows ? [row] : [row, adjacentRow]
    for (const tileRow of rowRange) for (const tileColumn of [column, adjacentColumn]) {
      if (pending.handles.length >= this.pipeline.maximumConcurrentRequests) return
      const tile = {level, row:tileRow, column:tileColumn}, key = 'imagery/' + this.imageryVersion + '/' + tileId(tile)
      try {
        const handle = this.pipeline.primeTexture(this.source, this.texture(tile, key))
        if (!handle) return
        pending.handles.push(handle)
        handle.promise.catch(() => {})
      } catch (_) {
        // Normal view requests retain ownership of source errors.
      }
    }
  }
  cancelLandingTexture() {
    if (this.landingTexture) for (const handle of this.landingTexture.handles) handle.cancel()
    this.landingTexture = null
  }
  prepareLanding(camera, threshold, prepareArc) {
    this.cancelImagery()
    this.selectionProjection = prepareImageryProjection(snapshotFor(this.manifest, camera), camera)
    this.selectTerrain(camera, threshold, {}, true)
    this.plannedLandingVersion = this.flightLandingVersion = this.navigation.version
    this.arcLandingVersion = prepareArc ? this.plannedLandingVersion : undefined
    return this.plannedLandingVersion
  }
  prepareLandingPicture() {
    const {surfaceStage: stage, renderHAL: hal} = this.pipeline
    const target = hal.landingTarget
    if (!target || this.closed || this.paused || !this.flightActive || !stage?.spec.arcLanding ||
        stage.state !== 'ready' || stage.spec.images !== this.images || stage.admission?.missingCount !== 0 ||
        stage.spec.viewVersion !== this.plannedLandingVersion || stage.spec.fade && !stage.skipFade) return
    this.discardLandingPicture()
    const {snapshot, camera} = this.selectionProjection
    const depth = depthEncoding(snapshot, hal.webgl2 || hal.fragmentDepth), tangent = Math.tan(camera.verticalFov / 2)
    const frame = {projectionScale:[camera.height / (camera.width*tangent),1/tangent],
      projection:projectionMatrix(snapshot, depth), eyeOrigin:snapshot.cameraPosition, logDepth:depth.factor,
      cull:'cw', environment:this.environment, debug:this.debug, radius:this.manifest.radius, snapshot,
      overlays:this.overlays, draws:[]}
    const picture = this.landingPicture = {stage, target, frame, pose:poseKey(camera), token:Symbol(), draws:[], ready:false}
    picture.job = this.tasks.runBackground(this.drawLandingPicture(picture))
    picture.job.promise.catch(() => {})
  }
  *drawLandingPicture(picture) {
    const {stage, frame, target} = picture, hal = this.pipeline.renderHAL
    const current = () => picture === this.landingPicture && this.pipeline.surfaceStage === stage &&
      stage.state === 'ready' && stage.spec.images === this.images && target === hal.landingTarget &&
      this.flightActive && !this.paused && !this.closed && !this.pipeline.surfaceLost
    if (!current()) return
    target.token = null
    let first = true, scanned = 0
    for (const draw of stage.resolved) {
      if (draw.visible) {
        for (let i = 0; i < 3; ++i) draw.origin[i] = draw.anchorOrigin[i] - frame.eyeOrigin[i]
        if (stage.spec.fade && draw.previous) draw.mix = 1
        frame.draws.push(draw)
        picture.draws.push(draw)
      }
      if (++scanned === LANDING_DRAW_BATCH) {
        if (frame.draws.length) {
          if (!hal.drawLandingChunk(frame, target, first, false)) return
          first = false
          frame.draws.length = 0
        }
        scanned = 0
        yield
        if (!current()) return
      }
    }
    if (picture.draws.length && hal.drawLandingChunk(frame, target, first, true)) {
      target.token = picture.token
      picture.ready = true
    }
    frame.draws.length = 0
  }
  discardLandingPicture() {
    const picture = this.landingPicture
    if (!picture) return
    this.landingPicture = null
    if (picture.target.token === picture.token) picture.target.token = null
    picture.job?.cancel()
  }
  canSubmitResidentCut(stage) {
    if (!desktopFlight || !this.preferVisible || !this.manifest.radius || this.flightActive ||
        !this.frame || this.pipeline.fading || stage?.state !== 'ready' || stage.admission?.missingCount !== 0) return false
    const spec = stage.spec, shown = this.pipeline.displayedCut?.spec
    const capture = spec.groundCapture
    return capture && captureDraws(shown?.groundCapture) === captureDraws(capture) &&
      spec.images === this.images && shown.images === this.images &&
      (!spec.fade || stage.skipFade) && spec.draws.length <= shown.draws.length &&
      spec.viewVersion === this.navigation.version &&
      (spec.viewVersion === this.frame.viewVersion || this.frame.reusesProjection(spec, true))
  }
  scheduleFrame(surfaceReady = false) {
    if (this.closed || this.paused || !this.frame || this.frameTask !== null || this.pipeline.surfaceLost) return
    if (this.requestPresentation) {
      const stage = surfaceReady && this.pipeline.surfaceStage
      const resident = stage && this.canSubmitResidentCut(stage) ?
        () => !this.closed && !this.paused && !this.pipeline.surfaceLost &&
          this.pipeline.surfaceStage === stage && this.canSubmitResidentCut(stage) : null
      this.requestPresentation(resident)
      return
    }
    this.frameTask = this.tasks.scheduleFrame(time => {
      this.frameTask = null
      try { this.render(time) }
      catch (error) { this.onState({phase: 'failed', error}); this.pause() }
    })
  }
  render(time) {
    if (this.closed || this.paused || !this.frame || this.pipeline.surfaceLost) return false
    const frame = {...this.frame, flightImages: this.flightActive && this.images, time, environment: this.environment, debug: this.debug,
      radius: this.manifest.radius, snapshot: this.snapshot, overlays: this.overlays}
    const picture = desktopFlight && this.landingPicture
    if (picture && picture.ready && !this.flightActive && picture.stage === this.pipeline.surfaceStage &&
        picture.stage.spec.images === this.images && picture.target === this.pipeline.renderHAL.landingTarget &&
        picture.stage.spec.viewVersion === frame.viewVersion && this.previewVersion === frame.viewVersion &&
        picture.pose === poseKey(this.view) &&
        picture.frame.environment === frame.environment && picture.frame.overlays === frame.overlays &&
        picture.frame.debug === frame.debug && picture.frame.logDepth === frame.logDepth &&
        frame.eyeOrigin.every((value, index) => value === picture.frame.eyeOrigin[index]) &&
        frame.projection.every((value, index) => value === picture.frame.projection[index]))
      frame.landingPicture = picture
    const submitted = this.pipeline.renderFrame(frame)
    if (picture && !this.flightActive) this.discardLandingPicture()
    if (submitted) {
      const root = this.pipeline.rootCut
      if (root?.spec.images === this.images && this.committedImages !== this.images) {
        this.committedImages = this.images
        this.retirePreviousSources()
      }
    }
    if (submitted) { this.submitted = this.pipeline.lastDrawCount; this.onFrame(this.snapshot, time); if (this.pipeline.fading) this.scheduleFrame() }
    return submitted
  }
  cancelFrame() {
    if (desktopFlight) this.discardLandingPicture()
    if (this.frameTask !== null) this.tasks.cancelFrame(this.frameTask)
    this.frameTask = null
  }
  texture(tile, key) {
    const adapter = this.adapter, size = adapter.source.tile_size, source = this.images
    const url = this.resolveTile(adapter.requestTile(tile))
    const descriptors = desktopFlight && source === this.images && this.imageDescriptors
    // A custom resolver may renew a URL without changing its tile key.
    const previous = descriptors && descriptors.get(key)
    if (previous && previous.imageRequest.url === url) return previous
    const descriptor = {key, kind: 'texture', bytes: rgbaBytes(size, size, this.mipmaps), mipmaps: this.mipmaps, width: size, height: size,
      imageRequest: {key, source, url, maxBytes: this.maximumTileBytes,
        limits: {maximumBytes: this.maximumTileBytes, maximumDimension: size, maximumPixels: size * size,
          expectedWidth: size, expectedHeight: size}}}
    if (!descriptors) return descriptor
    if (descriptors.size >= this.maximumTiles * 2 && !previous)
      descriptors.delete(descriptors.keys().next().value)
    descriptors.set(key, surfaceImage(descriptor))
    return descriptor
  }
  async layouts(capture, work, leases, viewRestricted) {
    const shared = await work.wait(sharedTables(this.pipeline, this.source)), unique = new Map()
    try {
      await work.wait(this.tasks.runBackground((function* () {
        let count = 0
        const rows = captureDraws(capture)
        for (let i = 0; i < rows.length; ++i) {
          const draw = drawAt(rows, i, viewRestricted)
          if (draw) {
            const key = layoutKey(draw)
            if (!unique.has(key)) unique.set(key, draw)
          }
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
  *prioritizedCutLevels(capture, draws, viewRestricted, projection, unavailable, maximumTiles, target, feedback) {
    const {adapter} = this
    const source = adapter.source, demands = [], node = {}
    let index = 0
    const rows = captureDraws(capture)
    for (let i = 0; i < rows.length; ++i) {
      const terrain = drawAt(rows, i, viewRestricted)
      if (!terrain) continue
      const draw = draws[index++]
      const metric = terrain.visible && !feedback ? this.pipeline.geometryMetric(this.source, draw.positions) : null
      const ceiling = Math.min(terrain.anchor[0] + adapter.levelOffset + 1, source.maximum_level)
      for (let quadrant = 0; quadrant < 4; ++quadrant) {
        quadrantNode(terrain.anchor, quadrant, node)
        const sampling = node.level + adapter.levelOffset
        const unitError = !terrain.visible ? 0 : feedback ? feedback.errors[4 * terrain.slot + quadrant] :
          projectedTexelBound(metric, quadrant, terrain.origin, projection.snapshot, projection.camera,
            unscaledImagery, source.tile_size, projection)
        const rootError = unitError * 2 ** (sampling + (terrain.anchor[0] >= 27 ? 1 : 0))
        let level = rootError > target ? Math.min(ceiling, Math.ceil(Math.log2(rootError / target))) : 0
        const scale = 2 ** (sampling - level)
        let row = Math.floor(node.row / scale), column = Math.floor(node.column / scale)
        while (level && unavailable.has(`${level}/${row}/${column}`)) {
          --level
          row = Math.floor(row / 2); column = Math.floor(column / 2)
        }
        demands.push({level, row, column, rootError})
      }
      yield
    }
    return yield* prioritizeImagery(demands, maximumTiles, source.level_zero_rows * source.level_zero_columns,
      unavailable, target)
  }
  *build(capture, layouts, root, version, fine, unavailable, firstTiles = null, viewRestricted = false,
    tileLimit = this.maximumTiles, allocationError = this.targetPixelError, feedback = null,
    planCache = desktopFlight ? {textureBindings: new Map(), positions: new Map()} : null, priorityLevels = null) {
    const resources = new Map(), draws = [], tiles = new Set(), adapter = this.adapter, images = this.images
    const meshLayouts = new Map()
    const textureKeys = desktopFlight ? new Map() : null
    const imageVersion = this.imageryVersion
    const checkSource = () => {
      if (this.images !== images || this.imageryVersion !== imageVersion) throw abortError()
    }
    const projection = planCache?.projection || this.selectionProjection || prepareImageryProjection(this.snapshot, this.view)
    // Geometry and imagery can publish at different rates. Rebind each new
    // quadrant to its finest displayed ancestor in the active source.
    const displayed = this.pipeline.displayedCut && this.pipeline.displayedCut.spec
    // A sampled rectangle depends on the anchor, quadrant and active image
    // source. Carry its immutable value across adjacent captures, while each
    // cut keeps its own texture admission and resolved GPU handles.
    const previousBindings = desktopFlight && displayed?.images === images && displayed.groundCapture
      ? this.bindingsByCapture?.get(captureDraws(displayed.groundCapture)) : null
    const selectResident = this.pipeline.renderHAL && this.pipeline.renderHAL.residentImagery
    let resident = !root && displayed && displayed.images === this.images && displayed.tiles
    if (!root && !fine && this.preferVisible && selectResident)
      resident = yield* selectResident.call(this.pipeline.renderHAL, this, resident)
    // Published cuts and adapter snapshots expose stable tile sets to this scene.
    const reusableIndex = desktopFlight && resident && (
      displayed && resident === displayed.tiles && this.specs && this.specs.has(displayed) ||
      selectResident && selectResident.isSnapshot && selectResident.isSnapshot(this, resident))
    let residentIndex = reusableIndex && residentImageryIndexes.get(resident)
    if (!residentIndex) {
      residentIndex = yield* indexResidentImagery(resident)
      if (reusableIndex) residentImageryIndexes.set(resident, residentIndex)
    }
    const {residentLevels, residentRows,atlasRows,atlasLevels} = residentIndex
    let imageryError = 0, sourceLimited = false, anchorLimited = false, tileLimited = false, fade = false, oversubscribed = false,composedImagery=false
    let lowestImageLevel=Infinity, highestImageLevel=0
    const globe = this.manifest.radius > 0
    if (desktopFlight && !planCache.positionInputs) {
      // Every position in this capture uses the same leased layout table.
      planCache.positionInputs = {capture, layouts, pipeline:this.pipeline, shaded:this.shaded, globe}
    }
    const buffer = (key, data, target = 'vertex') => {
      if (resources.has(key)) return key
      let descriptor = desktopFlight && layoutResourceDescriptors.get(data)
      if (!descriptor || descriptor.key !== key || descriptor.target !== target) {
        descriptor = layoutBufferDescriptor(key, data, target)
        if (desktopFlight) layoutResourceDescriptors.set(data, surfaceBuffer(descriptor))
      }
      resources.set(key, descriptor)
      return key
    }
    // Neighboring terrain fragments can share the same imagery anchor. A
    // quadrant/level binding depends only on this anchor and the source.
    const levels = [[], [], [], []], residentAncestors = [], residentAtlases=[]
    const stride = adapter.source.maximum_level + 1
    const ancestorKeys = desktopFlight ? new Array(4 * stride) : null
    const ancestorGenerations = desktopFlight ? new Uint32Array(4 * stride) : null
    const nodes = desktopFlight ? [{}, {}, {}, {}] : null
    const levelScales = desktopFlight ? Array.from({length:stride}, (_, level) => 2 ** level) : null
    const texels = !feedback && planCache?.texels?.projection === projection ? planCache.texels : null
    let bindingDraw, sharedBindingsForAnchor, anchorGeneration = 0, depthScale
    // Most occupied levels belong to another part of the view. Reuse the
    // exact source tile ID on a hit and avoid allocating a string on a miss.
    const ancestorKey = (quadrant, level) => {
      const index = quadrant * stride + level
      if (ancestorGenerations[index] !== anchorGeneration) {
        const node = nodes[quadrant], scale = depthScale / levelScales[level]
        const rows = residentRows.get(level)
        const columns = rows && rows.get(Math.floor(node.row / scale))
        ancestorKeys[index] = columns && columns.get(Math.floor(node.column / scale)) || null
        ancestorGenerations[index] = anchorGeneration
      }
      return ancestorKeys[index]
    }
    const bind = (quadrant, level) => {
      const row = levels[quadrant]
      let binding = row[level]
      if (desktopFlight) {
        // Scratch bindings live for one build. Each draw keeps the immutable
        // sampled rectangle and texture key, so the next anchor can reuse it.
        if (!binding) row[level] = binding = {resource:{}, uvOffset:[0,0], generation:-1}
        if (binding.generation !== anchorGeneration) {
          bindQuadrant(adapter, nodes[quadrant], quadrant, level, bindingDraw.anchor[0] >= 27, binding)
          const index = quadrant * stride + level
          binding.tileKey = (ancestorGenerations[index] === anchorGeneration && ancestorKeys[index]) || tileId(binding.resource)
          binding.drawBinding = null
          binding.generation = anchorGeneration
        }
        return binding
      }
      if (!binding) {
        binding = quadrantBinding(adapter, bindingDraw, quadrant, level)
        binding.tileKey = tileId(binding.resource)
        row[level] = binding
      }
      return binding
    }
    const bindingForDraw = (binding, quadrant) => {
      if (binding.drawBinding) return binding.drawBinding
      let key = textureKeys && textureKeys.get(binding.tileKey)
      if (!key) {
        key = 'imagery/' + (desktopFlight ? imageVersion : this.imageryVersion) + '/' + binding.tileKey
        // A budget retry only needs the tile identity. Resolve URLs after
        // both primary and fading textures fit with the permanent roots.
        if (!resources.has(key)) resources.set(key, desktopFlight ? key : this.texture(binding.resource, key))
        if (textureKeys) textureKeys.set(binding.tileKey, key)
      }
      // Each draw owns its array of bindings. The sampled rectangle itself
      // is immutable, including when a fade or atlas replaces one array entry.
      const index = desktopFlight ? binding.resource.level * 4 + quadrant : 0
      let shared = desktopFlight && sharedBindingsForAnchor && sharedBindingsForAnchor[index]
      if (!shared || shared.texture !== key) {
        const scale = binding.uvScale, [u, v] = binding.uvOffset
        shared = surfaceBinding(key, [scale, scale, u, v])
        if (desktopFlight && sharedBindingsForAnchor) sharedBindingsForAnchor[index] = shared
      }
      binding.drawBinding = shared
      return binding.drawBinding
    }
    // Price every permanent root before assigning detail. Offscreen members
    // keep the same globe coverage when input changes before the next cut.
    for (let row = 0; row < adapter.source.level_zero_rows; ++row)
      for (let column = 0; column < adapter.source.level_zero_columns; ++column) tiles.add(tileId({level: 0, row, column}))
    yield
    const rows = captureDraws(capture)
    // Native capture slots are sparse (especially a projected pressure
    // selection). A compact draw count is NOT an upper bound on a slot ID.
    if (desktopFlight && fine && !feedback && !planCache.unitErrors)
      planCache.unitErrors = []
    // The camera consumes already resident geographic fragments, not
    // future residuals. Reuse the index for imagery-only publications.
    const groundEligible = globe && (root || Math.hypot(...projection.snapshot.cameraPosition)-this.manifest.radius<=100000)
    const indexed = groundEligible && this.groundIndexes.get(rows)
    const collectGround = groundEligible && !indexed?.[Number(viewRestricted)]
    const groundIndex = groundEligible ? indexed?.[Number(viewRestricted)] || new ResidentGroundIndex(this.manifest.radius) : null
    for (let slot = 0; slot < rows.length; ++slot) {
      const draw = drawAt(rows, slot, viewRestricted)
      if (!draw) continue
      if (collectGround) groundIndex.add(draw)
      const key = layoutKey(draw)
      let mesh = meshLayouts.get(key)
      let descriptor = desktopFlight && planCache.positions.get(draw)
      if (!mesh) {
        const layout = layouts.get(key).value.buffers
        const shading = this.shaded ? {origin: draw.origin, globe} : null
        mesh = {layout, quote: this.pipeline.core.geometryQuote(layout, shading), uv: null, cell: null, indices: null}
        meshLayouts.set(key, mesh)
        yield
      }
      const {layout, quote} = mesh
      if (!descriptor) {
        const position = `position/${draw.level}/${draw.id.join('/')}/${draw.fragment}/${draw.heightRevision}/${key}/${this.shaded ? 16 : 12}`
        descriptor = {key: position, kind: 'buffer', target: 'vertex', bytes: quote.bytes, workspaceBytes: quote.workspaceBytes}
        if (desktopFlight) {
          descriptor.prepare = prepareTerrainPosition
          descriptor.positionInputs = planCache.positionInputs
          descriptor.positionIndex = slot
          if (planCache.positions.size < MAX_CACHED_POSITIONS) planCache.positions.set(draw, surfaceBuffer(descriptor))
        } else {
          const shading = this.shaded ? {origin: draw.origin, globe} : null
          descriptor.prepare = portablePositionProducer(this.pipeline, capture, draw, layout, shading)
        }
      }
      const position = descriptor.key
      resources.set(position, descriptor)
      const metric = this.pipeline.geometryMetric(this.source, position), bindings = [null, null, null, null]
      const reuseBounds = texels && metric && texels.metrics[slot] === metric
      const storeBounds = texels && metric && draw.visible && !fine && !reuseBounds
      let previous = fine && !desktopFlight ? [null, null, null, null] : null, imageryMask = 0
      if (!bindingDraw || draw.anchor[0] !== bindingDraw.anchor[0] || draw.anchor[1] !== bindingDraw.anchor[1] ||
          draw.anchor[2] !== bindingDraw.anchor[2]) {
        residentAncestors.length = 0
        residentAtlases.length=0
        if (desktopFlight) {
          ++anchorGeneration
          for (let q = 0; q < 4; ++q) quadrantNode(draw.anchor, q, nodes[q])
          depthScale = 2 ** (nodes[0].level + adapter.levelOffset)
          // Within this publication the anchor, quadrant and source level
          // determine the UV. Look up the anchor once before sampling it.
          const anchor = draw.anchor, anchorKey = `${anchor[0]}/${anchor[1]}/${anchor[2]}`
          sharedBindingsForAnchor = planCache.textureBindings.get(anchorKey)
          if (!sharedBindingsForAnchor && planCache.textureBindings.size < MAX_CACHED_ANCHORS) {
            sharedBindingsForAnchor = previousBindings?.get(anchorKey) || []
            planCache.textureBindings.set(anchorKey, sharedBindingsForAnchor)
          }
        } else for (let q = 0; q < 4; ++q) levels[q].length = 0
        bindingDraw = draw
      }
      const ceiling = Math.min(draw.anchor[0] + adapter.levelOffset + 1, adapter.source.maximum_level)
      for (let quadrant = 0; quadrant < 4; ++quadrant) {
        const index = 4 * slot + quadrant
        const unitError = feedback ? feedback.errors[4 * draw.slot + quadrant] : !draw.visible ? 0 :
          reuseBounds ? texels.bounds[index] : projectedTexelBound(metric, quadrant, draw.origin, projection.snapshot,
            projection.camera, unscaledImagery, adapter.source.tile_size, projection)
        if (storeBounds) texels.bounds[index] = unitError
        if (desktopFlight) {
          if (fine && !feedback) planCache.unitErrors[4 * draw.slot + quadrant] = unitError
          if (draw.visible && unitError > 0) imageryMask |= 1 << quadrant
        }
        let ancestorLevel = residentAncestors[quadrant]
        if (ancestorLevel === undefined) {
          ancestorLevel = 0
          for (const level of residentLevels) {
            if (level <= ceiling && (desktopFlight ? ancestorKey(quadrant, level) : resident.has(bind(quadrant, level).tileKey))) {
              ancestorLevel = level
              break
            }
          }
          residentAncestors[quadrant] = ancestorLevel
        }
        const ancestor = bind(quadrant, ancestorLevel)
        const coherentCap = !fine ? planCache?.coherentCap : undefined
        // Near the horizon the screen spans very different ground scales.
        // Reuse target-bounded resident ancestors there; a single absolute
        // level cap would blur the close foreground by many levels.
        const boundedResident = !fine && planCache?.coherent && coherentCap === undefined
        let residentCeiling=boundedResident?0:Infinity
        const targetLevel = fine || coherentCap !== undefined || boundedResident
        let level = targetLevel ? 0 : ancestorLevel
        let bound = level === ancestorLevel ? ancestor : bind(quadrant,level)
        if (coherentCap !== undefined && draw.visible && unitError > 0) {
          // A preview wave is a whole geographic ancestor layer, not a
          // collection of independently refined terrain polygons.
          level = Math.min(ceiling,coherentCap)
          bound = bind(quadrant,level)
        } else if (targetLevel && draw.visible && unitError > allocationError * bind(quadrant,0).uvScale) {
          level = Math.min(ceiling, Math.ceil(Math.log2(unitError / (bind(quadrant,0).uvScale * allocationError))))
          if (boundedResident) {
            residentCeiling=level
            while (level && (level>ancestorLevel || !resident?.has(bind(quadrant,level).tileKey))) --level
          }
          bound = bind(quadrant, level)
        }
        while (firstTiles && level>ancestorLevel && !firstTiles.has(bound.tileKey)) bound=bind(quadrant, --level)
        const desired = level
        if (priorityLevels) {
          level = priorityLevels[draws.length * 4 + quadrant]
          bound = bind(quadrant, level)
        } else {
          while (level && (!desktopFlight||fine||coherentCap!==undefined||boundedResident) && !tiles.has(bound.tileKey) && tiles.size >= tileLimit)
            bound = bind(quadrant, --level)
          if (level < desired) oversubscribed = true
          while (level && unavailable.has(bound.tileKey)) bound = bind(quadrant, --level)
          if (coherentCap !== undefined && level < desired) oversubscribed = true
        }
        // An atlas occupies its parent's geographic domain at twice the
        // physical resolution. It is not a normal child tile/UV rectangle.
        if(desktopFlight&&!fine&&!root&&draw.visible&&unitError>0&&coherentCap===undefined&&atlasLevels.length) {
          let atlas=residentAtlases[quadrant]
          if(atlas===undefined) {
            atlas=null
            const node=nodes[quadrant]
            for(const parent of atlasLevels)if(parent<=ceiling&&parent<adapter.source.maximum_level) {
              const scale=depthScale/levelScales[parent]
              const tileKey=atlasRows.get(parent)?.get(Math.floor(node.row/scale))?.get(Math.floor(node.column/scale))
              if(tileKey&&!unavailable.has(tileKey)) {
                const b=bind(quadrant,parent)
                atlas={...b,resource:{...b.resource},uvOffset:b.uvOffset.slice(),tileKey,drawBinding:null,atlas:true}
                break
              }
            }
            residentAtlases[quadrant]=atlas
          }
          if(atlas&&atlas.resource.level+1>level&&atlas.resource.level+1<=residentCeiling) {
            bound=atlas;level=atlas.resource.level+1;composedImagery=true
          }
        }
        if (draw.visible) {
          const actual = unitError / (bound.uvScale*(bound.atlas?2:1))
          imageryError = Math.max(imageryError, actual)
          if((fine||desktopFlight)&&unitError>0){lowestImageLevel=Math.min(lowestImageLevel,level);highestImageLevel=Math.max(highestImageLevel,level)}
          tileLimited = tileLimited || level < desired || allocationError > this.targetPixelError && level < ceiling && actual > this.targetPixelError
          sourceLimited = sourceLimited || level === adapter.source.maximum_level && actual > this.targetPixelError
          anchorLimited = anchorLimited || level === ceiling && ceiling < adapter.source.maximum_level && actual > this.targetPixelError
        }
        tiles.add(bound.tileKey)
        const current = bindingForDraw(bound, quadrant)
        bindings[quadrant] = current
        if (fine && !planCache?.coherent) {
          const old = bindingForDraw(ancestor, quadrant)
          if (!previous && old !== current) previous = [bindings[0], bindings[1], bindings[2], bindings[3]]
          if (previous) previous[quadrant] = old
          fade = fade || old.texture !== current.texture
        }
        if (desktopFlight && quadrant === 1) yield
      }
      if (storeBounds) texels.metrics[slot] = metric
      if (mesh.uv === null) {
        // The buffer descriptors keep their original order after the first fragment's textures.
        mesh.uv = buffer('uv/' + key, layout.uv)
        mesh.cell = buffer('cell/' + key, layout.cells)
        mesh.indices = buffer('index/' + key, layout.indices, 'index')
      }
      draws.push({slot:draw.slot, positions: position, uv: mesh.uv, cell: mesh.cell,
        indices: mesh.indices, count: layout.indices.length, vertexCount: layout.uv.length / 2,
        cellType: 'uint8', shaded: this.shaded, worldOrigin: draw.origin, origin: draw.origin, bindings, previous: fine && !planCache?.coherent ? previous || bindings : undefined, visible: draw.visible, imageryMask, viewVersion: root ? -1 : version})
      yield
    }
    if (collectGround) {
      const indexes = indexed || []
      indexes[Number(viewRestricted)] = groundIndex
      this.groundIndexes.set(rows,indexes)
    }
    if (desktopFlight) checkSource()
    const rootCut = this.pipeline.rootForImages(this.images)
    if (!root && rootCut) {
      let geometryBytes = 0, scanned = 0
      const rootTextures = fine ? new Set() : null
      // A frozen or retained root may own as many buffers as an entire cut.
      // Price the same resources in bounded turns before publishing it.
      for (const row of resources.values()) {
        if (row.kind === 'buffer') geometryBytes += row.bytes
        if (desktopFlight && ++scanned % RESOURCE_SCAN_BATCH === 0) yield
      }
      for (const row of rootCut.spec.resources) {
        if (row.kind !== 'texture') {
          if (!resources.has(row.key)) geometryBytes += row.bytes
        } else if (fine) rootTextures.add(row.key)
        if (desktopFlight && ++scanned % RESOURCE_SCAN_BATCH === 0) yield
      }
      let active, slots = 0, permanent = 0
      if (fine) {
        const tileBytes = rgbaBytes(adapter.source.tile_size, adapter.source.tile_size, this.mipmaps)
        slots = Math.floor(Math.min(this.pipeline.maximumTextureBytes,
          this.pipeline.maximumSurfaceGpuBytes - geometryBytes) / tileBytes)
        active = new Set([...tiles].map(id => 'imagery/' + this.imageryVersion + '/' + id))
        for (const key of rootTextures) if (!active.has(key)) ++permanent
      }
      if (!viewRestricted && (geometryBytes > this.pipeline.maximumGeometryBytes || fine && active.size + permanent > slots) &&
          hasVisible(rows) && hasOffscreen(rows))
        return yield* this.build(capture, layouts, root, version, fine, unavailable, firstTiles, true, tileLimit, allocationError, feedback, planCache)
      const minimumTiles = adapter.source.level_zero_columns * adapter.source.level_zero_rows
      const pricedLimit = fine ? Math.min(tileLimit, slots - permanent) : 0
      const exceedsTextureBudget = fine && active.size + permanent > slots
      // Only price the global frontier if the full-quality cut hits a limit.
      // The common case can publish its exact targets without a second scan.
      if (desktopFlight && fine && !firstTiles && pricedLimit >= minimumTiles &&
          (oversubscribed || exceedsTextureBudget && (!priorityLevels || pricedLimit < tileLimit))) {
        const scene = this
        function* fundedPlan() {
          const levels = yield* scene.prioritizedCutLevels(capture, draws, viewRestricted, projection, unavailable,
            pricedLimit, allocationError, feedback)
          return yield* scene.build(capture, layouts, root, version, fine, unavailable, null, viewRestricted,
            pricedLimit, allocationError, feedback, planCache, levels)
        }
        const shown = this.pipeline.displayedCut && this.pipeline.displayedCut.spec
        // An exact cached screen measurement can replace this conservative
        // solve. Keep the normal first-detail path for an overview or miss.
        if (planCache.tryCachedFeedback && !feedback && shown && shown.viewRestricted &&
            shown.groundCapture && captureDraws(shown.groundCapture) === rows &&
            shown.images === images && shown.viewVersion === version && this.previewVersion === version &&
            shown.tiles.size > minimumTiles) return {kind: cachedFeedbackRequested, resume: fundedPlan}
        return yield* fundedPlan()
      }
      if (!fine && planCache?.coherentCap > 0 && (oversubscribed || tiles.size > planCache.coherentLimit)) {
        // Lower the whole local preview rather than running out of parent
        // slots in traversal order and leaving disconnected coarse patches.
        --planCache.coherentCap
        return yield* this.build(capture,layouts,root,version,fine,unavailable,firstTiles,viewRestricted,
          tileLimit,allocationError,feedback,planCache)
      }
      if (fine && exceedsTextureBudget && slots - permanent >= minimumTiles && !priorityLevels)
        return yield* this.build(capture, layouts, root, version, fine, unavailable, firstTiles, viewRestricted, slots - permanent, allocationError, feedback, planCache)
      // A depth-first traversal can spend the last slot before reaching the
      // centre of the screen. Coarsen the common error allowance until the
      // entire view fits, while reporting error against the original target.
      if (oversubscribed && allocationError < this.targetPixelError * 2 ** adapter.source.maximum_level)
        return yield* this.build(capture, layouts, root, version, fine, unavailable, firstTiles, viewRestricted, tileLimit, allocationError * 2, feedback, planCache)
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
        for (const [key,row] of resources) {
          if ((typeof row === 'string' || row.kind === 'texture') && !keep.has(key)) resources.delete(key)
          if (desktopFlight && ++scanned % RESOURCE_SCAN_BATCH === 0) yield
        }
      }
    }
    let resourceList
    if (desktopFlight) {
      resourceList = []
      for (const row of resources.values()) {
        if (typeof row === 'string') {
          checkSource()
          const [, , level, tileRow, column,atlas] = row.split('/')
          const tile={level:Number(level),row:Number(tileRow),column:Number(column)}
          resourceList.push(atlas?this.pipeline.renderHAL.composeImagery(this,row,tile):this.texture(tile,row))
          yield
        } else {
          resourceList.push(row)
          if (resourceList.length % RESOURCE_SCAN_BATCH === 0) yield
        }
      }
      checkSource()
    } else resourceList = [...resources.values()]
    const spec = {id: String(++this.serial), fragmentBounds: desktopFlight ? retainedFragmentBounds : fragmentBounds,
      camera: projection.camera, revision: capture.revision, tiles, images: this.images, fade, viewRestricted, viewVersion: root ? -1 : version,
      imageryError: Number.isFinite(imageryError) ? imageryError : null, tileLimited, sourceLimited, anchorLimited,
      mixedImageLevels: highestImageLevel>lowestImageLevel,composedImagery,
      source: this.source, resources: resourceList, cpuAssets: [...layouts.values()], groundIndex,
      draws}
    if (desktopFlight && fine && lowestImageLevel === highestImageLevel)
      spec.imageryCoherence = {coherent:true,uniformLevel:highestImageLevel,
        minimumLevel:highestImageLevel,maximumLevel:highestImageLevel,overlaps:0,measured:!!feedback}
    if (!fine && planCache?.coherent) {
      spec.coherentCap = planCache.coherentCap
      spec.imageryError = null
      spec.tileLimited = spec.sourceLimited = spec.anchorLimited = false
    }
    // Refinement of the displayed view can reveal a complete, resident tile
    // set immediately. Newly uploaded tiles still transition from the ancestors.
    if (desktopFlight && fine && fade && this.preferVisible && displayed && displayed.images === this.images &&
        displayed.viewVersion === version && !tileLimited && imageryError <= this.targetPixelError)
      spec.fadeNewTexturesOnly = true
    return spec
  }
  *firstDetailTiles(spec, count = this.pipeline.maximumConcurrentRequests, progressive = false, errors = null,regional=false,force=false) {
    const shown=this.pipeline.displayedCut && this.pipeline.displayedCut.spec
    if (!shown || shown.images!==this.images || shown.revision!==spec.revision) return null
    const owner=this.pipeline.sources.get(this.images), candidates=new Map(), m=this.snapshot.projectionView
    const tileIds = new Map(), oldDraws = new Map()
    if (progressive) for (const draw of shown.draws) {oldDraws.set(draw.slot,draw);yield}
    const projected = (point, row) => m[row+3]+m[row]*point[0]+m[row+1]*point[1]+m[row+2]*point[2]
    for (const draw of spec.draws) {
      if (draw.visible) {
        let distance
        for (let quadrant = 0; quadrant < draw.bindings.length; ++quadrant) {
          if(regional&&draw.imageryMask!==undefined&&!(draw.imageryMask&(1<<quadrant)))continue
          const key = draw.bindings[quadrant].texture
          const cached = owner.entries.get(key)
          if (!progressive && cached && cached.state === 'ready') continue
          let tile = tileIds.get(key)
          if (tile === undefined) {
            tile = key.slice(key.indexOf('/', key.indexOf('/') + 1) + 1)
            tileIds.set(key, tile)
          }
          const old = oldDraws.get(draw.slot)?.bindings[quadrant]
          if (regional ? old?.texture===key||!force&&old&&imageLevel(old.texture)>=imageLevel(key) : shown.tiles.has(tile)) continue
          // Shared textures keep the closest visible fragment. Warm fragments
          // need no projection, and readiness can still change between yields.
          if (distance === undefined) {
            const origin = draw.worldOrigin, w = projected(origin, 12)
            distance = w > 0 ? Math.hypot(projected(origin, 0), projected(origin, 4)) / w : Infinity
          }
          const scale = old && draw.bindings[quadrant].rect[0]*(key.endsWith('/children')?2:1)
          const oldScale=old&&old.rect[0]*(old.texture.endsWith('/children')?2:1)
          const unit = errors?.[draw.slot*4+quadrant]
          const score = old ? Math.max(0,Number.isFinite(unit) ?
            unit/oldScale-unit/scale : Math.log2(scale/oldScale)) : 0
          const previous = candidates.get(tile)
          if (!previous || score > previous.score || score === previous.score && distance < previous.distance)
            candidates.set(tile,{score,distance})
        }
      }
      yield
    }
    // Cover the focus with one request wave, then publish the complete cut.
    // Both stages use the same source, target tiles and normal resource limits.
    if(!candidates.size||!force&&candidates.size<=count)return null
    const ranked=[...candidates].sort((a,b)=>b[1].score-a[1].score||a[1].distance-b[1].distance)
    return new Set((force?ranked:ranked.slice(0,count)).map(x=>x[0]))
  }
  // Price mandatory owners, not the physical cache high-water mark. A
  // partial publication must fit BEFORE, as well as after, the old cut
  // retires. Both the planner and physical admission use the same resources.
  *imageryHandoff(spec,shown,root,geometryOnly=false) {
    const p=this.pipeline,names=new Map()
    let bytes=0,textures=0,scanned=0
    for(const [resources,geometry] of [[root.resources,false],[shown.resources,false],[spec.resources,geometryOnly]])for(const row of resources) {
      if(!(geometry&&row.kind==='texture')&&!names.has(row.key)) {
        names.set(row.key,row);bytes+=row.bytes
        if(row.kind==='texture')textures+=row.bytes
      }
      if(++scanned%RESOURCE_SCAN_BATCH===0)yield
    }
    const room=Math.min(p.maximumTextureBytes-textures,p.maximumSurfaceGpuBytes-bytes)
    const entries=(p.maximumSurfaceEntries||Infinity)-names.size
    return {names,room,entries,fits:room>=0&&bytes-textures<=p.maximumGeometryBytes&&entries>=0}
  }
  *focusCut(spec, firstTiles, fade = true,regional=false,funding=null) {
    const displayed = this.pipeline.displayedCut, root = this.pipeline.rootCut
    const shown = displayed && displayed.spec
    if (!shown || !root || shown.images !== spec.images || shown.revision !== spec.revision) return null
    const prefix = `imagery/${this.imageryVersion}/`
    let requested = new Set([...firstTiles].map(id => prefix + id))
    const shownDraws = new Map()
    let scanned = 0
    for (const draw of shown.draws) {
      if (shownDraws.has(draw.slot)) return null
      shownDraws.set(draw.slot, draw)
      if (++scanned % RESOURCE_SCAN_BATCH === 0) yield
    }
    if (spec.imageryCoherence?.coherent) {
      // A partial request wave owns a connected geographic replacement
      // group. Splitting an old parent or merging several old children is a
      // single publication; selecting one of its descendants is not enough.
      const parents=new Map(),children=new Map()
      const link=(map,a,b)=>{
        let set=map.get(a)
        if(!set)map.set(a,set=new Set())
        set.add(b)
      }
      for(const draw of spec.draws) {
        const old=shownDraws.get(draw.slot)
        if(!old)return null
        for(let q=0;draw.visible&&q<4;++q)if(draw.imageryMask&(1<<q)) {
          let before=old.bindings[q].texture;const after=draw.bindings[q].texture
          if(before===after)continue
          // Roots are provisional coverage, not a settled geographic domain.
          // One bounded local parent region can fill without waiting for the
          // other side of the viewport to finish downloading.
          if(regional&&rootImage(before)) {
            const [level,row,column]=after.split('/').slice(2,5).map(Number)
            before+='@'+tileId(imageParent({level,row,column},Math.max(0,level-2)))
          }
          link(parents,after,before);link(children,before,after)
        }
        yield
      }
      const visited=new Set()
      if(regional&&funding) {
        // Close each connected replacement independently. A fixed number
        // of requested leaves is not a bound on the actual handoff bytes.
        // Try further groups when an expensive high-priority group cannot
        // fit; under pressure prefer groups that retire obsolete domains.
        const base=yield* this.imageryHandoff(spec,shown,root.spec,true)
        if(!base.fits)return null
        const desired=new Map(),groups=[],done=new Set()
        for(const row of spec.resources){desired.set(row.key,row);yield}
        for(const key of requested) {
          if(done.has(key)||!parents.has(key))continue
          const pending=[key],oldKeys=new Set();done.add(key)
          let added=0,released=0,entries=0
          for(let i=0;i<pending.length;++i) {
            const next=pending[i]
            if(!base.names.has(next)) {
              const row=desired.get(next)
              if(!row)return null
              added+=row.bytes;++entries
            }
            for(const old of parents.get(next)||[])if(!oldKeys.has(old)) {
              oldKeys.add(old)
              const row=base.names.get(old)
              if(row&&!desired.has(old)&&!rootImage(old))released+=row.bytes
              for(const child of children.get(old)||[])if(!done.has(child)){done.add(child);pending.push(child)}
              yield
            }
            yield
          }
          groups.push({pending,added,released,entries})
        }
        if(funding.pressure)groups.sort((a,b)=>(a.added-a.released)-(b.added-b.released))
        requested=new Set();let bytes=0,entries=0
        for(const group of groups) {
          if(bytes+group.added<=base.room&&entries+group.entries<=base.entries&&
              (!requested.size||requested.size+group.pending.length<=funding.count)) {
            for(const key of group.pending)requested.add(key)
            bytes+=group.added;entries+=group.entries
          }
          yield
        }
        if(!requested.size)return null
      } else {
        const pending=[...requested]
        for(let i=0;i<pending.length;++i) {
          for(const old of parents.get(pending[i])||[])if(!visited.has(old)) {
            visited.add(old)
            for(const next of children.get(old)||[])if(!requested.has(next)) {
              requested.add(next);pending.push(next)
            }
            yield
          }
        }
      }
      // If the selected group is the entire target, publish it once.
      if(requested.size>=parents.size)return null
    }
    const outstanding = new Set(requested)
    const draws = [], textures = new Set(), tiles = new Set()
    for (const draw of spec.draws) {
      const fallback = shownDraws.get(draw.slot)
      if (!fallback || fallback.positions !== draw.positions || fallback.uv !== draw.uv) return null
      const previous = fallback.bindings, bindings = []
      for (let q = 0; q < draw.bindings.length; ++q) {
        const fine = draw.bindings[q], old = previous[q]
        // Off-screen root fallback has no current detail demand. Do not
        // keep an otherwise obsolete visible domain pinned by those slots.
        const hidden=regional&&(!draw.visible||!(draw.imageryMask&(1<<q)))
        const binding = requested.has(fine.texture)||hidden&&rootImage(fine.texture) ? fine : old
        if (!binding.texture.startsWith(prefix) || !old.texture.startsWith(prefix)) return null
        if (draw.visible && binding.texture !== old.texture) outstanding.delete(binding.texture)
        textures.add(binding.texture); if (fade) textures.add(old.texture)
        tiles.add(binding.texture.slice(prefix.length))
        bindings.push(binding)
      }
      draws.push({...draw, bindings, previous:fade ? previous : undefined})
      yield
    }
    if (outstanding.size) return null
    const safe=spec.imageryCoherence?.coherent && (yield* auditImageryCut(draws,regional))
    if(safe&&!safe.coherent)return null
    const imageryCoherence=regional?undefined:safe||undefined
    return yield* this.finishImageryPreview(spec,displayed,root,draws,textures,tiles,fade,imageryCoherence)
  }
  // Before loading a whole fine layer, supply a cheap local ancestor to
  // completely uncovered regions. Never paint that parent over an already
  // represented non-root domain (including a composed atlas).
  *localGapCut(spec,unavailable) {
    const p=this.pipeline,displayed=p.displayedCut,root=p.rootCut,shown=displayed?.spec
    if(!shown||!root||!spec.imageryCoherence?.coherent||shown.images!==spec.images||shown.revision!==spec.revision)return null
    const old=new Map(),blocked=new Set(),occupied=new Set(),groups=new Map(),prefix='imagery/'+this.imageryVersion+'/'
    const occupy=(cell)=>{
      occupied.add(tileId(cell))
      for(let z=cell.level;z>=0;--z)blocked.add(tileId(imageParent(cell,z)))
    }
    const clear=cell=>{
      if(blocked.has(tileId(cell)))return false
      for(let z=cell.level-1;z>=0;--z)if(occupied.has(tileId(imageParent(cell,z))))return false
      return true
    }
    for(const d of shown.draws) {
      old.set(d.slot,d)
      for(let q=0;d.visible&&q<4;++q)if((d.imageryMask===undefined||d.imageryMask&(1<<q))&&!rootImage(d.bindings[q].texture)) {
        const [z,row,column]=d.bindings[q].texture.split('/').slice(2,5).map(Number)
        occupy({level:z,row,column})
      }
      yield
    }
    for(const d of spec.draws) {
      const before=old.get(d.slot)
      if(!before||before.positions!==d.positions||before.uv!==d.uv)return null
      for(let q=0;d.visible&&q<4;++q)if(d.imageryMask&(1<<q)&&rootImage(before.bindings[q].texture)) {
        const b=d.bindings[q],level=imageLevel(b.texture)-2
        if(level<1)continue
        const foot=footprint(b),cell=imageParent(foot,Math.min(foot.level,level)),id=tileId(cell)
        if(!unavailable.has(id)&&clear(cell)){let g=groups.get(id);if(!g)groups.set(id,g={cell,leaves:new Set()});g.leaves.add(b.texture)}
      }
      yield
    }
    const selected=new Map(),extra=[],funding=yield* this.imageryHandoff(spec,shown,root.spec,true)
    if(!funding.fits)return null
    let bytes=0,entries=0
    for(const [id,g] of [...groups].filter(([,g])=>g.leaves.size>1).sort((a,b)=>b[1].leaves.size-a[1].leaves.size)) {
      if(selected.size>=p.maximumConcurrentRequests*4)break
      if(clear(g.cell)) {
        const item=this.texture(g.cell,prefix+id),added=funding.names.has(item.key)?0:item.bytes
        if(bytes+added<=funding.room&&entries+Number(added>0)<=funding.entries) {
          selected.set(id,g);extra.push(item);occupy(g.cell);bytes+=added;entries+=Number(added>0)
        }
      }
      yield
    }
    if(!selected.size)return null
    const draws=[],textures=new Set(),tiles=new Set()
    for(const d of spec.draws) {
      const bindings=old.get(d.slot).bindings.slice()
      for(let q=0;q<4;++q) {
        const b=d.bindings[q],cell=footprint(b)
        if(rootImage(bindings[q].texture))for(let z=cell.level;z>=1;--z) {
          const id=tileId(imageParent(cell,z)),g=selected.get(id)
          if(g){bindings[q]=surfaceBinding(prefix+id,rectangle(cell,g.cell));break}
        }
        textures.add(bindings[q].texture);tiles.add(bindings[q].texture.slice(prefix.length))
      }
      draws.push({...d,bindings,previous:undefined});yield
    }
    if(!(yield* auditImageryCut(draws,true)).coherent)return null
    const preview=yield* this.finishImageryPreview(spec,displayed,root,draws,textures,tiles,false,undefined,extra)
    if(preview)preview.localGapPreview=true
    return preview
  }
  *finishImageryPreview(spec,displayed,root,draws,textures,tiles,fade,imageryCoherence,extra=[]) {
    const shown=displayed.spec;let scanned=0
    const {level_zero_rows, level_zero_columns} = this.adapter.source
    for (let row = 0; row < level_zero_rows; ++row)
      for (let column = 0; column < level_zero_columns; ++column) tiles.add(tileId({level:0,row,column}))
    if (tiles.size > this.maximumTiles) return null

    const resources = new Map()
    for (const item of spec.resources) {
      if (item.kind === 'buffer' || textures.has(item.key)) resources.set(item.key, item)
      if (++scanned % RESOURCE_SCAN_BATCH === 0) yield
    }
    for (const item of shown.resources) {
      if (textures.has(item.key) && !resources.has(item.key)) resources.set(item.key, item)
      if (++scanned % RESOURCE_SCAN_BATCH === 0) yield
    }
    for(const item of extra)if(textures.has(item.key)&&!resources.has(item.key)){resources.set(item.key,item);yield}
    for (const key of textures) if (!resources.has(key)) return null
    const resourceList = []
    let geometryBytes = 0, textureBytes = 0
    const charge = item => { if (item.kind === 'texture') textureBytes += item.bytes; else geometryBytes += item.bytes }
    for (const item of resources.values()) {
      charge(item)
      resourceList.push(item)
      if (++scanned % RESOURCE_SCAN_BATCH === 0) yield
    }
    for (const item of root.spec.resources) {
      if (!resources.has(item.key)) charge(item)
      if (++scanned % RESOURCE_SCAN_BATCH === 0) yield
    }
    // An intermediate wave must fit beside the still-displayed image
    // owners, as well as after their retirement. Never force a root bridge.
    if (!fade) {
      const rootNames = new Set(root.spec.resources.map(item=>item.key))
      for (const item of shown.resources) {
        if (!resources.has(item.key) && !rootNames.has(item.key)) charge(item)
        if (++scanned % RESOURCE_SCAN_BATCH === 0) yield
      }
    }
    if (this.pipeline.displayedCut !== displayed || this.pipeline.rootCut !== root ||
        this.images !== spec.images || geometryBytes > this.pipeline.maximumGeometryBytes ||
        textureBytes > this.pipeline.maximumTextureBytes ||
        geometryBytes + textureBytes > this.pipeline.maximumSurfaceGpuBytes) return null
    return {...spec, id:String(++this.serial), resources:resourceList, draws, tiles,
      imageryError:null, imageryCoherence, fade, fadeNewTexturesOnly:false}
  }
  async publish(cut, root, work, version, fine, achievedError, prepared = null, overviewCamera = null) {
    let capture, feedback = null, layouts = prepared?.layouts, planCache
    try {
      work.check()
      if (!fine) this.cancelImagery()
      const hal = this.pipeline.renderHAL, images = this.images
      const settled=this.pipeline.displayedCut?.spec
      // A coarse drag capture can span several already-resident fine
      // texture domains that its quadrants cannot express. Keep projecting
      // the settled world-space detail while the coarse selection warms the
      // numerical cache. The quiet pose will select and publish exact terrain.
      if(desktopFlight&&!root&&!fine&&!overviewCamera&&this.localOrbit&&this.interactionPreview&&
          settled?.orbitDetail&&settled.images===images&&sameOrbit(settled.camera,this.selectionProjection?.camera)&&
          achievedError>settled.achievedError&&this.frame?.reprojectsPan(settled))return false
      const coherent = desktopFlight && !root && (overviewCamera || this.coherentOutward) && this.preferVisible && !this.flightActive
      // Spatial consistency is a property of a current visible footprint,
      // not a distance band or a particular orbit angle.
      const spatial = desktopFlight && !root && !this.flightActive
      capture = cut.retain()
      // Keep a complete coarse globe for camera motion. The precise landing
      // cut prioritizes only the current frustum. Normal zoom cuts do not
      // prepare offscreen geometry merely because their error is still coarse.
      // The last published camera survives release of its numerical capture.
      const flightCoverage = desktopFlight && !root && !fine && this.preferVisible && this.manifest.radius &&
        achievedError >= Math.fround(.02) &&
        (!this.navigation.displayCamera || this.flightActive || this.flightLandingVersion === version)
      const rows = captureDraws(capture)
      const projected = !root && this.preferVisible && hasOffscreen(rows) &&
        (desktopFlight ? !flightCoverage :
          !this.manifest.radius || !this.flightActive && achievedError > Math.fround(this.navigation.view.threshold))
      if (!layouts) {
        layouts = new Map()
        await this.layouts(capture, work, layouts, projected)
      }
      if (desktopFlight && !root && !fine && version === this.arcLandingVersion && !flightCoverage) {
        const count = rows.length, projection = this.selectionProjection
        // Reuse conservative bounds only for the same view and resident metric.
        // The extra arrays live only through this coarse-to-fine handoff.
        const texels = projection && count <= MAX_CACHED_ANCHORS ?
          {projection, metrics:new Array(count), bounds:new Float64Array(count * 4)} : null
        prepared = {layouts, texels}
      }
      const unavailable = fine ? new Set(this.missingTiles) : this.missingTiles
      // A rectangle is immutable for the same geometry and imagery source.
      // Position producers still belong to the current capture lease.
      if (desktopFlight) {
        let textureBindings = this.bindingsByCapture.get(rows)
        if (!textureBindings) {
          textureBindings = new Map()
          this.bindingsByCapture.set(rows, textureBindings)
        }
        const tryCachedFeedback = fine && this.preferVisible && hal.measureImagery && !this.flightActive &&
          achievedError <= Math.fround(this.navigation.view.threshold)
        planCache = {textureBindings, positions: new Map(), tryCachedFeedback, texels:prepared?.texels,
          coherent:coherent || spatial && fine}
        if (overviewCamera) planCache.projection = prepareImageryProjection(snapshotFor(this.manifest,overviewCamera),overviewCamera)
        if (coherent && !fine && (overviewCamera || Math.abs(this.selectionProjection.camera.tilt)<Math.PI/3)) {
          planCache.coherentCap = localPreviewLevel(overviewCamera || this.selectionProjection.camera,this.manifest.radius,
            this.adapter.source,this.targetPixelError)
          if (overviewCamera) planCache.coherentCap = Math.min(this.adapter.source.maximum_level,planCache.coherentCap+1)
          planCache.coherentLimit = Math.min(overviewCamera ? 128 : 48,this.maximumTiles)
        }
      }
      let spatialFinalize = false
      const build = async first => {
        const spec=await work.wait(this.tasks.runBackground(this.build(capture, layouts, root, version, fine, unavailable,
          first, projected, this.maximumTiles, this.targetPixelError, feedback, planCache)))
        if (feedback && !first)
          return work.wait(this.tasks.runBackground(feedback.refine(spec,unavailable)))
        if (spatialFinalize && !first && spec.kind !== cachedFeedbackRequested &&
            (!spec.imageryCoherence?.coherent || spec.tileLimited || spec.anchorLimited))
          return work.wait(this.tasks.runBackground(cohereImagery(this,spec,planCache.unitErrors,unavailable)))
        if(spatial&&!fine&&(spec.mixedImageLevels||spec.composedImagery))
          return work.wait(this.tasks.runBackground(closeResidentCut(spec)))
        return spec
      }
      let spec
      const retainedOrbit=desktopFlight&&this.localOrbit&&this.pipeline.orbitCuts?.find(orbit=>orbit.spec.images===images&&
        sameOrbit(orbit.spec.camera,this.selectionProjection?.camera)&&orientationDistance(orbit.spec.camera,this.selectionProjection.camera)<1e-7)
      const returning = desktopFlight && !root && !fine && !overviewCamera &&
        this.selectionProjection && achievedError <= Math.fround(this.navigation.view.threshold) &&
        (coherent || retainedOrbit || prepared && this.flightActive && this.hasDetailedPose(this.selectionProjection.camera))
      if (returning) {
        // A previously detailed endpoint can publish one exact cut when all
        // of its current resources are already present. Rebuild against the
        // current capture and keep ordinary refinement for an incomplete set.
        const priorCoherence=planCache.coherent
        if(retainedOrbit)planCache.coherent=true
        let exact = await work.wait(this.tasks.runBackground(this.build(capture, layouts, false, version,
          true, unavailable, null, projected, this.maximumTiles, this.targetPixelError, null, planCache)))
        const retained=retainedOrbit||this.pipeline.flightCut
        if(spatial&&(!exact.imageryCoherence?.coherent||exact.tileLimited||exact.anchorLimited)&&hal.measureImagery&&retained?.spec.imageryCoherence?.coherent) {
          const demand=await hal.measureImagery(this,capture,work,version,{retainedSpec:exact,retainedPlan:retained})
          if(demand)try {
            exact=await work.wait(this.tasks.runBackground(demand.refine(exact,unavailable)))
          } finally { demand.release() }
        }
        if ((!spatial || exact.imageryCoherence?.coherent) && !exact.tileLimited && !exact.sourceLimited && exact.imageryError !== null &&
            exact.imageryError <= this.targetPixelError &&
            await work.wait(this.tasks.runBackground(this.pipeline.hasResidentCutResources(exact)))) {
          exact.fade = false
          exact.residentOnly = true
          if (coherent) exact.coherentTarget = true
          spec = exact
        }
        planCache.coherent=priorCoherence
      }
      if (!spec) spec = await build()
      if (spec.kind === cachedFeedbackRequested) {
        planCache.tryCachedFeedback = false
        feedback = await hal.measureImagery(this, capture, work, version, {cacheOnly: true})
        work.check()
        spec = feedback ? await build() : await work.wait(this.tasks.runBackground(spec.resume()))
      }
      let measure = !feedback && fine && this.preferVisible && (spec.tileLimited || spec.anchorLimited ||
        spatial && spec.mixedImageLevels) && hal.measureImagery
      if (spatial && measure) {
        // Feedback samples the current geometry, not the texture contents.
        // The coherent ancestor cut is already displayed. Do not publish a
        // conservative, potentially full-budget target just to measure it.
        feedback = await measure.call(hal,this,capture,work,version)
        work.check()
        measure = null
        if (feedback) spec = await build()
      }
      spatialFinalize = spatial && fine
      if (spatialFinalize && !feedback && (!spec.imageryCoherence?.coherent || spec.tileLimited || spec.anchorLimited))
        spec = await work.wait(this.tasks.runBackground(cohereImagery(this,spec,planCache.unitErrors,unavailable)))
      // A complete single-level view must not be broken into independent
      // fine polygon islands just to publish its earliest decoded tiles.
      let firstTiles = !coherent && !feedback && !spatialFinalize && fine &&
        await work.wait(this.tasks.runBackground(this.firstDetailTiles(spec)))
      const displayed = this.pipeline.displayedCut, epoch = this.pipeline.surfaceEpoch
      const landingDetail = desktopFlight && !measure && fine && this.preferVisible && !this.flightActive &&
        this.flightLandingVersion === version && achievedError <= Math.fround(this.navigation.view.threshold) &&
        !this.pipeline.fading && !spec.tileLimited && !spec.sourceLimited &&
        spec.imageryError !== null && spec.imageryError <= this.targetPixelError
      const hasDetail = (measure || landingDetail) && hal.focusHasDetail
      if (firstTiles && hasDetail && displayed &&
          await work.wait(this.tasks.runBackground(hasDetail(displayed.spec, spec, firstTiles)))) {
        work.check()
        if (measure) {
          feedback = await measure.call(hal, this, capture, work, version)
          work.check()
          if (feedback) { firstTiles = null; measure = null; spec = await build() }
        } else if (this.pipeline.displayedCut === displayed && this.pipeline.surfaceEpoch === epoch &&
            !this.pipeline.fading && !this.flightActive && this.images === images && this.navigation.version === version) {
          // Current coverage already shows detail at the focus. Stage the
          // exact cut directly, with its normal ancestor bindings and fade.
          firstTiles = null
        }
      }
      if (firstTiles) {
        const focused = desktopFlight && await work.wait(this.tasks.runBackground(this.focusCut(spec, firstTiles)))
        spec = focused || await build(firstTiles)
      }
      let progressiveTarget = null,gapPrepared=false
      const nextImageryWave = async target => {
        progressiveTarget = null
        if(coherent)target.coherentTarget=true
        const shown=this.pipeline.displayedCut?.spec,rootSpec=this.pipeline.rootForImages(images)?.spec
        const regional=!!(this.localOrbit&&!this.interactionPreview&&!coherent&&target.imageryCoherence?.coherent&&
          shown?.viewVersion===version&&shown.images===images&&rootSpec)
        if(!regional&&target.imageryCoherence?.coherent && target.imageryCoherence.uniformLevel!==null)return target
        if (!desktopFlight || !fine || root || !this.preferVisible || !this.manifest.radius ||
            this.flightActive || this.previewVersion !== version ||
            this.pipeline.displayedCut?.spec.viewVersion !== version) return target
        // Several request waves amortize a closed-cut submission, while
        // leaving ancestors on every other quadrant. The full target stays
        // immutable; only its latest, still-current publication owns work.
        // A fast local source can amortize several larger waves. Real
        // response receipts, not the configured concurrency, decide when
        // smaller interactive publications are useful.
        const slow = (this.pipeline.sources.get(this.images)?.responseMs || 0) >= 50
        const pressure=regional&&!(await work.wait(this.tasks.runBackground(this.imageryHandoff(target,shown,rootSpec)))).fits
        if(regional&&!pressure&&!slow&&target.imageryCoherence?.uniformLevel!==null)return target
        // Geographic groups already amortize several requests. Use a larger
        // bounded wave for a local turn than the first-focus flight path;
        // do not insert a parent publication for a single remaining wave.
        const count = this.pipeline.maximumConcurrentRequests * (slow ? regional?8:4 : 16)
        const tiles = await work.wait(this.tasks.runBackground(this.firstDetailTiles(target,count,true,feedback?.errors,regional,pressure)))
        if (!tiles) return target
        if(regional&&!gapPrepared) {
          gapPrepared=true
          if(await work.wait(this.tasks.runBackground(this.pipeline.hasResidentCutResources(target))))return target
          // Only network-bound rotations need this extra publication. The
          // exact full cut stays the final target and resident groups stay sharp.
          if(slow) {
            const preview=await work.wait(this.tasks.runBackground(this.localGapCut(target,unavailable)))
            if(preview){progressiveTarget=target;return preview}
          }
        }
        let partial = await work.wait(this.tasks.runBackground(this.focusCut(target,tiles,false,regional,regional?{count,pressure}:null)))
        // The geographic closure can be more restrictive than byte pricing
        // (for example the tile-metadata limit). Try a smaller funded group
        // instead of escalating directly to an over-budget full cut.
        if(regional&&pressure&&!partial)for(const limit of [Math.max(1,Math.floor(count/2)),1]) {
          partial=await work.wait(this.tasks.runBackground(this.focusCut(target,tiles,false,true,{count:limit,pressure:true})))
          if(partial)break
        }
        if (!partial) return target
        progressiveTarget = target
        return partial
      }
      if (!firstTiles && !measure) spec = await nextImageryWave(spec)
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
        if (desktopFlight) {
          if (overviewCamera) spec.zoomOverview = true
          spec.flightCoverage = flightCoverage && !spec.viewRestricted
          spec.flightTransit = !root && this.flightActive
          spec.arcLanding = !root && version === this.arcLandingVersion
          spec.localOrbit=!!(!root&&!this.flightActive&&!overviewCamera&&this.localOrbit)
          const shown=this.pipeline.displayedCut?.spec
          spec.preserveCoverage=!!(spec.localOrbit&&shown&&shown.images===images&&sameOrbit(shown.camera,spec.camera)&&
            this.pipeline.displayedCut!==this.pipeline.rootCut)
          spec.orbitDetail=!!(!root&&!this.flightActive&&!overviewCamera&&!this.interactionPreview&&this.preferVisible&&
            this.manifest.radius&&spec.viewRestricted&&!spec.camera.model&&
            achievedError<=Math.fround(this.navigation.view.threshold)&&(fine||spec.residentOnly)&&
            spec.imageryCoherence?.coherent&&Number.isFinite(spec.imageryError)&&!spec.tileLimited&&!spec.anchorLimited)
          if (!root && !fine && !this.flightActive && achievedError <= Math.fround(this.navigation.view.threshold)) {
            spec.restingPose = poseKey(spec.camera)
          } else spec.restingPose = null
        }
        const held = capture.retain()
        spec.groundCapture = held
        spec.release = () => held.release()
        this.specs.add(spec)
        let stage
        try { stage = this.pipeline.stageCut(spec, {root, ownsDraws: desktopFlight}) }
        catch (error) {
          held.release()
          if (error.code !== 'surface_plan_pending') throw error
          // A physical retirement receipt, not a timer or another mouse
          // packet, opens the slot for this still-current publication.
          await work.wait(this.pipeline.waitForSurfaceSlot())
          continue
        }
        try {
          // The stage already shares inputs, funds concurrent decode and
          // keeps the displayed cut pinned until all required tiles exist.
          await work.wait(stage)
          // Present the funded centre wave while the same geometry is used
          // for the detailed GPU demand measurement.
          if (measure) {
            feedback = await measure.call(hal,this,capture,work,version)
            measure = null
            work.check()
            if (!firstTiles && !feedback) break
          } else if (progressiveTarget) {
            this.pipeline.surfaceMetrics.progressiveImageryCuts = (this.pipeline.surfaceMetrics.progressiveImageryCuts || 0) + 1
            spec = await nextImageryWave(progressiveTarget)
            continue
          } else if (!firstTiles) break
          firstTiles = null
          spec = await nextImageryWave(await build())
        } catch (error) {
          work.check()
          if (spec.residentOnly && error.code === 'surface_residency_changed') {
            spec = await nextImageryWave(await build())
            continue
          }
          if ((!fine && !coherent) || error.code !== 'image_http') throw error
          const id = error.imageKey.split('/').slice(2).join('/')
          if (unavailable.has(id) || id.startsWith('0/')) throw error
          if (error.status === 404 || error.status === 410) {
            this.missingTiles.add(id); unavailable.add(id)
          } else if (error.status >= 500 && !retried.has(id)) retried.add(id)
          else unavailable.add(id)
          if (!fine && coherent && unavailable.has(id) && planCache.coherentCap > 0) --planCache.coherentCap
          spec = await build(firstTiles)
          if (!firstTiles && !measure) spec = await nextImageryWave(spec)
        }
      }
      if (desktopFlight && (fine || spec.residentOnly) && !this.flightActive &&
          version === this.navigation.version && this.images === images && !spec.tileLimited && !spec.sourceLimited &&
          spec.imageryError !== null && spec.imageryError <= this.targetPixelError) {
        const pose = poseKey(spec.camera)
        this.recentDetailedPoses = [pose, ...this.recentDetailedPoses.filter(row => row !== pose)].slice(0, 2)
      }
      if (!root && !fine && !overviewCamera && !spec.residentOnly && version === this.navigation.version && this.shouldRefineImagery(spec, version)) {
        this.refineImagery(capture, version, achievedError, prepared)
        if (prepared) layouts = null
      }
      // Source identity is committed only by the frame that actually uses
      // both its root coverage and detail (see render).
    } finally {
      if (feedback) feedback.release()
      if (planCache?.positionInputs) {
        planCache.positionInputs.capture = null
        planCache.positionInputs.layouts = null
        planCache.positionInputs.pipeline = null
      }
      planCache = null
      if (layouts) for (const lease of layouts.values()) lease.release()
      layouts = null
      const released = capture
      capture = null
      if (released) released.release()
    }
  }
  shouldRefineImagery(spec, version) {
    // The coarse cut can cover a compatible orbit preview while the next
    // selection starts. Do not start a new fine cut for superseded pitch or yaw.
    return !desktopFlight || !this.preferVisible || !this.manifest.radius || this.flightActive ||
      this.plannedLandingVersion === version || this.previewVersion !== null ||
      !this.frame || !this.frame.reusesProjection(spec, true) || orientationDistance(this.view,spec.camera)<1e-7
  }
  resumeLimitedImagery(version) {
    const cut=this.pipeline.displayedCut,spec=cut?.spec
    if(!spec||spec.images!==this.images||spec.viewVersion!==version||!spec.groundCapture||
      spec.imageryCoherence?.coherent||this.limitedImageryRetry===spec)return
    this.limitedImageryRetry=spec
    // A more precise geometry publication may cancel the old texture work
    // and then fail its own admission. Keep refining the still-current
    // represented geometry, after the cancelled surface has drained.
    Promise.allSettled([...this.imageryJobs]).then(()=>{
      if(this.closed||this.paused||this.navigation.version!==version||this.previewVersion!==version||
        this.pipeline.displayedCut!==cut||this.images!==spec.images||this.imageryWork)return
      this.refineImagery(spec.groundCapture,version,spec.achievedError)
    })
  }
  refineImagery(cut, version, achievedError, prepared) {
    const work = new TerrainWork()
    this.imageryWork = work
    this.imageryFailure = null
    const images = this.images
    const job = this.publish(cut, false, work, version, true, achievedError, prepared).catch(error => {
      if (error.name !== 'AbortError' && !work.cancelled && version === this.navigation.version && this.images === images) {
        this.imageryFailure = {version, images, error}
        this.onState({phase: 'imagery-limited', error})
      }
    }).finally(() => { this.imageryJobs.delete(job); if (this.imageryWork === work) this.imageryWork = null })
    this.imageryJobs.add(job)
  }
  cancelImagery() { if (this.imageryWork) this.imageryWork.cancel() }
  queryTerrain(x, y, options) { return this.heightQueries.query(x, y, options) }
  capturedDraw(held, slot) {
    // Search the packed slot numbers without decoding the other fragments
    // in the cut. Ground sampling can ask for many slots after each settle.
    const rows = captureDraws(held), packed = !Array.isArray(rows)
    let low = 0, high = rows.length - 1
    while (low < high) {
      const mid = (low + high) >>> 1
      const middle = packed ? rows.slotAt(mid) : rows[mid].slot
      if (middle < slot) low = mid + 1; else high = mid
    }
    const actual = packed ? rows.slotAt(low) : rows[low]?.slot
    if (actual !== slot || !rows.length) throw Error('Ground sample does not belong to its captured cut')
    return drawAt(rows, low)
  }
  groundCapture() {
    return this.pipeline.displayedCut?.spec.groundCapture || this.pipeline.rootCut?.spec.groundCapture
  }
  async queryGround(longitude, latitude, options = {}) {
    const cut = this.groundCapture()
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
    if (desktopFlight) this.cancelLandingTexture()
    if (this.images !== this.committedImages) {
      const prefix = 'imagery/' + this.imageryVersion + '/'
      for (const [key, lease] of this.roots) if (key.startsWith(prefix)) { lease.release({cache: false}); this.roots.delete(key) }
      this.pipeline.releaseSource(this.images)
    } else this.retiredSources.add(this.images)
    const source = this.pipeline.createSource(descriptor.id, this.imageTransport)
    this.missingTiles.clear(); this.cancelImagery(); if (this.navigation.work) this.navigation.work.cancel()
    this.images = source; this.adapter = adapter; this.resolveTile = tileUrl
    if (desktopFlight) {
      this.bindingsByCapture = new WeakMap()
      this.imageDescriptors.clear()
      this.recentDetailedPoses.length = 0
    }
    ++this.imageryVersion; this.navigation.restore = true; this.navigation.invalidate()
  }
  retirePreviousSources() {
    for (const source of this.retiredSources) this.pipeline.releaseSource(source)
    this.retiredSources.clear()
    const prefix = 'imagery/' + this.imageryVersion + '/'
    for (const [key, lease] of this.roots) if (!key.startsWith(prefix)) { lease.release({cache: false}); this.roots.delete(key) }
  }
  retry() { this.missingTiles.clear(); this.navigation.invalidate() }
  pause() {
    this.paused = true; this.groundGrid.cancel(); this.cancelFrame(); this.cancelImagery()
    if (desktopFlight) this.cancelLandingTexture()
    this.navigation.pause()
  }
  resume() { this.paused = false; this.navigation.resume(); this.scheduleFrame() }
  async whenIdle() { await this.navigation.whenIdle(); await Promise.all(this.imageryJobs); return this.navigation.phase }
  destroy() {
    if (!this.closing) {
      this.closed = true; this.cancelFrame(); this.unsubscribe(); this.cancelImagery()
      if (desktopFlight) this.cancelLandingTexture()
      this.closing = (async () => {
        await Promise.all([this.heightQueries.destroy(), this.groundGrid.destroy(), this.navigation.destroy(), ...this.imageryJobs])
        if (desktopFlight) this.imageDescriptors.clear()
        for (const lease of this.roots.values()) lease.release({cache: false})
        this.roots.clear(); await this.pipeline.destroy()
      })()
    }
    return this.closing
  }
}

module.exports = {TerrainScene, quadrantBinding, overlapsProjection}
