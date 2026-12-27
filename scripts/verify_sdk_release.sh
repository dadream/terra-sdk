#!/bin/bash
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
case "${1:---lightweight}" in
  --lightweight|--with-mini|--reference) ;;
  *) echo "Usage: $0 [--lightweight | --with-mini | --reference]" >&2; exit 2 ;;
esac
LOG_FILE="${ROOT_DIR}/viewer_verify_output/sdk_release_verify.log"

mkdir -p "$(dirname "${LOG_FILE}")"
: > "${LOG_FILE}"

run_step() {
  local name=$1
  shift

  printf '\n==> %s\n' "${name}" | tee -a "${LOG_FILE}"
  set +e
  "$@" 2>&1 | tee -a "${LOG_FILE}"
  local status=${PIPESTATUS[0]}
  set -e

  if [ "${status}" -ne 0 ]; then
    echo "Terra SDK release gate failed during ${name} with status ${status}." >&2
    exit "${status}"
  fi
}

if [ "${SDK_RELEASE_SKIP_BUILD:-0}" != "1" ]; then
  run_step "CMake build and core regression gate" \
    bash "${ROOT_DIR}/scripts/build_cmake.sh"
fi
run_step "standalone lightweight Native ABI and consumer gate" \
  bash "${ROOT_DIR}/scripts/verify_lightweight_native.sh"
run_step "native Mini Program SDK gate" \
  bash "${ROOT_DIR}/scripts/verify_miniprogram_sdk.sh"
run_step "terrain service gate" \
  bash "${ROOT_DIR}/scripts/verify_terrain_service.sh"
run_step "Mini Program Wasm gate" \
  bash "${ROOT_DIR}/scripts/verify_miniprogram_wasm.sh"
run_step "Web SDK evidence gate" \
  env WEB_SDK_SKIP_WASM_GATE=1 bash "${ROOT_DIR}/scripts/verify_web_sdk.sh"
if [ "${1:-}" != --reference ]; then
  run_step "Reference Native and legacy Mini Program installation regression" \
    env -u TERRA_SDK_RELEASE_DIR bash "${ROOT_DIR}/scripts/package_sdk_release.sh" --reference
fi
run_step "SDK release package gate" \
  bash "${ROOT_DIR}/scripts/package_sdk_release.sh" "$@"
if [ "${1:-}" != --reference ]; then
  run_step "Reproduce release files from the isolated lightweight source archive" \
    bash "${ROOT_DIR}/scripts/verify_lightweight_source.sh"
fi
if [ "${1:---lightweight}" != --lightweight ]; then
  # Keep internal platform regressions out of the desktop download directory.
  site_packages=$(mktemp -d "${ROOT_DIR}/workspace_old/package/web-site.XXXXXXXX")
  export TERRA_SDK_RELEASE_DIR="${site_packages}/release"
  run_step "Prepare desktop Web downloads separately" \
    bash "${ROOT_DIR}/scripts/package_sdk_release.sh" --lightweight
fi
run_step "product site package gate" \
  bash "${ROOT_DIR}/scripts/verify_product_site.sh"
run_step "recover a missing aerial root on the staged product site" \
  node "${ROOT_DIR}/tests/web_sdk/workstation_aerial_fixture.js" \
    "${TERRA_PRODUCT_SITE_OUTPUT:-${ROOT_DIR}/workspace_old/site}" --require-ready --recovery --only bing-aerial
zoom_args=()
if [ "${LIGHTWEIGHT_IMAGE_HEADED:-0}" = 1 ]; then zoom_args+=(--headed); fi
run_step "decode both captured L20 records and reject truncated payloads" \
  node "${ROOT_DIR}/tests/js/taian_terrain_diagnostic_test.js" \
    "${ROOT_DIR}/viewer_verify_output/lightweight_batch/verified-release/web/terra_sdk.wasm"
run_step "separate L20 terrain replay on both execution paths" \
  python3 -B "${ROOT_DIR}/scripts/verify_web_product.py" --terrain-fixture extended-l20 \
    --case interaction-coherent-direct --case interaction-coherent-worker \
    --site "${TERRA_PRODUCT_SITE_OUTPUT:-${ROOT_DIR}/workspace_old/site}"
run_step "terrain-only startup and switching on both WebGL versions" \
  python3 -B "${ROOT_DIR}/scripts/verify_web_product.py" --suite terrain-only "${zoom_args[@]}" \
    --site "${TERRA_PRODUCT_SITE_OUTPUT:-${ROOT_DIR}/workspace_old/site}"
run_step "measured zoom and mixed service levels" \
  python3 -B "${ROOT_DIR}/scripts/verify_web_product.py" --suite zoom "${zoom_args[@]}" \
    --site "${TERRA_PRODUCT_SITE_OUTPUT:-${ROOT_DIR}/workspace_old/site}"
run_step "desktop Web product and standalone download" \
  python3 -B "${ROOT_DIR}/scripts/verify_web_product.py" --site "${TERRA_PRODUCT_SITE_OUTPUT:-${ROOT_DIR}/workspace_old/site}"
# Every code-producing gate validates its own compiler-only build log. The
# aggregate release log also contains non-compiler Docker infrastructure output.

echo "Terra SDK automated release gate passed."
echo "Mini Program DevTools/Android/iOS acceptance remains pending owner sign-off."
