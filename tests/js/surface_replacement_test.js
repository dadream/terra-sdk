const assert = require('assert')
const {createReplacementTask} = require('../../sdk/js/terrain/surface_replacement')
const {patch, surface} = require('./terrain_surface_fixture')
const {ResourceLedger} = require('../../sdk/js/resources/resource_ledger')
const {ownMesh} = require('../../sdk/js/resources/mesh_ownership')

const lower = [[0, 0], [1, 0], [0, 1]], upper = [[1, 1], [0, 1], [1, 0]]
function groups(before, after, global = false) {
  const task = createReplacementTask(surface(before), surface(after), global)
  for (let i = 0; i < 1000; ++i) {
    const result = task.step()
    if (result.done) return result.value
  }
  throw new Error('Replacement dependency scan did not finish')
}
function ids(result) {
  return result.map(group => group.before.concat(group.after).map(d => d.resourceId).sort((a, b) => a - b))
    .sort((a, b) => a[0] - b[0])
}
const a = patch(1, lower, undefined, 2), b = patch(2, upper, undefined, 2)
const nextA = patch(3, lower, undefined, 2), nextB = patch(4, upper, undefined, 2)
assert.deepStrictEqual(ids(groups([a, b], [nextA, nextB])), [[1, 3], [2, 4]],
  'Unchanged shared boundary unnecessarily joined independent replacements')
const elevated = point => point[0] === 0.5 && point[1] === 0.5 ? 0.1 : 0
const changedA = patch(3, lower, elevated, 2), changedB = patch(4, upper, elevated, 2)
assert.deepStrictEqual(ids(groups([a, b], [changedA, changedB])), [[1, 2, 3, 4]],
  'Changed shared edge allowed a crack between old and new neighbours')
const children = [patch(5, [[0, 0], [1, 0], [0.5, 0.5]], undefined, 2),
  patch(6, [[0, 0], [0.5, 0.5], [0, 1]], undefined, 2)]
assert.deepStrictEqual(ids(groups([a, b], children.concat(b))), [[1, 5, 6], [2, 2]],
  'Refinement failed to close both children against their old parent')
assert.deepStrictEqual(ids(groups(children.concat(b), [a, b])), [[1, 5, 6], [2, 2]],
  'Coarsening did not preserve the compatible adjacent fragment')
assert.deepStrictEqual(ids(groups([b, a], [nextB, nextA])), [[1, 3], [2, 4]],
  'Draw order changed transaction dependencies')

const east = patch(10, [[3, 0], [4, 0], [4, 1]], undefined, 2)
const west = patch(11, lower, undefined, 2)
const eastNext = patch(12, [[3, 0], [4, 0], [4, 1]], p => p[0] === 4 ? 0.1 : 0, 2)
const westNext = patch(13, lower, p => p[0] === 0 ? 0.1 : 0, 2)
assert.deepStrictEqual(ids(groups([east, west], [eastNext, westNext], true)), [[10, 11, 12, 13]],
  'Longitude seam split one dependent replacement into independent islands')
delete nextA.draw.textureNode
assert.strictEqual(groups([a], [nextA]), null, 'Missing model coordinates authorized a partial replacement')
const cancelled = createReplacementTask(surface([a]), surface([b]), false)
cancelled.cancel()
assert.deepStrictEqual(cancelled.step(), {done: true, value: null})
// A suspended boundary scan retains its input independently of frame retirement.
for (const cancel of [true, false]) {
  const before = surface([patch(20, lower, undefined, 2)])
  const after = surface([patch(21, lower, undefined, 2)])
  const ledger = new ResourceLedger()
  const resources = [...before.meshResources.values(), ...after.meshResources.values()]
  resources.forEach(resource => ownMesh(resource, ledger.reserve('mesh-host',
    resource.positions.byteLength + resource.textureUv.byteLength)))
  const task = createReplacementTask(before, after, false)
  resources.forEach(resource => resource.ownership.retire())
  assert(ledger.bytes > 0, 'Pending boundary scan released retired payload')
  if (cancel) task.cancel()
  else while (!task.step().done) {}
  assert.strictEqual(ledger.bytes, 0, 'Finished boundary scan retained its input')
}
console.log('Terrain surface replacement tests passed.')
