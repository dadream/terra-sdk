# Fixed Beijing oblique control

This complements the Tai'an desktop/SDK scheduling oracle and joint-capacity
route. It freezes the larger Web demo view that previously needed more than
30 seconds on the live service:116.5623,40.74863; range9567m; heading14.5°;
tilt76.3°;1280×757 pixels; terrain/imagery error1.25px. The FOV deliberately
matches the demo's existing `30 * (3.14 / 180)` value, not a rounded replacement.

```bash
python3 scripts/benchmark_static_view.py \
  --wasm workspace_old/site/assets/terra_sdk.wasm \
  --tile viewer_verify_output/terrain_capacity_20261022/hardware/site/tile.png \
  --browser viewer_verify_output/vertical_scale_20261016/hardware_chrome155/chromium.sh \
  --output viewer_verify_output/static_view_NEW
```

The command generates an immutable site from the current SDK, then runs one
fresh Worker browser and one fresh Direct browser. Use `--repetitions 3` for
timing comparisons; order alternates between repetitions. `--backend worker`
or `direct` narrows a diagnostic. Port18766 is forbidden. The manual service is
not rebuilt, restarted or used. Evidence must be written to the mounted test
directory, and an existing output directory is never overwritten.

Both adapters fetch/compile the same Wasm inside the measured viewer creation.
`createdMs` separates startup from later convergence; the entire timed duration
still includes startup. DOM scripts and terrain fixtures load before timing.
The SDK uses real WebGL, production terrain/imagery scheduling, actual256px PNG
fetch/decode/upload, and its normal GPU visibility mechanism. Every external
image key receives the same local PNG under the nominal Tianditu grid. This
does not measure real imagery content, WAN latency or mobile performance.
Unknown terrain keys fail; there is no live fallback or fabricated404.

Default capacity is asserted as64MiB terrain selection and768MiB shared managed
ownership. To evaluate another capacity, pass `--terrain-mesh-bytes` and/or
`--managed-bytes`; these are the normal public instance options. They do not
relax precision, change the view or bypass allocation accounting. The report
keeps effective capacity, selected sets, Native cache bytes, ledger high-water,
capacity reductions and error. Cache residency can depend on history even when
the final spatial sets match. Ledger bytes are not total process/GPU-driver RAM.

The original convergence criterion remains30 seconds. The default60-second
observation preserves the state at that deadline and can collect a later
result; it does not extend acceptance. A ready result requires the current
camera, error targets, complete coverage, idle requests/terrain/partition/GPU
work and250ms of unchanged presented identity. Capacity/data-limited endpoints
do not pass. `postCreation` phase counters begin after viewer creation; the
last complete plan timestamp can belong to a later model than earlier plans.
It can also repeat a cached result. `firstCompleteForLastMeshMs` records the
first accepted complete current-camera plan after the last mesh publication
began; a plan supplied inside that publication may precede `lastMeshMs`.
Neither timestamp alone measures exclusive computation or a critical path.
RPC durations overlap with each other and with rendering; never sum them into
a critical-path explanation.

`comparison.json` records literal differences in terrain, internal imagery,
source targets and presented images. A timing run with different final sets is
not a like-for-like improvement. A comparison with accepted depth occlusion is
marked ineligible for the unoccluded set comparison. Intermediate publications,
cache occupancy and asynchronous ordering can still differ with identical final
sets. Use repeated runs and phase/CPU profiling before attributing latency.

Exit0 means collection and mandatory cleanup completed, including timeouts of
the convergence criterion. Read `settled`, `withinOriginalDeadline`, precision,
set differences and `receipt.json`; `sdkProductAccepted` always remains false.
Runtime/input/cleanup errors fail the command. Every sample closes its viewer,
producer, browser/profile and temporary server; frozen asset hashes are checked
again after collection. This benchmark does not replace Tai'an's independent
desktop reference, moving-camera tests, pixel validation or device acceptance.
