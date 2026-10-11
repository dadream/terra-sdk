const assert = require('assert')
const surface = require('../../sdk/js/terrain/terra_surface_plan')

function read(abi, packet) {
  const before = abi.meshPayloadBytes(), frame = abi.getFrame()
  const output = new Map(), scratch = abi.alloc(1024 * 8)
  try {
    for (const draw of packet.draws) {
      if (output.has(draw.resourceId)) continue
      const uv = new Float32Array(draw.vertexCount * 2)
      for (let first = 0; first < draw.vertexCount; first += 1024) {
        const count = Math.min(1024, draw.vertexCount - first)
        assert.strictEqual(abi.module.call('terra_get_prepared_mesh_uv', abi.context,
          packet.nativePlan.id, draw.resourceId, first, count, scratch), 0)
        uv.set(new Float32Array(abi.module.refreshMemory().bytes.buffer, scratch, count * 2), first * 2)
      }
      // Mixed candidates also include already materialized old group members.
      const resident = abi.module.call('terra_get_mesh_texture_view', abi.context, draw.resourceId)
      if (resident) assert.deepStrictEqual(uv,
        new Float32Array(abi.module.refreshMemory().bytes.buffer, resident, uv.length))
      output.set(draw.resourceId, uv)
    }
    assert.strictEqual(abi.meshPayloadBytes(), before, 'UV reading materialized mesh arrays')
    assert.deepStrictEqual(abi.getFrame(), frame, 'UV reading published a frame')
    return output
  } finally { abi.free(scratch) }
}

async function verify(abi, packet, sampled) {
  const indices = abi.getIndices()
  // Includes exact grid lines, fractional triangle cuts and an empty cell.
  const cells = [0, 1, 2, 3].map(i => ({key: String(i), bounds: {
    minimumU: i / 3, maximumU: (i + 1) / 3, minimumV: 0.25, maximumV: 0.75}}))
  for (const [id, uv] of sampled) {
    const draw = packet.draws.find(d => d.resourceId === id)
    const mesh = abi.copyMeshResource(draw)
    assert.deepStrictEqual(uv, mesh.textureUv, 'Prepared UV differs from produced Wasm mesh')
    const model = surface.prepareSurface(mesh.positions, mesh.textureUv,
      indices, draw.firstIndex, draw.indexCount)
    const before = surface.partitionCacheStats()
    const planned = await surface.createUvPartitionPlanTask(uv, model.faces, cells).run()
    assert.deepStrictEqual(surface.partitionCacheStats(), before, 'Prepared UV escaped into persistent cache')
    const parts = surface.partitionSurface(model, cells)
    assert.deepStrictEqual(planned, cells.map(cell => ({key: cell.key,
      bytes: parts.filter(part => part.cell.key === cell.key).reduce((sum, part) =>
        sum + part.positions.byteLength + part.uv.byteLength + part.indices.byteLength, 0)})))
  }
}

module.exports = {read, verify}
