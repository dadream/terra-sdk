const assert=require('assert')
const {ImageryPreparation}=require('../reference/adapters/wasm/imagery_preparation')
const {projectedViewChange}=require('../reference/adapters/wasm/imagery_view_change')
const {ResourceLedger}=require('../reference/sdk/js/resources/resource_ledger')
const {holdMeshes,ownPayload}=require('../reference/sdk/js/resources/mesh_ownership')
const {TerrainWorkerHost,install:installWorker}=require('./reference/measurement_host_fixture')

const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
const descriptor={kind:'global-geodetic',matrix_level_offset:1,minimum_level:0,maximum_level:8,
  tile_size:256,level_zero_columns:2,level_zero_rows:1,bounds:[[-180,-90],[180,90]]}
const view=(revision,scale)=>({revision,viewRevision:revision,camera:{distance:100/scale},
  viewport:{width:400,height:400,fovRadians:1},snapshot:{projectionView:identity.map((v,i)=>i===0||i===5?scale:v)}})

function fixture(Preparation) {
  let now=0,disposed=0,holds=0,releases=0,reads=0,throwAt=Infinity
  const ledger=new ResourceLedger(4096),memory=new WebAssembly.Memory({initial:1,maximum:4})
  const resources=new Map(),draws=[]
  for(let id=1;id<=20;++id) {
    const offset=(id-1)*36
    new Float32Array(memory.buffer,offset,9).set([-.25,-.25,0,.25,-.25,0,0,.5,0])
    let gone=false
    const model={faces:new Uint32Array([0,1,2]),blocks:Array.from({length:128},()=>({faces:[0],du:[1,0,0],dv:[0,1,0]}))}
    Object.defineProperty(model,'positions',{get(){
      assert(!gone,'A projection checkpoint read a released source')
      if(++reads===throwAt)throw Error('Injected projection source failure')
      now+=.25
      return new Float32Array(memory.buffer,offset,9)
    }})
    resources.set(id,ownPayload({model},ledger.reserve('projection-fixture',36),36,()=>{gone=true;++disposed}))
    draws.push({resourceId:id,flags:0,origin:[0,0,0]})
  }
  const packet={frame:{sequence:1,projectionView:identity},draws,resources,
    updateState:{modelRevision:4},meshIdentity:draws.map(d=>d.resourceId).join(',')}
  const host=new Preparation({now:()=>now,manifest:{radius:6378000},holdSurface:source=>{
    ++holds;now+=1
    const release=holdMeshes(source.resources.values());let open=true
    return ()=>{if(open){open=false;++releases;release()}}
  }})
  host.lastPlanningFrame={projectionView:identity}
  const initial=view(10,.4)
  host.observeView(initial)
  const request={...initial,sequence:1,imagery:{descriptor,maximumTextures:16,targetPixelError:1.25}}
  const calls=[]
  host.planImagery=async(result,message)=>{++now;calls.push({result,message});return {pending:true}}
  return {host,packet,request,ledger,memory,calls,retire(){for(const r of resources.values())r.ownership.retire()},
    failNext(){throwAt=reads+1},stats:()=>({now,disposed,holds,releases,reads})}
}

module.exports=async function verifyProjectionBudget(Preparation=ImageryPreparation) {
  const f=fixture(Preparation),h=f.host
  const grants=[]
  h.imageryOutputWorkspace={grant(value){grants.push(value.id);return true}}
  f.request.outputGrant={id:1,bytes:64}
  try {
    const first=await h.prepareImagery(f.packet,f.request)
    assert(first.pending&&first.progress.stage==='projection','Projection entry did not return at its CPU budget')
    assert(Number.isFinite(first.cameraPlanAgeMs)&&first.cameraPlanAgeMs>=0)
    assert.strictEqual(first.settledRebases,0)
    assert.strictEqual(f.calls.length,0,'Unfinished projection entered Native planning')
    const firstMs=first.preparationWork.stages.entry
    f.retire();assert.strictEqual(f.stats().disposed,0,'A pending projection lost its source loan')
    f.memory.grow(1)
    const latest=view(11,2)
    h.observeView(latest)
    const replacement={...f.packet,resources:new Map(),draws:[],meshIdentity:'replacement',updateState:{modelRevision:99}}
    const next={...f.request,...latest,imagery:{...f.request.imagery,maximumTextures:23},
      outputGrant:{id:2,bytes:128},outputGranted:false}
    for(let i=0;i<128&&!f.calls.length;++i)await h.prepareImagery(replacement,next)
    assert.strictEqual(f.calls.length,1,'A moving camera restarted the owned projection forever')
    assert.strictEqual(h.projectionChange.revision,10,'The completed hint was relabeled as a newer pointer')
    assert.strictEqual(h.imageryJob.viewRevision,11,'A new Native epoch ignored the available current view')
    assert.strictEqual(f.calls[0].result.resources,f.packet.resources,'Frozen projection mixed a replacement source')
    assert.strictEqual(f.calls[0].result.frame.projectionView[0],2,'Native fitting used the old hint matrix')
    assert.strictEqual(f.calls[0].message.camera.distance,50)
    assert.strictEqual(f.calls[0].message.imagery.maximumTextures,23,'A frozen view retained old admission policy')
    assert.deepStrictEqual(grants,[1,2])
    assert.strictEqual(f.calls[0].message.outputGrant.id,2,'A frozen projection retained an obsolete allocation grant')
    assert(h.projectionChange.value.coarsening,'Memory growth lost required hint samples')
    assert(!h.imageryJob.coarsening,'A stale coarsening hint classified the newer Native view')
    assert.strictEqual(first.preparationWork.stages.entry,firstMs,'A later slice mutated a published statistic')
    assert(h.workStats.entrySlices>1&&h.workStats.projectionSlices>1)
    assert(h.workStats.entryMaximumMs<=4.25,'Projection exceeded its entry deadline by more than one bounded chunk')
    assert(h.workStats.projectionCpuMs<=h.workStats.stages.entry,'Hint detail exceeded its enclosing entry timing')
    assert.strictEqual(h.workStats.cpuMs,Object.values(h.workStats.stages).reduce((a,b)=>a+b,0),'Entry CPU was omitted or double counted')
    assert.strictEqual(f.stats().holds,1,'Each continuation acquired another complete source loan')
    assert.strictEqual(f.stats().releases,0,'The completed checkpoint did not transfer its loan to the epoch')
  } finally {h.clearPlanning();f.retire()}
  assert.strictEqual(f.stats().disposed,20)
  assert.strictEqual(f.stats().releases,1)
  assert.strictEqual(f.ledger.bytes,0)

  // The Worker pump resumes the SAME message after a view notification. Its
  // owned checkpoint may finish its captured view without a replacement RPC.
  const stream=fixture(Preparation)
  try {
    const first=await stream.host.prepareImagery(stream.packet,stream.request)
    assert(first.progress.stage==='projection')
    stream.retire();stream.memory.grow(1)
    stream.host.observeView(view(11,2))
    for(let i=0;i<128&&!stream.calls.length;++i)
      await stream.host.prepareImagery(stream.packet,stream.request)
    assert.strictEqual(stream.calls.length,1,'A view notification stranded the original projection stream')
    assert.strictEqual(stream.request.viewRevision,10,'Resumption mutated the original request identity')
    assert.strictEqual(stream.host.projectionChange.revision,10)
    assert.strictEqual(stream.host.imageryJob.viewRevision,11)
    assert.strictEqual(stream.calls[0].result.frame.projectionView[0],2)
    assert.strictEqual(stream.stats().holds,1)
  } finally {stream.host.clearPlanning();stream.retire()}
  assert.strictEqual(stream.ledger.bytes,0)
  assert.strictEqual(stream.stats().releases,1)

  const partial=fixture(Preparation)
  try {
    assert((await partial.host.prepareImagery(partial.packet,partial.request)).progress.stage==='projection')
    partial.retire();partial.host.observeView({revision:11})
    for(let i=0;i<128&&!partial.calls.length;++i)
      await partial.host.prepareImagery(partial.packet,partial.request)
    assert.strictEqual(partial.calls.length,1)
    assert.strictEqual(partial.host.imageryJob.viewRevision,10,'An incomplete notification fabricated a current Native view')
    assert.strictEqual(partial.calls[0].result.frame.projectionView[0],.4)
  } finally {partial.host.clearPlanning();partial.retire()}
  assert.strictEqual(partial.ledger.bytes,0)
  assert.strictEqual(partial.stats().releases,1)

  // Ownership permission ends when the basis/candidate changes. Without a
  // current snapshot, an old request must not create replacement work.
  for(const started of [false,true]) {
    const x=fixture(Preparation)
    try {
      if(started)assert((await x.host.prepareImagery(x.packet,x.request)).progress.stage==='projection')
      x.retire();x.host.observeView({revision:11})
      await assert.rejects(x.host.prepareImagery(x.packet,{...x.request,planId:7}),error=>error.superseded)
      assert(!x.host.projectionWork&&!x.host.imageryJob)
      assert.strictEqual(x.calls.length,0)
      assert.strictEqual(x.stats().holds,started?1:0,'An obsolete replacement acquired source ownership')
    } finally {x.host.clearPlanning();x.retire()}
    assert.strictEqual(x.ledger.bytes,0)
    assert.strictEqual(x.stats().releases,started?1:0)
  }

  const pumped=fixture(Preparation),originalHandle=TerrainWorkerHost.prototype.handle
  let installed,pumpCalls=0,viewSent=false,done,timer
  const terminal=new Promise((resolve,reject)=>{done=resolve;timer=setTimeout(()=>reject(Error('Owned projection Worker stream timed out')),1000)})
  const scope={postMessage(packet) {
    if(packet.progress&&!viewSent) {
      viewSent=true;pumped.retire();pumped.memory.grow(1)
      scope.onmessage({data:{type:'view',...view(11,2)}})
    }
    if(packet.id===91&&!packet.progress){clearTimeout(timer);done(packet)}
  }}
  TerrainWorkerHost.prototype.handle=async function(message) {
    installed=this
    if(!pumpCalls++) {
      this.now=pumped.host.now;this.holdSurface=pumped.host.holdSurface
      this.lastPlanningFrame=pumped.host.lastPlanningFrame;this.manifest=pumped.host.manifest
      this.observeView(pumped.request)
      this.planImagery=async(...args)=>{await pumped.host.planImagery(...args)
        return {imageryPlan:{draws:[],quality:{planningComplete:true}}}}
    }
    return this.prepareImagery(pumped.packet,message)
  }
  try {
    installWorker(scope)
    scope.onmessage({data:{...pumped.request,type:'imagery',id:91,stream:true}})
    const packet=await terminal
    assert(packet.value.imageryPlan&&packet.value.imageryPlan.quality.planningComplete,
      'The real Worker pump terminated an owned projection after a view notification')
    assert(viewSent&&pumpCalls>1)
    assert.strictEqual(installed.projectionChange.revision,10,'Worker relabeled the completed hint')
    assert.strictEqual(packet.value.viewRevision,11,'Worker started Native fitting on the obsolete hint view')
    assert.strictEqual(pumped.calls[0].result.frame.projectionView[0],2,'Worker relabeled a matrix instead of fitting the current view')
    assert.strictEqual(pumped.calls.length,1)
    assert.strictEqual(pumped.stats().holds,1)
    assert.strictEqual(pumped.stats().releases,1)
  } finally {
    clearTimeout(timer);TerrainWorkerHost.prototype.handle=originalHandle
    if(installed)installed.clearPlanning()
    pumped.host.clearPlanning();pumped.retire();scope.onmessage=null
  }
  assert.strictEqual(pumped.ledger.bytes,0)
  console.log('Projection stream: same RPC survives view notifications, real Worker pump fits the current view after its captured hint, obsolete replacements reject before borrowing and all loans release')

  for(const failure of ['cancel','discard','source']) {
    const x=fixture(Preparation)
    try {
      const message={...x.request,planId:failure==='discard'?7:undefined}
      const first=await x.host.prepareImagery(x.packet,message)
      assert(first.progress.stage==='projection')
      x.retire()
      if(failure==='source') {
        x.failNext()
        await assert.rejects(x.host.prepareImagery(x.packet,message),/Injected projection source failure/)
      } else if(failure==='discard')x.host.discardImageryCandidate(7)
      else x.host.clearPlanning()
      assert.strictEqual(x.host.projectionWork,null,'Cancelled projection retained a cursor')
      assert.strictEqual(x.calls.length,0)
      assert.strictEqual(x.stats().releases,1)
      assert.strictEqual(x.ledger.bytes,0)
    } finally {x.host.clearPlanning();x.retire()}
  }

  // Publication transfers the candidate's owner without changing its source
  // or restarting a suspended projection. A production reset cancels it.
  for(const transition of ['publish','reset']) {
    const x=fixture(Preparation),message={...x.request,planId:7}
    try {
      const first=await x.host.prepareImagery(x.packet,message)
      assert(first.progress.stage==='projection')
      x.retire()
      if(transition==='publish') {
        x.host.publishImageryCandidate(7)
        for(let i=0;i<128&&!x.calls.length;++i)
          await x.host.prepareImagery(x.packet,{...message,planId:undefined})
        assert.strictEqual(x.calls.length,1)
        assert.strictEqual(x.host.imageryJob.planId,0)
        assert.strictEqual(x.host.workStats.projectionStarts,1,'Publication restarted the owned checkpoint')
        assert.strictEqual(x.stats().holds,1,'Publication acquired a second source loan')
      } else {
        x.host.initializeProduction()
        assert.strictEqual(x.host.projectionWork,null)
        assert.strictEqual(x.calls.length,0)
        assert.strictEqual(x.stats().releases,1)
      }
    } finally {x.host.clearPlanning();x.retire()}
    assert.strictEqual(x.stats().disposed,20)
    assert.strictEqual(x.stats().releases,1)
    assert.strictEqual(x.ledger.bytes,0)
  }

  // A coarse or stalled host clock cannot turn missing-source traversal into
  // an unbounded callback. Count checkpoints independently from elapsed time.
  let flatPlans=0,flatHolds=0,flatReleases=0
  const flat=new Preparation({now:()=>0,holdSurface:()=>{++flatHolds;return ()=>++flatReleases}})
  flat.lastPlanningFrame={projectionView:identity}
  flat.planImagery=async()=>{++flatPlans;return {pending:true}}
  const empty={frame:{sequence:1,projectionView:identity},draws:Array.from({length:1024},(_,resourceId)=>({resourceId})),
    resources:new Map(),updateState:{modelRevision:1},meshIdentity:'missing'}
  const flatRequest={...view(1,1),sequence:1,imagery:{descriptor,maximumTextures:16,targetPixelError:1.25}}
  try {
    const first=await flat.prepareImagery(empty,flatRequest)
    assert(first.pending&&first.progress.stage==='projection','A flat clock disabled the operation ceiling')
    assert.strictEqual(flatPlans,0)
    for(let i=0;i<16&&!flatPlans;++i)await flat.prepareImagery(empty,flatRequest)
    assert.strictEqual(flatPlans,1)
    assert(flat.workStats.projectionSlices>=4)
    assert.strictEqual(flatHolds,1)
  } finally {flat.clearPlanning()}
  assert.strictEqual(flatReleases,1)

  // A detached view in the second chunk would silently discard the vertical
  // population and incorrectly accept horizontal-only coarsening.
  const memory=new WebAssembly.Memory({initial:1,maximum:3})
  new Float32Array(memory.buffer,0,9).set([-.25,-.25,0,.25,-.25,0,0,.5,0])
  const blocks=Array.from({length:32},(_,i)=>({faces:[0],du:i<16?[1,0,0]:[.5,0,0],dv:i<16?[0,.5,0]:[0,1,0]}))
  const model={faces:new Uint32Array([0,1,2]),blocks,get positions(){return new Float32Array(memory.buffer,0,9)}}
  const after=identity.slice();after[0]=.8;after[5]=1.2
  const task=projectedViewChange([{}],()=>model,{projectionView:identity},{projectionView:after})
  assert(!task.next().done);memory.grow(1)
  let result;do{result=task.next()}while(!result.done)
  assert.deepStrictEqual(result.value,{rebase:false,coarsening:false})
  const overflow={...model,blocks:[{faces:[0],du:[1e200,0,0],dv:[0,0,0]}]}
  const uncertain=projectedViewChange([{}],()=>overflow,{projectionView:identity},{projectionView:identity})
  do{result=uncertain.next()}while(!result.done)
  assert.deepStrictEqual(result.value,{rebase:true,coarsening:null},'An indeterminate density ratio accepted a stable projection')
  console.log('Projection budget: owned bounded slices, frozen source/view, current policy, Wasm growth, CPU accounting and cancel/discard/publish/reset/error cleanup passed')
}
if(require.main===module)module.exports().catch(error=>{console.error(error);process.exitCode=1})
