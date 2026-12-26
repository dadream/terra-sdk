'use strict'

const {fnv1a64, joinServiceUrl} = require('../core/viewer_common')
const {maximumEncodedRecordBytes} = require('./terrain_record')

// TBT1 is a transport envelope. The body of each successful row is the
// unmodified, length-prefixed CBDAM record used by the single-record GET.
function unpack(scene, data) {
  const {pipeline, source, navigation} = scene
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const count = view.getUint32(4, true)
  if (view.getUint32(0, true) !== 0x31544254 || !count || count > 4096) return
  const rows = new Map()
  let offset = 8, records = 0
  for (let n = 0; n < count; ++n) {
    if (offset + 18 > data.length) return
    const kind = data[offset], level = data[offset + 1]
    const id = [2, 6, 10].map(i => view.getInt32(offset + i, true))
    const length = view.getUint32(offset + 14, true)
    offset += 18
    if (kind !== 1 && kind !== 2 || level > 4 || kind === 1 && (level || !length) ||
        id.some(v => Math.abs(v) > 268435456) || offset + length > data.length) return
    const key = [kind, level, ...id].join('/')
    if (rows.has(key)) return
    if (length) {
      const maxBytes = maximumEncodedRecordBytes(pipeline.core.dimension, kind)
      if (length < 9 || length > maxBytes || view.getUint32(offset, true) !== length - 4) return
      const url = navigation.recordUrl({kind, level, id})
      const {signature} = pipeline.prepareInput({source, key, url, maxBytes})
      rows.set(key, {offset, length, signature})
      ++records
    } else rows.set(key, null)
    offset += length
  }

  // Only publish after validating the whole package. A held network lease and
  // the independent LRU copies together fit its original two-body reservation.
  const owner = pipeline.sources.get(source)
  if (offset !== data.length || !owner?.active || owner.entries.size !== 1 ||
      pipeline.entries.size + records > pipeline.maximumEntries ||
      pipeline.inputBytes() + data.length > pipeline.inputCapacity()) return
  const headers = Object.freeze({})
  for (const [key, row] of rows) {
    if (!row) {
      // A shallow miss only describes this exact detail, never its children.
      pipeline.setNegativeTerrain(source, key, false)
    } else {
      const bytes = data.slice(row.offset, row.offset + row.length)
      pipeline.storeIdle(owner, key, row.signature, {status: 200, data: bytes, headers, byteLength: row.length})
    }
  }
  return {state: 'loaded', bytes: data.length, records, missing: count - records}
}

async function loadTerrainBootstrap(scene, descriptor, origin) {
  const {version, url, bytes, checksum} = descriptor
  let lease
  try {
    // The optional pack is served by the terrain origin. In particular it
    // cannot redirect a host request adapter to an arbitrary authority.
    if (version === 1 && Number.isInteger(bytes) && bytes >= 26 && bytes <= 4194304 &&
        typeof checksum === 'string' && /^fnv1a64:[0-9a-f]{16}$/.test(checksum) &&
        typeof url === 'string' && /^(?:\/[a-z0-9_~-][a-z0-9._~-]*)+$/i.test(url)) {
      lease = await scene.pipeline.request({source: scene.source, key: 'bootstrap',
        url: joinServiceUrl(origin, url), maxBytes: bytes, timeoutMs: 2000}).promise
      if (lease.status === 200 && lease.byteLength === bytes && 'fnv1a64:' + fnv1a64(lease.data) === checksum) {
        const result = unpack(scene, lease.data)
        if (result) return Object.freeze(result)
      }
    }
  } catch (_) {
    // Transport, format and capacity failures all retain ordinary v1 GETs.
  } finally {
    if (lease) lease.release({cache: false})
  }
  return Object.freeze({state: 'fallback'})
}

module.exports = {loadTerrainBootstrap}
