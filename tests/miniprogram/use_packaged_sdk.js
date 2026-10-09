// Run the same behavioral contracts against the distributed, minified modules.
// Properties/exports must remain compatible, including Worker and renderer APIs.
const fs = require('fs')
const path = require('path')
const Module = require('module')
const root = path.resolve(__dirname, '../..')
const source = path.join(root, 'apps/miniprogram/utils') + path.sep
const packaged = path.join(root, 'workspace_old/package/miniprogram/utils')
const resolve = Module._resolveFilename
Module._resolveFilename = function (...args) {
  const file = resolve.apply(this, args)
  if (file.startsWith(source)) {
    const target = path.join(packaged, path.basename(file))
    if (!fs.existsSync(target)) throw new Error('Packaged SDK module missing: ' + path.basename(file))
    return target
  }
  return file
}
