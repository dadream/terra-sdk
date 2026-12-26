# Terra SDK architecture

Start with [the public SDK overview](public/ARCHITECTURE.md) for application
integration. This document maps that runtime to its source and test boundaries.
The [reference architecture](archive/WEB_REFERENCE_ARCHITECTURE.md) describes
the archived Web implementation used for regression comparisons.

## Repository and dependency boundaries

| Layer | Entry points and responsibilities |
| --- | --- |
| C++14 terrain core | `sdk/cmake/LightweightSources.cmake` selects the shared decoding, geometry and selection code from `sdk/src` |
| Batch interface | `adapters/wasm/lightweight` provides ABI 55. `sdk/lightweight` installs an independent C interface and C++14 lifetime wrapper as `Terra::lightweight` |
| Portable JavaScript | `sdk/js/api`, `runtime`, `terrain` and `imagery` coordinate state, scheduling, coverage, query and cancellation |
| Execution | Browser Direct and Worker share the same Wasm. The lightweight Worker protocol is 9. An incompatible protocol or ABI fails initialization |
| Rendering | `adapters/webgl` owns GPU data, draw submission, precision feedback and display picking |
| Hosts | Browser and Mini Program adapters provide canvas, transport, input, decoding and task scheduling. `apps/site` and `apps/miniprogram` consume the SDK |
| Other monorepo targets | The original C ABI 49, update API 3, terrain service, repository builders, SL, Ratman, viewer and nav3d remain separately tested |

The [standalone source inventory](../scripts/lightweight_sources.js) combines
the CMake source list with the reachable JS graph and necessary build files.
`scripts/sdk_modules.js` enforces the module boundary. The Worker has no UI or
rendering host. Only the [reference tests](../tests/reference/README.md) use
the earlier coordinator, partitioning and measurement modules. Keep the two
native ABIs in separate link targets because their exported symbols overlap.

## From camera input to display

1. The host passes a viewport and user intent to `TerraViewer`. The viewer
   coordinates the frame scheduler, camera, scene and renderer.
2. `FramePipeline` budgets work and resources. `TerrainScene` tracks the
   current cut, data availability, geometry and imagery demand. Camera intent
   can advance while the renderer retains existing coverage.
3. `ImageryResidencyPool` tracks loaded resources. `TileBindingResolver`
   selects the resources available for drawing, including same-source parents.
   A new source takes over with its own attribution once it can cover the view.
4. Display picking uses the last presented camera, viewport and geometry.
   Terrain sampling and asynchronous queries have their own availability
   semantics. See [public API](public/API_REFERENCE.md).
5. On cancellation, context loss or teardown, stale work cannot publish.
   Close the viewer and wait for owned requests, workers and GPU resources to
   drain. Verify test process cleanup separately.

## Data and projections

Existing CBDAM repositories keep their original serialization. Globe terrain
uses a 4×2 geodetic root grid. Planar data uses local coordinates. The explicit
Globe option `terrain: false` supplies constant zero heights locally. It never
acts as a recovery path for a failing terrain service.

Source addressing is independent of the terrain cut. Geodetic imagery retains
its aligned path. EPSG:3857 uses projected row intersections, local shader
coordinates and a separate polar fill. A source image may cover many terrain
patches and one terrain patch can span several image rows. See
[data and imagery](public/DATA_AND_IMAGERY.md) for supported templates,
level offsets and availability signals. Provider configuration and private
workstation routing stay outside the SDK.

## Build and validation boundaries

The root CMake graph owns the monorepo targets. C++14 is required and compiler
extensions are disabled. Preserve the desktop oracle and the `terrain.data`,
`terrain.root`, `terrain.xml` and `victms.xml` contracts. See the
[release guide](SDK_RELEASE.md), [local storage](WORKSTATION_TEST_STORAGE.md)
and [candidate acceptance procedure](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_BASELINE.md).
Functional coverage, terminal precision, interaction latency and real-device
acceptance require separate evidence.
