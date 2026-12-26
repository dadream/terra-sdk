const assert=require('assert')
const {ResourceLedger}=require('../reference/sdk/js/resources/resource_ledger')
const {preparePreviewBounds,releasePreviewBounds}=require('../reference/sdk/js/terrain/surface_preview_bounds')
const surface=require('../reference/sdk/js/terrain/terra_surface_plan')
const {projectionContext}=surface
const {AsyncGl,FakeCanvas,frame}=require('./support/webgl_fixture')
const {area}=require('./reference/surface_facing_contract')
const {transform}=require('../reference/sdk/js/math/projection')
const previewCharge=ledger=>{
  const total=ledger.ownerTotals['surface-preview-bounds']
  return total?total.resident:0
}

module.exports=function(Renderer) {
  const fixture=require('./reference/grid_surface_fixture')(12)
  const model=surface.prepareSurface(fixture.positions,fixture.uv,fixture.indices,0,fixture.indices.length)
  const geometry={model},ledger=new ResourceLedger(96)
  const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
  const context=m=>projectionContext({projectionView:m},{width:800,height:600})
  try {
    const revision=ledger.availabilityRevision
    let memo=preparePreviewBounds(geometry,ledger)
    assert(memo&&ledger.bytes===48&&ledger.disposableBytes===48)
    assert.strictEqual(preparePreviewBounds(geometry,ledger),memo,'An unchanged source repeated bounds preparation')
    assert.strictEqual(ledger.availabilityRevision,revision,'Optional preparation woke refused producers')
    let seed=854127,hidden=0,visible=0
    const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
    for(const scale of [0,6378000])for(let trial=0;trial<150;++trial) {
      const origin=[scale,scale*.4,-scale*.8]
      const m=identity.slice();m[0]=random()*2+.2;m[5]=random()*2+.2
      m[3]=random()*8-4;m[7]=random()*8-4;m[11]=random()*6-3
      m[12]=trial%3?(random()-.5)*.4:0;m[14]=trial%4 ? .15 : 0
      for(let row=0;row<4;++row)for(let axis=0;axis<3;++axis)m[row*4+3]-=m[row*4+axis]*origin[axis]
      const c=context(m),plain=surface.previewSurface(model,origin,c),cached=surface.previewSurface(model,origin,c,memo)
      assert.deepStrictEqual(cached,plain,'Whole-mesh rejection changed the live block mask')
      if(cached.visible) {++visible;assert.strictEqual(cached.pixelsPerUv,Infinity)}else ++hidden
      // Independent clipped polygons must never disappear behind this summary.
      if(trial%25===0)for(let f=0;f<model.faces.length;f+=3) {
        const clip=[0,1,2].map(j=>{const id=model.faces[f+j]*3
          return transform(m,[0,1,2].map(i=>fixture.positions[id+i]+origin[i]))})
        if(area(clip)<-1e-12)assert(cached.visible,'Cached bounds rejected a visible clipped triangle')
      }
    }
    assert(hidden>50&&visible>10)
    releasePreviewBounds(geometry)
    assert.strictEqual(ledger.bytes,0);assert.strictEqual(ledger.availabilityRevision,revision)
    // Instrument immutable values without altering them. A rejected complete
    // source must not revisit every block's spatial coordinates on display.
    let reads=0
    model.blocks=model.blocks.map(block=>({...block,get minimum(){++reads;return block.minimum}}))
    memo=preparePreviewBounds(geometry,ledger);reads=0
    const offscreen=identity.slice();offscreen[3]=5
    assert(!surface.previewSurface(model,[0,0,0],context(offscreen),memo).visible)
    assert.strictEqual(reads,0,'A cached whole-source rejection still scanned spatial blocks')
    assert(!surface.previewSurface(model,[0,0,0],context(offscreen)).visible)
    assert.strictEqual(reads,model.blocks.length)
    const inside=identity.slice();inside[0]=inside[5]=inside[10]=.2
    inside[3]=inside[7]=inside[11]=-.1
    const c=context(inside);let planeReads=0
    c.planes=c.planes.map(plane=>{
      const row=[]
      plane.forEach((value,index)=>Object.defineProperty(row,index,{get(){++planeReads;return value}}))
      return row
    })
    const accelerated=surface.previewSurface(model,[0,0,0],c,memo),cachedReads=planeReads
    planeReads=0
    assert.deepStrictEqual(accelerated,surface.previewSurface(model,[0,0,0],c))
    assert(cachedReads*4<planeReads,'Contained geometry repeated its enclosing planes for every block')

    const producer=ledger.reserve('fixture-real-producer',96)
    assert(producer&&geometry.previewBounds===null&&ledger.bytes===96,
      'Real production could not reclaim optional bounds')
    assert.strictEqual(memo.minimum,null);assert.strictEqual(memo.blocks,null)
    assert.strictEqual(preparePreviewBounds(geometry,ledger),null,'Optional bounds displaced a real producer')
    producer.release()
    memo=preparePreviewBounds(geometry,ledger)
    assert(memo&&ledger.bytes===48)
    const shifted=Float32Array.from(fixture.positions,(v,i)=>i%3===2?v+4:v)
    const next=surface.prepareSurface(shifted,fixture.uv,fixture.indices,0,fixture.indices.length)
    assert.strictEqual(next.layout,model.layout,'Fixture lost shared immutable UV layout')
    const view=identity.slice();view[11]=-4
    assert(surface.previewSurface(next,[0,0,0],context(view)).visible,'New relief fixture is not visible')
    assert.deepStrictEqual(surface.previewSurface(next,[0,0,0],context(view),memo),
      surface.previewSurface(next,[0,0,0],context(view)),'Another relief reused old spatial bounds')
    geometry.model=next
    const successor=preparePreviewBounds(geometry,ledger)
    assert(successor&&memo.minimum===null&&ledger.bytes===48)
    assert(successor.maximum[2]>successor.minimum[2]&&successor.minimum[2]>=4)
    releasePreviewBounds(geometry)
    for(const bad of [[],[null],model.blocks.slice(1),
      model.blocks.map((b,i)=>i?b:{...b,minimum:[NaN,0,0]}),
      model.blocks.map((b,i)=>i?b:{...b,maximum:[Infinity,0,0]}),
      model.blocks.map((b,i)=>i?b:{...b,minimum:[9,9,9],maximum:[1,1,1]})]) {
      geometry.model={...model,blocks:bad}
      assert.strictEqual(preparePreviewBounds(geometry,ledger),null)
      assert.strictEqual(ledger.bytes,0,'An unknown summary retained optional credit')
    }
    geometry.model={...model,get positions(){throw Error('Bounds read positions')},get uv(){throw Error('Bounds read UV')}}
    assert(preparePreviewBounds(geometry,ledger),'Metadata-only preparation required vertex arrays')
  } finally {releasePreviewBounds(geometry)}
  assert.strictEqual(ledger.bytes,0)
  if(Renderer)verifyRenderer(Renderer)
}

function verifyRenderer(Renderer) {
  const create=()=>{
    const gl=new AsyncGl(),r=new Renderer(new FakeCanvas(gl),{mode:'height',terrainBoundImagery:false,requestResources(){},requestRender(){},
      maximumResourceBytes:4*1024*1024,urlForTile:()=>null})
    r.textures.scheduler.pause()
    const draw={resourceId:1,textureResourceId:101,origin:[0,0,0],key:{level:0,i:1,j:0,k:0},
      fragment:0,texture:{level:0,matrix:0,row:0,column:0},firstIndex:0,indexCount:4,vertexCount:4}
    r.setMeshFrame({...frame(),sequence:1,coverageComplete:true},[draw],new Map([[1,
      {resourceId:1,positions:new Float32Array([-1,-1,0,1,-1,0,-1,1,0,1,1,0]),
        textureUv:new Float32Array([0,0,1,0,0,1,1,1])}]]),new Uint16Array([0,2,1,3]),{modelRevision:1})
    return {r,gl}
  }
  const pending=({r,gl})=>{
    for(let n=0;n<30;++n) {
      r.advanceResources()
      if(previewCharge(r.resourceLedger)===48)return
      gl.complete()
    }
    assert.fail('Resource clock did not prepare funded preview bounds')
  }
  for(const failure of [false,true]) {
    const host=create(),{r,gl}=host
    let retiredMemo
    try {
      pending(host)
      assert(r.pendingSubmission,'Bounds preparation depended on upload completion')
      if(failure)gl.error=0x0505
      gl.complete();r.advanceResources()
      if(failure)assert.strictEqual(previewCharge(r.resourceLedger),0,
        'Rejected GPU publication retained prepared bounds')
      else {
        const asset=r.geometry.get('mesh:1');assert(asset&&asset.previewBounds)
        const memo=retiredMemo=asset.previewBounds
        r.render()
        assert.strictEqual(asset.previewBounds,memo,'Display rebuilt spatial preparation')
      }
    } finally {r.destroy()}
    if(retiredMemo)assert.strictEqual(retiredMemo.minimum,null,'Geometry retirement retained the optional source summary')
    assert.strictEqual(r.resourceLedger.bytes,0,'Preview preparation leaked through geometry cancellation')
  }
  const host=create()
  try {pending(host)}finally{host.r.destroy()}
  assert.strictEqual(host.r.resourceLedger.bytes,0,'Pending upload cancellation retained preview credit')
}

if(require.main===module)module.exports(require('../reference/adapters/webgl/terra_webgl_renderer').TerraWebGlRenderer)
