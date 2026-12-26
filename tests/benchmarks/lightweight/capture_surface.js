'use strict'

// Freeze real CBDAM geometry for the Phase 1 GL comparison. This is a test
// consumer of the existing ABI, never an alternative product runtime.
const assert = require('assert'), fs = require('fs'), path = require('path')
const crypto = require('crypto')
const {TerraAbi} = require('../../reference/adapters/wasm/terra_abi')
const loader = require('../../reference/adapters/wasm/terra_wasm')
const {surfaceIds, bindReplacementPlan} = require('../../reference/sdk/js/terrain/surface_replacement')

async function main() {
  const [wasmPath, destination] = process.argv.slice(2)
  assert(wasmPath && destination, 'Usage: capture_surface.js WASM OUTPUT_DIRECTORY')
  const root = path.resolve(__dirname, '../../..'), output = path.resolve(destination)
  assert(output.startsWith(path.join(root, 'viewer_verify_output') + path.sep))
  assert(!fs.existsSync(output)); fs.mkdirSync(output, {recursive: true})
  const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
  const wasm = fs.readFileSync(wasmPath)
  const {instantiate} = require('../../../adapters/wasm/lightweight/terra_abi')
  await assert.rejects(instantiate(wasm, {radius: 6378000, heightScale: .015625}), /Unsupported terrain batch ABI/)
  const fixture = path.join(root, 'testdata/miniprogram/navigation_terrain')
  const catalogue = JSON.parse(fs.readFileSync(path.join(fixture, 'terrain-records.json')))
  const payload = fs.readFileSync(path.join(fixture, 'terrain-records.bin'))
  assert.strictEqual(sha(payload), catalogue.sha256)
  const records = new Map(catalogue.records.map(row => [row.key.join('/'), row]))
  const descriptor = {kind: 'global-geodetic', matrix_level_offset: 0, minimum_level: 0,
    maximum_level: 17, tile_size: 256, level_zero_columns: 2, level_zero_rows: 1,
    bounds: [[-180,-90],[180,90]]}
  const manifest = {formatVersion: 1, patchDimension: 64, transform: 'cylindrical',
    heightScale: catalogue.heightScale, minimumU: -180, minimumV: -90,
    maximumU: 180, maximumV: 90, radius: 6378000, texture: descriptor}
  const abi = new TerraAbi(await loader.instantiateTerraWasmBytes(wasm))
  const budget = {maximumChangeCount: 32, maximumPriorityUpdateCount: 256,
    maximumElapsedMs: 0, maximumNodeCount: 65536, meshBudgetBytes: 16 * 1024 * 1024}
  const chunks = [], buffers = new Map(), cuts = []
  let byteLength = 0, previous = null
  function store(array) {
    const data = Buffer.from(array.buffer, array.byteOffset, array.byteLength)
    const key = sha(data)
    if (!buffers.has(key)) {
      const aligned = (byteLength + 3) & ~3
      if (aligned !== byteLength) chunks.push(Buffer.alloc(aligned - byteLength))
      buffers.set(key, {key, offset: aligned, bytes: data.byteLength, type: array.constructor.name})
      chunks.push(Buffer.from(data)); byteLength = aligned + data.byteLength
    }
    return buffers.get(key)
  }
  try {
    abi.loadManifest(manifest); abi.setViewport(1280, 720, Math.PI / 6)
    abi.setGlobeTarget(116.5623, 40.74863)
    abi.setCamera({distance: 9567, tiltRadians: -76.3 * Math.PI / 180,
      yawRadians: 68.27680000002681 * Math.PI / 180})
    const indices = store(abi.getIndices())
    for (const threshold of [.02, .006, .0018597704681097907]) {
      let rounds = 0, requests = 0, confirmedNoData = 0
      for (; rounds < 1024; ++rounds) {
        const state = abi.advanceTerrain(threshold, budget), pending = abi.getRequests()
        requests += pending.length
        for (const request of pending) {
          const k = request.key, key = [request.kind, k.i, k.j, k.k].join('/')
          const row = records.get(key)
          assert(row, 'Uncaptured terrain key: ' + key)
          if (row.status === 404) {
            assert.strictEqual(request.kind, 2)
            // This catalogue records confirmed DETAIL patch_not_found responses.
            abi.noDataRecord(k); ++confirmedNoData
          } else {
            assert.strictEqual(row.status, 200)
            abi.submitRecord(request.kind, k, payload.subarray(row.offset, row.offset + row.bytes))
          }
        }
        if (!pending.length && !state.budgetExhausted && !state.pendingPriorityUpdateCount) break
      }
      assert(rounds < 1024, 'Real terrain did not settle')
      const packet = abi.prepareMeshFrame(threshold, budget)
      assert(packet.frame.coverageComplete && !packet.frame.omittedDrawCount)
      let proof = null
      if (previous) {
        const before = surfaceIds(previous.draws)
        const bytes = abi.replacementWorkBytes(packet.nativePlan, before)
        proof = await abi.createReplacementTask(packet.nativePlan, before, bytes).run()
        assert(bindReplacementPlan(proof, previous, packet), 'Native boundary proof lost complete cut membership')
      }
      abi.materializeMeshFrame(packet); abi.commitMeshFrame(packet)
      const resources = new Map([[indices.key, indices]])
      const draws = packet.draws.map(draw => {
        const mesh = abi.copyMeshResource(draw)
        const positions = store(mesh.positions), uv = store(mesh.textureUv)
        resources.set(positions.key, positions); resources.set(uv.key, uv)
        return {...draw, positions: positions.key, uv: uv.key}
      })
      cuts.push({id: 'cut-' + cuts.length, threshold, rounds, requests, confirmedNoData,
        frame: {...packet.frame, projectionView: Array.from(packet.frame.projectionView)},
        updateState: packet.updateState, nativeBoundaryProof: proof, draws,
        resources: [...resources.values()].map(({key, bytes}) => ({key, bytes}))})
      abi.presentFrame(packet.frame.sequence)
      previous = packet
    }
    assert(cuts[2].draws.length > 200, 'Dense real-terrain fixture lost its geometry')
    assert(cuts[2].draws.length > cuts[0].draws.length)
    const binary = Buffer.concat(chunks)
    const report = {schema: 'terra.lightweight-cbdam-input.v1', wasmSha256: sha(wasm),
      terrainSha256: sha(payload), manifest, viewport: {width: 1280, height: 720},
      indices: indices.key, buffers: [...buffers.values()], cuts,
      geometrySha256: sha(binary), geometryBytes: binary.length}
    fs.writeFileSync(path.join(output, 'geometry.bin'), binary)
    fs.writeFileSync(path.join(output, 'inputs.json'), JSON.stringify(report) + '\n')
    console.log('Real CBDAM cuts captured:', JSON.stringify(cuts.map(cut => ({
      id: cut.id, draws: cut.draws.length, bytes: cut.resources.reduce((sum, item) => sum + item.bytes, 0),
      rounds: cut.rounds, threshold: cut.threshold}))))
  } finally { abi.destroy() }
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1 })
