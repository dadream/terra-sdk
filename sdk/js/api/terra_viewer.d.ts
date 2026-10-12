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

export interface ViewState {
  schema: 'terra.view-state.v2'
  mode: ViewerMode
  target: GlobeTarget | PlanarTarget
  /** Eye-to-target distance in metres; excludes body radius and target height. */
  rangeMeters: number
  headingDegrees: number
  tiltDegrees: number
}

export interface PointerValue {
  id: string | number
  x: number
  y: number
}

export interface PointerPacket {
  pointers: PointerValue[]
  timeMs: number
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

export interface ViewerCreateOptions {
  canvas: unknown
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
  serviceOrigin?: string
  manifestPath?: string
  textureId?: string
  onState?(state: object): void
  onDiagnostic?(kind: string, detail: object): void
}

export interface CameraApi {
  getView(): ViewState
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
  pendingAnimations: number
  pendingInputs: number
  pendingWork: number
  pendingRender: boolean
  animation: TimingStatistics
  input: TimingStatistics
  queue: TimingStatistics
  submit: TimingStatistics
  notify: TimingStatistics
  frame: TimingStatistics
  continuousInterval: TimingStatistics
  cameraToSubmit: TimingStatistics
  workQueue: TimingStatistics
}

export interface PerformanceSnapshot {
  schema: 'terra.performance.v3'
  runtime: {
    frameCoordinator: FrameStatistics
    wasmMemoryBytes: number
    fullUpdate: TimingStatistics
    modelAdvance: TimingStatistics
    lodUpdate: TimingStatistics
    frameRead: TimingStatistics
    rendererSetFrame: TimingStatistics
    cameraPreview: TimingStatistics
  }
  renderer: null | {
    render: TimingStatistics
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
    setRendering(options: {textureState?: boolean; webglErrors?: boolean}): void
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
  /** Exact rendered-triangle intersection; terrain precision remains approximate. */
  sampleRenderedSurface(coordinate: [number, number] |
    [number, number, number]): SurfaceSample
  pickPoi(point: ScreenPoint): PickedPoi | null
  project(coordinate: [number, number] |
    [number, number, number]): Projection
  getState(): object
  on(type: string, listener: (event: any) => void): Function
  off(type: string, listener: Function): boolean
  resize(viewport: ViewerCreateOptions['viewport']): void
  pause(): void
  resume(): void
  destroy(): void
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
