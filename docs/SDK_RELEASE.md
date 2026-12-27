# Terra SDK Release Guide

The desktop Web release is [v0.2.0](releases/v0.2.0.md). It uses Wasm ABI 55
and numeric Worker protocol 9. The optional lightweight native component uses
ABI 55. The original native C ABI is 49. Each archive records the
versions of the components it ships. Desktop Web acceptance is specified in
[the initial Web release target](SDK_LIGHTWEIGHT_V1_RELEASE_TARGET.md).

For the current desktop candidate, follow the [Web acceptance procedure](SDK_LIGHTWEIGHT_WEB_PERFORMANCE_BASELINE.md).
Use the release ID and hashes to match the demo, standalone download and test
results. The version string is shared by several engineering builds. The
[milestone record](SDK_LIGHTWEIGHT_WEB_M3_STATUS.md) distinguishes engineering
verification, local deployment and owner sign-off.

## Release surfaces

`bash scripts/package_sdk_release.sh` builds the default lightweight set.
Use [the public quickstart](public/QUICKSTART.md) to test either browser format.

| Output | Consumer |
| --- | --- |
| `terra-sdk-<version>-web.tar.gz` | Standalone HTML, ESM, global browser entry, Worker, Wasm, types and example |
| `terra-sdk-<version>-npm.tgz` | Installable `@terra/sdk` with the same browser assets |
| `terra-sdk-<version>-source.tar.gz` | Isolated source tree including a build recipe and input hashes |
| `terra-sdk-<version>-mini.tar.gz` | Optional lightweight Mini Program package with `--with-mini`. Device acceptance is separate |

The v0.2.0 site distributes only Web, npm tarball and Web source packages.
It includes the matching SHA-256 file, release manifest and SPDX inventory.
Use the archive filenames in the inventory to locate them on a mirror.
Keep the source revision and its tag aligned when regenerating the inventory.
The optional
`Terra::lightweight` native static library and consumer examples have a
[separate build and installation check](../scripts/verify_lightweight_native.sh).
The historical full Native and Mini Program bundles stay in
`workspace_old/package/reference-release/` for regression checks. Build those
with `--reference` and keep the reference ABI separate from the lightweight one.

The browser bundle, Worker and Wasm have a combined 650 KiB size reference.
The Wasm reference is 150 KiB. The Mini Program core reference is 512 KiB.
Report deviations and continue to enforce runtime memory limits independently.

## Engineering verification

Use the repository-owned Docker environment. On the public SDK workstation,
enter the [private data mount](WORKSTATION_TEST_STORAGE.md) first and use the
[full gate commands](SDK_LIGHTWEIGHT_PUBLIC_RELEASE_PLAN.md#81-基础回归与同包复验).
The underlying steps are

```bash
bash scripts/build_docker_image.sh
bash scripts/verify_baseline.sh
bash scripts/verify_sdk_release.sh
```

The baseline covers core/native SDK, decoder golden data, services, builders,
desktop clients, Wasm/source/packaged contracts and benchmark contracts. The
release gate additionally checks real WebGL evidence, installed consumers,
reproducible archives, dependency/license manifests and the product site.
`SDK_RELEASE_SKIP_BUILD=1` skips only a previously completed root CMake build.
When these gates share an identical candidate, a recorded orchestration may reuse
already passed identical stages; preserve input hashes and every remaining stage.
A failed or modified stage must run again. Do not call packaging alone a release
pass. No preflight is used.

Run the baseline and SDK release scripts sequentially. Both rebuild the same
Wasm package directory. Set `WEB_SDK_BROWSER_BIN` to the workstation Chromium
executable. Set `WEB_PRODUCT_BROWSER_BIN` when the hardware browser for the
product demos differs from the reference harness browser. The product gate runs both native fixture services, validates the
download and exercises the product pages and unpacked example. After restarting
the workstation service, run `python3 -B scripts/verify_web_product.py --deployed`
with the same browser setting to verify the served hashes, map input and cleanup.

The Web evidence runner allows600 seconds for the complete suite by default
(`WEB_SDK_BROWSER_TIMEOUT_SECONDS`). This includes all scenarios and browser
startup/cleanup; each scenario retains its own acceptance deadline. The former
45-second suite timeout predates the navigation checks and cannot cover them.

For changed camera/rendering behavior also run:

```bash
PLANAR_WEB_PORT=18778 bash scripts/verify_planar_web.sh
bash scripts/verify_globe.sh
```

The globe gate requires the external dataset via`GLOBE_DATA_DIR`. Optional live
Tianditu desktop checks require server-side credentials; never commit them. Missing
input is a recorded unmet check, not a synthetic success. Compilation must have
zero warnings. A command's exit status and the evidence's acceptance status must
both be interpreted according to that tool's contract.

## Continuous navigation regression

`tests/benchmarks/navigation/README.md` defines the two fixed Web cases and their
inputs: Tai'an global/near/global zoom and Beijing76.3-degree rotation. Collect
into a new output directory, then run the independent acceptance checker:

```bash
python3 scripts/benchmark_navigation.py --help
python3 scripts/check_navigation.py viewer_verify_output/<run>
```

Collection alone is not acceptance. Endpoints must meet current terrain/image
precision, coverage, idle ownership and the unchanged30-second deadline with a
250ms stable window. Only the declared Tai'an near endpoint may report the
pre-existing level17 source limit of1.3961891432px; it is not a1.25px target pass.
Global return and repeated/live/offline endpoint sets are compared by identity.

Live imagery adds`--live-imagery --visual`; use`check_navigation.py --live` and
inspect recorded frames separately. Report upstream failures even if a later
request or bounded recovery observation succeeds. Do not extend deadlines or
repeat until a favorable result. State samples cannot certify pixel continuity.
The last scoped baseline and its known motion limitations are in
`SDK_PRODUCTIZATION_PLAN.md`; they do not automatically validate a newer build.

## Outputs and local deployment

Builds and packages live under `workspace_old/`. Verification evidence lives
under `viewer_verify_output/`. Confirm the bind mount in the current process
before producing outputs.

```bash
mountpoint -q viewer_verify_output
```

`package_sdk_release.sh` writes the declared archives, checksums, release manifest
and SPDX inventory under `workspace_old/package/release/`. SPDX identifies the
source commit. Refresh the inventory and verify identities after committing.
The same accepted JS/Worker/Wasm hashes must reach the deployed site.

The current manual service is`terra-sdk-web-local.service` on port18766, with
runtime files under`viewer_verify_output/workstation_web/`. Its start rebuilds
the site from the active worktree; C++ changes require rebuilding Wasm first.
Update once at the delivery milestone and verify the deployed assets with bounded
requests. Preserve the background service across session/SSH disconnects.
For v0.2.0, use the [gateway rollout procedure](../deploy/lighthouse/gateway/README.md)
for the authorized desktop Web release on 49. Retain the previous gateway for rollback.

Every automated live check must close its pages, contexts, browser/runtime handles,
workers, temporary servers and connections on success, failure or interruption.
Verify test-owned producers stopped; keep only the user-requested manual service.
Do not monitor a live application endpoint after the check. Cleanup uncertainty
is a failed check, even if the rendered result looked correct.

## Git and CI

The v0.2.0 release tag is local. Distribution is through the two sites, with
an offline npm archive. Do not push the tag or run registry publication for this batch.

Ordinary Git uses author `dadream <285083020@qq.com>`. A reviewed squash commit
can enter main by fast-forward while retaining the original development branch
as history. The desktop oracle's baseline must remain an ancestor. Verify the
remote main has not advanced before pushing; never overwrite concurrent work.

`.github/workflows/sdk-ci.yml` runs the SDK release gate for main, the development
branch, pull requests and version tags. Only a matching version tag publishes
preview release assets. Updating main does not deploy services to49. Tagged
release notes and metadata must match the package; existing releases are not
replaced. See`PRODUCT_SITE_RELEASE.md` for the separate publication workflow.

## Product limits and redistribution

Current Web validation covers bounded fixed scenarios, not arbitrary long flights,
all GPUs or continuous30FPS. Coarse coverage and source-level seams can appear
while moving. Upstream outages may exceed the endpoint deadline. DevTools,
Android and iOS remain separate manual acceptance; retained platform modules
are not evidence of completed device validation.

Each standalone lightweight archive carries a single MIT `LICENSE` from
`sdk/LICENSE`. Exclude providers, credentials, data repositories and private
deployment configuration. The full reference distribution retains `LICENSE`,
`NOTICE`, `spacelib/COPYING` and `ratman/LICENSE` as applicable. Keep the
original monorepo and third-party licensing files unchanged.
