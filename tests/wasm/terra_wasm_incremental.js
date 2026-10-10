const assert = require('assert')
const fs = require('fs')
const path = require('path')
const loader = require('../../adapters/wasm/terra_wasm')
const { TerraAbi, REQUEST_ROOT } = require('../../adapters/wasm/terra_globe_runtime')
const { createReplacementTask } = require('../../sdk/js/terrain/surface_replacement')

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
      texture: { kind: 'global-geodetic', matrix_level_offset: 0, maximum_level: 8, minimum_level: 0,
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
      if (step === 0) {
        const before = abi.getUpdateState()
        const prepared = abi.advanceTerrain(1, budget)
        assert(prepared.modelRevision > before.modelRevision,
          'Root height arrival with unchanged topology did not change model identity')
        assert.strictEqual(abi.getUpdateState().modelRevision, before.modelRevision,
          'Height preparation changed the published candidate version')
        assert.deepStrictEqual(abi.getFrame(), frame)
      }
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
    const revision = abi.getUpdateState().modelRevision
    abi.presentFrame(frame.sequence)
    frame = abi.updateStep(1, budget)
    assert(frame.decisionsComplete)
    assert.strictEqual(abi.getUpdateState().priorityUpdateCount, 0)
    assert.strictEqual(abi.getUpdateState().heightBuildCount, 0)
    assert(abi.getUpdateState().heightBytes > 0)
    assert.strictEqual(abi.getUpdateState().modelRevision, revision)
    assert(abi.getMeshResources().every(draw => copied.has(draw.resourceId)),
      'A stable update must not allocate new mesh identities')
    const positions = new Float32Array(abi.copyVector('terra_get_position_buffer', 4))
    const uv = new Float32Array(abi.copyVector('terra_get_texture_uv_buffer', 4))
    meshes.forEach(draw => {
      const mesh = copied.get(draw.resourceId)
      assert.deepStrictEqual(positions.slice(draw.firstVertex * 3,
        (draw.firstVertex + draw.vertexCount) * 3), mesh.positions)
      assert.deepStrictEqual(uv.slice(draw.firstVertex * 2,
        (draw.firstVertex + draw.vertexCount) * 2), mesh.textureUv)
    })
    assert(abi.getUpdateState().legacyBufferBytes > 0)
    abi.presentFrame(frame.sequence)
    abi.setCamera({ distance: 15000000 - 6378000, tiltRadians: -0.2, yawRadians: 0.5 })
    // Exercise the real Wasm clock import, not just deterministic work limits.
    frame = abi.updateStep(1, Object.assign({}, budget, { maximumElapsedMs: 10 }))
    assert(abi.getUpdateState().priorityUpdateCount <= 2)
    assert.strictEqual(abi.getUpdateState().modelRevision, revision)
    assert.throws(() => abi.presentFrame(frame.sequence - 1), /Terra status 2/)
    const published = abi.getUpdateState(), held = abi.getMeshResources()
    let advanced = 0
    for (let i = 0; i < 12; ++i) {
      const progress = abi.advanceTerrain(1, budget)
      advanced += progress.priorityUpdateCount
      assert(progress.priorityUpdateCount <= 2)
      assert.strictEqual(progress.sequence, frame.sequence)
    }
    assert(advanced > 0, 'A held candidate prevented native priority progress')
    assert.deepStrictEqual(abi.getFrame(), frame, 'Model work mutated the published frame')
    assert.strictEqual(abi.getUpdateState().pendingPriorityUpdateCount, published.pendingPriorityUpdateCount,
      'Model progress overwrote the published candidate state')
    assert.deepStrictEqual(abi.getMeshResources(), held)
    held.forEach(draw => {
      const mesh = abi.copyMeshResource(draw), original = copied.get(draw.resourceId)
      assert.deepStrictEqual(mesh.positions, original.positions)
      assert.deepStrictEqual(mesh.textureUv, original.textureUv)
    })
    abi.presentFrame(frame.sequence)
  } finally {
    abi.destroy()
  }
  const replay = new TerraAbi(module)
  try {
    replay.loadManifest({formatVersion: 1, patchDimension: 64, transform: 'cylindrical',
      heightScale: 1, minimumU: -180, minimumV: -90, maximumU: 180, maximumV: 90, radius: 6378000,
      texture: {kind: 'global-geodetic', matrix_level_offset: 0, maximum_level: 8, minimum_level: 0,
        tile_size: 256, level_zero_columns: 2, level_zero_rows: 1, bounds: [[-180,-90],[180,90]]}})
    replay.setViewport(640, 360, Math.PI / 4)
    replay.setGlobeTarget(116.4074, 39.9042)
    const detail = fs.readFileSync(path.join(__dirname, '../../testdata/miniprogram/golden/globe_patch_record.bin'))
    let previousSurface = null, replacementChecks = 0
    const step = receive => {
      const f = replay.updateStep(0.0018597704681097907, {maximumChangeCount: 16,
        maximumPriorityUpdateCount: 256, maximumElapsedMs: 0, maximumNodeCount: 65536, meshBudgetBytes: 8*1024*1024})
      const requests = replay.getRequests()
      if (receive) requests.forEach(r => replay.submitRecord(r.kind, r.key, r.kind === REQUEST_ROOT ? root : detail))
      if (f.coverageComplete && replacementChecks < 12) {
        const draws = replay.getMeshResources()
        const next = {draws, indices: replay.getIndices(),
          meshResources: new Map(draws.map(draw => [draw.resourceId, replay.copyMeshResource(draw)]))}
        if (previousSurface) {
          const task = createReplacementTask(previousSurface, next, true)
          let result
          for (let i = 0; i < 10000; ++i) {
            result = task.step()
            if (result.done) break
          }
          assert(result.done && result.value, 'Real CBDAM surfaces could not establish replacement dependencies')
          for (const [key, surface] of [['before', previousSurface], ['after', next]]) {
            const expected = surface.draws.filter(draw => !(draw.flags & 1)).map(draw => draw.resourceId).sort((a, b) => a - b)
            const actual = [].concat(...result.value.map(group => group[key])).map(draw => draw.resourceId).sort((a, b) => a - b)
            assert.deepStrictEqual(actual, expected, 'A native fragment was lost or duplicated by replacement grouping')
          }
          ++replacementChecks
        }
        previousSurface = next
      }
      replay.presentFrame(f.sequence)
      return f.decisionsComplete && requests.length === 0
    }
    for (let i=0; i<12; ++i) step(true)
    const heldFrame = replay.updateStep(0.0018597704681097907, {maximumChangeCount: 1,
      maximumPriorityUpdateCount: 2, maximumElapsedMs: 0})
    const heldMeshes = replay.getMeshResources()
    const heldContent = new Map(heldMeshes.map(draw => [draw.resourceId, replay.copyMeshResource(draw)]))
    replay.setCamera({distance: 500, tiltRadians: -1, yawRadians: 0.5})
    let builtHeights = 0, newRequests = 0
    for (let i=0; i<32; ++i) {
      const progress = replay.advanceTerrain(0.0018597704681097907, {
        maximumChangeCount: 4, maximumPriorityUpdateCount: 256, maximumElapsedMs: 0,
        maximumNodeCount: 128, meshBudgetBytes: 8*1024*1024})
      builtHeights += progress.heightBuildCount
      replay.getRequests().forEach(r => {
        ++newRequests
        replay.submitRecord(r.kind, r.key, r.kind === REQUEST_ROOT ? root : detail)
      })
    }
    assert(builtHeights > 0 && newRequests > 0,
      'Held display prevented request frontier and height preparation from advancing')
    assert.deepStrictEqual(replay.getFrame(), heldFrame)
    assert.deepStrictEqual(replay.getMeshResources(), heldMeshes)
    heldMeshes.forEach(draw => {
      const actual = replay.copyMeshResource(draw), expected = heldContent.get(draw.resourceId)
      assert.deepStrictEqual(actual.positions, expected.positions)
      assert.deepStrictEqual(actual.textureUv, expected.textureUv)
    })
    replay.presentFrame(heldFrame.sequence)
    for (let i=0; i<8; ++i) {
      replay.setCamera({distance: 6378000*(i%2 ? 2.6 : 0.3), tiltRadians: i%2 ? -Math.PI/4 : 0, yawRadians: i*37*Math.PI/180})
      for (let j=0; j<3; ++j) step(false)
    }
    replay.setCamera({distance: 19509657.618864898, tiltRadians: 0, yawRadians: 0})
    let settled = false
    for (let i=0; i<200 && !settled; ++i) settled = step(true)
    assert(settled, 'Returning to a cached view stalled with no request or pending priority work')
    assert(replacementChecks >= 8, 'Insufficient real CBDAM replacement transitions exercised')
    const state = replay.getUpdateState()
    assert(state.heightBytes <= 32*1024*1024 && state.decodedRecordBytes <= 16*1024*1024)
  } finally { replay.destroy() }
  process.stdout.write('Wasm incremental update and resource lifetime contracts passed.\n')
}

main().catch(error => {
  process.stderr.write(error.stack + '\n')
  process.exitCode = 1
})
