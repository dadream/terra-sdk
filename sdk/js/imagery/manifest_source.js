'use strict'

const {invariant} = require('../core/viewer_common')

const globeImageryKinds = ['global-geodetic', 'global-mercator']
const planarImageryKinds = ['planar-tms', 'planar-single']

function manifestForImagerySource(rawManifest, source, expectedKind) {
  invariant(source && typeof source.id === 'string' && source.id.length > 0 && source.id.length <= 1024,
    'Imagery source ID is required')
  invariant(typeof source.resolveTile === 'function',
    'Imagery source resolver is required')
  invariant(source.attribution === undefined || typeof source.attribution === 'string',
    'Invalid imagery attribution')
  invariant(source.getAttributions === undefined || typeof source.getAttributions === 'function',
    'Invalid imagery attribution resolver')
  const expectedKinds = Array.isArray(expectedKind)
    ? expectedKind : [expectedKind]
  invariant(!source.tileScheme ||
    expectedKinds.indexOf(source.tileScheme) >= 0,
  `Imagery tile scheme must be ${expectedKinds.join(' or ')}`)
  const textures = Array.isArray(rawManifest.textures)
    ? rawManifest.textures : []
  // A supplied descriptor replaces the complete previous grid. Even optional
  // fields (matrix_ids, crs, origin) must not leak across a source switch.
  const base = source.texture || textures.find(texture => texture &&
    expectedKinds.includes(texture.kind) && (!source.tileScheme || source.tileScheme === texture.kind))
  invariant(base,
    `Manifest has no ${expectedKinds.join(' or ')} texture descriptor`)
  invariant(expectedKinds.includes(base.kind) && (!source.tileScheme || source.tileScheme === base.kind),
    'Imagery coordinate model does not match terrain')
  const texture = Object.assign({}, base, { id: source.id })
  if (source.matrixLevelOffset !== undefined) {
    invariant(Number.isInteger(source.matrixLevelOffset) &&
      source.matrixLevelOffset >= 0 && source.matrixLevelOffset <= 28,
    'Imagery matrix level offset is invalid')
    texture.matrix_level_offset = source.matrixLevelOffset
  }
  if (source.maximumLevel !== undefined) {
    invariant(Number.isInteger(source.maximumLevel) &&
      source.maximumLevel >= 0 && source.maximumLevel <= 28,
    'Imagery maximum level is invalid')
    texture.maximum_level = source.maximumLevel
  }
  if (source.minimumLevel !== undefined) {
    invariant(source.minimumLevel === 0,
      'Imagery minimum level must be zero in V1')
  }
  return Object.assign({}, rawManifest, { textures: [texture] })
}

module.exports = {manifestForImagerySource, globeImageryKinds, planarImageryKinds}
