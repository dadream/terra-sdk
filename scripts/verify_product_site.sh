#!/bin/bash
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
OUTPUT_DIR=$(realpath -m \
  "${TERRA_PRODUCT_SITE_OUTPUT:-${ROOT_DIR}/workspace_old/site}")
WASM_IMAGE=${TERRA_SDK_WASM_IMAGE:-terra-sdk-wasm:emscripten-3.1.5}

case "${OUTPUT_DIR}" in
  "${ROOT_DIR}"/*) ;;
  *)
    echo "Product site output must be below ${ROOT_DIR}." >&2
    exit 2
    ;;
esac

bash "${ROOT_DIR}/scripts/build_product_site.sh"
node "${ROOT_DIR}/tests/web_sdk/pan_quality_oracle_test.js"
node "${ROOT_DIR}/tests/web_sdk/ux_streaming_common_test.js"
node "${ROOT_DIR}/tests/web_sdk/imagery_stream_test.js"
node "${ROOT_DIR}/tests/web_sdk/workstation_imagery_test.js"
node "${ROOT_DIR}/tests/web_sdk/workstation_relay_test.js"
node "${ROOT_DIR}/tests/web_sdk/imagery_gateway_test.js"
node "${ROOT_DIR}/tests/web_sdk/tianditu_w_gateway_test.js"
node "${ROOT_DIR}/tests/web_sdk/gateway_demo_trace_test.js"
TMPDIR="${ROOT_DIR}/viewer_verify_output" node --test "${ROOT_DIR}/deploy/cloudbase/imagery/server.test.js"
node "${ROOT_DIR}/tests/web_sdk/terrain_gateway_test.js"
python3 -B "${ROOT_DIR}/tests/web_sdk/gateway_rollout_test.py"
node "${ROOT_DIR}/tests/web_sdk/workstation_aerial_test.js"
node "${ROOT_DIR}/tests/web_sdk/workstation_aerial_pool_test.js"
python3 -B "${ROOT_DIR}/tests/web_sdk/web_terrain_supplement_test.py"
python3 -B "${ROOT_DIR}/tests/web_sdk/web_tilt_detail_test.py"
python3 -B "${ROOT_DIR}/tests/web_sdk/web_candidate_report_test.py"
python3 -B "${ROOT_DIR}/tests/web_sdk/web_baseline_gate_test.py"
docker run --rm \
  --user "$(id -u):$(id -g)" \
  -v "${ROOT_DIR}:/workspace:ro" \
  -w /workspace \
  "${WASM_IMAGE}" \
  node tests/web_sdk/viewer_status_test.js
docker run --rm \
  --user "$(id -u):$(id -g)" \
  -v "${ROOT_DIR}:/workspace:ro" \
  -w /workspace \
  "${WASM_IMAGE}" \
  node scripts/check_product_site.js \
    "/workspace/${OUTPUT_DIR#"${ROOT_DIR}/"}"
