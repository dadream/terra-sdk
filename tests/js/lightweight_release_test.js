'use strict'
const assert=require('assert'),fs=require('fs'),path=require('path')
const {stage,verifyRelease,webSizeReport,browser,worker}=require('../../scripts/stage_lightweight_sdk')
const {moduleGraph}=require('../../scripts/sdk_modules')
function checkMemberPooling() {
  const {poolPropertyNames}=require('../../scripts/miniprogram_bundle')
  const isolated='"probe": function (x) { return x.diagnosticValue }'
  const source=`const modules={${isolated},read(A) {
    const data={diagnosticValue:A,otherValue:2}
    data.diagnosticValue+=data.otherValue
    return [data.diagnosticValue,data.diagnosticValue,data?.diagnosticValue,data['diagnosticValue'],
            'diagnosticValue',data.otherValue,data.otherValue,data.otherValue]
  }}`
  const pooled=poolPropertyNames(source,{memberLimit:1, isolatedModules:new Set(['probe'])})
  assert(pooled.includes(isolated))
  assert(pooled.includes('diagnosticValue:A'))
  assert(pooled.includes('data?.diagnosticValue'))
  assert(pooled.includes('data.otherValue'))
  assert(!pooled.includes('data.diagnosticValue'))
  const execute=code=>require('vm').runInNewContext(code+';JSON.stringify(modules.read(3))')
  assert.strictEqual(execute(pooled),execute(source))
}
function section(id,data) {
  const header=[id]
  for(let length=data.length; ; length>>>=7) {
    if(length<128) {header.push(length);break}
    header.push((length&127)|128)
  }
  return Buffer.concat([Buffer.from(header),data])
}
async function checkDownloadBound(version,wasmBytes) {
  const data=fs.readFileSync(path.join(version,'web/terra_sdk.wasm'))
  const transport={fetch(url,options) {
    assert.strictEqual(options.maxBytes,Math.max(180*1024,wasmBytes))
    return {promise:Promise.resolve({status:200,data})}
  }}
  for(const [file,entries] of [['terra_browser_bundle.js',browser],['terra_worker.js',worker]]) {
    // Exercise each minified transport, as in use_packaged_globe.js.
    const ids=[...moduleGraph(path.resolve(__dirname,'../..'),entries).keys()].sort((a,b)=>a.localeCompare(b))
    const source=fs.readFileSync(path.join(version,'web',file),'utf8')
    const self={addEventListener(){},postMessage(){},close(){}}
    require('vm').runInNewContext(source.replace('global.TerraWebSdk=','global.load=r;global.TerraWebSdk='),{self})
    const {loadTerrainWasm}=self.load(ids.indexOf('adapters/browser/transport.js'))
    assert.strictEqual(await loadTerrainWasm(transport,'/terrain.wasm'),data)
  }
}
async function checkSizeAndExports(wasm,out) {
  // A custom section leaves the ABI intact and crosses both size references.
  const original=fs.readFileSync(wasm), padded=path.join(out,'padded.wasm')
  const bytes=Buffer.concat([original,section(0,Buffer.alloc(650*1024))])
  fs.writeFileSync(padded,bytes)
  const version=await stage(padded,path.join(out,'padded'))
  verifyRelease(version)
  assert(!fs.existsSync(path.join(version,'miniprogram-demo')))
  const stray=path.join(version,'web/.npmrc')
  fs.writeFileSync(stray,'unexpected')
  assert.throws(()=>verifyRelease(version),/Unexpected SDK file/)
  fs.unlinkSync(stray)
  verifyRelease(version)
  const report=webSizeReport(version)
  assert.strictEqual(report.wasmBytes,bytes.length)
  assert.strictEqual(report.sizeReferenceBytes,650*1024)
  assert.strictEqual(report.wasmSizeReferenceBytes,150*1024)
  assert.strictEqual(report.withinSizeReference,false)
  assert.strictEqual(report.wasmWithinSizeReference,false)
  await checkDownloadBound(version,bytes.length)

  // A valid Wasm module can export one memory under 25 different terra_ names.
  const exports=[25], excessive=path.join(out,'excessive.wasm')
  for(let i=0;i<25;++i) exports.push(7,...Buffer.from('terra_'),65+i,2,0)
  fs.writeFileSync(excessive,Buffer.concat([original.subarray(0,8),section(5,Buffer.from([1,0,1])),
    section(7,Buffer.from(exports))]))
  await assert.rejects(stage(excessive,out),/fewer than 25 terra_ exports/)
}
async function main() {
  checkMemberPooling()
  const [wasm,out]=process.argv.slice(2)
  const version=await stage(wasm,out,{withDemo:true}), current=path.join(out,'current'), manifest=verifyRelease(current)
  assert.strictEqual(fs.realpathSync(current),fs.realpathSync(version))
  const graph=Object.keys(manifest.files).filter(n=>n.startsWith('miniprogram/'))
  assert(!graph.some(n=>n.includes('terra_globe_runtime')||n.includes('worker_facade')||n.includes('terra_webgl_renderer')||n.includes('resource_ledger')||n.includes('terra_surface_plan')))
  assert(require(path.resolve(current,'miniprogram')).TerraViewer.create)
  const common=require(path.resolve(current,'miniprogram/sdk/js/core/viewer_common.js'))
  for (const key of ['fnv1a64','validateRecordPayload']) assert.strictEqual(typeof common[key],'function')
  const license=fs.readFileSync(path.resolve(__dirname,'../../sdk/LICENSE'))
  for (const target of ['web','miniprogram']) {
    assert.deepStrictEqual(fs.readFileSync(path.join(current,target,'LICENSE')),license)
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(current,target,'package.json'))).license,'MIT')
    assert(!fs.existsSync(path.join(current,target,'NOTICE')))
  }
  const app=path.resolve(current,'miniprogram-demo')
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(app,'app.json'))).pages,['pages/globe/index','pages/planar/index'])
  assert.strictEqual(manifest.files['miniprogram-demo/wasm/terra_sdk.wasm'],manifest.files['web/terra_sdk.wasm'])
  for(const page of ['globe','planar']) {
    const file=path.join(app,'pages',page,'index.js'), loader=require('module').createRequire(file)
    for(const match of fs.readFileSync(file,'utf8').matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) loader.resolve(match[1])
  }
  const jsBytes=graph.filter(n=>n.endsWith('.js')).reduce((n,file)=>n+fs.statSync(path.join(version,file)).size,0)
  const wasmBytes=fs.statSync(wasm).size
  const sizeReferenceBytes=512*1024
  await checkDownloadBound(version,wasmBytes)
  await checkSizeAndExports(wasm,out)
  const broken=path.join(out,'bad.wasm');fs.writeFileSync(broken,'invalid')
  await assert.rejects(stage(broken,out))
  assert.strictEqual(verifyRelease(current).id,manifest.id)
  assert.strictEqual(await stage(wasm,out,{withDemo:true}),version)
  console.log(JSON.stringify({abi:manifest.abi,protocol:manifest.protocol,sha256:manifest.id,web:webSizeReport(version),miniFiles:graph.length,wasmBytes,minifiedMiniJs:jsBytes,coreBytes:jsBytes+wasmBytes,sizeReferenceBytes,withinSizeReference:jsBytes+wasmBytes<=sizeReferenceBytes,
    miniRawBytes:graph.reduce((sum,n)=>sum+fs.statSync(path.join(version,n)).size,0)}))
}
main().catch(error=>{console.error(error);process.exitCode=1})
