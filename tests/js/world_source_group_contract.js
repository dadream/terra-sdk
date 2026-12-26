const assert=require('assert')
const {WorldDisplayPlan}=require('../reference/adapters/webgl/world_display_plan')
const {ResourceLedger}=require('../reference/sdk/js/resources/resource_ledger')

// The prepared cut declares immutable source strings independently of the
// display grouping. Transport offsets and visible image goals are not sources.
const sourceId=d=>[d.geometryKey,[d.sourceTexture.level,d.sourceTexture.matrix,
  d.sourceTexture.row,d.sourceTexture.column].join('/'),d.textureResourceId||0,
  d.resourceId||0,d.firstIndex,d.indexCount,d.vertexCount,d.flags||0,...d.origin].join(':')
function fixture() {
  let serializations=0
  const origin=()=>{
    const value=[0,0,0]
    Object.defineProperty(value,Symbol.iterator,{value(){++serializations;return Array.prototype[Symbol.iterator].call(this)}})
    return value
  }
  const draws=[]
  for(const id of [1,2])for(let i=0;i<100;++i)draws.push({geometryKey:'mesh:'+id,
    resourceId:id,textureResourceId:100+id,origin:origin(),flags:0,
    texture:{level:2,matrix:3,row:0,column:id},sourceTexture:{level:2,matrix:3,row:0,column:id},
    firstVertex:i*3,firstIndex:0,indexCount:3,vertexCount:3})
  const geometry=new Map()
  const renderer={renderDraws:draws,geometry:{get:id=>geometry.get(id),entries:new Map()},options:{},terrainBoundImagery:true,
    current:{imageryPlan:{quality:{planningComplete:true}}},cameraVersion:1,plannedCameraVersion:1,
    presentationBridges:[],resourceLedger:new ResourceLedger(),textures:{generation:1},partitionGeneration:1,
    requestResources(){throw Error('A display read started background preparation')},
    residentImageryDraw:(draw,tile)=>({...draw,texture:tile})}
  const world=new WorldDisplayPlan(renderer),cuts=new Map()
  for(const id of [1,2]) {
    const key='mesh:'+id,base=draws.find(d=>d.geometryKey===key)
    const asset={partitions:new Map()};geometry.set(key,asset);renderer.geometry.entries.set(key,{value:asset})
    cuts.set(key,{sources:new Set([sourceId(base)]),rows:[{...base}],coarsening:[]})
  }
  world.records.push({aliases:new Set([draws]),draws,cuts,coarseCuts:new Map()})
  return {draws,world,cuts,renderer,read(){serializations=0;const rows=world.read(draws);return {rows,serializations}}}
}

function preparedFixture() {
  const f=fixture(),ledger=f.renderer.resourceLedger,credit=ledger.reserve('fixture-world-work',16384)
  const job={camera:1,credit,used:0,outputs:new Set()}
  try {
    for(const [id,old]of f.cuts) {
      const rows=old.rows.map(d=>({...d,origin:Array.from(d.origin),texture:{...d.texture},sourceTexture:{...d.sourceTexture}}))
      f.cuts.set(id,f.world.ownCut(job,id,rows,old.sources,[],new Map(),bytes=>{job.used+=bytes}))
    }
  } catch(error) {for(const cut of job.outputs)cut.ownership.retire();throw error}
  finally {credit.release()}
  return f
}

module.exports=function() {
  {
    const f=preparedFixture(),owned=[...f.cuts.values()]
    try {
      const result=f.read()
      assert.strictEqual(result.rows.chosen.size,2)
      assert.strictEqual(result.serializations,0,'Prepared immutable source identity was reconstructed on the display clock')
      assert.strictEqual(f.renderer.resourceLedger.bytes,3072,'Source proof escaped the existing cut-header quote')
      for(const d of f.draws)d.origin[2]=5
      assert.strictEqual(f.read().rows.chosen.size,0,'Prepared identity hid a changed live source')
      for(const d of f.draws)d.origin[2]=0
      assert.strictEqual(f.read().serializations,0)
      // A submitted cut owns its proof until the final display borrower ends.
      f.world.commit(result.rows.chosen)
      f.world.releaseRecord(f.world.records[0])
      assert.strictEqual(f.renderer.resourceLedger.bytes,3072)
      assert(owned.every(cut=>cut.sourceDescriptor&&cut.sourceIdentity))
      f.world.records.push({aliases:new Set([f.draws]),draws:f.draws,cuts:new Map(),coarseCuts:new Map()})
      assert.strictEqual(f.read().serializations,0,'A pending target stopped borrowing a submitted source proof')
    } finally {f.world.clear()}
    assert.strictEqual(f.renderer.resourceLedger.bytes,0)
    assert(owned.every(cut=>cut.sourceDescriptor===null&&cut.sourceIdentity===null),
      'Retired source metadata retained a prepared row after the final borrower')
  }
  {
    const f=preparedFixture()
    try {
      f.world.records[0].coarseCuts=new Map(f.cuts);f.cuts.clear()
      assert.strictEqual(f.read().serializations,0,'A ready coarse cut lost its source proof')
    } finally {f.world.clear()}
    assert.strictEqual(f.renderer.resourceLedger.bytes,0)
  }
  const f=fixture(),first=f.read()
  assert.strictEqual(first.rows.chosen.size,2)
  assert(!first.rows.coveragePending)
  assert.strictEqual(first.serializations,2,'Duplicate cells serialized an unchanged terrain source on every row')
  assert.strictEqual(f.renderer.resourceLedger.bytes,0,'Source grouping acquired persistent storage')
  assert.strictEqual(f.world.stats.slices,0,'Display grouping advanced topology work')
  // Revalidation belongs to every read, even when the array and row identities
  // are unchanged. No descriptor memo may hide an in-place source replacement.
  for(const draw of f.draws)draw.origin[2]=5
  assert.strictEqual(f.read().rows.chosen.size,0,'A new origin inherited an old prepared source')
  for(const draw of f.draws)draw.origin[2]=0
  assert.strictEqual(f.read().rows.chosen.size,2)

  const changes=[
    d=>{++d.resourceId},d=>{++d.textureResourceId},d=>{++d.firstIndex},
    d=>{++d.indexCount},d=>{++d.vertexCount},d=>{d.flags=1},
    d=>{++d.origin[0]},d=>{++d.origin[1]},d=>{++d.origin[2]},
    d=>{d.origin.push(0)},d=>{++d.sourceTexture.level},d=>{++d.sourceTexture.matrix},
    d=>{++d.sourceTexture.row},d=>{++d.sourceTexture.column}
  ]
  for(const change of changes) {
    const {draws,read}=fixture();change(draws[1])
    const {rows}=read()
    assert(!rows.chosen.has('mesh:1'),'A distinct immutable source was merged with its neighbour')
    assert(rows.chosen.has('mesh:2')&&rows.coveragePending)
  }
  for(const field of ['flags','resourceId','textureResourceId']) {
    const f=fixture()
    for(const draw of f.draws)draw[field]=0
    for(const [id,cut]of f.cuts)cut.sources=new Set([sourceId(f.draws.find(d=>d.geometryKey===id))])
    f.draws[1][field]=undefined
    assert.strictEqual(f.read().rows.chosen.size,2,'Zero/absent identity normalization changed')
  }
  {
    const f=fixture()
    f.draws[1].firstVertex=999999
    f.draws[1].texture={level:3,matrix:4,row:1,column:3}
    assert.strictEqual(f.read().rows.chosen.size,2,'A transport offset or image goal changed immutable source scope')
    // A missing explicit source uses the drawn texture, exactly as the key
    // serialization does; coordinate-equal object copies still share a source.
    delete f.draws[2].sourceTexture
    assert.strictEqual(f.read().rows.chosen.size,2)
  }
  {
    const f=fixture();f.draws[1].firstIndex=3
    const cut=f.cuts.get('mesh:1');cut.sources.add(sourceId(f.draws[1]));cut.rows.push({...f.draws[1]})
    const {rows}=f.read()
    assert.strictEqual(rows.chosen.size,2)
    assert.strictEqual(rows.length,3,'A valid multi-source mesh lost part of its prepared cut')
    assert(!rows.coveragePending)
  }
  console.log('World source grouping: one serialization per repeated source, exact component scope, transport/goal independence and live revalidation passed')
}

if(require.main===module)module.exports()
