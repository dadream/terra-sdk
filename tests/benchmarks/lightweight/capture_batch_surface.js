'use strict'

// Offline integration of the actual batch Wasm, codec, incremental LOD and
// immutable captures. This drains work for correctness; it is not an FPS test.
const assert = require('assert'), fs = require('fs'), path = require('path'), crypto = require('crypto')
const {performance} = require('perf_hooks')
const {Worker, isMainThread, parentPort, workerData} = require('worker_threads')
const {instantiate} = require('../../../adapters/wasm/lightweight/terra_abi')
const {Records} = require('../headless_scheduling/records')
const root = path.resolve(__dirname, '../../..')
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const raw = array => Buffer.from(array.buffer, array.byteOffset, array.byteLength)
const drawKey = draw => [draw.level, ...draw.id, draw.fragment].join('/')

async function run(wasmPath, baselinePath, options = {}) {
  const wasm = fs.readFileSync(wasmPath), baseline = JSON.parse(fs.readFileSync(baselinePath))
  const fixture = path.join(root, 'testdata/miniprogram/navigation_terrain')
  const catalogue = JSON.parse(fs.readFileSync(path.join(fixture, 'terrain-records.json')))
  const payload = fs.readFileSync(path.join(fixture, 'terrain-records.bin'))
  assert.strictEqual(sha(payload), catalogue.sha256)
  const records = new Map(catalogue.records.map(row => [row.key.join('/'), row]))
  const acquired = options.pack || options.upstream ? new Records(root, options.directory,
    {datasetId: 'globe', radiusMeters: baseline.manifest.radius, patchDimension: 64, heightScale: catalogue.heightScale},
    {records: options.pack, upstream: options.upstream}) : null
  const controller = typeof AbortController === 'function' ? new AbortController() : {abort() {}, signal: null}
  assert(!options.upstream || controller.signal, 'Online capture needs AbortController support')
  const deadline = options.upstream ? setTimeout(() => controller.abort(), 180000) : null
  let core, report
  const metrics = {step: [], requests: [], submit: [], capture: [], sample: []}
  const timed = (type, operation) => {
    const start = performance.now(); const result = operation(); metrics[type].push(performance.now() - start); return result
  }
  let requestCount = 0, noData = 0, serial = 0
  async function requests(state, rootsOnly) {
    const rows = new Map(); let batch, begin = true, loops = 0
    do {
      assert(++loops < 10000)
      batch = timed('requests', () => core.readRequests(state.revision, begin, 32, 64)); begin = false
      assert(batch.valid && batch.workCount <= 64 && batch.written <= 32)
      batch.requests.forEach(row => {
        assert.strictEqual(row.status, 0)
        if (!row.inputPresent && (!rootsOnly || row.kind === 1)) rows.set([row.kind, row.level, ...row.id].join('/'), row)
      })
    } while (!batch.finished)
    // Deliberately reverse discovery order to exercise parent-height waiting.
    const missing = [...rows.values()].reverse()
    for (let first = 0; first < missing.length; first += 2) {
      const inputs = []
      for (const row of missing.slice(first, first + 2)) {
        const key = [row.kind, ...row.id].join('/'); let input = records.get(key), bytes
        if (input) bytes = payload.subarray(input.offset, input.offset + input.bytes)
        else if (acquired) {
          assert(acquired.network.requests < 512, 'Bounded supplemental capture request limit reached')
          await acquired.serve({type: 'request', kind: row.kind, key: [row.kind, ...row.id]}, controller.signal)
          input = acquired.records.get(key)
          if (input.status === 200) bytes = fs.readFileSync(input.file).subarray(input.offset, input.offset + input.bytes)
        }
        assert(input, 'Uncaptured terrain key: ' + key + ' at level ' + row.level)
        ++requestCount
        if (bytes) assert.strictEqual(sha(bytes), input.sha256)
        if (input.status === 404) {
          assert.strictEqual(row.kind, 2)
          if (bytes) assert.strictEqual(JSON.parse(bytes.toString('utf8')).error.code, 'patch_not_found')
          ++noData
          inputs.push({...row, status: 1}) // Local absence only: no inferred termination.
        } else {
          assert.strictEqual(input.status, 200)
          inputs.push({...row, status: 0, data: bytes})
        }
      }
      assert.deepStrictEqual(timed('submit', () => core.submitRecords(inputs)), inputs.map(() => 0))
    }
    return {batch, missing: missing.length}
  }
  function capture(state) {
    let cut = core.beginCut(state.revision)
    try {
      for (let i = 0; !cut.complete && i < 10000; ++i) {
        cut = timed('capture', () => core.captureCut(cut.handle, 17))
        assert.strictEqual(cut.status, 0, 'Coherent cut has missing height coverage')
      }
      assert(cut.complete)
      const result = new Map(), patterns = new Map()
      let first = 0, batch
      do {
        batch = core.readDraws(cut.handle, first, 31); first += batch.written
        for (const draw of batch.draws) if (draw.valid) {
          const count = (core.dimension + 1) * (core.dimension + 2) / 2
          const positions = new Float32Array(count * 3), uv = new Float32Array(count * 2)
          for (let vertex = 0; vertex < count; vertex += 256) {
            const part = timed('sample', () => core.sampleSurface(cut.handle, draw.slot, vertex, Math.min(256, count - vertex)))
            positions.set(part.positions, vertex * 3)
            if (part.uv) uv.set(part.uv, vertex * 2)
          }
          if (draw.uvPattern !== 0xffffffff) {
            if (!patterns.has(draw.uvPattern)) patterns.set(draw.uvPattern, core.sharedBuffer(draw.uvPattern))
            uv.set(patterns.get(draw.uvPattern))
          }
          result.set(drawKey(draw), {...draw, positions: sha(raw(positions)), uv: sha(raw(uv))})
        }
      } while (!batch.finished)
      return result
    } finally { core.releaseCut(cut.handle) }
  }
  try {
    core = await instantiate(wasm, {radius: baseline.manifest.radius, heightScale: catalogue.heightScale,
      maximumNodes: 65536, recordBytes: 16 * 1024 * 1024, heightBytes: 64 * 1024 * 1024})
    if (acquired) await acquired.connect(controller.signal)
    core.setCamera({width: 1280, height: 720, longitude: 116.5623, latitude: 40.74863,
      range: 9567, tilt: -76.3 * Math.PI / 180, yaw: 68.27680000002681 * Math.PI / 180})
    assert.deepStrictEqual(core.cameraSnapshot().projectionView, baseline.cuts[0].frame.projectionView)
    assert.strictEqual(sha(raw(core.sharedBuffer(0xffffffff))), baseline.indices)
    let rootState
    for (; serial < 1000; ++serial) {
      rootState = timed('step', () => core.step(.02, {...options.budget, topologyChanges: 0}))
      assert(rootState.snapshotReady)
      const result = await requests(rootState, true)
      if (!result.missing && !rootState.workPending && core.stats().heightBytes) break
    }
    assert(serial < 1000)
    const roots = capture(rootState), cuts = []
    assert.strictEqual(roots.size, 16)
    for (const target of baseline.cuts) {
      let state, rounds = 0
      const startRequests = requestCount, startNoData = noData
      for (; rounds < 10000; ++rounds) {
        state = timed('step', () => core.step(target.threshold, {...options.budget, meshBytes: 16 * 1024 * 1024}))
        assert(state.valid && !state.capacityPending)
        if (!state.snapshotReady) continue
        const result = await requests(state, false)
        if (result.batch.converged && !result.missing && !state.workPending) break
      }
      assert(rounds < 10000, 'Batch core did not settle')
      const surfaces = capture(state)
      const visible = [...surfaces.values()].filter(draw => draw.visible)
      const expected = new Map(target.draws.map(draw => {
        const k = draw.key
        return [[k.level, k.i, k.j, k.k, draw.fragment].join('/'), draw]
      }))
      assert.strictEqual(visible.length, target.frame.expectedDrawCount, 'Visible cut membership differs from B0')
      for (const draw of [...roots.values(), ...visible]) {
        const match = expected.get(drawKey(draw)); assert(match, 'Unexpected draw ' + drawKey(draw))
        assert.strictEqual(draw.positions, match.positions, 'Position bytes differ: ' + drawKey(draw))
        assert.strictEqual(draw.uv, match.uv, 'UV bytes differ: ' + drawKey(draw))
        assert.deepStrictEqual(draw.origin, match.origin)
        assert.deepStrictEqual(draw.anchor, [match.textureNode.level, match.textureNode.row, match.textureNode.column])
        expected.delete(drawKey(draw))
      }
      assert.strictEqual(expected.size, 0, 'Baseline surface coverage was omitted')
      cuts.push({threshold: target.threshold, patches: state.patchCount, closedSurfaceCount: surfaces.size,
        visibleSurfaces: visible.length, rootSurfaces: roots.size, rounds, requests: requestCount - startRequests,
        localNoData: noData - startNoData, geometryEqual: true,
        membershipSha256: sha(Buffer.from([...surfaces.keys()].sort().join('\n'))), stats: core.stats()})
    }
    const summary = {}
    for (const [name, samples] of Object.entries(metrics)) {
      samples.sort((a, b) => a - b)
      summary[name] = {count: samples.length, p95: samples[Math.floor((samples.length - 1) * .95)],
        maximum: samples[samples.length - 1], over2_5Ms: samples.filter(value => value > 2.5).length}
    }
    report = {schema: 'terra.batch-core-replay.v1', wasmBytes: wasm.length, wasmSha256: sha(wasm),
      terrainSha256: catalogue.sha256, baselineWasmSha256: baseline.wasmSha256,
      baselineGeometrySha256: baseline.geometrySha256, driverSha256: sha(fs.readFileSync(__filename)),
      runtime: {node: process.versions.node, v8: process.versions.v8, platform: process.platform, arch: process.arch},
      budget: options.budget || {}, inheritedNoData: false, geometryEqual: true, cuts, componentMilliseconds: summary}
    return report
  } finally {
    if (core) core.destroy()
    if (deadline) clearTimeout(deadline)
    controller.abort()
    if (acquired) {
      await acquired.close()
      const pack = acquired.save()
      const cleanup = {pack, network: acquired.network, activeRequests: acquired.network.active, sockets: acquired.sockets.size}
      if (report) report.acquisition = cleanup
      fs.writeFileSync(path.join(options.directory, 'cleanup-' + (options.runId || 'direct') + '.json'), JSON.stringify(cleanup) + '\n')
    }
  }
}

if (!isMainThread) {
  run(workerData.wasm, workerData.baseline, workerData.options).then(result => {
    parentPort.postMessage(result); parentPort.close()
  }, error => { parentPort.postMessage({failure: String(error.stack || error)}); parentPort.close() })
} else {
  ;(async () => {
    const [wasm, baseline, output, pack, upstream] = process.argv.slice(2)
    assert(wasm && baseline && output, 'Usage: capture_batch_surface.js WASM BASELINE_JSON OUTPUT_JSON [RECORD_PACK|-] [CAPTURE_ORIGIN]')
    assert(path.resolve(output).startsWith(path.join(root, 'viewer_verify_output') + path.sep))
    const directory = path.resolve(output.replace(/\.json$/, '') + '-records')
    const options = {pack: pack && pack !== '-' ? path.resolve(pack) : undefined, upstream, directory,
      runId: upstream ? 'acquisition' : 'direct',
      budget: {heightOperations: Number(process.env.TERRA_BATCH_HEIGHT_OPERATIONS || 2),
        priorityUpdates: Number(process.env.TERRA_BATCH_PRIORITY_UPDATES || 256)}}
    const direct = await run(wasm, baseline, options)
    if (upstream) { options.upstream = undefined; options.pack = path.join(directory, 'records.json') }
    let worker
    try {
      const result = await new Promise((resolve, reject) => {
        worker = new Worker(__filename, {workerData: {wasm, baseline, options: {...options, runId: 'worker'}}})
        let message
        worker.once('message', value => { message = value })
        worker.once('error', reject)
        worker.once('exit', code => code === 0 && message && !message.failure ? resolve(message)
          : reject(new Error(message && message.failure || 'Worker failed: ' + code)))
      })
      assert.deepStrictEqual(direct.cuts, result.cuts, 'Direct/Worker batch outputs differ')
      fs.writeFileSync(output, JSON.stringify({passed: true, direct, worker: result, workerStopped: true}, null, 2) + '\n')
      console.log(JSON.stringify({passed: true, wasmBytes: direct.wasmBytes, cuts: direct.cuts, workerStopped: true}))
    } finally { if (worker) await worker.terminate() }
  })().catch(error => { console.error(error.stack || error); process.exitCode = 1 })
}
