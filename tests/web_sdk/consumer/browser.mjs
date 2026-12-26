const check = (ok, msg) => { if (!ok) throw Error(msg) }
const view = longitudeDegrees => ({schema:'terra.view-state.v2', mode:'globe',
  rangeMeters:2500000, headingDegrees:0, tiltDegrees:0,
  target:{longitudeDegrees, latitudeDegrees:25, heightMeters:0}})

async function checkFrame(viewer, gl, lon, host) {
  const until = performance.now() + 15000
  while (performance.now() < until) {
    await new Promise(requestAnimationFrame)
    const status = viewer.getStatus()
    check(!status.scene.error, status.scene.error)
    if (status.imageryId !== 'fixture' || !status.scene.coverage.current || !status.scene.settled) continue
    check(status.imageryAttribution === 'Fixture imagery', 'Attribution mismatch')
    const hit = viewer.pickGround({x:128, y:80})
    if (!hit || Math.abs(hit.longitudeDegrees - lon) > .5) continue
    check(hit.source === (host === 'terrain' ? 'rendered-surface' : 'reference-sphere'),
      'Unexpected terrain type ' + hit.source)
    const rgba = new Uint8Array(4)
    gl.readPixels(128,80,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba)
    check(gl.getError() === gl.NO_ERROR && rgba[1] > 130 && rgba[0] < 100, 'Incorrect image ' + rgba)
    return {longitude:hit.longitudeDegrees, rgba:[...rgba], source:hit.source, height:hit.heightMeters}
  }
  throw Error('No rendered frame for requested camera ' + JSON.stringify(viewer.getSceneState()))
}

async function exercise(sdk, host, mode) {
  const canvas = document.querySelector('#app canvas')
  const gl = canvas.getContext('webgl2', {preserveDrawingBuffer:true})
  check(gl, 'WebGL2 missing')
  let viewer, binding
  try {
    const terrain = host === 'terrain' ? {serviceOrigin:location.origin,
      manifestPath:'/terra/v1/datasets/globe/manifest', terrainDataMaxLevel:0} : {terrain:false}
    const options = {canvas, gl, mode:'globe', ...terrain, viewport:{width:256,height:160,devicePixelRatio:1},
      profile:'desktop', initialView:view(20), atmosphere:{enabled:false},
      imagery:sdk.createXyzImagerySource({id:'fixture', maximumLevel:8, attribution:'Fixture imagery',
        url:location.origin + '/tiles/{z}/{x}/{y}.png'})}
    if (host === 'iife') Object.assign(options, {wasmUrl:'./terra_sdk.wasm', workerUrl:'./terra_worker.js'})
    if (mode === 'direct') options.workerUrl = null
    if (mode === 'cdn') {
      const port = Number(new URL(location.href).searchParams.get('cdn'))
      Object.assign(options, {workerUrl:'./bootstrap.js', wasmUrl:'http://127.0.0.1:' + port + '/cdn/terra_sdk.wasm'})
    }
    viewer = await sdk.TerraViewer.create(options)
    binding = sdk.bindInteraction(viewer, canvas)
    const initial = await checkFrame(viewer, gl, 20, host)
    viewer.camera.setView(view(35))
    const moved = await checkFrame(viewer, gl, 35, host)
    return {host, mode, initial, moved}
  } finally {
    binding?.destroy()
    if (viewer) {
      await viewer.destroy()
      const resources = viewer.diagnostics.snapshot().resources
      check(resources.coreDrained && !resources.gpuBytes && !resources.cpuBytes, 'Viewer resources leaked')
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}

async function checkFailedStarts(sdk) {
  const cases = [
    [{workerUrl:null, wasmUrl:'./missing.wasm?token=DO_NOT_ECHO'}, /Wasm.*404/i],
    [{wasmUrl:'./incompatible.wasm?token=DO_NOT_ECHO'}, /Unsupported terrain batch ABI/],
    [{workerUrl:'./incompatible-worker.js?token=DO_NOT_ECHO'}, /Unsupported numeric worker protocol/]
  ]
  const observed = []
  for (const [overrides, expected] of cases) {
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2')
    let viewer
    try {
      viewer = await sdk.TerraViewer.create({canvas, gl, terrain:false, mode:'globe',
        viewport:{width:256,height:160,devicePixelRatio:1}, ...overrides,
        imagery:sdk.createXyzImagerySource({id:'error',url:location.origin+'/tiles/{z}/{x}/{y}.png'})})
      throw Error('Invalid initialization unexpectedly succeeded')
    } catch (error) {
      check(error.code === 'initialization_failed' && expected.test(error.message)
        && !error.message.includes('DO_NOT_ECHO'), 'Unexpected startup error: ' + error.code +
          ' ' + String(error.message).replace(/\?.*/, ''))
      observed.push(error.message)
    } finally {
      if (viewer) await viewer.destroy()
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
  return observed
}

export async function run(sdk, hosts) {
  const report = {status:'running', cases:[]}
  try {
    const app = document.getElementById('app')
    for (const [host, mount] of Object.entries(hosts)) {
      for (const mode of host === 'esm' ? ['worker','direct','cdn'] : ['worker','direct']) {
        const unmount = mount(app)
        try {
          report.cases.push(await exercise(sdk,host,mode))
        } finally {
          unmount()
        }
        check(!app.querySelector('canvas'), 'Canvas leaked after unmount')
      }
      if (host === 'esm') report.failedStarts = await checkFailedStarts(sdk)
    }
    report.status = 'passed'
  } catch (error) {
    report.status = 'failed'
    report.error = error.stack || String(error)
  } finally {
    document.getElementById('report').textContent = JSON.stringify(report)
    document.documentElement.dataset.terraStatus = report.status
  }
}
