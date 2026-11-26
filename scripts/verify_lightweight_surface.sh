#!/bin/bash
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
mountpoint -q "${ROOT_DIR}/viewer_verify_output"
python3 -c 'import os,sys; entries=os.scandir(sys.argv[1]); next(entries,None); entries.close()' "${ROOT_DIR}/viewer_verify_output"
TERRAIN_INPUTS=${LIGHTWEIGHT_TERRAIN_INPUTS:-}
CASE_NAME=surface
if [ -n "${TERRAIN_INPUTS}" ]; then CASE_NAME=terrain; fi
OUTPUT_DIR=${LIGHTWEIGHT_OUTPUT_DIR:-${ROOT_DIR}/viewer_verify_output/lightweight_${CASE_NAME}_$(date +%Y%m%d_%H%M%S)}
BROWSER_BIN=${WEB_SDK_BROWSER_BIN:?Set WEB_SDK_BROWSER_BIN to a Chromium-compatible executable}
PORT=${LIGHTWEIGHT_TEST_PORT:-18768}
case "${OUTPUT_DIR}" in "${ROOT_DIR}/viewer_verify_output/"*) ;; *) exit 2 ;; esac
test ! -e "${OUTPUT_DIR}"
mkdir -p "${OUTPUT_DIR}/site" "${OUTPUT_DIR}/profile"

node - "${ROOT_DIR}" "${OUTPUT_DIR}/site" "${TERRAIN_INPUTS}" <<'JS'
const fs = require('fs'), path = require('path')
const [root, output, inputs] = process.argv.slice(2)
const {browserBundle} = require(path.join(root, 'scripts/sdk_modules'))
const entries = {
  lightweightSurface: 'adapters/webgl/lightweight_surface.js',
  closedCutPool: 'sdk/js/terrain/closed_cut_pool.js'
}
if (inputs) {
  entries.depth = 'sdk/js/camera/depth_encoding.js'
  entries.surface = 'sdk/js/terrain/terra_surface_plan.js'
  entries.quadrantMesh = 'sdk/js/terrain/quadrant_mesh.js'
  const source = path.resolve(inputs)
  if (!source.startsWith(path.join(root, 'viewer_verify_output') + path.sep)) throw Error('Inputs must be in the test mount')
  fs.mkdirSync(path.join(output, 'inputs'))
  for (const name of ['inputs.json', 'geometry.bin'])
    fs.copyFileSync(path.join(source, name), path.join(output, 'inputs', name))
}
fs.writeFileSync(path.join(output, 'sdk.js'), browserBundle(root, entries))
fs.copyFileSync(path.join(root, 'tests/web_sdk/lightweight_' + (inputs ? 'terrain' : 'surface') + '_test.js'), path.join(output, 'test.js'))
fs.writeFileSync(path.join(output, 'index.html'), '<!doctype html><meta charset="utf-8"><title>Lightweight surface evidence</title><pre id="report"></pre><script src="sdk.js"></script><script src="test.js"></script>')
JS

SERVER_PID=
cleanup() {
  if [ -n "${SERVER_PID}" ]; then
    kill "${SERVER_PID}" 2>/dev/null || true
    wait "${SERVER_PID}" 2>/dev/null || true
    if kill -0 "${SERVER_PID}" 2>/dev/null; then
      echo "Fixture server cleanup failed: ${SERVER_PID}" >&2
      return 1
    fi
  fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM
python3 -m http.server "${PORT}" --bind 127.0.0.1 --directory "${OUTPUT_DIR}/site" >"${OUTPUT_DIR}/server.log" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 50); do
  kill -0 "${SERVER_PID}"
  if curl --silent --fail "http://127.0.0.1:${PORT}/" >/dev/null; then break; fi
  sleep .1
done
set +e
node "${ROOT_DIR}/scripts/run_chromium_evidence.js" --browser "${BROWSER_BIN}" \
  --profile "${OUTPUT_DIR}/profile" --url "http://127.0.0.1:${PORT}/" --local-fixture 1 \
  --dom-output "${OUTPUT_DIR}/result.html" --log-output "${OUTPUT_DIR}/browser.log" --timeout 90
RUNNER_STATUS=$?
set -e
cleanup
SERVER_PID=
python3 - "${OUTPUT_DIR}" "${RUNNER_STATUS}" <<'PY'
from pathlib import Path
import base64, html, json, re, sys
output = Path(sys.argv[1])
document = (output / 'result.html').read_text()
report = json.loads(html.unescape(re.search(r'<pre id="report">(.*?)</pre>', document, re.S).group(1)))
assert not (output / 'profile').exists()
report['processCleanup'] = {'browserStopped': True, 'profileRemoved': True, 'fixtureServerStopped': True}
report['runnerExitCode'] = int(sys.argv[2])
for name, encoded in report.pop('images', {}).items():
    assert name in ('candidate', 'reference') and encoded.startswith('data:image/png;base64,')
    (output / (name + '.png')).write_bytes(base64.b64decode(encoded.split(',', 1)[1]))
(output / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
assert report['status'] == 'passed' and report['cleanup'] and report['runnerExitCode'] == 0, 'GL gate failed: ' + str(output / 'report.json')
print('Real WebGL1/2 lightweight surface:', len(report['cases']), 'cases passed; browser/profile cleanup verified')
PY
