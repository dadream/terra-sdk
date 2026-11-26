const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

function argument(index, label) {
  const value = process.argv[index]
  if (!value) throw new Error(`Missing ${label}`)
  return path.resolve(value)
}

const root = argument(2, 'repository root')
const output = argument(3, 'site output directory')
if (output === root || !output.startsWith(root + path.sep)) {
  throw new Error('Product site output must be below the repository root')
}

function copyFile(source, destination) {
  const sourcePath = path.join(root, source)
  const destinationPath = path.join(output, destination)
  if (!fs.existsSync(sourcePath)) throw new Error(`Missing site input: ${source}`)
  fs.mkdirSync(path.dirname(destinationPath), { recursive: true })
  fs.copyFileSync(sourcePath, destinationPath)
}

function removeTree(target) {
  if (!fs.existsSync(target)) return
  fs.readdirSync(target).forEach((entry) => {
    const item = path.join(target, entry)
    if (fs.lstatSync(item).isDirectory()) removeTree(item)
    else fs.unlinkSync(item)
  })
  fs.rmdirSync(target)
}

function cmakeVersion() {
  const cmake = fs.readFileSync(path.join(root, 'CMakeLists.txt'), 'utf8')
  const match = /project\(TerraSdk VERSION ([^ )]+)/.exec(cmake)
  if (!match) throw new Error('Unable to read Terra SDK version')
  return match[1]
}

const { browserBundle, workerBundle } = require('./sdk_modules')
// Resolve once: a concurrently published candidate cannot mix this site's JS,
// Worker and Wasm. The ordinary reference build remains reproducible.
const candidate = process.env.TERRA_LIGHTWEIGHT_RELEASE && fs.realpathSync(process.env.TERRA_LIGHTWEIGHT_RELEASE)
const candidateManifest = candidate && require('./stage_lightweight_sdk').verifyRelease(candidate)

removeTree(output)
fs.mkdirSync(path.join(output, 'assets'), { recursive: true })

const copies = [
  ['apps/site/index.html', 'index.html'],
  ['apps/site/styles.css', 'styles.css'],
  ['apps/site/site.js', 'site.js'],
  ['apps/site/demo/styles.css', 'demo/styles.css'],
  ['apps/site/demo/app.js', 'demo/app.js'],
  ['apps/site/demo/viewer_status.js', 'demo/viewer_status.js'],
  ['apps/miniprogram/utils/lightweight_scenarios.js', 'demo/lightweight_scenarios.js'],
  ['tests/benchmarks/navigation/scenarios.js', 'demo/navigation_scenarios.js'],
  ['testdata/benchmarks/beijing-oblique-reverse-v1.json', 'demo/oblique-reverse.json'],
  ['apps/site/services/index.html', 'services/index.html'],
  ['apps/site/docs/quickstart/index.html', 'docs/quickstart/index.html'],
  ['apps/site/license/index.html', 'license/index.html'],
  ['apps/site/downloads/index.html', 'downloads/index.html'],
  ['workspace_old/package/miniprogram/wasm/terra_sdk.wasm',
    'assets/terra_sdk.wasm']
]
copies.forEach(([source, destination]) => {
  if (candidate && destination === 'assets/terra_sdk.wasm')
    fs.copyFileSync(path.join(candidate, 'web/terra_sdk.wasm'), path.join(output, destination))
  else copyFile(source, destination)
})

const bundlePath = path.join(output, 'assets', 'terra_browser_bundle.js')
if (candidate) fs.copyFileSync(path.join(candidate, 'web/terra_browser_bundle.js'), bundlePath)
else fs.writeFileSync(bundlePath, browserBundle(root), 'utf8')
const workerSource = candidate ? fs.readFileSync(path.join(candidate, 'web/terra_worker.js')) : workerBundle(root)
const assetRevision = crypto.createHash('sha256').update(workerSource).update(fs.readFileSync(path.join(output, 'assets/terra_sdk.wasm')))
  .update(fs.readFileSync(path.join(output, 'site.js')))
  .update(fs.readFileSync(path.join(output, 'styles.css')))
  .update(fs.readFileSync(path.join(output, 'demo/app.js')))
  .update(fs.readFileSync(path.join(output, 'demo/viewer_status.js')))
  .update(fs.readFileSync(path.join(output, 'demo/lightweight_scenarios.js')))
  .update(fs.readFileSync(path.join(output, 'demo/navigation_scenarios.js')))
  .update(fs.readFileSync(path.join(output, 'demo/oblique-reverse.json')))
  .update(fs.readFileSync(path.join(output, 'demo/styles.css')))
  .update(fs.readFileSync(bundlePath))
  .digest('hex').slice(0, 12)

const localizedPages = [
  'index.html',
  'services/index.html',
  'docs/quickstart/index.html',
  'license/index.html',
  'downloads/index.html'
]
for (const relativePath of localizedPages) {
  const destination = path.join(output, relativePath)
  const rendered = fs.readFileSync(destination, 'utf8')
    .split('__TERRA_ASSET_REVISION__').join(assetRevision)
  fs.writeFileSync(destination, rendered, 'utf8')
}

const template = fs.readFileSync(
  path.join(root, 'apps/site/demo/index.html'), 'utf8')
for (const mode of ['globe', 'planar']) {
  const destination = path.join(output, 'demo', mode, 'index.html')
  fs.mkdirSync(path.dirname(destination), { recursive: true })
  const rendered = template
    .split('__TERRA_DEMO_MODE__').join(mode)
    .split('__TERRA_ASSET_REVISION__').join(assetRevision)
  fs.writeFileSync(destination, rendered, 'utf8')
}
fs.writeFileSync(path.join(output, 'demo', 'index.html'),
  '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" ' +
  'content="0;url=/demo/globe/"><title>Terra Demo</title>\n', 'utf8')

fs.writeFileSync(path.join(output, 'assets', 'terra_worker.js'),
  workerSource, 'utf8')

const version = cmakeVersion()
const releasePath = path.join(root, 'workspace_old/package/release',
  'release_manifest.json')
const releaseManifest = fs.existsSync(releasePath)
  ? JSON.parse(fs.readFileSync(releasePath, 'utf8')) : {}
if (releaseManifest.sdk_version && releaseManifest.sdk_version !== version) {
  throw new Error('SDK release manifest does not match the CMake version')
}
const tag = `v${version}`
const releaseUrl = `https://github.com/dadream/terra-sdk/releases/tag/${tag}`
const downloadRoot = `https://github.com/dadream/terra-sdk/releases/download/${tag}`
const release = {
  schema: 'terra.product-site-release.v1',
  version,
  tag,
  releaseUrl,
  native: releaseManifest.native_archive || `terra-sdk-${version}-native.tar.gz`,
  nativeSha256: releaseManifest.native_sha256 || '',
  miniprogram: releaseManifest.miniprogram_archive ||
    `terra-sdk-${version}-miniprogram.tar.gz`,
  miniprogramSha256: releaseManifest.miniprogram_sha256 || '',
  downloadRoot
}
if (candidateManifest) release.runtime = {id: candidateManifest.id, abi: candidateManifest.abi,
  workerProtocol: candidateManifest.protocol, wasmSha256: candidateManifest.files['web/terra_sdk.wasm']}
fs.writeFileSync(path.join(output, 'assets', 'release.json'),
  JSON.stringify(release, null, 2) + '\n', 'utf8')

console.log(`Terra SDK product site staged at ${output}`)
