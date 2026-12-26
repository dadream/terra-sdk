// Real GL pixel gate for the Phase 1 candidate; no service or network requests.
void (async function () {
  const report = {schema: 'terra.lightweight-surface.v1', status: 'running', cases: [], cleanup: false}
  const assert = (value, message) => { if (!value) throw Error(message) }
  const api = window.TerraWebSdk.lightweightSurface
  const identity = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1])
  const contexts = []
  async function checkFirstSlice(gl, type) {
    const hal = new window.TerraWebSdk.renderHAL.WebGLRenderHAL(gl, {nowMs: () => performance.now()})
    const buffer = (data, target = 'vertex') => ({kind:'buffer', target, data, bytes:data.byteLength})
    const batch = hal.uploadBatch([
      buffer(new Float32Array([-1,-1,0, 3,-1,0, -1,3,0])),
      buffer(new Float32Array(6).fill(.5)),
      buffer(new Uint16Array([0,1,2]), 'index'),
      {kind:'texture', width:2, height:2, bytes:16,
        pixels:new Uint8Array([255,0,0,255, 0,255,0,255, 0,0,255,255, 255,255,255,255])},
      buffer(new Float32Array([-4,-4,-2, 4,-4,-6, 0,4,-4])),
      buffer(new Float32Array([-20000,-20000,0, 20000,-20000,0, 0,20000,0]))
    ])
    hal.finishPending('pressure')
    await batch.completion
    const [positions, uv, indices, texture] = batch.handles
    const slice = {indices, texture, offset:0, count:3, rect:[.5,.5,.5,.5], mix:1}
    const draw = {positions, uv, origin:[0,0,0], vertexCount:3, subtiles:[slice]}
    const sample = expected => {
      assert(hal.drawBatch({projection:identity, draws:[draw]}), type + ' first slice submission failed')
      const color = new Uint8Array(4)
      gl.readPixels(64,64,1,1,gl.RGBA,gl.UNSIGNED_BYTE,color)
      assert(color.every((v,i) => Math.abs(v - expected[i]) <= 1),
        type + ' first slice got ' + color + ' expected ' + expected)
      return [...color]
    }
    try {
      assert(batch.accepted, type + ' test texture upload failed')
      hal.setViewport(128,128)
      const first = sample([255,255,255,255])
      // The plane d=4+x/2 intersects the ray x=d/4 at d=32/7.
      // Draw it before a farther surface to prove depth, not draw order.
      const near=.1, far=100, projection=new Float32Array([1,0,0,0,0,1,0,0,0,0,-(far+near)/(far-near),-1,0,0,-2*far*near/(far-near),0])
      const frame={budget:{physicalWidth:128,physicalHeight:128}, projection, cull:'none'}
      const foreground={positions:batch.handles[4],indices,count:3,origin:[0,0,0]}
      const background={...foreground,origin:[0,0,-2]}
      for (const logDepth of [0,1/Math.log2(1+far)]) {
        const depth=hal.pickGroundDepth({...frame,logDepth},[foreground,background],.25,0)
        assert(Math.abs(depth-32/7)<.001,type+' wrong nearest slope depth '+depth)
      }
      assert(hal.pickGroundDepth(frame,[foreground],.98,.98)===null,type+' sky pick')
      // Two fragments at 44 and 44.1 km share the same 16-bit perspective
      // depth code for this real oblique camera. Exercise both draw orders.
      const n=44, f=1357378.085, distant={...frame,snapshot:{farPlane:f},projection:
        new Float32Array([1,0,0,0,0,1,0,0,0,0,-(f+n)/(f-n),-1,0,0,-2*f*n/(f-n),0])}
      const layers=[44000,44100].map(d=>({positions:batch.handles[5],indices,count:3,origin:[0,0,-d]}))
      const state=()=>[gl.FRAMEBUFFER_BINDING,gl.RENDERBUFFER_BINDING,gl.TEXTURE_BINDING_2D,gl.CURRENT_PROGRAM,
        gl.ARRAY_BUFFER_BINDING,gl.ELEMENT_ARRAY_BUFFER_BINDING,gl.CULL_FACE_MODE,gl.FRONT_FACE,gl.DEPTH_FUNC,
        gl.DEPTH_WRITEMASK,gl.COLOR_WRITEMASK,gl.COLOR_CLEAR_VALUE,gl.VIEWPORT,
        ...(type==='webgl2'?[gl.READ_FRAMEBUFFER_BINDING,gl.VERTEX_ARRAY_BINDING,
          gl.PIXEL_PACK_BUFFER_BINDING,gl.PIXEL_UNPACK_BUFFER_BINDING]:[])]
        .flatMap(p=>{const v=gl.getParameter(p);return Array.isArray(v)||ArrayBuffer.isView(v)?[...v]:[v]})
        .concat([gl.BLEND,gl.DITHER,gl.CULL_FACE,gl.DEPTH_TEST,gl.SCISSOR_TEST,gl.STENCIL_TEST].map(p=>gl.isEnabled(p)))
      gl.viewport(8,7,105,106);gl.enable(gl.SCISSOR_TEST);gl.enable(gl.BLEND)
      gl.colorMask(false,true,false,true);gl.depthMask(false)
      const before=state()
      const verifyState=()=>assert(state().every((v,i)=>v===before[i]),type+' pick modified GL state')
      try {
        for (const order of [layers,[...layers].reverse()]) {
          const depth=hal.pickGroundDepth(distant,order,0,0)
          assert(Math.abs(depth-44000)<.1,type+' distant foreground lost '+depth)
          verifyState()
        }
        if(type==='webgl'){
          // Simulate a WebGL 1 device without VAOs or a complete packed
          // framebuffer. Use real GL storage and drawing for the fallback.
          const formats=[]
          let denyAll=false
          const proxy=new Proxy(gl,{get(g,k){
            if(k==='getExtension')return name=>name==='OES_vertex_array_object'?null:g.getExtension(name)
            if(k==='renderbufferStorage')return (...args)=>{formats.push(args[1]);g.renderbufferStorage(...args)}
            if(k==='checkFramebufferStatus')return target=>denyAll||formats[formats.length-1]===g.DEPTH_STENCIL?
              g.FRAMEBUFFER_INCOMPLETE_ATTACHMENT:g.checkFramebufferStatus(target)
            const value=g[k];return typeof value==='function'?value.bind(g):value
          }})
          const fallback=Object.create(hal);fallback.gl=proxy
          const depth=hal.fragmentDepth?fallback.pickGroundDepth(distant,layers,0,0):
            fallback.pickGroundDepth(frame,[foreground,background],.25,0)
          assert(Math.abs(depth-(hal.fragmentDepth?44000:32/7))<.1,'WebGL 1 depth fallback failed '+depth)
          assert(formats[0]===gl.DEPTH_STENCIL&&formats[1]===gl.DEPTH_COMPONENT16,'WebGL 1 fallback format')
          verifyState()
          denyAll=true
          assert(fallback.pickGroundDepth(frame,[foreground],0,0)===null,'Incomplete pick framebuffer returned a hit')
          verifyState()
        }
      } finally {
        gl.viewport(0,0,128,128);gl.disable(gl.SCISSOR_TEST);gl.disable(gl.BLEND)
        gl.colorMask(true,true,true,true);gl.depthMask(true)
      }
      assert(gl.getError()===gl.NO_ERROR,type+' pick pass GL error')
      report.cases.push({type,kind:'pick-occluded-slope',distantMeters:44000,stateRestored:true,packedFallback:type==='webgl'})
      Object.assign(slice, {rect:[.5,.5,0,.5], previousTexture:texture, previousRect:[.5,.5,.5,0], mix:.5})
      const blend = sample([0,128,128,255])
      report.cases.push({type,kind:'first-subtile-transform',first,blend})
    } finally {
      const retirement = hal.retire(batch.handles)
      hal.finishPending('destroy')
      await retirement
      hal.destroy()
    }
  }
  try {
    await new Promise(requestAnimationFrame)
    for (const type of ['webgl', 'webgl2']) {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128
      document.body.appendChild(canvas)
      const gl = canvas.getContext(type, {alpha: false, antialias: true, depth: true, preserveDrawingBuffer: true})
      assert(gl, type + ' unavailable'); contexts.push(gl)
      canvas.addEventListener('webglcontextlost', e => { report.lost = {type, reason:e.statusMessage} })
      assert(gl.getContextAttributes().antialias, type + ' MSAA unavailable')
      const buffers = [], textures = [], programs = [], shaders = []
      let candidate, logarithmic
      try {
        candidate = api.createSurfaceProgram(gl)
        logarithmic = api.createSurfaceProgram(gl, {logDepth: true})
        const debug = gl.getExtension('WEBGL_debug_renderer_info')
        const renderer = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
        const webgl2 = type === 'webgl2'
        const header = webgl2 ? '#version 300 es\n' : ''
        const vertex = `${header}precision highp float;
${webgl2 ? 'in' : 'attribute'} vec3 p;
${webgl2 ? 'in' : 'attribute'} vec2 uv;
${webgl2 ? 'centroid out' : 'varying'} highp vec2 v;
${webgl2 ? 'out' : 'varying'} highp vec2 footprint;
uniform mat4 matrix;
void main(){gl_Position=matrix*vec4(p,1.0);v=uv;footprint=uv;}`
        const fragment = `${header}precision highp float;
${webgl2 ? 'centroid in' : 'varying'} highp vec2 v;
${webgl2 ? 'in' : 'varying'} highp vec2 footprint;
${webgl2 ? 'out vec4 pixel;' : ''}
uniform sampler2D image, previous;
uniform vec4 rect;
uniform float fade;
void main(){
vec2 uv=v*rect.xy+rect.zw;
${webgl2 ? 'vec2 dx=dFdx(footprint)*rect.xy,dy=dFdy(footprint)*rect.xy;' : ''}
${webgl2 ? 'pixel' : 'gl_FragColor'}=mix(
${webgl2 ? 'textureGrad(previous,uv,dx,dy),textureGrad(image,uv,dx,dy)' : 'texture2D(previous,uv),texture2D(image,uv)'},fade);}`
        const reference = gl.createProgram(); programs.push(reference)
        for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
          const shader = gl.createShader(kind); shaders.push(shader)
          gl.shaderSource(shader, source); gl.compileShader(shader)
          assert(gl.getShaderParameter(shader, gl.COMPILE_STATUS), gl.getShaderInfoLog(shader))
          gl.attachShader(reference, shader)
        }
        gl.linkProgram(reference); assert(gl.getProgramParameter(reference, gl.LINK_STATUS), gl.getProgramInfoLog(reference))
        const ref = {position: gl.getAttribLocation(reference, 'p'), uv: gl.getAttribLocation(reference, 'uv')}
        const uniform = name => gl.getUniformLocation(reference, name)
        const buffer = () => { const value = gl.createBuffer(); buffers.push(value); return value }
        const positions = buffer(), coordinates = buffer()
        const texture = (size, pixels, nearest = false, mipmap = false) => {
          const value = gl.createTexture(); textures.push(value); gl.bindTexture(gl.TEXTURE_2D, value)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmap ? gl.LINEAR_MIPMAP_LINEAR : nearest ? gl.NEAREST : gl.LINEAR)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, nearest ? gl.NEAREST : gl.LINEAR)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixels))
          if (mipmap) gl.generateMipmap(gl.TEXTURE_2D)
          return value
        }
        const pattern = []
        for (let y = 0; y < 256; ++y) for (let x = 0; x < 256; ++x)
          pattern.push((x & 1) ? 255 : 8, (y & 1) ? 240 : 20, (x + 3*y) % 256, 255)
        const image = texture(256, pattern), mipImage = webgl2 ? texture(256, pattern, false, true) : image
        const colors = [[240,20,40,255], [10,220,40,255], [10,40,240,255], [240,210,20,255]]
        const children = colors.map(color => texture(1, color)), atlas = texture(2, colors.flat(), true)
        const oldColors = [[25,35,45,255], [65,75,85,255], [105,115,125,255], [145,155,165,255]]
        const oldChildren = oldColors.map(color => texture(1, color)), oldAtlas = texture(2, oldColors.flat(), true)
        gl.viewport(0, 0, 128, 128); gl.disable(gl.DITHER); gl.disable(gl.BLEND)
        gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.clearColor(.04, .06, .08, 1)
        const upload = (geometry, uv) => {
          gl.bindBuffer(gl.ARRAY_BUFFER, positions); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(geometry), gl.STATIC_DRAW)
          gl.bindBuffer(gl.ARRAY_BUFFER, coordinates); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW)
        }
        const attributes = (value, geometry) => {
          gl.bindBuffer(gl.ARRAY_BUFFER, geometry ? geometry.positions : positions); gl.enableVertexAttribArray(value.position); gl.vertexAttribPointer(value.position, 3, gl.FLOAT, false, 0, 0)
          gl.bindBuffer(gl.ARRAY_BUFFER, geometry ? geometry.coordinates : coordinates); gl.enableVertexAttribArray(value.uv); gl.vertexAttribPointer(value.uv, 2, gl.FLOAT, false, 0, 0)
        }
        const read = () => { const pixels = new Uint8Array(128*128*4); gl.readPixels(0,0,128,128,gl.RGBA,gl.UNSIGNED_BYTE,pixels); return pixels }
        const bind = (unit, value) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, value) }
        function drawCandidate(bindings, images, old, fade, matrix = identity, program = candidate, clear = true, geometry = null) {
          const u = program.uniforms
          if (clear) gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
          gl.useProgram(program.program); attributes(program.attributes, geometry)
          gl.uniformMatrix4fv(u.projection, false, matrix); gl.uniform3f(u.origin,0,0,0)
          gl.uniform4fv(u['rect[0]'], new Float32Array(bindings.flat()))
          gl.uniform4fv(u['old_rect[0]'], new Float32Array(bindings.flat()))
          gl.uniform1f(u.mix, fade)
          if (u.log_depth) gl.uniform1f(u.log_depth, 1/Math.log2(1+2000000))
          for (let i = 0; i < 4; ++i) {
            bind(i, images[i]); gl.uniform1i(u['texture'+i], i)
            bind(i+4, old[i]); gl.uniform1i(u['old'+i], i+4)
          }
          gl.drawArrays(gl.TRIANGLES, 0, vertexCount)
          return read()
        }
        function drawReference(rect, image, previous, fade, matrix) {
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.useProgram(reference); attributes(ref)
          gl.uniformMatrix4fv(uniform('matrix'), false, matrix)
          gl.uniform4fv(uniform('rect'), new Float32Array(rect)); gl.uniform1f(uniform('fade'), fade)
          bind(0, image); gl.uniform1i(uniform('image'), 0); bind(1, previous); gl.uniform1i(uniform('previous'), 1)
          gl.drawArrays(gl.TRIANGLES,0,vertexCount); return read()
        }
        let vertexCount = 0
        const quad = [-.93,-.91,0, .95,-.91,0, -.93,.94,0, -.93,.94,0, .95,-.91,0, .95,.94,0]
        const uv = [0,0,1,0,0,1,0,1,1,0,1,1]
        const geometries = [
          {name: 'quad', positions: quad, uv},
          {name: 'thin', positions: [-.98,-.03,0,.98,.02,0,-.96,.035,0], uv: [0,0,1,0,0,1]},
          {name: 'explicit-uv', positions: quad, uv: [.13,.07,.87,.19,.06,.83,.06,.83,.87,.19,.92,.91]}
        ]
        for (const geometry of geometries) {
          await new Promise(requestAnimationFrame)
          upload(geometry.positions, geometry.uv); vertexCount = geometry.positions.length / 3
          for (const delta of [0,1,8,9,20,28]) {
            const extent = 2**delta, column = Math.floor(extent*.37), row = Math.floor(extent*.73)
            const anchor = {level:delta, column, row}, ancestor = {level:0,column:0,row:0}
            const bindings = api.childBindings(anchor, Array(4).fill(ancestor))
            const rect = [1/extent,1/extent,column/extent,row/extent]
            for (const minified of webgl2 ? [false,true] : [false]) {
              const source = minified ? mipImage : image
              const expected = drawReference(rect,source,source,1,identity)
              const actual = drawCandidate(bindings,Array(4).fill(source),Array(4).fill(source),1)
              let different = 0, maximum = 0
              for (let i = 0; i < actual.length; ++i) {
                const error = Math.abs(actual[i] - expected[i]); maximum = Math.max(maximum,error)
                if (error > 2) ++different
              }
              assert(different === 0, `${type} ${geometry.name} ancestor ${delta} mip=${minified}: ${different} channels differ, max ${maximum}`)
              report.cases.push({type,renderer,geometry:geometry.name,delta,minified,maximumError:maximum})
            }
          }
          const bindings = Array.from({length:4}, () => [1,1,0,0])
          for (const fade of [0,.5,1]) {
            const expected = drawReference([1,1,0,0],atlas,oldAtlas,fade,identity)
            const actual = drawCandidate(bindings,children,oldChildren,fade)
            assert(actual.every((value,i) => Math.abs(value - expected[i]) <= 2), `${type} ${geometry.name} child/crossfade pixels differ`)
            report.cases.push({type,geometry:geometry.name,kind:'children',fade})
          }
        }
        const near=.1, far=2000000
        const projection = new Float32Array([1,0,0,0,0,1,0,0,0,0,-(far+near)/(far-near),-1,0,0,-2*far*near/(far-near),0])
        const bindings = Array.from({length:4}, () => [1,1,0,0])
        const depthQuad = distance => quad.map((value,index) => index%3===2 ? -distance : value*distance)
        vertexCount=6; upload(depthQuad(1000000),uv)
        drawCandidate(bindings,Array(4).fill(children[0]),children,1,projection,logarithmic)
        upload(depthQuad(1000004),uv)
        const depthPixels=drawCandidate(bindings,Array(4).fill(children[1]),children,1,projection,logarithmic,false)
        assert(depthPixels[(64*128+64)*4] > 200 && depthPixels[(64*128+64)*4+1] < 50, type+' lost distant logarithmic depth ordering')
        report.cases.push({type,kind:'log-depth',near:.1,far:2000000,separation:4})
        // Real VBO upload/publication gate. Two 120-byte meshes are replaced by
        // two different 120-byte meshes in a 360-byte pool via a 120-byte bridge.
        // Shared UV sampling textures/programs are outside this geometry pool.
        const resources = new Map(), topology = new Map()
        let allowPublish = true
        const cut = (id, cells) => {
          const value = {id,cells,resources:cells.map((cell,index) => ({key:id+index,bytes:120}))}
          value.resources.forEach((resource,index)=>topology.set(resource.key,{bounds:cells[index],color:(id==='old'?index:id==='bridge'?2:index+1)}))
          return value
        }
        const oldCut=cut('old',[[0,.5],[.5,1]]), bridgeCut=cut('bridge',[[0,1]]), newCut=cut('new',[[0,.5],[.5,1]])
        const pool=new window.TerraWebSdk.closedCutPool.ClosedCutPool({maximumBytes:360,
          validateCut(value) {return value.cells[0][0]===0 && value.cells[value.cells.length-1][1]===1 &&
            value.cells.every((cell,i)=>cell[0]<cell[1] && (!i || cell[0]===value.cells[i-1][1]))},
          publish(next) {
            if(!allowPublish)return false
            for(const [i,resource] of next.resources.entries()) {
              const texture=children[topology.get(resource.key).color]
              drawCandidate(bindings,Array(4).fill(texture),children,1,identity,candidate,i===0,resources.get(resource.key))
            }
            return true
          }})
        function uploadResource(ticket) {
          pool.start(ticket)
          const descriptor=topology.get(ticket.key), [left,right]=descriptor.bounds
          const data=new Float32Array(quad.map((value,index)=>index%3===0 ?
            -.93+(left+(value+.93)/1.88*(right-left))*1.88:value))
          const geometry={positions:buffer(),coordinates:buffer()}
          gl.bindBuffer(gl.ARRAY_BUFFER,geometry.positions);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW)
          gl.bindBuffer(gl.ARRAY_BUFFER,geometry.coordinates);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(uv),gl.STATIC_DRAW)
          assert(data.byteLength+uv.length*4===ticket.bytes,'Geometry quote differs from actual VBO allocation')
          resources.set(ticket.key,geometry);pool.complete(ticket)
        }
        async function retireGeometry() {
          if(webgl2) {
            assert(!gl.isContextLost(), 'Context lost before retirement')
            const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);assert(fence,'Missing fence');gl.flush()
            try {
              const deadline=performance.now()+2000
              for(;;) {
                await new Promise(requestAnimationFrame)
                const result=gl.clientWaitSync(fence,0,0)
                if(result===gl.CONDITION_SATISFIED || result===gl.ALREADY_SIGNALED)break
                if (result===gl.WAIT_FAILED) throw Error('GPU retirement fence failed, GL error ' + gl.getError())
                assert(performance.now()<deadline,'GPU retirement fence exceeded 2 s')
              }
            } finally {gl.deleteSync(fence)}
          } else gl.finish() // Functional oracle only; not a production timing path.
          for(const ticket of pool.retiring()) {
            const geometry=resources.get(ticket.key)
            gl.deleteBuffer(geometry.positions);gl.deleteBuffer(geometry.coordinates)
            resources.delete(ticket.key);pool.release(ticket)
          }
        }
        function equalPixels(left,right,message) {assert(left.every((value,index)=>value===right[index]),message)}
        try {
          pool.begin(oldCut);pool.pending().forEach(uploadResource);assert(pool.publish(),'Initial cut unavailable')
          const original=read()
          assert(pool.begin(newCut).status==='needs-bridge','Oversized whole replacement admitted')
          pool.begin(newCut,bridgeCut);pool.pending().forEach(uploadResource)
          allowPublish=false;assert(!pool.publish(),'Failed submission published')
          equalPixels(original,read(),'Failed submission changed displayed pixels')
          allowPublish=true;assert(pool.publish(),'Bridge publication failed')
          const bridgePixels=read()
          assert(bridgePixels.some((value,index)=>value!==original[index]),'Bridge did not change pixels')
          assert(pool.progress().status==='retirement-pending' && pool.bytes()===360,'Premature GPU credit refund')
          await retireGeometry();assert(pool.bytes()===120,'Retirement receipt did not refund old geometry')
          pool.progress()
          const targetTickets=pool.pending();uploadResource(targetTickets[0])
          assert(!pool.publish(),'Partial target replaced bridge')
          equalPixels(bridgePixels,read(),'Partial target left a transient hole')
          uploadResource(targetTickets[1]);assert(pool.publish(),'Complete target publication failed')
          const targetPixels=read()
          assert(targetPixels[(64*128+32)*4+1]>200 && targetPixels[(64*128+96)*4+2]>200,'Target regions were not published together')
          report.cases.push({type,kind:'closed-cut-gpu-handoff',oldBytes:240,newBytes:240,budgetBytes:360,
            bridgeBytes:120,retirement:webgl2?'real-fence':'test-only-finish'})
        } catch (error) {
          report.handoffError = error.message
          throw error
        } finally {
          pool.destroy()
          if (!gl.isContextLost()) await retireGeometry()
          assert(pool.drained,'Geometry pool did not drain')
        }
        await checkFirstSlice(gl, type)
        assert(gl.getError()===gl.NO_ERROR,type+' GL error')
      } finally {
        if (candidate) candidate.destroy()
        if (logarithmic) logarithmic.destroy()
        shaders.forEach(value=>gl.deleteShader(value));programs.forEach(value=>gl.deleteProgram(value))
        buffers.forEach(value=>gl.deleteBuffer(value));textures.forEach(value=>gl.deleteTexture(value))
      }
    }
    report.status='passed'
  } catch (error) { report.status='failed';report.error=error.stack||String(error) }
  finally {
    contexts.forEach(gl=>{const extension=gl.getExtension('WEBGL_lose_context');if(extension)extension.loseContext();gl.canvas.remove()})
    report.cleanup=true
    document.getElementById('report').textContent=JSON.stringify(report)
    document.documentElement.dataset.terraStatus=report.status
  }
})()
