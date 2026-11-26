'use strict'

const assert = require('assert')
const {groundEnvelope, constrainDescent, groundIntersection} = require('../../sdk/js/terrain/ground_envelope')
const m = {datasetId: 'ridge', contentRevision: '42', heightSafety: {datasetId: 'ridge', contentRevision: '42',
  bounds: [175, -10, -174, 20], maximumHeightMeters: 12000, descendantResidualMeters: [11950, 9000]}}
const p = [-178, 0], sample = {datasetId: 'ridge', contentRevision: '42', longitude: p[0], latitude: p[1],
  dataLevel: 0, maximumMeters: 50, heightMeters: 12, sampleSpacingMeters: 4}
assert.strictEqual(groundEnvelope(m, p, sample).upperMeters, 12000)
assert.strictEqual(groundEnvelope(m, p, {...sample, dataLevel: 1}).upperMeters, 9050)
assert.strictEqual(groundEnvelope(m, p, {...sample, contentRevision: '41'}).upperMeters, 12000)
for (const unknown of [groundEnvelope({...m, contentRevision: '43'}, p), groundEnvelope(m, [0, 0]), groundEnvelope({}, p)]) {
  assert.strictEqual(unknown.status, 'unknown')
  assert.strictEqual(constrainDescent(15000, 11000, 2, unknown), 15000)
}
assert.strictEqual(constrainDescent(15000, 1000, 5, groundEnvelope(m, p)), 12005)
const anchor = [0, 0, 10]
assert.deepStrictEqual(groundIntersection({origin: [0, 0, 20], direction: [0, 0, -1]}, [0, 15], () => 2, 10, anchor), [0, 0, 12])
assert.deepStrictEqual(groundIntersection({origin: [0, 0, 20], direction: [1, 0, 0]}, [0, 15], () => NaN, 10, anchor), anchor)
