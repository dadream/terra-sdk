const runtimeConfig = require('../../config/runtime')
const imageryProfiles = require('../../vendor/terra/sdk/js/imagery/terra_imagery_profiles')
const { TerraViewer } = require('../../vendor/terra/adapters/miniprogram/terra_viewer')
const { createCloudbaseRequest } = require(
  '../../vendor/terra/adapters/miniprogram/terra_cloudbase_transport')
const { TerraMiniProgramInteractionAdapter } = require(
  '../../vendor/terra/adapters/miniprogram/terra_miniprogram_interaction')

function viewport(width, height) {
  const info = typeof wx.getWindowInfo === 'function'
    ? wx.getWindowInfo()
    : wx.getSystemInfoSync()
  return {
    width: Math.max(1, Math.round(width || info.windowWidth || 1)),
    height: Math.max(1, Math.round(height || info.windowHeight || 1)),
    devicePixelRatio: info.pixelRatio || 1
  }
}

Page({
  data: {
    status: 'Preparing PS 1k terrain',
    statusKind: 'running',
    metrics: '',
    controlsDisabled: true,
    reportReady: false,
    retryVisible: false,
    renderMode: 'texture'
  },

  onReady() {
    this.unloaded = false
    this.start()
  },

  onHide() {
    if (this.interaction) this.interaction.cancel()
    if (this.viewer) this.viewer.pause()
  },

  onShow() {
    if (this.viewer) this.viewer.resume()
  },

  onUnload() {
    this.unloaded = true
    this.startToken = (this.startToken || 0) + 1
    if (this.interaction) {
      this.interaction.destroy()
      this.interaction = null
    }
    if (this.resizeHandler && typeof wx.offWindowResize === 'function') {
      wx.offWindowResize(this.resizeHandler)
    }
    if (this.viewer) {
      this.viewer.destroy()
      this.viewer = null
    }
  },

  start() {
    const token = (this.startToken || 0) + 1
    this.startToken = token
    wx.createSelectorQuery()
      .select('#planar')
      .fields({ node: true, size: true })
      .exec((result) => {
        const selected = result && result[0]
        if (this.unloaded || token !== this.startToken) {
          return
        }
        if (!selected || !selected.node) {
          this.fail(new Error('WebGL canvas node is unavailable'))
          return
        }
        this.initialize(selected.node, selected.width, selected.height, token)
      })
  },

  async initialize(canvas, width, height, token) {
    try {
      let serviceOrigin =
        wx.getStorageSync('terra.planarServiceOrigin') ||
        runtimeConfig.planarServiceOrigin || runtimeConfig.terrainServiceOrigin
      let request = null
      if (!serviceOrigin && runtimeConfig.cloudbaseEnvId &&
        runtimeConfig.cloudbasePlanarTerrainService) {
        serviceOrigin = 'https://cloudbase.invalid'
        request = createCloudbaseRequest({
          envId: runtimeConfig.cloudbaseEnvId,
          serviceName: runtimeConfig.cloudbasePlanarTerrainService
        })
      }
      if (!serviceOrigin) {
        throw new Error('Planar service origin is not configured')
      }
      const imageryOrigin =
        wx.getStorageSync('terra.imageryServiceOrigin') ||
        runtimeConfig.imageryServiceOrigin
      const imagery = imageryProfiles.resolvePlanarImageryProfile(
        imageryOrigin)
      const viewer = await TerraViewer.create({
        mode: 'planar',
        canvas,
        serviceOrigin,
        request,
        manifestPath: runtimeConfig.planarManifestPath,
        textureId: runtimeConfig.planarTextureId,
        imagery,
        planarLevel: runtimeConfig.planarLevel,
        viewport: viewport(width, height),
        onState: (state) => this.updateState(state),
        onDiagnostic: (kind) => {
          if (!this.unloaded && token === this.startToken) {
            this.setData({ status: `Planar ${kind}`, statusKind: 'warning' })
          }
        }
      })
      if (this.unloaded || token !== this.startToken) {
        viewer.destroy()
        return
      }
      this.viewer = viewer
      this.interaction = new TerraMiniProgramInteractionAdapter(
        viewer.interaction, {
        canvas,
        mode: 'move'
        })
      this.setData({ controlsDisabled: false })
      this.installResizeHandler()
    } catch (error) {
      if (!this.unloaded && token === this.startToken) {
        this.fail(error)
      }
    }
  },

  installResizeHandler() {
    if (typeof wx.onWindowResize !== 'function') {
      return
    }
    this.resizeHandler = (event) => {
      if (this.viewer) {
        if (this.interaction) this.interaction.cancel()
        this.viewer.resize(viewport(
          event.size.windowWidth, event.size.windowHeight))
      }
    }
    wx.onWindowResize(this.resizeHandler)
  },

  updateState(state) {
    if (this.unloaded) {
      return
    }
    const frame = state.frame || {}
    const renderer = state.renderer || {}
    const draws = renderer.draws || {}
    const textures = renderer.textures || {}
    const terrainFailures = state.terrain
      ? state.terrain.failedRequestCount || 0
      : 0
    const failures = terrainFailures + (textures.failed || 0)
    const ready = (draws.submitted || 0) > 0 && (textures.entries || 0) > 0
    const status = state.error || (state.contextLost
      ? 'WebGL context paused'
      : failures
        ? `Planar ${failures} resource requests failed`
        : ready
          ? 'PS 1k terrain ready'
          : `Loading ${frame.loadedRecordCount || 0} terrain records`)
    this.latestReport = state
    getApp().globalData.planarReport = state
    this.setData({
      status,
      statusKind: state.error ? 'failed' :
        state.contextLost || failures ? 'warning' : ready ? 'ready' : 'running',
      metrics: [
        `patches ${frame.patchCount || 0}`,
        `records ${frame.loadedRecordCount || 0}`,
        `draws ${draws.submitted || 0}`,
        `vertices ${frame.vertexCount || 0}`,
        `texture ${textures.entries ? 'ready' : 'pending'}`
      ].join(' | '),
      reportReady: true,
      retryVisible: failures > 0,
      renderMode: renderer.mode || 'texture'
    })
  },

  fail(error) {
    this.setData({
      status: error.message || String(error),
      statusKind: 'failed',
      controlsDisabled: true
    })
  },

  onTouchStart(event) {
    if (this.interaction) this.interaction.begin(event)
  },

  onTouchMove(event) {
    if (this.interaction) this.interaction.update(event)
  },

  onTouchEnd(event) {
    if (this.interaction) this.interaction.end(event)
  },

  onTouchCancel() {
    if (this.interaction) this.interaction.cancel()
  },

  birdView() {
    if (this.viewer) this.viewer.camera.topDown()
  },

  tilt45() {
    if (this.viewer) this.viewer.camera.setTilt(45)
  },

  zoomIn() {
    if (this.viewer) this.viewer.camera.zoomBy(0.82)
  },

  zoomOut() {
    if (this.viewer) this.viewer.camera.zoomBy(1.22)
  },

  showTexture() {
    if (this.viewer) this.viewer.debug.setRendering({mode: 'texture'})
  },

  showHeight() {
    if (this.viewer) this.viewer.debug.setRendering({mode: 'height'})
  },

  resetCamera() {
    if (this.viewer) this.viewer.camera.reset()
  },

  retryFailed() {
    if (this.viewer) this.viewer.retryFailed()
  },

  copyReport() {
    if (this.latestReport) {
      wx.setClipboardData({ data: JSON.stringify(this.latestReport, null, 2) })
    }
  }
})
