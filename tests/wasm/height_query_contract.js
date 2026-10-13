const assert = require('assert')
const fs = require('fs')
const path = require('path')
const {sampleRegion, queryGrid, HeightRegions} = require('../../sdk/js/terrain/height_regions')
const {ResourceLedger} = require('../../sdk/js/resources/resource_ledger')

const manifest = {formatVersion: 1, patchDimension: 64, transform: 'cylindrical',
  heightScale: 1 / 512, minimumU: -180, minimumV: -90, maximumU: 180, maximumV: 90,
  radius: 6378000, texture: {kind: 'global-geodetic', matrix_level_offset: 0, maximum_level: 18,
    minimum_level: 0, tile_size: 256, level_zero_columns: 2, level_zero_rows: 1,
    bounds: [[-180, -90], [180, 90]]}}

module.exports = async function verify(abi, worker = false) {
  const directory = path.join(__dirname, '../../testdata/miniprogram/golden')
  const root = fs.readFileSync(path.join(directory, 'globe_root_0_record.bin'))
  const detail = fs.readFileSync(path.join(directory, 'globe_patch_record.bin'))
  const options = {u: 116.5623, v: 40.74863, sampleSpacingMeters: 1,
    maximumLevel: 6, maximumBytes: 2 * 1024 * 1024}
  await abi.loadManifest(manifest)
  const before = await abi.sampleTerrain(options.u, options.v)
  assert.strictEqual(before.status, 'unavailable')
  async function run(absent, query = options) {
    const first = await abi.beginHeightQuery(query)
    let result, requests = 0, maximumFrontier = 0
    try {
      for (let i = 0; i < 10000; ++i) {
        result = await abi.stepHeightQuery(first.id, 32)
        assert(result.payloadBytes <= result.maximumBytes && result.peakBytes <= result.maximumBytes)
        if (result.state >= 4) {
          if (result.sample.available) await assert.rejects(async () => abi.getHeightQueryRegion(first.id, 1),
            cause => cause.status === 6, 'Region export exceeded admitted receiver capacity')
          const region = result.sample.available ? await abi.getHeightQueryRegion(first.id, 2145) : null
          return {result, region, requests, maximumFrontier}
        }
        if (result.state !== 3) continue
        const held = await abi.stepHeightQuery(first.id, 32)
        assert.deepStrictEqual(held, result, 'I/O wait mutated query or continuously allocated')
        maximumFrontier = Math.max(maximumFrontier, result.requests.length)
        for (const request of result.requests.slice().reverse()) {
          ++requests
          if (absent && request.kind === 2 && request.key.level >= 2)
            await abi.heightQueryUnavailable(first.id, request.kind, request.key, false)
          else await abi.submitHeightQueryRecord(first.id, request.kind, request.key, request.kind === 1 ? root : detail)
        }
      }
      throw new Error('Height query failed to complete')
    } finally { await abi.endHeightQuery(first.id) }
  }
  const fine = await run(false)
  assert.strictEqual(fine.result.state, 5)
  assert.strictEqual(fine.result.reasons, 4)
  assert.strictEqual(fine.result.sample.level, 6)
  assert.strictEqual(fine.result.sample.dataLevel, 6)
  assert(fine.requests > 1 && fine.maximumFrontier <= 8)
  assert.strictEqual(fine.result.payloadBytes, fine.region.heights.byteLength,
    'Finished query retained heights beyond the exported target fragment')
  assert.strictEqual(sampleRegion(fine.region, queryGrid(options.u, options.v, manifest)), fine.result.sample.heightMeters)
  const nearby = Object.assign({}, options, {u: options.u + 0.001, v: options.v - 0.001})
  const oracle = await run(false, nearby)
  assert.strictEqual(sampleRegion(fine.region, queryGrid(nearby.u, nearby.v, manifest)), oracle.result.sample.heightMeters,
    'Cached region extrapolates or disagrees with independent nearby reconstruction')
  const limited = await run(true)
  assert.strictEqual(limited.result.state, 5)
  assert(limited.result.reasons & 1)
  assert(limited.result.sample.available && limited.result.sample.level === 6 &&
    limited.result.sample.dataLevel <= 2, 'Zero residual invented source precision or stopped reconstruction')
  assert(limited.requests < fine.requests, 'Known absence continued requesting synthetic descendants')
  assert.strictEqual(sampleRegion(limited.region, queryGrid(options.u, options.v, manifest)), limited.result.sample.heightMeters)
  const ledger = new ResourceLedger(), regions = new HeightRegions(ledger)
  const reservation = regions.reserve(64)
  try {
    regions.publish(reservation, limited.region, Object.assign({}, limited.result.sample,
      {source: 'cbdam-query', reasons: ['no-data', 'source-level'], verticalAccuracyMeters: null}))
    const hit = regions.sample(options, manifest)
    assert(hit.cacheHit && hit.status === 'limited' && hit.dataLevel <= 2)
    assert(hit.reasons.includes('no-data') && hit.reasons.includes('source-level'))
    const coarser = regions.sample(Object.assign({}, options, {sampleSpacingMeters: 1e9}), manifest)
    assert.strictEqual(coarser.status, 'ready')
    assert(!coarser.reasons.includes('source-level'), 'Cache reused the previous caller precision decision')
    assert.strictEqual(regions.sample(Object.assign({}, options, {maximumLevel: 5}), manifest), null,
      'Cache ignored the caller level ceiling')
    assert.strictEqual(regions.sample(Object.assign({}, options, {maximumLevel: 7}), manifest), null,
      'Cache suppressed a finer reconstruction demand')
    assert.strictEqual(regions.sample(Object.assign({}, options, {u: -116}), manifest), null,
      'Cache projected a point on the opposite cylinder face')
  } finally { reservation.cancel(); regions.clear() }
  assert.strictEqual(ledger.bytes, 0)
  assert.deepStrictEqual(await abi.sampleTerrain(options.u, options.v), before,
    'Independent query mutated the visible height cache')

  let first = await abi.beginHeightQuery(options)
  await abi.endHeightQuery(first.id)
  await assert.rejects(async () => abi.getHeightQueryRegion(first.id, 2145), cause => cause.status === 1)
  const next = await abi.beginHeightQuery(options)
  assert.notStrictEqual(next.id, first.id)
  await assert.rejects(async () => abi.stepHeightQuery(first.id, 1), cause => cause.status === 1)
  await assert.rejects(async () => abi.endHeightQuery(first.id), cause => cause.status === 1)
  assert.strictEqual((await abi.stepHeightQuery(next.id, 1)).id, next.id)
  await abi.endHeightQuery(next.id)

  first = await abi.beginHeightQuery(Object.assign({}, options, {sampleSpacingMeters: 1e8}))
  let waiting
  do { waiting = await abi.stepHeightQuery(first.id, 32) } while (waiting.state !== 3)
  const request = waiting.requests[0]
  await assert.rejects(async () => abi.submitHeightQueryRecord(first.id, request.kind, request.key, detail),
    cause => cause.status === 4, 'Wrong shape decoded into query storage')
  assert.strictEqual((await abi.stepHeightQuery(first.id, 0)).payloadBytes, 0)
  await abi.submitHeightQueryRecord(first.id, request.kind, request.key, root)
  let ready
  do { ready = await abi.stepHeightQuery(first.id, 32) } while (ready.state < 4)
  assert.strictEqual(ready.state, 4)
  assert.strictEqual(ready.sample.level, 0)
  await abi.endHeightQuery(first.id)
  // Reload is a new dataset lifetime; IDs cannot revive old submissions.
  first = await abi.beginHeightQuery(options)
  await abi.loadManifest(manifest)
  await assert.rejects(async () => abi.stepHeightQuery(first.id, 1), cause => cause.status === 1)
  console.log((worker ? 'Worker' : 'Wasm') + ' independent CBDAM height query, absence, shape and stale-ID isolation passed')
  return fine.result.sample
}
