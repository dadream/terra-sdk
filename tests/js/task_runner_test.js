const assert=require('assert')
const {TaskRunner}=require('../../sdk/js/runtime/task_runner')
const {createBrowserTaskRunner}=require('../../adapters/browser/task_runner')
const {createMiniProgramTaskRunner}=require('../../adapters/miniprogram/task_runner')

async function main(){
  let clock=0,serial=0
  const callbacks=new Map(),frames=new Map()
  const platform={nowMs:()=>clock,setTimer(fn){const id=++serial;callbacks.set(id,fn);return id},
    clearTimer(id){callbacks.delete(id)},scheduleFrame(fn){const id=++serial;frames.set(id,fn);return id},
    cancelFrame(id){frames.delete(id)}}
  const tick=()=>{const [id,callback]=callbacks.entries().next().value;callbacks.delete(id);callback()}
  const drain=()=>{let turns=0;while(callbacks.size){assert(++turns<100,'Background work spun without drainage');tick()}}
  const runner=new TaskRunner(platform,{maximumSliceMs:2.5,maximumSteps:4})
  assert.throws(()=>runner.runBackground((async function*(){throw Error('Async work started')})()),/synchronous iterator/)
  const visits=[]
  function* work(name){for(let i=0;i<4;++i){visits.push(name);clock+=1;yield}return name}
  const a=runner.runBackground(work('a')),b=runner.runBackground(work('b'))
  assert.strictEqual(callbacks.size,1)
  tick();assert.deepStrictEqual(visits,['a','b','a']);assert.strictEqual(runner.stats().pendingTasks,2)
  drain();assert.deepStrictEqual(await Promise.all([a.promise,b.promise]),['a','b'])
  // A stopped clock cannot turn a cooperative queue into an unbounded call.
  const count=runner.metrics.steps
  const staticClock=runner.runBackground((function*(){for(let i=0;i<10;++i)yield;return 42})())
  tick();assert.strictEqual(runner.metrics.steps-count,4)
  drain();assert.strictEqual(await staticClock.promise,42)
  const monotonic=runner.nowMs();clock-=100;assert.strictEqual(runner.nowMs(),monotonic);clock=monotonic
  // Cancellation waits through yielding finally blocks. A reentrant destroy
  // never calls return() while the same generator is executing.
  let held=0,cleanupTurns=0,drained=false
  const task=runner.runBackground((function*(){
    ++held
    try {runner.destroy().then(()=>{drained=true});yield}
    finally {for(let i=0;i<6;++i){++cleanupTurns;yield}--held}
  })())
  const cancelled=assert.rejects(task.promise,error=>error.name==='AbortError')
  runner.scheduleFrame(()=>{throw Error('Destroyed runner invoked a frame')})
  tick();await Promise.resolve();assert.strictEqual(held,1);assert(!drained);assert.strictEqual(frames.size,0)
  drain();await cancelled;await runner.destroy()
  assert.strictEqual(held,0);assert.strictEqual(cleanupTurns,6);assert(drained)
  assert.strictEqual(callbacks.size,0);assert.strictEqual(runner.stats().pendingTasks,0)
  assert.throws(()=>runner.scheduleFrame(()=>{}),/destroyed/)
  // An atomic overrun is observable; scheduling never claims to preempt it.
  const other=new TaskRunner(platform),overrun=other.runBackground((function*(){clock+=4;yield})())
  drain();await overrun.promise;assert.strictEqual(other.stats().overruns,1)
  await other.destroy()
  // Browser bindings must retain each native method's owning realm/receiver.
  const performanceClock={now(){assert.strictEqual(this,performanceClock);return 17}}
  const view={performance:performanceClock,
    requestAnimationFrame(callback){assert.strictEqual(this,view);return platform.scheduleFrame(callback)},
    cancelAnimationFrame(handle){assert.strictEqual(this,view);platform.cancelFrame(handle)},
    setTimeout(callback){assert.strictEqual(this,view);return platform.setTimer(callback)},
    clearTimeout(handle){assert.strictEqual(this,view);platform.clearTimer(handle)}}
  const browser=createBrowserTaskRunner({ownerDocument:{defaultView:view}},{maximumSteps:2})
  const browserWork=browser.runBackground((function*(){yield;return 9})())
  browser.scheduleFrame(()=>{throw Error('Browser frame survived destroy')})
  drain();assert.strictEqual(await browserWork.promise,9);assert.strictEqual(browser.nowMs(),17)
  await browser.destroy();assert.strictEqual(frames.size,0);assert.strictEqual(callbacks.size,0)
  assert.throws(()=>createBrowserTaskRunner({}),/owning window/)
  // The mini-program adapter runs the same generator without a Worker/DOM.
  const canvas={requestAnimationFrame(callback){assert.strictEqual(this,canvas);return platform.scheduleFrame(callback)},
    cancelAnimationFrame(handle){assert.strictEqual(this,canvas);platform.cancelFrame(handle)}}
  const host={getPerformance(){assert.strictEqual(this,host);return performanceClock}}
  const mini=createMiniProgramTaskRunner(canvas,host,{maximumSteps:2})
  mini.scheduleFrame(()=>{throw Error('Mini-program frame survived destroy')})
  const miniWork=mini.runBackground((function*(){yield;yield;return 11})())
  assert.strictEqual(await miniWork.promise,11);assert.strictEqual(mini.nowMs(),17)
  await mini.destroy();assert.strictEqual(frames.size,0);assert.strictEqual(mini.stats().pendingTasks,0)
  assert.throws(()=>createMiniProgramTaskRunner({}),/canvas frame clock/)
  console.log('TaskRunner: bounded fair turns, stopped/backward clocks, reentrant destroy, yielding cleanup and atomic overrun telemetry passed')
}
main().catch(error=>{console.error(error);process.exitCode=1})
