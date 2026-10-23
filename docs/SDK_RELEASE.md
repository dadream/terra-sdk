# Terra SDK Release Guide

Current source requires C ABI47 and Worker protocol48. Browser, Worker and Wasm
must be rebuilt together. The immutable terrain capacity now reaches Native
selection, decoded records, reconstructed heights and derived topology limits.
Manifest reset and Worker recovery retain that instance policy. Defaults are
64 MiB selected terrain and 768 MiB managed payload, calibrated with the canonical
routes and an additional live Beijing oblique view. The demo uses these public defaults. Explicit terrain limits do
not bypass the shared ledger or guarantee joint GPU capacity.

Display frames now borrow numeric descriptors from the prepared world cut.
Only temporary UV fallbacks copy a descriptor; image publication readiness is
read from the live receipt. This reduces repeated host work without changing
precision, memory policy or GPU completion rules. It does not yet establish
lower end-to-end oblique or rapid-motion latency.

Pending publication groups retain their first missing dependency. A recovered
image or UV receipt rechecks only affected complete mesh footprints, including
UVs that may have been evicted during an image wait. Completed bitmap decodes
return the CPU lane immediately; their pixels remain charged to the existing
bounded workspace and owned by the cache until upload completion or eviction.
Only one decoder runs at a time. Upload rejection retains ready pixels, while
cancellation after acceptance releases that upload's pixels independently.
Measurement mirror refusals in Direct and Worker execution, and Direct ABI
input refusals, now preserve the ledger's actual byte deficit for recovery.
One-byte-short contracts retain cancellation receipts and exact-fit admission.

Native measurement calls now prefer a 256 KiB temporary input grant, so common
100 KiB projection phases and their metadata can share a funded batch. This
does not preallocate memory or change the shared cap: exact minimum admission,
bounded CPU slices and refunds at the call receipt remain in effect.

Terrain targets are admitted against their full memory cost. A GPU upload
window no longer splits an otherwise affordable target into repeated terrain
publications. Actual capacity refusal still selects complete boundary groups;
GPU uploads remain bounded and the old display stays owned until handoff.

The preferred imagery quota is now 160 MiB for every initial viewport. The
Beijing 76.3-degree view needs 384 target images, about 128 MiB before support
and replacement overhead. A measured orbit handoff exceeded 512 MiB of shared
payload. Quotas are not upfront
allocations, explicit imagery ceilings still apply, and the shared ledger owns
each actual allocation. The offline joint benchmark records submitted physical
image identities as well as visibility inputs. Coarse submitted images behind
GPU-occluding terrain do not prove a visible precision failure. The frozen
Native oracle has no GPU occlusion; exact set verdicts require aligned cameras,
matching frozen terrain and the same all-visible input. Other comparisons are
reported as not comparable, with their raw differences retained.
This capacity calibration does not complete rapid-motion latency or prove a
minimum budget for every device, viewport or scene.

Upload preparation consumes the selected complete image groups without
re-ranking the request frontier. Protection shares ancestor lookups only within
one synchronous pass; later receipts always observe fresh resource state.
The default GPU byte window is 2 MiB, allowing a ready four-image 256px sibling
group to share a batch. The eight-object limit, CPU deadline, single resource
batch, actual memory admission and explicit smaller windows remain unchanged.
This is submission throughput, independent of the 768 MiB residency envelope;
indivisible larger assets still run alone under the existing rule.

Installed display cuts prepare their UV geometry independently of bitmap
availability. Complete mesh footprints and each publication group's own images
remain required before display; future images still share output admission.
The default-capacity offline benchmark now also supports the canonical 33-pose
nadir roundtrip. Its stationary sets and precision are checked against the
frozen Native reference; this does not certify rapid-motion latency or live
imagery performance. See `docs/SDK_MEASUREMENT_PIPELINE.md` in the source
repository for the measurements and remaining work.

Worker47 introduced prepaid resident terrain-index ownership
and actual release receipts. Direct execution shares its admitted host strip;
Worker execution funds separate producer and receiver strips. Mesh, frame and
GPU borrowers retain their sources until completion. This covers resident JS
indices, not all native scratch or derived metadata; see
[display admission](SDK_MESH_DISPLAY_ADMISSION.md). The descriptions below retain
their historical ABI/protocol versions. Region v4 keeps explicit presence and provenance in a
176-byte mixed numeric layout. All C input entry points use the canonical input
transaction; direct native measurement can fill the same final owner. Worker43
quotes funded per-mesh byte buffers before bounded publication. Host consumers
read packed rows directly; display/result/cache loans and FIFO stop receipts
control their actual ownership. Direct-Wasm uses the same carrier. See
[host measurements](SDK_HOST_MEASUREMENTS.md) and
[canonical imagery input](SDK_CANONICAL_IMAGERY_INPUT.md) for ownership. ABI45 adds
funded native model/measurement handles, task-local stage quotes, independent
canonical sealing, direct planner handoff and bounded mirror reads; see
[native production](SDK_NATIVE_MEASUREMENT_API.md). Default Web measurement
production still uses JS; selective tightening/merge and resource-bound model
ownership precede its switch. This increment does not claim lower scene
latency. Worker41 introduced a fatal control notification without an
ownership receipt: after a failed native teardown, the client terminates the
whole Worker and waits for its termination receipt before refunding producer
credit. Already-transferred host buffers additionally require the mirror stop
barrier: termination alone cannot prove the receiver's event queue empty.
Missing receipts retain unproven wire credit. Failed termination rejects pending
requests but retains native credit.
Direct Wasm closes an uncertain ABI and retains credit; it has no independent
thread termination receipt. Normal capacity refusal and quality targets retain
their existing behavior. Source and compressed-package gates exercise callback
failures, real native buffers and actual Worker termination. Current integration
results and remaining industrial acceptance are in `SDK_PRODUCTIZATION_PLAN.md`;
the dated entries below retain their historical protocol and test counts.

The 2026-10-17 ABI43/Worker40 integration passes `verify_baseline.sh` (all 19
steps) and `verify_sdk_release.sh`, with no compiler warnings. The release Web
report contains 294 passing checks and identifies the actual Intel Vulkan
renderer. Native/SDK packages, independent consumers and the product site are
verified. This describes the preceding integrated increment; current candidate
parity validation is recorded below and in `SDK_PRODUCTIZATION_PLAN.md`.
Oblique interaction latency and device acceptance are still open.
The workstation service on port18766 serves the same browser/Worker/Wasm bytes
as the verified product site. A bounded live Tianditu/terrain roam met both
endpoint errors and released its viewer, Worker and tracked resources. Server49
was used only as the existing data upstream; no remote deployment was performed.

## Native CBDAM model and full measurement (2026-10-19)

`Terra::frame` includes `surface_model_work`, immutable UV layouts and separate
geometry summaries. Whole-model `surface_projection_work` keeps cheap shallow
bounds, funds difficult two-level domains lazily, supports selective tightening,
then shares the existing count/fill/compaction pipeline. Layout loans cannot pin
old heights; invalid or absent provenance is rejected. In-place unique/sort writes
capture their source before ending its lifetime. Pure scalar measurements need
no compaction allocation.

Native topology, allocation, reuse and cancellation contracts and private Wasm
whole-model comparisons accompany the existing frozen projection contracts.
The 33 full comparisons include actually visible grazing terrain; culled old
roots alone do not prove oblique correctness. Test exports remain isolated.
See [the model boundary](SDK_NATIVE_SURFACE_MODEL.md) and the build/release,
deployment and cleanup receipts in
`viewer_verify_output/native_surface_model_20261019/`.

This is a native core increment. Canonical imagery input, funded packed mirrors,
complete work/view identity and Worker receipts still precede switching Web.
C ABI43/Worker41, quality targets, CBDAM and the eight-root model remain unchanged.
It does not complete P0–P4 or prove end-to-end latency improvements. Only local
18766 is refreshed; server49 is not deployed.

## Shared imagery preparation (2026-10-17)

The runtime integration now uses `mesh_candidate_production.js` for both local
ABI calls and Worker RPCs. Direct-Wasm prepares a private surface, forecasts
imagery, admits joint outputs and continues the accepted job after publication.
Host copies and membership validate before native commit. Local cooperative
turns amortize cheap checkpoints within 4ms. Browser tasks use MessageChannel
and close both ports on delivery/cancellation; the core retains a timer fallback.
The release Web gate now additionally runs actual Direct-Wasm flight/oblique/roam
with and without injected network faults, requiring the same endpoint precision,
original phase deadlines and zero owned resources after destruction.
Current full-gate status is tracked in the productization plan.

`adapters/wasm/imagery_preparation.js` now owns the bounded projection,
native imagery planning, UV fitting and candidate job lifetime previously
embedded in the Worker host. The Worker delegates to this implementation.
Local Wasm can execute it with direct input/reference/output ledger credit;
Worker execution retains the existing remote credit exchange. Candidate
publication transfers the same unfinished job to the displayed surface.
The ABI43 and Worker40 contracts, error targets and capacities are unchanged.

A real-Wasm local contract verifies refusal under insufficient credit, release
of refused work, complete coverage before final precision, continuation after
publication and zero remaining owned credit after destruction. This tests the
shared engine. The newer runtime integration above adds private prepared-surface
ownership, joint candidate acceptance and displayed continuation, with real
runtime navigation tests instead of relying on that module contract alone.

The full19-step baseline and SDK release gate pass; the release reused that
completed native build via `SDK_RELEASE_SKIP_BUILD=1`. Compilation has no
warnings, and the Intel Vulkan Web report contains294 passing checks. Ordinary
and fault-network flight/oblique/roam have zero sampled blank frames; test-owned
requests and timers return to zero. These are functional regression results,
not evidence of an oblique latency improvement or completion of P0–P4.
Evidence is under `viewer_verify_output/shared_imagery_20261017/`, now on the
data disk through the original workspace mount. Old-copy cleanup is separately
pending as described in `WORKSTATION_TEST_STORAGE.md`.

## Earlier reference capacity calibration (2026-10-23)

The earlier default used a 32 MiB selected-terrain quota and a 512 MiB shared
managed-payload envelope for every initial viewport. The finest canonical
oblique terrain needs more than the former 16 MiB quota. A 256 MiB joint limit
passed earlier samples but hit its hard ceiling and exceeded the unchanged
30-second deadline at the finest oblique pose in the final capacity-only replay.
A 32/512 MiB replay completed all ten poses within that deadline, peaking at
383,759,823 managed bytes (about 366 MiB); its slowest pose took 21.86 seconds.
All terrain sets match the progressive reference; L12 meets the image target
and L16 is limited only by the source maximum level. This is capacity
calibration, not industrial interaction-latency or mobile-device acceptance.
See [preparation evidence](SDK_MEASUREMENT_PIPELINE.md) for the final default-entry
checks and historical failures. A scheduling continuation candidate failed the
unchanged memory plateau gate and is preserved separately from this change.

JS, Worker and Native use the same default terrain capacity. Native record,
height and publication ceilings derive as 32/64/128 MiB; retained geometry is
64 MiB. These are limits, not eager allocations. Every managed allocation still
needs credit within the shared envelope, including old/new display overlap.
Explicit application limits and limited-quality reporting remain supported;
resize cannot increase an instance's limits. Initial imagery and partition
preferences retain their existing viewport policy. The demo has no separate
capacity override. Historical values below describe their dated increments;
168/256 MiB remain explicit pressure profiles, not required full-quality targets.
The managed limit is not a browser-process/GPU-driver memory ceiling or a
capacity guarantee for arbitrary views, resolutions or devices.

## Shared boundary admission (ABI43)

Current source/packages require ABI43; the boundary workspace quote now accepts
immutable predecessor IDs and does not charge retained edge storage twice.
Native/Wasm and browser assets must be rebuilt together. The Worker wire format
is unchanged. Boundary regression coverage alone does not clear the integrated
navigation, full baseline, release, or local deployment gates. See the current
evidence in `SDK_PRODUCTIZATION_PLAN.md` before treating this as a release.

## Candidate imagery continuation (ABI41 / Worker40, 2026-10-16)

Worker mesh production now retains a private candidate until explicit
`commit-mesh`. The existing core imagery planner can evaluate that candidate by
plan ID. `candidateReady` means a complete native spatial cut has finished UV
cost fitting; it is not a claim that target precision has converged. Measurement
previews and rebuilding roots cannot authorize candidate publication. The host
jointly admits geometry/UV destinations and image continuation credit before
committing. The accepted plan and its measurements are used directly.

A pending refinement job transfers from private candidate ownership to the
published surface without restarting. Its immutable model loans survive that
transfer. Unspent UV destination credit also survives the coarse-coverage
terrain receipt; camera/source changes and retirement release it. Image groups
which borrowed that credit invalidate their dependency when its producer retires.

Image admission funds coarse coverage plus a complete visible sibling group and
the input lane. Later groups acquire credit as old resources actually retire.
It does not charge all final new images concurrently with the old viewport or
pretend that unfunded final demand already owns memory. The final precision goal
and the CPU/GPU limits are unchanged. A transferred image workspace retains its
owner when growing, so later reservations can merge and release correctly.
Candidate and published demand use the same group quote: publication cannot
silently replace rolling credit with a reservation for every missing final image.
The full target cost remains separately observable as `targetBytes`.

This candidate imagery path currently serves the Worker Web runtime. Direct
Wasm still uses the prior explicit mesh-production/commit boundary; equivalent
candidate imagery admission and full metadata accounting remain open. Upgrade
Wasm, Worker and host together; ABI40 and protocol39 are rejected. Package size
above512KiB remains advisory. This is an engineering
increment, not completion of the P0–P4 industrial acceptance criteria.

Published terrain can use an accepted complete-cut receipt while finer imagery
measurements continue. The receipt is bound to the mesh sequence, camera, source
and live UV producer; previews or stale receipts cannot authorize another topology
window. Every successor still needs its own joint admission.

Feasibility and allocation use different prices: the complete target's unfunded
working set constrains speculative terrain growth, while a complete image group
acquires actual continuation credit. Funding one group cannot authorize growth
which would consume the rest of the target's required space. A terrain pause does
not revoke already funded image work.

Coarsening images are admitted per target parent, independently of neighbouring
parents; refining siblings still enter together. Submitted descendants remain
protected until their replacement receipt. Sequence-only terrain publications
with the same immutable cut, view and planning parameters now transfer the
unfinished imagery job instead of restarting it. RPC suspension preserves compatible
projection work. A changed cut under the same camera and demand retains the shared
immutable members' measurements and refinement iterators, releases removed members,
and measures new members. Native cut input and UV fitting are rebuilt and admitted
for that new membership; old-cut results are not reused as acceptance proof.
Global model revision alone changes publication metadata, not projection/native
input identity. Repeated same-cut publications retain unfinished input and report
the newest model revision. Renderer reuse also checks coverage and payload owners;
it cannot erase old-display protection or an outstanding upload's resource hold.

ABI41 also permits funded native boundary planning on a fully generated private
candidate. If joint admission fails, the Worker path tries smaller nested sets of
complete boundary groups. It reuses surviving transferred arrays and prepared
models, prices each new cut, and commits only after acceptance. Unselected areas
keep their presented geometry. Partial generation remains frozen; indivisible
groups and unfunded boundary scratch can still refuse. This is bounded local
progress, not exhaustive group selection or proof of industrial latency.

The Worker funds missing boundary work before allocating GPU destinations or
generating mesh arrays. The preparation workspace covers the maximum of boundary
scratch and the entire native/host/GPU/UV production envelope. Charging GPU
destinations alongside the scratch would overstate the sequential peak. Boundary
completion returns the grant for UV pricing/production and releases excess credit.
Cancellation keeps active stage ownership until its receipt. Thus a later joint
refusal need not compete for fresh boundary scratch while retaining all new copies.

Intermediate evidence is retained under
`viewer_verify_output/candidate_admission_20261015/`. The earlier
`web_demand_handoff` and `web_admitted_cut` runs both failed the original30-second
fault-network oblique preparation limit. They exposed the duplicate final-planning
wait and the missing full-target feasibility price. Deterministic contracts cover
those corrections; final release/deployment status is recorded in the productization
plan and checkpoint. These intermediate failures are not release acceptance.

## Explicit mesh acceptance (ABI40 / Worker39, 2026-10-15)

`terra_step_mesh_frame` now completes generation without publishing. Call
`terra_commit_mesh_frame` after accepting the produced candidate, or discard it
while retaining the old frame. Incomplete, discarded and consumed plans cannot
commit. A completed candidate can reselect safe boundary groups, reuse generated
resources and repeat admission with the new quote before acceptance.

The Wasm `materializeMeshFrame` and `createMeshTask` methods only produce;
`commitMeshFrame` publishes. Direct and Worker runtime paths commit after their
copy/model preparation and validation. Update C consumers, Wasm, Worker and host
together. The synchronous C update entry points still produce and commit in one
call. There is no ABI39 compatibility wrapper.

This closes premature native publication during preparation failure; successor
imagery forecasting and joint admission remain unfinished. Runtime limits and
quality/deadlines are unchanged. The 512 KiB package reference is advisory.
Evidence: `viewer_verify_output/mesh_publication_20261015/`. Deploy to local
port 18766 only; do not update server49.

## Funded imagery output (ABI39 / Worker38, 2026-10-15)

A subsequent scheduling fix returns input/reference/output allocation quotes
immediately instead of re-polling a cursor whose grant must come from the caller.
The C ABI and Worker message schema remain unchanged. Evidence is under
`viewer_verify_output/imagery_credit_turn_20261015/`.

`terra_step_imagery` accepts output work credit, quoted by
`terra_imagery_output_work_bytes`; ownership is reported by
`terra_imagery_output_payload_bytes`. `terra_get_imagery_draws` now takes a first
row and a capacity of at most 256. It converts directly from the immutable
snapshot without retaining another native array. All in-repository consumers
move together to ABI39 and Worker38; there is no compatibility path.

Shared-ledger grants cover new snapshots and bounded Wasm range scratch. A
shortage preserves published output and stops further topology work. Cancellation
releases scratch, while retained native output remains charged. Full metadata
budgets, successor joint admission and industrial latency remain open. Quality,
runtime limits and deadlines are unchanged; 512 KiB is advisory.
Evidence: `viewer_verify_output/imagery_output_credit_20261015/`. Deploy locally
on port 18766 only.

## Reclaimable imagery cache (ABI38 / Worker37, 2026-10-15)

Reference-index storage can now satisfy shared-ledger pressure without dropping
display output, topology or measurement input. Bounded reclamation preserves
active and queued refinement inputs. Only stale or consumed indices retire;
measured children are reused without repeating planning work. Direct Wasm and
Worker settle actual destruction receipts before reusing memory. An independent eligibility revision suppresses
unchanged no-op scans, and a planning change ends an ongoing scan.

The new C reclamation API and Worker control message require ABI38/Worker37;
in-repository consumers are updated together. This is an ownership and progress
change, not a claim that full metadata budgets, successor joint admission or
industrial latency are complete. CPU/GPU budgets and quality/deadlines are
unchanged; 512 KiB is advisory. Evidence is recorded in
`viewer_verify_output/imagery_reference_reclaim_20261015/`; deploy local port 18766 only.

## Funded imagery references (ABI37 / Worker36, 2026-10-15)

`terra_step_imagery` now requires a reference-work grant. Query the next
allocation with `terra_imagery_reference_work_bytes` and observe the disjoint
index-capacity subset with `terra_imagery_reference_payload_bytes`. A zero or
insufficient grant preserves the cursor and complete cut. Direct Wasm and
Worker integration fund new capacity before allocation, including overlap with
the old vector buffer. Unused grants retire on actual receipts; live tree
indices survive task cancellation and remain charged until released.

Obsolete per-view indices retire using spare continuation priority credits, even when the
topology cache is below its pruning threshold. Topology history remains reusable.
The preferred64KiB batch falls back to the exact minimum; no budget or deadline
is increased. Runtime diagnostics expose `imageryReferences`. Full tree/queue,
output/JS metadata budgeting and successor joint admission remain open.
Native synchronous C/C++ planning is caller-managed; budgeted integrations use
begin/step. Earlier entries below describe their historical ABI versions.

Evidence: `viewer_verify_output/imagery_reference_credit_20261015/`.

## Funded imagery input (ABI36 / Worker35, 2026-10-15)

Native begin/plan requires a new-input production grant. The allocation-free quote
counts per-surface region/hull copies, including repeated ranges, and rejects
overflow or insufficient credit before conversion or planner mutation. Existing
inputs remain owned until replacement. Input residency is a subset of total
imagery residency, not an additional charge for the same arrays.

Wasm reserves conversion arrays plus packing scratch through the shared ledger.
Worker35 advertises the quote before allocation and consumes only a matching
task grant. Packing continuations retain credit even for nonstreaming callers;
actual completion/cancellation settles it. Rebase cancellation retires unfinished
packing without discarding completed measurements. Stale grants cannot fund new
tasks; asynchronous termination retains ownership until the producer has exited.
Unchanged capacity refusal waits for resource/view/source change instead of polling.

The ledger owner is `imagery-input-native`; diagnostics expose `imageryInput` and
`imageryInputCapacity`. Tree/queue/output allocations, callbacks and JS metadata
remain separate work. Full metadata
budgeting, successor joint admission and industrial latency acceptance remain
open. Budgets, precision and deadlines are unchanged;512KiB is advisory.
Evidence: `viewer_verify_output/imagery_input_credit_20261015/`; deploy local18766.

An oblique replay exposed a circular wait: input credit was refused while terrain
waited for the same planner's measurement. Actual input byte shortfalls now enter
the existing CBDAM coarsening/publication recovery directly. They cannot first
await refinement of the unfunded measurement. Ordinary image pressure retains
that refinement preference. Old display ownership, receipt-based release and
same-view capacity hysteresis remain unchanged; no budget or timeout is raised.

Recovery alone passed the282 Web assertions but regressed fault-oblique terrain
error to0.366201; that intermediate build was not deployed. Input conversion now
stages native arrays in batches of at most256 regions/hull points, with less than
64KiB of reusable Wasm packing scratch. A complete commit replaces the old input;
cancellation and deferred history reset preserve its published cut. Pending
arrays remain charged. Sync and staged entry points share conversion rules.
Tree-reference initialization at commit is still synchronous. Bounded conversion
is not a claim of a hard time bound for every planner operation.

Final CMake16/16, native SDK31/31, desktop baseline, real Wasm/Worker,
source/minified contracts, full release, Web282/282 and planar26/26 pass with
zero compiler warnings. A real Wasm replacement fits old+new input plus64KiB
scratch; cancellation and uncommitted reset retain the prior cut. All six settled
input owners have equal credited/resident bytes and zero waiting. Normal/fault
oblique input is2,686,960/2,789,360B, a subset of total native imagery
4,846,128/4,986,928B, not additional residency or a process peak.

The159.773s replay reaches1.25px at all six imagery endpoints with zero sampled
blanks/missing regions. Normal/fault oblique preparation is13.126/20.691s and
settlement5.643/10.732s. Terrain error0.009020/0.006320 exceeds0.001860; changes
against prior0.006643/0.010311 and6.065/8.022s settlement are mixed. This does
not establish a speedup or industrial acceptance. Core823,288B is advisory;
Wasm355,738B SHA-256 is
`3d2a627afbc450cd5972eac8f156ad6acd0179a3ffbf520d9b316be1e775adf9`.

Two actual404 responses were captured once from the existing49 service and
appended to the offline fixture; all prior bytes and unknown-key rejection are
preserved. Ownership-harness, snapshot-completeness, input-capacity and intermediate
terrain-quality failures remain in the evidence directory. Late refusals from
obsolete views/sources/models/options cannot shrink the successor's terrain
capacity. Full metadata budgeting, successor joint admission and P0–P4 remain open.

## Native imagery ownership observation (ABI35 / Worker34, 2026-10-15)

The native planner now attributes input capacity, persistent tree/queue/work
containers and retained immutable outputs to their actual owner. Its C counter
also includes live session state and converted draw capacity. Reads are constant
time across the two bounded sessions. Explicit container allocators participate;
there is no global allocation hook. Moved-from reusable work containers preserve
their owner, and resetting a controller does not refund externally held output.

Wasm exposes `imageryPayloadBytes()`; Worker34 carries residency through all
replies, including late cancellation receipts. Actual asynchronous termination
ends ownership. Runtime snapshots expose `nativeImageryBytes` separately from
the resource ledger. ABI35 rejects older contracts; quality_v4 remains56 bytes.

These are requested allocation bytes, excluding allocator overhead, fixed account
bootstrap, opaque callback captures, external packing scratch and JS copies.
Telemetry does not enforce a byte grant. Candidate pricing is still disabled
pending complete workspace ownership and joint admission. Existing CPU/GPU
budgets, precision and deadlines are unchanged;512KiB is advisory. Evidence:
`viewer_verify_output/imagery_memory_20261015/`; deploy only to local18766.

Final CMake16/16, native SDK31/31, desktop baseline, real Wasm/Worker,
source/minified contracts, full release, Web282/282 and planar26/26 pass with
zero compiler warnings. Web replay157.101s reaches1.25px at all six imagery
endpoints with zero sampled blanks/missing regions. Normal/fault oblique settled
native imagery holds5,543,768/4,267,004B. These are endpoint resident observations,
not peaks, total memory or already funded ledger ownership.

Normal/fault oblique preparation13.375/20.725s and settlement6.065/8.022s show
mixed changes against prior21.209/14.587s and5.555/8.947s. Terrain error
0.006643/0.010311 remains above0.001860. Industrial latency and joint admission
remain open. Core813,594B is advisory; Wasm349,438B SHA-256 is
`7215ba81d165dfdc47f5c5ffb07d3d37e32938324a57fd49599143ae3df2d468`.
Initial allocation-observer failure exposed a moved-from allocator losing its
owner; evidence is preserved. Reusable allocators now retain ownership. Resource
keys also preserve embedded zero bytes when changing private string allocators.

## Immutable imagery output snapshots (ABI34, 2026-10-15)

Native continuation shares immutable draw content until the cut or input changes.
C conversion, Wasm readback/source binding and Worker partition pricing reuse that
identity, while progress and quality remain current. The56-byte
`terra_imagery_quality_v4` adds a64-bit session-local draw revision at offset48;
reset never reuses it. All in-repository callers require ABI34 with no legacy
quality wrapper. Worker33, runtime budgets, precision and deadlines are unchanged.

Retained snapshots survive input replacement/reset/destruction. Capacity flag
changes copy adapted rows, preserving earlier plans. Partition reuse requires the
same immutable input and admission options; cancelled work cannot replace a
completed price. This removes redundant continuation work, not changed-output
allocation, all pipeline long tasks or runtime successor joint admission.
Metadata budgeting and industrial provider/device acceptance remain open.
Package512KiB is advisory. Evidence is under
`viewer_verify_output/imagery_output_snapshot_20261015/`; deployment is local18766.

Final CMake16/16, native SDK31/31, desktop baseline, real Wasm/Worker,
source/minified contracts, full release, Web282/282 and planar26/26 pass with zero
compiler warnings. Dense Wasm input takes642 continuations with only3 draw reads
and638 snapshot reuses; two further reads follow reset/new input. Final results
match synchronous planning, including fresh completion/capacity flags. Native
unchanged large cuts allocate no new output; retained output outlives its owner.

The158.555s software-GL replay reaches1.25px at all six imagery endpoints with
zero sampled blanks/missing regions. Normal/fault oblique preparation is
21.209/14.587s and settlement5.555/8.947s; terrain error0.006020/0.006546 exceeds
0.001860. Prior preparation17.042/20.708s and settlement5.418/12.906s show mixed
changes. This proves reuse correctness, not industrial latency or a causal overall
speedup. Core789,119B remains advisory; Wasm325,212B has SHA-256
`803afb1455f06d2e06632ef4f6fd956443ec8d1fd9c25038df2037b8f854a772`.
Early failures (disabled Wasm exceptions, stale ABI assertions and the moved
partition instrumentation entry) are preserved separately and corrected without
relaxing budgets, precision or scenario deadlines.

## Cooperative native imagery child measurement (2026-10-15)

A native imagery priority previously scanned every region and hull edge associated
with a parent before checking its time allowance. Child measurement now persists
across continuations: one priority credit processes at most64 region references,
hull edges or state boundaries. The parent remains in the published cut and queue
until all children are measured and their existing capacity check admits the split.
Retained-cut remeasurement uses the same path. New input, reset and actual
ancestor collapse retire obsolete scratch; repeated unchanged-parent receipts
preserve progress. Quality reporting reads completed child
measurements instead of launching another unbudgeted scan.

Dense8192-region/512-edge scalar and projective inputs take545 single-credit
continuations and match equivalent compact inputs. Tests also cover unchanged
retained topology, cancellation, view replacement, reset/destruction ownership,
and the existing fast-ascent parent shortcut. This bounds a computational stage,
not the entire pipeline's absolute execution time or allocator cost.

Runtime successor joint admission, complete metadata ownership/budgeting and
industrial device/provider acceptance remain open. ABI33/Worker33, SSE, topology
and memory allowances, and scenario deadlines are unchanged. Package512KiB remains
advisory. Evidence is in`viewer_verify_output/imagery_child_slices_20261015/`;
deployment is local18766 only.

CMake16/16, native SDK31/31, desktop baseline, real Wasm/Worker, source/minified
contracts, full release, Web282/282 and planar26/26 pass with zero compiler
warnings. Web replay is165.719s; all six imagery endpoints meet1.25px with zero
sampled blank/missing regions. Normal/fault oblique preparation is17.042/20.708s
and settlement5.418/12.906s; terrain errors0.006659/0.011284 remain above0.001860.
The previous shared-layout replay settled these imagery cases in6.871/9.717s:
this increment establishes bounded child computation, not overall latency or
industrial performance acceptance. Reusing unchanged continuation outputs and
eliminating repeated readback/partition pricing remain necessary follow-up work.
Core786,858B is advisory. Wasm323,430B has SHA-256
`294a43cb62a6344cfdce2712a51a835ee04749705960cc637f23038a7bb3a864`.

## Shared immutable surface layouts (2026-10-15)

Mesh surface preparation now shares face IDs, UV bounds, winding and boundary
hulls by immutable UV template. Per-mesh height bounds, derivatives and visibility
trees remain separate. Worker preparation reuses completed layouts; host weak
ownership restores sharing across publications without retaining retired native
loans. Transfer-list traversal visits each shared object and buffer only once.
Refinement provenance uses mesh-specific tokens because a shared UV domain does
not prove that height-dependent measurements belong to the same geometry.

Eight orientations, independent relief summaries, Wasm memory growth, cancellation,
source retirement and real Worker cross-publication reuse are covered. A bounded
64-mesh/D64 rectangular fixture with eight layouts reduces static numeric payload
from4,242,432B to530,304B and V8-serialized summaries from3,798,535B to550,034B.
These figures exclude vertex arrays, allocator overhead and browser timing.

This increment reduces duplicated metadata; complete metadata budgeting and
runtime successor terrain/imagery joint admission are still pending. ABI33,
Worker33, runtime budgets, precision and scenario deadlines stay unchanged.
The512KiB package-size reference remains advisory. Evidence is under
`viewer_verify_output/shared_surface_layout_20261015/`; deployment is local18766.
CMake16/16, native SDK31/31, desktop baseline, real Wasm/Worker, source/minified
contracts, full release, Web282/282 and planar26/26 pass with zero compiler
warnings. Web replay is154.056s; all six imagery endpoints meet1.25px, with zero
sampled blanks or missing tiles. Normal/fault oblique preparation is14.677/13.264s
and settlement6.871/9.717s. Terrain errors0.006016/0.006631 still exceed0.001860.
This is not industrial performance acceptance: compared with cooperative
preparation, oblique preparation is faster but settlement is slower in this
single software-GL replay. Core786,543B is advisory; Wasm323,115B retains SHA-256
`aac4e60b36c8dde577726ff929380b0c731248fc7e6f00ca3319de357fab7b96`.
Early fixture failures and their diagnosis are retained separately; final gates
use the unchanged frozen production source.

## Isolated imagery planning sessions (2026-10-15)

ABI33 replaces context-global imagery state with explicit session IDs on every
planning/readback/feedback operation. Two slots support the displayed cut and
one speculative candidate. Trees, normalization, admission epochs and outputs
are independent; the eight-root model and physical payload rules are unchanged.
IDs are not reused, and successful manifest reset closes every native session.

The Wasm planner is extracted into `adapters/wasm/imagery_planner.js`; each owner
also holds its source mapping and continuation input. Existing direct/Worker
display methods use the primary owner. New work cancels only the same owner's
old task. Completion, cancellation, reset and destruction free packing scratch;
failed manifest validation preserves the live owners. Tests interleave different
source grids, native continuations and memory growth against serial independent
oracles, and exercise cancellation, stale IDs and prepared-surface forecasting.

This closes planning-state interference. Runtime successor pricing and joint
admission/reuse are still pending; session count does not account for all native
and JS metadata bytes. There is no precision/budget relaxation or claim of a
latency fix. Worker protocol33 is unchanged. Evidence is under
`viewer_verify_output/imagery_sessions_20261015/`; deployment is local18766 only.

CMake16/16, native SDK31/31, desktop baseline, real Wasm/Worker, source/minified
contracts, full release, Web282/282 and planar26/26 pass with zero compiler
warnings. Web replay is154.839s; all six imagery endpoints meet1.25px with zero
sampled blanks/missing tiles. Normal/fault oblique preparation is17.375/11.576s,
settlement7.441/8.835s, and terrain errors0.008667/0.010257 remain above0.001860.
This is not industrial performance acceptance. Core783,891B remains advisory;
Wasm323,115B has SHA-256
`aac4e60b36c8dde577726ff929380b0c731248fc7e6f00ca3319de357fab7b96`.
Initial C-linkage helper naming and missing-constructor-state fixture failures
are retained separately; only the final complete gate is acceptance evidence.

## Exact prepared terrain positions (2026-10-15)

ABI32 adds `terra_get_prepared_mesh_positions` alongside the UV sampler, with a
shared1024-vertex limit. It reads frozen height inputs or actual resident payloads
without native mesh production, publication or imagery-controller mutation. The
Wasm task credits native scratch and JS outputs, refreshes memory views per slice,
and cancels stale work without returning partial data. Output credit remains the
caller's responsibility. Worker protocol33 and all runtime budgets are unchanged.

This is a prerequisite for successor-cut imagery pricing, not runtime joint
selection or a latency fix. Candidate/display imagery jobs still need isolated
planner ownership; future height/UV/index/measurement ownership and industrial
acceptance remain open. Tests compare exact bytes, projected measurements and
native texture selection against materialized meshes, including frozen heights,
mixed candidates, cancellation and memory growth. Evidence is under
`viewer_verify_output/prepared_surface_20261015/`. Package512KiB remains advisory;
only the local18766 application is deployed.

CMake16/16, native SDK31/31, desktop baseline, real Wasm/Worker, source/minified
contracts, full release, Web282/282 and planar26/26 pass with zero compiler
warnings. All six imagery endpoints meet1.25px with zero sampled blanks/missing
tiles. Normal/fault oblique preparation is15.776/21.474s; settlement is5.087/8.035s,
and terrain errors0.007410/0.010348 still exceed0.001860. This does not establish
a performance improvement. Core780,243B is advisory; Wasm321,979B has SHA-256
`84db1fbfd4e2174d3b1f9483553df36b0abd16e3f158e95976bc0106720987a0`.
The initial stale-ABI test assertion failure is retained separately; only the
final completed gate is acceptance evidence. P0–P4 remains incomplete.

## Reserve the current imagery continuation (2026-10-15)

Terrain refinement previously relied on a feasibility quote which did not own
the space it promised to images. Complete current-camera image demand now obtains
credit before topology resumes. Existing share credit transfers into the demand
owner; actual complete groups transfer it into image/UV destinations and their
serial production workspace. Coarse coverage may use that same lane before final
leaves, and an unchanged plan cannot reserve its outputs twice.
Admitted cached/newly completed targets remain protected until demand changes;
quote validation includes both camera and source generation.

The renderer adapter contract adds `reserveImageryDemand`. Stale/incomplete
plans cannot fund topology. Camera/source/Worker changes, pause, mode changes and
context loss release only unspent forecast credit; active producers retain their
own cancellation/upload receipts. `textures.demandReservation` exposes bytes,
grants and high-water bytes. Browser ownership checks include those bytes.

Deterministic tests cover one-byte-short atomic refusal, no duplicate share
charge, competing-terrain refusal, complete-group credit transfer, source-change
receipts, failed targets, pause and root-to-four-leaf coverage progress at exact
capacity. Evidence: `viewer_verify_output/demand_reservation_20261015/`.
This is current-cut continuation admission, not a full unseen-surface/height/UV
working-set planner or industrial acceptance. Resource budgets, precision,
deadlines and ABI31/Worker33 remain unchanged; package size remains advisory.

Final CMake16/16, native SDK31/31, desktop baseline, real Wasm/Worker,
source/minified contracts, release packaging, Web282/282 and planar26/26 pass
with zero compiler warnings. All six navigation endpoints meet1.25px, sampled
blank/missing counts are zero, and both roam endpoints restore8MiB and target
terrain precision. Every endpoint has zero unused demand bytes; cumulative
grants confirm the reservation path runs, with peaks40,107,880B normal and
44,739,072B under faults. Independent payload accounting stays below92,274,688B;
the fixed replay's Wasm heap stays at23,068,672B after warmup.

Against the preceding deployment, normal/fault oblique preparation decreases
from18.493/19.543s to13.625/15.001s; settlement decreases from5.752/9.276s to
5.155/8.205s. Rapid zoom reaches usable imagery in1,040ms versus1,326ms.
These individual offline runs are not a universal performance improvement:
normal roam settlement rises from1.428s to2.927s; fault oblique terrain error
worsens from0.006268 to0.009323 and capacity reductions rise from2 to7. Normal
oblique error is0.006616 with one reduction. Both remain above0.001860.
Owning an image cut prevents credit stealing but does not choose a jointly
affordable successor terrain/image cut; that remains the next architectural
requirement, rather than relaxing budgets or claiming industrial sign-off.
Web replay is153.172s; core776,663B is advisory, Wasm319,731B/hash unchanged.

The earlier browser package was interrupted after final quote-generation checks
changed its source. Its evidence is retained in`web_interrupted_quote_version/`;
only the final package/source identity proof and completed run count as acceptance.

## Verify conservative imagery cost under shared pressure (2026-10-15)

An imagery cut can meet its own SSE target and still overprice the shared working
set through loose derivative bounds. Complete plans now report refinable mesh
measurements. Unfunded refinable demand triggers tighter measurement before
terrain coarsening; actual image-group refusals use the same ordering. The
runtime reports `measurement` and preserves native dependency protection while
waiting. Verified demand that still cannot fit retains capacity recovery.

Pressure requests are idempotent per camera and reset with source/Worker changes.
The Worker retains cooperative slices, exact-region reuse and immutable resource
ownership; direct rendering uses the same refinement selector. Deterministic
contracts cover passing-but-expensive estimates, unchanged-view reuse, genuine
capacity limits and runtime wakeup. Offline fixed-view/model comparison reduces
image demand255→123 and270→129 at the same1.25px target. Its512-image analysis
ceiling isolates selection and is not a production-budget change.
The image producer retains its refusal while measurement runs. Verification of
an unchanged footprint can therefore still trigger actual recovery; expanded
imagery share is not retracted while that verification is pending. Contracts
cover refusal ownership and normal retraction after measurement completes.

Evidence: `viewer_verify_output/working_set_price_20261015/`. This is a working-set
pricing correction, not complete future height/UV reservation or industrial
acceptance. Resource limits, target precision, deadlines, ABI31 and Worker33 are
unchanged; the512KiB package reference remains advisory. Deployment is local18766.

Final CMake16/16, native SDK31/31, desktop baseline, real Wasm/Worker,
source/minified contracts, complete release, Web282/282 and planar26/26 pass
with zero compiler warnings. Web replay takes165.092s. All six normal/fault
navigation endpoints meet1.25px with zero sampled blanks or missing tiles;
both roam endpoints restore8MiB and target terrain precision. Normal/fault
oblique runs enter measurement waits2/1 times and finish unblocked.

Compared with the preceding deployment, normal/fault oblique preparation falls
from22.659/21.724s to18.493/19.543s. Fault oblique settlement falls from14.735s
to9.276s, but normal settlement rises from4.538s to5.752s and rapid-zoom usable
imagery latency rises from479ms to1,326ms. Final terrain errors0.006635/0.006268
remain above the0.001860 target, with4/2 capacity reductions and140/150 images.
The fixed-model image-count reduction is not an end-to-end image-count claim;
the browser follows a different terrain trajectory. These individual offline,
software-GL runs do not establish a general speedup or industrial acceptance.
Full future working-set planning and latency remain open. Core774,543B is
advisory; Wasm319,731B and its hash are unchanged.

The first browser run failed the strict snapshot-completeness check on one
previously uncaptured detail. A bounded single request captured its real404
`patch_not_found` body (76B), preserving every existing fixture byte and the
unknown-key failure rule. Provenance and hashes are in the fixture's
`capture.json`; failed evidence remains in`web_missing_record/` and
`release-missing-record.log`. No production data, budget or deadline changed.

## Imagery pricing bounds terrain lookahead (2026-10-15)

Terrain preparation now records the selected frame whose image demand must be
priced before another refinement window grows. An older affordable cut or an
incomplete plan cannot release that gate. Current planning and real capacity
receipts resume unfinished terrain without waiting for image downloads; completed
terrain stays idle. Unknown pricing pauses topology, preserving native refinement
dependencies while priority work, I/O and publication continue. Actual capacity
recovery retains its coarsening path and bypasses that pause.
Camera/source/Worker generations isolate the wait, and new views can select their
first surface. Direct and Worker paths share the policy.

Preparation owns a cancellable expectation; only successful renderer adoption
installs the published expectation. Pause/discard therefore cannot retain a wait
for an abandoned frame. When pricing finishes, a zero-change background pass
returns its unspent topology window, while real changes and failed windows remain
bounded by publication. The initial prototype's browser failure after pause is
retained in `web_unpriced_only/`; it is not successful release evidence.

The second attempt (`web_recovery_mode/`) failed the frozen-input reset: 2,059
frames and 2,056 planning waits did not settle. It had reused capacity recovery
for planning waits, repeatedly invalidating refinement protection. Scheduling
deferral now uses zero topology allowance without changing recovery mode, and an
unchanged already-priced immutable surface does not create another wait. The
contracts check both dependency preservation and real recovery's ability to run.
An additional deterministic contract reproduces zero-change publication spinning
when deferred refinement is reported as budget exhaustion. Adoption now evaluates
the new wait before continuation decisions, and only pricing completion reopens
that topology work; priority and partial mesh continuations remain runnable.

The predecessor-price regression fails on the previous implementation. Existing
idle-publication tests guard against self-triggered frame loops; browser normal
and fault-network oblique checks require actual planning waits and their release.
This is a versioned demand boundary, not a complete future height/UV reservation
or industrial performance sign-off. Budgets, precision, deadlines, ABI31 and
Worker33 remain unchanged. Evidence: `viewer_verify_output/priced_window_20261015/`.

Final CMake16/16, native SDK31/31, desktop baseline, real Wasm/Worker,
source/minified contracts, complete release, Web282/282 and planar26/26 pass
with zero compiler warnings. Web replay takes172.571s. Normal flight/oblique/roam
imagery settles in3.500/4.538/2.418s after stopping; injected-network replay takes
5.016/14.735/3.117s. All six imagery endpoints meet1.25px with zero sampled blanks
or missing tiles; both roam endpoints recover8MiB and target terrain precision.
Rapid zoom obtains current usable imagery in479ms.

This is a correctness boundary, not a general speedup: normal/fault oblique
preparation is22.659/21.724s versus16.193/20.893s previously; fault settlement
increases from8.505s to14.735s. Terrain error improves from0.007830/0.011176 to
0.006616/0.006321 and capacity reductions fall from5/7 to4/2, but terrain remains
budget-limited above its0.001860 target. Node peaks do not consistently improve.
Full working-set coordination and pricing latency remain open; software-GL
results are not device acceptance. Core773,530B is advisory; Wasm319,731B and its
hash are unchanged. Deployment remains local18766; P0–P4 is not complete.

## Shared terrain index GPU ownership (2026-10-15)

The fixed strip index destination joins geometry admission before first-frame
production. Upload, prepared display and submitted display receipts retain its
shared-ledger credit. Standalone rendering also obtains credit before GPU
allocation; publication no longer creates an unadmitted fallback buffer. Stale
and failed uploads, context loss and teardown release their own allocations.

Focused contracts cover one-byte-short refusal, exact complete-group admission,
no second grant during upload, display-held retirement, failure and context loss.
Deferring an upload because its command slice is full retains its destination
credit, so another producer cannot steal the already-funded completion path.
The existing exact-capacity imagery fixture now includes its actual index bytes,
without changing production limits or its one-byte refusal boundary. Browser
ownership reconciliation includes reserved and retained index destinations.

This is the GPU index boundary, not all native/Worker/host index memory or a
solution to the joint working-set and industrial latency requirements. P0–P4
remain open. ABI31/Worker v33 and Wasm stay unchanged. Evidence is under
`viewer_verify_output/gpu_indices_20261015/`; deployment remains local on18766.

The first browser replay failed oblique preparation with eight missing target
images and no active producer; it is retained as `web_index_only/`. A focused
regression also reproduces obsolete complete-group refusal reuse when a successor
frame shares its predecessor's allocations. Refusal validity now includes frame
sequence, imagery share and cache protection, while unchanged failed probes stay
parked. No resource, precision or deadline gate is relaxed.
The extra read-only replay in `trace/` did not reproduce shared pressure; it does
not establish the unique cause of the initial browser failure. The invalidation
and upload-deferral regressions are deterministic and fail before their fixes.

Final gates pass: CMake16/16, native SDK31/31, desktop baseline, real Wasm/Worker,
source/compressed contracts, complete release, Web282/282 and planar26/26, with
zero compiler warnings. The150.105s replay reaches1.25px at all six imagery
endpoints without sampled blanks/missing images; both roam cases restore8MiB and
target terrain precision. Normal/fault oblique preparation takes16.193/20.893s,
then imagery settles in4.000/8.505s after motion. Terrain remains budget-limited
(errors0.007830/0.011176), so industrial latency/terrain precision remain open.
Core size771,739B is advisory; Wasm319,731B and its hash remain unchanged.

## Coordinate terrain growth with imagery demand (2026-10-15)

`terrain/terrain_demand` pauses speculative terrain refinement when the complete
current image cut cannot fit alongside protected ownership. It preserves the
requested precision and working allowance, continues coarsening/current-surface
publication, and resumes from actual receipts or a new affordable plan. It need
not wait for all images to download. A new camera/source/Worker generation can
establish its first surface; incomplete same-view plans retain known pressure.
Parked source failures do not block independent terrain production. Diagnostics
expose `terrainSelection.demand`; direct and Worker paths use the same policy.

Publication refusal also carries the failed candidate's deduplicated position/UV
footprint. Recovery now reduces from that candidate's actual size rather than
the older display or configuration slack. The first replay exposed why this
matters: a tiny deficit caused347 reductions without changing the published
model for several seconds. That replay passed endpoint checks but was rejected
for performance; it is retained under `web_demand_only/` in
`viewer_verify_output/joint_demand_20261015/`.

Focused regressions cover no idle polling, preservation of partial terrain
targets, new-view escape, resumption before image completion, parked failures,
shared UV accounting, and candidate footprints through direct/Worker refusal.
The previous code fails the future-demand and footprint-feedback checks. All
actual producers still need grants; this policy does not precisely predict every
future height/UV allocation or prove industrial P0–P4 completion. Budgets,
precision, deadlines and ABI31 / Worker v33 remain unchanged. Deployment remains
local on18766;512KiB remains an advisory package-size reference.

Final gates pass: CMake16/16, native SDK31/31, desktop baseline, real Wasm/Worker,
source/compressed contracts, complete release, Web282/282 and planar26/26;
compiler warnings are zero. Web replay took161.007s. Normal flight/oblique/roam
imagery settled in3.282/5.864/2.146s; fault-network results were4.049/11.288/2.196s.
All six imagery endpoints met1.25px, with zero sampled blanks/missing images.
Both roam views restored8MiB and target terrain precision after oblique pressure.

Normal oblique preparation took19.810s, with11 capacity reductions rather than
the rejected run's347. Compared with the preceding deployed revision, preparation
node peaks fell from989/962 to803/804 for normal/fault replay. Final terrain errors
fell from0.010047/0.010376 to0.007430/0.006511, but still exceeded the0.001860 target.
Fault preparation took25.259s versus the preceding21.574s; this is not uniform
latency improvement. Backpressure paused/resumed29/57 times, and native reclamation
remains frequent. Joint working-set planning, industrial latency and real-provider/
device acceptance remain open; individual software-GL runs are not a guarantee.

Rapid zoom received current imagery after1235ms;24 Wasm heap samples remained
23,265,280 bytes. Core769,193 bytes is advisory. Wasm319,731 bytes and SHA-256
`aacff1a1f4d8bec2a471dac77584a68da04d9f80afe86150c575b2cd0c7f9404` are unchanged.
All test-owned browsers, temporary services and containers have stopped; the
user's local background service is retained.

## Include unfunded imagery in terrain restoration (2026-10-15)

The renderer now quotes current roots and target leaves before restoring the
preferred terrain allowance. Cached/reserved destinations remain owned, missing
destinations and serial input space contribute future demand, and existing unused
imagery grants are counted once. Incomplete or old-camera plans cannot authorize
restoration. Plan completion and actual resource receipts wake the check; reading
the terrain budget has no restoration side effect. This extends the renderer
adapter contract with `terrainRefinementDemand`; in-repository adapters and
fixtures are updated directly. ABI31 / Worker v33 are unchanged.

The old code fails the new unfunded-demand regression. Focused checks also cover
staged-target protection, cancellation, no quote-time allocations, and restoration
when both workloads fit. Final gates pass: CMake16/16, native SDK31/31, desktop
baseline, real Wasm/Worker, source/compressed contracts, full release, Web280/280
and planar26/26, with zero compiler warnings. Evidence:
`viewer_verify_output/imagery_demand_20261015/`.

Web replay took155.793s. Normal flight/oblique/roam imagery settled after
2.665/3.275/3.015s; fault-network results were3.831/7.574/3.468s. All six endpoints
met1.25px, with zero sampled blanks/missing images. Neither oblique replay restored
terrain prematurely; both subsequent roam views restored8MiB and met terrain
precision. The preceding fault-oblique run restored once before reducing again
and took17.034s. These are individual software-GL traces, not a latency guarantee.

Initial oblique preparation remains23.577s (fault21.574s), with terrain-budget
limitations. This change does not solve initial convergence, exact joint demand
planning, or P0–P4 acceptance. Rapid zoom received current imagery after1177ms;
24 Wasm heap samples remained23,330,816 bytes. Core size767,499 bytes is advisory
against512KiB; Wasm319,731 bytes retains SHA-256
`aacff1a1f4d8bec2a471dac77584a68da04d9f80afe86150c575b2cd0c7f9404`.
Memory budgets, precision and deadlines are unchanged. Deployment remains local
on18766, and test-owned automation/temporary services must be stopped.

## Restore terrain precision from reclaimable capacity (2026-10-15)

After oblique pressure, the previous policy kept the reduced terrain allowance
even in a new affordable view because idle cache was counted as unavailable.
Restoration now uses shared admission feasibility, including safe cache victims
and dependent ownership. Actual native trim receipts and completed mesh handoffs
wake this check. Recovery, immutable candidates, partial targets and pending
presentation retain their policy until completion; own refunds do not reopen the
same refused view. Normal production still requires explicit grants.

Focused evidence covers pinned cache, no premature eviction, delayed native
receipts, restoration wakeup and no settled polling. The old implementation fails
the idle-cache regression. Normal and fault-network Web replay additionally
require roam to recover terrain precision after oblique pressure. Default memory,
imagery error and scene deadlines are unchanged; ABI31 / Worker v33 are unchanged.
Evidence: `viewer_verify_output/precision_restore_20261015/`.

Final gates passed: CMake 16/16, native SDK 31/31, desktop baseline, real
Wasm/Worker, source/compressed contracts, complete release, Web 280/280 and
planar 26/26; zero compiler warnings. Both normal and fault-network roam restored
the preferred 8 MiB terrain allowance and met terrain precision after oblique
pressure. All six imagery endpoints met 1.25px; sampled blanks/missing images
were zero. Normal flight/oblique/roam imagery settled in 2.883/5.577/2.323s;
fault-network results were 4.232/17.034/2.206s.

Oblique initial preparation still took 20.093s (fault 25.209s) and terrain remained
budget-limited there. This closes the demonstrated roam restoration defect, not
industrial oblique latency or P0–P4 acceptance. Core size 766,497 bytes is advisory;
Wasm remains 319,731 bytes with the previous SHA-256. Deployment remains local
on port 18766; test-owned browsers, clients and temporary services were stopped.

## Shared height grants and idle reclamation (2026-10-15)

ABI31 / Worker v33 replace the previous native-only boundary with direct/Worker
shared admission. Each root/refinement receives its own pre-production grant;
partial parents price only present outputs. Every ownership receipt includes
actual height payload, and runtime state exposes `terrain.heights` separately.
Idle cache reclamation preserves active dependencies and prepared snapshots.
Refusal discards the cursor before bounded coarsening recovery, and unfunded
recovery parks. Cancellation or platform termination cannot refund live work.

The group contract exposed a real interaction: idle height eviction invalidated
an unchanged mesh target through the global cache revision. Replacement history
now uses selected model/content identity. Geometry-only pressure fixtures first
reconstruct their requested cut and add its measured protected record/height
inputs to the unchanged one-byte-short mesh allowance. Height refusal/recovery
has a separate real direct/Worker contract. No image/coverage limit is relaxed.
The first Web replay then exposed a real cross-owner stall: about43 MiB of live
imagery,15 MiB of heights and three mesh copies filled the88 MiB ledger, while
recovery kept selecting against the old8 MiB mesh allowance. Shared shortfalls
now reduce the CBDAM working cut through `terrain_capacity`; complete display
receipts still control retirement. A new affordable view can restore the preferred
allowance, while own refunds cannot cause same-view oscillation. Default total
memory, precision and30s scene limits remain unchanged.
A subsequent fault-network replay exposed two remaining paths: subtracting from
an unused configured allowance did not force the smaller current cut to coarsen,
and an unfunded imagery group did not report its deficit to terrain selection.
Feedback now starts from the actual selected mesh footprint and includes current
imagery groups after reclamation, excluding funded producers and stale targets.
Recovery does not build speculative child heights. That rule also governs the
replacement preparation, with background refinement paused until admission;
otherwise publication immediately rebuilds the children coarsening just released.
Evidence is under `viewer_verify_output/height_credit_20261015/`.

Validation passed: CMake16/16, native SDK31/31, desktop baseline, real Wasm/Worker,
source/compressed contracts, complete release, Web278/278 and planar26/26; zero
compiler warnings. The152.612s Web replay settled normal flight/oblique/roam imagery
in2.981/3.548/2.190s and fault-network imagery in3.766/7.015/1.712s, all within1.25px
with zero sampled blanks/missing images. Oblique initial preparation still took
21.710s (fault25.276s). Terrain remained budget-limited in oblique and subsequent
roam after its working cut was reduced to about2.5MiB; restoring preferred terrain
precision remains a separate acceptance item. These are offline software-GL
results, not industrial device latency evidence.

Core package765,966 bytes is advisory; Wasm319,731 bytes has SHA-256
`aacff1a1f4d8bec2a471dac77584a68da04d9f80afe86150c575b2cd0c7f9404`.

This closes the height payload bridge, not the entire industrial upgrade.
Metadata/indices, some scratch, strict CPU time slicing, low-budget complete-group
progress and device/provider acceptance remain open. 512 KiB remains advisory;
application deployment stays on the local18766 service.

## Resumable native height production (2026-10-15)

ABI30 adds per-call height credit and build windows, a next-operation quote,
actual ownership readback and explicit terrain-work discard. A pending update
retains its selected camera, cut and dependency cursor. Immutable decoded input
handles survive concurrent record-cache growth; new records enter the next epoch.
Root and refinement output, codec scratch and shared-input copies are admitted
before production. Finite windows scan at most64 dependencies per continuation;
completed heights remain cached. Frame/progress outputs are untouched on pause,
and the original topology changes are reported once on completion. Changing the
operation or LOD budget requires explicit discard. Native capacity refusal drops the
work cursor so coarsening can select a different cut; cached payload stays owned.
It remains distinct from an ordinary work continuation. The 32MiB native pool is unchanged.

Native and actual-Wasm contracts check exact/one-byte-short grants, frozen camera,
array/topology parity against batch production, concurrent record arrival, discard
and manifest reset. Initial test fixture errors are retained: the first attempted
to read a frame after model-only advancement; the arrival case expected details
before root heights existed. The corrected fixtures publish the initial empty
frame and grow the cache with outstanding roots. No image/coverage assertion or
runtime limit was relaxed. The first full release also caught a remaining ABI29
assertion in the raw-Wasm parity fixture; it now checks ABI30. Evidence:
`viewer_verify_output/height_work_20261015/`.
The next release run was deliberately interrupted, with cleanup verified, after
review found that retaining a capacity-refused cursor could block coarsening.
Only ordinary WORK_PENDING now retains the epoch; the final run covers this change.

Quotes use the existing four-child production bound; a partial parent can use a
tighter output bound when shared admission is integrated.

This establishes the native boundary needed by the shared budget. JS and Worker
still use the native batch policy; their height grants, release receipts and
capacity/coarsening scheduling remain the next integration step. Worker wire v32
is unchanged, but old C ABIs are rejected. Indices/metadata, low-budget complete
groups and industrial device/provider acceptance remain open. Package512KiB is
advisory; deployment stays local18766.

Final validation passes CMake16/16, nativeSDK31/31, desktop baseline, real-Wasm/
Worker, source/compressed contracts, full release, Web278/278 and planar26/26,
with zero compiler warnings. The Web replay takes148.871s; normal flight/oblique/
roam image settlement is2.416/8.339/2.329s; fault-network settlement is2.897/17.239/
2.010s. All six image endpoints meet1.25px, with zero sampled blank/missing regions.
Oblique terrain remains budget-limited. Rapid zoom gets current imagery in1110ms,
coarsening from level8 to2. All24 fixed heap samples are22,937,600B. These regressions
exercise the current batch Web path, not the future shared height-budget bridge.
Core758,448B remains advisory; Wasm318,666B has SHA-256
65f516b83c78ad26032b277b57abd5fb3c6af43ddb6f266fdbca38496b8de724.
Test-owned browsers, profiles, containers and services are closed; manual18766
remains running. Physical-device latency and complete P0–P4 acceptance remain open.

## Reuse settled record credit during manifest reset (2026-10-15)

Manifest reload now transfers settled decoded-record ownership into its production
credit, atomically funding only any additional bytes. Native reset frees the old
records before producing the new zero input. This guarantee is specific to reset;
ordinary decode cannot reuse live ownership or another RPC's in-flight credit.
Old data remains charged until the actual receipt. Equal-size completion wakes
queued resets even when the ledger total does not change. Admission refusal,
queued cancellation, native failure and asynchronous termination preserve the
same ownership rules. Default limits, ABI29 and Worker32 are unchanged.

The manifest and imagery adapter are published after successful loading. Worker
reload still retires old scheduling work before the native call; this is not a
rollback transaction for the complete dataset/display. The actual-Wasm regression
stalls on the previous implementation at exact occupied capacity. Direct and
Worker paths now pass repeated full-budget reload and invalid-manifest refusal;
unit coverage also checks growth, concurrent receipt orders and termination.
Evidence: `viewer_verify_output/record_reset_20261015/`.

Reconstructed heights, indices, metadata and scratch still need shared accounting;
low-budget complete-group progress and industrial device/provider acceptance stay
open. Package size remains advisory against 512 KiB. Deployment is local18766 only.

Final gates pass CMake16/16, nativeSDK31/31, desktop baseline, real-Wasm/Worker,
source/compressed contracts, full release, Web278/278 and planar26/26, with zero
compiler warnings. Web replay:151.720s; normal flight/oblique/roam image settlement:
2.662/9.361/2.490s; fault-network settlement:2.914/15.092/2.297s. All six image
endpoints meet1.25px with zero sampled blank/missing regions. Oblique terrain
remains budget-limited. Rapid zoom reaches current imagery in670ms, level8 to2.
All24 fixed heap samples are23,003,136B. Core757,488B is advisory; Wasm317,706B
retains SHA-256 fbf5da3af0a479ba2c951411f82161bce4e1243294de523f226a95e34cbf5186.
These offline software-GL measurements do not establish device latency guarantees.
All test automation was cleaned up; the manual local service remains running.

## Decoded record grants and Worker receipts (2026-10-15)

ABI29/Worker32 add host-funded decoded output and actual record ownership receipts.
Native manifest/submission entry points reject insufficient work credit before
reset/eviction/production. The JS shared ledger funds dimension-derived output,
retains outstanding RPC credit and adopts only actual native residency. Waiting
submissions can be cancelled before posting; issued work stays charged through
completion. Native cache pruning/reset reports release, and idle record reclamation
protects current dependencies and the procedural zero input. The 16 MiB native
record ceiling remains unchanged; it is not reserved wholesale.

Node/platform Worker termination promises now retain mesh/record credit until
they resolve. Pending RPC rejection waits too, preserving caller input ownership
through termination. Browser termination remains synchronous. Older ABI/protocol pairs
are rejected. Callers must await manifest/submission operations under pressure.
Synthetic zero-payload Worker fixtures now declare the mandatory ownership field;
real-Wasm record tests verify delayed shared admission and release receipts.
Mesh-only ownership sums now include independently retained decoded records, and
group-capacity fixtures preserve their intended mesh window after accounting for
that real input. Runtime default capacities, precision and deadlines are unchanged.

Reconstructed heights, indices, metadata and planner scratch are not all connected
to the shared ledger. High-angle latency, low-budget complete-group progress and
real-device/provider acceptance remain open. Evidence belongs under
`viewer_verify_output/record_credit_20261014/`; deployment stays local to port
18766. The 512 KiB package reference remains advisory.

Initial fixture failures are preserved: the delayed-admission test first set the
entire limit below a single root's size (correct permanent refusal), and now holds
real competing credit instead. The one-byte-short group fixture initially treated
an idle detail record as fixed; reclaiming its 16,384 bytes correctly admitted the
complete group. Its capacity now includes only the known nonreclaimable root/zero
input. A synthetic transport test also needed the new credited-message boundary
instead of its former generic-call stub. No assertion was relaxed to accept a
partial result or missing coverage. Logs are `release-fixture-before.log`,
`worker-groups-diagnostic.log` and `release-input-fixture-before.log`; the focused
real-Wasm/Worker contracts pass after those corrections.

Final gates pass CMake 16/16, native SDK 31/31, desktop baseline, real-Wasm/Worker
contracts, source/compressed contracts, release packaging, Web 278/278 and planar
26/26 with zero compiler warnings. The final Web replay took 149.822s. Normal
flight/oblique/roam image settlement was 2.113/8.672/1.967s; fault-network settlement
was 3.065/16.219/3.195s. All six image endpoints meet 1.25px, with zero sampled
blank/missing regions. Oblique terrain remains budget-limited. Across 501 sampled
record-owner reports, resident bytes reached 6,082,592 and issued credit 65,536;
these participate in the independent shared-total check. All 24 fixed Wasm heap
samples were 23,003,136 bytes. Rapid zoom obtained current imagery after 876ms
and coarsened from level 8 to 2. Offline software GL is not device acceptance.

Core package: 757,169 bytes (advisory); Wasm: 317,706 bytes, SHA-256
`fbf5da3af0a479ba2c951411f82161bce4e1243294de523f226a95e34cbf5186`.
Local deployment verifies ABI29, exports, served browser/Worker assets, Wasm and
manifests against this worktree. The cleanup audit preserves the manual service.
Extremely constrained dataset reload still needs safe reuse of credit backing
records which reset will destroy; the current path requests the new zero input
first. This is part of the outstanding low-budget liveness work, not evidence of
global-budget completion.

## Native decoded record ownership (2026-10-14)

Record and reconstructed-height storage now share `core/payload_budget` production
credit. Immutable record owners reserve before decoding in both full/incremental
updates and retain credit through their final reader. The procedural zero-detail
array joins the existing 16 MiB pool; `decoded_record_bytes` includes it, while
downloaded record counts do not. Readback is constant-time. No ABI/Worker layout or
serialized terrain format changes. The height pool remains 32 MiB.

Duplicate submissions fully validate the arithmetic stream without allocating
another decoded array. Malformed bodies still fail. The new C-boundary regression
fails against the previous library. Actual new/delete observations cover
one-byte-short admission, immutable retention, production failure, store teardown,
procedural input, credit moves and overflow rejection. Corrupted fixture validity
is compared with the existing decoder. Existing height peak/COW tests cover the
common credit implementation.

This is not global-budget completion: native pools still need the JS/Worker
preproduction grant and actual release-receipt bridge, plus index/metadata
ownership. Independent query copies retain their own admitted lifecycle.
Low-budget complete-group progress and real-provider/device acceptance remain
open. Evidence: `viewer_verify_output/record_storage_20261014/`. Deployment is local
to port 18766, and the 512 KiB package-size reference remains advisory.

Final validation passes CMake 16/16, native SDK 31/31, desktop baseline, source and
compressed contracts, release packaging, Web 278/278 and planar 26/26 with zero
compiler warnings. The uninstrumented Web replay took 147.889s. Normal
flight/oblique/roam image settlement was 2.247/9.525/2.357s; fault-network settlement
was 2.965/16.142/2.275s. All six imagery endpoints meet 1.25px with no sampled
blank/missing regions. Oblique terrain remains budget-limited. Rapid zoom obtained
latest-view imagery after 1,375ms and coarsened from level 8 to 2. All 24 fixed
Wasm heap samples were 23,134,208 bytes. These offline software-GL results do not
establish industrial latency or real-device acceptance.

Core package: 751,723 bytes (advisory); Wasm: 316,496 bytes, SHA-256
`c250f27b6e69547441cbc13244d34fbeb9033ec4fb748d3dd14f60e735d64c20`.
ABI28/Worker31 remain unchanged. Deployment verification compares served assets
and the release manifest to the active worktree; cleanup checks retain only the
user's local background service.

## Native height storage ownership (2026-10-14)

Reconstructed CBDAM heights now use an explicit payload owner shared by caches
and immutable prepared frames. Root/refinement production acquires credit before
allocating; refinement includes codec matrices, all child outputs and any copies
needed to preserve shared samples. Child transfer changes ownership without
refunding live data. Only the final reader releases a retired block. The native
32 MiB limit includes production scratch, and height-state readback no longer
allocates a cache-deduplication set. Independent queries reuse the same scratch
formulas. There is no C ABI/Worker version or terrain data-format change.

The new C-boundary readback regression fails against the previous implementation.
Actual allocation observation also checks dimensions 2/8/64/256, one-byte-short
admission, shared snapshots, output transfer, copy-credit isolation and cleanup.
This completes a prerequisite of global native accounting, not the JS/Worker
budget bridge, decoded-record/metadata ownership or low-capacity progression.
Evidence: `viewer_verify_output/height_storage_20261014/`. Deployment remains local
to port 18766; the 512 KiB package reference is advisory.

Final gates pass: CMake 16/16, native SDK 30/30, desktop baseline, source and
compressed contracts, full release packaging, Web 278/278 and planar 26/26.
Compiler warnings: zero. The uninstrumented Web replay took 149.892s. Normal
flight/oblique/roam imagery settled in 2.531/8.174/2.416s; fault-network runs took
3.094/14.989/2.444s. All six imagery endpoints meet 1.25px with zero sampled
blank/missing regions. Oblique terrain remains budget-limited. Rapid zoom obtained
latest-view imagery after 854ms and coarsened from level 8 to 2. All 24 fixed Wasm
heap samples were 23,134,208 bytes. Offline software GL does not establish device
latency or completion of the industrial acceptance work.

Core package: 749,249 bytes (advisory); Wasm: 314,022 bytes, SHA-256
`ab8b385fb2f169b454ac59bcb74a750a17c62ff09a2b57be2f61f29fae34d24d`.
ABI28/Worker31 remain unchanged. Local service verification compares the served
browser/Worker bundles, Wasm and release manifest with the current worktree and
checks that test-owned processes have stopped; the manual service remains running.

## Partition planning completion boundary (2026-10-14)

Partition pricing now resumes only through the bounded background resource clock.
It previously recursively pumped Promise completions, starving presentation/timers
when an obsolete task or a retained handoff matched an unrelated empty display
footprint. Queue reconciliation now precedes pricing; current-cut matching requires
a queued UV destination, and invalid candidates borrow no resources. Existing
whole-group admission, old display ownership and cancellation receipts remain.
No API/ABI, default resource limit, precision or timeout is changed.

A deterministic handoff regression fails before the fix and passes afterwards;
the renderer contracts check background progress independently of display/GPU
delivery. Evidence belongs under `viewer_verify_output/stall_boundary_20261014/`.
The test-only non-yielding detector identified the repeated stack and was stopped;
its interrupted run is diagnostic evidence, not a passing release run. Two earlier
diagnostic script syntax/setup failures occurred before SDK creation. Original
failures are retained. Industrial latency, native memory accounting, complete-group
progress under low budgets and device acceptance still require their own work.

Final validation passes CMake 16/16, SDK native 29/29, desktop baseline,
source/compressed contracts, full release packaging, uninstrumented Web 278/278
and planar 26/26, with zero compiler warnings. The initial Web attempt stopped
at a synthetic partition fixture with no declared demand; registering its retained
demand fixes that fixture without relaxing assertions. Its failure is preserved
under `web_initial_fixture`; the final full replay is under `web_final`.

Normal flight/oblique/roam settled in 2.180/9.261/3.010s; the fault-network runs
settled in 3.049/20.989/2.894s. All six imagery endpoints meet 1.25px, with zero
sampled blank/missing regions. Oblique terrain remains budget-limited. Rapid zoom
received latest-view imagery after 1,384ms and coarsened from level 8 to 2. All
24 fixed Wasm heap samples were 22,609,920 bytes. These software-GL/offline results
do not establish real-device latency or eliminate every cause of stutter. Core
size is 746,655 bytes (512 KiB advisory); Wasm remains 311,428 bytes with unchanged
ABI28/Worker31. Deployment is restricted to local background service port 18766.

## Terrain input transport contract (2026-10-14)

Platform request adapters now receive required maximumResponseBytes. Binary
responses are ArrayBuffer or Uint8Array; encoded root/detail limits derive from
manifest patch dimension. Browser receiving enforces actual streamed bytes and a
body deadline; metadata is bounded to 1 MiB. A task promise represents actual
producer completion, including after abort. Shared GET cancellation does not
refund concurrency or input credit before that completion.

The runtime funds one serial rendering input before imagery and holds additional
concurrent credit until transport/ABI exit. Rejected or stale submissions are not
inserted into the encoded cache. Both ABI adapters validate input before copies;
Worker subviews cannot clone an oversized backing buffer. Mini Program transport
is owned by its platform entry. Development callers must implement the new request
contract; no legacy adapter fallback is provided. ABI28/Worker31 are unchanged.

WX/CloudBase callback buffers remain platform allocations outside SDK-enforced
receiving limits. Native decoded/reconstructed pools and valid decode scratch are
not all in the shared ledger. This does not complete global memory accounting,
low-budget complete-group progress, or real-device industrial acceptance. The
512 KiB package reference stays advisory. Verification and local deployment
evidence belong under viewer_verify_output/record_input_20261014/.

Validation: CMake and desktop baseline pass (16 baseline and 29 SDK native
tests), as do source/distribution contracts, reproducible Wasm, planar 26/26,
release packaging and product-site checks, with zero compiler warnings. The
first Web attempt stopped because its independent ownership sum omitted the new
215,088-byte input lane; the checker now includes that workspace. The subsequent
unmodified browser runner hit the previously observed 20s Runtime.evaluate timeout
without a terminal report. A full diagnostic replay with stage logging and CPU
profiling passed all 278 unchanged checks and the standard evidence checker.
This is not a clean aggregate release pass or a fix for the intermittent stall.

In that diagnostic replay, ordinary flight/oblique/roam image settlement was
2.031/8.002/2.528s and fault-network settlement 3.048/16.663/2.144s. All six image
endpoints met 1.25px with zero sampled blanks/missing regions; oblique terrain
remained capacity-limited. All 24 heap samples were 22,544,384 bytes. Profiling and
software GL are not real-device latency acceptance. Original failures, CPU trace,
process observations and cleanup receipts are retained in record_input_20261014.
The intermittent browser/lifecycle stall remains an open industrial-stability
item. Core size is 746,329 bytes (advisory), Wasm 311,428 bytes; ABI28/Worker31 stay
unchanged. Deployment is restricted to the local background service at port 18766.

## Release Surfaces

Terra SDK `0.1.x` publishes two generated archives:

- `terra-sdk-<version>-native.tar.gz`: C++14 static libraries, C ABI library,
  public headers, CMake package metadata, examples, documentation, and licenses.
- `terra-sdk-<version>-miniprogram.tar.gz`: C ABI header, Wasm module,
  Mini Program runtime adapters, package manifest, documentation, and licenses.

The native CMake targets are `Terra::core`, `Terra::codec`, `Terra::frame`,
and `Terra::c_api`. The C ABI is versioned by `TERRA_C_API_VERSION`; callers
must initialize every versioned structure's `struct_size` and `api_version`
where present. Wasm exports the same ABI. JavaScript and Mini Program modules
are CommonJS and require the checked-in loader.

Distribution minification may rename module-local functions, internal constructors
and bindings, and compress module-local top-level code. Internal `Function.name`
and stack-frame spelling are not API contracts. Public property names, the typed
facade classes `TerraViewer`/`TerraViewerError`, and explicit error identities are retained, with unsafe
transforms disabled. The gate runs source contracts against the exact compressed
modules. As of 2026-10-12, 512 KiB (524,288 bytes) is a package-size reference,
not a release limit. Exceeding it produces an advisory; measured size remains
in `release_manifest.json`. Set `TERRA_SDK_MINIPROGRAM_CORE_SIZE_REFERENCE_BYTES`
to adjust the reference. Packaging uses standard Terser compression without a
custom receiver rewrite. Runtime CPU/GPU resource budgets are independent and
remain enforced. Older dated entries below describe the policy at their time.

## Expanded imagery share recovery (2026-10-14)

An idle complete-group refusal now reports its actual shared shortfall. For a
current complete plan, after production and reclamation receipts have finished,
the SDK can retract only the expanded imagery allowance needed to cover that
shortfall, rounded to physical images. Existing safe handover retains displayed
textures until submission; neither the requested error nor the preferred share
is changed. Diagnostics include shared shortage/retraction and `resource-budget`.
This closes a stranded expanded-plan path, not all low-capacity progress cases.
There is no default budget increase, hard 512 KiB gate, ABI change or 49 deployment.

Engineering checks: CMake/desktop baseline, source/compressed contracts, release,
Web 278/278 and planar 26/26 pass, with zero compiler warnings. Ordinary and
fault-network imagery endpoints meet 1.25px; oblique terrain remains limited.
The passing full run did not exercise retraction. A separate offline browser
pressure probe did: two retractions preserved live display ownership and cleared
target misses; after the probe released its competing allocation, imagery reached
1.24751px. This is not target-precision proof under retained extra pressure or
industrial latency acceptance. Original failure and probe results remain under
`viewer_verify_output/terrain_ingress_20261014/`. Core size is 741,707 bytes
(advisory); Wasm is 311,352 bytes. Local service updates use port 18766.

## Terrain record admission precedes decoded allocation (2026-10-14)

Terrain submissions now share the dimension-bounded single-patch decoder with
independent height queries. A nonallocating codec validator checks the envelope
and manifest/request shape before decoded cache admission and decoding. Wrong
root/detail dimensions and second-patch payloads cannot allocate decoded arrays
or evict idle cache entries before rejection. Valid formats and ABI28/Worker31
remain unchanged. Native allocation observation fails on the previous ordering
and passes with wrong dimensions, a 1024x1024 declaration and a dual record;
ordinary terrain input still succeeds afterward.

This does not complete global native accounting: decoded records and reconstructed
heights retain separate 16/32 MiB safety pools, and valid decode scratch/metadata
are not fully credited. Browser body consumption was unbounded at this step and
is addressed by the later input transport change above. Do not
claim this fixes the oblique capacity limit or the preceding intermittent browser
stall. Evidence: `viewer_verify_output/terrain_ingress_20261014/`.

## Fixed instance resource capacities (2026-10-14)

Resource policy is now normalized once at viewer creation. Public
`maximumTerrainMeshBytes` selects the terrain position/unique-UV limit (default
8/16 MiB, maximum 16 MiB); `maximumPartitionBytes` selects partition payload
capacity (default 16/32 MiB). Defaults use the initial 700,000 CSS-pixel threshold.
Terrain capacity must hold the manifest's root coverage; invalid configuration
fails before renderer creation. Geometry cache capacity is twice the terrain
selection limit, while all actual allocations still need shared global credit.

Resize updates resolution, screen error and scheduling without changing the
instance's total or local capacity preferences. Funded imagery-share growth
remains available. This fixes implicit redistribution on resize and gives hosts
explicit terrain/partition controls; it does not increase defaults or promise
precision when the workload exceeds available memory. The prior default oblique
case was selection-capacity limited with publication complete, not waiting for a
replacement receipt. ABI28/Worker31 remain unchanged. Evidence:
`viewer_verify_output/terrain_envelope_20261014/`.

The first formal Web run and a subsequent full CPU-profile diagnostic both
failed with a 20s DevTools `Runtime.evaluate` timeout. The latter last recorded
entry into network flight. Neither produced a terminal scenario report. The isolated network
diagnostic passed, and the complete diagnostic with Debugger enabled passed all
278 checks. These observations do not locate or fix the intermittent stall;
the resource-policy change must not be described as its remedy. All failed-run
and diagnostic automation was closed. The lifecycle/browser stall remains an
open industrial-stability issue.

A further formal run was interrupted by a workstation reboot at 20:31; it is
not a pass. After verifying process cleanup, the unmodified formal release gate
and planar gate pass: 278 Web checks and 26 planar checks. CMake and desktop
baseline also pass with zero compiler warnings. Ordinary flight/oblique/roam
settlement is 2.229/8.310/2.347s, fault-network 3.498/16.894/2.758s. Imagery meets
1.25px in all six with zero sampled blanks/missing images; oblique terrain is
still capacity-limited. Rapid zoom coarsens level 8→2 with current-view usable
imagery after 1,203ms. All 24 heap samples are 23,265,280B. Fault replay exercises
48 transient 503s, 43 successful retries and 503 reordered deliveries, ending
with zero active requests/timers. Test processes, containers and profiles are
closed. Core is 741,340B (724.0KiB, advisory), Wasm is unchanged at 311,654B.
This single formal pass does not rule out the earlier intermittent stall or
complete the industrial P0–P4 objective.

## Scalar triangle-density computation (2026-10-14)

The portable SDK now owns a dedicated triangle-density kernel with scalar
derivative/Jacobian math and iterator-owned scratch. It removes per-face temporary
vector allocations without changing clipping, conservative error, region output
or 64-face cooperative yields. ABI28/Worker31 and the Wasm binary remain unchanged.

The preceding offline oblique profile spent about 8.9s in exact/tight measurement,
with under 2% repeated exact starts for an unchanged mesh/view. A fixed workload
of 24 relief measurements has identical output digests, 23,448 steps and 25,060
regions before/after. Five alternating measured pairs after three warmup pairs
reduce median CPU time from 322ms to 239ms (26%). The vector oracle, random clip
domains, analytic rotated affine case and existing Wasm-growth/surface contracts
pass. This is fixed computational cost evidence, not a complete application
latency guarantee. Evidence: `viewer_verify_output/worker_settlement_20261014/`.

Before/after offline fault-network oblique diagnostics pass with zero sampled
blanks/missing images, 1.2499/1.2478px final imagery error and a terrain-capacity
limitation. Exact/tight measurement CPU is 3.52/5.40s before and 3.29/1.99s after;
preparation is 23.476→22.063s and settlement 15.226→14.520s. Motion and bounded
continuation depend on display timing, so the workloads differ and these are
observations rather than a guaranteed application speedup. Both diagnostic
browsers/processes are closed; the manual background service is retained.

The first complete CMake/baseline/release run passes, including 254 Web checks,
26 planar checks, source/compressed contracts and zero compiler warnings.
Ordinary flight/oblique/roam settlement is 2.759/8.963/2.829s; fault-network
settlement is 3.065/16.571/2.745s. All six meet imagery 1.25px with zero sampled
blanks/missing images; oblique terrain remains capacity-limited. Rapid zoom
coarsens level 8→2 but current-view imagery takes 1,333ms versus the prior 411ms.
This does not support a universal interaction speedup; scheduling, capacity and
actual submission latency remain open. All 24 heap samples are 22,609,920B.
Fault replay records 47 transient 503s, 42 successful retries and 546 reordered
deliveries, ending with no active requests/timers. All test resources are closed.
Core is 740,713B (723.4KiB, advisory); Wasm is 311,654B with unchanged digest.
The complete industrial P0–P4 goal remains unfinished.

## Cooperative mesh production: ABI28 / Worker31 (2026-10-14)

`terra_step_mesh_frame(context, plan_id, maximum_new_bytes, complete)` replaces
the monolithic materialization export. First admission reserves the selected
candidate's entire native output; repeat that credit until completion or discard.
A call scans up to 64 descriptors and generates at most one CBDAM fragment. The
candidate's immutable height snapshot survives model/camera work between calls.
Group/proof changes are rejected after production starts. Only `complete=1`
publishes the new frame and sequence; incomplete work retains old coverage.

Worker production is a persistent task, bounded by 64 steps/4ms per turn. Progress
replies retain reservations and report actual native ownership; the RPC requeues
so other background jobs and receipts can proceed. Direct Wasm shares the task
and cancels it with its frame owner. Synchronous callers drain the same state
machine. Cancellation can leave reusable completed cache arrays; refund only
after observing the native owner. Old ABI/protocol pairs are rejected.

Contracts cover atomic publication, one-fragment progress, frozen credit and
group/proof, memory growth, interleaved model work, cancelled-cache reuse,
background fairness and receipt-owned refunds. A single fragment, admission,
allocation, cache maintenance and final metadata are still synchronous. This
is not a hard 4ms or end-to-end latency guarantee. Evidence:
`viewer_verify_output/mesh_production_20261014/`.

The same fixed offline workload as the prior O3 comparison has identical output
digests after one warmup and three measured runs. Its 90 whole-candidate calls
become 1,919 native steps; measured per-run maxima are 0.197/0.222/0.462ms versus
approximately 15.2ms previously. Median total generation time is 161→162ms:
the benefit is shorter uninterrupted occupancy, not less total computation.
These native-call times exclude Worker queuing, JS borrowing/copying and GPU
uploads; they do not bound maximum-dimension fragments or device performance.

CMake, desktop baseline, the complete SDK release gate and planar verification
pass: 254 Web checks, 26 planar checks and zero compiler warnings. An earlier
focused Wasm run failed because the new fixture omitted its texture declaration;
that setup was corrected and its failed log retained. Ordinary flight/oblique/
roam settlement is 2.309/9.047/2.405s; fault-network settlement is
3.464/16.593/2.179s. All six satisfy imagery 1.25px with zero sampled blanks or
missing images. Oblique terrain remains capacity-limited. Rapid zoom reaches
current-view imagery in 411ms versus the previous 1,507ms, with levels 8→2;
ordinary/fault oblique are slower than the previous 8.582/16.096s, so this does
not establish an application-wide speedup. All 24 heap samples are 22,478,848B.
Fault replay records 48 transient 503s, 46 successful retries and 579 reordered
deliveries; final active requests/timers are zero. Test browsers, temporary
servers, containers and profiles are stopped. Wasm is 311,654B; core is 740,210B
(722.9KiB, advisory). Device/real-provider acceptance remains open.

## Runtime-optimized Wasm distribution (2026-10-14)

The release target compiles and links with `-O3` and the existing LTO. It retains
strict floating-point semantics and portable instructions; ABI27/Worker30,
imports, memory limits, model algorithms and runtime budgets are unchanged.
This supersedes historical `-Oz` release notes below. Package growth remains
visible and advisory rather than driving changes to the terrain/imagery model.

The fixed offline comparison replays terrain capacity recovery, immutable height
snapshots and twelve imagery plans of 16,384 mixed regions. LOD time caps are
disabled in this diagnostic to hold the operation stream constant. After one
warmup pair, three measured pairs alternate build order. All eight runs have
identical output digests and operation counts. Median total native call times
are 600→286ms (121 terrain preparations), 334→179ms (99 model advances),
197→161ms (90 materializations) and 40→20ms (12 imagery plans).
Wasm increases from 215,340 to 311,895B, an additional 94.3KiB.

These totals establish throughput for that fixed workload, not application
settlement, frame rate or cold-network startup. Materialization still reaches
approximately 15ms in the diagnostic; bounded work and device acceptance remain
unfinished. Evidence: `viewer_verify_output/wasm_optimization_20261014/`.

The desktop baseline and full aggregate release gate pass on the first run:
254 Web checks, 26 planar checks, native/source/compressed contracts, reproducible
Wasm, packages and site checks, with zero compiler warnings. Core is 739,727B
(722.4KiB). Ordinary flight/oblique/roam settlement is 2.464/8.582/3.328s;
fault-network settlement is 3.580/16.096/2.063s. All six reach imagery 1.25px
with zero sampled blanks/missing images; oblique terrain remains capacity-limited.
Rapid zoom coarsens level 8→2, but current-view imagery takes 1,507ms versus the
previous 990ms; ordinary roam is also slower. Display-clock-dependent motion and
time-budgeted work differ, so the fixed-workload gain is not an application-wide
latency guarantee. All 24 heap samples are 23,068,672B. Fault replay records
48 transient 503s, 38 successful retries and 519 reordered deliveries, ending
with zero active requests/timers. Test browsers, containers, servers and profiles
are stopped; the manual local service remains running.

## Cooperative imagery input and normalization: ABI27 / Worker30 (2026-10-14)

Imagery input packing is now a persistent Worker task. Each iterator slice
gathers 64 surfaces or writes 256 regions/hull points; the host advances the task
under its existing eight-step/4ms cooperative budget. Resumption refreshes Wasm
views. Admission changes and cancellation close the iterator and free scratch.
Packing references immutable measurement arrays rather than flattening them or
allocating temporary arrays per region. Native normalization/root measurement
also continues under the priority budget, at most 64 regions per credit.

ABI27 makes rebuilding-before-first-cut explicit. Initialization can return no
draws; consumers retain prior demand. Physical source capacity can reject input
after begin, once root errors are known. Old binaries/Worker pairs are rejected.
Tests cover staged cancellation/replacement, invalid-input cleanup, independent
native input ownership, memory growth between slices and exact final cut parity.

Offline profiling found fewer than 2% duplicate exact measurements for identical
mesh/view pairs. It instead identified input initialization outside the work
budget. With the same diagnostic program, maximum native-begin time changes
35.5→9.4ms and maximum input-iterator call 84.5→13.3ms. Oblique preparation changes
27.301→24.470s and settlement18.518→20.511s; both satisfy imagery 1.25px without
sampled blanks/missing images, while terrain stays capacity-limited. Different
motion work/network timing and profiling overhead preclude an end-to-end speedup
claim. Native conversion/validation and terrain operations still contain
synchronous long calls; this is not a hard 4ms or industrial-latency guarantee.
Evidence: `viewer_verify_output/worker_stages_20261014/` (`native/`, `after/`).

Validation: CMake, desktop baseline, native and source/compressed Wasm contracts,
distribution packages and product site checks pass with zero compiler warnings.
The first aggregate release run failed at a 20s DevTools `Runtime.evaluate`
timeout. Its failure remains in `release-final.log`. The same bundle and scenarios
then passed all 254 Web checks with controller-side progress logging and unchanged
timeouts (`web_observed/`); the remaining planar 26 and package gates also pass.
The intermittent timeout is unresolved; this is not a clean first aggregate run.

Ordinary flight/oblique/roam settlement is 2.815/11.664/2.947s; fault-network
settlement is 3.599/21.829/3.112s. All six reach imagery 1.25px with zero sampled
blanks/missing images; both oblique cases retain terrain-budget limitations.
Rapid zoom obtains current-view imagery in 990ms and coarsens level 8→2. All 24
heap samples are 23,396,352B. Fault replay records 50 transient 503s, 46 successful
retries and 614 reordered deliveries, ending with zero active requests/timers.
Core is 643,172B (~628.1KiB); Wasm is 215,340B. The 512KiB reference is advisory.
Network oblique settlement is slower than the prior run, so overall performance
acceptance remains open despite the shorter initialization slices.

## Acquire borrowed views per projection batch (2026-10-14)

Exact terrain projection now refreshes borrowed position/UV views once per
64-triangle synchronous batch, reacquiring them after every cooperative yield.
Face-tree construction keeps its independent synchronous acquisition. No native
loan, geometry payload, SSE bound, budget or scheduling boundary is changed.

The regression fails on the old implementation and passes after this change,
including Wasm memory growth after every measurement yield. Fixed offline data
has 272 refinable meshes: all projection-region hashes match before/after and
each result matches complete recomputation. Position acquisitions fall from
896,041 to18,039 with the same19,930 slices. One local borrowed-mesh run measures
1,170→1,032ms; a copied-array control is1,049→1,048ms. These are observations of
this step, not a statistical or end-to-end navigation performance claim.
Evidence: `viewer_verify_output/measurement_views_20261014/`. Industrial latency,
large replacement groups, live-provider trajectories and device acceptance remain
open; C ABI26 and Worker29 are unchanged.

Baseline,29 native CTests, installed consumers, source/compressed Wasm/Worker
contracts, Web254/254 and planar26/26 pass without compiler warnings. Ordinary
flight/oblique/roam settle in2.999/11.896/2.693s; fault-network cases settle in
3.780/18.192/2.595s, with no sampled blanks/missing imagery. Oblique imagery meets
1.25px but terrain remains capacity-limited. Oblique preparation is14.726/22.792s
versus13.626/20.943s previously; varying motion work and network timing preclude
an overall speedup claim. Rapid zoom obtains usable imagery in952ms and coarsens
8→2. All24 heap samples are23,199,744 bytes. Fault replay finishes47 transient503s,
42 successful retries and610 reordered responses with zero active requests or
timers. Core642,275 bytes is advisory; Wasm remains214,738 bytes.

## Park optional queries after displayed imagery converges (2026-10-14)

A fixed-view visibility sweep now parks when the actual submitted image meets
the current plan's error target. The camera/surface must match, planning must be
complete, and coarse coverage or an active transition prevents parking. Issued
queries still complete and release their GL objects. The cursor, hidden results
and existing evidence remain valid under the original coverage guard; untested
members remain unknown. New private results wait for renewed demand before
publishing, and a stricter/unmet target resumes the same sweep. Retained depth
retires through the existing GPU receipt.

The previous fault-network oblique replay met displayed precision and quality
quiescence at16.986s, but continued whole-scene draws for optional query batches
until23.670s. Its memory snapshot had no retained depth target. A real WebGL
regression fails before this change and passes after it, including six negative
cases that must keep scanning, unchanged pixels and an eight-query bound.
Evidence: `viewer_verify_output/visibility_demand_20261014/`.

The complete baseline, 29 native CTests, installed consumers, Wasm/Worker source
and formal-package contracts, Web254 checks and planar26 checks pass with zero
compiler warnings. Ordinary flight/oblique/roam settlement is3.015/12.590/2.345s;
fault-network settlement is3.516/21.291/3.210s, with no sampled blanks or missing
imagery. Both oblique runs remain terrain-capacity-limited and end at1.2255/
1.2471px. In the fault replay, displayed precision and quality quiescence arrive
at20.991s, leaving0.300s until the whole scenario is stable (including its stable
observation window), versus6.684s in the prior trace. Workload/network timing is
not fixed, so these total times are not a general acceleration claim. The long
model/imagery preparation before precision converges remains unresolved.

Rapid zoom gets usable imagery in799ms and coarsens level8→2. The24 heap samples
plateau at23,134,208 bytes. Fault replay includes51 transient503s,45 successful
retries and610 reorders; active requests/timers and test-owned resources are zero
after cleanup. Core642,260 bytes is advisory against512KiB; Wasm214,738 bytes,
ABI26 and Worker29 are unchanged.

## Complete a partial terrain target before extending it (2026-10-14)

A fixed-view cut with pending boundary groups now continues production without
new topology mutations. This covers initial frame preparation and background
advancement during pricing or handoff. Priority/height work and record requests
continue; topology exhaustion alone parks until production progress. Completion,
a new camera, and explicit capacity-recovery coarsening restore bounded topology
work. The existing upload batches, resource credit and display receipts remain
responsible for actual production and presentation.

The prior oblique replay kept view197 fixed while models234→274 superseded
one to three pending groups. The deterministic regression fails that prior
behavior and verifies draining pending priorities without spinning, preserving
display ownership, and resuming topology on all three release paths. Full runtime
contracts pass. Evidence: `viewer_verify_output/terrain_target_20261014/`.

The first browser replay of that change alone failed flight terrain progress:
one indivisible group required 264 new GPU objects, and UV pricing plus
generation delayed publication beyond the motion. That failed evidence is
retained in `web_partial_only/`; the progress criterion was not relaxed. The
handoff now applies its existing source-UV clipping to new funded meshes too.
Their complete original strip is valid coverage before cell partitions exist.
Resident ancestor partitions still reduce overdraw when available, and deep
cells/WebGL1 retain explicit clipping. Focused renderer contracts verify both
paths, the shared precision bound, complete coverage and resource release.

Final validation passes the CMake baseline, 29 native CTests, installed consumers,
Wasm/Worker source and compressed-package contracts, all254 Web checks and
all26 planar checks with zero compiler warnings. Flight changes geometry3/5
times during ordinary/fault-network motion. Rapid zoom reaches usable imagery
in800ms and coarsens level8→2. The24 heap samples plateau at23,068,672 bytes;
fault replay records51 transient503s,43 successful retries and589 reorders,
with no active requests or timers after disposal.

This is a dependency/correctness increment, not proven oblique acceleration.
Ordinary settlement is2.780/13.499/2.762s for flight/oblique/roam; fault-network
settlement is3.782/23.670/3.277s. The prior oblique values were12.908/17.129s.
Both current oblique runs still report terrain capacity limits and converge
imagery within1.25px. The replay confirms fixed-view groups drain before the
next topology window, but total convergence and software-GL frame rates remain
below industrial requirements. Core size is642,260 bytes (512KiB advisory),
Wasm214,738 bytes, with unchanged ABI26/Worker29. Test-owned resources are closed.

## Continue transient measurement domains (2026-10-14)

Scalar measurement regions now retain only their root UV identity and bounded
subdivision path. Precision refinement rebuilds the requested paths cooperatively
and reuses already exact projective regions. Previously, descendant domains were
absent from the root block list and forced a complete repeat of mesh measurement.
Foreign/unknown provenance and mesh-wide summaries without regions still trigger
complete measurement. Certificates never
retain models, vertex arrays or subdivision face lists in projection history; their
numeric metadata fits the existing per-region quote. C ABI26/Worker29 stay unchanged.

The fixed offline oblique input contains93 affected meshes and1,134 descendant
domains. Final region hashes remain identical to both the prior implementation
and an independent complete recomputation. Position-view reads fall236,257→187,336;
cooperative slices23,809→5,945. A single local measurement observed499→282ms for
this step; it does not establish total interaction latency. The strengthened
identity/precision contract fails against the previous package and passes source.
Evidence: `viewer_verify_output/measurement_domains_20261014/`.

The initial reuse implementation failed oblique preparation: exact facing rejected
every scalar domain in some meshes, but refinement retained their provisional
visible flag. Native demand then omitted those meshes while the consumer kept
waiting for them and retaining obsolete images. Refinement now updates visibility
and the all-scalar UV envelope. A two-triangle deterministic regression fails the
initial implementation; all272 refinable meshes in the fixed input now match full
recomputation for regions and visibility. Failed browser evidence is retained in
`diagnostic/` and `demand_diagnostic/`. An earlier DevTools timeout without a full
report remains in `web_devtools_timeout/`; its cause is not established.

The corrected measurement run completed oblique preparation and settlement but
failed motion mesh progress (`web_motion_checkpoint/`). Native had published
newer complete cuts, while the runtime rejected them because subsequent priority
or height work remained pending. Stale candidate handoff now accepts a newer
published model without that extra barrier. Same-view preparation, first changed
group progress, ownership receipts and cumulative production credit remain
required. The deterministic pending-seven-priorities regression fails the prior
runtime; runtime and renderer suites pass the correction.

Final baseline,29 native SDK tests, installed consumption, Wasm/Worker, source
and compressed contracts, reproducible packaging and the complete release gate
pass without compiler warnings. Web254/254 and planar26/26 pass. Ordinary and
fault-injected flight/oblique/roam have no sampled blanks or missing imagery and
meet the original1.25px target. Oblique motion publishes1/4 mesh changes; its
settlement takes12.908/17.129s, versus12.060/17.827s previously. These mixed
observations do not prove a general latency improvement. Oblique terrain remains
capacity-limited; flight and roam finish without a terrain limitation.

Rapid zoom recovers usable imagery in787ms and coarsens level7→2. All24 repeated
heap samples are22,806,528 bytes. The fault replay exercises41 transient503s,
37 successful retries and534 reordered responses; final requests/timers are0.
Core size is641,885 bytes (512KiB advisory); Wasm is214,738 bytes with unchanged
ABI26/Worker29. Test-owned browsers, profiles, temporary servers, containers and
display are stopped. The user-requested local18766 service remains running.

Industrial latency, large replacement groups, real-source long trajectories,
walking and platform acceptance remain outstanding. Deployment is local18766.

## Select terrain by unique mesh payload (2026-10-14)

The persistent CBDAM controller accepts `maximum_visible_mesh_bytes` in place
of a fragment-count budget. It quotes positions plus unique certified UV layouts
for each local split; visibility, coarsening and capacity exchanges use that same
incremental cost. Root coverage is counted once even when also drawn normally.
Nonregular fragments retain independent UV charges. Displayed meshes and pending
production are still paid separately by the resource ownership/admission system.
C ABI26 and Worker29 are unchanged; the C++ budget field is replaced directly.

At the fixed offline oblique view, the same8/12/16MiB budgets now admit319/482/645
meshes versus195/292/391. Actual position/UV payloads are8,348,340/12,543,960/
16,739,580 bytes. Achieved terrain error decreases in all three cases, but remains
above the original requested threshold; capacity limits still apply. Steps change
from164/190/215 to198/223/189, so this is not a uniform latency claim. The previous
Wasm fails the new regression because it stops at the duplicate-UV estimate; the
new build passes frustum expansion, coarsening-only recovery, display immutability
and resumed refinement. The cost-only browser run failed ordinary oblique motion
progress and is retained in `web_cost_only/`. Completed dirty-priority continuations
now publish their coherent topology before starting another mutation. An independent
one-priority-per-step native regression fails against the previous library and
passes the corrected controller without increasing work budgets. Evidence: `viewer_verify_output/terrain_cost_20261014/`.

Large replacement groups, industrial latency, live-provider continuity, walking
and device acceptance remain open. Deployment is restricted to local18766.

Final baseline,29 native tests, installation consumers, Wasm/Worker, source and
compressed contracts and the full release gate passed. Web254/254 and planar26/26
passed with zero compiler warnings. Ordinary/network trajectories had no sampled
blanks or missing imagery and reached the original1.25px target. Oblique motion
published one changed mesh cut in each replay; ordinary/network oblique settled
in12.060/17.827s. The latter is slower than the prior10.902s, with different moving
worksets; industrial latency is still unresolved. Roam endpoints no longer report
terrain capacity limits. Rapid zoom recovered in489ms, levels8→2. All24 independent
repeated-replay heap samples were23,003,136 bytes.47 injected503s,43 successful
retries and574 reorders left zero requests/timers after destruction. Core641,131
bytes is advisory; Wasm214,738 bytes, C ABI26/Worker29. Local18766 only.

## Transfer and upload immutable shared mesh UV (2026-10-14)

C ABI26 replaces the mesh descriptor with 112-byte `terra_mesh_resource_v3`.
Worker29 carries separate position and UV additions. The host borrows existing
coordinates before admission, copies each missing UV identity once, and keeps it
through every live mesh/query/upload owner. GeometryCache funds positions and UV
under one combined budget. Ordered GPU batches can stage both together while
publication still requires the actual receipt. Rollback, delayed cancellation,
source retirement and context recovery preserve those ownership dependencies.
Old ABI/protocol pairs are rejected; in-repository fixtures and package consumers
use the new contract. No terrain model, imagery SSE or memory limit is relaxed.

Fixed offline oblique cuts retain the same geometry/UV hashes and convergence
steps. Their 195/292/391 meshes now own eight host UV arrays, reducing host payload
by 3,208,920 / 4,873,440 / 6,572,280 bytes. GPU destination quotes share the same
unique costs; they are not measurements of driver memory. The direct/Worker
contracts verify shared array identity and source retirement; the renderer
contract verifies shared GL handles, same-batch publication, failure/cancellation
and context-loss cleanup. Evidence: `viewer_verify_output/shared_mesh_uv_20261014/`.

That UV-sharing increment retained the conservative full-layout selection cost;
the subsequent entry above replaces it. Large replacement groups, industrial
latency, live-provider trajectories, walking and platform acceptance remain open. Deploy only the
local port18766 service; 49 remains the unchanged data upstream.

Final baseline, 29 native SDK tests, install consumers, Wasm/Worker, source and
compressed contracts and the full release gate passed; Web254/254 and planar26/26,
with no compiler warnings. Ordinary and injected-network flight/oblique/roam had
zero sampled blanks/missing regions and met 1.25px imagery precision. Oblique/roam
terrain remain capacity-limited. Network oblique prepared in17.109s and settled in
10.902s at1.247024px. Rapid zoom recovered in1209ms (level8→2), slower than the
previous463ms replay; the moving worksets differ, so these times do not establish
a causal performance gain. All24 heap samples were22,675,456 bytes. Fault injection
recorded47 transient503s,38 successful retries and523 reordered deliveries, with
zero active requests/timers after destruction. Core640,099 bytes is advisory;
Wasm213,706 bytes. Industrial navigation acceptance remains incomplete.

## Separate Fetch header latency from funded body production (2026-10-14)

The bounded diagnostic replay of `66eacd1` measured about 189 ms from request to
complete body, 4 ms decoding, 9 ms from decode to upload and 31 ms for the GPU
receipt. Requests previously held their full input envelope while waiting for
headers, restricting network overlap to about two body reservations. The replay
images contain 4,216 bytes; that fixture size cannot replace the unknown provider's
worst-case body and assembly allowance.

Fetch now uses the existing bounded scheduler slots with funded GPU/UV destinations
and one paid serial continuation workspace. After headers arrive, a cancellable
FIFO acquires the full body/assembly envelope before any stream read. Only actual
capacity changes wake a refused acquisition. The 256px input 2 MiB, pipeline 2.5 MiB
and decoded-overlap 512 KiB limits, network slot count and global ledger stay
unchanged. Content-Length is not trusted as final cost. Local credit waiting
pauses the network timer; headers and body I/O share the original 15s total budget.

Source changes, pause and destruction cancel unread responses. Running readers,
decoders and GPU producers retain their allocations until their actual receipts.
The opaque Image adapter still obtains its input envelope before starting.
`textures.waitingBodies` reports responses awaiting payload credit. The ledger
measures explicit SDK payload ownership, not browser network buffers or driver
residency; those buffers must not be described as covered by the same byte limit.
The existing scheduler bound and cancellation limit pending responses.

A deterministic delayed-header case fails on the previous compressed package:
only two of three network slots start. The new implementation starts all three,
but only two bodies can read after headers arrive; the remaining response waits
and cancels on source replacement. Tests also cover late reader receipts, timer
cleanup, bounded backlog during GPU stalls and non-polling FIFO progress. An
empty-destination admission must still pay for requested workspace growth; its
previous early success path could falsely report funded production.

Evidence is under `viewer_verify_output/imagery_pipeline_20261014/`. This change
removes the inappropriate dependency between header latency and payload credit.
It does not establish industrial latency, live-provider continuity or complete
P0–P4 acceptance.

Final baseline, 29 native SDK checks, install consumers, Wasm/Worker, source and
compressed contracts and the complete release gate passed without compiler
warnings; Web 254/254 and planar 26/26. Ordinary and network flight/oblique/roam had no sampled
blank or missing coverage and met the original 1.25px imagery target. Oblique and
roam terrain remain budget-limited. Weak-network oblique prepared in 17.577s and
settled in 13.491s at 1.247623px. All four grants preceded image readiness; final
ownership was 87,271,380 of 92,274,688 bytes.

The separate diagnostic before/after replays settled in 18.848/13.224s. Both had
2 MiB input and 2.25 MiB pipeline peaks, but different moving terrain worksets. These
aggregate times do not isolate a causal performance gain. The deterministic
contract proves that header latency no longer monopolizes body credit.

Rapid zoom recovered in 546ms, level8→2. All three lap peaks across 24 heap samples
were 27,918,336 bytes. Network replay recorded 45 transient 503s, 41 successful retries
and 550 reordered deliveries; teardown left zero active requests/timers. Query
continuation returned all 3,068,984 bytes. Core 628,589 bytes is advisory; Wasm 209,225,
ABI 25 and Worker v28 are unchanged. Deployment is local 18766 only. Large terrain
groups, industrial latency, live-provider long trajectories, walking and final
platform acceptance remain open.

## Plan funded image targets independently of completed images (2026-10-14)

In the `5dc17ae` weak-network oblique replay, current-view planning completed at
5.711s after motion stopped, but the first adaptive grant waited until 16.311s.
The remaining capacity steps waited for each preceding image cut to finish,
ending at 22.328s. Planning completion and image/display completion were coupled
even though current producers already owned their continuation resources.

`TextureStore.growShare()` now depends on complete current-view planning and
available coarse coverage. Pending requests, missing target images and a pending
GPU submission do not block its additional funded grant. Capacity/source/camera
validation, the application ceiling, terrain preparation priority, shared ledger
and atomic complete-group admission remain enforced. Raising target capacity
changes demand only: it cannot release an in-flight input, publish unfinished
pixels or replace the acknowledged display. Each new capacity still requires a
new current plan before obtaining another grant.

`textures.resourceShare.grantsBeforeImagesReady` counts grants issued while the
previous image target still had unfinished GPU resources. A delayed-fetch
contract keeps a real request and another queued request outstanding while four
successive capacity plans progress. It checks old coverage, query ownership,
duplicate-grant suppression, the hard ceiling, pause and delayed cancellation
receipts. The old implementation fails before the first grant. The browser
oblique regression also requires planning to advance before images finish;
1.25px and the original 30-second deadline remain unchanged.

Evidence is under `viewer_verify_output/imagery_target_progress_20261014/`.
The preserved phase trace identifies the old wait; it does not isolate all CPU,
network or software-GPU costs, nor prove industrial latency from a single run.

Final baseline, 29 native SDK checks, install consumers, Wasm/Worker, source and
compressed contracts, complete release gate, Web254/254 and planar26/26 passed,
with zero compiler warnings. In the final weak-network oblique replay, the first
complete-plan sample and first grant both occurred at 7.100s; all four grants
were observed by 7.627s, each before the preceding target images were ready.
Capacity reached 155 within the same 92,274,688-byte envelope. Settlement still
took 19.091s to reach 1.247847px, with 86,669,238 bytes finally owned. Preparation
took 24.859s. The old 22.328s and new 19.091s samples have different moving terrain
workloads and cannot establish a controlled timing improvement. The deterministic
contract and grant trace establish removal of the image-completion barrier.

Ordinary and network flight/oblique/roam had no sampled blank/missing coverage;
oblique and roam terrain remain budget-limited. Rapid zoom recovered in 444ms,
level8→2. The 24 heap samples had three equal lap peaks of 27,918,336 bytes.
Network replay recorded 48 transient503s, 41 successful retries and 399 reordered
deliveries; destruction left zero active requests/timers. Query continuation
returned all 3,068,984 bytes. Core size is 628,589 bytes (advisory); Wasm209,225,
ABI25/Worker v28 are unchanged. Deployment is local18766 only. Image production,
GPU latency, large terrain-group progress and the remaining P0–P4 work stay open.

## Fund adaptive imagery shares within the global envelope (2026-10-14)

The runtime starts with its existing viewport-based imagery share. Once the
current camera plan is complete and texture capacity
still limits precision, it may reserve another physical replacement group's
worth of bytes. Only a successful reservation raises planning capacity; the
global envelope does not grow. Terrain preparation and an unchanged previous
capacity plan prevent speculative growth. Image/GPU readiness is independent,
as described in the target-planning change above.
An unchanged failed grant waits for actual ledger availability to change.
An entry ceiling or a remainder smaller than one image must not consume a grant
without raising target capacity.

`ViewerCreateOptions.maximumImageryBytes` is an optional positive safe integer
ceiling for the target share; by default it equals `maximumResourceBytes`.
It does not guarantee that many bytes, nor include permission for extra global
memory. Temporary replacement overlap still needs complete-group admission.
Standalone renderers retain their fixed texture policy unless the host explicitly
enables the adapter's `imageryShareMaximumBytes` option.

The `imagery-share` owner holds unused grants. Complete GPU/image/workspace/UV
admission can atomically combine a grant and existing producer surplus. Transfers
preserve the total and do not advertise free capacity. `resourceShare.unusedBytes`
is real owned credit; `grantedBytes` is policy allowance, not another allocation.
Once spent, ownership belongs to the actual destination or producer, and future
replacement groups must still obtain admission.

If global terrain preparation admission fails, unused grants are returned and
the target share falls back to its preference. Already displayed images remain
held through the existing coarse replacement and submission receipts; their
bytes cannot be refunded just because policy changed. Growth stays suspended
until terrain admission succeeds. Camera motion alone does not revoke grants.
Pause and source replacement retire unused grants while active work retains its
own receipt obligations. Resource diagnostics reconcile the unused credit once.

Deterministic cases cover exact-fit and one-byte-short multi-source groups,
hard ceilings, unchanged-refusal wake suppression, pause/source cancellation,
and terrain reclaiming unused image credit before asynchronous pricing. This
does not guarantee that an arbitrarily large CBDAM replacement group or every
view fits. Industrial precision, latency and device acceptance remain separate.
The weak-network flight/oblique/roam regressions now require target precision
within their original 30-second settlement deadline. A capacity-limited endpoint
is still classified in failure evidence, but no longer passes those checks.

Final baseline, 29 native SDK checks, install consumers, Wasm/Worker, source and
compressed contracts, release gate, Web253/253 and planar26/26 passed without
compiler warnings. Weak-network oblique made four successful grants in five
attempts: 5,592,384 extra bytes raised target capacity from 139 to 155, reaching
1.247455px. Its final ownership was 86,716,530 of the unchanged 92,274,688-byte
envelope. Preparation/settlement still took 27.226/22.328s; terrain remains
budget-limited. All three ordinary and all three network trajectories had no
sampled blank or missing coverage. These variable motion workloads do not
establish causal timing improvements or industrial latency acceptance.

Rapid zoom recovered in 369ms, level7→2. The 24 heap samples had three equal lap
peaks of 28,770,304 bytes. Network teardown left zero active requests/timers;
39 of 40 injected 503s retried successfully, the remaining request was cancelled,
and 402 deliveries were reordered. Query continuation returned all 3,068,984
reserved bytes. Core size is 628,534 bytes (advisory), Wasm209,225; ABI25/Worker
v28 are unchanged. Evidence, including the first replay and entry-ceiling
counterexample, is under `viewer_verify_output/imagery_share_20261014/`.
Deployment targets local18766 only. Large terrain-group progress, long-term
cross-pool fairness, real-provider continuity, walking and device acceptance
remain open; the full productization plan is not complete.

## Own terrain continuation credit through pricing (2026-10-14)

Terrain preparation reserves the maximum of its known successor footprint and
the pricing adapter's scratch quote before starting asynchronous work. Completed
UV prices grow this same owned envelope. Pricing borrows its workspace from it;
after the actual completion receipt, final Native/host/GPU/UV admission transfers
the owned credit without releasing it to unrelated producers first. The two
sequential stages are not charged as simultaneous allocations. Resident geometry
is borrowed during pricing. Cancellation refunds unused credit, while active
scratch remains retired and charged until its acknowledgement.

Custom renderer pricing adapters now provide `meshPartitionWorkspaceBytes(rows)`
and consume the loan passed to `createMeshPartitionPlanTask`. The runtime no
longer independently reserves that scratch. Native/Worker ABI, total resource
limit, topology/seam proof and precision thresholds remain unchanged. Diagnostics
record `fundedBytes` and `scratchBytes` for each attempt; `mesh-preparation` joins
the memory reconciliation. A fixed 708-byte test covers 60 bytes of old display
plus a reusable 648-byte pricing/successor envelope, with no double charge.
The 707-byte case starts no producer. Refusal, failure, pause and delayed receipts
retain ownership correctly. The original unfunded-start failure is preserved in
`viewer_verify_output/terrain_preparation_20261014/before.log`.

Unpriced UV remains a lower bound; a larger final group may still be refused.
This protects terrain's already-granted progress during preparation. It does not
establish feasibility for every connected boundary group, adaptive imagery shares
or complete industrial P0–P4 acceptance.

Validation passed baseline, 29 SDK tests, installed consumers, Wasm/Worker,
source/compressed contracts, full release gates, Web250/250 and planar26/26,
with zero compiler warnings. Ordinary flight/oblique/roam had 18 samples each,
6/3/8 mesh changes and no sampled blank/missing coverage. Imagery errors were
1.19425/1.24193/1.14708px; oblique/roam terrain remains budget-limited. Oblique
preparation/settlement was 11.445/6.319s. Weak-network oblique retained its strict
30s timeout and capacity-limited outcome at 1.35223px. Rapid zoom recovered in
884ms, level8 to level2. Variable motion workloads produced mixed timing/quality
changes, not evidence of an overall performance improvement.

The network replay recorded 40 transient503s, 38 successful retries and 390
out-of-order deliveries; remaining failed requests were cancelled. Teardown
left no active requests/timers. The 24 heap samples had equal lap peaks of
28,442,624 bytes; the idle query reserve returned all 3,068,984 bytes. Core size
is 624,680 bytes (advisory), Wasm209,225 bytes, ABI25/Worker v28 unchanged.
Only the local18766 service is updated; full P0–P4 remains incomplete. Evidence:
`viewer_verify_output/terrain_preparation_20261014/`.

## Fund terrain outputs before returning admission (2026-10-14)

Prepared terrain admission now returns one funded transaction instead of a
successful quote followed by a separate reservation. The final cost check and
acquisition of Native/host payload, GPU geometry and CPU/GPU UV destinations run
without an asynchronous yield between them. Other producers cannot consume the
quoted free capacity while the caller is waiting for its admission result.
Real asynchronous reclamation still requires a receipt and a fresh capacity
check. Displayed resources, reused UV destinations and producer-held child
leases keep their existing ownership and release rules.

A deterministic 708-byte fixture fits the complete terrain successor exactly.
The original code fails when an imagery task acquires one byte between pricing
and caller continuation; the updated code funds terrain first and refuses that
competing byte. One-byte shortage, native refunds, local complete-group selection,
resident reuse and cancellation remain checked. Internal renderer/test callers
use `admit()` directly; no compatibility shim or Native/Worker ABI change is
introduced. The initial full release run found two old Wasm test doubles; their
failed log is preserved at
`viewer_verify_output/terrain_admission_20261014/release-before-wasm-contract.log`.

This closes a quote/admission race, not sustained terrain starvation or adaptive
imagery-share allocation. Full industrial P0–P4 acceptance remains incomplete.

Validation passed baseline, 29 SDK tests, installed consumers, Wasm/Worker,
source/compressed contracts, full release gates, Web250/250 and planar26/26,
with zero compiler warnings. Preserve both the original competition failure
and the initial outdated-test-double failure. Ordinary flight/oblique/roam had
18 samples each, 6/2/10 mesh changes and no sampled blank or missing coverage;
imagery reached 0.93515/1.24022/1.14708px. Oblique/roam terrain remains limited.
Oblique preparation/settlement was 11.011/6.795s; weak-network oblique remained
1.46114px with its original strict 30s timeout and capacity-limited outcome.
Rapid zoom recovered in 746ms, level8 to level2. Variable motion workloads do
not establish an overall performance improvement from this change.

The fault replay recorded 39 transient503s, 36 successful retries and 384
out-of-order deliveries; remaining failed requests were cancelled. Active
requests/timers were zero after teardown. The 24 heap samples had equal lap
peaks of 28,704,768 bytes; the query pool returned all 3,068,984 reserved bytes.
Core size is 623,636 bytes (advisory), Wasm209,225 bytes, ABI25/Worker v28
unchanged. Deployment is local18766 only, with no49 server update. Evidence:
`viewer_verify_output/terrain_admission_20261014/`.

## Funded navigation query continuation (2026-10-14)

Enabled globe navigation reserves one reusable default query workspace before
rendering/detail production. Network priority alone previously could not prevent
resident imagery from consuming the space required to begin the query. The quote
uses the same native/input/copy/export accounting as actual jobs: 3,068,984 bytes
at patch dimension64, within the unchanged global total. Serial default queries
borrow the funded credit; exceptional larger requests admit only the extra bytes
and return to the default footprint after completion. Far views/pause retain the
reserve; source replacement/destroy retire it with receipt-owned active loans.
Planar/disabled navigation has no mandatory reservation. Insufficient total
capacity remains an explicit failure, and resource admission does not promise
source precision or data availability.

Tests cover two default queries when displayed images occupy every remaining
byte, no double charging, larger jobs, late input/native receipts, teardown and
source replacement. The original runtime fails the funded-start assertion. A
separate reproduced race allowed an old query's delayed Wasm submission receipt
to populate the replacement source's record cache. Query identity is now checked
after submission before caching the response. Original/refined behavior is one
stale record versus none. Diagnostics distinguish required, funded and unused
progress bytes; active query ownership is a subset, not an extra charge.

This establishes query admission progress. Terrain-group progress and adaptive
steady imagery shares still require their own allocation policy; no full P0–P4
claim is made. Evidence: `viewer_verify_output/query_reserve_20261014/`.

The first Web run stopped at check18 on the obsolete assertion that completion
leaves no height-query lease. Its report shows zero active/queued/input/loan
ownership and the full 3,068,984-byte reserve returned. The updated contract
requires those zeros plus an exact default reserved balance and no resident or
retired query loan; result and camera assertions remain. Preserve the first
failure at `web_before_reserve_contract/failed-report.json`. Precision and
settlement thresholds are unchanged.
The next run stopped at check69: independent memory reconciliation omitted
unused query reserves and differed by exactly 3,068,984 bytes. It now sums active
loans and unused progress credit as disjoint amounts; equality with the ledger
and the global ceiling remain strict. Preserve that report separately at
`web_before_accounting_contract/failed-report.json`.

Final engineering validation passed baseline, 29 SDK tests, installed consumers,
Wasm/Worker, source/compressed contracts, complete release gates, Web250/250 and
planar26/26, with zero compiler warnings. Both early failures remain recorded.
Ordinary flight/oblique/roam had 18/17/18 samples, 5/2/11 mesh changes and no
sampled blank/missing coverage. Imagery reached 0.93515/1.24309/1.14708px, while
oblique/roam terrain remained budget-limited. Oblique preparation/stabilization
was 11.677/7.777s. Weak-network oblique remained at 1.45842px, preserving the
strict 30s precision timeout and capacity-limited classification. Rapid zoom
recovered in 1,315ms (level8→2). These observations are worse than the preceding
run's counterparts, not a texture-performance improvement. The reserve reduces
immediately available space; motion workload/timing are not fixed, so its impact
still needs isolated evaluation alongside terrain/imagery allocation.

Network replay had 39 transient 503s, 37 successful retries and 382 reordered
responses; teardown left no jobs or timers. The idle query pool had its full
3,068,984-byte reserve returned and no active/queued/borrowed job. All three heap
lap peaks were 27,852,800 bytes over 24 samples. Core 623,520 bytes is advisory;
Wasm 209,225 bytes and ABI25/Worker v28 remain unchanged. Deploy only local port18766;
full P0–P4 remains incomplete.

## Transfer owned production credit into complete groups (2026-10-14)

An imagery workspace may retain an idle parallel-input envelope while pending
GPU destinations still exist. Previously the next image/UV group could only
request fresh ledger space, even when that owned surplus could fund the group.
Admission now accepts a reserved credit offer from the same ledger, funds only
the remaining shortfall, and transfers the offer after the entire victim plan
succeeds. Rejected groups neither consume the offer nor partially evict peers.

The cache batch and produced-image adapters use this protocol. Local peak
accounting permits the matching workspace-to-destination transfer, while keeping
the serial input envelope and the active inputs' next decoder lane. Source
retirement still waits for actual input/bitmap/output receipts. Destroying an
empty ledger lease no longer advertises a byte-capacity refund. Reentrant input
refunds during cache eviction are accounted separately from the consumed offer.

Deterministic tests cover a previously refused group at the same 100-byte total,
a one-byte deficit, partial offers, foreign/resident/released credit, concurrent
refunds, real browser-adapter peak accounting, decoder progress and late source
retirement. The first complete-group counterexample fails before the fix.
Defaults, imagery SSE and C ABI25/Worker v28 remain unchanged. This supplies a
funded transfer primitive and its production consumer; it does not yet allocate
larger steady imagery shares or resolve the 139-target oblique limitation.
Evidence is under `viewer_verify_output/funded_transfer_20261014/`.

Engineering validation passed the full baseline, 29 SDK tests, installed
consumers, Wasm/Worker, source and compressed-package contracts, complete release
gates, Web250/250 and planar26/26, with zero compiler warnings. Ordinary motion
had 18/17/18 samples, 5/2/13 mesh changes, and no sampled blank/missing coverage.
Imagery endpoints reached 0.93515/1.24188/1.14708px; oblique and roam still reported
terrain-budget limitations. Oblique preparation/stabilization took 11.911/6.588s.
The weak-network oblique endpoint remained at 1.35229px with 139 targets, retaining
its strict 30s precision timeout and capacity-limited classification. This is not
industrial quality/latency acceptance. Network teardown left no jobs or timers
(39 transient 503s, 35 successful retries, 438 reordered responses). Rapid zoom
recovered in 316ms, level8→2; 24 heap samples had three equal 28,573,696-byte lap
peaks. The core is 621,941 bytes (advisory); Wasm remains 209,225 bytes. Deployment
is local18766 only. Cross-module steady shares, query/terrain progress guarantees
and the remaining productization work are still open.

## Independent managed resource envelope (2026-10-14)

The renderer previously rewrote its caller's ledger limit as the sum of local
caches, during construction, cache changes and display adoption. A regression
with a 128-byte caller limit observed it becoming 768 bytes. The runtime now
owns the total, and the renderer consumes the ledger without changing its limit.
Cache redistribution cannot silently enlarge the shared envelope.

`ViewerCreateOptions.maximumResourceBytes` is a positive safe integer. If omitted,
the initial CSS viewport selects 88 MiB, or 168 MiB above 700,000 pixels. The total
is fixed at viewer creation, including across resizes and record-cache changes.
Insufficient capacity remains visible as limited quality. The standalone WebGL
adapter uses a separate 64 MiB default, or its explicit constructor limit; an
injected ledger and a separate constructor limit are mutually exclusive.

Tests cover caller ownership, local pool growth, display adoption, resize,
retired input receipts, external display survival and invalid limits. Existing
resource-pressure fixtures declare their former initial totals explicitly.
Native/Wasm ABI25, Worker v28, CBDAM, imagery measurement and per-image/UV
admission remain unchanged. This establishes total-budget ownership; adaptive
shares, funded cross-pool grants and default-budget oblique target precision
remain unfinished. Do not treat this increment as the full allocation protocol.

The first full Web run failed its existing oblique motion-progress requirement:
six submissions but zero mesh changes. The background model advanced 223→225,
while an identical 178-mesh candidate spent about 1.5s in display preparation.
The previous replacement guard required a changed group to reach the display
before allowing a newer model to replace this candidate; an identity cut had
no such group. `candidateCanYield` now accepts a complete immutable identity
proof while retaining the acknowledged display. Changed cuts still require one
committed changed group. Generation boundaries, absent display receipts and
stale sequences reject yielding, and eligibility never increments mesh progress.
The deterministic renderer regression fails before this fix. Failure evidence is
retained under `viewer_verify_output/resource_envelope_20261014/web_before_identity_fix/`.

Validation passed baseline, 29 native SDK tests, install consumers, Wasm/Worker,
source and compressed contracts, the complete release gate, Web250/250 and
planar26/26, with zero compiler warnings. The preserved first Web run was
227/230. Final ordinary flight/oblique/roam had 18/17/17 samples, no sampled
blank/missing coverage, and 6/2/12 mesh changes. Oblique preparation/settlement
took 11.010/6.755s, reaching 1.24188px. The weak-network oblique endpoint still
missed 1.25px at 1.39730px and retains its strict timeout plus capacity-limited
classification. Rapid zoom recovered in 551ms (7→2, 0.75206px); 24 heap samples
had three equal lap peaks of 28,770,304 bytes. These observations are not device
FPS or long-run guarantees. Core size is 621,259 bytes (advisory); Wasm remains
209,225 bytes with the previous hash. Test-owned processes and service traffic
have ended; deployment targets local port18766 only. Dynamic resource shares and
the other productization requirements remain open.

## Height-query receipt race and network replay (2026-10-14)

Rendering can populate a requested CBDAM record while independent height I/O is
still pending. Native cache reuse previously made the late response look like
RESOURCE_LIMIT, repeatedly restarting camera ground queries. Exact consumed
kind/level/key receipts now succeed without decoding or changing precision;
unknown inputs return NOT_FOUND and released IDs remain invalid. The bounded
receipt ledger stays in the existing query metadata reserve until release.
C ABI25/Worker v28 layouts, terrain/imagery models and resource budgets remain.

The new keyed offline network replay covers 40–250ms latency, transient 503s,
out-of-order delivery, 4096-byte PNG chunks, actual stream/decode/upload and
teardown cancellation. It uses the verified CBDAM catalogue and three existing
3-second trajectories. It proves SDK request lifecycle behavior, not Internet
bandwidth, provider imagery continuity, long-duration stability or device FPS.

Preserved failures in `viewer_verify_output/network_navigation_20261014/`:
`focused_ready/` reproduces the ground-demand restart; `race-before.log` proves
the direct receipt race. Offline reconstruction at the affected coordinate
peaks at 385,876 bytes under the unchanged 2MiB query limit. `race_fixed/` finishes
ground work but records an oblique imagery target timeout: 139 planned textures
fit the default budget at 1.35639px, above the requested 1.25px. Network lifecycle
acceptance distinguishes this stable capacity limitation from target precision;
the original strict failure remains attached, and the prior strict Web checks
are unchanged. No timeout, SSE or resource limit was increased.

Baseline, 29 SDK tests, installed consumers, Wasm/Worker, source/exact-package
contracts, full release packaging, Web 250/250 and planar Web 26/26 passed with
zero compiler warnings. Core size is 620,899 bytes (advisory); Wasm is 209,225
bytes, with reproducible SHA256
`788669876181152ad9ca47ae0cb53307f4d8e0cced6aaf557d380d47bc0298d6`.

The harness duration now includes the added network stage. A follow-up Web run
stopped on the runner's 20-second Runtime.evaluate timeout without a terminal
DOM (`web_final_clock/`); no SDK cause could be established. One bounded
phase/heap diagnostic with unchanged command/scenario deadlines completed all
250 checks in 176.329 seconds (`clock_diagnostic/`). This does not explain away
the earlier interruption. Its ordinary oblique preparation/settlement took
11.410/6.402s with 1.24132px error. Network flight/oblique/roam had 29/28/29
samples, zero blank/missing samples and 5/5/21 mesh changes. The oblique endpoint
remained capacity-limited at 1.35326px; its strict 30s failure stays in the report.
All 8 terrain and 31 imagery 503 faults recovered, 421 responses were reordered,
and teardown left zero jobs/timers before helper cleanup. No fixture keys were
missing. Rapid zoom recovered in 341ms (8→2, 0.75206px); all three heap-lap peaks
were 28,573,696 bytes. These are software-GL observations, not latency guarantees.
Deploy only to local port18766. Full P0–P4, live-provider continuity, weak-network
long runs, default-budget oblique precision and physical-device acceptance remain
open; the isolated browser-control interruption also remains unexplained.

## Demand-driven measurement domains (2026-10-13)

Persistent 4×4 mesh summaries and initial coverage remain unchanged. Projection
subdivides only clipped/deep blocks above 64 faces, through at most two additional
quadtree levels. Shallow visible children use existing derivative bounds; tight
requests still scan actual faces, while clipped/deep leaves retain projective
regions. This reduces region production, not the required screen accuracy.

`terrain/surface_blocks` builds root and task-local child summaries. Subdivision
yields every 64 faces and reacquires Wasm views on resume. Child metadata never
enters the persistent mesh or wire model; cancellation releases the traversal
under the existing source loan. Precision refinement can recompute the tight
result when child UV identities differ from roots. ABI25/Worker v28, Wasm and
resource admission remain unchanged. Intermediate bounds can be more conservative;
final target error and coverage must still be verified.

Three costly actual meshes produce 609/798/177 regions instead of
2326/2095/2183. Across normal/tight modes, 1502 visible samples with 64 independent
UV directions per point show no underestimated derivative. Final global tight
bounds match the previous values; region representations intentionally differ.
Tests cover refinement, Wasm growth, cancellation and immutable roots; restoring
whole-block region production fails the regression. Final cooperative replay
medians over 15 alternating runs fall from 23.7–31.1ms to 2.6–14.4ms across those
six measurements; this is not an application-wide performance guarantee.
Evidence: `viewer_verify_output/hierarchical_measurement_20261013/`.

The first Web gate failed its oblique terrain-progress assertion because the
old metric observed only whole-frame versions, omitting retained mixed local
submissions. `terrainSelection.submitted` now counts actual display-cut receipts
and immutable mesh-set changes, including partial publication. Queued uploads,
camera/imagery changes and coverage roots cannot fabricate mesh progress.
Navigation evidence v4 consumes cumulative deltas and reports sampled whole-frame
transitions separately; motion must still submit changed terrain and satisfy the
existing endpoint deadlines. Renderer and report regressions cover this distinction.
The failed evidence remains under `web_before_submission_metrics/`.

A later complete run exposed a real 30-second oblique settlement failure: 17
target images remained missing despite completed planning, with 5713 group price
attempts. The failure is preserved in `web_before_refusal_fix/`; an additional
bounded trace did not reproduce its timing. A deterministic two-group regression
did reproduce mutual refusal invalidation when failed probes returned temporary
loans without creating capacity. Refusals now survive that exact restoration
only when no external availability, payload, allocation-count or demand-context
change occurred. Real refunds and changed budgets still wake admission. This
adds neither a retry timer nor a persistent price cache and keeps original
quality, resource and deadline checks. The regression failed before the fix.

Final verification completed on 2026-10-14: baseline, 29 SDK tests, installed
consumers, Wasm/Worker, source/exact-packaged contracts, Web 238/238 and planar
Web 26/26 passed with zero compiler warnings. Core size is 620,507 bytes
(advisory); Wasm remains 208,833 bytes. Flight/oblique/roam retained coverage in
18/18/15 samples, with 6/2/7 actual mesh changes and 0/3/2 partial submissions.
These counts cannot be compared directly with the former whole-frame metric.
Rapid zoom recovered in 536ms, levels 8→2, error 0.75206px. All three heap-replay
lap peaks were 28,770,304 bytes; final managed totals fit the 92,274,688-byte limit.

Oblique preparation/settlement took 12.059/6.632 seconds, final error 1.24137px,
still terrain-budget limited. Cumulative group pricing increased from 117 at
preparation end to 266 at settlement, without the failed run's thousands of
attempts. The previous committed version measured 16.093/7.336 seconds; varying
intermediate models and software GL prevent treating the difference as a device
guarantee. Multi-second settlement remains unfinished product work. Only local
port 18766 is updated; live imagery, weak-network long runs, near-ground walking,
physical-device acceptance and complete P0–P4 remain open.

## Projection input preparation and region compaction (2026-10-13)

Visibility-tree construction acquires borrowed position/index views once per
synchronous block, instead of refreshing the native loan at every coordinate.
Trees retain bounds/face IDs only; measurement still reacquires views after
cooperative yields. `terrain/surface_regions` now owns UV hulls and projective
region compaction, deduplicating shared coordinates before candidate hull sorts.
Density bounds, duplicate-region elimination and the covered-area proof remain;
temporary sets introduce no persistent cache or extra model owner. ABI25/Worker
v28, Wasm, quality targets, resource budgets and scheduling remain unchanged.

Six high-cost actual-input measurements match the prior complete results exactly.
Alternating replay medians improve by about 5–15%; cold position-view reads fall
from 90,704–137,391 to 2,584–4,104. This is local CPU evidence, not an application
or device guarantee. Tests cover holes, duplicate coordinates, different local
densities and Wasm growth during measurement. Reinstating recursive view reads
fails the regression. Profiling found only about 122ms of cross-model repeated
work versus 1.76/1.94s projection CPU in the two final epochs, so this change does
not alter camera/model supersession based on an unsupported reuse hypothesis.

Evidence: `viewer_verify_output/projection_workset_20261013/`.

Baseline, 29 SDK tests, installed consumers, Wasm/Worker, source/exact-packaged
contracts, Web 238/238 and planar Web 26/26 passed with zero compiler warnings.
Core size is 618,609 bytes (advisory); Wasm remains 208,833 bytes. Flight/oblique/
roam retained coverage in 17/17/18 samples with 3/1/10 mesh changes. Rapid zoom
settled in 583ms, level8 to level2 at 0.75206px. All three memory replay lap peaks
were 28,639,232 bytes over 24 samples; final managed payload remained within the
92,274,688-byte budget.

Oblique preparation/settlement took 16.093/7.336s versus 13.727/8.695s previously.
Final error was 1.24352px with terrain-budget limitation. The endpoint improves,
but preparation is slower; this is not a general latency improvement. Final
planning completes around 5.6s, followed by imagery/display handoff. Different
intermediate worksets and software-GL timing remain material limitations. Next
work should evaluate conservative hierarchical error bounds and demand-driven
measurement while preserving ownership, cooperative work and accuracy. Full
P0–P4 and device acceptance remain open. Deploy locally on port18766 only.

## Triangle projection kernel (2026-10-13)

The numerical triangle projection/clipping path now lives in
`sdk/js/terrain/triangle_projection`. It reads borrowed arrays synchronously,
builds only clip vertices before rejection, and allocates intersections only for
crossed planes. Visible faces then compute their derivative inputs. Facing tests
retain the same rounding margin with scalar magnitudes. SSE, clipping semantics,
Worker checkpoints, resource budgets, ABI25/Worker v28 and Wasm remain unchanged;
no vertex cache or additional retained owner is introduced.

Six actual-input and six front-facing/oblique fixture measurements match the old
complete results exactly. Alternating replay medians for the actual inputs fall
from 1.99–5.20ms to 0.42–0.90ms; these have many rejected faces, so the gain cannot
be extrapolated to the complete application. Front-facing cases benefit less,
with some sub-millisecond timings effectively unchanged. Six hundred random
homogeneous triangles and 24,000 barycentric samples check clip coverage and UV
correspondence, including behind-eye vertices. Existing cooperative Wasm growth
and Worker lifetime contracts still apply.

Evidence: `viewer_verify_output/projection_kernel_20261013/`.

Baseline, 29 SDK tests, installed consumers, Wasm/Worker, source/exact-packaged
contracts, Web 238/238 and planar Web 26/26 passed without compiler warnings.
Core size is 618,340 bytes (advisory), with unchanged 208,833-byte Wasm. Each of
flight/oblique/roam retained coverage in 18 samples, with 2/1/9 mesh changes.
Rapid zoom settled in 757ms, level8 to level2 at 0.75206px. All three memory replay
lap peaks were 28,639,232 bytes over 24 samples; final managed payload stayed
within the 92,274,688-byte budget.

Oblique preparation/settlement took 13.727/8.695s versus the previous
14.994/9.319s; final error was 1.24185px and terrain-budget remained limiting.
Planning still took about 6.5s, followed by roughly 2s of imagery handoff. Rapid
zoom was slower than the preceding 285ms run and reached level8 instead of level7.
Different intermediate models, worksets and software-GL scheduling prevent
interpreting either trajectory delta as a general or device-level speedup.
This closes the identified temporary-allocation hot path, not overall latency
or industrial P0–P4 acceptance. Deploy locally on port18766 only.

## Settled-camera projection progress (2026-10-13)

After 160ms without a newer view, an unfinished old-camera projection may yield
to the latest view once. Continuous small input retains useful work; intermittent
input cannot repeatedly cancel the replacement. Major camera changes still
supersede obsolete footprints, and same-view terrain publication does not restart
projection. Diagnostics expose view/model revision, stage, quiet-rebase count and
age including cooperative waits. C ABI25 and Worker v28 remain unchanged.

Conservative frustum interval tests replace eight-corner transforms in hierarchy
traversal. Scalar spectral norms and direct convex-hull inputs reduce allocations
without changing clipping, density/area proofs, yield boundaries or budgets. Six
actual-input measurements match the old results exactly; 15 alternating replays
show 12–17% lower median CPU cost for those inputs only. Deterministic scheduling
checks cover continuous/intermittent input, same-view terrain updates and scale
jumps; disabling quiet adoption fails its counterfactual regression.

Baseline, 29 SDK tests, installed consumers, Wasm/Worker and source/exact-packaged
contracts passed; Web passed 238/238 and planar Web 26/26, with zero compiler
warnings. Core size is 617,752 bytes (advisory); Wasm remains 208,833 bytes.
Flight/oblique/roam retained coverage in 18/17/18 samples with 3/1/9 mesh changes.
Rapid zoom settled in 285ms, level7 to level2 at 0.80678px. All three memory replay
lap peaks were 28,704,768 bytes over 24 samples.

Oblique preparation took 14.994s and endpoint settlement 9.319s at 1.24188px,
still terrain-budget limited, versus the preceding 11.755s settlement. Different
intermediate working sets and software-GL scheduling prevent treating the whole
difference as an isolated speedup or physical-device evidence. Nine seconds is
not industrial responsiveness. Repeated precise measurement and demand planning,
real imagery, weak networks, long trajectories and full P0–P4 acceptance remain
open. Evidence: `viewer_verify_output/imagery_projection_20261013/`; deploy locally
on port18766 only.

## Resident image-group pricing (2026-10-13)

One image replacement group now uses one Worker RPC for all resident mesh costs,
instead of waiting for the main thread between every mesh. The existing batch
iterator retains its 64-operation/4ms slices and yields to terrain/control work.
All immutable group inputs are borrowed before the first yield, so retirement
cannot invalidate a later row. Explicitly missing or prior-generation inputs use
retained host models in one cooperative batch. Cancellation waits for the final
producer receipt; complete-group admission still precedes array/image production.

Worker protocol v28 rejects mismatched hosts. C ABI25, Wasm, SSE targets and
runtime resource budgets are unchanged. Partition diagnostics report priced
groups, meshes and batches. This removes per-mesh communication stalls; it does
not eliminate projection measurement or GPU completion costs. The preceding
software-GL oblique run settled in 11.840s, with terrain work ending around 3s
and mean draw receipts around 99ms; those timings do not isolate one bottleneck
or certify physical-device performance.

Baseline, 29 SDK tests, installed consumers, Wasm/Worker and source/exact-packaged
contracts passed; Web passed 238/238 and planar Web 26/26, with zero compiler
warnings. Core size is 617,427 bytes (advisory); Wasm remains 208,833 bytes.
Flight/oblique/roam retained coverage in 18/18/15 samples with 5/2/7 mesh changes.
Rapid zoom settled in 948ms, level8 to level2 at 0.75206px. All three memory replay
lap peaks were 28,835,840 bytes over 24 samples.

Oblique preparation took 15.960s and endpoint settlement 11.755s at 1.24125px,
still terrain-budget limited. This is close to the previous 11.840s and does not
demonstrate a material settlement improvement. During settlement 153 mesh prices
used 103 batches. After terrain finished around 4.1s, incomplete plans still
changed imagery target counts from 109 to 139 to 160, before reaching a complete
142-target plan around 10.9s. Mean draw receipt wait was 96.4ms in software GL.
Further profiling must separate projection/native planning, demand publication
and GPU waits before changing scheduling again. Full P0–P4 acceptance remains
open. Evidence: `viewer_verify_output/imagery_group_batch_20261013/`; deploy locally
on port18766 only.

## Wide-range depth encoding (2026-10-13)

Far/near ratios above 32768 use logarithmic fragment depth on WebGL2 and on WebGL1
with `EXT_frag_depth` and highp support. Ordinary views retain the original shader
path. Terrain, overlays and conservative visibility queries share one encoding;
homogeneous clipping, projection and LOD measurement stay unchanged. Diagnostics
report the selected mode, recovered near/far and missing capability explicitly.
Program handles are bounded and rebuilt on context recovery. ABI25/Worker v27
and Wasm inputs remain unchanged.

Real WebGL1/2 fixtures distinguish surfaces separated by 0.01/0.1/1m at distances
of 1/10/100km; ordinary depth fails all three cases, while logarithmic depth
preserves ordering in both draw orders. Large triangles, near clipping, overlays
and WebGL2 visibility queries are checked too. This is a depth-buffer test, not
terrain-data accuracy, surveyed height or physical-device performance acceptance.
Writing fragment depth may disable early rejection; the full P0–P4 gates remain.
Evidence: `viewer_verify_output/depth_encoding_20261013/`.

Final baseline, 29 SDK tests, installed consumers, Wasm/Worker, source/exact
packaged contracts, Web 238/238 and planar Web 26/26 passed without compiler
warnings. The 6m walk produced 98 display submissions and 75 state samples,
with logarithmic depth active at near 0.1m/far 984,919.47m and clearance maintained.
The synthetic walking image is basic drawing evidence, not real imagery acceptance.

Flight/oblique/roam each retained coverage in 18 samples (3/2/6 mesh changes).
Rapid zoom settled in 582ms, level8 to level2, 0.75206px. Oblique preparation still
took 14.494s and endpoint settlement 11.840s with terrain-budget limitation. Render
CPU P95 was 10.6/23.2/7.1ms in software GL; this neither isolates logarithmic GPU
cost nor certifies device 30FPS. Memory replay peaks were 28,442,624 bytes per lap.
Core size is 614,975 bytes (advisory), with unchanged 208,833-byte Wasm. Remaining
P0–P4 requirements, real imagery walking and device performance stay open.

References: [Khronos EXT_frag_depth](https://registry.khronos.org/webgl/extensions/EXT_frag_depth/),
[GLSL ES1 precision](https://registry.khronos.org/OpenGL/specs/es/2.0/GLSL_ES_Specification_1.00.pdf),
[Cesium's depth-buffer tradeoffs](https://cesium.com/blog/2018/05/24/logarithmic-depth/).

## Fixed eye and sampled walking (2026-10-13)

C ABI25 / Worker v27 adds explicit eye poses alongside orbit cameras, replacing
the camera type/size export with `terra_camera_v3`. The view schema
`terra.eye-view.v1` uses actual eye position, heading and horizon-relative pitch.
Turning keeps position fixed. Native and immediate JS snapshots share the pose
and 0.1m near plane. Public TypeScript views are a discriminated orbit/eye union.

`camera.walkBy` follows sampled CBDAM terrain over a bounded metre displacement,
including descent. Missing terrain parks movement; old query cleanup completes
before replacement work, and wait time never becomes a catch-up jump. The demo
offers ground entry, a 5m walk, stop and exit. Source precision remains explicit.
This is not swept collision or complete near-depth/physical-device acceptance;
those and the remaining P0–P4 work are still outstanding.

Release verification also exposed starvation in the existing orbit roam: camera
revisions repeatedly superseded admitted geometry before any changed region was
displayed. Supersession now requires a submitted changed boundary group (or the
complete candidate). Unchanged groups and pending uploads do not qualify. Forced
cleanup remains available, and background topology keeps its existing cumulative
credit. Deterministic moving-camera and GPU tests exercise the boundary; removing
the guard fails the regression. The original failed trajectory is retained in
`viewer_verify_output/eye_walk_20261013/web_before_candidate_progress`.

Final validation passed baseline, 29 SDK tests, installed consumers, Wasm/Worker,
source/exact packaged contracts, Web 236/236 and planar Web 26/26 without compiler
warnings. The 6m walk produced 98 display submissions and 76 state samples with
clearance maintained; source spacing remained limited at 152.8708m and vertical
accuracy unknown. The atmosphere-disabled 640×360 synthetic green image proves
basic terrain drawing only. ABI migration failures (parity constant and native C
example) remain in the evidence folder; the final C consumer exercises eye pose.

Flight/oblique/roam each retained coverage in 18 samples, with 3/2/13 mesh changes.
Rapid zoom settled in 495ms, level8 to level2, 0.91463px. Oblique preparation still
took 15.844s and endpoint settlement 11.157s with terrain-budget limitation; this
is not industrial smoothness acceptance. Each memory replay lap peaked at
27,918,336 Wasm bytes. Core size is 612,920 bytes (advisory), Wasm 208,833 bytes.

## Eye/front demand and orbit clearance (2026-10-13)

Globe runtimes now automatically query the actual eye and projected front point
below 20km absolute eye altitude. `terrainNavigation` controls activation and
spacing; `camera.getTerrainState()` reports independent source precision and
limitations, while `retryTerrain()` explicitly retries parked failures. Queries
share existing CBDAM reconstruction, region reuse, GET transport and resource
admission. One automatic owner survives nearby movement; jumps/pause/recovery
cancel it and wait for cleanup. Late point values cannot constrain a new location.

Clearance raises target elevation while preserving orbit range and orientation.
It uses the higher available CBDAM query/rendered surface; missing terrain remains
unknown, with only a provisional reference-sphere floor. The front sample is
prefetch, not swept collision. Unknown vertical accuracy remains null. First-person
walking, near-depth precision and full P0–P4 acceptance remain outstanding.

Validation: baseline, Native installed consumers, source/exact packaged contracts,
Wasm/Worker, Web 230/230 and planar Web 26/26 passed without compiler warnings. At 89.5° tilt and
1m orbit range, independent CBDAM height constrained the eye to approximately 2m
above the model without changing range. Eye/front data remained limited at
152.8708m source spacing. The first run caught an asynchronous query/constraint
window; current demand state and `appliedDemandRevision` now distinguish receipt
from camera application. Failure evidence is retained under
`viewer_verify_output/ground_demands_20261013/web_before_constraint_receipt`.

Flight/oblique/roam retained coverage in 18/17/18 samples. Rapid zoom settled in
683ms (displayed level6 to level2, 0.75206px); oblique settlement still took
11.732s and reported terrain-budget limitation. These are engineering regression
results, not industrial frame-rate or walking acceptance. The core is 603,478
bytes; Wasm remains 208,310 bytes with the same ABI24/Worker v26. 512KiB is advisory.

## Reusable point-query regions (2026-10-13)

C ABI24 / Worker v26 retains the completed CBDAM target fragment and transfers it
under receiver admission into a reclaimable height-region cache (32 regions /
2 MiB, also charged to the shared resource ledger). Nearby `queryTerrain` calls
return `cacheHit: true` without Native reconstruction or GETs. The exact triangle,
cylinder face, geometric precision and caller level ceiling govern reuse; source
precision remains separate and limitations are recomputed for each request.

Cancellation during transfer holds credit through its receipt. Dataset/origin
replacement and destroy clear regions; global pressure can evict them. A failed
query cannot cache a source-precision limitation. `sampleTerrain` remains the
resident Native API. This increment prepares continuous eye/front demands; actual
walking, clearance replacement and the full P0–P4 gates remain incomplete.

A bounded real-data probe sampled 101 points over approximately 50m entirely
from one reconstructed region (zero new Native queries / GETs). P95 sampling was
0.01963ms; five independent reconstructions agreed within 1e-8m and had identical
source precision. Beijing still reports level23/dataLevel21 and 152.8708m spacing,
so a 100m requirement remains limited. These measurements are not walking-camera
or vertical-accuracy acceptance. Earlier Web evidence caught the new cache missing
from its legacy component sum (9,604 bytes); independent producer/cache diagnostics
were added without changing total-ownership or budget assertions. Failed evidence
is retained under `web_accounting_missing_capture`.

Final validation passes baseline, 29 SDK tests, installed consumers,
ASan/UBSan/LSan, source/exact distributed contracts, Web 227/227 and planar Web
26/26, with no compiler warnings. Wasm is 208,310 bytes, SHA-256
`f04c9d721df8ad4f5dc993ef42a1af86d6da0ffe387298c3d8199d90e24b813a`;
core is 596,895 bytes (512 KiB remains advisory).

Flight/oblique/roam each have 18 motion samples without blank/missing imagery.
Rapid zoom settles in 495ms, displayed level 6 to 2, error 1.15528px; context
restoration keeps the same framebuffer hash. Oblique preparation/settlement still
take 12.261s/11.953s and report terrain-budget limitation. Heap lap peaks are
28,573,696 bytes across 24 samples. These are unchanged acceptance thresholds,
not a controlled rendering speed comparison. The later destroy-path audit keeps
in-flight region reservations until their actual receipt; both Abort and destroy
reject late publication. Final distributed contracts and full Web include this
change. Evidence: `viewer_verify_output/height_regions_20261013/`.

## Independent point height queries (2026-10-13)

C ABI23 / Worker v25 adds the owned `height_session` API and public
`viewer.queryTerrain([u, v], {sampleSpacingMeters, maximumLevel, maximumBytes,
timeoutMs, signal})`. It requests complete CBDAM dependencies outside the visible
cut, sharing terrain transport/cache and resource admission. The native package
installs `<terra/frame/height_session.hpp>`. Old ABI/Worker pairs are rejected.

Confirmed absent details use zero residual with inherited data precision, matching
the existing renderer; mixed descendants can still load real records. Results
separate geometric level from source data level and return actual horizontal
spacing, explicit limitations and unknown vertical accuracy. Cancelling waits for
owned producers and Native release, and cannot cancel a shared display download.
`sampleTerrain` still reads only resident heights. Walking/navigation acceptance
and the remaining P0–P4 industrial gates are not completed by this increment.

Validation passed: baseline 16 tests, SDK 29 tests, installed Native consumer,
ASan/UBSan/LSan, source/exact compressed contracts, Wasm/real Worker parity, Web
226/226 and planar Web 26/26. Compiler warnings are zero. Wasm is 207,462 bytes,
SHA-256 `e65a226bf423944e9a6deb177853d6e40bf684e91cdeb00f4a4b93f7dce18662`;
core size is 591,406 bytes, an advisory above the 512 KiB reference.

The bounded real-service probe queried Beijing 116.5623/40.74863 without any
camera or viewport: 1.263s/134 GETs, height 508.4858m, geometric level 23/source
level 21, spacing 152.8708m. A 100m requirement correctly remains limited by
absent detail. The repeat is 259ms with zero GETs and identical height/precision.
San Francisco is likewise explicitly limited. These are decoded source results,
not surveyed elevation validation. All query credits and producers return to zero.
The earlier coarse-stop experiment and revised evidence are both retained.

Existing flight/oblique/roam captures have 18 samples each with no blank/missing
images. Rapid zoom settles in 937ms, displayed level 8 to 2, error 0.75206px;
context restoration preserves pixels. Oblique preparation still needs 14.677s,
settlement 12.431s, with terrain budget limitations. These runs are regression
evidence, not a controlled performance improvement or industrial frame-rate proof.
The 24 heap samples have equal lap peaks of 28,770,304 bytes. Evidence is under
`viewer_verify_output/height_session_20261013/`; deployment remains local 18766.

## Native independent height dependency planning (2026-10-13)

The Native package adds `<terra/frame/height_demand.hpp>` in `Terra::frame`.
Its resumable planner takes a location and horizontal sample spacing, and emits
the complete CBDAM parent graph without camera, render, network or height-cache
mutation. Source availability and vertical accuracy are not established by a
ready plan. The installed-consumer gate calls this API; full-hierarchy parity
tests cover planar/globe boundaries, interrupted work and capacity rejection.
Worker v24/C ABI22 and facade methods are unchanged: `sampleTerrain` still reads
resident data. Independent fetching and walking navigation are future work.

Baseline, 29 SDK tests, installed consumption, ASan/UBSan/LSan and the complete
release gate pass. Web is 225/225 and planar Web 26/26; compiler warnings are zero.
Wasm is 192,794 bytes and the core package 564,999 bytes (size advisory only).
Oblique preparation still takes 16.477s with terrain capacity limitations; this
planning primitive does not establish industrial timing or walking acceptance.

## Resident UV index reuse in terrain handoffs (2026-10-13)

Unchanged displayed meshes retain the same frozen imagery cut while borrowing
the nearest resident source-UV parent indices, or their original strip. Existing
WebGL2 centroid/highp clipping draws the requested cell without new UV arrays.
The full immutable UV hull proves coverage; old camera-cropped cells do not.
New meshes, WebGL1 and deep cells still price/fund geometric clipping. Parent
buffers remain owned through the handoff and displayed descendants; surface
queries record the actual clipped domain. Budgets and image quality are unchanged.

Full Web passes 225/225, including the unchanged oblique terrain-progress gate.
Flight/oblique/roam have 4/1/8 publications and 3/1/7 mesh changes; all 18 samples
per scenario have no blank/missing images. Endpoints settle at 2.933s/0.93515px,
12.109s/1.24318px and 1.947s/1.14708px. Oblique preparation takes 15.493s and
terrain capacity remains limited. Rapid zoom settles in 743ms at 0.75206px,
level 6 to 2, and context restoration preserves the framebuffer hash.

At oblique movement 1.801s, a 175-mesh candidate selects 4 of 9 groups with
128,700 new GPU bytes. Its 156 unchanged meshes reuse 184 source-UV cells;
no UV pricing or queued/uploading partitions remain. Prepared/presented view 157
still trails desired 199. Camera-to-submit P95 is 175.0/113.1/50.3ms on software
GL; render CPU P95 is 12.8/21.5/2.2ms. These runs have different working sets and
are not a controlled speed comparison or proof of 30FPS/two-frame device input.
Borrowing can draw extra triangles until dedicated child indices replace it.

Contracts cover full coverage, new-mesh admission, WebGL1/deep-cell fallback,
borrowed ownership and teardown; disabling reuse fails the isolated test. A real
fixture uses 18 borrowed cells plus one source-strip cell with identical pixels
and detailed ground height, rather than coarse-root height. Initial fixture
failures (missing display state, leftover parent indices, wrong source matrix
offset) are retained; input corrections leave quality/pixel assertions intact.
Desktop/services/Native/Wasm, source/distributed contracts and planar Web 26/26
pass with no compiler warnings. Core is 564,940 bytes (advisory), Wasm 192,735 bytes with SHA-256
`7e3e12935a989a5cbd3e0f1b4cf18a26cd3c32b392ecfa251134d7aa38ed4775`;
C ABI22/Worker v24 are unchanged.

Oblique shared residency is 90,916,962/92,274,688 bytes, peak 92,274,291; Native
height 26,580,840 bytes is separate. All 447 unique terrain keys have captures,
33 are absent. All 24 heap samples complete with 27,918,336-byte lap peaks.
Evidence: `viewer_verify_output/mesh_uv_sources_20261013/`. Automated Web success
does not complete P0–P4, independent height/navigation or device acceptance.
Application deployment remains local 18766 only.

## Terrain production windows and coverage completion (2026-10-13)

Large textured candidates request Native boundary proof before full-cut UV
pricing. Complete groups that fit the existing upload byte/object window are
preferred, coarsening first; an indivisible oversized group runs alone only when
none fit. The exact mixed cut still funds all Native/host/GPU and UV destinations.
Failed local trials restore the full Native target before pricing it. This is a
geometry-work lower bound, not a whole-publication time bound.

The last geometry upload now wakes display when the same frame can leave its
temporary coarse cover. Background work compares draw sets and coverage mode,
without publishing itself or repeatedly waking an unchanged target. The old
frame-identity-only check could remain idle forever despite ready geometry and
images. Source tests and its isolated counterexample verify this transition.
Native direct/Worker tests validate selected boundaries, fixed-target reuse and
indivisible seams. Byte/object windows, full fallback and ownership are covered.

Browser readback now samples readiness and pixels synchronously at the actual
submission. The original 10s timeout, pixel hash and quality criteria remain;
this fixes a test race where a new fade could start after the prior stable check.
Earlier failures are retained in the evidence directory. Final rapid zoom passes
the unchanged 4s gate in 679ms, displaying level 8 to 2 at 0.80144px. Context
restoration has exactly matching framebuffer hashes.

Desktop/services/Native/Wasm, source/distributed contracts and planar Web 26/26
pass with zero compiler warnings. Core size is 563,192 bytes (advisory), Wasm stays 192,735 bytes
with SHA-256 `7e3e12935a989a5cbd3e0f1b4cf18a26cd3c32b392ecfa251134d7aa38ed4775`;
C ABI22/Worker v24 are unchanged. Full Web remains failed at 220/223: oblique
movement has two full updates, one publication and no mesh change. Flight/roam
publish 3/5 times with 2/4 mesh changes. Their endpoint times/errors are
2.850s/0.93515px and 2.556s/1.14708px. Oblique prepares in 15.678s and settles
in 11.361s at 1.24113px. All 18/17/18 movement samples have no blank/missing
images. Different working sets prevent single-variable performance claims.

At oblique motion 1.809s, 8 of 10 boundary groups were selected with 171,600 new
GPU geometry bytes, but 68 meshes still needed UV prices (67 already resident)
and 47 cells waited, oldest 1.483s. Unchanged-mesh imagery prerequisites still
delay local terrain publication. Shared endpoint ownership is 90,887,450 of
92,274,688 bytes (peak 92,273,474); Native height 26,546,520 bytes is separate.
All 433 unique terrain keys have captures; 436 requests include 34 absences.
The 24 heap samples peak at 28,770,304 bytes in each lap. Evidence:
`viewer_verify_output/terrain_windows_20261013/`. Overall release and P0–P4 remain
incomplete; local 18766 remains the only application deployment target.

## Steady imagery capacity and funded replacement peaks (2026-10-13)

Final image targets now fit the original steady byte budget, including fallback
and one serial workspace. Complete replacement groups may borrow a bounded peak
(default four source images) from the existing shared ledger. All groups share
that one ceiling; the aggregate limit stays unchanged. Destination images, input
workspace and prepared UV outputs still require joint admission before I/O. Old
display holds survive through their receipt; idle excess returns to the steady
budget. Explicit entry limits apply to the peak. This changes conservative pool
allocation, not double charging, and does not prove arbitrary scene feasibility.

Contracts cover atomic one-byte-short refusal, UV credit, worst-case serial
inputs, non-additive group borrowing and post-receipt trimming. Both old-planning
and old-admission counterexamples fail. The initial browser fixture still asserted
the old local hard limit and threw inside successful reserve, orphaning the test's
returned handle. That failure is retained under `web_initial`; the corrected
observer checks steady/peak/shared limits outside allocation and still requires
zero ownership after destruction. Real PNG production peaks at 3,322,197 bytes
against a 4,194,292-byte ceiling and returns to 1,747,620 GPU bytes with no debt.

Desktop/services/Native/Wasm, source/distributed contracts and planar Web 26/26
pass, with zero compiler warnings. Core size is 561,329 bytes (advisory); Wasm
remains 192,735 bytes, SHA-256
`7e3e12935a989a5cbd3e0f1b4cf18a26cd3c32b392ecfa251134d7aa38ed4775`.
C ABI22/Worker v24 are unchanged. Full Web remains failed at 220/223: oblique
motion has two full updates, one publication and zero mesh changes. Its endpoint
now settles in 11.246s at 1.24182px, with 140 selected images and capacity 141
(previously 137); texture limitation clears, terrain limitation remains. Flight
settles in 2.716s at 1.19425px and roam in 2.095s at 1.14708px. Each scenario has
18 motion samples without blank/missing images; flight/roam each publish four
times with three mesh changes. Different intermediate working sets prevent
single-variable timing comparisons or an industrial continuity claim.

Oblique endpoint shared ownership is 90,918,414/92,274,688 bytes, peak 92,274,310;
Native height 26,392,080 bytes is separate. Borrowed image peak is zero at rest.
At 1.807s of movement, a 197-mesh candidate still prices UV and 207 cells remain
queued (oldest 0.916s). Boundary-proven local publication remains necessary.
All 405 unique terrain keys have captures; 407 requests include 34 absence
responses. Both measured heap laps peak at 27,328,512 bytes over 24 samples.
Evidence: `viewer_verify_output/imagery_peak_20261013/`. Deployment remains local
18766 only. Overall release and P0–P4 are not complete.

## Partition production and upload pipeline (2026-10-13)

CPU partition work can prepare the next bounded upload window while earlier
ready output or a GPU receipt waits. Existing upload byte/object limits, group
workspace and exact CPU/GPU reservations constrain this lookahead. Independent
ready mesh jobs share an upload submission, subject to the shared deadline and
stage fairness. Inputs remain owned until their own completion; failed uploads
retain retry credit. Complete world/mesh footprints still gate publication.
No memory pool or submitted GPU queue is enlarged. C ABI22/Worker v24 are unchanged.

Contracts exercise independent byte/object limits, delayed receipts, separate
jobs sharing a submission, unfunded-work rejection, retry and teardown. Restoring
either old serial barrier fails its isolated counterexample. Desktop, service,
Native/Wasm, source/distributed contracts and planar Web (26/26) pass, with zero
compiler warnings. Core size is 561,014 bytes (advisory); Wasm is still 192,735
bytes with SHA-256 `7e3e12935a989a5cbd3e0f1b4cf18a26cd3c32b392ecfa251134d7aa38ed4775`.

Full Web still fails 218/220 at oblique imagery-target settlement. Flight settles
in 3.166s at 1.19425px; roam in 3.614s at 1.14708px. Oblique prepares in 16.161s
at 1.21660px, then times out at 30.011s with planned/displayed error 1.26249px.
All 137 target images are ready and work is idle; terrain/texture limits remain.
Each scenario has 18 movement samples without blank/missing imagery. Flight has
4 publications/3 mesh changes, roam 2/1, oblique 0/0. Different intermediate cuts
prevent causal timing comparisons and do not prove industrial continuity.

The observed upload high-water is six jobs per pass and 102,864 bytes. At oblique
movement 1.808s, an admitted 195-mesh candidate still waits for 155 queued cells
(oldest 1.080s) and three ready jobs. Prepared view 125 trails desired 198;
presented view remains 92. Whole-candidate atomic handoff and joint allocation
still need work; memory feasibility alone cannot guarantee publication latency.
Endpoint shared ownership is 83,508,974/92,274,688 bytes, with Native height
26,306,280 bytes accounted separately. All 393 unique terrain requests have
captures, including 32 absence responses. The 24 fixed heap samples complete;
each lap peaks at 27,983,872 bytes. Evidence:
`viewer_verify_output/partition_pipeline_20261013/`. Local 18766 is the sole
deployment target. Overall release and P0–P4 remain incomplete.

## Bounded terrain UV batches, Worker v24 (2026-10-13)

Terrain cost preparation sends one ordered batch of missing mesh/cell prices.
The portable task applies a shared 64-step/4ms slice across children and owns only
the current row's model or Native scratch. Worker scheduling resumes it without
a host request per mesh. Completed scalar costs stream to admission; a failed
lower-bound check stops work and waits for cancellation acknowledgement before
refund/retry. Known costs survive retries and local-group selection. Scratch is
credited once at the largest row's size. Callback failure also awaits cleanup.
Resident models retain their cost cache; missing models use Native sampling.
The replaced single-mesh preparation RPC is removed. C ABI22 is unchanged.

Contracts cover bounded nested work, one active input, exact resident/sampled
costs, cancellation/retirement, callback failure, stale/duplicate membership,
insufficient scratch, index bootstrap and real-Wasm batch ordering. Desktop,
service, Native/Wasm, source/distributed contracts and planar Web (26/26) pass;
compiler warnings are zero. Core size is 560,165 bytes (advisory); Wasm remains
192,735 bytes with SHA-256
`7e3e12935a989a5cbd3e0f1b4cf18a26cd3c32b392ecfa251134d7aa38ed4775`.

Full Web still fails 218/220: `navigation_oblique_complete` and the enclosing
`harness_complete`. Flight settles in 3.199s at 0.93515px and roam in 2.194s at
1.14708px. Oblique prepares in 16.893s at 1.21660px, then fails settlement after
30.006s at 1.26751px against the unchanged 1.25px target. All 137 selected images
are ready and work is idle; terrain/texture capacity still limits quality.
The 18/15/17 flight/roam/oblique movement samples have no blank/missing imagery,
but oblique has one publication and zero mesh changes. This is not industrial
navigation acceptance, and differing cuts prevent causal timing comparisons.

At oblique movement 1.804s, candidate 67 has admitted 192 meshes after pricing
64 (56 resident, 8 sampled), using six batches/30 slices including scratch-related
rechecks. UV known cost is 305,406 bytes and producer payload 3,517,800 bytes.
Prepared view 136 trails desired 199; presented view remains 100. There are 258
queued cells, oldest 0.956s, plus an upload. Removing per-mesh round trips does
not finish the partition/upload/publication chain. The endpoint shared ledger is
83,413,576/92,274,688 bytes; 26,031,720 Native height bytes are counted separately.
Whole-scene allocation, bounded complete replacement work and independent height/
navigation demands remain open. The offline fixture serves 383 unique requested
keys, 33 absence responses and no missing captures. All 24 heap samples complete;
the two measured lap peaks are both 27,983,872 bytes. Evidence is under
`viewer_verify_output/batch_uv_20261013/`. Local 18766 is the only deployment
target; full release and P0–P4 remain incomplete.

## Resident geometry cost reuse (2026-10-13)

Terrain preparation reuses an existing immutable geometry model and its partition
cost cache. Worker requests use the resident partition path; retired Worker input
falls back to the renderer-owned model. Geometry without a resident model still
uses Native prepared UV sampling. Cost tasks allow 64 small operations with the
existing 4ms clock check. A cache retain lasts until completion/cancellation
acknowledgement, including eviction. Pause now explicitly cancels preparation;
unacknowledged work remains charged. C ABI22 / Worker v23 are unchanged.

Direct and Worker-backed contracts compare costs with independent UV sampling,
verify shared cost reuse, new meshes, and delayed cancellation/retirement.
Disabling reuse fails the resampling counterexample. Desktop/service/native/Wasm,
source/distributed contracts and planar Web (26/26) pass without compiler warnings.
Core size is 558,069 bytes (advisory); Wasm remains 192,735 bytes with the same hash.

Full Web is still **218/220**. Flight settles in 3.016s at 1.1942px and roaming in
2.613s at 1.1471px. Oblique prepares in 20.210s at 1.2166px, then times out at
30.010s with actual/planned 1.2625px. Motion samples (18/18/17) have no blank or
missing imagery, but oblique has zero publications and zero mesh changes. All
405 unique keys from 406 requests are captured, including 32 absence responses.
All 24 heap samples complete; the two measured laps peak at 27,918,336 bytes.
Different intermediate worksets do not establish causal timing/quality changes.

At 1.808s the same 189-mesh oblique candidate is still pricing: 54 costs complete,
51 through resident models and three through sampling. Known UV output is 182,094
bytes and producer payload 943,800 bytes. Desired/prepared/presented views are
200/99/92; 215 partition cells remain queued, oldest age 1.418s. No new feasibility
refusal occurs during this movement. Reuse removes redundant sampling but does
not close the serial whole-candidate barrier. Bounded batching or complete local
publication remains necessary. Old partition footprints cannot be inherited
without coverage proof: imagery drawing may crop them to the old visible regions.

Endpoint images are ready and work is idle, but the 137-target plan is still
terrain/texture limited. Shared ownership is 83,412,798/92,274,688 bytes;
26,632,320 Native height bytes are separate. Whole-scene allocation, independent
height demand and industrial navigation/device acceptance remain incomplete.
Package/site/local deployment success does not override the failed full gate.
Evidence: `viewer_verify_output/resident_uv_20261013/`.

## Feasibility before terrain UV preparation (2026-10-13)

Cache batch feasibility and actual admission share the same dependency-aware
victim planner. Checks reserve no output, evict no synchronous victim and create
no borrow. Native pressure may request real asynchronous reclamation; preparation
waits for that receipt and checks again. Base Native/host/GPU costs are checked
before UV pricing, then known CPU/GPU partition costs are added after each mesh.
Unknown cells contribute zero, so this is only a refusal lower bound. Publication
still requires exact output credit. A refused full candidate uses the existing
native boundary proof to select a complete local group, retaining the old display.
C ABI22 and Worker v23 remain unchanged.

Contracts cover refusal before and during pricing, reusable local costs, retained
UV ownership, and actual native refunds allowing a full candidate. Disabling the
early check fails the excess-pricing counterexample. Desktop/service/native/Wasm
and source/distributed contracts pass without compiler warnings. Core size is
557,627 bytes (advisory); Wasm remains 192,735 bytes with the prior SHA-256.

Full Web still fails **218/220**. Flight settles in 2.900s at 0.9351px and roaming
in 2.513s at 1.1471px. Oblique prepares in 19.793s at 1.2166px, then reaches the
30.001s deadline at actual/planned 1.2673px. Motion samples (18/17/17) show no
blank/missing imagery, but oblique still records one terrain publication and no
mesh change. All 443 unique keys from 445 requests are captured, including 33
absence replies. All 24 memory samples complete; measured laps both peak at
27,852,800 bytes. Different intermediate cuts do not establish a speedup.

The new preparation trace records two early refusals before oblique motion and
none during it. At 1.801s one 193-mesh candidate is still pricing, with 34 meshes
completed, 49,758 known UV bytes and 600,600 producer bytes; desired view 195
still waits on prepared/displayed view 99. The partition queue has 159 cells,
oldest age 1.511s. This locates continuing whole-candidate pricing work rather
than a capacity rejection during movement. Reuse of immutable UV costs and
bounded preparation of displayable groups remain to be completed.

At the endpoint all targets are ready but the 137-target plan remains limited.
Shared ownership is 83,387,826/92,274,688 bytes, including 49,632,408 image bytes;
26,700,960 native height bytes are separately counted. Whole-scene allocation,
industrial navigation and device acceptance remain open. Independent packaging
and local deployment cannot override the failed full release gate. Evidence:
`viewer_verify_output/early_admission_20261013/`.

## Immutable terrain preparation in C ABI22 / Worker v23 (2026-10-13)

Prepared terrain shares immutable height samples with the model. Boundary proof
and materialization consume those frozen inputs while model updates continue.
Modified shared samples copy on write; current and snapshot-only samples count
once against the unchanged 32MiB height allowance. Late publication cannot restore
obsolete geometry into a newer model cache. Worker and direct-Wasm preparation
allow one cumulative topology lookahead, drain in-flight advances on completion,
and retain display ownership through normal receipts. Unchanged background work
does not request another publication. No precision, runtime reserve or deadline
has been relaxed.

Desktop/service/native/Wasm, source/distributed contracts and planar Web (26/26)
pass without compiler warnings. A refined real-Wasm fixture compares 36 delayed draw descriptors and
their full meshes with immediate production while cameras, records and heights
advance; consumption releases 34,320 snapshot-only height bytes. Runtime contracts
cover delayed UV admission, cumulative credit, pause and no-op parking; restoring
unconditional publication fails the parking contract. Core is 555,383 bytes
(advisory), Wasm 192,735 bytes, SHA-256
`7e3e12935a989a5cbd3e0f1b4cf18a26cd3c32b392ecfa251134d7aa38ed4775`.

Full Web remains **218/220**, failing oblique settlement. Flight settles in 2.650s
at 1.1942px and roaming in 2.279s at 1.1471px. Oblique prepares in 21.294s at
1.2166px, then times out after 30.015s at actual/planned 1.2853px. All 137 targets
are ready and background work is idle; terrain and texture budgets still limit
quality. The three paths each have 18 motion samples with no blank/missing imagery.
All 456 unique terrain keys from 457 requests are captured, with 34 absence replies.
All 24 memory samples complete; measured laps both peak at 27,983,872 bytes.
Different intermediate cuts prevent causal timing or quality comparisons.

At the end of oblique motion the desired view is 199 and Native selection reaches
197 while prepared/displayed terrain remains at 99. The Native model progresses
from 233 to 252; display still has one publication and no changed mesh, with 170
UV cells queued and oldest age 1.509s. Independent model progress is established,
but display preparation/publication remains unresolved. At settlement the shared
ledger holds 83,739,846/92,274,688 bytes, including 49,981,932 image bytes; Native
height storage is separately 26,580,840 bytes. Whole-scene admission and bounded
local preparation remain required. Package/site/local deployment checks do not
override this failed release gate. Evidence:
`viewer_verify_output/prepared_snapshot_20261013/`.

## Versioned measurement reuse in Worker v22 (2026-10-13)

Unchanged immutable projection regions now cross the Worker boundary as resource
and transmitted-version references. Every reply still carries full measurement
membership and current metadata. Sending commits references only after a successful
post; receiving validates sequence, membership and versions atomically. Cancelled
RPC replies maintain transport order without publishing obsolete views. Retirement,
source changes and explicit idle cancellation prune references without retaining
Native geometry loans. C ABI21, quality targets and runtime reserves are unchanged.

Desktop/service/native/Wasm, source/distributed contracts and planar Web pass with
zero compiler warnings. Core is 551,127 bytes (advisory); Wasm remains 191,102 bytes
with SHA-256 `6b74aaeed6084aa27b3d4329574d9bb9f3c17bdbef04c490c95204826c4271f2`.
Full Web remains failed at **220/223**: oblique motion publishes one terrain frame
with zero mesh changes. All three endpoint imagery targets pass in this run;
flight settles in 2.966s at 0.9351px, oblique in 12.252s at 1.2445px after 19.744s
preparation, and roaming in 3.046s at 1.1471px. Oblique and roaming retain terrain
budget limitations. Their 18/17/18 motion samples have no blank/missing imagery.
All 414 requested terrain keys are captured, including 32 absence responses.
All 24 memory samples complete; both measured laps peak at 26,279,936 bytes.

The real run transfers 94,704,544 numeric region bytes in 555 snapshots and reuses
819,336 regions, avoiding 144,203,136 equivalent numeric bytes (60.36%). Metadata
and total JS memory are outside these counters. Fixed-input replay of 179 meshes
and 70,873 regions transfers 12,473,648 numeric bytes initially, zero on five
repeats, with exact decoded equality. First/new region decoding and SSE remain
unbounded by this reuse. Different intermediate cuts prevent causal timing claims.

During oblique motion, UV work and geometry upload coincide with the prepared view
remaining at revision 100 while the desired view reaches 195; mesh-capacity refusal
is false in those samples. Independent Native progress, immutable preparation and
receipt-based publication still need decoupling. The same zero-mesh-change motion
was present in earlier runs whose endpoint failure prevented the later assertion.
Endpoint shared ownership reaches 91,983,534/92,274,688 bytes; Native heights and
decoded records are separate. Whole-scene admission, first-view work bounds and
hardware acceptance remain open. Package/site/local-deployment verification is
independent of the failed release gate. Evidence:
`viewer_verify_output/joint_capacity_20261013/`.

## Native mesh loans in Worker v21 (2026-10-13)

C ABI21 adds balanced immutable mesh loans. The Worker borrows Native position/UV
payload instead of retaining a duplicate, while host upload/recovery data and GPU
buffers remain independently owned. Live loans survive display replacement and
prevent cache eviction or manifest reset. Wasm growth rebinds getters; cooperative
measurement/partition loops and local refinement preserve them. The independent
topology cache owns its UV template. Idle cancellation and late cancelled replies
still report actual Native bytes. No runtime pool or quality target is enlarged.

Desktop/service/native/Wasm and source/distributed contracts pass without compiler
warnings. Tests cover multiple borrowers, replacement/trim/reset, final release,
real Wasm growth, resumed measurement/partition equality, failed transfer and idle
accounting. Shared-budget fixtures now price three physical payloads; their partial
group and old-coverage assertions remain. Core is 551,019 bytes (advisory), Wasm
191,102 bytes, SHA-256 `6b74aaeed6084aa27b3d4329574d9bb9f3c17bdbef04c490c95204826c4271f2`.

Full Web remains **218/220**, failing oblique settlement. Flight settles in 2.950s
at 0.9351px, roaming in 2.696s at 1.1471px with terrain limitation. Oblique
preparation takes 17.810s at 1.2166px; settlement times out at 30.001s with actual
and planned error 1.2583px, above the unchanged 1.25px target. Its 137 targets are
ready with zero geometry coverage fallback or missing images and no outstanding
work. Terrain and texture budgets still limit quality. Each path has 18 motion
samples with no blank/missing imagery; all 416 terrain keys are captured, including
32 absence responses. All 24 memory samples complete; measured laps both peak at
27,656,192 bytes. Different intermediate cuts prevent causal timing comparisons.

The endpoint shared ledger is 83,755,404/92,274,688 bytes: images 49,981,932,
Native meshes 13,084,500, host/GPU meshes 8,322,600 each, retired host payload
1,673,100, UV output 2,317,944 and display commands 52,728. Worker payload is absent;
borrowed Native data remains counted. Native heights/decoded records are separate.
Whole-scene planning must still reconcile target imagery, partition output and
replacement peaks; free shared capacity does not imply space in the local image
pool. Software-GL motion has 240ms p95 submission intervals and 116.1ms p95 camera
latency, not industrial hardware acceptance. Package/site and local deployment
checks are independent of this failed release gate. Evidence:
`viewer_verify_output/mesh_feasibility_20261013/`.

## Minimum global imagery coverage (2026-10-13)

Only the physical level-zero source matrix is mandatory global fallback. The
2-by-1 adapter keeps two images shared by the eight internal texture roots;
CBDAM anchoring is unchanged. Level one follows visible demand instead of being
unconditional global prefetch. Display, preparation and fade references still
hold their images until replacement receipts; unused history may be reclaimed.

The unchanged 48MiB image allowance now admits up to 137 targets after root,
four-image replacement and workspace reserves (previously 129). The fixed earlier
201-mesh snapshot needs 132 images for 1.2430px; its image-only cost including these
reserves is 48,496,456 bytes. This does not establish whole-scene feasibility.
Pressure contracts retain old display/root coverage and retire unused history.
The GPU fade fixture explicitly seeds its fine endpoint; pixel assertions stay
unchanged and no longer depend on global level-one prefetch.

Desktop/service/native/Wasm, source/distributed contracts and planar Web pass
without compiler warnings. Core is 548,388 bytes (advisory); Wasm stays 189,988.
Full Web remains 218/220. Flight settles in 2.805s at 0.9351px; roaming in 2.475s at
1.1471px with terrain limitation. Oblique preparation takes 21.494s at 1.2227px;
settlement times out at 30.009s with terrain-memory work pending. Its 135-target
plan reaches 1.2433px and all target images are ready, but two geometry coverage
draws remain and actual display precision is unknown. All three motion paths
have 18 samples with no blank/missing imagery. The keyed terrain fixture serves
422 keys with no omissions and 32 confirmed absence replies. All 24 fixed memory
samples pass; both measured laps peak at 28,180,480 bytes. Intermediate cuts vary
between runs; these timings do not establish a causal speedup.

At the blocked endpoint the shared ledger holds 91,406,166 of 92,274,688 bytes:
49,981,932 image bytes, four distinct 9,266,400-byte mesh payloads (native, Worker,
host and GPU), UV output and retired host data. Sixty asynchronous reclamation
attempts returned 8,923,200 bytes. Whole-scene minimum replacement costs and mesh
copy ownership still need resolution; native height/decoded record storage is
separate from this ledger. Do not discard referenced data or infer a leak from
this snapshot alone. The complete release remains failed; package/site validation
and local deployment are independent steps, with no deployment to server49.
Evidence: `viewer_verify_output/root_coverage_20261013/`.

## Transferable projection measurements (2026-10-13)

Worker v20 transports projection regions in a Float64 buffer plus small per-mesh
metadata. The receiving adapter reconstructs the same exact measurement inputs.
The retained Worker snapshot is not detached or mutated, and completed plans
still carry full supporting measurements. Old Worker/host pairs are rejected;
C ABI20, precision, visibility, terrain topology and resource limits are unchanged.

The fixed 177-mesh, 76,444-region snapshot round-trips exactly. After one warmup,
Node object cloning takes 193–200ms; packing, ownership transfer and reconstruction
take 101–119ms combined (about 52–70ms of receiving-side reconstruction). This is
a fixed-input transport experiment, not navigation or frame-time acceptance.
Contracts cover actual MessageChannel detachment, retained source independence,
repeated exports, signed zero/Infinity, optional projective bounds, exact SSE,
malformed packets and installed Worker/client progressive/final replies.
Evidence: `viewer_verify_output/scene_admission_20261013/`.

Desktop/service/native/Wasm, source/distributed contracts and planar Web pass
without compiler warnings. Core remains 548,598 bytes (advisory); Wasm remains
189,988 bytes. Full Web is still 218/220: oblique preparation now reaches 1.2166px
in 19.743s and runs 17 motion samples with no blank/missing imagery, but settlement
times out at 30.009s, idle with no missing targets and 1.3852px under terrain/texture
limits. Flight settles at 0.9351px in 3.116s; roaming at 1.1471px in 2.545s with
terrain limitation. Their 18/18 motion samples retain coverage. All 432 keys are
captured with zero request failures; 31 absence replies are handled. All 24 fixed
memory samples pass, with equal 27,394,048-byte measured-lap peaks. The complete
release gate remains failed; subsequent package/site gates are run separately.

An independent trace still ends with terrain-memory work pending. Its frozen
measurement replay needs 132 target images for 1.2430px, versus 129 at 1.2853px.
Those images alone cost 46,137,168 bytes; adding the current global support,
replacement reserve and decode workspace exceeds the 48MiB image allowance.
The replay does not establish UV/GPU or whole-scene feasibility. Minimum coverage,
optional prefetch, old display and production workspace still need joint admission.

## Keyed terrain navigation evidence (2026-10-13)

Web navigation now replays a fixed 1,819-record terrain snapshot by actual CBDAM
key, preserving successful bytes and the service's nested absence responses.
Every record has a hash. An uncaptured key fails validation, even if a coarse
ancestor can render. The 2,369,768-byte payload is test-only and is not packaged
in the SDK. Existing synthetic coverage/capacity/zoom/memory checks remain;
navigation starts a fresh Viewer and retains the same viewport, resource policy,
level-17 imagery, 1.25px target and 30-second endpoint deadlines. Each scenario
records its failure without preventing the remaining scenarios from running.
Any failure still fails the complete gate. Runtime code is unchanged.

Desktop/service/native/Wasm and distributed contracts pass without compiler
warnings. Core size remains 548,598 bytes (advisory); Wasm is 189,988 bytes.
Full Web is 218/220. All 401 requested keys are captured, 32 confirmed-absence
responses are replayed, and failed requests are zero. The 24 synthetic memory
samples pass with equal 27,590,656-byte measured-lap peaks. Flight prepares in
3.303s and settles at 0.9351px in 3.248s; roaming prepares in 3.349s and settles
at 1.1471px in 2.763s, with a terrain-capacity limitation. Their 18/16 motion
samples contain no blank or missing imagery. These are new input baselines,
not evidence of a runtime performance change.

Oblique preparation after flight still fails at 30.091s, before motion. Accounted
scene use is 91,919,750/92,274,688 bytes, with no outstanding terrain requests or
failures, but 57 target images missing and imagery/GPU work pending. Actual
error is unavailable. The overall release gate remains failed; packaging stages
after Web are not reached. Complete-scene feasibility, oblique convergence and
real-device acceptance remain open. Test/documentation changes need no application
deployment; the manual local18766 service remains running and49 is unchanged.
Evidence: `viewer_verify_output/navigation_fixture_20261013/`.
Only `web_final` is current-version acceptance evidence. The two exploratory
standalone probes reused an older browser bundle; `rejected-probes.json` excludes
them from quality/timing and cache-history comparisons.

## Terrain problem envelope and feasibility diagnosis (2026-10-13)

Detail HTTP 404 now reads the service's `error.code`, rather than a flattened
mock-only `code`. Only `patch_not_found` authorizes `terra_no_data_record`;
ArrayBuffer, text and object transports share that contract. Other statuses,
root requests, unrelated problems and malformed bodies remain failures. The
service contract freezes the emitted envelope; the former SDK fails the new
client test. Confirmed absence uses inherited CBDAM height data with zero
residual and retains the actual data level/spacing, not zero terrain height.

The bounded service capture contains 531 records/responses (901,143 bytes),
including 57 nested `patch_not_found` replies. Local deployed Tianditu now records
21 confirmed absent details and zero failed requests. Oblique preparation still
times out at 30.016s with terrain, UV and GPU work pending, 204 missing targets,
300 fallback draws and no missing imagery. Actual display error is not available.
This verifies classification, not overall convergence or a causal speedup.

Desktop/service/native/Wasm and source/distributed contracts pass without
compiler warnings. Core size is 548,598 bytes, advisory; Wasm remains 189,988
bytes, C ABI20 and Worker v19 unchanged. Full Web remains 211/212, with all 24
fixed replay samples, matching measured worksets and equal 27,656,192-byte heap
peaks. Offline flight prepares in 3.243s and settles imagery at 1.2436px in 9.716s;
17 motion samples have no blank/missing imagery, with terrain still limited.
Oblique preparation fails at 30.010s with idle work but a 16.5127px cut; later
roaming does not run. The overall release gate remains failed.

Fixed-input planning isolates additional limits: the real captured view needs
392 target images to reach 1.2485px under the current conservative measurements,
already 137,013,408 resident bytes before support/workspace. That is a planner
cost, not a lower bound on an optimal visible working set. A separate offline
snapshot remains at 8.9667px with a level-17 source even after its texture-count
limit stops binding. The Web fixture repeats a specific key's residual at
unrelated fine levels, creating steep demand. The replay relaxes draw count and
does not perform UV/GPU admission. A real-record exploration had 11 snapshot
misses and is not accepted navigation evidence. Preserve the current failed
gate while closing a coherent hierarchy/trajectory fixture and whole-scene
feasibility; do not merely raise capacity or weaken the target/deadline.
Evidence is under `viewer_verify_output/scene_feasibility_20261013/`.

## Coverage proof before partition publication (2026-10-13)

For an unchanged view and immutable terrain, UV adoption now waits for bounded
coverage proof while retaining the actual preceding draws. Both positive and
negative completions wake publication. Unknown or visible loss still revokes
old visibility evidence after submission; changing the camera bypasses obsolete
work. One certificate covers the whole mesh proposal, preventing per-cell result
eviction from starving a large change. Verified coverage replaces the observer's
dependency even after its sweep ends or while query receipts remain pending.

Desktop/native/Wasm, source/distributed contracts and planar Web pass without
compiler warnings. Three isolated mutations fail: bypassing the publication
guard, retaining an obsolete scope, and suppressing negative completion wakeup.
The existing 72-case GPU footprint check passes (30 proved offscreen,30 visible,
four MSAA samples). Core size is 548,578 bytes, advisory only; Wasm remains
189,988 bytes, C ABI20 and Worker v19 unchanged.

Full Web remains 211/212. All 24 fixed warmup/replay samples complete with matching
measured worksets and equal measured-lap heap peaks of 27,721,728 bytes. Offline
flight prepares in 3.159s and settles imagery at 1.2129px in 10.147s, with 18
motion samples and no sampled blank/missing imagery; terrain remains limited.
Oblique preparation fails at 30.014s: resource/proof work is idle, but both the
plan and displayed error are 16.5127px with terrain/texture/source limitations.
Roaming does not execute. Completing the feasible cut does not meet the requested
1.25px precision, and the overall release gate still fails.

Bounded live Tianditu preparation fails both before and after the change. Before,
displayed/planned error is 50.3101/1.8384px and the sweep is 176/374. After,
preparation reaches 30.182s with terrain I/O and handoff still pending, no final
precision measurement, 343 fallback draws and no missing imagery. Terrain keeps
invalidating the sweep; no proof completes in that run. Both runs report 57
failed terrain records. They do not establish a causal performance comparison
or prove online oblique convergence. Whole-scene feasibility, source precision,
terrain data availability and mobile/hardware acceptance remain open. Evidence:
`viewer_verify_output/visibility_publication_20261013/`.

## Terrain I/O parking across preparation (2026-10-13)

Terrain continuations now describe interrupted runnable work, not elapsed time
alone. A completed I/O-wait decision survives preparing the same model with
zero topology credit. Its missing demand and non-converged precision remain
visible, and camera, record or admission changes wake the model. A cut with new
topology still receives its final convergence pass before reuse.

The first timing-only repair still failed full Web at 121/122. A bounded offline
diagnostic then captured alternating 32-change advancement (no changes, no
continuation) and zero-change preparation (no changes, continuation). A reduced
55-key fixture reproduces this without a clock limit using existing record
bytes. Actual Wasm checks cover preparation, retained missing demand, data
wakeup, clock interruption, coarsening recovery and cached-view convergence;
the previous package fails the new frozen-frontier check. No diagnostic probe
is part of the distributed modules. C ABI20 and Worker v19 are unchanged.

Final desktop/native/Wasm and source/distributed checks pass without compiler
warnings. The core is 548,512 bytes (advisory); Wasm is 189,988 bytes. Full Web
reaches 211/212, completing all 24 fixed warmup/replay samples with matching
mesh worksets and equal measured-lap heap peaks of 27,394,048 bytes. This is
evidence for that workload, not all-device or long-duration acceptance.
Offline flight prepares in 3.217s and settles imagery at 1.2250px in 11.113s,
with 18 motion samples and no sampled blank/missing imagery; terrain remains
budget-limited. Oblique preparation fails at 30.109s before motion, displaying
22.4082px against a 13.9831px plan, with terrain/texture/source limitations.
Subsequent roaming does not run. Overall release remains failed. Final records:
`viewer_verify_output/terrain_wait_20261013/web_final`.

## Bounded Visibility Dependency Proofs (2026-10-13)

The browser observer can supplement its fast block test with a portable,
incremental triangle/frustum proof. Each step processes at most 64 triangles;
the existing background entry runs up to eight steps with a cooperative 2ms
allowance. Eight pending jobs borrow accounted mesh ownership, and at most 512
boolean results hold no mesh payload. View, scene and source changes invalidate
results; pause, eviction and destruction release work. Pending proofs appear
in `quality.visibilityProofsPending` and prevent an idle/ready report.

Unknown or unfinished cells still revoke old depth evidence. Completed proofs
can prevent subsequent conservative invalidations; the first loss is not
eliminated. A captured four-sample replay with the production UV boundary rules
shows no lost coverage for eight restarts. Of 30 captured cells the conservative
CPU method proves 27 offscreen and leaves three unknown. Source/distributed
contracts include the actual observer integration and ownership lifecycle;
removing that integration fails the isolated regression. The 72-case GPU fixture
has 30 offscreen certificates and 30 visible cases, with no certified region
producing pixels. These are bounded correctness checks, not hardware acceptance.

Desktop/native/Wasm, source/compressed contracts and planar Web pass without
compiler warnings. Core size is 548,462 bytes, advisory; ABI20, Worker v19 and
189,938-byte Wasm are unchanged. The first Web run is 165/167: equal 27,656,192-byte
heap peaks but unequal worksets. Sampling was occurring before terrain work
finished. An intermediate wait incorrectly included fixture-frozen terrain I/O
and stopped at 117/118. Final sampling waits for work on available data, without
injecting display requests or changing the fixed warmup, strict workset/heap
assertions, precision or deadline. Final Web stops at 121/122 on the third warmup
view: model54, sequence1794, exhausted budget and repeated continuation despite
no pending priorities/mesh groups. Only two warmup samples exist; heap comparison
and later navigation were not run. Pending visibility proofs are zero. The
complete release gate remains failed and the continuation/budget condition is open.

Local Tianditu flight reaches 1.0904px (20.311s preparation, 1.562s settlement,
41 motion samples); roaming reaches 1.2246px (19.266s/1.662s, 67 samples). Both
have no sampled blank/missing imagery and no endpoint limitations. Oblique
preparation still times out at 30.055s before motion, with coarse coverage and
192 unavailable targets. Four offscreen proofs are cached, but the sweep is
96/375 and its revision13 is not adopted; the shared ledger holds
176,126,197/176,160,768 bytes, including the 40,504,320-byte display target.
Whole-scene feasibility and pre-publication coverage dependencies remain open.
Evidence is under `visibility_proofs_20261013`; local18766 is updated,49 unchanged,
and all test-owned clients are stopped. This increment does not complete the
industrial application, mobile lifecycle or hardware acceptance work.

## Request Priority from Available Coverage (2026-10-13)

The portable imagery tree ranks refinement by the error bound of usable
ancestor coverage. Previously, direct leaf requests mostly had similar final
errors and could prefer shallow distant targets over nearby regions still using
root imagery. GPU readiness is supplied by the resource owner; the priority
estimate is separate from displayed-pixel diagnostics and budget feasibility.

Partly produced sibling groups keep completion priority. Purely queued requests
are re-ranked when demand or usable predecessors change, without cancelling
active I/O. The same group order feeds requests, decode and upload. Scheduling
withdraws only queued metadata when a group loses its replacement
slot; an active producer retains its admission. Low-capacity tests cover this
handover. Resource wake-ups respect retry backoff. Direct requests still skip unnecessary ancestor
downloads, and admission/publication/old-display protection are unchanged.

Request-order contracts cover newly urgent work, improved predecessors, active
producer retention, incomplete siblings and retry timers. Restoring final-error
ordering fails the focused regression. Replaying captured oblique metadata with
the actual store moves the worst uncovered groups from positions 29–32 to 2–5,
behind an already partly prepared group; this is metadata evidence, not a pixel
or performance benchmark. ABI20, Worker v19 and Wasm remain unchanged. Evidence
is under `imagery_priority_20261013`.

Desktop/native/Wasm and source/distributed contracts pass without compiler
warnings. Core size 548,198 bytes is advisory; Wasm remains 189,938 bytes.
Final full Web remains 210/211. The strict warmed heap peaks both equal
27,328,512 bytes this run. Offline flight reaches 1.2436px imagery after 3.180s
preparation and 9.725s settlement, with 18 motion samples and no sampled
blank/missing imagery; terrain remains limited. Oblique preparation times out
at 50.2076px displayed versus 13.9831px planned error, with pending resource/UV
work and terrain/texture/source-level limitations. Later roaming is not executed. The
complete release gate remains failed; no acceptance threshold was relaxed.

The first Web run, before the low-capacity queued-withdrawal correction, also
reached 210/211 with equal heap peaks of 28,246,016 bytes. Its oblique images/UV
were prepared and displayed/planned error both reached 16.5127px. These different
intermediate workloads establish neither a speed comparison nor stable scene
convergence. Both runs are retained as `web_verified` and `web_final`.

Final planar Web passes. Live Tianditu flight reaches 1.0904px without endpoint
limitations (14.750s preparation, 1.865s settlement; 43 motion samples). Roaming
reaches 1.2246px (17.986s preparation, 1.899s settlement; 71 motion samples).
Neither has sampled blank/missing imagery. Oblique fails preparation at 30.001s
before motion: planned error is 1.8384px, displayed error is not finite in the
snapshot, 127 targets are unavailable and nine images are staged. Two UV groups
are prepared, another is being priced, and terrain is budget-limited. Request
ordering alone has not closed production/publication dependencies. No causal
speedup is claimed from different live workloads. Local18766 is updated,49 is
unchanged and test clients are stopped. Whole-scene feasibility/publication,
heap stability, default mobile adapters and hardware acceptance remain open.

## Independent Background Progress (2026-10-13)

`FrameCoordinator.enqueueWork(key, callback, delay)` schedules coalesced host
tasks independently of display callbacks. Each turn invokes at most one
captured job per key and yields after a cooperative 4ms slice; this cannot
interrupt an individual synchronous producer. Camera animation, input and
display submission still use one display clock and only the latest camera.

Custom renderer adapters must implement `advanceResources()`. Runtime renderer
options now provide `requestResources(delay)` and `cancelResources()`; WebGL
uses them for admitted uploads, CPU image/UV preparation and completion polls.
Pause, context loss and destruction cancel owned work. Idle work does not poll.
Preparation retains the old display surface and its pins until the display
clock publishes a legal replacement. One display and one resource batch remain
the submission bound, and each resource waits for its own GPU receipt. No old
adapter contract wrapper is provided. ABI20, Worker v19 and Wasm are unchanged.

Source/distributed contracts hold display callbacks while terrain and uploads
progress, then verify latest-camera submission and lifecycle cleanup. A real
WebGL fixture delays an image response and a display fence, verifies independent
upload completion with unchanged old pixels, then presents the new color with
one subsequent display. Mutations disabling independent scheduling or resource
progress fail their focused contracts. Test fixture failures found during the
full run (an outdated Worker mock and a null decoded-image seed) were corrected.

Desktop/native/Wasm, source/distributed modules and planar Web pass without
compiler warnings; core size 547,838 bytes is advisory. The full Web phase
reaches 210/211: strict warmed heap peaks both equal 27,525,120 bytes this run;
offline flight reaches 1.2436px imagery with 17 motion samples and no sampled
blank/missing imagery, while terrain remains limited. Oblique preparation times
out with 16.7629px planned/displayed error and terrain/texture/source-level
limitations; later roaming is not executed. The complete release gate remains
failed. Evidence is under `background_clock_20261013`; this increment does not
establish whole-scene feasibility or industrial performance acceptance.

Live Tianditu flight completes with 1.0904px imagery and no endpoint limitation
(14.049s preparation, 3.179s settlement; 42 motion samples). Roaming reaches
1.2246px (14.748s preparation, 1.942s settlement; 73 motion samples). Neither
has sampled blank/missing imagery. Oblique fails preparation at 30.090s before
motion: planned error is 1.6087px, displayed error remains 3989.3103px, with
terrain/texture limitations and pending resource/GPU work. No causal speedup
is claimed from different online workloads. Local18766 is updated,49 is unchanged,
and test clients are closed. Whole-scene admission/publication, heap stability,
default mobile-adapter lifecycle and hardware acceptance remain open.

## Bounded Display/Upload Overlap (2026-10-13)

WebGL2 admits one display batch and one resource batch with separate completion
receipts. An admitted upload can follow an unfinished display, while publication
still waits for that upload's own fence and allocation validation. New camera
draws coalesce behind this bounded queue. Allocation error attribution remains
single-batch; resource byte/object limits and shared memory admission are
unchanged. Retained-depth observation resumes after display completion.

Source and distributed-module contracts verify delayed independent receipts,
unpublished pending resources, cancellation and error handling. Disabling
overlap fails the delayed-draw UV regression. Real GPU fixtures keep their
color/fade/recovery checks and assert the new two-batch bound. ABI20, Worker v19
and the Wasm input remain unchanged. This does not by itself establish whole
scene feasibility or industrial application acceptance. Evidence is under
`gpu_lanes_20261013`.

Desktop/native/Wasm, source/distributed modules and planar Web pass with zero
compiler warnings; core size 546,075 bytes is advisory. Full Web remains
164/166: actual GPU color/recovery and local/atomic publication checks pass,
but the strict heap plateau fails at 27,656,192/27,721,728 bytes. Later public
navigation is not executed. Independent offline flight reaches 1.2436px imagery
with terrain still limited; roaming stops at 5.3589px and oblique preparation
times out. These independent checks do not replace full acceptance.

Live Tianditu roaming reaches 1.2246px (15.237s preparation, 0.887s settlement,
71 motion samples without sampled blank/missing imagery). Flight/oblique fail
30.005s/30.027s preparation before motion, with 4/8 staged images. Flight still
displays 285.614px; oblique display error is unknown and its plan is 1.6086px.
All three traces observe two bounded batches. No causal speedup is claimed
from differing online intermediate workloads. Local18766 is updated,49 is
unchanged and test clients are stopped. Full industrial acceptance is open.

## Shared Asynchronous Reclamation (2026-10-13)

Shared-budget refusal now requests coalesced asynchronous reclamation before
retrying complete admission. Native idle cache participates for image/UV as well
as terrain producers. Only cache-only meshes can be trimmed, and only actual
receipts refund the ledger. The requested shortfall is calculated after legal
synchronous victims; no partial eviction or speculative credit is allowed.
Zero-refund attempts do not repeat within one native operation revision, and
pending reclamation is treated as image backpressure rather than an immediate
reason to coarsen. Uncontended direct-Wasm admission remains synchronous.

Worker protocol v19 carries the native operation revision and trim receipt;
C ABI20 and the Wasm binary remain unchanged. Runtime memory diagnostics include
`reclamation` state and counters. Payload refunds do not shrink the Wasm heap.
Source and real-Wasm/Worker regressions cover pressure, delayed refunds, display
protection, cancellation and no-op bounds. The isolated notification-removal
mutation is rejected. Full gate/application results are separate, under
`native_reclamation_20261013` evidence.

Desktop/native/Wasm, source/distributed contracts and planar Web pass without
compiler warnings. Core size is 544,789 bytes (advisory). Full Web fails at
164/166: warmed measured heap peaks are 27,394,048/27,525,120 bytes; subsequent
navigation is not executed. Separate offline flight reaches 1.2436px imagery,
but retains a terrain-budget limitation. Offline roaming remains at 5.9712px
despite idle requests and 8,279,700 bytes of actual native reclamation; offline
oblique preparation also times out. These do not override the full gate.

Live Tianditu roaming passes (15.289s preparation, 2.173s settlement, 1.2246px;
46 motion samples, no sampled blank/missing imagery). Flight/oblique fail their
unchanged preparation deadline at 30.034s/30.005s, before motion. They still have
3/19 staged images and display errors of 159.046px/2,283.339px; neither triggers
shared reclamation. Shared scene feasibility, GPU publication/visibility,
heap stability and default mobile-adapter lifecycle remain open. Local18766 is
updated and all test clients are stopped; no49 deployment. Overall release and
industrial acceptance remain incomplete.

## Shared Browser Image Production (2026-10-13)

Fixed-size browser globe sources share complete image/UV group admission,
workspace credit, receipt ownership and displayed-cut recovery across fetch
and Canvas image loading. HTMLImage inputs now release their source and CPU
reference after upload completion. They use at most two admitted pixel slots;
context restoration reloads the actual displayed cut through the same source
scheduler. Per-image GPU residency for 256-square tiles is 349,524 bytes instead
of permanently retaining another 262,144-byte CPU copy. Runtime limits, quality
and deadlines are unchanged. This does not migrate arbitrary planar images or
the default Mini Program adapter, and does not establish whole-scene feasibility.

Both producers pass complete image/UV admission and serial completion contracts;
real GPU checks cover colors/orientation, delayed receipts and context recovery.
The CPU-retention mutation is rejected. Full release/application results and
local deployment are recorded with `image_production_20261013` evidence.

Desktop/native/Wasm, source/compressed contracts and planar Web pass with zero
compiler warnings. Full Web fails at 164/166 checks: measured heap peaks are
26,345,472/26,476,544 bytes. A separate public-flight comparison still fails
settlement: parent capacity 68 stops at 1.9311px; current capacity 129 plans
1.2436px but displays 1.3980px under shared-budget pressure. These independent
results do not override the full gate or establish a speedup.

An explicit diagnostic native-idle trim refunds 10,939,500 real bytes and later
reaches 1.2436px, still terrain-budget-limited. A separate diagnostic completed
without a trim, so no causal latency claim is made. The production missing
mechanism is shared asynchronous pressure reclamation; the diagnostic timer is
not deployed. Live Tianditu roaming passes at 1.2246px, while flight/oblique fail
30s preparation before motion. Core size 542,608 bytes is advisory; ABI20 Wasm
and Worker v18 are unchanged. Local18766 is updated; no49 deployment. Overall
release and industrial acceptance remain incomplete.

## Candidate Admission Before Boundary Refinement (2026-10-13)

Complete terrain candidates first attempt joint Native/Worker/host/GPU/UV
admission. An admitted candidate uses one atomic old/new membership group;
its old display survives until all destinations are ready. Native edge sampling
is needed only after complete admission fails and partial publication is
necessary. Reusable fine proofs retain their existing path. Worker protocol is
v18; C ABI20 and the Wasm input are unchanged.

A separate admission bug rejected cached targets before trying smaller groups:
the complete candidate temporarily borrowed those cache entries, so they appeared
non-reclaimable. Native feasibility is now evaluated per selected candidate.
Real Wasm/Worker fixtures cover cached returns, flat and mountainous boundaries,
shared/native/GPU constraints, retirement and atomic versus partial proofs.
Restoring either early-refusal path or eager sampling is rejected by isolated
mutations. Complete release and application acceptance remain separate.

Final phased validation passes desktop/native/Wasm, source and compressed
module contracts, and planar Web without compiler warnings. Full Web is
206/207: atomic publication pixel checks pass and both warmed Wasm peaks equal
27,459,584 bytes. Its public flight executes motion but fails the 30s settlement
at 2.0773px with 68 image targets, despite idle requests and stable resources.
One passing heap replay does not establish long-term heap stability.

Local Tianditu roaming completes (15.061s preparation, 2.305s settlement,
1.2246px). Flight/oblique fail preparation at 30.020s/30.036s before motion,
with display errors 159.046px/4566.678px. Oblique completes its 375-item sweep
and accepts 63 hidden members, but still plans 1.6704px and has 17 staged images.
Changing live worksets do not establish a speedup; zero motion samples cannot
prove continuity. Core size is 542,575 bytes, advisory only. Shared feasibility,
Canvas/HTMLImage parity and industrial acceptance remain open. Final assets are
deployed only to local18766; evidence is in
`viewer_verify_output/candidate_admission_20261013/`.

## Blend Endpoint Comparison Increment (2026-10-13)

Draw comparison ignores a sampler only at its exact zero-weight endpoint. It
still compares both images for every intermediate blend and preserves geometry,
UV coverage, camera, material and diagnostic-color checks. Presentation resource
holds and timing are unchanged. WebGL1/2 fixtures compare skipped endpoint pixels
against forced real shader draws, including different textures and transforms;
intermediate blends and diagnostic colors must repaint. Source and compressed
contracts pass; an isolated restoration of the old comparison is rejected.

Desktop/native/Wasm baselines pass without compiler warnings. Core size is
542,324 bytes (advisory); ABI20 Wasm remains 189,938 bytes. Full Web is still
failed (162/164): warmed lap peaks are 28,311,552 and 28,377,088 bytes. Later
public navigation steps did not run. Independent local Tianditu roaming passes
with 15.691s preparation, 1.800s settlement and 1.2246px display error. Flight and
oblique fail preparation at 30.064s/30.117s, with 326.151px/18,266.712px display
error, without starting motion. A prior counting probe timed out in DevTools
without producing counters; neither that probe nor changing live worksets proves
a quantified speedup. This comparison fix does not close convergence or memory
acceptance. Evidence: `viewer_verify_output/blend_endpoints_20261013/`.

## Demand-driven Retained Depth Increment (2026-10-13)

The browser requests retained MSAA color/depth/resolve attachments only for an
eligible visibility sweep. Completed immutable evidence survives attachment
release. A running sweep retains samples through affordable planning feedback;
camera motion and withdrawn allocations release ownership at GPU receipts.
Antialiasing, conservative unknown samples, shared resource limits, target error
and scene deadlines are unchanged. `transition.displayTarget.needed` exposes
the demand separately from preparation, residency and retirement.

The real-GPU contract passes demand, sample/color preservation, proof retention,
cancellation, resize and failed-fence checks. Full Web remains failed (204/205):
this run's two warmed heap peaks are both 28,180,480 bytes, but the public flight
endpoint stalls at 1.9358px with 68 image targets. This change does not repair or
exclude the previously observed 64-KiB heap variation. Source/package contracts,
native/Wasm and desktop baselines pass without compiler warnings. The core is
542,277 bytes (advisory); ABI20 Wasm remains 189,938 bytes.

Bounded local Tianditu roaming completes with 16.450s preparation, 2.090s
settlement and 1.2246px display error. Flight and oblique fail preparation at
30.067s/30.159s without running motion. Flight has downloaded all 177 demanded
images but 14 are still GPU-staged; display precision is not established. Its
retained-depth charge is now zero, as in roaming. Oblique retains 40,504,320
bytes when needed, but 44 observation calls do not prove a completed sweep:
final progress is 8/374. These changing live worksets do not support a controlled
speedup claim. Evidence: `viewer_verify_output/depth_demand_20261013/`.
Only local service 18766 is updated; industrial and P0–P4 acceptance remain open.

## Joint Imagery/UV Production Increment (2026-10-13)

The browser encoded-image path prices the complete prospective UV footprint
before network I/O and admits image destinations, image workspace, UV outputs
and serial UV workspace in one shared-ledger transaction. Ready UV ownership
is separate from the producer lane so downloads can overlap later preparation.
Actual display still requires complete mesh footprints. Compatible demand and
unrelated mesh changes keep preparation; cancellation retains running payloads
through their real receipts. Canvas/HTMLImage production is not migrated by
this increment, and the native planner's whole-scene capacity remains open.

Desktop/Native/Wasm, source and standard-compressed contracts pass without
compiler warnings; planar Web passes 26 checks. The final full Web gate fails
at the strict heap plateau: measured peaks are 29,425,664 and 29,491,200 bytes
following the fixed warmup. It records 162/164 checks and does not reach the
later public navigation scenarios. An earlier intermediate run reached those
scenarios but failed flight; it is separate evidence, not a passing substitute.
Core package size is 542,249 bytes (advisory); ABI20 Wasm remains 189,938 bytes
with unchanged reproducible hash. Evidence and failed intermediate runs are in
`viewer_verify_output/imagery_output_20261013/`. This is a development increment,
not industrial release acceptance. Deployment remains local18766 only.

Final separate Tianditu checks complete roam (17.298s preparation, 3.431s
settlement, 1.2246px). Flight and oblique fail preparation at 30.09s and 30.12s;
they never enter motion. Flight still shows coarse areas at 300.8766px despite
1.2282px planned precision. The prior live flight pass is not retained as a
current pass, and these uncontrolled network runs do not quantify a speedup.
See `verified/` and `navigation-summary.json` in the evidence directory.

## Retained Display Observation Increment (2026-10-13)

The browser renderer retains the display's multisample depth/stencil attachments
and resolves color separately. Conservative observation resumes in the shared
resource submission lane without repainting terrain. Non-fine samples remain
unknown, and target allocation, resize and failed-fence retirement use explicit
shared-ledger ownership. WebGL1/direct rendering remains available when this
backend cannot be admitted. This changes browser rendering, not CBDAM, the
internal imagery topology or ABI20/Wasm.

Desktop/Native/Wasm and source/standard-compressed package contracts pass with
zero compiler warnings; planar passes 26 checks. Final full Web evidence is
204/205: the flight endpoint remains at 1.9428px, above the unchanged 1.25px target.
Two measured Wasm heap peaks are both 29,949,952 bytes. A prior intermediate run
failed the strict plateau by 65,536 bytes and is retained in the evidence; the
final trace is not proof of bounded memory on every route. Core size is 536,105
bytes, advisory under the 512-KiB policy; ABI20 Wasm remains 189,938 bytes.

Local Tianditu flight/roam complete this bounded run with zero sampled blanks or
missing textures. Oblique preparation still fails at 30 seconds, with planned
error 1.8384px and unresolved displayed precision. Its trace records 58 query
advances without terrain submission in those calls. The 1280x879 display target
uses 40,504,320 charged bytes; final shared usage is 176,104,053/176,160,768 bytes.
This evidence establishes query independence and also exposes the remaining
joint-capacity problem. It does not establish an overall performance improvement,
industrial readiness, or P0–P4 completion. Evidence is under
`viewer_verify_output/retained_display_20261013/`; deployment is local18766 only.

## Build And Verify

From a clean checkout with Docker, Node.js 20 or newer, a
Chromium-compatible browser, and the
canonical images available:

```bash
bash scripts/build_docker_image.sh
bash scripts/verify_sdk_release.sh
```

The gate builds and tests the monorepo, validates the installed SDK consumer,
checks the terrain HTTP contract, proves native/Wasm parity and reproducibility,
runs Mini Program host tests, records real Wasm/WebGL browser evidence, creates
both archives twice, compares their hashes, extracts the native archive, and
builds/runs the C++ and C examples against that extracted package.

Outputs are written to `workspace_old/package/release/`. Browser evidence is
written to `viewer_verify_output/web_sdk/report.html`. Build and package logs
must contain no `warning:` match.

The repeated-navigation memory gate uses one fixed eight-view warmup followed by
two measured laps. Every view, including warmup, checks coverage and resource
capacity. Corresponding measured views must display the same immutable mesh
IDs, and the final lap's Wasm capacity peak must not exceed the preceding lap's.
`memoryReplay` retains all samples in success and failure reports. Warmup never
extends automatically to obtain a pass. This checks a warmed, fixed route; it
does not establish absence of leaks for every application or equate linear-memory
capacity with live allocations.

The 2026-10-12 correction is supported by allocator diagnostics under
`viewer_verify_output/heap_plateau_20261012/`: a cold lap populated geometry
cache while later boundary tasks ran beside the complete resident set. The
unmodified production Wasm then reaches identical 29,556,736-byte peaks in both
measured laps. An isolated mutation retaining an additional MiB at each measured
view fails the unchanged no-growth comparison (36,241,408 to 44,695,552 bytes).
Full Web acceptance remains failed: 203/204 recorded checks pass, but the first
public flight scenario times out after motion with 2.0773px imagery error against
1.25px. Subsequent public roam/oblique scenarios are not executed. Earlier motion,
Worker-recovery and context-restoration checks pass; this is not a full release.

Image target capacity now follows source dimensions and resident byte cost,
coverage, and one complete four-image replacement group. The viewport's byte
pools are unchanged; its former 128/256 item caps and the default one-eighth
reserve are removed. Explicit renderer entry limits still apply. Browser GPU
residency with a 96 MiB pool yields 271 targets for 256-pixel images or 55 for
512-pixel images. Canvas-image ownership includes retained CPU pixels. Diagnostics
expose `textures.capacityPlan`; production still needs shared-ledger admission.

`viewer_verify_output/imagery_capacity_20261012/` records the saturated full-group
regression and rejected old-policy mutations, a green desktop/native/Wasm and
26-check planar baseline, and a failed full Web gate (203/204 recorded checks).
Both measured memory laps peak at 29,491,200 bytes. The HTMLImage flight fixture
still ends at 2.0773px with 68 target slots in its unchanged 48 MiB pool. Local
Tianditu flight/roam pass bounded checks; oblique fails preparation at 30s with
1.6601px planned error and UV work pending. These are partial engineering results,
not industrial acceptance. The core package is 535,117 bytes; 512 KiB remains an
advisory reference. ABI20/Wasm bytes are unchanged. Local18766 is updated; server49
is unchanged and all test-owned browsers/temporary services are closed.

The 2026-10-13 preparation-lifetime increment keeps a complete UV publication
graph until its replacement is ready to install. Compatible imagery-plan
refreshes no longer cancel in-flight pricing or admitted production through a
temporary empty graph. The same contract passes against source and distributed
modules; restoring the old clear fails the regression. Desktop/native/Wasm and
26 planar checks pass without compiler warnings. The core package is 535,122
bytes (advisory), with the same 189,938-byte ABI20 Wasm. Both measured memory
laps peak at 29,556,736 bytes.

Full Web remains failed at 203/204 checks with the same 2.0773px flight endpoint.
Local Tianditu flight/roam pass; oblique still fails preparation at 30.03s with
1.6704px planned error and unknown display error. Its promotion-stage group
invalidations now all correspond to retired mesh pins; demand changes can still
invalidate other groups. Shared resources remain almost full and image inputs
still wait. This fixes one demonstrated cause, not industrial acceptance or
joint resource feasibility. Evidence is under
`viewer_verify_output/uv_pricing_20261013/`; only local port18766 is updated.

## Compatibility Policy

- C++ requires C++14. During development, replaced APIs are updated directly in
  every repository consumer; legacy compatibility wrappers are not maintained.
- The current C ABI is version 20 and uses caller-owned buffers and size-tagged
  structures. Incompatible layout or semantic changes require a new ABI version;
  mismatched clients are rejected.
- Terrain service schema and media types are version 1. Unknown schema or ABI
  versions are rejected instead of guessed.
- Browser runtime and terrain Worker bundles must be deployed together. Both
  ends require the `terra.worker.v17` initialization handshake, including finite
  mesh-copy and partition-output credits, prepared UV cost sampling, model-free projection metadata, exact mixed-cut
  retention receipts and revisioned partial imagery visibility. A mismatched or unversioned Worker is rejected;
  this JavaScript protocol is independent of C ABI 20.
- Desktop viewer/nav3d adoption is separate from the SDK package. Their frozen
  baseline and globe gates remain the behavioral oracle during extraction.

### Browser visibility feedback increment (2026-10-12)

Browser Worker v15 accepts optional scene-bound visibility evidence. The WebGL2
observer uses bounded conservative queries and leaves terrain/ancestor coverage
drawn; Mini Program and unsupported backends keep geometric imagery demand.
Camera, mesh, viewport or actual coverage changes invalidate evidence. Equivalent
parent-to-child image subdivision preserves it. ABI 20/Wasm are unchanged.

Source and compressed-package contracts, desktop baseline, package/native
consumers, site and planar checks pass. Core size is 524,156/524,288 bytes.
The complete Web gate remains **142/144** because the second replay lap grows
the Wasm heap by 320 KiB; the harness completion check therefore also fails.
This is a development increment, not a fully accepted SDK release.

The local background service on 18766 has matching browser/Worker artifacts.
Live flight and roam pass the bounded checks with no blank or missing samples.
Oblique preparation still fails at 30s and adopts no completed visibility
feedback before that deadline. Conservative full-mesh feedback alone neither
fits the target quality into the existing cache nor closes the industrial
application gate. See `ARCHITECTURE.md` for fixed-scene costs and remaining work.
No server-49 deployment was performed; all test-owned automation was stopped.

### Incremental visibility and projection ownership (Worker v16)

Visibility v2 publishes partial results with a revision receipt. Retaining or
expanding immutable occluder coverage preserves proof; actual coverage loss and
query failure revoke it. Subsequent results wait for the Worker to finish the
previous snapshot. Host, client and runtime now distinguish an obsolete response
from a cancelled task: visibility rebases preserve suspended projection work;
pause releases it even between RPCs. Observer replacement cannot reuse an old
receipt revision. ABI 20 and the 187,556-byte Wasm remain unchanged.

Source/compressed contracts, desktop baseline, real WebGL, package/native
consumers, site and planar 26/26 pass. Core size is 524,169/524,288 bytes. The
final complete Web gate remains **142/144**, with 256 KiB second-lap Wasm heap
growth. The local background service on 18766 serves matching browser/Worker
artifacts. Final flight and roam pass with no blank/missing samples; an earlier
flight preparation failure is retained in the evidence and limits stability
claims. Oblique accepts eight hidden-mesh results before the sweep finishes,
but still fails the 30s deadline at about 2.125px with terrain/partition limits.
This remains a development increment. Industrial acceptance is incomplete;
no server-49 deployment was made, and all test-owned automation is closed.

### Screen-relevant visibility dependencies

Canonical UV coverage may shrink without revoking evidence only when immutable
whole-triangle bounds prove every removed portion lies outside the expanded
physical viewport. Unknown/raw coverage, near-plane intersections, incomplete
metadata, visible loss or exhausted proof work remain conservative. The browser
helper uses at most 128 CPU block projections per observer call, in addition to
the unchanged bounded GPU batch, and creates no persistent terrain copy. ABI 20,
Worker v16, Wasm and the 524,169-byte Mini Program core are unchanged.

The saved live counterexample rejects the previous implementation. Source and
compressed contracts, real WebGL pixels/revocation, desktop baseline, package
consumers, site and planar 26/26 pass. Full Web remains **142/144**, with 448 KiB
second-lap heap growth. Local flight and roam pass bounded coverage/endpoint
checks; oblique still fails its 30s preparation deadline, at about 2.014px with
214 target textures, incomplete partition handoff and 57 terrain HTTP errors.
That run accepts no visibility evidence and does not establish improved sweep
stability or overall performance. Industrial acceptance remains incomplete.
The verified local 18766 service is updated; test-owned automation is closed.
No application or data service was deployed to server 49.

### UV partition demand ownership

Display preparation and candidate handoff now explicitly own queued UV cells;
the admitted mesh footprint remains protected after production credit transfer.
Superseded visible cells are removed, wholly obsolete batches are cancelled,
and active/GPU work retains its actual completion lifetime. Empty queues skip
extra camera-path selection. ABI 20, Worker v16 and Wasm are unchanged; core
size is 524,276/524,288 bytes.

Source/compressed contracts, desktop baseline, packages, site and planar 26/26
pass. Full Web remains 142/144 with 320 KiB lap-two heap growth. Local roam
passes bounded checks; flight and oblique fail the original 30s preparation
deadline. Flight's images are resident but mesh/partition publication remains
pending; oblique also remains capacity limited with uneven visible detail.
No overall performance, visual-continuity or industrial acceptance is claimed.
See `ARCHITECTURE.md` for evidence and the remaining work. Local 18766 has
matching artifacts, all test-owned traffic is stopped, and server 49 is unchanged.

### Display preparation and exact command equality

The WebGL adapter prepares usable display inputs before issuing drawing. Exact
equivalent automatic inputs reuse the last display without a draw-only fence;
camera/material/geometry changes, fades, required visibility queries and explicit
readback still draw. The optional numeric snapshot uses reclaimable ledger credit
and weak resource identities. Shader setup, effects and diagnostics are separate
modules; presentation ownership remains an ongoing extraction. ABI 20, Worker
v16 and Wasm are unchanged. Core size is 524,244/524,288 bytes.

Source/compressed and real WebGL1/WebGL2 contracts, desktop/native/Wasm baseline,
packages/native consumers, product site and planar 26/26 pass. The final full
Web gate is **143/145**, still failing second-lap Wasm heap growth of 320 KiB
and its dependent completion assertion; later checks do not run. This is a
development increment, not a fully accepted release.

The local 18766 background service serves verified matching artifacts. Roam
passes bounded coverage/endpoint checks; flight and oblique fail their original
30s preparation deadlines. Flight has all target images but an unfinished UV
handoff; oblique accepts partial visibility feedback yet remains over its target
error under the existing capacity. No overall speedup or industrial acceptance
is claimed. Evidence is in `scene_publication_20261012/` and `ARCHITECTURE.md`;
the current architecture upgrade decisions lead `SDK_PRODUCTIZATION_PLAN.md`.
All test-owned traffic is stopped, the manual service remains running, and no
server-49 deployment was made.

### Same-view model publication and local group cadence

Model publication no longer advances the camera epoch when projection and eye
position are unchanged. Model ownership still invalidates visibility and changed
immutable resources still draw. Same-view ready terrain groups share the existing
16ms resource merge window; real input takes priority, and an upload lane that
cannot progress immediately submits usable groups to release their old owners.
GPU completion itself is not bounded by this interval. Budgets, quality, ABI 20,
Worker v16 and Wasm are unchanged. Core size is 524,234/524,288 bytes.

Source/compressed contracts, real WebGL1/2 pixels/receipts, desktop/native/Wasm
baseline, packages/native consumers, product site and planar 26/26 pass. Full Web
remains **143/145**: lap-two Wasm peak grows 384 KiB and the dependent completion
assertion fails. Local roam passes bounded coverage/endpoint checks; flight and
oblique still fail their original 30s preparation deadline. Flight's final UV
queue is empty but a terrain GPU receipt remains pending; oblique remains
texture-capacity limited with unfinished partitions and uneven visible detail.
No overall speedup or industrial acceptance is claimed. See
`display_handoff_20261012/` evidence and `ARCHITECTURE.md` for exact results.
Matching artifacts are deployed on local 18766; test-owned traffic is stopped,
the manual service remains active, and server 49 is unchanged.

## Errors And Resource Ownership

C calls return `terra_status`. Read context-specific details with
`terra_get_last_error`; never parse error text as a stable API. Memory returned
by `terra_alloc` must be released with `terra_free`. The application owns input
buffers, network cancellation, WebGL objects, credentials, and retry policy.
Context methods are not documented as thread-safe; serialize access per
`terra_context`.

`terra_retain_meshes` atomically replaces the display owner's mesh set with the
IDs actually submitted, drawn from the current candidate and previous display.
It can hold a mixed old/new cut across candidate replacement. It does not
acknowledge the whole candidate; `terra_present_frame` does that separately.
Invalid or stale retention batches leave ownership intact, and an empty batch
releases the display owner. Cached resources without either owner cannot be
re-admitted by a retention receipt. JavaScript `retainMeshes` carries the actual
draw descriptors; the Wasm adapter deduplicates and sorts their resource IDs.
The preceding retirement API and Worker protocol are removed, without aliases.

ABI 14's `model_revision` identifies prepared model content independently of
publication. JavaScript uses `modelRevision`; the preceding mesh revision name
is removed. Runtime state exposes `terrainSelection.presentedModelRevision`.
The renderer accepts immutable mesh resources through `setMeshFrame` only;
the former concatenated-array `setFrame` entry point and corresponding
`TerraAbi` array convenience methods are removed. Native C also exposes only
per-resource position/UV views; the concatenated position/UV and separate draw
queries are removed. Test-only reconstruction keeps existing parity hashes.

ABI 14 uses the last 32-bit budget field for `maximum_mesh_bytes` (JavaScript
`maximumMeshBytes`); zero selects 64 MiB. It admits unique native position/UV
payload before construction, including cache, candidate and mixed display.
State offset 40 now reports that publication's `maximum_mesh_bytes`, replacing
the removed concatenated-buffer statistic. This remains an additional native
payload sublimit; managed runtimes also charge those allocations to the shared
ledger. Neither limit measures total process memory.
`TERRA_STATUS_CAPACITY_PENDING` (9) retains the published output and its receipt.
The Worker preserves this typed status and the new request frontier; runtime
parks instead of treating capacity pressure as an ordinary retryable failure.
`terrainSelection.meshCapacityBlocked` and quality reason `terrain-memory`
expose the condition. Demand/data/ownership changes can wake work; a budget too
small for the retained display and a successor can remain limited.

Worker v9 prepares a native cut and sends metadata-only descriptors first. The UI reserves the
combined new native, missing Worker and host position/UV payload in the shared ledger before
authorizing materialization. Intermediate native selection batches create no
JS mesh copies. `TerrainWorkerClient.step` adopts the validated result into its
supplied `MeshFrames`; callers must not adopt it a second time. Direct Wasm also
reserves the complete missing payload before copying. `mesh-native`, `mesh-host`, `mesh-worker`
and in-flight `mesh-transfer` are separate ledger owners. Renderer/cache/query
and background-job borrowers retain the same allocation; frame retirement marks
it retired until its last borrower releases it. Worker termination releases
remote allocations without releasing retained host display copies.

ABI 14 exposes `terra_prepare_mesh_frame`, `terra_get_prepared_mesh_resources`,
`terra_materialize_mesh_frame` and `terra_discard_mesh_plan`. A 368-byte
`terra_mesh_plan_v1` contains its independent plan ID, unique resident/additional/
reclaimable native payload counts, frozen frame metadata and selection state.
Preparation holds reusable meshes but creates no position/UV arrays and leaves
published getters and receipts unchanged. Materialization requires sufficient
new-byte credit and the native resident cap; only success publishes the result.
Model/height changes reject stale plans. Credit refusal preserves both the old
publication and proposed cache victims. Cancellation and replacement release
plan ownership without reusing its ID, even when the next publication sequence
has not changed. Partial generation failure may retain accounted cache payload.

Worker v9 obtains combined native and JS copy credit before native materialization
and copying. Direct Wasm uses the same ordering. Native synchronous
`terra_update`/`terra_update_step` prepare and materialize in one call through
this same implementation. A managed `TerraAbi` requires the prepare/materialize
path; its low-level synchronous update helpers reject bypassing the shared ledger.
Complete-candidate production and boundary planning still need local-group
streaming before a retained display plus one replacement group's space suffices.

Capacity refusal parks work; changes to shared availability wake it through the
normal frame coordinator. Native mesh arrays also retain the ABI 14 sublimit.
Derived model metadata, topology indices, native heights/records, network
copies and auxiliary GL allocations are not covered by these mesh-copy leases.
The ledger is not a measurement of process memory or GC/driver residency.

`terra_mesh_payload_bytes` reports unique live native position/UV bytes even
before the first frame. `terra_trim_mesh_cache` releases only cache-exclusive
resources; the reported target is not a promise of how much can be released.
Worker v9 includes actual native bytes on successful and failed replies. The UI
keeps `mesh-native` production credit until the reply, reconciles surviving cache
allocations on failure and refunds only observed releases. Trim replies are
awaited before retrying admission. Worker termination closes native ownership;
retained host display copies keep their own leases. Direct Wasm follows the same
rules around mutating calls and destroys a context that exceeds its credit.
Changing ledgers is allowed only for an empty native owner with no production
credit (and no outstanding Worker mesh-copy leases). Normal runtimes bind their
ledger before loading data. The shared cap is unchanged; accounting more payload
can reveal capacity limits that were previously hidden. Local-group production
remains necessary to progress under a retained-display-plus-one-group budget.

The combined distribution includes the standalone `terra_worker.js` Web Worker.
The browser UI bundle excludes Worker execution modules. Mini Program staging
uses `node scripts/stage_sdk_js.js <output> miniprogram`; its exact dependency
list is `miniprogram_files.json`. The advisory 512-KiB reference covers that graph
plus Wasm. `worker_size` and `all_platform_size` separately report the standalone
Worker and the complete multi-platform JS/Wasm payload; these are not hidden in
the Mini Program core measurement. The browser gate executes the distributed,
minified Worker asset.

The CommonJS package `main` is the Mini Program entry in
`adapters/miniprogram/terra_viewer.js`; it uses direct Wasm and does not import the
browser Worker client or its protocol. The combined package's `browser` field
selects `adapters/browser/terra_viewer.js`, which supplies Worker creation and
recovery to the shared runtime. The generated browser bundle selects that same
entry explicitly. Low-level runtime consumers that request Worker execution must
supply its `createWorker` factory; normal browser facade consumers need no extra
configuration. Mini Program staging removes browser-only modules, while the
combined distribution retains both entries and the standalone Worker. The size
manifest measures the complete transitive graph of the actual Mini Program entry.

The browser facade also supplies the fetch request adapter by default; a custom
`request` still overrides it. The demo delegates to that adapter after its local
URL mapping. The adapter covers headers and response-body consumption with one
deadline, distinguishes `TimeoutError` from owner cancellation (`AbortError`),
and clears its timer on settlement. Terrain scheduling records explicit task
cancellation instead of guessing from error names or messages. A transport abort
that the scheduler did not request follows the normal bounded retry/failure path.
This browser module is excluded from the Mini Program dependency graph.

Exact surface measurement reads immutable position/UV components without
per-triangle typed-array copies and reuses original clip coordinates. Region
deduplication yields in batches of 64 inputs. These changes add no retained
projection cache and preserve measurement outputs and quality thresholds; they
do not by themselves bound the total oblique-view region count or planning time.

## Cache And Network Policy

The runtime bounds terrain, decoded geometry, texture, and GPU caches and
cancels stale requests. Immutable terrain records use checksum and HTTP cache
metadata. Tianditu is optional and application-owned: credentials stay in local
runtime configuration, logs and reports redact query values, and persistent
proxying or caching is disabled until the application owner reviews current
provider terms. Offline synthetic/Blue Marble-compatible fixtures remain the
deterministic automated path.

`getState().resourceMemory` reports shared admission for record-cache copies,
geometry GPU buffers, decoded imagery/GPU textures, GPU partitions, partition
output arrays and native/Worker/host mesh position/UV allocations. Reserved, resident and retired phases describe SDK ownership,
not physical residency. The envelope sums the existing cache allowances;
native heights/indices/metadata, derived caches, scratch, other network/submission copies,
auxiliary GL resources and browser/driver overhead remain outside this ledger.
It must not be presented as total process memory or a complete memory limit.

Admission includes synchronous dependent release: evicting an idle GPU geometry
can also free its owned partitions and the retired host mesh payload it borrows.
The ledger plans that closure before changing any cache, counts a shared payload
once, and protects requested keep-leases through the dependency graph. Queries,
frame owners, queued uploads and active work remain independent borrowers; their
future completion is never counted as immediately free capacity. Releasing the
last blocking borrower wakes capacity waiters even before the idle cache is
evicted. `resourceMemory.reclaimedBytes` and `dependentReclaimedBytes` are cumulative
payload refunds through ledger admission, not process-memory measurements.

GPU partition producers protect their geometry's lease while obtaining output
space. Incorrect disposal declarations fail before a new allocation is admitted;
unfunded transactions leave all proposed victims intact. Native mesh payload now
participates in shared admission. Progress with only one local replacement group's
spare capacity remains unfinished work.

## Support Boundary

Supported engineering evidence covers the pinned Docker toolchains, Linux
native package, Wasm, WebGL browser harness, terrain service contract, and
the checked-in Mini Program adapter. Report issues with SDK version, platform,
failing command, sanitized log, and generated `summary.json`; never attach
tokens or signed URLs.

The renderer prefers WebGL2 for asynchronous checked submissions. One frame's
draws and bounded uploads share a single in-flight submission, including frames
without uploads. Later display callbacks poll with zero timeout and coalesce
camera revisions; a completion check alone does not redraw an unchanged view.
Partition enqueue, CPU production and upload backpressure wake resource work,
not frame drawing. Validated GPU publication wakes presentation; proven empty
partitions also wake it without an upload. Camera updates and active fades retain
their normal draw invalidation. Pending geometry uploads use the same resource
wake contract rather than putting unchanged terrain ahead of their next batch.
Completed Worker imagery plans include their full supporting measurement
snapshot. Intermediate deltas may be ignored while retaining an older cut;
sending a delta is not acknowledgment that its revision reached the renderer.
WebGL1 retains checked synchronous uploads without equivalent queue guarantees.
Diagnostics schema `terra.performance.v3` exposes `drawSubmissionWait` for
submissions containing frame drawing (including clears/background and uploads),
and `resourceSubmissionWait` for resources without drawing. Each completed fence
is recorded once. Runtime state uses `renderer.transition.gpuSubmission.kind`
(`draw`, `resource`, or idle `null`); the preceding combined metric is removed.
The wait includes host scheduling and all preceding GPU work, not GPU execution
time alone. Initial
shader/resource setup, explicit per-frame GL diagnostics, and individual driver
allocation calls can still block. Real-device smoothness remains an acceptance
gate, not a consequence of using WebGL2.

## Final User Acceptance

Engineering completion does not wait for Mini Program hardware evidence. At
the end of the task, the repository owner manually validates DevTools, one
supported Android device, and one supported iOS device using
`testdata/miniprogram/evidence/README.md`, then runs:

```bash
bash scripts/verify_miniprogram_device_evidence.sh \
  testdata/miniprogram/evidence/local
```

Until that sign-off is supplied, the SDK may be marked engineering-complete,
but production Mini Program release approval remains pending.

### Boundary planning before mesh production (ABI 14 / Worker v9)

`terra_mesh_replacement_work_bytes` reports conservative planning scratch for a
prepared native plan and a count of old non-coverage resource IDs. Reserve this
amount before `terra_begin_mesh_replacement`; old IDs must be sorted, unique and
owned by the native presented cut. `terra_step_mesh_replacement` samples at most
four triangle boundaries per call and processes bounded event batches. Once
complete, `terra_get_mesh_replacement` returns 12-byte `{group, after, resource_id}`
records. `terra_end_mesh_replacement` releases scratch without consuming the mesh
plan; ending work is required before materialization. Discard/reset also frees it.

The shared ledger owns `terrain-boundary-work` credit until the task ends (or its
Worker terminates). No new full position/UV arrays or publication is needed to
compute these dependencies. The renderer binds the proof only to the exact old
and new non-coverage cuts in the same Worker generation. Missing or stale proof
cannot authorize partial promotion. The complete mesh algorithm is a test oracle,
not a second production implementation.

This is not yet group-wise mesh generation or a process memory cap.
An exactly unchanged cut within one native context is proven by equality of its
complete immutable non-coverage ID sets, without edge scanning or boundary work
credit. Any changed ID retains the full native dependency proof, including its
unchanged neighbours.
The event heap is built/consumed in batches. Equal-coordinate comparisons and
final grouping remain indivisible;
container allowances measure explicit work, not allocator/process RSS.

The Wasm release compiles and links with `-Oz` to keep its payload compact.
Native builds are unchanged. Numerical parity, distributed-module
contracts and the existing navigation deadlines apply to this binary; the size
optimization alone is not evidence of a runtime speed improvement.

### Local group production (ABI 15 / Worker v10)

`terra_end_mesh_replacement` now retains the completed compact member proof
while releasing boundary scratch. `terra_select_mesh_groups(context, plan_id,
groups, count, output_plan)` selects sorted unique complete group IDs from that
proof. It creates descriptors only: selected groups use target meshes and all
others keep presented meshes. Repeated trials select against the original
target; expired cached arrays may be regenerated under fresh production credit.
Invalid/stale groups cannot publish content, and a selected plan cannot start a
second boundary transaction. Model and height revisions must remain valid.

The last 32-bit field of `terra_update_state_v2` (offset 100, size still 104) is
`pending_mesh_group_count`; JS exposes `pendingMeshGroups`. A nonzero value also
clears `frame.decisions_complete`. After its presentation receipt the runtime
continues remaining work. `model_revision` identifies the desired model, so
actual immutable mesh ID sets also participate in renderer reuse, Worker
measurement/planning identities and imagery-result validation.

Both direct Wasm and Worker try the full target first, then whole safe groups
when native or shared payload admission fails. Original native/Worker/host
production credit and receipt ownership apply to the complete mixed candidate.
Unselected arrays are neither produced nor copied. Unchanged regions receive
per-resource identity proofs. Boundary scratch still covers the complete cut;
GPU/partition outputs and untracked derived models are not part of this one
production transaction. Very tight budgets can therefore retain coverage while
waiting even when one group's mesh arrays alone would fit.

### Persistent boundary continuation (ABI 16 / Worker v10)

`terra_reuse_mesh_replacement(context, plan_id, before_ids, count, reused)` checks
whether the last complete proof still applies to the prepared target and exact
submitted non-coverage cut. Model and height revisions must match. Each original
group must contain its complete old side or complete target side; a partial
mixture, missing region or extra resource is a miss. Invalid/unowned inputs are
errors. On a hit `terra_get_mesh_replacement` reads the rebased sealed proof;
finished groups become per-resource identities. On a miss callers use the normal
credited boundary task. Worker protocol remains v10 because prepared proofs and
group selection already have that protocol's wire contract.

The native context retains one compact target/proof history with weak array
references, and restores target IDs after cancellation or idle-cache reclamation.
Coverage aliases restore one native allocation per ID. It does not retain the
boundary sweep workspace or unselected arrays. A partial publication can therefore
continue the same target without another complete sweep or its scratch credit.
Changed targets still require planning; metadata/rebase allocations are not yet
included in the shared payload ledger. This is not a total process-memory or
first-sweep latency guarantee.


### Resumable first boundary sweep

The ABI 16 / Worker v10 interfaces remain unchanged. The step budget now counts
individual edge insertion, endpoint application, active-edge comparison/join,
output member, and constant-size phase transitions. Equal-coordinate endpoint
sets may yield without comparing an incomplete interval. Final grouping also
resumes across calls; partial members cannot be read or taken. Union by rank
bounds each disjoint-set lookup logarithmically, as do the event heap operations.
The C++ frame module exposes `last_step_operations()` for deterministic checks.

Input sampling still handles up to four bounded-size patches per C step. Boundary
sampling visits only the three edges, preserving full-mesh Float32 arithmetic,
height indexing, and edge order. Setup validates sorted ownership using binary
search rather than repeated complete display scans. Begin/end allocation,
metadata validation, proof rebasing, and allocator/host scheduling are not covered
by a hard elapsed-time deadline. The first sweep still reserves complete-cut
workspace; this change does not replace local dependencies or downstream output
admission.


### Joint partition output admission (ABI 16 / Worker v11)

Worker v11 adds `partition-plan`: a cancellable, resumable cost-only request
against immutable mesh content. It returns exact per-cell output payload sizes;
it does not allocate output position/UV/index arrays. The host admits CPU output
and its GPU destination in one ledger transaction before sending `partition` with
that exact credit. Host and Worker must both use v11; the C ABI remains 16.

Admission selects an affordable prefix of at most eight same-priority cells and
keeps the suffix queued. The producer no longer rejects an individually affordable
cell solely because it exceeds one third of the local partition cache. The overall
imagery planning policy and all capacity/precision limits remain unchanged.
Each result must match its admitted cell identity and byte count. Proven empty
intersections complete without waiting for a GPU upload batch.

GPU staging consumes previously reserved destination credit. Allocation failure
returns that credit to the same job for retry; cancellation cannot refund an
active producer or submitted upload before its completion/rollback receipt.
Unavailable capacity parks demand until its admission revision changes.

This closes the UV-partition producer/upload transaction only. Native group
production still needs admission covering necessary GPU geometry, UV outputs and
derived models before materialization. Cost-planning metadata, cached clipping
topology and other untracked temporary allocations remain outside this payload
transaction; it is not a process-memory or driver-residency guarantee.


### Base geometry admission before mesh production (ABI 16 / Worker v11)

The runtime now supplies `reserveMeshOutputs(packet, producerBytes)` through its
renderer contract. Before native materialization, direct Wasm and the Worker
client jointly reserve new native/Worker/host mesh payload and the exact base GPU
position/UV destinations. This is a host-side ownership change; neither the C ABI
nor Worker wire protocol changes. Headless mesh owners have no GPU destinations.

The batch checks both the geometry-cache limit and the shared ledger, selects all
victims before eviction, and borrows reused GPU entries until the renderer pins
them. Existing pending uploads must finish before their entries can be reused.
If the complete target does not fit, the existing complete-boundary-group planner
tries a mixed candidate under the same joint admission. An inseparable group that
cannot fit retains the previous display and waits for a capacity change.

A successful candidate transfers destination reservations to its upload queue.
Uploads consume these reservations without a second admission. Retryable GL
allocation failure keeps the reservation with its queued input. Discard, failed
copy/transfer, Worker replacement and context loss release unclaimed destinations;
active CPU production retains its own credit until its completion/rollback reply.
A claimed upload owns its destination independently of the closed candidate batch.

This covers base geometry only. UV partition output has its own prior joint
CPU/GPU admission, but its cost planning still follows mesh generation. UV,
derived-model and temporary/metadata costs must still enter complete terrain-group
admission before this can guarantee end-to-end progress. Index/auxiliary GL
allocations and physical driver residency are also outside this payload contract.

Target restoration also resolves a live materialized ID through the native
registry before using persistent history's weak descriptor. Trying several
replacement groups can expire an older descriptor while its regenerated ID is
still displayed. Restoring another object for that ID would duplicate payload
and invalidate ownership; the later-group continuation contract now covers this
case in direct Wasm and the real Worker under the same quota.

Imagery refinement now holds its immutable terrain cut until that planning epoch
finishes, matching the existing coarsening ownership rule. Continuous terrain
publication cannot keep replacing a partially measured target. The next epoch
adopts new meshes, and major projection/source changes still invalidate obsolete
work. Completed results keep their original mesh/view identity so a stale
snapshot cannot claim current-view precision.


### Demand-driven projection measurement

Both refining and coarsening views may use finite conservative projection bounds.
Worker scheduling tightens failing regions first and subsequently checks other
refinable bounds if shared capacity still prevents meeting the target. Several
imagery cells sharing a terrain resource schedule one measurement per tier.
Infinite near-plane bounds require clipping; real limits remain explicit after
useful refinements are exhausted. Target precision, cache limits and scenario
timeouts are unchanged. The focused scheduling gate includes deterministic safe,
local, shared-quota, genuine-limit, near-plane and repeated-resource cases; the
real Wasm contract checks safe-bound acceptance and exact fallback. This is a
planning-effort change, not an industrial navigation acceptance declaration.


Validation evidence: `viewer_verify_output/imagery_planning_20261011/`. Baseline,
native/Wasm, real Worker, JavaScript, package, site and planar gates passed without
compiler warnings. Full Web remains failed: 137/139 checks passed; repeated-view
Wasm heap plateau failed (first-lap maximum 31,784,960 bytes, second 32,112,640).
Do not label this a proved leak or waive the check without identifying its cause.

Local port 18766 serves matching rebuilt assets. Live flight preparation still
failed at 30.080s, despite a 134-image, 1.245310px plan: 24 target images missing,
27 partitions queued and 11 geometry resources awaiting handoff; covered=false.
The 375-surface planning snapshot took 2.179s versus 13.687s in the earlier live
observation; model versions and scheduling differ, so this is not a fixed-load
benchmark. Earlier flight also failed capacity admission, but finished geometry
handoff. Reduced measurement work does not establish end-to-end improvement.
Flight motion was not reached. The Web plateau and shared-resource handoff remain
open acceptance failures. Automation was cleaned up; the manual service remains
active. No server-49 deployment occurred.

### Geometry preparation without redundant draws

Geometry GPU completion now wakes the resource pump and evaluates whether a
complete candidate or independent boundary group can actually change display.
Preparing an incomplete group does not put another old-cut draw ahead of its
remaining uploads. Required UV preparation still advances; camera input,
explicit redraw and active fades remain independent. Pin release wakes resource
work. The GPU submission limit, pixel targets, capacity and scenario deadlines
are unchanged. No C ABI, Worker message or public API change is introduced.

The focused async GL test first fails against the preceding implementation and
then verifies group/whole-cut publication, input during preparation, receipt
ordering and cleanup. Full gate and deployment evidence belongs to
`viewer_verify_output/geometry_publication_20261011/`; earlier failed captures
remain in `heap_growth_20261011/` and are not overwritten or treated as passes.

### Partition group publication

UV output tasks can span several GPU batches under the shared upload allowance.
Completions commit buffers and wake resource processing. The WebGL adapter's
`PartitionPublication` records dependencies of the current display cut: every
mesh fragment in a world imagery group, each mesh's complete UV footprint, and
its resident target images. It requests drawing only when a pending group can
advance; independent ready groups do not wait for the whole view. Terrain handoff
uses the existing boundary proof and display receipt. Camera/explicit draws and
active fades keep their own scheduling. The single GPU submission bound and
16ms resource coalescing window are unchanged.

Dependency metadata shares the mesh grouping used by partition preparation. It
does not own mesh payload or GPU handles; camera/plan changes, pause, source reset
and destruction clear it. Tests cover multi-mesh groups, independent progress,
camera input while production waits, resource loss, generations and cleanup.
Unused UV output no longer redraws a height-only view. The texture level-delta
reference helper and synchronous partition oracle are test-only; runtime keeps
the cooperative partition interface.

The display receipt also releases the fixed imagery footprint used to admit a
terrain handoff. Releasing the active plan requests one presentation update so
already resident finer images can take over without another network/input event.
Repeated, paused, lost-context or destroyed-plan releases do not request a draw.
Test-only async/estimate wrappers were removed from the internal surface module;
their tests now use the same cooperative measurement/partition tasks as runtime.

### Boundary workspace admission

Boundary replacement now shares cyclic endpoints and stores event references
instead of duplicating their coordinates. It reserves one sweep workspace for
the largest input line and reuses it for subsequent lines, without additional
scan-time allocations. The owning plan releases its storage at end/cancellation;
there is no uncharged context cache. The pre-input credit remains a conservative
upper bound. Boundary tolerance, group completeness and the per-step operation
limit remain unchanged. This implementation change retains ABI 17 / Worker v12.

Edge input now uses task-owned pages of at most 1,024 edges (64 KiB), allocated
as input arrives. It no longer reserves a multi-MiB contiguous array before
processing the first surface. The last page is limited to admitted capacity,
and the conservative credit includes page-index storage. End/cancel releases
every page; this is not a persistent allocator pool. Line-event storage remains
contiguous, so this bounds edge allocation size, not all synchronous work.

Native allocation observation checks a fixed 256-surface, 192-point workload,
dense and separate lines, completion and cancellation. It includes actual vector
capacity and map allocations; it does not equate those bytes with process RSS or
Wasm heap size. The existing native/Wasm replacement contracts still validate
the produced groups. Final verification evidence is in
`viewer_verify_output/boundary_workspace_20261011/`.

The legacy concatenated-UV scan used only by frozen test oracles now belongs in
`tests/js/reference/`; an uncalled texture-path helper is removed. These internal
helpers are no longer exported by the SDK. Production imagery logic and the
public facade are unchanged. The original 512 KiB core-package gate is retained.


### Bounded terrain lookahead

A candidate waiting for GPU publication admits only one background topology
batch. Priority/camera/data work continues with zero additional topology changes
until the prepared result is consumed by the next publication. Refused production
keeps this window closed; a successful admission or Worker recovery reopens it.
Obsolete-view replacement requires a coherent cut and the existing ownership
receipt, not completion of all future refinement. Pixel targets, memory limits,
C ABI 17 and Worker v12 remain unchanged. Full evidence and known failures are
recorded in `viewer_verify_output/terrain_publication_window_20261012/`.

Validation: baseline, native/Wasm/Worker contracts, release packaging and planar
checks passed. Full Web remains 138/140 because the replay heap plateau fails
(256 KiB between lap peaks). Live roam completed; flight and oblique each timed
out in preparation before motion. Neither showed mesh-production admission
refusals in this capture, but continued progress is not scenario acceptance.
The core package is 524,192 bytes; the local manual service remains on 18766.


### Actual topology change credits (ABI 18 / Worker v13)

The update-state word at byte 60 now reports `topology_change_count`: actual
splits and coarsenings performed by that native call, including dependency changes
before a complete priority scan publishes a new cut. Struct sizes and the
independently versioned incremental layout remain unchanged. The global ABI and
Worker handshake reject prior bundles; no legacy optional-export fallbacks are
retained for the required imagery, terrain-budget and quality functions.

A pending publication receives one cumulative topology allowance. Only reported
mutations spend it; height preparation and priority-only work retain the unused
allowance across asynchronous continuations. Once spent, camera/data/priority
work can continue with zero changes, and the next candidate consumes this model
without adding a batch. Unknown failed native work and capacity refusals close
the window conservatively. Successful admission and Worker recovery reset it.
This replaces the earlier one-call window. It does not replace byte admission
or prove that every indivisible boundary group fits the total memory limit.

Verification: a fresh native baseline, reproducible Wasm, real Worker contracts,
standalone release consumers, product site and planar Web checks passed without
compiler warnings. Core size is 524,169 bytes (512 KiB limit); Wasm is 188,702
bytes. Full Web remains 138/140: the replay heap plateau and its aggregate fail
(128 KiB between lap peaks). The overall release gate has not passed.

After local deployment on port 18766, one live run per scenario retained the
30-second preparation deadline. Roam passed with 72 motion samples and no sampled
blank/missing textures. Flight timed out before motion: imagery met 1.25px at the
deadline, but GPU/frame work had not stabilized. Oblique also timed out before
motion: GPU/UV queues were idle while an imagery measurement job was still active
at 18,334ms age; 56 currently desired terrain requests had returned HTTP 404.
Neither failed scenario recorded mesh-production admission refusal. These results
do not establish complete flight/oblique acceptance or continuous pixel coverage.
Evidence and cleanup proof: `viewer_verify_output/terrain_change_credit_20261012/`.

### Worker task dispatch

Worker work slices now yield through an owned MessageChannel where available,
with timer tasks for hosts lacking that capability. Channels are created lazily,
reused during active work and closed when the pump exits, including cancellation
and failure. Work limits, control priority, fairness and ABI 18 / Worker v13 are
unchanged. No dispatcher lives in the demo and no idle timer or port is retained.

The saved 374-mesh oblique snapshot produced the same 104,603 regions and result
digest in all initial browser comparisons: timer runs took 11.67s and 11.55s,
versus 4.75s with message tasks. This is an isolated measurement comparison, not
end-to-end navigation acceptance. Evidence: `viewer_verify_output/measurement_dispatch_20261012/`.

The production dispatcher replay took 5.01s versus 12.11s with the timer control,
with identical steps, regions and digest. The largest observed generator step
was 21.3ms, so the 4ms checkpoints are not a hard bound on every operation.
Native/desktop baseline, reproducible Wasm, real Worker, package/site and 26
planar checks passed without compiler warnings. Core size remains 524,169 bytes;
the standalone Worker is 120,850 bytes. Full Web remains 138/140 because its
replay heap plateau fails (192 KiB between lap peaks); release acceptance fails.

One live run per scenario followed the unchanged deadlines. Roam passed with
70 motion samples and no sampled blank/missing textures. Flight and oblique
timed out before motion. Flight still awaited geometry/GPU publication after
imagery planning completed. Oblique retained an active 17.9s measurement job,
seven queued UV partitions, 19 staged transition textures and five groups blocked
by capacity. Its shared ledger held 8.3 MiB of retired mesh payload; 56 desired
terrain requests returned 404. No mesh-production admission refusals occurred.
Local deployment is verified on 18766; all test-owned access is stopped. These
results require further work on measurement volume and resource-holding lifetimes.

### Block-local measurement refinement

The Worker now reuses already measured projective regions when tightening the
remaining whole-block bounds of an immutable mesh/view. UV identity guards reuse;
foreign summaries fall back to full measurement. Published metadata is immutable,
and old measurement references are dropped as each mesh completes. No persistent
triangle cache, extra geometry copy or mesh owner is introduced. ABI 18 / Worker
v13 and the precision/resource limits are unchanged.

All 104,603 SSE regions in the 374-mesh saved snapshot match full remeasurement;
101,784 projective objects are reused. The complete Worker/Wasm replay decreased
from 8.87s to 7.15s with identical final quality and capacity limitation. Its
2.8827px achievable error remains above the requested 1.25px; this is not a target
quality pass. Evidence: `viewer_verify_output/imagery_epoch_20261012/`.

The fresh native/desktop baseline, actual Wasm/Worker contracts, package/site
checks and 26 planar checks passed with zero compiler warnings. Full Web still
failed the existing heap-plateau gate (138/140 checks; lap peaks differ by
128 KiB). Core size is 524,169 bytes, standalone Worker 121,765 bytes and Wasm
188,702 bytes. These are built development artifacts, not a passed release gate.

Each deployed live scenario ran once with its original deadlines. Roam passed
with 70 motion samples and zero sampled blank/missing textures; preparation,
motion and settlement took 12.41s, 8.01s and 5.53s. Flight reached motion after
26.12s preparation but failed settlement at 30.01s, leaving root coverage after
seven boundary/mesh capacity refusals. Oblique timed out in preparation at
30.10s with ongoing measurement, queued UV output and capacity-blocked texture
groups; 7,507,500 bytes of retired host mesh payload remained held. The live
working sets differ across runs, so their timings are not a controlled comparison.
Visible replacement progress, full memory ownership and heap plateau remain
open. Local assets on 18766 match this build; test-owned browsers, profiles,
servers and containers are closed, and the manual background service remains.

### Coarsening after publication refusal (ABI 19 / Worker v14)

An expanded frustum can expose more existing leaf geometry than fits the next
publication. Blocking all topology after admission refusal also blocked the
coarsening needed to shrink that candidate. The runtime now runs bounded
coarsening-only model work while retaining the submitted display, then retries
production if the model changed. It does not admit more refinement, enlarge the
resource limits, lower the target error, or release display meshes before a
receipt. An unchanged recovery parks until input or capacity changes. Normal
refinement resumes after successful publication.

Recovery completion also rechecks capacity released while the Worker was busy.
A deterministic delayed-reply test reproduced the missed notification before
this change and proves the subsequent production wakeup. Initial live evidence
before this completion check is retained under `after-before-wakeup/`; final
validation is recorded separately against the final frozen source tree.

The 40-byte update budget has `coarsening_only` at offset 32 (zero/one). ABI 19
rejects older binaries/layouts. Worker v14 reports the refused model revision;
both direct and Worker paths use the same recovery contract. Worker-specific
view-rebase policy now lives in its adapter and shares projection math with
surface measurement, keeping it out of the Mini Program direct-runtime graph.

The deterministic Wasm regression uses checked-in records as synthetic global
heights, not a real global DEM. Frustum expansion exposes 743 draws from a
391-draw display; frozen retries cannot reduce them. Thirteen bounded recovery
batches reduce the candidate to 179 draws and native additional payload from
15,100,800 to 6,992,700 bytes, preserve the submitted frame and resume refinement
after publication. This is a publication-progress contract, not visual quality
or live-flight acceptance. Evidence: `viewer_verify_output/terrain_pressure_20261012/`.

Final frozen-tree results: baseline, real Wasm/Worker contracts, package/consumer
verification and all 26 planar checks pass without compiler warnings. Wasm is
188,849 bytes; the core package is 524,087 bytes and the separate Worker is
122,255 bytes. The core has only 201 bytes remaining under its unchanged limit.
Full release remains failed: Web passes 138/140 checks, with heap plateau and
its summary failing. The second replay lap peak exceeds the first by 262,144
bytes; successful packaging is not release acceptance.

Local live scenarios use the original 30s phase limit and 8s motion. Flight
passes (28.85s preparation, 2.61s settlement), with one boundary refusal followed
by 19 bounded recovery batches and 312 topology changes; displayed sequence 39
is retained throughout recovery. Roam passes (12.49s preparation, 5.10s
settlement). Both report zero sampled blanks/missing coverage and continue
terrain publication. Their camera-to-submit window P95 values are 323.8/38.0ms
under software GL, not hardware acceptance or a controlled version comparison.

Oblique preparation fails at 30.05s before motion. Its imagery job remains in
partition planning (22.32s old), the resource ledger is nearly full, and
12,012,000 bytes of retired host/Worker mesh payload remain held. No production
refusal occurs, so this run does not exercise the recovery mechanism. Oblique
planning/ownership, heap plateau and the remaining P0–P4 work are still open.
Service 18766 serves matching final browser/Worker/ABI 19 assets; no application
updates were deployed to server 49. Test-owned pages, processes, containers,
profiles and temporary servers are closed; the manual background service stays.

### Native imagery region reuse (ABI 19 / Worker v14 unchanged)

Complete projective-region errors now belong to the native controller's owned
measurement snapshot. Ancestors containing a whole region reuse that error;
partly intersecting cells still use the original projective clipping. Children
reuse their reference-filter measurement instead of evaluating it twice. No
extra region vector, cross-view cache or mesh owner is added. New snapshots
recompute the values; caller input, precision target and source schema stay intact.

Evidence: `viewer_verify_output/partition_fit_20261012/`. The fixed saved oblique
snapshot returns identical 412 tile/error records and quality metadata with old
and final Wasm. Sequential replay takes 7.15/5.11s, native planning/input handling
2.42/0.44s, and native continuation peak 68.84/5.22ms. Initialization still reaches
58.67ms. This single offline pair is not browser or device performance acceptance.

Baseline, 28 native SDK contracts, real Wasm/Worker tests, reproducibility,
package consumers and 26 planar checks pass with no compiler warnings. Wasm is
189,046 bytes; core size is 524,284 bytes, only four bytes below the unchanged
512KiB limit. Full release remains failed: heap plateau and its summary fail
(138/140 recorded Web checks pass; later sections do not run). The second-lap
peak is 262,144 bytes higher. Successful packaging is not release acceptance.

Local service 18766 serves this Wasm with matching JS/Worker assets. Live flight
and roam pass, with zero sampled blanks/missing coverage and continued terrain
publication; their preparation/settlement times are 29.23/2.38s and 11.72/5.18s.
Software-GL camera-to-submit window P95 is 336.5/113.5ms. Oblique preparation
still fails at 30.01s: an imagery epoch finishes with 145,015 regions at 14.16s,
then another displayed model needs measurement; the last job is 6.56s old and
the ledger is nearly full. No controlled live comparison or memory-leak claim
follows from these different worksets. All test-owned resources are closed,
the manual background service remains, and server 49 was not deployed to.

The next visibility investigation is recorded in `SDK_PRODUCTIZATION_PLAN.md`:
surface measurement includes frustum-visible back faces that the renderer culls.
This change does not remove them. Active measurement memory, synchronous
initialization, retirement ownership, heap plateau and P0–P4 acceptance remain open.

### Surface measurement facing (ABI 19 / Worker v14 unchanged)

Imagery preview and measurement now share the terrain renderer's CW front-face
rule. Derivative/position intervals reject proven back-facing blocks; precise
measurement rejects back-facing triangles in uncertain blocks, keeping a rounding
margin. Shallow blocks retain compact conservative UV envelopes. This does not
provide occlusion culling or a total active-measurement memory bound.

Evidence is in `viewer_verify_output/surface_facing_20261012/`. A fixed saved
snapshot reduces 104,603 regions to 50,953 and sequential replay from 5.13s to
3.46s, while retaining the target error and texture capacity. Both versions
remain capacity-limited. Independent clipping on real terrain rejects no visible
front face; five WebGL comparisons preserve 40,903 covered pixels exactly.

Desktop baseline, native/Wasm and compressed-module contracts, package consumers
and 26 planar checks pass, with no compiler warnings. Explicit imports keep all
capabilities within the unchanged core limit: 524,219/524,288 bytes. Wasm remains
189,046 bytes. Full Web release still fails heap plateau (139/141 recorded checks;
second-lap peak grows 131,072 bytes, later checks do not run).

Local 18766 is updated. Bounded flight/roam checks pass with zero sampled blanks
or missing coverage; post-motion settlement is 3.55/4.48s. Software-GL camera-to-
submit window P95 is 339.9/38.7ms. Oblique preparation times out at 30.15s despite
completed planning: partitions, GPU completion and texture transition capacity
remain pending. These checks do not establish industrial-grade smoothness or
memory stability. Test-owned traffic is stopped; the manual service stays active.
No server-49 deployment was performed. P0–P4 remain incomplete.


### Preserve demand during native cut rebuilding (ABI 20)

Native imagery quality now distinguishes temporary root coverage from a usable
partial cut. Worker continues rebuilding without replacing active texture demand
or producing partitions for those roots. Useful partial refinement and finalized
capacity coarsening still publish. All consumers require ABI 20; Worker v14 and
the 48-byte quality layout are unchanged. The synchronous planner already returns
completed cuts. Native, actual Wasm and Worker regressions cover the transition;
the former Worker fails the new demand-publication contract.

Full CMake/desktop baseline, native/Wasm, minified modules, package consumers and
26 planar checks pass with no compiler warnings. Explicit dependency imports keep
all features within the fixed 512KiB core limit: 523,930 bytes; Wasm is 189,099 bytes.
Full Web release still fails heap plateau (139/141 recorded checks, second-lap
peak growth 262,144 bytes); later checks are not executed. Evidence is under
`viewer_verify_output/imagery_rebuild_20261012/`.

Local 18766 serves matching ABI 20 JS/Worker/Wasm assets. Roam passes with zero
sampled blanks/missing coverage and 4.49s post-motion settlement. Flight preparation
fails at 30.12s despite settled imagery: terrain and submission work remain.
Oblique preparation fails at 30.07s with 49 target textures unavailable and 33
partition cells queued; its capture retains large low-detail areas. Neither failed
preparation entered its motion phase. This increment does not establish industrial
navigation readiness or a controlled speedup. Test-owned resources are closed,
manual service stays running, server 49 is unchanged, and P0–P4 remain incomplete.

### GPU resource progress during texture transitions (ABI 20 unchanged)

Fades and pending terrain handoffs now share the existing 16ms resource
coalescing window when the current camera is already presented. New camera/model
versions, explicit draws and ready geometry groups retain priority. This avoids
inserting full old-terrain draws before uploads needed to finish a transition;
one GPU fence, upload limits, memory budgets and quality targets are unchanged.
The window is not a hard limit on GPU completion time. Deterministic lifecycle
tests and an actual WebGL2 pixel/fence test cover this arbitration; the old
renderer fails the new regression.

Evidence: `viewer_verify_output/gpu_progress_20261012/`. Desktop baseline,
native/Wasm, source/minified contracts, package consumers and 26 planar checks
pass without compiler warnings. Unchanged C++ builds are reused. Core size is
523,864/524,288 bytes; Wasm remains 189,099 bytes. Full release remains failed:
140/142 recorded Web checks pass, heap plateau grows 196,608 bytes on the second
lap, and later sections do not execute. Successful packaging is not acceptance.

Local 18766 is updated. Flight/roam preparation takes 26.31/8.61s and post-motion
settlement 2.60/3.45s, with terrain publication and zero sampled blanks/missing
coverage. Both endpoints meet the imagery target; the flight start is terrain-
budget limited. Camera-to-submit P95 is 337.5/74.7ms under software GL. Oblique
preparation fails at 30.00s before motion: work is idle and target images are all
available, but the capacity-limited cut reaches 2.883px rather than 1.25px.
It has 51,214 measurement regions and 134 selected textures, with the shared
ledger near its limit. These live runs are not a controlled speed comparison.
Quality allocation, retirement ownership, heap plateau and full P0–P4 acceptance
remain open. All test-owned resources are closed; the manual service stays
running and server 49 is unchanged.

### Transfer owned imagery measurement snapshots (ABI 20 unchanged)

The C adapter reserves converted region/hull arrays to their validated sizes and
moves them into the controller. C++ `begin/plan` now take their owned snapshot by
value; lvalue callers retain input isolation. No duplicate controller region copy
or persistent scratch pool is added. Native C++ clients rebuild with the header;
C ABI 20 and Worker v14 stay unchanged.

Evidence: `viewer_verify_output/heap_ownership_20261012/`. Allocation tests cover
transfer, caller mutation, replacement, completion and cancellation; the former
implementation fails the duplication regression. Fixed oblique replay preserves
all 381 texture/error records and quality metadata, with Wasm heap peak reduced
from 49,807,360 to 35,454,976 bytes (28.8%). This does not establish a live speedup,
fully bounded initialization or complete active-memory accounting. Separate
allocator diagnostics identify warming native caches during repeated navigation;
the strict heap plateau assertion is unchanged. Diagnostic exports are not in
the package or deployed Wasm.

Full CMake/desktop baseline, 28 native SDK contracts, Wasm parity/reproducibility,
source/minified contracts, package consumers and 26 planar checks pass without
compiler warnings. Wasm is 188,029 bytes; core size is 522,794/524,288 bytes. Full
release remains failed: 140/142 recorded Web checks pass, heap plateau grows
327,680 bytes on the second lap, and later sections do not run.

Local 18766 is updated. Flight/roam pass bounded checks with zero sampled blanks
or missing coverage and 2.36/3.78s post-motion settlement; both endpoints meet the
imagery target. Preparation takes 27.32/11.32s; flight starts terrain-budget
limited. Software-GL camera-to-submit P95 is 350.5/104.4ms. Oblique preparation
fails at 30.01s before motion: all target images are ready and work is idle, but
the budget-limited cut reaches 2.932px rather than 1.25px. These live runs do not
establish a controlled speedup or industrial navigation readiness. All test-owned
resources are closed, the manual service remains running, and server 49 is
unchanged. Heap stability, quality allocation and full P0–P4 remain incomplete.

### Browser encoded imagery residency (ABI 20 unchanged)

Fixed-size globe tiles now retain encoded Blob content and mipmapped GPU data;
CPU bitmaps close after the upload receipt. Bounded fetch/decode admission and
atomic resident credit cover source changes, cancellation, failure and offline
context recovery. Only one recovery decoder runs at a time. Browser composition
owns this policy; Mini Program and planar images keep their canvas backend.
Imagery/shared budgets remain 96/168 MiB. The browser module is excluded from the
Mini Program graph, and there is no second imagery planner.

Evidence: `viewer_verify_output/encoded_residency_20261012/`. Desktop baseline
(reusing the unchanged main CMake build), native/Wasm parity/reproducibility,
source/minified contracts, package consumers and 26 planar checks pass without
compiler warnings. Planar checks now use the public browser Viewer entry. The
real WebGL2 PNG fixture preserves north/south pixels across context loss with one
HTTP request total; its resident charge is 351,237 bytes instead of 611,668 bytes.
This is a per-resource result, not a process-memory or navigation speed claim.
Wasm remains 188,029 bytes; core size is 523,589/524,288 bytes. Full release remains
failed: 141/143 recorded Web checks pass, the second-lap heap plateau grows
327,680 bytes, and later sections do not execute. No quality or timeout gate was
relaxed.

Local 18766 is updated. The recorded live run passes roam with zero sampled
blanks/missing coverage, 15.51s preparation and 5.61s post-motion settlement;
endpoint imagery reaches 1.225px. It publishes seven terrain updates; software-GL
camera-to-submit P95 is 106.3ms. Flight and oblique fail the unchanged 30s
preparation deadline before motion. Flight still has terrain requests and
geometry/texture uploads pending. Oblique has 32 unready target images; GPU and
partition work continues, with available targets increasing 159 to 183 during
the final 2.5s. Larger texture capacity does not establish coordinated convergence
or a deadlock. These trajectories precede the planar-only factory guard; their
source hashes and deployed bundle are retained, while final globe contracts,
public planar checks and deployed assets are verified separately.

Test-owned resources are closed and the manual service remains running. Server
49 is unchanged. Bounded unpublished work, terrain/texture quality allocation,
heap stability and full P0–P4 acceptance remain open.

### Bound browser decoding by GPU demand (ABI 20 unchanged)

Browser globe downloads now publish encoded content without eagerly decoding.
One decode/ready slot feeds the admitted GPU batch and overlaps the next decode
with an accepted upload. Upload rejection retains the ready slot; cancellation
after staging closes that input without affecting the next image. Each asset
permits only one outstanding upload. Obsolete unsubmitted pixels close while
their Blob remains reusable. Source changes and context recovery preserve receipt
ownership. The imagery model, source adapters and memory/quality limits are
unchanged; the Mini Program canvas backend does not acquire browser decoders.

Evidence: `viewer_verify_output/presentation_work_20261012/`. An eight-image
download backlog with a stalled GPU keeps only its upload input and the next
decoded image. The former implementation fails before an upload consumer exists.
Real WebGL2 confirms two-image overlap bounded at 524,288 decoded bytes, correct
pixels and offline restoration with two requests total for two images. This is
an input-payload bound at the default batch size, not a browser process-memory
bound or proof of faster navigation. Larger configured batches retain their own
byte/object limits.

Desktop baseline (unchanged main CMake build reused), native/Wasm contracts,
source/minified tests, release consumers and 26 public planar checks pass without
compiler warnings. Wasm remains 188,029 bytes; core size is 523,789/524,288 bytes.
Full release remains failed: 141/143 recorded Web checks pass, repeated-navigation
Wasm heap grows 262,144 bytes on the second lap, and subsequent harness sections
do not execute. No heap, quality or time threshold is relaxed.

Local 18766 serves the verified final bundle. Bounded live flight and roam pass
with zero sampled blank/missing coverage, respectively 23.15/15.71s preparation
and 2.83/4.39s post-motion settlement. Their final imagery errors are 1.090/1.225px;
flight starts terrain-budget limited. Software-GL camera-to-submit P95 is
318.9/71.5ms, not a device acceptance result. Oblique fails preparation at 30.11s
before motion: the 214-texture plan is budget-limited to 2.125px, with image
uploads and transitions still pending. Over the last 2.1s, ready demand images
increase from 171 to 193; sampled decoded pixels stay at or below 524,288 bytes
in all three runs. This bounds staging but does not establish complete quality
convergence, lack of flicker, or a controlled speedup over prior runs.

All test-owned automation is stopped; the manual background service remains
running and server 49 is unchanged. Quality/work allocation, heap stability,
independent hiking/elevation, weak-network and real-device acceptance remain
open; the overall P0–P4 goal is not complete.

### Share retained terrain boundary inputs (ABI 20 unchanged)

Local replacement proofs sample/store an immutable resource only once when the
same ID exists in both old and target cuts. Shared edges participate on both
sides; the proof still contains both memberships and retains neighbour/seam
dependencies. Changed resources take the full path. Cancellation releases all
task-owned pages. The conservative full-cut admission bound remains unchanged;
this introduces no persistent scratch cache. Native C++ packages include the
new `surface_replacement_plan::retain` method; C ABI 20 and Worker v14 are stable.

Evidence: `viewer_verify_output/retained_boundary_20261012/`. The retained-input
allocation fixture peaks at 3,521,688 instead of 6,995,096 bytes, with 296,961
instead of 493,569 operations. Mixed inputs preserve planar and longitude-seam
groups; cancellation/restart preserves published mesh content. An offline
old/new Wasm replay retains all 58 complete proofs and resource sets, reducing
continuation calls from 19,383 to 13,004 and heap peaks from 25,886,720 to
24,379,392 bytes. These are fixed-workload results, not a device FPS claim.

Full CMake/desktop baseline, native/Wasm parity and reproducibility, source/minified
contracts, package consumers and 26 public planar checks pass without compiler
warnings. Wasm is 188,318 bytes; the core is 524,078/524,288 bytes. Full Web release
still fails: 141/143 recorded checks pass, second-lap heap growth is 327,680 bytes,
and later sections do not run. No quality, memory plateau or timeout gate was
relaxed.

Local 18766 serves final assets. Flight/roam pass bounded checks with zero sampled
blank/missing coverage and 3.21/4.49s settlement; preparation takes 24.89/17.56s.
Their endpoint imagery errors are 1.090/1.225px. Flight starts terrain-budget
limited; software-GL camera-to-submit P95 is 329.4/60.8ms. Oblique still fails
30.02s preparation before motion: the 214-image plan reaches only 1.951px and
terrain handoff, partitions and images remain pending. Its ready demand images
increase 144 to 154 during the last 1.9s. All scene samples stay within 512 KiB
decoded imagery. This does not establish complete oblique quality convergence,
pixel continuity or a controlled navigation speedup.

Test-owned automation is closed, the manual background service remains running,
and server 49 is unchanged. Coordinated quality/work admission, native cache and
heap stability, independent hiking/elevation, weak-network and real-device
acceptance remain open. The full P0–P4 objective is not complete.


### Prepare CPU resources while GPU submissions complete (ABI 20 unchanged)

Browser image decoding and UV partition preparation now run on resource wakes
before the renderer polls a pending GPU submission. One decode/ready slot and
one partition production/ready job bound CPU work ahead of uploads; all existing
resource credit, generation and cancellation rules remain in force. GPU drawing
and uploads still share one in-flight submission. The canvas backend and
CBDAM/imagery model, source adapters and quality limits are unchanged.

Evidence: `viewer_verify_output/cpu_gpu_overlap_20261012/`. The old renderer
fails the blocked-draw partition regression. The real WebGL2 fixture receives
images during an unrelated draw, prepares exactly one bitmap while that draw is
held, and uploads only after its receipt. Two-image upload overlap stays within
524,288 decoded bytes; orientation and offline restoration pass with two HTTP
fixture requests total. This proves the dependency and staging bounds, not a
navigation speedup or browser process-memory ceiling.


Desktop baseline (unchanged main CMake artifacts), native/Wasm parity and
reproducibility, source/minified contracts, package consumers and 26 planar
checks pass with no compiler warnings. Wasm stays at 188,318 bytes; Mini Program
core is 524,203/524,288 bytes. Full Web release remains failed at 141/143 checks:
the second navigation lap grows Wasm heap by 393,216 bytes, blocking later checks.
No quality, heap or deadline threshold was relaxed.

Local flight/roam pass with zero sampled blank/missing coverage, 24.58/14.45s
preparation and 3.42/4.73s settlement; final imagery errors are 1.090/1.225px.
Software-GL camera-to-submit P95 is 337.3/70.4ms, not a device acceptance result.
Oblique fails at 30.14s before motion. Its partition work is drained at the last
observation, but image uploads/transitions and terrain/texture capacity limits
remain; the 214-texture plan reaches 2.014px rather than the 1.25px target.
Sampled decoded pixels stay within 512 KiB in all three scenes. Actual traces
confirm preparation during GPU waits, but do not prove a controlled speedup.

The final bundle is deployed to local 18766; test-owned resources are stopped
and the manual service remains running. Server 49 is unchanged. Quality/work
allocation, heap stability, hiking/elevation, weak-network and real-device
acceptance remain open; P0–P4 are not complete.


### Read C ABI arrays without hidden payload allocation (ABI 20 unchanged)

Array getters now borrow their stored vectors, validate the output capacity,
and copy directly into caller storage. Their previous nullable conditional
expressions copied the whole vector even during size-only or rejected reads.
No ABI layout, resource lifetime or public signature changes. Six getter paths
are verified with existing diagnostic storage: zero payload allocation, stable
size/error codes, unchanged rejected output and repeated content, including
128 KiB of imagery descriptors. First-use diagnostic strings retain their
existing small allocation behavior.

Evidence: `viewer_verify_output/workset_budget_20261012/`. The old implementation
fails allocation tracking; the new native contract passes. A fixed-view imagery
replay also establishes a distinct remaining capacity limit: this planner needs
404 tiles/134.7 MiB of RGBA8+mips alone for about 1.249px in the sampled oblique
view. That exceeds the current 96 MiB imagery budget before staging or encoded
sources. Desktop cache admission/accounting differs, so speed-only changes or
simple 64px sub-tile paging cannot establish a complete solution. No memory,
quality or deadline threshold is changed by this release increment.


Full CMake/desktop baseline, native/Wasm parity and reproducibility, source and
minified contracts, package consumers and 26 planar checks pass without compiler
warnings. The fixed-view old/new Wasm comparison preserves all five cuts and
quality reports. Wasm is 187,556 bytes (762 fewer); core is 523,441/524,288 bytes.
Full Web still fails at 141/143: lap-two heap grows 393,216 bytes, blocking later
sections. This release does not claim overall memory stability or navigation
performance has been fixed.

Local 18766 has the final Wasm and bundles. Flight/roam pass bounded coverage
and endpoint-quality checks with 27.53/21.38s preparation, 2.78/5.77s settlement
and zero sampled blank/missing coverage. Software-GL camera-to-submit P95 is
329.5/131.4ms; endpoint imagery errors are 1.090/1.225px. Oblique fails at 30.02s
before motion: its 214-texture plan reaches 1.948px, while terrain capacity,
image/partition/GPU progress remain unresolved. All scene samples retain the
512 KiB decoded-pixel bound. Test-owned resources are stopped, the manual
background service remains running and server 49 is unchanged. Next work must
compare geometric texture demand with actual rendered visibility; 404 planned
tiles are not a proven lower bound for pixels after terrain occlusion. Heap
stability and the remaining P0–P4 requirements are still open.


### Relative-coordinate visibility bounds (ABI 20 unchanged)

Conservative projection error now follows the shader's relative addition before
its matrix product. World-sized coordinates that cancel no longer receive a
world-sized addition allowance. Near-plane uncertainty, pixel padding, depth
margin, asynchronous query ownership and invalidation policy are preserved.
A real WebGL control exercises a hidden surface whose Float32 coordinates cancel
at magnitude 2^20. No quality, cache capacity or timeout is relaxed.

Local UV clipping and fixed-snapshot capacity tools were also added. The local
UV generator is not enabled in the distributed runtime: its conservative
rectangles still require 388 target images in the frozen oblique scene, compared
with the ideal oracle's 265. The image-only path costs about 134.5 MiB with the
proposed staging envelope, above the 96 MiB budget. This release does not claim
the oblique capacity or navigation problem is solved. Evidence:
`viewer_verify_output/conservative_uv_capacity_20261012/`.

Validation: the warning-free CMake/desktop baseline passed, as did source and
minified visibility/Worker/renderer/runtime contracts, standalone package
structure, the actual Wasm Worker contract, rounded-partition/cancellation unit
checks and the focused real-WebGL fixture. All 26 planar checks passed. Wasm
remains 187,556 bytes, ABI 20; Mini Program core remains 524,234/524,288 bytes.
The full Web gate still fails at 143/145 recorded checks: the second-lap Wasm
high-water mark rises by 327,680 bytes (320 KiB), failing memory plateau and its
dependent completion check. Later sections do not run. This increment does not
resolve memory stability or establish overall P0–P4 acceptance.


### Bounded transient browser imagery inputs (ABI 20 unchanged)

Uploaded browser globe images now retain only mipmapped GPU content. Encoded
Blobs and decoded pixels belong to a bounded input/decode/upload pipeline and
are released on successful GPU completion. For 256-pixel tiles, all encoded
requests and pending inputs share a 2 MiB envelope; the existing imagery and
shared-ledger limits still include their bytes. Temporary pipeline waiting does
not trigger capacity-driven coarsening. Obsolete unsubmitted inputs retire;
cancellation/source changes hold credits until actual work ends.

Context recovery re-fetches coverage and the actual displayed cut through the
normal source/admission/scheduler, including fine images no longer in the coarse
target. An unavailable source is degraded and retryable; offline GPU recovery
is no longer guaranteed. Planar/canvas image ownership is unchanged. Entry-count
planning and full geometry/UV/imagery group feasibility remain open.

Evidence: `viewer_verify_output/transient_imagery_20261012/`. Saturated-input,
late cancellation, source switch, decoder/upload failure, historical-cut recovery
and retry contracts pass. Real WebGL2 verifies unchanged PNG pixels and restored
orientation, four total requests for two images including recovery, a 2 MiB
input high-water bound and 512 KiB decoded overlap. GPU-only residency is 349,524
bytes per 256-pixel texture, with zero retained encoded bytes after completion.

The full warning-free CMake/desktop baseline and native/Wasm parity, source and
minified contracts pass. Wasm remains 187,556 bytes, ABI 20. Core package size is
524,283/524,288 bytes (5 bytes remaining). Full Web still fails at 143/145 recorded
checks: the second-lap Wasm heap peak rises 393,216 bytes (384 KiB), failing memory
plateau and its dependent completion check; later checks do not execute. No
quality, memory or deadline threshold has been relaxed.

The offline expanded-triangle visibility prototype remains diagnostic only:
355 target images still require a conditional image-only peak of 123.5 MiB,
over 96 MiB, before its costly duplicate query inputs. It is not deployed in the
runtime graph and does not solve oblique residency. Local 18766 serves the verified artifacts; server 49 is unchanged. All 26 planar
checks and installed consumers pass. Flight/roam pass bounded live checks with
24.15/11.50s preparation, 2.22/4.21s settlement, 1.0904/1.2246px endpoint error and
zero sampled blank/missing coverage. Both finish with no encoded/decoded inputs.
Oblique still fails at 30.10s preparation, limited to a 214-image/1.8393px plan,
with two UV cells queued and GPU/work pending. Across the three runs input
high-water stays within 2 MiB and decoded pixels within 512 KiB. Terrain HTTP
errors are 3/13/57; these live timings do not establish a controlled speedup or
industrial performance. Test-owned traffic/automation is stopped; the manual
background service remains running. P0–P4 remain incomplete.


### Reuse source terrain geometry for imagery cells (ABI 20 / Worker v17)

Capable WebGL2 contexts use original CBDAM vertices/UVs and per-cell source
triangle indices. Cell transforms and half-open internal boundaries are applied
to a common centroid highp UV in the fragment shader. Low-precision and WebGL1
contexts retain geometric clipping; fragment highp alone is not enough for MSAA
edge correctness. Worker v17 carries the representation through prepared and
resident partition pricing, production and whole-cut budget fitting. Old Worker
pairs are rejected. Upload admission counts only actual nonempty buffers.
Cells beyond `2^19 / tile_size` scale retain geometric clipping and interpolate
normalized cell UV, avoiding source-UV quantization at deep imagery levels. This
choice is included in cost/cache identity and does not reduce imagery LOD.
Source formats, terrain topology, imagery SSE and memory limits are unchanged.

The frozen oblique case has 511 cells across 171 meshes: partition output falls
from 5,088,552 to 4,117,512 bytes, removing 64,248 interpolated vertices. Submitted
triangles increase about 4.7%, so this is not an asserted GPU speedup. Actual
source-depth visibility, capacity planning and full-group admission remain open.

Warning-free CMake/desktop baseline, native/Wasm parity, prepared/Worker cost
contracts and source/minified contracts pass. Real WebGL2/4xMSAA tests verify
silhouette, partial coverage, draw-order-independent cell boundaries and original
source depth across three projections and eight subpixel sliver phases. Removing
centroid in an isolated mutation fails the sliver coverage test. WebGL1 and forced
low-precision WebGL2 retain their geometric clipping path. The full Web gate
passes 144/146 recorded checks, still failing the second-lap Wasm heap plateau
(+327,680 bytes / 320 KiB) and dependent completion check; subsequent harness
checks do not execute. No memory, quality or deadline threshold was relaxed.

Wasm remains 187,556 bytes / ABI 20; the minified core is 524,242/524,288 bytes.
Evidence: `viewer_verify_output/source_uv_20261012/`. P0–P4 and overall industrial
navigation acceptance remain incomplete.

### Atomic browser imagery production groups (ABI 20 / Worker v17 unchanged)

Browser imagery now reserves every missing destination of an eligible visible
sibling group before the first fetch. Existing GPU content is reused at its
measured size, and a rejected group neither starts partial I/O nor partially
evicts the cache. Independent roots retain first priority. Delayed retries use
the same group admission. Queued credits are released on pause/source change;
running fetch, decode and upload keep their charges until actual completion.
Following groups wait for admitted production to finish without triggering
capacity-driven display coarsening; a persistent refusal after that work ends
still enters the existing capacity recovery path.

Completed body assembly refunds its excess credit while retaining the next
decode's pixel destination, so competing allocations cannot strand decoding
after download. That headroom remains through the GPU receipt. Successful
upload still drops the Blob/pixels and retains only the GPU image. The existing
aggregate encoded input and decoded overlap bounds remain enforced. Cache byte
statistics include unspent production headroom during preparation.

This is conservative production admission, not minimum-byte target planning:
each unstarted group member holds a full envelope, and the fixed entry/transition
policy remains. Shared pipeline workspace and joint terrain/UV/imagery/display
admission are still required. The portable group module is currently consumed
by the browser encoded adapter; Mini Program behavior is unchanged. The full
P0–P4 objective remains active.

Final validation: warning-free desktop/native baseline and native/Wasm parity,
source and exact compressed group contracts, installed package consumers and
26 planar checks pass. Final Web remains 144/146 with a 256KiB second-lap heap
peak increase and dependent completion failure; later checks do not execute.
Final local flight/roam reach 1.0904/1.2246px in 2.31/4.99s after motion, following
21.91/10.44s preparation. Oblique still fails at 30.09s preparation with a
214-image/1.8393px plan. Sampled coverage does not prove per-frame continuity;
network/cache variation does not establish performance improvement. Retired
mesh ownership and all remaining industrial requirements are still open.

The deployed local service uses the final browser source, unchanged Worker v17
and 187,556-byte ABI20 Wasm. Core remains 524,242 bytes under the unchanged
524,288-byte limit. Evidence: `viewer_verify_output/imagery_groups_20261012/`.
Test-owned traffic and automation are closed; no server-49 deployment occurs.

### Shared browser imagery production workspace (ABI20 / Worker v17 unchanged)

This supersedes the per-destination production envelopes described above.
Browser imagery reserves a group's missing GPU destinations together with one
reusable serial production workspace. Fetch assembly, retained Blob and decoded
pixels borrow that workspace; later stages do not compete with other owners for
already-funded capacity. Additional download/decode overlap requires additional
admission within both the imagery limit and the shared resource ledger.

For 256px images, the initial workspace is 1MiB, the aggregate input bound is
2MiB and decode/upload overlap remains at most two 256KiB bitmaps. The active
workspace may grow to 2.5MiB. Source retirement returns unused credit only;
outstanding input, decode and upload retain their shares through actual completion.
Idle workspaces release their free credit. GPU destinations and CPU production
are reported as `imagery-gpu` and `imagery-production`; a destination reservation
is not proof that an image has been uploaded. Encoded-store `pipelineBytes`
includes live and retired workspaces, all charged to the local imagery budget.

Production staging no longer uses the fixed transition-entry fraction. Target
selection still uses the existing entry/target reserve policy; local visible-UV
selection, joint geometry/UV/imagery/display admission and memory plateau remain
required work. ABI20, Worker v17 and the Mini Program image path are unchanged.
The source and exact compressed contracts, warning-free desktop/native/Wasm
baseline and 26 planar checks pass. Real PNG/WebGL completes five requests
(root plus four children) within exactly 2,796,196 bytes and returns all CPU
production credit after upload. Full Web remains 144/146: second-lap Wasm heap
peak grows 327,680 bytes and the dependent completion check fails; later checks
do not execute. Core remains 524,242/524,288 bytes, Wasm 187,556 bytes.

Local flight/roam prepare in 21.36/10.55s and settle in 2.46/4.98s at
1.0904/1.2246px, with zero sampled missing/blank coverage and zero final CPU
production bytes. Oblique still times out at 30.06s preparation: 214 images
plan 1.8448px but the display has not converged. Retired meshes and heap plateau
remain unresolved. Live terrain HTTP errors are 3/17/56; these runs do not
establish controlled performance improvement or per-frame continuity.

Navigation peak accounting now includes separately owned production space;
its deterministic scenario contract verifies the total without double counting.
The live traces above precede that reporting-only correction, so their old
`maximumTextureAccountedBytes` field excludes pipeline space. Full condition
snapshots and the shared ledger retain the correct bytes. Final source assets,
package and cleanup evidence are under
`viewer_verify_output/shared_workspace_20261012/`; deployment is local 18766
only, with server 49 unchanged. Overall release acceptance remains incomplete.


### Production-driven image-group admission (ABI20 / Worker v17 unchanged)

Eligible image groups now retain only request metadata until a network slot
and input capacity permit production. At that point all missing sibling GPU
destinations and the required shared workspace are reserved atomically.
Members of an already started group keep their unstarted destination credits;
queued groups and independent roots no longer pre-allocate future GPU targets.
Obsolete unsubmitted inputs retire before the next price calculation. Active
fetch/decode/upload ownership still survives cancellation until completion.
A large group's refusal remains temporary while another admitted group can
finish; it must not trigger immediate display coarsening.

The regression rejects the prior eager-reservation implementation. Source,
exact compressed modules and real WebGL serial production/recovery pass.
Target selection still uses the fixed entry/target reserve policy. This is
not the complete geometry/UV/imagery/display transaction or oblique feasibility
solution. Evidence and final local deployment checks are recorded under
`viewer_verify_output/demand_admission_20261012/`.

Warning-free desktop/native/Wasm baseline, source and compressed contracts,
installed consumers and 26 planar checks pass. Full Web remains 144/146 with
a 262,144-byte second-lap heap increase and dependent completion failure; later
checks do not run. Wasm stays 187,556 bytes and core 524,242/524,288 bytes.
Local flight/roam prepare in 22.15/11.10s and settle in 2.30/2.13s at
1.0904/1.2246px with zero sampled blank/missing coverage. Flight preparation
still reports terrain-budget limitation; endpoint quality is ready.

Oblique still times out at 30.12s preparation with a 214-image/1.9479px plan,
pending GPU/quality/frame work and 16 UV cells (oldest about 5.77s).
Its outstanding GPU reservations are one image / 349,524 bytes. Twelve current
demand groups contain 29 images with no cached or active member; the snapshot
does not identify which group owns the single remaining reservation. This does not prove total
memory improvement: the shared ledger is 176,129,186/176,160,768 bytes, and the
old/new runs have different worksets. Retired meshes, heap stability, joint
admission and overall industrial acceptance remain unresolved. Terrain HTTP
errors are 3/11/53; imagery errors zero. Final source assets and cleanup are
verified only on local 18766; server 49 remains unchanged.


### Complete UV publication groups (2026-10-12)

The shared WebGL adapter admits complete missing GPU footprints and one
reusable CPU workspace. Ready geometry/images are borrowed; submitted display
ownership remains receipt-driven. Terrain handoff completions and queue
replacement are reconciled with existing credits. This does not yet jointly
admit terrain and image downloads with UV/display production.

Desktop/native/Wasm, source and compressed contracts, and planar checks pass.
The core package measures 531,103 bytes with standard Terser compression; the
512 KiB reference is advisory. Actual standard-compressed package contracts,
native/Wasm parity and reproducibility pass (`package-policy.log`); Wasm remains
187,556 bytes. Web remains 144/146 due to second-lap Wasm peak growth of
393,216 bytes and dependent completion.
Flight/roam finish at target quality; oblique still times out at the unchanged
30s preparation deadline. This is an engineering increment, not an accepted
industrial SDK release. Evidence, deployment and cleanup are recorded under
`viewer_verify_output/partition_groups_20261012/`; only local port18766 is updated.

### Price imagery candidates before publishing request demand (2026-10-12)

Worker request demand now waits for the current UV fit to finish. Pending cost
work preserves the previous demand; fitted incremental cuts can still publish
before global planning completion. The regression contract uses the real UV
cost algorithm and fails against the prior implementation.

Desktop/native/Wasm, source/distributed-module contracts and all 26 planar checks pass. Core size
remains 531,103 bytes under the advisory size policy; Wasm remains 187,556 bytes,
ABI20, and the standalone compressed Worker is 124,686 bytes. Full Web remains
144/146 because second-lap Wasm peak grows 327,680 bytes. Flight/roam complete
with target-quality endpoints and zero sampled blank/missing counts; oblique
still times out at 30.23s. Fitted incomplete cuts still alternate during budget
balancing, so the change does not establish demand stability or industrial
readiness. Evidence is in `viewer_verify_output/demand_epochs_20261012/`.
Only local18766 is updated; no server49 deployment.

### Price complete Native imagery exchanges (2026-10-12)

The Native planner prices the full donor/coarsening plus target/refinement
exchange before altering topology. Impossible exchanges retain useful detail;
feasible exchanges remain bounded and withhold donor-only intermediate demand.
Native and real Wasm single-step regressions reject the previous implementation.
This is not joint imagery/terrain/UV/display byte admission.

Desktop/native/Wasm and source/compressed contracts pass without compiler
warnings; all 26 planar checks pass. Core size is 533,485 bytes (512 KiB advisory)
and ABI20 Wasm is 189,938 bytes. Full Web remains 144/146 due to 393,216-byte
second-lap heap growth and dependent completion failure. Flight/roam reach target
quality; oblique still fails preparation at 30.02s with a 1.9479px plan and unknown
display error. Measurement-preview demand reversals also remain observable
during flight. Industrial acceptance remains incomplete. Evidence, deployed
asset identities and cleanup are in `viewer_verify_output/imagery_exchange_20261012/`.
Only the persistent local18766 service is updated; server49 remains unchanged.

### Separate spatial demand from camera measurements (2026-10-12)

The portable imagery demand merge policy now retains applicable image work
across camera/model publications while tracking measurement freshness separately.
Current bounds can authorize coarse coverage during ascent; late fitted results
can advance unmet demand without undoing that proof. Provisional near-plane
measurements can still tighten while the spatial cut is retained. The regression
observes in-flight request identity and rejects the old preview replacement.

Warning-free desktop/native/Wasm, source/compressed contracts, and 26 planar
checks pass. Core size is 534,815 bytes under the advisory size policy; ABI20
Wasm stays 189,938 bytes. Full Web remains 144/146 due to 393,216-byte second-lap
heap growth and dependent completion. Flight/roam finish at target quality;
oblique still times out at 30.00s with a 1.8448px plan and unknown display error.
One bidirectional tile replacement remains observable in the final flight
trace. Global demand stability and industrial acceptance remain incomplete.
Evidence, including the corrected near-plane case, final deployment and cleanup,
is in `viewer_verify_output/demand_ownership_20261012/`. Only local18766 is updated.
