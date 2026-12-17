'use strict'

// Real GL integration of complete native captures with the single FramePipeline
// owner. Frozen input arrays and the independent reference renderer are test
// fixtures; their memory is reported separately from managed runtime credits.
void (async function () {
  const report = {schema: 'terra.frame-surface-integration.v1', status: 'running', cases: [], cleanup: false}
  const api = window.TerraWebSdk, contexts = [], pipelines = [], fixtureTasks = [], references = []
  const assert = (value, message) => { if (!value) throw Error(message) }
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
  const sha = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(value => value.toString(16).padStart(2, '0')).join('')
  const observe = promise => {
    const state = {settled: false}
    promise.then(value => Object.assign(state, {settled: true, value}), error => Object.assign(state, {settled: true, error}))
    return state
  }
  const base64 = buffer => {
    const bytes = new Uint8Array(buffer); let text = ''
    for (let i = 0; i < bytes.length; i += 4096) text += String.fromCharCode(...bytes.subarray(i, i + 4096))
    return btoa(text)
  }
  async function until(check, pump = () => {}) {
    const start = performance.now()
    while (!check()) {
      assert(performance.now() - start < 30000, 'Frame pipeline did not make bounded progress')
      pump(); await frame()
    }
  }
  function samePixels(a, b) {
    let different = 0, maximumDifference = 0
    for (let i = 0; i < a.length; ++i) {
      const delta = Math.abs(a[i] - b[i]); maximumDifference = Math.max(maximumDifference, delta)
      if (delta) ++different
    }
    return {differentBytes: different, maximumDifference}
  }
  try {
    const inputs = await (await fetch('inputs/inputs.json')).json()
    const binary = await (await fetch('inputs/geometry.bin')).arrayBuffer()
    assert(inputs.schema === 'terra.complete-cut-input.v1' && await sha(binary) === inputs.geometrySha256, 'Complete capture identity changed')
    const arrays = new Map(inputs.buffers.map(row => [row.key, row.type === 'Uint16Array' ?
      new Uint16Array(binary, row.offset, row.bytes / 2) : new Float32Array(binary, row.offset, row.bytes / 4)]))
    const indices = arrays.get(inputs.indices), roots = inputs.cuts[0]
    assert(roots.root && roots.draws.length === 16 && inputs.cuts.every(cut => cut.complete), 'Native capture is not closed')
    report.inputs = {wasmSha256: inputs.wasmSha256, geometrySha256: inputs.geometrySha256,
      baselineGeometrySha256: inputs.baselineGeometrySha256, fixtureBytes: binary.byteLength,
      closedSurfaceCounts: inputs.cuts.map(cut => cut.draws.length), viewport: inputs.viewport}

    for (const type of ['webgl', 'webgl2']) for (const backend of ['bitmap', 'html-image-pool']) for (const tight of [true, false]) {
      const canvas = document.createElement('canvas'); canvas.width = inputs.viewport.width; canvas.height = inputs.viewport.height
      document.body.appendChild(canvas)
      const gl = canvas.getContext(type, {alpha: false, antialias: false, depth: true, preserveDrawingBuffer: true})
      assert(gl, type + ' unavailable'); contexts.push(gl); gl.disable(gl.DITHER)
      const tasks = api.tasks.createBrowserTaskRunner(canvas), preparation = api.tasks.createBrowserTaskRunner(canvas)
      fixtureTasks.push(preparation)
      const layouts = new Map(), layoutStart = performance.now()
      for (const cut of inputs.cuts) for (const draw of cut.draws) if (!layouts.has(draw.uv))
        layouts.set(draw.uv, await preparation.runBackground(api.quadrantMesh.quadrantLayoutSteps(arrays.get(draw.uv), indices)).promise)
      const preparationMs = performance.now() - layoutStart
      const decoder = backend === 'bitmap' ? api.browserImage.createBrowserImageDecoder(window, {maximumConcurrent: 1}) :
        api.miniImage.createMiniProgramImageDecoder({createImage: () => new Image()}, {arrayBufferToBase64: base64}, {maximumConcurrent: 1})
      let nativeFailures = 0, requests = 0, imageUploads = 0, leaseObservedAtUpload = false
      const decode = decoder.decode.bind(decoder)
      decoder.decode = (...args) => { const job = decode(...args); job.promise.catch(() => { ++nativeFailures }); return job }
      const transport = api.transport.createBrowserTransport({AbortController, setTimeout: (...args) => window.setTimeout(...args),
        clearTimeout: handle => window.clearTimeout(handle), fetch: (...args) => { ++requests; return window.fetch(...args) }})
      const hal = new api.renderHAL.WebGLRenderHAL(gl, {nowMs: () => performance.now()})
      hal.setViewport(canvas.width, canvas.height)
      const trusted = new WeakSet(), resources = new Map()
      function buffer(key, value, target = 'vertex') {
        if (!resources.has(key)) resources.set(key, {key, kind: 'buffer', target, bytes: value.byteLength, *prepare() {
          const data = new value.constructor(value.length)
          for (let first = 0; first < data.length; first += 4096) { data.set(value.subarray(first, first + 4096), first); yield }
          return {data}
        }})
        return key
      }
      function geometry(draw, root = false) {
        const layout = layouts.get(draw.uv), positions = 'position/' + draw.positions + '/' + draw.uv
        if (!resources.has(positions)) resources.set(positions, {key: positions, kind: 'buffer', target: 'vertex',
          bytes: layout.uv.length / 2 * 12, *prepare() {
            const source = arrays.get(draw.positions), data = new Float32Array(layout.uv.length / 2 * 3)
            for (let vertex = 0; vertex < data.length / 3; ++vertex) {
              for (let axis = 0; axis < 3; ++axis) {
                let value = 0
                for (let part = 0; part < 3; ++part)
                  value += source[layout.sources[vertex * 3 + part] * 3 + axis] * layout.weights[vertex * 3 + part]
                data[vertex * 3 + axis] = value
              }
              if (vertex % 256 === 255) yield
            }
            return {data}
          }})
        return {positions, uv: buffer('uv/' + draw.uv, layout.uv), cell: buffer('cell/' + draw.uv, layout.cells),
          indices: buffer('index/' + draw.uv, layout.indices, 'index'), count: layout.indices.length,
          vertexCount: layout.uv.length / 2, cellType: 'uint8', origin: draw.origin, visible: root || draw.visible,
          bindings: [0, 1, 2, 3].map(index => ({texture: 'jpeg', rect: [.5, .5, (index % 2) * .5, (index >> 1) * .5]}))}
      }
      const rawCuts = inputs.cuts.map(cut => ({cut, draws: (cut.root ? [] : roots.draws.map(draw => geometry(draw, true)))
        .concat(cut.draws.map(draw => geometry(draw, cut.root)))}))
      function rowsFor(draws, texture) {
        const ids = new Set()
        draws.forEach(draw => { for (const name of ['positions', 'uv', 'cell', 'indices']) ids.add(draw[name]) })
        return [...ids].map(id => resources.get(id)).concat(texture)
      }
      const byteUnion = cuts => [...new Map(cuts.flatMap(cut => rowsFor(cut.draws, []).map(row => [row.key, row.bytes]))).values()]
        .reduce((sum, bytes) => sum + bytes, 0) + 256 * 256 * 4
      const singleBytes = Math.max(byteUnion([rawCuts[0], rawCuts[2]]), byteUnion([rawCuts[0], rawCuts[3]])) + 4096
      const handoffBytes = byteUnion([rawCuts[0], rawCuts[2], rawCuts[3]])
      assert(handoffBytes > singleBytes, 'Fixture must require extra space during handoff')
      const maximumGpuBytes = tight ? singleBytes : handoffBytes
      const pipeline = new api.pipeline.FramePipeline({tasks, transport, imageDecoder: decoder, renderHAL: hal,
        maximumInputBytes: 4 * 1024 * 1024, maximumGpuBytes, validateCut: spec => trusted.has(spec)})
      pipelines.push(pipeline)
      const source = pipeline.createSource('complete-cbdam:' + inputs.geometrySha256)
      const texture = {key: 'jpeg', kind: 'texture', bytes: 256 * 256 * 4, width: 256, height: 256,
        imageRequest: {source, key: 'jpeg', url: '/tile.jpg', maxBytes: 32768,
          limits: {maximumBytes: 32768, maximumDimension: 256, maximumPixels: 65536, expectedWidth: 256, expectedHeight: 256}}}
      const specs = rawCuts.map(({cut, draws}) => {
        const spec = {id: cut.id, source, resources: rowsFor(draws, texture), draws}
        trusted.add(spec); return spec
      })
      const upload = hal.uploadBatch.bind(hal)
      hal.uploadBatch = items => {
        const batch = upload(items)
        if (items.some(item => item.image)) {
          ++imageUploads
          assert(pipeline.stats().internalImageDemand > 0 && pipeline.stats().surfaceWorkBytes > 0, 'Image upload lost funded ownership')
          leaseObservedAtUpload = true
        }
        return batch
      }
      const depth = api.depth.depthEncoding(inputs.cuts[3].frame, true)
      const camera = {projection: api.depth.projectionMatrix(inputs.cuts[3].frame, depth),
        eyeOrigin: inputs.cuts[3].frame.cameraPosition, logDepth: depth.factor, cull: 'cw',
        visible: draw => draw.visible, clearColor: [.01, .02, .03, 1]}
      const read = () => {
        const pixels = new Uint8Array(canvas.width * canvas.height * 4)
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        assert(gl.getError() === gl.NO_ERROR, 'Real frame draw or readback failed'); return pixels
      }
      const displays = []
      function draw() {
        pipeline.renderFrame(camera)
        const id = pipeline.stats().displayedCut
        if (id && displays[displays.length - 1] !== id) displays.push(id)
      }
      async function publish(spec, root = false) {
        const result = observe(pipeline.stageCut(spec, {root}).promise)
        await until(() => result.settled, draw)
        if (result.error) throw result.error
        assert(result.value === spec.id && pipeline.stats().displayedCut === spec.id, 'Cut publication mismatch')
      }
      await publish(specs[0], true); await publish(specs[2])
      if (tight) {
        // M3 cannot discard a sharp view to fund its replacement. The same
        // two cuts fit individually, but cannot coexist in this budget.
        draw()
        const previous = read()
        const attempt = observe(pipeline.stageCut(specs[3]).promise)
        await until(() => attempt.settled, draw)
        assert(attempt.error?.code === 'gpu_capacity' && attempt.error.retryable, 'Unfunded handoff accepted')
        draw()
        assert(displays.join() === 'root,cut-1' && samePixels(previous, read()).differentBytes === 0,
          'Unfunded handoff changed the displayed cut or pixels')
        // After real context loss the next view fits on its own.
        const loss = gl.getExtension('WEBGL_lose_context')
        loss.loseContext()
        await until(() => pipeline.stats().surfaceLost && pipeline.stats().gpuBytes === 0)
        loss.restoreContext()
        await until(() => !pipeline.stats().surfaceLost)
        hal.setViewport(canvas.width, canvas.height); gl.disable(gl.DITHER)
        await publish(specs[0], true)
      }
      await publish(specs[3])
      assert(displays.join() === (tight ? 'root,cut-1,root,cut-2' : 'root,cut-1,cut-2'), 'Partial or unexpected cut was published')
      assert(pipeline.stats().rootBridges === 0 && pipeline.stats().peakGpuBytes <= maximumGpuBytes, 'Complete-cut budget/bridge failed')
      const candidate = read()
      // Compare with the old ABI's visible+root membership and independent GL
      // commands. The shader itself has a separate CPU-partition pixel oracle.
      const referenceBuffers = new Set(), referenceTextures = new Set()
      const reference = {destroy() {
        for (const buffer of referenceBuffers) gl.deleteBuffer(buffer)
        for (const texture of referenceTextures) gl.deleteTexture(texture)
        if (reference.program) reference.program.destroy()
        referenceBuffers.clear(); referenceTextures.clear(); reference.program = null
      }}
      references.push(reference)
      const image = new Image()
      await new Promise((resolve, reject) => {
        image.onload = () => { image.onload = image.onerror = null; resolve() }
        image.onerror = () => reject(Error('Reference JPEG failed')); image.src = '/tile.jpg'
      })
      const referenceTexture = gl.createTexture(); referenceTextures.add(referenceTexture)
      gl.bindTexture(gl.TEXTURE_2D, referenceTexture); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      const program = reference.program = api.lightweightSurface.createSurfaceProgram(gl, {quadrantAttribute: true, logDepth: depth.factor > 0})
      gl.useProgram(program.program); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.uniformMatrix4fv(program.uniforms.projection, false, camera.projection); gl.uniform1f(program.uniforms.log_depth, depth.factor)
      gl.uniform1f(program.uniforms.mix, 1)
      const rects = new Float32Array([.5,.5,0,0, .5,.5,.5,0, .5,.5,0,.5, .5,.5,.5,.5])
      gl.uniform4fv(program.uniforms['rect[0]'], rects); gl.uniform4fv(program.uniforms['old_rect[0]'], rects)
      for (let i = 0; i < 8; ++i) {
        gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, referenceTexture)
        gl.uniform1i(program.uniforms[(i < 4 ? 'texture' : 'old') + i % 4], i)
      }
      function referenceBuffer(array, target) {
        const handle = gl.createBuffer(); referenceBuffers.add(handle); gl.bindBuffer(target, handle); gl.bufferData(target, array, gl.STATIC_DRAW)
      }
      for (const draw of inputs.referenceCuts[2].draws) {
        const layout = layouts.get(draw.uv)
        for (const [name, array, size, type] of [
          ['position', api.quadrantMesh.remapPositions(layout, arrays.get(draw.positions)), 3, gl.FLOAT],
          ['uv', layout.uv, 2, gl.FLOAT], ['cell', layout.cells, 2, gl.UNSIGNED_BYTE]]) {
          referenceBuffer(array, gl.ARRAY_BUFFER); gl.enableVertexAttribArray(program.attributes[name])
          gl.vertexAttribPointer(program.attributes[name], size, type, false, 0, 0)
        }
        referenceBuffer(layout.indices, gl.ELEMENT_ARRAY_BUFFER)
        gl.uniform3fv(program.uniforms.origin, draw.origin.map((value, i) => value - camera.eyeOrigin[i]))
        gl.drawElements(gl.TRIANGLES, layout.indices.length, gl.UNSIGNED_SHORT, 0)
      }
      const pixels = samePixels(candidate, read()); assert(pixels.differentBytes === 0, 'Complete pipeline differs from frozen visible geometry')
      reference.destroy(); references.pop(); draw()
      const bad = {key: 'invalid-image', kind: 'texture', bytes: 4, width: 1, height: 1,
        imageRequest: {source, key: 'invalid-image', url: '/invalid.jpg', maxBytes: 96,
          limits: {maximumBytes: 96, maximumDimension: 1, maximumPixels: 1, expectedWidth: 1, expectedHeight: 1}}}
      const badDraws = specs[0].draws.map(draw => ({...draw, bindings: draw.bindings.map(binding => ({...binding, texture: bad.key}))}))
      const badSpec = {id: 'failed-image', source, draws: badDraws, resources: rowsFor(badDraws, bad)}; trusted.add(badSpec)
      const failed = observe(pipeline.stageCut(badSpec).promise)
      await until(() => failed.settled, draw)
      assert(failed.error && pipeline.stats().displayedCut === 'cut-2', 'Invalid JPEG replaced valid displayed coverage')
      draw(); assert(samePixels(candidate, read()).differentBytes === 0, 'Failed candidate changed the displayed pixels')
      assert(backend === 'bitmap' ? nativeFailures === 1 : hal.stats().uploadFailures === 1, 'Expected real pixel failure did not reach its boundary')
      const beforeLoss = hal.stats(), loss = gl.getExtension('WEBGL_lose_context')
      if (beforeLoss.retirementMode !== 'blocking-pressure-fallback')
        assert(beforeLoss.blockingFinishes === 0, 'Normal GL handoff used blocking finish instead of asynchronous receipts')
      assert(loss, 'Context-loss test unavailable'); loss.loseContext()
      await until(() => pipeline.stats().surfaceLost)
      await until(() => {
        const stats = pipeline.stats()
        // Context loss invalidates GL/image jobs, not the deliberately cached
        // bounded encoded-response bytes owned by this still-active source.
        return stats.gpuBytes === 0 && stats.imageEntries === 0 && stats.surfacePlanning === 0 &&
          stats.inputBytes === stats.residentBytes + decoder.baseBytes
      })
      loss.restoreContext(); await until(() => !pipeline.stats().surfaceLost)
      hal.setViewport(canvas.width, canvas.height); gl.disable(gl.DITHER)
      // The current capture owner explicitly restages its retained immutable
      // root/current specs. Automatic runtime reconstruction is a later gate.
      await publish(specs[0], true); await publish(specs[3]); draw()
      assert(samePixels(candidate, read()).differentBytes === 0, 'Restored GL epoch changed the pixels')
      assert(hal.stats().epoch > beforeLoss.epoch && leaseObservedAtUpload && imageUploads >= 2, 'Context/image ownership was not exercised')
      await pipeline.destroy(); await preparation.destroy()
      const stats = pipeline.stats(), renderer = hal.stats()
      assert(stats.peakGpuGeometryBytes > 0 && stats.peakGpuGeometryBytes <= maximumGpuBytes,
        'Geometry reservations were not included in the peak')
      for (const name of ['inputBytes', 'gpuBytes', 'gpuEntries', 'imageEntries', 'internalImageDemand', 'physicalInFlight',
        'surfacePlanning', 'surfacePreparing', 'surfacePendingUploads', 'surfacePendingRetirements', 'surfaceClosures'])
        assert(stats[name] === 0, 'Pipeline cleanup retained ' + name)
      assert(renderer.resources === 0 && renderer.completions === 0 && renderer.destroyed &&
        tasks.stats().pendingTasks === 0 && tasks.stats().pendingFrames === 0, 'GL/TaskRunner cleanup incomplete')
      if (renderer.retirementMode !== 'blocking-pressure-fallback')
        assert(renderer.blockingFinishes <= 8, 'Destroy performed a blocking finish per resource')
      report.cases.push({type, backend, tight, pixels, displays, maximumGpuBytes, peakGpuBytes: stats.peakGpuBytes,
        peakInputBytes: stats.peakInputBytes, fullCutResources: specs[3].resources.length, visibleDraws: inputs.referenceCuts[2].draws.length,
        preparationMs, fixtureLayouts: layouts.size, tasks: tasks.stats(), renderer, requests, imageUploads, nativeFailures,
        platformScope: backend === 'bitmap' ? 'Browser ImageBitmap' : 'Browser Image exercises Mini Program HAL; not WX device acceptance'})
    }
    report.status = 'passed'
  } catch (error) { report.status = 'failed'; report.error = error.stack || String(error) }
  finally {
    try {
      for (const reference of references) reference.destroy()
      for (const pipeline of pipelines) await pipeline.destroy()
      for (const tasks of fixtureTasks) await tasks.destroy()
      for (const gl of contexts) { const extension = gl.getExtension('WEBGL_lose_context'); if (extension) extension.loseContext() }
      report.cleanup = pipelines.every(pipeline => pipeline.stats().inputBytes === 0 && pipeline.stats().gpuBytes === 0)
    } catch (error) { report.status = 'failed'; report.cleanupError = error.stack || String(error) }
    document.getElementById('report').textContent = JSON.stringify(report)
    document.documentElement.dataset.terraStatus = report.status
  }
})()
