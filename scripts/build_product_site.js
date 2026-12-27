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

// Resolve the release once so a concurrent publication cannot mix assets.
const candidate = fs.realpathSync(process.env.TERRA_LIGHTWEIGHT_RELEASE ||
  path.join(root, 'viewer_verify_output/lightweight_batch/verified-release'))
const candidateManifest = require('./stage_lightweight_sdk').verifyRelease(candidate)
removeTree(output)
fs.mkdirSync(path.join(output, 'assets'), { recursive: true })

const copies = [
  ['apps/site/index.html', 'index.html'],
  ['apps/site/styles.css', 'styles.css'],
  ['apps/site/site.js', 'site.js'],
  ['apps/site/demo/styles.css', 'demo/styles.css'],
  ['apps/site/demo/app.js', 'demo/app.js'],
  ['adapters/browser/imagery_stream.js', 'demo/imagery_stream.js'],
  ['apps/site/demo/viewer_status.js', 'demo/viewer_status.js'],
  ['apps/miniprogram/utils/lightweight_scenarios.js', 'demo/lightweight_scenarios.js'],
  ['tests/benchmarks/navigation/scenarios.js', 'demo/navigation_scenarios.js'],
  ['testdata/benchmarks/beijing-oblique-reverse-v1.json', 'demo/oblique-reverse.json'],
  ['apps/site/services/index.html', 'services/index.html'],
  ['apps/site/docs/quickstart/index.html', 'docs/quickstart/index.html'],
  ['apps/site/license/index.html', 'license/index.html'],
  ['apps/site/downloads/index.html', 'downloads/index.html']
]
copies.forEach(([source, destination]) => copyFile(source, destination))
for (const name of ['QUICKSTART', 'API_REFERENCE', 'DATA_AND_IMAGERY', 'ARCHITECTURE', 'RELEASE_NOTES']) {
  const file = 'docs/public/' + name + '.md'
  copyFile(file, file)
}

for (const name of ['terra_browser_bundle.js', 'terra_worker.js', 'terra_sdk.wasm']) {
  fs.copyFileSync(path.join(candidate, 'web', name), path.join(output, 'assets', name))
}
const bundlePath = path.join(output, 'assets', 'terra_browser_bundle.js')
const workerSource = fs.readFileSync(path.join(output, 'assets', 'terra_worker.js'))
const assetRevision = crypto.createHash('sha256').update(workerSource).update(fs.readFileSync(path.join(output, 'assets/terra_sdk.wasm')))
  .update(fs.readFileSync(path.join(output, 'site.js')))
  .update(fs.readFileSync(path.join(output, 'styles.css')))
  .update(fs.readFileSync(path.join(output, 'demo/app.js')))
  .update(fs.readFileSync(path.join(output, 'demo/imagery_stream.js')))
  .update(fs.readFileSync(path.join(output, 'demo/viewer_status.js')))
  .update(fs.readFileSync(path.join(output, 'demo/lightweight_scenarios.js')))
  .update(fs.readFileSync(path.join(output, 'demo/navigation_scenarios.js')))
  .update(fs.readFileSync(path.join(output, 'demo/oblique-reverse.json')))
  .update(fs.readFileSync(path.join(output, 'demo/styles.css')))
  .update(fs.readFileSync(bundlePath))
  .digest('hex').slice(0, 12)

const version = cmakeVersion()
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

const releaseDir = process.env.TERRA_SDK_RELEASE_DIR || path.join(root, 'workspace_old/package/release')
const releasePath = path.join(releaseDir, 'release_manifest.json')
const releaseManifest = fs.existsSync(releasePath)
  ? JSON.parse(fs.readFileSync(releasePath, 'utf8')) : {}
if (releaseManifest.sdk_version && releaseManifest.sdk_version !== version) {
  throw new Error('SDK release manifest does not match the CMake version')
}
const tag = `v${version}`
const release = {
  schema: 'terra.product-site-release.v1',
  version,
  tag,
  releaseUrl: '/downloads/'
}
const webArchive = require('./package_web_sdk').archiveWeb(candidate, path.join(output, 'downloads'), version)
release.web = '/downloads/' + webArchive.name
release.webSha256 = webArchive.sha256
// A standalone site may be built before the other release packages. Never
// pair it with an older SDK just because the project version is unchanged.
// The internal --with-mini set has different sources and metadata. Keep it
// out of the desktop site even if its browser files happen to match.
const matchingSet = releaseManifest.web_release_id === candidateManifest.id &&
  releaseManifest.targets?.join(',') === 'web,npm,source'
if (matchingSet) {
  if (releaseManifest.web_archive !== webArchive.name || releaseManifest.web_sha256 !== release.webSha256)
    throw Error('Stale Web release archive')
  for (const kind of ['npm', 'source']) {
    const name = 'terra-sdk-' + version + '-' + kind + (kind === 'npm' ? '.tgz' : '.tar.gz')
    if (releaseManifest[kind + '_archive'] !== name) throw Error('Invalid release archive: ' + kind)
    const bytes = fs.readFileSync(path.join(releaseDir, name))
    const hash = crypto.createHash('sha256').update(bytes).digest('hex')
    if (hash !== releaseManifest[kind + '_sha256']) throw Error('Release archive checksum mismatch: ' + kind)
    release[kind] = '/downloads/' + name
    release[kind + 'Sha256'] = hash
    fs.writeFileSync(path.join(output, release[kind]), bytes)
  }
  for (const name of ['SHA256SUMS', 'release_manifest.json', `terra-sdk-${version}.spdx.json`]) {
    fs.copyFileSync(path.join(releaseDir, name), path.join(output, 'downloads', name))
  }
}
release.runtime = {id: candidateManifest.id, abi: candidateManifest.abi,
  workerProtocol: candidateManifest.protocol, wasmSha256: candidateManifest.files['web/terra_sdk.wasm']}
fs.writeFileSync(path.join(output, 'assets', 'release.json'),
  JSON.stringify(release, null, 2) + '\n', 'utf8')

// Keep downloads, checksums and the displayed version consistent without a runtime metadata fetch.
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
    .replace(/<!-- release-only -->([\s\S]*?)<!-- \/release-only -->/g, matchingSet ? '$1' : '')
    .replace(/__TERRA_(WEB|NPM|SOURCE)_SHA256__/g, (_, kind) => release[kind.toLowerCase() + 'Sha256'])
    .replace('__TERRA_RUNTIME__', `WebAssembly ABI ${release.runtime.abi} · Worker ${release.runtime.workerProtocol}`)
    .split('__TERRA_ASSET_REVISION__').join(assetRevision)
    .split('__TERRA_VERSION__').join(version)
  fs.writeFileSync(destination, rendered, 'utf8')
}

console.log(`Terra SDK product site staged at ${output}`)
