# Terra SDK Architecture

ABI43/Worker41 now share the candidate transaction between Direct-Wasm and
Worker execution. Validation status, constrained transition guarantees and
remaining industrial oblique latency are recorded in `SDK_PRODUCTIZATION_PLAN.md`.

Runtime cleanup drains independent owners before reporting the first failure.
ABI producer budgets retire before cancellation; independently allocated ABI
buffers and the native context must both confirm disposal before refund.
An uncertain native free/delete poisons the ABI and is never retried. Worker41
uses a fatal control packet without a byte receipt; the client refunds only
after actual platform termination. A failed termination retains producer credit.
See `SDK_TEARDOWN_OWNERSHIP.md` for Direct behavior, tests and remaining scope.

## Shared candidate transaction and local host turns

`adapters/wasm/mesh_candidate_production.js` owns production admission, boundary
proofs, private imagery forecasts, nested complete-group reselection and commit.
`LocalTerrainExecution` supplies direct ABI operations; `TerrainWorkerClient`
supplies RPC operations. Local execution borrows private native models for UV
pricing, then adopts the credited host arrays. Neither adapter commits before
consumer arrays, models and membership have validated. Rejected candidates
release their private work while the displayed cut remains owned.

Both runtime paths use `ImageryPreparation` for projection, native imagery
planning, UV fitting and continuation after publication. Renderer callbacks no
longer perform synchronous projection for the production Direct-Wasm runtime.
The explicit headless fake-ABI tests can still omit imagery capabilities.
Mini Program loading and execution require no Worker, MessageChannel or DOM.

Local execution amortizes small iterator checkpoints within the existing 4ms
cooperative host window. That deadline spans successive candidate forecasts as
well as mesh preparation. Once consumed, a real host task yields to input and
rendering. The browser entry supplies a MessageChannel task, closing both ports
on delivery or cancellation; the shared runtime's fallback uses timers without
browser dependencies. Cancellation resolves waiting tasks in either adapter. This
avoids paying the browser's timer floor for every cheap native planning round.
It changes neither topology allowances nor image/terrain errors or capacities.
Planning diagnostics include stage, cumulative slice work and local host wait.

Real-Wasm contracts cover refusal, invalid transfer before commit, prepared UV
reuse, scale changes, progressive coverage and destruction ownership. Browser
navigation exercises Worker faults, Direct-Wasm faults and Direct-Wasm without
injected faults, each retaining the original phase deadlines and precision tests.

## Imagery footprints exclude disjoint and duplicate coverage

Ready ancestors can overlap resident child footprints on the same mesh even
when the requested imagery cells form a cut. Display preparation now expands
only the outer footprints of that union. It retains every global image goal,
so finer ready images and unfinished old fades still subdivide the result.
The rule applies per immutable mesh and is independent of request order.

The convex UV hull/rectangle intersection also tests the rectangle's U and V
axes. Testing only hull-edge normals admitted disjoint coarse rectangles beside
triangular meshes. During zoom-out those false cells could submit the whole
mesh with unrelated coarse texture bindings. Positive-area intersections remain
visible; edge-only contacts contribute no textured area. Source regressions
cover coarse/fine readiness, fades, request order, distant goals and thin valid
intersections. No error threshold, capacity, texture topology or resource owner
changes. The experimental removal of whole-mesh clipping was not adopted.

## Ordinary terrain coarsening uses the requested error

CBDAM refinement and ordinary coarsening now use the same configured error,
as in the desktop selector. A parent already below that error can replace its
optional finer children after zooming out; the previous 75% coarsening threshold
could retain those children indefinitely at an unchanged camera. Persistent
queues, dependency protection and bounded mutation/priority windows still apply.
The renderer retains the old surface until its complete replacement is presented.

Capacity-driven exchanges keep their separate 75% loss guard when exchanging
detail that does not meet the target. Returning to a target-compliant parent is
also admissible there. Neither policy increases the configured error or grants
unfunded resources. Native regressions cover repeated zoom returns with ample
capacity, one-mutation windows and stationary stability, plus the existing
capacity-constrained exchange cases. Exact set equality in the controlled
zero-height fixture is not proof of a unique minimum cut for real terrain;
browser motion, joint capacity and endpoint precision remain acceptance gates.

Imagery uses the same rule: ordinary merging accepts a parent whose measured
error meets the requested target, including equality. Previously split nodes
no longer request refinement at 80% of that target. History still orders required
refinement, and capacity exchanges retain their separate 80% loss guard and
complete donor/target transaction. Reference-index reclamation pins exactly the
remaining above-target frontier. Regressions cover repeated returns, the exact
threshold, bounded one-step continuation and stationary stability. Exchange
fixtures use donors that still need refinement, so their atomicity checks cannot
be satisfied by independently legal ordinary coarsening.

## Terrain precision recovery uses bounded production

Recovery no longer demands room for three complete preferred mesh generations
plus the entire remaining image target before attempting a local replacement.
After a relief surface has complete, tightened imagery pricing, the runtime
funds its current image continuation and reopens terrain selection at the
configured target. This policy change allocates no mesh payload and refunds no
display owner. Restoration retains the configured topology, priority and time
window, including the native bounded defaults. An initial one-mutation override
serialized refinement into excessive publication rounds and has been removed;
actual group admission remains the allocation authority. Emergency coarsening
also retains its normal window.

The existing production pipeline remains the admission authority: height
scratch/output, native meshes, host copies, boundary work, renderer destinations,
UV and image groups must obtain real credit before allocation. It can select
complete replacement groups while old display ownership survives until receipt.
There is no substituted `3 * byte-delta` estimate or uncharged speculation.

A failed restoration backs off below the actual displayed footprint as well as
the unresolved view's previous relief ceiling. Using only the larger unproduced
target could otherwise reduce the quota by tiny amounts without changing the
already smaller display. Joint terrain/imagery settlement ends restoration;
a new camera clears the previous view's recovery history. Unknown or still
refinable imagery pricing cannot reopen restoration. These changes keep ABI43,
Worker40, configured capacities and error thresholds unchanged.
The first restoration at a new camera captures the retained finite working
quota before reopening the preferred target. Otherwise a subsequent refusal
would compare against a cleared recovery ceiling and propagate `NaN` into the
mesh budget.
At the minimum relief floor, a refused restoration still revokes the reopened
larger quota. The refusal compares its next quota with the currently open quota,
not just the previous floor. Otherwise it would report no useful reduction and
leave `restoring` active at an unfunded target. A real-ledger runtime regression
checks that this refusal schedules relief publication without refunding any
existing owner, and that another refusal at the unchanged minimum does not
advertise further progress.

Zero-change lookahead does not spend the next topology window. Previously its
stored zero suppressed selection just like a positive mutation count, relying
on an imagery-demand resumption event to clear it. An already priced surface
has no such event and could keep publishing a coarse, budget-exhausted model.
Positive lookahead changes, failed windows (`Infinity`), an unfinished target
or a held candidate replacement still suppress the next selection's topology
credit. Retiring a held renderer candidate does not authorize expanding its
already prepared successor; that successor must first pass production admission.
A deterministic runtime regression covers the already-priced zero-change case;
candidate replacement/refusal, unpriced and partial-target contracts preserve
their existing ownership and publication limits.

## Vertical capacity evidence joins reference demand and production outcomes

`scripts/compare_vertical_capacity.js` joins a completed vertical round trip,
fresh-core terrain references and imagery references on their exact surfaces.
It verifies the complete sample ladder, configurations, public views, error
thresholds, terrain capture identity and Wasm identity before comparison. It
rechecks final production diagnostics instead of trusting a `ready` label.
Display membership is compared by spatial keys, not counts; a different valid
retained cut is reported without failing precision/capacity acceptance.
Quota-only profile changes reuse the same references; capacity checks use the
production terrain quota and observed imagery grant, with original reference
preferences retained in the report. The initial texture preference is advisory:
it may grow only after a shared-ledger grant. The comparison separately reports
that preference, the current granted share and its maximum ceiling. Missing
observed grants remain unknown; neither a ready flag nor potential future growth
can substitute for them. Revoked grants are no longer counted. Local payload
fit still excludes workspace/transition reserves and is not joint feasibility.
A focused ladder may reuse a larger reference run, provided all its poses match;
unused reference samples are disclosed rather than counted as tested stages.

The output separates configured terrain capacity, the current reduced working
quota, texture payload capacity, production precision, and reference source
limits. Shared final/peak observations and timings remain separate evidence.
Neither the sum of local payloads nor a successful local comparison proves
joint steady-state or transition capacity. These fresh references use the
production algorithm and do not prove a unique or globally minimal cut.
Reference imagery uses reference terrain, so differences from production image
membership cannot alone identify an imagery scheduler defect. Browser JavaScript
equivalence is not independently certified by the report join.

Use the existing bounded benchmark first, then run the offline reference chain:

```bash
node scripts/benchmark_terrain_reference.js --report <vertical/report.json> \
  --output <terrain-reference> --records <captured-records.json> --surfaces
node scripts/benchmark_imagery_reference.js --report <terrain-reference/report.json> \
  --output <imagery-reference>
node scripts/compare_vertical_capacity.js --production <vertical/report.json> \
  --terrain <terrain-reference/report.json> --imagery <imagery-reference/report.json> \
  --output <capacity-comparison>
```

All output directories must be new. Terrain-reference exit 2 means collected
with precision or its fixed terrain quota unmet/unknown. Imagery-reference exit
2 means precision unmet; its initial texture preference comparison is advisory,
since that command has no production grant. Completed reports remain usable
when they meet the next command's input requirements. Exit 1 is a collection or
evidence failure. Changing a quota does not change either reference demand.
The comparator emits v2 `report.json` and `steps.csv`; exit 2 includes missing or
insufficient observed imagery grants, and exit 0 means its local checks passed,
not SDK release acceptance.
No command in this offline chain downloads images or changes the manual service,
and uncaptured terrain data fails instead of becoming no-data.

## Stationary imagery demand finishes measurement

Passing conservative screen-space bounds previously stopped measurement until
capacity pressure requested tighter estimates. The same stationary surface could
therefore retain different image demand depending on pressure history. The
renderer now requests full measurement refinement after interaction stops as
well as under pressure. While interaction is active, passing bounds retain the
fast coverage path. Changing that policy wakes imagery planning even if the
camera did not change in the final interaction event.

Worker planning uses its existing bounded projection continuations and immutable
measurement reuse. An admitted candidate may still publish complete conservative
coverage before refinement finishes; it must not claim final planning readiness.
Direct-Wasm now uses the same bounded preparation engine and stationary
refinement policy. A stationary plan with refinable measurements is
reported as `measurementPending`, not ready, settled or resource-stable. Vertical
capacity classification waits for that work as well.

This closes the pressure-dependent measurement stopping rule, not all target
normalization. Capacity-exchange hysteresis, capacity-limited cuts and
group admission during terrain recovery remain separate contracts. No resource limit,
error threshold, native ABI or Worker protocol changes with this policy.

## Reference demand and configured terrain capacity are separate results

The vertical-scale probe records the configured native terrain mesh quota as
well as renderer geometry, texture and shared-memory limits. The fresh-core
terrain reference computes its cut without production quotas, then reports its
physical mesh bytes, configured quota and byte shortfall separately. Precision
success cannot imply capacity success: an undersized or unknown quota yields
exit status 2 while retaining the completed reference and exact surface capture.
Changing that quota must not change the reference cut or captured surface hash.

The current oblique preparation reference needs 10,201,620 mesh bytes including
mandatory roots, above the Web default of 8,388,608. This establishes a mismatch
for that reference, not a global optimality proof. Fully measured imagery on
those surfaces needs 43,690,500 bytes including physical roots and fits the
50,331,648-byte texture quota. Neither comparison accounts for all other owners
or transition overlap. Shared-budget feasibility, pressure-independent target
normalization and incremental recovery remain required before changing defaults
or claiming industrial navigation acceptance.

## Texture protection has one complete identity

Texture protection includes displayed images, roots, transition siblings and
the missing children of an admitted production frontier. Previously the base
store compared its partial protection set before the produced-image store added
those children. Refreshing an unchanged frontier therefore changed the reported
protection revision and invalidated capacity refusals on every refresh. Eviction
could also run before the complete producer protection was installed.

`TextureStore.refreshProtection()` now assembles base and producer protection
through `protectRequests()`, updates the capacity of the complete set, and only
then evicts and compares identities. Produced stores still retire obsolete input
owners and preserve future group children before insertion. A revision changes
only when the final protected membership changes; actual ledger releases and
other admission-context changes remain independent wake-up events.

The regression uses the actual encoded store, ledger and UV admission context.
Repeated refreshes preserve the context and prospective child protection, while
a real demand change invalidates it. This prevents a specific false retry epoch;
it does not establish convergence of the native planning/reclamation pipeline or
prove that the shared capacity can restore the configured terrain precision.

## Image recovery waits for funded production

`RequestScheduler.active` includes a request whose admission just failed until
its resolved task drains in a later microtask. Image pressure previously treated
that slot as a live producer and deferred terrain relief. Callback-entry tracing
reproduced repeated refusals with active scheduler slots but zero input jobs,
image reservations or uploads. Between callbacks the active count returned to
zero, which hid this starvation in ordinary frame snapshots.

Produced-image pressure and optional-share retraction now wait on actual input
jobs, owned image destinations, decoder work and resource submission receipts,
not active/queued scheduler entries. Successful admission establishes input and
destination ownership before starting network I/O; cancellation retains those
owners until the producer stops. The existing current-view, measured-demand,
terrain/UV handoff and reclamation guards remain in force. The regression uses
the real request scheduler and image scheduling path: a denied request must
notify recovery while its scheduler slot still exists, without starting I/O or
refunding the displayed surface. Funded destinations and uploads still defer.

## Image borrowers follow funded UV successors

An image admission group can borrow an unproduced UV destination from a terrain
forecast. A later publication of the same immutable mesh replaces that forecast.
Previously the group treated the closed predecessor as missing output even when
the current mesh transaction had already funded the identical destination. It
discarded its admitted image/UV work and repeated pricing.

`PartitionGroups` now resolves a retired dependency against the current mesh and
forecast owners, after validating the unchanged geometry cache entry, partition
map, generation and publication footprint. A successor must actually own pending
credit for that exact mesh/cell; a matching model revision or cell name alone is
insufficient. The borrower then follows that owner through production, when
`take()` moves pending credit into the producer. Resident output satisfies the
dependency directly. No live successor and no resident output still invalidate
the group and require admission. Image demand and source identity checks remain.

The focused regression fails before the repair and verifies that funded
replacement preserves the existing group, pricing result and credit, that
claiming the successor's output does not cancel the borrower, and that genuine
loss of the destination still cancels it. This addresses ownership continuity;
it does not eliminate repeated terrain publications or establish pressure-
independent target convergence. Skipping a frame solely on `modelRevision` is
unsafe because progress and complete presentation metadata have different
contracts. Integrated convergence and capacity restoration remain separate gates.

## Optional retained depth participates in shared reclamation

The display target retains color/depth/stencil samples so visibility queries can
continue without redrawing terrain. It is an optional cache: normal drawing can
issue the same conservative queries against the default framebuffer. Previously
its admission could evict terrain/image caches while its own lease could not be
reclaimed. The last failed oblique preparation retained 8,294,400 bytes here.
That observation identifies competing ownership, not proof of the whole stall's
cause. A real WebGL regression independently reproduces image-cache eviction.

Retained-target allocation now uses only immediately free shared capacity and
waits for pending reclamation. An idle target exposes a synchronous victim;
busy, retiring and unpublished targets expose an asynchronous reclamation owner.
Pressure cancels pending publication or retires the current target. Storage stays
charged until the existing GPU submission receipt, context loss or explicit
teardown drain. Failed fences retain their charges for the next valid receipt.
No private fence, polling loop, larger budget or precision change is introduced.

Dropping retained samples clears the optional draw-command cache and wakes a
normal draw. The observer's independently validated visibility evidence and
pending queries survive; unknown geometry is still conservative. The real-GPU
contract covers image admission, busy/pending/failed-fence reclamation, proof
preservation, sample gaps, color equality and cleanup. Repeated normal draws may
cost more than retained observation under pressure; integrated latency and full
terrain/imagery convergence still require their separate acceptance checks.

## Image pressure distinguishes draw receipts from uploads

Produced-image pressure previously waited for every outstanding GL submission.
A display-only batch owns no resource allocation and does not promise progress
for an unfunded image group. Its repeatedly renewed fence could therefore defer
terrain recovery or optional image-share retraction despite idle image producers.
The admission guard now waits for resource batches, including an upload queued
behind a display batch. Display receipts and their live ownership remain intact;
the normal ledger, publication and cancellation rules still control refunds.

The regression uses the real submission queue and GL submission objects. Before
the change a pending display prevents pressure feedback; afterward it permits
feedback without invoking the display receipt or releasing its allocation.
Queued/active uploads continue to defer feedback until completion. Retraction of
a spent optional share likewise changes its planning allowance without refunding
the live image destination. This fixes a continuation classification, not the
remaining demand-normalization or whole-terrain-quota recovery policy.

## Order-independent surface derivative bounds

Camera-independent surface blocks now enclose each derivative component by its
minimum and maximum over all member triangles. Their midpoint and radius replace
the previous first-face anchor and maximum distance from that face. The original
scheme could charge the full slope range on top of its largest slope; identical
triangles in a different order could therefore request different image levels.
The radius includes both endpoints after rounding. Its six-component norm bounds
the residual matrix's Frobenius norm, and the existing projected interval/facing
proofs remain conservative. Construction reuses the same four numeric arrays;
retained metadata, batching and resource quotes are unchanged.

An analytic 0.6/1.4 slope fixture now gives the correct 280px/UV upper bound in a
400px viewport without a camera-dependent triangle scan. Reversing face order
preserves the summaries. Regression coverage checks derivative enclosure,
perspective/near-plane clipping, globe offsets, shared layouts, facing and exact
measurement reuse. Direct rendering still tightens an ambiguous block containing
a hidden high-density face before accepting its precision.

On identical captured surfaces and cameras, fresh native planning using only
finite bounds (exact fallback for infinite bounds) changes the level-10 image
demand from 111 to 56, and oblique preparation from 299 to 243. Fully tightened
reference sets remain exactly identical at 36 and 123 images respectively.
These are no-network demand diagnostics, not production transition or timing
acceptance. Conservative demand still exceeds the reference; pressure-triggered
measurement and terrain quota recovery remain separate open issues.

Final packaged vertical replay has 30 ready, two terrain-capacity-limited and one
source-limited endpoint, with no timeouts. It still retains 73 versus 97 target
images at the same level-10 down/up pose. Full Web fails 250/252 at ordinary
oblique preparation: fully tightened imagery meets SSE but four target images
remain blocked by shared capacity while terrain is below target. The network
scenario is not reached. This change is not a release acceptance; local manual
service assets remain unchanged. See the productization plan for exact evidence.

## Complete terrain publication under boundary pressure

A complete successor has an atomic replacement certificate: all old members
remain displayed until all new members can replace them together. Native seam
comparison is required to split that certificate into independent local groups;
it is not required to publish the full certificate.

Candidate production still prefers the funded boundary stage and local groups.
If the unproduced boundary workspace prevents admission, `MeshFrames` also prices
the complete successor without that optional workspace. Native/host/GPU output,
UV pricing and destinations, and old display ownership retain their real grants.
The candidate must subsequently pass its normal imagery admission before commit.
If that admission fails, late group selection must acquire and finish a native
boundary proof; an unfunded proof discards the private candidate and preserves
the old display. No partial publication is inferred from an atomic certificate.

The host/client contract covers a full successor that fits while boundary work
does not, and a later imagery refusal whose partial fallback remains unfunded.
It checks publication order, immutable loans, copy reuse and complete cleanup.
The renderer contract separately uses real geometry/UV admission: 60 bytes of
old GPU ownership plus the full new destinations fit in 316 bytes, whereas the
512-byte seam workspace does not. The resulting 228-byte allocation still owns
the old display and rejects a competing allocation that exceeds the shared cap.
This corrects a false prerequisite, not whole-quota recovery or the remaining
industrial navigation acceptance. ABI43/Worker40 and error/budget policy remain
unchanged.

## Terrain recovery uses the measured image demand

A complete imagery plan may meet pixel error with conservative projection
bounds while keeping many unnecessary fine images resident. Those images need
no download, so their producer cannot report pressure. If the terrain quota has
already been reduced, the full restoration quote can then remain unaffordable
without ever asking the imagery planner to tighten its bounds.

On a refused restoration quote, `retryTerrainPrecision` now requests the existing
bounded measurement refinement when the current demand is refinable. The same
camera request is idempotent and reuses exact measurements. It changes neither
error targets nor the shared limit and grants no terrain space. Coarser imagery
must finish its real presentation/retirement before any recovered capacity can
be used. Fully measured demand and provisional candidate admission retain their
existing rules; a provisional cut cannot restore the whole preferred quota.

The runtime contract uses the renderer's real refinement request/coalescing
method and verifies that repeated pressure starts it once, keeps resident bytes
owned, and restores terrain only after an actual refund. A fixed-camera,
fixed-52-mesh browser diagnostic reduces 132 target images to 46 by tightening
49 conservative measurements. Both image errors meet 1.25px; the terrain cut
does not change. This isolates excess demand, not a full navigation acceptance.
Cached images can remain resident afterward and become reclaimable normally.
Whole-generation restoration pricing and integrated capacity acceptance remain
separate requirements.

## Local imagery continuation before terrain growth

`TerrainDemand` gates bounded terrain lookahead on the current image group's
actual admission, including camera/source/frame validity. It no longer asks the
shared ledger to fit every outstanding final image before that admission. A
complete candidate has already priced its geometry, UV and one rolling image
group; requiring the whole future viewport again can prevent a valid exchange
while the previous display remains owned. Final target bytes stay visible in
the resource demand and do not become a claim that precision is ready.

The image store funds complete groups and protects both the target and the
display. A two-group regression fits the final working set inside the same
shared limit, but cannot hold both old parents and all new children together.
The first group proceeds; deleting its old cache key does not fund the second
until the retained display receipt releases the actual allocation. The second
group then finishes without overspending or forgetting the remaining target.
Stale pricing, unknown candidate footprints and genuine group refusals still
stop further terrain growth. Every producer continues to require owned credit.

Whole-quota restoration also distinguishes provisional continuation from final
pricing: `retryTerrainPrecision` waits when the image quote carries an admission
receipt for an unfinished plan. A coarse intermediate footprint cannot authorize
restoring the preferred terrain quota. The runtime regression reproduces that
premature restoration while retaining the complete-demand recovery/wakeup cases.
This does not replace `TerrainCapacity`'s whole-generation restoration quote
after a real production refusal. That policy and integrated navigation/precision
acceptance remain separate unfinished work.

## Imagery projection, policy and admission lifetime

The Worker retains an immutable camera/mesh snapshot across bounded imagery
slices. Its planning policy is live: each resumed request supplies the current
texture/draw/partition limits. Freezing those limits with the camera could return
a completed 147-image plan to a request for an already granted 151-image budget,
preventing further share growth. Policy changes invalidate incompatible native
input or UV pricing, while preserving reusable projection measurements. A source
descriptor or device-pixel-ratio change invalidates the projection itself.

Partition retirement is a different event. Its admission revision announces
that previously blocked work may be affordable; it does not change the spatial
input or policy. Such receipts no longer cancel an unfinished native task or UV
pricing iterator. The current funded work finishes and can publish, then one
continuation consumes the latest admission revision, resets native partition
refusals and reuses unchanged input. Actual capacity changes still cancel
incompatible work immediately. No grant is returned before its existing receipt.

Deterministic handler tests cover policy growth/shrink, pixel-ratio invalidation,
continuous retirement during input and UV pricing, coalesced retry, and resource
release. The source and compressed Worker contracts exercise the same behavior.
This fixes task lifetime errors; integrated timing and capacity acceptance remain
separate gates. ABI43 and Worker40 wire layouts are unchanged.

## Shared boundary admission (ABI43)

The replacement proof stores one boundary for an immutable mesh present on both
sides of a terrain publication. Admission now uses that same input identity:
`terra_mesh_replacement_work_bytes` accepts the sorted predecessor IDs rather
than only their count. The edge/sweep envelope counts the union of old and new
resources, while output membership and conservative metadata allowances still
cover both sides. The producer enforces both membership and unique-input limits.
It cannot consume the smaller grant with additional unshared inputs.

Unchanged neighbours remain in the full seam comparison, including longitude
seams. This changes neither grouping, geometric error, publication order nor the
shared hard limit. C ABI43 replaces the count-only quote; the Wasm loader rejects
older modules. The Worker wire protocol is unchanged. Native allocation tests
compare measured peaks with the smaller credit and verify mixed retained/changed
cuts against the existing full proof. A real-Wasm regression reproduces the old
double charge and verifies both output memberships under the new quote.

This corrects boundary admission only. Whole-generation terrain precision
recovery, joint imagery capacity, and integrated navigation acceptance still
require their own evidence; passing the boundary contracts is not release proof.

## Terrain request frontier and topology credit

CBDAM dependency discovery has its own bounded frontier, independent of the
number of topology mutations allowed in one scheduling slice. The core's
`maximum_request_frontier_count` defaults to 32 requesting refinements; required
parent dependencies and inputs of the selected surface remain explicit. This is
not network concurrency or permission to allocate decoded data. Existing request,
input and shared-memory admission still govern actual production.

Imagery pricing, partial mesh publication and exhausted lookahead can set
`maximum_change_count` to zero without shrinking that frontier. The former
coupling reduced it to one, cancelling in-flight records which the next funded
slice requested again even with the same camera and model. A changed camera or
dependency genuinely removes obsolete requests. An explicit request-frontier
change invalidates the cached demand even when topology and data are unchanged.
The C ABI retains its existing layout and uses the core's bounded default.

Height reconstruction has a separate execution policy. A slice with zero
topology credit, like a coarsening-only slice, prepares roots and ancestor inputs
of the selected surface without producing speculative children of its leaves.
The bounded record frontier remains requested and decoded inputs stay reusable.
Restoring refinement credit reconstructs those children before topology consumes
them. Height estimates, production and cache protection use the same dependency
policy, including explicit cache trimming after the slice has ended. Immutable
publication owners remain protected independently of the cache's selection.

The height transport may batch up to eight existing single-build native calls
under one grant, yielding after a cooperative 4 ms deadline or insufficient
remaining credit. Each call receives only the original grant minus retained
height growth, so its own temporary peak still passes native admission. The
preferred grant is at most eight minimum quotes, capped at 256 KiB; larger
indivisible quotes keep their original minimum. Preferred batching uses only
immediately free shared capacity and otherwise falls back to the exact quote.
No extra cache eviction or larger global limit is required to form a batch.
The host retains all issued credit until the terminal RPC/termination receipt;
unused room then returns. Direct Wasm and Worker use the same bounded producer.

Imagery reference production likewise reuses a grant across up to eight native
planning steps within the incremental slice's cooperative 4 ms deadline. A
priority-count stop alone does not require another main-thread grant. Each step
receives the remaining credit after all positive retained-byte deltas; decreases
do not replenish it, because `observe()` may already have refunded resident
ownership. Native vector growth still funds the whole replacement buffer at its
temporary peak. There is no interleaving with another producer inside this slice.
Output publication, insufficient remaining credit and the slice limit all end
the reference grant before another allocation quote. The existing optional
64 KiB preference, exact-minimum fallback and terminal/cancellation receipts
remain unchanged. Direct Wasm and Worker share this adapter implementation;
neither the selected cut nor the error thresholds change.

## Terrain precision recovery within one view

A production refusal can reduce the terrain working quota while the old display
remains owned. That reduction is temporary policy, not a new error target. Once
coarsening and its presentation receipt finish, the same unchanged view may
restore the preferred quota if the shared ledger can fund a native/host/GPU
generation together with current imagery demand. Idle native cache trimming
must return its actual receipt before that capacity is available. A feasibility
check neither allocates output nor releases displayed resources.

Repeated failures in one unresolved recovery retain a decreasing relief ceiling
even after the preferred quota is restored. The ceiling resets only for a new
view or after current, fully presented terrain meets its error target **and**
imagery reaches settlement (height-only rendering has no imagery requirement).
A terrain receipt alone can arrive while imagery
is still planning, uploading or fading and must not erase recovery history.
Resource and display notifications observe completion without scheduling another
topology update. The current preferred quota and physical allocation grants
remain separate; exhausting the relief floor does not authorize overspending.

## Geometry cache residency and display overlap (2026-10-16)

The geometry cache's byte quota bounds its steady retained working set. A complete
terrain handoff also names the exact resident entries of its predecessor. Entries
absent from the successor are temporary display overlap, excluded only from that
handoff's local steady-set check. Shared positions/UV which the successor still
uses remain part of its working set. Unrelated held entries and reservations are
not overlap credit; stale entry identities cannot supply it.

Every predecessor allocation remains charged to `ResourceLedger` and protected
from eviction. All new native/host/GPU outputs still require real credit before
production. This changes the former aggregate local peak rejection; it does not
raise the shared limit or refund the predecessor in advance. Ordinary cache
producers receive no overlap allowance. GPU/presentation receipts release old
display holds and normal eviction restores the steady footprint. Cancellation
releases only new destinations, preserving the old display.

`GeometryCache` owns this distinction; both prepared UV production and ordinary
renderer mesh admission use it. `ResourceCache` returns an explicit local budget
deficit, including its owner, instead of losing the reason before shared admission.
The focused regression covers successful smaller replacement, cancellation,
insufficient shared memory, an oversized successor and an unrelated live owner.
Full runtime/release acceptance is recorded separately in the product plan.

## Candidate imagery admission and continuation (ABI41 / Worker40)

The Worker keeps produced terrain private until `commit-mesh`. Candidate imagery
requests carry that native plan ID and use the existing core planner and prepared
immutable models. A `candidateReady` receipt requires a complete spatial cut with
UV costs fitted; neither a partial measurement preview nor rebuilding root
coverage can authorize it. This boundary permits publication before the final
precision calculation finishes.

The renderer admits the union of inherited and candidate geometry/UV outputs plus
image continuation credit. Image credit covers missing coarse coverage, a complete
visible sibling group and its input lane. Further groups acquire credit after
actual retirements; the full target remains demand rather than owned allocation.
Unused UV credit survives the terrain presentation receipt, and dependent image
groups must re-admit if that producer retires before providing their output.

The accepted cut also supplies the published surface's bounded terrain-continuation
quote while finer imagery measurements are running. That receipt is bound to the
surface sequence, camera version, source generation and live UV producer. The
runtime reprices its rolling image credit against actual ownership before another
topology window; it does not wait again for final imagery precision. Unadmitted
previews cannot supply this receipt. View/source/mesh changes and producer
retirement invalidate it. Complete planning still supplies current final demand,
and every subsequent candidate must pass its own geometry/UV/image admission.
The quote's `bytes` retains full-target feasibility for speculative terrain growth;
`requiredBytes` funds only a complete rolling image group. A forecast does not own
allocations, and a funded group does not establish feasibility for the whole target.

Image production distinguishes refinement from coarsening. Visible refinement
siblings enter together; a coarse target which contains submitted fine textures
can enter independently of neighbouring coarse targets. Coarsening requests take
priority, but old descendants remain owned until the renderer's submission receipt.
Both directions share the existing local peak and global resource limits.

On commit, the same imagery job becomes the published surface's continuation,
retaining measurements, cursor and immutable loans. Camera/source invalidation,
cancellation and failure still follow actual ownership receipts. Worker validation
precedes native commit; host transfer adoption and GPU completion remain separate
boundaries, not a distributed atomic publication guarantee.

A metadata-only terrain publication also preserves the pending imagery job when
immutable mesh identity, camera revision and planning parameters match. Global
CBDAM model revision does not identify the visible cut: topology outside that cut
can change independently. Publication metadata and resource holds advance while
input, measurement and UV continuations keep their cursors. Candidate preparation
suspends the RPC at a task boundary; it does not
unconditionally clear projection work. The Worker checks compatibility before
transferring the job to a new private plan. Within the same camera and planning
parameters, a changed terrain cut retains projection/refinement work for shared
immutable resources. Removed members release their snapshot loans and suspended
iterators; new members receive new measurements. Native input and UV fitting refer
to the whole cut, so those tasks are cancelled and rebuilt for the new membership.
Their old result cannot authorize the new candidate. Source, budget or view changes
still invalidate this reuse. Suspended allocation grants retain their existing
cancellation/ownership receipts rather than acquiring unaccounted lifetime.

The renderer likewise reuses an unchanged immutable cut across model revisions,
provided camera, coverage, planning parameters and payload owners still match.
Changed coverage must retain the prior display separately, and a new CPU owner
for the same content ID still needs its own hold while old uploads are pending.

On a joint capacity refusal, the Worker path can shrink the already materialized
candidate to complete native boundary groups. ABI41 permits computing a missing
boundary proof after generation has finished, with its own scratch credit;
partial generation still forbids boundary planning. The client tries nested
subsets, preferring coarsening and smaller geometry groups, down to one group.
Each subset is evaluated and admitted again. Surviving arrays and derived models
are reused, discarded private loans/copy credit retire, and unselected regions
retain their previously presented terrain. This bounded search is not an
exhaustive optimizer: an indivisible group or an unfunded boundary workspace can
still refuse and enter the existing capacity recovery. Fatal errors do not retry.

Worker candidate admission funds the maximum of missing boundary workspace and
the complete native/host/GPU/UV production envelope. Boundary planning precedes
GPU destination allocation as well as mesh generation and copying; allocating
destinations first would falsely add them to the boundary peak. The preparation
workspace lends its reserved credit to this stage, then reuses the returned
grant for UV pricing and production. Excess credit is released after the stage.
An active stage keeps its credit if the parent transaction is cancelled, and
its eventual receipt cannot recreate the cancelled reservation. Existing proofs
skip the stage. Late joint refusal therefore reuses a funded proof instead of
requesting another whole-cut workspace after materialization has occupied memory.

The shared candidate controller now also covers the Direct-Wasm runtime.
Full metadata accounting, constrained-transition guarantees and industrial
navigation latency remain open. The 512 KiB package reference is advisory and does
not alter runtime limits or quality targets. Evidence and validation status are in
`SDK_PRODUCTIZATION_PLAN.md` and `viewer_verify_output/candidate_admission_20261015/`.

## Staged mesh publication (ABI40 / Worker39)

Native mesh production no longer commits the frame when its last fragment is
generated. `terra_step_mesh_frame` reports completion while retaining the private
prepared cut; `terra_commit_mesh_frame` explicitly publishes it exactly once.
Before commit, frame reads and presentation receipts still refer to the previous
publication. Generated arrays can be borrowed for evaluation, and discarding the
candidate preserves both the old publication and outstanding immutable loans.
Credits follow actual allocation ownership, including retained cache entries.

An existing boundary proof permits reselection after generation completes. The
new selection is repriced, its production cursor is reset, and generated members
are reused. Partial generation remains immutable. The Wasm adapter rejects a
superseded selection at production/commit, even though selections belong to the
same native plan. Synchronous C update functions explicitly commit internally;
prepare/step consumers now require the commit call. All repository clients move
together; there is no old ABI compatibility path.

Direct Wasm commits after host copies and adoption validation. Worker commits
after cooperative derived-model preparation, transfer-array construction and
adoption validation. Thus copy failure and cancellation during model preparation
no longer consume the native publication in advance. GPU presentation remains a
separate receipt; this is not a cross-thread delivery or GPU completion guarantee.

This is a prerequisite for successor terrain/imagery admission, not its completion.
Production still reserves the inherited imagery footprint and evaluates target
imagery after publication. Candidate measurement/planning, joint reservations and
reuse of the accepted plan must be connected to this staging boundary. Full
metadata budgets and industrial navigation latency also remain open. Package
512 KiB is advisory; runtime budgets, precision and deadlines are unchanged.
Evidence: `viewer_verify_output/mesh_publication_20261015/`.

## Funded immutable imagery output (ABI39 / Worker38)

Input, reference and output grants are explicit external dependencies. Their
iterators yield `TASK_WAIT`, ending the cooperative slice immediately. The host
batch, streaming RPC and client dispatcher share the allocation-kind predicate,
so a missing grant cannot consume eight local rounds before returning its quote.
Ordinary CPU yields retain their original operation/time bounds; grant receipts,
retained output and cancellation ownership are unchanged.

Native draw snapshots now acquire allocation credit before publication, including
overlap with retained output. A shortage pauses topology and priority work until
the pending snapshot can publish. Output-only work preserves independent pending
index quotes. Ownership follows the final snapshot release, including reset.

The C API no longer retains a second converted draw array. Its range API converts
at most 256 rows directly into caller storage. Wasm decoding uses a funded scratch
buffer of at most 8,200 bytes and refreshes views after each call; cooperative
cancellation releases scratch without refunding live snapshots. Unchanged output
reuses the decoded result. Worker grants and ownership receipts include the new
output owner, with cancellation and termination using actual release receipts.

`imagery-output-native` and runtime `imageryOutput` include immutable native draw
payload and Wasm range scratch. They are disjoint from input and reference owners
and are subsets of total imagery residency. The fixed 56-byte ABI control block,
shared ownership control, remaining tree/queue and JavaScript object metadata are
not all funded. Native synchronous convenience planning remains caller-managed;
use begin/step with explicit grants for budgeted integration. This closes output
payload production, not full metadata or successor terrain/imagery joint admission.
Native snapshot construction and allocation remain synchronous; the range limit
bounds conversion work, not every native call to a fixed millisecond deadline.

## Consumed imagery index caches (ABI38 / Worker37)

Region-index storage now participates in shared-ledger reclamation. Only stale
indices or indices no longer needed by the current planning revision may retire.
Parents whose children are measured reuse those children. Terminal leaves cannot
refine under the revision's fixed error/level budget. Every unmeasured refinement
frontier remains pinned, whether active
or queued. A new input revision replaces its references before using them.

Reclamation preserves topology, surface membership, error estimates and the
published cut. It does not reconstruct indices or add repeated refinement work.
A separate cursor visits at most 64 nodes/references per native slice, without
allocating replacement caches. Planning mutations invalidate that cursor before
changing its map; empty admission notifications do not rewind it.

Both direct Wasm and Worker ledgers register this native owner. Worker trim
messages use the control lane and return actual released bytes and ownership.
An eligibility revision suppresses unchanged no-op scans; planning changes end
an ongoing scan instead of restarting it indefinitely. Insufficient reclaimable
space remains a real capacity refusal, not permission to evict pending inputs.

This does not budget all native or JavaScript metadata. Full successor geometry/
imagery admission and industrial latency remain open. Allocator work itself is
not preemptible; visit limits are not a universal wall-clock bound. Package
512 KiB remains advisory and runtime limits are unchanged.

## Native imagery reference ownership (ABI37 / Worker36)

Child-node region-index vectors now acquire shared resource credit before
allocation. Each native step accepts a gross allocation allowance; a shortage
retains the exact region cursor and reports the next allocation size. Growing a
vector prices the complete new buffer while the old one is still alive. The
published cut remains a complete parent/leaf cut. No exception-based allocator
or Wasm trap is used to implement normal capacity pressure.

Direct Wasm and Worker planning use the same incremental path, including the
synchronous JavaScript facade. `imagery-reference-native` accounts for actual
index capacity independently from converted input; both are subsets of total
native imagery residency. Worker grants are task-specific and settle only on
the producer's receipt. A preferred 64KiB batch uses immediately available
capacity; an exact minimum grant still progresses when that batch cannot fit.
The native synchronous C/C++ convenience planners remain caller-managed; use
begin/step with explicit grants for budget-controlled native integration.

Input packing completes and releases scratch before tree allocation. Cancelling
a continuation does not refund indices retained by its native tree. Input
replacement retires obsolete per-view indices using spare continuation priority credits, preserving topology history and immutable output snapshots. Closing or
resetting a session reports its actual release independently of other sessions.
Runtime `imageryReferences` reports resident/credited bytes and pending waits.

Tree nodes, queues, output and JS metadata are still separate; this is not a
complete metadata limit or successor geometry/imagery joint admission. Existing
capacity recovery also handles index shortages without changing the screen
error target, total resource limit or convergence deadlines.

## Own the imagery continuation before terrain grows (2026-10-15)

The current-camera terrain gate now requires both feasibility and committed
imagery credit. Previously its read-only quote could pass and then lose the
same space to another terrain producer before the image group started. The
renderer adapter supplies `reserveImageryDemand`; only a complete plan matching
the selected sequence/current camera can acquire the reservation.

`TextureStore` uses the existing `ResourceWorkspace` as `imagery-demand`, pricing
missing root/target destinations and one serial input lane. Existing unused
imagery-share grants transfer into this owner, rather than being counted twice
or revoked by a later mesh-preparation attempt. Actual image/UV group admission
transfers the reservation atomically into its real destinations and workspace.
Rejected groups keep the offer. Root/intermediate coverage can use the same
credit; it is not fenced off exclusively for final leaf downloads.
Cached and subsequently completed targets stay protected by the admitted demand;
otherwise another producer could still reclaim the residency used in its quote.
Camera/source generations accompany the quote as well as the terrain sequence.

New cameras, source/Worker replacement, mode changes, pause and context loss
return unused credit. In-flight inputs, uploads and displayed assets retain their
own receipt lifetimes. Target completion/failure trims only the obsolete unspent
forecast. Diagnostics expose current bytes, grant count and peak reserved bytes;
browser accounting reconciles that owner separately from production residency.

This closes the check-to-production gap for an already priced image cut. It does
not price an unseen successor surface or reserve all future height/UV metadata;
those remain part of full working-set planning. No resource limit, precision,
deadline, native ABI or Worker protocol changes.

## Tighten uncertain imagery cost before terrain recovery (2026-10-15)

The shared working-set check now distinguishes an unaffordable conservative
imagery estimate from an unaffordable verified estimate. A complete image plan
reports the number of meshes whose whole-block derivative bounds remain
refinable. If that demand cannot fit the ledger, `terrain/terrain_demand` reports
`measurement`, pauses speculative topology and asks the imagery planner to
tighten those bounds. Image-group pressure follows the same route before
reducing terrain capacity. Already admitted display ownership remains intact.

`refineBounds` is scoped to the renderer's camera generation and reset on source
or Worker replacement. Repeated pressure in one view does not restart the job.
Worker planning retains its cooperative measurement/refinement path, immutable
mesh ownership and exact-region reuse; direct rendering uses the same refinement
selection rule. Passing SSE alone no longer prevents refinement of a bound that
crowds other producers out of the shared working set. Exact estimates that still
cannot fit retain the existing capacity-recovery behavior.
Starting measurement does not consume the image producer's refusal. That owner
retains it until actual recovery so an unchanged verified footprint can still
request coarsening. Expanded imagery allowance is not retracted while its cost
verification is pending; completion restores the normal pressure path.

This does not lower SSE, enlarge resource budgets, or reserve all future terrain
and UV allocations. It removes an avoidable source of pessimistic pricing from
the existing admission policy; complete joint working-set planning remains open.

## Price the selected terrain window before further growth (2026-10-15)

`terrain/terrain_demand` now binds refinement eligibility to the immutable frame
selected for production. An affordable predecessor imagery cut cannot authorize
another topology window while the selected surface's image demand is unknown.
The runtime holds a cancellable expectation during preparation and installs a
published expectation only after renderer adoption; the renderer quotes the
sequence of its complete current-camera imagery plan. Direct Wasm and Worker
use the same gate. A new camera/source/Worker generation may select its first
surface, and obsolete preparation cannot install a barrier for the new view.

Unknown pricing pauses topology with a zero change allowance while priorities,
I/O and publication continue. It does not activate capacity recovery, which
invalidates native refinement dependency protection. Actual pressure still uses
coarsening-only recovery and may bypass the pricing wait. A new view can select
its first surface; an unchanged immutable cut with a complete current-camera
price retains its bounded lookahead without another preparation wait. Downloads
and GPU preparation do not become a global barrier.
Once the matching plan is affordable, unfinished terrain resumes even
before its images arrive. Pricing an already-converged cut does not manufacture
another frame. Cancelling preparation removes only that preparation's expectation,
so pause/discard cannot wait forever for a frame that will never be published.
A zero-change background pass has spent no topology credit; pricing completion
returns that window to unfinished terrain. Mutated/failed windows and unfinished
mesh groups retain their publication limits. Diagnostics distinguish `planning` from `capacity` and count
entries into planning waits. This bounds unpriced topology lookahead; it does not
reserve every future height/UV allocation or prove final working-set feasibility.
The new expectation is evaluated before scheduling the next terrain turn.
Deferred refinement reported as native budget exhaustion cannot itself wake
another zero-change publication; priority and partial mesh continuations still
run, while a completed price wakes deferred topology.

The desktop `terrain_model::update_refine` processes geometry changes and texture
priority/extraction in the same background cycle. The SDK's Worker preparation,
imagery planning and display receipts are separate asynchronous stages; the frame
identity supplies the coordination that a single desktop update cycle provides.
This does not copy the desktop's texture time slice into the Web display thread.

## Shared terrain index GPU ownership (2026-10-15)

`adapters/webgl/index_buffer` owns the fixed terrain strip's GPU destination.
Previously auxiliary uploads bypassed the shared ledger. The first copied mesh
now quotes the shared strip once from its draw ranges; geometry and index output
are admitted together before mesh materialization. Fixed-footprint UV admission
includes the same destination. Unclaimed output returns with its transaction;
claimed credit follows upload, prepared display and submitted display receipts.
Exhausting one upload command slice keeps the unsubmitted destination's credit;
it is deferred work, not a cancelled production transaction.

Standalone uploads also reserve before `bufferData`. Refusal issues no GPU work
and retains the old display; ledger availability wakes the existing resource
queue. Publication never allocates a fallback index buffer. Superseded/failed
uploads return only their own credit, and replacing a buffer cannot refund an
outstanding display's hold. Context loss releases lost handles without deleting
them through a restored context. The browser evidence independently sums index
grants, pending uploads and retained buffers alongside other managed owners.

This closes the GPU strip boundary only. Native/Worker/host index arrays,
metadata and other auxiliary allocations still need explicit ownership. It is
not a complete joint terrain/imagery working-set planner or evidence of industrial
oblique latency. The ABI31/Worker33 contract, resource limits and precision remain
unchanged; package size remains advisory.

Complete imagery-group refusals are scoped to the selected frame, imagery share
and cache protection revision as well as shared availability, camera/source and
UV capacity. A successor frame can reuse every physical mesh, so byte ownership
need not change when pressure recovery asks for a fresh price. Reusing the old
refusal in that case parks requests behind an already-invalid cost. Unchanged
probes still preserve each other's refusal stamps and do not spin on their own
borrow/release notifications.

## Coordinate terrain growth with planned imagery demand (2026-10-15)

`terrain/terrain_demand` applies backpressure before speculative topology growth.
A complete current-camera image cut already describes its missing destinations;
if those destinations cannot fit alongside current protected ownership, terrain
runs the existing coarsening-only path. Current surface preparation, publication,
priority updates, I/O and necessary coarsening continue. This check neither
reduces the terrain quality allowance nor allocates speculative image outputs.
Actual production and capacity recovery retain their existing grant contracts.

The gate is scoped to camera, source and Worker generation. A new view can build
its first surface; an incomplete replacement plan for the same view retains the
last known backpressure until a complete plan can reprice it. An unfinished
terrain target stays fixed even while growth is paused; only actual capacity
recovery may revise that target. Parked source failures do not quote runnable
destinations, and an explicit retry includes them again.

Plans and actual resource/presentation receipts recheck feasibility. Transition
from blocked to affordable wakes terrain even if some images are still missing;
there is no download-completion barrier. A non-converged cut without runnable
work parks instead of repeatedly publishing unchanged terrain. State exposes
`terrainSelection.demand` for blocked/paused/resumed evidence.

Desktop `terrain_model::update_refine` advances geometry and texture work in the
same background cycle and yields between them. The SDK preserves that coordinated
progress with explicit shared ownership and asynchronous receipts. It does not
copy desktop frame-age cache rules or its 50ms texture slice into the Web thread.
This forecast covers the current image cut, not every future height/UV allocation
or a future refined surface's exact image demand; complete-group admission and
later recovery remain necessary. Industrial latency and all P0–P4 gates are still
separate requirements.

Publication refusal now carries the failed target's deduplicated position/UV
footprint from `MeshFrames.admitProduction` in both direct and Worker paths.
Recovery applies the physical deficit to that footprint, not to the previous
display or unused allowance. Even a tiny shortfall must move below the refused
cut; repeatedly subtracting it from configuration slack can retry the same
quantized CBDAM cut hundreds of times without changing topology. Height-stage
refusals without a described candidate retain the existing fallback calculation.

## Terrain precision recovery after shared pressure (2026-10-15)

`terrain_capacity` asks the shared ledger whether a complete preferred mesh
generation and the current view's unfunded imagery targets fit, including safely
reclaimable cache and dependent ownership.
Free bytes alone are not a valid feasibility test: an idle cache deliberately
retains useful data until another producer needs that space. Selection does not
evict synchronous owners or spend their credit; native reclamation must return
its actual receipt before it can improve feasibility. Every producer still
acquires its own allocation grant.

The renderer supplies this demand only after complete planning for its current
camera. `TextureStore.resourceDemand()` deduplicates roots and target leaves,
keeps their resident/reserved leases, and quotes missing destinations plus the
serial input workspace not already owned. Unspent imagery-share credit offsets
that quote once. Pending images are already charged; cached future targets cannot
fund competing terrain by being evicted in the feasibility calculation. An old
camera or incomplete plan supplies no restoration permission. The quote does
not allocate output, download ancestors or change the source/LOD model.

Restoration is attempted at resource/mesh receipts, when preparation finishes,
and when the current imagery plan becomes available. Reading the terrain budget
does not restore it. Recovery schedules terrain only when the allowance increases.
Recovery, prepared candidates, partial targets and in-flight presentation cannot
be reopened by this feedback. The same refused view remains reduced, preventing
its own coarsening refunds from immediately undoing recovery. A new view may
regain the preferred allowance if the three-owner mesh envelope and imagery quote
fit together. This remains a conservative restoration check, not an initial
terrain ceiling or an exact quote for every future height/UV allocation. Actual
production groups still require their own grants. It prevents one source of
premature refinement; it does not resolve initial oblique preparation latency.

The desktop texture cache also distinguishes recently used textures from idle
entries (`texture_manager::cleanup`). The SDK retains explicit shared ownership
and asynchronous receipts instead of copying desktop frame-age thresholds.
The focused regression fails on the old free-byte-only policy; browser regression
also requires terrain precision to recover in roam following oblique pressure.

## Shared height production and reclamation (2026-10-15)

ABI31 / Worker v33 connect the native resumable height producer to the same
main-thread ledger as decoded records, meshes and imagery. `terrain/height_work`
drives one bounded native slice per grant. `resources/native_payload_budget`
retains resident and outstanding ownership until actual receipts; the adapters
report height bytes on every native ownership change and Worker response. The
32 MiB height pool remains a safety ceiling, not an up-front reservation. Idle
heights can yield to pressure; active dependencies and prepared readers cannot.

A capacity refusal discards the selection cursor before coarsening recovery.
Recovery constructs only selected-surface heights, excluding speculative children
of selected leaves. Its coarsening policy remains in force during replacement
preparation; background refinement cannot spend the recovered capacity before
that replacement is admitted.
Actual shared-budget shortfalls from height grants, boundary work, complete mesh
groups and current unfunded imagery groups feed `terrain/terrain_capacity`: it lowers the CBDAM mesh allowance
from the actual selected cut using its three geometry owners (native, host, GPU),
preserving the root floor. Imagery feedback waits for cache receipts, excludes
funded producers and validates camera, mesh sequence and current target keys.
This is selection pressure, not permission to allocate or drop displayed data.
A new view can restore the preferred allowance only with space for a full mesh
generation. Own coarsening refunds cannot reopen the same refused view. If no
further reduction can help, runtime parks until demand/ownership changes. Cache eviction
must not invalidate a mesh target whose selected content has not changed:
replacement history follows model/content identity, not the global height-cache
revision. Direct asynchronous selection rejects overlapping work and late
continuations after a source reset. Worker work IDs isolate stale continuations.

Remaining boundaries include metadata/indices, strict CPU wall-time limits,
low-budget complete-group progress and industrial/device/provider acceptance.
Package size is advisory; runtime ownership and precision budgets are unchanged.

## Decoded records cross the shared resource boundary (2026-10-15)

`resources/native_payload_budget` owns decoded record grants on the main thread.
Manifest zero-input and each record decode acquire their dimension-derived output
credit before calling native code or posting to the Worker. The native work limit
checks that grant before reset, eviction or decoded-array production. The existing
16 MiB record pool remains a separate safety ceiling, not a reservation of the
entire cache. Local and Worker adapters use the same ledger ownership semantics.

Worker protocol 32 reports actual record bytes on every success, error, progress
and unsolicited ownership reply. Outstanding RPCs retain separate credits; one
reply cannot refund another producer. Queued production waits on availability and
can be cancelled before posting. Runtime input ownership remains held while waiting
or awaiting submission. Completed production transfers its credit to retained
native data and returns only unused bytes. All native ownership-changing calls also
refresh record occupancy, including model cache pruning and dataset reset. Idle
decoded records can be reclaimed by the shared ledger, preserving active model
dependencies and the zero-detail input. Cross-ledger adoption funds existing data
in the new ledger before releasing the old charge.

Asynchronous platform Worker termination now retains mesh and record credit until
the termination promise resolves. Rejecting pending RPCs does not prove the
producer stopped. RPC rejection also waits for that receipt, keeping caller-owned
input buffers funded until the producer stops. Browser Worker termination is synchronous. Direct Wasm teardown
destroys the native context before closing ledger owners. Adapters expose
awaitable manifest/submission operations under resource pressure; callers must
await them. ABI29 and Worker32 reject older pairs; no compatibility path is kept.

This integrates decoded records, not all native memory. Reconstructed heights,
indices, metadata and several planner temporaries still require preproduction
funding and receipts. Height reconstruction needs a resumable native production
boundary because its destination set depends on the selected cut and shared
prepared frames; reserving its entire 32 MiB pool is not the next-step design.
Low-budget complete-group progress, real-provider/device latency and P0–P4
acceptance remain open. Evidence: `viewer_verify_output/record_credit_20261014/`.

Final checks pass CMake 16/16, SDK native 31/31, desktop baseline, Wasm/Worker and
source/compressed contracts, release, Web 278/278 and planar 26/26 with zero
compiler warnings. Record ownership is nonzero in the browser evidence (sampled
residency up to 6,082,592 bytes) and participates in independent shared-budget
sums. All six imagery endpoints meet 1.25px without sampled blank/missing regions,
but fault-network oblique settlement remains 16.219s and terrain is budget-limited.
Dataset reset still needs explicit reuse of the credit backing its necessarily
retired records to progress when no extra zero-input credit fits. Reuse must remain
safe across concurrent RPCs and failure; old record credit cannot simply be refunded
before the reset receipt. That and resumable height production remain next work.

## Native record ownership and common production credit (2026-10-14)

`core/payload_budget` now supplies move-only production/resident credit to both
`frame/record_storage` and `frame/height_storage`. Their payload owners destroy
arrays before credit, and borrowed immutable blocks retain their charge even
after their store is destroyed. These are still separate native 16/32 MiB pools,
not an aggregate JS/Worker budget. The common primitive provides the lifecycle
needed to connect that budget without duplicating accounting implementations.

The C boundary no longer owns mutable decoded arrays. It checks record shape
before cache eviction, admits the expected output, and transfers only a successful
decode into the record cache. Both full and incremental updates use admission.
Decoder failures release temporary payload and credit; vector insertion updates
record counts only after it succeeds. The procedural zero-detail array also has a
record owner and consumes the existing 16 MiB pool. `decoded_record_bytes` now
includes that input and reads the ownership counter in constant time; downloaded
record counts still exclude it. Reset destroys it before loading another dataset.

Duplicate submissions previously decoded an uncredited second array and discarded
it. They now run the same arithmetic/quadtree decoder with no output destination,
validating the body as well as the envelope. Corrupt duplicates still fail; valid
ones allocate no decoded payload and preserve the existing immutable record.
The C-boundary regression fails against the previous library. Actual allocation
tests cover insufficient capacity, failed production, retained readers, owner
teardown and zero-detail inputs. Mutated fixture validity is compared against the
normal decoder, and existing height peak/copy tests exercise the shared credit.

Index arrays, metadata and the JS/Worker preproduction grant/receipt bridge still
need integration. Independent height queries retain their separately admitted
copy lifecycle. Low-budget complete-group progress and real-device acceptance
remain required. Evidence: `viewer_verify_output/record_storage_20261014/`.

Validation passes CMake 16/16, native SDK 31/31, desktop baseline, source/compressed
contracts, full release, Web 278/278 and planar 26/26 with zero compiler warnings.
All six imagery endpoints meet 1.25px with zero sampled blank/missing regions;
fault-network oblique settlement remains 16.142s and terrain remains budget-limited.
The offline software-GL replay establishes regression coverage, not completion of
global resource accounting or industrial interaction latency.

## Native height payload ownership (2026-10-14)

`frame/height_storage` owns reconstructed height arrays and their production
credit. The C boundary retains model metadata and cache policy; it no longer
constructs or mutates height payload directly. Blocks expose const samples, and
cache entries and prepared publications share the same ownership token. A cache
erase cannot refund a block still borrowed by a prepared frame. The final reader
destroys arrays before their credit is released, including after store teardown.

Root construction funds both fragments before the codec runs. Refinement funds
four output fragments plus the greater of codec scratch or the admitted copies
of unchanged shared fragments. Codec completion releases its matrices but retains
all unfinished output/copy credit. Moving a child transfers that credit into its
resident block. A shared destination copies only its unaffected fragment; the
replaced old fragment remains owned by its existing readers. Copy credit is
separate from other children's destinations and cannot consume them. Production
failure and abandoned refinements release their own remaining arrays and credit.

The existing 32 MiB native height limit now includes these transient arrays as
well as live unique samples. Rendering and independent height-query code share
the dimension-dependent scratch formulas. Height-byte reporting is constant-time
and allocation-free; it no longer allocates a deduplication set on every status
read. The C ABI/Worker protocol, CBDAM values, serialized formats and eight-root
texture model are unchanged.

This is the native ownership prerequisite, not completion of P1's global budget.
The 16 MiB decoded record cache, zero-detail/index arrays, metadata and the bridge
to the JS shared ledger still need their own preallocation admission and actual
Worker receipts. Do not add these bytes only after production or reserve an
unrelated full cache maximum as a substitute for that contract. Low-budget
complete-group progress and device acceptance remain separate required work.
Evidence is under `viewer_verify_output/height_storage_20261014/`.

Validation passes CMake 16/16, native SDK 30/30, desktop baseline, release and
source/compressed contracts, Web 278/278 and planar 26/26 with zero compiler
warnings. The former C-boundary implementation fails the allocation-free
readback regression. All six replay imagery endpoints meet 1.25px without sampled
blank/missing regions, but fault-network oblique settlement still takes 14.989s
and terrain remains budget-limited. These are offline software-GL observations;
neither native global accounting nor industrial device acceptance is complete.

## Partition planning yields to the resource clock (2026-10-14)

An offline fault-network flight reproduced the main-thread stall. A bounded
diagnostic counted collection operations between timer turns and captured
`PartitionGroups.prepare -> price.finally -> pumpPartitionRequests -> prepare`.
The old completion callback recursively pumped through Promise microtasks. A
retained handoff cell could share a mesh with an unrelated pending display cut;
matching only the mesh selected an empty UV footprint, leaving the actual queued
cell unproduced. Invalid groups could enter the same immediate-completion loop.
Presentation and timers could not advance the state that would retire that work.

The renderer now retires obsolete/completed queue entries before pricing, using
generation, immutable geometry ownership and current/handoff/admitted demand.
Publication-group selection also requires an actual queued UV destination in the
current cut. Candidate metadata is validated before borrowing assets, so rejecting
it does not create its own availability wakeup. Async completion wakes the existing
bounded background clock; it never directly pumps another group. Task cancellation
still holds producer ownership until its receipt. This changes neither tree identity,
requested precision nor runtime resource limits.

The new handoff regression fails on the old implementation and passes with this
change. Contracts also check obsolete generations/geometry, completed output,
independent valid work, no recursive completion and continued production through
the real FrameCoordinator while display callbacks are held. Diagnostic evidence
is under `viewer_verify_output/stall_boundary_20261014/`. The loop detector was
test-only and intentionally interrupted; it is not part of the SDK or release
acceptance. Native stacks alone had insufficient symbols to identify this cause.

Validation: CMake 16/16, SDK native 29/29, desktop baseline, source/compressed
contracts, the full release gate, uninstrumented Web 278/278 and planar 26/26 pass
with zero compiler warnings. The first Web attempt rejected a synthetic partition
fixture that had queued work without declaring demand; the fixture now supplies
retained demand. That failure is preserved as `web_initial_fixture`, separate from
the final passing run. The final Web run took 157.667s, with no sampled blank/missing
regions and all six imagery endpoints within 1.25px. Fault-network oblique
settlement still took 20.989s and terrain remained budget-limited. This fixes a
proven starvation path; target-device latency and the complete P0–P4 requirements
remain open. Package size is advisory; ABI28/Worker31 and the Wasm are unchanged.

## Bounded terrain ingress and producer ownership (2026-10-14)

Rendering terrain now funds an input lane before renderer/imagery creation. Its
serial reserve is three times the maximum root record envelope, inside the fixed
shared resource total; additional concurrent inputs borrow actual shared room.
For manifest patch dimension D, the encoded bound is (D+1)^2*16+4096 for roots and
D^2*16+4096 for details, matching independent height queries. D=64 reserves
215,088 bytes for one rendering input. A cached source retains its cache lease
and funds two further copies. FIFO waits wake on credit availability; cancellation
and destruction retain active credit until physical transport/submission exits.
This is a continuation reserve for encoded ingress, not decoded terrain storage.

Browser transport consumes a readable body into bounded storage, checks actual
chunks even when Content-Length is absent or understated, and keeps its deadline
through body completion. Metadata input is limited to 1 MiB. Shared GETs require
consistent limits; transport, direct ABI and Worker boundaries reject oversized
binary records before SDK copies. Worker subviews are compacted before structured
clone, so a tiny view cannot clone its much larger backing buffer. Native record
submission also checks the encoded envelope before shape validation/decoding.
Only successful current ABI submissions enter the reusable encoded record cache.
Browser and Mini Program entries now supply their own transport; the generic
runtime no longer imports WX request behavior.

Custom request adapters receive maximumResponseBytes and must bound receiving.
Their promise must settle only after the actual producer exits, including abort;
TerrainTransport cancels consumers separately and retains the shared GET slot.
WX/CloudBase adapters wait for the native completion callback/promise and reject
oversized binary responses before further SDK copies. They cannot presently bound
the platform's opaque receive buffer or native JSON parsing. Browser network
chunks, metadata object overhead, decode scratch and the separate 16/32 MiB native
decoded/reconstructed pools are not a proven global process-memory envelope.
Wasm executable loading has a separate lifecycle and is not terrain record ingress.

Focused contracts cover streaming overflow/deadlines, funded serial progress,
shared limits, copy rejection, large-backed subviews, real cancellation receipts,
failed-decode cache exclusion and destruction during submission. Full gate evidence
is recorded under viewer_verify_output/record_input_20261014/; focused contracts
alone do not establish industrial navigation latency or device acceptance.

Full validation completed with an explicit limitation: the formal Web runner
again timed out at Runtime.evaluate before a terminal report. A subsequent full
stage-logged/profiled diagnostic passed 278 checks and the standard evidence
checker; planar passed 26. Native, source/distribution, packaging and desktop
gates pass with zero compiler warnings. The first Web accounting failure was a
missing test sum for the 215,088-byte input reserve, now included independently.
Neither the diagnostic pass nor the input changes establish that the earlier
intermittent browser stall is fixed. See SDK_RELEASE.md and record_input_20261014
for the original failure and diagnostic evidence.

## Reconcile expanded imagery planning after shared refusal (2026-10-14)

The offline fault-network oblique run exposed an idle admission deadlock: four
target images were missing at 1.610px, with no producer, upload, partition work
or pending reclamation. The 88 MiB ledger had 1,364,426 free bytes; four images
plus the serial input workspace alone require 2,446,672 bytes. A previous share
grant had already been spent, so its nominal planning allowance did not promise
that this replacement peak would remain available. This was a capacity policy
gap, not an image request or decoder failure.

Complete-group admission now returns the shared shortfall after its synchronous
victim plan and funded offers. Once the view and complete plan are current, all
production/receipts are idle, and no asynchronous reclamation is pending, the
producer may retract expanded allowance by that shortfall rounded to a physical
image. It preserves the preferred share, live display ownership and the original
requested pixel error. Replanning uses the existing complete/coarse handover and
submission receipts; retraction itself cannot refund displayed allocations.
Transient pipeline pressure, stale views and the unchanged old plan do not
trigger retraction. Growth stays paused until the existing terrain-admission
policy permits it again. Diagnostics expose the shortfall, retracted bytes and
`resource-budget` limitation.

This is bounded recovery for an overextended share, not a permanently reserved
replacement pool. A preferred share that itself cannot fit a complete transition
still needs explicit capacity handling. Full native accounting and fair global
progress guarantees remain open; do not present a capacity-limited feasible cut
as meeting the requested image precision. Evidence and the original failure are
under `viewer_verify_output/terrain_ingress_20261014/`.

Validation: native/CMake and desktop baselines, source/distribution contracts,
the release gate, Web 278/278 and planar 26/26 pass with no compiler warnings.
The full passing navigation run did not exercise retraction, so it is regression
evidence, not proof of this recovery branch. A separate offline browser probe
held 4,959,772 additional ledger bytes and exercised two retractions (three
physical images, 1,048,572 bytes). Neither retraction reduced displayed ownership
or credited live bytes. Missing targets reached zero while the probe still held
its allocation; the observed display then still used two fallbacks at 1.466px.
After the probe's real release, the endpoint reached 1.24751px in 17.540s with
zero sampled blank/missing regions. This does not prove target precision under
the held allocation or industrial latency. Terrain remained budget-limited.
The probe's first attempt rejected an incorrectly typed fixture before SDK
creation; it is retained separately, not counted as a runtime regression.

## Admit terrain record shape before decoding (2026-10-14)

`terra_submit_record` now uses the same dimension-bounded, single-patch decoder
as independent height queries. The codec exposes a nonallocating envelope/shape
validator. A terrain submission validates against the manifest and request kind,
admits the expected decoded cache payload, and only then decodes. Roots require
dimension+1; details require dimension. Wrong shapes and extra second patches
are rejected before decoded allocation or idle-cache eviction. Valid record
formats, height reconstruction and ABI28/Worker31 are unchanged.

Previously the general record decoder allocated its advertised arrays before
the terrain boundary checked shape and cache capacity. The native allocation
observer reproduces this ordering bug and verifies rejection of wrong root/detail
shapes, a 1024x1024 declaration and a two-patch record without decoded payload
allocation; ordinary records still load afterward.

This is one admission boundary, not complete native memory ownership. Decoded
terrain and reconstructed heights still have separate 16/32 MiB safety pools
outside shared mesh/imagery accounting. At this earlier step browser record bodies
were consumed via `arrayBuffer()` before runtime size checks; the subsequent
bounded-ingress change above addresses that path. Valid decode scratch/metadata
are not all credited. Remaining work must fund native outputs
before production, retaining credits until actual Worker/native release receipts.
Do not add post-allocation accounting and describe it as an enforced global cap.
Evidence: `viewer_verify_output/terrain_ingress_20261014/`.

## Instance resource policy and frame resolution (2026-10-14)

`sdk/js/resources/resource_policy.js` normalizes immutable capacities at creation.
The initial CSS viewport chooses defaults; resizing changes resolution, screen
error and scheduling, but no longer rewrites the geometry/partition/imagery shares
inside a fixed global envelope. Imagery may still obtain funded extra credit from
the ledger; an unchanged preferred share does not revoke those grants on resize.

Public `maximumTerrainMeshBytes` bounds selected positions and unique UV layouts
(default 8/16 MiB, native ceiling 16 MiB). Geometry cache capacity is twice this
value for replacement overlap. `maximumPartitionBytes` controls the local
partition payload capacity (default 16/32 MiB). Defaults use the existing 700,000
initial CSS-pixel threshold. The manifest's root-coverage requirement is checked
before creating renderer resources. All actual host/native/GPU payloads continue
to require shared admission; local ceilings are not reserved memory, process RSS
limits, or guarantees that a requested precision fits the total envelope.

The preceding 640x360 oblique replay stopped at 320 selected fragments, near the
default 8 MiB cut cap. Publication was complete with no pending replacement groups
or blocked candidate; this was a selection-capacity limit, not a missing release
receipt. A fixed offline view selects 320 fragments at 8 MiB and 483 at 12 MiB,
both still limited. This change makes capacity configurable and stable; it does
not enlarge defaults or claim industrial oblique convergence. Evidence:
`viewer_verify_output/terrain_envelope_20261014/`.

## Triangle density computation in the portable SDK (2026-10-14)

The bounded surface measurement iterator delegates exact per-triangle density
to `sdk/js/terrain/triangle_density.js`. The kernel reads borrowed positions only
during its synchronous call and writes into one iterator-owned scratch result.
Scalar derivative and projected Jacobian terms replace temporary position,
derivative and row arrays. Clipping, minimum visible depth, spectral error,
facing, region domains and the 64-face yield boundary keep their existing rules.
Published regions never retain the scratch object. Native/Worker ABI is unchanged.

An offline oblique profile measured about 8.9s in exact/tight triangle work;
repeated same-mesh/view exact starts were below 2%. This supports reducing the
cost of necessary measurement rather than increasing a camera-dependent cache.
A fixed relief workload produces identical region/error digests and yield counts
before/after; five alternating measured pairs after three warmup pairs reduce
median time from 322ms to 239ms. This measures 24 local projection tasks, not
network latency or complete navigation acceptance. Evidence:
`viewer_verify_output/worker_settlement_20261014/`.

## Persistent mesh production and atomic publication (2026-10-14)

C ABI28 replaces `terra_materialize_mesh_frame` with `terra_step_mesh_frame`.
The prepared candidate owns a production cursor and immutable height inputs.
The first step admits the entire selected output against native capacity and
the caller's reserved bytes; later steps require the same credit. A call scans
at most 64 descriptors and generates at most one CBDAM fragment. Cached arrays
and shared UVs remain reusable. Group selection and boundary proof changes are
rejected after production begins. The published frame, sequence and receipt
change together only when every selected resource is ready.

Worker31 retains a cooperative production task on the pending candidate. It
advances at most 64 iterator steps under a 4ms cooperative budget, reports native
ownership on intermediate replies and requeues the same RPC. Other background
work, latest-view notifications and receipts can run between production turns.
An intermediate reply carries no candidate arrays and does not refund credit.
Direct Wasm uses the same task and cancels it when its frame owner clears.
Explicit synchronous callers drain the same native state machine.

Cancellation releases pending inputs but may retain completed cache allocations;
refunds follow actual native ownership, not the cancellation request. A successor
can reuse these outputs. The old ABI/protocol is rejected instead of keeping a
monolithic compatibility path. Tests cover one-fragment advancement, immutable
frame publication, changing credit rejection, frozen group/proof, memory growth,
interleaved model work, cancellation receipts and subsequent cache reclamation.

This bounds production work by fragment count, not elapsed time. A fragment can
contain up to 33,153 vertices at dimension256. Admission, allocation, cache
maintenance, final metadata publication, height preparation and array borrowing
still contain synchronous work; the industrial latency goal remains open.

## Runtime performance is the Wasm release priority (2026-10-14)

The portable Wasm target now compiles and links with `-O3` and the existing LTO.
It keeps strict floating-point semantics and introduces no SIMD, threads, new
imports or ABI change. The 512 KiB core package reference is advisory; shrinking
the binary is not a reason to penalize every terrain and imagery update.
Earlier `-Oz` and mandatory 512 KiB statements below describe historical builds.

An offline comparison uses the same source and fixed operation counts, with LOD
time limits disabled only in the diagnostic workload. It reuses the terrain
capacity-recovery and immutable-height-snapshot contracts and twelve plans of
16,384 mixed imagery regions. One pair warms the engine; three measured pairs
alternate build order. All eight runs produce the same exact output digest and
operation counts. Median native totals change from 600 to 286ms for terrain
preparation, 334 to 179ms for model advancement, 197 to 161ms for materialization
and 40 to 20ms for imagery planning. The module grows from 215,340 to 311,895B.

Compilation policy improves throughput; it does not make a synchronous operation
interruptible. The fixed workload still observes approximately 15ms materialization
calls. Production deadlines, resource admission and atomic publication remain
unchanged, and long-call, device and application-level acceptance remain open.
Evidence: `viewer_verify_output/wasm_optimization_20261014/fixed_workload.json`.

## Include imagery input initialization in cooperative work (2026-10-14)

The Worker owns one imagery input task per admission signature. It preserves
that task between replies and advances it through the existing eight-step/4ms
cooperative task budget, rather than awaiting a complete input build inside one
RPC. JavaScript gathers 64 surfaces or writes 256 regions/hull points per iterator
slice. It references immutable measurements directly, avoiding flattened arrays
and per-region temporary arrays. Every resumed write refreshes its Wasm view.
Changed admission, cancellation and teardown cancel the iterator and free its
scratch allocations; no partially packed input reaches Native. Diagnostics use
the `input` stage while this work remains. Direct synchronous planning drains
the same generator; asynchronous planning uses the same task implementation.

Native owns the converted snapshot. Whole-region projective normalization and
root-error accumulation now continue inside the imagery controller's budget,
with at most 64 regions per priority credit. Root metadata and draw-budget
validation still happen at begin; physical image identity/capacity is checked
after root errors are known. Unfinished normalization publishes no draw set and
sets `rebuilding`; the Worker retains prior demand. A new snapshot or clear
retires unfinished initialization. Fine topology history remains persistent.

C ABI27/Worker30 make this input-stage contract explicit: begin can accept valid
input that a later step rejects for infeasible base coverage; a rebuilding cut
can be empty. Consumers must not present it. Layouts are unchanged, but old
binaries/Worker pairs are rejected. Final cut parity, caller-owned input
isolation, cancellation, Wasm growth and native allocation release are tested.

This is cooperative scheduling, not a hard 4ms guarantee. C ABI conversion and
validation, allocation, output construction and indivisible terrain operations
still have synchronous work. The measured initialization segment is shorter;
industrial end-to-end latency and the remaining long calls require more work.

## Bound borrowed vertex-view acquisition (2026-10-14)

Exact surface projection acquires its borrowed position/UV views once per
64-triangle synchronous batch. Native memory can grow only after this Worker
task yields; the next batch reacquires both views before reading any vertices.
The optional face-tree construction still obtains its own view synchronously.
This removes per-triangle ownership validation and memory-view refresh without
retaining a view across a resumed batch, extending a native loan, adding a
geometry copy, or changing projection bounds and scheduling yield points.

## Park optional observation after displayed precision converges (2026-10-14)

Visibility queries reduce imagery demand under capacity pressure. A started
sweep no longer obliges the renderer to finish every optional query after the
actual current display has met its target. Parking requires a completed,
camera-current plan, matching submitted surface and camera, no coarse coverage
or active fade, and a finite displayed error within the current plan's target.
An affordable plan alone is insufficient. Already issued queries still await
their normal completion/availability receipt and release their query objects.

Parking retains the query cursor, collected hidden results and existing
published evidence under the same camera/model/coverage validity checks.
Unqueried members stay unknown and the sweep is not marked complete. Additional
hidden results remain private until demand returns, avoiding unnecessary Worker
feedback and redraws. Retained depth is released through its existing GPU
ownership receipt. A stricter target or loss of displayed precision resumes the
remaining sweep; camera, model and occluder changes still invalidate old proof.

## Finish selected terrain groups before further topology (2026-10-14)

For a fixed selection view, a candidate/presented cut with `pendingMeshGroups`
keeps topology credit at zero while its remaining boundary groups are produced.
This applies to frame production and both background advancement paths. Priority
and height continuations still run, as do record requests; exhausted topology
alone does not reschedule work while group production is pending. Completing the
target, changing the camera, or entering explicit capacity-recovery coarsening
allows the bounded topology window again. GPU upload budgets and the ownership
of old display, prepared outputs and partial receipts keep their separate roles.

Without this rule, every small partial receipt could fund another topology
window before its larger remaining groups had been produced. The replacement
proof and imagery measurements then repeatedly followed a moving target even
after input stopped. A persistent partial target makes those groups actionable
and lets the existing native boundary proof reuse operate across continuations.
Incoming heights can still revise content; this is not a frozen data snapshot.

The frozen imagery footprint can also use the complete original triangle strip
of a newly funded mesh, just as an inherited mesh already can. Source-UV shader
clipping does not depend on generating a smaller cell index buffer first. A
resident ancestor partition remains preferable when available; otherwise the
funded base buffers supply the conservative superset. The existing highp
precision bound and WebGL1 fallback still require explicit geometric clipping.
Base geometry is still produced, uploaded and acknowledged under its ordinary
transaction; this removes a redundant UV prerequisite, not mesh ownership.

## Refine certified measurement domains (2026-10-14)

Transient UV subdivisions carry numeric-region provenance through a WeakMap:
the immutable root UV identity and at most two child indices. Tightening resolves
those paths cooperatively, reconstructs each needed ancestor once, and measures
only the requested scalar-bound domains. Existing projective regions retain their
original objects and numeric results. Unknown, foreign or empty region provenance takes the
complete measurement path; bounds alone never authorize omission of geometry.
Exact tightening also replaces provisional visibility. If every scalar domain
is rejected and no projective region survives, the mesh is invisible; retaining
the old box-visible flag would make completed image demand look incomplete.

History retains neither terrain models nor transient face lists through these
certificates. The scalar region, root UV bounds and short path fit the existing
168-byte per-region numeric quote. Regenerated subdivisions belong to the active
task and disappear on completion/cancellation. Borrowed Wasm views are reacquired
after yields; persistent model summaries remain unchanged. Region transport and
C ABI26/Worker29 are unchanged. This removes a repeated whole-mesh precision pass;
it does not establish industrial frame latency or live-provider acceptance.

Terrain handoff distinguishes a complete native model revision from pending
priority/height work for its next continuation. A stale candidate that can yield
may use a newer published revision without waiting for all future priorities.
Same-view preparation, first changed-group progress, immutable ownership and
display-retention receipts still gate replacement; pending work is never a
certificate that an incomplete topology may be drawn.

## Shared immutable mesh coordinates across adapters (2026-10-14)

C ABI26 exposes each native UV layout through `terra_mesh_resource_v3`;
Worker29 transports missing UV identities separately from position additions.
`MeshCopyPlan` borrows existing coordinates before quoting native/host/GPU
production and allocates only missing arrays. Every mesh owns its position lease
and borrows a separately charged UV lease. Source retirement, failed adoption and
late cancellation retain those loans until the last real user releases them.
Equal certified native layout IDs imply bit-identical UV arrays, not merely
matching corner bounds. Nonregular cylindrical and planar layouts remain unique.

`GeometryCache` admits positions and coordinates under one aggregate local/global
budget. It prices physical allocations once, protects borrowed UV during eviction,
and exposes reclamation dependencies on every mesh owner. The renderer may stage
UV and dependent positions in the same ordered GPU batch. Positions borrow the
UV destination, converting it to a resident dependency only after its receipt.
Failed or cancelled batches preserve funded retries; context loss releases all
batch ownership and reconstruction uses retained host arrays. Geometry diagnostics
count meshes separately from `coordinateEntries`.

This removes repeated original mesh UV copies and uploads. It does not share
clipped partition outputs or relax their exact coverage/seam proofs. Terrain
selection now charges positions plus unique UV layouts using the same certificate
as native production. Each persistent CBDAM node caches its two layout kinds.
Incremental visibility/topology accounting counts root coverage once, shares
certified layouts, and charges each nonregular fragment its own coordinates.
A proposed local split quotes its complete resulting closure before mutation.
Budget shrink and lower-priority exchanges use the same byte cost. This target
cut estimate never refunds the displayed cut or in-flight allocations; resource
leases and publication admission still fund that overlap separately.

If a slice changes topology but cannot finish its dirty priorities, the next
coherent continuation publishes that checkpoint before performing new mutations.
This prevents repeated small-budget continuations from indefinitely withholding
already completed cuts. It neither exceeds work budgets nor publishes partially
classified topology; remaining refinement/coarsening stays in persistent queues.
Large replacement groups, industrial input/frame latency, live-provider long
trajectories, walking policy and platform acceptance remain outstanding.

## Independent height-query receipt ownership (2026-10-14)

A height query may have its own network input in flight when rendering loads
the same CBDAM record. Its next native step can consume the render-cache copy.
The eventual network receipt belongs to that query, but is no longer pending;
this is not a capacity failure. `height_session` now distinguishes unknown,
pending and consumed exact kind/level/diamond identities. Consumed identities
survive reconstruction completion until query release, under the existing
metadata reservation (at most two inputs per bounded planned node).

The C API acknowledges consumed success/absence/failure receipts without decoding
or altering the first result. Unknown inputs return NOT_FOUND; released query
IDs remain invalid, and genuine payload/ingress limits remain RESOURCE_LIMIT.
This prevents false capacity cancellation and repeated ground-demand restarts
under asynchronous shared loading. It does not change terrain reconstruction,
query precision, resource budgets, wire layouts, C ABI25 or Worker v28.

The Web gate also uses keyed latency/503/out-of-order injection and actual PNG
stream/decode/upload for flight, oblique and roam. It records requested precision
separately from an idle capacity-limited endpoint. A strict 30-second imagery
target failure remains in the report; only a stable, fully loaded, budget-limited
feasible result can complete the separate network-lifecycle check. Pending work,
coverage loss and unexplained coarse results remain failures. The fixture is
offline and synthetic, not shared-link bandwidth, live imagery or device evidence.

## Demand-driven measurement domains (2026-10-13)

The persistent mesh retains its original 4×4 UV block summaries. Initial coverage
and live-camera previews continue to use those roots. Precise projection work
may subdivide a clipped or deep block into four triangle subsets, to a maximum
of two additional levels and only above 64 faces. Fully visible shallow children
use the existing conservative derivative bound; requested precision still scans
their actual faces. Remaining clipped/deep leaves retain projective triangles.
Subdividing the measurement domain reduces region production without changing
CBDAM topology, imagery nodes or the screen-error target.

`terrain/surface_blocks` builds both root and transient child summaries. Child
construction yields every 64 faces and reacquires borrowed views after each
yield. Children own scalar bounds, derivative intervals and face IDs; they are
local to the measurement traversal, never attached to the mesh or transported as
another model. Cancellation closes the traversal, while the existing job loan
protects source geometry. The depth-first frontier is bounded by root count and
split depth. Degenerate one-child splits fall back to the existing face path.

Precision refinement does not trust child summaries as original root identities.
When required, it recomputes the complete tight measurement through the same
bounded traversal. Completed numeric regions may enter the existing limited
history; child model metadata does not. Worker v28/C ABI25 and resource admission
remain unchanged. Temporary work and conservative overestimation still have a
cost; a successful final error/coverage check is required separately from local
CPU reduction.

Display progress is measured separately from whole-frame model publication.
`terrain/submitted_terrain` observes `onSurfaceSubmitted`, which is invoked only
after a terrain draw uses the prepared display cut. It keeps sorted immutable
mesh IDs and their originating native generation, not geometry ownership. A
restarted Worker does not relabel a retained predecessor surface. Camera/imagery
changes, draw order and coverage roots cannot increment the mesh revision;
queued uploads cannot produce a receipt. Mixed local replacement submissions
are counted even when their remainder is superseded before whole-frame adoption.
`terrainSelection.submitted` exposes cumulative submissions, partial submissions,
mesh revision and the last submitted terrain cut's mesh count. Navigation evidence v4 uses these deltas
and separately reports sampled whole-frame publication transitions. Counts
describe successful cut submissions, not fence completion or pixel quality.

Imagery preparation refusals also distinguish progress from temporary ownership.
Two rejected groups must not invalidate each other solely by returning borrowed
geometry/image holds. `PartitionGroups` records the availability stamp before a
probe; when pricing observes no external availability change and release changes
neither owned bytes nor allocation count/context, it carries existing refusals
to the restored stamp. Actual refunds, demand changes and external availability
changes invalidate normally. This keeps capacity recovery reachable without a
retry timer, another price cache or weaker resource admission.

## Bounded projection input preparation (2026-10-13)

The visibility hierarchy acquires position/index views once per synchronous
block construction. Recursive nodes retain only bounds and face IDs; no borrowed
Wasm array enters the persistent tree. Surface measurement continues to acquire
fresh views after every cooperative yield, so native memory growth is safe.

`sdk/js/terrain/surface_regions` owns UV hull construction and projective-region
compaction. Shared UV coordinates are deduplicated before a merge candidate's
convex-hull sort. Exact duplicate-region elimination, density upper/lower bounds
and the covered-area proof still determine whether merging is allowed. Coordinate
sets are local scratch, not another cache, model owner or view history. The main
surface planner retains visibility, measurement and partition responsibilities.

## Triangle projection kernel (2026-10-13)

`sdk/js/terrain/triangle_projection` owns homogeneous triangle projection and
clipping. It reads the currently borrowed position/UV views synchronously and
allocates only clip vertices. Rejected faces never create derivative inputs;
accepted clip planes preserve the polygon and only intersected planes allocate
new vertices. UVs use the same homogeneous edge interpolation. Mixed-facing
triangles use the existing conservative orientation test with scalar magnitudes.

Surface measurement still owns block selection, precise SSE, projective regions
and cooperative checkpoints. It reacquires Wasm-backed views after every yield;
the kernel keeps no view, model, vertex cache or task across calls. No new runtime
resource owner, protocol operation, sampling approximation or quality threshold
is introduced. This separates the numerical hot path from the persistent Worker
measurement lifecycle without changing the internal imagery pyramid.

## Settled-camera projection progress (2026-10-13)

Worker view observation records when a newer revision arrives. Small continuous
input retains the immutable projection job; after 160ms without newer input, an
older job can yield to the latest view. One quiet rebase is allowed per unfinished
chain, so intermittent small movements cannot repeatedly cancel its replacement.
Major projected/scale changes retain their existing supersession path. Duplicate
notifications do not postpone settlement; same-view terrain publication never
restarts the active projection. Existing generators and mesh loans close before
the new job starts. This changes no imagery SSE target or memory/work budget.

`workerImageryPlanning` reports the observed view/model revision, age, stage and
quiet-rebase count through the typed diagnostic snapshot and navigation evidence.
Age includes scheduling waits, not just CPU execution. C ABI25/Worker v28 remain.

Projection traversal shares `terrain/frustum_bounds`: a conservative plane/box
support test avoids projecting eight corners per hierarchy node, retaining the
globe-coordinate rounding margin. Two-dimensional spectral norms avoid scratch
vectors; projective region hulls sort point references without flattening and
re-copying them. Visibility clipping, region density/area proofs, exact SSE and
cooperative yield boundaries remain in place. No per-view triangle cache is added.

## Resident imagery group pricing (2026-10-13)

Image admission prices the complete canonical mesh footprint in one Worker RPC.
`adapters/wasm/resident_partition_plan` snapshots and borrows every resident input
before yielding, then reuses `PartitionPlanBatch` to compute scalar costs with
the existing 64-operation/4ms slice limits. Terrain/control work can run between
slices; no host reply is needed to begin the next mesh. Streamed scalar rows do
not reserve outputs. Only the complete validated group can fund imagery and UV
destinations, using the original ledger and workspace limits.

Worker protocol v28 adds this group operation; C ABI25 and Wasm are unchanged.
Retired/recovered models missing from the Worker are priced in one bounded host
batch from retained geometry. Cancellation waits for the producer receipt before
releasing borrowed input; source replacement cancels queued batches too. Pricing
group/mesh/batch counters are exposed in renderer partition diagnostics.
This removes per-mesh RPC waits, not exact SSE measurement or GPU completion.

## Wide-range display depth (2026-10-13)

Projection, CBDAM selection and screen-error measurement keep the existing rigid
perspective camera. `sdk/js/camera/depth_encoding` recovers its clipping interval
from the double snapshot. At far/near >32768, capable WebGL adapters select a
separate logarithmic fragment-depth program; ordinary views retain shaders which
do not write depth. The policy never enlarges the near plane or moves vertices.

Terrain and overlays encode `log2(1 + eyeDepth) / log2(1 + far)` from a highp
perspective-interpolated clip W (GLSL ES1's built-in fragment W is only mediump).
Perspective interpolation and near clipping therefore stay correct
for large triangles; interpolating vertex logs would not. Visibility rectangles
use the same monotone mapping of their conservative minimum W, with a rounding
bias toward the eye. Color/depth/stencil retention, GPU receipts and ownership are
unchanged. Program variants have fixed ownership and are rebuilt on context restore.

WebGL2 or WebGL1 `EXT_frag_depth` plus fragment highp is required. Other devices
retain ordinary depth and report `fragment-depth-unavailable`; this does not
certify their near-ground precision. Writing fragment depth can disable early
depth rejection. GPU/device cost, far-scale precision limits and full walking
visual acceptance remain separate from the engineering depth-ordering tests.

## Fixed eye camera and sampled terrain walking (2026-10-13)

`sdk/frame/globe_camera::set_eye` fixes the eye at geographic position/height;
heading and pitch are independent of translation. C ABI25 replaces the camera
record with 40-byte `terra_camera_v3`, using an explicit orbit/eye model. Eye
distance is zero; eye clipping uses 0.1m near distance. Wasm, Worker v27 and the
immediate JS snapshot use the same pose. The old camera type/size export is removed.

`sdk/js/camera/eye_view` owns the public geographic pose and metre displacement.
`terrain_walk` owns one bounded movement command and one query at a time. It
samples admitted CBDAM regions synchronously when possible, parks movement on
missing data and resumes without accumulating missed motion time. Runtime view
replacement, pause/recovery and destroy revoke the command; query settlement
waits for producer cleanup. Background notifications cannot interrupt the state
transaction. No browser-only or desktop controller dependency enters SDK core.

This is sampled ground following with explicit data limitations. It does not
prove swept collision, near-depth precision or continuous walking frame quality.
The API distinguishes eye-view position from orbit-view target; consumers must
narrow the view schema, and model switches are explicit rather than hidden conversions.

An admitted terrain candidate has a display-progress barrier even while the
camera moves. Normal supersession waits for a changed complete boundary group
to submit, then retains the exact mixed cut before retiring the remaining work.
Preparation, GPU upload and unchanged groups do not release this barrier. This
prevents repeated camera epochs from starving every candidate; background model
updates retain their cumulative topology budget and explicit teardown can still
cancel all work. It is a progress rule, not a frame-time guarantee.

The private Worker imagery forecast has a corresponding pre-publication
milestone. Once a candidate owns production, camera input cannot restart its
projection/native input before the first complete fitted imagery cut is ready.
Source and pixel-ratio changes still invalidate incompatible measurements;
capacity-policy changes still reprice native and partition stages. This freezes
the forecast snapshot, not the live camera or the final imagery precision.
Its reply retains the measured view revision, so an old-view forecast cannot
certify current-view SSE. After commit, displayed-view planning follows the
latest camera using the existing large-motion rebase rules. Actual output
admission and complete boundary-group receipts remain required. Continuous
camera, policy-change and ownership tests cover this distinction; it does not
prove a maximum publication latency or replace navigation acceptance.

A metadata-only Worker selection skips that private imagery forecast when its
complete coverage, ordered mesh/UV identities, draw flags and index ranges all
match the presented cut in the same Worker generation. Normal mesh-output
admission and frame ownership still run; the packet carries no new imagery plan
or current-view precision claim. Displayed imagery continues to follow camera
changes independently.
This prevents remeasuring an unchanged surface from delaying the next actual
topology publication.

Changed geometry can also use an owned resident-coverage receipt: the admitted
mesh output plan covers complete immutable mesh hulls, funds every required UV
destination, and retains the uploaded imagery for all inherited blend endpoints
and fallback roots. A complete submitted predecessor, current source generation,
complete candidate coverage and valid output ownership are required. Only then
can publication skip a repeated whole-view precision forecast. Missing images,
unsubmitted coverage or incompatible resources retain the forecast route. The
receipt proves coverage, not latest-view SSE; displayed imagery must still finish
its independent precision planning before the viewer can report readiness.

Texture capacity diagnostics deduplicate mandatory coverage against ordinary
target draws. The target allowance already excludes reserved coverage slots;
a root that also textures a hidden/coarse mesh consumes no second detail slot.
Detail targets are compared with that allowance, while their union with coverage
is compared with steady and physical limits. All target requests/readiness and
actual allocation admission remain unchanged. This prevents a completed,
error-compliant view from being permanently labelled limited solely because a
reserved root occurs in the target map; genuine root/detail deficits remain
reported. This diagnostic correction is not a scheduling-speed acceptance.

## Reusable independent height regions (2026-10-13)

Continuous eye/front demands must not repeat complete CBDAM reconstruction for
every nearby point. `height_session` now moves the completed target fragment into
an owned result region, with exact grid triangle corners, sample dimension,
height scale and geometric spacing. Consumed dependency payloads still disappear;
the target stays charged until query end. A failed dependency may return a scalar
fallback, but cannot publish a reusable complete region.

C ABI24 exposes a bounded copy of that region. The Native input, ABI output and
receiver remain admitted during transfer; cancellation waits for the actual
response before releasing reservations. Worker v26 transfers the typed height
buffer. `HeightRegions` in `sdk/js/terrain` stores at most 32 regions / 2 MiB under
the global ledger, with separate cache leases and conservative per-entry metadata.
The cache is reclaimable by other SDK work, and dataset/origin replacement or
destroy clears it. It retains no Worker, mesh or GPU owner.

Nearby `queryTerrain` calls use the same triangular interpolation and cylinder
face membership as Native. Region selection respects the caller's level ceiling
and geometric sampling demand. A finer request or a point outside the triangle
re-enters reconstruction; no spatial extrapolation is allowed. Source data spacing
and procedural inheritance remain unchanged, and each caller's ready/limited and
source-level decision is recomputed. Failed requests are not cached as exhausted
source precision. `cacheHit` and region ownership/hit statistics disclose reuse.
Queued misses check again before allocating a Native session; already cached
points need not wait behind a network query. Abort is checked even on a cache hit.

The real-service path probe samples 101 points over approximately 50m in one
region, with no new reconstruction or GET. Five independent Native reconstructions
match the interpolated heights and source precision. This checks reusable terrain
data, not camera motion, collision or surveyed elevation. The initial Web run
caught an ownership-observer omission: its legacy component sum excluded the new
9,604-byte region. Query producer bytes and region cache stats now participate in
the independent sum; the total-ledger equality and budget limits are unchanged.

This is the reusable data foundation for eye/front navigation. It does not yet
replace rendered-surface clearance, add a first-person controller, or establish
walking collision/vertical precision. Desktop `terrain_model` samples a locked
current representation; the SDK separates query regions from the display cut so
future navigation does not depend on which geometry has reached the screen.

## Independent CBDAM height reconstruction (2026-10-13)

`height_session` in `Terra::frame` executes the complete point dependency graph
without a camera, viewport or rendered mesh. A session parks on an at-most-eight
record frontier, resumes with exact record arrivals, and frees consumed parent
heights after distributing their required children. It admits decoded records,
retained heights and refinement scratch before allocation. The caller separately
reserves graph metadata and encoded inputs. Impossible atomic workspace budgets
fail before I/O; a completed session retains only its scalar result.

Confirmed detail absence follows the existing CBDAM renderer contract: zero
residual reconstruction inherits the parent's data level and horizontal spacing.
Only children whose valid parents are all procedural inherit absence; a mixed
child may still have a real detail record. Root absence cannot synthesize a root,
and transport failure cannot authorize zero residual. Results distinguish
geometric level, source data level, actual spacing, absence, failure and level
limitation. Horizontal spacing is never a claim of vertical accuracy.

C ABI23 owns one query per context with non-reused IDs. Cancellation, dataset
reload and late replies cannot revive an old query. Existing decoded display
records can supply admitted copies, but the query never changes display topology,
height caches or mesh ownership. The strict single-record decoder validates its
expected dimensions before allocating decoded samples. Worker v25 exposes the
same lifecycle; cancellation and arrival commands retain control priority.

`HeightQueries` owns one active query, up to sixteen queued callers, and two
input/submission slots. It uses the existing background clock and global ledger.
Query and rendering share `TerrainTransport` GET deduplication and actual network
concurrency. Cancellation releases one consumer, leaving other owners intact.
Query credit stays retired until all producers and Native destruction acknowledge
completion. A bounded source-lifetime absence cache avoids repeating confirmed
404s; ordinary failures remain retryable. Cache entries have separate ownership.
The budget covers accounted payloads/copies, not browser networking buffers or
whole-process RSS; the metadata reserve is conservative, not exact heap metering.

The facade adds `queryTerrain(coordinate, options)` for independent fetching;
`sampleTerrain` remains a resident read. The result is ready, limited or unavailable
and reports `verticalAccuracyMeters: null`. Timeout starts cancellation, including
queue time; settlement waits for owned producers to exit. Pause, Worker replacement
and destroy cancel work. Source manifest `levels.maximum`, when supplied, caps
queries. Independent requests do not imply completed walking navigation: eye/front
prefetch, clearance, continuous trajectories, device timing and full P0–P4 gates
remain outstanding. Native work is cooperatively sliced, not a hard wall-clock bound.

## Independent height demand planning (2026-10-13)

`Terra::frame` now provides `height_demand_planner`, a camera-independent CBDAM
dependency planner. It selects a triangle from a coordinate and a conservative
horizontal sample-spacing requirement, then resolves the parent dependency graph.
Both valid halves of each reconstruction parent are included: missing-half
mirroring in the lifting decoder is a boundary fallback, not an equivalent
substitute for available neighbouring input. The final target needs only its
queried fragment and does not request its own unnecessary residual.

The planner emits unique nodes in parent-before-child order, with explicit
parent/fragment/child links. Work persists across bounded `step()` calls; lookup
walks only triangles containing the parent's grid position, never an entire
level. Requests have a node ceiling and a maximum CBDAM level. Cancellation or a
new request discards old work, and no partial plan is exposed. The declared
spacing is geometric reachability, not evidence of source availability or
vertical accuracy. This metadata ceiling is separate from package size and from
future decoded-data admission.

This increment is a Native C++ planning primitive. It does not fetch data, pin
height caches, change visible LOD, or add a Worker/C ABI/facade method. The public
`sampleTerrain` still reads only resident data. Next, its dependency graph must
enter shared record scheduling and owned, budgeted reconstruction, with explicit
absence/failure/precision states and cancellation receipts. Eye/front demand,
walking clearance and real walking trajectories remain incomplete.

## Resident UV index supersets during terrain handoff (2026-10-13)

An unchanged mesh no longer needs new UV arrays merely to draw the frozen world
imagery cut of a terrain replacement. `mesh_partition_source.js` chooses the
closest resident source-UV index partition containing each cell, or the original
mesh strip. The existing WebGL2 centroid/highp shader clips that conservative
triangle superset to the requested cell. Image targets and world-cell blend
ownership remain unchanged; this reuses geometry, not a different imagery LOD.

The proof covers the complete immutable UV hull. It never inherits the old
camera's cropped `partitionDraws` or visible measurement regions as full coverage.
Only meshes already in the displayed cut can use this handoff path. New meshes,
WebGL1 and cells beyond the existing source-UV precision bound still need the
normal priced CPU/GPU outputs. No buffer is uploaded before admission, and
borrowing does not allocate or charge another copy of the parent indices.

Borrowed parent partitions participate in joint admission and remain protected
until the terrain receipt. Afterwards, actual displayed descendant draws protect
their parent buffer until normal imagery preparation replaces them. Submitted
surface/visibility snapshots record the child's clipped domain, so picking and
height queries cannot mistake the full source strip for the visible cell.
The normal image path can later install smaller dedicated child partitions.

This trades temporary extra vertex/fragment work for removing unchanged-mesh
CPU preparation and GPU allocation barriers. A resident parent limits that work;
falling back to the whole strip is not free. It does not bound new-mesh UV work,
indivisible CBDAM replacements or whole-scene working sets. C ABI22/Worker v24
and the shared resource envelope remain unchanged.

## Boundary-proven terrain production windows (2026-10-13)

A textured terrain candidate whose new GPU geometry exceeds the existing upload
byte/object window requests Native boundary refinement before pricing the entire
candidate. The immutable boundary proof authorizes complete independent groups;
coarsening groups precede refinement among groups that fit, then smaller outputs
are preferred. A batch of complete groups fits the current upload window. Only
when none fit may an indivisible larger group proceed alone; it cannot block
independent groups which can finish in the current window. The host selects that exact mixed cut in Native before UV
preparation, then funds every Native/host/GPU and UV destination as usual.
Unchanged meshes still prove the full imagery footprint, including newly exposed
regions; old view-cropped partition draws are not inherited as coverage proof.

This decouples preferred production size from memory feasibility: having room for
the entire candidate no longer forces all its independent replacements to wait.
Small candidates retain the complete-cut shortcut. Insufficient boundary scratch
may fall back to the funded complete path. If trial local destinations all fail,
Native selection is explicitly restored to the full target before pricing it.
No group is split without a boundary proof, and old display ownership remains
until submission receipts. Fixed-target partial successors reuse Native history.
C ABI22/Worker v24 are unchanged; group selection already carries ordered arrays.

The window is a known geometry-upload lower bound, not a bound on total UV cost,
boundary work or elapsed time. Diagnostics record the requested window and its
preferred group batch alongside actual candidate pricing. Indivisible dependencies,
unchanged-mesh imagery preparation, and shared memory can still delay publication.

Background readiness compares the entire proposed display surface, including
its geometry-cover mode and draw sets. Finishing the last target upload must
wake the display clock even when the candidate frame is already presented using
temporary coverage. Preparation does not itself publish or release display
owners; an unchanged target does not keep scheduling redraws. Comparing only
frame identity can otherwise leave settled resources permanently behind a
coarse cover, with no remaining resource event to wake the display.

## Steady imagery residency and replacement peaks (2026-10-13)

Managed image producers plan final targets against the configured imagery bytes,
including global fallback and one serial production workspace. A physical sibling
replacement no longer permanently removes four images from that steady target.
Its peak may borrow the configured replacement headroom (four images by default)
from the existing shared ledger. This allowance is one local ceiling shared by
all groups, never added to the aggregate resource limit. Explicit entry limits
still apply to the peak and may constrain the steady target.

Before any new detail request, complete-group admission funds image destinations,
input workspace and the prepared UV CPU/GPU output together. A local or shared
refusal starts no I/O, reserves no partial output and preserves the old display.
Existing reservations are reused; source cancellation and submitted input retain
their original ownership until completion. Normal cache trimming returns idle
peak residency to the steady limit after the display receipt releases old holds.
`capacityPlan` reports steady and peak counts plus replacement headroom;
`replacementBorrowedBytes` reports actual imagery/input bytes over the steady
allowance. Neither diagnostic is a promise of shared-ledger feasibility.

This moves conservative local replacement headroom to a funded shared peak
without loosening actual production admission or enlarging the shared envelope. It is not an allocator for arbitrary
whole-scene working sets: terrain, UV or shared pressure can still reject a group,
and low-capacity targets must retain the existing coverage/recovery behavior.
C ABI22/Worker v24 and the 1.25px quality target are unchanged.

## Bounded partition preparation and upload pipeline (2026-10-13)

Partition CPU preparation can continue while ready output or an earlier GPU
submission is waiting. `partition_staging.js` derives the next preparation window
from the existing upload byte/object limits. Known cell costs and a conservative
object bound limit the next producer; shared group workspace and exact CPU/GPU
output credit remain mandatory. A single oversized cell may progress alone.
Queued work holds descriptors; only one CPU producer runs at a time. Submitted
input keeps its ownership until its GPU receipt, independently of the next window.

One upload pass stages multiple independent ready mesh jobs behind the same fence,
subject to the common upload budget, stage fairness and deadline. The number of
attempts cannot exceed the initial ready queue length, so synchronous retry cannot
spin. Success,
failure, partial upload, cancellation and source reset preserve each job's separate
credit and input lifetime. Publication still requires the complete world/mesh
footprint; CPU lookahead does not expose partial texture groups or surrender the
old surface. This removes a one-mesh-per-receipt bottleneck without increasing
memory pools or the number of submitted GPU batches. C ABI22/Worker v24 are unchanged.

This does not yet share immutable GPU UV/index resources across meshes as the
desktop representation does, nor jointly redistribute the scene's resource pools.
Those are separate resource-identity and admission contracts, not consequences of
batching upload commands.

## Bounded terrain UV preparation batches (2026-10-13)

Worker v24 sends one ordered set of remaining mesh/cell costs for an immutable
terrain candidate. The portable `PartitionPlanBatch` owns one child at a time
and applies one 64-step/4ms cooperative slice across children. Completion drains
scalar costs; Worker scheduling resumes the batch without another host request.
The direct-Wasm adapter runs the same task with host yields. Queued rows hold
descriptors only: model ownership is acquired when a row starts and released on
completion, error or cancellation. Missing models use bounded Native UV sampling.

One workspace reservation covers the largest row, including index recovery.
Admission checks known costs after each productive slice. Refusal stops work and
awaits cancellation acknowledgement before refunding workspace, retrying after
Native reclamation, or selecting a boundary-proven local successor. Known prices
survive retries; actual production still reserves all exact destinations. A
consumer callback error also waits for producer cleanup. The old per-mesh
preparation RPC is removed; C ABI22 and the imagery-only partition APIs remain.

This removes repeated per-mesh host scheduling waits. It does not bound the total
cost of a candidate, make an infeasible image cut feasible, or prove industrial
navigation acceptance. Old view-cropped UV partitions are not inherited without
coverage proof.

## Immutable terrain preparation and model lookahead (2026-10-13)

C ABI22 prepares a render snapshot with shared immutable height inputs. The model
may advance independently while boundary proof and UV pricing use that snapshot.
Unchanged height diamonds share their storage; a shared diamond is copied before
one of its fragments changes.
The existing height allowance counts current and snapshot-only samples once by
allocation identity. Cache pruning cannot refund a sample still owned by preparation.
Preparation, cancellation, consumption and reset release the corresponding holds.
Mesh arrays still require explicit production credit.

Prepared-plan validity follows plan identity, not the latest model/height revision.
Boundary sampling and materialization read the captured height inputs. Publishing
an older snapshot updates only the published frame/state, preserving model progress;
it cannot put obsolete height geometry back under the live model's cache key.
Replacement-history reuse still requires an unchanged target model and heights.

Worker v23 reports the prepared selection separately from materialization. Both
Worker and direct-Wasm paths notify the runtime when inputs are frozen. One
coalesced background lane advances priorities, requests and heights during UV
preparation/admission. Its cumulative topology changes consume one existing update
window, carried into subsequent candidate work; a new camera does not reset credit.
A settled or capacity-blocked lane parks until new work or handoff. Finishing the
preparation closes its lane and drains the active advance before adopting a frame.
Pause/destroy prevent further work, while the previous display remains owned.

This follows the desktop separation of model refinement from representation
exchange, adapted to single-owner Wasm and explicit cross-thread publication.
It does not imply bounded first-view decoding, whole-scene feasibility or a
guaranteed presentation interval: UV preparation and GPU handoff retain their own
costs and admission requirements.

## Versioned projection-region transport (2026-10-13)

Worker v22 keeps complete measurement snapshots at the consumer boundary while
transmitting only changed immutable region vectors. Each region reference names
a mesh resource and a successfully posted transport revision. Small per-mesh
metadata is refreshed independently. The sender commits reference state only
after `postMessage` succeeds; the receiver validates sequence, membership, spans
and references before replacing its cache. A bad reference fails the Worker.
There is no old-protocol fallback, quantization or alternate SSE model.

The cache contains at most one region vector per resource in the producer's last
reported frame pair or emitted snapshot. Each measurement packet prunes retired
membership. It holds no Native mesh loans; a late numeric snapshot may legitimately
outlive its geometry. Manifest changes, explicit idle cancellation and destruction
clear the references. Even a reply whose RPC was cancelled updates the transport
cache before its view result is ignored, preserving channel order without accepting
obsolete geometry. Renderer snapshots may retain previous immutable vectors.

Runtime diagnostics expose snapshot count, numeric bytes transferred, reused region
count and retained membership. These are transport counters, not total JS memory.
The first/new region vector still requires full decoding and later SSE evaluation;
this reuse does not bound those tasks or complete whole-scene resource admission.

## Worker borrows immutable Native meshes (2026-10-13)

C ABI21 exposes balanced `terra_acquire_mesh_resource` /
`terra_release_mesh_resource` loans. A loan holds the same immutable resource as
the Native cache and display; it adds no position/UV allocation. The weak registry
accounts each payload once, including loans retained by background work after
the displayed cut changes. Trimming skips borrowed resources, manifest reset
rejects live loans, and context destruction releases them all.

Worker v21 uses these loans for measurement and partition inputs. Frame/job
reference counting ends the Native loan only after the final borrower releases it.
Getter-backed arrays rebind after Wasm memory growth; cooperative triangle loops
reacquire views on resumption. Block-local refinement preserves those getters,
and the independent partition-template cache copies the UV data it retains.
Only upload/recovery payloads sent to the rendering host are copied and transferred.
The Native, host and GPU payloads keep separate admission and receipt lifetimes;
there is no fourth Worker payload reservation. Idle cancellation and late RPC
completion report actual Native ownership even without an outstanding request.

This adapts desktop shared-reference lifetime to one Worker/Wasm owner, without
introducing shared-memory threads or exposing native buffers to transfer. It does
not establish joint scene feasibility: current display, replacement geometry,
imagery, UV output and production workspace still have to fit together. Package
size is advisory; runtime admission, precision and convergence remain independent.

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
formats and the deployed upstream data services remain unchanged. The unified
model was introduced in ABI 4. The current C ABI is 20 and the Worker protocol
is `terra.worker.v20`: immutable mesh preparation, complete boundary groups,
native/JS/GPU credit before production, exact mixed-cut receipts, and prepared
UV sampling support the current handoff. Revisioned partial visibility changes
demand without cancelling compatible projection work. Historical increments below describe
their original versions. Development interfaces are replaced without old-ABI
compatibility.

Worker v20 moves projection-region payload across the platform boundary in a
transferred Float64 buffer with per-mesh spans. The Worker retains its immutable
measurement objects; only a fresh wire allocation is detached. The receiving
adapter reconstructs the exact UV bounds, triangles, projective coefficients,
optional numerator bounds and scalar values before publication. Full snapshots
remain full snapshots, so dropped previews do not remove later supporting data.
No geometric quantization, changed SSE, or old-protocol compatibility is added.
The browser still owns measurement reconstruction and display-side SSE work;
this transport change alone is not complete-scene feasibility or a frame-time
guarantee.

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
`api`, `core`, `camera`, `diagnostics`, `imagery`, `interaction`, `math`, `resources`, `runtime`,
and `terrain` modules.
These modules may depend only on other portable SDK modules. The public facade
accepts a runtime factory; `adapters/browser/terra_viewer.js` and
`adapters/miniprogram/terra_viewer.js` compose the appropriate Wasm/WebGL runtime.
The browser entry supplies Worker creation; the shared runtime owns its lifecycle
and recovery without importing the browser client. Platform integration belongs
to `adapters/browser/`, `adapters/wasm/`, `adapters/webgl/`, and
`adapters/miniprogram/`. The Wasm ABI reader is independent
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

The WebGL adapter separates shader initialization (`surface_programs.js`),
sky/overlay drawing (`surface_effects.js`), display preparation/submission
(`surface_draw.js`), optional exact draw-input retention (`surface_commands.js`)
and read-only state reporting (`renderer_diagnostics.js`). The renderer still
owns GPU resources, partition scheduling and handoff orchestration. These are
execution boundaries, not a completed extraction of presentation ownership;
the current upgrade decision and remaining contracts are at the start of
`SDK_PRODUCTIZATION_PLAN.md`.

Directory extraction is the first step of the runtime upgrade, not completion
of the product plan. `sdk/js/runtime/frame_coordinator.js` currently provides
one host display callback that processes camera animation, input, submission and state
notification in that order. `enqueueWork()` coalesces model/resource wake-ups by
key into an independent host task. Each turn processes at most one captured job
per key and yields after a cooperative 4ms slice; individual producers retain
their own work limits. Pause/destroy cancel owned callbacks; finite I/O
retry and batching timers still belong to their resource owners. The existing
geometry/texture presentation and receipt rules remain unchanged.

WebGL `advanceResources()` prepares images/UV, polls completion receipts and
issues admitted uploads without waiting for a display callback. The host wires
`requestResources(delay)` and `cancelResources()` to its task coordinator;
pending receipts request a bounded delayed poll, and idle work has no timer.
Only `render()` publishes a replacement display surface and surrenders its old
pins. Completed resources merely request the next necessary display, which uses
the latest camera. One display plus one resource submission remains the GPU
bound; each batch publishes only after its own receipt. This is independent
scheduling on the same JS/GL context, not concurrent GPU execution or immunity
to a synchronous long task. Desktop `terrain_model_thread::run()` independently calls
`update_refine()`; only cut exchange consults display frame counters. It does not
make desktop GL uploads independent of their rendering context. The fixed-frame
software-GL cost measurements and held-display callback proof are documented at
the start of `SDK_PRODUCTIZATION_PLAN.md`. Held-display contracts cover task and
upload progress, receipt barriers, old display ownership, latest-camera
submission, pause, context loss and destruction. Full scene feasibility and
industrial performance remain separate acceptance requirements.

Imagery request order uses the error of usable ancestor coverage, not just the
nearly uniform error of the final target cut. The portable `ImageryPyramid`
scales target error by the quadtree density ratio; the resource owner resolves
the GPU-ready predecessor. This is a conservative urgency estimate, not a
measurement of blended pixels or proof that a complete scene fits its budget.
Partly produced sibling groups retain completion priority. Merely queued work
owns no producer and is re-ranked after demand/readiness changes, without
cancelling active inputs or bypassing retry backoff. Group ordering is preserved
through the network queue and the bounded decode/upload path. Direct requests
still skip unnecessary intermediate images; publication remains atomic per
required group and retains the previous display until replacement is legal.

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
This exposed the need for persistent work and publication under changing camera
revisions. Generated evidence is in
`viewer_verify_output/frame_coordinator/`; it is not a hardware performance claim.

`sdk/js/terrain/terra_terrain_epoch.js` now owns an in-progress selection scan in
both Worker and direct Wasm runtimes. A scan retains its camera, viewport and
threshold until native pending priorities are drained. The next epoch reads the
latest desired view; intermediate pointer notifications are not replayed. A
queued request cannot combine an old threshold with a resized viewport. Native
topology/time budgets and the CPU/GPU presentation receipt remain in force.

Worker terrain construction no longer aborts on each camera notification, and
the runtime accepts completed immutable geometry and its data requests even when
selection lags input. Rendering always receives the live camera separately from
the model's selection camera. Readiness still reports a lagging selection as
incomplete, while GPU geometry admission does not wait for camera equality.
`terrainSelection` exposes desired/prepared/presented view revisions and the
presented mesh revision. Scenario reports now count terrain publications and mesh
changes; coverage alone is no longer sufficient to pass navigation evidence.

This follows the desktop `terrain_model::update_refine` parameter snapshot and
`update_swap_cuts` publication separation. It does not copy the desktop's 50ms
texture work loop. It also does not yet eliminate the cost of scanning a large
topology, bound every inner model-preparation operation, or implement the shared
resource ledger. Those remain part of the upgrade below.

The selection-epoch increment passed `scripts/verify_baseline.sh` and
`scripts/verify_sdk_release.sh` with zero compiler warnings and 125 Web checks.
Real-Wasm tests move the camera after a Worker packet completes but before it is
adopted, and split direct-Wasm priority scans across continuing input. They check
that geometry advances without presenting the old selection camera.

The local service on port 18766 serves the rebuilt browser/Worker bundles. The
latest bounded Tianditu replay recorded 56/12/16 sampled terrain publications
and 51/11/16 sampled mesh changes for roam/flight/oblique respectively, with zero
reported blank or missing samples. After restoration, selection caught up in
1.65 seconds. These are sampled counters, not an exhaustive publication log.
An earlier replay failed the ten-second post-motion catch-up limit; two subsequent
independent runs passed without another SDK change. Its cause is **unresolved**,
so the increment is not evidence of bounded convergence for all scheduling and
network interleavings. The driver now retains a bounded post-motion queue/version
timeline and failure state. Preserve the initial failure as well as the passing
evidence in `viewer_verify_output/terrain_epoch/` when investigating admission and
presentation waits. Tests close their owned browsers; the manual service remains
running. No remote application or data service was deployed.

Resource admission now lives in `sdk/js/resources/resource_cache.js`. Producers
reserve bytes and an entry before allocating; they commit only completed owned
content. Pins cannot be evicted to fund a reservation. A denied reservation does
not evict a partial set of victims. Geometry admission precedes buffer creation,
and capacity pressure waits for an ownership/budget change instead of scheduling
an endless sequence of rejected uploads.

`adapters/webgl/texture_store.js` owns image I/O, decoded images, texture residency
and source lifecycle separately from draw submission. It reserves the declared
tile's decoded-image and mipmap capacity before requesting it. Real image sizes
reconcile that estimate before cache admission. Aborted decoders retain their
reservation across a source change until their promise actually settles, and
late decoded images are closed. A source switch cannot spend those bytes twice.
This bounds admitted/reserved texture capacity; browser-internal fetch/decode
scratch and unexpectedly large provider images are not a proven process-memory
bound. Worker/native meshes, retained CPU geometry and partition working buffers
still require the shared resource ledger in P1.

`sdk/js/terrain/surface_handoff.js` records each candidate's preparation,
geometry/capacity/partition/imagery wait, submission eligibility and actual GPU
submission. Renderer statistics and the demo debug panel expose its wait reason
and age; scenario reports retain these states and reserved texture bytes. This
does not turn the current whole-terrain-cut barrier into a local replacement
transaction. It makes that barrier explicit and preserves the submission receipt
invariant while the remaining ownership redesign is implemented.

The resource/handoff increment passed the native build with zero warnings, the
remaining full baseline (including viewer/nav3d), and the release gate with 125
Web checks. Reservation and cancellation contracts run against both source and
the packaged modules. The package contains 31 JavaScript modules and totals
507,255 core bytes under the existing 524,288-byte gate.

The rebuilt local Tianditu demo completed three eight-second trajectories with
60/11/18 sampled terrain publications and no reported blank/missing samples.
Post-motion selection caught up in 1.59 seconds. Texture reservations peaked at
1,835,004 sampled bytes; the largest sampled resident-plus-reserved texture
charge was 65,448,476 bytes against the 100,663,296-byte configured capacity.
The new handoff evidence identified a **2.66-second `partition-build` wait during
flight**. Passing coverage/catch-up checks does not make that latency acceptable
or establish final image convergence. The earlier ten-second failure remains
unexplained; the next scheduling work must address this recorded partition wait
and the whole-cut dependency instead of increasing timeouts. Evidence and the
deployed bundle hashes are retained in `viewer_verify_output/resource_handoff/`.
The test browser/containers exited and the user service remains on port 18766.

Partition preparation now has an explicit resumable task owner. A cooperative
slice returns to the Worker scheduler after eight checkpoints or a four-ms soft
budget; the scheduler can advance terrain and imagery before continuing it.
Previously yielding admitted only controls while the entire partition request
still owned the work queue. Direct-Wasm preparation uses the same resumable task
instead of draining it synchronously on the render thread. The budget is checked
between generator checkpoints, not a preemptive bound on every JavaScript call.

The renderer prioritizes individual handoff cells, then display cells, then
ordinary refinement, with age ordering within each priority and at most eight
same-priority cells per active request. Re-demanding a queued cell raises its
priority without duplicating it. Source/context/Worker replacement, pause and
geometry retirement cancel active work; ordinary camera movement keeps useful
immutable partitions. A cancelled completion cannot create an empty ready cell.
The first live replay of task scheduling alone still recorded a 3.34-second
flight partition wait (3.28-second oldest dispatch wait versus 0.43-second
maximum individual task time). Coverage and stopped-camera catch-up passed,
but this was **not** a latency improvement. Its evidence is preserved under
`viewer_verify_output/partition_scheduling/initial_*`.

Live camera previews now reject provably invisible UV blocks using their
precomputed spatial boxes and the six current frustum planes. They do not walk
triangles or calculate texture SSE on the render thread. Unknown/intersecting
blocks retain infinite error; a visibility preview never authorizes coarsening.
Both presentation compatibility and queued work use those bounds, preventing
offscreen old-image partitions from holding the whole-cut barrier. A wholly
invisible active batch can be cancelled, and returning to the region recomputes
visibility and reuses completed immutable partitions. Missing/incomplete bounds
remain conservative. Queue/CPU ownership is also released on geometry eviction.

This borrows the desktop model's bounded background turns and view-dependent
admission, rather than transplanting its Qt threads or terrain-bound texture
error metric. It does **not** remove the whole-cut terrain submission barrier,
bound partition scratch memory across all owners, or implement the remaining
persistent native-priority redesign. Queue ages and task elapsed time accompany
handoff waits so those remaining costs can be distinguished in navigation runs.

The completed partition/visibility increment passed the full baseline and release
gate (125 Web checks, zero compiler warnings, 512,809 core bytes). After adding
the preview bound, the baseline reused this increment's unchanged successful
native build and reran its remaining gates. Both source and distributed modules
verify scheduling fairness, cancellation, priority promotion, conservative
visibility and re-entry after a camera reversal.

The final local Tianditu replay reported 56/10/17 sampled publications for
roam/flight/oblique, with no reported blank/missing samples. The maximum sampled
flight partition wait was 1.65 seconds, and post-motion selection caught up in
5.17 seconds within the unchanged ten-second check. This is one network/software
GL replay, not a demonstrated latency bound or statistical performance gain.
Final imagery was still refining with fallback cells, and terrain quality was
not yet converged; the screenshot is not a final-quality acceptance image. The
second-scale wait and whole-cut dependency remain open engineering work.
Final evidence, the initial unsuccessful latency result and deployed hashes are
retained in `viewer_verify_output/partition_scheduling/`. The local user service
remains on port 18766; the test-owned browsers and containers have exited.

Native terrain work now has two operations: `terra_advance_terrain` advances
CBDAM priorities, topology, height preparation and the request frontier;
`terra_update_step` also publishes an immutable render frame. A held candidate
therefore no longer stops the model or data frontier. The Worker gives model
advancement the same bounded turns as terrain publication, interleaved with
partition and imagery jobs. It returns progress and requests, without copying
or allocating a new render mesh snapshot. The direct Wasm path uses the same
native contract and retained selection epoch.

This follows the desktop `terrain_model::update_refine` / `update_swap_cuts`
separation, preserving actual GPU submission as the presentation receipt. The
model can advance past a candidate while that candidate's positions, UVs, IDs,
published state and sequence remain unchanged. After submission, the next
publication uses the advanced model. Settled model work parks behind a held
candidate; new camera input, records or the receipt wake it. A completed old
camera epoch continues into the latest desired view before parking. Resume
wakes display submission independently of model work.

Diagnostics expose `terrainProgress` separately from published `resources`,
with the Worker generation and selection revision, and record `modelAdvance`
wall time separately from `fullUpdate`. These times include Worker queue delay.
The native topology/priority limits remain in force, but height preparation and
request assembly are not preemptible: this change is not a hard four-ms bound
on the entire native call. It retains the existing native memory caps; it does
not yet establish one aggregate memory budget across all owners.

The whole-cut display barrier still exists. This increment removes its back
pressure on model/data progress; it does not by itself make local texture
replacement atomic or guarantee smooth image convergence. Local replacement,
boundary consistency and aggregate admission remain required below.

The first browser release run exposed a separate consumer-side completion gap
after rapid zoom and Worker recovery: a complete tile-demand cut could declare
planning complete while the renderer still lacked measurements for some current
models. Unknown preview error then appeared as a quiescent precision limit with
no work scheduled. Worker-driven completion now requires measurements for every
current target, and either a demanded draw or an authoritative invisible result.
An incomplete consumer keeps the continuation alive; the completed Worker
snapshot can replay its full measurements. Ordinary unchanged continuations
still use deltas. Missing measurements are not accepted as finite SSE or as a
reason to coarsen. The initial failed browser evidence is retained in
`viewer_verify_output/model_advance/failed_web_evidence.json`.

The model/publication increment passed the full baseline and release gate with
zero compiler warnings and 125 Web checks. After the consumer completion fix,
the final baseline reused this increment's unchanged successful native build
and reran the other gates. Native and real-Wasm contracts hold a candidate while
new records advance height preparation and priority work, verify immutable
positions/UVs/IDs and a valid later GPU receipt, and verify that a settled runtime
parks, wakes on camera input, and resumes submission after pause. The distributed
modules also pass the missing-measurement recovery contract. ABI 5 Wasm is
174,170 bytes; the core package is 516,709 bytes under the existing 524,288 limit.

The rebuilt local Tianditu demo completed the three eight-second trajectories:
51/13/16 sampled terrain publications and 8/2/1 independent model turns for
roam/flight/oblique, with no reported blank/missing samples. Maximum sampled
handoff waits were 382/419/253 ms; stopped-camera selection caught up in 2.47 s.
This is one software-GL/network replay, not a statistical or hardware latency
guarantee. Model-turn wall times include Worker queueing and reached 143 ms.
Final imagery was still loading and had not met current-view quality; the
post-pause screenshot is not final image-quality acceptance. Full visual
continuity and convergence remain part of P0/P1 below. Evidence, the initial
failure and deployed browser/Worker/Wasm hashes are retained in
`viewer_verify_output/model_advance/`. The service remains on local port 18766;
test-owned browsers, profiles and containers were closed. No remote deployment
was performed.

Resource availability is now independent of terrain partition readiness. The
portable `sdk/js/imagery/imagery_availability.js` computes an available image cut
from uploaded resources and visible sibling groups. `TextureStore` no longer
asks the current terrain candidate to prepare UV partitions before releasing an
image group's download staging slots. Its diagnostic `available` count replaces
the ambiguous `committed` count. An uploaded image is eligible for presentation;
it is not evidence of a submitted frame.

The renderer continues to require compatible partitions for local sibling
transitions and retains the actually submitted textures until the next GPU
receipt permits release. Tests hold geometry unavailable while completing image
uploads: siblings become available together, staging slots are released, and
the displayed parent remains pinned. The desktop reference separates layer
refinement from representation publication in `terrain_model::update_refine`
and `update_swap_cuts`; this change applies that ownership boundary to Web image
resources without importing the desktop threads or changing CBDAM topology.
The per-geometry partition replacement and whole-candidate submission barriers
still exist and are not claimed to be solved by this separation.

The deployed navigation driver now checks final imagery convergence, separately
from the existing ten-second camera-selection catch-up check. After selection
catch-up it allows twenty seconds for two successive covered, quiescent samples
with current-view measurements, no pending candidate, and either target quality
or an explicitly reported feasible precision limit. It also records bounded
numeric Resource Timing summaries for the test's existing requests, without
retaining source URLs or credentials. These browser timings do not isolate
upstream service time from the local proxy, nor include active unfinished
requests or Worker-owned fetches.

The initial replay against deployed `3b74fe6` failed this stronger check: after
20.09 seconds only 50.56% of target imagery was available, with three active
image requests, 38 frontier tiles and continuing terrain work. That observation
does not establish that partition gating caused all of the delay. It is retained
in `viewer_verify_output/local_handoff/initial_*`; it must not be converted to a
pass by increasing the deadline or accepting camera-selection convergence as
final image quality.

This increment passed baseline and release verification, including 125 Web
checks with zero compiler warnings. Baseline reused the unchanged successful
native build and reran all other gates; the release rebuilt and verified Wasm
and distribution artifacts. The core package is 515,255 bytes; ABI 5 Wasm is
unchanged at 174,170 bytes. The local 18766 deployment matches the active browser,
Worker and Wasm files. No remote service was deployed.

The updated live replay had no reported blank/missing samples and published
40/7/16 sampled terrain frames. Selection caught up in 1.31 seconds, but imagery
**failed** the twenty-second convergence check again: 61.36% of targets were
available after 20.28 seconds, with 34 targets missing and a 3.37-second sampled
flight handoff wait. This is not a demonstrated latency improvement. Completed
imagery requests had 21.3-ms median and 146-ms P95 duration, while final rendering
took 290 ms. A separate twenty-second stationary phase probe recorded 16.759
seconds in render calls, including **15.019 seconds in `gl.getError()`**. Geometry,
partition and texture upload passes together took about 32 ms. This identifies
the unconditional synchronous GL error query as a major main-thread blocker in
this software-GL environment; it does not establish hardware GPU timings.

The next submission work must separate command-submission receipts from
synchronous diagnostic error queries, preserving context-loss recovery and
allocation/error handling. Simply increasing fetch concurrency would not remove
this observed main-thread wait. All replay, timing, failure and deployed-hash
evidence is retained in `viewer_verify_output/local_handoff/`; the final image is
not accepted as converged. The browser's synchronous-query behavior is described
in [MDN's WebGL guidance](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices#avoid_blocking_api_calls_in_production).

The WebGL adapter now distinguishes command submission from GPU completion.
Ordinary frames do not call `getError`; the receipt follows issued draw commands
and a context-loss check, before presentation history or image pins are changed.
This is not a GPU fence. WebGL owns the lifetime of objects referenced by queued
commands after `deleteBuffer`/`deleteTexture`. The CPU/native receipt still cannot
be issued for an unprepared candidate or a frame lost during submission.
`viewer.debug.setRendering({webglErrors: true})` explicitly enables synchronous
per-frame diagnostic validation; it is disabled by default.

`adapters/webgl/gl_allocation.js` owns checked GPU allocation transactions.
Geometry buffers, partition buffers, index buffers, imagery and atmosphere
textures, and overlay buffers are validated before publication. A failed batch
deletes its newly created handles; cache reservations are released and geometry
or partition inputs remain available for retry. Index and atmosphere replacement
retain the predecessor until the new allocation succeeds. Overlay positions are
reused when the camera and overlay data are unchanged. Initialization failure
also closes the partially constructed renderer.

Allocation validation still uses a synchronous WebGL query and can wait for
earlier GPU work. Its cost is reported separately as `allocationValidation`;
the upload deadline remains a soft bound between allocation commands. This change
does not establish a hard frame-time bound, asynchronous GPU allocation, an
aggregate memory ledger or a complete device-out-of-memory recovery policy.
Context loss is detected both during drawing and by the browser event; the two
paths share one recovery transition. Failed/debug-rejected frames retain the
previous submitted imagery history and do not send a native receipt.

The first browser run caught a context-generation bug: recovery deleted stale
buffer handles through the restored context, leaving `INVALID_OPERATION` for
the first checked allocation. Recovery now clears old CPU ownership while those
handles are still marked lost, without issuing deletes against the new context.
The failure is preserved under `viewer_verify_output/gl_submission/`. The unit
contract rejects deletes of any buffer from the lost generation. The browser
wait loop also now requests a frame through the SDK clock instead of calling
`render()` independently on every poll. In the failed run, 4,103 renderer calls
versus 2,372 coordinator submissions exposed this extra workload. Immediate
pixel capture still draws before readback; image assertions, quality checks and
timeouts have not been relaxed.

The first live variant checked each resource separately. It passed the fixture
gate but **regressed** the real-data replay: selection catch-up took 7.95 seconds,
and after the twenty-second convergence window only one of 88 target textures
was available. Twenty decoded images occupied staging slots while 91 geometry
uploads held the candidate. Checking the first geometry allocation consumed the
shared deadline, repeatedly starving imagery. That variant is not the final
upload design; its evidence is retained as `per_resource_*`.

Uploads now stage geometry, a bounded partition job, and imagery into one
`GlAllocationBatch`. New handles remain private until one GL validation query
succeeds. Cache publication and reservation commits happen after validation;
failure deletes all staged handles, cancels reservations and restores inputs.
The three upload owners rotate first access to the time budget across frames,
so a slow geometry producer cannot indefinitely deny image upload. A test makes
each producer consume the entire deadline and verifies progress for all three
within three frames. Separate tests verify one query for multiple resources,
no publication before validation, and rollback of the complete failed batch.

The final batch implementation passed baseline and SDK release verification
(125 Web checks, zero compiler warnings, 518,146 core bytes). Baseline reused
the unchanged native build and reran its other gates; Wasm and distribution
artifacts were rebuilt and verified. ABI 5 Wasm remains 174,170 bytes. The local
18766 service was rebuilt and its browser, Worker and Wasm hashes verified.

The final live replay passed the unchanged selection/convergence checks. It
reported no blank/missing samples and 37/6/12 sampled terrain publications for
roam/flight/oblique. Selection caught up in 1.44 seconds; imagery converged in
the following 14.13 seconds with all 88 target textures available, no active or
queued imagery requests, no staged tiles, and 1.1603-px resolved error against
the 1.25-px target. The final camera is the demo's restored global view; this is
not a separate stopped-camera acceptance at the hiking endpoint. Final state is
explicitly **limited by terrain budget**, not fully terrain-ready. The image
target is met, but the larger P0–P4 product acceptance remains incomplete.

The maximum sampled flight handoff wait was 1.02 seconds. Rendering had a 2.9-ms
median but a 292.8-ms P95 and a 645.4-ms maximum; batch allocation validation
still reached 631.6 ms in software GL. Thus this result proves progress and final
imagery convergence for one bounded replay, not smooth hardware performance or
a frame-time bound. Remaining work includes the allocation wait itself, local
terrain handoff, persistent planning and total resource admission. Final and
failed evidence, screenshots and deployment hashes remain under
`viewer_verify_output/gl_submission/`. Test-owned browser traffic is stopped;
the user service remains running. No 49-server deployment was performed.

The P3 query foundation now separates two contracts. `sampleTerrain()` crosses
the Worker/C ABI to query the finest resident reconstructed CBDAM height fragment,
without constructing a mesh, pinning resources or changing requests/LOD/frame
sequence. It interpolates the containing grid triangle and returns the real-data
level and conservative horizontal sample spacing; synthetic zero-residual
refinement cannot claim new source precision. The scan is bounded by the existing
height-cache capacity and the runtime admits at most 16 pending queries. Worker
replacement and destruction invalidate old replies.

`sampleRenderedSurface()` uses the current displayed triangles for surface-bound
annotations. The former 4096-vertex nearest-neighbour scan and its `ready` claim
are removed. Missing local coverage returns unavailable, including the opposite
hemisphere. The desktop reference similarly checks patch containment before a
local height lookup; the SDK adds interpolated cache queries independent of the
current representation. Neither contract implies highest dataset precision or
collision safety. Native cache queries do not trigger demand loading yet.

Validation includes real planar mesh-centroid comparisons, globe poles/seams and
coverage rejection, zero-residual data provenance, bounded query ownership,
Worker destruction and rendered-query cache cleanup. The full baseline passed
using the preceding successful native build; the SDK release gate passed 126
browser checks. The final empty-draw guard then passed focused and distributed
facade/runtime tests, followed by Wasm/package/site regeneration. ABI 6 Wasm is
177,286 bytes; the final core package is 523,534 bytes under the unchanged
524,288-byte gate, leaving only 754 bytes of headroom. This is not a new hardware
performance or continuous-flight acceptance result. Evidence remains under
`viewer_verify_output/terrain_queries/` and `viewer_verify_output/terrain_query_*.log`.

The next P3 increment replaces `terra.view-state.v1` with v2 and the 32-byte
`terra_camera_v1` with 40-byte `terra_camera_v2`. Both globe and planar cameras
preserve `target.heightMeters`; `rangeMeters` measures eye-to-target distance,
without the old globe-radius offset. Zoom, pan fallback, motion trajectories,
Worker scale classification, public callers and package contracts now use this
same meaning. The public minimum range is 0.1 m and maximum tilt is 89.5 degrees.
No old-ABI or old-ViewState compatibility path is retained.

JS previews and native snapshots use the same double-precision altitude
calculation, avoiding subtraction of two planet-sized squared floats. The near
plane accounts for target range instead of depending solely on the far plane.
The globe far plane conservatively includes the reference horizon and a terrain
envelope of one percent of body radius. This envelope still needs a configurable
dataset bound for custom bodies or elevations outside that range. Conventional
WebGL depth precision across the resulting large near/far ratio remains an open
P3 issue; finite matrices and visible target pixels do not establish distant
surface separation or hardware image quality.

The unchanged desktop oracle still verifies physical camera poses and side
planes after translating the range input. Its old near/far constants are not the
new SDK policy. Analytic tests cover target heights -400 to 5000 m, ranges 0.1 m
to 20,000 km, target position, eye distance and depth mapping. JS/Wasm parity also
covers 2-m range at -400/0/1600-m elevation and 0/80/88-degree tilt. Browser tests
draw the target at -400 and 1600 m with 2-m range and 88-degree tilt, checking
actual non-background pixels. These are controlled camera/renderer fixtures,
not terrain-quality or hiking acceptance.

The native build passed 16 CTests with no warnings; the full baseline passed,
including 27 SDK tests and desktop viewer/nav3d checks. The release gate passed
127 Web checks. ABI 7 Wasm is 177,602 bytes; the core package is 523,915 bytes
under the unchanged 524,288-byte limit, leaving only 373 bytes. A final Worker
test input correction to actual range also passed its focused scheduling suite.
Evidence is under `viewer_verify_output/target_camera/` and
`viewer_verify_output/target_camera_{baseline,release}.log`.

The rebuilt local 18766 service passed the unchanged bounded live navigation
driver: roam/flight/oblique each ran for eight seconds with no sampled blank or
missing coverage, and 17/11/10 sampled terrain publications. After the scenarios
restored the initial global view, selection caught up in 8.87 seconds; imagery
converged in a further 9.17 seconds to 1.1465 px, with no active/queued imagery
requests or staged tiles. Final quality remains **limited by terrain budget**.
This is one replay, not a comparative speedup or acceptance at the oblique
endpoint. Flight render P95 was 298 ms and allocation validation reached 422 ms
in software GL; aggregate budget, local handoff and bounded scheduling work
remain necessary. Browser/Worker/Wasm deployment hashes and final capture are
recorded with the evidence. The manual service stays running; test automation
is closed after the bounded check. No 49-server deployment was performed.

This remains partial P3 work: target elevation is explicit and absolute, with
no automatic DEM lookup. Displayed-mesh clearance defaults to 2 m but is
approximate; unavailable or coarse terrain cannot guarantee collision safety.
Independent height demand, flight prefetch and pedestrian-height acceptance
remain open. The global-view
terrain limit also remains: the planner imposes separate visible-fragment,
decoded-record and reconstructed-height budgets. A rendered mesh byte counter
includes retained resources; it is not the node count or just one visible cut.
This change does not raise those capacities or claim that the shared resource
ledger/local handoff work is complete.

The native P2 admission increment removes repeated whole-graph accounting from
`sdk/src/frame/lod.cpp`. Each node carries its charged visible-fragment and split
contribution. Local topology changes and priority refreshes adjust those totals;
deleting one fragment of a shared child removes only that fragment's charge.
New children conservatively reserve visible capacity until measured. Priority
scans may still span turns, and partial scans still retain the previous complete
display cut.

A persistent capacity-reclamation queue tracks complete, unprotected sibling
closures. It uses the same quantized error and deterministic candidate ordering
as refinement, reversed for least-error-first reclamation. Normal threshold
coarsening retains its existing level-first order. Budget changes reclassify
previously protected dependencies, so reclamation need not wait for a new camera
view. Stable capacity-limited cuts retain both their limitation and unmet demand
without retrying blocked refinements until camera, data or capacity changes.

This follows desktop CBDAM's locally maintained refinement/coarsening heaps; it
does not transplant its thread or timeout policy. Tests repeatedly shrink and
restore node, visible-fragment and split capacities with one topology change and
three priority updates per turn, validate capacity against the returned cut, and
require refinement to resume on recovery. Unlimited selection still has the
existing one-shot/desktop-reference comparisons.

These changes eliminate the whole-graph recount after each mutation and the
whole-graph search for each budget victim. Resource-index synchronization,
height reconstruction, cut serialization and frame construction still contain
non-preemptible work; this is not a hard bound on the complete native turn.
GPU allocation waits and the whole-cut presentation barrier are independent
remaining costs. The shared cross-owner resource ledger is also still pending.

A fixed native CPU replay of twelve same-view budget shrink/grow rounds compared
the preceding `a4733d9` implementation with this change, using the same C++14/O2
compiler and a disabled clock cutoff. Total LOD call time was 2736.5 ms versus
236.7 ms; maximum single call was 43.70 ms versus 2.23 ms. The runs performed
5608/5612 topology changes and 56919/59775 priority updates respectively, so this
is not identical execution work or a Web frame-rate ratio. Capacity-limited
tie ordering and dependency reclassification can change the admitted cut.
The source snapshots, compiler identity, logs and limitations are retained in
`viewer_verify_output/lod_accounting/cpu_comparison.json`. Network, image
planning, height preparation and GPU work are outside this isolated measurement.

The first Web run after this optimization exposed a presentation deadlock after
rapid ascent. The background model had already reached eight roots, but candidate
186 still waited behind displayed frame 184 for three imagery bridges, with no
pending image requests or partition tasks. Independent reproduction identified
nested parent/child goals from different terrain fragments: the ancestor bridge
kept waiting for a cell to fade to the ancestor while the more precise bridge
kept that same cell at its finer goal.

`sdk/js/imagery/terra_imagery_presentation.js` now forms one ready world-cell cut
for every terrain fragment in a submission. Coarse footprints subdivide around
ready finer goals; shared cells choose the same finest resident goal regardless
of draw order. The renderer's bridge barrier also chooses one goal per old cell,
retaining settled finer goals as overrides while other cells finish fading.
This fixes conflicting transition ownership without skipping the fade or issuing
a native presentation receipt before a real submission. It does not remove the
whole-terrain-cut publication barrier.

The new nested-goal renderer contract fails on the preceding renderer, passes
with the existing 201-ms fade check on the fixed renderer, then reverses fragment
submission order repeatedly and verifies one stable cell binding and one receipt.
Portable tests separately check common subdivision, finest-goal selection and
source cleanup. Failed Web evidence and the negative control are preserved under
`viewer_verify_output/lod_accounting/failed_*` and
`viewer_verify_output/lod_accounting/baseline_nested_handoff.log`.

The final implementation passed the native build (16 CTests), complete baseline
(including 27 SDK tests and viewer/nav3d) and SDK release gate, all with zero
compiler warnings. The Web gate passed 127 checks, including 35 latest-camera
coarse-coverage updates during rapid scale changes and subsequent convergence.
ABI 7 Wasm is 177,817 bytes. The minified core package is 523,471 bytes under the
unchanged 524,288-byte gate. Shared C++ candidate types and direct utility imports
avoid duplicate container code and repeated property names in the package;
the initially failed size check remains archived. Source and exact distributed
modules both run the new presentation and resource contracts.

The rebuilt local 18766 service passed the unchanged live driver with three
eight-second roam/flight/oblique scenarios. It sampled no blank/missing coverage
and 38/9/15 terrain publications. After restoring the global view, selection
caught up in 1.99 seconds and imagery converged in a further 17.23 seconds to
1.1465 px, with no outstanding imagery requests or staged tiles. Final terrain
quality remains **limited by terrain budget**. Flight render P95 was 168.3 ms,
its maximum was 769.6 ms, and its maximum sampled handoff wait was 2.06 seconds.
This is not industrial smoothness or a hardware performance claim; in particular
the image convergence delay and presentation/GPU waits remain unresolved work.
The deployment hashes, capture and numeric evidence are retained under
`viewer_verify_output/lod_accounting/`. Control-plane checks confirm all owned
test browsers, containers, profiles and temporary displays exited, with the
user's local service active and linger enabled. No 49-server deployment occurred.

The next P1 increment introduces local terrain replacement in
`sdk/js/terrain/surface_replacement.js`. It derives dependencies from the actual
old/new mesh boundaries in the internal imagery model's coordinates, rather than
using external source tiles, bounding-box overlap or upload order as topology.
Collinear boundary segments are swept together, including differing sampling
densities and the longitude seam. Same-side old/new fragments belong to one
replacement; an internal edge or a changed boundary polyline also joins the
adjacent side. Only boundaries whose interpolated world positions agree within
one micrometre can separate transactions. This is conservative dependency
grouping, not a new terrain tessellation or a proof of WebGL depth precision.

The dependency scan uses a cancellable cooperative task and persists across
display callbacks. Invalid or unsupported model coordinates retain whole-cut
handoff. A Worker generation or index-layout change also retains whole-cut
handoff; numeric resource IDs from separate owners must never be mixed. Work
still includes per-patch boundary sorting and per-line event sorting, so the
complete scan has no claimed hard four-millisecond bound.

The WebGL adapter independently admits each dependency group after its geometry,
required imagery partitions and existing texture transitions are ready. Until
then it draws that group's previous fragments. Successful drawing publishes a
mixed surface and removes GPU pins only for the replaced region; another group
can then use the same capacity. A failed GL diagnostic or context loss publishes
no local receipt. Old native/CPU frame ownership still waits for the final frame
receipt, and the existing independent model advancement remains active behind
that receipt. Per-region native retirement and admission across all resource
owners are still required; this increment does not eliminate the full-frame
CPU publication barrier.

Ground dragging and `sampleRenderedSurface` now read the actually submitted mixed
surface. Its revision can advance before the native frame receipt; it is not a
claim that the desired terrain selection is complete. Navigation evidence retains
`transition.localReplacement` preparation/group/submission counts alongside the
existing full-frame handoff state. Shared boundary changes remain atomic even
when one of their replacement meshes has already uploaded.

The focused renderer contract constrains capacity to the old two-patch cut plus
one replacement. It verifies actual draw buffer bindings, raised interior terrain
queries, rejected submissions, independent progress and subsequent completion
without increasing capacity. A second fixture changes the common edge and must
retain both old patches until both replacements fit. The preceding renderer fails
the independent-progress assertion because it continues drawing the complete old
cut. Portable tests cover refinement/coarsening, draw-order independence, seam
dependencies and cancellation; real-Wasm contracts also partition native CBDAM
draw sets without losing or duplicating fragments.

Distribution minification now enables Terser's safe compression while retaining
public property names, function/class names and disabling unsafe transforms. The
same source contracts execute against the exact distributed modules, including
local replacement and its renderer integration. The existing package-size limit
is unchanged. This is a package build change; the workstation browser bundle
continues to use the source module graph.

This increment passed the complete baseline using the unchanged native build,
including the SDK and desktop viewer/nav3d gates. The final release gate rebuilt
Wasm/packages, ran source and distributed contracts, and passed 127 Web checks
with zero compiler warnings. ABI 7 Wasm remains 177,817 bytes; the compressed core
is 519,357 bytes under the unchanged 524,288-byte limit. The final facade contract
also verifies that preparing a frame does not move surface-bound features, while
a real local submission can update them before the whole-frame receipt.

The local 18766 service was rebuilt and its browser/Worker/Wasm hashes checked.
Three bounded eight-second Tianditu navigation replays reported no blank or
missing samples and 69/8/17 terrain publications for roam/flight/oblique. Local
replacement was observed in four roam samples (up to four of five groups
submitted) and 21 oblique samples (up to two of three groups submitted). The
flight samples did not capture local replacements. These are sampled state
observations, not exhaustive transaction counts or proof of continuous pixel
quality at every frame.

After restoration to the global view, selection caught up in 1.90 seconds and
imagery converged in a further 14.97 seconds to 1.2491 px against the 1.25-px goal.
Terrain remained limited by terrain budget. Flight's maximum sampled whole-frame
handoff wait was 1.35 seconds; software-GL render P95 was 274 ms and its maximum
343.2 ms, with allocation validation reaching 331.6 ms. The replay is not a
controlled performance comparison or industrial smoothness acceptance. Native
CPU retirement, admission accounting across all owners, long GPU waits and
near-ground/hardware temporal-continuity acceptance remain open.

Evidence and the preceding-renderer negative control are retained under
`viewer_verify_output/local_replacement/`. Final control-plane checks found no
owned browser, automation, profile or temporary display left running; the user
service remains active with linger enabled. No 49-server deployment occurred.

## Local native and CPU retirement

The next increment extends local GPU handoff through all three terrain display
owners: the native `presented_surfaces`, Worker `MeshFrames` and host
`MeshFrames`. ABI 8 adds `terra_retire_meshes`, naming the current candidate and
the old resource IDs no longer present in a successfully submitted mixed cut.
The host excludes retained neighbours and shared candidate resources. The
native API requires positive, strictly increasing IDs and atomically rejects
candidate resources, unknown ownership and stale sequences. It performs no
temporary ID allocation or sorting. The full-frame receipt still transfers
complete ownership after the candidate is submitted; local retirement does not
publish another frame or unlock the one-candidate publication barrier.

`sdk/js/terrain/mesh_receipts.js` owns receipt ordering independently of WebGL.
Only the renderer's successful local-submission notification produces a release
request. One RPC may be in flight, with one coalesced newer resource snapshot;
the full receipt follows those releases. A failure retains host ownership until
recovery or the complete receipt, and owner/reset generations reject late
completions. Worker controls process local and complete receipts in FIFO order
ahead of background work. The renderer no longer retains the initial full cut
through an unused replacement-plan reference.

CPU owners replace their retained-resource maps instead of mutating maps shared
with ongoing imagery snapshots. Already-started measurement/partition work owns
its immutable inputs until it completes. New partition requests for a retired
Worker resource return no result and use the renderer's resident geometry when
needed. This prevents ownership reclamation from invalidating independent work.
Native idle caches can still retain released meshes within their existing
limits, and renderer caches can still own their CPU/GPU copies. Local-retirement
counts and position/UV array bytes therefore describe released host ownership,
not process-memory reduction or aggregate budget compliance.

Contracts cover invalid-batch atomicity, retained neighbours and candidates,
real native/Wasm mesh retirement, Worker copy release and retransfer on return,
queued receipt coalescing/order, failed RPCs and resets with reused numeric IDs.
Renderer contracts verify that failed GL submissions produce no local receipt.
This is another P1 ownership increment; the resource ledger, persistent
publication/admission across all owners and GPU-stall work remain required.

The complete baseline and release gates passed, including the fresh 16-test
native build, 27 SDK tests, viewer/nav3d regression, source/distributed contracts
and 127 Web checks. ABI 8 Wasm is 179,267 bytes; the core package is 523,882 bytes
under the unchanged 524,288-byte limit. An initial size-gate failure was resolved
by the ordered-ID native contract, removing temporary allocation and sorting
without weakening validation. Compiler logs contain no warnings.

The local 18766 service was rebuilt and deployed JS/Worker/Wasm hashes matched
the worktree artifacts. Three eight-second Tianditu replays reported no blank
or missing samples and 33/13/14 terrain publications for roam/flight/oblique.
The final local-retirement counters reached two meshes and 85,800 position/UV
array bytes. This proves the deployed handoff path was exercised; it is not an
aggregate memory-saving or performance comparison. Sampled whole-frame handoff
wait reached 1.04 seconds in roam. Software-GL render P95 was 97.7/280.1/156 ms,
with a maximum flight render of 473.3 ms, so industrial smoothness remains open.

After restoration to the global view, selection caught up in 2.42 seconds and
imagery converged in a further 16.44 seconds to 1.1603 px against the 1.25-px
target. The final state still reports terrain-budget limitation. This bounded
run does not establish pedestrian support, long-run stability or continuous
pixel-level transition quality. Evidence is retained under
`viewer_verify_output/mesh_retirement/`. Final control-plane checks found no
owned browser, automation, profile or temporary display; the user service
remains running with linger enabled. No 49-server deployment occurred.

## Asynchronous checked WebGL uploads

This section records the earlier upload-only submission boundary. Its unbounded
draw-only path is superseded by **Bounded GPU submissions** below; the resource
validation and ownership contracts remain in force.

The next P1/P2 increment addresses the synchronous allocation query observed in
the preceding software-GL replays. The adapter prefers WebGL2 and stages new
geometry, UV partitions, indices, imagery, atmosphere and overlay resources
after drawing the available surface. One batch may be in flight. A fence and
flush end that batch; later display callbacks poll with zero timeout. Until it
signals, the renderer issues no further uploads or draws, retains its composed
image/submitted state, and coalesces camera input. This prevents new draws from
accumulating behind the fence and blocking the subsequent allocation check.

Only after completion does one `getError` validate the batch and permit resource
publication. Failed allocations, failed fences, obsolete source/partition owners
and context loss publish no resource or terrain receipt. An earlier accepted
item remains owned by its cache if a later publication callback fails. GPU
command-submission receipts remain distinct from GPU completion; this is not a
fence after every ordinary frame. Initialization and explicit debug error checks
still use synchronous queries. WebGL1 platforms retain checked synchronous
uploads; no guarantee of equivalent latency is made.

The [WebGL2 specification](https://registry.khronos.org/webgl/specs/2.0.0/)
defines the zero-timeout fence poll and supports the existing GLSL ES 1.00
shaders. Completion must be checked after yielding to the browser, rather than
spinning inside one JavaScript task. The adapter introduces no polling timer
outside the existing frame coordinator, so pause/destroy retain their ownership
of callbacks. A single driver upload call or initialization may still stall;
these APIs are not hard realtime. Waiting also delays visible camera submission
on a slow GPU, even though the UI thread remains available between callbacks.

Geometry uses its existing admission reservations. UV partition uploads reserve
their bytes before allocation and keep that charge until completion/cancellation,
including invalidated partition generations. `ResourceCache.retain` keeps an
upload's decoded/GPU charge alive after its key is removed or a source changes.
Retired content is unavailable by key, remains within byte/entry admission limits,
and is disposed once the final holder releases it. Releasing a resident holder
changes admission revision because it can become evictable. This is explicit
ownership for these stages, not a complete SDK/process memory ledger.

Delayed overlays retain their camera origin; drawing applies the difference to
the current eye, preventing asynchronous preparation from moving the feature.
Index and atmosphere replacements keep their existing buffers/textures until
validated replacements are ready. Context loss drops pending handles without
deleting them through a restored context. Stale callbacks cannot resurrect old
partitions or attach an uploaded texture to a removed source.

Diagnostics distinguish `allocationValidation` from `uploadWait`, with pending
batch bytes/wait and partition reservations exposed separately. `uploadWait`
includes preceding GPU work and host callback scheduling; it is not GPU execution
time. Navigation evidence records pending batches. Pixel tests wait for an actual
draw before default-framebuffer readback; their readback synchronization is test
instrumentation, not a new runtime wait. Tests cover unsignaled, failed and OOM
batches, retained display state, cancellation, retired-source accounting,
partition generations, overlay origin, context restoration and destruction.

The package compressor now renames module-local bindings/functions, retaining
public property names, class names and explicit error identities. Safe transforms
remain enabled and unsafe transforms remain disabled. Exact distributed modules
run the source contracts; the existing 524,288-byte limit is not increased.

This increment passed the complete baseline (reusing the unchanged native build),
27 SDK tests, desktop viewer/nav3d regression, real-Wasm contracts and the complete
release gate. All 129 Web checks passed in 172.4 seconds, including actual
WebGL2 asynchronous publication, WebGL1/WebGL2 elevated near-ground fixture pixels,
texture blend/reversal, panning and context restoration. These fixture pixels do
not establish real mountain hiking support. Compiler logs contain zero warnings.
ABI 8 Wasm remains 179,267 bytes; the compressed core is 512,370 bytes. The first
attempt exposed missing expected fields in cache-stat assertions; the next size
check rejected 528,906 bytes. Both were corrected without relaxing checks or the
size limit. Renaming CommonJS module-local bindings supplied the size reduction.

The local 18766 service was rebuilt and browser/Worker/Wasm hashes matched the
active worktree. Three eight-second Tianditu runs reported zero blank/missing
samples and 29/13/15 terrain publications for roam/flight/oblique. Main-thread
render P95 was 6.8/11.7/7.2 ms, with maxima 23.1/17.9/11.4 ms. Allocation validation
maxima were 19.6/5.3/5.6 ms. Pending batches were observed in all three scenarios.
These are measurements of this replay, not a controlled speedup comparison with
the preceding run or hardware performance acceptance.

GPU-completion observation still reached 557.5 ms in flight, and flight's maximum
sampled terrain handoff wait was 1.147 seconds. Camera-to-submit P95 remained
103.5/178.7/129.4 ms: main-thread responsiveness alone does not prove smooth visual
motion. Selection caught up in 2.246 seconds and imagery converged in a further
4.914 seconds to 1.2491 px against the 1.25-px goal. Terrain still reported budget
limitation, and retained diagnostics included upstream terrain HTTP 404s. The
final diagnostic window contained no GL allocation, context-restore or retirement
failure; it is not an exhaustive error history or a long-run stability claim.

Evidence is retained under `viewer_verify_output/gpu_upload/`. Final control-plane
checks found no owned browser, automation, profile, container or temporary
display remaining. The manual service is active with linger enabled; no 49-server
deployment occurred. The current upgrade plan and module responsibilities are
summarized in `SDK_PRODUCTIZATION_PLAN.md`; the larger work below remains open.

## Shared resource admission and partition output credits

The runtime now shares one resource ledger between the record cache, geometry
GPU cache, decoded imagery/GPU cache, GPU partitions and partition output arrays.
Admission plans local and cross-cache evictions before changing ownership. A
failed request evicts nothing; pinned display resources and active uploads are
ineligible. Leases track reserved, resident and retired bytes. Splitting a
reservation into published allocations preserves its total charge; cancellation
and release are idempotent. Availability notifications run in a coalesced
microtask after cache mutations, preventing observers from spending space between
eviction and reservation.

Standalone and runtime-owned geometry both reserve before GPU allocation. The
standalone geometry entry count remains a soft idle-cache target, allowing old
and new pinned coverage to coexist; local and shared byte admission remain hard
checks. Entry-count eviction resumes once display pins are released.

Repeated geometry/tile keys are deduplicated before partition production, and
GPU publication explicitly retires any previous allocation for the same key.
The browser ledger assertion exposed stale partition ownership after Worker
recovery and reset; the old path could overwrite a partition map entry while
leaving its buffers/charge behind. The targeted duplicate-publication regression
reproduced 198 charged bytes for a single 66-byte live partition before this fix.

The aggregate envelope is derived from the existing cache capacities, including
the record-cache allowance: current small/large defaults are 88/168 MiB. This is
neither the historic 40-MiB target nor a measurement of whole-process memory.
Resizing cannot revoke an old displayed cut's ownership; shrinking follows the
existing handoff rules, and diagnostics expose any remaining over-budget bytes.

Partition production reserves a finite output credit before starting its local
or Worker task. A job receives at most one third of the partition allowance.
The cooperative exact-cost pass rejects output exceeding that credit before
allocating clipped topology and output arrays. Accepted output is charged while
queued and uploaded, alongside a separate GPU reservation. Cancellation retains
the credit until the producer settles; partial uploads transfer GPU ownership and
release only the corresponding CPU output. A budget rejection waits for changed
admission conditions rather than immediately retrying on its own refund.

Worker initialization requires the matching `terra.worker.v1` protocol in both
directions. Older workers cannot silently ignore the output-credit contract;
the C ABI remains 8. Record-cache copies similarly reserve before copying, and
queued cached-record submissions recheck ownership when dispatched.

`getState().resourceMemory` and renderer `transition.memory` expose totals and
per-owner phases. Here `resident` means owned payload, not measured physical GPU
residency. Native/Worker/host mesh copies, derived topology/measurement caches,
construction scratch, network/submission copies, auxiliary GL resources,
JavaScript overhead and driver allocations are not yet covered. This increment
does not establish a complete SDK memory ceiling or complete the P1 ledger work.

The final source passed the full baseline with the unchanged full native build
reused, including 27 SDK CTests, viewer/nav3d regression, real-Wasm contracts and
exact distributed-module tests. All 138 Web checks passed in 172.772 seconds;
nine captured states independently reconcile the ledger against cache and
partition counters, including Worker recovery/reset and context restoration.
The original pixel, coverage, retry and convergence checks remain enabled.
Compiler logs contain zero warnings. ABI 8 Wasm is unchanged at 179,267 bytes;
the compressed core is 520,016 bytes within the unchanged 524,288-byte limit.

The rebuilt local 18766 service matched the frozen browser/Worker source hashes
and verified Wasm. Three eight-second Tianditu runs sampled zero blank/missing
states and 35/10/16 terrain publications for roam/flight/oblique. All 230 recorded
memory snapshots reconcile their owner/phase totals and remain within their
envelope. The managed-payload high-water mark reached 147,695,700 bytes
(140.9 MiB) against 168 MiB; final ownership was 135,665,077 bytes, with no
partition-output allocation, partition upload reservation or retired charge.
These totals exclude the owners listed above and are not process-memory peaks.

Render P95 was 7.1/9.4/7.8 ms, but camera-to-submit P95 remained
127.8/219.8/118.4 ms. Flight GPU-completion observation reached 607.3 ms and
sampled terrain handoff reached 809.5 ms. Selection caught up in 2.937 seconds;
imagery converged in a further 8.249 seconds to 1.2177 px against 1.25 px.
Terrain still reported budget limitation. These are one software-GL replay's
measurements, not a controlled performance comparison or industrial smoothness
acceptance; this increment establishes resource admission/lifetime correctness.
The retained diagnostic window contained upstream terrain-request failures and
no GL allocation, context-restore or mesh-retirement failure. It is not an
exhaustive error history or a long-run stability guarantee.

Evidence, including the failed duplicate-partition regression and final passing
run, is retained under `viewer_verify_output/resource_ledger/`. Control-plane
cleanup found no owned browser, automation, profile, container or temporary
display. The manual user service remains active with linger enabled. No 49-server
deployment occurred. The remaining upgrade scope below is still open.

## Projection metadata and bounded history ownership

Projection measurements no longer own terrain models. The Worker, renderer and
imagery planners exchange UV bounds, convex hulls and projective regions directly.
These consumers need the coverage envelope, not positions, texture coordinates,
triangle arrays or the model's derived acceleration structures. Partition fitting
obtains a model from its explicit geometry/frame owner instead of borrowing it
through a measurement-cache entry. Active immutable measurement and partition
tasks still own the inputs needed to finish.

`sdk/js/terrain/surface_measurement_cache.js` owns exact-view history. It retains
at most three views and 5,505,024 bytes of estimated numeric payload, counting
descriptors, hulls and regions rather than only region count. Views use LRU;
dead content IDs are pruned when a new history snapshot is recorded. Cache reads
return separate maps, so retirement cannot mutate an active job. Oversized views
may be partly cached, and conservative measurements are excluded. Neither case
changes the active exact result, requested SSE or native imagery coverage.

History stores an explicit projection schema and rejects model-bearing values.
Temporary diagnostics attached by a caller are not retained. Numeric records may
share immutable hull/region data; their accounting is a conservative payload
estimate, not measured JavaScript heap size. The cache does not bound active
clipping/coalescing scratch, native input copies or transport buffers. Full mesh
ownership/admission across native, Worker and host remains required before the
shared ledger can claim whole-SDK coverage.

The Worker protocol is now `terra.worker.v2`; all repository clients and the
native-imagery bridge use the projection schema directly. C ABI 8 is unchanged.
`getState().performance.workerMeasurementHistory` exposes the latest Worker cache
snapshot. It is separate from `resourceMemory`, whose covered owners are unchanged.
Tests preserve exact-view reuse and triangular UV clipping, check cache overflow,
retirement with active readers, invalid model ownership and source/distributed
Worker contracts. Browser captures independently check history capacity through
navigation, Worker recovery and WebGL context restoration.

This increment passed the complete baseline (reusing the unchanged full native
build), 27 SDK CTests, viewer/nav3d regression, source and distributed contracts,
real-Wasm imagery/Worker tests and the complete release gate. All 147 Web checks
passed in 169.002 seconds. Nine capture checks exercised history capacity, with
several synthetic views reaching close to the 5.25-MiB numeric limit while the
existing coverage and precision checks passed. Compiler logs contain no warnings.
ABI 8 Wasm remains 179,267 bytes with the same reproducible hash; the core is
521,866 bytes within the unchanged 524,288-byte limit.

The updated local 18766 service matched frozen browser/Worker hashes and the
verified Wasm. Three eight-second Tianditu runs sampled zero blank/missing states
and 31/13/18 terrain publications for roam/flight/oblique. All 189 sampled history
snapshots respected both limits; numeric-payload high water was 1,310,064 bytes.
All 240 shared-ledger snapshots also reconciled, ending with no partition output,
upload reservation or retired charge. Removing model references is established
by the ownership contracts, not a claimed measurement of reclaimed browser heap.

Camera-to-submit P95 was 122.8/107.9/104.5 ms and render P95 8.7/9.6/7.1 ms.
Flight still reached 891.9 ms for observed GPU completion and 1.723 seconds of
sampled terrain handoff. Selection caught up in 2.665 seconds and imagery in a
further 9.289 seconds, reaching 1.2491 px against 1.25 px. Terrain remained budget
limited. These measurements are an uncontrolled software-GL replay and establish
neither a speedup over the preceding run nor industrial smoothness. Full mesh
admission, active measurement bounds and the other remaining scope are open.

Evidence is retained under `viewer_verify_output/measurement_history/`. The
bounded browser check terminated, and control-plane cleanup found no test-owned
browser, automation, profile, container or temporary display. The manual service
remains active with linger enabled. No application or service was deployed to 49.

The following work remains required:

1. P0: extend the public-API trajectories with pedestrian-height hiking using
   accurate independent height demand, network profiles, queue age, GPU timing where available,
   reprojected temporal image continuity and hardware/long-run acceptance.
   Frame phases, input queue latency and bounded percentile telemetry now exist.
2. P1: build on the shared frame coordinator and local GPU replacement with explicit
   desired/prepared/presented state and a resource budget ledger spanning CPU, decoded
   images, GPU objects and transition reservations. Preserve coverage and retain
   resources until submission receipts permit release.
3. P2: persistent priority advancement under changing views, hierarchical local
   projection bounds, bounded active measurement storage and transferable deltas;
   checkpoints inside expensive work and backpressure across fetch/decode/upload.
4. P3: bounded flight-path prefetch, independent terrain demand with confidence,
   terrain-aware pedestrian navigation, dataset-bound clipping and depth
   precision, image filtering and verified terrain/imagery transitions.
5. P4: public API and error/quality contracts, scenario-driven demo acceptance,
   package documentation and real-device continuous-navigation/long-run gates.

CBDAM, the eight-root internal imagery model, deterministic terrain anchors,
source adapters, data formats and desktop regression oracles remain the basis.
Development interfaces are replaced directly; no legacy compatibility branch is
introduced. No cloud data/service deployment is required during local development.

## Incremental runtime contract and atomic mesh admission

The globe and planar runtimes now require the incremental mesh-resource
interface for both direct Wasm and Worker execution. Injected renderers must
implement `setMeshFrame` and `setCameraFrame`; injected direct adapters must
provide bounded updates, resource descriptors/copies and presentation/retirement
receipts. Missing methods fail initialization and destroy the initialized owners.
Runtime dispatch no longer tests an optional layout flag or falls back to
concatenated position/UV arrays. Native full-frame C APIs and low-level renderer
fixtures remain available for their independent consumers and parity oracles.

`MeshFrames.read` stages new content without mutating owned resources, then uses
the same admission transaction as received Worker packets. Admission rejects
duplicate additions, attempts to overwrite an owned content ID, unreferenced
additions, missing resources and invalid position/UV array shapes. Repeated draw
references copy each new content ID once. Indices, resource maps, copied-byte
accounting and the candidate change only after validation succeeds. Existing
display snapshots keep their resource identities after a failed copy or transfer.

If Worker-side content reaches the client but preparation or runtime admission
fails, the receiver discards the producer's candidate before retrying. A failed
delivery must not leave the producer waiting for a presentation receipt that the
receiver cannot issue. Ordered successful submission/retirement receipts retain
their existing semantics; the Worker protocol and C ABI are unchanged.

The previous revision was reproduced overwriting an owned mesh ID and retaining
a partial addition after rejecting a packet with a missing resource. New
contracts exercise both cases, a failed second native copy, repeated draw IDs,
client preparation failure, producer discard, subsequent publication and rejected
runtime adapters. Globe/planar runtime fixtures now exercise incremental
ownership instead of a separate full-buffer path. The real-Wasm Worker contract
also uses a renderer with no full-buffer method.

This is a prerequisite for complete mesh budgeting, not its implementation.
Allocation credits before native/Worker/host mesh production, active task holds,
the full-candidate publication barrier and GPU submission latency remain open.

The complete baseline passed with the unchanged full native build reused,
including 27 SDK CTests, viewer/nav3d regression, real-Wasm Worker/direct
contracts and exact distributed-module contracts. The complete release gate
passed all 147 Web checks in 172.587 seconds. Compiler logs contain no warnings.
ABI 8 Wasm remains 179,267 bytes with its previous reproducible hash; the
compressed core is 521,869 bytes within the unchanged 524,288-byte limit.

The rebuilt local 18766 service matched frozen browser/Worker source hashes and
the verified Wasm. Three eight-second Tianditu trajectories sampled zero
blank/missing states and 38/12/17 terrain publications for roam/flight/oblique.
Shared-ledger and measurement-history samples reconciled and remained within
their existing scopes and limits. Retained diagnostics contain six upstream
terrain HTTP 404s and no refresh, receipt, retirement or GL-allocation failure.

Camera-to-submit P95 was 124.1/327.4/113.6 ms, while render P95 was
6.4/14.9/6.6 ms. Flight's observed GPU completion reached 628.1 ms and sampled
terrain handoff reached 1.231 seconds. Selection caught up in 2.661 seconds and
imagery in a further 9.050 seconds, reaching 1.2491 px against 1.25 px; terrain
remained budget limited. This uncontrolled software-GL replay demonstrates
continued navigation and convergence, not a speedup or industrial smoothness.

Evidence is retained under `viewer_verify_output/mesh_admission/`. Control-plane
cleanup found no test-owned browser, automation, profile, container or temporary
display. The manual service remains active with linger enabled. No 49-server
deployment occurred; the full P0–P4 upgrade remains in progress.


## GPU upload work admission

Every normal frame upload batch now shares a byte and allocation-object budget
across geometry, UV partitions, images, indices, overlays and atmosphere updates.
The default allowance is 512 KiB and eight objects, in addition to the existing
CPU deadline. Four rotating stages prevent a busy owner from always consuming
the turn before another owner. WebGL1 uses the same admission path, while retaining
its synchronous checked submission. Initialization and explicit standalone
allocation helpers are outside this frame-work allowance.

This is submission work credit, separate from resident-memory admission. A single
indivisible asset larger than an allowance may run alone; it is still subject to
the existing memory limits. Consequently the batch invariant is
`bytes <= max(maximumBytes, largestBytes)` and likewise for object count, not an
absolute 512-KiB cap or a hard driver-call duration bound. Image cost includes
mipmap storage. Object count measures allocations, not every GL command or the
cost of generating mipmaps. `transition.gpuUpload.budget` describes the last
staged allocation batch; it is not GPU execution timing.

Partition uploads choose a prefix within the shared work credit before reserving
GPU space. If the selected prefix does not fit resident capacity, they try a
smaller prefix instead of rejecting the entire output. Each completed part
transfers its GPU lease and releases the corresponding CPU output charge. A
work-credit deferral preserves the decoded image or partition for a later turn;
it does not report permanent capacity limitation or publish an unprepared item.

Tests exercise cheap GL calls, all upload owners, fairness under an exhausted
CPU deadline, individually oversized images, and a partition output that fits
only when admitted a part at a time. The prior renderer fails the byte-budget
fixture. Browser captures also check the shared batch invariant and the exact
pending allocation charge.

The WebGL2 single-batch wait remains: no new draw is submitted until the pending
upload fence has completed and the batch has passed allocation validation.
Bounding work does not eliminate that presentation barrier. Resource reuse,
chunking large assets and the remaining local presentation/ownership redesign
must be evaluated against camera-to-submit latency, not render CPU time alone.


The initial online replay of work admission alone failed the existing ten-second
selection catch-up check: a latest-view candidate still had 243 fine meshes in
the upload queue although coarse coverage was ready. The old promotion guard
waited for that queue whenever memory admission was not blocked. With bounded
uploads this redundant dependency delayed complete coarse presentation. A
regression now reproduces it with exhausted work credit independently of memory
pressure. After the existing current-view coarsening, complete terrain coverage,
resident imagery and transition checks succeed, coarse presentation no longer
waits for unrelated fine uploads. Stale views, missing images and incomplete
coverage still cannot retire the old cut. Work-credit denial also precedes
geometry capacity reservation, avoiding pointless eviction or admission wake-ups.
The failing online evidence and deterministic counterexample are retained in
`viewer_verify_output/gpu_work_budget/initial/`; no test deadline was increased.


The corrected local Tianditu replay completed all three eight-second trajectories
with zero reported blank/missing samples and 28/8/11 sampled terrain publications
for roam/flight/oblique. Selection caught up in 1.355 seconds and imagery reached
1.1465 px against the unchanged 1.25-px target in a further 16.413 seconds. Terrain
remained budget limited. All 280 sampled upload states obeyed the allowance;
the largest sampled batch was 478,224 bytes and eight objects. No rendering,
allocation, retirement or receipt failure appeared in the retained diagnostics;
five retained terrain HTTP 404 diagnostics require separate source/data handling.

Camera-to-submit P95 was 82.9/34.5/71.2 ms. This uncontrolled software-GL replay
is not a statistical performance comparison: the largest observed flight fence
wait still reached 762.3 ms, and sampled handoff waits approached two seconds.
The result proves the tested work-admission and coarse-handover contracts, not
industrial smoothness or all-frame visual continuity. Test-owned clients exited;
the local manual service remains active on port 18766 with linger enabled.


The final sources passed the full baseline (reusing the unchanged full native
build), native/Wasm parity and lifetime checks, desktop viewer/nav3d, source and
distributed JavaScript contracts, and the release/package gates. The final Web
run passed 156 checks in 222.926 seconds. Compiler logs had no warnings; the
core package is 522,943 bytes under the unchanged 524,288-byte gate. Wasm remains
179,267 bytes, ABI 8, with SHA-256
`86473bcdee30a819b54e2e6b1161d4e8afe503add0528bd3d957b5bc354b60d3`.
Evidence is under `viewer_verify_output/gpu_work_budget/`. The overall P0–P4
upgrade remains in progress; no remote application or data service was deployed.

## Submitted terrain query surfaces

Ground queries now consume a snapshot of issued terrain draws, independently of
the complete representation used for mesh retirement. The previous callback
published every candidate mesh when the representation identity changed. During
a coarse-coverage handoff this could expose detail which was not yet uploaded;
later detail submission within that same candidate could leave queries stale.

`sdk/js/terrain/rendered_surface.js` retains only CPU resources referenced by the
submitted draw set, its index buffer, origins and the union of drawn UV cells.
It preserves identity when that set is unchanged. The WebGL adapter publishes
the snapshot after command submission and context/debug validation, including
changes within one candidate. A rejected draw publishes no new query surface.
`onSurfaceSubmitted` still reports the complete ownership representation for
local retirement; view culling must not retire meshes needed by a future draw.

`terra_ground.js` intersects only the submitted UV cells. With stencil background
coverage, submitted detail takes precedence over coarse fallback at the query
location; uncovered cells use the nearest coarse hit. Without that stencil mode,
ordinary nearest-hit behavior remains in force. Height rendering does not inherit
texture-only UV clipping. These are queries against the submitted mesh geometry,
not framebuffer readback or a guarantee of DEM accuracy or visible raster pixels.

The runtime owns a monotonic draw-surface revision. Ground-bound features and
camera clearance observe it instead of native frame receipts. Clearance runs as
a coalesced task after the drawing transaction, so detail submitted within one
candidate can adjust the camera without awaiting a native receipt or new input.
A Worker restart
retains the surface while the old GPU representation is still displayed. Context
loss invalidates it immediately; a restored surface becomes queryable only after
submission. `sampleRenderedSurface` no longer falls back to a candidate or a
complete ownership cut. Independent resident CBDAM height queries are unchanged.

Source contracts cover coarse-to-fine publication within one candidate, stable
snapshots, clipped-cell unions, multiple overlapping coarse hits, failed draws,
local retirement and query invalidation. The browser fixture uses different fine
and coarse heights while delaying a UV partition, so query results can be checked
against the actual draw boundary. This closes a query/presentation contract; it
does not remove the upload fence wait, whole-candidate barrier or global imagery
root readiness dependency. Full ownership accounting and independent navigation
height demand remain part of the active upgrade plan.

The final source passed the full baseline (unchanged full native build reused),
SDK/native/Wasm contracts, desktop viewer/nav3d and the release/package gates,
with no compiler warnings. Real WebGL passed 161 checks in 219.971 seconds,
including fine height 0 versus coarse height 0.5 in the delayed-cell fixture,
query/retirement separation, Worker recovery and context loss/restoration.
The previous committed renderer fails the added coarse-submission contract.
Core size is 524,279 bytes against the unchanged 524,288-byte limit; Wasm remains
179,267 bytes with ABI 8 and the preceding SHA-256. This leaves very little
package headroom; subsequent work must retain the package gate.

After updating the local service, the three eight-second trajectories reported
zero blank/missing samples and 24/4/12 terrain publications for roam/flight/oblique.
Selection caught up in 1.948 seconds; imagery converged to 1.1603 px in a further
18.045 seconds, with terrain still budget limited. Camera-to-submit P95 was
83.1/53.3/54.5 ms; observed flight upload wait reached 1.006 seconds and sampled
handoff wait 3.095 seconds. These uncontrolled software-GL results do not prove a
performance improvement or temporal pixel continuity. Four terrain HTTP 404
diagnostics remain a separate data/service concern; no retained render,
allocation, retirement or receipt failures appeared. Evidence is under
`viewer_verify_output/rendered_surface/`. Test-owned resources were removed;
the manual service remains active on port 18766 with linger enabled. No remote
deployment was performed, and the full P0–P4 upgrade is still in progress.

## Independent imagery root progress

Global fallback reserves only the physical source level-zero matrix. For the
2-by-1 geodetic adapter this means two images, each shared by four internal
texture roots; the eight-root CBDAM anchoring does not change. Previously the
whole first refinement level was also permanent mandatory demand. That consumed
eight more resident slots even when the visible cut needed entirely different
detail. Level one now follows ordinary visible demand; cached history can yield
under pressure unless an actual submitted display, transition or preparation
still references it. Roots retain first request priority and global fallback.
There is no unconditional global refinement prefetch.

This is a correction to coverage ownership, not permission to allocate more
memory. With 256-pixel GPU images, 48 MiB of local imagery space and a 256 KiB
production workspace, the conservative target allowance changes from 129 to 137
after two source roots and four replacement images are reserved. Every image/UV
group still needs actual shared-ledger admission, including old display holds.
An image-count allowance alone does not establish whole-scene feasibility.

The cache previously made **all** required roots a prerequisite for availability
and refinement. One delayed or failed source root therefore withdrew even
GPU-ready images in an independent region and stopped its child requests. This
was a runtime dependency bug, not a constraint of CBDAM or the internal pyramid.
The desktop `grid_texture_quadtree::read_roots` also treats successfully fetched
roots individually (`is_open_ = built_root_count != 0`); its synchronous startup
and terrain-bound texture error calculation are not copied into the Web SDK.

`imagery_availability.js` admits each uploaded root independently. New visible
siblings still wait for their local group to finish; terminal failures allow the
successful siblings to proceed with ancestor fallback in the failed cells. A
previously available resident tile stays available while a neighbour retries.
In the sequential request path, a failed parent no longer prevents requesting
its children. Availability remains separate from the submitted presentation
ledger: neither a completed download nor decoded pixels alone publish a texture.

`TextureStore` puts root requests first but also reserves and schedules bounded
local refinement groups. A terminally failed member is completed work for group
scheduling, while remaining a failure for quality reporting. Otherwise a failed
group could occupy transition slots forever. Existing decoded/GPU reservations,
presented-texture pins, concurrency and transition limits remain enforced.
The pyramid owns clearing its maps; duplicate clears and an unused root-key copy
were removed from the adapter.

Coarse terrain handoff checks imagery coverage of its **visible** coarse draws,
not unrelated source roots. `coverageReady` and `coarseCoverageReady` retain their
aggregate support-coverage meaning for diagnostics; the rendered `covered` state
uses an actual submitted current representation, missing bindings and geometry
readiness. A source failure can still report `degraded` while its usable regions
continue rendering. This state is not an all-pixel coverage guarantee.

Independent root availability also exposed a capacity-coarsening bug: permission
to use a budget-planned target was incorrectly applied to a still coarser ancestor
when that target had not arrived. Permission now stops at the planned level.
Only the existing single-cell capacity handover can temporarily free a finer
region; its neighbours retain their submitted fine images until replacement.

The controlled contracts cover delayed roots, terminal root/sibling failures,
descendant recovery, retained availability during retry, bounded reservations and
the existing coarse handoff/small-cache transitions. WebGL1 and WebGL2 fixtures
hold one root request, refine an independent visible region, read its actual
pixel, fail the root with HTTP 404, and retry it. They use local synthetic images,
not an external endpoint. The previous committed availability module fails the
new pending-root contract. This closes regional root dependency isolation; GPU
fence waits, the complete candidate barrier, full ownership accounting and P0–P4
device/scenario acceptance remain open.

The final sources passed the full baseline (unchanged full native build reused),
desktop viewer/nav3d, native/Wasm contracts, source and distributed JavaScript,
and SDK release/package checks with no compiler warnings. Real WebGL passed
169 checks in 220.745 seconds. Both controlled root fixtures read the fine red
pixel `[240,20,10,255]` while the other root was still pending; the coarse source
is blue. The first fixture run correctly selected the coarse level for its
128-pixel viewport and failed the test's fine-pixel expectation. The viewport was
corrected to 256 pixels, preserving the SDK's screen-error rule; the failed run
is retained with the final evidence under `viewer_verify_output/imagery_roots/`.
Core size is 524,214 bytes against the unchanged 524,288-byte limit. Wasm remains
179,267 bytes, ABI 8, with the preceding SHA-256. No native algorithm or external
texture schema changed in this increment.

The rebuilt local service passed the three eight-second online trajectories with
zero reported blank/missing samples and 23/7/10 terrain publications for
roam/flight/oblique. Selection caught up in 2.501 seconds; imagery converged to
1.1465 px against the unchanged 1.25-px target in a further 16.659 seconds.
Terrain remained budget limited. Camera-to-submit P95 was 90.0/56.4/50.7 ms;
flight upload completion wait reached 1.125 seconds and sampled handoff wait
2.683 seconds. These uncontrolled software-GL samples do not prove reduced
stalls or all-frame pixel continuity. All 277 sampled upload and managed-memory
states respected the existing limits; managed payload high-water reached
145,899,130 bytes, which is not total process memory. Retained diagnostics had
no rendering, allocation, retirement or receipt failure.

Test-owned browsers, containers, profiles and the temporary display were removed.
The manual systemd service remains active on port 18766 with linger enabled;
served browser/Worker/Wasm artifacts match the checked sources. No update was
deployed to the 49 server. The P0–P4 upgrade remains in progress.

## Bounded GPU submissions

The upload-only fence did not bound the command queue: when a camera frame used
only resident assets, the renderer could issue another frame on every callback
without observing GPU progress. A later upload fence then inherited all preceding
draw work. Consequently the former `uploadWait` statistic could include queued
camera frames as well as uploads and host scheduling delay.

The desktop `qgl_scene_view` uses a 25 Hz Qt timer and reads the current camera
controller/animation state in `paintGL`. The useful reference is consuming the
latest state independently of model preparation. Its Qt presentation loop does
not supply a WebGL command-queue bound; copying its fixed timer would neither
prove browser GPU progress nor satisfy the SDK's device-level frame-rate target.

The WebGL adapter now gives a frame's draws and bounded resource uploads one
`GlSubmission` completion boundary, even when no resources were allocated. Only
one such submission can be in flight. Later callbacks poll with zero timeout;
camera changes update the retained latest view without adding draws behind it.
The next admitted frame renders that latest view, with the existing complete
display cut and checked resident resources. Frame-only completion does not call
`getError`; allocation-containing submissions still validate before publishing
their new resources. This bounds the SDK's draw/upload queue, not driver execution
time, other application GL calls, or browser/OS compositing latency.

An actual render request is separate from a completion wake. Runtime callbacks
call `render(false)` to poll/admit only requested work; explicit adapter `render()`
still requests a draw through the same queue. Completing a frame with no changed
camera/resources does not start another draw or another completion wake. Model,
texture and camera mutations retain their render requests while the GPU is busy.
Pause retains the bounded pending submission; resume wakes it, while context loss
and destroy release completion handles and pending allocation ownership through
the existing cancellation path.

The [WebGL2 sync specification](https://registry.khronos.org/webgl/specs/latest/2.0/)
requires returning to the browser event loop before a new fence can signal. The
existing FrameCoordinator owns these callbacks; no spin loop, blocking wait or
second polling timer is introduced. WebGL1 remains a synchronous-upload fallback
without the WebGL2 queue guarantee. Initial resource setup, explicit debug error
queries, single driver operations and a slow individual frame can still stall.

Public diagnostics are `terra.performance.v2`, with `submissionWait` replacing
`uploadWait`; runtime state uses `transition.gpuSubmission`. Zero upload bytes
distinguish a frame-only submission. Web demo navigation reports and deployed
trajectory evidence advance to schema v2 and consume these fields directly.
No old-field aliases are retained. Wait statistics include host observation delay
and cannot be used as GPU execution timers or directly compared with the former
upload-only sampling population.

Texture support paths are also inserted once at their existing priority; the
pyramid owns clearing its maps. This removes a duplicate root collection/path
insertion and redundant adapter clears without changing source coverage or the
new per-region failure isolation. Package and upload allowances remain unchanged.

The controlled unit fixture holds a frame-only completion boundary through 25
camera revisions, verifies a single admitted draw, then verifies the latest camera
matrix and idle shutdown. The preceding committed renderer instead issues 26
draws. Existing OOM, stale partition/source, overlay-origin and context-lifetime
contracts remain active. The real WebGL fixture holds completion observation,
checks that no further draws/error queries occur, then releases it and reads
pixels at positions distinguishing the latest camera from the earlier view.
Its injected delay is a deterministic protocol test, not a slow-hardware benchmark.

The final sources passed the full baseline (unchanged full native build reused),
native/Wasm and source/distributed JavaScript contracts, desktop viewer/nav3d,
and release/package gates with zero compiler warnings. Real WebGL passed 173
checks in 190.200 seconds. After releasing the held fence, the latest-camera
fixture reads background `[6,11,18,255]` at the old rectangle position and terrain
`[38,93,99,255]` at the new position. Core size is 524,163 bytes under the unchanged
524,288-byte cap. Wasm remains 179,267 bytes, ABI 8, with the preceding SHA-256.

After the local service update, three eight-second trajectories reported zero
blank/missing samples and 24/2/12 terrain publications for roam/flight/oblique.
There were 54 sampled pending submissions with zero upload bytes. Selection
caught up in 2.239 seconds and imagery converged in a further 15.752 seconds to
1.2491 px against the unchanged 1.25-px target, with terrain still budget limited.
Camera-to-submit P95 was 67.2/242.4/59.5 ms, with maxima 197.8/261.4/64.6 ms.
The flight P95 is worse than the preceding uncontrolled replay's 56.4 ms even
though its maximum is lower than that replay's 849.2 ms. Different cache/model
evolution and software-GL scheduling prevent a statistical performance claim;
this result does **not** prove industrial smoothness or a general latency gain.
Submission completion observation reached 256 ms and sampled terrain handoff
wait reached 3.112 seconds. The next work must address single-frame cost and
complete-candidate handoff, rather than treating queue admission as sufficient.

Managed payload high-water was 145,806,342 bytes; it is not total process memory.
All sampled ownership and upload allowances passed. Six retained terrain HTTP
404 diagnostics remain a data/service concern; no retained rendering, allocation,
retirement or receipt failure appeared. Evidence is under
`viewer_verify_output/gpu_submission/`. The local service remains active on port
18766 with linger enabled; browsers, test containers, profiles and the temporary
display were removed. No application/service update was deployed to 49. The full
P0–P4 upgrade remains in progress.

## Terrain handoff independent of selection and GPU progress

A bounded probe of the deployed `aea2f42` renderer found 375 callbacks with a
candidate different from the display owner. The local-replacement guard rejected
180 solely for the display's coarse-coverage flag, 34 solely for unfinished
selection, and 130 for both; only 31 passed those guards. This is an observation
of one live replay, not a population estimate or a timing benchmark. The probe
and its control-plane cleanup are under `viewer_verify_output/handoff_preparation/`.

Two separate dependencies amplified the full-candidate barrier. First,
`currentTargetGeometryReady()` required the priority scan to finish even when
all meshes of the immutable retained cut were resident. That mislabeled an
otherwise complete displayed mesh as coarse coverage, blocking local replacement
by the next candidate. Second, dependency preparation advanced eight iterator
steps only during an admitted render callback. With one GPU submission in flight,
each CPU preparation slice inherited GPU completion latency.

Geometry admission now tests the actual mesh resources and omitted fragments.
Selection freshness remains a separate requirement for quality/readiness and
continues to enable stencil-backed root coverage for newly exposed pixels.
Unfinished priorities no longer prevent boundary-safe local replacement. Native
`retained_cut()` preserves the previously published cut while priority scanning
continues; height changes are still checked against the actual boundary
polylines. The desktop separation between refinement and `update_swap_cuts()`
informs this distinction; this does not import its Qt threading model.

The existing cancellable `CooperativeTask` now runs boundary preparation across
host event-loop turns, independently of subsequent GPU completions. Its result
wakes rendering once and never issues a draw or a receipt itself. The renderer
retains one plan for its current candidate. Pause, Worker reset, context loss,
destruction invalidate that plan; rendering also discards it when its candidate
changes. Late promise results cannot reinstate an invalidated plan. A preparation failure reports `surface_replacement_failed`
and leaves full-cut handoff available. Actual coarse-only displays, incompatible
index layouts/Worker generations, invalid boundaries and changed shared edges
retain their existing conservative rules.

The regression contracts use a pending priority scan and a memory allowance for
the old two-patch cut plus just one replacement. They verify that independently
ready terrain can appear without falsely reporting the current selection ready,
and that changed common edges remain atomic. Another contract holds GPU
completion while boundary preparation finishes, then permits a real submission
and checks that the second group uses capacity released by the first. All four
cancellation paths reject the delayed preparation result. The previous renderer
fails the resident-cut classification assertion; removing only the selection
guards still fails independent preparation behind a held GPU submission.

This increment does not remove the single complete native candidate or prove a
hard CPU slice bound. Per-patch boundary processing and per-line event sorting
remain indivisible work. Actual coarse-only displays, large connected boundary
changes and a slow individual GPU frame can still delay handoff. Multiple
independent versions, complete ownership accounting and device-level smoothness
remain part of the P0–P4 upgrade.

The final source and distributed contracts passed the complete baseline (reusing
only the unchanged full native build), SDK/native/Wasm checks, desktop viewer/nav3d
checks and SDK release gate with zero compiler warnings. Real WebGL passed 178
checks in 189.559 seconds. Its constrained two-region fixture reads the initial
color `[20,71,107,255]` in both regions; after the first local submission the
ready region is `[105,166,90,255]` while its neighbour remains
`[20,71,107,255]`. The other group then completes using the same 240-byte geometry
allowance. A held completion-observation boundary is a protocol fixture, not a
hardware latency benchmark. Core size is 524,278 bytes under the unchanged
524,288-byte limit (only 10 bytes of headroom); Wasm remains 179,267 bytes, ABI 8,
with the preceding SHA-256. Future feature growth requires reducing duplicate
responsibilities or optional packaging, not silently increasing the size cap.

The updated local service passed bounded roam/flight/oblique replays with zero
reported blank/missing samples and 21/4/12 complete terrain publications. Local
replacement with at least one submitted group appeared in 19/14/2 samples;
flight reached 135 of 136 groups submitted. These counters include unchanged
retained groups and repeated observations, so they are **not** counts of newly
replaced terrain regions. The host retirement ledger recorded 20 actually retired
old meshes (858,000 array bytes) across the replay. Sampled flight state still had
134 groups submitted while 140 through 94 candidate geometries remained missing:
the few remaining dependency groups can dominate complete-frame handoff.

Camera-to-submit P95 was 86.3/383.8/53.6 ms and maximum sampled complete-handoff
wait was 2.295/4.807/1.211 seconds. The same instrumented preceding-version probe
had flight P95 303.8 ms and handoff wait 5.302 seconds; the earlier uninstrumented
validation had 242.4 ms and 3.112 seconds. The present replay therefore supplies
**no general latency improvement claim** and does not pass industrial smoothness
acceptance. Work/caches and software-GL scheduling differ, and a partial display
transaction alone does not bound a single frame or the largest dependency group.
Selection caught up in 2.909 seconds; imagery converged in a further 18.318 seconds
to 1.1465 px against 1.25 px. Terrain remained budget limited. Managed payload
high-water was 146,096,151 bytes, not total process memory. Three retained terrain
HTTP 404 diagnostics remained; there were no retained rendering, allocation,
retirement or receipt failures.

A remaining architectural coupling is `currentGeometryReady()`'s use of the
imagery coarsening/current-plan flags to admit coarse terrain before all detail
uploads. Further work must establish a CBDAM geometric-error admission decision
for the live view, independently of imagery demand freshness, while preserving
stencil coverage and submitted texture transitions. Removing that guard without
a terrain-quality proof would repeat the earlier flattening/panning regressions.
This, larger connected replacement groups and independent version ownership
remain priorities; the P0–P4 goal is not complete.

The manual systemd service is active on port 18766 with linger enabled. Browser,
Worker and Wasm artifacts match the checked worktree. Test-owned browsers,
containers, profiles and the temporary display were removed. No application or
service deployment to 49 occurred. Evidence is under
`viewer_verify_output/handoff_preparation/`.


## Exact ownership of a mixed terrain display

The next publication step needs to supersede obsolete preparation without losing
already displayed local replacements. The previous partial receipt could only
remove old resources from the prior display owner. Newly submitted candidate
resources still belonged only to that candidate. Discarding it would therefore
lose independent ownership of part of the actual mixed display in native,
Worker and host registries. Holding the entire old candidate indefinitely hid
this missing lifetime contract behind the complete-frame barrier.

ABI 9 replaces `terra_retire_meshes` with `terra_retain_meshes`. A receipt names
the current candidate and the exact set of submitted resource IDs. The set may
combine previous display resources with candidate resources. Native validates
positive sorted unique IDs and selects shared resources into a temporary vector;
it swaps display ownership only after the complete set is valid. Cached but
unowned resources cannot be resurrected through a receipt. Empty retention
releases display ownership. Full `terra_present_frame` remains a distinct
acknowledgement. This changes semantics and removes the old API rather than
adding compatibility wrappers.

The Worker protocol is `terra.worker.v3`. Host/Worker `MeshFrames` prepare a new
immutable mixed display snapshot before changing the native owner, then commit
it after acknowledgement. Actual draw descriptors preserve coverage roles;
the Wasm adapter deduplicates and sorts only the native resource IDs. Ongoing
imagery and partition jobs keep their previous snapshots. Ordered `MeshReceipts`
still allows one local RPC and one coalesced newer set, ahead of a complete
receipt. Reset invalidates late completions. Statistics no longer retain the
full last/prepared and presented mesh packets. A partial display is explicitly
marked so the Worker's priority-only publication shortcut cannot mistake it for
a fully acknowledged candidate.

Native, direct Wasm and real Worker contracts replace a fine planar cut with a
mixed fine/coarse display, discard or replace the unacknowledged candidate, and
then prove that both kinds of displayed mesh remain owned. They reject stale,
unknown, duplicate/unordered native IDs and cached-but-unowned IDs atomically.
The Worker path requests a partition from a retained coarse mesh absent from the
successor candidate; the direct path reads that native mesh. The successor only
transfers the one fine resource not already held by the mixed display. Final
acknowledgement releases the remaining old ownership. Host contracts additionally
cover immutable jobs, coalescing, ordering, RPC failure and Worker generation reset.

A separate offline audit corrects the preceding coarse-admission proposal.
Desktop `grid_diamond_graph_incore::diamond_projected_error` and SDK `lod.cpp`
both estimate projected sampling spacing from bounding-box area, patch dimension
and distance; this is not a height residual. The existing root-only Wasm fixture
at camera distance 19,509,657 m gives priority 0.00750045 against threshold
0.00103553, about 7.2 times larger. Even at 50,000,000 m the priority is 0.00276716.
A strict root-error check therefore cannot by itself admit normal global-view
fallback promptly, while relaxing it does not prove adequate terrain height.
Root coverage must remain a hole-filling fallback, without blindly replacing
already displayed fine geometry. The audit does not change LOD thresholds.

This increment establishes ownership across candidate replacement; it does
**not** yet enable that replacement in the running Web refresh loop. The next
step must coordinate pending receipts, renderer preparation, shared boundaries,
imagery jobs and production budgets before allowing a bounded successor.
Single-candidate handoff and coarse admission's dependence on imagery remain
open. Managed payload counters still exclude native/Worker/host mesh ownership;
retired array counters describe released owners, not total memory freed.


The final frozen sources passed the full native build and 16 baseline CTests,
the full integration baseline including 27 SDK tests and viewer/nav3d checks,
source/distributed JavaScript and real Wasm/Worker contracts, reproducible Wasm,
installed package consumers and the automated release gate. Compiler logs have
zero warnings. Real WebGL passed 178 checks in 189.233 seconds. The first two
baseline attempts exposed test-only assumptions (a helper requiring a nonempty
resource list, and an old ABI constant); both were corrected before the final
full pass. Core size is 523,947 bytes under the unchanged 524,288-byte cap;
Wasm is 178,941 bytes, ABI 9, SHA-256
`eea4e079ac47616c4148bde8f3590b3a60f89b834186dff7bd4a82c5f119ef5c`.

The local service was rebuilt with matching browser, Worker and Wasm artifacts.
The bounded roam/flight/oblique replay reported zero blank/missing samples and
21/4/13 terrain publications. The host recorded 16 successful mixed-owner
commits with 60 resource additions relative to each immediately previous owner;
these are summed additions, not unique scene regions or independent replacements.
The local owner released 24 mesh references (1,029,600 position/UV array bytes).
No retained allocation, rendering or receipt failure appeared. Four retained
terrain HTTP 404 diagnostics remain a data/service concern.

Camera-to-submit P95 was 81.6/398.9/56.8 ms. Sampled maximum handoff wait was
2.454/4.257/1.087 seconds. Selection caught up in 1.152 seconds; imagery needed
a further 18.095 seconds to reach 1.1603 px against the 1.25-px target. Terrain
remained budget limited. Managed payload high-water was 146,095,333 bytes, not
total process memory. Ownership/upload allowance checks passed. These software
GL replays are regression evidence with uncontrolled cache and scheduling
variation; they prove neither a general performance gain nor industrial
smoothness. State coverage and a final screenshot also cannot establish absence
of every transient pixel artifact.

The manual systemd service remains active on port 18766 with linger enabled.
All test-owned browser processes, containers, profiles and the temporary display
were removed, verified through local control-plane state. No deployment to 49
occurred. Evidence is under `viewer_verify_output/mixed_presentation/`; the
root-admission audit is under `viewer_verify_output/terrain_admission_audit/`.
The P0–P4 upgrade remains in progress.

### Prepared model revisions and candidate supersession

The complete-candidate barrier previously allowed the background terrain model
to advance, but it could not replace renderer preparation until the old candidate
had been fully presented. A flight could therefore keep preparing geometry for
an obsolete view even after a coherent newer model was available. Removing that
barrier requires a display owner independent of the candidate; the preceding
mixed-retention contract supplies it.

ABI 10 calls the terrain content version `model_revision`. Terrain advancement
updates this version after preparing heights, without constructing a render
snapshot. Its exact signature includes visible topology, height content and
coverage dependencies. Repeating unchanged advancement does not increment it.
Published update state keeps the version captured by that candidate. The Worker
protocol is `terra.worker.v4`; all in-repository consumers use `modelRevision`,
and older handshakes are rejected. No old-name compatibility path is provided.

The refresh loop may replace an unacknowledged complete candidate once priority
updates and height preparation have finished and the prepared model version is
newer. A full presentation receipt already in progress finishes first. Otherwise
the renderer freezes new local promotions and geometry preparation, records the
actually submitted mixed draw set, and cancels obsolete boundary preparation.
Ordered mesh receipts acknowledge that exact display set in native, Worker and
host ownership before the candidate is discarded. The successor then uses the
latest coalesced camera demand. Existing submitted geometry remains renderable;
in-flight GPU work keeps its reservations until completion. A retention failure
leaves the candidate intact, releases the renderer hold and obeys the retry
limit. Pause, destruction and owner changes are checked after asynchronous
receipts. `terrainSelection.supersededCandidateCount` exposes actual replacement
events instead of inferring them from publication counts.

The JavaScript renderer and Wasm adapter now have one immutable-resource mesh
ingress. The unused concatenated-array renderer entry and convenience readers
were removed, including their in-repository callers. Native C buffer queries
remain available for independent consumers and native/Wasm comparison tests.
This removes a second ownership path without increasing the core package cap.

Native, direct Wasm and real Worker tests distinguish a prepared model revision
from the still-published revision. Runtime tests exercise delayed and failed
retention, latest-input coalescing, unchanged models, pause/resume and destruction.
The constrained WebGL fixture retains a mixed display during a hold, supersedes
its candidate, and verifies both unchanged pixels and the successor's changed
pixels without acknowledging the discarded candidate or enlarging capacity.

This implements bounded candidate replacement by count, not a complete bound on
all memory and work. Native/Worker/host mesh production still needs unified
preallocation admission; multi-version jobs and large shared-boundary groups
need further work. Coarse terrain admission remains coupled to imagery. These
limits keep P1 and the overall P0–P4 upgrade open.

The frozen source set passed the full native build and 16 baseline CTests, the
full integration baseline (including 27 SDK tests and viewer/nav3d checks), and
the automated SDK release gate. Source and distributed JavaScript, native/Wasm
parity, real Worker contracts, reproducible Wasm and installed package consumers
passed. Compiler logs contain zero warnings. Real WebGL passed 180 checks in
183.789 seconds, including both new candidate pixel checks. Core size is 523,931
bytes under the unchanged 524,288-byte cap. ABI 10 Wasm is 178,921 bytes with
SHA-256 `cb4c7a8e09dc8e8d3e3d2becbdc8b23a8fafec94b7ebc846a196fc4eb4124c80`.

Matching browser, Worker and Wasm artifacts were deployed to the local systemd
service on port 18766. One bounded roam/flight/oblique replay recorded zero
blank/missing state samples and 23/6/11 terrain publications. Candidate
supersession actually occurred seven times during roam and twice during flight;
the oblique phase needed none. There were 22 mixed-owner commits and 61 summed
resource additions relative to the preceding owner, not 61 unique resources.
The local owner released ten mesh references (429,000 position/UV array bytes).
No retention, refresh, presentation receipt or GL allocation failure was found.

Camera-to-submit P95 was 75.6/65.5/54.8 ms; maximum sampled handoff wait was
2.255/2.931/2.060 seconds. After the last movement, selection caught up in 1.542
seconds and imagery required a further 17.919 seconds to reach 1.2491 px against
the 1.25-px target. Terrain remained budget limited. Managed payload high-water
was 146,309,410 bytes and upload/measurement allowance checks passed; this is
not total process memory. The browser observed 128 terrain HTTP error responses
across 745 resource timings, whereas the bounded diagnostic buffer retained
only four terrain failure entries. The imagery timings recorded no HTTP error
responses; thirteen imagery response statuses were unavailable. These counts
must not be mistaken for unique failing terrain records or all-session error
totals derived from the short diagnostic buffer.

The controlled pixel fixture establishes safe candidate replacement. The online
state samples and final screenshot do not prove that every transition is free
of pixel artifacts, and this software-GL run with uncontrolled cache variation
does not establish a general performance gain. In particular, imagery settle
time remains too long to declare industrial readiness. The manual service stays
active with linger enabled; test browser processes, containers, profiles and
temporary display were removed and verified through local control-plane state.
No deployment to 49 occurred. Evidence is in
`viewer_verify_output/candidate_publication/`.

### Native mesh admission and atomic publication

The former 16-MiB native surface-cache cap did not cover unique arrays held by
the current candidate, mixed display, or construction outside that cache. The
builder also cleared published draw/array metadata before constructing its
successor. Host-only admission could therefore neither bound native production
nor preserve the published snapshot when construction failed.

ABI 11 uses `terra_update_budget_v2.maximum_mesh_bytes` at offset 28 for unique
native position/UV payload, with a 64-MiB default when zero. Before allocating
mesh arrays, admission computes the successor's ready surface keys, reuses live
identities and adds only missing payload. It counts each current, displayed and
cached allocation once. It plans eviction of idle cache entries that neither
an owner nor the successor needs; refusal performs no partial eviction. A root
used for both global coverage and a visible draw is still one allocation.

`terra_mesh_output` collects candidate descriptors, immutable resource owners
and logical counts. Construction prepares a temporary output while preserving
the previous publication, then moves it into place only after fallible work
finishes. Patch decisions are likewise committed after construction. Model
progress and request discovery remain independent and may advance on refusal.
Native `bad_alloc` maps to `TERRA_STATUS_RESOURCE_LIMIT`; capacity admission
uses the distinct `TERRA_STATUS_CAPACITY_PENDING` (9). Worker protocol v5 carries
the numeric status and request frontier. Runtime synchronizes those requests,
marks `terrainSelection.nativeMeshCapacityBlocked`, reports quality reason
`terrain-memory`, and does not schedule the ordinary failure retry loop. A later
demand/data/ownership change can retry; successful publication clears the flag.

All SDK consumers now use immutable mesh descriptors and local position/UV
views. The five C queries for concatenated positions/UVs and separate draw
arrays are removed, including Wasm exports and the redundant native draw list.
Update-state offset 40 reports `maximum_mesh_bytes` in place of the removed
concatenated-buffer statistic. Native/Wasm parity tests reconstruct the same
logical arrays outside the SDK and keep the existing geometry hash comparisons.
No compatibility aliases or larger package allowance were introduced.

Native and real Wasm/Worker tests refuse publication at a one-byte limit without
changing the previous sequence, resource IDs, positions or receipt. Exact-size
budgets prove that overlapping owners and duplicate root draws are not counted
twice, and idle coarse meshes yield capacity to the working set. The native
planar fixture injects `bad_alloc` first into metadata preparation and then into
the second new position array, after the first mesh has been created. Both
failure points retain the old publication; the next normal call recovers.
Runtime tests verify parking, limited quality reporting and recovery without
mutating renderer statistics.

A failed successor also ends the renderer's supersession transaction. Once CPU
owners discard a candidate, the renderer keeps only the acknowledged mixed
display and its image plan; it cannot resume the discarded remainder. This
snapshot survives context loss, remains movable, and accepts a later successor
without issuing a full-frame receipt for the abandoned candidate. Unit tests
cover refusal, camera motion and context restoration; the browser fixture
checks unchanged pixels and resource pins across refusal and later replacement.

This is a native payload bound, not yet the shared all-owner memory envelope.
Metadata, decoded heights/records, Worker/host copies, derived models, active
jobs and network copies still need their own production reservations and
ownership transfer. The no-exception Wasm build supports recoverable admission
refusal, not recovery from actual Wasm heap exhaustion. A cap below the retained
display plus successor can remain
limited: this increment does not claim local progress under every tight budget,
change terrain precision targets, or fix the remaining imagery settle time.

The final sources passed the full baseline, 16 core CTests, 27 SDK tests,
native/Wasm golden parity, desktop smoke/interaction and all 181 Web SDK checks
(183.574 seconds), with zero compiler warnings. Release examples and the product
site passed. Core payload is 524,108 bytes within the existing 524,288-byte gate;
only 180 bytes remain, so subsequent module work must also address platform
packaging. Wasm is 177,849 bytes, SHA-256
`b8c7d993f76df491c4d95e0184bff7081870bd3708b05c85c5a3c94ebbebea5a`.

Local port 18766 served the matching browser, Worker and Wasm artifacts. Bounded
real-Tianditu roam/flight/oblique replays published 21/7/11 terrain candidates,
with no blank or missing state samples. Ten candidate supersessions occurred
over the complete replay and settle period. After normal convergence, a
one-byte native budget produced one refused attempt, preserved the display and
sequence, and reported `terrain-memory`; restoring the normal budget resumed
publication. No renderer allocation, retention, frame-receipt or refresh errors
were recorded. The final native mesh payload was 17,975,100 of 67,108,864 bytes.

Remaining latency is explicit: selection caught up in 4.171 seconds, followed
by 16.442 seconds to reach 1.2491px imagery error against 1.25px. Terrain remained
budget-limited. Camera-to-submit P95 was 74.1/37.0/55.1ms, with a 768.6ms flight
maximum and 765.4ms GPU-submission wait maximum. Handoff maxima were
1.507/1.726/1.294 seconds. Managed payload high-water was 146,121,220 bytes;
it excludes the native and other unaccounted domains described above. This
software-GL run and varying upstream/cache conditions do not establish a
performance gain or industrial readiness. The browser observed 46 HTTP errors
among 721 terrain resource timings (six statuses unavailable); the short
diagnostic buffer retained three terrain 404 entries. Among 389 imagery timings,
no known HTTP errors were recorded and nineteen statuses were unavailable.

All test browsers, processes, containers, profiles and temporary display were
removed and checked through local control-plane state. The manual systemd user
service remains active with linger enabled; no deployment to 49 occurred.
Evidence: `viewer_verify_output/native_mesh_20261011_0615/`. P0–P4 remain open.

## Shared mesh-copy admission and platform packaging (2026-10-11)

Worker protocol v6 separates selection from materialization. A descriptor reply
contains the unique resources missing in the Worker; the UI reserves both those
arrays and its own missing copies in the same ledger used by caches and GPU
partition outputs. Only then may the Worker copy native position/UV data and
transfer the UI copy. Intermediate native selection batches do not copy meshes.
Direct Wasm follows the same reserve-before-copy order. ABI 11 remains unchanged.

`mesh_ownership` gives each allocation one lease and explicit borrowers. Frame
retirement cannot erase bytes retained by renderer/query snapshots, queued uploads,
GPU cache entries, measurement/partition jobs or boundary replacement scans. Completion,
cancellation and failure release each borrower once. A Worker crash releases
remote credit; retained UI arrays continue to be charged. Capacity rejection
preserves the display and parks; availability changes wake the normal coordinator.
This avoids allocating the copies before discovering that the shared budget is
already exhausted. It does not yet guarantee progress with a minimal budget.

The scope is position/UV array payload, not total process memory. Native payload
uses a separate limit; model metadata, indices, scratch, network copies and
auxiliary GL allocations remain separate work. Indirect CPU release through an
evicted GPU cache entry is not predicted by the ledger's victim plan, so its
admission may be conservative. Native/shared capacity negotiation, local progress
for large dependent replacement groups and bounded inner loops remain open.

The Mini Program dependency graph excludes Worker execution modules. The full
distribution contains an independent `terra_worker.js`, which the browser gate
executes directly. `miniprogram_files.json` describes the exact staged Mini
Program graph; the existing 512-KiB gate applies to that graph plus Wasm. Worker
and all-platform sizes are reported separately. This is a platform packaging
change, not a claim that the combined distribution fits the Mini Program limit.

The first browser gate exposed an upload-queue ownership bug: after a candidate
retired, a queued allocation could outlive it while a new allocation with the
same immutable content ID entered a later frame. Queue deduplication retained the
old reference without retaining its lease. The queue now owns its payload until
GPU cache commit or cancellation, including retries; resetting or filtering the
queue releases its borrowers. A deterministic same-ID reentry contract covers
both completion and cancellation. The failed browser evidence is retained under
`viewer_verify_output/mesh_credit_20261011_0658/first_browser_failure.json`.

The current architecture review and ordered remaining work are maintained in the
opening section of `SDK_PRODUCTIZATION_PLAN.md`, including the desktop mechanisms
worth retaining, Web-specific limits, near-ground navigation, filtering/depth
validation, public TypeScript gaps and separate scenario acceptance.

Validation: the full native build passed 16 CTests with zero warnings; final
baseline, SDK 27-test suite, native/Wasm parity, installed consumers, desktop
viewer/nav3d checks and the release/package/site gates passed. The browser ran
181 checks in 184.904 seconds against the distributed minified Worker. The first
rapid-zoom observation ended on a current-view measurement before a coarse result;
the check now waits for both within the same original four-second deadline. Final
evidence records three coarse updates and current-view imagery after 79ms.
Mini Program core is 508,009 bytes, the standalone Worker 102,084 bytes and the
combined platform payload 633,147 bytes. Wasm remains 177,849 bytes with the ABI 11
SHA-256 recorded in the preceding increment.

Port 18766 served matching source browser/Worker and verified Wasm artifacts.
Real-Tianditu roam/flight/oblique replays published 24/5/9 terrain candidates with
zero blank/missing state samples; ten candidates were superseded across replay
and settling. A one-byte native budget preserved display and sequence, refused
once and resumed after restoration. The 297 managed-memory samples summed to
their explicit owners and remained within their contemporaneous limits. Final
high-water was 176,160,254 of 176,160,768 bytes; final retained host payload
included 13,556,400 retired bytes still borrowed by other owners. This broader
accounting cannot be compared directly with earlier cache-only totals.

Remaining latency is significant: selection caught up in 1.685 seconds and
imagery then took 17.973 seconds to reach 1.2177px against 1.25px. Terrain remained
budget-limited. Camera-to-submit P95 was 63.0/56.1/60.7ms, with a 607ms flight
maximum; maximum submission wait was 612.1ms. Handoff maxima were
1.052/2.217/2.218 seconds. No allocation, retention or refresh errors were recorded.
Resource timings observed 61 HTTP errors among 682 terrain requests (two unknown
statuses), and no known HTTP errors among 444 imagery requests (three unknown).
These software-GL and variable-upstream observations do not establish an overall
performance gain or industrial readiness, nor prove pixel continuity.

The user service remains active with linger enabled. All test browsers, clients,
containers, profiles and the temporary display were closed and checked through
local control-plane state. No deployment to 49 occurred. Evidence is under
`viewer_verify_output/mesh_credit_20261011_0658/`; P0–P4 remain open.

## Dependency-aware resource reclamation (2026-10-11)

The shared ledger now includes allocations released synchronously by an idle
cache owner. A retired host mesh declares its bound GPU borrowers; an owned GPU
partition declares its parent geometry. Admission builds a reverse dependency
graph, counts each released allocation once, and proves sufficient space before
evicting any cache entry. Protected input leases also protect their dependency
ancestors. Partition uploads explicitly protect the geometry they are producing
output for. Declared disposal that fails to release its allocations cannot fund
a new reservation.

Queries, live frames, queued uploads and active jobs remain independent borrowers.
Their future completion is not counted as available capacity. Removing the final
blocking borrower wakes waiting admission even when the idle GPU cache has not
yet been evicted. Cancellation removes the cache-owner binding before returning
an upload to the queue. Worker-side credit is not refunded merely because a host
GPU owner was released; cross-thread release still requires its own lifecycle.

Focused contracts cover shared ownership, query protection, atomic refusal,
protected dependent allocations, cancellation and invalid disposal declarations.
A renderer contract also creates real partition output through the upload path,
then proves it and the retired CPU input can fund a successor under a fixed cap
without reclaiming a live query. This improves admission estimates; it does not
solve native/shared quota negotiation or complete-candidate production. The next
production-contract steps and limits on indivisible boundary groups are recorded
in `SDK_PRODUCTIZATION_PLAN.md`.

Validation passed the full native build (16 CTests, zero warnings), SDK 27-test
suite, native/Wasm parity, installed consumers, viewer/nav3d baseline and release
gates. Browser evidence contains 181 passing checks in 183.405 seconds against
the distributed minified Worker. Rapid zoom received current-view imagery after
206ms and one coarse update within the existing four-second bound. Mini Program
core is 509,735 bytes, Worker 103,670 bytes and combined platform payload 636,459
bytes. Wasm remains 177,849 bytes, ABI 11 and Worker protocol v6 unchanged.

The local service served matching browser, Worker and Wasm artifacts. A bounded
real-Tianditu replay published 22/8/11 terrain candidates in roam/flight/oblique
scenarios, with no blank/missing state samples and seven superseded candidates.
All 294 managed-memory samples balanced and stayed within their limits. High-water
was 176,160,266 of 176,160,768 bytes. After convergence, a synthetic 52,973,993-byte
reservation on the real runtime exceeded free space plus every directly
reclaimable allocation by one byte. Admission freed 41,906,624 bytes, including
12,671,436 dependent bytes, preserved the display identity and did not raise the
limit. This proves the reclamation contract, not production of a partial native
successor. A separate one-byte native-budget probe refused once, preserved the
display and sequence, and resumed after restoring capacity.

Latency remains unresolved: selection caught up in 1.651 seconds, then imagery
took 18.546 seconds to reach 1.24914px against 1.25px. Terrain remained
budget-limited. Camera-to-submit P95 was 68.3/193.9/47.7ms; the flight maximum was
429.4ms, and maximum submission wait was 430ms. Handoff maxima were
0.941/2.502/1.241 seconds. No allocation, retention or refresh errors were recorded.
Resource timings observed 194 HTTP errors in 808 terrain requests (two unknown
statuses), and no known errors in 364 imagery requests (16 unknown). Software GL,
variable upstream behavior and differing candidate sequences prevent claiming an
overall performance improvement; state coverage cannot prove pixel continuity.

The manual user service remains active with linger enabled. Test-owned browsers,
clients, containers, profiles and temporary display were closed and checked via
the local control plane. No deployment to 49 occurred. Evidence:
`viewer_verify_output/resource_reclaim_20261011_0737/`. P0–P4 remain open.


## Prepared native mesh publication (2026-10-11)

ABI 12 separates native metadata planning from position/UV materialization.
`terra_prepare_mesh_frame` advances selection and heights, then describes a frozen
candidate using shared metadata preparation with the actual mesh generator. It
reserves independent content IDs for missing surfaces, deduplicates repeated
coverage/visible draws and borrows existing immutable resources. It neither
constructs new mesh arrays nor changes published frame getters or receipt identity.
The 368-byte plan record reports unique resident, additional and reclaimable
payload bytes alongside the intended frame and selection state.

`terra_materialize_mesh_frame` validates the plan ID and its model/height inputs,
checks new-byte credit plus the native resident cap, then generates missing
arrays. Cache victims are selected only after proving admission. On success it
publishes output, decisions and state together; refusal leaves the old publication
and idle cache intact. A generation failure can leave valid accounted cache
entries but cannot publish a partial frame. Registration precedes transferring
new arrays into a retained resource, so metadata allocation failure cannot leave
an unregistered native payload held by the plan. Cancellation drops only the
prepared owner. Plan IDs are not publication sequences: repeated prepare/cancel
can leave the next sequence unchanged, and late cancellation must not affect its
successor. Manifest reset clears pending plans without reusing their IDs.

Worker protocol v7 sends the metadata plan first. The UI reserves missing Worker
and host copies before granting native generation; direct Wasm uses the same
order. Intermediate selection batches no longer generate native arrays. Explicit
plan cancellation is prioritized with receipts. Native synchronous update APIs
use the same prepare/materialize implementation; no previous Worker protocol path
or old ABI acceptance remains. Surface geometry formulas and serialized inputs
are unchanged.

This removes uncredited early native production, not the whole-candidate memory
barrier. Native credit still uses an independent cap and is not part of the
JS/GPU ledger. Local dependency groups, streaming production and cross-thread
quota negotiation remain required P1 work. Preparing metadata and generating a
complete candidate are also not individually time-sliced yet.

Validation passed the full native build (16 CTests, zero compiler warnings), the
SDK 27-test suite, native/Wasm parity, installed consumers, desktop baseline and
release gates. C and real-Wasm contracts prove metadata-only preparation,
insufficient-credit refusal, deduplicated costs, independent plan IDs and consumed
credit rejection. The first full-gate failure was a new test that assumed camera
rotation necessarily changed root topology. It did not; the corrected fixture
submits a second root and verifies actual height construction before expecting
stale-plan rejection. Production invalidation and timeouts were not loosened.
The original failure log and explanation are retained with this increment.

The final distributed Worker passed 181 browser checks in 186.330 seconds; rapid
zoom obtained current-view imagery after 140ms with one coarse coverage update
inside the existing four-second bound. Wasm is 179,712 bytes (SHA-256
`d15272d6b8f970a7c735b0160b71833debf51b2d309837f4149a54b005488cdf`),
Mini Program core 513,386 bytes, standalone Worker 105,507 bytes and combined
platform payload 642,208 bytes. Source browser/Worker and Wasm hashes matched the
local service on port 18766.

The bounded Tianditu replay observed 76 native plans, 75 materializations and one
capacity cancellation. All 75 generation grants had reserved Worker and host copy
credit; the largest planned additional native payload was 9,266,400 bytes. No plan
remained pending. A one-byte native limit preserved display/sequence, refused once
and resumed after restoration. The independent synthetic successor reservation
also exercised dependent reclamation: 11,754,600 dependent bytes were freed while
retaining display and the original cap.

Roam/flight/oblique published 20/8/9 terrain candidates, with eleven superseded
candidates across replay and settling. There were no blank/missing state samples,
and all 273 managed-memory samples balanced and stayed within their limits.
High-water was 176,160,740 of 176,160,768 bytes. Selection caught up in 1.644 seconds;
imagery then took 16.241 seconds to reach 1.16031px against 1.25px. Terrain remained
budget-limited. Camera-to-submit P95 was 81.6/279.0/68.6ms, with a 341.9ms flight
maximum. Maximum GPU submission wait was 338ms; handoff maxima were
0.671/2.704/1.599 seconds. The roam render/allocation-validation maxima included
66.6/64.8ms calls. No allocation, retention or refresh errors were recorded.
Resource timings observed 189 HTTP error statuses among 876 terrain requests
(five unknown), and no known errors among 325 imagery requests (nine unknown).
These instrumented software-GL and variable-upstream runs prove transaction
ordering and sampled coverage; they do not establish a general latency gain,
pixel continuity, or industrial readiness.

The user service is active with linger enabled; all test browsers, temporary
clients, containers, profiles and temporary display were closed and checked via
the local control plane. No deployment to 49 occurred. Evidence:
`viewer_verify_output/mesh_plan_20261011_0751/`. P0–P4 remain open.

## Native boundary planning before mesh production (2026-10-11)

ABI 13 / Worker v8 move replacement dependency preparation ahead of full target
mesh construction. `terra::frame::surface_replacement_plan` consumes only cyclic
edge samples. CBDAM grid coordinates determine perimeter order; winding uses
local integer differences, avoiding angle sorting and large-coordinate loss.
Generation shares the full mesh's origin, height and Float32 serialization. A
line-event heap supports bounded enqueue/consume batches. Opposite sides remain
independent only when the old/new world-space polylines agree; changed heights,
tessellation and the longitude seam preserve the complete dependency group.

Worker and direct Wasm first reserve `terrain-boundary-work` in the shared ledger.
The native plan's conservative bound includes explicit vectors, line containers,
input references, output and per-boundary scratch. The native task is ended before
that credit is released, and before complete Worker/host mesh-copy admission.
Cancellation, model invalidation, reset and Worker termination close that owner.
A failed copy admission records capacity after scratch release, so returning its
own temporary bytes cannot create an immediate planning/rejection loop.

The renderer now checks immutable resource membership and Worker generation, then
binds the native proof to draw objects. It no longer scans full position/UV arrays
to reconstruct dependencies on the UI thread. Same-model publication refreshes the
proof too: partial presentation may already have changed its old cut. Missing,
stale or malformed proof cannot authorize partial promotion. The full-array JS
algorithm lives only in `tests/js/reference` as an independent numerical oracle.

Remaining limits are explicit. Target meshes still materialize as a complete
candidate; native/shared quota negotiation and production by safe groups are not
implemented by this increment. Equal-coordinate edge comparisons, final grouping,
metadata preparation and complete materialization are not hard real-time slices.
Scratch allowances and the native mesh cap are not a process/RSS ceiling, and
persistent proof/derived-model metadata still need fuller accounting. A large
indivisible dependency group can still exceed the available budget.

The Wasm distribution now compiles/links with `-Oz`; native optimization is
unchanged. The 512 KiB package budget and existing numerical/navigation gates
remain mandatory. Package growth needs platform dependency work before further
features; a successful size gate alone says nothing about interaction latency.

The first live replay exposed excessive continuation latency: 58 boundary plans
used 14.245 seconds of wall time in total, with a 697ms maximum, and the stopped
view failed to provide two stable samples within the unchanged 20-second window.
Native boundary tasks now permit up to 64 short native calls inside the existing
4ms cooperative slice; other tasks retain their eight-call default. This removes
unnecessary timer yields while preserving the time bound and control checkpoints.
Direct Wasm pause/destroy now obey the same late-publication rules as Worker
execution. Runtime tests have a completion watchdog so suspended fixture promises
cannot silently exit with an apparent success.

Final validation passed the full native build (16 CTests, zero compiler warnings),
28 SDK tests, native/Wasm numerical parity, installed consumers, desktop baseline
and release gates. Both source and distributed runtime suites reached their final
completion message. Native and real-Wasm tests compare edge-only dependency groups
against the test-only full-mesh oracle, including mixed retained cuts, refinement,
coarsening, changed heights, winding and the longitude seam. Credit refusal,
cancellation, paused/destroyed direct runtimes and same-model proof replacement
retain explicit regression coverage.

The final distributed Worker passed 181 browser checks in 191.732 seconds. Wasm is
190,035 bytes (SHA-256
`38b52fe19c96fb94f83cf0f8ea2b6e06e053a53d4c856c08f080f51dd0d71e11`);
Mini Program core is 524,229 bytes, only 59 bytes below the unchanged 512 KiB gate.
Standalone Worker is 109,063 bytes; combined platform payload is 657,431 bytes.
Further capability growth needs a reviewed platform dependency/packaging split,
not repeated byte shaving or an unreviewed increase of the size budget.

The bounded deployed Tianditu replay observed 63 native plans, 62 materializations
and one capacity cancellation. Every materialization followed credited boundary
planning and Worker/host copy admission. All 62 boundary tasks completed, with no
pending plan or scratch owner left. Their total wall time was 8.763 seconds,
median 69.8ms and maximum 578.2ms; the largest scratch grant was 17,077,456 bytes.
These whole-operation durations include cooperative yields and queueing; they are
not measurements of an uninterrupted CPU step. Compared with the first failed
replay, continuation wait decreased in this sample, but different adaptive work
and upstream timing prevent claiming a controlled performance improvement.

Roam/flight/oblique published 21/7/10 candidates and nine candidates were superseded.
No blank/missing state samples or allocation/retention/refresh failures occurred.
All 289 managed-payload samples balanced within budget, with a high-water mark of
176,160,311 of 176,160,768 bytes. Dependent admission reclaimed 9,512,772 bytes while
retaining display. A one-byte native cap preserved display and sequence, refused
once and resumed after restoration. Selection caught up in 1.921 seconds and
imagery converged in another 16.254 seconds to 1.24914px against the 1.25px target.
Terrain remained budget-limited. Camera-to-submit P95 was 41.5/164.2/52.8ms,
with a 297.1ms flight maximum; GPU submission wait peaked at 298ms. Handoff maxima
were 1.636/2.258/1.439 seconds. Resource timings recorded 133 HTTP errors among 738
terrain requests and no known errors among 345 imagery requests (17 unknown).
These software-GL, instrumented observations establish ordering and sampled
coverage, not pixel continuity, true walking support or industrial readiness.

The local service on port 18766 serves the exact verified browser/Worker/Wasm
artifacts and remains active with linger enabled. Test browsers, temporary clients,
containers, profiles and display were closed and checked through the local control
plane. No service was deployed to 49. Evidence, including the first failures:
`viewer_verify_output/replacement_plan_20261011_0818/`. P0–P4 remain open.

## Platform entry dependency separation (2026-10-11)

The former combined facade pulled `TerrainWorkerClient` and the browser protocol
into Mini Program through the shared runtime, even though that host uses direct
Wasm. Browser and Mini Program now have explicit entries under their adapter
directories. Browser creation supplies the Worker factory; runtime initialization,
partition routing and imagery planning use one consistent capability decision.
Injected direct ABIs take precedence over Worker URL options. Worker failures
still use the shared bounded recovery path and the same injected factory.

The combined package's CommonJS `main` selects the Mini Program entry; its
`browser` field and generated browser bundle select the browser entry. Mini
Program staging removes browser-only modules and the retired combined generated
entry. The complete distribution retains both entries and the standalone Worker.
Dependency tests load an isolated staged package, verify that its actual files
equal the core size manifest and check that the Mini Program import does not load
Worker client/protocol modules. No old entry wrapper or duplicate runtime is kept.

The actual 36-module Mini Program graph plus unchanged Wasm is 515,710 bytes,
8,519 bytes below the previous increment and 8,578 bytes below the unchanged
512 KiB gate. The complete multi-platform payload is 657,705 bytes and the
standalone Worker remains 109,063 bytes. This is a dependency boundary improvement,
not a terrain/imagery scheduling optimization; native/shared quota negotiation and
production by dependency groups remain the next P1 work.

The full baseline passed with 16 native CTests, 28 SDK tests and zero compiler
warnings. Release verification passed installed consumers and all 181 browser
checks in 189.463 seconds, including Worker execution, failure display retention,
reconstruction and resumed publication. Source and distributed runtime suites
both reached their completion messages. The local sandbox could not spawn the
isolated Node consumer (`EPERM`); that unchanged contract passed in the canonical
build container. No test limits or numerical references changed.

The local service was rebuilt and its served browser, Worker and Wasm hashes
matched the verified inputs. The bounded live replay observed 52 metadata plans,
51 credited boundary operations/materializations, one capacity cancellation and
no pending plan. All 289 managed-payload samples remained within budget, with
zero blank/missing state samples or allocation/retention/refresh errors. The
one-byte native-cap refusal and dependent reclamation tests preserved display.
Selection caught up in 1.947 seconds and imagery converged in another 17.158
seconds to 1.24914px; terrain remained budget-limited.

Latency remains an open requirement. Roam/flight/oblique camera-to-submit P95 was
58/34.8/111ms; flight maximum was 1,064.4ms and GPU completion-observation wait
peaked at 1,059.9ms. Oblique handoff wait reached 4.856 seconds. Boundary-operation
wall time had a 71.3ms median and 607ms maximum. Resource timings recorded 26 known
terrain HTTP errors among 619 requests (one unknown), and no known imagery errors
among 234 requests (three unknown). These adaptive, software-GL runs are not a
controlled performance comparison; neither their passing state assertions nor
their final image proves smooth interaction. Single-frame work, local production
and genuine device acceptance remain required.

Control-plane verification confirmed the manual service active with linger and
no test-owned browser, container, profile, client or temporary display remaining.
No deployment to 49 occurred. Evidence:
`viewer_verify_output/platform_entries_20261011_0924/`. The full P0–P4 objective
remains active.

## Shared native mesh production credit (2026-10-11)

ABI 14 / Worker v9 add native position/UV allocations to the existing shared
resource ledger. The native 64 MiB sublimit remains in force. Prepared metadata
still precedes boundary planning and full materialization; native new payload,
Worker copies and host copies now require one combined admission before any of
those arrays are produced. Direct Wasm follows the same contract. Managed ABIs
reject the synchronous update paths that bypass this admission.

`terra_mesh_payload_bytes` reports unique live arrays across cache, prepared,
candidate and displayed owners, including before first publication and after
failed production. `terra_trim_mesh_cache` releases only cache-exclusive arrays;
it cannot invalidate plan inputs or displayed resources. A refused shared
reservation may request trimming and retry once after the acknowledged actual
size. A request to free memory is never treated as released capacity.

`NativeMeshBudget` keeps resident ownership and in-flight production credit
separate. Progress reports retain the full grant until the operation completes;
success and failure both reconcile against actual allocation. The grant merges
into resident ownership without another admission, even if the limit was lowered
while work was in flight. Valid arrays surviving a partial failure remain charged.
Every Worker RPC result, including errors and continuations, carries actual native
bytes. A missing/invalid report, allocation beyond credit or timed-out owner
terminates the Worker before refunding its arrays. The direct path destroys its
context on an accounting violation. Main-thread borrowed arrays retain their own
ownership until their consumers release them. Changing ledgers while occupied is
rejected; an empty ABI can be rebound without retaining a stale account.

The new contract tests cover delayed trimming replies, partial failure, lowering
a limit, foreign credits, uncredited allocation, communication timeout and final
destruction. Real Wasm/Worker retention contracts verify that trimming removes
idle caches but preserves exact mixed-display resources. Runtime diagnostics read
the latest acknowledged native payload rather than the previous published count.

The first live replay failed its oblique terrain-progress assertion: five
publications kept model revision 162 unchanged. Full boundary operations still
ran for identical cuts and took up to 659.1ms. Shared `MeshFrames.describe` now
recognizes equality of both complete immutable non-coverage ID sets in the same
context. That identity itself proves an unchanged cut; it needs no native edge
scan or boundary scratch. One changed/missing ID uses the existing native proof,
including dependencies of every otherwise unchanged neighbour. Tests check both
paths and keep the trajectory progress requirement intact. The failed evidence
is retained under `first_live_failure/`; no capacities or timeouts were raised.

The identity path preserves the native/full-mesh oracle's per-resource groups;
an initial single-group representation failed that contract and was corrected.
A subsequent browser gate waited for a transient `coarsening` hint even though
the latest view had already settled with complete coverage, levels 0–1 and
1.23894px error. That gate now requires actual display levels below the preceding
fine display, latest-view measurement and terrain selection, complete coverage
and `targetMet`, all within the unchanged four-second deadline. The hint remains
diagnostic. `identity_web_failure/` preserves the original report; no failed run
has been relabelled as a passing run.

This closes the native/shared production-accounting gap. It does not remove the
complete-candidate production barrier: GPU output remains separately admitted,
and native heights, indices, metadata, active measurement scratch and other
unmanaged domains still prevent treating the ledger as a process/RSS ceiling.
Accurate accounting can refuse a candidate that formerly hid its native cost;
default limits and quality targets have not been raised. Safe dependency-group
production remains necessary to progress with old coverage plus one replacement
group, and input latency and real hiking acceptance remain open P0–P4 work.

The full native build passed 16 CTests with zero warnings. The final baseline
reused that unchanged build and passed the 28-test SDK suite, native/Wasm parity,
source/distributed JavaScript contracts and desktop viewer/nav3d verification.
After correcting the browser predicate, only the remaining release stages were
rerun: all 181 browser checks passed in 191.974 seconds, followed by installed
consumer/package and product-site verification. Rapid zoom received latest-view
imagery measurements 203ms after motion ended; displayed maximum level changed
from 4 to 1 with 1.23894px error inside the original four-second deadline.

The Mini Program's 37-module graph plus Wasm is 519,304 bytes, leaving 4,984 bytes
under the unchanged 512 KiB cap. Worker is 112,693 bytes; the combined platform
payload is 666,582 bytes. ABI 14 Wasm is 190,214 bytes, reproducible SHA-256
`949d783c0331b29b3aeb30de2de793c0d54bf47ba7960ff1af15033dad9a4a75`.

The final bounded Tianditu replay passed. Roam/flight/oblique recorded 17/2/8
actual model changes and no blank/missing state samples. All 274 ledger samples
stayed within 176,160,768 bytes; final unique native payload was 17,717,700 bytes
with no native reservation left. All 61 materializations had shared native and
copy credit. Of 22 identical plans, 21 materialized without boundary work and one
was deliberately refused by the one-byte native-cap probe; its display/sequence
were retained, exactly one attempt occurred, and restoring the cap recovered.
The other 39 credited boundary tasks completed and released their scratch.
Dependent reclamation also preserved display while admitting a successor.

Selection caught up in 5.362 seconds; imagery converged in another 11.617 seconds
to 1.14655px. Terrain remained budget-limited. Camera-to-submit P95 was
37.4/37.2/60.3ms, with a 695.8ms flight maximum and GPU completion-observation wait
up to 693.9ms. Handoff maxima were 1.335/2.157/1.453 seconds; changed-cut boundary
work still reached 645ms. Network timings recorded 39 known terrain HTTP errors
among 660 requests (three unknown), and no known imagery errors among 309
requests (four unknown). These adaptive software-GL observations prove sampled
progress, accounting and recovery, not pixel continuity or industrial latency.

The local service on port 18766 serves matching browser/Worker/Wasm hashes and
remains active with linger. Control-plane checks found no test-owned browser,
client, container, profile or temporary display. No deployment to 49 occurred.
Evidence, including all first failures and their corrections:
`viewer_verify_output/native_quota_20261011_0948/`. P0–P4 remain in progress.

## Safe group mesh production (2026-10-11)

ABI 15 / Worker v10 connect the existing boundary proof to native generation and
cross-thread transfer. `terra_select_mesh_groups` selects complete groups from
the original sealed proof without producing arrays. A mixed metadata plan keeps
selected target meshes and presented meshes for every unselected region. It
reports actual unique native costs; idle unselected target arrays are weakly
referenced, so cache trimming can reclaim them. The model/height revision must
still match before generation. Group trials cannot publish or consume a receipt.

`MeshFrames.admitProduction` is the common direct/Worker decision point. It tries
the full candidate first, then whole changed groups ordered by target vertex
count. Native plus required Worker/host copies use one production reservation;
only accepted target arrays are generated and transferred. The existing complete
candidate/receipt mechanism publishes the mixed set. Unchanged regions use
per-resource identity proofs, while changed boundaries remain indivisible.
A selected plan cannot restart its boundary transaction against a different cut.

The last update-state field now reports `pendingMeshGroups`; partial candidates
clear `decisionsComplete`, continue after presentation, and cannot claim current
selection or use the global coarsening coverage shortcut. The native same-model
output shortcut also excludes these partial candidates. Model revision remains
the desired CBDAM model's identity. Actual mesh ID sets separately key Worker
measurement/planning reuse and imagery-result validation. Renderer reuse also
checks draw IDs/flags, preventing the next mixed set at the same model revision
from being mistaken for unchanged geometry. Existing camera and ownership checks
remain in force.

`tests/wasm/mesh_group_contract.js` runs through direct Wasm and a real Worker.
The same CBDAM fixture with near-zero heights produces independent groups; its
original mountainous heights produce an indivisible boundary group. It verifies
native and shared admission, no generation during trial selection, invalid/stale
IDs, exact complete-mesh boundary-oracle agreement, fine/coarse group progress,
presentation ownership, same-model imagery remeasurement and capacity refusal.
The renderer and runtime contracts also cover same-model changed geometry,
incomplete-selection diagnostics and continuation after a partial receipt.

This does not close P1. The direct shared-quota fixture explicitly records a
case where mesh production fits but the following complete-cut boundary scratch
plus required inputs does not: it retains the mixed display and waits instead of
claiming convergence. Remaining work includes persistent/local boundary planning,
necessary GPU/UV output admission before production, accounting for derived
models/metadata, and independently bounded synchronous steps. One accepted mesh
group does not yet prove end-to-end GPU/imagery forward progress under every
supported memory profile. Default capacities and target precision are unchanged.

The Wasm distribution now uses link-time optimization along with `-Oz`, retaining
all exports and platform features under the existing 512 KiB Mini Program core
budget. Native/Wasm parity and the distributed package contracts validate this
binary; no desktop build flags or serialized dataset formats changed.

Validation and deployment: the full native build passed 16 baseline CTests,
28 SDK tests, desktop viewer/nav3d and package consumers with no compiler
warnings. All 181 Web checks passed in 188.690 seconds. Mini Program core is
510,035 bytes (14,253 bytes under 512 KiB); Worker is 115,171 bytes; combined
platform payload is 660,676 bytes. Wasm is 178,845 bytes, SHA-256
`4b9d5dad34da5154dc9fbf2c9a2f1bab16499716dd492cb4d29c6a164e04cadc`.

The bounded local Tianditu replay passed with 24/5/6 actual model changes for
roam/flight/oblique and no blank/missing state samples. All 281 memory samples
stayed within the unchanged 176,160,768-byte ledger limit. There were 69 plans,
68 credited materializations and one deliberate capacity refusal, recovered
without repeated attempts or lost display. All 50 changed-cut boundary tasks
released scratch; 18 unchanged materializations used identity proofs. This live
run did **not** trigger group fallback (`groupSelections=0`); the actual partial
production path is covered by the real-Wasm direct/Worker quota contracts above,
not inferred from this navigation replay.

After the camera stopped, selection caught up in 1.224 seconds and imagery took
another 15.484 seconds to reach 1.21768px. Terrain remained budget-limited.
Camera-to-submit P95 was 66/194.4/56.6ms; flight maximum was 303.7ms, with GPU
completion observation up to 300.1ms. Boundary work reached 526.5ms; handoff maxima
were 0.679/2.394/1.699 seconds. These values still fall short of smooth industrial
navigation. The adaptive software-GL run is not a controlled speedup comparison
with previous runs and does not prove pixel continuity or hiking clearance.
Network timings recorded 93 known terrain HTTP errors among 604 requests (six
unknown statuses), and zero known imagery errors among 410 requests (nine
unknown). Upstream terrain availability remains part of scenario acceptance.

Local service `terra-sdk-web-local.service` on port 18766 serves matching
browser/Worker/Wasm assets and remains active with linger. Post-test control-plane
checks found no test-owned browsers, clients, profiles, containers or temporary
display. No service/application update was deployed to server 49. Evidence is
under `viewer_verify_output/mesh_groups_20261011/`, including development findings,
source hashes, release logs, online observations and cleanup. P0–P4 remain open.

## Persistent boundary proof continuation (2026-10-11)

ABI 16 retains a single compact replacement history per native context: desired
model/height revisions, original target descriptors with weak resource references,
and the complete boundary member proof. The reusable group predicate belongs to
`sdk/frame/surface_replacement`; the C bridge validates context/plan versions,
submitted resource ownership and target identity. It does not add a second scene
manager to the Web demo.

A submitted cut may reuse the history only when every original dependency group
contains exactly its complete old side or complete target side. Missing/extra
regions, partial groups, duplicate ownership and invalid proof records fail the
predicate. Completed groups become per-resource identities; remaining groups keep
the original boundary dependency. Failure leaves the output proof unchanged.
`terra_reuse_mesh_replacement` returns a cache miss for an incompatible valid cut,
and typed errors for invalid/stale/unowned inputs. The normal credited sweep is
still required on a miss. `terra_get_mesh_replacement` can read the sealed proof
after work ends or after successful reuse.

Unchanged target descriptors restore original immutable IDs after cancellation
or cache reclamation. A restoration map keeps coverage/normal aliases on one
native object. Histories hold no strong mesh-array reference and never retain
the boundary sweep workspace. New model or height revisions invalidate reuse;
a manifest reset clears the history. The `MeshFrames` description path requests
reuse before boundary work, so both direct Wasm and Worker consume the same
native proof. The existing Worker v10 wire format already transports prepared
proofs; it remains unchanged while its bundled C ABI moves to 16.

The former explicit tight-budget stall in `mesh_group_contract.js` is replaced
with a requirement to finish at the unchanged quota. Direct and Worker tests
cover fine/coarse continuation, assert zero extra sweeps after partial receipts,
trim cache to exactly the three displayed arrays, and check identity preservation
through cancellation/reclamation. Native tests cover every old/new combination of
independent groups, unchanged groups, appearance/disappearance and invalid input.
The arbitrary mixed-retention fixture must miss the proof reuse path. Complete
mesh boundary-oracle comparison and same-model imagery checks remain in place.

This closes repeated whole-cut scratch demand for an unchanged partial target;
it does not make the first sweep local, reserve downstream GPU/UV outputs, or
account for all metadata. Rebase and descriptor restoration remain synchronous
metadata work, proportional to the cut, and changed targets still sweep boundaries.
The P1/P2 roadmap therefore retains first-sweep work bounds, complete output
admission and derived-resource accounting. Default memory/precision limits have
not changed, and no industrial latency or pixel-continuity claim follows from
these ownership/progress contracts.

Validation for this increment passed the complete build/baseline and release
gates: 16 baseline CTests, 28 SDK tests, desktop viewer/nav3d and 181 browser
checks (190.900 seconds), with no compiler warnings. The 37-module Mini Program
graph plus Wasm is 514,810 bytes, leaving 9,478 bytes below the unchanged 512 KiB
gate. Wasm is 183,087 bytes; the minified standalone Worker is 115,704 bytes.
The local service on port 18766 serves matching browser, Worker and ABI 16 Wasm
artifacts, with Wasm SHA-256
`e086c7957dd8891efb648d2d39fab18ef0c1fcea6efad4f8237c4f79e96fe13e`.

The bounded actual-Tianditu roam/flight/oblique replay published 22/4/9 terrain
models and recorded no blank/missing state samples. All 285 managed-payload
samples stayed within 176,160,768 bytes. It observed 65 prepared plans, 64
credited materializations, one deliberate capacity refusal, 47 boundary jobs
and 17 identity materializations. Partial group selection and cached boundary
proof reuse both remained at zero in this online run. Their correctness and
progress are established by the real-Wasm/direct/Worker quota contracts above,
not by claiming this navigation replay exercised them.

Selection caught up 1.623 seconds after stopping; imagery then took another
16.569 seconds to reach 1.14655px. Terrain remained budget-limited. Camera-to-
submit P95 was 42/184.5/82.7ms; the flight maximum was 255.3ms, GPU completion
observation reached 255.8ms and boundary job latency reached 532.3ms. Handoff
maxima were 0.731/2.938/1.128 seconds. This adaptive software-GL replay is not a
controlled speedup comparison, a pixel-continuity proof or a hiking acceptance.
The window resource timings recorded 48 known terrain HTTP errors among 608
requests (three unknown statuses), and no known imagery HTTP errors among 303
requests (three unknown). Coverage and upstream errors remain separate evidence.

Control-plane cleanup found no test-owned browser, client, profile, container or
temporary display. The manual service remains active with linger; server 49 was
used only as the existing data upstream. Evidence, source hashes, the earlier
superseded test expectation and all gate/online observations are retained under
`viewer_verify_output/persistent_groups_20261011/`. P0–P4 remain in progress.


## Resumable first boundary sweep (2026-10-11)

The persistent proof continuation above removes repeated work for an unchanged
target. Changed targets still require a first proof. That sweep previously charged
one coordinate regardless of how many endpoint events it contained, traversed
all active edges in one comparison, and emitted every group in a single final
step. Its outer work count therefore did not bound the work hidden within a step.

`sdk/frame/surface_replacement` now retains five phases: event preparation,
endpoint application, active-edge comparison, incompatible-edge joining, and
member emission. A step handles at most the requested operation count. One
operation is an edge's two heap insertions, one heap removal/endpoint update,
one active-edge comparison or join, one output member, or a constant-size phase
transition. Equal-coordinate endpoints may yield, but their interval is compared
only after every event at that coordinate has been applied. Active membership
remains unchanged throughout that interval's resumable comparison and joining.
The proof remains private until all output members have been emitted.

Union by rank bounds parent traversal; path halving remains an optimization.
Heap operations and map iteration also retain logarithmic worst-case work rather
than masquerading as literal constant-time instructions. Group IDs live in the
union nodes, eliminating the final whole-cut initialization of a separate group
vector. `last_step_operations()` supports deterministic slice-budget checks;
it is a frame-module diagnostic, not a new C/Worker message. ABI 16 and Worker
v10 retain their existing record layouts and call signatures.

Both planar and cylindrical edge generation, and extraction from an existing
mesh, now traverse the full first row and only the endpoints of subsequent rows.
They skip interior vertices while retaining exact Float32 arithmetic, full-mesh
height indexing, UV values and the existing output/perimeter order. Native input
ownership validation uses binary searches of the sorted submitted IDs while
visiting presented resources, replacing its previous quadratic scan without
allocating another map. Setup remains synchronous metadata work.

Tests cover 512 coincident boundaries, 128 independent old/new pairs, one-item
and larger slice budgets, zero work, and hidden partial output. Every slice size
must produce identical complete groups and total operation counts. Boundary/full
mesh comparisons cover planar, all cylindrical roots, both fragments and patch
dimensions 1, 2, 64 and 256 with varying positive/negative heights. Existing real
Wasm/Worker tests continue to compare actual CBDAM proofs against the full-mesh
reference and exercise cancellation, partial receipts and tight-budget progress.

The same offline real-Wasm replay ran once before and once after the change.
Synchronous step calls increased from 1,402 to 3,673; their observed P95 changed
from 0.376708ms to 0.112909ms and maximum from 0.846267ms to 0.705220ms. Summed
step-call time was 203.038ms and 195.272ms respectively. These are ordered,
single-run workstation observations, excluding scheduler waits; adaptive
cancellation slices can differ. They are not a statistical speedup claim or a
browser/mobile latency guarantee. Raw profiles and the prior
Wasm binary are retained in `viewer_verify_output/boundary_steps_20261011/`.

The complete-cut workspace reservation is unchanged in principle, with the
payload calculation reflecting the actual union-node layout. Begin/end allocation,
metadata validation, history rebasing/restoration, and one bounded patch's
sampling/add remain synchronous. The default time, memory, precision and package
limits have not changed. This work bounds the sweep's resumable operations; it
does not establish a hard end-to-end CPU deadline or solve GPU/UV output admission.
P1 still needs a smaller first-sweep working set and a complete replacement output
transaction; P0–P4 industrial navigation acceptance remains open.


The full build/baseline and SDK release gates passed: 16 baseline CTests, 28 SDK
tests, viewer/nav3d smoke and interaction, and 181 browser checks in 191.941s,
with no compiler warnings. Wasm is 183,860 bytes, SHA-256
`4469edde2f4e2fbf42ba70fd4e0ced428c06a27777cfecaf0b07610ede69043d`.
The 37-module Mini Program graph plus Wasm is 515,583 bytes, leaving 8,705 bytes
under the unchanged 512 KiB gate. The standalone minified Worker remains
115,704 bytes. Local port 18766 serves matching browser/Worker/Wasm artifacts.

Actual Tianditu roam/flight/oblique replay published 19/8/11 terrain models and
recorded no blank/missing state samples. All 268 managed-payload samples stayed
within 176,160,768 bytes. The observer recorded 66 prepared plans, 65 credited
materializations, one deliberate capacity refusal, 42 completed boundary jobs
and 23 identity materializations. Partial group selection and cached proof reuse
were not triggered in this online replay; those paths remain covered by the
real-Wasm/Worker quota contracts. All work reservations were returned, dependency
reclamation preserved display, and renderer diagnostics recorded no allocation,
receipt, context-restoration or runtime-refresh failure.

Selection caught up in 4.984s after stopping; imagery then took 12.300s to reach
1.14655px. Terrain remained budget-limited. Camera-to-submit P95 was
68.8/37.6/56.2ms, with flight P99 579.8ms and maximum 646.8ms. GPU completion
observation peaked at 654.2ms, and the roam allocation-validation call reached
69.2ms. Handoff maxima were 1.578/1.677/1.298s, and boundary job latency reached
528ms including queues/yields. These outliers still fail an industrial smoothness
claim. Different adaptive work sets and software-GL/host/network timing prevent
attributing run-to-run changes solely to this boundary modification. UI CPU,
GPU work and driver-call latency still require separate P2 evidence and control.

Window resource timings recorded 29 known terrain HTTP errors among 644 requests
(four unknown statuses), and no known imagery errors among 310 requests (ten
unknown). The final screenshot proves only the final view, not continuous pixel
coverage, physical hiking clearance or hardware performance. Control-plane checks
found no remaining test-owned browser, client, container, profile or temporary
display; the manual service remains active with linger. No deployment was made to
server 49. Source hashes, gate logs, profiles and online/cleanup observations are
in `viewer_verify_output/boundary_steps_20261011/`.


## Joint partition output admission (2026-10-11)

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


The renderer's new per-cell cost phase and `sdk/js/resources/output_transaction`
reserve the producer/destination pair atomically. Destination children claimed by
an in-flight upload remain independently owned even if the parent transaction is
retired. Successful batches transfer their credit to resident GL partitions;
remaining CPU arrays and destination credit stay with the job. No second ledger
admission is required after successful production.

Deterministic contracts cover CPU-only capacity refusal, no retry while capacity
is unchanged, resumption after release, a competitor unable to steal the GPU
reservation, per-cell identity validation despite equal total bytes, and empty
intersections. Eight target cells progress under a 600-byte local partition limit
while upload batches are limited to 70 bytes and three objects. Cancellation is
covered during planning and production; allocation rollback retains destination
credit, and late GPU completion is covered after Worker reset. Worker cost-only
work yields to display receipts and is cancelled by explicit cancellation or
dataset replacement. The real-Wasm Worker contract compares planned cell bytes
with actual immutable output and rejects cancelled plans.

The tight-budget fixture applies its shared limit after renderer initialization,
which normally derives the aggregate envelope. Its height-mode driver reasserts
imagery demand on capacity changes, as the production imagery presentation path
does. Earlier fixture failures are retained under
`viewer_verify_output/partition_outputs_20261011/`; no timeout, package ceiling,
precision target or resource limit was relaxed.


The full baseline and SDK release gates passed: 16 baseline CTests, 28 SDK
tests, desktop viewer/nav3d startup and interaction, and 181 browser checks in
197.799 seconds, with no compiler warnings. Wasm remains 183,860 bytes with
SHA-256 `4469edde2f4e2fbf42ba70fd4e0ced428c06a27777cfecaf0b07610ede69043d`.
The 38-module Mini Program graph plus Wasm is 517,195 bytes, leaving 7,093 bytes
under the unchanged 512 KiB gate. The local service on 18766 serves matching
browser, Worker v11 and Wasm artifacts; source hashes were checked after gates.

The actual Tianditu roam/flight/oblique replay observed 45 cost-planning starts
and 40 producers. Every observed producer held exact CPU and GPU destination
credit before allocating output; 36 completed and four were cancelled. The
largest admitted producer payload was 31,872 bytes. All 280 managed-payload
samples stayed within 176,160,768 bytes, with a high-water of 176,160,506 bytes;
final producer/upload reservations were zero. This ledger excludes the previously
listed temporary, derived, network and driver allocations.

The three trajectories published 25/4/13 terrain models with no blank/missing
state samples. Native admission observed 68 plans, 67 credited materializations,
44 boundary tasks, 21 identity materializations and one deliberate capacity
refusal. Partial native group selection and persistent proof reuse were not
triggered by this online run; their real-Wasm contracts remain the evidence.
After stopping, selection caught up in 1.646s and imagery then took 14.605s to
reach 1.16031px. Terrain remained budget-limited.

Input-to-submit P95 was 68.6/34.9/52.6ms. The flight maximum was 916.7ms and GPU
completion observation reached 913.6ms. This run therefore does not establish
industrial smoothness or a speedup; different adaptive work, software GL, host
scheduling and network conditions prevent causal comparison with the preceding
run. The final screenshot was inspected for rendered coverage, not used as a
proof of continuous pixel coverage, hardware performance or hiking clearance.
Window timings recorded 28 known terrain HTTP errors among 662 requests and no
known imagery HTTP errors among 345 requests (ten unknown statuses).

Control-plane cleanup found no test-owned browser, client, container, profile or
temporary display; the manual background service remains active with linger.
No deployment was made to server 49. Gate logs, earlier fixture observations,
source hashes, online reports, the screenshot and cleanup proof are retained in
`viewer_verify_output/partition_outputs_20261011/`. P0–P4 remain in progress.


## Base geometry admission before mesh production (2026-10-11)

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


The `ResourceCache.reserveBatch` transaction protects both reused entries and new
destinations. Cache-local refusal cannot partially evict old entries. Shared-ledger
refusal also preserves the planned local victims. New GPU leases split from the
same admission as producer credit; neither subsequent producers nor ordinary GPU
cache users can spend them. Cache identity and renderer generation validate the
grant before materialization and candidate adoption. Geometry upload completion
notifies parked producers because a pending destination has become reusable.

Focused contracts exercise exact local/shared boundaries, retained old coverage,
competitor admission, copy and transfer failures, context invalidation, and GL
allocation retry without a second reservation. Real CBDAM/Wasm runs cover direct
and Worker paths with GPU destinations as well as CPU-only ownership. Both
refinement and coarsening complete under a one-group budget for separable terrain;
the mountainous boundary fixture refuses an inseparable group and retains the old
publication. The latter is a valid capacity refusal, not a promise that any group
can progress under arbitrary low memory.


The first browser release replay stopped after north-up with an invalid native
mesh view; a diagnostic replay did not reproduce that timing. A deterministic
contract then refused the first group across native trimming, admitted a later
group and continued the same target. Before the fix, retained IDs were restored
as new empty descriptors from expired history weak references: the next plan
charged existing meshes as additional payload and stalled under the unchanged
shared limit. Target restoration now consults the live native resource registry
before the weak descriptor, preserving one allocation per ID. Direct Wasm and
real Worker tests complete fine/coarse continuation with this later-group order.
The initial browser failure and focused failure observations are retained rather
than treated as successful gate runs. No timeout, precision or capacity threshold
was relaxed. This native fix changes implementation only; ABI 16 remains valid.


A subsequent full browser replay passed north-up and repeated zoom/heading tests,
but no exact imagery snapshot completed during its unchanged 30-second pan check.
Refinement was replacing its measurement target on each new terrain publication;
newly visible resource IDs repeatedly restarted its scan. Imagery refinement now
finishes the same immutable cut as coarsening already did. The next epoch adopts
the latest terrain, while the existing projection/source invalidation still
cancels a genuinely obsolete camera job. Results retain the source mesh identity
and view revision; they cannot claim current-view precision on another cut.

The deterministic scheduling contract publishes a different target mesh between
every measurement slice. It failed before this change and now completes the old
snapshot, releases its ownership, and measures the latest terrain in the next
epoch without attributing old coverage measurements to new meshes. This resolves
a progress defect exposed by the integration gate; it does not establish a hard
millisecond bound for every planning phase.


Final validation passed the complete native baseline and SDK release gates,
including 16 baseline CTests, 28 SDK tests, viewer/nav3d and 181 browser checks
in 197.555s, with no compiler warnings. Continuous interaction completed an
imagery snapshot while terrain kept publishing. Wasm is 183,958 bytes with SHA-256
`0d8392c3dfe98d40836d00efbbb17f3d87d4b2fe49ef0edb012bc201ae0315cb`.
The 38-module Mini Program graph plus Wasm is 519,924 bytes, leaving 4,364 bytes
under the unchanged 512 KiB gate. The standalone minified Worker is 117,387 bytes.
Source hashes and the actual local service's browser/Worker/Wasm assets match.

The bounded Tianditu replay observed 92 native plans and 61 materializations,
all with exact native, Worker/host and base GPU credit. It validated 1,725 new GPU
destinations and 3,444 reused-destination holds. There were 41 group selections,
five partial materializations, one materialization using a reused boundary proof,
56 boundary tasks and 31 cancellations/refusals, including the deliberate capacity
probe. All observed boundary tasks finished, no observed plans remained pending,
and no rendering/ownership failure was recorded. Partition production observed
68 cost plans, 65 credited producers, 62 completions and three cancellations,
with maximum payload 35,520 bytes. The 261 managed-payload samples stayed within
176,160,768 bytes; high-water was 176,160,232 bytes and final reservations were
zero. Retired CPU payload remained charged while still borrowed.

Roam/flight/oblique published 30/6/9 models with no blank/missing state samples.
Input-to-submit P95 was 72.3/175.7/70.6ms; flight maximum was 324.2ms and GPU
completion observation reached 324.1ms. The largest model handoff wait was 2.213s.
After stopping, selection caught up in 4.121s and imagery took a further 10.619s
to reach 1.24914px; terrain remained budget-limited. This is evidence of progress
and ownership, not industrial smoothness, pixel continuity, hiking clearance or
a causal performance improvement over another adaptive replay. The final global
screenshot was inspected for coverage; the test image lacks CJK glyphs.
Window timings recorded 75 known terrain HTTP errors among 587 requests (five
unknown statuses; sampled diagnostics include 404) and no known imagery errors
among 341 requests (six unknown). Upstream coverage remains a separate limit.

The local background service on 18766 is active with linger. Control-plane
cleanup confirmed no test-owned browser/client, temporary server, container,
profile or display remained. Nothing was deployed to server 49. Earlier failures,
source hashes, gate logs, deployed replay, screenshot and cleanup proof are in
`viewer_verify_output/mesh_destinations_20261011/`. P0–P4 remain in progress.


## Prepared UV sampling before mesh production (2026-10-11)

C ABI 17 exports `terra_get_prepared_mesh_uv`. It samples at most 1,024 vertices
into caller-owned storage using the prepared candidate's CBDAM patch, fragment,
texture anchor and manifest transform. It neither consults heights nor allocates
mesh position/UV payloads. The full and boundary mesh producers share the same UV
conversion. Sampling preserves integer grid interpolation and longitude wrapping;
interpolating only three corner UVs would not guarantee equality at deep levels.
The start-row walk is bounded by the supported patch dimension of 256. Descriptor
lookup still scans the candidate; the interface promises bounded vertex work,
not a hard wall-clock deadline or absence of all runtime metadata allocation.

The read requires a current plan and a member of its current mixed candidate.
Discard, publication and model/height invalidation reject it. Group reselection
can remove a formerly selected resource from the readable set. Invalid ranges,
more than 1,024 vertices and nonempty null destinations fail before output writes;
a valid empty range may use a null destination. The caller must reserve and own
its scratch before calling. This is distinct from `terra_mesh_payload_bytes`,
which continues to describe retained mesh allocations, not caller scratch or RSS.

`createUvPartitionPlanTask` counts the existing exact clipped topology from UVs
and triangle indices without positions. It bypasses the persistent template/cache
path so completion or cancellation releases the task's temporary array references.
Ordinary resident-mesh partitioning keeps its cache and its existing CPU/GPU
output admission. No parallel clipping implementation or approximate byte formula
was introduced. The new path is a planning primitive, not yet used by the runtime
to reserve complete terrain-group UV destinations. Worker protocol v11 is unchanged.

Native tests compare chunked UVs to actual elevated meshes for both transforms,
all globe roots, odd/even and deep CBDAM levels, patch dimensions through 256,
row crossings and end slices. C API tests check stale/replayed/invalid reads,
unchanged publication and zero native mesh payload before materialization. Actual
Wasm tests compare prepared UVs and clipped output costs to produced buffers and
check mixed-group membership, including retained old resources. JS tests assert
that completion and cancellation leave persistent partition-cache accounting
unchanged. Gate evidence for this change is kept separately in
`viewer_verify_output/prepared_uv_20261011/`.

The next integration must freeze the required imagery cells per safe replacement
group, budget scratch/derived data, reserve native/Worker/host/base-GPU/UV outputs
together and transfer those reservations into partition production and uploads.
Until then, the earlier group-level UV admission and presentation-progress limits
remain. This change alone is not a smoothness or industrial-readiness result.


The additional planar browser check exposed two obsolete test assumptions.
Its virtual clock consumed the 12-second drawable timeout while the first real
GPU index upload was still pending. With the common real-time browser driver,
loading completed in less than one second, but the old fixed 40ms capture delay
read an earlier frame: the initial image had five sampled colors, whereas reset
had 1,276. The harness now waits for current, covered, quiescent resources and
an actual render submission before reading pixels, as the globe harness does.
The original draw counts, pixel/reset checks and time limits remain unchanged.
The script also waits for its server to stop and rejects cleanup failures.
Both initial failed evidence directories are retained; these were harness
synchronization defects, not a reason to weaken production rendering safeguards.


Validation completed with zero compiler warnings: full baseline (16 smoke tests,
28 SDK tests and viewer/nav3d), SDK release (181 globe browser checks in 196.597s)
and 26 planar browser checks in 1.084s. Wasm is 185,551 bytes, SHA-256
`da1ced0d24fa8ec170f2763a0d9c2e858b03de5e2fded764acbb8554e7cd8700`.
The Mini Program core is 521,651 bytes, 2,637 below the unchanged 512 KiB gate.
Local service 18766 was rebuilt/restarted and its JS, Worker and ABI-17 Wasm
matched the worktree/package. A bounded Tianditu startup check reached covered
terrain/imagery using the actual Worker; the screenshot confirms coarse global
coverage, not final precision or motion smoothness. Browser image CJK glyphs are
unavailable in the test container. Control-plane inspection confirmed all test
browsers, temporary servers/clients, profiles, containers and display were gone;
the user background service remains active with linger. Nothing was deployed to
server 49. Complete group UV admission and P0–P4 acceptance remain unfinished.


## Joint terrain/UV handoff admission (2026-10-11, Worker v12)

`adapters/webgl/mesh_output_plan.js` now owns the fixed imagery footprint inherited
by a prepared terrain publication. `MeshFrames` calls its prepare/reserve/release
contract without importing a renderer. Each direct or Worker cost task acquires
credit for a 1,024-vertex native slice, temporary UVs, expanded strip indices and compact UV block bounds
before sampling ABI-17 metadata. One mesh task prices all inherited cells, rejecting
unrelated face blocks rather than repeating full-mesh sampling/scanning per batch. It uses the existing exact clipping cost task,
never materializes positions and never retains temporary UVs in the template cache.
The task validates native plan membership between slices, and its work credit is
released only after completion or cancellation acknowledgement. Worker recovery
can price its first plan while the old display survives: missing indices are copied
inside additional scratch credit, with a native vector-length check before allocation.
UV tasks keep the shared 4ms check while admitting more small blocks per slice,
avoiding timer-clamp overhead from prematurely yielding nearly empty slices.

Native and JS mesh payload, base GPU geometry and both CPU/GPU UV output are admitted
together. Full-target refusal can select a native safe group; immutable prices are
reused across trials. Resident partitions are borrowed, while new outputs are split
from the grant at production and upload, with no second admission. Uploaded parts
remain protected until the terrain receipt. Cancelling the plan refunds unclaimed
credits; claimed producer/upload leases keep their independent lifetime. The same
rules apply to pause, source change and context invalidation.

Fixed spatial prerequisites do not freeze texture colors: a ready desired ancestor
may fade over the existing footprints. Settled coarsening no longer inherits old
child footprints in the next plan. Finer new imagery waits until the fixed handoff
has completed; it cannot indefinitely enlarge the pending terrain prerequisites.
This does not establish a hard computation deadline for a large inherited cut, or
guarantee that an indivisible boundary group fits every memory policy.

The renderer's two synchronous JavaScript imagery selectors have moved to test
reference modules. The production dependency graph uses the unified native planner
and the explicit Worker coarse preview; missing synchronous planner output fails
rather than silently selecting with another algorithm. Renderer fixtures inject
reference selection explicitly. The facade always uses spatial imagery planning;
the old unadvertised per-terrain selection option no longer changes that path.
This removes competing runtime policy and reduces the shipped graph without
relaxing the 512 KiB Mini Program gate.

New contracts exercise actual Wasm cost equality, stale/cancelled reads, real Worker
preparation/cancel without native materialization, frozen footprints, coarsening
within them, total CPU/GPU pressure, reuse and post-upload protection, and independent
ownership after cancellation. Full gate and deployment evidence belongs to
`viewer_verify_output/mesh_uv_admission_20261011/`. P0–P4 remain active: temporary and
derived metadata, scheduling worst cases, weak networks, walking elevation demand,
reprojection continuity and device acceptance are separate unfinished requirements.

The frozen implementation passed the full baseline, actual Wasm/Worker contracts
and automated release gate without compiler warnings. The globe browser gate
passed 181 checks in 205.103s; the extra planar gate passed 26 in 1.204s. The Mini
Program core is 519,446 bytes, 4,842 below the unchanged 512 KiB gate; Wasm remains
185,551 bytes with the ABI-17 hash recorded above. Early evidence retains the
failed naive full-scan pricing and overly short work slices; the final gates use
spatial block rejection and a larger operation ceiling with the same 4ms check,
without relaxing the rapid-zoom deadline or browser assertions.

Local service 18766 was rebuilt/restarted, and served browser, Worker, demo and
Wasm assets matched the frozen inputs. Three eight-second tracks against the real
Tianditu upstream exercised 37 handoff preparations, 15 mesh price tasks, 35
successful admissions and 14 refusals across repeated attempts. The probe observed
33 native productions with prior output credit and 48 credited partition tasks.
All tracks had zero sampled blank/missing states, with 18/2/10 terrain publications
for roam/flight/oblique. A stopped view published its requested terrain revision.
An induced Worker failure recovered covered terrain in generation 2 with no
accounted budget overrun. That particular recovery did not need index-bootstrap
pricing; the separate real Worker contract exercises that path before first
materialization. Cleanup inspection found no test browser, client, temporary server,
container, profile or display; the manual service remains active with linger.
Nothing was deployed to server 49.

This live check validates admission, coverage-state continuity and recovery, not
target imagery precision or industrial motion quality. Camera-to-submit P95 was
35.1ms/300.1ms/50.8ms for roam/flight/oblique; maximum handoff waits were
922ms/2,639.9ms/1,285.9ms. No moving track reached the target imagery error. At the
stopped-terrain checkpoint imagery was still refining; the post-recovery screenshot
shows complete coarse coverage with a capacity-limited 4.64px error against the
1.25px target. Accounted memory peaked at 176,156,808 of 176,160,768 bytes, which is
not total process/GPU memory. The screenshot has debug boundaries and missing CJK
fonts in the test container and cannot prove pixel continuity. These remaining
flight latency, capacity and precision results must drive the next P1/P2 work,
rather than reporting the passing coverage probe as final scene acceptance.

## Terrain exterior rasterization (2026-10-11)

A subsequent bounded diagnostic of the same deployed revision found no observed
main-thread task over 50ms, while high-altitude flight submitted roughly 260–395
terrain fragments and had long GPU completion waits. With a stopped-view interval,
imagery reached its 1.25px target after 21.486s. Idle GPU geometry and its dependent
retired host arrays remained reclaimable. Thus the earlier recovery screenshot
was a capacity-limited observation, not proof of permanent deadlock or final
precision; neither short run establishes leak freedom or device performance.
The diagnostic and cleanup proof are in `submission_diagnosis_20261011/` under
`viewer_verify_output/`.

Desktop `opengl_cached_data_renderer::draw_begin` culls back faces with clockwise
front faces. The WebGL adapter had disabled culling and still declared a cell
discard branch that all draw calls disabled. Terrain now explicitly uses CW/back
culling; atmosphere and overlays retain separate state. UV partitions already
clip cells geometrically, so the obsolete fragment-discard path is removed. This
preserves selection accuracy, data requests and the single in-flight GPU bound.
It avoids rasterizing hidden terrain backs and leaves depth rejection to the
driver; it is not a guarantee of a particular early-Z implementation or frame rate.

Actual Wasm contracts check outward winding for all globe root fragments, refined
globe terrain and planar terrain, including original strips, indexed partitions
and newly interpolated boundary triangles. Browser fixtures use the same clockwise
contract. Pixel checks reflect a fixed camera to verify that backs disappear and
restore the exterior view without replacing resources. The existing near-ground,
local-handoff, context-restore and planar pixel gates still apply. Evidence for
this increment belongs to `viewer_verify_output/terrain_facing_20261011/`.

The full baseline and release gates passed without compiler warnings. Globe
evidence passed 183 checks in 192.948s; planar passed 26 in 1.160s. The Mini Program
core decreased to 519,196 bytes; the Wasm ABI, binary and Worker protocol did not
change. Local service 18766 was rebuilt/restarted and served asset hashes matched
the worktree/package. Test clients were closed. The last cleanup check initially
had a syntax error in its profile-list expression; after correcting that reporting
script, control-plane inspection again verified zero remaining test processes,
containers, profiles or display, with the manual service active and linger enabled.

The live replay had no sampled blank/missing states and reached 1.218px imagery
error after a 15.651s stopped interval. However, roam/flight/oblique camera-to-submit
P95 was 82.6/242.5/139.7ms, versus 50.4/346.4/57.5ms in the preceding diagnostic.
These are not equivalent rendered workloads: terrain publications were 15/5/0
versus 7/2/10, and flight reached 706 submitted draws versus 395. In the oblique
track, production stayed capacity-blocked for much of the interval and later
queued 111 missing geometry uploads; no terrain publication completed within its
eight seconds. This scene-progress result remains unacceptable for P1/P2 even
though the raster and existing release contracts pass. Accounted memory peaked at
176,159,080 of 176,160,768 bytes; derived/unmanaged allocations remain additional.

To separate raster cost from those scheduling differences, a second bounded probe
froze one settled scene and alternated the previous fragment shader with culling
disabled against the new shader/CW culling. After warmup, each path measured twelve
frames in alternating batches. Both submitted the same 391 draws; completion-time
medians were 374.35ms before and 323.45ms after (about 13.6% lower). Of 1,125,120
pixels, two changed and one differed by more than eight color levels. This is
evidence of reduced raster cost on this software-GL workstation, not a device
frame-rate claim. It neither removes the high triangle workload nor resolves
capacity-blocked terrain publication. Follow-up work must address those causes
and validate progress throughout movement, not just stopped-view convergence.


## Candidate retirement before destination admission (2026-10-11)

`publication_capacity_20261011/` isolated an admission refusal with roughly 46 MB
charged against 176 MB and only 0.4 MB of successor production. An old held
candidate kept its queued GPU reservations, so a successor reusing an immutable
mesh collided with the existing exclusive destination. Waiting until successor
failure to surrender that queue inverted the ownership transition. This was not
proof of excessive requested precision or physical memory exhaustion.

The renderer contract now separates `holdCandidate`, `discardCandidate` and
`releaseCandidate`. Holding stops promotions while CPU owners acknowledge the
exact submitted mixed cut. After native/Worker/host discard the obsolete
candidate, runtime calls `discardCandidate` **before** preparing or reserving its
successor. The renderer switches its current ownership and pins to the retained
mixed display, cancels queued geometry and partition outputs and keeps promotion
frozen. In-flight GPU uploads and active partition producers keep their own
inputs and reservations until their completion/cancellation callbacks. Cached
immutable resources remain reusable. No speculative early refund is permitted.

On retention failure, release resumes the original candidate unchanged. On
successor failure, release resumes only the acknowledged mixed display. A
successful `setMeshFrame` consumes the freeze and owns the new destinations, so a
late release cannot revert it. Context restoration likewise rebuilds the retained
cut. The token no longer references the abandoned candidate's resource map.

The first live retirement replay still exposed queued-key conflicts after motion
stopped, when there was no frozen candidate. `ResourceCache.reserveBatch` therefore
borrows an existing immutable destination reservation as well as resident entries.
It reserves only genuinely missing destinations and CPU work. There is still one
GPU producer and one charge. Successful commit atomically converts outstanding
borrows into resident holds, preventing eviction before the successor adopts its
output. Cancelling a successor drops only its borrow; cancelling/resizing the
producer or clearing the cache invalidates it. Reusing the same key cannot revive
an invalidated borrow. Mutable replacement of an existing entry stays exclusive.

Renderer/cache regressions exercise both queued and submitted same-key destinations,
completion-to-resident holding, cancellation, invalidation, no false display
receipts and zero final ledger/GL handles. Runtime tests enforce the ordering of
CPU retention, discard, renderer retirement and successor production. Browser tests retain the pixel checks and assert surrender before
successor admission. The first replay is preserved in `candidate_retirement_20261011/`.

The destination-borrowing build failed the existing four-second rapid-zoom gate;
its failure snapshot is retained in `candidate_destination_20261011/`. GPU uploads
had finished and memory was within budget, but handoff waited for imagery. The
last blend completes at frame end, after the promotion check at frame start. A
zero-active-blend result had stopped requesting renders, leaving promotion to
incidental I/O/cache events. The renderer now requests one further frame when a
blend finishes with a terrain handoff pending. A deterministic regression silences
incidental texture-cache notifications and uses demand-driven rendering; it failed
before the fix and passes afterward. No acceptance timeout is increased.

Final evidence is in `candidate_handoff_20261011/`. These changes do not resolve
every capacity limit, large boundary group or frame-time bottleneck and do not
establish that P1/P2 scene acceptance is complete.


Final validation passed the baseline (reusing the unchanged root CMake build),
SDK release, 184 globe browser checks in 192.511s and 26 planar checks in 1.215s,
without compiler warnings. The original four-second rapid-zoom gate passed,
including displayed imagery coarsening from level 4 to 1 at 1.239px. Core package
size is 520,030 bytes under the unchanged 512 KiB limit; Worker is 121,438 bytes.
Wasm remains ABI 17 and 185,551 bytes, with unchanged SHA-256. Local service 18766
was rebuilt/restarted and browser/Worker/Wasm hashes matched the verified source.
Control-plane cleanup confirmed no test containers, automation, profiles or X98;
the manual systemd service remained active with linger enabled.

The final live diagnostic recorded zero destination, transfer or mesh-admission
refusals. Roam/flight/oblique published 12/6/10 terrain cuts, with zero sampled
blank, missing or mesh-capacity-blocked states. Camera-to-submit P95 was
52.5/68.5/41.5ms; maximum flight draws were 201. Different work completed across
these runs, so this is not a controlled performance comparison. Imagery reached
1.249px after 21.144s stopped, while terrain remained budget-limited and overall
ready was false. Accounted memory peaked at 176,160,059 of 176,160,768 bytes;
unmanaged allocations remain additional. These limits, full pixel continuity,
true walking and device/long-run acceptance remain part of the active plan.


## Request-owned terrain capacity exchange (2026-10-11)

The default 16 MiB terrain GPU work allowance fits 391 64-dimensional fragments
at 42,900 bytes of position/UV per fragment, including sixteen persistent root
fragments. An offline 1280×879, 45-degree global view needs 559–581 fragments to
meet 1.25px across the tested approach histories. This is a real work/capacity
limit, separate from the allocation defect fixed here. These are projected
terrain sampling errors, not DEM height residuals or imagery pixel errors.

Previously, ordinary coarsening only removed errors below 0.75 of the requested
threshold; capacity reclaim ran only after the budget shrank. Completed dependency
splits stayed protected until the camera changed. A full model could therefore
retain less useful detail while a higher-error visible leaf remained blocked.
At a 196-fragment allowance, an oblique approach left 9.56px maximum error at a
view which a cold model covered to 2.55px. Increasing cache size or changing the
requested threshold would mask that history dependence.

`cylindrical_lod_controller` now exchanges legal coarsenable closures in increasing
projected-error order when current refinement cannot fit. The candidate's own
error and any unfinished request it protects must both be below 0.75 of the
requesting diamond's error. The active dependency path cannot be reclaimed.
Existing CBDAM topology, sibling/parent constraints and complete-cut publication
remain authoritative; there is no arbitrary leaf eviction or alternate terrain
model. A completed split releases its request-owned dependency protection.
Camera/capacity changes reset those transient request relationships.

Coarsening victims also retain the requesting diamond's identity. They cannot
immediately consume the newly freed space before that request completes, becomes
invalid or is superseded by more urgent demand. The first prototype without this
ownership oscillated at 64 fragments after a Paris-to-Beijing approach; the
failure trace is retained, and the regression exercises that route with one
mutation per step. An exchange yields after its coarsening step; subsequent
steps complete the requesting split. Priority updates and all topology mutations
remain counted, and a clock-expired scan remains resumable rather than being
incorrectly parked as a stable capacity-limited cut. Victim traversal retains a
cursor until its ordering changes. Stable unchanged limited cuts still avoid
busy retries.

The deterministic budget regression covers four approach paths, 64/196-fragment
limits, three return trips, one-mutation/three-priority slices, delayed records,
failed records and same-view recovery, complete coverage and ten unchanged idle
steps. The offline five-path comparison reduces the 196-fragment maximum error
to 2.55–2.65px; 391 fragments still yield 1.50–1.61px. Unlimited comparison results
remain 1.24753px. Exact cold/moved topology equality is deliberately not required
because hysteresis preserves useful retained work. Evidence is under
`viewer_verify_output/terrain_budget_20261011/`.

This fixes allocation within the existing allowance. It does not prove a global
optimal cut, remove the physical allowance, establish height accuracy, or make
every native loop a hard time slice. Resource synchronization and request-owner
map processing still depend on bounded model size. High-altitude geometry cost,
shared-boundary groups, derived allocations, real walking and device acceptance
remain active work.


Final validation rebuilt the complete CMake/desktop baseline and Wasm, passed the
SDK release gate, 184 globe checks in 192.688s and 26 planar checks in 1.088s with
no compiler warnings. Wasm is 188,174 bytes, ABI 17, SHA-256
`ffea85869084980d9ba41e1518e160c3ba542f947a75d27a404f2937a252d8b9`.
The unchanged 512 KiB core package limit has only 1,635 bytes remaining
(522,653 bytes used). Future packaging changes must respect that narrow margin.
Service 18766 was rebuilt/restarted with matching browser/Worker/Wasm assets.
Control-plane evidence shows no remaining test containers, automation, profiles
or display; manual service PID 2492964 remains active with linger enabled.

The bounded Tianditu replay recorded zero sampled blank/missing states and zero
destination, transfer or mesh-admission refusals. Roam/flight/oblique published
16/5/13 terrain cuts, with camera-to-submit P95 of 42.0/94.9/47.4ms. Different
completed workloads prevent a controlled speed comparison with the preceding
run. Imagery reached 1.147px after 15.071s stopped; terrain still reported
`terrain-budget` and overall `ready=false`. Accounted peak was 176,158,810 of
176,160,768 bytes without over-budget charges, excluding unmanaged allocations.
The final screenshot has globe coverage, but neither one image nor sampled
coverage proves continuous pixel quality or industrial frame-rate acceptance.


## Compact CBDAM row strips (2026-10-11)

Desktop `opengl_cached_data_renderer::create_vbo_indices` feeds the CBDAM triangle
list through SL's greedy stripifier and stitches the resulting strips. The SDK
had instead stitched each triangle separately: a 64-dimensional patch's 4,096
triangles consumed 24,573 indices and 20,475 degenerate primitives. Back-face
culling does not remove that input assembly overhead.

The fixed triangular lattice now emits one continuous right-to-left strip per
row, with three degenerate connector indices between rows. Every row contains an
odd number of indices; three connectors restore even strip-start parity and
preserve clockwise exterior winding. The index count is d² + 5d - 3: 4,413 for
d=64, with only 315 degenerate primitives. Positions, UVs, effective triangles,
diagonals and shared edges are identical. This is a linear-output algorithm in
`sdk/frame/mesh.cpp`, with no general stripifier dependency or extra renderer
branch. The shared uint16 strip contract and ABI 17 stay unchanged; consumers
must use the returned indices/counts, not depend on a particular traversal/hash.
The geometry work allowance and requested quality are unchanged.

The topology regression constructs an independent oriented CBDAM triangle-list
oracle in lattice coordinates. Several dimensions from 1 through 360 exercise
odd/even rows and the 16-bit limit, comparing the entire set with strip-parity
correction and rejecting omissions, duplicates or reversals. Connector overhead
must scale with row count. The native contract, planar test and installed consumer
expect 4,413 indices; native/Wasm parity retains byte-level validation. The
64-dimensional little-endian index FNV-1a32 is now 3331821334. Real mesh/partition
winding and surface-query contracts continue to validate actual payloads.

A bounded controlled replay against the same frozen scene alternated old and new
index buffers, twelve measured frames per variant after warmup. All frames used
391 draws: 353 base strips and 38 existing indexed imagery partitions. Strip
indices fell from 8,674,269 to 1,557,789 per frame. Completion-time medians were
346.50ms and 294.65ms (about 15% lower); CPU submission medians were 6.65ms and
6.85ms. Of 1,125,120 pixels, 341 differed by one color level, with no larger
differences. This isolates index/primitive overhead on the workstation's software
GL; it is not a hardware frame-rate or overall application-latency claim. Probe
buffers/fences and all test browser resources were cleaned up. Evidence is under
`viewer_verify_output/terrain_strip_20261011/`.

The remaining effective geometry, fill and draw-call workload is still large.
This does not reduce the position/UV memory floor or solve the default budget's
limited terrain precision. Derived memory, hard time bounds, real walking and
long-run device acceptance remain part of the active productization plan.


Final validation rebuilt the full CMake/desktop baseline and reproducible Wasm,
passed SDK release, 184 globe checks in 209.351s and 26 planar checks in 1.143s
with zero compiler warnings. Wasm is 188,118 bytes, ABI 17, SHA-256
`905891c28e99ba68cbbc88c94efa2b05b97450d8a2162e6c3fc4f8c4ff9b5d6e`;
core is 522,597 bytes under the unchanged 512 KiB limit. Local service 18766 was
rebuilt with matching assets; PID 2517634 remains active with linger enabled.
Control-plane cleanup found no test browsers/containers, automation, profiles or
temporary display.

The final live replay sampled zero blank/missing states and recorded no
destination, transfer or mesh-admission refusals. Roam/flight/oblique published
16/8/12 terrain cuts, with camera-to-submit P95 of 56.2/172.9/37.5ms. Flight P95
is higher than the previous run's 94.9ms, while completed publications rose from
five to eight. This is not a controlled application-speed comparison, and the
controlled strip benefit does not establish flight acceptance. GPU submission
wait P95 remains 144.7ms. Reproducible scene-workload comparison and end-to-end
publication/upload/draw latency remain necessary. After 18.450s stopped, imagery
reached 1.242px, while terrain stayed budget-limited and overall ready was false.
The accounted peak was 176,159,529 of 176,160,768 bytes without over-budget
charges; unmanaged allocations remain additional.

## Conditioned navigation evidence (2026-10-11)

The public demo trajectory helper previously set the start pose and immediately
reset metrics/start motion. Inherited terrain, upload and GPU work consequently
entered motion timings. It also restored the original view before the external
driver observed convergence, so that observation did not describe the trajectory
endpoint. Earlier restored-view observations must not be interpreted as flight
endpoint acceptance.

`apps/site/demo/navigation_scenarios.js` now emits
`terra.navigation-evidence.v3` with preparation, motion and settlement phases.
Each stationary phase has a 30-second default bound and requires 250ms of stable
sampling: visible submitted coverage, imagery target met, current terrain/view
revisions, no pending mesh/priority work or terrain requests, presented handoff,
empty UV work, completed GPU submission and idle frame coordinator. Stability
tracks both the pose and immutable presented model/sequence. Terrain limited by
capacity can be idle, but retains `targetReady=false` and limitation reasons.
Readiness and stable scheduling are distinct claims.

Only a prepared start resets diagnostics and publication counters. Motion stores
its own snapshot; settlement observes the actual endpoint before optional view
restoration. `performanceAfterSettlement` is cumulative motion plus settlement,
not a settlement-only interval. The metric rings still expose recent-window
percentiles with `count` and `windowCount`; they are not whole-run percentiles
when the ring truncates. Live network and retained caches remain variable. This
fixes phase contamination, not fixed-workload benchmark reproducibility.

Phase reports retain bounded state samples and explicit pending reasons. Timeout,
configuration change, stalled display clock and cancellation reject with a report;
the demo restores controls and permits its download. Per-phase frame/timer/abort
handles are released on every exit, and stale callbacks cannot restart sampling.
No scenario runs without an explicit user action or injected test driver.

Bounded diagnostics exposed preparation exceeding 30 seconds. Model revisions
continued to advance, while successive measurement/partition/handoff rounds each
consumed seconds. This suggests serial per-model publication costs; it does not
prove a permanent deadlock or identify a single stalled measurement cursor. Raw
failures and bounded worker progress are retained under
`viewer_verify_output/navigation_phases_20261011/`. Scene acceptance remains
open; the condition is not relaxed to make existing behavior pass. Next work must
separate readily drawable terrain coverage from fine imagery preparation and
measure publication-to-presentation stages against controlled data/workloads.

The full CMake/desktop baseline passed, reusing the unchanged root build; focused
phase tests and 26 planar checks passed with no compiler warnings. The SDK Web
release gate failed after 149 passing checks, before entering the navigation
helper: reset-frame readback timed out with complete coverage, `texture-budget`
and 1.57588px imagery error against the 1.25px target. This is a separate failed
acceptance result, retained as `release_failure.json`/`.html`; it is not reported
as a successful release, nor retried with a relaxed target. The SDK/Wasm sources
and ABI 17 binary are unchanged by this verification-tool increment.

Local service 18766 was rebuilt with all six checked script/binary assets matching
the worktree. The deployed roam prepared in 24.767s, ran 8.002s and settled at its
actual endpoint in 9.160s (1.22461px); both endpoints reported target ready and
motion sampled zero blanks/missing tiles. Flight preparation failed at 30.090s,
so flight motion and the subsequent oblique test did not run. Its planned cut
was texture-limited to 1.38468px, while displayed error was 243.197px with 70
ancestor fallbacks and 12 capacity-blocked groups. Target allowance alone does
not explain that large displayed deficit. Group progress, resource holds and
retirement/reclamation require further diagnosis alongside per-model work.

Failure report download availability, phase text and restored idle controls were
verified. The final screenshot is taken after restoration and is not an endpoint
oracle; use the captured phase state. Cleanup found no owned browsers, containers,
automation, profiles or temporary display. Manual service PID 2540081 remains
active with linger enabled. Deployment of the verification tool succeeded;
neither the release gate nor the full live-navigation acceptance passed.

## Resource wakes without unchanged terrain draws (2026-10-11)

A bounded capture of the failed flight preparation found seven admitted sibling
groups with no remaining download requests, but thirteen staged cached images
awaiting complete GPU readiness. Other groups waited for their staging allowance.
Available images kept increasing; this was not proof of a fixed group deadlock.
Many submissions contained only one 349,524-byte 256-square mipmapped texture,
with observed completion waits around 300–550ms. Each image upload was coupled
to another complete terrain draw even though a partially uploaded sibling group
could not yet change the displayed image cut.

`TextureStore.advance` used to invalidate the picture unconditionally. Decode
completion, resource availability notifications and upload allowance deferral
therefore redrew unchanged geometry. `TerraWebGlRenderer.requestResources` now
requests a resource pump independently of `requestRender`. The existing frame
coordinator wakes both and returns a submission receipt only for an actual draw.
Both kinds of work still share exactly one in-flight WebGL2 submission; an
upload-only fence does not permit camera draws to accumulate behind it. The
same byte/object/time allowances and allocation validation apply.

Image availability changes invalidate the picture. Restored uploaded textures
already referenced by presentation also invalidate it even when absent from the
current demand cut. Other GPU resource publications invalidate only when accepted;
rejected publication and allowance deferral request resource work. Camera, style
and fade invalidations remain picture requests. Resource-only work neither clears
the default framebuffer nor changes the terrain receipt/query snapshot. Context,
pause and destruction retain the existing cancellation/ownership paths.

The deterministic asynchronous-GL regression fails on the preceding renderer:
an incomplete image group produces an extra terrain draw. The new implementation
uploads four siblings within separate bounded submissions without drawing for
the first three, then wakes one presentation after all four become available.
Polling cannot queue more GPU work, and final cleanup releases fences and leases.
The real-browser GPU admission fixture also exercises this path. A separate
compositor comparison checks the displayed canvas against its saved rendered
reference with `preserveDrawingBuffer=false`; raw results are kept under
`viewer_verify_output/navigation_groups_20261011/`.

This borrows the desktop separation of fetched images, quadtree refinement and
drawing, rather than copying Qt/OpenGL scheduling. It does not fix physical
texture/terrain capacity limits, establish hardware frame-rate guarantees or
remove per-model projection/partition costs. Full navigation acceptance remains
a separate requirement.

The standalone compositor check passed: with one sibling deliberately withheld,
three real images uploaded without a terrain draw. After several display
callbacks, all 65,536 compared RGB pixels matched the saved reference exactly
with `preserveDrawingBuffer=false`. This verifies retained composition for the
controlled fixture, not continuous pixel quality throughout a global flight.
Its browser, context, profile and temporary server were closed. The first two
aggregate browser attempts exposed fixture assertions: a presentation can issue
several terrain draw calls, and its demand rebuild can remove manually seeded
test siblings from the availability cut. The test now counts real presentation
returns and GPU residency; the independent offline test retains atomic group
availability assertions. SDK implementation was unchanged between these attempts.

Final baseline, source/distributed JS contracts, reproducible Wasm, SDK package
consumer and product-site checks passed with zero compiler warnings. Core is
523,053 bytes under the unchanged 512 KiB limit; Wasm remains 188,118 bytes,
ABI 17, with the preceding SHA-256. The aggregate browser run passed 176 checks,
including upload-only pumping, local handoffs and context image restoration,
then failed navigation preparation's imagery-target condition. Its final fixture
snapshot reports the source's level-8 ceiling and `source-level`; this is not a
passing scene/release gate. Failure evidence remains in `release_failure.json`.
All 26 planar checks passed in 1.137s.

The rebuilt service's live replay failed roam preparation at 30.004s. At that
point all 59 requested images were GPU-ready, with no active/queued requests,
staged tiles or texture-capacity blocks. Terrain publication, however, remained
at model 60/sequence 36 while preparation advanced to model 113/sequence 61;
33 candidate supersessions and repeated partition preparation were recorded.
The final display still used transitional geometry. This run cannot establish
an end-to-end speedup; it did not enter roam motion, flight or oblique. Persistent
candidate progress through UV preparation and presentation is the next issue,
separate from the verified removal of unchanged draws during image upload.

The ledger peak was 91,413,437 of 176,160,768 bytes, with no over-budget charge;
unmanaged allocations remain additional. All six deployed script/binary assets
matched the worktree. Failure download and idle controls were verified. Test
browsers, containers, automation, profiles and temporary display/server resources
were cleaned up; manual service PID 2564356 remains active with linger enabled.
Local deployment succeeded; release and industrial navigation acceptance remain
incomplete.


## Refining conservative imagery measurements (2026-10-11)

Surface measurement now distinguishes a fast bound from a bound that has scanned
its actual triangles. Fully visible shallow blocks retain the cheap derivative
bound initially. When a completed native plan misses its target, the shared
`measurementRefinements` policy first chooses failing resources with refinable
bounds. If needed it then includes other refinable contributors to the shared
quota. A passing overestimate can still consume the quota of another region.

Worker epochs retain precise resource IDs and resume through existing measurement
checkpoints; each resource is tightened at most once in that view. Numeric history
retains the refinable flag, so restoring a view cannot mistake a cheap bound for
a final one. Direct Wasm rendering uses the same rule synchronously; a hard CPU
work limit for that platform remains separate work. A completed genuinely limited
plan is still published after its measurements have no remaining refinement.

Tight measurement scans the actual derivatives of each triangle in a shallow
block and emits one scalar region for that block. Partially visible/deep blocks
retain their clipped projective regions. This avoids turning precision recovery
into a much larger native input. Per-triangle derivative arrays are now scratch,
not a persistent map on each live mesh. This removes that retained-object source;
it does not account for all active scratch, trees or JavaScript object overhead.

A captured real flight-preparation input reproduces a 1.3020708px plan with 132
images under the unchanged 134-image allowance. Refining twelve resources through
the production measurement code produces 1.2453101px with the same image count
and 67,755 regions. An independent piecewise-linear fixture has maximum slope 1.4:
its 400px viewport needs 280px per UV unit, below 1.25px per 256px texture, while
the old bound falsely exceeds that target. Native Wasm/Worker and direct renderer
contracts check recovery, bounded repetition and history reuse. No source schema,
CBDAM topology, target error or resource quota changed. Evidence belongs to
`viewer_verify_output/visible_demand_20261011/`; static correctness does not establish
industrial motion latency or complete P0–P4 acceptance.


Frozen-source baseline, native/Wasm and source/distributed JavaScript contracts,
package consumers, product site and planar checks passed without compiler warnings.
ABI-17 Wasm remains 188,163 bytes with the preceding hash. Core is 524,268 bytes,
only 20 below the unchanged 512 KiB limit. The browser passed 176 checks, including
rapid ascent (displayed level 7 to 2, 1.168685px, latest-view imagery after 516ms),
then failed synthetic flight settlement at 2.077316px with 62 planned textures and
terrain/texture capacity limits. All endpoint I/O, GPU and partition queues were
empty. The release gate remains failed; no target or timeout was relaxed.

The rebuilt local service's six assets matched the worktree. Live Tianditu roam
prepared in 12.153s and settled in 6.795s at 1.224611px, with zero sampled blanks or
missing imagery and one in-motion mesh change. Flight preparation still timed out
at 30.013s: its 134-image plan reached 1.245310px, but nine staged target tiles had
not completed presentation (seven still lacked GPU readiness), with nineteen
fallbacks and two terrain coverage draws. Available images continued from 130 to
155 near the deadline; this is progress, not evidence of a permanent deadlock.
Flight motion and oblique acceptance were not reached. Planned precision does not
establish displayed precision or end-to-end speedup. The next diagnosis must split
measurement completion, GPU submission waits and group presentation latency.

Ledger peak was 176,159,840 of 176,160,768 bytes, excluding unmanaged allocations.
Test containers, browsers, automation, temporary services/displays and profiles
were stopped; manual service PID 2697526 remains active with linger enabled. Local
deployment succeeded; no 49-server deployment occurred. Full navigation and P0–P4
acceptance remain open.


## Submission completion classes and diagnostic v3 (2026-10-11)

The GPU completion metric previously combined drawing with uploads. A bounded
instrumented replay of commit f2848c9 recorded 132 resource-only submissions in
flight preparation (1.803s total completion latency, 15.4ms median) and 176
submissions containing frame drawing (25.318s total, 28.0ms median, 749.7ms max).
Those draws used 1.160s of host CPU; late frames submitted roughly 1.69 million
indices and their mixed batches took about 300ms to observe completion. This
cannot be interpreted as the upload cost of a single image. The host has no
`/dev/dri`; ANGLE reports Mesa llvmpipe. Hardware/mobile performance is unproven.

`GlSubmission` now retains whether the batch contains frame drawing. Successful
completion observation records exactly one of `drawSubmissionWait` and
`resourceSubmissionWait`; drawing-plus-upload batches belong to the first.
Unfinished, cancelled and failed waits do not enter completed samples. The
pending submission reports `kind: draw | resource | null` independently of its
upload byte count. These are fence completion observations including host
scheduling, not GPU timer queries, image decode times, or proof of pixels reaching
the screen. Existing timing reset, bounded samples and percentile caching apply.

The public snapshot contract is `terra.performance.v3`, replacing the combined
metric directly. Types, browser checks, API documentation and bilingual demo
consume it; WebGL1 displays no asynchronous samples. The renderer collects its
TimingSeries snapshots uniformly and no longer forwards portable texture/matrix
utilities through the WebGL export. Tests import those from their owning modules.
This improves diagnostic and module boundaries without changing selection, SSE,
GPU queue limits, resource budgets or transition rules.

A controlled clock verifies four upload-only completions at 7ms, one drawing
completion at 19ms, no duplicate samples on polling, pending-kind reporting and
no completion after cancellation. Frozen builds and deployment evidence are kept
under `viewer_verify_output/gpu_latency_20261011/`. The separate shader microprobe
has an invalid all-zero default-framebuffer readback and is explicitly excluded
from correctness/performance acceptance; no shader optimization was applied.
The next rendering optimization needs a fixed-workload, valid-pixel comparison
of effective transitions versus redundant drawing. Retained targets or multiple
in-flight batches must satisfy resource ownership and camera-latency contracts;
these diagnostics alone do not complete industrial navigation or P0–P4.


The baseline, native/Wasm, source/distributed JavaScript, dependency boundaries,
packages, site and planar gates passed with zero compiler warnings. An initial
browser run found a synthetic fixture still calling a removed WebGL utility;
that fixture now constructs its explicit independent cut. Only its Web gate was
repeated after the correction. It passed 176 checks, including diagnostics v3,
and rapid ascent (5 to 2, 1.168685px, usable latest-view imagery in 745ms), then
failed synthetic flight settlement at 30.014s. The planned error was 2.077316px
under 62 images with terrain/texture limits; quality/GPU/frame work still remained.
This is a failed release gate, not the drained-queue snapshot of the preceding run.

Core is 523,818 bytes, 470 below 512 KiB. ABI-17 Wasm remains 188,163 bytes with
its previous reproducible hash. Six assets on local service 18766 matched the
build; the public v3 snapshot, both series and Chinese debug row were verified.
Live roam prepared in 11.732s and settled in 4.438s at 1.224611px, with zero sampled
blanks/missing imagery and two in-motion mesh changes. Flight preparation timed
out at 30.018s: its 133-image plan reached 1.247671px, but 28 targets still lacked
complete presentation, eleven were staged, and a draw-containing GPU submission
and partition work remained. Requests were idle. Flight motion and oblique were
not reached. These changing live workloads do not establish an end-to-end speedup.

The public snapshot retained 526 drawing and 126 resource completion observations,
with current-window p95 values of 614ms and 16.7ms respectively. Counts/window sizes
are retained with the evidence; these are not isolated GPU durations. Ledger peak
was 176,160,748 of 176,160,768 bytes, excluding unmanaged allocations. All owned
automation, browsers, containers, profiles and temporary services were stopped.
Manual service PID 2721810 remains active with linger enabled; no 49-server
deployment occurred. Full navigation and the P0–P4 upgrade remain incomplete.


### Resource preparation does not invalidate the submitted picture

Partition enqueue and asynchronous production previously called `requestRender`
even though no new partition could be drawn. Upload allowance deferral and an
unexhausted geometry upload queue did likewise. This queued unchanged terrain
ahead of useful resource work. A controlled regression fails on the preceding
commit as soon as a partition is enqueued (two draws instead of one).

These events now call `requestResources`. They advance the existing resource
pump, ownership transactions and bounded submission queue without clearing or
drawing the canvas. Successful GPU validation/publication still invalidates
presentation. A proven empty partition publishes immediately and explicitly
wakes presentation despite requiring no GPU submission. Camera changes and
active fades retain their existing draw behavior; there is no global wait for
all queued partitions. The tests cover delayed pricing/production, incomplete
fences, empty publication, one redraw on readiness and eventual resource release.
An actual WebGL check also observes the resource-only submission and reads the
publication frame before default-framebuffer discard.

This is the existing desktop preparation/publication separation applied to the
Web adapter's wake-up contract. It does not reduce the geometric accuracy target,
expand memory or increase GPU concurrency. The frozen flight fixture contains
374 terrain fragments and 1,650,462 base-strip indices; the source audit does not
prove that all its drawing is redundant or that this change removes its per-frame
software-GL cost. Full navigation acceptance and P0–P4 remain separate requirements.
Evidence: `viewer_verify_output/resource_wake_20261011/`.


The first local deployment check exposed an additional convergence inconsistency:
roam preparation had no pending network/partition/GPU work, a 1.224611px plan,
but a retained 1.626645px presentation result. A subsequent diagnostic roam passed;
it does not erase the first failure. Replanning the failed consumer measurements
produced a different 134-image/1.308833px result rather than the reported
83-image/1.224611px cut. This points to snapshot delivery as well as wake-up rules.

Worker measurement deltas previously treated emission as delivery. The renderer
can intentionally ignore preview measurements to preserve the old precise cut;
an updated measurement of an already-known resource ID was then absent from the
completed plan's delta. Presence of that ID alone cannot establish consistency.
The actual Wasm refinement contract now reproduces this: a completed tight plan
returned an empty measurement list after streaming the refinement earlier.

A completed imagery plan now carries its full supporting measurement snapshot,
reusing the existing `lastMeasurements` array; intermediate messages retain delta
transport. The consumer replaces known IDs from the completed snapshot while
keeping its existing preview-retention rule. Tests assert both tight measurement
regions in the completion and replacement of a consumer's old value. No message
shape or compatibility path is added. Completed messages carry more data than an
empty delta; derived memory and transport accounting remain separate P1 work.
This closes a proved delivery gap, without claiming that one intermittent live
failure or full industrial navigation is completely explained or accepted.


Final validation: native/Wasm, Worker, source/distributed JavaScript, desktop
baseline, packages, product site and planar passed with zero compiler warnings.
Web passed 179 checks, including all three new real-WebGL checks; its full gate
still failed synthetic flight settlement at 30.112s. The plan was 2.077316px/62
images under terrain/texture limits; partitions were drained, GPU and quality
work were not. This remains a failed release gate.

On the final local deployment, roam prepared in 12.159s and settled in 4.495s
with matching planned/displayed 1.224611px, zero sampled blanks/missing imagery
and three in-motion terrain publications/mesh changes. Flight preparation failed
at 30.066s: the 134-image plan reached 1.247671px, all target images were available,
and network/partition work was drained. Eight cells had just begun fading; the
1.302071px display and a draw-only pending submission had not converged. Its final
precision plan only completed around 28.3s, so this is not merely network delay
or isolated draw latency. Flight motion and oblique were not reached.

Core is 523,865 bytes (423 below 512 KiB), Worker 122,007 bytes; ABI-17 Wasm remains
188,163 bytes with the unchanged hash. Six deployed assets matched the worktree.
Ledger peak was 176,160,158/176,160,768 bytes, excluding unmanaged allocations.
All owned automation, containers, profiles and temporary services were stopped;
manual service PID 2764056 remains active with linger enabled on port 18766. No
server-49 deployment occurred. The completion snapshot and wake contracts are
verified increments; full navigation and P0–P4 acceptance remain incomplete.


Imagery measurement is now demand-driven for every camera motion. A finite
conservative screen-space bound can feed the Native pyramid without a mandatory
triangle walk. If a completed cut fails the target, refine the blocking surfaces
first, then any remaining refinable bounds that can consume shared quota. Keep
the existing bounds/visible-triangle/tight-bound tiers; deduplicate by immutable
resource ID when several imagery cells reference the same surface. Infinite
near-plane bounds still require clipping. Accepting a safe upper bound proves
precision, whereas declaring a real capacity limit requires exhausting useful
bound refinement. Neither the target, resource quotas nor presentation fade
contract changes. This removes eager whole-cut scans; it does not guarantee
bounded inner operations, hardware frame rate, or full navigation convergence.


The final increment passes the full desktop baseline, native/Wasm and Worker
contracts, packages, site and planar checks. Full Web stops at heap-plateau
validation (137/139 checks); local flight still times out in preparation under
shared capacity, with incomplete geometry/partition/imagery handoff. The measured
375-surface epoch is shorter (2.179s versus a prior live 13.687s), but inputs are
not identical and presentation has not passed. The next ownership work must
coordinate complete local replacement groups across old coverage, new geometry,
partitions and transition textures; efficient demand generation alone cannot
prove progress. Heap growth also requires attribution, without relaxing the gate.

Geometry upload completion now schedules preparation rather than an unconditional
draw. After the bounded submission commits, the renderer evaluates its existing
coverage and complete-boundary-group rules and starts required UV work. Only a
changed display cut wakes drawing. Releasing old geometry pins likewise wakes
the resource pump. Camera changes, explicit redraws and texture transitions keep
their existing draw path; the single in-flight submission rule remains intact.
This avoids repeatedly rendering an unchanged old cut between small geometry
batches, while still presenting independent groups before the whole candidate.
The async GL contract covers both valid local proof and whole-cut fallback,
camera input during preparation, receipts and cleanup. This is a scheduling
contract, not a solution to every admission refusal or GPU throughput limit.

Diagnostic evidence in `heap_growth_20261011/` separately attributes 13 observed
Wasm heap expansions to boundary-work creation. Replay mesh identities differ
between laps, so these observations establish neither a leak nor a plateau pass.
Live diagnostics distinguish an idle production-capacity refusal from another
run's funded, progressing uploads delayed by repeated old-cut draws. Neither
failure should be generalized into a single cache or network explanation.

Boundary working storage now matches its sweep: cyclic edge starts own each
world endpoint once, events reference the immutable edge interval, and input
construction counts each line. The first nonzero step reserves the maximum
line's event/active capacity once; later lines reuse it without reallocation.
All storage remains owned by the temporary plan and is destroyed by the existing
end/cancel path. Pre-input admission still conservatively bounds an entire-cut
line, using the smaller edge/event types. It is not an allocator/RSS ceiling.
Heap operations and each comparison/join/output retain their prior step bound;
initial allocation and a surface's input construction remain synchronous.

An allocation observer runs in the test executable only. With 256 surfaces and
192 boundary points each, separate-line peak payload drops from 5,741,368 to
3,185,464 bytes; the conservative credit drops from 5,842,944 to 4,270,080.
Dense coincident lines peak at 3,481,080 bytes. Completion and cancellation both
return observed live bytes to zero. These fixed-workload measurements establish
reduced temporary storage, not a browser heap-plateau or navigation guarantee.
The former test-only concatenated UV helper also moves out of the SDK graph,
keeping the package boundary aligned with actual production consumers.

Edge storage subsequently changed to task-local pages, each at most 1,024 edges
(64 KiB), with constant-time indexed access and stable endpoints. Input arrival
allocates pages; constructor/cancellation no longer pay for the complete cut's
contiguous edge array. Only the used input range is initialized. The final page
cannot exceed admitted capacity, and conservative work credit includes the page
index. Pages are destroyed with the task, without an unaccounted retained pool.
Event/active arrays still reserve for the largest line; this is not a blanket
bound on allocation latency or total process memory. The allocation regression
also covers cancellation after four input surfaces and a 64 KiB maximum edge
input allocation. Browser heap plateau remains a separate acceptance condition.

Partition GPU publication also separates buffer readiness from display work.
One admitted UV task may need multiple upload batches. Intermediate completions
retain their published buffers and wake resource processing; only the task's
final batch requests a new draw. This removes old-terrain redraws between parts
of the same output, including when the 16ms coalescing deadline has elapsed.
Input and explicit draws can still interrupt preparation, while the single GPU
submission and CPU/GPU credit contracts remain unchanged. Distinct tasks may
still cause separate draws; this is not a complete visible-group scheduler.

Retiring the active `MeshOutputPlan` also changes the presentation policy: its
fixed footprint stops constraining refinement only after the display receipt.
That release now wakes presentation once. Otherwise a last receipt can leave
an idle renderer showing the handoff's coarse image despite resident finer goals.
The wake requires a live matching plan; repeat disposal and invalid lifecycle
states remain silent. Removing redundant internal test-only async wrappers keeps
cooperative tasks as the single scheduling interface for those operations.

The subsequent `PartitionPublication` adapter replaces task-level draw wakes
with dependencies for the currently prepared display cut. It shares mesh
partition grouping instead of building a second mesh index. A world imagery
sibling group depends on every intersecting mesh's complete UV footprint and
resident targets; unrelated groups may advance independently. This metadata
holds draw descriptors, not payload ownership or GPU handles, and is replaced
when preparing a new display cut and cleared with view/plan/lifecycle changes.
Resource completions also evaluate the existing terrain boundary groups before
requesting a draw. They neither issue early receipts nor increase GPU overlap.

### Terrain transport termination ownership

The browser fetch adapter lives in `adapters/browser/browser_request.js` and is
injected by the browser facade; the demo only supplies deployment URL mapping.
Its deadline includes body consumption and produces `TimeoutError`; explicit
owner cancellation produces `AbortError`. The first termination cause wins and
the deadline is cleared on settlement. Mini Program staging excludes this module.

The shared runtime marks cancellation on the particular terrain request task.
Only that mark suppresses its failed completion. A required request that fails
with an unowned `AbortError` must retry or reach the existing terminal-failure
recording path, never disappear while its terrain frame still awaits data.
This fixes the demo deadline/SDK cancellation ambiguity without polling idle
frames, changing terrain completion flags or extending timeouts.

### Projection measurement scratch

Exact visible-surface measurement reads each triangle's immutable position/UV
components directly. It no longer allocates seven typed-array slice buffers per
triangle before creating arithmetic scratch. The original clip coordinates are
reused to form the local projective coefficients after clipping, rather than
projecting the same vertices twice. Clipping constructs new polygons and does
not mutate the original points. No per-triangle derivative cache or unaccounted
per-view array is retained by this optimization.

Region deduplication yields after each 64 inputs, before the existing lower-bound
and merge work. This closes one synchronous loop, not a hard wall-clock bound
for every step: hull construction, sorting, garbage collection and transport
remain separate costs. It changes neither the measurement schema nor the
conservative upper bounds, UV coverage or triangle-local clipping equations.


### Terrain publication work window

Background terrain still processes camera epochs, priority scans and arriving
records while a candidate waits for upload/presentation. It may advance one
bounded topology batch ahead of that candidate. Later continuations set the
existing native change allowance to zero until this work is admitted as the next
candidate; publication consumes the prepared topology without adding a batch.
A capacity refusal closes the same window even when it occurred on the initial
preparation. Worker recovery starts a fresh window with its fresh native model.

This bounds accumulation across slow GPU handoffs rather than only bounding each
native call. Deferred topology does not schedule itself; pending priorities and
new camera/data events still do. A coherent changed model can replace an obsolete
candidate after the existing mixed-display ownership receipt, even when the
original refinement goal has more pending work. Waiting for that entire goal
would prevent the bounded intermediate cut from publishing. Same-view candidates
retain their admitted imagery footprint and finish their handoff.

The allowance remains a topology work bound, not a proof that every dependency
group fits the shared byte budget. Joint CPU/GPU admission, immutable boundary
proofs, held display ownership and local safe groups remain mandatory. There is
no threshold relaxation, larger memory limit or change to ABI 17 / Worker v12.


### Terrain mutation accounting

ABI 18 defines the former reserved update-state word at offset 60 as the actual
per-call topology change count. The CBDAM `lod_cut::change_count` already counts
splits/coarsenings on retained as well as completed cuts; the adapter exposes it
as `topologyChangeCount`. Worker v13 carries the same state without estimating
work from model revisions or node-count differences. Opposite topology changes
can have zero net node growth, so neither alternative is a valid work counter.

Runtime accumulates these counts while a candidate waits for publication and
passes only the remaining allowance to each background call. Priority/height
preparation that reports zero changes keeps that allowance. A call can continue
when its time/priorities ran out and topology credit remains; after the credit
is spent only priority/camera/data events may advance it. The successor consumes
the already-advanced cut with zero further topology changes. A native exception
has unknown partial work and closes the allowance, as does a capacity refusal;
retry cannot silently expand the blocked candidate. Reset occurs after successful
candidate admission or recovery into a new native context.

This supersedes the preceding one-call lookahead window without increasing its
maximum number of topology mutations. It remains independent of exact CPU/GPU
production credit: topology operations alone do not bound every visibility change,
height update or UV footprint. Shared byte admission and safe boundary groups
remain authoritative for allocating and publishing resources.

### Worker task dispatch

The Worker pump owns a `WorkerTurn` adapter. With MessageChannel support, a
posted message yields to the host between the existing bounded work slices.
It does not use a resolved Promise as a yield: control messages must be able to
enter the queue. Receipt priority, terrain/background alternation, native work
limits and the 4ms measurement slice stay unchanged. Platforms without this
capability use a timer task.

The channel is lazy, reused while the pump is busy, and closes both ports in
the pump's `finally` path, including failure and cancellation. Concurrent waits
share one wakeup; closing a suspended dispatcher settles its pending wait.
An idle Worker owns no dispatch ports or periodic timer. This ownership belongs
to the adapter, not the CBDAM/imagery model or the Web demo.

This removes avoidable inter-slice waiting; it does not reduce the number of
triangles measured, cap every generator operation, or prove fast convergence
for all oblique views. Those remain separate work-volume and admission concerns.

### Local measurement refinement

The Worker tightens only unresolved whole-block derivative bounds. A previous
measurement of the same immutable mesh/view already contains the clipped and
compacted projective regions; these are reused without rescanning their triangles
or compacting them again. Region UV identity identifies the remaining blocks.
Foreign summaries take the full measurement path so reuse cannot omit a block.

The refinement result replaces the loose summaries and retains the existing
projective output objects. SSE uses these regions unchanged; the aggregate error
is their upper bound and center distance remains a conservative ordering hint.
No second persistent triangle cache, geometry copy or extra mesh owner is added.
The epoch holds a prior measurement only until that mesh finishes tightening,
then keeps a null precision marker. View invalidation and cancellation retain the
existing planning/ownership cleanup paths. ABI 18 and Worker v13 are unchanged.

### Coarsening-only publication recovery

A visible-fragment budget limits new splits, but a camera change can expose
already refined topology before bounded coarsening catches up. After a native
boundary/mesh or joint destination refusal, the runtime previously froze every
mutation. An oversized candidate could therefore keep refusing itself forever.

ABI 19 adds a coarsening-only budget mode (offset 32, 40-byte budget). It runs
normal threshold/capacity coarsening and priority continuations under the existing
per-step limits, without admitting splits or discarding their demand. Entering
this mode releases unfinished refinement dependency guards. Completing recovery
does not mark unresolved refinement as converged; ordinary mode resumes it.

The runtime keeps the submitted cut and its owners, advances recovery until its
coarsening/priority work completes, then retries the unchanged production and
boundary contracts only when the model changed. A zero-change result parks;
capacity/input changes can wake it. The pending refinement credit remains closed
through recovery and publication. Worker v14 carries the refused model revision,
and reset/destroy clears recovery state. This fixes one necessary forward-progress
condition, not the general proof that any boundary group fits a mobile budget.

Capacity notifications arriving while a Worker continuation is awaited are
coalesced, so completion explicitly rechecks the ledger availability revision.
This prevents an unchanged recovery result from parking after another owner
already freed the required capacity. A delayed Worker fixture proves the wakeup;
without a model/capacity change, recovery still parks.

The projected-view rebase heuristic belongs to Worker scheduling, so it moved
from the public surface-math module to `adapters/wasm/imagery_view_change.js`.
Shared clip-plane, projection and derivative math lives in `sdk/js/math/projection.js`.
The direct Mini Program dependency graph excludes the Worker scheduling policy.

Final evidence is in `viewer_verify_output/terrain_pressure_20261012/`.
Baseline, real Wasm/Worker contracts, package consumers and 26 planar browser
checks pass with no compiler warnings. Full Web release still fails its heap
plateau check (138/140 checks; second-lap peak is 262,144 bytes higher).
The frozen live flight invokes 19 recovery batches after a boundary refusal,
retains submitted sequence 39 throughout recovery, then completes its endpoint
conditioning in 2.61s after motion. Roam also passes; neither status proves
continuous pixel stability or device frame-rate targets.

Oblique preparation times out at 30.05s without a production refusal or recovery.
The last imagery job is 22.32s old with partition work pending; the ledger is
176,121,755/176,160,768 bytes, including 12,012,000 bytes of retired host/Worker
mesh arrays still held. This is a separate active-work/ownership investigation,
not evidence that coarsening recovery resolves oblique planning. All test-owned
automation is closed; local service 18766 remains running with ABI 19 assets.

### Reusing region errors inside one imagery snapshot

The oblique diagnostic's `partition-budget` label covers the native planning
path too; it is not a CPU attribution. A saved fixed oblique snapshot measured
about 4.3s in JS projection, 2.4s in native planning/input handling and 0.1s in
partition pricing. It contains 104,603 active projective regions. Continuation
already preserves native input, but ancestor nodes repeatedly clipped regions
they entirely contain; child-reference filtering and node measurement also
evaluated the same intersection twice.

`sdk/src/frame/imagery.cpp` now computes each complete region error once in the
controller-owned snapshot. Containing nodes reuse it; intersecting nodes still
run the original local projective evaluator. Children carry the maximum error
already computed while filtering references. The snapshot reuses its existing
scalar bound, without another region vector, cross-view cache or mesh owner.
Private helpers consume this owned snapshot and reuse the node's resource key.
Caller-owned input, target error, budgets, source binding and ABI 19/Worker v14
contracts are unchanged. Each new measurement snapshot recomputes these errors.

The native regression checks node-local errors against direct evaluation for
changing views, projective triangles and depth envelopes, and verifies that the
caller input is intact. Fixed-snapshot old/new Wasm replay returns identical
412 draw tile/error records and identical quality metadata. This preserves that
snapshot's texture-capacity limitation; it does not turn the scene into a
target-quality success. Evidence is in `viewer_verify_output/partition_fit_20261012/`.
Synchronous native initialization, JS measurement/compaction and active-region
memory remain separate work; bounded continuation does not bound the whole call.

Final sequential replay of the same saved mesh/view/options takes 7.15s before
and 5.11s after. Native planning/input handling falls from 2.42s to 0.44s;
`terra_step_imagery` peak falls from 68.84ms to 5.22ms, but initialization still
peaks at 58.67ms. This one offline pair is not browser/device performance proof.
Baseline, 28 native SDK contracts, Wasm reproducibility, package consumers and
26 planar checks pass. The core is 524,284 bytes (four bytes below its limit).
Full Web remains failed at heap plateau: 138/140 recorded checks pass, second-lap
peak grows 262,144 bytes, and subsequent harness sections do not run.

Local ABI 19 assets are deployed on 18766. Flight/roam pass their bounded live
checks with zero sampled blanks/missing coverage; settlement takes 2.38/5.18s.
Oblique preparation still times out at 30.01s. One imagery epoch completes with
145,015 regions in 14.16s, then a newer displayed mesh needs another measurement;
the final job is 6.56s old. The ledger is 176,104,752/176,160,768 bytes with
3,045,900 bytes of retired host mesh arrays still held. Live workloads differ;
these figures do not isolate a performance improvement or prove leak freedom.

A separate offline visibility audit identifies the next investigation. The
renderer uses CW front faces and back-face culling, while surface measurement
clips to the frustum without the same face test. The saved historical oblique
mesh has 491,792 front-facing and 692,977 back-facing triangles after frustum
clipping, with 44 meshes having only back-facing visible triangles. This is a
winding audit, not occlusion analysis or measured CPU savings. Match measurement
visibility to actual rendering, with real-mesh and pixel/coverage regression,
before claiming those unnecessary demands are removed. This increment changes
neither visibility rule. All test-owned traffic/automation is closed; the manual
background service stays running.

### Matching imagery measurement to terrain facing

The portable surface planner now uses the renderer's clockwise front-face
contract. Camera-independent UV blocks retain their determinant sign. Existing
derivative intervals and position boxes bound the projected orientation; proven
back-facing blocks are skipped in preview and measurement. Uncertain blocks
retain conservative visibility, with a homogeneous triangle predicate during
precise measurement. Grazing/degenerate cases are retained within a rounding
margin. This is back-face rejection, not occlusion culling or a new LOD rule.

Shallow blocks still export a compact conservative UV envelope. When tightening,
only surviving faces contribute its error; entirely back-facing output is empty.
Expanding every uncertain shallow block into projective triangles caused the
saved oblique replay to exhaust the 256MiB Wasm heap. That approach was rejected.
The retained envelope can include hidden UV area, but does not underestimate
visible error. Clipped/deep blocks keep the existing local projective regions.
Active measurement storage and synchronous initialization still need bounds.

Regression checks cover perspective/orthographic projection, near-plane clipping,
mirrored views, mixed winding and shallow compaction. Actual native/Wasm terrain
is compared with independent clipped polygon area; the Web harness compares
camera-relative GPU pixels before/after rejection. Synthetic two-sided fixtures
now use the production clockwise topology. Public ABI 19 and Worker v14 are
unchanged. Explicit imports reduce compressed module size without removing SDK
capabilities or changing the 512KiB core limit. Evidence is under
`viewer_verify_output/surface_facing_20261012/`.

On the same saved snapshot and final Wasm, sequential old/new replay takes
5.13/3.46s and produces 104,603/50,953 regions. Projection takes 4.35/2.98s;
native planning/input handling takes 0.45/0.24s. The cut changes from 412 to 381
draws because hidden demand is removed; both still need 134 images and remain
texture-budget-limited. An independent clipped-area reference finds no rejected
front face among 491,790 nondegenerate front-facing triangles. Five real WebGL
projection comparisons preserve 40,903 covered pixels exactly. These bounded
checks are not continuous-pixel or hardware frame-rate acceptance.

Desktop baseline, native SDK, Wasm/packaged contracts, release archives and
26 planar checks pass. The core is 524,219 bytes; ABI 19/Worker v14 are unchanged.
Full Web release still fails heap plateau: 139/141 recorded checks pass, with
131,072 bytes of second-lap peak growth; later sections do not run. Local 18766
serves matching assets. Live flight/roam settle in 3.55/4.48s after motion with
zero sampled blanks/missing coverage. Their software-GL camera-to-submit window
P95 is 339.9/38.7ms, so flight smoothness is not accepted.

Oblique preparation times out at 30.15s. Planning has completed with 50,302
regions, but 35 target textures are not available, three partition cells remain
queued and one is uploading. Texture storage has 164 entries, 140 protected;
19 of 20 transition slots are held, with four groups/16 tiles capacity-blocked.
The ledger is 176,137,043/176,160,768 bytes with 3,260,400 retired bytes. This is
a bounded observation, not proof of permanent deadlock. Complete replacement-group
admission/retirement, active-work budgets and heap plateau remain priorities.
All test-owned automation is closed; the manual service remains running.


### Imagery rebuilding is not publishable demand (ABI 20)

The persistent native imagery controller returns temporary root coverage while
remeasuring its old cut or coarsening it to fit a new capacity. Previously this
was indistinguishable from a usable partial refinement in Worker publication.
The roots could revoke fine requests and trigger unnecessary partition fitting,
including during stationary-camera measurement refinement or terrain publication.

`imagery_cut.rebuilding` now maps to bit 64 in the unchanged 48-byte quality
record. Worker stores its continuation signature and private incomplete plan,
returns pending, and leaves current demand active until this flag clears.
Updating both fields matters: a retained completed cache must not terminate the
new snapshot. Useful partial refinements still publish; completed capacity-limited
coarse cuts remain valid. This is not a whole-view convergence barrier. Worker
v14 is unchanged; loaders and all native/Wasm consumers require ABI 20. Direct
synchronous planning already returns only completed cuts.

Evidence is recorded in `viewer_verify_output/imagery_rebuild_20261012/`.
Native tests cover measured-cut restoration, bounded capacity coarsening, useful
partial refinement, and ascent. Actual Wasm checks flag propagation and cut
identity. Worker checks both navigation modes, completed-cache replacement,
partition suppression, continuation and final admission; the former Worker fails
that regression. This closes one publication contract, not GPU latency, active
measurement memory or industrial navigation acceptance.


The full CMake/desktop baseline, native/Wasm and minified-module checks, package
consumers and 26 planar checks pass without compiler warnings. Explicit renderer
and camera dependency imports retain all features at 523,930/524,288 core bytes;
Wasm is 189,099 bytes. Full Web release remains failed: 139/141 recorded checks
pass, second-lap heap peak grows 262,144 bytes, and later sections do not execute.

ABI 20 assets are deployed locally on 18766. Roam passes its eight-second motion,
eight terrain publications and seven mesh changes, with zero sampled blanks or
missing coverage; settlement is 4.49s and software-GL camera-to-submit window P95
is 41.7ms. Flight preparation times out at 30.12s before motion: textures are
settled at 1.245px, while terrain and GPU/frame work remain pending. Oblique
preparation times out at 30.07s: completed planning has 52,390 regions and 2.83px
capacity-limited error, 49 target images remain unavailable, 33 partition cells
wait (oldest 8.64s), and a draw waits 153.5ms on the GPU. Target missing count
continues decreasing, so this is not evidence of permanent deadlock. The capture
still contains large low-detail areas despite zero missing-texture counters.
These individual live runs do not establish a controlled performance comparison.

All test automation, browsers, profiles and temporary services are closed; the
manual background service remains active with linger. No server-49 deployment
occurred. Joint replacement admission, upload/retirement progress, heap plateau
and P0–P4 acceptance remain open.


### Resource progress while fading or awaiting terrain handoff

Resource coalescing previously required both a submitted candidate sequence and
no active fade. A pending handoff or transition therefore repeatedly put full
terrain draws ahead of bounded uploads needed for that same operation. The prior
oblique trace recorded 172ms draw-wait P95 versus 16ms resource-wait P95. Partition
CPU work already overlaps one in-flight upload; widening that queue is not the
first remedy for this submission ordering.

A presented camera now permits the existing 16ms resource window through fades
and pending handoffs. New camera/model versions, explicit draws, and newly ready
geometry groups keep presentation priority. Ready geometry can release old owners.
At the deadline, drawing takes the next opportunity after the one pending GPU
submission completes; this does not impose a 16ms hard driver/GPU time limit.
Upload, memory and quality budgets are unchanged; ABI 20 and Worker v14 remain.

Deterministic tests cover held candidates, active fades, deadlines, camera and
mesh changes, validation cost, context loss and destruction. An actual WebGL2
fixture tests red-to-blue coarse fading during unrelated resource uploads. Its
controlled display clock preserves expected half-way, deadline and final pixels,
with one live fence and complete teardown. The fixture runs before the main
runtime, uses only generated images, and restores the clock on failure. Evidence
is in `viewer_verify_output/gpu_progress_20261012/`. Single-draw GPU cost, joint
replacement admission, active measurement memory and full P0–P4 remain open.

The complete desktop baseline (unchanged C++ build reused), native/Wasm and
source/minified contracts, packaging, and 26 planar checks pass with no compiler
warnings. The actual WebGL fade check passes. Full release still fails heap
plateau: 140/142 recorded Web checks pass, second-lap peak grows 196,608 bytes,
and later sections do not run. Core size is 523,864/524,288 bytes; Wasm remains
189,099 bytes with ABI 20.

Local service 18766 serves matching final assets. Flight and roam pass bounded
navigation checks: preparation takes 26.31/8.61s and post-motion settlement
2.60/3.45s, with terrain publication and zero sampled blanks/missing coverage.
Flight preparation is terrain-budget limited. Software-GL camera-to-submit P95
is 337.5/74.7ms; neither this nor sampled coverage proves smooth navigation.
Oblique preparation still times out at 30.00s before motion. Its terminal state
now has no partition, upload, GPU or request work and no missing target images:
51,214 measurement regions select 134 textures at 2.883px rather than 1.25px,
with terrain/texture budget limitations. Accounted memory is 176,111,664 of
176,160,768 bytes, including 2,831,400 retired bytes. This terminal failure is
not an unfinished image download. Fixed-snapshot quality/allocation and ownership
analysis is still required; these individual live runs are not a controlled
performance comparison. All test-owned resources are closed, manual service
remains, and no server-49 deployment occurred.

### Owned imagery measurement snapshots

The C adapter now transfers its converted region/hull arrays into the imagery
controller, reserving their validated sizes rather than geometrically growing
them. `imagery_controller::begin/plan` take the snapshot by value: callers that
retain an lvalue get an isolated copy; adapters with owned input move it through
to the controller. Continuation and cancellation retain the same single owner,
and replacing an epoch releases its previous input. C ABI 20 and Worker v14 do
not change; native C++ consumers rebuild with the new header.

An allocation regression transfers 16,384 regions with 196,608 extra bytes for
indices/metadata and zero observed allocations left after completion/cancellation.
The old implementation fails the duplication bound. Caller mutation isolation
and snapshot replacement remain covered. A saved oblique replay (51,156 regions)
produces identical 381 texture/error records and quality metadata with old/new
Wasm, while heap capacity peaks fall from 49,807,360 to 35,454,976 bytes. This is
not a live/device throughput comparison. Initialization still reaches 27.38ms;
active JS measurement, ABI input and other transient ownership are not yet fully
budgeted. Evidence: `viewer_verify_output/heap_ownership_20261012/`.

Separate diagnostics attribute repeated-navigation heap growth to terrain
boundary steps with a still-warming native cache. An isolated allocator probe
finds cache additions late in lap two, then stable corresponding live allocations
in lap three. Equal camera endpoints do not establish equal memory worksets;
these traces establish neither a leak nor release acceptance. The strict heap
plateau gate remains unchanged, and diagnostic-only exports are not distributed.

Full CMake/desktop baseline, 28 native SDK contracts, Wasm parity/reproducibility,
source/minified contracts, distribution consumers and 26 planar checks pass with
zero compiler warnings. Wasm is 188,029 bytes and core size 522,794/524,288 bytes.
Full Web release still fails: 140/142 recorded checks pass; second-lap heap peak
grows 327,680 bytes and later checks do not run. The fixed-snapshot memory saving
does not close this independent gate.

Local service 18766 serves verified final assets, with no allocator probe exports.
Flight/roam preparation takes 27.32/11.32s and settlement 2.36/3.78s, with terrain
publication and zero sampled blanks/missing coverage. Endpoints meet the imagery
target; the flight start is terrain-budget limited. Camera-to-submit P95 under
software GL is 350.5/104.4ms. Oblique preparation fails at 30.01s before motion:
all target images are ready, handoff is presented, and partition/GPU/request
queues are idle, but 50,302 regions and 134 selected textures yield 2.932px rather
than 1.25px. Terrain/texture budgets limit quality; accounted memory is
176,075,888/176,160,768 bytes, including 2,745,600 retired bytes. These live runs
have different worksets and are not controlled speed comparisons. Test-owned
resources are closed, the manual service stays running, and server 49 is unchanged.
Image/GPU residency, retirement ownership, quality allocation and full P0–P4
acceptance remain open.

### Fetch header and body stage ownership (2026-10-14)

The current `EncodedTextureStore` starts Fetch only after its existing request
slot, GPU/UV destinations and shared serial continuation workspace are funded.
Waiting for headers borrows zero payload bytes. A response then joins the
portable `ResourceWaitQueue` and must acquire the full bounded input/assembly
loan before the first stream read. Workspace/global capacity changes wake the
FIFO; a refusal neither polls nor bypasses its head. Other image adapters retain
eager input ownership because their opaque image loader combines I/O and decode.

The body queue adds no network slots or payload allowance. Running reads,
decoded images and GPU uploads keep their existing ownership through actual
receipts. Cancellation removes queued bodies and cancels the unread Response;
retirement releases only unused workspace. The 15s network budget counts headers
and body I/O together, excluding local resource waiting. `waitingBodies` reports
local backpressure. Browser transport buffers and GPU driver memory are outside
the explicit SDK payload ledger; bounded requests are not a process-memory cap.

This supersedes historical entries below that reserve an input envelope before
waiting for Fetch headers. The global and per-stage limits, full-group admission,
image precision and ABI contracts remain unchanged. See `SDK_RELEASE.md` for
current validation and `SDK_PRODUCTIZATION_PLAN.md` for remaining scenario work.

### Browser encoded imagery residency (ABI 20 unchanged)

For fixed-size globe tiles, the browser facade injects
`adapters/browser/encoded_texture_store.js` into the
WebGL texture scheduler. Platform selection stays outside `sdk/js`: the shared
cache owns credit and retirement, the WebGL store owns demand, retry and upload
receipts, and the browser adapter owns bounded response reading, Blob retention
and bitmap decoding. The Mini Program graph excludes this browser module and
keeps its canvas image recovery path. Planar sources retain that policy as well:
a single planar image need not have square tile dimensions. The planar Web
harness now enters through the public browser facade to verify that boundary.
There is one imagery planner and one
request scheduler per renderer; this change introduces no second selection tree.

Previously each 256-square resident image kept 262,144 decoded CPU bytes plus
349,524 mipmapped GPU bytes. Browser residency now retains the actual encoded
Blob plus those GPU bytes, closing the ImageBitmap only after the GPU upload
receipt. Request credit includes bounded input chunks, the assembled encoded
Blob, decoder output and GPU destination before I/O. The encoded body limit is
`max(64 KiB, 2 * tile_size² * 4)`; oversized bodies are cancelled, and decoded
dimensions must match the source descriptor. This bounds SDK-owned payload, not
all browser networking/decoder/driver memory. Capacity uses the largest observed
encoded-plus-GPU resident cost; it remains an estimate, with actual-byte admission
authoritative. Imagery 96 MiB and shared 168 MiB limits are unchanged.

Context recovery retains the displayed cut, admits additional pixel credit, then
decodes at most one retained Blob at a time without a new HTTP request. Uploads
retain their input through completion or cancellation. Source replacement retires
running decoders until they settle; late completion closes the bitmap and releases
only its own generation. Decoder failure enters the existing retry/failure policy.
A smaller budget can block new recovery work, but cannot retroactively refund
owned content. Source changes reset descriptor dimensions and resident estimates.

This borrows the desktop separation of encoded image storage and GPU residency.
It does not claim that desktop patch accessors universally discard decoded images,
or equate desktop GPU cache counters with exact mipmapped memory ownership. The
change reduces recoverability overhead; it does not solve native heap stability,
UV partition cost, terrain capacity, hard driver-call latency or hiking navigation.

Tests cover atomic resident-lease resize, pressure, source generations, decode
failure, bounded body input and bitmap lifetime, on source and compressed modules.
A real WebGL2 PNG fixture validates source-row orientation, GPU pixels and offline
context recovery; the existing geographic SVG replay explicitly keeps its canvas
fixture path. Evidence is recorded in
`viewer_verify_output/encoded_residency_20261012/`.

Final engineering checks pass for the desktop baseline, native/Wasm parity and
reproducibility, source/minified ownership contracts, package consumers and 26
public-entry planar checks, without compiler warnings. C ABI 20/Wasm 188,029
bytes remain unchanged; the core is 523,589/524,288 bytes. Full release records
141/143 passing Web checks and fails the unchanged heap plateau assertion by
327,680 bytes; later checks are not executed. The PNG fixture needs one HTTP
request across context loss, preserves pixel orientation and drops its charge
from 611,668 to 351,237 bytes after upload.

The bounded live run passes roam (15.51s preparation, 5.61s settlement, 1.225px
endpoint, seven terrain publications, zero sampled blank/missing coverage).
Flight and oblique both fail 30s preparation before any motion. Flight still has
terrain requests, retired host ownership and uploads pending. Oblique's planned
cut selects 214 textures at 2.014px, but actual presentation has 32 unready target
images and cannot yet report a final resolved error. Over its last 2.5s, ready
targets rise from 159 to 183: this is evidence of ongoing work, not a deadlock.
These results do not prove faster navigation; saved scene hashes/bundle precede
the planar-only composition guard. Final globe contracts and public planar
checks cover that guard separately. Service 18766 serves final verified assets;
test clients are stopped and server 49 is unchanged. Quality/work admission and
heap stability still prevent P0–P4 acceptance.

### Decode admission follows GPU demand

A bounded 30s oblique diagnosis records 287 draw submissions, 27 with identical
GL commands. Redundant presentation is real but is not the majority of this
trace. The earlier oblique failure also retained 7,864,320 decoded image bytes
behind GPU work. Network completion still decoded all admitted images, even
though the renderer normally uploaded one 256-square image per 512 KiB batch.
Encoded residency alone did not bound the decoded backlog.

`EncodedTextureStore` now publishes only a Blob and its descriptor dimensions
when a request completes. Request credit covers bounded body assembly and the
GPU destination. The renderer's current upload keys decide which encoded image
may obtain pixel credit; one decode/ready slot feeds the existing bounded upload
batch. Successful staging transfers the input hold to the GPU submission, allowing
one next decoder to overlap that submission. Upload rejection keeps the ready slot
occupied. Thus decoded backlog follows the actual upload batch plus one next
image, rather than network concurrency or the entire frontier. The default batch
fits one 256-square mipmapped texture, so steady staging is at most two 256-square
bitmaps (512 KiB), with retired work still explicitly charged until its receipt.
Configured larger batches remain bounded by their own upload byte/object limits;
this is not an unconditional two-image bound for arbitrary configuration.

Each image has one outstanding upload. Repeated resource wakes skip it until its
receipt; otherwise a rejected duplicate attempt could release the original
submission's pixels. Cancelling an accepted upload closes its bitmap and keeps
the Blob for another bounded decode, without closing the next ready image.
An immediate admission rejection keeps that next image's ready slot instead.

The same path restores encoded images after context loss. Leaving a view closes
an unsubmitted prepared bitmap when its key leaves upload demand, retaining the
encoded content for reuse. Source change and destruction keep active decoders and
submitted uploads charged until completion/cancellation; late results cannot own
new-generation content. Invalid dimensions and decode failures enter the existing
retry policy. No extra request queue, imagery tree, polling loop, relaxed quality
threshold or larger cache is introduced. A native browser decoder cannot be
forcibly interrupted; cancelling its demand does not pretend to free its memory.
The 15s request timeout now covers fetching/body reading; it is not a decode-time
guarantee.

Regression evidence is under `viewer_verify_output/presentation_work_20261012/`.
The former implementation fails the download-without-upload-consumer assertion.
Deterministic tests fill eight encoded entries, stall the GPU, and verify that
only its input plus the next image has decoded pixels; they cover offline reuse,
source/descriptor replacement, bad dimensions, cancellation and cleanup. The
real WebGL fixture uses two independently demanded meshes, retains its upload
fence deliberately, and checks bounded overlap, orientation and offline recovery.
Its first draft incorrectly gave the second texture no matching mesh demand;
that fixture failure is preserved separately, not reported as SDK acceptance.

Final source/minified, native/Wasm, desktop baseline and 26 public planar checks
pass without compiler warnings. The real PNG fixture peaks at 524,288 decoded
bytes and restores both images offline, preserving orientation. Full release
still fails (141/143 recorded Web checks): the second repeated-navigation lap
grows Wasm memory by 262,144 bytes, so later harness sections do not execute.

After local deployment, flight/roam pass bounded scene checks with no sampled
blank or missing coverage and 2.83/4.39s post-motion settlement. Initial preparation
still takes 23.15/15.71s; flight initially reports a terrain budget limit. Oblique
fails the unchanged 30s preparation deadline before motion: its 214-image plan
reaches only 2.125px, and available demand images continue rising 171 to 193 over
the last 2.1s. Every scene samples at most 524,288 decoded bytes. The remaining
problem therefore includes quality/capacity allocation and GPU/display progress,
not just decoded backlog. The software-GL runs do not prove a controlled speedup
or industrial frame latency. Service 18766 serves final assets, test automation is
closed, and server 49 is unchanged. P0–P4 remain incomplete.

### Shared immutable inputs in boundary proofs

The C adapter previously sampled and stored every old and target boundary,
including resources with the same immutable ID on both sides. Local topology
changes therefore repeated work for the common part of the cut. A common
resource now supplies one sampled boundary to `surface_replacement_plan::retain`.
Its edges count on both sides of the comparison; output still emits one before
and one after member, in the same dependency group. Retained neighbours are not
removed from the sweep: they can connect changed regions, including across the
longitude seam. Only identical resource IDs qualify; matching patch coordinates
or endpoints do not authorize reuse of a changed height/geometry resource.

The task owns all shared edge storage. One output member still consumes one
bounded step operation, and cancellation destroys the task's pages and input
holds. There is no persistent scratch pool or extra cache. Admission continues
to use the conservative complete before/after bound, so this reduces actual
allocation/work but does not yet reduce reserved boundary credit. C ABI 20 and
Worker v14 are unchanged; native C++ packages include the added method.

Evidence is in `viewer_verify_output/retained_boundary_20261012/`. Mixed retained
and changed inputs preserve complete groups under both planar and seam-aware
comparison. A 256-resource retained fixture reduces observed peak allocation
from 6,995,096 to 3,521,688 bytes and sweep operations from 493,569 to 296,961;
no observed task allocation remains after destruction. The former complete-scan
implementation, given a two-add retain shim only in the test, fails these bounds.
Wasm also forces the retained path through cancellation/restart and checks both
memberships and unchanged published arrays. These workspace savings do not by
themselves prove browser heap plateau, full active-memory accounting, or device
navigation latency.

An offline old/new Wasm replay of the same CBDAM records and fixed camera path
preserves all 58 complete replacement proofs and before/after resource sets.
Native continuation calls fall from 19,383 to 13,004, with heap capacity peaks
25,886,720/24,379,392 bytes. Its single measured CPU run is 1,018.6/585.1ms; this
does not establish a device latency distribution. The first attempt overlapped
the reproducibility build's removal of the Wasm output and failed to read that
artifact; the preserved failure is infrastructure evidence, not a completed
comparison. The recorded replay ran after the build finished.

Full CMake/desktop baseline, native/Wasm and source/minified contracts pass with
no compiler warnings. Full Web remains failed at 141/143 recorded checks: the
second navigation lap grows Wasm memory by 327,680 bytes and blocks later checks.
Earlier allocator diagnostics show new native cache entries appearing during
lap two and corresponding live allocations stabilizing later; those older
diagnostics are not a current-build plateau pass or proof that all growth is
benign. The unchanged strict gate remains open.

Local final-Wasm checks pass flight/roam with zero sampled blank/missing coverage
and 3.21/4.49s post-motion settlement; preparation takes 24.89/17.56s. Flight
starts terrain-budget limited. Software-GL camera-to-submit P95 is 329.4/60.8ms.
Oblique fails 30.02s preparation before motion, with terrain handoff, partition
and image work pending. Its 214-image plan is limited to 1.951px; presentation
has no final resolved error yet. Ready demand images increase 144 to 154 over
the last 1.9s. All scenes keep sampled decoded pixels at or below 512 KiB.
These scene results are not a controlled performance comparison. Local service
18766 serves final assets; test-owned automation is closed and server 49 is
unchanged. Coordinated terrain/imagery work admission, heap stability and P0–P4
acceptance remain open.


### CPU preparation across a pending GPU submission

The renderer previously returned on an unsignalled GPU fence before starting
image decoding or a queued UV partition job. Data arriving during a long draw
therefore waited for that draw even when the CPU preparation slot was free.
Partition preparation already overlapped accepted partition uploads; this change
closes the separate gap before the first task starts during another submission.
It does not remove the one-submission GPU limit or make GL allocation concurrent.

A resource wake now pumps `TextureStore.prepareUploads()` and the existing
partition task lane before checking the fence. Browser encoded residency uses
that hook to admit one demanded decode; its ready image occupies the same slot
until an upload takes ownership. The canvas backend needs no separate decode
hook. Partition pricing/production retains its existing active/ready limit,
geometry holds, generation checks and joint CPU/GPU output reservation. A held
terrain candidate still defers partition preparation. Upload and publication
continue only after the prior GPU receipt; cancellation keeps owned input charged
until its actual completion. No extra timer, queue, target LOD or budget is added.

The desktop reference separates background progress from rendering:
`ratman/ratman/src/vic/cbdam/base/terrain_model.cpp` runs refinement in the model
thread, and `ratman/ratman/src/vic/ratman/decorated_terrain_view.cpp` runs
`async_update()` in its own thread. The SDK borrows that separation of concerns,
while keeping browser-specific bounded slots and explicit GPU receipts; it does
not claim the desktop uses this WebGL submission protocol.

Evidence is under `viewer_verify_output/cpu_gpu_overlap_20261012/`. The previous
renderer fails the blocked-draw partition test. The new test checks preparation
before the draw receipt, no early GPU uploads, one ready partition job, joint
output credit and zero ownership after teardown. Browser PNG checks also hold a
terrain draw while downloads finish, require one decoded image before releasing
the draw, and retain the two-image upload overlap and offline-recovery checks.


Desktop baseline (unchanged main CMake artifacts), native/Wasm parity and
reproducibility, source/minified contracts, package consumers and 26 planar
checks pass without compiler warnings. Full Web release still fails at 141/143:
second-lap Wasm heap capacity grows by 393,216 bytes, preventing later harness
sections from running. The unchanged Wasm is 188,318 bytes; Mini Program core
is 524,203/524,288 bytes, leaving only 85 bytes under its existing cap.

Final local checks pass flight/roam with zero sampled blank/missing coverage,
24.58/14.45s preparation and 3.42/4.73s settlement. Endpoint image errors are
1.090/1.225px; flight starts terrain-budget limited. Software-GL input-to-submit
P95 is 337.3/70.4ms. The trace records 36/105 image decodes and 35/53 partition
jobs starting during draw waits. This verifies actual overlap, not a controlled
navigation speedup or an industrial frame-latency pass.

Oblique fails the unchanged 30s preparation limit at 30.14s, before motion.
Its partition queue/active/upload counts are zero at the final observation, but
images and transitions remain pending; the 214-texture plan is budget-limited
to 2.014px instead of 1.25px. Terrain is also capacity-limited with two coverage
patches, so no final resolved image error is available. Ready demand images
increase 192 to 210 in the last 1.65s, and 31 decodes/6 partition jobs start
during draw waits. All three scenes keep sampled decoded pixels within 512 KiB.
Local service 18766 serves the final assets, test automation is stopped, and
server 49 is unchanged. Quality/capacity allocation, heap stability and the
remaining P0–P4 acceptance work are still open.


### Borrowed C ABI readback and fixed-view capacity evidence

The nullable dispatch in five array getters used a conditional expression whose
empty-vector branch converted the stored lvalue into a temporary vector. Both
the count query and the actual read copied the entire payload before checking
the caller's capacity; even a null count could allocate. `copy_vector` now takes
a nullable pointer to the stored vector, validates first, then copies directly
to caller storage. Requests, patch decisions, index buffers, mesh descriptors
and imagery draws use this path; prepared descriptors use the same helper.
No public layout, pointer lifetime or ABI version changes. In particular this
is a bounded readback fix, not a promise that all C ABI error paths allocate
nothing: the existing last-error string can allocate its small diagnostic.

Evidence is in `viewer_verify_output/workset_budget_20261012/`. With caller
storage and the diagnostic string already allocated, the old index readback
produces six 8,826-byte allocations across sizing/rejection/repeated reads.
The repaired six getter paths allocate no payload, including a 4,096-draw,
131,072-byte imagery output. Tests retain capacity/count/null-input status,
unchanged output on rejection, repeated bytes and an untouched end sentinel.
The first control command used an unsupported CTest --test-dir option and ran
no test; its output is preserved separately. The corrected control actually
fails the allocation assertion and the repaired contract passes.

A separate offline replay fixes the prior deployed oblique measurement snapshot
(input SHA-256 `92281c22ec61a01805965da6b498adc8135cce51c7fa69eeb3d7abaeec39d831`).
With history reset and a nonbinding draw cap, 214/256/320 physical texture slots
produce about 1.921/1.721/1.529px; the planner selects 404 tiles to reach 1.249px.
At RGBA8 plus full mip chains, those 404 tiles alone need 141,207,696 bytes,
about 134.7 MiB, before encoded sources, staging, old coverage and geometry.
This fixed-view result is not a real upload, a device benchmark, or a proposal
to raise the current 96 MiB imagery limit silently. It demonstrates that queue
speed alone cannot satisfy this workload's 1.25px target at the current budget.

The desktop `terrain_model` defaults its image cache to 512 entries.
`texture_manager::bind_texture` allocates missing visible textures without a
capacity admission check; `cleanup` ages unused entries, and its byte estimate
counts the base RGBA level despite `fill_texture` building mipmaps. Those are
not equivalent to the SDK's hard payload limits. Preserve desktop background
progress and cache reuse, but do not copy that accounting or infer that its
visually smooth result proves the SDK's target fits the same memory budget.

A 64px-page occupancy estimate clips supplied triangles to pages and uses region
rectangles where triangles are absent. For that same planned cut it finds
5,510 of 6,464 base pages demanded, including 279 fully demanded tiles. With a
2px border and complete lower mip levels, estimated payload is 137,214,480
bytes, still far above 96 MiB. This estimate does not support selecting simple
partial-tile paging as a sufficient fix; it is not an implemented backend or
a proof of its full allocation cost. This is current geometric demand, not a
proven lower bound for the actually visible pixels: front-face/frustum clipping
does not remove terrain hidden behind other terrain. The next step must compare
that demand with rendered visibility before choosing occlusion-aware demand,
an explicit device/resource policy or a verified lower-byte representation. Repeated small scheduling fixes must not
be presented as solving an infeasible residency target. Heap plateau remains
a separate working-set and lifetime question.


The old/new Wasm fixed-view replay preserves all five complete cuts and quality
reports across 214/256/320/512/1024 texture-slot limits. Full CMake/desktop
baseline, native/Wasm parity and reproducibility, source/minified contracts,
package consumers and 26 planar checks pass without compiler warnings. Wasm
is 187,556 bytes and the core package is 523,441/524,288 bytes. Full Web remains
failed at 141/143 recorded checks: lap-two heap growth is 393,216 bytes, so later
harness sections do not execute. Removing readback copies is not a heap-plateau
pass, and no threshold has been relaxed.

Final local flight/roam checks pass with zero sampled blank/missing coverage,
27.53/21.38s preparation, 2.78/5.77s settlement and 1.090/1.225px endpoint image
errors. Flight begins terrain-budget limited. Software-GL camera-to-submit P95
is 329.5/131.4ms; these live runs are not a controlled speed comparison. Oblique
fails at 30.02s before motion with image, partition and GPU work pending; its
214-image plan reaches 1.948px and two terrain coverage patches remain. Ready
demand images increase 163 to 175 during its last 1.03s. Sampled decoded pixels
remain within 512 KiB in all three scenes. Local 18766 serves final artifacts;
test-owned resources are stopped and server 49 is unchanged. Rendered-visibility
versus geometric demand, capacity policy, heap stability and P0–P4 remain open.

### Fixed-view depth visibility diagnostic and demand boundary

`scripts/build_visibility_replay.js` and `tests/web_sdk/visibility_replay.js`
stage a standalone, offline WebGL2 diagnostic. Neither enters SDK distributions
or the demo runtime. The builder replays the current native imagery planner via
Wasm with detached measurements and reset history, records five capacity cuts,
and uses the largest cut for raster observation. Snapshot and planner inputs
must identify the same view, frame and source draw geometry; mixed captures are
rejected. This tool currently accepts the geographic globe fixture, not arbitrary
datasets or projections.

The snapshot schema `terra.measurement-replay.v1` contains the frozen frame,
draws, viewport budget and view, base64 Uint16 indices, and immutable meshes
`{id, positions, uv}` with base64 Float32 arrays. The paired planner input holds
`state`, noncoverage `draws`, `[resourceId, measurement]` entries and planning
`options` with the source descriptor. Capture both synchronously from one fixed
view; they must not combine measurements from a moving camera with old geometry.
Tokens, URLs and credentials are not needed in the descriptor and must be omitted.
Compressed projection-region coefficients are density bounds, sometimes synthetic;
they cannot reconstruct the rendered terrain depth. The actual positions and UVs
are therefore required.

The raster uses the production relative-camera matrix, CW front faces, backface
culling, perspective-interpolated UV cell clipping, LEQUAL depth, and full physical
viewport without MSAA. An RGB tile-ID pass counts pixels. Subsequent conservative
sample queries with and without depth distinguish occluded cells from cells with
no raster samples. Queries are read only after a bounded asynchronous fence;
all queries, buffers, shaders, programs and the context are released in `finally`.
This deliberately excludes actual images, coarse stencil coverage, production
partition rounding and camera motion. It is diagnostic evidence, not a runtime
culling certificate or a device performance benchmark. Lack of a pixel is not
proof of absence at a different sampling pattern or after a view/model change.

Build from a capture, then use the existing bounded browser runner against a
temporary local static server. First open `index.html?control=1`, then `index.html`.
Each writes a terminal `data-terra-status` and a `visibility-evidence` JSON element.
The synthetic control requires one occluded quad, one offscreen quad, one
backfacing quad and a visible UV child covering approximately one quarter of its
source quad. It checks identities as well as totals. Close both browser instances
and the temporary server after extracting evidence; keep the manual 18766 service.

```bash
node scripts/build_visibility_replay.js \
  viewer_verify_output/occlusion_demand_20261012/measurement-snapshot.json \
  viewer_verify_output/occlusion_demand_20261012/planner-input-oblique.json \
  viewer_verify_output/occlusion_demand_20261012/staged
```

The new capture fixes 116.5623°E, 40.74863°N, range 9567m, tilt 76.3°, heading
14.5° at 1280×879. Snapshot SHA-256 is
`1ca0a03436a913880937fecfe670f032c25a1c0cd25705208ebbdcdcd06d708f`;
Wasm SHA-256 remains `a9184a6bd709d1ee6a2fdb5125dac84e351bbe93a59ac3be64e9bb3a919969ec`.
The planner requires 403 physical textures / 664 draws for 1.248501px. Of those,
387 have projected samples, 270 survive depth, 117 are entirely occluded and 16
have no projected samples. ID pixels and conservative depth queries both identify
270 tiles, covering 1,044,776 pixels. At 256² RGBA8 with full mip chains the
planned payload is 140,858,172 bytes; the depth-visible subset is 94,371,480 bytes,
about 90 MiB. That subset is still larger than the 256-entry limit and leaves
only about 6 MiB of the 96 MiB imagery limit for all other image owners. The
current target capacity also reserves entries for root coverage and transitions.

Occlusion-aware demand has material potential here, but cannot alone be declared
the fix. The 270-tile set uses the existing geometric cut; measuring only visible
portions may change selection. It is neither a minimum required set nor a proof
that a new cut and its transition fit. Priority/visibility, ideal/feasible quality,
group admission and actual presentation must have separate versioned contracts.
The next implementation must invalidate stale visibility, retain coarse coverage,
recompute local error where needed, and price the union of old/new ownership before
publishing. A fixed transition fraction is not a proof of forward progress. See
the current decision section in `SDK_PRODUCTIZATION_PLAN.md` for module boundaries
and exit conditions; do not simply copy the offline per-tile query passes into RAF.

Both synthetic control and final replay pass. The first standalone runner attempt
used the injected-driver status channel for a self-starting page and timed out;
its DOM/log are preserved as `initial-status-channel-failure.*`. The corrected
page publishes both supported terminal channels, and the final runner exits
successfully. The live capture itself still fails oblique preparation at the
unchanged deadline; successful offline diagnosis is not a navigation pass.
All test browsers, profiles, containers and temporary traffic are closed; the
manual service remains active. This increment changes only diagnostic tooling
and architecture documentation, so SDK/service deployment is not applicable.
The CMake build, 16 CTests and complete desktop baseline pass without compiler
warnings. Final generator output matches the tested replay; a mismatched-view
input is rejected before staging. No SDK runtime or distribution inputs changed.
The prior 141/143 full-Web failure and heap-plateau issue remain open.

### Conservative scene visibility in browser imagery demand

The browser entry now injects `adapters/webgl/terrain_visibility.js`; portable
projection bounds and evidence validation live in `sdk/js/terrain/visibility_bounds.js`
and `visibility_evidence.js`. The observer is excluded from the Mini Program
dependency graph. Worker protocol v15 carries `terra.terrain-visibility.v1` evidence;
ABI 20 and the dataset/imagery models are unchanged. WebGL1 or direct runtimes
without the observer keep conservative geometric demand through the same planner.

An observation starts only for a camera-current imagery plan limited by texture
capacity. It issues at most eight WebGL2 conservative sample queries per rendered
frame, each containing at most sixteen block rectangles. It borrows the existing
renderer completion boundary and has no private fence, timer, RAF, framebuffer
or terrain copy. Queries are checked for availability after that boundary, with
a bounded receipt deadline. Pause emits no background traffic; view replacement,
context loss, destruction and errors release query ownership. Empty all-visible
evidence does not restart imagery planning. Driver-private query/program storage
is bounded by object count; this is not a measurement of driver memory bytes.

Querying raw terrain triangles against their own UV partitions is unsafe because
of independent interpolation and rounding. The observer instead projects complete
block AABBs with the actual relative Float32 matrix, bounds rounding error, expands
screen edges by a pixel and uses the nearest conservative depth. Near-plane/eye
intersections, incomplete bounds and unsupported multiple instances of one resource
remain unknown. Boxes can be far too conservative on folded terrain; unknown is
not an instruction to coarsen. Queries run after fine terrain and before coarse
stencil coverage or overlays, with color/depth writes disabled and GL state restored.

An evidence epoch binds the camera, physical viewport, full immutable mesh members
(including origin/index spans and Worker generation) and the actually submitted
occluder/UV footprint. `visibility_coverage.js` normalizes dyadic UV cells over
the immutable convex UV hull: complete child coverage equals its parent, while
a missing covered child remains different. Ordinary image subdivision therefore
does not create an invalidate/replan feedback loop. Unsupported hulls/cells use
exact footprint comparison and can invalidate conservatively. Even unchanged
native mesh IDs cannot preserve evidence after that footprint changes.
Invalidated evidence triggers fresh planning; the
same frame's quality cannot report a resolved error based on the old proof.
Duplicate resource instances are not supported by this first per-resource feedback
contract and produce unknown visibility rather than incorrectly hiding both.

Terrain geometry is still drawn with available ancestor imagery. Only current
imagery demand and texel-error accounting consume the hidden set; losing an
occluder therefore cannot punch a geometry hole. Worker validation overlays an
invisible measurement for that planning call, leaving reusable projection values
and history untouched. Missing/invalid evidence restores the ordinary demand.
The renderer accepts omitted imagery rows only for current confirmed hidden IDs,
and keeps explicit root-image placeholders for their terrain. The generalized
internal planning callback also handles capacity changes; no old callback alias
or old Worker protocol is retained.

Evidence under `viewer_verify_output/visibility_contract_20261012/` distinguishes
the ideal raster set from this conservative backend. Of 374 noncoverage terrain
meshes, an offline original-geometry raster finds 170 with visible depth samples.
Replanning those meshes needs 283 textures for 1.240px. The conservative block
observer excludes only 53 meshes, none in that visible oracle set; native replay
then needs 392 textures for 1.249px, versus 403 without feedback. At 214 slots it
reaches 1.839px rather than 1.921px. The original sweep uses 48 bounded batches
against a frozen depth buffer; its 235.5ms offline elapsed time does not include
48 production terrain redraws and is not a navigation speedup claim. It still
does not make the fixed 96 MiB / 256-entry policy feasible at the target quality.

Contracts cover complete block bounds, Float32 projection at earth-scale origins,
near-plane uncertainty, changed neighbors/camera/viewport, duplicate instances,
and raw measurement preservation. Real WebGL2 checks enforce eight live queries,
unchanged color pixels, restored depth/stencil state, one completed publication,
equivalent parent/child coverage, missing submitted coverage and query-owner cancellation. Renderer integration
checks that hidden imagery never removes terrain draws and that observations
precede coarse coverage. Remaining work includes finer visible-region demand,
actual old/new handoff admission, heap stability and the full application gates.

Final validation and limits for this increment:

- CMake/16 CTests and the complete desktop baseline pass without compiler
  warnings. Source and compressed-package renderer/Worker contracts, real-Wasm
  Worker transfer, dependency boundaries and both offline WebGL checks pass.
  Package reproducibility, extracted native consumers, product site and planar
  checks also pass. The core is 524,156/524,288 bytes; the 132-byte margin is
  unchanged by the browser-only coverage normalizer. Wasm remains 187,556 bytes.
- The final full-Web run is **142/144**, not a release-gate pass. Only
  `replay_memory_plateau` and its dependent `harness_complete` fail; second-lap
  maximum Wasm heap is 327,680 bytes above the first lap (320 KiB).
  `web-final/report.json` preserves all samples and the successful visibility
  contract, including equivalent image subdivision.
- Local service 18766 serves the rebuilt browser and Worker v15 together;
  bounded fetched hashes match the staged artifacts. No application deployment
  was made to server 49. Live flight and roam complete with zero blank/missing
  samples and continuing terrain publications. Their preparation/settlement
  durations are 23.37s/3.61s and 15.68s/5.66s respectively. They produce no
  completed hidden-set feedback; they do not demonstrate a visibility speedup.
- Oblique preparation still fails the unchanged 30s deadline. Stable observation
  begins around 22s; changes in submitted coverage restart the sweep, which is
  only at mesh 144/374 at the deadline. No completed evidence is accepted by the
  Worker in that run. Desired error remains 2.014px at 214 target slots, with
  terrain and texture capacity limitations. The camera increment in the final
  failed state is scenario restoration, not evidence of a moving preparation
  camera. See `after/oblique/group-trace.json` and `navigation-failure.json`.

This closes a conservative feedback **contract**, not the industrial oblique
requirement. Whole-scene completion is still too expensive and too dependent on
coverage stability. Follow-up work must establish monotone coverage dependencies
and useful partial publication, then local visible-region demand and feasible
handoff admission. It must preserve invalidation when occluders disappear and
must not count coarse stencil roots as fine-terrain occluders. Do not solve these
failures by lengthening the deadline or weakening quality/capacity gates.
All bounded test browsers, profiles, containers and temporary servers are closed;
the user-requested background service stays running.

### Incremental visibility publication and monotone coverage

The first production observer required an entire scene sweep before publishing
any hidden demand. Its exact coverage comparison also restarted a sweep when
immutable occluders only gained UV coverage. Both delayed useful evidence in the
30s oblique preparation trace. `visibility_coverage.js` now returns canonical
coverage trees and tests containment: retaining or expanding the required
occluder footprint preserves a proof; losing any required footprint revokes it.
Unsupported UV cells retain exact comparison. Confirmed hidden meshes cannot
be nearest visible occluders and are excluded from these dependencies.

The observer publishes the first completed nonempty query batch. It can continue
observing while the Worker consumes that snapshot, but accumulates subsequent
results until the current plan reports both the matching `visibilityRevision`
and completed planning. Collection and publication have separate hidden sets;
unpublished IDs never alter rendered quality or outgoing demand. A shared
dependency footprint covers accumulated proof and newly issued queries, avoiding
one scene-footprint copy per query. Adding coverage cannot expose a previously
hidden surface; new query batches extend the required footprint to include any
added occluders they may use. Actual loss revokes partial as well as complete
evidence before query results are consumed. Query errors after publication also
revoke it, release pending owners and disable that failed epoch.

Worker v16 / `terra.terrain-visibility.v2` make the positive revision receipt
explicit and reject old or invalid contracts; ABI 20/Wasm are unchanged. This
does not introduce another scheduler, timer, GPU fence or topology model. The
desktop `terrain_model_thread` likewise separates persistent refinement from
batched cut publication, although it does not implement this depth-feedback
algorithm. Here the publication boundary follows actual Worker completion, not
a fixed number of CPU frames or a second time threshold.

The real WebGL fixture publishes its first result at mesh 16/25, continues
collecting without rebasing an unacknowledged Worker snapshot, then publishes the
accumulated result after acknowledgement. It also covers expansion during a
pending batch, equivalent subdivision, footprint loss, query failure after
publication, and cancellation. The fixed offline scene still excludes the same
53 meshes after 48 bounded batches; neither its final precision nor capacity
requirements change merely because the evidence arrives earlier.

The first live partial-publication run exposed a second dependency error:
`TerrainWorkerHost` cancelled its entire imagery job on every visibility change,
discarding suspended projection work and exact-refinement progress. In the
oblique trace, evidence revisions 10–14 appeared but never received matching
completed plans; repeated previews also changed submitted coverage and revoked
the proof again. That failed run is retained in
`visibility_progress_20261012/before-rebase-fix/`.

Visibility now updates only the retained job's demand input. The native demand
and partition-admission signatures still change, while the frozen camera's
measurement iterator, exact set and precise-region progress survive publication
and revocation. Evidence for a different mesh/view is rejected by the existing
validator; it cannot hide a region in an older retained projection epoch. Source
replacement and major camera changes still cancel through the original rules.
The regression contract injects both publication and withdrawal into a suspended
job and checks that its progress and ownership survive until explicit teardown.
Reinstating the previous cancellation condition fails that contract.

The complete transport boundary also distinguishes an obsolete response from a
paused task. Runtime supplies the old and current options when cancelling an
obsolete stream. The browser client requests a retained rebase only when they
match after excluding visibility and partition-admission revision. The Worker
then ends that RPC while keeping projection ownership for the next compatible
request. An ordinary cancellation (including pause and progress-handler failure)
still clears planning. Pause additionally queues an all-stream cancellation at a
task boundary, so retained work between two RPCs is released even when no active
request remains. Tests run through the actual client/Worker dispatcher, checking
that one suspended iterator survives a visibility rebase, then closes on active
or idle pause with no dispatcher ports left open. This closes the second
cancellation path found in `before-stream-fix/`; direct host tests alone did not
cover the streamed response cancellation used by the browser.

Final evidence is under `viewer_verify_output/visibility_progress_20261012/`.
CMake, 16 CTests and the complete desktop baseline pass without compiler warnings.
Source and compressed-package visibility, Worker, renderer and runtime contracts
pass; the standalone client recovery and real-Wasm Worker contracts also pass.
The final real WebGL contract covers partial publication, monotone coverage,
Worker backpressure, query failure and observer receipt generations. Package
reproducibility/native consumers, site and planar 26/26 pass. The core is
524,169/524,288 bytes (119 bytes remaining); Wasm and its hash are unchanged.
The final full-Web gate is **142/144**, still failing `replay_memory_plateau`
and `harness_complete`, with 262,144 bytes (256 KiB) second-lap heap growth.

The local 18766 service has matching browser/Worker v16 hashes. Final live flight
and roam pass with zero blank/missing samples; preparation/settlement are
25.46s/3.81s and 17.04s/4.82s. These are not controlled performance comparisons.
An earlier flight attempt in `before-stream-fix/` failed the preparation deadline
without any published visibility feedback and includes a 15s terrain request;
its failure remains evidence of unstable preparation, not a proven attribution
to either this change or the upstream alone.

Final oblique still fails at the original 30s deadline. At 26.52s, revision 13
is accepted by the Worker with eight hidden meshes while only 24/374 have been
scanned: useful partial feedback no longer requires a whole-scene completion.
Coverage changes still revoke evidence, however. At the deadline the plan has
213 textures, about 2.125px error and pending partition admission, with terrain
capacity also limiting convergence. The final screenshot has terrain and imagery
but retains visibly uneven detail; it is not a continuity or industrial-quality
pass. The restored camera state in the failure report is not the rendered test
pose; use the pre-restore planner input and samples for comparisons.

Remaining visibility work must distinguish changes outside the relevant projected
footprint from loss of an actual occluder, and avoid unnecessary global revocation
through minimal valid dependencies. That requires a conservative proof, not
ignoring all coverage changes. Local visible-region demand, feasible texture and
terrain handoff, heap stability, weak-network and pixel-continuity acceptance
remain open. All test-owned clients, containers and temporary servers are closed;
the manual service remains running. No deployment was made to server 49.

## Screen-relevant visibility dependencies (2026-10-12)

The saved live diagnostic `visibility_dependencies_20261012/scope.json` records
14 coverage losses at one camera version (39) and one model sequence (40).
The first changes a whole immutable mesh into its lower-left UV quarter. Its
12 complete triangle blocks prove that every removed portion is outside the
physical viewport. Treating this as loss of a screen occluder unnecessarily
restarted the sweep. The other recorded losses are not automatically classified
as false invalidations by this one counterexample.

`sdk/js/terrain/visibility_coverage.js` now traverses canonical missing cells
and accepts an optional irrelevant-region proof. Raw/unknown coverage still
requires exact equality or complete replacement coverage. The browser-owned
`adapters/webgl/visibility_dependencies.js` supplies that proof from immutable
whole-triangle UV bounds and the same expanded Float32 projection bounds used
by occlusion queries. Only a cell that intersects no potentially onscreen block
is irrelevant; a centroid test or unexpanded rectangle cannot establish this.
Missing/invalid bounds, incomplete blocks, eye/near-plane intersections and
exhausted work allowance remain unknown and revoke evidence as before.

The helper belongs to one observer call and projects at most 128 blocks, in
addition to the existing query batch's at most 128 blocks/eight GPU queries.
Multiple missing cells reuse that call's result. It retains no extra terrain
copy or cross-frame cache and creates no GPU queries, fences or timers. Camera,
viewport and immutable scene guards are unchanged. This is conservative scope
reduction, not reuse of stale depth after an actual occluder disappears, and it
does not exclude extra terrain from imagery demand on its own.

The committed fixture keeps only the captured block summaries, camera and UV
coverage. It needs no upstream data; the previous implementation fails it.
Source/compressed contracts cover visible loss, unknown/raw cells, near-plane
and pixel margins, missing metadata, and the CPU allowance. The real WebGL test
preserves both the evidence revision and pixels after offscreen loss, then
revokes the evidence when onscreen coverage is removed. Desktop baseline and
16 CTests pass with no compiler warnings, as do package/native consumers, site
and planar 26/26. ABI 20, Worker v16 and the Wasm binary are unchanged. Mini
Program core size remains 524,169/524,288 bytes; the browser helper is excluded
from its dependency graph.

Final evidence is under `viewer_verify_output/visibility_scope_20261012/`.
The full Web gate is still **142/144**: `replay_memory_plateau` and the dependent
completion assertion fail. Second-lap heap growth is 458,752 bytes (448 KiB);
this change does not establish a heap plateau or an overall memory improvement.
Local flight and roam pass with zero sampled blank/missing frames, with
preparation/settlement of 27.82s/3.10s and 15.88s/4.18s. Live network, retained
caches and incomplete pixel sampling prevent controlled speed/continuity claims.

Oblique preparation still fails at 30.03s. Its final pre-restore plan needs 214
textures at 2.014px; the mesh handoff has waited about 8.1s for partitions and
42 cells remain queued. There are 57 recorded terrain HTTP errors, with no
accepted visibility evidence before the deadline. Their causal contribution
has not been isolated. Mixed display/candidate ownership prevents this run
from proving that a stable full-scene sweep no longer restarts. The screenshot
still has a large coarse foreground and uneven detail; neither imagery quality
nor hiking support has passed. Keep the original error target and deadlines.

Next work must close the terrain/UV handoff prerequisite and local visible
imagery demand with actual transition costs; scope reduction alone cannot fit
an infeasible cut into the cache. Heap stability, weak-network handling, pixel
continuity and independent walking-height requests remain open. The local
18766 service serves verified matching artifacts; no server-49 deployment was
performed and all test-owned browsers, containers and temporary servers are
closed. P0–P4 remain incomplete.

## Explicit UV partition demand ownership (2026-10-12)

Keeping an immutable mesh alive is not evidence that all its queued UV cells
are still wanted. Previously, visible requests survived imagery-plan changes
until the mesh left the pinned set; only one coarsening path explicitly removed
superseded cells. A deterministic same-mesh demand replacement now rejects
that implementation. This is a request-lifecycle bug within the broader
terrain/imagery publication architecture, not a change to CBDAM or the pyramid.

`PartitionPublication` now retains the union of display-preparation cells and
candidate-handoff cells. Rebuilding one set preserves the other. The existing
`MeshOutputPlan.protects()` supplies a third owner for an admitted immutable
footprint, including cells whose pending credit has already moved to a producer.
The renderer prunes after a complete preparation pass, and synchronizes demand
on camera/coarsening changes through the same presentation selector. Empty
queues with no active or ready job skip that extra selection work.

Queued unowned cells are removed; an active or ready batch is discarded only
when none of its cells remain wanted. Active cancellation retires its charge
until the producer actually settles. Ready, not-yet-submitted output releases
its CPU/GPU reservations. Resident display buffers and submitted GPU batches
retain their existing receipt lifetime. Partial batches may still finish
unneeded cells to avoid restarting useful work; this is not instantaneous
per-cell cancellation or a bound on presentation-selection CPU time.

The regression also covers handoff survival across display changes, consumed
mesh credit, cancellation followed by re-demand and late completion, unrelated
pending cells, cached buffers and a zero-charge destroyed ledger. The desktop
reference remains persistent background refinement followed by publication of
a usable cut. The browser additionally needs explicit asynchronous demand and
receipt ownership; desktop terrain-coupled texture levels do not supply this
UV-output cancellation contract.

The preceding diagnostic `partition_flow_20261012/` recorded multi-second queue
waits, but its 508 cells unmatched against the most recently observed draw sets
are not all proven obsolete: preparation can replace that observed set with a
fallback. The deterministic regression establishes the lifecycle defect; live
navigation must separately establish its performance contribution. Evidence for
this increment is under `viewer_verify_output/partition_demand_20261012/`.

Final source/compressed contracts, CMake 16 CTests, desktop baseline,
native/Wasm parity and reproducibility, package consumers, site and planar
26/26 pass without compiler warnings. Core size is 524,276/524,288 bytes;
ABI 20, Worker v16 and the 187,556-byte Wasm are unchanged. Full Web remains
142/144: lap-two Wasm heap grows 327,680 bytes, failing the plateau check and
dependent completion assertion. This is not a complete release pass.

Local roam passes with 15.68s preparation, 4.60s settlement, 1.225px endpoint
error and zero sampled blank/missing coverage. Flight fails preparation at
30.22s before motion: its 150-texture plan measures 1.228px, but 38 partition
cells and a 2.84s mesh handoff remain. Imagery requests are idle with all target
textures resident; no terrain or imagery HTTP error was recorded in that run.
Queue-wait P95 is 1.58s versus partition-task P95 32.5ms and software-GL draw
receipt P95 288.5ms. These mixed phase statistics do not isolate the cause of
the missed deadline, but show why downloading more tiles is not its solution.

Oblique still fails preparation at 30.01s. The final terrain cut is presented,
16 partition cells remain and eight hidden-mesh results have been accepted
before a full sweep completes. The 214-texture plan measures 1.951px, while
25 blocked texture groups need 84 cells and 54 terrain HTTP errors are recorded.
The screenshot retains a broad coarse foreground and uneven detail. This is
neither a visual-quality pass nor proof of a controlled speedup; the live scene
and software-GL workload differ between runs. Failed preparation has no motion
samples, so its zero counters must not be reported as navigation coverage passes.
All three scenes keep sampled decoded pixels within 512 KiB.

Next work must separate useful partition production from unchanged-scene draw
submissions, prove complete transition admission and local visible demand, and
close heap stability. Keep the existing deadlines, quality and capacity limits.
Final matching bundles are deployed to the local 18766 background service;
test-owned clients and temporary services are stopped. Server 49 is unchanged.
Full industrial navigation and P0–P4 remain incomplete.

## Display preparation and actual drawing (2026-10-12)

The prior group-readiness barrier still allowed `setImageryPlan()` and image
availability to invalidate an unchanged display. A bounded diagnostic against
commit `8c71c60` compared consecutive complete GL command streams, including
state, uniform, binding, draw and query calls with exact numeric values and
weak object identities. Of 293 draws, 52 repeated the preceding stream; 36 of
those occurred while partition work was queued, active or ready. Ninety draws
shared a rendered-surface footprint, but that weaker measure alone does not
prove equality. Instrumentation adds overhead, and the flight preparation still
failed at the unchanged 30s deadline; these counts are not a measured speedup.

Display preparation now resolves the local terrain cut, usable UV partitions,
current/previous imagery bindings and blend values before deciding whether to
issue GPU drawing. Resource readiness and ownership may advance without changing
the picture. `SurfaceCommands` compares visible command inputs against the last
successful display: projection, camera, viewport, immutable buffer/texture
identities, index ranges, origins, UV transforms, blend values, coverage state,
materials and effect resources. There is no hash or tile-count equivalence
shortcut. Resources are immutable after publication in the SDK pipeline;
external GL mutations require explicit forced drawing.

At the exact blend endpoints, comparison retains only the contributing sampler:
alpha 0 uses the old image and alpha 1 uses the new image. Every intermediate
alpha still compares both textures and transforms; there is no tolerance or
approximate color match. The new binding's diagnostic state remains an input
even at alpha 0, since the shader's grid colors use it independently of image
weight. This affects drawing equality only, not the presentation pair's resource
holds, transition clock, geometry/UV coverage or forced-draw behavior.

Only the compact Float64 input snapshot persists. WebGL identities live in a
WeakMap, not in strong retained mesh/image references. The payload is charged to
the shared ledger as `display-commands`, admits only into already free capacity,
and is reclaimable before real assets need that space. Allocation or admission
failure disables this optimization and drawing continues. WeakMap/runtime and
temporary command-object overhead are not a bound on process memory. Comparison
still performs synchronous CPU work and is not a hard per-frame time guarantee.

Automatic equivalent preparation issues no clear, draw or draw-only fence and
returns no submitted frame to `FrameCoordinator`; it does not inflate FPS or
input-to-submit samples. It still updates usable representation/quality receipts
and resource protection. Changed camera/material/geometry/image/blend inputs,
explicit `render()`, resize (including same-size buffer resets), context recovery
and reclaimed evidence cause drawing. Pause, context loss, failed GPU completion
and destruction invalidate the snapshot. Necessary visibility query passes and
the cleanup pass after revoked/failed visibility bypass equality. The existing
single in-flight GPU submission and upload budgets are unchanged.

The program, effect and diagnostics extractions remove duplicated interface
bindings and keep responsibilities inspectable. They do not introduce another
scheduler or alter shaders, CBDAM, image selection, capacity, quality thresholds,
timeouts, ABI 20 or Worker v16. Terrain/UV scheduling and full presentation
ownership still need the further separation described in the product plan.

Contracts reject the old renderer's redundant submission and cover camera and
material changes, forced drawing, resize, cache reclamation, visibility work,
failed fences and context restoration. Independent snapshot tests cover changed
GPU object identities, geometry/index/UV/blend inputs and exact lease bytes;
an optional snapshot cannot evict a real asset. Real WebGL1 and WebGL2 fixtures
each issue one initial draw and zero draws for five equivalent plans, retain
identical pixels, and repaint on uniform changes and explicit requests. Fixture
pixels are retained for comparison only; the normal canvas remains discardable.

Default-framebuffer readback now forces an actual draw through the runtime's
existing owner slot. An equivalent preparation result cannot satisfy readback,
and no competing RAF is introduced. The unused-partition pixel assertion still
requires exactly one explicit draw and identical pixels. The browser memory
reconciliation independently includes the actual command-array byte length,
not just the ledger owner's reported total.

Evidence is under `viewer_verify_output/scene_publication_20261012/`. The initial
Web runs caught the old readback assumption and a missing new-owner term in the
memory assertion; both failures remain recorded. The final `web-reviewed`
run passes 143/145 checks in 30.742s, including the new pixel checks, but still
fails the strict heap plateau: first-lap peak 29,163,520 bytes, second-lap peak
29,491,200 bytes (+320 KiB). The dependent completion assertion fails and later
checks do not run. This remains a failed complete Web release gate.

Source/compressed contracts, real Wasm/Worker, CMake/desktop baseline and the
native/Wasm build gates pass without compiler warnings. The final core package
is 524,244/524,288 bytes (44 bytes remaining); Wasm is unchanged at 187,556 bytes.
Package size has not been relaxed. This near-zero margin is a productization
constraint requiring capability/dependency separation, not permission to hide
code or weaken size checks. Local deployment/navigation evidence follows below.

Package reproducibility/native consumers, product site and planar 26/26 pass.
The deployed local browser bundle is 615,940 bytes, SHA-256
`8c686b66f64c3f2257f626f8716b1bcce38a3adf542d4f59f1cb3f238cbeee51`;
Worker is unchanged at 226,157 bytes, SHA-256
`6b3d9d8da3469494ef347e117e4565127370213bff66f2c846da7f2611516538`.
Wasm SHA-256 remains
`a9184a6bd709d1ee6a2fdb5125dac84e351bbe93a59ac3be64e9bb3a919969ec`.

The bounded deployed checks preserve the original 30s preparation deadline:

- Roam passes with 16.07s preparation, 4.23s settlement, 1.225px endpoint error,
  ten terrain publications and no sampled blank/missing coverage. This is not
  a full pixel-continuity or real-hardware performance pass.
- Flight fails preparation at 30.20s without motion samples. All target images
  are resident and the plan measures 1.228px, but sequence 33 still awaits its
  UV handoff: four cells queued, one output uploading, 8.55s oldest wait. The
  final samples progress by one or two cells per roughly 300ms draw completion;
  no HTTP error is observed. Removing identical draws does not eliminate the
  cost of changed partial outputs or close this handoff dependency.
- Oblique fails preparation at 30.08s. Its terrain cut is presented, but the
  214-texture plan measures 1.921px and remains terrain/texture capacity limited.
  Thirty-seven hidden-mesh results are accepted with only 56/374 meshes scanned;
  partition work and GPU completion remain active. Fifty-four terrain HTTP
  errors are recorded. Earlier partial feedback is not a quality pass.

All three scenes keep sampled decoded pixels within 512 KiB. Live worksets and
network are not fixed, so these runs establish no controlled end-to-end speedup.
Zero motion counters for failed preparation must not be reported as coverage
success. Test-owned automation, profiles, containers and temporary services are
closed; the local 18766 user service remains active with linger enabled. Server
49 is unchanged. Complete transition feasibility, local visible UV demand, heap
stability, independent walking-height queries, weak-network and hardware/pixel
continuity acceptance remain open. P0–P4 are not complete.

## Model publication and bounded display cadence (2026-10-12)

A bounded preparation trace against `dd4aee0` captured 328 display preparation
passes and 260 actual draws. Twenty-four draws changed neither global display
inputs nor per-draw resources, UVs or bindings; only the camera-version metadata
changed. Fourteen occurred during partition preparation. Other local-group
draws did change geometry and cannot be classified as redundant. The trace
failed the original 30s flight preparation deadline and is diagnostic evidence,
not a performance comparison. Files are under
`viewer_verify_output/display_handoff_20261012/`.

Two existing boundaries now agree with display ownership. A same-view model
publication does not advance the camera epoch: exact projection and eye-position
changes do. Model identity still invalidates model-bound visibility; immutable
resource changes still invalidate the actual command snapshot. Explicit camera
updates and viewport resets retain their existing invalidation semantics.
Equivalent displayed resources can acknowledge a new model sequence without
another GPU draw, but a partial cut cannot acknowledge the whole candidate.

Ready geometry groups now obey the same existing 16ms resource merge window as
image groups. They no longer bypass it just because a local replacement became
usable. The deadline does not extend on each arrival; real camera input and
explicit drawing retain priority. If no upload can be submitted, the ready
display is drawn immediately, allowing old display owners to retire rather than
waiting for capacity that only their retirement can free. The single in-flight
GPU batch, upload limits, boundary proofs and admission limits are unchanged.
The interval bounds coalescing decisions, not physical GPU completion time.

The new deterministic contract fails on `dd4aee0` at the model/camera boundary.
It covers independent local groups, one merged final draw, deadline-triggered
partial publication, urgent camera input and a blocked upload lane. It verifies
exact display resource IDs, full-candidate receipts, fence cleanup and zero
retained ledger bytes. The real WebGL1/2 fixture also checks equivalent model
publication, unchanged pixels and a new display receipt without a GPU draw.
These changes do not complete transition feasibility or extract all presentation
ownership from the renderer; no quality, capacity or test deadline is relaxed.

Source/compressed contracts, real Wasm/Worker, CMake/desktop baseline and native/
Wasm reproducibility pass without compiler warnings. Core size is
524,234/524,288 bytes (54 bytes remaining); Wasm remains 187,556 bytes with the
same ABI 20 and hash as the preceding increment. The complete Web gate passes
143/145 in 29.524s, including the extended WebGL1/2 pixel/receipt contract. It
still fails the strict heap plateau: first-lap peak 29,229,056 bytes, second-lap
peak 29,622,272 bytes (+384 KiB), followed by the dependent completion failure.
Later checks do not run; this is not a successful complete release gate.

Package reproducibility/native consumers, product site and planar 26/26 pass.
The local 18766 service serves the matching 616,137-byte browser bundle,
SHA-256 `b00e2ea702bf47f9277461d31bf80a00441fe68f9ca75a3578f9079f351e0327`;
Worker and Wasm hashes are unchanged. Bounded deployed checks retain the
original conditioning deadlines and quality requirements:

- Roam passes with 17.81s preparation, 8.01s motion and 4.54s settlement. Its
  73 motion samples contain no blank/missing coverage, nine terrain publications
  occur, and endpoint error is 1.225px. Fifteen terrain HTTP errors are observed.
- Flight fails preparation at 30.11s with no motion samples. All target images
  are resident and the plan measures 1.228px. No UV cells remain queued, active
  or uploading at the final sample, but candidate 37 is awaiting GPU submission
  completion (300ms pending draw); the terrain state also reports capacity
  limitation. No terrain/imagery HTTP error is observed. This closes neither
  conditioning nor flight acceptance and does not isolate a measured speedup.
- Oblique fails preparation at 30.10s, also without motion samples. Its
  214-texture plan measures 2.014px, while candidate 74 has waited 9.93s in
  partition build; 19 cells remain queued and one output is uploading. No
  visibility evidence has been accepted in this run and 35 terrain HTTP errors
  are observed. The capture retains broad coarse regions and uneven detail;
  this is a failed visual-quality and conditioning result.

All three runs keep sampled decoded pixels within 512 KiB. Failed preparation
has no navigation coverage evidence; its zero blank/missing counters are not
passes. Live worksets, network timing and software GL differ across runs, so
the deterministic contracts establish the repaired semantics while these
captures establish remaining failures. Complete transition admission, local
visible UV demand, display cost and heap stability remain the next architectural
work, without raising budgets or relaxing quality/deadlines. Test-owned clients,
profiles, containers and temporary services are closed; the manual background
service remains active with linger enabled. Server 49 is unchanged. P0–P4 remain
incomplete.

## Local UV demand and image transition capacity (2026-10-12)

The next capacity experiment keeps the existing frozen snapshot
`1ca0a03436a913880937fecfe670f032c25a1c0cd25705208ebbdcdcd06d708f`,
Wasm, view, viewport and 1.25px quality unchanged. It separates whole-mesh
visibility from visibility inside a mesh. `build_visibility_replay.js` now stages
`visible_uv_replay.js`; the optional `uvDepth=0..4` query enables an offline UV
oracle. The ordinary tile replay is unchanged when that parameter is absent.

The oracle redraws original noncoverage terrain into depth before probing UV
cells, so removing an imagery demand never removes its occluder. Each visible
parent expands to four children; conservative sample queries test clipped
original triangles with the same relative matrix, CW culling and LEQUAL depth.
The work is bounded to 64 live additional queries, 32,768 total queries, depth
four and 45s between batches. Fence waits retain their existing 30s bound, and
the browser runner has a 90s outer timeout. All handles and the context close
on success or failure. This is a fixed raster oracle, not conservative proof
for production UV partitions whose rounded intersection vertices may differ.

The synthetic control distinguishes a visible front quad, a fully hidden back
quad, an offscreen quad, a backfacing quad and one visible quarter-UV domain.
Every depth preserves exactly the expected two visible domains. The fixed scene
uses 12,342 queries in 5.02s, with at most 64 live additional query handles.
Its visible-cell counts at depths 0..4 are 170, 323, 742, 1,757 and 4,433.
Offline elapsed time excludes production redraws, measurement preparation and
network; it is not a navigation-performance result.

`analyze_visible_uv.js` validates snapshot/Wasm hashes, view, sequence, immutable
draw descriptors, unique UV cells and parent containment before replaying the
native planner. It intersects existing measured regions with the visible UV
domains without modifying measurement history. Projective triangles are clipped
and triangulated, not merely assigned a smaller bounding rectangle; scalar
density bounds remain conservative. Controls verify retained polygon area,
outside-triangle rejection, source immutability and image-transition ownership.
The unit contract is included in `verify_web_sdk.sh`.

| Fixed-view demand | Target images at <=1.25px | Maximum error | Images with coarse coverage |
| --- | ---: | ---: | ---: |
| Original measured demand | 403 | 1.2485px | 413 |
| Whole visible meshes | 283 | 1.2404px | 293 |
| Visible 2x2 UV cells | 268 | 1.2236px | 278 |
| Visible 4x4, 8x8 or 16x16 UV cells | 265 | 1.2236px | 275 |

At the existing 214-target limit the local-UV plan still reaches only 1.5116px;
even 256 targets reach 1.3049px. GPU steady-state payload for the 265 targets
and ten coverage images is 96,119,100 bytes (91.67 MiB). The 275 physical images
cannot fit the current 256-entry policy, independently of byte admission.
Visibility alone therefore does not close the current acceptance failure.

The tool also constructs an **image-only** sequential handoff witness. Targets
are deduplicated by physical resource identity and grouped by source siblings;
both ends of an old blend remain resident until every overlapping demanded
region has its target. Coverage remains held. A group completes its submission
and fade before the next group proceeds. This is a constructive path, not an
optimality proof or the production scheduler; failures of this greedy search
would not prove that no other path exists.

For the depth-two and finer oracle, the all-at-once old/new/coverage union is
404 images / 141,207,696 bytes. The sequential witness peaks at 276 images /
96,468,624 bytes and ends at 275 images. A proposed transient envelope containing
one bounded encoded-input/assembly slot (1 MiB aggregate) and two decoded-image
slots (512 KiB total) gives an image-only peak of 98,041,488 bytes (93.5 MiB).
This requires encoded inputs to be transient and the current entry limit to be
replaced with byte-based group admission. It does **not** describe current
`EncodedTextureStore`, which retains Blobs, nor permit concurrent inputs beyond
that envelope. Slot ownership must serialize work when necessary and hold bytes
until input or GPU work actually finishes. Context restoration then obtains
missing inputs again through the normal source scheduler.

This witness excludes UV outputs, geometry, other shared-ledger owners, metadata,
driver allocations and latency. It does not prove overall feasibility, smooth
interaction or that a conservative production UV observer can obtain the same
demand. These are explicit next implementation gates. No limits, production
visibility, shaders, SDK bundles or user service policy were changed here.

Evidence is under `viewer_verify_output/local_uv_capacity_20261012/`. Reproduce:

```bash
node scripts/build_visibility_replay.js SNAPSHOT PLAN OUTPUT
# Serve OUTPUT locally; run index.html?control=1&uvDepth=4 and index.html?uvDepth=4
# with the bounded browser runner, extract visibility-evidence, then close it.
node scripts/analyze_visible_uv.js SNAPSHOT PLAN UV_REPORT CAPACITY_REPORT
node tests/js/visible_uv_replay_test.js
```

Use the paired snapshot/plan from `occlusion_demand_20261012/`; an unpaired
camera or cut is rejected. The scripts access only local files and the temporary
loopback server. The manual 18766 background service remains at `11309ff`,
and no server-49 traffic or deployment is needed for this experiment. The full
P0–P4 goal, production capacity/visibility work and industrial acceptance remain
open.

Validation for this increment:

- `verify_baseline.sh` passed, including the warning-free build, 16 CTests,
  service/builders and viewer/nav3d checks. The new clipping/ownership contract,
  offline browser control and fixed-view replay passed; the replay reported no
  GL error. A deliberately mismatched snapshot was rejected before replay.
- The unchanged-runtime Web gate still failed: 143/145 recorded checks passed.
  `replay_memory_plateau` and its dependent `harness_complete` failed as the
  second-lap Wasm high-water mark rose from 29,229,056 to 29,491,200 bytes
  (+256 KiB). Later checks did not run. Variation from the previous +384 KiB
  result is not an improvement claim; this increment changes no SDK runtime.
- Browser, Worker and Wasm artifact hashes still match deployed `11309ff`.
  SDK rebuilding and deployment are not applicable to these diagnostic-only
  changes. The baseline build above was retained as the repository commit gate.
- All test-owned containers, browsers, profiles, temporary servers and display
  processes were closed. The user-owned systemd service remains active with
  lingering enabled. Evidence and cleanup checks used no upstream data traffic.


## Conservative UV demand and relative projection error (2026-10-12)

The next fixed-snapshot experiment tests whether the previous raster oracle can
be approached with conservative local geometry. `visibility_cells.js` provides
a cancellable generator, with at most 64 triangle candidates per step and no
persistent mesh/topology copy. It clips triangles against a UV cell expanded for
Float32 UV uncertainty, expands coordinate bounds for double-precision clipping
error, rounds them to Float32, and calls the same screen/depth bound used by the
browser observer. Unknown/near-plane cases stay visible. A cell retains crossing
triangles irrespective of centroid; every generated partition vertex must lie
inside its conservative screen rectangle and behind the rectangle's depth.

`build_visibility_replay.js SNAPSHOT PLAN OUTPUT WASM 2` stages root, 2x2 and 4x4
bounds. Run `index.html?uvDepth=2&conservative=1` and its `control=1` variant.
The diagnostic compares each level with the original-triangle oracle and rejects
any lost visible cell. It uses the same snapshot and Wasm hashes as the previous
experiment. This is still fixed-view evidence, not runtime scene invalidation,
a production query budget, or a proof across every supported GPU.

The experiment exposed excessive error expansion in the existing production
`visibilityBounds`: the bound used absolute world-sized operands even after the
shader had added them into a small camera-relative position. The revised bound
uses the maximum magnitude of that relative result for the addition's rounding,
then bounds matrix multiplication and any association/fusion of its four-term
dot product. With u=2^-23, nine allowances exceed the relative addition and dot
product error; a unit floor covers small values. Eye/near-plane rejection, one
physical pixel of XY padding, and the existing depth margin remain unchanged.
The arithmetic contract is based on [GLSL ES 3.00, sections 4.5.1 and 5.9–5.11](https://registry.khronos.org/OpenGL/specs/es/3.0/GLSL_ES_Specification_3.00.pdf).

A regression uses Float32 inputs near 2^20 which cancel before projection. The
old allowance made the hidden box unknown; the new bound permits the actual
WebGL query to reject it. Existing asynchronous receipts, coverage-change
invalidation, Worker backpressure, color preservation and failure cleanup remain
part of the same fixture. This arithmetic change is used by the production
whole-mesh observer and offscreen dependency checks; the new local-UV generator
is not in the distributed browser/Worker module graph.

The capacity result limits what this increment establishes:

| Bound used at the same 1.25px target | Whole meshes | 2x2 UV cells | 4x4 UV cells |
| --- | ---: | ---: | ---: |
| Original-triangle raster oracle | 283 | 268 | 265 |
| Full contributing triangle envelopes | 390 | 388 | 388 |
| UV-clipped envelopes, old projection allowance | 390 | 388 | 388 |
| UV-clipped envelopes, relative projection allowance | 390 | 388 | 388 |

The last run retained every oracle-visible cell; its conservative visible counts
are 309/795/2,301. Bounds preparation visited 509,268 bounded steps in 5.03s
(offline drain); 4,145 GPU queries took 0.508s with at most 64 live additional
queries. These are diagnostic timings, not interaction or scheduler guarantees.

At 4x4 the native plan still needs 388 target images at 1.2404px, plus ten
coverage images: 139,110,552 bytes of steady GPU payload. The image-only sequential
witness including its proposed transient envelope peaks at 141,032,940 bytes
(134.5 MiB), exceeding the unchanged 96 MiB image limit. Reducing a rectangle's
UV footprint or numeric inflation alone therefore does not establish feasibility.
The earlier 93.5 MiB path depends on an ideal oracle this conservative backend
has not reproduced. It is not a capacity promise for production.

Do not deploy a denser version of this rectangle observer as the presumed
capacity solution. Next visibility work must establish tighter raster coverage
with rounding-safe geometry, and separate reusable depth observation from full
terrain redraws, before adding local query density. Image/UV/geometry handoff
admission, transient image ownership, heap stability and all P0–P4 application
acceptance remain open. Evidence is in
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


Release packages and their installed consumers, and the product site build,
passed. Local 18766 was restarted under systemd and the served browser bundle
was verified byte-for-byte against this worktree
(`7b5df52be43973fcf81e97cbb6e5d4310f957a044d6045ae9b8389221f85638b`).
Worker and Wasm hashes are unchanged. No application/service update was sent to
server 49.

The bounded live-data checks retain the original 30s preparation deadline,
8s motion and 1.25px target:

| Scenario | Preparation | Motion samples | Settlement | Endpoint imagery error | Result |
| --- | ---: | ---: | ---: | ---: | --- |
| Flight | 25.16s | 43 | 2.53s | 1.0904px | Coverage/endpoint checks passed |
| Roam | 13.94s | 70 | 4.26s | 1.2246px | Coverage/endpoint checks passed |
| Oblique | 30.00s | 0 | Not reached | Not established | Preparation failed |

Flight and roam have zero sampled blank/missing coverage, but this does not
prove per-frame pixel continuity or target-device frame rate. Flight preparation
still reports a terrain-budget limitation. The live runs had 3/16/57 terrain
HTTP errors respectively, and are not fixed-network/cache comparisons; do not
attribute their timing variation to this projection change.

At the failed oblique endpoint, visibility revision 16 had accepted 49 hidden
meshes; the 214-image plan still requested 1.8393px, with 21 queued UV cells and
an unfinished resource submission. Displayed maximum error was nonfinite, not
the finite planned error. The pre-restoration preparation report is authoritative;
the final screenshot can show the old oblique pixels with restored-view HUD
values and is not a correctly timed endpoint-quality oracle. This scenario has
no motion samples and does not establish dynamic flicker/blank behavior.

Final control-plane cleanup found no test-owned container, automation, profile,
temporary server or display process. The manual service remains active with
lingering enabled. The whole goal remains active; the unsuccessful capacity
hypothesis and the independent numeric fix are recorded separately.


### Bounded transient imagery inputs and scheduled recovery (2026-10-12)

Browser globe imagery no longer retains one encoded Blob per uploaded GPU
texture. The steady resource cost is RGBA8 including its complete mip chain.
Encoded payload and decoded pixels belong to the preparation/upload pipeline;
GPU success closes the bitmap, drops the Blob and refunds their actual payload.
The GPU entry remains reusable. A rejected pre-staging upload retains its ready
slot; a staged cancellation keeps bounded encoded input for another decode.
Planar/canvas image ownership is unchanged.

Before HTTP starts, admission reserves the GPU destination plus both the maximum
streamed chunks and assembled Blob. A second, aggregate input window covers all
requests, downloaded Blobs, decoding inputs and upload inputs together. It is
four times the per-image encoded limit: 2 MiB for a declared 256-pixel tile.
This admits two worst-case body/assembly envelopes rather than letting request
concurrency or GPU-cache entry count determine the input backlog. Completion
shrinks the envelope to the actual Blob size; only actual disposal returns it.
Source changes and destroy preserve credits for late network/decode/GPU work.
The existing imagery-cache and shared-ledger byte limits still include these
payloads; this window does not increase either limit. The browser's own network,
decoder and driver allocations are not a managed-payload guarantee.

Temporary input-window waiting has its own set and wake condition. It must not
enter `admissionBlocked`, which the renderer uses for capacity-driven handoff.
That would turn an ordinary upload backlog into unnecessary presentation
coarsening. Obsolete, unsubmitted pipeline entries are retired so they cannot
occupy the window while the new view waits. Uploaded GPU cache entries are kept.
GPU residency estimates no longer grow with each image's compressed size.

A lost context destroys the only resident copy of uploaded images. Recovery
therefore re-enters the normal source resolver, request scheduler and admission
path, with coverage ahead of detail. The actual displayed texture cut remains
authoritative even when a fine texture is absent from the new coarse target.
Missing displayed keys are wanted until they recover or cease to be displayed;
late/source-mismatched results cannot publish. Failed recovery is degraded and
supports the existing explicit retry policy. Offline recovery is no longer
promised; an available upstream or browser HTTP cache is needed. Pending Blobs
and external canvas images can still provide their existing inputs.

The existing decode/ready lane remains one image, overlapping an accepted GPU
upload under its own receipt. The default two-image decoded bound is 512 KiB
for 256-pixel images. This increment does not replace the target entry cap,
complete imagery/UV/geometry group admission, or prove oblique feasibility.

**Evidence and scope.** `tests/js/encoded_texture_store_test.js` saturates an
8-request scheduler with large bodies while holding GPU completion. Only three
completed worst-case inputs fit behind their body/assembly reservations; no
busy polling or false resident-capacity failure occurs, and all 16 images
subsequently reach GPU-only residency. It also covers late cancellation, source
replacement, decoder failure, upload rejection/cancellation, historical fine
cut recovery, unavailable source and explicit retry. Real-WebGL evidence and
release results are recorded below.

**Visibility feasibility experiment.** The prior unfinished triangle-outline
replay is retained as an offline diagnostic, not a production backend. Against
the same immutable oblique snapshot and original-triangle oracle, expanded
triangle queries retain every oracle-visible cell, but require 355 target images
at depth 2 and 1.24035px error. Their conditional image-only replacement witness
is 123.50 MiB, already over 96 MiB. The prototype additionally allocates
16,981,632 bytes of duplicate query geometry and invokes 111,527,724 vertices
across 4,214 queries in 5.678 seconds (at most 64 live queries). These costs reject
it as the current runtime solution. Superset agreement on a frozen oracle does
not certify rounded production partitions or camera-change invalidation.
Evidence: `viewer_verify_output/triangle_visibility_20261012/`.

The earlier ideal-oracle 93.5 MiB witness assumed a 1 MiB encoded window. This
implementation deliberately allows 2 MiB to overlap bounded input preparation;
using its envelope would raise that conditional witness by 1 MiB, before any
UV/geometry costs. Neither witness proves current production feasibility, and
no quality, total-memory or convergence threshold was relaxed.


Validation for this increment: the complete warning-free CMake/desktop baseline
passed (16 baseline CTests, 28 SDK native contracts, builders/services and
viewer/nav3d). The formal SDK release command passed native/Wasm reproducibility,
ABI parity and source/minified contracts, then stopped at the known full-Web
memory gate: 143/145 checks, second-lap heap peak +393,216 bytes (384 KiB), followed
by the dependent completion failure. Later harness checks did not run. The real
WebGL encoded-image fixture runs before that failure and passed: two uploaded
images retain zero encoded/decoded bytes; context recovery resolves the source
again (four fixture requests total), preserving PNG orientation/colors. Input
high-water is 2,097,152 bytes and decoded overlap is at most 524,288 bytes.
All 26 planar checks and installed native/C/Web package consumers passed.
Wasm is unchanged at 187,556 bytes, ABI 20; the core is 524,283/524,288 bytes.
Only 5 bytes remain in the existing core package budget, so future shared-module
work must address the dependency graph rather than silently relax its limit.

Local 18766 serves the final browser/Worker/Wasm artifacts, verified against the
worktree. Live flight/roam pass bounded endpoint checks: preparation takes
24.15/11.50s, post-motion settlement 2.22/4.21s, endpoint error 1.0904/1.2246px,
and zero sampled blank/missing coverage. Flight preparation remains terrain-
budget limited. Both settled traces have zero encoded, input and decoded bytes.
Oblique fails at 30.10s in preparation before motion: its 214-image target plan
is limited to 1.8393px; actual maximum display error is not yet finite. It has
accepted 58 hidden meshes, with two UV cells queued and GPU/work still pending.
All three runs stay within the 2 MiB encoded and 512 KiB decoded bounds. Terrain
HTTP errors are 3/13/57 and imagery errors zero in the respective timing traces.
Live cache/network conditions differ; these timings do not prove a controlled
speedup, per-frame continuity or real-device FPS.

All owned test clients, browsers, contexts, temporary servers, containers and
profiles are closed. The manual background service remains active; server 49
is unchanged. Remaining work includes conservative local demand/physical
residency, joint full-group imagery/UV/geometry admission, Wasm heap stability,
representation ownership extraction, independent walking elevation/navigation,
typed API and weak-network/target-device acceptance. The P0–P4 goal stays active.


## Original geometry for imagery partitions (Worker v17)

WebGL2 contexts with at least 23 reported fragment precision bits now render
imagery cells with the original CBDAM position/UV buffers and a selected source
triangle index buffer when source UV retains at least 16 Float32 steps per
physical texture texel. The maximum cell scale is `2^19 / tile_size`; deeper
cells retain geometric clipping and interpolate normalized cell UV directly.
The capability bound is carried as `sourceUvScale` into cut fitting, and each
priced/produced cell carries its actual `sourceUv` choice. It does not cap imagery
LOD or relax SSE. A 2^20-scale cell fixture verifies all interior gradient pixels;
a mutation using interpolated source UV for that cell fails the precision check.
The portable partition producer has one shared,
cooperatively scheduled piece iterator for pricing and production. Its source-UV
mode conservatively selects triangle UV boxes, including edge contact; it never
interpolates new positions. Prepared-native UV pricing, Worker partition pricing,
whole-cut fitting and actual output all carry this capability. Cache identity
includes the mode. GPU staging creates only nonempty buffers and charges their
actual object count as well as bytes. C ABI 20 is unchanged; Worker v17 rejects
older hosts because partition cost and representation must agree.

The renderer uses GLSL ES 3.00 centroid highp UV interpolation for this path.
Fragment highp by itself is insufficient: an MSAA fragment can have covered
samples with its centre outside the source triangle. Extrapolated UV can enter
a cell which source-UV selection correctly did not select geometrically.
Centroid interpolation stays inside the primitive; see the interpolation rules
in the [GLSL ES 3.00 specification](https://registry.khronos.org/OpenGL/specs/es/3.0/GLSL_ES_Specification_3.00.pdf).
WebGL1 and insufficient-precision contexts retain geometric clipping, using the
same pricing/production iterator and the original mediump shader contract. This
is a platform capability distinction, not a retained old Worker protocol.

All cells interpolate the common source UV before their transforms. Internal
cell edges are half-open, so drawing order does not choose between two textures
at the same boundary. Outer edges are left to source primitive coverage, retaining
MSAA silhouette samples. Texture sampling precedes discard to preserve implicit
sampling derivatives. Existing texture binding, fade, stencil coverage and
submission receipts continue to own presentation. Equivalent draws still use
the existing command cache; no extra display loop or unbounded query pass is added.

The fixed oblique snapshot used by the preceding visibility investigations has
171 partitioned meshes and 511 cells. Geometric clipping requires 5,088,552 output
bytes (1,901,796 indices and 64,248 interpolated vertices); source indices require
4,117,512 bytes (2,058,756 indices, no interpolated vertices). Output falls 19.1%,
while submitted triangles rise 4.7%. These are payload/primitive counts, not a
claim about GPU time: rasterization and discarded fragments still have costs.
The two-triangle/64-cell contract uses 768 rather than 7,680 output bytes.

Real WebGL2 tests with four samples validate original-strip versus selected-index
pixels, partial-cell coverage, reversed cell ordering, the unsplit silhouette,
and depth EQUAL against the original source depth. Three projections include
oblique and near-plane clipping; eight subpixel sliver phases exercise centroid
selection. A mutation removing only centroid fails at the first sliver phase.
Real WebGL1 and forced-low-precision WebGL2 exercise geometric clipping. Worker
and prepared-native tests verify exact output costs, credit refusal and immutable
source indices. Group publication is checked under both platform capabilities.
Evidence is under `viewer_verify_output/source_uv_20261012/`.

This removes a geometry mismatch which blocked direct source-depth reasoning;
it does not make the prior offline visibility oracle a production certificate.
Production feedback is unchanged. Local visible-UV evidence still needs matching
program/depth ownership and invalidation, with bounded query work. Physical-image
byte planning, minimum complete-group admission, shared geometry/UV/imagery
ownership, heap stability and the remaining P0–P4 application requirements remain
open. The discarded depth-plane experiment is retained only in ignored evidence;
it did not reduce the 355-image conservative target and is not in the runtime.


Final validation for this increment: warning-free CMake/desktop baseline (16
baseline CTests and 28 SDK contracts), native/Wasm parity, prepared/Worker costs,
source and exact minified contracts pass. The final Web run records 144/146:
new source-geometry, MSAA and deep-UV checks pass; second-lap Wasm peak still grows
327,680 bytes (320 KiB), failing the plateau and dependent completion checks.
Later harness checks do not execute. Both isolated mutations fail at their
intended assertions. All 26 planar checks and installed native/C/Web consumers
pass. Core size is 524,242/524,288 bytes; Wasm is unchanged at 187,556 bytes /
ABI 20. No quality, budget or deadline gate was relaxed.

The final local 18766 artifacts match current browser/Worker sources and verified
Wasm; the Worker-v17 README is included in the actual release archive. Final
live flight/roam preparations take 23.96/11.65s and post-motion settlements
2.18/1.42s, with 1.0904/1.2246px endpoint error and zero sampled blank/missing
coverage. Both have zero encoded/decoded inputs at settlement. They still retain
25,225,200/12,698,400 bytes of retired host-mesh charges: imagery settlement does
not establish retirement or total heap stability. Oblique fails after 30.07s in
preparation: the 214-image cut measures 1.8448px, actual display maximum error is
not yet finite, and 16 UV cells remain queued (oldest 2.85s, active 330ms). The
shared ledger is 175,321,089/176,160,768 bytes with 11,754,600 retired bytes;
30 hidden meshes have been accepted. These failures remain required work.

Terrain HTTP errors are 3/12/54 and imagery errors zero for these runs. They are
uncontrolled live/cache checks, not comparative speed or target-device FPS
proofs. Per-frame pixel continuity remains unproven. The final control-plane
cleanup finds no test-owned browsers, contexts, automation, profiles, temporary
servers or containers. The linger-enabled manual service remains running; server
49 is unchanged. Full P0–P4 completion is not claimed.

## Atomic browser imagery production groups (2026-10-12)

`transitionReserved` previously constrained a number of tiles, not their actual
production destinations. Requests acquired cache/shared-ledger credit one at a
time, allowing an incomplete sibling group to occupy capacity without space for
its remaining members. Download completion also refunded the decode headroom;
a different producer could consume that space before the decode lane advanced.

`sdk/js/imagery/imagery_group_admission.js` now uses the cache's atomic batch
reservation for all missing members. Resident and already-producing members
reuse their actual charges and are protected during victim selection. A refusal
does not partially evict the cache or start any member. Unstarted reservations
belong to this group owner; taking one transfers it to the request, which keeps
it until actual completion. Removing queued work, pausing and changing sources
cancel only untaken reservations. Repeated admission of an existing group does
not create zero-byte leases or resource wake loops.

The browser encoded store integrates this contract before frontier scheduling.
Roots reserve independently before detail groups; unrelated root readiness does
not become a display barrier. Delayed retries cannot bypass group admission.
Capacity refusal remains visible to the existing display recovery path once
there is no admitted imagery production left to advance. While requests or
encoded/decode/upload inputs still own credit, a following group's refusal is
temporary backpressure; it must not trigger capacity-driven display coarsening.
Each
new member retains its next-stage production envelope. Completed fetch assembly
refunds excess input credit, but retains GPU + measured Blob + decoded pixels.
Decoding therefore needs no new credit, even if another producer takes all
remaining capacity. Only the successful GPU receipt refunds that envelope to
GPU-only residency. Cache charges include not-yet-decoded pixel headroom while
an image is being prepared, not just the currently allocated Blob and pixels.

This is deliberately conservative: a 256px destination reserves 349,524 GPU
bytes plus 1,048,576 input/assembly bytes. That input allowance also bounds one
encoded body plus its decoded pixels; completed assembly can safely shrink the
envelope to that measured Blob and known destination without a second admission.
All actual inputs still share the separate 2MiB activity window; accepted upload
plus next decode still stay within 512KiB of decoded pixels. Multiple unstarted
members reserve separate envelopes, so this is not the minimal shared-pipeline
cost. The next admission work must combine a group's GPU destinations with one
shared pipeline workspace and the geometry/UV/old-display transaction. Fixed
target counts and transition ratios remain unchanged. Only the browser encoded
path currently consumes this portable module; Mini Program image production is
unchanged. ABI 20 and Worker v17 are unchanged.

Deterministic tests reject a four-child group when one byte of its needed
capacity belongs to another owner, then admit all four before the first fetch
after that owner releases. A competing producer consumes all remaining shared
capacity after fetch, while the admitted image still decodes and uploads. The
tests also verify ready-child reuse, atomic eviction refusal, delayed retry,
pause/source cancellation with a late fetch, waiting for a preceding admitted
group without display coarsening, and no early in-flight refund.
Source and exact distributed modules run the same contracts.

Final evidence is in `viewer_verify_output/imagery_groups_20261012/` (the
`before_wait_classification/` archive is intermediate, not final validation).
The warning-free CMake/desktop baseline, native/Wasm parity and reproducibility,
source and exact minified contracts, installed consumers and all 26 planar
checks pass. After the final wait-classification change, the affected compressed
contracts and full browser gate were run again against the final modules.
Web records 144/146: the second navigation lap still increases the Wasm heap
peak by 262,144 bytes (256KiB); the plateau and dependent completion checks fail
and subsequent harness checks do not execute. Core size remains 524,242/524,288
bytes; Wasm remains 187,556 bytes with the unchanged ABI 20 hash. No budget,
quality, package-size or timeout requirement was relaxed.

The final local flight/roam runs prepare in 21.91/10.44s and settle after motion
in 2.31/4.99s, reaching 1.0904/1.2246px endpoint error. Sampled blank/missing
coverage is zero; settled encoded/decoded inputs are zero. Retired host mesh
charges remain 18,661,500/17,374,500 bytes, so these results do not establish
long-term ownership stability. Oblique fails at 30.09s preparation before motion:
214 planned images reach 1.8393px, actual display maximum error is not yet finite,
and imagery/quality/GPU/frame work remains. UV queues are empty in that sample,
but this is not evidence of complete scene convergence. Its ledger is
166,028,760/176,160,768 bytes, including 5,405,400 retired bytes; actual inputs
are 1,560,787 bytes and decoded overlap is 524,288 bytes. All three runs stay
within the 2MiB input bound. Terrain HTTP error counts are 3/14/57; imagery
errors are zero. These live/cache observations are not a controlled performance
comparison, per-frame flicker proof or target-device acceptance.

Local 18766 browser/Worker/Wasm assets match the final sources. The manual
linger-enabled service remains running; bounded checks leave no test-owned
browsers, profiles, automation or temporary services. Server 49 is unchanged.
Local visible-UV demand, minimum shared-pipeline byte planning, joint geometry/
UV/imagery/display admission, retirement and heap stability, API and industrial
P0–P4 acceptance remain required work.


### Shared browser imagery production workspace (2026-10-12)

The browser now admits missing GPU destinations with a shared CPU production
workspace, replacing the separate worst-case workspace previously retained by
every unstarted image. `ResourceWorkspace` owns funded ledger credit and lends
parts to fetch assembly, retained encoded content and decoded pixels. A stage
returns its part to the workspace, so an unrelated allocation cannot consume
the capacity needed by the next stage. A new group's destinations and any
workspace growth use one atomic `ResourceCache.reserveBatch` transaction.

A 256px image has a 349,524-byte RGBA8 mip destination. One serial lane owns
1,048,576 bytes: enough for the maximum 512KiB encoded body plus assembly, then
for that body plus its 256KiB bitmap. Four missing destinations plus one lane
need 2,446,672 bytes, versus 5,592,400 bytes for four independent envelopes.
Existing display, geometry, UVs and other owners are additional costs. This is
an exact construction for a production group, not a scene-wide speedup or
memory-feasibility claim.

The serial lane is guaranteed first. Request overlap can grow the workspace
only within the existing imagery sublimit and shared ledger; it preserves a
decoder margin when other inputs are active. Input bytes remain bounded by
2MiB, decoded overlap by two bitmaps; active workspace growth is capped at
2.5MiB. GPU destination count and actual bytes replace the old fixed staging
fraction for production; target selection still uses the entry cap and default
one-eighth target reserve. The Mini Program decoded-image path is unchanged.

Retirement returns free credit immediately but marks outstanding loans retired;
late fetch/decode/upload completion cannot revive them. All live and retired
workspaces reduce the local GPU allowance. Idle release checks input job count,
not just bytes: an empty HTTP body still owns its pending decode/failure path.
Atomic admission suppresses idle trimming while reclaiming obsolete assets,
otherwise reclaiming the last Blob could discard the workspace already priced
for the new destination. Pause returns unstarted destinations while active work
keeps ownership. Successful GPU receipts release both encoded and pixel inputs.

Deterministic contracts cover an exact-capacity four-image group, one-byte
local/shared refusal, stage reuse under competing allocations, late source
retirement, empty response failure, and last-input eviction during admission.
Real PNG/WebGL verification additionally completes a root and four children in
exactly five requests under 2,796,196 bytes: 1,747,620 destination bytes plus a
1MiB shared lane. Its CPU workspace and reservations reach zero after upload;
GL remains error-free and context teardown releases the shared ledger. The
existing fixture also verifies pixels/orientation and scheduled context recovery.

Integration evidence is under `viewer_verify_output/shared_workspace_20261012/`.
The warning-free desktop/native/Wasm baseline, source and exact minified
contracts and 26 planar checks pass. Full Web records 144/146: the second-lap
heap peak grows 327,680 bytes (320KiB), failing plateau and dependent completion;
subsequent checks do not run. Core is 524,242/524,288 bytes, Wasm 187,556 bytes.

Live local flight/roam prepare in 21.36/10.55s and settle after motion in
2.46/4.98s, reaching 1.0904/1.2246px with zero sampled blank/missing coverage.
Final production space is zero, but retired host meshes remain
23,208,900/15,958,800 bytes. Oblique fails at 30.06s preparation before motion:
214 planned images reach 1.8448px, actual display is still coarse (about
1994.66px maximum), and imagery/quality/GPU/frame work remains. Its ledger is
172,575,363/176,160,768 bytes, including 27,961,920 bytes of GPU destination
reservations and 7,121,400 retired bytes. Production holds 2,620,828 bytes,
including 1,050,757 input and 262,144 decoded bytes. This is not a scene-level
feasibility proof: pre-reserving more individually feasible image groups does
not guarantee joint geometry/UV/display progress. Terrain HTTP errors are
3/17/56 and imagery errors zero; these live runs are not a controlled speed
comparison or per-frame visual continuity proof.

Navigation peak accounting has separately been corrected and unit-checked to
include production space. The live traces above precede that reporting-only
change; use full condition snapshots and ledger ownership rather than their
old aggregate texture peak. Final packaging and bounded local asset/cleanup
checks are recorded in the same evidence directory. Server 49 is unchanged.
Joint geometry/UV/imagery/old-display admission, production local-visible-UV
demand, physical-byte target planning, retirement/heap plateau and P0–P4
application acceptance remain open.


### Start image-group admission with production (2026-10-12)

The previous shared-workspace run still reserved 80 missing GPU images
(27,961,920 bytes) in its final oblique snapshot. Grouping the recorded desired
physical tiles finds 29 wholly unstarted groups: no cached member or active
request. This was speculative destination ownership, not a proven terrain
stall: all 40 recorded mesh output admissions succeeded, and image uploads
continued during the final seconds. `queue_audit.py` under
`viewer_verify_output/demand_admission_20261012/` preserves the observation.

`EncodedTextureStore.refreshProtection` now records eligible group identities
without reserving them. The request scheduler supplies an available request
slot, then `reserveRequest` checks the aggregate input window and prices the
new input's workspace before atomically admitting all missing sibling GPU
destinations with that space. Unstarted members of an actually started group
retain their credits. Roots retain coverage priority but no longer reserve
all future production while waiting. This changes the time of ownership, not
the target cut, pixel error, entry limit or byte budget.

Obsolete unsubmitted encoded inputs are retired before the next admission
price is computed. Otherwise their temporary bytes can reject a feasible
replacement that would use the same serial lane. Active decoders/uploads
retain their holds through completion. Capacity refusals are tracked separately
from temporarily blocked inputs: an earlier large-group refusal must not
coarsen the display after a later smaller group starts producing, including
asynchronous request-queue drains before any fetch callback.

Contracts verify metadata-only waiting demand, a full request lane with seven
queued requests but only the started four-image group's destinations, input
backpressure without independent-root reservations, late cancellation and
pause, and large/small group ordering. Loading the previous HEAD implementation
against the new test fails the waiting-demand assertion (132,436 bytes instead
of zero). Real PNG/WebGL serial group and context recovery continue to pass.
This removes premature image-only reservations; complete geometry/UV/imagery/
old-display joint admission and byte-derived target feasibility remain open.

Final evidence: warning-free desktop/native/Wasm baseline, source and exact
compressed contracts, installed consumers and 26 planar checks pass. Web
records 144/146, failing second-lap heap plateau (+262,144 bytes) and dependent
completion; subsequent checks do not execute. Core remains 524,242/524,288
bytes and ABI20 Wasm 187,556 bytes. No budget, quality or deadline was relaxed.

Live local flight/roam prepare in 22.15/11.10s and settle in 2.30/2.13s at
1.0904/1.2246px; sampled blank/missing counts and settled CPU image bytes are
zero. Flight preparation is terrain-budget limited despite the completed
motion and ready endpoint. Retired host mesh ownership remains
28,185,300/20,077,200 bytes, so long-term stability is not established.

Oblique still fails at 30.12s preparation: planned error 1.9479px for 214
images, display error not finite, 16 pending UV cells (oldest 5767.6ms) and
pending image/quality/GPU/frame work. All 27 recorded mesh output admissions
succeeded. The final cache has 251 entries charged as destinations (including
encoded images awaiting decode/upload), only one reserved destination
(349,524 bytes), and 32 missing desired images. Twelve groups in the current
demand contain 29 missing images with no cached or active member. The snapshot
does not expose reservation keys, so it cannot assign the remaining credit to
a particular group. The active production workspace is 2,621,439 bytes, with
1,049,472 encoded input and 262,144 decoded bytes. Ledger usage is
176,129,186/176,160,768 bytes, including 7,679,100 retired mesh bytes.
Removing speculative reservations permits other ownership to grow; it does
not prove a smaller total working set. Scene counts differ from the prior
run, so this is not a controlled performance comparison. Terrain HTTP error
counts are 3/11/53, imagery zero. Pixel continuity and target-device acceptance
remain unproven. Local 18766 deployment and bounded cleanup checks are recorded
in the evidence directory; no server-49 deployment occurs.


### Complete UV publication admission (2026-10-12)

`PartitionGroups` prices the full mesh footprints required by a pending world
publication group. It holds immutable existing geometry and ready imagery,
protects reusable UV partitions, and reserves every missing GPU destination
before producing any new arrays. The common WebGL path uses this on both Web
and Mini Program; already-funded terrain `MeshOutputPlan` work takes priority.
The submitted display continues using the existing publication receipts.

CPU payload uses one shared `ResourceWorkspace`, sized for at most eight
outputs and reducible to the largest indivisible output. Admission therefore
requires complete GPU destinations plus one feasible serial workspace, not
two simultaneous copies of the entire group. Once admitted, later batches
borrow the same CPU space without competing for another reservation. A refused
group creates no partial output, and independent groups remain eligible.

Cancellation releases unused credit immediately. Borrowed geometry used by
asynchronous pricing, active CPU arrays and submitted GPU objects survive
until their actual completion receipts. Refusal records availability after
its own borrowed holds are released, preventing self-triggered retry loops.
Source/context/generation and changed footprint demand invalidate preparation;
camera motion alone does not abandon still-compatible work. A terrain handoff
can independently complete a destination or rebuild its request queue. Before
continuing, the admitted group refunds already-completed destination credit
and reasserts missing production requests; unused credits cannot strand the
entire producer lane. An explicit partition-map replacement invalidates the
old price snapshot too.

This guarantee starts with ready geometry and images. It does not yet admit
image downloads, terrain production, UV output and old/new display ownership
as one complete transaction. Physical target feasibility, local visible-UV
planning, heap plateau and industrial application gates remain open. Evidence
for this increment is in `viewer_verify_output/partition_groups_20261012/`.


Final validation: warning-free desktop/native baseline, native/Wasm parity and
reproducibility, source and exact compressed contracts, and 26 planar checks
pass. With standard Terser compression, core size is 531,103 bytes; ABI20 Wasm
remains 187,556 bytes. Per the user's 2026-10-12 instruction, 512 KiB is an
advisory package-size reference. Exceeding it does not fail the gate; runtime
budgets remain enforced. The proposed custom receiver rewrite was removed.
The actual standard-compressed package passes the same contracts, with size
and cleanup evidence in `package-policy.log` and `release_manifest.json`.
Web remains 144/146: second-lap peak grows 393,216 bytes; heap plateau and
its dependent completion fail, preventing subsequent sections from running.

The initial live run exposed stranded group credits across a terrain queue
handoff; the reconciliation contract fails against that implementation. After
repair, flight/roam prepare in 22.83/11.26s and settle in 2.11/2.07s at
1.0904/1.2246px, with zero sampled blank/missing counts. Flight preparation
remains terrain-budget limited. Their final retired host meshes are
25,225,200/12,998,700 bytes; stability is not established by a completed route.

Oblique still fails preparation at 30.07s, before motion. It has 88 queued UV
cells (oldest 223ms), an active task at 4.3ms, no current imagery UV group,
and pending terrain requests, handoff, GPU and imagery work. The 214-image
plan reports 4.3529px while display error remains nonfinite/unknown; this is
not a settled precision result. Ledger bytes are 156,665,085/176,160,768,
including 10,467,600 retired bytes, so a full cache alone does not explain
this snapshot. All valid UV group prices admit (92 flight, 51 roam, 37
oblique); 12/12/5 more are invalidated by changed demand. Flight's largest
observed group destination is 289,380 bytes versus a 103,608-byte workspace.

Live upstream and working sets differ; no controlled speed or memory gain is
claimed. Terrain HTTP errors are 3/21/19; imagery errors are zero. Sampled
coverage is not per-frame pixel continuity or target-device acceptance. The
local 18766 service is retained and test-owned automation is cleaned up;
server49 is unchanged. P0–P4 and the complete release remain unfinished.

### Request demand follows UV pricing (2026-10-12)

Native imagery candidates remain private to the Worker while their UV footprint
is being fitted. A suspended fit reports pending work and leaves existing request
demand intact. Once that fit finishes, an incremental cut may publish without
waiting for global SSE completion. Measurement coverage previews and completed
capacity-limited coarsening still use their existing contracts.

Previously, the Worker published a candidate before entering its resumable UV
fit. That candidate could start requests and revoke useful requests even when
the same fit later replaced it. A bounded fixed-view oblique trace recorded 87
such demand changes and 238 request starts attributed to those candidates;
these are event counts, not unique images or completed downloads. A repeating
pair of coarse/fine substitutions also occurred with terrain sequence 39 and
camera version 2 unchanged. Evidence is under
`viewer_verify_output/demand_epochs_20261012/`.

The regression contract expires a Worker slice before running the real UV cost
algorithm, then checks that an unaffordable fine cut never escapes, its fitted
partial replacement can publish, and final capacity limitation is reported.
The previous implementation fails that contract. Pricing is still a local cost
estimate, not a joint reservation of imagery, terrain, UV and retained display
resources; it does not by itself establish oblique convergence or industrial
acceptance.

The live follow-up confirms the boundary but not convergence: no unpriced
candidate is emitted; fitted incomplete Native cuts still alternate with their
completed budget-balanced cuts at the same camera/model. Oblique preparation
times out at 30.23s, with planned error 1.8393px and unknown display error.
Ledger usage is 176,102,895/176,160,768 bytes, including 9,438,000 retired bytes;
20 UV cells remain queued (oldest 3.82s) while a four-mesh group is being priced.
Observed request starts are 530 before and 454 after, with 431/361 distinct
requested keys. These live worksets differ; this is not a controlled speed or
network improvement. Atomic local-cut commitment and full replacement
feasibility remain open, in addition to the physical target-capacity policy.

Desktop/native baseline, native/Wasm parity and reproducibility, and source and
actual compressed contracts and all 26 planar checks pass without compiler warnings. The Web gate is
still 144/146: second-lap Wasm peak grows 327,680 bytes, failing heap plateau and
the dependent completion check; later sections do not run. The independent
live flight/roam checks prepare in 20.85/9.53s and settle in 2.56/2.81s at
1.0904/1.2246px, with zero sampled blank/missing counts and 5/8 terrain
publications. Their retained retired mesh bytes are 26,126,100/13,299,000;
long-term memory stability remains unproven. Terrain HTTP errors are 3/13,
imagery errors zero. Sampling is not per-frame pixel continuity or device FPS
acceptance. Core package size remains 531,103 bytes (512 KiB advisory), with
187,556-byte ABI20 Wasm unchanged and the standalone compressed Worker at
124,686 bytes. Only local18766 is updated; server49 is unchanged.

### Price complete Native budget exchanges (2026-10-12)

A fixed-input regression exposes a deterministic budget exchange bug: with a
total draw budget of eight, an urgent split needing twelve draws first coarsened
another region from four leaves to one, failed to fit, and then restored those
four leaves. Every new input epoch repeated the same unnecessary changes.
The physical-image budget has an equivalent partial-donor failure case.

The imagery controller now simulates a complete exchange before changing the
cut. It prices donors in the existing error order, including newly exposed
parents, unique physical-image references and draw counts. One donor is priced
per priority operation; an admitted exchange commits one collapse/split per
topology operation. Scratch data covers only visited active nodes/resources,
not a copy of the persistent tree. The existing rebuilding flag prevents a
consumer from publishing donor-only intermediate demand. Failed proposals
leave topology intact; a new camera snapshot supersedes a pending proposal.
Admission notifications can wake leaves without duplicating scheduling entries.

This is a local topology transaction, not global-quality gating or joint byte
admission for imagery, terrain, UV and retained display resources. Ordinary
usable partial refinement still publishes through the existing Worker fit.
Native tests cover impossible budgets, nested donors, shared physical images,
notifications and cancellation before/during commitment; the real Wasm ABI
test inspects single-step publications. Both regression paths reject the old
implementation. Evidence: `viewer_verify_output/imagery_exchange_20261012/`.

Warning-free desktop/native/Wasm, source and actual compressed contracts,
native/Wasm parity and reproducibility, and 26 planar checks pass. Full Web
remains 144/146: its second-lap Wasm peak grows from 29,491,200 to 29,884,416
bytes (393,216 bytes), failing heap plateau and dependent completion; later
checks do not run. This is not a memory-stability improvement. ABI20 Wasm is
189,938 bytes; the standard-compressed core is 533,485 bytes, advisory only.

Local flight/roam prepare in 20.48/12.57s and settle in 2.14/2.66s at
1.0904/1.2246px, with zero sampled blank/missing counts and 5/13 terrain
publications. Oblique still fails its 30s preparation deadline (30.02s): the
214-image plan is 1.9479px, display error is unknown, and 20 UV cells remain
queued (oldest 2.93s). Ledger usage is 175,931,488/176,160,768 bytes, including
7,335,900 retired bytes. Its captured failure view still has substantial
solid-color/coarse coverage; zero motion samples before preparation completes
cannot establish visual continuity. Terrain HTTP errors are 3/18/57 and imagery
errors zero. Live worksets differ, so no causal speed or memory gain is claimed.

Oblique records 126 demand changes and no immediate exact inverse pair at the
same camera/model. This narrow observation does not prove stable demand:
flight still records 22 such pairs, including measurement previews replacing
fitted partial refinement. Preview ownership and full replacement feasibility
remain separate work. P0–P4 and industrial acceptance remain incomplete; only
local18766 is updated, and all test-owned clients are stopped.

### Demand ownership across camera measurements (2026-10-12)

The prior flight trace showed late fitted cuts alternating with measurement
previews. The renderer protected demand only within one camera version, and
also used the plan version to decide whether measurement deltas were valid.
A late plan could therefore erase newer projection measurements; a preview
could revoke useful requests on the same immutable surface.

`sdk/js/imagery/imagery_demand.js` now owns the portable merge policy. Spatial
demand can survive compatible camera/model publications, while measurements
carry their own camera version. A preview cannot coarsen fitted demand unless
a current finite whole-surface bound proves the candidate meets the requested
error (or it only refines existing coverage). Same-view precision retains its
supporting measurements. A late fitted result can advance unmet demand without
reintroducing oversampling after current-view coverage is already sufficient.
Certified preview coverage is marked separately from Native fitted error.
Only a fitted same-view measurement is retained against another preview;
provisional measurements can tighten from unknown/infinite to a finite bound
while the spatial demand stays in place. A dedicated near-plane regression
catches freezing that provisional measurement along with the retained cut.
Source changes clear measurement evidence; immutable geometry/Worker identity
still filters reusable cuts. Retained or unmeasured demand remains incomplete.

The regression checks outstanding request identity, late useful refinement,
certified ascent coarsening, late-result rejection, visibility and source reset.
The old implementation deterministically replaces its fine request with a root
and fails. This extracts one ownership policy, not the complete presentation
manager or joint terrain/imagery/UV/display byte transaction. Evidence is under
`viewer_verify_output/demand_ownership_20261012/`.

Desktop baseline, native/Wasm parity and reproducibility, source and exact
standard-compressed contracts, and all 26 planar checks pass without compiler
warnings. The final Web gate remains 144/146: first/second-lap Wasm peaks are
29,163,520/29,556,736 bytes, failing the unchanged heap-plateau assertion and
dependent completion (393,216-byte growth); later sections do not run. Core
size is 534,815 bytes (512 KiB advisory), with the unchanged 189,938-byte ABI20
Wasm. Initial evidence and the near-plane regression failure are retained.

Final deployed flight/roam prepare in 21.22/12.33s and settle in 2.10/2.67s at
1.0904/1.2246px, with zero sampled blank/missing counts and 6/10 terrain
publications. Oblique still fails preparation at 30.00s: 214 planned images,
1.8448px planned error, unknown display error, and 31 queued UV cells (oldest
4.29s). Its ledger holds 176,108,336/176,160,768 bytes, including 7,250,100
retired bytes. The failure precedes motion sampling; its zero blank/missing
counters do not prove visual continuity. Terrain HTTP errors are 3/15/54;
imagery errors are zero. Live worksets differ, so no causal speedup is claimed.

Flight records 126 demand changes with 11 adjacent exact inverse pairs at the
same camera/model; ten only add/remove supplemental demand, and one replaces
tiles in both directions. Roam/oblique record 256/164 changes with no adjacent
inverse pair. This is a narrow observation, not proof of global demand
stability or per-frame pixel continuity. Cross-model spatial ownership,
physical-byte target feasibility, joint replacement admission, heap stability
and P0–P4 acceptance remain open. Only local18766 is updated; all test-owned
clients are stopped and server49 remains unchanged.

### Physical image cost and serial replacement headroom

`sdk/js/imagery/imagery_capacity.js` derives the renderer's physical image
capacity from resident image bytes, source coverage and a complete replacement
group. The viewport still selects the same byte pool; it no longer imposes an
independent 128/256 image limit. Explicit renderer entry limits remain enforced,
with the native protocol's 65,536-resource bound as the default safety ceiling.
The native quadtree already deduplicates source image identities; for the current
fixed-size source contract, a byte-derived count is equivalent to that uniform
resident cost. Internal eight-root nodes are not counted as separate images when
they share a physical source image.

The browser encoded path counts GPU mip bytes and keeps enough shared workspace
for serial fetch/decode/upload. The canvas-image path continues to count retained
CPU pixels when resources are managed. Source dimensions and ownership policy
therefore affect capacity. At 256 pixels and 96 MiB, the encoded path admits 285
physical slots after its 1 MiB minimum workspace: ten global coverage images,
271 target images and four replacement destinations. At 512 pixels the target
is 55, with a 4 MiB minimum workspace. No runtime byte limit is increased.

Four destinations follow the source quadtree's sibling bound, replacing the
former fraction of cache capacity. This conservative bound stays stable while
individual images arrive; a user's larger explicit transition reserve remains
honoured. `capacityPlan` reports image, coverage, target, replacement and minimum
workspace costs, and whether the complete path fits the configured local pool.
An insufficient pool can still request root coverage but is not reported as a
proven complete replacement path. The count is a planning envelope, not current
free memory: temporary occupancy must not keep changing desired precision.

Actual group production still acquires its existing atomic destination/workspace
credit against the shared ledger. Concurrent producers can refuse admission;
they cannot evict old display, overdraw the byte limit or refund unfinished work.
This closes one imagery-only capacity mismatch, not joint terrain/UV/display
feasibility, precise visibility, or industrial scene acceptance.

Evidence is under `viewer_verify_output/imagery_capacity_20261012/`. A saturated
96 MiB regression keeps 281 old images pinned, rejects a competing allocation,
then prepares four new destinations and processes maximum-size encoded inputs
through decode/upload without losing the old display or exceeding the ledger.
Source replacement reprices 512-pixel images; explicit entry limits still apply.
Independent mutations restoring the default count or fraction fail with target
capacities 114/240 instead of 271. The first mutation runner could not spawn a
child process in the sandbox (EPERM); directly executed mutations provide the
assertion evidence, not that infrastructure failure.

Source/minified contracts, native/Wasm, full desktop baseline and 26 planar Web
checks pass, with no compiler warnings. The unchanged production Wasm passes
both measured memory laps at 29,491,200 bytes. Full Web remains failed at 203/204
recorded checks: its HTMLImage fixture keeps CPU pixels, so the 48 MiB image pool
allows 68 targets and ends flight at 2.0773px instead of 1.25px. This fixture is
not the encoded path used by the manual browser demo. Later public roam/oblique
fixture scenarios do not execute.

Local Tianditu flight/roam pass their bounded scenes, with zero sampled blank or
missing coverage and 3.18/2.11s post-motion settlement. Preparation is 22.19/15.50s;
final error is 1.0904/1.2246px. These software-GL/network runs do not establish a
controlled speedup or per-frame continuity. Oblique still fails the 30s preparation
deadline before motion: 271 target images give 1.6601px planned error, displayed
error remains unresolved, and 57 UV cells wait up to 9.17s. Shared ownership is
176,121,983/176,160,768 bytes, including 94,371,480 resident image GPU bytes.
This is not proof that every wait is an allocation refusal: 40 of 91 observed UV
group pricing attempts ended invalid (5.32s combined duration); all other 51 had
accepted credit. The specific invalidation reasons still need attribution.

Next work must preserve compatible UV preparation while keeping complete
publication dependencies, and coordinate those outputs with image production
and old display ownership. Merely deleting group validity guards could strand
an incomplete publication without reserved space. The conservative visible
demand remains above the precision budget as well. P0–P4 and full release are
not complete; test-owned clients are stopped and only local18766 is updated.

### Retain preparation dependencies until their complete replacement

`rebuildImageryDraws` rebuilds desired imagery, not the prepared display graph.
It now retains the previous `PartitionPublication` until `preparePartitions`
synchronously replaces it with the next complete presentation footprint. A
missing current model still clears the graph. Source replacement, generation
changes, reset, pause and actual presentation-demand replacement retain their
existing invalidation rules. No group-validity or complete-output admission
check is relaxed, and no new cache is introduced.

Previously the rebuild cleared that graph before calling surface promotion.
Promotion reconciled geometry pins and refreshed partition groups against the
temporary empty demand. Unchanged borrowed meshes and images could therefore
lose both their in-flight pricing and admitted production. The next render
reconstructed the same dependencies and restarted preparation. The surface
planner already caches completed per-cell UV costs/topology; that cache cannot
make premature cancellation of the owning publication correct.

The bounded oblique trace in `viewer_verify_output/uv_pricing_20261013/before/`
records 43 invalid groups: 35 demand removals, two removals with retired pins,
four expansions and two combined replacements. Thirty groups' first release
passes through promotion/pin reconciliation. No image identity, mesh-owner or
partition-map mismatch was observed. Of 91 pricing attempts, 27 ended invalid
(3.22s combined elapsed time), and 64 obtained credit; none was a valid direct
credit refusal. These counts distinguish pricing cancellation from subsequent
production invalidation and do not attribute all oblique delay to this bug.

The renderer contract holds real UV pricing open while repeatedly installing
compatible plans, then repeats the refresh with admitted production outstanding.
It verifies task identity, promised output bytes and borrowed workspace survive.
Both clipped and source-UV representations use this regression. Restoring the old
clear in an isolated copy fails with `A compatible plan refresh cancelled
in-flight UV pricing`. Existing contracts continue to require full world-group
completion, independent-group progress, genuine demand cancellation and late
receipt ownership. Compatible demand expansion can still require repricing a
larger complete group; joint image/UV/display admission remains separate work.

The full desktop/native/Wasm baseline and source/distributed-module contracts
pass without compiler warnings; planar Web passes all 26 checks. Core package
size is 535,122 bytes under the advisory 512 KiB policy. ABI20 Wasm remains
189,938 bytes. Both measured Web memory laps peak at 29,556,736 bytes. Full Web
still fails at 203/204 recorded checks: the HTMLImage flight fixture ends at
2.0773px against 1.25px; later public roam/oblique fixture checks do not execute.

Local Tianditu flight/roam pass with final errors 1.0904/1.2246px, zero sampled
blank/missing coverage, and 3.78/2.36s post-motion settlement. Preparation takes
22.26/13.96s. Oblique still fails before motion at 30.03s: planned error is
1.6704px, display error is unresolved, four UV cells are queued (oldest 1.97s),
and one upload batch is waiting. Its 23 group invalidations comprise four retired
mesh pins during promotion and 19 demand changes during complete dependency
replacement. No promotion-stage empty-demand invalidation remains in this trace.
Fifteen of 50 pricing attempts become invalid (1.24s combined duration); the
other 35 obtain credit. There is again no observed valid direct UV credit refusal.
These network/workset runs are not a controlled performance comparison.

The oblique ledger holds 176,147,635/176,160,768 bytes, with 94,721,004 image GPU
bytes and 4,032,600 retired mesh bytes. Its image pipeline holds 2,620,203 of
2,621,440 bytes, with 82 input requests waiting. Keeping preparation alive does
not solve that joint image/UV/old-display occupancy, nor the conservative visible
target exceeding the quality budget. Terrain HTTP errors are 3/12/57 for
flight/roam/oblique; imagery errors are zero. The failure capture retains visible
coarse regions and cannot prove complete coverage or motion continuity. Its
HUD camera is restored by scenario cleanup, so that screenshot is not an
independent camera-pose measurement. P0–P4 remain open. Final package/site checks,
local18766 asset identity and test-resource cleanup accompany this increment;
server49 is unchanged.

### Depth observation must preserve the display's raster samples

Before implementing a reusable depth snapshot, run
`WEB_SDK_BROWSER_BIN=/path/to/chromium bash scripts/verify_visibility_depth_copy.sh`.
This is an offline GPU counterexample with a single-sample positive control,
not an SDK acceptance gate. It needs WebGL2, a multisampled default buffer and
DEPTH24_STENCIL8; an unavailable prerequisite fails explicitly. Its bounded
runner closes both contexts, all GL handles, the browser and the temporary
local server. It uses no terrain or imagery service.

The fixture writes subpixel openings in a front occluder, queries a rear surface
against the original depth, resolves depth to a single-sample framebuffer, and
repeats the query. On the current workstation's Chromium software backend,
all four openings remain visible with four samples; three become invisible in
the resolved copy. The single-sample control agrees in all four cases, and GL
reports no error. The production observer uses the original depth and does not
contain this unsafe copy. The counterexample rejects a proposed optimization;
it is not a newly discovered production culling bug.

The [WebGL2 specification](https://registry.khronos.org/webgl/specs/latest/2.0/#3.7.4)
describes resolving multisampled pixels to one sample. That operation does not
promise conservative occlusion. The [OpenGL ES reference](https://registry.khronos.org/OpenGL-Refpages/es3.0/html/glBlitFramebuffer.xhtml)
also rejects a multisampled draw destination for `blitFramebuffer`; copying to
another multisampled renderbuffer is not a portable substitute. Color resolve
remains useful for presentation, but its depth counterpart cannot certify that
every visible display sample is hidden.

The next implementation must satisfy these boundaries together:

| Owner | Required contract before production integration |
| --- | --- |
| WebGL display target | Own the actual multisample depth attachment and preserve its sampling layout for observation. Resolve color for presentation separately. Price the complete color/depth/resolve storage before allocation; retain an old target through resize and query receipts. Merely disabling display AA is not this design. |
| Visibility scene | Bind proof to the submitted geometry, camera, viewport, sample layout and contributing UV coverage. Image-only changes may reuse it only while that coverage remains certified. A candidate model or packet object is not proof of submitted depth. |
| Query work | Run bounded batches against the retained depth through the renderer's existing submission/completion lane. Query progress alone must not require repainting unchanged terrain or introduce a second RAF/fence loop. Camera input remains ahead of optional observation. |
| Shared admission | Include observation storage with image production, UV outputs, terrain and old display ownership. At 1280x879, four-sample RGBA8 and DEPTH24_STENCIL8 each require 18,001,920 payload bytes, before any resolve image. Browser-owned allocations cannot be silently treated as refundable ledger credit. |
| Retirement | Keep copied/rendered depth and query inputs charged until their actual shared GPU receipt, including view changes, pause, resize, failure and context loss. Unavailable evidence stays unknown. |

A separate conservative observation representation is an alternative only after
proving coverage of all display sample locations and a sufficiently far depth
bound, including partition rounding and partial occluders. A normal single-sample
depth pass, original-triangle oracle or default-buffer resolve does not establish
that proof. Before increasing local UV query density, the fixed-scene oracle
must retain every visible sample under MSAA, near-plane and clipping boundaries;
then verify scene/coverage invalidation, bounded storage and completion, repeated
queries without terrain redraw, and the existing flight/roam/oblique gates at
their original precision and deadlines. No implementation is claimed here.

The accompanying live trace changes the diagnosis as well. With runtime commit
`fc9c558`, no observation reset occurs while the camera is unchanged; the single
recorded reset is scenario cleanup restoring the camera. Observation first
appears around 26s and reaches 104 of 375 meshes by the 30s preparation deadline.
The last five seconds still contain 24 image uploads. All 55 terrain 404 failures
refer to distinct keys, with no repeated-key retry loop. Final planned imagery
error is 1.7004px, displayed error is unresolved, and 18 UV cells remain queued.
Thus no resource deadlock is established by this run, and decoupling queries
alone cannot be claimed to solve the late model/display preparation. Joint
replacement admission and conservative local visibility remain open.

Evidence is under `viewer_verify_output/visibility_epochs_20261013/`. The first
packaged diagnostic launch exited before browser startup because its container
wrapper required an existing profile directory; the script now creates its
owned directory and the completed control/counterexample run is authoritative.
The canonical desktop/native build baseline passes without compiler warnings.
SDK runtime/Wasm and deployable service code are unchanged, so a new
runtime build/deployment is not applicable; local18766 keeps the prior verified
runtime. Full SDK release and P0–P4 remain incomplete.

### Retained multisample display and observation ownership

The browser renderer owns a demand-driven `DisplayTarget` in the WebGL adapter.
An affordable view renders directly to the default framebuffer. A camera-current,
texture-capacity-limited plan may start a visibility sweep; only then does the
resource lane request retained attachments. A started sweep keeps them while
issued queries need receipts or the displayed precision still needs observation;
an affordable plan alone cannot retire them. Confirmed displayed precision parks
the remaining sweep and releases attachments while retaining immutable evidence
and the query cursor. Completion also releases attachments. Interaction, a new camera or a held terrain replacement
withdraws attachment demand. Withdrawal during allocation rejects publication
at its receipt; a borrowed target retires through the existing GPU receipt.

While needed, it renders the actual display into RGBA8 and DEPTH24_STENCIL8 attachments with the default
framebuffer's sample count. Only color is resolved to a single-sample texture
and presented with a full-screen triangle. Depth is neither resolved nor
reconstructed from a different terrain pass. Unsupported capabilities or failed
admission retain direct rendering and conservative queries at the original
fine-before-coverage boundary; they do not disable antialiasing.

Fine terrain writes stencil 1. Coarse coverage and overlays retain their normal
display behavior but cannot establish terrain occlusion: coarse fill leaves
unknown samples at stencil 0, and an overlay passing depth marks its samples 0.
A retained query combines two tests in the same conservative query object:
unknown samples pass without depth testing; fine samples use LEQUAL against the
original depth. Only a negative result from both can remove imagery demand.
This preserves subpixel gaps even when coarse coverage has filled them with a
nearer depth. Existing scene/camera/viewport/UV-coverage invalidation and Worker
publication acknowledgement still apply.

Observation continuation is a bounded stage in the existing round-robin GPU
resource lane. It reads the unchanged target's established coverage footprint,
without rebuilding the display command list or repainting terrain. Eight query
objects cover at most 128 projected blocks per submission, with at most two
draws per block. Camera presentation has priority. There is no additional RAF,
timer, fence queue, geometry copy or unbounded query queue. Diagnostics expose
`transition.displayTarget` with demand, sample count, physical payload bytes, preparation,
retirement and observation-pass counts; non-display submission timing includes
these queries as well as uploads.

Admission reserves both sampled renderbuffers and the entire resolved texture
before allocating any GL storage: `width * height * 4 * (2 * max(1,samples)+1)`.
At 1280x879 with four samples this is 40,504,320 bytes. The shared ledger charges
this storage in addition to imagery, geometry and preparation owners, without
expanding the existing budget or refunding the browser's default framebuffer.
Resize retires the old target until the shared GPU receipt. A missing/failed
fence does not refund queued storage, even after GL handles have been deleted;
the next successful shared receipt releases it. Context loss terminates those
GPU owners. Explicit synchronous destruction drains outstanding target work
before refunding it; normal draw, resize and observation paths do not call
`finish()`.

The offline real-GPU fixture in `tests/web_sdk/display_target.js` runs in the
canonical Web harness. Four quarter-pixel openings remain visible after coarse
fill, complete fine coverage hides 24 rear meshes, and overlays remain unknown.
It also checks exact resolved/presented color, continuation after discarding the
default framebuffer without more terrain draws, budget refusal during resize,
failed-fence ownership through a later receipt, and complete teardown. The
existing source and package tests cover observation-only shared submissions and
failure receipts. These contracts establish this subsystem's correctness; they
do not establish scene-wide convergence or replace industrial application gates.

The source/standard-compressed contracts, canonical desktop/native/Wasm baseline
and all 26 planar checks pass with zero compiler warnings. Final full Web records
204/205 checks: flight settles with camera-current geometry and complete coverage,
but its 1.9428px endpoint exceeds 1.25px under terrain/texture capacity limits.
The two measured heap peaks match at 29,949,952 bytes; an earlier intermediate
trace failed by one 64-KiB page and is retained, not relabelled as passing.

The live Tianditu flight/roam runs finish with zero sampled blanks/missing textures.
Preparation takes 25.82s/15.73s and settlement 2.96s/4.89s; endpoint errors are
1.0904px/1.2246px. These are network-dependent bounded observations, not controlled
speed comparisons. Oblique preparation still fails at 30s, with planned 1.8384px
and unresolved displayed precision. Observation appears around 6.06s on 169
meshes; subsequent model/coverage epochs reach 375 meshes. The trace records 58
independent query advances, yet only 72/375 in the final epoch, with accepted
hidden membership changing from 64 to 8. The last five seconds still include 25
image uploads. This does not prove a deadlock or a false invalidation.

At that endpoint the display target consumes 40,504,320 bytes, and the shared
ledger holds 176,104,053 of 176,160,768 bytes. GPU imagery holds 62,215,272 bytes
while the planner still permits 271 targets from its local image-cache envelope.
Thus the next capacity contract must include display attachments, actual mesh
owners, UV output and complete replacement workspaces in one feasible working
set. Merely pricing a new target correctly does not make that full plan feasible.
Conservative local visibility and stable preparation remain required as well.
No package, precision, timing or memory threshold was loosened. An isolated
mutation removing the unknown-stencil pass misclassifies all 24 rear surfaces
behind a subpixel opening and is rejected by the new fixture.

Evidence and cleanup are under `viewer_verify_output/retained_display_20261013/`.
Only local18766 receives this development increment; server49 is unchanged.
Industrial release and the full thread objective remain incomplete.

### Imagery replacement admission before network production

The browser encoded-image path now prepares a complete prospective display
footprint before starting a new detail-image group. `imagery_draws.js` contains
one canonical cell-cut calculation shared by real display and
`imagery_candidate.js`. The candidate uses a private presentation and a metadata
view of the requested siblings as ready; it neither inserts fake cache assets
nor changes submitted blends. It includes every affected mesh's complete UV
footprint, including unchanged resident cells. Existing whole-mesh publication
and world-cell blending guards remain in force.

`PartitionGroups` borrows those immutable meshes and existing images while the
single cooperative pricing lane measures missing UV output. The image cache's
batch admission then reserves missing GPU images, the encoded/decode workspace,
all missing UV destinations and at least the largest serial UV input together.
It also protects existing required UV allocations. A failed shared-ledger
transaction starts no network request and leaves no partial image reservation.
The same ledger already includes terrain copies, display attachments and old
submitted resources; they are not credited as if a future replacement had
already released them. Local imagery and UV limits still apply independently.

Production, prepared ownership and display adoption are distinct lifetimes:

- A producing group owns unclaimed destinations and a reusable UV workspace.
  Its arrays and GPU uploads keep their existing completion receipts.
- Once every UV destination is GPU-ready, a prepared ticket retains its mesh,
  image and UV dependencies while the production lane and its unused workspace
  can serve another group. This allows image I/O to overlap later UV preparation.
  A group with no UV dependency needs no such ticket; its image reservations
  remain owned by the image cache after releasing the preparation lane.
- A ready ticket is consumed only when its images are GPU-ready and display
  preparation adopts a complete footprint for every participating visible mesh.
  The submitted partition cut then protects the resources. An incomplete mesh
  continues displaying its previous complete cut.

Source generation, immutable mesh membership, actual ownership and remaining
image demand validate preparation. A repeated compatible imagery plan does not
cancel it. Pause/reset and obsolete work cancel unstarted image promises, but
in-flight pricing, input, decoded pixels and GPU work remain charged through
real completion. Adding a newly visible sibling cannot piggyback on an existing
input's reservation: that input may grow only its own workspace, while the new
sibling requires a separately priced complete footprint.

This changes production admission, not the native selection ceiling. The
planner's local texture count still does not establish whole-scene feasibility
under the shared memory limit. Conservative local visibility, the complete
steady working set and product-level flight/oblique acceptance remain open.
The Canvas/HTMLImage path also retains its existing production strategy; this
increment does not claim that all platform adapters now share encoded-image
lifetime or admission semantics.

The deterministic renderer contract exercises one-byte refusal, old-display
retention, serial completion under competing allocations, compatible plan
refresh, pause cancellation, ready-UV ownership independent of image arrival,
and final teardown. Independent contracts cover UV-free group overlap and a
new sibling arriving after an input was already admitted. These run against
source and the actual standard-compressed package. Intermediate live evidence
exposed an unnecessary group-wide upload barrier; those failed traces remain
under `viewer_verify_output/imagery_output_20261013/after/` and `final/`.
The implementation now retains prepared ownership separately instead of
serializing the next producer on that image completion.

Final verification of this increment records a passing desktop/native/Wasm
baseline and source/compressed ownership contracts, zero compiler warnings, and
26 passing planar checks. The final full Web gate stops at 162/164 checks:
fixed-warmup measured heap peaks are 29,425,664 and 29,491,200 bytes. Its later
public navigation checks are not executed. The earlier `web_complete` run
reached flight but failed settlement, and `web_overlap` independently failed
heap plateau; none is a substitute for a passing final gate.

Separate local Tianditu checks under `verified/` complete roam with 17.298s
preparation, 3.431s settlement and 1.2246px displayed error. Flight and oblique
fail preparation at 30.09s/30.12s and never enter motion. Flight's planned error
is 1.2282px but its display remains at 300.8766px; its screenshot visibly retains
coarse areas. Oblique plans 1.6086px and has unresolved displayed precision.
Their shared payloads are 176,071,600/176,085,918 bytes against 176,160,768;
neither exceeds the ledger, but that does not prove timely completion. Flight
had passed the preceding increment's same-named live check and fails this one;
the network and intermediate working sets are not controlled, so this is a
failed current acceptance, not a quantified causal performance comparison.
Zero motion blank/missing counters in the failed preparations are not evidence
of continuous rendering: those trajectories did not start.

The final core is 542,249 bytes, advisory under the size policy. ABI20 Wasm is
189,938 bytes with unchanged hash. This milestone establishes joint production
ownership but does not close whole-scene planning feasibility, cold-start
convergence, Canvas/HTMLImage parity or heap plateau. Industrial acceptance and
the full architecture objective remain incomplete. Only the local18766 service
is updated; the bounded test clients are closed after verification.


### Complete candidate admission before boundary refinement (2026-10-13)

Boundary sampling proves which subsets of two immutable terrain cuts can be
mixed safely. Replacing both complete memberships atomically needs no sampled
edge comparison: no old/new interface remains. `MeshFrames.describe` now uses
an atomic membership group when neither identity nor a reusable native proof
applies. `admitProduction` first prices and admits the complete native, Worker,
host, GPU and inherited UV outputs through the existing transaction. Only a
refused complete candidate starts a credited native boundary task and attempts
its precise local groups. `MeshOutputPlan` still freezes the imagery footprint,
reserves destination storage before production, and retains images until the
presentation receipt. The renderer cannot publish a ready proper subset of the
atomic group. This can wait for more destinations than a fine proof would;
the benefit is avoiding whole-cut edge work for an already affordable candidate,
not a guarantee of lower presentation latency on every device.

The initial native-residency guard also rejected an otherwise feasible local
replacement when its complete target was already cached. Borrowing all target
entries made them non-reclaimable for that trial. Selection of a smaller group
releases the other target borrows, so only the selected cut's recalculated cost
can establish infeasibility. Both direct and Worker paths now defer that decision
to the existing per-candidate admission. A whole-cut membership proof never
permits native `select-groups`; the Worker requires its refined proof first.
Protocol v18 rejects mismatched host/Worker pairs; the C ABI20 is unchanged.

Real mesh contracts compare atomic membership against the union of independent
full-array boundary results. Partial proofs still compare exact groups, including
an indivisible mountainous boundary. Cached out-and-back setup exercises the
false refusal under native, shared and GPU pressure. Isolated restoration of
each early-refusal path fails; eager edge work also fails the admitted-cut
no-sampling assertion. Browser pixel coverage and full application acceptance
are validated separately; no resource budget, quality target, deadline or heap
plateau assertion is relaxed.

A preceding diagnostic (`viewer_verify_output/heap_workspace_20261013/`) proved
that equal displayed mesh IDs do not establish equal cached/intermediate work:
measured lap peaks were 29,753,344/29,884,416 bytes, while resident mesh cache
entries increased from 365 to 372 (15,658,500 to 15,958,800 bytes). Named growth
stacks reached `surface_replacement_plan::add_sides` via 65,536-byte allocations.
This changes attribution, not leak or performance conclusions: diagnostic binary
layout and timing differ. A prior per-allocation allocator inspection timed out;
its failed evidence remains separate. Both runs cleaned their owned processes.
Implementation evidence: `viewer_verify_output/candidate_admission_20261013/`.

Final validation passes desktop/native/Wasm and source/compressed contracts,
with zero compiler warnings, plus planar Web. The complete browser check is
206/207: old pixels survive a ready proper subset of an atomic replacement, and
both regions change only after the complete destination is available. Warmed
heap peaks match at 27,459,584 bytes; this one run does not prove long-term
stability. The public flight reaches its destination but fails 30s settlement
at 2.0773156px, with 68 target images, idle I/O and stable ownership. This remains
a capacity/quality failure rather than pending downloads.

Local Tianditu roaming passes at 1.2246112px (15.061s preparation and 2.305s
settlement). Flight and oblique time out in preparation after 30.020s and
30.036s without motion. Flight has no staged images but a pending draw and
159.046px reported display error. Oblique finishes the 375-item observation
sweep, accepts 63 hidden members, and still plans 1.6704px; 17 images remain
staged, with displayed error 4566.678px. These live worksets are not controlled
performance comparisons. The core package is 542,575 bytes under the advisory
size policy. ABI20 Wasm remains 189,938 bytes with SHA-256
`1228029beda3a2a9e8c829108931da1fe13225ab583179ff64b4de7c4f295d42`.
Local18766 serves this increment; no49 deployment. Shared target/transition
feasibility, HTMLImage/Canvas parity and P0–P4 application acceptance stay open.


## Shared Browser Image Production (2026-10-13)

Fixed-size browser globe imagery now separates source loading from shared
WebGL production. `adapters/webgl/produced_texture_store.js` owns complete
image/UV group admission, workspace credit, input cancellation, upload receipts
and recovery of the actual displayed cut. The browser factory selects either
`EncodedTextureStore` (streamed fetch plus bitmap decoder) or `ImageTextureStore`
(Canvas image API). `fetchTextures: false` selects the latter without retaining
a CPU recovery copy for every resident GPU texture.

Both paths charge final GPU destinations before starting I/O. The encoded path
keeps its existing bounded inputs and decoder lane. The image path funds one
declared-size decoded input for a serial completion path, permits at most two
inputs when affordable, and retains the image through the upload receipt. A
rejected upload can retry from that same owned image. A source switch cannot
refund images still held by an upload. On completion the image source is cleared
and the CPU reference released; context restoration re-enters normal source
scheduling, including fine displayed tiles absent from the new plan.

For a 256-square mipmapped RGBA texture the resident payload is 349,524 bytes,
compared with the old image path's 611,668 bytes including its permanent decoded
copy. Production still needs its pixel workspace, complete sibling destinations
and UV footprint. This does not expand the local or shared budget, ignore old
display owners, guarantee all scene targets can fit, or measure browser-internal
encoded caches/decoder memory. Arbitrary planar images and the default Mini
Program adapter retain their existing contracts; their complete lifecycle parity
and whole-scene target planning remain separate work.

Deterministic checks cover complete-group refusal at one byte below cost,
serial completion with a competing allocation, two-input backpressure, submitted
source replacement, upload retry, failed loading/dimensions and full retirement.
The existing complete image/UV production contract runs against both producers.
Real WebGL checks preserve PNG orientation/color and receipt-owned pixels,
release CPU inputs after completion, and reload an obsolete-but-displayed tile
after context loss with identical pixels. Restoring the old CPU-retention
condition fails the new regression. Evidence is in
`viewer_verify_output/image_production_20261013/`; full application acceptance
is recorded separately and is not established by these focused checks.

Final validation passes desktop/native/Wasm, source and compressed contracts,
and planar Web with zero compiler warnings. Full Web remains failed: 164/166
checks pass, then the unchanged heap plateau assertion observes measured peaks
26,345,472/26,476,544 bytes; later public navigation is not executed in that run.
The core is 542,608 bytes under the advisory size policy; ABI20 Wasm and Worker
v18 are unchanged. No heap criterion, budget, target or timeout was relaxed.

An independent flight fixture uses the same local data, route and budgets with
parent/current source bundles. Parent image capacity is 68 targets and its
endpoint plans/displays 1.9311px. The new capacity is 129: it plans 1.2436px but
only displays 1.3980px after 30s, with shared ownership at 91,621,756/92,274,688
bytes. Both runs fail acceptance. Work/cache histories differ, so this is not
a controlled latency improvement. The payload/capacity calculation and changed
remaining blockage are established; whole-scene convergence is not.

A diagnostic follow-up exposes a cross-owner recovery gap. Native idle meshes
are charged to one non-reclaimable `mesh-native` lease; only native-production
refusal explicitly sends `trim-native`. Image/UV shared-ledger refusal cannot
initiate this asynchronous refund. An explicit one-time trim, after flight
motion, releases 10,939,500 actual bytes (15,315,300 to 4,375,800 native bytes;
shared ownership 90,744,134 to 79,804,634). C++ removes only cache-only meshes
(`use_count()==1`), preserving submitted/borrowed resources. The diagnostic
reaches 1.2436px but still reports `terrain-budget`, not full terrain readiness.
A preceding diagnostic completed without triggering any trim at all, so success
alone does not establish causation or stability. Both traces are retained.

The next architecture step is pressure-driven asynchronous reclamation shared
by native, image and UV producers: coalesce requests, keep existing holds until
an actual Worker refund, avoid retry loops without new reclaimable ownership,
and retry the original complete admission. A fixed timer, clearing all caches
after every camera change, increasing budgets, or treating expected refunds as
spendable credit is not the proposed production solution. Shared target/old-cut/
transition feasibility must still be planned together; this increment does not
implement that coordinator.

Local Tianditu roaming completes at 1.2246px (15.006s preparation, 3.474s
settlement). Flight/oblique fail 30.132s/30.047s preparation before motion, with
13/22 staged images. Their reported display errors are 326.151px/18,266.712px;
these failed preparations do not establish motion continuity. Local18766 is
updated; 49 is unchanged. Industrial acceptance and the full goal remain open.


## Shared Asynchronous Resource Reclamation (2026-10-13)

`ResourceLedger` now reports a failed shared-budget admission to the portable
`ResourceReclamation` coordinator. The deficit is computed after pricing all
legal synchronous victims, but those victims are not partly evicted when the
complete admission fails. Concurrent pressure requests are coalesced; remote
owners are asked to release only the remaining shortfall. No predicted refund
becomes credit. Existing native allocation observations and completion receipts
remain the authority for changing ledger bytes.

`NativeMeshBudget` registers the native owner with this coordinator. Direct Wasm
and the Worker trim only cache-only meshes, preserving candidate, display and
other native borrowers. The trim target is calculated at execution from current
payload, rather than from a potentially stale pre-RPC snapshot. A successful
partial trim leaves the remaining idle cache available for later pressure; a
zero-refund attempt is not repeated within the same native operation revision.
The revision advances at native allocation/ownership operations, conservatively
including an operation that may leave ownership unchanged. Trimming itself and
unrelated image/cache churn do not advance it. It is not a claim of exact mesh
identity or an absence of all redundant scans during active topology work.

Worker protocol v19 carries that monotonic revision and returns actual reclaimed
payload bytes. Missing/regressing revisions reject the Worker. The C ABI remains
20 and the Wasm binary is unchanged. Owner teardown unregisters future work;
in-flight ownership still ends through the existing actual completion or Worker
termination path. Diagnostics add `resourceMemory.reclamation` with pending
state, owner count, attempts, failures and reclaimed payload bytes. This is
payload accounting, not a reduction in Wasm linear-memory length or process RSS.

Native producers await the same coordinator after refusal; uncontended direct
Wasm admission retains its synchronous path. Image producers treat a pending
refund as temporary backpressure rather than immediately coarsening the display.
Completion wakes another complete admission attempt even after a no-op result,
so actual permanent limits remain reportable without a retry loop.

Contracts cover atomic refusal with synchronous victims, coalesced delayed
Worker receipts, partial trimming, multiple owners, no-op epochs, cancelled
providers, failures, and retained display resources. Real direct Wasm and Worker
fixtures create idle native cache, apply pressure from an image allocation and
verify both the actual refund and protection of presented meshes. Removing the
pressure notification fails that real-Wasm contract. Evidence is under
`viewer_verify_output/native_reclamation_20261013/`; complete application and
heap acceptance are recorded separately.

Validation: desktop/native/Wasm, source and actual compressed-module contracts,
and planar Web pass with zero compiler warnings. Full Web is 164/166: the strict
heap plateau fails at 27,394,048/27,525,120 bytes after fixed warmup, before public
navigation. The core package is 544,789 bytes under the advisory size policy.
Independent offline flight completes with imagery at 1.2436px but terrain still
limited. Offline roaming reaches an idle 5.9712px cut despite reclaiming 8,279,700
native bytes; oblique preparation also times out. This is evidence that the
missing reclamation path is real but is not complete-scene feasibility.

Local Tianditu roaming reaches 1.2246px after 15.289s preparation and 2.173s
settlement, with 46 motion samples and no sampled blank/missing imagery. Flight
and oblique fail preparation at 30.034s/30.005s before motion, still displaying
159.046px/2,283.339px with 3/19 staged images. Neither invokes shared reclamation;
image/UV/GPU publication work remains pending. No speedup or continuity claim is
made from those failed preparations. The unchanged deadlines/quality/heap gates
remain required. Local18766 is updated, test-owned traffic is stopped, and
whole-scene planning, publication/visibility and platform parity remain open.

## Independent Bounded GPU Submission Lanes (2026-10-13)

The previous single submission slot blocked admitted image/UV uploads until an
unrelated display completed. The last local flight trace had draw-receipt p95
303.7ms versus resource-only p95 16.3ms. Those are instrumented browser
measurements, not a hardware throughput claim. Desktop `texture_manager` queues
uploads while binding textures; it does not place a host-side completion wait
before every upload. Web retains explicit validation and ownership receipts.

`SubmissionQueue` now admits at most one display batch followed by one resource
batch. An upload can be issued while the display receipt is pending. It still
publishes only after its own fence and allocation validation, never from the
preceding display receipt. There remains only one allocation batch for GL error
attribution. Another camera draw waits for the bounded queue and uses the latest
camera. Destination/workspace admission, byte/object upload limits and display
coalescing are unchanged; this is command overlap, not parallel GL execution.

Retained-depth observations wait for the display's own receipt. Its completion
wakes the observation lane even when an intervening upload consumed the resource
wake, so pipelines cannot strand visibility scans or refund their storage early.
Context loss and teardown cancel both batches. Diagnostics report batch count,
resource-lane occupancy and aggregate pending allocation bytes.
Receipt wait timings are elapsed host observations from each fence insertion;
overlapping waits include earlier queued work and must not be summed or treated
as isolated GPU execution times.

Controlled renderer tests hold the draw fence open, complete UV production,
verify uploads are issued but not published, then signal the draw and upload
independently. Other tests cover error validation, cancellation, context loss,
unchanged-frame suppression, latest-camera coalescing and retained-depth wakeup.
The isolated mutation disabling overlap is rejected by the delayed-draw UV test.
Actual WebGL checks retain the existing pixel, fade and context-recovery proofs.
Evidence is under `viewer_verify_output/gpu_lanes_20261013/`; application and heap
acceptance remain separate from these submission contracts.

Desktop/native/Wasm, source/distributed contracts and planar Web pass without
compiler warnings. Full Web is 164/166: actual GPU color, recovery and local/
atomic terrain publication pass, but the unchanged strict heap plateau fails
at 27,656,192/27,721,728 bytes. Old GPU fixture assumptions were replaced with
explicit held submission boundaries; no quality, timeout or warmup was relaxed.
Core size is 546,075 bytes, advisory. Independent offline flight reaches 1.2436px
imagery while terrain remains limited; roaming stops at 5.3589px and oblique
preparation times out.

Live Tianditu roaming passes at 1.2246px with 15.237s preparation, 0.887s
settlement and 71 motion samples without sampled blank/missing imagery. Flight
and oblique still fail preparation before motion at 30.005s/30.027s, with 4/8
staged images. Flight display error is 285.614px; oblique error remains unknown
and its plan is 1.6086px. All three traces use the two bounded batches. This
confirms overlap, not an overall performance resolution or causal speedup.
Shared working-set feasibility, oblique visibility, heap stability and platform
parity remain open. Local18766 is updated and test-owned automation is stopped.

## Bounded offscreen dependency proofs (2026-10-13)

A fixed-camera capture on `85baaea` recorded eight visibility restarts. Replaying
the captured meshes and canonical before/after UV coverage with the production
source-UV boundary rules at four MSAA samples removed no screen coverage from
the affected meshes. The initial diagnostic used different outer-edge clipping
and is not valid evidence; `visibility_dependencies_20261013/raster_exact` is
the corrected replay. This is a coverage check, not a scene timing comparison.

The fast block proof remains bounded to 128 projections per observation. For
unknown cells, `sdk/js/terrain/visibility_footprint.js` clips immutable triangles
to the UV cell and an expanded homogeneous frustum. Error allowances precede
clipping, cover Float32 coordinate cancellation and storage, and retain a
physical pixel rim. A surviving polygon or invalid input remains unknown;
backface rejection is not used. Each generator step visits at most 64 triangles.
In the captured input, 27 of 30 queried cells can be proved offscreen; three
remain conservatively unknown despite the raster replay showing no samples.

`adapters/webgl/visibility_proofs.js` owns at most eight pending proofs and 512
completed boolean results. Results use weak model identities and do not retain
mesh payloads. Pending work borrows the existing mesh ownership charge and
releases it on completion, cancellation, eviction, pause or context destruction.
Camera, viewport, source generation and immutable scene changes clear the epoch.
Ordinary imagery coverage changes preserve compatible work. The renderer's
existing background preparation entry advances at most eight generator steps
and yields after a cooperative 2ms allowance; it does not wait for a display or
GPU receipt, allocate another mesh, or create a timer/query/fence.

An unfinished proof never preserves old depth evidence. The first uncertain
coverage loss still revokes it; subsequent compatible coverage changes can reuse
a completed proof. Actual visible loss continues to invalidate the sweep. This
reduces repeated conservative invalidations without making desired or unsubmitted
geometry an occluder. Whole-scene resource feasibility and endpoint convergence
still require application evidence; this mechanism alone does not prove them.

Pending proofs prevent `ready`/`resourceStable`/`quiescent` and are reported as
`quality.visibilityProofsPending`. Final live flight and roaming pass bounded
checks; oblique still fails preparation with four cached proofs and an incomplete
sweep. Proof after a first loss does not prevent that loss from revoking evidence;
the next publication design must evaluate coverage before adopting the new UV
footprint. Final offline Web also exposes a terrain continuation loop during
available-workset warmup (frozen input, exhausted budget, no pending priority or
mesh groups). These remaining dependencies and the full validation results are
recorded in the current productization and release guides.

## Terrain continuation follows runnable work (2026-10-13)

`lod_cut::budget_exhausted` requests another bounded work slice; it is not a
report that the last call took longer than its time allowance. The controller
records unfinished coarsening/refinement and interrupted recursive dependencies
before restoring attempted, blocked candidates and building the complete cut.
Cut construction alone cannot create a continuation. Pending priority/height
work retains its existing continuation, and record arrival still invalidates
the affected priorities. This preserves the runtime's event-driven I/O wait
without changing the C ABI layout, update allowances or requested precision.

The confirmed idle cut is retained even when its precision is not converged
because data is missing. Otherwise a zero-topology-credit preparation after a
completed background step reclassifies waiting neighbour dependencies as
budget exhaustion. Reuse requires unchanged camera, resource and admission
revisions, no pending priorities, and a preceding step without topology changes;
a newly changed cut still receives its final convergence pass. A 55-record-key
fixture reduced from the failing frozen Web view exercises the alternating
advance/prepare path without a clock limit and checks wakeup on record arrival.

The old unconditional final clock check could continuously regenerate the same
cut while waiting for records. A controlled clock import reproduces that failure
in the actual Wasm engine, verifies parking with missing root and detail records,
and checks both a genuinely interrupted scan and refinement after data arrival.
Desktop `terrain_model_thread::run()` also distinguishes available fetcher data
when yielding, but remains a background loop; the SDK uses host event wakeups.
This fix does not bound the cost of cut construction itself or close the separate
imagery visibility/publication and whole-scene budget dependencies.

## Coverage proof precedes UV adoption (2026-10-13)

The renderer's `preparePartitions()` asks the browser visibility observer for a
publication guard. It applies only to the current immutable terrain and camera,
outside interaction and terrain handoff. Equal coverage and additions pass the
fast path. A proposed loss that the shared block budget cannot prove irrelevant
starts an incremental triangle proof; existing partition draws stay adopted
until the result arrives. GPU partition readiness alone does not permit adoption.

`VisibilityProofs.checkCoverage()` returns true for preserved coverage, false
for visible/unknown loss, and null while a proof is pending or its queue is full.
One job accumulates every required cell for one mesh proposal, so more than 512
missing cells do not compete for 512 independent cached certificates. Its key
includes weak immutable-model identity, origin and canonical before/after trees;
results carry no mesh, and jobs borrow existing accounted mesh ownership. The
eight-job, eight-step and cooperative 2ms bounds remain unchanged. Completing
either outcome wakes rendering; false permits adoption followed by mandatory
post-submission invalidation rather than permanently holding old imagery.

The post-submission observer remains authoritative. It adopts the newly verified
coverage signature even after completing its sweep or while waiting for a query.
Otherwise eviction of a certificate for an already-accepted historical loss
could revoke unchanged current coverage. New camera/model/source epochs retain
normal invalidation and cancellation. This ordering neither makes unsubmitted
geometry an occluder nor solves scene-wide budget and precision feasibility.

Contracts exercise the real renderer adoption and resource-preparation entries,
large proposals, both proof outcomes, obsolete-camera cancellation and ownership.
Three isolated bypass mutations fail. Full Web reaches an idle but still limited
16.5127px oblique cut; live Tianditu still times out with changing terrain and no
completed proof. These remain failed application checks, recorded in the release
and productization guides; no quality or deadline threshold was relaxed.

## Native immutable UV ownership (2026-10-14)

Regular cylindrical CBDAM fragments have eight exact UV layouts for each patch
dimension. Certification requires an integer lattice on one cylindrical face
and an exact corner-layout match. Matching only corners is insufficient: odd
dimensions and deep grids can truncate interior samples. Uncertified and planar
fragments have independent UV resources under the same ownership contract.

Preparation attaches an empty UV identity without allocating its payload. The
native production quote counts each missing position array and each missing UV
array once. Position-only production uses the original height/vertex arithmetic;
UV production fills a separate array only after funding and publishes it only
when every sample succeeds. Full-surface/boundary producers remain independent
references for bitwise coordinate verification.

Mesh owners, including candidates, displayed cuts and native loans, share the
immutable array. The registry is weak; it neither extends lifetime nor refunds
data held by an unmaterialized successor. Cache bytes count each UV once. A
reclamation quote can include UV only when every mesh owning it is a victim;
eviction refunds positions first and UV only on its actual last release.

This is the native stage of end-to-end sharing. ABI 25 and Worker protocol 28
still provide a complete UV view per mesh. Worker/host copies and GPU buffers
remain physically separate and must retain their full charges. Their publication
contract must gain independent UV identities, destination credit and lifetime
receipts before sharing those resources or reducing the visible-fragment budget
from its current 20 bytes per vertex. Native savings alone do not justify a
higher terrain cut, different seam proofs or a claim of industrial latency.

## Absent detail is a service fact (2026-10-13)

The terrain service serializes problems as `{"error":{"code":...,"message":...}}`.
The SDK had checked a top-level `code` when handling detail HTTP 404, and its
mock used the same incorrect shape. Consequently real `patch_not_found` replies
entered failure suppression instead of the existing confirmed-absence path.
A bounded capture contains 57 such replies; their envelope matches the current
C++ service. The client now reads `error.code` for ArrayBuffer, text and object
responses. Root failures, unknown/malformed problems and other statuses cannot
authorize absent-detail refinement.

`terra_no_data_record` records authoritative absence separately from a transport
failure. CBDAM uses zero residual with inherited height data and preserves the
parent's data level and spacing. Existing sparse-terrain contracts exercise that
native behavior; the new service and client checks close the wire-format gap.
The former client fails the actual-envelope regression. This correction does
not imply that every oblique view fits its resource or source precision limits.
