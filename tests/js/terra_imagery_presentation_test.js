const assert = require('assert')
const { ImageryPresentation } = require('../../sdk/js/imagery/terra_imagery_presentation')
const { descendantTextureTile, ancestorUvTransform } = require('../../sdk/js/imagery/terra_texture_tiles')
const { textureKeyString: key } = require('../../sdk/js/core/terra_globe_common')

function main() {
  const root = {level: 0, matrix: 1, row: 0, column: 0}
  const children = [0, 1, 2, 3].map(i => descendantTextureTile(root, 1, i >> 1, i % 2))
  const p = new ImageryPresentation(200), resident = () => true
  const submit = (time, cells, targets, ready = true) => {
    p.beginFrame(time)
    const states = cells.map((tile, i) => p.resolve(tile, targets[i], resident, ready))
    p.endFrame()
    return states
  }
  submit(0, [root], [root])
  assert(submit(10, children, children, false).every(s => key(s.b) === key(root)),
    'Incomplete sibling/partition readiness must keep the visible ancestor')
  assert(submit(20, children, children).every(s => s.alpha === 0))
  assert(submit(120, children, children).every(s => s.alpha === 0.5),
    'Visible siblings must share one progression, independent of draw order')
  const reverse = submit(120, children, children.map(() => root))
  assert(reverse.every(s => s.alpha === 0.5 && s.goal === 0), 'Reversal reset alpha')
  assert(submit(170, children, children.map(() => root)).every(s => s.alpha === 0.25))
  assert(submit(220, children, children.map(() => root)).every(s => key(s.a) === key(root)))
  assert.strictEqual(p.active, 0)
  submit(230, children, children)
  submit(430, children, children)
  p.beginFrame(440)
  const common = []
  p.cover(root, root, cell => common.push(cell))
  assert.deepStrictEqual(common.map(key), children.map(key), 'Coarsening stretched a fine tile over its parent')
  common.forEach(cell => {
    const state = p.resolve(cell, root, resident)
    const uv = ancestorUvTransform(cell, state.b)
    assert.strictEqual(uv.scale, 0.5)
    assert.strictEqual(uv.offsetX, cell.column / 2)
    assert.strictEqual(uv.offsetY, cell.row / 2)
  })
  p.endFrame()
  // A third destination does not add a sampler or restart the existing blend.
  const grandchild = descendantTextureTile(children[0], 1, 0, 0)
  let state = submit(490, [grandchild], [grandchild])[0]
  assert.strictEqual(state.alpha, 0.25)
  assert.strictEqual(key(state.b), key(root))
  state = submit(640, [grandchild], [grandchild])[0]
  assert.strictEqual(key(state.a), key(root))
  assert.strictEqual(key(state.b), key(grandchild))
  assert.strictEqual(state.alpha, 0)
  submit(840, [grandchild], [grandchild])
  assert.strictEqual(p.cells.size, 1, 'Offscreen cells retained transition ownership')
  assert.strictEqual(p.active, 0)
  p.clear()
  assert.strictEqual(p.cells.size, 0, 'Source replacement retained the old display cut')
  p.beginFrame(900)
  const cover = cell => {
    const cut = []
    p.cover(cell, root, (tile, target) => cut.push([key(tile),key(target)]))
    return cut
  }
  p.setGoals([root,grandchild])
  const cut = cover(root)
  assert.strictEqual(cut.length, 7, 'Ready fine demand did not split the coarse fragment footprint')
  assert(cut.some(([cell,target]) => cell === key(grandchild) && target === cell))
  p.setGoals([grandchild,root])
  assert.deepStrictEqual(cover(root), cut, 'Ready goal order changed the shared world-cell cut')
  const neighbor = descendantTextureTile(grandchild, 1, 0, 1)
  assert.deepStrictEqual(cover(neighbor), [[key(neighbor),key(grandchild)]],
    'A coarse fragment overrode the finer goal on a shared footprint')
  p.clear()
  p.beginFrame(901)
  assert.deepStrictEqual(cover(root), [[key(root),key(root)]], 'Cleared source retained goal subdivision')
  console.log('Imagery display cut, sibling progression, reversal, UV and ownership contracts passed.')
}

main()
