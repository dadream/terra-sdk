'use strict'

const ranges = new WeakMap()
const oddSubtileRanges = indices => ranges.get(indices)

function* oddSubtileLayoutSteps(uv, st, native = false) {
  // Clip a polygon against one UV boundary. Interpolate the three
  // barycentric coordinates along with UV so each surface can reuse the
  // layout to sample positions and normals from its own source triangle.
  // Ping-pong the two polygons. An intersection may survive multiple
  // clipping planes, so only reuse points on the next triangle/cell.
  const rings = [[], []], points = []
  let point = 0
  const clp = (inp, ax, v, gt) => {
    const o = inp === rings[0] ? rings[1] : rings[0]
    o.length = 0
    for (let i = 0; i < inp.length; ++i) {
      const a = inp[i], b = inp[(i + 1) % inp.length],
        ia = gt ? a[ax] >= v : a[ax] <= v,
        ib = gt ? b[ax] >= v : b[ax] <= v
      if (ia) o.push(a)
      if (ia !== ib) {
        const f = (v - a[ax]) / (b[ax] - a[ax])
        if (point === points.length) points.push([0,0,0,0,0])
        const p = points[point++]
        for (let j = 0; j < 5; ++j) p[j] = a[j] + (b[j] - a[j]) * f
        p[ax] = v
        o.push(p)
      }
    }
    return o
  }
  // Odd CBDAM patches have diagonal grid edges. Clip once into a
  // quadtree of contiguous index ranges. Adjacent subtiles in the same
  // quadrant share both original vertices and boundary intersections.
  const depth=4,n=1<<depth,bks=Array.from({length:n*n},()=>[])
  // Each native 64-cell diagonal pattern has 2,145 original points,
  // 256 crossings and 65 quadrant duplicates. The native strip is fixed.
  const vertices = 2145 + 256 + 65
  const sources = native ? new Uint16Array(3 * vertices) : []
  const weights = native ? new Float64Array(3 * vertices) : []
  const coords = native ? new Float32Array(2 * vertices) : []
  const cells = native ? new Uint8Array(2 * vertices) : []
  const org=new Map();let tris=0,sTris=0
  const addV=(ids,p,q)=>{
    // The native 64-cell grid uses 1/128 UV increments on diagonal
    // edges. Two 8-bit fractional fields and two quadrant bits suffice.
    const key=(p[1]*256+p[0])*1024+q,prev=org.get(key)
    if(prev!==undefined)return prev
    const i=org.size;org.set(key,i)
    for (let j = 0; j < 3; ++j) {
      sources[3*i+j] = ids[j]
      weights[3*i+j] = p[j+2]
    }
    coords[2*i]=p[0];coords[2*i+1]=p[1];cells[2*i]=q&1;cells[2*i+1]=q>>1
    return i
  }
  const ids=[0,0,0],poly=[[0,0,1,0,0],[0,0,0,1,0],[0,0,0,0,1]]
  for(let o=2;o<st.length;++o){
    if(!(o&63))yield
    // Undo strip winding and ignore degenerate connectors.
    const d = o & 1
    ids[0] = st[o - 2 + d]
    ids[1] = st[o - 1 - d]
    ids[2] = st[o]
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[0] === ids[2]) continue
    ++tris
    let x0 = 1, x1 = 0, y0 = 1, y1 = 0
    for (let i = 0; i < 3; ++i) {
      const u = uv[ids[i] * 2], v = uv[ids[i] * 2 + 1]
      poly[i][0] = u
      poly[i][1] = v
      if (u < x0) x0 = u
      if (u > x1) x1 = u
      if (v < y0) y0 = v
      if (v > y1) y1 = v
    }
    const c0=Math.max(0,Math.min(n-1,Math.floor(x0*n))),c1=Math.max(c0,Math.min(n-1,Math.floor(x1*n-1e-9)))
    const r0=Math.max(0,Math.min(n-1,Math.floor(y0*n))),r1=Math.max(r0,Math.min(n-1,Math.floor(y1*n-1e-9)))
    let pcs=0
    for(let cy=r0;cy<=r1;++cy)for(let cx=c0;cx<=c1;++cx){
      point = 0
      let ps=poly
      if(c0!==c1){
        if(cx>c0)ps=clp(ps,0,cx/n,true)
        if(cx<c1)ps=clp(ps,0,(cx+1)/n,false)
      }
      if(r0!==r1){
        if(cy>r0)ps=clp(ps,1,cy/n,true)
        if(cy<r1)ps=clp(ps,1,(cy+1)/n,false)
      }
      const q=(cy>=n/2?2:0)+(cx>=n/2?1:0),bk=bks[cy*n+cx]
      // A boundary passing through a corner can produce duplicate points.
      for (let i = 2; i < ps.length; ++i) {
        const a = ps[0], b = ps[i - 1], c = ps[i]
        if (Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) <= 1e-12) continue
        bk.push(addV(ids, a, q), addV(ids, b, q), addV(ids, c, q))
        ++pcs
      }
    }
    if(pcs>1)++sTris
  }
  yield
  if (native && org.size !== vertices) throw Error('Diagonal layout changed')
  let tot=0;for(const bk of bks)tot+=bk.length
  const indices=new Uint16Array(tot);let off=0
  const range=(k,x,y)=>{
    const offset=off,children=[]
    if(k===depth){
      const bk=bks[y*n+x];indices.set(bk,off);off+=bk.length
    }else for(let i=0;i<4;++i){
      const r=range(k+1,x*2+(i&1),y*2+(i>>1))
      if(r.count)children.push(r)
    }
    return{k,subCol:x,subRow:y,offset,byteOffset:offset*2,count:off-offset,children}
  }
  const quad=range(0,0,0).children
  yield
  ranges.set(indices,{quad,whole:{k:1,subCol:-1,subRow:-1,offset:0,byteOffset:0,count:off,wholePatch:true}})
  return {
    buffers: native ? {sources, weights, uv:coords, cells, indices} : {
      sources: new Uint16Array(sources), weights: new Float64Array(weights),
      uv: new Float32Array(coords), cells: new Uint8Array(cells), indices
    },
    metadata: {triangles: tris, splitTriangles: sTris}
  }
}

module.exports = {oddSubtileLayoutSteps, oddSubtileRanges}
