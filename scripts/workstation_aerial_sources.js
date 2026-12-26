'use strict'

// Private workstation providers. Never execute an application script or send
// its contents, raw metadata, authenticated URLs or exceptions to a browser.
const fs = require('fs')
const {createXyzImagerySource, createBingMapsImagerySource} = require('../sdk/js/imagery/terra_imagery_adapter')

const root = '/__local/imagery/'
const bing = 'bing-aerial', esri = 'esri-world-imagery'
const localApp = '/mnt/1t/projects/powermap/powermap-webmap/app.js'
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

function publicXyz(id, minimumLevel, maximumLevel, tileSize, attribution) {
  const options = {id, projection: 'EPSG:3857', url: root + id + '/{z}/{x}/{y}',
    minimumLevel, maximumLevel, tileSize, attribution: credit(attribution)}
  createXyzImagerySource(options)
  return options
}

function powerMap(env, read) {
  const source = read(localApp, 'utf8')
  const pattern = env.TERRA_BING_LABELS === '1' ? /^\s*aerialLabels:\s*'([^'\r\n]+)'/m :
    /^\s*aerialPlain:\s*'([^'\r\n]+)'/m
  const value = pattern.exec(source)?.[1]
  if (!value?.includes('{quadkey}')) invalid()
  const options = publicXyz(bing, 1, Number(env.TERRA_BING_MAX_LEVEL || 19), 256,
    env.TERRA_BING_ATTRIBUTION || '© Microsoft Bing')
  const template = value.replace(/^http:\/\//, 'https://')
  const origins = [0, 1, 2, 3].map(index => {
    const url = template.replace(/\{(?:0-3|s)\}/g, String(index))
      .replace(/\{subdomain\}/g, 't' + index)
    const source = createXyzImagerySource({...options, url})
    bingUrl(source.resolveTile({level: 0, matrix: 1, column: 0, row: 0}))
    return source
  })
  return {description: {kind: 'local-template', options}, resolve(z, x, y) {
    const selected = origins[(x & 1) + ((y & 1) << 1)]
    return bingUrl(selected.resolveTile({level: z - 1, matrix: z, column: x, row: y}))
  }}
}

async function metadata(env, discover) {
  if (!env.BING_MAPS_KEY) invalid()
  const layer = env.TERRA_BING_LABELS === '1' ? 'AerialWithLabelsOnDemand' : 'Aerial'
  const request = bingUrl('https://dev.virtualearth.net/REST/v1/Imagery/Metadata/' + layer)
  request.search = new URLSearchParams({key: env.BING_MAPS_KEY, uriScheme: 'https',
    include: 'ImageryProviders', culture: 'zh-Hans', output: 'json'}).toString()
  const data = await discover(request)
  const source = await createBingMapsImagerySource({id: bing, metadata: data, culture: 'zh-Hans'})
  const resource = data.resourceSets.flatMap(set => set.resources || []).find(item => item?.imageUrl)
  const {imageWidth, imageHeight, zoomMin, zoomMax, imageryProviders} = resource
  if (zoomMin !== 1) invalid()
  const safeResource = {imageUrl: root + bing + '/{quadkey}', imageWidth, imageHeight, zoomMin, zoomMax,
    imageryProviders: (imageryProviders || []).map(provider => ({
      attribution: credit(provider.attribution),
      coverageAreas: provider.coverageAreas.map(area => ({
        bbox: area.bbox, zoomMin: area.zoomMin, zoomMax: area.zoomMax
      }))
    }))}
  const options = {id: bing, metadata: {copyright: credit(data.copyright),
    resourceSets: [{resources: [safeResource]}]}}
  function resolve(z, x, y) {
    return bingUrl(source.resolveTile({level: z - 1, matrix: z, column: x, row: y}))
  }
  resolve(1, 0, 0)
  return {description: {kind: 'metadata', options}, resolve}
}

async function worldImagery(env, discover) {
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
  const options = publicXyz(esri, minimum, maximum, rows, data.copyrightText)
  return {description: {kind: 'xyz', options}, resolve(z, x, y) {
    if (z < minimum || z > maximum) invalid()
    const tile = authorize(new URL(service))
    tile.pathname += '/tile/' + z + '/' + y + '/' + x
    tile.searchParams.set('blankTile', 'false')
    return tile
  }}
}

function aerialSources(env, read = fs.readFileSync) {
  const sources = new Map()
  if (env.TERRA_LOCAL_BING === 'powermap') sources.set(bing, () => powerMap(env, read))
  if (env.TERRA_LOCAL_BING === 'metadata') sources.set(bing, discover => metadata(env, discover))
  if (env.TERRA_ESRI_MAPSERVER) sources.set(esri, discover => worldImagery(env, discover))
  return sources
}

module.exports = {root, aerialSources}
