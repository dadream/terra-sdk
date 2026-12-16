'use strict'
const{max:_mx,min:_mn}=Math,{isFinite:_if,isInteger:_ii,isSafeInteger:_is}=Number,{isArray:_ia}=Array,{freeze:_fr,assign:_oa}=Object,_pr=v=>Promise.resolve(v)

const{RequestQueue}=require('./request_queue')
const{abortError}=require('../transport/hal_response')
const{imageLimits}=require('../imagery/image_decode_budget')
const{rgbaBytes}=require('../imagery/texture_bytes')
const{sameOrbit,orientationDistance}=require('../camera/orbit_coverage')

const RB=8,FADE_MS=150,EVICT_MS=1000/60,BUFS=['positions','uv','cell','indices']
const sharedB=new WeakSet(),resTex=new WeakMap(),sRows=new WeakMap()
const df=typeof TERRA_DESKTOP_WEB==='undefined'||TERRA_DESKTOP_WEB

const covers=(s,f,rt,st)=>{
  const fi=f.flightImages
  return!s.viewRestricted||s.viewVersion===f.viewVersion||
    (fi&&s.images===fi&&rt&&rt.spec.images===fi)||
    (f.reusesProjection&&f.reusesProjection(s,st))
}
const surfaceBinding=(texture,rect)=>{const b=_fr({texture,rect:_fr(rect)});sharedB.add(b);return b}
const surfaceBuffer=v=>{const p=_fr(v);sRows.set(p,null);return p}
const surfaceImage=v=>{const r=v.imageRequest;_fr(r.limits);_fr(r);sRows.set(v,null);return _fr(v)}
const snapB=b=>sharedB.has(b)?b:_fr({...b,rect:_fr(Array.from(b.rect))})
const sameB=(v,s)=>s&&v[0]===s[0]&&v[1]===s[1]&&v[2]===s[2]&&v[3]===s[3]
const resEnt=(e,ep)=>e&&e.available&&e.state==='resident'&&e.epoch===ep
const resChg=()=>_oa(Error('residency changed'),{code:'surface_residency_changed'})
const capErr=m=>_oa(Error(m),{code:'gpu_capacity',retryable:true})
const named=v=>typeof v==='string'&&v.length>0&&v.length<=1024
const skey=(s,n)=>s.id+'/'+n
const upW=d=>d.kind==='texture'?(d.mipmaps?4:2)*_mx(1,Math.ceil(((d.width||256)*(d.height||256))/65536)):1

const mkImg=(p,v,ws)=>{
  if(!v.imageRequest)return{ir:null,isig:null,iwb:0,inp:null}
  if(!p.imageDecoder||(v.kind!==undefined&&v.kind!=='texture'))throw Error('ImageDecodeHAL required')
  const inp=p.prepareInput(v.imageRequest),lim=imageLimits(v.imageRequest.limits)
  if(lim.maximumBytes!==inp.options.maxBytes||lim.expectedWidth!==v.width||lim.expectedHeight!==v.height)throw Error('Texture limits mismatch')
  const iwb=p.checkedQuote(p.imageDecoder.maximumQuote(lim)).workBytes
  if(!p.canReserveInputWorkspace(ws+iwb+inp.workspaceBytes))throw capErr('Image continuation exceeds input')
  const ir=_fr({...v.imageRequest,...inp.options,limits:lim})
  return{ir,isig:[ir.source.id,ir.key,inp.signature,lim],iwb,inp}
}
const addEnt=(p,row,prio)=>{
  const e={...row,serial:p.nextSerial(),priority:prio,queueIndex:-1,state:'queued',pins:new Set(),
    epoch:p.surfaceEpoch,handle:null,payload:null,producer:null,workspace:0,available:false,uploadPending:false}
  p.gpuEntries.set(row.descriptor.identity,e);if(row.descriptor.kind==='texture')p._gte?.add(e);++p._sv;return e
}
const clrFl=p=>{if(!p.flightCut)return;const c=p.flightCut;p.flightCut=null;++p._sv;p.cancelSurfacePlan(c)}
const clrOrb=(p,c=p.orbitCuts.at(-1))=>{
  if(!c)return;const i=p.orbitCuts.indexOf(c);if(i<0)return
  p.orbitCuts.splice(i,1);++p._sv;p.cancelSurfacePlan(c)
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
      idleGpuAssets:rg||rt?new Set():null,idleGpuTextures:df&&rt?new Set():null,_gte:df&&rt?new Set():null,
      gpuEntries:new Map(),surfacePlans:new Set(),surfaceWork:new RequestQueue(),_pw:new RequestQueue(),surfaceUploads:new RequestQueue(),surfaceRetirements:new RequestQueue(),
      _pte:new Set(),poolTextureByHandle:new Map(),poolTextureBytes:0,_ucw:0,
      surfaceStage:null,displayedCut:null,rootCut:null,_rr:null,_csp:null,_ssw:new Set(),
      surfaceMetricBytes:0,gpuBytes:0,gpuFeedbackBytes:0,surfaceWorkBytes:0,surfacePendingUploads:0,surfacePendingRetirements:0,
      surfacePreparing:0,surfacePlanning:0,surfaceClosures:0,_sv:0,surfaceEpoch:h?h.stats().epoch:0,
      surfaceLost:false,_sd:!h,surfaceBridge:false,_sl:new Set(),
      surfaceMetrics:{geometryCacheHits:0,geometryCacheEvictions:0,textureCacheHits:0,textureCacheEvictions:0,
        peakGpuBytes:0,peakSurfaceWorkBytes:0,cutsPublished:0,rootBridges:0,surfaceFailures:0,
        projectedPanFrames:0,projectedPanPublications:0,projectionFallbacks:0,obsoleteProjectionStages:0,surfaceSlotWaits:0,peakUploadBatchWeight:0}})
    if(df)_oa(this,{maximumSurfacePreparations:mpr,flightCut:null,orbitCuts:[],_srg:0,_srp:null})
    if(h)this._us=h.onContextChange(ev=>this._scc(ev))
  },
  onSurfaceChange(fn){
    if(typeof fn!=='function'||this.destroyed)throw Error('Invalid listener')
    this._sl.add(fn);return()=>this._sl.delete(fn)
  },
  notifySurface(k){for(const fn of this._sl)fn(k,this.surfaceEpoch)},
  primeTexture(src,tex){
    if(!df||!this.retainTextures||this.surfaceLost||this.destroyed||this.surfacePlans.size+1>=this.maximumSurfacePlans)return null
    return this.stageCut({id:tex.key,source:src,resources:[tex],draws:[]},{priority:-1,warmTexture:true})
  },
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
  poolTextureEntry(h){return this.poolTextureByHandle.get(h)||null},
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
    const e={descriptor:fd,signature:null,serial:ser,priority:prio,queueIndex:-1,state:'queued',pins:new Set(),
      epoch:t.surfaceEpoch,handle:null,payload:null,producer:null,workspace:0,available:false,uploadPending:false,
      poolOwned:true,_pa:true,_ps:psrc,_pr:pr,_pj:pj,_prr:null}
    t.gpuBytes+=bytes;t.gpuTextureBytes+=bytes;t.poolTextureBytes+=bytes
    t.surfaceMetrics.peakGpuBytes=_mx(t.surfaceMetrics.peakGpuBytes,t.gpuBytes)
    t.gpuEntries.set(id,e);t._pte.add(e);++t._sv;t._pw.add(e);t.wake()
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
    if(!h)return _pr()
    const e=this.poolTextureByHandle.get(h);if(!e)return _pr()
    if(b!==undefined&&b!==e.descriptor.bytes)throw Error('Pool byte mismatch')
    e._pa=false
    if(e.state==='released'||this.surfaceLost||e.epoch!==this.surfaceEpoch){this.poolTextureByHandle.delete(h);return _pr()}
    const p=new Promise(r=>{(e._prr||(e._prr=[])).push(r)})
    this._rse(e);if(this.destroyed)this._fsd();this.wake();return p
  },
  rootForImages(im){return this._rr&&this._rr.spec.images===im?this._rr:this.rootCut},
  releaseZoomCover(){if(df&&this.flightCut?.zoomCover)clrFl(this)},
  releaseOrbitCover(){if(df)while(this.orbitCuts.length)clrOrb(this)},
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
  stageCut(spec,{root=false,priority:prio=0,ownsDraws=false,warmTexture:wt=false}={}){
    const p=this
    if(p.destroyed||!p.renderHAL)throw Error('Surface unavailable')
    if(!spec||!named(spec.id)||!p.sources.has(spec.source)||!_ia(spec.resources)||!spec.resources.length||
        spec.resources.length>p.maximumSurfaceEntries||!_ia(spec.draws)||spec.draws.length>32768||!_if(prio)||
        (wt?root||spec.draws.length||spec.resources.length!==1||!spec.resources[0]?.imageRequest:!p.validateCut(spec)))
      throw Error('A complete closed cut is required')
    if(!wt&&p.surfaceStage)p.cancelSurfacePlan(p.surfaceStage)
    if(root&&p._rr)p.cancelSurfacePlan(p._rr)
    if(df&&p.surfacePlans.size>=p.maximumSurfacePlans&&p.orbitCuts.length)clrOrb(p)
    if(p.surfacePlans.size>=p.maximumSurfacePlans){
      const err=capErr('Cut metadata full')
      if([...p.surfacePlans].some(x=>x.state==='cancelled'||x.state==='closed'||x.warmTexture))err.code='surface_plan_pending'
      throw err
    }
    const plan={spec,root,priority:prio,state:'planning',rows:[],draws:[],bytes:0,textureBytes:0,pending:0,_ap:0,
      _et:null,_ec:false,cpuAssets:p.borrowCpuAssets(spec.cpuAssets||[]),_al:0,
      pinnedByName:new Map(),releaseCalled:false,_rc:false,version:-1,warmTexture:wt}
    plan.promise=new Promise((y,n)=>{plan.resolve=y;plan.reject=n})
    p.surfacePlans.add(plan);if(!wt)p.surfaceStage=plan;++p.surfacePlanning
    plan.task=p.tasks.runBackground((function*(){
      const seen=new Map();let rr=0
      for(const v of spec.resources){
        if(!v||!named(v.key)||seen.has(v.key)||!['buffer','texture'].includes(v.kind)||
            !_is(v.bytes)||v.bytes<1||v.bytes>p.maximumSurfaceGpuBytes||
            (typeof v.prepare!=='function')===!v.imageRequest)throw Error('Invalid resource producer')
        if(v.kind==='buffer'&&!['vertex','index'].includes(v.target))throw Error('Invalid buffer target')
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
          const sig=JSON.stringify([v.kind,v.target,v.bytes,v.width,v.height,!!v.mipmaps,ws,nb,isig,isrc&&isrc.id])
          row={descriptor:desc,signature:sig}
          if(df&&ch!==undefined){row.source=spec.source;row.input=inp;sRows.set(v,row)}
        }
        const{descriptor:desc,signature:sig}=row,ex=p.gpuEntries.get(desc.identity)
        if(ex&&ex.signature!==sig)throw Error('GPU identity changed')
        plan.rows.push(row);seen.set(v.key,row);plan.bytes+=desc.bytes
        if(desc.kind==='texture')plan.textureBytes+=desc.bytes
        if(ch!==row||!resEnt(ex,p.surfaceEpoch)||++rr===RB){rr=0;yield}
      }
      if(rr)yield
      const snapBs=vals=>{
        let ru=ownsDraws
        for(const b of vals){
          const pb=spec.dynamicBindings&&b&&(p.poolTextureByHandle.has(b.handle||b.texture)||typeof spec.fallbackBinding==='function')
          if(!b||(!seen.has(b.texture)&&!pb)||!b.rect||b.rect.length!==4)throw Error('Undeclared texture')
          if(ru&&!sharedB.has(b))ru=false
        }
        return _fr(ru?vals:vals.map(snapB))
      }
      let lastB,cd=0
      for(const d of spec.draws){
        for(const n of BUFS)if(!d||!seen.has(d[n]))throw Error('Undeclared buffer')
        const{bindings:vals,previous:prev}=d
        if(!_ia(vals)||vals.length!==4||(prev&&(!_ia(prev)||prev.length!==4)))throw Error('Four bindings required')
        const bs=df&&sameB(vals,lastB)?lastB:snapBs(vals)
        if(df)lastB=bs
        const bef=df&&prev===vals?bs:prev&&snapBs(prev)
        const org=ownsDraws&&_ia(d.origin)&&Object.isFrozen(d.origin)?d.origin:_fr(Array.from(d.origin||[]))
        const sn=ownsDraws?d:{...d}
        sn.origin=org;sn.bindings=bs;sn.previous=bef
        plan.draws.push(_fr(sn))
        if(!ownsDraws||++cd===RB){cd=0;yield}
      }
      plan.resourceNames=seen;plan.state='waiting'
      if(!wt)p._asp(plan)
    })())
    plan.task.promise.then(()=>{
      --p.surfacePlanning;plan.task=null
      if(wt&&plan.state==='waiting')p._awt(plan)
      p.wake();p.finishDestroy()
    },err=>{
      --p.surfacePlanning;plan.task=null
      if(plan.state!=='cancelled')p._fsp(plan,err)
      p._clp(plan);p.finishDestroy()
    })
    return{promise:plan.promise,cancel:()=>{if(plan!==p.displayedCut&&plan!==p.rootCut)p.cancelSurfacePlan(plan)}}
  },
  _awt(plan){
    const t=this,row=plan.rows[0],d=row.descriptor
    if(t.destroyed||t.surfaceLost||t.surfaceStage?.state==='admitting'||!t.sources.has(plan.spec.source)||
        !t.sources.has(d.imageSource)||t.gpuEntries.has(d.identity)||t.gpuEntries.size>=t.maximumSurfaceEntries||
        t.gpuBytes+d.bytes>t.maximumGpuBytes||t.gpuBytes-t.gpuFeedbackBytes+d.bytes>t.maximumSurfaceGpuBytes||
        t.gpuTextureBytes+d.bytes>t.maximumTextureBytes){plan.resolve(null);t.cancelSurfacePlan(plan);return}
    t.gpuBytes+=d.bytes;t.gpuTextureBytes+=d.bytes
    t.surfaceMetrics.peakGpuBytes=_mx(t.surfaceMetrics.peakGpuBytes,t.gpuBytes)
    const e=addEnt(t,row,plan.priority);plan.state='preparing';t._pse(plan,e,row);t.surfaceWork.add(e)
  },
  _asp(plan){
    if(plan.audit||plan.state!=='waiting'||this.destroyed||this.surfaceLost)return
    const p=this,ver=p._sv;++p.surfacePlanning
    plan.audit=p.tasks.runBackground((function*(){
      const rt=plan.root?p.rootCut:p.rootForImages(plan.spec.images),dsp=p.displayedCut,ho=rt&&rt===p._rr
      let bytes=rt?rt.bytes:0,tex=rt?rt.textureBytes:0,cnt=rt?rt.rows.length:0
      const dc=!ho&&dsp&&dsp!==rt?dsp.admission.coverage:null
      let dB=dc?dc.bytes-bytes:0,dT=dc?dc.textures-tex:0,dC=dc?dc.count-cnt:0
      let mB=0,mC=0,mT=0,ret=false,vis=0
      for(const row of plan.rows){
        const d=row.descriptor,tb=d.kind==='texture'?d.bytes:0,e=p.gpuEntries.get(d.identity)
        if(plan.spec.residentOnly&&!resEnt(e,p.surfaceEpoch))throw resChg()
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
      let ev=[],dFl=false,dOrb=false,oPr=false
      if(p.idleGpuAssets){
        let totE=_mx(p.gpuBytes+mB-p.maximumGpuBytes,p.gpuBytes-p.gpuFeedbackBytes+mB-p.maximumSurfaceGpuBytes)
        let texE=p.gpuTextureBytes+mT-p.maximumTextureBytes
        let geoE=p.gpuBytes-p.gpuTextureBytes-p.gpuFeedbackBytes+mB-mT-p.maximumGeometryBytes
        let entE=p.gpuEntries.size+mC-p.maximumSurfaceEntries
        if(p.surfacePendingRetirements||p.surfaceRetirements.length){
          for(const e of p.gpuEntries.values()){
            if(totE<=0&&entE<=0&&geoE<=0&&texE<=0)break
            if(e.state==='retiring'||e.state==='retireQueued'){
              const d=e.descriptor
              if(!plan.resourceNames.has(d.key)||d.identity!==skey(plan.spec.source,d.key)){
                totE-=d.bytes;--entE;if(d.kind==='texture')texE-=d.bytes;else geoE-=d.bytes
              }
            }
            if(++vis%16===0)yield
          }
        }
        const need=()=>totE>0||entE>0||geoE>0||texE>0
        const sel=(e,out)=>{
          const isT=e.descriptor.kind==='texture',sz=e.descriptor.bytes
          if(totE<=0&&entE<=0&&(isT?texE:geoE)<=0)return
          out.push(e);totE-=sz;--entE;if(isT)texE-=sz;else geoE-=sz
        }
        const gPr=geoE>0&&totE<=0&&texE<=0&&entE<=0
        const keep=df&&(plan.spec.flightTransit||gPr)?[]:null,rf=p._srg-1
        for(const e of p.idleGpuAssets){
          if(!need())break
          if(!(e.cacheOwner===plan.spec.source&&plan.resourceNames.has(e.descriptor.key))){
            if(keep&&e.restingGeneration&&e.restingGeneration>=rf)keep.push(e);else sel(e,ev)
          }
          if(++vis%16===0)yield
        }
        if(keep?.length&&need()){
          const req=[]
          for(const e of keep){if(!need())break;sel(e,req);if(++vis%16===0)yield}
          if(req.length)ev=req.concat(ev)
        }
        if(df){dFl=p.flightCut&&need();oPr=!!p.orbitCuts.length&&need()}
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
      if(oPr){
        let xB=0,xT=0;const ex=new Set()
        for(const cv of p.orbitCuts)for(const e of cv.pinnedByName.values()){
          if(e.poolOwned)continue;const d=e.descriptor
          if(!e.pins.has(rt)&&!e.pins.has(dsp)&&!(plan.resourceNames.has(d.key)&&d.identity===skey(plan.spec.source,d.key))&&!ex.has(e)){
            ex.add(e);xB+=d.bytes;if(d.kind==='texture')xT+=d.bytes
          }
          if(++vis%16===0)yield
        }
        dOrb=exP(bytes+dB+xB,tex+dT+xT)||cnt+dC+ex.size>p.maximumSurfaceEntries
      }
      const br=exP(bytes+dB,tex+dT)||cnt+dC>p.maximumSurfaceEntries
      if(plan.spec.residentOnly&&(ev.length||dFl||dOrb||br))throw resChg()
      if(df&&plan.spec.preserveCoverage&&br)throw capErr('Coverage handoff exceeds GPU')
      plan.admission={eviction:ev,missingBytes:mB,missingTextures:mT,missingCount:mC,retiring:ret,coverage:{bytes,textures:tex,count:cnt},bridge:br}
      if(df){plan.admission.dropFlight=dFl;plan.admission.dropOrbit=dOrb}
      plan.version=ver
    })())
    plan.audit.promise.then(()=>{--p.surfacePlanning;plan.audit=null;p.wake();p.finishDestroy()},err=>{
      --p.surfacePlanning;plan.audit=null;if(plan.state!=='cancelled')p._fsp(plan,err);p._clp(plan);p.finishDestroy()
    })
  },
  surfaceAction(){
    const t=this
    if(!t.renderHAL||t.destroyed||t.surfaceLost)return null
    if(t.surfaceRetirements.length&&t.renderHAL.canRetire())return{kind:'surface-retire-batch'}
    if(t.surfaceUploads.length&&t.renderHAL.canUpload())return{kind:'surface-upload'}
    const q0=t.surfaceWork.peek(),q1=t._pw.peek()
    if(df&&t.renderHAL.collectingUploads&&!q0&&!q1&&!t.surfacePreparing&&!t.surfaceUploads.length)return{kind:'surface-validate-uploads'}
    for(const q of[q0,q1])if(q){
      const c=t._spc(q),cap=q.poolOwned&&t.terrainActive?t.inputCapacity()-_mn(6*1024*1024,t.inputCapacity()>>2):t.inputCapacity()
      if(c!==null&&t.inputBytes()+c<=cap)return{kind:'surface-prepare',entry:q}
      if(c!==null&&t.inputBytes()-t.surfaceWorkBytes+c>cap){
        if(t.canEvictLruFor(c,false))return{kind:'evict',entry:t.evictionCandidate()}
        const ce=t.idleCpuEviction();if(ce)return ce
        if(t.idleGpuAssets&&t.inputCapacity()<t.maximumInputBytes&&!t.surfacePendingRetirements&&!t.surfaceRetirements.length)
          for(const e of t.idleGpuAssets)if(e.metric)return{kind:'surface-evict',entry:e}
      }
    }
    const pl=t.surfaceStage,wa=pl&&pl.spec.arcLanding&&pl.spec.viewVersion!==t.frameViewVersion
    if(pl&&pl.state==='waiting'){
      if(pl.version!==t._sv)t._asp(pl)
      else if(pl.admission&&(!wa||(!pl.admission.missingCount&&!pl.admission.bridge&&!pl.admission.dropFlight&&!pl.admission.dropOrbit&&!pl.admission.eviction.length))){
        const ad=pl.admission
        if(df&&ad.dropFlight&&t.flightCut)return{kind:'surface-drop-flight'}
        if(df&&ad.dropOrbit&&t.orbitCuts.length){
          const cam=pl.spec.camera
          const cut=t.orbitCuts.reduce((a,b)=>sameOrbit(a.spec.camera,cam)&&(!sameOrbit(b.spec.camera,cam)||orientationDistance(a.spec.camera,cam)<orientationDistance(b.spec.camera,cam))?b:a)
          return{kind:'surface-drop-orbit',cut}
        }
        if(ad.bridge){
          const rep=pl.root&&t.rootCut&&t.displayedCut!==t.rootCut&&pl.spec.source===t.rootCut.spec.source&&pl.spec.images!==t.rootCut.spec.images
          if(rep||(t._rr&&!pl.root&&t._rr.spec.images===pl.spec.images))t._fsp(pl,capErr('Handoff exceeds GPU'))
          else if(!t.rootCut||t.rootCut===t.displayedCut)t._fsp(pl,capErr('No root bridge fits'))
          else if(!t.surfaceBridge){t.surfaceBridge=true;t.notifySurface('bridge')}
        }else if(!ad.retiring&&t.gpuBytes+ad.missingBytes<=t.maximumGpuBytes&&
            t.gpuBytes-t.gpuFeedbackBytes+ad.missingBytes<=t.maximumSurfaceGpuBytes&&
            t.gpuTextureBytes+ad.missingTextures<=t.maximumTextureBytes&&
            t.gpuBytes-t.gpuTextureBytes-t.gpuFeedbackBytes+ad.missingBytes-ad.missingTextures<=t.maximumGeometryBytes&&
            t.gpuEntries.size+ad.missingCount<=t.maximumSurfaceEntries)return{kind:'surface-admit',plan:pl}
        else if(ad.eviction.length){
          if(!pl.root&&t.displayedCut&&!pl._ec&&ad.eviction.length>t.maximumUploadBatch){
            if(pl._et===null)return{kind:'surface-confirm-eviction',plan:pl}
          }else return{kind:'surface-evict',entry:ad.eviction[ad.eviction.length-1],eviction:ad.eviction}
        }else if(!ad.retiring&&t.poolTextureBytes>0&&!t.surfacePendingRetirements&&!t.surfaceRetirements.length&&t._onPoolNeed){
          const nd=_mx(0,t.gpuBytes+ad.missingBytes-t.maximumGpuBytes,t.gpuBytes-t.gpuFeedbackBytes+ad.missingBytes-t.maximumSurfaceGpuBytes,t.gpuEntries.size+ad.missingCount>t.maximumSurfaceEntries?262144:0)
          if(nd>0)t._onPoolNeed(nd)
        }
      }
    }
    if((t.renderHAL.validating||q0||q1||t.surfaceUploads.length||t.surfaceRetirements.length||(pl&&pl.state==='waiting'&&!wa))&&t.renderHAL.needsBlockingCompletion())
      return{kind:'surface-pressure'}
    return null
  },
  _aig(e){this.idleGpuAssets.add(e);if(e.descriptor.kind==='texture')this.idleGpuTextures?.add(e)},
  _rig(e){if(!this.idleGpuAssets?.delete(e))return false;if(e.descriptor.kind==='texture')this.idleGpuTextures?.delete(e);return true},
  advanceSurface(a){
    const t=this,k=a.kind
    if(k==='surface-admit')t._adp(a.plan)
    else if(df&&k==='surface-drop-flight')clrFl(t)
    else if(df&&k==='surface-drop-orbit')clrOrb(t,a.cut)
    else if(k==='surface-prepare')t.prepareSurfaceEntry(a.entry)
    else if(df&&k==='surface-validate-uploads')t.renderHAL.flushUploadGroup(true)
    else if(k==='surface-confirm-eviction'){
      const pl=a.plan;pl._et=t.tasks.platform.setTimer(()=>{pl._et=null;pl._ec=true;t.wake()},EVICT_MS)
    }else if(k==='surface-evict'){
      const n=a.eviction?_mn(a.eviction.length,t.maximumUploadBatch):1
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
    plan.state='admitting';plan._ub=plan.admission.missingBytes;plan._ut=plan.admission.missingTextures
    p.gpuTextureBytes+=plan._ut;p.gpuBytes+=plan._ub
    p.surfaceMetrics.peakGpuBytes=_mx(p.surfaceMetrics.peakGpuBytes,p.gpuBytes);++p.surfacePlanning
    plan.task=p.tasks.runBackground((function*(){
      let rt=df&&plan.spec.fadeNewTexturesOnly,rr=0
      for(const row of plan.rows){
        let e=p.gpuEntries.get(row.descriptor.identity),res=resEnt(e,p.surfaceEpoch)
        if(plan.spec.residentOnly&&!res)throw resChg()
        if(rt&&row.descriptor.kind==='texture'&&(!e||!e.available||e.state!=='resident'))rt=false
        if(!e){e=addEnt(p,row,plan.priority);plan._ub-=row.descriptor.bytes;if(row.descriptor.kind==='texture')plan._ut-=row.descriptor.bytes}
        if(p._rig(e))++p.surfaceMetrics[e.descriptor.kind==='texture'?'textureCacheHits':'geometryCacheHits']
        p._pse(plan,e,row)
        if(!df||!res||++rr===RB){rr=0;yield}
      }
      if(rt)plan.skipFade=true
      plan.resourceNames=null;plan.state='preparing'
      if(!plan.pending){p._rd(plan);return}
      for(const e of plan.pinnedByName.values()){if(e.state==='queued'&&e.queueIndex<0)p.surfaceWork.add(e);yield}
    })())
    plan.task.promise.then(()=>{--p.surfacePlanning;plan.task=null;p.wake();p.finishDestroy()},err=>{
      --p.surfacePlanning;plan.task=null;if(plan.state!=='cancelled')p._fsp(plan,err);p._clp(plan);p.finishDestroy()
    })
  },
  _pse(plan,e,row){
    const n=row.descriptor.key;if(plan.pinnedByName.has(n))return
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
    try{
      if(e.descriptor.imageRequest){
        const req=e.descriptor.imageRequest
        e.producer=t.requestImage({...req,priority:e.priority},true)
        const im=t.sources.get(req.source).images.get(req.key);if(im.state==='queued')t.admitImage(im)
      }else{
        const w=e.descriptor.prepare()
        e.producer=w&&typeof w.next==='function'?t.tasks.runBackground(w):w
        if(!e.producer?.promise||typeof e.producer.promise.then!=='function'||typeof e.producer.cancel!=='function')throw Error('Invalid preparation job')
      }
    }catch(err){t._spd(e,err);return}
    e.producer.promise.then(pay=>t._spd(e,null,e.descriptor.imageRequest?{image:pay,release:()=>pay.release()}:pay),err=>t._spd(e,err))
  },
  _spc(e){
    const req=e.descriptor.imageRequest
    if(!req)return!df||this.surfacePreparing<this.maximumSurfacePreparations?e.descriptor.workspaceBytes+(e.descriptor.nestedImageBytes||0):null
    const own=this.sources.get(req.source);if(!own)return e.descriptor.workspaceBytes
    const im=own.images.get(req.key);if(im&&im.state!=='queued')return e.descriptor.workspaceBytes
    if(!im&&this.imageEntries.size>=this.maximumImageEntries)return null
    const inp=own.entries.get(req.key),nr=!inp||inp.state==='queued'
    if(nr&&this.physicalInFlight>=this.maximumConcurrentRequests)return null
    if(!inp&&this.entries.size>=this.maximumEntries&&!this.lruHead)return null
    return e.descriptor.workspaceBytes+e.descriptor.imageWorkBytes+(nr?2*req.maxBytes:0)
  },
  *hasResidentCutResources(spec){
    let n=0
    for(const r of spec.resources){
      const e=this.gpuEntries.get(skey(spec.source,r.key))
      if(!resEnt(e,this.surfaceEpoch))return false
      const d=e.descriptor
      if(d.kind!==r.kind||d.bytes!==r.bytes||(r.imageRequest&&(d.imageRequest?.source!==r.imageRequest.source||d.imageRequest.url!==r.imageRequest.url)))return false
      if(++n%16===0)yield
    }
    return true
  },
  geometryMetric(src,n){const e=this.gpuEntries.get(skey(src,n));return e&&e.metric},
  _spd(e,err,pay){
    const t=this,pl=e.preparingPlan;e.preparingPlan=null
    if(pl){--pl._ap;t._clp(pl)}
    --t.surfacePreparing;e.producer=null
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
    const base=(t.tasks.workPriority||t.tasks.isPreviewActive?.())?4:8
    const maxW=_mn(base,t._ucw>0?_mx(4,Math.floor(1.5/t._ucw)):base)
    const es=[];let w=0
    while(es.length<t.maximumUploadBatch&&t.surfaceUploads.length&&t.renderHAL.canUpload(es.length+1)){
      const e=t.surfaceUploads.peek(),ew=upW(e.descriptor)
      if(es.length>0&&(w+ew>maxW||now()-t0>=1.5))break
      t.surfaceUploads.remove(e);es.push(e);w+=ew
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
    if(dt>0&&w>0){const s=dt/w;t._ucw=t._ucw>0?0.7*t._ucw+0.3*s:s}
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
    if(df&&batch.transferred)batch.transferred.then(()=>{for(const e of es)t._rsw(e);t.wake()})
    batch.completion.then(()=>{
      --t.surfacePendingUploads
      for(const e of es){
        e.uploadPending=false;t._rsw(e)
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
  _rsw(e){
    this.surfaceWorkBytes-=e.workspace;e.workspace=0
    if(e.payload?.release)e.payload.release();e.payload=null
    if(e.payloadPlan){const pl=e.payloadPlan;e.payloadPlan=null;--pl._al;this._clp(pl)}
  },
  _dse(e){
    const t=this;if(e.producer||e.uploadPending||e.handle)return
    t._rig(e);t._gte?.delete(e)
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
    const t=this,es=[]
    while(es.length<t.maximumUploadBatch&&t.surfaceRetirements.length){const e=t.surfaceRetirements.peek();t.surfaceRetirements.remove(e);es.push(e)}
    if(!es.length)return
    let comp
    try{comp=t.renderHAL.retire(es.map(e=>e.handle),t.destroyed?Infinity:t.maximumUploadBatch)}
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
    if(t.renderHAL.validating){const id=t.tasks.platform.setTimer(poll,2);t._csp=()=>t.tasks.platform.clearTimer(id)}
    else{const f=t.tasks.scheduleFrame(poll);t._csp=()=>t.tasks.cancelFrame(f)}
  },
  _rd(plan){
    const p=this
    if(plan.resolveTask||plan.state!=='preparing')return
    if(plan.warmTexture){plan.resolve(plan.spec.id);p.cancelSurfacePlan(plan);return}
    plan.resolved=[];plan.visible=[];++p.surfacePlanning
    plan.resolveTask=p.tasks.runBackground((function*(){
      const res=n=>{const e=plan.pinnedByName.get(n);if(!e||!e.available||!e.pins.has(plan))throw Error('Cut lost GPU resource');return e}
      const uPos=df?(n,h)=>plan.pinnedByName.get(n)?.handle===h:null
      const dyn=!!plan.spec.dynamicBindings,rBs=new WeakMap()
      const liveP=h=>{const e=h&&p.poolTextureByHandle.get(h);return!!(e&&e.available&&e.epoch===p.surfaceEpoch)}
      const resB=(b,d,q)=>{
        if(dyn){
          const ph=b.handle||(p.poolTextureByHandle.has(b.texture)?b.texture:null)
          if(liveP(ph))return _fr({...b,texture:ph})
          if(typeof plan.spec.fallbackBinding==='function'){
            const fb=plan.spec.fallbackBinding(d,q)
            if(fb&&liveP(fb.handle))return _fr({...fb,texture:fb.handle})
          }
          if(ph)throw Error('Cut lost GPU resource')
        }
        if(!sharedB.has(b))return _fr({...b,texture:res(b.texture).handle})
        let v=rBs.get(b)
        if(!v){
          const tx=res(b.texture)
          if(df&&p.retainTextures){
            let m=resTex.get(tx);if(!m)resTex.set(tx,m=new WeakMap())
            v=m.get(b);if(!v||v.texture!==tx.handle){v=_fr({texture:tx.handle,rect:b.rect});m.set(b,v)}
          }else v=_fr({texture:tx.handle,rect:b.rect})
          rBs.set(b,v)
        }
        return v
      }
      const mkBs=(vs,d)=>_fr(vs.map((b,q)=>resB(b,d,q)))
      let lastB,lastR
      for(const d of plan.draws){
        const pos=res(d.positions),bounds=plan.spec.fragmentBounds&&plan.spec.fragmentBounds(pos.metric,d.origin),vals=d.bindings
        if(!df||dyn||!sameB(vals,lastB)){lastB=vals;lastR=mkBs(vals,d)}
        const cur=dyn?Array.from(lastR):lastR
        const out={...d,bounds,positionsKey:d.positions,positions:pos.handle,uv:res(d.uv).handle,cell:res(d.cell).handle,
          indices:res(d.indices).handle,anchorOrigin:d.origin,origin:df?d.origin.slice():new Float64Array(d.origin),
          bindings:cur,previous:dyn?null:(df&&d.previous===vals?cur:d.previous&&mkBs(d.previous,d))}
        if(dyn&&_ia(d.subtiles))out.subtiles=d.subtiles.map(s=>{
          const b=liveP(s.texture)?{...s}:typeof plan.spec.fallbackSubtile==='function'?plan.spec.fallbackSubtile(d,s):null
          if(!b||!liveP(b.texture))throw Error('Cut lost GPU resource')
          if(d.oddSub)b.indices=out.indices
          return b
        })
        if(df&&!dyn)out.immutableBindings=true
        if(p.renderHAL.prepareDraw&&p.renderHAL.prepareDraw(out,d.positions,uPos))plan.ownsDrawState=true
        plan.resolved.push(out);yield
      }
    })())
    plan.resolveTask.promise.then(()=>{if(plan.state==='preparing'){plan.state='ready';p.notifySurface('ready')}},
      err=>{if(plan.state!=='cancelled')p._fsp(plan,err)}).finally(()=>{
      --p.surfacePlanning;plan.resolveTask=null;p._clp(plan);p.wake();p.finishDestroy()
    })
  },
  renderFrame(f){
    const t=this;if(!t.renderHAL||t.destroyed||t.surfaceLost)return false
    t.renderHAL.poll(!df||t._csp===null);if(t.surfaceLost)return false
    let st=t.surfaceStage
    if(!t.surfaceBridge&&st?.root&&st.state==='ready'&&t.rootCut&&t.displayedCut!==t.rootCut&&
        st.spec.source===t.rootCut.spec.source&&st.spec.images!==t.rootCut.spec.images){
      t._rr=st;t.surfaceStage=null;++t._sv;st.resolve(st.spec.id);st=null;t.wake()
    }
    const wa=st&&st.spec.arcLanding&&st.spec.viewVersion!==f.viewVersion,vc=t.frameViewVersion!==f.viewVersion
    t.frameViewVersion=f.viewVersion;if(vc&&st&&st.spec.arcLanding&&!wa)t.wake()
    let nx=t.surfaceBridge?t.rootCut:st&&st.state==='ready'&&!wa?st:t.displayedCut
    const fi=f.flightImages
    if(nx&&!covers(nx.spec,f,t.rootForImages(nx.spec.images),nx===t.surfaceStage)){
      if(nx===t.surfaceStage){
        ++t.surfaceMetrics.obsoleteProjectionStages;t.cancelSurfacePlan(nx);nx=t.displayedCut
        if(nx&&!covers(nx.spec,f,t.rootCut,false))nx=t.rootCut
      }else nx=t.rootCut
    }
    if(!nx)return false
    const oldP=nx.spec.viewRestricted&&nx.spec.viewVersion!==f.viewVersion
    const fl=df&&oldP&&fi&&t.flightCut?.spec.flightCoverage&&t.flightCut.spec.images===fi
    const zc=df&&oldP&&!fi&&nx===t.displayedCut&&t.flightCut?.zoomCover&&t.flightCut.spec.images===nx.spec.images&&f.zoomCover?.(t.flightCut.spec,nx.spec)
    let oc=null
    if(df&&oldP&&!fi&&nx===t.displayedCut)
      for(const c of t.orbitCuts)if(c.spec.images===nx.spec.images&&f.orbitCover?.(c.spec,(oc||nx).spec))oc=c
    const ptd=(fl||zc)&&nx===t.displayedCut?t.flightCut:oc||nx
    const pPan=df&&oldP&&ptd===nx&&f.reprojectsPan&&f.reprojectsPan(nx.spec)
    let mix=1
    if(!zc&&!oc&&nx.spec.fade&&!(df&&nx.skipFade)&&_if(f.time)){
      if(nx.fadeStart===undefined)nx.fadeStart=f.time
      mix=_mn(1,_mx(0,(f.time-nx.fadeStart)/FADE_MS))
    }
    t.fading=mix<1
    const rt=t.rootForImages(ptd.spec.images)
    const fFl=df&&rt&&ptd!==rt&&fi&&ptd.spec.images===fi&&rt.spec.images===fi
    const pic=df&&f.landingPicture,cpL=pic&&nx===pic.stage&&nx===st&&ptd===nx&&!oldP&&!fi&&mix===1
    let rdp=0;const draws=cpL?pic.draws:nx.visible
    if(cpL)nx.visible=draws
    else{
      draws.length=0
      const fPr=df&&rt&&ptd!==rt&&(!oldP||pPan||zc||oc)&&ptd.spec.viewRestricted&&rt.spec.source===ptd.spec.source&&rt.spec.images===ptd.spec.images
      if(rt&&rt.spec.images===ptd.spec.images&&(fFl||fPr||(oldP&&ptd===nx))){
        for(const d of rt.resolved){for(let a=0;a<3;++a)d.origin[a]=d.anchorOrigin[a]-(f.eyeOrigin?f.eyeOrigin[a]:0);draws.push(d)}
      }
      rdp=fFl||fPr?draws.length:0
      for(const d of ptd.resolved){
        if(!nx.root&&f.visible&&!f.visible(d))continue
        for(let a=0;a<3;++a)d.origin[a]=d.anchorOrigin[a]-(f.eyeOrigin?f.eyeOrigin[a]:0)
        if(zc||oc)d.mix=1;else if(nx.spec.fade&&d.previous)d.mix=mix
        draws.push(d)
      }
    }
    let bEnd=t.fading?nx.fadeStart+FADE_MS:0
    if(!cpL&&typeof f.resolveBindings==='function'){
      const bs=f.resolveBindings(ptd,f,draws)
      if(bs===true){t.fading=true;if(_if(f.time))bEnd=_mx(bEnd,f.time+FADE_MS)}
      else if(bs&&typeof bs==='object'){
        if(bs.fading)t.fading=true
        if(_if(bs.blendEnd))bEnd=_mx(bEnd,bs.blendEnd)
        else if(bs.fading&&_if(f.time))bEnd=_mx(bEnd,f.time+FADE_MS)
      }
    }
    const sub={...f,draws,blendEnd:bEnd}
    if(df){sub.rootDepthPrefix=rdp;if(cpL)sub.landingToken=pic.token}
    if(!t.renderHAL.drawBatch(sub))return false
    if(df){
      t.lastPaintedCut=ptd
      if(zc)t.surfaceMetrics.zoomCoverFrames=(t.surfaceMetrics.zoomCoverFrames||0)+1
      if(oc)t.surfaceMetrics.orbitCoverFrames=(t.surfaceMetrics.orbitCoverFrames||0)+1
    }
    t.lastDrawCount=draws.length;if(pPan)++t.surfaceMetrics.projectedPanFrames
    if(nx!==t.displayedCut){
      const old=t.displayedCut,pRt=t.rootCut
      if(pPan)++t.surfaceMetrics.projectedPanPublications
      if(!t.surfaceBridge&&old&&old!==pRt&&nx===pRt)++t.surfaceMetrics.projectionFallbacks
      t.displayedCut=nx;nx.state='displayed';++t.surfaceMetrics.cutsPublished
      if(df&&t.retainGeometry&&nx.spec.restingPose){
        if(nx.spec.restingPose!==t._srp){t._srp=nx.spec.restingPose;++t._srg}
        nx.restingGeneration=t._srg
      }
      const ho=!nx.root&&t._rr&&nx.spec.images===t._rr.spec.images
      if(ho){t.rootCut=t._rr;t.rootCut.state='displayed';t._rr=null;++t._sv}
      else if(nx.root)t.rootCut=nx
      if(t.surfaceBridge){++t.surfaceMetrics.rootBridges;t.surfaceBridge=false;++t._sv}
      else if(nx===t.surfaceStage){t.surfaceStage=null;nx.resolve(nx.spec.id)}
      if(old&&old!==t.rootCut){
        const zp=df&&!nx.root&&old.spec.images===nx.spec.images&&old.spec.camera&&nx.spec.camera&&
          !old.spec.camera.model&&!nx.spec.camera.model&&old.spec.camera.range>=nx.spec.camera.range*1.5&&
          old.spec.camera.range<=nx.spec.camera.range*9&&Math.abs(old.spec.camera.tilt-nx.spec.camera.tilt)<.12&&
          Math.abs(old.spec.camera.yaw-nx.spec.camera.yaw)<.2&&(old.spec.zoomOverview||old.spec.imageryError!=null)
        if(df&&(old.spec.flightCoverage||zp)&&!nx.root&&old.spec.images===nx.spec.images){
          clrFl(t);t.flightCut=old;++t._sv;if(zp)old.zoomCover=true
          old.spec.groundCapture?.release();old.spec.groundCapture=null;old.spec.release=null
        }else if(df&&!nx.root&&old.spec.orbitDetail&&nx.spec.localOrbit&&old.spec.images===nx.spec.images&&
            sameOrbit(old.spec.camera,nx.spec.camera)&&orientationDistance(old.spec.camera,nx.spec.camera)>1e-7){
          t.orbitCuts.unshift(old);++t._sv;if(t.orbitCuts.length>2)clrOrb(t)
          old.spec.groundCapture?.release();old.spec.groundCapture=null;old.spec.release=null;old.spec.groundIndex=null
        }else t.cancelSurfacePlan(old)
      }
      if(df&&(nx.root||ho)&&t.flightCut&&nx.spec.images!==t.flightCut.spec.images)clrFl(t)
      if(df)for(const cv of t.orbitCuts.slice())if(cv.spec.images!==nx.spec.images||
          (nx.spec.orbitDetail&&sameOrbit(cv.spec.camera,nx.spec.camera)&&orientationDistance(cv.spec.camera,nx.spec.camera)<1e-7))clrOrb(t,cv)
      if((nx.root||ho)&&pRt&&pRt!==old&&pRt!==nx)t.cancelSurfacePlan(pRt)
      t.wake()
    }
    return true
  },
  _fsp(pl,err){
    if(pl.state==='cancelled'||pl.state==='closed')return
    if(err.code!=='surface_residency_changed')++this.surfaceMetrics.surfaceFailures
    pl.reject(err);this.cancelSurfacePlan(pl)
  },
  cancelSurfacePlan(pl){
    const p=this;if(pl.state==='cancelled'||pl.state==='closed')return
    pl.state='cancelled';pl.reject(abortError())
    if(df&&p.orbitCuts.includes(pl)){p.orbitCuts.splice(p.orbitCuts.indexOf(pl),1);++p._sv}
    if(p._rr===pl){p._rr=null;++p._sv}
    if(p.surfaceStage===pl){if(df&&p.renderHAL.interruptUploadGroup)p.renderHAL.interruptUploadGroup();p.surfaceStage=null;p.surfaceBridge=false}
    pl.task?.cancel();pl.resolveTask?.cancel();pl.audit?.cancel()
    if(pl._et!==null){p.tasks.platform.clearTimer(pl._et);pl._et=null}
    if(pl._ub){p.gpuBytes-=pl._ub;pl._ub=0}
    if(pl._ut){p.gpuTextureBytes-=pl._ut;pl._ut=0}
    const cl=(function*(){
      if(pl.ownsDrawState)for(const d of pl.resolved){p.renderHAL.releaseDraw(d);yield}
      for(const[n,e]of pl.pinnedByName){
        if(e.poolOwned){e.pins?.delete(pl);pl.pinnedByName.delete(n);continue}
        if(df&&pl.restingGeneration&&e.descriptor.kind==='buffer'&&!(e.restingGeneration>=pl.restingGeneration))e.restingGeneration=pl.restingGeneration
        e.pins.delete(pl);pl.pinnedByName.delete(n)
        if(!e.pins.size){
          const isrc=e.descriptor.imageSource,ret=e.descriptor.kind==='texture'?p.retainTextures:p.retainGeometry
          if(ret&&e.available&&(!isrc||p.sources.has(isrc))&&p.sources.has(pl.spec.source)&&!p.destroyed&&!p.surfaceLost&&
              (e.descriptor.kind!=='buffer'||p.gpuBytes-p.gpuTextureBytes-p.gpuFeedbackBytes<=_mn(p.maximumGeometryBytes,12*1048576))){
            e.cacheOwner=pl.spec.source;if(e.descriptor.prepare!==null)e.descriptor={...e.descriptor,prepare:null}
            p._aig(e);++p._sv
          }else p._rse(e)
        }
        yield
      }
    })()
    ++p.surfacePlanning
    const task=p.tasks.runBackground({[Symbol.iterator](){return this},next:()=>cl.next(),return:()=>cl.next()})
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
    if(df&&t.flightCut&&(t.flightCut.spec.source===src||t.flightCut.spec.images===src))clrFl(t)
    if(df)for(const cv of t.orbitCuts.slice())if(cv.spec.source===src||cv.spec.images===src)clrOrb(t,cv)
    if(t.idleGpuAssets)for(const e of t.idleGpuAssets)if(e.cacheOwner===src||e.descriptor.imageSource===src){t._rig(e);t._rse(e)}
    if(t.surfaceStage&&(t.surfaceStage.spec.source===src||t.surfaceStage.rows.some(r=>r.descriptor.imageSource===src)))t.cancelSurfacePlan(t.surfaceStage)
    if(df)for(const pl of t.surfacePlans)if(pl.warmTexture&&(pl.spec.source===src||pl.spec.resources[0].imageRequest.source===src))t.cancelSurfacePlan(pl)
    for(const e of[...t._pte])if(e._ps===src||e.descriptor.imageSource===src){e._pa=false;t._fpt(e,abortError());t._rse(e)}
  },
  _scc(ev){
    const t=this;t.surfaceLost=ev.lost;t.surfaceEpoch=ev.epoch
    if(ev.lost){
      t._rsl(abortError());t._stp();t.displayedCut=t.rootCut=t._rr=null
      if(df){t.flightCut=null;t.orbitCuts.length=0}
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
    t._stp();t.displayedCut=t.rootCut=t._rr=null;if(df){t.flightCut=null;t.orbitCuts.length=0}
    if(t.idleGpuAssets){for(const e of t.idleGpuAssets)t._rse(e);t.idleGpuAssets.clear();t.idleGpuTextures?.clear()}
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

module.exports={surfaceMethods,surfaceBinding,surfaceBuffer,surfaceImage}
