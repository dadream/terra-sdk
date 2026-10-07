const assert = require('assert')
const fs = require('fs')
const path = require('path')
const loader = require('../../apps/miniprogram/utils/terra_wasm')
const { TerraAbi, REQUEST_ROOT } = require('../../apps/miniprogram/utils/terra_globe_runtime')

async function main() {
  const wasmPath = process.argv[2]
  assert(wasmPath, 'A Wasm build path is required')
  const module = await loader.instantiateTerraWasmBytes(fs.readFileSync(wasmPath))
  const abi = new TerraAbi(module)
  const root = fs.readFileSync(path.join(__dirname,
    '../../testdata/miniprogram/golden/globe_root_0_record.bin'))
  try {
    assert(abi.incrementalLayout, 'The build does not expose the incremental extension')
    abi.loadManifest({
      formatVersion: 1, patchDimension: 64, transform: 'cylindrical',
      heightScale: 0.001953125, minimumU: -180, minimumV: -90,
      maximumU: 180, maximumV: 90, radius: 6378000,
      texture: { matrix_level_offset: 0, maximum_level: 8, minimum_level: 0,
        tile_size: 256, level_zero_columns: 2, level_zero_rows: 1,
        bounds: [[-180, -90], [180, 90]] }
    })
    abi.setViewport(1280, 720, Math.PI / 6)
    const budget = { maximumChangeCount: 1, maximumPriorityUpdateCount: 2,
      maximumElapsedMs: 0 }
    const first = abi.updateStep(1, budget)
    const initial = abi.getUpdateState()
    assert.strictEqual(initial.priorityUpdateCount, 2)
    assert.strictEqual(initial.pendingPriorityUpdateCount, 6)
    assert(initial.budgetExhausted && !first.decisionsComplete)
    assert.strictEqual(initial.legacyBufferBytes, 0)
    let frame = first
    for (let step = 0; step < 12 && !frame.decisionsComplete; step += 1) {
      abi.getRequests().forEach(request => {
        if (request.kind === REQUEST_ROOT) abi.submitRecord(request.kind, request.key, root)
      })
      abi.presentFrame(frame.sequence)
      frame = abi.updateStep(1, budget)
      assert(abi.getUpdateState().priorityUpdateCount <= 2)
    }
    assert(frame.decisionsComplete && frame.coverageComplete)
    const meshes = abi.getMeshResources()
    assert.strictEqual(meshes.length, frame.drawCount)
    const copied = new Map()
    meshes.forEach(draw => {
      if (!copied.has(draw.resourceId)) copied.set(draw.resourceId, abi.copyMeshResource(draw))
      assert.strictEqual(copied.get(draw.resourceId).positions.length, draw.vertexCount * 3)
      assert.strictEqual(copied.get(draw.resourceId).textureUv.length, draw.vertexCount * 2)
    })
    assert.strictEqual(copied.size, 16, 'Root coverage and visible draws must share content IDs')
    assert.strictEqual(abi.getUpdateState().legacyBufferBytes, 0,
      'Reading individual meshes must not assemble full legacy arrays')
    const revision = abi.getUpdateState().meshRevision
    abi.presentFrame(frame.sequence)
    frame = abi.updateStep(1, budget)
    assert(frame.decisionsComplete)
    assert.strictEqual(abi.getUpdateState().priorityUpdateCount, 0)
    assert.strictEqual(abi.getUpdateState().heightBuildCount, 0)
    assert(abi.getUpdateState().heightBytes > 0)
    assert.strictEqual(abi.getUpdateState().meshRevision, revision)
    assert(abi.getMeshResources().every(draw => copied.has(draw.resourceId)),
      'A stable update must not allocate new mesh identities')
    const positions = abi.getPositions(frame.positionFloatCount)
    const uv = abi.getTextureUv(frame.textureFloatCount)
    meshes.forEach(draw => {
      const mesh = copied.get(draw.resourceId)
      assert.deepStrictEqual(positions.slice(draw.firstVertex * 3,
        (draw.firstVertex + draw.vertexCount) * 3), mesh.positions)
      assert.deepStrictEqual(uv.slice(draw.firstVertex * 2,
        (draw.firstVertex + draw.vertexCount) * 2), mesh.textureUv)
    })
    assert(abi.getUpdateState().legacyBufferBytes > 0)
    abi.presentFrame(frame.sequence)
    abi.setCamera({ distance: 15000000, tiltRadians: -0.2, yawRadians: 0.5 })
    // Exercise the real Wasm clock import, not just deterministic work limits.
    frame = abi.updateStep(1, Object.assign({}, budget, { maximumElapsedMs: 10 }))
    assert(abi.getUpdateState().priorityUpdateCount <= 2)
    assert.strictEqual(abi.getUpdateState().meshRevision, revision)
    assert.throws(() => abi.presentFrame(frame.sequence - 1), /Terra status 2/)
    abi.presentFrame(frame.sequence)
  } finally {
    abi.destroy()
  }
  process.stdout.write('Wasm incremental update and resource lifetime contracts passed.\n')
}

main().catch(error => {
  process.stderr.write(error.stack + '\n')
  process.exitCode = 1
})
