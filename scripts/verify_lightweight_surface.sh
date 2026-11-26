#!/bin/bash
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
mountpoint -q "${ROOT_DIR}/viewer_verify_output"
python3 -c 'import os,sys; entries=os.scandir(sys.argv[1]); next(entries,None); entries.close()' "${ROOT_DIR}/viewer_verify_output"
TERRAIN_INPUTS=${LIGHTWEIGHT_TERRAIN_INPUTS:-}
CASE_NAME=surface
if [ -n "${TERRAIN_INPUTS}" ]; then CASE_NAME=terrain; fi
if [ "${LIGHTWEIGHT_FRAME_PIPELINE:-0}" = 1 ]; then
  test -n "${TERRAIN_INPUTS}"
  CASE_NAME=frame_pipeline
fi
if [ "${LIGHTWEIGHT_CORE_WORKER:-0}" = 1 ]; then CASE_NAME=core_worker; fi
OUTPUT_DIR=${LIGHTWEIGHT_OUTPUT_DIR:-${ROOT_DIR}/viewer_verify_output/lightweight_${CASE_NAME}_$(date +%Y%m%d_%H%M%S)}
BROWSER_BIN=${WEB_SDK_BROWSER_BIN:?Set WEB_SDK_BROWSER_BIN to a Chromium-compatible executable}
PORT=${LIGHTWEIGHT_TEST_PORT:-18768}
case "${OUTPUT_DIR}" in "${ROOT_DIR}/viewer_verify_output/"*) ;; *) exit 2 ;; esac
test ! -e "${OUTPUT_DIR}"
mkdir -p "${OUTPUT_DIR}/site" "${OUTPUT_DIR}/profile"

node - "${ROOT_DIR}" "${OUTPUT_DIR}/site" "${TERRAIN_INPUTS}" "${CASE_NAME}" <<'JS'
const fs = require('fs'), path = require('path')
const [root, output, inputs, caseName] = process.argv.slice(2)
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
if (caseName === 'frame_pipeline' || caseName === 'core_worker') {
  Object.assign(entries, {pipeline: 'sdk/js/runtime/frame_pipeline.js', renderHAL: 'adapters/webgl/render_hal.js',
    tasks: 'adapters/browser/task_runner.js', transport: 'adapters/browser/transport.js',
    browserImage: 'adapters/browser/image_decode.js', miniImage: 'adapters/miniprogram/image_decode.js'})
  fs.copyFileSync(path.join(root, 'testdata/datasets/ps_1k/reference/texture/00/0000/0000/0000/0000.jpg'), path.join(output, 'tile.jpg'))
  fs.writeFileSync(path.join(output, 'invalid.jpg'), Buffer.from([
    255,216,255,192,0,17,8,0,1,0,1,3,1,17,0,2,17,0,3,17,0,
    255,218,0,12,3,1,0,2,0,3,0,0,63,0,1,2,3,255,217]))
}
if (caseName === 'core_worker') {
  Object.assign(entries, {core: 'adapters/wasm/lightweight/core_facade.js', workerCore: 'adapters/wasm/lightweight/core_worker_facade.js',
    batchWasm: 'adapters/wasm/lightweight/terra_abi.js', quadrantMesh: 'sdk/js/terrain/quadrant_mesh.js',
    depth: 'sdk/js/camera/depth_encoding.js'})
  const wasm = path.join(root, 'viewer_verify_output/lightweight_batch/build/terra_batch.wasm')
  fs.copyFileSync(wasm, path.join(output, 'terra_batch.wasm'))
  const fixture = path.join(root, 'testdata/miniprogram/navigation_terrain')
  const catalogue = JSON.parse(fs.readFileSync(path.join(fixture, 'terrain-records.json')))
  const binary = fs.readFileSync(path.join(fixture, 'terrain-records.bin'))
  fs.mkdirSync(path.join(output, 'records'))
  for (const row of catalogue.records) if (row.key[0] === 1 && row.status === 200)
    fs.writeFileSync(path.join(output, 'records', row.key.join('_') + '.bin'), binary.subarray(row.offset, row.offset + row.bytes))
  fs.writeFileSync(path.join(output, 'worker.js'), browserBundle(root, {
    wasm: 'adapters/wasm/lightweight/terra_abi.js', bootstrap: 'adapters/wasm/lightweight/core_worker_bootstrap.js'
  }) + '\nself.TerraWebSdk.bootstrap.installTerrainCoreWorker(self, {createCore: async () => {\n' +
    'const bytes = await (await fetch("terra_batch.wasm")).arrayBuffer();\n' +
    'return self.TerraWebSdk.wasm.instantiate(bytes, {radius: 6378000, heightScale: .015625});\n}});\n')
}
fs.writeFileSync(path.join(output, 'sdk.js'), browserBundle(root, entries))
fs.copyFileSync(path.join(root, 'tests/web_sdk/lightweight_' + caseName + '_test.js'), path.join(output, 'test.js'))
fs.writeFileSync(path.join(output, 'index.html'), '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><title>Lightweight surface evidence</title><pre id="report"></pre><script src="sdk.js"></script><script src="test.js"></script>')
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
  --dom-output "${OUTPUT_DIR}/result.html" --log-output "${OUTPUT_DIR}/browser.log" --timeout "${LIGHTWEIGHT_TEST_TIMEOUT:-90}"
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
