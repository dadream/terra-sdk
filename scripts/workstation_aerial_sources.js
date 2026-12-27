'use strict'

// Only sanitized provider descriptors reach the browser. The workstation
// template reader is never loaded by the public gateway.
const {createXyzImagerySource, createBingMapsImagerySource} = require('../sdk/js/imagery/terra_imagery_adapter')

const root = '/__local/imagery/'
const bing = 'bing-aerial', esri = 'esri-world-imagery'
const invalid = () => { throw Error('Invalid workstation imagery configuration') }

function endpoint(value, domains) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
      !domains.some(domain => url.hostname.endsWith('.' + domain))) invalid()
  return url
}
const bingUrl = value => endpoint(value, ['virtualearth.net', 'bing.com'])

function credit(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 8192 ||
      /https?:|[\x00-\x1f]|(?:key|token|signature|sig|tk)\s*[:=]/i.test(value)) invalid()
  return value.trim()
}

function publicXyz(id, minimumLevel, maximumLevel, tileSize, attribution, prefix = root) {
  const options = {id, projection: 'EPSG:3857', url: prefix + id + '/{z}/{x}/{y}',
    minimumLevel, maximumLevel, tileSize, attribution: credit(attribution)}
  createXyzImagerySource(options)
  return options
}

// A deployment can pin a generation of the unlabeled Aerial layer. Only
// the number is configurable. No upstream URL, credentials or proxy are
// supplied by the browser or inherited from the workstation profile.
function fixedAerial(generation, prefix) {
  if (typeof generation !== 'string' || !/^[1-9]\d{0,8}$/.test(generation))
    throw Error('Invalid Bing Aerial generation')
  const options = publicXyz(bing, 1, 19, 256, '© Microsoft Bing', prefix)
  const source = createXyzImagerySource({...options, url:'/tiles/a{quadkey}.jpeg'})
  return {description:{kind:'xyz', options}, resolve(z, x, y) {
    const path = source.resolveTile({level:z - 1, matrix:z, column:x, row:y})
    const shard = (x & 1) + ((y & 1) << 1)
    const target = bingUrl('https://ecn.t' + shard + '.tiles.virtualearth.net' + path)
    target.searchParams.set('g', generation)
    return target
  }}
}

async function metadata(env, discover, prefix) {
  if (!env.BING_MAPS_KEY) invalid()
  const layer = env.TERRA_BING_LABELS === '1' ? 'AerialWithLabelsOnDemand' : 'Aerial'
  const request = bingUrl('https://dev.virtualearth.net/REST/v1/Imagery/Metadata/' + layer)
  request.search = new URLSearchParams({key: env.BING_MAPS_KEY, uriScheme: 'https',
    include: 'ImageryProviders', culture: 'zh-Hans', output: 'json'}).toString()
  const data = await discover(request)
  const source = await createBingMapsImagerySource({id: bing, metadata: data, culture: 'zh-Hans'})
  function resolve(z, x, y) {
    return bingUrl(source.resolveTile({level: z - 1, matrix: z, column: x, row: y}))
  }
  resolve(1, 0, 0)
  return {description: bingDescription(data, prefix), resolve}
}

function bingDescription(data, prefix) {
  const resource = data.resourceSets.flatMap(set => set.resources || []).find(item => item?.imageUrl)
  const {imageWidth, imageHeight, zoomMin, zoomMax, imageryProviders} = resource
  if (zoomMin !== 1) invalid()
  const safeResource = {imageUrl: prefix + bing + '/{quadkey}', imageWidth, imageHeight, zoomMin, zoomMax,
    imageryProviders: (imageryProviders || []).map(provider => ({
      attribution: credit(provider.attribution),
      coverageAreas: provider.coverageAreas.map(area => ({
        bbox: area.bbox, zoomMin: area.zoomMin, zoomMax: area.zoomMax
      }))
    }))}
  const options = {id: bing, metadata: {copyright: credit(data.copyright),
    resourceSets: [{resources: [safeResource]}]}}
  return {kind: 'metadata', options}
}

// Reconstruct the public descriptor from allowed fields. A gateway cannot
// instruct the browser or the relay to contact an arbitrary URL.
function relaySources(origin, prefix) {
  return new Map([bing, esri].map(id => [id, async discover => {
    const {kind, options} = await discover(new URL(prefix + id, origin))
    if (options?.id !== id) invalid()
    let description, source
    if (kind === 'xyz') {
      const {minimumLevel, maximumLevel, tileSize, attribution} = options
      const safe = publicXyz(id, minimumLevel, maximumLevel, tileSize, attribution, prefix)
      if (options.projection !== safe.projection || options.url !== safe.url ||
          ![0, 1].includes(minimumLevel) || !Number.isInteger(maximumLevel) || !tileSize) invalid()
      description = {kind, options: safe}
      source = createXyzImagerySource(safe)
    } else if (id === bing && kind === 'metadata') {
      if (options.metadata?.resourceSets?.[0]?.resources?.[0]?.imageUrl !== prefix + id + '/{quadkey}') invalid()
      description = bingDescription(options.metadata, prefix)
      source = await createBingMapsImagerySource(description.options)
    } else invalid()
    return {description, resolve(z, x, y) {
      return new URL(source.resolveTile({level:z - source.matrixLevelOffset, matrix:z, column:x, row:y}), origin)
    }}
  }]))
}

async function worldImagery(env, discover, prefix) {
  const service = endpoint(env.TERRA_ESRI_MAPSERVER, ['arcgisonline.com', 'arcgis.com'])
  if (!/\/MapServer\/?$/.test(service.pathname) || service.search) invalid()
  service.pathname = service.pathname.replace(/\/$/, '')
  function authorize(url) {
    if (env.TERRA_ESRI_TOKEN) url.searchParams.set('token', env.TERRA_ESRI_TOKEN)
    return url
  }
  const request = authorize(new URL(service))
  request.searchParams.set('f', 'json')
  const data = await discover(request)
  if (data.error?.code === 498 || data.error?.code === 499)
    throw Object.assign(Error('Imagery authorization failed'), {status: 401})
  const {rows, cols, lods, spatialReference, origin} = data.tileInfo || {}
  const projection = spatialReference || data.spatialReference
  const extent = Math.PI * 6378137
  if (rows !== cols || !Array.isArray(lods) || !lods.length ||
      ![3857, 102100, 102113].includes(projection?.latestWkid || projection?.wkid) ||
      (origin && !(Math.abs(origin.x + extent) < 1 && Math.abs(origin.y - extent) < 1))) invalid()
  const minimum = lods[0].level, maximum = lods[lods.length - 1].level
  if (lods.some(({level, resolution}, i) => level !== i + minimum ||
      (resolution !== undefined && !(Math.abs(resolution * cols * 2 ** level / (2 * extent) - 1) < 1e-5)))) invalid()
  const options = publicXyz(esri, minimum, maximum, rows, data.copyrightText, prefix)
  return {description: {kind: 'xyz', options}, resolve(z, x, y) {
    if (z < minimum || z > maximum) invalid()
    const tile = authorize(new URL(service))
    tile.pathname += '/tile/' + z + '/' + y + '/' + x
    tile.searchParams.set('blankTile', 'false')
    return tile
  }}
}

function aerialSources(env, read, prefix = root) {
  const sources = new Map()
  if (prefix === root && env.TERRA_LOCAL_BING === 'powermap') sources.set(bing, () =>
    require('./workstation_bing_local')(env, read || require('node:fs').readFileSync, {bingUrl, publicXyz, invalid}))
  if (env.TERRA_LOCAL_BING === 'metadata') sources.set(bing, discover => metadata(env, discover, prefix))
  else if (prefix !== root && env.TERRA_BING_AERIAL_GENERATION) {
    const provider = fixedAerial(env.TERRA_BING_AERIAL_GENERATION, prefix)
    sources.set(bing, () => provider)
  }
  if (env.TERRA_ESRI_MAPSERVER) sources.set(esri, discover => worldImagery(env, discover, prefix))
  return sources
}

module.exports = {root, aerialSources, relaySources}
