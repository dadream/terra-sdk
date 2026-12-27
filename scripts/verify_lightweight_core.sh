#!/bin/bash
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
NATIVE_IMAGE=${TERRA_SDK_DOCKER_IMAGE:-qt-dev-env}
WASM_IMAGE=${TERRA_SDK_WASM_IMAGE:-terra-sdk-wasm:emscripten-3.1.5}
BUILD_JOBS=${TERRA_SDK_BUILD_JOBS:-4}
mountpoint -q "${ROOT_DIR}/viewer_verify_output"
ls -A "${ROOT_DIR}/viewer_verify_output" >/dev/null
test -r "${ROOT_DIR}/testdata/miniprogram/lightweight_terrain/surface-cuts.json"
mkdir -p "${ROOT_DIR}/viewer_verify_output/lightweight_core"
RUN_DIR=$(mktemp -d "${ROOT_DIR}/viewer_verify_output/lightweight_core/run.XXXXXX")
RUN_REL=${RUN_DIR#"${ROOT_DIR}/"}
LOG_FILE="${RUN_DIR}/verify.log"

{
  docker run --rm -v "${ROOT_DIR}:/workspace" -v "${ROOT_DIR}/workspace_old:/wksp" -w /workspace \
    "${NATIVE_IMAGE}" bash -lc '
      set -euo pipefail
      cmake -S /workspace -B /wksp/build/cmake -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/wksp/output
      cmake --build /wksp/build/cmake --parallel "'"${BUILD_JOBS}"'" --target terra_sdk_batch_api
      timeout 90s /wksp/build/cmake/sdk/tests/terra_sdk_batch_api \
        testdata/miniprogram/golden/globe_root_0_record.bin \
        testdata/miniprogram/golden/globe_root_0_detail_record.bin > "'"${RUN_REL}"'/native.txt"
    '
  docker run --rm -v "${ROOT_DIR}:/workspace" -w /workspace \
    "${WASM_IMAGE}" bash -lc '
      set -euo pipefail
      emcmake cmake -S adapters/wasm/lightweight -B viewer_verify_output/lightweight_batch/build -DCMAKE_BUILD_TYPE=Release
      cmake --build viewer_verify_output/lightweight_batch/build --parallel "'"${BUILD_JOBS}"'"
      timeout 90s node viewer_verify_output/lightweight_batch/build/terra_batch_contract.js /root.bin /detail.bin > "'"${RUN_REL}"'/wasm.txt"
      cmp "'"${RUN_REL}"'/native.txt" "'"${RUN_REL}"'/wasm.txt"
      timeout 90s node tests/js/terra_batch_core_test.js viewer_verify_output/lightweight_batch/build/terra_batch.wasm
      timeout 90s node tests/js/terrain_core_facade_test.js viewer_verify_output/lightweight_batch/build/terra_batch.wasm
      timeout 90s node tests/js/terrain_core_memory_test.js viewer_verify_output/lightweight_batch/build/terra_batch.wasm
      node tests/js/lightweight_host_boundary_test.js
      node tests/js/lightweight_surface_quality_test.js
      node tests/js/lightweight_pick_ground_test.js
      timeout 90s node tests/js/terrain_only_test.js viewer_verify_output/lightweight_batch/build/terra_batch.wasm
      timeout 90s node tests/js/terrain_bootstrap_test.js viewer_verify_output/lightweight_batch/build/terra_batch.wasm
      node tests/js/lightweight_scenarios_test.js
      node tests/js/mercator_imagery_sources_test.js
      node tests/js/mercator_imagery_test.js
      node tests/js/frame_image_pipeline_test.js
      node tests/js/frame_pipeline_test.js
      node tests/js/frame_surface_pipeline_test.js
      node tests/js/render_hal_test.js
      node tests/js/dyadic_subtile_slice_test.js
      node tests/js/globe_capabilities_test.js
      node tests/js/frame_core_pipeline_test.js
      node tests/js/terra_interaction_controller_test.js
      node tests/js/ground_envelope_test.js
      node tests/js/camera_clearance_test.js
      node tests/js/camera_clearance_query_test.js
      node tests/js/coherent_overview_test.js
      node tests/js/progressive_imagery_test.js
      node tests/js/imagery_target_equivalence_test.js
      timeout 240s node tests/js/lightweight_release_test.js viewer_verify_output/lightweight_batch/build/terra_batch.wasm "'"${RUN_REL}"'/sdk"
      node tests/miniprogram/globe_page_test.js "'"${RUN_REL}"'/sdk/current/miniprogram-demo"
      timeout 90s node tests/js/terrain_core_fatal_test.js viewer_verify_output/lightweight_batch/build/terra_batch.wasm
      timeout 90s node tests/js/terrain_core_worker_test.js viewer_verify_output/lightweight_batch/build/terra_batch.wasm
      timeout 180s node tests/js/terrain_storage_navigation_test.js viewer_verify_output/lightweight_batch/build/terra_batch.wasm
      TERRA_BATCH_HEIGHT_OPERATIONS=1 TERRA_BATCH_PRIORITY_UPDATES=128 \
        timeout 90s node tests/benchmarks/lightweight/capture_batch_surface.js \
        viewer_verify_output/lightweight_batch/build/terra_batch.wasm testdata/miniprogram/lightweight_terrain/surface-cuts.json \
        "'"${RUN_REL}"'/replay.json" testdata/miniprogram/lightweight_terrain/records.json
      timeout 180s node tests/js/terrain_navigation_test.js viewer_verify_output/lightweight_batch/build/terra_batch.wasm "'"${RUN_REL}"'/replay.json"
    '
} 2>&1 | tee "${LOG_FILE}"
if grep -n 'warning:' "${LOG_FILE}"; then
  echo 'Lightweight core compiler warning gate failed.' >&2
  exit 1
fi
release_link="${RUN_DIR}/verified-release"
ln -s "../lightweight_core/${RUN_DIR##*/}/sdk/current" "${release_link}"
mv -Tf "${release_link}" "${ROOT_DIR}/viewer_verify_output/lightweight_batch/verified-release"
printf 'Lightweight numeric core gate passed: %s\n' "${RUN_DIR}"
