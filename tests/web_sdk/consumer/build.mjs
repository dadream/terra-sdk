import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const page = '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">' +
  '<div id="app"></div><pre id="report"></pre>'
const moduleScript = file => '<script type="module" src="./' + file + '"></script>'
const out = path.resolve('www/nested')
const sdk = path.resolve('node_modules/@terra/sdk')
const files = JSON.parse(fs.readFileSync(path.join(sdk, 'manifest.json'))).files
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
for (const [name, hash] of Object.entries(files)) {
  if (hash !== digest(path.join(sdk, name))) throw Error('Installed hash mismatch ' + name)
}
for (const mode of ['esm', 'iife', 'terrain']) {
  const dir = path.join(out,mode)
  fs.mkdirSync(dir,{recursive:true})
  for (const file of ['terra_worker.js', 'terra_sdk.wasm', mode === 'iife' ? 'terra_browser_bundle.js' : 'terra.mjs'])
    fs.copyFileSync(path.join(sdk,file),path.join(dir,file))
  fs.copyFileSync('browser.mjs',path.join(dir,'browser.mjs'))
  fs.writeFileSync(path.join(dir,'index.html'), page +
    (mode === 'iife' ? '<script src="./terra_browser_bundle.js"></script>' : '') + moduleScript('main.mjs'))
  fs.writeFileSync(path.join(dir,'main.mjs'),
    "import {run} from './browser.mjs'\n" +
    (mode === 'iife' ? 'const sdk = window.TerraWebSdk.viewer' : "import * as sdk from './terra.mjs'") +
    '\nrun(sdk, {' + mode + "(app){app.append(document.createElement('canvas'));return ()=>app.replaceChildren()}})\n")
}
const modes = ['esm', 'iife', 'example', 'terrain']
let webpackAssets
fs.writeFileSync(path.join(out,'esm/bootstrap.js'), "importScripts('./terra_worker.js')\n")
fs.writeFileSync(path.join(out,'esm/incompatible-worker.js'), "onmessage=()=>postMessage({type:'ready',protocol:-1})\n")
fs.writeFileSync(path.join(out,'esm/incompatible.wasm'), Buffer.from([0,97,115,109,1,0,0,0]))
fs.cpSync(sdk, path.join(out,'example'), {recursive:true})
if (!process.argv.includes('--browser-only')) {
  const {build} = await import('vite')
  const {default:webpack} = await import('webpack')
  fs.writeFileSync('index.html', page + moduleScript('frameworks.mjs'))
  await build({base:'./', build:{outDir:path.join(out,'vite')}})
  const root = path.join(out,'webpack')
  webpackAssets = await new Promise((resolve,reject) => {
    webpack({mode:'production', entry:'./frameworks.mjs',
      output:{path:root, filename:'app.js', assetModuleFilename:'assets/[name]-[contenthash][ext]'}},
    (err, stats) => {
      if (err || stats.hasErrors()) reject(err || Error(stats.toString({all:false,errors:true})))
      else resolve(stats.compilation.getAssets())
    })
  })
  fs.writeFileSync(path.join(root,'index.html'), page + moduleScript('app.js'))
  modes.push('vite','webpack')
}
const assets = {}
for (const mode of modes) {
  const dir = path.join(out,mode)
  const tree = fs.readdirSync(dir, {recursive:true,withFileTypes:true})
    .filter(row=>row.isFile()).map(row=>path.join(row.parentPath,row.name))
  assets[mode] = {}
  for (const name of ['terra_worker.js', 'terra_sdk.wasm']) {
    let file = tree.find(p=>digest(p)===files[name])
    // Webpack production runs its JS minimizer again on URL assets. Accept only
    // that recorded transformation of this exact installed worker, then load it.
    if (!file && mode === 'webpack' && name === 'terra_worker.js') {
      const matches = webpackAssets.filter(({info}) => info.minimized === true
        && info.sourceFilename && path.resolve(info.sourceFilename) === path.join(sdk,name))
      if (matches.length === 1) file = path.join(dir,matches[0].name)
    }
    if (!file) throw Error(mode + ': missing or altered ' + name)
    assets[mode][name] = {url:'/nested/'+mode+'/'+path.relative(dir,file),sha256:digest(file),
      sourceSha256:files[name]}
  }
}
fs.writeFileSync('assets.json', JSON.stringify(assets,null,2)+'\n')
