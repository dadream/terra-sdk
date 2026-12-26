const assert = require('assert')
const crypto = require('crypto')
const {membershipDigest,drawMembership,retainedPacketReceipt,TerrainInputDiagnostics} =
  require('../reference/sdk/js/terrain/terrain_input_diagnostics')
const {MeshFrames} = require('../reference/sdk/js/terrain/terra_mesh_frames')

function independentDigest(rows) {
  const unique = Array.from(new Map(rows.map(row => [row.join(','), row])).values())
    .sort((a, b) => { for (let i = 0; i < 5; ++i) if (a[i] !== b[i]) return a[i] - b[i]; return 0 })
  const body = Buffer.alloc(4 + unique.length * 20)
  body.writeUInt32LE(unique.length)
  unique.forEach((row, i) => row.forEach((value, j) => {
    const offset = 4 + i * 20 + j * 4
    if (j === 0 || j === 4) body.writeUInt32LE(value, offset)
    else body.writeInt32LE(value, offset)
  }))
  return {digest: crypto.createHash('sha256').update(Buffer.from('terra.terrain-members.v1\0'))
    .update(body).digest('hex'), count: unique.length}
}

function selection(id, owner = 1) {
  return {schema: 'terra.terrain-selection.v1', ownerGeneration: owner, controllerGeneration: 1,
    selectionCallId: id, recordRevision: id, heightRevision: id, selectionViewRevision: id,
    requestedThreshold: 10, planar: false,
    input: {schema: 'terra.lod-input.v2', digestAlgorithm: 'sha256',
      digest: crypto.createHash('sha256').update('fixture selection ' + id).digest('hex'),
      counts: {roots: 8, details: id, unavailable: 0, heightRanges: id}},
    coreAll: independentDigest([]), coreVisible: independentDigest([])}
}

function packet(id, draws, owner = 1) {
  return Object.assign({schema: 'terra.terrain-packet.v1', selection: selection(id, owner),
    planId: id, planSelectionRevision: 1, sequence: id, pendingMeshGroups: 0, mixed: false}, drawMembership(draws))
}

function run() {
  const special = [[0, -0x80000000, 0x7fffffff, -1, 0xffffffff], [2, 1, 2, 3, 7], [10, 1, 2, 3, 0]]
  for (const rows of [[], special, special.concat(special),
    Array.from({length: 1361}, (_, i) => [i % 40, -i, i * 3, -(i % 5), i % 8])]) {
    const before = JSON.stringify(rows)
    assert.deepStrictEqual(membershipDigest(rows), independentDigest(rows))
    assert.strictEqual(JSON.stringify(rows), before, 'Hashing mutated input ordering')
    assert.deepStrictEqual(membershipDigest(rows.slice().reverse()), membershipDigest(rows))
  }
  for (let field = 0; field < 5; ++field) {
    const row = [1, 2, 3, 4, 5], changed = row.slice(); ++changed[field]
    assert.notDeepStrictEqual(membershipDigest([row]), membershipDigest([changed]))
  }
  for (const row of [[-1,0,0,0,0], [0,0x80000000,0,0,0], [0,0,0,0,NaN], [0,0,0,0,0.5]])
    assert.throws(() => membershipDigest([row]), /Invalid terrain diagnostic member/)

  const draw = (id, flags = 0) => ({resourceId: id, key: {level: 1, i: id, j: 0, k: 0}, fragment: 0, flags})
  const a = draw(1), b = draw(2), c = draw(3, 1), d = draw(4)
  const old = packet(1, [a, c]), next = packet(2, [b, d, c])
  const state = new TerrainInputDiagnostics()
  state.accept(old); state.submit(old, 1, true, 1, 1)
  state.consume(next.selection)
  state.consume(next.selection, 99)
  assert.strictEqual(state.snapshot(1).consumed.selectionViewRevision, 2,
    'Observing a frozen operation relabeled it with the newest view')
  state.accept(old) // A valid old candidate must not relabel latest consumed input.
  let value = state.snapshot(1)
  assert.strictEqual(value.consumed.selectionCallId, 2)
  assert.strictEqual(value.accepted.selection.selectionCallId, 1)
  assert.strictEqual(value.presented.targetSelection.selectionCallId, 1)
  assert.strictEqual(value.presented.coverageOnly, true)
  state.accept(next)
  assert.strictEqual(state.snapshot(1).presented.sequence, 1, 'Candidate acceptance fabricated display')

  const frames = new MeshFrames()
  frames.presented = {draws: [a, c], resources: new Map([[1, {}], [3, {}]])}
  frames.candidate = {frame: {sequence: 2}, draws: [b, d, c], packetReceipt: next,
    resources: new Map([[2, {}], [4, {}], [3, {}]])}
  const retained = frames.prepareRetention(2, [a, b, c]).surface.packetReceipt
  assert.strictEqual(retained.mixed, true)
  assert.notStrictEqual(retained.terrain.digest, next.terrain.digest,
    'Mixed retention inherited the whole candidate membership')
  assert.deepStrictEqual(retained.terrain, independentDigest([[1,1,0,0,0],[1,2,0,0,0]]))
  assert.deepStrictEqual(retained.coverage, independentDigest([[1,3,0,0,0]]))
  assert.strictEqual(next.mixed, false, 'Retention mutated the accepted candidate')
  state.submit(retained, 2, false, 2, 0)
  value = state.snapshot(1)
  assert.strictEqual(value.presented.singleInputIdentity, null)
  assert.strictEqual(value.presented.targetSelection.selectionCallId, 2)
  const revision = value.presented.displayRevision
  state.submit(retained, 3, false, 2, 0)
  assert.strictEqual(state.snapshot(1).presented.displayRevision, revision)
  assert.strictEqual(state.snapshot(1).presented.submittedCameraVersion, 3)

  value.consumed.input.counts.roots = 999
  value.accepted.selection.input.digest = 'changed'
  value.presented.terrain.digest = 'changed'
  assert.strictEqual(state.snapshot(1).consumed.input.counts.roots, 8)
  assert.notStrictEqual(state.snapshot(1).accepted.selection.input.digest, 'changed')
  assert.notStrictEqual(state.snapshot(1).presented.terrain.digest, 'changed')
  state.restart()
  const restarted = state.snapshot(2)
  assert.strictEqual(restarted.consumed, null)
  assert.strictEqual(restarted.accepted, null)
  assert.strictEqual(restarted.presented.targetSelection.ownerGeneration, 1,
    'Worker restart relabeled the old display with its new owner')
  const fresh = packet(1, [d, c], 2)
  state.accept(fresh); state.submit(fresh, 4)
  assert.strictEqual(state.snapshot(2).consumed.ownerGeneration, 2)
  assert.strictEqual(state.snapshot(2).presented.singleInputIdentity, fresh.selection.input.digest)
  state.submit(null, 5)
  assert.strictEqual(state.snapshot(2).presented, null)
  assert.strictEqual(retainedPacketReceipt(null, [a]), null, 'Unknown origin became a fabricated input identity')
  assert.strictEqual(frames.ledger.bytes, 0)
}

module.exports = {run,packet,selection}
if (require.main === module) { run(); console.log('Canonical input diagnostics preserve operation and mixed display origins') }
