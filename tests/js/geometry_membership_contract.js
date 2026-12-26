const assert = require('assert')

module.exports = function verifyGeometryMembership({Renderer, FakeGl, FakeCanvas}) {
  const renderer = new Renderer(new FakeCanvas(new FakeGl()), {mode:'height',urlForTile:()=> 'https://imagery.invalid/fixture',requestResources(){}})
  const resident = new Set(), cache = renderer.geometry, has = cache.has
  let enqueueCalls = 0, queries = 0, cases = 0
  cache.has = key => {++queries;return !renderer.contextLost && resident.has(key)}
  renderer.enqueueGeometry = () => {++enqueueCalls}
  const source = values => {
    let sealed = false, reads = 0
    const draws = values.map(key => Object.defineProperties({flags:0}, {
      geometryKey:{get(){++reads;assert(!sealed,'Readiness reread an immutable mesh list');return key}},
      positions:{get(){throw Error('Membership borrowed position payload')}},
      textureUv:{get(){throw Error('Membership borrowed UV payload')}}
    }))
    return {draws,seal(){sealed=true},get reads(){return reads}}
  }
  try {
    for (let round=0;round<16;++round) {
      const values=Array.from({length:96},(_,index)=>'mesh:'+(round%3)+':'+(index%23))
      const target=new Set(values), coverageValues=['mesh:root:'+round,'mesh:root:'+round]
      const raw=source(values), cover=source(coverageValues), coverage=new Set(coverageValues)
      renderer.current={draws:raw.draws,frame:{coverageComplete:true}}
      renderer.geometryCoverageDraws=cover.draws
      assert.deepStrictEqual([...renderer.currentGeometryKeys()],[...target])
      assert.deepStrictEqual([...renderer.currentCoverageGeometryKeys()],[...coverage])
      raw.seal();cover.seal()
      for (let turn=0;turn<4;++turn) {
        resident.clear()
        for(const key of target)if(turn===3||Number(key.split(':')[2])%3===turn)resident.add(key)
        if(turn%2)coverage.forEach(key=>resident.add(key))
        renderer.contextLost=turn===2
        const absent=keys=>[...keys].filter(key=>renderer.contextLost||!resident.has(key)).length
        queries=0
        assert.strictEqual(renderer.missingCurrentGeometryCount(),absent(target))
        assert.strictEqual(renderer.missingCurrentCoverageGeometryCount(),absent(coverage))
        assert.strictEqual(queries,target.size+coverage.size,'Membership skipped a fresh physical residency query')
        assert.strictEqual(renderer.currentTargetGeometryReady(),absent(target)===0)
        assert.strictEqual(raw.reads,values.length,'Readiness reconstructed the same key set')
        assert.strictEqual(cover.reads,coverageValues.length)
        ++cases
      }
      renderer.contextLost=false;resident.clear();renderer.geometryCoverageDraws=[]
      renderer.uploadQueue=[...target].map(key=>({key}))
      renderer.ensureCurrentGeometryQueued()
      assert.strictEqual(enqueueCalls,round,'Queued work was duplicated')
      renderer.uploadQueue=[];cache.reservations=new Map([...target].map(key=>[key,{}]))
      assert.strictEqual(renderer.currentGeometryReady(),false,'Reserved output was treated as resident')
      renderer.ensureCurrentGeometryQueued();assert.strictEqual(enqueueCalls,round)
      cache.reservations.clear();renderer.ensureCurrentGeometryQueued();assert.strictEqual(enqueueCalls,round+1)
      resident.clear()
    }
    // enqueueGeometry assigns keys before publication finishes. An incomplete
    // list must not publish permanent membership before its last key exists.
    const pending=[{geometryKey:'mesh:ready'},{}]
    renderer.current={draws:pending}
    assert.deepStrictEqual([...renderer.currentGeometryKeys()],['mesh:ready'])
    pending[1].geometryKey='mesh:late'
    assert.deepStrictEqual([...renderer.currentGeometryKeys()],['mesh:ready','mesh:late'])
    renderer.current=null
    assert.strictEqual(renderer.currentGeometryKeys().size,0)
  } finally {
    cache.has=has;cache.reservations.clear();renderer.current=null;renderer.uploadQueue=[];renderer.destroy()
  }
  assert.strictEqual(renderer.resourceLedger.bytes,0)
  console.log('Geometry membership: immutable-plan reuse, exact unique order, fresh GPU residency/context loss, queued/reserved recovery, partial key publication and teardown passed',JSON.stringify({cases}))
}
if(require.main===module)module.exports(Object.assign({Renderer:require('../reference/adapters/webgl/terra_webgl_renderer').TerraWebGlRenderer},require('./support/webgl_fixture')))
