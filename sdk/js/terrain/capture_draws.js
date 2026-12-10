'use strict'

// Native and frozen-fixture captures already carry complete arrays. The
// desktop Worker can keep invisible rows packed until a caller needs one.
function captureDraws(capture) {
  return capture && (capture.drawTable || capture.draws)
}

function drawAt(rows, index, visibleOnly = false) {
  if (!Array.isArray(rows)) return rows.drawAt(index, visibleOnly)
  const row = rows[index]
  return !visibleOnly || row?.visible ? row : undefined
}

function hasOffscreen(rows) {
  return Array.isArray(rows) ? rows.some(draw => !draw.visible) : rows.visibleCount < rows.length
}

function hasVisible(rows) {
  return Array.isArray(rows) ? rows.some(draw => draw.visible) : rows.visibleCount > 0
}

module.exports = {captureDraws, drawAt, hasOffscreen, hasVisible}
