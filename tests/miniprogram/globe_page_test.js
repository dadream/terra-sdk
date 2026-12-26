const assert = require('assert')
const fs = require('fs')
const path = require('path')

let pageDefinition = null
let copiedReport = null
const app = { globalData: {} }

global.Page = (definition) => {
  pageDefinition = definition
}
global.getApp = () => app
global.wx = {
  getWindowInfo() {
    return { windowWidth: 390, windowHeight: 844, pixelRatio: 3, statusBarHeight: 44 }
  },
  setClipboardData(options) {
    copiedReport = options.data
  }
}

const appDir = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, '../../apps/miniprogram')
require(path.join(appDir, 'pages/globe/index'))

function createPage() {
  const page = Object.assign({}, pageDefinition)
  page.data = Object.assign({}, pageDefinition.data)
  page.setDataCalls = 0
  page.setData = (values, callback) => {
    page.setDataCalls += 1
    Object.assign(page.data, values)
    if (callback) callback()
  }
  return page
}

function state() {
  return {
    schema: 'terra.miniprogram.globe-runtime.v1',
    frame: {
      patchCount: 2,
      requestCount: 1,
      loadedRecordCount: 1
    },
    terrain: { failedRequestCount: 0 },
    renderer: {
      draws: { submitted: 1, queued: 0 },
      textures: {
        failed: 0,
        state: 'settled',
        cachedRoots: 2,
        rootDesired: 2,
        cachedTarget: 8,
        targetDesired: 8
      }
    },
    budget: { devicePixelRatio: 1.5 },
    camera: {
      longitudeDegrees: 116.4074,
      latitudeDegrees: 39.9042,
      tiltRadians: -Math.PI / 4,
      yawRadians: Math.PI / 6
    },
    imageryId: 'tianditu-img-c',
    contextLost: false,
    error: ''
  }
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

function verifySeparatedControlsMarkup() {
  const markup = fs.readFileSync(path.join(appDir, 'pages/globe/index.wxml'), 'utf8')
  const canvasStart = markup.indexOf('<canvas ')
  const status = markup.indexOf('<view class="globe__status ')
  const toolbar = markup.indexOf('<view class="globe__toolbar">')
  const attribution = markup.indexOf('class="globe__attribution"')
  const canvasEnd = markup.indexOf('</canvas>')
  assert(status >= 0 && status < canvasStart && canvasEnd > canvasStart)
  assert(toolbar > canvasEnd && attribution > canvasEnd)
  assert(!markup.includes('<cover-view'))
  ;['selectMove', 'selectLook', 'focusBeijing', 'topDown', 'zoomOut',
    'zoomIn', 'tilt45', 'northUp', 'resetCamera', 'copyReport', 'finishDeviceReport']
    .forEach((handler) => {
      assert(markup.includes(`bindtap="${handler}"`))
    })
}

async function verifyMobilePage() {
  const page = createPage()
  const current = {...state(), profile:'mini', imageryAttribution:'First'}
  const rects = [], resize = [], events = []
  let listener, windowHandler, stopped = 0
  const resources = {peakCpuBytes:10, peakGpuBytes:20, peakPhysicalInFlight:2}
  wx.createSelectorQuery = () => ({
    select() {return this},
    boundingClientRect(cb) {rects.push(cb); return this},
    exec() {}
  })
  wx.onWindowResize = handler => {windowHandler = handler}
  wx.offWindowResize = handler => {assert.strictEqual(windowHandler, handler); windowHandler = null}
  page.viewer = {
    getStatus: () => current,
    on(name, cb) {
      assert.strictEqual(name, 'statechange')
      listener = cb
      return () => {listener = null}
    },
    resize(size) {resize.push(size)},
    pause() {events.push('pause')},
    resume() {events.push('resume')},
    diagnostics:{snapshot: () => ({resources, frameCoordinator:{frame:{count:3, p95Ms:1, maximumMs:2}}})},
    async destroy() {
      ++stopped
      await Promise.resolve()
      Object.assign(resources,{coreDrained:true,cpuBytes:0,gpuBytes:0,physicalDecodes:0,physicalInFlight:0,sources:0})
    }
  }
  page.interaction = {cancel() {events.push('cancel')}, destroy() {events.push('destroy')}}
  page.installResizeHandler({width:390, height:500, devicePixelRatio:3})
  page.watchHud()
  assert.strictEqual(page.data.hudOpen, false)
  assert.strictEqual(page.data.imageryAttribution, 'First')
  current.imageryAttribution = 'Second'
  listener()
  assert.strictEqual(page.data.imageryAttribution, 'Second')
  assert.strictEqual(rects.length, 3)
  // The oldest resize reply arrives last. Coordinates must still refer to the visible canvas.
  rects.pop()({width:390,height:470,left:0,top:120})
  for (const cb of rects.splice(0)) cb({width:390,height:500,left:0,top:200})
  assert.deepStrictEqual(page.canvasRect, {left:0,top:120})
  assert.deepStrictEqual(page.scenarioSize, {x:195,y:235})
  assert.deepStrictEqual(resize, [{width:390,height:470,devicePixelRatio:3}])
  windowHandler()
  rects.pop()({width:390,height:470,left:0,top:121})
  assert.strictEqual(resize.length, 1)
  page.toggleHud()
  rects.pop()({width:390,height:430,left:0,top:121})
  assert.strictEqual(resize.length, 2)
  page.onHide()
  page.onShow()
  assert.deepStrictEqual(events.slice(-3), ['cancel','pause','resume'])
  page.terrainOrigin = 'https://terrain.example'
  page.imageryOrigin = 'https://tiles.example'
  await page.finishDeviceReport()
  const capture = JSON.parse(copiedReport)
  assert.strictEqual(capture.schema, 'terra.lightweight-capture.v1')
  assert.strictEqual(capture.cleanup.coreDrained, true)
  assert.strictEqual(capture.session.profile, 'mini')
  assert.strictEqual(page.data.controlsDisabled, true)
  assert.strictEqual(listener, null)
  assert.strictEqual(windowHandler, null)
  page.onUnload()
  assert.strictEqual(stopped, 1)
  assert.strictEqual(events.at(-1), 'destroy')
}

async function main() {
  assert(pageDefinition)
  verifySeparatedControlsMarkup()
  const page = createPage()
  page.onLoad()
  assert.strictEqual(page.data.statusHeight, 132)
  page.setDataCalls = 0
  assert.strictEqual(page.data.statusPaddingTop, 52)
  const initial = state()
  page.updateState(initial)
  assert.strictEqual(page.setDataCalls, 1)
  assert.strictEqual(page.data.status, 'Globe 1 records 1 draws')
  assert.strictEqual(page.data.statusKind, 'ready')
  assert.strictEqual(page.data.reportReady, true)
  assert.strictEqual(app.globalData.globeReport, initial)

  const progress = state()
  progress.frame.patchCount = 3
  page.updateState(progress)
  assert.strictEqual(page.setDataCalls, 1)
  await wait(270)
  assert.strictEqual(page.setDataCalls, 2)
  assert.strictEqual(page.data.metrics.indexOf('patches 3') >= 0, true)
  assert.strictEqual(page.data.metrics.indexOf(
    'imagery tianditu-img-c settled') >= 0, true)
  assert.strictEqual(page.data.metrics.indexOf('roots 2/2') >= 0, true)
  assert.strictEqual(page.data.metrics.indexOf('tiles 8/8') >= 0, true)
  assert.strictEqual(page.data.metrics.indexOf(
    'target 116.41, 39.90') >= 0, true)
  assert.strictEqual(page.data.metrics.indexOf('pitch -45') >= 0, true)

  const failed = state()
  failed.terrain.failedRequestCount = 1
  page.updateState(failed)
  assert.strictEqual(page.data.retryVisible, true)
  assert.strictEqual(page.data.statusKind, 'warning')
  assert.strictEqual(page.data.status, 'Globe 1 resource requests failed')

  page.copyReport()
  assert.strictEqual(JSON.parse(copiedReport).schema,
    'terra.miniprogram.globe-runtime.v1')

  page.updateState(progress)
  page.fail(new Error('fatal'))
  const callsAfterFailure = page.setDataCalls
  await wait(270)
  assert.strictEqual(page.setDataCalls, callsAfterFailure)
  assert.strictEqual(page.data.status, 'fatal')

  const forwarded = []
  const commands = []
  let destroyed = false
  let interactionDestroyed = false
  page.unloaded = false
  page.viewer = {
    camera: {
      zoomBy(scale) { commands.push(['zoom', scale]) },
      setTilt(angle) { assert.strictEqual(angle,45);commands.push(['tilt45']) },
      setView(view) {
        assert.deepStrictEqual(view.target,{longitudeDegrees:116.4074,latitudeDegrees:39.9042,heightMeters:0})
        assert.strictEqual(view.rangeMeters,2870100); commands.push(['focus'])
      },
      topDown() {commands.push(['top'])}, northUp() {commands.push(['north'])}, reset() {commands.push(['reset'])}
    },
    retryFailed() {commands.push(['retry'])}, destroy() {destroyed=true}
  }
  page.interaction = {
    begin(event) { forwarded.push(['begin', event]) },
    update(event) { forwarded.push(['update', event]) },
    end(event) { forwarded.push(['end', event]) },
    cancel() { forwarded.push(['cancel']) },
    setOptions(options) { forwarded.push(['options', options]) },
    destroy() { interactionDestroyed = true }
  }
  page.zoomIn()
  page.zoomOut()
  page.tilt45()
  page.focusBeijing()
  page.topDown()
  page.northUp()
  page.resetCamera()
  page.retryFailed()
  assert.deepStrictEqual(commands, [
    ['zoom', 0.82], ['zoom', 1.22], ['tilt45'], ['focus'], ['top'],
    ['north'], ['reset'], ['retry']
  ])
  const startEvent = { touches: [{ identifier: 1, clientX: 10, clientY: 10 }] }
  const moveEvent = { touches: [{ identifier: 1, clientX: 30, clientY: 5 }] }
  page.onTouchStart(startEvent)
  page.onTouchMove(moveEvent)
  page.onTouchEnd({ touches: [] })
  page.onTouchCancel()
  assert.strictEqual(forwarded[0][0], 'begin')
  assert.strictEqual(forwarded[1][0], 'update')
  assert.strictEqual(forwarded[2][0], 'end')
  assert.strictEqual(forwarded[3][0], 'cancel')

  page.selectLook()
  assert.strictEqual(page.data.gestureMode, 'look')
  assert.deepStrictEqual(forwarded[4], ['options', { mode: 'look' }])

  const callsBeforeUnload = page.setDataCalls
  page.onUnload()
  assert.strictEqual(page.viewer, null)
  assert.strictEqual(destroyed, true)
  assert.strictEqual(interactionDestroyed, true)
  page.updateState(state())
  assert.strictEqual(page.setDataCalls, callsBeforeUnload)
  await verifyMobilePage()
  console.log('Mini Program globe page tests passed.')
}

main().catch((error) => {
  console.error(error.stack || error.message || String(error))
  process.exitCode = 1
})
