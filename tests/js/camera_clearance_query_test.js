'use strict'
const assert=require('node:assert/strict')
const {ResidentGroundIndex,ResidentEyeGround}=require('../../sdk/js/terrain/resident_eye_ground')
const flush=()=>new Promise(resolve=>setImmediate(resolve))
const radius=6378000
const eye={u:117.1194166667,v:36.2298055556}

async function main(){
  const root=new ResidentGroundIndex(radius)
  root.add({anchor:[0,0,3],uvPattern:0,minimum:25,maximum:3800})
  root.add({anchor:[0,0,3],uvPattern:1,minimum:50,maximum:7200})
  assert.equal(root.sample(100,80).maximum,3800)
  assert.equal(root.sample(170,10).maximum,7200)
  assert.equal(root.sample(eye.u,eye.v).minimum,25)
  const seam=new ResidentGroundIndex(radius)
  seam.add({anchor:[0,0,0],uvPattern:0xffffffff,minimum:-30,maximum:30})
  assert.equal(seam.sample(180,30).minimum,-30)
  const local=new ResidentGroundIndex(radius),level=15,scale=2**level
  local.add({anchor:[level,Math.floor((90-eye.v)/90*scale),Math.floor((eye.u+180)/90*scale)],
    uvPattern:0xffffffff,minimum:100,maximum:150})
  assert.equal(local.sample(eye.u,eye.v).maximum,150)
  assert.equal(local.sample(eye.u+.1,eye.v),null)

  const jobs=new Map(),queries=[]
  let revision=1,changes=0
  const scene={manifest:{radius},groundCapture:()=>({revision}),groundGrid:{sample:()=>null},
    pipeline:{rootCut:{spec:{groundIndex:root}},displayedCut:{spec:{groundIndex:local}}},
    queryTerrain(){throw Error('Resident camera invoked an independent terrain query')},
    queryGround(u,v,{signal}){
      return new Promise((resolve,reject)=>{
        const row={u,v,signal,resolve};queries.push(row)
        const abort=()=>reject(Object.assign(Error('cancelled'),{name:'AbortError'}))
        if(signal.aborted)abort();else signal.addEventListener('abort',abort)
      })
    }}
  const clock={enqueueWork:(key,fn)=>jobs.set(key,fn),cancelWork:key=>jobs.delete(key)}
  const sampler=new ResidentEyeGround(scene,clock,()=>++changes)
  const run=()=>{const fn=jobs.get('camera-ground-sample');assert(fn);jobs.delete('camera-ground-sample');fn()}
  const estimate=(p=eye)=>sampler.estimate(p,11917.5)
  const update=(p=eye,h=120)=>sampler.update(p,h,estimate(p),20000,2)
  const e=estimate()
  assert.equal(e.source,'resident-region')
  assert.equal(e.heightMeters,150,'Local resident maximum must protect current terrain')
  assert.equal(estimate({u:170,v:10}).heightMeters,50,'Distant overview peak must not be the camera floor')
  assert.equal(estimate({u:80,v:0}).heightMeters,null,'Unrepresented ground fabricated a sample')
  update(eye,3415)
  assert.equal(jobs.size,0,'Eye far above represented surface asked for point work')
  update();run();await flush()
  assert.equal(queries.length,1)
  const moved={u:eye.u+.002,v:eye.v}
  update(moved,120)
  assert(queries[0].signal.aborted,'Farther eye retained an obsolete sampling owner')
  await flush();run();await flush()
  assert.equal(queries.length,2)
  queries[1].resolve({heightMeters:123,sampleSpacingMeters:10,revision})
  await flush()
  assert.equal(changes,1)
  assert.equal(estimate(moved).heightMeters,123)
  assert.equal(estimate(moved).source,'rendered-surface')
  update(moved,125)
  assert.equal(jobs.size,0)
  ++revision
  assert.notEqual(estimate(moved).source,'rendered-surface','New geometry reused an old scalar sample')
  update(moved,125);run();await flush()
  ++revision
  queries[2].resolve({heightMeters:9999,sampleSpacingMeters:10,revision:2})
  await flush()
  assert.equal(changes,1,'Stale capture moved a later camera')
  update(moved,125);run();await flush()
  assert.equal(queries.length,4)
  await sampler.destroy()
  assert(queries[3].signal.aborted)
  assert.equal(changes,1)
  assert.equal(jobs.size,0)
  assert(!sampler.sampling)
  console.log('Resident triangle index, provisional overview, one coalesced sample, revision rejection and drain passed')
}
main().catch(error=>{console.error(error);process.exitCode=1})
