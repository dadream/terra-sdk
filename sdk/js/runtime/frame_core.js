'use strict'
const {RequestQueue}=require('./request_queue')
const {abortError,normalizeResponse}=require('../transport/hal_response')
const {maximumEncodedRecordBytes,isMissingTerrainRecord,MAXIMUM_HEIGHT_RECORD_BATCH}=require('../terrain/terrain_record')

const MAXIMUM_RECORD_BATCH=32,MAXIMUM_NEGATIVE_ENTRIES=16384,NEG_BYTES=16
const cap=m=>Object.assign(Error(m),{code:'core_capacity',retryable:true})
const ready=(p,e)=>{e.state='ready';if (!e.deferAdvance) p.coreQueue.add(e)}
function noDesc(h,d) {
  if (h&&String(h['x-terra-no-descendants']||'').trim()==='1') return true
  try {
    const b=ArrayBuffer.isView(d)?new Uint8Array(d.buffer,d.byteOffset,d.byteLength):new Uint8Array(d)
    if (b.byteLength<=4096){const p=JSON.parse(String.fromCharCode(...b));if (p&&p.error&&p.error.descendants==='none') return true}
  } catch (_){}
  return false
}
const httpErr=s=>Object.assign(Error('Terrain record returned HTTP '+s),{code:'terrain_http',status:s})

const coreMethods={
  initializeCore({core=null,maximumCoreJobs=16,terrainConcurrentRequests,imageryConcurrentRequests}={}) {
    if (!Number.isInteger(maximumCoreJobs)||maximumCoreJobs<1||maximumCoreJobs>256) throw Error('Invalid core job capacity')
    if (core) for (const n of ['exchange','exchangeQuote','recordWorkspaceBytes','destroy','stats','memoryBudget'])
      if (typeof core[n]!=='function') throw Error('Invalid CoreFacade '+n)
    const tc=Number.isInteger(terrainConcurrentRequests)&&terrainConcurrentRequests>=1?Math.min(terrainConcurrentRequests,256):this.maximumConcurrentRequests
    const ic=Number.isInteger(imageryConcurrentRequests)&&imageryConcurrentRequests>=1?Math.min(imageryConcurrentRequests,256):this.maximumConcurrentRequests
    Object.assign(this,{core,maximumCoreJobs:Math.min(maximumCoreJobs,core&&core.maximumControlJobs||maximumCoreJobs),
      terrainConcurrentRequests:tc,imageryConcurrentRequests:ic,coreEntries:new Set(),coreQueue:new RequestQueue(),
      coreContinuationBytes:0,coreLogicalDemand:0,corePhysicalJobs:0,coreDrained:!core,coreStopFailure:null,
      terrainFetches:new Set(),terrainLeases:new WeakMap(),terrainPhysicalInFlight:0,terrainFetchBytes:0,terrainWindowBytes:0,terrainDrainWaiters:[],
      terrainNegative:new Map(),terrainNegativeCount:0,terrainNegativeHits:0,terrainHttp200:0,terrainHttp404:0})
    const mem=core?core.memoryBudget():{maximumBytes:0}
    if (!mem||!Number.isSafeInteger(mem.maximumBytes)||mem.maximumBytes<0||mem.released||
        mem.maximumBytes+this.decoderBaseBytes>=this.maximumCpuBytes)
      throw cap('Numeric memory arena exceeds the supplied CPU budget')
    this.coreArenaBytes=mem.maximumBytes
  },
  getNegativeTerrain(src,key) {
    const b=this.terrainNegative.get(src)
    if (!b||!b.has(key)) return null
    const v=b.get(key);b.delete(key);b.set(key,v);++this.terrainNegativeHits;return {noDescendants:v}
  },
  setNegativeTerrain(src,key,nd) {
    let b=this.terrainNegative.get(src)
    if (!b){b=new Map();this.terrainNegative.set(src,b)}
    if (b.has(key)) b.delete(key); else ++this.terrainNegativeCount
    b.set(key,Boolean(nd))
    while (this.terrainNegativeCount>MAXIMUM_NEGATIVE_ENTRIES) {
      const old=this.terrainNegative.entries().next().value
      if (!old){this.terrainNegativeCount=0;break}
      const [s,m]=old,k=m.keys().next().value
      if (k!==undefined){m.delete(k);--this.terrainNegativeCount}
      if (!m.size) this.terrainNegative.delete(s)
    }
  },
  clearNegativeTerrain(src=null) {
    if (src){const b=this.terrainNegative.get(src);if (b){this.terrainNegativeCount-=b.size;this.terrainNegative.delete(src)}}
    else {this.terrainNegative.clear();this.terrainNegativeCount=0}
  },
  fetchTerrainRecord(row,prio=0) {
    if (this.destroyed||!this.core) throw Error('Numeric pipeline is unavailable')
    if (!row||!Array.isArray(row.id)||row.id.length!==3) throw Error('Invalid terrain input identity')
    const owner=this.sources.get(row.source)
    if (!owner||!owner.active) throw Error('Unknown or released source')
    if (row.kind===2) {
      const neg=this.getNegativeTerrain(row.source,row.key)
      if (neg) return {immediate:true,cancel(){},promise:Promise.resolve({row,status:404,missing:true,descendantTermination:neg.noDescendants,cached:true,release(){}})}
    }
    const max=maximumEncodedRecordBytes(this.core.dimension,row.kind)
    const prep=this.prepareInput({...row,maxBytes:row.maxBytes===undefined?max:row.maxBytes,priority:prio})
    if (prep.options.maxBytes>max) throw Error('Terrain input exceeds the codec envelope')
    const hit=owner.entries.get(prep.key)
    if (hit&&hit.state==='ready') {
      const inp=this.requestInput(prep,true)
      return {immediate:true,cancel:()=>inp.handle.cancel(),promise:inp.handle.promise.then(l=>{
        if (l.status===200) return {row,status:200,data:l.data,missing:false,descendantTermination:false,headers:l.headers,cached:true,release:()=>l.release({cache:true})}
        if (row.kind===2&&l.status===404&&isMissingTerrainRecord(l.data)) {
          const nd=noDesc(l.headers,l.data);this.setNegativeTerrain(row.source,row.key,nd);l.release({cache:true})
          return {row,status:404,missing:true,descendantTermination:nd,headers:l.headers,cached:true,release(){}}
        }
        const s=l.status;l.release({cache:false});throw httpErr(s)
      })}
    }
    if (this.terrainPhysicalInFlight>=this.terrainConcurrentRequests) return null
    // A ready record can wait in the navigation batch while the next
    // records are downloaded. Reserve the continuation now so a full
    // worker batch cannot consume the space required to submit itself.
    const limit=prep.options.maxBytes,ws=Math.max(prep.workspaceBytes,limit+this.core.recordWorkspaceBytes(limit))
    if (!this.canReserveInputWorkspace(ws)) throw cap('Terrain record exceeds the input budget')
    this.terrainWindowBytes=Math.max(this.terrainWindowBytes,ws*this.terrainConcurrentRequests)
    while (this.inputBytes()+ws>this.inputCapacity()&&this.canEvictLruFor(ws)) this.forget(this.evictionCandidate())
    if (this.inputBytes()+ws>this.inputCapacity()) return null
    const it={source:row.source,owner,row,workspaceBytes:ws,task:null,cancelled:false,settled:false,resolve:null,reject:null}
    const promise=new Promise((a,b)=>{it.resolve=a;it.reject=b})
    this.terrainFetches.add(it);++this.terrainPhysicalInFlight;++owner.physical
    this.coreContinuationBytes+=ws;this.terrainFetchBytes+=ws;++this.metrics.started;this.observeBytes()
    const settle=(err,raw)=>{
      if (it.settled) return
      it.settled=true;it.task=null;this.terrainFetches.delete(it);--this.terrainPhysicalInFlight;--owner.physical
      this.coreContinuationBytes-=ws;this.terrainFetchBytes-=ws;++this.metrics.completed
      let r=raw
      if (!err){try {r=normalizeResponse(raw.status,raw.data,raw.headers,prep.options.maxBytes)} catch (f){err=f}}
      if (!err&&!it.cancelled&&!this.destroyed&&owner.active) {
        if (r.status===200){
          const {data,byteLength:n}=r,lease={copy:n?this.core.recordWorkspaceBytes(n):0}
          this.terrainLeases.set(data,lease)
          this.coreContinuationBytes+=n+lease.copy;this.terrainFetchBytes+=n+lease.copy
          ++this.terrainHttp200
          it.resolve({row,status:200,data,missing:false,descendantTermination:false,headers:r.headers,release:()=>{
            if (!this.terrainLeases.delete(data)) return
            this.coreContinuationBytes-=n+lease.copy;this.terrainFetchBytes-=n+lease.copy
            this.wake();this.finishDestroy()
          }})
        }
        else if (row.kind===2&&r.status===404&&isMissingTerrainRecord(r.data)) {
          ++this.terrainHttp404;const nd=noDesc(r.headers,r.data);this.setNegativeTerrain(row.source,row.key,nd)
          it.resolve({row,status:404,missing:true,descendantTermination:nd,headers:r.headers,release(){}})
        } else it.reject(httpErr(r.status))
      } else if (!it.cancelled) it.reject(err||abortError())
      if (!this.terrainPhysicalInFlight&&this.terrainDrainWaiters.length) for (const fn of this.terrainDrainWaiters.splice(0)) fn()
      this.wake();this.finishDestroy()
    }
    it.cancel=()=>{
      if (it.cancelled||it.settled) return
      it.cancelled=true;if (it.task&&typeof it.task.abort==='function'){try {it.task.abort()} catch (_){}}
      it.reject(abortError())
    }
    try {
      const t=owner.transport.fetch(prep.url,{...prep.options,priority:prio})
      if (!t||!t.promise||typeof t.promise.then!=='function') throw Error('TransportHAL did not return a physical promise')
      it.task=t;Promise.resolve(t.promise).then(v=>settle(null,v),e=>settle(e))
    } catch (e){settle(e)}
    return {immediate:false,promise,cancel:it.cancel}
  },
  exchangeCore(req,recs=[],prio=0,defer=false) {
    if (this.destroyed||!this.core) throw Error('Numeric pipeline is unavailable')
    if (!req||req.records&&req.records.length||!Array.isArray(recs)||
        recs.length>(req.height?MAXIMUM_HEIGHT_RECORD_BATCH:MAXIMUM_RECORD_BATCH)||!Number.isFinite(prio))
      throw Error('Invalid funded numeric exchange')
    let unf=0;for (const r of recs) if (!r||!r.prefetched) ++unf
    if (unf>this.terrainConcurrentRequests&&unf>this.maximumConcurrentRequests)
      throw cap('Split this record batch to fit request concurrency')
    if (this.coreEntries.size>=this.maximumCoreJobs) throw cap('Numeric input job capacity is full')
    this.requireDemand();this.core.exchangeQuote(req)
    if (req.advance===false&&recs.length) throw Error('New inputs require a numeric advance')
    const seen=new Set()
    const rows=recs.map(r=>{
      if (!r||!Array.isArray(r.id)||r.id.length!==3) throw Error('Invalid terrain input identity')
      const max=maximumEncodedRecordBytes(this.core.dimension,r.kind),id=(r.source?r.source.id:'0')+'/'+r.key
      if (seen.has(id)) throw Error('Duplicate terrain input in one batch')
      seen.add(id)
      if (r.prefetched) {
        if (r.data&&(!ArrayBuffer.isView(r.data)||r.data.byteLength>max)) throw Error('Terrain input exceeds the codec envelope')
        const b=r.data?r.data.byteLength:0
        return {source:r.source||null,prefetched:true,bytes:b,record:r.status===1||r.missing?
          {kind:r.kind,level:r.level,id:r.id.slice(),status:1,descendantTermination:!!r.descendantTermination}:
          {kind:r.kind,level:r.level,id:r.id.slice(),data:r.data}}
      }
      if (r.kind===2) {
        const neg=this.getNegativeTerrain(r.source,r.key)
        if (neg) return {source:r.source,prefetched:true,bytes:0,record:{kind:r.kind,level:r.level,id:r.id.slice(),status:1,descendantTermination:neg.noDescendants}}
      }
      const prep=this.prepareInput({...r,maxBytes:r.maxBytes===undefined?max:r.maxBytes})
      if (prep.options.maxBytes>max) throw Error('Terrain input exceeds the codec envelope')
      return {source:r.source,prepared:prep,record:{kind:r.kind,level:r.level,id:r.id.slice()}}
    })
    const cont=rows.reduce((s,r)=>s+(r.prefetched?(r.bytes?this.core.recordWorkspaceBytes(r.bytes):0):this.core.recordWorkspaceBytes(r.prepared.options.maxBytes)),0)
    const resv=rows.reduce((s,r)=>s+(r.prefetched?0:r.prepared.workspaceBytes),0)
    if (!Number.isSafeInteger(cont)||cont<0||!this.canReserveInputWorkspace(cont+resv))
      throw cap('Terrain inputs and their continuation exceed the input budget')
    const e={request:{...req,camera:req.camera&&{...req.camera},budget:{...req.budget}},rows,continuation:cont,charge:0,
      priority:prio,serial:this.nextSerial(),queueIndex:-1,state:'queued',inputs:[],pending:0,error:null,job:null,cancelled:false,deferAdvance:defer}
    const promise=new Promise((a,b)=>{e.resolve=a;e.reject=b})
    // Transfer each reserved copy once. The caller still owns the raw
    // response until release(), including cancellation before admission.
    for (const r of rows) if (r.prefetched&&r.bytes) {
      const lease=this.terrainLeases.get(r.record.data)
      if (lease) {e.charge+=lease.copy;this.terrainFetchBytes-=lease.copy;lease.copy=0}
    }
    this.coreEntries.add(e);this.coreQueue.add(e);++this.coreLogicalDemand;this.wake()
    return {promise,cancel:()=>this.cancelCoreEntry(e),advance:()=>{
      if (!e.deferAdvance) return;e.deferAdvance=false;if (e.state==='ready'){this.coreQueue.add(e);this.wake()}
    }}
  },
  coreCandidate() {
    const e=this.coreQueue.peek();if (!e) return null
    if (e.state==='ready') return {kind:'core-start',entry:e,bytes:0}
    let bytes=e.continuation-e.charge,reqs=0,miss=0
    for (const r of e.rows) {
      if (r.prefetched) continue
      const inp=r.prepared.owner.entries.get(r.prepared.key)
      if (!inp||inp.state==='queued'){bytes+=r.prepared.workspaceBytes;++reqs}
      if (!inp) ++miss
    }
    if (reqs&&this.physicalInFlight+reqs>this.maximumConcurrentRequests) return null
    return {kind:'core-admit',entry:e,bytes,needsEntry:miss>0&&this.entries.size+miss>this.maximumEntries}
  },
  advanceCore(act) {
    const e=act.entry;this.coreQueue.remove(e)
    if (act.kind==='core-start'){this.startCoreEntry(e);return}
    e.state='waitingInput';this.coreContinuationBytes+=e.continuation-e.charge;e.charge=e.continuation;this.observeBytes()
    try {
      for (const r of e.rows) {
        if (r.prefetched){e.inputs.push({prefetched:true,row:r});continue}
        const inp=this.requestInput(r.prepared,true),o={handle:inp.handle,input:inp.entry,lease:null,row:r}
        e.inputs.push(o);++e.pending
        inp.handle.promise.then(l=>{o.lease=l;this.coreInputReady(e)},err=>this.coreInputReady(e,err))
        if (inp.entry.state==='queued') this.start(inp.entry)
      }
      if (!e.pending) ready(this,e)
    } catch (err) {
      e.error=err;for (const o of e.inputs) if (o.handle) o.handle.cancel()
      if (!e.pending) this.finishCoreEntry(e,err)
    }
  },
  coreInputReady(e,err) {
    --e.pending
    if (err){e.error=e.error||err;for (const o of e.inputs) if (o.handle) o.handle.cancel()}
    if (!e.pending){if (e.error||e.cancelled||this.destroyed) this.finishCoreEntry(e,e.error||abortError());else ready(this,e)}
    this.wake();this.finishDestroy()
  },
  startCoreEntry(e) {
    try {
      const records=e.inputs.map(o=>{
        if (o.prefetched) return o.row.record
        const l=o.lease
        if (l.status===200) return {...o.row.record,data:l.data}
        if (o.row.record.kind===2&&l.status===404&&isMissingTerrainRecord(l.data)) {
          const nd=noDesc(l.headers,l.data);this.setNegativeTerrain(o.row.source,o.row.prepared.key,nd)
          return {...o.row.record,status:1,descendantTermination:nd}
        }
        if (e.request.height) return {...o.row.record,status:2}
        throw httpErr(l.status)
      })
      const req={...e.request,records},q=this.core.exchangeQuote(req)
      if (!q||!Number.isSafeInteger(q.workspaceBytes)||q.workspaceBytes<0||q.workspaceBytes>e.charge)
        throw Error('Numeric exchange exceeds its admitted continuation')
      this.coreContinuationBytes+=q.workspaceBytes-e.charge;e.charge=q.workspaceBytes
      e.job=this.core.exchange(req);e.state='physical';++this.corePhysicalJobs
      e.job.promise.then(v=>this.finishCoreEntry(e,null,v),err=>this.finishCoreEntry(e,err))
    } catch (err){this.finishCoreEntry(e,err)}
  },
  cancelCoreEntry(e) {
    if (e.cancelled||!this.coreEntries.has(e)) return
    e.cancelled=true
    if (e.job) e.job.cancel()
    else {for (const o of e.inputs) if (o.handle) o.handle.cancel();if (!e.pending) this.finishCoreEntry(e,abortError())}
  },
  finishCoreEntry(e,err,v) {
    if (!this.coreEntries.delete(e)) return
    if (e.state==='physical') --this.corePhysicalJobs
    if (e.cancelled&&!err) err=abortError()
    if (err&&v&&v.capture) v.capture.release()
    this.coreQueue.remove(e)
    for (let i=0;i<e.inputs.length;++i) {
      const o=e.inputs[i];if (o.prefetched) continue
      const l=o.lease
      if (l) {
        if (!err&&(e.request.height||v?.statuses?.[i]===0)&&
            (l.status===200||o.row.record.kind===2&&l.status===404&&isMissingTerrainRecord(l.data)))
          o.input.terrainReceipt=o.input.cacheable=true
        l.release({cache:!!o.input.terrainReceipt})
      }
      o.handle.cancel()
    }
    this.coreContinuationBytes-=e.charge;--this.coreLogicalDemand
    e.charge=0;e.inputs.length=e.rows.length=0;e.job=e.request=null;e.state='released'
    if (err) e.reject(err); else e.resolve(v)
    this.wake();this.finishDestroy()
  },
  releaseCoreSource(src) {
    for (const e of this.coreEntries) if (e.rows.some(r=>r.source===src)) this.cancelCoreEntry(e)
    for (const it of [...this.terrainFetches]) if (it.source===src) it.cancel()
    this.clearNegativeTerrain(src)
  },
  async destroyCore() {
    for (const e of this.coreEntries) this.cancelCoreEntry(e)
    for (const it of [...this.terrainFetches]) it.cancel()
    this.clearNegativeTerrain()
    if (this.terrainPhysicalInFlight) await new Promise(r=>{this.terrainDrainWaiters.push(r)})
    if (!this.core) return
    const fail=err=>{this.coreStopFailure=this.coreStopFailure||err;this.failure=this.failure||err}
    let stopped=false
    try {await this.core.destroy();stopped=true} catch (err){fail(err)}
    try {
      if (this.core.memoryBudget().released){this.coreArenaBytes=0;this.coreDrained=stopped||!!this.core.stats().closed}
      else fail(Error('Numeric arena has no release receipt'))
    } catch (err){fail(err)}
  },
  coreStats() {
    return {coreJobs:this.coreEntries.size,coreLogicalDemand:this.coreLogicalDemand,corePhysicalJobs:this.corePhysicalJobs,
      coreContinuationBytes:this.coreContinuationBytes,coreArenaBytes:this.coreArenaBytes,coreDrained:this.coreDrained,
      terrainPhysicalInFlight:this.terrainPhysicalInFlight,terrainConcurrentRequests:this.terrainConcurrentRequests,
      imageryConcurrentRequests:this.imageryConcurrentRequests,
      terrainCache:{bootstrap:this.terrainBootstrap,negativeEntries:this.terrainNegativeCount,negativeHits:this.terrainNegativeHits,
        negativeBytes:this.terrainNegativeCount*NEG_BYTES,workspaceBytes:this.terrainFetchBytes,
        http200:this.terrainHttp200,http404:this.terrainHttp404},
      core:this.core&&this.core.stats()}
  }
}
module.exports={coreMethods,MAXIMUM_RECORD_BATCH,MAXIMUM_NEGATIVE_ENTRIES}
