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

  function groundHeight(ground, english) {
    if (!Number.isFinite(ground?.terrainHeightMeters) || ground.constraintSource === 'reference-sphere') return '—'
    // A resident region supplies a local estimate until an eye sample arrives.
    return (ground.constraintSource === 'resident-region' ? '≈ ' : '') + distance(ground.terrainHeightMeters, english)
  }

  function updateWalkControls(panel, camera, view) {
    if (panel.hidden) return
    const eye = (view || camera.getView()).schema === 'terra.eye-view.v1'
    const pending = eye && camera.getWalkState().pending
    panel.querySelector('#walk-enter').disabled = eye
    panel.querySelector('#walk-forward').disabled = !eye || pending
    panel.querySelector('#walk-stop').disabled = !pending
    panel.querySelector('#walk-exit').disabled = !eye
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

  function setText(element, value) {
    if (element.textContent !== value) element.textContent = value
  }

  // Selection belongs to the user, not the 250 ms HUD refresh. Hold the
  // displayed text from pointerdown through native selection/copy, retaining
  // only the newest pending update for each readout.
  function preserveText(regions) {
    const doc = regions[0].ownerDocument, win = doc.defaultView
    const pending = new Map(), pointers = new Map()
    let paused = false, destroyed = false
    const selected = () => {
      const selection = win.getSelection()
      if (!selection || selection.isCollapsed) return false
      for (let i = 0; i < selection.rangeCount; ++i) {
        const range = selection.getRangeAt(i)
        if (regions.some(region => region.isConnected && range.intersectsNode(region))) return true
      }
      return false
    }
    const flush = () => {
      if (destroyed || paused || pointers.size || !pending.size || selected()) return
      const updates = [...pending.values()]
      pending.clear()
      for (const update of updates) update()
    }
    const render = (key, update) => {
      if (destroyed) return
      pending.set(key, update)
      flush()
    }
    const down = event => {
      if (event.button !== 0 || !regions.some(region => region.contains(event.target))) return
      const timer = pointers.get(event.pointerId)
      if (timer != null) win.clearTimeout(timer)
      pointers.set(event.pointerId, null)
    }
    const up = event => {
      if (!pointers.has(event.pointerId)) return
      const previous = pointers.get(event.pointerId)
      if (previous != null) win.clearTimeout(previous)
      // Let the browser finish its default pointerup selection first.
      const timer = win.setTimeout(() => {
        if (pointers.get(event.pointerId) === timer) {
          pointers.delete(event.pointerId)
          flush()
        }
      }, 0)
      pointers.set(event.pointerId, timer)
    }
    const releasePointers = () => {
      for (const timer of pointers.values()) if (timer != null) win.clearTimeout(timer)
      pointers.clear()
    }
    const blur = () => { releasePointers(); flush() }
    doc.addEventListener('pointerdown', down, true)
    win.addEventListener('pointerup', up, true)
    win.addEventListener('pointercancel', up, true)
    doc.addEventListener('selectionchange', flush)
    win.addEventListener('blur', blur)
    return {
      render,
      write(element, value) { render(element, () => setText(element, value)) },
      setPaused(value) { paused = Boolean(value); flush() },
      // Canvas gestures prevent the browser's default selection clearing.
      // Clear only selections touching these readouts when returning to it.
      release() {
        releasePointers()
        if (selected()) win.getSelection().removeAllRanges()
        flush()
      },
      destroy() {
        destroyed = true
        releasePointers()
        pending.clear()
        doc.removeEventListener('pointerdown', down, true)
        win.removeEventListener('pointerup', up, true)
        win.removeEventListener('pointercancel', up, true)
        doc.removeEventListener('selectionchange', flush)
        win.removeEventListener('blur', blur)
      }
    }
  }

  // Called by a user gesture while the displayed snapshot is held. The
  // selection fallback works on HTTP and when Clipboard API is denied.
  // If both paths fail, leave the complete snapshot selected for Ctrl+C.
  async function copyText(element, current = () => true) {
    const doc = element.ownerDocument, win = doc.defaultView
    const value = element.textContent
    if (!value) return 'unavailable'
    try {
      if (win.navigator.clipboard?.writeText) {
        await win.navigator.clipboard.writeText(value)
        return 'copied'
      }
    } catch (_) { /* Clipboard permission may be unavailable. */ }
    // A permission prompt can outlive the panel. Do not select a new snapshot.
    if (!current()) return 'unavailable'
    const selection = win.getSelection()
    if (!selection) return 'unavailable'
    try {
      const previous = []
      for (let i = 0; i < selection.rangeCount; ++i) previous.push(selection.getRangeAt(i).cloneRange())
      const range = doc.createRange()
      range.selectNodeContents(element)
      selection.removeAllRanges()
      selection.addRange(range)
      let copied = false
      try { copied = doc.execCommand('copy') === true } catch (_) {}
      if (copied) {
        selection.removeAllRanges()
        for (const old of previous) selection.addRange(old)
        return 'copied'
      }
      return selection.toString() === value ? 'selected' : 'unavailable'
    } catch (_) { return 'unavailable' }
  }

  // Coalesce notifications without an idle poll. Diagnostics have their own
  // lifetime and are never collected while the HUD or document is hidden.
  function observe(viewer, options) {
    const setTimer = options.setTimer || setTimeout, clearTimer = options.clearTimer || clearTimeout
    let statusTimer = null, debugTimer = null, debugVisible = false, active = options.active !== false, destroyed = false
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
    function refreshAll() {
      cancel()
      refresh()
      if (debugVisible) diagnostics()
    }
    refresh()
    const events = ['statechange', 'camerachange', 'cameramotion']
    events.forEach(type => viewer.on(type, schedule))
    return {
      refresh: refreshAll,
      setDebugVisible(visible) {
        debugVisible = Boolean(visible)
        if (debugTimer !== null) clearTimer(debugTimer)
        debugTimer = null
        if (debugVisible) diagnostics()
      },
      setActive(value) {
        active = Boolean(value)
        refreshAll()
      },
      destroy() {
        destroyed = true
        cancel()
        events.forEach(type => viewer.off(type, schedule))
      }
    }
  }

  function streamingLines(snapshot, text) {
    const {resources, tasks, imagery, renderer} = snapshot
    const http = resources.terrainCache
    const storage = snapshot.navigation?.storage
    const streams = imagery?.streams
    const mib = bytes => Number.isFinite(bytes) ? (bytes / 1048576).toFixed(1) : '—'
    const hits = imagery?.targetTiles > 0 && Number.isFinite(imagery.cacheHits)
      ? (100 * imagery.cacheHits / imagery.targetTiles).toFixed(1) + '%' : '—'
    return [
      text('demo.debug.atomic') + ' ' + tasks.maximumAtomicMs.toFixed(1) + ' ms' +
        (tasks.maximumAtomicOperation ? ' · ' + tasks.maximumAtomicOperation : ''),
      ...(http ? [text('demo.debug.terrain') + ' HTTP 200/404 ' + http.http200 + '/' + http.http404] : []),
      ...(storage ? [
        text('demo.debug.terrainNodes') + ' ' + storage.nodes + '/' + storage.maximumNodes +
          ' · ' + text('demo.debug.pendingHeights') + ' ' + storage.pendingHeights,
        text('demo.debug.terrainRecords') + ' ' + mib(storage.recordBytes) + '/' + mib(storage.maximumRecordBytes) +
          ' MiB · ' + text('demo.debug.terrainHeights') + ' ' + mib(storage.heightBytes) + '/' + mib(storage.maximumHeightBytes) + ' MiB'
      ] : []),
      ...(streams ? [
        text('demo.debug.streamActive') + ' ' + streams.active + '/' + streams.pending +
          ' · ' + mib(streams.bytes) + ' MiB',
        text('demo.debug.streamTotals') + ' ' + streams.received + '/' + streams.errors + '/' + streams.cancelled
      ] : []),
      ...(imagery ? [
        text('demo.debug.residency') + ' ' + imagery.resident + '/' + imagery.loading +
          ' · ' + text('demo.debug.tileHits') + ' ' + hits,
        text('demo.debug.subtiles') + ' ' + (renderer.lastSubtileDrawCalls ?? '—') +
          ' · ' + text('demo.debug.evictions') + ' ' + imagery.evictions
      ] : []),
      text('demo.debug.workspace') + ' ' + mib(resources.inputWorkspaceBytes) +
        ' MiB · LRU ' + mib(resources.lruBytes) + ' MiB',
      text('demo.debug.staticIndex') + ' ' + mib(renderer.subtileIndexBytes) + ' MiB'
    ]
  }

  return { distance, groundHeight, updateWalkControls, center, scale, observe, setText, preserveText, copyText, streamingLines }
})
