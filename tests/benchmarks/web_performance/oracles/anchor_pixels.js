'use strict'

const fs = require('fs')
const {frozenCut} = require('./texture_density')
const {projectTriangle, clipTriangle} = require('../../../reference/sdk/js/terrain/triangle_projection')
const {backFacing} = require('../../../reference/sdk/js/terrain/surface_facing')
const {spectral2} = require('../../../reference/sdk/js/math/projection')
const {quadrantBinding} = require('../../../../sdk/js/terrain/terrain_scene')
const {rgbaBytes} = require('../../../../sdk/js/imagery/texture_bytes')

// Untimed CPU reference at pixel centres. Interpolate inverse eye depth and
// UV/w in screen space, as the perspective-correct texture lookup does. Only
// the closest triangle contributes to a sampled anchor's reported error.
function rasterize(points, target, probe, texelsPerUv) {
  const {width,height,depth,winner,error} = target
  const [a,b,c] = points.map(p => {
    const w = 1/p[3]
    return [(1+p[0]*w)*width/2,(1+p[1]*w)*height/2,w,p[4]*w,p[5]*w]
  })
  const bx=b[0]-a[0], by=b[1]-a[1], cx=c[0]-a[0], cy=c[1]-a[1]
  const det=bx*cy-by*cx
  if (!det) return
  const x0=Math.max(0,Math.ceil(Math.min(a[0],b[0],c[0])-.5)), x1=Math.min(width-1,Math.floor(Math.max(a[0],b[0],c[0])-.5))
  const y0=Math.max(0,Math.ceil(Math.min(a[1],b[1],c[1])-.5)), y1=Math.min(height-1,Math.floor(Math.max(a[1],b[1],c[1])-.5))
  if (x0>x1 || y0>y1) return
  const dx=i=>((b[i]-a[i])*cy-(c[i]-a[i])*by)/det
  const dy=i=>((c[i]-a[i])*bx-(b[i]-a[i])*cx)/det
  const rx=dx(2), ry=dy(2), ux=dx(3), uy=dy(3), vx=dx(4), vy=dy(4)
  for (let y=y0;y<=y1;++y) for (let x=x0;x<=x1;++x) {
    const px=x+.5-a[0], py=y+.5-a[1]
    const l1=(px*cy-py*cx)/det, l2=(py*bx-px*by)/det
    if (l1<0 || l2<0 || l1+l2>1) continue
    const r=a[2]+px*rx+py*ry, at=y*width+x
    if (r<depth[at]) continue
    depth[at]=r
    winner[at]=probe
    if (!probe) continue
    const u=(a[3]+px*ux+py*uy)/r, v=(a[4]+px*vx+py*vy)/r
    const j00=(ux-u*rx)/r, j01=(uy-u*ry)/r, j10=(vx-v*rx)/r, j11=(vy-v*ry)/r
    const area=Math.abs(j00*j11-j01*j10)
    // The largest singular value of the inverse Jacobian is sigmaMax / |det|.
    error[at]=area ? spectral2(j00,j01,j10,j11)/(area*texelsPerUv) : Infinity
  }
}

function sample(directory, measure, all=false) {
  const {receipt,index,cut,context,adapter,array,endpoint}=frozenCut(directory,measure.phase)
  if (measure.geometrySha256!==index.sha256 || measure.topologySha256!==endpoint.topology.sha256)
    throw Error('Probe identities differ from the frozen geometry')
  const selection=all ? [] : measure.anchorLimits
  if (all) for (const d of cut.draws) if (d.visible) for(let q=0;q<4;++q)
    selection.push({key:[d.level,...d.id,d.fragment,q].join('/'),level:Math.min(adapter.source.maximum_level,d.anchor[0]+adapter.levelOffset+1)})
  const probes=selection.map(p=>({...p,pixels:0,aboveTarget:0,maxPixelError:0,maxPixel:null}))
  const ids=new Map(probes.map((p,i)=>[p.key,i+1]))
  const {width,height}=cut.camera, size=width*height
  const target={width,height,depth:new Float64Array(size),winner:new Uint32Array(size),error:new Float64Array(size)}
  for (const draw of cut.draws) {
    if (!draw.visible) continue
    const layout=index.layouts[draw.positionKey.split('/').slice(7,-1).join('/')]
    const bytes=array(draw.positionKey), packed=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4)
    const vertices=new Float32Array(packed.length/4*3)
    for(let i=0;i<vertices.length/3;++i) for(let axis=0;axis<3;++axis) vertices[i*3+axis]=packed[i*4+axis]
    const uv=array(layout.uv), cells=array(layout.cells), indices=array(layout.indices)
    const prefix=[draw.level,...draw.id,draw.fragment].join('/')+'/'
    const selected=[0,1,2,3].map(q=>ids.get(prefix+q)||0)
    const scale=selected.map((id,q)=>id
      ? 2*adapter.source.tile_size*quadrantBinding(adapter,draw,q,probes[id-1].level).uvScale : 1)
    for(let first=0;first<indices.length;first+=3) {
      const clip=projectTriangle(vertices,uv,indices,first,draw.origin,context.matrix)
      if(backFacing(clip))continue
      const polygon=clipTriangle(clip), cell=2*indices[first], q=cells[cell]+2*cells[cell+1]
      for(let i=2;i<polygon.length;++i) rasterize([polygon[0],polygon[i-1],polygon[i]],target,selected[q],scale[q])
    }
  }
  let covered=0
  for(let i=0;i<size;++i) {
    if (target.depth[i]>0) ++covered
    const probe=probes[target.winner[i]-1]
    if (!probe) continue
    ++probe.pixels
    if (target.error[i]>1.25) ++probe.aboveTarget
    if (target.error[i]>probe.maxPixelError) {
      probe.maxPixelError=target.error[i]
      probe.maxPixel=[i%width,height-1-Math.floor(i/width)]
    }
  }
  const result={phase:measure.phase,source:receipt.source,geometrySha256:index.sha256,topologySha256:endpoint.topology.sha256,covered}
  if (!all) return {...result,probes}
  const tiles=new Set(), resources=new Set(), members=new Set()
  for(let y=0;y<adapter.source.level_zero_rows;++y) for(let x=0;x<adapter.source.level_zero_columns;++x)
    tiles.add([0,y,x].join('/'))
  function include(draw) {
    resources.add(draw.positionKey)
    const layout=index.layouts[draw.positionKey.split('/').slice(7,-1).join('/')]
    for(const field of ['uv','cells','indices'])resources.add(layout[field])
  }
  for(const row of index.cuts) if(row.root) for(const draw of row.draws)include(draw)
  const selectedLevels = {}, anchorErrors = {}
  let visibleQuadrants=0
  for(const draw of cut.draws) if(draw.visible) for(let q=0;q<4;++q) {
    const p=probes[ids.get([draw.level,...draw.id,draw.fragment,q].join('/'))-1]
    if (!p.pixels) continue
    include(draw);members.add(draw.positionKey);++visibleQuadrants
    const level=Math.min(p.level,Math.max(0,p.level+Math.ceil(Math.log2(p.maxPixelError/1.25))))
    selectedLevels[p.key] = level
    anchorErrors[p.key] = p.maxPixelError
    const tile=quadrantBinding(adapter,draw,q,level).resource
    tiles.add([level,tile.row,tile.column].join('/'))
  }
  const geometryBytes=[...resources].reduce((sum,key)=>sum+index.entries[key].bytes,0)
  const textureBytes=tiles.size*rgbaBytes(adapter.source.tile_size,adapter.source.tile_size,true)
  return {...result,visibleMembers:members.size,visibleQuadrants,tiles:tiles.size,geometryBytes,textureBytes,
    totalBytes:geometryBytes+textureBytes,limited:probes.filter(p=>p.aboveTarget),
    selectedLevels, anchorErrors, visibleKeys:probes.filter(p=>p.pixels).map(p=>p.key)}
}

if(require.main===module) console.log(JSON.stringify(sample(process.argv[2],JSON.parse(fs.readFileSync(process.argv[3])),process.argv[4]==='--all'),null,2))
module.exports={rasterize,sample}
