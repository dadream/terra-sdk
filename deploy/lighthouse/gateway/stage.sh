#!/usr/bin/env bash
# Execute from the extracted release directory on the Lighthouse host.
set -euo pipefail
cd "$(dirname "$0")"
name=${PWD##*/}
[[ $name =~ ^tgw-[0-9a-f]{12}$ && $PWD == "/srv/terra/gateways/$name" ]]
test ! -e .env
sha256sum --quiet --check files.sha256
db=/srv/terra/data/datasets/globe/v1/terrain
(cd "$db"; sha256sum --quiet --check -) < database.sha256
image=$(sudo -n docker inspect --format '{{.Config.Image}}' terra-terrain-globe-1)
[[ $image =~ ^terra/terrain-globe:[0-9A-Za-z._-]+$ ]]
origin=$(sudo -n sed -n 's/^TERRA_PUBLIC_ORIGIN=//p' /opt/terra/.env)
[[ $origin == http://49.233.185.96 ]]
install -d -m 0750 cache snapshot
# The database is mounted read-only. The indexer has no network and writes
# into this release only. A failure cannot alter the running release.
sudo -n docker run --rm --network none --cpus 1 --memory 600m --read-only \
  --cap-drop ALL --security-opt no-new-privileges --user "$(id -u):$(id -g)" \
  -v "$db:/db:ro" -v "$PWD/bin:/bin-terra:ro" -v "$PWD/snapshot:/out" \
  --entrypoint /bin-terra/terra_terrain_service "$image" --dataset-id globe \
  --terrain /db/global_srtm_tol2 --max-level 30 --export-index /out/globe --bootstrap-level 4
sha256sum snapshot/globe.* > snapshot.sha256
umask 077
{
  echo "TERRAIN_IMAGE=$image"
  echo "RUN_UID=$(id -u)"
  echo "RUN_GID=$(id -g)"
  echo "TERRA_ORIGIN=$origin"
  echo "GATEWAY_ALIAS=$name"
  echo "DB_REVISION=$(sha256sum database.sha256 | cut -d' ' -f1)"
} > .env
# Optional credentials are supplied only on the server.
if sudo -n test -f /opt/terra/gateway.env; then
  sudo -n awk '/^(BING_MAPS_KEY|TERRA_ESRI_TOKEN|TERRA_BING_AERIAL_GENERATION)=/ {print}' /opt/terra/gateway.env >> .env
fi
# Resolve Tianditu directly from the existing root-only host configuration.
# Do not copy it into the candidate's files or pass its value on the CLI.
compose=(sudo -n docker compose --project-name "$name" --env-file /opt/terra/.env --env-file .env -f compose.yaml)
"${compose[@]}" config --quiet
discard_candidate() {
  "${compose[@]}" down --timeout 8
}
trap discard_candidate EXIT
trap 'exit 130' INT TERM HUP
"${compose[@]}" up -d
host_address() {
  sudo -n docker inspect --format "{{(index .NetworkSettings.Networks \"$2\").IPAddress}}" "$("${compose[@]}" ps -q "$1")"
}
ip=$(host_address gateway terra_default)
terrain=$(host_address terrain "${name}_backend")
python3 -B - "$ip" "$terrain" <<'PY'
import http.client, ipaddress, sys, time
for address, endpoint in zip(sys.argv[1:], ('/healthz','/readyz')):
    assert ipaddress.ip_address(address).is_private
    for attempt in range(12):
        conn = http.client.HTTPConnection(address, 8080, timeout=2)
        try:
            conn.request('GET', endpoint, headers={'Connection':'close'})
            with conn.getresponse() as result:
                if result.status == 200 and result.read(8192):
                    break
        except OSError:
            pass
        finally:
            conn.close()
        time.sleep(.5)
    else:
        raise SystemExit(endpoint + ' failed to become ready')
PY
python3 -B verify.py "$ip" 8080 "$origin" candidate
python3 -B benchmark_terrain_service.py --host "$terrain" --port 8080 \
  --snapshot "$PWD/snapshot/globe.bootstrap.bin" --requests 268 > benchmark.json
cat benchmark.json
echo "$name" > candidate.ok
trap - EXIT INT TERM HUP
