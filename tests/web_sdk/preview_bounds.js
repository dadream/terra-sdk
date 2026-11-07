// Whole-source CPU rejection must preserve the GPU image, including different
// relief on shared UVs, globe-scale origins and immediate optional reclamation.
window.verifyPreviewBounds=async function(sdk) {
  const canvas=document.createElement('canvas');canvas.width=canvas.height=128
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:true,stencil:true,preserveDrawingBuffer:true})
  if(!gl)throw Error('Preview bounds fixture requires WebGL2')
  const require=(value,message)=>{if(!value)throw Error(message)}
  let renderer,measure,requests=0,result
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const until=async(test,message)=>{
    const end=performance.now()+10000
    while(!test()) {
      if(performance.now()>end)throw Error(message)
      renderer.advanceResources();await wait(2)
    }
  }
  const origin=6378000,eye=[origin,0,2]
  const matrix=(x=0,z=0)=>new Float64Array([1,0,0,-origin-x,0,1,0,0,0,0,1,-z,0,0,0,1])
  const pixels=()=>{const p=new Uint8Array(128*128*4);gl.readPixels(0,0,128,128,gl.RGBA,gl.UNSIGNED_BYTE,p);return p}
  const center=p=>Array.from(p.slice((64*128+64)*4,(64*128+64)*4+4))
  try {
    renderer=new sdk.webgl.TerraWebGlRenderer(canvas,{gl,mode:'height',heightRange:[0,5],
      terrainBoundImagery:false,scheduledImagery:true,maximumResourceBytes:16*1024*1024,
      requestResources(){},requestRender(){},urlForTile:()=>{++requests;return null}})
    renderer.textures.scheduler.pause();measure=renderer.measureDraw
    const positions=z=>new Float32Array([-.6,-.6,z,.6,-.6,z,-.6,.6,z,.6,.6,z])
    const uv=new Float32Array([0,0,1,0,0,1,1,1]),texture={level:0,matrix:0,row:0,column:0}
    const draws=[1,2,3].map(id=>({resourceId:id,textureResourceId:101,flags:0,fragment:0,
      key:{level:0,i:id,j:0,k:0},texture,origin:[origin+(id===3?4:0),0,0],
      firstIndex:0,indexCount:4,vertexCount:4}))
    renderer.setMeshFrame({sequence:1,coverageComplete:true,projectionView:matrix(),cameraPosition:eye},
      draws,new Map([1,2,3].map(id=>[id,{resourceId:id,positions:positions(id===2?4:0),textureUv:uv}])),
      new Uint16Array([1,0,3,2]),{modelRevision:1})
    await until(()=>renderer.preparedSurfaceSource===renderer.current&&renderer.preparedSurface&&!renderer.pendingSubmission,
      'Preview geometry did not prepare')
    const assets=renderer.geometry.values()
    require(assets.length===3&&assets.every(g=>g.previewBounds),'Preview boxes were not funded on the resource clock')
    require(renderer.resourceLedger.ownerTotals['surface-preview-bounds'].resident===144,'Unexpected preview payload charge')
    require(renderer.geometry.stats().coordinateEntries===1,'Shared UV fixture acquired duplicate coordinates')
    const capture=async(reference)=>{
      await until(()=>!renderer.pendingSubmission,'Previous display receipt did not finish')
      renderer.measurements.clear()
      renderer.measureDraw=reference?()=>({visible:true,pixelsPerUv:Infinity,centerDistance:0}):measure
      const submitted=renderer.render(true)
      require(submitted&&renderer.surfaceDrawn,'Pixel read had no successful command witness')
      const data=pixels()
      return {data,center:center(data),draws:submitted.submitted}
    }
    const samples=[]
    for(const [x,z] of [[0,0],[0,4],[4,0]]) {
      renderer.setCameraFrame({projectionView:matrix(x,z),cameraPosition:eye})
      const cached=await capture(false),reference=await capture(true)
      require(cached.draws===1&&reference.draws===3,'Fixture did not independently bypass CPU rejection')
      require(cached.data.every((value,index)=>value===reference.data[index]),'Whole-source bounds changed GPU pixels')
      require(cached.center.some((value,index)=>value!==cached.data[index]),'Fixture center contains only background')
      samples.push({x,z,center:cached.center,cachedDraws:cached.draws,referenceDraws:reference.draws})
    }
    require(samples[0].center.some((value,index)=>value!==samples[1].center[index]),
      'Shared-UV relief did not change the visible height image')
    for(const asset of assets)asset.previewBounds.release()
    const remaining=renderer.resourceLedger.ownerTotals['surface-preview-bounds']
    require(!remaining||remaining.resident===0,'Reclamation retained preview credit')
    renderer.setCameraFrame({projectionView:matrix(0,4),cameraPosition:eye})
    const reclaimed=await capture(false),reference=await capture(true)
    require(reclaimed.data.every((value,index)=>value===reference.data[index]),'Reclaimed bounds changed the fallback image')
    require(gl.getError()===gl.NO_ERROR&&requests===0,'Preview fixture performed I/O or reported a WebGL error')
    result={samePixels:true,sharedUv:true,reclaimedFallback:true,requests,samples}
  } finally {
    try {
      if(renderer){if(measure)renderer.measureDraw=measure;renderer.destroy()
        require(renderer.resourceLedger.bytes===0,'Preview fixture retained managed resources')}
    } finally {
      const lose=gl.getExtension('WEBGL_lose_context');if(lose)lose.loseContext()
    }
  }
  return result
}
