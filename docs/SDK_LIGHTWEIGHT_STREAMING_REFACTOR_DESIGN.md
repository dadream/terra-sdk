# Terra Lightweight SDK — Native CBDAM Streaming Architecture Redesign

> **Document Status**: Architectural Redesign Specification (v2 Streaming Core)  
> **Target Repository**: `terra-sdk-lightweight` (`feature/lightweight-sdk`, baseline HEAD `042e6c1` + uncommitted Dec 3–10 deployed bundle `810,892 B`, ABI 54 / Worker 8)  
> **Reference Baselines**: Original CRS4 Ratman/CBDAM (`/home/holo/wksp/terra-sdk-anti/ratman/`), `terra-sdk` Terrain Service v1 (`/home/holo/wksp/terra-sdk-anti/terra-sdk/services/terrain/`)  
> **Companion Execution Plan**: [SDK_LIGHTWEIGHT_PRODUCTIZATION_PLAN.md](SDK_LIGHTWEIGHT_PRODUCTIZATION_PLAN.md)

---

## 1. Executive Summary & Forensic Root-Cause Diagnosis

Between 2026-11-30 and 2026-12-10, 254 commits plus 6–7 patch waves attempted to repair interactive regressions (cold flights, oblique pan/tilt, Taian 131 km mosaic, 80° orbit capacity pressure) on top of a **whole-cut atomic staging architecture**. Every local patch mitigated one offline test symptom while compounding structural complexity:

| Module | Nov 30 Baseline | Dec 10 Baseline | Growth | Root Symptom |
| :--- | ---: | ---: | ---: | :--- |
| `sdk/js/terrain/terrain_scene.js` | ~355 LOC | 1,743 LOC (100.7 KiB) | 4.9× | Coupled geometry+imagery cut planner, `overviewCamera`, `focusCut`, `localGapCut`, `nextImageryWave`, `landingPicture` |
| `sdk/js/runtime/frame_surfaces.js` | ~591 LOC | 1,273 LOC (72.2 KiB) | 2.2× | Atomic double-cut union admission (`root + displayed + target`), `flightCut`, `zoomCover`, `orbitCuts`, `rootBridge` |
| `sdk/js/runtime/lightweight_viewer.js` | ~330 LOC | 774 LOC (44.5 KiB) | 2.3× | Periodic drag-preview abort timers (`wheelTerrainPreview`, `orbitPreview`), `plannedLanding` FBO hooks |
| `adapters/webgl/render_hal.js` | ~343 LOC | 692 LOC (38.1 KiB) | 2.0× | Offscreen `landingTarget` blit, `rootDepthPrefix` mid-batch depth clear, complex upload-group states |
| Web 3-piece bundle (`browser+worker+wasm`) | 716,394 B | **810,892 B** (791.9 KiB) | +92.3 KiB | Within 8.1 KiB (`8,308 B`) of the `800 KiB` (`819,200 B`) release gate despite lexical space stripping |
| Desktop GPU budget (`lightweight_profile.js`) | 200 MiB | **352 MiB** (`320 + 32`) | +76% | Double-cut texture/geometry handoff union + over-subdivided post-DEM terrain meshes |

Live hardware-GPU profiling on `http://127.0.0.1:18766` (1920×1080, Tianditu, Worker mode) exposed **6 interlocking architectural root causes** that patches cannot fix:

1. **Whole-Cut 100% Atomic Admission Barrier vs Native Streaming**:
   - `TerrainNavigation.converge()` (`sdk/js/terrain/terrain_navigation.js:294-402`) refuses to capture or publish until `!state.workPending && current.requestBatch.converged` (100% full convergence).
   - `FramePipeline.stageCut()` (`sdk/js/runtime/frame_surfaces.js:178-804`) blocks presentation until 100% of a cut's VBOs **and** 100% of its textures have downloaded, decoded, uploaded, and fenced — while charging the full double-cut union `root + displayed + target`.
   - `TerrainScene.publish()` (`sdk/js/terrain/terrain_scene.js:1599-1601`) runs terrain convergence and fine imagery strictly serially.
2. **Mesh-Imagery Resolution Coupling & L21–L30 Terrain 404 Tsunami**:
   - `lod.cpp:338-340` evaluates `sqrt(projected_area) / (patch_dimension * dist)` against `1.25 px` per triangle edge (80 px per 64-interval patch), **8× stricter** than the 4-quadrant anchor (`512` texels) and **4× stricter** than original Ratman (`grid_diamond_graph_incore.cpp:673-675`), and `lod.cpp:327-337` + `terrain_scene.js:307-308` (`imageryAnchorSpan`) further couple mesh depth to imagery depth.
   - On `global_srtm_tol2` (SRTM ~90 m DEM ending around L18–L20), `globe.args:8` declares `--max-level 30` and `terrain_service.cpp:450-454` returns HTTP 404 `patch_not_found` without descendant metadata; `frame_core.js:117` passes `status: 1` with `descendantTermination = false` to `terrain_model.cpp:218`.
   - **Measured damage**: Zooming `45 km -> 7.4 km` fires **580 HTTP 404s (0 HTTP 200s)** wasting **4.84 s**; tilting `0° -> 78°` fires **484 HTTP 404s** and spawns **1,980–2,659** dense `64×64` zero-residual patches eating **150–160 MiB** of geometry VRAM.
3. **Level-by-Level Discovery & Strict `2+2` Head-of-Line Terrain Fetching**:
   - `lod.cpp:1562-1623` omits children whenever a parent is waiting; `terra.cpp:262` and `frame_core.js:34` cap `terra_submit_records` / `exchangeCore` at **2 records**; `adapters/browser/terrain_record_reader.js:5-37` fetches ordered pairs (max 4 in-flight, head-of-line blocked); `terrain_navigation.js:299` freezes `topologyChanges: 0, priorityUpdates: 0` while loading.
   - **Measured damage**: **345–526** Worker exchanges requiring **5.3–7.1 s** at 25 ms RTT.
4. **Absolute Coherence Gate Starving Progressive Imagery & L3 Collapse Chain Reaction**:
   - `terrain_scene.js:1460` disables progressive waves for all uniform-level non-orbit zooms (`136` L15 tiles stall **5.72 s** with zero visible updates).
   - `terrain_scene.js:328-332` injects a blocking **3.40 s** `overviewCamera` pass whenever zooming across `<= 5 km`.
   - On `0° -> 78°` tilt, startup L3 tiles resident in `gpuTextureEntries` (`adapters/browser/resident_imagery.js:19-46`) enter `closeResidentCut()` (`sdk/js/terrain/coherent_imagery.js:173-206`), which collapses **100% of sharp foreground L15/L16 tiles down to L3**; `localGapCut()` (`terrain_scene.js:1211`) then skips because `L3 !== L0`, and `focusCut()` (`terrain_scene.js:1072-1155`) merges all 329 target tiles under the single L3 ancestor into 1 atomic component — freezing the viewport at 100% L3 for **13.53 s** (`320 MiB` GPU peak).
   - `composeImagery()` (`adapters/webgl/visible_imagery_demand.js:74-82`) downloads 4 atlas children strictly serially (`for await`).
5. **`viewRestricted` Frustum Clipping Causing 71.4% Blank/L0 Horizon on Tilt**:
   - `terrain_scene.js:1324` drops all offscreen draws; tilting `0° -> 78°` exposes `71.4%` of screen ground as 16-triangle L0 root for **7.13 s** while periodic drag previews (`lightweight_viewer.js:250-324`) repeatedly abort (`AbortError`) before completing.
6. **Network, HTTP Cache, LRU Budget & Decode Bottlenecks**:
   - `adapters/browser/transport.js:85` hardcodes `cache: 'no-store'`, ignoring `terrain_service.cpp:471` `Cache-Control: public, max-age=31536000, immutable` and Tianditu HTTP cacheability.
   - `FramePipeline.inputBytes()` (`sdk/js/runtime/frame_pipeline.js:235-238`) mixes cached responses (`residentBytes`) with worst-case 16-bit RGBA16 decode/upload quotes (`sdk/js/imagery/image_decode_budget.js:35-39`, ~3.32 MiB/tile × 6 = 19.9 MiB) inside one `24 MiB` cap, causing **2,628 LRU evictions vs 4 hits** in 49 s.
   - One shared `6`-slot HTTP pool starves terrain vs imagery; `adapters/browser/image_decode.js:6` caps `createImageBitmap` at `2`; B2 Worker max atomic step fails at `2.8–3.1 ms > 2.5 ms`; `tests/js/transport_hal_test.js:121` fails on the lazy-grow collector (`adapters/browser/response_body.js`).

**Architectural Goal**: Return to **Ratman/CBDAM's native incremental streaming model** adapted cleanly for Web/WebGL + Mini Program constraints — decoupling geometry cuts from per-tile imagery residency, decoupling high-res imagery from `64×64` terrain mesh depth via zero-duplication dyadic sub-tile slicing, adding a `~5 MiB` unified CBDAM Horizon Base Ring, and deleting ~2,500 LOC of patch debt.

---

## 2. Provenance Study: Original Ratman/CBDAM vs Web Constraints

Auditing `/home/holo/wksp/terra-sdk-anti/ratman/` reveals five mechanisms that made native Ratman continuously responsive — and two real-world Web/Tianditu differences we must explicitly engineer around:

| Mechanism | Original Ratman Implementation (Verified Source) | Current `terra-sdk-lightweight` Deviation | v2 Redesign Adoption |
| :--- | :--- | :--- | :--- |
| **Incremental Cut Streaming** | `grid_diamond_graph_incore.cpp:669-799` refines up to `decoded_diamond_budget_=16` / `25 ms`; `terrain_model.cpp:79-83` calls `update_swap_cuts()` every `>4` changes or `>4` frames — **never waits for 100% convergence** | `terrain_navigation.js:364-401` blocks capture until 100% `converged` | **Adopt**: Streaming checkpoints in `TerrainNavigation` every `>=16` changes or data-wait boundary |
| **Independent Geometry & Texture Pools** | `terrain_model.cpp:313-344` ticks geometry and texture layers independently; `opengl_cached_data_renderer.cpp:388-442` (`vbo_cache_`) and `texture_manager.cpp:44-96` (`texture_manager`) manage VBOs & GL textures as **frame-aged per-resource caches** | Monolithic `SurfacePlan` couples VBOs + textures into double-cut atomic swaps (`frame_surfaces.js`) | **Adopt (with WebGL async fences)**: Separate `TerrainMeshCut` (geometry-only) from `ImageryResidencyPool` (per-tile LRU + async `fenceSync` retirement) |
| **Ancestor Texture Fallback** | `terrain_model.cpp:629-687` (`build_texture_stack_in`) walks `quad_parent_id()` to bind finest resident ancestor per diamond without blocking rendering | `closeResidentCut()` (`coherent_imagery.js:173-206`) forces global ancestor collapse down to L3; `nextImageryWave` stalls uniform cuts | **Adopt + Upgrade**: Monotonic finest-resident binding during streaming; coherent spatial cut locked cleanly at rest (preserving 131 km Taian non-mosaic contract) |
| **Terminal No-Data & Prefix-Closure** | `cbdam::builder::main_build_level_sequential` (`builder.hpp:684-706`) & `diamond_repository_storage.hpp:353-368` write non-empty `.data` for every node in the DAG (prefix-closed); `grid_diamond_graph_incore.cpp:347-350,387` marks `NULL_DATA` as `procedural=true` for all descendants; `geodata_fetcher.hpp:310` keeps 16K `null_data_cache_` | `frame_core.js:117` passes `descendantTermination=false` on every 404; no dedicated negative-receipt cache | **Adopt safely**: Propagate terminal absence ONLY when service/manifest proves prefix-closure or `max_data_level` (zero silent guesses); add dedicated `16K` negative-receipt cache; stop geometry over-subdivision via sub-tile slicing |
| **Mesh vs Imagery Resolution** | `grid_diamond_graph_incore.cpp:673-675` scales `threshold *= texture_tile_width_ / height_patch_dim()` (`256/64 = 4×`); `terrain_model_renderer.cpp:124-128` adds adaptive oblique factor | Raw `1.25 px` per vertex (`64` intervals) + `imageryAnchorSpan` forces `L28–L34` dense meshes (`160 MiB`) | **Upgrade**: Dyadic Sub-Tile Indexed Slices on native even `64×64` patches decouple imagery `z = 0..18` from DEM depth `L <= 22`, cutting VRAM >85% while keeping `1.25 px` exact imagery SSE |

**Two Web/Tianditu Constraints Ratman Did Not Have**:
1. **Main-Thread WebGL & Async Fence Retirement**: Browsers execute GL commands on the main thread and require `gl.fenceSync` (WebGL2) or `EXT_disjoint_timer_query` / bounded pressure finish (WebGL1) before deleting GPU handles. Our decoupled `ImageryResidencyPool` keeps WebGL's strict fenced retirement and `contextEpoch` isolation.
2. **Severe Cross-Level Radiometric Jumps on Tianditu**: Measured median RGB difference between adjacent Tianditu parent/child levels is `36.1` (`SDK_LIGHTWEIGHT_GEOGRAPHIC_IMAGERY_COHERENCE.md:10`). Thus, unlike Ratman's unconstrained per-diamond binding at rest, our v2 design uses a **two-phase coherence policy**: progressive monotonic finest-resident binding during loading/motion, converging to an overlap-free coherent spatial cut at rest (`ready`).

---

## 3. Hard Architectural Invariants (Non-Negotiable)

Every design decision in Pillars 1–6 strictly preserves these 7 invariants:

1. **CBDAM Zero-Skirt / Zero-Geomorphing Watertight Topology**: Adjacent patches in `sdk/src/frame/lod.cpp` obey the 4-8 diamond DAG conformity invariant (edge level difference `<= 1`), sharing identical quantized boundary vertices. No skirts, no geomorphing, `O(changes)` incremental membership maintenance.
2. **4-HAL Platform Isolation**: `sdk/src/**`, `adapters/wasm/lightweight/**`, and `sdk/js/**` never reference `window`, `document`, global `fetch`, `Image`, `Worker`, or `requestAnimationFrame`; all host capabilities enter through `TaskRunner`, `TransportHAL`, `ImageDecodeHAL`, and `RenderHAL`.
3. **WebGL1 + WebGL2 Dual Path**: Single-pass, zero-`discard` terrain shaders; fragment `highp` >= 23-bit; `MAX_TEXTURE_IMAGE_UNITS <= 8` (2 units for sub-tile draws, 8 units for 4-quadrant fade draws); **zero `gl.getError()` calls inside `drawBatch()`**; out-of-band fenced upload validation only.
4. **Exact Bounded Memory Accounting & Zero-Leak `destroy()`**: `-sIMPORTED_MEMORY=1` Wasm memory cap; `logicalDemand` vs `physicalInFlight` dual accounting; single byte ledger inside `FramePipeline` covering Wasm + CPU assets + partitioned input/cache + GPU geometry + GPU textures + framebuffer reserve; `destroy()` drains all pending network, decode, Wasm, Worker, and GPU retirement receipts to exact zero.
5. **Direct + Worker Execution Parity & Backwards-Compatible Public API**: Native C++, Direct Wasm, and Worker Wasm produce byte-identical terrain geometry; `TerraViewer` (`sdk/js/api/viewer_api.js`, `sdk/js/api/terra_viewer.d.ts`) maintains 100% backwards compatibility.
6. **Exact `DETAIL + patch_not_found` Semantics**: Only validated `DETAIL` HTTP 404 with `error.code === "patch_not_found"` enters `confirm_no_data`. `descendantTermination = true` (`terra_record.flags = 1`) is passed **only** when the dataset manifest/service proves prefix-closure or declares `levels.maximum` / `X-Terra-No-Descendants: 1`. Root failures, non-`patch_not_found` 404s, and 5xx follow error/retry paths.
7. **Natural Lightweight Footprint**: Web 3-piece bundle (`terra_browser_bundle.js + terra_worker.js + terra_sdk.wasm`) naturally **`<= 650 KiB`** (hard ceiling `800 KiB`), Wasm **`<= 150 KiB`**, `terra_*` exports **`< 25`** (exact count `24` — zero export headroom, so ABI 55 adds `0` exports), Desktop GPU budget **`<= 240 MiB`** (`200 MiB` surface + optional feedback scratch).

---

## 4. Pillar 1 — Decoupled Streaming Render Architecture

### 4.1 High-Level Dataflow

We break the monolithic `SurfacePlan` (`frame_surfaces.js`) into three decoupled, single-responsibility subsystems coordinated under `FramePipeline`'s unified budget ledger:

```mermaid
flowchart LR
    subgraph Input["Async Fetch & Decode (FramePipeline Ledger)"]
        TFP["TerrainFetchPool\n(8 slots, HTTP cache, 16K 404 cache)"]
        IFP["ImageryFetchPool\n(8 slots, HTTP cache)"]
        DEC["ImageDecodeHAL\n(6x parallel createImageBitmap)"]
    end

    subgraph Core["Numeric Core (Direct / Worker Wasm ABI 55)"]
        LOD["cylindrical_lod_controller\n(HorizonBaseRing + terminal curvature)"]
        STO["terrain_storage\n(batch submit <=32, inherit_absence)"]
    end

    subgraph Render["Decoupled GPU Render Pipeline"]
        TMC["TerrainMeshCut\n(Geometry VBOs ONLY, delta upload)"]
        IRP["ImageryResidencyPool\n(Per-tile GPU LRU + O(1) quadtree index)"]
        IDP["ImageryDemandPlanner\n(Wave-0 gap fill + Coherent-at-Rest solver)"]
        TBR["TileBindingResolver\n(Dirty-triggered binding + 150ms fade)"]
        HAL["WebGLRenderHAL\n(WebGL1/2 drawBatch, 0 gl.getError)"]
    end

    TFP -->|"batch 4..16 out-of-order"| STO
    STO <--> LOD
    LOD -->|"streaming checkpoint"| TMC
    TMC -->|"anchors + bounds"| IDP
    IDP -->|"prioritized tiles"| IFP
    IFP --> DEC -->|"micro-batch upload <=4"| IRP
    TMC --> TBR
    IRP -->|"residencyVersion delta"| TBR
    TBR -->|"validated resident handles"| HAL
```

### 4.2 Component Contracts & Exact Data Structures

#### A. `TerrainMeshCut` (Geometry-Only Streaming Cut)
Replaces the geometry half of `SurfacePlan` in `sdk/js/runtime/frame_surfaces.js`. Owns **zero textures** and **zero image requests**.

```js
// Immutable geometry snapshot produced at each TerrainNavigation checkpoint
TerrainMeshCut = {
  id: number,                     // Monotonic cut ID
  viewVersion: number,            // Navigation version (-1 for permanent root)
  modelRevision: number,          // Wasm LOD snapshot revision
  achievedError: number | null,   // Feasible terrain threshold at checkpoint
  isRoot: boolean,
  isSettled: boolean,             // True only when LOD converged for viewVersion
  groundCapture: CaptureLease | null, // Retained only for displayedCut / rootCut
  groundIndex: ResidentGroundIndex | null,
  pinnedBuffers: Map<string, GpuBufferEntry>, // position/*, uv/*, cell/*, index/*
  draws: Array<{
    slot: number,
    level: number,
    fragment: number,
    uvPattern: number,            // 0..7 cylindrical or 0xffffffff explicit
    anchor: [number, number, number], // [depth, row, col]
    isBaseRing: boolean,          // From terra_draw.flags & 4
    isTerminalNoData: boolean,    // From terra_draw.flags & 8
    worldOrigin: Float64Array,    // [x, y, z]
    origin: Float64Array,         // Camera-relative scratch updated per drawBatch
    bounds: Float64Array | null,  // World AABB from geometryMetric
    visible: boolean,             // Frustum test updated per camera pose
    positions: GpuHandle,
    uv: GpuHandle,
    cell: GpuHandle | null,       // Null for native unsplit even patches
    indices: GpuHandle,
    count: number,
    vertexCount: number,
    shaded: boolean,
    cellType: 'uint8' | 'float32',
    vao: WebGLVertexArrayObject | null
  }>,
  // Resolved imagery state managed exclusively by TileBindingResolver:
  boundSourceId: number,
  boundResidencyVersion: number,
  drawCommands: Array<ResolvedDrawCommand> // Flat list consumed by RenderHAL.drawBatch
}
```

**Lifecycle & Pinning**:
1. Staging a new `TerrainMeshCut` ONLY audits/pins geometry buffers against `maximumGeometryBytes` (`64 MiB` Desktop). Shared `position/{level}/{i}/{j}/{k}/{fragment}/{heightRevision}` VBOs are cache hits (`O(1)` ref-count bump); only newly created delta fragments invoke `core.prepareGeometry()` and `renderHAL.uploadBatch()`.
2. On upload fence ready, `displayedMeshCut` swaps atomically in `renderFrame()`. Old geometry buffers whose `pins.size === 0` move to `idleGeometryLru` (reusable on pullback/orbit) and retire via fenced `renderHAL.retire()` ONLY when `gpuGeometryBytes` approaches `maximumGeometryBytes`.
3. **Zero Imagery Wait**: A terrain checkpoint publishes in **10–30 ms** regardless of whether Tianditu takes 50 ms or 2,300 ms!

#### B. `ImageryResidencyPool` (Independent Per-Tile GPU Texture Pool)
New module `sdk/js/imagery/imagery_residency_pool.js` integrated into `FramePipeline`'s GPU texture ledger (`maximumTextureBytes = 144 MiB` Desktop, `96 MiB` Mobile, `36 MiB` Mini).

```js
TextureSlot = {
  key: string,                    // "${level}/${row}/${column}"
  sourceToken: SourceToken,
  imageryVersion: number,
  level: number, row: number, column: number,
  bytes: number,                  // rgbaBytes(tileSize, tileSize, mipmaps)
  state: 'queued' | 'loading' | 'decoding' | 'uploading' | 'resident' | 'retiring',
  epoch: number,                  // Must match renderHAL.epoch
  handle: GpuHandle | null,
  pinnedByRoot: boolean,          // Level-0 roots never evicted while source active
  fadePinCount: number,           // >0 while referenced as draw.previous during 150ms fade
  lastUsedFrame: number,          // Render frame serial when last drawn
  lastDesiredVersion: number,     // Demand planner generation
  priority: number,
  arrivedAtMs: number
}
```

**Core Guarantees**:
- **`O(1)` Incremental Quadtree Index**: `residentByLevel: Map<level, Map<row, Map<col, TextureSlot>>>` + sorted `occupiedLevels: number[]` updated strictly on `uploading -> resident` and `resident -> retiring`. Replaces the O(N) full-cache scan in `adapters/browser/resident_imagery.js` and `indexResidentImagery()`.
- **Per-Tile Admission (Eliminates Double-Cut Texture Peak!)**:
  - When admitting a single tile (`~349 KiB` RGBA8 + mipmaps on Desktop, `256 KiB` WebGL1), if `gpuTextureBytes + tile.bytes > maximumTextureBytes`, evict the lowest-priority candidate from `evictableSlots` (invariant: `!slot.pinnedByRoot && slot.fadePinCount === 0 && slot.lastUsedFrame < currentFrameSerial`, ordered by `(not desired in current view, oldest lastUsedFrame, highest level)`).
  - **Strict Pre-Retirement Unbind Sequence**:
    1. Delete `slot` from `residentByLevel` and increment `residencyVersion`.
    2. Mark `slot.state = 'retiring'`; synchronously mark affected draws in `TileBindingResolver` dirty (re-binding them to a still-resident ancestor BEFORE the next `drawBatch()`!).
    3. Queue `slot.handle` into `renderHAL.retire([handle])`. Because `retire()` inserts a `gl.fenceSync` after all prior draws and deletes the texture only when the fence signals, **no draw can ever reference a deleted or retiring GL handle**, and **no `rootBridge` fallback is ever required**!
- **Atomic Source Switching (`setImagerySource`)**:
  - Create a new `ImageryResidencyPool` instance (`stagingPool`) for the new `sourceToken` while `activePool` continues painting `displayedMeshCut`.
  - Preload `stagingPool`'s L0 roots (`4×2 = 8` tiles, `2.7 MiB`) offscreen; once L0 roots (plus optional fast Wave-0 viewport tiles if source responds `< 200 ms`) are resident, swap `activePool = stagingPool` in 1 frame and call `oldPool.retireAll()` asynchronously. Zero L0 flash of old source, zero blank screen!

#### C. `TileBindingResolver` (Zero-Restage Dynamic Binding & Smooth Cross-Fade)
New module `sdk/js/imagery/tile_binding_resolver.js`.

```mermaid
sequenceDiagram
    participant Net as ImageryFetchPool (8 slots)
    participant Dec as ImageDecodeHAL (6x parallel)
    participant Pool as ImageryResidencyPool
    participant Res as TileBindingResolver
    participant GL as WebGLRenderHAL.drawBatch

    Net->>Dec: Tile z=15 (r,c) arrives (t=140ms)
    Dec->>Pool: ImageBitmap ready -> upload micro-batch (<=4 tiles)
    Pool->>Pool: Upload fence ready -> insert residentByLevel, ++residencyVersion
    Pool->>Res: notifyTileDelta(added=[z=15(r,c)], evicted=[])
    Note over Res: Re-resolves ONLY draws whose anchor overlaps (z=15,r,c) (<0.1ms)<br/>Attaches previous=oldSlot (fadePinCount++, 150ms)
    Res->>GL: Next rAF draws updated sub-tile with u_mix: 0->1
    Note over GL: ZERO geometry restage, ZERO full-cut audit, ZERO gl.getError()!
```

- **Monotonic Clarity Guard**: When `residencyVersion` increments during streaming/motion, `TileBindingResolver` computes `candidate = pool.finestResident(cell, targetLevel)`. If the draw's previous binding `prev` belongs to the same `sourceToken`, is still `state === 'resident'`, covers `cell`, and `prev.level > candidate.level` (for example, `prev` is L15/L16 and a new tile arrived elsewhere at L10), `TileBindingResolver` **retains `prev`**! Foreground clarity can NEVER regress (L15/L16 -> L3 is structurally impossible).
- **Zero Idle Cost**: When `cut.boundResidencyVersion === pool.residencyVersion` and `activeFadeCount === 0`, `renderFrame()` submits `cut.drawCommands` directly with zero allocations and zero binding lookups.
- **Zero `gl.getError()` in Hot Draw Loop**: `RenderHAL.drawBatch()` validates only in-memory handle state (`row.state === 'resident' && handle.epoch === this.epoch`) and issues GL draws without calling `gl.getError()`.

---

## 5. Pillar 2 — Eliminating the L21–L30 404 Storm & Mesh-Imagery Coupling

### 5.1 Proof of CBDAM Prefix-Closure & Exact 404 Elimination

Inspecting original Ratman's builder (`ratman/ratman/src/vic/cbdam/base/diamond_graph_builder.cpp:85-154`, `builder.hpp:681-707`, `diamond_repository_storage.hpp:353-368`) proves:
- Every CBDAM repository produced by `cbdam::builder` constructs a downward-closed 4-8 diamond DAG and calls `out_compressed_repo_.set_data(x_id, x_compressed_h)` with `assert(delta.size() != 0)` for **every** inner and leaf diamond in the graph.
- Therefore, in any verified `cbdam::builder` repository (including `global_srtm_tol2`), if key `(level, i, j, k)` is absent from `.data`, **no descendant can exist** in `.data`.

However, to preserve Invariant #6 (*never silently assume descendant termination for an arbitrary unverified HTTP dataset*), we provide a **three-tier solution** that works BOTH with upgraded services AND immediately against the unmodified `49.233.185.96` v1 service:

| Tier | Environment | Mechanism | Exact 404 Semantics | Expected 404s (`45 km -> 7.4 km`) |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 1 (Target)** | `terra-sdk` Terrain Service v1.1 (additive, backwards-compatible) | 1. Offline indexer `terra_terrain_index` scans `.data` once (read-only BDB cursor) and writes `<terrain>.availability.json` containing `prefix_closed: true`, exact `max_data_level`, and a `2 KiB` depth-4 per-region max-level grid.<br>2. Manifest exposes optional `availability` object + accurate `levels.maximum`.<br>3. On miss with `--prefix-closed`, `terrain_service.cpp` returns 404 with `X-Terra-No-Descendants: 1`, `error.descendants: "none"`, and `Cache-Control: public, max-age=31536000, immutable`.<br>4. `frame_core.js` sets `descendantTermination: true` (`terra_record.flags = 1`) -> existing `terrain_storage::confirm_no_data(key, true)` (`terrain_storage.cpp:199-229`) propagates `inherited_no_data`! | **100% Proven by Server** | **0** (with availability grid / accurate `max_data_level`) or **<= 12** boundary misses (with `X-Terra-No-Descendants` alone) |
| **Tier 2 (Local `18766` Today)** | Unmodified `49.233.185.96` v1 + explicit caller dataset hint | `TerraViewer.create({ terrainDataMaxLevel })` (optional host configuration, e.g. `20` for `global_srtm_tol2`) populates existing `terra_config.data_level_count` (`terra.h:21`), activating existing `terrain_model.cpp:188-192` local `confirm_no_data(key, true)` with zero server changes! | **100% Explicit Host Declaration** | **0** above `terrainDataMaxLevel` |
| **Tier 3 (Unknown v1 Server)** | Unmodified v1 server, `levels.maximum = 30`, zero hints | 1. **Dyadic Sub-Tile Slicing (Section 5.2)** eliminates `imageryAnchorSpan` forced L25–L34 subdivision.<br>2. True geometric threshold stops `range = 7.4 km` at `L <= 20–22` (not L30!).<br>3. Dedicated `16,384`-entry negative-receipt cache prevents any repeat 404.<br>4. 8-slot batched `TerrainFetchPool` completes any cold boundary misses in `< 150 ms`. | **Strict `descendants = false`** (zero silent guesses) | **<= 16–32** cold misses (~120 ms), **0** warm misses (down from **580** / `4.84 s`!) |

### 5.2 Decoupling Imagery Resolution from `64×64` Terrain Mesh Subdivision

#### Why Current Coupling Causes 150–160 MiB Geometry VRAM
In `sdk/src/frame/surface_mesh.cpp:91-94`, `sdk/src/imagery/model.cpp:45-70`, and `sdk/js/imagery/terra_imagery_profiles.js:40-52`, a CBDAM patch at geometry level `L` has texture anchor depth `d = floor(L / 2)`. For Tianditu `img_c`, internal tile levels span `level ∈ [0, 17]` with `matrix_level_offset = 1` (WMTS `TILEMATRIX = level + 1 ∈ [1, 18]`), and `TerraImageryAdapter` has `levelOffset = 1`. With `quadrant_mesh.js` splitting the anchor into `2×2` quadrants, a single draw can address imagery only up to internal `level = d + levelOffset + 1` (WMTS `matrix = d + levelOffset + 2`):
- Internal `level = 14` (WMTS `matrix = 15`, `~3.8 m/px` at 36°N) requires `d >= 12` -> **`L >= 24`**;
- Internal `level = 15` (WMTS `matrix = 16`, `~1.93 m/px`) requires `d >= 13` -> **`L >= 26`**;
- Internal `level = 16` (WMTS `matrix = 17`) requires **`L >= 28`**;
- Internal `level = 17` (WMTS `matrix = 18`, Tianditu maximum) requires **`L >= 30`**.
Meanwhile, `lod.cpp:338-340` compounds this by demanding `1.25 px` per terrain vertex (`64` intervals), pushing `range = 7.4 km` all the way to **`L = 30`** (`1,980–2,659` `64×64` patches = **150–160 MiB** VRAM!) even though SRTM elevation data ended at `L = 18–20`!

#### Architecture Decision: Hierarchical Dyadic Sub-Tile Indexed Slices on Native `64×64` Even Patches

Let us examine the exact lattice geometry of `sdk/src/frame/mesh.cpp:9-65` and `sdk/src/frame/surface_mesh.cpp:91-94, 181-211`:
- All CBDAM triangular patches share **identical uniform triangulation** (`N = 64`: `(64+1)*(64+2)/2 = 2,145` vertices and `64 × 64 = 4,096` triangles per fragment).
- Every **even** cylindrical CBDAM fragment (`L = 2d`, UV orientation rotations `texture_patterns[0..3]`) is a right isosceles triangle covering half of its anchor square `[0, 1]^2` with vertices on the **exact dyadic integer lattice** `(x/64, y/64)` (`0 <= x, y, x+y <= 64`, `64 = 2^6`).
- Every triangle in the `64×64` patch has corners inside a single `[m/64, (m+1)/64] × [n/64, (n+1)/64]` unit cell.
- Therefore, for **any sub-grid depth `k ∈ {1, 2, 3, 4, 5}`** (cell size `S = 64 / 2^k ∈ {32, 16, 8, 4, 2}`):
  - **ZERO triangles cross any dyadic sub-tile boundary `u = m / 2^k` or `v = n / 2^k`!**
  - **ZERO vertices are split or duplicated!** All sub-slices index the **exact same native `2,145`-vertex VBO** (`34.3 KiB` shaded, vs `35.4–37 KiB` quadrant-split VBO), guaranteeing **100% bit-exact watertightness** across patch boundaries and sub-tile boundaries (zero T-junctions, zero skirts, zero geomorphing!).
  - Each sub-tile `(gx, gy)` at depth `k` is simply a contiguous slice `(indexOffset, indexCount)` in a **single shared static `Uint16Array` IBO `subGridIBO[k]`**. Every depth `k` re-indexes all `4,096` triangles (`4,096 × 3 × 2 B = 24,576 B = 24 KiB` per depth `k`):
    - **Desktop & Mobile (`k = 1..5`)**: `5 × 24 KiB =` **`120 KiB` total static GPU IBO memory** across the entire engine (shared across all 4 even UV orientation rotations `texture_patterns[0..3]` via a 4-entry coordinate rotation map `(gx, gy) -> (u, v)`, zero per-pattern duplication!).
    - **Mini Program (`k = 1..3`)**: `3 × 24 KiB =` **`72 KiB` total static GPU IBO memory**.
  - **Exact Imagery Reach Without Subdividing Geometry** (for Tianditu `levelOffset = 1`, internal `level = d + 1 + k`, WMTS `matrix = level + 1`):
    - An even `L = 20` patch (`anchorDepth = 10`, `9.8 km` diamond; `k = 0` is internal `level 11` / WMTS `matrix 12`) with `k = 1..5` directly addresses **internal `levels 12..16` (WMTS `matrices 13..17`)**!
    - An even `L = 22` patch (`anchorDepth = 11`, `4.9 km` diamond, Earth curvature sagitta = **`0.11 mm`**; `k = 0` is internal `level 12` / WMTS `matrix 13`) with `k = 1..5` directly addresses **internal `levels 13..17` (WMTS `matrices 14..18`, Tianditu's full maximum source resolution!)**!

**Hierarchical Mixed-`k` Quadtree Sub-Tile Emission + Per-Sub-Tile Frustum Culling**:
Uniformly emitting a whole `L = 20/22` triangular patch at `k = 4` (`136` cells/patch) or `k = 5` (`528` cells/patch) would explode draw calls. Because `subGridIBO[1..5]` all index the **same single `2,145`-vertex VBO**, `TileBindingResolver` performs a **hierarchical mixed-`k` quadtree descent** over each visible even patch's `[0, 1]^2` anchor domain:
1. **Per-Sub-Tile Frustum Culling**: Compute each dyadic cell's 3D bounding box in `O(1)` from the patch's precomputed corner bounds + min/max height envelope and discard any cell completely outside the 6 view frustum planes (at `range = 7.4 km, tilt = 78°`, an `L = 20` foreground diamond spans `~9.8 km`, so 70–90% of its `k = 4/5` cells lie off-screen or behind the near plane and are culled immediately).
2. **Adaptive Mixed-`k` Stop & Resident Coalescing**: Stop descending at cell `(k, gx, gy)` and emit ONE `gl.drawElements(TRIANGLES, sliceCount, UNSIGNED_SHORT, sliceOffset)` on `subGridIBO[k]` as soon as ANY of the following holds:
   - `projectedTexelError(cell) <= targetPixelError` (mid-ground portions of a tilted patch emit `k = 1..2`; ONLY the nearest foreground strip descends to `k = 4..5`), OR
   - Every visible descendant of `(k, gx, gy)` currently resolves to the **same resident ancestor tile** in `ImageryResidencyPool` (automatic coarse coalescing while fine tiles are still loading — zero wasted sub-draws!), OR
   - `k === maxSubGridDepth` (`5` Desktop/Mobile, `3` Mini).
3. **Resulting Draw-Call Math (`range = 7.4 km, tilt = 78°`)**: ~3–6 nearest foreground patches emit `k = 3..4` on their non-culled bottom-edge cells (`~15–30` cells/patch = `~90–150` draws); ~30–50 mid-ground patches emit `k = 1..2` (`~2–4` visible cells = `~100–160` draws); ~150–200 far/horizon patches emit `k = 0..1` (`~150–200` draws) -> **`~340–510` total draws** (4–6× fewer than the current `1,980–2,659`!).

**Exact Shader Path (WebGL1 + WebGL2 Identical, Zero `discard`, Only 2 Texture Units!)**:
For any sub-tile draw (`k >= 1`), `TileBindingResolver` computes ONE exact affine UV transform `u_tile_xform = [sx, sy, ox, oy]` mapping anchor `v_uv ∈ [0, 1]^2` directly onto the bound tile (exact tile OR any resident ancestor!):

```glsl
// Exact affine map from anchor UV [0,1]^2 to bound tile UV [0,1]^2
// Let scale = 2^(boundTile.level - (anchorDepth + levelOffset))
// u_tile_xform = vec4(scale, scale, -(boundTile.col - anchorTileCol * scale), -(boundTile.row - anchorTileRow * scale))
vec2 tile_uv = v_uv * u_tile_xform.xy + u_tile_xform.zw;
// WebGL2: textureGrad(u_texture0, tile_uv, dFdx(v_footprint) * u_tile_xform.xy, dFdy(v_footprint) * u_tile_xform.xy)
// WebGL1: texture2D(u_texture0, tile_uv)
// Cross-fade (when u_mix < 1.0): mix(sample(u_old0, v_uv * u_old_xform.xy + u_old_xform.zw), color, u_mix)
```

- **Float32 Precision Check**: For `k <= 5`, `scale <= 32` (`5` bits), leaving `19` bits of Float32 mantissa (`1/524,288` of a 256px tile = **`0.0005` texels**).
- **WebGL1 MSAA Seam Check**: Because each sub-tile slice renders triangles belonging strictly to ONE single tile (NO 4-way quadrant branch inside a triangle!), fragment extrapolation under WebGL1 MSAA cannot jump across quadrant branches into a neighboring texture unit!
- **Handling Odd-Level Leaves (`patterns 4..7`) & Planar Mode**:
  - Mid/far odd-level leaves where imagery `z <= anchorDepth + levelOffset + 1` continue using the existing `k = 0` 4-quadrant path (1 draw/patch).
  - If a foreground odd-level leaf (e.g., `L = 21`) requires imagery `z > anchorDepth + levelOffset + 1`, `lod.cpp` permits **one** even-promotion split (`L = 21 -> L = 22`, zero-residual) so all sub-tile-sliced foreground patches are guaranteed even (`patterns 0..3`). Cost: at most `1` level (vs `6–10` levels today!).
  - Planar datasets (`manifest.radius === 0`, `uvPattern = UINT32_MAX`) stay on the existing `k = 0` 4-quadrant path untouched.
- **Eliminates `composeImagery` 2×2 Atlases Completely**: Because `k >= 1` directly binds child tiles without `OffscreenCanvas` 512×512 compositing, `composeImagery()` (`visible_imagery_demand.js:55-96`) — along with its serial `for await` downloads, 1.33 MiB atlas VRAM bloat, and `nestedImageBytes` input deadlock — is **deleted**!

#### True Geometric Error Bound in `lod.cpp` (Post-DEM Stopping Rule)
In `sdk/src/frame/lod.cpp:300-343`:
- **Active DEM nodes (`!terminal_no_data` or `level <= data_level + 1`)**: Keep geometric error evaluation using `patch_dimension` (note: preserving 1 level below `data_level` allows CBDAM's cubic butterfly predictor `(10*center - edge)/32` in `cbdam_hierarchy.cpp:51-74` to smooth steep terrain silhouettes before terminating, and keeps exact B2 `1.25 px` fidelity on real elevation!).
- **Terminal zero-residual nodes (`terminal_no_data && level >= data_level + 1`)**: When `budget.terminal_curvature_only == true`, replace flat triangle-edge error with the **spherical chord sagitta error** `e_sagitta = (edge_len / patch_dimension)^2 / (8 * radius)` projected by `1 / dist`. At `L = 20`, `e_sagitta = 0.45 mm` -> `prio_geo ≈ 0`!
- **`imageryAnchorSpan`**: Set to `0.0` for even patches (only used if an odd leaf needs 1-step promotion to even!).
- **Result at `range = 7.4 km`, `tilt = 78°`**:
  - Terrain patches drop from **`1,980–2,659`** -> **`~200–300`**;
  - Geometry VRAM drops from **`150–160 MiB`** -> **`~10–18 MiB`** (**~90% reduction!**);
  - Draw calls (including sub-tile slices) drop from **`1,980–2,659`** -> **`~320–500`** (**4–6× fewer draw calls!**).

#### Honest Tradeoff Analysis: WebGL1 vs WebGL2 Virtual Texturing

| Criterion | Selected: Dyadic Sub-Tile Indexed Slices (Even `64×64` Patches) | Alternative: WebGL2 `sampler2DArray` + Page Table Indirection | Alternative: Variable-Density Post-DEM Meshes (`8×8` Patches) |
| :--- | :--- | :--- | :--- |
| **WebGL1 + Mini Program Parity** | **100% Identical** (2 texture units, 0 `discard`, standard `drawElements`) | **Breaks WebGL1** (no `sampler2DArray`/`texelFetch`/`textureGrad`; 2D atlas bleeds at tile edges without gutter copies) | Works on WebGL1, **breaks CBDAM crack-free edges** (needs transition index stitches / skirts) |
| **Geometry VRAM (`78°` tilt)** | **`~10–18 MiB`** (`+120 KiB` static IBOs for `k=1..5`, `72 KiB` on Mini `k=1..3`) | `~10–18 MiB` (`+indirection LUT`) | `~25–40 MiB` (still creates 2,000 VBOs & 2,000 Wasm nodes) |
| **Draw Calls (`78°` tilt)** | `~340–510` via mixed-`k` + frustum culling (4–6× better than current 2,600) | `~200–300` (lowest draw calls) | `~2,000` (no draw reduction) |
| **Code & Wasm Complexity** | **~90 LOC JS** (`subtile_index_table.js`) + 15-line shader branch | +600 LOC atlas allocator, mip-level LUT builder, dual WebGL1 fallback path | Invasive C++ `height_storage` + `surface_mesh` rewrite |
| **Verdict** | **Primary v2 Architecture** (cleanest, lightest, zero-duplication dual-path) | Optional v3 WebGL2-only fast path if 4K/ultrawide draw calls ever exceed budget | **Rejected** (violates CBDAM uniform-mesh simplicity) |

---

## 6. Pillar 3 — Non-Blocking Batched Terrain Pipeline & Network/Decode/Cache Overhaul

### 6.1 Non-Blocking Multi-Record Terrain Fetching & Streaming Checkpoints

1. **Raise Record Batch Limit (`2 -> 32`) with Payload-Byte Chunking & Cooperative Yielding**:
   - `adapters/wasm/lightweight/terra.cpp:262`: raise `terra_submit_records` max `count` from `2U` to **`32U`** (ABI `54 -> 55`).
   - `adapters/wasm/lightweight/core_contract.js:36` & `sdk/js/runtime/frame_core.js:34`: raise `exchangeCore` record batch limit from `2` to **`32`** (Worker protocol `8 -> 9`).
   - **Wasm Scratch Transfer Budget (`terra_abi.js:40-41, 149-163`)**: Keep `this.scratchBytes = 16384 + 2 * maximumEncoded` (`159,776 B` for `dim = 64` -> `143,392 B ≈ 140 KiB` payload region, adding **`0 B`** to Mini Program's `36 MiB` Wasm cap!). Inside `TerrainBatchCore.submitRecords(records)`, pack records into consecutive `terra_submit_records(p, chunkCount, p + 2048)` sub-calls such that each chunk satisfies `chunkCount <= 32` AND `chunkPayloadBytes <= this.scratchBytes - 16384` (since any single valid record has `bytes <= maximumEncoded < 143,392 B`, every record fits without ever throwing `'Encoded record batch exceeds transfer credit'`; `0 B` 404 receipts pack up to `32` per call, typical `8 KiB` HTTP 200 records pack `~17` per call, and worst-case `70 KiB` records pack `2` per call), concatenating `statuses` into one return array.
   - **Atomic Step Safety (`<= 2.5 ms`)**: In `TerrainCoreFacade.exchangeSteps()` (`core_facade.js:142`), chunk `core.submitRecords()` into sub-calls of **at most 4 records per `yield`** (matching the existing height-query pattern at `core_facade.js:121-125`). Thus Worker mode submits up to `32` records in ONE `postMessage` round trip (with payload-safe inner Wasm chunking in `core_worker_endpoint.js`/`terra_abi.js`), while Direct mode never exceeds `~0.8 ms` per atomic step!
2. **Out-of-Order `TerrainFetchPool` (Replaces `adapters/browser/terrain_record_reader.js`)**:
   - Dedicated **8-slot** (Desktop; 4 Mobile/Mini) async fetch pool in `TerrainNavigation`, completely independent of imagery requests.
   - `discover()` collects the top `<= 64` missing records from `read_requests` (in priority order) and immediately fills all 8 HTTP slots.
   - As soon as **either** `>= 4` fetches settle OR `12 ms` elapses after the first arrival (micro-coalescing), `TerrainNavigation` submits all arrived records **out-of-order** in ONE `exchangeCore` call **with `topologyChanges > 0` enabled** (removing `terrain_navigation.js:299`'s `loading = {topologyChanges: 0}` freeze!).
   - Newly unlocked child requests immediately refill empty slots in the 8-slot pool without waiting for slower siblings (eliminating head-of-line blocking!).
3. **Optional Bounded `+1` Speculative Lookahead**:
   - In `lod.cpp:1536-1631`, when `budget.allow_speculative_requests == true`, a missing parent at `level` with `priority > 2 * threshold` and `level + 1 < maximum_data_level` (strictly proven `< maximum_data_level`!) may also emit up to `<= 16` visible `level + 1` child keys (`terra_request.flags |= 8` `SPECULATIVE`) so consecutive levels pipeline within the same RTT. Never runs past `maximum_data_level`, so it adds **zero 404s**.
4. **Progressive Streaming Checkpoints in `TerrainNavigation`**:
   - Replace the all-or-nothing `converge()` capture barrier (`terrain_navigation.js:364-401`) with `stream()` checkpoint emission. Capture and publish a `TerrainMeshCut` whenever:
     1. Permanent roots complete (`root === true`), OR
     2. `accumulatedTopologyChanges >= 16` AND `now - lastCaptureMs >= 80`, OR
     3. Local ready work drained (`!state.workPending`) while waiting on network AND `topologyChangedSinceLastCapture`, OR
     4. Full convergence (`converged === true`).
   - **Impact**: Worker exchanges drop from `345–526` -> **`15–35`**; terrain TTFI drops from `5–7 s` -> **`< 300 ms`**.

### 6.2 Network Pools, HTTP Cache, Partitioned Input Budget & Parallel Decode

| Subsystem | Current Bottleneck | v2 Redesign |
| :--- | :--- | :--- |
| **HTTP Concurrency** | Single shared `maximumConcurrentRequests = 6` (`frame_pipeline.js:26`, `lightweight_profile.js:55`) | Split per-role pools in `FramePipeline`: `terrainConcurrentRequests = 8` (4 Mobile/Mini) + `imageryConcurrentRequests = 8` (6 Mobile, 4 Mini). Terrain and imagery execute **100% in parallel**. |
| **HTTP Cache Mode** | Hardcoded `cache: 'no-store'` (`adapters/browser/transport.js:85`) | Default `cache: options.cacheMode || 'default'`, honoring `terrain_service.cpp:471` `Cache-Control: public, max-age=31536000, immutable` and Tianditu cache headers. Manifest uses `'no-cache'` (ETag/304). Offline cold benchmarks may opt into `cacheMode: 'no-store'`. |
| **Input Budget & LRU** | Shared `24 MiB` `maximumInputBytes` wiped by 6 × 3.32 MiB RGBA16 image quotes (`2,628` evictions / `4` hits!) | 1. Add `maximumComponentBits: 8` to `imageLimits` (`image_decode_budget.js:35-39`) for 8-bit imagery profiles (quote drops `3.32 MiB -> ~1.3 MiB`; `inspectEncodedImage` rejects unexpected 16-bit mismatches).<br>2. Partition `24 MiB` Desktop input into **`12 MiB` transient workspace** (network collectors, decode, upload staging, continuation) + **`12 MiB` protected response LRU** (`8 MiB` terrain records + `4 MiB` encoded imagery — transient workspace CANNOT evict cached responses!).<br>3. Add dedicated **`256 KiB` negative-receipt LRU** (`16,384` confirmed `patch_not_found` keys). |
| **Image Decoding** | `createBrowserImageDecoder` capped at `maximumConcurrent = 2` (`adapters/browser/image_decode.js:6`) | Raise Desktop `maximumConcurrentDecodes` to **`6`** (`4` Mobile, `2` Mini) to match 8 parallel imagery HTTP slots without starving the main thread (`createImageBitmap` decodes off-main-thread in Chromium). |
| **B2 Worker Atomic Step (`<= 2.5 ms`)** | `uploadSurfaceBatch` uploads up to `16` mipmapped textures synchronously (`2.8–3.1 ms`); `TerrainScene` synchronous cut rebuilds | 1. Weight-bounded GL upload batch: max **4 mipmapped textures** OR **8 VBOs** per `TaskRunner` atomic step (`< 1.2 ms`).<br>2. Delete heavy synchronous cut-rewrite loops (`cohereImagery`, `closeResidentCut`, `focusCut`).<br>3. Yield inside `TerrainCoreWorkerFacade.receive()` when processing multi-page results. |

---

## 7. Pillar 4 — Horizon Continuity (`HorizonBaseRing`) & Anti-Collapse Policy

### 7.1 `HorizonBaseRing`: Unified Omnidirectional CBDAM Surround

Instead of discarding all offscreen fragments (`viewRestricted = true`) and falling back to 16-triangle L0 roots on tilt, we retain a lightweight, **unified omnidirectional base ring** directly inside `cylindrical_lod_controller` (`sdk/src/frame/lod.cpp`):

- **Mechanism in `lod.cpp:300-343`**:
  - When `budget.base_ring_radius_metres > 0` and `budget.base_ring_threshold > 0` (active on Globe when camera range `<= 150 km`):
  - For any diamond fragment that fails the 6-plane frustum test (`!is_visible(bounds, clip_planes)`), check if its distance `d_target` from the camera's ground point `<= base_ring_radius_metres` (default `min(600 km, max(40 km, 25 * range))`) AND it lies on the front hemisphere (`dot(bounds.center, camera.position) > 0`).
  - If inside the ring, compute a coarse radial priority:
    `prio_ring = sqrt(ring_area(bounds)) / (patch_dimension * max(d_target, range))`
    scaled by `terrain_threshold / base_ring_threshold` (with `base_ring_threshold ≈ 0.015`, ~12× coarser than foreground frustum!), capped at `level <= min(18, maximum_data_level)`.
  - Mark `terra_draw.flags |= 4` (`BASE_RING`).
- **`TerrainScene` & `TerrainMeshCut` Integration**:
  - Keep both `visible` AND `isBaseRing` draws inside `TerrainMeshCut` (dropping only distant/back-hemisphere offscreen draws).
  - **Delete `rootDepthPrefix`** (`frame_surfaces.js:1021-1038`, `render_hal.js:512, 579, 584`)! Because the Horizon Base Ring is part of the **single watertight CBDAM 4-8 DAG**, there are **zero seams**, **zero overlapping meshes**, and **zero mid-batch depth-buffer clears**!
- **Exact Memory Budget of `HorizonBaseRing`** (at Taian `range = 7.4 km`, `base_ring_radius = 185 km`):
  - Inner ring (`0–25 km`, `L16–L18`): ~12–16 fragments
  - Mid ring (`25–80 km`, `L12–L15`): ~24–36 fragments
  - Outer ring (`80–185 km`, `L8–L11`): ~28–44 fragments
  - **Total offscreen ring geometry**: **~64–96 fragments × 34.3 KiB = `2.2–3.3 MiB`** (hard ceiling capped at `150` ring fragments = **`5.1 MiB`**!).
  - **Ring Imagery Warming**: During idle slots (`priority = -10`, strictly after all visible frustum tiles settle), `ImageryResidencyPool` lazily warms the ~12–20 coarse regional tiles (`L8–L11`, **`~4–7 MiB`**) covering the ring.
  - **Total VRAM Footprint**: **`~6–12 MiB`** — permanently eliminating the 71.4% L0 blank horizon!
- **Continuous Drag Streaming (Zero Preview Abortion)**:
  - During right-drag tilt or wheel zoom, `LightweightViewerRuntime` updates the target camera pose continuously without cancelling `TerrainNavigation`'s active streaming cycle every 70 ms (`lightweight_viewer.js:250-324`). `TerrainNavigation` re-evaluates priorities cleanly at each `80–120 ms` checkpoint boundary, keeping in-frustum fetches alive and publishing progressive updates DURING the drag.

### 7.2 Anti-Collapse Policy: Progressive-During-Motion + Coherent-At-Rest

We delete `closeResidentCut`, `localGapCut`, `focusCut`, `nextImageryWave`, and `overviewCamera`, replacing them with ONE clean, deterministic **two-phase `ImageryDemandPlanner` + `TileBindingResolver` policy**:

1. **Phase A — Settled Target Cut Computation (`ImageryDemandPlanner`, pure function ~150 LOC)**:
   - Given the current `TerrainMeshCut` visible draws and camera projection (using analytic `projectedTexelBound` per geographic cell, or async WebGL2 feedback when `tilt > 30°` and stationary), aggregate maximum `rootError` per geographic dyadic cell.
   - **Uniform-level check**: Compute `L_uniform = max(demandLevel)` across visible cells. If `L_uniform` fits within `tileBudget` (`<= maximumTiles`) and `maximumTextureBytes`, the settled target cut is **uniform `L_uniform`** (guarantees `131 km Taian` settles to **100% uniform L10, 0 overlaps, 14 MiB**, matching `SDK_LIGHTWEIGHT_GEOGRAPHIC_IMAGERY_COHERENCE.md`!).
   - **Adaptive multi-scale spatial cut**: Otherwise (e.g., `78°` oblique tilt spanning `L10` horizon to `L15` foreground), run a single top-down max-error frontier priority queue splitting whole parent cells into all visible children until `error <= targetPixelError` or budget/source ceiling is reached. Result: a guaranteed **overlap-free spatial cut** (`overlaps === 0`).
2. **Phase B — Progressive Execution (`ImageryResidencyPool` + `TileBindingResolver`)**:
   - **Wave 0 (Coarse Gap-Fill)**: For any target cell whose current resident level in `ImageryResidencyPool` is `<= target.level - 3` (e.g., L0 or L3 gap), enqueue ONE coarse ancestor at `max(1, target.level - 2)` with highest priority (`priority = +1000`). Typically 4–12 tiles -> completes in **150–300 ms** without touching any already-sharp L15/L16 foreground tile!
   - **Wave 1 (Target Tiles, Error × Center Priority)**: Enqueue all missing target cells sorted by `projectedError * centerWeight`. Every tile that finishes uploading immediately triggers `TileBindingResolver` for its overlapping draws (`150 ms` cross-fade), advancing visual clarity every `50–150 ms`!
   - **Monotonic Clarity Invariant**: While streaming (`!allTargetTilesResident`), `TileBindingResolver` NEVER replaces a resident finer tile with a coarser ancestor. Thus startup L3 residue can **never** collapse L15/L16 foreground!
   - **Coherent Lock at Rest**: The instant the final target tile becomes resident (`allTargetTilesResident === true` and `!interactionActive`), `TileBindingResolver` binds every visible sub-tile to its exact settled target cell (`auditCoherence()` confirms `overlaps === 0`, `coherent === true`), and `sceneState.ready` transitions to `true`!

---

## 8. Pillar 5 — De-bloating, Deletion Map & Memory/Bundle Rebalancing

### 8.1 Exact Code Deletion & Simplification Map

Measured baseline from `scripts/sdk_modules.js` `moduleGraph(root, browser)` on Dec 10: **76 modules, 769,352 B (751.3 KiB) raw JS (15,366 LOC)** -> **607,785 B (593.5 KiB)** stripped browser JS + **80,898 B (79.0 KiB)** worker JS + **122,209 B (119.3 KiB)** Wasm = **810,892 B (791.9 KiB)**. All `KiB` figures below use strict binary kibibytes (`bytes / 1024`).

| File | Current LOC / Raw KiB | Exact Deleted / Replaced Mechanisms | Target LOC / Raw KiB | Net Delta |
| :--- | ---: | :--- | ---: | ---: |
| `sdk/js/terrain/terrain_scene.js` | 1,743 / 100.7 KiB | Delete `overviewCamera` (`319-334`), `primeLandingTexture` (`339-373`), `prepareLandingPicture`/`drawLandingPicture` (`382-437`), `canSubmitResidentCut` (`438-448`), `indexResidentImagery` (`75-99`), `firstDetailTiles` (`996-1041`), `imageryHandoff` (`1045-1058`), `focusCut` (`1059-1183`), `localGapCut` (`1187-1250`), `finishImageryPreview` (`1251-1296`), `returning`/`retainedOrbit` (`1374-1403`), `nextImageryWave` (`1454-1501`), `bindingsByCapture`/`planCache`. | ~520 / ~29.0 KiB | **-1,223 LOC (-71.7 KiB)** |
| `sdk/js/runtime/frame_surfaces.js` | 1,273 / 72.2 KiB | Delete `flightCut`/`zoomCover`/`orbitCuts` (`75-88, 125-126, 156-159, 452-468, 517-523, 999-1007, 1086-1113`), `primeTexture`/`admitWarmTexture` (`147-152, 317-337`), `surfaceBridge`/`rootBridges` (`469-473, 524-530`), `restingGeneration` (`408-429, 1069-1075`), `evictionTimer` (`540-542, 568-575`), `landingPicture` (`1018-1023`), `rootDepthPrefix` (`1021-1038`), coupled texture staging. | ~550 / ~31.0 KiB | **-723 LOC (-41.2 KiB)** |
| `sdk/js/terrain/coherent_imagery.js` | 310 / 13.2 KiB | **Delete entire file** (`closeResidentCut`, `uniformCut`, `adaptiveCut`, `cohereImagery` spec mutator). Replaced by pure `sdk/js/imagery/imagery_planner.js` (~150 LOC). | 0 / 0.0 KiB | **-310 LOC (-13.2 KiB)** |
| `sdk/js/runtime/lightweight_viewer.js` | 774 / 44.5 KiB | Delete periodic abort-restart `wheelTerrainPreview`/`orbitPreview` timers (`200-327`), `updateFlightLanding`/`clearFlightLanding` FBO plumbing (`328-394`, replacing flyTo prefetch with 10-line `ImageryResidencyPool` hint). | ~500 / ~29.0 KiB | **-274 LOC (-15.5 KiB)** |
| `adapters/webgl/render_hal.js` | 692 / 38.1 KiB | Delete `landingTarget`/`initializeLandingTarget`/`releaseLandingTarget`/`drawLandingChunk`/`blitFramebuffer` (`404-456, 517-528`), `rootDepthPrefix` (`512, 579, 584`). Add 2-sampler sub-tile fast path (~35 LOC). | ~480 / ~27.0 KiB | **-212 LOC (-11.1 KiB)** |
| `adapters/webgl/visible_imagery_demand.js` | 322 / 15.7 KiB | Delete `composeImagery` serial 2×2 `OffscreenCanvas` atlas (`50-96`) and `retainedSpec` orbit re-matching (`112-138`). | ~160 / ~8.0 KiB | **-162 LOC (-7.7 KiB)** |
| `adapters/browser/fenced_validation.js` | 204 / 9.4 KiB | Remove `landingPreparation`/`interruptedIdle`/`blendEnd` special-case state machine; keep clean draw-sync validation. | ~90 / ~4.5 KiB | **-114 LOC (-4.9 KiB)** |
| `adapters/browser/resident_imagery.js` | 76 / 3.5 KiB | **Delete entire file** (subsumed by `O(1)` `ImageryResidencyPool.residentByLevel`). | 0 / 0.0 KiB | **-76 LOC (-3.5 KiB)** |
| `adapters/webgl/resident_imagery_demand.js` | 73 / 3.3 KiB | Simplify & inline demand cache key into `visible_imagery_demand.js` (or keep ~35 LOC). | ~35 / ~1.8 KiB | **-38 LOC (-1.5 KiB)** |
| `adapters/browser/terrain_record_reader.js` | 38 / 1.4 KiB | **Delete entire file** (replaced by non-blocking `TerrainFetchPool`). | 0 / 0.0 KiB | **-38 LOC (-1.4 KiB)** |
| `sdk/js/camera/orbit_coverage.js` | 21 / 0.8 KiB | **Delete entire file** (only used by deleted `orbitCuts`). | 0 / 0.0 KiB | **-21 LOC (-0.8 KiB)** |
| **New Modular Streaming Files** | 0 / 0.0 KiB | Add `sdk/js/imagery/imagery_residency_pool.js` (~260 LOC), `sdk/js/imagery/tile_binding_resolver.js` (~180 LOC), `sdk/js/imagery/imagery_planner.js` (~150 LOC), `sdk/js/terrain/subtile_index_table.js` (~90 LOC). | +680 / +33.5 KiB | **+680 LOC (+33.5 KiB)** |
| **NET DELTA (Web Browser JS)** | **15,366 LOC / 751.3 KiB raw** | **593.5 KiB stripped** | **~12,855 LOC / ~612.3 KiB raw (~465–495 KiB comment-stripped)** | **-2,511 LOC (-139.0 KiB raw)** |

### 8.2 Projected Bundle & Memory Budget Rebalancing

| Metric | Dec 10 Baseline | v2 Refactored Target | Hard Release Gate |
| :--- | ---: | ---: | ---: |
| `terra_browser_bundle.js` | 607,785 B (593.5 KiB) | **~460–495 KiB** | — |
| `terra_worker.js` | 80,898 B (79.0 KiB) | **~76–78 KiB** | — |
| `terra_sdk.wasm` | 122,209 B (119.3 KiB) | **~124–128 KiB** (`24` exports, `< 25`) | `<= 150 KiB` / `< 25` exports |
| **Web 3-Piece Total** | **810,892 B (791.9 KiB)** | **`~610–650 KiB`** (comment-strip only, no fragile operator-joining hack!) | **`<= 800 KiB`** (`819,200 B`) |
| Desktop Geometry GPU Cap | 160 MiB (peak ~155 MiB) | **64 MiB** (peak ~15–28 MiB + `120 KiB` static IBOs) | Bounded |
| Desktop Texture GPU Cap | 192 MiB (peak 192 MiB) | **144 MiB** (peak ~65–115 MiB) | Bounded |
| Desktop Shared Surface GPU | 320 MiB (+32 MiB feedback = 352 MiB) | **200 MiB** (+24 MiB optional feedback = **224 MiB**) | **`<= 256 MiB`** |
| Desktop Input/Cache Split | 24 MiB mixed (2,628 evictions / 4 hits) | **12 MiB workspace + 12 MiB protected LRU + 256 KiB 404 cache** | `> 75%` warm hit rate |
| Mini Program / Mobile Profiles | Mini `96 MiB` total (`42 MiB` GPU: `12` geom / `36` tex, `36` Wasm) / Mobile `200 MiB` total (`108 MiB` GPU: `24` geom / `96` tex, `64` Wasm) | **Unchanged ceilings** (`mini` JS shrinks ~60 KiB below `350 KiB` cap; dyadic `k <= 3` static IBOs add `72 KiB` GPU, Desktop/Mobile `k <= 5` add `120 KiB` GPU) | `<= 350 KiB` Mini pkg |

---

## 9. Pillar 6 — Exact Interface, ABI & Protocol Delta

### 9.1 C++ Core (`sdk/include/terra/frame/lod.hpp`, `sdk/src/frame/lod.cpp`, `terrain_model.cpp`)
- `lod_update_budget`: add additive defaulted fields (zero impact on existing Native C++ tests):
  ```cpp
  double base_ring_radius_metres = 0.0;   // 0 disables omnidirectional ring
  float base_ring_threshold = 0.0F;       // Coarse radial error threshold for ring
  bool terminal_curvature_only = false;   // Use spherical sagitta error on terminal no-data nodes
  bool allow_speculative_requests = false;// Emit <=16 +1-level lookahead requests below max_data_level
  ```
- `cylindrical_lod_controller`: add `bool set_node_terminal(const lod_detail_key& key, bool terminal)` invoked from `terrain_model::implementation::changed()` whenever `storage` marks a node `terminal()`.
- `lod_patch`: add `bool base_ring = false; bool terminal_no_data = false;` populated during `priority()` evaluation.

### 9.2 Wasm C ABI (`adapters/wasm/lightweight/terra.h`, `terra.cpp`, `terra_abi.js`) — ABI `54 -> 55`
- **Export count**: Unchanged at **`24`** (`terra_*` in `adapters/wasm/lightweight/CMakeLists.txt:33`, right at the `< 25` gate in `scripts/stage_lightweight_sdk.js:70` with zero headroom — ABI 55 adds `0` exports).
- **`TERRA_BATCH_ABI_VERSION`**: `54U -> 55U`.
- **`terra_submit_records`**: Raise `count` limit `2U -> 32U` (`terra.cpp:262`). In `adapters/wasm/lightweight/terra_abi.js:40-41, 149-163`, keep `this.scratchBytes = 16384 + 2 * maximumEncoded` (`159,776 B`, `0 B` Wasm memory increase on Mini Program's `36 MiB` cap), move the output `statuses` pointer from `p + 128` to **`p + 2048`** (`32 × 36 B = 1,152 B` for `terra_record[]` + `128 B` for `statuses[]`, safely below `payload = p + 16384`), AND loop inside `submitRecords(records)` chunking consecutive records so each `terra_submit_records` call obeys `chunkCount <= 32` AND `chunkPayloadBytes <= this.scratchBytes - 16384` (`143,392 B`), concatenating all per-chunk status arrays so batches of `8–32` HTTP 200 records never hit `'Encoded record batch exceeds transfer credit'`.
- **`terra_budget`** (`72 B -> 88 B`, update `static_assert` in `terra.cpp:426` & `terra_abi.js`):
  ```c
  typedef struct terra_budget {
    uint32_t height_operations, input_changes, priority_updates, topology_changes;
    uint32_t request_frontier, maximum_nodes, mesh_bytes, maximum_splits;
    uint32_t coarsening_only, flags; /* bit0: terminal_curvature_only, bit1: allow_speculative_requests */
    double threshold, maximum_milliseconds;
    uint32_t maximum_imagery_anchor_depth, padding;
    double imagery_anchor_span;
    double base_ring_radius_metres;
    float base_ring_threshold;
    uint32_t reserved2;
  } terra_budget;
  ```
- **`terra_draw.flags`** (struct size unchanged `104 B`): keep `1=valid, 2=visible`; add `4=base_ring, 8=terminal_no_data`.
- **`terra_request.flags`** (struct size unchanged `32 B`): keep `1=input_present, 2=ready, 4=failed`; add `8=speculative`.

### 9.3 Worker Protocol (`adapters/wasm/lightweight/core_contract.js`) — Protocol `8 -> 9`
- `WORKER_PROTOCOL = 9`, `MAXIMUM_BATCH = 8` (up from `4`).
- `exchangeRequest()` accepts `records.length <= 32` (up from `2`) and forwards `budget.baseRingRadiusMeters`, `budget.baseRingThreshold`, `budget.terminalCurvatureOnly`, `budget.allowSpeculativeRequests`.
- `TerrainCoreFacade.exchangeSteps()` chunks `core.submitRecords()` at `<= 4` records per `yield` so Direct mode maintains `<= 2.5 ms` atomic steps.

### 9.4 Terrain Service HTTP v1.1 (Additive, Optional — `terra-sdk/services/terrain/`)
- Manifest adds optional `availability`:
  ```json
  "availability": {
    "prefix_closed": true,
    "max_data_level": 20,
    "grid_depth": 4,
    "grid_base64": "..."
  }
  ```
- Detail `404` on `--prefix-closed` repositories returns `X-Terra-No-Descendants: 1`, `Cache-Control: public, max-age=31536000, immutable`, and `"error": { "code": "patch_not_found", "message": "...", "descendants": "none" }`.
- **100% backwards-compatible**: unmodified v1 servers (including current `49.233.185.96`) work cleanly via Tier 2/Tier 3 without requiring immediate remote deployment.

### 9.5 Public `TerraViewer` JS API (`sdk/js/api/viewer_api.js`, `terra_viewer.d.ts`) — Zero Breaking Changes
- All existing public methods, events, `getStatus()`, and `getSceneState()` (`terra.scene-state.v1`, including `imagery.coherence`) remain 100% backwards-compatible.
- Additive optional `TerraViewer.create(options)` fields:
  - `terrainDataMaxLevel?: number` (explicit host dataset ceiling for unmodified v1 servers)
  - `cacheMode?: 'default' | 'no-store'` (default `'default'`)
- Additive `diagnostics.snapshot()` telemetry (for UX benchmark & Demo HUD):
  - `resources.imageryPool`: `{ residentTiles, pinnedRootTiles, loadingTiles, textureBytes, hits, evictions, minLevel, maxLevel }`
  - `resources.terrainCache`: `{ responseCacheBytes, workspaceBytes, negativeEntries, negativeHits }`
  - `navigation`: `{ checkpointsPublished, terrainHttp200, terrainHttp404, baseRingDraws }`

---

## 10. Risk Register & Verification Mapping

| Risk | Likelihood | Impact | Mitigation | Verification Gate |
| :--- | :--- | :--- | :--- | :--- |
| **Sub-tile UV seam / mip bleeding at `k=1..5`** | Medium | High | Exact integer-aligned `64×64` sub-grid (zero clipped triangles), continuous `dFdx(v_footprint)` in WebGL2, single-tile draw per slice eliminating WebGL1 MSAA cross-branching | WebGL1 + WebGL2 GPU pixel oracle (`panQualityOracle` strictly when `!hal.validating`), sub-tile unit tests |
| **Premature texture eviction while GPU still reading handle** | Low | Critical | Strict 3-step unbind-before-retire protocol (`delete residentByLevel` -> dirty-resolve draws -> `renderHAL.retire` with `fenceSync`); `lastUsedFrame < currentFrame` guard | `frame_surface_pipeline_test`, pressure cases (`interaction-taian-pressure`), `render_hal_test` |
| **131 km Taian radiometric mosaic reappearing at rest** | Medium | High | Phase A uniform-level solver locks settled target to uniform L10 when within budget; `auditCoherence()` enforces `overlaps === 0` before `sceneState.ready === true` | Existing `interaction-coherent-{direct,worker}` + `ux-zoom-deep` |
| **Unmodified v1 server (`49.233.185.96`) still firing L21+ 404s** | Medium | Medium | Sub-tile decoupling eliminates L25–L30 subdivision even without server updates; `terrainDataMaxLevel` option + `16K` negative cache eliminate repeat 404s; Tier 1 v1.1 service ready when remote deploy is authorized | `ux-zoom-deep` + `ux-tilt-horizon` offline & bounded `--live-18766` |
| **B2 Worker atomic step regression (`> 2.5 ms`)** | Medium | High | Weight-capped GL upload batch (`<= 4` mipmapped textures / `<= 8` VBOs per step); chunked `submitRecords` (`<= 4`/yield); deletion of synchronous full-cut rewrites | `verify_lightweight_surface.sh` B2 Direct + Worker (`max atomic <= 2.5 ms`) |
| **Memory or handle leak on `destroy()` / context loss** | Low | High | `ImageryResidencyPool` and `TerrainMeshCut` own zero external handles outside `FramePipeline` ledger; context-lost clears `residentByLevel` & epoch-isolates handles | Existing 38 product cases + `destroy()` zero-receipt gate + `upstreamSockets: []` |
