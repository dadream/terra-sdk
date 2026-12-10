'use strict'

// Live numerical preparation and Worker transfers feed FramePipeline here.
// Shared tables, layouts and Wasm growth credit belong to the same pipeline.
// This is not physical-device memory or a same-quality navigation benchmark.
void (async function () {
  const api = window.TerraWebSdk, report = {schema: 'terra.live-core-frame.v1', status: 'running', cases: [], cleanup: false}
  const pipelines = [], facades = [], runners = [], contexts = [], workers = []
  const assert = (value, message) => { if (!value) throw Error(message) }
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
  const observe = promise => {
    const state = {settled: false}
    promise.then(value => Object.assign(state, {settled: true, value}), error => Object.assign(state, {settled: true, error}))
    return state
  }
  const sha = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(value => value.toString(16).padStart(2, '0')).join('')
  async function until(check, pump = () => {}) {
    const began = performance.now()
    while (!check()) { assert(performance.now() - began < 30000, 'Live core pipeline stalled'); pump(); await frame() }
  }
  try {
    const wasm = await (await fetch('terra_batch.wasm')).arrayBuffer(); report.wasmSha256 = await sha(wasm)
    let expectedPixels = null
    for (const type of ['webgl', 'webgl2']) for (const mode of ['direct', 'worker']) {
      const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180; document.body.appendChild(canvas)
      const gl = canvas.getContext(type, {alpha: false, antialias: false, preserveDrawingBuffer: true})
      assert(gl, type + ' unavailable'); contexts.push(gl); gl.disable(gl.DITHER)
      const tasks = api.tasks.createBrowserTaskRunner(canvas); runners.push(tasks)
      let facade
      if (mode === 'direct') facade = new api.core.TerrainCoreFacade({tasks,
        core: await api.batchWasm.instantiate(wasm, {radius: 6378000, heightScale: .015625})})
      else {
        const worker = new Worker('worker.js'); workers.push(worker)
        facade = new api.workerCore.TerrainCoreWorkerFacade({worker, tasks}); await facade.ready
      }
      facades.push(facade)
      const hal = new api.renderHAL.WebGLRenderHAL(gl, {nowMs: () => performance.now()}); hal.setViewport(320, 180)
      const trusted = new WeakSet(), transport = api.transport.createBrowserTransport(window)
      const pipeline = new api.pipeline.FramePipeline({core: facade, tasks, transport, renderHAL: hal,
        imageDecoder: api.browserImage.createBrowserImageDecoder(window, {maximumConcurrent: 1}),
        maximumInputBytes: 2 * 1024 * 1024, maximumGpuBytes: 4 * 1024 * 1024, validateCut: spec => trusted.has(spec)})
      pipelines.push(pipeline)
      const source = pipeline.createSource('live-root-terrain'), base = {threshold: .1, budget: {topologyChanges: 0}}
      let current = await pipeline.exchangeCore({...base,
        camera: {width: 320, height: 180, longitude: 0, latitude: 0, range: 12756000}}).promise
      const roots = Array.from(current.requests).filter(row => row.kind === 1); assert(roots.length === 8, 'Missing root record requests')
      for (let first = 0; first < roots.length; first += 2) {
        const inputs = roots.slice(first, first + 2).map(row => ({...row, source,
          key: [row.kind, ...row.id].join('/'), url: '/records/' + [row.kind, ...row.id].join('_') + '.bin'}))
        current = await pipeline.exchangeCore(base, inputs).promise
        assert(current.statuses.every(status => status === 0), 'Funded record submission failed')
      }
      for (let i = 0; i < 20 && !current.capture; ++i) current = await pipeline.exchangeCore({...base, capture: true}).promise
      const capture = current.capture; assert(capture && capture.draws.length === 16, 'Incomplete live root capture')
      const shared = await api.layoutAssets.sharedTables(pipeline, source).promise, sharedBytes = shared.byteLength
      const layouts = new Map(), layoutLeases = []
      for (const draw of capture.draws) if (!layouts.has(draw.uvPattern)) {
        const plan = await api.layoutAssets.planLayout(pipeline, source, shared, draw.uvPattern).promise
        try {
          const lease = await api.layoutAssets.buildLayout(pipeline, source, plan, draw.uvPattern).promise
          layoutLeases.push(lease); layouts.set(draw.uvPattern, lease.value.buffers)
        } finally { plan.release() }
      }
      shared.release()
      const layoutBytes = [...layouts.values()].reduce((sum, layout) => sum + ['sources','weights','uv','cells','indices']
        .reduce((total, key) => total + layout[key].byteLength, 0), 0)
      assert(pipeline.stats().cpuResidentBytes === layoutBytes + sharedBytes, 'Shared layout ownership escaped the CPU budget')
      let releases = 0
      function specification(id) {
        const lease = capture.retain(), resources = new Map()
        function buffer(key, data, target = 'vertex') {
          if (!resources.has(key)) resources.set(key, {key, kind: 'buffer', target, bytes: data.byteLength,
            *prepare() { return {data} }})
          return key
        }
        const draws = capture.draws.map(draw => {
          const layout = layouts.get(draw.uvPattern), quote = facade.geometryQuote(layout)
          const position = 'position/' + [draw.level, ...draw.id, draw.fragment, draw.heightRevision, draw.uvPattern].join('/')
          resources.set(position, {key: position, kind: 'buffer', target: 'vertex', bytes: quote.bytes,
            workspaceBytes: quote.workspaceBytes, prepare: () => facade.prepareGeometry(lease, draw.slot, layout)})
          return {positions: position, uv: buffer('uv/' + draw.uvPattern, layout.uv),
            cell: buffer('cell/' + draw.uvPattern, layout.cells), indices: buffer('index/' + draw.uvPattern, layout.indices, 'index'),
            count: layout.indices.length, vertexCount: layout.uv.length / 2, cellType: 'uint8', origin: draw.origin,
            bindings: [0,1,2,3].map(index => ({texture: 'jpeg', rect: [.5,.5,(index % 2) * .5,(index >> 1) * .5]}))}
        })
        resources.set('jpeg', {key: 'jpeg', kind: 'texture', bytes: 256 * 256 * 4, width: 256, height: 256,
          imageRequest: {source, key: 'jpeg', url: '/tile.jpg', maxBytes: 32768,
            limits: {maximumBytes: 32768, maximumDimension: 256, maximumPixels: 65536, expectedWidth: 256, expectedHeight: 256}}})
        const spec = {id, source, cpuAssets: layoutLeases, resources: [...resources.values()], draws, release() { ++releases; lease.release() }}
        trusted.add(spec); return spec
      }
      const cameraFrame = {projectionView: current.camera.projectionView, cameraPosition: current.camera.position}
      const depth = api.depth.depthEncoding(cameraFrame, true)
      const camera = {projection: api.depth.projectionMatrix(cameraFrame, depth), eyeOrigin: current.camera.position,
        logDepth: depth.factor, cull: 'cw', clearColor: [.01,.02,.03,1]}
      async function publish(id) {
        const result = observe(pipeline.stageCut(specification(id), {root: true}).promise)
        await until(() => result.settled, () => pipeline.renderFrame(camera))
        if (result.error) throw result.error
        assert(result.value === id, 'Live cut was not atomically published')
      }
      const pixels = () => {
        pipeline.renderFrame(camera)
        const data = new Uint8Array(canvas.width * canvas.height * 4)
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, data)
        assert(gl.getError() === gl.NO_ERROR, 'Live terrain GL error'); return data
      }
      await publish('root'); const first = pixels()
      let colored = 0
      for (let at = 0; at < first.length; at += 4) if (first[at] > 16 || first[at + 1] > 16 || first[at + 2] > 16) ++colored
      assert(colored > 1000, 'Live terrain image is blank')
      if (!expectedPixels) expectedPixels = first
      else assert(first.every((value, i) => value === expectedPixels[i]), 'Live Direct/Worker/WebGL pixels differ')
      const loss = gl.getExtension('WEBGL_lose_context'); assert(loss, 'Context loss extension missing')
      loss.loseContext(); await until(() => pipeline.stats().surfaceLost)
      await until(() => pipeline.stats().surfacePlans === 0)
      assert(facade.stats().captures === 1 && releases === 1, 'Context loss invalidated the independent numeric capture owner')
      loss.restoreContext(); await until(() => !pipeline.stats().surfaceLost)
      hal.setViewport(320, 180); gl.disable(gl.DITHER)
      await publish('restored'); const restored = pixels()
      assert(restored.every((value, i) => value === first[i]), 'Restored live capture differs')
      capture.release()
      for (const lease of layoutLeases) lease.release()
      const before = pipeline.stats()
      await pipeline.destroy()
      const after = pipeline.stats()
      assert(after.inputBytes === 0 && after.cpuBytes === 0 && after.coreArenaBytes === 0 && after.gpuBytes === 0 && after.coreJobs === 0 && after.corePhysicalJobs === 0 &&
        facade.stats().closed && facade.stats().captures === 0 && tasks.stats().pendingTasks === 0 && tasks.stats().pendingFrames === 0,
      'Live pipeline cleanup retained ownership')
      assert(releases === 2 && hal.stats().resources === 0 && hal.stats().completions === 0, 'Live GL/capture cleanup incomplete')
      report.cases.push({type, mode, pixelSha256: await sha(first), coloredPixels: colored, rootFragments: capture.draws.length,
        peakInputBytes: before.peakInputBytes, peakCpuBytes: before.peakCpuBytes, coreArenaBytes: before.coreArenaBytes,
        peakGpuBytes: before.peakGpuBytes, maximumAtomicMs: tasks.stats().maximumAtomicMs,
        managedLayoutBytes: layoutBytes, managedSharedBytes: sharedBytes, peakCpuResidentBytes: before.peakCpuResidentBytes,
        core: facade.stats(), pipeline: after})
    }
    // Destroy before the asynchronous Worker module/Wasm load can complete.
    const earlyCanvas = document.createElement('canvas'), earlyTasks = api.tasks.createBrowserTaskRunner(earlyCanvas)
    runners.push(earlyTasks)
    const earlyWorker = new Worker('worker.js'); workers.push(earlyWorker)
    const early = new api.workerCore.TerrainCoreWorkerFacade({worker: earlyWorker, tasks: earlyTasks}); facades.push(early)
    await early.destroy(); await earlyTasks.destroy()
    assert(early.stats().closed && early.stats().stopReceipt === 'drain', 'Worker startup stop was lost')
    report.earlyWorkerStop = true; report.status = 'passed'
  } catch (error) { report.status = 'failed'; report.error = error.stack || String(error) }
  finally {
    try {
      for (const pipeline of pipelines) await pipeline.destroy()
      for (const facade of facades) await facade.destroy()
      for (const tasks of runners) await tasks.destroy()
      for (const worker of workers) worker.terminate()
      for (const gl of contexts) { const loss = gl.getExtension('WEBGL_lose_context'); if (loss) loss.loseContext() }
      report.cleanup = facades.every(facade => facade.stats().closed) &&
        pipelines.every(pipeline => pipeline.stats().cpuBytes === 0 && pipeline.stats().gpuBytes === 0)
    } catch (error) { report.status = 'failed'; report.cleanupError = error.stack || String(error) }
    document.getElementById('report').textContent = JSON.stringify(report)
    document.title = 'terra-lightweight-' + report.status
    document.documentElement.dataset.terraStatus = report.status
  }
})()
