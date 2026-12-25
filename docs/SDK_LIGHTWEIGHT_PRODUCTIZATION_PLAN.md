# Terra Lightweight SDK: Streaming Refactor & Productization Execution Plan

**Status**: Proposed Execution Plan (Companion to [`SDK_LIGHTWEIGHT_STREAMING_REFACTOR_DESIGN.md`](SDK_LIGHTWEIGHT_STREAMING_REFACTOR_DESIGN.md))  
**Target Worktree**: `/home/holo/wksp/terra-sdk-anti/terra-sdk-lightweight` (branch `feature/lightweight-sdk`, baseline HEAD `042e6c1` + uncommitted Dec 3–10 changes)  
**Companion Architecture Doc**: `docs/SDK_LIGHTWEIGHT_STREAMING_REFACTOR_DESIGN.md`  
**Companion Evaluation Doc**: `docs/SDK_LIGHTWEIGHT_EVALUATION_SYSTEM.md` (`scripts/verify_web_ux_benchmark.py`, `tests/web_sdk/ux_streaming_{common,driver}.js`)  
**Date**: 2026-12-10

### Desktop Web v1 scope freeze · 2026-12-26

For desktop release `515559cc1f5e`, the owner approved a one-release
exception to the M4 timing gates listed in the [Web v1 decision](SDK_LIGHTWEIGHT_WEB_V1_20261226.md#签发判定).
The previous walkthrough stands for the functional scope. The final condition
is a new Direct and Worker check on this package for lingering or flashing
fine imagery during and after zoom-out. Retain all original measurements,
including failed gates. Keep the 1.25 px quality target, DOM input response,
resource, B2, integrity and cleanup checks mandatory. This approval does
not grant `milestone-m3-green` or change the criteria for another release.

The owner accepted the functional walkthrough of `dba873f` and froze the Web v1
feature set. Focus M3 and M4 on streaming performance, regressions, packaging
integrity and verification of the same candidate on 18766. Defer new UI,
diagnostics, APIs and platform support. The original design tasks below are
historical where they exceed that scope.

Record the raw Web asset total against 650 KiB and Wasm against 150 KiB.
Both sizes are advisory. Keep the export limit, bounded reads, ABI, protocol,
hashes, memory budgets, coverage, precision, timing and cleanup checks.
Run all 42 product cases, including the four continuous pullback and scale
checks added since the original 38. Use the [current commands](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_BASELINE.md)
for both terrain sets, the three independent B2 runs and the deployed checks.

### Desktop candidate · 2026-12-25

On December 25 the workstation on port 18766 served R28b (`6c3c73bef9a4`) for manual inspection.
The [candidate report](SDK_LIGHTWEIGHT_WEB_M3_20261224.md) lists the runtime
and download digests, the Taian reproduction steps, both terrain fixtures and
each B2 attempt. M3 remains open. M4 still requires live verification of this
build and owner acceptance.

### Desktop verification update · 2026-12-24

The tables below preserve the original targets. For ABI 55 / Worker 9 use
the [measurement definitions in section 4.6](SDK_LIGHTWEIGHT_EVALUATION_SYSTEM.md)
and the [same-release verification commands](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_BASELINE.md).

* Test SDK input handling from DOM delivery through the first submitted frame
  showing the requested pose. Keep the 16.7 ms P95 limit. Report browser
  dispatch, timestamp-to-submit and the original gates separately.
* Keep standard, single-origin tile GETs as the offline reference. Compare
  actual concurrency, useful bytes, the foreground pixel deficit at 1.5 s
  and full-screen convergence. The workstation transport is optional. A
  gateway or multi-origin diagnostic cannot count as a single-origin pass.
* Run the frozen and extended terrain sets separately. The extended set
  includes a [versioned supplement](../testdata/benchmarks/taian-interaction-20261224-r2/README.md)
  and is approved for acceptance. Preserve missing-data failures from the
  frozen run. Keep the original performance results in the strict report.
* Validate milestones in groups. Keep GPU measurements sequential on one
  workstation. A local candidate can be deployed for review before M4.
  Record the [current status](SDK_LIGHTWEIGHT_WEB_M3_STATUS.md) and obtain
  manual acceptance on 18766 before issuing the Web product tag.

---

## 1. Executive Strategy: Web App Productization First, Formal Multi-Platform SDK Release Second

Between Nov 30 and Dec 10, 2026, `feature/lightweight-sdk` accumulated 254 commits plus `110` modified tracked files (`+8,924 / -1,331` lines) and `64` untracked files while passing all 38 offline cases in `scripts/verify_web_product.py`. Yet live workstation testing on `http://127.0.0.1:18766` exposed severe product UX regressions: `580` terrain HTTP 404s during a single zoom (`4.84 s` wasted), `13.53 s` frozen at `100%` L3 after tilting from `0°` to `78°`, `71.4%` blank/L0 ground on horizon tilt, `150–160 MiB` geometry VRAM (`352 MiB` total GPU cap), `791.9 KiB` Web 3-piece bundle (`8.1 KiB` / `8,308 B` below the `800 KiB` ceiling), B2 Worker atomic frame failure (`2.8–3.1 ms > 2.5 ms`), and legacy release blocker `tests/js/transport_hal_test.js:121`.

This plan executes the 6-pillar redesign in `docs/SDK_LIGHTWEIGHT_STREAMING_REFACTOR_DESIGN.md` in **six gated milestones (`M0`–`M5`)** with two governing rules:

1. **Web delivery on `18766` comes first (`M0`–`M4`).** Group related changes and verify each candidate with the 42 product regressions (`scripts/verify_web_product.py`), interaction and streaming replays (`scripts/verify_web_ux_benchmark.py`) and hardware B2 (`scripts/verify_lightweight_surface.sh`). Check that the [local demo](http://127.0.0.1:18766/demo/globe/?imagery=tianditu-img-c) serves the same package before live testing and owner sign-off. Multi-platform packaging, cross-browser smoke tests and Mini Program device acceptance follow in M5.
2. **Swarm-Ready Disjoint Slices**: Every milestone is partitioned into **strictly non-overlapping file ownership slices** so parallel implementation agents can work simultaneously without merge conflicts, followed by a deterministic integration step and independent verification.

```mermaid
flowchart LR
    M0["M0: Baseline Hygiene &<br/>Red-Light UX Lock<br/>(ABI 54 / Worker 8)"]
    M1["M1: Imagery Residency Pool<br/>& Quick-Win Defect Eradication<br/>(ABI 54 / Worker 8)"]
    M2["M2: 404 Elimination, Batched<br/>Terrain & Dyadic Sub-Tiles<br/>(ABI 55 / Worker 9)"]
    M3["M3: Horizon Base Ring,<br/>Drag Continuity & De-Bloat<br/>(650 KiB advisory / <= 240 MiB)"]
    M4["M4: Web App Productization<br/>& Full 18766 Verification<br/>(All Gates GREEN)"]
    M5["M5: Multi-Platform SDK<br/>Release Closure<br/>(Web + Native + MiniProgram)"]

    M0 --> M1 --> M2 --> M3 --> M4 --> M5
```

---

## 2. Workstation & Operational Guardrails (Mandatory Across M0–M5)

All engineering agents and verification runners executing this plan MUST follow repository rules (`AGENTS.md`):

| Rule | Operational Requirement |
| :--- | :--- |
| **Correct Child Repository** | Primary code/test/doc work occurs in `/home/holo/wksp/terra-sdk-anti/terra-sdk-lightweight` (`feature/lightweight-sdk`). Only additive terrain service v1.1 (`services/terrain/`) is mirrored to `/home/holo/wksp/terra-sdk-anti/terra-sdk/`. Never modify `spacelib/` or `ratman/`. Never treat workspace root as a Git repo. |
| **No Preflight / Ordinary Git** | Use ordinary `git add` / `git commit` as `dadream <285083020@qq.com>`. Never invoke preflight planning, signing, formatting, or telemetry. |
| **No Unauthorized Remote Deploy** | Use `http://49.233.185.96` ONLY as read-only upstream data via the local proxy. **Do NOT deploy application or service updates to `49.233.185.96`** unless explicitly authorized later. |
| **Persistent Test Storage Check** | Before EVERY output-producing build or test, verify the `/mnt/1t/terra-sdk-anti/terra-sdk-miniprogram/viewer_verify_output` bind mount is mounted and readable: `mountpoint -q viewer_verify_output && ls -A viewer_verify_output >/dev/null`. |
| **Local `18766` Rebuild & Restart** | Keep `terra-sdk-web-local.service` running on port `18766`. Refreshing deployed JS/Wasm requires: (1) `bash scripts/verify_lightweight_core.sh` (atomically updates `viewer_verify_output/lightweight_batch/verified-release`), then (2) `systemctl --user restart terra-sdk-web-local.service` (which runs `scripts/build_product_site.js` and restarts `viewer_verify_output/workstation_web/server.cjs`). |
| **Zero Compiler Warnings** | Every C++14 / Emscripten Wasm / native build log must have zero `warning:` lines (`grep -n 'warning:' <log>` returns exit 1). |
| **Online Resource Cleanup Gate** | Every `--live-18766` or `--deployed` verification must close all Chromium contexts/pages/containers, remove temporary browser profiles, and prove via `scripts/workstation_web_state.py` (`upstream_state()`) that `serviceActive == True` and `upstreamSockets == []`. Never leave browser pages open as monitors. |

---

## 3. Master KPI Progression Scorecard (Baseline → M5)

All UX/streaming gates match `TARGET_GATES` in `tests/web_sdk/ux_streaming_common.js:1053-1098`.

| Metric / Gate | Dec 10 Live `18766` Baseline | M0 Gate | M1 Gate | M2 Gate | M3 Gate | M4 Web Product Gate | M5 Release Gate |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Wasm ABI / Worker Protocol** | `54 / 8` | `54 / 8` | `54 / 8` | `55 / 9` | `55 / 9` | `55 / 9` | `55 / 9` |
| **Startup TTFP (`ux-startup-cold`)** | `~1,800 ms` | Measured (red) | `<= 1,400 ms` | `<= 1,200 ms` | `<= 1,200 ms` | **`<= 1,200 ms`** | `<= 1,200 ms` |
| **Startup TTFI / TT-Target (realistic)** | `~2.4 s / >6 s` | Measured (red) | `<= 2.2 s / <= 5.5 s` | `<= 2.0 s / <= 4.0 s` | `<= 2.0 s / <= 4.0 s` | **`<= 2.0 s / <= 4.0 s`** | `<= 2.0 s / <= 4.0 s` |
| **Zoom Deep TTFI (`ux-zoom-deep`)** | `4.84–5.72 s` | Measured (red) | `<= 2.0 s` (imagery unblocked) | `<= 500 ms` | `<= 500 ms` | **`<= 500 ms`** | `<= 500 ms` |
| **Zoom Deep TT-Target (realistic / fast)** | `10.56 s / N/A` | Measured (red) | `<= 6.5 s / <= 4.0 s` | `<= 2.5 s / <= 1.5 s` | `<= 2.5 s / <= 1.5 s` | **`<= 2.5 s / <= 1.5 s`** | `<= 2.5 s / <= 1.5 s` |
| **Zoom Deep `maxVisualFreezeMs`** | `5,720 ms` | Measured (red) | `<= 1,200 ms` | `<= 500 ms` | `<= 500 ms` | **`<= 500 ms`** | `<= 500 ms` |
| **Zoom Deep `overviewCameraBlockingMs`** | `3,400 ms` | Measured (red) | **`0 ms`** | `0 ms` | `0 ms` | **`0 ms`** | `0 ms` |
| **Zoom Deep Terrain 404 Count / Ratio** | `580 / 100%` | Measured (red) | `<= 580` (unchanged) | **`<= 16 / <= 15%`** | `<= 16 / <= 15%` | **`<= 16 / <= 15%`** | `<= 16 / <= 15%` |
| **Tilt Horizon Foreground Drop / Collapse** | `13 levels / 13.53 s` | Measured (red) | **`<= 2 levels / 0 ms`** | `<= 2 levels / 0 ms` | `<= 2 levels / 0 ms` | **`<= 2 levels / 0 ms`** | `<= 2 levels / 0 ms` |
| **Tilt Horizon L0 Terrain / Imagery %** | `71.4% / 71.4%` | Measured (red) | `<= 71.4%` (unchanged) | `<= 35%` | **`<= 10.0% / <= 10.0%`** | **`<= 10.0% / <= 10.0%`** | `<= 10.0% / <= 10.0%` |
| **Tilt Horizon First Detail / TT-Target** | `7.13 s / 13.53 s` | Measured (red) | `<= 5.0 s / <= 8.0 s` | `<= 1.5 s / <= 3.5 s` | **`<= 800 ms / <= 3.0 s`** | **`<= 800 ms / <= 3.0 s`** | `<= 800 ms / <= 3.0 s` |
| **Tilt Horizon Terrain 404 Count / Ratio** | `484 / >90%` | Measured (red) | `<= 484` (unchanged) | **`<= 20 / <= 15%`** | `<= 20 / <= 15%` | **`<= 20 / <= 15%`** | `<= 20 / <= 15%` |
| **Tilt Horizon Peak GPU Geometry VRAM** | `150–160 MiB` | Measured (red) | `<= 160 MiB` | **`<= 40 MiB`** | `<= 30 MiB` | **`<= 80 MiB`** (target `<= 30`) | `<= 80 MiB` |
| **Desktop Peak Total GPU VRAM** | `352 MiB` | Measured (red) | `<= 280 MiB` | `<= 256 MiB` | **`<= 240 MiB`** (`200` surf) | **`<= 256 MiB`** (target `<= 240`) | `<= 256 MiB` |
| **Mixed Interrupt LRU Hit / Evictions** | `0.15% / 2,628` | Measured (red) | **`>= 20% / <= 100`** | `>= 25% / <= 80` | `>= 30% / <= 60` | **`>= 20% / <= 100`** | `>= 20% / <= 100` |
| **Input-to-Submit P95 Latency** | `<= 16.7 ms` | `<= 16.7 ms` | `<= 16.7 ms` | `<= 16.7 ms` | `<= 16.7 ms` | **`<= 16.7 ms`** | `<= 16.7 ms` |
| **B2 Hardware `maximumAtomicMs` (Worker)** | `2.8–3.1 ms` (FAIL) | Recorded (FAIL) | **`<= 2.5 ms` (PASS)** | `<= 2.5 ms` | `<= 2.5 ms` | **`<= 2.5 ms`** | `<= 2.5 ms` |
| **Web 3-Piece Bundle Size (advisory)** | `791.9 KiB` | `791.9 KiB` | `<= 795 KiB` | `<= 760 KiB` | **`<= 650 KiB`** | **`<= 650 KiB`** | `<= 650 KiB` |
| **`verify_web_product.py`** | `38/38` PASS | `38/38` PASS | `38/38` PASS | `38/38` PASS | `42/42` PASS | **`42/42` PASS + `--deployed`** | `42/42` PASS |
| **`tests/js/transport_hal_test.js:121`** | FAIL | Known (tracked) | Known (tracked) | Known (tracked) | Known (tracked) | Known (tracked) | **PASS** |

---

## 4. Milestone-by-Milestone Execution Roadmap

### M0: Git Baseline Hygiene & Red-Light UX Evaluation Lock

**Goal**: Convert the fragile uncommitted Dec 3–10 working tree (`110` modified files, `+8,924 / -1,331`, `64` untracked files) on `feature/lightweight-sdk` into clean, reviewable, reversible Git history WITHOUT losing a single byte of work, and capture the immutable red-light UX benchmark baseline so every subsequent milestone measures real deltas against an exact SHA.

#### Parallel Disjoint File Ownership Slices

| Slice | Owner Role | Owned Files / Scope | Must Not Touch |
| :--- | :--- | :--- | :--- |
| **M0-A** | Baseline Git Steward | Git staging & commits in `terra-sdk-lightweight` (`feature/lightweight-sdk`): group Dec 3–10 runtime/test/doc/testdata changes into logical ordinary commits + annotated tag `baseline-dec10-abi54`. | Source file logic edits; `terra-sdk/`, `spacelib/`, `ratman/`; remote pushes. |
| **M0-B** | UX Benchmark Runner | `viewer_verify_output/m0_baseline_*` artifacts only (running `scripts/verify_web_ux_benchmark.py` and `scripts/verify_web_product.py` read-only against staged build). | Any tracked files in the repository. |

*(Execution order: M0-A commits first so M0-B records the exact tagged commit SHA and `release.json` runtime hash.)*

#### Concrete Engineering Tasks

1. **Logical Commit Split on `feature/lightweight-sdk` (No Preflight, `dadream <285083020@qq.com>`)**:
   - Commit 1 (`feat(lightweight): snapshot Dec 3-10 ABI 54 runtime and worker baseline`): `sdk/**`, `adapters/**`, `apps/**`, `scripts/{minify_sdk_package,miniprogram_bundle,sdk_modules,stage_lightweight_sdk}.js`.
   - Commit 2 (`test(lightweight): snapshot Dec 3-10 web product, b2, and benchmark fixtures`): `tests/js/**`, `tests/web_sdk/**` (excluding `ux_streaming_*`), `tests/benchmarks/**`, `testdata/**`, `scripts/{verify_lightweight_core.sh,verify_lightweight_surface.sh,verify_web_product.py}`.
   - Commit 3 (`docs(lightweight): record Dec 3-10 interaction baseline, evaluation, and streaming refactor plan`): `docs/SDK_LIGHTWEIGHT_*.md`, `docs/SDK_RELEASE.md`, `docs/SDK_LIGHTWEIGHT_ARCHITECTURE_VISUALIZATION.html`.
   - Commit 4 (`test(ux): add reproducible UX streaming evaluation suite`): `scripts/verify_web_ux_benchmark.py`, `tests/web_sdk/ux_streaming_common.js`, `tests/web_sdk/ux_streaming_driver.js`, `docs/SDK_LIGHTWEIGHT_EVALUATION_SYSTEM.md`.
   - Create tag `baseline-dec10-abi54` at Commit 4 so any milestone can `git diff baseline-dec10-abi54` or `git revert` cleanly.
2. **Capture Immutable Red-Light Baseline Artifacts**:
   - Verify `git status --short` is clean in `terra-sdk-lightweight`, `terra-sdk`, `terra-sdk-web`, `spacelib`, `ratman`.
   - Run `verify_web_product.py` (confirm `38/38` PASS on committed baseline).
   - Run `verify_web_ux_benchmark.py` in offline `realistic` mode (`--allow-gate-failures`) and bounded `--live-18766` mode (`--allow-gate-failures`) and archive both `report.json` files under `viewer_verify_output/m0_baseline_realistic/` and `viewer_verify_output/m0_baseline_live_18766/`.

#### Exact Exit Criteria & Verification Commands

```bash
cd /home/holo/wksp/terra-sdk-anti/terra-sdk-lightweight
mountpoint -q viewer_verify_output && ls -A viewer_verify_output >/dev/null
git status --short  # MUST be empty
git rev-parse --verify baseline-dec10-abi54

# 1. Confirm 38/38 existing product tests remain green
python3 -B scripts/verify_web_product.py \
  --site viewer_verify_output/workstation_web/site \
  --browser /home/holo/wksp/terra-sdk-anti/terra-sdk-miniprogram/viewer_verify_output/vertical_scale_20261016/hardware_chrome155/chromium.sh

# 2. Record deterministic offline red-light UX baseline
python3 -B scripts/verify_web_ux_benchmark.py \
  --network-profile realistic --execution both --allow-gate-failures \
  --output-dir viewer_verify_output/m0_baseline_realistic

# 3. Record bounded live 18766 baseline + verify online cleanup
python3 -B scripts/verify_web_ux_benchmark.py \
  --live-18766 --execution worker --allow-gate-failures \
  --output-dir viewer_verify_output/m0_baseline_live_18766
```

- **Exit Gates**:
  - Clean `git status` across all child repos; tag `baseline-dec10-abi54` created.
  - `verify_web_product.py`: `38/38` cases pass (`passed: true`).
  - `m0_baseline_realistic/report.json` and `m0_baseline_live_18766/report.json` exist with `harnessPassed: true`, `onlineCleanupPassed: true` (`upstreamSockets: []`), and documented baseline failures reproducing the Dec 10 findings.

#### Rollback Strategy & Risk Mitigations

- **Rollback**: Because M0 alters zero runtime logic, rollback is trivial (`git reset --mixed 042e6c1` restores exact pre-M0 working tree state if a commit grouping error occurs before pushing).
- **Risk — Accidental Staging of Build/Temporary Artifacts**: Check `git status --ignored` and explicitly exclude `viewer_verify_output/`, `workspace_old/`, and `__pycache__/` before committing.

---

### M1: Imagery Residency Pool Decoupling & Quick-Win Defect Eradication

**Goal**: Deliver an immediate, dramatic UX win on `18766` **without changing Wasm ABI (`54`) or Worker protocol (`8`)** by decoupling imagery residency from terrain cuts (Pillar 1), eradicating the 5 most damaging JS/browser defects (L3 collapse chain reaction, blocking `3.40 s` `overviewCamera`, `cache: 'no-store'`, LRU/workspace contention & `2,628` evictions, `createImageBitmap` concurrency `2 -> 6`), and capping GL upload weight per atomic step to immediately fix B2 Worker `<= 2.5 ms`.

#### Parallel Disjoint File Ownership Slices

| Slice | Owner Role | Strictly Owned Files | Must Not Touch |
| :--- | :--- | :--- | :--- |
| **M1-A** | Imagery Pool & Binding Author | **New**: `sdk/js/imagery/imagery_residency_pool.js`, `sdk/js/imagery/tile_binding_resolver.js`, `sdk/js/imagery/imagery_planner.js`, `tests/js/imagery_residency_pool_test.js`<br>**Edit**: `sdk/js/imagery/image_decode_budget.js`, `sdk/js/imagery/terra_imagery_adapter.js` | `sdk/js/terrain/*`, `sdk/js/runtime/*`, `adapters/*`, `sdk/src/*` |
| **M1-B** | Transport, Cache & Decode Author | **Edit**: `adapters/browser/transport.js`, `adapters/browser/image_decode.js`, `adapters/webgl/visible_imagery_demand.js` (parallelize `Promise.all` on 4 atlas children until M2 deletes `composeImagery`)<br>**Delete**: `adapters/browser/resident_imagery.js` (76 LOC, subsumed by `O(1)` `ImageryResidencyPool.residentByLevel`)<br>**New**: `tests/js/browser_cache_and_decode_test.js` | `sdk/js/imagery/*`, `sdk/js/terrain/*`, `sdk/js/runtime/*`, `adapters/webgl/{render_hal,lightweight_surface}.js` |
| **M1-C** | GL Upload Scheduler & Budget Partition Author | **Edit**: `sdk/js/runtime/frame_pipeline.js`, `sdk/js/runtime/frame_surfaces.js`, `sdk/js/runtime/lightweight_profile.js`, `adapters/webgl/render_hal.js`, `adapters/webgl/lightweight_surface.js`<br>**Edit Tests**: `tests/js/frame_pipeline_test.js`, `tests/js/frame_surface_pipeline_test.js`, `tests/js/render_hal_test.js` | `sdk/js/terrain/*`, `sdk/js/imagery/*`, `adapters/browser/*` |
| **M1-D** | Scene Decoupling & Integration Author *(starts after M1-A/B/C interfaces land)* | **Edit**: `sdk/js/terrain/terrain_scene.js`, `sdk/js/terrain/coherent_imagery.js`<br>**Edit Tests**: `tests/js/progressive_imagery_test.js`, `tests/js/coherent_overview_test.js`, `tests/web_sdk/interaction_interrupt_driver.js`, `tests/web_sdk/orbit_tilt_continuity_driver.js` | `sdk/js/runtime/*`, `adapters/browser/*`, `sdk/src/*`, `adapters/wasm/*` |

#### Concrete Engineering Tasks

1. **Slice M1-A (`ImageryResidencyPool` + `TileBindingResolver`)**:
   - Implement `ImageryResidencyPool` with `O(1)` incremental `residentByLevel` quadtree index, per-tile `resident`/`loading`/`retiring` state machine, `sourceGeneration` monotonic counter (atomic source switch), `lastUsedFrame` + `pinned` refcount, `fenceSync` pre-retirement unbind, and exact GPU byte accounting (`poolTextureBytes <= maximumTextureBytes`, zero double-cut texture peak).
   - Add optional `maximumComponentBits: 8` to `imageLimits` / `maximumImageQuote` (`sdk/js/imagery/image_decode_budget.js:20,39`, which currently hardcodes `componentBits = 16` -> `8` B/px RGBA16 instead of `4` B/px RGBA8, shrinking per-tile decode workspace quote from `3.32 MiB` to `~1.3 MiB`).
   - Implement `TileBindingResolver`: per-quadrant finest-resident lookup from `residentByLevel`, **Monotonic Clarity Guard** (never downgrade a visible quadrant to a coarser level unless `sourceGeneration` changed or explicit GPU capacity eviction occurred), and lightweight 150 ms cross-fade state (`prevTexture`, `prevUvRect`, `fadeStartMs`) stored per-quadrant without restaging geometry.
2. **Slice M1-B (Browser Transport, HTTP Cache & Parallel Decode)**:
   - Change `adapters/browser/transport.js:85` default `cache: 'no-store'` to `cache: 'default'` (allowing `Cache-Control: public, max-age=...` browser HTTP disk/memory caching on terrain & imagery GETs; retain explicit opt-in `no-store` only for manifest/fault probes if requested).
   - Raise `adapters/browser/image_decode.js` concurrent `createImageBitmap` slots from `2` to `6` (desktop) / `3` (mobile) / `2` (mini).
   - In `adapters/webgl/visible_imagery_demand.js:74-82`, replace serial `for (const child of children) { await ... }` with `Promise.all(...)` (interim M1 win before M2 completely deletes 2×2 `OffscreenCanvas` atlases!).
3. **Slice M1-C (GL Atomic Upload Cap & Cache/Workspace Partitioning)**:
   - Partition `sdk/js/runtime/frame_pipeline.js:235-246` CPU `inputBytes` (`24 MiB` desktop) into: `12 MiB` transient decode/network workspace (`workspaceBytes`) + `12 MiB` protected encoded-record LRU (`recordCacheBytes`) + `256 KiB` negative-404 cache (`negativeCacheBytes`), eliminating the `2,628` LRU eviction thrash!
   - Implement **Weight-Capped Atomic Upload Batching** in `frame_surfaces.js` + `render_hal.js`: cap each single atomic step at `<= 4` mipmapped `256×256` texture uploads (or `<= 8` VBO uploads, max `1.5 ms` JS wall budget) so `maximumAtomicMs <= 2.5 ms` holds on hardware Chromium for both Direct and Worker modes (B2 gate!).
   - Integrate `ImageryResidencyPool` texture bind slots into `adapters/webgl/render_hal.js` (`drawBatch()` / `drawTerrainCut`) and shader/uniform helpers in `adapters/webgl/lightweight_surface.js` so texture updates NEVER clone or restage geometry VBOs.
   - Maintain strict WebGL1 + WebGL2 dual-path parity and zero `gl.getError()` in the hot draw loop (`render_hal.js`).
4. **Slice M1-D (`TerrainScene` Integration & L3 Collapse / `overviewCamera` Removal)**:
   - Wire `TerrainScene` to publish imagery updates directly into `ImageryResidencyPool` + trigger `TileBindingResolver` dirty rebind, completely bypassing `FramePipeline.stageCut()` whole-cut restaging for imagery-only arrivals!
   - **Delete** the blocking `overviewCamera` pass (`terrain_scene.js:328-332`, removing the `3.40 s` stall crossing `<= 5 km`).
   - **Delete** `closeResidentCut()` downward-L3 wipeout (`coherent_imagery.js:173-206`), `localGapCut`, and `focusCut` 329-tile merge; replace with `sdk/js/imagery/imagery_planner.js` + per-quadrant finest-resident fallback during motion + coherent-target check when settled (preserving 131 km Taian uniform L10 non-mosaic contract!).
   - Note on bundling: `scripts/sdk_modules.js:21-45` discovers all internal modules automatically via `require()` (no manual edit to `sdk_modules.js` needed for the 3 new `sdk/js/imagery/` modules; `verify_lightweight_core.sh` enforces the `< 800 KiB` bundle check and portable-SDK boundary rule automatically).
   - Update white-box trace hooks in `tests/web_sdk/{interaction_interrupt,orbit_tilt_continuity}_driver.js` where they asserted obsolete whole-cut `stageCut` imagery fields, keeping 100% of their visual `panQualityOracle`, interruption-cancellation, and zero-leak assertions intact.

#### Exact Exit Criteria & Verification Commands

```bash
cd /home/holo/wksp/terra-sdk-anti/terra-sdk-lightweight
mountpoint -q viewer_verify_output && ls -A viewer_verify_output >/dev/null

# 1. Core + unit + bundle build (updates verified-release)
bash scripts/verify_lightweight_core.sh
node tests/js/imagery_residency_pool_test.js
node tests/js/browser_cache_and_decode_test.js

# 2. Rebuild local 18766 site & restart service
systemctl --user restart terra-sdk-web-local.service

# 3. Existing 38 product cases must stay 100% green
python3 -B scripts/verify_web_product.py \
  --site viewer_verify_output/workstation_web/site \
  --browser /home/holo/wksp/terra-sdk-anti/terra-sdk-miniprogram/viewer_verify_output/vertical_scale_20261016/hardware_chrome155/chromium.sh

# 4. B2 hardware atomic-step gate (MUST PASS Worker <= 2.5 ms!)
WEB_SDK_BROWSER_BIN=/home/holo/wksp/terra-sdk-anti/terra-sdk-miniprogram/viewer_verify_output/vertical_scale_20261016/hardware_chrome155/chromium.sh \
  LIGHTWEIGHT_FROZEN_NAVIGATION=<frozen_b1_dir> \
  bash scripts/verify_lightweight_surface.sh

# 5. Offline UX benchmark (realistic)
python3 -B scripts/verify_web_ux_benchmark.py \
  --network-profile realistic --execution both --allow-gate-failures \
  --output-dir viewer_verify_output/m1_ux_realistic
```

- **Numeric Exit Gates**:
  - `verify_lightweight_core.sh`: PASS, zero compiler warnings, ABI remains `54` / Worker `8`.
  - `verify_web_product.py`: `38/38` PASS (including `interaction-coherent-*` Taian 131 km uniform L10 and `interaction-orbit-tilt-*`).
  - `verify_lightweight_surface.sh` B2: BOTH `direct` and `worker` PASS with `maximumAtomicMs <= 2.5 ms` and zero `destroy()` resource leaks.
  - `m1_ux_realistic`:
    - `ux-zoom-deep`: `overviewCameraBlockingMs == 0`, `ttfiMs <= 2000`, `maxVisualFreezeMs <= 1200`.
    - `ux-tilt-horizon`: **`foregroundCollapseDurationMs == 0`**, **`foregroundMaxDropLevels <= 2`** (L3 collapse 100% eradicated!).
    - `ux-mixed-interrupt-tail`: `lruHitRatio >= 0.20`, `lruEvictions <= 100`, `surfaceFailures == 0`, `minProgressiveStepsDuringSlowLoad >= 2`.
    - Peak total GPU VRAM `<= 280 MiB` (down from `352 MiB`).

#### Rollback Strategy & Risk Mitigations

- **Rollback**: Single clean `git revert` of M1 commit(s) back to `baseline-dec10-abi54` followed by `verify_lightweight_core.sh` + `systemctl --user restart terra-sdk-web-local.service` (no ABI/Wasm or server-side schema changes involved).
- **Risk 1 — Texture Retirement Race on WebGL2/WebGL1**: A texture evicted by `ImageryResidencyPool` while still referenced by an in-flight draw call could flicker or corrupt. *Mitigation*: Unbind slot + replace with resident parent before retiring; on WebGL2 require `fenceSync` signaling (`gl.ALREADY_SIGNALED` / `gl.CONDITION_SATISFIED`) before `gl.deleteTexture`; on WebGL1 defer deletion by 2 presented frames. Covered by `imagery_residency_pool_test.js` + `interaction-interrupt-*`.
- **Risk 2 — Taian 131 km Uniform-Level Regression**: Removing `closeResidentCut` must NOT cause settled Taian 131 km to finish with a mixed-level mosaic. *Mitigation*: Keep `TileBindingResolver` progressive during motion/refinement, and require `scene.ready` at rest to wait until all visible target-level tiles in `ImageryResidencyPool` are resident and bound (verified by `imagery_coherence_driver.js` GPU pixel witness).

---

### M2: Terrain 404 Elimination, Batched Non-Blocking Streaming Pipeline & Mesh-Imagery Decoupling

**Goal**: Eliminate the L21–L30 terrain 404 storm (`580 -> <= 16`, `484 -> <= 20`), cut tilt geometry VRAM by `>75%` (`150–160 MiB -> <= 30–40 MiB`) via **Dyadic Sub-Tile Indexed Slices**, and replace serial `2+2` terrain fetching + whole-cut `converge()` stalls with batched (`32`) out-of-order streaming checkpoints (Pillars 2, 3, and 6 — bumping Wasm ABI `54 -> 55` and Worker protocol `8 -> 9`).

#### Parallel Disjoint File Ownership Slices

| Slice | Owner Role | Strictly Owned Files | Must Not Touch |
| :--- | :--- | :--- | :--- |
| **M2-A** | C++ Core & Wasm ABI 55 Author | **Edit**: `sdk/include/terra/frame/lod.hpp`, `sdk/src/frame/lod.cpp`, `sdk/src/frame/terrain_model.cpp`, `sdk/src/frame/terrain_storage.cpp`, `adapters/wasm/lightweight/terra.h`, `adapters/wasm/lightweight/terra.cpp`, `adapters/wasm/lightweight/terra_abi.js`, `adapters/wasm/lightweight/core_contract.js`<br>**Edit Tests**: `sdk/tests/` (batch API / frame tests), `tests/js/terra_batch_core_test.js` | `sdk/js/*`, `adapters/browser/*`, `adapters/webgl/*`, `services/terrain/*` |
| **M2-B** | Dyadic Sub-Tile WebGL & Geometry Author | **New**: `sdk/js/terrain/subtile_index_table.js`, `tests/js/dyadic_subtile_slice_test.js`<br>**Edit**: `sdk/js/terrain/quadrant_mesh.js`, `sdk/js/terrain/imagery_error.js`, `adapters/webgl/lightweight_surface.js`, `adapters/webgl/render_hal.js`, `adapters/webgl/visible_imagery_demand.js` (delete `composeImagery` 2×2 `OffscreenCanvas` atlas & `retainedSpec`, keeping `measureImagery`: `322 -> ~160 LOC`) | `sdk/src/*`, `adapters/wasm/*`, `sdk/js/terrain/terrain_navigation.js`, `adapters/browser/*` |
| **M2-C** | Worker Protocol 9, Fetch Pool & Streaming Navigation Author *(coordinates ABI header with M2-A)* | **Edit**: `adapters/wasm/lightweight/core_facade.js`, `adapters/wasm/lightweight/core_worker_facade.js`, `adapters/wasm/lightweight/core_worker_endpoint.js`, `adapters/browser/lightweight_viewer.js`, `sdk/js/runtime/frame_core.js`, `sdk/js/runtime/lightweight_profile.js`, `sdk/js/terrain/terrain_navigation.js`, `sdk/js/api/viewer_api.js`, `sdk/js/api/terra_viewer.d.ts`<br>**Delete**: `adapters/browser/terrain_record_reader.js` (38 LOC, replaced by non-blocking out-of-order `TerrainFetchPool`)<br>**Edit Tests**: `tests/js/frame_core_pipeline_test.js`, `tests/js/terrain_navigation_test.js`, `tests/js/terrain_core_worker_test.js`, `tests/js/terrain_core_facade_test.js` | `sdk/src/*`, `adapters/webgl/*`, `services/terrain/*` |
| **M2-D** | Additive Terrain Service v1.1 Author *(independent, local-only test — NO 49 deploy!)* | **Edit**: `services/terrain/src/terrain_service.cpp`, `services/terrain/src/main.cpp` (in `terra-sdk-lightweight/` AND mirrored cleanly to `terra-sdk/services/terrain/src/`)<br>**New**: `services/terrain/src/availability_index.{hpp,cpp}`, `services/terrain/tests/availability_index_test.cpp` | `sdk/js/*`, `adapters/*`, `apps/*`, remote `49.233.185.96` |
| **M2-E** | Scene Wiring & Demo Config Integration *(runs after M2-A/B/C land)* | **Edit**: `sdk/js/terrain/terrain_scene.js`, `sdk/js/runtime/frame_surfaces.js`, `apps/site/demo/app.js` (pass `terrainDataMaxLevel` for unmodified `49` globe dataset), `scripts/stage_lightweight_sdk.js` | `sdk/src/*`, `services/terrain/*` |

#### Concrete Engineering Tasks

1. **Slice M2-A (C++ Core + Wasm ABI 55)**:
   - Expand `terra_submit_records` batch capacity from `2U` to `32U` (`adapters/wasm/lightweight/terra.cpp:262`), bump `TERRA_BATCH_ABI_VERSION` `54U -> 55U` (`adapters/wasm/lightweight/terra.h:13`, `terra_abi.js:8`), keep all **`24`** `terra_*` Wasm exports unchanged (`adapters/wasm/lightweight/CMakeLists.txt:33`, right at the `< 25` gate with zero headroom!).
   - In `adapters/wasm/lightweight/terra_abi.js:40-41, 149-163`, keep `this.scratchBytes = 16384 + 2 * maximumEncoded` (`159,776 B` for `dim = 64` -> `143,392 B` payload area, `0 B` Wasm increase on Mini Program's `36 MiB` cap), move `statuses` output pointer from `p + 128` to **`p + 2048`** (`32 × 36 B = 1,152 B` for `terra_record[]` + `128 B` for `statuses[]`, safely below `payload = p + 16384`), AND implement **payload-byte-aware sub-batching** inside `submitRecords(records)` so each `terra_submit_records` Wasm call satisfies `chunkCount <= 32` AND `chunkPayloadBytes <= this.scratchBytes - 16384` (eliminating `'Encoded record batch exceeds transfer credit'` when `8–32` HTTP 200 records arrive together!).
   - Decouple `lod.cpp` terrain refinement ceiling from imagery zoom: stop forcing `64×64` CBDAM subdivision solely to satisfy `imageryAnchorSpan` beyond `effective_terrain_level = min(data_level_count + 1, levels.maximum)` (preserving `1` level below `data_level` for the cubic butterfly predictor in `cbdam_hierarchy.cpp:51-74`, then switching to spherical chord sagitta error `e_curve = (edge/N)^2 / (8*R)`).
   - Enable speculative prefetch / multi-level request emission (up to `32` priority-sorted missing keys per `terra_step` instead of stalling at 2) and ensure `confirm_no_data(key, /*descendants=*/true)` is honored whenever `terra_record.flags & 1` is set (from v1.1 `X-Terra-No-Descendants: 1` or client `terrainDataMaxLevel` / Tier-3 availability grid).
2. **Slice M2-B (Hierarchical Dyadic Sub-Tile Indexed Slices — Zero Skirt, Zero Geomorphing, WebGL1+WebGL2 Parity)**:
   - Generate shared static index buffers in `sdk/js/terrain/subtile_index_table.js` / `render_hal.js` for dyadic sub-tile depths `k = 1..5` (`5 × 24 KiB =` **`120 KiB`** Desktop/Mobile; `k = 1..3` = **`72 KiB`** Mini Program, since each depth re-indexes all `4,096` triangles of the uniform `64×64` CBDAM lattice from `sdk/src/frame/mesh.cpp:9-65`) shared across all 4 even-level UV orientation rotations `texture_patterns[0..3]` (`sdk/src/frame/surface_mesh.cpp:91-92`) via a 4-entry coordinate rotation map — exact integer sub-slices with zero cracks, zero clipped triangles, zero vertex duplication!
   - Implement **hierarchical mixed-`k` quadtree sub-tile emission + per-sub-tile frustum culling + resident-ancestor coalescing** in `TileBindingResolver` + `render_hal.js` / `lightweight_surface.js` on the shared `2,145`-vertex VBO (`L = 20` reaches Tianditu internal `levels 12..16` / WMTS `matrices 13..17`; `L = 22` reaches internal `levels 13..17` / WMTS `matrices 14..18`), keeping `78°`-tilt draw calls at `~340–510` using only `2` texture units (primary + fade), `0` shader `discard` instructions, identical on WebGL1, WebGL2, and Mini Program.
   - Delete `composeImagery` (`adapters/webgl/visible_imagery_demand.js:50-96`, 2×2 `OffscreenCanvas` atlas composition & `256 -> 512` GPU texture duplication) and `retainedSpec` (`112-138`), slimming `visible_imagery_demand.js` from `322` to `~160` LOC while preserving `measureImagery`.
3. **Slice M2-C (Worker Protocol 9, Out-of-Order Terrain Pool & Streaming Checkpoints)**:
   - Bump `WORKER_PROTOCOL` `8 -> 9` (`core_contract.js`, `core_worker_facade.js`, `core_worker_endpoint.js`). Chunk Direct-mode `core_facade.js` submissions to `<= 4` records per yield so main-thread atomic slices never exceed `1.5 ms`.
   - Replace ordered-pair `terrain_record_reader.js` (`max 4` pairs) with an out-of-order `TerrainFetchPool` (`terrainConcurrentRequests: 8` desktop / `4` mobile / `3` mini) cleanly separated from `imageryConcurrentRequests: 8` desktop / `6` mobile / `4` mini.
   - Add a `16,384`-entry negative-404 cache (`256 KiB` cap) + honor `X-Terra-No-Descendants: 1` response header (`flags = 1`) and `manifest.availability` / `options.terrainDataMaxLevel` (backwards-compatible optional field on `TerraViewer.create`, documented in `terra_viewer.d.ts`).
   - Redesign `TerrainNavigation.converge()` (`terrain_navigation.js:364-401`) into **incremental streaming checkpoints**: emit a valid closed CBDAM cut whenever `>= 16` topology changes accumulate OR requests block on network RTT (`>= 1` newly arrived batch), NEVER waiting for 100% terminal convergence before publishing!
4. **Slice M2-D (Additive `terra_terrain_service` v1.1 — Local Verified Only)**:
   - Add optional `--prefix-closed` flag + offline `terra_terrain_index` coarsened availability grid builder so `GET /terra/v1/datasets/<id>/manifest` optionally includes `availability` (`data_max_level` + compact bitset/max-level map) and `404 patch_not_found` responses return `X-Terra-No-Descendants: 1` + `Cache-Control: public, max-age=31536000, immutable` (matching `terrain_service.cpp:471`).
   - Maintain 100% backwards compatibility with v1 clients (additive JSON fields & HTTP headers only; default behavior without `--prefix-closed` preserves exact v1 semantics).
   - **Do NOT deploy to `49.233.185.96`** — test exclusively via local `scripts/verify_terrain_service.sh` and offline fixture runs.
5. **Slice M2-E (Integration & Demo Wiring)**:
   - Wire streaming geometry cuts (`TerrainMeshCut` delta VBO upload) into `TerrainScene` + `FramePipeline`, decoupling terrain and imagery streams so they execute **in parallel** rather than serially (`terrain_scene.js:1592-1595`).
   - Pass `terrainDataMaxLevel` in `apps/site/demo/app.js` for the unmodified `49.233.185.96` globe upstream (Tier 2 mitigation until the user later authorizes a v1.1 server upgrade on `49`).
   - Update `scripts/stage_lightweight_sdk.js` ABI/protocol assertions (`55 / 9`; note `scripts/sdk_modules.js` auto-discovers `subtile_index_table.js` and drops deleted `terrain_record_reader.js` automatically via `require()`).

#### Exact Exit Criteria & Verification Commands

```bash
cd /home/holo/wksp/terra-sdk-anti/terra-sdk-lightweight
mountpoint -q viewer_verify_output && ls -A viewer_verify_output >/dev/null

# 1. C++ / Wasm ABI 55 + Worker 9 + JS core & dyadic tests (zero warnings!)
bash scripts/verify_lightweight_core.sh
node tests/js/dyadic_subtile_slice_test.js
bash scripts/verify_terrain_service.sh

# 2. Rebuild local 18766 site & restart service
systemctl --user restart terra-sdk-web-local.service

# 3. Existing 38 product cases (verifies v1 server fallback & counts[404] > 0 still pass)
python3 -B scripts/verify_web_product.py \
  --site viewer_verify_output/workstation_web/site \
  --browser /home/holo/wksp/terra-sdk-anti/terra-sdk-miniprogram/viewer_verify_output/vertical_scale_20261016/hardware_chrome155/chromium.sh

# 4. Offline UX benchmark (realistic & fast, Worker & Direct)
python3 -B scripts/verify_web_ux_benchmark.py \
  --network-profile realistic --execution both --allow-gate-failures \
  --output-dir viewer_verify_output/m2_ux_realistic
python3 -B scripts/verify_web_ux_benchmark.py \
  --network-profile fast --execution both --allow-gate-failures \
  --output-dir viewer_verify_output/m2_ux_fast

# 5. B2 hardware atomic-step gate (Worker + Direct <= 2.5 ms)
WEB_SDK_BROWSER_BIN=/home/holo/wksp/terra-sdk-anti/terra-sdk-miniprogram/viewer_verify_output/vertical_scale_20261016/hardware_chrome155/chromium.sh \
  LIGHTWEIGHT_FROZEN_NAVIGATION=<frozen_b1_dir> \
  bash scripts/verify_lightweight_surface.sh
```

- **Numeric Exit Gates**:
  - `verify_lightweight_core.sh` & `verify_terrain_service.sh`: PASS, zero compiler warnings, ABI `55` / Worker `9`, native vs Wasm golden bit-exact match.
  - `verify_web_product.py`: `38/38` PASS (both WebGL1 `?webgl=1` and WebGL2 cases, zero pixel cracks on dyadic sub-tiles).
  - `m2_ux_realistic` & `m2_ux_fast` (`ux-zoom-deep`):
    - **`terrain404Count <= 16`**, **`terrain404Ratio <= 0.15`** (down from `580` / `100%`!).
    - **`ttfiMs <= 500 ms`**, **`maxVisualFreezeMs <= 500 ms`**, **`ttTargetMs <= 2500 ms` (realistic) / `<= 1500 ms` (fast)**, `progressiveStepCount >= 2`.
  - `m2_ux_realistic` (`ux-tilt-horizon`):
    - **`terrain404Count <= 20`**, **`terrain404Ratio <= 0.15`** (down from `484`!).
    - **`peakGpuGeometryMiB <= 40 MiB`** (down from `150–160 MiB` — `>75%` reduction!).
    - **`peakGpuTotalMiB <= 256 MiB`**.
  - B2 hardware gate: `direct` & `worker` PASS (`maximumAtomicMs <= 2.5 ms`).

#### Rollback Strategy & Risk Mitigations

- **Rollback**: Revert M2 commits cleanly to the M1 tag (`milestone-m1-green`), rebuild Wasm (`verify_lightweight_core.sh`), and restart `terra-sdk-web-local.service`. Note that because `scripts/build_product_site.js` stamps `assetRevision` across JS/Worker/Wasm atomically, reverting restores ABI `54 / 8` atomically with zero client/worker skew.
- **Risk 1 — Subtle Sub-Tile Triangle/UV Indexing Error on `texture_patterns[0..3]`**: A wrong UV rotation map or slice index offset in `subtile_index_table.js` could drop or duplicate triangles across dyadic sub-tiles. *Mitigation*: `dyadic_subtile_slice_test.js` mathematically proves that for every `(pattern ∈ 0..3, k ∈ 1..5)` combination, the union of all sub-tile slices covers the exact `4,096` triangles of the native `64×64` CBDAM uniform strip (`sdk/src/frame/mesh.cpp:9-65`) with zero duplicates, zero dropped triangles, and exact boundary vertex identity, plus `pan_quality_driver.js` GPU readback confirms `>= 99%` pixel coverage with zero hairline gaps.
- **Risk 2 — `verify_web_product.py:554` Expects `counts[404] > 0`**: On the frozen v1 fixture (`taian-interaction`), client Tier-3 decoupling must still hit the legitimate terrain boundary `404`s (a handful `<= 16`, NOT `0` and NOT `580`) when no manifest `availability` or `terrainDataMaxLevel` is supplied. *Mitigation*: Only set `terrainDataMaxLevel` in `apps/site/demo/app.js` when connecting to the unmodified `49` live upstream (or when manifest lacks `availability` AND dataset matches known globe profile), keeping unknown v1 fixtures exercising genuine boundary `patch_not_found`.
- **Risk 3 — `lightweight_b2_test.js` Tile Audit Assumptions**: `tests/web_sdk/lightweight_b2_test.js:11-43` inspects `draw.bindings[q]`. *Mitigation*: Preserve canonical per-quadrant `bindings` metadata (or emit sub-tile `bindings` array) and verify B2 `auditTiles` passes unchanged or with backward-compatible sub-tile error inspection (`actualMax <= targetPixelError`).

---

### M3: Horizon Base Ring, Continuous Drag Streaming & Patch Code Deletion

The [2026-12-18 desktop Web verification record](SDK_LIGHTWEIGHT_WEB_M3_STATUS.md) tracks this milestone and the M4 checks against the same release ID. The exit criteria below still apply.

**Goal**: Eliminate the `71.4%` L0 blank horizon on `0° -> 78°` tilt (`<= 10.0%` L0 terrain & imagery, first horizon detail `<= 800 ms`), enable continuous non-aborting drag streaming (Pillar 4), and execute the **Pillar 5 De-Bloating & Deletion Map** to cut `~2,600` net LOC, track Web size against the **650 KiB advisory reference**, and restore Desktop GPU budget to **`200 MiB` surface (`<= 240 MiB` total)**.

#### Parallel Disjoint File Ownership Slices

| Slice | Owner Role | Strictly Owned Files | Must Not Touch |
| :--- | :--- | :--- | :--- |
| **M3-A** | C++ Horizon Base Ring Author | **Edit**: `sdk/include/terra/frame/lod.hpp`, `sdk/src/frame/lod.cpp`, `sdk/src/frame/surface_mesh.cpp`<br>**New**: `sdk/tests/horizon_base_ring_test.cpp` (or added to `terra_sdk_frame_tests`) | `sdk/js/*`, `adapters/*`, `apps/*` |
| **M3-B** | Continuous Drag & Viewer Slimming Author | **Edit**: `sdk/js/runtime/lightweight_viewer.js`, `sdk/js/runtime/scene_state.js`, `sdk/js/runtime/lightweight_profile.js` (restore Desktop surface budget `320 -> 200 MiB`, feedback `32 -> 24 MiB`, total GPU `<= 224 MiB`)<br>**Delete**: `sdk/js/camera/orbit_coverage.js` (21 LOC, only used by deleted `orbitCuts`) | `sdk/src/*`, `sdk/js/terrain/*`, `sdk/js/runtime/frame_surfaces.js`, `adapters/webgl/*` |
| **M3-C** | Scene & Pipeline Patch Deletion Author | **Edit**: `sdk/js/terrain/terrain_scene.js`, `sdk/js/runtime/frame_surfaces.js`, `sdk/js/runtime/frame_pipeline.js`, `adapters/webgl/render_hal.js`, `adapters/webgl/lightweight_surface.js`, `adapters/webgl/resident_imagery_demand.js`, `adapters/browser/fenced_validation.js` (remove `rootDepthPrefix`, `landingTarget`/`blitFramebuffer`, `orbitCuts`, `imageryHandoff`, `nextImageryWave`, `localGapCut`, `focusCut`), `scripts/sdk_modules.js`, `scripts/stage_lightweight_sdk.js` (record advisory sizes, 650 KiB for the Web total and 150 KiB for Wasm)<br>**Delete**: `sdk/js/terrain/coherent_imagery.js` (310 LOC, replaced by `sdk/js/imagery/imagery_planner.js`) | `sdk/src/*`, `sdk/js/runtime/lightweight_viewer.js`, `apps/*` |
| **M3-D** | Test Suite Modernization Author *(runs alongside/after M3-C)* | **Edit**: `tests/js/frame_surface_pipeline_test.js`, `tests/js/progressive_imagery_test.js`, `tests/js/coherent_overview_test.js`, `tests/js/lightweight_release_test.js`, `tests/web_sdk/orbit_resident_imagery_driver.js`, `tests/web_sdk/orbit_tilt_continuity_driver.js`, `tests/web_sdk/ready_overview_orbit_driver.js` | `sdk/src/*`, `sdk/js/*`, `adapters/*` |

#### Concrete Engineering Tasks

1. **Slice M3-A (Unified CBDAM `HorizonBaseRing` inside `lod.cpp`)**:
   - Replace aggressive top-down `viewRestricted` frustum pruning with a two-tier unified CBDAM cut inside `lod.cpp` (matching `SDK_LIGHTWEIGHT_STREAMING_REFACTOR_DESIGN.md` §7.1):
     - **In-frustum**: normal full screen-space pixel error (`terrainPixelError`, e.g., `1.25–1.5 px`).
     - **Off-frustum Horizon Base Ring** (front hemisphere within `base_ring_radius_metres = min(600 km, max(40 km, 25 * range))`): coarse radial error (`base_ring_threshold ≈ 0.015`, ~12× coarser than foreground) across geometry levels **`L8–L18`** (`level <= min(18, maximum_data_level)` — inner `0–25 km` at `L16–L18`, mid `25–80 km` at `L12–L15`, outer `80–185 km` at `L8–L11`), typically adding `~64–96` fragments (`2.2–3.3 MiB` geometry, hard cap **`150` fragments = `5.1 MiB`** Desktop / `72` Mobile / `48` Mini) inside the **same closed CBDAM DAG** — guaranteeing **zero seams, zero skirts, zero cracks** between foreground and horizon!
   - Verify with unit test (`horizon_base_ring_test`) that tilting instantaneously from `0°` to `78°` immediately renders pre-refined `L8–L18` horizon geometry (`<= 5%` L0 terrain) on frame #0 after tilt.
2. **Slice M3-B (Continuous Drag Streaming + Desktop GPU Budget Restoration)**:
   - Remove the drag-preview abort cycle in `lightweight_viewer.js` (`AbortError` storm during active pointer drags): throttle terrain re-query cadence to `~80–120 ms` (or `> 5°` / `> 10%` pose delta) during continuous drag while letting already-arrived terrain records & imagery tiles land cleanly into `TerrainMeshCut` and `ImageryResidencyPool`!
   - Idle-warm regional imagery tiles (`z = 8–11`, `~12–20` tiles = `~4–7 MiB` texture budget) covering the `HorizonBaseRing` footprint at lowest priority (`priority = -10`) strictly after foreground settles.
   - Restore `lightweight_profile.js` Desktop GPU surface cap from `320 MiB` (`+32 MiB` feedback = `352 MiB`) down to `200 MiB` (`64 MiB` geometry + `144 MiB` shared texture pool, `+24 MiB` optional feedback = `224 MiB`), keeping Mobile (`200 MiB` total / `108 MiB` GPU: `24 MiB` geom, `96 MiB` tex) and Mini (`96 MiB` total / `42 MiB` GPU: `12 MiB` geom, `36 MiB` tex) ceilings unchanged with extra headroom.
3. **Slice M3-C (Pillar 5 De-Bloating & Deletion Map Execution)**:
   - Delete obsolete Dec 7–10 patch mechanisms across:
     - `sdk/js/terrain/terrain_scene.js` (`1,743 -> ~520 LOC`): delete `overviewCamera`, `primeLandingTexture`, `prepareLandingPicture`/`drawLandingPicture`, `nextImageryWave`, `imageryHandoff`, `focusCut`, `localGapCut`, `finishImageryPreview`, `orbitCuts` orchestration.
     - `sdk/js/runtime/frame_surfaces.js` (`1,273 -> ~550 LOC`): delete whole-cut imagery restaging, `flightCut`/`zoomCover`/`orbitCuts`, `surfaceBridge`/`rootBridges`, `restingGeneration`, `landingPicture`, `rootDepthPrefix` dual-pass composition.
     - `sdk/js/terrain/coherent_imagery.js` (`310 -> 0 LOC`): **delete entire file** (replaced by pure `sdk/js/imagery/imagery_planner.js`, `~150 LOC`, implementing the Coherent-At-Rest spatial cut).
     - `adapters/webgl/render_hal.js` (`692 -> ~480 LOC`) & `lightweight_surface.js`: delete `landingTarget`/`blitFramebuffer` FBO path and `rootDepthPrefix` depth-buffer clear/re-draw workaround.
     - `adapters/browser/fenced_validation.js` (`204 -> ~90 LOC`) & `adapters/webgl/resident_imagery_demand.js` (`73 -> ~35 LOC`): delete `landingPreparation`/`interruptedIdle`/`blendEnd` special-case state machine and simplify demand cache key.
     - `sdk/js/camera/orbit_coverage.js` (`21 -> 0 LOC`): **delete entire file** (unused once `orbitCuts` is removed).
   - Report the raw sizes of `terra_browser_bundle.js`, `terra_worker.js` and `terra_sdk.wasm` with their SHA-256 digests.
4. **Slice M3-D (Modernize White-Box Tests to Black-Box + New Pool Telemetry)**:
   - Update `orbit_resident_imagery_driver.js`, `orbit_tilt_continuity_driver.js`, and `ready_overview_orbit_driver.js` to stop probing deleted `p.orbitCuts` / `s.imageryHandoff` / `rootDepthPrefix` internals, while keeping ALL visual `panQualityOracle` checks (zero regression, `>= 99%` coverage, zero root bridges, exact cleanup `cpu=0, gpu=0, requests=0, core=true`).

#### Exact Exit Criteria & Verification Commands

```bash
cd /home/holo/wksp/terra-sdk-anti/terra-sdk-lightweight
mountpoint -q viewer_verify_output && ls -A viewer_verify_output >/dev/null

# 1. Rebuild core, record package sizes and verify zero compiler warnings
bash scripts/verify_lightweight_core.sh
ls -la viewer_verify_output/lightweight_batch/verified-release/web/

# 2. Rebuild local 18766 site & restart service
systemctl --user restart terra-sdk-web-local.service

# 3. All 42 existing product tests PASS
python3 -B scripts/verify_web_product.py \
  --site viewer_verify_output/workstation_web/site \
  --browser /home/holo/wksp/terra-sdk-anti/terra-sdk-miniprogram/viewer_verify_output/vertical_scale_20261016/hardware_chrome155/chromium.sh

# 4. ALL 4 UX scenarios x Worker & Direct MUST PASS (NO --allow-gate-failures!)
python3 -B scripts/verify_web_ux_benchmark.py \
  --network-profile realistic --execution both \
  --output-dir viewer_verify_output/m3_ux_realistic
python3 -B scripts/verify_web_ux_benchmark.py \
  --network-profile fast --execution both \
  --output-dir viewer_verify_output/m3_ux_fast
```

- **Numeric Exit Gates**:
  - **ALL 8/8** offline `realistic` cases (`4 scenarios × {worker, direct}`) and **ALL 8/8** offline `fast` cases exit `0` with `gatesPassed: true` (ZERO `--allow-gate-failures`!).
  - Specifically on `ux-tilt-horizon`:
    - **`maxL0TerrainPct <= 10.0%`**, **`maxL0ImageryPct <= 10.0%`** (down from `71.4%`!).
    - **`horizonFirstDetailMs <= 800 ms`** (down from `7,130 ms`!).
    - **`ttTargetMs <= 3000 ms` (realistic) / `<= 1800 ms` (fast)** (down from `13,530 ms`!).
    - **`foregroundCollapseDurationMs == 0`**, **`peakGpuGeometryMiB <= 30 MiB`**, **`peakGpuTotalMiB <= 240 MiB`**.
  - **Bundle & Code Hygiene**:
    - Web 3-piece sum (`terra_browser_bundle.js` + `terra_worker.js` + `terra_sdk.wasm`) advisory reference **650 KiB (665,600 B)**.
    - Net LOC reduction across `terrain_scene.js`, `frame_surfaces.js`, `lightweight_viewer.js`, `coherent_imagery.js`, `render_hal.js`, `visible_imagery_demand.js` **`>= 2,000` LOC deleted**.
  - `verify_web_product.py`: `42/42` PASS.

#### Rollback Strategy & Risk Mitigations

- **Rollback**: Revert M3 commits back to `milestone-m2-green`, rebuild via `verify_lightweight_core.sh`, restart `terra-sdk-web-local.service`. (Wasm ABI stays `55 / 9` across M2 and M3.)
- **Risk 1 — Horizon Base Ring Excess Geometry/Memory at Extreme Altitudes**: If off-frustum ring error threshold is too tight, it could blow past `~64–96` typical fragments and hurt B2 memory/CPU time. *Mitigation*: Enforce hard off-frustum ring fragment cap (`maxHorizonFragments = 150` = `5.1 MiB` Desktop / `72` Mobile / `48` Mini) and geometry level cap `level <= min(18, maximum_data_level)` inside `lod.cpp`.
- **Risk 2 — Drag Streaming Causing Jitter on Low-End GPUs**: Continuous updates during drag must never cause `inputToSubmitP95 > 16.7 ms` or `maximumAtomicMs > 2.5 ms`. *Mitigation*: Weight-capped GL upload scheduler from M1 remains strictly enforced during drag; upload budget cuts in half (`<= 2` textures/frame) while `interactionActive === true`.

---

### M4: Web App Productization & Full `18766` Verification Gate

The [desktop Web v1 decision](SDK_LIGHTWEIGHT_WEB_V1_20261226.md#签发判定)
applies to the named release only. The full numerical targets below remain
the basis of the strict automated report.

**Goal**: Polish the Web Demo App (`http://127.0.0.1:18766/demo/globe/` and `/demo/planar/`), HUD, and Diagnostics panel for real product use, verify **every single automated & live gate** against `18766` (WebGL1, WebGL2, Worker, Direct, Blue Marble, Tianditu, Planar, B2, 42 product cases, 8/8 offline UX cases, and bounded `--live-18766` UX validation with online cleanup proof), and complete manual interactive workstation sign-off BEFORE entering M5.

#### Parallel Disjoint File Ownership Slices

| Slice | Owner Role | Strictly Owned Files | Must Not Touch |
| :--- | :--- | :--- | :--- |
| **M4-A** | Demo App HUD & Diagnostics Polish Author | **Edit**: `apps/site/demo/app.js`, `apps/site/demo/viewer_status.js`, `apps/site/demo/index.html`, `apps/site/demo/styles.css`, `apps/site/site.js`<br>**Edit Tests**: `tests/web_sdk/viewer_status_test.js`, `tests/web_sdk/diagnostics_copy_contract.js`, `tests/web_sdk/product_ui_driver.js` | `sdk/**`, `adapters/**`, `services/**` |
| **M4-B** | Product Site & Download Bundle Verifier | **Edit**: `scripts/build_product_site.js`, `scripts/check_product_site.js`, `apps/site/downloads/index.html`, `apps/site/docs/quickstart/index.html` (sync ABI 55 / Worker 9 / `terrainDataMaxLevel` option examples) | `sdk/**`, `adapters/**`, `apps/site/demo/*` |
| **M4-C** | End-to-End `18766` Certification Runner *(after M4-A & M4-B land)* | `viewer_verify_output/m4_web_certification_*` evidence only; runs all automated + bounded live `18766` gates and records signed evidence report in `docs/SDK_LIGHTWEIGHT_WEB_PERFORMANCE_BASELINE.md` (updated cleanly for the refactored baseline). | Any source code files under `sdk/**`, `adapters/**`, `apps/**`. |

#### Concrete Engineering Tasks

1. **Slice M4-A (Demo UI / HUD / Diagnostics Product Polish)**:
   - Update `apps/site/demo/app.js` & `viewer_status.js` diagnostics panel (collapsed by default, zero cost when hidden) to expose clean streaming telemetry:
     - Streaming state (`streaming` / `refining` / `ready` / `source-limited` / `capacity-limited`)
     - Terrain & Imagery pool metrics (`Terrain active/queued + 200/404`, `Imagery pool resident/loading + LRU hit%`, `Dyadic sub-tile draws`)
     - Memory breakdown (`CPU workspace + LRU`, `GPU Geometry / Texture / Static IBO / Total MiB`, `Wasm MiB`)
     - Timing (`input->submit P95`, `max atomic ms`).
   - Verify clean i18n strings (ZH + EN) in `apps/site/site.js`, copy-to-clipboard stability (`diagnostics_copy_contract.js`), resize handling, WebGL context-loss recovery (`S6`), and `pagehide`/`beforeunload` zero-leak `destroy()`.
   - Verify WebGL1 (`?webgl=1`), WebGL2, Direct (`?execution=direct`), Worker (default), Globe (`blue-marble` & `tianditu-img-c`), and Planar (`ps-1k`) modes all render cleanly with zero console errors.
2. **Slice M4-B (Product Site & Standalone Consumer Parity)**:
   - Ensure `/downloads/` serves the exact `terra_browser_bundle.js`, `terra_worker.js`, `terra_sdk.wasm` hashes (`release.json` `abi: 55, workerProtocol: 9`) running on `/demo/globe/` and `/demo/planar/`.
   - Confirm standalone Web consumer page (`consumer` case in `verify_web_product.py`) loads cleanly with backwards-compatible `TerraWebSdk.viewer.TerraViewer.create(...)` signature.
3. **Slice M4-C (Full `18766` Web Product Certification Battery)**:
   - Rebuild verified release (`verify_lightweight_core.sh`), restart `terra-sdk-web-local.service`, confirm `http://127.0.0.1:18766/assets/release.json` reports `abi: 55, workerProtocol: 9` and exact SHA-256 hashes.
   - Execute full certification battery below and capture evidence bundle under `viewer_verify_output/m4_web_certification/`.
   - Perform bounded manual interactive walkthrough on `http://127.0.0.1:18766/demo/globe/?imagery=tianditu-img-c` (startup, deep zoom Beijing/Taian, `0° -> 78°` tilt + 360° orbit, Blue Marble <-> Tianditu switch, rapid pan/zoom/tilt interrupt) and close browser cleanly.

#### Exact Exit Criteria & Verification Commands

```bash
cd /home/holo/wksp/terra-sdk-anti/terra-sdk-lightweight
mountpoint -q viewer_verify_output && ls -A viewer_verify_output >/dev/null

# 1. Core & product site rebuild + 18766 restart
bash scripts/verify_lightweight_core.sh
systemctl --user restart terra-sdk-web-local.service
node tests/web_sdk/viewer_status_test.js
node tests/web_sdk/diagnostics_copy_contract.js

# 2. All 42 offline Web product cases + deployed 18766 verification
BROWSER=/home/holo/wksp/terra-sdk-anti/terra-sdk-miniprogram/viewer_verify_output/vertical_scale_20261016/hardware_chrome155/chromium.sh
python3 -B scripts/verify_web_product.py --site viewer_verify_output/workstation_web/site --browser "${BROWSER}"
python3 -B scripts/verify_web_product.py --deployed --browser "${BROWSER}"

# 3. Full offline UX streaming suite (realistic + fast, Worker + Direct — 16/16 GREEN)
python3 -B scripts/verify_web_ux_benchmark.py --network-profile realistic --execution both \
  --output-dir viewer_verify_output/m4_ux_realistic
python3 -B scripts/verify_web_ux_benchmark.py --network-profile fast --execution both \
  --output-dir viewer_verify_output/m4_ux_fast

# 4. Bounded live 18766 UX streaming validation + online cleanup gate
python3 -B scripts/verify_web_ux_benchmark.py --live-18766 --execution both \
  --output-dir viewer_verify_output/m4_ux_live_18766

# 5. B2 hardware atomic-step gate (Worker + Direct <= 2.5 ms)
WEB_SDK_BROWSER_BIN="${BROWSER}" LIGHTWEIGHT_FROZEN_NAVIGATION=<frozen_b1_dir> \
  bash scripts/verify_lightweight_surface.sh

# 6. Verify Online Resource Cleanup Gate directly
python3 -c "import sys; sys.path.insert(0, 'scripts'); from workstation_web_state import upstream_state; s = upstream_state(); print(s); assert s['serviceActive'] and not s['upstreamSockets']"
```

- **Numeric Exit Gates**:
  - `verify_web_product.py` (offline + `--deployed`): **100% PASS**, served asset SHA-256 hashes match `verified-release`, `cleanup == {cpu:0, gpu:0, requests:0, core:true}`.
  - `verify_web_ux_benchmark.py`:
    - Offline `realistic` (`8/8` cases): `gatesPassed: true`.
    - Offline `fast` (`8/8` cases): `gatesPassed: true`.
    - Live `18766` (`8/8` cases): `gatesPassed: true`, `onlineCleanupPassed: true` (`upstreamSockets: []`).
  - B2 hardware gate: `direct` & `worker` PASS (`maximumAtomicMs <= 2.5 ms`, post-flight `<= 1,500 ms`).
  - Record the Web 3-piece size against the advisory 650 KiB reference. Desktop GPU peak `<= 256 MiB` (target `<= 240 MiB`), geometry VRAM `<= 80 MiB` (target `<= 30 MiB`).
  - Tag `web-product-v1-ready` created on `feature/lightweight-sdk`.

#### Rollback Strategy & Risk Mitigations

- **Rollback**: Tag `milestone-m3-green` remains immediately deployable if any M4 UI/HUD regression appears; HUD changes are strictly isolated under `apps/site/` with zero risk to `sdk/` or `adapters/`.
- **Risk — Live Tianditu Upstream Flakiness During `--live-18766`**: Real internet jitter on Tianditu can exceed deterministic offline curves. *Mitigation*: Deterministic offline `realistic` (`P50=50ms / P95=1100ms / Max=2300ms`) is the authoritative CI/regression gate; `--live-18766` validates real end-to-end network integration against `49.233.185.96` + Tianditu, and any upstream HTTP 5xx/timeout is reported honestly (never masked or retried until lucky, per `docs/SDK_RELEASE.md:98-100`).

---

### M5: Formal Multi-Platform SDK Release Closure

**Goal**: Close every remaining multi-platform SDK release requirement AFTER the Web App product is fully proven on `18766`: fix legacy `tests/js/transport_hal_test.js:121`, pass the entire `verify_baseline.sh` + `verify_sdk_release.sh` matrix (Native C++14/C ABI `49`, Terrain Service v1.1, Mini Program Wasm & CommonJS, Web standalone archive, SPDX SBOM), execute cross-browser WebGL smoke (Firefox + Safari/WebKit), record H5 & WeChat Mini Program device acceptance, and finalize release documentation & immutable tag.

#### Parallel Disjoint File Ownership Slices

| Slice | Owner Role | Strictly Owned Files | Must Not Touch |
| :--- | :--- | :--- | :--- |
| **M5-A** | Legacy Transport Test Fix Author | **Edit**: `tests/js/transport_hal_test.js` (and `adapters/browser/response_body.js` ONLY if bounded preallocation is preferred; see root-cause note below) | `sdk/**`, `apps/**`, `services/**` |
| **M5-B** | Mini Program & H5 Parity Author | **Edit**: `adapters/miniprogram/image_decode.js`, `adapters/miniprogram/lightweight_viewer.js`, `scripts/miniprogram_bundle.js`, `apps/miniprogram/utils/lightweight_scenarios.js` (wire `ImageryResidencyPool` + dyadic sub-tiles + ABI 55 Direct-only execution cleanly in Mini Program CommonJS package) | `sdk/src/**`, `adapters/browser/**`, `apps/site/**` |
| **M5-C** | Cross-Browser & Release Packaging Verifier | **Edit**: `docs/SDK_RELEASE.md`, `docs/SDK_LIGHTWEIGHT_V1_RELEASE_TARGET.md`, `docs/SDK_LIGHTWEIGHT_WEB_PERFORMANCE_BASELINE.md` (sync ABI 55, Worker 9, advisory bundle sizes, new UX gates, and recorded evidence SHAs)<br>**Artifacts**: `workspace_old/package/release/*`, `viewer_verify_output/m5_release_*` | `sdk/**`, `adapters/**`, `tests/js/transport_hal_test.js` |

#### Concrete Engineering Tasks

1. **Slice M5-A (Fix `tests/js/transport_hal_test.js:121` Release Blocker)**:
   - **Verified Root Cause**: `tests/js/transport_hal_test.js:116-127` replaces `global.Uint8Array` to throw when `size === 8`, assuming `adapters/browser/transport.js` preallocates a buffer of `Content-Length` (`8` bytes) *before* calling `reader.read()`. In reality, `adapters/browser/transport.js:92` lazily initializes `new Uint8Array(0)` and streams chunks into `adapters/browser/response_body.js` `appendBodyChunk` *after* `reader.read()`.
   - **Resolution**: Keep `transport.js`'s superior streaming chunk allocation (which avoids trusting spoofed/oversized `Content-Length` headers before reading) and update `tests/js/transport_hal_test.js:116-127` to verify the actual invariant — that exceeding `maxResponseBytes` or hitting an allocation failure during `appendBodyChunk` cancels `reader` cleanly (`cancelled === true`) and rejects with the exact expected `Error` without leaking bytes.
2. **Slice M5-B (Mini Program & Mobile H5 Parity)**:
   - Verify `scripts/miniprogram_bundle.js` packages `ImageryResidencyPool`, `TileBindingResolver`, `imagery_planner.js`, and dyadic sub-tile IBOs (`k <= 3`, `3 × 24 KiB = 72 KiB` GPU) within Mini Program `350 KiB` code-size and `96 MiB` total (`42 MiB` GPU: `12 MiB` geometry, `36 MiB` textures; `36 MiB` Wasm; `48 MiB` CPU) ceilings (`sdk/js/runtime/lightweight_profile.js:7`, WebGL1 path, Direct execution, zero Worker dependency).
   - Run `bash scripts/verify_miniprogram_sdk.sh`, `bash scripts/verify_miniprogram_wasm.sh`, and `bash scripts/verify_miniprogram_device_evidence.sh` (when physical DevTools/Android/iOS evidence is supplied by owner; otherwise record explicitly as pending hardware sign-off per `docs/SDK_RELEASE.md:149-151` — never fabricate device evidence!).
3. **Slice M5-C (Full Release Gate, Cross-Browser Smoke & Immutable Packaging)**:
   - Run full sequential release pipeline:
     1. `bash scripts/verify_baseline.sh` (native C++14/CMake, decoder golden, services, builders, desktop clients, Wasm/source contracts).
     2. `bash scripts/verify_sdk_release.sh` (native `terra-sdk-<ver>-native.tar.gz`, Mini Program `terra-sdk-<ver>-miniprogram.tar.gz`, Web `terra-sdk-<ver>-web.tar.gz`, `release_manifest.json`, SHA-256 checksums, SPDX SBOM, product site, `verify_web_product.py`).
     3. Cross-browser WebGL smoke: Firefox (WebGL2 + `?webgl=1`) and Safari/WebKit (WebGL2/WebGL1) against offline fixture server — verify first paint, zoom, tilt, imagery switch, and clean `destroy()` with zero console errors.
   - Sync `docs/SDK_RELEASE.md` (currently stale at `ABI 53 / Worker 6`!) and `docs/SDK_LIGHTWEIGHT_V1_RELEASE_TARGET.md` to `ABI 55 / Worker 9`, refresh `package_sdk_release.sh` after the final doc commit so SPDX commit SHA matches HEAD (`docs/SDK_RELEASE.md:115-116`), restart `terra-sdk-web-local.service`, and verify `verify_web_product.py --deployed`.

#### Exact Exit Criteria & Verification Commands

```bash
cd /home/holo/wksp/terra-sdk-anti/terra-sdk-lightweight
mountpoint -q viewer_verify_output && ls -A viewer_verify_output >/dev/null

# 1. Previously failing legacy release test now passes
node tests/js/transport_hal_test.js

# 2. Full sequential baseline + multi-platform SDK release gate
BROWSER=/home/holo/wksp/terra-sdk-anti/terra-sdk-miniprogram/viewer_verify_output/vertical_scale_20261016/hardware_chrome155/chromium.sh
WEB_SDK_BROWSER_BIN="${BROWSER}" WEB_PRODUCT_BROWSER_BIN="${BROWSER}" \
  bash scripts/verify_baseline.sh
WEB_SDK_BROWSER_BIN="${BROWSER}" WEB_PRODUCT_BROWSER_BIN="${BROWSER}" \
  bash scripts/verify_sdk_release.sh

# 3. Verify release metadata, SPDX SHA match, and zero compiler warnings
python3 -B scripts/verify_sdk_release_metadata.py workspace_old/package/release

# 4. Sync deployed 18766 service with final release hashes & verify cleanup
systemctl --user restart terra-sdk-web-local.service
python3 -B scripts/verify_web_product.py --deployed --browser "${BROWSER}"
python3 -B scripts/verify_web_ux_benchmark.py --live-18766 --execution both \
  --output-dir viewer_verify_output/m5_final_live_18766
```

- **Numeric Exit Gates**:
  - `tests/js/transport_hal_test.js`: **PASS**.
  - `verify_baseline.sh` & `verify_sdk_release.sh`: **PASS**, zero `warning:` lines in every compiler log.
  - All 3 immutable archives (`web`, `native`, `miniprogram`) generated under `workspace_old/package/release/` with matching SHA-256 digests, SPDX commit SHA == `git rev-parse HEAD`, zero terrain `.data`/`.root` files or credentials leaked into packages, zero Qt/OpenGL/GDAL/PROJ/CURL symbols in `libterra_*.a`.
  - Record the Web 3-piece size against the advisory 650 KiB reference. ABI `55` / Worker `9` / Native C ABI `49` consistent across `release_manifest.json`, `assets/release.json`, and `docs/SDK_RELEASE.md`.
  - Firefox & Safari/WebKit smoke recorded (or explicitly flagged if Safari hardware is unavailable on Linux workstation — never forged!).
  - WeChat Mini Program DevTools / Android / iOS device acceptance verified via `verify_miniprogram_device_evidence.sh` (or explicitly listed as pending owner device run).
  - Online resource cleanup gate: `serviceActive: True`, `upstreamSockets: []`.

#### Rollback Strategy & Risk Mitigations

- **Rollback**: If any M5 multi-platform packaging check fails, `web-product-v1-ready` (M4) stays live and unaffected on `18766`; revert offending M5 slice independently without disturbing Web product streaming behavior.
- **Risk 1 — Mini Program `96 MiB` Total (`42 MiB` GPU) / WebGL1 Limit**: Dyadic sub-tile IBOs + `ImageryResidencyPool` must stay comfortably below Mini Program `lightweight_profile.js:7` caps (`12 MiB` geometry, `36 MiB` textures, `42 MiB` GPU total, `36 MiB` Wasm). *Mitigation*: Cap Mini Program profile to `k <= 3` (`3 × 24 KiB = 72 KiB` static IBO set), preserve `maximumTextureBytes = 36 MiB` and `maximumGeometryBytes = 12 MiB`, set `imageryConcurrentRequests = 4` and `terrainConcurrentRequests = 3`, validated by `tests/js/lightweight_release_test.js` + `S6` mini profile scenario.
- **Risk 2 — SPDX Commit Drift After Doc Edits**: Editing `docs/SDK_RELEASE.md` after packaging invalidates the SPDX commit SHA. *Mitigation*: Always re-run `scripts/package_sdk_release.sh` and `scripts/verify_sdk_release_metadata.py` after the final release commit, then re-verify deployed hashes on `18766`.

---

## 5. Cross-Milestone Risk Register & Contingency Matrix

| # | Risk | Affected Milestones | Likelihood / Impact | Concrete Mitigation & Detection |
| :--- | :--- | :---: | :---: | :--- |
| **R1** | White-box internal hooks in existing `tests/web_sdk/*_driver.js` fail when whole-cut `stageCut` / `orbitCuts` are removed | M1, M3 | High / Medium | Migrate white-box probes in the same milestone slice (`M1-D`, `M3-D`) while keeping 100% of black-box visual `panQualityOracle` and zero-leak assertions unchanged. |
| **R2** | Unmodified `49.233.185.96` terrain server still returns v1 `404` without `X-Terra-No-Descendants: 1` | M2, M4 | Certain / High | Tier 2 (`terrainDataMaxLevel` in `apps/site/demo/app.js`) + Tier 3 (client mesh-imagery decoupling + 16K negative cache) achieve `<= 16–20` 404s WITHOUT modifying `49.233.185.96`. Tier 1 (`terra_terrain_service` v1.1) stays ready for future authorized server deployment. |
| **R3** | B2 Worker `maximumAtomicMs <= 2.5 ms` regresses under higher batch size (`32`) or dyadic sub-tiles | M1, M2, M3 | Medium / High | Enforce weight-capped GL upload batching (`<= 4` mipmapped textures / `<= 8` VBOs per atomic step) in M1, chunk Direct-mode `core_facade.js` to `<= 4` records/yield in M2, and run B2 hardware gate at EVERY milestone (`M1`, `M2`, `M3`, `M4`). |
| **R4** | Subtle sub-tile triangle/UV indexing error on `texture_patterns[0..3]` | M2 | Low / High | Prove exact `4,096`-triangle union & boundary vertex identity algebraically in `dyadic_subtile_slice_test.js` across all `4 × 5 = 20` `(pattern, k)` combinations + verify `>= 99%` pixel coverage on `pan_quality_driver.js`. |
| **R5** | Persistent test storage mount `/mnt/1t/.../viewer_verify_output` becomes unreadable or unmounted | M0–M5 | Low / High | Every verification script runs `mountpoint -q viewer_verify_output && ls -A viewer_verify_output >/dev/null` as line 1 before writing any output. |
| **R6** | Online test leaves stale Chromium container or open socket against `49.233.185.96` / Tianditu | M0, M4, M5 | Low / High | Enforce `try/finally` viewer `destroy()` + container `kill` + profile deletion + `workstation_web_state.upstream_state()` assertion (`upstreamSockets: []`) as a hard failure condition in `verify_web_ux_benchmark.py` and `verify_web_product.py --deployed`. |

---

## 6. Recommended Execution Cadence (Parallel Swarm Deployment)

When executing this plan with an implementation swarm:

1. **M0** (`~0.5 day`): Single steward commits Dec 3–10 baseline + runs red-light UX benchmark capture.
2. **M1** (`~2–3 days`): Spawn 3 parallel workers (`M1-A`, `M1-B`, `M1-C`), merge via `M1-D`, verify with independent `@verifier` -> **L3 collapse, `overviewCamera` stall, LRU thrash, and B2 Worker `> 2.5 ms` failure are all gone on `18766`**.
3. **M2** (`~3–4 days`): Spawn 4 parallel workers (`M2-A`, `M2-B`, `M2-C`, `M2-D`), merge via `M2-E`, verify with independent `@verifier` -> **Terrain 404 storm (`580 -> <= 16`) and geometry VRAM bloat (`160 -> <= 30 MiB`) are eradicated; zoom TTFI drops `< 500 ms`**.
4. **M3** (`~2–3 days`): Spawn 3 parallel workers (`M3-A`, `M3-B`, `M3-C`), modernize tests via `M3-D`, verify with independent `@verifier` -> **71.4% blank horizon drops `< 10%`, bundle size recorded, GPU drops `<= 240 MiB`, ALL 16/16 offline UX cases turn GREEN**.
5. **M4** (`~1–2 days`): Spawn 2 parallel workers (`M4-A`, `M4-B`), execute `M4-C` full `18766` live + offline + B2 certification & manual walkthrough -> **Web App product sign-off complete (`web-product-v1-ready`)**.
6. **M5** (`~2 days` + external device sign-off): Spawn 3 parallel workers (`M5-A`, `M5-B`, `M5-C`) -> **Formal multi-platform SDK v0.1.0 release archives, SBOM, and documentation sealed**.
