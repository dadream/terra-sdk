'use strict'

// Browser input floor: submit a visible color change immediately inside the
// trusted wheel listener. No SDK, camera selection, fetches or rAF wait.
window.bench={ready:false}
void (async()=>{
  const config=await (await fetch('/config')).json(),canvas=document.querySelector('canvas')
  canvas.width=config.trace.viewport.width;canvas.height=config.trace.viewport.height
  const gl=canvas.getContext('webgl2'),inputs=[]
  const ext=gl.getExtension('WEBGL_debug_renderer_info')
  let phase
  const wheel=e=>{
    const arrival=performance.now()
    e.preventDefault()
    gl.clearColor((inputs.length%17)/16,.2,.4,1);gl.clear(gl.COLOR_BUFFER_BIT);gl.flush()
    inputs.push({phase,deltaY:e.deltaY,deltaMode:e.deltaMode,x:e.clientX,y:e.clientY,time:e.timeStamp,arrival,submitted:performance.now(),trusted:e.isTrusted})
  }
  canvas.addEventListener('wheel',wheel,{passive:false})
  window.bench={ready:true,config,initial(){},begin(n){phase=n},wheelEnd(){},reset(){},
    close(){
      canvas.removeEventListener('wheel',wheel)
      const renderer=gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)
      gl.getExtension('WEBGL_lose_context').loseContext()
      return {control:'direct WebGL clear from a wheel listener',renderer,inputs,
        cleanup:{cpu:0,gpu:0,requests:0,core:true}}
    }}
})().catch(e=>{window.bench.error=String(e)})
