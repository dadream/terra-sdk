const assert = require('assert')
const {TerraGlobeRuntime} = require('../reference/adapters/wasm/terra_globe_runtime')

module.exports = async function verifyStateNotifications(entries, FakeRuntime) {
  const publish = TerraGlobeRuntime.prototype.publishState
  let cases = 0
  for (const entry of entries) for (const observing of [false,true]) {
    let runtime, snapshots = 0, lastSnapshot, queryThrows = false, observerThrows = false
    const events = [], observations = []
    const options = {mode:'planar',
      onState:observing?function(state) {
        events.push('observer');observations.push(state)
        if(observerThrows)throw Error('observer failure')
      }:undefined,
      createRuntime:async configuration => {
        runtime = new FakeRuntime();runtime.options = configuration;runtime.marker = 0
        const read = runtime.state.bind(runtime)
        runtime.state = () => {
          ++snapshots;events.push('snapshot')
          assert(observing,'An internal surface notification constructed an unused full state')
          if(queryThrows)throw Error('snapshot failure')
          return lastSnapshot=Object.assign({},read(),{marker:runtime.marker})
        }
        runtime.publishState = function(){return publish.call(this)}
        runtime.publishState() // Initialization can notify before the Viewer exists.
        return runtime
      }}
    const viewer = await entry.TerraViewer.create(options)
    try {
      assert.strictEqual(snapshots,observing?1:0,'Creation queried full state only to update features')
      const beforeStatus = snapshots
      assert.strictEqual(viewer.getStatus().schema, 'terra.viewer-status.v1')
      assert.strictEqual(viewer.getSceneState().schema, 'terra.scene-state.v1')
      assert.strictEqual(snapshots, beforeStatus, 'Public status constructed a full diagnostic snapshot')
      let statusChanges = 0
      viewer.on('statechange', detail => { assert.strictEqual(detail, undefined); ++statusChanges })
      let featureUpdates = 0, changed = 0
      viewer.pois.push({altitudeMode:'surface'})
      viewer.updateFeatures = () => {++featureUpdates;++runtime.marker;events.push('features')}
      viewer.on('surfacechange',event => {++changed;events.push('surface');assert.strictEqual(event.revision,runtime.renderedSurfaceRevision)})
      runtime.submitSurface(Object.assign({},runtime.renderedSurface));runtime.marker = 10;events.length = 0
      runtime.publishState()
      assert.deepStrictEqual(events,observing?['snapshot','features','surface','observer']:['features','surface'])
      assert.strictEqual(featureUpdates,1);assert.strictEqual(changed,1)
      if(observing){assert.strictEqual(observations[observations.length-1],lastSnapshot);assert.strictEqual(lastSnapshot.marker,10)}
      for(let turn=0;turn<80;++turn)runtime.publishState()
      assert.strictEqual(statusChanges,81,'Status invalidation was lost when the surface revision stayed unchanged')
      assert.strictEqual(featureUpdates,1,'Unchanged surface reran feature work')
      assert.strictEqual(snapshots,observing?82:0,'Unobserved frame/status changes allocated diagnostics')
      runtime.submitSurface(null);runtime.publishState()
      assert.strictEqual(viewer.surfaceRevision,runtime.renderedSurfaceRevision,'Lost surface did not invalidate feature binding')
      assert.strictEqual(changed,2)
      if(observing) {
        runtime.submitSurface({});queryThrows=true;events.length=0
        assert.throws(()=>runtime.publishState(),/snapshot failure/)
        assert.deepStrictEqual(events,['snapshot'],'A failed snapshot delivered a later notification')
        queryThrows=false;observerThrows=true;events.length=0
        assert.throws(()=>runtime.publishState(),/observer failure/)
        assert.deepStrictEqual(events,['snapshot','features','surface','observer'])
      }
      ++cases
    } finally {viewer.pois=[];viewer.destroy()}
    assert(runtime.destroyed && runtime.frameClock.destroyed)
  }
  // A low-level runtime can supply either observer without manufacturing the
  // other observer's payload. A full observer receives one fresh snapshot.
  let notifications = 0, snapshots = 0
  const bare={options:{onStateChange(){++notifications}},state(){++snapshots;return {revision:snapshots}}}
  publish.call(bare);assert.strictEqual(notifications,1);assert.strictEqual(snapshots,0)
  delete bare.options.onStateChange
  bare.options.onState=state=>assert.strictEqual(state.revision,snapshots)
  publish.call(bare);assert.strictEqual(snapshots,1)
  bare.options={};publish.call(bare);assert.strictEqual(snapshots,1)
  console.log('State notifications: no unobserved snapshots, unchanged surfaces, loss, initialization, explicit snapshot order/identity, errors and teardown passed',JSON.stringify({cases}))
}
