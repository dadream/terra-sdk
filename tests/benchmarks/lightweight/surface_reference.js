'use strict'

// Retain the independent historical draw order and every value consulted by
// capture_batch_surface and the GL reference pass. Never generate the oracle
// from the lightweight candidate being tested.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const fixture = path.resolve(__dirname, '../../../testdata/miniprogram/lightweight_terrain/surface-cuts.json')

function compact(capture) {
  assert.equal(capture.schema, 'terra.lightweight-cbdam-input.v1')
  const {wasmSha256, terrainSha256, geometrySha256, manifest, viewport, indices} = capture
  assert.deepEqual(capture.cuts.map(c => c.draws.length), [79, 110, 450])
  const cuts = capture.cuts.map(({id, threshold, frame, draws}) => {
    assert(frame.coverageComplete && !frame.omittedDrawCount)
    return {id, threshold, frame, draws: draws.map(({key, fragment, positions, uv, textureNode, origin}) =>
      ({key, fragment, positions, uv, textureNode, origin}))}
  })
  return {schema: 'terra.frozen-visible-cuts.v1', wasmSha256, terrainSha256, geometrySha256,
    manifest, viewport, indices, cuts}
}

function check(file) {
  const dir = path.dirname(file)
  const current = compact(JSON.parse(fs.readFileSync(file)))
  assert.equal(current.geometrySha256, createHash('sha256').update(fs.readFileSync(path.join(dir, 'geometry.bin'))).digest('hex'))
  const frozen = JSON.parse(fs.readFileSync(fixture))
  // The reference compiler can change its binary encoding. Its geometry,
  // camera, dataset, ordered membership and texture anchors must not drift.
  assert.deepEqual({...current, wasmSha256: frozen.wasmSha256}, frozen)
}

if (require.main === module) {
  const [mode, file] = process.argv.slice(2)
  if (mode === '--check') check(file)
  else if (mode === '--print') {
    const {cuts, ...rest} = compact(JSON.parse(fs.readFileSync(file)))
    const rows = cuts.map(({draws, ...cut}) => JSON.stringify(cut).slice(0, -1) +
      ',"draws":[\n' + draws.map(d => JSON.stringify(d)).join(',\n') + '\n]}')
    process.stdout.write(JSON.stringify(rest, null, 2).slice(0, -2) + ',\n  "cuts": [\n' + rows.join(',\n') + '\n  ]\n}\n')
  } else throw Error('Expected --check or --print and a historical capture path')
}
