export type ViewerMode = 'globe' | 'planar'
export type AltitudeMode = 'absolute' | 'surface'
export type SurfaceStatus = 'unavailable' | 'approximate' | 'ready'

export interface GlobeTarget {
  longitudeDegrees: number
  latitudeDegrees: number
  heightMeters?: number
}

export interface PlanarTarget {
  x: number
  y: number
  heightMeters?: number
}

export interface OrbitViewState {
  schema: 'terra.view-state.v2'
  mode: ViewerMode
  target: GlobeTarget | PlanarTarget
  /** Eye-to-target distance in metres; excludes body radius and target height. */
  rangeMeters: number
  headingDegrees: number
  tiltDegrees: number
}

/** Position is the eye itself. Looking never orbits a hidden target. */
export interface EyeViewState {
  schema: 'terra.eye-view.v1'
  mode: 'globe'
  position: {longitudeDegrees: number; latitudeDegrees: number; heightMeters: number}
  headingDegrees: number
  /** Positive above the local horizon; -89.5..89.5 degrees. */
  pitchDegrees: number
}
export type ViewState = OrbitViewState | EyeViewState

export interface WalkState {
  state: 'idle' | 'walking' | 'terrain-wait' | 'stopped' | 'complete'
  pending: boolean
  distanceMeters?: number
  requestedDistanceMeters?: number
  terrainStatus?: 'ready' | 'limited'
  sampleSpacingMeters?: number
  verticalAccuracyMeters?: null
  reason?: string
}

export interface PointerValue {
  id?: string | number
  x: number
  y: number
}

export interface PointerPacket {
  pointers: PointerValue[]
  timeMs: number
  /** Optional listener arrival on the same monotonic clock as timeMs. */
  receivedAtMs?: number
  mode?: 'move' | 'look'
}

export interface PoiValue {
  id: string
  coordinate: [number, number] | [number, number, number]
  altitudeMode?: AltitudeMode
  icon?: string
  priority?: number
}

export interface RouteValue {
  id: string
  coordinates: Array<[number, number] | [number, number, number]>
  altitudeMode?: AltitudeMode
  color?: string
  widthPixels?: number
  opacity?: number
}

export interface TerrainSample {
  status: 'available' | 'unavailable'
  source: 'cbdam-cache' | 'reference-sphere'
  heightMeters: number | null
  /** Conservative horizontal spacing of real data, not vertical accuracy. */
  sampleSpacingMeters: number | null
  level: number | null
  dataLevel: number | null
  revision: number
}

export interface TerrainQueryOptions {
  /** Conservative horizontal spacing requested in metres; defaults to 30. */
  sampleSpacingMeters?: number
  /** CBDAM level ceiling, 0..39; defaults to 39. */
  maximumLevel?: number
  /** Decoded records/heights and refinement workspace; defaults to at least
   * 2 MiB, scaled up for larger CBDAM patches. */
  maximumBytes?: number
  /** Cancellation deadline including queue time; defaults to 30 seconds,
   * maximum 120 seconds. Settlement waits for owned producers to exit. */
  timeoutMs?: number
  signal?: { readonly aborted: boolean
    addEventListener(type: 'abort', listener: () => void, options?: {once?: boolean}): void
    removeEventListener(type: 'abort', listener: () => void): void }
}
export interface TerrainQueryResult {
  status: 'ready' | 'limited' | 'unavailable'
  source: 'cbdam-query' | 'reference-sphere'
  available: boolean
  heightMeters: number | null
  sampleSpacingMeters: number | null
  requestedSampleSpacingMeters: number
  /** Source vertical accuracy is unknown; never inferred from screen error. */
  verticalAccuracyMeters: null
  level: number | null
  dataLevel: number | null
  revision: number
  reasons: Array<'no-data' | 'request-failed' | 'source-level' | 'resource-budget' | 'invalid-data'>
  peakBytes: number
  /** Reused an admitted reconstructed region; no query reconstruction or GET. */
  cacheHit: boolean
  /** Completed reconstructed source triangle at the declared terminal data level.
   * Grid coordinates are internal CBDAM coordinates, not geographic degrees.
   * This is not a bound on unserved residuals or arbitrary terrain sources. */
  terminalRegion?: { readonly maximumMeters: number; readonly corners: ReadonlyArray<ReadonlyArray<number>> } | null
}

export interface SurfaceSample {
  status: SurfaceStatus
  heightMeters: number | null
  revision: number
}

export interface ScreenPoint {
  x: number
  y: number
}

/** Surface of the last submitted frame. Heights describe rendered geometry,
 * not a high-resolution elevation query. The reference sphere is at zero. */
export type GroundHit = {
  coordinate: [number, number, number]
  heightMeters: number
  revision: number
} & (
  | {mode: 'globe'; longitudeDegrees: number; latitudeDegrees: number; source: 'reference-sphere'; status: 'reference'}
  | (({mode: 'globe'; longitudeDegrees: number; latitudeDegrees: number} | {mode: 'planar'; x: number; y: number}) &
    {source: 'rendered-surface'; status: 'ready' | 'approximate'})
)

export interface Projection extends ScreenPoint {
  depth: number
  visible: boolean
}

export interface PickedPoi {
  featureId: string
  coordinate: [number, number, number]
  screenPoint: ScreenPoint
}

export interface InteractionOptions {
  mode?: 'move' | 'look'
  rotateEnabled?: boolean
  tiltEnabled?: boolean
  inertiaEnabled?: boolean
}

export interface ImagerySource {
  id: string
  tileScheme?: string
  minimumLevel?: 0
  maximumLevel?: number
  matrixLevelOffset?: number
  texture?: {
    id: string
    kind: 'global-geodetic' | 'global-mercator' | 'planar-tms' | 'planar-single'
    url_template: string
    minimum_level?: 0
    maximum_level: number
    matrix_level_offset: number
    tile_size?: number
    level_zero_columns?: number
    level_zero_rows?: number
    origin?: 'top-left' | 'bottom-left'
    crs?: 'EPSG:4326' | 'EPSG:4490' | 'CRS:84' | 'EPSG:3857'
    matrix_ids?: Array<string | number>
    bounds?: [[number, number], [number, number]]
  }
  attribution?: string
  /** Attribution for visible tiles, expressed in SDK levels and north-first rows. */
  getAttributions?(tiles: ReadonlyArray<{level: number; row: number; column: number}>): readonly string[]
  resolveTile(tile: {
    level: number
    matrix: string | number
    row: number
    column: number
  }): string
}

export interface AtmosphereOptions {
  enabled?: boolean
  sunEnabled?: boolean
  fogEnabled?: boolean
  fogDensityMultiplier?: number
  /** Clockwise from local north at the view target. */
  sunAzimuthDegrees?: number
  /** Angle from local up at the view target. 0 is overhead, 90 is the horizon. */
  sunZenithDegrees?: number
  turbidity?: number
  exposure?: number
}

export interface TerrainNavigationOptions {
  /** Enabled by default for globe views. No first-person movement controller is implied. */
  enabled?: boolean
  /** Horizontal CBDAM sample spacing; default 30 m, not vertical accuracy. */
  sampleSpacingMeters?: number
  /** Projected viewing direction on the globe; default 50 m. */
  lookAheadMeters?: number
  /** Use resident ground estimates below this eye altitude; default 20,000 m. */
  activationHeightMeters?: number
}

export interface GroundDemandPoint {
  longitudeDegrees: number
  latitudeDegrees: number
  status: 'pending' | 'ready' | 'limited' | 'unavailable'
  heightMeters: number | null
  sampleSpacingMeters: number | null
  verticalAccuracyMeters: null
  reasons: string[]
}

export interface CameraTerrainState {
  /** Actual radial eye altitude and the last input's requested altitude (globe). */
  eyeHeightMeters?: number
  requestedEyeHeightMeters?: number
  requestedRangeMeters?: number
  acceptedRangeMeters?: number
  requestedTiltDegrees?: number
  acceptedTiltDegrees?: number
  constraintKind?: 'absolute' | 'orbit' | 'pan' | 'zoom'
  minimumClearanceMeters?: number
  /** Approximate current-representation height, null for the reference sphere. */
  terrainHeightMeters?: number | null
  requestedTerrainHeightMeters?: number | null
  minimumEyeHeightMeters?: number
  constraintSource?: 'rendered-surface' | 'resident-region' | 'reference-sphere'
  requestedConstraintSource?: 'rendered-surface' | 'resident-region' | 'reference-sphere'
  constrained?: boolean
  phase?: string
  /** Ordinary browsing never waits for an independent terrain proof. */
  pending: boolean
  /** Optional asynchronous sample of already resident terrain. */
  sampling: boolean
  revision: number
}

export interface TerrainRequestOptions {
  url: string
  method: 'GET'
  responseType?: 'arraybuffer'
  header?: Record<string, string>
  /** Browser cache policy supplied to custom request adapters. */
  cacheMode?: ViewerCreateOptions['cacheMode']
  timeout: number
  /** Maximum decoded HTTP body bytes. Enforce while receiving; Content-Length
   * alone is insufficient. SDK verification after receipt cannot bound a
   * custom transport's own buffers. */
  maximumResponseBytes: number
}

export interface TerrainRequestTask {
  /** Settle only after the physical producer exits, including after abort.
   * The SDK separately cancels individual consumers of a shared GET. */
  promise: Promise<{statusCode: number; data: unknown; header?: Record<string, string>}>
  abort(): void
}

export interface ViewerCreateOptions {
  canvas: unknown
  /** Lightweight quality and managed-memory preset, selected once at creation. */
  profile?: 'mini' | 'mobile' | 'desktop'
  /** Browser URLs are resolved relative to the document. A null workerUrl selects Direct. */
  wasmUrl?: string
  workerUrl?: string | null
  /** Package-root Wasm path used by WXWebAssembly. */
  wasmPath?: string
  verticalFovRadians?: number
  terrainPixelError?: number
  imageryPixelError?: number
  /** Opt in to measured Web Mercator parent selection above four rows.
   * Desktop WebGL2 only. Preserves imageryPixelError. Off by default. */
  mercatorParentOptimization?: boolean
  planarLevel?: number
  mode: ViewerMode
  /** Globe only. Requires an explicit imagery source or imagery: false and no terrain manifest. */
  terrain?: false
  dataset?: object
  manifest?: object
  /** Omit for the manifest default. In globe mode, false renders shaded terrain without image tiles. */
  imagery?: ImagerySource | false
  /** Browser only. A dedicated text node for visible imagery credits.
   * Defaults to a bottom-right overlay in the canvas's positioned parent. */
  attributionContainer?: {textContent: string | null}
  viewport: {
    width: number
    height: number
    devicePixelRatio?: number
  }
  initialView?: ViewState
  initialTarget?: GlobeTarget | PlanarTarget
  interaction?: InteractionOptions
  atmosphere?: AtmosphereOptions
  terrainNavigation?: TerrainNavigationOptions
  minimumTerrainClearanceMeters?: number
  /** Desktop Web defaults to 8 and accepts up to 48 for HTTP/2 or multiple origins. Input credits also apply. */
  maximumTextureRequests?: number
  /** Hard response limit per imagery tile in bytes. Defaults to 512 KiB. Use a source-guaranteed bound. */
  maximumTileBytes?: number
  /** Limit concurrent terrain record transport tasks inside the selected profile. */
  maximumTerrainRequests?: number
  /** Maximum reconstructable height level (0..39), capped by the dataset.
   * Level N reconstruction may require detail records through level N-1. */
  terrainDataMaxLevel?: number
  /** Use the manifest's optional verified shallow terrain pack. Defaults to true.
   * Invalid or unavailable packs fall back to ordinary record requests. */
  terrainBootstrap?: boolean
  /** Browser HTTP cache mode for terrain and imagery fetches; defaults to 'default'. */
  cacheMode?: 'default' | 'no-store' | 'reload' | 'no-cache' | 'force-cache' | 'only-if-cached'
  /** Upper limits on the selected profile, in managed bytes. */
  maximumResourceBytes?: number
  maximumImageryBytes?: number
  maximumTerrainMeshBytes?: number
  /** Force the WebGL 1 rendering path. */
  webgl1?: boolean
  serviceOrigin?: string
  manifestPath?: string
  request?(options: TerrainRequestOptions): TerrainRequestTask
  textureId?: string
  /** Subscribe to full runtime snapshots. Internal surface updates remain
   * active when this optional observer is omitted. */
  onState?(state: object): void
  onDiagnostic?(kind: string, detail: object): void
}

export interface CameraApi {
  flyTo(coordinate: [number, number] | [number, number, number], options?: FlyToOptions): void
  showGlobe(options?: FlyToOptions): void
  startOrbit(coordinate: [number, number] | [number, number, number], options?: {
    rangeMeters?: number; tiltDegrees?: number; speedDegreesPerSecond?: number;
    direction?: 'clockwise' | 'counterclockwise'}): void
  playRoute(coordinates: Array<[number, number] | [number, number, number]>, options?: {
    durationMs?: number; rangeMeters?: number; tiltDegrees?: number; lookAheadMeters?: number}): void
  pauseMotion(): boolean
  resumeMotion(): boolean
  stopMotion(): boolean
  getMotionState(): CameraMotionState | null
  getView(): ViewState
  getTerrainState(): CameraTerrainState
  retryTerrain(): void
  /** Ground-following command, at most 100m; missing terrain parks movement.
   * This samples CBDAM heights and does not perform a swept collision test. */
  walkBy(change: {forwardMeters?: number; rightMeters?: number; speedMetersPerSecond?: number;
    eyeHeightMeters?: number}): Promise<{distanceMeters: number; view: EyeViewState; terrain: WalkState}>
  stopWalking(): boolean
  getWalkState(): WalkState
  setView(view: ViewState, options?: {
    animate?: boolean
    durationMs?: number
  }): ViewState
  panBy(change: { xPixels: number; yPixels: number }): void
  zoomBy(scale: number, options?: { anchor?: ScreenPoint }): void
  orbitBy(change: {
    headingDegrees?: number
    tiltDegrees?: number
  }): void
  setTilt(tiltDegrees: number): void
  topDown(): void
  northUp(): void
  reset(): void
  cancelAnimation(): boolean
}

export class TerraViewerError extends Error {
  readonly code: string
}

export interface InteractionApi {
  begin(packet: PointerPacket): void
  update(packet: PointerPacket): void
  end(packet: PointerPacket): void
  cancel(): void
  wheel(packet: {deltaPixels: number; anchor: ScreenPoint; timeMs: number; receivedAtMs?: number}): void
  setOptions(options: InteractionOptions): void
}

/** Recent percentiles use at most 240 samples; lifetime counters retain stalls. */
export interface TimingStatistics {
  count: number
  lastMs: number
  averageMs: number
  maximumMs: number
  over50Ms: number
  windowCount: number
  windowEndingCount: number
  p50Ms: number
  p95Ms: number
  p99Ms: number
  windowMaxMs: number
}

export interface FrameStatistics {
  /** Display callback host; this does not identify compositor presentation. */
  displayClock: 'browser-animation-frame' | 'canvas-animation-frame' | 'timer-fallback' | 'custom'
  pendingAnimations: number
  pendingInputs: number
  pendingWork: number
  pendingRender: boolean
  animation: TimingStatistics
  input: TimingStatistics
  queue: TimingStatistics
  /** Host display request to callback, including normal vsync and host delay. */
  frameWait: TimingStatistics
  submit: TimingStatistics
  notify: TimingStatistics
  frame: TimingStatistics
  continuousInterval: TimingStatistics
  cameraToSubmit: TimingStatistics
  /** Oldest merged input to camera application and next draw submission.
   * Host timestamp must use the SDK monotonic clock. Not screen presentation. */
  inputToApply: TimingStatistics
  inputToSubmit: TimingStatistics
  /** Listener arrival to the same draw, only for packets carrying a valid receivedAtMs. */
  receivedToSubmit: TimingStatistics
  workQueue: TimingStatistics
  /** Synchronous background invocation; excludes asynchronous continuations. */
  workTask: TimingStatistics
}

export interface PerformanceSnapshot {
  frameCoordinator: FrameStatistics
  tasks: {
    turns: number; steps: number; overruns: number
    maximumAtomicMs: number; maximumAtomicOperation?: string
    lifetimeMaximumAtomicMs: number; lifetimeMaximumAtomicOperation?: string
  }
  imagery?: {resident: number; loading: number; evictions: number; cacheHits: number; targetTiles: number}
  navigation: {requests: number; exchanges: number; captures: number; capacityStops: number; evictions: number;
    checkpointsPublished?: number; terrainHttp200?: number; terrainHttp404?: number
    /** Native terrain storage in the last core snapshot. Independent of the HTTP queues and active LOD cut. */
    storage?: {nodes: number; maximumNodes: number; recordBytes: number; maximumRecordBytes: number;
      heightBytes: number; maximumHeightBytes: number; pendingHeights: number}}
  resources: {
    cpuBytes: number
    gpuBytes: number
    physicalInFlight: number
    coreArenaBytes: number
    coreDrained: boolean
    [key: string]: unknown
  }
  renderer: {resources: number; epoch: number; lost: boolean; destroyed: boolean; retirementMode: string;
    lastSubtileDrawCalls?: number; subtileIndexBytes?: number}
}

export class TerraViewer {
  static create(options: ViewerCreateOptions): Promise<TerraViewer>
  readonly diagnostics: {
    snapshot(): PerformanceSnapshot
    /** Start a new frame and task timing window. Keep lifetime peaks, resources and queued work. */
    reset(): void
  }
  readonly debug: {
    /** Synchronous per-frame WebGL validation is diagnostic-only; default false. */
    setRendering(options: {mode?: 'height' | 'texture'; textureState?: boolean; webglErrors?: boolean}): void
  }
  readonly camera: CameraApi
  readonly interaction: InteractionApi
  /** Pass false in globe mode to switch to shaded terrain without image tiles. */
  readonly imagery: { setSource(source: ImagerySource | false): void }
  setImagerySource(source: ImagerySource | false): void
  readonly environment: {
    getAtmosphere(): Required<AtmosphereOptions>
    setAtmosphere(options: AtmosphereOptions): Required<AtmosphereOptions>
  }
  setPois(values: PoiValue[]): void
  clearPois(): void
  setRoute(value: RouteValue): void
  clearRoute(): void
  getRouteView(options?: { paddingPixels?: number }): ViewState
  /** Read resident CBDAM heights; no fetch or display-cut dependency. */
  sampleTerrain(coordinate: [number, number] |
    [number, number, number]): Promise<TerrainSample>
  /** Fetch independent CBDAM height data, including outside the view. Pause,
   * destroy, Worker replacement and AbortSignal cancel the query. */
  queryTerrain(coordinate: [number, number] | [number, number, number],
    options?: TerrainQueryOptions): Promise<TerrainQueryResult>
  /** Exact rendered-triangle intersection; terrain precision remains approximate. */
  sampleRenderedSurface(coordinate: [number, number] |
    [number, number, number]): SurfaceSample
  /** Canvas-local CSS pixels, origin at top left. Synchronous, no network.
   * Returns null for sky, out of bounds or an unavailable frame. */
  pickGround(point: ScreenPoint): GroundHit | null
  pickPoi(point: ScreenPoint): PickedPoi | null
  project(coordinate: [number, number] |
    [number, number, number]): Projection
  getState(): ViewerState
  /** UI state without diagnostic timing distributions and resource ledgers.
   * The payload-free statechange event signals that a new status is available. */
  getStatus(): ViewerStatus
  getSceneState(): SceneState
  on(type: string, listener: (event: any) => void): Function
  off(type: string, listener: Function): boolean
  resize(viewport: ViewerCreateOptions['viewport']): void
  pause(): void
  resume(): void
  retryFailed(): void
  /** Detach the input binding first. Await Web SDK teardown before reusing the canvas. */
  destroy(): void | Promise<void>
}

export interface ImagerySourceOptions {
  id: string
  url: string
  /** Host labels for a {s} template, selected by the service row and column. */
  subdomains?: readonly string[]
  attribution?: string
  texture?: Partial<NonNullable<ImagerySource['texture']>>
}

export function createTmsImagerySource(options: ImagerySourceOptions): ImagerySource
/** Use a same-origin proxy for a built-in imagery source, or supply a client key for Tianditu WMTS. */
export function resolveImageryProfile(name: 'tianditu-img-c' | 'tianditu-img-w', credential: string,
  textureId?: string, proxyOrigin?: string): ImagerySource
export function resolveImageryProfile(name: 'blue-marble' | 'tianditu-img-c' | 'tianditu-img-w', credential: string,
  textureId: string, proxyOrigin: string): ImagerySource
export interface XyzImagerySourceOptions {
  id: string
  /** HTTPS, loopback HTTP or root-relative. Use {z}, {x}, {y} in any order, or {quadkey}. */
  url: string
  projection?: 'EPSG:3857'
  /** Absolute service zoom. Defaults to 1 for QuadKey, 0 for XYZ. */
  minimumLevel?: 0 | 1
  /** Absolute service zoom, up to 28. Defaults to 19. */
  maximumLevel?: number
  tileSize?: 256 | 512
  /** Host labels for {s} or {subdomain}. */
  subdomains?: readonly string[]
  attribution?: string
}
export function createXyzImagerySource(options: XyzImagerySourceOptions): ImagerySource
export interface BingMapsImageryMetadata {
  statusCode?: number
  authenticationResultCode?: string
  copyright?: string
  resourceSets: ReadonlyArray<{
    resources: ReadonlyArray<{
      imageUrl: string
      imageUrlSubdomains?: readonly string[]
      imageWidth: number
      imageHeight: number
      zoomMin: number
      zoomMax: number
      imageryProviders?: ReadonlyArray<{
        attribution: string
        coverageAreas: ReadonlyArray<{
          /** South, west, north, east in degrees. */
          bbox: readonly number[]
          zoomMin: number
          zoomMax: number
        }>
      }>
      [field: string]: unknown
    }>
    [field: string]: unknown
  }>
  [field: string]: unknown
}
export interface BingMapsImagerySourceOptions<Signal extends TerrainQueryOptions['signal'] = TerrainQueryOptions['signal']> {
  id: string
  /** Host-authorized Imagery Metadata JSON or a loader that observes the supplied signal. */
  metadata: BingMapsImageryMetadata | ((options: {signal: Signal}) =>
    Promise<BingMapsImageryMetadata>)
  signal?: Signal
  culture?: string
}
export function createBingMapsImagerySource<Signal extends TerrainQueryOptions['signal'] = undefined>(
  options: BingMapsImagerySourceOptions<Signal>): Promise<ImagerySource>
export function createWmtsImagerySource(options: ImagerySourceOptions & {
  layer: string
  matrixSet: string
  style?: string
  format?: string
  parameters?: Record<string, string | number>
} & ({projection?: undefined} | {
  /** Web Mercator uses square matrices. A service starting at matrix 1 has four roots. */
  projection: 'EPSG:3857'
  minimumLevel?: 0 | 1
  maximumLevel?: number
  tileSize?: 256 | 512
  texture?: never
})): ImagerySource

export interface FlyToOptions {
  path?: 'auto' | 'direct' | 'arc' | 'staged'
  durationMs?: number
  /** Eye-to-target distance, not altitude. */
  rangeMeters?: number
  tiltDegrees?: number
  headingDegrees?: number
  nearDistanceMeters?: number
  farDistanceMeters?: number
}
export interface CameraMotionState {
  schema: 'terra.camera-motion-state.v2'
  mode: 'idle' | 'flying' | 'orbiting' | 'route-playing'
  paused: boolean
  progress: number
  reason: string
  path?: string
  phase?: string
  /** Set while a new desktop Web viewer waits for its first supporting root submission. */
  waitingForSurface?: boolean
  /** Monotonic timestamp of that first root submission, in milliseconds. */
  rootPresentedAtMs?: number
  /** Time from accepting a cold fly-to request to the first root submission. */
  requestToRootMs?: number
}
export interface SceneState {
  schema: 'terra.scene-state.v1'
  status: 'loading' | 'refining' | 'ready' | 'source-limited' | 'capacity-limited' | 'degraded' | 'inactive' | 'failed'
  ready: boolean
  settled: boolean
  camera: {mode: string; paused: boolean; progress: number; arrived: boolean; reason: string}
  coverage: {available: boolean; current: boolean}
  terrain: {targetMet: boolean; error?: number | null; target?: number}
  imagery: {targetMet: boolean; errorPixels?: number | null; targetPixels?: number;
    /** Independent geographic cut consistency, available on Web. */
    coherence?: {coherent: boolean; measured?: boolean; uniformLevel?: number | null;
      minimumLevel?: number | null; maximumLevel?: number | null; overlaps?: number}}
  revisions: {desired?: number; prepared?: number | null; presented?: number | null; model?: number}
  waitingReasons: string[]
  limitationReasons: string[]
  error: string | null
}
export interface ViewerState {
  schema: 'terra.viewer-state.v1'
  mode: ViewerMode
  view: ViewState
  scene: SceneState
  cameraMotion: CameraMotionState | null
  cameraGround?: CameraTerrainState | null
  imageryAttribution: string
  imageryAttributions: readonly string[]
  terrainSelection: {desiredViewRevision: number; preparedViewRevision?: number | null; presentedViewRevision: number | null; presentedModelRevision: number}
  paused: boolean
  [key: string]: unknown
}

export interface ViewerStatus {
  schema: 'terra.viewer-status.v1'
  mode: ViewerMode
  view: ViewState
  scene: SceneState
  cameraMotion: CameraMotionState | null
  cameraGround?: CameraTerrainState | null
  /** The displayed imagery can lag behind a requested source switch. 'none' identifies terrain-only rendering. */
  imageryId: string
  requestedImageryId?: string
  /** Plain text for the imagery on screen, including visible provider credits. */
  imageryAttribution: string
  imageryAttributions: readonly string[]
  paused: boolean
  radiusMeters: number
  viewport: {width: number; height: number; devicePixelRatio: number}
  [key: string]: unknown
}

/** Global entry points provided by the standalone browser bundle. */
declare global {
  interface Window { readonly TerraWebSdk: typeof TerraWebSdk }
  const TerraWebSdk: {
    viewer: {
      TerraViewer: typeof TerraViewer
      createTmsImagerySource: typeof createTmsImagerySource
      createWmtsImagerySource: typeof createWmtsImagerySource
      createXyzImagerySource: typeof createXyzImagerySource
      createBingMapsImagerySource: typeof createBingMapsImagerySource
      bindInteraction(viewer: TerraViewer, canvas: ViewerCreateOptions['canvas'], options?: {
        /** Allow native scroll and modified-wheel browser zoom on a host-owned viewport. Default prevent. */
        wheelDefault?: 'prevent' | 'allow'
        /** Use early captured mouse positions where pointerrawupdate is supported. Default false. */
        earlyMouse?: boolean
        /** Read the current primary-button drag mode when a gesture begins. */
        mode?: () => 'move' | 'look'
        now?: () => number
        onStart?: () => void
      }): { destroy(): void }
    }
    imagery: {
      createXyzImagerySource: typeof createXyzImagerySource
      createBingMapsImagerySource: typeof createBingMapsImagerySource
      resolveImageryProfile: typeof resolveImageryProfile
      resolvePlanarImageryProfile(imageryOrigin: string): ImagerySource
    }
  }
}
