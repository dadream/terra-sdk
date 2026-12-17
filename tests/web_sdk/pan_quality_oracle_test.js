'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const host = {}
new Function('window', fs.readFileSync(path.join(__dirname, 'pan_quality_oracle.js'), 'utf8'))(host)

// Compare the allocation-free full frame and center histograms against
// the original per-pixel algorithm, including duplicate tags per texture.
function reference(raw, w, h, metadata) {
  const region = () => ({pixels: 0, covered: 0, wrongSource: 0, terrain: {}, imagery: {}})
  const all = region(), center = region(), sampled = new Map()
  function count(out, offset) {
    ++out.pixels
    if (!raw[offset + 3]) return
    const item = metadata ? metadata[raw[offset] + 256 * raw[offset+1] + 65536 * raw[offset+2]] :
      {terrain: raw[offset]-1, imagery: raw[offset+1]-1, match: raw[offset+2]}
    ++out.covered
    if (item.match !== 1) ++out.wrongSource
    for (const key of ['terrain', 'imagery']) out[key][item[key]] = (out[key][item[key]] || 0) + 1
    if (metadata && out === all) sampled.set(item.texture, (sampled.get(item.texture) || 0) + 1)
  }
  for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) {
    const offset = (y*w + x)*4
    count(all,offset)
    if (x >= w*.25 && x < w*.75 && y >= h*.25 && y < h*.75) count(center,offset)
  }
  return {all,center,sampled}
}

const tags = [1, 2, 255, 256, 65537], table = []
for (const tag of tags) table[tag] = {terrain: tag % 18, imagery: tag % 16, texture: 'tile/' + (tag % 2), match: tag % 2 + 1}
for (const [w,h] of [[1,1], [2,3], [19,31], [64,64], [1919,936]]) {
  for (const metadata of [null, table]) {
    const raw = new Uint8Array(w*h*4)
    for (let i = 0; i < w*h; ++i) {
      const tag = tags[i % tags.length]
      raw[4*i] = metadata ? tag : i % 22
      raw[4*i+1] = metadata ? tag >> 8 : i % 17
      raw[4*i+2] = metadata ? tag >> 16 : i % 2 + 1
      raw[4*i+3] = i % 11 ? 255 : 0
    }
    const actual = host.panQualityCounts(raw, w, h, metadata)
    const expected = reference(raw, w, h, metadata)
    assert.deepEqual(actual, expected)
    assert.deepEqual([...actual.sampled], [...expected.sampled])
  }
}
console.log('Full-resolution coverage, level, source and texture identity histograms match the reference')
