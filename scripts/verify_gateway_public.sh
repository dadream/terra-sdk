#!/bin/bash
# One fixed, bounded browser test on the deployed HTTP IP. Keep SSH outside
# the private mount namespace. Never retrieve edge access logs locally.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $# == 3 && $1 == --live-49 && $2 =~ ^tgw-[a-f0-9]{12}$ ]]
case "$3" in blue-marble|tianditu-img-c|tianditu-img-w|bing-aerial|esri-world-imagery|none) ;; *) exit 2 ;; esac
[[ $(ssh -G cloud-bj 2>/dev/null | awk '$1=="hostname" {print $2}') == 49.233.185.96 ]]
remote=(ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10 cloud-bj)
project=$2
marker=TerraGatewayCheck-$(python3 -c 'import secrets; print(secrets.token_hex(8))')
inspect="sudo -n docker inspect -f '{{.State.Running}} {{.Id}} {{.RestartCount}}' terra-edge-1 $project-gateway-1 $project-terrain-1"
# shellcheck disable=SC2016
before=$("${remote[@]}" "set -eu; test -f /srv/terra/gateways/$project/active.ok; test ! -f /srv/terra/gateways/$project/rollback/restored.ok; sudo -n grep -qx 'TERRA_SITE_DIR=/srv/terra/gateways/$project/site' /opt/terra/.env; $inspect")
test "$(grep -c '^true ' <<< "$before")" = 3
finish() {
    local rc=$?
    trap - EXIT
    trap '' TERM INT HUP
    # Distinguish this run's requests from those of real visitors.
    local counts current
    counts=$("${remote[@]}" "bash -se -- '$marker'" <<'CONTROL'
set -euo pipefail
count() {
    sudo -n docker logs --since 5m terra-edge-1 2>&1 | awk -v token="$1" 'index($0,token){n++} END {print n+0}'
}
count "$1"
sleep 3
count "$1"
CONTROL
)
    current=$("${remote[@]}" "$inspect")
    [[ "$before" == "$current" && $(head -n1 <<< "$counts") -ge 1 &&
       $(head -n1 <<< "$counts") == "$(tail -n1 <<< "$counts")" ]]
    echo "Edge logs show $(head -n1 <<< "$counts") test requests, 3 quiet seconds and unchanged service instances."
    exit "$rc"
}
trap finish EXIT
trap 'exit 130' INT TERM HUP
scripts/with_public_output.sh python3 -B - "$project" "$marker" "$3" <<'PY'
import json, os, signal, sys, tempfile
from pathlib import Path
sys.path.insert(0, 'scripts')
from verify_gateway_demo import OUTPUT, run, stopped

def interrupt(*args):
    raise KeyboardInterrupt()

signal.signal(signal.SIGTERM, interrupt)
signal.signal(signal.SIGHUP, interrupt)
name, marker, source = sys.argv[1:]
path = Path(tempfile.mkdtemp(prefix='gateway-public-', dir=OUTPUT))
print(path, flush=True)
config = dict(lighthouse=marker, source=source, execution='worker', steps=['initial'],
              transport='auto' if source == 'none' else 'batch', bootstrap='required', cache='default', limit=600, seconds=60)
report = dict(project=name, config=config, browserPassed=False)
try:
    run(config, path, os.getenv('WEB_SDK_BROWSER_BIN', str(OUTPUT/'host_vulkan_chrome.sh')), report)
finally:
    try:
        driver = report['driver'] = json.loads((path/'driver.json').read_text())
        report['browserStopped'] = stopped(driver['browserPid'])
        report['browserPassed'] = bool(driver['passed'] and report['browserStopped'] and
                                       report['profileRemoved'] and report['runnerExit'] == 0)
    finally:
        (path/'summary.json').write_text(json.dumps(report, indent=2) + '\n')
if not report['browserPassed']:
    raise SystemExit(report['driver'].get('failure','Public browser validation failed'))
step = report['driver']['steps'][0]
print(json.dumps(dict(source=source, readyMs=step['readyMs'], network=step['network'])))
PY
