#!/bin/bash
# Rebuild the actual source tarball without mounting any repository inputs.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
mountpoint -q viewer_verify_output
ls -A viewer_verify_output >/dev/null
version=$(sed -n 's/^project(TerraSdk VERSION \([^ ]*\).*/\1/p' CMakeLists.txt)
test -n "$version"
release=${TERRA_SDK_RELEASE_DIR:-"$root/workspace_old/package/release"}
image=${TERRA_SDK_WASM_IMAGE:-terra-sdk-wasm:emscripten-3.1.5}
base=$(realpath -e "${TERRA_SOURCE_CHECK_OUTPUT_ROOT:-"$root/viewer_verify_output"}")
case "$base" in
  "$root/viewer_verify_output"|"$root/viewer_verify_output/"*) ;;
  *) echo 'Source validation output must use viewer_verify_output' >&2; exit 2 ;;
esac
run=$(mktemp -d "$base/lightweight-source.XXXXXXXX")
python3 -B scripts/verify_sdk_release_metadata.py --tag "v$version" --release-dir "$release" --lightweight
prefix="$release/terra-sdk-$version"
mkdir "$run/source" "$run/web" "$run/work"
tar -xzf "$prefix-source.tar.gz" -C "$run/source"
tar -xzf "$prefix-web.tar.gz" -C "$run/web"
docker run --rm --network none --pull never \
  -v "$run/source:/source:ro" -v "$run/work:/work:rw" \
  -e JOBS="${TERRA_SDK_BUILD_JOBS:-4}" -w /source "$image" bash -ec '
    emcmake cmake -S /source -B /work/build -DCMAKE_BUILD_TYPE=Release
    cmake --build /work/build --target terra_batch --parallel "$JOBS"
    node scripts/stage_lightweight_sdk.js /work/build/adapters/wasm/lightweight/terra_batch.wasm /work/sdk
  ' 2>&1 | tee "$run/build.log"
if grep -n 'warning:' "$run/build.log"; then exit 1; fi
diff -qr "$run/web" "$run/work/sdk/current/web"
if [ -f "$prefix-mini.tar.gz" ]; then
  mkdir "$run/mini"
  tar -xzf "$prefix-mini.tar.gz" -C "$run/mini"
  diff -qr "$run/mini" "$run/work/sdk/current/miniprogram"
fi
echo "Standalone source archive reproduced release assets in $run"
