# Historical Web comparison fixtures

This tree preserves the former renderer, scheduling and measurement modules for
the comparison suite. The browser, Worker and Mini Program public entry points
live in the top-level adapters tree. They share one lightweight Wasm release.
The SDK module graph accepts only top-level library paths. No production import
should point into this directory.

The two frozen oracle generators keep their original relative directory layout
and bytes under `tests/js` in this tree. Their manifests continue to check the
generator, projection helpers and binary data by SHA-256. For direct unit tests
the archived modules import common helpers from the active tree. For comparison
bundles, `scripts/reference_sdk_modules.js` restores the historical relative
imports and stages them only under the internal reference package. The Net,
Wasm, scheduling and ownership tests can therefore replay their original
contracts while the public distribution stays independent.

| Regression | Where to check it |
| --- | --- |
| Frozen projection and region compaction | `scripts/verify_miniprogram_sdk.sh` verifies both independent golden sets |
| Legacy camera, 2 MiB handoff, native measurement and renderer ownership | `scripts/verify_miniprogram_wasm.sh` checks source and staged reference packages |
| Actual CBDAM geometry and GL handoff | `scripts/verify_lightweight_core.sh` and the GL replay use [frozen visible draws](../../testdata/miniprogram/lightweight_terrain/README.md) and current Native/Wasm byte checks |
| Historical ABI rejection and visible draw recapture | `scripts/verify_miniprogram_wasm.sh` compares a new historical capture against the same frozen draws |
| Pixel precision, cancellation, lifecycle, coverage and context loss | `scripts/verify_web_sdk.sh` runs the reference harness and separate lightweight fixtures |
| Current package without these files | `scripts/verify_lightweight_source.sh` recompiles the published source archive offline |

Keep reference inputs intact when changing a production component. Replace a
comparison only once the equivalent independent checks exist.
