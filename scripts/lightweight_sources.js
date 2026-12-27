'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const {moduleGraph} = require('./sdk_modules')
const {browser, worker, mini, checkPackageInput} = require('./stage_lightweight_sdk')

const root = path.resolve(__dirname, '..')
const wasm = 'adapters/wasm/lightweight'

function read(file) {
  const location = path.join(root, file)
  if (!location.startsWith(root + path.sep) || fs.realpathSync(location) !== location)
    throw Error('Unexpected SDK input: ' + file)
  return fs.readFileSync(location)
}

function wasmSources() {
  // Start at the compiled translation units. Only follow SDK and quoted
  // includes. Toolchain headers come from Emscripten itself.
  const sources = new Set()
  function visit(name) {
    if (sources.has(name)) return
    if (!/^(sdk\/(src|include)|adapters\/wasm\/lightweight)\//.test(name))
      throw Error('Unexpected lightweight Wasm source: ' + name)
    sources.add(name)
    const text = read(name).toString()
    for (const [, local, system] of text.matchAll(/^\s*#\s*include\s*(?:"([^"]+)"|<(terra\/[^>]+)>)/gm)) {
      visit(local ? path.posix.join(path.posix.dirname(name), local) : 'sdk/include/' + system)
    }
  }
  const list = 'sdk/cmake/LightweightSources.cmake'
  const units = /set\(TERRA_LIGHTWEIGHT_SOURCES\s+([^)]+)\)/.exec(read(list).toString())[1].trim().split(/\s+/)
  for (const name of units) visit('sdk/src/' + name + '.cpp')
  for (const name of ['terra.cpp', 'surface_geometry.cpp']) visit(wasm + '/' + name)
  return [...sources, list, wasm + '/CMakeLists.txt', 'adapters/wasm/clock.js'].sort()
}

function stageSources(destination, version, {withMini = true, withNative = true} = {}) {
  const groups = {
    wasm: wasmSources(),
    native: ['sdk/lightweight/CMakeLists.txt', 'sdk/lightweight/context.hpp', 'sdk/lightweight/exports.txt', 'sdk/lightweight/README.md',
      'sdk/lightweight/consumer/CMakeLists.txt', 'sdk/lightweight/consumer/main.c', 'sdk/lightweight/consumer/main.cpp'],
    build: ['scripts/stage_lightweight_sdk.js', 'scripts/lightweight_web_files.json',
      'scripts/sdk_modules.js', 'scripts/miniprogram_bundle.js', 'scripts/minify_sdk_package.js'],
    public: ['docs/public/QUICKSTART.md', 'docs/public/API_REFERENCE.md', 'docs/public/ARCHITECTURE.md',
      'docs/public/DATA_AND_IMAGERY.md', 'docs/public/RELEASE_NOTES.md',
      'sdk/js/api/terra_viewer.d.ts', 'examples/browser/example.html', 'examples/browser/README.md']
  }
  if (!withNative) delete groups.native
  for (const [name, entries] of Object.entries(withMini ? {browser, worker, mini} : {browser, worker}))
    groups[name] = [...moduleGraph(root, entries).keys()].sort()

  const files = {}
  function write(name, data) {
    checkPackageInput(name, data)
    const file = path.join(destination, name)
    fs.mkdirSync(path.dirname(file), {recursive:true})
    fs.writeFileSync(file, data, {flag:'wx'})
    files[name] = crypto.createHash('sha256').update(data).digest('hex')
  }
  for (const file of [...new Set(Object.values(groups).flat())].sort()) write(file, read(file))
  write('LICENSE', read('sdk/LICENSE'))
  write('CMakeLists.txt', [
    'cmake_minimum_required(VERSION 3.16)',
    'project(TerraSdk VERSION ' + version + ' LANGUAGES C CXX)',
    'set(TERRA_BUILD_BATCH_CONTRACT OFF CACHE BOOL "Repository-only tests")',
    'if(EMSCRIPTEN)', '    add_subdirectory(adapters/wasm/lightweight)',
    'else()', withNative ? '    add_subdirectory(sdk/lightweight)' :
      '    message(FATAL_ERROR "Use emcmake for this Web source distribution")', 'endif()', ''
  ].join('\n'))
  write('README.md', [
    '# Terra SDK ' + version + ' lightweight sources', '',
    'Build with CMake 3.16+, Emscripten 3.1.5, Node.js 24, Acorn 8 and Terser 5.',
    'The JavaScript build requires acorn and terser in the Node module search path.',
    'The generated SDK has no runtime npm dependencies.', '',
    '    emcmake cmake -S . -B build -DCMAKE_BUILD_TYPE=Release',
    '    cmake --build build --target terra_batch',
    '    node scripts/stage_lightweight_sdk.js build/adapters/wasm/lightweight/terra_batch.wasm dist',
    '    cd dist/current/web',
    '    npm pack --offline --ignore-scripts', '',
    ...(withNative ? ['Build the optional native preview with a C++14 compiler.', '',
    '    cmake -S . -B native -DCMAKE_BUILD_TYPE=Release',
    '    cmake --build native',
    '    cmake --install native --prefix "$PWD/install" --component TerraLightweight', '',
    'See sdk/lightweight/README.md for native usage.'] : []),
    'Start with [the integration guide](docs/public/QUICKSTART.md).',
    'See examples/browser/README.md for the Web API.',
    ...(withMini ? ['The Mini Program runtime is staged beside the Web SDK.'] : []),
    'See sources.json for build inputs and SHA-256 hashes.', ''
  ].join('\n'))
  write('sources.json', JSON.stringify({version, groups, files}, null, 2) + '\n')
  return Object.keys(files)
}

module.exports = {stageSources}
