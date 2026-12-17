'use strict'

void (async () => {
  const api = window.TerraWebSdk.viewer, report={schema:'terra.public-viewer.v1',status:'running',cases:[],cleanup:false}
  const owners=[], contexts=[], bindings=[]
  const assert=(condition,message)=>{if(!condition)throw Error(message)}
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  async function until(test,label) {
    const end=performance.now()+30000
    for (;;) {
      const result=test()
      if (result) return result
      if (performance.now()>end) throw Error(typeof label==='function'?label():label)
      await delay(16)
    }
  }
  function contextEvent(canvas,name) {return new Promise(resolve=>canvas.addEventListener(name,resolve,{once:true}))}
  try {
    report.release=await (await fetch('candidate.json')).json()
    const manifest=await (await fetch('manifest.json')).json()
    const texture={id:'roots',kind:'global-geodetic',tile_size:256,maximum_level:0,minimum_level:0,
      matrix_level_offset:0,level_zero_columns:2,level_zero_rows:1,origin:'top-left',bounds:[[-180,-90],[180,90]],
      url_template:location.origin+'/tile.jpg'}
    const initial=api.createTmsImagerySource({id:'roots',url:location.origin+'/tile.jpg',texture})
    for(const type of ['webgl','webgl2']) for(const execution of ['direct','worker','wx-direct']) {
      const canvas=document.createElement('canvas'), profile=execution==='worker'?'desktop':'mini'
      Object.assign(canvas.style,{width:'256px',height:'160px',display:'block'})
      document.body.prepend(canvas)
      const gl=canvas.getContext(type,{depth:true,alpha:false,antialias:false,preserveDrawingBuffer:true})
      assert(gl,type+' unavailable');contexts.push(gl)
      const wxOptions = {}
      if (execution==='wx-direct') {
        const bytes=await (await fetch('terra_batch.wasm')).arrayBuffer()
        canvas.createImage=()=>new Image()
        canvas.requestAnimationFrame=requestAnimationFrame.bind(window)
        canvas.cancelAnimationFrame=cancelAnimationFrame.bind(window)
        wxOptions.webAssembly={Memory:WebAssembly.Memory,instantiate:(name,imports)=>{
          assert(name==='wasm/terra_sdk.wasm','WX package-relative Wasm path')
          return WebAssembly.instantiate(bytes,imports)
        }}
        wxOptions.platform={getPerformance:()=>performance,arrayBufferToBase64:buffer=>{
          let text='';const bytes=new Uint8Array(buffer)
          for(let i=0;i<bytes.length;i+=4096)text+=String.fromCharCode(...bytes.subarray(i,i+4096))
          return btoa(text)
        },request(options){
          const controller=new AbortController()
          fetch(options.url,{signal:controller.signal}).then(async response=>options.success({statusCode:response.status,
            header:Object.fromEntries(response.headers),data:await response.arrayBuffer()})).catch(error=>options.fail({errMsg:error.message})).finally(options.complete)
          return {abort:()=>controller.abort()}
        }}
      }
      const Viewer=execution==='wx-direct'?window.TerraWebSdk.miniViewer.TerraViewer:api.TerraViewer
      const viewer=await Viewer.create({mode:'globe',dataset:manifest,imagery:initial,canvas,gl,profile,...wxOptions,
        serviceOrigin:location.origin,wasmUrl:'terra_batch.wasm',workerUrl:execution==='worker'?'public-worker.js':null,
        viewport:{width:256,height:160,devicePixelRatio:1}, initialTarget:{longitudeDegrees:116.4074,latitudeDegrees:39.9042}})
      owners.push(viewer)
      const settle=async()=>until(()=>{
        const state=viewer.getStatus()
        if(state.error) throw Error(state.error)
        const ready=state.renderer.quality.quiescent && state.scene.coverage.available && state.scene.coverage.current
        return ready && state
      },()=>{
        const p=viewer.runtime.scene.pipeline, tile=p._pw?.peek()
        const queue={workspace:tile && p._spc(tile), input:p.inputBytes(), capacity:p.inputCapacity(),
          terrainActive:p.terrainActive, queued:p._pw?.length, action:p.action()?.kind}
        return 'Public terrain did not settle ('+execution+'/'+type+'): '+JSON.stringify({queue,scene:viewer.getSceneState(),
          status:viewer.getStatus(),diagnostics:viewer.diagnostics.snapshot()})
      })
      await settle()
      const before=viewer.diagnostics.snapshot()
      const sample=await viewer.queryTerrain([-74,40],{maximumLevel:0,sampleSpacingMeters:1})
      assert(sample.available&&sample.status==='limited'&&sample.sampleSpacingMeters>1&&sample.verticalAccuracyMeters===null,'Independent public height contract')
      const cached=await viewer.sampleTerrain([0,0])
      assert(cached.status==='available'&&Number.isFinite(cached.heightMeters),'Public terrain sample missing')
      viewer.pause();assert(viewer.getStatus().paused,'Public pause');viewer.resume()
      viewer.camera.setTilt(15);viewer.camera.zoomBy(.91);await settle()
      const attachment=api.bindInteraction(viewer,canvas);bindings.push(attachment)
      if(type==='webgl' && execution==='direct') {
        let wheel=0,pointer=0,negative=0,positive=0
        const counted=e=>{
          if(!e.isTrusted)return
          if(e.type==='pointerdown'){++pointer;return}
          ++wheel
          if(e.deltaY<0)negative+=e.deltaY
          else positive+=e.deltaY
        }
        for(const name of ['wheel','pointerdown']) canvas.addEventListener(name,counted)
        window.terrainTrusted={ready:true,x:80,y:65,done:false}
        try {await until(()=>window.terrainTrusted.done,'Trusted input driver did not finish')}
        finally {for(const name of ['wheel','pointerdown'])canvas.removeEventListener(name,counted)}
        const delivery=window.terrainTrusted.delivery
        assert(delivery.sent===60 && wheel>0 && pointer>0 && negative===-4000 && positive===2800,
          'Trusted wheel/pointer sequence was incomplete: '+JSON.stringify({delivery,wheel,pointer,negative,positive}))
        await settle()
        report.input={trustedWheel:wheel,trustedPointer:pointer,negativeDelta:negative,positiveDelta:positive,delivery}
      }
      const daylight=new Uint8Array(4)
      viewer.camera.setView({...viewer.camera.getView(),rangeMeters:25000000,tiltDegrees:0});await settle()
      gl.readPixels(5,5,1,1,gl.RGBA,gl.UNSIGNED_BYTE,daylight)
      viewer.environment.setAtmosphere({enabled:true,sunEnabled:true,sunZenithDegrees:115})
      viewer.setPois([{id:'origin',coordinate:[0,0,0]}])
      viewer.imagery.setSource(api.createTmsImagerySource({id:'converted',url:location.origin+'/reprojected/{z}/{x}/{y}.png',
        texture:{...texture,id:'converted',level_zero_columns:4,level_zero_rows:2,crs:'EPSG:4326'}}))
      await settle()
      const ext=gl.getExtension('WEBGL_lose_context');assert(ext,'Missing context loss extension')
      const lost=contextEvent(canvas,'webglcontextlost');ext.loseContext();await lost;await delay(40)
      const restored=contextEvent(canvas,'webglcontextrestored');ext.restoreContext();await restored;await settle()
      const bytes=new Uint8Array(256*160*4);gl.readPixels(0,0,256,160,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
      assert(gl.getError()===gl.NO_ERROR && bytes.some((v,i)=>i%4===1 && v>40),'Missing restored terrain color')
      const stats=viewer.diagnostics.snapshot()
      assert(stats.resources.peakCpuBytes<=stats.resources.maximumCpuBytes && stats.tasks.pendingFrames<=2,'Managed quota or frame leak')
      if(profile==='mini')assert(stats.resources.peakCpuBytes+stats.resources.peakGpuBytes+viewer.getStatus().budget.framebufferReservedBytes<=96*1048576,'Mini managed ceiling')
      report.cases.push({type,execution,platform:execution==='wx-direct'?'simulated wx host with real Wasm/WebGL':'browser',profile,rootRequests:before.navigation.requests,query:sample,rendered:viewer.getSceneState(),
        managedCpu:stats.resources.peakCpuBytes,managedGpu:stats.resources.peakGpuBytes,
        timing:stats.frameCoordinator,inputMetric:'inputToSubmit',atomicMaxMs:stats.tasks.maximumAtomicMs})
      attachment.destroy();await viewer.destroy();canvas.remove()
      assert(viewer.diagnostics.snapshot().resources.cpuBytes===0&&viewer.diagnostics.snapshot().resources.gpuBytes===0,'Public destroy left managed resources')
    }
    const canvas=document.createElement('canvas');document.body.appendChild(canvas)
    const gl=canvas.getContext('webgl2',{antialias:false,depth:true,alpha:false,preserveDrawingBuffer:true})
    assert(gl,'Planar WebGL2 unavailable');contexts.push(gl)
    const bounds=[[0,0],[1025,1025]]
    const descriptor={...texture,id:'ps-1k',kind:'planar-tms',level_zero_columns:1,level_zero_rows:1,bounds,
      url_template:location.origin+'/tile.jpg?z={z}&x={x}&y={y}'}
    const dataset={...manifest,dataset_id:'ps-1k',height_scale:9.76563e-5,levels:{minimum:0,maximum:1},
      transform:{kind:'planar',radius:0,bounds},textures:[descriptor],
      endpoints:{root:'/planar_root_record.bin?i={i}&j={j}&k={k}',detail:'/planar_root_detail_record.bin?i={i}&j={j}&k={k}'}}
    const planar=await api.TerraViewer.create({mode:'planar',dataset,canvas,gl,viewport:{width:256,height:160},planarLevel:1,
      serviceOrigin:location.origin,wasmUrl:'terra_batch.wasm',textureId:'ps-1k',profile:'desktop'})
    owners.push(planar)
    const plane=await until(()=>{const status=planar.getStatus()
      if(status.error)throw Error(status.error)
      return status.renderer.quality.quiescent&&status.scene.coverage.current&&status
    },()=> 'Planar scene failed to settle: '+JSON.stringify(planar.getStatus()))
    assert(plane.renderer.draws.submitted>=2,'Planar cut omitted a fragment')
    report.planar={draws:plane.renderer.draws.submitted,coverage:plane.scene.coverage}
    await planar.destroy();canvas.remove()
    report.status='passed'
  } catch(error){report.status='failed';report.error=error.stack||String(error)}
  finally {
    try {
      for(const binding of bindings) binding.destroy()
      for(const viewer of owners)await viewer.destroy()
      for(const gl of contexts){const ext=gl.getExtension('WEBGL_lose_context');if(ext&&!gl.isContextLost())ext.loseContext()}
      report.cleanup=owners.every(owner=>owner.diagnostics.snapshot().resources.coreDrained)
    }catch(error){report.status='failed';report.cleanupError=String(error)}
    document.getElementById('report').textContent=JSON.stringify(report);document.documentElement.dataset.terraStatus=report.status
    document.title='terra-lightweight-'+report.status
  }
})()
