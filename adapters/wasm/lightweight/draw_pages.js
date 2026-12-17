'use strict'

const DRAW_BYTES = 104, DRAW_PAGE_ROWS = 64

function drawSlot(view, at) { return view.getUint32(at, true) }
function validDraw(view, at) { return (view.getUint32(at + 24, true) & 1) !== 0 }

function triplet(previous, x, y, z) {
  if (previous && Object.is(previous[0], x) && Object.is(previous[1], y) && Object.is(previous[2], z))
    return previous
  return Object.freeze([x, y, z])
}

function readDrawRow(view, at, previous) {
  const flags = view.getUint32(at + 24, true)
  return Object.freeze({slot: drawSlot(view, at), level: view.getUint32(at + 4, true),
    id: triplet(previous?.id, view.getInt32(at + 8, true), view.getInt32(at + 12, true), view.getInt32(at + 16, true)),
    fragment: view.getUint32(at + 20, true), flags, valid: !!(flags & 1), visible: !!(flags & 2),
    baseRing: !!(flags & 4), terminalNoData: !!(flags & 8),
    uvPattern: view.getUint32(at + 28, true),
    anchor: triplet(previous?.anchor, view.getInt32(at + 32, true), view.getInt32(at + 36, true), view.getInt32(at + 40, true)),
    dataLevel: view.getUint32(at + 44, true),
    heightRevision: view.getUint32(at + 48, true) + 4294967296 * view.getUint32(at + 52, true),
    origin: triplet(previous?.origin, view.getFloat64(at + 56, true), view.getFloat64(at + 64, true), view.getFloat64(at + 72, true)),
    minimum: view.getFloat64(at + 80, true), maximum: view.getFloat64(at + 88, true),
    sampleSpacingMeters: view.getFloat64(at + 96, true)})
}

module.exports = {DRAW_BYTES, DRAW_PAGE_ROWS, drawSlot, validDraw, readDrawRow}
