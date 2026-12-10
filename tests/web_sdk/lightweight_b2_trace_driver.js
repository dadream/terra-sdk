'use strict'

const traceRenderer = require('../benchmarks/web_performance/renderer_trace')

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
  await traceRenderer(options, async () => {
    await evaluate('window.startB2TraceReplay(); true')
    while (!await evaluate("['passed','failed'].includes(document.documentElement.dataset.terraStatus)")) {
      if (Date.now() >= deadline) throw Error('B2 traced replay did not finish')
      await wait()
    }
  })
}
