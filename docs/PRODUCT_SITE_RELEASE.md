# Terra SDK Release And Product Site

## Desktop Web v0.2.0

The desktop Web release uses the two approved sites, 49 and the workstation
service on port 18766. Keep the annotated tag local. Pushing a version tag
can trigger the separate GitHub release workflow. No npm registry publication
is part of this batch.

## Release Contract

Use the release commit to generate the archives and SPDX inventory. The local
tag and CMake version must agree. The download directory includes the following
files.

- `terra-sdk-0.2.0-web.tar.gz`
- `terra-sdk-0.2.0-npm.tgz`
- `terra-sdk-0.2.0-source.tar.gz`
- `SHA256SUMS`
- `release_manifest.json`
- `terra-sdk-0.2.0.spdx.json`

The source archive builds the desktop Web package independently. The release
excludes native and mobile products, viewers, builders, hosted services and
datasets. See the [release notes](releases/v0.2.0.md). Before tagging, use
the mounted [workstation environment](SDK_RELEASE.md).

```bash
bash scripts/verify_sdk_release.sh --lightweight
python3 -B scripts/verify_sdk_release_metadata.py \
  --tag v0.2.0 --release-dir workspace_old/package/release --lightweight
```

## Product Site

Sources are under `apps/site/`. Build and validate the generated static site:

```bash
bash scripts/verify_product_site.sh
```

Output is written to `workspace_old/site/`. It includes the home page,
interactive Globe and Planar demos, service reference, quickstart, downloads,
licensing page, browser SDK bundle, and verified Wasm artifact. Download links
are generated from the SDK release manifest and use same-origin files under `/downloads/`. The five public Markdown guides are under `/docs/public/`.

The globe demo provides an interactive flight to a choice of destinations, with
stop control and the current camera-motion phase. Long flights use the SDK's
ascend, cruise and descend path; nearby flights use the appropriate direct or
arc path. Dragging or using the navigation controls stops an active flight. The
right-bottom controls provide globe reset, top-down/tilted views, north-up and
zoom. The status bar displays the view center, actual camera altitude and the
available terrain sample beneath the camera. Its scale is an approximation at
the view center; unavailable values are shown as a dash. The flight panel can be
collapsed and starts collapsed on narrow screens. Existing diagnostics and
conditioned navigation scenarios remain available through the debug control.

## Pre-Filing Access

Until domain filing permits normal public HTTPS access, the deployed site is
available at `http://49.233.185.96`. This temporary origin is only for browser
evaluation. The site adapter rewrites SDK-approved loopback URLs to same-origin
relative requests; the SDK and Mini Program HTTPS policies remain unchanged.

After filing, the canonical origin is `https://terra.tapirs.top`. WeChat Mini
Programs must use the HTTPS domain and cannot use the temporary public HTTP IP.

## Lighthouse Deployment

Use the [gateway stage, activate and rollback commands](../deploy/lighthouse/gateway/README.md).
Stage into a new directory, validate the archive hashes and data snapshot,
then activate the previously verified identifier. Retain the previous site.
Rebuild the workstation site using its persistent user service. Compare the
release ID and all archive hashes from both deployments.

Verification performs bounded one-shot requests for the pages, Wasm, manifests,
terrain records, and image tiles. It does not open a persistent browser or leave
polling processes running. A visual browser check must close its page, browser
context, and process when complete.
