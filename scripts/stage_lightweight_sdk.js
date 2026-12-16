'use strict'

const fs = require('fs'), path = require('path'), crypto = require('crypto')
const {browserBundle, stripGeneratedComments, stripGeneratedIndentation} = require('./sdk_modules')
const {instantiate, VERSION} = require('../adapters/wasm/lightweight/terra_abi')
const {WORKER_PROTOCOL} = require('../adapters/wasm/lightweight/core_contract')
if (VERSION !== 55 || WORKER_PROTOCOL !== 9)
  throw Error(`Expected lightweight SDK ABI 55 / Worker 9, got ${VERSION} / ${WORKER_PROTOCOL}`)
const {lightweightProfile} = require('../sdk/js/runtime/lightweight_profile')
const root = path.resolve(__dirname, '..')
const browser = {viewer: 'adapters/browser/lightweight_viewer.js', transport: 'adapters/browser/browser_request.js',
  imagery: 'sdk/js/imagery/terra_imagery_profiles.js', common: 'sdk/js/core/viewer_common.js'}
const worker = {worker: 'adapters/browser/lightweight_worker.js'}
const mini = {viewer: 'adapters/miniprogram/lightweight_viewer.js', interaction: 'adapters/miniprogram/terra_miniprogram_interaction.js',
  imagery: browser.imagery, transport: 'adapters/miniprogram/terra_cloudbase_transport.js'}
const webAssets = ['terra_browser_bundle.js', 'terra_worker.js', 'terra_sdk.wasm']
const webFiles = [...webAssets, 'terra_viewer.d.ts', 'README.md', 'LICENSE', 'NOTICE', 'spacelib/COPYING', 'ratman/LICENSE', 'example.html']
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex')

function verifyRelease(dir) {
  const doc = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json')))
  if (doc.schema !== 'terra.lightweight-release.v1' || doc.abi !== VERSION || doc.protocol !== WORKER_PROTOCOL ||
      !doc.files || !doc.files['web/terra_sdk.wasm'] || !doc.files['web/terra_worker.js'] ||
      !doc.files['web/terra_browser_bundle.js'] || !doc.files['miniprogram/wasm/terra_sdk.wasm'] ||
      doc.files['web/terra_sdk.wasm'] !== doc.files['miniprogram/wasm/terra_sdk.wasm']) throw Error('Incomplete SDK release manifest')
  const web = JSON.parse(fs.readFileSync(path.join(dir, 'web/manifest.json')))
  if (web.schema !== 'terra.web-release.v1' || web.abi !== doc.abi || web.protocol !== doc.protocol ||
      !web.version || !web.files || Object.keys(web.files).length !== webFiles.length ||
      !webFiles.every(name => web.files[name] && web.files[name] === doc.files['web/' + name]))
    throw Error('Incomplete standalone Web SDK')
  for (const [name, digest] of Object.entries(doc.files)) {
    const file = path.resolve(dir, name)
    if (!file.startsWith(path.resolve(dir) + path.sep) || sha(fs.readFileSync(file)) !== digest)
      throw Error('SDK release file mismatch: ' + name)
  }
  if (sha(JSON.stringify(doc.files)) !== doc.id) throw Error('SDK release set digest does not match')
  return doc
}

async function stage(wasmPath, destination) {
  if (!wasmPath || !destination) throw Error('Expected built terra_batch.wasm and output directory')
  const {miniProgramBundle} = require('./miniprogram_bundle')
  const wasm = fs.readFileSync(wasmPath)
  if (wasm.length > 180 * 1024) throw Error('Terrain Wasm exceeds the private SDK budget')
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
    write('web/terra_sdk.wasm', wasm)
    // Keep source line numbers for desktop performance traces.
    const browserCode = stripGeneratedComments(browserBundle(root, browser))
    write('web/terra_browser_bundle.js', stripGeneratedIndentation(browserCode))
    // Use the same comment/indentation stripping as the browser bundle;
    // source line numbers and the private Worker ABI are preserved.
    write('web/terra_worker.js', stripGeneratedIndentation(stripGeneratedComments(browserBundle(root, worker))) +
      '\nself.TerraWebSdk.worker.install(self);\n')
    write('web/terra_viewer.d.ts', fs.readFileSync(path.join(root, 'sdk/js/api/terra_viewer.d.ts')))
    for (const name of ['LICENSE', 'NOTICE', 'spacelib/COPYING', 'ratman/LICENSE'])
      write('web/' + name, fs.readFileSync(path.join(root, name)))
    for (const name of ['README.md', 'example.html'])
      write('web/' + name, fs.readFileSync(path.join(root, 'examples/browser', name)))
    const version = /project\(TerraSdk VERSION ([^ )]+)/.exec(fs.readFileSync(path.join(root, 'CMakeLists.txt'), 'utf8'))[1]
    const webHashes = Object.fromEntries(webFiles.map(name => [name, files['web/' + name]]))
    const bytes = webAssets.reduce((sum, name) => sum + fs.statSync(path.join(tmp, 'web', name)).size, 0)
    const exports = WebAssembly.Module.exports(new WebAssembly.Module(wasm)).filter(row => row.name.startsWith('terra_'))
    if (bytes > 800 * 1024 || wasm.length > 150 * 1024 || exports.length >= 25)
      throw Error('Web SDK exceeds its lightweight release limits')
    const {pipeline, framebufferBytes} = lightweightProfile('desktop')
    const desktopBudgetBytes = {cpu: pipeline.maximumCpuBytes, gpu: pipeline.maximumGpuBytes, framebuffer: framebufferBytes}
    write('web/manifest.json', JSON.stringify({schema: 'terra.web-release.v1', version, abi: VERSION,
      protocol: WORKER_PROTOCOL, desktopBudgetBytes, files: webHashes}, null, 2) + '\n')
    write('miniprogram/wasm/terra_sdk.wasm', wasm)
    const bundle = await miniProgramBundle(root, mini)
    write('miniprogram/terra_modules.js', bundle.code)
    // Only entry points are public paths. All internal implementations remain
    // in the distributed module bundle, with one instance per module.
    const entryPaths = new Set([...Object.values(mini), 'adapters/miniprogram/wx_request.js'])
    for (const name of [...entryPaths].sort()) {
      const id = bundle.ids.get(name)
      if (id === undefined) throw Error('Missing Mini Program entry ' + name)
      const relative = path.posix.relative(path.posix.dirname(name), 'terra_modules')
      write('miniprogram/' + name, 'module.exports=require(' + JSON.stringify(relative) + ')(' + id + ')\n')
    }
    write('miniprogram/sdk/js/api/terra_viewer.d.ts', fs.readFileSync(path.join(root, 'sdk/js/api/terra_viewer.d.ts')))
    write('miniprogram/adapters/miniprogram/terra_viewer.js', "module.exports = require('./lightweight_viewer')\n")
    write('miniprogram/package.json', JSON.stringify({name: '@terra/sdk', main: 'adapters/miniprogram/terra_viewer.js', types: 'sdk/js/api/terra_viewer.d.ts'}))
    // Use the same SDK bytes as package consumers. WXWebAssembly resolves
    // the binary from the app root; JavaScript pages import the vendor tree.
    const application = path.join(root, 'apps/miniprogram'), demo = 'miniprogram-demo/'
    const config = JSON.parse(fs.readFileSync(path.join(application, 'app.json')))
    config.pages = ['pages/globe/index', 'pages/planar/index']
    write(demo + 'app.json', JSON.stringify(config, null, 2))
    for (const name of ['app.js', 'app.wxss', 'project.config.json', 'sitemap.json', 'config/runtime.js', 'utils/lightweight_scenarios.js'])
      write(demo + name, fs.readFileSync(path.join(application, name)))
    for (const page of ['globe', 'planar']) for (const name of fs.readdirSync(path.join(application, 'pages', page)).sort())
      write(demo + 'pages/' + page + '/' + name, fs.readFileSync(path.join(application, 'pages', page, name)))
    for (const name of Object.keys(files).filter(name => name.startsWith('miniprogram/'))) {
      const relative = name.slice('miniprogram/'.length)
      write(demo + (relative.startsWith('wasm/') ? relative : 'vendor/terra/' + relative), fs.readFileSync(path.join(tmp, name)))
    }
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
    if (fs.existsSync(tmp)) fs.rmdirSync(tmp, {recursive: true})
    try { fs.unlinkSync(pointer) } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
}
if (require.main === module) stage(process.argv[2], process.argv[3]).then(value => console.log(value),
  error => { console.error(error); process.exitCode = 1 })
module.exports = {stage, verifyRelease, browser, worker, mini}
