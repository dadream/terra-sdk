// Compare the actual terrain shader to an independent constant-gradient sampler.
// Affine UVs have an analytic footprint even across partially covered MSAA pixels.
window.verifyTextureFootprint = async function (sdk, configuration) {
  const canvas=document.createElement('canvas'),[width,height]=configuration.viewport
  canvas.width=width;canvas.height=height
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:true,depth:true,stencil:true,preserveDrawingBuffer:true})
  if(!gl)throw Error('Texture footprint contract requires WebGL2')
  const programs=new Set(),shaders=new Set(),textures=new Set(),buffers=new Set()
  const require=(value,message)=>{if(!value)throw Error(message)}
  let renderer
  const result={schema:'terra.texture-footprint-evidence.v1',configuration,samples:gl.getParameter(gl.SAMPLES),cases:[]}
  const debug=gl.getExtension('WEBGL_debug_renderer_info')
  result.renderer=gl.getParameter(debug?debug.UNMASKED_RENDERER_WEBGL:gl.RENDERER)
  result.contextAttributes=gl.getContextAttributes()
  const shader=(type,source)=>{const s=gl.createShader(type);shaders.add(s);gl.shaderSource(s,source);gl.compileShader(s);require(gl.getShaderParameter(s,gl.COMPILE_STATUS),gl.getShaderInfoLog(s));return s}
  const program=(vertex,fragment)=>{
    const vs=shader(gl.VERTEX_SHADER,vertex),fs=shader(gl.FRAGMENT_SHADER,fragment),p=gl.createProgram();programs.add(p)
    gl.attachShader(p,vs);gl.attachShader(p,fs);gl.linkProgram(p);require(gl.getProgramParameter(p,gl.LINK_STATUS),gl.getProgramInfoLog(p))
    for(const s of [vs,fs]){gl.deleteShader(s);shaders.delete(s)}
    return p
  }
  const buffer=data=>{const b=gl.createBuffer();buffers.add(b);gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);return b}
  const texture=()=>{const t=gl.createTexture();textures.add(t);gl.bindTexture(gl.TEXTURE_2D,t);return t}
  const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
  try {
    require(configuration.schema==='terra.texture-footprint-case.v1'&&result.samples>1,'Multisampled footprint fixture unavailable')
    renderer={canvas,options:{},atmosphereCapable:false,createFallbackTexture(){const t=texture();gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([0,0,0,255]));return t}}
    sdk.testDepth.initializePrograms(renderer,gl)
    require(renderer.sourceUvPartitions,'Source-UV terrain shader is unavailable')
    const actual=renderer.surfacePrograms[0].program
    const vertex=gl.getAttachedShaders(actual).filter(s=>gl.getShaderParameter(s,gl.SHADER_TYPE)===gl.VERTEX_SHADER).map(s=>gl.getShaderSource(s))[0]
    require(vertex,'Actual SDK vertex shader missing')
    // The reference always interpolates raw UVs and uses known affine slopes.
    // It does not share the production coordinate-domain selection or its
    // derivative/texture lookup code. The fixture's matrices and UVs are affine.
    const reference=program(`#version 300 es
      in vec3 a_position;in vec2 a_uv;
      uniform mat4 u_projection_view;uniform vec3 u_origin;
      centroid out highp vec2 v_source;
      void main(){
        vec3 relative=a_position+u_origin;
        gl_Position=u_projection_view*vec4(relative,1.0);
        v_source=a_uv;
      }`,`#version 300 es
      precision highp float;
      centroid in highp vec2 v_source;
      uniform sampler2D u_texture,u_old_texture;
      uniform vec2 u_cell_uv_scale,u_cell_uv_offset,u_uv_scale,u_uv_offset,u_old_uv_scale,u_old_uv_offset;
      uniform vec2 new_gradient,old_gradient;
      uniform bool u_clip_cell; uniform float u_texture_mix;
      out highp vec4 pixel;
      void main() {
        vec2 cell=v_source*u_cell_uv_scale+u_cell_uv_offset;
        if(u_clip_cell&&(any(lessThan(cell,vec2(0.0)))||any(greaterThanEqual(cell,vec2(1.0)))))discard;
        vec4 color=textureGrad(u_texture,cell*u_uv_scale+u_uv_offset,
          vec2(new_gradient.x,0.0),vec2(0.0,new_gradient.y));
        if(u_texture_mix<1.0)color=mix(textureGrad(u_old_texture,cell*u_old_uv_scale+u_old_uv_offset,
          vec2(old_gradient.x,0.0),vec2(0.0,old_gradient.y)),color,u_texture_mix);
        pixel=color;
      }`)
    const mipTexture=texture(),size=configuration.textureSize,colors=configuration.mipColors
    gl.texStorage2D(gl.TEXTURE_2D,colors.length,gl.RGBA8,size,size)
    colors.forEach((color,level)=>{const dimension=size>>level,data=new Uint8Array(dimension*dimension*4);for(let i=0;i<data.length;i+=4)data.set([...color,255],i);gl.texSubImage2D(gl.TEXTURE_2D,level,0,0,dimension,dimension,gl.RGBA,gl.UNSIGNED_BYTE,data)})
    for(const [name,value]of [['TEXTURE_MIN_FILTER',gl.NEAREST_MIPMAP_NEAREST],['TEXTURE_MAG_FILTER',gl.NEAREST],['TEXTURE_WRAP_S',gl.CLAMP_TO_EDGE],['TEXTURE_WRAP_T',gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,gl[name],value)
    gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,mipTexture);gl.activeTexture(gl.TEXTURE0)
    let xyz,centers
    const positionBuffer=buffer(new Float32Array(0)),uvBuffer=buffer(new Float32Array(0))
    const identity=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])
    const draw=(p,c,rho)=>{
      for(let i=0;i<gl.getParameter(gl.MAX_VERTEX_ATTRIBS);++i)gl.disableVertexAttribArray(i)
      for(const cap of [gl.DEPTH_TEST,gl.CULL_FACE,gl.BLEND,gl.SCISSOR_TEST,gl.STENCIL_TEST,gl.DITHER,gl.RASTERIZER_DISCARD])gl.disable(cap)
      gl.viewport(0,0,width,height);gl.colorMask(true,true,true,true);gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT|gl.STENCIL_BUFFER_BIT);gl.useProgram(p)
      const loc=name=>gl.getUniformLocation(p,'u_'+name),gradient=rho/size*c.cellScale
      gl.uniformMatrix4fv(loc('projection_view'),false,identity);gl.uniform3f(loc('origin'),0,0,0);gl.uniform1f(loc('height_origin'),0);gl.uniform1f(loc('fog_density'),0);gl.uniform3f(loc('fog_color'),0,0,0)
      gl.uniform2f(loc('cell_uv_scale'),c.cellScale,c.cellScale);gl.uniform2f(loc('cell_uv_offset'),c.cellOffset,c.cellOffset)
      gl.uniform2f(loc('uv_scale'),c.newScale,c.newScale);gl.uniform2f(loc('old_uv_scale'),c.oldScale,c.oldScale)
      gl.uniform2f(loc('uv_offset'),.125,.25);gl.uniform2f(loc('old_uv_offset'),.25,.125)
      gl.uniform1i(loc('texture'),0);gl.uniform1i(loc('old_texture'),1);gl.uniform1i(loc('clip_cell'),Number(c.clip));gl.uniform1f(loc('texture_mix'),c.mix);gl.uniform1f(loc('render_mode'),0);gl.uniform1f(loc('debug_mode'),0);gl.uniform1f(loc('texture_state'),0);gl.uniform2f(loc('height_range'),-1,1)
      gl.uniform2f(gl.getUniformLocation(p,'new_gradient'),gradient*c.newScale,gradient*c.newScale)
      gl.uniform2f(gl.getUniformLocation(p,'old_gradient'),gradient*c.oldScale,gradient*c.oldScale)
      for(const [name,b,n]of [['position',positionBuffer,3],['uv',uvBuffer,2]]){const a=gl.getAttribLocation(p,'a_'+name);require(a>=0,'Missing footprint attribute '+name);gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,n,gl.FLOAT,false,0,0)}
      gl.drawArrays(gl.TRIANGLES,0,xyz.length/3);const bytes=new Uint8Array(width*height*4);gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
      require(gl.getError()===gl.NO_ERROR,'Texture footprint GL draw failed');return bytes
    }
    const lod=rho=>Math.max(0,Math.min(colors.length-1,Math.log2(rho)))
    const mip=(rho,filter)=>Math.floor(lod(rho)+(filter==='nearest'?.5:0))
    const mipColor=(rho,filter)=>{
      if(filter==='nearest')return colors[mip(rho,filter)]
      const value=lod(rho),lo=Math.floor(value),hi=Math.min(lo+1,colors.length-1),weight=value-lo
      return colors[lo].map((v,i)=>v*(1-weight)+colors[hi][i]*weight)
    }
    for(const profile of configuration.profiles){
      const positions=[],geometry=profile.geometry;centers=[]
      for(let y=geometry.gridStart;y<height;y+=geometry.gridStep)for(let x=geometry.gridStart;x<width;x+=geometry.gridStep){
        const angle=((x+3*y)%173)*Math.PI/180
        const quarter=(Math.floor((x-geometry.gridStart)/geometry.gridStep)+Math.floor((y-geometry.gridStart)/geometry.gridStep))%4
        const [c,s]=geometry.rotation==='quarter-turn'?[[1,0],[0,1],[-1,0],[0,-1]][quarter]:[Math.cos(angle),Math.sin(angle)]
        for(const [u,v]of geometry.triangle){positions.push((x+c*u-s*v)/width*2-1,(y+s*u+c*v)/height*2-1,0);centers.push(x/width*2-1,y/height*2-1)}
      }
      xyz=new Float32Array(positions);gl.bindBuffer(gl.ARRAY_BUFFER,positionBuffer);gl.bufferData(gl.ARRAY_BUFFER,xyz,gl.STATIC_DRAW)
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,mipTexture)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,profile.filter==='nearest'?gl.NEAREST_MIPMAP_NEAREST:gl.LINEAR_MIPMAP_LINEAR)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,profile.filter==='nearest'?gl.NEAREST:gl.LINEAR)
      for(const rho of profile.rho){
      const uv=new Float32Array(centers.length)
      for(let i=0;i<xyz.length/3;++i){uv[i*2]=(xyz[i*3]-centers[i*2])*rho*width/(2*size)+.5;uv[i*2+1]=(xyz[i*3+1]-centers[i*2+1])*rho*height/(2*size)+.5}
      gl.bindBuffer(gl.ARRAY_BUFFER,uvBuffer);gl.bufferData(gl.ARRAY_BUFFER,uv,gl.STATIC_DRAW)
      for(const c of configuration.configurations){
        const expected=draw(reference,c,rho),got=draw(actual,c,rho),newMip=mip(rho*c.cellScale*c.newScale,profile.filter),oldMip=mip(rho*c.cellScale*c.oldScale,profile.filter)
        const newColor=mipColor(rho*c.cellScale*c.newScale,profile.filter),oldColor=mipColor(rho*c.cellScale*c.oldScale,profile.filter)
        const color=newColor.map((value,index)=>oldColor[index]*(1-c.mix)+value*c.mix),peak=Math.max(...color)
        let pixels=0,channels=0,maximum=0,colored=0,referenceErrors=0
        for(let i=0;i<got.length;i+=4){
          const value=Math.max(expected[i],expected[i+1],expected[i+2]);if(value){++colored;if(color.some((n,j)=>Math.abs(expected[i+j]/value-n/peak)>.04))++referenceErrors}
          let changed=false;for(let j=0;j<4;++j)if(got[i+j]!==expected[i+j]){changed=true;++channels;maximum=Math.max(maximum,Math.abs(got[i+j]-expected[i+j]))}if(changed)++pixels
        }
        require(colored>20&&referenceErrors===0,'Analytic footprint reference invalid: '+c.name+'/'+rho)
        const row={profile:profile.name,filter:profile.filter,rho,configuration:c.name,newMip,oldMip,coloredPixels:colored,referenceColorErrors:referenceErrors,differentPixels:pixels,differentChannels:channels,maximumChannelDelta:maximum,referenceSha256:await sha(expected),actualSha256:await sha(got)}
        result.cases.push(row)
      }
    }
    }
    result.passed=result.cases.every(c=>c.differentPixels===0&&c.referenceSha256===c.actualSha256)
    return result
  } finally {
    for(let i=0;i<gl.getParameter(gl.MAX_VERTEX_ATTRIBS);++i)gl.disableVertexAttribArray(i)
    for(const item of renderer&&renderer.surfacePrograms||[])for(const p of [item.program,item.overlayProgram])if(p)programs.add(p)
    buffers.forEach(b=>gl.deleteBuffer(b));textures.forEach(t=>gl.deleteTexture(t));programs.forEach(p=>gl.deleteProgram(p));shaders.forEach(s=>gl.deleteShader(s))
    const lose=gl.getExtension('WEBGL_lose_context')
    let contextReleased=false
    if(lose)contextReleased=await new Promise(resolve=>{
      const done=()=>{clearTimeout(timer);canvas.removeEventListener('webglcontextlost',done);resolve(gl.isContextLost())}
      const timer=setTimeout(done,1000)
      canvas.addEventListener('webglcontextlost',done,{once:true});lose.loseContext()
      if(gl.isContextLost())done()
    })
    result.cleanup={buffersDeleted:buffers.size,texturesDeleted:textures.size,programsDeleted:programs.size,contextReleased}
    if(!contextReleased)result.passed=false
  }
}
