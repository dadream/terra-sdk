# Terra SDK Architecture

## Current Layers

```text
viewer / nav3d / builders / Apache modules
                    |
             vic_ratman and VFS
                    |
      CBDAM base / CBDAM Geo / Geo libraries
                    |
          VIC base libraries and SL
```

SL is the shared C++ foundation. VIC base contains math, XML, image, IO,
OpenGL, MPI, and persistence support. Geo, VFS, and CBDAM form the domain
layer. Viewer is the algorithm regression client; nav3d is the product
integration client. Builders produce terrain/texture repositories, and Apache
modules expose them remotely.

## Supported CMake Targets

- Foundation: `sl`, `vic_base_*`.
- Domain: `vic_core_vfs`, `vic_core_geo_*`, `vic_core_cbdam_*`.
- Product framework: `vic_core_ratman`.
- Applications: `vic_app_cbdam_viewer`, `vic_app_ratman_nav3d`.
- Tools: `vic_app_cbdam_mpi_builder`,
  `vic_app_geo_raster_quadtree_builder`.
- Service: `vic_service_mod_victms`.

## Desired Dependency Direction

```text
Qt viewer/nav3d ------> desktop OpenGL adapter
mini-program ---------> WebGL/Wasm adapter
builders/services ----> storage and network adapters
                                |
                         Terra public SDK
                                |
                    platform-neutral core -> SL
```

The core must eventually build without Qt, OpenGL, CURL, MPI, Berkeley DB, or
Apache. Adapters depend inward; core code never depends outward.

## Evolution Boundaries

1. Freeze current behavior with headless tests and viewer/nav3d baselines.
2. Split CBDAM algorithm, repository/IO, scheduling, and rendering concerns.
3. Move camera, LOD/refinement, patch/tile selection, and format parsing into a
   platform-neutral target.
4. Define backend-neutral frame data before adding WebAssembly/WebGL.
5. Export versioned `Terra::*` targets only after public headers and dependency
   boundaries have consumer tests.

`terrain.data`, `terrain.root`, `terrain.xml`, and `victms.xml` are
compatibility contracts. Their builders, readers, viewer baseline, and service
checks remain green through every extraction.

## Web SDK imagery boundary (2026-10-10)

The platform-neutral `Terra::core` owns the CBDAM texture spatial model in
`terra/imagery/model.hpp`: eight 90-degree globe roots (4x2, north-first), or one
planar root. `terrain_anchor` fixes the relationship between a CBDAM diamond
fragment and an internal texture node. Terrain mesh creation does not receive
external source descriptors or choose WMTS tiles.

`Terra::frame` schedules internal nodes with persistent, bounded refinement and
coarsening. `terra/imagery/adapter.hpp` describes external matrix identifiers,
resource identity and UV bindings without network dependencies. The Web adapter
implements geodetic TMS and WMTS request construction, row orientation, shared
coarse resources and source switching. Only aligned geographic grids are admitted;
Web Mercator and arbitrary reprojection are outside this implementation.

The Web GPU resource cache is scoped to one source generation. Multiple internal
roots can refer to one decoded/GPU image; changing sources retires that generation
without changing terrain anchors. Mesh publication and imagery demand remain
independent; presented terrain receives its acknowledgement after GPU submission.

The desktop viewer/nav3d remains the unchanged regression reference. This change
adopts its spatial topology and deterministic diamond correspondence in the SDK;
it does not migrate the desktop runtime onto the new Web scheduler. CBDAM data
formats and the deployed upstream data services remain unchanged. ABI 4 replaces
the development SDK interface directly, without old-interface compatibility.

The frame scheduler receives an opaque physical resource key from the imagery
adapter. Refinement and coarsening account for deduplicated images, while nodes
and geometry remain in the internal eight-root model. Requests target the useful
cut plus resident/required coverage; skipped internal levels are not download
dependencies. Visible siblings sharing an immediate source parent become
presentable together after GPU upload and geometry partition admission.

Perspective error is evaluated on the visible triangle clipped to each texture
cell. Adaptive region compaction requires a bounded density spread and no added
UV area. Large view changes retire obsolete projection work, retaining immutable
geometry and source images. Bounded Worker continuations transfer measurement
deltas, with exact measurements cached for up to three views and 32,768 regions.
The renderer admits safe coarsening per visible cell and preserves the existing
submitted-surface, texture pinning and fade handover. See the ABI and verification
details in [WASM_SDK_V1.md](miniprogram/WASM_SDK_V1.md).

## SDK runtime ownership and upgrade work (2026-10-10)

The active SDK JavaScript sources live in `sdk/js/`, grouped into portable
`api`, `core`, `camera`, `diagnostics`, `imagery`, `interaction`, `math`, `runtime`,
and `terrain` modules.
These modules may depend only on other portable SDK modules. The public facade
accepts a runtime factory; `adapters/webgl/terra_viewer.js` composes the default
Wasm/WebGL runtime. Platform integration belongs to `adapters/wasm/`,
`adapters/webgl/`, and `adapters/miniprogram/`. The Wasm ABI reader is independent
of the UI runtime. A Worker bundle contains only its transitive computation and
data dependencies, never a renderer or viewer.

`apps/site/` and `apps/miniprogram/` consume the SDK. Mini Program pages use the
generated `apps/miniprogram/vendor/terra/` distribution, staged with
`node scripts/stage_sdk_js.js apps/miniprogram/vendor/terra`. App-specific probes
remain application code. `scripts/sdk_modules.js` resolves one module graph for
browser bundles, independent Worker bundles and the portable release package;
there are no hand-maintained duplicate lists of runtime implementation files.
`tests/js/sdk_structure_test.js` checks inward dependencies and loads the release
layout outside this repository. Existing JavaScript SDK behavior tests now live
in `tests/js/`; Mini Program page/platform tests remain in `tests/miniprogram/`.

Directory extraction is the first step of the runtime upgrade, not completion
of the product plan. The next increment implements `sdk/js/runtime/frame_coordinator.js`:
one host display callback processes camera animation, input, submission and state
notification in that order. Repeated model wake-ups are coalesced by key into a
separate task after the frame. Pause/destroy cancel owned callbacks; finite I/O
retry and batching timers still belong to their resource owners. The existing
geometry/texture presentation and receipt rules remain unchanged.

`sdk/js/diagnostics/timing.js` retains 240 samples per series. State snapshots
refresh recent P50/P95/P99 at most four times a second; explicit
`viewer.diagnostics.snapshot()` returns exact current-window summaries and
`viewer.diagnostics.reset()` starts a new observation. Camera-to-submit latency
starts when a camera revision enters the runtime; input callback queue latency
is recorded separately. Frame CPU/submission time includes synchronous GL calls,
not asynchronous GPU execution time. Full-update/LOD timings can include waiting
for the Worker and must not be interpreted as main-thread CPU time. Continuous
frame intervals exclude idle gaps and retain stalls above 250ms.

The manual Web demo's debug controls replay fixed regional-flight, oblique-orbit
and zoom/roam trajectories and export bounded JSON evidence. The same public-API
driver runs in the Web gate without manual renderer calls or planner mutations.
These checks establish replay and coverage evidence; software-browser frame times
are not hardware performance acceptance. The oblique case still uses the current
orbit camera and does not prove pedestrian-height hiking support.

The 2026-10-10 frame-coordinator increment passed the full baseline and release
gates, including 121 Web assertions and 26 current-view coarse snapshots during
rapid zoom. A bounded eight-second replay on the local Tianditu demo produced
72 samples with no reported blank/missing coverage. It also recorded 332 camera
previews but zero completed full updates; every sample remained `refining`.
Thus coverage acceptance does not establish detail convergence during motion.
Persistent work and publication under changing camera revisions remain the next
runtime priority. Generated evidence is in
`viewer_verify_output/frame_coordinator/`; it is not a hardware performance claim.

The following work remains required:

1. P0: extend the public-API trajectories with pedestrian-height hiking after
   camera support, network profiles, queue age, GPU timing where available,
   reprojected temporal image continuity and hardware/long-run acceptance.
   Frame phases, input queue latency and bounded percentile telemetry now exist.
2. P1: build on the shared frame coordinator with explicit desired/prepared/presented state, local
   replacement transactions and a resource budget ledger spanning CPU, decoded
   images, GPU objects and transition reservations. Preserve coverage and retain
   resources until submission receipts permit release.
3. P2: persistent priority advancement under changing views, hierarchical local
   projection bounds, bounded active measurement storage and transferable deltas;
   checkpoints inside expensive work and backpressure across fetch/decode/upload.
4. P3: bounded flight-path prefetch, actual target elevation and near-ground
   camera semantics, independent terrain queries with confidence, stable clipping
   and precision, image filtering and verified terrain/imagery transitions.
5. P4: public API and error/quality contracts, scenario-driven demo acceptance,
   package documentation and real-device continuous-navigation/long-run gates.

CBDAM, the eight-root internal imagery model, deterministic terrain anchors,
source adapters, data formats and desktop regression oracles remain the basis.
Development interfaces are replaced directly; no legacy compatibility branch is
introduced. No cloud data/service deployment is required during local development.
