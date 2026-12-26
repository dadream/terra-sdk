'use strict'
const assert = require('assert'), fs = require('fs'), path = require('path')
const {instantiate, STATUS, VERSION, MAXIMUM_RECORD_BATCH} = require('../../adapters/wasm/lightweight/terra_abi')
const {WORKER_PROTOCOL, TERRA_BATCH_ABI_VERSION, MAXIMUM_RECORD_BATCH: CONTRACT_RECORD_BATCH, exchangeRequest, standardLayoutBytes} =
  require('../../adapters/wasm/lightweight/core_contract')

async function main() {
  const [wasmPath] = process.argv.slice(2)
  assert(wasmPath, 'Expected batch Wasm')
  assert.strictEqual(VERSION, 55)
  assert.strictEqual(TERRA_BATCH_ABI_VERSION, 55)
  assert.strictEqual(WORKER_PROTOCOL, 9)
  assert.strictEqual(MAXIMUM_RECORD_BATCH, 32)
  assert.strictEqual(CONTRACT_RECORD_BATCH, 32)
  // Verify standardLayoutBytes accepts both quadrant-split and 2,145-vertex native even shapes (pattern 0..3) only.
  const nativeEven = {sources: new Uint16Array(2145 * 3), weights: new Float64Array(2145 * 3),
    uv: new Float32Array(2145 * 2), indices: new Uint16Array(4096 * 3), cells: new Uint8Array(2145 * 2)}
  assert.strictEqual(standardLayoutBytes(64, 0, nativeEven), 110376)
  assert.strictEqual(standardLayoutBytes(64, 3, nativeEven), 110376)
  assert.strictEqual(standardLayoutBytes(64, 4, nativeEven), 0)
  const wasmBytes = fs.readFileSync(wasmPath)
  const config = {radius: 6378000, heightScale: .015625}
  // A mismatched module must be rejected before any native layout access.
  // capture_surface.js also exercises the real historical binary separately.
  for (const exports of [{}, {terra_abi_version: () => 49}]) {
    const webAssembly = {Memory: WebAssembly.Memory, instantiate: async () => ({exports})}
    await assert.rejects(instantiate(wasmBytes, config, {webAssembly}), /Unsupported terrain batch ABI/)
  }
  const directory = path.resolve(__dirname, '../../testdata/miniprogram/navigation_terrain')
  const catalogue = JSON.parse(fs.readFileSync(path.join(directory, 'terrain-records.json')))
  const payload = fs.readFileSync(path.join(directory, 'terrain-records.bin'))
  const findRecord = row => {
    const input = catalogue.records.find(record => record.key.join('/') === [row.kind, ...row.id].join('/'))
    assert(input && input.status === 200, 'Missing fixture record ' + [row.kind, ...row.id].join('/'))
    return payload.subarray(input.offset, input.offset + input.bytes)
  }
  const core = await instantiate(wasmBytes, config)
  try {
    assert.strictEqual(Object.keys(core.exports).filter(name => name.startsWith('terra_')).length, 24,
      'Wasm export count must remain exact 24')
    const camera = {width: 640, height: 360, longitude: 0, latitude: 0, range: 12756000}
    core.setCamera(camera)
    assert.throws(() => core.setCamera({...camera, width: 1.5}), /Invalid integer/)
    assert.throws(() => core.setCamera({...camera, targetHeight: NaN}), /Invalid numeric/)
    const state = core.step(.1, {topologyChanges: 0})
    const requests = core.readRequests(state.revision, true).requests.filter(row => row.kind === 1)
    assert.strictEqual(requests.length, 8)
    assert.deepStrictEqual(core.submitRecords([{...requests[0], status: 1}]), [STATUS.invalid])
    assert.deepStrictEqual(core.submitRecords([{...requests[0], data: new Uint8Array([0, 0, 0])}]), [STATUS.badRecord])
    // 1. Multi-record batch (>2): submit all 8 roots in a single submitRecords call.
    const rootInputs = requests.map(row => ({...row, data: findRecord(row)}))
    assert.deepStrictEqual(core.submitRecords(rootInputs), rootInputs.map(() => 0))
    // 2. 32-record batch accepted; 33-record batch rejected (both ABI and core_contract).
    const thirtyTwo = Array.from({length: 32}, () => ({...requests[0], status: 1}))
    assert.deepStrictEqual(core.submitRecords(thirtyTwo), thirtyTwo.map(() => STATUS.invalid))
    assert.throws(() => core.submitRecords([...thirtyTwo, thirtyTwo[0]]), /At most 32 records/)
    assert.strictEqual(exchangeRequest({threshold: .1, records: thirtyTwo}, 64).records.length, 32)
    assert.throws(() => exchangeRequest({threshold: .1, records: [...thirtyTwo, thirtyTwo[0]]}, 64), /Invalid numeric exchange/)
    assert.strictEqual(exchangeRequest({threshold: .1, records: [{...requests[0], status: 1, flags: 1}]}, 64).records[0].descendantTermination, true)
    // 3. Payload-byte-aware sub-batching: total payload > scratchBytes - 16384 splits into
    // multiple terra_submit_records calls without throwing 'exceeds transfer credit'.
    const largeChunk = new Uint8Array(60000) // <= maximumEncoded (71,696 B); 2 fit in 143,392 B payload, 5 split into 2+2+1=3 Wasm calls
    const oversizedTotalBatch = Array.from({length: 5}, () => ({...requests[0], status: 0, data: largeChunk}))
    let nativeCalls = 0
    const origCall = core.call.bind(core)
    core.call = (name, ...args) => { if (name === 'terra_submit_records') ++nativeCalls; return origCall(name, ...args) }
    try {
      const subStatuses = core.submitRecords(oversizedTotalBatch)
      assert.deepStrictEqual(subStatuses, oversizedTotalBatch.map(() => STATUS.badRecord))
      assert.strictEqual(nativeCalls, 3, 'Expected payload-aware sub-batching to split 5×60KB into 3 Wasm calls (2+2+1)')
    } finally { delete core.call }
    let ready
    for (let i = 0; i < 20; ++i) ready = core.step(.1, {topologyChanges: 0})
    const cut = core.beginCut(ready.revision)
    assert(!core.captureCut(cut.handle, 1).complete)
    core.step(.1, {topologyChanges: 0})
    assert.throws(() => core.captureCut(cut.handle, 1), /status 3/)
    assert(core.stats().captureMetadataBytes > 0, 'Failed partial capture silently refunded held inputs')
    core.releaseCut(cut.handle)
    ready = core.step(.1, {topologyChanges: 0})
    const complete = core.beginCut(ready.revision)
    assert(core.captureCut(complete.handle, 8).complete)
    const draw = core.readDraws(complete.handle).draws.find(row => row.valid)
    const before = core.sampleSurface(complete.handle, draw.slot, 0, 256)
    const positions = new Float32Array(256 * 3)
    core.copySamples(complete.handle, draw.slot, 0, 96, 'positions', positions)
    // Force actual memory.grow while the native snapshot owns its inputs.
    // Borrowed views detach; offsets/leases remain usable after reacquisition.
    const oldView = new Uint8Array(core.memory.buffer)
    core.memory.grow(1)
    assert.strictEqual(oldView.byteLength, 0)
    const after = core.sampleSurface(complete.handle, draw.slot, 0, 256)
    assert.deepStrictEqual(after, before)
    core.copySamples(complete.handle, draw.slot, 96, 160, 'positions', positions)
    assert.deepStrictEqual(positions, before.positions, 'Both sampling slices must use current Wasm memory')
    const uv = new Float32Array(256 * 2)
    if (after.uv) {
      core.copySamples(complete.handle, draw.slot, 0, 256, 'uv', uv)
      assert.deepStrictEqual(uv, after.uv)
    } else {
      assert.throws(() => core.copySamples(complete.handle, draw.slot, 0, 256, 'uv', uv), /Missing captured terrain uv/)
    }
    assert.deepStrictEqual(core.evict([{level: draw.level, id: draw.id, node: true}]), [STATUS.invalid],
      'Permanent root coverage was evicted')
    core.releaseCut(complete.handle)
    assert.strictEqual(core.stats().captures, 0)
  } finally {
    const memory = core.memory
    core.destroy()
    assert.strictEqual(core.memory, null)
    const prefix = new Uint8Array(memory.buffer, 0, 256).slice()
    assert.throws(() => core.setCamera({width: 1, height: 1}), /destroyed/)
    assert.throws(() => core.step(.1), /destroyed/)
    assert.throws(() => core.submitRecords([]), /destroyed/)
    assert.deepStrictEqual(new Uint8Array(memory.buffer, 0, 256), prefix, 'Use after destroy wrote to freed workspace')
  }
  core.destroy()

  // 4. flags & 1 (descendantTermination) subtree pruning + decoupled imageryAnchorSpan +
  //    terminalCurvatureOnly + view-budget maximumDataLevel + speculative prefetch.
  const pruneCore = await instantiate(wasmBytes, config)
  try {
    const closeCamera = {width: 1280, height: 720, longitude: 116.5623, latitude: 40.74863, range: 7400, tilt: -78 * Math.PI / 180}
    pruneCore.setCamera(closeCamera)
    let st = pruneCore.step(.002, {topologyChanges: 0})
    const roots = pruneCore.readRequests(st.revision, true).requests.filter(r => r.kind === 1)
    assert.deepStrictEqual(pruneCore.submitRecords(roots.map(r => ({...r, data: findRecord(r)}))), roots.map(() => 0))
    for (let i = 0; i < 20; ++i) st = pruneCore.step(.002, {heightOperations: 8, topologyChanges: 0})
    // Confirm NO_DATA with flags: 1 on all L0 details -> L1 children inherit no_data automatically!
    st = pruneCore.step(.002, {heightOperations: 8, topologyChanges: 32, requestFrontier: 32})
    const l0Details = pruneCore.readRequests(st.revision, true).requests.filter(r => r.kind === 2 && r.level === 0 && !r.inputPresent)
    assert(l0Details.length > 0, 'Expected missing L0 details')
    assert.deepStrictEqual(pruneCore.submitRecords(l0Details.map(r => ({...r, status: 1, flags: 1}))), l0Details.map(() => 0))
    // Also mark remaining L0 roots terminal so shared L1 children have both parents terminal.
    const allL0 = roots.map(r => ({kind: 2, level: 0, id: r.id, status: 1, flags: 1}))
    pruneCore.submitRecords(allL0)
    for (let i = 0; i < 40; ++i) st = pruneCore.step(.002, {heightOperations: 8, topologyChanges: 32, requestFrontier: 32})
    const afterPrune = pruneCore.readRequests(st.revision, true).requests.filter(r => r.kind === 2 && r.level >= 1)
    assert(afterPrune.length > 0 && afterPrune.every(r => r.inputPresent),
      'flags & 1 descendant termination did not prune L1+ missing detail requests')
    // Verify speculative prefetch emits visible L+1 children (flags & 8) when strictly below maximumDataLevel.
    const specCore = await instantiate(wasmBytes, config)
    try {
      specCore.setCamera(closeCamera)
      let sp = specCore.step(.002, {topologyChanges: 0})
      const sRoots = specCore.readRequests(sp.revision, true).requests.filter(r => r.kind === 1)
      specCore.submitRecords(sRoots.map(r => ({...r, data: findRecord(r)})))
      for (let i = 0; i < 20; ++i) sp = specCore.step(.002, {heightOperations: 8, topologyChanges: 0})
      sp = specCore.step(.002, {heightOperations: 8, topologyChanges: 32, requestFrontier: 32,
        maximumDataLevel: 4, allowSpeculativeRequests: true})
      const packed = specCore.readRequests(sp.revision, true, 128, 256, true).requests
      const dv = new DataView(packed.buffer, packed.byteOffset, packed.byteLength)
      let speculativeCount = 0
      for (let off = 0; off < packed.byteLength; off += 32) {
        const level = dv.getUint32(off + 4, true), flags = dv.getUint32(off + 24, true)
        if (flags & 8) { ++speculativeCount; assert(level < 4, 'Speculative request reached/exceeded maximumDataLevel') }
      }
      assert(speculativeCount > 0 && speculativeCount <= 16, 'Expected bounded +1 speculative requests, got ' + speculativeCount)
      // Unknown v1 manifest (maximumDataLevel === maximumLevel, no proven DEM cap) must emit 0 speculative requests.
      const v1Core = await instantiate(wasmBytes, {...config, maximumLevel: 30, maximumDataLevel: 30})
      try {
        v1Core.setCamera(closeCamera)
        let v1s = v1Core.step(.002, {topologyChanges: 0})
        const v1Roots = v1Core.readRequests(v1s.revision, true).requests.filter(r => r.kind === 1)
        v1Core.submitRecords(v1Roots.map(r => ({...r, data: findRecord(r)})))
        for (let i = 0; i < 20; ++i) v1s = v1Core.step(.002, {heightOperations: 8, topologyChanges: 0})
        v1s = v1Core.step(.002, {heightOperations: 8, topologyChanges: 32, requestFrontier: 32, allowSpeculativeRequests: true})
        const v1Packed = v1Core.readRequests(v1s.revision, true, 128, 256, true).requests
        const v1Dv = new DataView(v1Packed.buffer, v1Packed.byteOffset, v1Packed.byteLength)
        for (let off = 0; off < v1Packed.byteLength; off += 32) {
          assert.strictEqual(v1Dv.getUint32(off + 24, true) & 8, 0, 'Unknown v1 server must not emit speculative requests')
        }
      } finally { v1Core.destroy() }
    } finally { specCore.destroy() }
    // Verify decoupled imageryAnchorSpan + terminalCurvatureOnly + view-budget maximumDataLevel stops
    // once level/2 + 6 > maximumImageryAnchorDepth (e.g. L >= 4 for depth 7, L >= 20 for depth 15).
    const runDepth = async terminalCurvatureOnly => {
      const c = await instantiate(wasmBytes, {...config, maximumLevel: 12})
      try {
        c.setCamera(closeCamera)
        let s = c.step(.002, {topologyChanges: 0})
        const rs = c.readRequests(s.revision, true).requests.filter(r => r.kind === 1)
        c.submitRecords(rs.map(r => ({...r, data: findRecord(r)})))
        const bud = {heightOperations: 8, topologyChanges: 32, requestFrontier: 32,
          maximumImageryAnchorDepth: 7, imageryAnchorSpan: .0002, maximumDataLevel: 2, terminalCurvatureOnly}
        let maxLevel = 0, missingAboveCap = 0
        for (let i = 0; i < 80; ++i) {
          s = c.step(.002, bud)
          if (!s.snapshotReady) continue
          const reqs = c.readRequests(s.revision, true).requests.filter(r => r.kind === 2 && !r.inputPresent)
          for (const r of reqs) if (r.level >= 2) ++missingAboveCap
          if (reqs.length) c.submitRecords(reqs.slice(0, 32).map(r => ({...r, status: 1, flags: 1})))
        }
        const cut = c.beginCut(s.revision)
        while (!c.captureCut(cut.handle, 32).complete) {}
        let first = 0, batch
        do {
          batch = c.readDraws(cut.handle, first, 64); first += batch.written
          for (const d of batch.draws) if (d.valid && d.visible) maxLevel = Math.max(maxLevel, d.level)
        } while (!batch.finished)
        c.releaseCut(cut.handle)
        return {patches: s.patchCount, maxLevel, missingAboveCap}
      } finally { c.destroy() }
    }
    const decoupled = await runDepth(true)
    const coupled = await runDepth(false)
    assert.strictEqual(decoupled.missingAboveCap, 0, 'View-budget maximumDataLevel leaked missing requests >= cap')
    assert(decoupled.maxLevel <= 4, 'Decoupled terrain did not stop at data_level + even promotion: ' + decoupled.maxLevel)
    assert(decoupled.patches < coupled.patches,
      `Expected decoupled patches (${decoupled.patches}) < coupled patches (${coupled.patches})`)

    // 5. ABI 55 HorizonBaseRing contract: flag packing, draw flags (BASE_RING=4, TERMINAL_NO_DATA=8),
    //    profile caps (48/72/150), high-altitude auto-disable (>150 km), zero-404 data cap, & 0->78 tilt.
    assert.strictEqual(exchangeRequest({threshold: .002, budget: {horizonBaseRing: true, maxHorizonFragments: 48}}, 64).budget.maxHorizonFragments, 48)
    assert.strictEqual(exchangeRequest({threshold: .002, budget: {horizonBaseRing: false, maxHorizonFragments: 0}}, 64).budget.horizonBaseRing, false)
    assert.throws(() => exchangeRequest({threshold: .002, budget: {horizonBaseRing: 1}}, 64), /Invalid horizonBaseRing/)
    assert.throws(() => exchangeRequest({threshold: .002, budget: {maxHorizonFragments: 1024}}, 64), /Invalid horizon base ring/)
    assert.throws(() => exchangeRequest({threshold: .002, budget: {maxHorizonFragments: -1}}, 64), /Invalid horizon base ring/)

    const ringCore = await instantiate(wasmBytes, {...config, maximumLevel: 12})
    try {
      const nadirCam = {width: 1280, height: 720, longitude: 117.107, latitude: 36.256, range: 7400, tilt: 0}
      const tiltCam = {...nadirCam, tilt: -78 * Math.PI / 180}
      const highCam = {...nadirCam, range: 500000}
      const detailRec = catalogue.records.find(r => r.key[0] === 2 && r.status === 200)
      assert(detailRec, 'Expected detail fixture record')
      const detailBytes = payload.subarray(detailRec.offset, detailRec.offset + detailRec.bytes)
      const readAllDraws = rev => {
        const cut = ringCore.beginCut(rev)
        while (!ringCore.captureCut(cut.handle, 32).complete) {}
        const all = []
        let first = 0, b
        do { b = ringCore.readDraws(cut.handle, first, 64); first += b.written; all.push(...b.draws) } while (!b.finished)
        ringCore.releaseCut(cut.handle)
        return all.filter(d => d.valid)
      }
      ringCore.setCamera(nadirCam)
      assert.throws(() => ringCore.step(.002, {horizonBaseRing: true, maxHorizonFragments: 1024}), /Invalid horizon base ring/)
      let rs = ringCore.step(.002, {topologyChanges: 0})
      const rRoots = ringCore.readRequests(rs.revision, true).requests.filter(r => r.kind === 1)
      assert.deepStrictEqual(ringCore.submitRecords(rRoots.map(r => ({...r, data: findRecord(r)}))), rRoots.map(() => 0))
      // Default horizonBaseRing=false produces 0 baseRing draws.
      for (let i = 0; i < 20; ++i) rs = ringCore.step(.002, {heightOperations: 8, topologyChanges: 0})
      assert.strictEqual(readAllDraws(rs.revision).filter(d => d.baseRing).length, 0, 'Expected 0 baseRing draws when disabled')
      // Converge with horizonBaseRing=true, maxHorizonFragments=48, maximumDataLevel=8, allowSpeculativeRequests=true.
      const ringBudget = {heightOperations: 16, inputChanges: 64, priorityUpdates: 1024, topologyChanges: 32,
        requestFrontier: 64, maximumDataLevel: 8, terminalCurvatureOnly: true, allowSpeculativeRequests: true,
        horizonBaseRing: true, maxHorizonFragments: 48}
      let leakedAboveCap = 0
      for (let i = 0; i < 120; ++i) {
        rs = ringCore.step(.002, ringBudget)
        if (!rs.snapshotReady) continue
        const reqs = ringCore.readRequests(rs.revision, true, 128, 512).requests.filter(r => r.kind === 2 && !r.inputPresent)
        for (const r of reqs) if (r.level >= 8) ++leakedAboveCap
        if (reqs.length) ringCore.submitRecords(reqs.slice(0, 32).map(r => ({...r, status: 0, data: detailBytes})))
        else if (!rs.workPending && rs.topologyChanges === 0) break
      }
      assert.strictEqual(leakedAboveCap, 0, 'HorizonBaseRing leaked missing requests >= maximumDataLevel')
      const nadirDraws = readAllDraws(rs.revision)
      const ringDraws = nadirDraws.filter(d => d.baseRing)
      const cappedRing = ringDraws.filter(d => d.level <= 8)
      assert(cappedRing.length > 0 && cappedRing.length <= 48, `Expected 1..48 capped baseRing draws, got ${cappedRing.length}`)
      assert(nadirDraws.every(d => !(d.visible && d.baseRing) && Boolean(d.flags & 4) === d.baseRing && Boolean(d.flags & 8) === d.terminalNoData),
        'Draw flags/booleans inconsistent')
      assert(ringDraws.filter(d => d.level > 8).every(d => d.terminalNoData), 'Non-terminal baseRing draw exceeded maximumDataLevel')
      assert(nadirDraws.some(d => d.terminalNoData && (d.flags & 8)), 'Expected terminalNoData flag on DEM-capped draws')
      // Frame #0 after 0 -> 78 tilt (topologyChanges: 0): pre-refined horizon geometry exposed with 0% L0!
      ringCore.setCamera(tiltCam)
      for (let i = 0; i < 8; ++i) {
        rs = ringCore.step(.002, {...ringBudget, topologyChanges: 0, priorityUpdates: 2048})
        if (rs.snapshotReady) break
      }
      assert(rs.snapshotReady, 'Frame #0 priority scan after tilt did not finish')
      const tiltDraws = readAllDraws(rs.revision).filter(d => d.visible)
      assert(tiltDraws.length > 0 && tiltDraws.every(d => d.level > 0), 'Expected 0 L0 visible draws on frame #0 after 0->78 tilt')
      // High altitude (> 150 km) auto-disables HorizonBaseRing in terra.cpp.
      ringCore.setCamera(highCam)
      for (let i = 0; i < 8; ++i) {
        rs = ringCore.step(.002, {...ringBudget, topologyChanges: 0, priorityUpdates: 2048})
        if (rs.snapshotReady) break
      }
      assert.strictEqual(readAllDraws(rs.revision).filter(d => d.baseRing).length, 0, 'Expected 0 baseRing draws above 150 km range')
    } finally { ringCore.destroy() }
  } finally { pruneCore.destroy() }
  console.log('Terrain batch ABI 55 lifecycle, 32-batch, sub-batching, pruning, speculative, decoupling and HorizonBaseRing contract passed')
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1 })
