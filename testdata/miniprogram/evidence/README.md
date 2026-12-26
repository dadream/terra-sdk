# Mobile device evidence

## Lightweight R4a

Use the reviewed lightweight release on WeChat DevTools, Android WeChat,
iOS WeChat, Android Chrome and iOS Safari. Each review is specific to one
release. Keep reports and device-specific settings private. Use the ignored
`local/` directory beside this file or set `MINIPROGRAM_EVIDENCE_DIR` to
a separate private directory on the mounted output volume. Store one
`capture.json` and one `receipt.json` under each target directory.

| Directory | Runtime | Capture |
| --- | --- | --- |
| `devtools` | WeChat DevTools | Mini Program HUD |
| `android`, `ios` | WeChat on each phone | Mini Program HUD |
| `android-chrome`, `ios-safari` | Mobile browser on each phone | H5 demo |

Run from the repository root to see the release ID, Wasm hash and pending
devices. The default input is `viewer_verify_output/lightweight_batch/verified-release`.
Use `--release-dir` to point at another staged release and `--milestones
R4A-MINI` or `--milestones R4A-H5` to review a subset. The default `R4A`
checks all five.

```bash
scripts/with_public_output.sh bash scripts/verify_miniprogram_device_evidence.sh
```

1. Confirm that the device can reach the approved terrain and imagery services
   and that their domains are authorized. Use HTTPS on WeChat. Loopback
   addresses are rejected. Leave unavailable targets pending.
2. In the staged `miniprogram-demo/`, set the private storage entry
   `terra.xyzTiles` to an authorized alternate HTTPS tile template with
   `{z}`, `{x}`, `{y}` or `{quadkey}`. The older `terra.reprojectedTiles`
   option accepts a geographic 4 × 2 base grid. Provide the provider credit
   through `terra.scenarioAttribution`. Run S1 to S6 in the globe HUD, waiting
   for each to finish. They cover rapid zoom, intercontinental flight, steep
   tilt, injected transport errors, source switching with WebGL restoration,
   and the mini resource budget. Inspect alignment, credit visibility and
   recovery during the run. S5 requires the context loss extension. S6 checks
   a 96 MiB managed ceiling including the framebuffer reserve, DPR up to
   1.75 and terrain error 1.8. Choose **结束并复制** after the last scenario.
3. On each H5 phone, open the staged site at `/demo/globe/?profile=mobile`.
   Exercise pinch, rotation, tilt, two-finger to single-finger handoff,
   inertia, orientation changes and background resume. In the remote browser
   console run `await window.__terraProductDemo.finishDeviceReport()`.
4. Both capture actions close the viewer. Save the resulting JSON as UTF-8
   `capture.json`. Close test pages and clients. Confirm test traffic stopped
   using service counters. Obtain the file digest with `sha256sum capture.json`
   after saving. Record the actual hardware observations in `receipt.json`.
   Never include credentials, query strings or personal device identifiers.

The receipt uses schema `terra.lightweight-review.v1`. Set `device` to the
directory name and include `reviewer`, `capturedAt` (ISO 8601 with timezone),
`model`, `osVersion`, `hostVersion` (include WeChat base library version),
`releaseId`, `wasmSha256` and `captureSha256`. Record booleans `passed`,
`serviceReachable` and `systemTerminated`. A complete pass requires the first
two true and the last false. Set `checks.requestDomains`,
`checks.attributionVisible` and `checks.noResidualTraffic` to the observed
booleans in a nested `checks` object.

For physical devices also record `physicalDevice`, `refreshHz`,
`peakProcessBytes`, `memoryMetric` (`pss`, `rss` or `physicalFootprint`),
and observations in `memoryPressure` and `thermal`. Record `pinchAnchor`,
`rotationAndTilt`, `twoToOne`, `orientation`, `resume`, and for refresh
rates above 60 Hz, `highRefreshInertia` in `checks`. Measure process memory
separately from managed SDK bytes.

Run the verifier again. It validates the release contents, capture hash,
scenario metrics and resource cleanup. The reviewer is responsible for
confirming that the device used the identified release and for assessing
the image and gestures. Exit codes are 0 for passed, 1 for failed and 2 for
pending evidence. The tool prints a summary to stdout. Add `--summary`
with a path on the mounted output volume to save one.

### Offline regression

Use the synthetic site fixture with a local staged site and Chromium. It
records an emulation result under `viewer_verify_output/aerial-fixture-*/`.
Keep these results separate from hardware receipts.

```bash
scripts/with_public_output.sh node tests/web_sdk/workstation_aerial_fixture.js \
  "$SITE_DIR" --browser "$CHROMIUM" --headed --touch \
  --only esri-world-imagery --maximum-requests 512
bash scripts/verify_miniprogram_device_evidence.sh --self-test
```

## Legacy M1, M6 and M7

This directory defines the untracked packet for final user acceptance after
M1, M6, and M7 engineering work is complete. Missing device evidence does not
block implementation progress, but production-release approval must keep the
acceptance pending until the user signs it off. Keep real reports and
screenshots under `local/`; `.gitignore` excludes that directory so a
credential, an AppID, or a device-specific setting cannot enter a commit.

### Prepare The Packet

Copy the tracked examples, replace every placeholder, and keep the resulting
files local:

```bash
mkdir -p testdata/miniprogram/evidence/local
cp testdata/miniprogram/evidence/manifest.example.json \
  testdata/miniprogram/evidence/local/manifest.json
cp testdata/miniprogram/evidence/thresholds.example.json \
  testdata/miniprogram/evidence/local/thresholds.json
```

The zero values in `thresholds.example.json` are deliberately invalid. Replace
them with reviewed Android and iOS p95 frame-time, peak-memory, and stable-run
limits before recording metrics. `tianditu_review.json` is required only for
M7; create it from `tianditu_review.example.json` after the application owner
has reviewed frontend authorization, the terrain request domain, imagery
domains, notices, attribution, and cache policy.

Use this fixed layout. Every `*.json` beside a screenshot is the raw report
copied with the `C` control after the scene is stable.

```text
local/
  manifest.json
  thresholds.json
  devtools/
    capabilities.json  probe.png
    blue_marble/{initial,zoom,tilt_45,yaw,reset}.json/.png
    tianditu/{initial,tilt_45}.json/.png
  android/ and ios/
    capabilities.json  probe.png  metrics.json
    blue_marble/{initial,zoom,tilt_45,yaw,reset}.json/.png
    blue_marble/{context_lost,context_restored,weak_network_failed,
                 weak_network_recovered,fallback}.json/.png
    tianditu/{initial,tilt_45,weak_network_failed,
              weak_network_recovered}.json/.png
  tianditu_review.json
```

For the fixed Blue Marble sequence, wait for terrain draws with no failed
resource count, capture `initial`, tap `+`, tap `45`, make one horizontal drag
for yaw, then tap `R`. Context and weak-network files must reflect real device
events and recovery after Retry; do not manufacture JSON. The fallback capture
uses the Blue Marble profile after the Tianditu run. M7 screenshots must visibly
show provider attribution and must not include storage settings or credentials.

### Validate

```bash
MINIPROGRAM_EVIDENCE_MILESTONES=M1 \
  bash scripts/verify_miniprogram_device_evidence.sh
MINIPROGRAM_EVIDENCE_MILESTONES=M6 \
  bash scripts/verify_miniprogram_device_evidence.sh
MINIPROGRAM_EVIDENCE_MILESTONES=M7 \
  bash scripts/verify_miniprogram_device_evidence.sh
```

For final acceptance, run all checks together with
`MINIPROGRAM_EVIDENCE_MILESTONES=M1,M6,M7`. M6 includes M1 checks; M7 includes
M1 and M6. The checker verifies schemas,
WebGL/Wasm/HTTPS results, action-state changes, nonblank PNGs, recovery states,
thresholds, and textual credential leaks. It writes the ignored
`local/device_evidence_summary.json`. The tool cannot inspect pixels for a
credential or judge imagery alignment, so reviewers must inspect those
screenshots before approving the production release.
