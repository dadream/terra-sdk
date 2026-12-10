# Desktop Web performance replay

Run from the lightweight worktree on the workstation. Set `WEB_SDK_BROWSER_BIN` to the hardware Chromium launcher. The harness verifies the test-output mount, release asset hashes and the SHA-256 of stored input bytes. The benchmark opens a loopback WebGL2 viewer at 1280 × 757, DPR 1. Each process owns a fresh browser profile. Warm runs first exercise the whole route in the same viewer and return to the initial camera.

The runner creates the disposable Chromium profile on `/dev/shm` tmpfs. The evidence, sealed inputs and ledgers stay on the mounted data volume. On exit the workstation runner verifies container ownership by the profile bind mount, closes any remaining test container and verifies that the profile is gone. `run.json` records the profile path and cleanup result, including a failure or interruption. Use the same runner and browser launcher for both arms of a matrix.

When running the harness from an isolated worktree, set `TERRA_WEB_PERFORMANCE_OUTPUT_ROOT` to the existing mounted `terra-sdk-lightweight/viewer_verify_output`. The benchmark and its matrix child processes use that same mount and hardware lock. Run `freeze.py` from the mounted lightweight worktree.

## Acquire and freeze

Choose a new directory on the mounted volume. Capture uses the data routes on the workstation's existing port 18766. A fetch error fails the acquisition and never becomes frozen terrain NoData. Recording directories, raw provider imagery and SQLite databases remain on the local test volume.

```bash
mountpoint -q viewer_verify_output
bench=$(mktemp -d "$PWD/viewer_verify_output/web-performance.XXXXXX")
for route in W1 W2G W3; do
  for source in blue-marble tianditu-img-c; do
    python3 -B tests/benchmarks/web_performance/run.py --acquire \
      --inputs "$bench/capture.db" --route "$route" --source "$source" --execution worker --group J
    python3 -B tests/benchmarks/web_performance/run.py --acquire \
      --inputs "$bench/capture.db" --route "$route" --source "$source" --execution worker --group T \
      --record-geometry --geometry-dir "$bench/geometry-$route-$source"
  done
done
python3 -B tests/benchmarks/web_performance/freeze.py "$bench/capture.db" "$bench/replay.db"
```

T preserves the original source's native anchor-depth demand and GPU pool limits. It uses two permanent 256-pixel solid roots. Geometry recording is an untimed preparation pass; it reads the actual WebGL vertex buffers, native anchors, source mappings, UVs, visibility flags and projection metrics. Only a completed recording without missing HTTP inputs receives a reference receipt. I loads this geometry before timing, replays stored vertex and metric bytes, and checks that native terrain request and exchange counters stay fixed. The reference records which cut each view used. Review the camera distance to the reference, terminal precision and projected-only restrictions before using a run for acceptance. During J the public SDK controls geometry, imagery and camera motion.

## Measure

```bash
for group in T I J; do
  python3 -B tests/benchmarks/web_performance/run.py --inputs "$bench/replay.db" \
    --route W1 --source blue-marble --execution worker --cache cold --group "$group" \
    --geometry-dir "$bench/geometry-W1-blue-marble"
done
```

Use `--release` for a locally staged candidate. W1 dispatches trusted CDP wheel packets against an absolute 60 Hz schedule. Its odd-height canvas has a half-pixel CSS offset so the actual integer mouse coordinates fall precisely at its centre. Every listener records its delivered anchor. Controlled W1 starts with the 6,563.063 m orbit target height observed on the real route. With the zero-height starting pose, the default ground guard raised the target by different amounts depending on which wheel packets were coalesced near its 20 km activation height. Fixing the measured target pose allows equal-quality comparisons. The product-quality W1 variation and the deployed product check retain the zero-height starting pose and default guard. The C group draws directly in a wheel listener for input-latency calibration. With the workstation's owned hardware Chromium wrapper, `--group C --headed --native-wheel` drives X11 wheel notches inside the private Xvfb display. The W1X route accounts for native notch amplitude and provides the physical SDK timing case. W2G uses public arc flights from Beijing to Guangzhou and back, with four seconds per leg and 14 km camera range at both endpoints. Capture and verify route-specific terrain masks and imagery colors before timing. W2 uses the existing Beijing–Paris stress route and has its own fixture and results. W3 uses the existing Beijing oblique reversal. The controlled network profile defaults to local delivery. Use `--rtt-ms` and `--kbps` to add a per-request delay and a shared bandwidth limit during offline replay.

Each printed output directory contains the route digest, release ID, CPU, GPU, browser version, response inventory, input/submit times, cuts, HTTP timings, task waits, frame metrics, screenshots and cleanup result. `run.json` and the process exit code describe harness execution. Compare the performance goals using `analyze.py RUN_DIRECTORY ... --output REPORT.json`. Check missing measurements and raw phase results alongside the summary. Source-limited close views and unsatisfied targets retain their actual error and timings.

The hardware matrix requires Chromium's hardware compositing and WebGL features plus a verified hardware renderer on the measured WebGL 2 context. Chromium can report the features as enabled even when a context falls back to llvmpipe. Such a run is rejected at admission and cannot qualify through an archived matrix entry.

Use `--route W2GB --group I --source blue-marble` for the 1,200 km Beijing–Guangzhou route with 30° tilt. It uses its own sealed geometry and reference colors and requires the 1.25 px imagery target at both endpoints.

Use `oracles/qualify_isolated.py --fixtures FIXTURES --output MATRICES --baseline BASE --candidate SDK --browser CHROMIUM` for the 40 independent cells. The fixture plan pins the archive, geometry receipt and route digest for each route, group and source. Include the W2GB imagery fixture for both execution modes and both cache conditions. All signed inputs and ledgers live on the mounted test volume. Add `--plan-only` to validate and display the commands. A subset selected by route, group, source, mode or cache uses the same ledgers when the rest of the suite runs. Pass the ledger directories to `oracles/release_report.py` to assess the candidate.

The release report includes distributions across trials for the measured renderer frame count and each trial's renderer P95 and P99. It lists completed timing metrics whose variation exceeds 10%, even when every individual trial met its absolute deadline.

The qualification launcher checks permission to bind an ephemeral loopback port before opening a trial ledger. The offline replay server serves the sealed fixture on that interface.

Use `oracles/run_queued_replay.py` with the same arguments as `run.py` for individual headed offline runs. `--queue-seconds` limits the wait for the shared hardware lock. `--replay-seconds` starts after the lock is acquired. Queue expiration does not launch a browser or produce a measurement.

Imagery replay checks the permanent root keys before timing. When the keys differ only by height revision, the runner recomputes projection metrics with the selected release's projector and compares the resident WebGL2 positions, layouts and metrics byte for byte. The measurement records the proof hashes with the matching result. An unmatched root causes the replay to fail before measurement.

The zero-delay timer probe forwards the scheduler arguments, including the SDK's requested priority. Its per-phase wait distributions distinguish background and default priority. This applies to wheel gestures and public animated flights. Older probes that omitted the priority argument measured default scheduling even when the SDK requested background work.


For release trials, supply the verified geometry directory to each group. After the timed phase, the harness renders a coverage mask using the submitted GPU buffers and checks each selected texture key against its bound handle. The reference receipt hashes masks, geometry bytes and membership. A comparison reports missing pixels and differences in the camera and topology separately from timing. A run can finish and still fail a performance or quality gate. Reuse a sealed input store for an A/B matrix. Set `--baseline`, `--inputs`, `--geometry-root`, `--output` and `--browser` on `matrix.py` for two conditioning runs followed by ten measured runs per cell. Supply `--candidate` to alternate two releases, with the same twelve runs for each release.

For the separate fixed B2 gate, set `LIGHTWEIGHT_TEST_RELEASE` to the staged candidate; the original package verification still checks its manifest and payload hashes.

Joint stress variants use `--variant cold-flight` or `--variant reverse-flight` on W2G or W2 and `--variant switch-source` on W1. The reverse-flight variant returns to Beijing from mid-arc. `--variant product-quality` uses the viewer's default quality settings. The additional `--route taian` sample reuses the existing two logarithmic zoom ramps at the common 1280 × 757 viewport. Compare each variation independently.

Run `python3 -B tests/benchmarks/web_performance/oracles/verify_joint_flight_coverage.py` with the same headed J flight arguments to check each successful submission. It compares coverage of the submitted meshes with the permanent terrain roots at that camera and checks the imagery handles, flight path, signed endpoint images, and cleanup. Record the first root submission and start of movement separately for cold-flight coverage. The extra framebuffer readbacks change frame timing. Keep the coverage report alongside a run with the unmodified timing harness.

The same coverage command accepts standard W1X and W3 joint replays. For W1X, it checks trusted input at the frozen canvas point and the displacement and order of each directional wheel burst. For W3, the diagnostic visits and checks every frozen heading in sequence when framebuffer readback delays a callback. Use the ordinary replay for frame latency under the signed input schedule.

For cold-flight timing diagnosis, run `oracles/verify_cold_flight_timing_boundaries.py` with the same headed J arguments, `--variant cold-flight` and `--cache cold`. It records the public request, started, first-progress and arrival events without adding framebuffer reads. It keeps the original request-to-arrival result and reports startup and actual-motion frame distributions side by side. Use the unmodified replay for the strict timing result and the coverage verifier for the separate per-submission check.

Use `oracles/verify_source_switch_coverage.py` with `--route W1X --group J --variant switch-source --headed --native-wheel --wheel-default allow` for each switch direction. Pass the target source as `--source` and its signed reference as `--geometry-dir`. The initial source reference lives beside it. The report verifies the first submitted new-source texture bindings, all four reference views, and cleanup. Obtain timing qualification from a separate replay.

For a physical one-frame test, `--route W1X --native-wheel --headed` uses native 120-pixel notches, measures the delivered displacement, and reaches the same 17.08 km endpoint as W1. The driver waits for the signed bursts to arrive before settlement. With a sealed store and valid geometry receipt, add `--record-colors` to an I run to freeze the centre and four edge patches from a stable rendered reference. Later I/J trials check the reference image hash and compare the mean RGB of each 5 × 5 patch. Maximum allowed channel difference is six 8-bit levels.


The I fixture preloads the recorded vertex, cell, index and UV buffers through the release's normal GPU admission before timing. It includes those bytes in the geometry and total GPU caps. The frozen root keeps every endpoint's visible geometry resident. Where necessary it retains complete intermediate meshes in the remaining space and uses a view-restricted cut only at its recorded pose. Root fallback uses a complete recorded root with the same position-buffer identities as the permanent root. Both CPU layout and mesh preparations require a frozen capture. The result includes the funded byte count, subsequent geometry uploads and attempts to prepare live terrain. An I result requires a resident archive and zero for both counters. Source acquisition runs, incomplete frozen response inventories and missing reference colors are retained as diagnostics.

For the optional untimed B2 tile audit, set `LIGHTWEIGHT_B2_TILE_AUDIT=1` and the documented 200-second B2 timeout. The ID framebuffer measures which submitted draw/quadrant pairs actually wrote visible pixels at both endpoints.

Use `node tests/benchmarks/web_performance/oracles/texture_density.js GEOMETRY_DIRECTORY PHASE` to estimate terminal texture demand independently from the measured package. It checks the recorded GPU buffer digest, camera and terrain revision, projects and clips the actual run's triangles, and derives a directional texel bound for each drawable quadrant. The result separates imagery source ceilings from terrain anchor ceilings, includes permanent roots, and quotes the steady GPU buffers and full RGBA mip chains. It excludes in-flight work and fade overlap.

Save that result as JSON and pass it with the same geometry directory to `oracles/anchor_pixels.js` under Node. This untimed check depth-tests the projected triangles at pixel centres and reports how many visible samples actually exceed the target at the anchor ceiling. The B2 ID audit also records the visible quadrant keys for comparison with the hardware rasterizer. The pixel probe reports top-left image coordinates.

Append `--all` to compute texture demand for all visible pixel centres, price visible geometry, mip chains and permanent roots, and export the complete set of visible quadrant identities. Compare that set directly with the same pose in the hardware ID audit.

Offline trials load every verified response into the local fixture server's memory before input replay. The `replayRamBytes` field measures that fixture, outside the SDK process. The frozen file stays on the verified data volume. DNS, TCP connect, request start and first byte are archived to distinguish browser queueing from delivery time. A harness source change while waiting or running invalidates the trial.

Use `--profile-actions` for a separate diagnostic replay. The `actionTimes` table records the count, total duration, longest call and count above 2.5 ms for each pipeline action and selected WebGL calls by phase. A WebGL call is part of the enclosing upload time. Instrumented runs are excluded from qualification.

Inspect slow display intervals from a completed replay with `python3 -B tests/benchmarks/web_performance/oracles/slowest_frames.py RUN_DIRECTORY`. The report uses the renderer trace's calibrated clock to show overlapping tasks, their CPU times when present, and the actual SDK submissions in each interval. Two distinct submissions in an interval can belong to different input deadlines.

For Blue Marble, an all-L7 visible pixel mask can establish the source ceiling at a wheel or flight endpoint. A timed ceiling requires the current view, a completed 250 ms hold, the ordinary endpoint deadline and a passing pixel reference. The matrix reports these runs separately from qualification at 1.25 px.

Read a running or completed matrix with `python3 -B tests/benchmarks/web_performance/oracles/matrix_report.py MATRIX_DIRECTORY`. The report keeps conditioning runs out of timing distributions, counts incomplete attempts, and lists per-phase failure reasons. It reports the variation across trials in terminal time, first imagery detail and median input latency where applicable. The per-phase fields `sampleComplete` and `timingsRepeatable` separately report sample coverage and repeatability. A consistently slow series can have repeatable times while failing qualification. `trialInputP95Ms` gives the distribution of per-trial event-to-submit P95 values, `missedDrawableFrames` sums events that missed their next drawable frame, and `trialAtomicMaximumMs` gives the distribution of each trial's slowest background step. Qualification requires all ten measured trials, two conditioning trials, matching package and input identities, passed quality and timing checks, and a coefficient of variation of at most 10% for the reported primary timings.

For standard W2G, W2GB and W2 flights, the report checks submitted camera coordinates along the requested great-circle arc in both directions. It records the fraction covered per update, lateral deviation, and the longest interval between changed targets. Repeated submissions of a stationary camera do not count as camera updates. The endpoint reference and the frame-time budgets are evaluated separately.

For one release, run `python3 -B tests/benchmarks/web_performance/oracles/release_report.py PACKAGE_DIRECTORY MATRIX_DIRECTORY [MATRIX_DIRECTORY ...]`. The report covers 12 terrain cells and 28 imagery cells, including four W2GB Blue Marble imagery cells. Supply matrices for the same browser, current harness and package. Each included cell must come from one matrix, and its route digest must match the configured trace. The report retains both packages’ phase metrics and counts qualification at the Blue Marble source ceiling separately. Qualification requires complete valid measurements for the control as well as passing candidate measurements. A completed candidate without a complete control is shown as awaiting-control. Cells without a supplied matrix appear as unmeasured. Use `matrix_report.py` to inspect W2 stress results.

Run `python3 -B tests/benchmarks/web_performance/oracles/verify_flight_coverage.py` from the benchmark worktree with the same release, browser, input, group, source, execution, cache and geometry arguments as the standard offline replay. W2G, W2GB and W2 sample five points on each flight leg. W3 samples five submitted headings during the oblique reversal and records the requested tick and actual camera. Each sample compares the submitted draws with all permanent roots at that camera and counts missing ground pixels, wrong-source pixels and pixels above L0. When comparing two W3 releases, match the ticks and cameras and inspect the detail counts. Use the uninstrumented replay for response and convergence timing.

The desktop matrix uses a headed browser for every route. Each replay records Chromium's GPU feature status after the canvas replay. The harness digest includes the browser launcher and navigation scenarios. The matrix admits a trial only when both GPU compositing and WebGL report `enabled`. A hardware WebGL renderer can still use software composition with synchronous readback. Keep standalone headless runs as separate diagnostics.

Standard offline terrain, imagery and joint replays capture Chromium's renderer-main-thread tasks. Two page-clock marks align those tasks with animation timestamps. For each active wheel or camera motion, the report sums the time occupied by top-level tasks in each display interval and checks the Worker or Direct frame budget. Each synchronous draw in that interval must be accounted for on the same renderer thread. The compressed trace, clock anchors and per-frame durations are retained in the run folder. Frame-clock callback costs remain separately available as `frameClockTickMs`. Earlier runs without renderer-task evidence can still be inspected for their original measurements.

For the separate B2 oblique flight in `scripts/verify_lightweight_surface.sh`, set `LIGHTWEIGHT_B2_RENDERER_TRACE=1` with the frozen navigation inputs. This enables headed hardware measurement, saves the same renderer trace artifacts and adds `rendererFrameBudget` to `report.json`. `rendererFrameBudgetStatus` is `unverified` when the run has no valid renderer trace. Compare the full flight renderer budget and the post-flight convergence and background step gates independently.

For each measured W2 or W3 leg, the matrix also reports in-flight submissions, the longest submission interval, gaps exceeding two 60 Hz periods, and intervening animation callbacks. W3 checks the rendered camera headings against all 249 requested samples in order, including the final heading. A run that skips a requested heading remains in the ledger and fails route qualification. The 8-second W3 route deliberately updates the camera at a lower rate than the animation clock. Its intervening callbacks are reported separately from skipped camera samples.

W3 records the call time, requested yaw, animation frame and next submission index immediately before each camera update. The analyzer matches a submission before the following request using array order even when browser timestamps coincide. Qualification requires all 249 updates in order, a matching draw by the next animation frame, call-to-submit P95 within one 60 Hz period, and repeatable per-trial median latency. These timings describe scripted camera calls. Trusted wheel input keeps its own event timestamps. Older W3 ledgers without call receipts can still characterize convergence.

For an untimed hardware pixel comparison, first run the clipped-triangle reference and the CPU pixel rasterizer on the same frozen endpoint. Write the JSON files to the verified test volume. `verify_pixel_feedback.py` compares the visible draw/quadrant IDs, complete selected tile set, independent quality bound, and location of any anchor ceiling. Its floating-point GPU result can select a finer level than the CPU reference for an individual quadrant. The report retains every difference and rejects coarser selections.

```bash
node tests/benchmarks/web_performance/oracles/texture_density.js "$geometry" "$phase" > "$out/triangles.json"
node tests/benchmarks/web_performance/oracles/anchor_pixels.js "$geometry" "$out/triangles.json" --all > "$out/pixel-demand.json"
python3 -B tests/benchmarks/web_performance/oracles/verify_pixel_feedback.py "$geometry" "$out/pixel-demand.json" --browser "$WEB_SDK_BROWSER_BIN"
```

Add `--imagery DIRECTORY` for the single-extra-level sampling experiment. Supply north-first JPEG tiles named `level-column-row.jpg`, including permanent roots and the four children of each limited anchor, with a `manifest.json` containing an `images` array of filenames (`file`) and SHA-256 digests (`sha256`). The replay uploads these images, checks the four atlas quadrants against individual child uploads, and compares depth-tested draws with the SDK surface shader at every screen pixel. This measures terminal quality on frozen geometry. Timed convergence, switching during movement, and the working-set peak use the T/I/J runs.

Use `--packed` on the same frozen geometry for an asynchronous WebGL2 demand measurement. Each RGBA8UI pixel carries a 16-bit quadrant ID and a positive half-precision error rounded upward. With geometry already resident, the run measures the feedback draw, fence wait and pixel pack transfer, reads at most 8,192 pixels per background task and reduces their maxima by quadrant. The report lists slice durations, attachment and pixel pack storage, and CPU reduction array sizes. The source-color comparison uses the full-precision mode and its retained per-pixel buffer.

For the W3 imagery-only runtime cross-check, pass the frozen CPU pixel demand and the Web release being tested. The tool uses a private copy of the harness. After the final screenshot it compares every visible quadrant's actual GPU handle, texture dimensions and geographic sampling rectangle with the CPU reference. It reads the resident child atlas back against four separately decoded source images and renders its witness with the unchanged product shader. For the full-screen comparison it evaluates the same product shading code with both texture bindings in one depth-tested draw, writing two color attachments. This keeps raster-edge variation between separate GPU frames out of the changed-pixel count. The report includes the sampled footprint, changes outside it and both product witness colors. The diagnostic has its own harness digest. Use the standard harness for timed trials.

```bash
python3 -B tests/benchmarks/web_performance/oracles/verify_runtime_feedback.py \
  --geometry-dir "$geometry" --reference "$out/pixel-demand.json" \
  --inputs "$inputs" --release "$release" --execution worker --browser "$WEB_SDK_BROWSER_BIN"
```

The matrix records each release's desktop CPU, shared GPU and framebuffer allocations from its verified Web manifest. Older release manifests use 184 MiB CPU, 168 MiB shared GPU and 32 MiB framebuffer. The report verifies the CPU and GPU peaks using the recorded allocations and adds the framebuffer reserve for a conservative upper bound. A missing peak, exceeded pool or mismatch with the release budget prevents qualification.

For missing W3 transit images, run `node tests/benchmarks/web_performance/oracles/transit_imagery.js "$geometry"`. The JSON lists source URLs generated by the SDK's tile matrix adapter for the visible members of closed reference cuts at every selectable ancestor level. Add `--include-restricted` to include recorded pose-specific meshes, for example when pricing a source capped at L7. For a frozen endpoint use `--endpoint PHASE` to price its captured geometry metrics at 1.25 px and list each reachable ancestor up to that level. Compare the list with the sealed store inventory before acquiring missing responses.

For the Worker terrain-preparation experiment, run `node tests/benchmarks/web_performance/oracles/worker_mesh.js "$geometry" measure-beijing-near` under the same exclusive benchmark lock. It recovers source positions from frozen visible meshes, checks packed vertices against their original browser buffers, and checks every returned geometry metric. Four alternating local/worker-thread trials include outbound position copies and the return transfer. Shared layouts are sent once. Host batch time covers eight fragments processed without a yield in the local comparison. This isolates placement and transfer costs. The browser T run measures the SDK's cooperative scheduling, input latency and final handoff.

For W3 terrain fixture preparation, run `python3 -B tests/benchmarks/web_performance/oracles/acquire_oblique_terrain.py RECORDING.db` on the mounted workstation output. It checks the navigation trace's catalogue identity, reuses recorded responses and fetches each missing catalogue key once through the local proxy. All 145 historical headings share this catalogue. Each 200 must match its original digest and each absent patch must have a recorded service response. After a clean exit, seal the recording with `freeze.py` and run both packages against that same frozen file. The browser still rejects any additional uncaptured transit request.

Use `python3 -B tests/benchmarks/web_performance/oracles/wheel_phase.py RUN [RUN ...]` to locate each trusted W1X measurement event in its observed frame interval. The report normalizes offsets to a 60 Hz period and reports their circular mean and concentration. It counts missing brackets separately when callbacks are skipped. Compare phases between runs before attributing a difference in latency to an SDK change.

The same report locates the 16.7 ms deadline relative to DOM delivery and the beginning and end of the actual SDK draw. It counts each trusted input, including multiple inputs applied by the same submission. Missing submissions and late submissions without a matching draw have separate counts. These timestamps locate delays on the path to SDK submission. Screen presentation requires the compositor trace.


To compare two imagery planners on the same captured surface, supply both checkouts and the W1X geometry directory. The command compares ordered draw and resource descriptions, UV bindings, selection and terminal quality across seven cache, fault and budget conditions per phase. It records binding calls and generator steps separately. Use a writable location on the mounted test volume for the report.

```bash
mountpoint -q viewer_verify_output && test -r "$geometry/cuts.json" &&
  flock viewer_verify_output/.web-performance.lock \
    node tests/benchmarks/web_performance/oracles/compare_surface_plans.js \
    "$baseline_checkout" "$candidate_checkout" "$geometry" \
    measure-beijing-near measure-return-global measure-repeat-near > "$out/surface-plans.json"
```
For a full-screen W1X viewer, pass `--wheel-default allow` or `--wheel-default prevent` to test the public canvas binding. Both runs use a scroll-locked page and passive measurement listeners. The driver checks cancellation after the SDK handler, physical wheel displacement, page offset, scale and device pixel ratio. Summaries keep different bindings and harness versions separate.

Add `--wheel-phase-ms 2` or another offset below one 60 Hz period to compare full-screen wheel policies at matched injection phases. These diagnostic runs stay outside qualification. The original native route and its unconstrained starting phase remain available.
