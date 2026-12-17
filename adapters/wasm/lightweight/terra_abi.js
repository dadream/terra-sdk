'use strict'

// Migration client for the isolated batch target. Production staging still
// selects one ABI atomically; this module is not a fallback to the old runtime.
const {createTerraImports} = require('../terra_imports')
const {REQUEST_BYTES, readRequestRow} = require('./request_pages')
const {DRAW_BYTES, DRAW_PAGE_ROWS, readDrawRow} = require('./draw_pages')
const VERSION = 55, MAXIMUM_RECORD_BATCH = 32
const MINIMUM_MEMORY_BYTES = 16 * 1024 * 1024, MAXIMUM_MEMORY_BYTES = 256 * 1024 * 1024
const SIZES = [88, 72, 176, 72, 64, REQUEST_BYTES, 36, 16, 24, DRAW_BYTES, 24, 8, 24, 40, 24, 128, 80]
const STATUS = Object.freeze({ok: 0, waiting: 1, capacity: 2, invalid: 3, badRecord: 4})

function requireValue(condition, message) { if (!condition) throw new Error(message) }
function option(object, key, fallback) { return object[key] === undefined ? fallback : object[key] }
function revisionWords(value) {
  requireValue(Number.isSafeInteger(value) && value > 0, 'Invalid terrain revision')
  return [value >>> 0, Math.floor(value / 4294967296)]
}

class TerrainBatchCore {
  constructor(instance, config, allocation) {
    this.nativeExports = instance.exports; this.destroyed = false; this.failure = null; this.lastStats = null
    this.nativeDiscarded = false; this.imports = allocation && allocation.imports
    // A thrown Wasm call may have skipped C++ cleanup and left partial state.
    // Guard even the low-level alloc/free entry points exposed to contract tests.
    this.exports = Object.freeze(Object.fromEntries(Object.entries(instance.exports).filter(([, value]) => typeof value === 'function')
      .map(([name]) => [name, (...args) => this.invoke(name, args)])))
    requireValue(typeof this.exports.terra_abi_version === 'function' && this.exports.terra_abi_version() === VERSION,
      'Unsupported terrain batch ABI')
    requireValue(allocation && allocation.memory && allocation.memory.buffer, 'Terrain core requires bounded imported memory')
    this.memory = allocation.memory; this.maximumMemoryBytes = allocation.maximumMemoryBytes
    const layout = this.exports.terra_layout()
    this.refresh()
    const sizes = Array.from(new Uint32Array(this.memory.buffer, layout, SIZES.length))
    requireValue(sizes.every((size, i) => size === SIZES[i]), 'Terrain batch structure layout mismatch')
    this.context = 0; this.scratch = 0; this.destroyed = false
    this.dimension = option(config, 'dimension', 64)
    requireValue(Number.isInteger(this.dimension) && this.dimension > 0 && this.dimension <= 256,
      'Invalid terrain patch dimension')
    const maximumEncoded = (this.dimension + 1) * (this.dimension + 1) * 16 + 4096
    this.scratchBytes = 16384 + 2 * maximumEncoded
    const pointer = this.exports.terra_alloc(SIZES[0]); this.refresh()
    requireValue(pointer, 'Cannot allocate terrain configuration')
    try {
      this.u32(pointer, [SIZES[0], VERSION, this.dimension, config.maximumLevel === undefined ? 40 : config.maximumLevel,
        option(config, 'maximumNodes', 4096), option(config, 'recordBytes', 4 * 1024 * 1024),
        option(config, 'heightBytes', 16 * 1024 * 1024), config.maximumDataLevel === undefined ? 0 : 1 + config.maximumDataLevel])
      const bounds = option(config, 'bounds', [-180, -90, 180, 90])
      requireValue(Array.isArray(bounds) && bounds.length === 4, 'Invalid terrain bounds')
      this.f64(pointer + 32, [config.radius, config.heightScale, ...bounds])
      this.u32(pointer + 80, [option(config, 'planarLevel', 1), 0])
      this.context = this.exports.terra_create(pointer); this.refresh()
      requireValue(this.context, 'Invalid terrain configuration or exhausted capacity')
      this.scratch = this.exports.terra_alloc(this.scratchBytes); this.refresh()
      requireValue(this.scratch, 'Cannot allocate bounded terrain transfer workspace')
    } catch (error) {
      if (this.context && !this.failure) this.exports.terra_destroy(this.context)
      throw error
    } finally {
      if (!this.failure) { this.exports.terra_free(pointer); this.refresh() }
    }
    this.stats()
  }
  available() {
    if (this.failure) throw this.failure
    requireValue(!this.destroyed, 'Terrain core is destroyed')
  }
  invoke(name, args) {
    this.available()
    try { return this.nativeExports[name](...args) }
    catch (error) {
      const bytes = this.memory ? this.memory.buffer.byteLength : 0
      this.failure = Object.assign(Error('Terrain numeric instance failed during ' + name + ': ' + String(error.message || error)),
        {code: 'core_fatal', retryable: false, operation: name, wasmMemoryBytes: bytes})
      throw this.failure
    }
  }
  refresh() {
    const buffer = this.memory.buffer
    if (!this.view || this.view.buffer !== buffer) this.view = new DataView(buffer)
  }
  workspace() { this.available(); this.refresh(); return this.scratch }
  u32(pointer, values) {
    requireValue(values.every(value => Number.isInteger(value) && value >= -2147483648 && value <= 4294967295), 'Invalid integer batch input')
    values.forEach((value, i) => this.view.setUint32(pointer + 4 * i, value, true))
  }
  f64(pointer, values) {
    requireValue(values.every(Number.isFinite), 'Invalid numeric batch input')
    values.forEach((value, i) => this.view.setFloat64(pointer + 8 * i, value, true))
  }
  get32(pointer) { return this.view.getUint32(pointer, true) }
  get64(pointer) { return this.get32(pointer) + 4294967296 * this.get32(pointer + 4) }
  call(name, ...args) {
    requireValue(!this.destroyed, 'Terrain core is destroyed')
    const result = this.exports[name](this.context, ...args)
    this.refresh(); return result
  }
  ok(name, ...args) {
    const status = this.call(name, ...args)
    requireValue(status === STATUS.ok, name + ' failed with status ' + status)
  }
  setCamera(camera) {
    const p = this.workspace()
    this.u32(p, [camera.width, camera.height, option(camera, 'model', 0), 0])
    this.f64(p + 16, [camera.longitude, camera.latitude, camera.range, option(camera, 'tilt', 0), option(camera, 'yaw', 0),
      option(camera, 'targetHeight', 0), option(camera, 'verticalFov', Math.PI / 6)])
    this.ok('terra_set_camera', p)
  }
  cameraSnapshot() {
    const p = this.workspace(); this.ok('terra_get_camera_snapshot', p)
    const values = Array.from(new Float64Array(this.memory.buffer, p, 22))
    return {position: values.slice(0, 3), projectionView: values.slice(3, 19),
      range: values[19], nearPlane: values[20], farPlane: values[21]}
  }
  step(threshold, budget = {}) {
    const p = this.workspace(), out = p + 128
    const value = (key, fallback) => budget[key] === undefined ? fallback : budget[key]
    const horizonBaseRing = !!budget.horizonBaseRing, maxHorizonFragments = value('maxHorizonFragments', 0)
    requireValue(Number.isInteger(maxHorizonFragments) && maxHorizonFragments >= 0 && maxHorizonFragments <= 1023,
      'Invalid horizon base ring fragment limit')
    const budgetFlags = (budget.terminalCurvatureOnly ? 1 : 0) | (budget.allowSpeculativeRequests ? 2 : 0) |
      (horizonBaseRing ? 4 | ((maxHorizonFragments & 0x3ff) << 8) : 0)
    this.u32(p, [value('heightOperations', 2), value('inputChanges', 32), value('priorityUpdates', 256),
      value('topologyChanges', 32), value('requestFrontier', 32), value('maximumNodes', 0),
      value('meshBytes', 0), value('maximumSplits', 0), budget.coarseningOnly ? 1 : 0, budgetFlags])
    this.f64(p + 40, [threshold, value('maximumMilliseconds', 0)])
    this.u32(p + 56, [value('maximumImageryAnchorDepth', 0), value('maximumDataLevel', 0)])
    this.f64(p + 64, [value('imageryAnchorSpan', 0)])
    this.ok('terra_step', p, out)
    const flags = this.get32(out + 8)
    return {revision: this.get64(out), valid: !!(flags & 1), snapshotReady: !!(flags & 2),
      workPending: !!(flags & 4), capacityPending: !!(flags & 8), patchCount: this.get32(out + 12),
      nodeCount: this.get32(out + 16), topologyChanges: this.get32(out + 20), priorityUpdates: this.get32(out + 24),
      pendingPriorities: this.get32(out + 28), heightOperations: this.get32(out + 32), heightsBuilt: this.get32(out + 36),
      inputChanges: this.get32(out + 40), pendingHeights: this.get32(out + 44), pendingInputs: this.get32(out + 48),
      requestedThreshold: this.view.getFloat32(out + 56, true), feasibleThreshold: this.view.getFloat32(out + 60, true)}
  }
  batch(pointer) {
    const flags = this.get32(pointer + 8)
    return {written: this.get32(pointer), workCount: this.get32(pointer + 4), valid: !!(flags & 1),
      finished: !!(flags & 2), consistent: !!(flags & 4), converged: !!(flags & 8)}
  }
  readRequests(revision, begin, capacity = 64, maximumWork = 128, packed = false) {
    const p = this.workspace(), rows = p + 64
    this.ok('terra_get_pending_requests', ...revisionWords(revision), begin ? 1 : 0, rows, capacity, maximumWork, p)
    const batch = this.batch(p)
    // The workspace is overwritten by the next ABI call. Copy the populated
    // bytes into a page whose backing store can be transferred to the viewer.
    const requests = packed ? new Uint8Array(this.memory.buffer, rows, batch.written * REQUEST_BYTES).slice() : []
    if (!packed) for (let i = 0; i < batch.written; ++i)
      requests.push(readRequestRow(this.view, rows + i * REQUEST_BYTES))
    return {...batch, requests}
  }
  submitRecords(records) {
    requireValue(Array.isArray(records) && records.length <= MAXIMUM_RECORD_BATCH, 'At most 32 records per decode batch')
    const p = this.workspace(), limit = this.scratchBytes - 16384
    const rows = records.map(row => {
      requireValue(row && Array.isArray(row.id) && row.id.length === 3, 'Invalid terrain record key')
      const bytes = row.data ? (row.data instanceof Uint8Array ? row.data : new Uint8Array(row.data)) : null
      requireValue(!bytes || bytes.byteLength <= limit, 'Encoded record batch exceeds transfer credit')
      return {row, bytes}
    })
    if (!rows.length) return []
    const statuses = []
    for (let start = 0; start < rows.length;) {
      let count = 0, payload = p + 16384
      while (start + count < rows.length && count < MAXIMUM_RECORD_BATCH) {
        const {row, bytes} = rows[start + count], len = bytes ? bytes.byteLength : 0
        if (count && payload + len > p + this.scratchBytes) break
        this.u32(p + count * SIZES[6], [row.kind, row.level, ...row.id, option(row, 'status', 0),
          row.descendantTermination || row.flags & 1 ? 1 : 0, len, len ? payload : 0])
        if (len) { new Uint8Array(this.memory.buffer, payload, len).set(bytes); payload += len }
        ++count
      }
      this.ok('terra_submit_records', p, count, p + 2048)
      const out = new Uint32Array(this.memory.buffer, p + 2048, count)
      for (let i = 0; i < count; ++i) statuses.push(out[i])
      start += count
    }
    return statuses
  }
  heightWork(query, records) {
    const p = this.workspace(), out = p + 64, rows = p + 192
    if (query.action === 'end') { this.ok('terra_height_end', query.id); return null }
    if (query.action === 'begin') this.ok('terra_height_begin', query.id, query.u, query.v,
      query.sampleSpacingMeters, query.maximumLevel, query.maximumBytes)
    const row = records[0]
    if (row) {
      const data = row.data, ptr = p + 4096
      this.u32(p, [row.kind, row.level, ...row.id, row.status || 0, 0, data ? data.byteLength : 0, data ? ptr : 0])
      if (data) new Uint8Array(this.memory.buffer, ptr, data.byteLength).set(data)
    }
    const status = this.call('terra_height_step', query.id, row ? p : 0, out, rows, 8)
    if (status !== STATUS.ok) throw Object.assign(Error('Height reconstruction failed (' + status + ')'),
      {code: status === STATUS.capacity ? 'terrain_query_capacity' : 'terrain_query_failed'})
    const count = this.get32(out + 24), requests = []
    requireValue(count <= 8, 'Height query frontier exceeds admission')
    for (let i = 0; i < count; ++i) {
      const slot = rows + i * SIZES[5]
      requests.push({kind: this.get32(slot), level: this.get32(slot + 4),
        id: [8, 12, 16].map(off => this.view.getInt32(slot + off, true))})
    }
    const available = !!this.get32(out + 8)
    return {state: this.get32(out), reasons: this.get32(out + 4), available,
      level: available ? this.get32(out + 12) : null, dataLevel: available ? this.get32(out + 16) : null,
      peakBytes: this.get32(out + 20), heightMeters: available ? this.view.getFloat64(out + 32, true) : null,
      sampleSpacingMeters: available ? this.view.getFloat64(out + 40, true) : null,
      terminalRegion: this.get32(out + 28) ? {maximumMeters: this.view.getFloat64(out + 48, true),
        corners: [0, 1, 2].map(i => [0, 1, 2].map(j => this.view.getFloat64(out + 56 + 24*i + 8*j, true)))} : null,
      requests}
  }
  cutProgress(pointer, status) {
    return {status, revision: this.get64(pointer), handle: this.get32(pointer + 8),
      capturedPatches: this.get32(pointer + 12), patchCount: this.get32(pointer + 16), complete: !!(this.get32(pointer + 20) & 1)}
  }
  beginCut(revision) {
    this.ok('terra_begin_cut', ...revisionWords(revision), this.scratch)
    return this.cutProgress(this.scratch, STATUS.ok)
  }
  captureCut(handle, maximumPatches = 32) {
    const status = this.call('terra_capture_cut', handle, maximumPatches, this.scratch)
    requireValue(status === STATUS.ok || status === STATUS.waiting, 'Cut capture failed with status ' + status)
    return this.cutProgress(this.scratch, status)
  }
  readDraws(handle, first = 0, capacity = DRAW_PAGE_ROWS, packed = false) {
    const p = this.workspace(), rows = p + 64
    this.ok('terra_read_draws', handle, first, rows, capacity, p)
    const batch = this.batch(p)
    // Worker replies own a copy of this page because native reuses its workspace.
    if (packed) return {...batch, draws: new Uint8Array(this.memory.buffer, rows, batch.written * DRAW_BYTES).slice()}
    const draws = []
    let previous
    for (let i = 0; i < batch.written; ++i) {
      previous = readDrawRow(this.view, rows + i * DRAW_BYTES, previous)
      draws.push(previous)
    }
    return {...batch, draws}
  }
  sampleSurface(handle, slot, first, count, field) {
    const p = this.workspace(); this.ok('terra_sample_surface', handle, slot, first, count, p)
    const positions = field === 'uv' ? null : new Float32Array(this.memory.buffer, this.get32(p), this.get32(p + 8) / 4).slice()
    const uvBytes = this.get32(p + 12)
    const uv = uvBytes && field !== 'positions' ? new Float32Array(this.memory.buffer, this.get32(p + 4), uvBytes / 4).slice() : null
    return {positions, uv, first: this.get32(p + 16), count: this.get32(p + 20)}
  }
  sharedBuffer(pattern) {
    const p = this.workspace(); this.ok('terra_get_shared_buffer', pattern >>> 0, p)
    const index = (pattern >>> 0) === 0xffffffff, Type = index ? Uint16Array : Float32Array
    return new Type(this.memory.buffer, this.get32(p), this.get32(p + 4) / Type.BYTES_PER_ELEMENT).slice()
  }
  groundSample(handle, first, longitude, latitude) {
    const p = this.workspace(); this.ok('terra_query_height', handle, first, 32, longitude, latitude, p)
    return {next: this.get32(p), slot: this.get32(p + 4), found: !!this.get32(p + 8),
      finished: !!this.get32(p + 12), heightMeters: this.view.getFloat64(p + 16, true)}
  }
  releaseCut(handle) {
    // After a fatal call only the host reference retires. Native allocations
    // remain within the charged arena until the entire instance is discarded.
    if (!this.failure) this.ok('terra_release_cut', handle)
  }
  evict(entries) {
    requireValue(entries.length <= 128, 'Eviction batch exceeds work credit')
    const p = this.workspace()
    entries.forEach((row, i) => {
      requireValue(Array.isArray(row.id) && row.id.length === 3, 'Invalid eviction key')
      this.u32(p + i * SIZES[12], [row.level, ...row.id, option(row, 'kind', 0), row.node ? 1 : 0])
    })
    this.ok('terra_evict', p, entries.length, p + 4096)
    return Array.from(new Uint32Array(this.memory.buffer, p + 4096, entries.length))
  }
  stats() {
    if (this.failure) return {...this.lastStats, transferWorkspaceBytes: this.scratchBytes,
      wasmMaximumBytes: this.maximumMemoryBytes, wasmMemoryBytes: this.failure.wasmMemoryBytes,
      fatal: true, nativeStateValid: false, nativeDiscarded: this.nativeDiscarded}
    const p = this.workspace(); this.ok('terra_get_stats', p)
    const names = ['nodes', 'recordBytes', 'heightBytes', 'workBytes', 'recordPeak', 'heightPeak',
      'captureMetadataBytes', 'sharedBytes', 'sampleWorkspaceBytes', 'captures']
    const result = {transferWorkspaceBytes: this.scratchBytes, wasmMemoryBytes: this.memory.buffer.byteLength,
      wasmMaximumBytes: this.maximumMemoryBytes}
    names.forEach((name, i) => { result[name] = this.get32(p + 4 * i) })
    this.lastStats = {...result}; return result
  }
  destroy() {
    if (this.destroyed) return
    try {
      if (!this.failure) { this.exports.terra_destroy(this.context); this.exports.terra_free(this.scratch) }
    } finally {
      // A trap during destruction also makes further native cleanup unsafe.
      if (this.imports) { this.imports.bindMemory(null); this.imports.env.memory = null }
      this.imports = this.nativeExports = this.memory = this.view = null
      this.context = this.scratch = 0; this.destroyed = this.nativeDiscarded = true
    }
  }
}

function memoryConfiguration(config = {}) {
  const initialMemoryBytes = option(config, 'initialMemoryBytes', MINIMUM_MEMORY_BYTES)
  const maximumMemoryBytes = option(config, 'maximumMemoryBytes', 48 * 1024 * 1024)
  requireValue([initialMemoryBytes, maximumMemoryBytes].every(value => Number.isSafeInteger(value) && value % 65536 === 0 &&
    value >= MINIMUM_MEMORY_BYTES && value <= MAXIMUM_MEMORY_BYTES) && initialMemoryBytes <= maximumMemoryBytes,
  'Invalid terrain linear memory capacity')
  return {initialMemoryBytes, maximumMemoryBytes}
}

async function instantiate(bytes, config, {webAssembly = WebAssembly} = {}) {
  requireValue(webAssembly && typeof webAssembly.Memory === 'function' && typeof webAssembly.instantiate === 'function',
    'Terrain platform needs Memory and instantiate')
  const allocation = memoryConfiguration(config)
  allocation.memory = new webAssembly.Memory({initial: allocation.initialMemoryBytes / 65536, maximum: allocation.maximumMemoryBytes / 65536})
  const imports = createTerraImports()
  imports.env.memory = allocation.memory; imports.bindMemory(allocation.memory)
  allocation.imports = imports
  try {
    const loaded = await webAssembly.instantiate(bytes, imports)
    const instance = loaded.instance || loaded
    if (instance.exports._initialize) instance.exports._initialize()
    return new TerrainBatchCore(instance, config, allocation)
  } catch (error) { imports.bindMemory(null); imports.env.memory = null; throw error }
}

module.exports = {TerrainBatchCore, instantiate, memoryConfiguration, VERSION, STATUS, MAXIMUM_RECORD_BATCH}
