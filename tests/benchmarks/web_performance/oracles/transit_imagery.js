'use strict'

// Enumerate every parent that the imagery-only replay can select for these
// recorded meshes, including levels between two camera samples.
const fs = require('fs')
const path = require('path')
const {frozenCut} = require('./texture_density')
const {projectedTexelBound} = require('../../../../sdk/js/terrain/imagery_error')
const {quadrantBinding} = require('../../../../sdk/js/terrain/terrain_scene')
const {resolveImageryProfile} = require('../../../../sdk/js/imagery/terra_imagery_profiles')

function transitImagery(directory, includeRestricted, endpoint) {
  const receipt = JSON.parse(fs.readFileSync(path.join(directory, 'receipt.json')))
  const {index, adapter, cut:terminal, array, snapshot} = frozenCut(directory, endpoint || receipt.endpoints[0].name)
  const profile = resolveImageryProfile(receipt.source, '', receipt.source, 'http://127.0.0.1')
  const tiles = new Set()
  for (const cut of endpoint ? [terminal] : index.cuts) {
    if (cut.viewRestricted && !includeRestricted && !endpoint) continue
    for (const draw of cut.draws) {
      if (!draw.visible) continue
      const ceiling = Math.min(adapter.source.maximum_level, draw.anchor[0] + adapter.levelOffset + 1)
      const metric = endpoint && array('metric/' + draw.positionKey)
      for (let q = 0; q < 4; ++q) {
        let last = ceiling
        if (endpoint) {
          const unit = projectedTexelBound(metric, q, draw.origin, snapshot, cut.camera, {uvScale:1}, adapter.source.tile_size)
          const scale = quadrantBinding(adapter, draw, q, 0).uvScale
          last = Math.min(ceiling, Math.max(0, Math.ceil(Math.log2(unit / (1.25*scale)))))
        }
        for (let level = 0; level <= last; ++level) {
          const tile = quadrantBinding(adapter, draw, q, level).resource
          const url = profile.resolveTile(adapter.requestTile(tile))
          tiles.add(new URL(url).pathname)
        }
      }
    }
  }
  return {source:receipt.source, geometrySha256:index.sha256, includeRestricted, endpoint, paths:[...tiles].sort()}
}

if (require.main === module) {
  const [directory, flag, phase, ...rest] = process.argv.slice(2)
  if (!directory || rest.length || (flag === '--endpoint' ? !phase :
      phase || flag && flag !== '--include-restricted'))
    throw Error('Usage: node transit_imagery.js GEOMETRY [--include-restricted | --endpoint PHASE]')
  console.log(JSON.stringify(transitImagery(directory, flag === '--include-restricted', phase)))
}
