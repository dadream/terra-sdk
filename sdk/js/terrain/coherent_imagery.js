'use strict'

const {rgbaBytes} = require('../imagery/texture_bytes')
const {RequestQueue} = require('../runtime/request_queue')
const {surfaceBinding} = require('../runtime/frame_surfaces')
const {abortError} = require('../transport/hal_response')

// Source-space cells are north-first, independent of CBDAM fragment identity.
// A quadrant is contained in one dyadic cell; a 2x2 atlas lets that cell use
// its four children without increasing the terrain tessellation.
const id = (z,y,x) => z+'/'+y+'/'+x
const cellAt = (cell,z) => {
  const scale=2**(cell.level-z)
  return {level:z,row:Math.floor(cell.row/scale),column:Math.floor(cell.column/scale)}
}
const cellId = cell => id(cell.level,cell.row,cell.column)
function footprint(binding) {
  const [, , z,y,x]=binding.texture.split('/')
  const depth=Math.round(-Math.log2(binding.rect[0])), scale=2**depth
  return {level:Number(z)+depth,row:Math.round((Number(y)+binding.rect[3])*scale),
    column:Math.round((Number(x)+binding.rect[2])*scale)}
}
function rectangle(cell, tile) {
  const scale=2**(cell.level-tile.level), uv=1/scale
  return [uv,uv,(cell.column-tile.column*scale)*uv,(cell.row-tile.row*scale)*uv]
}
function tileKey(cell) { return cellId(cell)+(cell.atlas?'/children':'') }

class FrontierQueue extends RequestQueue {
  before(a,b) {
    return a.error!==b.error?a.error>b.error:a.level!==b.level?a.level<b.level:
      a.row!==b.row?a.row<b.row:a.column<b.column
  }
}
function demandLevel(error,target,maximum) {
  return Math.max(0,Math.min(maximum,Math.ceil(Math.log2(error/target))))
}
function available(cell,unavailable) {
  if(unavailable.has(tileKey(cell)))return false
  if(cell.atlas)for(let y=0;y<2;++y)for(let x=0;x<2;++x)
    if(unavailable.has(id(cell.level+1,2*cell.row+y,2*cell.column+x)))return false
  return true
}

// The uniform candidate is the lowest source level meeting the *actual*
// maximum screen demand. Its cost is unique physical textures (including
// atlases), not the number or traversal order of terrain fragments.
function* uniformCut(groups,level,canCompose,unavailable,price) {
  const atlases=new Map(),tiles=new Map(),assignments=new Map()
  for(const group of groups) {
    if(group.level<level) {
      if(!canCompose||group.level!==level-1)return null
      const key=cellId(group)
      if(!atlases.has(key)) {
        const tile={...cellAt(group,group.level),atlas:true}
        if(!available(tile,unavailable))return null
        atlases.set(key,tile)
      }
    }
    yield
  }
  let bytes=price.base
  for(const group of groups) {
    const parent=level>0&&cellId(cellAt(group,level-1))
    const tile=atlases.get(parent)||cellAt(group,level),key=tileKey(tile)
    if(!tiles.has(key)) {
      if(!available(tile,unavailable))return null
      bytes+=price.cost(tile)
      if(bytes>price.maximum)return null
      tiles.set(key,tile)
    }
    assignments.set(group,tile)
    yield
  }
  return {assignments}
}

// A real spatial frontier: advancing a parent replaces it with ALL visible
// children. No qualifying subset may leave triangles sampling the parent
// beside its descendants. When a coarse terrain quadrant spans the whole
// parent, bind the complete 2x2 child atlas to every member of that domain.
function* adaptiveCut(groups,maximum,target,canCompose,unavailable,price) {
  const roots=new Map(),queue=new FrontierQueue(),assignments=new Map()
  function add(map,tile,group) {
    const key=cellId(tile)
    let node=map.get(key)
    if(!node)map.set(key,node={...tile,error:0,members:[],whole:false,queueIndex:-1})
    node.members.push(group)
    node.error=Math.max(node.error,group.rootError/2**node.level)
    node.whole=node.whole||group.level===node.level
  }
  let bytes=price.base
  const finish=function*(node,tile=node) {
    for(const group of node.members){assignments.set(group,tile);yield}
  }
  for(const g of groups){add(roots,cellAt(g,0),g);yield}
  for(const node of roots.values()){queue.add(node);yield}
  while(queue.length) {
    const node=queue.peek();queue.remove(node)
    if(node.level===maximum||node.error<=target) {yield* finish(node);continue}
    if(node.whole) {
      const tile={level:node.level,row:node.row,column:node.column,atlas:true}
      if(!canCompose)node.limit='anchor'
      else if(!available(tile,unavailable))node.limit='missing'
      else if(bytes-price.cost(node)+price.cost(tile)>price.maximum)node.limit='budget'
      else {
        bytes+=price.cost(tile)-price.cost(node)
        tile.limit='anchor'
        yield* finish(node,tile)
        continue
      }
      yield* finish(node)
      continue
    }
    const children=new Map()
    for(const group of node.members){add(children,cellAt(group,node.level+1),group);yield}
    let delta=-price.cost(node),valid=true
    for(const child of children.values()) {
      delta+=price.cost(child)
      valid=valid&&available(child,unavailable)
    }
    if(!valid||bytes+delta>price.maximum) {
      node.limit=valid?'budget':'missing'
      yield* finish(node)
    } else {
      bytes+=delta
      for(const child of children.values())queue.add(child)
    }
    // Drop the superseded membership array; the queue never retains an
    // ancestor and its descendants as two independently funded targets.
    node.members.length=0
    yield
  }
  return {assignments}
}

// Check the logical texture domains independently of the chosen error
// estimate. A parent texture used only as fallback outside the measured
// footprint does not participate in the current cut.
function* auditImageryCut(draws,provisionalRoots=false) {
  const domains=new Set()
  let low=Infinity,high=-1
  for(const draw of draws) {
    for(let q=0;draw.visible&&q<4;++q)if(draw.imageryMask===undefined||(draw.imageryMask&(1<<q))) {
      const key=draw.bindings[q].texture
      if(provisionalRoots&&key.split('/')[2]==='0'&&!key.endsWith('/children'))continue
      domains.add(key.split('/').slice(2).join('/'))
      const z=Number(key.split('/')[2])+(key.endsWith('/children')?1:0)
      low=Math.min(low,z);high=Math.max(high,z)
    }
    yield
  }
  let overlaps=0
  // Atlas domains occupy their parent spatial tile, at child resolution.
  const spatial=new Set()
  for(const key of domains){spatial.add(key.replace('/children',''));yield}
  if(spatial.size!==domains.size)++overlaps
  if(high>low||[...domains].some(key=>key.endsWith('/children')))for(const key of spatial) {
    const [z,y,x]=key.split('/').map(Number)
    for(let level=z-1;level>=0;--level) {
      const scale=2**(z-level)
      if(spatial.has(id(level,Math.floor(y/scale),Math.floor(x/scale)))){++overlaps;break}
    }
    yield
  }
  return {coherent:overlaps===0&&high>=0,uniformLevel:high>=0&&low===high?high:null,overlaps,
    minimumLevel:high>=0?low:null,maximumLevel:high>=0?high:null}
}

// During geometry-only handoff use an already available geographic parent
// consistently across its visible fragments. Root fallback outside the
// previous footprint remains available; it is not a settled image cut.
function* closeResidentCut(spec) {
  const active=new Set(),aliases=new Map()
  for(const draw of spec.draws) {
    for(let q=0;draw.visible&&q<4;++q)if(draw.imageryMask&(1<<q))active.add(draw.bindings[q].texture)
    yield
  }
  for(const key of active) {
    const [kind,g,z,y,x]=key.split('/')
    const same=kind+'/'+g+'/'+[z,y,x].join('/')+'/children'
    if(key!==same&&active.has(same))aliases.set(key,{parent:same,tile:{level:Number(z),row:Number(y),column:Number(x)}})
    for(let level=Number(z)-1;level>=0;--level) {
      const f=2**(Number(z)-level),tile={level,row:Math.floor(y/f),column:Math.floor(x/f)}
      let parent=kind+'/'+g+'/'+cellId(tile)
      if(active.has(parent+'/children'))parent+='/children'
      else if(!level)continue
      if(active.has(parent))aliases.set(key,{parent,tile})
    }
    yield
  }
  if(!aliases.size)return spec
  const names=new Set(),tiles=new Set([...spec.tiles].filter(key=>key.startsWith('0/')))
  for(const draw of spec.draws) {
    for(let q=0;q<4;++q) {
      let b=draw.bindings[q]
      const a=aliases.get(b.texture)
      if(a)b=draw.bindings[q]=surfaceBinding(a.parent,rectangle(footprint(b),a.tile))
      names.add(b.texture);tiles.add(b.texture.split('/').slice(2).join('/'))
    }
    yield
  }
  spec.resources=spec.resources.filter(r=>r.kind!=='texture'||names.has(r.key))
  spec.tiles=tiles;spec.imageryError=null
  return spec
}

// Run after immutable geometry has already been admitted. Every demand comes
// from a screen-visible quadrant (actual GPU derivatives when available) and
// is aggregated by its geographic footprint. Geometry is never refined to
// conceal an imagery planning defect.
function* cohereImagery(scene,spec,errors,unavailable,measured=false) {
  const pool=scene.pipeline,source=scene.adapter.source,target=scene.targetPixelError
  const maximum=source.maximum_level,size=source.tile_size
  const normal=rgbaBytes(size,size,scene.mipmaps),composed=rgbaBytes(2*size,2*size,scene.mipmaps)
  const compose=pool.renderHAL.composeImagery,canCompose=!!compose&&2*size<=pool.renderHAL.maximumTextureSize&&
    (!compose.available||compose.available(scene))
  const prefix='imagery/'+scene.imageryVersion+'/',old=new Map(),base=new Map(),groups=new Map()
  const root=pool.rootForImages?pool.rootForImages(spec.images):pool.rootCut
  if(!root)return spec
  for(const r of spec.resources){old.set(r.key,r);if(r.kind!=='texture')base.set(r.key,r);yield}
  for(const r of root.spec.resources){if(!base.has(r.key))base.set(r.key,r);yield}
  let high=0
  for(const draw of spec.draws) {
    let mask=0
    for(let q=0;q<4;++q) {
      const binding=draw.bindings[q],error=draw.visible?errors[4*draw.slot+q]||0:0
      if(!(error>0))continue
      mask|=1<<q
      const cell=footprint(binding),key=cellId(cell)
      let group=groups.get(key)
      if(!group)groups.set(key,group={...cell,rootError:0,refs:[]})
      group.rootError=Math.max(group.rootError,error*2**cell.level)
      group.refs.push([draw,q])
      high=Math.max(high,demandLevel(group.rootError,target,maximum))
    }
    draw.imageryMask=mask
    yield
  }
  // Absent demands cannot justify replacing real detail with roots and
  // claiming zero error. Retain the conservative cut.
  if(!groups.size){
    spec.imageryCoherence={coherent:false,measured}
    return spec
  }
  let gpu=0,texture=0
  for(const r of base.values()){gpu+=r.bytes;if(r.kind==='texture')texture+=r.bytes;yield}
  const allowance=Math.min(pool.maximumTextureBytes,pool.maximumSurfaceGpuBytes-(gpu-texture),
    scene.maximumTiles*normal)
  const price={base:texture,maximum:allowance,cost:tile=>base.has(prefix+tileKey(tile))?0:
    tile.atlas?composed:normal}
  const list=[...groups.values()]
  let plan=yield* uniformCut(list,high,canCompose,unavailable,price)
  if(!plan)plan=yield* adaptiveCut(list,maximum,target,canCompose,unavailable,price)
  const resources=new Map(),domains=new Map()
  for(const r of spec.resources)if(r.kind!=='texture')resources.set(r.key,r)
  let upper=0,tileLimited=false,anchorLimited=false,sourceLimited=false,imageryMissing=false
  // Reuse one descriptor for each selected geographic region, and use the
  // same atlas for finer fragments within a coarse quadrant's visible domain.
  for(const [group,tile] of plan.assignments) {
    if(scene.images!==spec.images)throw abortError()
    const key=prefix+tileKey(tile),level=tile.level+(tile.atlas?1:0)
    domains.set(cellId(tile),tile)
    if(!resources.has(key))resources.set(key,old.get(key)||base.get(key)||
      (tile.atlas?compose(scene,key,tile):scene.texture(tile,key)))
    const binding=surfaceBinding(key,rectangle(group,tile))
    for(const [draw,q] of group.refs){draw.bindings[q]=binding;yield}
    const error=group.rootError/2**level
    upper=Math.max(upper,error)
    if(error>target) {
      if(level===source.maximum_level)sourceLimited=true
      else if(tile.limit==='budget')tileLimited=true
      else if(tile.limit==='missing')imageryMissing=true
      else anchorLimited=true
    }
    yield
  }
  const tiles=new Set(root.spec.tiles)
  for(const draw of spec.draws) {
    draw.previous=undefined
    for(let q=0;q<4;++q) {
      let binding=draw.bindings[q]
      if(!(draw.imageryMask&(1<<q))) {
        // Do not leave a hidden polygon inside an already funded region
        // using a different level when the next preview exposes it.
        const cell=footprint(binding)
        let tile
        if(draw.visible)for(let level=Math.min(cell.level,maximum);level>=0;--level) {
          tile=domains.get(cellId(cellAt(cell,level)))
          if(tile)break
        }
        tile=tile||cellAt(cell,0)
        binding=draw.bindings[q]=surfaceBinding(prefix+tileKey(tile),rectangle(cell,tile))
      }
      if(!resources.has(binding.texture))resources.set(binding.texture,old.get(binding.texture)||base.get(binding.texture))
      tiles.add(binding.texture.slice(prefix.length))
    }
    yield
  }
  spec.resources=[...resources.values()]
  spec.tiles=tiles;spec.fade=false;spec.fadeNewTexturesOnly=false
  spec.imageryError=Number.isFinite(upper)?upper:null
  spec.tileLimited=tileLimited;spec.anchorLimited=anchorLimited;spec.sourceLimited=sourceLimited
  spec.imageryMissing=imageryMissing
  spec.imageryCoherence={...(yield* auditImageryCut(spec.draws)),measured}
  spec.mixedImageLevels=spec.imageryCoherence.uniformLevel===null
  return spec
}

module.exports={cohereImagery,auditImageryCut,closeResidentCut,footprint,rectangle}
