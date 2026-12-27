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
    Object.assign(this,{pipeline:pl,source:src,recordUrl:url,work,inFlight:new Map(),arrived:[],delivered:new Set(),waiters:[],error:null,cancelled:false})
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
      this.arrived.push(r);this.delivered.add(row.key)
      // A capture or core exchange can take several network round trips.
      // Keep filling free transport slots from this view's last request
      // queue, but never buffer more than one numeric batch.
      try {if (this.queue) this.pump(this.queue)} catch (e) {this.error=e}
      this.notify()
    },err=>{
      if (this.inFlight.get(row.key)===s) this.inFlight.delete(row.key)
      if (this.cancelled||err.name==='AbortError'){this.notify();return}
      if (att<2&&(err.status>=500||err.name==='TimeoutError')&&this.startRow(row,att+1)) return
      this.error=this.error||err;this.notify()
    })
    return true
  }
  pump(q) {
    // A queued key may sit behind a full transport window while its
    // earlier GET moves from arrived to the core. Only a fresh numeric
    // snapshot may request the same record again.
    if (this.queue!==q) {
      this.delivered.clear()
      for (const r of this.arrived) this.delivered.add(r.row.key)
      this.queue=q
    }
    while (!this.cancelled&&!this.error&&q.length&&this.arrived.length+this.inFlight.size<MAX_BATCH) {
      const r=q.peek()
      if (this.inFlight.has(r.key)||this.delivered.has(r.key)){q.remove(r);continue}
      if (!this.startRow(r)) break
      q.remove(r)
    }
  }
  async waitOne() {
    // A new pose can wait on a physical cancellation or an intermediate
    // upload. Stepping an idle core cannot release either kind of credit.
    while (this.queue?.length&&!this.inFlight.size&&!this.arrived.length&&!this.cancelled&&!this.error) {
      this.pump(this.queue)
      if (this.inFlight.size||!this.queue.length) break
      const off=this.pipeline.onInputCapacity?.(()=>this.notify())
      if (!off) return
      try {await new Promise(r=>this.waiters.push(r))} finally {off()}
    }
    if (!this.queue||this.arrived.length||this.error||this.cancelled||!this.inFlight.size) return
    await new Promise(r=>{this.waiters.push(r)})
    if (!this.cancelled&&!this.error&&this.inFlight.size) await Promise.resolve()
  }
  changeView() {this.queue=null;this.notify()}
  takeArrived(n=MAX_BATCH) {return this.arrived.splice(0,n)}
  cancel() {
    if (this.cancelled) return
    this.cancelled=true;this.queue=null;this.work.handles.delete(this.cancelHandle)
    for (const s of this.inFlight.values()) s.handle.cancel()
    this.inFlight.clear();this.delivered.clear()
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
    const k=this.find(row);if (k){k.version=ver;return}
    // Observing a missing DETAIL reserves a native node even if the GET is
    // cancelled. Keep only its identity. Worker request pages reuse row.id.
    if (row.inputPresent||row.status||this.size>=max) return
    const h=rhash(row.level,row.id),e={row:{level:row.level,id:row.id.slice()},version:ver},b=this.buckets.get(h)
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
  constructor({pipeline,source,recordUrl,publish,onState=()=>{},maximumRequests=1024,maximumTracked=8192,rootFragments=16,prioritizeInitialPrecision=false,horizonBaseRing=false,maxHorizonFragments=0}) {
    if (!pipeline||!source||typeof recordUrl!=='function'||typeof publish!=='function'||
        !Number.isInteger(maximumRequests)||maximumRequests<2||maximumRequests>8192||
        !Number.isInteger(maximumTracked)||maximumTracked<maximumRequests||maximumTracked>65536)
      throw Error('Invalid terrain navigation options')
    Object.assign(this,{pipeline,source,recordUrl,publish,onState,maximumRequests,maximumTracked,rootFragments,prioritizeInitialPrecision,
      horizonBaseRing:Boolean(horizonBaseRing),maxHorizonFragments:maxHorizonFragments||0,
      version:0,requested:false,paused:false,closed:false,lost:false,runner:null,work:null,root:null,display:null,restore:false,
      _ac:false,_ap:null,_tu:false,_ct:false,
      recentViews:[],known:new KnownTerrainRecords(),phase:'idle',error:null,releaseSerial:0,waitingForCapture:false,
      metrics:{requests:0,exchanges:0,captures:0,checkpointsPublished:0,capacityStops:0,evictions:0,restarts:0}})
    this.unsubscribeCapture=pipeline.core.onCaptureRelease(()=>{
      ++this.releaseSerial;if (this.waitingForCapture){this.waitingForCapture=false;this.invalidate()}
    })
    this.unsubscribe=pipeline.onSurfaceChange(ev=>{
      if (ev==='lost'){this.recentViews.length=0;this.lost=this.restore=true;if (this.view) this.view.reuseDetailCut=false;if (this.work) this.work.cancel()}
      if (ev==='restored'){this.lost=false;this.invalidate()}
    })
  }
  state(phase,error=null) {this.phase=phase;this.error=error;this.onState({phase,error,version:this.version})}
  setView(camera,threshold,budget={}, {reuseDetailCut=false,coveredPreview=false,rememberView=true}={}) {
    if (this.closed||!camera||!Number.isFinite(threshold)||threshold<=0) throw Error('Invalid terrain view')
    const {continuous,...b}=budget||{}
    if (b.horizonBaseRing===undefined&&this.horizonBaseRing) b.horizonBaseRing=true
    if (b.maxHorizonFragments===undefined&&this.maxHorizonFragments>0) b.maxHorizonFragments=this.maxHorizonFragments
    const p=this.view?.camera,ok=p&&camera.model===p.model&&Math.abs(camera.longitude-p.longitude)<=2&&
      Math.abs(camera.latitude-p.latitude)<=2&&Math.max(camera.range/p.range,p.range/camera.range)<=4
    // A settled cut already covers a fixed pose. Inserting another
    // checkpoint can pin a disjoint mesh just before the final handoff.
    // A moving or interrupted pose still needs its own first preview.
    const stationary=!continuous&&rememberView&&!this.pipeline.interactionActive
    const precisionOnly=stationary&&this.view?.stationary&&!this.restore&&this.phase==='settled'&&
      this.displayVersion===this.version&&threshold<this.view.threshold&&this.displayError>Math.fround(threshold)&&
      this.displayCamera&&sameCamera(camera,this.displayCamera)
    this.view={camera:{...camera},threshold,budget:b,reuseDetailCut,coveredPreview,rememberView,stationary,
      holdRevision:precisionOnly?this.display?.revision:undefined}
    ++this.version
    if (continuous&&ok&&this._ac&&this.work&&!this.work.cancelled&&this.phase==='refining'&&!this.paused&&!this.lost&&!this.restore) {
      this._tu=true;this._ap?.changeView()
      // A restricted stage cannot pass the new view's version check. Stop it
      // before more buffers are built. A complete projection can still draw.
      if (!this.pipeline.interactionActive || this.pipeline.surfaceStage?.spec?.viewRestricted)
        this.cancelSupersededPresentation()
      return
    }
    this.invalidate()
  }
  cancelSupersededPresentation() {
    // A continuous update shares terrain GETs with its predecessor, but
    // waiting for that pose to be displayed must never hold the stopped view.
    if (this._tu && this.presentation && !this.presentation.cancelled) this.presentation.cancel()
  }
  findResidentView(cam,thr) {
    if (this.closed||this.lost||!this.root) return null
    const req=Math.fround(thr)
    return this.recentViews.find(e=>sameCamera(cam,e.camera)&&e.threshold<=req&&e.evictions===this.metrics.evictions)
  }
  invalidate() {
    if (this.closed||!this.view) return
    this.requested=true;this._tu=false
    if (this.work&&this.phase!=='roots'&&this.phase!=='restoring') this.work.cancel()
    if (this.runner||this.paused||this.lost) return
    this.runner=Promise.resolve().then(()=>this.drive()).finally(()=>{
      this.runner=null;if (this.requested&&!this.closed&&!this.paused&&!this.lost) this.invalidate()
    })
  }
  async whenIdle() {while (this.runner) await this.runner;return this.phase}
  pause() {this.paused=true;this._tu=false;if (this.work) this.work.cancel()}
  resume() {this.paused=false;this.invalidate()}
  async drive() {
    let restarted=-1
    while (this.requested&&!this.closed&&!this.paused&&!this.lost) {
      this.requested=this._tu=this._ct=this.waitingForCapture=false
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
        const prev=this.displayCamera,cam=v.camera
        const jump=!prev||Math.abs(cam.longitude-prev.longitude)>1||Math.abs(cam.latitude-prev.latitude)>1||
          Math.abs(cam.yaw-prev.yaw)>.5||Math.max(cam.range/prev.range,prev.range/cam.range)>2
        const ret=this.findResidentView(cam,v.threshold),resOnly=Boolean(ret)
        const direct=this.prioritizeInitialPrecision&&!prev||v.reuseDetailCut||this.display&&!jump||resOnly
        const coarse=v.coveredPreview?INTERMEDIATE_TERRAIN_THRESHOLD:.02
        const thrs=direct?[v.threshold]:new Set([Math.max(coarse,v.threshold),Math.max(INTERMEDIATE_TERRAIN_THRESHOLD,v.threshold),v.threshold])
        for (const thr of thrs) {
          work.check()
          const cv=this.view,cver=this.version,et=Math.max(thr,cv.threshold),b={...cv.budget},av=this.nativeMeshBudget
          if (av) b.meshBytes=Math.min(av,b.meshBytes||av)
          if (b.imageryAnchorSpan) b.imageryAnchorSpan*=et/cv.threshold
          const ok=await this.converge({...cv,threshold:et,budget:b},cver,work,false,resOnly)
          if (ok==='needs-input'){work.check();this.recentViews=this.recentViews.filter(e=>e!==ret);this.requested=true;break}
          if (ok==='projected'||!ok) break
          const fv=this.view
          if (fv.rememberView&&this.version===this.displayVersion&&this.displayError<=Math.fround(fv.threshold)) {
            this.recentViews=this.recentViews.filter(e=>!sameCamera(fv.camera,e.camera))
            this.recentViews.unshift({camera:fv.camera,threshold:this.displayError,evictions:this.metrics.evictions})
            this.recentViews.length=Math.min(this.recentViews.length,2)
          }
          if (et<=cv.threshold) break
        }
        if (this._tu) this.requested=true
        if (!this.requested&&this.phase==='refining') this.state('settled')
      } catch (err){
        if (this._tu&&!this.closed&&!this.paused&&!this.lost){this.requested=true;continue}
        // A required root has no parent to fall back to. The provider
        // has already exhausted its retry policy. Report the failed
        // handoff and preserve retryable for an explicit retryFailed().
        if (err.name!=='AbortError'&&err.code!=='terrain_stalled')
          this.state(err.retryable&&err.code!=='image_http'?'limited':'failed',err)
        else if (!this.closed&&!this.paused&&!this.lost) {
          // A superseded pose already has a successor. An aborted dependency
          // of the current pose (or an idle non-converged core) has no wakeup.
          if (this.requested||this._tu||this.version!==ver) this.requested=true
          else if (restarted!==ver) {restarted=ver;++this.metrics.restarts;this.requested=true}
          else this.state('failed',Object.assign(Error('Terrain selection made no progress'),
            {code:'terrain_stalled',retryable:true,cause:err}))
        }
      }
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
  rememberSkipped(work) {
    // A continuous camera update may supersede a numeric snapshot before
    // discover consumes it. Its missing inputs still own observation slots.
    const rows=work.unread
    if (!rows) return
    work.unread=null
    const remember=r=>{if (r.kind===2&&!r.inputPresent&&!r.status) this.known.track(r,work.readVersion,this.maximumTracked)}
    if (rows.visitBorrowedRows) rows.visitBorrowedRows(remember)
    else for (const r of rows) remember(r)
  }
  async exchange(work,req,rows=[],prep=null,onRetry=null) {
    work.check();++this.metrics.exchanges
    for (let a=0;;++a) {
      try {
        const ver=this.version
        const j=prep||this.inputJob(req,rows);if (prep){prep.advance();prep=null}
        // Drain a bounded, purely numeric exchange: otherwise cancellation
        // can discard a Worker reply after native observation. The fetch
        // pool and presentation own their independent cancellation handles.
        const receipt=!req.capture&&req.discover!==false&&this.pipeline.fetchTerrainRecord&&rows.every(r=>r.prefetched)
        const r=await (receipt?j.promise:work.wait(j))
        if (receipt) {
          this.rememberSkipped(work)
          work.unread=r.requests;work.readVersion=ver
        }
        if (req.evictions) r.evicted.forEach((st,i)=>{if (!st){this.known.delete(req.evictions[i]);++this.metrics.evictions}})
        if (receipt) work.check()
        this.latest=r.state;return r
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
      if (r.kind===2) this.known.track(r,ver,this.maximumTracked)
      if (root&&r.kind!==1) return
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
      if (work.unread===rs) work.unread=null
      if (cur.requestsFinished||miss.size===this.maximumRequests) break
      cur=await this.exchange(work,{...req,advance:false})
    }
    return {current:cur,queue:q,capacity:cap,rootsReady:roots.size*2===this.rootFragments}
  }
  async publishCut(work,req,ver,root,view,opt,overlap=false) {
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
    const receipt=this.presentCapture(work,ver,root,view,opt,r)
    return overlap?{receipt}:receipt
  }
  async presentCapture(work,ver,root,view,opt,r) {
    const cap=r.capture
    let presentation
    try {
      work.check()
      if (!root && this._ac) {
        if (this._tu && !this.pipeline.interactionActive) return {status:opt?'skipped':'retry'}
        // The single outstanding checkpoint has separate cancellation
        // from the input pool, including waits before and after stageCut.
        presentation=this.presentation=new TerrainWork()
        work.handles.add(presentation)
      }
      const n=captureDraws(cap).length
      if (!n||root&&n!==this.rootFragments) throw Error('Incomplete terrain root coverage')
      this.preparedVersion=ver
      const err=root?null:r.state.feasibleThreshold
      let ok
      try {ok=await this.publish(cap,root,presentation||work,ver,err);presentation?.check()}
      catch (e){
        work.check()
        if (e.name==='AbortError'&&(opt||this._tu||ver!==this.version)) return {status:opt?'skipped':'retry'}
        // The displayed cut stays pinned on a rejected handoff. A later
        // cut can share more of it. Always surface a final refusal.
        if (opt&&e.code==='gpu_capacity'&&e.handoff) return {status:'skipped'}
        throw e
      }
      work.check()
      if (ok===false&&!root) return {status:opt?'skipped':'projected'}
      const held=cap.retain()
      if (root) this.root=held
      else {if (this.display) this.display.release();this.display=held;this.displayVersion=ver;this.displayCamera=view.camera;this.displayError=err}
      ++this.metrics.captures;if (opt) ++this.metrics.checkpointsPublished
      return {status:'published',revision:r.state.revision,error:err}
    } finally {
      if (presentation) {work.handles.delete(presentation);this.presentation=null}
      cap.release()
    }
  }
  async converge(view,ver,work,root,resOnly=false) {
    const mk=v=>({threshold:v.threshold,requestBatches:4,advanceToSnapshot:!root,combineResidentCheckpoints:resOnly,
      budget:root?{...v.budget,topologyChanges:0,horizonBaseRing:false}:v.budget})
    let req=mk(view)
    const pool=typeof this.pipeline.fetchTerrainRecord==='function'?new TerrainFetchPool(this.pipeline,this.source,this.recordUrl,work):null
    if (!root&&!resOnly){this._ac=true;this._ap=pool}
    let stalled=false,capStall=false,topo=0,batches=0,lastRev=0,lastErr=null,lastCpMs=-1,cpDuration=0
    let cur,started,checkpoint
    const now=()=>this.pipeline.tasks?.nowMs?.()??0
    const sync=async()=>{
      if (root||resOnly||!this._tu) return false
      if (checkpoint) await checkpoint
      if (pool?.error) throw pool.error
      this._tu=false;this._ct=true
      const l=this.view,et=Math.max(view.threshold,l.threshold),b={...l.budget},av=this.nativeMeshBudget
      // An interrupted presentation belongs to the previous camera. On
      // release, allow the stopped view its own first checkpoint immediately.
      if (l.rememberView&&!this.pipeline.interactionActive&&this.displayVersion!==this.version) lastCpMs=-1
      view={...l,threshold:et};ver=this.version
      if (av) b.meshBytes=Math.min(av,b.meshBytes||av)
      if (b.imageryAnchorSpan) b.imageryAnchorSpan*=et/l.threshold
      req=mk({...view,budget:b});cur=await this.exchange(work,{...req,camera:view.camera})
      topo+=cur.state.topologyChanges||0;stalled=capStall=false;return true
    }
    const emitCp=async(waitingForData=false)=>{
      if (checkpoint) return
      if (pool?.error) throw pool.error
      if (view.holdRevision!==undefined&&!this._ct&&!this.pipeline.interactionActive&&
          this.pipeline.displayedCut?.spec?.groundCapture?.revision===view.holdRevision) return
      // An existing cut can cover a short burst of local refinement. Let
      // ready inputs advance before rebuilding an intermediate GPU surface.
      // Publish immediately before waiting on a slow terrain request.
      if (this.display&&pool&&!this._ct&&lastCpMs<0&&!waitingForData&&now()-started<100) return
      const moving = this._ct && this.pipeline.interactionActive
      const covered=this.displayVersion===ver&&view.rememberView
      // While the current camera is covered, consume ready inputs and
      // runnable LOD work before sending another mesh to the GPU. Shorten
      // the interval again when waiting on the network. The first and
      // final captures are independent of this coalescing window.
      const local=pool&&!waitingForData&&(pool.arrived.length||cur.state.workPending)
      // A high pitch can expose hundreds of horizon patches in one
      // refinement. Once covered, give ready heights time to converge
      // before staging another large mesh and depth feedback pass.
      const horizon=local&&this.prioritizeInitialPrecision&&view.camera.tilt < -1
      const interval=moving?120:!covered?250:horizon?850:local?500:Math.max(250,Math.min(500,cpDuration*2))
      if (lastCpMs>=0&&now()-lastCpMs<interval) return
      // Once a local preview is covered, the captured geometry is immutable.
      // Submit newly arrived heights while the GPU prepares that surface.
      // Keep one presentation in flight and join it before changing camera
      // or capturing again. Root and flight handoffs remain serialized.
      const overlap=pool&&(view.reuseDetailCut||this.displayVersion===ver)&&view.rememberView&&!this.pipeline.interactionActive
      const changes=topo,at=now(),cp=await this.publishCut(work,req,ver,false,view,true,overlap)
      const complete=result=>{
        lastCpMs=now()
        if (result.status==='published'){cpDuration=lastCpMs-at;topo-=changes;lastRev=result.revision;lastErr=result.error}
      }
      if (!cp.receipt) complete(cp)
      else checkpoint=cp.receipt.then(complete,e=>{pool.error=pool.error||e;pool.notify()}).finally(()=>{checkpoint=null})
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
      cur=await this.exchange(work,{...req,camera:view.camera});topo+=cur.state.topologyChanges||0
      started=now()
      for (;;) {
        work.check();await sync()
        if (pool?.error) throw pool.error
        if (!cur.state.valid) throw Error('Invalid numeric navigation state')
        const found=await this.discover(work,req,cur,root,ver);cur=found.current
        if (await sync()) continue
        if (resOnly&&(found.queue.length||found.capacity||cur.state.capacityPending)) return 'needs-input'
        let lim=found.capacity,sub=false
        if (pool) {
          pool.pump(found.queue);if (pool.error) throw pool.error
          if (!pool.arrived.length&&(pool.inFlight.size||!lim&&found.queue.length)) {
            const s=cur.state
            const local=!root&&s.workPending&&(s.topologyChanges||s.heightsBuilt||s.inputChanges)
            if (!local) {
              if (!root&&!resOnly&&s.snapshotReady&&(batches>=1||this._ct)&&topo>0&&s.revision!==lastRev) await emitCp(true)
              await pool.waitOne();work.check();if (pool.error) throw pool.error
              if (await sync()) continue
              pool.pump(found.queue)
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
        if (!root&&!resOnly&&!lim&&s.snapshotReady&&s.revision!==lastRev&&
            (topo>=CHECKPOINT_TOPO&&(pend||found.queue.length>0||batches>0&&s.workPending)||
             this._ct&&topo>0&&(pend||found.queue.length>0||s.workPending)))
          await emitCp()
        const blk=!sub&&!pend&&s.snapshotReady&&s.workPending&&s.capacityPending&&!s.topologyChanges&&!s.priorityUpdates&&
          !s.pendingPriorities&&!s.heightOperations&&!s.heightsBuilt&&!s.inputChanges&&!s.pendingHeights&&!s.pendingInputs
        const exh=blk&&capStall;capStall=blk
        if (lim||s.capacityPending&&s.pendingHeights&&!s.heightsBuilt||exh) {
          // A continuous move keeps requests from the previous pose alive
          // until their responses have been consumed by the numeric core.
          if (pool) {
            const protect=it=>{if (it.row.kind===2) this.known.track(it.row,ver,this.maximumTracked)}
            pool.inFlight.forEach(protect);pool.arrived.forEach(protect)
          }
          const ev=[]
          for (const it of this.known.values()) {
            if (it.version===ver||!it.row.level) continue
            ev.push({...it.row,node:true});it.version=ver;if (ev.length===32) break
          }
          if (ev.length) {
            capStall=false;cur=await this.exchange(work,{...req,evictions:ev});topo+=cur.state.topologyChanges||0
            continue
          }
          if (checkpoint) await checkpoint
          if (pool?.error) throw pool.error
          ++this.metrics.capacityStops
          this.state('limited',Object.assign(Error(exh?'Terrain selection blocked by storage capacity ('+s.nodeCount+' nodes)':'Terrain storage capacity reached'),
            {code:'core_capacity',retryable:true}))
          return false
        }
        const ok=root?found.rootsReady&&!s.pendingHeights&&!s.pendingInputs&&!pend:
          !s.workPending&&!pend&&(cur.requestBatch&&cur.requestBatch.converged||s.capacityPending)
        if (!sub&&s.snapshotReady&&ok) {
          if (checkpoint) await checkpoint
          if (pool?.error) throw pool.error
          if (await sync()) continue
          if (!root&&s.revision===lastRev&&lastErr===s.feasibleThreshold&&this.display&&this.displayVersion===ver){this.displayCamera=view.camera;return true}
          const fin=await this.publishCut(work,req,ver,root,view,false)
          if (fin.status==='retry') continue
          if (fin.status==='waiting'||fin.status==='limited') return false
          return fin.status==='projected'?'projected':true
        }
        const unch=!sub&&!pend&&s.snapshotReady&&!s.workPending&&!s.topologyChanges&&!s.inputChanges&&!s.heightsBuilt&&cur.requestBatch&&!cur.requestBatch.converged
        if (unch&&stalled) throw Object.assign(Error('Terrain selection stalled'),{code:'terrain_stalled'})
        stalled=Boolean(unch)
        if (!sub){cur=await this.exchange(work,req);topo+=cur.state.topologyChanges||0}
      }
    } finally {
      this.rememberSkipped(work)
      if (!root&&!resOnly){this._ac=this._ct=false;this._ap=null}
      if (pool) pool.cancel()
      if (checkpoint) {work.cancel();await checkpoint}
    }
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
module.exports={TerrainNavigation,TerrainWork,TerrainFetchPool,INTERMEDIATE_TERRAIN_THRESHOLD,sameCamera}
