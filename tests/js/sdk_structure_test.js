const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const vm = require('vm')
const { moduleGraph, browserExports, workerExports, browserBundle, workerBundle, stageModules } = require('../../scripts/sdk_modules')
const root = path.resolve(__dirname, '../..')
const worker = moduleGraph(root, workerExports)
assert(!Array.from(worker.keys()).some(name => name.includes('webgl') || name.includes('globe_runtime') || name.includes('terra_viewer')),
  'Worker computation must not load a renderer, viewer or UI runtime')
const browserScope = {}
vm.runInNewContext(browserBundle(root), { self: browserScope })
assert(!moduleGraph(root, browserExports).has(workerExports.worker), 'The UI bundle includes Worker execution')
assert.strictEqual(typeof browserScope.TerraWebSdk.viewer.TerraViewer.create, 'function')
const workerScope = { postMessage() {} }
vm.runInNewContext(workerBundle(root), { self: workerScope })
assert.strictEqual(typeof workerScope.onmessage, 'function')
assert.deepStrictEqual(Object.keys(workerScope.TerraWebSdk), ['worker'])
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'terra-sdk-structure-'))
function removeTree(directory) {
  fs.readdirSync(directory).forEach(name => {
    const file = path.join(directory, name)
    if (fs.statSync(file).isDirectory()) removeTree(file)
    else fs.unlinkSync(file)
  })
  fs.rmdirSync(directory)
}
try {
  stageModules(root, temporary)
  const distributedWorker = {postMessage() {}}
  vm.runInNewContext(fs.readFileSync(path.join(temporary, 'terra_worker.js'), 'utf8'), {self: distributedWorker})
  assert.strictEqual(typeof distributedWorker.onmessage, 'function')
  const loadedBefore = new Set(Object.keys(require.cache))
  const exported = require(temporary)
  assert.strictEqual(typeof exported.TerraViewer.create, 'function')
  assert.strictEqual(typeof exported.createWmtsImagerySource, 'function')
  for (const file of Object.keys(require.cache)) {
    if (!loadedBefore.has(file)) {
      assert(file.startsWith(temporary + path.sep), 'Distributed package must not import repository files: ' + file)
      delete require.cache[file]
    }
  }
  stageModules(root, temporary, 'miniprogram')
  const coreFiles = JSON.parse(fs.readFileSync(path.join(temporary, 'miniprogram_files.json')))
  assert(!fs.existsSync(path.join(temporary, workerExports.worker)), 'Mini Program staging kept a Worker-only module')
  assert(!fs.existsSync(path.join(temporary, 'terra_worker.js')), 'Mini Program staging kept a Web Worker asset')
  const listJs = folder => fs.readdirSync(folder).flatMap(name => {
    const file = path.join(folder, name)
    return fs.statSync(file).isDirectory() ? listJs(file) : file.endsWith('.js') ? [path.relative(temporary, file)] : []
  })
  assert.deepStrictEqual(listJs(path.join(temporary, 'sdk')).concat(listJs(path.join(temporary, 'adapters'))).sort(), coreFiles.sort(),
    'Core size manifest differs from the actual staged Mini Program graph')
  assert.strictEqual(typeof require(temporary).TerraViewer.create, 'function')
  fs.writeFileSync(path.join(temporary, 'sdk/js/forbidden.js'), "require('../../adapters/webgl/terra_webgl_renderer')")
  assert.throws(() => moduleGraph(temporary, { invalid: 'sdk/js/forbidden.js' }), /Portable SDK must not depend on adapters/)
} finally { removeTree(temporary) }
console.log('SDK dependency boundaries, standalone package, browser and isolated worker passed')
