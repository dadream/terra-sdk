// Replay source contracts against the actual distributed, minified dependency graph.
const fs = require('fs')
const path = require('path')
const Module = require('module')
const root = path.resolve(__dirname, '../..')
const packaged = path.join(root, 'workspace_old/package/reference-miniprogram')
const resolve = Module._resolveFilename
Module._resolveFilename = function (...args) {
  const file = resolve.apply(this, args)
  const relative = path.relative(root, file).replace(/^tests\/reference\//, '')
  if (relative.startsWith('sdk/js/') || relative.startsWith('adapters/')) {
    const target = path.join(packaged, relative)
    if (!fs.existsSync(target)) throw new Error('Packaged SDK module missing: ' + relative)
    // Keep one module identity when workspace_old is a symlink into the test
    // data mount. Nested package requires already resolve to this real path;
    // returning the alias here duplicates singleton tokens such as TASK_WAIT.
    return fs.realpathSync(target)
  }
  return file
}
