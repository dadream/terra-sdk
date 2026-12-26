'use strict'

// Offline integration of the actual batch Wasm, codec, incremental LOD and
// immutable captures. This drains work for correctness; it is not an FPS test.
const assert = require('assert'), fs = require('fs'), path = require('path'), crypto = require('crypto')
const {performance} = require('perf_hooks')
const {Worker, isMainThread, parentPort, workerData} = require('worker_threads')
const {instantiate} = require('../../../adapters/wasm/lightweight/terra_abi')
const {TaskRunner} = require('../../../sdk/js/runtime/task_runner')
const {FramePipeline} = require('../../../sdk/js/runtime/frame_pipeline')
const {maximumEncodedRecordBytes} = require('../../../sdk/js/terrain/terrain_record')
const {Records} = require('../headless_scheduling/records')
const root = path.resolve(__dirname, '../../..')
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const raw = array => Buffer.from(array.buffer, array.byteOffset, array.byteLength)
const drawKey = draw => [draw.level, ...draw.id, draw.fragment].join('/')

async function run(wasmPath, baselinePath, options = {}) {
  const wasm = fs.readFileSync(wasmPath), input = fs.readFileSync(baselinePath)
  const baseline = JSON.parse(input)
  if (path.resolve(baselinePath) === path.join(root, 'testdata/miniprogram/lightweight_terrain/surface-cuts.json')) {
    assert.strictEqual(baseline.schema, 'terra.frozen-visible-cuts.v1')
    assert.strictEqual(sha(input), 'e6d09db119d27bb3c93d5844f43e615185a887f9588b350b01d6f27cb38d2e66')
  }
  const fixture = path.join(root, 'testdata/miniprogram/navigation_terrain')
  const catalogue = JSON.parse(fs.readFileSync(path.join(fixture, 'terrain-records.json')))
  const payload = fs.readFileSync(path.join(fixture, 'terrain-records.bin'))
  assert.strictEqual(sha(payload), catalogue.sha256)
  assert.strictEqual(baseline.terrainSha256, catalogue.sha256, 'Reference terrain identity changed')
  assert.deepStrictEqual(baseline.cuts.map(cut => cut.draws.length), [79, 110, 450])
  const records = new Map(catalogue.records.map(row => [row.key.join('/'), row]))
  const acquired = options.pack || options.upstream ? new Records(root, options.directory,
    {datasetId: 'globe', radiusMeters: baseline.manifest.radius, patchDimension: 64, heightScale: catalogue.heightScale},
    {records: options.pack, upstream: options.upstream}) : null
  const controller = typeof AbortController === 'function' ? new AbortController() : {abort() {}, signal: null}
  assert(!options.upstream || controller.signal, 'Online capture needs AbortController support')
  const deadline = options.upstream ? setTimeout(() => controller.abort(), 180000) : null
  let core, report
  // Optional offline GL fixture: sample every member of each closed cut,
  // including offscreen members. This test writer is not a runtime allocator.
  const geometry = options.geometryDirectory ? {buffers: new Map(), cuts: [], offset: 0, fd: null} : null
  if (geometry) {
    const directory = path.resolve(options.geometryDirectory)
    assert(directory.startsWith(path.join(root, 'viewer_verify_output') + path.sep) && !fs.existsSync(directory))
    fs.mkdirSync(directory, {recursive: true}); geometry.fd = fs.openSync(path.join(directory, 'geometry.bin'), 'wx')
  }
  function storeGeometry(array) {
    const bytes = raw(array), key = sha(bytes)
    if (geometry && !geometry.buffers.has(key)) {
      const aligned = Math.ceil(geometry.offset / 4) * 4
      if (aligned !== geometry.offset) fs.writeSync(geometry.fd, Buffer.alloc(aligned - geometry.offset))
      fs.writeSync(geometry.fd, bytes)
      geometry.buffers.set(key, {key, offset: aligned, bytes: bytes.length, type: array.constructor.name})
      geometry.offset = aligned + bytes.length
    }
    return key
  }
  const tasks = new TaskRunner({nowMs: () => performance.now(),
    setTimer: (callback, delay) => setTimeout(callback, delay), clearTimer: handle => clearTimeout(handle),
    scheduleFrame: callback => setTimeout(callback, 16), cancelFrame: handle => clearTimeout(handle)})
  const pipeline = new FramePipeline({tasks, maximumConcurrentRequests: 4, maximumInputBytes: 512 * 1024,
    transport: {fetch(url) {
      const key = url.slice('/records/'.length)
      return {supportsPhysicalAbort: false, abort: () => false, promise: Promise.resolve().then(async () => {
        let input = records.get(key), bytes
        if (input) bytes = payload.subarray(input.offset, input.offset + input.bytes)
        else if (acquired) {
          assert(acquired.network.requests < 512, 'Bounded supplemental capture request limit reached')
          const parts = key.split('/').map(Number)
          await acquired.serve({type: 'request', kind: parts[0], key: parts}, controller.signal)
          input = acquired.records.get(key)
          if (input.status === 200) bytes = fs.readFileSync(input.file).subarray(input.offset, input.offset + input.bytes)
        }
        assert(input, 'Uncaptured terrain key: ' + key)
        if (bytes) assert.strictEqual(sha(bytes), input.sha256)
        if (input.status === 404) {
          assert.strictEqual(Number(key.split('/')[0]), 2)
          if (bytes) assert.strictEqual(JSON.parse(bytes.toString('utf8')).error.code, 'patch_not_found')
          else bytes = Buffer.from('{"error":{"code":"patch_not_found"}}')
        } else assert.strictEqual(input.status, 200)
        return {status: input.status, headers: {}, data: bytes}
      })}
    }}})
  const source = pipeline.createSource('captured-terrain:' + catalogue.sha256)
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
      const inputs = [], leases = [], pending = missing.slice(first, first + 2).map(row => {
        const key = [row.kind, ...row.id].join('/')
        return {row, handle: pipeline.request({source, key, url: '/records/' + key,
          maxBytes: maximumEncodedRecordBytes(64, row.kind), priority: row.priority})}
      })
      try {
        await Promise.all(pending.map(async ({row, handle}) => {
          const lease = await handle.promise; leases.push(lease); ++requestCount
          if (lease.status === 404) {
            assert.strictEqual(JSON.parse(Buffer.from(lease.data).toString('utf8')).error.code, 'patch_not_found')
            ++noData; inputs.push({...row, status: 1}) // Local absence only: no inherited termination.
          } else {
            assert.strictEqual(lease.status, 200); inputs.push({...row, status: 0, data: lease.data})
          }
        }))
        assert.deepStrictEqual(timed('submit', () => core.submitRecords(inputs)), inputs.map(() => 0))
      } finally {
        for (const lease of leases) lease.release({cache: false})
        for (const {handle} of pending) handle.cancel()
      }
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
          result.set(drawKey(draw), {...draw, positions: storeGeometry(positions), uv: storeGeometry(uv)})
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
    if (geometry) geometry.indices = storeGeometry(core.sharedBuffer(0xffffffff))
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
    if (geometry) geometry.cuts.push({id: 'root', root: true, complete: true, frame: baseline.cuts[0].frame, draws: [...roots.values()]})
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
      if (geometry) geometry.cuts.push({id: target.id, threshold: target.threshold, complete: true,
        frame: target.frame, draws: [...surfaces.values()]})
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
      budget: options.budget || {}, inheritedNoData: false, geometryEqual: true, cuts, componentMilliseconds: summary,
      inputPipeline: pipeline.stats(), taskRunner: tasks.stats()}
    if (geometry) {
      const binary = fs.readFileSync(path.join(options.geometryDirectory, 'geometry.bin'))
      const artifact = {schema: 'terra.complete-cut-input.v1', wasmSha256: sha(wasm), terrainSha256: catalogue.sha256,
        manifest: baseline.manifest, viewport: baseline.viewport, indices: geometry.indices, buffers: [...geometry.buffers.values()],
        cuts: geometry.cuts, referenceCuts: baseline.cuts, geometryBytes: binary.length, geometrySha256: sha(binary),
        baselineGeometrySha256: baseline.geometrySha256}
      fs.writeFileSync(path.join(options.geometryDirectory, 'inputs.json'), JSON.stringify(artifact) + '\n')
      report.geometry = {directory: options.geometryDirectory, bytes: binary.length, sha256: artifact.geometrySha256}
    }
    return report
  } finally {
    if (geometry && geometry.fd !== null) fs.closeSync(geometry.fd)
    if (core) core.destroy()
    if (deadline) clearTimeout(deadline)
    controller.abort()
    const drained = pipeline.destroy()
    if (acquired) {
      await acquired.close()
      const pack = acquired.save()
      const cleanup = {pack, network: acquired.network, activeRequests: acquired.network.active, sockets: acquired.sockets.size}
      if (report) report.acquisition = cleanup
      fs.writeFileSync(path.join(options.directory, 'cleanup-' + (options.runId || 'direct') + '.json'), JSON.stringify(cleanup) + '\n')
    }
    await drained
    const cleanup = {pipeline: pipeline.stats(), tasks: tasks.stats()}
    for (const field of ['physicalInFlight', 'queued', 'entries', 'logicalDemand', 'inputBytes']) assert.strictEqual(cleanup.pipeline[field], 0)
    assert.strictEqual(cleanup.tasks.pendingTasks, 0); assert.strictEqual(cleanup.tasks.pendingFrames, 0)
    if (report) report.pipelineCleanup = cleanup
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
      geometryDirectory: process.env.TERRA_BATCH_GEOMETRY_DIR,
      runId: upstream ? 'acquisition' : 'direct',
      budget: {heightOperations: Number(process.env.TERRA_BATCH_HEIGHT_OPERATIONS || 2),
        priorityUpdates: Number(process.env.TERRA_BATCH_PRIORITY_UPDATES || 256)}}
    const direct = await run(wasm, baseline, options)
    if (upstream) { options.upstream = undefined; options.pack = path.join(directory, 'records.json') }
    let worker
    try {
      const result = await new Promise((resolve, reject) => {
        worker = new Worker(__filename, {workerData: {wasm, baseline, options: {...options, geometryDirectory: undefined, runId: 'worker'}}})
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
