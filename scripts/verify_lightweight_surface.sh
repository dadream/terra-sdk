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
if [ "${LIGHTWEIGHT_NAVIGATION:-0}" = 1 ]; then CASE_NAME=navigation; fi
if [ "${LIGHTWEIGHT_PUBLIC_VIEWER:-0}" = 1 ]; then CASE_NAME=viewer; fi
if [ "${LIGHTWEIGHT_PUBLIC_MERCATOR:-0}" = 1 ]; then CASE_NAME=mercator; fi
if [ -n "${LIGHTWEIGHT_FULL_REPLAY:-}" ]; then CASE_NAME=full_navigation; fi
if [ -n "${LIGHTWEIGHT_FROZEN_NAVIGATION:-}" ]; then CASE_NAME=b2; fi
OUTPUT_DIR=${LIGHTWEIGHT_OUTPUT_DIR:-${ROOT_DIR}/viewer_verify_output/lightweight_${CASE_NAME}_$(date +%Y%m%d_%H%M%S)}
BROWSER_BIN=${WEB_SDK_BROWSER_BIN:?Set WEB_SDK_BROWSER_BIN to a Chromium-compatible executable}
PORT=${LIGHTWEIGHT_TEST_PORT:-18768}
case "${OUTPUT_DIR}" in "${ROOT_DIR}/viewer_verify_output/"*) ;; *) exit 2 ;; esac
test ! -e "${OUTPUT_DIR}"
mkdir -p "${OUTPUT_DIR}/site"

node - "${ROOT_DIR}" "${OUTPUT_DIR}/site" "${TERRAIN_INPUTS}" "${CASE_NAME}" <<'JS'
const fs = require('fs'), path = require('path')
const [root, output, inputs, caseName] = process.argv.slice(2)
const {browserBundle} = require(path.join(root, 'scripts/reference_sdk_modules'))
const entries = {
  lightweightSurface: 'adapters/webgl/lightweight_surface.js',
  closedCutPool: 'sdk/js/terrain/closed_cut_pool.js'
}
if (caseName === 'surface') entries.renderHAL = 'adapters/webgl/render_hal.js'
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
if (['frame_pipeline', 'core_worker', 'navigation', 'viewer', 'mercator', 'full_navigation'].includes(caseName)) {
  Object.assign(entries, {pipeline: 'sdk/js/runtime/frame_pipeline.js', renderHAL: 'adapters/webgl/render_hal.js',
    tasks: 'adapters/browser/task_runner.js', transport: 'adapters/browser/transport.js',
    browserImage: 'adapters/browser/image_decode.js', miniImage: 'adapters/miniprogram/image_decode.js'})
  fs.copyFileSync(path.join(root, 'testdata/datasets/ps_1k/reference/texture/00/0000/0000/0000/0000.jpg'), path.join(output, 'tile.jpg'))
  fs.writeFileSync(path.join(output, 'invalid.jpg'), Buffer.from([
    255,216,255,192,0,17,8,0,1,0,1,3,1,17,0,2,17,0,3,17,0,
    255,218,0,12,3,1,0,2,0,3,0,0,63,0,1,2,3,255,217]))
}
if (['core_worker','navigation','viewer','mercator','full_navigation'].includes(caseName)) {
  Object.assign(entries, {core: 'adapters/wasm/lightweight/core_facade.js', workerCore: 'adapters/wasm/lightweight/core_worker_facade.js',
    batchWasm: 'adapters/wasm/lightweight/terra_abi.js', layoutAssets: 'sdk/js/terrain/layout_assets.js',
    depth: 'sdk/js/camera/depth_encoding.js', scene: 'sdk/js/terrain/terrain_scene.js'})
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
if (caseName === 'full_navigation') {
  const {Records, digest} = require(path.join(root,'tests/benchmarks/headless_scheduling/records'))
  const pack = new Records(root,output,{heightScale:.015625},{records:path.join(root,'testdata/miniprogram/lightweight_terrain/records.json')})
  const missing = [], fixture = fs.readFileSync(path.join(root,'testdata/miniprogram/navigation_terrain/terrain-records.bin'))
  for (const row of pack.records.values()) {
    const name = 'records/'+row.key.join('_')+'.bin'
    if (row.status===404) {missing.push('/'+name);continue}
    const bytes = row.origin==='fixture'?fixture.subarray(row.offset,row.offset+row.bytes):fs.readFileSync(row.file)
    if (digest(bytes)!==row.sha256) throw Error('Offline record digest mismatch')
    fs.writeFileSync(path.join(output,name),bytes)
  }
  fs.writeFileSync(path.join(output,'missing.json'),JSON.stringify(missing))
  fs.copyFileSync(process.env.LIGHTWEIGHT_FULL_REPLAY,path.join(output,'expected.json'))
}
if (caseName === 'viewer' || caseName === 'mercator' || caseName === 'b2') {
  const releaseSource = caseName === 'b2' && process.env.LIGHTWEIGHT_B2_RELEASE_SOURCE
    ? path.resolve(process.env.LIGHTWEIGHT_B2_RELEASE_SOURCE) : root
  const {verifyRelease} = require(path.join(releaseSource,'scripts/stage_lightweight_sdk'))
  const release = process.env.LIGHTWEIGHT_TEST_RELEASE || path.join(root,'viewer_verify_output/lightweight_batch/verified-release')
  const releaseManifest = verifyRelease(release)
  const planarFixture = path.join(root,'testdata/miniprogram/golden')
  for (const record of ['planar_root_record.bin','planar_root_detail_record.bin'])
    fs.copyFileSync(path.join(planarFixture,record),path.join(output,record))
  const read = name => fs.readFileSync(path.join(release,name),'utf8')
  fs.copyFileSync(path.join(release,'web/terra_sdk.wasm'),path.join(output,'terra_batch.wasm'))
  fs.writeFileSync(path.join(output,'candidate.json'),JSON.stringify({id:releaseManifest.id,abi:releaseManifest.abi,protocol:releaseManifest.protocol}))
  const source = JSON.parse(fs.readFileSync(path.join(root,'testdata/miniprogram/lightweight_terrain/records.json'))).manifest
  // This lifecycle case uses an explicitly root-only fixture. The separate
  // frozen multi-LOD gate verifies complete 324/400/986-fragment selections.
  source.levels = {minimum:0,maximum:0}
  source.endpoints = {root:'/records/1_{i}_{j}_{k}.bin',detail:'/records/2_{i}_{j}_{k}.bin'}
  fs.writeFileSync(path.join(output,'manifest.json'),JSON.stringify(source))
  fs.copyFileSync(path.join(release,'web/terra_worker.js'),path.join(output,'public-worker.js'))
  const miniCode = read('miniprogram/terra_modules.js'), miniEntry = read('miniprogram/adapters/miniprogram/lightweight_viewer.js')
  const wx = '\n;(function(){const load=(function(module){'+miniCode+';return module.exports})({});'+
    'window.TerraWebSdk.miniViewer=(function(require,module){'+miniEntry+
    ';return module.exports})(()=>load,{});})()\n'
  let helpers = ''
  if (caseName === 'mercator') {
    const projection = browserBundle(root, {projection:'sdk/js/imagery/mercator_projection.js'})
    helpers = '\n;(()=>{const sdk=self.TerraWebSdk;' + projection +
      ';self.mercatorProjection=self.TerraWebSdk.projection;self.TerraWebSdk=sdk})()\n'
  }
  fs.writeFileSync(path.join(output,'sdk.js'),read('web/terra_browser_bundle.js')+wx+helpers)
} else fs.writeFileSync(path.join(output, 'sdk.js'), browserBundle(root, entries))
let fixtureScripts = '', driverRoot = root
if (caseName === 'surface') {
  // Retain the independent reference, childBindings and closed-cut helpers.
  // Exercise the shader and HAL from the actual minified candidate. The
  // additional assignments exist only in the test directory.
  driverRoot = path.resolve(process.env.LIGHTWEIGHT_PIXEL_RELEASE_SOURCE || root)
  const {browser, verifyRelease} = require(path.join(driverRoot,'scripts/stage_lightweight_sdk'))
  const {moduleGraph} = require(path.join(driverRoot,'scripts/sdk_modules'))
  const release = fs.realpathSync(process.env.LIGHTWEIGHT_TEST_RELEASE ||
    path.join(root,'viewer_verify_output/lightweight_batch/verified-release'))
  const {id, abi, protocol} = verifyRelease(release)
  const ids = [...moduleGraph(driverRoot,browser).keys()].sort((a,b)=>a.localeCompare(b))
  const surface = ids.indexOf(entries.lightweightSurface), hal = ids.indexOf(entries.renderHAL)
  const bundle = fs.readFileSync(path.join(release,'web/terra_browser_bundle.js'),'utf8')
  const marker = 'global.TerraWebSdk={'
  if (surface < 0 || hal < 0 || bundle.split(marker).length !== 2) throw Error('Missing packaged pixel modules')
  const hook = 'global.TerraWebSdk.lightweightSurface.createSurfaceProgram=r(' + surface +
    ').createSurfaceProgram;global.TerraWebSdk.renderHAL=r(' + hal + ');global.packagedSdk={'
  fs.writeFileSync(path.join(output,'pixel-sdk.js'), bundle.replace(marker, hook))
  fs.writeFileSync(path.join(output,'candidate.json'), JSON.stringify({id, abi, protocol}))
  fixtureScripts = '<script src="pixel-sdk.js"></script>'
}
if (caseName === 'b2') {
  const crypto = require('crypto'), frozen = path.resolve(process.env.LIGHTWEIGHT_FROZEN_NAVIGATION)
  const inputs = JSON.parse(fs.readFileSync(path.join(frozen,'inputs.json')))
  for (const name of ['case.json','terrain.json','terrain.bin','terrain.js','acceptance.js','tile.png']) {
    const bytes = fs.readFileSync(path.join(frozen,'site',name))
    if (crypto.createHash('sha256').update(bytes).digest('hex')!==inputs.assets[name].sha256)
      throw Error('Frozen B1 input digest mismatch: '+name)
    fs.writeFileSync(path.join(output,name),bytes)
  }
  if (process.env.LIGHTWEIGHT_B2_ACQUIRE === '1') {
    const file=path.join(output,'case.json'), test=JSON.parse(fs.readFileSync(file))
    test.options.terrainUpstream='http://49.233.185.96'
    fs.writeFileSync(file,JSON.stringify(test))
  } else if (process.env.LIGHTWEIGHT_B2_RECORDS) {
    const {Records,digest}=require(path.join(root,'tests/benchmarks/headless_scheduling/records'))
    const pack=new Records(root,output,{heightScale:.015625},{records:process.env.LIGHTWEIGHT_B2_RECORDS})
    const table=JSON.parse(fs.readFileSync(path.join(output,'terrain.json')))
    const payload=[fs.readFileSync(path.join(output,'terrain.bin'))], keys=new Set(table.records.map(row=>row.key.join('/')))
    const identity=table.sha256
    for (const [key,row] of pack.records) if (!keys.has(key)) {
      const data=row.status===404?Buffer.from('{"error":{"code":"patch_not_found"}}'):
        fs.readFileSync(row.file).subarray(row.offset,row.offset+row.bytes)
      if (row.status===200 && digest(data)!==row.sha256) throw Error('Supplemental record bytes differ: '+key)
      table.records.push({key:row.key,status:row.status,offset:table.bytes,bytes:data.length,sha256:digest(data)})
      payload.push(data);table.bytes+=data.length
    }
    table.count=table.records.length
    const binary=Buffer.concat(payload)
    table.sha256=digest(binary);table.originalSha256=identity
    fs.writeFileSync(path.join(output,'terrain.bin'),binary);fs.writeFileSync(path.join(output,'terrain.json'),JSON.stringify(table))
  }
  const terrainOnly = process.env.LIGHTWEIGHT_B2_TERRAIN_ONLY === '1'
  if (process.env.LIGHTWEIGHT_B2_OBSERVE_MS || terrainOnly) {
    const file = path.join(output,'case.json')
    const test = JSON.parse(fs.readFileSync(file))
    const windowMs = Number(process.env.LIGHTWEIGHT_B2_OBSERVE_MS || test.config.acceptanceMs)
    if (!Number.isSafeInteger(windowMs) || windowMs < 1500 + test.config.stableMs + 100 ||
        windowMs > test.config.acceptanceMs) throw Error('Invalid B2 observation window')
    test.options.b2ObservationMs = windowMs
    test.options.b2TerrainOnly = terrainOnly
    fs.writeFileSync(file,JSON.stringify(test))
  }
  fixtureScripts='<script src="terrain.js"></script><script src="acceptance.js"></script>'
  if (process.env.LIGHTWEIGHT_B2_TILE_AUDIT === '1') {
    fs.copyFileSync(path.join(root,'tests/benchmarks/web_performance/coverage.js'),path.join(output,'coverage.js'))
    const code=browserBundle(root,{metric:'sdk/js/terrain/imagery_error.js',scene:'sdk/js/terrain/terrain_scene.js'})
    fs.writeFileSync(path.join(output,'audit.js'), '(()=>{const sdk=self.TerraWebSdk;'+code+
      ';self.tileAudit=self.TerraWebSdk;self.TerraWebSdk=sdk})()')
    fixtureScripts+='<script src="coverage.js"></script><script src="audit.js"></script>'
  }
}
fs.copyFileSync(path.join(driverRoot, 'tests/web_sdk/lightweight_' + caseName + '_test.js'), path.join(output, 'test.js'))
fs.writeFileSync(path.join(output, 'index.html'), '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><title>Lightweight surface evidence</title><pre id="report"></pre><script src="sdk.js"></script>' + fixtureScripts + '<script src="test.js"></script>')
JS

DRIVER_ARGS=()
if [ "${CASE_NAME}" = surface ] && [ "${LIGHTWEIGHT_SURFACE_HEADED:-0}" = 1 ]; then
  DRIVER_ARGS=(--headed 1 --gpu-info-output "${OUTPUT_DIR}/gpu.json")
fi
TARGET_URL="http://127.0.0.1:${PORT}/"
if [ "${CASE_NAME}" = full_navigation ] && [ "${LIGHTWEIGHT_FULL_NAVIGATION_STALL:-0}" = 1 ]; then
  TARGET_URL+="?handoff=delayed"
fi
if [ "${CASE_NAME}" = mercator ] && [ "${LIGHTWEIGHT_MERCATOR_DISTANCE:-0}" = 1 ]; then TARGET_URL+="?distance=1"; fi
TRACE_B2=0
if [ "${CASE_NAME}" = viewer ]; then
  python3 -B "${ROOT_DIR}/tests/benchmarks/lightweight/mercator_fixture.py" "${OUTPUT_DIR}/site/reprojected"
  DRIVER_ARGS=(--input-driver "${ROOT_DIR}/tests/web_sdk/lightweight_viewer_input.js")
fi
if [ "${CASE_NAME}" = b2 ] && [ "${LIGHTWEIGHT_B2_RENDERER_TRACE:-0}" = 1 ]; then TRACE_B2=1; fi
if [ "${CASE_NAME}" = b2 ] && { [ "${LIGHTWEIGHT_B2_HEADED:-0}" = 1 ] || [ "${TRACE_B2}" = 1 ]; }; then
  DRIVER_ARGS=(--headed 1 --gpu-info-output "${OUTPUT_DIR}/gpu.json")
  exec {B2_HARDWARE_LOCK}>>"${ROOT_DIR}/viewer_verify_output/.web-performance.lock"
  flock "${B2_HARDWARE_LOCK}"
fi
if [ "${TRACE_B2}" = 1 ]; then
  TARGET_URL+='?trace=1'
  if [ "${LIGHTWEIGHT_B2_COLD_TRACE:-0}" = 1 ]; then TARGET_URL+='&coldTrace=1'; fi
  DRIVER_ARGS+=(--input-driver "${ROOT_DIR}/tests/web_sdk/lightweight_b2_trace_driver.js")
fi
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
SERVER=(python3 -m http.server "${PORT}" --bind 127.0.0.1 --directory "${OUTPUT_DIR}/site")
if [ "${CASE_NAME}" = full_navigation ]; then SERVER=(python3 -B "${ROOT_DIR}/tests/benchmarks/lightweight/fixture_server.py" "${PORT}" "${OUTPUT_DIR}/site"); fi
if [ "${CASE_NAME}" = b2 ] && [ "${LIGHTWEIGHT_B2_ACQUIRE:-0}" = 1 ]; then
  SERVER=(node "${ROOT_DIR}/tests/benchmarks/navigation/capture_server.js" "${OUTPUT_DIR}" "${PORT}")
elif [ "${CASE_NAME}" = b2 ]; then
  SERVER=(python3 -B "${ROOT_DIR}/tests/benchmarks/lightweight/fixture_server.py" "${PORT}" "${OUTPUT_DIR}/site" --b2)
fi
"${SERVER[@]}" >"${OUTPUT_DIR}/server.log" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 50); do
  kill -0 "${SERVER_PID}"
  if curl --silent --fail "http://127.0.0.1:${PORT}/" >/dev/null; then break; fi
  sleep .1
done
set +e
TERRA_PERFORMANCE_OUTPUT="${OUTPUT_DIR}" python3 -B "${ROOT_DIR}/scripts/run_fixture_chromium.py" "${OUTPUT_DIR}" "${BROWSER_BIN}" \
  --url "${TARGET_URL}" --local-fixture 1 "${DRIVER_ARGS[@]}" --dom-output "${OUTPUT_DIR}/result.html" \
  --log-output "${OUTPUT_DIR}/browser.log" --timeout "${LIGHTWEIGHT_TEST_TIMEOUT:-90}"
RUNNER_STATUS=$?
set -e
cleanup
SERVER_PID=
python3 -B - "${OUTPUT_DIR}" "${RUNNER_STATUS}" "${ROOT_DIR}" "${TRACE_B2}" <<'PY'
from pathlib import Path
import base64, html, json, re, sys
output = Path(sys.argv[1])
document = (output / 'result.html').read_text()
report = json.loads(html.unescape(re.search(r'<pre id="report">(.*?)</pre>', document, re.S).group(1)))
profile = Path((output / 'profile-path.txt').read_text())
assert not profile.exists()
report['browserProfileStorage'] = 'tmpfs' if profile.parent == Path('/dev/shm') else 'test-volume'
report['processCleanup'] = {'browserStopped': True, 'profileRemoved': True, 'fixtureServerStopped': True}
report['runnerExitCode'] = int(sys.argv[2])
if report.get('schema') == 'terra.lightweight-surface.v1':
    import hashlib
    site = output / 'site'
    report['release'] = json.loads((site / 'candidate.json').read_text())
    report['pixelInputs'] = {name: hashlib.sha256((site / name).read_bytes()).hexdigest()
                             for name in ('sdk.js', 'pixel-sdk.js', 'test.js', 'index.html')}
for name, encoded in report.pop('images', {}).items():
    assert name in ('candidate', 'reference') and encoded.startswith('data:image/png;base64,')
    (output / (name + '.png')).write_bytes(base64.b64decode(encoded.split(',', 1)[1]))
gpu_file = output / 'gpu.json'
if 'postFlightLimitMs' in report:
    report['rendererFrameBudgetStatus'] = 'unverified'
    report['allocationProfile'] = (output / 'renderer.heapprofile').is_file()
if gpu_file.is_file() and 'postFlightLimitMs' in report:
    gpu = json.loads(gpu_file.read_text())
    report['hardware'] = all(gpu['featureStatus'].get(name) == 'enabled' for name in ('gpu_compositing', 'webgl')) and all(
        case.get('renderer') and not re.search(r'llvmpipe|swiftshader|software|softpipe', case['renderer'], re.I)
        for case in report['cases']
    ) and len(report['cases']) == 2
if sys.argv[4] == '1':
    try:
        sys.path.insert(0, str(Path(sys.argv[3]) / 'tests/benchmarks/web_performance'))
        from renderer_frames import summarize_b2
        if not report.get('rendererTraceRequested'):
            raise ValueError('The B2 page did not enable renderer tracing')
        report['rendererFrameBudget'] = summarize_b2(output, report['cases'])
        trace_passed = all(case['accepted'] for case in report['rendererFrameBudget'].values())
        report['rendererFrameBudgetStatus'] = 'passed' if trace_passed else 'failed'
        if not trace_passed:
            report['status'] = 'failed'
    except (OSError, ValueError, KeyError) as error:
        report['rendererTraceError'] = str(error)
        report['status'] = 'failed'
(output / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
assert report['status'] == 'passed' and report['cleanup'] and report['runnerExitCode'] == 0 and report.get('hardware', True), 'GL gate failed: ' + str(output / 'report.json')
print('Real WebGL1/2 lightweight surface:', len(report['cases']), 'cases passed; browser/profile cleanup verified')
PY
