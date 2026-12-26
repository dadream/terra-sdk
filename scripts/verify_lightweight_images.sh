#!/bin/bash
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
mountpoint -q "${ROOT_DIR}/viewer_verify_output"
python3 -c 'import os,sys; entries=os.scandir(sys.argv[1]); next(entries,None); entries.close()' "${ROOT_DIR}/viewer_verify_output"
OUTPUT_DIR=${LIGHTWEIGHT_IMAGE_OUTPUT_DIR:-${ROOT_DIR}/viewer_verify_output/lightweight_images_$(date +%Y%m%d_%H%M%S)}
BROWSER_BIN=${WEB_SDK_BROWSER_BIN:?Set WEB_SDK_BROWSER_BIN to a Chromium-compatible executable}
PORT=${LIGHTWEIGHT_IMAGE_TEST_PORT:-18768}
case "${OUTPUT_DIR}" in "${ROOT_DIR}/viewer_verify_output/"*) ;; *) exit 2 ;; esac
test ! -e "${OUTPUT_DIR}"
mkdir -p "${OUTPUT_DIR}/site"

node - "${ROOT_DIR}" "${OUTPUT_DIR}/site" <<'JS'
const fs = require('fs'), path = require('path')
const [root, output] = process.argv.slice(2)
const {browserBundle} = require(path.join(root, 'scripts/sdk_modules'))
fs.writeFileSync(path.join(output, 'sdk.js'), browserBundle(root, {
  pipeline: 'sdk/js/runtime/frame_pipeline.js', tasks: 'adapters/browser/task_runner.js',
  transport: 'adapters/browser/transport.js', browserImage: 'adapters/browser/image_decode.js',
  miniImage: 'adapters/miniprogram/image_decode.js'
}))
fs.copyFileSync(path.join(root, 'tests/web_sdk/lightweight_images_test.js'), path.join(output, 'test.js'))
fs.copyFileSync(path.join(root, 'testdata/datasets/ps_1k/reference/texture/00/0000/0000/0000/0000.jpg'), path.join(output, 'tile.jpg'))
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=', 'base64')
fs.writeFileSync(path.join(output, 'tile.png'), png)
png[41] ^= 255
fs.writeFileSync(path.join(output, 'corrupt.png'), png)
// Valid bounded JPEG metadata, but no quantization tables or decodable pixels.
fs.writeFileSync(path.join(output, 'invalid.jpg'), Buffer.from([
  255,216,255,192,0,17,8,0,1,0,1,3,1,17,0,2,17,0,3,17,0,
  255,218,0,12,3,1,0,2,0,3,0,0,63,0,1,2,3,255,217
]))
fs.writeFileSync(path.join(output, 'index.html'), '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><title>Bounded image pipeline</title><pre id="report"></pre><script src="sdk.js"></script><script src="test.js"></script>')
JS

SERVER_PID=
cleanup() {
  if [ -n "${SERVER_PID}" ]; then
    kill "${SERVER_PID}" 2>/dev/null || true
    wait "${SERVER_PID}" 2>/dev/null || true
    if kill -0 "${SERVER_PID}" 2>/dev/null; then
      echo "Image fixture server cleanup failed: ${SERVER_PID}" >&2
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
args=()
if [ "${LIGHTWEIGHT_IMAGE_HEADED:-0}" = 1 ]; then args+=(--headed 1); fi
set +e
python3 -B "${ROOT_DIR}/scripts/run_fixture_chromium.py" "${OUTPUT_DIR}" "${BROWSER_BIN}" \
  --url "http://127.0.0.1:${PORT}/" --local-fixture 1 "${args[@]}" \
  --dom-output "${OUTPUT_DIR}/result.html" --log-output "${OUTPUT_DIR}/browser.log" --timeout 90
RUNNER_STATUS=$?
set -e
cleanup
SERVER_PID=
python3 - "${OUTPUT_DIR}" "${RUNNER_STATUS}" <<'PY'
from pathlib import Path
import html, json, re, sys
output = Path(sys.argv[1])
document = (output / 'result.html').read_text()
report = json.loads(html.unescape(re.search(r'<pre id="report">(.*?)</pre>', document, re.S).group(1)))
assert not Path((output / 'profile-path.txt').read_text()).exists()
report['processCleanup'] = {'browserStopped': True, 'profileRemoved': True, 'fixtureServerStopped': True}
report['runnerExitCode'] = int(sys.argv[2])
(output / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
assert report['status'] == 'passed' and report['cleanup'] and report['runnerExitCode'] == 0, 'Image gate failed: ' + str(output / 'report.json')
print('Real image pipeline: PNG/JPEG native decode, GL1/2 exact pixels, corrupt-image disposal and zero owned resources passed')
PY
