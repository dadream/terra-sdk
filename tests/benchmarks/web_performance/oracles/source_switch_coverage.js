'use strict'

function verifyFirstSourceBindings(pipeline, displayed, source, generation) {
  const roots = {
    'blue-marble': '/terra/v1/imagery/blue-marble/',
    'tianditu-img-c': '/terra/v1/imagery/tianditu/img-c/'
  }
  const namespace = roots[source.identity]
  if (!namespace) throw Error('Unknown imagery source in switch witness')
  const prefix = 'imagery/' + generation + '/'
  const hal = pipeline.renderHAL
  const ready = new Set()
  for (const plan of new Set([displayed, pipeline.rootCut, pipeline.flightCut])) {
    if (plan?.spec.images !== source) continue
    for (const {key, imageRequest} of plan.spec.resources) {
      if (imageRequest?.source !== source || !key.startsWith(prefix) ||
          !new URL(imageRequest.url, location.origin).pathname.startsWith(namespace)) continue
      const entry = pipeline.gpuEntries.get(plan.spec.source.id + '/' + key)
      const resource = entry?.available && hal.resources.get(entry.handle)
      if (resource?.state === 'resident' && resource.kind === 'texture' && entry.handle.epoch === hal.epoch)
        ready.add(entry.handle)
    }
  }
  let bindings = 0, wrongBindings = 0
  for (const draw of displayed.visible) {
    for (const binding of draw.bindings.concat(draw.previous || [])) {
      ++bindings
      if (!ready.has(binding.texture)) ++wrongBindings
    }
  }
  return {draws: displayed.visible.length, bindings, wrongBindings}
}

