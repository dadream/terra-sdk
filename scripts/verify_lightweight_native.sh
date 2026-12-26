#!/bin/bash
# Build, install and consume the lightweight target from a standalone source
# distribution. Neither Docker invocation can see the monorepo.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
mountpoint -q viewer_verify_output
ls -A viewer_verify_output >/dev/null
run=$(mktemp -d "$root/viewer_verify_output/lightweight-native.XXXXXXXX")
version=$(sed -n 's/^project(TerraSdk VERSION \([^ ]*\).*/\1/p' CMakeLists.txt)
image=${TERRA_SDK_DOCKER_IMAGE:-qt-dev-env}
test -n "$version"
node -e 'require("./scripts/lightweight_sources").stageSources(process.argv[1],process.argv[2])' "$run/src" "$version"
mkdir "$run/build" "$run/install" "$run/consumer"
docker run --rm --network none -v "$run/src:/src:ro" -v "$run/build:/build" -v "$run/install:/prefix" \
    -e JOBS="${TERRA_SDK_BUILD_JOBS:-4}" "$image" bash -ec '
    set -uo pipefail
    cmake -S /src -B /build -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/prefix -DCMAKE_INSTALL_LIBDIR=lib
    cmake --build /build --parallel "$JOBS"
    cmake --install /build --component TerraLightweight
    nm -g --defined-only /prefix/lib/libterra_lightweight.a | awk "\$3 ~ /^terra_/ {print \$3}" | LC_ALL=C sort > /build/exports.txt
    if nm -uC /prefix/lib/libterra_lightweight.a | grep -E " U (sl::|vic::|Q[A-Z]|gl[A-Z]|curl_|GDAL)"; then exit 1; fi
  ' 2>&1 | tee "$run/build.log"
cmp sdk/LICENSE "$run/install/LICENSE"
test "$(find "$run/install" -iname 'LICENSE*' | wc -l)" -eq 1
test "$(find "$run/install/include" -type f | wc -l)" -eq 2
cmp adapters/wasm/lightweight/terra.h "$run/install/include/terra/lightweight/terra.h"
cmp sdk/lightweight/exports.txt "$run/build/exports.txt"
docker run --rm --network none -v "$run/src/sdk/lightweight/consumer:/src:ro" \
    -v "$run/install:/relocated:ro" -v "$run/consumer:/consumer" "$image" bash -ec '
    cmake -S /src -B /consumer -DCMAKE_PREFIX_PATH=/relocated -DCMAKE_BUILD_TYPE=Release
    cmake --build /consumer --parallel 2
    cd /consumer
    ctest --output-on-failure
  ' 2>&1 | tee "$run/consumer.log"
if grep -n 'warning:' "$run/build.log" "$run/consumer.log"; then exit 1; fi
archive="terra-sdk-${version}-lightweight-linux-$(uname -m).tar.gz"
(cd "$run/install" && tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner \
  --mode='u=rwX,go=rX' -cf - . | gzip -n > "$run/$archive")
(cd "$run" && sha256sum "$archive" | tee SHA256SUMS)
echo "Standalone C/C++14 consumers and ABI 55 export list passed in $run"
