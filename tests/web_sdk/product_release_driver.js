'use strict'

const assert = require('assert')
const fs = require('fs')
const path = require('path')
const diagnosticsCopy = require('./diagnostics_copy_contract')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

// Sample the submitted framebuffer before Chromium discards it. The
// geographic marker in the foreground has fixed, known albedo. Read the
// real sky above the horizon without counting bright UI or labels.
async function environmentPixels(options) {
  const viewer = window.__terraProductDemo.viewer
  const hal = viewer.runtime.scene.pipeline.renderHAL, draw = hal.drawBatch, gl = hal.gl
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
  const data = new Uint8Array(w*h*4)
  let timer
  try {
    await new Promise((resolve,reject) => {
      timer = setTimeout(() => reject(Error('No environment frame submitted')), 4000)
      hal.drawBatch = function (frame, offscreen) {
        const ok = draw.call(this,frame,offscreen)
        if (ok && !offscreen) {
          gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data)
          resolve()
        }
        return ok
      }
      viewer.environment.setAtmosphere(options)
    })
  } finally { clearTimeout(timer); hal.drawBatch = draw }
  let disk = 0, red = 0, ground = 0, blue = 0, sky = 0, stars = 0
  for (let y = 0, i = 0; y < h; ++y) for (let x = 0; x < w; ++x, i += 4) {
    if (y > h*.65 && data[i] > 242 && data[i+1] > 230 && data[i+2] > 200) ++disk
    if (y > h*.9) {
      blue += data[i+2]; ++sky
      if (x>2 && x<w-3 && data[i] > Math.max(data[i-8],data[i+8])+36) ++stars
    }
    if (y > h*.18 && y < h*.4 && x > w*.4 && x < w*.6) { red += data[i]; ++ground }
  }
  return {disk, stars, groundRed:red/ground, skyBlue:blue/sky}
}

module.exports = async function ({evaluate, call, deadline, socket}) {
  const output = process.env.TERRA_PRODUCT_CASE_DIR
  const name = path.basename(output)
  const report = {name, steps: [], status: 'failed'}
  const viewer = 'window.__terraProductDemo.viewer'
  const point = '[116.5623,40.7486]'
  const mode = /^mode-(blue-marble|tianditu-img-c|ps-1k)-webgl([12])-(worker|direct)$/.exec(name)
  let loaded = false
  function browserEvent(event) {
    const {method, params} = JSON.parse(String(event.data))
    if (method === 'Page.loadEventFired') loaded = true
    if (method === 'Runtime.exceptionThrown') {
      const d = params.exceptionDetails
      report.errors.push({method, message: d.exception?.description || d.text})
    } else if (method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(params.type)) {
      report.errors.push({method, message: params.args.map(a => a.description ?? a.value).join(' ')})
    } else if (method === 'Log.entryAdded' && params.entry.level === 'error') {
      const {source, text, url} = params.entry
      // The offline server verifies the patch_not_found body for these
      // terminal terrain misses. Keep all other HTTP failures visible.
      if (source === 'network' && /\b404\b/.test(text) &&
          /^http:\/\/127\.0\.0\.1:\d+\/terra\/v1\/datasets\/globe\/(detail|patches)\/-?\d+\/-?\d+\/-?\d+$/.test(url))
        ++report.terrainBoundary404
      else report.errors.push({method, source, message: text, url})
    }
  }
  const probe = `(() => {
    if (!window.__terraProductDemo) return {error: document.querySelector('#error-banner:not([hidden])')?.textContent}
    const v = ${viewer}, s = v.getStatus(), scene = s.scene
    return {view: s.view, scene, submitted: s.renderer.draws.submitted, current: scene.coverage.current,
      physical: v.diagnostics.snapshot().resources.physicalInFlight, error: s.error,
      targetHeight: v.sampleRenderedSurface(${point}).heightMeters}
  })()`
  async function until(label, accept, timeout = 30000) {
    const end = Math.min(deadline, Date.now() + timeout)
    let state
    do {
      state = await evaluate(probe)
      if (state.error && !label.startsWith('HTTP failure')) throw Error(label + ': ' + state.error)
      if (accept(state)) { report.steps.push({label, state}); return state }
      await wait(100)
    } while (Date.now() < end)
    throw Error(label + ' timed out: ' + JSON.stringify(state))
  }
  async function screenshot(label) {
    const clip = await evaluate(`(() => {
      const b = document.querySelector('canvas').getBoundingClientRect()
      return {x:b.x+b.width/2-20,y:b.y+b.height/2-20,width:40,height:40,scale:1}
    })()`)
    const result = await call('Page.captureScreenshot', {format:'png', fromSurface:true, clip})
    fs.writeFileSync(path.join(output, label + '.png'), Buffer.from(result.data, 'base64'))
    return result.data
  }
  async function fullFrame(label) {
    const result = await call('Page.captureScreenshot', {format:'png', fromSurface:true})
    fs.writeFileSync(path.join(output, label+'-page.png'),Buffer.from(result.data,'base64'))
  }
  const click = id => evaluate('document.getElementById(' + JSON.stringify(id) + ').click()')
  const present = s => s.scene && s.scene.coverage.available && s.submitted > 0
  try {
    report.browser = await evaluate('navigator.userAgent')
    if (mode) {
      const [, source, gl, execution] = mode
      const scene = source === 'ps-1k' ? 'planar' : 'globe'
      const url = new URL('/demo/' + scene + '/', await evaluate('location.origin'))
      url.searchParams.set('profile', 'desktop')
      if (scene === 'globe') url.searchParams.set('imagery', source)
      if (execution === 'direct') url.searchParams.set('execution', 'direct')
      if (gl === '1') url.searchParams.set('webgl', '1')
      report.target = {scene, source, execution, webgl: Number(gl), url: url.href}
      report.errors = []
      report.terrainBoundary404 = 0
      socket.addEventListener('message', browserEvent)
      await Promise.all(['Runtime.enable', 'Log.enable', 'Page.enable'].map(method => call(method)))
      loaded = false
      const navigation = await call('Page.navigate', {url: url.href})
      assert(!navigation.errorText, navigation.errorText)
      const end = Math.min(deadline, Date.now() + 30000)
      while (!loaded && Date.now() < end) await wait(50)
      assert(loaded, 'Demo did not load')
    }
    if (name === 'consumer') {
      await evaluate('mapReady.then(() => true)')
      let drawn = false
      const end = Date.now() + 30000
      while (Date.now() < end && !drawn) {
        drawn = await evaluate(`mapReady.then(({viewer}) => {
          const s = viewer.getStatus()
          return s.scene.coverage.available && s.renderer.draws.submitted > 0 &&
            performance.getEntriesByType('resource').some(e => e.name.includes('/imagery/'))
        })`)
        if (!drawn) await wait(100)
      }
      assert(drawn, 'Independent viewer did not draw the map with imagery')
      await screenshot('consumer')
      await fullFrame('consumer')
    } else {
      const a = await until('first map', present)
      report.webgl = await evaluate("document.querySelector('canvas').getContext('webgl2') ? 2 : 1")
      assert.strictEqual(report.webgl, mode ? report.target.webgl : name === 'globe-webgl1' ? 1 : 2)
      const targets = await call('Target.getTargets')
      report.workers = targets.targetInfos.filter(t => t.type === 'worker').map(t => t.url)
      const direct = mode ? report.target.execution === 'direct' : name === 'globe-direct'
      assert.strictEqual(report.workers.length, direct ? 0 : 1)
      if (mode) {
        // Chromium can leave TargetInfo.url empty for a running worker. The
        // fixture verifies the requested script and revision independently.
        report.displayed = await evaluate(`(() => {
          const v = ${viewer}, s = v.getStatus()
          return {scene: s.mode, source: s.imageryId, profile: s.profile, url: location.href,
            execution: v.runtime.core.worker instanceof Worker ? 'worker' : 'direct'}
        })()`)
        assert.deepStrictEqual(report.displayed, {scene: report.target.scene, source: report.target.source,
          profile: 'desktop', url: report.target.url, execution: report.target.execution})
      }
      report.graphics = await evaluate(`(() => {
        const canvas = document.querySelector('canvas'), gl=canvas.getContext('webgl2')||canvas.getContext('webgl')
        const info = gl.getExtension('WEBGL_debug_renderer_info')
        return {version:gl.getParameter(gl.VERSION),renderer:gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)}
      })()`)
      await screenshot('initial')
      await fullFrame('initial')
      if (['globe-worker','globe-direct','planar'].includes(name)) {
        report.copyContract = await diagnosticsCopy({evaluate,call})
        report.hud = report.copyContract.hud
      } else if (name === 'deployed-globe') {
        const panel = "document.getElementById('debug-panel')"
        assert(await evaluate(panel+'.hidden'), 'Diagnostics must start collapsed')
        await click('debug-toggle')
        report.hud = await evaluate(panel+'.textContent')
        assert(await evaluate('!'+panel+'.hidden') && report.hud.includes('CPU') && report.hud.includes('GPU'),
          'Expanded diagnostics did not report the managed pools')
        await click('debug-toggle')
        assert(await evaluate(panel+'.hidden'))
      }
      await evaluate(`(() => {
        const sample = {frames:0, gaps:0}
        function observe() {
          if (!${viewer}.getSceneState().coverage.available) ++sample.gaps
          ++sample.frames
          sample.handle = requestAnimationFrame(observe)
        }
        window.__coverageSample = sample
        observe()
      })()`)
      const pointer = await evaluate(`(() => {
        const b=document.querySelector('canvas').getBoundingClientRect()
        return {x:b.x+b.width*.45,y:b.y+b.height*.55}
      })()`)
      const inject = (type, data) => call('Input.dispatchMouseEvent', {type,...pointer,...data})
      await inject('mousePressed',{button:'left',buttons:1,clickCount:1})
      await inject('mouseMoved',{x:pointer.x+12,y:pointer.y+5,button:'left',buttons:1})
      await inject('mouseReleased',{x:pointer.x+12,y:pointer.y+5,button:'left',buttons:0,clickCount:1})
      await until('pointer drag', s => present(s) && JSON.stringify(s.view.target)!==JSON.stringify(a.view.target))
      for (const deltaY of [-48,-48,-48,24,24]) {
        await inject('mouseWheel',{deltaX:0,deltaY})
        await wait(17)
      }
      const wheeled = await until('wheel with reversal',s=>present(s)&&s.view.rangeMeters!==a.view.rangeMeters)
      await click('pan-right')
      const panned = await until('pan', s => present(s) && JSON.stringify(s.view.target) !== JSON.stringify(wheeled.view.target))
      await click('zoom-in')
      await until('zoom', s => present(s) && s.view.rangeMeters < panned.view.rangeMeters)
      await click('rotate-right')
      await until('rotate', s => present(s) && Math.abs(s.view.headingDegrees-a.view.headingDegrees)>5)
      await screenshot('moved')
      report.motionCoverage = await evaluate(`(() => {
        const s=window.__coverageSample
        cancelAnimationFrame(s.handle)
        return {frames:s.frames,gaps:s.gaps}
      })()`)
      assert(report.motionCoverage.frames > 1 && report.motionCoverage.gaps === 0, 'Map coverage lost during input')
      if (report.hud) {
        const labels = await evaluate("['inputSubmit','receivedSubmit'].map(k => TerraSiteI18n.t('demo.debug.' + k))")
        assert(labels.every(label => report.hud.includes(label + ' —')), 'Empty input window must not display 0 ms')
        report.inputClocks = await evaluate(`(() => {
          const {inputToSubmit: event, receivedToSubmit: received} = ${viewer}.diagnostics.snapshot().frameCoordinator
          return {event, received}
        })()`)
        const {event, received} = report.inputClocks
        assert(received.count > 0 && received.count === event.count && received.lastMs <= event.lastMs,
          'Merged input must retain matching event and listener times')
        await click('debug-toggle')
        try {
          const hud = await evaluate("document.getElementById('debug-text').textContent")
          assert(labels.every(label => hud.split('\n').some(line => line.startsWith(label + ' ') && line.endsWith(' ms'))),
            'Both input clocks must be visible after a gesture')
        } finally { await click('debug-toggle') }
      }
      if (!name.startsWith('deployed-') && name !== 'planar' && report.target?.scene !== 'planar') {
        await evaluate("document.getElementById('flight-destination').value='beijing'")
        if (name === 'globe-worker') await evaluate("fetch('/__fault/500',{method:'POST'}).then(r=>r.ok)")
        await click('flight-start')
        if (name === 'globe-worker') {
          for (const status of [500,404]) {
            if (status===404) {
              await evaluate("fetch('/__fault/404',{method:'POST'}).then(r=>r.ok)")
              await evaluate(`${viewer}.retryFailed()`)
            }
            await until('HTTP failure '+status, s => s.error && String(s.error).includes(String(status)) && s.scene.coverage.available)
          }
          await evaluate("fetch('/__fault/0',{method:'POST'}).then(r=>r.ok)")
          await evaluate(`${viewer}.retryFailed()`)
        }
        await until('camera arrived', s => present(s) && s.scene.camera.arrived &&
          Math.abs(s.view.target.longitudeDegrees-116.5623)<.001 && Math.abs(s.view.target.latitudeDegrees-40.7486)<.001)
        const localTerrain = s => present(s) && s.current && s.scene.revisions.desired===s.scene.revisions.presented &&
          Number.isFinite(s.targetHeight) && Math.abs(s.targetHeight-508)<20
        const arrivalDeadline = Date.now() + 30000
        await until('destination terrain', localTerrain)
        let fraction = 0
        do {
          const data = await screenshot('destination')
          fraction = await evaluate(`(async()=>{
            const img = new Image();img.src='data:image/png;base64,${data}';await img.decode()
            const c=document.createElement('canvas');c.width=img.width;c.height=img.height
            const ctx=c.getContext('2d');ctx.drawImage(img,0,0)
            const rgba=ctx.getImageData(0,0,c.width,c.height).data
            let marked=0
            for(let i=0;i<rgba.length;i+=4)if(rgba[i]>1.5*rgba[i+1]&&rgba[i]>1.5*rgba[i+2])++marked
            return marked/(c.width*c.height)
          })()`)
          if (fraction<.6) await wait(200)
        } while (fraction<.6 && Date.now()<arrivalDeadline)
        report.destinationMs=Date.now() - (arrivalDeadline-30000)
        report.destinationMarker=fraction
        assert(fraction>=.6 && Date.now()<=arrivalDeadline,'Destination imagery did not reach the known marker within 30 seconds')
        await fullFrame('destination')
        if (name === 'globe-worker') {
          const height = await evaluate(`${viewer}.queryTerrain(${point}, {maximumLevel:26, sampleSpacingMeters:10})`)
          assert(height.available && height.dataLevel>0 && Math.abs(height.heightMeters-508)<20, JSON.stringify(height))
          report.query = height
          assert(height.reasons.includes('no-data'), 'Known missing detail was not classified')
          const sample = await evaluate(`${viewer}.sampleTerrain(${point})`)
          assert(sample.status === 'available' && Math.abs(sample.heightMeters-508)<20, JSON.stringify(sample))
          report.sample = sample
          await evaluate(`${viewer}.camera.setTilt(76)`)
          await until('high tilt', s => localTerrain(s) && Math.abs(s.view.tiltDegrees-76)<.01)
          await evaluate(`${viewer}.imagery.setSource(TerraWebSdk.viewer.createTmsImagerySource({
            id:'mercator-4326',url:location.origin+'/reprojected/{z}/{x}/{y}.png',
            texture:{level_zero_columns:4,level_zero_rows:2,minimum_level:0,maximum_level:0,crs:'EPSG:4326'}}))`)
          await until('new source', s => localTerrain(s) && s.physical===0)
          await screenshot('new-source')
          await evaluate(`new Promise((resolve,reject)=>{
            const c=document.querySelector('canvas'),gl=c.getContext('webgl2')||c.getContext('webgl')
            const ext=gl.getExtension('WEBGL_lose_context');if(!ext) return reject(Error('Missing context loss extension'))
            c.addEventListener('webglcontextlost',()=>setTimeout(()=>ext.restoreContext(),50),{once:true})
            c.addEventListener('webglcontextrestored',resolve,{once:true});ext.loseContext()
          }).then(()=>true)`)
          await until('restored destination', localTerrain)
          await screenshot('restored')
          await evaluate(`${viewer}.pause()`); assert(await evaluate(`${viewer}.getStatus().paused`))
          await evaluate(`${viewer}.resume()`)
          await click('rotate-left')
          await until('interaction after restore', s => present(s) && s.current && Math.abs(s.view.headingDegrees)>1)
        }
        if (name.startsWith('globe-')) {
          await click('observe-sun')
          await until('observe sun', s => present(s) && s.current && s.scene.settled &&
            Math.abs(s.view.rangeMeters-30000)<1 && s.view.tiltDegrees>=79.9)
          await fullFrame('sun')
          const capture = options => evaluate('('+environmentPixels+')('+JSON.stringify(options)+')')
          const e = report.environment = {}
          e.horizon = await capture({})
          e.unlit = await capture({sunEnabled:false})
          e.default = await capture({sunEnabled:true,sunAzimuthDegrees:135,sunZenithDegrees:35})
          await fullFrame('default-light')
          e.day = await capture({sunEnabled:true,sunZenithDegrees:0})
          await fullFrame('day')
          e.fog = await capture({fogEnabled:true})
          e.night = await capture({sunZenithDegrees:115,fogEnabled:false})
          assert(e.horizon.disk>=8 && !e.unlit.disk,'Observe Sun did not show a switchable solar disk')
          assert(e.day.groundRed>e.night.groundRed*1.6 && e.day.groundRed>e.unlit.groundRed*.8,
            'Local noon did not illuminate the terrain')
          assert(e.day.skyBlue>e.night.skyBlue+64,'The visible sky did not change from night to day')
          assert(!e.day.stars && !e.default.stars && e.night.stars>0,'Daylight must extinguish visible stars')
          assert(e.default.groundRed<e.unlit.groundRed && e.default.groundRed>e.night.groundRed,
            'Default lighting is indistinguishable from disabled lighting or night')
          assert(Math.abs(e.fog.groundRed-e.day.groundRed)>2,'The optional fog did not reach the terrain')
        }
      }
    }
    report.status='passed'
  } catch (err) { report.error=String(err) }
  finally {
    try {
      if (name === 'consumer') {
        report.cleanup = await evaluate(`mapReady.then(async ({viewer,destroy}) => {
          window.__terraCleanupSnapshot = () => viewer.diagnostics.snapshot()
          await destroy()
          const p=viewer.diagnostics.snapshot().resources
          return {cpu:p.cpuBytes,gpu:p.gpuBytes,requests:p.physicalInFlight,core:p.coreDrained}
        })`)
        assert.deepStrictEqual(report.cleanup,{cpu:0,gpu:0,requests:0,core:true})
      } else {
        await evaluate('if (window.__coverageSample) cancelAnimationFrame(window.__coverageSample.handle)')
        report.cleanup = await evaluate(`(async()=>{
          const v=${viewer}
          window.__terraCleanupSnapshot = () => v.diagnostics.snapshot()
          window.__terraProductDemo.destroy();await v.destroy()
          const p=v.diagnostics.snapshot().resources
          return {cpu:p.cpuBytes,gpu:p.gpuBytes,requests:p.physicalInFlight,core:p.coreDrained}
        })()`)
        assert.deepStrictEqual(report.cleanup,{cpu:0,gpu:0,requests:0,core:true})
      }
    } catch (err) {
      report.cleanupError = String(err)
      report.status = 'failed'
      try {
        // A pending destroy promise previously hid which resources still had an owner.
        // Take the snapshot in a separate command after the original deadline.
        report.cleanupDiagnostics = await evaluate('window.__terraCleanupSnapshot?.() ?? null')
      } catch (snapshotError) {
        report.cleanupDiagnosticsError = String(snapshotError)
      }
    }
    if (mode) {
      socket.removeEventListener('message', browserEvent)
      if (report.errors?.length) {
        report.status = 'failed'
        report.error ||= 'Browser errors: ' + JSON.stringify(report.errors[0])
      }
    }
    fs.writeFileSync(path.join(output,'case.json'),JSON.stringify(report,null,2))
    await evaluate('document.documentElement.dataset.terraEvidenceStatus='+JSON.stringify(report.status))
  }
}
