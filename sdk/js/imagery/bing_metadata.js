'use strict'

const {invariant} = require('../core/viewer_common')
const {abortError} = require('../transport/hal_response')

function discoveryError(status) {
  if (status === 401 || status === 403)
    return Object.assign(Error('Bing imagery metadata authorization failed'),
      {code: 'imagery_auth', status, retryable: false})
  if (status === 429)
    return Object.assign(Error('Bing imagery metadata rate limited'),
      {code: 'imagery_rate_limit', status, retryable: true})
  return Object.assign(Error('Bing imagery metadata request failed'), {code: 'imagery_metadata'})
}

// The host owns discovery, credentials and physical cancellation. Observe
// cancellation even when a custom loader settles late or ignores its signal.
async function load(metadata, signal) {
  if (signal?.aborted) throw abortError()
  if (typeof metadata !== 'function') return metadata
  let cancel
  try {
    const pending = metadata({signal})
    if (!signal) return await pending
    const cancelled = new Promise((_, reject) => {
      cancel = () => reject(abortError())
      signal.addEventListener('abort', cancel)
      if (signal.aborted) cancel()
    })
    return await Promise.race([pending, cancelled])
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw abortError()
    // A host exception can contain its complete authenticated discovery URL.
    throw discoveryError(error?.status ?? error?.statusCode)
  } finally {
    if (cancel) signal.removeEventListener('abort', cancel)
  }
}

function areaBounds(area) {
  const {bbox, zoomMin, zoomMax} = area || {}
  invariant(Array.isArray(bbox) && bbox.length === 4 && bbox.every(Number.isFinite) &&
    bbox[0] >= -90 && bbox[2] <= 90 && bbox[0] < bbox[2] &&
    Math.abs(bbox[1]) <= 180 && Math.abs(bbox[3]) <= 180 && bbox[1] !== bbox[3] &&
    Number.isInteger(zoomMin) && Number.isInteger(zoomMax) && zoomMin >= 0 && zoomMin <= zoomMax,
  'Invalid Bing imagery provider coverage')
  const [south, west, north, east] = bbox
  // Intersect normalized tile bounds. Provider areas may cross the date line.
  const y = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2
  return {zoomMin, zoomMax, top: y(north), bottom: y(south),
    left: (west + 180) / 360, right: (east + 180) / 360}
}

function intersects({level, column, row}, offset, area) {
  const z = level + offset
  if (z < area.zoomMin || z > area.zoomMax) return false
  const n = 2 ** z
  if (row >= area.bottom * n || row + 1 <= area.top * n) return false
  const west = column + 1 > area.left * n, east = column < area.right * n
  return area.left > area.right ? west || east : west && east
}

function providerAttributions(raw, offset, copyright) {
  if (raw == null) return undefined
  invariant(Array.isArray(raw), 'Invalid Bing imagery providers')
  if (!raw.length) return undefined
  const providers = raw.map(provider => {
    const {attribution, coverageAreas} = provider || {}
    invariant(typeof attribution === 'string' && attribution.length > 0 && Array.isArray(coverageAreas),
      'Invalid Bing imagery provider')
    return {attribution, areas: coverageAreas.map(areaBounds)}
  })
  return tiles => {
    const names = new Set(copyright ? [copyright] : [])
    for (const {attribution, areas} of providers) {
      if (!areas.length || areas.some(area => tiles.some(tile => intersects(tile, offset, area))))
        names.add(attribution)
    }
    return Array.from(names)
  }
}

async function readBingMetadata({id, metadata, signal, culture = 'en-US'} = {}) {
  const response = await load(metadata, signal)
  if (signal?.aborted) throw abortError()
  if (response?.statusCode !== undefined && response.statusCode !== 200) throw discoveryError(response.statusCode)
  if (response?.authenticationResultCode !== undefined && response.authenticationResultCode !== 'ValidCredentials')
    throw discoveryError(401)
  invariant(Array.isArray(response?.resourceSets), 'Invalid Bing imagery metadata response')
  let image
  for (const set of response.resourceSets) {
    if (!Array.isArray(set?.resources)) continue
    image = set.resources.find(item => typeof item?.imageUrl === 'string' && item.imageUrl.length > 0)
    if (image) break
  }
  invariant(image && image.imageUrl.includes('{quadkey}'), 'Missing Bing imagery tile template')
  const {imageUrl, imageUrlSubdomains, imageWidth, imageHeight, zoomMin, zoomMax, imageryProviders} = image
  invariant(imageWidth === imageHeight && Number.isInteger(imageWidth) &&
    Number.isInteger(zoomMin) && Number.isInteger(zoomMax), 'Invalid Bing tile dimensions or zoom range')
  invariant(typeof culture === 'string' && /^[a-zA-Z0-9-]{1,32}$/.test(culture), 'Invalid Bing culture')
  const copyright = typeof response.copyright === 'string' ? response.copyright : ''
  return {
    tiles: {id, url: imageUrl.replace(/\{culture\}/g, culture), subdomains: imageUrlSubdomains,
      minimumLevel: zoomMin, maximumLevel: zoomMax, tileSize: imageWidth, attribution: copyright},
    attributions: providerAttributions(imageryProviders, zoomMin, copyright)
  }
}

module.exports = {readBingMetadata}
