'use strict'

// Untimed replay of the feedback decision with the SDK's actual sampling
// shader. Repaint the same depth-tested geometry with and without the extra
// child level. Compare every covered pixel and the individual atlas texels.
window.verifyFeedbackSurface = async function({gl,f,bind,visible,raw}) {
  const textures=new Map(), atlases=new Map(), limited=new Set(), choices=new Map()
  const size=f.tileSize, roots=f.roots.map(key=>key.split('/').map(Number))
  let upper=0
  function key(level,row,col) {return [level,col,row].join('-')}
  for(const [id,metric] of visible) {
    const draw=f.draws[Math.floor(id/4)],q=id%4
    const level=Math.max(0,Math.min(draw.level,draw.level+Math.ceil(Math.log2(metric.maxPixelError/f.target))))
    const scale=2**(level-draw.level),[row,col]=draw.anchors[q]
    const [sx,sy,ox,oy]=draw.rects[q]
    const name=key(level,Math.floor(row*scale),Math.floor(col*scale))
    const composite=metric.aboveTarget>0
    if(composite)limited.add(id)
    upper=Math.max(upper,metric.maxPixelError/scale/(composite?2:1))
    choices.set(id,{name,composite,rect:[sx*scale,sy*scale,(col*scale)%1+ox*scale,(row*scale)%1+oy*scale]})
    textures.set(name,null)
  }
  for(const [z,row,col] of roots)textures.set(key(z,row,col),null)
  function texture() {
    const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t)
    for(const [parameter,value] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],
      [gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,parameter,value)
    return t
  }
  async function decode(name) {
    const response=await fetch(name+'.jpg')
    if(!response.ok)throw Error('Missing frozen image '+name)
    const image=await createImageBitmap(await response.blob(),{imageOrientation:'from-image',premultiplyAlpha:'none',colorSpaceConversion:'none'})
    if(image.width!==size || image.height!==size){image.close();throw Error('Unexpected source image dimensions')}
    return image
  }
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false)
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE)
  for(const name of textures.keys()) {
    const image=await decode(name)
    try {
      textures.set(name,texture());gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image)
      gl.generateMipmap(gl.TEXTURE_2D)
    } finally {image.close()}
  }
  let checkedTexels=0
  const fb=gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER,fb)
  function readTexture(t,x,y) {
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0)
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw Error('Incomplete atlas verification target')
    const bytes=new Uint8Array(size*size*4)
    gl.readPixels(x,y,size,size,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
    return bytes
  }
  for(const id of limited) {
    const {name}=choices.get(id)
    if(atlases.has(name))continue
    const [level,col,row]=name.split('-').map(Number)
    if(level>=f.maximumLevel)throw Error('Anchor reached the imagery source ceiling at '+name)
    const atlas=texture()
    gl.texStorage2D(gl.TEXTURE_2D,Math.log2(2*size)+1,gl.RGBA8,2*size,2*size)
    for(let q=0;q<4;++q) {
      const x=q%2,y=q>>1,image=await decode(key(level+1,row*2+y,col*2+x))
      try {
        gl.bindTexture(gl.TEXTURE_2D,atlas)
        gl.texSubImage2D(gl.TEXTURE_2D,0,x*size,y*size,gl.RGBA,gl.UNSIGNED_BYTE,image)
        const child=texture()
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image)
        const expected=readTexture(child,0,0),actual=readTexture(atlas,x*size,y*size)
        if(!actual.every((v,i)=>v===expected[i]))throw Error('Atlas texels differ from source tile '+q)
        checkedTexels+=size*size
        gl.deleteTexture(child)
      } finally {image.close()}
    }
    gl.bindTexture(gl.TEXTURE_2D,atlas);gl.generateMipmap(gl.TEXTURE_2D);atlases.set(name,atlas)
  }
  gl.deleteFramebuffer(fb)
  gl.bindFramebuffer(gl.FRAMEBUFFER,null)
  const shader=window.TerraWebSdk.surface.createSurfaceProgram(gl,{logDepth:f.depthFactor>0,quadrantAttribute:true})
  const u=shader.uniforms,a=shader.attributes
  gl.useProgram(shader.program)
  gl.uniformMatrix4fv(u.projection,false,f.projection)
  gl.uniform1f(u.log_depth,f.depthFactor);gl.uniform1f(u.mix,1)
  for(let q=0;q<4;++q) { gl.uniform1i(u['texture'+q],q);gl.uniform1i(u['old'+q],q) }
  const root=key(...roots[0])
  function render(useChildren) {
    gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
    for(const [index,d] of f.draws.entries()) {
      const rects=[]
      for(let q=0;q<4;++q) {
        const tile=choices.get(index*4+q)
        gl.activeTexture(gl.TEXTURE0+q)
        gl.bindTexture(gl.TEXTURE_2D,tile && useChildren && tile.composite ? atlases.get(tile.name) : textures.get(tile?tile.name:root))
        rects.push(...(tile?tile.rect:[1,1,0,0]))
      }
      gl.uniform4fv(u['rect[0]'],rects);gl.uniform3fv(u.origin,d.origin)
      for(const [attr,buffer,count,type,stride] of [[a.position,d.position,3,gl.FLOAT,16],[a.uv,d.uv,2,gl.FLOAT,0],[a.cell,d.cell,2,gl.UNSIGNED_BYTE,0]]) {
        bind(gl.ARRAY_BUFFER,buffer);gl.enableVertexAttribArray(attr);gl.vertexAttribPointer(attr,count,type,false,stride,0)
      }
      bind(gl.ELEMENT_ARRAY_BUFFER,d.indices);gl.drawElements(gl.TRIANGLES,f.entries[d.indices].bytes/2,gl.UNSIGNED_SHORT,0)
    }
    const color=new Uint8Array(f.width*f.height*4)
    gl.readPixels(0,0,f.width,f.height,gl.RGBA,gl.UNSIGNED_BYTE,color)
    return color
  }
  const parent=render(false),refined=render(true)
  let uncovered=0,changedInside=0,changedOutside=0
  for(let i=0;i<raw.length;i+=4) {
    if((raw[i]>0)!==(refined[i+3]===255))++uncovered
    if(parent[i]!==refined[i] || parent[i+1]!==refined[i+1] || parent[i+2]!==refined[i+2]) {
      if(limited.has(raw[i]-1))++changedInside
      else ++changedOutside
    }
  }
  const witnesses=[...limited].map(id=>{
    const pixel=visible.get(id).maxPixel,at=((f.height-1-pixel[1])*f.width+pixel[0])*4
    return {pixel,parent:[...parent.slice(at,at+3)],refined:[...refined.slice(at,at+3)]}
  })
  if(gl.getError()!==gl.NO_ERROR)throw Error('SDK surface shader or texture upload failed')
  shader.destroy()
  return {passed:!uncovered&&!changedOutside&&(!limited.size||changedInside>0)&&upper<=f.target,
    imageInventorySha256:f.imageInventorySha256,tiles:textures.size,atlases:atlases.size,checkedTexels,upper,uncovered,changedInside,changedOutside,witnesses}
}
