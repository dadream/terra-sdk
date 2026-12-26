const assert=require('assert')
const {projectedViewChange:steps}=require('../reference/adapters/wasm/imagery_view_change')
const projectedViewChange=(...args)=>{const work=steps(...args);let result;do{result=work.next()}while(!result.done);return result.value}

module.exports=function verifyImageryViewChange() {
  const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
  const frame=matrix=>({projectionView:matrix})
  const scaled=(x,y=x)=>{const m=identity.slice();m[0]=x;m[5]=y;return m}
  const translated=(axis,value)=>{const m=identity.slice();m[axis*4+3]=value;return m}
  const block=(du=[1,0,0],dv=[0,1,0])=>({faces:[0],du,dv})
  const model={positions:new Float32Array([-.25,-.25,0,.25,-.25,0,0,.5,0]),
    faces:new Uint32Array([0,1,2]),blocks:[block()]}
  const draw={origin:[0,0,0]},draws=[draw]
  const change=(before,after,source=model)=>projectedViewChange(draws,()=>source,frame(before),frame(after))
  const same={rebase:false,coarsening:false},coarse={rebase:false,coarsening:true}
  assert.deepStrictEqual(change(identity,identity),same)
  // These are scheduling thresholds, not a change to final SSE acceptance.
  assert.deepStrictEqual(change(identity,scaled(.5)),coarse)
  assert.deepStrictEqual(change(identity,scaled(.499)),{rebase:true,coarsening:true})
  assert.deepStrictEqual(change(identity,scaled(2)),same)
  assert.deepStrictEqual(change(identity,scaled(2.001)),{rebase:true,coarsening:false})
  assert.deepStrictEqual(change(identity,scaled(.9)),same)
  assert.deepStrictEqual(change(identity,scaled(.899)),coarse)
  assert.deepStrictEqual(change(identity,translated(0,.5)),same)
  assert.deepStrictEqual(change(identity,translated(0,.501)),{rebase:true,coarsening:false})

  // The upper median and largest density ratio both constrain coarsening.
  const horizontal=block([1,0,0],[0,.5,0]),vertical=block([.5,0,0],[0,1,0])
  const mixed={...model,blocks:[horizontal,horizontal,vertical]}
  assert.deepStrictEqual(change(identity,scaled(.8,1.1),mixed),coarse)
  assert.deepStrictEqual(change(identity,scaled(.8,1.101),mixed),same)
  assert.deepStrictEqual(change(identity,scaled(.8,1.1),{...mixed,blocks:[horizontal,vertical]}),same)

  const at=point=>({...model,positions:Float64Array.from([
    point[0]-.25,point[1]-.25,point[2],point[0]+.25,point[1]-.25,point[2],
    point[0],point[1]+.5,point[2]])})
  // Inclusive clipping must hold at every frustum plane; points behind the
  // eye or visible only in the old frame must not enter the ratio population.
  for(let axis=0;axis<3;++axis)for(const sign of [-1,1]) {
    const point=[0,0,0];point[axis]=sign
    assert.deepStrictEqual(change(identity,identity,at(point)),same)
    point[axis]=sign*1.01
    assert.strictEqual(change(identity,identity,at(point)),null)
  }
  assert.deepStrictEqual(change(translated(0,2),identity),{rebase:true,coarsening:null})
  assert.strictEqual(change(identity,translated(0,2)),null)
  for(const w of [0,-1]) {const m=identity.slice();m[15]=w;assert.strictEqual(change(identity,m),null)}

  // A perspective denominator changes the derivative as well as position:
  // at x=.5, w=2, the singular values are .25 and .5.
  const perspective=identity.slice();perspective[12]=2
  assert.deepStrictEqual(change(identity,perspective,at([.5,0,0])),coarse)
  const origin=[4,-5,0],offset=at([-4,5,0])
  assert.deepStrictEqual(projectedViewChange([{origin}],()=>offset,frame(identity),frame(identity)),same)
  assert.strictEqual(projectedViewChange([{}],()=>offset,frame(identity),frame(identity)),null)
  assert.deepStrictEqual(projectedViewChange([{}],()=>model,frame(identity),frame(identity)),same)
  assert.strictEqual(change(identity,identity,null),null)
  assert.strictEqual(change(identity,identity,{...model,blocks:[{faces:[]}]}),null)
  assert.strictEqual(projectedViewChange(draws,()=>model,null,frame(identity)),null)
  assert.strictEqual(projectedViewChange(draws,()=>model,frame(identity),{}),null)
  let visits=0
  assert.deepStrictEqual(projectedViewChange([draw,draw],()=>{++visits;return model},frame(identity),frame(identity)),same)
  assert.strictEqual(visits,2,'The hint skipped immutable sources or consulted a source repeatedly')
  console.log('Imagery projection hint: density/median/motion thresholds, six clip planes, perspective, origins and missing sources passed')
}
if(require.main===module)module.exports()
