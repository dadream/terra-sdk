const assert = require('assert')
const {offscreenCell} = require('../../sdk/js/terrain/visibility_footprint')
const {VisibilityProofs} = require('../../adapters/webgl/visibility_proofs')
const {offscreenCoverage} = require('../../adapters/webgl/visibility_dependencies')
const {coversVisibility} = require('../../sdk/js/terrain/visibility_coverage')
const {TerrainVisibility} = require('../../adapters/webgl/terrain_visibility')

module.exports = function () {
  const identity = [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
  const frame = {projectionView: identity, cameraPosition: [0,0,0]}
  const viewport = {width: 128, height: 128}, root = {x:0,y:0,scale:1}
  const draw = {geometryKey:'mesh:1', origin:[0,0,0], flags:0}
  const model = {positions:new Float32Array([.8,2,0, 2,.8,0, 2,2,0]),
    uv:new Float32Array([0,0, 1,0, 0,1]), faces:new Uint16Array([0,1,2]),
    blocks:[{minimum:[.8,.8,0],maximum:[2,2,0],faces:[0],
      uv:{minimumU:0,minimumV:0,maximumU:1,maximumV:1}}]}
  const drain = work => { let result; do {result=work.next()} while(!result.done); return result.value }
  const proof = (m=model,d=draw,v=frame,c=root) => drain(offscreenCell(m,d,v,viewport,c))
  assert(proof(), 'A corner outside two planes could not be proved offscreen')
  const visible = {...model, positions:new Float32Array([-.8,-.8,0, .8,-.8,0, 0,.8,0])}
  assert(!proof(visible), 'A visible triangle was removed')
  const crossing = {...model, positions:new Float32Array([-.8,-.8,-2, .8,-.8,0, 0,.8,0])}
  assert(!proof(crossing), 'A near-plane crossing lost visible geometry')
  assert(proof(visible,{...draw,origin:[0,0,-2]}), 'A wholly near-clipped triangle remained a dependency')
  assert(!proof({...visible,positions:new Float32Array([NaN])}))
  assert(!proof({...visible,faces:new Uint16Array([0,1,99])}))
  assert(!proof(model,draw,frame,{...root,scale:3}))
  assert(!drain(offscreenCell(model,draw,frame,{width:0,height:128},root)))
  // The required UV half is offscreen; the other half must remain an occluder.
  const span = {...model, positions:new Float32Array([0,-.5,0, 3,-.5,0, 0,.5,0])}
  assert(proof(span,draw,frame,{x:1,y:0,scale:2}))
  assert(!proof(span,draw,frame,{x:0,y:0,scale:2}))
  // A subpixel rim and world-coordinate cancellation remain conservative.
  assert(!proof({...model,positions:new Float32Array([1.001,-.1,0, 1.005,-.1,0, 1.001,.1,0])}))
  for (const world of [0, 6378000, -6378000]) {
    const camera=[world,world,world],view={cameraPosition:camera,
      projectionView:[1,0,0,-world,0,1,0,-world,0,0,1,-world,0,0,0,1]}
    assert(!proof(visible,{...draw,origin:camera},view))
    assert(proof(model,{...draw,origin:camera},view))
  }

  let holds=0,wakes=0,renders=0,visited=0
  const resource={ownership:{hold(){++holds;let active=true;return()=>{if(active){--holds;active=false}}}}}
  const many={...model,faces:new Uint16Array(Array.from({length:4096*3},(_,i)=>i%3))}
  const positions=many.positions
  many.positions=new Proxy(positions,{get(target,key){if(key==='0')++visited;return key==='length'?target.length:target[key]}})
  const geometry={model:many,resource}
  const r={current:{draws:[draw],frame},cameraVersion:1,partitionGeneration:1,canvas:{...viewport},
    geometry:new Map([[draw.geometryKey,geometry]]),
    requestResources(){++wakes},requestRender(){++renders},onDiagnostic(kind){throw Error(kind)}}
  const p=new VisibilityProofs(r)
  const key=draw.geometryKey,required=new Map([[key,1]]),empty=new Map()
  assert(!coversVisibility(required,empty,new Set(),offscreenCoverage(r)), 'Fixture did not exercise the coarse false positive')
  const check=()=>p.check(key,0,0,1)
  assert(!check() && !check() && holds===1 && p.pending.size===1,'Pending work authorized reuse or duplicated ownership')
  p.advance()
  assert(visited<=512 && !check() && holds===1,'Proof work exceeded a bounded turn')
  for(let i=0;i<128 && p.pending.size;++i)p.advance()
  assert(check() && holds===0 && renders>0 && wakes>0,'A finished proof failed to release its mesh or wake presentation')
  assert(coversVisibility(required,empty,new Set(),(...args)=>p.check(...args)))
  const noop=()=>{}
  const observer=Object.assign(Object.create(TerrainVisibility.prototype), {
    renderer:r,gl:{colorMask:noop,depthMask:noop,enable:noop,disable:noop,useProgram:noop},
    owner:r.current,version:r.cameraVersion,width:r.canvas.width,height:r.canvas.height,
    proofs:p,scope:required,pending:[],draws:[draw],index:1,hiddenKeys:new Set(),
    hiddenIds:new Set(),publishedIds:new Set(),reset(){throw Error('Completed offscreen proof restarted the actual observer')}
  })
  observer.observe({current:r.current},false,[])
  assert(observer.done && !observer.invalidated)
  const known=p.results
  // Ordinary coverage resets have no effect on a proof's immutable inputs.
  p.advance();assert.strictEqual(p.results,known)
  for(const change of [()=>{++r.cameraVersion},()=>{r.canvas.width++},()=>{++r.partitionGeneration},
    ()=>{r.current={...r.current}},()=>{geometry.model={...many}}]) {
    assert(check())
    change();assert(!check() && holds===1,'Changed inputs reused a prior certificate')
    for(let i=0;i<128&&p.pending.size;++i)p.advance()
    assert(check() && holds===0)
  }
  p.clear();check();r.paused=true;p.advance()
  assert(holds===0 && p.pending.size===0 && !check(),'Pause retained an active mesh borrower')
  r.paused=false
  for(let x=0;x<12;++x)assert(!p.check(key,x,0,16))
  assert(p.pending.size===8 && holds===8,'Uncertain coverage created an unbounded proof queue')
  r.contextLost=true;p.advance();assert(holds===0 && !p.pending.size)
  r.contextLost=false;geometry.model=visible
  assert(!check());p.advance();assert(!check() && !p.pending.size && holds===0,'Visible cells repeatedly scheduled proof or became offscreen')
  p.clear();geometry.model=many;check();r.geometry.clear();p.advance()
  assert(holds===0 && !p.pending.size,'Geometry eviction left a suspended owner')
  p.clear()
}
