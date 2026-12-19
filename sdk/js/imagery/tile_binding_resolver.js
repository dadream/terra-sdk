'use strict'
const{min:_mn,max:_mx}=Math,{freeze:_fr}=Object,{isArray:_ia}=Array
const{invariant}=require('../core/viewer_common')
const{tileKey,parentCell,cellCovers,cellRectangle,cellFromBinding}=require('./terra_imagery_adapter')
const{isEvenPattern:_iep,getSubtileIndexTable:_gsit,emitSubtileSlices:_ess,subtileUvTransform:_sut}=require('../terrain/subtile_index_table')
const{subtileErrorEstimate:_see}=require('../terrain/imagery_error')

const DEFAULT_FADE_DURATION_MS=150
const mkB=(c,s)=>{
  if(s.level<=c.level)return _fr({texture:s.handle,rect:_fr(cellRectangle(c,s)),textureKey:s.textureKey})
  const k=2**(s.level-c.level);return _fr({texture:s.handle,rect:_fr([k,k,0,0]),textureKey:s.textureKey})
}
const qCells=(d,a)=>d.quadrantCells?.length===4?d.quadrantCells:a&&d.anchor?.length>=3?[0,1,2,3].map(q=>a.quadrantCell(d.anchor,q)):
  d.bindings?.length===4&&(typeof d.bindings[0]?.textureKey==='string'||typeof d.bindings[0]?.texture==='string')?[0,1,2,3].map(q=>cellFromBinding(d.bindings[q])):(()=>{throw Error('cells')})()
const _rf=(p,c)=>{const r=parentCell(c,0);return p.getResident(0,r.row,r.column,false)}

class TileBindingResolver{
  constructor({pool:p,adapter:a=null,fadeDurationMs:f=DEFAULT_FADE_DURATION_MS,nowMs:nm=()=>0}={}){
    invariant(p?.finestResident&&p?.onDelta&&Number.isFinite(f)&&f>=0&&typeof nm==='function','resolver')
    Object.assign(this,{pool:p,adapter:a,fadeDurationMs:f,nowMs:nm,cuts:new Map(),activeFadeCount:0,destroyed:false})
    this.stableTiles=new WeakMap()
    this._u=p.onDelta(d=>this.onPoolDelta(d))
  }
  _ok(){if(this.destroyed)throw Error('destroyed')}
  _st(cut,a=this.adapter){
    let st=this.cuts.get(cut);if(st)return st
    invariant(_ia(cut?.draws),'draws')
    const ds=cut.draws,qs=new Array(ds.length*4),subs=new Map()
    for(let i=0;i<ds.length;++i){
      const d=ds[i],cs=qCells(d,a)
      for(let q=0;q<4;++q)qs[i*4+q]={c:cs[q],s:null,b:null,ps:null,pb:null,t:-1,m:1}
      if(d.bindings?.length!==4)d.bindings=[null,null,null,null]
      d.previous=d.quadMix=null;d.mix=1
      if((d.subtileCapable&&_iep(d.uvPattern))||d.oddSub)subs.set(i,{cells:new Map(),slots:new Set(),generation:0})
    }
    this.cuts.set(cut,st={cut,qs,subs,hasSub:subs.size>0,proj:null,ref:new Map(),fad:new Set(),af:0,dir:true,full:true,add:[]})
    Object.assign(cut,{boundSourceToken:null,boundImageryVersion:-1,boundEpoch:-1,boundResidencyVersion:-1,activeFadeCount:0})
    return st
  }
  registerCut(c,a=this.adapter){this._ok();this._st(c,a);return c}
  _ref(st,s,d){if(s){const n=(st.ref.get(s)||0)+d;n<=0?st.ref.delete(s):st.ref.set(s,n)}}
  _cf(st,x,u){if(!x.ps)return;if(u)this.pool.unpinFade(x.ps);x.ps=x.pb=null;x.t=-1;x.m=1;--st.af;--this.activeFadeCount}
  _uf(st){
    for(const di of[...st.fad]){
      const sb=st.subs.get(di)
      if(sb){for(const cs of sb.cells.values())this._cf(st,cs,1);st.fad.delete(di)}
      else{for(let q=0;q<4;++q)this._cf(st,st.qs[di*4+q],1);this._sd(st,di,st.cut.draws[di])}
    }
  }
  _sd(st,di,d){
    const b=di*4;let any=false,mm=1
    for(let q=0;q<4;++q){const x=st.qs[b+q];if(x.ps){any=true;if(x.m<mm)mm=x.m}}
    if(!any){st.fad.delete(di);d.previous=d.quadMix=null;d.mix=1;return}
    st.fad.add(di);const pr=[null,null,null,null],qm=[1,1,1,1]
    for(let q=0;q<4;++q){const x=st.qs[b+q];pr[q]=x.pb||x.b;qm[q]=x.ps?x.m:1}
    d.previous=pr;d.mix=mm;d.quadMix=qm
  }
  _fk(pr,nx,ef,sc){
    const p=this.pool
    return!!(pr&&nx&&ef&&!sc&&this.fadeDurationMs>0&&pr.sourceToken===p.sourceToken&&
      pr.epoch===p.epoch&&pr.state==='resident'&&pr.handle!==nx.handle)
  }
  _as(st,di,q,nx,now,ef,sc){
    const t=this,qs=st.qs[di*4+q],d=st.cut.draws[di],pr=qs.s,p=t.pool
    if(pr===nx){if(nx&&qs.b?.texture!==nx.handle){d.bindings[q]=qs.b=mkB(qs.c,nx);return true}return false}
    const f=t._fk(pr,nx,ef,sc)&&!!qs.b
    t._ref(st,pr,-1);t._ref(st,nx,1)
    const pb=qs.b;qs.s=nx;qs.b=nx?mkB(qs.c,nx):null;d.bindings[q]=qs.b
    if(f){if(qs.ps)p.unpinFade(qs.ps);else{++st.af;++t.activeFadeCount}qs.ps=pr;qs.pb=pb;qs.t=now;qs.m=0;p.pinFade(pr)}
    else t._cf(st,qs,1)
    t._sd(st,di,d);return true
  }
  _pk(qs,ml,tgt,sc,ad){
    const p=this.pool,pr=qs.s
    const ok=!!(pr&&pr.sourceToken===p.sourceToken&&pr.epoch===p.epoch&&pr.state==='resident'&&cellCovers(pr,qs.c))
    if(sc&&tgt){
      const x=tgt.get?tgt.get(tileKey(qs.c)):typeof tgt==='function'?tgt(qs.c):null
      if(x){const ex=p.getResident(x.level,x.row,x.column,!!x.atlas);if(ex)return ex}
    }
    const c=p.finestResident(qs.c,ml)
    return ok&&!ad&&(!c||pr.effectiveLevel>c.effectiveLevel||(c.effectiveLevel===pr.effectiveLevel&&c.key===pr.key))?pr:c
  }
  _ra(){
    const p=this.pool;if(!p?.residentByLevel)return null
    if(this._rav===p.residencyVersion&&this._rap===p)return this._ras
    const a=new Set()
    for(const[lv,rm]of p.residentByLevel){if(lv<=0)continue;for(const[r,cm]of rm)for(const c of cm.keys()){let rr=r,cc=c;for(let l=lv-1;l>=0;--l){rr>>=1;cc>>=1;const k=`${l}/${rr}/${cc}`;if(a.has(k))break;a.add(k)}}}
    this._rav=p.residencyVersion;this._rap=p;return this._ras=a
  }
  _rSub(st,di,d,o,now){
    const t=this,p=t.pool,sb=st.subs.get(di),a=o.adapter||t.adapter,dur=t.fadeDurationMs
    const{maxLevel:ml=Infinity,targetByCell:tgt=null,settledCoherent:sc=false,allowDowngrade:ad=false,
      enableFade:ef=true,projection:proj=null,targetPixelError:tpe=1.25,maxSubGridDepth:msd=5,geometryMetric:gm=null,subtileTable:tb=null}=o
    const table=tb||_gsit(msd,d.subtileDimension||64),lo=a?a.levelOffset:0
    const mx=_mn(ml,a?.source?a.source.maximum_level:18),ts=a?.source?a.source.tile_size:256
    const met=typeof gm==='function'?gm(d,di):d.metric||null,generation=++sb.generation
    const pick=(cell,cap)=>{
      const ck=tileKey(cell)
      let cs=sb.cells.get(ck);if(!cs)sb.cells.set(ck,cs={key:ck,c:cell,s:null,ps:null,pb:null,t:-1,m:1})
      cs.seen=generation
      const nx=t._pk(cs,_mn(ml,cap),tgt,sc,ad)||_rf(p,cell)
      if(!nx?.handle){cs.s=null;t._cf(st,cs,1);return null}
      const pr=cs.s
      if(pr!==nx){
        cs.s=nx
        if(t._fk(pr,nx,ef,sc)){if(cs.ps)p.unpinFade(cs.ps);else{++st.af;++t.activeFadeCount}cs.ps=pr;cs.t=now;cs.m=0;p.pinFade(pr)}
        else t._cf(st,cs,1)
      }else if(cs.ps){
        const inv=cs.ps.state!=='resident'||cs.ps.epoch!==p.epoch||cs.ps.sourceToken!==p.sourceToken
        if(inv||!ef||sc||dur<=0||now-cs.t>=dur)t._cf(st,cs,!inv)
        else cs.m=_mx(0,_mn(1,(now-cs.t)/dur))
      }
      // A resident tile often covers many neighboring patches. Only fades
      // need a per-cell record with a previous texture and a start time.
      const cached=!cs.ps&&t.stableTiles.get(nx)
      if(cached&&cached.handle===nx.handle)return cached
      const r={level:nx.level,row:nx.row,column:nx.column,handle:nx.handle,textureKey:nx.textureKey,slot:nx,mix:cs.ps?cs.m:1}
      if(cs.ps){r.previousHandle=cs.ps.handle;r.previousTile=cs.ps;r.previousTextureKey=cs.ps.textureKey;r.fadeStart=cs.t}
      else t.stableTiles.set(nx,_fr(r))
      return r
    }
    const ra=t._ra(),ac={level:d.anchor[0]+lo,row:d.anchor[1],column:d.anchor[2]},acK=tileKey(ac)
    const mkW=(wp,idx)=>{
      const cl=ac.level>mx?parentCell(ac,mx):ac,r=pick(cl,mx)
      const s={k:wp.k,subCol:wp.subCol,subRow:wp.subRow,offset:wp.offset,byteOffset:wp.byteOffset,count:wp.count,wholePatch:true,cell:cl,mix:r?.mix??1}
      if(idx)s.indices=idx
      if(r){s.texture=r.handle;s.rect=_sut(d.anchor,lo,r);s.tile=r;s.textureKey=r.textureKey;if(s.mix<1&&r.previousHandle!==undefined){s.previousTexture=r.previousHandle;s.previousRect=_sut(d.anchor,lo,r.previousTile);s.previousTextureKey=r.previousTextureKey}}
      else s.rect=_sut(d.anchor,lo,cl)
      return s
    }
    let sls
    sb.culled=false
    if(!ra?.has(acK)&&!(sc&&o.settledAncestors?.has(acK))){
      sls=[d.oddSub?mkW(d.oddSub.whole,d.indices):mkW(table.wholePatchSlice(1),null)]
    }else if(d.oddSub){
      const os=d.oddSub,mk=(b,cl,r)=>{const s={k:b.k,subCol:b.subCol,subRow:b.subRow,offset:b.offset,byteOffset:b.byteOffset,count:b.count,indices:d.indices,cell:cl,mix:r?.mix??1};if(b.wholePatch)s.wholePatch=true;if(r){s.texture=r.handle;s.rect=_sut(d.anchor,lo,r);s.tile=r;s.textureKey=r.textureKey;if(s.mix<1&&r.previousHandle!==undefined){s.previousTexture=r.previousHandle;s.previousRect=_sut(d.anchor,lo,r.previousTile);s.previousTextureKey=r.previousTextureKey}}else s.rect=_sut(d.anchor,lo,cl);return s}
      sls=[]
      const visit=b=>{
        const m=1<<b.k,cl={level:ac.level+b.k,row:ac.row*m+b.subRow,column:ac.column*m+b.subCol},key=tileKey(cl)
        if(b.children.length&&b.k<msd&&cl.level<mx&&!(sc&&o.settledTargets?.has(key))&&
            (ra?.has(key)||(sc&&o.settledAncestors?.has(key)))){
          for(const c of b.children)visit(c)
        }else sls.push(mk(b,cl,pick(cl,_mn(mx,cl.level))))
      }
      for(const b of os.quad)visit(b)
      if(sls.length>1&&sls[0].tile&&sls.every(s=>s.textureKey===sls[0].textureKey&&s.mix===sls[0].mix&&(s.mix>=1||s.previousTextureKey===sls[0].previousTextureKey)))sls=[mk(os.whole,ac,sls[0].tile)]
    }else{
      const org=d.worldOrigin||d.anchorOrigin||d.origin
      const crn=typeof o.patchCorners==='function'?o.patchCorners(d,met):d.patchCorners
      const evalFn=!proj||!met?()=>({visible:true,unitError:0})
        :(k,c,r,cl)=>{
            const es=_see(met,d.uvPattern,k,c,r,org,proj,ts,crn)
            if(!es.visible)return es
            const ck=tileKey(cl)
            if(sc&&o.settledTargets?.has(ck))es.unitError=0
            else if((sc&&o.settledAncestors?.has(ck))||(cl.level<mx&&ra?.has(ck)))es.unitError=Infinity
            return es
          }
      const emitted=_ess({table,pattern:d.uvPattern,anchor:d.anchor,levelOffset:lo,maxImageryLevel:mx,
        maxSubGridDepth:msd,targetPixelError:tpe,tileSize:ts,metric:met,origin:org,
        projection:proj,corners:crn,evaluateCell:evalFn,resolveResident:pick,coalesceWholePatch:true})
      sls=emitted.slices;sb.culled=emitted.culledCells>0
      if(!sls.length&&d.baseRing)sls=[mkW(table.wholePatchSlice(1),null)]
    }
    let anyF=false,mm=1
    for(const cs of sb.cells.values()){
      if(cs.seen!==generation){t._cf(st,cs,1);sb.cells.delete(cs.key)}
      else if(cs.ps){anyF=true;if(cs.m<mm)mm=cs.m}
    }
    anyF?st.fad.add(di):st.fad.delete(di)
    const qb=[null,null,null,null]
    let first=null,slots=null
    const use=slot=>{
      if(!first)first=slot
      else if(slot!==first){
        if(!slots)slots=new Set([first])
        slots.add(slot)
      }
    }
    for(const s of sls){
      const sl=s.tile?.slot;if(s.mix<1&&s.tile?.fadeStart!==undefined)s.fadeStart=s.tile.fadeStart
      if(!sl)continue;use(sl)
      if(s.wholePatch)qb.fill(sl)
      else{const q=((s.subRow>>(s.k-1))<<1)|(s.subCol>>(s.k-1));if(!qb[q]||sl.level>qb[q].level)qb[q]=sl}
    }
    for(let q=0;q<4;++q){
      const qc=st.qs[di*4+q].c,sl=qb[q]||p.finestResident(qc,mx)||_rf(p,qc)
      if(sl){
        use(sl)
        const before=d.bindings[q]
        if(!before||before.texture!==sl.handle||before.textureKey!==sl.textureKey)d.bindings[q]=mkB(qc,sl)
      }
    }
    if(slots||!first||sb.slots.size!==1||!sb.slots.has(first)){
      const next=slots||new Set(first?[first]:[])
      for(const s of sb.slots)if(!next.has(s))t._ref(st,s,-1)
      for(const s of next)if(!sb.slots.has(s))t._ref(st,s,1)
      sb.slots=next
    }
    d.subtiles=sls;d.previous=d.quadMix=null;d.mix=mm;return true
  }
  _sf(st,now){
    if(!st.af)return false
    const t=this,p=t.pool,dur=t.fadeDurationMs;let ch=false
    for(const di of[...st.fad]){
      const sb=st.subs.get(di),d=st.cut.draws[di]
      if(sb){
        let any=false,mm=1
        for(const cs of sb.cells.values()){
          const pr=cs.ps;if(!pr)continue
          const inv=pr.state!=='resident'||pr.epoch!==p.epoch||pr.sourceToken!==p.sourceToken
          if(inv||dur<=0||now-cs.t>=dur)t._cf(st,cs,!inv)
          else{cs.m=_mx(0,_mn(1,(now-cs.t)/dur));any=true;if(cs.m<mm)mm=cs.m}
          ch=true
        }
        if(_ia(d.subtiles))for(const s of d.subtiles){
          if(s.previousTexture&&s.fadeStart!==undefined&&any&&dur>0&&now-s.fadeStart<dur)s.mix=_mx(0,_mn(1,(now-s.fadeStart)/dur))
          else if(s.previousTexture){s.mix=1;delete s.previousTexture;delete s.previousRect;delete s.previousTextureKey;delete s.fadeStart}
        }
        d.mix=any?mm:1;if(!any)st.fad.delete(di);continue
      }
      for(let q=0;q<4;++q){
        const qs=st.qs[di*4+q],pr=qs.ps;if(!pr)continue
        const inv=pr.state!=='resident'||pr.epoch!==p.epoch||pr.sourceToken!==p.sourceToken
        if(inv||dur<=0||now-qs.t>=dur)t._cf(st,qs,!inv)
        else qs.m=_mx(0,_mn(1,(now-qs.t)/dur))
        ch=true
      }
      t._sd(st,di,d)
    }
    st.cut.activeFadeCount=st.af;return ch
  }
  _tc(st,fs){
    const p=this.pool
    for(const s of st.ref.keys())p.markUsed(s,fs)
    if(st.af)for(const di of st.fad){
      const sb=st.subs.get(di)
      if(sb){for(const cs of sb.cells.values())if(cs.ps)p.markUsed(cs.ps,fs)}
      else for(let q=0;q<4;++q)if(st.qs[di*4+q].ps)p.markUsed(st.qs[di*4+q].ps,fs)
    }
  }
  onPoolDelta(d){
    const t=this,p=t.pool;if(t.destroyed||d?.pool!==p)return
    const ev=d.evicted?.length?d.evicted:null,ad=d.added?.length?d.added:null
    const es=ev?.length>1?new Set(ev):null,e1=ev?.length===1?ev[0]:null,hit=s=>e1?s===e1:!!es?.has(s)
    for(const st of t.cuts.values()){
      const cut=st.cut
      if(ev){
        if(st.af||ev.some(s=>st.ref.has(s))){
          for(let di=0;di<cut.draws.length;++di){
            const sb=st.subs.get(di)
            if(sb){
              let tc=false
              for(const cs of sb.cells.values()){if(cs.ps&&hit(cs.ps)){t._cf(st,cs,0);tc=true}if(cs.s&&hit(cs.s)){cs.s=null;tc=true}}
              if(tc||ev.some(s=>sb.slots.has(s))){
                if(d.contextLost){for(const s of sb.slots)t._ref(st,s,-1);sb.slots.clear();cut.draws[di].subtiles=[]}
                else t._rSub(st,di,cut.draws[di],{enableFade:false},t.nowMs())
                st.dir=st.full=true
              }
              continue
            }
            let m=false
            for(let q=0;q<4;++q){
              const qs=st.qs[di*4+q]
              if(qs.ps&&hit(qs.ps)){t._cf(st,qs,0);m=true}
              if(qs.s&&hit(qs.s)){t._as(st,di,q,d.contextLost?null:p.finestResident(qs.c),t.nowMs(),false,false);m=true}
            }
            if(m)t._sd(st,di,cut.draws[di])
          }
          cut.activeFadeCount=st.af
        }
        if(!ad&&!st.dir&&!d.contextLost&&cut.boundSourceToken===p.sourceToken&&cut.boundEpoch===p.epoch)cut.boundResidencyVersion=p.residencyVersion
      }
      if(ad){st.dir=true;if(!st.full){st.add.push(...ad);if(st.add.length>32){st.full=true;st.add.length=0}}}
    }
  }
  setPool(nx,a=this.adapter){
    const t=this;t._ok();invariant(nx?.finestResident&&nx?.onDelta,'pool')
    if(nx===t.pool){if(a!==undefined)t.adapter=a;return}
    t._u?.()
    for(const st of t.cuts.values()){t._uf(st);st.dir=st.full=true;st.add.length=0;st.cut.activeFadeCount=0}
    t.pool=nx;if(a!==undefined)t.adapter=a;t._u=nx.onDelta(d=>t.onPoolDelta(d))
  }
  resolveCut(cut,o={}){
    const t=this;t._ok()
    const{nowMs:nm,frameSerial:fs,maxLevel:ml=Infinity,targetByCell:tgt=null,settledCoherent:sc=false,
      allowDowngrade:ad=false,enableFade:ef=true,force:f=false,adapter:a=t.adapter,projection:proj=null}=o
    const st=t._st(cut,a),p=t.pool,now=nm??t.nowMs()
    const ss=cut.boundSourceToken===p.sourceToken&&cut.boundImageryVersion===p.imageryVersion&&cut.boundEpoch===p.epoch
    const pS=!st.hasSub||st.proj===proj
    const samePolicy=st.maxLevel===ml&&st.settled===sc&&st.target===tgt&&st.allowDowngrade===ad&&
      st.targets===o.settledTargets&&st.ancestors===o.settledAncestors&&st.error===o.targetPixelError&&st.depth===o.maxSubGridDepth&&st.fade===ef
    const unchanged=!f&&ss&&cut.boundResidencyVersion===p.residencyVersion&&!st.dir&&samePolicy
    if(unchanged&&pS){
      const ch=st.af?t._sf(st,now):false;if(fs!==undefined)t._tc(st,fs)
      return{changed:ch,reboundQuadrants:0,activeFades:st.af,skipped:!ch&&!st.af}
    }
    const flt=(f||!ss||!samePolicy||st.full||sc||ad||!st.add.length||(!pS&&!(st.proj&&proj)))?null:st.add
    const lo=a?a.levelOffset:0;let rb=0
    for(let di=0;di<cut.draws.length;++di){
      // Resident descendants force subdivision independent of pixel error.
      // Only a clipped patch can expose a new resident cell on reprojection.
      const sb=st.subs.get(di)
      if(unchanged&&st.proj&&proj&&!sb?.culled)continue
      if(sb){
        const d=cut.draws[di]
        if(flt&&(pS||!sb.culled)){
          const ac={level:d.anchor[0]+lo,row:d.anchor[1],column:d.anchor[2]}
          if(!flt.some(s=>cellCovers(s,ac)||cellCovers(ac,s)))continue
        }
        if(t._rSub(st,di,d,o,now))++rb;continue
      }
      for(let q=0;q<4;++q){
        const qs=st.qs[di*4+q]
        if(flt&&qs.s?.state==='resident'&&qs.s.epoch===p.epoch&&!flt.some(s=>cellCovers(s,qs.c)))continue
        if(t._as(st,di,q,t._pk(qs,ml,tgt,sc,ad),now,ef,sc))++rb
      }
    }
    const fa=t._sf(st,now);st.dir=st.full=false;st.add.length=0;st.proj=proj
    st.maxLevel=ml;st.settled=sc;st.target=tgt;st.allowDowngrade=ad
    st.targets=o.settledTargets;st.ancestors=o.settledAncestors;st.error=o.targetPixelError;st.depth=o.maxSubGridDepth;st.fade=ef
    Object.assign(cut,{boundSourceToken:p.sourceToken,boundImageryVersion:p.imageryVersion,boundEpoch:p.epoch,boundResidencyVersion:p.residencyVersion,activeFadeCount:st.af})
    if(fs!==undefined)t._tc(st,fs)
    return{changed:rb>0||fa,reboundQuadrants:rb,activeFades:st.af,skipped:false}
  }
  matchesBindings(cut,keys,pins){
    const st=this.cuts.get(cut)
    if(!st||st.af||st.ref.size!==keys.size)return false
    for(const s of st.ref.keys()){
      const pin=pins.get(s.textureKey)
      if(s.state!=='resident'||!keys.has(s.textureKey)||!pin?.poolOwned||!pin.available||pin.handle!==s.handle)return false
    }
    return true
  }
  getBoundSlots(cut){
    const st=this.cuts.get(cut);if(!st)return[]
    if(!st.af)return st.ref.keys()
    const r=new Set(st.ref.keys())
    if(st.af)for(const di of st.fad){
      const sb=st.subs.get(di)
      if(sb){for(const cs of sb.cells.values())if(cs.ps)r.add(cs.ps)}
      else for(let q=0;q<4;++q)if(st.qs[di*4+q].ps)r.add(st.qs[di*4+q].ps)
    }
    return[...r]
  }
  releaseCut(cut){
    const st=this.cuts.get(cut);if(!st)return false
    this._uf(st);st.ref.clear();st.fad.clear();st.subs.clear();this.cuts.delete(cut);cut.activeFadeCount=0;return true
  }
  destroy(){
    if(this.destroyed)return
    this._u?.();this._u=null;for(const c of[...this.cuts.keys()])this.releaseCut(c)
    this.cuts.clear();this.activeFadeCount=0;this.destroyed=true
  }
  stats(){return{trackedCuts:this.cuts.size,activeFadeCount:this.activeFadeCount,fadeDurationMs:this.fadeDurationMs,destroyed:this.destroyed}}
}

module.exports={TileBindingResolver,DEFAULT_FADE_DURATION_MS}
