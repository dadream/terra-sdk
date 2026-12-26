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

release_path=$(realpath "${TERRA_LIGHTWEIGHT_RELEASE:-${ROOT_DIR}/viewer_verify_output/lightweight_batch/verified-release}")
package_dir=$(realpath -m "${TERRA_SDK_RELEASE_DIR:-${ROOT_DIR}/workspace_old/package/release}")
case "${release_path}" in
  "${ROOT_DIR}/"*) ;;
  *) echo 'SDK release must be inside the mounted worktree.' >&2; exit 2 ;;
esac
case "${package_dir}" in
  "${ROOT_DIR}/"*) ;;
  *) echo 'Release archives must be inside the mounted worktree.' >&2; exit 2 ;;
esac

docker run --rm \
  -e "TERRA_SDK_RELEASE_DIR=/workspace/${package_dir#"${ROOT_DIR}/"}" \
  -e "TERRA_LIGHTWEIGHT_RELEASE=/workspace/${release_path#"${ROOT_DIR}/"}" --user "$(id -u):$(id -g)" \
  -v "${ROOT_DIR}:/workspace" \
  -w /workspace \
  "${WASM_IMAGE}" \
  node scripts/build_product_site.js /workspace \
    "/workspace/${OUTPUT_DIR#"${ROOT_DIR}/"}"
