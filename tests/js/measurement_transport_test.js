const assert = require('assert')
const {MessageChannel} = require('worker_threads')
const {packMeasurements, unpackMeasurements, MeasurementSender, MeasurementReceiver} = require('../../adapters/wasm/measurement_transport')
const {transferList} = require('../../adapters/wasm/terra_worker_host')
const {regionError} = require('../../sdk/js/terrain/terra_surface_plan')

module.exports = async function verifyMeasurementTransport() {
  const uv = {minimumU: 0, minimumV: -0, maximumU: 1, maximumV: 1}
  const projected = {uv, pixelsPerUv: Infinity, projection: [0,8,0,0,0,4,1,0.5,0.25],
    triangle: [[0,0],[1,0],[0,1]],domain:335}
  const bounded = {uv, pixelsPerUv: 100, projection: [0,8,0,0,0,4,1,0.5,0.25], numeratorBound: 9}
  const source = [
    {resourceId: 17, pixelsPerUv: Infinity, visible: true, centerDistance: 0,
      bounds: uv, hull: [[0,0],[1,0],[0,1]],
      regions: [projected, bounded, {uv, pixelsPerUv: -0,domain:0}]},
    {resourceId: 23, pixelsPerUv: 0, visible: false, centerDistance: Infinity, regions: []},
    {resourceId: 42, pixelsPerUv: 100, visible: true, regions: undefined}
  ]
  const packet = packMeasurements(source)
  assert(packet.data instanceof Uint8Array)
  assert.strictEqual(packet.data.byteLength,3*176)
  const row = new DataView(packet.data.buffer)
  assert.strictEqual(row.getUint32(168,true),3)
  assert.strictEqual(row.getUint32(172,true),335)
  assert(Object.is(row.getFloat64(8,true),-0))
  assert.strictEqual(row.getUint32(176+172,true),0xffffffff)
  assert.throws(()=>unpackMeasurements({...packet,data:new Float64Array(66)}),/Invalid measurement transport/)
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
  badFlags.data[168] = 8
  assert.throws(() => unpackMeasurements(badFlags), /flags/)
  const extra = packMeasurements(source)
  extra.entries = []
  assert.throws(() => unpackMeasurements(extra), /Unclaimed/)
  const hidden=packMeasurements(source)
  const backing=new Uint8Array(hidden.data.byteLength+176)
  backing.set(hidden.data,176);hidden.data=backing.subarray(176)
  assert.throws(()=>unpackMeasurements(hidden),/Invalid measurement transport/)
  assert.throws(()=>packMeasurements([{...source[0],regions:[{...projected,domain:-1}]}]),/Invalid measurement domain/)

  const sender = new MeasurementSender(), receiver = new MeasurementReceiver()
  const retained = source.map(value => value.resourceId)
  const send = values => {
    const sent = sender.prepare(values, retained)
    const result = receiver.receive(sent.packet)
    sent.commit()
    return {packet: sent.packet, result}
  }
  const first = send(source.slice(0, 1))
  const partial = send(source.slice(1))
  assert.strictEqual(partial.packet.data.byteLength, 0)
  const full = send(source)
  assert.deepStrictEqual(full.result, source, 'Delta transport lost complete snapshot membership')
  assert.strictEqual(full.packet.data.byteLength, 0, 'Unchanged regions were serialized twice')
  assert.strictEqual(full.result[0].regions, first.result[0].regions,
    'Receiving a complete snapshot rebuilt immutable regions')
  const changed = source.map(value => ({...value, centerDistance: 9}))
  const metadata = send(changed)
  assert.deepStrictEqual(metadata.result, changed)
  assert.strictEqual(metadata.packet.data.byteLength, 0, 'Small metadata change retransmitted regions')
  changed[0] = {...changed[0], regions: changed[0].regions.map(region => ({...region, pixelsPerUv: 12}))}
  const update = send(changed)
  assert(update.packet.data.byteLength > 0)
  assert.deepStrictEqual(update.result, changed)
  assert.notStrictEqual(update.result[0].regions, first.result[0].regions)
  assert.strictEqual(first.result[0].regions[0].pixelsPerUv, Infinity, 'Revision changed a retained renderer snapshot')

  // Failed transmission cannot authorize a reference to unsent data.
  const neverSent = sender.prepare(source, retained)
  assert(neverSent.packet.data.byteLength > 0)
  const resend = sender.prepare(source, retained)
  assert.strictEqual(resend.packet.sequence, neverSent.packet.sequence)
  assert(resend.packet.data.byteLength > 0)
  receiver.receive(resend.packet); resend.commit()
  const next = sender.prepare(source, retained)
  const sequence = receiver.sequence, before = receiver.regions
  const corrupt = {...next.packet, entries: next.packet.entries.map((v, i) => i === 0 ? {...v, regionRevision: 1} : v)}
  assert.throws(() => receiver.receive(corrupt), /Unknown measurement reference/)
  assert.strictEqual(receiver.sequence, sequence)
  assert.strictEqual(receiver.regions, before)
  assert.throws(() => receiver.receive({...next.packet, sequence: sequence + 2}), /sequence/)
  receiver.receive(next.packet); next.commit()

  retained.splice(0, 1)
  send(source.slice(1))
  assert(!sender.regions.has(17) && !receiver.regions.has(17), 'Retired mesh retained transport regions')
  retained.unshift(17)
  assert(send(source).packet.data.byteLength > 0, 'A retired resource reused a forgotten payload')
  sender.clear(); receiver.clear()
  assert.strictEqual(sender.regions.size + receiver.regions.size, 0)
  assert(send(source).packet.data.byteLength > 0, 'Source reset reused an obsolete region version')
  // A late immutable measurement may still complete after its mesh frame was
  // retired. Its output is valid without retaining Native geometry ownership.
  const late = sender.prepare(source.slice(0, 1), [])
  assert.deepStrictEqual(receiver.receive(late.packet), source.slice(0, 1)); late.commit()
  const empty = sender.prepare([], [])
  receiver.receive(empty.packet); empty.commit()
  assert.strictEqual(sender.regions.size + receiver.regions.size, 0, 'Late snapshot created permanent history')
  const channel = new MessageChannel(), wireSender = new MeasurementSender(), wireReceiver = new MeasurementReceiver()
  try {
    let previous
    for (let i = 0; i < 3; ++i) {
      const transmission = wireSender.prepare(source, retained)
      const bytes = transmission.packet.data.byteLength
      const incoming = new Promise(resolve => channel.port2.once('message', resolve))
      channel.port1.postMessage(transmission.packet, transferList({measurements: transmission.packet}))
      transmission.commit()
      assert.strictEqual(transmission.packet.data.byteLength, 0)
      const decoded = wireReceiver.receive(await incoming)
      assert.deepStrictEqual(decoded, source)
      if (i) {
        assert.strictEqual(bytes, 0)
        assert.strictEqual(decoded[0].regions, previous[0].regions)
      } else assert(bytes > 0)
      previous = decoded
    }
    assert.strictEqual(wireReceiver.stats().reusedRegions, 2 * source[0].regions.length)
  } finally { channel.port1.close(); channel.port2.close() }
}
