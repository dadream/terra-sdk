'use strict'
const assert=require('assert'),fs=require('fs'),path=require('path'),crypto=require('crypto')
const {prepare}=require('../static_view/prepare')
const {inputSummary,validateNative}=require('../headless_scheduling/input_identity')
const {browserBundle,browserExports,workerExports}=require('../../../scripts/reference_sdk_modules')
const root=path.resolve(__dirname,'../../..')
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex')

module.exports=function prepareReplay(options,scene) {
  assert(options.navigationCase==='oblique-reverse'&&!options.trustedInput&&!options.cpuProfile&&
    !options.terrainUpstream&&!options.liveImagery&&!options.sdkSnapshot,
    'Input replay requires the isolated offline reverse diagnostic')
  const bytes=fs.readFileSync(path.resolve(options.inputReplaySource)),native=JSON.parse(bytes)
  const config=JSON.parse(fs.readFileSync(path.join(root,scene.caseFile)))
  assert(native.terrainIdentity===config.terrainIdentity&&native.scene.id===config.id&&
    JSON.stringify(native.scene.viewport)===JSON.stringify(config.viewport)&&
    native.scene.verticalFovRadians===config.verticalFovRadians,'Native source does not match this scene')
  assert(native.cleanup.nativeProcessesClosed&&native.cleanup.requests===0&&native.cleanup.sockets===0,
    'Native source capture was not closed')
  const backend=native.backends.find(b=>b.backend==='sdk')
  assert(backend&&backend.complete&&backend.nativeProcessClosed,'Native SDK source route is incomplete')
  const rows=backend.rows.filter(r=>r.type==='result').slice(17)
  assert(rows.length===17&&rows.every(r=>r.status==='ready'&&r.targetMet),'Incomplete frozen Native target route')
  const input=rows[0].resourceInput,summary=inputSummary(input)
  require('./input_replay').encode(input)
  for(const row of rows) {
    validateNative(row)
    assert.deepStrictEqual(inputSummary(row.resourceInput),summary,'Native metadata was not fixed')
  }
  assert.deepStrictEqual(rows[0].allKeys,rows[16].allKeys,'Frozen Native endpoint sets differ')
  const exports=WebAssembly.Module.exports(new WebAssembly.Module(fs.readFileSync(options.wasm))).map(row=>row.name)
  for(const name of ['test_replay_install','test_replay_status','test_replay_contexts'])
    assert(exports.includes(name),'Private replay Wasm export is missing: '+name)
  options.inputReplay={schema:'terra.web-lod-input-replay.v1',digest:summary.digest,counts:summary.counts,
    nativeReportSha256:sha(bytes),nativeBinarySha256:native.binarySha256,
    terrainIdentity:native.terrainIdentity,productTimingEligible:false}
  const extra={testAbi:'adapters/wasm/terra_abi.js'}
  const support=fs.readFileSync(path.join(root,'tests/benchmarks/navigation/input_replay.js'),'utf8')
  prepare(options,{...scene,scripts:{...scene.scripts,input_replay:'tests/benchmarks/navigation/input_replay.js'}})
  const folder=path.join(options.output,'site'),manifestPath=path.join(options.output,'inputs.json')
  const manifest=JSON.parse(fs.readFileSync(manifestPath))
  const assets={
    'sdk.js':browserBundle(root,{...browserExports,...extra}),
    'terra_worker.js':browserBundle(root,{...workerExports,...extra})+'\n'+support+
      '\nself.TerraInputReplay.installAbi(self.TerraWebSdk.testAbi.TerraAbi,'+JSON.stringify(input)+');\n'+
      'self.TerraInputReplay.installWorker(self.TerraWebSdk.worker.TerrainWorkerHost);\nself.TerraWebSdk.worker.install(self);\n',
    'lod-input.json':JSON.stringify(input),
    'native-source-report.json':bytes
  }
  for(const [name,value]of Object.entries(assets)) {
    fs.writeFileSync(path.join(folder,name),value)
    manifest.assets[name]={bytes:Buffer.byteLength(value),sha256:sha(value)}
  }
  manifest.inputReplay=options.inputReplay
  manifest.productionWasmSha256=sha(fs.readFileSync(path.join(root,'workspace_old/package/reference-miniprogram/wasm/terra_sdk.wasm')))
  fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2)+'\n')
}
