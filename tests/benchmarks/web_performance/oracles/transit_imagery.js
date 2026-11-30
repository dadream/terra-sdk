'use strict'

// Enumerate every parent that the imagery-only replay can select for these
// recorded meshes, including levels between two camera samples.
const fs = require('fs')
const path = require('path')
const {frozenCut} = require('./texture_density')
const {quadrantBinding} = require('../../../../sdk/js/terrain/terrain_scene')
const {resolveImageryProfile} = require('../../../../sdk/js/imagery/terra_imagery_profiles')

function transitImagery(directory, includeRestricted) {
  const receipt = JSON.parse(fs.readFileSync(path.join(directory, 'receipt.json')))
  const {index, adapter} = frozenCut(directory, receipt.endpoints[0].name)
  const profile = resolveImageryProfile(receipt.source, '', receipt.source, 'http://127.0.0.1')
  const tiles = new Set()
  for (const cut of index.cuts) {
    if (cut.viewRestricted && !includeRestricted) continue
    for (const draw of cut.draws) {
      if (!draw.visible) continue
      const ceiling = Math.min(adapter.source.maximum_level, draw.anchor[0] + adapter.levelOffset + 1)
      for (let level = 0; level <= ceiling; ++level) {
        for (let q = 0; q < 4; ++q) {
          const tile = quadrantBinding(adapter, draw, q, level).resource
          const url = profile.resolveTile(adapter.requestTile(tile))
          tiles.add(new URL(url).pathname)
        }
      }
    }
  }
  return {source:receipt.source, geometrySha256:index.sha256, includeRestricted, paths:[...tiles].sort()}
}

if (require.main === module) {
  const [directory, flag, ...rest] = process.argv.slice(2)
  if (!directory || rest.length || flag && flag !== '--include-restricted')
    throw Error('Usage: node transit_imagery.js GEOMETRY [--include-restricted]')
  console.log(JSON.stringify(transitImagery(directory, !!flag)))
}
