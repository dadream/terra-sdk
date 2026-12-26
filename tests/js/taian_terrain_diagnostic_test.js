'use strict'

// Standalone decoder diagnostic. Never add observed keys to either replay map.
const assert = require('node:assert/strict')
const {createHash} = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const {instantiate, STATUS} = require('../../adapters/wasm/lightweight/terra_abi')

const root = path.resolve(__dirname, '../../testdata/benchmarks')
const read = (name, ext) => fs.readFileSync(path.join(root, name, 'records.' + ext))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const points = [
  {k: -54394880, longitude: 116.77711486816406, height: 32.890625},
  {k: -52297728, longitude: 117.48023986816406, height: 151.921875}
]

function sample(core, id, point, target, detail, ancestors, payload) {
  // At 160 m the query needs L21, whose last refinement consumes L20 detail.
  const step = {action: 'step', id}
  let reply = core.heightWork({action: 'begin', id, u: point.longitude, v: 36.60987854003906,
    sampleSpacingMeters: 160, maximumLevel: 21, maximumBytes: 4 * 1024 * 1024}, [])
  let consumed = 0
  try {
    for (let n = 0; n < 20000 && reply.state < 4; ++n) {
      const request = reply.requests[0]
      if (!request) {
        reply = core.heightWork(step, [])
        continue
      }
      const key = [request.kind, ...request.id].join('/')
      let data
      if (key === target) {
        assert.equal(request.level, 20)
        ++consumed
        // Keep a valid length prefix around a truncated CBDAM payload. Wasm
        // must reject it and leave the same request open for the real bytes.
        const truncated = Buffer.from(detail.subarray(0, -4))
        truncated.writeUInt32LE(truncated.length - 4)
        assert.throws(() => core.heightWork(step, [{...request, data: truncated}]), {
          code: 'terrain_query_failed', message: 'Height reconstruction failed (' + STATUS.badRecord + ')'
        })
        data = detail
      } else {
        const record = ancestors.get(key)
        assert(record && record.status === 200, 'Missing captured ancestor ' + key)
        data = payload.subarray(record.offset, record.offset + record.bytes)
        assert.equal(sha(data), record.sha256)
      }
      reply = core.heightWork(step, [{...request, data}])
    }
    assert.equal(consumed, 1)
    assert.equal(reply.state, 4) // height_session_state::ready
    assert.equal(reply.reasons, 0)
    assert.equal(reply.available, true)
    assert.equal(reply.level, 21)
    assert.equal(reply.dataLevel, 21)
    assert.equal(reply.heightMeters, point.height)
  } finally {
    core.heightWork({action: 'end', id}, [])
  }
}

async function main() {
  assert(process.argv[2], 'Expected the path to terra_batch.wasm')
  const observed = 'taian-interaction-20261226'
  const catalog = read(observed, 'json'), bytes = read(observed, 'bin')
  assert.equal(sha(catalog), 'f7cbdaff2ce9e4dd9ede39849467488650c07eb7e827b6af2617851c821000c2')
  const {manifestSha256, records} = JSON.parse(catalog)
  assert.equal(records.length, points.length)
  const prior = JSON.parse(read('taian-interaction-20261224-r2', 'json'))
  assert.equal(manifestSha256, prior.source.manifestSha256)
  const parentCatalog = read('taian-interaction', 'json'), payload = read('taian-interaction', 'bin')
  assert.equal(sha(parentCatalog), prior.parent.taianCatalogSha256)
  const parent = JSON.parse(parentCatalog)
  assert.equal(sha(payload), parent.sha256)
  const {manifest} = parent
  for (const [key, value] of Object.entries(prior.geometry)) assert.deepEqual(manifest[key], value)
  const ancestors = new Map(parent.records.map(row => [row.key.join('/'), row]))
  const core = await instantiate(fs.readFileSync(process.argv[2]), {
    radius: manifest.transform.radius, dimension: manifest.patch_dim, heightScale: manifest.height_scale,
    maximumLevel: manifest.levels.maximum
  })
  try {
    let offset = 0
    records.forEach((row, index) => {
      const point = points[index], key = row.key.join('/')
      assert.deepEqual(row.key, [2, -134217728, 109182976, point.k])
      assert(!ancestors.has(key))
      assert.equal(row.status, 200)
      const detail = bytes.subarray(offset, offset + row.bytes)
      offset += row.bytes
      assert.equal(detail.length, row.bytes)
      assert.equal(sha(detail), row.sha256)
      assert.equal(detail.readUInt32LE(), detail.length - 4)
      sample(core, index + 1, point, key, detail, ancestors, payload)
    })
    assert.equal(offset, bytes.length)
  } finally {
    core.destroy()
  }
  console.log('Taian diagnostic passed for two L20 records, two rejected truncations and two L21 height samples')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
