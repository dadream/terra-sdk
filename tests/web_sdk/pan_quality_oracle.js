'use strict'

// Rasterize the real submitted GPU resources into a private depth/color
// target. The three channels identify terrain depth, the lowest sampled
// imagery level during a fade, and source identity. This is an untimed
// visual witness: it uses actual draw order, culling, and root depth reset.
window.panQualityOracle = function (scene, submission, committed = false, withMap = false, identity = false, onVisible) {
  const pool=scene.pipeline, hal=pool.renderHAL, gl=hal.gl
  const expectedImages=committed?pool.displayedCut.spec.images:scene.images
  const expectedGeneration=committed?Number(pool.displayedCut.spec.draws[0].bindings[0].texture.split('/')[1]):scene.imageryVersion
  const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight
  const rows=new Map(),tags=new Map(),metadata=[null]
  // An optional visible-domain observer needs a distinct tag per submitted
  // slice. The normal identity and overlap totals still group by texture.
  function textureTag(texture, terrain, sample, draw, part) {
    if(onVisible)return metadata.push({texture,terrain,imagery:sample.level,match:sample.current?1:2,draw,part})-1
    const key=texture+'/'+terrain+'/'+sample.level+'/'+sample.current
    if(!tags.has(key)){
      tags.set(key,metadata.length)
      metadata.push({texture,terrain,imagery:sample.level,match:sample.current?1:2})
    }
    return tags.get(key)
  }
  for(const plan of new Set([pool.rootCut,pool.displayedCut,pool.lastPaintedCut])) {
    if(!plan) continue
    plan.resolved.forEach((draw,index)=>rows.set(draw,{plan,spec:plan.spec.draws[index]}))
  }
  const saved={program:gl.getParameter(gl.CURRENT_PROGRAM),vao:gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    buffer:gl.getParameter(gl.ARRAY_BUFFER_BINDING),draw:gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
    read:gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),rb:gl.getParameter(gl.RENDERBUFFER_BINDING),
    color:gl.getParameter(gl.COLOR_CLEAR_VALUE),depth:gl.getParameter(gl.DEPTH_CLEAR_VALUE),
    viewport:gl.getParameter(gl.VIEWPORT),depthMask:gl.getParameter(gl.DEPTH_WRITEMASK),
    depthFunc:gl.getParameter(gl.DEPTH_FUNC),face:gl.getParameter(gl.FRONT_FACE),cull:gl.getParameter(gl.CULL_FACE_MODE)}
  const caps=[gl.BLEND,gl.DITHER,gl.CULL_FACE,gl.DEPTH_TEST,gl.SCISSOR_TEST]
  const enabled=caps.map(cap=>gl.isEnabled(cap))
  const program=gl.createProgram(),shaders=[],fb=gl.createFramebuffer(),vao=gl.createVertexArray(),buffers=[]
  try {
    const sources=[
      [gl.VERTEX_SHADER,`#version 300 es
        layout(location=0) in vec3 xyz;layout(location=1) in vec2 cell;
        uniform mat4 projection;uniform vec3 origin;flat out int quadrant;out float eye;
        void main(){gl_Position=projection*vec4(xyz+origin,1.);eye=gl_Position.w;quadrant=int(cell.x)+2*int(cell.y);}`],
      [gl.FRAGMENT_SHADER,`#version 300 es
        precision highp float;flat in int quadrant;in float eye;
        uniform vec4 levels;uniform vec4 sourceMatch;uniform float terrainLevel;uniform float depthFactor;uniform bool identity;out vec4 pixel;
        void main(){float tag=levels[quadrant];
        pixel=identity?vec4(mod(tag,256.)/255.,mod(floor(tag/256.),256.)/255.,floor(tag/65536.)/255.,1.):
          vec4(terrainLevel/255.,tag/255.,sourceMatch[quadrant]/255.,1.);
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
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Incomplete pan witness framebuffer')
    gl.bindVertexArray(vao);gl.useProgram(program);gl.viewport(0,0,w,h)
    gl.disable(gl.BLEND);gl.disable(gl.DITHER);gl.disable(gl.SCISSOR_TEST);gl.enable(gl.CULL_FACE);gl.cullFace(gl.BACK)
    gl.frontFace(submission.cull==='cw'?gl.CW:gl.CCW)
    gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.depthMask(true);gl.clearDepth(1);gl.clearColor(0,0,0,0)
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
    const loc=Object.fromEntries(['origin','projection','depthFactor','levels','terrainLevel','sourceMatch','identity'].map(k=>[k,gl.getUniformLocation(program,k)]))
    gl.uniform1i(loc.identity,identity?1:0)
    gl.uniformMatrix4fv(loc.projection,false,submission.projection);gl.uniform1f(loc.depthFactor,submission.logDepth)
    gl.enableVertexAttribArray(0);gl.enableVertexAttribArray(1)
    for(const [index,draw] of submission.draws.entries()) {
      if(index>0 && index===submission.rootDepthPrefix)gl.clear(gl.DEPTH_BUFFER_BIT)
      const row=rows.get(draw)
      if(!row)throw Error('Submitted pan draw is not owned by a displayed plan')
      const {plan,spec}=row
      const entry=plan.pinnedByName.get(spec.positions)
      if(!entry?.available || entry.handle!==draw.positions || !entry.pins.has(plan))
        throw Error('Submitted position is not the pinned terrain buffer')
      const level=Number(spec.positions.split('/')[1])
      // Geometry can refine beyond the last available residual record.
      // The native terrain model accepts geometry levels through 40.
      if(!Number.isInteger(level)||level<0||level>40)throw Error('Invalid terrain depth: '+spec.positions)
      gl.uniform1f(loc.terrainLevel,level+1)
      gl.uniform3fv(loc.origin,draw.origin)
      gl.bindBuffer(gl.ARRAY_BUFFER,hal.resources.get(draw.positions).native)
      gl.vertexAttribPointer(0,3,gl.FLOAT,false,draw.shaded?16:12,0)
      if(Array.isArray(draw.subtiles)) {
        if(!draw.subtiles.length) continue
        gl.disableVertexAttribArray(1); gl.vertexAttrib2f(1,0,0)
        const dim=draw.subtileDimension||64
        const sampleSub=(texKey,actualHandle)=>{
          const texture=plan.pinnedByName.get(texKey)
          if(!texture?.available || texture.handle!==actualHandle || !texture.pins.has(plan))
            throw Error('Submitted subtile differs from the pinned imagery')
          const [kind,generation,z]=texKey.split('/')
          if(kind!=='imagery'||!Number.isInteger(Number(z)))throw Error('Invalid imagery binding')
          return {level:Number(z),current:plan.spec.images===expectedImages && Number(generation)===expectedGeneration}
        }
        for(const s of draw.subtiles) {
          const next=sampleSub(s.textureKey,s.texture)
          if(s.previousTexture && (s.mix??1)<1) {
            const prev=sampleSub(s.previousTextureKey,s.previousTexture)
            next.level=Math.min(next.level,prev.level);next.current&&=prev.current
          }
          const lvVal=identity?textureTag(s.textureKey,level,next,draw,s):next.level+1
          const mVal=next.current?1:2
          gl.uniform4fv(loc.levels,[lvVal,lvVal,lvVal,lvVal]);gl.uniform4fv(loc.sourceMatch,[mVal,mVal,mVal,mVal])
          const elem=s.indices?hal.resources.get(s.indices).native:hal.ensureSubtileIndexBuffer(s.k,dim).native
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,elem)
          gl.drawElements(gl.TRIANGLES,s.count,gl.UNSIGNED_SHORT,s.byteOffset??s.offset*2)
        }
        gl.enableVertexAttribArray(1)
        continue
      }
      const levels=[],match=[]
      for(let q=0;q<4;++q) {
        const sample=(binding,actual)=>{
          const texture=plan.pinnedByName.get(binding.texture)
          if(!texture?.available || texture.handle!==actual.texture || !texture.pins.has(plan) ||
            binding.rect.some((v,i)=>v!==actual.rect[i]))
            throw Error('Submitted binding differs from the pinned imagery')
          const [kind,generation,z]=binding.texture.split('/')
          if(kind!=='imagery'||!Number.isInteger(Number(z)))throw Error('Invalid imagery binding')
          // A composed parent texture stores four full-resolution children.
          return {level:Number(z)+(binding.texture.endsWith('/children')?1:0),
            current:plan.spec.images===expectedImages && Number(generation)===expectedGeneration}
        }
        const next=sample(spec.bindings[q],draw.bindings[q])
        if(draw.previous && draw.mix<1) {
          const prev=sample(spec.previous[q],draw.previous[q])
          next.level=Math.min(next.level,prev.level);next.current&&=prev.current
        }
        levels.push(identity?textureTag(spec.bindings[q].texture,level,next,draw,q):next.level+1)
        match.push(next.current?1:2)
      }
      gl.uniform4fv(loc.levels,levels);gl.uniform4fv(loc.sourceMatch,match)
      gl.bindBuffer(gl.ARRAY_BUFFER,hal.resources.get(draw.cell).native)
      gl.vertexAttribPointer(1,2,draw.cellType==='uint8'?gl.UNSIGNED_BYTE:gl.FLOAT,false,0,0)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,hal.resources.get(draw.indices).native)
      gl.drawElements(gl.TRIANGLES,draw.count,gl.UNSIGNED_SHORT,0)
    }
    const raw=new Uint8Array(w*h*4)
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,raw)
    // The central half of the viewport stays inside the initial detailed
    // footprint for this small/medium translation, even with a 45-degree tilt.
    const {all,center,sampled}=window.panQualityCounts(raw,w,h,identity?metadata:null,onVisible)
    if(!all.covered)throw Error('No pixels from the submitted surface')
    let spatial
    if(identity){
      // Independent GPU witness: only sample domains actually rasterized.
      // Ignore sub-pixel permanent-root edge residue, not visible root islands.
      const domains=new Map(),overlaps=[]
      const ignoreRoots=(all.imagery[0]||0)<=all.covered*.0001
      for(const key of sampled.keys()){
        const [z,y,x]=key.split('/').slice(2,5).map(Number)
        if(z===0&&!key.endsWith('/children')&&ignoreRoots)continue
        const domain=z+'/'+y+'/'+x
        if(domains.has(domain)&&domains.get(domain)!==key)overlaps.push([domains.get(domain),key])
        domains.set(domain,key)
      }
      for(const [domain,key] of domains){
        const [z,y,x]=domain.split('/').map(Number)
        for(let p=z-1;p>=0;--p){
          const f=2**(z-p),parent=domains.get(p+'/'+Math.floor(y/f)+'/'+Math.floor(x/f))
          if(parent){overlaps.push([parent,key]);break}
        }
      }
      spatial={visibleTextures:sampled.size,overlaps,coherent:!overlaps.length}
    }
    return {all,center,draws:submission.draws.length,prefix:submission.rootDepthPrefix||0,spatial,
      ...(withMap?{levelMap:raw,...(identity?{tags:metadata}:{})}: {})}
  } finally {
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,saved.draw);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,saved.read)
    gl.bindRenderbuffer(gl.RENDERBUFFER,saved.rb);gl.bindVertexArray(saved.vao);gl.bindBuffer(gl.ARRAY_BUFFER,saved.buffer)
    gl.useProgram(saved.program);gl.viewport(...saved.viewport);gl.clearColor(...saved.color);gl.clearDepth(saved.depth)
    gl.depthMask(saved.depthMask);gl.depthFunc(saved.depthFunc);gl.frontFace(saved.face);gl.cullFace(saved.cull)
    caps.forEach((cap,j)=>enabled[j]?gl.enable(cap):gl.disable(cap))
    gl.deleteVertexArray(vao);gl.deleteFramebuffer(fb);for(const rb of buffers)gl.deleteRenderbuffer(rb)
    gl.deleteProgram(program);for(const shader of shaders)gl.deleteShader(shader)
  }
}

// Retain the full resolution, draw order and exact central-half bounds.
// Use integer counters so each pixel does not allocate a result object and
// two key/value pairs on the browser thread during an interactive replay.
window.panQualityCounts = function (raw, w, h, metadata, onVisible) {
  const sampled = new Map()
  const left = Math.ceil(w * .25), right = Math.ceil(w * .75)
  const bottom = Math.ceil(h * .25), top = Math.ceil(h * .75)
  function region(pixels) {
    return {pixels, covered: 0, wrongSource: 0, terrain: new Uint32Array(256), imagery: new Uint32Array(256)}
  }
  const all = region(w * h), center = region((right - left) * (top - bottom))
  const tagged = metadata && new Uint32Array(metadata.length)
  const seen = []
  for (let y = 0, i = 0; y < h; ++y) {
    const middle = y >= bottom && y < top
    for (let x = 0; x < w; ++x, i += 4) {
      if (!raw[i + 3]) continue
      let terrain = raw[i], imagery = raw[i + 1], match = raw[i + 2]
      if (metadata) {
        const id = terrain + imagery * 256 + match * 65536, info = metadata[id]
        if (!info) throw Error('Unknown texture tag in pixel witness')
        if (!tagged[id]++) seen.push(id)
        terrain = info.terrain + 1
        imagery = info.imagery + 1
        match = info.match
        if (terrain >>> 8 || imagery >>> 8) throw Error('Invalid level in pixel witness')
      }
      ++all.covered
      if (match !== 1) ++all.wrongSource
      ++all.terrain[terrain]
      ++all.imagery[imagery]
      if (middle && x >= left && x < right) {
        ++center.covered
        if (match !== 1) ++center.wrongSource
        ++center.terrain[terrain]
        ++center.imagery[imagery]
      }
    }
  }
  for (const id of seen) {
    const key = metadata[id].texture
    sampled.set(key, (sampled.get(key) || 0) + tagged[id])
    if(onVisible)onVisible(metadata[id],tagged[id])
  }
  for (const counts of [all,center]) for (const key of ['terrain','imagery']) {
    const buffer = counts[key], histogram = {}
    for (let i = 0; i < buffer.length; ++i) if (buffer[i]) histogram[i - 1] = buffer[i]
    counts[key] = histogram
  }
  return {all,center,sampled}
}
