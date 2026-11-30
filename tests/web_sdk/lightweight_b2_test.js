'use strict'

void (async()=>{
  const sdk=window.TerraWebSdk, report={schema:'terra.lightweight-b2.v1',status:'running',cases:[],cleanup:false}, owners=[]
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const json=async name=>(await fetch(name)).json()
  const same=(a,b)=>a&&b&&['headingDegrees','rangeMeters','tiltDegrees'].every(k=>Math.abs(a[k]-b[k])<1e-5) &&
    Object.keys(b.target).every(k=>Math.abs(a.target[k]-b.target[k])<1e-4)
  async function auditTiles(scene) {
    const plan=scene.pipeline.displayedCut, spec=plan.spec, visible=window.coverageMask(scene,true)
    const candidates=new Set(), supported=new Set(), drawn=new Set(), visibleKeys=[]
    const adapter=scene.adapter, {quadrantBinding}=window.tileAudit.scene
    const captured=new Map(spec.groundCapture.draws.map(d=>[[d.level,...d.id,d.fragment,d.heightRevision].join('/'),d]))
    let aboveTarget=0, actualMax=0
    for(const [i,draw] of spec.draws.entries()) {
      if(!scene.frame.visible(draw))continue
      const fragment=captured.get(draw.positions.split('/').slice(1,7).join('/'))
      if(!fragment)throw Error('Displayed geometry did not match its numeric capture')
      const metric=scene.pipeline.geometryMetric(scene.source,draw.positions)
      for(let q=0;q<4;++q) {
        const bound=level=>quadrantBinding(adapter,fragment,q,level)
        const unit=window.tileAudit.metric.projectedTexelBound(metric,q,fragment.origin,scene.snapshot,scene.view,{uvScale:1},adapter.source.tile_size)
        let level=0, tile=bound(0)
        while(unit>scene.targetPixelError*tile.uvScale && level<Math.min(fragment.anchor[0]+adapter.levelOffset+1,adapter.source.maximum_level))tile=bound(++level)
        const key=[tile.resource.level,tile.resource.row,tile.resource.column].join('/')
        candidates.add(key)
        if(visible.has(i*4+q)) {
          visibleKeys.push([fragment.level,...fragment.id,fragment.fragment,q].join('/'))
          supported.add(key);drawn.add(draw.bindings[q].texture)
          const error=unit/draw.bindings[q].rect[0]
          actualMax=Math.max(actualMax,error)
          if(error>scene.targetPixelError)++aboveTarget
        }
      }
    }
    const members=spec.draws.filter(d=>d.visible).map(d=>d.positions.split('/').slice(1,6).join('/')).sort().join('\n')
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(members))
    const topologySha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
    return {topologySha256,totalMembers:spec.draws.length,visibleQuadrants:visible.size,desiredTiles:candidates.size,
      visibleDesiredTiles:supported.size,visibleDrawnTiles:drawn.size,aboveTarget,actualMax,visibleKeys}
  }
  try {
    const {config,dataset,options}=await json('case.json'), catalogue=await json('terrain.json')
    const payload=await (await fetch('terrain.bin')).arrayBuffer()
    dataset.textures[0].url_template=location.origin+'/tile.png?z={z}&x={x}&y={y}'
    report.release=await json('candidate.json');report.configuration=config
    report.postFlightLimitMs=1500
    report.imagery='B1 local 256-pixel tile'
    for(const execution of ['direct','worker']) {
      const canvas=document.createElement('canvas');document.body.prepend(canvas)
      const terrain=window.TerraNavigationTerrain.create(catalogue,payload,sdk.common.fnv1a64)
      const request=options.terrainUpstream ? input=>{
        const match=/\/(root|detail)\/(-?\d+)\/(-?\d+)\/(-?\d+)$/.exec(new URL(input.url).pathname)
        if(!match)throw Error('Unexpected acquisition record')
        const control=new AbortController()
        return {abort:()=>control.abort(),supportsPhysicalAbort:true,promise:fetch('/capture/'+match.slice(1).join('/'),{signal:control.signal})
          .then(async reply=>({statusCode:reply.status,data:await reply.arrayBuffer(),header:{}}))}
      } : terrain.request
      report.acquisition=Boolean(options.terrainUpstream)
      report.fixture={sha256:catalogue.sha256,originalSha256:catalogue.originalSha256||catalogue.sha256,count:catalogue.count}
      const row={execution,phases:[],diagnostics:[],blankSamples:0,coveredOnce:false};report.cases.push(row)
      let viewer
      try {
        viewer=await sdk.viewer.TerraViewer.create({mode:'globe',dataset,canvas,profile:'desktop',serviceOrigin:'https://terrain.example',
          request,wasmUrl:'terra_batch.wasm',workerUrl:execution==='worker'?'public-worker.js':null,
          initialView:config.view,viewport:config.viewport,verticalFovRadians:config.verticalFovRadians,
          terrainPixelError:config.terrainPixelError,imageryPixelError:config.imageryPixelError,
          onDiagnostic:(phase,detail)=>row.diagnostics.push({ms:performance.now(),phase,...detail})})
        owners.push(viewer);viewer.diagnostics.reset()
        function observe() {
          const s=viewer.getStatus()
          if(s.scene.coverage.available)row.coveredOnce=true
          else if(row.coveredOnce)++row.blankSamples
          return s
        }
        async function settle(name,view) {
          const start=performance.now();let from=null, state
          do {
            state=observe()
            if(state.error || state.resources.limitedByCapacity)break
            if(state.scene.ready && same(state.view,view)){
              if(from===null)from=performance.now()
              if(performance.now()-from>=config.stableMs)break
            } else from=null
            await wait(100)
          }while(performance.now()-start<config.acceptanceMs)
          row.phases.push({name,ms:performance.now()-start,stableFromMs:from===null?null:from-start,ready:from!==null&&performance.now()-from>=config.stableMs,
            tileAudit:window.tileAudit?await auditTiles(viewer.runtime.scene):undefined,endpoint:same(state.view,view),scene:state.scene,terrain:state.resources,profile:state.profile})
        }
        await settle('initial',config.view)
        for(const leg of window.TerraNavigationAcceptance.legs(config)) {
          const target=leg.view.target,motion=leg.motion
          if(motion.kind!=='direct-flight')throw Error('Expected frozen B1 direct flight')
          viewer.camera.flyTo([target.longitudeDegrees,target.latitudeDegrees,target.heightMeters],{path:'direct',
            durationMs:motion.durationMs,headingDegrees:leg.view.headingDegrees,rangeMeters:leg.view.rangeMeters,tiltDegrees:leg.view.tiltDegrees})
          const deadline=performance.now()+motion.durationMs+1500
          while(performance.now()<deadline){const state=observe();if(state.cameraMotion.mode==='idle'&&state.cameraMotion.progress===1)break;await wait(100)}
          await settle('after-flight',leg.view)
        }
        const metrics=viewer.diagnostics.snapshot(),timing=metrics.frameCoordinator
        Object.assign(row,{submit:timing.submit,frame:timing.frame,interval:timing.continuousInterval,
          atomic:metrics.tasks,resources:metrics.resources,records:terrain.stats()})
        row.accepted=!report.acquisition&&row.phases.every(p=>p.ready&&p.endpoint&&p.scene.terrain.targetMet&&p.scene.imagery.targetMet&&
          (p.name==='initial'||p.stableFromMs<=report.postFlightLimitMs))&&row.coveredOnce&&!row.blankSamples&&
          timing.submit.count>0&&timing.submit.p95Ms<=8&&timing.frame.p95Ms<=8&&timing.frame.p99Ms<=12&&
          timing.frame.over50Ms===0&&timing.continuousInterval.over50Ms===0
      }catch(error){row.error=error.stack||String(error);row.accepted=false}
      finally{if(viewer)await viewer.destroy();canvas.remove()}
    }
    report.status=report.cases.every(c=>c.accepted)?'passed':'failed'
  }catch(error){report.status='failed';report.error=error.stack||String(error)}
  finally{
    try{for(const owner of owners)await owner.destroy();report.cleanup=owners.every(o=>o.diagnostics.snapshot().resources.coreDrained)}
    catch(error){report.status='failed';report.cleanupError=String(error)}
    document.getElementById('report').textContent=JSON.stringify(report);document.documentElement.dataset.terraStatus=report.status
    document.title='terra-lightweight-'+report.status
  }
})()
