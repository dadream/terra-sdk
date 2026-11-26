'use strict'

// Migration client for the isolated batch target. Production staging still
// selects one ABI atomically; this module is not a fallback to the old runtime.
const {createTerraImports} = require('../terra_wasm')
const VERSION = 51
const MINIMUM_MEMORY_BYTES = 16 * 1024 * 1024, MAXIMUM_MEMORY_BYTES = 256 * 1024 * 1024
const SIZES = [48, 72, 176, 56, 64, 32, 36, 16, 24, 96, 24, 8, 24, 40]
const STATUS = Object.freeze({ok: 0, waiting: 1, capacity: 2, invalid: 3, badRecord: 4})

function requireValue(condition, message) { if (!condition) throw new Error(message) }
function option(object, key, fallback) { return object[key] === undefined ? fallback : object[key] }
function revisionWords(value) {
  requireValue(Number.isSafeInteger(value) && value > 0, 'Invalid terrain revision')
  return [value >>> 0, Math.floor(value / 4294967296)]
}

class TerrainBatchCore {
  constructor(instance, config, allocation) {
    this.exports = instance.exports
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
        option(config, 'heightBytes', 16 * 1024 * 1024), 0])
      this.f64(pointer + 32, [config.radius, config.heightScale])
      this.context = this.exports.terra_create(pointer); this.refresh()
      requireValue(this.context, 'Invalid terrain configuration or exhausted capacity')
      this.scratch = this.exports.terra_alloc(this.scratchBytes); this.refresh()
      requireValue(this.scratch, 'Cannot allocate bounded terrain transfer workspace')
    } catch (error) {
      if (this.context) this.exports.terra_destroy(this.context)
      throw error
    } finally { this.exports.terra_free(pointer); this.refresh() }
  }
  refresh() { this.view = new DataView(this.memory.buffer) }
  workspace() { requireValue(!this.destroyed, 'Terrain core is destroyed'); this.refresh(); return this.scratch }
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
    const p = this.workspace(), out = p + 64
    const value = (key, fallback) => budget[key] === undefined ? fallback : budget[key]
    this.u32(p, [value('heightOperations', 2), value('inputChanges', 32), value('priorityUpdates', 256),
      value('topologyChanges', 32), value('requestFrontier', 32), value('maximumNodes', 0),
      value('meshBytes', 0), value('maximumSplits', 0), budget.coarseningOnly ? 1 : 0, 0])
    this.f64(p + 40, [threshold, value('maximumMilliseconds', 0)])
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
  readRequests(revision, begin, capacity = 64, maximumWork = 128) {
    const p = this.workspace(), rows = p + 64
    this.ok('terra_get_pending_requests', ...revisionWords(revision), begin ? 1 : 0, rows, capacity, maximumWork, p)
    const batch = this.batch(p), requests = []
    for (let i = 0; i < batch.written; ++i) {
      const at = rows + i * SIZES[5], flags = this.get32(at + 24)
      requests.push({kind: this.get32(at), level: this.get32(at + 4),
        id: [8, 12, 16].map(offset => this.view.getInt32(at + offset, true)),
        priority: this.view.getFloat32(at + 20, true), inputPresent: !!(flags & 1), ready: !!(flags & 2),
        failed: !!(flags & 4), status: this.get32(at + 28)})
    }
    return {...batch, requests}
  }
  submitRecords(records) {
    requireValue(Array.isArray(records) && records.length <= 2, 'At most two records per decode batch')
    const p = this.workspace(); let payload = p + 16384
    records.forEach((row, i) => {
      const bytes = row.data ? (row.data instanceof Uint8Array ? row.data : new Uint8Array(row.data)) : null
      requireValue(!bytes || payload + bytes.byteLength <= p + this.scratchBytes, 'Encoded record batch exceeds transfer credit')
      const at = p + i * SIZES[6]
      requireValue(Array.isArray(row.id) && row.id.length === 3, 'Invalid terrain record key')
      this.u32(at, [row.kind, row.level, ...row.id, option(row, 'status', 0), row.descendantTermination ? 1 : 0,
        bytes ? bytes.byteLength : 0, bytes ? payload : 0])
      if (bytes) { new Uint8Array(this.memory.buffer, payload, bytes.byteLength).set(bytes); payload += bytes.byteLength }
    })
    this.ok('terra_submit_records', p, records.length, p + 128)
    return Array.from(new Uint32Array(this.memory.buffer, p + 128, records.length))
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
  readDraws(handle, first = 0, capacity = 64) {
    const p = this.workspace(), rows = p + 64
    this.ok('terra_read_draws', handle, first, rows, capacity, p)
    const batch = this.batch(p), draws = []
    for (let i = 0; i < batch.written; ++i) {
      const at = rows + i * SIZES[9], flags = this.get32(at + 24)
      draws.push({slot: this.get32(at), level: this.get32(at + 4),
        id: [8, 12, 16].map(offset => this.view.getInt32(at + offset, true)), fragment: this.get32(at + 20),
        valid: !!(flags & 1), visible: !!(flags & 2), uvPattern: this.get32(at + 28),
        anchor: [32, 36, 40].map(offset => this.view.getInt32(at + offset, true)), dataLevel: this.get32(at + 44),
        heightRevision: this.get64(at + 48), origin: [56, 64, 72].map(offset => this.view.getFloat64(at + offset, true)),
        minimum: this.view.getFloat64(at + 80, true), maximum: this.view.getFloat64(at + 88, true)})
    }
    return {...batch, draws}
  }
  sampleSurface(handle, slot, first, count) {
    const p = this.workspace(); this.ok('terra_sample_surface', handle, slot, first, count, p)
    const positions = new Float32Array(this.memory.buffer, this.get32(p), this.get32(p + 8) / 4).slice()
    const uvBytes = this.get32(p + 12)
    const uv = uvBytes ? new Float32Array(this.memory.buffer, this.get32(p + 4), uvBytes / 4).slice() : null
    return {positions, uv, first: this.get32(p + 16), count: this.get32(p + 20)}
  }
  sharedBuffer(pattern) {
    const p = this.workspace(); this.ok('terra_get_shared_buffer', pattern >>> 0, p)
    const index = (pattern >>> 0) === 0xffffffff, Type = index ? Uint16Array : Float32Array
    return new Type(this.memory.buffer, this.get32(p), this.get32(p + 4) / Type.BYTES_PER_ELEMENT).slice()
  }
  releaseCut(handle) { this.ok('terra_release_cut', handle) }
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
    const p = this.workspace(); this.ok('terra_get_stats', p)
    const names = ['nodes', 'recordBytes', 'heightBytes', 'workBytes', 'recordPeak', 'heightPeak',
      'captureMetadataBytes', 'sharedBytes', 'sampleWorkspaceBytes', 'captures']
    const result = {transferWorkspaceBytes: this.scratchBytes, wasmMemoryBytes: this.memory.buffer.byteLength,
      wasmMaximumBytes: this.maximumMemoryBytes}
    names.forEach((name, i) => { result[name] = this.get32(p + 4 * i) })
    return result
  }
  destroy() {
    if (this.destroyed) return
    this.exports.terra_destroy(this.context); this.exports.terra_free(this.scratch)
    this.context = 0; this.scratch = 0; this.destroyed = true
    this.refresh()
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
  const loaded = await webAssembly.instantiate(bytes, imports)
  const instance = loaded.instance || loaded
  if (instance.exports._initialize) instance.exports._initialize()
  return new TerrainBatchCore(instance, config, allocation)
}

module.exports = {TerrainBatchCore, instantiate, memoryConfiguration, VERSION, STATUS}
