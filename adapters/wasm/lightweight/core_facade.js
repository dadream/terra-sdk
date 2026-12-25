'use strict'
const {abortError}=require('../../../sdk/js/transport/hal_response')
const {remapPositionSteps}=require('../../../sdk/js/terrain/quadrant_mesh')
const {MAXIMUM_HEIGHT_RECORD_BATCH}=require('../../../sdk/js/terrain/terrain_record')
const {shadedSurface}=require('./shaded_surface')
const {CoreFacadeBase,limit,capacity,exchangeRequest,geometryQuote,ownedGeometryPayload,sharedSelection,uvQuote}=require('./core_contract')
const {REQUEST_PAGE_ROWS}=require('./request_pages')
const {DRAW_BYTES,DRAW_PAGE_ROWS,drawSlot,validDraw}=require('./draw_pages')

// A detached upload may go directly to a job on the same cut that already
// holds output credit. No buffer is parked between jobs or across cuts.
function geometryOutputs() {
  const waiting=new Set()
  return {waiting,release(fenced) {
    const b=this.data.buffer
    if (!b.byteLength) return
    let recipient,next
    if (fenced===true) for (const w of waiting) if (w.vertices*16===b.byteLength) {recipient=w;break}
    // A host that refuses detachment must never leave two live owners.
    try {next=b.transfer(recipient?b.byteLength:0)} catch {return}
    if (recipient&&!b.byteLength) {recipient.recycled=next;waiting.delete(recipient)}
  }}
}

class TerrainCoreExecutor extends CoreFacadeBase {
  constructor(options) {
    const {core,tasks,maximumLodStepMs=0}=options
    if (!core||!tasks||typeof tasks.runBackground!=='function') throw Error('Invalid numeric core platform')
    if (!Number.isFinite(maximumLodStepMs)||maximumLodStepMs<0) throw Error('Invalid terrain step duration')
    super(options)
    Object.assign(this,{maximumLodStepMs,core,dimension:core.dimension,
      controls:[],activeControl:null,latest:null,
      requestRevision:0,requestStarted:false,requestFinished:false,
      lastCoreStats:core.stats(),nativeFailure:null,
      metrics:{exchanges:0,capturesCreated:0,geometryPrepared:0,peakJobs:0,peakCaptures:0}})
  }
  nextSerial() {
    if (this.serial===Number.MAX_SAFE_INTEGER) throw Error('Core job identity exhausted')
    return ++this.serial
  }
  check() {
    if (this.nativeFailure) throw this.nativeFailure
    if (this.destroyed) throw Error('Core facade is destroyed')
    if (this.core&&this.core.failure) throw this.core.failure
  }
  job(factory,{control=false,cleanup=null,abandon=null,lease}={}) {
    this.check()
    if (control?this.controls.length+Number(!!this.activeControl)>=this.maximumControlJobs:this.geometryJobs>=this.maximumGeometryJobs)
      throw capacity('Numeric core job capacity is full')
    const e={id:this.nextSerial(),factory,cleanup,abandon,control,cancelled:false,task:null}
    const promise=this.trackJob(e,lease)
    if (control){this.controls.push(e);this.startControl()} else this.start(e)
    const id=e.id
    return {promise,cancel:()=>{
      const o=this.jobs.get(id)
      if (!o||o.cancelled) return
      o.cancelled=true
      if (o.task) o.task.cancel()
      else {const i=this.controls.indexOf(o);if (i>=0) this.controls.splice(i,1);this.finished(o,abortError())}
    }}
  }
  startControl() {
    if (this.activeControl||!this.controls.length||this.destroyed) return
    this.activeControl=this.controls.shift();this.start(this.activeControl)
  }
  start(e) {
    try {e.task=this.tasks.runBackground(e.factory(),e.control?'core-step':'core-geometry')} catch (err){this.finished(e,err);return}
    e.task.promise.then(v=>this.finished(e,null,v),err=>this.finished(e,err))
  }
  finished(e,err,v) {
    if (!this.jobs.delete(e.id)) return
    if (e.cancelled&&!err) err=abortError()
    try {
      try {if (err&&v&&e.abandon) e.abandon(v);if (e.cleanup) e.cleanup(err,v)}
      finally {if (e.held) this.releaseCapture(e.held)}
    } catch (f){this.failure=f;err=err||f}
    e.factory=e.cleanup=e.abandon=e.task=e.held=null
    if (this.core&&this.core.failure){this.nativeFailure=this.core.failure;this.lastCoreStats=this.core.stats();err=this.nativeFailure}
    if (e.control){if (this.activeControl===e) this.activeControl=null} else --this.geometryJobs
    if (err) e.reject(err); else e.resolve(v)
    if (this.nativeFailure&&!this.destroyed) this.destroy().catch(()=>{})
    else this.startControl()
    this.finishDestroy()
  }
  exchange(req,tp=false) {
    const f=exchangeRequest(req,this.dimension),ms=f.budget.maximumMilliseconds
    // Leave time for cold Wasm paths while selecting roots and the first
    // detail cut. Worker exchanges have no main-thread deadline.
    const limit=this.metrics.capturesCreated<2?Math.min(.5,this.maximumLodStepMs):this.maximumLodStepMs
    if (limit&&(ms===undefined||ms===0||Number.isFinite(ms)&&ms>limit)) f.budget.maximumMilliseconds=limit
    const p={capture:null}
    return this.job(()=>this.exchangeSteps(f,p,tp),{control:true,cleanup:err=>{
      if (err&&p.capture) p.capture.release();p.capture=null
    }})
  }
  advanceSelection(req) {
    const s=this.core.step(req.threshold,req.budget)
    this.latest=s;this.requestRevision=s.revision;this.requestStarted=this.requestFinished=false;return s
  }
  *exchangeSteps(req,prod,tp) {
    if (req.height) {
      const q={...req.height}
      let s=this.core.heightWork(q,req.records.slice(0,1))
      for (let i=1;i<req.records.length;++i){yield;s=this.core.heightWork(q,[req.records[i]])}
      for (let c=1;s&&s.state<3&&s.requests.length<MAXIMUM_HEIGHT_RECORD_BATCH&&c<512;++c){
        yield;q.action='step';s=this.core.heightWork(q,[])
      }
      this.lastCoreStats=this.core.stats()
      return {height:s,statuses:[],stats:{...this.lastCoreStats}}
    }
    const evicted=req.evictions.length?this.core.evict(req.evictions):[],statuses=[]
    if (evicted.length&&this.maximumLodStepMs) yield
    if (req.records.length) {
      const step=this.maximumLodStepMs?1:4
      let ok=false,res=true
      try {
        for (let i=0;i<req.records.length;i+=step) {
          if (i>0){res=false;yield;res=true}
          statuses.push(...this.core.submitRecords(req.records.slice(i,i+step)))
          ok=true
        }
        if (this.maximumLodStepMs&&req.advance!==false){res=false;yield;res=true}
      } finally {
        if (ok&&!res&&req.advance!==false&&!this.destroyed&&!this.core.failure) this.advanceSelection(req)
      }
    }
    if (req.camera) {
      this.core.setCamera(req.camera)
      // The first camera and LOD call both initialize Wasm code. Before
      // the first snapshot there is no previous revision to invalidate.
      if (this.maximumLodStepMs&&!this.latest&&!req.records.length&&req.advance!==false) yield
    }
    if (req.advance!==false) {
      const n=req.advanceToSnapshot&&req.discover&&!req.capture&&!req.records.length&&!req.evictions.length?8:1
      for (let i=0;i<n;++i) {
        const s=this.advanceSelection(req)
        if (!s.valid||!s.workPending||s.capacityPending) break
        if (s.snapshotReady&&(!req.combineResidentCheckpoints||s.pendingHeights||s.pendingInputs||!(s.topologyChanges||s.priorityUpdates))) break
        yield
      }
    }
    if (!this.latest) throw Error('The core has not produced a state')
    ++this.metrics.exchanges;yield
    const pages=[];let batch=null
    if (req.discover&&this.latest.snapshotReady&&!this.requestFinished) for (let i=0;i<req.requestBatches;++i) {
      const {requests:rows,...meta}=this.core.readRequests(this.requestRevision,!this.requestStarted,REQUEST_PAGE_ROWS,256,true)
      batch=meta;this.requestStarted=true;this.requestFinished=batch.finished
      if (rows.length) pages.push(rows)
      yield
      if (batch.finished) break
    }
    let capture=null,captureLimited=false
    if (req.capture&&this.latest.snapshotReady) {
      if (this.captures.size>=3||this.latest.patchCount*2>this.maximumDraws) captureLimited=true
      else capture=yield* this.captureSteps(this.latest.revision,prod,tp)
    }
    this.lastCoreStats=this.core.stats()
    const requests=tp?pages:this.core.unpackRequestPages(pages)
    const r={state:{...this.latest},camera:this.core.cameraSnapshot(),statuses,evicted,requests,
      requestBatch:batch,requestsFinished:this.requestFinished,capture,captureLimited,stats:{...this.lastCoreStats}}
    if (prod.capturePages) r.capturePages=prod.capturePages
    return r
  }
  *captureSteps(rev,prod,tp) {
    let pg=this.core.beginCut(rev),tx=false
    const h=pg.handle,rows=this.maximumLodStepMs&&!tp?DRAW_PAGE_ROWS/2:DRAW_PAGE_ROWS
    try {
      if (this.maximumLodStepMs) yield
      while (!pg.complete){pg=this.core.captureCut(h,32);if (pg.status!==0) return null;yield}
      const draws=[],slots=new Set();let first=0,b
      do {
        b=this.core.readDraws(h,first,rows,tp);first+=b.written
        if (tp) {
          if (first>this.maximumDraws) throw capacity('Complete capture metadata exceeds its capacity')
          const p=b.draws;if (p.length) draws.push(p)
          const v=new DataView(p.buffer,p.byteOffset,p.byteLength)
          for (let at=0;at<p.length;at+=DRAW_BYTES) if (validDraw(v,at)) slots.add(drawSlot(v,at))
        } else for (const d of b.draws) if (d.valid) {
          if (draws.length>=this.maximumDraws) throw capacity('Complete capture metadata exceeds its capacity')
          draws.push(d);slots.add(d.slot)
        }
        yield
      } while (!b.finished)
      const st={handle:h,id:this.nextSerial(),revision:rev,draws:tp?null:Object.freeze(draws),slots,references:0,closed:false}
      this.captures.set(h,st);++this.metrics.capturesCreated
      this.metrics.peakCaptures=Math.max(this.metrics.peakCaptures,this.captures.size)
      if (tp) prod.capturePages=draws
      prod.capture=this.makeLease(st);tx=true;return prod.capture
    } finally {if (!tx){this.core.releaseCut(h);this.captures.delete(h)}}
  }
  closeCapture(st) {
    try {this.core.releaseCut(st.handle)} finally {st.closed=true;st.references=0;this.captures.delete(st.handle)}
    if (!this.destroyed) for (const fn of this.captureListeners) fn()
  }
  geometryQuote(layout,shading=null) {return geometryQuote(this.dimension,layout,false,shading)}
  *sampleSteps(st,slot,field) {
    const verts=(this.dimension+1)*(this.dimension+2)/2,c=field==='uv'?2:3,data=new Float32Array(verts*c)
    for (let i=0;i<verts;i+=256) {
      this.core.copySamples(st.handle,slot,i,Math.min(256,verts-i),field,data)
      yield
    }
    return data
  }
  uvQuote() {return uvQuote(this.dimension)}
  sampleUV(l,slot) {return this.sample(l,slot,'uv')}
  queryHeight(l,lon,lat) {
    const st=this.leaseState(l)
    if (!Number.isFinite(lon)||!Number.isFinite(lat)) throw Error('Invalid terrain coordinate')
    const f=this
    return this.job(function*(){
      for (let i=0;;){
        const s=f.core.groundSample(st.handle,i,lon,lat)
        if (s.found) return {slot:s.slot,heightMeters:s.heightMeters}
        if (s.finished) return null
        i=s.next;yield
      }
    },{lease:l})
  }
  sample(l,slot,field) {
    const st=this.surfaceState(l,slot),f=this
    return this.job(function*(){return {data:yield* f.sampleSteps(st,slot,field)}},{lease:l})
  }
  prepareGeometry(l,slot,layout,shading=null) {
    const st=this.surfaceState(l,slot),f=this
    this.geometryQuote(layout,shading)
    const outputs=shading&&this.maximumLodStepMs&&typeof ArrayBuffer.prototype.transfer==='function'
      ?st.outputs||(st.outputs=geometryOutputs()):null
    return this.job(function*(){
      const p=shading?yield* shadedSurface(f.core,st.handle,slot,layout,shading,outputs?.waiting):
        {data:yield* remapPositionSteps(layout,yield* f.sampleSteps(st,slot,'positions')),metric:null}
      ++f.metrics.geometryPrepared;return ownedGeometryPayload(p,outputs?.release)
    },{lease:l,abandon:p=>p.release?.()})
  }
  sharedBuffers(patterns,max) {
    const f=this,sel=sharedSelection(patterns,max)
    return this.job(function*(){
      if (f.sharedBytes(sel,f.core.stats())>max) throw capacity('Shared numeric copies exceed their supplied credit')
      const out=[];for (const p of sel){out.push({pattern:p,data:f.core.sharedBuffer(p)});yield}
      return out
    },{control:true})
  }
  destroy() {
    if (!this.destroyed) {
      this.destroyed=true
      for (const e of [...this.jobs.values()]){e.cancelled=true;if (e.task) e.task.cancel();else this.finished(e,abortError())}
      this.controls.length=0;this.finishDestroy()
    }
    return this.drained
  }
  finishDestroy() {
    if (!this.destroyed||this.closed||this.jobs.size) return
    try {
      for (const st of this.captures.values()){try {this.closeCapture(st)} catch (err){if (!this.core.failure) throw err}}
      try {this.lastCoreStats=this.core.stats()} finally {
        try {this.core.destroy()} finally {
          if (this.core.failure){this.nativeFailure=this.core.failure;this.lastCoreStats=this.core.stats()}
          if (this.core.destroyed) this.core=null
        }
      }
    } catch (err){this.failure=this.failure||err}
    this.closed=true
    if (this.failure) this.rejectDrained(this.failure); else this.resolveDrained()
  }
  stats() {
    return {...this.metrics,jobs:this.jobs.size,geometryJobs:this.geometryJobs,captures:this.captures.size,
      queuedControls:this.controls.length,activeControl:!!this.activeControl,destroyed:this.destroyed,closed:this.closed,
      lastCoreStats:{...this.lastCoreStats}}
  }
}

// Only the host reserves pipeline input and memory budgets. The worker
// endpoint executes requests that have already received their credits.
class TerrainCoreFacade extends TerrainCoreExecutor {
  exchangeQuote(req) {this.check();exchangeRequest(req,this.dimension);return {workspaceBytes:0}}
  recordWorkspaceBytes(m) {limit(m,Number.MAX_SAFE_INTEGER,'record credit');return 0}
  sharedQuote(patterns) {
    const bytes=this.sharedBytes(sharedSelection(patterns,Number.MAX_SAFE_INTEGER))
    return {bytes,workspaceBytes:bytes}
  }
  memoryBudget() {
    return {maximumBytes:this.lastCoreStats.wasmMaximumBytes,
      highWaterBytes:this.core&&this.core.memory?this.core.memory.buffer.byteLength:this.lastCoreStats.wasmMemoryBytes,
      released:this.core===null}
  }
}
module.exports={TerrainCoreFacade,TerrainCoreExecutor}
