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
  source: 'cbdam-cache'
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
  source: 'cbdam-query'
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
    kind: 'global-geodetic' | 'planar-tms' | 'planar-single'
    url_template: string
    minimum_level?: 0
    maximum_level: number
    matrix_level_offset: number
    tile_size?: number
    level_zero_columns?: number
    level_zero_rows?: number
    origin?: 'top-left' | 'bottom-left'
    crs?: 'EPSG:4326' | 'EPSG:4490' | 'CRS:84'
    matrix_ids?: Array<string | number>
    bounds?: [[number, number], [number, number]]
  }
  attribution?: string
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
  sunAzimuthDegrees?: number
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
  /** Query only below this absolute eye altitude; default 20,000 m. */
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
  active: boolean
  /** Includes an aborted producer until its cleanup receipt. */
  pending: boolean
  revision: number
  eye: GroundDemandPoint | null
  front: GroundDemandPoint | null
}

export interface TerrainRequestOptions {
  url: string
  method: 'GET'
  responseType?: 'arraybuffer'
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
  planarLevel?: number
  mode: ViewerMode
  dataset?: object
  manifest?: object
  imagery?: ImagerySource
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
  /** Concurrent imagery requests, clamped to 1..8; defaults to 8. Independent
   * of terrain request concurrency and viewport size. The browser encoded-body
   * workspace scales with this count, but each allocation still requires
   * admission inside maximumResourceBytes. Does not change GPU upload timing. */
  maximumTextureRequests?: number
  /** Shared managed-payload limit in bytes. The lightweight runtime caps its
   * selected profile at this value and requires room for initial Wasm and framebuffers.
   * The reference ABI 49 runtime defaults
   * to 768 MiB for every initial viewport. Fixed at creation;
   * resizing and cache share changes do not enlarge it. Not a process/GPU-driver
   * memory ceiling. Enabled globe terrain navigation reserves one reusable
   * default query workspace inside this total. Insufficient capacity is
   * reported as limited quality. */
  maximumResourceBytes?: number
  /** Positive safe integer ceiling for the imagery target share, in bytes;
   * defaults to maximumResourceBytes. Starts with an initial-viewport preferred
   * share (unchanged on resize), then may obtain credit inside the fixed global envelope. Temporary
   * replacement overlap also requires global admission. Lowering the target
   * share never refunds displayed images before their replacement receipts. */
  maximumImageryBytes?: number
  /** The lightweight runtime applies this ceiling to resident terrain geometry.
   * The reference ABI 49 runtime limits selected terrain positions and unique UV
   * layouts. Defaults to 64 MiB for every initial viewport;
   * at most 2147483647 bytes. Must hold the manifest's root coverage. Fixed at
   * creation. Also sets the native decoded-record ceiling; the height and
   * retained geometry ceilings are twice this amount; the native publication
   * ceiling is four times this amount, capped at uint32. These are local ceilings,
   * not reservations or an increase of maximumResourceBytes. A handoff can
   * temporarily retain its exact outgoing display beyond that local quota;
   * all old and new native/host/GPU allocations remain charged inside
   * maximumResourceBytes until their ownership receipts release them.
   * Raising this limit does not guarantee terrain precision or convergence. */
  maximumTerrainMeshBytes?: number
  /** Positive safe integer capacity for terrain/imagery partition payloads.
   * Defaults to 16 MiB, or 32 MiB above 700,000 initial CSS pixels. Fixed at
   * creation; actual allocations still require shared global admission. */
  maximumPartitionBytes?: number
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
  wheel(packet: {deltaPixels: number; anchor: ScreenPoint; timeMs: number}): void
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
  workQueue: TimingStatistics
  /** Synchronous background invocation; excludes asynchronous continuations. */
  workTask: TimingStatistics
}

export interface PerformanceSnapshot {
  schema: 'terra.performance.v3'
  runtime: {
    frameCoordinator: FrameStatistics
    wasmMemoryBytes: number
    /** Native planner payload and live Wasm packing; not all of this is budgeted. */
    nativeImageryBytes: number
    /** Funded input/packing subset; do not add it to nativeImageryBytes again. */
    imageryInput: null | { residentBytes: number; creditedBytes: number; waiting: number }
    /** Funded index subset; independent from input and output. */
    imageryReferences: null | { residentBytes: number; creditedBytes: number; waiting: number }
    /** Funded immutable draws/range scratch; a subset of nativeImageryBytes. */
    imageryOutput: null | { residentBytes: number; creditedBytes: number; waiting: number }
    imageryInputCapacity: boolean
    /** Worker planning observation; age includes cooperative scheduling waits. */
    workerImageryPlanning: null | {
      viewRevision: number
      modelRevision: number
      ageMs: number
      settledRebases: number
      stage: 'projection' | 'coverage' | 'measurement' | 'input' | 'partition-budget' | 'refinement' | 'planning' | 'complete'
      work?: {
        slices: number
        /** Entry plus planning-body observations; not compositor latency. */
        cpuMs: number
        stages: Record<string, number>
        entrySlices?: number
        entryMaximumMs?: number
        projectionStarts?: number
        projectionSlices?: number
        /** Detail within stages.entry; do not add it to cpuMs again. */
        projectionCpuMs?: number
        projectionMaximumMs?: number
        projectionCompleted?: number
        projectionCancelled?: number
        [metric: string]: unknown
      }
    }
    fullUpdate: TimingStatistics
    modelAdvance: TimingStatistics
    lodUpdate: TimingStatistics
    frameRead: TimingStatistics
    rendererSetFrame: TimingStatistics
    cameraPreview: TimingStatistics
  }
  renderer: null | {
    render: TimingStatistics
    drawPlan: TimingStatistics
    /** CPU command issue time, not GPU execution duration. */
    drawCommands: TimingStatistics
    drawCommit: TimingStatistics
    allocationValidation: TimingStatistics
    /** Completion observation of submissions containing draws (possibly also uploads).
     * Includes host scheduling; neither this nor resourceSubmissionWait is GPU execution time. */
    drawSubmissionWait: TimingStatistics
    /** Completion observation of uploads and retained-depth queries without a display redraw. */
    resourceSubmissionWait: TimingStatistics
    geometryPrepare: TimingStatistics
    imageryRebuild: TimingStatistics
    partitionQueueWait: TimingStatistics
    partitionTask: TimingStatistics
    geometryCapacityBytes: number
    textureCapacityBytes: number
    partitionCapacityBytes: number
  }
}

export class TerraViewer {
  static create(options: ViewerCreateOptions): Promise<TerraViewer>
  readonly diagnostics: {
    snapshot(): PerformanceSnapshot
    reset(): void
  }
  readonly debug: {
    /** Synchronous per-frame WebGL validation is diagnostic-only; default false. */
    setRendering(options: {mode?: 'height' | 'texture'; textureState?: boolean; webglErrors?: boolean}): void
  }
  readonly camera: CameraApi
  readonly interaction: InteractionApi
  readonly imagery: { setSource(source: ImagerySource): void }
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
  destroy(): void | Promise<void>
}

export interface ImagerySourceOptions {
  id: string
  url: string
  attribution?: string
  texture?: Partial<NonNullable<ImagerySource['texture']>>
}

export function createTmsImagerySource(options: ImagerySourceOptions): ImagerySource
export function createWmtsImagerySource(options: ImagerySourceOptions & {
  layer: string
  matrixSet: string
  style?: string
  format?: string
  parameters?: Record<string, string | number>
}): ImagerySource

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
}
export interface SceneState {
  schema: 'terra.scene-state.v1'
  status: 'loading' | 'refining' | 'ready' | 'source-limited' | 'capacity-limited' | 'degraded' | 'inactive' | 'failed'
  ready: boolean
  settled: boolean
  camera: {mode: string; paused: boolean; progress: number; arrived: boolean; reason: string}
  coverage: {available: boolean; current: boolean}
  terrain: {targetMet: boolean; error?: number; target?: number}
  imagery: {targetMet: boolean; errorPixels?: number; targetPixels?: number}
  revisions: {desired?: number; prepared?: number; presented?: number; model?: number}
  waitingReasons: string[]
  limitationReasons: string[]
  error: string | null
}
/** SHA-256 of sorted unique CBDAM spatial members, not mesh/sample bytes. */
export interface TerrainMembershipDigest {
  digest: string
  count: number
}
export interface TerrainSelectionReceipt {
  schema: 'terra.terrain-selection.v1'
  ownerGeneration: number
  controllerGeneration: number
  selectionCallId: number
  recordRevision: number
  heightRevision: number
  selectionViewRevision: number | null
  requestedThreshold: number
  planar: boolean
  /** Null for planar or invalid input diagnostics; never a content identity. */
  input: {
    schema: 'terra.lod-input.v2'
    digestAlgorithm: 'sha256'
    digest: string
    counts: {roots: number; details: number; unavailable: number; heightRanges: number}
  } | null
  coreAll: TerrainMembershipDigest | null
  coreVisible: TerrainMembershipDigest | null
}
export interface TerrainPacketReceipt {
  schema: 'terra.terrain-packet.v1'
  selection: TerrainSelectionReceipt
  planId: number
  planSelectionRevision: number
  sequence: number
  pendingMeshGroups: number
  mixed: boolean
  terrain: TerrainMembershipDigest
  coverage: TerrainMembershipDigest
}
export interface TerrainDisplayReceipt {
  schema: 'terra.terrain-display.v1'
  targetSelection: TerrainSelectionReceipt
  sequence: number
  planSelectionRevision: number
  displayRevision: number
  submittedCameraVersion: number
  coverageOnly: boolean
  terrainSubmitted: number
  geometryCoverageSubmitted: number
  /** True when an identical source/camera reuses earlier successful commands. */
  reusedCommands: boolean
  terrain: TerrainMembershipDigest
  coverage: TerrainMembershipDigest
  mixed: boolean
  /** Null for mixed/retained sources or selection without globe inputs. */
  singleInputIdentity: string | null
}
export interface TerrainInputDiagnostics {
  schema: 'terra.terrain-input-diagnostics.v1'
  /** An owner lifetime is not proof of immutable dataset content. */
  source: {generation: number; contentIdentityStatus: 'unverified'}
  /** Latest observed completed selection; pending height work has no new receipt. */
  consumed: TerrainSelectionReceipt | null
  /** Accepted candidate, independently of GPU upload or display. */
  accepted: TerrainPacketReceipt | null
  /** Source cut of successful commands; not a pixel/GPU completion oracle. */
  presented: TerrainDisplayReceipt | null
}
export interface ViewerState {
  schema: 'terra.viewer-state.v1'
  mode: ViewerMode
  view: ViewState
  scene: SceneState
  cameraMotion: CameraMotionState | null
  terrainSelection: {resourceInputs: TerrainInputDiagnostics; [key: string]: unknown}
  paused: boolean
  [key: string]: unknown
}

export interface ViewerStatus {
  schema: 'terra.viewer-status.v1'
  mode: ViewerMode
  view: ViewState
  scene: SceneState
  cameraMotion: CameraMotionState | null
  paused: boolean
  radiusMeters: number
  viewport: {width: number; height: number; devicePixelRatio: number}
  [key: string]: unknown
}
