const assert=require('assert')
const {ResourceLedger}=require('../reference/sdk/js/resources/resource_ledger')
const {textureKeyString:key}=require('../reference/sdk/js/core/terra_globe_common')
const {FakeGl,FakeCanvas}=require('./support/webgl_fixture')

// Releasing display protection may create usable shared capacity without
// exceeding the image cache's own limit or deleting any physical resource.
module.exports=async function(Renderer) {
  for(const remaining of ['demand','candidate','reader','none']) {
    const ledger=new ResourceLedger(120)
    const r=new Renderer(new FakeCanvas(new FakeGl()),{resourceLedger:ledger,
      mode:'height',textureCacheBytes:256,urlForTile:()=>'',requestResources(){}})
    const store=r.textures,tile={level:1,matrix:1,row:0,column:0},id=key(tile)
    let occupied,releaseReader,unsubscribe,granted,candidate,attempts=0
    try {
      occupied=ledger.reserve('fixed-native-owner',60)
      assert(occupied)
      store.cache.set(id,{texture:{},width:1,height:1},60)
      const entry=store.cache.entries.get(id)
      assert(entry)
      r.presentedTextures.set(id,tile);store.protectPresented()
      if(remaining==='demand')store.protectDemand(new Set([id]))
      if(remaining==='candidate') {
        candidate={targets:new Set([id]),pendingKeys:new Set(),
          release(){store.candidateDemands.delete(candidate)}}
        store.candidateDemands.add(candidate)
      }
      if(remaining==='reader')releaseReader=store.cache.retain(id)
      // Drain fixture setup notifications before parking a new consumer.
      await Promise.resolve()
      assert.strictEqual(ledger.reserve('next-native-input',60),null,
        'The shared reservation must first fail behind display ownership')
      const availability=ledger.availabilityRevision,eligibility=ledger.eligibilityRevision
      const content=store.cache.contentRevision,bytes=ledger.bytes
      unsubscribe=ledger.subscribe(()=>{
        if(!granted&&ledger.availabilityRevision!==availability) {
          ++attempts;granted=ledger.reserve('next-native-input',60)
        }
      })
      r.presentedTextures.clear()
      store.refreshProtection()
      assert.strictEqual(store.cache.entries.get(id),entry,'Protection reconciliation deleted a resident image')
      assert.strictEqual(store.cache.contentRevision,content)
      assert.strictEqual(store.cache.bytes,60)
      assert.strictEqual(ledger.bytes,bytes,'An eligibility change refunded still-resident storage')
      assert(!store.protectedKeys.has(id))
      if(remaining==='none') {
        assert(ledger.canReserve(60),'The released image did not become reclaimable')
        assert(ledger.eligibilityRevision>eligibility,
          'Unpinning the last displayed image failed to publish shared capacity eligibility')
        assert(ledger.availabilityRevision>availability,
          'Unpinning the last displayed image failed to wake a parked producer')
        const idle=ledger.availabilityRevision
        store.refreshProtection()
        assert.strictEqual(ledger.availabilityRevision,idle,'Unchanged image protection woke capacity again')
        await Promise.resolve()
        assert(granted&&attempts===1,'A parked native input did not consume the newly available image capacity')
        assert(!store.cache.has(id),'Successful shared admission did not reclaim the old image')
      } else {
        assert(!ledger.canReserve(60),'Another owner lost its image protection: '+remaining)
        assert.strictEqual(ledger.eligibilityRevision,eligibility,
          'Another owner still pins the image: '+remaining)
        assert.strictEqual(ledger.availabilityRevision,availability,
          'Removing only display ownership advertised false capacity: '+remaining)
        store.refreshProtection()
        await Promise.resolve()
        assert.strictEqual(attempts,0,'A still-owned image woke a parked producer: '+remaining)
        if(remaining==='reader') {
          releaseReader();releaseReader=null
          await Promise.resolve()
          assert(granted&&attempts===1,'The final reader release did not wake shared admission')
        }
      }
    } finally {
      if(unsubscribe)unsubscribe()
      if(releaseReader)releaseReader()
      if(candidate)candidate.release()
      if(granted)granted.release()
      if(occupied)occupied.release()
      r.destroy()
      await Promise.resolve()
      assert.strictEqual(ledger.bytes,0,'Image protection test retained owned resources: '+remaining)
      assert(!r.resourceTimer&&!store.retryTimers.size)
    }
  }
  console.log('Image protection availability: real shared admission, final-owner release, retained readers/demand/candidates and zero teardown passed')
}

if(require.main===module)module.exports(require('../reference/adapters/webgl/terra_webgl_renderer').TerraWebGlRenderer)
  .catch(error=>{console.error(error.stack);process.exitCode=1})
