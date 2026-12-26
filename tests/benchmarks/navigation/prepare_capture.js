'use strict'
const fs=require('fs'),path=require('path'),assert=require('assert'),crypto=require('crypto')
const root=path.resolve(__dirname,'../../..'),{prepare}=require('../static_view/prepare')
module.exports=function prepareCapture(options,scene) {
  const {browserBundle,browserExports,workerExports}=require(path.join(root,'scripts/reference_sdk_modules'))
  assert(!options.inputReplaySource&&!options.liveImagery&&!options.terrainUpstream&&!options.sdkSnapshot&&!options.cpuProfile&&!options.tracePipeline,
   'Native input capture requires isolated offline live metadata, without replay/profile/snapshot overrides')
  const heightKeys=options.captureHeightKeys?JSON.parse(fs.readFileSync(options.captureHeightKeys)):[]
  assert(Array.isArray(heightKeys)&&heightKeys.length<=16&&heightKeys.every(key=>Array.isArray(key)&&key.length===4&&key.every((v,i)=>Number.isInteger(v)&&(i===0?v>=0&&v<=40:v>=-2147483648&&v<=2147483647))),'Invalid height ownership probe keys')
  const names=WebAssembly.Module.exports(new WebAssembly.Module(fs.readFileSync(options.wasm))).map(r=>r.name)
  for(const name of ['test_input_capture','test_input_height_state','test_input_height_fragment','test_replay_contexts'])
    assert(names.includes(name),'Private input capture symbol missing: '+name)
  prepare(options,{...scene,scripts:{...scene.scripts,input_replay:'tests/benchmarks/navigation/input_replay.js',input_capture:'tests/benchmarks/navigation/input_capture.js'}})
  const site=path.join(options.output,'site'),manifestFile=path.join(options.output,'inputs.json'),manifest=JSON.parse(fs.readFileSync(manifestFile))
  const extra={testAbi:'adapters/wasm/terra_abi.js'},support=fs.readFileSync(path.join(site,'input_replay.js'),'utf8')+'\n'+fs.readFileSync(path.join(site,'input_capture.js'),'utf8')
  const assets={'sdk.js':browserBundle(root,{...browserExports,...extra}),'terra_worker.js':browserBundle(root,{...workerExports,...extra})+'\n'+support+'\nself.TerraInputCapture.installWorker(self.TerraWebSdk.worker.TerrainWorkerHost);\nself.TerraWebSdk.worker.install(self);\n'}
  let source=fs.readFileSync(path.join(site,'experiment.js'),'utf8')
  const needles=['let viewer,','    const runtime=viewer.runtime,renderer=runtime.renderer,gl=renderer.gl',"        if(captureEndpoint)await captureEndpoint(status)",'      const deadline=performance.now()+2000']
  for(const needle of needles)assert(source.split(needle).length===2,needle)
  source=source.replace('let viewer,','let captureLease,viewer,')
   .replace(needles[1],needles[1]+"\n    captureLease=runtime.resourceLedger.reserve('test-terrain-input-capture',2*1024*1024)\n    check(captureLease,'Input capture scratch could not be funded')\n    report.inputMode='live-lod-input-capture-test-build';report.productTimingEligible=false")
   .replace(needles[2],"        if(['preparation','settlement'].includes(name)&&['ready','source-limited'].includes(status)) {\n          const abi=viewer.runtime.abi,heightKeys="+JSON.stringify(heightKeys)+"\n          row.nativeInputCapture=abi.isWorker?await abi.send({type:'test-input-capture',heightKeys}):window.TerraInputCapture.captureAt(abi,heightKeys)\n          check(row.nativeInputCapture.replayContexts===0,'Input capture accidentally armed a replay')\n        }\n"+needles[2])
   .replace(needles[3],"      if(captureLease){clean(()=>captureLease.release());captureLease=null}\n"+needles[3])
  assets['experiment.js']=source
  const sha=value=>crypto.createHash('sha256').update(value).digest('hex')
  for(const [name,value]of Object.entries(assets)){fs.writeFileSync(path.join(site,name),value);manifest.assets[name]={bytes:Buffer.byteLength(value),sha256:sha(value)}}
  manifest.inputCapture={productTimingEligible:false,sourceMetadataFrozen:false,maximumRows:16384,creditedScratchBytes:2*1024*1024,heightKeys,
    heightFragmentSchema:'terra.height-fragment.v1',maximumFragmentSamples:65536,
    scope:'Read-only complete current Native input and explicitly selected fragment samples at settled endpoints; linkage and canonical digest require independent validation.'}
  fs.writeFileSync(manifestFile,JSON.stringify(manifest,null,2)+'\n')
}
