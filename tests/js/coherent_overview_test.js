'use strict'
const assert=require('node:assert/strict')
const {cohereImagery,auditImageryCut,closeResidentCut,footprint}=require('../../sdk/js/terrain/coherent_imagery')
const {rgbaBytes}=require('../../sdk/js/imagery/texture_bytes')

const normal=rgbaBytes(256,256),root='imagery/0/0/0/0'
const low='imagery/0/6/1/2',high='imagery/0/7/3/5'
const finish=it=>{for(;;){const row=it.next();if(row.done)return row.value}}
const binding=(texture,scale=1,u=0,v=0)=>({texture,rect:[scale,scale,u,v]})
{
  const atlas=low+'/children'
  const spec={resources:[low,atlas,high].map(key=>({key,kind:'texture',bytes:normal})),
    tiles:new Set([low,atlas,high].map(k=>k.slice('imagery/0/'.length))),
    draws:[binding(low,.5,0,.5),binding(atlas,.5,.5,.5),binding(high)].map(b=>({visible:true,imageryMask:1,bindings:Array(4).fill(b)}))}
  finish(closeResidentCut(spec))
  assert.equal(spec.draws[0].bindings[0].texture,atlas,'Same-cell atlas should upgrade its coarse parent')
  assert.equal(spec.draws[1].bindings[0].texture,atlas)
  assert.equal(spec.draws[2].bindings[0].texture,high,'closeResidentCut must not collapse finer tiles downward')
}
function run({scale=.25,budget=8,missing=[],range=131368.6,errors=[.24,.9],reverse=false,
  inputs,maximum=17,canvas=true}={}) {
  const texture=(tile,key)=>({key,kind:'texture',bytes:normal,imageRequest:{tile}})
  const scene={manifest:{radius:6378000},imageryVersion:0,adapter:{source:{maximum_level:maximum,tile_size:256}},
    targetPixelError:1.25,maximumTiles:512,texture,pipeline:{maximumSurfaceGpuBytes:100*normal,
      maximumTextureBytes:budget*normal,renderHAL:{maximumTextureSize:canvas?4096:256,composeImagery:canvas?(_,key)=>({key,kind:'texture',bytes:rgbaBytes(512,512)}):null},
      rootCut:{spec:{tiles:new Set(['0/0/0']),resources:[texture({},root)]}}}}
  const bindings=inputs||[binding(low,scale,0,scale===1?0:.5),binding(high)]
  const draws=bindings.map((b,slot)=>({slot,visible:true,bindings:Array(4).fill(b)}))
  if(reverse)draws.reverse()
  const spec={camera:{range,tilt:-Math.PI/4},resources:[...new Set(bindings.map(b=>b.texture))].map(k=>texture({},k)),
    tiles:new Set(['0/0/0',...bindings.map(b=>b.texture.slice(10))]),draws}
  const demand=new Float64Array(bindings.length*4)
  errors.forEach((e,i)=>{demand[i*4]=e})
  finish(cohereImagery(scene,spec,demand,new Set(missing),true))
  assert(spec.imageryCoherence.coherent,JSON.stringify(spec.imageryCoherence))
  assert.equal(spec.fade,false)
  assert(spec.resources.filter(r=>r.kind==='texture').reduce((b,r)=>b+r.bytes,0)<=budget*normal)
  assert(finish(auditImageryCut(spec.draws)).coherent)
  return spec
}
{
  // Measured needs can both fit the lower level, even though the original
  // independent planner selected a high texture for one geometry quadrant.
  for(const range of [1200,131368.6,1600397.6]){
    const exact=run({range,errors:[.24,.5]})
    assert.equal(exact.imageryCoherence.uniformLevel,6)
    assert(exact.draws.every(d=>d.bindings.every(b=>b.texture===low)))
    assert(exact.imageryError<=1.25)
  }
  const exact=run()
  assert.equal(exact.imageryCoherence.uniformLevel,7)
  assert.deepEqual(exact.draws[0].bindings[0],binding('imagery/0/7/3/4',.5))
  assert(exact.imageryError<=1.25)
  // Missing data or insufficient resources must keep the parent domain
  // together, NOT publish a parent triangle beside a finer descendant.
  for(const options of [{budget:2},{missing:['7/3/4']}]){
    const fallback=run(options)
    assert.equal(fallback.imageryCoherence.uniformLevel,6)
    assert(fallback.draws.every(d=>d.bindings[0].texture===low))
    assert(fallback.imageryError>1.25)
    assert(fallback.tileLimited||fallback.imageryMissing)
  }
  const atlas=run({scale:1,errors:[.9,.9]})
  assert.equal(atlas.imageryCoherence.uniformLevel,7)
  assert(atlas.draws.every(d=>d.bindings.every(b=>b.texture===low+'/children')))
  assert.equal(atlas.resources.filter(r=>r.key===low+'/children').length,1)
  assert(atlas.imageryError<=1.25)
  // A near-horizon view has genuinely different geographic screen scales.
  // A global highest layer would be impossible for its coarse footprint.
  const inputs=[binding('imagery/0/4/0/0'),binding('imagery/0/12/3000/3000')]
  const mixed=run({inputs,errors:[.8,.8]})
  assert.equal(mixed.imageryCoherence.uniformLevel,null)
  assert.equal(mixed.imageryCoherence.minimumLevel,4)
  assert.equal(mixed.imageryCoherence.maximumLevel,12)
  assert(mixed.imageryError<=1.25)
  const reversed=run({inputs,errors:[.8,.8],reverse:true})
  assert.deepEqual([...mixed.tiles].sort(),[...reversed.tiles].sort())
  // A geometry split in the same source cell cannot change its geographic LOD.
  const split=run({inputs:[binding(low,.25,0,.5),binding(low,.25,0,.5),binding(high)],
    errors:[.24,.18,.9]})
  assert.deepEqual([...exact.tiles].sort(),[...split.tiles].sort())
  const conflict=[{visible:true,imageryMask:1,bindings:Array(4).fill(binding(low))},
    {visible:true,imageryMask:1,bindings:Array(4).fill(binding(high))}]
  assert(!finish(auditImageryCut(conflict)).coherent)
  conflict[0].bindings=Array(4).fill(binding(low+'/children'))
  assert(!finish(auditImageryCut(conflict)).coherent,'Atlas overlap was missed')
  assert.deepEqual(footprint(binding(low,.25,0,.5)),{level:8,row:6,column:8})
  const preview={draws:[
    {visible:true,imageryMask:1,bindings:Array(4).fill(binding(low))},
    {visible:true,imageryMask:1,bindings:Array(4).fill(binding(high))},
    {visible:true,imageryMask:1,bindings:Array(4).fill(binding(root))}
  ],tiles:new Set(['0/0/0','6/1/2','7/3/5']),resources:[low,high,root].map(key=>({key,kind:'texture',bytes:normal})),
  imageryError:1}
  finish(closeResidentCut(preview))
  assert.equal(preview.draws[1].bindings[0].texture,high,'Downward L3/ancestor collapse must not overwrite fine foreground')
  assert.equal(preview.draws[2].bindings[0].texture,root,'Newly exposed coverage lost its root fallback')
  assert(preview.resources.some(r=>r.key===high))
}
console.log('Geographic imagery cut: measured minimal uniform level, adaptive coverage, atlas sharing, missing data and capacity passed')
