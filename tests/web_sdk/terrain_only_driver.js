'use strict'

// Exercise the packaged globe, including its selector, URL, switching, credits
// and the absence of any imagery work when opened with imagery=none.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function sample() {
  const viewer = window.__terraProductDemo?.viewer
  const selector = document.getElementById('imagery-profile')
  if (!viewer || selector.disabled) return null
  const {imageryId, requestedImageryId, scene, view, error} = viewer.getStatus()
  const {resources} = viewer.diagnostics.snapshot()
  const canvas = document.getElementById('terra-canvas')
  return {imageryId, requestedImageryId, error, url:new URL(location.href).searchParams.get('imagery'),
    selected:selector.value, label:selector.selectedOptions[0]?.textContent,
    gl:canvas.getContext('webgl2') ? 2 : 1,
    worker:viewer.runtime.core.worker instanceof Worker,
    stable:scene.ready && scene.coverage.current && scene.terrain.targetMet && !viewer.runtime.scene.pipeline.fading,
    waiting:scene.waitingReasons, limits:scene.limitationReasons, imageError:scene.imagery.errorPixels,
    range:view.rangeMeters, credit:document.getElementById('attribution').textContent.trim(),
    textures:resources.gpuTextureBytes, geometry:resources.gpuGeometryBytes, decoding:resources.physicalDecodes,
    requests:performance.getEntriesByType('resource').map(r => new URL(r.name).pathname)
      .filter(p => p.includes('/imagery/')).length}
}

module.exports = async ({evaluate, call, deadline}) => {
  const dir = process.env.TERRA_PRODUCT_CASE_DIR
  const report = {status:'failed', views:[]}
  async function check(source, range) {
    const end = Math.min(deadline-10000, Date.now()+35000)
    let state
    do {
      await sleep(80)
      state = await evaluate('(' + sample + ')()')
      if (state?.error) throw Error(JSON.stringify(state))
      if (!state?.stable || state.imageryId !== source || state.requestedImageryId !== source ||
          range && Math.abs(range-state.range) > 1 || source === 'none' && state.textures) continue
      assert.equal(state.url,source)
      assert.equal(state.selected,source)
      assert(dir.includes('-webgl'+state.gl+'-'))
      assert.equal(state.worker,dir.endsWith('-worker'))
      assert(state.geometry > 0)
      if (source === 'none') {
        assert.equal(state.textures,0)
        assert.equal(state.decoding,0)
        assert.equal(state.credit,'')
        assert.equal(state.requests,0)
      } else {
        assert(state.textures > 0 && state.requests > 0)
        assert(state.credit.includes('天地图'))
        assert.match(state.label,source.endsWith('-w') ? /img_w.*EPSG:3857/ : /img_c.*EPSG:4490/)
      }
      report.views.push(state)
      return state
    } while (Date.now() < end)
    throw Error('Unsettled '+source+' '+JSON.stringify(state))
  }
  async function switchTo(name) {
    await evaluate(`(() => {
      performance.clearResourceTimings()
      const s=document.getElementById('imagery-profile')
      s.value=${JSON.stringify(name)}
      s.dispatchEvent(new Event('change',{bubbles:true}))
    })()`)
  }
  async function screenshot(label) {
    const shot = await call('Page.captureScreenshot',{format:'png',fromSurface:true})
    fs.writeFileSync(path.join(dir,label+'.png'),Buffer.from(shot.data,'base64'))
  }
  try {
    const first = await check('none')
    await screenshot('bare')
    const target = {longitudeDegrees:117.09897222222222,latitudeDegrees:36.20588888888889,heightMeters:0}
    const pose = {schema:'terra.view-state.v2',mode:'globe',target,rangeMeters:45000,tiltDegrees:0,headingDegrees:0}
    await evaluate('window.__terraProductDemo.viewer.camera.setView('+JSON.stringify(pose)+');true')
    await check('none',45000)
    for (const id of ['tianditu-img-c','tianditu-img-w','none','tianditu-img-w','none']) {
      await switchTo(id)
      await check(id,45000)
    }
    const home = {...pose,rangeMeters:first.range,target:{longitudeDegrees:116.4074,latitudeDegrees:39.9042,heightMeters:0}}
    await evaluate('window.__terraProductDemo.viewer.camera.setView('+JSON.stringify(home)+');true')
    await check('none',first.range)
    await screenshot('revisit')
    report.status='passed'
  } catch (error) { report.error = String(error) }
  finally {
    try {
      report.cleanup = await evaluate(`(async()=>{
        const {viewer,destroy} = window.__terraProductDemo
        await destroy(); await viewer.destroy()
        const r=viewer.diagnostics.snapshot().resources
        return {cpu:r.cpuBytes,gpu:r.gpuBytes,requests:r.physicalInFlight,core:r.coreDrained}
      })()`)
      assert.deepEqual(report.cleanup,{cpu:0,gpu:0,requests:0,core:true})
    } catch (error) { report.status='failed'; report.cleanupError=String(error) }
    fs.writeFileSync(path.join(dir,'case.json'),JSON.stringify(report,null,2)+'\n')
    await evaluate('document.documentElement.dataset.terraEvidenceStatus='+JSON.stringify(report.status))
  }
}
