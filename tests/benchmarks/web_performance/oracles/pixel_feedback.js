'use strict'

function readFullFeedback(gl,{width,height,target,draws},draw) {
  draws.forEach(draw)
  const raw=new Uint32Array(width*height*4), floats=new Float32Array(raw.buffer)
  gl.readPixels(0,0,width,height,gl.RGBA_INTEGER,gl.UNSIGNED_INT,raw)
  if(gl.getError()!==gl.NO_ERROR)throw Error('Pixel feedback draw or readback failed')
  const visible=new Map()
  let covered=0
  for(let i=0;i<raw.length;i+=4) {
    if(!raw[i])continue
    ++covered
    const id=raw[i]-1, error=floats[i+1]
    if(!Number.isFinite(error)||error<=0)throw Error('Invalid GPU derivative at pixel '+i/4)
    let row=visible.get(id)
    if(!row) {row={aboveTarget:0,maxPixelError:0};visible.set(id,row)}
    if(error>target)++row.aboveTarget
    if(error>row.maxPixelError){row.maxPixelError=error;row.maxPixel=[i/4%width,height-1-Math.floor(i/4/width)]}
  }
  return {raw,visible,covered}
}

async function measure() {
  const f=await (await fetch('fixture.json')).json(), binary=await (await fetch('buffers.bin')).arrayBuffer()
  const canvas=document.createElement('canvas')
  canvas.width=f.width;canvas.height=f.height
  const gl=canvas.getContext('webgl2',{antialias:false})
  if(!gl)throw Error('No WebGL2 context')
  try {
    const debug=gl.getExtension('WEBGL_debug_renderer_info')
    const renderer=gl.getParameter(debug?debug.UNMASKED_RENDERER_WEBGL:gl.RENDERER)
    if(!debug || /swiftshader|llvmpipe|software/i.test(renderer)) throw Error('Hardware renderer required: '+renderer)
    const packed = new URLSearchParams(location.search).has('packed')
    const program=gl.createProgram()
    for(const [type,code] of [
      [gl.VERTEX_SHADER,`#version 300 es
        layout(location=0) in vec3 xyz;layout(location=1) in vec2 uv;layout(location=2) in vec2 cell;
        uniform mat4 projection;uniform vec3 origin;
        out vec2 coord;out float eye;flat out int quadrant;
        void main(){gl_Position=projection*vec4(xyz+origin,1.);eye=gl_Position.w;
          coord=uv;quadrant=int(cell.x)+2*int(cell.y);}`],
      [gl.FRAGMENT_SHADER,`#version 300 es
        precision highp float;precision highp int;
        in vec2 coord;in float eye;flat in int quadrant;
        uniform vec4 texels;uniform uint first;uniform float depthFactor;out uvec4 pixel;
        void main(){
          float r=gl_FragCoord.w;
          vec2 dx=(dFdx(coord*r)-coord*dFdx(r))/r;
          vec2 dy=(dFdy(coord*r)-coord*dFdy(r))/r;
          float a=dot(dx,dx), b=dot(dy,dy), c=dot(dx,dy);
          float sigma=sqrt(0.5*(a+b+length(vec2(a-b,2.*c))));
          float error=sigma/(abs(dx.x*dy.y-dy.x*dx.y)*texels[quadrant]);
          ${packed ? window.packedFeedback.encode : 'pixel=uvec4(first+uint(quadrant),floatBitsToUint(error),0u,1u);'}
          gl_FragDepth=depthFactor>0.?clamp(log2(1.+eye)*depthFactor,0.,1.):gl_FragCoord.z;
        }`]]) {
      const shader=gl.createShader(type)
      gl.shaderSource(shader,code);gl.compileShader(shader)
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
      gl.attachShader(program,shader);gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
    gl.useProgram(program);gl.bindFramebuffer(gl.FRAMEBUFFER,gl.createFramebuffer())
    for(const [format,target] of [[packed ? gl.RGBA8UI : gl.RGBA32UI,gl.COLOR_ATTACHMENT0],[gl.DEPTH_COMPONENT24,gl.DEPTH_ATTACHMENT]]) {
      const rb=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,rb)
      gl.renderbufferStorage(gl.RENDERBUFFER,format,f.width,f.height)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER,target,gl.RENDERBUFFER,rb)
    }
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Incomplete pixel feedback target')
    gl.viewport(0,0,f.width,f.height);gl.disable(gl.BLEND);gl.disable(gl.DITHER)
    gl.enable(gl.CULL_FACE);gl.frontFace(gl.CW);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL)
    gl.clearBufferuiv(gl.COLOR,0,new Uint32Array(4));gl.clear(gl.DEPTH_BUFFER_BIT)
    const loc=Object.fromEntries(['projection','origin','texels','first','depthFactor'].map(k=>[k,gl.getUniformLocation(program,k)]))
    gl.uniformMatrix4fv(loc.projection,false,f.projection);gl.uniform1f(loc.depthFactor,f.depthFactor)
    const buffers=new Map()
    function bind(target,key) {
      if(!buffers.has(key)) {
        const e=f.entries[key],buffer=gl.createBuffer()
        gl.bindBuffer(target,buffer);gl.bufferData(target,new Uint8Array(binary,e.offset,e.bytes),gl.STATIC_DRAW)
        buffers.set(key,buffer)
      } else gl.bindBuffer(target,buffers.get(key))
    }
    for(const axis of [0,1,2])gl.enableVertexAttribArray(axis)
    if (packed) {
      for (const item of f.draws) {
        for (const key of [item.position,item.uv,item.cell]) bind(gl.ARRAY_BUFFER,key)
        bind(gl.ELEMENT_ARRAY_BUFFER,item.indices)
      }
    }
    function draw(d,index) {
      gl.uniform1ui(loc.first,index*4+1);gl.uniform4fv(loc.texels,d.texels);gl.uniform3fv(loc.origin,d.origin)
      bind(gl.ARRAY_BUFFER,d.position);gl.vertexAttribPointer(0,3,gl.FLOAT,false,16,0)
      bind(gl.ARRAY_BUFFER,d.uv);gl.vertexAttribPointer(1,2,gl.FLOAT,false,0,0)
      bind(gl.ARRAY_BUFFER,d.cell);gl.vertexAttribPointer(2,2,gl.UNSIGNED_BYTE,false,0,0)
      bind(gl.ELEMENT_ARRAY_BUFFER,d.indices);gl.drawElements(gl.TRIANGLES,f.entries[d.indices].bytes/2,gl.UNSIGNED_SHORT,0)
    }
    const {raw,visible,covered,timing} = packed ?
      await window.packedFeedback.read(gl,f,draw) : readFullFeedback(gl,f,draw)
    const keys=new Set(), tiles=new Set(f.roots), referenceTiles=new Set(f.roots), limited=[], levelDifferences=[]
    let referenceUpper=0
    for(const [id,row] of visible) {
      const draw=f.draws[Math.floor(id/4)],q=id%4,key=draw.key+'/'+q
      keys.add(key)
      const level=Math.min(draw.level,Math.max(0,draw.level+Math.ceil(Math.log2(row.maxPixelError/f.target))))
      const expectedLevel=f.reference.selectedLevels[key]
      const referenceError=f.reference.anchorErrors[key]*2**(draw.level-level)
      referenceUpper=Math.max(referenceUpper,referenceError/(row.aboveTarget?2:1))
      if(level!==expectedLevel)levelDifferences.push({key,level,expectedLevel,referenceError})
      const referenceScale=2**(draw.level-expectedLevel)
      referenceTiles.add([expectedLevel,...draw.anchors[q].map(v=>Math.floor(v/referenceScale))].join('/'))
      const scale=2**(draw.level-level)
      tiles.add([level,...draw.anchors[q].map(v=>Math.floor(v/scale))].join('/'))
      if(row.aboveTarget)limited.push({key,...row})
    }
    const surface=window.verifyFeedbackSurface ? await window.verifyFeedbackSurface({gl,f,bind,visible,raw}) : undefined
    const ref=f.reference, expected=new Set(ref.visibleKeys)
    const coverageMatches=covered===ref.covered && keys.size===expected.size && [...keys].every(k=>expected.has(k))
    const limitsMatch=limited.length===ref.limited.length && limited.every(row=>ref.limited.some(other=>
      other.key===row.key && other.aboveTarget===row.aboveTarget && String(other.maxPixel)===String(row.maxPixel) &&
      Math.abs(other.maxPixelError-row.maxPixelError)<.001))
    const sameTiles=tiles.size===referenceTiles.size && [...tiles].every(key=>referenceTiles.has(key))
    const underselected=levelDifferences.filter(row=>row.level<row.expectedLevel).length
    return {status:coverageMatches&&limitsMatch&&!underselected&&referenceUpper<=f.target&&sameTiles&&(!surface||surface.passed)?'passed':'failed',renderer,source:f.source,
      phase:f.phase,timing,geometry:f.geometry,topologySha256:ref.topologySha256,covered,visibleQuadrants:keys.size,
      tiles:tiles.size,limited,coverageMatches,limitsMatch,sameTiles,underselected,referenceUpper,levelDifferences,surface}
  } finally {
    gl.getExtension('WEBGL_lose_context')?.loseContext();canvas.width=canvas.height=0
  }
}

measure().catch(e=>({status:'failed',error:e.stack})).then(report=>{
  document.getElementById('report').textContent=JSON.stringify(report)
  document.documentElement.dataset.terraStatus=report.status
})
