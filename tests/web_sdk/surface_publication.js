window.verifySurfacePublication = async function (sdk) {
  const results=[]
  for (const type of ['webgl2','webgl']) {
    const canvas=document.createElement('canvas');canvas.width=canvas.height=64
    // Retain fixture pixels across awaits. The deployed navigation harness
    // separately exercises the normal discardable canvas/compositor path.
    const gl=canvas.getContext(type,{alpha:false,depth:true,stencil:true,preserveDrawingBuffer:true})
    if(!gl)throw Error('Missing '+type+' fixture context')
    const renderer=new sdk.webgl.TerraWebGlRenderer(canvas,{gl,mode:'height',urlForTile:()=>{throw Error('Unexpected fixture network')}})
    renderer.textures.scheduler.pause()
    const draw=gl.drawElements.bind(gl);let draws=0
    gl.drawElements=(...args)=>{++draws;return draw(...args)}
    const idle=async()=>{
      const end=performance.now()+10000
      do {
        renderer.render(false)
        if(!renderer.pendingSubmission&&!renderer.renderRequested&&!renderer.resourcesRequested)return
        await new Promise(resolve=>setTimeout(resolve,10))
      }while(performance.now()<end)
      throw Error('Surface publication fixture did not settle')
    }
    const pixels=()=>{const out=new Uint8Array(64*64*4);gl.readPixels(0,0,64,64,gl.RGBA,gl.UNSIGNED_BYTE,out);return out}
    try {
      const target={resourceId:1,flags:0,key:{level:0,i:1,j:2,k:3},fragment:0,
        texture:{level:0,matrix:0,row:0,column:0},origin:[0,0,0],firstVertex:0,vertexCount:4,firstIndex:0,indexCount:4}
      renderer.setMeshFrame({sequence:1,coverageComplete:true,
        projectionView:new Float64Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]),cameraPosition:[10,20,30]},
        [target],new Map([[1,{resourceId:1,positions:new Float32Array([-.5,-.5,0,.5,-.5,0,-.5,.5,0,.5,.5,0]),
          textureUv:new Float32Array([0,0,1,0,0,1,1,1])}]]),new Uint16Array([1,0,3,2]),{modelRevision:1})
      await idle()
      const before=pixels(),initial=draws
      const setPlan=()=>renderer.setImageryPlan(1,{draws:renderer.current.draws.slice(),levels:new Map(),
        quality:{planningComplete:true,cameraCurrent:true,targetPixelError:1.25}},[])
      setPlan();await idle()
      const planned=draws
      for(let i=0;i<5;++i){setPlan();await idle()}
      const after=pixels(),center=(32*64+32)*4
      if(before[center]===before[0]&&before[center+1]===before[1])throw Error('Fixture did not paint foreground')
      if(draws!==initial||draws!==planned||!after.every((value,i)=>value===before[i]))
        throw Error('Equivalent plans changed pixels or repeated GPU draws')
      if(renderer.pendingSubmission)throw Error('Equivalent plan retained a GPU fence')
      const selected=renderer.current, camera=renderer.cameraVersion
      renderer.setMeshFrame(Object.assign({},selected.frame,{sequence:2}),selected.draws,
        selected.meshResources,selected.indices,{modelRevision:2},selected.imageryPlan,[])
      await idle()
      if(renderer.cameraVersion!==camera||draws!==planned||renderer.presentedSequence!==2||
          !pixels().every((value,i)=>value===after[i]))
        throw Error('Same-view model metadata repainted pixels or lost its display receipt')
      const retainedBytes=renderer.surfaceCommands.values.byteLength
      renderer.heightRange=[-1000,1000];renderer.requestRender();await idle()
      const changed=pixels()
      if(draws<=planned||changed.every((value,i)=>value===after[i]))throw Error('Changed uniforms reused stale pixels')
      const forced=draws;renderer.render();await idle()
      if(draws<=forced)throw Error('Explicit draw was suppressed')
      results.push({type,initialDraws:initial,equivalentPlanDraws:planned-initial,
        retainedBytes,pixelsPreserved:true,modelReceiptWithoutDraw:true,materialChanged:true,forcedDraw:true})
    }finally{
      gl.drawElements=draw;renderer.destroy()
      if(renderer.resourceLedger.bytes)throw Error('Surface publication fixture retained memory')
      const loss=gl.getExtension('WEBGL_lose_context');if(loss)loss.loseContext()
      canvas.remove()
    }
  }
  return results
}
