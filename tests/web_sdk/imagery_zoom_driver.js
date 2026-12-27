'use strict'

// Compare source matrices, including the proxy's zero-based img_c route.
// GET only, so the request count is independent of the batch transport.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const target = {longitudeDegrees:117.09897222222222, latitudeDegrees:36.20588888888889, heightMeters:0}

function sample() {
  const v = window.__terraProductDemo?.viewer
  if (!v) return null
  const status = v.getStatus(), {scene, view, viewport} = status
  const {coherence, errorPixels, targetPixels} = scene.imagery
  const active = v.runtime.scene
  return {range:view.rangeMeters, viewport, source:status.imageryId, error:status.error,
    execution:v.runtime.core.worker instanceof Worker ? 'worker' : 'direct',
    current:scene.coverage.current && !active.imageryWork && !active.pipeline.fading,
    ready:scene.ready && scene.terrain.targetMet, coherence, errorPixels, targetPixels}
}

module.exports = async ({evaluate, call, deadline}) => {
  const dir = process.env.TERRA_PRODUCT_CASE_DIR
  const source = await evaluate('new URLSearchParams(location.search).get("imagery")')
  const offset = source === 'esri-world-imagery' ? 0 : 1
  const report = {status:'failed', source, steps:[]}
  async function settle(range) {
    const end = Math.min(deadline - 10000, Date.now() + 40000)
    let row
    do {
      await delay(60)
      row = await evaluate('(' + sample + ')()')
      if (row?.error) throw Error(JSON.stringify(row))
      if (row?.current && row.ready && (!range || Math.abs(row.range-range) < .01)) {
        assert.equal(row.source, source)
        assert(dir.endsWith('-' + row.execution))
        assert(row.coherence.coherent && row.coherence.measured)
        assert(row.errorPixels > 0 && row.errorPixels <= row.targetPixels && row.targetPixels === 1.25)
        return row
      }
    } while (Date.now() < end)
    throw Error('Zoom failed to settle at ' + range + ' ' + JSON.stringify(row))
  }
  try {
    const {viewport} = await settle()
    const size = await evaluate('({width:innerWidth,height:innerHeight})')
    await call('Emulation.setDeviceMetricsOverride', {width:size.width + 1919 - viewport.width,
      height:size.height + 936 - viewport.height, deviceScaleFactor:1, mobile:false})
    await evaluate('performance.setResourceTimingBufferSize(10000)')
    for (const rangeMeters of [45000,6000,5000,4500,4000,3000,6000]) {
      const pose = {schema:'terra.view-state.v2', mode:'globe', target, rangeMeters, tiltDegrees:0, headingDegrees:0}
      await evaluate('performance.clearResourceTimings();window.__terraProductDemo.viewer.camera.setView(' +
        JSON.stringify(pose) + ');true')
      const row = await settle(rangeMeters)
      const urls = await evaluate("performance.getEntriesByType('resource').map(r=>new URL(r.name).pathname)")
      const counts = row.requests = {}
      for (const url of new Set(urls)) {
        const m = /\/imagery\/(?:tianditu\/img-[cw]|aerial\/[\w-]+)\/(\d+)\/\d+\/\d+(?:\.jpg)?$/.exec(url)
        if (!m) continue
        const z = +m[1] + (source === 'tianditu-img-c' ? 1 : 0)
        counts[z] = (counts[z] || 0) + 1
      }
      report.steps.push(row)
      if (rangeMeters !== 4000) continue
      const png = await call('Page.captureScreenshot', {format:'png', fromSurface:true})
      fs.writeFileSync(path.join(dir,'mixed.png'), Buffer.from(png.data,'base64'))
      assert.deepEqual([row.viewport.width,row.viewport.height], [1919,936])
      assert.equal(row.coherence.minimumLevel + offset, 16)
      assert.equal(row.coherence.maximumLevel + offset, 17)
      // Warm step previously fetched 194 distinct Z17 tiles per Mercator source.
      const total = Object.values(counts).reduce((a,b) => a + b, 0)
      assert(counts[17] > 0 && total < 194 * .75, JSON.stringify(counts))
      assert(Object.keys(counts).every(z => +z <= 17))
    }
    report.status = 'passed'
  } catch (error) { report.error = String(error) }
  finally {
    try {
      report.cleanup = await evaluate(`(async()=>{
        const {viewer,destroy} = window.__terraProductDemo
        await destroy(); await viewer.destroy()
        const r=viewer.diagnostics.snapshot().resources
        return {cpu:r.cpuBytes,gpu:r.gpuBytes,requests:r.physicalInFlight,core:r.coreDrained}
      })()`)
      assert.deepEqual(report.cleanup, {cpu:0,gpu:0,requests:0,core:true})
    } catch (error) { report.status = 'failed'; report.cleanupError = String(error) }
    fs.writeFileSync(path.join(dir,'case.json'), JSON.stringify(report,null,2) + '\n')
    await evaluate('document.documentElement.dataset.terraEvidenceStatus='+JSON.stringify(report.status))
  }
}
