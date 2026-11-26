'use strict'

const {invariant} = require('../core/viewer_common')

function manifestForImagerySource(rawManifest, source, expectedKind) {
  invariant(source && typeof source.id === 'string' && source.id.length > 0,
    'Imagery source ID is required')
  invariant(typeof source.resolveTile === 'function',
    'Imagery source resolver is required')
  const expectedKinds = Array.isArray(expectedKind)
    ? expectedKind : [expectedKind]
  invariant(!source.tileScheme ||
    expectedKinds.indexOf(source.tileScheme) >= 0,
  `Imagery tile scheme must be ${expectedKinds.join(' or ')}`)
  const textures = Array.isArray(rawManifest.textures)
    ? rawManifest.textures : []
  const configuredTexture = source.texture &&
    expectedKinds.indexOf(source.texture.kind) >= 0 ? source.texture : null
  const base = configuredTexture || textures.find((texture) => texture &&
    expectedKinds.indexOf(texture.kind) >= 0)
  invariant(base,
    `Manifest has no ${expectedKinds.join(' or ')} texture descriptor`)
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

module.exports = {manifestForImagerySource}
