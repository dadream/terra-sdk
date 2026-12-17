// The globe and resident-submit contracts span two products. Keep the
// reference SDK's strict resolver for the shared, distributed modules.
// Only the lightweight classes below live exclusively in the Web bundle.
'use strict'
const fs = require('fs')
const path = require('path')
const Module = require('module')
const {browser, verifyRelease} = require('../../scripts/stage_lightweight_sdk')
const {moduleGraph} = require('../../scripts/sdk_modules')
const root = path.resolve(__dirname, '../..')
const release = process.env.LIGHTWEIGHT_TEST_RELEASE || path.join(root, 'viewer_verify_output/lightweight_batch/verified-release')
verifyRelease(release)
const modules = [...moduleGraph(root, browser).keys()].sort((a,b) => a.localeCompare(b))
const packaged = fs.readFileSync(path.join(release, 'web/terra_browser_bundle.js'), 'utf8')
const host = {}
// Expose only the bundled loader to this test. No source factories or
// fallback implementations are supplied when a packaged class is missing.
new Function('self', packaged.replace('global.TerraWebSdk=', 'global.load=r;global.TerraWebSdk='))(host)
if (typeof host.load !== 'function') throw Error('Missing Web module loader')
const web = new Map()
for (const name of ['runtime/lightweight_viewer', 'terrain/terrain_navigation', 'terrain/terrain_scene']) {
  const file = 'sdk/js/' + name + '.js'
  const id = modules.indexOf(file)
  if (id < 0) throw Error('Missing Web module ' + file)
  web.set(path.join(root, file), host.load(id))
}
const resolve = Module._resolveFilename, load = Module._load
require('./use_packaged_sdk')
Module._load = function (request, parent, isMain) {
  if (request.startsWith('.')) {
    const id = resolve.call(this, request, parent, isMain)
    if (web.has(id)) return web.get(id)
  }
  return load.apply(this, arguments)
}
