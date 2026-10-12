const assert = require('assert')
const {PartitionGroups} = require('../../adapters/webgl/partition_groups')
const {PartitionPublication} = require('../../adapters/webgl/partition_publication')
const {ResourceCache} = require('../../sdk/js/resources/resource_cache')
const {ResourceLedger} = require('../../sdk/js/resources/resource_ledger')
const {ownMesh} = require('../../sdk/js/resources/mesh_ownership')
const {textureKeyString: key} = require('../../sdk/js/core/terra_globe_common')
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function fixture(limit) {
  const r = {resourceLedger: new ResourceLedger(limit), partitionQueue: [], partitionGeneration: 1,
    geometryPinnedKeys: new Set(), partitionBytes: 0, partitionReservedBytes: 0, partitionCpuBytes: 0,
    partitionCapacityBytes: limit, options: {}, onDiagnostic(kind, value) { throw Error(kind + ': ' + value.message) },
    requestResources() {}, pumpPartitionRequests() {}, prunePartitions() {},
    requestPartitionSet(geometry, cells) {
      const queued = this.partitionQueue.find(job => job.geometry === geometry)
      if (queued) cells.forEach(cell => { if (!queued.cells.some(c => c.key === cell.key)) queued.cells.push(cell) })
      else this.partitionQueue.push({geometry, cells})
    },
    partitionCell(draw) { return {key: key(draw.texture)} },
    blockPartitionJob(row) { row.geometry.blocked = this.resourceLedger.availabilityRevision }
  }
  r.geometry = new ResourceCache({ledger: r.resourceLedger})
  r.textures = {cache: new ResourceCache({ledger: r.resourceLedger}), gpuReady(id) { return this.cache.has(id) }}
  r.partitionPublication = new PartitionPublication(id => r.geometry.get(id), id => r.textures.gpuReady(id), d => d.group)
  const groups = r.partitionGroups = new PartitionGroups(r), tasks = []
  r.options.createPartitionPlanTask = (id, cells) => {
    const task = {id, cells, cancelled: false, cancel() { this.cancelled = true }}
    task.promise = new Promise(resolve => { task.finish = () => resolve(cells.map(cell => ({key: cell.key, bytes: 12}))) })
    tasks.push(task); return task
  }
  const add = (id, group, count = 2) => {
    const geometry = {key: id, resourceId: id, partitions: new Map()}
    r.geometry.set(id, geometry, 0); r.geometryPinnedKeys.add(id)
    const draws = Array.from({length: count}, (_, column) => ({geometryKey: id, group,
      texture: {level: 1, matrix: 1, row: 0, column}, imageryClipCell: true,
      imageryTarget: {level: 0, matrix: 0, row: 0, column: 0}}))
    r.textures.cache.set(key(draws[0].imageryTarget), {}, 0)
    r.partitionQueue.push({geometry, cells: draws.map(r.partitionCell)})
    return draws
  }
  const close = () => { groups.release(); r.geometry.clear(); r.textures.cache.clear(); assert.strictEqual(r.resourceLedger.bytes, 0) }
  return {r, groups, tasks, add, close}
}

async function main() {
  // A+C share a world group. Neither its first mesh nor its first cell may
  // consume output bytes when the complete destination cannot fit.
  for (const shared of [false, true]) {
    const f = fixture(shared ? 59 : 1000), {r, groups, tasks} = f
    r.partitionCapacityBytes = shared ? 1000 : 59
    r.partitionPublication.prepare([...f.add(1, 'together'), ...f.add(2, 'independent', 1), ...f.add(3, 'together')])
    assert.strictEqual(groups.prepare(), false)
    tasks[0].finish(); await tick()
    assert.deepStrictEqual(tasks.map(t => t.id), [1, 3])
    assert.strictEqual(r.partitionCpuBytes + r.partitionReservedBytes, 0)
    tasks[1].finish(); await tick()
    assert.strictEqual(r.resourceLedger.bytes, 0)
    assert.strictEqual(r.geometry.get(1).blocked, r.resourceLedger.availabilityRevision,
      'The rejected group recorded availability before releasing its own holds')
    assert.deepStrictEqual(r.partitionQueue.map(job => job.geometry.key), [2])
    groups.prepare(); tasks[2].finish(); await tick()
    assert(groups.rank(2, tasks[2].cells[0].key), 'An unaffordable world group blocked an independent group')
    assert.strictEqual(r.partitionReservedBytes, 12)
    f.close()
  }

  // Exactly all GPU outputs plus one CPU cell fits. Reuse that workspace;
  // competitors cannot consume a later sibling's guaranteed destination.
  const f = fixture(60), {r, groups, tasks} = f
  r.partitionPublication.prepare([...f.add(1, 'together'), ...f.add(3, 'together')])
  groups.prepare(); tasks[0].finish(); await tick(); tasks[1].finish(); await tick()
  assert.strictEqual(r.partitionReservedBytes, 48)
  assert.strictEqual(r.partitionCpuBytes, 12)
  assert.strictEqual(r.resourceLedger.reserve('competitor', 1), null)
  const resident = []
  for (const task of tasks) for (const cell of task.cells) {
    const remaining = task.cells.filter(cell => groups.rank(task.id, cell.key))
    assert.strictEqual(groups.count(task.id, remaining, remaining.length), 1)
    const value = groups.take(task.id, [cell])
    assert(value && value.bytes === 12)
    assert.strictEqual(r.partitionCpuBytes, 12)
    const lease = value.output.takeOutput(12)
    lease.mark('resident'); resident.push(lease)
    r.partitionReservedBytes -= 12; r.partitionBytes += 12
    value.output.release()
    assert.strictEqual(r.resourceLedger.bytes, 60)
  }
  groups.release()
  assert.strictEqual(r.partitionCpuBytes, 0)
  resident.forEach(lease => lease.release()); f.close()

  // A terrain handoff can independently complete a destination and replace
  // its old demand queue. The admitted group must not strand its remaining
  // credits or block every unrelated queued group forever.
  const handoff = fixture(1000), h = handoff.r
  h.partitionPublication.prepare(handoff.add(1, 'same'))
  handoff.groups.prepare(); handoff.tasks[0].finish(); await tick()
  const cells = handoff.tasks[0].cells, geometry = h.geometry.get(1)
  geometry.partitions.set(cells[0].key, {byteSize: 12})
  h.partitionQueue = []
  handoff.groups.refresh()
  assert.strictEqual(h.partitionReservedBytes, 12, 'Completed immutable destination kept duplicate GPU credit')
  assert.deepStrictEqual(h.partitionQueue[0].cells, [cells[1]], 'Admitted missing destination lost its producer')
  assert.strictEqual(handoff.groups.current.pending.size, 1)
  handoff.close()

  // Pricing uses borrowed native/host geometry. Cancellation and cache
  // deletion cannot release that memory before the actual task receipt.
  const late = fixture(1000), l = late.r
  l.partitionPublication.prepare(late.add(1, 'old'))
  const mesh = {positions: new Float32Array(3), textureUv: new Float32Array(2)}
  ownMesh(mesh, l.resourceLedger.reserve('mesh', 20))
  l.geometry.get(1).resource = mesh
  late.groups.prepare()
  mesh.ownership.retire()
  l.geometry.clear(); l.textures.cache.clear()
  late.groups.refresh()
  assert(late.tasks[0].cancelled)
  assert.strictEqual(l.resourceLedger.bytes, 20)
  assert.strictEqual(late.groups.prepare(), false)
  assert.strictEqual(late.tasks.length, 1, 'Cancellation started a second planner before the first receipt')
  late.tasks[0].finish(); await tick()
  assert.strictEqual(late.groups.current, null)
  late.close()
  console.log('Complete UV groups, shared workspace, independent admission and late cancellation passed')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
