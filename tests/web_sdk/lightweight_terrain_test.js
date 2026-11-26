// Real CBDAM / identical-geometry comparison. This reports preparation, CPU
// submission and GPU query time separately; none is physical presentation.
void (async function () {
  const report = {schema: 'terra.lightweight-terrain.v1', status: 'running', cases: [], cleanup: false}
  const api = window.TerraWebSdk, contexts = []
  const assert = (value, message) => { if (!value) throw Error(message) }
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve))
  const hash = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(value => value.toString(16).padStart(2, '0')).join('')
  const quantiles = samples => {
    const sorted = samples.slice().sort((a,b) => a-b)
    return {count: sorted.length, p50: sorted[Math.ceil(sorted.length*.5)-1],
      p95: sorted[Math.ceil(sorted.length*.95)-1], maximum: sorted[sorted.length-1]}
  }
  try {
    const inputs = await (await fetch('inputs/inputs.json')).json()
    const binary = await (await fetch('inputs/geometry.bin')).arrayBuffer()
    assert(await hash(binary) === inputs.geometrySha256, 'Geometry fingerprint mismatch')
    const arrays = new Map(inputs.buffers.map(row => [row.key,
      row.type === 'Uint16Array' ? new Uint16Array(binary, row.offset, row.bytes/2) :
        new Float32Array(binary, row.offset, row.bytes/4)]))
    const indices = arrays.get(inputs.indices), fine = inputs.cuts[2]
    const resourceList = draws => {
      const keys = new Set()
      draws.forEach(draw => {for(const name of ['positions','uv','cells','indices'])keys.add(draw[name])})
      return [...keys].map(key => ({key, bytes: arrays.get(key).byteLength}))
    }
    const layouts=new Map(),layoutStart=performance.now()
    for(const cut of inputs.cuts){
      cut.draws=cut.draws.map(draw=>{
        const key=draw.uv+'/'+draw.firstIndex+'/'+draw.indexCount
        let layout=layouts.get(key)
        if(!layout){
          const task=api.quadrantMesh.quadrantLayoutSteps(arrays.get(draw.uv),indices,draw.firstIndex,draw.indexCount)
          let step;do{step=task.next()}while(!step.done)
          layout=step.value;layouts.set(key,layout)
          for(const name of ['uv','cells','indices'])arrays.set(name+'/quadrant/'+key,layout[name])
        }
        const positions='positions/quadrant/'+draw.positions+'/'+key
        if(!arrays.has(positions))arrays.set(positions,api.quadrantMesh.remapPositions(layout,arrays.get(draw.positions)))
        return {...draw,originalPositions:draw.positions,originalUv:draw.uv,positions,
          uv:'uv/quadrant/'+key,cells:'cells/quadrant/'+key,indices:'indices/quadrant/'+key,
          quadrantIndexCount:layout.indices.length}
      })
      cut.resources=resourceList(cut.draws)
    }
    report.layout={preparationMs:performance.now()-layoutStart,sharedLayouts:layouts.size,
      splitTriangles:[...layouts.values()].reduce((sum,layout)=>sum+layout.splitTriangles,0)}
    const roots = fine.draws.filter(draw => draw.flags & 1)
    assert(roots.length === 16 && fine.frame.coverageComplete, 'Incomplete native root coverage')
    const bridge = {id: 'root-bridge', draws: roots, resources: resourceList(roots), frame: fine.frame}
    const cuts = [...inputs.cuts, bridge]
    const signatures = new Map(cuts.map(cut => [cut.id, JSON.stringify({draws: cut.draws, resources: cut.resources})]))
    const validCut = cut => signatures.get(cut.id) === JSON.stringify({draws: cut.draws, resources: cut.resources})
    const bytes = (...selected) => [...new Map(selected.flatMap(cut => cut.resources.map(row => [row.key, row.bytes]))).values()]
      .reduce((sum, value) => sum + value, 0)
    report.inputs = {wasmSha256: inputs.wasmSha256, terrainSha256: inputs.terrainSha256,
      geometrySha256: inputs.geometrySha256, viewport: inputs.viewport,
      geometryThreshold: fine.threshold, achievedGeometryError: fine.updateState.achievedLodError,
      geometryDraws: fine.draws.length, geometryBytes: bytes(fine),
      scope: 'Identical captured native geometry and texture bindings; excludes network, LOD and product frame scheduling'}

    for (const mode of [{type:'webgl',antialias:true},{type:'webgl',antialias:false},{type:'webgl2',antialias:true}]) {
      const {type,antialias}=mode
      const canvas = document.createElement('canvas')
      canvas.width = inputs.viewport.width; canvas.height = inputs.viewport.height
      document.body.appendChild(canvas)
      const gl = canvas.getContext(type, {alpha: false, antialias, depth: true, preserveDrawingBuffer: true})
      assert(gl && gl.getContextAttributes().antialias===antialias, type + ' requested antialias mode unavailable')
      contexts.push(gl)
      const webgl2 = type === 'webgl2', ownedBuffers = new Set(), ownedTextures = new Set(), queries = new Set()
      const allBuffers = new Map(), oracleBuffers=new Map(), textures = new Map(), bindings = new Map(), references = []
      let candidate, reference, pool
      const removeBuffer = handle => { gl.deleteBuffer(handle); ownedBuffers.delete(handle) }
      const makeBuffer = (array, target = gl.ARRAY_BUFFER) => {
        const handle = gl.createBuffer(); assert(handle, 'Buffer allocation failed'); ownedBuffers.add(handle)
        gl.bindBuffer(target, handle); gl.bufferData(target, array, gl.STATIC_DRAW); return handle
      }
      try {
        const depth = api.depth.depthEncoding(fine.frame, true)
        const logarithmic = depth.mode === 'logarithmic'
        candidate = api.lightweightSurface.createSurfaceProgram(gl, {logDepth: logarithmic,quadrantAttribute:true})
        const prefix = webgl2 ? '#version 300 es\n' : ''
        const vertex = `${prefix}precision highp float;
${webgl2 ? 'in' : 'attribute'} vec3 p;
${webgl2 ? 'in' : 'attribute'} vec2 uv;
uniform mat4 projection; uniform vec3 origin;
${webgl2 ? 'centroid out' : 'varying'} highp vec2 coordinate;
${webgl2 ? 'out' : 'varying'} highp vec2 footprint;
${webgl2 ? 'out' : 'varying'} highp float eye;
void main(){gl_Position=projection*vec4(p+origin,1.0);coordinate=uv;footprint=uv;eye=gl_Position.w;}`
        const fragment = `${prefix}${logarithmic && !webgl2 ? '#extension GL_EXT_frag_depth : require\n' : ''}precision highp float;
${webgl2 ? 'centroid in' : 'varying'} highp vec2 coordinate;
${webgl2 ? 'in' : 'varying'} highp vec2 footprint;
${webgl2 ? 'in' : 'varying'} highp float eye;
uniform sampler2D image; uniform vec4 rect; uniform vec2 quadrant; uniform float log_depth;
${webgl2 ? 'out vec4 pixel;' : ''}
void main(){vec2 uv=(coordinate*2.0-quadrant)*rect.xy+rect.zw;
${webgl2 ? 'pixel=textureGrad(image,uv,dFdx(footprint)*2.0*rect.xy,dFdy(footprint)*2.0*rect.xy);' : 'gl_FragColor=texture2D(image,uv);'}
${logarithmic ? (webgl2 ? 'gl_FragDepth' : 'gl_FragDepthEXT')+'=clamp(log2(1.0+eye)*log_depth,0.0,1.0);' : ''}}
`
        reference = gl.createProgram(); assert(reference, 'Reference program allocation failed')
        for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
          const shader = gl.createShader(kind)
          try {
            gl.shaderSource(shader, source); gl.compileShader(shader)
            assert(gl.getShaderParameter(shader, gl.COMPILE_STATUS), gl.getShaderInfoLog(shader))
            gl.attachShader(reference, shader)
          } finally {gl.deleteShader(shader)}
        }
        gl.linkProgram(reference); assert(gl.getProgramParameter(reference, gl.LINK_STATUS), gl.getProgramInfoLog(reference))
        const ref = {position: gl.getAttribLocation(reference, 'p'), uv: gl.getAttribLocation(reference, 'uv')}
        const ru = Object.fromEntries(['projection','origin','image','rect','quadrant','log_depth']
          .map(name => [name, gl.getUniformLocation(reference, name)]))
        const matrix = api.depth.projectionMatrix(fine.frame, depth)
        const bindTexture = (unit, value) => {gl.activeTexture(gl.TEXTURE0+unit); gl.bindTexture(gl.TEXTURE_2D, value)}
        const bindGeometry = (attribute, positions, uv) => {
          gl.bindBuffer(gl.ARRAY_BUFFER, positions); gl.enableVertexAttribArray(attribute.position)
          gl.vertexAttribPointer(attribute.position, 3, gl.FLOAT, false, 0, 0)
          gl.bindBuffer(gl.ARRAY_BUFFER, uv); gl.enableVertexAttribArray(attribute.uv)
          gl.vertexAttribPointer(attribute.uv, 2, gl.FLOAT, false, 0, 0)
        }
        const tile = address => {
          const key = [address.level,address.column,address.row].join('/')
          if (!textures.has(key)) {
            const handle = gl.createTexture(); assert(handle, 'Texture allocation failed'); ownedTextures.add(handle)
            const pixels = new Uint8Array(256*256*4)
            const blue = (address.level*47+address.column*31+address.row*17)%192+32
            for (let y=0;y<256;++y) for (let x=0;x<256;++x) {
              const i=(y*256+x)*4; pixels[i]=x; pixels[i+1]=y; pixels[i+2]=blue; pixels[i+3]=255
            }
            bindTexture(0, handle)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, webgl2 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
            gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,256,256,0,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
            if (webgl2) gl.generateMipmap(gl.TEXTURE_2D)
            textures.set(key, handle)
          }
          return textures.get(key)
        }
        for (const cut of cuts) for (const draw of cut.draws) if (!bindings.has(draw.resourceId)) {
          // Every quadrant chooses independently: one child, one anchor,
          // one deeper ancestor and one root. The CPU oracle receives the
          // exact same bindings, so fallback never lowers only one side.
          const anchor = draw.texture, ancestors = [1,0,-1,-anchor.level].map((delta, i) => {
            const child = {level: anchor.level+1, column:anchor.column*2+i%2, row:anchor.row*2+(i>>1)}
            const level = Math.max(0, anchor.level+delta), scale = 2**(child.level-level)
            return {level, column:Math.floor(child.column/scale), row:Math.floor(child.row/scale)}
          })
          bindings.set(draw.resourceId, {textures:ancestors.map(tile),
            rects:new Float32Array(api.lightweightSurface.childBindings(anchor,ancestors).flat()),
            origin:new Float32Array(draw.origin.map((value,i) => value-fine.frame.cameraPosition[i]))})
        }
        gl.viewport(0,0,canvas.width,canvas.height); gl.disable(gl.DITHER); gl.disable(gl.BLEND)
        gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.clearColor(.01,.02,.03,1)
        gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CW)
        gl.useProgram(candidate.program); gl.uniformMatrix4fv(candidate.uniforms.projection,false,matrix)
        gl.uniform1f(candidate.uniforms.mix,1); gl.uniform1f(candidate.uniforms.log_depth,depth.factor)
        for (let i=0;i<4;++i) {
          gl.uniform1i(candidate.uniforms['texture'+i],i)
          gl.uniform1i(candidate.uniforms['old'+i],i)
        }
        gl.useProgram(reference); gl.uniformMatrix4fv(ru.projection,false,matrix)
        gl.uniform1f(ru.log_depth,depth.factor); gl.uniform1i(ru.image,0)
        const read = () => {
          const pixels = new Uint8Array(canvas.width*canvas.height*4)
          gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels); return pixels
        }
        function drawCut(cut) {
          gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT); gl.useProgram(candidate.program)
          // Coverage roots precede the selected native cut, as in the baseline.
          for (const draw of cut.draws.slice().sort((a,b) => (b.flags&1)-(a.flags&1))) {
            const binding = bindings.get(draw.resourceId)
            bindGeometry(candidate.attributes,allBuffers.get(draw.positions),allBuffers.get(draw.uv))
            gl.bindBuffer(gl.ARRAY_BUFFER,allBuffers.get(draw.cells));gl.enableVertexAttribArray(candidate.attributes.cell)
            gl.vertexAttribPointer(candidate.attributes.cell,2,gl.UNSIGNED_BYTE,false,0,0)
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,allBuffers.get(draw.indices))
            gl.uniform3fv(candidate.uniforms.origin,binding.origin)
            gl.uniform4fv(candidate.uniforms['rect[0]'],binding.rects)
            for (let i=0;i<4;++i) bindTexture(i,binding.textures[i])
            gl.drawElements(gl.TRIANGLES,draw.quadrantIndexCount,gl.UNSIGNED_SHORT,0)
          }
        }
        const old = inputs.cuts[1], capacity = Math.max(bytes(old,bridge), bytes(fine,bridge))
        assert(bytes(old,fine)>capacity, 'Fixture does not require a bridge')
        let allowPublication = true
        pool = new api.closedCutPool.ClosedCutPool({maximumBytes:capacity, validateCut:validCut,
          publish(cut) {if (!allowPublication) return false; drawCut(cut); return !gl.isContextLost()}})
        assert(!validCut({...fine, resources:fine.resources.slice(1)}), 'Partial native cut accepted')
        function upload(ticket) {
          pool.start(ticket)
          allBuffers.set(ticket.key,makeBuffer(arrays.get(ticket.key),arrays.get(ticket.key) instanceof Uint16Array?gl.ELEMENT_ARRAY_BUFFER:gl.ARRAY_BUFFER))
          pool.complete(ticket)
        }
        async function retire() {
          const tickets = pool.retiring(), charged = pool.bytes()
          if (!tickets.length) return
          if (webgl2) {
            const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0); assert(fence,'Fence allocation failed'); gl.flush()
            try {
              let ready=false
              for(let i=0;i<120;++i) {
                const status=gl.clientWaitSync(fence,0,0)
                assert(status!==gl.WAIT_FAILED,'Retirement fence failed')
                if(status===gl.ALREADY_SIGNALED||status===gl.CONDITION_SATISFIED){ready=true;break}
                await nextFrame()
              }
              assert(ready,'Retirement fence timeout')
            } finally {gl.deleteSync(fence)}
          } else gl.finish() // Functional retirement oracle only, outside timings.
          assert(pool.bytes()===charged,'Physical retirement refunded prematurely')
          for(const ticket of tickets){removeBuffer(allBuffers.get(ticket.key));allBuffers.delete(ticket.key);pool.release(ticket)}
        }
        pool.begin(old); pool.pending().forEach(upload); assert(pool.publish(),'Initial native cut failed')
        const initial=read()
        assert(pool.begin(fine).status==='needs-bridge','Unfunded replacement admitted')
        assert(pool.display.id===old.id,'Rejected replacement changed display')
        pool.begin(fine,bridge)
        // Root resources are already resident; bridge publication must still
        // survive a failed submission before releasing any old display pin.
        allowPublication=false; assert(!pool.publish()&&pool.display.id===old.id,'Failed submit replaced native cut')
        assert(await hash(read())===await hash(initial),'Failed submit changed pixels')
        allowPublication=true; assert(pool.publish()&&pool.display.id===bridge.id,'Bridge publication failed')
        const bridgeImage=read()
        pool.progress(); const retiringBytes=pool.retiring().reduce((sum,row)=>sum+row.bytes,0)
        assert(retiringBytes>0&&pool.bytes()<=capacity,'Native retirement pressure was not exercised')
        await retire(); assert(pool.progress().status==='upload-pending','Target admission did not resume')
        const pending=pool.pending(); assert(pending.length>1,'No staged native geometry')
        pending.slice(0,-1).forEach(upload)
        assert(!pool.publish()&&pool.display.id===bridge.id,'Partial native surface published')
        drawCut(pool.display)
        assert(await hash(read())===await hash(bridgeImage),'Partial uploads changed bridge pixels')
        upload(pending[pending.length-1]); assert(pool.publish()&&pool.display.id===fine.id,'Complete native cut did not publish')
        const candidatePixels=read()
        report.images={candidate:canvas.toDataURL('image/png')}
        report.cases.push({type,antialias,case:'native-closed-cut-handoff',passed:true,oldBytes:bytes(old),newBytes:bytes(fine),
          unionBytes:bytes(old,fine),capacity,bridgeBytes:bytes(bridge),retiringBytes,
          normalDraws:fine.draws.filter(draw=>!(draw.flags&1)).length,
          nativeBoundaryGroups:fine.nativeBoundaryProof.groups.length,
          retirement:webgl2?'GPU fence':'finish functional oracle (excluded from performance)'})

        const preparationStart=performance.now()
        const cells=[0,1,2,3].map(i=>({key:String(i),sourceUv:false,bounds:{
          minimumU:(i%2)*.5,maximumU:(i%2+1)*.5,minimumV:(i>>1)*.5,maximumV:((i>>1)+1)*.5}}))
        let partitionBytes=0
        for(const draw of fine.draws.slice().sort((a,b)=>(b.flags&1)-(a.flags&1))) {
          for(const key of [draw.originalPositions,draw.originalUv])if(!oracleBuffers.has(key))oracleBuffers.set(key,makeBuffer(arrays.get(key)))
          const model=api.surface.prepareSurface(arrays.get(draw.originalPositions),arrays.get(draw.originalUv),indices,draw.firstIndex,draw.indexCount)
          const task=api.surface.createPartitionTask(model,cells)
          while(!task.step().done) {}
          for(const part of task.value) {
            const row={draw,quadrant:Number(part.cell.key),indices:null,positions:null,uv:null}
            if(part.indices.length)row.indices=makeBuffer(part.indices,gl.ELEMENT_ARRAY_BUFFER)
            if(part.positions.length){row.positions=makeBuffer(part.positions);row.uv=makeBuffer(part.uv)}
            row.indexCount=part.indices.length; row.vertexCount=part.positions.length/3
            partitionBytes+=part.indices.byteLength+part.positions.byteLength+part.uv.byteLength;references.push(row)
          }
        }
        const partitionPreparationMs=performance.now()-preparationStart
        function drawReference() {
          gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.useProgram(reference)
          for(const row of references) {
            const b=bindings.get(row.draw.resourceId),i=row.quadrant
            gl.uniform3fv(ru.origin,b.origin);gl.uniform4fv(ru.rect,b.rects.subarray(i*4,i*4+4))
            gl.uniform2f(ru.quadrant,i%2,i>>1);bindTexture(0,b.textures[i])
            if(row.indexCount){
              bindGeometry(ref,oracleBuffers.get(row.draw.originalPositions),oracleBuffers.get(row.draw.originalUv))
              gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,row.indices);gl.drawElements(gl.TRIANGLES,row.indexCount,gl.UNSIGNED_SHORT,0)
            }
            if(row.vertexCount){bindGeometry(ref,row.positions,row.uv);gl.drawArrays(gl.TRIANGLES,0,row.vertexCount)}
          }
        }
        drawReference();const referencePixels=read()
        report.images.reference=canvas.toDataURL('image/png')
        let maximumError=0,differingPixels=0,coverageMismatch=0,terrainPixels=0
        for(let i=0;i<referencePixels.length;i+=4){
          let error=0
          for(let c=0;c<3;++c)error=Math.max(error,Math.abs(candidatePixels[i+c]-referencePixels[i+c]))
          maximumError=Math.max(maximumError,error);if(error>2)++differingPixels
          const a=candidatePixels[i+2]>12,b=referencePixels[i+2]>12
          if(a!==b)++coverageMismatch;if(b)++terrainPixels
        }
        report.cases.push({type,antialias,case:'identical-native-geometry-pixels',maximumError,differingPixels,coverageMismatch,terrainPixels,
          partitionPreparationMs,partitionBytes,referenceDrawCalls:references.reduce((n,r)=>n+Number(!!r.indexCount)+Number(!!r.vertexCount),0),
          candidateDrawCalls:fine.draws.length,passed:differingPixels===0&&coverageMismatch===0&&terrainPixels>canvas.width*canvas.height*.5})
        if(!report.cases[report.cases.length-1].passed)continue

        const timer=gl.getExtension(webgl2?'EXT_disjoint_timer_query_webgl2':'EXT_disjoint_timer_query')
        const pendingQueries=[],cpu={candidate:[],reference:[]},gpu={candidate:[],reference:[]}
        for(let frame=0;frame<40;++frame){
          await nextFrame()
          const name=frame%2?'reference':'candidate'
          let query=null
          if(timer&&frame>=8){query=webgl2?gl.createQuery():timer.createQueryEXT();queries.add(query)
            if(webgl2)gl.beginQuery(timer.TIME_ELAPSED_EXT,query);else timer.beginQueryEXT(timer.TIME_ELAPSED_EXT,query)}
          const start=performance.now();if(name==='candidate')drawCut(fine);else drawReference()
          if(frame>=8)cpu[name].push(performance.now()-start)
          if(query){if(webgl2)gl.endQuery(timer.TIME_ELAPSED_EXT);else timer.endQueryEXT(timer.TIME_ELAPSED_EXT);pendingQueries.push({name,query})}
        }
        let disjoint=false
        for(let turn=0;pendingQueries.length&&turn<120;++turn){
          await nextFrame();disjoint=disjoint||gl.getParameter(timer.GPU_DISJOINT_EXT)
          for(let i=pendingQueries.length-1;i>=0;--i){const {name,query}=pendingQueries[i]
            if(!(webgl2?gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE):timer.getQueryObjectEXT(query,timer.QUERY_RESULT_AVAILABLE_EXT)))continue
            gpu[name].push((webgl2?gl.getQueryParameter(query,gl.QUERY_RESULT):timer.getQueryObjectEXT(query,timer.QUERY_RESULT_EXT))/1e6)
            if(webgl2)gl.deleteQuery(query);else timer.deleteQueryEXT(query);queries.delete(query);pendingQueries.splice(i,1)
          }
        }
        const debug=gl.getExtension('WEBGL_debug_renderer_info')
        report.cases.push({type,antialias,case:'same-geometry-render-cost',renderer:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),
          cpuSubmitMs:{candidate:quantiles(cpu.candidate),reference:quantiles(cpu.reference)},
          gpuMs:timer&&!disjoint&&!pendingQueries.length?{candidate:quantiles(gpu.candidate),reference:quantiles(gpu.reference)}:null,
          gpuUnavailableReason:!timer?'timer-query-unavailable':disjoint?'disjoint':pendingQueries.length?'query-timeout':null,
          acceptance:'measured component cost; not full SDK or device performance acceptance'})
        assert(gl.getError()===gl.NO_ERROR,'GL error after native geometry test')
        pool.destroy();await retire();assert(pool.drained&&allBuffers.size===0,'Native-cut resources did not drain')
      } finally {
        if(pool&&!pool.destroyed)pool.destroy()
        for(const handle of ownedBuffers)gl.deleteBuffer(handle)
        for(const handle of ownedTextures)gl.deleteTexture(handle)
        const timer=gl.getExtension(webgl2?'EXT_disjoint_timer_query_webgl2':'EXT_disjoint_timer_query')
        for(const query of queries)if(webgl2)gl.deleteQuery(query);else if(timer)timer.deleteQueryEXT(query)
        if(candidate)candidate.destroy();if(reference)gl.deleteProgram(reference)
        const loss=gl.getExtension('WEBGL_lose_context');if(loss)loss.loseContext()
        canvas.remove()
      }
    }
    report.status=report.cases.some(value=>value.passed===false)?'failed':'passed'
  } catch(error){report.status='failed';report.error=error.stack||String(error)}
  finally {
    for(const gl of contexts){const extension=gl.getExtension('WEBGL_lose_context');if(extension)extension.loseContext()}
    report.cleanup=true
    document.getElementById('report').textContent=JSON.stringify(report)
    document.documentElement.dataset.terraStatus=report.status
  }
})()
