// Exercise the production command path. The oracle restores the former
// per-command values immediately before each draw using the fixture inputs,
// independently of the renderer's uniform setters. Readbacks are not timings.
window.verifySurfaceUniforms = async function(sdk) {
  const results=[], check=(ok,message)=>{if(!ok)throw Error(message)}
  for(const type of ['webgl2','webgl']) {
    const canvas=document.createElement('canvas');canvas.width=canvas.height=128
    const gl=canvas.getContext(type,{alpha:false,antialias:true,depth:true,stencil:true,preserveDrawingBuffer:true})
    check(gl,'Missing uniform fixture context: '+type)
    let r, lost=false, oracle=false, recording=false, counts, draws=0, activeChecks=0
    const images=[], drawElements=gl.drawElements.bind(gl), uniform1f=gl.uniform1f.bind(gl)
    const rows=[]
    let kinds=['exact','fallback','missing','exact']
    const controls=[['texture',false,1],['texture',true,0],['texture',true,.5],
      ['texture',true,1],['height',true,1],['height',false,1],
      ['texture',false,.5],['texture',true,1],['texture',false,1]]
    let alpha=1, fixtures=[]
    const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i])
    const pixels=()=>{const p=new Uint8Array(128*128*4);gl.readPixels(0,0,128,128,gl.RGBA,gl.UNSIGNED_BYTE,p);return p}
    const digest=async p=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',p)),v=>v.toString(16).padStart(2,'0')).join('')
    const idle=async()=>{
      const deadline=performance.now()+10000
      do {
        r.render(false)
        if(!r.pendingSubmission&&!r.renderRequested&&!r.resourcesRequested)return
        await new Promise(resolve=>setTimeout(resolve,10))
      }while(performance.now()<deadline)
      throw Error('Uniform fixture did not settle')
    }
    try {
      r=new sdk.webgl.TerraWebGlRenderer(canvas,{gl,mode:'height',heightRange:[-50,1],
        urlForTile:()=>{throw Error('Unexpected uniform fixture network')}})
      r.textures.scheduler.pause()
      const image=rgba=>{
        const t=gl.createTexture();images.push(t);gl.bindTexture(gl.TEXTURE_2D,t)
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(rgba))
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST)
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST)
        return t
      }
      const old=image([210,35,70,255]), current=image([20,160,220,255])
      const tile={level:0,matrix:0,row:0,column:0}
      const binding=(texture,i)=>({texture,resolvedTile:tile,resolvedLevel:0,
        kind:kinds[i],scale:1,offsetX:0,offsetY:0})
      // Each command has its own diagnostic state; the two fade endpoints
      // deliberately have different images and sampler transforms.
      r.textures.get=requested=>binding(current,requested.column)
      r.textures.binding=(requested,resolved)=>({...binding(resolved===tile?old:current,requested.column),
        scale:resolved===tile?.5:1,offsetX:resolved===tile?.25:0})
      r.textures.gpuReady=()=>true
      const next={...tile,level:1,matrix:1}
      r.presentation.resolve=()=>({a:tile,b:next,alpha})
      r.worldDisplay.read=()=>fixtures
      gl.uniform1f=(location,value)=>{
        if(recording)for(const name of ['heightOrigin','debugMode','textureState'])
          if(location===r.uniforms[name])++counts[name]
        return uniform1f(location,value)
      }
      gl.drawElements=(...args)=>{
        if(recording) {
          const u=r.uniforms, actualOrigin=gl.getUniform(r.program,u.origin)
          const index=fixtures.findIndex(d=>same(actualOrigin,d.origin.map(Math.fround)))
          check(index>=0,'Unknown terrain command in uniform fixture')
          const expected={heightOrigin:fixtures[index].origin[2],
            debugMode:r.debugOptions.textureState?1:0,
            textureState:kinds[index]==='exact'?0:kinds[index]==='fallback'?1:2}
          if(oracle)for(const name of Object.keys(expected))uniform1f(u[name],expected[name])
          else {
            const active=['debugMode','heightOrigin','textureState']
            for(const name of active) {
              check(gl.getUniform(r.program,u[name])===Math.fround(expected[name]),'Stale active '+name)
              ++activeChecks
            }
          }
          ++draws
        }
        return drawElements(...args)
      }
      let sequence=0
      for(const depth of ['perspective','logarithmic']) {
        const near=.1, far=2e6
        const projectionView=new Float64Array(depth==='logarithmic'?
          [1,0,0,0,0,1,0,0,0,0,-(far+near)/(far-near),-2*far*near/(far-near),0,0,-1,0]:
          [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])
        const resources=new Map()
        fixtures=Array.from({length:4},(_,i)=>{
          const d=depth==='logarithmic'?10*(i+1):1, id=++sequence
          resources.set(id,{resourceId:id,
            positions:new Float32Array([-.18*d,-.6*d,0,.18*d,-.6*d,0,-.18*d,.6*d,0,.18*d,.6*d,0]),
            textureUv:new Float32Array([0,0,1,0,0,1,1,1])})
          return {resourceId:id,textureResourceId:4294967296+id,flags:0,key:{level:0,i:1,j:2,k:3},fragment:0,
            texture:{...next,column:i},origin:[(-.72+.48*i)*d,0,depth==='logarithmic'?-d:(i-1.5)*.2],
            firstVertex:0,vertexCount:4,firstIndex:0,indexCount:4}
        })
        r.setMode('height')
        r.setMeshFrame({sequence:++sequence,coverageComplete:true,projectionView,cameraPosition:[0,0,0]},
          fixtures,resources,new Uint16Array([1,0,3,2]),{modelRevision:sequence})
        await idle()
        check(r.depthState.mode===depth,'Missing requested depth program: '+type+'/'+depth)
        const captures=[]
        for(const [mode,debug,mix] of controls) {
          kinds=debug?['exact','fallback','missing','exact']:['exact','exact','exact','exact']
          alpha=mix;r.setMode(mode);r.setDebugOptions({textureState:debug});await idle()
          const sample=async reference=>{
            oracle=reference;counts={heightOrigin:0,debugMode:0,textureState:0};draws=0;recording=true
            try {r.render();await idle();return {pixels:pixels(),counts:{...counts},draws}}
            finally {recording=false}
          }
          const actual=await sample(false), reference=await sample(true)
          check(actual.draws===4&&reference.draws===4,'Uniform fixture lost a terrain command')
          check(same(actual.pixels,reference.pixels),'Uniform batching changed '+mode+'/'+debug+'/'+mix+' pixels')
          check(actual.counts.debugMode===1&&actual.counts.heightOrigin===4&&
            actual.counts.textureState===(debug?4:1),'Uniform work repeated unchanged frame values')
          // Four interior witnesses must contain foreground in every mode.
          const witnesses=[18,49,79,110].map(x=>Array.from(actual.pixels.slice((64*128+x)*4,(64*128+x)*4+4)))
          check(witnesses.every(p=>p[0]>10||p[1]>20),'Empty uniform control')
          if(mode==='height')check(new Set(witnesses.map(p=>p.join('/'))).size>=3,'Height origins did not affect color')
          if(mode==='texture'&&debug)check(new Set(witnesses.map(p=>p.join('/'))).size===3,'Diagnostic states did not affect color')
          captures.push(actual.pixels)
          rows.push({depth,mode,debug,mix,draws:actual.draws,calls:actual.counts,
            actualSha256:await digest(actual.pixels),referenceSha256:await digest(reference.pixels),witnesses})
        }
        check(!same(captures[1],captures[2])&&!same(captures[2],captures[3]),'Fade controls did not change pixels')
        check(same(captures[0],captures[8]),'Mode/program transitions left stale state')
      }
      check(gl.getError()===gl.NO_ERROR,'Uniform fixture GL error')
    } finally {
      recording=false;gl.uniform1f=uniform1f;gl.drawElements=drawElements
      if(r)r.destroy()
      images.forEach(t=>gl.deleteTexture(t))
      canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();lost=true},{once:true})
      gl.getExtension('WEBGL_lose_context')?.loseContext()
      const deadline=performance.now()+3000
      while(!lost&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10))
      canvas.remove()
      check(!r||r.resourceLedger.bytes===0,'Uniform fixture retained SDK resources')
      check(lost&&gl.isContextLost(),'Uniform fixture context was not released')
    }
    results.push({type,cases:rows,activeChecks,contextReleased:lost})
  }
  return results
}
