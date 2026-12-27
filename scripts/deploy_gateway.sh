#!/usr/bin/env bash
# Stage, activate or roll back a single controlled release. Do not sync the
# local Caddyfile over the shared live installation.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
cd "$root"
pack() {
    mountpoint -q viewer_verify_output
    ls -A viewer_verify_output >/dev/null
    site=${TERRA_PRODUCT_SITE_OUTPUT:-workspace_old/site}
    node scripts/check_product_site.js "$site" >&2
    dir=$(mktemp -d viewer_verify_output/gateway-stage.XXXXXXXX)
    mkdir -p "$dir"/{app,bin,site}
    cp -a "$site"/. "$dir/site/"
    cp deploy/lighthouse/gateway/{stage.sh,compose.yaml,verify.py,switch.py} scripts/benchmark_terrain_service.py "$dir/"
    cp --parents deploy/cloudbase/imagery/server.js \
      scripts/{serve_workstation_web,terrain_gateway,workstation_imagery,workstation_aerial,workstation_aerial_sources,imagery_tile_cache}.js \
      sdk/js/{imagery/{terra_imagery_adapter,bing_metadata,mercator_projection,encoded_image},core/viewer_common,resources/terrain_limits,transport/{hal_response,response_limits}}.js "$dir/app/"
    install -m 0755 workspace_old/build/cmake/terra_terrain_service "$dir/bin/"
    python3 -B - <<'PY' > "$dir/database.sha256"
import json
from pathlib import Path
files = json.loads(Path('deploy/lighthouse/data_manifest.json').read_text())['files']
data = sorted((Path(item['path']).name, item['sha256']) for item in files
              if item['path'].startswith('datasets/globe/v1/terrain/'))
assert len(data)==3
for name, digest in data:
    print(digest + '  ' + name)
PY
    if find "$dir" -type l | grep -q .; then echo 'Unexpected package symlink' >&2; exit 1; fi
    git rev-parse HEAD > "$dir/commit.txt"
    # Re-issuing the same package after a failed upload must not overwrite
    # or discard a previous candidate, including its failure evidence.
    printf '%s\n' "${dir##*/}" > "$dir/staging-id.txt"
    (cd "$dir"; find . -type f ! -name files.sha256 -print0 | LC_ALL=C sort -z | xargs -0 sha256sum > files.sha256)
    echo "${TERRA_PRIVATE_OUTPUT:-$root/viewer_verify_output}/${dir##*/}"
}

if [[ ${1:-} == pack ]]; then pack; exit; fi
host=${TERRA_LIGHTHOUSE_HOST:-cloud-bj}
[[ $host =~ ^[a-zA-Z0-9._-]+$ ]]
[[ $(ssh -G "$host" 2>/dev/null | awk '$1=="hostname" {print $2}') == 49.233.185.96 ]]
remote=(ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10 -o ServerAliveInterval=10 -o ServerAliveCountMax=3 "$host")
case "${1:-}" in
  stage)
    # ssh must keep the workstation user's own home and host configuration.
    dir=$(scripts/with_public_output.sh bash scripts/deploy_gateway.sh pack)
    test -f "$dir/files.sha256"
    name=tgw-$(sha256sum "$dir/files.sha256" | cut -c1-12)
    echo "Release $name at $dir"
    path=/srv/terra/gateways/$name
    tar czf - -C "$dir" . | "${remote[@]}" "set -eu; sudo -n install -d -m 0755 /srv/terra/gateways; sudo -n mkdir $path; sudo -n chown \$(id -u):\$(id -g) $path; cd $path; tar xzf - --no-same-owner; bash stage.sh"
    ;;
  activate|rollback)
    [[ ${2:-} =~ ^tgw-[0-9a-f]{12}$ ]]
    "${remote[@]}" "cd /srv/terra/gateways/$2 && python3 -B switch.py $1"
    ;;
  *) echo "Usage: $0 stage | activate tgw-<id> | rollback tgw-<id>" >&2; exit 2 ;;
esac
