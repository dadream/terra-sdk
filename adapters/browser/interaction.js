const {monotonicNow} = require('../../sdk/js/diagnostics/timing')

// Optional DOM binding. Gesture semantics live in the portable interaction
// controller; an application supplies only its canvas, viewer and UI callback.
function bindInteraction(viewer, canvas, options = {}) {
  const now = options.now || monotonicNow, pointers = new Map(), listeners = []
  let closed = false
  const touchAction = canvas.style?.touchAction
  if (canvas.style) canvas.style.touchAction = 'none'
  const listen = (type, handler, settings) => {
    canvas.addEventListener(type, handler, settings)
    listeners.push(() => canvas.removeEventListener(type, handler, settings))
  }
  const time = (event, received) => Number.isFinite(event.timeStamp) && event.timeStamp >= 0 && event.timeStamp <= received
    ? event.timeStamp : received
  const point = event => {
    const rect = canvas.getBoundingClientRect()
    return {id: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top}
  }
  const packet = (event, receivedAtMs) => ({pointers: [...pointers.values()], timeMs: time(event, receivedAtMs), receivedAtMs})
  const start = () => { if (options.onStart) options.onStart() }
  listen('pointerdown', event => {
    if (closed || pointers.size >= 2) return
    const receivedAtMs = now()
    event.preventDefault(); start()
    canvas.setPointerCapture(event.pointerId)
    pointers.set(event.pointerId, point(event))
    if (pointers.size === 1) viewer.interaction.begin({...packet(event, receivedAtMs),
      mode: event.button === 2 || event.shiftKey ? 'look' : options.mode ? options.mode() : 'move'})
    else viewer.interaction.update(packet(event, receivedAtMs))
  })
  // A captured mouse can report its final coalesced position before the
  // browser's display-aligned pointermove. Keep pointermove as the fallback
  // for unsupported hosts, touch and pen. Never feed the same sample twice.
  const raw = new Map()
  function move(event) {
    if (!pointers.has(event.pointerId)) return
    const receivedAtMs = now()
    pointers.set(event.pointerId, point(event)); viewer.interaction.update(packet(event, receivedAtMs))
  }
  if (options.earlyMouse && 'onpointerrawupdate' in canvas) listen('pointerrawupdate', event => {
    if (event.pointerType !== 'mouse' || !event.buttons || !pointers.has(event.pointerId)) return
    raw.set(event.pointerId, {at: event.timeStamp, x: event.clientX, y: event.clientY})
    move(event)
  }, {passive:true})
  listen('pointermove', event => {
    const last = raw.get(event.pointerId)
    if (last && (event.timeStamp < last.at || event.clientX === last.x && event.clientY === last.y)) return
    raw.delete(event.pointerId)
    move(event)
  })
  const release = id => {
    raw.delete(id)
    pointers.delete(id)
    if (canvas.hasPointerCapture && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id)
  }
  listen('pointerup', event => {
    if (!pointers.has(event.pointerId)) return
    // Include the release position even when the host omitted its final move.
    const receivedAtMs = now(), previous = pointers.get(event.pointerId), final = point(event)
    if (previous.x !== final.x || previous.y !== final.y) {
      pointers.set(event.pointerId, final); viewer.interaction.update(packet(event, receivedAtMs))
    }
    release(event.pointerId); viewer.interaction.end(packet(event, receivedAtMs))
  })
  const cancel = () => {
    for (const id of [...pointers.keys()]) release(id)
    viewer.interaction.cancel()
  }
  listen('pointercancel', event => { if (event.pointerId === undefined || pointers.has(event.pointerId)) cancel() })
  listen('lostpointercapture', event => { if (pointers.has(event.pointerId)) cancel() })
  listen('contextmenu', event => event.preventDefault())
  const passiveWheel = options.wheelDefault === 'allow'
  listen('wheel', event => {
    if (passiveWheel && (event.ctrlKey || event.metaKey)) return
    const receivedAtMs = now()
    if (!passiveWheel) event.preventDefault()
    if (viewer.camera.getView().schema === 'terra.eye-view.v1') return
    start()
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.getBoundingClientRect().height : 1
    viewer.interaction.wheel({deltaPixels: event.deltaY * unit, anchor: point(event), timeMs: time(event, receivedAtMs), receivedAtMs})
  }, {passive: passiveWheel})
  return {destroy() {
    if (closed) return
    closed = true
    listeners.forEach(remove => remove())
    if (canvas.style?.touchAction === 'none') canvas.style.touchAction = touchAction || ''
    cancel()
  }}
}
module.exports = {bindInteraction}
