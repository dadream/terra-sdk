const assert=require('assert')
const {FakeGl,FakeCanvas,frame}=require('./support/webgl_fixture')
const {textureKeyString:key}=require('../reference/sdk/js/core/terra_globe_common')
const {descendantTextureTile,ancestorUvTransform}=require('../reference/sdk/js/imagery/terra_texture_tiles')

// Check command UVs, live residency and endpoint ownership through the real
// draw planner. Reusing one synchronous lookup must not become a frame cache.
module.exports=function(Renderer) {
  const root={level:0,matrix:1,row:0,column:0}
  const parent=descendantTextureTile(root,1,1,0),cell=descendantTextureTile(parent,2,1,3)
  let now=0,plan
  const gl=new FakeGl(),r=new Renderer(new FakeCanvas(gl),{mode:'height',scheduledImagery:true,
    terrainBoundImagery:false,textureTransitionMs:100,textureClock:()=>now,
    requestResources(){},requestRender(){},maximumResourceBytes:4*1024*1024,
    textureDescriptor:{kind:'global-geodetic',matrix_level_offset:1,maximum_level:8,
      tile_size:16,level_zero_columns:2,level_zero_rows:1},urlForTile:()=>null})
  const seed=tile=>{
    const texture={tile:key(tile)}
    assert(r.textures.cache.set(key(tile),{texture,image:{},width:16,height:16},1364))
    r.textures.availableKeys.add(key(tile))
    return texture
  }
  const state=(a,b=a,alpha=1)=>({cell,a,b,alpha,goal:1,at:now})
  const current={resourceId:1,textureResourceId:101,geometryKey:'mesh:1',origin:[0,0,0],
    key:{level:0,i:1,j:0,k:0},fragment:0,texture:cell,firstVertex:0,vertexCount:4,firstIndex:0,indexCount:4}
  try {
    r.textures.scheduler.pause()
    r.setMeshFrame(Object.assign(frame(),{sequence:1,coverageComplete:true}),[current],new Map([[1,
      {resourceId:1,positions:new Float32Array([-1,-1,0,1,-1,0,-1,1,0,1,1,0]),
        textureUv:new Float32Array([0,0,1,0,0,1,1,1])}]]),new Uint16Array([0,2,1,3]),{modelRevision:1})
    for(let i=0;i<100&&!r.renderedSurface;++i){r.advanceResources();r.render(false)}
    assert(r.renderedSurface,'Fixture geometry was not prepared')
    r.setMode('texture');r.plannedCameraVersion=r.cameraVersion
    r.measureDraw=()=>({visible:true});r.measureTextureDraw=()=>.5
    r.textures.coverageTiles.forEach(seed)
    const rootTexture=r.textures.cache.entries.get(key(root)).value.texture
    const parentTexture=seed(parent),cellTexture=seed(cell)
    const row={...r.current.draws[0],texture:cell,sourceTexture:cell}
    let draws=[row],gets=0
    r.worldDisplay.read=()=>draws
    const retain=r.surfaceCommands.retain
    r.surfaceCommands.retain=function(renderer,next){plan=next;return retain.call(this,renderer,next)}
    const get=r.textures.cache.get
    r.textures.cache.get=function(id){++gets;return get.call(this,id)}
    const submit=(draw,prior,missing=0)=>{
      draws=[Object.freeze(draw)]
      r.presentation.cells=new Map(prior?[[key(cell),prior]]:[])
      gets=0;r.renderSurface(true)
      assert.strictEqual(plan.commands.length,1)
      assert.strictEqual(r.qualityStats.missingCount,missing)
      return plan.commands[0]
    }
    const bound=(binding,tile,texture)=>{
      assert.strictEqual(binding.texture,texture)
      assert.deepStrictEqual(binding.resolvedTile,tile)
      for(const [name,value]of Object.entries(ancestorUvTransform(cell,tile)))
        assert.strictEqual(binding[name],value,'Command lost its cell-relative '+name)
    }
    let command=submit(row)
    bound(command.binding,cell,cellTexture)
    bound(command.oldBinding,cell,cellTexture)
    assert.strictEqual(gets,1,'A stable cell repeated the same asset lookup')
    // Numerically equal endpoint copies are ordinary publication payloads.
    command=submit(row,state({...cell}))
    bound(command.binding,cell,cellTexture)
    assert.strictEqual(gets,1,'Copied endpoints defeated command-local reuse')
    command=submit({...row,imageryTarget:{...cell}},state({...cell}))
    bound(command.binding,cell,cellTexture)
    assert.strictEqual(gets,1,'An equal requested cell repeated the UV rebase')

    command=submit({...row,imageryTarget:parent,imageryHandover:true})
    bound(command.binding,parent,parentTexture)
    assert.strictEqual(gets,1,'A ready handoff was rebound within the same command')
    command=submit({...row,imageryTarget:parent})
    bound(command.binding,parent,parentTexture)

    command=submit(row,state(root))
    bound(command.binding,cell,cellTexture);bound(command.oldBinding,root,rootTexture)
    assert.strictEqual(command.alpha,0)
    assert.strictEqual(gets,3,'A new fade lost its two ordered endpoint touches')
    assert.deepStrictEqual([...r.presentedTextures.keys()].sort(),[key(root),key(cell)].sort(),
      'A zero-weight destination lost its GPU ownership')
    assert.strictEqual([...r.textures.cache.entries.keys()].pop(),key(root),'Fade changed the last LRU endpoint')
    now=25
    command=submit({...row,imageryTarget:root,imageryHandover:true},state(root,cell,.5))
    bound(command.binding,cell,cellTexture);bound(command.oldBinding,root,rootTexture)
    assert.strictEqual(command.alpha,.5)
    assert.strictEqual([...r.textures.cache.entries.keys()].pop(),key(root),'Reversal changed endpoint LRU order')

    command=submit({...row,imageryPublicationState:{ready:false}})
    bound(command.binding,root,rootTexture)
    // A subsequent command must see a new physical image at the same tile ID.
    const replacement=seed(cell)
    command=submit(row,state(cell));bound(command.binding,cell,replacement)
    assert.strictEqual(gets,1)
    r.textures.cache.delete(key(cell));r.textures.availableKeys.delete(key(cell))
    command=submit(row,state(cell));bound(command.binding,parent,parentTexture)
    // The submitted cell is still a lookup candidate after forced retirement;
    // one failed probe precedes the resident parent's one successful lookup.
    assert.strictEqual(gets,2,'An ordinary ancestor was rebound to the same cell')
    r.textures.cache.entries.get(key(parent)).value.texture=null
    command=submit(row,state(parent));bound(command.binding,root,rootTexture)
    r.textures.cache.entries.get(key(root)).value.texture=null
    command=submit(row,undefined,1)
    assert.strictEqual(command.binding.kind,'missing')
    assert.strictEqual(command.binding.texture,r.fallbackTexture)
    assert.strictEqual(r.qualityStats.missingCount,1)
  } finally {
    r.destroy()
    assert.strictEqual(r.resourceLedger.bytes,0,'Command-local bindings retained resource credit')
  }
}

if(require.main===module)module.exports(require('../reference/adapters/webgl/terra_webgl_renderer').TerraWebGlRenderer)
