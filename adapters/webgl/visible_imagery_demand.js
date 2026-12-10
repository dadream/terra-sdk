'use strict'

const {reuseDemand, rememberDemand} = require('./resident_imagery_demand')

const {cohereImagery} = require('../../sdk/js/terrain/coherent_imagery')
const {rgbaBytes} = require('../../sdk/js/imagery/texture_bytes')
const {imageLimits} = require('../../sdk/js/imagery/image_decode_budget')
const {abortError} = require('../../sdk/js/transport/hal_response')

const vert = `#version 300 es
layout(location=0) in vec3 pos;
layout(location=1) in vec2 uv;
layout(location=2) in vec2 cell;
uniform mat4 projection;
uniform vec3 origin;
out vec2 coord;
out float eye;
flat out int quadrant;
void main() {
  gl_Position = projection * vec4(pos + origin, 1.);
  eye = gl_Position.w;
  coord = uv;
  quadrant = int(cell.x) + 2 * int(cell.y);
}`
const frag = `#version 300 es
precision highp float;
precision highp int;
in vec2 coord;
in float eye;
flat in int quadrant;
uniform float texels, depthFactor;
uniform uint first;
out uvec4 pixel;
void main() {
  float r=gl_FragCoord.w;
  vec2 dx=(dFdx(coord*r)-coord*dFdx(r))/r, dy=(dFdy(coord*r)-coord*dFdy(r))/r;
  float a=dot(dx,dx), b=dot(dy,dy), c=dot(dx,dy);
  float error=sqrt(.5*(a+b+length(vec2(a-b,2.*c))))/(abs(dx.x*dy.y-dx.y*dy.x)*texels);
  uint tag=first+uint(quadrant), h=packHalf2x16(vec2(error,0.))&65535u;
  if(unpackHalf2x16(h).x<error)++h;
  pixel=uvec4(tag&255u,tag>>8u,h&255u,h>>8u);
  gl_FragDepth=depthFactor>0.?clamp(log2(1.+eye)*depthFactor,0.,1.):gl_FragCoord.z;
}`

function halfValue(code) {
  const exponent = code >> 10, fraction = code & 1023
  return exponent ? (1 + fraction / 1024) * 2 ** (exponent - 15) : fraction * 2 ** -24
}

function childWorkspace(scene) {
  const size=scene.adapter.source.tile_size,maximumBytes=scene.maximumTileBytes,pool=scene.pipeline
  const limits=imageLimits({maximumBytes,maximumDimension:size,maximumPixels:size*size,expectedWidth:size,expectedHeight:size})
  return 2*maximumBytes+pool.checkedQuote(pool.imageDecoder.maximumQuote(limits)).workBytes
}
function composeImagery(scene, key, tile) {
  const pool=scene.pipeline,size=scene.adapter.source.tile_size,width=2*size,children=[]
  for(let y=0;y<2;++y)for(let x=0;x<2;++x) {
    const child={level:tile.level+1,row:2*tile.row+y,column:2*tile.column+x}
    children.push(scene.texture(child,'imagery/'+scene.imageryVersion+'/'+[child.level,child.row,child.column].join('/')).imageRequest)
  }
  // At least one child must always be able to acquire its response/decode
  // workspace while the atlas canvas and upload workspace are still owned; each
  // resolved child draws and releases immediately so parallel fetches cannot deadlock.
  const nestedImageBytes=childWorkspace(scene)
  return {key,kind:'texture',imageSource:scene.images,width,height:width,
    bytes:rgbaBytes(width,width,scene.mipmaps),mipmaps:scene.mipmaps,nestedImageBytes,
    prepare() {
      let cancelled=false
      const handles=[],tasks=[]
      const cancelHandles=()=>{
        cancelled=true
        for(let i=0;i<handles.length;++i) {
          const handle=handles[i]
          if(handle){handles[i]=null;handle.cancel()}
        }
      }
      const promise=(async()=>{
        let canvas=new OffscreenCanvas(width,width)
        const release=()=>{if(canvas){canvas.width=canvas.height=0;canvas=null}}
        try {
          const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true})
          if(!ctx)throw Error('Unable to compose imagery children')
          for(let i=0;i<4;++i) {
            if(cancelled)throw abortError()
            const handle=pool.requestImage(children[i],true)
            handles.push(handle)
            tasks.push(handle.promise.then(image=>{
              handles[i]=null
              try {
                if(cancelled)throw abortError()
                ctx.drawImage(image.native,(i%2)*size,(i>>1)*size)
              } finally {image.release()}
            },error=>{
              handles[i]=null
              cancelHandles()
              throw error
            }))
          }
          await Promise.all(tasks)
          if(cancelled)throw abortError()
          return {image:{native:canvas,width,height:width},release}
        } catch(error) {
          for(const task of tasks)task.catch(()=>{})
          cancelHandles()
          release()
          if(error&&error.code==='image_http')error.imageKey=key
          throw error
        }
      })()
      return {promise,cancel:cancelHandles}
    }}
}
composeImagery.available=scene=>{
  const size=2*scene.adapter.source.tile_size
  return scene.pipeline.canReserveInputWorkspace(2*rgbaBytes(size,size,scene.mipmaps)+childWorkspace(scene))
}

async function measureImagery(scene, capture, work, version, {cacheOnly = false, retainedSpec = null,retainedPlan=null} = {}) {
  const pool = scene.pipeline, hal = pool.renderHAL, gl = hal.gl, epoch = hal.epoch
  const plan = retainedSpec ? retainedPlan||pool.flightCut : pool.displayedCut, spec = plan && plan.spec
  const owned=()=>retainedSpec?pool.flightCut===plan||pool.orbitCuts?.includes(plan):pool.displayedCut===plan
  if (!spec || spec.images !== scene.images || scene.previewVersion !== version || hal.lost ||
      !retainedSpec && (spec.revision !== capture.revision || spec.viewVersion !== version)) return null
  const wait = () => new Promise(resolve => setTimeout(resolve, 4))
  const turn = () => typeof scheduler !== 'undefined' ? scheduler.postTask(() => {}, {priority:'background'}) : wait()
  const current = () => {
    work.check()
    if (hal.epoch !== epoch || hal.lost || !owned() || scene.images !== spec.images ||
        scene.navigation.version !== version || scene.previewVersion !== version) throw Object.assign(Error('Stale imagery measurement'), {name:'AbortError'})
  }
  let rows=plan.resolved
  if(retainedSpec) {
    // A warm outward cover still owns its actual GPU buffers. Measure it in
    // the *new* projection only when the arriving terrain uses those exact
    // immutable resources and draw order. No old pose's error is borrowed.
    rows=await work.wait(scene.tasks.runBackground((function*(){
      const byPosition=new Map(),ordered=[]
      for(let i=0;i<spec.draws.length;++i){
        byPosition.set(spec.draws[i].positions,i)
        yield
      }
      // A new native capture may enumerate exactly the same geometry in a
      // different order with new slots. Rasterize in the candidate's order
      // and label pixels with its slots, not those of the retained lease.
      for(const b of retainedSpec.draws){
        current()
        if(!b.visible){yield;continue}
        const i=byPosition.get(b.positions),a=spec.draws[i]
        if(!a||['uv','cell','indices','count','shaded','cellType'].some(k=>a[k]!==b[k])||
          a.origin.some((v,j)=>v!==b.origin[j]))return null
        ordered.push({...plan.resolved[i],slot:b.slot,visible:b.visible})
        yield
      }
      return ordered
    })()))
    if(!rows)return null
  }
  const measurementPlan=retainedSpec?{resolved:rows}:plan
  const {width, height} = scene.view, pixelBytes = width * height * 4
  let slots = 0
  for (const draw of rows) slots = Math.max(slots, draw.slot + 1)
  if (!Number.isSafeInteger(slots) || slots <= 0 || slots * 4 >= 65536) return null
  const gpu = pixelBytes * 3, chunkBytes = Math.min(32768, pixelBytes)
  const outputBytes = slots * 16, cpu = outputBytes + chunkBytes + slots * 8
  const resident = await reuseDemand(scene, measurementPlan, slots, work, current)
  try { current() } catch (error) { if (resident) resident.release(); throw error }
  if (resident) return {...resident, refine: (spec, unavailable) =>
    cohereImagery(scene,spec,resident.errors,unavailable,true)}
  if (cacheOnly) return null
  const denied = key => {
    pool.surfaceMetrics[key] = (pool.surfaceMetrics[key] || 0) + 1
    return null
  }
  if (pool.inputBytes() + cpu > pool.inputCapacity()) return denied('imageryFeedbackInputLimited')
  if (gpu > pool.maximumGpuBytes) return denied('imageryFeedbackGpuLimited')
  // An idle cached texture still owns GPU credit until its retirement fence.
  // Reclaim just the shortfall. The displayed and root plans remain pinned.
  const deadline = performance.now() + 250
  while (pool.gpuBytes + gpu > pool.maximumGpuBytes || hal.validating) {
    current()
    if (pool.failure || performance.now() >= deadline)
      return denied(hal.validating ? 'imageryFeedbackValidationTimeout' : 'imageryFeedbackRetirementTimeout')
    if (hal.validating) {
      await wait()
      continue
    }
    if (!pool.surfacePendingRetirements && !pool.surfaceRetirements?.length) {
      let needed = pool.gpuBytes + gpu - pool.maximumGpuBytes
      if (!pool.idleGpuAssets?.size) return denied('imageryFeedbackNoIdleCredit')
      // Queue only the shortfall, yielding between bounded groups. Waiting
      // for each small retirement fence serializes otherwise independent GPU
      // deletes and can exhaust the readback deadline on a populated cache.
      let count = 0
      for (const entry of pool.idleGpuAssets) {
        current()
        if (pool.gpuBytes + gpu <= pool.maximumGpuBytes) break
        pool.advanceSurface({kind:'surface-evict', entry})
        needed -= entry.descriptor.bytes
        if (needed <= 0) break
        if (++count % pool.maximumUploadBatch === 0) {
          pool.wake()
          await turn()
        }
      }
      pool.wake()
    }
    await wait()
  }
  current()
  if (pool.inputBytes() + cpu > pool.inputCapacity()) return denied('imageryFeedbackInputLimited')
  // getError consumes context-wide errors. No upload may enter between the
  // first feedback command and its final error check, including cancellation.
  hal.validating = true
  pool.gpuBytes += gpu
  pool.gpuFeedbackBytes += gpu
  pool.surfaceWorkBytes += cpu
  pool.observeBytes()
  pool.surfaceMetrics.peakGpuBytes = Math.max(pool.surfaceMetrics.peakGpuBytes, pool.gpuBytes)
  pool.surfaceMetrics.peakSurfaceWorkBytes = Math.max(pool.surfaceMetrics.peakSurfaceWorkBytes, pool.surfaceWorkBytes)
  let framebuffer, color, depth, pack, vao, program, fence, issued = false, retained = false, checked = false
  async function drain() {
    if (!issued || hal.epoch !== epoch || gl.isContextLost()) return
    if (!fence) { fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush() }
    if (!fence) {
      gl.finish()
      issued = false
      throw Error('Unable to fence imagery feedback')
    }
    for (;;) {
      if (hal.epoch !== epoch || gl.isContextLost()) return
      const status = gl.clientWaitSync(fence, 0, 0)
      if (status === gl.WAIT_FAILED) {
        gl.finish()
        issued = false
        throw Error('Imagery feedback fence failed')
      }
      if (status !== gl.TIMEOUT_EXPIRED) { issued = false; return }
      await wait()
    }
  }
  try {
    current()
    framebuffer = gl.createFramebuffer(); color = gl.createRenderbuffer(); depth = gl.createRenderbuffer()
    pack = gl.createBuffer(); vao = gl.createVertexArray(); program = gl.createProgram()
    if (!framebuffer || !color || !depth || !pack || !vao || !program) throw Error('Imagery feedback allocation failed')
    for (const [type, source] of [[gl.VERTEX_SHADER,vert],[gl.FRAGMENT_SHADER,frag]]) {
      const shader = gl.createShader(type)
      if (!shader) throw Error('Imagery feedback shader allocation failed')
      gl.shaderSource(shader,source); gl.compileShader(shader); gl.attachShader(program,shader); gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
    const loc = Object.fromEntries(['projection','origin','texels','depthFactor','first'].map(k=>[k,gl.getUniformLocation(program,k)]))
    gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer)
    for (const [rb,format,target] of [[color,gl.RGBA8UI,gl.COLOR_ATTACHMENT0],[depth,gl.DEPTH_COMPONENT24,gl.DEPTH_ATTACHMENT]]) {
      gl.bindRenderbuffer(gl.RENDERBUFFER,rb); gl.renderbufferStorage(gl.RENDERBUFFER,format,width,height)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER,target,gl.RENDERBUFFER,rb)
    }
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw Error('Incomplete imagery feedback target')
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pack);gl.bufferData(gl.PIXEL_PACK_BUFFER,pixelBytes,gl.STREAM_READ);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null)
    gl.depthMask(true);gl.clearBufferuiv(gl.COLOR,0,new Uint32Array(4));gl.clear(gl.DEPTH_BUFFER_BIT)
    issued=true
    gl.bindVertexArray(vao)
    for (const index of [0,1,2]) gl.enableVertexAttribArray(index)
    gl.useProgram(program);gl.uniformMatrix4fv(loc.projection,false,scene.frame.projection)
    gl.uniform1f(loc.depthFactor,scene.frame.logDepth);gl.uniform1f(loc.texels,2*scene.adapter.source.tile_size)
    const origin=new Float32Array(3),eye=scene.frame.eyeOrigin
    let i=0
    while (i<rows.length) {
      current()
      gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.bindVertexArray(vao);gl.useProgram(program)
      gl.viewport(0,0,width,height);gl.disable(gl.BLEND);gl.enable(gl.CULL_FACE);gl.cullFace(gl.BACK);gl.frontFace(gl.CW)
      gl.enable(gl.DEPTH_TEST);gl.depthMask(true);gl.depthFunc(gl.LEQUAL)
      const start=performance.now()
      do {
        const d=rows[i++]
        if (!d.visible) continue
        for(let axis=0;axis<3;++axis)origin[axis]=d.anchorOrigin[axis]-eye[axis]
        gl.uniform3fv(loc.origin,origin);gl.uniform1ui(loc.first,1+4*d.slot)
        gl.bindBuffer(gl.ARRAY_BUFFER,hal.resource(d.positions,'buffer').native)
        gl.vertexAttribPointer(0,3,gl.FLOAT,false,d.shaded?16:0,0)
        gl.bindBuffer(gl.ARRAY_BUFFER,hal.resource(d.uv,'buffer').native);gl.vertexAttribPointer(1,2,gl.FLOAT,false,0,0)
        gl.bindBuffer(gl.ARRAY_BUFFER,hal.resource(d.cell,'buffer').native);gl.vertexAttribPointer(2,2,gl.UNSIGNED_BYTE,false,0,0)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,hal.resource(d.indices,'buffer').native);gl.drawElements(gl.TRIANGLES,d.count,gl.UNSIGNED_SHORT,0)
      } while (i<rows.length && performance.now()-start<1.25)
      gl.bindVertexArray(null);gl.bindFramebuffer(gl.FRAMEBUFFER,null)
      if(i<rows.length) await turn()
    }
    current()
    gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pack)
    gl.readPixels(0,0,width,height,gl.RGBA_INTEGER,gl.UNSIGNED_BYTE,0)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);gl.bindFramebuffer(gl.FRAMEBUFFER,null)
    await drain(); current()
    const maximum=new Uint16Array(slots*4), chunk=new Uint8Array(chunkBytes)
    let covered=0
    for(let offset=0;offset<pixelBytes;offset+=chunkBytes) {
      current()
      const length=Math.min(pixelBytes-offset,chunkBytes)
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER,pack);gl.getBufferSubData(gl.PIXEL_PACK_BUFFER,offset,chunk,0,length);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null)
      for(let j=0;j<length;j+=4) {
        const tag=chunk[j]+chunk[j+1]*256
        if(!tag) continue
        const value=chunk[j+2]+chunk[j+3]*256
        if(tag>maximum.length || !value || value>=0x7c00)throw Error('Invalid visible imagery sample')
        ++covered
        if(value>maximum[tag-1])maximum[tag-1]=value
      }
      await turn()
    }
    current()
    if(!covered || gl.getError()!==gl.NO_ERROR)throw Error('Failed to measure visible imagery')
    checked = true
    const errors=Float32Array.from(maximum,halfValue)
    await rememberDemand(scene, measurementPlan, slots, errors, work, current)
    current()
    retained=true
    return {errors,refine:(spec,unavailable)=>cohereImagery(scene,spec,errors,unavailable,true),release(){pool.surfaceWorkBytes-=outputBytes;pool.wake()}}
  } catch (error) {
    current()
    if (error.name === 'AbortError') throw error
    // The displayed cut and its conservative selection remain usable when an
    // optional GL feedback attachment, shader or transfer is unavailable.
    pool.surfaceMetrics.imageryFeedbackFailures = (pool.surfaceMetrics.imageryFeedbackFailures || 0) + 1
    return null
  } finally {
    try { await drain() } finally {
      try {
        if(hal.epoch===epoch && !gl.isContextLost()) {
          gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.bindVertexArray(null);gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null)
          if(fence) gl.deleteSync(fence);gl.deleteBuffer(pack);gl.deleteVertexArray(vao);gl.deleteFramebuffer(framebuffer)
          gl.deleteRenderbuffer(color);gl.deleteRenderbuffer(depth);gl.deleteProgram(program)
          if (!checked) for (let i=0; i<8 && gl.getError()!==gl.NO_ERROR; ++i) {}
        }
      } finally {
        hal.validating=false
        pool.gpuBytes-=gpu;pool.gpuFeedbackBytes-=gpu;pool.surfaceWorkBytes-=cpu-(retained?outputBytes:0);pool.wake()
      }
    }
  }
}

module.exports={measureImagery,composeImagery}
