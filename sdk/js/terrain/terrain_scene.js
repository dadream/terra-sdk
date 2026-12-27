'use strict'
const{max:_mx,min:_mn,abs:_ab,floor:_fl,hypot:_hy,fround:_fd,tan:_tn,PI:_PI}=Math,{isFinite:_if,isInteger:_ii}=Number,{isArray:_ia}=Array,_P=Promise
const{FramePipeline}=require('../runtime/frame_pipeline')
const{surfaceBuffer,surfaceImage,covers,resolveQuadrant}=require('../runtime/frame_surfaces')
const{ImageryGrid,tileKey:_tk}=require('../imagery/terra_imagery_adapter')
const {ImageryStreamQueue,progressFrames}=require('../imagery/imagery_stream_queue')
const{ImageryResidencyPool}=require('../imagery/imagery_residency_pool')
const{TileBindingResolver,residentBinding}=require('../imagery/tile_binding_resolver')
const{computeSettledTarget:_cst,indexSettledTarget,planProgressiveWaves:_ppw,planRegionalWarming,planForegroundWarming,planSourceCoverage,lastMeasuredView,previewLevel,outwardLevel,inwardZoom,planPreview,gestureRequests,checkpointRequests,retainsZoom,auditCoherence:_ac}=require('../imagery/imagery_planner')
const{cameraSnapshot:_cs}=require('../camera/terra_camera_snapshot')
const{depthEncoding:_de,projectionMatrix:_pm}=require('../camera/depth_encoding')
const{sharedTables,explicitUV,layoutKey,planLayout,buildLayout}=require('./layout_assets')
const{nativeEvenLayoutSteps}=require('./quadrant_mesh')
const{isEvenPattern:_iep,getSubtileIndexTable:_gsit,subtileCell:_sc,metricCorners:_mc,MINI_MAX_SUBTILE_DEPTH}=require('./subtile_index_table')
const{TerrainNavigation,TerrainWork,INTERMEDIATE_TERRAIN_THRESHOLD,sameCamera}=require('./terrain_navigation')
const{prepareImageryProjection:_pip,feedbackValue:fbE,fragmentBounds,retainedFragmentBounds,frustumVisibility:_fv}=require('./imagery_error')
const{oddSubtileLayoutSteps,oddSubtileRanges}=require('./odd_subtile_layout')
const{GroundGrid}=require('./ground_grid')
const{ResidentGroundIndex}=require('./resident_eye_ground')
const{captureDraws:_cd,drawAt,hasOffscreen:_ho,hasVisible:_hv}=require('./capture_draws')
const{TerrainHeightQueries}=require('./terrain_height_queries')
const{rgbaBytes:_rb}=require('../imagery/texture_bytes')
const{abortError:_ae}=require('../transport/hal_response')

const {collectImageryDemand}=require('./imagery_demand')
const {mercatorPatch}=require('../imagery/mercator_projection')
const {mercatorRootSlice}=require('../imagery/mercator_binding')
const {collectMercatorDemand,projectedGeometry,rememberMercatorView}=require('./mercator_imagery')
const df=typeof TERRA_DESKTOP_WEB==='undefined'||TERRA_DESKTOP_WEB
const SCAN=2,FADE=150,NAT_B=110376,ODD_B=220000
const isOdd=p=>_ii(p)&&p>=4&&p<=7
const layD=new WeakMap()
// An empty pool participates in the usual cut handoff. It has no tile
// roots, fetches or GPU handles, even while the previous source is visible.
const imageGrid=descriptor=>descriptor?.kind==='none'
  ?{source:descriptor,terrainOnly:true,maximumDepth:0,rootTiles:()=>[]}
  :new ImageryGrid(descriptor)

function prepPos(){
  const{cap,lays,pl,sh,gl,nat}=this._pi
  if(!cap)throw _ae()
  const d=drawAt(_cd(cap),this._px)
  const k=nat&&_iep(d.uvPattern)&&lays.has('n'+d.uvPattern)?'n'+d.uvPattern
    :nat&&isOdd(d.uvPattern)&&lays.has('o'+d.uvPattern)?'o'+d.uvPattern:layoutKey(d)
  const layout=lays.get(k).value.buffers
  const job=pl.core.prepareGeometry(cap,d.slot,layout,sh?{origin:d.origin,globe:gl}:null,d.uvPattern)
  return this._mercator?projectedGeometry(job,layout,this._mercator,pl.tasks,d.origin,this._pi.radius):job
}
const portPos=(p,cap,d,lay,sh,patch,radius)=>()=>{
  const job=p.core.prepareGeometry(cap,d.slot,lay,sh,d.uvPattern)
  return patch?projectedGeometry(job,lay,patch,p.tasks,d.origin,radius):job
}
const layBuf=(key,data,target)=>({key,kind:'buffer',bytes:data.byteLength,target,*prepare(){return{data}}})
function quadrantBinding(a,d,q,lv){
  if(d.anchor[0]<27)return a.bind(_sc(d.anchor,0,1,q&1,q>>1),lv)
  const b=a.bind(_sc(d.anchor,0,0,0,0),lv),s=b.uvScale/2
  return{...b,uvScale:s,uvOffset:[b.uvOffset[0]+(q%2)*s,b.uvOffset[1]+(q>>1)*s]}
}
const snapFor=(m,c)=>_cs(m,{distance:c.range,targetHeightMeters:c.targetHeight,
  model:c.model===1||c.model==='eye'?'eye':'orbit',longitudeDegrees:c.longitude,latitudeDegrees:c.latitude,
  x:c.longitude,y:c.latitude,yawRadians:c.yaw||0,tiltRadians:c.tilt||0},
  {width:c.width,height:c.height,fovRadians:c.verticalFov||_PI/6})
function overlapsProjection(pa,c,sn,r){
  if(!pa||c.model!==pa.model||c.model||!r)return false
  const pt=p=>{const lo=p.longitude*_PI/180,la=p.latitude*_PI/180,h=r+p.targetHeight
    return[h*Math.cos(la)*Math.sin(lo),h*Math.sin(la),h*Math.cos(la)*Math.cos(lo)]}
  const o=pt(pa),u=pt(c)
  if(_hy(...o.map((v,i)=>v-u[i]))>_mn(r,2*_mx(c.range,pa.range)))return false
  const nr=(p,m,ps)=>{
    const d=-(m[8]*p[0]+m[9]*p[1]+m[10]*p[2]+m[11]);if(d<=0)return false
    const hy=_tn((ps.verticalFov||_PI/6)/2)*d*1.5
    return _ab(m[0]*p[0]+m[1]*p[1]+m[2]*p[2]+m[3])<=hy*ps.width/ps.height&&_ab(m[4]*p[0]+m[5]*p[1]+m[6]*p[2]+m[7])<=hy
  }
  return nr(o,sn.viewMatrix,c)||nr(u,snapFor({radius:r,transform:'cylindrical'},pa).viewMatrix,pa)
}
const natLay=(pl,src,sh,pat)=>pl.requestCpuAsset({source:src,key:'terrain/native/'+pat,
  footprint:{bytes:NAT_B,workspaceBytes:NAT_B},dependencies:[sh],cacheWhileIdle:pl.retainGeometry,
  *prepare([l]){
    const{sources,weights,uv,cells,indices,triangles}=yield*nativeEvenLayoutSteps(l.value.buffers['p'+pat],pat,64)
    return{buffers:{sources,weights,uv,cells,indices},metadata:{triangles,splitTriangles:0,native:true}}
  }})
const oddLay=(pl,src,sh,pat)=>pl.requestCpuAsset({source:src,key:'terrain/oddsub/'+pat,
  footprint:{bytes:ODD_B,workspaceBytes:ODD_B},dependencies:[sh],cacheWhileIdle:pl.retainGeometry,
  *prepare([l]){return yield*oddSubtileLayoutSteps(l.value.buffers['p'+pat],l.value.buffers.p4294967295,true)}})

class TerrainScene{
  constructor({manifest:m,imagery:im,recordUrl:ru,tileUrl:tu,maximumTileBytes:mtb,targetPixelError:tpe=1.25,maximumTiles:mt=96,
    onState=()=>{},onFrame=()=>{},onImageryIdle,requestPresentation=null,mipmaps=false,shaded=false,preferVisible=false,maxHorizonFragments=0,imageTransport,referenceSphere=false,...o}){
    const t=this;t.adapter=imageGrid(im)
    if(!m||!_if(m.radius)||m.radius<0||typeof tu!=='function'||!_ii(mtb)||mtb<1||
        !_ii(mt)||(t.adapter.terrainOnly?!m.radius:mt<im.level_zero_rows*im.level_zero_columns))throw Error('Invalid scene config')
    const ms=df?(preferVisible?6:4):MINI_MAX_SUBTILE_DEPTH,dm=m.patchDimension||64
    Object.assign(t,{manifest:m,resolveTile:tu,maximumTileBytes:mtb,targetPixelError:tpe,maximumTiles:mt,onFrame,onState,onImageryIdle,
      preferVisible,shaded,requestPresentation,mipmaps:mipmaps&&!!o.renderHAL.webgl2,maxSubGridDepth:ms,maxHorizonFragments,
      _st:m.radius>0&&dm===64?_gsit(ms,64):null,mercatorRowTrigger:o.mercatorRowTrigger??Infinity,
      specs:new WeakSet(),serial:0,imageryVersion:0,frame:null,frameTask:null,paused:false,closed:false,_ia:false,
      imageryJobs:new Set(),imageryWork:null,imageryFailure:null,_iv:-1,_is:null,_id:null,_nw:new Set(),
      _rsrc:new Set(),retiredPools:new Map(),poolSlots:new Map(),_pret:new Set(),_prb:0,
      _rwt:new Set(),_cwr:new WeakMap(),_tc:new Set(),_pf:0,settledImagery:null,
      regionalWarmingActive:0,regionalWarmingQueued:0,_warmWork:null,_warmKey:null,
      _cimg:null,_mt:new Set(),tasks:o.tasks,groundIndexes:new WeakMap()})
    if(df)t._idsc=new Map()
    const pl=t.pipeline=new FramePipeline({...o,validateCut:s=>t.specs.has(s)})
    pl._onPoolNeed=b=>{const p=t.imageryPool;if(p&&!p.destroyed&&!p.evictForBytes(b,{desiredVersion:p.desiredVersion}).length)p.evictForBytes(b,{desiredVersion:p.desiredVersion,allowCurrentFrame:true})}
    t.source=pl.createSource(m.datasetId);t.imageTransport=imageTransport||o.transport
    t.images=pl.createSource(im.id,t.imageTransport,t.adapter.mercator);t.imageryPool=t._mkP(t.images,0,t.adapter);t._sp=null
    t.tileResolver=new TileBindingResolver({pool:t.imageryPool,adapter:t.adapter,fadeDurationMs:FADE,nowMs:()=>t.tasks.nowMs()})
    t._bindP(t.imageryPool);t.groundGrid=new GroundGrid(t);t.heightQueries=new TerrainHeightQueries(t,ru)
    t.unsubscribe=pl.onSurfaceChange(ev=>{
      if(ev==='lost'){
        t.groundGrid.cancel();t.cancelImagery();t.cancelFrame();t._cSlots();t.settledImagery=null
      }
      if(ev==='lost'||ev==='restored'){
        t.imageryPool.setEpoch(pl.surfaceEpoch);t._sp?.setEpoch(pl.surfaceEpoch)
        if(ev==='restored'&&t.view)pl.renderHAL.setViewport(t.view.width,t.view.height)
      }else t.scheduleFrame()
    })
    t.navigation=new TerrainNavigation({pipeline:pl,source:t.source,recordUrl:ru,rootFragments:m.radius?16:2,
      prioritizeInitialPrecision:df&&preferVisible&&m.radius>0,
      publish:t.publish.bind(t),
      onState:st=>{
        const ta=st.phase!=='settled'&&st.phase!=='limited'&&st.phase!=='idle'&&st.phase!=='failed'
        if(pl.terrainActive!==ta){pl.terrainActive=ta;if(!ta)pl.wake()}
        t._wakeNav();t.onState(st)
        if(t.shaded&&!referenceSphere&&(st.phase==='settled'||st.phase==='limited'&&t.navigation.displayVersion===st.version))t.groundGrid.update(t.view)
      }})
  }
  get interactionActive(){return this._ia}
  set interactionActive(v){
    const b=!!v;if(this._ia===b)return
    if(b)this._cancelWarm()
    else{this.navigation.cancelSupersededPresentation();this.previewZoom();this._wakeNav()}
    this._ia=b
  }
  _ret(h,b){
    const t=this,p=t.pipeline.retirePoolTexture(h,b);t._pret.add(p);t._prb+=b
    p.finally(()=>{t._pret.delete(p);t._prb=_mx(0,t._prb-b)});return p
  }
  _mkP(st,iv,a){
    const t=this,pl=t.pipeline,sz=a.terrainOnly?1:a.source.tile_size
    return new ImageryResidencyPool({sourceToken:st,imageryVersion:iv,epoch:pl.surfaceEpoch,
      maximumTextureBytes:t.preferVisible?pl.maximumTextureBytes:_mn(pl.maximumTextureBytes,t.maximumTiles*_rb(sz,sz,t.mipmaps)),
      tileSize:sz,mipmaps:t.mipmaps,retireHandle:(h,s)=>t._ret(h,s.bytes),onCancelSlot:s=>t._cSlot(s),nowMs:()=>t.tasks.nowMs()})
  }
  _bindP(p){
    const t=this;t._us?.();t._us=p.onDelta(d=>{
      if(d.evicted?.length&&p===t.imageryPool)for(const w of t._tc)if(w.plan.spec.images===p.sourceToken)t._sync(w.plan,w)
    })
  }
  _pFor(s){const t=this;return t._sp?.sourceToken===s?t._sp:t.imageryPool?.sourceToken===s?t.imageryPool:t.retiredPools.get(s)||null}
  _cSlot(s){const t=this,a=t.poolSlots.get(s);if(a){t.poolSlots.delete(s);try{a.handle.cancel()}catch(_){}}}
  _cSlots(p=null){const t=this;for(const[s,a]of[...t.poolSlots])if(!p||a.pool===p){t.poolSlots.delete(s);try{a.handle.cancel()}catch(_){}}}
  _prom(){
    const t=this;if(!t._sp)return;const o=t.imageryPool
    t.imageryPool=t._sp;t._sp=null;t.settledImagery=null
    if(o&&!o.destroyed)t.retiredPools.set(o.sourceToken,o)
    t.tileResolver.setPool(t.imageryPool,t.adapter);t._bindP(t.imageryPool)
  }
  _wrap(pl){
    const t=this;let w=t._cwr.get(pl);if(w)return w
    w={plan:pl,draws:pl.resolved,specDraws:pl.spec.draws,mKeys:new Set(),rootKeys:t.tileResolver.adapter.rootTiles().map(_tk),synced:false,
      boundSourceToken:null,boundImageryVersion:-1,boundEpoch:-1,boundResidencyVersion:-1,activeFadeCount:0}
    t._cwr.set(pl,w);t._tc.add(w);t.tileResolver.registerCut(w)
    const rel=pl.spec.release
    pl.spec.release=()=>{t._tc.delete(w);if(!t.tileResolver.destroyed)t.tileResolver.releaseCut(w);if(typeof rel==='function')return rel()}
    return w
  }
  _mir(pl,k,h){
    const m=pl.pinnedByName.get(k)
    if(!m||!m.poolOwned)pl.pinnedByName.set(k,{available:true,handle:h,pins:new Set([pl]),poolOwned:true,descriptor:{key:k,kind:'texture'}})
    else{m.available=true;m.handle=h;m.pins.add(pl)}
  }
  _sync(pl,w){
    if(!pl?.resolved||!pl.spec?.draws)return
    const t=this,rs=pl.resolved,sds=pl.spec.draws
    for(let i=0;i<rs.length;++i){
      const r=rs[i],s=sds[i];if(!r||!s)continue
      if(!w&&r.mercator&&!r.subtiles)r.subtiles=[mercatorRootSlice(r)]
      if(_ia(r.subtiles))s.subtiles=r.subtiles
      for(let q=0;q<4;++q){
        const rb=r.bindings[q],k=rb?.textureKey||s.bindings[q]?.texture
        if(rb&&typeof k==='string'){
          if(!s.bindings[q]||s.bindings[q].texture!==k||s.bindings[q].rect!==rb.rect)s.bindings[q]={texture:k,rect:rb.rect}
          if(!w&&rb.texture)t._mir(pl,k,rb.texture)
        }
      }
      if(!w&&_ia(r.subtiles))for(const st of r.subtiles)if(st.textureKey&&st.texture)t._mir(pl,st.textureKey,st.texture)
      if(r.previous&&r.mix<1){
        if(!s.previous)s.previous=[null,null,null,null]
        for(let q=0;q<4;++q){
          const pb=r.previous[q]
          if(pb?.textureKey&&(!s.previous[q]||s.previous[q].texture!==pb.textureKey||s.previous[q].rect!==pb.rect))s.previous[q]={texture:pb.textureKey,rect:pb.rect}
        }
      }else if(s.previous)s.previous=undefined
    }
    if(!pl.spec._st){pl.spec._st=true;pl.spec.resources.push({key:'imagery-source/'+pl.spec.id,kind:'texture',bytes:0,imageRequest:{source:pl.spec.images}})}
    if(w){
      // A new projection can change clipping without changing any texture.
      // Preserve the mirrored keys only after checking the actual GPU handles.
      if(w.synced&&t.tileResolver.matchesBindings(w,w.mKeys,pl.pinnedByName))return
      const nk=new Set(),ts=new Set(w.rootKeys)
      for(const sl of t.tileResolver.getBoundSlots(w))if(sl?.state==='resident'&&sl.handle){
        nk.add(sl.textureKey);ts.add(sl.key);t._mir(pl,sl.textureKey,sl.handle)
      }
      for(const k of w.mKeys)if(!nk.has(k)){const e=pl.pinnedByName.get(k);if(e?.poolOwned){e.pins.delete(pl);pl.pinnedByName.delete(k)}}
      w.mKeys=nk;w.synced=true
      if(nk.size)pl.spec.tiles=ts
    }
  }
  _prune(keep=null){
    const t=this
    for(const w of t._tc){
      const p=w.plan;if(p===keep||(p===t.pipeline.displayedCut&&p.state!=='closed'&&p.state!=='cancelled'))continue
      t._tc.delete(w);t._cwr.delete(p);if(!t.tileResolver.destroyed)t.tileResolver.releaseCut(w)
    }
  }
  _subO(proj,w){
    const t=this
    return t._st?{projection:proj,targetPixelError:t.targetPixelError,maxSubGridDepth:t.maxSubGridDepth,
      subtileTable:t._st,geometryMetric:(d,i)=>t.pipeline.geometryMetric(t.source,d.positionsKey||w.specDraws[i]?.positions),
      patchCorners:(d,met)=>d.patchCorners||_mc(met,d.uvPattern)}:null
  }
  _resB(p,f){
    const t=this;if(!p?.spec?.dynamicBindings)return{fading:false}
    if(t._sp&&p.spec.images===t._sp.sourceToken)t._prom()
    if(p.spec.terrainOnly)return{fading:false}
    const rt=t.pipeline.rootForImages(p.spec.images)
    if(rt?.spec?.dynamicBindings&&!rt.spec._rs){t._sync(rt,null);rt.spec._rs=true}
    if(t._tc.size>1||(t._tc.size===1&&!t._cwr.has(p)))t._prune(p)
    const pl=t.imageryPool
    if(p.root||!pl||pl.destroyed||p.spec.images!==pl.sourceToken){if(!p.spec._rs){t._sync(p,null);if(p.root)p.spec._rs=true}return{fading:false}}
    const w=t._wrap(p),pr=t.imageryProjection
    const c=p.spec.camera,view=pr?.camera
    // Reprojected geometry must follow detail exposed by the new camera.
    const reproject=df&&t.preferVisible&&!t.flightActive&&view&&c&&
      (_ab(view.range-c.range)>c.range*1e-6||_ab(view.yaw-c.yaw)>1e-6||_ab(view.tilt-c.tilt)>1e-6)
    if(reproject)p.spec.coherentTarget=false
    const s=!reproject&&t.settledImagery?.plan===p&&t.settledImagery.images===pl.sourceToken&&t.settledImagery.locked?t.settledImagery:null
    if(t.flightActive&&w.synced&&!w.activeFadeCount&&w.boundResidencyVersion===pl.residencyVersion&&w.boundSourceToken===pl.sourceToken&&w.boundEpoch===pl.epoch&&w.boundImageryVersion===pl.imageryVersion&&(s?w.sr===s:!w.sr)&&(!t._st||w.proj===pr))return{fading:false}
    const fs=++t._pf;pl.advanceFrame(fs)
    // A staged cut can predate GPU feedback for the same projection.
    let target=p.spec.previewTarget
    if(reproject&&!t.adapter.mercator)target=previewLevel(pl,view)
    else if(target&&c&&pl.measuredPreview?.view===c)target=previewLevel(pl,c)
    const cap=p.spec.imageryCoherence?.polarOnly&&p.spec.viewVersion===t.previewVersion
    const o={nowMs:f.time,frameSerial:fs,maxLevel:cap?0:t.tileResolver.adapter.source.maximum_level,targetByCell:s?s.lookup:target,
      settledTargets:s?.doms,settledAncestors:s?.anc,settledCoherent:!!s,allowDowngrade:!!s,enableFade:!s&&w.synced,force:!!s&&!w.synced,...t._subO(pr,w)}
    const r=t.tileResolver.resolveCut(w,o);w.sr=s;w.proj=pr
    if(r.changed||!w.synced)t._sync(p,w)
    const fd=r.activeFades>0;return{fading:fd,blendEnd:fd&&_if(f.time)?f.time+FADE:0}
  }
  _wAny(set,w){
    let cn,dn=false
    const promise=new Promise((y,n)=>{cn=()=>{if(!dn){dn=true;n(_ae())}};const ok=()=>{if(!dn){dn=true;y()}};for(const p of set)p.then(ok,ok)})
    return w.wait({promise,cancel:cn})
  }
  _wFr(work){
    if(this.closed||this.paused||!this.frame||this.pipeline.surfaceLost)return _P.resolve()
    let y,n;const promise=new Promise((a,b)=>{y=a;n=b}),w={resolve:y,reject:n}
    this._rwt.add(w);this.scheduleFrame()
    return work.wait({promise,cancel:()=>{if(this._rwt.delete(w))n(_ae())}})
  }
  _evict(pool,bytes,excludeKeys,desiredVersion=pool.desiredVersion){
    const opt={excludeKeys,desiredVersion}
    let ev=pool.evictForBytes(bytes,opt)
    if(!ev.length&&pool===this.imageryPool&&desiredVersion===pool.desiredVersion&&pool.fadePinnedCount>0){
      for(const cw of this._tc)if(cw.plan.spec.images===pool.sourceToken&&cw.activeFadeCount>0){
        this.tileResolver.finishFades(cw);this._sync(cw.plan,cw)
      }
      ev=pool.evictForBytes(bytes,opt)
    }
    return ev.length?ev:pool.evictForBytes(bytes,{...opt,allowCurrentFrame:true})
  }
  async _cap(pool,b,w,exK=null,fg=false){
    const t=this,pl=t.pipeline,fits=()=>fg?(pl.maximumSurfaceGpuBytes-(pl.gpuBytes-pl.gpuFeedbackBytes)>=b):pl.canAdmitPoolTexture(b)
    t._prune()
    for(;;){
      w.check();if(t.closed||pool.destroyed)throw _ae()
      if(fits())return true
      const av=fg?(pl.maximumSurfaceGpuBytes-(pl.gpuBytes-pl.gpuFeedbackBytes)):pl.poolTextureCapacity().availableBytes
      if(av+t._prb>=b&&t._pret.size){await t._wAny(t._pret,w);continue}
      // For geometry b is the whole incoming cut, not the shortfall.
      // Outstanding retirements already count toward the next free slot.
      const need=fg?b-av-t._prb:b
      let ev=t._evict(pool,need,exK)
      if(!ev.length&&pool!==t.imageryPool&&t.imageryPool&&!t.imageryPool.destroyed)
        ev=t._evict(t.imageryPool,need,null,t.imageryPool.desiredVersion+1)
      if(fits())return true
      if(t._pret.size){await t._wAny(t._pret,w);continue}
      if(!ev.length)return false
    }
  }
  async _admit(pool,tl,pr,w,{pinnedByRoot:pbr=false,excludeKeys:exK=null,isRoot:ir=false,noEvict:ne=false}={}){
    w.check();const t=this,pl=t.pipeline,ex=pool.getResident(tl.level,tl.row,tl.column,false)
    if(ex){if(pbr&&!ex.pinnedByRoot)pool.pinRoot(ex,true);return{admitted:true,slot:ex,alreadyResident:true}}
    const k=`imagery/${pool.imageryVersion}/${_tk(tl)}`,d=t._texFor(tl,k,pool.sourceToken)
    const sl=pool.beginTile({level:tl.level,row:tl.row,column:tl.column,atlas:false,bytes:d.bytes,priority:pr,pinnedByRoot:pbr,state:'loading',desiredVersion:pool.desiredVersion})
    if(sl.state==='resident')return{admitted:true,slot:sl,alreadyResident:true}
    const dup=t.poolSlots.get(sl)
    if(dup){await t._wAny([dup.promise],w);const c=pool.getResident(tl.level,tl.row,tl.column,false);return c?{admitted:true,slot:c}:{admitted:false,reason:'aborted'}}
    let h,rec
    try{
      for(;;){
        if(ne?!pl.canAdmitPoolTexture(d.bytes):!await t._cap(pool,d.bytes,w,exK)){pool.cancelTile(sl);return{admitted:false,reason:'capacity'}}
        w.check()
        try{h=pl.admitPoolTexture(d,pr);break}
        catch(e){if(e.code!=='gpu_capacity')throw e;if(ne){pool.cancelTile(sl);return{admitted:false,reason:'capacity'}}if(t._pret.size)await t._wAny(t._pret,w)}
      }
      rec={handle:h,pool,promise:h.promise};t.poolSlots.set(sl,rec)
      const up=await w.wait(h);if(t.poolSlots.get(sl)===rec)t.poolSlots.delete(sl)
      if(w.cancelled||t.closed||pool.destroyed||pool.epoch!==up.epoch){t._ret(up.handle,up.bytes);pool.cancelTile(sl);throw _ae()}
      const ov=pool.gpuTextureBytes+up.bytes-pool.maximumTextureBytes
      if(ov>0){
        if(ne){t._ret(up.handle,up.bytes);pool.cancelTile(sl);return{admitted:false,reason:'capacity'}}
        t._evict(pool,ov,exK)
        if(pool.gpuTextureBytes+up.bytes>pool.maximumTextureBytes)pool.evictForBytes(pool.gpuTextureBytes+up.bytes-pool.maximumTextureBytes,{excludeKeys:exK,desiredVersion:pool.desiredVersion,allowCurrentFrame:true})
      }
      const res=pool.admitTile({level:tl.level,row:tl.row,column:tl.column,atlas:false,handle:up.handle,bytes:up.bytes,pinnedByRoot:pbr,priority:pr,epoch:up.epoch,desiredVersion:pool.desiredVersion})
      if(!res.admitted){t._ret(up.handle,up.bytes);pool.cancelTile(sl);return{admitted:false,reason:res.reason}}
      return{admitted:true,slot:res.slot}
    }catch(e){
      if(t.poolSlots.get(sl)===rec){t.poolSlots.delete(sl);pool.cancelTile(sl)}
      if(ir&&e?.code==='image_http')throw Object.assign(Error('Root imagery HTTP '+e.status),
        {code:e.code,status:e.status,retryAfterMs:e.retryAfterMs,retryable:e.retryable})
      throw e
    }
  }
  async _roots(p,a,w){
    if(a.terrainOnly)return
    const t=this,rs=a.rootTiles(),s=t.settledImagery
    if(p.hasAllRoots(rs))return
    const roots=_P.all(rs.map(tl=>t._admit(p,tl,10000,w,{pinnedByRoot:true,isRoot:true})))
    let hints
    if(df&&t.preferVisible&&p===t._sp&&s?.images===t.imageryPool.sourceToken&&s?.plan.spec.camera&&
       !t.interactionActive&&!t.flightActive&&sameCamera(s.plan.spec.camera,t.view)&&
       t.pipeline.poolTextureCapacity().availableBytes>=(rs.length+4)*_rb(a.source.tile_size,a.source.tile_size,t.mipmaps)){
      await _P.resolve()
      if(!w.cancelled)hints=t._warmTiles(p,planSourceCoverage(s.settled.targetTiles,t.tileResolver.adapter,a),null,w)
    }
    await roots
    // Keep the previous view until the first local tile is ready, for at
    // most one fade. A camera change or a new source ends the hold early.
    if(hints?.length&&!w.cancelled&&!t.interactionActive&&sameCamera(s.plan.spec.camera,t.view)){
      const clock=t.tasks.platform
      let done
      hints.push(new _P(r=>{done=r;t._nw.add(r)}))
      const id=clock.setTimer(done,FADE)
      try{await t._wAny(hints,w)}finally{clock.clearTimer(id);t._nw.delete(done)}
    }
  }
  preview(c,proj,sel=false){
    const t=this,pl=t.pipeline;if(t.closed)throw Error('Scene destroyed')
    const zoom=t._zoom
    if(zoom&&!(zoom.outward&&c.range>t.view.range&&outwardLevel(c,t.imageryPool.uniformViews?.[0])===zoom.level)&&
       !retainsZoom(zoom.view,c,t.manifest.radius,zoom.turning,zoom.inward&&c.range<=t.view.range))t._stopZoom()
    t._cancelWarm()
    if(t.groundGrid.work)t.groundGrid.cancel(false)
    const sn=proj||snapFor(t.manifest,c)
    const ov=pa=>df&&t.preferVisible&&!t.flightActive&&pl.rootCut?.spec.source===t.source&&overlapsProjection(pa,c,sn,_fd(t.manifest.radius))
    const rep=s=>{
      if(!s.viewRestricted||s.source!==t.source||s.images!==pl.rootForImages(s.images)?.spec.images||!ov(s.camera))return false
      // A shared pivot does not cover the opposite horizon. With no base
      // ring, retain a local oblique cut only on its original side.
      const p=s.camera
      return s.hasBaseRing||_ab(p.tilt)<=p.verticalFov/2||Math.cos(c.yaw-p.yaw)>=0
    }
    if(sel||!ov(t.selectionProjection?.camera))t.cancelImagery(true)
    const dep=_de(sn,pl.renderHAL.webgl2||pl.renderHAL.fragmentDepth)
    if((!t.view||t.view.width!==c.width||t.view.height!==c.height)&&!pl.surfaceLost)pl.renderHAL.setViewport(c.width,c.height)
    t.snapshot=sn;t.view={...c};t.previewVersion=null
    const tan=_tn((c.verticalFov||_PI/6)/2),ip=t.imageryProjection=_pip(sn,t.view,tan)
    const inV=ip.intersectsBounds=_fv(sn.projectionView,ip.sides)
    t.frame={globeCenter:t.manifest.radius&&t.view,projectionScale:[c.height/(c.width*tan),1/tan],projection:_pm(sn,dep),eyeOrigin:sn.cameraPosition,logDepth:dep.factor,
      resolveBindings:(p,f)=>t._resB(p,f),
      reusesProjection:(s,st)=>{
        if(st&&(pl.rootForImages(s.images)?.spec.images!==s.images||s.images!==t.images||s.viewVersion!==t.navigation.version))return false
        if(rep(s))return true;if(df&&t.preferVisible&&!t.flightActive)return false
        const p=s.camera
        return p&&!c.model&&c.model===p.model&&c.range<=p.range&&_ab(c.longitude-p.longitude)<1e-10&&_ab(c.latitude-p.latitude)<1e-10&&
          c.targetHeight===p.targetHeight&&c.tilt===p.tilt&&(c.yaw===p.yaw||c.range===p.range)&&c.width===p.width&&c.height===p.height&&c.verticalFov===p.verticalFov
      },
      reprojectsPan:rep,intersectsBounds:df&&inV,
      cull:'cw',visible:d=>d.viewVersion===t.previewVersion?d.visible:inV(d.bounds)}
    t.scheduleFrame();return sn
  }
  setView(c,thr,bud={},proj){
    const t=this,p=t.selectionProjection?.camera,pl=t.pipeline,ok=df&&t.preferVisible&&t.manifest.radius&&!t.flightActive
    t.preview(c,proj,!bud?.continuous);t.selectionProjection=t.imageryProjection
    if(ok&&bud?.continuous&&p?.range===c.range&&c.tilt<p.tilt&&p.tilt>=-1.3)t.previewZoom(true,p)
    if(ok&&bud?.continuous&&p?.range>c.range&&c.tilt===p.tilt&&c.yaw===p.yaw&&_ab(c.tilt)<.05)t.previewZoom(false,p)
    if(ok&&bud?.continuous&&p?.range<c.range)t.previewZoom()
    const{displayedCut:dc,rootCut:rc,surfaceLost:sl}=pl
    const ret=!t.flightActive&&!sl&&dc&&rc&&dc!==rc&&dc.state==='displayed'&&rc.state==='displayed'&&dc.spec.images===rc.spec.images&&dc.spec.source===t.source&&rc.spec.source===t.source
    t.selectTerrain(c,thr,bud,Boolean(ret&&t.frame.reprojectsPan(dc.spec)))
    t.frame.viewVersion=t.previewVersion=t.navigation.version
  }
  selectTerrain(c,thr,bud={},rd=false){
    const t=this,gl=t.manifest.radius>0
    const tt=df&&t.flightActive&&t.preferVisible&&gl&&thr>0?_mx(thr,INTERMEDIATE_TERRAIN_THRESHOLD):thr
    const ib={maximumImageryAnchorDepth:_mx(0,t.adapter.maximumDepth-1),
      imageryAnchorSpan:t.adapter.terrainOnly?0:2*t.adapter.source.tile_size*t.targetPixelError*2*_tn((c.verticalFov||_PI/6)/2)/c.height*(tt>thr?tt/thr:1),
      ...(gl?{terminalCurvatureOnly:true,horizonBaseRing:!t.flightActive,...(t.maxHorizonFragments?{maxHorizonFragments:t.maxHorizonFragments}:null)}:null)}
    t.navigation.setView(c,tt,{...ib,...bud},{reuseDetailCut:rd,rememberView:!df||!t.flightActive})
  }
  scheduleFrame(blend=false){
    const t=this,pl=t.pipeline;if(t.closed||t.paused||!t.frame||t.frameTask!==null||pl.surfaceLost)return
    if(t.requestPresentation){t.requestPresentation(null,blend===true);return}
    t.frameTask=t.tasks.scheduleFrame(tm=>{t.frameTask=null;try{t.render(tm)}catch(e){t.onState({phase:'failed',error:e});t.pause()}})
  }
  render(tm){
    const t=this,pl=t.pipeline;if(t.closed||t.paused||!t.frame||pl.surfaceLost)return false
    const ok=pl.renderFrame({...t.frame,time:tm,environment:t.environment,debug:t.debug,radius:t.manifest.radius,snapshot:t.snapshot,overlays:t.overlays})
    if(ok){
      if(pl.rootCut?.spec.images===t.images&&t._cimg!==t.images){t._cimg=t.images;t._rps()}
      t.submitted=pl.lastDrawCount
      for(const w of[...t._rwt]){t._rwt.delete(w);w.resolve()}
      t.onFrame(t.snapshot,tm);if(pl.fading)t.scheduleFrame(true)
    }
    return ok
  }
  cancelFrame(){for(const w of[...this._rwt]){this._rwt.delete(w);w.reject(_ae())}if(this.frameTask!==null)this.tasks.cancelFrame(this.frameTask);this.frameTask=null}
  _texFor(tl,k,src){
    const t=this,sz=t.adapter.source.tile_size,url=t.resolveTile(t.adapter.requestTile(tl))
    const ds=df&&src===t.images?t._idsc:null,pr=ds?.get(k)
    if(pr&&pr.imageRequest.url===url)return pr
    const d={key:k,kind:'texture',bytes:_rb(sz,sz,t.mipmaps),mipmaps:t.mipmaps,width:sz,height:sz,
      imageRequest:{key:k,source:src,url,maxBytes:t.maximumTileBytes,limits:{maximumBytes:t.maximumTileBytes,maximumDimension:sz,maximumPixels:sz*sz,expectedWidth:sz,expectedHeight:sz,maximumComponentBits:8}}}
    if(!ds)return d;if(ds.size>=t.maximumTiles*2&&!pr)ds.delete(ds.keys().next().value);ds.set(k,surfaceImage(d));return d
  }
  async layouts(cap,w,ls,vr,nat=false,br=false){
    const t=this,pl=t.pipeline,sh=await w.wait(sharedTables(pl,t.source)),uq=new Map(),uN=Boolean(nat&&t._st)
    try{
      await w.wait(t.tasks.runBackground((function*(){
        const rs=_cd(cap);let c=0
        for(let i=0;i<rs.length;++i){const d=drawAt(rs,i,vr,br);if(!d)continue;const k=uN&&_iep(d.uvPattern)?'n'+d.uvPattern:uN&&isOdd(d.uvPattern)?'o'+d.uvPattern:layoutKey(d);if(!uq.has(k))uq.set(k,d);if(++c%8===0)yield}
      })(),'layout'))
      for(const[k,d]of uq){
        w.check();if(uN&&_iep(d.uvPattern)){ls.set(k,await w.wait(natLay(pl,t.source,sh,d.uvPattern)));continue}
        if(uN&&isOdd(d.uvPattern)){ls.set(k,await w.wait(oddLay(pl,t.source,sh,d.uvPattern)));continue}
        let uv,pn
        try{
          if(d.uvPattern===0xffffffff)uv=await w.wait(explicitUV(pl,t.source,cap,d))
          pn=await w.wait(planLayout(pl,t.source,sh,d.uvPattern,uv))
          ls.set(k,await w.wait(buildLayout(pl,t.source,pn,d.uvPattern)))
        }finally{pn?.release();uv?.release()}
      }
    }finally{sh.release()}
  }
  *build(cap,ls,rt,ver,vr=false,pc=null,br=false){
    const t=this,pool=t._pFor(t.images);if(!pool||pool.destroyed)throw _ae()
    const res=new Map(),ds=[],a=t.adapter,im=t.images,ms=new Map(),ts=new Set(a.rootTiles().map(_tk))
    const proj=pc?.projection||t.selectionProjection||_pip(t.snapshot,t.view)
    const rs=_cd(cap),gl=t.manifest.radius>0,tb=!rt&&t._st
    const hasFeedback=df&&t.preferVisible&&t.pipeline.renderHAL?.measureImagery
    const pi=df?{cap,lays:ls,pl:t.pipeline,sh:t.shaded,gl,radius:t.manifest.radius,nat:Boolean(tb)}:null
    const buf=(k,data,tgt='vertex')=>{
      if(res.has(k))return k;let d=df&&layD.get(data)
      if(!d||d.key!==k||d.target!==tgt){d=layBuf(k,data,tgt);if(df)layD.set(data,surfaceBuffer(d))}
      res.set(k,d);return k
    }
    const gOk=gl&&(rt||_hy(...proj.snapshot.cameraPosition)-t.manifest.radius<=100000)
    const idx=gOk&&t.groundIndexes.get(rs),cG=gOk&&!idx?.[Number(vr)],gI=gOk?idx?.[Number(vr)]||new ResidentGroundIndex(t.manifest.radius):null
    let gB=0
    for(let sl=0;sl<rs.length;++sl){
      const d=drawAt(rs,sl,vr,br);if(!d)continue;if(cG)gI.add(d)
      const isN=Boolean(tb&&_iep(d.uvPattern)&&ls.has('n'+d.uvPattern))
      const isO=Boolean(tb&&isOdd(d.uvPattern)&&ls.has('o'+d.uvPattern))
      const k=isN?'n'+d.uvPattern:isO?'o'+d.uvPattern:layoutKey(d)
      let m=ms.get(k)
      if(!m){const lay=ls.get(k).value.buffers;m={lay,quote:t.pipeline.core.geometryQuote(lay,t.shaded?{origin:d.origin,globe:gl}:null),uv:null,cell:null,idx:null};ms.set(k,m);yield}
      const last=ds[ds.length-1]
      const patch=a.mercator?(last&&last.anchor===d.anchor?last.mercator:mercatorPatch(d.anchor,a.source.matrix_level_offset)):null
      // Avoid speculative requests beyond the cap before depth feedback.
      const cpuMercator=patch&&t.shaded&&(!hasFeedback||patch.top===0||patch.bottom===1)
      const pk=`position/${d.level}/${d.id.join('/')}/${d.fragment}/${d.heightRevision}/${k}/${t.shaded?16:12}`+(cpuMercator?'/mercator':'')
      if(!res.has(pk)){
        const bd={key:pk,kind:'buffer',target:'vertex',bytes:m.quote.bytes,workspaceBytes:m.quote.workspaceBytes}
        if(pi){bd.prepare=prepPos;bd._pi=pi;bd._px=sl;if(cpuMercator)bd._mercator=patch}
        else bd.prepare=portPos(t.pipeline,cap,d,m.lay,t.shaded?{origin:d.origin,globe:gl}:null,cpuMercator&&patch,t.manifest.radius)
        res.set(pk,bd);gB+=bd.bytes
      }
      if(m.uv===null){m.uv=buf('uv/'+k,m.lay.uv);m.cell=buf('cell/'+k,m.lay.cells);m.idx=buf('index/'+k,m.lay.indices,'index');gB+=m.lay.uv.byteLength+m.lay.cells.byteLength+m.lay.indices.byteLength}
      const qcs=a.terrainOnly?null:last&&last.anchor===d.anchor?last.quadrantCells:[null,null,null,null]
      if(qcs&&!qcs[0])for(let q=0;q<4;++q)qcs[q]=a.quadrantCell(d.anchor,q)
      const rec={slot:d.slot,anchor:d.anchor,quadrantCells:qcs,positionsKey:pk,positions:pk,uv:m.uv,cell:m.cell,indices:m.idx,
        count:m.lay.indices.length,vertexCount:m.lay.uv.length/2,cellType:'uint8',shaded:t.shaded,worldOrigin:d.origin,origin:d.origin,
        bindings:a.terrainOnly?null:new Array(4),visible:Boolean(d.visible),baseRing:Boolean(d.baseRing),imageryMask:d.visible?15:0,viewVersion:rt?-1:ver}
      if(patch)rec.mercator=patch
      if(!a.terrainOnly&&(isN||isO)){
        // The first projected draw selects its own slices from current
        // residency. Until then the four quadrant bindings cover the patch.
        rec.uvPattern=d.uvPattern
        if(isN){rec.subtileCapable=true;rec.subtileDimension=64}
        else rec.oddSub=oddSubtileRanges(m.lay.indices)
      }
      ds.push(rec);if(sl%SCAN===0)yield
    }
    if(cG){const ar=idx||[];ar[Number(vr)]=gI;t.groundIndexes.set(rs,ar)}
    if(t.images!==im)throw _ae()
    const rc=t.pipeline.rootForImages(im)
    if(!rt&&rc){
      let tot=gB;for(const r of rc.spec.resources)if(r.kind!=='texture'&&!res.has(r.key))tot+=r.bytes
      if(!vr&&tot>t.pipeline.maximumGeometryBytes&&_hv(rs)&&_ho(rs,br)){
        if(pi)pi.cap=pi.lays=pi.pl=null
        return yield*t.build(cap,ls,rt,ver,true,pc,br)
      }
    }
    if(pc)pc._pi=pi
    const previewTarget=df&&!rt&&gl&&!a.terrainOnly&&!a.mercator&&t.preferVisible&&!t.flightActive?previewLevel(pool,proj.camera):undefined
    // Geometry work can span several imagery changes. Choose each binding
    // once, against the live pool at resolution, before the first frame.
    const bind=(d,q)=>{
      const c=d.quadrantCells[q],ch=pool.finestResident(c,rt?0:a.source.maximum_level)
      if(!ch?.handle)throw _ae()
      ts.add(ch.key);return residentBinding(c,ch)
    }
    return{id:String(++t.serial),[resolveQuadrant]:a.terrainOnly?null:bind,dynamicBindings:true,terrainOnly:a.terrainOnly,hasBaseRing:br&&ds.some(d=>d.baseRing),previewTarget,fragmentBounds:df?retainedFragmentBounds:fragmentBounds,
      camera:proj.camera,revision:cap.revision,tiles:ts,images:im,fade:false,viewRestricted:vr,viewVersion:rt?-1:ver,
      imageryError:a.terrainOnly?0:null,imageryCoherence:a.terrainOnly?{coherent:true,measured:false}:undefined,
      tileLimited:false,sourceLimited:false,anchorLimited:false,imageryMissing:false,mixedImageLevels:false,
      composedImagery:false,source:t.source,resources:[...res.values()],cpuAssets:[...ls.values()],groundIndex:gI,draws:ds}
  }
  async publish(cut,rt,w,ver,aErr){
    let cap,ls=null,pc={};const t=this,pl=t.pipeline
    try{
      w.check();const im=t.images,a=t.adapter,pool=t._pFor(im);if(!pool||pool.destroyed)throw _ae()
      if(!(!rt&&t.imageryWork&&t._iv===ver&&t._is===im))t.cancelImagery(!rt)
      cap=cut.retain();await t._roots(pool,a,w);w.check()
      const br=Boolean(!rt&&t.manifest.radius>0&&!t.flightActive),rs=_cd(cap)
      const proj=!rt&&t.preferVisible&&_ho(rs,br)&&!(df&&t.manifest.radius&&(t.flightActive||(t.view?.range>150000)))
      ls=new Map();await t.layouts(cap,w,ls,proj,!rt&&Boolean(t._st),br);w.check()
      const spec=await w.wait(t.tasks.runBackground(t.build(cap,ls,rt,ver,proj,pc,br),'terrain-cut'))
      w.check()
      // A continuous selection can outrun a restricted cut during layout.
      // Use the presentation coverage test before eviction and upload.
      if(df&&!rt&&(t.flightActive||ver!==t.navigation.version)&&t.frame&&!covers(spec,t.frame,true)){++pl.surfaceMetrics.obsoleteProjectionPlans;return false}
      if(rt&&t.shaded){
        const nat=12*(t.manifest.patchDimension+1)*(t.manifest.patchDimension+2)/2;let rb=0,big=nat
        for(const r of spec.resources)if(r.kind==='buffer'){rb+=r.bytes;if(r.key.startsWith('position/'))big=_mx(big,r.bytes)}
        t.navigation.nativeMeshBudget=_mx(1,_fl((pl.maximumGeometryBytes-rb)*nat/big))
      }
      let ng=0;for(const r of spec.resources)if(!pl.gpuEntries.has(t.source.id+'/'+r.key))ng+=r.bytes
      if(ng>pl.maximumSurfaceGpuBytes-(pl.gpuBytes-pl.gpuFeedbackBytes))await t._cap(pool,ng,w,null,true)
      spec.achievedError=aErr
      for(;;){
        w.check()
        const held=cap.retain();spec.groundCapture=held;spec.release=()=>held.release();t.specs.add(spec);let st
        try{st=pl.stageCut(spec,{root:rt})}
        catch(e){held.release();if(e.code!=='surface_plan_pending')throw e;await w.wait(pl.waitForSurfaceSlot());continue}
        await w.wait(st);break
      }
      if(!rt&&ver===t.navigation.version&&!spec.imageryCoherence?.coherent&&!(df&&!t.preferVisible&&aErr>_fd(t.navigation.view.threshold))){
        if(t.imageryWork&&t._iv===ver&&t._is===im){t._id={rev:cap.revision,ver,aErr};t._wakeNav()}
        else t.refineImagery(cap.revision,ver,aErr)
      }
    }finally{
      if(pc?._pi)pc._pi.cap=pc._pi.lays=pc._pi.pl=null
      if(ls)for(const l of ls.values())l.release();cap?.release()
    }
  }
  _demands(plan,projection,feedback){
    if(this.adapter.mercator)return collectMercatorDemand(this,plan.spec.draws,projection,feedback)
    return collectImageryDemand(this,plan.spec.draws,projection,feedback)
  }
  _stopZoom(){if(this._zoom){this._zoom.stream.close();this._zoom=null}}
  previewZoom(turning=false,previous){
    const t=this,pool=t.imageryPool,im=t.images,v=t.view,old=t._zoom
    const inward=!!previous&&!turning
    if(!df||!t.preferVisible||!t.adapter.global||t.adapter.mercator||t.closed||t.paused||
        t.flightActive||!t.interactionActive||old&&(inward||!old.turning&&!old.inward||turning&&old.view.tilt-v.tilt<v.verticalFov/3)||!pool||pool.destroyed||pool.sourceToken!==im)return
    const estimate=planPreview(v,t.manifest.radius,t.adapter.source,t.targetPixelError,t.pipeline.displayedCut?.spec.groundIndex,pool,t._mt,turning,previous,old?.stream.pending)
    if(!estimate)return
    // During a sustained inward wheel burst use one small central window
    // at the first level above the previous measured footprint. It remains
    // useful as a bridge if the user zooms farther. A pause can expand it.
    if(inward){
      if(estimate.level!==pool.uniformViews[0].level+1||pool.gpuTextureBytes>pool.maximumTextureBytes*.85)return
      estimate.tiles.length=_mn(8,estimate.tiles.length)
    }
    const work=old?.stream.work||new TerrainWork(),stream=old?.stream||new ImageryStreamQueue(t.pipeline,im,work)
    // A wheel pause can be shorter than one new terrain cut. Display a
    // bounded center preview from received tiles without evicting any
    // coverage or treating the prediction as a measured target.
    const reset=()=>{if(t._zoom?.stream===stream)t._zoom=null}
    t._zoom={view:v,stream,level:estimate.level,turning,inward,outward:estimate.outward}
    stream.prefetch(estimate.tiles,r=>t._texFor(r,'imagery/'+pool.imageryVersion+'/'+r.key,im).imageRequest,
      r=>{if(t._zoom?.stream===stream)t._warmTiles(pool,[r],null,work,true)},reset,turning)
    if(!stream.handles.size&&!old)reset()
  }
  _warmTiles(pool,tiles,keys,work,show=false){
    const t=this,jobs=[]
    if(show&&(work.cancelled||pool.gpuTextureBytes>pool.maximumTextureBytes*.85))return jobs
    for(const tl of tiles){
      if(keys?.has(tl.key))continue
      const job=t._admit(pool,tl,show?-1:tl.priority,work,{excludeKeys:keys,noEvict:true}).then(res=>{
        if(show&&!work.cancelled&&res.admitted&&!res.alreadyResident)t.scheduleFrame()
      },()=>{}).finally(()=>t.imageryJobs.delete(job))
      t.imageryJobs.add(job);jobs.push(job)
    }
    return jobs
  }
  async _stream(rev,ver,aErr,w){
    let fb=null,stream=null,guard=null;const t=this
    try{
      w.check()
      const pl=t.pipeline,im=t.images,a=t.adapter,src=a.source,pool=t._pFor(im)
      const findP=r=>{
        for(const c of[pl.displayedCut,pl.surfaceStage])
          if(c&&!c.root&&c.spec?.dynamicBindings&&c.spec.images===im&&c.spec.viewVersion===ver&&(r===null||c.spec.revision===r))return c
        return null
      }
      let plan=findP(typeof rev==='number'?rev:rev?.revision??null);if(!pool||pool.destroyed||!plan)return
      const hal=pl.renderHAL,rts=a.rootTiles(),tB=_rb(src.tile_size,src.tile_size,t.mipmaps)
      const unav=new Set(t._mt),ret=new Set(),pv=new Set(),cg=()=>_mx(0,pl.gpuBytes-pl.gpuTextureBytes-pl.gpuFeedbackBytes)
      let tBud=_mn(pool.maximumTextureBytes,_mx(rts.length*tB,pl.maximumSurfaceGpuBytes-cg()))
      let settled,failures,feedbackAttempted=false,attempts=0
      const refining=()=>t.navigation.version===ver&&['refining','roots','restoring','waiting-capture'].includes(t.navigation.phase)
      const precise=()=>aErr<=_fd(t.navigation.view.threshold)*1.001
      const canMeasure=()=>!fb&&!feedbackAttempted&&df&&t.preferVisible&&!t.flightActive&&!t.interactionActive&&
        precise()&&t.previewVersion===ver&&hal.measureImagery&&
        plan===pl.displayedCut&&plan.spec.groundCapture&&plan.spec.draws.some(d=>d.visible)
      const displaced=()=>pl.displayedCut!==plan&&pl.surfaceStage!==plan
      for(;;){
        w.check()
        if(t.images!==im||pool.destroyed||t.navigation.version!==ver)return
        const nx=t._id
        if(nx||displaced()){
          if(nx&&nx.ver!==ver)return
          t._id=null
          const np=nx&&findP(nx.rev)||findP(null);if(!np)return
          if(plan!==np)attempts=0
          aErr=np.spec.achievedError??nx?.aErr??aErr
          plan=np;feedbackAttempted=false;settled=null;fb?.release();fb=null
        }
        if(canMeasure()){
          feedbackAttempted=true;settled=null
          const gc=plan.spec.groundCapture.retain(),epoch=hal.epoch
          try{fb=await hal.measureImagery(t,gc,w,ver,{cacheQuadrants:false})}
          catch(e){
            // The new cut can reach the screen during readback. Discard
            // its predecessor's feedback, but keep this view's transfers.
            if(e.name==='AbortError'&&!w.cancelled&&displaced()&&!hal.lost&&hal.epoch===epoch&&
               t.images===im&&t.navigation.version===ver&&t.previewVersion===ver&&findP(null))continue
            throw e
          }finally{gc.release()}
          w.check()
        }
        const last=fb&&!t.flightActive&&a.global&&lastMeasuredView(pool)
        const pullback=last&&outwardLevel(plan.spec.camera,last,true)!==undefined
        if(!settled){
          const pr=t.selectionProjection||_pip(t.snapshot,t.view)
          const {demands,rowExperiment,polarOnly}=await w.wait(t.tasks.runBackground(t._demands(plan,pr,fb),'imagery-demand'));w.check()
          if(t._id||displaced()||canMeasure())continue
          if(polarOnly){
            t.settledImagery=null;pool.markDesired(new Set())
            Object.assign(plan.spec,{imageryError:0,coherentTarget:true,imageryCoherence:{coherent:true,
              measured:Boolean(fb),polarOnly:true,uniformLevel:null,minimumLevel:null,maximumLevel:null,overlaps:0}})
            await t._wFr(w);return
          }
          if(!demands.length){plan.spec.imageryCoherence={coherent:false,measured:Boolean(fb)};t.scheduleFrame();return}
          settled=_cst(demands,{maximumLevel:src.maximum_level,targetPixelError:t.targetPixelError,
            maximumTiles:t.maximumTiles,maximumTextureBytes:tBud,tileBytes:tB,rootTiles:rts,unavailable:unav,failures,measured:Boolean(fb),
            rowExperiment,residency:(rowExperiment||pullback||inwardZoom(plan.spec.camera,last))&&pool,
            adjacentOnly:!rowExperiment&&!pullback,preview:plan.spec.previewTarget})
          if(fb&&plan.spec.previewTarget){
            const level=settled.coherence.uniformLevel
            if((pullback||settled.regionalSavings)&&level===null)settled.index=indexSettledTarget(settled,pool,src.maximum_level)
            plan.spec.previewTarget=previewLevel(pool,pr.camera,settled.index?.lookup||level)
          }
        }
        if(attempts>=16)throw Error('Imagery target did not converge')
        // A cold uniform overview already has its source roots. Do not
        // compete with terrain for a one-level upgrade from those roots.
        const overview=fb&&!t.flightActive&&a.global&&!last&&settled.coherence.uniformLevel!==null&&settled.coherence.maximumLevel<=3
        const wv=_ppw(settled,pool,{unavailable:unav,rootTiles:rts,gapThresholdLevels:!t.preferVisible?99:overview?4:3,
          preparePullback:fb&&a.global&&!t.flightActive&&!t.interactionActive&&!attempts&&
            settled.coherence.uniformLevel===src.maximum_level&&
            (settled.targetTiles.length*2+rts.length)*tB<=tBud,
          hasFiner:pullback?tile=>t.tileResolver.hasFiner(tile):null})
        const first=settled.residentAtPlan===undefined
        if(first)settled.residentAtPlan=wv.residentTargetCount
        if(fb&&pv.size&&pool.gpuTextureBytes>pool.maximumTextureBytes*.85)for(const s of pv)if(!wv.desiredKeys.has(s.key)){pool.retireTile(s,'replaced');pv.delete(s)}
        pool.markDesired(settled.targetKeys);t.settledImagery={plan,images:im,version:ver,settled,lookup:null,locked:false}
        const busy=t.interactionActive,ic=pl.imageryConcurrentRequests||pl.maximumConcurrentRequests
        const reqs=busy?(t.preferVisible?gestureRequests(wv,pool,t.view,t._zoom,ic,!t.flightActive&&t.manifest.radius):wv.wave0):wv.requests
        if(reqs.length){
          const rough=df&&t.preferVisible&&!fb&&!busy&&!t.flightActive&&!t._zoom&&hal.measureImagery&&refining()&&!precise()
          const provisional=df&&t.preferVisible&&pool.settledVersion!==undefined&&(busy||refining())
          const q=first&&provisional&&fb&&!busy?checkpointRequests(reqs,settled,t.targetPixelError,src.tile_size):reqs.slice()
          const partial=q.length<reqs.length,act=new Set(),conc=fb?_mx(ic,_mn(96,_fl(tBud/(tB*6)))):rough?_mn(ic,2):ic
          // Retire only this window's deficit. Keep the previous complete
          // view available until a final cut actually needs the space.
          const def=_mn(tBud,(rough?_mn(conc,q.length):busy||partial?q.length:_mx(wv.wave0.length,wv.wave1.length))*tB)-pl.poolTextureCapacity().availableBytes-t._prb
          if(def>0)pool.evictForBytes(def,{excludeKeys:wv.desiredKeys,desiredVersion:pool.desiredVersion,
            allowPreviousView:!!fb&&!busy&&!provisional&&pool.needsPreviousView(settled.targetKeys,tB)})
          let repl=false,degraded=false,tight=false,fatal=null,wake
          const signal=()=>{if(wake){wake();wake=null}}
          const failed=(req,status,error)=>{
            if(w.cancelled||t.images!==im)return
            if(error){fatal=error;return}
            if(a.mercator&&status!==404&&status!==410){
              const e=Object.assign(Error('Image request returned HTTP '+status),{code:'image_http',status,retryable:status===429||status>=500})
              if(!(status>=500)){fatal=e;return}
              // The provider already retried. Drain independent leaves
              // before one parent replan. Never poison the no-data index.
              if(!failures)failures=new Map()
              failures.set(req.key,e);unav.add(req.key)
              if(req.wave===1)degraded=true
              return
            }
            if(req.optional){if(status===404||status===410)t._mt.add(req.key);unav.add(req.key);return}
            if(status===404||status===410){t._mt.add(req.key);unav.add(req.key);repl=true}
            else if(!a.mercator&&status>=500&&!ret.has(req.key)){ret.add(req.key);q.push(req)}
            else{unav.add(req.key);repl=true}
          }
          let pending
          const near=df&&t.preferVisible&&t.manifest.radius&&!t.flightActive&&t.adapter.global&&!a.mercator&&_ab(t.view.tilt||0)<.5
          const level=settled.coherence.uniformLevel
          // Keep the center preview alive until the measured cut can
          // adopt its inputs together with the missing coarse coverage.
          const adopt=!busy&&!stream&&t._zoom&&(fb||near)&&t.previewVersion===ver
          const coarse=rough||provisional&&t._zoom&&settled.coherence.maximumLevel<t._zoom.level&&
            !(adopt&&near&&fb&&t._zoom.stream.retainDetail(q,level,ic))
          if(adopt&&!coarse){
            stream=t._zoom.stream;t._zoom=null;stream.detach();w.handles.add(stream.work);stream.work=w
          }
          // Retain matching provider inputs across
          // same-view estimates and small measured cuts without opening
          // the full socket window for a coarse terrain checkpoint.
          const provider=a.mercator&&t.preferVisible&&!t.flightActive
          if(df&&!busy&&(provider||!coarse&&(fb||near&&level&&reqs.length<=192)&&(stream||reqs.length>=12))){
            if(!stream)stream=new ImageryStreamQueue(pl,im,w)
            pending=stream.attach(q,r=>t._texFor(r,'imagery/'+pool.imageryVersion+'/'+r.key,im).imageRequest,failed,signal,
              rough?conc:ic)
          }
          if(!guard&&near&&fb&&!busy&&level>=12&&wv.wave1.length&&pool.gpuTextureBytes+(reqs.length+3)*tB<pool.maximumTextureBytes*.8){
            guard=new TerrainWork()
            t._warmTiles(pool,planForegroundWarming(t.view,src,t.manifest.radius,_mx(11,_mn(13,level-2)),pool,t._mt),wv.desiredKeys,guard)
            w.handles.add(guard)
          }
          // A measured intermediate cut can also own slow individual GETs.
          // Drop those on replacement and keep view-owned streams reusable.
          const pass=df&&t.preferVisible&&(!fb||provisional&&!pending)?new TerrainWork():w
          if(pass!==w)w.handles.add(pass)
          const frames=progressFrames(t.tasks,pass,fb&&!busy,()=>{
            if(!t.closed&&t.images===im&&t.navigation.version===ver&&!displaced())t.scheduleFrame()
          })
          const pump=()=>{
            pending?.pull?.()
            while(!repl&&!tight&&!t._id&&act.size<conc&&q.length){
              if(w.cancelled||t.closed||t.images!==im||(!busy&&t.interactionActive))return
              const req=q.shift();if(unav.has(req.key)||pool.hasResident(req.level,req.row,req.column,false))continue
              if(req.wave&&pv.size&&pl.poolTextureCapacity().availableBytes<tB)for(const s of pv)if(!settled.targetKeys.has(s.key)&&!settled.targetTiles.some(r=>r.level>s.level&&(r.row>>(r.level-s.level))===s.row&&(r.column>>(r.level-s.level))===s.column&&!pool.hasResident(r.level,r.row,r.column,false))){pool.retireTile(s,'replaced');pv.delete(s)}
              const p=t._admit(pool,req,req.priority,pass,{excludeKeys:req.wave===0?wv.desiredKeys:settled.targetKeys,noEvict:provisional||req.optional}).then(res=>{
                if(w.cancelled||t.closed||t.images!==im)return
                if(!res.admitted){if(res.reason==='capacity'&&!req.optional)tight=true;return}
                if(!res.alreadyResident){
                  if(!req.wave||!fb)pv.add(res.slot)
                  pl.surfaceMetrics.progressiveImageryCuts=(pl.surfaceMetrics.progressiveImageryCuts||0)+1
                  frames.note(!pending?.waiting.size&&!q.length&&act.size<=2)
                }
              },er=>{
                if(w.cancelled||er.name==='AbortError')return
                if(er.code==='image_http'){
                  if(req.key.startsWith('0/'))throw er
                  failed(req,er.status)
                  return
                }
                throw er
              })
              // A single listener per receipt avoids attaching another
              // Promise.race handler to every slow tile on every arrival.
              const tr=p.catch(e=>{if(!fatal)fatal=e}).finally(()=>{
                act.delete(tr)
                signal()
              })
              act.add(tr);pending?.pull?.()
            }
          }
          try{
            while((pending&&stream.waiting||q.length||act.size)&&!repl&&!tight&&!fatal&&!t._id&&!canMeasure()&&busy===t.interactionActive){
              w.check();pump()
              if(!act.size&&!(pending&&stream.waiting)||partial&&pending&&!q.length&&pending.waiting.size<=ic)break
              t._nw.add(signal)
              try{await new _P(r=>{wake=r})}finally{t._nw.delete(signal)}
            }
          }finally{
            if(t._id&&pending&&fb&&!tight&&!fatal&&!repl&&!busy){
              if(!guard)w.handles.add(guard=new TerrainWork())
              stream.detach(r=>{if(r.wave===1)t._warmTiles(pool,[r],null,guard,true)})
            }else stream?.detach()
            if(pass!==w){w.handles.delete(pass);pass.cancel()}
            if(act.size)await _P.allSettled([...act])
            frames.cancel()
          }
          if(fatal)throw fatal;w.check()
          if(t._id||displaced())continue
          if(tight&&provisional){
            if(refining()||t.interactionActive){t.scheduleFrame();await t._waitNav(w);w.check()}
            settled=null;continue
          }
          if(tight||repl||degraded){
            if(tight)tBud=_mx(rts.length*tB,_fl(_mn(tBud*.85,pl.maximumSurfaceGpuBytes-cg())))
            ++attempts;settled=null;continue
          }
          if(partial)continue
        }
        if(t.interactionActive){t.scheduleFrame();await t._waitNav(w);settled=null;continue}
        if(canMeasure()||busy&&!fb){settled=null;continue}
        if(settled.targetTiles.some(tl=>!pool.hasResident(tl.level,tl.row,tl.column,false))){++attempts;continue}
        const terrainPending=refining()
        // The scale hint is only a bridge until this cut's coherent
        // imagery is resident. A slow terrain checkpoint must not freeze it.
        if(terrainPending&&plan.spec.previewTarget===undefined){
          t.scheduleFrame();await t._waitNav(w)
          continue
        }
        const {doms,anc,lookup}=settled.index||indexSettledTarget(settled,pool,src.maximum_level)
        t.settledImagery={plan,images:im,version:ver,settled,lookup,doms,anc,locked:true}
        const wr=t._wrap(plan)
        if(pv.size){if(pool.gpuTextureBytes>pool.maximumTextureBytes*.85)for(const s of pv)if(!wv.desiredKeys.has(s.key))pool.retireTile(s,'replaced');pv.clear()}
        t.tileResolver.resolveCut(wr,{nowMs:t.tasks.nowMs(),frameSerial:++t._pf,maxLevel:src.maximum_level,targetByCell:lookup,settledTargets:doms,settledAncestors:anc,settledCoherent:true,allowDowngrade:true,enableFade:false,force:true,...t._subO(t.selectionProjection||t.imageryProjection,wr)})
        t._sync(plan,wr)
        if(terrainPending){
          plan.spec.previewTarget=undefined
          t.scheduleFrame();await t._waitNav(w)
          continue
        }
        const ai=[]
        for(const d of plan.spec.draws){
          if(d.visible===false||d.imageryMask===0)continue
          if(_ia(d.subtiles)){
            for(const st of d.subtiles){
              if(!st.textureKey)continue
              if(d.mercator){if(st.target)ai.push(st.textureKey);continue}
              if(!st.wholePatch&&d.imageryMask!==undefined){
                const q=((st.subRow>>(st.k-1))<<1)|(st.subCol>>(st.k-1))
                if(!(d.imageryMask&(1<<q)))continue
                if(fb&&st.k>=2&&!(fbE(fb,d.slot,st.k,st.subCol,st.subRow)>0))continue
              }
              ai.push(st.textureKey)
            }
          }else ai.push(d)
        }
        const coh=_ac(ai,{measured:Boolean(fb)})
        if(t.previewVersion===ver&&t._zoom)t._stopZoom()
        if(coh.coherent)pool.markSettled(settled.targetKeys)
        if(fb&&a.mercator)rememberMercatorView(pool,plan.spec.camera,settled,coh,t.targetPixelError)
        else if(fb&&coh.coherent&&(coh.uniformLevel>0||settled.index)&&settled.coherence.uniformLevel===coh.uniformLevel){
          const level=coh.maximumLevel
          pool.uniformViews=[{camera:plan.spec.camera,level,error:settled.peakError,target:t.targetPixelError,
            tiles:settled.targetTiles,lookup:settled.index?.lookup},
            ...(pool.uniformViews||[]).filter(v=>v.level!==level)].slice(0,2)
        }
        Object.assign(plan.spec,{imageryError:a.mercator&&!coh.coherent?null:settled.imageryError,tileLimited:settled.tileLimited,anchorLimited:settled.anchorLimited,
          sourceLimited:settled.sourceLimited,imageryMissing:settled.imageryMissing,imageryCoherence:coh,mixedImageLevels:coh.uniformLevel===null,
          coherentTarget:Boolean(coh.coherent),previewTarget:undefined})
        await t._wFr(w)
        if(!t._id&&settled.imageryFailure)throw settled.imageryFailure
        if(!t._id)break
      }
    }finally{if(guard){w.handles.delete(guard);guard.cancel()}stream?.close();fb?.release()}
  }
  refineImagery(c,v,e){
    const t=this,w=new TerrainWork(),im=t.images;t.imageryWork=w;t._iv=v;t._is=im;t.imageryFailure=null
    const j=t._stream(c,v,e,w).catch(er=>{if(er.name!=='AbortError'&&!w.cancelled&&v===t.navigation.version&&t.images===im){t.imageryFailure={version:v,images:im,error:er};t.onState({phase:'imagery-limited',error:er})}}).finally(()=>{
      t.imageryJobs.delete(j)
      if(t.imageryWork===w){
        t.imageryWork=null;t._iv=-1;t._is=null
        const nx=t._id;t._id=null
        if(nx&&!w.cancelled&&!t.closed&&!t.paused&&nx.ver===t.navigation.version&&t.images===im)t.refineImagery(nx.rev,nx.ver,nx.aErr)
        // The last presentation resolves _wFr before the foreground job
        // clears. There may be no subsequent frame to trigger warming.
        else if(!w.cancelled&&!t.closed&&!t.paused&&v===t.navigation.version&&t.images===im)t.onImageryIdle?.()
      }
    })
    t.imageryJobs.add(j)
  }
  // Do not compete with an immediate follow-up gesture or the last fade.
  setRegionalWarmingReady(ready){
    if(!ready)this._cancelWarm()
    else if(df&&this.preferVisible&&this._warmTimer==null)this._warmTimer=this.tasks.platform.setTimer(()=>{this._warmTimer=null;this._startWarm()},FADE)
  }
  _cancelWarm(){
    const t=this
    if(t._warmTimer!=null){t.tasks.platform.clearTimer(t._warmTimer);t._warmTimer=null}
    if(t._warmWork){t._warmWork.cancel();t._warmWork=null;t._warmKey=null}
    t.regionalWarmingActive=0;t.regionalWarmingQueued=0
  }
  _startWarm(){
    const t=this,pl=t.pipeline,pool=t.imageryPool,plan=pl.displayedCut,v=t.view
    if(!df||!t.preferVisible||!t.adapter.global||t.adapter.mercator||!t.manifest.radius||t.closed||t.paused||t.interactionActive||t.flightActive||t.imageryWork||!v||v.range>150000||!plan||plan.root||!pool||pool.destroyed||plan.spec.images!==pool.sourceToken)return
    const wk=plan.spec.id+':'+t.imageryVersion
    if(t._warmWork||t._warmKey===wk)return
    const a=t.adapter,src=a.source,mx=src.maximum_level,tB=_rb(src.tile_size,src.tile_size,t.mipmaps)
    if(pool.gpuTextureBytes+tB>pool.maximumTextureBytes*.85||pl.poolTextureCapacity().availableBytes<tB*2)return
    const queue=planRegionalWarming(plan.spec,v,a,pool,t._mt)
    t._warmKey=wk;if(!queue.length)return
    const w=new TerrainWork(),exK=t.settledImagery?.settled?.targetKeys||null
    t._warmWork=w;t.regionalWarmingQueued=queue.length;t.regionalWarmingActive=0
    const ok=()=>!w.cancelled&&!t.closed&&!t.paused&&!t.interactionActive&&!t.flightActive&&!t.imageryWork&&pool===t.imageryPool&&!pool.destroyed&&pool.gpuTextureBytes+tB<=pool.maximumTextureBytes*.85&&pl.poolTextureCapacity().availableBytes>=tB*2
    const admit=async()=>{
      while(queue.length&&ok()){
        const tl=queue.shift();t.regionalWarmingQueued=queue.length
        if(t._mt.has(tl.key)||pool.finestResident(tl,mx)?.effectiveLevel>=tl.level)continue
        ++t.regionalWarmingActive
        try{await t._admit(pool,tl,tl.priority,w,{excludeKeys:exK,noEvict:true})}
        catch(er){if(t._warmWork===w&&er?.code==='image_http'&&(er.status===404||er.status===410))t._mt.add(tl.key)}
        finally{if(t._warmWork===w)--t.regionalWarmingActive}
      }
    }
    const j=_P.allSettled([admit(),admit()]).finally(()=>{
      if(t._warmWork===w){t._warmWork=null;t.regionalWarmingQueued=0}t.imageryJobs.delete(j)})
    t.imageryJobs.add(j)
  }
  _wakeNav(){if(this._nw.size){for(const f of[...this._nw])f();this._nw.clear()}}
  _waitNav(w){let f;const p=new Promise(r=>{f=r;this._nw.add(r)});return w.wait({promise:p,cancel:()=>{this._nw.delete(f);f()}})}
  cancelImagery(keepZoom=false){if(!keepZoom)this._stopZoom();this._cancelWarm();this._id=null;this._wakeNav();this.imageryWork?.cancel()}
  queryTerrain(x,y,o){return this.heightQueries.query(x,y,o)}
  capturedDraw(h,sl){
    const rs=_cd(h),pk=!_ia(rs);let lo=0,hi=rs.length-1
    while(lo<hi){const m=(lo+hi)>>>1;if((pk?rs.slotAt(m):rs[m].slot)<sl)lo=m+1;else hi=m}
    if((pk?rs.slotAt(lo):rs[lo]?.slot)!==sl||!rs.length)throw Error('Ground sample does not belong to its captured cut')
    return drawAt(rs,lo)
  }
  groundCapture(){return this.pipeline.displayedCut?.spec.groundCapture||this.pipeline.rootCut?.spec.groundCapture}
  queryGround(lon,lat,o){return this.groundGrid.query(lon,lat,o)}
  setImagerySource(desc,url){
    const t=this,a=imageGrid(desc),pl=t.pipeline
    if(typeof url!=='function'||t.closed)throw Error('Invalid imagery source')
    t._cancelWarm();t._warmKey=null
    if(t._sp){t._cSlots(t._sp);t._sp.destroy();t._sp=null}
    if(t.images!==t._cimg){if(t.imageryPool?.sourceToken===t.images){t._cSlots(t.imageryPool);t.imageryPool.retireAll('source_switch')}pl.releaseSource(t.images)}
    else t._rsrc.add(t.images)
    const src=pl.createSource(desc.id,t.imageTransport,a.mercator)
    t._mt.clear();t.cancelImagery();t.navigation.work?.cancel();t.images=src;t.adapter=a;t.resolveTile=url
    if(df)t._idsc.clear()
    t._sp=t._mkP(src,++t.imageryVersion,a);t.navigation.restore=true;t.navigation.invalidate()
  }
  _rps(){
    const t=this
    for(const s of t._rsrc){const p=t.retiredPools.get(s);if(p){t.retiredPools.delete(s);t._cSlots(p);p.destroy()}t.pipeline.releaseSource(s)}
    t._rsrc.clear()
    for(const[s,p]of[...t.retiredPools])if(s!==t.images){t.retiredPools.delete(s);t._cSlots(p);p.destroy()}
  }
  retry(){
    const t=this,nav=t.navigation,ver=nav.version,f=t.imageryFailure,p=t.pipeline.displayedCut,s=p?.spec
    // A stationary, complete terrain cut can retry the failed image
    // inputs directly. Preserve known no-data siblings and loaded tiles.
    if(f&&f.images===t.images&&f.version===ver&&nav.phase==='settled'&&!nav.requested&&
       !t.closed&&!t.paused&&!t.pipeline.surfaceLost&&!t.imageryWork?.cancelled&&
       !p?.root&&s?.dynamicBindings&&s.images===t.images&&s.viewVersion===ver&&t.previewVersion===ver){
      t.imageryFailure=null
      if(t.imageryWork){t._id={rev:s.revision,ver,aErr:s.achievedError};t._wakeNav()}
      else t.refineImagery(s.revision,ver,s.achievedError)
      return
    }
    t._mt.clear();t.imageryFailure=null;nav.invalidate()
  }
  pause(){const t=this;t.paused=true;t.groundGrid.cancel();t.cancelFrame();t.cancelImagery();t.navigation.pause()}
  resume(){const t=this;t.paused=false;t.navigation.resume();t.scheduleFrame()}
  async whenIdle(){const t=this;await t.navigation.whenIdle();await _P.all(t.imageryJobs);return t.navigation.phase}
  destroy(){
    const t=this
    if(!t.closing){
      t.closed=true;t.cancelFrame();t.unsubscribe();t.cancelImagery();t._us?.();t._us=null;t._cSlots()
      t.closing=(async()=>{
        await _P.all([t.heightQueries.destroy(),t.groundGrid.destroy(),t.navigation.destroy(),...t.imageryJobs])
        // A host may retain a destroyed viewer to inspect its final stats.
        // Release the settled cut and its cell lookup once all jobs exit.
        t.settledImagery=null
        if(df)t._idsc.clear()
        t.tileResolver.destroy();t.imageryPool.destroy();t._sp?.destroy();t._sp=null
        for(const p of t.retiredPools.values())p.destroy();t.retiredPools.clear();t._tc.clear();await t.pipeline.destroy()
      })()
    }
    return t.closing
  }
}
module.exports={TerrainScene,quadrantBinding,overlapsProjection}
