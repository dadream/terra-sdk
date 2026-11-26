'use strict'
const assert=require('assert'),fs=require('fs'),path=require('path')
const {stage,verifyRelease}=require('../../scripts/stage_lightweight_sdk')
async function main() {
  const [wasm,out]=process.argv.slice(2)
  const version=await stage(wasm,out), current=path.join(out,'current'), manifest=verifyRelease(current)
  assert.strictEqual(fs.realpathSync(current),fs.realpathSync(version))
  const graph=Object.keys(manifest.files).filter(n=>n.startsWith('miniprogram/'))
  assert(!graph.some(n=>n.includes('terra_globe_runtime')||n.includes('worker_facade')||n.includes('terra_webgl_renderer')||n.includes('resource_ledger')||n.includes('terra_surface_plan')))
  assert(require(path.resolve(current,'miniprogram')).TerraViewer.create)
  const app=path.resolve(current,'miniprogram-demo')
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(app,'app.json'))).pages,['pages/globe/index','pages/planar/index'])
  assert.strictEqual(manifest.files['miniprogram-demo/wasm/terra_sdk.wasm'],manifest.files['web/terra_sdk.wasm'])
  for(const page of ['globe','planar']) {
    const file=path.join(app,'pages',page,'index.js'), loader=require('module').createRequire(file)
    for(const match of fs.readFileSync(file,'utf8').matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) loader.resolve(match[1])
  }
  const jsBytes=graph.filter(n=>n.endsWith('.js')).reduce((n,file)=>n+fs.statSync(path.join(version,file)).size,0)
  const wasmBytes=fs.statSync(wasm).size
  assert(jsBytes+wasmBytes<=350*1024,'Mini Program runtime exceeds 350 KiB: '+(jsBytes+wasmBytes))
  const broken=path.join(out,'bad.wasm');fs.writeFileSync(broken,'invalid')
  await assert.rejects(stage(broken,out))
  assert.strictEqual(verifyRelease(current).id,manifest.id)
  assert.strictEqual(await stage(wasm,out),version)
  console.log(JSON.stringify({abi:manifest.abi,protocol:manifest.protocol,sha256:manifest.id,miniFiles:graph.length,wasmBytes,minifiedMiniJs:jsBytes,coreBytes:jsBytes+wasmBytes,within350KiB:jsBytes+wasmBytes<=350*1024,
    miniRawBytes:graph.reduce((sum,n)=>sum+fs.statSync(path.join(version,n)).size,0)}))
}
main().catch(error=>{console.error(error);process.exitCode=1})
