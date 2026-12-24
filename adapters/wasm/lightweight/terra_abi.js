'use strict'

const {PackedBatchCore, instantiate: instantiateCore, memoryConfiguration, VERSION, STATUS, MAXIMUM_RECORD_BATCH} = require('./packed_abi')
const {REQUEST_BYTES, readRequestRow, unpackRequestPages} = require('./request_pages')
const {DRAW_BYTES, readDrawRow} = require('./draw_pages')

// Direct callers can consume object rows without first copying a wire page.
class TerrainBatchCore extends PackedBatchCore {
  sampleSurface(handle, slot, first, count, field) {
    const p = this.samplePage(handle, slot, first, count)
    const positions = field === 'uv' ? null : new Float32Array(this.memory.buffer, this.get32(p), this.get32(p + 8) / 4).slice()
    const uvBytes = this.get32(p + 12)
    const uv = uvBytes && field !== 'positions' ? new Float32Array(this.memory.buffer, this.get32(p + 4), uvBytes / 4).slice() : null
    return {positions, uv, first: this.get32(p + 16), count: this.get32(p + 20)}
  }
  requestPage(rows, count, packed) {
    if (packed) return super.requestPage(rows, count)
    const requests = []
    for (let i = 0; i < count; ++i)
      requests.push(readRequestRow(this.view, rows + i * REQUEST_BYTES))
    return requests
  }
  drawPage(rows, count, packed) {
    if (packed) return super.drawPage(rows, count)
    const draws = []
    let previous
    for (let i = 0; i < count; ++i) {
      previous = readDrawRow(this.view, rows + i * DRAW_BYTES, previous)
      draws.push(previous)
    }
    return draws
  }
  unpackRequestPages(pages) { return unpackRequestPages(pages) }
}

function instantiate(bytes, config, options = {}) {
  return instantiateCore(bytes, config, options, TerrainBatchCore)
}

module.exports = {TerrainBatchCore, instantiate, memoryConfiguration, VERSION, STATUS, MAXIMUM_RECORD_BATCH}
