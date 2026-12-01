'use strict'

// These snapshots belong to the untimed reference run. Position bytes and UV
// layouts come from the WebGL resources that actually reached the display.
window.geometryFixture = (() => {
  const geometryKey = draw => draw.uvPattern === 0xffffffff
    ? 'explicit/'+[draw.level,...draw.id,draw.fragment,...draw.anchor].join('/') : String(draw.uvPattern)
  const arrays = {Uint8Array, Uint16Array, Uint32Array, Float32Array, Float64Array}
  const copy = x => JSON.parse(JSON.stringify(x, (_,v)=>ArrayBuffer.isView(v) ? Array.from(v) : v))
  const completed = value => ({promise:Promise.resolve(value),cancel(){}})
  function recorder(scene) {
    const buffers = new Map(), layouts = new Map(), cuts = []
    let offset=0
    function store(key,data) {
      if (!buffers.has(key)) {
        const bytes=new Uint8Array(data.buffer,data.byteOffset,data.byteLength).slice()
        offset=Math.ceil(offset/8)*8
        buffers.set(key,{type:data.constructor.name,offset,bytes})
        offset+=bytes.byteLength
      }
      return key
    }
    function snapshot(name,time) {
      const pool=scene.pipeline, plan=pool.displayedCut
      if (!plan?.spec.groundCapture || !scene.view) return
      const spec=plan.spec, input=spec.groundCapture.draws, gl=pool.renderHAL.gl
      if (!plan.root && spec.viewVersion!==scene.navigation.version) return
      const draws=spec.viewRestricted?input.filter(d=>d.visible):input
      if (draws.length!==spec.draws.length) throw Error('Reference GPU membership mismatch')
      for (const asset of plan.cpuAssets) {
        const key=asset.key.slice('terrain/layout/'.length)
        if(layouts.has(key)) continue
        const fields={}
        for(const [field,data] of Object.entries(asset.value.buffers)) fields[field]=store('layout/'+key+'/'+field,data)
        layouts.set(key,fields)
      }
      const previous=gl.getParameter(gl.ARRAY_BUFFER_BINDING)
      try {
        for(const draw of spec.draws) {
          const position=draw.positions
          if(buffers.has(position)) continue
          const entry=pool.gpuEntries.get(spec.source.id+'/'+position),handle=pool.renderHAL.resources.get(entry.handle)
          const data=new Uint8Array(handle.bytes)
          gl.bindBuffer(gl.ARRAY_BUFFER,handle.native)
          gl.getBufferSubData(gl.ARRAY_BUFFER,0,data)
          store(position,data)
          if(!entry.metric) throw Error('Reference mesh has no measured projection metric')
          store('metric/'+position,entry.metric)
        }
      } finally { gl.bindBuffer(gl.ARRAY_BUFFER,previous) }
      cuts.push({name,time,camera:copy(scene.view),revision:spec.revision,root:plan.root,
        viewRestricted:!!spec.viewRestricted,achievedError:spec.achievedError,
        draws:draws.map((draw,i)=>({...copy(draw),positionKey:spec.draws[i].positions}))})
    }
    async function finish() {
      if(!cuts.length) throw Error('No reference geometry was recorded')
      const body=new Uint8Array(offset), entries={}
      for(const [key,row] of buffers) {
        body.set(row.bytes,row.offset)
        entries[key]={type:row.type,offset:row.offset,bytes:row.bytes.length}
      }
      const hash=await crypto.subtle.digest('SHA-256',body)
      const sha256=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')
      for(const [file,data] of [['buffers.bin',body],['cuts.json',JSON.stringify({sha256,entries,layouts:Object.fromEntries(layouts),cuts})]]) {
        const res=await fetch('/geometry/'+file,{method:'POST',body:data})
        if(!res.ok)throw Error('Saving reference geometry failed')
      }
      return {sha256,bytes:offset,cuts:cuts.length}
    }
    return {snapshot,finish}
  }
  async function replay(scene,reference,mark) {
    mark('fetching archive')
    const [index,body]=await Promise.all([fetch('/geometry/cuts.json').then(r=>r.json()),fetch('/geometry/buffers.bin').then(r=>r.arrayBuffer())])
    mark('checking archive')
    const hash=await crypto.subtle.digest('SHA-256',body)
    if(index.sha256!==Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join(''))throw Error('Frozen geometry checksum mismatch')
    const buffers=new Map()
    for(const [key,row] of Object.entries(index.entries)) {
      const Type=arrays[row.type]
      if(!Type || row.offset%Type.BYTES_PER_ELEMENT || row.bytes%Type.BYTES_PER_ELEMENT) throw Error('Invalid typed geometry data')
      // CPU asset admission charges the backing allocation of each view.
      // A small layout may not retain the entire reference archive.
      buffers.set(key,new Type(body.slice(row.offset,row.offset+row.bytes)))
    }
    const layouts=new Map()
    for(const [key,row] of Object.entries(index.layouts)) layouts.set(key,Object.fromEntries(
      Object.entries(row).map(([k,id])=>[k,buffers.get(id)])))
    const nav=scene.navigation,pool=scene.pipeline
    if(!nav.root) throw Error('Permanent roots were not established')
    mark('draining live navigation')
    await nav.whenIdle()
    scene.cancelImagery()
    await Promise.all([...scene.imageryJobs])
    scene.groundGrid.cancel()
    scene.groundGrid.update=()=>{}
    // A decoded trace by itself still times WebGL buffer creation, transfer
    // and deletion on every camera change. Pin the recorded geometry, using
    // real surface credits, before any measured input is dispatched.
    const root=pool.rootCut.spec
    const resources=new Map(root.resources.map(r=>[r.key,r]))
    function add(key,data,target,workspaceBytes,metric) {
      if(!resources.has(key))resources.set(key,{key,kind:'buffer',bytes:data.byteLength,target,workspaceBytes,
        *prepare(){return {data,metric}}})
    }
    // Keep all reference-visible members. When the union of closed cuts
    // exceeds the cap, complete as many intermediate cuts as still fit;
    // the remaining projections are valid only at their recorded poses.
    const pinned=new Set()
    for(const c of index.cuts)for(const d of c.draws)if(c.root || d.visible)pinned.add(d.positionKey)
    const layoutSize=[...layouts.values()].reduce((n,l)=>n+l.uv.byteLength+l.cells.byteLength+l.indices.byteLength,0)
    let remaining=pool.maximumGeometryBytes-layoutSize
    for(const k of pinned)remaining-=buffers.get(k).byteLength
    for(const c of [...index.cuts].sort((a,b)=>a.draws.length-b.draws.length)) {
      const extra=new Set(c.draws.map(d=>d.positionKey).filter(k=>!pinned.has(k)))
      let bytes=0
      for(const k of extra)bytes+=buffers.get(k).byteLength
      if(bytes<=remaining) {
        for(const k of extra)pinned.add(k)
        remaining-=bytes
      } else if(!c.root) {
        c.draws=c.draws.filter(d=>d.visible)
        c.viewRestricted=true
      }
    }
    for(const cut of index.cuts)for(const draw of cut.draws) {
      const key=geometryKey(draw), layout=layouts.get(key)
      if(!layout)throw Error('Missing frozen layout '+key)
      add('uv/'+key,layout.uv,'vertex')
      add('index/'+key,layout.indices,'index')
      add('cell/'+key,layout.cells,'vertex')
      if(!resources.has(draw.positionKey)) {
        const quote=pool.core.geometryQuote(layout,scene.shaded?{origin:draw.origin,globe:scene.manifest.radius>0}:null)
        const data=buffers.get(draw.positionKey)
        if(!data || data.byteLength!==quote.bytes)throw Error('Frozen geometry differs from its quote')
        add(draw.positionKey,data,'vertex',quote.workspaceBytes,buffers.get('metric/'+draw.positionKey))
      }
    }
    function frozenCapture(cut) {
      return {draws:cut.draws,revision:cut.revision,viewRestricted:!!cut.viewRestricted,positions:new Map(cut.draws.map(d=>[d.slot,d.positionKey])),
        retain(){return this},release(){}}
    }
    const rootKeys=new Set(root.draws.map(d=>d.positions))
    const savedRoot=index.cuts.find(c=>c.root && !c.viewRestricted && c.draws.length===rootKeys.size &&
      new Set(c.draws.map(d=>d.positionKey)).size===rootKeys.size && c.draws.every(d=>rootKeys.has(d.positionKey)))
    if(!savedRoot)throw Error('Missing complete frozen geometry for the permanent roots')
    const fallback=frozenCapture(savedRoot)
    const geometryBytes=[...resources.values()].reduce((n,r)=>n+(r.kind==='buffer'?r.bytes:0),0)
    let resident=false, measuredGeometryUploads=0, unfrozenPreparations=0
    if(geometryBytes<=pool.maximumGeometryBytes) {
      mark('pinning geometry')
      const spec={...root,id:'frozen-geometry',resources:[...resources.values()],cpuAssets:[],
        groundCapture:fallback,release:()=>fallback.release()}
      scene.specs.add(spec)
      await pool.stageCut(spec,{root:true}).promise
      resident=true
    }
    // A capture containing only the original view's visible meshes can look
    // complete to the normal planner because every remaining draw is visible.
    // Preserve the recorded restriction for coarse, detailed and fade stages.
    const stageCut=pool.stageCut.bind(pool)
    pool.stageCut=(spec, options)=>{
      if(spec.groundCapture?.viewRestricted)spec.viewRestricted=true
      return stageCut(spec,options)
    }
    const prepareEntry=pool.prepareSurfaceEntry.bind(pool)
    pool.prepareSurfaceEntry=entry=>{
      if(entry.descriptor.kind==='buffer')++measuredGeometryUploads
      return prepareEntry(entry)
    }
    function requireFrozen(capture) {
      if(capture.positions)return
      ++unfrozenPreparations
      throw Error('Imagery replay requested live terrain geometry')
    }
    pool.core.prepareGeometry=(capture,slot)=>{
      requireFrozen(capture)
      const key=capture.positions.get(slot)
      if(!buffers.has(key))throw Error('Missing frozen position buffer for slot '+slot)
      return completed({data:buffers.get(key),metric:buffers.get('metric/'+key)})
    }
    scene.layouts=async(capture,work,leases)=>{
      requireFrozen(capture)
      for(const key of new Set(capture.draws.map(geometryKey))) {
        const data=layouts.get(key),bytes=Object.values(data).reduce((sum,a)=>sum+a.byteLength,0)
        leases.set(key,await work.wait(pool.requestCpuAsset({source:scene.source,key:'frozen/layout/'+key,
          footprint:{bytes,workspaceBytes:bytes},*prepare(){return {buffers:data}}})))
      }
    }
    // Pick a prerecorded cut on the same route. View-restricted meshes may
    // only be used at their original camera; elsewhere use complete coverage.
    const distance=(a,b)=>Math.hypot(Math.log(a.range/b.range), (a.longitude-b.longitude)*Math.PI/180,
      (a.latitude-b.latitude)*Math.PI/180,a.yaw-b.yaw,a.tilt-b.tilt,(a.targetHeight-b.targetHeight)/Math.max(1,b.range))
    const cuts=index.cuts.filter(c=>!c.root)
    for(const c of cuts)c.capture=frozenCapture(c)
    nav.root.release()
    nav.root=fallback
    nav.converge=async(view,version,work,root)=>{
      if(root) throw Error('Unexpected terrain root demand during imagery replay')
      if(nav.display && nav.displayVersion===version) return true
      let best=null,cost=Infinity
      for(const c of cuts) {
        const delta=distance(c.camera,view.camera)
        if(c.viewRestricted && delta>=1e-7) continue
        if(delta<cost-1e-8 || Math.abs(delta-cost)<1e-8 && (!best || c.achievedError<best.achievedError ||
            c.achievedError===best.achievedError && c.draws.length>best.draws.length)){best=c;cost=delta}
      }
      const capture=best?.capture || fallback
      nav.latest={feasibleThreshold:best?.achievedError,capacityPending:false}
      await nav.publish(capture,false,work,version,best?.achievedError ?? null)
      work.check()
      if(nav.display)nav.display.release()
      nav.display=capture.retain();nav.displayVersion=version;nav.displayCamera=view.camera
      reference.push({version,name:best?.name||'root',distance:best?cost:null,revision:capture.revision})
      return true
    }
    nav.resume()
    mark('fixture installed')
    return {sha256:index.sha256,bytes:body.byteLength,cuts:cuts.length,resident,geometryBytes,
      get geometryPreparations(){return measuredGeometryUploads},
      get unfrozenPreparations(){return unfrozenPreparations}}
  }
  return {recorder,replay}
})()
