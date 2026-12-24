'use strict'
const {WORKER_PROTOCOL,MAXIMUM_BATCH,MAXIMUM_RECORD_BATCH,wireError,regularLayoutBudget,standardLayoutBytes}=require('./core_contract')
const {abortError}=require('../../../sdk/js/transport/hal_response')

class TerrainCoreWorkerEndpoint {
  constructor({facade,port,tasks}) {
    if (!facade||facade.tasks!==tasks||!port||typeof port.postMessage!=='function'||typeof port.subscribe!=='function')
      throw Error('Invalid numeric worker endpoint')
    Object.assign(this,{facade,port,tasks,jobs:new Map(),captures:new Map(),output:[],outputTask:null,
      regularLayouts:[],regularLayoutBytes:0,lastId:0,stopping:false,stopped:null,failure:null})
    this.unsubscribeCapture=facade.onCaptureRelease&&facade.onCaptureRelease(()=>{if (!this.stopping) this.post({type:'captureReleased'})})
    this.unsubscribe=port.subscribe(m=>{try {this.receive(m)} catch (e){this.fail(e)}})
    this.post({type:'ready',protocol:WORKER_PROTOCOL,dimension:facade.dimension,
      maximumControlJobs:facade.maximumControlJobs,maximumGeometryJobs:facade.maximumGeometryJobs,
      maximumDraws:facade.maximumDraws,maximumRecordBatch:MAXIMUM_RECORD_BATCH,stats:facade.stats()})
  }
  post(m,tx=[]) {this.port.postMessage(m,tx)}
  receive(m) {
    if (!m||typeof m.type!=='string') throw Error('Invalid numeric worker message')
    if (m.type==='stop'){this.stop();return}
    if (this.stopping) return
    if (m.type==='release'){const c=this.captures.get(m.capture);if (c){c.release();this.captures.delete(m.capture)};return}
    if (m.type==='cancel'){const e=this.jobs.get(m.id);if (e){e.cancelled=true;if (e.job) e.job.cancel();else this.discardResult(e)};return}
    if (m.type!=='batch'||!Array.isArray(m.operations)||!m.operations.length||m.operations.length>MAXIMUM_BATCH)
      throw Error('Invalid numeric worker batch')
    for (const op of m.operations) {
      if (this.jobs.size>=this.facade.maximumControlJobs+this.facade.maximumGeometryJobs) throw Error('Numeric worker output capacity exceeded')
      if (!op||!Number.isSafeInteger(op.id)||op.id<=this.lastId) throw Error('Invalid numeric worker operation identity')
      this.lastId=op.id
      const lay=op.method==='geometry'?this.resolveLayout(op):null
      const e={id:op.id,method:op.method,job:null,cancelled:false,value:null,error:null}
      this.jobs.set(e.id,e)
      try {
        if (op.method==='exchange') e.job=this.facade.exchange(op.request,true)
        else if (op.method==='shared') e.job=this.facade.sharedBuffers(op.patterns,op.maximumBytes)
        else if (op.method==='geometry'||op.method==='uv'||op.method==='ground') {
          const c=this.captures.get(op.capture);if (!c) throw Error('Released worker capture')
          e.job=op.method==='ground'?this.facade.queryHeight(c,op.longitude,op.latitude):
            op.method==='uv'?this.facade.sampleUV(c,op.slot):this.facade.prepareGeometry(c,op.slot,lay,op.shading)
        } else throw Error('Unknown numeric worker operation')
        e.job.promise.then(v=>this.complete(e,null,v),err=>this.complete(e,err))
      } catch (err){this.complete(e,err)}
    }
  }
  resolveLayout({layout:l,layoutPattern:p}) {
    if (p===undefined) return l
    if (this.facade.dimension!==64||!Number.isInteger(p)||p<0||p>7) throw Error('Invalid regular worker layout pattern')
    const ex=this.regularLayouts[p]
    if (!l){if (!ex) throw Error('Missing regular worker layout registration');return ex}
    const b=standardLayoutBytes(this.facade.dimension,p,l)
    if (ex||!b||this.regularLayoutBytes+b>regularLayoutBudget) throw Error('Invalid regular worker layout registration')
    this.regularLayoutBytes+=b;this.regularLayouts[p]=Object.freeze(l);return l
  }
  discardResult(e) {
    if (e.value&&e.value.capture){const id=e.value.capture.id,l=this.captures.get(id);if (l){l.release();this.captures.delete(id)}}
    e.value=null;e.error=abortError()
  }
  complete(e,err,v) {
    e.job=null;e.error=err;e.value=v
    if (err&&err.code==='core_fatal'){this.fail(err);return}
    if (v&&v.capture) {
      const l=v.capture;this.captures.set(l.id,l)
      const {capturePages,...meta}=v
      e.value={...meta,capture:{id:l.id,revision:l.revision,pages:capturePages}}
    }
    if (e.cancelled||this.stopping) this.discardResult(e)
    if (!this.stopping){this.output.push(e);this.flush()}
  }
  flush() {
    if (this.outputTask||!this.output.length||this.stopping) return
    const ep=this
    this.outputTask=this.tasks.runBackground((function*(){
      while (ep.output.length) {
        const es=ep.output.splice(0,MAXIMUM_BATCH),tx=[]
        const results=es.map(e=>{
          if (!e.error&&(e.method==='geometry'||e.method==='uv')){tx.push(e.value.data.buffer);if (e.value.metric) tx.push(e.value.metric.buffer)}
          if (!e.error&&e.method==='shared') for (const r of e.value) tx.push(r.data.buffer)
          if (!e.error&&e.method==='exchange') {
            if (e.value.requests) for (const p of e.value.requests) tx.push(p.buffer)
            if (e.value.capture) for (const p of e.value.capture.pages) tx.push(p.buffer)
          }
          return {id:e.id,value:e.value,error:e.error&&wireError(e.error)}
        })
        ep.post({type:'results',results},tx)
        for (const e of es){ep.jobs.delete(e.id);e.value=null}
        yield
      }
    })())
    this.outputTask.promise.then(()=>{this.outputTask=null;this.flush()},err=>{this.outputTask=null;if (!this.stopping) this.fail(err)})
  }
  fail(err) {
    if (!this.failure){this.failure=err;try {this.post({type:'failure',error:wireError(err)})} catch (_){}}
    this.stop()
  }
  stop() {
    if (this.stopped) return this.stopped
    this.stopping=true
    this.stopped=(async()=>{
      await this.facade.destroy()
      this.regularLayouts.length=0;this.regularLayoutBytes=0
      const stats={...this.facade.stats(),regularLayoutBytes:0}
      this.jobs.clear();this.captures.clear();this.output.length=0;this.facade=null
      await this.tasks.destroy()
      if (this.unsubscribeCapture) this.unsubscribeCapture()
      if (this.unsubscribe){this.unsubscribe();this.unsubscribe=null}
      this.post({type:'stopped',stats})
      if (typeof this.port.close==='function') this.port.close()
      return stats
    })()
    this.stopped.catch(err=>{this.failure=this.failure||err;try {this.post({type:'failure',error:wireError(err)})} catch (_){}})
    return this.stopped
  }
}
module.exports={TerrainCoreWorkerEndpoint}
