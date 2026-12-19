'use strict'

// A captured mouse can cause a submission before the display-aligned
// pointermove. Keep every raw movement and unmatched fallback movement.
// Match a duplicate only within the same drag and on the same pointer.
module.exports = function mouseSamples(events) {
  const raw = new Map(), samples = []
  for (const e of events) {
    if (e.type === 'pointerrawupdate') {
      raw.set(e.pointerId, e)
      samples.push(e)
    } else if (e.type === 'pointermove') {
      const first = raw.get(e.pointerId)
      raw.delete(e.pointerId)
      if (!first || first.x !== e.x || first.y !== e.y) samples.push(e)
    } else if (e.type === 'pointerup' || e.type === 'pointerdown') raw.delete(e.pointerId)
  }
  return samples
}
