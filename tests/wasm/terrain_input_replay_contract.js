const assert=require('assert'),fs=require('fs'),path=require('path')
const {TerraAbi}=require('../../adapters/wasm/terra_abi')
const loader=require('../../adapters/wasm/terra_wasm')
const replay=require('../benchmarks/navigation/input_replay')
const {inputSummary}=require('../benchmarks/headless_scheduling/input_identity')
const {ResourceLedger}=require('../../sdk/js/resources/resource_ledger')
const manifest={formatVersion:1,patchDimension:64,transform:'cylindrical',heightScale:1/512,
  minimumU:-180,minimumV:-90,maximumU:180,maximumV:90,radius:6378000,
  texture:{kind:'global-geodetic',matrix_level_offset:0,minimum_level:0,maximum_level:8,
    tile_size:256,level_zero_columns:2,level_zero_rows:1,bounds:[[-180,-90],[180,90]]}}
const budget={maximumChangeCount:32,maximumPriorityUpdateCount:256,maximumElapsedMs:0}
const empty={schema:'terra.lod-input.v1',availableRoots:[],availableDetails:[],unavailableDetails:[],heightRanges:[]}
const root=fs.readFileSync(path.join(__dirname,'../../testdata/miniprogram/golden/globe_root_0_record.bin'))
const initialize=abi=>{
  abi.loadManifest(manifest);abi.setViewport(640,360,Math.PI/4);abi.setGlobeTarget(0,0)
  abi.setCamera({distance:20000000,tiltRadians:0,yawRadians:0,targetHeightMeters:0})
}
function advance(abi) {
  for(let n=0;n<1000;++n){const value=abi.heightSlice(8*1024*1024,()=>abi.advanceTerrain(1,budget));if(!value.heightPending)return value}
  assert.fail('Real height work did not terminate')
}
function submit(abi,request){abi.submitRecord(request.kind,request.key,root)}
const inputOf=value=>value.selectionReceipt.input
const semantic=value=>{
  // The two actual instances have different lifetime owners. Preserve every
  // Native operation, input, membership and numerical field in the comparison.
  const result={...value,selectionReceipt:{...value.selectionReceipt}}
  delete result.selectionReceipt.ownerGeneration
  return result
}

async function main() {
  const privateBytes=fs.readFileSync(process.argv[2]),productBytes=fs.readFileSync(process.argv[3])
  const productExports=WebAssembly.Module.exports(new WebAssembly.Module(productBytes)).map(v=>v.name)
  const privateExports=WebAssembly.Module.exports(new WebAssembly.Module(privateBytes)).map(v=>v.name)
  assert(!productExports.some(name=>name.startsWith('test_replay_')),'Replay symbols entered the SDK product')
  assert(productExports.every(name=>privateExports.includes(name)),'Private build replaced a product API')
  const module=await loader.instantiateTerraWasmBytes(privateBytes),product=await loader.instantiateTerraWasmBytes(productBytes)
  const live=new TerraAbi(module),reference=new TerraAbi(product)
  try {
    initialize(live);initialize(reference)
    assert.deepStrictEqual(semantic(advance(live)),semantic(advance(reference)),'Unarmed bridge changed Native semantics')
    const request=live.getRequests().find(r=>r.kind===1)
    submit(live,request);submit(reference,request)
    assert.deepStrictEqual(semantic(advance(live)),semantic(advance(reference)),'Unarmed record production differs from the shipped SDK')
    assert.strictEqual(module.call('test_replay_contexts'),0)
  } finally {live.destroy();reference.destroy()}

  const ledger=new ResourceLedger(2*1024*1024),credit=ledger.reserve('test-terrain-input-replay',2*1024*1024)
  const abi=new TerraAbi(module);let restore
  try {
    initialize(abi);advance(abi)
    const requests=abi.getRequests().filter(r=>r.kind===1)
    assert.strictEqual(requests.length,8)
    const keys=requests.map(r=>[r.key.level,r.key.i,r.key.j,r.key.k])
    const input={...empty,availableRoots:keys,heightRanges:keys.map(k=>k.concat(-3.5,12.25))}
    const wire=replay.encode(input),expected=inputSummary(input)
    assert.throws(()=>replay.encode({...input,availableRoots:keys.concat([keys[0]])}),/Duplicate/)
    assert.throws(()=>replay.encode({...input,heightRanges:[keys[0].concat(NaN,2)]}),/height/)
    const install=bytes=>{
      const pointer=module.alloc(bytes.byteLength)
      try{module.refreshMemory().bytes.set(bytes,pointer);return module.call('test_replay_install',abi.context,pointer,bytes.byteLength)}
      finally{module.free(pointer)}
    }
    const malformed=[wire.slice(),wire.slice(0,-1),wire.slice(),wire.slice(),wire.slice()]
    new DataView(malformed[0].buffer).setUint32(0,0,true)
    new DataView(malformed[2].buffer).setUint32(8,16385,true)
    malformed[3].copyWithin(40,24,40)
    new DataView(malformed[4].buffer).setFloat64(malformed[4].byteLength-8,Infinity,true)
    for(const bytes of malformed){assert.strictEqual(install(bytes),1);assert.strictEqual(module.call('test_replay_contexts'),0)}
    // An admitted, unpublished plan must keep its operation boundary.
    const packet=abi.heightSlice(8*1024*1024,()=>abi.prepareMeshFrame(1,budget))
    assert(!packet.heightPending&&packet.nativePlan)
    assert.strictEqual(install(wire),2,'A pending mesh plan permitted input replacement')
    abi.discardMeshPlan(packet.nativePlan)
    restore=replay.installAbi(TerraAbi,input)
    assert.strictEqual(abi.testInstallReplayInput(),0)
    assert.strictEqual(module.call('test_replay_contexts'),1)
    assert.strictEqual(abi.testInstallReplayInput(),1,'Installed replay was silently replaced')
    let value=advance(abi)
    assert.deepStrictEqual(inputOf(value),expected)
    assert(abi.getRequests().some(r=>r.kind===1),'Frozen availability fabricated missing record bodies')
    submit(abi,requests[0]);value=advance(abi)
    assert.deepStrictEqual(inputOf(value),expected,'Real production changed frozen selection metadata')
    assert(abi.recordPayloadBytes()>0&&abi.getRequests().some(r=>r.kind===1),
      'Replay bypassed actual decoding or missing-data requests')
    const status=abi.testReplayStatus()
    assert(status.entries>=status.selections&&status.selections>0&&status.checks===2*status.selections&&status.drift===0)
    assert(status.nativeBytes>0&&status.nativeBytes<credit.bytes)
    // Source reset and context destruction retire every private reference.
    abi.loadManifest(manifest)
    assert.strictEqual(abi.testReplayStatus().armed,0)
    assert.strictEqual(module.call('test_replay_contexts'),0)
    assert.strictEqual(abi.testInstallReplayInput(),0)
  } finally {
    abi.destroy();if(restore)restore();credit.release()
  }
  assert.strictEqual(module.call('test_replay_contexts'),0)
  assert.strictEqual(ledger.bytes,0)
  console.log('Private input replay: product parity, malformed input rollback, idle barrier, real production, exact consumed metadata and complete teardown passed')
}
main().catch(error=>{console.error(error);process.exitCode=1})
