'use strict'

// Portable owner of frame callbacks and cooperative CPU tasks. Native calls
// remain atomic; overruns are reported rather than described as preemption.
class TaskRunner {
  constructor(platform, options = {}) {
    for (const name of ['nowMs','scheduleFrame','cancelFrame','setTimer','clearTimer'])
      if (!platform || typeof platform[name] !== 'function') throw Error('Missing TaskRunner platform method: ' + name)
    this.platform = platform
    this.maximumSliceMs = options.maximumSliceMs === undefined ? 2.5 : options.maximumSliceMs
    this.maximumSteps = options.maximumSteps === undefined ? 128 : options.maximumSteps
    if (!(this.maximumSliceMs > 0) || !Number.isFinite(this.maximumSliceMs) ||
        !Number.isInteger(this.maximumSteps) || this.maximumSteps < 1) throw Error('Invalid background work budget')
    this.queueHead = null; this.queueTail = null
    this.tasks = new Set(); this.frames = new Map()
    this.timer = null; this.running = false; this.destroyed = false; this.lastTime = 0; this.serial = 0
    this.resumeWork = () => {this.timer=null;this.turn()}
    this.resetMetrics()
    this.drained = new Promise(resolve => {this.resolveDrained=resolve})
  }
  nowMs() {
    const value = this.platform.nowMs()
    if (!Number.isFinite(value)) throw Error('TaskRunner clock is not finite')
    this.lastTime = Math.max(this.lastTime,value)
    return this.lastTime
  }
  scheduleFrame(callback) {
    if (this.destroyed) throw Error('TaskRunner is destroyed')
    const id = ++this.serial
    const handle = this.platform.scheduleFrame(() => {
      if (!this.frames.delete(id) || this.destroyed) return
      callback(this.nowMs())
    })
    this.frames.set(id,handle)
    return id
  }
  cancelFrame(id) {
    if (!this.frames.has(id)) return
    this.platform.cancelFrame(this.frames.get(id)); this.frames.delete(id)
  }
  runBackground(iterator, operation = 'background') {
    if (this.destroyed) throw Error('TaskRunner is destroyed')
    if (!iterator || typeof iterator.next !== 'function' || typeof iterator[Symbol.iterator] !== 'function' ||
        iterator[Symbol.iterator]()!==iterator) throw Error('Background work requires a synchronous iterator')
    const task = {iterator,operation,cancelled:false,closing:false,finished:false,next:null}
    task.promise = new Promise((resolve,reject) => {task.resolve=resolve;task.reject=reject})
    this.tasks.add(task);this.enqueue(task);this.wake()
    return {promise:task.promise,cancel:() => {
      if (!task.finished) {task.cancelled=true;this.wake()}
    }}
  }
  enqueue(task) {
    if (this.queueTail) this.queueTail.next = task
    else this.queueHead = task
    this.queueTail = task
  }
  wake() {
    if (!this.running && this.queueHead && this.timer===null)
      // Pending work always drains, including task cancellation and destroy.
      this.timer=this.platform.setTimer(this.resumeWork,0,this.workPriority,false)
  }
  setInteractionActive(active) {
    this.workPriority = active ? 'background' : undefined
  }
  finish(task,error,value) {
    task.finished=true;this.tasks.delete(task)
    if (error) task.reject(error)
    else if (task.cancelled) {
      const cancelled=Error('Background task cancelled');cancelled.name='AbortError';task.reject(cancelled)
    } else task.resolve(value)
  }
  resetMetrics() {
    // Timing windows are independent of task ownership and display credit.
    // Keep the worst step across windows available to whole-session audits.
    const m = this.metrics
    this.metrics = {turns:0, steps:0, maximumAtomicMs:0, overruns:0,
      lifetimeMaximumAtomicMs:m?.lifetimeMaximumAtomicMs || 0,
      lifetimeMaximumAtomicOperation:m?.lifetimeMaximumAtomicOperation}
  }
  recordAtomic(elapsed, operation = 'background') {
    if (elapsed > this.metrics.maximumAtomicMs) {
      this.metrics.maximumAtomicMs=elapsed
      this.metrics.maximumAtomicOperation=operation
      if (elapsed > this.metrics.lifetimeMaximumAtomicMs) {
        this.metrics.lifetimeMaximumAtomicMs = elapsed
        this.metrics.lifetimeMaximumAtomicOperation = operation
      }
    }
    if(elapsed>this.maximumSliceMs)++this.metrics.overruns
    ++this.metrics.steps
  }
  turn(sliceMs = this.maximumSliceMs) {
    this.running=true;++this.metrics.turns
    const start=this.nowMs()
    let ended=start
    let steps=0
    try {
      do {
        const task=this.queueHead
        if (!task) break
        this.queueHead = task.next
        if (!this.queueHead) this.queueTail = null
        task.next = null
        const began=ended
        let operation=task.operation
        try {
          let next
          if(task.cancelled&&!task.closing){
            task.closing=true
            next=typeof task.iterator.return==='function'?task.iterator.return():{done:true}
          } else next=task.iterator.next()
          if(!next||typeof next.then==='function'||typeof next.done!=='boolean')
            throw Error('Background steps must return synchronous iterator results')
          if(next.done)this.finish(task,null,next.value)
          else {
            if (operation==='pipeline' && typeof next.value==='string') operation=next.value
            this.enqueue(task)
          }
        } catch(error) {this.finish(task,error)}
        // A shared boundary charges the intervening queue bookkeeping to
        // the next step and supplies the deadline check for this turn.
        ended=this.nowMs()
        this.recordAtomic(ended-began,operation)
        ++steps
      } while(this.queueHead&&steps<this.maximumSteps&&ended-start<sliceMs)
    } finally {
      this.running=false;this.wake()
      if(this.destroyed&&!this.tasks.size)this.resolveDrained()
    }
  }
  destroy() {
    if(!this.destroyed){
      this.destroyed=true
      for(const id of [...this.frames.keys()])this.cancelFrame(id)
      for(const task of this.tasks)task.cancelled=true
      this.wake()
      if(!this.tasks.size)this.resolveDrained()
    }
    return this.drained
  }
  stats() {return {...this.metrics,pendingTasks:this.tasks.size,pendingFrames:this.frames.size,destroyed:this.destroyed}}
}
module.exports={TaskRunner}
