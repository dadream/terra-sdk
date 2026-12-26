const assert=require('assert'),fs=require('fs'),path=require('path'),vm=require('vm'),crypto=require('crypto')
const {TerraAbi}=require('../reference/adapters/wasm/terra_abi')
const loader=require('../reference/adapters/wasm/terra_wasm')
const replay=require('../benchmarks/navigation/input_replay')
const capture=require('../benchmarks/navigation/input_capture')
const {inputSummary}=require('../benchmarks/headless_scheduling/input_identity')
const {ResourceLedger}=require('../reference/sdk/js/resources/resource_ledger')
const manifest={formatVersion:1,patchDimension:64,transform:'cylindrical',heightScale:1/512,
  minimumU:-180,minimumV:-90,maximumU:180,maximumV:90,radius:6378000,
  texture:{kind:'global-geodetic',matrix_level_offset:0,minimum_level:0,maximum_level:8,
    tile_size:256,level_zero_columns:2,level_zero_rows:1,bounds:[[-180,-90],[180,90]]}}
const budget={maximumChangeCount:32,maximumPriorityUpdateCount:256,maximumElapsedMs:0}
const empty={schema:'terra.lod-input.v2',availableRoots:[],availableDetails:[],unavailableDetails:[],heightRanges:[]}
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
  assert(!productExports.includes('test_input_capture'),'Capture symbol entered the SDK product')
  assert(!productExports.includes('test_input_height_state'),'Height-state capture entered the SDK product')
  assert(!productExports.includes('test_input_height_fragment'),'Height-fragment capture entered the SDK product')
  assert(productExports.every(name=>privateExports.includes(name)),'Private build replaced a product API')
  const module=await loader.instantiateTerraWasmBytes(privateBytes),product=await loader.instantiateTerraWasmBytes(productBytes)
  const live=new TerraAbi(module),reference=new TerraAbi(product)
  try {
    initialize(live);initialize(reference)
    assert.throws(()=>capture.capture(live),/unavailable/)
    const first=advance(live)
    assert.deepStrictEqual(semantic(first),semantic(advance(reference)),'Unarmed bridge changed Native semantics')
    const captured=capture.capture(live),saved=JSON.stringify(captured)
    assert.deepStrictEqual(inputSummary(captured.input),inputOf(first),'Captured metadata differs from consumed input')
    for(const name of ['selectionCallId','recordRevision','heightRevision','controllerGeneration'])
      assert.strictEqual(captured[name],first.selectionReceipt[name],'Capture lost Native operation linkage: '+name)
    // Execute the actual concatenated Worker support, including its IIFE
    // boundaries; parsing each source separately misses concatenation failures.
    const scope={}
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../benchmarks/navigation/input_replay.js'),'utf8')+'\n'+
      fs.readFileSync(path.join(__dirname,'../benchmarks/navigation/input_capture.js'),'utf8'),
      {self:scope,Uint8Array,DataView})
    class Host {handle(message){return message.type}}
    scope.TerraInputCapture.installWorker(Host)
    const host=new Host();host.abi=live
    const workerCapture=host.handle({type:'test-input-capture',heightKeys:[]})
    assert.strictEqual(JSON.stringify(workerCapture.input),JSON.stringify(captured.input))
    assert.strictEqual(workerCapture.replayContexts,0)
    assert.strictEqual(host.handle({type:'ordinary-product-message'}),'ordinary-product-message')
    const needed=module.call('test_input_capture',live.context,0,0),guard=module.alloc(needed+8)
    try {
      module.refreshMemory().bytes.fill(0xa5,guard,guard+needed+8)
      assert.strictEqual(module.call('test_input_capture',live.context,guard,needed-1),needed)
      assert(module.refreshMemory().bytes.subarray(guard,guard+needed+8).every(value=>value===0xa5),
        'A short capture destination was modified')
      assert.strictEqual(module.call('test_input_capture',0,guard,needed),0)
    }finally{module.free(guard)}
    const request=live.getRequests().find(r=>r.kind===1)
    submit(live,request);submit(reference,request)
    const second=advance(live)
    assert.deepStrictEqual(semantic(second),semantic(advance(reference)),'Capture changed Native production/selection semantics')
    const next=capture.capture(live)
    assert.deepStrictEqual(inputSummary(next.input),inputOf(second))
    for(const pending of live.getRequests().filter(r=>r.kind===1)) {submit(live,pending);submit(reference,pending)}
    const rooted=advance(live)
    assert.deepStrictEqual(semantic(rooted),semantic(advance(reference)),'Range-owner capture changed the complete root operation')
    const complete=capture.capture(live),row=complete.input.heightRanges[0]
    assert(row,'Complete root fixture has no captured range')
    const probed=capture.captureAt(live,[row.slice(0,4)]).heightStates[0]
    assert(probed.rangeMatches,'Range-owner probe lost its consumed interval')
    if(!probed.producerRevisionCurrent)
      assert(rooted.budgetExhausted&&rooted.pendingPriorityUpdateCount>0,'New height production was not exposed as pending selection work')
    assert.strictEqual(probed.fragmentMask&probed.validMask,probed.validMask,'Complete root lacks a valid fragment')
    for(const fragment of probed.fragments) {
      const bytes=Buffer.alloc(16+4*fragment.samples.length)
      bytes.writeUInt32LE(fragment.dimension,0);bytes.writeUInt32LE(fragment.samples.length,4);bytes.writeDoubleLE(fragment.heightScale,8)
      fragment.samples.forEach((value,i)=>bytes.writeInt32LE(value,16+4*i))
      const hash=crypto.createHash('sha256').update('terra.height-fragment.v1\0').update(bytes).digest('hex')
      assert.strictEqual(fragment.sampleDigest,hash,'Native fragment digest differs from independent complete sample encoding')
      assert.strictEqual(fragment.sampleCount,(fragment.dimension+1)*(fragment.dimension+2)/2)
      assert.deepStrictEqual(fragment.key,row.slice(0,4))
      for(const name of ['selectionCallId','recordRevision','heightRevision','controllerGeneration'])
        assert.strictEqual(fragment[name],complete[name],'Fragment capture lost operation linkage')
    }
    const sample=probed.fragments[0],args=[live.context,...sample.key,sample.fragment]
    const fragmentBytes=module.call('test_input_height_fragment',...args,0,0),fragmentGuard=module.alloc(fragmentBytes+8)
    try {
      module.refreshMemory().bytes.fill(0xa5,fragmentGuard,fragmentGuard+fragmentBytes+8)
      assert.strictEqual(module.call('test_input_height_fragment',...args,fragmentGuard,fragmentBytes-1),fragmentBytes)
      assert(module.refreshMemory().bytes.subarray(fragmentGuard,fragmentGuard+fragmentBytes+8).every(value=>value===0xa5))
      assert.strictEqual(module.call('test_input_height_fragment',...args,fragmentGuard,fragmentBytes),fragmentBytes)
      const copied=module.refreshMemory().bytes.slice(fragmentGuard,fragmentGuard+fragmentBytes)
      assert.deepStrictEqual(capture.decodeFragment(copied),sample)
      const bad=copied.slice();new DataView(bad.buffer).setInt32(152,2147483647,true)
      assert.throws(()=>capture.decodeFragment(bad),/interval/)
      assert.strictEqual(module.call('test_input_height_fragment',live.context,...sample.key,2,0,0),0)
      assert.strictEqual(module.call('test_input_height_fragment',0,...sample.key,sample.fragment,0,0),0)
    }finally{module.free(fragmentGuard)}
    assert.strictEqual(JSON.stringify(captured),saved,'Capture retained borrowed Native arrays')
    assert.strictEqual(module.call('test_replay_contexts'),0)
  } finally {live.destroy();reference.destroy()}

  const ledger=new ResourceLedger(2*1024*1024),credit=ledger.reserve('test-terrain-input-replay',2*1024*1024)
  const abi=new TerraAbi(module);let restore
  try {
    initialize(abi);advance(abi)
    const requests=abi.getRequests().filter(r=>r.kind===1)
    assert.strictEqual(requests.length,8)
    const keys=requests.map(r=>[r.key.level,r.key.i,r.key.j,r.key.k])
    const input={...empty,availableRoots:keys,heightRanges:keys.map(k=>k.concat(0,-3.5,12.25))}
    const wire=replay.encode(input),expected=inputSummary(input)
    assert.throws(()=>replay.encode({...input,availableRoots:keys.concat([keys[0]])}),/Duplicate/)
    assert.throws(()=>replay.encode({...input,heightRanges:[keys[0].concat(0,NaN,2)]}),/height/)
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
    const captured=capture.capture(abi)
    assert.deepStrictEqual(inputSummary(captured.input),expected)
    const encoded=replay.encode(captured.input)
    assert.deepStrictEqual(encoded,wire,'Captured input did not roundtrip to canonical replay bytes')
    const capturePacket=new Uint8Array(encoded.byteLength+32),captureView=new DataView(capturePacket.buffer)
    capturePacket.set(encoded.subarray(0,24));capturePacket.set(encoded.subarray(24),56)
    captureView.setUint32(0,0x54494332,true)
    for(const [i,name]of ['selectionCallId','recordRevision','heightRevision','controllerGeneration'].entries()) {
      captureView.setUint32(24+i*8,captured[name]%4294967296,true)
      captureView.setUint32(28+i*8,Math.floor(captured[name]/4294967296),true)
    }
    assert.deepStrictEqual(capture.decode(capturePacket),captured)
    const badCaptures=[capturePacket.slice(),capturePacket.slice(0,-1),capturePacket.slice(),capturePacket.slice(),capturePacket.slice(),capturePacket.slice()]
    new DataView(badCaptures[0].buffer).setUint32(0,0,true)
    new DataView(badCaptures[2].buffer).setUint32(8,16385,true)
    badCaptures[3].copyWithin(72,56,72)
    new DataView(badCaptures[4].buffer).setFloat64(capturePacket.byteLength-8,NaN,true)
    new DataView(badCaptures[5].buffer).setUint32(28,2097152,true)
    for(const bytes of badCaptures)assert.throws(()=>capture.decode(bytes),/capture|Duplicate|height/)
    assert(abi.getRequests().some(r=>r.kind===1),'Frozen availability fabricated missing record bodies')
    submit(abi,requests[0]);value=advance(abi)
    assert.deepStrictEqual(inputOf(value),expected,'Real production changed frozen selection metadata')
    assert(abi.recordPayloadBytes()>0&&abi.getRequests().some(r=>r.kind===1),
      'Replay bypassed actual decoding or missing-data requests')
    const status=abi.testReplayStatus()
    assert(status.entries>=status.selections&&status.selections>0&&status.checks===2*status.selections&&status.drift===0)
    assert(status.nativeBytes>0&&status.nativeBytes<credit.bytes)
    // Source reset and context destruction retire every private reference.
    const savedCapture=JSON.stringify(captured)
    abi.loadManifest(manifest)
    assert.strictEqual(JSON.stringify(captured),savedCapture,'Source reset mutated an owned input capture')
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
