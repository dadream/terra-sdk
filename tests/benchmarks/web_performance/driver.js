'use strict'
const fs=require('fs'),path=require('path')
const {execFile}=require('child_process')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
module.exports=async({call,evaluate,deadline,browserPid,profile})=>{
  const out=process.env.TERRA_PERFORMANCE_OUTPUT
  let ready=false,report={},failure
  const dispatch=[],masks={}
  async function invoke(expression, expires = deadline) {
    await evaluate(`window.benchCall={done:false};Promise.resolve().then(()=>${expression}).then(
      ()=>window.benchCall.done=true,e=>{window.benchCall.error=String(e);window.benchCall.done=true});true`)
    while(Date.now()<expires) {
      const result=await evaluate('window.benchCall')
      if(result.error) throw Error(result.error)
      if(result.done) return
      await sleep(75)
    }
    throw Error('Timed out waiting for '+expression)
  }
  try {
    while(Date.now()<deadline) {
      const state=await evaluate('({ready:window.bench?.ready,error:window.bench?.error})')
      if(state.error) throw Error(state.error)
      if(state.ready) {ready=true;break}
      await sleep(40)
    }
    if(!ready) throw Error('Viewer startup timed out')
    const config=await evaluate('window.bench.config')
    await invoke('window.bench.initial()')
    const motions=config.replayMotions || config.trace.motions || [config.trace.motion]
    for(const pass of (config.cache==='warm'?['warmup','measure']:['measure'])) {
      if(pass==='measure' && config.cache==='warm') await invoke('window.bench.reset()')
      for(const [index,motion] of motions.entries()) {
        const name=pass+'-'+(motion.name || 'reverse-'+index)
        await evaluate('window.bench.begin('+JSON.stringify(name)+')')
        if(config.native_wheel) {
          const screenPoint=await evaluate(`(()=>{
            const rect=document.querySelector('canvas').getBoundingClientRect()
            const border=(outerWidth-innerWidth)/2
            return [Math.round(screenX+border+rect.left+rect.width/2),
              Math.round(screenY+outerHeight-innerHeight-border+rect.top+rect.height/2)]
          })()`)
          const timing = {}
          if (config.wheelPhaseMs !== undefined) {
            timing.offsetMs = config.wheelPhaseMs
            timing.frameUnixMs = await evaluate('new Promise(resolve => requestAnimationFrame(t => resolve(performance.timeOrigin + t)))')
          }
          const script=fs.readFileSync(path.join(__dirname,'native_wheel.py'))
          const result=await new Promise((resolve,reject)=>{
            const child=execFile('docker',['exec','-i','terra-sdk-chromium-hardware155-'+browserPid,
              'python3','-',profile,JSON.stringify({...motion,screenPoint,...timing})],{timeout:10000},
              (error,stdout)=>error?reject(error):resolve(JSON.parse(stdout)))
            child.stdin.end(script)
          })
          dispatch.push({name,...result,screenPoint,deltaY:motion.bursts.reduce((n,[count,delta])=>n+count*delta,0)})
          if(config.group!=='C') {
            const count=motion.bursts.reduce((n,[length])=>n+length,0)
            const end=Date.now()+2500
            let received=0
            do {
              received=await evaluate('window.bench.report.inputs.filter(i=>i.phase==='+JSON.stringify(name)+').reduce((n,i)=>n+Math.abs(i.delta),0)')
              if (received===count*120) break
              await sleep(12)
            } while(Date.now()<end)
            if (received!==count*120) throw Error('Physical wheel displacement differs from the trace')
            await invoke('window.bench.wheelEnd('+JSON.stringify(name)+')')
          }
        } else if(motion.kind==='wheel') {
          const deltas=motion.bursts.flatMap(([count,delta])=>Array(count).fill(delta))
          const rect=await evaluate("document.querySelector('canvas').getBoundingClientRect().toJSON()")
          const [cx,cy]=config.trace.wheelAnchor
          const x=rect.left+cx,y=rect.top+cy
          if (!Number.isInteger(x) || !Number.isInteger(y)) throw Error('Wheel anchor must fall on integral client coordinates')
          const start=Date.now(),pending=[]
          for(const [i,deltaY] of deltas.entries()) {
            await sleep(Math.max(0,start+i*1000/motion.hz-Date.now()))
            const sent=Date.now(),event={name,planned:start+i*1000/motion.hz,sent,deltaY}
            dispatch.push(event)
            pending.push(call('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX:0,deltaY,timestamp:sent/1000})
              .then(()=>{event.acknowledged=Date.now()}))
          }
          await Promise.all(pending)
          await invoke('window.bench.wheelEnd('+JSON.stringify(name)+')')
        } else await invoke('window.bench.motion('+JSON.stringify({...motion,name})+','+index+')')
        if (config.group!=='C') {
          const end=await evaluate('window.bench.report.phases.at(-1)')
          fs.writeFileSync(path.join(out,name+'-phase.json'),JSON.stringify(end))
        }
        const png=await call('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:1280,height:757,scale:1}})
        fs.writeFileSync(path.join(out,name+'.png'),Buffer.from(png.data,'base64'))
        if(config.group!=='C'){
          const mask=await evaluate('window.bench.mask()')
          if(mask){fs.writeFileSync(path.join(out,name+'-mask.png'),Buffer.from(mask.png.split(',')[1],'base64'))
            delete mask.png;masks[name]=mask}
        }
      }
    }
    if(config.recordGeometry) await invoke('window.bench.saveGeometry()')
  }catch(e){failure=String(e)}
  finally {
    if (ready) {
      try {
        await invoke('Promise.resolve(window.bench.close()).then(r=>{window.benchClose=r})', Date.now()+18000)
      } catch (e) { failure=(failure||'')+' teardown '+e }
      try {report=await evaluate('window.benchClose || window.bench.report || {}')} catch(e){failure=(failure||'')+' report '+e}
    }
    report.dispatch=dispatch;report.masks=masks
    if (!failure && report.control) {
      const phases=new Set(report.inputs.filter(i=>i.trusted).map(i=>i.phase))
      if (dispatch.some(i=>!phases.has(i.name))) failure='No trusted wheel in a calibration leg'
    }
    const r=report.cleanup
    report.completed=!failure && r?.cpu===0 && r.gpu===0 && !r.requests && r.core===true
    if(failure)report.error=failure
    fs.writeFileSync(path.join(out,'measurements.json'),JSON.stringify(report))
    await evaluate('document.documentElement.dataset.terraEvidenceStatus='+JSON.stringify(report.completed?'passed':'failed'))
  }
}
