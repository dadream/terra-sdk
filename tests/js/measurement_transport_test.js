const assert = require('assert')
const {MessageChannel} = require('worker_threads')
const {packMeasurements, unpackMeasurements} = require('../../adapters/wasm/measurement_transport')
const {transferList} = require('../../adapters/wasm/terra_worker_host')
const {regionError} = require('../../sdk/js/terrain/terra_surface_plan')

module.exports = async function verifyMeasurementTransport() {
  const uv = {minimumU: 0, minimumV: -0, maximumU: 1, maximumV: 1}
  const projected = {uv, pixelsPerUv: Infinity, projection: [0,8,0,0,0,4,1,0.5,0.25],
    triangle: [[0,0],[1,0],[0,1]]}
  const bounded = {uv, pixelsPerUv: 100, projection: [0,8,0,0,0,4,1,0.5,0.25], numeratorBound: 9}
  const source = [
    {resourceId: 17, pixelsPerUv: Infinity, visible: true, centerDistance: 0,
      bounds: uv, hull: [[0,0],[1,0],[0,1]],
      regions: [projected, bounded, {uv, pixelsPerUv: -0}]},
    {resourceId: 23, pixelsPerUv: 0, visible: false, centerDistance: Infinity, regions: []},
    {resourceId: 42, pixelsPerUv: 100, visible: true, regions: undefined}
  ]
  const packet = packMeasurements(source)
  assert(packet.data instanceof Float64Array)
  assert.deepStrictEqual(unpackMeasurements(packet), source)
  const {port1, port2} = new MessageChannel()
  try {
    const received = new Promise((resolve, reject) => {
      port2.once('message', resolve); port2.once('messageerror', reject)
    })
    const transfer = transferList({measurements: packet})
    assert.deepStrictEqual(transfer, [packet.data.buffer])
    port1.postMessage(packet, transfer)
    assert.strictEqual(packet.data.byteLength, 0, 'Numeric transport must transfer ownership')
    const decoded = unpackMeasurements(await received)
    assert.deepStrictEqual(decoded, source, 'Transfer changed exact projection values or absence semantics')
    for (const cell of [uv, {minimumU: 0.125, minimumV: 0.25, maximumU: 0.75, maximumV: 0.875},
      {minimumU: 2, minimumV: 2, maximumU: 3, maximumV: 3}]) {
      source[0].regions.forEach((region, i) =>
        assert.strictEqual(regionError(decoded[0].regions[i], cell), regionError(region, cell)))
    }
    decoded[0].regions[0].triangle[0][0] = 10
    assert.strictEqual(source[0].regions[0].triangle[0][0], 0, 'Receiver mutation changed retained Worker measurements')
    assert.deepStrictEqual(unpackMeasurements(packMeasurements(source)), source,
      'A completed snapshot must remain exportable after a progressive transfer')
  } finally { port1.close(); port2.close() }
  assert.deepStrictEqual(unpackMeasurements(packMeasurements([])), [])
  assert.throws(() => unpackMeasurements(source), /Invalid measurement transport/)
  const invalid = packMeasurements(source)
  invalid.entries[0].regions[1] = 100
  assert.throws(() => unpackMeasurements(invalid), /span/)
  const badFlags = packMeasurements(source)
  badFlags.data[0] = 8
  assert.throws(() => unpackMeasurements(badFlags), /flags/)
  const extra = packMeasurements(source)
  extra.entries = []
  assert.throws(() => unpackMeasurements(extra), /Unclaimed/)
}
