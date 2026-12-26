'use strict'

// Untimed reference. Measure every captured triangle using the independent
// clipped-triangle implementation, without a terrain worker or image requests.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const {cameraSnapshot} = require('../../../../sdk/js/camera/terra_camera_snapshot')
const {projectTriangle, clipTriangle} = require('../../../reference/sdk/js/terrain/triangle_projection')
const {triangleDensity} = require('../../../reference/sdk/js/terrain/triangle_density')
const {backFacing} = require('../../../reference/sdk/js/terrain/surface_facing')
const {quadrantBinding} = require('../../../../sdk/js/terrain/terrain_scene')
const {ImageryAdapter} = require('../../../../sdk/js/imagery/terra_imagery_adapter')
const {resolveImageryProfile} = require('../../../../sdk/js/imagery/terra_imagery_profiles')
const {rgbaBytes} = require('../../../../sdk/js/imagery/texture_bytes')

function frozenCut(directory, phase) {
  const read = name => fs.readFileSync(path.join(directory, name))
  const receipt = JSON.parse(read('receipt.json'))
  const indexBytes = read('cuts.json'), bytes = read('buffers.bin')
  const digest = value => crypto.createHash('sha256').update(value).digest('hex')
  if (!receipt.usable || digest(indexBytes) !== receipt.files['cuts.json'] || digest(bytes) !== receipt.files['buffers.bin'])
    throw Error('Reference geometry is incomplete or has a different digest')
  const index = JSON.parse(indexBytes)
  const endpoint = receipt.endpoints.find(p => p.name === phase)
  if (!endpoint) throw Error('Unknown reference endpoint ' + phase)
  const end = endpoint.view, angle = radians => radians*180/Math.PI
  const near = (a,b) => Math.abs(a-b)<1e-5
  const cut = index.cuts.find(row => {
    const c=row.camera
    return row.name===phase && row.revision===endpoint.topology.revision && near(c.range,end.rangeMeters) &&
      near(c.longitude,end.target.longitudeDegrees) && near(c.latitude,end.target.latitudeDegrees) &&
      near(c.targetHeight,end.target.heightMeters) && near(-angle(c.tilt),end.tiltDegrees) &&
      near(Math.sin(c.yaw-end.headingDegrees*Math.PI/180),0) && Math.cos(c.yaw-end.headingDegrees*Math.PI/180)>0
  })
  if (!cut) throw Error('Cannot locate the measured mesh revision')
  const types = {Uint8Array, Uint16Array, Float32Array, Float64Array}
  function array(key) {
    const item = index.entries[key], Type = types[item.type]
    return new Type(bytes.buffer, bytes.byteOffset + item.offset, item.bytes / Type.BYTES_PER_ELEMENT)
  }
  const c = cut.camera
  const manifest = require('../../../../testdata/miniprogram/lightweight_terrain/records.json').manifest
  const snapshot = cameraSnapshot({transform:manifest.transform.kind, radius:manifest.transform.radius}, {model:c.model?'eye':'orbit',
    distance:c.range, targetHeightMeters:c.targetHeight, longitudeDegrees:c.longitude, latitudeDegrees:c.latitude,
    tiltRadians:c.tilt, yawRadians:c.yaw}, {width:c.width, height:c.height, fovRadians:c.verticalFov})
  const context = {matrix:snapshot.projectionView, sx:c.width/2, sy:c.height/2}
  const adapter = new ImageryAdapter(resolveImageryProfile(receipt.source,'',receipt.source,'http://127.0.0.1').texture)
  return {receipt, endpoint, index, cut, array, context, adapter, snapshot}
}

function reference(directory, phase) {
  const {receipt, endpoint, index, cut, array, context, adapter} = frozenCut(directory, phase)
  const tiles = new Set(), resources = new Set(), size = adapter.source.tile_size, target = 1.25
  const id = t => [t.level,t.row,t.column].join('/')
  for(let y=0;y<adapter.source.level_zero_rows;++y) for(let x=0;x<adapter.source.level_zero_columns;++x)
    tiles.add(id({level:0,row:y,column:x}))
  let triangles = 0, visibleMembers = 0, upperPixels = 0, sourceCeilingQuadrants = 0, anchorCeilingQuadrants = 0
  const anchorLimits = []
  function include(draw) {
    resources.add(draw.positionKey)
    const key=draw.positionKey.split('/').slice(7,-1).join('/')
    for(const field of ['uv','cells','indices'])resources.add(index.layouts[key][field])
  }
  for(const root of index.cuts.filter(row=>row.root))for(const draw of root.draws)include(draw)
  for(const draw of cut.draws) {
    if(!draw.visible)continue
    const layout=index.layouts[draw.positionKey.split('/').slice(7,-1).join('/')]
    const packed=array(draw.positionKey), vertices=new Float32Array(packed.byteLength/16*3)
    const view=new Float32Array(packed.buffer,packed.byteOffset,packed.byteLength/4)
    for(let i=0;i<vertices.length/3;++i)for(let axis=0;axis<3;++axis)vertices[3*i+axis]=view[4*i+axis]
    const faces=array(layout.indices), uv=array(layout.uv), cells=array(layout.cells)
    const density={uv:{}}, quadrants=[0,0,0,0]
    for(let first=0;first<faces.length;first+=3) {
      const original=projectTriangle(vertices,uv,faces,first,draw.origin,context.matrix)
      if(backFacing(original))continue
      const polygon=clipTriangle(original)
      if(polygon.length<3 || !triangleDensity(vertices,faces,first,original,polygon,context,density))continue
      const cell=faces[first]*2, q=cells[cell]+2*cells[cell+1]
      quadrants[q]=Math.max(quadrants[q],density.pixelsPerUv)
      ++triangles
    }
    if(!quadrants.some(v=>v>0))continue
    ++visibleMembers
    include(draw)
    quadrants.forEach((value,q)=>{
      const ceiling=Math.min(adapter.source.maximum_level,draw.anchor[0]+adapter.levelOffset+1)
      let level=0, binding=quadrantBinding(adapter,draw,q,0)
      while(level<ceiling && value>2*binding.uvScale*size*target)binding=quadrantBinding(adapter,draw,q,++level)
      tiles.add(id(binding.resource))
      const error=value/(2*binding.uvScale*size)
      upperPixels=Math.max(upperPixels,error)
      if(error>target) {
        if(level===adapter.source.maximum_level)++sourceCeilingQuadrants
        else {
          ++anchorCeilingQuadrants
          anchorLimits.push({key:[draw.level,...draw.id,draw.fragment,q].join('/'), level, errorPixels:error})
        }
      }
    })
  }
  if(!visibleMembers || !triangles)throw Error('Reference endpoint has no projected terrain')
  const geometryBytes=[...resources].reduce((sum,key)=>sum+index.entries[key].bytes,0)
  const textureBytes=tiles.size*rgbaBytes(size,size,true)
  return {phase,source:receipt.source,revision:cut.revision,geometrySha256:index.sha256,triangles,visibleMembers,sourceCeilingQuadrants,anchorCeilingQuadrants,
    tiles:tiles.size,geometryBytes,textureBytes,totalGpuAssetBytes:geometryBytes+textureBytes,upperPixels,anchorLimits,
    topologySha256:endpoint.topology.sha256}
}

if(require.main===module)console.log(JSON.stringify(reference(process.argv[2],process.argv[3]),null,2))
module.exports={reference, frozenCut}
