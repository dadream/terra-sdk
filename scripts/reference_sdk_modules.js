'use strict'

// Repository-only adapters used by the historical comparison fixtures.
// No entry in this file belongs to the lightweight SDK source archive.
const fs = require('fs')
const path = require('path')

const {requirePattern, moduleGraph: graph, browserBundle: bundle} = require('./sdk_modules')
const browserExports = Object.freeze({
  viewer: 'adapters/browser/terra_viewer.js',
  transport: 'adapters/browser/browser_request.js',
  wasm: 'adapters/wasm/terra_wasm.js',
  runtime: 'adapters/wasm/terra_globe_runtime.js',
  webgl: 'adapters/webgl/terra_webgl_renderer.js',
  common: 'sdk/js/core/terra_globe_common.js',
  imagery: 'sdk/js/imagery/terra_imagery_profiles.js'
})
const workerExports = Object.freeze({ worker: 'adapters/wasm/terra_worker_host.js' })
const miniprogramEntries = Object.freeze(Object.assign({}, browserExports, {
  viewer: 'adapters/miniprogram/terra_viewer.js',
  interaction: 'adapters/miniprogram/terra_miniprogram_interaction.js',
  transport: 'adapters/miniprogram/terra_cloudbase_transport.js'
}))

// In the repository old modules live under tests/reference and import
// shared code from its single canonical location. For a historical bundle,
// restore the original relative paths without adding files to sdk/ or adapters/.
function referenceSource(root, id) {
  const archived = path.join(root, 'tests/reference', id)
  if (!fs.existsSync(archived)) return fs.readFileSync(path.join(root, id), 'utf8')
  const directory = path.posix.dirname(id)
  return fs.readFileSync(archived, 'utf8').replace(requirePattern, (match, quote, request) => {
    const file = path.posix.join('tests/reference', directory, request)
    if (file.startsWith('tests/reference/')) return match
    const relative = path.posix.relative(directory, file)
    return match.replace(request, relative.startsWith('.') ? relative : './' + relative)
  })
}

function moduleGraph(root, entries) {
  return graph(root, entries, referenceSource)
}

function browserBundle(root, entries = browserExports) {
  return bundle(root, entries, referenceSource)
}

function workerBundle(root) {
  return browserBundle(root, workerExports) + 'self.TerraWebSdk.worker.install(self);\n'
}

function stageModules(root, output, platform = 'all') {
  if (!['all', 'miniprogram'].includes(platform)) throw new Error('Unknown SDK platform')
  if (path.resolve(root) === path.resolve(output)) throw new Error('SDK staging must not overwrite source')
  const allEntries = Object.assign({}, browserExports, workerExports,
    { miniprogram: miniprogramEntries.viewer,
      interaction: miniprogramEntries.interaction, transport: miniprogramEntries.transport })
  const entries = platform === 'all' ? allEntries : miniprogramEntries
  const files = Array.from(moduleGraph(root, entries).keys()).concat('sdk/js/api/terra_viewer.d.ts')
  if (platform === 'all') files.push('adapters/browser/terra_viewer.d.ts')
  // These two generated trees belong to this graph. Retire removed modules
  // for either platform without a growing list of former entry names. Wasm,
  // licenses and other separately staged assets remain outside these trees.
  const retained = new Set(files)
  function retireModules(relative) {
    const directory = path.join(output, relative)
    if (!fs.existsSync(directory)) return
    for (const name of fs.readdirSync(directory)) {
      const file = path.posix.join(relative, name), destination = path.join(output, file)
      if (fs.lstatSync(destination).isDirectory()) retireModules(file)
      else if (!retained.has(file)) fs.unlinkSync(destination)
    }
  }
  retireModules('sdk/js')
  retireModules('adapters')
  for (const file of files) {
    const destination = path.join(output, file)
    fs.mkdirSync(path.dirname(destination), { recursive: true })
    fs.writeFileSync(destination, referenceSource(root, file))
  }
  const version = /project\(TerraSdk VERSION ([^ )]+)/.exec(fs.readFileSync(path.join(root, 'CMakeLists.txt'), 'utf8'))[1]
  fs.writeFileSync(path.join(output, 'package.json'), JSON.stringify({
    name: '@terra/sdk', version, main: miniprogramEntries.viewer,
    browser: platform === 'all' ? browserExports.viewer : undefined,
    types: 'sdk/js/api/terra_viewer.d.ts', license: 'SEE LICENSE IN licenses/LICENSE'
  }, null, 2) + '\n')
  if (platform === 'all') fs.writeFileSync(path.join(output, 'terra_worker.js'), workerBundle(root))
  else if (fs.existsSync(path.join(output, 'terra_worker.js'))) fs.unlinkSync(path.join(output, 'terra_worker.js'))
  fs.writeFileSync(path.join(output, 'miniprogram_files.json'), JSON.stringify(
    Array.from(moduleGraph(root, miniprogramEntries).keys()), null, 2) + '\n')
  return files
}

module.exports = {browserExports, workerExports, miniprogramEntries, moduleGraph, browserBundle, workerBundle, stageModules}
