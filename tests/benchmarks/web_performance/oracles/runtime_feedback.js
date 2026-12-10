'use strict'

// Runs after the timing and screenshot. Compare the submitted texture handles
// and their geographic footprints to independent, depth-tested CPU samples.
function installRuntimeFeedback(reference) {
  const attempts = []
  window.observeImageryFeedback = scene => {
    const pool = scene.pipeline, hal = pool.renderHAL, measure = hal.measureImagery
    if (!measure) throw Error('Expected WebGL2 imagery feedback')
    hal.measureImagery = async function (owner, capture, work, version, options) {
      const spec = pool.displayedCut?.spec
      const row = {version, revision:capture.revision, displayedRevision:spec?.revision,
        displayedVersion:spec?.viewVersion, previewVersion:scene.previewVersion,
        sameSource:spec?.images === scene.images, freeGpu:pool.maximumGpuBytes - pool.gpuBytes,
        gpuNeeded:12*scene.view.width*scene.view.height, freeInput:pool.inputCapacity()-pool.inputBytes(),
        idle:pool.idleGpuAssets?.size, cacheOnly:options?.cacheOnly === true}
      attempts.push(row)
      if (attempts.length > 8) attempts.shift()
      try {
        const result = await measure.call(this,owner,capture,work,version,options)
        row.measured = !!result
        return result
      } catch (e) { row.error = e.name; throw e }
    }
  }
  const coverage = window.coverageMask
  window.coverageMask = async scene => {
    const mask = coverage(scene), samples = quadrantPixels(scene, coverage)
    const ids = samples.ids, refinedIds = new Set()
    const pool = scene.pipeline, plan = pool.displayedCut, hal = pool.renderHAL, gl = hal.gl
    const seen = new Set(), atlases = new Map(), size = scene.adapter.source.tile_size
    const originalParents = new Map()
    let upper = 0, atlasQuadrants = 0
    for (const id of ids) {
      const i = Math.floor(id / 4), q = id % 4, draw = plan.spec.draws[i]
      const key = [...draw.positions.split('/').slice(1, 6), q].join('/')
      const expected = reference.quadrants[key], binding = draw.bindings[q]
      if (!expected || seen.has(key)) throw Error('Unexpected visible quadrant ' + key)
      seen.add(key)
      const [kind, generation, level, row, col, suffix] = binding.texture.split('/')
      const atlas = suffix === 'children', ratio = 2 ** (Number(level) - expected.level)
      if (kind !== 'imagery' || Number(generation) !== scene.imageryVersion || (suffix && !atlas))
        throw Error('Unexpected source binding ' + binding.texture)
      const [y, x] = expected.anchor, [sx, sy, ox, oy] = expected.rect
      const rect = [sx*ratio, sy*ratio, (x*ratio)%1 + ox*ratio, (y*ratio)%1 + oy*ratio]
      if (Number(row) !== Math.floor(y*ratio) || Number(col) !== Math.floor(x*ratio) ||
          !rect.every((v, index) => v === binding.rect[index]))
        throw Error('Selected tile has a different footprint for ' + key)
      const handle = plan.resolved[i].bindings[q].texture
      const resident = hal.resources.get(handle), width = atlas ? 2*size : size
      if (pool.gpuEntries.get(plan.spec.source.id + '/' + binding.texture)?.handle !== handle ||
          !resident || resident.width !== width || resident.height !== width)
        throw Error('Submitted texture or dimensions differ for ' + key)
      upper = Math.max(upper, expected.error / (ratio * width / size))
      if (atlas) {
        atlasQuadrants++
        refinedIds.add(id)
        const parentKey = binding.texture.slice(0, -'/children'.length)
        const parent = pool.gpuEntries.get(plan.spec.source.id + '/' + parentKey)
        if (!parent || !parent.handle) throw Error('Missing resident comparison parent ' + parentKey)
        originalParents.set(handle, parent.handle)
        atlases.set(binding.texture, {native:resident.native, level:Number(level), row:Number(row), col:Number(col)})
      }
    }
    if (seen.size !== Object.keys(reference.quadrants).length || !atlases.size)
      throw Error('Incomplete visible-quadrant or child verification ' + JSON.stringify({visible:seen.size, expected:Object.keys(reference.quadrants).length, atlases:atlases.size, attempts}))
    const checkedTexels = await verifyResidentChildren(scene, gl, atlases, size)
    if (!Number.isFinite(upper) || upper > reference.target || pool.displayedCut !== plan)
      throw Error('Visible error bound or cut changed during verification: ' + upper)
    const frame = compareRenderedChildren(scene, plan, originalParents, reference.witnesses, samples.pixels, refinedIds)
    return {...mask, runtimeFeedback:{visible:seen.size, atlasQuadrants, atlases:atlases.size, checkedTexels, frame,
      maxPixelError:upper, declaredPixelError:plan.spec.imageryError, feedbackAttempts:attempts, topologySha256:reference.topologySha256}}
  }
}

// The existing untimed mask returns the distinct IDs but also reads the
// complete ID image. Observe only this synchronous diagnostic draw and keep
// the original WebGL context untouched for every SDK call.
function quadrantPixels(scene, coverage) {
  const hal = scene.pipeline.renderHAL, gl = hal.gl
  let pixels
  const observed = new Proxy(gl, {get(target, key) {
    const value = Reflect.get(target, key, target)
    if (key === 'readPixels') return (...args) => {
      value.apply(target, args)
      pixels = args[6]
    }
    return typeof value === 'function' ? value.bind(target) : value
  }})
  const probe = {frame:scene.frame, imageryVersion:scene.imageryVersion, pipeline:{
    displayedCut:scene.pipeline.displayedCut, gpuEntries:scene.pipeline.gpuEntries,
    renderHAL:{resources:hal.resources, gl:observed}
  }}
  const ids = coverage(probe, true)
  if (!(pixels instanceof Uint8Array) || pixels.length !== 4*gl.drawingBufferWidth*gl.drawingBufferHeight)
    throw Error('Missing submitted quadrant ID image')
  return {ids, pixels}
}

async function verifyResidentChildren(scene, gl, atlases, size) {
  let checked = 0
  for (const atlas of atlases.values()) {
    for (let q = 0; q < 4; ++q) {
      const x = q%2, y = q>>1
      const request = scene.adapter.requestTile({level:atlas.level+1, row:2*atlas.row+y, column:2*atlas.col+x})
      const response = await fetch(scene.resolveTile(request))
      if (!response.ok) throw Error('Missing reference child ' + response.url)
      const image = await createImageBitmap(await response.blob(), {
        imageOrientation:'from-image', premultiplyAlpha:'none', colorSpaceConversion:'none'
      })
      // Save state after awaiting the decode, then release all GL state before
      // yielding to the viewer. A resident atlas is never rebound for upload.
      const saved = gl.getParameter(gl.TEXTURE_BINDING_2D)
      const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)
      const fb = gl.createFramebuffer(), child = gl.createTexture()
      try {
        if (!fb || !child || image.width !== size || image.height !== size) throw Error('Invalid child texture')
        gl.bindTexture(gl.TEXTURE_2D, child)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb)
        const readTile = (texture, left, top) => {
          gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
          if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
            throw Error('Incomplete child readback framebuffer')
          const bytes = new Uint8Array(size*size*4)
          gl.readPixels(left, top, size, size, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
          return bytes
        }
        const actual = readTile(atlas.native, x*size, y*size), expected = readTile(child, 0, 0)
        if (!actual.every((v,index) => v === expected[index]) || gl.getError() !== gl.NO_ERROR)
          throw Error('Resident atlas differs from original child ' + response.url)
        checked += size*size
      } finally {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read)
        gl.bindTexture(gl.TEXTURE_2D, saved)
        gl.deleteFramebuffer(fb)
        gl.deleteTexture(child)
        image.close()
      }
    }
  }
  return checked
}

// Compare both sources in the same surviving fragment. Separate default
// framebuffer draws can disagree at a few raster edges even with identical
// texture handles. Also verify the witness with the unmodified product shader.
function compareRenderedChildren(scene, plan, parents, witnesses, coverage, refinedIds) {
  const hal = scene.pipeline.renderHAL, gl = hal.gl, time = performance.now()
  if (!scene.render(time) || scene.pipeline.fading) throw Error('Reference frame is not settled')
  const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight
  const frame = {...scene.frame,time,snapshot:scene.snapshot,environment:scene.environment,
    debug:scene.debug,overlays:scene.overlays,radius:scene.manifest.radius}
  const capture = () => {
    const pixels = new Uint8Array(width*height*4)
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
    return pixels
  }
  const offset = ([x,y]) => 4*((height-1-y)*width+x)
  const sample = p => witnesses.map(xy => [...p.slice(offset(xy),offset(xy)+3)])
  const productChildren = sample(capture())
  const substitute = b => parents.has(b.texture) ? {...b,texture:parents.get(b.texture)} : b
  const draws = plan.visible.map(d => ({...d,mix:1,previous:d.bindings.map(substitute)}))
  const programKey = (frame.logDepth>0 ? 1 : 0) + (draws[0].shaded ? 2 : 0)
  const original = hal.programs.get(programKey)
  const program = gl.createProgram(), fb = gl.createFramebuffer(), buffers = []
  try {
    if (!hal.drawBatch({...frame,draws:draws.map(d => ({...d,bindings:d.previous}))}))
      throw Error('Parent comparison was not submitted')
    const productParents = sample(capture())
    for (const attached of gl.getAttachedShaders(original.program)) {
      const type = gl.getShaderParameter(attached,gl.SHADER_TYPE)
      let source = gl.getShaderSource(attached)
      if (type === gl.FRAGMENT_SHADER) {
        const entry = 'void main() {', assignment = 'pixel = color;', split = source.indexOf(entry)
        if (split < 0 || !source.includes('out vec4 pixel;') || !source.includes(assignment))
          throw Error('Unexpected product surface shader')
        const header = source.slice(0,split).replace('out vec4 pixel;',
          'layout(location=0) out vec4 pixel;layout(location=1) out vec4 parentPixel;uniform vec4 mask;')
        // The paired shader samples both texture sets. Keep product blending
        // off in both outputs while asking the HAL to bind both for every draw.
        const body = source.slice(split+entry.length,source.lastIndexOf('}')).replace(/\bu_mix\b/g,'1.0')
        source = header + entry + '{' + body + '}{' + body.replace(/u_texture([0-3])/g,'u_old$1')
          .replace(assignment,'parentPixel=color;parentPixel.a=mask[int(v_cell.x+.5)+2*int(v_cell.y+.5)];') + '}}'
      }
      const shader = gl.createShader(type)
      gl.shaderSource(shader,source); gl.compileShader(shader); gl.attachShader(program,shader); gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
    const uniforms = Object.fromEntries(Object.keys(original.uniforms).map(k => [k,gl.getUniformLocation(program,'u_'+k)]))
    const attributes = Object.fromEntries(Object.keys(original.attributes).map(k => [k,gl.getAttribLocation(program,'a_'+k)]))
    const mask = gl.getUniformLocation(program,'mask')
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb)
    const colors = [gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]
    for (const attachment of [...colors,gl.DEPTH_ATTACHMENT]) {
      const rb = gl.createRenderbuffer(); buffers.push(rb); gl.bindRenderbuffer(gl.RENDERBUFFER,rb)
      gl.renderbufferStorage(gl.RENDERBUFFER,attachment===gl.DEPTH_ATTACHMENT?gl.DEPTH_COMPONENT24:gl.RGBA8,width,height)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER,attachment,gl.RENDERBUFFER,rb)
    }
    gl.drawBuffers(colors)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw Error('Incomplete paired framebuffer')
    let index = 0
    const target = new Proxy(gl,{get(object,key) {
      if (key==='bindFramebuffer') return (point,id) => gl.bindFramebuffer(point,id || fb)
      if (key==='drawElements') return (...args) => {
        gl.uniform4fv(mask,draws[index++].bindings.map(b => Number(parents.has(b.texture))))
        gl.drawElements(...args)
      }
      const value=Reflect.get(object,key,object)
      return typeof value==='function'?value.bind(object):value
    }})
    const probe = Object.assign(Object.create(hal),{gl:target,programs:new Map([[programKey,{program,uniforms,attributes}]]),
      metrics:{...hal.metrics},environmentPass:{background(){},overlays(){}}})
    if (!probe.drawBatch({...frame,draws:draws.map(draw => ({...draw,mix:0})),clearColor:[0,0,0,0]}) || index!==draws.length)
      throw Error('Paired surface draw incomplete')
    gl.readBuffer(colors[0]); const actual = capture()
    gl.readBuffer(colors[1]); const parent = capture()
    let changed=0, sampledPixels=0, changedOutsideSampled=0, idMaskPixels=0, changedOutsideIdMask=0
    for (let i=0;i<actual.length;i+=4) {
      const sampled=parent[i+3]===255, id=coverage[i]+256*coverage[i+1]-1
      const inside=coverage[i+2] && refinedIds.has(id)
      if (sampled) sampledPixels++
      if (inside) idMaskPixels++
      if (actual[i]===parent[i] && actual[i+1]===parent[i+1] && actual[i+2]===parent[i+2]) continue
      changed++
      if (!sampled) changedOutsideSampled++
      if (!inside) changedOutsideIdMask++
    }
    const childSamples=sample(actual), parentSamples=sample(parent)
    const samples=witnesses.map(([x,y],i)=>({x,y,child:childSamples[i],parent:parentSamples[i]}))
    const same=(a,b)=>a.every((v,i)=>v.every((c,j)=>c===b[i][j]))
    if (!changed || changedOutsideSampled || !same(productChildren,childSamples) || !same(productParents,parentSamples) ||
        !samples.some(s=>s.child.some((v,i)=>v!==s.parent[i])) || gl.getError()!==gl.NO_ERROR)
      throw Error('Paired texture comparison failed '+JSON.stringify({changed,changedOutsideSampled,samples,productChildren,productParents}))
    return {changed,sampledPixels,changedOutsideSampled,idMaskPixels,changedOutsideIdMask,samples,productChildren,productParents}
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.bindRenderbuffer(gl.RENDERBUFFER,null)
    gl.deleteFramebuffer(fb);for(const rb of buffers)gl.deleteRenderbuffer(rb)
    gl.deleteProgram(program);scene.render(time)
  }
}
