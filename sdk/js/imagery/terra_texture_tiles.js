const common = require('../core/terra_globe_common')

function parentTextureTile(tile) {
  if (!tile || tile.level <= 0 || tile.matrix <= 0) {
    return null
  }
  return {
    level: tile.level - 1,
    matrix: tile.matrix - 1,
    row: Math.floor(tile.row / 2),
    column: Math.floor(tile.column / 2)
  }
}

function ancestorTextureTiles(tile) {
  const result = []
  let current = parentTextureTile(tile)
  while (current) {
    result.push(current)
    current = parentTextureTile(current)
  }
  return result
}

function texturePathFromRoot(tile) {
  return ancestorTextureTiles(tile).reverse().concat([tile])
}

function globalCoverageTextureTiles(texture, maximumCoverageLevel) {
  if (!texture || texture.kind !== 'global-geodetic') {
    return []
  }

  const matrixOffset = texture.matrix_level_offset
  const levelZeroColumns = texture.level_zero_columns
  const levelZeroRows = texture.level_zero_rows
  const maximumLevel = Math.min(texture.maximum_level,
    maximumCoverageLevel === undefined ? 1 : maximumCoverageLevel)
  if (!Number.isInteger(matrixOffset) || matrixOffset < 0 ||
    !Number.isInteger(levelZeroColumns) || levelZeroColumns <= 0 ||
    !Number.isInteger(levelZeroRows) || levelZeroRows <= 0 ||
    !Number.isInteger(maximumLevel) || maximumLevel < 0) {
    return []
  }
  const result = []
  for (let level = 0; level <= maximumLevel; ++level) {
    const scale = Math.pow(2, level)
    for (let row = 0; row < levelZeroRows * scale; ++row) {
      for (let column = 0; column < levelZeroColumns * scale; ++column) {
        result.push({ level, matrix: level + matrixOffset, row, column })
      }
    }
  }
  return result
}

function descendantTextureTile(tile, levelDelta, row, column) {
  const scale = Math.pow(2, levelDelta)
  return {
    level: tile.level + levelDelta,
    matrix: tile.matrix + levelDelta,
    row: tile.row * scale + row,
    column: tile.column * scale + column
  }
}

function textureTileAtDelta(tile, levelDelta, row, column) {
  if (levelDelta >= 0) {
    return descendantTextureTile(tile, levelDelta, row || 0, column || 0)
  }
  const amount = Math.min(tile.level, -levelDelta)
  const divisor = Math.pow(2, amount)
  return {
    level: tile.level - amount,
    matrix: tile.matrix - amount,
    row: Math.floor(tile.row / divisor),
    column: Math.floor(tile.column / divisor)
  }
}

function textureCellTransform(source, target) {
  const delta = target.level - source.level
  if (delta >= 0) {
    const scale = Math.pow(2, delta)
    return {
      scale,
      offsetX: source.column * scale - target.column,
      offsetY: source.row * scale - target.row
    }
  }
  return ancestorUvTransform(source, target)
}

function ancestorUvTransform(tile, ancestor) {
  const delta = tile.level - ancestor.level
  const divisor = Math.pow(2, delta)
  return {
    scale: 1 / divisor,
    offsetX: (tile.column - ancestor.column * divisor) / divisor,
    offsetY: (tile.row - ancestor.row * divisor) / divisor
  }
}

function drawUvBounds(draw, textureUv) {
  let minimumU = Number.POSITIVE_INFINITY
  let maximumU = Number.NEGATIVE_INFINITY
  let minimumV = Number.POSITIVE_INFINITY
  let maximumV = Number.NEGATIVE_INFINITY
  for (let vertex = 0; vertex < draw.vertexCount; ++vertex) {
    const offset = (draw.firstVertex + vertex) * 2
    minimumU = Math.min(minimumU, textureUv[offset])
    maximumU = Math.max(maximumU, textureUv[offset])
    minimumV = Math.min(minimumV, textureUv[offset + 1])
    maximumV = Math.max(maximumV, textureUv[offset + 1])
  }
  return {
    minimumU: common.clamp(minimumU, 0, 1),
    maximumU: common.clamp(maximumU, 0, 1),
    minimumV: common.clamp(minimumV, 0, 1),
    maximumV: common.clamp(maximumV, 0, 1)
  }
}


function textureTileContains(ancestor, descendant) {
  if (!ancestor || !descendant || ancestor.level > descendant.level) {
    return false
  }
  const delta = descendant.level - ancestor.level
  const scale = Math.pow(2, delta)
  return Math.floor(descendant.row / scale) === ancestor.row &&
    Math.floor(descendant.column / scale) === ancestor.column
}

module.exports = {
  textureTileContains, parentTextureTile, ancestorTextureTiles, texturePathFromRoot, globalCoverageTextureTiles, descendantTextureTile, textureTileAtDelta, textureCellTransform, ancestorUvTransform, drawUvBounds }
