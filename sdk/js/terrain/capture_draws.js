'use strict'

// Native and frozen-fixture captures already carry complete arrays. The
// desktop Worker can keep invisible rows packed until a caller needs one.
function captureDraws(capture) {
  return capture && (capture.drawTable || capture.draws)
}

function drawAt(rows, index, visibleOnly = false, includeBaseRing = false) {
  if (!Array.isArray(rows)) return rows.drawAt(index, visibleOnly, includeBaseRing)
  const row = rows[index]
  return !visibleOnly || row?.visible || (includeBaseRing && row?.baseRing) ? row : undefined
}

function hasOffscreen(rows, includeBaseRing = false) {
  return Array.isArray(rows)
    ? rows.some(draw => !draw.visible && (!includeBaseRing || !draw.baseRing))
    : rows.visibleCount + (includeBaseRing ? (rows.baseRingCount || 0) : 0) < rows.length
}

function hasVisible(rows) {
  return Array.isArray(rows) ? rows.some(draw => draw.visible) : rows.visibleCount > 0
}

module.exports = {captureDraws, drawAt, hasOffscreen, hasVisible}
