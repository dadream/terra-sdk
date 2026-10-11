const assert = require('assert')
const {PartitionPublication} = require('../../adapters/webgl/partition_publication')
const {textureKeyString: key} = require('../../sdk/js/core/terra_globe_common')

module.exports = function verifyDependencies() {
  const geometry = new Map(), images = new Set(['ready'])
  const publication = new PartitionPublication(id => geometry.get(id), id => images.has(id), draw => draw.group)
  const tile = column => ({level: 1, matrix: 1, row: 0, column})
  const draw = (id, cell, group) => ({geometryKey: id, texture: tile(cell), imageryClipCell: true,
    imageryTarget: tile(cell), group})
  const mesh = id => {const value = {partitions: new Map()}; geometry.set(id, value); return value}
  const a = mesh('generation1:a'), b = mesh('generation1:b'), c = mesh('generation1:c')
  const draws = [draw('generation1:a',0,'shared'), draw('generation1:b',0,'shared'),
    draw('generation1:a',1,'adjacent'), draw('generation1:c',2,'independent')]
  draws.forEach(d => images.add(key(d.imageryTarget)))
  publication.prepare(draws)
  a.partitions.set(key(tile(0)), {}); b.partitions.set(key(tile(0)), {})
  assert(!publication.advance(), 'A world group bypassed the remaining cells of its mesh footprint')
  c.partitions.set(key(tile(2)), {})
  images.delete(key(tile(2)))
  assert(!publication.advance(), 'A group published without its target image')
  images.add(key(tile(2)))
  assert(publication.advance() && publication.ready('independent'))
  assert(!publication.ready('shared') && !publication.ready('adjacent'))
  a.partitions.set(key(tile(1)), {})
  assert(publication.advance() && publication.ready('shared') && publication.ready('adjacent'))
  assert(!publication.advance(), 'An unchanged readiness state repeatedly woke display')
  publication.prepare([draw('generation2:a',0,'replacement')])
  assert(!publication.advance(), 'A retired generation satisfied its successor')
  mesh('generation2:a').partitions.set(key(tile(0)), {})
  publication.clear()
  assert(!publication.advance(), 'Disposed view dependencies survived cancellation or reset')
  assert.strictEqual(publication.pending.size, 0)
  assert.strictEqual(publication.meshes.size, 0)
}
