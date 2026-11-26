# Lightweight terrain replay supplement

`records.json` adds 205 confirmed DETAIL `patch_not_found` results to the existing
`navigation_terrain` fixture. The old runtime inferred descendant absence from
parent absence. The batch core defaults to confirming each requested key, so its
three Beijing oblique cuts need these extra responses. No missing fixture key is
silently treated as zero residuals.

The supplement was acquired on 2026-11-26 from the existing read-only terrain
upstream. The collector verified the manifest and one root against the base
fixture, accepted only HTTP 200 or HTTP 404 with the nested `patch_not_found`
code, and closed its requests/sockets. Every supplemental result was the latter;
there are no new binary terrain payloads or credentials. The server does not
provide an atomic dataset version; this fixture freezes the observed responses.

- Base binary SHA-256: `c124b0501b8006fbcd094b025f9d3e25a3ea4cc6e2a959fe31d2c5d7d5020815`.
- Manifest SHA-256: `ccbc4c763d7212f0f89ee4ec0141f097dea5431c95ab82d5aaf331d7da832d9d`.
- Supplemental dataset identity: `39c5bf26383bbe06a8e47327f7dd8e84f0fd426f7870dfe49b192848eb35fdd8`.

`scripts/verify_lightweight_core.sh` runs entirely offline, validates these
identities, and compares all visible Float32 positions, UVs, origins and imagery
anchors with the production core for 79/110/450-draw cuts including their roots.
The batch core additionally captures the entire closed cut, including offscreen
leaves. A separate identical C++ program checks Native/Wasm32 geometry bytes.
These are numeric/ownership tests, not browser FPS or complete SDK acceptance.
