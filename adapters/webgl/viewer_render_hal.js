'use strict'

const {WebGLRenderHAL} = require('./render_hal')

function viewerRenderHAL(canvas, tasks, options) {
  const attributes = {alpha: false, antialias: false, depth: true}
  const context = options.gl || (!options.webgl1 && canvas.getContext('webgl2', attributes)) ||
    canvas.getContext('webgl', attributes)
  if (!context) throw Error('WebGL context is unavailable')
  return new WebGLRenderHAL(context, {nowMs: () => tasks.nowMs()})
}
module.exports = {viewerRenderHAL}
