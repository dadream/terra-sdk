'use strict'

// Only used by the untimed flight witness. Replay the exact draw list passed
// to WebGL, then render the complete permanent roots from the very same eye.
function observeFlightCoverage(scene) {
  const pool = scene.pipeline, hal = pool.renderHAL, original = hal.drawBatch
  let submitted
  hal.drawBatch = function(frame, offscreen) {
    if (offscreen) return original.call(this, frame, offscreen)
    const drawn = original.call(this, frame)
    submitted = drawn ? frame : null
    return drawn
  }
  const samples = [], counts = new Map()
  const fractions = [.1, .3, .5, .7, .9]
  function sample(phase, progress, tick) {
    if (!phase.startsWith('measure-') || !Number.isFinite(progress)) return
    const index = counts.get(phase) || 0
    if (index >= fractions.length || progress < fractions[index]) return
    const plan = pool.displayedCut, root = pool.rootCut
    if (!submitted || !plan || !root) throw Error('Missing submitted flight surface')
    const rows = new Map()
    for (const owner of new Set([root, plan])) {
      if (owner.spec.source !== plan.spec.source) throw Error('Flight geometry source changed')
      owner.resolved.forEach((draw, i) => rows.set(draw, owner.spec.draws[i]))
    }
    function mask(draws, rootReference) {
      const descriptors = draws.map(draw => {
        if (!rows.has(draw)) throw Error('Unknown submitted terrain draw')
        return rows.get(draw)
      })
      const resolved = rootReference ? draws.map(draw => ({...draw, origin: draw.anchorOrigin.map(
        (coordinate, axis) => coordinate - (submitted.eyeOrigin?.[axis] || 0))})) : draws
      const displayedCut = {resolved, spec:{...plan.spec, draws:descriptors}}
      return window.coverageMask({frame:{...submitted, visible:()=>true}, imageryVersion:scene.imageryVersion,
        pipeline:{renderHAL:hal, gpuEntries:pool.gpuEntries, displayedCut}})
    }
    const actual = mask(submitted.draws, false), reference = mask(root.resolved, true)
    samples.push({phase, index, progress, tick, requested:fractions[index], cut:plan.spec.id,
      submittedDraws:submitted.draws.length, rootDraws:root.resolved.length, source:scene.imageryVersion,
      longitude:scene.view.longitude, latitude:scene.view.latitude, range:scene.view.range,
      yaw:scene.view.yaw, tilt:scene.view.tilt, targetHeight:scene.view.targetHeight,
      histogram:actual.histogram, mask:actual.png, rootMask:reference.png})
    counts.set(phase, index + 1)
  }
  return {sample, samples}
}
