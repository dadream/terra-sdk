# Globe SDK capability baseline

The 2026-11-06 workstream uses the Web application to test terrain/imagery,
interaction and camera motion. UI features are consumers of those capabilities.
This document records implementation boundaries and evidence, not a claim of
Google Earth equivalence or completed performance acceptance.

## Ownership and execution

| Owner | Current implementation | Contract |
| --- | --- | --- |
| Native algorithms | `sdk/src/frame`, `sdk/src/imagery`, `sdk/src/codec` | CBDAM, camera projection, geometry, image demand and error; no DOM or WebGL |
| Camera and input | `sdk/js/camera`, `sdk/js/interaction` | Portable gesture accumulation, elapsed-time motion, cancellation and pause |
| Scheduling | `sdk/js/runtime/frame_coordinator.js`, `adapters/wasm/terra_globe_runtime.js` | Latest camera, background preparation, candidate publication and recovery |
| Production | `adapters/wasm`, `sdk/js/resources`, `sdk/js/terrain` | Direct/Worker equivalence, funded production, reuse and ownership transfer |
| Display | `adapters/webgl` | Geometry/image/UV readiness, coherent display, GPU submission and retirement |
| Browser input | `adapters/browser/interaction.js` | DOM coordinates, wheel units, pointer capture, listener lifecycle |
| Public status | `sdk/js/runtime/scene_state.js`, `sdk/js/api/terra_viewer.js` | Read-only quality, waiting reasons and camera state |
| Test orchestration | `tests/benchmarks/navigation` | Fixed trajectories, conditioning, observations and independent acceptance |
| Web application | `apps/site/demo` | Controls, localization, scenario selection and report download |

The runtime still contains portable coordination inside the Wasm adapter.
Separating that coordinator remains work to do after identifying its dependency
and ownership constraints. Moving files alone does not prove better scheduling.
Preserve the existing native core, shared candidate transaction, resource ledger,
image topology and GPU receipts during such extraction.

The operational chain is input → camera revision → terrain demand → image
demand → transport/decode → UV and upload preparation → display submission →
completion receipts. A new view invalidates incompatible work, while reusable
immutable resources retain their owners. The display clock applies the latest
camera to an available surface; production has a separate bounded work queue.

## Public contracts added

`viewer.getSceneState()` (also `viewer.getState().scene`) reports
`terra.scene-state.v1`. `ready` requires current terrain and imagery precision,
coverage, idle dependencies and a settled renderer. Source and capacity limits
remain explicit; neither is target precision. `camera.arrived` reports flight
completion separately and never promotes imagery to ready. Ground dependencies,
GPU receipts, publication and pending frame work participate in settlement.
The terrain error/target fields retain native units; imagery error is pixels.

The browser entry exports `bindInteraction(viewer, canvas, options)`. It owns DOM
listeners and pointer capture; its `destroy()` must run before viewer teardown.
Pointer cancellation cancels interaction instead of starting release inertia.
Wheel input uses the same portable input queue. The Web app no longer implements
wheel scaling or pointer bookkeeping. Opening diagnostics does not recolor maps.
TypeScript consumers import this binding from `adapters/browser/terra_viewer`;
its DOM types belong to that entry. The package's default Mini Program type entry
does not advertise browser-only exports and requires no DOM global types.

Camera motion uses `terra.camera-motion-state.v2`: `mode` retains the operation
type while `paused` records suspension. Fly-to, orbit and route support pause and
resume. Progress is based on elapsed active time, including a delayed first
frame; missed frames do not stretch a declared duration to replay missed phases.
Existing in-repository consumers use this contract directly.
State callbacks may cancel/replace motion without publishing obsolete completion.
Manual camera movement clears the previous flight's arrival indication.

Input accumulation preserves displacement and rotation across frame grouping.
Inertia integrates exponential decay over elapsed time rather than applying a
fixed decay once per frame. These contracts constrain controller output; they
do not claim arbitrary nonlinear geographic operations commute.

`diagnostics.snapshot()` includes `inputToApply`, `inputToSubmit`, and synchronous
`workTask` timings. Input timestamps use the SDK monotonic clock. Draw preparation,
command issue and publication have separate `drawPlan`, `drawCommands`,
`drawCommit` measurements. These are bounded CPU/host observations: command issue
is not GPU execution, a submission is not compositor presentation, and overlapping
stage sums are not an exclusive critical path. Missing input samples mean
unmeasured, not zero latency.

## Reproducible scenarios

Existing oblique and zoom cases retain their precision, capacities and deadlines.
`beijing-oblique-reverse-v1.json` adds an eight-second 76.3° view: heading14.5° →
158.5° →14.5°, with248 declared sampling intervals. The offline collector and
manual scenario share `reverseView`; manual results identify their live-network
and retained-cache conditions. The independent checker requires observation of
the outward and return legs; merely ending at the initial view cannot pass.

```bash
python3 scripts/benchmark_navigation.py --case oblique-reverse \
  --wasm workspace_old/site/assets/terra_sdk.wasm \
  --tile viewer_verify_output/terrain_capacity_20261022/hardware/site/tile.png \
  --browser viewer_verify_output/vertical_scale_20261016/hardware_chrome155/chromium.sh \
  --output viewer_verify_output/NEW_RUN --backend both --trace-pipeline
python3 scripts/check_navigation.py viewer_verify_output/NEW_RUN
```

Add `--trusted-input --backend worker` to drive the same reverse motion with CDP
mouse input through the browser binding. The collector checks trusted pointer
events and records input timings; its watchdog and cleanup rules still apply.
Use new output directories on the readable bind mount. Collection success and
capability acceptance are separate, and original failures must remain visible.

The SDK release harness also consumes the versioned reverse trajectory, including
its eight-second duration and both legs. That is a separate public-API integration
check using the harness's640×360 retained-cache terrain and synthetic imagery
fixture, not the1280×757 controlled performance benchmark. The declared
case and actual viewport remain in the report. The first Web release attempt
(`web-sdk-v2`) exposed a missing configuration argument in that consumer; the
harness now stages and supplies the JSON, and the independent checker requires
the fourth scenario, exact configuration, duration and observed return leg.
The next run (`web-sdk-config`) found11 uncaptured keys in the older base fixture;
all11 were already in the verified Beijing continuous-navigation pack. Harness
staging now preserves the base responses and adds that hashed offline supplement.
Confirmed absences retain their captured status; uncaptured keys still fail.
Neither the checked-in base fixture nor the controlled benchmark inputs change.
The configuration is also passed through Worker/Direct network-fault replay and
the focused network entry points; `web-sdk-pack` retains the failed run that
exposed the remaining consumer. The checker rejects omitted configuration,
shortened motion, a missing leg, a wrong endpoint and non-finite observations.

The existing single-PNG offline fixture isolates scheduling. It does not prove
texture seams, continuous visual quality, real network performance, compositor
latency or device support. A spatially varied imagery replay and independent
continuous pixel oracle remain required. Live captures and screenshot readbacks
must not be included in controlled timing comparisons.

## Initial findings and acceptance

Evidence root: `viewer_verify_output/globe_capabilities_20261106/`.
`motion-before.log` preserves four counterexamples on the delivered SDK: dropped
drag displacement, dropped rotation, stretched staged flight and unsupported
fly-to pause. The corresponding controller regressions now require preserved
intent and elapsed-time motion, including sparse frames and cancellation.

On the frozen before-change hardware run (Intel Vulkan,1280×757,DPR1), forward
oblique movement had continuous submission P95 of74.7ms Worker /86.5ms Direct,
with27.28s /27.32s endpoint convergence. These are individual observations, not
a universal performance estimate or a measurement against Google Earth.

The new reverse baseline also exposed a Direct endpoint membership difference:
1361→1367 terrain fragments (six removed, twelve added),428→432 internal image
nodes, with identical physical image targets and presented image resources.
Both endpoints met error targets and had the same public view. The equality gate
records failure. This is not evidence of a pixel defect or proof that capacity
is inadequate. Subsequent `native-reverse-v2/report.json` isolates the same
scene at17 settled poses, without GL or imagery:

- Native SDK progressive inputs reproduce changed endpoint sets. After freezing
  those exact resource inputs, all17 poses meet the error target and first/last
  terrain sets are identical; the report also checks the input identity.
- The original desktop runtime stops at pose1 with31 pending coarsenings despite
  meeting the error target. This preserves its cached-return behavior. The
  separate desktop **target reference adapter**, which completes coarsening,
  runs the route and also changes membership with progressive data.
- This narrows the Web difference to changing terrain inputs rather than a
  Worker-only defect. It does not prove that Web publication is correct in every
  case. The original desktop comparison is incomplete and exits diagnostically;
  the target adapter must not be labeled desktop runtime performance.

Run the isolation with `node scripts/benchmark_globe_core.js
viewer_verify_output/NEW_CORE_RUN`. It uses the same camera, projection, error
and verified terrain pack, and retains both stopped and successful results.

The first real browser-input run (`candidate-input`) measured input-to-apply
P95=122.9ms and input-to-submit P95=154.3ms. These include time since the browser
event timestamp and are not screen presentation latency. The existing
`continuousInterval` metric only covers consecutive scheduled display callbacks;
it undercounts intervals between independently arriving pointer events, so its
15 samples cannot certify this drag's frame cadence.

The new draw timings attribute roughly13–14ms average to planning,1ms to command
issue and5ms to commitment on the forward oblique scene. This motivates removing
repeated command-cache scans and allocations: mismatched frame fields terminate
comparison before draw traversal, and equal-sized snapshots reuse their charged
storage. Ownership, exact command invalidation, reclamation and allocation-failure
tests constrain the change. These CPU costs still require further reduction;
neither command issue nor cache reuse establishes a GPU speedup.

The controlled cache experiment before the handoff fix (`optimized-*`) records:

| Observation | Worker | Direct |
| --- | ---: | ---: |
| Forward oblique final precision |22.21s |23.22s |
| Forward continuous submission interval P95 |73.5ms |91.8ms |
| Reverse final precision |6.36s |7.84s |
| Reverse endpoint set equality |pass |fail |

All five optimized runs met endpoint precision/coverage within the original30s
ceiling, with clean runtime/browser/server shutdown. The trusted-input run had249
trusted pointer moves,117.1ms input-to-apply P95 and149.0ms input-to-submit P95;
its endpoint membership equality still failed. `optimized-acceptance.json`
therefore remains failed overall. The forward frame intervals and input timings
do not establish a material responsiveness gain. These samples identify work
remaining rather than support a broad performance-improvement claim.

## Handoff failure found by the release gate

The first full baseline passed, but the release gate stopped in
`ordered_handoff_contract`: Worker terrain remained at a three-mesh intermediate
display. A final display-cut allocation was short by2.5–4.1KiB inside the fixed
2MiB envelope. The captured failure is `release-pressure-failure.json`; the
original `release-gate.log` remains failed. Three isolated attempts with the new
command cache failed twice; three with the previous cache also failed twice.
This established an existing order-sensitive failure rather than permission to
retry the release gate until it happened to pass.

The intermediate imagery was complete and pinned correctly. Remaining terrain
production duplicated unchanged coordinate/tile objects merely to change row
order and handoff metadata. `WorldDisplayPlan` now shares that immutable layout
**during terrain handoff**, while allocating independent rows, policy flags and
publication states. Each new owner holds the old physical payload; exact reuse
also retains any separately owned metadata. Ordinary refinement compacts to its
own payload, avoiding an expanding chain of retained handoff metadata.

The candidate display cut in this reproducer drops from21,504 to16,512 charged
bytes. Five consecutive Direct/Worker runs then pass all50 refinement/coarsening
legs at the original2MiB limit, original precision and original deadlines;
the formerly blocked Worker leg completes in197–248ms. They all retire to zero.
The unit contract also covers changed handoff flags, independently ready
publications, reordered cells, predecessor retirement and later compaction.
This fixes a concrete scheduling/admission defect; it does not certify the Web
interaction latency target or a universal minimum capacity.

Final hardware replay after this repair (`final-oblique`, `final-input`) also
meets the original endpoint precision and cleanup gates. Forward settlement is
18.61s Worker /22.84s Direct; the trusted reverse endpoint settles in6.87s.
Input-to-submit P95 remains146.6ms and the progressive reverse membership check
still fails. `final-acceptance.json` preserves that failure; these observations
do not convert the overall responsiveness/visual workstream into a pass.

## Inactive measurement restart loop found by the release gate

`web-sdk-all-consumers` passed the four application trajectories and all four
Worker/Direct fault trajectories, then failed the first Direct no-fault flight's
preparation at the unchanged30s deadline. Terrain reached model80 and its target
error by about2s, but the last imagery-planning observation stayed at model48
from about1s. Imagery planning remained incomplete; requests, uploads and GPU
receipts were idle, with no runtime errors or missing terrain keys. Managed
memory was59,553,020 bytes against805,306,368 bytes of capacity, so that evidence
does not indicate an exhausted global budget. The failure is preserved in
`release-direct-normal-failure.json` and the original browser report.

Two isolated Direct reruns and `full-debug-1` passed without an engine change,
but the next full release gate reproduced the failure. The bounded diagnostic
run `full-debug-2` then recorded10,852 committed native inputs,21,809 native
steps and43,372 measurement passes in the failed preparation. Its155 cached
measurements included one remaining refinable entry; the active native job kept
rebuilding its temporary roots. This establishes repeated input replacement,
not a lost wake-up, stalled network, or lack of global memory.

The normalization predicate inspected every retained measurement, while the
measurement loop visited only current imagery members. A cached loose bound
for an inactive terrain resource could therefore restart normalization forever.
If a native rebuild needed multiple slices, each next pass discarded its progress.
`ImageryPreparation` now asks whether a **current drawable member** needs tighter
measurement. Inactive measurements remain available for later reuse and are
retired by their existing owners; precision and scheduling quotas are unchanged.

`imagery_normalization_order_test.js` covers both a flagged inactive draw and a
cached resource absent from the current cut, using a rebuild that requires three
native rounds. The old predicate fails to converge; the corrected predicate
finishes without remeasuring or dropping the inactive cache. The complete
Worker scheduling suite passes. Failure reports retain bounded producer counters
and active/inactive measurement counts before restoring the camera, so future
continuation failures can be distinguished from idle display state.

The final `baseline-gate-v4.log` and `release-gate-v4.log` both pass with zero
`warning:` matches. `web-sdk-v4/report.json` records400 checks and nine captures;
all four scenarios pass in Worker fault replay, Direct fault replay and Direct
without faults, with zero runtime failures. The formerly timed-out Direct
preparation reaches target precision in2.65s in this run. All three network
profiles finish with zero active requests and zero timers. These are engineering
regression results, separately from the controlled response and roundtrip checks.

## Final controlled input collection

`post-fix-input` retains a completed Worker sample and a Direct collector startup
failure: the DOM was not yet present when the driver read its status. The driver
now waits safely for the document. `post-fix-input-v2` and
`post-fix-input-direct` retain subsequent motion-watchdog failures. Their input
driver awaited every CDP acknowledgement before sending the next event, so the
declared eight-second input itself could stretch. Those failures cannot isolate
an SDK animation-clock defect and remain failed evidence.

The final driver sends248 timestamped moves on the declared clock and observes
their acknowledgements independently. Pending replies are bounded by the fixed
event count; rejection still releases the pointer, and the runner owns final
browser cleanup. Its regression withholds all movement acknowledgements until
all inputs have been sent, and also checks dispatch failure cleanup. The original
nine-second motion watchdog and30-second precision deadlines remain unchanged.

`paced-input` collects both backends successfully, with no runtime errors,
sampled blank/missing coverage, missing terrain keys or retained resources:

| Observation | Worker | Direct |
| --- | ---: | ---: |
|248 moves sent |8.001s |8.000s |
| Browser-observed motion |8.169s |8.091s |
| Trusted pointer moves after browser coalescing |211 |179 |
| Input-to-apply P95 |61.7ms |74.1ms |
| Input-to-submit P95 |82.7ms |103.6ms |
| Final precision after motion |9.73s |8.63s |

Because input delivery changed, these timings do **not** establish an SDK speedup
over the earlier serialized-input samples. They still exceed the proposed50ms
response target before compositor presentation is even measured. Both endpoints
meet precision, but both progressive roundtrips change converged resource sets;
`paced-input-acceptance.json` therefore remains failed overall. Collection,
engineering release and capability acceptance are deliberately separate results.

Capability acceptance keeps separate dimensions:

| Dimension | Requirement |
| --- | --- |
| Correctness | Current view, requested precision, complete coverage, approved source limits only |
| Reproducibility | Declared route executed; endpoint sets compared; failures retained |
| Response | Candidate target: input-to-visible-response P95≤50ms; submission-only measurements cannot certify it |
| Continuous motion | Candidate target: presented frame interval P95≤33.3ms on a fixed reference device; no idle time included |
| Convergence | Separate first coverage, moving detail age and final precision;30s remains a functional ceiling |
| Ownership | No retained test runtime, request, browser, worker or temporary server after cleanup |

The tests do not declare the response/presentation targets achieved. Next work
must expose resource-input identity alongside Web selection revisions, replay
matched frozen inputs through Direct/Worker publication, and subdivide draw
planning and browser event-dispatch delays before changing their scheduling.
General view animation and fly-to still have separate controllers and need a
shared arbitration contract. The shared coordinator must eventually move out of
the Wasm adapter with its ownership/lifecycle tests, rather than be reimplemented
in each application. Continuous visual acceptance needs spatially varied imagery
and independent presentation observations, separately from timed runs.
These remaining items prevent declaring the full Globe capability workstream
complete even when engineering/package gates pass.
