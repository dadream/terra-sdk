'use strict'

// Runs after the timing and screenshot. Compare the submitted texture handles
// and their geographic footprints to independent, depth-tested CPU samples.
function installRuntimeFeedback(reference) {
  const attempts = []
  window.observeImageryFeedback = scene => {
    const pool = scene.pipeline, hal = pool.renderHAL, measure = hal.measureImagery
    if (!measure) throw Error('Expected WebGL2 imagery feedback')
    hal.measureImagery = async function (owner, capture, work, version) {
      const spec = pool.displayedCut?.spec
      const row = {version, revision:capture.revision, displayedRevision:spec?.revision,
        displayedVersion:spec?.viewVersion, previewVersion:scene.previewVersion,
        sameSource:spec?.images === scene.images, freeGpu:pool.maximumGpuBytes - pool.gpuBytes,
        gpuNeeded:12*scene.view.width*scene.view.height, freeInput:pool.inputCapacity()-pool.inputBytes(),
        idle:pool.idleGpuAssets?.size}
      attempts.push(row)
      if (attempts.length > 8) attempts.shift()
      try {
        const result = await measure.call(this,owner,capture,work,version)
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

// Draw the same submitted geometry, projection, shaders, lighting and time
// twice. Only the texture handle of an independently verified atlas changes.
function compareRenderedChildren(scene, plan, parents, witnesses, coverage, refinedIds) {
  const hal = scene.pipeline.renderHAL, gl = hal.gl, time = performance.now()
  if (!scene.render(time) || scene.pipeline.fading) throw Error('Reference frame is not settled')
  const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight
  const capture = () => {
    const pixels = new Uint8Array(width * height * 4)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    return pixels
  }
  const actual = capture()
  const frame = {...scene.frame, time, snapshot:scene.snapshot, environment:scene.environment,
    debug:scene.debug, overlays:scene.overlays, radius:scene.manifest.radius}
  // Use the actual product shader and default framebuffer to identify pixels
  // whose color depends on this texture. This also measures any raster edge
  // differences between the independent ID framebuffer and the product frame.
  const marker = gl.createTexture(), rows = [...parents.keys()].map(handle => hal.resources.get(handle))
  if (!marker) throw Error('Cannot allocate texture footprint marker')
  const originals = rows.map(r => r.native)
  let dark, light
  try {
    for (const row of rows) row.native = marker
    const drawMarker = value => {
      gl.bindTexture(gl.TEXTURE_2D, marker)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([value,value,value,255]))
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      if (!hal.drawBatch({...frame, draws:plan.visible})) throw Error('Cannot draw texture footprint')
      return capture()
    }
    dark = drawMarker(0)
    light = drawMarker(255)
  } finally {
    rows.forEach((r,i) => { r.native = originals[i] })
    gl.deleteTexture(marker)
    scene.render(time)
  }
  const substitute = b => parents.has(b.texture) ? {...b, texture:parents.get(b.texture)} : b
  const draws = plan.visible.map(d => d.bindings.some(b => parents.has(b.texture))
    ? {...d, bindings:d.bindings.map(substitute), mix:1} : d)
  try {
    if (!hal.drawBatch({...frame, draws}))
      throw Error('Comparison frame was not submitted')
    const parent = capture()
    let changed = 0, changedOutside = 0, maxOutside = 0, refinedPixels = 0
    let sampledPixels = 0, changedOutsideSampled = 0
    const outside = []
    for (let i = 0; i < actual.length; i += 4) {
      const id = coverage[i] + coverage[i+1]*256 - 1
      const inside = coverage[i+2] && refinedIds.has(id)
      if (inside) refinedPixels++
      const sampled = dark[i] !== light[i] || dark[i+1] !== light[i+1] || dark[i+2] !== light[i+2]
      if (sampled) sampledPixels++
      const delta = Math.max(Math.abs(actual[i]-parent[i]), Math.abs(actual[i+1]-parent[i+1]), Math.abs(actual[i+2]-parent[i+2]))
      if (delta) {
        changed++
        if (!sampled) changedOutsideSampled++
        if (!inside) {
          changedOutside++
          maxOutside = Math.max(maxOutside, delta)
          if (outside.length < 8) outside.push({x:(i/4)%width, y:height-1-Math.floor(i/4/width), id, delta})
        }
      }
    }
    const samples = witnesses.map(([x,y]) => {
      const at = 4 * ((height-1-y)*width + x)
      return {x, y, child:[...actual.slice(at, at+3)], parent:[...parent.slice(at, at+3)]}
    })
    if (!changed || changedOutsideSampled || !samples.some(s => s.child.some((v,i) => v !== s.parent[i])) || gl.getError() !== gl.NO_ERROR)
      throw Error('Texture footprint comparison failed ' + JSON.stringify({changed, changedOutsideSampled, sampledPixels, samples, outside}))
    return {changed, sampledPixels, changedOutsideSampled, idMaskPixels:refinedPixels,
      changedOutsideIdMask:changedOutside, maxOutsideIdMask:maxOutside, outside, samples,
      depthBits:gl.getParameter(gl.DEPTH_BITS)}
  } finally {
    scene.render(time)
  }
}
