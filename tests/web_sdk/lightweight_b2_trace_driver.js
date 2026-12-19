'use strict'

const traceRenderer = require('../benchmarks/web_performance/renderer_trace')
const fs = require('node:fs')
const path = require('node:path')

module.exports = async options => {
  const {evaluate, deadline} = options
  const wait = () => new Promise(resolve => setTimeout(resolve, 100))
  let ready = false
  while (!ready) {
    if (Date.now() >= deadline) throw Error('B2 replay did not initialize')
    try { ready = await evaluate("typeof window.startB2TraceReplay === 'function'") }
    catch (error) { if (!/execution context/i.test(error.message)) throw error }
    if (!ready) await wait()
  }
  const replay = async () => {
    await evaluate('window.startB2TraceReplay(); true')
    while (!await evaluate("['passed','failed'].includes(document.documentElement.dataset.terraStatus)")) {
      if (Date.now() >= deadline) throw Error('B2 traced replay did not finish')
      await wait()
    }
  }
  if (process.env.TERRA_PROFILE_RENDERER_ALLOCATIONS !== '1') return traceRenderer(options, replay)
  // Diagnostic only. Include temporary objects already collected during
  // replay, and keep the profile separate from the normal renderer trace.
  await options.call('HeapProfiler.startSampling', {samplingInterval: 16384,
    includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true})
  try {
    await traceRenderer(options, replay)
  } finally {
    const {profile} = await options.call('HeapProfiler.stopSampling')
    fs.writeFileSync(path.join(process.env.TERRA_PERFORMANCE_OUTPUT, 'renderer.heapprofile'),
      JSON.stringify(profile), {flag:'wx'})
  }
}
