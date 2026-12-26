#!/bin/bash
# The immutable verified tree already contains SDK, Wasm and the two-page
# example. Publish one relative link so host and container see the same files.
set -euo pipefail
ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT_DIR"
mountpoint -q viewer_verify_output
ls -A viewer_verify_output >/dev/null
mkdir -p workspace_old/package
node - <<'JS'
const fs = require('fs'), path = require('path')
const {verifyRelease} = require('./scripts/stage_lightweight_sdk')
const release = fs.realpathSync('viewer_verify_output/lightweight_batch/verified-release')
const manifest = verifyRelease(release)
const wasm = manifest.files['web/terra_sdk.wasm']
if (!wasm || ['miniprogram', 'miniprogram-demo'].some(entry =>
  manifest.files[entry+'/wasm/terra_sdk.wasm'] !== wasm))
  throw Error('Expected the same Wasm in Web, Mini Program SDK and demo')
const dir = fs.realpathSync('workspace_old/package')
if (![release,dir].every(name => name.startsWith(fs.realpathSync('viewer_verify_output') + path.sep)))
  throw Error('Release outside the verified output mount')
const active = path.join(dir, 'lightweight')
const links = ['miniprogram', 'miniprogram-demo']
for (const name of [active,...links.map(name => path.join(dir,name))]) {
  const current = fs.lstatSync(name,{throwIfNoEntry:false})
  if (current && !current.isSymbolicLink()) throw Error('Refusing to replace an existing package directory: '+name)
}
function point(name, target) {
  const temp = name + '.next-' + process.pid
  fs.symlinkSync(target, temp)
  try { fs.renameSync(temp, name) }
  finally { fs.rmSync(temp, {force:true}) }
}
for (const name of links) point(path.join(dir,name), 'lightweight/'+name)
point(active, path.relative(dir, release))
console.log('Mini Program SDK and demo verified',manifest.id,wasm)
JS
