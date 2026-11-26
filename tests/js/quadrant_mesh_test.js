const assert=require('assert')
const {quadrantLayoutSteps,remapPositions}=require('../../sdk/js/terrain/quadrant_mesh')

function layout(uv,indices){const task=quadrantLayoutSteps(uv,indices);let next;do{next=task.next()}while(!next.done);return next.value}
function area(a,b,c){return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])}
function contains(a,b,c,p){return [area(a,b,p),area(b,c,p),area(c,a,p)].every(value=>value>1e-10)}

for(const values of [[0,0,1,0,0,1,1,1],[.13,.07,.87,.19,.06,.83,.92,.91]]){
  const uv=new Float32Array(values),input=new Uint16Array([0,1,2,3]),result=layout(uv,input)
  const source=new Float32Array(Array.from({length:4},(_,i)=>[2*uv[i*2]-1,2*uv[i*2+1]-1,3*uv[i*2]+2*uv[i*2+1]]).flat())
  const positions=remapPositions(result,source),triangles=[]
  let total=0
  for(let i=0;i<result.indices.length;i+=3){
    const ids=Array.from(result.indices.subarray(i,i+3)),points=ids.map(id=>Array.from(result.uv.subarray(id*2,id*2+2)))
    const cell=ids.map(id=>Array.from(result.cells.subarray(id*2,id*2+2)))
    assert.deepStrictEqual(cell[0],cell[1]);assert.deepStrictEqual(cell[0],cell[2])
    for(const p of points)for(let axis=0;axis<2;++axis){
      assert(p[axis]>=cell[0][axis]*.5-1e-7&&p[axis]<=(cell[0][axis]+1)*.5+1e-7)
    }
    const signed=area(...points);assert(signed>0,'Clipping inverted a CBDAM triangle');total+=signed;triangles.push(points)
  }
  const point=i=>Array.from(uv.subarray(i*2,i*2+2))
  const original=[[point(0),point(1),point(2)],[point(2),point(1),point(3)]]
  assert(Math.abs(total-original.reduce((sum,triangle)=>sum+area(...triangle),0))<1e-7,'Quadrant layout changed surface area')
  for(let y=0;y<29;++y)for(let x=0;x<31;++x){
    const p=[(x+.37)/31,(y+.29)/29]
    assert.strictEqual(triangles.filter(triangle=>contains(...triangle,p)).length,
      original.filter(triangle=>contains(...triangle,p)).length,'Quadrant layout introduced a hole or overlap')
  }
  for(let i=0;i<result.uv.length/2;++i){
    const u=result.uv[i*2],v=result.uv[i*2+1]
    for(const [axis,expected] of [2*u-1,2*v-1,3*u+2*v].entries())
      assert(Math.abs(positions[i*3+axis]-expected)<4e-7,'Non-template UV lost its barycentric position')
  }
  assert(result.uv.length>uv.length,'Boundary vertices did not receive separate cell ownership')
}
assert.throws(()=>layout(new Float32Array([0,0,1,0,NaN,1]),new Uint16Array([0,1,2])),/UV/)
assert.throws(()=>layout(new Float32Array([0,0,1,0,0,1]),new Uint16Array([0,1,3])),/outside/)
console.log('Quadrant layout: winding, area, independent coverage, per-triangle sampler identity and non-template UV positions passed')
