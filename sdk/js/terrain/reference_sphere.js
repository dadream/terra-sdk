'use strict'

const {invariant} = require('../core/viewer_common')
const {queryOptions} = require('./height_query_options')
const {abortError} = require('../transport/hal_response')

// The regular globe pipeline still owns mesh refinement, horizon selection,
// context recovery and residency. Level zero is terminal for real heights.
function referenceManifest(options) {
  invariant(options.mode === 'globe', 'terrain: false requires globe mode')
  invariant(options.imagery === false || options.imagery?.texture && typeof options.imagery.resolveTile === 'function',
    'terrain: false requires imagery: false or an imagery source with a texture descriptor')
  invariant(['manifest', 'dataset', 'manifestPath', 'terrainDataMaxLevel'].every(name => options[name] === undefined),
    'terrain: false cannot be combined with terrain data options')
  return {schema: 'terra.dataset-manifest', schema_version: 1, dataset_id: 'reference-sphere',
    format_version: 1, patch_dim: 64, height_scale: 1, levels: {maximum: 0},
    transform: {kind: 'cylindrical', radius: 6378137, bounds: [[-180, -90], [180, 90]]},
    endpoints: {root: 'local:root', detail: 'local:detail'}, textures: []}
}

const referenceTransport = {
  fetch(url) {
    invariant(url === 'local:root', 'Unexpected reference terrain request')
    // LE length, square 65x65 zero-tolerance patch, constant zero tree.
    // Each receipt owns its buffer so a Worker can transfer it.
    const data = Uint8Array.of(6, 0, 0, 0, 128, 65, 0, 128, 0, 0)
    return {promise: Promise.resolve({status: 200, data, headers: {}}), abort() {}}
  }
}

function noTerrain(x, y, revision) {
  invariant(x >= -180 && x <= 180 && y >= -90 && y <= 90, 'Coordinate outside globe bounds')
  return {status: 'unavailable', source: 'reference-sphere', heightMeters: null, level: null,
    dataLevel: null, sampleSpacingMeters: null, revision}
}

async function noTerrainQuery(x, y, options, revision) {
  const config = queryOptions(x, y, options)
  if (options?.signal?.aborted) throw abortError()
  return {...noTerrain(x, y, revision), available: false, reasons: ['no-data'], peakBytes: 0,
    cacheHit: false, verticalAccuracyMeters: null, requestedSampleSpacingMeters: config.sampleSpacingMeters}
}

module.exports = {referenceManifest, referenceTransport, noTerrain, noTerrainQuery}
