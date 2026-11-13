// Real SDK shaders, ordinary homogeneous clipping, large perspective triangles,
// overlays and the occlusion-query encoding. No network or terrain scheduler.
window.verifyDepthEncoding = async function(sdk) {
  const results = [], check = (value, message) => { if (!value) throw Error(message) }
  for (const {type,reversed} of [{type:'webgl2',reversed:false},
    {type:'webgl',reversed:false},{type:'webgl2',reversed:true}]) {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128
    const gl = canvas.getContext(type,{alpha:false,depth:true,stencil:true,preserveDrawingBuffer:true})
    check(gl, 'Missing depth fixture context')
    const buffers = [], images = [], queries = []
    let r, observer, batch, lost=false
    const result={type,reversed,contextReleased:false}
    results.push(result)
    const near=.1, far=2e6
    const frame = {cameraPosition:[0,0,0], projectionView:new Float64Array([
      1,0,0,0,0,1,0,0,0,0,-(far+near)/(far-near),-2*far*near/(far-near),0,0,-1,0])}
    const matrix = sdk.testDepthMath.projectionMatrix(frame,reversed?{mode:'reverse-float'}:null)
    const complete = async () => {
      if (!batch) batch=new sdk.testGlAllocation.GlSubmission(gl)
      r.displayTarget.submit(batch)
      check(batch.defer(true),'Depth fixture missing GPU receipt')
      const deadline=performance.now()+5000
      while(!batch.poll()) {
        check(performance.now()<deadline,'Depth fixture GPU receipt timed out')
        await new Promise(resolve=>setTimeout(resolve,0))
      }
      batch.commit();batch=null
    }
    const buffer = (target, data) => { const value=gl.createBuffer();buffers.push(value)
      gl.bindBuffer(target,value);gl.bufferData(target,data,gl.STATIC_DRAW);return value }
    const image = color => {const value=gl.createTexture();images.push(value);gl.bindTexture(gl.TEXTURE_2D,value)
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(color))
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);return value}
    const pixel = (x=64) => {
      if(reversed) {
        const target=r.displayTarget.current
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER,target.framebuffer)
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,target.resolve)
        gl.blitFramebuffer(0,0,128,128,0,0,128,128,gl.COLOR_BUFFER_BIT,gl.NEAREST)
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER,target.resolve)
      }
      const p=new Uint8Array(4);gl.readPixels(x,64,1,1,gl.RGBA,gl.UNSIGNED_BYTE,p)
      if(reversed)gl.bindFramebuffer(gl.FRAMEBUFFER,r.displayTarget.current.framebuffer)
      return Array.from(p)
    }
    const red = p => p[0]>200 && p[2]<20, blue = p => p[2]>200 && p[0]<20
    const bind = logarithmic => {
      logarithmic=logarithmic&&!reversed
      const selected=r.surfacePrograms[logarithmic?1:0], u=selected.uniforms
      gl.useProgram(selected.program)
      gl.uniformMatrix4fv(u.projectionView,false,matrix);gl.uniform3f(u.origin,0,0,0)
      gl.uniform1f(u.heightOrigin,0);gl.uniform1f(u.renderMode,0);gl.uniform1f(u.textureMix,1)
      gl.uniform1f(u.debugMode,0);gl.uniform1f(u.textureState,0);gl.uniform1f(u.fogDensity,0)
      gl.uniform3f(u.fogColor,0,0,0);gl.uniform2f(u.heightRange,0,1)
      for(const name of ['cellUvScale','uvScale','oldUvScale'])gl.uniform2f(u[name],1,1)
      for(const name of ['cellUvOffset','uvOffset','oldUvOffset'])gl.uniform2f(u[name],0,0)
      gl.uniform1i(u.texture,0);gl.uniform1i(u.oldTexture,0)
      if(r.sourceUvPartitions)gl.uniform1i(u.clipCell,0)
      if(logarithmic)gl.uniform1f(u.logDepth,r.depthState.factor)
      return selected.attributes
    }
    try {
      const getExtension=gl.getExtension
      try {
        if(!reversed)gl.getExtension=function(name){return name==='EXT_clip_control'?null:getExtension.call(this,name)}
        r=new sdk.webgl.TerraWebGlRenderer(canvas,{gl,mode:'height',urlForTile:()=>{throw Error('Unexpected network')}})
      }finally{gl.getExtension=getExtension}
      r.textures.scheduler.pause()
      if(reversed&&!(r.displayTarget&&r.displayTarget.reversed)) {
        result.capabilityUnavailable='floating-zero-to-one-target'
        continue
      }
      if(reversed) {
        batch=new sdk.testGlAllocation.GlSubmission(gl,undefined,new sdk.testGlAllocation.UploadBudget())
        r.uploadBatch=batch
        try{r.displayTarget.prepare(false)}finally{r.uploadBatch=null}
        check(!r.displayTarget.valid(),'Depth attachments published before their receipt')
        await complete()
        check(r.displayTarget.begin(),'Missing funded floating depth target')
        check(gl.getParameter(gl.SAMPLES)===r.displayTarget.samples,'Depth fixture changed sample count')
      }
      sdk.testDepth.selectDepthPrograms(r,frame,reversed)
      check(r.depthState.mode===(reversed?'reverse-float':'logarithmic'),'Requested depth support missing on '+type)
      const positions=buffer(gl.ARRAY_BUFFER,new Float32Array(12))
      const uv=buffer(gl.ARRAY_BUFFER,new Float32Array([0,0,1,0,0,1,1,1]))
      buffer(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array([1,0,3,2]))
      const foreground=image([255,0,0,255]), background=image([0,0,255,255])
      const draw = (left,right,texture,log=true) => {
        const a=bind(log)
        gl.bindBuffer(gl.ARRAY_BUFFER,positions)
        gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-.95*left,-.95*left,-left,
          .95*right,-.95*right,-right,-.95*left,.95*left,-left,.95*right,.95*right,-right]),gl.STATIC_DRAW)
        gl.enableVertexAttribArray(a.position);gl.vertexAttribPointer(a.position,3,gl.FLOAT,false,0,0)
        gl.bindBuffer(gl.ARRAY_BUFFER,uv);gl.enableVertexAttribArray(a.uv);gl.vertexAttribPointer(a.uv,2,gl.FLOAT,false,0,0)
        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texture)
        gl.drawElements(gl.TRIANGLE_STRIP,4,gl.UNSIGNED_SHORT,0)
      }
      gl.viewport(0,0,128,128);gl.enable(gl.DEPTH_TEST)
      check(gl.getParameter(gl.DEPTH_FUNC)===(reversed?gl.GEQUAL:gl.LEQUAL)&&
        gl.getParameter(gl.DEPTH_CLEAR_VALUE)===(reversed?0:1),'Depth compare/clear encoding mismatch')
      gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);gl.disable(gl.DITHER);gl.clearColor(0,0,0,1)
      const clear=()=>gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
      const rows=[];let ordinaryFailures=0
      for(const distance of [1000,10000,100000]) {
        const back=distance*1.00001
        clear();draw(distance,distance,foreground);draw(back,back,background)
        const forward=pixel();check(red(forward),'Enhanced depth lost front terrain at '+distance)
        clear();draw(back,back,background);draw(distance,distance,foreground)
        check(red(pixel()),'Enhanced depth depended on draw order')
        if(!reversed) {
          clear();draw(distance,distance,foreground,false);draw(back,back,background,false)
          const ordinary=pixel();if(!red(ordinary))++ordinaryFailures
          rows.push({distance,gap:back-distance,log:forward,ordinary})
        }else rows.push({distance,gap:back-distance,pixels:forward})
      }
      if(!reversed)check(ordinaryFailures>0,'Depth fixture failed to expose ordinary-buffer precision loss')
      clear();draw(.05,.05,foreground)
      check(pixel().slice(0,3).every(v=>v===0),'Log encoding bypassed near clipping')
      draw(.2,.2,foreground);check(red(pixel()),'Visible near terrain was clipped')
      clear();draw(.05,10,foreground)
      check(pixel(32).slice(0,3).every(v=>v===0)&&red(pixel(96)),
        'A near-plane crossing primitive did not retain its visible part')
      clear();draw(100,1000000,foreground);draw(300,300,background)
      check(red(pixel(32))&&blue(pixel(96)),'Large triangle depth was interpolated in log space')
      if(reversed) {
        clear();draw(far*1.01,far*1.01,foreground)
        check(pixel().slice(0,3).every(v=>v===0),'Reversed encoding bypassed far clipping')
        draw(far*.99,far*.99,foreground)
        check(red(pixel()),'Canonical far terrain was clipped after Float32 reversal')
        result.farClip=true
      }
      clear();draw(1000,1000,foreground)
      const overlay = distance => {
        const a=r.overlayAttributes,u=r.overlayUniforms
        gl.useProgram(r.overlayProgram);gl.uniformMatrix4fv(u.projectionView,false,matrix)
        gl.uniform3f(u.origin,0,0,0);gl.uniform1f(u.pointSize,12);gl.uniform4f(u.color,0,1,1,1)
        gl.uniform1f(u.logDepth,r.depthState.factor)
        gl.bindBuffer(gl.ARRAY_BUFFER,positions);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([0,0,-distance]),gl.STATIC_DRAW)
        gl.enableVertexAttribArray(a.position);gl.vertexAttribPointer(a.position,3,gl.FLOAT,false,0,0)
        gl.drawArrays(gl.POINTS,0,1)
      }
      overlay(1100);check(red(pixel()),'Overlay used a different depth encoding behind terrain')
      overlay(900);check(pixel()[1]>200 && pixel()[2]>200,'Visible overlay disappeared')
      if(type==='webgl2') {
        observer=new sdk.testVisibility.TerrainVisibility(r)
        const query=async bounds=>{
          gl.useProgram(observer.program);gl.uniform4f(observer.rectangle,...bounds.slice(0,4));gl.uniform1f(observer.depth,bounds[4])
          gl.colorMask(false,false,false,false);gl.depthMask(false)
          const q=gl.createQuery();queries.push(q);gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE,q)
          gl.drawArrays(gl.TRIANGLE_STRIP,0,4);gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE);gl.flush()
          const deadline=performance.now()+3000
          while(!gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE)&&performance.now()<deadline)
            await new Promise(resolve=>setTimeout(resolve,10))
          check(gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE),'Depth query timed out')
          const visible=Boolean(gl.getQueryParameter(q,gl.QUERY_RESULT))
          gl.depthMask(true);gl.colorMask(true,true,true,true)
          return visible
        }
        const queryRows=[]
        for(const occluder of reversed?[1,1000,100000,far*.99]:[1000]) {
          clear();draw(occluder,occluder,foreground)
          for(const [distance,span] of reversed?[[occluder*.999,0],[occluder,0],
            [occluder*1.001,0],[occluder,occluder*.1]]:[[500,0],[1500,0]]) {
            const extent=occluder*.05
            const model={faces:[0,1,2],blocks:[{minimum:[-extent,-extent,-distance-span],
              maximum:[extent,extent,-distance+span],faces:[0]}]}
            const bounds=sdk.testBounds.visibilityBounds(model,{origin:[0,0,0]},frame,{width:128,height:128},r.depthState)
            check(bounds&&bounds.length===1,'Expected a conservative query rectangle')
            const visible=await query(bounds[0]),expected=distance-span<=occluder
            check(visible===expected,'Visibility query disagreed with '+r.depthState.mode+' terrain at '+distance)
            queryRows.push({occluder,distance,span,visible})
          }
          check(red(pixel()),'Visibility queries changed retained color')
        }
        result.queryRows=queryRows
        if(reversed) {
          clear();draw(1000,1000,foreground)
          const model=distance=>({faces:[0,1,2],blocks:[{minimum:[-10,-10,-distance],
            maximum:[10,10,-distance],faces:[0]}]})
          const bounds=distance=>sdk.testBounds.visibilityBounds(model(distance),{origin:[0,0,0]},
            frame,{width:128,height:128},r.depthState)[0]
          gl.depthFunc(gl.LEQUAL)
          check(!await query(bounds(500))&&await query(bounds(1500)),
            'Query fixture failed to expose reversed-depth compare inversion')
          gl.depthFunc(gl.GEQUAL)
          const wrong=sdk.testBounds.visibilityBounds(model(1500),{origin:[0,0,0]},frame,
            {width:128,height:128},{mode:'perspective',factor:0})[0]
          check(await query(wrong),'Query fixture failed to expose a mismatched depth projection')
          const crossing={faces:[0,1,2],blocks:[{minimum:[-.01,-.01,-.2],maximum:[.01,.01,-.05],faces:[0]}]}
          check(sdk.testBounds.visibilityBounds(crossing,{origin:[0,0,0]},frame,
            {width:128,height:128},r.depthState)===null,'Near-plane query was falsely classified')
          crossing.blocks[0].maximum[2]=.1
          check(sdk.testBounds.visibilityBounds(crossing,{origin:[0,0,0]},frame,
            {width:128,height:128},r.depthState)===null,'Eye-plane query was falsely classified')
          check(sdk.testBounds.visibilityBounds(model(far*1.01),{origin:[0,0,0]},frame,
            {width:128,height:128},r.depthState).length===0,'Far-outside bounds were retained')
          result.wrongCompareDetected=true;result.wrongProjectionDetected=true;result.unknownIntersections=true
        }
      }
      check(gl.getError()===gl.NO_ERROR,'Depth fixture WebGL error')
      Object.assign(result,{rows,ordinaryFailures,nearClip:true,largeTriangle:true,overlays:true,queries:type==='webgl2'})
      if(reversed)await complete()
    } finally {
      if(observer)observer.destroy()
      if(batch)batch.cancel()
      queries.forEach(q=>gl.deleteQuery(q));buffers.forEach(b=>gl.deleteBuffer(b));images.forEach(t=>gl.deleteTexture(t))
      if(r)r.destroy()
      canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();lost=true},{once:true})
      gl.getExtension('WEBGL_lose_context')?.loseContext()
      const deadline=performance.now()+3000
      while(!lost&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10))
      canvas.remove()
      check(!r||r.resourceLedger.bytes===0,'Depth fixture retained SDK resources')
      check(lost&&gl.isContextLost(),'Depth fixture context was not released')
      result.contextReleased=lost
    }
  }
  return results
}

// Exercise physical target reclamation through the production draw path at a
// fixed camera/mesh. Shader-only checks cannot detect stale cached commands or
// reversed projection accidentally reaching the default D24 framebuffer.
window.verifyDepthTargetRecovery = async function(sdk) {
  const check=(ok,message)=>{if(!ok)throw Error(message)}
  const canvas=document.createElement('canvas');canvas.width=canvas.height=128
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:true,depth:true,stencil:true,preserveDrawingBuffer:true})
  check(gl,'Missing depth recovery context')
  const images=[],result={contextReleased:false}
  let r,producer,lost=false
  const pixel=()=>{const p=new Uint8Array(4);gl.readPixels(64,64,1,1,gl.RGBA,gl.UNSIGNED_BYTE,p);return Array.from(p)}
  const idle=async()=>{
    const deadline=performance.now()+10000
    do {
      r.render(false)
      if(!r.pendingSubmission&&!r.renderRequested&&!r.resourcesRequested)return
      await new Promise(resolve=>setTimeout(resolve,10))
    }while(performance.now()<deadline)
    throw Error('Depth target recovery did not settle')
  }
  try {
    r=new sdk.webgl.TerraWebGlRenderer(canvas,{gl,mode:'height',urlForTile:()=>{throw Error('Unexpected depth recovery network')}})
    r.textures.scheduler.pause()
    if(!(r.displayTarget&&r.displayTarget.reversed)) {
      result.capabilityUnavailable='floating-zero-to-one-target'
      return result
    }
    for(const rgba of [[255,0,0,255],[0,0,255,255]]) {
      const t=gl.createTexture();images.push(t);gl.bindTexture(gl.TEXTURE_2D,t)
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(rgba))
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST)
    }
    const tile={level:0,matrix:0,row:0,column:0}
    r.textures.get=requested=>({texture:images[requested.column],resolvedTile:requested,
      resolvedLevel:0,kind:'exact',scale:1,offsetX:0,offsetY:0})
    r.textures.gpuReady=()=>true
    r.presentation.resolve=requested=>({a:requested,b:requested,alpha:1})
    const resources=new Map(),fixtures=[1000,1500].map((distance,index)=>{
      const id=index+1
      resources.set(id,{resourceId:id,positions:new Float32Array([
        -.8*distance,-.8*distance,0,.8*distance,-.8*distance,0,
        -.8*distance,.8*distance,0,.8*distance,.8*distance,0]),
        textureUv:new Float32Array([0,0,1,0,0,1,1,1])})
      return {resourceId:id,textureResourceId:4294967296+id,flags:0,key:{level:0,i:1,j:2,k:3},fragment:0,
        texture:{...tile,column:index},origin:[0,0,-distance],firstVertex:0,vertexCount:4,firstIndex:0,indexCount:4}
    })
    r.worldDisplay.read=()=>fixtures
    const near=.1,far=2e6
    r.setMeshFrame({sequence:1,coverageComplete:true,cameraPosition:[0,0,0],
      projectionView:new Float64Array([1,0,0,0,0,1,0,0,0,0,-(far+near)/(far-near),-2*far*near/(far-near),0,0,-1,0])},
      fixtures,resources,new Uint16Array([1,0,3,2]),{modelRevision:1})
    r.setMode('texture')
    await idle()
    const target=r.displayTarget,old=target.current,camera=r.cameraVersion,mesh=r.current
    const projectionMatches=()=>Array.from(gl.getUniform(r.program,r.uniforms.projectionView)).every((v,i)=>
      Object.is(v,sdk.testDepthMath.projectionMatrix(mesh.frame,r.depthState)[i]))
    const initial=pixel(),maximum=r.resourceLedger.maximumBytes,before=r.resourceLedger.bytes,charged=old.lease.bytes
    check(r.depthState.mode==='reverse-float'&&target.valid()&&r.drawStats.submitted===2&&
      r.program===r.surfacePrograms[0].program&&projectionMatches()&&initial.join(',')==='255,0,0,255',
      'Initial funded target did not draw the nearest terrain')
    r.resourceLedger.setLimit(before+64)
    producer=r.resourceLedger.reserve('fixture-pressure',charged)
    check(producer&&old.released&&!target.current,'Required producer did not reclaim idle floating attachments')
    // Hold the default scene plus producer below the replacement target price.
    r.resourceLedger.setLimit(r.resourceLedger.bytes+charged-1)
    r.requestResources();r.requestRender();await idle()
    const fallback=pixel(),control=target.clipControl
    check(r.current===mesh&&r.cameraVersion===camera&&!target.current&&r.depthState.mode==='logarithmic'&&
      r.depthState.factor>0&&r.program===r.surfacePrograms[1].program&&projectionMatches()&&
      gl.getParameter(gl.DEPTH_FUNC)===gl.LEQUAL&&
      gl.getParameter(gl.DEPTH_CLEAR_VALUE)===1&&gl.getParameter(control.CLIP_DEPTH_MODE_EXT)===control.NEGATIVE_ONE_TO_ONE_EXT&&
      fallback.every((v,i)=>v===initial[i]),'Pressure fallback reused reversed state or lost the visible terrain')
    producer.release();producer=null;r.resourceLedger.setLimit(maximum)
    r.requestResources();r.requestRender();await idle()
    const restored=pixel()
    check(r.current===mesh&&r.cameraVersion===camera&&target.current!==old&&target.valid()&&
      r.depthState.mode==='reverse-float'&&r.depthState.factor===0&&
      r.program===r.surfacePrograms[0].program&&projectionMatches()&&
      gl.getParameter(gl.DEPTH_FUNC)===gl.GEQUAL&&gl.getParameter(gl.DEPTH_CLEAR_VALUE)===0&&
      gl.getParameter(control.CLIP_DEPTH_MODE_EXT)===control.ZERO_TO_ONE_EXT&&
      restored.every((v,i)=>v===initial[i]),'Released pressure did not recover the floating display encoding')
    check(gl.getError()===gl.NO_ERROR,'Depth recovery generated a GL error')
    Object.assign(result,{physicalPressure:true,sameCamera:true,sameMesh:true,
      fallback:true,recovered:true,initial,fallbackPixel:fallback,restored,charged:target.stats().bytes})
    return result
  } finally {
    if(producer)producer.release()
    if(r)r.destroy()
    images.forEach(t=>gl.deleteTexture(t))
    canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();lost=true},{once:true})
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    const deadline=performance.now()+3000
    while(!lost&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10))
    canvas.remove()
    check(!r||r.resourceLedger.bytes===0,'Depth recovery retained SDK resources')
    check(lost&&gl.isContextLost(),'Depth recovery context was not released')
    result.contextReleased=lost
  }
}
