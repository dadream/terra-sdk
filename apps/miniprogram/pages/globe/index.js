const scenarios = require('../../utils/lightweight_scenarios')
const {requestWithWx} = require('../../vendor/terra/adapters/miniprogram/wx_request')
const runtimeConfig = require('../../config/runtime')
const { TerraViewer } = require('../../vendor/terra/adapters/miniprogram/terra_viewer')
const imageryProfiles = require('../../vendor/terra/sdk/js/imagery/terra_imagery_profiles')
const { createCloudbaseRequest } = require(
  '../../vendor/terra/adapters/miniprogram/terra_cloudbase_transport')
const { TerraMiniProgramInteractionAdapter } = require(
  '../../vendor/terra/adapters/miniprogram/terra_miniprogram_interaction')

function windowInfo() {
  if (typeof wx.getWindowInfo === 'function') {
    return wx.getWindowInfo()
  }
  return {
    windowWidth: 1,
    windowHeight: 1,
    pixelRatio: 1,
    statusBarHeight: 0
  }
}

function viewport(width, height) {
  const info = windowInfo()
  return {
    width: Math.max(1, Math.round(width || info.windowWidth || 1)),
    height: Math.max(1, Math.round(height || info.windowHeight || 1)),
    devicePixelRatio: info.pixelRatio || 1
  }
}

Page({
  data: {
    status: 'Preparing globe',
    hudOpen: false, scenarioNames: scenarios.names, scenarioIndex: 0,
    statusKind: 'running',
    metrics: '',
    reportReady: false,
    controlsDisabled: true,
    retryVisible: false,
    imageryAttribution: '',
    gestureMode: 'move',
    statusHeight: 88,
    statusPaddingTop: 8
  },

  onLoad() {
    const info = windowInfo()
    const statusBarHeight = Math.max(0, Number(info.statusBarHeight) || 0)
    this.setData({
      statusHeight: 88 + statusBarHeight,
      statusPaddingTop: 8 + statusBarHeight
    })
  },

  onReady() {
    this.unloaded = false
    this.start()
  },

  onHide() {
    if (this.scenario) this.scenario.abort()
    if (this.interaction) this.interaction.cancel()
    if (this.viewer) this.viewer.pause()
  },

  onShow() {
    if (this.viewer) this.viewer.resume()
  },

  onUnload() {
    this.unloaded = true
    this.closeViewer()
  },

  closeViewer() {
    if (this.scenario) this.scenario.abort()
    if (this.offState) { this.offState(); this.offState = null }
    this.startToken = (this.startToken || 0) + 1
    if (this.interaction) {
      this.interaction.destroy()
      this.interaction = null
    }
    this.clearStateTimer()
    if (this.resizeHandler) {
      if (typeof wx.offWindowResize === 'function') wx.offWindowResize(this.resizeHandler)
      this.resizeHandler = null
    }
    if (this.viewer) {
      const viewer = this.viewer
      this.viewer = null
      return viewer.destroy()
    }
  },

  start() {
    const token = (this.startToken || 0) + 1
    this.startToken = token
    wx.createSelectorQuery()
      .select('#globe')
      .fields({ node: true, size: true, rect: true })
      .exec((result) => {
        if (this.unloaded || token !== this.startToken) {
          return
        }
        const selected = result && result[0]
        if (!selected || !selected.node) {
          this.fail(new Error('WebGL canvas node is unavailable'))
          return
        }
        this.canvasRect = {left: selected.left, top: selected.top}
        this.initialize(selected.node, selected.width, selected.height, token)
      })
  },

  async initialize(canvas, width, height, token) {
    if (this.unloaded || token !== this.startToken) {
      return
    }
    try {
      let serviceOrigin =
        wx.getStorageSync('terra.terrainServiceOrigin') ||
        runtimeConfig.terrainServiceOrigin
      let request = null
      if (!serviceOrigin && runtimeConfig.cloudbaseEnvId &&
        runtimeConfig.cloudbaseGlobeTerrainService) {
        serviceOrigin = 'https://cloudbase.invalid'
        request = createCloudbaseRequest({
          envId: runtimeConfig.cloudbaseEnvId,
          serviceName: runtimeConfig.cloudbaseGlobeTerrainService
        })
      }
      if (!serviceOrigin) {
        throw new Error('Terrain service origin is not configured')
      }
      this.terrainOrigin = serviceOrigin
      this.imageryOrigin = wx.getStorageSync('terra.imageryServiceOrigin') || runtimeConfig.imageryServiceOrigin
      this.scenarioReports = {}
      const imagery = imageryProfiles.resolveImageryProfile(
        wx.getStorageSync(imageryProfiles.TIANDITU_PROFILE_STORAGE_KEY) ||
          runtimeConfig.imageryProfile,
        wx.getStorageSync(imageryProfiles.TIANDITU_TOKEN_STORAGE_KEY),
        runtimeConfig.textureId,
        this.imageryOrigin)
      this.canvas = canvas; this.source = imagery
      this.scenarioSize = {x:width/2,y:height/2}
      this.fault = scenarios.faultControl(request || requestWithWx, setTimeout)
      const viewer = await TerraViewer.create({
        mode: 'globe',
        canvas,
        serviceOrigin,
        request: this.fault.request,
        manifestPath: runtimeConfig.terrainManifestPath,
        textureId: runtimeConfig.textureId,
        initialTarget: runtimeConfig.initialTarget,
        imagery,
        viewport: viewport(width, height),
        onDiagnostic: (kind) => {
          if (!this.unloaded && token === this.startToken) {
            this.setData({
              status: `Globe ${kind}`,
              statusKind: 'warning'
            })
          }
        }
      })
      if (this.unloaded || token !== this.startToken) {
        viewer.destroy()
        return
      }
      this.viewer = viewer
      this.setData({status: 'Globe', controlsDisabled: false, imageryAttribution: imagery.attribution})
      this.watchHud()
      this.interaction = new TerraMiniProgramInteractionAdapter(
        viewer.interaction, {
        canvas,
        canvasRect: () => this.canvasRect,
        mode: this.data.gestureMode,
        onEvent: (type) => {
          if (type === 'camerachange' && !this.unloaded) {
            this.latestView = viewer.camera.getView()
          }
        }
        })
      this.installResizeHandler(viewport(width, height))
    } catch (error) {
      if (!this.unloaded && token === this.startToken) {
        this.fail(error)
      }
    }
  },

  installResizeHandler(previous) {
    let serial = 0
    this.resizeHandler = () => {
      if (!this.viewer) return
      const version = ++serial
      wx.createSelectorQuery().select('#globe').boundingClientRect(rect => {
        if (this.unloaded || !this.viewer || version !== serial || !rect?.width || !rect.height) return
        try {
          this.canvasRect = {left: rect.left, top: rect.top}
          this.scenarioSize = {x:rect.width/2, y:rect.height/2}
          const next = viewport(rect.width, rect.height)
          if (next.width === previous.width && next.height === previous.height &&
            next.devicePixelRatio === previous.devicePixelRatio) return
          this.interaction?.cancel()
          this.viewer.resize(next)
          previous = next
        } catch (error) { this.fail(error) }
      }).exec()
    }
    if (typeof wx.onWindowResize === 'function') wx.onWindowResize(this.resizeHandler)
    this.resizeHandler()
  },

  watchHud() {
    if (this.offState) { this.offState(); this.offState = null }
    if (!this.data.hudOpen) this.clearStateTimer()
    if (!this.viewer) return
    const update = () => {
      if (!this.viewer || this.unloaded) return
      const status = this.viewer.getStatus()
      if (status.imageryAttribution !== this.data.imageryAttribution)
        this.setData({imageryAttribution: status.imageryAttribution}, () => this.resizeHandler?.())
      if (this.data.hudOpen) this.updateState(status)
    }
    this.offState = this.viewer.on('statechange', update); update()
  },

  toggleHud() {
    this.setData({hudOpen: !this.data.hudOpen}, () => {
      this.watchHud()
      this.resizeHandler?.()
    })
  },
  selectScenario(event) { this.setData({scenarioIndex: Number(event.detail.value)}) },
  async runScenario() {
    if (this.scenario) {this.scenario.abort();return}
    if (!this.viewer) return
    const controller = this.scenario = scenarios.controller(), canvas = this.canvas, page = this
    const name = scenarios.names[this.data.scenarioIndex]
    delete this.scenarioReports[name]
    const host = {signal:controller.signal, firstSource:this.source, fault:this.fault,
      get restore() { return !page.unloaded && !!page.viewer },
      now: () => wx.getPerformance().now(), frame: cb => canvas.requestAnimationFrame(cb),
      cancelFrame:id=>canvas.cancelAnimationFrame(id), center:()=>this.scenarioSize,
      restoreContext: async () => {
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
        const ext = gl && gl.getExtension('WEBGL_lose_context')
        if (!ext || typeof canvas.addEventListener !== 'function') throw Error('Context restore event is unavailable on this canvas')
        await new Promise((resolve,reject) => {
          let restore
          const done = error => {clearTimeout(deadline);clearTimeout(restore);canvas.removeEventListener('webglcontextlost',lost);
            canvas.removeEventListener('webglcontextrestored',restored);controller.signal.removeEventListener('abort',cancel);error?reject(error):resolve()}
          const restored=()=>done(), cancel=()=>done(Error('Navigation scenario cancelled'))
          const lost=event=>{
            event?.preventDefault?.()
            restore=setTimeout(()=>{try{ext.restoreContext()}catch(error){done(error)}},32)
          }
          const deadline=setTimeout(()=>done(Error('Context restore deadline exceeded')),5000)
          controller.signal.addEventListener('abort',cancel);canvas.addEventListener('webglcontextlost',lost)
          canvas.addEventListener('webglcontextrestored',restored)
          try { ext.loseContext() } catch(error) { done(error) }
        })
      }}
    try {
      if (name === 'S5') {
        const xyz = wx.getStorageSync('terra.xyzTiles')
        const url = wx.getStorageSync('terra.reprojectedTiles')
        const attribution = wx.getStorageSync('terra.scenarioAttribution') || ''
        if (xyz) host.secondSource = imageryProfiles.createXyzImagerySource({id:'mercator',url:xyz,attribution})
        else if (url) host.secondSource = imageryProfiles.createTmsImagerySource({id:'mercator-4326',url,attribution,
          texture:{level_zero_columns:4,level_zero_rows:2,crs:'EPSG:4326'}})
      }
      const report = await scenarios.run(this.viewer,name,host)
      this.scenarioReports[name] = this.lastScenario = report
      if (!this.unloaded) this.setData({status:name+' completed',reportReady:true})
    } catch (error) {
      this.lastScenario = error.report
      if (!this.unloaded) this.setData({status:error.message,reportReady:!!error.report})
    } finally {this.scenario=null}
  },

  async finishDeviceReport() {
    if (!this.viewer || this.scenario) return
    this.setData({controlsDisabled:true, status:'正在结束本次验证'})
    try {
      this.lastScenario = await scenarios.finishCapture(this.viewer, {
        execution: 'direct', webAssembly: typeof WXWebAssembly === 'undefined' ? 'unavailable' : 'WXWebAssembly',
        terrainOrigin: this.terrainOrigin, imageryOrigin: this.imageryOrigin,
        scenarios: this.scenarioReports, destroy: () => this.closeViewer()
      })
      if (!this.unloaded) {
        this.setData({status:'验证已结束，可再次复制记录', reportReady:true})
        this.copyReport()
      }
    } catch (error) {
      if (!this.unloaded) this.fail(error)
    }
  },

  updateState(state) {
    if (this.unloaded) {
      return
    }
    const frame = state.frame || {}
    const draws = state.renderer && state.renderer.draws
    const terrainFailures = state.terrain
      ? state.terrain.failedRequestCount || 0
      : 0
    const textureFailures = state.renderer && state.renderer.textures
      ? state.renderer.textures.failed || 0
      : 0
    const textures = state.renderer && state.renderer.textures
      ? state.renderer.textures : {}
    const resourceFailures = terrainFailures + textureFailures
    const status = state.error
      ? state.error
      : state.contextLost
        ? 'WebGL context paused'
        : resourceFailures
          ? `Globe ${resourceFailures} resource requests failed`
          : `Globe ${frame.loadedRecordCount || 0} records ${draws ? draws.submitted : 0} draws`
    const camera = state.camera || {}
    const longitude = Number.isFinite(camera.longitudeDegrees)
      ? camera.longitudeDegrees.toFixed(2) : '0.00'
    const latitude = Number.isFinite(camera.latitudeDegrees)
      ? camera.latitudeDegrees.toFixed(2) : '0.00'
    const tiltDegrees = Number.isFinite(camera.tiltRadians)
      ? (camera.tiltRadians * 180 / Math.PI).toFixed(0) : '0'
    const yawDegrees = Number.isFinite(camera.yawRadians)
      ? (camera.yawRadians * 180 / Math.PI).toFixed(0) : '0'
    const metrics = [
      `patches ${frame.patchCount || 0} | requests ${frame.requestCount || 0} | draws ${draws ? draws.submitted : 0}`,
      `target ${longitude}, ${latitude} | pitch ${tiltDegrees} | heading ${yawDegrees}`,
      `imagery ${state.imageryId || 'pending'} ${textures.state || 'pending'} | ` +
        `roots ${textures.cachedRoots || 0}/${textures.rootDesired || 0} | ` +
        `tiles ${textures.cachedTarget || 0}/${textures.targetDesired || 0}`
    ].concat(resourceFailures ? [`failed ${resourceFailures}`] : []).join('\n')
    const nextData = {
      status,
      statusKind: state.error ? 'failed' :
        state.contextLost || resourceFailures ? 'warning' : 'ready',
      metrics,
      reportReady: true,
      retryVisible: resourceFailures > 0
    }
    this.latestReport = state
    getApp().globalData.globeReport = state
    this.queueState(nextData)
  },

  queueState(nextData) {
    const previous = this.lastUiData
    const immediate = !previous ||
      previous.status !== nextData.status ||
      previous.statusKind !== nextData.statusKind ||
      previous.retryVisible !== nextData.retryVisible
    const now = Date.now()
    if (immediate || now - (this.lastUiUpdateAt || 0) >= 250) {
      this.clearStateTimer()
      this.applyState(nextData)
      return
    }
    this.pendingUiData = nextData
    if (!this.uiStateTimer) {
      const delay = Math.max(1, 250 - (now - this.lastUiUpdateAt))
      this.uiStateTimer = setTimeout(() => {
        this.uiStateTimer = null
        const pending = this.pendingUiData
        this.pendingUiData = null
        if (pending) {
          this.applyState(pending)
        }
      }, delay)
    }
  },

  applyState(nextData) {
    this.lastUiData = nextData
    this.lastUiUpdateAt = Date.now()
    this.setData(nextData)
  },

  clearStateTimer() {
    if (this.uiStateTimer) {
      clearTimeout(this.uiStateTimer)
      this.uiStateTimer = null
    }
    this.pendingUiData = null
  },

  fail(error) {
    if (this.unloaded) {
      return
    }
    this.clearStateTimer()
    this.setData({
      status: error.message || String(error),
      statusKind: 'failed',
      controlsDisabled: true
    })
  },

  onTouchStart(event) {
    if (this.interaction) {
      this.interaction.begin(event)
    }
  },

  onTouchMove(event) {
    if (this.interaction) {
      this.interaction.update(event)
    }
  },

  onTouchEnd(event) {
    if (this.interaction) {
      this.interaction.end(event)
    }
  },

  onTouchCancel() {
    if (this.interaction) {
      this.interaction.cancel()
    }
  },

  selectMove() {
    this.setData({ gestureMode: 'move' })
    if (this.interaction) this.interaction.setOptions({ mode: 'move' })
  },

  selectLook() {
    this.setData({ gestureMode: 'look' })
    if (this.interaction) this.interaction.setOptions({ mode: 'look' })
  },

  focusBeijing() {
    if (this.viewer) {
      this.viewer.camera.setView({schema: 'terra.view-state.v2', mode: 'globe',
        target: {...runtimeConfig.initialTarget, heightMeters: 0}, rangeMeters: 2870100, headingDegrees: 0, tiltDegrees: 0})
    }
  },

  zoomIn() {
    if (this.viewer) {
      this.viewer.camera.zoomBy(0.82)
    }
  },

  zoomOut() {
    if (this.viewer) {
      this.viewer.camera.zoomBy(1.22)
    }
  },

  tilt45() {
    if (this.viewer) {
      this.viewer.camera.setTilt(45)
    }
  },

  topDown() {
    if (this.viewer) {
      this.viewer.camera.topDown()
    }
  },

  northUp() {
    if (this.viewer) {
      this.viewer.camera.northUp()
    }
  },

  resetCamera() {
    if (this.viewer) {
      this.viewer.camera.reset()
    }
  },

  retryFailed() {
    if (this.viewer) {
      this.viewer.retryFailed()
    }
  },

  copyReport() {
    const report = this.lastScenario || this.latestReport
    if (report) wx.setClipboardData({ data: JSON.stringify(report, null, 2) })
  }
})
