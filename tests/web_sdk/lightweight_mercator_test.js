'use strict'

void (async () => {
  const api = window.TerraWebSdk.viewer
  const report = {schema:'terra.public-mercator.v1', status:'running', cases:[], cleanup:false}
  const owners = [], contexts = [], cache = new Map(), requests = []
  const assert = (condition, message) => { if (!condition) throw Error(message) }
  const width = 256, height = 160, size = 256
  const base = location.origin + '/mercator-test/'

  // Synthetic source data only. Red and green encode continuous normalized
  // service coordinates. Blue identifies the actual matrix supplying a pixel.
  function encode(z, x, y) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const ctx = canvas.getContext('2d'), image = ctx.createImageData(size, size), n = 2 ** z
    for (let j = 0; j < size; ++j) for (let i = 0; i < size; ++i) {
      const p = (j * size + i) * 4
      image.data[p] = 24 + 208 * (x + (i + .5) / size) / n
      image.data[p+1] = 24 + 208 * (y + (j + .5) / size) / n
      image.data[p+2] = 48 + z * 14
      image.data[p+3] = 255
    }
    ctx.putImageData(image, 0, 0)
    return new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
  }
  async function fetchTextures(url, {signal}) {
    assert(url.startsWith(base), 'Unexpected external imagery URL')
    const [kind, ...parts] = url.slice(base.length).split('/')
    if (kind === 'geographic') return fetch('tile.jpg', {signal})
    let [z, x, y] = parts.map(Number)
    if (kind === 'quad') {
      const key = parts[0]
      assert(/^[0123]+$/.test(key), 'Invalid QuadKey')
      z = key.length; x = y = 0
      for (const digit of key) { x = x*2 + (digit&1); y = y*2 + (digit>>1) }
    }
    assert([z,x,y].every(Number.isInteger) && z >= 0 && z <= (kind==='sweep'?14:6) && x >= 0 && x < 2**z && y >= 0 && y < 2**z,
      'Unexpected source address')
    const record={kind,z,x,y}
    requests.push(record)
    if (kind === 'sparse' && z >= 3) return new Response('placeholder', {headers:{'X-VE-Tile-Info':'no-tile'}})
    const id = [z,x,y].join('/')
    if (!cache.has(id)) cache.set(id, encode(z, x, y))
    const blob = await cache.get(id)
    record.bytes=blob.size
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError')
    return new Response(blob, {headers:{'Content-Type':'image/png','Content-Length':String(blob.size)}})
  }
  const source = (kind, maximumLevel = 6) => api.createXyzImagerySource({id:kind, maximumLevel,
    attribution:'fixture ' + kind, url:base + kind + (kind === 'quad' ? '/{quadkey}' : '/{z}/{x}/{y}')})
  const view = (lon,lat,range) => ({schema:'terra.view-state.v2', mode:'globe', rangeMeters:range,
    headingDegrees:0, tiltDegrees:0, target:{longitudeDegrees:lon, latitudeDegrees:lat, heightMeters:0}})

  const p95 = values => values.slice().sort((a,b)=>a-b)[Math.ceil(.95*values.length)-1]

  // R3 is an offline measurement overlay only. Replay the very same cut
  // into a test-owned integer attachment to recover the visible UV and
  // eye depth for every original measurement bin. Never alter the SDK
  // shader or store a relaxed error as a strict measurement.
  function depthBins(viewer,cut,fb) {
    const scene=viewer.runtime.scene,hal=viewer.runtime.hal,gl=hal.gl
    const g=fb.subGrid, stride=g*g, mapping=[]
    const vs=`#version 300 es
    layout(location=0) in vec3 pos;
    layout(location=1) in vec2 uv;
    uniform mat4 projection;uniform vec3 origin;
    out vec2 coord;out float eye;
    void main(){gl_Position=projection*vec4(pos+origin,1.);eye=gl_Position.w;coord=uv;}`
    const fs=`#version 300 es
    precision highp float;precision highp int;
    in vec2 coord;in float eye;
    uniform uint first,grid;uniform float depthFactor;uniform vec2 caps;
    out uvec4 pixel;
    void main(){
      uvec2 xy=min(uvec2(grid-1u),uvec2(max(coord,vec2(0.))*float(grid)));
      pixel=uvec4(first+grid*xy.y+xy.x,floatBitsToUint(coord),floatBitsToUint(eye));
      if(coord.y<caps.x||coord.y>caps.y)pixel=uvec4(0u);
      gl_FragDepth=depthFactor>0.?clamp(log2(1.+eye)*depthFactor,0.,1.):gl_FragCoord.z;
    }`
    const program=gl.createProgram(),frame=gl.createFramebuffer(),vao=gl.createVertexArray()
    const color=gl.createRenderbuffer(),depth=gl.createRenderbuffer(),pixels=new Uint32Array(width*height*4)
    try {
      for(const [type,text] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]) {
        const shader=gl.createShader(type)
        gl.shaderSource(shader,text);gl.compileShader(shader);gl.attachShader(program,shader);gl.deleteShader(shader)
      }
      gl.linkProgram(program)
      assert(gl.getProgramParameter(program,gl.LINK_STATUS),gl.getProgramInfoLog(program))
      const loc=name=>gl.getUniformLocation(program,name)
      gl.useProgram(program)
      gl.bindFramebuffer(gl.FRAMEBUFFER,frame)
      for(const [rb,format,attachment] of [[color,gl.RGBA32UI,gl.COLOR_ATTACHMENT0],[depth,gl.DEPTH_COMPONENT24,gl.DEPTH_ATTACHMENT]]) {
        gl.bindRenderbuffer(gl.RENDERBUFFER,rb);gl.renderbufferStorage(gl.RENDERBUFFER,format,width,height)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER,attachment,gl.RENDERBUFFER,rb)
      }
      assert(gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE,'Depth audit target')
      gl.bindVertexArray(vao);gl.viewport(0,0,width,height)
      gl.enableVertexAttribArray(0);gl.enableVertexAttribArray(1)
      gl.disable(gl.BLEND);gl.enable(gl.CULL_FACE);gl.cullFace(gl.BACK);gl.frontFace(gl.CW)
      gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.depthFunc(gl.LEQUAL)
      gl.clearBufferuiv(gl.COLOR,0,new Uint32Array(4));gl.clear(gl.DEPTH_BUFFER_BIT)
      gl.uniformMatrix4fv(loc('projection'),false,scene.frame.projection)
      gl.uniform1f(loc('depthFactor'),scene.frame.logDepth);gl.uniform1ui(loc('grid'),g)
      const origin=loc('origin'),first=loc('first'),caps=loc('caps')
      for(const d of cut.resolved) {
        const ix=fb.subIndex[d.slot]
        if(!d.visible || ix<0) continue
        mapping[ix]=d
        gl.uniform3fv(origin,d.origin);gl.uniform1ui(first,1+stride*ix)
        gl.uniform2f(caps,d.mercator.uniforms[2],d.mercator.uniforms[3])
        gl.bindBuffer(gl.ARRAY_BUFFER,hal.resource(d.positions,'buffer').native)
        gl.vertexAttribPointer(0,3,gl.FLOAT,false,d.shaded?16:0,0)
        gl.bindBuffer(gl.ARRAY_BUFFER,hal.resource(d.uv,'buffer').native)
        gl.vertexAttribPointer(1,2,gl.FLOAT,false,0,0)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,hal.resource(d.indices,'buffer').native)
        gl.drawElements(gl.TRIANGLES,d.count,gl.UNSIGNED_SHORT,0)
      }
      gl.readPixels(0,0,width,height,gl.RGBA_INTEGER,gl.UNSIGNED_INT,pixels)
      assert(gl.getError()===gl.NO_ERROR,'Depth audit readback')
    } finally {
      gl.bindVertexArray(null);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.bindRenderbuffer(gl.RENDERBUFFER,null)
      gl.useProgram(null);gl.deleteVertexArray(vao);gl.deleteFramebuffer(frame)
      gl.deleteRenderbuffer(color);gl.deleteRenderbuffer(depth);gl.deleteProgram(program)
    }
    return {pixels,values:new Float32Array(pixels.buffer),mapping,stride}
  }

  function applyDistanceProbe(viewer,cut,fb,enabled) {
    const {pixels,values,mapping,stride}=depthBins(viewer,cut,fb)
    const scene=viewer.runtime.scene,raw=fb.subErrors||fb.errors,strict=raw.slice()
    const offset=scene.adapter.levelOffset,camera=scene.view,range=camera.range
    const count=new Uint32Array(fb.pixels.length),minimum=new Float64Array(raw.length).fill(Infinity)
    const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x)
    const pitch=smooth((Math.abs(camera.tilt)*180/Math.PI-60)/18)
    const factor=distance=>1+(enabled ? .5 : 0)*pitch*smooth((distance-2)/4)
    const cell=t=>fb.subErrors?t:mapping[Math.floor(t/stride)].slot*4+t%stride
    for (let i=0;i<pixels.length;i+=4) {
      const t=pixels[i]-1
      if(t<0) continue
      ++count[t]
      const j=cell(t)
      minimum[j]=Math.min(minimum[j],factor(values[i+3]/range))
    }
    assert(count.every((n,i)=>n===fb.pixels[i]),'Distance replay diverged from the production depth/grid pass')
    // Divide the original upper bound by the SMALLEST permitted multiplier
    // in the cell. A mixed near/far bin must retain full near-field detail.
    if (enabled) for(let i=0;i<raw.length;++i)
      if(minimum[i]>1 && Number.isFinite(minimum[i])) raw[i]=strict[i]*(1+2**-23)/minimum[i]
    return finalCut=>{
      assert(cut===finalCut,'Depth audit changed terrain cut')
      const bands=[0,1,2].map(()=>({pixels:0,strictMax:0,relativeMax:0,overStrict:0}))
      const slots=new Map()
      for (let i=0;i<pixels.length;i+=4) {
        const t=pixels[i]-1
        if(t<0) continue
        const index=Math.floor(t/stride),draw=mapping[index],x=values[i+1],y=values[i+2],distance=values[i+3]/range
        const candidates=slots.get(t)||draw.subtiles.filter(s=>{
          const [l,top,r,b]=s.clip,size=Math.sqrt(stride)
          const ix=t%size,iy=Math.floor((t%stride)/size)
          return r>ix/size && b>iy/size && l<(ix+1)/size && top<(iy+1)/size
        })
        slots.set(t,candidates)
        const hit=candidates.find(s=>{
          const [l,top,r,b]=s.clip
          return x>=l && x<r && y>=top && y<b
        })
        assert(hit?.target,'Unmeasured parent supplied a visible fragment')
        const error=strict[cell(t)]*2**(draw.anchor[0]+offset+1-hit.cell.level)
        const band=bands[distance<=2?0:distance<=6?1:2]
        ++band.pixels
        band.strictMax=Math.max(band.strictMax,error)
        band.relativeMax=Math.max(band.relativeMax,error/factor(distance))
        if (error>1.25) ++band.overStrict
      }
      assert(!bands[0].overStrict && bands.every(b=>b.relativeMax<=1.25),'Distance trial exceeded an error bound')
      return bands
    }
  }

  // Replay the same trajectory in fresh viewers with identical budgets.
  // Measure one extra settled submission. Exclude texture generation and
  // readback from CPU submission time and leave absent timer queries null.
  async function rowSweep(trigger, reference, distanceTrial) {
    // Start both the SDK pool and the synthetic PNG source cold. In
    // particular a later trial cannot reuse the control's encoded tiles.
    cache.clear()
    const canvas=document.createElement('canvas')
    document.body.appendChild(canvas)
    const gl=canvas.getContext('webgl2',{depth:true,alpha:false,antialias:false,preserveDrawingBuffer:true})
    assert(gl,'No WebGL2 sweep context');contexts.push(gl)
    const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2')
    const viewer=await api.TerraViewer.create({mode:'globe',terrain:false,canvas,gl,
      viewport:{width,height,devicePixelRatio:1},initialView:view(0,0,21000000),profile:'desktop',
      wasmUrl:'terra_batch.wasm',workerUrl:'public-worker.js',imagery:source('sweep',distanceTrial?14:8),
      fetchTextures,atmosphere:{enabled:false},imageryPixelError:1.25,
      ...(Number.isFinite(trigger)?{mercatorParentOptimization:true}:{})})
    owners.push(viewer)
    const scene=viewer.runtime.scene,hal=viewer.runtime.hal,frames=[]
    let verifyDistance
    if(distanceTrial){
      const measure=hal.measureImagery.bind(hal)
      hal.measureImagery=async (...args)=>{
        const fb=await measure(...args)
        if (fb) try {
          verifyDistance=applyDistanceProbe(viewer,scene.pipeline.displayedCut,fb,distanceTrial==='weighted')
        } catch (error) {fb.release();throw error}
        return fb
      }
    }
    assert(scene.mercatorRowTrigger===(trigger===Infinity?Infinity:4),'Unexpected public row optimization policy')
    if (trigger===3) scene.mercatorRowTrigger=3
    async function ready() {
      const end=performance.now()+12000
      for (;;) {
        await new Promise(resolve=>setTimeout(resolve,12))
        const state=viewer.getStatus(),q=state.renderer.quality
        if (state.error || q.limitationReasons.includes('image-failure') || performance.now()>end)
          throw Error('Row experiment failed '+JSON.stringify({trigger,state,frames:frames.length}))
        if (q.quiescent && q.cameraCurrent && !scene.pipeline.fading &&
            scene.pipeline.displayedCut?.spec.imageryCoherence?.coherent) return q
      }
    }
    await ready()
    const start=requests.length
    const tracks=distanceTrial?[[35,900000],[35,24000],[75,360000],[75,16000],[-80,260000],[-80,12000]]:
      [75,80,85,-75,-80,-85].map(lat=>[lat,latRange(Math.abs(lat))])
    for (const [lat,range] of tracks) {
      const poses=distanceTrial?[[55,0,range],[60,0,range],[68,0,range],[78,0,range],[78,90,range],
        [78,0,2*range],[78,0,range]]:[[0,0,range],[78,0,range],[78,90,range],[0,0,2*range],[0,0,range]]
      for (const [tilt,heading,distance] of poses) {
        const requestedAt=performance.now()
        viewer.camera.setView({...view(179.8,lat,distance),tiltDegrees:tilt,headingDegrees:heading})
        const q=await ready(),cut=scene.pipeline.displayedCut,s=scene.settledImagery?.settled
        const settleMs=performance.now()-requestedAt
        const current=viewer.camera.getView()
        assert(Math.abs(current.target.latitudeDegrees-lat)<1e-5 && Math.abs(current.rangeMeters-distance)<1 &&
          Math.abs(current.tiltDegrees-tilt)<1e-5 && Math.abs(current.headingDegrees-heading)<1e-5,
          'A prior pose leaked into the row sweep '+JSON.stringify({lat,distance,tilt,heading,current}))
        const frame={...scene.frame,time:performance.now(),environment:scene.environment,debug:scene.debug,
          radius:scene.manifest.radius,snapshot:scene.snapshot,overlays:scene.overlays,draws:cut.visible}
        const query=ext && gl.createQuery()
        let gpuMs=null, cpuMs
        try {
          if (query) gl.beginQuery(ext.TIME_ELAPSED_EXT,query)
          const before=performance.now()
          assert(hal.drawBatch(frame),'Failed replay submission')
          cpuMs=performance.now()-before
          if (query) gl.endQuery(ext.TIME_ELAPSED_EXT)
          const pixels=new Uint8Array(width*height*4)
          gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
          if (query) {
            const end=performance.now()+80
            while (!gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE) && performance.now()<end)
              await new Promise(resolve=>setTimeout(resolve,2))
            if (gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE) && !gl.getParameter(ext.GPU_DISJOINT_EXT))
              gpuMs=gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6
          }
          assert(gl.getError()===gl.NO_ERROR,'Replay GPU error')
          // Blue varies with source zoom. Compare the continuous projected
          // coordinates and all background/ground boundaries independently.
          let maxDelta=0,changedCoverage=0
          if (frames.length===reference.length) reference.push(pixels)
          else {
            const base=reference[frames.length]
            for(let i=0;i<pixels.length;i+=4) {
              if ((pixels[i+2]>=47)!==(base[i+2]>=47)) ++changedCoverage
              maxDelta=Math.max(maxDelta,Math.abs(base[i]-pixels[i]),Math.abs(base[i+1]-pixels[i+1]))
            }
          }
          const leaf=s?.targetTiles||[],levels=leaf.map(t=>t.level)
          const bindings=cut.visible.flatMap(d=>d.subtiles)
          const switches=bindings.filter((b,i)=>!i || b.texture!==bindings[i-1].texture).length
          frames.push({lat,tilt,heading,distance,tiles:leaf.length,settleMs,
            ...(distanceTrial?{bands:verifyDistance(cut)}:{}),
            rows:new Set(leaf.map(t=>[t.level,t.row].join('/'))).size,
            columns:new Set(leaf.map(t=>[t.level,t.column].join('/'))).size,
            lowest:levels.length?Math.min(...levels):null,highest:levels.length?Math.max(...levels):null,
            parentSavings:!!s?.regionalSavings,hits:s?.residentAtPlan||0,
            error:q.resolvedMaxPixelError,limits:q.limitationReasons,
            measured:!!cut.spec.imageryCoherence.measured,draws:hal.metrics.lastSubtileDrawCalls,switches,cpuMs,gpuMs,maxDelta,changedCoverage})
          assert(cut.spec.imageryCoherence.measured && Number.isFinite(q.resolvedMaxPixelError) &&
            q.resolvedMaxPixelError<=1.25 && !q.limitationReasons.length,
            'Parent experiment exceeded the quality bound '+JSON.stringify({lat,distance,tilt,q}))
          assert(!changedCoverage && maxDelta<=8,'Parent experiment introduced a coverage gap or moved imagery')
        } finally { if (query) gl.deleteQuery(query) }
      }
    }
    const gpu=frames.map(f=>f.gpuMs).filter(Number.isFinite)
    const summary={trigger:Number.isFinite(trigger)?trigger:'off',requests:requests.length-start,
      textureCache:'cold',resolverCache:'cold',testContext:'WebGL2 desktop Worker',
      ...(distanceTrial?{distanceTrial}:{}),
      bytes:requests.slice(start).reduce((n,r)=>n+(r.bytes||0),0),
      p95SettleMs:p95(frames.map(f=>f.settleMs)),
      parentViews:frames.filter(f=>f.parentSavings).length,
      changedCoverage:frames.reduce((n,f)=>n+f.changedCoverage,0),
      reverseLevelChanges:frames.filter((f,i)=>distanceTrial?i%7===6 && f.highest!==frames[i-3].highest:
        i%5===4 && f.highest!==frames[i-4].highest).length,
      maxError:Math.max(...frames.map(f=>f.error)),maxDelta:Math.max(...frames.map(f=>f.maxDelta)),
      p95Draws:p95(frames.map(f=>f.draws)),p95Switches:p95(frames.map(f=>f.switches)),
      p95CpuMs:p95(frames.map(f=>f.cpuMs)),p95GpuMs:gpu.length?p95(gpu):null,
      peakTextureBytes:scene.imageryPool.peakGpuTextureBytes,frames}
    if(distanceTrial) {
      summary.maxNormalizedError=summary.maxError;delete summary.maxError
      summary.distanceBands=['near','middle','far'].map((name,i)=>({
        name,pixels:frames.reduce((n,f)=>n+f.bands[i].pixels,0),
        maxRawError:Math.max(...frames.map(f=>f.bands[i].strictMax)),
        overStrict:frames.reduce((n,f)=>n+f.bands[i].overStrict,0)
      }))
      summary.tiles=frames.reduce((n,f)=>n+f.tiles,0)
      summary.powerWatts=null
      for(const f of frames) { f.normalizedError=f.error;delete f.error }
    }
    await viewer.destroy();canvas.remove()
    return summary
  }
  const latRange=latitude=>latitude===75?360000:latitude===80?260000:180000

  // Run the actual packaged surface program on a high-frequency 512 px
  // tile. Linear filtering of alternating texels encodes a one-texel delta
  // as 255 intensity steps. The third channel checks the coarse location.
  function precisionProbe(viewer, gl) {
    const {mercatorPatch, projectedRect} = window.mercatorProjection
    const {program,attributes:a,uniforms:u} = viewer.runtime.hal.surfaceProgram(false,false,false,true,true)
    const n = 512, data = new Uint8Array(n*n*4), texture = gl.createTexture(), buffer=gl.createBuffer()
    const points = [], results = []
    for (let j=0; j<n; ++j) for(let i=0; i<n; ++i) {
      const off=4*(j*n+i)
      data[off]=(i&1)*255; data[off+1]=(j&1)*255; data[off+2]=j&255; data[off+3]=255
    }
    const sample = (s, fn) => {
      const p=Math.max(0,Math.min(n-1,n*s-.5)), i=Math.floor(p)
      return fn(i)*(1+i-p)+fn(i+1)*(p-i)
    }
    const expected = (x,y) => [sample(x,i=>(i&1)*255),sample(y,i=>(i&1)*255),sample(y,i=>i&255)]
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER,null)
      for (const cap of [gl.DEPTH_TEST,gl.SCISSOR_TEST,gl.BLEND,gl.CULL_FACE,gl.DITHER]) gl.disable(cap)
      gl.useProgram(program);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texture)
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,n,n,0,gl.RGBA,gl.UNSIGNED_BYTE,data)
      for (const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D,key,gl.LINEAR)
      for (const key of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D,key,gl.CLAMP_TO_EDGE)
      gl.uniform1i(u.texture0,0);gl.uniform1i(u.old0,0)
      gl.uniformMatrix4fv(u.projection,false,[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])
      gl.uniform3f(u.origin,0,0,0);gl.uniform4f(u.clip,-1,-1,2,2)
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,0,3,-1,0,-1,3,0]),gl.STATIC_DRAW)
      gl.enableVertexAttribArray(a.position);gl.vertexAttribPointer(a.position,3,gl.FLOAT,false,0,0)
      gl.disableVertexAttribArray(a.uv)
      for (const z of [6,18,22]) for (const k of [0,2,4,6]) {
        if (k>z-2) continue
        const columns=2**(z-k)
        for (const lat of [-85,-80,-75,-45,-1,0,45,75,80,85]) {
          const anchor=[z-k-2,Math.floor((90-lat)*columns/360),lat<0?0:columns-1]
          const patch=mercatorPatch(anchor,1)
          for (const f of [.03,.19,.47,.77,.98]) {
            const x=Math.fround(1-f), y=Math.fround(f)
            const phi=(.25-(anchor[1]+y)/columns)*Math.PI*2
            const X=(anchor[2]+x)/columns, Y=.5-Math.asinh(Math.tan(phi))/(2*Math.PI)
            if (Y<=0 || Y>=1) continue
            const coords = zoom => {
              const scale=2**zoom, column=Math.floor(X*scale), row=Math.floor(Y*scale)
              return {rect:projectedRect(patch,{level:zoom-1,row,column}),rgb:expected(X*scale-column,Y*scale-row)}
            }
            const current=coords(z),old=coords(z-1),mix=f===.47?.375:1,i=points.length
            gl.viewport(i%width,Math.floor(i/width),1,1)
            gl.uniform4fv(u.mercator,patch.uniforms);gl.uniform1f(u.mix,mix)
            gl.uniform4fv(u.tile_xform,current.rect);gl.uniform4fv(u.old_xform,old.rect)
            gl.vertexAttrib2f(a.uv,x,y);gl.drawArrays(gl.TRIANGLES,0,3)
            points.push({z,k,lat,x,y,rgb:current.rgb.map((v,c)=>mix*v+(1-mix)*old.rgb[c])})
          }
        }
      }
      const rows=Math.ceil(points.length/width),read=new Uint8Array(rows*width*4)
      gl.readPixels(0,0,width,rows,gl.RGBA,gl.UNSIGNED_BYTE,read)
      assert(gl.getError()===gl.NO_ERROR,'Projected-UV precision probe failed')
      for (let i=0;i<points.length;++i) {
        const p=points[i],actual=[...read.slice(4*i,4*i+3)]
        p.error=Math.max(...p.rgb.map((v,j)=>Math.abs(v-actual[j])))/255
        if (p.rgb[2]>1 && p.rgb[2]<254) assert(Math.abs(actual[2]-p.rgb[2])<=1,
          'Wrong coarse texel index '+JSON.stringify({p,actual}))
        assert(p.error<.125,'Mercator sample deviated by >= 1/8 texel '+JSON.stringify({p,actual}))
      }
      for (const z of [6,18,22]) {
        const errors=points.filter(p=>p.z===z).map(p=>p.error)
        results.push({z,tileSize:n,samples:errors.length,p95Texels:p95(errors),maxTexels:Math.max(...errors)})
      }
      return results
    } finally {
      gl.disableVertexAttribArray(a.position);gl.bindBuffer(gl.ARRAY_BUFFER,null)
      gl.bindTexture(gl.TEXTURE_2D,null);gl.useProgram(null);gl.deleteTexture(texture);gl.deleteBuffer(buffer)
      gl.viewport(0,0,width,height)
    }
  }

  function checkPixels(viewer, gl, label) {
    const data = new Uint8Array(width * height * 4)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data)
    assert(gl.getError() === gl.NO_ERROR, label + ' WebGL error')
    // All test poses look down at continuous ground. Check every pixel
    // across the pole seam and antimeridian for an uncovered fragment.
    for (let i=0; i<data.length; i+=4) {
      const blue=data[i+2]
      assert((blue>=47 && blue<=133) || (blue>=231 && blue<=233),
        label+' uncovered fragment at '+[i/4%width,Math.floor(i/4/width)]+' '+[...data.slice(i,i+4)])
    }
    let checked = 0, maxDifference = 0, polar = 0
    for (let y = 18; y < height; y += 31) for (let x = 23; x < width; x += 41) {
      const hit = viewer.pickGround({x:x+.5,y:y+.5})
      if (!hit) continue
      const i = 4 * ((height-1-y) * width + x), actual = [...data.slice(i, i+3)]
      const {latitudeDegrees:lat, longitudeDegrees:lon} = hit
      const cap = Math.abs(lat) > 85.0511287798066
      if (Math.abs(Math.abs(lat) - 85.0511287798066) < .05) continue
      const expected = cap ? [212,224,232] : [24 + 208 * (lon+180)/360,
        24 + 208 * (.5 - Math.asinh(Math.tan(lat * Math.PI/180)) / (2*Math.PI))]
      const delta = Math.max(...expected.map((value,j) => {
        const d=Math.abs(actual[j]-value)
        return !j && !cap ? Math.min(d,Math.abs(208-d)) : d
      }))
      assert(delta <= 4, label + ' incorrect sample ' + JSON.stringify({x,y,lat,lon,expected,actual}))
      if (cap) ++polar
      else assert(actual[2] >= 47 && actual[2] <= 133, label + ' wrong imagery generation')
      ++checked; maxDifference = Math.max(maxDifference,delta)
    }
    assert(checked >= 12, label + ' insufficient ground samples')
    return {checked, polar, maxDifference,coveredPixels:width*height}
  }
  try {
    report.release = await (await fetch('candidate.json')).json()
    if (new URLSearchParams(location.search).get('distance')==='1') {
      report.schema='terra.mercator-distance-experiment.v1'
      report.measurement={metric:'visible-bin conservative upper bound, screen pixels per source texel',
        depth:'eye depth divided by orbit range',breaks:[2,6],strictThreshold:1.25,
        maximumMultiplier:1.5,tiltRampDegrees:[60,78],powerMeasured:false,
        timing:'Includes instrumented depth replay and offline PNG generation'}
      // Balance first-run driver compilation and host JIT effects. Each
      // pair verifies the same coverage regardless of which policy ran first.
      for(const order of [['strict','weighted'],['weighted','strict']]) {
        const reference=[],pair={}
        for(const mode of order) {
          pair[mode]=await rowSweep(4,reference,mode)
          report.cases.push(pair[mode])
        }
        const {strict,weighted}=pair
        assert(strict.distanceBands.every((b,i)=>b.pixels>0 && b.pixels===weighted.distanceBands[i].pixels && !b.overStrict),
          'Distance sweep mismatched a ring or failed its strict reference')
        assert(strict.frames.every((f,i)=>f.tilt>60 || f.highest===weighted.frames[i].highest &&
          f.lowest===weighted.frames[i].lowest && !weighted.frames[i].bands.some(b=>b.overStrict)),
          'Distance weighting reached a low-tilt view')
      }
      report.status='passed'
      return
    }
    const dataset = await (await fetch('manifest.json')).json()
    for (const type of ['webgl','webgl2']) {
      const canvas = document.createElement('canvas')
      Object.assign(canvas.style, {width:width+'px',height:height+'px',display:'block'})
      document.body.prepend(canvas)
      const gl = canvas.getContext(type, {depth:true, alpha:false, antialias:false, preserveDrawingBuffer:true})
      assert(gl, type + ' unavailable'); contexts.push(gl)
      const worker = type === 'webgl2', views = [], start = requests.length
      const viewer = await api.TerraViewer.create({mode:'globe', ...(worker ? {terrain:false} : {dataset}),
        canvas, gl, viewport:{width,height,devicePixelRatio:1}, initialView:view(42,80,410000),
        profile:'desktop', serviceOrigin:location.origin, wasmUrl:'terra_batch.wasm',
        workerUrl:worker ? 'public-worker.js' : null, imagery:source('xyz'), fetchTextures,
        atmosphere:{enabled:false}, imageryPixelError:.35})
      owners.push(viewer)
      const scene = viewer.runtime.scene
      async function settle(id, label, check = true) {
        const end = performance.now()+20000
        for (;;) {
          await new Promise(resolve => setTimeout(resolve, 16))
          const state = viewer.getStatus(), quality = state.renderer.quality
          if (state.error || quality.limitationReasons.includes('image-failure') || performance.now() > end) {
            const {navigation, pipeline} = scene
            const plans = Array.from(pipeline.surfacePlans, p => ({state:p.state, releaseQueued:p._rc,
              pending:p.pending, preparing:p._ap, retainedPayloads:p._al}))
            throw Error(type + '/' + label + ' failed to settle ' + JSON.stringify({state,
              phase:navigation.phase, waitingForCapture:navigation.waitingForCapture, plans,
              hal:pipeline.renderHAL.stats(), detail:scene.imageryFailure?.error?.stack}))
          }
          if (state.imageryId !== id || !quality.quiescent || !quality.cameraCurrent || scene.pipeline.fading) continue
          const cut = scene.pipeline.displayedCut
          if (!cut?.spec.imageryCoherence?.coherent) continue
          if (!check) return
          assert(state.imageryAttribution === 'fixture '+id, 'Stale attribution')
          const slices = cut.visible.flatMap(d => d.subtiles || [])
          assert(slices.length && slices.every(s => s.clip && s.textureKey.startsWith('imagery/'+scene.imageryPool.imageryVersion+'/')),
            label+' missing or stale projected slices')
          const rows = Math.max(...cut.visible.map(d => new Set((d.subtiles||[]).filter(s=>s.target)
            .map(s=>s.cell.level+'/'+s.cell.row)).size))
          const sample = checkPixels(viewer,gl,type+'/'+label)
          const result = {label,...sample,rows,slices:slices.length,coherence:cut.spec.imageryCoherence,
            error:quality.resolvedMaxPixelError,limitations:quality.limitationReasons,requests:requests.length-start}
          views.push(result)
          return result
        }
      }
      const high = await settle('xyz','north')
      assert(high.rows >= 3, type+' high latitude did not exercise multiple source rows '+JSON.stringify(high))
      viewer.camera.setView(view(-179.4,-80,410000))
      const anti=await settle('xyz','antimeridian')
      const local = requests.slice(start)
      assert(local.some(t=>t.z>1 && t.x===0) && local.some(t=>t.z>1 && t.x===2**t.z-1),'Missing antimeridian side')
      viewer.camera.setView(view(18,88,100000))
      const cap = await settle('xyz','polar')
      assert(cap.polar===cap.checked,'Polar cap stretched the final source row')
      assert(cap.coherence.polarOnly && cap.error===0 && cap.rows===0 && cap.requests===anti.requests,
        'Pole requested imagery '+JSON.stringify({cap,anti}))
      if (worker) {
        viewer.camera.setView(view(179.8,-85.05,270000))
        const seam=await settle('xyz','polar-seam')
        assert(seam.polar>0 && seam.polar<seam.checked, 'Expected both polar and source fragments')
      }
      viewer.imagery.setSource(api.createTmsImagerySource({id:'geographic',url:base+'geographic',
        texture:{maximum_level:0}}))
      await settle('geographic','geographic',false)
      assert(!scene.adapter.mercator,'Did not leave Mercator mode')
      viewer.camera.setView(view(34,55,1500000))
      viewer.imagery.setSource(source('quad'))
      await settle('quad','quadkey')
      assert(requests.slice(start).some(t=>t.kind==='quad' && t.z===1),'Missing z1 QuadKey roots')
      viewer.imagery.setSource(source('sparse',3))
      const sparse = await settle('sparse','no-tile')
      assert(sparse.coherence.maximumLevel <= 2 && requests.slice(start).some(t=>t.kind==='sparse'&&t.z===3) &&
        sparse.limitations.includes('imagery-source-data') && !viewer.getStatus().renderer.quality.targetMet,
        'Missing data did not fall back to a resident parent')
      const precision=precisionProbe(viewer,gl)
      const diagnostics = viewer.diagnostics.snapshot()
      report.cases.push({type,worker,views,precision,requests:requests.length-start,peakGpuBytes:diagnostics.resources.peakGpuBytes})
      await viewer.destroy(); canvas.remove()
      assert(viewer.diagnostics.snapshot().resources.gpuBytes===0,'Leaked GPU resources')
    }
    const reference=[]
    report.rowSweep=[]
    for (const trigger of [Infinity,4,3]) report.rowSweep.push(await rowSweep(trigger,reference))
    const [control,...candidates]=report.rowSweep
    assert(candidates.every(c=>c.parentViews>0 && c.p95Draws<control.p95Draws && c.requests<control.requests &&
      c.reverseLevelChanges===0 && c.peakTextureBytes<=control.peakTextureBytes),'Row experiment failed to reduce work')
    report.status='passed'
  } catch (error) { report.status='failed'; report.error=String(error)+'\n'+(error.stack||'') }
  finally {
    try {
      for (const viewer of owners) await viewer.destroy()
      for (const gl of contexts) if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext()
      report.cleanup=owners.every(viewer=>viewer.diagnostics.snapshot().resources.coreDrained)
    } catch (error) { report.status='failed'; report.cleanupError=String(error) }
    document.getElementById('report').textContent=JSON.stringify(report)
    document.documentElement.dataset.terraStatus=report.status
    document.title='terra-lightweight-'+report.status
  }
})()
