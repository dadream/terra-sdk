(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory()
  else root.TerraViewerStatus = factory()
})(typeof self === 'undefined' ? this : self, function () {
  'use strict'

  function distance(value, english) {
    if (!Number.isFinite(value)) return '—'
    const abs = Math.abs(value)
    const kilometers = abs >= 1000
    const amount = kilometers ? value / 1000 : value
    const digits = Math.abs(amount) >= 100 ? 0 : (Math.abs(amount) >= 10 ? 1 : 2)
    const number = Number(amount.toFixed(digits)).toLocaleString(english ? 'en-US' : 'zh-CN', { maximumFractionDigits: digits })
    return number + (english ? (kilometers ? ' km' : ' m') : (kilometers ? ' 公里' : ' 米'))
  }

  function degrees(value, positive, negative) {
    if (!Number.isFinite(value)) return '—'
    const tenths = Math.round(Math.abs(value) * 36000)
    const wholeDegrees = Math.floor(tenths / 36000)
    const minutes = Math.floor((tenths % 36000) / 600)
    const remainder = ((tenths % 600) / 10).toFixed(1)
    return `${wholeDegrees}°${String(minutes).padStart(2, '0')}′${remainder.padStart(4, '0')}″${value < 0 ? negative : positive}`
  }

  function center(view) {
    const target = view && (view.target || view.position)
    if (!target) return '—'
    if (view.mode === 'globe') {
      if (!Number.isFinite(target.latitudeDegrees) || !Number.isFinite(target.longitudeDegrees)) return '—'
      return `${degrees(target.latitudeDegrees, 'N', 'S')} ${degrees(target.longitudeDegrees, 'E', 'W')}`
    }
    if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) return '—'
    return `${target.x.toFixed(1)}, ${target.y.toFixed(1)}`
  }

  function niceDistance(value) {
    const power = Math.pow(10, Math.floor(Math.log10(value)))
    const unit = value / power
    return (unit >= 5 ? 5 : unit >= 2 ? 2 : 1) * power
  }

  // Estimate distance at the orbit target from two nearby surface projections.
  // It is a local approximation, especially on tilted or curved terrain.
  function scale(view, radius, project) {
    if (!view || !view.target || !Number.isFinite(view.rangeMeters) || view.rangeMeters <= 0 || typeof project !== 'function') return null
    const target = view.target
    let first, second, meters
    if (view.mode === 'globe') {
      if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(target.longitudeDegrees) || !Number.isFinite(target.latitudeDegrees)) return null
      meters = Math.min(radius * .04, Math.max(1, view.rangeMeters * .02))
      const lat = target.latitudeDegrees * Math.PI / 180, lon = target.longitudeDegrees * Math.PI / 180, angle = meters / radius
      const nextLat = Math.asin(Math.sin(lat) * Math.cos(angle))
      const nextLon = lon + Math.atan2(Math.sin(angle) * Math.cos(lat), Math.cos(angle) - Math.sin(lat) * Math.sin(nextLat))
      const longitude = ((nextLon * 180 / Math.PI + 540) % 360) - 180
      const height = Number.isFinite(target.heightMeters) ? target.heightMeters : 0
      first = [target.longitudeDegrees, target.latitudeDegrees, height]
      second = [longitude, nextLat * 180 / Math.PI, height]
    } else {
      if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) return null
      meters = Math.max(1, view.rangeMeters * .02)
      const height = Number.isFinite(target.heightMeters) ? target.heightMeters : 0
      first = [target.x, target.y, height]
      second = [target.x + meters, target.y, height]
    }
    try {
      const a = project(first), b = project(second)
      if (!a.visible || !b.visible) return null
      const pixels = Math.hypot(b.x - a.x, b.y - a.y)
      if (!Number.isFinite(pixels) || pixels < .01) return null
      const result = niceDistance(meters / pixels * 100)
      const width = result / meters * pixels
      if (!Number.isFinite(width) || width < 10 || width > 200) return null
      return { meters: result, pixels: width }
    } catch (_) { return null }
  }

  // Coalesce notifications without an idle poll. Diagnostics have their own
  // lifetime and are never collected while the HUD or document is hidden.
  function observe(viewer, options) {
    const setTimer = options.setTimer || setTimeout, clearTimer = options.clearTimer || clearTimeout
    let statusTimer = null, debugTimer = null, debugVisible = false, active = true, destroyed = false
    const cancel = () => {
      if (statusTimer !== null) clearTimer(statusTimer)
      if (debugTimer !== null) clearTimer(debugTimer)
      statusTimer = debugTimer = null
    }
    function refresh() {
      if (destroyed || !active) return
      if (statusTimer !== null) clearTimer(statusTimer)
      statusTimer = null
      options.onStatus(viewer.getStatus())
    }
    function schedule() {
      if (!destroyed && active && statusTimer === null) statusTimer = setTimer(refresh, 250)
    }
    function diagnostics() {
      debugTimer = null
      if (destroyed || !active || !debugVisible) return
      options.onDiagnostics(viewer.diagnostics.snapshot())
      if (!destroyed && active && debugVisible) debugTimer = setTimer(diagnostics, 250)
    }
    const events = ['statechange', 'camerachange', 'cameramotion']
    events.forEach(type => viewer.on(type, schedule))
    refresh()
    return {
      refresh,
      setDebugVisible(visible) {
        debugVisible = Boolean(visible)
        if (debugTimer !== null) clearTimer(debugTimer)
        debugTimer = null
        if (debugVisible) diagnostics()
      },
      setActive(value) {
        active = Boolean(value)
        cancel()
        if (active) { refresh(); if (debugVisible) diagnostics() }
      },
      destroy() {
        destroyed = true
        cancel()
        events.forEach(type => viewer.off(type, schedule))
      }
    }
  }

  return { distance, center, scale, observe }
})
