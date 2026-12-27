#!/bin/bash
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
OUTPUT_DIR=$(realpath -m "${WEB_SDK_OUTPUT_DIR:-${ROOT_DIR}/viewer_verify_output/web_sdk}")
ALLOWED_OUTPUT_ROOT="${ROOT_DIR}/viewer_verify_output"
SITE_DIR="${OUTPUT_DIR}/site"
WASM_IMAGE=${TERRA_SDK_WASM_IMAGE:-terra-sdk-wasm:emscripten-3.1.5}
PORT=${WEB_SDK_PORT:-18765}
# This bounds the full suite; individual scenario deadlines remain unchanged.
BROWSER_TIMEOUT_SECONDS=${WEB_SDK_BROWSER_TIMEOUT_SECONDS:-600}
BROWSER_BIN=${WEB_SDK_BROWSER_BIN:-}
SERVER_PID=
BROWSER_PROFILE=

"${WEB_SDK_NODE_BIN:-node}" "${ROOT_DIR}/tests/web_sdk/readback_test.js"
"${WEB_SDK_NODE_BIN:-node}" "${ROOT_DIR}/tests/web_sdk/native_residency_test.js"
python3 "${ROOT_DIR}/tests/web_sdk/canvas_presentation_evidence_test.py"
python3 "${ROOT_DIR}/tests/web_sdk/navigation_evidence_test.py"
python3 "${ROOT_DIR}/tests/benchmarks/lightweight/mercator_reprojection_test.py"
python3 "${ROOT_DIR}/tests/web_sdk/memory_replay_evidence_test.py"
python3 "${ROOT_DIR}/tests/web_sdk/texture_footprint_evidence_test.py"
"${WEB_SDK_NODE_BIN:-node}" "${ROOT_DIR}/tests/web_sdk/cdp_connection_test.js"
"${WEB_SDK_NODE_BIN:-node}" "${ROOT_DIR}/tests/web_sdk/globe_input_cdp_test.js"
"${WEB_SDK_NODE_BIN:-node}" "${ROOT_DIR}/tests/web_sdk/navigation_terrain_test.js"
"${WEB_SDK_NODE_BIN:-node}" "${ROOT_DIR}/tests/web_sdk/network_replay_test.js"
"${WEB_SDK_NODE_BIN:-node}" "${ROOT_DIR}/tests/js/visible_uv_replay_test.js"
"${WEB_SDK_NODE_BIN:-node}" "${ROOT_DIR}/tests/js/visibility_cells_test.js"

case "${OUTPUT_DIR}" in
  "${ALLOWED_OUTPUT_ROOT}"/*) ;;
  *)
    echo "WEB_SDK_OUTPUT_DIR must be below ${ALLOWED_OUTPUT_ROOT}" >&2
    exit 2
    ;;
esac

remove_browser_profile() {
  if [ -z "${BROWSER_PROFILE}" ] || [ ! -e "${BROWSER_PROFILE}" ]; then
    return 0
  fi
  for _ in $(seq 1 30); do
    rm -rf "${BROWSER_PROFILE}" >/dev/null 2>&1 || true
    if [ ! -e "${BROWSER_PROFILE}" ]; then
      return 0
    fi
    sleep 0.1
  done
  echo "Cleanup failed; browser profile remains: ${BROWSER_PROFILE}" >&2
  return 1
}

cleanup() {
  local status=0
  if [ -n "${SERVER_PID}" ]; then
    kill "${SERVER_PID}" >/dev/null 2>&1 || true
    wait "${SERVER_PID}" >/dev/null 2>&1 || true
    if kill -0 "${SERVER_PID}" 2>/dev/null; then
      echo "Cleanup failed; Web SDK server remains: ${SERVER_PID}" >&2
      status=1
    fi
  fi
  remove_browser_profile || status=1
  return "${status}"
}
trap cleanup EXIT

mountpoint -q "${ALLOWED_OUTPUT_ROOT}"
ls -A "${ALLOWED_OUTPUT_ROOT}" >/dev/null
rm -rf "${OUTPUT_DIR}"
mkdir -p "${OUTPUT_DIR}"

if [ "${WEB_SDK_SKIP_WASM_GATE:-0}" != "1" ]; then
  bash "${ROOT_DIR}/scripts/verify_miniprogram_wasm.sh"
fi

if [ ! -f "${ROOT_DIR}/workspace_old/package/reference-miniprogram/wasm/terra_sdk.wasm" ]; then
  echo "Reference Wasm for the old browser comparison is missing; run verify_miniprogram_wasm.sh" >&2
  exit 2
fi

docker run --rm \
  -v "${ROOT_DIR}:/workspace" \
  -w /workspace \
  "${WASM_IMAGE}" \
  node scripts/build_web_sdk_harness.js \
    /workspace \
    "/workspace/${SITE_DIR#"${ROOT_DIR}/"}"

if [ -z "${BROWSER_BIN}" ]; then
  for candidate in \
    chromium chromium-browser google-chrome google-chrome-stable \
    microsoft-edge msedge \
    "/mnt/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" \
    "/mnt/c/Program Files/Microsoft/Edge/Application/msedge.exe" \
    "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe"; do
    if command -v "${candidate}" >/dev/null 2>&1; then
      BROWSER_BIN=$(command -v "${candidate}")
      break
    fi
    if [ -x "${candidate}" ]; then
      BROWSER_BIN=${candidate}
      break
    fi
  done
fi

if [ -z "${BROWSER_BIN}" ]; then
  echo "No Chromium-compatible browser found; set WEB_SDK_BROWSER_BIN" >&2
  exit 2
fi

python3 -m http.server "${PORT}" --bind 0.0.0.0 \
  --directory "${SITE_DIR}" > "${OUTPUT_DIR}/http_server.log" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 50); do
  if curl --silent --fail "http://127.0.0.1:${PORT}/" >/dev/null; then
    break
  fi
  sleep 0.1
done
if ! kill -0 "${SERVER_PID}" >/dev/null 2>&1; then
  cat "${OUTPUT_DIR}/http_server.log" >&2
  exit 1
fi
if ! curl --silent --fail "http://127.0.0.1:${PORT}/" >/dev/null; then
  echo "Web SDK evidence server did not start" >&2
  exit 1
fi

if [[ "${BROWSER_BIN}" == *.exe ]]; then
  BROWSER_PROFILE="/mnt/c/tmp/terra-web-sdk-$PPID-$$"
  mkdir -p "${BROWSER_PROFILE}"
  PROFILE_ARGUMENT=$(wslpath -w "${BROWSER_PROFILE}")
fi

set +e
if [[ "${BROWSER_BIN}" == *.exe ]]; then
  WINDOWS_NODE_BIN=${WEB_SDK_WINDOWS_NODE_BIN:-$(command -v node.exe || true)}
  if [ -z "${WINDOWS_NODE_BIN}" ]; then
    echo "Windows Node.js is required for Edge evidence; set WEB_SDK_WINDOWS_NODE_BIN" >&2
    exit 2
  fi
  "${WINDOWS_NODE_BIN}" \
    "$(wslpath -w "${ROOT_DIR}/scripts/run_chromium_evidence.js")" \
    --browser "$(wslpath -w "${BROWSER_BIN}")" \
    --profile "${PROFILE_ARGUMENT}" \
    --url "http://127.0.0.1:${PORT}/" \
    --dom-output "$(wslpath -w "${OUTPUT_DIR}/browser_dom.html")" \
    --log-output "$(wslpath -w "${OUTPUT_DIR}/browser.log")" \
    --progress-output "$(wslpath -w "${OUTPUT_DIR}/progress.txt")" --progress-element status \
    --timeout "${BROWSER_TIMEOUT_SECONDS}"
else
  NODE_BIN=${WEB_SDK_NODE_BIN:-node}
  if ! command -v "${NODE_BIN}" >/dev/null 2>&1; then
    echo "Node.js is required for Chromium evidence; set WEB_SDK_NODE_BIN" >&2
    exit 2
  fi
  python3 -B "${ROOT_DIR}/scripts/run_fixture_chromium.py" "${OUTPUT_DIR}" "${BROWSER_BIN}" \
    --url "http://127.0.0.1:${PORT}/" \
    --dom-output "${OUTPUT_DIR}/browser_dom.html" \
    --log-output "${OUTPUT_DIR}/browser.log" \
    --progress-output "${OUTPUT_DIR}/progress.txt" --progress-element status \
    --timeout "${BROWSER_TIMEOUT_SECONDS}"
fi
BROWSER_STATUS=$?
set -e

if [ "${BROWSER_STATUS}" -ne 0 ]; then
  if { [ "${BROWSER_STATUS}" -eq 124 ] || [ "${BROWSER_STATUS}" -eq 137 ]; } && \
     grep -Eq '<html[^>]*data-terra-status="passed"' \
       "${OUTPUT_DIR}/browser_dom.html"; then
    echo "Browser evidence completed before browser shutdown timeout."
  else
    cat "${OUTPUT_DIR}/browser.log" >&2
    exit "${BROWSER_STATUS}"
  fi
fi

python3 "${ROOT_DIR}/scripts/check_web_sdk_evidence.py" \
  "${OUTPUT_DIR}/browser_dom.html" \
  "${OUTPUT_DIR}"

cleanup
SERVER_PID=
BROWSER_PROFILE=

# Private migration pipeline: real image decoding/upload evidence, separate
# from the unchanged production ABI/runtime scenarios above.
WEB_SDK_BROWSER_BIN="${BROWSER_BIN}" LIGHTWEIGHT_IMAGE_OUTPUT_DIR="${OUTPUT_DIR}/lightweight_images" \
  bash "${ROOT_DIR}/scripts/verify_lightweight_images.sh"

# Check actual ancestor mip selection and the first subtile of each frame
# against independent pixels before replaying complete native captures.
WEB_SDK_BROWSER_BIN="${BROWSER_BIN}" LIGHTWEIGHT_OUTPUT_DIR="${OUTPUT_DIR}/lightweight_surface" \
  bash "${ROOT_DIR}/scripts/verify_lightweight_surface.sh"

# Regenerate the full closed cut and compare its visible membership against
# the same independent fixture used by the headless Direct/Worker checks.
TERRA_BATCH_GEOMETRY_DIR="${OUTPUT_DIR}/lightweight_frame_inputs" \
  node "${ROOT_DIR}/tests/benchmarks/lightweight/capture_batch_surface.js" \
  "${ROOT_DIR}/viewer_verify_output/lightweight_batch/build/terra_batch.wasm" \
  "${ROOT_DIR}/testdata/miniprogram/lightweight_terrain/surface-cuts.json" "${OUTPUT_DIR}/lightweight_frame_replay.json" \
  "${ROOT_DIR}/testdata/miniprogram/lightweight_terrain/records.json"
WEB_SDK_BROWSER_BIN="${BROWSER_BIN}" LIGHTWEIGHT_FRAME_PIPELINE=1 LIGHTWEIGHT_TEST_TIMEOUT=180 \
  LIGHTWEIGHT_TERRAIN_INPUTS="${OUTPUT_DIR}/lightweight_frame_inputs" LIGHTWEIGHT_OUTPUT_DIR="${OUTPUT_DIR}/lightweight_frame_pipeline" \
  bash "${ROOT_DIR}/scripts/verify_lightweight_surface.sh"

WEB_SDK_BROWSER_BIN="${BROWSER_BIN}" LIGHTWEIGHT_CORE_WORKER=1 \
  LIGHTWEIGHT_OUTPUT_DIR="${OUTPUT_DIR}/lightweight_live_core" \
  bash "${ROOT_DIR}/scripts/verify_lightweight_surface.sh"

WEB_SDK_BROWSER_BIN="${BROWSER_BIN}" LIGHTWEIGHT_NAVIGATION=1 LIGHTWEIGHT_TEST_TIMEOUT=180 \
  LIGHTWEIGHT_OUTPUT_DIR="${OUTPUT_DIR}/lightweight_navigation" \
  bash "${ROOT_DIR}/scripts/verify_lightweight_surface.sh"

WEB_SDK_BROWSER_BIN="${BROWSER_BIN}" LIGHTWEIGHT_PUBLIC_VIEWER=1 LIGHTWEIGHT_TEST_TIMEOUT=240 \
  LIGHTWEIGHT_OUTPUT_DIR="${OUTPUT_DIR}/lightweight_viewer" \
  bash "${ROOT_DIR}/scripts/verify_lightweight_surface.sh"

WEB_SDK_BROWSER_BIN="${BROWSER_BIN}" LIGHTWEIGHT_PUBLIC_MERCATOR=1 LIGHTWEIGHT_TEST_TIMEOUT=240 \
  LIGHTWEIGHT_OUTPUT_DIR="${OUTPUT_DIR}/lightweight_mercator" \
  bash "${ROOT_DIR}/scripts/verify_lightweight_surface.sh"

WEB_SDK_BROWSER_BIN="${BROWSER_BIN}" LIGHTWEIGHT_FULL_REPLAY="${OUTPUT_DIR}/lightweight_frame_replay.json" LIGHTWEIGHT_TEST_TIMEOUT=480 \
  LIGHTWEIGHT_FULL_NAVIGATION_STALL=0 \
  LIGHTWEIGHT_OUTPUT_DIR="${OUTPUT_DIR}/lightweight_full_navigation" \
  bash "${ROOT_DIR}/scripts/verify_lightweight_surface.sh"

WEB_SDK_BROWSER_BIN="${BROWSER_BIN}" LIGHTWEIGHT_FULL_REPLAY="${OUTPUT_DIR}/lightweight_frame_replay.json" LIGHTWEIGHT_TEST_TIMEOUT=480 \
  LIGHTWEIGHT_FULL_NAVIGATION_STALL=1 \
  LIGHTWEIGHT_OUTPUT_DIR="${OUTPUT_DIR}/lightweight_full_navigation_delayed" \
  bash "${ROOT_DIR}/scripts/verify_lightweight_surface.sh"

python3 -B - "${OUTPUT_DIR}" <<'PYTHON'
import json, pathlib, sys
folder = pathlib.Path(sys.argv[1])
summary = folder / 'summary.json'
data = json.loads(summary.read_text())
cases = {}
for name in ['lightweight_images','lightweight_surface','lightweight_frame_pipeline','lightweight_live_core','lightweight_navigation','lightweight_viewer','lightweight_mercator','lightweight_full_navigation','lightweight_full_navigation_delayed']:
    report = json.loads((folder / name / 'report.json').read_text())
    if report['status'] != 'passed' or not report['cleanup'] or not report['processCleanup']['browserStopped']:
        raise ValueError('Incomplete browser evidence in ' + name)
    cases[name] = {'cases': len(report['cases']), 'release': report.get('release')}
    if name == 'lightweight_full_navigation_delayed' and not report.get('pause', {}).get('retained'):
        raise ValueError('Missing delayed navigation evidence')
if not cases['lightweight_viewer']['release'] or cases['lightweight_viewer']['release'] != cases['lightweight_mercator']['release']:
    raise ValueError('Viewer and Mercator evidence must use the same candidate')
data['lightweight'] = cases
summary.write_text(json.dumps(data, indent=2) + '\n')
PYTHON
printf 'Web SDK verification passed; all test resources stopped.\n'
