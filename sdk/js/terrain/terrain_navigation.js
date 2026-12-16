'use strict'
const {captureDraws}=require('./capture_draws')
const {abortError}=require('../transport/hal_response')
const {RequestQueue}=require('../runtime/request_queue')

const INTERMEDIATE_TERRAIN_THRESHOLD=.006,CHECKPOINT_TOPO=16,MAX_BATCH=32

class TerrainWork {
  constructor() {this.handles=new Set();this.cancelled=false}
  check() {if (this.cancelled) throw abortError()}
  async wait(h) {
    this.handles.add(h);if (this.cancelled) h.cancel()
    try {return await h.promise} finally {this.handles.delete(h)}
  }
  cancel() {this.cancelled=true;for (const h of this.handles) h.cancel()}
}

class TerrainFetchPool {
  constructor(pl,src,url,work) {
    Object.assign(this,{pipeline:pl,source:src,recordUrl:url,work,inFlight:new Map(),arrived:[],waiters:[],error:null,cancelled:false})
    this.cancelHandle={cancel:()=>this.cancel()};work.handles.add(this.cancelHandle)
  }
  notify() {if (this.waiters.length) for (const fn of this.waiters.splice(0)) fn()}
  startRow(row,att=0) {
    if (this.cancelled||this.error) return false
    const h=this.pipeline.fetchTerrainRecord({...row,source:this.source,url:this.recordUrl(row)},row.priority)
    if (!h) return false
    const s={row,handle:h};this.inFlight.set(row.key,s)
    h.promise.then(r=>{
      if (this.inFlight.get(row.key)===s) this.inFlight.delete(row.key)
      if (this.cancelled){r.release();return}
      this.arrived.push(r);this.notify()
    },err=>{
      if (this.inFlight.get(row.key)===s) this.inFlight.delete(row.key)
      if (this.cancelled||err.name==='AbortError'){this.notify();return}
      if (att<2&&(err.status>=500||err.name==='TimeoutError')&&this.startRow(row,att+1)) return
      this.error=this.error||err;this.notify()
    })
    return true
  }
  pump(q) {
    while (!this.cancelled&&!this.error&&q.length&&this.arrived.length<MAX_BATCH) {
      const r=q.peek()
      if (this.inFlight.has(r.key)){q.remove(r);continue}
      if (!this.startRow(r)) break
      q.remove(r)
    }
  }
  async waitOne() {
    if (this.arrived.length||this.error||this.cancelled||!this.inFlight.size) return
    await new Promise(r=>{this.waiters.push(r)})
    if (!this.cancelled&&!this.error&&this.inFlight.size) await Promise.resolve()
  }
  takeArrived(n=MAX_BATCH) {return this.arrived.splice(0,n)}
  cancel() {
    if (this.cancelled) return
    this.cancelled=true;this.work.handles.delete(this.cancelHandle)
    for (const s of this.inFlight.values()) s.handle.cancel()
    this.inFlight.clear()
    for (const r of this.arrived) r.release()
    this.arrived.length=0;this.notify()
  }
}

function sameCamera(a,b) {
  return a.longitude===b.longitude&&a.latitude===b.latitude&&a.targetHeight===b.targetHeight&&
    a.yaw===b.yaw&&Math.abs(a.range-b.range)<=Number.EPSILON*Math.max(a.range,b.range)&&
    a.tilt===b.tilt&&a.model===b.model&&a.verticalFov===b.verticalFov&&a.width===b.width&&a.height===b.height
}
const identity=({kind,level,id})=>`${kind}/${level}/${id[0]}/${id[1]}/${id[2]}`
const rhash=(l,id)=>(Math.imul(l,0x9e3779b1)^Math.imul(id[0],0x85ebca77)^Math.imul(id[1],0xc2b2ae3d)^Math.imul(id[2],0x27d4eb2f))>>1

class KnownTerrainRecords {
  constructor() {this.buckets=new Map();this.ordered=new Set()}
  get size() {return this.ordered.size}
  values() {return this.ordered.values()}
  clear() {this.buckets.clear();this.ordered.clear()}
  find({level,id}) {
    const b=this.buckets.get(rhash(level,id));if (!b) return null
    for (let i=0;i<b.length;++i){const e=b[i],r=e.row,o=r.id;if (r.level===level&&o[0]===id[0]&&o[1]===id[1]&&o[2]===id[2]) return e}
    return null
  }
  track(row,ver,max) {
    const k=this.find(row);if (k){k.row=row;k.version=ver;return}
    if (this.size>=max) return
    const h=rhash(row.level,row.id),e={row,version:ver},b=this.buckets.get(h)
    if (b) b.push(e); else this.buckets.set(h,[e])
    this.ordered.add(e)
  }
  delete(row) {
    const e=this.find(row);if (!e) return
    const h=rhash(row.level,row.id),b=this.buckets.get(h)
    b.splice(b.indexOf(e),1);if (!b.length) this.buckets.delete(h);this.ordered.delete(e)
  }
}

class TerrainNavigation {
  constructor({pipeline,source,recordUrl,publish,onState=()=>{},maximumRequests=1024,maximumTracked=4096,rootFragments=16,prioritizeInitialPrecision=false}) {
    if (!pipeline||!source||typeof recordUrl!=='function'||typeof publish!=='function'||
        !Number.isInteger(maximumRequests)||maximumRequests<2||maximumRequests>8192||
        !Number.isInteger(maximumTracked)||maximumTracked<maximumRequests||maximumTracked>65536)
      throw Error('Invalid terrain navigation options')
    Object.assign(this,{pipeline,source,recordUrl,publish,onState,maximumRequests,maximumTracked,rootFragments,prioritizeInitialPrecision,
      version:0,requested:false,paused:false,closed:false,lost:false,runner:null,work:null,root:null,display:null,restore:false,
      recentViews:[],known:new KnownTerrainRecords(),phase:'idle',error:null,releaseSerial:0,waitingForCapture:false,
      metrics:{requests:0,exchanges:0,captures:0,checkpointsPublished:0,capacityStops:0,evictions:0}})
    this.unsubscribeCapture=pipeline.core.onCaptureRelease(()=>{
      ++this.releaseSerial;if (this.waitingForCapture){this.waitingForCapture=false;this.invalidate()}
    })
    this.unsubscribe=pipeline.onSurfaceChange(ev=>{
      if (ev==='lost'){this.recentViews.length=0;this.lost=this.restore=true;if (this.view) this.view.reuseDetailCut=false;if (this.work) this.work.cancel()}
      if (ev==='restored'){this.lost=false;this.invalidate()}
    })
  }
  state(phase,error=null) {this.phase=phase;this.error=error;this.onState({phase,error,version:this.version})}
  setView(camera,threshold,budget={},preparedLanding=false,reuseDetailCut=false,coveredPreview=false,rememberView=true,overviewCamera=null) {
    if (this.closed||!camera||!Number.isFinite(threshold)||threshold<=0) throw Error('Invalid terrain view')
    this.view={camera:{...camera},threshold,budget:{...budget},preparedLanding,reuseDetailCut,coveredPreview,rememberView,overviewCamera}
    ++this.version;this.invalidate()
  }
  findResidentView(cam,thr) {
    if (this.closed||this.lost||!this.root) return null
    const req=Math.fround(thr)
    return this.recentViews.find(e=>sameCamera(cam,e.camera)&&e.threshold<=req&&e.evictions===this.metrics.evictions)
  }
  invalidate() {
    if (this.closed||!this.view) return
    this.requested=true
    if (this.work&&this.phase!=='roots'&&this.phase!=='restoring') this.work.cancel()
    if (this.runner||this.paused||this.lost) return
    this.runner=Promise.resolve().then(()=>this.drive()).finally(()=>{
      this.runner=null;if (this.requested&&!this.closed&&!this.paused&&!this.lost) this.invalidate()
    })
  }
  async whenIdle() {while (this.runner) await this.runner;return this.phase}
  pause() {this.paused=true;if (this.work) this.work.cancel()}
  resume() {this.paused=false;this.invalidate()}
  async drive() {
    while (this.requested&&!this.closed&&!this.paused&&!this.lost) {
      this.requested=false
      const work=new TerrainWork(),v=this.view,ver=this.version
      this.work=work
      try {
        if (this.restore) {
          this.state('restoring')
          if (this.root) await this.publish(this.root,true,work,ver,null)
          if (this.display&&this.displayVersion===ver&&this.version===ver) await this.publish(this.display,false,work,ver,this.displayError)
          work.check();this.restore=false
        }
        if (!this.root){this.state('roots');await this.converge(v,ver,work,true)}
        if (this.requested||!this.root) continue
        this.state('refining')
        let ovOk=false
        if (v.overviewCamera) {
          const thr=Math.max(v.threshold,.002),b={...v.budget}
          if (this.nativeMeshBudget) b.meshBytes=Math.min(this.nativeMeshBudget,b.meshBytes||this.nativeMeshBudget)
          if (b.imageryAnchorSpan) b.imageryAnchorSpan*=thr/v.threshold*Math.tan(v.overviewCamera.verticalFov/2)/Math.tan(v.camera.verticalFov/2)
          try {ovOk=await this.converge({...v,camera:v.overviewCamera,threshold:thr,budget:b},ver,work,false,false,v.overviewCamera)===true}
          catch (err){work.check();if (err.name==='AbortError') throw err;this.metrics.overviewFailures=(this.metrics.overviewFailures||0)+1}
          work.check();if (!ovOk&&this.phase!=='refining') this.state('refining')
        }
        const prev=this.displayCamera,cam=v.camera
        const jump=!prev||Math.abs(cam.longitude-prev.longitude)>1||Math.abs(cam.latitude-prev.latitude)>1||
          Math.abs(cam.yaw-prev.yaw)>.5||Math.max(cam.range/prev.range,prev.range/cam.range)>2
        const ret=this.findResidentView(cam,v.threshold),resOnly=Boolean(ret)
        const direct=ovOk||v.preparedLanding||this.prioritizeInitialPrecision&&!prev||v.reuseDetailCut||this.display&&!jump||resOnly
        const coarse=v.coveredPreview?INTERMEDIATE_TERRAIN_THRESHOLD:.02
        const thrs=direct?[v.threshold]:new Set([Math.max(coarse,v.threshold),Math.max(INTERMEDIATE_TERRAIN_THRESHOLD,v.threshold),v.threshold])
        for (const thr of thrs) {
          work.check()
          const b={...v.budget},av=this.nativeMeshBudget
          if (av) b.meshBytes=Math.min(av,b.meshBytes||av)
          if (b.imageryAnchorSpan) b.imageryAnchorSpan*=thr/v.threshold
          const ok=await this.converge({...v,threshold:thr,budget:b},ver,work,false,resOnly)
          if (ok==='needs-input'){work.check();this.recentViews=this.recentViews.filter(e=>e!==ret);this.requested=true;break}
          if (ok==='projected'||!ok) break
          if (v.rememberView&&thr===v.threshold&&this.version===ver&&this.displayError<=Math.fround(thr)) {
            this.recentViews=this.recentViews.filter(e=>!sameCamera(cam,e.camera))
            this.recentViews.unshift({camera:cam,threshold:this.displayError,evictions:this.metrics.evictions})
            this.recentViews.length=Math.min(this.recentViews.length,2)
          }
        }
        if (!this.requested&&this.phase==='refining') this.state('settled')
      } catch (err){if (err.name!=='AbortError') this.state(err.retryable?'limited':'failed',err)}
      finally {if (this.work===work) this.work=null}
    }
  }
  takeBatch(q,lim) {
    const cap=lim||Math.min(MAX_BATCH,this.pipeline.terrainConcurrentRequests||this.pipeline.maximumConcurrentRequests||2),out=[]
    while (q.length&&out.length<cap){const r=q.peek();q.remove(r);out.push(r)}
    return out
  }
  inputJob(req,rows,defer=false) {
    return this.pipeline.exchangeCore(req,rows.map(r=>r.prefetched?r:({...r,source:this.source,url:this.recordUrl(r)})),rows.length?rows[0].priority||0:0,defer)
  }
  async exchange(work,req,rows=[],prep=null,onRetry=null) {
    work.check();++this.metrics.exchanges
    for (let a=0;;++a) {
      try {
        const j=prep||this.inputJob(req,rows);if (prep){prep.advance();prep=null}
        const r=await work.wait(j);this.latest=r.state;return r
      } catch (err) {
        work.check()
        if (a>=2||!(err.status>=500||err.name==='TimeoutError')) throw err
        if (onRetry) onRetry()
      }
    }
  }
  async discover(work,req,cur,root,ver) {
    const miss=new Map(),q=new RequestQueue(),roots=new Set();let ser=0,cap=false,bor=false
    const see=r=>{
      if (root&&r.kind!==1) return
      const k=r.kind===2&&this.known.find(r);if (k) k.version=ver
      if (r.status===2){cap=true;return}
      if (r.status!==0||r.failed) throw Error('Invalid terrain dependency '+identity(r))
      if (root&&r.ready) roots.add(identity(r))
      if (r.inputPresent) return
      const key=identity(r),e=miss.get(key)
      if (e){e.priority=Math.max(e.priority,r.priority);q.update(e)}
      else if (miss.size<this.maximumRequests){const it={...r,id:bor?r.id.slice():r.id,key,serial:++ser,queueIndex:-1};miss.set(key,it);q.add(it)}
    }
    while (cur.state.snapshotReady) {
      const rs=cur.requests;bor=typeof rs.visitBorrowedRows==='function'
      if (bor) rs.visitBorrowedRows(see); else for (const r of rs) see(r)
      if (cur.requestsFinished||miss.size===this.maximumRequests) break
      cur=await this.exchange(work,{...req,advance:false})
    }
    return {current:cur,queue:q,capacity:cap,rootsReady:roots.size*2===this.rootFragments}
  }
  async publishCut(work,req,ver,root,ovCam,view,opt) {
    const ser=this.releaseSerial,r=await this.exchange(work,{...req,advance:false,discover:false,capture:true}),cap=r.capture
    if (!cap&&r.captureLimited&&r.stats.captures>=3) {
      if (opt) return {status:'skipped'}
      if (this.display&&this.displayVersion!==ver){this.display.release();this.display=null;return {status:'retry'}}
      if (ser!==this.releaseSerial) return {status:'retry'}
      this.waitingForCapture=true;this.state('waiting-capture');return {status:'waiting'}
    }
    if (!cap) {
      if (opt) return {status:'skipped'}
      this.state('limited',Object.assign(Error('Complete terrain capture unavailable'),{code:'core_capacity',retryable:true}))
      return {status:'limited'}
    }
    try {
      work.check()
      const n=captureDraws(cap).length
      if (!n||root&&n!==this.rootFragments) throw Error('Incomplete terrain root coverage')
      this.preparedVersion=ver
      const err=root?null:r.state.feasibleThreshold,ok=await this.publish(cap,root,work,ver,err,ovCam)
      work.check()
      if (ok===false&&!root) return {status:opt?'skipped':'projected'}
      const held=cap.retain()
      if (root) this.root=held
      else {if (this.display) this.display.release();this.display=held;this.displayVersion=ver;this.displayCamera=view.camera;this.displayError=err}
      ++this.metrics.captures;if (opt) ++this.metrics.checkpointsPublished
      return {status:'published',revision:r.state.revision,error:err}
    } finally {cap.release()}
  }
  async converge(view,ver,work,root,resOnly=false,ovCam=null) {
    const req={threshold:view.threshold,requestBatches:4,advanceToSnapshot:!root,combineResidentCheckpoints:resOnly,
      budget:root?{...view.budget,topologyChanges:0}:view.budget}
    const pool=typeof this.pipeline.fetchTerrainRecord==='function'?new TerrainFetchPool(this.pipeline,this.source,this.recordUrl,work):null
    let stalled=false,capStall=false,topo=0,batches=0,lastRev=0,lastErr=null,lastCpMs=-1
    let cur=await this.exchange(work,{...req,camera:view.camera});topo+=cur.state.topologyChanges||0
    const now=()=>this.pipeline.tasks?.nowMs?.()??0
    const emitCp=async()=>{
      if (lastCpMs>=0&&now()-lastCpMs<350) return
      const cp=await this.publishCut(work,req,ver,false,ovCam,view,true)
      lastCpMs=now()
      if (cp.status==='published'){topo=0;lastRev=cp.revision;lastErr=cp.error}
    }
    const trackBatch=(rows,statuses)=>{
      let lim=false
      for (let i=0;i<rows.length;++i) {
        const st=statuses[i],row=rows[i]
        if (st===2) lim=true
        else if (st!==0) throw Error('Terrain codec rejected '+row.key+' with status '+st)
        else if (row.kind===2) this.known.track(row,ver,this.maximumTracked)
      }
      return lim
    }
    try {
      for (;;) {
        work.check()
        if (!cur.state.valid) throw Error('Invalid numeric navigation state')
        const found=await this.discover(work,req,cur,root,ver);cur=found.current
        if (resOnly&&(found.queue.length||found.capacity||cur.state.capacityPending)) return 'needs-input'
        let lim=found.capacity,sub=false
        if (pool) {
          pool.pump(found.queue);if (pool.error) throw pool.error
          if (!pool.arrived.length&&pool.inFlight.size) {
            const s=cur.state
            const local=!root&&s.workPending&&(s.topologyChanges||s.heightsBuilt||s.inputChanges)
            if (!local) {
              if (!root&&!resOnly&&s.snapshotReady&&batches>=1&&topo>0&&s.revision!==lastRev) await emitCp()
              await pool.waitOne();work.check();if (pool.error) throw pool.error;pool.pump(found.queue)
            }
          }
          if (pool.arrived.length&&!lim) {
            const batch=pool.takeArrived(MAX_BATCH)
            const pre=batch.map(it=>({...it.row,prefetched:true,status:it.missing?1:0,descendantTermination:!!it.descendantTermination,data:it.data}))
            try {
              const r=await this.exchange(work,req,pre)
              this.metrics.requests+=batch.length;sub=true;++batches;topo+=r.state.topologyChanges||0
              if (trackBatch(batch.map(it=>it.row),r.statuses)) lim=true
              cur=r
            } finally {for (const it of batch) it.release()}
          }
        } else {
          while (!lim) {
            const rows=this.takeBatch(found.queue);if (!rows.length) break
            const r=await this.exchange(work,{...req,discover:!found.queue.length},rows)
            this.metrics.requests+=rows.length;sub=true;++batches;topo+=r.state.topologyChanges||0
            if (trackBatch(rows,r.statuses)) lim=true
            cur=r
          }
        }
        const s=cur.state,pend=pool?(pool.inFlight.size>0||pool.arrived.length>0):false
        if (!root&&!resOnly&&!lim&&s.snapshotReady&&topo>=CHECKPOINT_TOPO&&s.revision!==lastRev&&(pend||found.queue.length>0||batches>0&&s.workPending))
          await emitCp()
        const blk=!sub&&!pend&&s.snapshotReady&&s.workPending&&s.capacityPending&&!s.topologyChanges&&!s.priorityUpdates&&
          !s.pendingPriorities&&!s.heightOperations&&!s.heightsBuilt&&!s.inputChanges&&!s.pendingHeights&&!s.pendingInputs
        const exh=blk&&capStall;capStall=blk
        if (lim||s.capacityPending&&s.pendingHeights&&!s.heightsBuilt||exh) {
          const ev=[]
          for (const it of this.known.values()) {
            if (it.version===ver||!it.row.level) continue
            ev.push({...it.row,node:true});it.version=ver;if (ev.length===32) break
          }
          if (ev.length) {
            capStall=false;cur=await this.exchange(work,{...req,evictions:ev});topo+=cur.state.topologyChanges||0
            cur.evicted.forEach((st,i)=>{if (!st){this.known.delete(ev[i]);++this.metrics.evictions}})
            continue
          }
          ++this.metrics.capacityStops
          this.state('limited',Object.assign(Error(exh?'Terrain selection blocked by storage capacity ('+s.nodeCount+' nodes)':'Terrain storage capacity reached'),
            {code:'core_capacity',retryable:true}))
          return false
        }
        const ok=root?found.rootsReady&&!s.pendingHeights&&!s.pendingInputs&&!pend:
          !s.workPending&&!pend&&(cur.requestBatch&&cur.requestBatch.converged||s.capacityPending)
        if (!sub&&s.snapshotReady&&ok) {
          if (!root&&s.revision===lastRev&&lastErr===s.feasibleThreshold&&this.display&&this.displayVersion===ver){this.displayCamera=view.camera;return true}
          const fin=await this.publishCut(work,req,ver,root,ovCam,view,false)
          if (fin.status==='retry') continue
          if (fin.status==='waiting'||fin.status==='limited') return false
          return fin.status==='projected'?'projected':true
        }
        const unch=!sub&&!pend&&s.snapshotReady&&!s.workPending&&!s.topologyChanges&&!s.inputChanges&&!s.heightsBuilt&&cur.requestBatch&&!cur.requestBatch.converged
        if (unch&&stalled){this.state('waiting');return false}
        stalled=Boolean(unch)
        if (!sub){cur=await this.exchange(work,req);topo+=cur.state.topologyChanges||0}
      }
    } finally {if (pool) pool.cancel()}
  }
  async destroy() {
    this.closed=true;this.requested=false;this.unsubscribe();this.unsubscribeCapture()
    if (this.work) this.work.cancel()
    await this.whenIdle()
    if (this.display) this.display.release()
    if (this.root) this.root.release()
    this.root=this.display=null;this.known.clear();this.recentViews.length=0
  }
}
module.exports={TerrainNavigation,TerrainWork,TerrainFetchPool,INTERMEDIATE_TERRAIN_THRESHOLD}
