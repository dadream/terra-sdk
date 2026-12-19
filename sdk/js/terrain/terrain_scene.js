'use strict'
const{max:_mx,min:_mn,abs:_ab,floor:_fl,hypot:_hy,fround:_fd,tan:_tn,ceil:_cl,log2:_lg,PI:_PI}=Math,{isFinite:_if,isInteger:_ii}=Number,{isArray:_ia}=Array,{freeze:_fr}=Object,_P=Promise
const{FramePipeline}=require('../runtime/frame_pipeline')
const{surfaceBuffer,surfaceImage}=require('../runtime/frame_surfaces')
const{ImageryAdapter,tileKey:_tk,parentCell:_pc,cellRectangle:_cr}=require('../imagery/terra_imagery_adapter')
const {ImageryStreamQueue,zoomFootprint}=require('../imagery/imagery_stream_queue')
const{ImageryResidencyPool}=require('../imagery/imagery_residency_pool')
const{TileBindingResolver}=require('../imagery/tile_binding_resolver')
const{computeSettledTarget:_cst,planProgressiveWaves:_ppw,auditCoherence:_ac}=require('../imagery/imagery_planner')
const{cameraSnapshot:_cs}=require('../camera/terra_camera_snapshot')
const{depthEncoding:_de,projectionMatrix:_pm}=require('../camera/depth_encoding')
const{sharedTables,explicitUV,layoutKey,planLayout,buildLayout}=require('./layout_assets')
const{nativeEvenLayout}=require('./quadrant_mesh')
const{isEvenPattern:_iep,getSubtileIndexTable:_gsit,patternContainsCell:_pcc,subtileCell:_sc,subtileUvTransform:_sut,latticeToUvCell:_luc,MINI_MAX_SUBTILE_DEPTH}=require('./subtile_index_table')
const{TerrainNavigation,TerrainWork,INTERMEDIATE_TERRAIN_THRESHOLD}=require('./terrain_navigation')
const{prepareImageryProjection:_pip,projectedTexelBound:_ptb,subtileErrorEstimate:_see,fragmentBounds,retainedFragmentBounds,frustumVisibility:_fv}=require('./imagery_error')
const{oddSubtileLayoutSteps,oddSubtileRanges}=require('./odd_subtile_layout')
const{GroundGrid}=require('./ground_grid')
const{ResidentGroundIndex}=require('./resident_eye_ground')
const{captureDraws:_cd,drawAt,hasOffscreen:_ho,hasVisible:_hv}=require('./capture_draws')
const{TerrainHeightQueries}=require('./terrain_height_queries')
const{groundEnvelope:_ge}=require('./ground_envelope')
const{rgbaBytes:_rb}=require('../imagery/texture_bytes')
const{abortError:_ae}=require('../transport/hal_response')

const tid=t=>`${t.level}/${t.row}/${t.column}`
const unsc=_fr({uvScale:1})
const df=typeof TERRA_DESKTOP_WEB==='undefined'||TERRA_DESKTOP_WEB
const SCAN=2,FADE=150,NAT_B=110376,ODD_B=220000,MAX_WARM_TILES=20
const isOdd=p=>_ii(p)&&p>=4&&p<=7
const layD=new WeakMap(),cornerC=new WeakMap()
function _mc(m,p){
  if(!m||!_iep(p))return null
  let c=cornerC.get(m);if(c!==undefined)return c
  const bIdx=(lx,ly)=>{const[bx,by]=_luc(p,2,lx,ly);return(((bx>>1)+(by>>1)*2)*4+(bx&1)+2*(by&1))*7}
  const i0=bIdx(0,0),i1=bIdx(2,0),i2=bIdx(0,2)
  if(!_if(m[i0])||!_if(m[i1])||!_if(m[i2])){cornerC.set(m,null);return null}
  c=new Float64Array(10)
  for(let a=0;a<3;++a){
    const c0=.5*(m[i0+a]+m[i0+3+a]),ex=(m[i1+a]+m[i1+3+a])-(m[i0+a]+m[i0+3+a]),ey=(m[i2+a]+m[i2+3+a])-(m[i0+a]+m[i0+3+a])
    const p0=c0-.125*ex-.125*ey
    c[a]=p0;c[3+a]=p0+ex;c[6+a]=p0+ey
  }
  let pad=0
  for(let ly=0;ly<4;++ly)for(let lx=0;lx<4-ly;++lx){
    const idx=bIdx(lx,ly);if(!_if(m[idx]))continue
    const pts=lx+ly===3?[[lx,ly],[lx+1,ly],[lx,ly+1]]:[[lx,ly],[lx+1,ly],[lx,ly+1],[lx+1,ly+1]]
    for(let a=0;a<3;++a){
      let lo=Infinity,hi=-Infinity
      const p0=c[a],ex=(c[3+a]-p0)*.25,ey=(c[6+a]-p0)*.25
      for(const[fx,fy]of pts){const v=p0+ex*fx+ey*fy;if(v<lo)lo=v;if(v>hi)hi=v}
      pad=_mx(pad,lo-m[idx+a],m[idx+3+a]-hi)
    }
  }
  c[9]=pad;cornerC.set(m,c);return c
}

function prepPos(){
  const{cap,lays,pl,sh,gl,nat}=this._pi
  if(!cap)throw _ae()
  const d=drawAt(_cd(cap),this._px)
  const k=nat&&_iep(d.uvPattern)&&lays.has('n'+d.uvPattern)?'n'+d.uvPattern
    :nat&&isOdd(d.uvPattern)&&lays.has('o'+d.uvPattern)?'o'+d.uvPattern:layoutKey(d)
  return pl.core.prepareGeometry(cap,d.slot,lays.get(k).value.buffers,sh?{origin:d.origin,globe:gl}:null,d.uvPattern)
}
const portPos=(p,cap,d,lay,sh)=>()=>p.core.prepareGeometry(cap,d.slot,lay,sh,d.uvPattern)
const layBuf=(key,data,target)=>({key,kind:'buffer',bytes:data.byteLength,target,*prepare(){return{data}}})
const qNode=(a,q,o={})=>{const[d,r,c]=a;o.level=d<27?d+1:d;o.row=d<27?r*2+(q>>1):r;o.column=d<27?c*2+(q%2):c;return o}
function bindQ(a,n,q,lv,sp,o){
  const b=a.bind(n,lv,o);if(!sp)return b;const s=b.uvScale/2
  if(o){b.uvScale=s;b.uvOffset[0]+=(q%2)*s;b.uvOffset[1]+=(q>>1)*s;return b}
  return{...b,uvScale:s,uvOffset:[b.uvOffset[0]+(q%2)*s,b.uvOffset[1]+(q>>1)*s]}
}
const quadrantBinding=(a,d,q,lv)=>bindQ(a,qNode(d.anchor,q),q,lv,d.anchor[0]>=27)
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
    const{sources,weights,uv,cells,indices,triangles}=nativeEvenLayout(l.value.buffers['p'+pat],pat,64)
    return{buffers:{sources,weights,uv,cells,indices},metadata:{triangles,splitTriangles:0,native:true}}
  }})
const oddLay=(pl,src,sh,pat)=>pl.requestCpuAsset({source:src,key:'terrain/oddsub/'+pat,
  footprint:{bytes:ODD_B,workspaceBytes:ODD_B},dependencies:[sh],cacheWhileIdle:pl.retainGeometry,
  *prepare([l]){return yield*oddSubtileLayoutSteps(l.value.buffers['p'+pat],l.value.buffers.p4294967295)}})
const mkQB=(c,ch)=>({texture:ch.textureKey,handle:ch.handle,rect:_fr(_cr(c,ch)),textureKey:ch.textureKey})
function fbE(fb,sl,k,c,r){
  const sg=fb.subErrors?(fb.subGrid||4):0
  if(!sg)return fb.errors[4*sl+(((r>>(k-1))<<1)|(c>>(k-1)))]
  const sd=sg===16?4:sg===8?3:2,sb=sg*sg
  if(k>=sd)return fb.subErrors[sl*sb+(r>>(k-sd))*sg+(c>>(k-sd))]
  let mx=0;const st=1<<(sd-k),x0=c*st,y0=r*st,o=sl*sb
  for(let dy=0;dy<st;++dy)for(let dx=0;dx<st;++dx){const v=fb.subErrors[o+(y0+dy)*sg+x0+dx];if(v>mx)mx=v}
  return mx
}

class TerrainScene{
  constructor({manifest:m,imagery:im,recordUrl:ru,tileUrl:tu,maximumTileBytes:mtb,targetPixelError:tpe=1.25,maximumTiles:mt=96,
    onState=()=>{},onFrame=()=>{},onImageryIdle,requestPresentation=null,mipmaps=false,shaded=false,preferVisible=false,maxHorizonFragments=0,imageTransport,...o}){
    const t=this;t.adapter=new ImageryAdapter(im)
    if(!m||!_if(m.radius)||m.radius<0||typeof tu!=='function'||!_ii(mtb)||mtb<1||
        !_ii(mt)||mt<im.level_zero_rows*im.level_zero_columns)throw Error('Invalid scene config')
    const ms=df?(preferVisible?6:4):MINI_MAX_SUBTILE_DEPTH,dm=m.patchDimension||64
    Object.assign(t,{manifest:m,resolveTile:tu,maximumTileBytes:mtb,targetPixelError:tpe,maximumTiles:mt,onFrame,onState,onImageryIdle,
      preferVisible,shaded,requestPresentation,mipmaps:mipmaps&&!!o.renderHAL.webgl2,maxSubGridDepth:ms,maxHorizonFragments,
      _st:m.radius>0&&dm===64?_gsit(ms,64):null,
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
    t.images=pl.createSource(im.id,t.imageTransport);t.imageryPool=t._mkP(t.images,0,t.adapter);t._sp=null
    t.tileResolver=new TileBindingResolver({pool:t.imageryPool,adapter:t.adapter,fadeDurationMs:FADE,nowMs:()=>t.tasks.nowMs()})
    t._bindP(t.imageryPool);t.groundGrid=new GroundGrid(t);t.heightQueries=new TerrainHeightQueries(t,ru)
    t.unsubscribe=pl.onSurfaceChange(ev=>{
      if(ev==='lost'){
        t._cancelWarm();t.groundGrid.cancel();t.cancelImagery();t.cancelFrame();t._cSlots();t.settledImagery=null
        t.imageryPool.setEpoch(pl.surfaceEpoch,{retireHandles:false})
        if(t._sp){t._sp.setEpoch(pl.surfaceEpoch,{retireHandles:false});t._sp.destroy();t._sp=null}
      }else if(ev==='restored'){
        t.imageryPool.setEpoch(pl.surfaceEpoch,{retireHandles:false})
        if(t.view)pl.renderHAL.setViewport(t.view.width,t.view.height)
      }else t.scheduleFrame()
    })
    t.navigation=new TerrainNavigation({pipeline:pl,source:t.source,recordUrl:ru,rootFragments:m.radius?16:2,
      prioritizeInitialPrecision:df&&preferVisible&&m.radius>0,
      publish:(c,r,w,v,e)=>t.publish(c,r,w,v,false,e),
      onState:st=>{
        const ta=st.phase!=='settled'&&st.phase!=='limited'&&st.phase!=='idle'
        if(pl.terrainActive!==ta){pl.terrainActive=ta;if(!ta)pl.wake()}
        t._wakeNav();t.onState(st)
        if(t.shaded&&(st.phase==='settled'||st.phase==='limited'&&t.navigation.displayVersion===st.version))t.groundGrid.update(t.view)
      }})
  }
  get interactionActive(){return this._ia}
  set interactionActive(v){const b=!!v;if(this._ia===b)return;this._ia=b;if(b)this._cancelWarm();else this._wakeNav()}
  _ret(h,b){
    const t=this,p=t.pipeline.retirePoolTexture(h,b);t._pret.add(p);t._prb+=b
    p.finally(()=>{t._pret.delete(p);t._prb=_mx(0,t._prb-b)});return p
  }
  _mkP(st,iv,a){
    const t=this,pl=t.pipeline,sz=a.source.tile_size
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
    t.imageryPool=t._sp;t._sp=null
    if(o&&!o.destroyed)t.retiredPools.set(o.sourceToken,o)
    t.tileResolver.setPool(t.imageryPool,t.adapter);t._bindP(t.imageryPool)
  }
  _wrap(pl){
    const t=this;let w=t._cwr.get(pl);if(w)return w
    w={plan:pl,draws:pl.resolved,specDraws:pl.spec.draws,mKeys:new Set(),synced:false,
      boundSourceToken:null,boundImageryVersion:-1,boundEpoch:-1,boundResidencyVersion:-1,activeFadeCount:0}
    t._cwr.set(pl,w);t._tc.add(w);t.tileResolver.registerCut(w,t.adapter)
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
      const nk=new Set()
      for(const sl of t.tileResolver.getBoundSlots(w))if(sl?.state==='resident'&&sl.handle){nk.add(sl.textureKey);t._mir(pl,sl.textureKey,sl.handle)}
      for(const k of w.mKeys)if(!nk.has(k)){const e=pl.pinnedByName.get(k);if(e?.poolOwned){e.pins.delete(pl);pl.pinnedByName.delete(k)}}
      w.mKeys=nk;w.synced=true
      if(nk.size){
        const ts=new Set();for(const rt of t.adapter.rootTiles())ts.add(tid(rt))
        for(const k of nk)ts.add(k.slice(k.indexOf('/',k.indexOf('/')+1)+1));pl.spec.tiles=ts
      }
    }
  }
  _prune(keep=null){
    const t=this
    for(const w of[...t._tc]){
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
    const rt=t.pipeline.rootForImages(p.spec.images)
    if(rt?.spec?.dynamicBindings&&!rt.spec._rs){t._sync(rt,null);rt.spec._rs=true}
    if(t._tc.size>1||(t._tc.size===1&&!t._cwr.has(p)))t._prune(p)
    const pl=t.imageryPool
    if(p.root||!pl||pl.destroyed||p.spec.images!==pl.sourceToken){if(!p.spec._rs){t._sync(p,null);if(p.root)p.spec._rs=true}return{fading:false}}
    const w=t._wrap(p),pr=t.imageryProjection
    const reproject=df&&t.preferVisible&&!t.flightActive&&pr&&p.spec.camera&&
      (pr.camera.range>p.spec.camera.range*1.000001||_ab(pr.camera.yaw-p.spec.camera.yaw)>1e-6)
    // The old target describes the old projection. Reuse resident detail
    // across its boundary during rotation and outward zoom.
    if(reproject)p.spec.coherentTarget=false
    const s=!reproject&&t.settledImagery?.plan===p&&t.settledImagery.images===pl.sourceToken&&t.settledImagery.locked?t.settledImagery:null
    if(t.flightActive&&w.synced&&!w.activeFadeCount&&w.boundResidencyVersion===pl.residencyVersion&&w.boundSourceToken===pl.sourceToken&&w.boundEpoch===pl.epoch&&w.boundImageryVersion===pl.imageryVersion&&(s?w.sr===s:!w.sr)&&(!t._st||w.proj===pr))return{fading:false}
    const fs=++t._pf;pl.advanceFrame(fs)
    const mx=t.adapter.source.maximum_level,ml=reproject?mx:p.spec.coherentCap??mx,so=t._subO(pr,w)
    const o=s?{nowMs:f.time,frameSerial:fs,maxLevel:mx,targetByCell:s.lookup,settledTargets:s.doms,settledAncestors:s.anc,settledCoherent:true,allowDowngrade:true,enableFade:false,force:!w.synced||w.boundResidencyVersion!==pl.residencyVersion,...so}
      :{nowMs:f.time,frameSerial:fs,maxLevel:ml,enableFade:w.synced,...so}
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
  _cap(pool,b,w,exK=null,fg=false){
    const t=this,pl=t.pipeline,fits=()=>fg?(pl.maximumSurfaceGpuBytes-(pl.gpuBytes-pl.gpuFeedbackBytes)>=b):pl.canAdmitPoolTexture(b)
    t._prune()
    return(async()=>{
      for(;;){
        w.check();if(t.closed||pool.destroyed)throw _ae()
        if(fits())return true
        const av=fg?(pl.maximumSurfaceGpuBytes-(pl.gpuBytes-pl.gpuFeedbackBytes)):pl.poolTextureCapacity().availableBytes
        if(av+t._prb>=b&&t._pret.size){await t._wAny(t._pret,w);continue}
        const nd=_mx(b,b-_mx(0,av+t._prb)),dv=pool.desiredVersion
        let ev=pool.evictForBytes(nd,{excludeKeys:exK,desiredVersion:dv})
        if(!ev.length&&pool.fadePinnedCount>0&&pool===t.imageryPool){
          for(const cw of t._tc)if(cw.plan.spec.images===pool.sourceToken&&cw.activeFadeCount>0){t.tileResolver.resolveCut(cw,{nowMs:Infinity,enableFade:false,force:true});t._sync(cw.plan,cw)}
          ev=pool.evictForBytes(nd,{excludeKeys:exK,desiredVersion:dv})
        }
        if(!ev.length)ev=pool.evictForBytes(nd,{excludeKeys:exK,desiredVersion:dv,allowCurrentFrame:true})
        if(!ev.length&&pool!==t.imageryPool&&t.imageryPool&&!t.imageryPool.destroyed){
          const iv=t.imageryPool.desiredVersion+1
          ev=t.imageryPool.evictForBytes(nd,{desiredVersion:iv})
          if(!ev.length)ev=t.imageryPool.evictForBytes(nd,{desiredVersion:iv,allowCurrentFrame:true})
        }
        if(fits())return true
        if(t._pret.size){await t._wAny(t._pret,w);continue}
        if(!ev.length)return false
      }
    })()
  }
  async _admit(pool,tl,pr,w,{pinnedByRoot:pbr=false,excludeKeys:exK=null,isRoot:ir=false,noEvict:ne=false}={}){
    w.check();const t=this,pl=t.pipeline,ex=pool.getResident(tl.level,tl.row,tl.column,false)
    if(ex){if(pbr&&!ex.pinnedByRoot)pool.pinRoot(ex,true);return{admitted:true,slot:ex,alreadyResident:true}}
    const k=`imagery/${pool.imageryVersion}/${_tk(tl)}`,d=t._texFor(tl,k,pool.sourceToken)
    const sl=pool.beginTile({level:tl.level,row:tl.row,column:tl.column,atlas:false,bytes:d.bytes,priority:pr,pinnedByRoot:pbr,state:'loading',desiredVersion:pool.desiredVersion})
    if(sl.state==='resident')return{admitted:true,slot:sl,alreadyResident:true}
    const dup=t.poolSlots.get(sl)
    if(dup){await w.wait({promise:dup.promise,cancel:()=>{}});const c=pool.getResident(tl.level,tl.row,tl.column,false);return c?{admitted:true,slot:c}:{admitted:false,reason:'aborted'}}
    let h
    for(;;){
      if(ne){if(!pl.canAdmitPoolTexture(d.bytes)){pool.cancelTile(sl);return{admitted:false,reason:'capacity'}}}
      else if(!await t._cap(pool,d.bytes,w,exK)){pool.cancelTile(sl);return{admitted:false,reason:'capacity'}}
      w.check()
      try{h=pl.admitPoolTexture(d,pr);break}
      catch(e){if(e.code!=='gpu_capacity'||ne){pool.cancelTile(sl);if(ne&&e.code==='gpu_capacity')return{admitted:false,reason:'capacity'};throw e}if(t._pret.size)await t._wAny(t._pret,w)}
    }
    const rec={handle:h,pool,promise:h.promise};t.poolSlots.set(sl,rec)
    try{
      const up=await w.wait(h);if(t.poolSlots.get(sl)===rec)t.poolSlots.delete(sl)
      if(w.cancelled||t.closed||pool.destroyed||pool.epoch!==up.epoch){t._ret(up.handle,up.bytes);pool.cancelTile(sl);throw _ae()}
      const ov=pool.gpuTextureBytes+up.bytes-pool.maximumTextureBytes
      if(ov>0){
        if(ne){t._ret(up.handle,up.bytes);pool.cancelTile(sl);return{admitted:false,reason:'capacity'}}
        let ev=pool.evictForBytes(ov,{excludeKeys:exK,desiredVersion:pool.desiredVersion})
        if(!ev.length&&pool.fadePinnedCount>0&&pool===t.imageryPool)
          for(const cw of t._tc)if(cw.plan.spec.images===pool.sourceToken&&cw.activeFadeCount>0){t.tileResolver.resolveCut(cw,{nowMs:Infinity,enableFade:false,force:true});t._sync(cw.plan,cw)}
        if(pool.gpuTextureBytes+up.bytes>pool.maximumTextureBytes)pool.evictForBytes(pool.gpuTextureBytes+up.bytes-pool.maximumTextureBytes,{excludeKeys:exK,desiredVersion:pool.desiredVersion,allowCurrentFrame:true})
      }
      const res=pool.admitTile({level:tl.level,row:tl.row,column:tl.column,atlas:false,handle:up.handle,bytes:up.bytes,pinnedByRoot:pbr,priority:pr,epoch:up.epoch,desiredVersion:pool.desiredVersion})
      if(!res.admitted){t._ret(up.handle,up.bytes);pool.cancelTile(sl);return{admitted:false,reason:res.reason}}
      return{admitted:true,slot:res.slot}
    }catch(e){
      if(t.poolSlots.get(sl)===rec)t.poolSlots.delete(sl);pool.cancelTile(sl)
      if(ir&&e?.code==='image_http')throw Error('Root imagery HTTP '+e.status);throw e
    }
  }
  async _roots(p,a,w){const rs=a.rootTiles();if(!p.hasAllRoots(rs))await _P.all(rs.map(tl=>this._admit(p,tl,10000,w,{pinnedByRoot:true,isRoot:true})))}
  preview(c,proj,sel=false){
    const t=this,pl=t.pipeline;if(t.closed)throw Error('Scene destroyed')
    if(t._zoom&&['longitude','latitude','range','tilt','yaw','width','height','verticalFov'].some(k=>c[k]!==t._zoom.view[k]))t._stopZoom()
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
    const inV=_fv(sn.projectionView,ip.sides)
    t.frame={projectionScale:[c.height/(c.width*tan),1/tan],projection:_pm(sn,dep),eyeOrigin:sn.cameraPosition,logDepth:dep.factor,
      resolveBindings:(p,f)=>t._resB(p,f),
      reusesProjection:(s,st)=>{
        if(st&&(pl.rootForImages(s.images)?.spec.images!==s.images||s.images!==t.images||s.viewVersion!==t.navigation.version))return false
        if(rep(s))return true;if(df&&t.preferVisible&&!t.flightActive)return false
        const p=s.camera
        return p&&!c.model&&c.model===p.model&&c.range<=p.range&&_ab(c.longitude-p.longitude)<1e-10&&_ab(c.latitude-p.latitude)<1e-10&&
          c.targetHeight===p.targetHeight&&c.tilt===p.tilt&&(c.yaw===p.yaw||c.range===p.range)&&c.width===p.width&&c.height===p.height&&c.verticalFov===p.verticalFov
      },
      reprojectsPan:rep,
      cull:'cw',visible:d=>d.viewVersion===t.previewVersion?d.visible:inV(d.bounds)}
    t.scheduleFrame();return sn
  }
  setView(c,thr,bud={},proj){
    const t=this,p=t.selectionProjection?.camera,pl=t.pipeline,ok=df&&t.preferVisible&&t.manifest.radius&&!t.flightActive
    t._out=!!(ok&&!c.model&&p&&!p.model&&(c.range>p.range*1.000001||
      t._out&&c.range>=p.range*.999999&&_ab(c.tilt-p.tilt)<1e-8&&_ab(c.yaw-p.yaw)<1e-8&&_ab(c.longitude-p.longitude)<1e-8&&_ab(c.latitude-p.latitude)<1e-8))
    t.preview(c,proj,!bud?.continuous);t.selectionProjection=t.imageryProjection
    const{displayedCut:dc,rootCut:rc,surfaceLost:sl}=pl
    const ret=!t.flightActive&&!sl&&dc&&rc&&dc!==rc&&dc.state==='displayed'&&rc.state==='displayed'&&dc.spec.images===rc.spec.images&&dc.spec.source===t.source&&rc.spec.source===t.source
    t.selectTerrain(c,thr,bud,Boolean(ret&&t.frame.reprojectsPan(dc.spec)))
    t.frame.viewVersion=t.previewVersion=t.navigation.version
  }
  selectTerrain(c,thr,bud={},rd=false){
    const t=this,gl=t.manifest.radius>0
    const tt=df&&t.flightActive&&t.preferVisible&&gl&&thr>0?_mx(thr,INTERMEDIATE_TERRAIN_THRESHOLD):thr
    const ib={maximumImageryAnchorDepth:_mx(0,t.adapter.maximumDepth-1),
      imageryAnchorSpan:2*t.adapter.source.tile_size*t.targetPixelError*2*_tn((c.verticalFov||_PI/6)/2)/c.height*(tt>thr?tt/thr:1),
      ...(gl?{terminalCurvatureOnly:true,horizonBaseRing:!t.flightActive,...(t.maxHorizonFragments?{maxHorizonFragments:t.maxHorizonFragments}:null)}:null)}
    t.navigation.setView(c,tt,{...ib,...bud},{reuseDetailCut:rd,rememberView:!df||!t.flightActive})
    // On release keep the displayed surface and the terrain input pool,
    // but stop preparing an intermediate surface for an older pose.
    const stage=t.pipeline?.surfaceStage
    if(df&&bud.continuous&&!t.interactionActive&&stage&&!stage.root&&stage.spec.source===t.source&&
        stage.spec.viewVersion!==t.navigation.version&&t.specs.has(stage.spec)&&t.pipeline.displayedCut)
      t.pipeline.cancelSurfacePlan(stage)
  }
  scheduleFrame(){
    const t=this,pl=t.pipeline;if(t.closed||t.paused||!t.frame||t.frameTask!==null||pl.surfaceLost)return
    if(t.requestPresentation){t.requestPresentation(null);return}
    t.frameTask=t.tasks.scheduleFrame(tm=>{t.frameTask=null;try{t.render(tm)}catch(e){t.onState({phase:'failed',error:e});t.pause()}})
  }
  render(tm){
    const t=this,pl=t.pipeline;if(t.closed||t.paused||!t.frame||pl.surfaceLost)return false
    const ok=pl.renderFrame({...t.frame,flightImages:t.flightActive&&t.images,time:tm,environment:t.environment,debug:t.debug,radius:t.manifest.radius,snapshot:t.snapshot,overlays:t.overlays})
    if(ok){
      if(pl.rootCut?.spec.images===t.images&&t._cimg!==t.images){t._cimg=t.images;t._rps()}
      t.submitted=pl.lastDrawCount
      for(const w of[...t._rwt]){t._rwt.delete(w);w.resolve()}
      t.onFrame(t.snapshot,tm);if(pl.fading)t.scheduleFrame()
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
  texture(tl,k){return this._texFor(tl,k,this.images)}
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
  *build(cap,ls,rt,ver,fine,unav,_f=null,vr=false,_l=this.maximumTiles,_e=this.targetPixelError,_fb=null,pc=null,br=false){
    const t=this,pool=t._pFor(t.images);if(!pool||pool.destroyed)throw _ae()
    const res=new Map(),ds=[],ts=new Set(),a=t.adapter,im=t.images,ms=new Map()
    const proj=pc?.projection||t.selectionProjection||_pip(t.snapshot,t.view)
    const rs=_cd(cap),gl=t.manifest.radius>0,tb=!rt&&t._st
    const pi=df?{cap,lays:ls,pl:t.pipeline,sh:t.shaded,gl,nat:Boolean(tb)}:null
    const buf=(k,data,tgt='vertex')=>{
      if(res.has(k))return k;let d=df&&layD.get(data)
      if(!d||d.key!==k||d.target!==tgt){d=layBuf(k,data,tgt);if(df)layD.set(data,surfaceBuffer(d))}
      res.set(k,d);return k
    }
    for(const r of a.rootTiles())ts.add(tid(r))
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
      const pk=`position/${d.level}/${d.id.join('/')}/${d.fragment}/${d.heightRevision}/${k}/${t.shaded?16:12}`
      if(!res.has(pk)){
        const bd={key:pk,kind:'buffer',target:'vertex',bytes:m.quote.bytes,workspaceBytes:m.quote.workspaceBytes}
        if(pi){bd.prepare=prepPos;bd._pi=pi;bd._px=sl}
        else bd.prepare=portPos(t.pipeline,cap,d,m.lay,t.shaded?{origin:d.origin,globe:gl}:null)
        res.set(pk,bd);gB+=bd.bytes
      }
      if(m.uv===null){m.uv=buf('uv/'+k,m.lay.uv);m.cell=buf('cell/'+k,m.lay.cells);m.idx=buf('index/'+k,m.lay.indices,'index');gB+=m.lay.uv.byteLength+m.lay.cells.byteLength+m.lay.indices.byteLength}
      const qcs=[null,null,null,null],bs=[null,null,null,null]
      for(let q=0;q<4;++q){
        const c=qcs[q]=a.quadrantCell(d.anchor,q),rc=_pc(c,0)
        const ch=(!rt&&pool.finestResident(c,a.source.maximum_level))||pool.getResident(0,rc.row,rc.column,false)
        if(!ch?.handle)throw _ae();ts.add(ch.key);bs[q]=mkQB(c,ch)
      }
      const rec={slot:d.slot,anchor:d.anchor,quadrantCells:qcs,positionsKey:pk,positions:pk,uv:m.uv,cell:m.cell,indices:m.idx,
        count:m.lay.indices.length,vertexCount:m.lay.uv.length/2,cellType:'uint8',shaded:t.shaded,worldOrigin:d.origin,origin:d.origin,
        bindings:bs,visible:Boolean(d.visible),baseRing:Boolean(d.baseRing),imageryMask:d.visible?15:0,viewVersion:rt?-1:ver}
      if(isN||isO){
        const ac={level:d.anchor[0]+a.levelOffset,row:d.anchor[1],column:d.anchor[2]},rc=_pc(ac,0)
        const ch=pool.finestResident(ac,a.source.maximum_level)||pool.getResident(0,rc.row,rc.column,false)
        const os=isO?oddSubtileRanges(m.lay.indices):null,wp=isN?tb.wholePatchSlice(1):os.whole
        rec.uvPattern=d.uvPattern
        if(isN){rec.subtileCapable=true;rec.subtileDimension=64}else rec.oddSub=os
        rec.subtiles=[{k:wp.k,subCol:-1,subRow:-1,offset:wp.offset,byteOffset:wp.byteOffset,count:wp.count,wholePatch:true,
          texture:ch.handle,rect:_sut(d.anchor,a.levelOffset,ch),textureKey:ch.textureKey,mix:1}]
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
        return yield*t.build(cap,ls,rt,ver,fine,unav,null,true,_l,_e,_fb,pc,br)
      }
    }
    if(pc)pc._pi=pi
    let cCap
    if(!rt&&t._out&&ds.length){
      let cp=a.source.maximum_level
      // A quadrant can be much larger than its visible subtiles. Prefer
      // a complete, previously measured local footprint over an ancestor
      // selected only because the quadrant extends past the screen.
      const v=proj.camera
      const cover=pool.uniformViews?.find(({camera:c,tiles})=>
        c.width===v.width&&c.height===v.height&&c.verticalFov===v.verticalFov&&
        _ab(c.yaw-v.yaw)<1e-6&&_ab(c.tilt-v.tilt)<1e-6&&
        c.range>=v.range*.999999&&c.range<=4*v.range&&
        _hy(c.longitude-v.longitude,c.latitude-v.latitude)*t.manifest.radius*_PI/180<
          _mx(1,(c.range-v.range)*.4)&&tiles.every(x=>pool.hasResident(x.level,x.row,x.column,false)))
      if(cover)cp=cover.level
      else for(;;){
        let nc=cp;for(let i=0;i<ds.length;++i){const d=ds[i];if(d.visible)for(let q=0;q<4;++q){const ch=pool.finestResident(d.quadrantCells[q],cp);if(ch&&ch.effectiveLevel<nc)nc=ch.effectiveLevel}if(!(i&15))yield}
        if(nc===cp)break;cp=nc
      }
      if(cp>0){
        cCap=cp;for(let i=0;i<ds.length;++i){const d=ds[i];if(d.visible)for(let q=0;q<4;++q){
          const c=d.quadrantCells[q],r0=_pc(c,0),ch=pool.finestResident(c,cp)||pool.getResident(0,r0.row,r0.column,false)
          if(ch?.handle)d.bindings[q]=mkQB(c,ch)
        }if(!(i&15))yield}
      }
    }
    return{id:String(++t.serial),dynamicBindings:true,hasBaseRing:br&&ds.some(d=>d.baseRing),coherentCap:cCap,fragmentBounds:df?retainedFragmentBounds:fragmentBounds,
      camera:proj.camera,revision:cap.revision,tiles:ts,images:im,fade:false,viewRestricted:vr,viewVersion:rt?-1:ver,
      imageryError:null,tileLimited:false,sourceLimited:false,anchorLimited:false,imageryMissing:false,mixedImageLevels:false,
      composedImagery:false,source:t.source,resources:[...res.values()],cpuAssets:[...ls.values()],groundIndex:gI,draws:ds}
  }
  async publish(cut,rt,w,ver,_f,aErr){
    let cap,ls=null,pc={};const t=this,pl=t.pipeline
    try{
      w.check();const im=t.images,a=t.adapter,pool=t._pFor(im);if(!pool||pool.destroyed)throw _ae()
      if(!(!rt&&t.imageryWork&&t._iv===ver&&t._is===im))t.cancelImagery(!rt)
      cap=cut.retain();await t._roots(pool,a,w);w.check()
      const br=Boolean(!rt&&t.manifest.radius>0&&!t.flightActive),rs=_cd(cap)
      const proj=!rt&&t.preferVisible&&_ho(rs,br)&&!(df&&t.manifest.radius&&(t.flightActive||(t.view?.range>150000)))
      ls=new Map();await t.layouts(cap,w,ls,proj,!rt&&Boolean(t._st),br);w.check()
      const spec=await w.wait(t.tasks.runBackground(t.build(cap,ls,rt,ver,false,t._mt,null,proj,t.maximumTiles,t.targetPixelError,null,pc,br),'terrain-cut'))
      w.check()
      if(rt&&t.shaded){
        const nat=12*(t.manifest.patchDimension+1)*(t.manifest.patchDimension+2)/2;let rb=0,big=nat
        for(const r of spec.resources)if(r.kind==='buffer'){rb+=r.bytes;if(r.key.startsWith('position/'))big=_mx(big,r.bytes)}
        t.navigation.nativeMeshBudget=_mx(1,_fl((pl.maximumGeometryBytes-rb)*nat/big))
      }
      let ng=0;for(const r of spec.resources)if(!pl.gpuEntries.has(t.source.id+'/'+r.key))ng+=r.bytes
      if(ng>pl.maximumSurfaceGpuBytes-(pl.gpuBytes-pl.gpuFeedbackBytes))await t._cap(pool,ng,w,null,true)
      const live=h=>{const e=pl.poolTextureByHandle.get(h);return!!(e&&e.available&&e.epoch===pl.surfaceEpoch)}
      const fbB=spec.fallbackBinding=(d,q)=>{const c=d.quadrantCells[q],r0=_pc(c,0),ch=(!rt&&pool.finestResident(c,spec.coherentCap??a.source.maximum_level))||pool.getResident(0,r0.row,r0.column,false);return ch?.handle&&live(ch.handle)?mkQB(c,ch):null}
      const fbS=spec.fallbackSubtile=(d,s)=>{const ac={level:d.anchor[0]+a.levelOffset,row:d.anchor[1],column:d.anchor[2]},r0=_pc(ac,0),ch=pool.finestResident(ac,spec.coherentCap??a.source.maximum_level)||pool.getResident(0,r0.row,r0.column,false);return ch?.handle&&live(ch.handle)?{...s,texture:ch.handle,rect:_sut(d.anchor,a.levelOffset,ch),textureKey:ch.textureKey}:null}
      for(;;){
        w.check();spec.achievedError=aErr
        for(const d of spec.draws){
          for(let q=0;q<4;++q)if(!live(d.bindings[q].handle)){const b=fbB(d,q);if(!b)throw _ae();d.bindings[q]=b}
          if(_ia(d.subtiles))for(let i=0;i<d.subtiles.length;++i)if(!live(d.subtiles[i].texture)){const s=fbS(d,d.subtiles[i]);if(!s)throw _ae();d.subtiles[i]=s}
        }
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
  *_demands(pl,proj,fb){
    const t=this,a=t.adapter,src=a.source,m=proj.snapshot.projectionView,dm=[],ev=[],tb=t._st
    const pr=(p,r)=>m[r+3]+m[r]*p[0]+m[r+1]*p[1]+m[r+2]*p[2]
    let lo=Infinity,hi=0,mk=0,steps=0
    function* scanS(d,met,crn,cw,fl){
      const aL=d.anchor[0]+a.levelOffset,sc=2**aL,mx=fl?_mn(src.maximum_level,fl):src.maximum_level
      const ml=_mn(src.maximum_level,aL+t.maxSubGridDepth),res=[]
      const maxK=_mx(1,_mn(tb.maxDepth,t.maxSubGridDepth,_mx(1,mx-aL))),pat=d.uvPattern,stk=[]
      for(let sr=1;sr>=0;--sr)for(let sc0=1;sc0>=0;--sc0)if(_pcc(pat,1,sc0,sr))stk.push(1,sc0,sr)
      while(stk.length){
        const r=stk.pop(),c=stk.pop(),k=stk.pop()
        if(++steps%12===0)yield
        const q=((r>>(k-1))<<1)|(c>>(k-1)),fe=fb?fbE(fb,d.slot,k,c,r):0
        if(fb&&!(fe>0))continue
        const es=_see(met,pat,k,c,r,d.worldOrigin,proj,src.tile_size,crn);if(!es.visible)continue
        if(fb)es.unitError=_mn(es.unitError,2*fe)
        if(!fl)mk|=1<<q
        const level=aL+k
        if((!fl||level>=fl)&&(k>=maxK||level>=mx||es.unitError/(1<<k)<=t.targetPixelError)){
          if(!(es.unitError>0))continue
          // Only leaves contribute a demand. The planner already merges
          // repeated cells at the source cap using their maximum error.
          const cell=_sc(d.anchor,a.levelOffset,k,c,r),re=es.unitError*sc
          if(!fl){
            const dl=_mx(0,_mn(src.maximum_level,_cl(_lg(re/t.targetPixelError))))
            if(dl<lo)lo=dl;if(dl>hi)hi=dl
          }
          res.push({cell:level>mx?_pc(cell,mx):cell,rootError:re,centerWeight:cw,maxLevel:ml})
        }else for(let dy=1;dy>=0;--dy)for(let dx=1;dx>=0;--dx){
          const nc=c*2+dx,nr=r*2+dy;if(_pcc(pat,k+1,nc,nr))stk.push(k+1,nc,nr)
        }
      }
      return res
    }
    for(let i=0;i<pl.spec.draws.length;++i){
      const d=pl.spec.draws[i];if(!d.visible){d.imageryMask=0;continue}
      const met=t.pipeline.geometryMetric(t.source,d.positions)
      const w=pr(d.worldOrigin,12),cw=1/(1+_mn(8,w>0?_hy(pr(d.worldOrigin,0),pr(d.worldOrigin,4))/w:4))
      mk=0
      if(d.subtileCapable&&tb&&_iep(d.uvPattern)&&met){
        const crn=_mc(met,d.uvPattern),aL=d.anchor[0]+a.levelOffset
        const items=yield*scanS(d,met,crn,cw,0)
        ev.push({d,met,crn,cw,aL,ml:_mn(src.maximum_level,aL+t.maxSubGridDepth),items})
        d.imageryMask=mk;yield;continue
      }
      for(let q=0;q<4;++q){
        const ue=fb?(fb.errors[4*d.slot+q]||0):_ptb(met,q,d.worldOrigin,proj.snapshot,proj.camera,unsc,src.tile_size,proj)
        if(!(ue>0))continue;mk|=1<<q
        const c=d.quadrantCells?d.quadrantCells[q]:a.quadrantCell(d.anchor,q)
        if(d.oddSub&&fb?.subErrors&&ue>t.targetPixelError&&c.level<src.maximum_level){
          const qx=q&1,qy=q>>1
          for(let dy=0;dy<2;++dy)for(let dx=0;dx<2;++dx){
            const se=fbE(fb,d.slot,2,qx*2+dx,qy*2+dy);if(!(se>0))continue
            const sc1={level:c.level+1,row:c.row*2+dy,column:c.column*2+dx},re=se*2**c.level,dl=_mx(0,_mn(src.maximum_level,_cl(_lg(re/t.targetPixelError))))
            if(dl<lo)lo=dl;if(dl>hi)hi=dl;dm.push({cell:sc1,rootError:re,centerWeight:cw,maxLevel:sc1.level})
          }
          continue
        }
        const re=ue*2**c.level,dl=_mx(0,_mn(src.maximum_level,_cl(_lg(re/t.targetPixelError))))
        if(dl<lo)lo=dl;if(dl>hi)hi=dl
        dm.push(d.oddSub?{cell:c,rootError:re,centerWeight:cw,maxLevel:_mn(src.maximum_level,c.level+1)}:{cell:c,rootError:re,centerWeight:cw})
      }
      d.imageryMask=mk;if(!(i&3))yield
    }
    const uOk=hi>0&&ev.length&&ev.every(e=>e.ml>=hi&&hi-e.aL<=4)&&dm.every(x=>(x.maxLevel??x.cell.level)>=hi)
    for(let i=0;i<ev.length;++i){
      const e=ev[i]
      if(uOk&&e.items.some(x=>x.cell.level<hi)){dm.push(...(yield*scanS(e.d,e.met,e.crn,e.cw,hi)));yield}
      else dm.push(...e.items)
      if(!(i&15))yield
    }
    return{demands:dm,minDemand:_if(lo)?lo:0,maxDemand:hi}
  }
  _stopZoom(){if(this._zoom){this._zoom.stream.close();this._zoom=null}}
  previewZoom(){
    const t=this,pool=t.imageryPool,im=t.images,v=t.view
    if(!df||!t.preferVisible||!t.adapter.global||!t.imageTransport.fetchBatch||t.closed||t.paused||
        t.flightActive||!t.interactionActive||t._zoom||!pool||pool.destroyed||pool.sourceToken!==im)return
    const q=zoomFootprint(v,pool.uniformViews?.[0],t.manifest.radius,t.adapter.source,t.targetPixelError)
      .filter(r=>!t._mt.has(r.key)&&!pool.hasResident(r.level,r.row,r.column,false))
    if(q.length<12)return
    const stream=new ImageryStreamQueue(t.pipeline,im,new TerrainWork())
    stream.attach(q,r=>t._texFor(r,'imagery/'+pool.imageryVersion+'/'+r.key,im).imageRequest,()=>{},()=>{})
    stream.detach()
    if(stream.handles.size)t._zoom={view:v,stream}
  }
  _warmForeground(pool,level,keys){
    const t=this,v=t.view,src=t.adapter.source
    // An immediate tilt can expose the near edge before idle warming starts.
    // Fetch just the two sides, below visible priority, without evicting
    // anything or making the displayed view wait on speculative data.
    const rs=src.level_zero_rows*2**level,cs=src.level_zero_columns*2**level
    const cos=Math.cos(v.yaw||0),sin=Math.sin(v.yaw||0),angle=v.range/t.manifest.radius*180/_PI
    const work=new TerrainWork(),seen=new Set()
    for(const x of[-.2,.2]){
      const row=_fl((90-v.latitude+angle*(.55*cos+x*sin))*rs/180)
      const col=_fl((v.longitude+180+angle*(x*cos-.55*sin)/_mx(.01,Math.cos(v.latitude*_PI/180)))*cs/360)
      const tl={level,row,column:((col%cs)+cs)%cs},key=tid(tl)
      if(row<0||row>=rs||seen.has(key)||t._mt.has(key)||pool.hasResident(level,row,tl.column,false))continue
      seen.add(key)
      const job=t._admit(pool,tl,-10,work,{excludeKeys:keys,noEvict:true}).catch(()=>{}).finally(()=>t.imageryJobs.delete(job))
      t.imageryJobs.add(job)
    }
    return work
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
      let feedbackAttempted=false
      const refining=()=>t.navigation.version===ver&&['refining','roots','restoring','waiting-capture'].includes(t.navigation.phase)
      const canMeasure=()=>!fb&&!feedbackAttempted&&df&&t.preferVisible&&!t.flightActive&&!t.interactionActive&&
        aErr<=_fd(t.navigation.view.threshold)*1.001&&t.previewVersion===ver&&hal.measureImagery&&
        plan===pl.displayedCut&&plan.spec.groundCapture&&plan.spec.draws.some(d=>d.visible)
      const adopt=()=>{
        if(!t._id||t._id.ver!==ver)return false;const nx=t._id;t._id=null
        const np=findP(nx.rev)||findP(null)
        if(np){aErr=nx.aErr;plan=np;feedbackAttempted=false;if(fb){fb.release();fb=null}return true}
        return false
      }
      const solve=async()=>{
        const pr=t.selectionProjection||_pip(t.snapshot,t.view)
        if(canMeasure()){
          feedbackAttempted=true
          const gc=plan.spec.groundCapture.retain()
          try{fb=await hal.measureImagery(t,gc,w,ver)}finally{gc.release()}
          w.check()
        }
        const col=await w.wait(t.tasks.runBackground(t._demands(plan,pr,fb),'imagery-demand'));w.check()
        return{col,settled:_cst(col.demands,{maximumLevel:src.maximum_level,targetPixelError:t.targetPixelError,
          maximumTiles:t.maximumTiles,maximumTextureBytes:tBud,tileBytes:tB,canCompose:false,rootTiles:rts,rootTileCount:rts.length,unavailable:unav,measured:Boolean(fb)})}
      }
      let{col,settled}=await solve()
      if(!col.demands.length){plan.spec.imageryCoherence={coherent:false,measured:Boolean(fb)};t.scheduleFrame();return}
      for(let att=0;att<16;++att){
        w.check();if(adopt()){({col,settled}=await solve());if(!col.demands.length)return}
        if(t.images!==im||pool.destroyed)return
        if(pl.displayedCut!==plan&&pl.surfaceStage!==plan){
          const np=findP(null);if(!np)return;plan=np;feedbackAttempted=false;if(fb){fb.release();fb=null};({col,settled}=await solve());if(!col.demands.length)return
        }
        // A view can become stationary while the background scan yields.
        // Never spend a whole texture budget on that provisional estimate.
        if(canMeasure()){({col,settled}=await solve());--att;continue}
        const wv=_ppw(settled,pool,{unavailable:unav,rootTiles:rts,gapThresholdLevels:!t.preferVisible?99:3})
        if(settled.residentAtPlan===undefined)settled.residentAtPlan=wv.residentTargetCount
        if(fb&&pv.size&&pool.gpuTextureBytes>pool.maximumTextureBytes*.85)for(const s of pv)if(!wv.desiredKeys.has(s.key)){pool.retireTile(s,'replaced');pv.delete(s)}
        pool.markDesired(settled.targetKeys);t.settledImagery={plan,images:im,version:ver,settled,lookup:null,locked:false}
        const busy=t.interactionActive,reqs=busy?wv.wave0:wv.requests
        if(reqs.length){
          // Bound the queue of preparations separately from physical HTTP
          // and decode concurrency. Only a measured, stationary view can
          // queue ahead by up to one sixth of the texture pool.
          const q=reqs.slice(),act=new Set(),ic=pl.imageryConcurrentRequests||pl.maximumConcurrentRequests,conc=fb?_mx(ic,_mn(96,_fl(tBud/(tB*6)))):ic
          const def=_mn(tBud,_mx(wv.wave0.length,busy?0:wv.wave1.length)*tB)-pl.poolTextureCapacity().availableBytes-t._prb
          // Once measured, retire the off-screen deficit together. Waiting
          // for one GPU receipt per tile serializes the end of a long flight.
          // A measured checkpoint is still provisional. It can cover more
          // tiles than the final terrain cut and must not displace a complete
          // reverse view solely to meet that temporary demand.
          const provisional=df&&t.preferVisible&&pool.settledVersion!==undefined&&(busy||refining())
          if(def>0)pool.evictForBytes(def,{excludeKeys:wv.desiredKeys,desiredVersion:pool.desiredVersion,
            allowPreviousView:!!fb&&!busy&&!provisional&&pool.needsPreviousView(settled.targetKeys,tB)})
          let repl=false,tight=false,fatal=null,lp=-1,sf=0,wake
          const signal=()=>{if(wake){wake();wake=null}}
          const failed=(req,status)=>{
            if(status===404||status===410){t._mt.add(req.key);unav.add(req.key);repl=true}
            else if(status>=500&&!ret.has(req.key)){ret.add(req.key);q.push(req)}
            else{unav.add(req.key);repl=true}
          }
          let pending
          const near=df&&t.preferVisible&&t.manifest.radius&&!t.flightActive&&t.adapter.global&&_ab(t.view.tilt||0)<.5
          const level=settled.coherence.uniformLevel
          if(!busy&&!stream&&t._zoom&&t.previewVersion===ver){stream=t._zoom.stream;t._zoom=null;stream.work=w}
          if(df&&!busy&&t.imageTransport.fetchBatch&&(stream||(fb||near&&level&&reqs.length<=192)&&reqs.length>=12)){
            if(!stream)stream=new ImageryStreamQueue(pl,im,w)
            pending=stream.attach(q,r=>t._texFor(r,'imagery/'+pool.imageryVersion+'/'+r.key,im).imageRequest,failed,signal)
          }
          if(!guard&&near&&fb&&!busy&&level>=12&&wv.wave1.length&&pool.gpuTextureBytes+(reqs.length+2)*tB<pool.maximumTextureBytes*.8){
            guard=t._warmForeground(pool,_mx(11,_mn(13,level-2)),settled.targetKeys)
          }
          const pump=()=>{
            while(!repl&&!tight&&!t._id&&act.size<conc&&q.length){
              if(w.cancelled||t.closed||t.images!==im||(!busy&&t.interactionActive))return
              const req=q.shift();if(unav.has(req.key)||pool.hasResident(req.level,req.row,req.column,false))continue
              if(req.wave&&pv.size&&pl.poolTextureCapacity().availableBytes<tB)for(const s of pv)if(!settled.targetKeys.has(s.key)&&!settled.targetTiles.some(r=>r.level>s.level&&(r.row>>(r.level-s.level))===s.row&&(r.column>>(r.level-s.level))===s.column&&!pool.hasResident(r.level,r.row,r.column,false))){pool.retireTile(s,'replaced');pv.delete(s)}
              const p=t._admit(pool,req,req.priority,w,{excludeKeys:req.wave===0?wv.desiredKeys:settled.targetKeys,noEvict:provisional}).then(res=>{
                if(w.cancelled||t.closed||t.images!==im)return
                if(!res.admitted){if(res.reason==='capacity')tight=true;return}
                if(!res.alreadyResident){
                  if(!req.wave||!fb)pv.add(res.slot)
                  pl.surfaceMetrics.progressiveImageryCuts=(pl.surfaceMetrics.progressiveImageryCuts||0)+1
                  ++sf;const now=t.tasks.nowMs();if(lp<0||now-lp>=60||sf>=4||(!pending?.waiting.size&&!q.length&&act.size<=2)){lp=now;sf=0;t.scheduleFrame()}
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
              act.add(tr)
            }
          }
          while((stream?.waiting||q.length||act.size)&&!repl&&!tight&&!fatal&&!t._id&&!canMeasure()&&busy===t.interactionActive){
            w.check();pump();if(!act.size&&!stream?.waiting)break
            t._nw.add(signal)
            try{await new _P(r=>{wake=r})}finally{t._nw.delete(signal)}
          }
          stream?.detach()
          if(act.size)await _P.allSettled([...act]);if(fatal)throw fatal;w.check()
          if(adopt()){({col,settled}=await solve());continue}
          if(tight&&provisional){
            if(refining()||t.interactionActive){t.scheduleFrame();await t._waitNav(w);w.check()}
            adopt();({col,settled}=await solve());--att;continue
          }
          if(tight){tBud=_mx(rts.length*tB,_fl(_mn(tBud*.85,pl.maximumSurfaceGpuBytes-cg())));({col,settled}=await solve());continue}
          if(repl){({col,settled}=await solve());continue}
        }
        if(t.interactionActive){t.scheduleFrame();await t._waitNav(w);w.check();adopt();({col,settled}=await solve());--att;continue}
        // The cut can reach the screen or the gesture can end during solve().
        // Refresh the provisional estimate once before declaring a limit.
        if(canMeasure()||busy&&!fb){({col,settled}=await solve());--att;continue}
        const missing=settled.targetTiles.some(tl=>!pool.hasResident(tl.level,tl.row,tl.column,false))
        if(missing&&att<15)continue
        if(adopt()){({col,settled}=await solve());continue}
        const terrainPending=refining()
        // The outward preview cap is only a bridge until this cut's coherent
        // imagery is resident. A slow terrain checkpoint must not freeze it.
        if(terrainPending&&(plan.spec.coherentCap===undefined||missing)){
          t.scheduleFrame();await t._waitNav(w);w.check()
          if(adopt())({col,settled}=await solve())
          --att;continue
        }
        const doms=new Map(),anc=new Set()
        for(const tl of settled.targetTiles){
          doms.set(tid(tl),tl)
          for(let lv=tl.level-1;lv>=0;--lv)anc.add(_tk(_pc(tl,lv)))
        }
        const lkup=cell=>{
          const ex=settled.assignments.get(_tk(cell));if(ex)return ex
          for(let lv=_mn(cell.level,src.maximum_level);lv>=0;--lv){const c=doms.get(_tk(_pc(cell,lv)));if(c)return c}
          return pool.finestResident(cell,src.maximum_level)||_pc(cell,0)
        }
        t.settledImagery={plan,images:im,version:ver,settled,lookup:lkup,doms,anc,locked:true}
        const wr=t._wrap(plan)
        if(pv.size){if(pool.gpuTextureBytes>pool.maximumTextureBytes*.85)for(const s of pv)if(!settled.targetKeys.has(s.key))pool.retireTile(s,'replaced');pv.clear()}
        t.tileResolver.resolveCut(wr,{nowMs:t.tasks.nowMs(),frameSerial:++t._pf,maxLevel:src.maximum_level,targetByCell:lkup,settledTargets:doms,settledAncestors:anc,settledCoherent:true,allowDowngrade:true,enableFade:false,force:true,...t._subO(t.selectionProjection||t.imageryProjection,wr)})
        t._sync(plan,wr)
        if(terrainPending){
          plan.spec.coherentCap=undefined
          t.scheduleFrame();await t._waitNav(w);w.check()
          if(adopt())({col,settled}=await solve())
          --att;continue
        }
        const ai=[]
        for(const d of plan.spec.draws){
          if(d.visible===false||d.imageryMask===0)continue
          if(_ia(d.subtiles)){
            for(const st of d.subtiles){
              if(!st.textureKey)continue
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
        if(!terrainPending&&coh.coherent&&!missing)pool.markSettled(settled.targetKeys)
        if(!terrainPending&&fb&&coh.uniformLevel>0&&coh.coherent&&!missing&&settled.coherence.uniformLevel===coh.uniformLevel){
          const level=coh.uniformLevel
          pool.uniformViews=[{camera:plan.spec.camera,level,error:settled.imageryError,tiles:settled.targetTiles},
            ...(pool.uniformViews||[]).filter(v=>v.level!==level)].slice(0,2)
        }
        Object.assign(plan.spec,{imageryError:settled.imageryError,tileLimited:settled.tileLimited,anchorLimited:settled.anchorLimited,
          sourceLimited:settled.sourceLimited,imageryMissing:settled.imageryMissing,imageryCoherence:coh,mixedImageLevels:coh.uniformLevel===null,
          coherentTarget:Boolean(coh.coherent),coherentCap:undefined})
        await t._wFr(w);if(!adopt())break;({col,settled}=await solve())
      }
    }finally{guard?.cancel();stream?.close();fb?.release()}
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
  setRegionalWarmingReady(ready){if(!ready)this._cancelWarm();else this._startWarm()}
  _cancelWarm(){
    const t=this
    if(t._warmWork){t._warmWork.cancel();t._warmWork=null;t._warmKey=null}
    t.regionalWarmingActive=0;t.regionalWarmingQueued=0
  }
  _startWarm(){
    const t=this,pl=t.pipeline,pool=t.imageryPool,plan=pl.displayedCut,v=t.view
    if(!df||!t.preferVisible||!t.adapter.global||!t.manifest.radius||t.closed||t.paused||t.interactionActive||t.flightActive||t.imageryWork||!v||v.range>150000||!plan||plan.root||!pool||pool.destroyed||plan.spec.images!==pool.sourceToken)return
    const wk=plan.spec.id+':'+t.imageryVersion
    if(t._warmWork||t._warmKey===wk)return
    const a=t.adapter,src=a.source,mx=src.maximum_level,tB=_rb(src.tile_size,src.tile_size,t.mipmaps)
    if(pool.gpuTextureBytes+tB>pool.maximumTextureBytes*.85||pl.poolTextureCapacity().availableBytes<tB*2)return
    const fgLv=plan.spec.imageryCoherence?.maximumLevel||11
    const cands=new Map(),add=(tl,dist)=>{
      if(tl.level<1||tl.level>mx)return
      const k=tid(tl);if(cands.has(k)||t._mt.has(k))return
      const cur=pool.finestResident(tl,mx);if(cur&&cur.effectiveLevel>=tl.level)return
      cands.set(k,{tl,dist})
    }
    const addRing=(lv,rad=1)=>{
      if(lv<1||lv>mx)return
      const rs=src.level_zero_rows*2**lv,cs=src.level_zero_columns*2**lv
      const r0=_mn(rs-1,_mx(0,_fl((90-v.latitude)*rs/180))),c0=_mn(cs-1,_mx(0,_fl((v.longitude+180)*cs/360)))
      for(let dr=-rad;dr<=rad;++dr)if(r0+dr>=0&&r0+dr<rs)for(let dc=-rad;dc<=rad;++dc)
        add({level:lv,row:r0+dr,column:(c0+dc+cs)%cs},_hy(dr,dc)*100/2**lv)
    }
    for(const d of plan.spec.draws){
      if(!d.baseRing)continue
      const aL=d.anchor[0]+a.levelOffset
      const z=aL>=13&&fgLv>=13?_mn(mx,_mx(11,_mn(13,fgLv-2))):aL>=11?_mn(mx,10):_mx(_mn(8,mx),_mn(mx,aL,9))
      const cl={level:aL,row:d.anchor[1],column:d.anchor[2]}
      add(z<aL?_pc(cl,z):cl,aL>=13?1:aL>=11?2:3)
    }
    if(fgLv>=12)addRing(_mn(mx,_mx(11,_mn(13,fgLv-2))),1)
    addRing(_mn(mx,10),1);addRing(_mn(mx,9),1);addRing(_mn(mx,8),1)
    const queue=[...cands.values()].sort((x,y)=>x.dist-y.dist).slice(0,MAX_WARM_TILES).map(x=>x.tl)
    t._warmKey=wk;if(!queue.length)return
    const w=new TerrainWork(),exK=t.settledImagery?.settled?.targetKeys||null
    t._warmWork=w;t.regionalWarmingQueued=queue.length;t.regionalWarmingActive=0
    const ok=()=>!w.cancelled&&!t.closed&&!t.paused&&!t.interactionActive&&!t.flightActive&&!t.imageryWork&&pool===t.imageryPool&&!pool.destroyed&&pool.gpuTextureBytes+tB<=pool.maximumTextureBytes*.85&&pl.poolTextureCapacity().availableBytes>=tB*2
    const j=_P.resolve().then(async()=>{
      const act=new Set()
      try{
        while((queue.length||act.size)&&!w.cancelled){
          while(act.size<2&&queue.length&&ok()){
            const tl=queue.shift();t.regionalWarmingQueued=queue.length
            if(t._mt.has(tid(tl))||pool.finestResident(tl,mx)?.effectiveLevel>=tl.level)continue
            ++t.regionalWarmingActive
            const p=t._admit(pool,tl,-10,w,{excludeKeys:exK,noEvict:true}).catch(er=>{if(t._warmWork===w&&er?.code==='image_http'&&(er.status===404||er.status===410))t._mt.add(tid(tl))}).finally(()=>{if(t._warmWork===w)--t.regionalWarmingActive;act.delete(p)})
            act.add(p)
          }
          if(!act.size)break;await _P.race([...act])
        }
        if(act.size)await _P.allSettled([...act])
      }finally{if(t._warmWork===w){t._warmWork=null;t.regionalWarmingActive=0;t.regionalWarmingQueued=0}t.imageryJobs.delete(j)}
    })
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
  async queryGround(lon,lat,o={}){
    const t=this,c=t.groundCapture();if(!c||t.closed)return{status:'pending',heightMeters:null,envelope:_ge(t.manifest,[lon,lat])}
    const h=c.retain();let cn
    try{
      const j=t.pipeline.core.queryHeight(h,lon,lat),sg=o.signal;cn=()=>j.cancel()
      if(sg){sg.addEventListener('abort',cn);if(sg.aborted)cn()}
      const v=await j.promise;if(!v)return{status:'unavailable',heightMeters:null}
      const d=t.capturedDraw(h,v.slot),r={datasetId:t.manifest.datasetId,contentRevision:t.manifest.contentRevision,longitude:lon,latitude:lat,status:'approximate',heightMeters:v.heightMeters,maximumMeters:d.maximum,minimumMeters:d.minimum,dataLevel:d.dataLevel,geometryLevel:d.level,sampleSpacingMeters:d.sampleSpacingMeters,revision:h.revision}
      r.envelope=_ge(t.manifest,[lon,lat],r);return r
    }finally{if(o.signal&&cn)o.signal.removeEventListener('abort',cn);h.release()}
  }
  setImagerySource(desc,url){
    const t=this,a=new ImageryAdapter(desc),pl=t.pipeline
    if(typeof url!=='function'||t.closed)throw Error('Invalid imagery source')
    t._cancelWarm();t._warmKey=null
    if(t._sp){t._cSlots(t._sp);t._sp.destroy();t._sp=null}
    if(t.images!==t._cimg){if(t.imageryPool?.sourceToken===t.images){t._cSlots(t.imageryPool);t.imageryPool.retireAll('source_switch')}pl.releaseSource(t.images)}
    else t._rsrc.add(t.images)
    const src=pl.createSource(desc.id,t.imageTransport)
    t._mt.clear();t.cancelImagery();t.navigation.work?.cancel();t.settledImagery=null;t.images=src;t.adapter=a;t.resolveTile=url
    if(df)t._idsc.clear()
    t._sp=t._mkP(src,++t.imageryVersion,a);t.navigation.restore=true;t.navigation.invalidate()
  }
  _rps(){
    const t=this
    for(const s of t._rsrc){const p=t.retiredPools.get(s);if(p){t.retiredPools.delete(s);t._cSlots(p);p.destroy()}t.pipeline.releaseSource(s)}
    t._rsrc.clear()
    for(const[s,p]of[...t.retiredPools])if(s!==t.images){t.retiredPools.delete(s);t._cSlots(p);p.destroy()}
  }
  retry(){this._mt.clear();this.navigation.invalidate()}
  pause(){const t=this;t.paused=true;t._cancelWarm();t.groundGrid.cancel();t.cancelFrame();t.cancelImagery();t.navigation.pause()}
  resume(){const t=this;t.paused=false;t.navigation.resume();t.scheduleFrame()}
  async whenIdle(){const t=this;await t.navigation.whenIdle();await _P.all(t.imageryJobs);return t.navigation.phase}
  destroy(){
    const t=this
    if(!t.closing){
      t.closed=true;t._cancelWarm();t.cancelFrame();t.unsubscribe();t.cancelImagery();t._us?.();t._us=null;t._cSlots()
      t.closing=(async()=>{
        await _P.all([t.heightQueries.destroy(),t.groundGrid.destroy(),t.navigation.destroy(),...t.imageryJobs])
        if(df)t._idsc.clear()
        t.tileResolver.destroy();t.imageryPool.destroy();t._sp?.destroy();t._sp=null
        for(const p of t.retiredPools.values())p.destroy();t.retiredPools.clear();t._tc.clear();await t.pipeline.destroy()
      })()
    }
    return t.closing
  }
}
module.exports={TerrainScene,quadrantBinding,overlapsProjection}
