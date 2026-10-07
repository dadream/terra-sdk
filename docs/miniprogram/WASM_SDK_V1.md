# Terra WebAssembly SDK v1

## Purpose

The v1 package exposes the platform-neutral Terra core, CBDAM decoder, camera,
LOD selection, and common patch topology to a WeChat Mini Program. It does not
contain Qt, OpenGL, VIC VFS, Berkeley DB, HTTP, Promise, image decode, DOM, or
browser-generated Emscripten glue.

TypeScript owns manifest JSON/schema/SRS validation, request scheduling,
retries, cancellation, cache, credentials, and imagery. It maps validated
numeric manifest fields into the C ABI. Wasm validates those values again,
selects patches, decodes terrain records, and emits deterministic frame data.

## Build And Verify

Run from the repository root in WSL:

```bash
bash scripts/build_wasm.sh
bash scripts/verify_miniprogram_wasm.sh
```

The build uses `docker/Dockerfile.wasm`, Emscripten 3.1.5, and
`adapters/wasm/CMakePresets.json`. The verifier builds both native and Wasm
implementations, compares reports byte for byte, performs two clean Wasm builds
and compares SHA-256, tests the Mini Program loader, rejects compiler warnings,
and enforces a default 1 MiB Wasm limit. It also runs the Mini Program globe
protocol, WebGL resource, and runtime failure-recovery tests before staging
these facade files.

The generated package is:

```text
workspace_old/package/miniprogram/
  include/terra/c_api/terra.h
  utils/terra_wasm.js
  utils/terra_globe_common.js
  utils/terra_imagery_profiles.js
  utils/terra_webgl_renderer.js
  utils/terra_globe_runtime.js
  wasm/terra_sdk.wasm
  wasm/terra_sdk_wasm_manifest.json
```

Generated binaries and reports remain outside Git. To rebuild the Docker image,
set `TERRA_SDK_WASM_REBUILD=1`. `TERRA_SDK_WASM_BASE_IMAGE` may select an
explicit registry image; the default uses the Docker daemon's configured
registry and a pinned Ubuntu digest.

## ABI Contract

The installed target is `Terra::c_api`; the C-compatible header is
`terra/c_api/terra.h`. ABI v1 uses opaque `terra_context` handles, fixed-width
integers, versioned structures with `struct_size`, explicit status values, and
caller-owned buffers. No exception crosses the ABI.

Typical call order:

```text
terra_create
terra_load_manifest
terra_set_viewport / terra_set_globe_target / terra_set_camera
terra_update
terra_get_requests / terra_get_frame / terra_get_frame_patches
terra_get_index_buffer / terra_get_draw_ranges
terra_submit_record / terra_fail_record / terra_retry_record
terra_get_stats / terra_get_last_error
terra_destroy
```

`terra_get_*` list functions first return the required element count when called
with a null/zero-capacity buffer. `terra_alloc` and `terra_free` are provided for
copying typed data through Wasm memory. Structure-size query functions let host
code reject an incompatible layout before writing fields.

`terra_set_globe_target` sets the cylindrical surface point under the camera in
longitude/latitude degrees. It is separate from `terra_set_camera`: target
coordinates move across the globe, while camera yaw and tilt change local
heading and pitch around that point. The default target is `(0, 0)`, preserving
the original ABI v1 camera behavior for hosts that do not call the new function.

`terra_submit_record` accepts exact terrain-service record bytes with an
explicit root/detail kind and validates a current or recently issued request
before decoding. A bounded history of 1,024 distinct requests admits late
responses after the current frame frontier changes; dataset reset clears the
history. Unrequested keys remain rejected, and decoded records retain their
existing byte budget.
`terra_fail_record` marks an unavailable detail as a dataset leaf. Subsequent
updates retain its parent patch for visual coverage and stop requesting that
detail. The host still owns bounded transport retries; an explicit user retry
calls `terra_retry_record`, which clears the unavailable state so the next
update requests the record again.
The older `terra_submit_patch` and `terra_fail_patch` wrappers remain for
source compatibility; new hosts use the explicit record calls.

### Incremental extension (API version 2)

ABI v1 remains available. The optional extension uses `terra_update_step` with
count/time limits and a topology capacity. Its budget/state layouts are 32/104
bytes; query their sizes before use. Persistent refinement and coarsening sets
retain unfinished work. A capacity prediction chooses one feasible LOD threshold
for the whole view, including coarsening hysteresis. State reports requested and
feasible thresholds, topology count, decoded/height/mesh bytes, and work remaining.

`terra_get_mesh_resources` returns 104-byte descriptors with immutable content
IDs. Position/UV views are local to each resource; the descriptor's v1 vertex
offset applies only to legacy concatenated buffers. Copy a new resource once.
After its complete cut reaches the GPU, acknowledge the current sequence with
`terra_present_frame` (16-byte receipt). The previous presented cut remains
referenced until then. Borrowed views require a live current/presented resource;
hosts must not retain views into freed or grown Wasm memory. The Web host allows
one candidate and discards obsolete camera/source results before adoption.

`terra_plan_imagery` selects a shared spatial cut across all visible surfaces.
Its options/surface/region/hull/draw/quality layouts are 32/48/40/16/32/48 bytes.
It admits texture and draw counts before subdivision and reports a globally
feasible error separately from the requested error. The host additionally counts
clipped partition bytes before requests; pressure coarsens the whole cut. Source
changes call `terra_reset_imagery` and invalidate pending jobs.

Web applications supply `wasmUrl` and `workerUrl`. The Worker owns Wasm, terrain
updates, surface measurement, imagery selection, and partition preparation.
The UI previews camera matrices, uploads admitted GPU buffers within a shared
frame deadline, and acknowledges presentation. Hosts without Worker support use
the same C API synchronously; they do not gain background execution. The
standalone Wasm clock is a monotonic f64 host import, so no Wasm BigInt integration
is required. Serialized terrain/imagery formats and v1 exports are unchanged.

Browser hosts can set `fetchTextures: true` for abortable fetch/bitmap decoding,
or provide a `(url, options) => Promise<Response>` adapter. SDK URL validation
precedes that adapter; the product demo uses it to route permitted loopback URLs
through its same-origin HTTP proxy. The host still owns cancellation/timeouts
and releases decoded bitmaps when their resources are evicted or destroyed.

## Patch Topology

For the current `patch_dim=64` globe, the shared triangular topology contains:

- 2,145 addressable vertices;
- 4,096 non-degenerate triangles;
- 24,573 stitched `uint16_t` triangle-strip indices;
- FNV-1a32 `2327969341` over little-endian index bytes.

The index generator follows the legacy CBDAM triangle order and uses explicit
degenerate stitching instead of depending on SL's greedy stripifier. This keeps
the triangle set and winding deterministic across native and Wasm.

## Memory And Host Loader

The module starts at 16 MiB, may grow, and is capped at 64 MiB. Filesystem and
thread support are disabled. Its only imports are:

```text
env.emscripten_notify_memory_growth
wasi_snapshot_preview1.proc_exit
```

`apps/miniprogram/utils/terra_wasm.js` instantiates the module through
`WXWebAssembly`. It compares `memory.buffer` after every exported call and
recreates `DataView` and `Uint8Array` whenever growth replaces the buffer. Host
code must request views again instead of retaining old typed arrays.

## Frozen Parity

The M5 fixture uses radius 6,378,000 m, `1280x720`, threshold `0.005`, and the
checked-in real globe detail record. Both native and Wasm produce 28 initial
patch decisions/requests, the same first and last patch IDs and priorities, the
same camera position, the frozen index buffer, 27 requests after one successful
patch, and 4,096 decoded residual values. The package manifest records binary
size, hash, imports, memory limits, index evidence, and parity status.
