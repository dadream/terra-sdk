'use strict'

// One immutable layout per UV pattern. Vertices on a quadrant boundary have
// separate cell attributes, so all samples of an MSAA primitive choose the
// same texture. This replaces per-frame imagery partitioning, not CBDAM LOD.
// Non-template UVs retain their actual coordinates and clip only at u/v=.5.
function* quadrantLayoutSteps(uv, strip, firstIndex = 0, indexCount = strip.length) {
  if (!(uv instanceof Float32Array) || !(strip instanceof Uint16Array) || uv.length%2 ||
      !Number.isInteger(firstIndex) || !Number.isInteger(indexCount) || firstIndex<0 ||
      indexCount<3 || firstIndex+indexCount>strip.length) throw Error('Invalid quadrant geometry')
  for(const value of uv) if(!Number.isFinite(value)||value<0||value>1) throw Error('UV is outside its terrain anchor')
  const sources=[],weights=[],coordinates=[],cells=[],originals=new Map()
  const solid=[[],[],[],[]],clipped=[[],[],[],[]]
  function clip(input, axis, greater) {
    const output=[]
    for(let i=0;i<input.length;++i){
      const a=input[i],b=input[(i+1)%input.length],insideA=greater?a[axis]>=.5:a[axis]<=.5
      const insideB=greater?b[axis]>=.5:b[axis]<=.5
      if(insideA)output.push(a)
      if(insideA!==insideB){
        const t=(.5-a[axis])/(b[axis]-a[axis]),point=a.map((v,j)=>v+(b[j]-v)*t)
        point[axis]=.5;output.push(point)
      }
    }
    return output
  }
  function vertex(ids, point, cell) {
    const original=point.slice(2).findIndex(value=>value===1)
    const key=original>=0?ids[original]+'/'+cell:null
    if(key&&originals.has(key))return originals.get(key)
    const index=coordinates.length/2
    if(index>=65536)throw Error('Quadrant layout exceeds Uint16 capacity')
    sources.push(...ids);weights.push(...point.slice(2));coordinates.push(point[0],point[1])
    cells.push(cell%2,cell>>1)
    if(key)originals.set(key,index)
    return index
  }
  let triangles=0,splitTriangles=0
  for(let offset=2;offset<indexCount;++offset){
    const ids=[strip[firstIndex+offset-2],strip[firstIndex+offset-1],strip[firstIndex+offset]]
    if(offset%2)[ids[0],ids[1]]=[ids[1],ids[0]]
    if(ids.some(id=>id*2+1>=uv.length))throw Error('Quadrant index outside vertex buffer')
    if(new Set(ids).size<3)continue
    const polygon=ids.map((id,j)=>[uv[id*2],uv[id*2+1],+(j===0),+(j===1),+(j===2)])
    let pieces=0
    for(let cell=0;cell<4;++cell){
      const points=clip(clip(polygon,0,Boolean(cell%2)),1,Boolean(cell>>1))
      for(let i=2;i<points.length;++i){
        const p=points[0],q=points[i-1],r=points[i]
        if((q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0])===0)continue
        const uncut=[p,q,r].every(point=>point.slice(2).includes(1))
        const target=uncut?solid[cell]:clipped[cell]
        target.push(vertex(ids,p,cell),vertex(ids,q,cell),vertex(ids,r,cell));++pieces
      }
    }
    if(pieces>1)++splitTriangles
    if(++triangles%128===0)yield
  }
  return {sources:new Uint16Array(sources),weights:new Float64Array(weights),
    uv:new Float32Array(coordinates),cells:new Uint8Array(cells),
    indices:new Uint16Array(solid.flatMap((part,i)=>part.concat(clipped[i]))),triangles,splitTriangles}
}

function* remapPositionSteps(layout, positions, maximumVertices = 256) {
  if (!Number.isInteger(maximumVertices) || maximumVertices < 1 || maximumVertices > 1024)
    throw Error('Invalid position preparation quantum')
  const output=new Float32Array(layout.uv.length/2*3)
  for(let vertex=0;vertex<output.length/3;++vertex){
    for(let axis=0;axis<3;++axis){
      let value=0
      for(let j=0;j<3;++j){
        const source=layout.sources[vertex*3+j]*3+axis
        if(source>=positions.length)throw Error('Quadrant position source outside buffer')
        value+=positions[source]*layout.weights[vertex*3+j]
      }
      output[vertex*3+axis]=value
    }
    if((vertex+1)%maximumVertices===0)yield
  }
  return output
}

// Synchronous fixture/oracle helper; live preparation uses the yielding path.
function remapPositions(layout, positions) {
  const work=remapPositionSteps(layout,positions)
  let step;do{step=work.next()}while(!step.done)
  return step.value
}

module.exports={quadrantLayoutSteps,remapPositionSteps,remapPositions}
