'use strict'

const fs = require('fs'), path = require('path'), crypto = require('crypto')
const {webBundle, webEntries} = require('./sdk_modules')
const {instantiate, VERSION} = require('../adapters/wasm/lightweight/terra_abi')
const {WORKER_PROTOCOL} = require('../adapters/wasm/lightweight/core_contract')
if (VERSION !== 55 || WORKER_PROTOCOL !== 9)
  throw Error(`Expected lightweight SDK ABI 55 / Worker 9, got ${VERSION} / ${WORKER_PROTOCOL}`)
const {lightweightProfile} = require('../sdk/js/runtime/lightweight_profile')
const root = path.resolve(__dirname, '..')
const standalone = fs.existsSync(path.join(root, 'sources.json'))
// Only an isolated, explicitly Web-only source tree omits Mini Program files.
const includeMini = !standalone || Object.hasOwn(require('../sources.json').groups, 'mini')
const privateInputs = standalone ? null : require('./workstation_package_rules')
const browser = {viewer: 'adapters/browser/lightweight_viewer.js', transport: 'adapters/browser/browser_request.js',
  imagery: 'sdk/js/imagery/terra_imagery_profiles.js', common: 'sdk/js/core/viewer_common.js'}
const worker = {worker: 'adapters/browser/lightweight_worker.js'}
const mini = {viewer: 'adapters/miniprogram/lightweight_viewer.js', interaction: 'adapters/miniprogram/terra_miniprogram_interaction.js',
  imagery: browser.imagery, common: browser.common, transport: 'adapters/miniprogram/terra_cloudbase_transport.js'}
const webAssets = ['terra_browser_bundle.js', 'terra_worker.js', 'terra_sdk.wasm']
const webFiles = require('./lightweight_web_files.json')
const miniEntries = [...new Set([...Object.values(mini), 'adapters/miniprogram/wx_request.js'])].sort()
const miniFiles = ['LICENSE', 'package.json', 'terra_modules.js', 'wasm/terra_sdk.wasm',
  'sdk/js/api/terra_viewer.d.ts', 'adapters/miniprogram/terra_viewer.js', ...miniEntries]
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const json = value => JSON.stringify(value, null, 2) + '\n'

function licenseText() {
  // The isolated source archive places the SDK license at its root.
  const file = standalone ? 'LICENSE' : 'sdk/LICENSE'
  const content = fs.readFileSync(path.join(root, file))
  if (!content.toString('utf8').startsWith('MIT License\n')) throw Error('Expected the lightweight SDK MIT license')
  return content
}

function packageInfo(version) {
  return {
    name: '@terra/sdk', version, license: 'MIT', type: 'module',
    module: './terra.mjs', types: './terra_viewer.d.ts',
    exports: {
      '.': {types: './terra_viewer.d.ts', import: './terra.mjs'},
      './terra_worker.js': './terra_worker.js',
      './terra_sdk.wasm': './terra_sdk.wasm',
      './terra_browser_bundle.js': './terra_browser_bundle.js',
      './manifest.json': './manifest.json'
    },
    files: [...webFiles, 'manifest.json']
  }
}

function miniPackageInfo(version) {
  return {name: '@terra/sdk', version, license: 'MIT',
    main: 'adapters/miniprogram/terra_viewer.js', types: 'sdk/js/api/terra_viewer.d.ts'}
}

// Check actual package trees as well as the hash list. A stray .npmrc,
// symlink or untracked data file must never become an implicit package input.
function verifyContents(dir, expected) {
  const pending = new Set(expected)
  function visit(relative) {
    for (const entry of fs.readdirSync(path.join(dir, relative), {withFileTypes: true})) {
      const name = path.posix.join(relative, entry.name)
      if (entry.isDirectory()) visit(name)
      else if (!entry.isFile() || !pending.delete(name)) throw Error('Unexpected SDK file: ' + name)
    }
  }
  visit('')
  if (pending.size) throw Error('Missing SDK files: ' + [...pending].join(', '))
}

function checkPackageInput(name, bytes) {
  const value = bytes.toString('utf8')
  if ((privateInputs && privateInputs.test(value)) || /[?&](?:tk|key|token|access_token|sig)=[\w.-]{16,}/i.test(value))
    throw Error('Private endpoint, path or credential in SDK file: ' + name)
}

function webSizeReport(dir) {
  const sizes = Object.fromEntries(webAssets.map(name => [name, fs.statSync(path.join(dir, 'web', name)).size]))
  const bytes = Object.values(sizes).reduce((sum, size) => sum + size, 0), wasmBytes = sizes['terra_sdk.wasm']
  const sizeReferenceBytes = 650 * 1024, wasmSizeReferenceBytes = 150 * 1024
  return {bytes, sizeReferenceBytes, withinSizeReference: bytes <= sizeReferenceBytes,
    wasmBytes, wasmSizeReferenceBytes, wasmWithinSizeReference: wasmBytes <= wasmSizeReferenceBytes}
}

function verifyRelease(dir) {
  dir = fs.realpathSync(dir)
  const doc = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json')))
  if (doc.schema !== 'terra.lightweight-release.v1' || doc.abi !== VERSION || doc.protocol !== WORKER_PROTOCOL ||
      !doc.files || !doc.files['web/terra_sdk.wasm'] || !doc.files['web/terra_worker.js'] ||
      !doc.files['web/terra_browser_bundle.js'] ||
      (includeMini && doc.files['web/terra_sdk.wasm'] !== doc.files['miniprogram/wasm/terra_sdk.wasm']))
    throw Error('Incomplete SDK release manifest')
  const web = JSON.parse(fs.readFileSync(path.join(dir, 'web/manifest.json')))
  if (web.schema !== 'terra.web-release.v1' || web.abi !== doc.abi || web.protocol !== doc.protocol ||
      !/^\d+\.\d+\.\d+$/.test(web.version) || !web.files || Object.keys(web.files).length !== webFiles.length ||
      !webFiles.every(name => web.files[name] && web.files[name] === doc.files['web/' + name]))
    throw Error('Incomplete standalone Web SDK')
  verifyContents(path.join(dir, 'web'), [...webFiles, 'manifest.json'])
  if (includeMini) verifyContents(path.join(dir, 'miniprogram'), miniFiles)
  const licenseHash = sha(licenseText())
  for (const [target, info] of [['web', packageInfo], ['miniprogram', miniPackageInfo]]) {
    if (!includeMini && target === 'miniprogram') continue
    if (doc.files[target + '/LICENSE'] !== licenseHash ||
        doc.files[target + '/package.json'] !== sha(json(info(web.version))))
      throw Error('Invalid ' + target + ' license or package metadata')
  }
  const expected = new Set([...webFiles, 'manifest.json'].map(n => 'web/' + n)
    .concat(includeMini ? miniFiles.map(n => 'miniprogram/' + n) : []))
  for (const [name, digest] of Object.entries(doc.files)) {
    const file = path.resolve(dir, name)
    const demo = includeMini && name.startsWith('miniprogram-demo/')
    if ((!demo && !expected.delete(name)) || !file.startsWith(dir + path.sep) ||
        fs.realpathSync(file) !== file || path.relative(dir, file) !== name)
      throw Error('Invalid SDK release path: ' + name)
    const bytes = fs.readFileSync(file)
    if (sha(bytes) !== digest)
      throw Error('SDK release file mismatch: ' + name)
    if (!demo) checkPackageInput(name, bytes)
  }
  if (expected.size) throw Error('Unlisted SDK files: ' + [...expected].join(', '))
  if (sha(JSON.stringify(doc.files)) !== doc.id) throw Error('SDK release set digest does not match')
  return doc
}

// Demo inputs are private to the repository. The standalone source build
// needs only the SDK files and public examples.
function stageDemo(write, dir, files) {
  const application = path.join(root, 'apps/miniprogram'), demo = 'miniprogram-demo/'
  const config = JSON.parse(fs.readFileSync(path.join(application, 'app.json')))
  config.pages = ['pages/globe/index', 'pages/planar/index']
  write(demo + 'app.json', json(config))
  for (const name of ['app.js', 'app.wxss', 'project.config.json', 'sitemap.json', 'config/runtime.js', 'utils/lightweight_scenarios.js'])
    write(demo + name, fs.readFileSync(path.join(application, name)))
  for (const page of ['globe', 'planar']) for (const name of fs.readdirSync(path.join(application, 'pages', page)).sort())
    write(demo + 'pages/' + page + '/' + name, fs.readFileSync(path.join(application, 'pages', page, name)))
  for (const name of Object.keys(files).filter(name => name.startsWith('miniprogram/'))) {
    const relative = name.slice('miniprogram/'.length)
    write(demo + (relative.startsWith('wasm/') ? relative : 'vendor/terra/' + relative), fs.readFileSync(path.join(dir, name)))
  }
}

async function stage(wasmPath, destination, {withDemo = false} = {}) {
  if (withDemo && !includeMini) throw Error('This source package only builds desktop Web')
  if (!wasmPath || !destination) throw Error('Expected built terra_batch.wasm and output directory')
  const {miniProgramBundle} = require('./miniprogram_bundle')
  const wasm = fs.readFileSync(wasmPath)
  const exports = WebAssembly.Module.exports(new WebAssembly.Module(wasm)).filter(row => row.name.startsWith('terra_'))
  if (exports.length >= 25) throw Error(`Web SDK requires fewer than 25 terra_ exports, got ${exports.length}`)
  const core = await instantiate(wasm, {dimension: 64, radius: 6378000, heightScale: 1})
  core.destroy()
  destination = path.resolve(destination); fs.mkdirSync(destination, {recursive: true})
  const tmp = fs.mkdtempSync(path.join(destination, '.stage-')), pointer = tmp + '.current'
  const files = {}
  function write(name, data) {
    const file = path.join(tmp, name)
    fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, data); files[name] = sha(data)
  }
  try {
    const version = /project\(TerraSdk VERSION ([^ )]+)/.exec(fs.readFileSync(path.join(root, 'CMakeLists.txt'), 'utf8'))[1]
    const license = licenseText()
    const types = fs.readFileSync(path.join(root, 'sdk/js/api/terra_viewer.d.ts'), 'utf8')
    const entries = await webEntries(root, browser, wasm.length)
    write('web/terra_sdk.wasm', wasm)
    write('web/terra_browser_bundle.js', entries.script)
    write('web/terra.mjs', entries.esm)
    write('web/terra_worker.js', await webBundle(root, worker, wasm.length) + 'self.TerraWebSdk.worker.install(self);\n')
    write('web/terra_viewer.d.ts', types + '\nexport const bindInteraction: typeof TerraWebSdk.viewer.bindInteraction\n')
    write('web/package.json', json(packageInfo(version)))
    write('web/LICENSE', license)
    for (const name of ['README.md', 'example.html'])
      write('web/' + name, fs.readFileSync(path.join(root, 'examples/browser', name)))
    const webHashes = Object.fromEntries(webFiles.map(name => [name, files['web/' + name]]))
    const {pipeline, framebufferBytes} = lightweightProfile('desktop')
    const desktopBudgetBytes = {cpu: pipeline.maximumCpuBytes, gpu: pipeline.maximumGpuBytes, framebuffer: framebufferBytes}
    write('web/manifest.json', JSON.stringify({schema: 'terra.web-release.v1', version, abi: VERSION,
      protocol: WORKER_PROTOCOL, desktopBudgetBytes, files: webHashes}, null, 2) + '\n')
    if (includeMini) {
      write('miniprogram/wasm/terra_sdk.wasm', wasm)
      const bundle = await miniProgramBundle(root, mini)
      write('miniprogram/terra_modules.js', bundle.code)
      // Only entry points are public paths. All internal implementations remain
      // in the distributed module bundle, with one instance per module.
      for (const name of miniEntries) {
        const id = bundle.ids.get(name)
        if (id === undefined) throw Error('Missing Mini Program entry ' + name)
        const relative = path.posix.relative(path.posix.dirname(name), 'terra_modules')
        write('miniprogram/' + name, 'module.exports=require(' + JSON.stringify(relative) + ')(' + id + ')\n')
      }
      write('miniprogram/sdk/js/api/terra_viewer.d.ts', types)
      write('miniprogram/adapters/miniprogram/terra_viewer.js', "module.exports = require('./lightweight_viewer')\n")
      write('miniprogram/package.json', json(miniPackageInfo(version)))
      write('miniprogram/LICENSE', license)
    }
    if (withDemo) stageDemo(write, tmp, files)
    const id = sha(JSON.stringify(files)), versionDir = path.join(destination, id)
    fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify({schema: 'terra.lightweight-release.v1', id, abi: VERSION,
      protocol: WORKER_PROTOCOL, files}, null, 2) + '\n')
    verifyRelease(tmp)
    try { fs.renameSync(tmp, versionDir) }
    catch (error) { if (!['EEXIST','ENOTEMPTY'].includes(error.code)) throw error; verifyRelease(versionDir) }
    fs.symlinkSync(id, pointer, 'dir')
    fs.renameSync(pointer, path.join(destination, 'current'))
    return versionDir
  } finally {
    fs.rmSync(tmp, {recursive: true, force: true})
    try { fs.unlinkSync(pointer) } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
}
if (require.main === module) stage(process.argv[2], process.argv[3], {withDemo:process.argv.includes('--with-demo')}).then(value => {
  console.error(JSON.stringify({web: webSizeReport(value)}))
  console.log(value)
}).catch(error => { console.error(error); process.exitCode = 1 })
module.exports = {stage, verifyRelease, webSizeReport, browser, worker, mini, checkPackageInput}
