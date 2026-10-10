const { monotonicNow } = require('../../sdk/js/diagnostics/timing')

// WebGL allocation failures do not throw. Validate new objects before publishing
// them to a cache; a failed batch owns and deletes every object it created.
// This synchronous query belongs to allocation, never ordinary frame submission.
function prepareGl(gl, label, build) {
  const releases = []
  const object = (create, destroy) => {
    const value = create()
    if (!value) throw new Error('WebGL ' + label + ' object allocation failed')
    releases.push(() => destroy(value))
    return value
  }
  try {
    const value = build({
      buffer(target, data) {
        const buffer = object(() => gl.createBuffer(), value => gl.deleteBuffer(value))
        gl.bindBuffer(target, buffer)
        gl.bufferData(target, data, gl.STATIC_DRAW)
        return buffer
      },
      texture(upload) {
        const texture = object(() => gl.createTexture(), value => gl.deleteTexture(value))
        gl.bindTexture(gl.TEXTURE_2D, texture)
        upload()
        return texture
      }
    })
    return {value, release: () => releases.reverse().forEach(release => release())}
  } catch (error) {
    releases.reverse().forEach(release => release())
    throw error
  }
}

class GlAllocationBatch {
  constructor(gl, onValidation) {
    this.gl = gl
    this.onValidation = onValidation
    this.items = []
  }

  stage(label, build, publish, cancel) {
    let prepared
    try { prepared = prepareGl(this.gl, label, build) }
    catch (error) { cancel(); throw error }
    this.items.push({label, prepared, publish, cancel})
  }

  commit() {
    if (!this.items.length) return
    const started = monotonicNow(), error = this.gl.getError()
    if (this.onValidation) this.onValidation(monotonicNow() - started)
    if (error !== this.gl.NO_ERROR) {
      const failure = new Error('WebGL ' + this.items[0].label + ' allocation failed (' + error + ')')
      failure.glError = error
      throw failure
    }
    this.items.forEach(item => item.publish(item.prepared.value))
    this.items = []
  }

  cancel() {
    this.items.reverse().forEach(item => { item.prepared.release(); item.cancel() })
    this.items = []
  }
}

function allocateGl(gl, label, build, onValidation) {
  const batch = new GlAllocationBatch(gl, onValidation)
  let value
  try {
    batch.stage(label, build, result => { value = result }, () => {})
    batch.commit()
    return value
  } catch (error) { batch.cancel(); throw error }
}

module.exports = { allocateGl, GlAllocationBatch }
