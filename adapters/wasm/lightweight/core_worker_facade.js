'use strict'
const {abortError}=require('../../../sdk/js/transport/hal_response')
const {metricBytes}=require('../../../sdk/js/terrain/imagery_error')
const {WORKER_PROTOCOL,MAXIMUM_BATCH,MAXIMUM_RECORD_BATCH,limit,capacity,exchangeRequest,geometryQuote,ownedGeometryPayload,
  sharedSelection,uvQuote,fromWireError,regularLayoutBudget,standardLayoutBytes,positionFields,shadedFields}=require('./core_contract')
const {unpackRequestPages}=require('./request_pages')
const {DRAW_BYTES,DRAW_PAGE_ROWS,drawSlot,readDrawRow}=require('./draw_pages')
const {PackedCaptureDraws}=require('./packed_capture_draws')

class TerrainCoreWorkerFacade {
  constructor({worker,tasks,maximumControlJobs=32,maximumGeometryJobs=8192,maximumDraws=8192,stopTimeoutMs=30000,onFailure=null,regularLayouts=false,packedCaptures=false}) {
    if (!worker||typeof worker.postMessage!=='function'||typeof worker.terminate!=='function'||!tasks||typeof tasks.runBackground!=='function')
      throw Error('Invalid numeric worker platform')
    Object.assign(this,{worker,tasks,onFailure,
      maximumControlJobs:limit(maximumControlJobs,256,'control queue capacity'),
      maximumGeometryJobs:limit(maximumGeometryJobs,65536,'geometry job capacity'),
      maximumDraws:limit(maximumDraws,131072,'capture draw capacity'),
      stopTimeoutMs:limit(stopTimeoutMs,300000,'worker stop deadline'),
      captureListeners:new Set(),jobs:new Map(),queue:[],captures:new Map(),leases:new WeakMap(),
      serial:0,controlJobs:0,geometryJobs:0,pump:null,regularLayouts:regularLayouts?new WeakMap():null,
      registeredPatterns:0,packedCaptures,protocol:WORKER_PROTOCOL,maximumRecordBatch:MAXIMUM_RECORD_BATCH,
      initialized:false,destroyed:false,closed:false,failure:null,remoteStopped:false,stopReceipt:null,
      termination:null,terminationStarted:false,terminated:false,terminationReturned:false,terminationObservable:false,
      stopTimer:null,lastCoreStats:null,remoteStats:null,
      metrics:{sentBatches:0,receivedBatches:0,peakBatch:0,peakJobs:0,geometryPrepared:0,layoutCloneBytes:0,
        layoutPacketCopyBytes:0,layoutRegistrationBytes:0,layoutReferences:0,packedCaptureRows:0,
        decodedCaptureRows:0,packedCaptureBytes:0,peakPackedCaptureBytes:0}})
    this.ready=new Promise((a,b)=>{this.resolveReady=a;this.rejectReady=b})
    this.drained=new Promise((a,b)=>{this.resolveDrained=a;this.rejectDrained=b})
    this.ready.catch(()=>{});this.drained.catch(()=>{})
    const msg=v=>{try {this.receive(v)} catch (e){this.fail(e)}}
    const err=v=>this.fail(v instanceof Error?v:v.error||Error(v.message||'Numeric worker failed'))
    if (typeof worker.addEventListener==='function') {
      const ev=v=>msg(v.data)
      worker.addEventListener('message',ev);worker.addEventListener('error',err);worker.addEventListener('messageerror',err)
      this.unsubscribe=()=>{worker.removeEventListener('message',ev);worker.removeEventListener('error',err);worker.removeEventListener('messageerror',err)}
    } else if (typeof worker.on==='function'&&typeof worker.removeListener==='function') {
      const ex=c=>this.exited(c)
      worker.on('message',msg);worker.on('error',err);worker.on('messageerror',err);worker.on('exit',ex)
      this.unsubscribe=()=>{worker.removeListener('message',msg);worker.removeListener('error',err);worker.removeListener('messageerror',err);worker.removeListener('exit',ex)}
    } else throw Error('Worker has no supported event interface')
  }
  available() {
    if (this.failure) throw this.failure
    if (this.destroyed) throw Error('Core facade is destroyed')
    if (!this.initialized) throw Error('Numeric worker is not ready')
  }
  send(m,tx=[]) {try {this.worker.postMessage(m,tx);return true} catch (e){this.fail(e);return false}}
  job(method,packet,{held=null,layout=null,shading=null,pattern=undefined}={}) {
    this.available()
    const ctrl=method==='exchange'||method==='shared'
    if (ctrl?this.controlJobs>=this.maximumControlJobs:this.geometryJobs>=this.maximumGeometryJobs)
      throw capacity('Numeric worker job capacity is full')
    if (this.serial===Number.MAX_SAFE_INTEGER) throw Error('Numeric worker identity exhausted')
    const e={id:++this.serial,method,packet,held,layout,shading,pattern,control:ctrl,state:'queued',task:null,cancelled:false,wireCapture:null}
    const promise=new Promise((a,b)=>{e.resolve=a;e.reject=b})
    this.jobs.set(e.id,e);this.queue.push(e)
    if (ctrl) ++this.controlJobs; else ++this.geometryJobs
    this.metrics.peakJobs=Math.max(this.metrics.peakJobs,this.jobs.size)
    try {this.flush()} catch (err){this.fail(err)}
    const id=e.id
    return {promise,cancel:()=>{const o=this.jobs.get(id);if (o) this.cancel(o)}}
  }
  cancel(e) {
    if (e.cancelled) return;e.cancelled=true
    if (e.state==='queued'){this.queue.splice(this.queue.indexOf(e),1);this.finish(e,abortError())}
    else if (e.state==='local') e.task.cancel()
    else if (e.state==='remote'&&!this.destroyed) this.send({type:'cancel',id:e.id})
  }
  flush() {
    if (this.pump||!this.queue.length||this.destroyed) return
    const f=this,prep=[]
    this.pump=this.tasks.runBackground((function*(){
      try {
        while (f.queue.length&&!f.destroyed) {
          while (prep.length<MAXIMUM_BATCH&&f.queue.length&&!f.destroyed) {
            const e=f.queue.shift();e.state='preparing'
            const op={id:e.id,method:e.method,...e.packet},tx=[]
            prep.push({entry:e,operation:op,transfers:tx})
            if (e.method==='exchange') {
              const out=[]
              for (let i=0;i<op.request.records.length;++i) {
                const r=op.request.records[i]
                if (!r.data) out.push(r)
                else {const d=new Uint8Array(r.data.byteLength);d.set(r.data);tx.push(d.buffer);out.push({...r,data:d})}
                if ((i&7)===7&&i+1<op.request.records.length) yield
              }
              op.request={...op.request,records:out}
            }
            yield
          }
          const ops=[],tx=[],lays=new Map()
          for (const r of prep) {
            if (r.entry.cancelled||f.destroyed) f.finish(r.entry,abortError())
            else {
              const {entry:e,operation:op}=r
              if (e.method==='geometry'){f.writeLayout(e,op,lays,tx);op.shading=e.shading}
              e.state='remote';e.packet=null;ops.push(op);tx.push(...r.transfers)
            }
          }
          prep.length=0
          if (ops.length) {
            ++f.metrics.sentBatches;f.metrics.peakBatch=Math.max(f.metrics.peakBatch,ops.length)
            if (!f.send({type:'batch',operations:ops},tx)) break
          }
          yield
        }
      } finally {for (const r of prep) f.finish(r.entry,abortError())}
    })(),'worker-dispatch')
    this.pump.promise.then(()=>{this.pump=null;this.flush();this.finishDestroy()},err=>{this.pump=null;this.fail(err);this.finishDestroy()})
  }
  writeLayout(e,op,lays,tx) {
    const {layout:l,shading:sh,pattern:p}=e
    if (this.regularLayouts&&Number.isInteger(p)&&p>=0&&p<=7) {
      if (this.regularLayouts.get(l)===p){op.layoutPattern=p;++this.metrics.layoutReferences;return}
      const b=sh&&!(this.registeredPatterns&(1<<p))&&standardLayoutBytes(this.dimension,p,l)
      if (b) {
        const reg={}
        for (const k of shadedFields){const s=l[k],c=new s.constructor(s);reg[k]=c;tx.push(c.buffer)}
        op.layoutPattern=p;op.layout=reg;this.regularLayouts.set(l,p);this.registeredPatterns|=1<<p
        this.metrics.layoutRegistrationBytes+=b;return
      }
    }
    let pk=lays.get(l);if (!pk){pk={};lays.set(l,pk)}
    for (const k of sh?shadedFields:positionFields) {
      if (pk[k]) continue
      const v=l[k]
      if (v.buffer instanceof ArrayBuffer&&v.byteOffset===0&&v.byteLength===v.buffer.byteLength){pk[k]=v;this.metrics.layoutCloneBytes+=v.byteLength}
      else {pk[k]=new v.constructor(v);tx.push(pk[k].buffer);this.metrics.layoutPacketCopyBytes+=v.byteLength}
    }
    op.layout=pk
  }
  exchangeQuote(req) {
    this.available()
    const f=exchangeRequest(req,this.dimension)
    return {workspaceBytes:f.records.reduce((s,r)=>s+(r.data?r.data.byteLength*2:0),0)}
  }
  recordWorkspaceBytes(m) {limit(m,Math.floor(Number.MAX_SAFE_INTEGER/2),'record credit');return m*2}
  exchange(req) {this.available();return this.job('exchange',{request:exchangeRequest(req,this.dimension)})}
  geometryQuote(l,sh=null) {
    this.available()
    const q=geometryQuote(this.dimension,l,true,sh)
    for (const k of sh?shadedFields:positionFields) q.workspaceBytes+=l[k].byteLength
    return q
  }
  uvQuote() {this.available();return uvQuote(this.dimension,true)}
  queryHeight(l,lon,lat) {
    const st=this.leaseState(l),held=l.retain()
    try {return this.job('ground',{capture:st.id,longitude:lon,latitude:lat},{held})} catch (e){held.release();throw e}
  }
  sampleUV(l,slot) {
    const st=this.leaseState(l);if (!st.slots.has(slot)) throw Error('Capture does not contain the requested surface')
    const held=l.retain();try {return this.job('uv',{capture:st.id,slot},{held})} catch (e){held.release();throw e}
  }
  prepareGeometry(l,slot,layout,shading=null,pattern=undefined) {
    const st=this.leaseState(l);this.geometryQuote(layout,shading)
    if (!st.slots.has(slot)) throw Error('Capture does not contain the requested surface')
    const held=l.retain();try {return this.job('geometry',{capture:st.id,slot},{held,layout,shading,pattern})} catch (e){held.release();throw e}
  }
  sharedQuote(ps) {
    this.available();const sel=sharedSelection(ps,Number.MAX_SAFE_INTEGER),uv=(this.dimension+1)*(this.dimension+2)/2*8
    const idx=this.lastCoreStats.sharedBytes-8*uv,b=sel.reduce((s,p)=>s+(p===0xffffffff?idx:uv),0)
    return {bytes:b,workspaceBytes:b*2}
  }
  sharedBuffers(ps,max) {
    const sel=sharedSelection(ps,max),q=this.sharedQuote(sel)
    if (q.workspaceBytes>max) throw capacity('Shared numeric copies exceed their supplied credit')
    return this.job('shared',{patterns:sel,maximumBytes:q.bytes})
  }
  receive(m) {
    if (!m||typeof m.type!=='string') throw Error('Invalid numeric worker reply')
    if (m.type==='captureReleased'){if (!this.destroyed) for (const fn of this.captureListeners) fn();return}
    if (m.type==='ready') {
      if (this.initialized||m.protocol!==WORKER_PROTOCOL) throw Error('Unsupported numeric worker protocol')
      this.dimension=limit(m.dimension,256,'terrain dimension')
      this.maximumControlJobs=Math.min(this.maximumControlJobs,limit(m.maximumControlJobs,256,'remote control capacity'))
      this.maximumGeometryJobs=Math.min(this.maximumGeometryJobs,limit(m.maximumGeometryJobs,65536,'remote geometry capacity'))
      this.maximumDraws=Math.min(this.maximumDraws,limit(m.maximumDraws,131072,'remote draw capacity'))
      this.remoteStats=m.stats;this.lastCoreStats=m.stats.lastCoreStats;this.initialized=true
      if (!this.destroyed) this.resolveReady(this)
      return
    }
    if (m.type==='failure'){this.fail(fromWireError(m.error),false);return}
    if (m.type==='stopped'){this.remoteStats=m.stats;this.lastCoreStats=m.stats.lastCoreStats;this.receipt('drain');this.terminate();return}
    if (this.remoteStopped) return
    if (m.type!=='results'||!Array.isArray(m.results)||!m.results.length||m.results.length>MAXIMUM_BATCH)
      throw Error('Invalid numeric worker result batch')
    ++this.metrics.receivedBatches
    for (const r of m.results) {
      const e=this.jobs.get(r.id);if (!e||e.state!=='remote') throw Error('Unowned numeric worker result')
      if (e.method==='exchange'&&r.value&&r.value.capture) e.wireCapture=r.value.capture.id
      if (r.error||e.cancelled){this.finish(e,r.error?fromWireError(r.error):abortError());continue}
      if (e.method==='exchange'&&r.value.requests) r.value.requests=unpackRequestPages(r.value.requests)
      if (e.method==='uv') {
        if (!r.value||!(r.value.data instanceof Float32Array)||r.value.data.length!==(this.dimension+1)*(this.dimension+2))
          throw Error('Invalid sampled UV transfer')
        this.finish(e,null,r.value)
      } else if (e.method==='geometry') {
        const T=e.shading?Uint8Array:Float32Array,b=e.layout.uv.length/2*(e.shading?16:12),o=r.value
        if (!o||!(o.data instanceof T)||o.data.byteLength!==b||(e.shading?!(o.metric instanceof Float64Array)||o.metric.byteLength!==metricBytes:o.metric!==null))
          throw Error('Invalid prepared geometry transfer')
        ++this.metrics.geometryPrepared;this.finish(e,null,ownedGeometryPayload(o))
      } else if (e.method==='exchange'&&r.value.capture) this.local(e,this.captureResult(e,r.value))
      else this.finish(e,null,r.value)
    }
  }
  local(e,it) {
    e.state='local';e.task=this.tasks.runBackground(it,'worker-reply')
    e.task.promise.then(v=>this.finish(e,null,v),err=>this.finish(e,err))
  }
  *captureResult(e,v) {
    const c=v.capture
    if (!c||!Number.isSafeInteger(c.id)||c.id<=0||this.captures.has(c.id)||!Array.isArray(c.pages)||
        c.pages.length>Math.ceil(this.maximumDraws/DRAW_PAGE_ROWS)||this.captures.size>=3)
      throw Error('Invalid worker capture metadata')
    const draws=[],slots=new Set(),dt=this.packedCaptures?new PackedCaptureDraws(c.pages.length,this.maximumDraws,this.metrics):null
    let prev,n=0
    for (let i=0;i<c.pages.length;++i) {
      const p=c.pages[i]
      if (!(p instanceof Uint8Array)||!(p.buffer instanceof ArrayBuffer)||p.buffer.resizable||p.byteOffset||
          p.byteLength!==p.buffer.byteLength||!p.length||p.length%DRAW_BYTES||p.length>DRAW_BYTES*DRAW_PAGE_ROWS||n+p.length/DRAW_BYTES>this.maximumDraws)
        throw Error('Invalid worker draw page')
      const dv=new DataView(p.buffer);if (dt) dt.addPage(i,dv)
      for (let at=0;at<p.length;at+=DRAW_BYTES) {
        const slot=drawSlot(dv,at);if (slot!==n++) throw Error('Invalid worker capture slot sequence')
        const fl=dv.getUint32(at+24,true)
        if (fl&1){slots.add(slot);if (dt) dt.addRow(i,at,Boolean(fl&2),Boolean(fl&4));else {prev=readDrawRow(dv,at,prev);draws.push(prev)}}
        if (n%32===0) yield
      }
      c.pages[i]=null
    }
    if (e.cancelled||this.destroyed||this.remoteStopped) throw abortError()
    const st={id:c.id,revision:c.revision,draws:Object.freeze(draws),drawTable:dt,slots,references:0,closed:false}
    if (dt) dt.retain()
    this.captures.set(st.id,st);e.wireCapture=null
    return {...v,capture:this.makeLease(st)}
  }
  onCaptureRelease(fn) {this.captureListeners.add(fn);return ()=>this.captureListeners.delete(fn)}
  makeLease(st) {
    if (this.destroyed||st.closed) throw Error('Captured terrain is unavailable')
    ++st.references
    const o={state:st,active:true},f=this
    const l=Object.freeze({id:st.id,revision:st.revision,drawTable:st.drawTable,
      get draws(){return st.drawTable?st.drawTable.materialize():st.draws},
      retain(){return f.makeLease(f.leaseState(l))},
      release(){
        if (!o.active) return;o.active=false
        if (!st.closed&&--st.references===0){st.closed=true;f.captures.delete(st.id);if (st.drawTable) st.drawTable.release();if (!f.remoteStopped) f.send({type:'release',capture:st.id})}
      }})
    this.leases.set(l,o);return l
  }
  leaseState(l) {
    const o=this.leases.get(l)
    if (this.destroyed||!o||!o.active||o.state.closed) throw Error('Released or foreign capture lease')
    return o.state
  }
  finish(e,err,v) {
    if (!this.jobs.delete(e.id)) return
    if (e.cancelled&&!err) err=abortError()
    if (err&&v&&v.capture) v.capture.release()
    if (e.wireCapture&&!this.remoteStopped) this.send({type:'release',capture:e.wireCapture})
    if (e.held) e.held.release()
    if (e.method==='exchange'&&v) this.lastCoreStats=v.stats
    e.packet=e.task=e.layout=e.held=e.wireCapture=null
    if (e.control) --this.controlJobs; else --this.geometryJobs
    if (err) e.reject(err); else e.resolve(v)
    this.finishDestroy()
  }
  fail(err,force=true) {
    if (!this.failure){this.failure=err;if (this.onFailure){try {this.onFailure(err)} catch (_){}}}
    this.destroy();if (force) this.terminate()
  }
  destroy() {
    if (!this.destroyed) {
      this.destroyed=true;this.rejectReady(abortError())
      for (const e of [...this.jobs.values()]) this.cancel(e)
      this.stopTimer=this.tasks.platform.setTimer(()=>{this.stopTimer=null;this.fail(Error('Numeric worker stop receipt timed out'))},this.stopTimeoutMs)
      this.send({type:'stop'})
    }
    this.finishDestroy();return this.drained
  }
  receipt(kind) {
    if (this.remoteStopped) return
    if (!this.destroyed){this.failure=this.failure||Error('Numeric worker stopped unexpectedly');this.destroy()}
    this.remoteStopped=true;this.stopReceipt=kind
    if (this.terminationReturned&&!this.terminationObservable) this.terminated=true
    if (this.stopTimer!==null){this.tasks.platform.clearTimer(this.stopTimer);this.stopTimer=null}
    for (const st of this.captures.values()){st.closed=true;st.references=0;if (st.drawTable) st.drawTable.release()}
    this.captures.clear()
    for (const e of [...this.jobs.values()]) if (e.state==='remote') this.finish(e,this.failure||abortError())
    this.finishDestroy()
  }
  exited(code) {
    if (!this.destroyed) this.failure=Error('Numeric worker exited before shutdown: '+code)
    this.terminated=this.terminationObservable=true;this.receipt('exit');this.finishDestroy()
  }
  terminate() {
    if (this.terminationStarted||this.terminated) return
    this.terminationStarted=true
    try {
      const r=this.worker.terminate();this.terminationReturned=true
      if (r&&typeof r.then==='function') {
        this.termination=r;this.terminationObservable=true
        r.then(()=>{this.receipt('termination');this.terminated=true;this.finishDestroy()},e=>this.unproven(e))
      } else if (this.remoteStopped){this.terminated=true;this.finishDestroy()}
      else this.unproven(Error('Worker termination has no observable completion receipt'))
    } catch (e){this.unproven(e)}
  }
  unproven(e) {
    if (this.stopTimer!==null){this.tasks.platform.clearTimer(this.stopTimer);this.stopTimer=null}
    this.failure=this.failure||e
    this.rejectDrained(Object.assign(Error(e.message),{code:'worker_stop_unproven'}))
  }
  finishDestroy() {
    if (!this.destroyed||this.closed||!this.remoteStopped||!this.terminated||this.jobs.size||this.pump) return
    this.closed=true
    if (this.unsubscribe){this.unsubscribe();this.unsubscribe=null}
    if (this.failure&&this.failure.code!=='core_fatal') this.rejectDrained(this.failure); else this.resolveDrained()
  }
  memoryBudget() {
    if (!this.initialized) throw Error('Numeric worker is not ready')
    const lr=this.regularLayouts&&this.dimension===64?regularLayoutBudget:0
    const cr=this.packedCaptures?3*this.maximumDraws*(DRAW_BYTES+Uint32Array.BYTES_PER_ELEMENT):0
    return {maximumBytes:this.lastCoreStats.wasmMaximumBytes+lr+cr,
      highWaterBytes:this.lastCoreStats.wasmMemoryBytes+this.metrics.layoutRegistrationBytes+this.metrics.peakPackedCaptureBytes,
      released:this.remoteStopped}
  }
  stats() {
    return {...this.metrics,jobs:this.jobs.size,geometryJobs:this.geometryJobs,captures:this.captures.size,
      controlJobs:this.controlJobs,destroyed:this.destroyed,closed:this.closed,remoteStopped:this.remoteStopped,
      stopReceipt:this.stopReceipt,terminated:this.terminated,terminationObservable:this.terminationObservable,
      quarantinedJobs:this.failure&&!this.remoteStopped?this.jobs.size:0,
      lastCoreStats:this.lastCoreStats&&{...this.lastCoreStats},remoteStats:this.remoteStats}
  }
}
module.exports={TerrainCoreWorkerFacade}
