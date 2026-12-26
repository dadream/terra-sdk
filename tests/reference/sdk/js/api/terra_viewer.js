const api = require('../../../../../sdk/js/api/viewer_api')
const ground = require('../terrain/terra_ground')
const {MAXIMUM_ROUTE_POINTS, MAXIMUM_POIS} = api

function sampleDisplayedTriangles(input) {
  const surface = this.runtime.renderedSurface
  if (!this.surfaceCache || this.surfaceCache.surface !== surface) {
    this.surfaceCache = {surface, samples: new Map()}
  }
  const key = `${input[0]},${input[1]}`
  let height = this.surfaceCache.samples.get(key)
  if (height === undefined) {
    height = ground.surfaceHeight(surface, input,
      this.mode === 'globe' ? this.runtime.manifest.radius : 0)
    if (this.surfaceCache.samples.size >= MAXIMUM_ROUTE_POINTS + MAXIMUM_POIS) {
      this.surfaceCache.samples.clear()
    }
    this.surfaceCache.samples.set(key, height)
  }
  return {status: height === null ? 'unavailable' : 'approximate',
    heightMeters: height, revision: this.runtime.renderedSurfaceRevision}
}

class TerraViewer extends api.TerraViewer {
  sampleRenderedSurface(value) {
    return super.sampleRenderedSurface(value, sampleDisplayedTriangles)
  }
}

module.exports = {...api, TerraViewer}
