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

## Frozen visible draws

`surface-cuts.json` stores 79, 110 and 450 visible draws from the historical
renderer, in order. Each draw retains its position and UV digests, origin,
fragment, key and texture node. The lightweight replay constructs the entire
closed cut from the records above and compares each visible draw. This path
needs only the batch Wasm. The compressed reference has SHA-256
`e6d09db119d27bb3c93d5844f43e615185a887f9588b350b01d6f27cb38d2e66`.

The original `inputs.json` has SHA-256
`bb85b6b07e510cbf67dc4e34c777ff8eab04c944b0220b67d73fdcff6ee03e28`.
Its `geometry.bin` has SHA-256
`57c74a6747e745305faea71df3219a12702ed7b13400b7dcf75d6bf10f9a10f5`.
The independent historical check in `scripts/verify_miniprogram_wasm.sh`
regenerates both files under a fresh `viewer_verify_output/reference-cuts.*/capture/`.
It checks the binary digest and every retained field except the compiler-dependent
Wasm digest. Run `node tests/benchmarks/lightweight/surface_reference.js --check
<capture>/inputs.json` to repeat this check. Use `--print` to inspect the
compact representation. Never refresh this fixture from the candidate renderer.
