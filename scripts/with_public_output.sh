#!/bin/bash
# Workstation-only launcher. Bind in this process tree when the public tree
# has no persistent mount. The Docker daemon needs the physical source too.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd -P)
VOLUME=/mnt/1t
OUT="$VOLUME/terra-sdk-anti/terra-sdk-miniprogram/viewer_verify_output/lightweight_sdk/public_sdk"
DEST="$ROOT/viewer_verify_output"
test "$#" -gt 0
mountpoint -q "$VOLUME"
test -d "$OUT/build_workspace" && test -d "$DEST" || { echo 'Missing public output directories' >&2; exit 2; }
test "$(realpath -e "$OUT")" = "$OUT"
test "$(stat -c %d "$OUT")" = "$(stat -c %d "$VOLUME")"
if ! mountpoint -q "$DEST"; then
  test ! -L "$DEST" && test -z "$(ls -A "$DEST")" || { echo 'Refusing to mask a local output tree' >&2; exit 2; }
  export TERRA_PRIVATE_OUTPUT="$OUT" TERRA_PRIVATE_TREE="$ROOT"
  export PATH="$ROOT/scripts/workstation-bind:$PATH"
  # UID 0 exists only in this user namespace, mapping to the invoking UID.
  # No host-wide mounts, sudo, or privileged containers are needed.
  exec unshare --user --map-root-user --mount --propagation private /bin/bash -eu -c '
    mount --bind "$TERRA_PRIVATE_OUTPUT" "$TERRA_PRIVATE_TREE/viewer_verify_output"
    exec "$TERRA_PRIVATE_TREE/scripts/with_public_output.sh" "$@"
  ' -- "$@"
fi
test "$DEST" -ef "$OUT"
ls -A "$DEST" >/dev/null
test "$ROOT/workspace_old" -ef "$OUT/build_workspace"
exec "$@"
