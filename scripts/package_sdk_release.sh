#!/bin/bash
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
DOCKER_IMAGE=${TERRA_SDK_DOCKER_IMAGE:-qt-dev-env}
BUILD_JOBS=${TERRA_SDK_BUILD_JOBS:-4}
BUILD_DIR="${ROOT_DIR}/workspace_old/build/cmake"
WASM_PACKAGE_DIR="${ROOT_DIR}/workspace_old/package/reference-miniprogram"
MODE=${1:---lightweight}
case "${MODE}" in
  --lightweight|--with-mini) OUTPUT_NAME=release ;;
  --reference) OUTPUT_NAME=reference-release ;;
  *) echo "Usage: $0 [--lightweight | --with-mini | --reference]" >&2; exit 2 ;;
esac
if [ "$#" -gt 1 ]; then
  echo "Expected one release mode" >&2
  exit 2
fi
RELEASE_DIR=$(realpath -m \
  "${TERRA_SDK_RELEASE_DIR:-${ROOT_DIR}/workspace_old/package/${OUTPUT_NAME}}")
PACKAGE_ROOT=$(realpath -m "${ROOT_DIR}/workspace_old/package")
LIGHTWEIGHT_RELEASE=${TERRA_LIGHTWEIGHT_RELEASE:-${ROOT_DIR}/viewer_verify_output/lightweight_batch/verified-release}
SDK_VERSION=$(sed -n \
  's/^project(TerraSdk VERSION \([^ ]*\).*/\1/p' \
  "${ROOT_DIR}/CMakeLists.txt")

case "${RELEASE_DIR}" in
  "${PACKAGE_ROOT}"/*) ;;
  *)
    echo "Release output must be below ${PACKAGE_ROOT}: ${RELEASE_DIR}" >&2
    exit 2
    ;;
esac

FINAL_RELEASE_DIR=$RELEASE_DIR
mkdir -p "$(dirname "${FINAL_RELEASE_DIR}")"
stage=$(mktemp -d "${FINAL_RELEASE_DIR}.stage.XXXXXXXX")
RELEASE_DIR="${stage}/release"

publish_verified_archives() {
  test -f "${RELEASE_DIR}/release_manifest.json"
  if [ -e "${FINAL_RELEASE_DIR}" ]; then
    test -f "${FINAL_RELEASE_DIR}/release_manifest.json"
    mv "${FINAL_RELEASE_DIR}" "${stage}/previous"
    echo "Previous release retained at ${stage}/previous"
  fi
  if ! mv "${RELEASE_DIR}" "${FINAL_RELEASE_DIR}"; then
    if [ -e "${stage}/previous" ]; then mv "${stage}/previous" "${FINAL_RELEASE_DIR}"; fi
    return 1
  fi
  if [ ! -e "${stage}/previous" ]; then rmdir "${stage}"; fi
  RELEASE_DIR=$FINAL_RELEASE_DIR
}

if [ "${MODE}" != --reference ]; then
  flags=(--lightweight)
  if [ "${MODE}" = --with-mini ]; then flags+=(--with-mini); fi
  node "${ROOT_DIR}/scripts/package_web_sdk.js" \
    "${LIGHTWEIGHT_RELEASE}" "${RELEASE_DIR}" "${flags[@]}"
  node "${ROOT_DIR}/tests/js/web_sdk_install_test.js" "${RELEASE_DIR}"
  python3 -B "${ROOT_DIR}/scripts/generate_sdk_release_sbom.py" \
    --root "${ROOT_DIR}" --release-dir "${RELEASE_DIR}" --version "${SDK_VERSION}" --lightweight
  python3 -B "${ROOT_DIR}/scripts/verify_sdk_release_metadata.py" \
    --tag "v${SDK_VERSION}" --release-dir "${RELEASE_DIR}" --lightweight
  publish_verified_archives
  echo "Lightweight release verified at ${RELEASE_DIR}"
  exit 0
fi

SDK_C_ABI_VERSION=$(sed -n 's/^#define TERRA_C_API_VERSION \([0-9][0-9]*\)U$/\1/p' \
  "${ROOT_DIR}/sdk/include/terra/c_api/terra.h")
if [ -z "${SDK_VERSION}" ] || [ -z "${SDK_C_ABI_VERSION}" ]; then
  echo "Unable to read Terra SDK or C ABI version from source." >&2
  exit 2
fi
if [ ! -f "${BUILD_DIR}/cmake_install.cmake" ]; then
  echo "Missing CMake build tree. Run scripts/build_cmake.sh first." >&2
  exit 2
fi
if [ ! -f "${WASM_PACKAGE_DIR}/wasm/terra_sdk.wasm" ] || \
   [ ! -f "${WASM_PACKAGE_DIR}/release_manifest.json" ]; then
  echo "Missing verified Wasm package. Run verify_miniprogram_wasm.sh first." >&2
  exit 2
fi

# RELEASE_DIR and PACKAGE_ROOT are canonical paths. workspace_old can be a
# link into the mounted data volume; strip the canonical package prefix before
# mapping to Docker's explicit /wksp bind, rather than its host-side alias.
RELEASE_CONTAINER_DIR="/wksp/package/${RELEASE_DIR#"${PACKAGE_ROOT}/"}"
NATIVE_NAME="terra-sdk-${SDK_VERSION}-native"
MINIPROGRAM_NAME="terra-sdk-${SDK_VERSION}-miniprogram"
NATIVE_ARCHIVE="${NATIVE_NAME}.tar.gz"
MINIPROGRAM_ARCHIVE="${MINIPROGRAM_NAME}.tar.gz"

mkdir "${RELEASE_DIR}"

docker run --rm \
  -v "${ROOT_DIR}:/workspace" \
  -v "$(realpath "${ROOT_DIR}/workspace_old"):/wksp" \
  -e BUILD_JOBS="${BUILD_JOBS}" \
  -e SDK_VERSION="${SDK_VERSION}" \
  -e SDK_C_ABI_VERSION="${SDK_C_ABI_VERSION}" \
  -e RELEASE_DIR="${RELEASE_CONTAINER_DIR}" \
  -e NATIVE_NAME="${NATIVE_NAME}" \
  -e MINIPROGRAM_NAME="${MINIPROGRAM_NAME}" \
  -e NATIVE_ARCHIVE="${NATIVE_ARCHIVE}" \
  -e MINIPROGRAM_ARCHIVE="${MINIPROGRAM_ARCHIVE}" \
  -w /workspace \
  "${DOCKER_IMAGE}" \
  bash -lc '
    set -euo pipefail
    stage="${RELEASE_DIR}/stage"
    native="${stage}/${NATIVE_NAME}"
    miniprogram="${stage}/${MINIPROGRAM_NAME}"

    mkdir -p "${stage}"
    cmake --install /wksp/build/cmake \
      --prefix "${native}" \
      --component TerraSdk
    cp -a /wksp/package/reference-miniprogram "${miniprogram}"

    test -s "${native}/lib64/libterra_core.a"
    test -s "${native}/lib64/libterra_codec.a"
    test -s "${native}/lib64/libterra_frame.a"
    test -s "${native}/lib64/libterra_c_api.a"
    test -s "${native}/share/licenses/TerraSdk/spacelib/COPYING"
    test -s "${native}/share/licenses/TerraSdk/ratman/LICENSE"
    test -s "${native}/share/doc/TerraSdk/examples/native_cpp/main.cpp"
    test -s "${native}/share/doc/TerraSdk/examples/native_c/main.c"
    test -s "${miniprogram}/licenses/spacelib/COPYING"
    test -s "${miniprogram}/licenses/ratman/LICENSE"

    if find "${native}" "${miniprogram}" -type f \
        \( -name "*.data" -o -name "*.root" \) -print -quit | grep -q .; then
      echo "SDK packages must not contain terrain repositories." >&2
      exit 1
    fi
    if grep -R -n -E \
        "Qt[0-9]*::|OpenGL::|X11::|GDAL::|PROJ::|CURL::|MPI::" \
        "${native}/lib64/cmake/TerraSdk"; then
      echo "Native SDK CMake exports contain desktop-only dependencies." >&2
      exit 1
    fi
    if nm -C --undefined-only "${native}"/lib64/libterra_*.a | \
        grep -E "Q(OpenGL|Widget|Application)|glX|GDAL|OGR_|proj_|curl_|MPI_"; then
      echo "Native SDK archives reference a desktop-only dependency." >&2
      exit 1
    fi
    if grep -R -n -E \
        "tk=[A-Za-z0-9]{16,}|tianditu(Token|_TOKEN).{0,32}[=:][[:space:]]*[A-Fa-f0-9]{32}" \
        "${native}" "${miniprogram}"; then
      echo "SDK package contains a credential-like value." >&2
      exit 1
    fi

    cat > "${native}/release_manifest.json" <<JSON
{
  "schema": "terra.sdk-package.v1",
  "sdk_version": "${SDK_VERSION}",
  "c_abi_version": ${SDK_C_ABI_VERSION},
  "kind": "native",
  "desktop_dependencies_included": false,
  "terrain_data_included": false
}
JSON
    (cd "${native}" && find . -type f -printf "%P\n" | LC_ALL=C sort) \
      > "${native}/FILES"
    (cd "${miniprogram}" && find . -type f -printf "%P\n" | LC_ALL=C sort) \
      > "${miniprogram}/FILES"

    create_archive() {
      local source_name=$1
      local destination=$2
      tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner \
        --format=gnu -czf "${destination}" -C "${stage}" "${source_name}"
    }

    create_archive "${NATIVE_NAME}" "${RELEASE_DIR}/${NATIVE_ARCHIVE}.first"
    create_archive "${NATIVE_NAME}" "${RELEASE_DIR}/${NATIVE_ARCHIVE}.second"
    cmp "${RELEASE_DIR}/${NATIVE_ARCHIVE}.first" \
        "${RELEASE_DIR}/${NATIVE_ARCHIVE}.second"
    mv "${RELEASE_DIR}/${NATIVE_ARCHIVE}.first" \
       "${RELEASE_DIR}/${NATIVE_ARCHIVE}"
    rm "${RELEASE_DIR}/${NATIVE_ARCHIVE}.second"

    create_archive "${MINIPROGRAM_NAME}" \
      "${RELEASE_DIR}/${MINIPROGRAM_ARCHIVE}.first"
    create_archive "${MINIPROGRAM_NAME}" \
      "${RELEASE_DIR}/${MINIPROGRAM_ARCHIVE}.second"
    cmp "${RELEASE_DIR}/${MINIPROGRAM_ARCHIVE}.first" \
        "${RELEASE_DIR}/${MINIPROGRAM_ARCHIVE}.second"
    mv "${RELEASE_DIR}/${MINIPROGRAM_ARCHIVE}.first" \
       "${RELEASE_DIR}/${MINIPROGRAM_ARCHIVE}"
    rm "${RELEASE_DIR}/${MINIPROGRAM_ARCHIVE}.second"

    cd "${RELEASE_DIR}"
    sha256sum "${NATIVE_ARCHIVE}" "${MINIPROGRAM_ARCHIVE}" > SHA256SUMS
    native_sha=$(sha256sum "${NATIVE_ARCHIVE}" | awk "{print \$1}")
    miniprogram_sha=$(sha256sum "${MINIPROGRAM_ARCHIVE}" | awk "{print \$1}")
    cat > release_manifest.json <<JSON
{
  "schema": "terra.sdk-release.v1",
  "sdk_version": "${SDK_VERSION}",
  "c_abi_version": ${SDK_C_ABI_VERSION},
  "native_archive": "${NATIVE_ARCHIVE}",
  "native_sha256": "${native_sha}",
  "miniprogram_archive": "${MINIPROGRAM_ARCHIVE}",
  "miniprogram_sha256": "${miniprogram_sha}",
  "manual_device_acceptance": "pending_owner_signoff"
}
JSON

    extract="${RELEASE_DIR}/verify_extract"
    mkdir -p "${extract}"
    tar -xzf "${NATIVE_ARCHIVE}" -C "${extract}"
    prefix="${extract}/${NATIVE_NAME}"
    package_dir="${prefix}/lib64/cmake/TerraSdk"
    examples="${prefix}/share/doc/TerraSdk/examples"

    cmake -S "${examples}/native_cpp" \
      -B "${RELEASE_DIR}/build/native_cpp" \
      -DCMAKE_BUILD_TYPE=Release \
      -DTerraSdk_DIR="${package_dir}"
    cmake --build "${RELEASE_DIR}/build/native_cpp" --parallel "${BUILD_JOBS}" \
      2>&1 | tee "${RELEASE_DIR}/native_cpp_build.log"
    "${RELEASE_DIR}/build/native_cpp/terra_sdk_cpp_example"

    cmake -S "${examples}/native_c" \
      -B "${RELEASE_DIR}/build/native_c" \
      -DCMAKE_BUILD_TYPE=Release \
      -DTerraSdk_DIR="${package_dir}"
    cmake --build "${RELEASE_DIR}/build/native_c" --parallel "${BUILD_JOBS}" \
      2>&1 | tee "${RELEASE_DIR}/native_c_build.log"
    "${RELEASE_DIR}/build/native_c/terra_sdk_c_example"
  '

for example_build_log in \
  "${RELEASE_DIR}/native_cpp_build.log" \
  "${RELEASE_DIR}/native_c_build.log"; do
  if [ ! -f "${example_build_log}" ]; then
    echo "Missing release example build log: ${example_build_log}" >&2
    exit 1
  fi
  if grep -n "warning:" "${example_build_log}"; then
    echo "SDK release example compiler warning gate failed." >&2
    exit 1
  fi
done

node "${ROOT_DIR}/scripts/package_web_sdk.js" \
  "${LIGHTWEIGHT_RELEASE}" "${RELEASE_DIR}" --reference

python3 -B "${ROOT_DIR}/scripts/generate_sdk_release_sbom.py" \
  --root "${ROOT_DIR}" \
  --release-dir "${RELEASE_DIR}" \
  --version "${SDK_VERSION}" --reference
python3 -B "${ROOT_DIR}/scripts/verify_sdk_release_metadata.py" \
  --tag "v${SDK_VERSION}" --release-dir "${RELEASE_DIR}" --reference

publish_verified_archives
echo "Terra SDK ${SDK_VERSION} release packages verified."
echo "Release manifest: ${RELEASE_DIR}/release_manifest.json"
echo "SPDX inventory: ${RELEASE_DIR}/terra-sdk-${SDK_VERSION}.spdx.json"
