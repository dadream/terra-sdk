'use strict'
const {abortError}=require('../../../sdk/js/transport/hal_response')
const {remapPositionSteps}=require('../../../sdk/js/terrain/quadrant_mesh')
const {MAXIMUM_HEIGHT_RECORD_BATCH}=require('../../../sdk/js/terrain/terrain_record')
const {shadedSurface}=require('./shaded_surface')
const {limit,capacity,exchangeRequest,geometryQuote,ownedGeometryPayload,sharedSelection,uvQuote}=require('./core_contract')
const {REQUEST_PAGE_ROWS,unpackRequestPages}=require('./request_pages')
const {DRAW_BYTES,DRAW_PAGE_ROWS,drawSlot,validDraw}=require('./draw_pages')

class TerrainCoreFacade {
  constructor({core,tasks,maximumLodStepMs=0,maximumControlJobs=32,maximumGeometryJobs=8192,maximumDraws=8192}) {
    if (!core||!tasks||typeof tasks.runBackground!=='function') throw Error('Invalid numeric core platform')
    if (!Number.isFinite(maximumLodStepMs)||maximumLodStepMs<0) throw Error('Invalid terrain step duration')
    Object.assign(this,{maximumLodStepMs,core,tasks,dimension:core.dimension,
      maximumControlJobs:limit(maximumControlJobs,256,'control queue capacity'),
      maximumGeometryJobs:limit(maximumGeometryJobs,65536,'geometry job capacity'),
      maximumDraws:limit(maximumDraws,131072,'capture draw capacity'),
      captureListeners:new Set(),jobs:new Map(),controls:[],activeControl:null,geometryJobs:0,
      captures:new Map(),leases:new WeakMap(),serial:0,latest:null,
      requestRevision:0,requestStarted:false,requestFinished:false,
      destroyed:false,closed:false,failure:null,lastCoreStats:core.stats(),nativeFailure:null,
      metrics:{exchanges:0,capturesCreated:0,geometryPrepared:0,peakJobs:0,peakCaptures:0}})
    this.drained=new Promise((a,b)=>{this.resolveDrained=a;this.rejectDrained=b})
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
  job(factory,{control=false,cleanup=null,abandon=null}={}) {
    this.check()
    if (control?this.controls.length+Number(!!this.activeControl)>=this.maximumControlJobs:this.geometryJobs>=this.maximumGeometryJobs)
      throw capacity('Numeric core job capacity is full')
    const e={id:this.nextSerial(),factory,cleanup,abandon,control,cancelled:false,task:null}
    const promise=new Promise((a,b)=>{e.resolve=a;e.reject=b})
    this.jobs.set(e.id,e);this.metrics.peakJobs=Math.max(this.metrics.peakJobs,this.jobs.size)
    if (control){this.controls.push(e);this.startControl()} else {++this.geometryJobs;this.start(e)}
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
    try {if (err&&v&&e.abandon) e.abandon(v);if (e.cleanup) e.cleanup(err,v)}
    catch (f){this.failure=f;err=err||f}
    e.factory=e.cleanup=e.abandon=e.task=null
    if (this.core&&this.core.failure){this.nativeFailure=this.core.failure;this.lastCoreStats=this.core.stats();err=this.nativeFailure}
    if (e.control){if (this.activeControl===e) this.activeControl=null} else --this.geometryJobs
    if (err) e.reject(err); else e.resolve(v)
    if (this.nativeFailure&&!this.destroyed) this.destroy().catch(()=>{})
    else this.startControl()
    this.finishDestroy()
  }
  exchange(req,tp=false) {
    const f=exchangeRequest(req,this.dimension),ms=f.budget.maximumMilliseconds
    if (this.maximumLodStepMs&&(ms===undefined||ms===0||Number.isFinite(ms)&&ms>this.maximumLodStepMs))
      f.budget.maximumMilliseconds=this.maximumLodStepMs
    const p={capture:null}
    return this.job(()=>this.exchangeSteps(f,p,tp),{control:true,cleanup:err=>{
      if (err&&p.capture) p.capture.release();p.capture=null
    }})
  }
  exchangeQuote(req) {this.check();exchangeRequest(req,this.dimension);return {workspaceBytes:0}}
  recordWorkspaceBytes(m) {limit(m,Number.MAX_SAFE_INTEGER,'record credit');return 0}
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
    const requests=tp?pages:unpackRequestPages(pages)
    const r={state:{...this.latest},camera:this.core.cameraSnapshot(),statuses,evicted,requests,
      requestBatch:batch,requestsFinished:this.requestFinished,capture,captureLimited,stats:{...this.lastCoreStats}}
    if (prod.capturePages) r.capturePages=prod.capturePages
    return r
  }
  *captureSteps(rev,prod,tp) {
    let pg=this.core.beginCut(rev),tx=false
    const h=pg.handle
    try {
      while (!pg.complete){pg=this.core.captureCut(h,32);if (pg.status!==0) return null;yield}
      const draws=[],slots=new Set();let first=0,b
      do {
        b=this.core.readDraws(h,first,DRAW_PAGE_ROWS,tp);first+=b.written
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
  onCaptureRelease(fn) {this.captureListeners.add(fn);return ()=>this.captureListeners.delete(fn)}
  makeLease(st) {
    if (this.destroyed||st.closed) throw Error('Captured terrain is unavailable')
    ++st.references
    const o={state:st,active:true},f=this
    const l=Object.freeze({id:st.id,revision:st.revision,draws:st.draws,
      retain(){return f.makeLease(f.leaseState(l))},
      release(){if (!o.active) return;o.active=false;if (!st.closed&&--st.references===0) f.closeCapture(st)}})
    this.leases.set(l,o);return l
  }
  leaseState(l) {
    if (this.nativeFailure) throw this.nativeFailure
    const o=this.leases.get(l)
    if (this.destroyed||!o||!o.active||o.state.closed) throw Error('Released or foreign capture lease')
    return o.state
  }
  closeCapture(st) {
    try {this.core.releaseCut(st.handle)} finally {st.closed=true;st.references=0;this.captures.delete(st.handle)}
    if (!this.destroyed) for (const fn of this.captureListeners) fn()
  }
  geometryQuote(layout,shading=null) {return geometryQuote(this.dimension,layout,false,shading)}
  *sampleSteps(st,slot,field) {
    const verts=(this.dimension+1)*(this.dimension+2)/2,c=field==='uv'?2:3,data=new Float32Array(verts*c)
    for (let i=0;i<verts;i+=256) {
      const n=Math.min(256,verts-i),pt=this.core.sampleSurface(st.handle,slot,i,n,field)[field]
      if (!pt||pt.length!==n*c) throw Error('Missing captured terrain '+field)
      data.set(pt,i*c);yield
    }
    return data
  }
  uvQuote() {return uvQuote(this.dimension)}
  sampleUV(l,slot) {return this.sample(l,slot,'uv')}
  queryHeight(l,lon,lat) {
    const st=this.leaseState(l)
    if (!Number.isFinite(lon)||!Number.isFinite(lat)) throw Error('Invalid terrain coordinate')
    const held=l.retain(),f=this
    try {
      return this.job(function*(){
        for (let i=0;;){
          const s=f.core.groundSample(st.handle,i,lon,lat)
          if (s.found) return {slot:s.slot,heightMeters:s.heightMeters}
          if (s.finished) return null
          i=s.next;yield
        }
      },{cleanup:()=>held.release()})
    } catch (err){held.release();throw err}
  }
  samplePositions(l,slot) {return this.sample(l,slot,'positions')}
  sample(l,slot,field) {
    const st=this.leaseState(l)
    if (!st.slots.has(slot)) throw Error('Capture does not contain the requested surface')
    const held=l.retain(),f=this
    try {return this.job(function*(){return {data:yield* f.sampleSteps(st,slot,field)}},{cleanup:()=>held.release()})}
    catch (err){held.release();throw err}
  }
  prepareGeometry(l,slot,layout,shading=null) {
    const st=this.leaseState(l);this.geometryQuote(layout,shading)
    if (!st.slots.has(slot)) throw Error('Capture does not contain the requested surface')
    const held=l.retain(),f=this
    try {
      return this.job(function*(){
        const p=shading?yield* shadedSurface(f.core,st.handle,slot,layout,shading):
          {data:yield* remapPositionSteps(layout,yield* f.sampleSteps(st,slot,'positions')),metric:null}
        ++f.metrics.geometryPrepared;return ownedGeometryPayload(p)
      },{cleanup:()=>held.release()})
    } catch (err){held.release();throw err}
  }
  sharedQuote(patterns) {
    const sel=sharedSelection(patterns,Number.MAX_SAFE_INTEGER),uv=(this.dimension+1)*(this.dimension+2)/2*8
    const idx=this.lastCoreStats.sharedBytes-8*uv
    const bytes=sel.reduce((s,p)=>s+(p===0xffffffff?idx:uv),0)
    return {bytes,workspaceBytes:bytes}
  }
  sharedBuffers(patterns,max) {
    const f=this,sel=sharedSelection(patterns,max)
    return this.job(function*(){
      const uv=(f.dimension+1)*(f.dimension+2)/2*8,idx=f.core.stats().sharedBytes-8*uv
      if (sel.reduce((s,p)=>s+(p===0xffffffff?idx:uv),0)>max) throw capacity('Shared numeric copies exceed their supplied credit')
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
  memoryBudget() {
    return {maximumBytes:this.lastCoreStats.wasmMaximumBytes,
      highWaterBytes:this.core&&this.core.memory?this.core.memory.buffer.byteLength:this.lastCoreStats.wasmMemoryBytes,
      released:this.core===null}
  }
  stats() {
    return {...this.metrics,jobs:this.jobs.size,geometryJobs:this.geometryJobs,captures:this.captures.size,
      queuedControls:this.controls.length,activeControl:!!this.activeControl,destroyed:this.destroyed,closed:this.closed,
      lastCoreStats:{...this.lastCoreStats}}
  }
}
module.exports={TerrainCoreFacade}
