'use strict'

function jointPixels(actual, reference, generation) {
  let roots = 0, covered = 0, missing = 0, wrongSource = 0
  for (let i = 0; i < actual.length; i += 4) {
    const drewGround = actual[i + 2] !== 0
    if (reference[i + 2]) {
      ++roots
      if (!drewGround) ++missing
    }
    if (drewGround) {
      ++covered
      if (actual[i + 1] !== generation + 1) ++wrongSource
    }
  }
  return {roots, covered, missing, wrongSource}
}

// Read back an independent mask after each real draw. Look up descriptors
// before renderFrame can publish a different cut or release the old owner.
function observeJointFlightCoverage(scene, currentFrame) {
  const pool = scene.pipeline, hal = pool.renderHAL, original = hal.drawBatch
  const samples = []
  let actual, reference

  function assertBindings(row, draw, source, generation) {
    const sets = [[row.bindings, draw.bindings]]
    if (draw.mix < 1) sets.push([row.previous || row.bindings, draw.previous || draw.bindings])
    for (const [keys, bindings] of sets) {
      if (keys.length !== 4 || bindings.length !== 4) throw Error('Unknown joint imagery binding layout')
      for (let i = 0; i < keys.length; ++i) {
        const key = keys[i].texture
        const entry = pool.gpuEntries.get(source.id + '/' + key)
        if (!entry || entry.handle !== bindings[i].texture)
          throw Error('Joint imagery descriptor does not match the submitted GPU texture')
        if (Number(key.split('/')[1]) !== generation)
          throw Error('Joint draw includes a different source generation')
      }
    }
  }

  function mask(frame, source, draws, descriptors, buffer) {
    const displayedCut = {resolved: draws, spec: {source, draws: descriptors}}
    return window.coverageMask({frame: {...frame, visible: () => true},
      pipeline: {renderHAL: hal, gpuEntries: pool.gpuEntries, displayedCut}}, false, buffer)
  }

  hal.drawBatch = function(frame, offscreen) {
    if (offscreen) return original.call(this, frame, offscreen)
    const sample = currentFrame()
    if (!sample.phase.startsWith('measure-')) return original.call(this, frame)
    const stage = pool.surfaceStage
    const root = pool.rootCut || (stage?.root && stage)
    const generation = scene.imageryVersion
    const rows = new Map()
    for (const owner of new Set([root, pool.displayedCut, stage, pool.flightCut])) {
      if (!owner?.resolved) continue
      owner.resolved.forEach((draw, i) => rows.set(draw, {source: owner.spec.source, row: owner.spec.draws[i]}))
    }
    const draws = frame.draws.slice()
    const submitted = original.call(this, frame)
    if (!submitted) return submitted
    if (!root?.resolved.length || !draws.length) throw Error('Missing submitted or permanent joint ground')
    const source = root.spec.source
    const descriptors = draws.map(draw => {
      const pair = rows.get(draw)
      if (!pair || pair.source !== source) throw Error('Unknown submitted joint terrain draw')
      assertBindings(pair.row, draw, source, generation)
      return pair.row
    })
    const roots = root.resolved.map(draw => ({...draw, origin: draw.anchorOrigin.map(
      (coordinate, axis) => coordinate - (frame.eyeOrigin?.[axis] || 0))}))
    const {drawingBufferWidth: width, drawingBufferHeight: height} = hal.gl
    if (actual?.length !== width * height * 4) {
      actual = new Uint8Array(width * height * 4)
      reference = new Uint8Array(actual.length)
    }
    mask(frame, source, draws, descriptors, actual)
    mask({...frame, rootDepthPrefix: 0}, source, roots, root.spec.draws, reference)
    samples.push({...sample, generation, width, height, draws: draws.length, rootDraws: roots.length,
      rootDepthPrefix: frame.rootDepthPrefix || 0, ...jointPixels(actual, reference, generation)})
    return submitted
  }
  return samples
}

