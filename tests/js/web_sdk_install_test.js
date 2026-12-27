'use strict'

// Install the packed artifact in a new project. The consumer runs from its own
// directory, imports by package name and cannot fall back to the source tree.
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const {execFileSync} = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

function sha(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

async function consume() {
  const assert = (await import('node:assert/strict')).default
  const fs = (await import('node:fs')).default
  const {pathToFileURL} = await import('node:url')
  const path = (await import('node:path')).default
  const vm = await import('node:vm')
  const sdk = await import('@terra/sdk')
  assert.equal(globalThis.TerraWebSdk, undefined)
  const base = path.resolve('node_modules/@terra/sdk')
  const url = name => pathToFileURL(path.join(base, name)).href
  // Exercise the actual create() chain up to its first canvas access.
  class Probe extends sdk.TerraViewer {
    static createUnchecked(options) { return options }
  }
  const defaults = await Probe.create({})
  assert.equal(defaults.wasmUrl, url('terra_sdk.wasm'))
  assert.equal(defaults.workerUrl, url('terra_worker.js'))
  assert.equal((await Probe.create({workerUrl:null})).workerUrl, null)
  const custom = await Probe.create({workerUrl:'/custom/w.js', wasmUrl:'/custom/w.wasm'})
  assert.equal(custom.workerUrl, '/custom/w.js')
  assert.equal(custom.wasmUrl, '/custom/w.wasm')
  const wasm = new WebAssembly.Module(fs.readFileSync(new URL(defaults.wasmUrl)))
  assert(WebAssembly.Module.exports(wasm).some(entry => entry.name.startsWith('terra_')))
  const worker = {postMessage(){}, addEventListener(){}, close(){}}
  vm.runInNewContext(fs.readFileSync(new URL(defaults.workerUrl), 'utf8'), {self:worker})
  const self = {}
  vm.runInNewContext(fs.readFileSync(path.join(base,'terra_browser_bundle.js'), 'utf8'), {self})
  for (const api of [sdk, self.TerraWebSdk.imagery]) {
    const tile = {level:0,matrix:1,column:1,row:0}
    for (const [id,crs,z] of [['tianditu-img-c','EPSG:4490',0],['tianditu-img-w','EPSG:3857',1]]) {
      const source = api.resolveImageryProfile(id,'','','https://example.com')
      assert.equal(source.texture.crs,crs)
      assert.equal(source.resolveTile(tile),'https://example.com/terra/v1/imagery/tianditu/'+id.slice(9)+'/'+z+'/1/0.jpg')
    }
  }
  for (const name of ['TerraViewer', 'TerraViewerError', 'bindInteraction',
    'createTmsImagerySource', 'createWmtsImagerySource', 'createXyzImagerySource', 'createBingMapsImagerySource']) {
    assert.equal(typeof sdk[name], 'function', name)
    assert.equal(typeof self.TerraWebSdk.viewer[name], 'function', name)
  }
}

function typecheck(cwd, required) {
  let ts
  try { ts = require(process.env.TERRA_TYPESCRIPT || 'typescript') }
  catch (err) {
    if (required || process.env.TERRA_TYPESCRIPT || err.code !== 'MODULE_NOT_FOUND') throw err
    return 'skipped (compiler missing)'
  }
  const file = path.join(cwd, 'consumer.mts')
  fs.writeFileSync(file, [
    "import { TerraViewer, bindInteraction, createXyzImagerySource, createBingMapsImagerySource, resolveImageryProfile, type ViewerCreateOptions } from '@terra/sdk'",
    "const controller = new AbortController()",
    "await createBingMapsImagerySource({id:'sat', signal:controller.signal,",
    "  metadata:async ({signal}) => (await fetch('/metadata', {signal})).json()})",
    "const canvas = document.createElement('canvas')",
    "const imagery = createXyzImagerySource({id:'satellite', url:'/tiles/{z}/{x}/{y}.png'})",
    "const options: ViewerCreateOptions = {canvas, mode:'globe', viewport:{width:800,height:600}, imagery}",
    'const viewer = await TerraViewer.create(options)',
    "viewer.imagery.setSource(resolveImageryProfile('tianditu-img-c', '', '', location.origin))",
    "viewer.imagery.setSource(resolveImageryProfile('tianditu-img-w', '', '', location.origin))",
    "viewer.imagery.setSource(false)",
    "// @ts-expect-error Only false disables imagery.",
    "viewer.imagery.setSource(true)",
    'const binding = bindInteraction(viewer, canvas)',
    'binding.destroy()',
    'await viewer.destroy()',
    '// @ts-expect-error A boolean cannot configure a Worker URL.',
    'await TerraViewer.create({...options, workerUrl:true})', ''
  ].join('\n'))
  const program = ts.createProgram([file], {strict:true, noEmit:true, types:[],
    target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.NodeNext, moduleResolution:ts.ModuleResolutionKind.NodeNext})
  const diagnostics = ts.getPreEmitDiagnostics(program)
  if (diagnostics.length) throw Error(ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName:name=>name, getCurrentDirectory:()=>cwd, getNewLine:()=>'\n'
  }))
  return ts.version
}

function check(release, typescript) {
  const manifest = JSON.parse(fs.readFileSync(path.join(release, 'release_manifest.json')))
  const tar = path.join(release, manifest.npm_archive)
  assert.equal(sha(tar), manifest.npm_sha256)
  const cwd = fs.mkdtempSync(path.join(process.env.TERRA_CONSUMER_TEMP || release,'.consumer-'))
  const run = (cmd, args) => execFileSync(cmd, args, {cwd, timeout:60000, stdio:'inherit',
    env:{...process.env, NODE_PATH:'', NODE_OPTIONS:'', npm_config_update_notifier:'false'}})
  try {
    fs.writeFileSync(path.join(cwd,'package.json'), '{"private":true,"type":"module"}\n')
    run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund',
      '--no-package-lock', '--cache', path.join(cwd, 'cache'), tar])
    const installed = path.join(cwd, 'node_modules/@terra/sdk')
    assert.equal(fs.realpathSync(installed), installed)
    const web = JSON.parse(fs.readFileSync(path.join(installed, 'manifest.json')))
    assert.equal(web.version, manifest.sdk_version)
    assert.deepEqual(fs.readdirSync(installed).sort(), ['manifest.json',...Object.keys(web.files)].sort())
    for (const [file, hash] of Object.entries(web.files)) assert.equal(sha(path.join(installed,file)), hash, file)
    fs.writeFileSync(path.join(cwd,'consumer.mjs'), 'await (' + consume.toString() + ')()\n')
    run(process.execPath, ['consumer.mjs'])
    console.log(JSON.stringify({installed:manifest.npm_archive, typescript:typecheck(cwd, typescript),
      sha256:manifest.npm_sha256}))
  } finally {
    fs.rmSync(cwd, {recursive:true, force:true})
  }
}

check(fs.realpathSync(process.argv[2]), process.argv.includes('--require-typescript'))
