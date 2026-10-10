const api = require('../../sdk/js/api/terra_viewer')
const { TerraGlobeRuntime, TerraPlanarRuntime } = require('../wasm/terra_globe_runtime')

// Public WebGL/Wasm entry shared by browser and Mini Program hosts.
class TerraViewer extends api.TerraViewer {
  static create(options) {
    return super.create(Object.assign({
      createRuntime(value) {
        const Runtime = value.mode === 'globe' ? TerraGlobeRuntime : TerraPlanarRuntime
        return Runtime.create(value)
      }
    }, options))
  }
}

module.exports = Object.assign({}, api, { TerraViewer })
