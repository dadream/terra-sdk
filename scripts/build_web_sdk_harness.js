const fs = require('fs')
const path = require('path')

function requireArgument(index, label) {
  const value = process.argv[index]
  if (!value) {
    throw new Error(`Missing ${label}`)
  }
  return path.resolve(value)
}

const root = requireArgument(2, 'repository root')
const output = requireArgument(3, 'site output directory')
const generated = path.join(output, 'generated')
const fixtures = path.join(output, 'fixtures')

function removeTree(target) {
  if (!fs.existsSync(target)) {
    return
  }
  fs.readdirSync(target).forEach((entry) => {
    const item = path.join(target, entry)
    if (fs.lstatSync(item).isDirectory()) {
      removeTree(item)
    } else {
      fs.unlinkSync(item)
    }
  })
  fs.rmdirSync(target)
}

removeTree(output)
fs.mkdirSync(generated, { recursive: true })
fs.mkdirSync(fixtures, { recursive: true })

const bundle = require('../tests/web_sdk/bundle')(root)

fs.writeFileSync(path.join(generated, 'terra_browser_bundle.js'), bundle)
// Exercise the exact standalone Worker delivered to SDK consumers.
fs.copyFileSync(path.join(root, 'workspace_old/package/reference-miniprogram/terra_worker.js'),
  path.join(generated, 'terra_worker.js'))

const copies = [
  ['tests/web_sdk/index.html', 'index.html'],
  ['tests/web_sdk/harness.js', 'harness.js'],
  ['tests/web_sdk/navigation_terrain.js', 'navigation_terrain.js'],
  ['tests/web_sdk/network_replay.js', 'network_replay.js'],
  ['tests/web_sdk/network_navigation.js', 'network_navigation.js'],
  ['tests/web_sdk/canvas_presentation.js', 'canvas_presentation.js'],
  ['tests/web_sdk/canvas_presentation_contract.js', 'canvas_presentation_contract.js'],
  ['tests/web_sdk/canvas_reuse.js', 'canvas_reuse.js'],
  ['testdata/miniprogram/navigation_terrain/terrain-records.json',
    'fixtures/navigation-terrain.json'],
  ['testdata/miniprogram/navigation_terrain/terrain-records.bin',
    'fixtures/navigation-terrain.bin'],
  ['tests/web_sdk/surface_facing.js', 'surface_facing.js'],
  ['tests/web_sdk/terrain_visibility.js', 'terrain_visibility.js'],
  ['tests/web_sdk/depth_encoding.js', 'depth_encoding.js'],
  ['tests/web_sdk/visibility_footprint.js', 'visibility_footprint.js'],
  ['tests/web_sdk/display_target.js', 'display_target.js'],
  ['tests/web_sdk/gpu_progress.js', 'gpu_progress.js'],
  ['tests/web_sdk/background_progress.js', 'background_progress.js'],
  ['tests/web_sdk/resident_coverage.js', 'resident_coverage.js'],
  ['tests/web_sdk/preview_bounds.js', 'preview_bounds.js'],
  ['tests/web_sdk/encoded_residency.js', 'encoded_residency.js'],
  ['tests/web_sdk/surface_publication.js', 'surface_publication.js'],
  ['tests/web_sdk/surface_uniforms.js', 'surface_uniforms.js'],
  ['tests/web_sdk/source_uv_partitions.js', 'source_uv_partitions.js'],
  ['tests/web_sdk/texture_footprint.js', 'texture_footprint.js'],
  ['testdata/benchmarks/texture-footprint-v1.json', 'fixtures/texture-footprint.json'],
  ['tests/web_sdk/readback.js', 'readback.js'],
  ['tests/web_sdk/native_residency.js', 'native_residency.js'],
  ['tests/benchmarks/navigation/scenarios.js', 'navigation_scenarios.js'],
  ['testdata/benchmarks/beijing-oblique-reverse-v1.json',
    'fixtures/oblique-reverse.json'],
  ['workspace_old/package/reference-miniprogram/wasm/terra_sdk.wasm',
    'generated/terra_sdk.wasm'],
  ['testdata/miniprogram/golden/globe_root_0_record.bin',
    'fixtures/globe_root_0_record.bin'],
  ['testdata/miniprogram/golden/globe_root_0_detail_record.bin',
    'fixtures/globe_root_0_detail_record.bin'],
  ['testdata/miniprogram/golden/globe_root_3_record.bin',
    'fixtures/globe_root_3_record.bin'],
  ['testdata/miniprogram/golden/globe_root_3_detail_record.bin',
    'fixtures/globe_root_3_detail_record.bin'],
  ['testdata/miniprogram/golden/globe_patch_record.bin',
    'fixtures/globe_patch_record.bin']
]

copies.forEach(([source, destination]) => {
  const sourcePath = path.join(root, source)
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Missing Web SDK harness input: ${source}`)
  }
  fs.copyFileSync(sourcePath, path.join(output, destination))
})

// Keep every original fixture response and add the already captured navigation
// pack used by the reverse benchmark. Unknown keys still fail during replay.
const {Records, digest, datasetIdentity} = require('../tests/benchmarks/headless_scheduling/records')
const reverse = JSON.parse(fs.readFileSync(path.join(fixtures, 'oblique-reverse.json')))
const packFile = path.resolve(root, 'testdata/benchmarks', reverse.terrain)
const pack = JSON.parse(fs.readFileSync(packFile))
if (datasetIdentity(pack) !== reverse.terrainIdentity) throw new Error('Reverse terrain identity changed')
const records = new Records(root, fixtures, {heightScale: 1 / 64}, {records: packFile})
const cataloguePath = path.join(fixtures, 'navigation-terrain.json')
const payloadPath = path.join(fixtures, 'navigation-terrain.bin')
const catalogue = JSON.parse(fs.readFileSync(cataloguePath))
const chunks = [fs.readFileSync(payloadPath)], known = new Set(catalogue.records.map(row => row.key.join('/')))
let offset = chunks[0].length
for (const [key, row] of records.records) {
  if (known.has(key)) continue
  const bytes = row.status === 404 ? Buffer.from(JSON.stringify({error: {code: 'patch_not_found'}})) :
    fs.readFileSync(row.file).subarray(row.offset, row.offset + row.bytes)
  if (row.status === 200 && digest(bytes) !== row.sha256) throw new Error('Reverse terrain bytes changed')
  catalogue.records.push({key: row.key, status: row.status, offset, bytes: bytes.length, sha256: digest(bytes)})
  chunks.push(bytes); offset += bytes.length
}
const payload = Buffer.concat(chunks)
Object.assign(catalogue, {count: catalogue.records.length, bytes: payload.length, sha256: digest(payload),
  baseFixtureSha256: records.fixtureSha256, supplementIdentity: reverse.terrainIdentity})
fs.writeFileSync(payloadPath, payload)
fs.writeFileSync(cataloguePath, JSON.stringify(catalogue))

console.log(`Web SDK harness staged at ${output}`)
