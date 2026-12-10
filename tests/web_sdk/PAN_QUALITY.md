# Detailed-view globe pan regression

The global startup pointer smoke test checks input ownership and coverage, but
coverage alone permits replacing the entire detailed map with the permanent
L0 roots. The detailed-view pan gate must detect that regression.

## Offline acceptance

`scripts/verify_web_product.py` includes eight cases, in addition to the existing
product cases:

| Case group | Terrain | Imagery |
| --- | --- | --- |
| `pan-terrain-direct/worker` | Actual native selection and geometry | Root-only; fine publication disabled |
| `pan-imagery-direct/worker` | Retained real capture from the settled pose | Actual selection, request, decode, upload and presentation |
| `pan-joint-direct/worker` | Actual native selection and geometry | Actual imagery pipeline |
| `pan-joint-direct/worker-blue-marble` | Actual native selection and geometry | Available imagery source ceiling |

Each starts with a settled 14 km orbit around Beijing (116.5623, 40.7486),
at both 0 and 45 degrees of tilt. The source is the local Tianditu-profile
marker imagery from the product fixture (Blue Marble for the source-ceiling
cases); no request reaches the public provider.

Each pose has two distinct gestures:

* **Visual witness:** trusted left-mouse drag, offsets (8,2), (32,8), (64,16)
  CSS pixels. Read the actual submitted geometry and imagery at the first and
  last positions. Only this untimed witness disables inertia so synchronous
  GPU readbacks cannot change the intended flight of the pointer.
* **Continuous replay:** trusted forward and reverse drag, 16 increments to
  (144,36), then 12 increments to (-24,-6), 32 ms between sends; normal inertia.
  No framebuffer reads or screenshot captures during the measured motion.

The frame trace must show changed geographical coordinates and local detail
on every submitted frame (including replacement-cut handoff and recovery).
Tile/mesh residency alone is insufficient. The pixel witness rasterizes the
actual submitted GPU buffers and bindings with their original depth order,
projection, culling, and root-depth reset. It verifies source identity, no
coverage loss beyond the 0.5% tolerance, and preservation of at least 90% of
the initially fine pixels in the overlapping central half-viewport, at the
level reached by 90% of the baseline center pixels, minus one. Terrain-only verifies
there are no fine imagery pixels. Imagery-only verifies zero new native terrain
exchanges, terrain record requests, or geometry preparations. A stale
projection remains coverage, not current target precision.

The report preserves input-event timestamp to submit and DOM dispatch to the
first changed-camera submission separately, missed drawable-frame counts,
post-release time to the group's complete precision, and resource/transition
counters. The 16.7 ms input and 1.5 s settling targets are recorded separately
from functional acceptance. A single two-pose replay is not the ten-trial
repeatability qualification of the general Web performance matrix. Blue Marble
source-ceiling cases must actually reach its maximum level in the center;
their completion does not claim 1.25 px imagery error.

Run the complete product gate or a focused subset:

```bash
python3 -B scripts/verify_web_product.py --site /path/to/verified-site \
  --browser "$WEB_SDK_BROWSER_BIN" --headed \
  --case pan-terrain-worker --case pan-terrain-direct \
  --case pan-imagery-worker --case pan-imagery-direct \
  --case pan-joint-worker --case pan-joint-direct \
  --case pan-joint-worker-blue-marble --case pan-joint-direct-blue-marble
```

Use the workstation hardware replay lock for timed comparisons. Every case
owns its own browser and profile. It must drain SDK CPU/GPU storage and
requests, destroy the viewer and shut down the browser and native/HTTP
fixtures. Outputs remain on the verified `viewer_verify_output/` mount.

## Runtime contract

Same-source local translations at unchanged orbit shape may reproject a
retained detailed cut. Actual fragment visibility is evaluated in the new
frustum; permanent roots fill newly exposed areas, with their depth cleared
before the detail pass. Compatible stages from the active selection may
present during motion without claiming current precision. Once a new
selection starts, genuinely obsolete work remains cancellable. When the GPU
coverage is still valid, releasing the numerical capture must not force a
coarse intermediate publication. Distant jumps, incompatible orbit changes,
source changes, and memory-pressure bridges retain their existing safety
boundaries. The resource diagnostic snapshot records projected pan frames,
projected pan publications, projection fallbacks and obsolete stage drops.
