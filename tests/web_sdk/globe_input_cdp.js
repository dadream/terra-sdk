// Used only by the bounded Chromium runner, whose finally owns browser cleanup.
// CDP dispatch enters the browser input path; the page verifies isTrusted.
module.exports = async function ({call, evaluate, deadline, onReady, now = Date.now,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms))}) {
  let probe
  while (now() < deadline) {
    probe = await evaluate('window.__terraInputProbe || null')
    if (probe && probe.ready) break
    const status = await evaluate('document.documentElement && document.documentElement.dataset.terraStatus')
    if (status === 'failed' || status === 'passed') throw Error('Input preparation did not reach motion')
    await sleep(50)
  }
  if (!probe || !probe.ready || now() + probe.durationMs + 1000 > deadline) throw Error('Input deadline exhausted')
  if (onReady) await onReady()
  let pressed = false
  try {
    await call('Input.dispatchMouseEvent', {type: 'mouseMoved', x: probe.x, y: probe.y})
    await call('Input.dispatchMouseEvent', {type: 'mousePressed', button: 'right', buttons: 2,
      clickCount: 1, x: probe.x, y: probe.y})
    pressed = true
    const start = now(), steps = 248, pending = []
    let failure, maximumAckMs = 0, ackMs = 0
    const send = event => {
      const sentAt = now()
      // Dispatch cadence is an input, independent of protocol round trips.
      // Preserve event time so queued browser work still counts as latency.
      pending.push(call('Input.dispatchMouseEvent', {...event, timestamp:sentAt / 1000}).then(() => {
        const elapsed = now() - sentAt
        ackMs += elapsed; maximumAckMs = Math.max(maximumAckMs, elapsed)
      }, error => { if (!failure) failure = error }))
    }
    for (let index = 1; index <= steps; ++index) {
      if (failure) throw failure
      if (now() > deadline) throw Error('Trusted input exceeded its deadline')
      const wait = start + probe.durationMs * index / steps - now()
      if (wait > 0) await sleep(wait)
      const progress = index / steps, leg = progress <= .5 ? progress * 2 : (1 - progress) * 2
      const eased = leg * leg * (3 - 2 * leg)
      send({type: 'mouseMoved', button: 'right', buttons: 2,
        x: probe.x + probe.distance * eased, y: probe.y})
    }
    send({type: 'mouseReleased', button: 'right', buttons: 0,
      clickCount: 1, x: probe.x, y: probe.y})
    const sentDurationMs = now() - start
    await Promise.all(pending)
    if (failure) throw failure
    pressed = false
    const delivery = {moves:steps,sentDurationMs,acknowledgedDurationMs:now()-start,
      averageAckMs:ackMs/pending.length,maximumAckMs}
    await evaluate('Object.assign(window.__terraInputProbe,'+JSON.stringify({delivery,done:true})+')')
  } finally {
    if (pressed) await call('Input.dispatchMouseEvent', {type: 'mouseReleased', button: 'right', buttons: 0,
      clickCount: 1, x: probe.x, y: probe.y})
  }
}
