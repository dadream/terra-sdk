const { invariant, isAllowedImageryUrl } = require('../core/viewer_common')
const { readBingMetadata } = require('./bing_metadata')
const { MERCATOR_MAX_LATITUDE } = require('./mercator_projection')

// The only Web boundary between internal CBDAM texture nodes and source tiles.
// Resource rows stay north-first for sampling; requestTile applies service row
// orientation. A source tile is never used as an internal node identifier.
class ImageryGrid {
  constructor(descriptor) {
    invariant(descriptor && ['global-geodetic', 'global-mercator', 'planar-tms', 'planar-single'].includes(descriptor.kind),
      'Unsupported imagery coordinate model')
    invariant(Number.isInteger(descriptor.maximum_level) && descriptor.maximum_level >= 0 &&
      descriptor.maximum_level <= 28 && descriptor.minimum_level === 0 &&
      Number.isInteger(descriptor.matrix_level_offset) && descriptor.matrix_level_offset >= 0 &&
      Number.isInteger(descriptor.tile_size) && descriptor.tile_size > 0,
    'Invalid imagery level or tile size')
    invariant(!descriptor.crs || descriptor.kind !== 'global-geodetic' ||
      ['EPSG:4326', 'EPSG:4490', 'CRS:84'].includes(descriptor.crs),
    'Global imagery requires a geodetic grid; reprojection belongs in a source adapter')
    this.source = descriptor
    this.mercator = descriptor.kind === 'global-mercator'
    this.global = descriptor.kind === 'global-geodetic' || this.mercator
    if (this.mercator) {
      const {matrix_level_offset: first, bounds: b} = descriptor
      invariant(descriptor.crs === 'EPSG:3857' && first <= 1 &&
        descriptor.maximum_level + first <= 28 &&
        descriptor.level_zero_columns === 2 ** first && descriptor.level_zero_rows === 2 ** first &&
        (descriptor.origin || 'top-left') === 'top-left' && !descriptor.matrix_ids &&
        b?.[0]?.[0] === -180 && b?.[1]?.[0] === 180 &&
        Math.abs(b[0][1] + MERCATOR_MAX_LATITUDE) < 1e-7 && Math.abs(b[1][1] - MERCATOR_MAX_LATITUDE) < 1e-7,
      'Invalid Web Mercator grid')
      // Only longitude is dyadic. At equal horizontal density an anchor
      // at depth d has 4 * 2^d columns, i.e. service zoom d + 2.
      this.levelOffset = 2 - first
      this.maximumDepth = Math.max(0, descriptor.maximum_level - this.levelOffset)
      this.tileSize = descriptor.tile_size
      return
    }
    const columns = this.global ? 4 : 1, rows = this.global ? 2 : 1
    const shift = Math.log2(columns / descriptor.level_zero_columns)
    invariant(Number.isInteger(shift) && shift >= 0 &&
      rows / descriptor.level_zero_rows === Math.pow(2, shift),
    'Imagery grid must align with the CBDAM texture model')
    invariant(['top-left', 'bottom-left'].includes(descriptor.origin || 'top-left'),
      'Unsupported imagery row origin')
    const b = descriptor.bounds
    invariant(!this.global || b && b[0][0] === -180 && b[0][1] === -90 &&
      b[1][0] === 180 && b[1][1] === 90, 'Global imagery grid must cover the geodetic world')
    this.levelOffset = shift
    this.maximumDepth = Math.max(0, descriptor.maximum_level - shift)
    invariant(this.maximumDepth <= 27, 'Imagery level exceeds the internal model')
    this.tileSize = descriptor.tile_size / Math.pow(2, Math.max(0, shift - descriptor.maximum_level))
  }

  matrix(level) {
    const ids = this.source.matrix_ids
    return ids && level < ids.length ? ids[level] : level + this.source.matrix_level_offset
  }

  samplingLevel(node) {
    invariant(node && Number.isInteger(node.level) && node.level >= 0 && node.level <= 27,
      'Invalid internal texture node')
    const scale = Math.pow(2, node.level)
    invariant(Number.isInteger(node.column) && Number.isInteger(node.row) && node.column >= 0 && node.column < (this.global ? 4 : 1) * scale &&
      node.row >= 0 && node.row < (this.global ? 2 : 1) * scale, 'Texture node is outside the model')
    return node.level + this.levelOffset
  }

  bind(node, sourceLevel) {
    invariant(!this.mercator, 'Web Mercator requires projected coverage')
    const samplingLevel = this.samplingLevel(node)
    const level = sourceLevel === undefined ? Math.min(samplingLevel, this.source.maximum_level) : sourceLevel
    invariant(Number.isInteger(level) && level >= 0 && level <= samplingLevel &&
      level <= this.source.maximum_level, 'Invalid imagery binding level')
    const scale = Math.pow(2, samplingLevel - level)
    const row = Math.floor(node.row / scale), column = Math.floor(node.column / scale)
    return {node, resource: {level, matrix: level + this.source.matrix_level_offset, row, column},
      uvScale: 1 / scale, uvOffset: [(node.column % scale) / scale, (node.row % scale) / scale],
      sourceId: this.source.id, effectivePixels: this.source.tile_size / scale}
  }

  requestTile(tile) {
    return Object.assign({}, tile, {matrix: this.matrix(tile.level),
      row: this.source.origin === 'bottom-left'
        ? this.source.level_zero_rows * Math.pow(2, tile.level) - 1 - tile.row : tile.row})
  }

  quadrantCell(a, q, out = {}) {
    invariant(Array.isArray(a) && a.length >= 3 && Number.isInteger(q) && q >= 0 && q < 4, 'Invalid draw quadrant')
    if (this.mercator) {
      // The initial closed cut only needs one root per anchor. Both the
      // equator and prime meridian are anchor edges. Finer coverage uses
      // Mercator row intersections and cannot be inferred by bit shifts.
      const scale = 2 ** (a[0] + this.levelOffset)
      out.level = 0
      out.row = Math.floor(2 * a[1] / scale)
      out.column = Math.floor(a[2] / scale)
      return out
    }
    out.level = a[0] + 1 + this.levelOffset; out.row = a[1] * 2 + (q >> 1); out.column = a[2] * 2 + (q & 1); return out
  }
  rootTiles() {
    const out = []
    for (let r = 0; r < this.source.level_zero_rows; ++r)
      for (let c = 0; c < this.source.level_zero_columns; ++c) out.push({level: 0, row: r, column: c})
    return out
  }
}

// Object draws in the original Wasm renderer have textureNode anchors.
// Lightweight cuts use grid cells directly and need no reverse mapping.
class ImageryAdapter extends ImageryGrid {
  samplingTile(node) {
    const level = this.samplingLevel(node)
    return {level, matrix: level + this.source.matrix_level_offset, row: node.row, column: node.column}
  }

  nodesForResource(tile) {
    const depth = tile.level - this.levelOffset
    if (depth >= 0) {
      const scale = Math.pow(2, depth)
      return [{level: depth, root: Math.floor(tile.row / scale) * (this.global ? 4 : 1) +
        Math.floor(tile.column / scale), row: tile.row, column: tile.column}]
    }
    const scale = Math.pow(2, -depth), result = []
    for (let row = tile.row * scale; row < (tile.row + 1) * scale; ++row) {
      for (let column = tile.column * scale; column < (tile.column + 1) * scale; ++column) {
        result.push({level: 0, root: row * (this.global ? 4 : 1) + column, row, column})
      }
    }
    return result
  }

  prepareDraw(draw) {
    invariant(draw.textureNode, 'Mesh has no fixed CBDAM texture anchor')
    return Object.assign({}, draw, {texture: this.samplingTile(draw.textureNode)})
  }
}

const tileKey = c => `${c.level}/${c.row}/${c.column}${c.atlas ? '/children' : ''}`
function parentCell(c, z, out = {}) {
  invariant(c && Number.isInteger(z) && z >= 0 && z <= c.level, 'Invalid ancestor level')
  const s = 2 ** (c.level - z); out.level = z; out.row = Math.floor(c.row / s); out.column = Math.floor(c.column / s); return out
}
function cellCovers(a, c) {
  if (!a || !c || a.level > c.level) return false
  const s = 2 ** (c.level - a.level); return Math.floor(c.row / s) === a.row && Math.floor(c.column / s) === a.column
}
function cellRectangle(c, t) {
  invariant(c && t && t.level <= c.level, 'Invalid tile coverage')
  const u = 2 ** (t.level - c.level)
  return [u, u, c.column * u - t.column, c.row * u - t.row]
}
function cellFromBinding(b) {
  const p = (typeof b.textureKey === 'string' ? b.textureKey : b.texture).split('/'), o = p[0] === 'imagery' ? 2 : 0
  const d = Math.round(-Math.log2(b.rect[0])), s = 2 ** d
  return {level: +p[o] + d, row: Math.round((+p[o + 1] + b.rect[3]) * s), column: Math.round((+p[o + 2] + b.rect[2]) * s)}
}

function sourceOptions(options) {
  invariant(options && typeof options.id === 'string' && options.id &&
    typeof options.url === 'string', 'Imagery source id and URL are required')
  const texture = Object.assign({id: options.id, kind: 'global-geodetic',
    bounds: [[-180,-90],[180,90]], tile_size: 256, level_zero_columns: 2,
    level_zero_rows: 1, origin: 'top-left', minimum_level: 0,
    maximum_level: 17, matrix_level_offset: 0, url_template: options.url}, options.texture || {})
  texture.id = options.id
  new ImageryGrid(texture)
  return {id: options.id, attribution: options.attribution || '', tileScheme: texture.kind,
    minimumLevel: texture.minimum_level, maximumLevel: texture.maximum_level,
    matrixLevelOffset: texture.matrix_level_offset, texture}
}

// Use service coordinates for a stable cache identity, including bottom-left
// grids. Snapshot the labels so an application cannot remap a live source.
function endpoint(options) {
  const url = options.url
  if (!url.includes('{s}')) return () => url
  const labels = options.subdomains
  invariant(Array.isArray(labels) && labels.length > 0 && labels.length <= 32,
    'A {s} endpoint requires subdomains')
  const urls = Array.from(labels, s => {
    invariant(typeof s === 'string' && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(s),
      'Invalid imagery subdomain')
    return url.replace(/\{s\}/g, s)
  })
  return tile => urls[(tile.row + tile.column) % urls.length]
}

// resolveTile receives service coordinates from ImageryGrid.requestTile.
function createTmsImagerySource(options) {
  const source = sourceOptions(options), base = endpoint(options)
  source.resolveTile = tile => base(tile).replace(/\{(z|x|y)\}/g,
    (_, key) => encodeURIComponent({z: tile.matrix, x: tile.column, y: tile.row}[key]))
  return source
}

// Service zoom, rather than the zero-based SDK level, defines both dimensions.
// For example TianDiTu img_w starts at matrix 1 with four tiles.
function mercatorTexture(first, last, size) {
  invariant((first === 0 || first === 1) && Number.isInteger(last) && last >= first && last <= 28,
    'Invalid XYZ service zoom range')
  invariant(size === 256 || size === 512, 'XYZ tiles must be 256 or 512 pixels')
  const limit = MERCATOR_MAX_LATITUDE
  return {kind: 'global-mercator', crs: 'EPSG:3857', bounds: [[-180, -limit], [180, limit]],
    tile_size: size, level_zero_columns: 2 ** first, level_zero_rows: 2 ** first,
    maximum_level: last - first, matrix_level_offset: first}
}

function createWmtsImagerySource(options) {
  invariant(options && isAllowedImageryUrl(options.url), 'Invalid WMTS imagery URL')
  if (options.projection !== undefined) {
    invariant(options.projection === 'EPSG:3857' && options.texture === undefined,
      'Use a Web Mercator projection or an explicit WMTS texture grid')
    options = {...options, texture: mercatorTexture(options.minimumLevel ?? 0, options.maximumLevel ?? 19,
      options.tileSize ?? 256)}
  } else invariant(options.minimumLevel === undefined && options.maximumLevel === undefined &&
    options.tileSize === undefined, 'Explicit WMTS zoom and tile size require projection')
  const source = sourceOptions(options), base = endpoint(options)
  invariant(typeof options.layer === 'string' && typeof options.matrixSet === 'string',
    'WMTS layer and matrixSet are required')
  source.resolveTile = tile => {
    if (source.texture.kind === 'global-mercator') {
      const n = 2 ** tile.matrix
      invariant(Number.isInteger(tile.level) && tile.level >= 0 && tile.level <= source.maximumLevel &&
        tile.matrix === tile.level + source.matrixLevelOffset &&
        Number.isInteger(tile.row) && tile.row >= 0 && tile.row < n &&
        Number.isInteger(tile.column) && tile.column >= 0 && tile.column < n,
      'Invalid WMTS tile coordinates')
    }
    const parameters = Object.assign({}, options.parameters, {SERVICE:'WMTS', REQUEST:'GetTile',
      VERSION:'1.0.0', LAYER:options.layer, STYLE:options.style || 'default',
      FORMAT:options.format || 'image/jpeg', TILEMATRIXSET:options.matrixSet,
      TILEMATRIX:tile.matrix, TILECOL:tile.column, TILEROW:tile.row})
    const url = base(tile)
    return url + (url.includes('?') ? '&' : '?') + Object.keys(parameters)
      .map(key => encodeURIComponent(key) + '=' + encodeURIComponent(parameters[key])).join('&')
  }
  return source
}

// The service zoom and the SDK level are different when the service starts
// at z1. The first zero in a QuadKey is significant, even for a root tile.
function quadKey(z, x, y) {
  let key = ''
  for (let i = z - 1; i >= 0; --i)
    key += ((x >> i) & 1) + 2 * ((y >> i) & 1)
  return key
}

function createXyzImagerySource(options) {
  invariant(options && isAllowedImageryUrl(options.url), 'Invalid XYZ imagery URL')
  invariant(options.attribution === undefined || typeof options.attribution === 'string',
    'Invalid imagery attribution')
  invariant(options.projection === undefined || options.projection === 'EPSG:3857',
    'XYZ imagery requires EPSG:3857')
  invariant(options.origin === undefined || options.origin === 'top-left', 'XYZ tiles are north-first')
  const url = options.url.replace(/\{subdomain\}/g, '{s}')
  const quad = url.includes('{quadkey}')
  invariant((quad ? !/\{[xyz]\}/.test(url) : ['{z}', '{x}', '{y}'].every(k => url.includes(k))) &&
    !/[{}]/.test(url.replace(/\{([xyzs]|quadkey)\}/g, '')), 'Invalid XYZ or QuadKey template')
  const first = options.minimumLevel ?? (quad ? 1 : 0)
  const last = options.maximumLevel ?? 19
  const size = options.tileSize ?? 256
  const source = sourceOptions({id: options.id, url, attribution: options.attribution,
    texture: mercatorTexture(first, last, size)})
  const base = endpoint({url, subdomains: options.subdomains})
  source.resolveTile = ({level, matrix, row, column}) => {
    invariant(Number.isInteger(level) && level >= 0 && matrix === level + first && matrix <= last,
      'Invalid XYZ tile matrix')
    const n = 2 ** matrix
    invariant(Number.isSafeInteger(column) && Number.isInteger(row) && row >= 0 && row < n,
      'Invalid XYZ tile coordinates')
    const x = (column % n + n) % n
    const values = {z: matrix, x, y: row, quadkey: quad && quadKey(matrix, x, row)}
    return base({row, column: x}).replace(/\{([xyz]|quadkey)\}/g, (_, name) => values[name])
  }
  return source
}

async function createBingMapsImagerySource(options) {
  const {tiles, attributions} = await readBingMetadata(options)
  const source = createXyzImagerySource(tiles)
  if (attributions) source.getAttributions = attributions
  return source
}

module.exports = {
  ImageryAdapter,
  ImageryGrid,
  createTmsImagerySource,
  createWmtsImagerySource,
  createXyzImagerySource,
  createBingMapsImagerySource,
  tileKey,
  parentCell,
  cellCovers,
  cellRectangle,
  cellFromBinding
}
