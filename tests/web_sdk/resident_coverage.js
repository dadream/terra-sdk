// A completed numerical goal must not strand the old world footprint on its
// root image. The display may borrow an already paid ancestor without world
// preparation, uploads, another request or a precision claim.
window.verifyResidentCoverage = async function (sdk) {
  const canvas=document.createElement('canvas');canvas.width=canvas.height=128
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:true,stencil:true,preserveDrawingBuffer:true})
  if(!gl)throw Error('Resident coverage fixture requires WebGL2')
  const require=(value,message)=>{if(!value)throw Error(message)}
  const key=t=>[t.level,t.matrix,t.row,t.column].join('/')
  const root={level:0,matrix:1,row:0,column:0},ancestor={level:1,matrix:2,row:0,column:0},fine={level:2,matrix:3,row:0,column:0}
  const blue=[0,40,220,255],red=[240,20,0,255]
  const pixel=()=>{const data=new Uint8Array(4);gl.readPixels(64,64,1,1,gl.RGBA,gl.UNSIGNED_BYTE,data);return [...data]}
  const close=(a,b)=>a.every((n,i)=>Math.abs(n-b[i])<=2)
  let renderer,advance,requests=0,result
  const until=async(test,message)=>{
    const end=performance.now()+10000
    while(!test()){
      if(performance.now()>end)throw Error(message)
      renderer.advanceResources();await new Promise(resolve=>setTimeout(resolve,2))
    }
  }
  try {
    renderer=new sdk.webgl.TerraWebGlRenderer(canvas,{gl,mode:'height',scheduledImagery:true,
      terrainBoundImagery:false,textureTransitionMs:0,maximumResourceBytes:16*1024*1024,
      textureCacheBytes:8*611668,maximumTextureEntries:16,
      requestRender(){},requestResources(){},urlForTile:()=>{++requests;return null},
      textureDescriptor:{kind:'global-geodetic',matrix_level_offset:1,maximum_level:8,tile_size:256,
        level_zero_columns:2,level_zero_rows:1}})
    renderer.textures.scheduler.pause()
    const seed=(tile,color)=>{
      const image=document.createElement('canvas');image.width=image.height=256
      const context=image.getContext('2d');context.fillStyle=`rgb(${color.slice(0,3).join(',')})`;context.fillRect(0,0,256,256)
      if(key(tile)===key(ancestor)) {
        // This source mesh occupies only the ancestor's north-west quadrant.
        // A wrong UV transform samples green instead of the expected red.
        context.fillStyle='rgb(0,200,0)';context.fillRect(128,0,128,256);context.fillRect(0,128,128,128)
      }
      require(renderer.uploadTexture(image,256,256,texture=>renderer.textures.cache.set(key(tile),
        {image,texture,width:256,height:256},611668),()=>{}),'Fixture upload was refused')
    }
    for(const tile of renderer.textures.coverageTiles)seed(tile,blue)
    const source={resourceId:1,textureResourceId:4294967297,flags:0,key:{level:0,i:0,j:0,k:0},
      fragment:0,texture:fine,origin:[0,0,0],firstIndex:0,indexCount:4,vertexCount:4}
    const frame={sequence:1,coverageComplete:true,projectionView:new Float64Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]),cameraPosition:[0,0,2]}
    renderer.setMeshFrame(frame,[source],new Map([[1,{resourceId:1,
      positions:new Float32Array([-1,-1,0,1,-1,0,-1,1,0,1,1,0]),
      textureUv:new Float32Array([0,0,1,0,0,1,1,1])}]]),new Uint16Array([1,0,3,2]),{modelRevision:1})
    await until(()=>renderer.preparedSurfaceSource===renderer.current&&renderer.preparedSurface&&!renderer.pendingSubmission,
      'Initial geometry was not prepared')
    renderer.render(true)
    await until(()=>!renderer.pendingSubmission,'Initial geometry receipt did not retire')
    renderer.setMode('texture')
    // Replace the height-mode descriptions with provisional image goals.
    renderer.rebuildImageryDraws()
    renderer.textures.recomputeAvailability()
    await until(()=>renderer.worldDisplay.prepared(renderer.renderDraws)&&!renderer.pendingSubmission,
      'Initial root footprint was not prepared')
    renderer.render(true)
    await until(()=>!renderer.pendingSubmission,'Initial root receipt did not retire')
    const before=pixel();require(close(before,blue),'Initial root pixels are incorrect: '+JSON.stringify({before,
      draws:renderer.drawStats,quality:renderer.qualityStats,world:renderer.worldDisplay.snapshot()}))
    advance=renderer.worldDisplay.advance;renderer.worldDisplay.advance=()=>{}
    const builds=renderer.worldDisplay.stats.builds,camera=renderer.cameraVersion
    const plan=texture=>{
      renderer.setImageryPlan(1,{draws:renderer.current.draws.map(draw=>({...draw,texture,sourceTexture:fine})),
        levels:new Map(),quality:{planningComplete:true,cameraCurrent:true,spatialCut:true,targetPixelError:1.25}},
      [{resourceId:1,pixelsPerUv:2048,visible:true,centerDistance:0}])
      renderer.worldDisplay.request(renderer.renderDraws);renderer.worldDisplay.collect()
    }
    plan(fine);seed(ancestor,red)
    const submitted=renderer.render(true)
    const recovered=pixel()
    require(close(recovered,red),'Completed numerical plan kept root pixels after a source ancestor became GPU-ready: '+JSON.stringify({
      recovered,submitted,blocked:renderer.textures.blockedByCapacity,
      rows:renderer.worldDisplay.read(renderer.displaySurface.renderDraws).map(d=>({texture:d.texture,source:d.sourceTexture,target:d.imageryTarget,clip:d.imageryClipCell})),
      records:renderer.worldDisplay.records.map(record=>({goals:record.draws.map(d=>d.texture),cuts:[...record.cuts.values()].map(cut=>({pressure:cut.pressure,source:[...cut.sources]}))}))}))
    require(!renderer.qualityStats.meetsTarget,'Ancestor recovery forged final precision')
    require(renderer.cameraVersion===camera&&renderer.worldDisplay.stats.builds===builds,
      'Ancestor recovery advanced the camera or world producer')
    await until(()=>!renderer.pendingSubmission,'Recovered display receipt did not retire')
    plan(root);renderer.render(true)
    const coarse=pixel();require(close(coarse,blue),'Resident recovery exceeded a newer coarse goal')
    require(gl.getError()===gl.NO_ERROR&&requests===0,'Resident recovery started I/O or produced a WebGL error')
    result={before,recovered,coarse,sameCamera:true,worldPreparationWithheld:true,requests}
  } finally {
    if(renderer){if(advance)renderer.worldDisplay.advance=advance;renderer.destroy()}
    const lose=gl.getExtension('WEBGL_lose_context');if(lose)lose.loseContext()
  }
  require(renderer.resourceLedger.bytes===0,'Resident coverage fixture retained resources')
  return result
}
