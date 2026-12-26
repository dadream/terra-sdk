const assert = require('assert')
const {ImageryPyramid} = require('../reference/sdk/js/imagery/terra_imagery_pyramid')
const {textureKeyString:key} = require('../reference/sdk/js/core/terra_globe_common')
const {parentTextureTile} = require('../reference/sdk/js/imagery/terra_texture_tiles')

const snapshot = tree => ({revision:tree.revision, desired:[...tree.desired], roots:[...tree.roots],
  children:[...tree.children].map(([id,children]) => [id,[...children]]),
  priorities:[...tree.priorities], coverageParents:[...tree.coverageParents],
  nodes:[...tree.nodes].map(([id,entry]) => [id,entry.tile,entry.revision])})

module.exports = function verifyLogicalDemand(makeStore) {
  const roots = [1,2].map(matrix => ({level:0,matrix,row:0,column:0}))
  const leaves = [3,6,9,17].flatMap(level => Array.from({length:8},(_,i) => ({
    level,matrix:level+1+i%2,row:Math.floor(i/4),column:i%4})))
  let cases = 0, captures = 0, rows = 0, probes = 0
  for (const ancestors of [false,true]) for (const direct of [false,true]) for (const step of [3,Infinity]) {
    const store = makeStore({maximumBytes:16*1024*1024,maximumEntries:1024,
      prefetchAncestors:ancestors,directTargets:direct,coverageTiles:roots})
    store.scheduler.paused = true
    store.pyramid.coverageLevelStep = step; store.pyramid.maximumNodes = 64
    const reference = new ImageryPyramid({coverageLevelStep:step,maximumNodes:64})
    const resident = new Set(roots.map(key))
    let calls = 0, captured
    const ready = store.gpuReady
    store.gpuReady = function(id) { ++calls; return ready.call(this,id) }
    const draws = [{texture:{...leaves[0]},imageryCoverageDraw:true},
      {texture:{...leaves[1]}},{texture:{...leaves[0]}}]
    for (let round=0;round<48;++round) for (const leaf of leaves) draws.push({texture:{...leaf},
      imageryCoverageDraw:round%7===0,imageryPriority:(round%5-2)*100,
      imageryPixelError:[0,.25,1.25,12.5,Infinity,NaN][round%6]})
    const retained = [{texture:roots[0]}, {texture:leaves[1]}, {texture:roots[1],imageryCoverageDraw:true}]
    const verify = replacement => {
      if (replacement) {
        captured = replacement.map(draw => ({...draw,texture:{...draw.texture}}))
        ++captures; rows += replacement.length
      }
      reference.begin()
      for (const tile of roots) reference.addPath(tile,200000,ancestors,direct,id => resident.has(id))
      const targets = new Map(), kept = new Map()
      for (const draw of captured) {
        if (!draw.imageryCoverageDraw) targets.set(key(draw.texture),draw.texture)
        reference.addPath(draw.texture,1000+(Number(draw.imageryPriority)||0),ancestors,direct,
          id => resident.has(id),Math.max(1,Number(draw.imageryPixelError)||1.25)/1.25)
      }
      for (const draw of retained) if (store.cache.has(key(draw.texture)) && !draw.imageryCoverageDraw)
        kept.set(key(draw.texture),draw.texture)
      reference.finish()
      const goal = store.pyramid.inputRevision, bytes = store.cache.ledger.bytes
      calls = 0
      if (replacement) store.buildRequirementTree(replacement,retained)
      else store.refreshPresentation(retained)
      assert.deepStrictEqual(snapshot(store.pyramid),snapshot(reference),
        'Goal reuse changed canonical paths, order, exact priority, precision or history')
      assert.deepStrictEqual([...store.targetDesired],[...targets])
      assert.deepStrictEqual([...store.retainedTargets],[...kept])
      assert.strictEqual(store.pyramid.inputRevision,goal+(replacement?1:0),
        'A residency/presentation update replaced logical demand')
      assert.strictEqual(store.pyramid.inputs.size,new Set(captured.map(draw => key(draw.texture))).size)
      assert(calls<=store.pyramid.inputs.size*28,'Presentation repeated paths for shared mesh fragments')
      assert.strictEqual(store.cache.ledger.bytes,bytes,'Logical metadata acquired image production credit')
      probes += calls; ++cases
    }
    try {
      for (const tile of roots) store.cache.set(key(tile),{texture:{},width:16,height:16},store.requestBytes())
      verify(draws)
      const parent = parentTextureTile(parentTextureTile(leaves[leaves.length-1]))
      store.cache.set(key(parent),{texture:{},width:16,height:16},store.requestBytes()); resident.add(key(parent))
      verify()
      // A captured goal never borrows mutable draw/texture metadata. Its next
      // residency pass still sees GPU loss, independently of those mutations.
      for (const draw of draws) { draw.texture.column += 100; draw.imageryPixelError = 999 }
      store.renderer.contextLost = true; resident.clear(); verify()
      store.renderer.contextLost = false; resident.add(key(parent)); roots.forEach(tile => resident.add(key(tile)))
      verify()
      verify(captured.slice(0,8).reverse().map(draw => ({...draw,imageryPixelError:2})))
      store.setSource(() => 'https://replacement.invalid',[])
      assert.strictEqual(store.pyramid.inputs.size,0,'Source replacement kept the old logical input')
      assert.strictEqual(store.targetDesired.size,0)
    } finally { store.destroy() }
    assert.strictEqual(store.cache.ledger.bytes,0)
  }
  console.log('Logical imagery demand: canonical residency parity, owned scalar inputs, stable goal identity, source replacement and teardown passed',
    JSON.stringify({cases,captures,rows,probes}))
}
