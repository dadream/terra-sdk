const assert=require('assert')
const {TaskRunner}=require('../../sdk/js/runtime/task_runner')
const {createBrowserTaskRunner}=require('../../adapters/browser/task_runner')
const {createMiniProgramTaskRunner}=require('../../adapters/miniprogram/task_runner')

async function verifyLoadingTurns() {
  const queue = []
  let time = 0
  const view = {
    performance:{now:() => time}, AbortController,
    scheduler:{postTask(callback) { queue.push(callback); return Promise.resolve() }},
    requestAnimationFrame:assert.fail, cancelAnimationFrame:assert.fail,
    setTimeout:assert.fail, clearTimeout:assert.fail
  }
  const runner = createBrowserTaskRunner({ownerDocument:{defaultView:view}},{frameWorkBudgetMs:12})
  const task = runner.runBackground((function* () {
    for (let i = 0; i < 6; ++i) { time += .5; yield }
    time += 3
  })(), 'bulk-load')
  queue.shift()()
  assert.equal(runner.stats().steps,2)
  while (queue.length) queue.shift()()
  await task.promise
  assert.equal(runner.stats().overruns,1, 'The shorter turn must preserve the atomic-step gate')
  assert.equal(runner.stats().lifetimeMaximumAtomicMs,3)
  await runner.destroy()
}

async function verifyBrowserFlightTurns() {
  let serial = 0, time = 8
  const timeline = {currentTime: time}, frames = new Map(), timers = new Map()
  const view = {
    performance: {now: () => time},
    requestAnimationFrame(callback) {const id = ++serial; frames.set(id, callback); return id},
    cancelAnimationFrame(id) {frames.delete(id)},
    setTimeout(callback, delay) {const id = ++serial; timers.set(id, {callback, delay}); return id},
    clearTimeout(id) {timers.delete(id)}
  }
  const runner = createBrowserTaskRunner({ownerDocument: {defaultView: view, timeline}},
    {frameWorkBudgetMs: 8, maximumSteps: 1})
  function drainReady() {
    let turn, count = 0
    while ((turn = [...timers].find(([, timer]) => timer.delay === 0))) {
      assert(++count < 20, 'The browser task queue did not drain')
      const [id, {callback}] = turn
      timers.delete(id)
      callback()
    }
  }
  function nextFrame() {
    timeline.currentTime += 16.7
    time = timeline.currentTime
    const callbacks = [...frames.values()]
    frames.clear()
    for (const callback of callbacks) callback(timeline.currentTime)
  }
  function* work() {
    for (let i = 0; i < 7; ++i) yield
  }

  runner.setInteractionActive(true, true)
  const flight = runner.runBackground(work())
  drainReady()
  assert.strictEqual(runner.stats().steps, 4, 'Flight callbacks exhausted a display interval')
  assert.strictEqual(frames.size, 1)
  nextFrame()
  drainReady()
  assert.strictEqual(runner.stats().pendingTasks, 0, 'A new display frame did not resume flight work')
  await flight.promise
  const preparation = runner.runBackground(work())
  drainReady()
  assert.strictEqual(runner.stats().pendingTasks, 1, 'A second flight batch inherited fresh credit')
  runner.setInteractionActive(false)
  drainReady()
  assert.strictEqual(runner.stats().pendingTasks, 0, 'Arrival preparation used the transit turn limit')
  await preparation.promise

  runner.setInteractionActive(true)
  const gesture = runner.runBackground(work())
  drainReady()
  assert.strictEqual(runner.stats().pendingTasks, 0, 'A native gesture inherited the flight turn limit')
  await gesture.promise

  nextFrame()
  runner.setInteractionActive(true)
  let gestureSteps = 0
  const measuredPreparation = runner.runBackground((function* () {
    for (let i = 0; i < 8; ++i) {
      ++gestureSteps
      time += .5
      yield
    }
  })())
  drainReady()
  assert.strictEqual(gestureSteps, 5, 'Gesture work exceeded the 2.5 ms slice')
  assert(runner.stats().maximumAtomicMs <= .51)
  nextFrame()
  drainReady()
  assert.strictEqual(runner.stats().pendingTasks, 0)
  await measuredPreparation.promise

  await runner.destroy()
  assert.strictEqual(frames.size + timers.size, 0)
}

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
  const other=new TaskRunner(platform),overrun=other.runBackground((function*(){clock+=4;yield 'surface-upload'})(),'pipeline')
  drain();await overrun.promise;assert.strictEqual(other.stats().overruns,1)
  assert.strictEqual(other.stats().maximumAtomicOperation,'surface-upload')
  const next = other.runBackground((function*(){ clock += 1 })(), 'decode')
  other.resetMetrics()
  const window = other.stats()
  assert.strictEqual(window.pendingTasks, 1)
  assert.strictEqual(window.steps + window.turns + window.overruns + window.maximumAtomicMs, 0)
  assert.strictEqual(window.maximumAtomicOperation, undefined)
  drain()
  await next.promise
  assert.strictEqual(other.stats().maximumAtomicMs, 1)
  assert.strictEqual(other.stats().maximumAtomicOperation, 'decode')
  assert.strictEqual(other.stats().lifetimeMaximumAtomicMs, 4)
  assert.strictEqual(other.stats().lifetimeMaximumAtomicOperation, 'surface-upload')
  other.resetMetrics()
  assert.strictEqual(other.stats().lifetimeMaximumAtomicMs, 4)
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
  await verifyBrowserFlightTurns()
  await verifyLoadingTurns()
  console.log('TaskRunner: bounded fair turns, stopped/backward clocks, reentrant destroy, yielding cleanup and atomic overrun telemetry passed')
}
main().catch(error=>{console.error(error);process.exitCode=1})
