'use strict'

window.focusedDetailTexture = function(scene, minimumLevel) {
  const pipeline = scene.pipeline
  const plan = pipeline.displayedCut
  const {spec, visible, resolved, pinnedByName} = plan
  if (spec.images !== scene.images) return null
  const prefix = 'imagery/' + scene.imageryVersion + '/'
  // Published draws retain cut order. The renderer can prepend permanent
  // roots or draw a fallback cut. Match this cut's actual submitted objects.
  let cursor = visible.length - 1
  for (let index = resolved.length - 1; index >= 0 && cursor >= 0; --index) {
    const draw = resolved[index]
    if (draw !== visible[cursor]) continue
    --cursor
    const selected = spec.draws[index]
    if (!selected.previous || draw.mix !== undefined && draw.mix !== 1) continue
    for (let quadrant = 0; quadrant < selected.bindings.length; ++quadrant) {
      const key = selected.bindings[quadrant].texture
      if (key === selected.previous[quadrant].texture || !key.startsWith(prefix)) continue
      const end = key.indexOf('/', prefix.length)
      const level = Number(key.slice(prefix.length, end))
      if (end <= prefix.length || !Number.isInteger(level) || level < minimumLevel) continue
      const entry = pinnedByName.get(key)
      if (entry && entry.available && entry.state === 'resident' && entry.epoch === pipeline.surfaceEpoch &&
          entry.pins.has(plan) && entry.handle === draw.bindings[quadrant].texture &&
          entry.descriptor.imageRequest?.source === scene.images) return key
    }
  }
  return null
}

// Untimed pixel oracle. Rasterize the submitted mesh/index buffers again into
// an isolated framebuffer. Each pixel encodes its actual quadrant's LOD and
// source generation. The resulting mask is compared to the terrain reference.
window.coverageMask = function(scene, quadrantIds = false) {
  const pool=scene.pipeline, plan=pool.displayedCut
  if(!plan)return null
  const hal=pool.renderHAL,gl=hal.gl,w=gl.drawingBufferWidth,h=gl.drawingBufferHeight
  const mask=raw=>{
    const out=document.createElement('canvas');out.width=w;out.height=h
    const g=out.getContext('2d'),im=g.createImageData(w,h),histogram={}
    for(let y=0;y<h;++y)im.data.set(raw.subarray(y*w*4,(y+1)*w*4),(h-1-y)*w*4)
    for(let i=0;i<raw.length;i+=4)if(raw[i])histogram[raw[i]-1]=(histogram[raw[i]-1]||0)+1
    g.putImageData(im,0,0)
    if (!Object.keys(histogram).length) throw Error('Submitted cut produced no coverage pixels')
    return {png:out.toDataURL('image/png'),histogram,revision:plan.spec.revision,source:scene.imageryVersion}
  }
  // In a dynamic cut the actual texture belongs to the residency pool.
  // Four fallback slots cannot describe the submitted dyadic index ranges.
  if(plan.spec.dynamicBindings && !quadrantIds) {
    if(pool.lastPaintedCut!==plan || !plan.visible?.length)throw Error('Missing submitted surface')
    const generation=scene.imageryVersion
    if(!Number.isInteger(generation)||generation<0||generation>=255)throw Error('Coverage source exceeds the framebuffer encoding')
    const {all,levelMap:raw}=window.panQualityOracle(scene,{...scene.frame,draws:plan.visible},false,true)
    if(all.wrongSource)throw Error('Submitted coverage contains another imagery source')
    // Keep the benchmark mask format. Blank pixels are opaque black.
    for(let i=0;i<raw.length;i+=4){
      const covered=raw[i+3]!==0
      raw[i]=covered?raw[i+1]:0
      raw[i+1]=covered?generation+1:0
      raw[i+2]=covered?255:0
      raw[i+3]=255
    }
    return mask(raw)
  }
  const saved={program:gl.getParameter(gl.CURRENT_PROGRAM),vao:gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    buffer:gl.getParameter(gl.ARRAY_BUFFER_BINDING),draw:gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
    read:gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),rb:gl.getParameter(gl.RENDERBUFFER_BINDING),
    color:gl.getParameter(gl.COLOR_CLEAR_VALUE),depth:gl.getParameter(gl.DEPTH_CLEAR_VALUE),
    viewport:gl.getParameter(gl.VIEWPORT),depthMask:gl.getParameter(gl.DEPTH_WRITEMASK),
    depthFunc:gl.getParameter(gl.DEPTH_FUNC),face:gl.getParameter(gl.FRONT_FACE),cull:gl.getParameter(gl.CULL_FACE_MODE)}
  const switches=[gl.BLEND,gl.DITHER,gl.CULL_FACE,gl.DEPTH_TEST,gl.SCISSOR_TEST].map(cap=>[cap,gl.isEnabled(cap)])
  const program=gl.createProgram(),shaders=[],fb=gl.createFramebuffer(),vao=gl.createVertexArray(),buffers=[]
  try {
    const sources=[
      [gl.VERTEX_SHADER,`#version 300 es
        layout(location=0) in vec3 xyz;layout(location=1) in vec2 cell;
        uniform mat4 projection;uniform vec3 origin;flat out int quadrant;out float eye;
        void main(){gl_Position=projection*vec4(xyz+origin,1.);eye=gl_Position.w;quadrant=int(cell.x)+2*int(cell.y);}`],
      [gl.FRAGMENT_SHADER,`#version 300 es
        precision highp float;flat in int quadrant;in float eye;uniform vec4 levels;uniform vec4 sources;
        uniform float depthFactor;out vec4 pixel;
        void main(){pixel=vec4(levels[quadrant]/255.,sources[quadrant]/255.,1.,1.);
        gl_FragDepth=depthFactor>0.?clamp(log2(1.+eye)*depthFactor,0.,1.):gl_FragCoord.z;}`]]
    for(const [type,code] of sources) {
      const shader=gl.createShader(type);shaders.push(shader);gl.shaderSource(shader,code);gl.compileShader(shader)
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
      gl.attachShader(program,shader)
    }
    gl.linkProgram(program)
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb)
    for(const [format,target] of [[gl.RGBA8,gl.COLOR_ATTACHMENT0],[gl.DEPTH_COMPONENT24,gl.DEPTH_ATTACHMENT]]) {
      const rb=gl.createRenderbuffer();buffers.push(rb);gl.bindRenderbuffer(gl.RENDERBUFFER,rb)
      gl.renderbufferStorage(gl.RENDERBUFFER,format,w,h);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,target,gl.RENDERBUFFER,rb)
    }
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Incomplete coverage framebuffer')
    gl.bindVertexArray(vao);gl.useProgram(program);gl.viewport(0,0,w,h)
    gl.disable(gl.BLEND);gl.disable(gl.DITHER);gl.disable(gl.SCISSOR_TEST);gl.enable(gl.CULL_FACE);gl.cullFace(gl.BACK);gl.frontFace(gl.CW)
    gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.depthMask(true);gl.clearDepth(1);gl.clearColor(0,0,0,1)
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
    const loc=Object.fromEntries(['origin','projection','depthFactor','levels','sources'].map(k=>[k,gl.getUniformLocation(program,k)]))
    gl.uniformMatrix4fv(loc.projection,false,scene.frame.projection);gl.uniform1f(loc.depthFactor,scene.frame.logDepth)
    gl.enableVertexAttribArray(0);gl.enableVertexAttribArray(1)
    for(let i=0;i<plan.resolved.length;++i) {
      const draw=plan.resolved[i]
      if(!scene.frame.visible(draw))continue
      const keys=plan.spec.draws[i].bindings.map((binding,q)=>{
        const entry=pool.gpuEntries.get(plan.spec.source.id+'/'+binding.texture)
        if (!entry || entry.handle!==draw.bindings[q].texture) throw Error('Displayed texture handle differs from selected tile')
        return binding.texture.split('/')
      })
      // Diagnostic mode encodes the submitted draw and quadrant in two bytes.
      if (quadrantIds && i*4+4>65535) throw Error('Coverage ID exceeds the framebuffer encoding')
      gl.uniform4fv(loc.levels,keys.map((k,q)=>quadrantIds?(i*4+q+1)%256:Number(k[2])+1))
      gl.uniform4fv(loc.sources,keys.map((k,q)=>quadrantIds?Math.floor((i*4+q+1)/256):Number(k[1])+1))
      gl.uniform3fv(loc.origin,draw.origin)
      gl.bindBuffer(gl.ARRAY_BUFFER,hal.resources.get(draw.positions).native)
      gl.vertexAttribPointer(0,3,gl.FLOAT,false,draw.shaded?16:12,0)
      gl.bindBuffer(gl.ARRAY_BUFFER,hal.resources.get(draw.cell).native)
      gl.vertexAttribPointer(1,2,gl.UNSIGNED_BYTE,false,0,0)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,hal.resources.get(draw.indices).native)
      gl.drawElements(gl.TRIANGLES,draw.count,gl.UNSIGNED_SHORT,0)
    }
    const raw=new Uint8Array(w*h*4)
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,raw)
    if (quadrantIds) {
      const ids=new Set()
      for(let i=0;i<raw.length;i+=4) if(raw[i+2]) ids.add(raw[i]+256*raw[i+1]-1)
      return ids
    }
    return mask(raw)
  } finally {
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,saved.draw);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,saved.read)
    gl.bindRenderbuffer(gl.RENDERBUFFER,saved.rb);gl.bindVertexArray(saved.vao);gl.bindBuffer(gl.ARRAY_BUFFER,saved.buffer)
    gl.useProgram(saved.program);gl.viewport(...saved.viewport);gl.clearColor(...saved.color);gl.clearDepth(saved.depth)
    gl.depthMask(saved.depthMask);gl.depthFunc(saved.depthFunc);gl.frontFace(saved.face);gl.cullFace(saved.cull)
    for(const [cap,on] of switches)if(on)gl.enable(cap);else gl.disable(cap)
    gl.deleteVertexArray(vao);gl.deleteFramebuffer(fb);for(const rb of buffers)gl.deleteRenderbuffer(rb)
    gl.deleteProgram(program);for(const shader of shaders)gl.deleteShader(shader)
  }
}
