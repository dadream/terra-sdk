'use strict'

const assert = require('node:assert/strict')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// Exercise actual native selection and clipboard in the isolated local
// fixture browser. Camera changes are real SDK calls, not fabricated HUD data.
module.exports = async function ({evaluate, call}) {
  const v = 'window.__terraProductDemo.viewer'
  const text = id => evaluate('document.getElementById(' + JSON.stringify(id) + ').textContent')
  const clickPoint = async (x, y) => {
    await call('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1})
    await call('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1})
  }
  const click = async id => {
    const p = await evaluate(`(()=>{const b=document.getElementById(${JSON.stringify(id)}).getBoundingClientRect();
      return{x:b.x+b.width/2,y:b.y+b.height/2}})()`)
    await clickPoint(p.x,p.y)
  }
  const until = async (label, expression, timeout=4000) => {
    const end=Date.now()+timeout
    let result
    do { result=await evaluate(expression); if(result)return result; await sleep(50) } while(Date.now()<end)
    throw Error(label+' timed out')
  }
  const selection = () => evaluate('getSelection().toString()')
  const copyShortcut = async () => {
    await call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Control',code:'ControlLeft',modifiers:2,windowsVirtualKeyCode:17})
    await call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'c',code:'KeyC',modifiers:2,windowsVirtualKeyCode:67})
    await call('Input.dispatchKeyEvent',{type:'keyUp',key:'c',code:'KeyC',modifiers:2,windowsVirtualKeyCode:67})
    await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Control',code:'ControlLeft',modifiers:0,windowsVirtualKeyCode:17})
  }
  const clipboard = () => evaluate('window.__copyContract.clipboard.readText()')
  const mapClick = async () => {
    const p=await evaluate(`(()=>{const b=document.querySelector('canvas').getBoundingClientRect();
      return{x:b.x+b.width*.4,y:b.y+b.height*.52}})()`)
    // The right-hand HUD and left-hand workspace must not cover this point.
    const free=await evaluate(`document.elementFromPoint(${p.x},${p.y})===document.querySelector('canvas')`)
    if(!free) {
      const alternate=await evaluate(`(()=>{const c=document.querySelector('canvas'),b=c.getBoundingClientRect()
        for(const y of [.46,.58,.68,.78,.86,.90,.92,.16,.31])for(const x of [.36,.42,.48,.54,.65,.02,.98]){
          const px=b.x+b.width*x,py=b.y+b.height*y
          if(document.elementFromPoint(px,py)===c)return{x:px,y:py}
        }return null})()`)
      assert(alternate,'No free canvas point for native selection release')
      await clickPoint(alternate.x,alternate.y)
    }else await clickPoint(p.x,p.y)
  }
  async function dragSelection(id, hold) {
    const p=await evaluate(`(()=>{const e=document.getElementById(${JSON.stringify(id)}),n=e.firstChild
      if(!n||n.nodeType!==Node.TEXT_NODE)throw Error('Expected a text node')
      e.scrollIntoView({block:'nearest'})
      const line=n.data.split('\\n')[0],end=Math.min(line.length-1,22)
      const bounds=i=>{const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+1);return r.getBoundingClientRect()}
      const a=bounds(0),b=bounds(end)
      e.addEventListener('pointerdown',()=>{window.__copyContract.node=e.firstChild;window.__copyContract.visible=e.textContent},
        {capture:true,once:true})
      return {x:a.left+1,y:a.top+a.height/2,endX:b.right-1,endY:b.top+b.height/2}
    })()`)
    assert(await evaluate(`document.getElementById(${JSON.stringify(id)}).contains(document.elementFromPoint(${p.x},${p.y}))`),'Readout is not directly selectable')
    await call('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',buttons:1,clickCount:1})
    try {
      await hold()
      assert(await evaluate(`document.getElementById(${JSON.stringify(id)}).firstChild===window.__copyContract.node`),
        'Periodic update replaced the selection anchor before the drag')
      await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.endX,y:p.endY,button:'left',buttons:1})
    }finally{
      await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.endX,y:p.endY,button:'left',buttons:0,clickCount:1})
    }
    const selected=await until('native selection','getSelection().toString()')
    assert(selected.length>=3,'Native mouse selection was empty')
    return selected
  }
  const original=await evaluate(v+'.camera.getView()')
  const origin=await evaluate('location.origin')
  await call('Browser.grantPermissions',{origin,permissions:['clipboardReadWrite','clipboardSanitizedWrite']})
  await evaluate(`(()=>{const viewer=${v},snapshot=viewer.diagnostics.snapshot.bind(viewer.diagnostics)
    window.__copyContract={clipboard:navigator.clipboard,snapshot,reads:0,exec:document.execCommand}
    viewer.diagnostics.snapshot=()=>{window.__copyContract.reads++;return snapshot()}
    return true})()`)
  const report={}
  try {
    assert(await evaluate("document.getElementById('debug-panel').hidden"))
    await click('debug-toggle')
    await until('diagnostic text',"document.getElementById('debug-text').textContent.includes('CPU') && document.getElementById('debug-text').textContent.includes('GPU')")
    const panel=await text('debug-text')
    assert(panel.includes('HTTP 200/404') && panel.includes('LRU') && !/NaN|undefined/.test(panel),
      'Missing or invalid streaming diagnostics')
    const before=await evaluate(v+'.camera.getView()')
    const reads=await evaluate('window.__copyContract.reads')
    const selected=await dragSelection('debug-text',async()=>{
      await sleep(600)
      assert(await evaluate('window.__copyContract.reads')>=reads+2,'The periodic diagnostic ticks were not exercised')
      assert.deepStrictEqual(await evaluate(v+'.camera.getView()'),before,'HUD pointerdown moved the map')
    })
    const initial=await evaluate('window.__copyContract.visible')
    report.hud=initial
    await evaluate(v+'.camera.zoomBy(.9)')
    await sleep(750)
    assert.strictEqual(await selection(),selected,'Refreshing diagnostics cleared native selection')
    assert.strictEqual(await text('debug-text'),initial,'Selected snapshot changed during actual camera update')
    await evaluate("window.__copyContract.clipboard.writeText('terra-selected-copy-sentinel').then(()=>true)")
    await copyShortcut()
    assert.strictEqual(await clipboard(),selected,'Native Ctrl+C did not copy the selected substring')
    report.nativeSelection=selected.length
    await mapClick()
    await until('selection release',"getSelection().isCollapsed")
    await until('latest diagnostic after release',`document.getElementById('debug-text').textContent!==${JSON.stringify(initial)}`)

    await click('debug-pause')
    await until('manual pause',"document.getElementById('debug-pause').getAttribute('aria-pressed')==='true'")
    const frozen=await text('debug-text'),pauseReads=await evaluate('window.__copyContract.reads')
    await evaluate(v+'.camera.zoomBy(.9)')
    await sleep(650)
    assert.strictEqual(await text('debug-text'),frozen,'Manual pause lost its displayed snapshot')
    assert.strictEqual(await evaluate('window.__copyContract.reads'),pauseReads,'Paused HUD retained the diagnostic poll')
    await click('debug-copy')
    await until('copy receipt',"document.getElementById('debug-copy-status').textContent===TerraSiteI18n.t('demo.debug.copied')")
    assert.strictEqual(await clipboard(),frozen,'Clipboard API copied a different snapshot')
    report.fullSnapshotBytes=Buffer.byteLength(frozen)

    // Exercise HTTP/unavailable clipboard fallback, using the real browser
    // copy command rather than pretending a successful clipboard write.
    await evaluate("window.__copyContract.clipboard.writeText('terra-http-copy-sentinel').then(()=>true)")
    await evaluate("Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true});true")
    await click('debug-copy')
    await until('legacy copy receipt',"!document.getElementById('debug-copy').disabled && document.getElementById('debug-copy-status').textContent===TerraSiteI18n.t('demo.debug.copied')")
    assert.strictEqual(await clipboard(),frozen,'HTTP fallback did not copy the visible snapshot')
    report.httpFallback=true

    await evaluate("window.__copyContract.clipboard.writeText('terra-manual-copy-sentinel').then(()=>true)")
    await evaluate("document.execCommand=()=>false;true")
    await click('debug-copy')
    await until('manual copy receipt',"document.getElementById('debug-copy-status').textContent===TerraSiteI18n.t('demo.debug.copyManual')")
    assert.strictEqual(await selection(),frozen,'Denied copy did not leave the complete text selected')
    await copyShortcut()
    assert.strictEqual(await clipboard(),frozen,'Manual fallback selection could not be copied')
    report.deniedFallback=true
    await evaluate("delete navigator.clipboard;document.execCommand=window.__copyContract.exec;true")

    await click('debug-pause')
    await mapClick()
    await until('resumed diagnostics',`document.getElementById('debug-pause').getAttribute('aria-pressed')==='false' &&
      document.getElementById('debug-text').textContent!==${JSON.stringify(frozen)}`)
    // A denied permission prompt from a closed panel must not select or copy
    // the replacement snapshot, even when diagnostics were immediately reopened.
    assert(await evaluate(`(async()=>{
      const toggle=document.getElementById('debug-toggle'),copy=document.getElementById('debug-copy')
      let deny
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
        writeText(){return new Promise((_,reject)=>{deny=reject})}
      }})
      copy.click()
      toggle.click()
      toggle.click()
      deny(Error('permission denied'))
      await Promise.resolve()
      await Promise.resolve()
      delete navigator.clipboard
      return !copy.disabled && getSelection().isCollapsed && !document.getElementById('debug-copy-status').textContent
    })()`), 'A late clipboard rejection changed the reopened HUD')
    await click('debug-toggle')
    await until('closed HUD',"document.getElementById('debug-panel').hidden")
    const closedReads=await evaluate('window.__copyContract.reads')
    const footer=await dragSelection('center-position',()=>sleep(350))
    const center=await evaluate('window.__copyContract.visible')
    await evaluate(v+'.camera.panBy({xPixels:35,yPixels:11})')
    await sleep(650)
    assert.strictEqual(await selection(),footer,'Map status refresh destroyed coordinate selection')
    assert.strictEqual(await text('center-position'),center,'Selected center readout changed')
    await evaluate("window.__copyContract.clipboard.writeText('terra-coordinate-copy-sentinel').then(()=>true)")
    await copyShortcut()
    assert.strictEqual(await clipboard(),footer,'Native coordinate copy failed')
    await mapClick()
    await until('latest center after release',`document.getElementById('center-position').textContent!==${JSON.stringify(center)}`)
    assert.strictEqual(await evaluate('window.__copyContract.reads'),closedReads,'Closed HUD resumed its timer')
    report.coordinateCopy=true
    return report
  } finally {
    // Restore the isolated browser's capability overrides and original
    // camera so the existing motion/flight checks retain their baseline.
    await evaluate(`(()=>{const witness=window.__copyContract
      delete navigator.clipboard;document.execCommand=witness.exec
      getSelection().removeAllRanges()
      if(!document.getElementById('debug-panel').hidden)document.getElementById('debug-toggle').click()
      ${v}.diagnostics.snapshot=witness.snapshot
      ${v}.camera.setView(${JSON.stringify(original)})
      delete window.__copyContract;return true})()`)
    await call('Browser.resetPermissions',{})
  }
}
