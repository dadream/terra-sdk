'use strict'

void (async () => {
  const api = window.TerraWebSdk, cases = [], report = {schema: 'terra.navigation-gl.v1', cases, cleanup: false}
  const scenes = [], runners = [], facades = [], contexts = [], workers = []
  const assert = (ok, reason) => { if (!ok) throw Error(reason) }
  const camera = {width: 320, height: 180, longitude: 0, latitude: 0, range: 12756000}
  const imagery = {kind: 'global-geodetic', id: 'fixture', level_zero_columns: 2, level_zero_rows: 1,
    bounds: [[-180, -90], [180, 90]], origin: 'top-left', minimum_level: 0, maximum_level: 0,
    matrix_level_offset: 0, tile_size: 256}
  function event(hal, lost) {
    return new Promise(resolve => { const off = hal.onContextChange(state => { if (state.lost === lost) { off(); resolve() } }) })
  }
  async function pixels(scene, gl) {
    scene.pipeline.renderFrame(scene.frame)
    const bytes = new Uint8Array(camera.width * camera.height * 4)
    gl.readPixels(0, 0, camera.width, camera.height, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
    assert(gl.getError() === gl.NO_ERROR && bytes.some((v, i) => i % 4 === 0 && v > 24), 'Missing real globe pixels')
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join('')
  }
  try {
    const wasm = await (await fetch('terra_batch.wasm')).arrayBuffer(), hashes = new Set()
    for (const type of ['webgl', 'webgl2']) for (const mode of ['direct', 'worker']) {
      const canvas = document.createElement('canvas')
      canvas.width = camera.width; canvas.height = camera.height; document.body.appendChild(canvas)
      const gl = canvas.getContext(type, {antialias: false, alpha: false, preserveDrawingBuffer: true})
      assert(gl, type + ' unavailable'); contexts.push(gl)
      const tasks = api.tasks.createBrowserTaskRunner(canvas); runners.push(tasks)
      const hal = new api.renderHAL.WebGLRenderHAL(gl, {nowMs: () => performance.now()})
      let core
      if (mode === 'worker') {
        const worker = new Worker('worker.js'); workers.push(worker)
        core = new api.workerCore.TerrainCoreWorkerFacade({worker, tasks}); facades.push(core); await core.ready
      } else {
        core = new api.core.TerrainCoreFacade({tasks, core: await api.batchWasm.instantiate(wasm, {radius: 6378000, heightScale: .015625})})
        facades.push(core)
      }
      const errors = [], counts = {root: 0, image: 0, frames: 0}
      const http = api.transport.createBrowserTransport(window)
      const scene = new api.scene.TerrainScene({tasks, core, renderHAL: hal, manifest: {datasetId: 'globe', transform: 'cylindrical', radius: 6378000},
        imagery, maximumTileBytes: 32768, maximumInputBytes: 4 * 1048576, maximumGpuBytes: 4 * 1048576,
        transport: {fetch(url, options) { if (url.startsWith('/records/')) ++counts.root; else ++counts.image; return http.fetch(url, options) }},
        recordUrl: row => '/records/' + [row.kind, ...row.id].join('_') + '.bin', tileUrl: () => '/tile.jpg',
        imageDecoder: api.browserImage.createBrowserImageDecoder(window, {maximumConcurrent: 1}),
        onState: status => { if (status.error) errors.push(status.error.message) }, onFrame: () => ++counts.frames})
      scenes.push(scene)
      scene.setView(camera, .2, {topologyChanges: 0, requestFrontier: 0})
      assert(await scene.whenIdle() === 'settled' && !errors.length, JSON.stringify(errors))
      assert(counts.root === 8 && counts.image === 2 && counts.frames > 0, 'Unexpected root/imagery demand')
      const original = await pixels(scene, gl); hashes.add(original)
      const loss = gl.getExtension('WEBGL_lose_context')
      const lost = event(hal, true); loss.loseContext(); await lost
      await new Promise(resolve => requestAnimationFrame(resolve))
      const restored = event(hal, false); loss.restoreContext(); await restored; await scene.whenIdle()
      assert(await pixels(scene, gl) === original && counts.root === 8 && counts.image === 2, 'Restore lost coverage or fetched permanent roots again')
      scene.setImagerySource({...imagery, id: 'second'}, () => '/tile.jpg?second')
      await scene.whenIdle()
      assert(counts.image === 4 && await pixels(scene, gl) === original, 'Source switch did not install the complete new root')
      const before = scene.pipeline.stats()
      await scene.destroy()
      assert(!errors.length && core.stats().closed && !scene.pipeline.stats().cpuBytes && !scene.pipeline.stats().gpuBytes, JSON.stringify(errors))
      cases.push({type, mode, pixelSha256: original, counts, peakCpuBytes: before.peakCpuBytes, peakGpuBytes: before.peakGpuBytes})
    }
    assert(hashes.size === 1, 'Platform pixel parity failed')
    report.status = 'passed'
  } catch (error) { report.status = 'failed'; report.error = error.stack || String(error) }
  finally {
    try {
      for (const scene of scenes) await scene.destroy()
      for (const core of facades) await core.destroy()
      for (const runner of runners) await runner.destroy()
      for (const worker of workers) worker.terminate()
      for (const gl of contexts) { const ext = gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext() }
      report.cleanup = facades.every(core => core.stats().closed)
    } catch (error) { report.status = 'failed'; report.cleanupError = String(error) }
    document.getElementById('report').textContent = JSON.stringify(report)
    document.title = 'terra-lightweight-' + report.status; document.documentElement.dataset.terraStatus = report.status
  }
})()
