'use strict'

const fs = require('fs')
const path = require('path')
const {frozenCut} = require('./texture_density')
const {quadrantBinding} = require('../../../../sdk/js/terrain/terrain_scene')
const {depthEncoding, projectionMatrix} = require('../../../../sdk/js/camera/depth_encoding')

// Prepare one offline, untimed draw. Only frozen geometry and camera data go
// to the shader. CPU reference values are used after the readback.
function prepare(directory, referenceFile, output, imagery) {
  const reference = JSON.parse(fs.readFileSync(referenceFile))
  const {cut,index,adapter,snapshot,endpoint,receipt} = frozenCut(directory,reference.phase)
  if (reference.topologySha256 !== endpoint.topology.sha256 || reference.source !== receipt.source ||
      reference.geometrySha256 !== index.sha256 || !reference.selectedLevels || !reference.anchorErrors) throw Error('Pixel reference belongs to another cut or lacks tile levels')
  const depth = depthEncoding(snapshot,true), source = adapter.source
  const draws = cut.draws.filter(draw => draw.visible).map(draw => {
    const layout = index.layouts[draw.positionKey.split('/').slice(7,-1).join('/')]
    const level = Math.min(source.maximum_level,draw.anchor[0]+adapter.levelOffset+1)
    const bindings = [0,1,2,3].map(q => quadrantBinding(adapter,draw,q,level))
    return {key:[draw.level,...draw.id,draw.fragment].join('/'), origin:draw.origin.map((v,i)=>v-snapshot.cameraPosition[i]),
      position:draw.positionKey, uv:layout.uv, cell:layout.cells, indices:layout.indices, level,
      rects:bindings.map(b=>[b.uvScale,b.uvScale,...b.uvOffset]),
      texels:bindings.map(b=>2*source.tile_size*b.uvScale), anchors:bindings.map(b=>[b.resource.row,b.resource.column])}
  })
  const roots = []
  for(let y=0;y<source.level_zero_rows;++y) for(let x=0;x<source.level_zero_columns;++x) roots.push([0,y,x].join('/'))
  const fixture = {source:receipt.source,geometry:receipt.files,phase:reference.phase,width:cut.camera.width,height:cut.camera.height,
    target:1.25, projection:Array.from(projectionMatrix(snapshot,depth)),depthFactor:depth.factor,
    entries:index.entries,draws,roots,reference}
  fs.mkdirSync(output)
  fs.symlinkSync(path.resolve(directory,'buffers.bin'),path.join(output,'buffers.bin'))
  fs.copyFileSync(path.join(__dirname,'pixel_feedback.js'),path.join(output,'pixel_feedback.js'))
  fs.copyFileSync(path.join(__dirname,'packed_feedback.js'),path.join(output,'packed_feedback.js'))
  if (imagery) {
    const {browserBundle}=require('../../../../scripts/sdk_modules')
    const digest=bytes=>require('crypto').createHash('sha256').update(bytes).digest('hex')
    const inventory=JSON.parse(fs.readFileSync(path.join(imagery,'manifest.json')))
    fixture.imageInventorySha256=digest(Buffer.from(JSON.stringify(inventory.images)))
    fixture.tileSize=source.tile_size
    fixture.maximumLevel=source.maximum_level
    for(const row of inventory.images) {
      if(!/^\d+-\d+-\d+\.jpg$/.test(row.file) || digest(fs.readFileSync(path.join(imagery,row.file)))!==row.sha256)
        throw Error('Imagery fixture failed source verification')
      fs.symlinkSync(path.resolve(imagery,row.file),path.join(output,row.file))
    }
    fs.copyFileSync(path.join(__dirname,'feedback_surface.js'),path.join(output,'surface.js'))
    fs.writeFileSync(path.join(output,'shader.js'),browserBundle(path.resolve(__dirname,'../../../..'),{surface:'adapters/webgl/lightweight_surface.js'}))
  }
  fs.writeFileSync(path.join(output,'fixture.json'),JSON.stringify(fixture))
  fs.writeFileSync(path.join(output,'index.html'),'<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><pre id="report"></pre>'+(imagery?'<script src="shader.js"></script><script src="surface.js"></script>':'')+'<script src="packed_feedback.js"></script><script src="pixel_feedback.js"></script>')
}

if(require.main===module) prepare(...process.argv.slice(2))
