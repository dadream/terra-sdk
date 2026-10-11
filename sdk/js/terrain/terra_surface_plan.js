// Camera-independent surface derivatives and UV partitions.
const { textureCellTransform, parentTextureTile } = require('../imagery/terra_texture_tiles')
const { CooperativeTask } = require('../runtime/cooperative_task')
const EDGES = [[0,1],[2,3],[4,5],[6,7],[0,2],[1,3],[4,6],[5,7],[0,4],[1,5],[2,6],[3,7]]
const PLANES = [p => p[3]+p[0], p => p[3]-p[0], p => p[3]+p[1],
  p => p[3]-p[1], p => p[3]+p[2], p => p[3]-p[2]]
function dot(a, b) { return a[0]*b[0]+a[1]*b[1]+a[2]*b[2] }
function spectral(a, b) {
  const aa=dot(a,a), bb=dot(b,b), ab=dot(a,b)
  return Math.sqrt(Math.max(0,(aa+bb+Math.hypot(aa-bb,2*ab))/2))
}
function corners(lo, hi) {
  return Array.from({length:8},(_,i)=>[i&1?hi[0]:lo[0],i&2?hi[1]:lo[1],i&4?hi[2]:lo[2]])
}
function transform(m,p) {
  return [0,4,8,12].map(i=>m[i]*p[0]+m[i+1]*p[1]+m[i+2]*p[2]+m[i+3])
}
function interpolate(a,b,t) { return a.map((v,i)=>v+(b[i]-v)*t) }
function clipSegment(a,b,planes) {
  let lo=0, hi=1
  for (const plane of planes) {
    const x=plane(a), y=plane(b)
    if(x<0 && y<0) return null
    if(x<0) lo=Math.max(lo,x/(x-y))
    if(y<0) hi=Math.min(hi,x/(x-y))
    if(lo>hi) return null
  }
  return [interpolate(a,b,lo),interpolate(a,b,hi)]
}
function projectionContext(frame,viewport,inverse) {
  const dpr=Math.max(1,viewport.devicePixelRatio||1)
  const world=inverse?corners([-1,-1,-1],[1,1,1]).map(p=>{
    const q=transform(inverse,p)
    return q.slice(0,3).map(v=>v/q[3])
  }):[]
  const m=frame.projectionView,planes=[]
  for(let axis=0;axis<3;++axis) for(const sign of [-1,1]) {
    planes.push([0,1,2,3].map(i=>m[12+i]+sign*m[axis*4+i]))
  }
  return {matrix:m,world,planes,
    sx:Math.max(1,viewport.width||1)/dpr/2,sy:Math.max(1,viewport.height||1)/dpr/2}
}

// Live-camera visibility needs no triangle walk or SSE solve. Each immutable
// UV block contains all of its triangles, so a separating frustum plane can
// safely reject it. Intersections remain unknown; they never accept a texel
// error or authorize coarsening. Tolerance retains near-plane boundary cases.
function previewSurface(surface,origin,context) {
  const unknown={pixelsPerUv:Infinity,visible:true,centerDistance:0}
  if(!surface || !surface.blocks || !surface.blocks.length || !context || !context.planes) return unknown
  if(surface.blocks.reduce((n,b)=>n+(b.faces ? b.faces.length*3 : 0),0)!==surface.faces.length) return unknown
  origin=origin || [0,0,0]
  const regions=[]
  for(const block of surface.blocks) {
    const outside=context.planes.some(plane=>{
      let maximum=plane[3],magnitude=Math.abs(maximum)+1
      for(let i=0;i<3;++i) {
        const value=plane[i]*((plane[i]>=0?block.maximum[i]:block.minimum[i])+origin[i])
        maximum+=value; magnitude+=Math.abs(value)
      }
      return Number.isFinite(maximum) && maximum < -magnitude*1e-12
    })
    if(!outside) regions.push({uv:block.uv,pixelsPerUv:Infinity})
  }
  return {pixelsPerUv:regions.length?Infinity:0,visible:regions.length>0,centerDistance:0,regions}
}

// This is a scheduling hint, never an SSE acceptance test. Use actual terrain
// samples in both projections rather than orbit distance as a proxy for what
// changed near the horizon. Immutable geometry and all resident images survive
// a rebase; only camera-dependent work can become obsolete.
function projectedViewChange(draws,modelFor,before,after) {
  if(!before || !after || !before.projectionView || !after.projectionView) return null
  const ratios=[]
  let motion=0,visible=0,entered=0
  for(const draw of draws) {
    const model=modelFor(draw)
    if(!model || !model.blocks || !model.positions || !model.faces) continue
    for(const block of model.blocks) {
      if(!block.faces || !block.faces.length) continue
      const f=block.faces[0],point=[0,0,0]
      for(let j=0;j<3;j++) for(let axis=0;axis<3;axis++) {
        point[axis]+=model.positions[model.faces[f+j]*3+axis]/3
      }
      const p=point.map((v,i)=>v+(draw.origin || [0,0,0])[i])
      const sample=frame=>{
        const m=frame.projectionView,q=transform(m,p)
        if(!(q[3]>0) || !PLANES.every(plane=>plane(q)>=0)) return null
        const nx=q[0]/q[3],ny=q[1]/q[3]
        const x=[0,1,2].map(i=>(m[i]-nx*m[12+i])/q[3])
        const y=[0,1,2].map(i=>(m[4+i]-ny*m[12+i])/q[3])
        return {x:nx,y:ny,density:spectral([dot(x,block.du),dot(x,block.dv),0],
          [dot(y,block.du),dot(y,block.dv),0])}
      }
      const a=sample(before),b=sample(after)
      if(!b) continue
      ++visible
      if(!a) {++entered;continue}
      motion=Math.max(motion,Math.hypot(b.x-a.x,b.y-a.y))
      if(a.density>0 && b.density>0) ratios.push(b.density/a.density)
    }
  }
  if(!ratios.length) return visible ? {rebase:true,coarsening:null} : null
  ratios.sort((a,b)=>a-b)
  return {rebase:ratios[0]<0.5 || ratios[ratios.length-1]>2 || motion>0.5 || entered>visible/4,
    coarsening:ratios[Math.floor(ratios.length/2)]<0.9 && ratios[ratios.length-1]<=1.1}
}
function visibleBox(block,origin,context) {
  const lo=block.minimum.map((v,i)=>v+origin[i]), hi=block.maximum.map((v,i)=>v+origin[i])
  const points=corners(lo,hi).map(p=>transform(context.matrix,p))
  if(PLANES.some(plane=>points.every(p=>plane(p)<0))) return []
  if(PLANES.every(plane=>points.every(p=>plane(p)>=0))) return points
  const result=[]
  EDGES.forEach(([a,b])=>{
    const clipped=clipSegment(points[a],points[b],PLANES)
    if(clipped) result.push(...clipped)
  })
  // Both polyhedra's edges are necessary when the frustum is inside a box.
  if(context.world.length) {
    const planes=[]
    for(let i=0;i<3;++i) planes.push(p=>p[i]-lo[i],p=>hi[i]-p[i])
    EDGES.forEach(([a,b])=>{
      if(!context.world[a].every(Number.isFinite)||!context.world[b].every(Number.isFinite)) return
      const clipped=clipSegment(context.world[a],context.world[b],planes)
      if(clipped) result.push(...clipped.map(p=>transform(context.matrix,p)))
    })
  }
  return result
}
const topologyCache = new WeakMap()

function triangles(indices, first, count, vertexCount) {
  let cached = topologyCache.get(indices)
  if (!cached) {
    cached = new Map()
    topologyCache.set(indices, cached)
  }
  const key = first + '/' + count + '/' + vertexCount
  if (cached.has(key)) return cached.get(key)
  const values = []
  for (let i = 2; i < count; ++i) {
    const a = indices[first + i - 2], b = indices[first + i - 1]
    const c = indices[first + i]
    if (a >= vertexCount || b >= vertexCount || c >= vertexCount ||
        a === b || b === c || a === c) continue
    if (i % 2) values.push(b, a, c)
    else values.push(a, b, c)
  }
  const result = new Uint16Array(values)
  const edges = new Map()
  for (let i = 0; i < result.length; i += 3) {
    for (let e = 0; e < 3; ++e) {
      const a = result[i + e], b = result[i + (e + 1) % 3]
      const edge = Math.min(a, b) * vertexCount + Math.max(a, b)
      edges.set(edge, (edges.get(edge) || 0) + 1)
    }
  }
  const boundary = new Set()
  edges.forEach((count, edge) => {
    if (count === 1) {
      boundary.add(Math.floor(edge / vertexCount))
      boundary.add(edge % vertexCount)
    }
  })
  result.boundary = Array.from(boundary)
  cached.set(key, result)
  return result
}


function uvHull(uv, boundary) {
  const points = Array.from(boundary, i => [uv[i * 2], uv[i * 2 + 1]])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) -
    (b[1] - a[1]) * (c[0] - a[0])
  const half = values => {
    const result = []
    values.forEach(point => {
      while (result.length > 1 &&
        cross(result[result.length - 2], result[result.length - 1], point) <= 0) result.pop()
      result.push(point)
    })
    result.pop()
    return result
  }
  return half(points).concat(half(points.slice().reverse()))
}

function intersectsCell(hull, minimumU, minimumV, maximumU, maximumV) {
  if (!hull || hull.length < 3) return true
  for (let i = 0; i < hull.length; ++i) {
    const a = hull[i], b = hull[(i + 1) % hull.length]
    const dx = b[0] - a[0], dy = b[1] - a[1]
    const u = dy > 0 ? minimumU : maximumU
    const v = dx > 0 ? maximumV : minimumV
    if (dx * (v - a[1]) - dy * (u - a[0]) <= 0) return false
  }
  return true
}

function prepareSurface(positions, uv, indices, firstIndex, indexCount) {
  const faces = triangles(indices, firstIndex, indexCount, positions.length / 3)
  const blocks = new Array(16)
  const bounds = { minimumU: Infinity, minimumV: Infinity,
    maximumU: -Infinity, maximumV: -Infinity }
  for (let i = 0; i < uv.length; i += 2) {
    bounds.minimumU = Math.min(bounds.minimumU, uv[i])
    bounds.maximumU = Math.max(bounds.maximumU, uv[i])
    bounds.minimumV = Math.min(bounds.minimumV, uv[i + 1])
    bounds.maximumV = Math.max(bounds.maximumV, uv[i + 1])
  }
  const scaleU = 4 / Math.max(1e-12, bounds.maximumU - bounds.minimumU)
  const scaleV = 4 / Math.max(1e-12, bounds.maximumV - bounds.minimumV)
  for (let f = 0; f < faces.length; f += 3) {
    const a = faces[f], b = faces[f + 1], c = faces[f + 2]
    const u0 = uv[a * 2], v0 = uv[a * 2 + 1]
    const u1 = uv[b * 2], v1 = uv[b * 2 + 1]
    const u2 = uv[c * 2], v2 = uv[c * 2 + 1]
    const du1 = u1 - u0, dv1 = v1 - v0, du2 = u2 - u0, dv2 = v2 - v0
    const det = du1 * dv2 - du2 * dv1
    if (Math.abs(det) < 1e-16) continue
    const x0 = positions[a * 3], y0 = positions[a * 3 + 1], z0 = positions[a * 3 + 2]
    const x1 = positions[b * 3], y1 = positions[b * 3 + 1], z1 = positions[b * 3 + 2]
    const x2 = positions[c * 3], y2 = positions[c * 3 + 1], z2 = positions[c * 3 + 2]
    const ux = ((x1 - x0) * dv2 - (x2 - x0) * dv1) / det
    const uy = ((y1 - y0) * dv2 - (y2 - y0) * dv1) / det
    const uz = ((z1 - z0) * dv2 - (z2 - z0) * dv1) / det
    const vx = ((x2 - x0) * du1 - (x1 - x0) * du2) / det
    const vy = ((y2 - y0) * du1 - (y1 - y0) * du2) / det
    const vz = ((z2 - z0) * du1 - (z1 - z0) * du2) / det
    const column = Math.max(0, Math.min(3, Math.floor(((u0 + u1 + u2) / 3 - bounds.minimumU) * scaleU)))
    const row = Math.max(0, Math.min(3, Math.floor(((v0 + v1 + v2) / 3 - bounds.minimumV) * scaleV)))
    const key = row * 4 + column
    let block = blocks[key]
    if (!block) {
      block = { minimum: [Infinity, Infinity, Infinity],
        maximum: [-Infinity, -Infinity, -Infinity],
        faces: [],
        du: [ux, uy, uz], dv: [vx, vy, vz], deviation: 0,
        duRadius: [0, 0, 0], dvRadius: [0, 0, 0],
        uv: { minimumU: Infinity, minimumV: Infinity, maximumU: -Infinity, maximumV: -Infinity } }
      blocks[key] = block
    }
    block.faces.push(f)
    const dx = ux - block.du[0], dy = uy - block.du[1], dz = uz - block.du[2]
    const ex = vx - block.dv[0], ey = vy - block.dv[1], ez = vz - block.dv[2]
    ;[dx, dy, dz].forEach((v, i) => { block.duRadius[i] = Math.max(block.duRadius[i], Math.abs(v)) })
    ;[ex, ey, ez].forEach((v, i) => { block.dvRadius[i] = Math.max(block.dvRadius[i], Math.abs(v)) })
    block.deviation = Math.max(block.deviation,
      Math.sqrt(dx * dx + dy * dy + dz * dz + ex * ex + ey * ey + ez * ez))
    block.minimum[0] = Math.min(block.minimum[0], x0, x1, x2)
    block.minimum[1] = Math.min(block.minimum[1], y0, y1, y2)
    block.minimum[2] = Math.min(block.minimum[2], z0, z1, z2)
    block.maximum[0] = Math.max(block.maximum[0], x0, x1, x2)
    block.maximum[1] = Math.max(block.maximum[1], y0, y1, y2)
    block.maximum[2] = Math.max(block.maximum[2], z0, z1, z2)
    block.uv.minimumU = Math.min(block.uv.minimumU, u0, u1, u2)
    block.uv.maximumU = Math.max(block.uv.maximumU, u0, u1, u2)
    block.uv.minimumV = Math.min(block.uv.minimumV, v0, v1, v2)
    block.uv.maximumV = Math.max(block.uv.maximumV, v0, v1, v2)
  }
  return { positions, uv, faces, blocks: blocks.filter(Boolean), bounds,
    hull: uvHull(uv, faces.boundary) }
}
const measurementTrees=new WeakMap()
function faceTree(surface,faces) {
  const node={minimum:[Infinity,Infinity,Infinity],maximum:[-Infinity,-Infinity,-Infinity]}
  faces.forEach(f=>{
    for(let j=0;j<3;++j) for(let axis=0;axis<3;++axis) {
      const value=surface.positions[surface.faces[f+j]*3+axis]
      node.minimum[axis]=Math.min(node.minimum[axis],value)
      node.maximum[axis]=Math.max(node.maximum[axis],value)
    }
  })
  if(faces.length<=64) node.faces=faces
  else { const middle=Math.floor(faces.length/2);node.children=[faceTree(surface,faces.slice(0,middle)),faceTree(surface,faces.slice(middle))] }
  return node
}
function* visibleFaces(surface,block,origin,context) {
  if(!measurementTrees.has(block)) measurementTrees.set(block,faceTree(surface,block.faces))
  const pending=[measurementTrees.get(block)]
  while(pending.length) {
    const node=pending.pop(),points=corners(node.minimum,node.maximum)
      .map(p=>transform(context.matrix,p.map((v,i)=>v+origin[i])))
    if(PLANES.some(plane=>points.every(p=>plane(p)<0))) continue
    if(node.children) pending.push(...node.children)
    else yield* node.faces
  }
}

// Only merge a region when a lower bound on every contributing triangle's
// texel density proves the merged upper bound is tight. In particular, never
// combine the nearest depth of one triangle with another triangle's slope.
// Unmergeable regions retain their projective triangle for node-local clipping.
function* compactRegions(input) {
  const result = [], unique = new Map()
  for (const region of input) {
    if (!region.projection) { result.push(region); continue }
    const key = region.triangle.map(p => p.join(',')).sort().join(';') + ':' + region.projection.join(',')
    if (!unique.has(key)) unique.set(key, region)
  }
  const items = []
  let processed = 0
  for (const region of unique.values()) {
    const c = region.projection
    let minW = Infinity, maxW = 0, maxN = 0, deviation = 0, reference
    for (const [u,v] of region.triangle) {
      const x=c[0]+c[1]*u+c[2]*v, y=c[3]+c[4]*u+c[5]*v, w=c[6]+c[7]*u+c[8]*v
      const n=[c[1]*w-x*c[7],c[2]*w-x*c[8],c[4]*w-y*c[7],c[5]*w-y*c[8]]
      const norm=a=>spectral([a[0],a[1],0],[a[2],a[3],0])
      if (!reference) reference=n
      maxN=Math.max(maxN,norm(n))
      deviation=Math.max(deviation,norm(n.map((v,i)=>v-reference[i])))
      minW=Math.min(minW,w);maxW=Math.max(maxW,w)
    }
    const lowerN=Math.max(0,spectral([reference[0],reference[1],0],[reference[2],reference[3],0])-deviation)
    const upper=Math.min(region.pixelsPerUv,minW>0?maxN/(minW*minW):Infinity)
    const p=region.triangle
    const area=Math.abs((p[1][0]-p[0][0])*(p[2][1]-p[0][1])-(p[1][1]-p[0][1])*(p[2][0]-p[0][0]))/2
    items.push({region,upper,lower:maxW>0?lowerN/(maxW*maxW):0,area})
    if (++processed%64===0) yield
  }
  const pending = [items]
  while (pending.length) {
    const group = pending.pop()
    if (!group.length) continue
    const upper=group.reduce((v,item)=>Math.max(v,item.upper),0)
    const lower=group.reduce((v,item)=>Math.min(v,item.lower),Infinity)
    let merged=false
    if (group.length>2 && upper<=lower*1.25) {
      const points=group.flatMap(item=>item.region.triangle)
      const flat=new Float64Array(points.flat())
      const hull=uvHull(flat,points.map((p,i)=>i))
      let area=0
      for(let i=0;i<hull.length;i++) {
        const a=hull[i],b=hull[(i+1)%hull.length]
        area+=a[0]*b[1]-a[1]*b[0]
      }
      const covered=group.reduce((v,item)=>v+item.area,0)
      // A convex envelope is admissible only when it adds no empty UV space.
      // Terrain UV triangles do not overlap; clipped triangles preserve this.
      if(hull.length>=3 && Math.abs(Math.abs(area)/2-covered)<=Math.max(1e-14,covered*1e-8)) {
        for(let i=1;i+1<hull.length;i++) {
          const triangle=[hull[0],hull[i],hull[i+1]]
          result.push({triangle,pixelsPerUv:upper,
            projection:[0,upper,0,0,0,upper,1,0,0],
            uv:{minimumU:Math.min(...triangle.map(p=>p[0])),maximumU:Math.max(...triangle.map(p=>p[0])),
              minimumV:Math.min(...triangle.map(p=>p[1])),maximumV:Math.max(...triangle.map(p=>p[1]))}})
        }
        merged=true
      }
    }
    if(!merged) {
      if(group.length<=4) result.push(...group.map(item=>item.region))
      else {
        const extent=axis=>{
          const lo=axis?'minimumV':'minimumU',hi=axis?'maximumV':'maximumU'
          return group.reduce((v,item)=>Math.max(v,item.region.uv[hi]),-Infinity)-
            group.reduce((v,item)=>Math.min(v,item.region.uv[lo]),Infinity)
        }
        const axis=extent(1)>extent(0),lo=axis?'minimumV':'minimumU',hi=axis?'maximumV':'maximumU'
        group.sort((a,b)=>(a.region.uv[lo]+a.region.uv[hi])-(b.region.uv[lo]+b.region.uv[hi]))
        const middle=Math.floor(group.length/2)
        pending.push(group.slice(0,middle),group.slice(middle))
      }
    }
    yield
  }
  return result
}

function* surfaceMeasurements(surface,origin,context,boundsOnly=false,tight=false) {
  const m=context.matrix,rx=Array.from(m.slice(0,3)),ry=Array.from(m.slice(4,7)),rw=Array.from(m.slice(12,15))
  if(surface.faces.length && !surface.blocks.length) {
    return {pixelsPerUv:Infinity,visible:true,centerDistance:0}
  }
  let pixelsPerUv=0,visible=false,centerDistance=Infinity,refinable=false
  const inputRegions=[]
  const addRegion=region=>inputRegions.push(region)
  const uv={minimumU:Infinity,minimumV:Infinity,maximumU:-Infinity,maximumV:-Infinity}
  for (const block of surface.blocks) {
    const points=visibleBox(block,origin,context)
    if(!points.length) continue
    // A box may intersect the near plane through empty space. Only a fully
    // visible, shallow box can safely provide an economical whole-block bound.
    const complete=corners(block.minimum,block.maximum).every(p=>{
      const q=transform(m,p.map((v,i)=>v+origin[i]))
      return PLANES.every(plane=>plane(q)>=0)
    })
    const minDepth=Math.min(...points.map(p=>p[3]))
    const maxDepth=Math.max(...points.map(p=>p[3]))
    const shallow=complete && minDepth>0 && maxDepth<=minDepth*1.2
    if (!boundsOnly && block.faces && (!shallow || tight)) {
      let index=0,blockError=0
      for (const f of shallow ? block.faces : visibleFaces(surface,block,origin,context)) {
        const ids=Array.from(surface.faces.slice(f,f+3))
        const positions=ids.map(i=>Array.from(surface.positions.slice(i*3,i*3+3)))
        const tex=ids.map(i=>Array.from(surface.uv.slice(i*2,i*2+2)))
        let polygon=positions.map((p,i)=>transform(m,p.map((v,j)=>v+origin[j])).concat(tex[i]))
        if(!shallow) for (const plane of PLANES) {
          const clipped=[]
          for(let j=0;j<polygon.length;++j) {
            const a=polygon[j],b=polygon[(j+1)%polygon.length],da=plane(a),db=plane(b)
            if(da>=0) clipped.push(a)
            if((da<0)!==(db<0)) clipped.push(interpolate(a,b,da/(da-db)))
          }
          polygon=clipped
          if(!polygon.length) break
        }
        if(polygon.length>=3) {
          const u1=tex[1][0]-tex[0][0],v1=tex[1][1]-tex[0][1]
          const u2=tex[2][0]-tex[0][0],v2=tex[2][1]-tex[0][1],det=u1*v2-u2*v1
          if(Math.abs(det)>=1e-16) {
            // Derivatives are cheap scratch. Keeping two arrays per triangle
            // across views made precise measurement retain unbounded JS data.
            const a=positions[1].map((v,i)=>v-positions[0][i]),b=positions[2].map((v,i)=>v-positions[0][i])
            const du=a.map((v,i)=>(v*v2-b[i]*v1)/det),dv=a.map((v,i)=>(b[i]*u1-v*u2)/det)
            const depth=Math.min(...polygon.map(p=>p[3]))
            const region={uv:{minimumU:Infinity,minimumV:Infinity,maximumU:-Infinity,maximumV:-Infinity},pixelsPerUv:0}
            polygon.forEach(p=>{
              region.uv.minimumU=Math.min(region.uv.minimumU,p[4]);region.uv.maximumU=Math.max(region.uv.maximumU,p[4])
              region.uv.minimumV=Math.min(region.uv.minimumV,p[5]);region.uv.maximumV=Math.max(region.uv.maximumV,p[5])
              const nx=p[0]/p[3],ny=p[1]/p[3]
              centerDistance=Math.min(centerDistance,Math.hypot(nx,ny))
              const x=rx.map((v,i)=>context.sx*(v-nx*rw[i])),y=ry.map((v,i)=>context.sy*(v-ny*rw[i]))
              region.pixelsPerUv=Math.max(region.pixelsPerUv,depth>1e-9
                ? spectral([dot(x,du),dot(x,dv),0],[dot(y,du),dot(y,dv),0])/depth : Infinity)
            })
            if(region.uv.maximumU>region.uv.minimumU && region.uv.maximumV>region.uv.minimumV) {
              visible=true
              if(shallow) blockError=Math.max(blockError,region.pixelsPerUv)
              else {
                const clip=positions.map(p=>transform(m,p.map((v,j)=>v+origin[j])))
                const projection=[]
                ;[[0,context.sx],[1,context.sy],[3,1]].forEach(([axis,scale])=>{
                  const a=clip[0][axis]*scale,b=clip[1][axis]*scale,c=clip[2][axis]*scale
                  const du=((b-a)*v2-(c-a)*v1)/det,dv=((c-a)*u1-(b-a)*u2)/det
                  projection.push(a-du*tex[0][0]-dv*tex[0][1],du,dv)
                })
                for(let j=1;j+1<polygon.length;++j) {
                  const triangle=[polygon[0],polygon[j],polygon[j+1]].map(p=>p.slice(4,6))
                  addRegion({uv:{minimumU:Math.min(...triangle.map(p=>p[0])),maximumU:Math.max(...triangle.map(p=>p[0])),
                    minimumV:Math.min(...triangle.map(p=>p[1])),maximumV:Math.max(...triangle.map(p=>p[1]))},
                    pixelsPerUv:region.pixelsPerUv,projection,triangle})
                }
              }
              pixelsPerUv=Math.max(pixelsPerUv,region.pixelsPerUv)
              Object.keys(uv).forEach(key=>{uv[key]=key.startsWith('minimum')
                ?Math.min(uv[key],region.uv[key]):Math.max(uv[key],region.uv[key])})
            }
          }
        }
        if(++index%64===0) yield
      }
      // Tighten the existing bound without exporting thousands of extra
      // triangles. Partially clipped/deep blocks retain local projective data.
      if(shallow) addRegion({uv:block.uv,pixelsPerUv:blockError})
      yield
      continue
    }
    refinable=refinable || !tight && Boolean(block.faces && block.faces.length)
    visible=true
    Object.keys(uv).forEach(key=>{
      uv[key]=key.startsWith('minimum')?Math.min(uv[key],block.uv[key]):Math.max(uv[key],block.uv[key])
    })
    const region={uv:block.uv,pixelsPerUv:0}
    const minW=Math.min(...points.map(p=>p[3]))
    if(!(minW>1e-9)) {pixelsPerUv=region.pixelsPerUv=Infinity;addRegion(region);continue}
    points.forEach(p=>{
      const nx=p[0]/p[3],ny=p[1]/p[3]
      centerDistance=Math.min(centerDistance,Math.hypot(nx,ny))
      const x=rx.map((v,i)=>context.sx*(v-nx*rw[i])),y=ry.map((v,i)=>context.sy*(v-ny*rw[i]))
      // A norm is convex in projected position. Intersection vertices and the
      // minimum visible w bound the block, including the cached slope residual.
      const derivative=spectral([dot(x,block.du),dot(x,block.dv),0],[dot(y,block.du),dot(y,block.dv),0])
      // Project derivative intervals before bounding their residual. Depth-only
      // variation must not be charged as a full screen-space slope change.
      const radius=(row,r)=>row.reduce((sum,v,i)=>sum+Math.abs(v)*r[i],0)
      const residual=Math.min(spectral(x,y)*block.deviation,
        Math.hypot(radius(x,block.duRadius),radius(x,block.dvRadius),
          radius(y,block.duRadius),radius(y,block.dvRadius)))
      region.pixelsPerUv=Math.max(region.pixelsPerUv,(derivative+residual)/minW)
    })
    pixelsPerUv=Math.max(pixelsPerUv,region.pixelsPerUv)
    addRegion(region)
    yield
  }
  const regions=boundsOnly?inputRegions:yield* compactRegions(inputRegions)
  return {pixelsPerUv,visible,uv,centerDistance,regions,refinable}
}

function measurementRefinements(plan,measure) {
  if(plan.quality.planningComplete===false || plan.quality.meetsTarget!==false) return []
  const possible=plan.draws.filter(draw=>(measure(draw)||{}).refinable)
  const urgent=possible.filter(draw=>draw.imageryPixelError>plan.quality.targetPixelError)
  // A bound that already passes can still occupy another region's quota.
  return urgent.length?urgent:possible
}
function regionError(region,cell) {
  const c=region.projection
  if(!c) return region.pixelsPerUv
  if(region.numeratorBound>=0) {
    const u0=Math.max(cell.minimumU,region.uv.minimumU),u1=Math.min(cell.maximumU,region.uv.maximumU)
    const v0=Math.max(cell.minimumV,region.uv.minimumV),v1=Math.min(cell.maximumV,region.uv.maximumV)
    if(u0>=u1 || v0>=v1) return 0
    const w=c[6]+Math.min(c[7]*u0,c[7]*u1)+Math.min(c[8]*v0,c[8]*v1)
    return Math.min(region.pixelsPerUv,w>0?region.numeratorBound/(w*w):Infinity)
  }
  let polygon=region.triangle
  const bounds=[cell.minimumU,cell.maximumU,cell.minimumV,cell.maximumV]
  for(let edge=0;edge<4 && polygon.length;++edge) {
    const axis=Math.floor(edge/2),sign=edge%2?-1:1,bound=bounds[edge],out=[]
    for(let i=0;i<polygon.length;++i) {
      const a=polygon[i],b=polygon[(i+1)%polygon.length],da=sign*(a[axis]-bound),db=sign*(b[axis]-bound)
      if(da>=0) out.push(a)
      if((da<0)!==(db<0)) {const t=da/(da-db);out.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])])}
    }
    polygon=out
  }
  let minimumW=Infinity,maximum=0
  const samples=[]
  for(const [u,v] of polygon) {
    const x=c[0]+c[1]*u+c[2]*v,y=c[3]+c[4]*u+c[5]*v,w=c[6]+c[7]*u+c[8]*v
    minimumW=Math.min(minimumW,w)
    const numerator=spectral([c[1]*w-x*c[7],c[2]*w-x*c[8],0],
      [c[4]*w-y*c[7],c[5]*w-y*c[8],0])
    samples.push([w,numerator])
    if(w>0) maximum=Math.max(maximum,numerator/(w*w))
  }
  let area=0
  for(let i=1;i+1<polygon.length;i++) {
    const a=polygon[0],b=polygon[i],c=polygon[i+1]
    area+=Math.abs((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))
  }
  if(!area) return 0
  if(!(minimumW>0)) return Infinity
  // N(u,v) is affine and its spectral norm is convex. At a given W, the
  // largest convex combination of vertex norms uses at most two vertices.
  // Maximise (a*W+b)/W^2 on every such segment, including interior extrema.
  // This preserves the correlation of numerator and depth without sampling
  // away a peak or combining a far numerator with an unrelated near depth.
  for(let i=0;i<samples.length;i++) for(let j=i+1;j<samples.length;j++) {
    const [w,n]=samples[i],[otherW,otherN]=samples[j]
    const dw=otherW-w,dn=otherN-n
    if(dw===0 || dn/dw<=0) continue
    const critical=2*(w-n*dw/dn)
    if(critical>Math.min(w,otherW) && critical<Math.max(w,otherW)) {
      const t=(critical-w)/dw
      maximum=Math.max(maximum,(n+t*dn)/(critical*critical))
    }
  }
  return maximum
}

function measureSurface(surface,origin,context,tight=false) {
  const work=surfaceMeasurements(surface,origin,context,false,tight)
  let result
  do { result=work.next() } while(!result.done)
  return result.value
}
function drain(work) {
  let result
  do { result = work.next() } while (!result.done)
  return result.value
}
function runAsync(work, yieldWork) { return new CooperativeTask(work).run(yieldWork) }
async function measureSurfaceAsync(surface, origin, context, yieldWork) {
  return runAsync(surfaceMeasurements(surface, origin, context), yieldWork)
}
function clipPolygon(polygon,axis,boundary,greater) {
  const result=[]
  for(let i=0;i<polygon.length;++i) {
    const a=polygon[i],b=polygon[(i+1)%polygon.length]
    const da=(a[axis]-boundary)*(greater?1:-1),db=(b[axis]-boundary)*(greater?1:-1)
    if(da>=0) result.push(a)
    if((da<0)!==(db<0)) {
      const point=interpolate(a,b,da/(da-db));point[axis]=boundary;result.push(point)
    }
  }
  return result
}
const partitionCaches = new WeakMap(), partitionTemplates = new Map(), partitionLru = new Map()
let partitionCacheBytes = 0, partitionCacheHits = 0
const PARTITION_CACHE_LIMIT = 2 * 1024 * 1024
const indexedPartitionFaces = new WeakMap()
function* partitionFaces(surface, bounds) {
  if (surface.uvBlocks) {
    const blocks = surface.uvBlocks
    for (let i = 0; i < blocks.length; i += 4) {
      if (blocks[i+2] <= bounds.minimumU || blocks[i] >= bounds.maximumU ||
          blocks[i+3] <= bounds.minimumV || blocks[i+1] >= bounds.maximumV) continue
      const first = i / 4 * 192, end = Math.min(first + 192, surface.faces.length)
      for (let f = first; f < end; f += 3) yield f
    }
    return
  }
  if (!indexedPartitionFaces.has(surface)) indexedPartitionFaces.set(surface,
    !!surface.blocks && surface.blocks.every(b => b.faces) &&
    surface.blocks.reduce((count, b) => count + b.faces.length, 0) * 3 === surface.faces.length)
  if (!indexedPartitionFaces.get(surface)) {
    for (let f = 0; f < surface.faces.length; f += 3) yield f
    return
  }
  const faces = []
  for (const block of surface.blocks) {
    const uv = block.uv
    if (uv.maximumU > bounds.minimumU && uv.minimumU < bounds.maximumU &&
        uv.maximumV > bounds.minimumV && uv.minimumV < bounds.maximumV) faces.push(...block.faces)
  }
  faces.sort((a, b) => a - b)
  yield* faces
}
function partitionEntry(surface, cell) {
  let cache = partitionCaches.get(surface)
  if (!cache || !cache.active) {
    let hash = 2166136261
    for (const value of surface.uv) hash = Math.imul(hash ^ (value * 16777216), 16777619)
    for (const value of surface.faces) hash = Math.imul(hash ^ value, 16777619)
    const key = [surface.uv.length, surface.faces.length, hash].join('/')
    let templates = partitionTemplates.get(key)
    if (!templates) { templates = []; partitionTemplates.set(key, templates) }
    const equal = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])
    cache = templates.find(c => equal(c.template.uv, surface.uv) && equal(c.template.faces, surface.faces))
    if (!cache) {
      cache = new Map(); cache.active = true
      cache.template = { cache, key, uv: surface.uv, faces: surface.faces,
        bytes: 128 + key.length * 2 + surface.uv.byteLength + (surface.faces.byteLength || surface.faces.length * 8) }
      templates.push(cache); partitionCacheBytes += cache.template.bytes
    }
    partitionCaches.set(surface, cache)
  }
  partitionLru.delete(cache.template); partitionLru.set(cache.template, true)
  const b = cell.bounds, key = [b.minimumU, b.maximumU, b.minimumV, b.maximumV].join('/')
  let entry = cache.get(key)
  if (!entry) {
    entry = { owner: cache, key, bytes: 96 + key.length * 2 }
    cache.set(key, entry); partitionCacheBytes += entry.bytes
  }
  partitionLru.delete(entry); partitionLru.set(entry, true)
  return entry
}
function trimPartitions() {
  while (partitionCacheBytes > PARTITION_CACHE_LIMIT && partitionLru.size) {
    const entry = partitionLru.keys().next().value
    partitionLru.delete(entry); partitionCacheBytes -= entry.bytes
    if (entry.cache) {
      const cache = entry.cache, templates = partitionTemplates.get(entry.key)
      cache.active = false
      templates.splice(templates.indexOf(cache), 1)
      if (!templates.length) partitionTemplates.delete(entry.key)
      cache.forEach(value => { partitionLru.delete(value); partitionCacheBytes -= value.bytes })
      cache.clear()
    } else entry.owner.delete(entry.key)
  }
}
function* partitionTopology(surface, cell, entry) {
  if (entry.topology) { ++partitionCacheHits; return entry.topology }
  const faces = surface.faces, uv = surface.uv, bounds = cell.bounds
  const indices = [], texture = [], anchors = [], weights = []
  let processed = 0
  for (const f of partitionFaces(surface, bounds)) {
    const ids = [faces[f], faces[f + 1], faces[f + 2]]
    const polygon = ids.map((i, j) => [uv[i * 2], uv[i * 2 + 1], +(j === 0), +(j === 1), +(j === 2)])
    const minU = Math.min(...polygon.map(p => p[0])), maxU = Math.max(...polygon.map(p => p[0]))
    const minV = Math.min(...polygon.map(p => p[1])), maxV = Math.max(...polygon.map(p => p[1]))
    if (maxU > bounds.minimumU && minU < bounds.maximumU && maxV > bounds.minimumV && minV < bounds.maximumV) {
      if (minU >= bounds.minimumU && maxU <= bounds.maximumU && minV >= bounds.minimumV && maxV <= bounds.maximumV) indices.push(...ids)
      else {
        let clipped = clipPolygon(polygon, 0, bounds.minimumU, true)
        clipped = clipPolygon(clipped, 0, bounds.maximumU, false)
        clipped = clipPolygon(clipped, 1, bounds.minimumV, true)
        clipped = clipPolygon(clipped, 1, bounds.maximumV, false)
        for (let i = 2; i < clipped.length; ++i) {
          const p = clipped[0], q = clipped[i - 1], r = clipped[i]
          if (Math.abs((q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0])) < 1e-16) continue
          for (const point of [p, q, r]) {
            texture.push(point[0], point[1]); anchors.push(...ids); weights.push(point[2], point[3], point[4])
          }
        }
      }
    }
    if (++processed % 64 === 0) yield
  }
  const topology = { indices: new Uint16Array(indices), uv: new Float32Array(texture),
    anchors: new Uint16Array(anchors), weights: new Float64Array(weights) }
  entry.topology = topology
  const bytes = topology.indices.byteLength + topology.uv.byteLength + topology.anchors.byteLength + topology.weights.byteLength
  if (partitionLru.has(entry)) { entry.bytes += bytes; partitionCacheBytes += bytes }
  entry.cost = topology.indices.byteLength + topology.uv.length * 10
  trimPartitions()
  return topology
}
function* partitionSteps(surface, cells, maximumBytes = Infinity) {
  // The caller grants transfer/output capacity before this producer runs.
  // Price every cell before allocating output or clipped-topology arrays.
  const requiredBytes = yield* partitionCost(surface, cells)
  if (requiredBytes > maximumBytes) return {limited: true, requiredBytes}
  const output = []
  for (const cell of cells) {
    const entry = partitionEntry(surface, cell), topology = yield* partitionTopology(surface, cell, entry)
    const positions = new Float32Array(topology.uv.length / 2 * 3)
    for (let v = 0; v < topology.uv.length / 2; ++v) {
      for (let axis = 0; axis < 3; ++axis) {
        let value = 0
        for (let j = 0; j < 3; ++j) value += topology.weights[v * 3 + j] * surface.positions[topology.anchors[v * 3 + j] * 3 + axis]
        positions[v * 3 + axis] = value
      }
      if (v % 192 === 191) yield
    }
    if (positions.length || topology.indices.length) output.push({ cell, positions,
      uv: topology.uv.slice(), indices: topology.indices.slice() })
  }
  return output
}
function partitionSurface(surface, cells) { return drain(partitionSteps(surface, cells)) }
function createPartitionTask(surface, cells, maximumBytes) { return new CooperativeTask(partitionSteps(surface, cells, maximumBytes)) }
async function partitionSurfaceAsync(surface, cells, yieldWork) { return runAsync(partitionSteps(surface, cells), yieldWork) }
function attachSurface(summary, positions, uv, indices, firstIndex, indexCount) {
  return Object.assign({}, summary, { positions, uv,
    faces: triangles(indices, firstIndex, indexCount, positions.length / 3) })
}
// Count the same clipped topology without allocating position/UV buffers.
// This cost belongs to the whole imagery cut, before requests or GPU staging.
function* partitionCost(surface, cells, cache = true) {
  let bytes = 0
  for (const cell of cells) {
    const entry = cache ? partitionEntry(surface, cell) : {}
    if (entry.cost !== undefined) { bytes += entry.cost; ++partitionCacheHits; continue }
    let cost = 0
    const uv = surface.uv, faces = surface.faces, b = cell.bounds
    let processed = 0
    for (const f of partitionFaces(surface, b)) {
      const polygon = [faces[f], faces[f+1], faces[f+2]].map(i => [uv[i*2], uv[i*2+1]])
      const minU=Math.min(...polygon.map(p=>p[0])),maxU=Math.max(...polygon.map(p=>p[0]))
      const minV=Math.min(...polygon.map(p=>p[1])),maxV=Math.max(...polygon.map(p=>p[1]))
      if (maxU>b.minimumU && minU<b.maximumU && maxV>b.minimumV && minV<b.maximumV) {
        if (minU>=b.minimumU && maxU<=b.maximumU && minV>=b.minimumV && maxV<=b.maximumV) cost += 6
        else {
          let clipped=clipPolygon(polygon,0,b.minimumU,true)
          clipped=clipPolygon(clipped,0,b.maximumU,false)
          clipped=clipPolygon(clipped,1,b.minimumV,true)
          clipped=clipPolygon(clipped,1,b.maximumV,false)
          for(let i=2;i<clipped.length;++i) {
            const p=clipped[0],q=clipped[i-1],r=clipped[i]
            if(Math.abs((q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]))>=1e-16) cost+=60
          }
        }
      }
      if (++processed % 64 === 0) yield
    }
    entry.cost=cost; bytes+=cost; if (cache) trimPartitions()
  }
  return bytes
}
function* partitionPlanSteps(surface, cells, cache = true) {
  const plan = []
  for (const cell of cells) {
    plan.push({key: cell.key, bytes: yield* partitionCost(surface, [cell], cache)})
    yield
  }
  return plan
}
function createPartitionPlanTask(surface, cells) { return new CooperativeTask(partitionPlanSteps(surface, cells)) }
// Prepared UV scratch belongs to the caller. Never retain it in the topology
// cache beyond this task, including cancellation. No positions are required.
function* uvPartitionSteps(uv, faces, cells) {
  // CBDAM strips have local face order. Fixed blocks reject unrelated cells
  // without a persistent cache or one full triangle scan per imagery tile.
  const blocks = new Float64Array(Math.ceil(faces.length / 192) * 4)
  for (let first = 0; first < faces.length; first += 192) {
    let loU = Infinity, loV = Infinity, hiU = -Infinity, hiV = -Infinity
    for (let f = first; f < Math.min(first + 192, faces.length); ++f) {
      const index = faces[f] * 2, u = uv[index], v = uv[index + 1]
      loU = Math.min(loU, u); hiU = Math.max(hiU, u)
      loV = Math.min(loV, v); hiV = Math.max(hiV, v)
    }
    blocks.set([loU, loV, hiU, hiV], first / 192 * 4)
    yield
  }
  return yield* partitionPlanSteps({uv, faces, uvBlocks: blocks}, cells, false)
}
function createUvPartitionPlanTask(uv, faces, cells) {
  return new CooperativeTask(uvPartitionSteps(uv, faces, cells))
}
function partitionByteEstimate(surface, cells) { return drain(partitionCost(surface, cells)) }
function* fitPartitionSteps(initial, options, modelFor) {
  if (!(options.maximumPartitionBytes > 0)) return initial
  const requested = options.targetPixelError || 1.25
  // Keep scalar estimates for this fit even when the shared topology cache
  // evicts a model. Coarsening one sibling group must not rescan every other
  // triangle in a large cut. No topology or GPU buffers are retained here.
  const estimates = new WeakMap()
  const cost = function* (plan) {
    const groups = new Map()
    plan.draws.forEach(draw => {
      const source = draw.sourceTexture || draw.texture
      if (draw.texture.level <= source.level) return
      const id = draw.resourceId || draw.geometryKey
      if (!groups.has(id)) groups.set(id, { model: modelFor(draw), cells: new Map() })
      const t = textureCellTransform(source, draw.texture)
      const key = `${draw.texture.level}/${draw.texture.matrix}/${draw.texture.row}/${draw.texture.column}`
      groups.get(id).cells.set(key, { bounds: {
        minimumU: -t.offsetX / t.scale, maximumU: (1 - t.offsetX) / t.scale,
        minimumV: -t.offsetY / t.scale, maximumV: (1 - t.offsetY) / t.scale } })
    })
    let bytes = 0
    for (const group of groups.values()) {
      if (!estimates.has(group.model)) estimates.set(group.model, new Map())
      const known = estimates.get(group.model)
      for (const cell of group.cells.values()) {
        const b = cell.bounds
        const key = [b.minimumU, b.maximumU, b.minimumV, b.maximumV].join('/')
        if (!known.has(key)) known.set(key, yield* partitionCost(group.model, [cell]))
        bytes += known.get(key)
      }
    }
    return bytes
  }
  const result = Object.assign({}, initial, { draws: initial.draws.slice(), quality: Object.assign({}, initial.quality) })
  let bytes = yield* cost(result), limited = false
  // Capacity admission is local to a sibling group. Never replace the original
  // SSE demand with a whole-view target or clear the native refinement history.
  while (bytes > options.maximumPartitionBytes) {
    const parents = new Map()
    result.draws.forEach(draw => {
      const parent = parentTextureTile(draw.texture)
      if (!parent) return
      const key = `${parent.level}/${parent.matrix}/${parent.row}/${parent.column}`
      if (!parents.has(key)) parents.set(key, { tile: parent, error: 0, items: [] })
      const group = parents.get(key)
      group.error = Math.max(group.error, draw.imageryPixelError * 2)
      group.items.push(draw)
    })
    const groups = Array.from(parents.values()).sort((a,b)=>a.error-b.error ||
      a.tile.level-b.tile.level || a.tile.row-b.tile.row || a.tile.column-b.tile.column)
    let admitted = false
    for (const group of groups) {
      // A parent can replace only a complete visible sibling cut, including
      // descendants already split more deeply in another part of that region.
      const inside = tile => tile.matrix-tile.level === group.tile.matrix-group.tile.level &&
        tile.level >= group.tile.level &&
        Math.floor(tile.row / Math.pow(2,tile.level-group.tile.level)) === group.tile.row &&
        Math.floor(tile.column / Math.pow(2,tile.level-group.tile.level)) === group.tile.column
      if (result.draws.some(draw=>inside(draw.texture) && draw.texture.level>group.tile.level+1)) continue
      const merged = new Map()
      group.items.forEach(draw=>{
        const id = draw.resourceId || draw.geometryKey || draw.key && JSON.stringify(draw.key)
        const source = draw.sourceTexture || draw.texture, t=textureCellTransform(source,group.tile)
        if (!merged.has(id)) merged.set(id,Object.assign({},draw,{
          texture:group.tile,sourceTexture:source,imageryCellScale:t.scale,
          imageryCellOffsetX:t.offsetX,imageryCellOffsetY:t.offsetY,
          imageryClipCell:group.tile.level>source.level,imageryPixelError:group.error,
          imageryPriority:group.error,imageryDesiredLevel:group.tile.level,imageryCapacityCoarsened:true }))
      })
      const old=result.draws
      const items=new Set(group.items)
      result.draws=old.filter(draw=>!items.has(draw)).concat(Array.from(merged.values()))
      const next=yield* cost(result)
      if(next<=bytes) { bytes=next;admitted=true;limited=true;break }
      result.draws=old
    }
    if(!admitted) throw new Error('Imagery base partition exceeds capacity')
  }
  const keys=new Set(result.draws.map(draw=>`${draw.texture.level}/${draw.texture.matrix}/${draw.texture.row}/${draw.texture.column}`))
  const levels=result.draws.map(draw=>draw.texture.level)
  const error=result.draws.reduce((maximum,draw)=>Math.max(maximum,draw.imageryPixelError),0)
  Object.assign(result.quality,{
    targetPixelError:requested,feasiblePixelError:Math.max(requested,error),measuredMaxPixelError:error,
    limitedByPartitionBudget:limited || initial.quality.limitedByPartitionBudget,limitedByBudget:result.quality.limitedByBudget||limited,
    partitionBytes:bytes,selectedTextureCount:keys.size,desiredTextureCount:keys.size,
    renderedDrawCount:result.draws.length,desiredDrawCount:result.draws.length,
    selectedLevelMinimum:levels.length?Math.min(...levels):null,
    selectedLevelMaximum:levels.length?Math.max(...levels):null,meetsTarget:error<=requested*1.001 })

  return result
}
function fitImageryPartitionBudget(initial, options, modelFor) { return drain(fitPartitionSteps(initial, options, modelFor)) }
function partitionCacheStats() { return { bytes: partitionCacheBytes, hits: partitionCacheHits, entries: partitionLru.size } }
module.exports = { triangles, projectedViewChange, regionError, prepareSurface, attachSurface, previewSurface, measureSurface, measureSurfaceAsync, surfaceMeasurements, measurementRefinements, projectionContext, partitionSurface, createPartitionPlanTask, createUvPartitionPlanTask, createPartitionTask, partitionSurfaceAsync, partitionByteEstimate, partitionCacheStats, fitImageryPartitionBudget, fitPartitionSteps, intersectsCell }
