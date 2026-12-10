'use strict'
const assert=require('node:assert/strict')
const {TerrainScene}=require('../../sdk/js/terrain/terrain_scene')
const finish=iterator=>{for(;;){const row=iterator.next();if(row.done)return row.value}}
const images={},source={},rootKey='imagery/1/0/0/0'
const texture=key=>({key,kind:'texture',bytes:1024})
const binding=key=>({texture:key,rect:[1,1,0,0]})
const scene=Object.assign(Object.create(TerrainScene.prototype),{
  imageryVersion:1,images,serial:100,maximumTiles:128,
  adapter:{source:{level_zero_rows:1,level_zero_columns:1}},
  snapshot:{projectionView:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]},
  pipeline:{maximumConcurrentRequests:6,maximumGpuBytes:1024*1024,maximumSurfaceGpuBytes:1024*1024,maximumGeometryBytes:512*1024,
    maximumTextureBytes:512*1024,sources:new Map([[images,{entries:new Map()}]])}
})
const p=scene.pipeline
p.rootCut={spec:{resources:[texture(rootKey)]}}
const geom={key:'position/1',kind:'buffer',bytes:1024}
const draws=Array.from({length:60},(_,slot)=>({slot,positions:geom.key,uv:'uv',visible:true,worldOrigin:[slot/60,0,0],
  bindings:Array(4).fill(binding('imagery/1/8/0/'+slot))}))
const target={images,source,revision:1,viewVersion:2,draws,tiles:new Set(draws.map(d=>d.bindings[0].texture.slice(10))),
  resources:[geom,...draws.map(d=>texture(d.bindings[0].texture))],imageryError:1.2}
p.displayedCut={spec:{...target,draws:draws.map(d=>({...d,bindings:Array(4).fill(binding(rootKey))})),
  resources:[geom,texture(rootKey)],tiles:new Set(['0/0/0'])}}
for(let wave=1;wave<=2;wave++){
  const tiles=finish(scene.firstDetailTiles(target,24,true));assert.equal(tiles.size,24)
  const next=finish(scene.focusCut(target,tiles,false))
  assert(next)
  assert.equal(next.imageryError,null,'Partial wave claimed final precision')
  assert.equal(next.fade,false)
  assert(next.draws.every(d=>!d.previous))
  assert.equal(next.draws.filter(d=>d.bindings[0].texture!==rootKey).length,wave*24)
  p.displayedCut={spec:next}
}

// Only entirely uncovered local parent regions may receive a temporary
// ancestor. A known fine child cannot be overwritten by that parent, and
// the remaining root regions may be refined one geographic group at a time.
{
  p.maximumTextureBytes=512*1024
  scene.texture=(_,key)=>texture(key)
  const rows=Array.from({length:12},(_,slot)=>({slot,positions:geom.key,uv:'uv',visible:true,imageryMask:1,
    worldOrigin:[slot/12,0,0],bindings:Array(4).fill(binding('imagery/1/4/0/'+slot))}))
  const exact={...target,draws:rows,resources:[geom,...rows.map(d=>texture(d.bindings[0].texture))],
    imageryCoherence:{coherent:true,uniformLevel:4,overlaps:0}}
  const shown=rows.map((d,i)=>({...d,bindings:Array(4).fill(i===0?d.bindings[0]:binding(rootKey))}))
  p.displayedCut={spec:{...exact,draws:shown,resources:[geom,texture(rows[0].bindings[0].texture),texture(rootKey)]}}
  const preview=finish(scene.localGapCut(exact,new Set()))
  assert(preview&&preview.localGapPreview&&preview.imageryError===null)
  assert.equal(preview.draws[0].bindings[0].texture,rows[0].bindings[0].texture)
  assert(preview.draws.slice(1,4).every(d=>d.bindings[0].texture===rootKey),'Ancestor overlapped existing detail')
  assert(preview.draws.slice(4,8).every(d=>d.bindings[0].texture==='imagery/1/2/0/1'))
  assert(preview.draws.slice(8).every(d=>d.bindings[0].texture==='imagery/1/2/0/2'))
  const wave=finish(scene.focusCut(exact,new Set(['4/0/4']),false,true))
  assert(wave&&wave.imageryError===null)
  assert(wave.draws.slice(4,8).every((d,i)=>d.bindings[0].texture===rows[i+4].bindings[0].texture))
  assert(wave.draws.slice(8).every(d=>d.bindings[0].texture===rootKey),'A root group waited for the entire viewport')
  // Oblique demand has no uniform level. Parent coverage is selected from
  // each geographic target, without covering an existing fine neighbor.
  exact.imageryCoherence={coherent:true,uniformLevel:null,minimumLevel:4,maximumLevel:5}
  for(let i=8;i<12;++i) {
    const key='imagery/1/5/0/'+(24+i)
    exact.draws[i]={...exact.draws[i],bindings:Array(4).fill(binding(key))}
    exact.resources.push(texture(key))
  }
  const mixed=finish(scene.localGapCut(exact,new Set()))
  assert(mixed?.localGapPreview)
  assert.equal(mixed.draws[0].bindings[0].texture,rows[0].bindings[0].texture)
  assert.equal(mixed.draws[8].bindings[0].texture,'imagery/1/3/0/8')
}
assert.equal(finish(scene.firstDetailTiles(target,24,true)),null,'Last bounded wave must publish exact target')
p.maximumTextureBytes=1024
assert.equal(finish(scene.focusCut(target,new Set(['8/0/59']),false)),null,'Partial wave exceeded handoff capacity')
console.log('Progressive closed cuts preserve ancestors, advance independently, and reject undersized handoff')

// Geographic replacement groups are indivisible even when request priority
// names just one of the four child tiles. A different parent can advance in
// a later wave without sharing any domain with the first.
{
  p.maximumTextureBytes=512*1024
  const parents=['imagery/1/1/0/0','imagery/1/1/0/1']
  const rows=[]
  for(let g=0;g<2;++g)for(let q=0;q<4;++q){
    const slot=rows.length,z=2,y=q>>1,x=2*g+q%2
    rows.push({slot,positions:geom.key,uv:'uv',visible:true,imageryMask:1,
      worldOrigin:[slot/8,0,0],bindings:Array(4).fill(binding('imagery/1/'+z+'/'+y+'/'+x))})
  }
  const exact={...target,draws:rows,resources:[geom,...rows.map(d=>texture(d.bindings[0].texture))],
    imageryCoherence:{coherent:true,uniformLevel:2,overlaps:0}}
  p.displayedCut={spec:{...exact,draws:rows.map((d,i)=>({...d,bindings:Array(4).fill(binding(parents[i>>2]))})),
    resources:[geom,...parents.map(texture)]}}
  const partial=finish(scene.focusCut(exact,new Set(['2/0/0']),false))
  assert(partial&&partial.imageryCoherence.coherent)
  assert.equal(partial.imageryError,null)
  assert(partial.draws.slice(0,4).every((d,i)=>d.bindings[0].texture===rows[i].bindings[0].texture))
  assert(partial.draws.slice(4).every(d=>d.bindings[0].texture===parents[1]))
}

// Final cut fits, but old+new does not. Loading the highest-priority four
// children first cannot fit. Commit a disjoint merge that releases four
// obsolete textures, then the exact remaining split fits WITHOUT a bridge.
{
  p.maximumTextureBytes=7*1024
  const a='imagery/1/1/0/0',b='imagery/1/1/0/1'
  const leaves=(start)=>Array.from({length:4},(_,q)=>'imagery/1/2/'+(q>>1)+'/'+(start+q%2))
  const al=leaves(0),bl=leaves(2)
  const rows=Array.from({length:8},(_,slot)=>({slot,positions:geom.key,uv:'uv',visible:true,imageryMask:1,
    worldOrigin:[slot/8,0,0],bindings:Array(4).fill(binding(slot<4?al[slot]:b))}))
  const exact={...target,draws:rows,resources:[geom,...al.map(texture),texture(b)],
    imageryCoherence:{coherent:true,uniformLevel:null,overlaps:0}}
  const shown={...exact,draws:rows.map((d,i)=>({...d,bindings:Array(4).fill(binding(i<4?a:bl[i-4]))})),
    resources:[geom,texture(a),...bl.map(texture)]}
  p.displayedCut={spec:shown}
  assert.equal(finish(scene.imageryHandoff(exact,shown,p.rootCut.spec)).fits,false)
  assert.equal(finish(scene.imageryHandoff(exact,exact,p.rootCut.spec)).fits,true)
  const priorities=new Set([...al,b].map(k=>k.slice('imagery/1/'.length)))
  const next=finish(scene.focusCut(exact,priorities,false,true,{count:4,pressure:true}))
  assert(next,'A feasible geographic merge was skipped under pressure')
  assert(next.draws.slice(0,4).every(d=>d.bindings[0].texture===a))
  assert(next.draws.slice(4).every(d=>d.bindings[0].texture===b))
  assert.equal(next.imageryError,null)
  assert.equal(finish(scene.imageryHandoff(next,shown,p.rootCut.spec)).fits,true)
  p.displayedCut={spec:next}
  assert.equal(finish(scene.imageryHandoff(exact,next,p.rootCut.spec)).fits,true)
}
