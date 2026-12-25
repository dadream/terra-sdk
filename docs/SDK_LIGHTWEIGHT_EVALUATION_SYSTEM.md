# Terra Lightweight Web SDK — Interactive UX & Streaming Evaluation System

**Document Status**: Active Specification & Baseline Report (2026-12-10)  
**Target Repository**: `terra-sdk-lightweight` (`feature/lightweight-sdk`)  
**Measured Baseline Release**: `1d0ea9d59c8aa60b7e3da56dc00fa9426154710e410363936e62e0d2673cdc44` (ABI `54` / Worker Protocol `8`, Web 3-piece `810,892 B`, staged at `viewer_verify_output/workstation_web/site` and served on `127.0.0.1:18766`)  
**Companion Architecture & Roadmap Docs**:
- `docs/SDK_LIGHTWEIGHT_STREAMING_REFACTOR_DESIGN.md`
- `docs/SDK_LIGHTWEIGHT_PRODUCTIZATION_PLAN.md`
- `docs/SDK_LIGHTWEIGHT_WEB_INTERACTION_PRODUCT_CONTRACT.md`

---

## 1. Executive Summary

Prior to this evaluation system, the lightweight Web SDK passed **38/38** offline product regression cases (`scripts/verify_web_product.py` on release `1d0ea9d5...`; earlier Dec 10 release `23475587...` passed 36/36 before `interaction-orbit-tilt-{direct,worker}` was added). Yet live hardware-GPU interactive browsing on `127.0.0.1:18766` (1920×1080, Tianditu `img_c`, Worker mode) failed severely on basic user journeys:

1. **Deep zoom-in (`45 km → 7.4 km`)** stalls for **10.96–16.48 s**, burning **580–582 terrain HTTP 404s (`0` HTTP 200s, `100%` 404 waste)** before freezing for **5.76–8.79 s** waiting on a single monolithic uniform-L15 imagery cut.
2. **Zoom-in crossing `5 km` (`7.4 km → 2.5 km`)** triggers a blocking **`overviewCamera` pass (`1.99–2.22 s`)** and spikes GPU memory to **266 MiB**.
3. **Tilt-to-horizon (`0° → 78°`)** leaves **68.98%** of the ground viewport as 16-triangle **L0 root terrain & imagery** for **7.8–12.6 s** (`569–571` terrain 404s, `2,151` draws, `119.77 MiB` geometry), then `closeResidentCut()` wipes **100% of sharp foreground L15 imagery down to L3 (12-level regression)** for **7.69–8.32 s** with zero progressive refinement; warm heading orbit at `78°` then saturates geometry at **`159.97 MiB`**, textures at **`192.00 MiB`**, total GPU at **`311 MiB`**, and triggers **`2,483–2,498` input-cache LRU evictions vs `8–9` hits** (`< 0.4%` hit rate).
4. **Mixed interruption under tail latency** stalls input responsiveness (`29.4 ms` P95 vs `16.7 ms` target), triggers `7.7 ms` background atomic steps (vs `2.5 ms` budget), produces only `1` progressive step during slow downloads, and thrashes the input LRU (`1.3%` hit ratio, `303` evictions).

This document audits **why** the existing suites missed every one of these failures, defines the new **additive** UX & Streaming Evaluation System (`scripts/verify_web_ux_benchmark.py`, `tests/web_sdk/ux_streaming_common.js`, `tests/web_sdk/ux_streaming_driver.js`) that preserves 100% of the existing 38 product cases untouched, specifies all scenarios, WebGL safety invariants, and hard gates, and records reproducible offline (`realistic` and `fast`) plus bounded live (`18766`) baseline evidence.

---

## 2. Forensic Audit of Existing Test Suites & Blind Spots

### 2.1 Existing Test Inventory

| Suite / File | Cases / Scope | Primary What It Actually Checks | Key Limitations |
|---|---|---|---|
| `scripts/verify_web_product.py` | **38 offline** (`basic` 11, `continuity` 10, `interrupt` 2, `visual` 14, `pressure` 1) + **6 `--deployed`** | Release manifest hashes, basic controls, pan pixel continuity, Taian orbit/range ratcheting, interrupt cancellation, ready-state imagery coherence, warm-orbit texture residency, zero-leak `destroy()`. | Zero TTFI gate; relaxed 5–55 s settle timeouts; pre-positioned Taian starts without startup L3 residue; no `0°→78°` tilt; no L15→L3 collapse check; no 404-waste or LRU-thrash gate; unrealistically flat latency. |
| `tests/web_sdk/interaction_sequence_driver.js` | `interaction-taian-{direct,worker,pressure}` | 27 scripted actions starting at Taian `4,202.3 m, 45°`, anchor drift `≤ 2/5 px`, orbit range preservation, camera ground floor, final `panQualityOracle`. | Jumps straight to `setView(4202.3m, 45°)` at line 256 immediately after `draws > 0` (never settles startup L3 cache); `convergenceMs <= 5000` (line 134); `until(..., 12000..30000)` (lines 115, 260); zero network delay; no deep zoom-in from `45 km` or `0°→78°` tilt. |
| `tests/web_sdk/orbit_tilt_continuity_driver.js` | `interaction-orbit-tilt-{direct,worker}` | 7 right-drag turns starting at Taian `8,828.7 m, 45°` (`45°→80°` etc.), 192 MiB texture pressure, regional replacement, final `panQualityOracle`. | Starts at `45°` (not top-down `0°`), so no `69%` L0 horizon blank; **34 s timeout** per turn (`until(..., 34000)`, line 108); witnesses ONLY run at end pose (`near`, line 72–73), never at mid-drag/+500ms/+1500ms/+3000ms; regression detector ONLY checks `prev.levels[i] > 1 && levels[i] === 1` (L0 only, line 82) on `prev.revision === c.spec.revision` (same geometry only!), completely blind to cross-cut **L15→L3** collapse! |
| `tests/web_sdk/orbit_resident_imagery_driver.js` | `interaction-orbit-resident-{direct,worker}` | Pure yaw rotation (`15°, 45°, 90°, 90°, -90°, +90°`) at `10,783.4 m, 45°`, warm-return zero-upload check, `179/725 ms` delay. | Fixed `45°` tilt, fixed range; 30 s timeout per turn (line 129); no `0°→78°` tilt, no deep zoom, no L3 residue from cold global startup. |
| `tests/web_sdk/interaction_interrupt_driver.js` | `interaction-interrupt-{direct,worker}` | 12-notch outward zoom from `4,202.3 m, 85°` + mid-load pan/tilt under fixed `179/725 ms` delay. | Uses `250 ms` stall cap instead of `16.7 ms` P95 (line 174); `40 s` final settle timeout (line 162); flat `179/725 ms` (90%/10%) lacks `1100–2300 ms` tail; no LRU hit/eviction or terrain 404 gate. |
| `tests/web_sdk/interaction_visual_driver.js` | `interaction-{outward,orbit}-{direct,worker}` | `1.6 km → 6.8 km` outward zoom coherence and `45°→85°` cold-orbit pose smoothness. | Tests **zoom-out** (`outward`), not deep **zoom-in** (`45 km → 7.4 km → 2.5 km`); `45–50 s` timeouts (lines 185, 192, 201); no `0°→78°` horizon blank or L15→L3 check. |
| `tests/web_sdk/imagery_coherence_driver.js` & `ready_overview_orbit_driver.js` | `interaction-{coherent,wide-ready,cold-refining}-*` | Settled uniform L10 at `131 km` / L7 at `1,600 km`, and cold `54.2°→73.4°` pose acceptance. | `40–55 s` timeouts; `wide-ready` explicitly enforces uniform single-level cuts at rest without bounding wait freeze or progressive updates during zoom-in. |
| `tests/benchmarks/web_performance/` (`run.py`, `routes.py`, `analyze.py`, `README.md`) | `W1`, `W1X`, `W2`, `W2G`, `W2GB`, `W3`, `taian` (`T`/`I`/`J`/`C`) | Strict hardware timing (`1.5 s` J / `1.0 s` T,I convergence, `16.7 ms` input P95, `2.5 ms` atomic max, `8/12 ms` main-thread frame budget) at `1280×757`. | Smaller `1280×757` viewport (vs `1920×1080` desktop); default `0 ms` local delivery (`--rtt-ms 0`, no P95=1100/Max=2300 ms tail distribution); `W1X` stops at `17.08 km` (never crosses `5 km` `overviewCamera` or `7.4 km` L15 404 storm); no `0°→78°` horizon tilt or L15→L3 regression oracle; `I` group freezes geometry and skips terrain 404 storms. |
| `docs/SDK_LIGHTWEIGHT_WEB_INTERACTION_PRODUCT_CONTRACT.md` | Product acceptance spec | Documents Taian capacity expansion (`200→320→352 MiB` GPU), `5 s` stall cap, coherence, and resident orbit handoff. | Explicitly defers real latency/performance gates to the separate benchmark matrix (lines 119–123, 278–279, 347–348) and treats `320/352 MiB` GPU and `6.6 s` slow-source recovery as acceptable for product continuity tests. |

### 2.2 Summary of the 8 Structural Evaluation Blind Spots

1. **Relaxed Timeouts Masked Multi-Second Stalls**: `verify_web_product.py` drivers used `12–55 s` `until(...)` timeouts and `5 s` convergence caps (`interaction_sequence_driver.js:134`), allowing `11–21 s` stalls to pass silently.
2. **Pre-Positioned Starts Eliminated Startup L3 Cache Residue**: Every Taian driver (`interaction_sequence_driver.js:256`, `orbit_tilt_continuity_driver.js:96`, `orbit_resident_imagery_driver.js:117`) called `setView(...)` right after `draws > 0` before cold global startup settled. Without startup `L3` textures in GPU cache, `closeResidentCut()` never triggered the catastrophic **L15/L16 → L3** collapse on tilt.
3. **No Top-Down `0° → 78°` Horizon Tilt Coverage**: All oblique continuity drivers started at `45°` (or `54.2°` / `85°`), where far-horizon geometry was already partially resident, masking the `69–71%` L0 root blank on `0° → 78°` tilt.
4. **Blind Pixel Regression Oracle**: `orbit_tilt_continuity_driver.js:81-82` only flagged pixel regressions to **L0** (`levels[i] === 1`) within the **same geometry revision** (`prev.revision === c.spec.revision`). It was mathematically incapable of detecting a cross-cut **L15 → L3** (`levels[i] === 4`) collapse.
5. **No TTFI or Visual Freeze Gate**: Existing tests checked only final `settled` / `ready`, never measuring time-to-first-visible-improvement (TTFI), progressive imagery step count, or longest zero-progress freeze (`maxVisualFreezeMs`).
6. **No Terrain 404 Waste or `overviewCamera` Blocking Gate**: In fact, `verify_web_product.py:554` only asserted `counts[404] > 0`, never capping 404 volume or ratio (`580` 404s / `100%` waste) and never timing blocking `overviewCamera` passes (`terrain_scene.js:328-332`, `terrain_navigation.js:168-176`).
7. **Unrealistic Network Latency Distributions**: Offline drivers ran either at `0 ms` loopback or a bimodal `179 ms / 725 ms` (90%/10%) sleep (`verify_web_product.py:393`), missing real Tianditu tail latency (`P50 ≈ 50 ms`, `P95 ≈ 1,100 ms`, `Max ≈ 2,300 ms`) and realistic terrain RTT (`~25 ms`) that amplifies 580 serialized 404s into a `5–7 s` stall.
8. **No Input-Cache LRU Thrashing Gate**: Existing drivers recorded `cacheHits` casually but never gated `lruHitRatio` or `lruEvictions`, completely missing `2,483–2,628` evictions vs `4–9` hits.

---

## 3. Architecture of the New UX & Streaming Evaluation System

The new evaluation system is **100% additive**: zero production files (`sdk/**`, `adapters/**`, `apps/**`) and zero existing tests (`scripts/verify_web_product.py`, `tests/web_sdk/*`, `testdata/**`) are modified.

```mermaid
flowchart LR
    CLI["scripts/verify_web_ux_benchmark.py"] --> Mode{"Mode"}
    Mode -- "Default: Offline Reproducible" --> Terrain["Native terra_terrain_service<br/>(2,873 merged real CBDAM patches)"]
    Mode -- "Default: Offline Reproducible" --> Proxy["Abort-Aware Local HTTP Proxy<br/>(Terrain RTT + Imagery Tail P50/P95/Max)"]
    Terrain --> Proxy
    Proxy --> Runner["scripts/run_chromium_evidence.js<br/>(Hardware Vulkan Chromium 1920x1080)"]
    Mode -- "Opt-in: --live-18766" --> Live["127.0.0.1:18766<br/>(Real 49 Terrain + Tianditu)"]
    Live --> Runner
    Runner --> Driver["tests/web_sdk/ux_streaming_driver.js<br/>(CDP Trusted Input, 4 Scenarios)"]
    Driver --> Common["tests/web_sdk/ux_streaming_common.js<br/>(Frame-0 Hook, Safe !validating Oracle,<br/>FG Collapse Detector, Hard Gates)"]
    Common --> Artifacts["viewer_verify_output/ux-benchmark-*/<br/>(report.json, case.json, PNGs)"]
    CLI --> Cleanup["Strict Cleanup Gate<br/>(viewer.destroy + Docker rm +<br/>profile rm + upstream_state)"]
```

### 3.1 Owned Files

| File | Responsibility |
|---|---|
| `tests/web_sdk/ux_streaming_common.js` | Self-contained frame-0 bootstrap injector (`Page.addScriptToEvaluateOnNewDocument`), transport/network 200/404/abort observer, zero-GL-overhead every-frame draw summary & visual transition tracker, **strict `!hal.validating` WebGL oracle wrapper** (`runSafeOracleSync` / `requestSafeOracle`), foreground bottom-35% band & draw-level collapse detector (`analyzeForegroundRegression`), progressive step & freeze-gap analyzer (`analyzeProgressiveSteps`), trusted input-to-submit analyzer (`analyzeInputLatency`), and canonical `TARGET_GATES` (`lines 1053–1098`). |
| `tests/web_sdk/ux_streaming_driver.js` | CDP trusted-input scenario orchestrator executing `ux-startup-cold`, `ux-zoom-deep`, `ux-tilt-horizon`, and `ux-mixed-interrupt-tail` on `1920×1080`, starting from static `/downloads/` to prevent missed frame-0 startup telemetry and wasted upstream requests, and enforcing `window.__terraProductDemo.destroy()` + `await viewer.destroy()` zero-leak cleanup in `finally`. |
| `scripts/verify_web_ux_benchmark.py` | Standalone CLI runner supporting offline reproducible mode (`--network-profile realistic|fast|custom`) using the merged frozen CBDAM repository (`2,873` real HTTP 200 patches served via native `terra_terrain_service` + deterministic `blake2b` tail-latency level-labeled JPEG proxy with abort-aware sleep `sleep_or_client_closed`) and explicit opt-in `--live-18766` bounded validation with `mountpoint`, Docker container ownership cleanup (`close_workstation_browser`), and `workstation_web_state.upstream_state()` assertions. |

### 3.2 Critical WebGL Safety Contract (`!hal.validating`)

Calling `panQualityOracle` while `pipeline.renderHAL.validating === true` executes shader compile/link, FBO setup, and `gl.readPixels` during an active deferred WebGL upload group (`adapters/webgl/render_hal.js:188,242,273`), corrupting `uploadError()`'s `gl.getError()` check and causing spurious `gpu_upload` / `surfaceFailures`.

`ux_streaming_common.js` (`lines 295–471`) enforces **zero-corruption WebGL oracle safety**:
1. **Every-frame telemetry touches zero GL APIs**: `summarizeDrawsSafe()` inspects `lastSubmission.draws` and cut metadata purely in JS to track draws, terrain/imagery levels, cut swaps, texture counts, and GPU/CPU bytes on every single frame (including during active `hal.validating`).
2. **Synchronous `!hal.validating` gate**: `runSafeOracleSync()` checks `if (hal.validating)` immediately on entry and again right before `window.panQualityOracle(...)`, plus verifies `evalState.lastPaintedCut === (p.lastPaintedCut || p.displayedCut)` and `evalState.lastRootCut === p.rootCut` so no stale or unpinned draw is ever rasterized.
3. **Bounded async deferral**: `requestSafeOracle()` waits up to `maxWaitMs` (120–350 ms) polling for `!hal.validating` (incrementing `deferredForValidating`), and skips rather than ever invoking `panQualityOracle` during validation.
4. **Hard Gate on Every Scenario**: `webgl.zeroOracleWhileValidating` asserts `oracleStats.oracleCallsWhileValidating === 0`. Across all baseline runs, `oracleCallsWhileValidating` was **`0`** and `surfaceFailures` was **`0`** (including `fast` mode where a genuine `hal.validating === true` race occurred and was safely deferred: `deferredForValidating = 1, oracleCallsWhileValidating = 0`).

### 3.3 Forward-Compatibility with the Streaming Refactor (M1–M5)

To evaluate both today's monolithic cut-swap SDK (ABI 54) and tomorrow's decoupled streaming SDK (ABI 55 / Worker 9):
- Internal legacy hooks (`navigation.converge` `overviewCamera` timing, `pipeline.stageCut` cancellation tracking) are **feature-detected** (`if (typeof ... === 'function')`), cleanly reporting `0` blocking passes once `overviewCamera` and whole-cut `stageCut` are deleted.
- `summarizeDrawsSafe()` reads both legacy static `spec.bindings[q].texture` and dynamic per-draw `draw.bindings[q].textureKey` so in-place `TileBindingResolver` updates count as genuine progressive visual improvements even without a geometry cut swap.
- Offline proxy responses include `Cache-Control: public, max-age=3600` on `/terra/v1/` routes: the current baseline bypasses browser HTTP cache via `cache: 'no-store'` (`adapters/browser/transport.js:85`), while the refactored SDK (`cache: 'default'`) automatically earns real HTTP cache reuse on warm revisits.

### 3.4 Offline Reproducible Latency Profiles

- **Terrain Fixture**: Merges all 4 hash-verified offline packs (`navigation_terrain`, `beijing-navigation`, `web-product`, `taian-interaction`: `9,425` total captured records, **`2,873`** unique HTTP 200 CBDAM patches, zero conflicts, `fixtureId = bb4bd1ec83edeafa...`) into `terra_web_fixture_repository` and serves them through real native `terra_terrain_service --min-level 0 --max-level 30`.
- **`--network-profile realistic` (Default)**:
  - Terrain RTT (`terrain_delay_ms`): deterministic `blake2b` per patch key `(kind, i, j, k)` → **P50 = 25 ms, P95 ≈ 45–52 ms, Max = 90 ms** (matching workstation RTT to `49.233.185.96`).
  - Imagery Tail Latency (`imagery_delay_ms`): deterministic `blake2b` per tile `(z, x, y)` → **P50 = 50 ms, P95 = 1,100 ms, Max = 2,300 ms** (matching measured Tianditu tail latency; L0 roots capped at `≤ 35 ms`).
  - Abort-aware waiting (`sleep_or_client_closed`): polls client socket with `select` + `MSG_PEEK` every 25 ms so `AbortController` cancellations abort immediately and increment `abortedBeforeResponse`.
- **`--network-profile fast`**: `0 ms` terrain and imagery delay — isolates structural defects (404 storm, `overviewCamera` blocking, L0 blank %, L15→L3 collapse, LRU thrashing) in ~45 s total runtime.
- **`--network-profile custom`**: exposes `--terrain-rtt-ms`, `--imagery-p50-ms`, `--imagery-p95-ms`, `--imagery-max-ms`.
- **`--live-18766` (Explicit Opt-In)**: runs directly against `http://127.0.0.1:18766/demo/globe/?imagery=tianditu-img-c&profile=desktop` with strict pre/post `workstation_web_state.upstream_state()` verification (`serviceActive == True` and `upstreamSockets == []`).

---

## 4. Scenarios, Metric Definitions & Target Hard Gates

第 4.1–4.5 节及第 5 节保留 ABI 54 / Worker 8 的原始口径与基线（Worker 四场景共 58 项门禁）。当前发布验收另见第 4.6 节。

### 4.1 `ux-startup-cold` (Cold Global Startup, `~19,500 km`, 1920×1080)
- **Choreography**: Fresh Chromium profile, navigate `/downloads/` → `/demo/globe/?imagery=tianditu-img-c&profile=desktop`, measure from `t = 0` until settled ready; run safe `!hal.validating` pixel witness.
- **Hard Gates**:
  - `startup.ttfpMs <= 1200 ms` (time to first non-empty painted frame)
  - `startup.ttfiMs <= 2000 ms` (time to first non-L0 detail frame)
  - `startup.ttTargetMs <= 4000 ms` (`realistic`) / `<= 2500 ms` (`fast`)
  - `startup.surfaceFailures == 0`, `startup.zeroErrors == 0`, `startup.wrongSourcePixels == 0`

### 4.2 `ux-zoom-deep` (Deep Wheel Zoom-In: `45 km → 7.4 km` + Crossing `5 km` `7.4 km → 2.5 km`)
- **Choreography**: Settle cold global startup → position at Taian (`117.098972°E, 36.205889°N`, `45 km, 0°`) settled → **Leg 1**: 15 trusted CDP wheel notches (`deltaY=-120`, 18 ms spacing → `7,438 m`), wait settled → **Leg 2**: 9 trusted CDP wheel notches (`deltaY=-120`, 14 ms spacing → `2,526 m`, crossing `5 km` `overviewCamera` threshold), wait settled. Zero GL readbacks during wheeling/loading; safe `!hal.validating` witnesses only when settled.
- **Hard Gates (enforced per leg)**:
  - `ttfiMs <= 500 ms` (time from wheel-end to first genuine visual refinement beyond the post-wheel frame)
  - `ttTargetMs <= 2500 ms` (`realistic`) / `<= 1500 ms` (`fast`)
  - `maxVisualFreezeMs <= 500 ms` (longest zero-progress visual freeze between wheel-end and settled target)
  - `progressiveImagerySteps >= 2` (whenever `ttTargetMs > 600 ms`, prevents 1-shot monolithic imagery stall)
  - `terrain404Count <= 16` AND `terrain404Ratio <= 0.15`
  - `overviewCameraBlockingMs <= 0 ms` (`0` blocking passes)
  - `inputToSubmitP95Ms <= 16.7 ms`, `maximumAtomicMs <= 2.5 ms`
  - `gpuPeakMiB <= 256 MiB`, `surfaceFailures == 0`

### 4.3 `ux-tilt-horizon` (Startup L3 Residue → Top-Down `0° → 78°` Tilt → Pullback → Warm Re-Tilt + Orbit)
- **Choreography**:
  1. Settle cold global startup (`~19,500 km`) so startup **L3** textures genuinely reside in GPU cache (`startupL3PresentBeforeTilt === true`).
  2. Settle at Taian near-ground top-down (`6,000 m, 0°`) and record baseline foreground witness (`preTiltFgP50Level`).
  3. **Cold Tilt (`0° → 78°`)**: 26-step trusted right-drag (`dy = -390 px`), capturing safe `!hal.validating` pixel witnesses at `mid-drag`, `release`, `+500 ms`, `+1500 ms`, `+3000 ms`, every automatic cut/composition transition (`autoCutWitness`), and `settled`, alongside continuous zero-GL every-frame draw tracking.
  4. **Pullback (`78° → 0°`)** → settle.
  5. **Warm Re-Tilt (`0° → 78°`)** & **Warm Heading Orbit (`+60°` yaw at `78°`)**: zero pixel readbacks during drags for unperturbed `inputToSubmit P95`.
- **Foreground Level Regression Detector** (`analyzeForegroundRegression`, `tests/web_sdk/ux_streaming_common.js:907–1000`): inspects the bottom-35% WebGL framebuffer foreground band (`0 <= y < 0.35*h`, excluding blank L0 horizon pixels where `fgL0Pct >= 50%`), full-viewport `maxImageryLevel`, and continuous every-frame draw `maxImageryLevel`. Flags collapse whenever any drops `>= 3` levels below `preTiltFgP50Level` (cleanly isolating **L15 → L3** 12-level collapse from L0 horizon blank).
- **Hard Gates**:
  - `tilt.maxL0TerrainPct <= 10.0%` AND `tilt.maxL0ImageryPct <= 10.0%` across `{midDrag, release, +500ms, +1500ms, +3000ms}`
  - `tilt.noForegroundCollapse`: `drop <= 2 levels` AND `collapseDurationMs == 0`
  - `tilt.horizonFirstDetailMs <= 800 ms` (first post-release state with `< 30%` L0 imagery AND non-collapsed foreground detail)
  - `tilt.ttTargetMs <= 3000 ms` (`realistic`) / `<= 1800 ms` (`fast`)
  - `tilt.terrain404Count <= 20` AND `tilt.terrain404Ratio <= 0.15`
  - `tilt.peakGpuGeometryMiB <= 80 MiB` AND `tilt.peakGpuTotalMiB <= 256 MiB`
  - `tilt.warmRetiltInputP95Ms <= 16.7 ms`, `tilt.warmOrbitInputP95Ms <= 16.7 ms`, `tilt.maximumAtomicMs <= 2.5 ms`, `tilt.surfaceFailures == 0`

### 4.4 `ux-mixed-interrupt-tail` (Continuous Zoom + Pan + Tilt + Imagery Switch under Tail Latency)
- **Choreography**: Settle cold startup → Taian `18 km, 20°` → continuous impatient gesture burst without waiting for settle (6 wheel-in notches → 450 ms → left-drag pan → 450 ms → right-drag `+45°` tilt / `+30°` yaw → 700 ms → `blue-marble` switch → 550 ms → `tianditu-img-c` switch → 350 ms → pullback `-35°` + 4 wheel-out notches) → settle → safe `!hal.validating` witness (`identity: true`).
- **Hard Gates**:
  - `mixed.inputToSubmitP95Ms <= 16.7 ms`, `mixed.maximumAtomicMs <= 2.5 ms`
  - `mixed.progressiveSteps >= 2`, `mixed.surfaceFailures == 0`
  - `mixed.cleanCancellation >= 1` (`cancelledStages + abortedRequests >= 1`)
  - `mixed.lruHitRatio >= 0.20` AND `mixed.lruEvictions <= 100`
  - `mixed.finalSettled == true`, `mixed.finalWrongSourcePixels == 0`

### 4.5 Universal Invariants (Every Scenario)
- `webgl.zeroOracleWhileValidating == 0`
- `cleanup.zeroResources == {cpu: 0, gpu: 0, requests: 0, core: true}`
- Browser container exited (`close_workstation_browser`), disposable `/dev/shm` profile removed (`profileRemoved == true`), local `terra_terrain_service` and HTTP server closed cleanly, and `workstation_web_state.upstream_state()` confirms `serviceActive == True` and `upstreamSockets == []`.

### 4.6 当前 Web 发布验收口径（ABI 55 / Worker 9）

桌面 Web v1 的 [签发记录](SDK_LIGHTWEIGHT_WEB_V1_20261226.md#签发判定) 单列负责人批准的计时例外，仅适用于 `515559cc1f5e`。原始分数、失败项和严格汇总退出码保持不变。缩远期间旧精细纹理残留、消退后重新出现或停稳后再交互时闪回均阻断签发。GPU 逐帧复核分别检查传入纹理和仍在混合的旧纹理，避免较粗的层级统计掩盖另一张精细纹理。

Direct 和 Worker 分别按 [门槛定义](../tests/web_sdk/ux_streaming_common.js) 与 [回放计分](../tests/web_sdk/ux_streaming_driver.js) 验收。缩放和拉平的总显存峰值上限为 240 MiB，拉平的几何显存峰值上限为 30 MiB。

- **SDK 输入响应**按 DOM 监听器接收至绘制提交的 P95 ≤ 16.7 ms 验收。Direct 与 Worker 各包含两段滚轮、再次拉平、旋转和混合操作。每个生效的可信输入须匹配首个成功提交对应相机姿态的非空屏幕帧。合并输入逐个计时，缺失匹配即失败。汇总见 `sdkDom`。
- **端到端对照**保留输入时间戳至提交的 P95、浏览器派发耗时和全部旧门禁结果。原始 `gatesPassed` 和严格合并报告继续包含端到端超限，便于复查历史差异。早于 DOM 的延迟不计入 SDK 处理时间，仍影响实际体验。
- **混合操作**全段仍要求 `mixed.progressiveSteps ≥ 2`。换回天地图后，在最终姿态、图源代次和地形切面不变的区间，用末帧 GPU 像素标识回查各帧纹理绑定。累计至少 4 个可见目标首次单调达到最终层级，且可证实全屏像素加权平均层级超过此前最高值，才记一步。回退后恢复不重复计分。
- **可见目标耗时**从最后输入对应的提交算至所有可见区域持续达到最终目标的首帧，后台收尾时间单列。若 `postBurst.visibleTargetMs > 600`，另要求 `mixed.fixedPoseProgressiveSteps ≥ 2`。缺少有效像素标识或姿态证据时该项失败，不能按快速完成豁免。
- **离线传输**默认使用单源标准 TMS GET。`--local-gateway` 启用工作站可选代理，结果分开报告。`--imagery-origins 8` 以 8 个本机端口模拟多源 GET，仅用于并发诊断（`releaseAcceptance=false`），不能替代单源回放或 18766 在线验收。
- **地形样本**从 2026-12-24 起，产品交互和 UX 默认按 `--terrain-fixture extended` 验收。[泰安补充集第二版](../testdata/benchmarks/taian-interaction-20261224-r2/README.md) 追加三块原始地形与两条真实无数据响应。用 `--terrain-fixture frozen` 在同包复跑旧集，分别保留结果。原生仓库只包含成功响应，合并时还要检查包含 404 在内的父集指纹、补充集清单和每条响应。回放中未收录的 404 仍单独报告，不能作为完整覆盖的证据。参见[双轨复测及严格汇总命令](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_BASELINE.md)。
- **加载体验**分开核对首细节、前景和全屏。记录实际并发、有效传输区间、终态与过渡中已绑定的字节、重复和未绑定的字节。绑定不能证明每个像素可见，切换图源和中断时未经完整接收的字节也不能按整张瓦片估计。保留两档原始满收敛门槛和超限记录，不将链路估计从实测结果中扣除。松手后约 1,500 ms 按同一屏幕坐标逐像素比较前景与最终层级，记录真实采样时刻。只有直方图时只能报告下界，跳过读回必须标为缺测。

---

## 5. Baseline Verification Results (Release `1d0ea9d5...`, ABI 54 / Worker 8)

All runs executed on workstation hardware Vulkan GPU (`hardware_chrome155/chromium.sh`, `1920×1080` headed Xvfb, verified `mountpoint -q viewer_verify_output`).

### 5.1 Master Baseline vs Target Comparison Table

| Scenario / Metric | Target Hard Gate | Baseline Offline `fast` (`0 ms`) | Baseline Offline `realistic` (`P50=50/P95=1100/Max=2300`) | Baseline Live `18766` (Real 49 + Tianditu) | Baseline Verdict |
|---|---:|---:|---:|---:|---|
| **`ux-startup-cold`** `ttfpMs` | `<= 1,200 ms` | `430.9 ms` | `615.0 ms` | — | PASS |
| **`ux-startup-cold`** `ttfiMs` | `<= 2,000 ms` | `926.3 ms` | **`4,310.9 ms`** | — | **RED** (realistic) |
| **`ux-startup-cold`** `ttTargetMs` | `<= 4,000 / 2,500 ms` | `1,034.1 ms` | **`8,739.9 ms`** | — | **RED** (realistic) |
| **`ux-zoom-deep` L1** (`45→7.4 km`) `ttfiMs` | `<= 500 ms` | **`903.5 ms`** | **`7,674.7 ms`** | **`5,190.1 ms`** | **RED (all modes)** |
| **`ux-zoom-deep` L1** `ttTargetMs` | `<= 2,500 / 1,500 ms` | `1,075.6 ms` | **`16,480.0 ms`** | **`10,960.1 ms`** | **RED** |
| **`ux-zoom-deep` L1** `maxVisualFreezeMs` | `<= 500 ms` | **`903.5 ms`** | **`8,786.7 ms`** | **`5,761.6 ms`** | **RED (all modes)** |
| **`ux-zoom-deep` L1** `progressiveImagerySteps` | `>= 2` | **`1`** | **`1`** | **`1`** | **RED (all modes)** |
| **`ux-zoom-deep` L1** `terrain404Count` (`ratio`) | `<= 16` (`<= 15%`) | **`582` (`100%`)** | **`582` (`100%`)** | **`580` (`100%`)** | **RED (all modes)** |
| **`ux-zoom-deep` L1** `inputToSubmitP95Ms` | `<= 16.7 ms` | **`33.1 ms`** | **`33.3 ms`** | **`37.1 ms`** | **RED (all modes)** |
| **`ux-zoom-deep` L2** (`7.4→2.5 km`) `ttfiMs` | `<= 500 ms` | **`1,083.8 ms`** | **`3,135.1 ms`** | **`2,906.0 ms`** | **RED (all modes)** |
| **`ux-zoom-deep` L2** `ttTargetMs` | `<= 2,500 / 1,500 ms` | `1,244.0 ms` | **`4,951.0 ms`** | **`5,569.0 ms`** | **RED** |
| **`ux-zoom-deep` L2** `overviewCameraBlockingMs` | `<= 0 ms` (`0` passes) | **`150.6 ms` (`1`)** | **`2,220.1 ms` (`1`)** | **`1,992.2 ms` (`1`)** | **RED (all modes)** |
| **`ux-zoom-deep` L2** `terrain404Count` (`ratio`) | `<= 16` (`<= 15%`) | **`24` (`100%`)** | **`25` (`100%`)** | **`25` (`100%`)** | **RED (all modes)** |
| **`ux-zoom-deep` L2** `gpuPeakMiB` | `<= 256 MiB` | **`266.53 MiB`** | **`265.79 MiB`** | **`266.29 MiB`** | **RED (all modes)** |
| **`ux-tilt-horizon`** `maxL0TerrainPct` / `ImageryPct` | `<= 10.0%` | **`68.98% / 68.98%`** | **`68.98% / 68.98%`** | **`68.98% / 68.98%`** | **RED (all modes)** |
| **`ux-tilt-horizon`** Foreground Collapse (`L15→L3`) | `drop <= 2, 0 ms` | **`-12 lv (L3), 586.5 ms`** | **`-12 lv (L3), 7,690.5 ms`** | **`-12 lv (L3), 8,320.4 ms`** | **RED (all modes)** |
| **`ux-tilt-horizon`** `horizonL0ClearedMs` / `FirstDetailMs` | `FirstDetail <= 800 ms` | `2,313 / 2,916.6 ms` | **`12,611 / 20,318.9 ms`** | **`7,814 / 16,131.3 ms`** | **RED (all modes)** |
| **`ux-tilt-horizon`** `ttTargetMs` | `<= 3,000 / 1,800 ms` | **`3,191.0 ms`** | **`20,319.9 ms`** | **`16,132.9 ms`** | **RED (all modes)** |
| **`ux-tilt-horizon`** `terrain404Count` (`ratio`) | `<= 20` (`<= 15%`) | **`569` (`69.05%`)** | **`571` (`69.13%`)** | **`569` (`69.05%`)** | **RED (all modes)** |
| **`ux-tilt-horizon`** Cold `peakGpuGeometryMiB` / Orbit `Total` | `Geom <= 80 MiB` | **`119.77`** / `310.98 MiB` | **`119.77`** / `310.97 MiB` | **`119.77`** / `311.31 MiB` | **RED (all modes)** |
| **`ux-tilt-horizon`** Session LRU (`hits / evictions`) | `ratio >= 0.20` | `10 / 2,493` (`0.4%`) | `8 / 2,483` (`0.3%`) | `9 / 2,498` (`0.4%`) | **RED (all modes)** |
| **`ux-tilt-horizon`** `warmRetilt` / `warmOrbit` Input P95 | `<= 16.7 ms` | **`23.8 / 37.9 ms`** | **`21.0 / 42.5 ms`** | **`23.0 / 43.5 ms`** | **RED (all modes)** |
| **`ux-tilt-horizon`** `maximumAtomicMs` | `<= 2.5 ms` | **`5.9 ms`** | **`3.7 ms`** | **`4.8 ms`** | **RED (all modes)** |
| **`ux-mixed-interrupt-tail`** `inputToSubmitP95Ms` | `<= 16.7 ms` | **`29.2 ms`** | **`29.4 ms`** | — | **RED** |
| **`ux-mixed-interrupt-tail`** `maximumAtomicMs` | `<= 2.5 ms` | **`5.6 ms`** | **`7.7 ms`** | — | **RED** |
| **`ux-mixed-interrupt-tail`** `progressiveSteps` | `>= 2` | **`1`** | **`1`** | — | **RED** |
| **`ux-mixed-interrupt-tail`** `lruHitRatio` / `lruEvictions` | `>= 0.20` / `<= 100` | **`0.0165` / `298`** | **`0.0130` / `303`** | — | **RED** |
| **`ux-mixed-interrupt-tail`** `cleanCancellation` | `>= 1` | `6 stages / 3 aborts` | `5 stages / 32 aborts` | — | PASS |
| **All Scenarios** `webgl.zeroOracleWhileValidating` | `== 0` | `0` (1 deferred safely) | `0` | `0` | **PASS** |
| **All Scenarios** `surfaceFailures` | `== 0` | `0` | `0` | `0` | **PASS** |
| **All Scenarios** `cleanup.zeroResources` & `upstreamSockets` | `{0,0,0,true}`, `[]` | PASS (`[]`) | PASS (`[]`) | PASS (`[]`) | **PASS** |
| **Overall Suite Exit Code** | `0` (all gates pass) | **29/58 gates** (exit `1`) | **23/58 gates** (exit `1`) | **9/24 + 4/15** (exit `1`) | **Red-Light Locked** |

### 5.2 Key Validation Observations

1. **Offline-to-Live Fidelity**: Offline `realistic` matches live `18766` across structural counts and GPU memory to near-exact precision (`582` vs `580` zoom 404s; `571` vs `569` tilt 404s; `68.98%` vs `68.98%` tilt L0 blank; `119.77` vs `119.77 MiB` cold-tilt geometry; `310.97` vs `311.31 MiB` orbit GPU peak; `2,483` vs `2,498` tilt-session LRU evictions; identical 12-level `L15→L3` foreground collapse).
2. **Why Routine CI Must Stay Offline**: During the first live `--live-18766` attempt (`ux-benchmark-live-t83s5y2_`), live Tianditu dropped an L3 tile during cold startup (`sceneStatus: "degraded"`, `limitationReasons: ["imagery-coherence", "image-failure"]`, `surfaceFailures: 1`). Even on that transient live failure path, the harness destroyed the viewer cleanly (`{cpu: 0, gpu: 0, requests: 0, core: true}`), exited the browser container, deleted the temp profile, and confirmed `upstreamSockets: []`. A single bounded live retry (`ux-benchmark-live-3q6f1z6f`) completed `ux-tilt-horizon` cleanly with `upstreamSockets: []`.
3. **Existing Product Suite Zero-Regression Check**: `scripts/verify_web_product.py` and all 38 existing test cases remain **completely untouched by this suite** (pre-existing Dec 3–10 baseline mtime unchanged at `2026-12-10 17:17`, zero added/removed assertions). Targeted verification against the same staged release `1d0ea9d5...` (`globe-worker`, `interaction-interrupt-worker`, `interaction-orbit-tilt-worker`) passed `3/3` cleanly (Section 5.3).

### 5.3 Artifact Evidence Paths

| Run Type | Artifact Directory | Summary |
|---|---|---|
| Offline Reproducible (`realistic`, 4/4 scenarios) | `viewer_verify_output/ux-benchmark-realistic-ka5q0386/report.json` | `harnessPassed=True`, `23/58` gates passed, exit `1`, `0` oracle-while-validating, `upstreamSockets: []` |
| Offline Reproducible (`fast` 0 ms, 4/4 scenarios) | `viewer_verify_output/ux-benchmark-fast-6oxr7496/report.json` | `harnessPassed=True`, `29/58` gates passed, exit `1`, `1` deferred safely / `0` while-validating |
| Bounded Live `18766` (`ux-zoom-deep` + upstream flakiness) | `viewer_verify_output/ux-benchmark-live-t83s5y2_/report.json` | `ux-zoom-deep`: `9/24` gates, `580` 404s, `1,992 ms` `overviewCamera`; `upstreamSockets: []` |
| Bounded Live `18766` (`ux-tilt-horizon` parity) | `viewer_verify_output/ux-benchmark-live-3q6f1z6f/report.json` | `4/15` gates, `68.98%` L0 blank, `L15→L3` collapse (`8,320 ms`), `upstreamSockets: []` |
| Existing Product Suite Compatibility Subset | `viewer_verify_output/web-product-dhkb3i2v/report.json` | `3/3` passed (`globe-worker`, `interaction-interrupt-worker`, `interaction-orbit-tilt-worker`), `scripts/verify_web_product.py` untouched |

---

## 6. Reproduction Commands & Cleanup Protocol

Always confirm the persistent test-output bind mount is active and readable before running any benchmark:

```bash
cd /home/holo/wksp/terra-sdk-anti/terra-sdk-lightweight
mountpoint -q viewer_verify_output && ls viewer_verify_output >/dev/null
```

### 6.1 Offline Reproducible Mode (Primary CI & Refactor Gate — Zero Online Traffic)

```bash
# Realistic network profile (default: terrain RTT P50=25ms, imagery P50=50ms/P95=1100ms/Max=2300ms)
python3 -B scripts/verify_web_ux_benchmark.py --network-profile realistic --execution worker

# Fast local loopback profile (0ms network delay; ~45s structural regression check)
python3 -B scripts/verify_web_ux_benchmark.py --network-profile fast --execution worker

# Both Direct & Worker modes (M4 release gate)
python3 -B scripts/verify_web_ux_benchmark.py --network-profile realistic --execution both

# Single-scenario iteration during M1–M3 development
python3 -B scripts/verify_web_ux_benchmark.py --network-profile realistic --scenario ux-tilt-horizon
```

### 6.2 Bounded Live Validation Mode (Explicit Opt-In Only)

```bash
python3 -B scripts/verify_web_ux_benchmark.py --live-18766 --execution worker --scenario ux-zoom-deep --scenario ux-tilt-horizon

# Mandatory post-run online resource cleanup verification
python3 -c "import sys; sys.path.insert(0, 'scripts'); import workstation_web_state; print(workstation_web_state.upstream_state())"
# Expected: {'servicePid': ..., 'serviceActive': True, 'upstreamSockets': []}
```

### 6.3 Existing 38-Case Product Regression Compatibility Command

```bash
python3 -B scripts/verify_web_product.py \
  --site viewer_verify_output/workstation_web/site \
  --browser /home/holo/wksp/terra-sdk-anti/terra-sdk-miniprogram/viewer_verify_output/vertical_scale_20261016/hardware_chrome155/chromium.sh \
  --headed --case globe-worker --case interaction-interrupt-worker --case interaction-orbit-tilt-worker
```

---

## 7. Milestone Gate Mapping (Aligned with M0–M5 Refactor Plan)

| Milestone | Expected UX Evaluation Suite Progression |
|---|---|
| **M0 (Baseline Lock)** | Harness green (`harnessPassed=True`), red-light failures locked (`23/58` realistic, `29/58` fast), zero regressions on 38 existing `verify_web_product.py` cases. |
| **M1 (Imagery Residency Pool + Quick Wins)** | `tilt.noForegroundCollapse` → **PASS** (`0 ms` L3 collapse); `zoom-*.overviewCameraBlockingMs` → **PASS** (`0 ms`); `zoom-*.progressiveImagerySteps` & `mixed.progressiveSteps` → **PASS**; `mixed.lruHitRatio`/`lruEvictions` → **PASS**; `gpuPeakMiB <= 256` → **PASS**. |
| **M2 (404 Elimination + Batched Terrain + Dyadic Sub-Tiles)** | `*.terrain404Count` & `*.terrain404Ratio` → **PASS**; `zoom-*.ttfiMs`, `zoom-*.ttTargetMs`, `zoom-*.maxVisualFreezeMs` → **PASS**; `tilt.peakGpuGeometryMiB <= 80` → **PASS**; `*.maximumAtomicMs <= 2.5 ms` → **PASS**. |
| **M3 (Horizon Base Ring + Drag Continuity + De-Bloat)** | `tilt.maxL0TerrainPct <= 10%`, `tilt.maxL0ImageryPct <= 10%`, `tilt.horizonFirstDetailMs <= 800 ms`, `tilt.ttTargetMs <= 3000 ms` → **PASS**; `*.inputToSubmitP95Ms <= 16.7 ms` → **PASS**. |
| **M4 (Web App Productization on `18766`)** | **58/58** gates **PASS** (exit `0`) in offline `realistic` & `fast` (`--execution both`), bounded `--live-18766` GREEN with `upstreamSockets: []`, and **38/38** existing `verify_web_product.py` cases GREEN. |
