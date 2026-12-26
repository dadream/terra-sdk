'use strict'
const{min:_mn,max:_mx}=Math,{freeze:_fr}=Object,{isArray:_ia}=Array
const{invariant}=require('../core/viewer_common')
const{tileKey,parentCell,cellCovers,cellRectangle,cellFromBinding}=require('./terra_imagery_adapter')
const{isEvenPattern:_iep,getSubtileIndexTable:_gsit,emitSubtileSlices:_ess,bindSubtile}=require('../terrain/subtile_index_table')
const{subtileErrorEstimate:_see}=require('../terrain/imagery_error')
const {resolveMercator}=require('./mercator_binding')
const {intersectsMercatorPatch}=require('./mercator_projection')

const DEFAULT_FADE_DURATION_MS=150
const residentBinding=(c,s)=>{
  const k=s.level>c.level?2**(s.level-c.level):0
  return _fr({texture:s.handle,rect:_fr(k?[k,k,0,0]:cellRectangle(c,s)),textureKey:s.textureKey})
}
const qCells=(d,a)=>d.quadrantCells?.length===4?d.quadrantCells:a&&d.anchor?.length>=3?[0,1,2,3].map(q=>a.quadrantCell(d.anchor,q)):
  d.bindings?.length===4&&(typeof d.bindings[0]?.textureKey==='string'||typeof d.bindings[0]?.texture==='string')?[0,1,2,3].map(q=>cellFromBinding(d.bindings[q])):(()=>{throw Error('cells')})()
const _rf=(p,c)=>{const r=parentCell(c,0);return p.getResident(0,r.row,r.column,false)}
// Keep the public tile keys unchanged. The resolver's two local indexes can
// use disjoint numeric ranges for 4 x 2 roots while an integer stays exact.
const cellId=(l,y,x)=>{
  const s=1<<l
  return l<25&&x>=0&&x<4*s&&y>=0&&y<2*s?(2*s+y)*4*s+x:`${l}/${y}/${x}`
}
const patchCell=(sb,a,lo)=>{
  const prev=sb.anchor,l=a[0]+lo
  return prev&&prev.level===l&&prev.row===a[1]&&prev.column===a[2]?prev:
    sb.anchor={level:l,row:a[1],column:a[2]}
}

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
      if(d.bindings?.length!==4)d.bindings=[null,null,null,null]
      d.previous=d.quadMix=null;d.mix=1
      if(d.mercator||(d.subtileCapable&&_iep(d.uvPattern))||d.oddSub)subs.set(i,{quadrants:cs,cells:new Map(),slots:new Set(),generation:0})
      else for(let q=0;q<4;++q)qs[i*4+q]={c:cs[q],s:null,b:null,ps:null,pb:null,t:-1,m:1}
    }
    this.cuts.set(cut,st={cut,qs,subs,hasSub:subs.size>0,proj:null,ref:new Map(),fad:new Set(),af:0,dir:true,full:true,add:[]})
    Object.assign(cut,{boundSourceToken:null,boundImageryVersion:-1,boundEpoch:-1,boundResidencyVersion:-1,activeFadeCount:0})
    return st
  }
  registerCut(c,a=this.adapter){this._ok();this._st(c,a);return c}
  _ref(st,s,d){if(s){const n=(st.ref.get(s)||0)+d;n<=0?st.ref.delete(s):st.ref.set(s,n)}}
  // Track both samplers in the cut's reference counts, including a previous
  // texture still used by other fading cells after this one has settled.
  _fade(st,x,pr,now,pb=null){
    this._cf(st,x,1);this._ref(st,pr,1);this.pool.pinFade(pr)
    x.ps=pr;x.pb=pb;x.t=now;x.m=0;++st.af;++this.activeFadeCount
  }
  _cf(st,x,u){if(!x.ps)return;this._ref(st,x.ps,-1);if(u)this.pool.unpinFade(x.ps);x.ps=x.pb=null;x.t=-1;x.m=1;--st.af;--this.activeFadeCount}
  _uf(st){
    for(const di of st.fad){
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
  _resident(s){
    const p=this.pool
    return s&&s.sourceToken===p.sourceToken&&s.epoch===p.epoch&&s.state==='resident'
  }
  _fk(pr,nx,ef,sc){
    return nx&&ef&&!sc&&this.fadeDurationMs>0&&this._resident(pr)&&pr.handle!==nx.handle
  }
  _advanceFade(st,x,now,enabled=true){
    const valid=this._resident(x.ps),dur=this.fadeDurationMs
    if(!valid||!enabled||dur<=0||now-x.t>=dur)this._cf(st,x,valid)
    else x.m=_mx(0,_mn(1,(now-x.t)/dur))
  }
  _as(st,di,q,nx,now,ef,sc){
    const t=this,qs=st.qs[di*4+q],d=st.cut.draws[di],pr=qs.s
    if(pr===nx){if(nx&&qs.b?.texture!==nx.handle){d.bindings[q]=qs.b=residentBinding(qs.c,nx);return true}return false}
    const f=t._fk(pr,nx,ef,sc)&&!!qs.b
    t._ref(st,pr,-1);t._ref(st,nx,1)
    const pb=qs.b;qs.s=nx;qs.b=nx?residentBinding(qs.c,nx):null;d.bindings[q]=qs.b
    if(f)t._fade(st,qs,pr,now,pb)
    else t._cf(st,qs,1)
    t._sd(st,di,d);return true
  }
  _pk(qs,ml,tgt,ad){
    const p=this.pool,pr=qs.s
    const ok=this._resident(pr)&&cellCovers(pr,qs.c)
    if(tgt){
      const x=tgt.get?tgt.get(tileKey(qs.c)):typeof tgt==='function'?tgt(qs.c):null
      if(x){
        const ex=p.getResident(x.level,x.row,x.column,!!x.atlas)
        if(ex)return ex
        // When the exact parent is cold, match the neighbouring cover
        // within one level. Never drop to a distant ancestor for this.
        const last=p.uniformViews?.[0]?.level
        if(!ad&&last>x.level&&x.level>1){
          const c=parentCell(x,x.level-1)
          const lower=p.getResident(c.level,c.row,c.column)
          if(lower)return lower
          if(tgt.ceiling!==undefined)return p.finestResident(qs.c,_mn(ml,tgt.ceiling))
        }
        for(let z=x.level+1;!ad&&z<=last&&z<=ml&&z<=qs.c.level;++z){
          const c=parentCell(qs.c,z)
          const held=p.getResident(z,c.row,c.column)
          if(held)return held
        }
      }
    }
    const c=p.finestResident(qs.c,ml)
    return ok&&!ad&&(!c||pr.effectiveLevel>c.effectiveLevel||(c.effectiveLevel===pr.effectiveLevel&&c.key===pr.key))?pr:c
  }
  // Count descendants, so a normal admission or eviction visits one
  // ancestor chain instead of scanning every resident before the next draw.
  _countParents({level:l,row:r,column:c,atlas},delta){
    if(atlas)return
    const a=this._ras
    while(l>0){
      r=Math.floor(r/2);c=Math.floor(c/2)
      const key=cellId(--l,r,c),n=(a.get(key)||0)+delta
      if(n)a.set(key,n);else a.delete(key)
    }
  }
  hasFiner(c){return this._ra()?.has(cellId(c.level,c.row,c.column))}
  _ra(){
    const p=this.pool;if(!p?.residentByLevel)return null
    if(!this._ras||this._rav!==p.residencyVersion){
      this._ras=new Map()
      for(const rows of p.residentByLevel.values())for(const cols of rows.values())
        for(const s of cols.values())this._countParents(s,1)
      this._rav=p.residencyVersion
    }
    return this._ras
  }
  _rSub(st,di,d,o,now){
    if(d.mercator)return resolveMercator(this,st,di,d,o,now)
    const t=this,p=t.pool,sb=st.subs.get(di),a=o.adapter||t.adapter
    const{maxLevel:ml=Infinity,targetByCell:tgt=null,settledCoherent:sc=false,allowDowngrade:ad=false,
      enableFade:ef=true,projection:proj=null,targetPixelError:tpe=1.25,maxSubGridDepth:msd=5,geometryMetric:gm=null,subtileTable:tb=null}=o
    const table=tb||_gsit(msd,d.subtileDimension||64),lo=a?a.levelOffset:0
    const mx=_mn(ml,a?.source?a.source.maximum_level:18),ts=a?.source?a.source.tile_size:256
    const generation=++sb.generation
    const pick=(cell,cap)=>{
      const ck=cellId(cell.level,cell.row,cell.column)
      let cs=sb.cells.get(ck);if(!cs)sb.cells.set(ck,cs={key:ck,c:cell,s:null,ps:null,pb:null,t:-1,m:1})
      cs.seen=generation
      const nx=t._pk(cs,_mn(ml,cap),tgt,ad)||_rf(p,cell)
      if(!nx?.handle){cs.s=null;t._cf(st,cs,1);return null}
      const pr=cs.s
      if(pr!==nx){
        cs.s=nx
        if(t._fk(pr,nx,ef,sc))t._fade(st,cs,pr,now)
        else t._cf(st,cs,1)
      }else if(cs.ps)t._advanceFade(st,cs,now,ef&&!sc)
      // A resident tile often covers many neighboring patches. Only fades
      // need a per-cell record with a previous texture and a start time.
      const cached=!cs.ps&&t.stableTiles.get(nx)
      if(cached&&cached.handle===nx.handle)return cached
      const r={level:nx.level,row:nx.row,column:nx.column,handle:nx.handle,textureKey:nx.textureKey,slot:nx,mix:cs.ps?cs.m:1}
      if(cs.ps){r.previousHandle=cs.ps.handle;r.previousTile=cs.ps;r.previousTextureKey=cs.ps.textureKey;r.fadeStart=cs.t}
      else t.stableTiles.set(nx,_fr(r))
      return r
    }
    const ra=t._ra(),ac=patchCell(sb,d.anchor,lo),previous=sb.boundAnchor===ac?d.subtiles:null,clipped=sb.culled
    const mkW=()=>{
      const cl=ac.level>mx?parentCell(ac,mx):ac,idx=d.oddSub?d.indices:undefined,old=previous?.[0]
      const s=bindSubtile(d.oddSub?.whole||table.whole,cl,pick(cl,mx),d.anchor,lo,idx,old)
      return !clipped&&!sb.culled&&s===old?previous:[s]
    }
    let sls
    sb.culled=false
    if(!ra?.has(cellId(ac.level,ac.row,ac.column))&&!(sc&&o.settledAncestors?.has(tileKey(ac)))){
      sls=mkW()
    }else if(d.oddSub){
      const os=d.oddSub,mk=(b,cl,r)=>bindSubtile(b,cl,r,d.anchor,lo,d.indices,previous?.[b.wholePatch?0:sls.length])
      sls=[]
      const visit=b=>{
        const m=1<<b.k,prev=previous?.[sls.length]
        const cl=prev?.k===b.k&&prev.subCol===b.subCol&&prev.subRow===b.subRow?prev.cell:
          {level:ac.level+b.k,row:ac.row*m+b.subRow,column:ac.column*m+b.subCol},key=sc&&tileKey(cl)
        if(b.children.length&&b.k<msd&&cl.level<mx&&!(sc&&o.settledTargets?.has(key))&&
            (ra?.has(cellId(cl.level,cl.row,cl.column))||(sc&&o.settledAncestors?.has(key)))){
          for(const c of b.children)visit(c)
        }else sls.push(mk(b,cl,pick(cl,_mn(mx,cl.level))))
      }
      for(const b of os.quad)visit(b)
      if(sls.length>1&&sls[0].tile&&sls.every(s=>s.textureKey===sls[0].textureKey&&s.mix===sls[0].mix&&(s.mix>=1||s.previousTextureKey===sls[0].previousTextureKey)))sls=[mk(os.whole,ac,sls[0].tile)]
    }else{
      const org=d.worldOrigin||d.anchorOrigin||d.origin,met=typeof gm==='function'?gm(d,di):d.metric||null
      const crn=typeof o.patchCorners==='function'?o.patchCorners(d,met):d.patchCorners
      const sample={visible:true,unitError:0}
      const evalFn=!proj||!met?()=>sample
        :(k,c,r,cl)=>{
            const es=_see(met,d.uvPattern,k,c,r,org,proj,ts,crn,sample)
            if(!es.visible)return es
            const ck=sc&&tileKey(cl)
            if(sc&&o.settledTargets?.has(ck))es.unitError=0
            else if((sc&&o.settledAncestors?.has(ck))||(cl.level<mx&&ra?.has(cellId(cl.level,cl.row,cl.column))))es.unitError=Infinity
            return es
          }
      const emitted=_ess({table,pattern:d.uvPattern,anchor:d.anchor,levelOffset:lo,maxImageryLevel:mx,
        maxSubGridDepth:msd,targetPixelError:tpe,tileSize:ts,metric:met,origin:org,
        projection:proj,corners:crn,evaluateCell:evalFn,resolveResident:pick,coalesceWholePatch:true},
        previous)
      sls=emitted.slices;sb.culled=emitted.culledCells>0
      if(!sls.length&&d.baseRing)sls=mkW()
    }
    let anyF=false,mm=1
    for(const cs of sb.cells.values()){
      if(cs.seen!==generation){t._cf(st,cs,1);sb.cells.delete(cs.key)}
      else if(cs.ps){anyF=true;if(cs.m<mm)mm=cs.m}
    }
    anyF?st.fad.add(di):st.fad.delete(di)
    const qb=sls.length===1&&sls[0].wholePatch?null:[null,null,null,null]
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
      if(qb){const q=((s.subRow>>(s.k-1))<<1)|(s.subCol>>(s.k-1));if(!qb[q]||sl.level>qb[q].level)qb[q]=sl}
    }
    for(let q=0;q<4;++q){
      const qc=sb.quadrants[q],sl=(qb?qb[q]:sls[0].tile?.slot)||p.finestResident(qc,mx)||_rf(p,qc)
      if(sl){
        use(sl)
        const before=d.bindings[q]
        if(!before||before.texture!==sl.handle||before.textureKey!==sl.textureKey)d.bindings[q]=residentBinding(qc,sl)
      }
    }
    if(slots){
      for(const s of sb.slots)if(!slots.has(s))t._ref(st,s,-1)
      for(const s of slots)if(!sb.slots.has(s))t._ref(st,s,1)
      sb.slots=slots
    }else if(sb.slots.size!==1||!sb.slots.has(first)){
      for(const s of sb.slots)if(s!==first){t._ref(st,s,-1);sb.slots.delete(s)}
      if(first&&!sb.slots.has(first)){sb.slots.add(first);t._ref(st,first,1)}
    }
    sb.boundAnchor=ac;d.subtiles=sls;d.previous=d.quadMix=null;d.mix=mm;return true
  }
  _sf(st,now){
    if(!st.af)return false
    const t=this,dur=t.fadeDurationMs;let ch=false
    for(const di of st.fad){
      const sb=st.subs.get(di),d=st.cut.draws[di]
      if(sb){
        let any=false,mm=1
        for(const cs of sb.cells.values()){
          if(!cs.ps)continue
          t._advanceFade(st,cs,now)
          if(cs.ps){any=true;if(cs.m<mm)mm=cs.m}
          ch=true
        }
        if(_ia(d.subtiles))for(const s of d.subtiles){
          if(s.previousTexture&&s.fadeStart!==undefined&&any&&dur>0&&now-s.fadeStart<dur)s.mix=_mx(0,_mn(1,(now-s.fadeStart)/dur))
          else if(s.previousTexture){s.mix=1;delete s.previousTexture;delete s.previousRect;delete s.previousTextureKey;delete s.fadeStart}
        }
        d.mix=any?mm:1;if(!any)st.fad.delete(di);continue
      }
      for(let q=0;q<4;++q){
        const qs=st.qs[di*4+q];if(!qs.ps)continue
        t._advanceFade(st,qs,now)
        ch=true
      }
      t._sd(st,di,d)
    }
    st.cut.activeFadeCount=st.af;return ch
  }
  _tc(st,fs){
    for(const s of st.ref.keys())this.pool.markUsed(s,fs)
  }
  finishFades(cut){
    const st=this.cuts.get(cut)
    if(st)this._sf(st,Infinity)
  }
  onPoolDelta(d){
    const t=this,p=t.pool;if(t.destroyed||d?.pool!==p)return
    const ev=d.evicted?.length?d.evicted:null,ad=d.added?.length?d.added:null
    if(t._ras&&p.residencyVersion===t._rav+1&&!d.contextLost){
      if(ev)for(const s of ev)t._countParents(s,-1)
      if(ad)for(const s of ad)t._countParents(s,1)
      ++t._rav
    }
    const es=ev?.length>1?new Set(ev):null,e1=ev?.length===1?ev[0]:null,hit=s=>e1?s===e1:!!es?.has(s)
    const affected=refs=>{
      if(e1)return refs.has(e1)
      for(const s of refs.keys())if(es.has(s))return true
      return false
    }
    for(const st of t.cuts.values()){
      const cut=st.cut
      if(ev){
        if(affected(st.ref)){
          for(let di=0;di<cut.draws.length;++di){
            const sb=st.subs.get(di)
            if(sb){
              let tc=affected(sb.slots)
              if(!tc&&!st.fad.has(di))continue
              for(const cs of sb.cells.values()){if(cs.ps&&hit(cs.ps)){t._cf(st,cs,0);tc=true}if(cs.s&&hit(cs.s)){cs.s=null;tc=true}}
              if(tc){
                if(d.contextLost){for(const s of sb.slots)t._ref(st,s,-1);sb.slots.clear();cut.draws[di].subtiles=[]}
                // Retirement is synchronous. Keep this cut's selection even
                // before the next render, or an old child can seed a fade.
                else t._rSub(st,di,cut.draws[di],{...st.subPolicy,enableFade:false},t.nowMs())
                st.dir=st.full=true
              }
              continue
            }
            let m=false
            for(let q=0;q<4;++q){
              const qs=st.qs[di*4+q]
              if(qs.ps&&hit(qs.ps)){t._cf(st,qs,0);m=true}
              if(qs.s&&hit(qs.s)){
                const next=d.contextLost?null:t._pk(qs,st.maxLevel,st.target,st.allowDowngrade)
                t._as(st,di,q,next,t.nowMs(),false,st.settled);m=true
              }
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
    t._ras=null;t.pool=nx;if(a!==undefined)t.adapter=a;t._u=nx.onDelta(d=>t.onPoolDelta(d))
  }
  resolveCut(cut,o={}){
    const t=this;t._ok()
    const{nowMs:nm,frameSerial:fs,maxLevel:ml=Infinity,targetByCell:tgt=null,settledCoherent:sc=false,
      allowDowngrade:ad=false,enableFade:ef=true,force:f=false,adapter:a=t.adapter,projection:proj=null}=o
    const st=t._st(cut,a),p=t.pool,now=nm??t.nowMs()
    const ss=cut.boundSourceToken===p.sourceToken&&cut.boundImageryVersion===p.imageryVersion&&cut.boundEpoch===p.epoch
    const pS=!st.hasSub||st.proj===proj
    // The first presentation has no prior textures to blend. Enabling
    // fades for later arrivals leaves the initial bindings unchanged.
    const samePolicy=st.maxLevel===ml&&st.settled===sc&&st.target===tgt&&st.allowDowngrade===ad&&
      st.targets===o.settledTargets&&st.ancestors===o.settledAncestors&&st.error===o.targetPixelError&&st.depth===o.maxSubGridDepth&&(!st.af||st.fade===ef)
    const current=!f&&ss&&cut.boundResidencyVersion===p.residencyVersion&&!st.dir
    const unchanged=current&&samePolicy
    // Leaving a measured view must reveal finer residents immediately.
    // A fully drawn cell already at its finest resident has no work to do.
    const unlock=!a?.mercator&&(current||!f&&ss&&!st.full&&st.add.length)&&st.proj&&proj&&st.settled&&!sc&&!ad&&!tgt&&!st.af&&st.maxLevel===ml&&
      st.error===o.targetPixelError&&st.depth===o.maxSubGridDepth&&!p.occupiedAtlasLevels?.length&&t._ra()
    if(unchanged&&pS){
      const ch=st.af?t._sf(st,now):false;if(fs!==undefined)t._tc(st,fs)
      return{changed:ch,reboundQuadrants:0,activeFades:st.af,skipped:!ch&&!st.af}
    }
    // With a fixed measured lookup, a new tile only affects overlapping
    // patches. External target rules can depend on arbitrary pool state.
    const indexed=sc&&o.settledTargets&&o.settledAncestors
    const flt=(f||!ss||!samePolicy||st.full||(sc||ad)&&!indexed||!st.add.length||(!pS&&!(st.proj&&proj)))?null:st.add
    const lo=a?a.levelOffset:0;let rb=0
    for(let di=0;di<cut.draws.length;++di){
      // Resident descendants force subdivision independent of pixel error.
      // Only a clipped patch can expose a new resident cell on reprojection.
      const sb=st.subs.get(di)
      if(unchanged&&st.proj&&proj&&!sb?.culled)continue
      if(sb){
        if(unlock&&!sb.culled&&sb.slots.size){
          let finer=false
          for(const s of sb.slots)if(unlock.has(cellId(s.level,s.row,s.column))){finer=true;break}
          if(!finer)continue
        }
        const d=cut.draws[di]
        // A clipped patch may cross the frustum again on a later pose.
        // Keep it marked for that pose while its entire mesh stays outside.
        if(sb.culled&&!pS&&(unchanged||flt||unlock)&&d.bounds&&proj?.intersectsBounds&&!proj.intersectsBounds(d.bounds))continue
        if(flt&&(pS||!sb.culled)){
          if(d.mercator){
            if(!flt.some(s=>intersectsMercatorPatch(d.mercator,s)))continue
          }else{
            const ac=patchCell(sb,d.anchor,lo)
            if(!flt.some(s=>cellCovers(s,ac)||cellCovers(ac,s)))continue
          }
        }
        if(t._rSub(st,di,d,o,now))++rb;continue
      }
      for(let q=0;q<4;++q){
        const qs=st.qs[di*4+q]
        if(flt&&qs.s?.state==='resident'&&qs.s.epoch===p.epoch&&!flt.some(s=>cellCovers(s,qs.c)))continue
        if(t._as(st,di,q,t._pk(qs,ml,tgt,ad),now,ef,sc))++rb
      }
    }
    const fa=t._sf(st,now);st.dir=st.full=false;st.add.length=0;st.proj=proj
    st.maxLevel=ml;st.settled=sc;st.target=tgt;st.allowDowngrade=ad
    if(st.hasSub)st.subPolicy={...o}
    st.targets=o.settledTargets;st.ancestors=o.settledAncestors;st.error=o.targetPixelError;st.depth=o.maxSubGridDepth;st.fade=ef
    Object.assign(cut,{boundSourceToken:p.sourceToken,boundImageryVersion:p.imageryVersion,boundEpoch:p.epoch,boundResidencyVersion:p.residencyVersion,activeFadeCount:st.af})
    if(fs!==undefined)t._tc(st,fs)
    return{changed:rb>0||fa,reboundQuadrants:rb,activeFades:st.af,skipped:false}
  }
  matchesBindings(cut,keys,pins){
    const st=this.cuts.get(cut)
    if(!st||st.ref.size!==keys.size)return false
    for(const s of st.ref.keys()){
      const pin=pins.get(s.textureKey)
      if(s.state!=='resident'||!keys.has(s.textureKey)||!pin?.poolOwned||!pin.available||pin.handle!==s.handle)return false
    }
    return true
  }
  getBoundSlots(cut){
    const st=this.cuts.get(cut);if(!st)return[]
    return st.af?[...st.ref.keys()]:st.ref.keys()
  }
  releaseCut(cut){
    const st=this.cuts.get(cut);if(!st)return false
    this._uf(st);st.ref.clear();st.fad.clear();st.subs.clear();this.cuts.delete(cut);cut.activeFadeCount=0;return true
  }
  destroy(){
    if(this.destroyed)return
    this._u?.();this._u=null;for(const c of[...this.cuts.keys()])this.releaseCut(c)
    this._ras=null;this.cuts.clear();this.activeFadeCount=0;this.destroyed=true
  }
  stats(){return{trackedCuts:this.cuts.size,activeFadeCount:this.activeFadeCount,fadeDurationMs:this.fadeDurationMs,destroyed:this.destroyed}}
}

module.exports={TileBindingResolver,DEFAULT_FADE_DURATION_MS,residentBinding}
