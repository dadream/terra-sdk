'use strict'

// Loaded by run_chromium_evidence.js. Persist only counters and SDK status,
// never response payloads, request addresses, console logs or the page DOM.
const fs = require('node:fs')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function instrument(config) {
  const original = window.fetch.bind(window)
  let phase, workers = 0, errors = 0, blocked = false
  const category = path => path.startsWith('/terra/v1/datasets/') ? 'terrain' :
    /^\/(?:terra\/v1|__local)\/imagery\//.test(path) ? 'imagery' : null
  const stats = () => ({requests:0, missing:0, failed:0, aborted:0})
  performance.setResourceTimingBufferSize(config.limit + 128)
  addEventListener('error', () => ++errors)
  addEventListener('unhandledrejection', () => ++errors)
  window.Worker = new Proxy(window.Worker, {
    construct(target, args) {
      if (new URL(args[0], location.href).pathname === '/assets/terra_worker.js') ++workers
      return Reflect.construct(target, args)
    }
  })
  // Each phase owns its key index. Only scalar counts leave the page.
  // Both Tianditu routes use z/x/y, but img-c offsets the WMTS matrix by one.
  function traceTianditu(at, counts, geodetic) {
    const root = '/terra/v1/imagery/tianditu/' + (geodetic ? 'img-c/' : 'img-w/')
    const seen = new Map()
    Object.assign(counts, {minLevel:null,maxLevel:null,minMatrix:null,maxMatrix:null,
      uniqueKeys:0,duplicateKeys:0,withinBatchKeys:0,crossRequestKeys:0,
      repeats:{withinBatch:0,batchToBatch:0,batchToGet:0,getToBatch:0,getToGet:0},
      crossAfter:{pending:0,success:0,failed:0,aborted:0},successfulTiles:0,
      duplicateSuccesses:0,duplicateBytes:0,firstTileMs:null,lastTileMs:null,traceErrors:0})
    return (path, batch, options, task) => {
      if (!path.startsWith(root)) return
      const request = counts.requests, rows = []
      function add(z,x,y) {
        counts.minLevel = Math.min(counts.minLevel ?? z,z)
        counts.maxLevel = Math.max(counts.maxLevel ?? z,z)
        counts.minMatrix = counts.minLevel + Number(geodetic)
        counts.maxMatrix = counts.maxLevel + Number(geodetic)
        const key = z + '/' + x + '/' + y
        let tile = seen.get(key)
        if (!tile) {
          seen.set(key, tile = {})
          ++counts.uniqueKeys
        } else {
          const last = tile.last
          if (!tile.repeated) {tile.repeated = true; ++counts.duplicateKeys}
          if (last.request === request) {
            if (!tile.within) {tile.within = true; ++counts.withinBatchKeys}
            ++counts.repeats.withinBatch
          } else {
            if (!tile.cross) {tile.cross = true; ++counts.crossRequestKeys}
            ++counts.repeats[(last.batch ? 'batch' : 'get') + (batch ? 'ToBatch' : 'ToGet')]
            ++counts.crossAfter[last.state || (last.signal?.aborted ? 'aborted' : 'pending')]
          }
        }
        rows.push(tile.last = {tile,request,batch,signal:options?.signal})
      }
      if (batch) {
        const b = options.body
        const view = ArrayBuffer.isView(b) ? new DataView(b.buffer,b.byteOffset,b.byteLength) : new DataView(b)
        for (let i = 0; i < view.byteLength; i += 12)
          add(view.getUint32(i,true),view.getUint32(i+4,true),view.getUint32(i+8,true))
      } else {
        const m = /^(\d+)\/(\d+)\/(\d+)(?:\.jpg)?$/.exec(path.slice(root.length))
        if (!m) return
        add(+m[1],+m[2],+m[3])
      }
      function finish(i,status,size) {
        const row = rows[i]
        if (!row || row.state) {++counts.traceErrors; return}
        row.signal = null
        if (status !== 200 || !size) {row.state = 'failed'; return}
        row.state = 'success'
        ++counts.successfulTiles
        if (row.tile.received) {++counts.duplicateSuccesses; counts.duplicateBytes += size}
        row.tile.received = true
        counts.lastTileMs = Math.round(performance.now()-at)
        counts.firstTileMs ??= counts.lastTileMs
      }
      function stop(error) {
        for (const r of rows) {
          r.state ||= error?.name === 'AbortError' || r.signal?.aborted ? 'aborted' : 'failed'
          r.signal = null
        }
      }
      // Observe only reads already issued by the SDK. A stream chunk may
      // contain several tiles, or just part of a header. Skip all payload bytes.
      task.then(response => {
        if (response.status !== 200 || !response.body) return stop()
        const stream = response.body, getReader = stream.getReader
        const header = batch && new Uint8Array(geodetic ? 16 : 20)
        const view = batch && new DataView(header.buffer)
        let filled = 0, remaining = 0, bytes = 0
        function observe({value,done}) {
          if (!batch) {
            if (done) finish(0,200,bytes)
            else bytes += value.byteLength
            return
          }
          if (done) return stop()
          for (let p = 0; p < value.length;) {
            if (filled < header.length) {
              const n = Math.min(header.length-filled,value.length-p)
              header.set(value.subarray(p,p+n),filled)
              filled += n; p += n
              if (filled < header.length) return
              remaining = view.getUint32(4,true)
            }
            const n = Math.min(value.length-p,remaining)
            remaining -= n; p += n
            if (!remaining) {
              finish(view.getUint16(0,true),view.getUint16(2,true),view.getUint32(4,true))
              filled = 0
            }
          }
        }
        stream.getReader = function (...args) {
          const reader = getReader.apply(this,args), read = reader.read
          reader.read = function (...args) {
            const result = read.apply(this,args)
            result.then(part => {
              try { observe(part) } catch { ++counts.traceErrors }
            },stop)
            return result
          }
          return reader
        }
      },stop).catch(() => ++counts.traceErrors)
    }
  }
  function start(at = performance.now()) {
    performance.clearResourceTimings()
    phase = {at, until: Date.now() + config.seconds * 1000, count:0,
      imagery:{...stats(), batches:0, tiles:0, v1:0, v2:0}, terrain:{...stats(), records:0, bootstrap:0, manifest:0}}
    if (config.source === 'tianditu-img-c' || config.source === 'tianditu-img-w')
      phase.trace = traceTianditu(at,phase.imagery,config.source === 'tianditu-img-c')
  }
  start(0)
  window.fetch = function (resource, options) {
    const url = new URL(resource.url || resource, location.href)
    const type = category(url.pathname)
    const batch = type === 'imagery' && url.pathname.endsWith('/batch')
    const cost = batch ? options?.body?.byteLength / 12 : 1
    if (url.origin !== location.origin || type && (blocked || Date.now() >= phase.until ||
        !Number.isSafeInteger(cost) || cost < 1 || phase.count + cost > config.limit)) {
      blocked = true
      return Promise.reject(Error('Gateway check request bound'))
    }
    if (!type) return original(resource, options)
    phase.count += cost
    const counters = phase[type]
    ++counters.requests
    if (batch) ++counters.batches
    if (type === 'terrain' && url.pathname.endsWith('/bootstrap.bin')) ++counters.bootstrap
    if (type === 'terrain' && url.pathname.endsWith('/manifest')) ++counters.manifest
    if (type === 'terrain' && /\/(roots|patches)\//.test(url.pathname)) ++counters.records
    if (type === 'imagery' && /\/(?:batch|\d+(?:\.jpg)?)$/.test(url.pathname)) counters.tiles += cost
    const task = original(resource, options)
    if (type === 'imagery' && phase.trace) {
      try { phase.trace(url.pathname,batch,options,task) } catch { ++counters.traceErrors }
    }
    task.then(response => {
      if (batch && response.ok) {
        const media = response.headers.get('content-type')
        if (media === 'application/vnd.terra.tiles-v1') ++counters.v1
        if (media === 'application/vnd.terra.tiles-v2') ++counters.v2
      }
      if ([404, 410].includes(response.status)) ++counters.missing
      else if (!response.ok) ++counters.failed
    }, e => { if (e.name === 'AbortError') ++counters.aborted; else ++counters.failed })
    return task
  }
  function snapshot() {
    const viewer = window.__terraProductDemo?.viewer
    const banner = document.getElementById('error-banner')
    const state = {elapsedMs: Math.round(performance.now() - phase.at), errors, workers, blocked, count:phase.count}
    const status = viewer?.getStatus()
    const scene = status?.scene
    const failure = scene?.error || status?.resources?.reason || (banner && !banner.hidden && banner.textContent)
    if (failure) state.reason = /HTTP \d+|budget|capacity|timed out|decode|converge/i.exec(failure)?.[0] || 'other'
    state.failed = !!banner && !banner.hidden || scene?.status === 'failed' || scene?.limitationReasons.includes('image-failure')
    if (!viewer) return state
    const diagnostics = viewer.diagnostics.snapshot(), r = diagnostics.resources
    const {rangeMeters, tiltDegrees, target} = status.view
    return {...state, ready: scene.ready, coverage: scene.coverage.current && scene.coverage.available,
      wait:scene.waitingReasons, limitations:scene.limitationReasons,
      source:status.imageryId === config.source && status.requestedImageryId === config.source,
      viewport:status.viewport, rangeMeters, tiltDegrees, longitude:target?.longitudeDegrees, latitude:target?.latitudeDegrees,
      terrain:{...scene.terrain, targetPixels:status.budget.terrainPixelError, storage:diagnostics.navigation.storage,
        capacityStops:diagnostics.navigation.capacityStops},
      imagery:{targetMet:scene.imagery.targetMet, errorPixels:scene.imagery.errorPixels,
        textureBytes:r.gpuTextureBytes, geometryBytes:r.gpuGeometryBytes,
        targetPixels:scene.imagery.targetPixels, resident:diagnostics.imagery.resident,
        cacheHits:diagnostics.imagery.cacheHits, targetTiles:diagnostics.imagery.targetTiles},
      terrainCache:r.terrainCache, bootstrap:r.terrainCache?.bootstrap?.state || 'off',
      retries:r.imageRetries, authErrors:r.imageAuthErrors, serverErrors:r.imageServerErrors, rateLimits:r.imageRateLimits}
  }
  function network() {
    const out = {}
    for (const k of ['terrain','imagery']) {
      const resources = performance.getEntriesByType('resource').filter(e => category(new URL(e.name).pathname) === k)
      const values = resources.map(e => Math.round(e.duration)).sort((a,b) => a-b)
      const end = resources.reduce((t,e) => Math.max(t,e.responseEnd), phase.at)
      out[k] = {...phase[k], completed:values.length,
        browserCacheHits:resources.filter(e => e.transferSize === 0 && e.encodedBodySize > 0).length,
        transferredBytes:resources.reduce((n,e) => n + e.transferSize, 0), lastEndMs:Math.round(end-phase.at),
        p95Ms:values[Math.ceil(.95 * values.length) - 1] ?? null, maxMs:values.at(-1) ?? null}
    }
    return out
  }
  window.__gateway = {start, snapshot, network, elapsed:() => Math.round(performance.now()-phase.at)}
}

async function shutdown() {
  const demo = window.__terraProductDemo
  if (!demo) return null
  await demo.destroy()
  const r = demo.viewer.diagnostics.snapshot().resources
  return {cpu:r.cpuBytes, gpu:r.gpuBytes, requests:r.physicalInFlight, terrain:r.terrainPhysicalInFlight,
    decodes:r.physicalDecodes, sources:r.sources, drained:r.coreDrained}
}

function differences(before, after, source) {
  const delta = (a, b, keys) => Object.fromEntries(keys.filter(k => Number.isSafeInteger(a?.[k]) &&
    Number.isSafeInteger(b?.[k])).map(k => [k, b[k] - a[k]]))
  return {terrain:delta(before.terrain, after.terrain, ['hits','shared','reads']),
    imagery:delta(before.imagery?.perSource[source], after.imagery?.perSource[source],
      ['memoryHits','diskHits','diskErrors','joined','misses','gets','batches','tiles']),
    provider:delta(before.perSource[source], after.perSource[source],
      ['discovery','tiles','images','bytes','errors','rateLimited','timeouts','cancelled','missing'])}
}

module.exports = async ({call, evaluate, deadline, browserPid}) => {
  const config = JSON.parse(process.env.TERRA_GATEWAY_CASE)
  const report = {browserPid, passed:false, steps:[], cleanup:[]}
  const save = () => fs.writeFileSync(process.env.TERRA_GATEWAY_REPORT, JSON.stringify(report))
  save()
  const base = config.lighthouse ? 'http://49.233.185.96' : 'http://127.0.0.1:' + config.port
  const params = new URLSearchParams({imagery:config.source, profile:'desktop', execution:config.execution,
    cache:config.cache, transport:config.transport, bootstrap:config.bootstrap === 'off' ? '0' : '1'})
  const status = async () => {
    if (config.lighthouse) return {perSource:{}}
    const res = await fetch(base + '/__local/imagery/status', {redirect:'error', signal:AbortSignal.timeout(3000)})
    if (!res.ok) throw Error()
    return res.json()
  }
  let action = 'navigation', script, opened = false, before
  async function close() {
    if (!opened) return
    opened = false
    const result = await evaluate('(' + shutdown.toString() + ')()')
    report.cleanup.push(result)
    if (!result?.drained || [result.cpu,result.gpu,result.requests,result.terrain,result.decodes,result.sources]
      .some(n => n !== 0)) throw Error()
  }

  const overview = {target:{longitudeDegrees:100+57/60+.5/3600, latitudeDegrees:35+21/60+42.9/3600, heightMeters:0},
    rangeMeters:10700089.7, tiltDegrees:0, headingDegrees:0}
  // Match the existing UX inputs. Keep the first tilt after a fresh startup
  // with --scenario tilt; --scenario all intentionally reuses zoom resources.
  async function move(name) {
    const p = await evaluate(`(() => {
      window.__gateway.start()
      const r = document.getElementById('terra-canvas').getBoundingClientRect()
      return {x:r.left + r.width/2, y:r.top + r.height/2, drag:r.top + r.height*.72}
    })()`)
    if (name === 'overview' || name === 'return') {
      const pose = {schema:'terra.view-state.v2',mode:'globe',...overview}
      await evaluate(`window.__terraProductDemo.viewer.camera.setView(${JSON.stringify(pose)}); true`)
      return
    }
    if (name === 'top45' || name === 'top6') {
      await evaluate(`window.__terraProductDemo.viewer.camera.setView({schema:'terra.view-state.v2',mode:'globe',
        target:{longitudeDegrees:117.09897222222222,latitudeDegrees:36.20588888888889,heightMeters:0},
        rangeMeters:${name === 'top45' ? 45000 : 6000},tiltDegrees:0,headingDegrees:0}); true`)
      return
    }
    const mouse = data => call('Input.dispatchMouseEvent', {x:p.x, ...data})
    if (name === 'firstTilt') {
      await mouse({type:'mousePressed',y:p.drag,button:'right',buttons:2,clickCount:1})
      for (let i=1; i<=26; i++) {
        await mouse({type:'mouseMoved',y:p.drag-i*15,button:'right',buttons:2})
        await sleep(18)
      }
      await mouse({type:'mouseReleased',y:p.drag-390,button:'right',buttons:0,clickCount:1})
    } else {
      const first = name === 'zoom1'
      for (let i=0; i<(first ? 15 : 9); i++) {
        if (i) await sleep(first ? 18 : 14)
        await mouse({type:'mouseWheel',y:p.y,deltaX:0,deltaY:-120})
      }
    }
  }

  function arrived(name, s) {
    if (name === 'initial' || name === 'repeat') return true
    if (name === 'overview' || name === 'return')
      return Math.abs(s.longitude-overview.target.longitudeDegrees) < .0001 &&
        Math.abs(s.latitude-overview.target.latitudeDegrees) < .0001 &&
        Math.abs(s.rangeMeters-overview.rangeMeters) < 1 && Math.abs(s.tiltDegrees) < .01
    if (Math.abs(s.longitude-117.099) > .1 || Math.abs(s.latitude-36.206) > .1) return false
    const distance = {top45:45000,zoom1:7400,zoom2:2500,top6:6000,firstTilt:6000}[name]
    return Math.abs(s.rangeMeters/distance-1) < (name.startsWith('zoom') ? .15 : .03) &&
      Math.abs(s.tiltDegrees-(name === 'firstTilt' ? 78 : 0)) < 1
  }

  try {
    await call('Page.enable', {})
    if (config.lighthouse) {
      if (!/^TerraGatewayCheck-[0-9a-f]{16}$/.test(config.lighthouse)) throw Error()
      await call('Network.setUserAgentOverride', {userAgent:config.lighthouse})
    }
    script = await call('Page.addScriptToEvaluateOnNewDocument', {source:
      '(' + instrument.toString() + ')(' + JSON.stringify(config) + ')'})
    for (const name of config.steps) {
      action = 'cleanup'
      if (name === 'repeat') await close()
      const step = {name, passed:false}
      report.steps.push(step)
      action = 'control'
      before = await status()
      const start = Date.now(), end = Math.min(start + config.seconds * 1000, deadline-15000)
      action = 'input'
      if (name === 'initial' || name === 'repeat') {
        opened = true
        await call('Page.navigate', {url:base + '/demo/globe/?' + params + '&visit=' + name})
      } else {
        await move(name)
        step.inputMs = await evaluate('window.__gateway.elapsed()')
      }
      action = 'precision-timeout'
      let consecutive = 0
      while (Date.now() < end) {
        await sleep(80)
        let s
        const current = name === 'repeat' ? "location.search.endsWith('&visit=repeat') && " : ''
        try { s = await evaluate(current + 'window.__gateway?.snapshot()') }
        catch (e) { if (/execution context/i.test(e.message)) continue; throw e }
        if (!s) continue
        step.state = s
        if (s.blocked || s.failed || s.errors) {
          action = s.blocked ? 'traffic-limit' : s.errors ? 'uncaught-error' : 'viewer-error'
          throw Error()
        }
        if (!s.coverage || !s.source || !arrived(name,s)) { consecutive = 0; continue }
        step.coverageMs ??= s.elapsedMs
        if (s.terrain.targetMet) step.terrainMs ??= s.elapsedMs
        if (s.imagery.targetMet) step.imageryMs ??= s.elapsedMs
        const exact = s.ready && s.terrain.targetMet && s.terrain.targetPixels === 1.25 &&
          s.imagery.targetMet && s.imagery.targetPixels === 1.25 &&
          Number.isFinite(s.imagery.errorPixels) && s.imagery.errorPixels >= 0 && s.imagery.errorPixels <= 1.25
        consecutive = exact ? consecutive+1 : 0
        if (consecutive === 1) step.readyMs = s.elapsedMs
        if (consecutive >= 2) break
      }
      step.network = await evaluate('window.__gateway.network()')
      step.gateway = differences(before, await status(), config.source)
      if (consecutive < 2) throw Error()
      if (step.inputMs != null) step.readyAfterInputMs = step.readyMs - step.inputMs
      action = 'execution'
      if (step.state.workers !== (config.execution === 'worker' ? 1 : 0)) throw Error()
      action = 'terrain-storage'
      const {storage, capacityStops} = step.state.terrain
      if (!storage || capacityStops !== 0 || storage.pendingHeights !== 0 ||
          !(storage.nodes > 0 && storage.nodes <= storage.maximumNodes &&
            storage.recordBytes <= storage.maximumRecordBytes && storage.heightBytes <= storage.maximumHeightBytes)) throw Error()
      action = 'bootstrap'
      if (step.state.bootstrap === 'fallback' || config.bootstrap === 'required' && step.state.bootstrap !== 'loaded' ||
          config.bootstrap === 'off' && (step.state.bootstrap !== 'off' || step.network.terrain.bootstrap)) throw Error()
      step.passed = true
      save()
    }
    action = 'transport'
    if (config.source === 'none' && report.steps.some(s => s.network.imagery.requests ||
      s.network.imagery.completed || s.state.imagery.textureBytes !== 0 || !s.state.imagery.geometryBytes))
      throw Error('Unexpected imagery or missing geometry')
    const version = ['blue-marble','tianditu-img-c'].includes(config.source) ? 'v1' : 'v2'
    if (config.transport === 'batch' && !report.steps.some(s => s.network.imagery[version]) ||
        config.transport === 'get' && report.steps.some(s => s.network.imagery.batches)) throw Error()
    report.passed = true
  } catch {
    report.failure = action
    const s = report.steps.at(-1)
    if (s && !s.network) {
      try { s.network = await evaluate('window.__gateway?.network()') } catch {}
      try { s.gateway = differences(before,await status(),config.source) } catch {}
    }
  } finally {
    try { await close() } catch { report.passed = false; report.cleanupFailed = true }
    if (script) {
      try { await call('Page.removeScriptToEvaluateOnNewDocument', {identifier:script.identifier}) }
      catch { report.passed = false; report.cleanupFailed = true }
    }
    save()
    await evaluate("document.documentElement.dataset.terraStatus = '" + (report.passed ? 'passed' : 'failed') + "'")
  }
}
