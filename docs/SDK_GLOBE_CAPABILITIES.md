# Globe SDK capability baseline

The 2026-11-06 workstream uses the Web application to test terrain/imagery,
interaction and camera motion. UI features are consumers of those capabilities.
This document records implementation boundaries and evidence, not a claim of
Google Earth equivalence or completed performance acceptance.

For current implementation paths see the [lightweight architecture](public/ARCHITECTURE.md).
The following implementation inventory dates to November. Historical modules
are preserved under [tests/reference](../tests/reference/README.md).

## Ownership and execution

| Owner | Current implementation | Contract |
| --- | --- | --- |
| Native algorithms | `sdk/src/frame`, `sdk/src/imagery`, `sdk/src/codec` | CBDAM, camera projection, geometry, image demand and error; no DOM or WebGL |
| Logical image requirements | `sdk/js/imagery/terra_imagery_pyramid.js` | Owned per-plan image coordinates, priorities and error; fresh residency at each reconciliation |
| Camera and input | `sdk/js/camera`, `sdk/js/interaction` | Portable gesture accumulation, elapsed-time motion, cancellation and pause |
| Scheduling | `sdk/js/runtime/frame_coordinator.js`, `adapters/wasm/terra_globe_runtime.js` | Latest camera, background preparation, candidate publication and recovery |
| Production | `adapters/wasm`, `sdk/js/resources`, `sdk/js/terrain` | Direct/Worker equivalence, funded production, reuse and ownership transfer |
| Display | `adapters/webgl` | Geometry/image/UV readiness, coherent display, GPU submission and retirement |
| Browser input | `adapters/browser/interaction.js` | DOM coordinates, wheel units, pointer capture, listener lifecycle |
| Browser display clock | `adapters/browser/frame_scheduler.js` | Owning Window's native frame request/cancellation pair; no canvas patch |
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

`frameCoordinator.displayClock` identifies `browser-animation-frame`,
`canvas-animation-frame`, `timer-fallback` or an explicit `custom` platform
scheduler. This records the display host, not compositor completion. The browser
entry supplies the owning Window's native request/cancellation pair for a
standard HTML canvas. Mini Program canvas callbacks and the low-level timer
fallback retain their platform roles; neither requires DOM globals.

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

Clock correction on2026-11-08: older unpatched controlled navigation/static/joint
fixtures used the low-level16ms timer fallback because HTML canvas has no frame
methods. The manual application and the Web release harness supplied their own
native-frame patches. Historical timing tables therefore describe the fallback
SDK-entry path, not the manual application's native display clock. Those
captures remain valid for their recorded functional/ownership checks and
within-path comparisons; do not relabel them as native-browser product timing.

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

## Display work and resource reconciliation

The next controlled experiment is recorded under
`viewer_verify_output/globe_performance_20261106/`. The optional navigation
collector flag `--cpu-profile` requires `--trusted-input` and captures the main
thread only during the gesture, after preparation. Its receipt identifies
profiling explicitly. Use these samples to locate work, not as timing acceptance
or as a profile of the Worker/native core. The bounded runner still owns browser
cleanup when profiling or input delivery fails.

The diagnostic run found repeated root-image mappings in display selection and
frustum-excluded blocks still entering the orientation calculation. Resident
coverage now searches once for the nearest GPU-ready ancestor and builds only
that mapping; matrix offsets, UVs, pending-upload exclusion and root recovery are
unchanged. Live visibility rejects an outside block before its orientation test,
without accepting any new precision proof or retaining another geometry cache.

Display submission also used to rebuild the image request tree synchronously
whenever its texture set changed. It now protects the actual submitted textures
immediately, publishes the protection revision and wakes the existing resource
queue. That queue reconciles the latest demand and displayed set, coalescing
intermediate changes. Old protection remains conservative until reconciliation;
normal candidate publication can absorb the pending update. Pausing and context
loss preserve the pending work for recovery; a source change or destruction
retires it. Pending reconciliation excludes ready, settled and quiescent status.
This moves work between existing clocks, rather than claiming to eliminate the
request tree or its capacity/ownership constraints.

`presentation_resources_contract` withholds the resource clock while submitting
real FakeGl draws. It checks that display cannot enter texture scheduling, new
pins resist eviction, old pins retire on the resource turn, and coalesced work
uses the latest demand. It also covers pending quality, newer candidate demand,
pause, context loss, source replacement and teardown. Existing texture-pressure,
GPU-receipt, WebGL and conservative surface tests remain applicable.

The first candidate (`before` versus `after`, two repetitions per backend,
without sampling or pipeline tracing) reduces mean draw commitment from
4.43→2.16ms Worker and4.69→1.92ms Direct. Mean total rendering changes from
17.33→14.53ms and17.08→14.14ms. Mean per-run input-to-submit P95 changes from
91.35→83.45ms and101.50→96.60ms; these are averages of two independent
percentiles, not a pooled percentile or a screen-presentation result.

This candidate is **not an overall performance acceptance**: Worker endpoint
convergence worsens from8.53/6.88s to10.48/10.42s. Its final image caches grow
from516/489 to586/576 entries even though both versions end at the same384 image
targets and383 presented images. The second Worker run produces103 additional
partitions after motion. The independent reports preserve this cost together
with unchanged precision, coverage, deadline and cleanup results. Roundtrip
membership still fails identically in all runs. `worker-cost-review.json`
separates extra production/retention from native CPU time and camera revisions.

One scheduling concern is that moving reconciliation into preparation consumes
the same four-millisecond host slice as world-cut work. Comparing an immediate
reconciliation variant and a separate resource-turn variant is required before
treating the drawing reduction as a successful scheduling change. Keep these
experiments separate from engineering gates, and keep their source/asset hashes.

The frozen A–B–B–A experiment retains the pure calculation optimizations in
both variants: `ablation-cpu-*` restores immediate reconciliation, while
`ablation-split-*` gives it a separate resource turn. Convergence is5.26/10.54s
for immediate reconciliation and8.00/8.94s for separate turns. The immediate
variant also reproduces a2.245s input-stage tail and100 additional uploads, so
the first comparison does not establish that deferral caused all extra work.
Two samples cannot separate this variability from a scheduling effect. The
separate-turn variant averages14.26ms rendering versus16.52ms for immediate
reconciliation, but remains an experiment: continuously changing presentation
can keep it synchronizing without allowing ordinary resource work to run.

The current scheduler therefore alternates a reconciliation turn with an owed
preparation turn. New presentation updates keep their immediate protection but
cannot displace that owed turn. Ordinary preparation retains its original1/4ms
coverage/world deadlines; pending synchronization is rescheduled even when
preparation returns early for GPU completion or display fairness. Lifecycle
guards stop these wake-ups on pause, loss and destruction. The frozen
`variants/fair-turn/fairness-report.json` records24 adversarial host turns with
12 reconciliations and12 world/GPU-poll turns; its split-only negative control
makes no world or background GPU-poll progress. This proves scheduling fairness,
not compositor latency or continuous visual quality. Reconciliation itself is
still synchronous work and is not claimed to have a hard4ms execution bound.

The final frozen `fair-turn` run uses the same eight-second trusted-input route,
precision, capacities, Wasm and hardware, with two repetitions per backend and
no tracing or sampling. `fair-turn-independent-summary.json` and
`fair-turn-independent-acceptance.json` preserve the measurements and failures:

| Measurement | Worker before → fair turns | Direct before → fair turns |
| --- | --- | --- |
| Mean input-to-submit |60.50→55.59ms |68.74→66.12ms |
| Mean per-run input-to-submit P95 |91.35→87.50ms |101.50→96.55ms |
| Mean render CPU |17.33→14.82ms |17.08→15.00ms |
| Mean draw commitment |4.43→2.18ms |4.69→2.01ms |
| Final convergence, both runs |8.53/6.88→8.53/6.51s |7.89/8.95→8.01/9.12s |
| Peak managed memory, both runs |557.9/516.7→536.9/509.1MB |537.8/504.9→503.9/505.6MB |

Direct initial preparation also grows from18.25/20.10s to21.21/21.79s; this
unfavorable observation remains part of the result. Two runs and the observed
A–B–B–A variation cannot establish causality or a general throughput gain.
Worker final image caches contain533/535 entries versus516/489 before, with
76/22 additional settlement uploads versus48/28. Work moved off display still
has production and retention costs.

All four runs meet endpoint precision, coverage and the original30s deadlines,
and close their browsers, temporary servers and profiles. Strict acceptance
still fails roundtrip membership equality; each first and last set is identical
to its corresponding before-change set. The50ms response target, compositor
presentation and continuous visual quality remain unproven. These results
support the display-path reduction and bounded background progress, not full
Globe capability acceptance.

The checked-in `presentation_resource_fairness_contract` uses the real
`FrameCoordinator` with a virtual host clock. It requires an ordinary preparation
turn after reconciliation even under continuously changing presentation, verifies
the original preparation deadlines, and covers GPU/display early returns,
exceptions and lifecycle cancellation. The companion ownership contract delivers
display and resource clocks independently; readiness must remain false while
presentation reconciliation is pending.

### Capacity notification and ordering evidence

The fair-turn full baseline passes, but its release attempt fails the ordered
2MiB handoff contract. `ordered-fair-host-v1.log` reproduces an idle three-mesh
display still using the previous two-mesh imagery plan, with a parked input
capacity wait. `ordered-fair-capture-08.log` preserves a separate Worker failure:
final four-mesh admission is3054 bytes short after its output envelope and the
reclaimable command cache are included. Free ledger bytes alone do not fund the
whole transaction. A retired display-cut allocation can still have legitimate
layout/readers; the log does not establish a leak. Neither deadline nor budget
has been relaxed, and neither failure is discarded by successful reruns.

Investigation also finds a deterministic shared-capacity notification gap.
`TextureStore.refreshProtection()` could remove the last display pin while a
resident image remains below its local cache limit. The image becomes eligible
for shared reclamation without a physical refund, but parked producers received
no ledger notification. The new `texture_protection_availability_contract`
fails on that exact condition before the fix. Reconciliation now notifies once
when a previously protected, still-resident entry is actually reclaimable.
Demand, candidate and reader ownership still prevent notification; unchanged
protection and already evicted entries do not manufacture eligibility events.
The contract retries a real refused allocation and requires zero retained bytes
after teardown. Display, fairness and the full WebGL focused tests also pass.

This independent defect is **not a demonstrated cause of both ordering
failures**. Five corrected runs with capacity instrumentation and ten with
additional cut-ownership instrumentation pass, but no three-mesh sample observes
the new eligibility event. The ordering failures remain unexplained evidence;
successful repetitions alone cannot certify their repair. Diagnostic preloaders
and every failed/successful sample are retained under the evidence root, outside
timed browser comparisons.

The ordering test also had a demonstrable progress-path defect. Mesh admission
can publish complete coverage without prepaying later current-view imagery
precision (`mesh_candidate_production` and `MeshOutputPlan.hasResidentCoverage`).
The latter input has an independent capacity transaction. When it is refused,
`recoverSharedCapacity()` schedules coarsening through `refresh()`, but the test
blocked that same entry point until precision completed. The test now lets
recovery run, retires the interrupted ordering attempt, and can start a fresh
attempt. Bypassing or yielding never counts as success: the original three-mesh
precision observation still needs three consecutive samples, within the original
3s attempt and30s outer deadlines and2MiB budget.

`ordered_handoff_barrier_contract` deterministically rejects the old entry
barrier and a variant that ignores recovery appearing while waiting. It also
checks concurrent recovery, a fresh attempt, consecutive precision samples and
host-task cleanup. `ordered-fair-barrier-v1.log` passes Direct/Worker with real
recovery bypasses and49/45ms complete three-mesh observations. This repairs the
test's artificial dependency; it does not claim that the separate3054-byte final
handoff refusal has been explained or that all low-capacity schedules converge.

### Final resource-notification candidate

`fair-wake` repeats the same unprofiled hardware browser scenario twice per
backend after the notification fix. Its independent checker still exits1 only
for the same roundtrip membership differences, with verified input hashes,
original precision/coverage/deadlines and complete cleanup. The observed
before→candidate measurements are:

| Measurement | Worker | Direct |
| --- | --- | --- |
| Mean input-to-submit |60.50→54.33ms |68.74→66.24ms |
| Mean per-run input-to-submit P95 |91.35→82.05ms |101.50→95.55ms |
| Mean render CPU |17.33→13.73ms |17.08→14.96ms |
| Mean draw commitment |4.43→1.99ms |4.69→2.08ms |
| Final convergence, both runs |8.53/6.88→8.38/6.44s |7.89/8.95→8.22/7.84s |

The Worker memory peaks are576.48/507.11MB and final image caches549/494;
the first peak is higher than either before sample. Direct peaks are505.88/510.48MB
with509/471 cached images. Initial preparation is15.65/16.00s Worker and
21.22/18.41s Direct. These costs do not improve monotonically, and two samples
cannot establish a separate performance effect of the notification fix. The
P95 figures remain means of per-run percentiles and submission measurements,
not pooled percentiles or screen-presentation acceptance. Full original reports,
strict failures and three-version comparisons are retained in
`fair-wake-independent-{summary,acceptance,comparison}.json`.

### Engineering verification of this milestone

The final candidate passes the complete `scripts/verify_baseline.sh` and
`scripts/verify_sdk_release.sh` gates. The release reuses the baseline's CMake
build with `SDK_RELEASE_SKIP_BUILD=1`; both aggregate logs contain zero
`warning:` matches. The Web release report passes400 checks with9 captures;
native/Wasm contracts, desktop viewer/nav3d checks, SDK packaging and product
site packaging also pass. Logs are `baseline-gate-fair-wake.log` and
`release-gate-fair-wake.log`, with the Web report under `web-sdk-fair-wake/`.
The gate process exits0 and closes its owned display and browser resources.

This engineering result does not supersede the retained pressure failures or
the failed strict roundtrip acceptance. Local delivery evidence belongs in
`delivery-receipt.json` and `cleanup-control-plane.json` under the same evidence
root; capability acceptance still requires the outstanding identity, response
and continuous visual work above.

## Terrain input and publication identity

The next iteration records selection inputs at the native LOD call boundary,
then carries that receipt through preparation, group selection, transfer and
commit. `modelRevision` and the camera epoch remain scheduling fields; neither
is a complete input identity. A prepared operation keeps its original receipt
when height reconstruction yields or another selection finishes in the
background. Group reselection increments its own revision and records the
actual output membership without relabeling the original selection.

`viewer.getState().terrainSelection.resourceInputs` exposes
`terra.terrain-input-diagnostics.v1` with three independent snapshots:

- `consumed`: the latest observed **completed** selection. Pending height work
  does not yet publish a new receipt. It may be newer than the accepted cut.
- `accepted`: the candidate accepted by the runtime, with native plan/group
  revision, sequence and terrain/coverage spatial summaries.
- `presented`: the source cut confirmed by successful render commands or
  verified reuse of earlier successful commands. `reusedCommands` identifies
  the latter. Acceptance, GPU completion and compositor presentation are
  distinct; this snapshot does not claim all source members produced pixels.

`coverageOnly`, `terrainSubmitted` and `geometryCoverageSubmitted` describe the
actual command path separately from source membership. Failed GL commands or
context loss cannot advance the receipt. A retained or mixed source has its
actual spatial membership, `mixed=true` and `singleInputIdentity=null`; the
target selection must not be misrepresented as the sole origin of old and new
members. Worker restart clears consumed/accepted observations while retaining
the old displayed origin until a successor really submits. Public snapshots
copy fixed-size scalar records and do not expose mutable frame/resource owners.

The native input digest covers the **actual indexed** root/detail availability,
unavailable details and height ranges. SHA-256 uses the NUL-terminated domain
`terra.lod-input.v1`, four tagged sections and sorted unique signed spatial keys;
height bounds retain binary64 precision with negative zero normalized. Spatial
cut summaries use `terra.terrain-members.v1`, a count and sorted unique
`[level,i,j,k,fragment]` tuples. Revisions, scan order and temporary resource IDs
are not part of these content digests. Invalid diagnostics remain unavailable,
not fabricated empty inputs. Planar selection has no globe LOD input digest.

These summaries describe selection metadata and spatial membership, not record
payloads, mesh samples, image pixels or an immutable source version. The source
descriptor explicitly remains `contentIdentityStatus='unverified'`; an owner
generation is only a lifetime identifier. Controlled comparisons still require
the independently hashed dataset/build/configuration evidence. Input differences
are diagnostic evidence and never waive the existing roundtrip equality check.

The C ABI is48, with update API3 and versioned fixed-size receipt structures;
the Worker protocol is49. In-repository consumers move together and reject
mismatched versions. Native input summaries reuse the synchronized resource
index; unchanged core cuts reuse their summaries. JS computes mixed membership
at cut construction, and `state()` only copies existing summaries. Native
diagnostic hashing follows the timed selection slice, so it does not alter
that slice's topology decisions; it still consumes CPU and temporary memory.
Direct/Worker decoding and changed-cut hashing must be measured rather than
assumed free. No summary participates in LRU, request scheduling, capacity
admission or the model's publication decision.

Evidence for this iteration is collected under
`viewer_verify_output/globe_input_identity_20261107/`. Canonical-vector and
operation-lifetime contracts, the independent Native/Web encoders, and the
unchanged navigation acceptance checks constrain the implementation. A digest
alone is not a retained, replayable full-input snapshot, and this work does not
complete frozen Web replay or continuous visual acceptance.

The existing integration contracts also constrain repeated group trials. A
caller can retain one native plan handle while selecting several alternatives;
validation compares each successful result with that plan's latest version.
The original packet remains immutable. The real Direct/Worker receipt contract
requires revisions1→2→3 and rejects corrupted describe/materialize/commit
responses. Completed Worker advances require their receipt and an explicit
absence of a packet receipt. Their view matches the frozen reply, which can
legitimately precede newer pointer input.

### Imagery refusal cleanup found during integration

The existing Worker suite records a Direct2MiB failure after its third terrain
transition in `wasm-worker-v2.log` and `pressure-failure-v1.json`. Its displayed
surface remains covered, but current imagery planning does not finish. This is
retained separately from the earlier3054-byte final-handoff refusal.

Investigation proves another notification defect with a deterministic
counterexample: failed imagery planning can release pre-existing input or make it
reclaimable during final cleanup, then stamp the refusal with the **post-cleanup**
availability revision. A caller parking on that revision misses real progress.
Direct and Worker imagery transactions now use the same whole-transaction
capacity checkpoint as mesh production. An actual refund or new reclamation
eligibility permits a retry; returning private scratch or an already optional
memo does not create a retry loop. The contract uses real ledger admission and
requires zero retained leases. `imagery-refusal-before.log` fails this condition;
`imagery-refusal-after.log` passes all eight backend/ownership cases.

The subsequent unchanged2MiB refinement/coarsening contract and complete Worker
suite pass in `native-imagery-refund-fix.log` and `wasm-worker-refund-v3.log`,
including measured precision and ordered handoff. These results establish the
deterministic notification repair and the tested schedules. They do not explain
the historical3054-byte failure or prove convergence of every capacity schedule.

### Controlled browser observation

`navigation-final` uses the original eight-second trusted-input reverse route,
viewport, precision and30s endpoint deadlines with the final500653-byte Wasm
(`5fd1e9cd…c8bc9`). One cold repetition per backend completes with endpoint
precision/coverage, verified staged assets and complete browser/runtime/server
cleanup. `navigation-final-acceptance.json` still fails only roundtrip membership
equality. It independently verifies103/134 observed selection operations and
26/35 accepted packets for Worker/Direct, plus each endpoint's actual source
membership SHA-256.

At each endpoint, consumed, accepted and displayed target receipts agree on the
input content digest despite having distinct operation IDs. Across the route,
both backends start with8 roots,1058 details and2586 height ranges; Worker ends
with1193 details/2904 ranges and Direct with1169/2852. Both still change terrain
membership1361→1371 and internal image membership428→432, with unchanged physical
image targets/presented images. These observations prove the consumed metadata
changed at the measured boundaries. They do not isolate which change produces
each additional fragment or replace the still-required frozen-input Web replay.

| Final observation | Worker | Direct |
| --- | ---: | ---: |
| Input-to-submit mean/P95 |57.64/86.30ms |63.81/99.80ms |
| Mean render CPU |14.71ms |14.65ms |
| Mean draw commitment |2.20ms |2.25ms |
| Initial preparation |12.59s |22.62s |
| Final convergence |7.38s |7.03s |

This is submission timing with one repetition, not compositor latency or a
general performance comparison. The earlier `navigation-v1` observation is also
retained: preparation18.98/18.77s and input-to-submit P9585.80/101.60ms for
Worker/Direct. Variation and intervening integration fixes preclude attributing
these timing differences to hashing or the notification change. The50ms target
and continuous visual acceptance remain incomplete.

`native-core-final/report.json` independently checks every SDK row's canonical
input and all/visible member summaries. All17 frozen-input poses meet the error
target, use one input identity and return to identical first/last sets. The
progressive SDK round meets precision but changes input and membership. The
original desktop runtime again stops before completing its route; its target
reference adapter completes with progressive membership differences. The
comparison therefore exits diagnostically with status2 and remains
`collected-incomplete`, with closed native processes and zero requests/sockets.
Only the verified SDK frozen-input subset supports the consistency conclusion;
this is not complete desktop or frozen-input Web acceptance.

### Engineering verification and delivery record

The final source passes complete `scripts/verify_baseline.sh` and
`scripts/verify_sdk_release.sh` verification. The latter reuses the baseline
CMake build with `SDK_RELEASE_SKIP_BUILD=1`. Aggregate logs
`baseline-gate-final-v2.log` and `release-gate-final-v2.log` contain zero
`warning:` matches; the Web release passes400 checks with9 captures. The gate
process exits0 and closes its owned display/browser resources. The earlier
`baseline-gate-final.log` failure is retained: a hand-written budget-test reply
lacked required receipt metadata. Test callers now provide explicit protocol
fields; production validation is not weakened. All43 registered standalone JS
checks also pass in the repository's fixed Node/Wasm toolchain.

Local service, deployed-asset and bounded UI checks are recorded separately in
`delivery-receipt.json` and `cleanup-control-plane.json` under this iteration's
evidence root. Engineering delivery and the strict navigation/visual capability
acceptance remain distinct.

## Resident image lookup and coverage bounds

The next response experiment is recorded under
`viewer_verify_output/globe_response_20261107/`, starting from `bb48790`.
It changes SDK WebGL preparation/display code; the product application remains
unchanged. The eight-second trusted-input reverse route retains the existing
viewport,1.25px precision, capacity and30s endpoint deadlines.

Display selection previously cloned a complete draw and computed its UV mapping
before checking whether resident imagery could improve the existing whole-mesh
fallback. It now resolves the nearest GPU-ready tile first, copying the draw
only for an actual improvement. Already normalized immutable source tiles are
borrowed; alternate matrix offsets still produce a separate normalized tile.
Ordinary source fallback also passes its source explicitly instead of copying
the input draw first. GPU readiness is queried live, without a retained lookup
cache, and the selected cut's readiness/coarsening predicate runs once per
candidate. Publication, visible regions, precision checks and partition-release
handling remain live.

Coverage-image preparation previously allocated and clipped polygons for every
triangle, even when its UV bounds were wholly outside a small image cell. A
scalar UV-box rejection now skips only separated triangles. Touching the
existing expanded boundary still enters the original four-plane clipping.
Clipped world bounds, optional polygons, screen-scissor policy, cooperative
yield cadence and resource ownership remain unchanged. This introduces no
retained spatial index or additional cache capacity.

The resident coverage contract exercises matrix offsets0/1/3, frozen source and
world descriptors, exact/ancestor/pending GPU images, explicit source mapping,
newly ready ancestor recovery and immediate eviction at a stable camera.
Recovery cannot invent a precision receipt. Coverage-bound contracts include a
cell whose interior crosses triangles with all vertices outside, separated
triangles with distant world coordinates, and an exact expanded-boundary touch.
The existing complete renderer suite passes. An independent comparison against
the previous implementation uses2048 triangles and65 cells: all returned
bounds/polygons are identical. Nine alternating CPU runs have median
23.11→3.48ms for that isolated workload; this is not browser latency.

One main-thread CPU profile per version locates the intended changes: world-cut
read time1.017→0.790s, coverage bounds364→45ms, and background resource work
1.900→1.294s during the gesture. Total draw time changes2.228→2.101s while
render count changes155→161. These sampled totals describe different progressive
schedules; they are diagnostic evidence rather than a timing acceptance or a
profile of Worker/native CPU. Their separate collector receipts record complete
browser/runtime/server cleanup.

The unprofiled comparison uses three cold runs per backend/version, alternating
backend order. `navigation-comparison.json` verifies the same staged terrain,
Wasm, PNG, scenario and collectors. Only the browser SDK bundle changes;
`case.json` also records a different output-directory path. Reported means are
means across runs, including the means of individual run percentiles.

| Controlled observation, previous→candidate | Worker | Direct |
| --- | ---: | ---: |
| Mean input-to-submit |55.86→58.96ms |65.55→65.45ms |
| Mean per-run input-to-submit P95 |85.87→89.07ms |100.03→95.20ms |
| Mean render CPU |14.61→14.26ms |14.67→13.16ms |
| Initial preparation |15.59→17.64s |19.45→19.88s |
| Final convergence |7.89→6.81s |8.33→7.39s |

This establishes reduced isolated clipping cost and lower observed rendering
CPU, not an overall response improvement. Worker input waiting and initial
preparation worsen in these observations. Sampled progressive world cuts and
draw counts also differ. Full frozen-input Web replay is still needed to
separate resource knowledge, asynchronous production and dispatch effects.
Neither these measurements nor the CPU profiles meet the50ms visible-response
target. The original strict navigation check remains required; its roundtrip
membership failure must not be relabeled as successful functional acceptance.

A further prototype omitted a resident parent image when all four prepared
children were GPU-ready, restoring it immediately on eviction. Its functional
contracts pass, but three runs per backend in `navigation-frontier` show no
consistent gain over the retained candidate: mean render14.69/13.49ms and
input-to-submit59.74/65.00ms for Worker/Direct. The extra per-frame lookup is
withdrawn. Its patch, contract and measurements remain in the evidence directory;
`final-sdk-identity.json` verifies that the final bundles match `navigation-after`
exactly. All18 unprofiled runs retain only the known strict roundtrip-membership
failure, with asset integrity, endpoint deadlines and cleanup verified.

Complete `scripts/verify_baseline.sh` and `scripts/verify_sdk_release.sh` pass
with zero `warning:` matches; release verification reuses the baseline CMake
build. The Web gate passes400 checks and9 captures. Rebuilt Wasm remains500653
bytes, SHA-256 `5fd1e9cd…c8bc9`, identical to the controlled comparison's input.
The gate's captured systemd invocation and its final success/cleanup markers
establish completion even after the successful transient unit is collected;
an absent unit's default exit status alone is not accepted as evidence.
Local deployment, exact asset identities, four bounded product-entry checks and
the final process/socket audit are recorded in this iteration's
`delivery-receipt.json` and `cleanup-control-plane.json`. These engineering gates
do not change the outstanding capability acceptance above.

## Resident recovery after checked numerical goals

Evidence under `viewer_verify_output/globe_visual_20261107/` starts from
`9c3ef49`. The previous Paris UI capture has a gray region while image target
coverage is0.9333 and texture state remains refining. The UI driver deliberately
waits for90% coverage, so its success establishes control/flight behavior rather
than a complete image. Follow-up live observations distinguish numerical goals,
world-footprint preparation, GPU image residency, command submission and pixels.
They are instrumented diagnostics, not controlled performance comparisons.

The hardware observation identifies the workstation Intel/Vulkan renderer. At
camera arrival it still submits coarse coverage; the sampled frame after the UI
driver finishes uses levels12/13 and meets the original1.25px image target.
Its later submitted frames remain complete. A software-configured observation
also converges, but its first canvas read had no new command witness and read a
discarded buffer. That black capture is explicitly rejected as evidence of an
SDK blank frame. Subsequent capture requires a successful render return and the
same call's command plan. Live source bodies and schedules are not frozen, so
these observations do not prove the original gray region's cause or establish
continuous visual acceptance.

Investigation establishes a separate deterministic display defect: completing
numerical image planning disables resident-ancestor improvement of a provisional
root mapping, even while the corresponding world footprint is still preparing.
The numerical target and the displayed alias can also have different goal
descriptions for the same immutable terrain source. An uploaded ancestor must
remain usable through this interval without starting another producer.

`WorldDisplayPlan.read()` now uses the current goals checked by `collect()` when
the active render description is that exact checked array. It requires matching
source-key sets before borrowing their conservative per-mesh minimum goal level.
The GPU ancestor lookup stops at this ceiling. Unchecked new goals, another
source scope, explicit pressure cuts, capacity-coarsened rows, active capacity
blocking and retained handoffs cannot authorize this recovery. Current coarse
goals therefore remain authoritative. Existing stale-camera/provisional behavior
remains separate. This changes only the already resident whole-mesh mapping;
it creates no image request, UV partition, retained lookup cache or precision
receipt. Per-read grouping combines source identity, fallback base and the level
ceiling; checked alias grouping is built lazily only when needed.

The expanded resident coverage contract checks matrix offsets0/1/3, immutable
descriptors, checked/unchecked goals, mixed level ceilings, source mismatch,
pressure continuity, coarsening and immediate eviction. The previous SDK fails
the completed-plan recovery assertion. The real WebGL2 contract independently
checks pixels: blue root coverage becomes red resident-ancestor coverage at the
same camera while world construction is withheld; a newer coarse goal restores
blue. The source mesh occupies the ancestor's red north-west quadrant, with
green outside it, constraining the UV mapping as well as texture choice. The
test requires no I/O, unchanged world-build counts, unmet final precision while
only the ancestor is shown, no GL errors and zero retained resource credit.

The first old-SDK navigation batch collects five runs, then its third Direct
attempt ends before trusted motion. The input driver throws before the runner's
ordinary DOM capture, losing the page's failure report. That original collection
remains failed, with closed browser/server/profile resources; its underlying SDK
cause is unknown. The missing Direct observation is an explicit separate cold
repeat using the same archived SDK/Wasm/data. Successful-repeat timing does not
waive the original failure. The bounded runner now preserves available DOM on
early driver rejection before cleanup, retains the primary error, and reports a
separate capture error if the context has already gone. DevTools contracts and
a real deliberately failed preparation page constrain this path: its original
error and DOM survive, while browser, profile and fixture server still close.

The subsequent candidate collects all six cold trusted-input reverse runs.
Successful old-SDK observations comprise the initial five plus the explicit
Direct repeat. `navigation-comparison.json` keeps that sampling distinction and
the failed attempt, verifies identical scene/data/Wasm/policy, and reports these
descriptive averages of three collected runs per backend. P95 entries are means
of individual run percentiles, not a pooled percentile or compositor latency.

| Collected observation, old→candidate | Worker | Direct |
| --- | ---: | ---: |
| Mean input-to-submit |59.74→59.32ms |65.97→65.27ms |
| Mean per-run input-to-submit P95 |89.17→89.73ms |98.03→96.57ms |
| Mean render CPU |13.89→14.28ms |13.60→13.55ms |
| Initial preparation |15.85→16.02s |20.12→20.73s |
| Final convergence |6.85→6.72s |7.76→7.87s |

The mixed small timing changes do not establish an overall performance gain.
The12 collected successful observations retain only the known strict roundtrip
membership failure; the initial incomplete batch is additionally failed and is
not relabeled as closed by the canonical checker. Separate collector receipts
and the final control-plane audit establish physical process/request cleanup.
The50ms visible-response target, frozen-input Web replay and continuous visual
acceptance remain incomplete. The retained navigation failure cannot be
attributed to this repair or declared repaired without its missing evidence.

Complete baseline and SDK release gates pass with zero compiler `warning:`
matches. The Web gate passes401 checks and9 captures, including the new resident
coverage pixel contract. Verified Wasm remains500653 bytes with SHA-256
`5fd1e9cd…c8bc9`, identical to the comparison input. Final local deployment,
bounded UI/visual observations and complete process/socket cleanup are recorded
under this iteration's `delivery-receipt.json`; engineering delivery does not
waive the outstanding response, consistency or visual acceptance requirements.

### Image binding reuse on the display clock

The next iteration isolates redundant image binding work in the WebGL command
planner. `TextureStore.get()` already returns a binding relative to its requested
cell. Previously the display discarded that mapping, rebound the resolved tile,
then rebound both presentation endpoints even when all three tiles were equal.
A stable source cell therefore performed four asset-cache lookups and LRU
updates in one synchronous command. This work runs alongside live-camera
visibility and world-cut selection on the input-to-submit path.

The planner now keeps that binding when the requested and drawn cells have the
same level, matrix, row and column. Borrowing an ancestor lookup for a different
cell still rebases its UVs. A settled presentation reuses the binding only when
its resolved tile equals the submitted endpoint. Distinct fade endpoints retain
their ordered lookups and both ownership pins, including a zero-weight endpoint.
Reuse ends with the command: the next command/frame resolves physical residency
again. This adds no retained index or image cache and changes no request policy,
precision threshold, resource allowance, source format or public API.

The draw-planner contract checks source/ancestor UV transforms, equal-coordinate
descriptor copies, handoffs, fade startup and reversal, publication readiness,
LRU order, endpoint pins, same-ID physical image replacement, immediate eviction,
pending GPU images and missing-image fallback. Both successful and failed
fixtures destroy the renderer and require zero retained managed bytes. The
existing browser resident-coverage contract independently checks actual quadrant
pixels for a borrowed ancestor. Evidence for this iteration is under
`viewer_verify_output/globe_display_20261107/`; its controlled route observations
remain separate from continuous visual and visible-response acceptance.

The initial final-candidate collection completes four runs, then its third
Worker preparation exceeds the original30s deadline. Its retained DOM narrows
the state: terrain precision is met, imagery target coverage is0.4323 with7
active/209 queued image requests, and no missing-image samples or runtime errors
are reported. Runtime credit returns to zero and browser/server/profile cleanup
completes. This batch remains failed; subsequent collection does not waive it.

Independent bounded pipeline/NetLog diagnostics establish another source of
variance in the fixture: an image request spends5400ms in
`HTTP_CACHE_OPEN_OR_CREATE_ENTRY` before a roughly1ms local HTTP transaction.
CDP's cache-disabled setting still allows an entry creation to take3406ms.
These observations do not establish the original timeout's cause, because that
attempt did not record NetLog. TCP connection setup is short in the recorded
local requests, so no fixture HTTP server change is made.

The offline fixture now installs native-fetch `cache: 'no-store'` in its HTML
before loading SDK modules. Its transport, including the entry document, is
archived and hashed with the other inputs. The wrapper preserves Request
objects, headers, abort signals, caller options and returned promises. SDK image
source caching, admission and ownership still use their original bounds. A
loopback-only runner mode blocks external domain resolution; live acquisitions
and product checks keep their existing paths. The final network diagnostic
requires every image request's `DISABLE_CACHE` flag, zero image cache entry
operations and zero external TCP attempts. This does not require Network event
delivery or change the SDK's display/work clocks. The collector records its
policy and browser-runner hash. Comparisons restart with both archived and
candidate SDKs under this same declared policy; earlier/default-cache and
instrumented prototype observations are retained separately.

The no-store comparison collects all six cold runs per version with the same
collector/runner, data, Wasm, capacity,8s trusted-input route,1.25px target and
30s endpoint deadlines. It does not pool earlier observations. All12 collected
runs converge within those deadlines, have no blank/missing samples and return
managed credit to zero. The strict checker still rejects every run for
`Roundtrip changed converged sets`; progressive native input is not a frozen Web
replay. Means below average three run summaries per backend. P95 is the mean of
run percentiles, not a pooled percentile or screen latency.

| No-store comparison, old→candidate | Worker | Direct |
| --- | ---: | ---: |
| Mean render CPU |13.93→13.17ms |13.42→12.13ms |
| Mean draw-plan CPU |10.48→9.73ms |10.15→9.00ms |
| Mean input-to-submit |57.67→59.02ms |64.56→64.00ms |
| Mean per-run input-to-submit P95 |88.70→85.97ms |97.97→92.17ms |
| Initial preparation |15.85→15.74s |19.39→18.93s |
| Final convergence |6.86→7.34s |6.99→6.90s |

This establishes a bounded reduction in repeated binding work and observes
lower render CPU; it does not establish an overall interaction-response gain.
The separate sampled Worker diagnostic has160→152 render frames. Within the
display stack, binding CPU is127.20→19.20ms and cache-get CPU226.97→132.40ms.
World-cut read remains approximately5.17ms per sampled frame in both versions,
so it is still a substantial display cost. Profiling changes scheduling and is
not timing acceptance. The50ms visible-response target, original preparation
failure causes, continuous visual/gray-region acceptance and strict return-set
consistency remain open. Complete engineering gates and local deployment are
recorded separately in this iteration's `delivery-receipt.json`.

### Hierarchical live-camera frustum tests

The next iteration starts from `b0d229c`, with evidence under
`viewer_verify_output/globe_bounds_20261108/`. Live block visibility remains a
substantial part of the world-cut read. An initial prototype rejects only whole
meshes outside the frustum. Its contracts pass, but three cold runs per backend
show mean render CPU13.02→13.25ms Worker and11.97→12.44ms Direct. This prototype
does not establish a performance benefit. Its archived bundles, patch, reports
and `outside-only-review.json` remain separate from the final comparison.

The revised implementation classifies a prepared whole-mesh box against each
current frustum plane. A wholly rejected source skips its spatial block tests;
a plane that encloses the whole source is omitted from its block tests. Crossing and uncertain
planes retain the original conservative support-corner test and rounding margin.
Block facing and UV regions remain unchanged. Visible preview density is still
Infinity: this supplies no imagery precision or coarsening authorization.

The resource clock prepares six Float64 values per geometry, charged as48
disposable bytes to `surface-preview-bounds`. This applies to the non-terrain-bound
renderer; the default terrain-bound path allocates no such data. Source identity
uses both spatial blocks and faces, rather than shared UV layout. Preparation
never reads vertices or UVs, starts no I/O and changes no GPU destination quota.
Missing or reclaimed boxes use the complete original block path. Real producers
may reclaim the optional data without a retry-epoch notification. Upload failure,
cancellation, geometry/GPU retirement and teardown clear all payload/source/owner
references. The display clock does not rebuild a reclaimed box.

`bounds-probe.json` runs the real contract against the previous preview routine:
it revisits16 block boxes for an entirely rejected mesh, while the candidate
visits none. Both leave zero managed bytes. The contract also compares300
affine/perspective/globe-origin views, independently clipped triangles, contained
plane read counts, changed relief with shared UVs, refused allocation and pending
or rejected upload cleanup. The frustum contract compares800 randomized boxes
against independent corner projection and covers globe-coordinate boundary margin.

The real WebGL2 pixel contract submits one CPU-filtered draw versus three draws
left for GPU clipping in each of three views. Every RGBA byte agrees, including
two different relief surfaces sharing UVs and the immediate-reclamation fallback.
It requires a successful draw witness, no I/O/GL errors and zero retained credit.
The first standalone attempt fails only its zero-owner lookup after reclamation;
that failed receipt remains alongside the corrected runs. `pixel-contract-v3`
uses the revised plane classifier and closes its browser/profile/server.

A sampled Worker diagnostic has156→163 render frames. Within the display stack,
preview CPU is369.77→232.05ms and world-cut read824.67→694.93ms, approximately
2.37→1.42ms and5.29→4.26ms per sampled frame. Sampling affects scheduling and does
not establish unprofiled performance or visible-response acceptance.

`navigation-final-before` and `navigation-final-after` each collect three new
cold runs per backend using the same collector/runner, no-store fixture, staged
data/Wasm, precision, capacity and deadlines. They exclude the earlier prototype
and diagnostic samples. All12 runs meet endpoint precision/coverage within the
original30s ceilings, with no blank/missing samples and complete runtime/browser/
server/profile cleanup. Their independent checker still fails every run only
for `Roundtrip changed converged sets`. Progressive native inputs remain unfrozen.

| Final comparison, old→candidate | Worker | Direct |
| --- | ---: | ---: |
| Mean render CPU |12.74→11.79ms |12.18→11.63ms |
| Mean draw-plan CPU |9.49→8.51ms |9.04→8.40ms |
| Mean input-to-submit |57.41→56.61ms |64.63→64.30ms |
| Mean per-run input-to-submit P95 |84.90→83.67ms |97.23→99.37ms |
| Initial preparation |15.68→16.51s |20.06→19.24s |
| Final convergence |7.36→7.52s |7.81→6.80s |

These are means of three run summaries; P95 is not a pooled percentile or screen
latency. The observations support reduced display CPU, not a material overall
response gain. Direct input P95 and Worker preparation/convergence worsen. The
50ms visible-response target, full frozen-input Web replay, strict return-set
consistency, continuous visual/gray-region acceptance and both original
preparation failure causes remain open. `navigation-final-comparison.json` and
`navigation-final-acceptance.json` retain exact inputs, original strict failures
and all per-run measurements.

All12 initial endpoint memberships match each other, as do all12 returned
endpoint memberships. Those two endpoint sets still differ (terrain1361→1371,
internal imagery428→432), so this observation does not waive strict roundtrip
acceptance or demonstrate a full frozen-input Web replay. The12 returned native
selection metadata digests are distinct despite equal memberships: indexed
resource knowledge remains unfrozen. These digests do not identify full source
payloads or pixels and do not by themselves explain a display defect.

The first full baseline attempt stops when the pinned Wasm image's Node12.22.9
parses optional chaining in the new test fixtures. Host-only focused checks had
missed this environment constraint. The fixture syntax is corrected without
changing SDK bundles, and the renderer, projection and facing focused checks
pass in that actual container. `baseline-gate-node-syntax.log` and
`gate-failure-node-syntax.json` retain the failed invocation and its completed
display/container cleanup; it is not relabeled as a passing run.

The corrected full baseline passes. Its release attempt then stops at
`initial_world_memory_ownership`: the independent Web capture oracle omits the
new arrays, leaving7968 bytes unaccounted (166 meshes ×48 bytes). The ledger's
preview owner reports exactly7968 resident bytes, with no reserved/retired credit;
the new pixel check has already passed. `web-sdk-memory-oracle` and
`gate-failure-memory-oracle.json` preserve this failed run and its completed
display/container cleanup.

Capture now sums actual box array byte lengths from resident and still-borrowed
retired geometry at the same synchronous submitted-state observation. It checks
that total against the preview lease and retains the original exact whole-ledger
equality and budget assertions. A successful display has drained allocation
submissions; pending upload ownership is independently covered by the renderer
contract. No SDK bundle changes for either fixture correction.

The final complete SDK release gate passes, including402 Web checks and9
captures, native/Wasm verification, SDK release packaging and product-site
packaging. The earlier complete baseline is reused after checking1950 tracked
and new source files: only the Web capture fixture and capability documentation
may differ. This is recorded in `baseline-reuse-proof.json`; it is not described
as a new baseline run after the fixture correction. Both accepted aggregate logs
contain zero compiler `warning:` matches. Wasm remains500653 bytes, SHA-256
`5fd1e9cd…c8bc9`, and SDK bundles still match the final controlled comparison.
Local deployment, four bounded product-entry checks and final resource/socket
cleanup are recorded separately in `delivery-receipt.json` and
`cleanup-control-plane.json`. These engineering gates do not change the open
capability acceptance above.

## Fixed-input Web isolation

This verification milestone starts from `117b0c4`. It supplies a private full
LOD-metadata Web replay for isolation. Architecture, commands and test boundaries are recorded in
[SDK_INPUT_REPLAY.md](SDK_INPUT_REPLAY.md); evidence is under
`viewer_verify_output/globe_input_replay_20261108/`.

Three retained-cache reverse passes per production backend still change consumed
metadata during the third motion (three distinct input digests each). Normal
initial and returned sets can differ while source bytes remain unchanged.
The fresh Native SDK capture supplies8 roots,3120 detail-ready entries and7243
height ranges; its17 frozen poses meet the target and have equal endpoint sets.
The original desktop runtime still stops at pose1 and is retained as incomplete.

Cold substitution of that complete metadata reaches the1371-fragment core target
but misses30s Web preparation while real production/publication catches up.
That failure remains `replay-v1`; it is not repaired by relabeling a later warm
run. The replay now separates ordinary bounded discovery from an idle installation
boundary and the original bounded endpoint observations. Production routines,
precision, capacity, image/UV ownership and GPU receipts remain active.

The first full Web pilot (`replay-v2`) reaches the same1371-fragment frozen Native
visible target on both backends, with equal first/last terrain and imagery sets.
Independent raw pixel analysis also finds identical endpoint images. This supports
repeatable selector targets for this fixture once its metadata is held fixed;
the supplied readiness is counterfactual, while actual Web payload production
still evolves. This does not prove ordinary progressive publication correct.

The final four source-linked runs all preserve that full input, meet the frozen
Native1371-fragment target and retain equal first/last terrain and imagery sets
under the original precision and per-stage deadlines. Three pairs have identical
decoded RGBA endpoints. One Direct pair differs at one pixel (three channels,
maximum delta2), so strict visual replay acceptance fails. Its recorded public
views agree. The failure is retained after replacing encoded-PNG equality with
full decoded-RGBA comparison; tests also reject alpha-only changes and accept
equivalent compression/RGB encodings.

Two additional Direct runs with ordered command and CPU-geometry fingerprints
reproduce one single-pixel variation despite matching recorded matrices and1409
commands. Those fingerprints do not identify all GPU index/image bytes, so a
driver or renderer cause is not established. See `direct-1-pixel-diagnostic.json`,
`replay-final-rgba-acceptance.json` and `render-diagnostic-analysis.json`.
The next two Direct diagnostics also match geometry GPU-buffer fingerprints and
reproduce one single-pixel variation. Two further runs add full imagery-mip and
sampler fingerprints; both match and have equal pixels. These readbacks add
observer cost and do not establish the missing texture identity in a failed
sample or constitute a repair. `render-diagnostic-v2-analysis.json` and
`render-diagnostic-v3-analysis.json` retain these distinct observations.
Engineering delivery and further diagnostic limits are recorded separately in
this iteration's `delivery-receipt.json`. Full frozen-state and continuous visual
acceptance, normal streaming return equality and the50ms response target remain
open; this instrumented test build supplies no product timing acceptance.

## Imagery capacity notification handoff

The first complete baseline for the replay tooling passes, but its subsequent
release gate stops in the existing2MiB ordered-handoff contract. The Direct
intermediate surface has ready imagery payloads yet incomplete planning, with
no queued work. Its recorded capacity wait is revision628 while the ledger has
already advanced to685. Original logs and completed display/container cleanup
remain in `gate-failure-ordered-handoff.json`; this failure is not a passing gate.

The runtime consumer can register an asynchronous imagery refusal after the
producer's final disposer returns a predecessor's credit. The ledger's
notification has already run without that wait. Producer receipts preserve
the earlier revision for genuine refunds/eligibility changes, but the consumer
previously depended entirely on a later notification. A deterministic runtime
test reproduces the lost wake before the fix (`imagery-wake-before.log`).

The consumer now checks the receipt again when the request completes and asks
for one existing coalesced continuation if capacity has already changed.
Unchanged/self-refund receipts keep their current revision and remain parked.
The ledger, actual admission, displayed owner, budgets, precision, ABI and
Worker protocol stay unchanged; this is an SDK runtime repair shared by clients.

The new test covers early refund, eligibility and limit changes, plus unchanged
capacity followed by a later refund, through both runtime backend branches.
Host and pinned Node12.22.9 runtime checks pass, as do three uninstrumented real
Wasm Direct/Worker ordered-handoff runs with the original2MiB budget and3s
barrier. Five earlier instrumented trace runs did not reproduce the gate failure
and are retained as diagnostics, not repair evidence. `imagery-wake-proof.json`
links the independent counterexample, source hashes and original failure.
The single-pixel replay variation remains a separate unresolved observation.

A fresh full baseline and SDK release gate pass after this repair, including
402 Web checks and9 captures, with zero compiler `warning:` matches. The
accepted logs are `baseline-gate-repaired.log` and `release-gate-repaired.log`;
the first baseline is not reused after the SDK change. All17 changed source/test
and documentation files match the gate's recorded inputs at completion.
`gate-cleanup-control-plane.json` confirms all gate resources closed and the
original manual service remained running during verification. Final commits,
local deployment and post-deployment checks are recorded in `delivery-receipt.json`.

Four fresh repaired replay runs (two per backend) pass the independent complete
input, Native1371-fragment target, original precision/deadline and exact endpoint
RGBA checks. All eight endpoint images have the same decoded hash,
`1ba6783c…6190`. Evidence is `replay-repaired-final-acceptance.json` and
`functional-isolation-repaired.json`. This is a passing instrumented isolation
case. It does not prove the earlier single-pixel cause resolved, ordinary
streaming return equality, continuous visual quality or50ms visible response.

## Browser display-clock ownership

Evidence root: `viewer_verify_output/globe_dispatch_20261108/`, starting from
`fadf728`. Fresh Worker/Direct CPU diagnostics reproduce input-to-apply P95 of
68.2/74.1ms. The bounded dispatch observer then separates browser receipt,
SDK application and command submission: received input waits 26.7/32.8ms on
average before application, with only 5.6/7.2ms of observed synchronous background
work inside that wait. The observer does not cover every asynchronous
continuation and is excluded from performance acceptance.

The apparent RAF callback timestamps in the first trace are actually timestamps
made by the runtime's 16ms fallback timer. Standard HTML canvas has no frame
methods; the browser entry previously did not supply a host scheduler. The
manual application and release fixtures patched their canvases, while the
controlled benchmark did not. `frame-source-proof.json` executes both archived
and current browser creation policies through the real runtime constructor:
the old policy requests one 16ms timer and no native frame; the new policy
requests/cancels one native frame and leaves no handles. The original trace is
retained; `dispatch-before-summary-v2.json` reclassifies its callback source.

The browser adapter now binds request/cancellation from the canvas's owning
Window. The shared runtime accepts that matched platform pair and keeps the
portable coordinator independent of DOM APIs. Standard canvas objects are not
modified. Application and Browser test-page frame patches are removed; their
image adapters retain their separate responsibilities. Explicit platform
schedulers must supply both callbacks. Mini Program keeps its existing canvas
clock and the direct runtime retains its timer fallback. Diagnostic snapshots
identify the chosen host.

`browser_frame_scheduler_contract` fails on the former entry and passes on the
repair. It exercises actual entry-policy propagation, owning-realm binding,
zero-valued handles, background progress with display withheld, pause/resume,
late cancelled callbacks, destruction, malformed hosts/pairs and explicit custom
ownership. Pinned Node12 viewer/runtime/coordinator and package-isolation checks
pass. The first host package-structure invocation hit sandbox `spawnSync EPERM`;
its log is preserved, and the fixed-image check passes without a code workaround.

The repaired diagnostic reduces received-to-applied queue means to 2.2/3.2ms.
This supports the host-clock diagnosis, not a product latency claim. The fresh
unprofiled comparison then collects three cold runs per backend/version:

| Observation | Worker before→after | Direct before→after |
| --- | ---: | ---: |
| Mean input-to-apply | 43.12→17.40ms | 50.75→19.53ms |
| Mean per-run input-to-apply P95 | 65.27→32.33ms | 73.70→33.37ms |
| Mean input-to-submit | 57.29→28.89ms | 63.57→30.21ms |
| Mean per-run input-to-submit P95 | 86.93→47.43ms | 93.80→48.00ms |
| Initial preparation | 15.16→19.18s | 20.04→22.93s |
| Final convergence | 7.47→8.92s | 7.00→9.53s |

These are means of run summaries/percentiles, not pooled or visible-response
percentiles. All 12 runs meet the original precision, capacity and 30s deadlines
with clean teardown, identical initial memberships across versions and identical
returned memberships across versions. Initial and returned memberships still
differ under progressive metadata, so the independent strict check fails all 12
only for `Roundtrip changed converged sets`. Only the staged SDK host bundle and
declared snapshot/output paths differ; Wasm, Worker bundle, data and collector
remain equal. `navigation-comparison.json` and `navigation-acceptance.json`
retain the complete observations and scope.

Default SDK consumers gain native frame delivery, while initial preparation and
final convergence worsen in this comparison. The existing manual application
already supplied native callbacks, so these figures do not demonstrate a
corresponding manual-product speedup. Submission P95 below 50ms does not certify
the 50ms visible-response target. Native browser performance now has a declared
baseline; continuous presentation, source-varying imagery, normal return-set
equality and historical failure causes remain open.

Four fresh fixed-LOD-metadata replay runs (two per backend) pass independent
source, Native-target and endpoint-pixel checks using the new host clock. All
return to the 1371-surface Native visible target; every endpoint has decoded
RGBA SHA-256 `1ba6783cfbbe8b9988167b7df9c3395ac762a248beac996e8247c162908a6190`.
The private replay build remains counterfactual evidence, excluded from product
timings and deployment. It does not explain the earlier isolated pixel variation.

Fresh `verify_baseline.sh` and `verify_sdk_release.sh` pass with zero compiler
warnings, 402 Web checks and nine captures. The public `FrameStatistics`
declaration includes the host-clock enum; that declaration was added before the
release/package phase, with the original gate snapshot and amendment retained.
Planar and globe-tour page bundles also build. Production Wasm remains 500653
bytes with SHA-256 `5fd1e9cde3886994cbff294a12c9769029b5279ff106280831555eb6c7fc8bc9`;
the C++ core, ABI and Worker protocol do not change. Gate cleanup closes all six
owned collector groups and the browser/display runtime while preserving the
existing manual service. Evidence and original failed checks remain under the
declared evidence root.

## Repeated immutable source identity on display

Evidence root: `viewer_verify_output/globe_source_group_20261108/`, starting
from `970c304`. Both versions use the native Window display clock. The preceding
normal-interval prototypes under `globe_draw_plan_20261108/` retain correct
fixed-input visibility/pixels and reduce sampled preview CPU work, but do not
establish a consistent interaction/convergence benefit. They were archived and
removed from the active source; no prototype was deployed. Their nine collector
groups, queries, profiles and test runtimes have a control-plane cleanup receipt.

A separate bounded GPU diagnostic in that reverse-navigation case observes only
five Worker/two Direct new-camera render attempts blocked at a pending fence.
Received-to-applied input means are 1.85/3.18ms. This does not justify relaxing
the GPU queue/ownership constraints. The GPU query interval spans surface
planning/command issue and may include issue gaps; it is not isolated GPU busy
time or compositor presentation. That observation is not generalized to rapid
zoom or other scenes.

The change reduces transient source serialization in `WorldDisplayPlan.read()`.
Each prepared cut can lend the canonical string already in its source set when
an owned row proves the same complete descriptor. The cut stores two references
inside its existing funded metadata header, with no new payload, retained index
or ownership loan. Construction requires the first owned row to serialize to
the sole canonical source key. This proof certifies source identity, never GPU
readiness or permission to publish an image group. Every display read compares
source tile level, matrix, row and column; geometry/position/UV IDs; index range, vertex count,
flags and every origin component before borrowing that string. Missing,
multi-source or changed proofs use the original key serializer and set
membership. Within a read, repeated base-source cells also avoid constructing
the same string again. Image goals and packet transfer offsets retain their
separate roles, and the minimum requested image level still visits every row.

The first within-read variant reduces 200 repeated-cell serializations to two
in a fixture, but actual source-key sampling remains nearly unchanged because
the real workload mostly pays once per mesh. It is retained as the first
candidate, not treated as end-to-end acceptance. The prepared-cut regression
then reproduces two serializations on that path and zero after preparation.
It checks both candidate and submitted/coarse cuts, the unchanged 3072-byte
quote for two fixture cuts, retention through retirement and reference clearing
after the last display borrower. It also verifies each
source component, coordinate-equal copies, zero/absent normalization, image-goal
and transfer-offset independence, multi-source meshes and in-place replacement
between reads. No extra buffer, topology progress, image request,
precision/capacity change or cache/LRU shortcut is introduced. Pinned Node12
renderer ownership/coverage and package-isolation checks pass. The Web
application, frozen projection oracle, C++/Wasm and Worker protocol remain
unchanged. End-to-end timing and fixed-input visual evidence retain separate
acceptance scopes.

Prepared-cut CPU/pipeline diagnostics then observe sampled world-read time per
submitted frame changing from 4.465/4.349ms to 3.862/4.008ms for Worker/Direct.
Sampled source serialization inside display changes from 0.448/0.496ms to
0.063ms/not sampled; absence of a sample is not zero execution time. Total
sampled surface-draw time changes from 10.367/9.865ms to 10.128/9.586ms.
These main-thread observations isolate a smaller hot path, not compositor
latency, a completed response target or common frozen resource state. The
within-read-only candidate and its measurements remain in `candidate-v1/`,
`profile-after/` and `navigation-after/`; the prepared candidate uses separate
`profile-prepared/` and `navigation-prepared/` evidence.

The fresh unprofiled comparison uses three cold runs per backend/version. Only
the SDK host bundle and declared case snapshot/output paths differ; Worker,
Wasm, data, route, precision, capacity, collector and runner remain equal.
Values below are means of per-run summaries/percentiles, not pooled percentiles:

| Observation | Worker before→after | Direct before→after |
| --- | ---: | ---: |
| Mean input-to-submit | 28.28→28.14ms | 30.21→29.34ms |
| Mean per-run input-to-submit P95 | 48.97→48.60ms | 57.20→47.00ms |
| Mean render | 10.732→10.445ms | 9.945→9.495ms |
| Initial preparation | 20.436→18.404s | 21.963→25.081s |
| Final convergence | 7.713→8.149s | 8.514→8.562s |

All twelve collections meet their original precision/capacity/deadlines and
close their runtimes. All initial memberships match across runs, and all
returned memberships match across runs. The initial/returned progressive sets
still differ (1361→1371 terrain and 428→432 imagery), so independent strict
acceptance fails all twelve only for `Roundtrip changed converged sets`. Those
failures remain visible. The source metadata and complete rendering state are
not frozen by this ordinary collection.

This change reduces display CPU work without an extra payload/index grant.
Worker response changes are small; Direct's observed P95 improves, while its
preparation mean worsens by about three seconds. The data does not establish a
consistent loading benefit or the 50ms visible-response target. Upload/display
arbitration, input delivery, progressive metadata convergence and continuous
presentation remain open work.

Four fresh fixed-LOD-metadata replay runs (two per backend) independently pass
source, Native-target and endpoint-pixel checks for the prepared candidate.
Every endpoint returns the same 1371-surface Native visible target and decoded
RGBA SHA-256 `1ba6783cfbbe8b9988167b7df9c3395ac762a248beac996e8247c162908a6190`.
The replay's consumed, accepted and presented input digests agree, and all four
runtimes close with zero managed bytes. This private full-metadata build remains
counterfactual correctness evidence, excluded from product timing and deployment;
it does not establish continuous presentation or explain earlier pixel variation.

Fresh `verify_baseline.sh` and `verify_sdk_release.sh` pass with zero compiler
warnings, 402 Web checks and nine captures. The tested implementation and
regression files remain unchanged through both gates. Production Wasm remains
500653 bytes with SHA-256 `5fd1e9cde3886994cbff294a12c9769029b5279ff106280831555eb6c7fc8bc9`.
Gate cleanup verifies that all seven collector groups (28 runs), browsers,
profiles, temporary servers, display and containers have stopped, while the
existing manual18766 service and its six declared assets remain unchanged.

## Adopted encoded inputs and sparse coverage

Evidence root: `viewer_verify_output/globe_image_churn_20261108/`, starting
from `dc8c70e`. Preparation traces show repeated successful responses and
cancelled decoders on still-current image targets, including up to 165 requests
for one image in a preceding Direct diagnostic. This is not evidence of network
timeouts. A new bounded observer records actual cache deletions and their live
target/decoder roles, without retaining assets or querying readiness again.

`EncodedSourceCache.take()` transfers optional encoded bytes into a funded
ordinary input and removes the optional row when adoption completes. The sparse
coverage gate previously recognized only the optional row. Its disappearance
withdrew the fine group's offer even though its cache entry still owned the
same downloaded source. The next frontier pass could then delete that entry
and close its current decoder, causing another download and preparation.

`coverageInputReady()` now recognizes encoded bytes or pixels already owned by
the live cache entry as well as an unclaimed completed optional source. This
preserves the existing offer after adoption; it does not grant GPU readiness,
UV credit, sibling completeness, publication or a different resource budget.
Headers alone still cannot skip cold coverage. Source replacement, obsolete
inputs, failed preparation and GPU receipts retain their existing lifecycle.

The regression takes actual prefetched bytes through funded adoption, a
frontier refresh, a live decoder and ready pixels while the intermediate image
is absent. It requires the same cache entry to survive, GPU readiness to remain
false, and explicit retirement to dispose source/pixels and all credit. Its
first assertion mistakenly inspected missing network-request children rather
than the complete group; those failed attempts remain recorded and are excluded
from the corrected red/green evidence in `regression-discovery.json`. Pinned
Node12 encoded-input, renderer, trace-restoration and package-boundary checks pass.

One fresh diagnostic route per backend/version uses identical Wasm, Worker,
probe, data, precision, capacities and deadlines. Only the SDK host bundle and
declared case/output paths differ. During preparation:

| Observation | Worker before→after | Direct before→after |
| --- | ---: | ---: |
| Still-target input deletions | 353→5 | 216→0 |
| Still-target decoders retired | 80→2 | 11→0 |
| Requests beyond unique image keys | 313→4 | 216→1 |
| Diagnostic preparation | 23.470→18.512s | 22.232→22.640s |

All four routes meet the original deadlines and close with zero managed bytes.
The remaining Worker retirements are not declared solved. These instrumented
observations show less repeated work, without establishing a general loading
or interaction speedup. Strict ordinary-stream acceptance still fails all four
for `Roundtrip changed converged sets`; the failure remains visible. The
single-PNG fixture does not establish source-varying imagery correctness or
continuous visual quality.

The fresh unprofiled trusted-input comparison has three cold runs per backend
and version. Values are means of per-run summaries/percentiles, not pooled
percentiles or visible response latency:

| Observation | Worker before→after | Direct before→after |
| --- | ---: | ---: |
| Mean input-to-submit | 28.336→27.845ms | 30.061→29.006ms |
| Mean per-run input-to-submit P95 | 51.867→48.967ms | 47.433→53.000ms |
| Mean render | 10.755→10.277ms | 9.547→9.454ms |
| Initial preparation | 20.182→18.593s | 21.585→22.415s |
| Final convergence | 6.862→9.800s | 8.361→8.258s |

All twelve collections meet original precision, capacity and deadlines and
close their runtimes. Initial memberships and consumed input digest agree
across all twelve. Returned inputs are progressive and differ; one candidate
Direct run ends at1367 terrain/431 internal image nodes, while the other eleven
end at1371/432. Physical target/presented images remain384/383 in every run.
Thus the returned memberships are not all equal across versions, and strict
ordinary-stream acceptance fails all twelve for `Roundtrip changed converged
sets`. This comparison cannot certify a common frozen return state or an
overall speedup. The longer Worker convergence, Direct preparation and Direct
submission P95 remain explicit adverse observations. The correction preserves
funded input progress and reduces measured rework; a general performance gain
and the broader visual/streaming acceptance remain unproven.

Four fresh fixed-LOD-metadata replay runs pass independent source, Native-target
and endpoint-pixel checks. All return to the1371-surface Native visible target,
with identical decoded RGBA SHA-256
`1ba6783cfbbe8b9988167b7df9c3395ac762a248beac996e8247c162908a6190`.
Consumed, accepted and presented input digests agree; all four runtimes close
with zero managed bytes. This private metadata replay is counterfactual
correctness evidence, excluded from product timing and deployment. It does not
prove a complete frozen rendering state, continuous visual quality or the cause
of historical pixel variation.

Fresh `verify_baseline.sh` and `verify_sdk_release.sh` pass with zero compiler
warnings, 402 Web checks and nine captures. All six implementation,
verification and documentation inputs remain unchanged through both gates.
Production Wasm remains500653 bytes with SHA-256
`5fd1e9cde3886994cbff294a12c9769029b5279ff106280831555eb6c7fc8bc9`.
Gate cleanup verifies all five collector groups (20 runs), browser profiles,
temporary servers, display and test containers have stopped, while the existing
manual18766 service and six declared assets remain unchanged.

## Returning Native model owners and endpoint readiness

Evidence root: `viewer_verify_output/globe_ready_tail_20261108/`, starting
from `154db09`. The preceding delivery retains a premature Paris capture with
large regions without visible image detail in `globe_image_churn_20261108/visual-review-initial.json`.
Its UI driver accepted cached-image coverage and swallowed the wait timeout,
while the SDK and application still reported refining/loading. A separate
bounded diagnostic reaches aggregate `scene.ready` about3.4s after its initial
cache-coverage observation and then captures complete Paris imagery. The
original failure remains visible; this does not explain the historical isolated
pixel variation or prove every-frame visual quality.

The canonical `product_ui_driver.js` now requires the public SDK scene to become
ready within its original35s destination window. A timeout fails the capture.
It records control completion separately from scene readiness/status, including
false readiness on the failure path. Two bounded canonical entry checks pass;
the globe capture records ready/settled and was visually inspected. Aggregate
readiness is a necessary capture condition, not an independent pixel oracle or
compositor timing measurement. The Web application remains a thin consumer.

Tail statistics previously showed more model updates, but update counts alone
cannot distinguish new geometry from duplicate work. An opt-in Direct probe
therefore observes successful `NativeMeasurementProduction.bindModel()` calls,
keeping bounded scalar entry/resource/UV identities and phase times. It neither
retains payloads/loans nor advances readiness. It preserves return values,
exceptions, real binding when full and method restoration; its regression checks
these contracts. Worker identities remain explicitly unobserved by this
main-thread probe. Its diagnostic timings are excluded from performance acceptance.

The first real route observes92 position/UV resource pairs starting a second
Native model. There are1909 live models at closure for1822 observed unique
pairs, with no pressure reclamation. Cached geometry can return in a fresh host
wrapper; the old model still has an owner, but the wrapper has no model symbol.
The earlier lookup only used that symbol and reused other models' UV layouts.

Model lookup now uses the existing per-layout set to find a completed live
model of the exact immutable Native resource in the same ABI/context, then binds
the new owned wrapper. Wrapper and draw source IDs must agree. A distinct
geometry source still creates its own model while optionally sharing a compatible
layout. This introduces no retained index, copied source descriptor, payload,
memory allowance or shared unfinished model task. It retains each geometry
owner, active-reader protection, LRU touches and optional pressure reclamation;
projection measurements remain separate per-view work.

A real Wasm regression fails when a returning owned wrapper creates another
Native model, then passes with the same entry and unchanged Native payload bytes.
It verifies wrong source rejection, original/refused/returning owner retirement,
active-reader pressure protection, post-pressure rebinding and final release.
Low-level fixture wrappers now carry their explicit immutable source IDs.
Pinned Node12 actual Native canonical-measurement, handoff/reclamation, renderer,
probe and package-boundary checks pass.

Two Direct diagnostic routes preserve Wasm, data, scene, precision, capacity and
deadlines. Repeated resource pairs change92→2 and alias bindings7→379. Total
model constructions nevertheless change1914→1963, while observed unique source
pairs change1822→1961. Progressive/intermediate source states are not frozen;
the total diagnostic route changes35.195→41.941s. Thus fewer duplicate identities
do not establish a loading or interaction speedup. The remaining two repeated
pairs require lifetime interpretation and are not declared resolved. Both
routes finish within original deadlines and close with zero managed bytes.

Fresh unprofiled trusted-input measurements use three cold runs per
backend/version, with the same native Window clock, data, Wasm, route,
precision, capacities, collector and runner. Host and Worker bundles both change
because they share Native preparation. Values are means of per-run summaries
or percentiles, not pooled percentiles or visible response latency:

| Observation | Worker before→after | Direct before→after |
| --- | ---: | ---: |
| Mean input-to-submit | 28.502→27.337ms | 28.775→29.798ms |
| Mean per-run input-to-submit P95 | 49.333→47.900ms | 46.333→54.067ms |
| Mean render | 10.534→10.185ms | 9.598→9.616ms |
| Initial preparation | 19.096→18.437s | 23.253→21.290s |
| Final convergence | 7.956→7.070s | 9.202→8.438s |

All twelve collections meet original precision/capacity/deadlines and close
their runtimes. Initial memberships match across versions, and returned
memberships also match across versions. Initial/returned progressive sets
remain1361→1371 terrain and428→432 imagery, so strict acceptance still fails
all twelve for `Roundtrip changed converged sets`. Common memberships do not
freeze progressive input identity or every rendering resource. The observed
Direct submit P95 increase remains adverse evidence; no general interaction or
compositor benefit is claimed from this cohort.

Four fresh fixed-LOD-metadata runs independently pass source, Native-target and
endpoint-pixel checks. Every endpoint matches the1371-surface Native visible
target and decoded RGBA SHA-256
`1ba6783cfbbe8b9988167b7df9c3395ac762a248beac996e8247c162908a6190`.
All four close with zero managed bytes. The private replay stays outside product
timing and deployment, and does not establish a fully frozen rendering state,
source-varying imagery correctness or continuous visual acceptance.

An additional unprofiled Direct cohort interleaves old/new/new/old SDK snapshots
to check the unfavorable submit P95 observation. Its individual P95 values are
46.7/44.7/50.4/46.8ms. Means of the two per-run P95 values are46.750→47.550ms,
while mean submission changes28.103→29.256ms. Preparation changes20.667→20.854s
and final convergence8.613→7.310s. This cohort remains separate from the original
twelve; neither is discarded or pooled into a preferred percentile. All four
meet original deadlines and close their runtimes, with strict return-set
acceptance still failed. Direct tail timing varies; these observations do not
prove a consistent responsiveness benefit or the50ms visible-response target.

Fresh full `verify_baseline.sh` and `verify_sdk_release.sh` gates pass with no
`warning:` matches in either log. The Web gate passes402 checks and9 captures.
Control-plane cleanup confirms all nine collector groups (22 runs), canonical
UI browsers/profiles, gate display and test containers have stopped, while the
existing manual18766 service and its six declared assets remain unchanged.
These are engineering gates; ordinary streaming return equality, continuous
visual acceptance, the remaining repeated identities and historical preparation
failures remain open.

## Scalar projection hints on the Direct work path

Evidence root: `viewer_verify_output/globe_direct_dispatch_20261108/`, starting
from `dca947b`. The prior model-identity diagnostic records no bindings during
motion, so binding counts cannot explain that route's Direct input tail. A fresh
Direct main-thread profile instead attributes754.665ms to `projectedViewChange`
during the eight-second trusted-input motion. This scheduling hint runs in the
synchronous entry of shared imagery preparation, before its regular cooperative
work boundary; it is not an SSE or display-readiness acceptance test.

A separate bounded numeric observer records browser receipt, actual input
application, frame/render delivery and the synchronous `prepareImagery` prefix.
Its262144-byte storage is funded inside the existing resource limit. It retains
no source payload, does not advance work/readiness, and returns the original
preparation promise. The prefix ends at the first async suspension and includes
other entry work; it is not exclusive hint CPU. Later async continuations and
compositor presentation are not fully observed. Both diagnostic collectors close
their browser, runtime, temporary server and profiles.

The projection hint now uses scalar centroid/projection/derivative arithmetic
and two scratch samples local to one synchronous call. It still visits every
eligible source/block, applies all six inclusive clip planes, compares both
views, sorts the same density-ratio population and uses the same motion,
ratio/median and newly-entered thresholds. Arithmetic retains JavaScript Number
precision and the original operation order. Local position/face references do
not outlive the call. This removes per-block vectors, sample objects and
callbacks without a persistent cache, copied input, new payload/grant, changed
planning policy or relaxed GPU/publication dependency. The shared Worker and
Mini Program paths use the same function; the Web application is unchanged.

The registered analytical contract checks density/motion thresholds, the upper
median and largest-ratio constraint, six clip boundaries, points behind the eye,
perspective derivatives, source origins and missing inputs. The contract passes
both implementations. A separate fixed-seed Node12 comparison with the archived
original classifies20080 matrix/source cases identically, including extreme and
non-finite projection coefficients. This validates the returned hint decisions
for those cases, not every scene or the independent precision oracle. Pinned
Node12 scheduling, renderer, runtime and standalone package-boundary checks pass.
The frozen facing oracle, C++ core, Wasm, ABI and Worker protocol are unchanged.

The candidate diagnostic attributes353.108ms to the hint. The separately observed
synchronous prefix changes from70 calls averaging12.344ms (P9520.5ms,
maximum24.1ms) to77 calls averaging5.387ms (P958.3ms, maximum13.3ms).
Its maximum still exceeds a4ms slice. Observed input receive-to-apply queue means
change3.677→2.609ms, while delivery means change15.963→17.813ms and subsequent
draw means9.707→10.127ms. The original and candidate traverse unfrozen progressive
source states, with different frame/call counts. These diagnostic reductions do
not establish overall response improvement or the50ms visible-response target;
unprofiled timing and fixed-input correctness remain separate evidence.

The unprofiled comparison uses three cold runs per backend/version in
old/new/new/old/old/new group order. Each group runs Worker then Direct, each
with a fresh browser/profile/runtime. Collector, runner, native Window clock,
scene, terrain, PNG, Wasm, precision, capacities and original deadlines agree;
only case snapshot/output paths and Host/Worker SDK bundles differ. Values are
means of three per-run summaries/percentiles, not pooled percentiles:

| Observation | Worker before→after | Direct before→after |
| --- | ---: | ---: |
| Mean input-to-apply | 16.417→17.168ms | 18.251→19.141ms |
| Mean input-to-submit | 27.892→28.485ms | 28.025→29.256ms |
| Mean per-run input-to-submit P95 | 50.133→48.467ms | 45.200→44.833ms |
| Mean render | 10.920→10.151ms | 9.728→9.604ms |
| Initial preparation | 17.819→19.499s | 22.108→22.334s |
| Final convergence | 8.198→7.284s | 8.651→10.579s |

All twelve collections meet the original deadlines and close their runtimes.
Independent strict acceptance still fails every run only for
`Roundtrip changed converged sets`. Initial memberships match across all runs,
and returned memberships match across all runs, while progressive input metadata
remains unfrozen. The higher submission means, longer preparation and longer
Direct convergence remain adverse evidence. The small submit-P95 changes do not
establish a consistent interaction gain or the50ms visible-response target.
The demonstrated improvement is the smaller synchronous hint cost; product-wide
loading, interaction and continuous visual acceptance remain incomplete.

Four separate fixed-LOD-metadata runs independently pass source linkage, the
Native1371-surface visible target and exact decoded endpoint RGBA checks. Every
endpoint has SHA-256
`1ba6783cfbbe8b9988167b7df9c3395ac762a248beac996e8247c162908a6190`.
All four runtimes close with zero managed bytes. This private replay remains
outside product timing and deployment; it does not freeze every rendering
resource, explain historical isolated pixel variation, or establish continuous
source-varying imagery quality. All eleven collector groups (20 runs) have
closed their temporary servers, clients and profiles before the full gates.

Fresh full `verify_baseline.sh` and `verify_sdk_release.sh` gates pass with no
compiler `warning:` matches. The Web gate passes402 checks and9 captures.
Control-plane cleanup confirms the eleven collector groups, gate display,
browsers/profiles and test containers stopped, with the existing manual18766
service and six declared assets preserved. Production Wasm remains500653 bytes,
SHA-256 `5fd1e9cde3886994cbff294a12c9769029b5279ff106280831555eb6c7fc8bc9`.
The current preparation-work CPU totals cover the slice body and omit the
synchronous prefix; that observability/budget gap remains work to do alongside
ordinary return equality, continuous varied-image quality and visible latency.

## Owned projection checkpoints and complete entry accounting

Evidence root: `viewer_verify_output/globe_projection_budget_20261108/`, starting
from `ac702ed`. The prior scalar hint still executes before the regular
cooperative boundary. Its largest observed synchronous prefix is13.3ms, and
the previous preparation-work totals omit that entry altogether. The new stage
addresses that scheduling and observability gap in the shared SDK implementation;
the Web application is unchanged.

```mermaid
flowchart LR
    Request[Current request and admission grants] --> Checkpoint[Owned source and projection checkpoint]
    Checkpoint --> Slice[Remaining entry time and finite traversal steps]
    Slice -->|pending| Checkpoint
    Slice --> Epoch[Actual captured view and source revision]
    Request -->|current capacity and grants| Epoch
    Epoch --> Native[Native fitting and publication receipts]
```

Projection traversal is a resumable iterator. Each checkpoint processes at most
16 source blocks, with at most256 checkpoints per invocation and the remainder
of the original4ms entry deadline. Missing sources also yield. Borrowed position
and face views are reacquired after each chunk, so Wasm memory growth cannot
silently erase later samples. Minimum/maximum ratios and a strict-majority count
give the same upper-median decision without retaining/sorting a ratio array.
An indeterminate infinite/infinite ratio now requests conservative rebasing
instead of accepting the old unordered-NaN classification. This is a scheduling
hint; Native precision acceptance and the frozen facing oracle do not change.

One checkpoint holds its complete immutable source through the existing source
loan. It survives newer pointer revisions without restarting every slice, keeps
its actual camera/viewport/projection identity, and never retains the old
request's allocation grants. A completed checkpoint transfers that same loan to
a newly created epoch; a continuing epoch releases the temporary loan. Hard
cancellation, candidate discard, production reset and failure close the iterator
and loan. Compatible same-view epochs and protected candidates keep their
existing coarsening decision without calculating an unused hint. The completed
cache has one weak source identity and cannot retain source payloads. No image,
geometry, UV, GPU-publication or resource-capacity allowance is relaxed.

The synchronous entry is now included in `preparationWork.cpuMs`, `slices` and
`stages.entry`. Consequently those totals cannot be compared directly with the
old body-only totals. `entryMaximumMs` covers the full observed entry;
`projectionCpuMs` and `projectionMaximumMs` are detail within entry and must not
be added again. Public types include the `projection` stage and these work
fields. Acquisition/adoption/release of a source remains atomic, and host pauses
can overrun a checkpoint: this is not a hard4ms guarantee for the whole entry.

The actual preparation regression fails on the archived original because it
does not return at the entry budget. It passes after the change, checking source
retirement during suspension, source/view provenance with a newer pointer,
current capacity and allocation grants, one-loan transfer, complete CPU totals,
cancellation/discard/error cleanup, publication without restart, production
reset cleanup and an operation ceiling with a flat clock.
A contrasting two-population Wasm-growth test rejects silently skipped samples.
The fixed-seed20080 classification comparison still matches the original;
the additional indeterminate-density case explicitly requires conservative
rebasing. Fixed Node12 real Native canonical/projective fitting, source pressure,
retirement, handoff, runtime/renderer and standalone package checks pass.

The initial Node12 helper failure is a mismatched archive filename, preserved
in `node12-focused-initial.log`. The next failure exposes a fixture that assumes
every call returns an imagery plan. It now waits for at most100 bounded
continuations while retaining actual revision, obsolete-work, coarsening and
precision assertions. `node12-focused-single-response-assumption.log` retains
the failure; `node12-focused.log` records the passing final guarded version.

The first live diagnostic candidate meets the original deadlines and closes on
both backends. Its operation ceiling is then made independent of the clock;
the first candidate remains in `dispatch-candidate/`. A fresh archived Direct
diagnostic and final Worker/Direct diagnostics also meet the original deadlines
and close their runtimes. Direct motion prefixes change from70 calls averaging
5.516ms (P9510.7ms, maximum14.5ms) to263 averaging0.726ms (P951.9ms,
maximum5.4ms). Final reported projection maxima are2.9ms Worker/1.8ms Direct,
with full entry maxima4.0/5.4ms in the sampled cumulative work. Worker synchronous
prefixes are explicitly unobserved by the in-process probe. These are funded
observer diagnostics over unfrozen progressive sources, not product timing,
every-frame quality or compositor response acceptance.

The first unprofiled comparison of the bounded projection implementation is
retained in `navigation-comparison.json`: three fresh runs per backend/version,
interleaved old/new/new/old/old/new. Mean Worker preparation/settlement changes
from18.264/6.496s to18.927/9.606s; Direct changes from21.101/8.242s to
20.263/7.202s. These are means of per-run summaries over progressive source
state, not a controlled proof of the cause. All twelve strict checks still fail
only ordinary streaming return equality. One Direct cumulative full entry
maximum is38.8ms, while the other two are about5.1ms. That adverse sample remains
in the evidence and rules out claiming a hard whole-entry4ms budget.

A separate single-run Worker experiment changes only its operation ceiling
from256 to4096 and keeps4ms. Projection slices fall727 to142, but submission
P95 rises44.4 to46.5ms and preparation rises16.734 to19.219s; settlement falls
9.859 to8.708s. The experiment is rejected, its generated snapshot is explicitly
ineligible for deployment, and production keeps256. More operations per slice
have not established better overall responsiveness or throughput.

Within each stream, the Worker transport now emits the first projection-stage
reply of each owned checkpoint and continues subsequent pure CPU cursors on its
existing bounded pump. It avoids repeatedly serializing an unchanged stage
without changing the shared projection algorithm or either budget. New
checkpoints, other stages, measurement payloads, allocation quotes/receipts,
ordinary RPC replies and terminal cancellation still reach the consumer. The
actual Worker pump regression verifies those cases, eight real continuations,
and no idle traffic;
it does not infer a performance win from fewer messages. Pending projection
also reports numeric camera age and settled-rebase counters through the existing
public diagnostics contract.

The final production-code comparison is retained separately in
`navigation-transport-comparison.json`. Each backend/version has three fresh
cold runs, with no CPU profiler or dispatch observer. Only the declared output,
SDK and Worker assets differ; the scene, trusted route, native Window animation
clock, precision, capacities and original30s endpoint deadlines are unchanged.
The following values are means of three per-run summaries/percentiles, not
pooled percentiles, compositor observations or frozen-state causal estimates.

| Observation | Worker before → final | Direct before → final |
| --- | --- | --- |
| Input apply mean | 18.433 → 16.911ms | 19.591 → 17.575ms |
| Input submit mean | 29.718 → 28.481ms | 29.763 → 27.930ms |
| Input submit P95 | 49.167 → 47.000ms | 45.833 → 47.300ms |
| Render mean | 10.512 → 10.427ms | 9.609 → 9.639ms |
| Initial preparation | 19.342 → 17.802s | 22.376 → 21.942s |
| Return settlement | 6.401 → 9.118s | 7.875 → 8.273s |

The final Worker settlement is still substantially slower, and Direct submit
P95 and settlement are worse. Neither this comparison nor the earlier mixed
cohort establishes an overall performance improvement or the cause of the
settlement change. `work-transport-comparison.json` retains the last cumulative
planning snapshots: mean Worker models built rise2181.7 to2707 while the sum of
observed planning stages excluding entry changes7.021 to7.065s. Extra model
construction is a clue; the measured body time does not explain the extra
2.717s of settlement. Bounded Worker suspension/resumption/publication tracing
under controlled inputs is needed before attributing that delay or changing
budgets again. All twelve strict checks retain only
`Roundtrip changed converged sets`; initial memberships agree across runs, as
do returned memberships, but the progressive initial and returned sets differ.
The pending acceptance requirement is not waived.

Fresh final observer diagnostics in `prefix-transport-comparison.json` retain
the archived Direct result and earlier candidates. The final Direct motion
prefix has244 observations, mean0.710ms, P951.8ms, maximum5.8ms, compared with
70/5.516/10.7/14.5ms before. Worker prefixes remain unobserved in process.
Sampled cumulative projection maxima are1.9ms Worker/1.3ms Direct, and complete
entry maxima3.4/5.7ms; the separate unprofiled adverse38.8ms entry remains in the
earlier cohort. Public projection-stage snapshots report numeric age and rebase
counts on both backends. This evidence verifies a smaller resumable prefix and
more honest accounting, not hard whole-entry timing or visible50ms response.

The age is the active checkpoint/epoch's age at the last response, rather than
a continuously refreshed camera-revision age; entering a new epoch can reset
it. Coalesced Worker replies also make intermediate statistics observations
sparser. Runtime scheduling does not depend on that diagnostic field.

Four final private fixed-input Native/pixel replay runs independently pass in
`input-replay-transport-acceptance.json`, with1371 visible target surfaces and
identical decoded endpoint RGBA SHA-256
`1ba6783cfbbe8b9988167b7df9c3395ac762a248beac996e8247c162908a6190`.
Every runtime closes with zero managed bytes. Private replay is excluded from
production timing and deployment. It does not freeze every rendering resource,
explain historical isolated pixel variation or prove continuous spatially
varied-image quality. All twenty collector groups (41 runs), including the
rejected Worker-ceiling experiment, finish within their original deadlines and
close their temporary servers, clients and profiles before the full gates.

The first full baseline attempt exposes another immediate-plan assumption in
the headless completed-cache query. The original failure and zero-resource
cleanup are preserved in `baseline-gate-first-repeat-assumption.log` and
`baseline-first-wasm-execution-report.json`. The headless caller now follows
pending replies using the same4096-turn guard as normal planning and the
unchanged60s stage/30s overall contract guards; every pending measurement
reply is released. All precision, logical-cut parity and unchanged Native
models/measurements/refinements/bounds assertions remain. The actual offline
Direct/Worker contract passes at16/32MiB terrain: Direct repeat queries use
2–3 calls, Worker streams use1, and none repeats Native work. The expected
missing-record failure also closes the Worker and ledger completely. Details
are in `headless-repeat-proof.json`; the failed gate's display/container cleanup
is independently recorded before the fresh full-gate retry.

The fresh full `verify_baseline.sh` and `verify_sdk_release.sh` retry passes
with no compiler `warning:` matches. The Web gate passes402 checks and9
captures. `gate-cleanup-control-plane.json` confirms all twenty collector
groups/41 runs, all61 recorded collector/server process IDs, test profiles,
containers and gate display closed; two quiet control-plane observations keep
the existing manual18766 service and six declared assets unchanged. Production
Wasm remains500653 bytes, SHA-256
`5fd1e9cde3886994cbff294a12c9769029b5279ff106280831555eb6c7fc8bc9`.
Local delivery is recorded separately after commit and bounded deployed UI
checks. These engineering gates do not accept ordinary streaming return
equality, continuous varied-image quality, visible50ms response, the remaining
Native repeat lifetimes or the historical preparation/pixel failures.

## Projection stream ownership and view eligibility

Evidence root: `viewer_verify_output/globe_worker_wait_20261108/`, starting from
the delivered `0a34d1b`. The first fixed-size Worker observer finds projection
pauses much longer than calculation or MessageChannel waits. A deterministic
counterexample then exposes a specific eligibility error: after a view
notification, the original streamed request still owns a suspended projection,
but `prepareImagery` rejects its older request revision because no Native epoch
exists yet. The cursor and source loan survive, with no Native progress until
another RPC arrives. A separate browser diagnostic observes15 such rejections.

An existing projection checkpoint now has the same captured-view permission
as an existing Native epoch. A later view notification cannot strand the
original stream before its next CPU slice. Replacing the projection basis or
candidate still cancels that checkpoint and validates the incoming view before
acquiring another source loan. A cold obsolete request is still rejected.
Captured source/view revisions remain truthful; resumption does not relabel
the old hint as the latest pointer or retain obsolete admission grants. Native
fitting is a separate stage with its own actual projection, described below.
The change is shared by Direct and Worker, with no Web application changes.
Projection arithmetic,16-block chunks,256-step ceiling,4ms entry deadline,
precision, capacities, ABI/update contracts and Worker protocol remain intact.

The regression retains the original RPC through a view notification, source
retirement and Wasm memory growth. The actual Worker pump retains the hint at
view10 after observing view11, then starts Native fitting with the complete
view11 matrix and revision. One source loan transfers across those stages and
zero managed bytes remain. Cold stale work and an incompatible replacement
without a current snapshot fail before acquiring source ownership. The regression fails
on the archived implementation; the fixed Node12 suite and real Native source,
handoff, projective/canonical, pressure, cancellation and teardown checks pass.
The archived counterexample and failed regression are preserved separately.

The test-only observer uses fixed scalar counters and weak checkpoint/job
identities. It records suspended spans, host-task waits, interleaved work and
reply classes without raw per-tile/event arrays, extra requests or production
logging. These observations overlap and must not be added as exclusive CPU
stages. The first observer injection fails because a missing statement
separator makes its installer a function call on the preceding expression;
its failed run, zero managed bytes and closed browser/server/profile are kept.
Subsequent preparation validates installation in a VM before opening a browser.

An identical42-counter diagnostic pair observes14 stale-request rejections
before and0 after the fix. Its largest projection pause changes461.6 to2.9ms;
the older pause follows a superseded stream reply, rather than a long
MessageChannel dispatch. That reply category also includes explicit suspension,
so the counters do not attribute every pause to the eligibility error. An
earlier run has a1.340s preparation pause without a stale-request rejection;
that remains unexplained. The final diagnostic pair's return settlement is
6.750s before and7.147s after. These are single observer runs over progressive
sources, not product timing or evidence of an overall performance improvement.
Fresh unobserved comparisons and independent fixed-input replay are recorded
separately before milestone delivery.

The first unobserved comparison of the stream-only fix is retained in
`navigation-comparison.json`, with three fresh runs per backend/version. Worker
mean return settlement changes7.889 to7.955s and Direct7.456 to8.965s. Mean
input submission changes28.781 to29.241ms Worker and26.431 to27.299ms Direct.
These adverse results do not demonstrate overall improvement. All twelve strict
checks retain only `Roundtrip changed converged sets`; four private fixed-input
Native/pixel replays independently pass. The candidate source and its proof
remain archived separately instead of replacing the observations.

Further inspection identifies a second stage boundary: the completed hint's
captured view was also used to initialize a new Native epoch even when a
complete newer view was already available. The archived stream-only candidate
starts Native at view10/matrix.4 despite available view11/matrix2. Source
geometry is immutable and remains usable in either projection; the old hint
does not constitute Native fitting of that geometry in the current view.

The handoff now retains the hint's true identity, transfers the existing source
loan and starts the next Native epoch with the complete current camera,
viewport and snapshot. Its actual Native matrix and revision both change;
relabeling the old calculation would be invalid. The old hint is not used to
classify the new projection: the existing distance/orientation/settlement
scheduling policy handles the missing hint. Native precision remains computed
against the new matrix. Without a complete newer view tuple, the captured view
remains authoritative. An already-started Native epoch retains its immutable
projection and existing progress protection.

`native_projection_handoff_contract` forces suspension before any measurement,
updates the view, and checks every actual matrix/revision passed into the real
Wasm measurement factory and every resulting measurement revision. The hint
remains at view1 while Native fits view2, with one source acquisition/release
and a zero ledger, including assertion-failure cleanup. The archived candidate
fails this actual Native-entry check. Fixed Node12 shared preparation, real
Worker pump, Native handoff, source pressure, projective/canonical fitting,
request cancellation/failure/destroy and standalone checks pass. The forced
test clock proves stage selection, not an elapsed-time bound.

The handoff-only unobserved comparison is separate in
`navigation-final-comparison.json`, with three fresh cold runs per
backend/version, in old/new/new/old/old/new group order. It compares exact
deployed `0a34d1b` assets with the final handoff implementation, preserving the
original trusted route, native Window frame clock, precision, capacities and
endpoint deadlines. The following values are means of per-run
summaries/percentiles, not pooled percentiles or compositor response times.
Progressive intermediate input/publication state is not fully frozen. This
cohort predates the capacity-wait correction below and does not time that final
implementation.

| Observation | Worker before → final | Direct before → final |
| --- | --- | --- |
| Input apply mean | 16.524 → 17.470ms | 18.395 → 17.642ms |
| Input submit mean | 27.403 → 29.086ms | 28.399 → 27.914ms |
| Input submit P95 | 47.600 → 50.567ms | 48.067 → 48.667ms |
| Render mean | 10.398 → 10.421ms | 9.501 → 9.800ms |
| Initial preparation | 18.130 → 18.666s | 21.189 → 21.504s |
| Return settlement | 9.240 → 8.054s | 8.245 → 7.352s |

Both mean return times improve, while Worker input submission, both submission
P95s and initial preparation are worse. This does not establish an overall
responsiveness improvement or accept the visible50ms requirement. All twelve
strict checks still fail only `Roundtrip changed converged sets`; initial
memberships agree across runs, as do returned memberships, but the progressive
initial and returned sets differ. No equality requirement is waived.
`work-final-comparison.json` retains cumulative last planning snapshots: Worker
mean models built change2731.3 to2583.3 while observed body stages change7.164
to7.330s; Direct changes1979 to1924.7 models and6.663 to6.554s. These are
observations, not a complete causal explanation of the wall-time changes.

The final single Worker observer sees no stale-request rejection and no new
epoch already behind its latest available view. Its maximum sampled projection
pause is157.2ms, despite these zero counts; explicit suspension/other wait paths
remain work to explain. Its5.645s return settlement is diagnostic only. The
older35.5ms whole-entry maximum in the unobserved baseline and the earlier
38.8ms adverse sample remain visible; final sampled entry maxima up to5.2ms do
not create a hard whole-entry4ms guarantee.

### Capacity refusals belong to their immutable terrain input

The first complete baseline fails in the real2MiB ordered Direct handoff:
three terrain members are displayed, the completed imagery plan still has two,
and an input refusal is parked with no pending animation, input, work or render
task. The failed gate and frozen sources remain in `gate-failure-1/`. Four
isolated old/new ordered contracts and an observed old/new full Worker-contract
pair subsequently pass; these passes do not explain away that failed ordering
or prove its complete cause.

Inspection finds an independently reproducible missing dependency: an imagery
input refusal is keyed by capacity, camera and imagery source, but not terrain
membership. A different resident cut can need different input without allocating
or refunding memory. The old wait then rejects a valid new attempt before the
planner is called. The new regression publishes actual `MeshFrames` candidates
from two already owned resources, first with identical members and then a
resident subset, holding byte totals and availability revision constant.
Both Direct and Worker consumers must keep the identical publication parked,
admit one attempt for the changed subset, retain the old displayed owner and
release every resource on teardown. It fails on the original wait condition.

Capacity waits now include the immutable `meshIdentity`. Global model revision
and frame sequence alone do not authorize a retry of unchanged geometry; no
timer polling or synthetic capacity receipt is introduced. A changed input
still acquires its actual work credit. This correction is in the shared SDK
runtime; application code, Native algorithms, precision and capacity are
unchanged. The remaining gate and original baseline failure stay explicit until
the complete frozen implementation is verified and delivered.

The complete three-fix implementation is timed separately in
`navigation-delivery-comparison.json`: three fresh runs per backend/version,
again alternating old/new/new/old/old/new groups with the exact deployed
`0a34d1b` snapshot. The earlier handoff-only table is not substituted for this
result. Means of per-run summaries/percentiles are:

| Observation | Worker before → delivered candidate | Direct before → delivered candidate |
| --- | --- | --- |
| Input apply mean | 16.783 → 16.767ms | 17.279 → 17.348ms |
| Input submit mean | 27.936 → 28.346ms | 27.092 → 27.847ms |
| Input submit P95 | 46.833 → 50.533ms | 45.400 → 48.233ms |
| Render mean | 10.294 → 10.456ms | 9.415 → 9.711ms |
| Initial preparation | 18.219 → 17.898s | 22.397 → 22.085s |
| Return settlement | 8.935 → 8.310s | 7.340 → 7.477s |

Initial preparation improves slightly for both backends; Worker return improves
while Direct return is worse. Both submission means/P95s and render means are
worse. These observations over progressive sources do not demonstrate overall
performance improvement, a causal wall-time attribution or visible50ms
acceptance. The actual compositor response remains unmeasured. All twelve
strict checks still fail only `Roundtrip changed converged sets`, with matching
initial memberships across runs and matching returned memberships across runs,
but different initial/returned sets. Original budgets,1.25px precision, route
and deadlines remain intact, and the equality requirement stays unaccepted.

The fresh consolidated baseline and SDK release gates pass for all six frozen
code/test files: real ordered Direct/Worker2MiB handoff, Native projection
handoff/source pressure, the complete desktop/service baseline, Web402 checks
with9 captures, SDK package and product-site verification. Both aggregate logs
contain zero `warning:` matches. `gate-input-files.json` records the frozen
inputs; `gate-failure-1/`, the isolated/observed old/new comparisons, the
deterministic red regressions and the subsequent passing checks are retained.
The failed replay preparation also remains: the first failed gate removed the
staging package, so replay could not read production Wasm and stopped before
opening any browser/server. Canonical gates rebuild that package; the separate
post-gate replay validates its exact hash before collection. These engineering
passes do not accept the outstanding continuous visual/performance contracts
or fully attribute the first ordered failure.

`delivery-input-replay-after-gates-acceptance.json` independently passes all four
post-gate Direct/Worker private replays: Native visible target1371 and endpoint
decoded-RGBA SHA256
`1ba6783cfbbe8b9988167b7df9c3395ac762a248beac996e8247c162908a6190`.
This freezes Native LOD metadata, not all progressive rendering state, and uses
one repeated image rather than spatially varied imagery. It remains diagnostic,
not product timing or continuous visual acceptance. Before commit, control-plane
cleanup confirms27 collector groups/54 browser runs closed, all81 known
collector processes stopped, no owned profile/container/process remains and the
unchanged manual service is quiet and active. The failed observer injection,
baseline and replay preparation are preserved with their cleanup evidence.

## Input presentation evidence and shared imagery demand

Evidence root: `viewer_verify_output/globe_compositor_response_20261108/`,
starting from delivered `c24f7ec`. SDK `inputToSubmit` still ends at command
submission. The independent diagnostic therefore uses the installed
Chrome155 tracing protocol during the original trusted248-move route, retaining
raw streamed JSON before offline analysis. The test-only wrapper uses the
canonical runner's browser/server/profile cleanup; it does not modify the Web
application or inject production logging. Traces are diagnostic, separately
from unobserved timing comparisons.

The interpretation follows the
[CDP tracing lifecycle](https://chromedevtools.github.io/devtools-protocol/tot/Tracing/),
[Chromium EventLatency recorder](https://chromium.googlesource.com/chromium/src/+/HEAD/cc/metrics/event_latency_tracing_recorder.cc)
and [Perfetto event-latency fields](https://perfetto.dev/docs/analysis/stdlib-docs).
The analyzer pairs scoped asynchronous tracks, requires an actual
`SubmitCompositorFrameToPresentationCompositorFrame` parent and
`SwapEndToPresentationCompositorFrame` descendant, and distinguishes termination
without presentation. Raw64-bit input identifiers are preserved in the streamed
JSON and Python analysis. No SDK elapsed-time counter supplies these endpoints.

The first broad trace exceeds its32MiB output bound and remains failed in
`headless-trace/`. The runner closes its browser/profile and server, but the
interrupted page has no SDK-ledger cleanup sample; that absence is explicit.
The narrowed input/main-thread categories subsequently capture a complete
loss-free trace. Capture/stream errors are retained as diagnostic failures while
the revised wrapper lets the ordinary page finish SDK teardown before closing.

`headless-presentation-analysis.json` observes248 dragged events:143 have
complete presentation stages, with mean62.589ms, P95101.744ms and maximum
144.665ms. The other105 terminate without an associated presented response and
are not assigned zero latency. This is a headless hardware-browser observation,
not a physical-display measurement or a complete input/pixel association.
SDK submission P95 for the same observed run is46.9ms. The difference shows why
submission below50ms cannot certify visible response. Presented-subset mean
main-thread queueing is19.938ms and main-finished-to-commit28.314ms, compared
with4.479ms for submission-to-presentation; these nested observations are not
added as an independent causal decomposition.

The current CPU profile and resource-stage observers point to main-thread draw
and preparation work. The first trace includes a42.370ms main-thread major GC
inside a61.495ms frame callback; that is one adverse sample, not the explanation
of every tail. The public platform-task experiment uses native low-priority
`scheduler.postTask` only in the test fixture. It lowers the observed presented
mean62.589→55.752ms, but raises P95101.744→116.164ms and preparation
17.592→19.918s. It is not adopted by the SDK; no background-priority policy or
new platform dependency is introduced.

The detailed unchanged-SDK observer records283 resource callbacks during motion,
1.090s total and20.7ms maximum. `textures.sync` consumes414.6ms total with a
20.6ms maximum, versus429.9ms for world preparation and59.4ms for uploads.
Another run's30.4ms entry spends28.2ms in preparation. Separate per-stage windows
and atomic reconciliation remain visible; these observations do not imply a
hard whole-entry4ms bound.

Shared terrain fragments repeatedly rebuild the same physical image's ancestor
path. An experimental `TextureStore.buildRequirementTree` groups requests by all four tile
coordinates within that one synchronous build, takes maximum error/priority and
calls the unchanged canonical pyramid once per physical image. GPU residency
cannot change between those synchronous reads. First encounter order and
canonical node history are preserved; `targetDesired` still retains its last
original non-coverage tile, and retained demand still filters actual cache
residency. Coverage roots and sparse ladders keep their original rules. No
persistent cache, precision reduction, alternative partition/projection algorithm,
production grant or application logic is added. The next build observes new
errors, physical residency and context/source changes normally.

`texture_requirement_folding_contract` compares against the canonical
unaggregated pyramid over32 cases/24896 input rows: full/sparse ancestor paths,
multiple matrices, duplicate coverage rows, mixed maximum errors/priorities,
reverse ordering, retained filtering, new residency and context loss. It also
checks exact target objects/order, idle node history, unchanged ledger totals
and zero teardown. The archived implementation fails with13440 repeated
ancestor reads in one case; the fixed suite totals1472 probes over all cases.
Fixed Node12 encoded/image/reservation/renderer/runtime, real low-budget
Direct/Worker handoff, Wasm imagery and standalone checks pass.

The same detailed diagnostic after folding reduces motion synchronization
414.6→285.5ms total and20.6→7.7ms maximum. Overall resource maximum instead
changes20.7→28.6ms; SDK submission P95 changes50.8→51.6ms and settlement
7.467→8.212s. Its presented subset is133/248 events with mean66.456ms and
P95117.461ms. These adverse results remain in `resource-stage-folded/` and
`folded-presentation-analysis.json`. The local hot path improves, but neither
this diagnostic nor the earlier priority experiment proves overall response
improvement. Fresh unobserved paired comparisons and independent Native/pixel
replay are recorded separately; these diagnostics imply no engineering or
deployment gate result.

The complete unobserved comparison rejects this candidate as a product
performance change. `navigation-comparison.json` records three fresh runs per
backend/version in old/new/new/old/old/new group order. Only SDK JavaScript and
the case's snapshot/output metadata differ; Worker code, Wasm, terrain, image,
native Window clock, precision, capacities and original deadlines agree.
These are means of per-run summaries/percentiles, not pooled percentiles:

| Observation | Worker before → rejected candidate | Direct before → rejected candidate |
| --- | --- | --- |
| Input apply mean | 17.159 → 15.945ms | 17.393 → 17.071ms |
| Input submit mean | 28.100 → 27.266ms | 27.194 → 27.673ms |
| Input submit P95 | 46.033 → 50.433ms | 45.733 → 50.367ms |
| Render mean | 10.095 → 10.752ms | 9.462 → 9.759ms |
| Initial preparation | 17.863 → 18.562s | 19.877 → 20.657s |
| Return settlement | 7.579 → 7.905s | 8.604 → 8.914s |

Both tail submission times, both render means and both preparation/return means
are worse. The lower local traversal cost does not establish progress toward
the overall response/convergence target. No broader performance improvement is
claimed, and this implementation is not deployed. All twelve strict checks
also retain `Roundtrip changed converged sets`; no equality requirement is
waived. `rejected-candidate.json` and `rejected-folding-source/` preserve the
exact candidate, regression, source hashes and patch for future work. SDK and
test sources return to delivered `c24f7ec`; the manual service stays on that
implementation. This iteration's committed change is evidence/documentation,
so fresh build/deployment gates are not applicable to its final scope.

The next implementation should make the costly request-tree reconciliation
resumable and explicit about its captured demand, physical-readiness changes,
publication and cancellation. The original tree must continue to own useful
coverage while a successor is prepared with funded workspace. Simply lowering
host priority or passing a deadline after an atomic rebuild does not provide
that capability. Full event/pixel association, spatially varied continuous
imagery, ordinary streaming return equality, remaining Native lifetimes and
the historical failure causes remain incomplete.

All four rejected-candidate private replays pass independent Native target1371
and endpoint decoded-RGBA SHA256
`1ba6783cfbbe8b9988167b7df9c3395ac762a248beac996e8247c162908a6190`.
That preserves this diagnostic's functional endpoint, not product performance,
fully frozen rendering state or continuous varied-image correctness. Final
control-plane cleanup closes14 collector groups/23 browser runs and all37 known
collector processes, with zero SDK-managed bytes in22 successful runs. The
failed broad trace has no ledger sample, but its browser/runtime processes and
server are independently confirmed stopped. No owned profile, container,
process or connection remains; the manual service and all six assets retain the
delivered implementation. A cleanup assertion initially mistakes the retained
`profile-baseline` evidence folder for a browser profile; the actual nested
profile is absent, the failed assertion is preserved, and the corrected audit
checks all real profile paths without removing any evidence.

### Funded demand transaction experiments, 2026-11-08

Evidence: `viewer_verify_output/globe_demand_task_20261108/`. Two implemented
candidates are rejected after separate twelve-run comparisons. Neither is
deployed. SDK/test sources return byte-for-byte to delivered `c24f7ec`; the
final repository scope is this evidence and the corrected current ABI/runtime
boundaries in `ARCHITECTURE.md`. Build/deployment gates are not applicable to
that documentation-only scope. The local18766 service remains unchanged.

The first candidate shares one portable requirement builder between immediate
Native admission and work-clock presentation reconciliation. It copies only
tile coordinates and scalar demand, never draw/geometry payloads or borrowed
Native views. A private successor copies node history and advances in16-row
groups under an absolute4ms entry deadline and256-checkpoint ceiling. The old
published tree continues serving production/display until atomic publication.
Ordinary preparation receives a turn between slices so GPU receipts and other
producers continue. New display notifications cannot repeatedly restart owned
work; a newer notification remains pending after an old capture finishes.
Pause/source/context loss/destroy and authoritative immediate rebuild cancel
the private work. Captured residency chooses paths only; actual GPU availability
and protection are checked again at publication.

Additional capture/tree overlap is funded before allocation. This bounds that
extra workspace, not the entire V8 heap; ordinary published JS metadata retains
the existing accounting policy. A real one-byte producer refund exposes a wait
key bug: refunds do not advance ledger eligibility. `refund-before.log` fails;
the corrected key observes actual net room as well as changed reclaimability,
without treating unchanged disposable-memo churn as new capacity. Public
diagnostics distinguish this workspace pressure as `resource-budget`.
The deliberately interrupted pre-correction collector retains its partial
receipt and failed Direct capture; it is excluded from timing acceptance.

The32-case canonical oracle preserves full/sparse coverage, multiple matrices,
priorities/errors, target/child order, residency/context changes and idle history
pruning. It also checks private publication, copied input, physical GPU loss,
capacity parking/refunds and cancellation. Renderer tests retain continuous
notification progress, ordinary-work fairness and stopped callbacks. Pinned
Node12 real Native pressure/ordered handoff, imagery, renderer/runtime and
standalone package checks pass. These contracts do not establish product speed.

`uncompacted-navigation-comparison.json` records three fresh runs per backend
and version in old/new/new/old/old/new order. Both versions are immutable staged
bundles. Only SDK JS and case snapshot/output metadata differ; Worker, Wasm,
data, native Window clock,1.25 precision, capacity and original deadlines agree.
Values below are means of per-run summaries/percentiles, not pooled percentiles
or compositor response:

| Uncompacted transaction | Worker before → candidate | Direct before → candidate |
| --- | ---: | ---: |
| Work callback P95 | 5.967→4.667ms | 6.767→5.667ms |
| Input submit mean | 28.958→28.377ms | 27.034→27.977ms |
| Input submit P95 | 48.700→48.733ms | 46.600→46.000ms |
| Initial preparation | 18.872→18.497s | 21.740→21.238s |
| Return settlement | 8.637→8.108s | 6.959→8.778s |

Direct return regresses despite the smaller work callbacks. Exact source,
tests, hashes and patch remain in `uncompacted-source/`,
`candidate-source-r3.json` and `uncompacted-decision.json`.

The second candidate compacts repeated physical-image headers inside the owned
capture, preserving first path order and maximum error/priority. Target order
is separate: an image may first occur as coverage and become a target after
another image. `target-order-mutant.log` demonstrates that omitting the explicit
target ordering fails canonical equality. The captured workspace for8192
identical mesh fragments equals that for one physical image. The added memory
assertion passes on host Node24; the shared canonical/lifecycle suite also
passes on pinned Node12. Its synthetic-clock continuation count changes862→126,
which is a fixture-work observation, not elapsed product performance.

`navigation-comparison.json` is another fresh twelve-run comparison with its
own matched before runs; it does not reuse the preceding timing means:

| Compacted transaction | Worker before → candidate | Direct before → candidate |
| --- | ---: | ---: |
| Work callback P95 | 6.333→4.667ms | 6.467→5.567ms |
| Input submit mean | 28.686→28.227ms | 29.730→27.448ms |
| Input submit P95 | 46.367→48.533ms | 47.300→45.600ms |
| Initial preparation | 18.698→20.628s | 21.016→21.555s |
| Return settlement | 7.807→8.438s | 7.887→7.901s |

Worker preparation, return and submission tail regress. This implementation is
also rejected; `compacted-source/`, `compacted-source-final.json` and
`compacted-decision.json` preserve it. All24 strict ordinary-stream checks
retain `Roundtrip changed converged sets`. The second comparison's returned
memberships also differ across runs. No equality or original deadline is waived.

Separate instrumented browser traces remain diagnostic. The preliminary
uncompacted capture has a36ms entry and a34.985ms major GC in the same work
callback; this overlap does not prove that capture caused the GC. The compacted
probe records3ms maximum capture and5.6ms stepped work, but overall resource
work still reaches41.7ms, including41ms in the geometry-queue path. Those are
nested inclusive observations, not exclusive causal attribution. Capture,
pruning, atomic publication and GC are not a hard4ms whole-entry guarantee.
Its presented subset is142/248 dragged events, with mean63.470ms,
P95114.827ms and maximum140.270ms. The other106 events are coalesced or
unassociated, never assigned zero latency. This measures headless compositor
feedback, not physical display or all input/pixel responses; visible50ms
acceptance remains false.

The next design must distinguish immutable logical demand from residency and
presentation updates. Production updates currently rebuild the tree, and changed
presentation triggers another rebuild from the same planned draw arrays. Yet
availability, GPU receipts and presentation protection already have separate
owners. Simply omitting a rebuild is not proven safe: sparse coverage paths,
optional ancestor requests and retained protection still depend on it. Evaluate
owned per-goal inputs and dependency updates before adding more asynchronous
copies/turns. The geometry-queue long task, continuous varied-source pixel oracle,
ordinary streaming return equality and portable coordinator extraction remain
open. This iteration is research progress, not overall capability acceptance.

All eight private replays pass independent Native visible target1371 and
endpoint RGBA SHA256
`1ba6783cfbbe8b9988167b7df9c3395ac762a248beac996e8247c162908a6190`.
They validate the frozen-input endpoint, not ordinary streaming identity,
continuous varied-source correctness or product timing. Final control-plane
cleanup closes18 collector groups/38 browser runs and all56 known collector
processes, with zero SDK-managed bytes reported in37 successful runs. The
interrupted precursor Direct run has no final ledger sample; its browser/runtime
process and profile scope is independently closed. No owned profile, process,
container or connection remains. The manual service retains PID495210, its
original invocation and all six delivered assets. No service endpoint is used
as a post-test monitor. The two source-rejected implementations stay archived;
fresh build/deployment gates remain not applicable to the committed docs.


## Logical image demand and physical residency

Evidence: `viewer_verify_output/globe_logical_demand_20261108/`, starting from
`6326f1b` (production SDK code equivalent to `c24f7ec`). The preceding rejected
transactions remain archived. This implementation uses no asynchronous successor
tree or copied node history.

An authoritative terrain/image plan now captures scalar physical-image demand
in the portable `ImageryPyramid`: four tile coordinates, maximum priority and
normalized error. Multiple mesh fragments share one image entry. First path
order and first non-coverage target order remain separate. The capture owns
its coordinates and retains no draw, geometry, Native view or binary payload.
These ordinary JS metadata objects follow the existing metadata policy; this
is not a claim that the resource ledger measures the whole V8 heap.

`TextureStore.sync` replaces that logical goal. `refreshPresentation` reconciles
the current goal against fresh GPU residency, sparse coverage and retained
images. A display-only resource turn no longer reads the raw mesh list or
replaces the input revision. The renderer still immediately protects newly
submitted images; cancellation, grace periods, GPU receipts and existing
resource/display fairness remain active. Goal replacement, source replacement
and context loss retain their existing ownership boundaries. The application
adds no scheduling work or cache.

The canonical contract compares this path with unaggregated `begin/addPath/finish`
construction across40 cases,16 captures,12376 raw rows and1913 residency probes.
It covers sparse/direct and ancestor modes, matrix namespaces, reversed order,
coverage-before-target order, maximum errors/priorities, history pruning,
changed residency, context loss, source replacement and zero managed teardown.
Mutating the original tile objects cannot change a captured goal; an isolated
borrowed-coordinate mutant fails that check (`borrowed-input-mutant.log`). The
renderer contract also makes the raw draw-list getter throw during a
presentation resource turn. Host Node24 and pinned Node12 focused checks pass,
including real Direct/Worker2MiB ordered handoff.

The unobserved comparison contains12 runs: three per backend/version in
old/new/new/old/old/new order. Frozen inputs differ only in the SDK bundle and
its case reference. Worker/Wasm, source bytes, browser clock, precision,
capacity and original deadlines agree. Values are means of per-run summaries
or percentiles, not pooled percentiles or compositor response:

| Observation | Worker before → candidate | Direct before → candidate |
| --- | ---: | ---: |
| Work callback mean | 2.281→1.963ms | 2.570→1.974ms |
| Work callback P95 | 5.500→4.833ms | 6.733→5.067ms |
| Input apply mean | 17.121→16.293ms | 16.843→16.332ms |
| Input submit mean | 28.144→27.893ms | 26.762→26.158ms |
| Input submit P95 | 47.200→49.500ms | 46.200→45.333ms |
| Render mean | 10.463→10.644ms | 9.534→9.457ms |
| Initial preparation | 17.953→18.403s | 20.940→21.495s |
| Return settlement | 7.671→7.595s | 6.635→6.840s |

The smaller background callbacks do not establish a general latency or
convergence improvement. Worker submit tail/render and both preparation means
regress slightly. All12 meet original deadlines and report zero managed bytes
after teardown. All12 strict ordinary-stream checks still fail only
`Roundtrip changed converged sets`; initial and returned memberships each agree
across versions. No equality requirement is waived. Separate original oblique
flight and rapid-zoom routes pass both backends; the zoom near endpoint keeps
its explicitly permitted source-limited classification rather than claiming
SDK-ready precision.

The separate presented-event trace observes104/248 events before and124/248
after. Their subset means are63.159→60.511ms and P95s123.565→121.294ms.
Different coalesced subsets and observer cost prevent a product speed claim;
this is headless compositor feedback, not physical display or all event/pixel
responses. The50ms visible-response target remains unaccepted.

All four initial private replays preserve the full Native input and its1371
visible-fragment target. Three endpoint pairs have identical decoded RGBA;
one Direct preparation differs from its return at(416,483), three channels,
maximum delta3. `fixed-input-replay-acceptance.json` therefore fails. The exact
checker remains unchanged. Independent Pillow decoding confirms the difference.
Earlier pre-change replays already recorded this class of single-pixel
non-repeatability, including one failure with matching actual GPU geometry and
ordered command fingerprints; neither historical nor new failures are resolved
by later passing samples.

Two subsequent endpoint witnesses and separate three-cycle baseline/candidate
stress captures have matching ordered commands, geometry GPU bytes, matrices
and exact pixels. A further same-scene default/retained/default framebuffer
probe has zero differing pixels for all1409 commands, using the original4×MSAA
and funded34882560-byte optional target. Its preliminary attempt did not obtain
a draw after allocation and is retained as an incomplete diagnostic. These
passing diagnostics do not establish the cause of the failed pixel sample.
Continuous spatially varied imagery, ordinary streaming return equality,
remaining Native lifetimes, geometry-queue latency and portable coordinator
extraction remain open.


The predeclared eight-run Direct diagnostic alternates exact `c24f7ec` public
bundle inputs with the candidate. All eight pairs match ordered GPU geometry,
matrices/uniforms, sampler parameters, shader sources, recorded GL state and
endpoint RGBA (`detailed-analysis.json`). This bounded negative result does not
explain the original failure or turn strict replay acceptance green. No shader,
Native algorithm, precision, deadline or checker was changed during diagnosis.
Before full gates, control-plane checks close all24 collection groups/36 browser
runs and60 known collector processes, with zero managed teardown in every run.
No owned browser profile, automation process or test container remains. The
manual service retains PID495210 and its original invocation.


The consolidated full baseline and SDK release gates pass on this source,
including402 Web checks and9 captures. Both complete logs contain zero
`warning:` matches. The production Wasm remains500653 bytes with SHA256
`5fd1e9cde3886994cbff294a12c9769029b5279ff106280831555eb6c7fc8bc9`;
the public browser bundle is1372678 bytes with SHA256
`f3ccf9038099f394d1f4089cb39b58c20a2efa4a2e6421da0bd197d2dbbbaa03`.
`gate-acceptance.json` verifies the eight frozen source/test/document inputs
at gate completion; only this gate-result documentation is added afterwards.
The final commit, local18766 delivery and bounded post-deployment verification
are recorded separately in `delivery-receipt.json`. Overall capability acceptance
remains open; release engineering success does not waive the failed replay,
streaming equality or visible-response requirements.


## Immutable geometry membership and fresh readiness

Evidence: `viewer_verify_output/globe_surface_dependencies_20261108/`, starting
from delivered `22ef737`. The initial local manual service remains PID683097
through development; completed work and validation determine its next update.

Fresh scalar diagnosis records9066 `currentGeometryKeys` calls and519.3ms
inclusive time. Its45.8ms maximum overlaps45.502ms of a45.555ms main-thread
major GC. Earlier41ms geometry-queue observations therefore do not establish
41ms of exclusive queue processing. This fresh capture's queue maximum is2.2ms;
the repeated allocations and scans, rather than that old outlier alone, motivate
the change. Instrumented timings overlap and are excluded from product timing.

The portable `MeshMembership` model captures ordered unique geometry keys for
an immutable draw list after every key has been assigned. Its per-renderer
WeakMap has scalar sets as values and weak draw-list keys. It owns no draw,
geometry, Native loan, image, upload or residency result. Independent replacement,
mixed-display and source-remapped arrays receive their own membership. Partial
assignment is rescanned until complete; Worker reset and destruction clear the
index. In-repository consumers inspect the captured sets without mutating them.
Ordinary JS metadata retains the existing policy; the resource ledger still
measures binary payload/workspace credits rather than the whole V8 heap.

Geometry readiness, missing counts and queue recovery continue querying the
current cache and reservations. A queued/reserved destination remains missing
until its ordinary GPU receipt publishes. Pinning, resource lifetimes, Native
algorithms, render order, precision, capacities, clocks and deadlines keep their
existing contracts. The Web application adds no scheduling or readiness logic.

The new renderer contract protects an immutable source list after its first
capture and changes actual residency over64 cases. It checks exact deduplication
order, fresh cache lookups, context loss, replacement arrays, queued/reserved
recovery and late key assignment, then requires zero managed teardown. Exact
`22ef737` fails the protected-list check (`membership-red.log`); the candidate
passes. Host and pinned Node12 renderer/runtime suites, real Wasm Direct/Worker
2MiB ordered handoff, unified imagery and standalone dependency checks pass.
Initial fixture URL setup and sandbox Git-spawn failures are preserved separately
from the corrected deterministic red evidence.

The unobserved twelve-run comparison uses three runs/backend/version in
old/new/new/old/old/new group order. Only SDK bundle and case-reference bytes
differ. Source bytes, Worker/Wasm, native Window clock, precision, capacities and
original deadlines agree. These are means of per-run summaries/percentiles,
not pooled percentiles or compositor response:

| Observation | Worker before → candidate | Direct before → candidate |
| --- | ---: | ---: |
| Input apply mean | 16.471→16.104ms | 16.802→17.667ms |
| Input submit mean | 27.775→27.697ms | 27.275→28.057ms |
| Input submit P95 | 50.400→50.100ms | 49.567→47.033ms |
| Work callback mean | 1.824→2.012ms | 2.006→2.081ms |
| Work callback P95 | 4.233→5.200ms | 5.133→4.900ms |
| Display callback wait mean | 4.930→7.438ms | 5.084→7.400ms |
| Display callback wait P95 | 21.067→31.133ms | 34.933→42.267ms |
| Render mean | 10.731→10.678ms | 9.763→9.776ms |
| Initial preparation | 18.757→18.062s | 22.557→20.104s |
| Return settlement | 8.175→8.351s | 8.473→7.451s |

Preparation and Direct return improve, while Worker return, both work means,
Direct input means and display callback waits regress. `frameWait` measures
render-callback scheduling for all requests; input-to-submit is separately
measured. Both observations remain recorded. There is no general interaction
latency improvement claim. All12 meet original deadlines and close with zero
managed bytes. All12 strict ordinary-stream checks still fail only
`Roundtrip changed converged sets`. Within each endpoint phase, memberships
agree across all12 versions/runs; initial1361 and returned1371 fragments remain
different. Progressive consumed metadata still changes; no equality is waived.

The candidate scalar probe records11110 membership reads,196 captures/21119
raw rows and10862 nonempty reuses. Despite9202 current-key calls, their inclusive
time is12.8ms with0.2ms maximum, versus9066 calls/519.3ms/45.8ms before. Queue
recovery totals242.9→70.0ms; promotion totals201.1→89.2ms. These are diagnostic
workload observations with different progressive scheduling, not an exclusive
causal sum or a guaranteed product speedup. Whole resource work still reaches
42.1ms, including39ms in the upload path. Further long tasks remain.

The presented-event diagnostic observes146/248 events before and117/248 after.
Their subset means are63.395→63.936ms, P95s123.182→119.129ms and maxima
150.716→134.055ms. Both traces close without loss. Different presented/coalesced
subsets, instrumentation and missing source-varying pixel association limit the
comparison. This is headless compositor feedback, with visible50ms acceptance
still false; it does not measure physical display or every dragged response.

All four fresh private Direct/Worker replays pass the original input, precision,
deadline, independent Native1371-fragment target and full decoded-RGBA endpoint
checks (`fixed-input-replay-acceptance.json`). The earlier single-pixel failures
remain unresolved observations; later passing cases do not repair their cause.
Continuous varied-source imagery, ordinary streaming equality, remaining Native
lifetimes and portable coordinator extraction remain open.


Original oblique flight and rapid-zoom routes also pass both backends. The zoom
near endpoint retains the original permitted source-limited classification;
it is not promoted to SDK-ready precision. Before consolidated gates, all11
collection groups/22 browser runs and33 known collector processes are closed,
with zero managed teardown in every run. No owned profile, automation process
or test container remains. The manual service still has PID683097 and its
original invocation. These control-plane observations make no endpoint requests.


The consolidated full baseline and SDK release gates pass, including402 Web
checks and9 captures. Both complete logs contain zero `warning:` matches.
`gate-acceptance.json` verifies all six frozen source/test/document inputs at
completion; only this gate-result documentation is added afterwards. The public
browser bundle is1373692 bytes with SHA256
`212f35ef3c410400afb1858221bb2aab606b4c413e286d01d3a19cfff1bbb2f4`.
Production Wasm stays500653 bytes with SHA256
`5fd1e9cde3886994cbff294a12c9769029b5279ff106280831555eb6c7fc8bc9`;
Worker protocol/C ABI remain unchanged. Final commit, local18766 update and
bounded post-deployment checks are recorded in `delivery-receipt.json`.
Engineering delivery preserves the separately recorded timing regressions and
unaccepted overall visual/streaming/response requirements.


## Runtime notifications and explicit state observation

Evidence: `viewer_verify_output/globe_state_snapshot_20261108/`, starting from
`64e2abc`. A fresh bounded diagnosis observes1363 runtime-state queries/572.5ms
inclusive versus278 explicit Viewer queries. Renderer-state construction costs
433.5ms inclusive, with113.9ms in geometry statistics and90.1ms in runtime
performance snapshots. These nested observations overlap and must not be summed
as an exclusive critical path. This fixture calls `getSceneState` only once;
a compact-only query shortcut would miss its dominant automatic snapshot load.
The fresh baseline's maximum work entry is16.4ms in world preparation, rather
than reproducing the preceding42ms upload-containing entry.

The default facade previously installed a full `onState` listener even when its
caller supplied none. That listener's feature handler ignores the supplied
state, checking only the already-owned rendered-surface revision. The runtime
therefore constructed snapshots on every frame/status notification to discard
them. A deterministic initialization counterexample rejects that unrequested
state access (`notification-before.log`).

The Viewer now installs a lightweight runtime `onStateChange` notification and
subscribes to full `onState` snapshots only for an explicit caller. The internal
handler is named `handleSurfaceChange`; every in-repository caller is updated
directly. An explicit snapshot is still taken before feature synchronization
and delivered afterwards, preserving identity, content, callback order and
errors. Initialization, unchanged revisions, surface/context loss and bound
features retain their semantics. Explicit observers receive every publication;
there is no sampling/debouncing, new timer or application workaround.
`getState`, `getSceneState` and diagnostics still query current state on request.
The internal runtime-factory lifecycle hook is separate from the public optional
full-state callback; Native/Worker protocols and readiness are unchanged.

The new contract runs Browser/Mini Program with and without full observers,
including initialization,80 unchanged publications, surface changes/loss,
before-feature snapshot identity/content, snapshot/observer failures and
teardown. The old source fails; the candidate passes all four host/observer
cases. Host and pinned Node12 facade/renderer/runtime, real Wasm Direct/Worker
2MiB ordered handoff, unified imagery and standalone dependency checks pass.
These checks preserve production and retirement independently of observation.

Twelve unobserved navigation runs use three samples/backend/version in
old/new/new/old/old/new group order. Only SDK and case-reference bytes differ;
source bytes, Worker/Wasm, native Window frame clock, precision, capacities and
original deadlines agree. Values are means of per-run summaries/percentiles,
not pooled percentiles or compositor response:

| Observation | Worker before → candidate | Direct before → candidate |
| --- | ---: | ---: |
| Frame notification mean | 0.436→0.006ms | 0.397→0.006ms |
| Frame notification P95 | 0.767→0.100ms | 0.667→0.067ms |
| Input apply mean | 16.765→16.596ms | 17.928→18.701ms |
| Input submit mean | 28.577→28.122ms | 27.901→29.110ms |
| Input submit P95 | 51.967→50.633ms | 47.567→46.267ms |
| Work callback mean | 1.867→2.002ms | 2.118→2.099ms |
| Work callback P95 | 4.600→4.967ms | 5.533→5.200ms |
| Display callback wait mean | 4.563→6.005ms | 4.022→6.359ms |
| Render mean | 10.914→10.671ms | 9.460→9.797ms |
| Initial preparation | 17.462→17.346s | 20.139→20.076s |
| Return settlement | 9.295→8.224s | 7.224→7.454s |

Frame-notification overhead drops and Worker return improves, while Direct
input/render/return means and both display callback waits regress. There is
no general latency improvement claim. All12 meet original deadlines and close
with zero managed bytes. All12 strict ordinary-stream checks still fail only
`Roundtrip changed converged sets`; memberships agree across all12 runs within
each endpoint phase. The initial/returned distinction and progressive consumed
metadata remain; no equality requirement is waived.

In the candidate scalar probe,281 runtime-state queries equal its281 explicit
Viewer queries, versus1363/278 before. Automatic redundant queries are eliminated.
Runtime-state elapsed totals572.5→195.6ms and renderer-state totals433.5→134.7ms;
geometry statistics total113.9→27.7ms. Explicit Viewer queries themselves total
158.8→199.9ms with slightly different progressive workloads/lazy timing-summary
work. These diagnostic counters do not establish every query faster, exclusive
CPU savings, a heap ceiling or an end-to-end speedup.

Whole resource work still reaches41.9ms in presentation reconciliation. Its
recorded interval overlaps a37.760ms main-thread Major GC exactly
(`candidate-long-entry-gc.json`). This establishes overlap, not that the nested
stage caused the whole collection. Further allocation/lifetime investigation
is required; the previous upload outlier is not relabeled as a repaired case.

The presented-event diagnostic observes104/248 events before and135/248 after.
Their subset means are61.899→69.298ms, P95s114.361→120.337ms and maxima
147.519→134.709ms. Different coalesced subsets, instrumentation and missing
source-varying pixel association prevent a product-speed claim. Headless feedback
still fails visible50ms acceptance and measures neither physical display nor
every dragged response.

All four fresh private Direct/Worker replays pass original precision/deadlines,
complete consumed Native input, independent1371-fragment visible target and
full decoded-RGBA endpoint comparison (`fixed-input-replay-acceptance.json`).
Historical single-pixel causes remain unresolved. Continuous varied imagery,
ordinary streaming equality, long-task allocation, remaining Native lifetimes
and portable coordinator extraction remain open.


Original oblique flight and rapid-zoom routes pass both backends. The zoom near
endpoint retains its original permitted source-limited classification. Before
full gates, all11 collection groups/22 browser runs and33 known collector
processes are closed, with zero managed teardown in every run. No owned profile,
automation process or test container remains. The manual service retains
PID750358 and its original invocation; the audit makes no endpoint requests.


The consolidated full baseline and SDK release gates pass, with402 Web checks
and9 captures. Both complete logs contain zero `warning:` matches.
`gate-acceptance.json` verifies all seven frozen source/test/document inputs
at completion; only this gate-result documentation is added afterwards. The
public browser bundle is1374093 bytes with SHA256
`77e53280f3d6e0dd801bf8397bf55022b711a7d7558691397dd59b59cbd14df1`.
Production Wasm remains500653 bytes with SHA256
`5fd1e9cde3886994cbff294a12c9769029b5279ff106280831555eb6c7fc8bc9`.
Final commit, local18766 delivery and bounded post-deployment verification are
recorded in `delivery-receipt.json`. Engineering delivery does not waive mixed
interaction results, historical visual failures or the open capability targets.


## Rendered-ground query transient allocation

Evidence root: `viewer_verify_output/globe_allocation_20261108/`. The baseline
is `6d6d84b`; the original oblique-reverse scene, data,248 trusted events over8s,
Native Window clock,1.25px precision, capacity and original deadlines remain.
The user18766 service stays unchanged throughout implementation and diagnosis.

The preceding37.760ms Major GC overlapped reconciliation; that overlap alone
could not attribute its allocations. A bounded main-target sampling profile now
includes objects collected by both minor and major GC, at a16KiB average sample
interval and48-frame stack depth. It starts immediately before original motion
and stops after its200ms tail. Each profile/trace has a32MiB stored-output bound;
all three traces finish without loss. No per-method probe, heap snapshot or
forced collection runs. The profiler and browser are closed even on failures.
This follows the [DevTools sampling contract](https://chromedevtools.github.io/devtools-protocol/tot/HeapProfiler/#method-startSampling).
Sampling estimates include temporary objects; they are not browser RSS, a
retained-heap ceiling, exclusive CPU measurements or product latency acceptance.

The first profile estimates336465504 bytes below `surfaceHit`, including its
callees. Its stacks reach camera clearance from both trusted input preview and
background camera synchronization. The implementation built three point arrays,
edge/cross/subtraction vectors and callbacks while testing every triangle.
This is a measured interaction-path allocation source; it does not establish
that this query caused all GC, or the preceding particular GC event.

The SDK query now uses scalar triangle and barycentric-UV arithmetic in the
same operation order. It preserves source faces, box tests, determinant/edge/UV
tolerances, strict distance limits, double-sided intersection, nearest-hit and
stencil-only background precedence. Positions are borrowed for this synchronous
query; no view survives it and no mesh/triangle cache, new owner, timer, budget,
source restriction or precision waiver is added. A small hit-point helper keeps
the result callback outside the per-face lexical scope, preserving ordinary and
typed-array result types without capturing a fresh per-face distance context.
The Web application and Native/Worker protocols are unchanged.

The new576-ray analytic contract covers sloping planes, large world offsets,
both windings, vertices/shared edges, different ray directions, exclusive
distance limits, clipped/multiple UV cells and their boundary tolerance,
background ordering, parallel/degenerate/small-determinant faces and refreshed
resource views between queries. It runs from the runtime suite. A separate
seeded24000-query old/new comparison has11737 hits and12263 misses with exactly
equal coordinates and result constructors, without a comparison tolerance.

One8s sampling run per version gives these estimates. The intermediate row is
retained as evidence of the implementation sequence, not an additional accepted
production variant:

| Sampling observation | Baseline | Scalar faces | Scalar faces + result helper |
| --- | ---: | ---: | ---: |
| Estimated whole-profile bytes | 2452925428 | 2256023652 | 2166735828 |
| Estimated inclusive ground-query bytes | 336465504 | 51330284 | 40756104 |
| Major GC count / total | 5 /108.382ms | 4 /99.125ms | 6 /99.996ms |
| Longest Major GC | 41.737ms | 48.520ms | 43.900ms |
| Minor GC count / total | 105 /152.051ms | 90 /165.686ms | 98 /178.855ms |

The final query estimate drops about88%. Whole-profile estimates also decline,
but workload progress differs: cumulative motion-snapshot render counts are
184/179/179 and applied-input counts188/182/183. These are not profiled-only
call counts and cannot normalize per-query allocation. GC count/tails do not
uniformly improve; the final longest Major GC remains43.9ms and minor-GC total
increases. Allocation reduction therefore does not establish visible50ms
response, eliminate long tasks, or close continuous source-varied imagery,
ordinary streaming equality, historical exact-pixel cause, Native lifetime or
portable coordinator requirements.

Twelve unobserved ordinary-stream runs use three samples/backend/version in
old/new/new/old/old/new group order. Only SDK and case-reference bytes differ.
The independent checker verifies equal scene/data/Worker/Wasm, native Window
clock, precision, capacities and original phase deadlines. Values below are
means of per-run summaries/percentiles, not pooled percentiles or visible
response measurements:

| Observation | Worker before → scalar candidate | Direct before → scalar candidate |
| --- | ---: | ---: |
| Input apply mean | 17.745→16.192ms | 16.259→18.100ms |
| Input submit mean | 29.609→27.814ms | 26.633→28.945ms |
| Input submit P95 | 51.033→50.300ms | 47.967→46.100ms |
| Resource callback mean | 1.790→1.842ms | 2.031→1.994ms |
| Resource callback P95 | 4.300→4.567ms | 5.433→4.967ms |
| Display callback wait mean | 4.920→4.548ms | 5.602→6.647ms |
| Render mean | 11.156→10.829ms | 9.662→10.108ms |
| Initial preparation | 17.676→18.520s | 22.624→21.216s |
| Return settlement | 7.988→6.726s | 8.762→8.396s |

Worker apply/submit means and return improve; Direct apply/submit/render means
regress. Initial preparation also regresses for Worker and improves for Direct.
Allocation reduction is accepted for this query, without a general interaction
speedup claim. All12 meet original phase deadlines and finish with zero managed
bytes. All12 strict ordinary-stream checks still fail only `Roundtrip changed
converged sets`. Within each endpoint phase, terrain/demand memberships match
across all12; initial1361 and returned1371 remain distinct. No equality rule is
waived and the original progressive input remains in the evidence.


Because Direct end-to-end means regress, a separate fixed CPU workload checks
whether the changed query itself becomes slower. Host Node24.21.0 warms both
versions against the same prepared64×64 rough mesh, then executes4096 queries
per batch in old/new/new/old/old/new order. Three batch means are467.031→23.683ms;
all six complete double-coordinate output hashes match exactly. No CPU/GPU
browser test runs concurrently. This synthetic owned-JS workload supports the
local arithmetic improvement; it is not Chrome/Native payload performance or
an explanation/waiver of the observed Direct browser regression.

All four private fixed-LOD-input Direct/Worker replays pass original precision,
phase deadlines, independently verified1371-fragment Native visible targets and
full decoded-RGBA endpoint equality. Every run matches the preceding reference
RGBA hash `1ba6783cfbbe8b9988167b7df9c3395ac762a248beac996e8247c162908a6190`.
The frozen Native metadata still drives real progressive resource production;
this diagnostic build is not deployed or used as ordinary product timing.
Historical rare single-pixel causes remain unresolved and no failed visual
sample is removed or replaced by these passing replays.


Final pinned Node12.22.9 facade/renderer/runtime, real Wasm Direct/Worker ordered
2MiB handoff, unified imagery20-case and standalone SDK boundary checks pass.
The original oblique-flight and rapid-zoom routes pass both backends. The zoom
near endpoint retains its original allowed `source-limited` classification.
Before gates, all12 collection groups/23 browser runs and35 known collector
processes are closed, with zero managed teardown in each run and no owned
profile, automation process or test container. The control-plane-only audit
confirms user18766 still has PID817524/invocation02fa5836c2c04745b59eebfecdf1023c.


The fresh consolidated baseline and SDK release gates pass, including38 SDK
Native tests,402 Web checks and9 captures. Baseline/release/driver logs have zero
`warning:` matches. All five frozen source/test/document inputs match at gate
completion; only this result footer is added afterwards. The public browser
bundle is1375072 bytes, SHA256
`348b3800c0b8758f4a830d806102c0f517a1d89b71ea3463a5d699bf90978e3b`,
and matches the measured final candidate byte-for-byte. Worker500617 bytes and
production Wasm500653 bytes retain their preceding hashes. Before local delivery,
the control-plane audit again finds all owned collectors/profiles/containers
closed and the original manual service unchanged. Commit, local18766 update,
asset identity and bounded post-deployment UI/flight checks are recorded in
`delivery-receipt.json`. Engineering delivery does not close the mixed Direct
response result, strict ordinary-stream failure or the other open capabilities.


## World-display read allocation and live eligibility

Evidence root: `viewer_verify_output/globe_world_read_20261108/`. Baseline is
`31ff03f`; the manual18766 service remains PID886650/invocation
108e371879254e5eb504b9dd6c767569 during implementation. Previous-turn allocation
stacks put372379372 estimated inclusive bytes below `WorldDisplayPlan.read`.
This motivates investigation, not attributing every overlapping GC to this stage.

That old diagnostic has119344712 estimated method-self bytes and21594064 below
`visible` itself. A fresh baseline has92373832/754352 instead, with different
progress and JIT/GC state. These observations are kept distinct; no invariant
per-call allocation or universal speedup is inferred from one profile.

The SDK now tests prepared cuts with standalone source-membership/eligibility
loops. It removes per-mesh `matches`/`acceptable` closures, key-array copies and
ordinary-region predicate closures. Every display read still checks the input
source descriptor, live geometry partitions, current camera, pressure, bridge,
visibility and error threshold. Candidate/coarse/submitted precedence, source-UV
fallback and publication ownership are unchanged. No new cache, retained row,
Native view, timer, owner, resource envelope or application workaround is added.
The packed owned-measurement intersection path remains direct; ordinary regions
keep strict UV overlap and skip sparse array holes.

The new funded-cut regression varies error across the exact1.25 threshold,
partition retirement/rearrival, camera versions, live bridges and pressure,
visibility, submitted fallback and safe temporary clipping between successive
reads. It requires independent results, unchanged owned descriptors, no
production on the display clock and zero final managed bytes. It also checks
conservative unknown visibility, empty/packed/sparse regions and boundary-only
contact. Existing source-group tests still revalidate all source components on
every read, including in-place mutations and mixed-source meshes; existing real
renderer tests preserve live publication flags and restored UV partitions.
Host renderer contracts pass with the new test included.

One fresh transient-inclusive16KiB/48-frame sampling profile per version, over
the original8s trusted reverse motion plus200ms tail, gives:

| Diagnostic observation | Fresh baseline | Loop candidate |
| --- | ---: | ---: |
| Estimated whole-profile bytes | 2285707028 | 2193286144 |
| Estimated read self bytes | 92373832 | 70325048 |
| Estimated inclusive read bytes | 374087020 | 298657056 |
| Estimated visible self bytes | 754352 | 917912 |
| Major GC count / total | 5 /100.477ms | 4 /98.974ms |
| Longest Major GC | 37.629ms | 47.300ms |
| Minor GC count / total | 100 /158.663ms | 93 /161.501ms |
| Longest Minor GC | 3.151ms | 7.219ms |

Read-self estimates drop about24%, inclusive read estimates about20%, and the
whole profile about4%. The new helpers have their own sampled costs; nested
inclusive values must not be added. Visible-self, maximum Major/Minor GC and
Minor-GC total regress. Cumulative motion-snapshot render counts are179→177,
applied-input counts181→180; these include preparation and cannot normalize
profile-only calls. Both traces finish without loss and both SDK runtimes close
with zero managed bytes, browser/profile/server stopped. Sampling overhead and
progress differences exclude these runs from product timing, RSS/heap ceilings,
exclusive CPU or all-event/physical-presentation acceptance. Continuous varied
imagery, ordinary streaming identity, historical exact-pixel cause, remaining
Native lifetimes, portable coordinator extraction and visible50ms remain open.

Twelve unobserved runs use three samples/backend/version in old/new/new/old/old/new
group order. Independent checks verify equal scene/data/Worker/Wasm, native Window
clock, precision, capacities and original phase deadlines; only SDK and case
snapshot references differ. These are means of per-run summaries/percentiles,
not pooled percentiles or compositor response:

| Observation | Worker baseline → candidate | Direct baseline → candidate |
| --- | ---: | ---: |
| Input apply mean | 16.946→16.480ms | 17.687→15.790ms |
| Input submit mean | 28.738→28.314ms | 28.333→26.000ms |
| Input submit P95 | 49.733→50.000ms | 51.200→47.000ms |
| Resource callback mean | 1.818→1.961ms | 2.032→1.934ms |
| Resource callback P95 | 4.667→5.033ms | 5.267→5.100ms |
| Display callback wait mean | 4.249→8.299ms | 4.909→5.201ms |
| Render mean | 11.118→10.992ms | 9.847→9.648ms |
| Initial preparation | 19.574→18.324s | 20.987→21.393s |
| Return settlement | 8.040→6.894s | 8.847→8.089s |

Both apply/submit/render means and return settlement improve in this batch.
Worker submit/render P95 and Direct initial preparation regress, so this is not
a uniform latency or all-event visible50ms acceptance. The preceding Direct
regression remains part of the history; these three samples do not establish
a universal or statistically isolated causal effect. All12 meet original phase
deadlines and close with zero managed bytes. All12 strict ordinary-stream checks
still fail only `Roundtrip changed converged sets`; all endpoint memberships match
across all12 within each phase, while initial1361 and returned1371 remain distinct.
No failed equality requirement or progressive-input distinction is waived.


A seeded2048-case old/new comparison requires exact complete emitted row
objects, target/coarse/submitted cut choices, coverage-pending flags and fallback
counts. It varies partition residency, camera/plan alignment, pressure, current
bridges, coarsening density, visibility regions, source mismatch, optional UV
indices, original-UV clipping, resident refinement and changed goal aliases.
All2048 match exactly (`world-read-differential.json`); this is an isolated policy
comparison, not a Native/GPU performance or continuous-image oracle.

All four private fixed-LOD-input Worker/Direct replays pass original precision,
phase deadlines, independent1371-fragment visible targets and full decoded RGBA
endpoint equality, each matching reference
`1ba6783cfbbe8b9988167b7df9c3395ac762a248beac996e8247c162908a6190`.
Historical rare single-pixel causes remain unresolved. Final pinned Node12.22.9
facade/renderer/runtime, real Wasm Direct/Worker ordered2MiB handoff, unified
imagery20-case and standalone dependency checks pass. These cases preserve
physical readiness and teardown independently of display observation.


Original oblique-flight and rapid-zoom routes pass both backends. The zoom near
endpoint retains its original permitted `source-limited` classification. Before
consolidated gates, all11 collection groups/22 browser runs and33 known collector
processes are closed, with zero managed teardown in every run and no remaining
owned profile, automation process or test container. The control-plane audit
confirms the original manual18766 PID886650/invocation unchanged, with no endpoint
requests used for final monitoring.


The fresh full baseline and SDK release gates pass, including38 SDK Native
tests,402 Web checks and9 captures. All three baseline/release/driver logs have
zero `warning:` matches. The five frozen source/test/document inputs match at
gate completion; only this result footer is added afterwards. Public browser
bundle1375799 bytes has SHA256
`f9342624d59247335e27cac9e7d63f716e1aa565271877c1eae630d06955f86c`,
matching the measured candidate byte-for-byte. Worker500617 bytes and production
Wasm500653 bytes keep their prior hashes. The post-gate control-plane audit
confirms no owned collector/profile/container remains and manual18766 is still
the original instance. Commit, local update, deployed assets and bounded
post-deployment UI/flight verification are recorded in `delivery-receipt.json`.
Engineering delivery does not waive GC/tail regressions or complete the open
visible-response, imagery, streaming, Native-lifetime and architecture targets.

### Live Native input ownership diagnosis, 2026-11-09

The reusable `--capture-native-inputs` navigation mode reads complete consumed
Native metadata without installing a replay. Optional bounded height-owner probes
identify present/valid/refined fragments and current producer revisions. These
symbols exist only in the private Wasm test target. The separate Python validator
checks canonical SHA256/counts, all four Native operation/revision fields and
closed collection. `captureEvidencePassed` never replaces the ordinary functional
verdict or grants product timing/memory acceptance. Commands, failure cases and
the causal experiment are documented in [SDK_INPUT_REPLAY.md](SDK_INPUT_REPLAY.md#普通流式输入的只读捕获).

Both backends' captured initial1361/returned1371 sets reproduce in a fresh Native
selector using the declared public camera. Returned availability with initial
heights stays1361; initial availability with returned heights does not converge;
both returned components converge1371. A retained controller and a fresh one
agree on the same returned input. A bounded44-trial reduction finds three existing
range changes sufficient for the full1371 target with returned availability.
All three initially have only one cached/active fragment despite two valid sides;
their ranges and producer revisions are current at the captured endpoints.

This isolates a dependency on same-node fragment range ownership, rather than
proving stale selection or requiring controller history. The current whole-node
range can expand when its other side enters the cache. Scope-correct conservative
bounds and precision readiness need further work. A private complete-fragment
filter still fails1371→1376 on both backends; it is preserved as failed evidence
and excluded from production. No threshold, deadline, source format or public
SDK contract changes are part of this diagnostic milestone. All prior streaming,
continuous visual/performance, Native lifetime and architecture targets remain
open; evidence is under `viewer_verify_output/globe_lod_inputs_20261108/`.

### Per-fragment height ownership and error, 2026-11-09

Complete read-only sample capture closes the preceding attribution limit for the
three sufficient range owners: both backends preserve every original-side sample,
interval and data level; the added side expands the old whole-node interval.
The refinement mask records generated children and does not identify changes to
the current fragment's samples. Independent complete-sample SHA256 and interval
validation is bounded to16 keys and65536 samples/fragment and remains private.

SDK height production and LOD now exchange per-fragment ranges under
`terra.lod-input.v2`. Each36-byte height row hashes the spatial key, fragment and
two binary64 bounds. C ABI49 and Worker50 replace prior contracts directly.
Each active side has its own conservative height box and projected error; the
patch takes the maximum visible-side error. Spatial coverage retains the existing
whole-diamond conservative footprint. Identical intervals reuse the computation,
preserving the zero-residual numerical baseline. Missing local metadata inherits
only from its producing parent side; removals invalidate affected inherited
descendants instead of preserving undisclosed retained history. No source format,
precision, phase deadline, capacity or application selection workaround changes.

Canonical owner rows reserve exact index capacity and skip unnecessary sorting.
A linear merge finds added/changed/removed intervals instead of per-row binary
searches. Existing nodes reuse their boxes when only active masks change;
new/changed boxes are computed once. This bounds ingestion work without adding
an undeclared cross-frame cache. The former union interval storage is removed.

The new Native contract checks off-side isolation, active-side error, metadata
removal and retained/fresh convergence. Two private source mutations independently
restore whole-node contamination or removed-metadata retention and fail the same
observable assertions; current SDK passes. Native SDK verification includes40
tests, explicitly adding the formerly compiled but regex-excluded input identity
test. Real Wasm capture/production parity and independent v2 encoders pass.

An intermediate active-union-box candidate still fails1361→1367 in both backends.
Independent side error yields initial1333/returned1333 in the first production
Worker/Direct reverse runs; strict four-set equality, original precision/deadlines
and zero teardown pass. The Native SDK reference has34 ready poses across
progressive/frozen phases, each endpoint1333, with independent full input/member
verification. Desktop runtime remains incomplete and desktop-target equality
still fails; overall Native diagnostic exit2 is preserved. Repeated product,
RGBA, route, full-gate and local delivery evidence is recorded separately under
`viewer_verify_output/globe_fragment_inputs_20261109/`. This does not close the
continuous imagery/visible50ms, historical pixel, remaining Native lifetime or
portable coordination goals. See [SDK_INPUT_REPLAY.md](SDK_INPUT_REPLAY.md#片段边界与误差契约2026-11-09).

The optimized production candidate passes six ordinary reverse runs at1333 and
the existing oblique/zoom routes on both backends. The independent current input
capture also passes ordinary functional checks. Product timing is mixed: mean
input-to-submit28.763→26.579ms Worker and27.158→27.117ms Direct, with some endpoint
preparation/return regressions. Per-run summaries are not pooled percentiles or
physical presentation, and changed target workload prevents isolated CPU claims.

Fixed-input image acceptance remains failed: one current Worker run differs by
one pixel/three channels, maximum delta16, despite equal declared inputs and four
sets. Its original images and failed verdict are retained. Three expanded GL/GPU
diagnostic runs do not reproduce it. A separate384-call loop is rejected as redraw
evidence because pending GPU receipts prevented display revision advancement.
These observations neither replace that failure nor establish its cause. Functional convergence,
strict image stability and final engineering delivery have separate receipts.

The corrected buffer-rebuild diagnostic confirms1379 actual GL draws/iteration
with zero GL errors. Two of32 immediate draws change one pixel each while every
rebuilt geometry buffer compares byte-for-byte equal to its original snapshot;
no event-loop callbacks or new LOD/height production intervene. This isolates a
rendering variation under resource reconstruction. Different affected pixels
and incomplete whole-pipeline attribution leave the original strict failure and
its cause open. Earlier invalid probe attempts, errors and cleanup are preserved
alongside `render-buffer-v9-pixel-isolation.json`; no diagnostic timing or GPU
ownership is treated as product acceptance.

Fresh full baseline and SDK release gates pass:40 Native SDK tests,402 Web checks
and9 captures, with zero `warning:` matches in all three gate logs. All32 frozen
inputs match at gate completion; only these result footers follow. Production
Wasm511286 bytes has SHA256
`c2a3dfefddabb682e071bbb58c95fcb9063152e72fb7ca807b8250ab5c1aa774`,
and the public browser/Worker/Wasm match the six measured production candidates
byte-for-byte. The Web harness's extra browser test exports and minified package
Worker match their respective declared sources. Control-plane audit closes all
18 collection groups/53 attempts and71 known collector processes, including
failures, with no owned profiles, automation or containers remaining. Local
commit/update, six served assets and bounded deployed UI/flight evidence belong
to `delivery-receipt.json`. This progress milestone closes ordinary streaming
set drift while strict pixel, continuous imagery, all-event visible50ms and
remaining SDK architecture goals stay open.

### Terrain texture footprints at MSAA edges, 2026-11-09

The SDK's source-UV shader used centroid-interpolated coordinates for implicit
texture derivatives. Centroid sampling keeps coordinates within a covered
primitive, but its less regular sample positions can degrade derivatives. See
[GLSL ES3.00 section4.3.9](https://registry.khronos.org/OpenGL/specs/es/3.0/GLSL_ES_Specification_3.00.pdf#page=57).
This is a texture filtering problem independently of the unresolved historical
single-pixel cause; a new passing group cannot replace that failed sample.

An affine-UV fixture supplies a known texture footprint over64 thin, rotated
triangles. Mip levels have distinct constant colors. The independent reference
fragment shader uses analytic constant gradients, rather than the production
shader's derivative calculation. Thirteen slopes and six target/previous/fade,
cell transform, source clipping and ancestor transform configurations yield78
full-frame comparisons. Both samplers and their different UV scales matter.
The release fixture also includes42 comparisons with production trilinear
filtering. Their quarter-turn right triangles and binary-representable slopes
provide exact affine gradients, avoiding an ambiguous floating-point oracle at
fractional mip blends. Both profiles remain full RGBA/digest comparisons.
All RGBA bytes and SHA256 must agree, with no image tolerance. A separate color
classification check identifies the analytic reference's mip/coverage; it does
not relax production-versus-reference equality. The declared fixture is
[texture-footprint-v1.json](../testdata/benchmarks/texture-footprint-v1.json).

The SDK retains centroid source/cell coordinates and clipping. A separate highp
perspective interpolant carries unscaled UVs for derivatives. `textureGrad`
receives those gradients transformed by the cell scale and each sampler's own
scale. Filtering settings, terrain/image precision, source requests, deadlines,
capacity, height/depth behavior and application policy are unchanged. The added
interpolant consumes shader interpolation capacity; cost is measured on the
normal product route. WebGL1 and the existing capability fallback continue to
use their non-centroid geometric path. This is an SDK adapter repair, with no
Web app workaround or API/ABI/protocol change.

The reviewed hardware120-case contract passes exactly on the new actual SDK
shader. Loading the archived old SDK into the same assertion/fixture code fails
all120 cases, with53296 accumulated differing pixels across cases:24240 from
the78 nearest-mip cases and29056 from42 production trilinear cases. The archived
bundle independently rebuilds from the `1bdca5e` surface shader and current
dependencies. Both runs close their browser/profile/server. This is a regression
counterproof for mip footprint accuracy, not proof of the old isolated pixel's
cause. The final focused contract also observes actual owned context loss after
deleting its GL objects. Test and independent evidence validation are integrated
into the Web SDK release gate; missing cases, different controls, nonzero pixel
differences, different digests and incomplete cleanup are rejected.

Separately, browser collection now registers attempts before waiting or parsing
the DOM. Missing evidence, runner failure, timeout and interruption retain the
owned PID, exit status and closure result. Unavailable SDK teardown stays unknown.
Six process-lifecycle contracts and a real startup-failure injection cover that
boundary; restoring the old collector loses the failed attempt. This prevents
an incomplete GPU diagnosis from disappearing from collection evidence.

Current experiments and subsequent route, timing, full-gate and local delivery
receipts belong to `viewer_verify_output/globe_gpu_invariance_20261109/`.
The normal production reverse route passes both backends in six candidate runs,
six archived-baseline runs and two bracket runs; the ordinary oblique and zoom
routes also pass both backends. All28 endpoints across the14 product runs keep
the same four terrain/imagery memberships. These are functional passes.
Shader-only timing comparison has a modest cost: mean input-to-submit is
27.277→28.698ms for Worker and28.446→28.687ms for Direct; preparation and return
also show regressions. These are means of per-run summaries, with limited
samples and execution-order/workstation effects, not physical display latency
or a proven causal magnitude. Strict fixed-input image acceptance still fails
three of four runs at(344,441), one pixel/three channels with maximum delta10.
Rebuilt, byte-identical GPU buffers also reproduce image changes. Original
failure evidence is retained; the centroid footprint fix does not close it.
A private placebo/zero-input experiment also still reproduces the rebuilt-buffer
variation when the unused height-origin uniform is zeroed in texture mode.
It does not justify a speculative production height/uniform change.
Original strict pixel failure, continuous varied imagery, visible50ms response
and remaining SDK coordination/lifetime extraction remain separate open targets.

Milestone engineering verification passed: a fresh complete
`bash scripts/verify_baseline.sh`, followed by
`SDK_RELEASE_SKIP_BUILD=1 bash scripts/verify_sdk_release.sh`. The CMake core16,
SDK Native40 and real Web403 checks pass, with9 captures and all120 analytic
footprint cases. Baseline/release/driver logs have zero `warning:` matches.
Production Wasm remains511286 bytes, SHA256
`c2a3dfefddabb682e071bbb58c95fcb9063152e72fb7ca807b8250ab5c1aa774`.
The public browser/Worker/Wasm bytes match the measured candidate; the Web
harness's extra exports and minified package Worker are recorded separately.
All test processes/profiles/containers are closed, and the original manual
service instance was preserved through the full gates. Failed or omitted SDK
cleanup evidence stays unknown. See `gate-acceptance.json`, `gated-bundles.json`
and `cleanup-after-gates.json`. Only these result paragraphs were appended after
the source/test freeze. Final commits, local service update, six served assets
and bounded UI/flight checks belong to `delivery-receipt.json`. This delivers
the independently proven mip repair; it does not accept strict pixel stability,
continuous imagery or visible50ms response, and the overall goal remains active.

### Native-independent GPU failure isolation, 2026-11-09

The next diagnostic milestone starts at `580249f`. Source, Native metadata,
resource coordination and GPU drawing need distinct replay boundaries. A
failure reproduced after removing Native/SDK scheduling narrows that failure;
it does not establish that the SDK's frozen shader or geometry is correct.
Evidence is in `viewer_verify_output/globe_gpu_replay_20261109/`.

The old V9 buffer probe compared cloned-buffer immediate draws with a normal
renderer capture without recording every original/restored immediate control.
New controls also vary with original buffers. Late tracing then captures eight
original-buffer draws with identical33109 recorded rendering calls and changing
RGBA. The complete46923001-byte packet retains actual program sources,1498
buffer readbacks,384 textures/mip readbacks, state and images. Compressed/raw
SHA256 and section bounds are independently checked. Capture-v2 successfully
uploaded the packet but its page subsequently failed by reading the response
body twice; that failed collection remains failed. Independent replay verifies
the saved artifact rather than replacing the failure with a new collection.

A bare WebGL page loads no SDK, Wasm, terrain source or camera/flight machinery.
Its first8-frame replay matches six complete source images exactly and also
varies; later brackets reproduce the historical(344,441) two RGBA values.
Reducing actual draws and compacting redundant setters/resources retains a
single terrain model plus sky:104 rendering calls,6 buffers,3 textures and2
draws. The portable input is512037 bytes including metadata; its complete page,
compressed reference and manifest total547942 bytes. The self-contained bundle
`portable-1175-v1/` reproduces two full-frame RGBA hashes in32 hardware frames.
Its partially exposed sky changes the absolute witness color to
`[163,175,172,255]`/`[173,182,181,255]`, preserving the original pixel location
and channel delta `[10,7,9]`. PNG decoding agrees with raw-RGBA digests.

Depth/color interpolation, invariant position, higher fog/sampler precision,
unconditional gradients, fixedLOD0, equivalent triangle-list faces, always-pass
depth, an owned4-sample RGBA8/D24S8 target and disabling MSAA all fail to remove
the observed variation. Quality-changing variants are diagnostics, not repairs.
Flat primitive labels also vary; multisample label colors are averages and
cannot identify a unique model without subset controls. All1267 captured vertex
buffers pass the finite-value audit. SwiftShader repeats32 compact frames
exactly, while Intel ANGLE/Vulkan varies. The software run uses a different
execution environment and is not hardware/performance acceptance. The attempted
EGL configuration creates no WebGL2 context, so it supplies no valid hardware
comparison. No driver attribution or strict image waiver follows from this.

The runtime remains the verified `580249f` implementation; no experimental
shader/state change is shipped. This milestone changes documentation and saved
diagnostic evidence only, so component build/deployment are not applicable.
All44 collection groups/45 attempts close their owned browsers, profiles and
temporary services; control-plane checks find48 known processes stopped and no
remaining automation/containers. The18766 manual service keeps its original
PID1252672/invocation. See `milestone-evidence.json`,
`portable-verification.json` and `cleanup-control-plane.json`.

Next, keep the small failing packet for graphics-path diagnosis and measure
the actual SDK submission path independently. One source frame sends1378
`debugMode`,1378 `textureState` and1378 `heightOrigin` uniforms; the first two
are constant zero and the last is unused for texture color. These counts are
not timing evidence. Any caching/removal needs height/debug output equivalence,
unchanged precision/coverage/ownership and fresh trusted-input product timing.
Strict pixels, varied continuous imagery, visible50ms and SDK coordination/
lifetime work remain open; the full objective is unchanged.

### Frame-scoped terrain uniforms, 2026-11-09

The WebGL adapter owns material submission; consumers keep the same modes and
diagnostic options. `surface_draw.js` writes the texture-debug flag once per
surface submission. It writes texture state on the first command and only when
that exact/fallback/missing value changes. This small integer comparison belongs
to the current submission and selected depth program; it never survives a frame
or context. Every draw retains all three original uniform values, including
inactive height and diagnostic inputs. Height origins remain per command.
No resource allocation, shader/precision change or public API is introduced.
This is a submission-work optimization, not a repair of the open pixel failure.

`tests/web_sdk/surface_uniforms.js` exercises four terrain origins, three
texture states and two image endpoints through the production renderer.
WebGL1/WebGL2 each switch between ordinary and logarithmic depth programs and
height/texture/debug modes, including fade weights0/.5/1. An independent draw
hook restores the former per-command values immediately before drawing as a
pixel oracle. Every candidate frame must match its complete RGBA SHA256, and
all three uniform values must match at each draw even in inactive branches.
The test checks visible height/debug/fade differences, uniform call counts and
observed context-loss cleanup. It joins the Web SDK release gate; its forced
readbacks are diagnostics and supply no performance timing.

Evidence is in `viewer_verify_output/globe_draw_uniforms_20261109/`. The first
variant also zeroed inactive height/texture-state inputs. Its six product runs
passed functionality but Direct conditioning/return means regressed from
19.781/6.752s to22.353/9.900s, despite lower command-issue time. Its raw12-run
comparison, ordinary route passes and failed four-run strict-pixel check remain
unchanged. More UV work and longer GPU completion observations coexist with
those slower samples; they do not establish the cause. That variant is not the
final implementation. The reduced change preserves every original draw value
and receives a separately declared comparison rather than replacing failures.

Baseline collection, functional/pixel acceptance, timing interpretation,
full gates and local delivery remain separate receipts. Strict pixels, varied
continuous imagery, physical visible50ms response and coordinator/lifetime
extraction remain open.

The reduced version's fresh comparison uses two archived-baseline and three
candidate cold samples per backend (old1 → candidate3 → old1). All10 runs pass
functionality, and all20 conditioning/return endpoints have the exact same four
terrain/imagery memberships with1333 terrain selections. The public bundles
differ only in `surface_draw.js`; production Native Wasm and Worker bytes match.
Mean command-issue time falls1.127→1.054ms for Worker and0.995→0.940ms for Direct.
These are means of per-run summaries, not pooled statistics or GPU/display time.
Input-to-submit is mixed: Worker26.956→27.971ms, Direct27.708→27.290ms. Worker
conditioning/return means are17.928/8.545→15.538/8.962s; Direct means are
20.154/9.640→22.330/6.547s. Limited samples and workstation/order effects
preclude an isolated causal effect. The small submission improvement does not
accept overall navigation latency, every-event visible50ms response or source
pixel stability. See `final-performance-comparison.json` and
`final-product-endpoint-membership.json`. The initial variant's strict check
fails1/4 runs at one pixel/three channels, maximum delta21; no failed result is
removed by this later comparison.

The reduced version's ordinary oblique and zoom routes pass both backends.
Its four fixed-input endpoint comparisons pass complete RGBA equality with
unchanged frozen Native guards and target memberships. The separate real-frame
probe checks all16536 scalar values across four1378-command frames, including
inactive inputs: debugMode/textureState writes fall2756→2 per frame, while all
1378 height-origin writes remain. This probe and its independent route check
pass; they are not product timing. See `actual-uniform-counts-acceptance.json`
and `final-fixed-input-acceptance.json`. Four endpoint pairs do not explain or
exclude the earlier independently reproduced hardware variation, so strict
continuous stability remains open. All18 collection groups close their test
resources;57 known process IDs are stopped, and the original18766 service
PID1252672/invocation remains unchanged before full gates.

Milestone engineering gates pass: fresh complete `bash scripts/verify_baseline.sh`
and `SDK_RELEASE_SKIP_BUILD=1 bash scripts/verify_sdk_release.sh`, including
CMake16, Native SDK40, Web404 checks/9 captures, all36 uniform controls/432
value checks and120 analytic mip controls. All three gate logs have zero
`warning:` matches. Wasm remains511286 bytes/SHA256
`c2a3dfefddabb682e071bbb58c95fcb9063152e72fb7ca807b8250ab5c1aa774`.
The1376611-byte public browser bundle and unchanged500617-byte public Worker
match the measured final candidate. Harness extra exports and the minified
package Worker are checked against their declared sources separately; they are
not claimed byte-identical to the public bundles. See `gate-acceptance.json`
and `gated-bundles.json`.

The original manual service and old browser bundle are preserved through the
full gates; all58 known test/gate processes and all owned browsers/profiles/
containers are stopped. Only these verification-result paragraphs are appended
after the12-file gate freeze. Routine commit, local18766 service update, six
served assets and bounded UI/flight checks are recorded in `delivery-receipt.json`.
There is no49 application/service deployment. This delivers the narrow uniform
submission change; the overall stability/performance objective remains active.

### Shared resource work slices, 2026-11-09

The milestone starts at `3115bcc`. An8.292s main-thread diagnostic profile
attributes about718ms of inclusive sampled time to world-display reads and891ms
to renderer resource advancement. Sampling has overhead, intervals nest, and a
large unattributed browser/program component remains; these are not exclusive
CPU costs or product timing. A separate bounded whole-route trace observes2092
resource turns,969 over4ms, including46 late coverage/world/upload entries among
the64 longest turns. A turn could prepare CPU data, advance world work and then
open another6ms upload budget. Evidence belongs to
`viewer_verify_output/globe_resource_coordination_20261109/`.

`FrameCoordinator` passes the same absolute host deadline to every captured
background callback. The Wasm adapter forwards that deadline. Portable SDK
`CooperativeStages` owns only a bounded cursor, retaining no payload or callback
snapshot. WebGL consumes completed GPU receipts before optional producer work,
including publication of the validated available imagery cut. Admission and
request-tree preparation remain separate. The independent display clock still
applies animation and input before submission. The Web application adds no
scheduling policy; background producers and receipts need no animation frame.

The adapter resumes13 optional stages with that shared deadline:

| Stage | Owned work |
| --- | --- |
| 0 | Reconcile the latest presented demand; yield once before ordinary preparation |
| 1 | Cooperative imagery footprint selection |
| 2 | Texture resource share |
| 3 | Cooperative visibility proofs |
| 4 | Image admission after dependency/capacity changes |
| 5 | Missing geometry queue recovery |
| 6 | Image decode preparation |
| 7 | Dispatch admitted UV partition work |
| 8 | Prepare geometry publication |
| 9 | Coverage images, capped by the remaining slice and1ms |
| 10 | World-display work |
| 11 | GPU uploads with existing byte/object limits, capped by the remaining slice and6ms |
| 12 | Capacity-pressure resolution when no GPU batch is pending |

An exhausted stage resumes before its successors; a completed indivisible
stage yields to its successor after an overrun. Failed allocation retains its
16ms retry wake, rather than immediately issuing the same allocation again.
CPU-only upload preparation that exhausts time keeps its demand and upload
opportunity; clearing that demand stranded meshes in an early implementation.
UV upload completion no longer implicitly dispatches another CPU partition
batch. Partition dispatch and footprint/visibility work receive the same host
credit. No compatibility path or application-side scheduler is added.

A stage cannot preempt an operation that has already started. Synchronous
reconciliation, receipt validation/availability publication, admission and queue
ranking can still exceed4ms. This is cooperative credit accounting, not a hard
4ms execution guarantee. Shader arithmetic, CBDAM, imagery topology, precision,
working-set capacities, route deadlines and serialization remain unchanged.
One display plus one allocation batch remains the GPU bound; resources publish
only after their own receipt. Display coalescing retains its original time
origin: a slow GPU validation consumes the existing merge window and must not
open another16ms interval afterward.

Focused contracts cover shared credit across different host jobs, resumed
phase/upload fairness, expired dispatch, no implicit CPU producer from a UV
upload, allocation retry, slow validation, pause/destruction and ownership
release. The mixed-mesh fixture explicitly delays one independent GPU group,
forcing an actual mixed submission regardless of cadence. Its strengthened
24-case retention contract passes the archived and new renderer, while the
archived renderer fails the initial shared-deadline contract. No mixed-display
or retention assertion is removed.

Discarded experiments remain visible. The initial four-phase version passes
16 production route runs but fails2/4 fixed-input RGBA comparisons, at2 pixels/
6 channels (maximum delta17) and1 pixel/3 channels (maximum delta10). Its timing
comparison does not establish overall improvement. A first13-stage trace has
2468 turns,966 over4ms and no late phase starts in its longest64 turns, but
reveals a hidden UV-upload tail dispatch costing about33ms of CPU work. Its
product comparison is stopped by the source guard after the archived baseline
closes; it is not the final candidate. The tail dispatch is then removed.

Fresh final diagnostic, uninstrumented production routes, fixed-input pixel
checks, full gates and local delivery have separate receipts. Diagnostic traces
are not product timing. The earlier independently reproduced graphics failure,
continuous varied imagery and every-event visible50ms response remain open.

The final diagnostic (collected2026-11-13) observes2024 resource turns,744 over4ms,
and23637 optional-stage starts with zero starts after their shared deadline.
Its retained longest64 turns contain no implicit partition dispatch from UV
upload. The longest observed partition-dispatch call is19.2ms; its indivisible
queue preparation remains outside a hard execution bound. See
`final-turn-diagnosis.json` and `final-turn-trace-acceptance.json`. These counters
are diagnostic observations, not a causal timing comparison with earlier runs.

All12 uninstrumented reverse-navigation timing runs pass, followed by both
backends' ordinary oblique and zoom routes. Four literal terrain/imagery sets
match at all24 timing endpoints, including1333 terrain selections. The public
Native Wasm and Worker bytes match the archived baseline. Module comparison
identifies only five changed SDK modules and the new cooperative-stage helper;
shader inputs/arithmetic and application behavior are not changed. See
`final-product-endpoint-membership.json` and `final-performance-comparison.json`.

The three cold samples per version/backend do not establish overall speedup.
Worker mean input-to-submit changes26.480→28.397ms, with mean per-run P95
48.633→51.200ms; Direct changes27.563→27.580ms and48.067→50.133ms. Worker
conditioning/return means change17.230/9.274→20.085/8.172s; Direct changes
21.252/9.588→23.234/8.020s. Initial convergence is slower while return convergence
is faster. Means of per-run percentiles are not pooled percentiles. Ordinary
workstation activity, limited samples and group order prevent an isolated
causal attribution. One candidate Worker background callback reaches60.7ms;
shared optional-work credit does not preempt every callback or accept visible
50ms response. See `final-motion-tails.json`. The scheduling-contract correction
and its engineering delivery must remain distinct from overall performance and
continuous image acceptance.

The final fixed-input group collects and closes all four runs, but the strict
RGBA check fails3/4: Worker1 differs at2 pixels/6 channels (maximum delta10),
Direct1 at1 pixel/3 channels (maximum delta10), and Worker2 at1 pixel/3 channels
(maximum delta19). Direct2 has complete endpoint RGBA equality. Every run keeps
zero Native input drift, the frozen target and zero managed bytes on teardown.
`final-validation-pipeline.json` therefore reports failure; it is not relabeled
as a passing image/product acceptance. Unchanged shader arithmetic and the
earlier independent GPU packet do not prove why these new comparisons vary.
All18 collected groups and67 known processes are closed before full gates,
including discarded experiments and the stopped baseline-only comparison. The
original18766 service PID1378009/invocation remains active; no application or
service is deployed to49. See `final-fixed-input-acceptance.json` and
`cleanup-before-gates-control-plane.json`.

Milestone engineering gates pass after a fresh complete
`bash scripts/verify_baseline.sh` and
`SDK_RELEASE_SKIP_BUILD=1 bash scripts/verify_sdk_release.sh`: CMake16,
Native SDK40, Web404 checks/9 captures,120 analytic mip controls and36 uniform
controls/432 scalar values. All three final gate logs have zero `warning:`
matches. The 1380530-byte public browser bundle and unchanged
500617-byte public Worker match the measured final candidate. Wasm
remains511286 bytes/SHA256
`c2a3dfefddabb682e071bbb58c95fcb9063152e72fb7ca807b8250ab5c1aa774`.
Harness-only exports and the minified package Worker are checked against their
declared sources separately. See `gate-acceptance.json` and `gated-bundles.json`.

The first full gate stops at desktop viewer startup on an invalid ELF relative
relocation in the local Qt test image's `libLLVM-12.so.1`. One bit in record140410
changes type8 to8200; restoring it reproduces the complete original package MD5
`8f6089742b1006d11d671d3aa6ddaf80`, version1:12.0.0-3ubuntu1~20.04.5. The restored
isolated image passes the focused viewer check and then the complete gates.
The canonical local `qt-dev-env` test tag points to that restored image; the
original image is retained. No library version, host driver or production
browser/Wasm input is changed. Initial failure logs, ELF inspection and
`qt-runtime-repair.json` preserve this environment repair. It does not explain
or waive the independent hardware pixel failures.

The old18766 service/browser stays unchanged through the gates, and all owned
gate containers and known test processes stop. Only these result paragraphs
are appended after the17-file gate freeze. Routine commit and local18766
deployment evidence, six served assets, bounded UI/flight checks and final
cleanup belong to `delivery-receipt.json`. The scheduling contract is delivered
separately from overall performance, strict image stability and physical visible
50ms acceptance. The full stability/performance objective remains active.

### Partition pricing validation boundaries, 2026-11-13

The next milestone starts at `88cdbbb`. It keeps the shared resource clock and
examines remaining partition-dispatch work. Evidence belongs to
`viewer_verify_output/globe_partition_dispatch_20261113/`. Initial Worker/Direct
CPU-profile and trace runs close correctly and reach the original targets.
Their dispatch components attribute most long calls to group preparation,
not sorting. Inclusive sampled world-display reads still consume roughly745/
728ms of each8.3s main-thread motion profile. Nested samples, observer cost and
a large unattributed program component preclude an exclusive CPU/GPU or whole
product timing claim; world reading remains a separate measured workstream.

`PartitionGroups.price()` validates every mesh owner while collecting a group,
but previously repeated that entire validation for each row in a synchronous
loop. It repeated two such scans for each result row after one batch planner
returned. Each scan can itself walk all geometry owners, cells and borrowed
outputs, making these synchronous segments quadratic in group size.

The correction validates before synchronous row collection, after a group
planner's asynchronous result, and before complete-group funding. Individual
asynchronous planners retain their checks before dispatch and after each await.
No validity answer is cached across a yield, frame or resource change. Numeric
plan shape and byte-count validation, live funding, whole-group output credit,
borrowed destinations, cancellation receipts and teardown remain required.
The Web application, Native/Worker ABI, shader arithmetic, precision, capacities,
terrain/imagery formats and original route deadlines do not change.

A focused real-pricer contract counts geometry-owner membership visits at16,
128 and512 rows, including resident rows and batch-priced missing outputs. The
archived implementation fails at16 resident rows with272 visits; the candidate
uses32. Its512-row cases use1024 and1536 visits, bounded linearly. Generation,
geometry owner, partition-map and pause changes during asynchronous pricing
reject output admission; teardown has zero ledger bytes. This operation-count
counterproof is not a product timing benchmark. Existing complete-group,
shared-workspace, delayed-cancellation and full renderer contracts pass too.

A separate before/after Direct probe observes actual display groups as large as
617 meshes. The archived617/587/435-mesh prefixes perform617/587/435 complete
validations and take35.8/33.1/40.5ms under the observer. A candidate400-mesh prefix
performs one validation and takes0.6ms; other observed prefixes still take up to
4.1ms. Group mixes differ (248 vs225 groups), and the validation observer adds
per-call cost; these are diagnostic evidence of repeated work, not a paired
latency comparison or a hard execution bound. See
`pricing-diagnostic-comparison.json` and `price-validation-counterproof.json`.

Uninstrumented production timing, ordinary routes, fixed-input pixels, full
gates and local delivery have their own receipts. Previous strict pixel
failures and every-event physical50ms response remain open. A successful
pricing correction must not be reported as overall SDK capability acceptance.

The first product-comparison attempt in this milestone selects the wrong older
experimental SDK snapshot. Its actual2db47a… bundle does not match delivered
`88cdbbb`/b1ddc7…, so that comparison is rejected. The orchestration parent is
paused; its active six-run collection closes normally before the parent is
terminated. Both raw groups remain under `baseline-a/` and `candidate/`, with
`aborted-product-comparison.json`. No SDK code or prepared browser input is
changed to stop it. Only fresh `final-*` groups use the correct pinned baseline.
The corrected driver checks the baseline SDK hash before/after collection and
freezes all SDK/adapter sources. Private replay has exactly the declared
`testAbi` footer export; every SDK module body must equal the production build.

All12 corrected reverse-navigation timing runs pass. The four literal spatial
sets match at all24 timing endpoints, including1333 terrain selections. The
Native Wasm, Worker and scene/precision/capacity/data declarations match; only
`adapters/webgl/partition_groups.js` changes in the SDK module comparison.
The separate per-run motion diagnostics are reset before movement. Their
averages span that motion; percentiles describe bounded recent samples and
are not pooled across runs. See `final-performance-comparison.json` and
`final-product-endpoint-membership.json`.

Three cold samples per version/backend show mixed overall results. Worker
conditioning/return means change19.827/8.352→17.833/7.815s; Direct changes
23.093/7.399→23.978/8.656s. Mean input-to-submit changes27.038→27.913ms for Worker
and29.396→28.830ms for Direct. Mean per-run P95 changes46.667→51.567ms and
49.800→51.967ms respectively. These limited samples, group order and ordinary
workstation effects do not establish an isolated causal effect or overall
performance acceptance. The operation-count improvement is established, while
physical visible50ms response and broader cold convergence remain open.

The corrected final fixed-input group closes all four runs but fails strict
RGBA equality in3/4: Worker1 differs at2 pixels/6 channels (maximum delta10),
Direct2 at1 pixel/3 channels (maximum delta17), and Worker2 at1 pixel/3 channels
(maximum delta10). Direct1 passes full endpoint equality. Native input drift
is zero in every run. The pipeline retains its failed overall verdict; neither
the operation-count correction nor successful ordinary routes waive pixels.
See `final-fixed-input-acceptance.json` and `final-validation-pipeline.json`.
All11 collection groups, including rejected-version data and diagnostics,
close before gates;47 known processes are stopped. The original18766 service
still runs `88cdbbb`. The later engineering delivery remains separate from
strict image, continuous varied imagery and full performance acceptance.


### Cancelled Native measurement input and pressure diagnosis, 2026-11-13

The first full baseline for partition pricing passes, but the following release
run fails its original Direct2MiB ordered handoff. An isolated delivered88
pricing implementation also reproduces the same wait: the current three-mesh
identity matches the refused input and the capacity revision has not advanced.
No queued display, work or input remains. This differs from the earlier repaired
stale-membership and early-notification counterexamples. Original logs remain;
later passing samples do not discard those failures.

A failure-only probe preserves the failed verdict while inspecting the live
runtime. A104724-byte minimum Native grant is refused at2048406 owned bytes,
a55978-byte peak deficit under2097152 bytes. A forced retry repeats the refusal;
reclaiming old input and resetting its idle Native tree also do not converge.
This establishes a real production peak in the retained mixed-cut ordering,
not its complete cause or a proof that its required working set cannot fit.
A broad test-only bypass for every capacity-blocked refresh skips the required
three-mesh precision observation and is rejected in all four actual old/new
runs. That attempted bypass is removed; budget,3s attempt,30s outer deadline
and three consecutive successful precision samples are unchanged. Evidence:
`ordered-capacity-diagnosis.json` and `rejected-publication-hypothesis.json`.

The investigation finds a separate deterministic ownership defect. Cancelling
an idle imagery producer clears its completed-plan marker, but optional Native
input can remain in preparation history, transport history and the Native tree.
The cache reclaimer previously required that marker before releasing all three.
An actual Direct Wasm counterexample retains153012 bytes after pressure, rather
than the required45060-byte persistent bridge page. Received renderer rows are
independent and remain byte-identical. The new JS contract also rejects this
condition on the archived implementation.

The shared Direct/Worker cache reclaimer now accepts an idle cancelled producer
with no remaining plan. Incomplete retained plans and every active projection,
measurement, fitting, Native task, transport quote and queued delivery still
protect their input. Projection work participates in the reclaimer revision,
so a provider exhausted while it is active can be reconsidered when it ends.
This changes no public ABI, precision, route deadline, source format or Web
application flow. The unchanged production Wasm remains511286 bytes.

Actual Direct/Worker contracts cover completed and cancelled producers in four
separate runtimes. All reclaim to45060 bytes, preserve all606 received numerical
rows byte-for-byte and keep1.1718750523 pixel error. Every runtime then completes
its original five-transition2MiB round trip and destroys with zero ledger bytes.
Worker cancellation waits for the actual ownership-reset receipt before the
pressure assertion. JS cache/delivery, runtime and renderer checks pass. See
`cancelled-cache-proof.json`; this independent correction does not claim to fix
the separate ordered mixed-cut peak or accept the complete SDK objective.

The earlier final-* browser data measures the pricing-only candidate. The
combined pricing/cache implementation has fresh delivery-* timing, original
routes and strict fixed-input collections. Native/data/scene/precision/capacity
remain fixed; the declared browser changes are partition pricing and this cache
module, and the Worker changes only this shared cache module. Final comparisons
must use these fresh bytes rather than reuse the pricing-only measurements.


### Retire completed Native subdivision work, 2026-11-13

The measured mixed-cut deficit has a concrete unnecessary lifetime. The Native
projection cursor owns subdivision order and domain scratch. After its last
semantic row is copied into the separately funded raw-row arena, compaction and
canonical input no longer read that scratch. Previously the cursor retained it
until the whole projection was destroyed, so the next destination competed with
already completed work. Empty completed projections retained it too.

`surface_projection_work` now destroys that cursor at both completion edges.
Raw rows, compaction storage, model/source and final input keep their existing
owners. The cursor frees its physical array before returning credit; its null
pointer prevents a second destruction. No projection arithmetic, ordering,
threshold, CBDAM/imagery format, public C ABI49 or Worker protocol50 changes.
The Web application receives no workaround.

| Preparation stage | Required live owners | Released at this edge |
| --- | --- | --- |
| Count and generate | Immutable model/source, cursor, funded raw/compaction destinations | None still read by generation |
| Generated numeric rows | Raw rows, compaction work and source needed for canonical copy | Completed subdivision cursor scratch |
| Canonical input copied | Owned canonical numbers and consumer loans | Projection/source work through the existing receipt |
| Cancelled idle producer under pressure | Received renderer rows remain independently owned | Optional preparation/transport/tree references |

Native and old-Wasm counterexamples reject the previous lifetime. The regression
fills all other work capacity, then requires a real peer grant after generation;
actual allocation/free order remains checked independently of that artificial
reservation. Native and Wasm now pass. The actual Wasm model contract checks33
nonflat terrain cases, including shallow/deep/selective, visible oblique and
empty projections. All19 subdivision cases return101888 bytes before the next
stage, keep semantic results and finish with zero handles/raw ABI allocations.
See `cursor-credit-proof.json`.

An additional public-production C2/C8 comparison preserves16 complete actual
measurement cases. All292096 bytes of IEEE summaries/hulls and packed region
rows have identical per-case SHA256, including global/oblique/grazing views,
DPR and tight/loose paths. Original canonical planning, selective refinement,
transfer, request lifetime and teardown assertions run in both versions.
`native-byte-witness-proof.json` is a numerical witness, not an image oracle.

Eight unobserved original ordered contracts now pass both backends:16 runtimes
keep the original2MiB budget,3s attempt,30s outer deadline and three consecutive
precision observations. The previously stalled9/11/7 cut reaches643 measured
rows. The full Worker/Direct contract passes too. A separate diagnostic observes
a104724-byte grant admitted for the same7,9,11/model7 identity at1989418 owned
bytes, ending at2094142 within2097152. Other owner totals differ from the old
failure; this is real admission evidence, not a paired timing or whole-working-
set identity claim. Original failures and the rejected broad test bypass remain.

The final production Wasm is511892 bytes/SHA256
`c8cb4fc67a7abf54ace9a3633b44abd0adbc3debbe67142c0ffb53350b243ec5`.
Its matching private replay is534374 bytes/SHA256
`533018bf5bf34663606356fbf6e28ef127a2b0891c5c09bdf8526b393bd6c6d3`.
Both builds contain zero compiler warnings. This is payload-work lifetime
accounting, not a reduction claim for Wasm heap capacity, process RSS or driver
residency.

The completed delivery-* group measures combined JavaScript fixes with the old
C2 Native input. Its Worker oblique endpoint exceeds the original deadline;
Direct passes, and both zoom runs pass. The final cursor-* group uses the new
Native bytes: all10 ordinary runs (six reverse timing, two oblique, two zoom)
pass the unchanged independent criteria. Its private replay keeps every SDK
module body/public header and exactly the declared test exports. The private
Worker has the original test-only wrapper, byte-identical to the prior private
Worker; it is checked separately from public Worker bytes. No timed sample is
replaced after its verdict. Orchestration classification/path/wrapper mistakes
are retained separately; missing original collector process exits are explicit
nulls while completed run outcomes, inputs and cleanup are independently checked.

Across the six C2/six C8 timing runs, every literal spatial set matches at all24
endpoints, including1333 terrain selections. SDK JavaScript, Worker, collector,
scene/data/precision/capacity declarations are unchanged; only Native Wasm and
case references differ. Three-sample per-backend means are:

| Observation | Worker C2 → C8 | Direct C2 → C8 |
| --- | ---: | ---: |
| Input apply mean | 16.948→16.164ms | 17.562→17.009ms |
| Input submit mean | 28.699→28.061ms | 28.432→27.382ms |
| Input submit P95 | 50.900→52.367ms | 52.467→46.867ms |
| Resource callback mean | 2.154→2.060ms | 2.077→2.196ms |
| Initial preparation | 19.737→20.907s | 23.494→23.612s |
| Return settlement | 9.390→8.741s | 8.412→10.016s |

These are bounded per-run summaries, not pooled percentiles or physical display
latency. Group order, small samples and workstation effects preclude a universal
speedup claim. Worker tails and both cold-preparation means regress; Direct
return settlement regresses. The memory/operation-count repairs are distinct
from every-event visible50ms and overall convergence acceptance.

The final four fixed-input runs close correctly with zero Native input drift,
but2/4 fail strict endpoint RGBA: Worker1 differs at one pixel/three channels
(maximum delta17), Direct2 at one pixel/three channels (maximum delta9). Direct1
and Worker2 match exactly. Historical C2, pricing-only and independent GPU replay
failures remain visible. The final pipeline retains its failed overall verdict;
no Native lifetime, successful route or numerical-byte result waives pixels.

### Terrain interpolation domains and deep mip precision, 2026-11-13

The subsequent complete baseline and Native/Wasm release stages pass, including
the original2MiB ordered handoff. The Web release stage fails at
`replay_native_cache_preserves_display` after208 checks. Native reclamation
returns5714280 bytes and leaves exactly3226080 bytes required by the resident
positions/UVs. Display sequence231 and mesh identity are unchanged, but the
640×360 RGBA digest changes. That failed release remains recorded in
`globe_partition_dispatch_20261113/gate-failure-v2-web/`; an instrumented diagnostic
which later passes404 checks does not replace it.

The diagnostic captures the actual78-draw GPU submission before and after
reclamation:87 buffers,14 textures with their mip levels, two programs and the
ordered GL calls. Captured program/call/state/buffer/texture hashes match across
reclamation. Eight immediate redraws before reclamation already contain a
one-pixel variant at525,282 (maximum channel delta67). Independent replay, with
no SDK/Native/transport, reproduces that variant and another at526,285. Its64
baseline frames produce three exact RGBA images;61 match the captured variants.
The older two-draw1280×757 packet also varies in a fresh64-frame control.
These observations isolate a rendering problem; they do not establish a driver
defect or a cache-reclamation cause.

The WebGL2 terrain program now interpolates one centroid coordinate in the
domain required by that draw. Source-cell clipping uses raw source UVs and
derives both clipping and texture coordinates from that same value. Geometrically
clipped/deep cells normalize UVs in the vertex stage before interpolation. A
separate non-centroid varying supplies derivatives in the selected domain;
only source-domain derivatives require the cell-scale multiplication. This
removes a duplicate centroid varying while retaining the precision required by
deep cells. It also avoids amplifying already rounded derivatives of a tiny
source interval. MSAA, geometry, depth encoding, image mip chains and existing
source-cell precision limits retain their roles.

The [GLSL ES3.00 interpolation contract](https://registry.khronos.org/OpenGL/specs/es/3.0/GLSL_ES_Specification_3.00.pdf)
requires a centroid location within the covered primitive/pixel and cautions
that centroid derivatives can be less accurate. It does not prove the cause of
this observed temporal variation. Sharing the color/clipping coordinate and
keeping footprint interpolation separate are SDK data-flow decisions; the
hardware cause remains narrower than a general portability claim.

An additional independent deep-cell regression maps the source interval
`[0.5,0.5+2^-20]` across128 pixels and a256-texel, color-coded mip chain. The
analytic footprint is two texels, so every interior pixel must select mip1.
The old production shader fails at1,1; the new shader passes. Existing deep-cell
texel-detail, cell-order, sparse-coverage, subpixel-sliver and depth comparisons
also pass for all four WebGL/precision configurations. All120 footprint cases
still match exact independent RGBA references. The reference now has its own
raw-UV vertex shader and analytic gradients, separate from production domain
selection. The renderer JavaScript contract passes as well.

Both frozen GPU packets compile the exact new production shader text, including
their original perspective/logarithmic depth variants. Each64-frame replay has
one RGBA image and zero differences between repeated frames. Every new640×360
frame matches its original correct reference. The older packet consistently
selects the previously observed163/175/172 variant at344,441 instead of its
single173/182/181 reference; this is not a claim of equality to that reference.
The shader/source hashes, all diagnostic alternatives and their cleanup receipts
remain under `globe_partition_dispatch_20261113/reclaim-gpu-replay/`.

These are focused results. Fresh product routes, strict fixed-input endpoint
replay and consolidated baseline/release gates are required for the combined
candidate before commit and local18766 delivery. Previous failed pixel, route
and performance results remain part of the record.

Fresh milestone engineering gates pass: full `bash scripts/verify_baseline.sh`
and `SDK_RELEASE_SKIP_BUILD=1 bash scripts/verify_sdk_release.sh`, including
CMake16, Native SDK40 and Web404 checks/9 captures. All120 analytic mip controls
and36 uniform controls/432 scalar values pass; final gate logs have zero
`warning:` matches. Wasm is511892 bytes/SHA256
`c8cb4fc67a7abf54ace9a3633b44abd0adbc3debbe67142c0ffb53350b243ec5`.
The 1381443-byte public browser bundle and
500844-byte Worker match the measured combined candidate. Harness-only
exports and the minified package Worker are verified against their declared
sources separately. See `domain-gate-acceptance.json` and `domain-gated-bundles.json`.

The existing18766 service remains on `88cdbbb` through the full gates. All owned
test browsers, temporary services and gate containers close before delivery.
Only these verification-result paragraphs are appended after the
14-file source/test/documentation freeze. The new deep-mip regression and all four strict fixed-input endpoint runs pass.
Routine commit, local18766 update, six served assets, bounded UI/flight checks and final
control-plane cleanup belong to `domain-delivery-receipt.json`. These UV-domain, pricing, cancelled-input and Native work-lifetime corrections
do not accept the full SDK stability/performance objective; physical50ms
response and continuous varied-image correctness remain separate requirements.

### Intrinsic facing preparation experiment, 2026-11-13

The experiment starts from delivered `0b1e7fd`. A funded optional preparation
stores twelve intrinsic normal/position values per mesh block while leaving
camera-dependent visibility live. Its focused120-view test removes92160
repeated derivative reads and57600 position reads, with exact raw/prepared
results, independent clipped-face visibility and explicit reclamation checks.
These operation counts do not establish a product performance benefit.

The frozen candidate completes20 browser runs with the original scene,
precision, capacity and endpoint deadlines:12 trusted-input comparisons,
4 ordinary oblique/zoom runs and4 strict fixed-input endpoint replays.
All16 input/ordinary cases pass. Three strict replays pass; Direct repetition2
fails because pixel(694,501)'s red channel changes107→108. Native input guards
report no drift, declared views match, and both endpoints retain the same1333
terrain targets and1378 terrain submissions. This failure remains rejected.

The timing comparison brackets6 candidate runs with6 baseline runs, giving
3 independent runtimes per version/backend. All24 timing endpoints have identical
literal terrain/imagery memberships. The following P95 entries are means of
bounded per-run percentiles, not pooled percentiles or physical presentation:

| Backend | Baseline input→submit P95 mean(ms) | Candidate P95 mean(ms) | Baseline settlement mean(ms) | Candidate settlement mean(ms) |
| --- | ---: | ---: | ---: | ---: |
| Worker | 50.300 | 51.133 | 6651.067 | 8859.900 |
| Direct | 51.933 | 47.200 | 7326.567 | 8510.700 |

Direct render/input tails improve in these samples while Worker does not show
a consistent benefit; settlement means increase in both. Small sequential
workstation samples do not prove an isolated regression cause or a universal
speedup. The candidate therefore does not earn performance acceptance.

A subsequent4-run old-SDK strict control and2 candidate Direct GPU captures
pass their original checks. Four complete snapshots have identical
content-normalized draw records; each contains1379 draws including atmosphere,
and its8 immediate original-buffer draws reproduce the endpoint image.
Those later successes neither supersede the failed run nor identify its cause.
The snapshots describe readback after those loops; independent replay fidelity
and the uncaptured original failure remain separate requirements.

The five implementation/test files are restored to `0b1e7fd`; no new facing
allocation or prepared-data kernel is accepted into the SDK. The complete
six-file candidate, patch, frozen bundle hashes, all failures,20-run matrix,
negative controls and GPU payloads remain under
`globe_display_reads_20261113/`. See `retired-facing-candidate.json`,
`performance-comparison.json`, `endpoint-pixel-difference.json` and
`endpoint-gpu-inspection.json` for the exact evidence and its limits.

The captured submission also records30355 GL calls, including13798 uniform
writes;11333 repeat the same program/uniform arguments within that submission.
This identifies a larger command-issue opportunity for investigation. Any
future elision must preserve each draw's values and invalidate state at
submission/observer boundaries. The count is not a measured latency saving.
The Web application gains no scheduling, culling or rendering policy.

This record changes documentation only. Build and deployment gates are not
applicable; the delivered18766 runtime remains unchanged. The SDK stability and
performance objective stays active, including continuous varied-imagery
correctness, physical every-event50ms response and portable coordination
currently retained in the Wasm adapter.

### Fixed-packet GPU repeatability, 2026-11-13

Independent replay now exercises the current captured packet without Native,
Worker, terrain/imagery acquisition or camera motion. The source-generated
production logarithmic terrain shaders exactly match the captured shader bytes;
the browser bundle/Worker/Wasm remain identical to delivered `0b1e7fd` after
retiring the facing prototype. Every replay recreates1498 captured buffers and
384 captured textures, including their actual mip levels, with4 MSAA samples and the original
depth/stencil precision. Asset hashes and complete browser/context cleanup are
verified separately from pixel acceptance.

The unmodified30355-call replay produces3 distinct RGBA images in32 frames;
29 frames match the captured reference. Other frames differ at single pixels
such as(484,472) and(50,395), with channel deltas up to9. This independently
reproduces fixed-input rendering instability; it does not prove that these
different coordinates share the original endpoint failure's root cause.

Static comparison finds equal effective uniform values at all1379 draws in the
uniform-elided control, which removes11333 redundant calls but also varies. Additional predeclared
shader and target/export probes retain every failed result:

| Diagnostic | Frames | Unique RGBA images | Frames matching original capture |
| --- | ---: | ---: | ---: |
| Original packet | 32 | 3 | 29 |
| Repeated uniform writes elided | 32 | 5 | 18 |
| Highp terrain samplers | 32 | 2 | 31 |
| Affine-numerator gradient calculation | 32 | 5 | 0 |
| Affine gradient plus highp samplers | 32 | 7 | 0 |
| Smooth lookup for geometrically clipped cells | 64 | 3 | 0 |
| Raw readback without export during rendering | 64 | 3 | 61 |
| Owned RGBA8/depth24/stencil8 MSAA4 target | 64 | 4 | 59 |

All probes collect and close correctly; none passes repeatability. Modified
shaders can intentionally differ from the original image, so original-image
fidelity and within-variant repeatability are distinct checks. No diagnostic
shader, uniform elision, larger framebuffer or backend/driver change is accepted
as a production fix. Neither in-loop Canvas export nor rendering to the default
framebuffer is required for this reproduction. A driver cause is not established.

Conservative Float32 CPU projection with a two-pixel margin narrows each of
four observed coordinates to4–6 candidate draws. The candidates use no fragment
cell clipping and settled texture bindings. This is a search bound, not a proven
minimal GPU reproduction or a unique visible triangle. The next step is to
retain the necessary candidates and distinguish primitive/depth winners from
UV/gradient sampling before changing the SDK. Preserve MSAA, filtering, depth,
precision and the original full-scene failures throughout that reduction.

The complete packet, integrity receipts, production shader identities, raw
RGBA comparisons, source/target probe plans and conservative triangle candidates
remain under `globe_display_reads_20261113/`. See `uniform-replay-results.json`,
`shader-replay-results.json`, `target-replay-results.json` and
`capture-pixel-candidates.json`. These isolated diagnostics are neither product
timings nor acceptance of continuous imagery or the overall SDK objective.

### Visibility probes and whole-frame depth rejection, 2026-11-13

Categorical draw colors further distinguish visibility from texture color at
(484,472). The full1379-draw scene has63 frames with all four samples colored
for draw1082 and one frame whose resolved color matches three1082 samples plus
one1019 sample. A separate flat provoking-vertex probe also changes. These are
modified diagnostic shaders, so they support a sample-visibility hypothesis;
they do not establish the arithmetic of the unmodified shader or a driver cause.
The sky plus four conservative candidate draws stays stable in64 frames and
therefore is not a demonstrated reproducer. CPU triangle-plane estimates show
positive reciprocal W and roughly400m separation between these two draws at
the pixel, rather than a demonstrated one-unit depth tie. CPU estimates are not
GPU coverage or depth measurements.

A cooperative512-frame probe renders the whole1280x757 scene and reads a fixed
16x16 region around that pixel. It retains the actual1498 buffers,384 textures,
mips,1379 draws,4 MSAA samples and depth24/stencil8 precision. Exact region byte
strings identify variants; readback is1024 bytes per frame and the archive is
bounded to32768 RGBA bytes. No scissor or in-loop canvas export is added. The
first blocking collector failed its DevTools status observation; that failure
remains in `depth-roi-blocking-failure.json`. A new collector yields every eight
frames with the same frame count, inputs and timeouts. All four cooperative
collections close correctly. Original depth has7 changed region frames,
`invariant gl_Position` has9, and reciprocal rasterizer W has none. These region
results are not whole-frame acceptance.

The reciprocal-W candidate uses `1.0/gl_FragCoord.w` inside the existing
logarithmic depth formula, leaving vertex positions unchanged. GLSL ES3.00
defines this built-in as highp and includes reciprocal W in its components
([section7.2](https://registry.khronos.org/OpenGL/specs/es/3.0/GLSL_ES_Specification_3.00.pdf)).
Two predeclared fresh hardware contexts then compare every full-frame RGBA byte:

| Full-scene shader | Frames | Unique images | Frames equal to captured reference |
| --- | ---: | ---: | ---: |
| Original production source | 64 | 3 | 61 |
| Reciprocal rasterizer W, context1 | 64 | 8 | 12 |
| Reciprocal rasterizer W, context2 | 64 | 8 | 20 |

Both candidate contexts fail repeatability and introduce differences beyond the
initial region. The largest reference channel difference is31. The candidate is
rejected; no SDK shader changes are accepted. Preserve the regional green
result together with this full-frame counterexample, rather than using the
regional result to certify a fix. Plans, complete reports, shader identities
and difference coordinates are in `depth-full-plan.json`,
`depth-full-results.json` and `depth-full-differences.json`.

Additional64-frame depth controls retain the full scene and its original sample
and buffer precision. They intentionally change occlusion semantics and cannot
be adopted as precision-preserving fixes:

| Diagnostic | Unique images | Pixels differing from original reference |
| --- | ---: | ---: |
| Original shaders, ALWAYS depth test | 1 | 44569 |
| Explicit ordinary fragment depth | 9 | 137–139 |
| Original shaders, LEQUAL but no draw depth writes | 3 | 44569–44570 |
| No shader depth output, fixed-function perspective depth | 1 | 835 |

In particular, variation survives disabling all draw depth writes, so mutable
inter-draw depth storage is not a necessary condition for every observed failure.
Finite stability in the ALWAYS and fixed-function controls does not establish
a complete cause. A512-frame region control with no depth writes reproduces six
changed frames at(294,732). Keeping only sky and actual terrain draw1375, with
or without depth writes, stays stable in512 frames. This reduction retains all
original non-draw commands and resources and is not a minimal reproducer. See
`depth-isolation-results.json`, `depth-order-results.json` and
`single-depth-results.json`.

The installed ANGLE OpenGL diagnostic creates a WebGL2 context with the same
sample/depth/stencil format, but selects llvmpipe software rendering. Its two
frames are excluded from hardware and product acceptance; no driver or package
was changed. `gl-capability-result.json` records that exclusion explicitly.

The historical portable1175 fixture is also rechecked in two predeclared
64-frame contexts. Its old terrain shaders produce three images, with55 frames
equal to its old captured reference. Loading the exact current production
terrain vertex/fragment source produces one stable image, differing from that
old reference at one pixel in every frame. Both shader hashes match the current
full packet. This is evidence about that separate fixed fixture; it neither
establishes its new pixel as a ground-truth reference nor supplies a reproducer
for the current full-scene instability. Do not substitute the historical small
fixture for the current failing packet. See `minimal-current-results.json`.

All evidence remains under `globe_display_reads_20261113/`. Runtime source,
public bundles and Wasm remain at delivered `0b1e7fd`; this checkpoint changes
documentation only, so component compilation and deployment are not applicable.
The18766 manual service remains running. Whole-scene repeatability, continuous
imagery, physical every-event50ms response and portable coordinator extraction
remain open. The next implementation work must preserve these failures while
testing a concrete SDK improvement with independent per-draw state equivalence
and actual interaction measurements; no depth diagnostic above is a repair.

### Complete per-draw uniform verification, 2026-11-13

`tests/web_sdk/surface_uniforms.js` now checks every per-draw uniform component
against independent fixture values before issuing each real GPU draw. The
expected command comes from known draw order, rather than selecting a fixture
using the actual GPU origin. A stale origin therefore cannot select another
command's expected values. The reference rendering restores the former values
directly before every draw, independently of the production setters.

The retained verification covers origin, height origin, cell transform, current
and previous image transforms, blend weight, cell clipping and diagnostic state.
The original36 texture/height/debug/fade controls remain. Four additional controls
exercise repeated values, changes and returns, unrelated writes between redraws,
and consecutive negative/positive zero sampler offsets. WebGL2 and WebGL1 each
exercise ordinary and logarithmic depth programs. These40 controls compare3120
scalar components and exact RGBA images; both contexts and all SDK owners close.
Frame-global projection and logarithmic encoding retain their separate tests.

A test-only copy of the delivered SDK deliberately applies `Math.abs` to one
previous-image offset component. The new oracle rejects it as
`Stale active oldUvOffset at command 0`, even though a zero-sign change need not
change the fixture image. The unmodified delivered SDK passes all40 controls.
This is verification strengthening, not a claim that a production uniform bug
was repaired. See `verification-results.json` under
`globe_uniform_submission_20261113/`.

A submission-local scalar cache was evaluated against these controls and the
original navigation criteria. Its program/frame lifetime was bounded, and the
Worker, Native Wasm, dataset, scene, precision, capacities and deadlines stayed
unchanged. The predeclared matrix has four strict frozen-input runs, twelve
trusted-input comparisons and four ordinary oblique/zoom route runs. Baseline
repetitions bracket the candidate: two before, three candidate, one after for
each backend. Means of the three per-run P95 values are:

| Observation | Worker, baseline → candidate | Direct, baseline → candidate |
| --- | ---: | ---: |
| Draw command CPU P95 | 2.133 → 1.767ms | 2.000 → 1.633ms |
| Input-to-submit P95 | 49.800 → 49.400ms | 48.167 → 51.567ms |
| Preparation duration | 19404.800 → 19254.167ms | 21231.700 → 22799.367ms |
| Settlement duration | 8366.600 → 7980.800ms | 8792.233 → 8174.233ms |

These small sequential samples show lower command-issue cost but do not meet
the declared requirement for lower input-to-submit P95 in both backends. They
are neither pooled percentiles nor physical presentation measurements. All16
ordinary/trusted runs meet their original functional criteria and return zero
managed bytes. Two of the four strict runs fail: Worker1 and Direct2 each change
one pixel at(350,443), from[102,128,125] to[111,134,120]. Each has three differing
channels, maximum9, identical endpoint views,1333 terrain targets and1378 terrain
submissions. Native input drift is zero. This receipt does not capture complete
GPU input equality or establish whether the prototype or an existing GPU issue
caused the difference. Preserve the strict failure without a retry or waiver.

The original matrix controller exits143 after16 collected runtimes have closed.
Host process/container inspection confirms it and its children have stopped.
The collected baseline-tail group receives its missing read-only check, and only
the two unstarted route groups are then collected. No completed collection is
repeated. All20 planned runtimes and their closure receipts are retained, along
with the controller interruption; no cause for that termination is established.
See `product-controller-interruption.json`, `product-matrix.json`,
`performance-comparison.json` and `endpoint-pixel-difference.json`.

The cache is rejected, archived in `prototype-source/` and `prototype.patch`,
and the production draw source is restored byte-for-byte. Public SDK/Worker,
private replay SDK and production Wasm again match delivered `0b1e7fd`. Only the
independent verification and its required harness invocation remain. Deployment
is not applicable to these verification-only changes; the18766 manual runtime
is preserved. `retired-prototype.json` and `restored-runtime-source.json` distinguish
the measured prototype from the current source.

The first full baseline gate passes16 CTests and40 Native SDK tests with zero
compiler warnings, then fails the existing initial-presentation fixture at
`loadingPresentation.submitted > 0`. That fixture assumes one real4ms resource
slice completes geometry upload. A deterministic expired-deadline probe on both
host and the canonical Node container demonstrates a valid zero-submission state,
followed by nonempty coverage with missing images and `ready:false` once resource
work advances. The original run's exact pause is not measured.

The functional fixture now explicitly holds world-cut preparation, verifies
that an expired resource budget does not upload initial geometry, and advances
the resource clock within its original20-turn wait. All original nonempty draw,
coverage, missing-image and not-ready assertions remain. Held methods restore in
`finally`, and the complete renderer test passes in the same container. This
repairs clock control in verification; production scheduling is unchanged.
`initial-presentation-fixture-repair.json` retains the first failed gate and
the controlled host/container proofs. The subsequent consolidated gate uses
separate `gate-v2/` outputs and freezes all tests as well as SDK/build sources.

That second gate completes the full baseline, then the release gate finds the
same wall-clock assumption in the existing capacity fixture:
`limitedByTextureBudget` is still unobserved before the initial GPU submission,
rather than the expected `false`. Independent host and canonical-container
probes explicitly exhaust the first resource budget, observe no submitted draw,
then advance resources and observe `limitedByTextureBudget:false` and the
expected source-level limit. They release all SDK owners. The fixture now checks
the zero-submission state, waits for actual initial display, and waits for
post-load quiescence within the unchanged20-turn helper limit. Every original
capacity, coverage, source-limit, not-ready and not-target-met assertion remains.
The complete renderer test passes in the same container. Production quality
flags and scheduling do not change. See `capacity-observation-fixture-repair.json`
and both `initial-capacity-*-proof.json` files; the failed gate remains in
`gate-v2/`. The final consolidated run has separate `gate-v3/` outputs and847
frozen SDK, adapter, build and test inputs.

A separate bounded capability probe confirms the same Intel ANGLE/Vulkan backend
accepts and restores the zero-to-one depth mode from
[EXT_clip_control](https://registry.khronos.org/webgl/extensions/EXT_clip_control/).
An actual RGBA8 plus DEPTH32F_STENCIL8 framebuffer is complete with4 samples,
32 depth bits and8 stencil bits, with no GL error. Its framebuffer, two
renderbuffers and context are released. This establishes prerequisites for a
future precision-preserving depth experiment; it renders no terrain and proves
neither a rendering fix nor performance. See `depth-capabilities/report.json`.
Animation and input already share `runtime.frameClock` in the portable viewer;
do not infer a duplicate display clock from the latency samples. Stable depth,
the actual display/preparation critical path, continuous imagery and physical
every-event50ms acceptance remain open.

Final verification completes in `gate-v3/`: the full baseline and SDK release
gates pass, including16 CTests,40 Native SDK tests and404 Web checks with9
captures. All40 uniform controls and3120 scalar comparisons pass in that full
Web gate; both contexts release. The847 frozen SDK/build/test inputs remain
unchanged, the production Wasm retains its511892-byte C8 identity, and all final
gate logs contain zero `warning:` matches. The supervisor records exit0 and
stopped children. Earlier gate failures and the rejected prototype's strict
pixel/performance failures remain recorded separately.

Control-plane cleanup verifies12 closed collection groups,47 recorded processes,
and no remaining owned automation, browser profiles or containers. Six bounded
HTTP asset reads match the unchanged18766 runtime and close every client/socket.
Three passive service-cgroup socket observations over10.05s find no connection
to49; these make no application requests and do not claim to observe all remote
traffic. The manual service keeps PID3488097 and its original invocation. These
test/documentation changes require no deployment. See
`verification-milestone-receipt.json`; full SDK capability acceptance remains open.

### Canonical projection and reversed floating-depth experiment, 2026-11-13

Evidence belongs to `globe_reverse_depth_20261113/`, starting from `4706db0` and
the unchanged delivered `0b1e7fd` runtime. A single predeclared offline Direct
reverse-route capture retains the actual frame's projection, camera and relative
matrix as exact little-endian Float64 bytes. Host code independently recomputes
the relative matrix and its Float32 transpose. Both endpoint captures reproduce
every actual terrain projection upload, and the original full failing GPU
packet's projection uploads, byte for byte. Both use near9.567000000220723m and
far1074515.1644102293m. See `camera64-proof.json` and `camera64-witness.json`.

The unchanged navigation checker passes that single captured route with the
original precision, coverage, capacities and deadlines,1333 terrain targets,
zero Native input drift and exact endpoint RGBA. It is not a new product
acceptance sample. The8 immediate original-buffer redraws contain one image
at preparation and two at settlement; endpoint equality therefore does not
establish continuous repeatability. Both payloads and all failed historical
strict samples remain available.

The next predeclared matrix reuses the original1498 buffers,384 textures with
their exact mip chains,1379 draws and1280×757 viewport. Its control preserves
all original state. The candidate derives `z'=(w-z)/2` in Float64 before upload,
preserving the matrix's x,y,w rows and the canonical finite frustum. It removes
the active logarithmic-depth define and uses hardware depth with
`GEQUAL`/clear0, an RGBA8 plus DEPTH32F_STENCIL8 target, and the original4samples.
The [clip-control specification](https://registry.khronos.org/webgl/extensions/EXT_clip_control/)
provides the zero-to-one clip mode; actual sample, depth/stencil precision and
framebuffer completeness are checked. Clip mode restores before context release.
This is an isolated owned-target experiment, with no SDK implementation change.

The original64-frame control produces four RGBA images;60 frames match the
captured reference and other frames change one or two pixels. Each of two fresh
candidate contexts produces one image across64 frames. Independent PNG decoding
confirms the two candidate contexts are byte-identical, SHA256
`b44bce645633c37ca0af311d2c9e706057d33f3d13d049d9bd9f0da1b5505ad9`.
However, every candidate frame differs from the old reference at831pixels and
2306channels, maximum delta22, with no alpha differences. Those differences
remain unaccepted; temporal stability does not explain which colors are correct.
See `full-matrix-result.json` and `full-pixel-proof.json`.

A separate independent geometry oracle uses the current finite interval plus
near.1/far2e6 and near.01/far1e8. All48 checks pass:1e-5 relative depth gaps in
both draw orders, near/far rejection and visible interior, near-plane crossing,
large perspective triangles, front/behind point overlays, and six hardware
occlusion queries. The ordinary D24 control loses foreground in7 cases. A
predeclared faulty variant derives reverse depth after the forward matrix has
already rounded to Float32; it fails `Visible far terrain was clipped` and
closes its context. This counterproof constrains matrix precision; it is not
permission to alter the requested frustum. See `depth-oracle-result.json`.

The geometry oracle has its own minimal shaders and direct geometry. It does
not validate the SDK's visibility-bound encoding, depth-copy consumers, resize,
context restoration, GPU receipts or target lifetime integration. The explicit
candidate attachment accounting is50385920 nominal bytes at this viewport,
including multisample color/depth-stencil and single-sample color resolve;
actual driver residency is not measured. A production implementation must fund
and retire these owners, preserve unsupported-platform reporting, resolve the
831 full-scene color differences, and pass unchanged navigation, precision,
performance and release gates. No speedup or production adoption is claimed.

All six experiment collection groups close; control-plane checks find all16
recorded processes stopped, with no owned browser profiles, automation or
containers. Six bounded18766 asset reads match the unchanged delivered runtime
and close their sockets. Three passive service-cgroup observations over10.05s
find no49 socket; no application endpoint is polled. All847 frozen source inputs
remain unchanged. This documentation checkpoint has no new deployable build or
deployment; the original manual service instance remains running. See
`investigation-receipt.json`. The SDK stability/performance goal stays active.

### Full-scene visibility ownership, 2026-11-13

`globe_depth_owners_20261113/` starts from `6e5db4a` and the unchanged `0b1e7fd`
runtime. Independent decoding first reuses the earlier complete-packet
`fixed-function-depth` image. The metadata/data hashes match the original
1379-draw packet. Ordinary hardware depth changes835 reference pixels;
reversed floating depth changes831. At829 shared positions the two hardware
paths have exactly the same changed colors. Those two hardware images differ
at only8 pixels. This narrows the color question, without establishing which
path has correct visibility; see `existing-depth-path-comparison.json`.

A new complete-scene MRT probe records the original color and a per-draw code
simultaneously. It preserves terrain vertex sources and all original color
expressions; sky shaders remain unchanged and their tag is explicitly zero.
Both paths retain4samples, exact geometry, texture mip chains and camera input.
Each normalized RGB tag component encodes a draw-ID nibble. Independent PNG
decoding verifies all raw hashes and opaque tag alpha. Each path's8 color
frames exactly match its uninstrumented original/candidate image. Of the831
color differences,138 have draw-code changes of at least3 byte values, while
693 have unchanged draw codes. Equal resolved codes can alias and do not prove
identical per-sample draw ownership. See `draw-owner-proof.json`.

The next8-frame pair adds a flat provoking-vertex code in a third attachment,
using the [GLSL ES3.00 flat interpolation contract](https://registry.khronos.org/OpenGL/specs/es/3.0/GLSL_ES_Specification_3.00.pdf).
Every actual terrain vertex ID fits the12-bit code (maximum2144); geometry,
indices, primitive order and source colors remain unchanged. Seven original
color frames equal the captured reference exactly; the eighth equals a known
uninstrumented one-pixel variant. All candidate color frames equal the original
reversed-depth candidate. At every one of the831 color-difference positions,
the resolved vertex code changes by at least3, including all693 positions with
unchanged draw codes. Thus these diagnostic color differences accompany changed
visible primitive/sample mixtures; they cannot be explained solely as different
texture evaluation on an identical visible fragment set. Tags are not globally
unique triangle IDs, and code equality is not an ownership proof.

The original temporal variant changes pixel(484,472) from[133,153,108,255] to
[124,146,113,255]. Both its draw and vertex codes change at that same pixel.
This directly associates the diagnostic repeatability failure with visibility
selection. It does not prove a driver defect or determine the correct winning
surface. All color/tag hashes and the variant remain in
`primitive-owner-proof.json`; original failed strict samples are not waived.
An independent per-sample geometric visibility check remains necessary before
accepting the reversed-depth colors.

Probe development failures are retained: the first pair rejects an incorrect
assumption about the captured `highp` output declaration, and the second pair
fails compilation because the newly added tag output lacks explicit precision
before the original default declaration. All four attempts stop before geometry
upload or any draw, release their contexts, and remain in separate outputs.
The corrected pairs preserve original color precision and pass the full-scene
color-fidelity checks. No timed or accepted collection is replaced.

Source review corrects an implementation assumption: `DisplayTarget` already
retains original multisample depth/stencil for observation and resolves only
color. It does not copy resolved default-framebuffer depth. Its optional-cache
allocation already uses ledger reservations, staged resources, cancellation and
existing GPU completion receipts. Future reversed-depth integration should reuse
that ownership mechanism. It must choose and fund the correct depth format before
selecting display encoding, include encoding/format in target validity, and keep
matrix, shader, clear/comparison state, overlays and visibility bounds consistent.
The current bounds use standard clip Z or biased logarithmic Z; reversed
zero-to-one bounds need their own conservative bias toward the eye. Canonical
Native/CPU camera matrices must remain unchanged. No such SDK change is adopted
by this diagnostic checkpoint.

All eight collection attempts close, including the four pre-draw failures;
control-plane verification finds20 recorded processes stopped and no owned
automation, browser profiles or containers. Six bounded18766 static assets
still match the delivered runtime and close every temporary connection.
Three passive service-cgroup observations over10s find no49 socket and make
no application requests. The847 frozen SDK/build/test inputs are unchanged,
so this documentation checkpoint needs no new deployable build or deployment.
The manual service keeps its original PID/invocation. See
`ownership-investigation-receipt.json`; overall SDK acceptance remains open.

### Funded floating depth and visibility integration, 2026-11-13

Evidence root: `viewer_verify_output/globe_sample_visibility_20261113/`.
This milestone integrates floating depth and encoding-aware visibility ownership
in the SDK. Automated functional, baseline and release gates pass; broader
continuous visual/performance acceptance remains open. Local18766 delivery has
its own service, asset, browser and cleanup receipts described below. No49
application or service deployment is part of this work.

The preceding ownership probes now have an independent geometric reference.
Actual four-sample coverage was measured on the original full scene framebuffer
at915 declared pixels, with7320 held-out coverage checks per depth format.
Canonical64 geometry, original Float32 operands, rounding envelopes and source
cell uncertainty determine430 complete label mixtures,423 of them with unique
geometric winners. All eight original frames disagree at372 determinate pixels;
all eight reversed frames disagree at zero. An exact six-component nibble-sum
search over complete possible sample-owner sets finds545 incompatible original
pixels and zero incompatible reversed pixels among915 points. The independent
ray/intersection/UV controls contain1280 cases. Bounds, code tolerance and search
limits are retained; compatibility under ambiguous bounds is not unique ownership
or full-color correctness. See `sample-proof.json`, `reference-math-proof.json`,
`geometric-visibility-comparison.json` and `possible-owner-comparison.json`.

The SDK implementation reuses the existing physical `DisplayTarget` owner. A qualified
WebGL2 context needs `EXT_clip_control` and the actual requested sample count for
RGBA8 and D32F_S8. It derives reversed zero-to-one Z from the canonical double
matrix before Float32 conversion, preserving x/y/w and the Native/CPU camera.
Terrain and overlays use the same matrix, comparison and clear convention;
atmosphere ray construction keeps the canonical matrix. Visibility rectangles
use the maximum reversed Z with a local bias toward the eye, rather than the
old minimum standard/logarithmic depth.

The renderer owns the retained target independently of the visibility observer.
Allocation, publication, cancellation, busy resize and reclamation retain the
shared resource ledger and ordinary GPU submission receipts. At1280×757 with
four samples, the SDK target charges50,385,920 nominal bytes: one RGBA8 sampled
color surface, eight depth/stencil bytes per sample, and one RGBA8 resolve.
This is not a physical driver-residency measurement or credit for the browser's
default framebuffer. Optional diagnostic MRT attachments have separate costs
and are not part of that SDK charge.

The renderer chooses reversed encoding only while the funded target is valid.
Unsupported capability or unavailable storage uses the complete prior encoding;
it never sends reversed projection to default D24 storage. Format, size and
encoding participate in target identity/reuse, and target publication wakes the
display. Reclamation can therefore change encoding without changing the camera
or mesh. A newly reproduced bug allowed published visibility and pending queries
to cross that boundary. `TerrainVisibility` now includes mode/factor in validity,
revokes those owners on a change, and notifies imagery to replan before publishing
a new monotonic evidence revision.

Focused verification includes:

- `sdk-depth-geometry-v2`: both original WebGL1/WebGL2 logarithmic fixtures retain
  all three ordinary-D24 precision-loss counterexamples. The default funded
  floating target passes16 real conservative queries, both draw orders, near and
  far clipping, a near-crossing triangle, a large perspective triangle and overlay
  occlusion. Deliberately inverted comparison and mismatched query projection are
  detected. Near/eye intersections remain unknown. All three contexts release.
  `sdk-depth-geometry-v1` is retained: its new fixture omitted `UploadBudget` from
  the real renderer's upload batch and failed before reversed geometry draws.
  The fix supplies the actual budget; no geometric or precision check was relaxed.
- `sdk-depth-identity-before` fails with real pending queries and published
  evidence at the same camera/mesh/viewport after a simulated mode change.
  `sdk-depth-identity-after` passes the original visibility checks, revokes the
  old evidence and pending query handles, and recovers with a newer revision.
  The mode transition is simulated; this fixture does not claim a complete
  physical low-memory framebuffer-switch route. Full Node renderer contracts
  also pass in `renderer-depth-identity-node.log`.
- Earlier focused target lifecycle checks preserve the optional D24 contract and
  add mandatory allocation without an observer, exact format pricing, GPU receipt
  publication/retirement, resize, producer admission, pending cancellation and
  context loss. Uniform verification preserves the original40 controls and adds
  20 default-path controls, totaling4720 checked scalar components. See
  `sdk-focus-v1/report.json`.
- `sdk-early-fixed` passes the original independent navigation checker for the
  first complete frozen-input Worker and Direct reverse routes. Both actually
  use `reverse-float` at every ready observation, preserve original precision,
  coverage and deadlines, and return identical968,960-pixel endpoint RGBA bytes.
  Both backends also produce the same endpoint image. This is an instrumented
  fixed-input result before the depth-identity repair, not product timing or
  continuous source-imagery acceptance. See
  `early-sdk-acceptance-progress-report.json`.

A separate coded-image diagnostic addresses the previously unmeasured pixel
(290,434), where a primitive tag changed while the original color did not.
`varied-original-v1` and two fresh reversed contexts replay16 full1379-draw frames
each. All383 imagery textures receive deterministic UV/image-identity colors
and explicit box-averaged mip levels; geometry, camera, sampling and the
atmosphere remain unchanged. Every group has one color/draw/primitive image;
the two reversed contexts agree on every color byte. Original and reversed
colors differ at907 pixels. The original-image references are explicitly not
acceptance oracles for this synthetic override.

This supplement calibrates exactly12 declared points, including the latent pixel
and neighbors, with96 held-out coverage checks per context. Its inherited
`sampleCalibration.scope` sentence incorrectly mentions all831 prior changed
pixels; explicit rows/counts and `varied-proof-v1.json` correct that scope. The
independent reference determines seven complete mixtures: the original path is
incompatible at one, reversed at zero. All12 reversed mixtures are compatible
with possible geometric owners. At(290,434), one of four samples remains
ambiguous under the same conservative bounds. The old primitive variant did not
recur in these32 reversed frames; its absence does not resolve the earlier
observation. This is a static synthetic diagnostic, not seamless imagery,
continuous real imagery or a performance result.

Four full original-image frozen-input runs after the depth-identity repair now
pass in `sdk-fixed-depth-identity`. Worker and Direct each have two independent
runtimes; all four return zero differing endpoint pixels and the same canonical
reversed RGBA hash `b44bce645633c37ca0af311d2c9e706057d33f3d13d049d9bd9f0da1b5505ad9`.
Every ready observation uses `reverse-float`; no original precision, coverage or
deadline is relaxed. Managed peaks range527,029,291–579,364,730 bytes under the
unchanged805,306,368-byte quota, with zero managed bytes on every teardown. All
837 frozen implementation/test inputs remain unchanged during collection.
See `sdk-fixed-depth-identity-acceptance.json`; this is still instrumented
functional evidence, not product timing.

Complete Web component regression exposed an initialization ownership error:
`web-sdk-prototype-v1` calls the real shader initializer from the unchanged
analytic texture reference, which has no renderer resource ledger. Creating
`DisplayTarget` there couples shader compilation to physical resource ownership.
The target and borrowing observer now initialize in `TerraWebGlRenderer` itself,
after program setup. The original texture reference and all120 analytic controls
remain unchanged. Full Node renderer contracts pass again in
`renderer-target-initialization-node-v2.log`. The four strict results above
precede this initialization refactor; the final-source repetitions appear below.

`web-sdk-prototype-v2` passes texture, walking-image and ground-clearance checks
but stops at the old walking assertion that requires the literal `logarithmic`
mode. Its actual qualified renderer has valid reversed floating depth and the
canonical near/far interval. The revised assertion requires a funded D32F_S8
target, presented encoding identity, factor zero and active zero-to-one clipping
on qualified hardware; unsupported hardware still needs logarithmic mode with
a positive factor. Valid finite near/far are also checked. Both failures and
their closed runtimes remain archived; neither changes a numerical target,
route deadline or image tolerance. `web-sdk-prototype-v3` now passes all405
checks with nine captures; its runner takes289.4s including browser setup and
shutdown. The837 frozen sources remain unchanged. Before the next matrix,
control-plane verification finds43 known host processes stopped, four sandbox
commands with verified terminal receipts, and no owned browser profiles,
automation or containers. The18766 service retains its original PID/invocation.
See `web-prototype-proof-v3.json` and
`cleanup-before-product-matrix-control-plane.json`.

`product-plan-v2.json` declares20 final-source runtimes: four strict original-image
fixed-input routes, twelve public trusted-input runs and four ordinary oblique/
zoom runs. The pinned public SDK/Worker baseline uses the same C8Wasm as the
candidate. Baseline repetitions bracket the candidate, with three runtimes per
version/backend. Timing groups use the unmodified public collector without
screenshots, private replay or extra depth samples. All20 runtimes now pass
their original independent functional checks. The four final-source strict runs
again have zero endpoint pixel differences and the same reversed RGBA hash.
All24 public input endpoints have identical literal terrain/imagery memberships
with zero occluded meshes. Worker, C8Wasm, terrain, PNG and public collector hashes
are identical between versions. The inherited report scope says direct flight;
trusted-input manifests,248 sent moves and actual trusted-pointer observations
identify the input runs correctly. See `product-result-v2.json` and
`product-performance-analysis-v2.json`.

Means of the three per-run P95 observations per version/backend are:

| Observation | Worker, baseline → candidate | Direct, baseline → candidate |
| --- | ---: | ---: |
| Input→submit P95 |51.267→49.367ms |49.267→47.833ms |
| Input→apply P95 |33.533→32.900ms |32.800→32.467ms |
| Render CPU P95 |19.000→18.333ms |18.867→18.700ms |
| Draw planning CPU P95 |13.900→13.633ms |13.733→13.900ms |
| Draw command CPU P95 |2.000→1.900ms |2.167→1.933ms |
| Preparation duration |19682.833→19287.433ms |22071.600→23185.467ms |
| Settlement duration |7287.967→7497.900ms |7904.700→7755.000ms |
| Managed high-water mean |521.649→579.174MiB |502.528→542.890MiB |

The small bracketed samples show modestly lower input-to-submit means in both
backends, with mixed preparation/settlement results and higher managed memory.
They are not pooled percentiles or isolated causal estimates. The added target
has a declared nominal cost; other asynchronous ownership also varies, so the
whole managed-memory difference is not attributed to that target alone. SDK
timing samples are coalesced/submitted subsets of the248 sent events. Neither
these averages nor GPU receipt waits certify every-event physical presentation.

`sdk-pressure-switch-v2` additionally exercises the actual renderer at a fixed
camera/mesh. A ledger producer reservation physically reclaims the idle floating
attachments; ordinary draw preparation switches to the default D24 logarithmic
program, matrix and clip/clear/compare convention. Releasing pressure restores
a new funded floating target and reversed state. Both terrain draws remain,
the central nearest-surface RGBA witness remains[255,0,0,255], and teardown
releases all owners/context. Its128×128 four-sample target charges851,968 bytes.
The first attempt is preserved: raw textured mesh publication lacked an imagery
planner and failed before any draw. The fixture now uses the established raw-mesh
setup sequence before activating its supplied texture bindings. No runtime fix
or acceptance relaxation was needed for this additional check.

Only the two Web test files change after the20-run matrix, adding this pressure
case to the full harness (406 passing checks). All335 runtime/build source files
remain byte-identical, including the public candidate bundle
`bc87512aa3f3237c64b986c2c09ba80783428508cb5b01d813f8bc54aa9126a0`.
See `pre-gate-runtime-continuity-proof.json`. After the matrix, control-plane
inspection verifies76 host processes stopped, no owned profiles/automation/
containers, and the unchanged manual service at that checkpoint.

Consolidated full baseline and SDK release gates pass in
`full-gates-result-v2.json`, with all837 frozen source/test inputs unchanged.
Baseline includes16 CTests,40 Native tests, rebuilt Wasm, builders, service and
install checks, viewer/nav3d smoke and desktop interaction verification. Release
includes406 Web checks with nine captures, Native C/C++ consumer packages and
product-site verification. Both gate logs and the CMake compiler log contain zero
`warning:` matches. The first gate attempt completed the build/core checks but
failed Native GUI startup because host display:0 rejected X11 authorization;
`full-gates-result-v1.json` preserves that failure. The complete second run uses
an isolated local-only Xvfb:109 in the existing test image, after an actual viewer
probe. Its server process, container and socket are verified removed on exit;
the host display configuration is unchanged.

Local delivery uses runtime commit `8b360d9`. `deployment-service.json`
records the actual new service PID/invocation after the authorized local restart;
`deployment-assets-final.json` and `deployment-http-assets-final.json` compare six
deployed assets against current source/Wasm with bounded closed HTTP clients.
`local-delivery-browser-v2/report.json` and `ui.png` cover the actual globe page,
funded floating depth, zoom and public flight pause/resume/arrival. This live-data
smoke is separate from controlled timing and continuous imagery acceptance.
`deployment-result.json` records the delivered commit and overall result.
Final process/profile/container cleanup passes in
`cleanup-final-delivery-control-plane.json`, including91 known host processes
stopped. `upstream-idle-final-control-plane.json` passes three passive service
cgroup observations over10.06s with no owned49 connections. The user-requested
manual service remains running; these checks make no application requests.

The first actual-page check passes all eight functional assertions but fails
its immediate zero-byte teardown assertion with6,060,552 managed bytes still
owned. `local-delivery-browser-v1` preserves the failed report and independently
verified browser/process closure. The second check retains the zero-byte target
and allows at most10s for actual asynchronous ownership to drain after destroy;
no SDK code or credit-release behavior changes. Its initial retired owners are
terrain input, imagery GPU and imagery production; the first repeat observation
at50.3ms sees zero bytes, and the producer is stopped. This does not identify the
owners or exact release time of the first attempt's residual bytes. Both checks
preserve camera arrival separately from final scene quality: `scene.ready` is
false at capture, so this smoke does not accept full imagery/terrain convergence.
The test browser also lacks Chinese glyphs in the captured UI; this artifact does
not establish localized text rendering quality.

Broader continuous imagery, remaining Native lifetimes and portable coordination
remain part of the active goal. No result above accepts every-event physical
50ms response, remaining Native lifetimes or portable coordinator extraction.
The full stability/performance goal remains active.

### Draw-planning diagnosis and rejected read candidates, 2026-11-13

Evidence root: `viewer_verify_output/globe_draw_planning_20261113/`.
The experiment starts at documentation commit `b5a3b5e`, with runtime `8b360d9`
still delivered on18766. Both candidates below are rejected and all837 original
SDK/adapter/script/test inputs are restored byte-for-byte. No runtime change,
new default capacity or49 deployment is accepted by this section.

Two current public-SDK trusted-input CPU profiles locate substantial display
work in world-cut reads, live visibility, footprint density and command capture.
During the roughly8.3s profiled motions, sampled inclusive `drawSurface` time is
1989.7ms in Worker and1806.4ms in Direct. These overlapping sampling observations
are diagnostics, not exclusive stage timings or product latency. See
`profile-baseline/cpu-analysis-worker.json` and its Direct counterpart.

A first candidate expands the block-facing interval calculation and reuses
scalar components within the call. Existing independent clipped-face contracts
pass, as do30,546 frozen-old/new classifications including margin-boundary and
nonfinite controls. Observed derivative reads fall48→12 without persistent
storage. However, the alternating Node kernel microbenchmark is about11.8%
slower, and Worker/Direct browser samples do not show a consistent benefit.
A smaller loop-only variant has only a small Node difference. Both are retired;
the original facing kernel is restored. Their source, patch, profiles and
classification/read-count evidence remain in `retired-facing-prototypes.json`.

The second candidate changes four rendering-adapter files. Display asks a fresh
target-readiness predicate instead of constructing full texture diagnostics;
measurement and command-identity cache hits each use one lookup. There is no new
persistent cache, numerical kernel, geometry/imagery policy or resource allowance.
The original Node texture, command and renderer contracts pass. An isolated SDK
consumer test first fails because the exec sandbox denies `spawnSync` with EPERM;
the unchanged test passes on the host. Both results remain recorded. Real WebGL1,
unsupported-clip WebGL2 and default floating-depth WebGL2 retain all60 original
uniform/color controls and4720 scalar checks. The fixture also rejects a full
texture-statistics call during actual surface drawing; all three contexts release.
See `metadata-focused-proof-v2.json` and `metadata-uniform-proof.json`.

The frozen844-input matrix plans20 runtimes. Four strict fixed-Native-input runs
pass the original independent checker, return identical968,960-pixel RGBA bytes
with canonical hash
`b44bce645633c37ca0af311d2c9e706057d33f3d13d049d9bd9f0da1b5505ad9`,
and use funded reversed floating depth at all48 ready observations. Twelve public
trusted-input runs also pass their original functional checks. Baseline2+1
repetitions bracket3 candidate repetitions, giving three runtimes per version/
backend. Receipt-level checks confirm no CPU profile, private Native input,
readback or extra depth observer in these timing groups. Worker, C8Wasm, canonical
collector and terrain/PNG inputs match. All24 endpoint terrain/imagery memberships
match literally, with zero occluded meshes. See `input-timing-eligibility-proof.json`
and `completed-input-performance-analysis-v1.json`.

Means of the three per-run P95 observations are:

| Observation | Worker, baseline → candidate | Direct, baseline → candidate |
| --- | ---: | ---: |
| Input→submit P95 |48.000→50.300ms |47.067→46.300ms |
| Render CPU P95 |17.133→19.667ms |18.033→18.300ms |
| Draw planning CPU P95 |12.567→13.733ms |12.500→13.000ms |
| Draw commit CPU P95 |3.500→4.100ms |3.800→3.133ms |

Preparation/settlement observations are also mixed; Worker managed high-water
increases. The candidate does not earn performance acceptance. Small sequential
workstation samples are not pooled percentiles or isolated causal estimates.

The ordinary oblique group then fails its original independent checker: Worker
first reports ready at29,750.4ms, too late to satisfy the250ms stable window within
30,000ms. The observed endpoint is30,059.8ms and remains rejected even though its
final quality is ready. Direct passes at24,071.5ms. The matrix stops after18
collected runtimes; the zoom group is not launched. The failed matrix must not be
described as20 passing cases. No deadline, stable window, precision or image
tolerance is relaxed. See `product-result-v1.json` and
`route-oblique-acceptance.json`.

After restoring the original source, an explicit pinned-old-SDK oblique control
passes in both backends: Worker23,234.2ms and Direct22,331.4ms. Actual camera,
source, budgets, precision and deadline options match; `case.json` differs only
in output-directory and explicit SDK-snapshot provenance. All four runs share
the same final1497-mesh Native visible target and final precision. This single
control does not establish an isolated regression cause or a universal deadline
guarantee. `oblique-convergence-comparison-v1.json` preserves those scope checks.

In the failed Worker run, the last sampled unmet terrain precision is13,129.4ms,
noncomplete planning17,710.6ms, imagery requests28,858.0ms and world preparation
29,516.4ms; the last busy GPU/frame sample is29,645.7ms. These are sampled blocking
observations, not exact execution durations or exclusive critical-path attribution.
The next investigation should trace imagery/world publication and reclamation
between numerical planning and final display. Existing evidence does not prove
that increasing capacity is necessary or identify one implementation cause.

All failed and successful attempts retain their reports and cleanup receipts.
Final control-plane inspection verifies46 known host processes stopped, with no
owned profiles, browser automation or test containers; the original manual
service PID/invocation is unchanged. See `cleanup-after-old-control-control-plane.json`.
Only this documentation changes after retirement. Compilation and deployment
are not applicable to this record;18766 retains runtime `8b360d9`. The SDK
stability/performance goal remains active, including continuous imagery,
physical every-event50ms response and remaining ownership/coordination work.


## 2026-11-14: live CPU attribution and bounded texture identity reuse

Evidence root: `viewer_verify_output/globe_publication_waits_20261113/`.
This work separates live terrain/image preparation and rendering from destruction.
A profiler that stops after page cleanup cannot attribute its entire recording to
interactive flight. The `eligibility-profile-v4/cpu-scope-correction-v4.json`
record shows this distinction: baseline `canReclaim` has1541.3ms inclusive sampled
CPU, of which1510.4ms has an SDK-destroy ancestor. The DFS candidate reduces that
part to195.2ms, while the outside-destroy portions are30.9ms and23.5ms. Outside a
destroy stack is not necessarily all live work. The DFS candidate does not show
consistent public input/render gains and is retired; its earlier failed baseline
Direct30s route remains failed. Its sources and full patch remain archived under
`reclamation-dfs-v1/`;837 tracked inputs were restored before the next experiment.

`cooperative-clock-v1/` subsequently tests resolving the host clock once per CPU
slice while retaining a fresh read at every checkpoint. All24 original functional
checks and four strict pixel runs pass. The corrected `live-clock-profile-v5/`
diagnostic conservatively separates live samples, teardown and uncertain boundary
samples using page-clock brackets around profiler start and a destroy-entry hook.
Live world/clock inclusive samples fall from845.2ms to157.2ms in one progressive
Worker pair. Those overlapping inclusive samples are diagnostic, not an isolated
causal estimate. The public Worker render P95 triplets nevertheless worsen from
17.2/17.4/17.6ms to19.4/20.3/19.1ms; draw-plan triplets also worsen without overlap.
The clock candidate is retired and837 tracked inputs restored. Neither retired
candidate was committed or delivered. Their scope corrections, negative results
and complete receipts remain in their respective retirement records.

### Deterministic identity versus live resource state

Live sampling identifies repeated `textureKeyString` serialization in image
resolution, presentation, resource queries and drawing. The accepted change is in
`sdk/js/core/terra_globe_common.js`, shared by SDK consumers. It retains at most
1024 scalar-coordinate records per loaded JavaScript module/realm. Every call
reads all four live coordinates; full level/matrix/row/column equality decides
reuse. Hash truncation and collisions only replace a slot, never a tile identity.
Nonnumeric components preserve the original left-to-right property access and
coercion. The public string format and API remain unchanged.

The memo holds four numbers and their deterministic string, with no tile, image,
source, frame or runtime object reference. It caches no image residency, readiness,
UV binding, resource ownership or camera-dependent result. Those checks remain
with their existing live SDK owners. Engine object/string overhead is separate
from the asset ledger; zero managed resource ownership does not mean zero JS heap.
The new contract checks mutable descriptors, independently allocated aliases,
thousands of colliding keys, unusual numeric values, getters, coercion and errors.
No Web application feature, Native algorithm, precision, capacity, deadline,
clock policy or GPU submission/retirement rule changes.

`texture-identity-v1/` retains an instrumented baseline Worker flight with
13,780,511 settlement key calls and65536 captured coordinate tuples. The bounded
capture comprises16 contiguous4096-call blocks from early settlement, not the
whole call stream or recovered object identities. The1024-slot coordinate model
hits96.36% of that sample. Seven alternating Node kernel rounds show median
24307.5 versus78749.1 calls/ms. These kernel observations motivate the change but
do not constitute product latency acceptance.

### Original runtime criteria and public response observations

The frozen863-input matrix includes838 source/test inputs and24 fresh sequential
runtimes: eight ordinary oblique/zoom runs, four strict Native-input runs and
12 public trusted-pointer runs. All original functional, precision, coverage,
deadline and cleanup checks pass. No threshold is relaxed. All four strict
968960-pixel RGBA results equal canonical `b44bce64...5505ad9`, with funded
reverse-float depth at all48 ready samples. The24 preparation/return endpoint
memberships from the trusted runs agree literally, with zero occluded meshes.
The standard C8 Wasm, canonical collector/browser, terrain and PNG fixtures remain
unchanged; public timing runs have no profiler, replay/readback or extra observer.

Baseline2+1 repetitions bracket three candidate repetitions per backend. Means
of per-run P95 observations are:

| Metric | Worker baseline → candidate | Direct baseline → candidate |
| --- | ---: | ---: |
| Input to SDK submission, ms |49.400 →44.967|50.067 →44.833|
| Render CPU, ms |18.000 →15.267|18.367 →14.967|
| Draw-plan CPU, ms |13.100 →10.467|12.800 →10.900|

Worker input/render/draw-plan ranges and Direct render ranges improve without
overlap in these three-run samples. Other stages are mixed: Worker command issue
means rise1.933→2.133ms, and draw-receipt wait means rise45.867→47.000ms Worker /
50.667→51.733ms Direct. Full stage, convergence and memory observations remain in
`product-performance-analysis-v1.json`. Progressive intermediate workloads can
differ; no percentile is divided by sampled draw counts to infer per-draw gains.
These are three-run observations, not pooled percentiles, a universal speedup or
compositor latency. All248 pointer moves are sent per run; SDK samples are the
coalesced/submitted subset. Physical every-event50ms response is not accepted.
The single-PNG fixture does not establish continuous spatial imagery quality.

The first ordinary oblique pair also retains the same final sets: baseline
Worker/Direct settlement22.891/26.404s versus candidate19.730/22.329s. One runtime
per version/backend does not establish a general convergence guarantee.
`performance-decision-v1.json` accepts this coherent key-reuse milestone for full
gates while keeping the broader SDK capability goal open.

### Full gates and local delivery

Both `bash scripts/verify_baseline.sh` and `bash scripts/verify_sdk_release.sh`
pass, including16 CTests,40 Native tests and406 Web checks. CMake, baseline and
release logs have zero `warning:` matches. A separate local Xvfb validates the
actual Native viewer first and is fully stopped/removed afterward. The rebuilt
standard Wasm remains511892 bytes with SHA-256 `c8cb4fc6...243ec5`. Current-source
browser and Worker bundles exactly match the performance-tested candidate;
`full-gates-audit-v1.json` and `post-gate-bundle-source-audit.json` record the proof.

Runtime commit `bf81f0fdb94ab1c5f7e45e4e3a21c82a46b7c92a` is built and delivered by
restarting `terra-sdk-web-local.service`. Six bounded static HTTP reads match the
verified assets and close their clients/sockets. The actual18766 page passes eight
checks for SDK state, funded float target, memory admission, zoom, flight pause,
held progress, resume and endpoint arrival. Runtime/Worker destruction reaches
zero managed bytes after50.7ms of bounded drain. The retained screenshot shows a
visible globe; capture occurs with `camera.arrived=true` and `scene.ready=false`,
so it is not final-quality acceptance. CJK labels appear as boxes in the automation
capture; their cause is not diagnosed by this SDK smoke.

Independent final inspection verifies174 registered host processes stopped, with
no test-owned profiles, automation or containers. Three passive observations over
10.06s find no49 upstream socket owned by the local service cgroup. These are
local control-plane observations, not proof of all remote traffic. The new manual
service remains active, PID4119101, invocation `38ba94a199c2419681c3f50a9df76a91`.
49 continues only as the existing data upstream; no remote application/service
update or preflight runs. See `deployment-restart-result.json`, the six-asset and
live-browser receipts, `upstream-idle-final-control-plane.json`, and parent
`cleanup-texture-delivered-final-control-plane.json`.

This documentation record has no separate build or deployment requirement; the
code above has completed both gates and local delivery. The overall goal remains
active: continuous spatial imagery, every-event physical response, remaining
live preparation/render work and portable coordination/ownership boundaries still
need their own evidence and implementation. This milestone does not declare the
three SDK capability areas finished.

## 2026-11-14: spatial imagery reference and actual GPU fault controls

Evidence root: `viewer_verify_output/globe_spatial_imagery_20261114/`.
The delivered runtime remains `bf81f0f`; this investigation changes no SDK or
application source. A repeated PNG and equal endpoint memberships cannot establish
that each geographic image is sampled at the correct place during flight.
`native-anchor-v1/` therefore exercises the real Worker and Direct producer with
distinct, deterministic addressed PNGs. Expected source transforms come from
accepted Native mesh anchors and physical image addresses, independently of the
production UV transforms. For a Native anchor and physical image, the scale is
`2 ** (image.level - anchor.level - 1)`; offsets are the Native column/row times
that scale minus the physical image column/row. The fixture retains the two-column,
one-row north-first source and the public Tianditu matrix offset of one.

Worker589 and Direct450 observed submissions contain1,921,730 checked image
bindings in total. There are no transform mismatches, missing Native anchors or
missing bindings. Both original routes execute and meet their original functional
and deadline criteria. These are numeric mapping observations, not pixel proof.
The first affine field is too low-contrast to be a useful small-offset detector.

### Bounded spatial inputs and retained fixture failures

`pixel-capture-v3/` uses a higher-contrast, area-integrated geodetic signal in
256px RGBA images. Independent input checks cover known triangle-wave integrals,
distinct neighboring payloads and parent/child area averages. The source cache
stays within32MiB/512 entries. Private capture copies have112MiB of capacity plus
a separate16MiB upload assembly buffer; these are fixture workspaces, not SDK
capacity changes. Native XYZ and UV payloads are deduplicated by their immutable
generation/resource identities and checked again before reuse. Packed uploads
reduce thousands of small artifact writes to20 physical files containing both
backends'116,552,188 uploaded bytes. These generated artifacts remain on the
verified output bind mount, outside tracked source.

Earlier failures remain recorded. `pixel-capture-v1/` fails the original30s
preparation checks because its own PNG server returns HTTP400: evicting a single
small cached root does not make enough room for a much larger incoming PNG.
An independent replay reproduces the exact fixture error. The fix evicts until
the same32MiB limit can hold the incoming entry; it does not increase SDK budgets.
`pixel-capture-v2/` passes the Worker route but fails artifact upload after3891
small files. V3 fixes the artifact layout and passes both original routes without
changing precision, deadlines or resource policies. Neither failed attempt is
reclassified as a successful SDK test.

### Independent finite GPU comparisons

Each backend supplies five snapshots: preparation ready, three motion samples
at the declared1/3.5/6.5s observation points, and settlement ready. The reference
uses copied accepted Native CPU geometry/UV and original strip indices, creates
its own buffers/textures/program/float-depth target, and expands strips into
triangles independently. It derives Native-to-logical-cell-to-physical-image
coordinates from integer addresses. It consumes no production UV coefficients,
partition indices, GPU vertex buffers or image objects. Four-sample MSAA,
zero-to-one reverse depth, filtering and the configured coordinate-normalization
domain are kept explicit. The private GPU payload cap is384MiB; the preparation
sample charges242,159,118 bytes. Context release and every explicit GL handle
deletion are checked separately from the SDK resource ledger.

The initial strict reference passes four of ten snapshots and differs by one
quantization level at one or two pixels in the other six. Disabling an unused
previous-image blend and independently expanding the primitive do not resolve
those differences. `replay-worker-0-neutral-color-control/` isolates the final
neutral color blend: within the SAME compiled reference program and geometry,
weight1 with colors `[0,0,0]`, `[1,1,1]` and configured `[0.62,0.72,0.82]` produces
2,6 and0 differing pixels respectively. Returning to the configured color gives
the original exact image hash. Thus the omitted final blend's GPU arithmetic
explains this sample's discrepancy; it is not evidence of a spatial SDK defect.

The calibrated reference preserves that configured arithmetic and still requires
exact RGBA equality. `calibrated-replay-result-v1.json` records all ten snapshots
passing, each with968,960 exactly matching pixels. No color tolerance is added.
Required fine coverage is never missing and planned coverage never exceeds the
accepted Native scope in those samples. The reports retain all-Native and fine
masks separately: four preparation/settlement MSAA sample differences belong to
optional coarse geometry and remain visible. This is not an independent proof
that the Native terrain is watertight.

Three private GPU faults leave declared bindings, mapping checks and readiness
metadata unchanged. All original route checks still pass; the independent pixel
reference rejects all three, including after neutral-blend calibration:

| Injected GPU fault | Different pixels | Pixels with channel delta >1 | Maximum channel delta |
| --- | ---: | ---: | ---: |
| Current-image U offset +1/256 |883110|569909|40|
| Bind a valid spatial image from a different address |899684|899677|206|
| Skip every seventeenth terrain draw |55860|55859|224|

The wrong-image hook acts only after the terrain draw's UV uniform is submitted,
so it does not redirect image uploads. Its private texture payload is bounded
separately and deleted before teardown. Every fault hook is restored; the SDK
reports zero managed bytes after destruction. These controls show why metadata
alone cannot accept actual pixels. They do not prove sensitivity to every smaller
or different defect.

### Current CPU attribution and remaining scope

`live-cpu-v1/` then samples the unchanged current SDK on the canonical automatic
oblique fixture, separately from readbacks and GPU faults. Its only page hook
brackets viewer destruction; CDP dispatches no input. Both original routes pass.
The first analyzer rejects a raw negative time delta. Each backend profile has
one -2 microsecond interval. V2 preserves the raw files and signed chronology,
excludes that sample and both recovery neighbors, and records2.148ms/2.111ms of
positive uncertain sample weight. Before/after profiler-start clock brackets
also exclude ambiguous destruction-boundary samples. No destruction ancestor
appears in the retained live category.

These are one-run, main-thread settlement diagnostics, with idle and unattributed
runtime intervals still visible. Module self samples include world display
planning1110.052/1033.699ms, texture store921.067/724.499ms and generic resource
cache776.765/584.487ms for Worker/Direct. `ResourceCache.get` alone has
425.826/326.698ms self samples. These values identify queries worth investigating;
they are not causal speedups, full-flight CPU costs or additive inclusive timings.
The next step is to measure redundant LRU-order mutations during actual cache
access before selecting a cache change. The previously retired cooperative-clock
candidate is not revived by its remaining sampled clock cost.

Ten snapshots are not continuous-frame visual acceptance. All selected texture
blend weights are1, so intermediate fades remain unverified. Native CPU geometry,
UV and the recorded camera projection are reference inputs, not independent
geodetic or camera oracles. Physical input-to-presentation response, broader
working sets and portable coordination boundaries also remain open. The SDK's
three capability areas and the overall goal are not complete.

`cleanup-spatial-calibrated-control-plane.json` independently verifies136 known
test processes stopped,39 receipt groups closed, and no owned browser profiles,
automation or containers left. It makes no application requests. The manual18766
service remains the same active instance, PID4119101 and invocation
`38ba94a199c2419681c3f50a9df76a91`. There is no49 deployment or live upstream test.
This checkpoint is documentation and local diagnostic evidence only: build and
deployment gates are not applicable, and the delivered SDK remains unchanged.

## 2026-11-14: cache recency candidate retired after public response comparison

Evidence root: `viewer_verify_output/globe_cache_recency_20261114/`.
The preceding read-only `cache-access-v1/` diagnostic observes4,953,149 Worker
and4,167,193 Direct cache accesses. Among their resident hits,1,228,422 and997,576
are consecutive scalar-key hits in the same cache revision:26.14% and25.76% of
hits. All134 bounded checks confirm that the predicted entry is already last in
the Map before the original `get`. Those counts motivate an experiment; they
are not a measurement of saved CPU or product response.

The candidate still reads the current entry and touches its shared lease on
every hit. It skips only an already-current local LRU delete/set pair, retains
one scalar key per cache, and invalidates that hint on ownership changes and
before insertion/deletion callbacks. Eight focused cache/resource/common checks
and added local/shared recency, mixed-key identity and reentrant-disposal cases
pass. No capacity, precision, clock, rendering or flight policy changes.

All24 fresh original runtime checks pass: eight ordinary oblique/zoom runs,
four fixed-Native strict runs and12 public trusted-pointer runs. Every strict
image is exactly canonical `b44bce64...5505ad9`, with funded reverse-float depth
at all48 ready samples. The24 trusted-run endpoint memberships agree literally
and contain no occluded meshes. `strict-input-audit-v2.json` verifies that the
changed cache module is byte-identical in ordinary and fixed-Native bundles.
The first audit's whole-bundle equality assumption is retained as failed: the
fixed-input fixture deliberately adds a private ABI export and replay Wasm.
It is not the public timing runner.

The12 timing runs use the unmodified canonical collector/browser with no extra
observer, profiler or readback. An old2+1 bracket surrounds three candidate runs
per backend. Means of the three per-run P95 values are:

| Metric, ms | Worker baseline → candidate | Direct baseline → candidate |
| --- | ---: | ---: |
| Input to SDK submission |45.400 →45.733|44.333 →44.500|
| Render CPU |15.067 →15.900|15.367 →16.000|
| Draw-plan CPU |10.933 →10.700|10.900 →11.233|

Run ranges overlap widely; this is not an isolated causal regression estimate.
There is nevertheless no coherent interactive benefit supporting adoption.
Some background work, convergence and peak-memory observations improve, while
other stages worsen. The intermediate progressive workloads can differ, so
those observations do not establish a separate memory or per-draw speedup.
All stage observations and original verdicts remain in
`product-performance-analysis-v1.json` and `product-result-v1.json`.

`retirement-result-v1.json` rejects the candidate and records exact restoration
of both modified SDK/test files to their SHA-checked baseline copies. Its full
patch, source, tests and24 runtime artifacts remain archived. No retired code
is committed or deployed, and no full build/release gate is run for it. Current
deployable source and the18766 runtime remain `bf81f0f`; documentation is the
only repository change, with build/deployment not applicable to that record.

Independent control-plane checks confirm141 prior spatial/cache-observer
processes and41 candidate-test processes stopped, with no owned profiles,
automation or containers remaining. The same manual service instance remains
active, PID4119101, without application polling,49 deployment or preflight.
The next investigation measures actual `ResourceLedger.canReserve`/`planRoom`
query paths and their funding/protection constraints before choosing another
SDK change. The overall three-area capability goal remains active.

## 2026-11-14: ownership-index experiments retired

Evidence root: `viewer_verify_output/globe_reclamation_index_20261114/`.
Three prototypes replace repeated owner queries with an explicit reverse index:
copied owner sets, shared lease methods, then incremental counted rebinding.
Each completes24 original checks, four canonical pixel comparisons and48 funded
floating-depth observations. Their public input/render results do not support
adoption. Means of three per-run input-to-submit P95 values are:

| Prototype | Worker, baseline → candidate | Direct, baseline → candidate |
| --- | ---: | ---: |
| Copied owners |46.133 →49.533ms|43.067 →43.933ms|
| Shared methods |46.100 →48.433ms|42.600 →47.933ms|
| Incremental counts |46.333 →45.600ms|42.500 →45.033ms|

The last Direct triplets have non-overlapping ranges,41.4–43.1 versus43.2–47.4ms.
These small sequential samples are not pooled percentiles or causal estimates.
Actual main-thread sampling also exposes ownership-update work in the shared
method variant; its live `Graph.set` self samples total780.791/663.137ms for
Worker/Direct. Clock brackets exclude teardown and uncertain intervals. Different
progressive workloads prevent interpreting those samples as a speed difference.
See `shared-methods-v2/live-cpu-compare-v1/live-cpu-analysis-v1.json`.

All three adoption decisions remain false. Full sources, patches and receipts
are archived. Eleven existing files are restored to their hashed baseline and
the two experiment-created graph/test modules are removed. No index API, wrapper
or prototype runtime is delivered. This retirement does not resolve the original
resource-planning cost or complete the broader SDK goal.

## 2026-11-14: exact admission and candidate producer ownership

Evidence root: `viewer_verify_output/globe_admission_lifecycle_20261114/`.
Two independently reproduced defects in delivered runtime `bf81f0f` require SDK
corrections. The Web application, native algorithms, resource capacities,
precision, data, formats and route deadlines remain unchanged.

`ResourceLedger.planRoom` previously formed `balance + request` before applying
refunds. Individually safe integers can have an unsafe temporary sum. At limit
`Number.MAX_SAFE_INTEGER`, a pinned balance of limit−1, a one-byte victim and a
two-byte request incorrectly admitted one byte over budget. Admission now debits
refunds from the owned balance and compares it against `limit - request`.
Disposable admission and growth use the same comparison. Existing dependency,
protection, cycle, atomic refusal and physical-release rules remain in force.
An independent BigInt oracle checks48 bounded cases; the runtime uses no BigInt.

The no-copy `TerraWebGlRenderer.admitCandidate` path also retained its unused
producer envelope. Its destinations already own their reservations. Closing
that envelope immediately after admission covers success and late imagery
invalidation. Generic batch destination release still preserves independently
owned producer credit: the eight-byte running-producer control remains charged
until its own receipt. Automatically refunding every batch producer would be an
incorrect ownership change.

Both new regressions fail against hashed delivered sources, then pass with the
fixes and12 focused suites. A separate actual-Wasm oblique comparison passes the
original route checks in both backends. After destruction and an additional
bounded two-second handle drain, the original Worker/Direct retain4/7 active
zero-byte `mesh-transfer` handles; the corrected runtimes retain0/0 handles and
zero managed bytes. This private post-destroy observation is not timing evidence.
`live-lifecycle-v1/lifecycle-result-v1.json` and
`cleanup-after-actual-lifecycle-control-plane.json` record four closed runtimes
and nine stopped host processes, with the manual service unchanged.

The permanent Web release harness now requires zero bytes and zero active handles
when replacing or destroying its main viewers and after Worker/Direct network
replay. The independent checker rejects missing handle evidence and retained
handles; nine controls preserve that distinction without relabeling old reports
as new browser runs.

The frozen858-input matrix completes24 fresh runtimes: eight original automatic
routes, four strict fixed-Native comparisons and12 public trusted-pointer runs.
Every original precision, coverage, deadline and cleanup check passes. All four
968960-pixel RGBA results equal canonical `b44bce64...5505ad9`, all48 ready depth
samples retain funded reverse-float targets, and all24 public endpoint resource
sets match literally. A separate bundle audit matches both changed modules to
normalized current source in ordinary, public and fixed-input bundles, including
the shared ledger in Workers. C8Wasm, terrain/PNG and canonical collector/browser
remain unchanged. The public groups have no profiler, readback or added observer.

Means of three per-run P95 observations, with old2+1 bracketing candidate3, are:

| Observation | Worker, baseline → candidate | Direct, baseline → candidate |
| --- | ---: | ---: |
| Input→submit |47.500 →46.300ms|43.767 →42.867ms|
| Render CPU |16.300 →16.367ms|15.433 →13.833ms|
| Draw-plan CPU |11.667 →11.233ms|11.100 →9.667ms|

These primary observations have no consistent non-overlapping worsening. Worker
receipt-wait and both work-task means nevertheless rise; their original ranges
and all other observations remain in `product-performance-analysis-v1.json`.
This accepts a correctness/lifetime repair for full gates, not a universal speedup,
pooled percentile, isolated causal result or every-event physical latency claim.
Independent control-plane inspection verifies50 known host processes stopped and
no test-owned profiles, automation or containers after the matrix.

Both complete `scripts/verify_baseline.sh` and `scripts/verify_sdk_release.sh`
pass, including16 CTests and408 Web checks. CMake and both gate logs contain zero
`warning:` matches. All three Web network variants release zero bytes and zero
handles. The rebuilt standard Wasm remains511892 bytes with hash `c8cb4fc6...243ec5`.
The SDK manifest measures core1241206 bytes and all-platform1602236 bytes; the
512KiB core reference remains advisory, independently of runtime budgets.

The first post-gate audit incorrectly requires the compressed distributed Worker
to equal raw source bytes. That failed assertion remains recorded. The corrected
audit reproduces the official minifier in the canonical Wasm image on the exact
tested Worker source, obtaining byte-identical packaged output. The actual Web
release harness also uses that packaged Worker. Current raw browser/Worker source
bundles still exactly equal the original runtime-tested candidate. See
`full-gates-audit-v1.json` (corrected schema v2) and
`package-worker-reproduction-v1/result.json`. No SDK or gate change is needed.

Runtime commit `591e6225e2d03fcb522fbb133aad4a50d3cabd12` is delivered by rebuilding
and restarting `terra-sdk-web-local.service`. Six bounded HTTP assets match their
verified source/Wasm inputs and close all temporary clients and sockets. The
actual18766 page passes eight SDK, funded-depth, memory, zoom and flight checks,
including pause, held progress, resume and endpoint arrival. Its bounded50.2ms
post-destroy drain reaches zero managed bytes and zero active handles; the Worker,
browser and profile close. The screenshot shows a visible globe while
`camera.arrived=true` and `scene.ready=false`; this smoke is not final-quality or
continuous imagery acceptance.

Final control-plane inspection verifies60 known test processes stopped, with no
owned profiles, automation or containers. Three passive observations over10.06s
find no49 socket owned by the local service cgroup. These are local observations,
not proof about unrelated remote traffic. The new manual service remains active,
PID250208, invocation `c2e28a424494428bb67848bede1c7281`. No49 deployment, application
polling after browser cleanup or preflight occurs. The engineering repair is
delivered; the documentation record has build/deployment not applicable.

Continuous spatial imagery, physical input-to-presentation response, live
planning/render cost, broader working sets and portable coordinator boundaries
remain open under the original goal. A next investigation must establish which
dependency computations affect globally funded, unprotected admissions before
proposing a shortcut; the full dependency/physical-refund contract remains in
place. The three retired index variants are not revived by this repair.

## 2026-11-22: live-query registration candidate retired

Evidence root: `viewer_verify_output/globe_dependency_queries_20261114/`.
The experiments below ran on November14; their retirement record is completed
after resuming on November22. A globally funded, unprotected eviction still has
to verify its declared dependent releases. A root-only fault control incorrectly
accepts an unreleased dependent and changes refund accounting; the delivered
planner rejects it. Budget sufficiency alone cannot remove that check.

The next candidate explicitly registers live dependency queries and visits those
registrations while retaining full closure, protection and physical receipts.
It also separates managed payloads from Native loan receipts using one reference
counter. The first focused run exposes that lifetime-domain distinction; after
updating all consumers,15 focused suites pass. An independent fixed-point/BigInt
model agrees with both planners for20000 plans and20000 reclamation checks,
including query rebinding, revocation, unknown owners, rootless cycles and pressure.
The final synthetic kernel reduces median planning218.835→182.735ms, including
registration/revocation total237.187→200.482ms. These are not product results.

All24 original runtime checks pass, four968960-pixel outputs equal canonical
`b44bce64...5505ad9`, all48 ready observations retain funded floating depth, and
all24 public endpoint sets match literally. Five changed modules match their
normalized source in32 browser/Worker bundle instances. Public timing uses the
unmodified collector/browser, C8Wasm and terrain/PNG fixtures, without profiling
or extra observers. Means of three per-run P95 observations are:

| Observation | Worker, baseline → candidate | Direct, baseline → candidate |
| --- | ---: | ---: |
| Input→submit |43.600 →44.433ms|43.667 →44.967ms|
| Render CPU |15.133 →15.300ms|17.133 →16.867ms|
| Draw-plan CPU |10.167 →9.867ms|12.000 →11.833ms|
| Background work task |4.167 →4.033ms|4.367 →5.533ms|

Direct work-task ranges do not overlap:4.2–4.7 versus5.5–5.6ms. Worker preparation
and settlement means improve while Direct means worsen. These small sequential
samples are neither pooled percentiles nor every-event physical latency, but
they do not support coherent adoption across both backends.

Four separate actual CPU diagnostics retain their original route checks and
conservatively exclude teardown, uncertain clock boundaries, negative deltas and
their recovery neighbors. Planning self samples decrease532.550→249.328ms Worker
and220.879→172.811ms Direct. The diagnostic observes remaining motion/settlement
with different progressive workloads; it does not isolate a cause or erase the
public scheduling regression. Live owner-list materialization and world/display
work remain investigation targets.

`performance-decision-v1.json` rejects adoption. All17 candidate files and the
complete patch are archived;16 existing files are restored to exact published
hashes and the experiment-created contract is removed. The query-registration
and explicit Native-loan APIs are not delivered. This is retirement of an
unshipped experiment, without compatibility wrappers. Full build/deployment for
this documentation record is not applicable; runtime `591e622` remains published.

The November14 control-plane check closes55 known test processes and finds no
owned profiles, automation or containers. On resumption, the old instance-ID
assertion fails while those processes remain absent. The current service started
on November19 immediately after the recorded host boot. November22 verification
confirms six served assets still match published source and all HTTP clients and
sockets close. PID1603, invocation `8b4ff0912cf84a6ead6ee8d88624e9f4`, remains active;
this resumption does not restart or redeploy it. See
`globe_owner_membership_20261122/resumed-service-baseline-v1.json`.

The next observation measures unchanged logical parent membership between actual
queries before choosing a cache. Eligibility, active-owner validation, disposal
receipts, precision and capacities must stay live and unchanged. Continuous
imagery, physical response and portable coordination remain open under the
original SDK capability goal.

## 2026-11-22: payload owner snapshots retired

`globe_owner_membership_20261122/` measures actual parent-list repetition on
delivered `591e622` before implementing a candidate. Private mutation counters
preserve the original fresh arrays, eligibility checks and notifications. One
automatic oblique run per backend passes the original acceptance and cleanup.
Worker has1,114,890 nonempty payload queries, with1,085,606 unchanged memberships
(97.37%); Direct has676,633 and643,573 (95.11%). GPU coordinate queries have only12
and15 nonempty results. These counters describe reuse opportunities in that
workload, not product latency or heap savings; teardown is counted separately.
See `membership-analysis-v1.json` and the original reports.

The unshipped candidate lazily freezes one payload owner array and invalidates it
on borrower addition, return or owner-identity change. It retains live eligibility,
same-owner notifications, full dependency closure and physical release assertions.
GPU coordinate handling and application code stay unchanged. Fifteen focused
resource, renderer and runtime suites pass. The initial package-isolation check
hits sandbox `spawnSync EPERM`; the three remaining suites pass on the host while
the twelve earlier passes retain identical inputs. Seven final controls distinguish
the candidate from missing reuse, mutable snapshots, stale binding/return/reader
state and skipped notifications. The first control set incorrectly expects an
equivalent early-return variant to fail; that result and its correction remain
in `candidate-controls-v1-explanation.json`.

All24 original runtime checks pass: automatic oblique and zoom, four fixed-Native
repeats and twelve uninstrumented trusted-pointer runs. All four strict968960-pixel
RGBA results match canonical `b44bce645633c37ca0af311d2c9e706057d33f3d13d049d9bd9f0da1b5505ad9`;
all48ready observations retain funded reverse-float depth. All24 public endpoint
resource sets match literally. Eight browser/Worker module instances match the
candidate source, and853frozen inputs remain unchanged. Evidence is under
`product-matrix-v1/`; successful collection does not constitute performance acceptance.

Public timing brackets three candidate runs per backend with two earlier and one
later baseline. These are means of per-run P95 values, not pooled percentiles,
every-event physical latency or causal estimates:

| Backend | Input-to-submit P95, baseline → candidate | Render P95 | Settlement mean |
| --- | --- | --- | --- |
| Worker |42.567 →46.700ms|14.967 →15.433ms|6457.333 →8524.233ms|
| Direct |45.233 →48.867ms|16.067 →16.867ms|7245.400 →6622.600ms|

Every Worker candidate input P95 (44.5–49.2ms) exceeds every bracketed baseline
(41.8–43.1ms). Worker managed-peak means also rise from584,215,810 to630,056,089 bytes.
Direct preparation improves from19744.300 to18732.567ms, but this does not satisfy
the joint response requirements. `performance-decision-v1.json` rejects the
candidate and excludes it from full gates and delivery.

Four separate canonical trusted-pointer CPU profiles then inspect the same248-move
input path. All original checks and cleanup pass; both SDK snapshots remain exact.
The profiler spans the input-driver interval, approximately8.3seconds, with possible
boundary work. Signed-clock, invalid graph and destroy-ancestry controls pass;
actual profiles have no negative deltas or sampled viewer destruction. Full
function lists are retained instead of treating absence from a top-N table as zero.
In the delivered Worker/Direct profiles, parent-query self samples are14.518/10.764ms;
world-display-plan samples are431.389/373.142ms, resource-cache `get` samples
178.097/135.946ms, and `monotonicNow` samples203.330/194.716ms. These named JavaScript
samples motivate investigating display preparation. Substantial program/runtime
samples remain unattributed; different progressive workloads and profiling overhead
prevent assigning the public regression to freezing, GC or another isolated cause.
See `pointer-cpu-v1/profile-analysis-v1.json` and `target-work-summary-v2.json`.

The two changed files and complete patch are archived under `candidate-v1-archive/`.
`retirement-result-v1.json` verifies exact restoration to delivered source; rebuilt
raw browser/Worker bytes and standard Wasm match both the published snapshot and
manual site files in `restored-delivered-assets-v1.json`. All57registered host test
processes are absent, browser profiles and test containers are gone, and the
PID1603/manual-service invocation remains unchanged. The candidate is not shipped;
this evidence record is documentation-only, with build and deployment **not applicable**.

The next investigation follows world-display source reconciliation and its actual
cache/visibility work during trusted input, distinguishing camera changes from
content and readiness changes before designing reuse. Historical MRU, owner-index
and cooperative-clock candidates remain retired. Terrain/imagery stability,
physical interaction response, flight behavior and portable coordination remain
within the active SDK capability goal.
