'use strict'
const{max:_mx,min:_mn}=Math,{isFinite:_if,isInteger:_ii,isSafeInteger:_is}=Number,{isArray:_ia}=Array,{freeze:_fr,assign:_oa}=Object,_pr=v=>Promise.resolve(v)

const{RequestQueue}=require('./request_queue')
const{abortError}=require('../transport/hal_response')
const{imageLimits}=require('../imagery/image_decode_budget')
const{rgbaBytes}=require('../imagery/texture_bytes')

const RB=8,FADE_MS=150,BUFS=['positions','uv','cell','indices']
const sRows=new WeakMap(),resolveQuadrant=Symbol('resolveQuadrant')
const df=typeof TERRA_DESKTOP_WEB==='undefined'||TERRA_DESKTOP_WEB

const covers=(s,f,st)=>!s.viewRestricted||s.viewVersion===f.viewVersion||(f.reusesProjection&&f.reusesProjection(s,st))
const surfaceBuffer=v=>{const p=_fr(v);sRows.set(p,null);return p}
const surfaceImage=v=>{const r=v.imageRequest;_fr(r.limits);_fr(r);sRows.set(v,null);return _fr(v)}
const snapV=v=>_ia(v)&&Object.isFrozen(v)?v:_fr(Array.from(v))
const resEnt=(e,ep)=>e&&e.available&&e.state==='resident'&&e.epoch===ep
const capErr=m=>_oa(Error(m),{code:'gpu_capacity',retryable:true})
const named=v=>typeof v==='string'&&v.length>0&&v.length<=1024
const skey=(s,n)=>s.id+'/'+n
const upW=d=>d.kind==='texture'?(d.mipmaps?4:2)*_mx(1,Math.ceil(((d.width||256)*(d.height||256))/65536)):1

const noImage={ir:null,isig:null,iwb:0,inp:null}
const mkImg=(p,v,ws)=>{
  if(!v.imageRequest)return noImage
  if(!p.imageDecoder||(v.kind!==undefined&&v.kind!=='texture'))throw Error('ImageDecodeHAL required')
  const inp=p.prepareInput(v.imageRequest),lim=imageLimits(v.imageRequest.limits)
  if(lim.maximumBytes!==inp.options.maxBytes||lim.expectedWidth!==v.width||lim.expectedHeight!==v.height)throw Error('Texture limits mismatch')
  const iwb=p.checkedQuote(p.imageDecoder.maximumQuote(lim)).workBytes
  if(!p.canReserveInputWorkspace(ws+iwb+inp.workspaceBytes))throw capErr('Image continuation exceeds input')
  const ir=_fr({...v.imageRequest,...inp.options,limits:lim})
  return{ir,isig:[ir.source.id,ir.key,inp.signature,lim],iwb,inp}
}
const addEnt=(p,descriptor,signature,prio,serial=p.nextSerial())=>{
  const e={descriptor,signature,serial,priority:prio,queueIndex:-1,state:'queued',pins:new Set(),
    epoch:p.surfaceEpoch,handle:null,payload:null,producer:null,workspace:0,available:false,uploadPending:false}
  p.gpuEntries.set(descriptor.identity,e);++p._sv;return e
}

const surfaceMethods={
  initializeSurfaces({renderHAL:h=null,maximumGpuBytes:mg=64*1024*1024,maximumSurfaceGpuBytes:msg=mg,
    maximumGeometryBytes:mge=msg,maximumTextureBytes:mt=msg,retainGeometry:rg=false,retainTextures:rt=false,
    maximumSurfaceEntries:me=8192,maximumSurfacePlans:mp=8,maximumUploadBatch:mb=4,
    maximumSurfacePreparations:mpr=me,validateCut:vc=null}={}){
    for(const[v,m]of[[mg,Number.MAX_SAFE_INTEGER],[me,65536],[mp,64],[mb,32],[msg,mg],[mge,msg],[mt,msg]])
      if(!_is(v)||v<1||v>m)throw Error('Invalid surface capacity')
    if(df&&(!_is(mpr)||mpr<1||mpr>65536))throw Error('Invalid surface preparation limit')
    if(h){
      for(const m of['uploadBatch','retire','canUpload','canRetire','poll','finishPending','needsBlockingCompletion','hasPollableCompletion','drawBatch','stats','destroy','onContextChange'])
        if(typeof h[m]!=='function')throw Error('Invalid RenderHAL '+m)
      if(typeof vc!=='function')throw Error('Topology validator required')
    }
    _oa(this,{renderHAL:h,maximumGpuBytes:mg,maximumSurfaceGpuBytes:msg,maximumGeometryBytes:mge,maximumTextureBytes:mt,
      gpuTextureBytes:0,maximumSurfaceEntries:_mn(me,h&&h.stats().maximumResources||me),maximumSurfacePlans:mp,
      maximumUploadBatch:_mn(mb,h&&h.maximumBatch||mb),validateCut:vc,retainGeometry:rg,retainTextures:rt,
      idleGpuAssets:rg||rt?new Set():null,interactionActive:false,
      gpuEntries:new Map(),surfacePlans:new Set(),surfaceWork:new RequestQueue(),_pw:new RequestQueue(),surfaceUploads:new RequestQueue(),surfaceRetirements:new RequestQueue(),
      _pte:new Set(),poolTextureByHandle:new Map(),poolTextureBytes:0,_utw:0,_ubw:0,
      surfaceStage:null,displayedCut:null,rootCut:null,_rr:null,_csp:null,_ssw:new Set(),
      surfaceMetricBytes:0,gpuBytes:0,gpuFeedbackBytes:0,surfaceWorkBytes:0,surfacePendingUploads:0,surfacePendingRetirements:0,
      surfacePreparing:0,payloadsPreparing:0,surfacePlanning:0,surfaceClosures:0,_sv:0,surfaceEpoch:h?h.stats().epoch:0,
      surfaceLost:false,_sd:!h,_sl:new Set(),
      surfaceMetrics:{geometryCacheHits:0,geometryCacheEvictions:0,textureCacheHits:0,textureCacheEvictions:0,
        peakGpuBytes:0,peakGpuGeometryBytes:0,peakSurfaceWorkBytes:0,cutsPublished:0,rootBridges:0,surfaceFailures:0,
        projectedPanFrames:0,projectedPanPublications:0,projectionFallbacks:0,obsoleteProjectionStages:0,obsoleteProjectionPlans:0,surfaceSlotWaits:0,peakUploadBatchWeight:0}})
    if(df)this.maximumSurfacePreparations=mpr
    if(h)this._us=h.onContextChange(ev=>this._scc(ev))
  },
  onSurfaceChange(fn){
    if(typeof fn!=='function'||this.destroyed)throw Error('Invalid listener')
    this._sl.add(fn);return()=>this._sl.delete(fn)
  },
  notifySurface(k){for(const fn of this._sl)fn(k,this.surfaceEpoch)},
  canAdmitPoolTexture(b){
    const t=this,rs=t.surfaceStage?.state==='waiting'?t.surfaceStage.admission?.missingBytes||0:0
    return!t.destroyed&&!!t.renderHAL&&!t.surfaceLost&&_is(b)&&b>=1&&
      t.gpuEntries.size<t.maximumSurfaceEntries&&t.gpuBytes+b+rs<=t.maximumGpuBytes&&
      t.gpuBytes-t.gpuFeedbackBytes+b+rs<=t.maximumSurfaceGpuBytes&&t.gpuTextureBytes+b<=t.maximumTextureBytes
  },
  poolTextureCapacity(){
    const t=this,sAv=_mx(0,_mn(t.maximumGpuBytes-t.gpuBytes,t.maximumSurfaceGpuBytes-(t.gpuBytes-t.gpuFeedbackBytes)))
    const tAv=_mx(0,t.maximumTextureBytes-t.gpuTextureBytes)
    return{usedBytes:t.poolTextureBytes,gpuTextureBytes:t.gpuTextureBytes,maximumTextureBytes:t.maximumTextureBytes,
      availableBytes:_mn(sAv,tAv),availableEntries:_mx(0,t.maximumSurfaceEntries-t.gpuEntries.size)}
  },
  admitPoolTexture(d,prio=0){
    const t=this
    if(t.destroyed||!t.renderHAL)throw Error('Surface unavailable')
    if(t.surfaceLost)throw _oa(Error('Context lost'),{code:'context_lost',retryable:true})
    if(!d||!named(d.key)||(d.kind!==undefined&&d.kind!=='texture')||!_if(prio)||
        !_ii(d.width)||!_ii(d.height)||d.width<1||d.height<1||
        (typeof d.prepare!=='function')===!d.imageRequest)throw Error('Invalid pool texture')
    const mip=!!d.mipmaps,exp=rgbaBytes(d.width,d.height,mip),bytes=d.bytes===undefined?exp:d.bytes
    if(!_is(bytes)||bytes<1||bytes!==exp||bytes>t.maximumSurfaceGpuBytes)throw Error('Invalid texture shape')
    const ws=d.workspaceBytes===undefined?bytes*2:d.workspaceBytes,nb=d.nestedImageBytes||0
    if(!_is(nb)||nb<0||(nb&&d.imageRequest))throw Error('Invalid nested quote')
    if(!_is(ws)||ws<bytes*2||!t.canReserveInputWorkspace(ws+nb))throw capErr('Workspace exceeds input budget')
    const{ir,iwb}=mkImg(t,d,ws),isrc=ir?ir.source:d.imageSource
    if(isrc&&!t.sources.has(isrc))throw Error('Unknown texture source')
    const psrc=d.source||isrc
    if(!psrc||!t.sources.has(psrc))throw Error('Unknown pool source')
    if(!t.canAdmitPoolTexture(bytes))throw capErr('Pool texture exceeds GPU capacity')
    const ser=t.nextSerial(),id='pool/'+skey(psrc,d.key)+'#'+ser
    const fd=_fr({...d,kind:'texture',bytes,mipmaps:mip,imageRequest:ir,imageSource:isrc,imageWorkBytes:iwb,nestedImageBytes:nb,workspaceBytes:ws,identity:id})
    let pr,pj;const promise=new Promise((y,n)=>{pr=y;pj=n})
    const e=addEnt(t,fd,null,prio,ser)
    e.poolOwned=e._pa=true;e._ps=psrc;e._pr=pr;e._pj=pj;e._prr=null
    t.gpuBytes+=bytes;t.gpuTextureBytes+=bytes;t.poolTextureBytes+=bytes
    t.surfaceMetrics.peakGpuBytes=_mx(t.surfaceMetrics.peakGpuBytes,t.gpuBytes)
    t._pte.add(e);t._pw.add(e);t.wake()
    return{promise,cancel:()=>t._cpt(e),setPriority:v=>{
      if(!_if(v))throw Error('Invalid priority')
      if(!e._pa||e.state==='released')return
      e.priority=v
      if(e.state==='queued'&&e.queueIndex>=0)t._pw.update(e)
      else if(e.state==='prepared'&&e.queueIndex>=0)t.surfaceUploads.update(e)
      if(e.producer?.setPriority)e.producer.setPriority(v)
      t.wake()
    }}
  },
  _fpt(e,err){const r=e._pj;e._pr=e._pj=null;if(r)r(err)},
  _cpt(e){
    if(!e||!e._pa)return
    e._pa=false;this._fpt(e,abortError());this._rse(e)
    if(this.destroyed)this._fsd();this.wake();this.finishDestroy()
  },
  retirePoolTexture(h,b){
    const e=h&&this.poolTextureByHandle.get(h);if(!e)return _pr()
    if(b!==undefined&&b!==e.descriptor.bytes)throw Error('Pool byte mismatch')
    e._pa=false
    if(e.state==='released'||this.surfaceLost||e.epoch!==this.surfaceEpoch){this.poolTextureByHandle.delete(h);return _pr()}
    const p=new Promise(r=>{(e._prr||(e._prr=[])).push(r)})
    this._rse(e);if(this.destroyed)this._fsd();this.wake();return p
  },
  rootForImages(im){return this._rr&&this._rr.spec.images===im?this._rr:this.rootCut},
  waitForSurfaceSlot(){
    let y,n;const promise=new Promise((a,b)=>{y=a;n=b}),w={resolve:y,reject:n}
    const cancel=()=>{if(this._ssw.delete(w))n(abortError())}
    if(this.destroyed||this.surfaceLost)n(abortError())
    else if(this.surfacePlans.size<this.maximumSurfacePlans)y()
    else{this._ssw.add(w);++this.surfaceMetrics.surfaceSlotWaits}
    return{promise,cancel}
  },
  _rsl(err=null){
    if(!err&&this.surfacePlans.size>=this.maximumSurfacePlans)return
    for(const w of this._ssw)err?w.reject(err):w.resolve()
    this._ssw.clear()
  },
  _planWork(plan,field,steps,label,ready){
    const job=plan[field]=this.tasks.runBackground(steps,label);++this.surfacePlanning
    const done=(ok,e)=>{
      --this.surfacePlanning;if(plan[field]===job)plan[field]=null
      try{if(ok)ready?.();else this._fsp(plan,e)}
      finally{this._clp(plan);if(ok||ready)this.wake();this.finishDestroy()}
    }
    job.promise.then(()=>done(true),e=>done(false,e))
  },
  stageCut(spec,{root=false,priority:prio=0}={}){
    const p=this
    if(p.destroyed||!p.renderHAL)throw Error('Surface unavailable')
    if(!spec||!named(spec.id)||!p.sources.has(spec.source)||!_ia(spec.resources)||!spec.resources.length||
        spec.resources.length>p.maximumSurfaceEntries||!_ia(spec.draws)||spec.draws.length>32768||!_if(prio)||
        !p.validateCut(spec))throw Error('A complete closed cut is required')
    if(p.surfaceStage)p.cancelSurfacePlan(p.surfaceStage)
    if(root&&p._rr)p.cancelSurfacePlan(p._rr)
    if(p.surfacePlans.size>=p.maximumSurfacePlans){
      const err=capErr('Cut metadata full')
      if([...p.surfacePlans].some(x=>x.state==='cancelled'||x.state==='closed'))err.code='surface_plan_pending'
      throw err
    }
    const plan={spec,root,priority:prio,state:'planning',rows:new Array(spec.resources.length),draws:new Array(spec.draws.length),bytes:0,textureBytes:0,pending:0,_ap:0,
      cpuAssets:p.borrowCpuAssets(spec.cpuAssets||[]),_al:0,pinnedByName:null,releaseCalled:false,_rc:false,version:-1}
    plan.promise=new Promise((y,n)=>{plan.resolve=y;plan.reject=n})
    p.surfacePlans.add(plan);p.surfaceStage=plan
    p._planWork(plan,'task',(function*(){
      const seen=new Map();let rr=0,resourceCount=0,drawCount=0
      for(const v of spec.resources){
        if(!v||!named(v.key)||seen.has(v.key)||v.kind!=='buffer'&&v.kind!=='texture'||
            !_is(v.bytes)||v.bytes<1||v.bytes>p.maximumSurfaceGpuBytes||
            (typeof v.prepare!=='function')===!v.imageRequest)throw Error('Invalid resource producer')
        if(v.kind==='buffer'&&v.target!=='vertex'&&v.target!=='index')throw Error('Invalid buffer target')
        if(v.kind==='texture'&&(!_ii(v.width)||!_ii(v.height)||v.width<1||v.height<1||
            v.bytes!==rgbaBytes(v.width,v.height,v.mipmaps)))throw Error('Invalid texture shape')
        const ws=v.workspaceBytes===undefined?v.bytes*2:v.workspaceBytes,nb=v.nestedImageBytes||0
        if(!_is(nb)||nb<0||(nb&&(v.kind!=='texture'||v.imageRequest)))throw Error('Invalid nested quote')
        if(!_is(ws)||ws<v.bytes*2||!p.canReserveInputWorkspace(ws+nb))throw capErr('Workspace exceeds input budget')
        const ch=df&&sRows.get(v);let row=ch
        if(row&&row.source===spec.source){
          if(row.input){
            p.checkInputIdentity(row.input)
            if(!p.canReserveInputWorkspace(ws+row.descriptor.imageWorkBytes+row.input.workspaceBytes))throw capErr('Image continuation exceeds input')
          }
        }else{
          const{ir,isig,iwb,inp}=mkImg(p,v,ws),isrc=ir?ir.source:v.imageSource
          if(isrc&&(v.kind!=='texture'||!p.sources.has(isrc)))throw Error('Unknown texture source')
          const desc=_fr({...v,imageRequest:ir,imageSource:isrc,imageWorkBytes:iwb,nestedImageBytes:nb,workspaceBytes:ws,identity:skey(spec.source,v.key)})
          // The validated vertex/index target and integer byte counts fully
          // describe plain buffers. Keep the complete signature otherwise.
          const sig=v.kind==='buffer'&&isrc===undefined&&v.width===undefined&&v.height===undefined&&!v.mipmaps
            ?v.target+v.bytes+'/'+ws:JSON.stringify([v.kind,v.target,v.bytes,v.width,v.height,!!v.mipmaps,ws,nb,isig,isrc&&isrc.id])
          row={descriptor:desc,signature:sig}
          if(df&&ch!==undefined){row.source=spec.source;row.input=inp;sRows.set(v,row)}
        }
        const{descriptor:desc,signature:sig}=row,ex=p.gpuEntries.get(desc.identity)
        if(ex&&ex.signature!==sig)throw Error('GPU identity changed')
        plan.rows[resourceCount++]=row;seen.set(v.key,row);plan.bytes+=desc.bytes
        if(desc.kind==='texture')plan.textureBytes+=desc.bytes
        if(ch!==row||!resEnt(ex,p.surfaceEpoch)||++rr===RB){rr=0;yield}
      }
      if(rr)yield
      const snap=b=>{
        const pb=spec.dynamicBindings&&b&&(p.poolTextureByHandle.has(b.handle||b.texture)||typeof spec.fallbackBinding==='function')
        if(!b||(!seen.has(b.texture)&&!pb)||!b.rect||b.rect.length!==4)throw Error('Undeclared texture')
        return _fr({...b,texture:pb&&b.handle||b.texture,rect:snapV(b.rect)})
      }
      const snapBs=v=>_fr([snap(v[0]),snap(v[1]),snap(v[2]),snap(v[3])])
      for(const d of spec.draws){
        for(const n of BUFS)if(!d||!seen.has(d[n]))throw Error('Undeclared buffer')
        if(spec.terrainOnly){
          if(!d.shaded||d.bindings||d.previous||d.subtiles||d.mercator)throw Error('Invalid terrain-only draw')
          plan.draws[drawCount++]={...d,terrainOnly:true,origin:snapV(d.origin||[])}
          yield;continue
        }
        const{bindings:vals,previous:prev}=d
        if(!_ia(vals)||vals.length!==4||(prev&&(!_ia(prev)||prev.length!==4)))throw Error('Four bindings required')
        // A previous projection's slices cannot outlive their residency.
        // Keep only quadrant fallbacks until the first projected draw.
        plan.draws[drawCount++]={...d,subtiles:spec.dynamicBindings?null:d.subtiles,origin:snapV(d.origin||[]),bindings:spec.dynamicBindings&&spec[resolveQuadrant]?vals:snapBs(vals),previous:prev&&snapBs(prev)}
        yield
      }
      plan.rows.length=resourceCount;plan.draws.length=drawCount
      plan.resourceNames=seen;plan.state='waiting';p._asp(plan)
    })(),'surface-plan')
    return{promise:plan.promise,cancel:()=>{if(plan!==p.displayedCut&&plan!==p.rootCut)p.cancelSurfacePlan(plan)}}
  },
  _asp(plan){
    if(plan.audit||plan.state!=='waiting'||this.destroyed||this.surfaceLost)return
    const p=this,ver=p._sv
    p._planWork(plan,'audit',(function*(){
      const rt=plan.root?p.rootCut:p.rootForImages(plan.spec.images),dsp=p.displayedCut,ho=rt&&rt===p._rr
      let bytes=rt?rt.bytes:0,tex=rt?rt.textureBytes:0,cnt=rt?rt.rows.length:0
      const dc=!ho&&dsp&&dsp!==rt?dsp.admission.coverage:null
      let dB=dc?dc.bytes-bytes:0,dT=dc?dc.textures-tex:0,dC=dc?dc.count-cnt:0
      let mB=0,mC=0,mT=0,ret=false,vis=0
      for(const row of plan.rows){
        const d=row.descriptor,tb=d.kind==='texture'?d.bytes:0,e=p.gpuEntries.get(d.identity)
        if(!e||!e.pins.has(rt)){
          bytes+=d.bytes;tex+=tb;++cnt
          if(!ho&&e&&e.pins.has(dsp)){dB-=d.bytes;dT-=tb;--dC}
        }
        if(!e){mB+=d.bytes;mT+=tb;++mC}
        else if(e.epoch!==p.surfaceEpoch||e.state==='retiring'||e.state==='retireQueued')ret=true
        if(++vis%16===0)yield
      }
      const exP=(tot,im)=>im>p.maximumTextureBytes||tot-im>p.maximumGeometryBytes||tot>p.maximumSurfaceGpuBytes
      if(exP(bytes,tex))throw capErr('Cut exceeds GPU pools')
      if(cnt>p.maximumSurfaceEntries)throw capErr('Cut exceeds GPU handle capacity')
      const ev=[]
      if(p.idleGpuAssets){
        let totE=_mx(p.gpuBytes+mB-p.maximumGpuBytes,p.gpuBytes-p.gpuFeedbackBytes+mB-p.maximumSurfaceGpuBytes)
        let texE=p.gpuTextureBytes+mT-p.maximumTextureBytes
        // Keep unused buffers out of a large surface handoff. This is a
        // cache target only. The displayed cut and its replacement retain
        // their normal hard budget and full requested precision.
        const trim=df&&p.retainGeometry&&plan.spec.dynamicBindings
        const geoLimit=trim?_mn(30*1048576,p.maximumGeometryBytes):p.maximumGeometryBytes
        let geoE=p.gpuBytes-p.gpuTextureBytes-p.gpuFeedbackBytes+mB-mT-geoLimit
        let entE=p.gpuEntries.size+mC-p.maximumSurfaceEntries
        if(p.surfacePendingRetirements||p.surfaceRetirements.length){
          for(const e of p.gpuEntries.values()){
            if(totE<=0&&entE<=0&&geoE<=0&&texE<=0)break
            if(e.state==='retiring'||e.state==='retireQueued'){
              const d=e.descriptor
              if(!plan.resourceNames.has(d.key)||d.identity!==skey(plan.spec.source,d.key)){
                if(trim&&geoE>0&&d.kind==='buffer')ret=true
                totE-=d.bytes;--entE;if(d.kind==='texture')texE-=d.bytes;else geoE-=d.bytes
              }
            }
            if(++vis%16===0)yield
          }
        }
        for(const e of p.idleGpuAssets){
          if(totE<=0&&entE<=0&&geoE<=0&&texE<=0)break
          if(!(e.cacheOwner===plan.spec.source&&plan.resourceNames.has(e.descriptor.key))){
            const isT=e.descriptor.kind==='texture',sz=e.descriptor.bytes
            if(totE>0||entE>0||(isT?texE:geoE)>0){
              if(trim&&geoE>0&&!isT)ret=true
              ev.push(e);totE-=sz;--entE;if(isT)texE-=sz;else geoE-=sz
            }
          }
          if(++vis%16===0)yield
        }
      }
      if(ho){
        const act=[p.rootCut,dsp]
        for(let i=0;i<act.length;++i){
          const c=act[i];if(!c||(i&&c===act[0]))continue
          for(const e of c.pinnedByName.values()){
            if(e.poolOwned)continue
            const d=e.descriptor
            if(!e.pins.has(rt)&&!(i&&e.pins.has(act[0]))&&!plan.resourceNames.has(d.key)){
              dB+=d.bytes;++dC;if(d.kind==='texture')dT+=d.bytes
            }
            if(++vis%16===0)yield
          }
        }
      }
      const ov=exP(bytes+dB,tex+dT)||cnt+dC>p.maximumSurfaceEntries
      plan.admission={eviction:ev,missingBytes:mB,missingTextures:mT,missingCount:mC,retiring:ret,coverage:{bytes,textures:tex,count:cnt},overflow:ov}
      plan.version=ver
    })(),'surface-audit')
  },
  surfaceAction(){
    const t=this
    if(!t.renderHAL||t.destroyed||t.surfaceLost)return null
    if(t.surfaceRetirements.length&&t.renderHAL.canRetire())return{kind:'surface-retire-batch'}
    if(t.surfaceUploads.length&&t.renderHAL.canUpload())return{kind:'surface-upload'}
    const q0=t.surfaceWork.peek(),q1=t._pw.peek()
    if(df&&!q0&&!t.surfaceUploads.length&&t.renderHAL.canFlushUploads?.(t.physicalInFlight&&!t.interactionActive&&!t.surfaceStage)&&((!q1&&!t.surfacePreparing)||(t.surfaceStage?.state==='preparing'&&!t.surfaceStage._ap)))return{kind:'surface-validate-uploads'}
    for(let i=0;i<2;++i){
      const q=i?q1:q0;if(!q)continue
      const c=t._spc(q);if(c===null)continue
      const capacity=t.inputCapacity()
      // A checkpoint may prepare geometry while the next terrain records
      // arrive. Protect the free part of that window even during GPU stalls.
      const reserve=t.terrainActive?_mn(q.poolOwned?6*1024*1024:_mx(0,t.terrainWindowBytes-t.terrainFetchBytes),capacity>>2):0
      const cap=c+t.decoderBaseBytes>capacity-reserve?capacity:capacity-reserve
      if(t.inputBytes()+c<=cap)return{kind:'surface-prepare',entry:q}
      if(t.inputBytes()-t.surfaceWorkBytes+c>cap){
        if(t.canEvictLruFor(c,false))return{kind:'evict',entry:t.evictionCandidate()}
        const ce=t.idleCpuEviction();if(ce)return ce
        if(t.idleGpuAssets&&t.inputCapacity()<t.maximumInputBytes&&!t.surfacePendingRetirements&&!t.surfaceRetirements.length)
          for(const e of t.idleGpuAssets)if(e.metric)return{kind:'surface-evict',entry:e}
      }
    }
    const pl=t.surfaceStage
    if(pl&&pl.state==='waiting'){
      if(pl.version!==t._sv)t._asp(pl)
      else if(pl.admission){
        const ad=pl.admission
        if(ad.overflow)t._fsp(pl,_oa(capErr('Cut handoff exceeds GPU'),{handoff:true}))
        else if(!ad.retiring&&t.gpuBytes+ad.missingBytes<=t.maximumGpuBytes&&
            t.gpuBytes-t.gpuFeedbackBytes+ad.missingBytes<=t.maximumSurfaceGpuBytes&&
            t.gpuTextureBytes+ad.missingTextures<=t.maximumTextureBytes&&
            t.gpuBytes-t.gpuTextureBytes-t.gpuFeedbackBytes+ad.missingBytes-ad.missingTextures<=t.maximumGeometryBytes&&
            t.gpuEntries.size+ad.missingCount<=t.maximumSurfaceEntries)return{kind:'surface-admit',plan:pl}
        else if(ad.eviction.length)return{kind:'surface-evict',entry:ad.eviction[ad.eviction.length-1],eviction:ad.eviction}
        else if(!ad.retiring&&t.poolTextureBytes>0&&!t.surfacePendingRetirements&&!t.surfaceRetirements.length&&t._onPoolNeed){
          const nd=_mx(0,t.gpuBytes+ad.missingBytes-t.maximumGpuBytes,t.gpuBytes-t.gpuFeedbackBytes+ad.missingBytes-t.maximumSurfaceGpuBytes,t.gpuEntries.size+ad.missingCount>t.maximumSurfaceEntries?262144:0)
          if(nd>0)t._onPoolNeed(nd)
        }
      }
    }
    if(t.surfacePendingUploads&&t.decodeQueue.length&&!t.imageDecoder.canDecode()&&t.renderHAL.needsBlockingCompletion())return{kind:'surface-pressure'}
    if((t.renderHAL.validating||q0||q1||t.surfaceUploads.length||t.surfaceRetirements.length||(pl&&pl.state==='waiting'))&&t.renderHAL.needsBlockingCompletion())
      return{kind:'surface-pressure'}
    // A cancelled plan can still own a terrain capture via its uploaded
    // payloads. With no pollable fence the next camera may wait for that
    // capture before it can enqueue any work that would apply pressure.
    if(t.surfacePendingUploads)for(const plan of t.surfacePlans)
      if(plan._rc&&plan._al&&!plan._ap&&t.renderHAL.needsBlockingCompletion())return{kind:'surface-pressure'}
    return null
  },
  _rig(e){return!!this.idleGpuAssets?.delete(e)},
  advanceSurface(a){
    const t=this,k=a.kind
    if(k==='surface-admit')t._adp(a.plan)
    else if(k==='surface-prepare')t.prepareSurfaceEntry(a.entry)
    else if(df&&k==='surface-validate-uploads')t.renderHAL.flushUploadGroup(true)
    else if(k==='surface-evict'){
      const n=a.eviction?_mn(a.eviction.length,_mn(t.maximumUploadBatch,4)):1
      for(let i=0;i<n;++i){
        const e=a.eviction?a.eviction.pop():a.entry
        if(t._rig(e)){++t.surfaceMetrics[e.descriptor.kind==='texture'?'textureCacheEvictions':'geometryCacheEvictions'];t._rse(e)}
      }
    }else if(k==='surface-upload')t._usb()
    else if(k==='surface-retire-batch')t._rsb()
    else if(k==='surface-pressure')t.renderHAL.finishPending('pressure')
  },
  _adp(plan){
    const p=this
    // Replace each validated row with its pinned entry in the original
    // name index. A large cut no longer grows a second map during handoff.
    plan.pinnedByName=plan.resourceNames
    plan.state='admitting';plan._ub=plan.admission.missingBytes;plan._ut=plan.admission.missingTextures
    p.gpuTextureBytes+=plan._ut;p.gpuBytes+=plan._ub
    p.surfaceMetrics.peakGpuGeometryBytes=_mx(p.surfaceMetrics.peakGpuGeometryBytes,p.gpuBytes-p.gpuTextureBytes-p.gpuFeedbackBytes)
    p.surfaceMetrics.peakGpuBytes=_mx(p.surfaceMetrics.peakGpuBytes,p.gpuBytes)
    p._planWork(plan,'task',(function*(){
      let rr=0
      for(const row of plan.rows){
        let e=p.gpuEntries.get(row.descriptor.identity),res=resEnt(e,p.surfaceEpoch)
        if(!e){e=addEnt(p,row.descriptor,row.signature,plan.priority);plan._ub-=row.descriptor.bytes;if(row.descriptor.kind==='texture')plan._ut-=row.descriptor.bytes}
        if(p._rig(e))++p.surfaceMetrics[e.descriptor.kind==='texture'?'textureCacheHits':'geometryCacheHits']
        p._pse(plan,e,row)
        if(!df||!res||++rr===RB){rr=0;yield}
      }
      plan.resourceNames=null;plan.state='preparing'
      if(!plan.pending){p._rd(plan);return}
      for(const e of plan.pinnedByName.values()){if(e.state==='queued'&&e.queueIndex<0)p.surfaceWork.add(e);yield}
    })(),'surface-pin')
  },
  _pse(plan,e,row){
    const n=row.descriptor.key;if(e.pins.has(plan))return
    if(!e.available){e.descriptor=row.descriptor;++plan.pending}
    e.pins.add(plan);plan.pinnedByName.set(n,e)
  },
  _pase(e){
    const pl=this.surfaceStage
    if(!pl||pl.state!=='admitting'||e.pins.has(pl)||this.destroyed||this.surfaceLost||e.epoch!==this.surfaceEpoch)return
    const row=pl.resourceNames.get(e.descriptor.key)
    if(row&&row.descriptor.identity===e.descriptor.identity)this._pse(pl,e,row)
  },
  prepareSurfaceEntry(e){
    const t=this;
    (e.poolOwned?t._pw:t.surfaceWork).remove(e);e.state='preparing';e.workspace=e.descriptor.workspaceBytes;t.surfaceWorkBytes+=e.workspace;t.observeBytes()
    t.surfaceMetrics.peakSurfaceWorkBytes=_mx(t.surfaceMetrics.peakSurfaceWorkBytes,t.surfaceWorkBytes)
    const pl=e.poolOwned?null:e.pins.values().next().value
    if(pl){e.preparingPlan=pl;++pl._ap;e.payloadPlan=pl;++pl._al}
    ++t.surfacePreparing
    if(!e.descriptor.imageRequest)++t.payloadsPreparing
    try{
      if(e.descriptor.imageRequest){
        const req=e.descriptor.imageRequest
        e.producer=t.requestImage({...req,priority:e.priority},true)
        const im=t.sources.get(req.source).images.get(req.key);if(im.state==='queued')t.admitImage(im)
      }else{
        const w=e.descriptor.prepare()
        e.producer=w&&typeof w.next==='function'?t.tasks.runBackground(w,'surface-payload'):w
        if(!e.producer?.promise||typeof e.producer.promise.then!=='function'||typeof e.producer.cancel!=='function')throw Error('Invalid preparation job')
      }
    }catch(err){t._spd(e,err);return}
    e.producer.promise.then(pay=>t._spd(e,null,e.descriptor.imageRequest?{image:pay,release:()=>pay.release()}:pay),err=>t._spd(e,err))
  },
  _spc(e){
    const req=e.descriptor.imageRequest
    // Network and decode already have separate limits. A slow image must
    // not consume a slot required to prepare the next terrain cut.
    if(!req)return!df||this.payloadsPreparing<this.maximumSurfacePreparations?e.descriptor.workspaceBytes+(e.descriptor.nestedImageBytes||0):null
    const own=this.sources.get(req.source);if(!own)return e.descriptor.workspaceBytes
    const im=own.images.get(req.key);if(im&&im.state!=='queued')return e.descriptor.workspaceBytes
    if(!im&&this.imageEntries.size>=this.maximumImageEntries)return null
    const inp=own.entries.get(req.key),nr=!inp||inp.state==='queued'
    if(nr&&!this.canStartInput(own,true))return null
    if(!inp&&this.entries.size>=this.maximumEntries&&!this.lruHead)return null
    return e.descriptor.workspaceBytes+e.descriptor.imageWorkBytes+(nr?2*req.maxBytes:0)
  },
  geometryMetric(src,n){const e=this.gpuEntries.get(skey(src,n));return e&&e.metric},
  _spd(e,err,pay){
    const t=this,pl=e.preparingPlan;e.preparingPlan=null
    if(pl){--pl._ap;t._clp(pl)}
    --t.surfacePreparing;e.producer=null
    if(!e.descriptor.imageRequest)--t.payloadsPreparing
    const st=e.epoch!==t.surfaceEpoch
    if(!e.poolOwned)t._pase(e)
    const own=e.poolOwned?e._pa:e.pins.size>0
    if(err||!own||t.destroyed||t.surfaceLost||st){
      if(pay?.release)pay.release();t._rsw(e)
      if(err?.name==='AbortError'&&own&&!t.destroyed&&!t.surfaceLost&&!st){e.state='queued';(e.poolOwned?t._pw:t.surfaceWork).add(e)}
      else{
        if(e.poolOwned)t._fpt(e,err||abortError())
        else if(err)for(const o of[...e.pins])t._fsp(o,err)
        t._dse(e)
      }
    }else{
      if(pay?.metric){e.metric=pay.metric;t.surfaceMetricBytes+=e.metric.byteLength;t.surfaceWorkBytes-=e.metric.byteLength;e.workspace-=e.metric.byteLength}
      e.payload=pay;e.state='prepared';t.surfaceUploads.add(e)
    }
    t.wake();t.finishDestroy()
  },
  _usb(){
    const t=this,now=t.tasks.nowMs?()=>t.tasks.nowMs():()=>0,t0=now()
    const busy=!!(t.interactionActive||t.tasks.workPriority||t.tasks.isPreviewActive?.())
    const base=busy?4:6,es=[];let w=0,tex=0
    while(es.length<t.maximumUploadBatch&&t.surfaceUploads.length&&t.renderHAL.canUpload(es.length+1)){
      const e=t.surfaceUploads.peek(),isT=e.descriptor.kind==='texture',ew=upW(e.descriptor)
      const em=isT?t._utw:t._ubw,cap=_mn(base,em>0?_mx(isT?ew:2,Math.floor(1.4/em)):base)
      if(es.length>0&&(w+ew>cap||now()-t0>=1.4||(busy&&isT&&tex>=1)))break
      t.surfaceUploads.remove(e);es.push(e);w+=ew;if(isT)++tex
    }
    if(!es.length)return
    t.surfaceMetrics.peakUploadBatchWeight=_mx(t.surfaceMetrics.peakUploadBatchWeight||0,w)
    let batch
    try{batch=t.renderHAL.uploadBatch(es.map(e=>({...e.descriptor,data:e.payload?.data,pixels:e.payload?.pixels,image:e.payload?.image})),true)}
    catch(err){
      for(const e of es){t._rsw(e);if(e.poolOwned)t._fpt(e,err);else for(const o of[...e.pins])t._fsp(o,err);t._dse(e)}
      return
    }
    const dt=now()-t0
    if(dt>0&&w>0){const s=dt/w;if(tex)t._utw=t._utw>0?.7*t._utw+.3*s:s;else t._ubw=t._ubw>0?.7*t._ubw+.3*s:s}
    ++t.surfacePendingUploads;for(const e of es){e.uploadPending=true;e.state='uploading'}
    const inst=res=>{
      for(let i=0;i<es.length;++i){
        const e=es[i];if(!e.poolOwned)t._pase(e)
        if(res.accepted){
          e.handle=res.handles[i];e.available=true
          if(e.poolOwned){
            t.poolTextureByHandle.set(e.handle,e)
            if(e._pa&&!t.destroyed&&!t.surfaceLost&&e.epoch===t.surfaceEpoch){
              e.state='resident';const y=e._pr;e._pr=e._pj=null
              if(y)y(_fr({handle:e.handle,epoch:e.epoch,bytes:e.descriptor.bytes,key:e.descriptor.key}))
            }else{t._fpt(e,abortError());t._rse(e);t.wake()}
          }else for(const pl of e.pins)if(!--pl.pending&&pl.state==='preparing')t._rd(pl)
        }else{if(e.poolOwned)t._fpt(e,res.error);else for(const o of[...e.pins])t._fsp(o,res.error)}
      }
      t._sp()
    }
    if(batch.ready)batch.ready.then(inst);else inst(batch)
    if(df&&batch.transferStarted)batch.transferStarted.then(()=>{t.wake();t._sp()})
    if(df&&batch.transferred)batch.transferred.then(r=>{for(const e of es)t._rsw(e,r);t.wake()})
    batch.completion.then(r=>{
      --t.surfacePendingUploads
      for(const e of es){
        e.uploadPending=false;t._rsw(e,e.available?r:null)
        if(!e.handle||t.surfaceLost||e.epoch!==t.surfaceEpoch)t._dse(e)
        else if(e.state!=='retiring'&&e.state!=='retireQueued'){
          e.state='resident'
          if(t.destroyed||!(e.poolOwned?e._pa:(e.pins.size>0||!!t.idleGpuAssets?.has(e))))t._rse(e)
        }
      }
      if(t.destroyed)t._fsd();t.wake();t.finishDestroy()
    },err=>{--t.surfacePendingUploads;t.failure=err;t.finishDestroy()})
    t._sp()
  },
  _rsw(e,r){
    this.surfaceWorkBytes-=e.workspace;e.workspace=0
    if(e.metric&&r?.reason==='fence'&&r.epoch===e.epoch&&e.epoch===this.surfaceEpoch&&
        !this.destroyed&&!this.surfaceLost&&e.payloadPlan?.state==='preparing')e.payload?.release?.(true)
    else e.payload?.release?.()
    e.payload=null
    if(e.payloadPlan){const pl=e.payloadPlan;e.payloadPlan=null;--pl._al;this._clp(pl)}
  },
  _dse(e){
    const t=this;if(e.producer||e.uploadPending||e.handle)return
    t._rig(e)
    if(e.poolOwned)t._pte.delete(e)
    if(e.queueIndex>=0)(e.state==='prepared'?t.surfaceUploads:e.state==='retireQueued'?t.surfaceRetirements:e.poolOwned?t._pw:t.surfaceWork).remove(e)
    if(t.gpuEntries.get(e.descriptor.identity)===e){
      t.gpuEntries.delete(e.descriptor.identity);t.gpuBytes-=e.descriptor.bytes;++t._sv
      if(e.descriptor.kind==='texture')t.gpuTextureBytes-=e.descriptor.bytes
      if(e.poolOwned)t.poolTextureBytes-=e.descriptor.bytes
    }
    if(e.metric){t.surfaceMetricBytes-=e.metric.byteLength;e.metric=null}
    e.state='released'
    if(e.poolOwned&&e._prr){const rs=e._prr;e._prr=null;for(const r of rs)r()}
  },
  _rse(e){
    const t=this
    if((!e.poolOwned&&e.pins.size)||e.state==='retiring'||e.state==='retireQueued')return
    if(!e.poolOwned){t._pase(e);if(e.pins.size)return}
    if(e.producer){e.producer.cancel();return}
    if(!e.handle){if(e.uploadPending)return;t._rsw(e);t._dse(e);return}
    e.state='retireQueued';e.available=false;t.surfaceRetirements.add(e)
    const w=t.surfaceStage
    if(w&&w.state==='waiting'&&w.resourceNames.get(e.descriptor.key)?.descriptor.identity===e.descriptor.identity)++t._sv
    if(t.destroyed&&t.surfaceRetirements.length>=t.maximumUploadBatch){
      if(!t.renderHAL.canRetire())t.renderHAL.finishPending('destroy');t._rsb()
    }
  },
  _rsb(){
    const t=this,lim=t.destroyed?t.maximumUploadBatch:_mn(t.maximumUploadBatch,4),es=[]
    while(es.length<lim&&t.surfaceRetirements.length){const e=t.surfaceRetirements.peek();t.surfaceRetirements.remove(e);es.push(e)}
    if(!es.length)return
    let comp
    try{comp=t.renderHAL.retire(es.map(e=>e.handle),t.destroyed?Infinity:lim)}
    catch(err){for(const e of es)t.surfaceRetirements.add(e);if(err.code==='gpu_capacity'){t._sp();return}t.failure=err;return}
    if(!comp){for(const e of es)t.surfaceRetirements.add(e);return}
    for(const e of es)e.state='retiring';++t.surfacePendingRetirements
    comp.then(()=>{
      --t.surfacePendingRetirements
      for(const e of es){if(e.poolOwned&&e.handle)t.poolTextureByHandle.delete(e.handle);e.handle=null;t._dse(e)}
      t.wake();t.finishDestroy()
    },err=>{--t.surfacePendingRetirements;t.failure=err;t.finishDestroy()})
    t._sp()
  },
  _stp(){if(this._csp)this._csp();this._csp=null},
  _sp(){
    const t=this
    if(t._csp!==null||t.destroyed||t.surfaceLost||!t.renderHAL.hasPollableCompletion())return
    const poll=()=>{t._csp=null;try{t.renderHAL.poll()}catch(e){t.failure=e;t.destroy().catch(()=>{})}t.wake();t._sp()}
    // A handoff waiting for retirement credits has no new surface to
    // present yet. Poll its fences like upload validation, without tying
    // each bounded retirement batch to another animation frame.
    const waiting=t.surfacePendingRetirements&&t.surfaceStage?.state==='waiting'&&!t.interactionActive
    if(t.renderHAL.validating||waiting){const id=t.tasks.platform.setTimer(poll,2);t._csp=()=>t.tasks.platform.clearTimer(id)}
    else{const f=t.tasks.scheduleFrame(poll);t._csp=()=>t.tasks.cancelFrame(f)}
  },
  _rd(plan){
    const p=this
    if(plan.resolveTask||plan.state!=='preparing')return
    plan.resolved=[];plan.visible=[]
    p._planWork(plan,'resolveTask',(function*(){
      const res=n=>{const e=plan.pinnedByName.get(n);if(!e||!e.available||!e.pins.has(plan))throw Error('Cut lost GPU resource');return e}
      const uPos=df?(n,h)=>plan.pinnedByName.get(n)?.handle===h:null
      const dyn=!!plan.spec.dynamicBindings,late=dyn&&plan.spec[resolveQuadrant]
      const liveP=h=>{const e=h&&p.poolTextureByHandle.get(h);return!!(e&&e.available&&e.epoch===p.surfaceEpoch)}
      const resB=(b,d,q)=>{
        if(late){const v=late(d,q);if(!liveP(v.texture))throw Error('Cut lost GPU resource');return v}
        if(dyn){
          const ph=b.handle||(p.poolTextureByHandle.has(b.texture)?b.texture:null)
          if(liveP(ph))return b.texture===ph?b:_fr({...b,texture:ph})
          if(typeof plan.spec.fallbackBinding==='function'){
            const fb=plan.spec.fallbackBinding(_fr({...d}),q)
            if(fb&&liveP(fb.handle))return _fr({...fb,texture:fb.handle})
          }
          if(ph)throw Error('Cut lost GPU resource')
        }
        return _fr({...b,texture:res(b.texture).handle})
      }
      const mkBs=(v,d)=>{const bs=[resB(v[0],d,0),resB(v[1],d,1),resB(v[2],d,2),resB(v[3],d,3)];return dyn?bs:_fr(bs)}
      for(const d of plan.draws){
        const pos=res(d.positions),bounds=plan.spec.fragmentBounds&&plan.spec.fragmentBounds(pos.metric,d.origin)
        const bindings=d.terrainOnly?null:mkBs(d.bindings,d),previous=dyn?null:(d.previous&&mkBs(d.previous,d))
        d.anchorOrigin=d.origin;d.origin=d.anchorOrigin.slice();d.bounds=bounds
        d.positionsKey=d.positions;d.positions=pos.handle
        d.uv=res(d.uv).handle;d.cell=res(d.cell).handle;d.indices=res(d.indices).handle
        d.bindings=bindings;d.previous=previous
        if(p.renderHAL.prepareDraw&&p.renderHAL.prepareDraw(d,d.positionsKey,uPos))plan.ownsDrawState=true
        plan.resolved.push(d);yield
      }
    })(),'surface-resolve',()=>{
      plan.draws=null
      if(plan.state==='preparing'){plan.state='ready';p.notifySurface('ready')}
    })
  },
  renderFrame(f){
    const t=this;if(!t.renderHAL||t.destroyed||t.surfaceLost)return false
    t.renderHAL.poll(!df||t._csp===null);if(t.surfaceLost)return false
    let st=t.surfaceStage
    if(st?.root&&st.state==='ready'&&t.rootCut&&t.displayedCut!==t.rootCut&&
        st.spec.source===t.rootCut.spec.source&&st.spec.images!==t.rootCut.spec.images){
      t._rr=st;t.surfaceStage=null;++t._sv;st.resolve(st.spec.id);st=null;t.wake()
    }
    let nx=st&&st.state==='ready'?st:t.displayedCut
    if(nx&&!covers(nx.spec,f,nx===t.surfaceStage)){
      if(nx===t.surfaceStage){
        ++t.surfaceMetrics.obsoleteProjectionStages;t.cancelSurfacePlan(nx);nx=t.displayedCut
        if(nx&&!covers(nx.spec,f,false))nx=t.rootCut
      }else nx=t.rootCut
    }
    if(!nx)return false
    const oldP=nx.spec.viewRestricted&&nx.spec.viewVersion!==f.viewVersion
    const pPan=df&&oldP&&f.reprojectsPan&&f.reprojectsPan(nx.spec)
    let mix=1
    if(nx.spec.fade&&_if(f.time)){
      if(nx.fadeStart===undefined)nx.fadeStart=f.time
      mix=_mn(1,_mx(0,(f.time-nx.fadeStart)/FADE_MS))
    }
    t.fading=mix<1
    const draws=nx.visible
    let visible=0
    for(let i=0;i<nx.resolved.length;++i){
      const d=nx.resolved[i]
      // Keep the complete horizon resident. Only the current camera and
      // the actual mesh bounds can reject a ring draw, never its old flag.
      if(!nx.root&&(d.baseRing?f.intersectsBounds&&!f.intersectsBounds(d.bounds):f.visible&&!f.visible(d)))continue
      for(let a=0;a<3;++a)d.origin[a]=d.anchorOrigin[a]-(f.eyeOrigin?f.eyeOrigin[a]:0)
      if(nx.spec.fade&&d.previous)d.mix=mix
      draws[visible++]=d
    }
    draws.length=visible
    let bEnd=t.fading?nx.fadeStart+FADE_MS:0
    if(typeof f.resolveBindings==='function'){
      const bs=f.resolveBindings(nx,f,draws)
      if(bs===true){t.fading=true;if(_if(f.time))bEnd=_mx(bEnd,f.time+FADE_MS)}
      else if(bs&&typeof bs==='object'){
        if(bs.fading)t.fading=true
        if(_if(bs.blendEnd))bEnd=_mx(bEnd,bs.blendEnd)
        else if(bs.fading&&_if(f.time))bEnd=_mx(bEnd,f.time+FADE_MS)
      }
    }
    if(!t.renderHAL.drawBatch({...f,draws,blendEnd:bEnd}))return false
    if(df)t.lastPaintedCut=nx
    t.lastDrawCount=draws.length;if(pPan)++t.surfaceMetrics.projectedPanFrames
    if(nx!==t.displayedCut){
      const old=t.displayedCut,pRt=t.rootCut
      if(pPan)++t.surfaceMetrics.projectedPanPublications
      if(old&&old!==pRt&&nx===pRt)++t.surfaceMetrics.projectionFallbacks
      t.displayedCut=nx;nx.state='displayed';++t.surfaceMetrics.cutsPublished
      const ho=!nx.root&&t._rr&&nx.spec.images===t._rr.spec.images
      if(ho){t.rootCut=t._rr;t.rootCut.state='displayed';t._rr=null;++t._sv}
      else if(nx.root)t.rootCut=nx
      if(nx===t.surfaceStage){t.surfaceStage=null;nx.resolve(nx.spec.id)}
      if(old&&old!==t.rootCut)t.cancelSurfacePlan(old)
      if((nx.root||ho)&&pRt&&pRt!==old&&pRt!==nx)t.cancelSurfacePlan(pRt)
      t.wake()
    }
    return true
  },
  _fsp(pl,err){
    if(pl.state==='cancelled'||pl.state==='closed')return
    ++this.surfaceMetrics.surfaceFailures
    pl.reject(err);this.cancelSurfacePlan(pl)
  },
  cancelSurfacePlan(pl){
    const p=this;if(pl.state==='cancelled'||pl.state==='closed')return
    pl.state='cancelled';pl.reject(abortError())
    if(p._rr===pl){p._rr=null;++p._sv}
    if(p.surfaceStage===pl){if(df&&p.renderHAL.interruptUploadGroup)p.renderHAL.interruptUploadGroup();p.surfaceStage=null}
    pl.task?.cancel();pl.resolveTask?.cancel();pl.audit?.cancel()
    if(pl._ub){p.gpuBytes-=pl._ub;pl._ub=0}
    if(pl._ut){p.gpuTextureBytes-=pl._ut;pl._ut=0}
    const cl=(function*(){
      if(pl.ownsDrawState)for(const d of pl.resolved){p.renderHAL.releaseDraw(d);yield}
      if(!pl.pinnedByName)return
      let skipped=0
      for(const e of pl.pinnedByName.values()){
        // Admission may have been cancelled between any two pins.
        if(!e.pins){if(++skipped%RB===0)yield;continue}
        e.pins.delete(pl);pl.pinnedByName.delete(e.descriptor.key)
        if(!e.poolOwned&&!e.pins.size){
          const isrc=e.descriptor.imageSource,ret=e.descriptor.kind==='texture'?p.retainTextures:p.retainGeometry
          if(ret&&e.available&&(!isrc||p.sources.has(isrc))&&p.sources.has(pl.spec.source)&&!p.destroyed&&!p.surfaceLost&&
              (e.descriptor.kind!=='buffer'||p.gpuBytes-p.gpuTextureBytes-p.gpuFeedbackBytes<=_mn(p.maximumGeometryBytes,12*1048576))){
            e.cacheOwner=pl.spec.source;if(e.descriptor.prepare!==null)e.descriptor={...e.descriptor,prepare:null}
            p.idleGpuAssets.add(e);++p._sv
          }else p._rse(e)
        }
        yield
      }
      if(skipped)pl.pinnedByName.clear()
    })()
    ++p.surfacePlanning
    const task=p.tasks.runBackground({[Symbol.iterator](){return this},next:()=>cl.next(),return:()=>cl.next()},'surface-release')
    const fin=err=>{--p.surfacePlanning;if(err&&err.name!=='AbortError')p.failure=err;pl._rc=true;p._clp(pl);p.wake();p.finishDestroy()}
    task.promise.then(()=>fin(),fin)
  },
  _clp(pl){
    if(!pl._rc||pl._ap||pl._al||pl.task||pl.resolveTask||pl.audit||pl.releaseCalled)return
    pl.releaseCalled=true;pl.state='closed';if(this.destroyed)this._fsd();++this.surfaceClosures
    const fin=err=>{
      if(err)this.failure=err;for(const l of pl.cpuAssets)l.release()
      pl.cpuAssets=[];--this.surfaceClosures;this.surfacePlans.delete(pl);this._rsl();this.finishDestroy()
    }
    _pr().then(()=>typeof pl.spec.release==='function'?pl.spec.release():undefined).then(()=>fin(),fin)
  },
  releaseSurfaceSource(src){
    const t=this
    if(t._rr&&(t._rr.spec.source===src||t._rr.spec.images===src))t.cancelSurfacePlan(t._rr)
    if(t.idleGpuAssets)for(const e of t.idleGpuAssets)if(e.cacheOwner===src||e.descriptor.imageSource===src){t._rig(e);t._rse(e)}
    if(t.surfaceStage&&(t.surfaceStage.spec.source===src||t.surfaceStage.rows.some(r=>r.descriptor.imageSource===src)))t.cancelSurfacePlan(t.surfaceStage)
    for(const e of[...t._pte])if(e._ps===src||e.descriptor.imageSource===src){e._pa=false;t._fpt(e,abortError());t._rse(e)}
  },
  _scc(ev){
    const t=this;t.surfaceLost=ev.lost;t.surfaceEpoch=ev.epoch
    if(ev.lost){
      t._rsl(abortError());t._stp();t.lastPaintedCut=t.displayedCut=t.rootCut=t._rr=null
      for(const pl of[...t.surfacePlans])t.cancelSurfacePlan(pl)
      for(const e of[...t._pte]){
        e._pa=false;t._fpt(e,abortError());e.producer?.cancel()
        if(e.handle)t.poolTextureByHandle.delete(e.handle)
        if(e._prr){const rs=e._prr;e._prr=null;for(const r of rs)r()}
      }
      t.poolTextureByHandle.clear()
      for(const e of[...t.gpuEntries.values()]){
        e.handle=null;e.available=false;if(!e.uploadPending&&!e.producer){t._rsw(e);t._dse(e)}
      }
    }
    t.notifySurface(t.surfaceLost?'lost':'restored');t.wake();t.finishDestroy()
  },
  destroySurfaces(){
    const t=this;t._rsl(abortError());t._sl.clear();if(!t.renderHAL)return
    t._stp();t.lastPaintedCut=t.displayedCut=t.rootCut=t._rr=null
    if(t.idleGpuAssets){for(const e of t.idleGpuAssets)t._rse(e);t.idleGpuAssets.clear()}
    for(const pl of[...t.surfacePlans])t.cancelSurfacePlan(pl)
    for(const e of[...t._pte]){e._pa=false;t._fpt(e,abortError());t._rse(e)}
    t.renderHAL.finishPending('destroy');t._fsd()
  },
  _fsd(){
    const t=this
    while(t.surfaceRetirements.length){
      if(!t.renderHAL.canRetire())t.renderHAL.finishPending('destroy')
      const b=t.surfaceRetirements.length;t._rsb()
      if(t.surfaceRetirements.length>=b)break
    }
    t.renderHAL.finishPending('destroy')
  },
  finishSurfaceDestroy(){
    const t=this;if(!t.renderHAL||t._sd)return true
    if(t.surfacePlanning||t.surfacePreparing||t.surfaceClosures||t.surfacePendingUploads||t.surfacePendingRetirements||
        t.gpuEntries.size||t.surfacePlans.size||t._pte.size||t.poolTextureByHandle.size)return false
    t.renderHAL.destroy();t._sd=true;if(t._us)t._us();return true
  },
  surfaceStats(){
    const t=this
    return{...t.surfaceMetrics,gpuBytes:t.gpuBytes,gpuTextureBytes:t.gpuTextureBytes,poolTextureBytes:t.poolTextureBytes,
      poolTextures:t._pte.size,gpuFeedbackBytes:t.gpuFeedbackBytes,
      gpuGeometryBytes:t.gpuBytes-t.gpuTextureBytes-t.gpuFeedbackBytes,maximumSurfaceGpuBytes:t.maximumSurfaceGpuBytes,
      gpuEntries:t.gpuEntries.size,surfaceMetricBytes:t.surfaceMetricBytes,surfaceWorkBytes:t.surfaceWorkBytes,
      surfacePreparing:t.surfacePreparing,surfacePlanning:t.surfacePlanning,surfaceClosures:t.surfaceClosures,
      surfacePlans:t.surfacePlans.size,surfacePendingUploads:t.surfacePendingUploads,surfacePendingRetirements:t.surfacePendingRetirements,
      displayedCut:t.displayedCut&&t.displayedCut.spec.id,stagingCut:t.surfaceStage&&t.surfaceStage.spec.id,
      stagingReady:!!t.surfaceStage&&t.surfaceStage.state==='ready',surfaceLost:t.surfaceLost}
  }
}

module.exports={surfaceMethods,surfaceBuffer,surfaceImage,covers,resolveQuadrant}
