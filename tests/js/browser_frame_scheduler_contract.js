const assert=require('assert')
const {TerraGlobeRuntime}=require('../reference/adapters/wasm/terra_globe_runtime')

module.exports=async(entry,FakeRuntime)=>{
  const frames=new Map(),tasks=new Map(),calls=[],cancelled=[]
  let serial=-1,now=10
  const view={
    requestAnimationFrame(callback){assert.strictEqual(this,view);const id=++serial;frames.set(id,callback);return id},
    cancelAnimationFrame(id){assert.strictEqual(this,view);cancelled.push(id);frames.delete(id)}
  }
  // Standard DOM canvas: no Mini Program frame methods and no app patch.
  const canvas={ownerDocument:{defaultView:view}}
  const properties=Object.getOwnPropertyDescriptors(canvas)
  const viewer=await entry.TerraViewer.create({mode:'planar',canvas,
    createRuntime:async options=>{
      const runtime=new TerraGlobeRuntime(Object.assign({},options,{
        setTask(callback){const id=++serial;tasks.set(id,callback);return id},
        clearTask:id=>tasks.delete(id)
      }))
      const clock=runtime.frameClock
      clock.now=()=>now
      clock.options.render=()=>{calls.push('render');return true}
      clock.options.notify=()=>{}
      try {
        assert.strictEqual(clock.snapshot().displayClock,'browser-animation-frame')
        clock.request('input',()=>{calls.push('input');clock.invalidate()})
        assert.strictEqual(frames.size,1,'Browser entry used the timer fallback for a standard HTML canvas')
        const [first,stale]=[...frames][0]
        clock.enqueueWork('resource',()=>calls.push('resource'))
        const [task,deliver]=[...tasks][0];tasks.delete(task);deliver()
        assert.deepStrictEqual(calls,['resource'],'Resource progress required a browser display callback')
        clock.setPaused(true)
        assert(cancelled.includes(first),'Pause cancelled a native frame with another handle API')
        stale(11)
        assert.deepStrictEqual(calls,['resource'],'A cancelled native callback entered a paused SDK')
        clock.setPaused(false)
        const [second,frame]=[...frames][0];frames.delete(second);now=25;frame(24)
        assert.deepStrictEqual(calls,['resource','input','render'])
        assert.strictEqual(frames.size,0,'One input started an unbounded browser frame loop')
        clock.invalidate()
        const [last,detached]=[...frames][0]
        runtime.destroy();detached(40)
        assert(cancelled.includes(last),'Destroy retained a native browser frame')
        assert.strictEqual(frames.size,0)
        assert.strictEqual(tasks.size,0)
        assert.strictEqual(runtime.resourceLedger.bytes,0)
      } finally {runtime.destroy()}
      return new FakeRuntime()
    }})
  viewer.destroy()
  assert.deepStrictEqual(Object.getOwnPropertyDescriptors(canvas),properties,'Browser entry mutated its canvas')
  const {createFrameScheduler}=require('../reference/adapters/browser/frame_scheduler')
  for(const canvas of [{},{ownerDocument:{}},{ownerDocument:{defaultView:{}}},
    {ownerDocument:{defaultView:{requestAnimationFrame(){}}}}])
    assert.throws(()=>createFrameScheduler(canvas),/owning animation-frame window/)
  for(const createFrameScheduler of [null,()=>null,()=>({requestFrame(){}}),()=>({cancelFrame(){}})])
    assert.throws(()=>new TerraGlobeRuntime({canvas,createFrameScheduler}),/Frame scheduler/)
  const customFrames=new Map(),custom={requestFrame(callback){customFrames.set(0,callback);return 0},
    cancelFrame(handle){assert.strictEqual(handle,0);customFrames.delete(handle)}}
  const customRuntime=new TerraGlobeRuntime({canvas:{},createFrameScheduler:()=>custom})
  try {
    customRuntime.frameClock.invalidate()
    assert.strictEqual(customFrames.size,1,'Explicit platform frame ownership was overwritten')
    assert.strictEqual(customRuntime.frameClock.snapshot().displayClock,'custom')
  } finally {customRuntime.destroy()}
  assert.strictEqual(customFrames.size,0)
  console.log('Browser frame ownership: standard canvas, owner window, independent resources, pause/cancellation and zero teardown passed')
}
