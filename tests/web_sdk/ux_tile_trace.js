'use strict'

// Optional diagnostic replay. Retain tile keys only inside the test page.
// A submitted binding can be occluded, so this is not a pixel visibility proof.
function attachTileTrace(state, scene) {
  const pool = scene.imageryPool
  const phases = []
  let phase
  const now = () => performance.now()
  const time = () => Math.round(now() - phase.start)
  const count = (set, predicate) => {
    let n = 0
    for (const k of set) if (predicate(k)) ++n
    return n
  }
  function begin(label) {
    const initial = new Set()
    for (const slot of pool.slots.values()) if (slot.state === 'resident') initial.add(slot.key)
    phase = {label, start: now(), initial, tasks: new Map(), evicted: new Set(), lastBound: new Map(),
      stages: [], measurements: [], plans: [], requests: [], settled: null}
    phases.push(phase)
  }
  begin(state.phase)
  const mark = state.setPhase
  state.setPhase = label => {
    begin(label)
    return mark(label)
  }
  // Compare surface admission and the visible demand pass with the start
  // of each measured batch. Keep the original promise and cancellation.
  const pipeline = scene.pipeline, hal = pipeline.renderHAL
  function record(owner, method, name) {
    const original = owner[method]
    if (!original) return
    owner[method] = function (...args) {
      const row = {at:time(), busy:scene.interactionActive}
      if (phase[name].length < 40) phase[name].push(row)
      const failures = name === 'measurements' && {...pipeline.surfaceMetrics}
      const start = now()
      const result = original.apply(this, args)
      const complete = ok => { row.ms = Math.round(now() - start); row.ok = ok }
      ;(result.promise || result).then(value => {
        complete(value != null)
        if (!row.ok && failures) row.denied = Object.keys(pipeline.surfaceMetrics).filter(k =>
          k.startsWith('imageryFeedback') && pipeline.surfaceMetrics[k] > (failures[k] || 0))
        if (value?.errors) {
          row.grid = value.subGrid || 2
          row.slots = value.errors.length / 4
          row.drawn = pipeline.displayedCut?.resolved?.filter(d => d.visible).length
        }
      }, () => complete(false))
      return result
    }
  }
  record(pipeline, 'stageCut', 'stages')
  record(hal, 'measureImagery', 'measurements')
  pool.onDelta(({evicted}) => {
    for (const s of evicted) phase.evicted.add(s.key)
  })
  const admit = scene._admit
  scene._admit = function (owner, tile, ...args) {
    const k = tile.key || [tile.level, tile.row, tile.column].join('/')
    phase.tasks.set(k, {wave: tile.wave ?? -1, measured: !!scene.settledImagery?.settled.coherence.measured})
    return admit.call(this, owner, tile, ...args)
  }
  const desired = pool.markDesired
  pool.markDesired = function (keys, ...args) {
    phase.plans.push({at: time(), busy: scene.interactionActive, keys: new Set(keys), present: count(keys, k => pool.getSlot(k)?.state === 'resident')})
    return desired.call(this, keys, ...args)
  }
  const settled = pool.markSettled
  pool.markSettled = function (keys) {
    const plan = scene.settledImagery?.settled
    phase.settled = {keys: new Set(keys), at: time(), error: plan?.imageryError,
      measured: plan?.coherence.measured, uniform: plan?.coherence.uniformLevel}
    return settled.call(this, keys)
  }
  state.tileTrace = {
    geometry(bytes) {
      if (bytes < 24 * 1048576 || bytes <= (phase.geometry?.bytes || 0)) return
      const p = scene.pipeline, cut = p.displayedCut, next = p.surfaceStage
      const row = {at: time(), bytes, draw:0, next:0, retiring:0, idle:0, other:0, ring:0}
      for (const d of cut?.spec?.draws || []) if (d.baseRing) ++row.ring
      for (const entry of p.gpuEntries.values()) {
        if (entry.descriptor.kind !== 'buffer') continue
        const group = entry.pins.has(cut) || entry.pins.has(p.rootCut) ? 'draw' :
          entry.pins.has(next) ? 'next' : entry.state.startsWith('retir') ? 'retiring' :
          p.idleGpuAssets?.has(entry) ? 'idle' : 'other'
        row[group] += entry.descriptor.bytes
      }
      phase.geometry = row
    },
    bind(textures) {
      const at = now()
      for (const name of textures) if (name.startsWith('imagery/')) {
        phase.lastBound.set(name.slice(name.indexOf('/', 8) + 1), at)
      }
    },
    start(path, batch) {
      const m = path.match(/\/imagery\/(?:tianditu\/img-c|blue-marble)\/(\d+)\/(\d+)\/(\d+)\.(?:jpg|png)$/)
      if (!m) return
      const k = [m[1], m[3], m[2]].join('/')
      const request = {key: k, at: time(), batch, ...phase.tasks.get(k), afterEviction: phase.evicted.has(k)}
      phase.requests.push(request)
      return request
    },
    finish() {
      return phases.filter(p => p.requests.length || p.settled).map(p => {
        const row = {label: p.label, initial: p.initial.size, evictions: p.evicted.size, geometry: p.geometry,
          stages:p.stages, measurements:p.measurements,
          started: p.requests.length, completed: 0, aborted: 0, duplicates: 0, afterEviction: 0}
        const final = p.settled?.keys
        const seen = new Set()
        if (final) {
          row.settled = {...p.settled, keys: final.size, initialHits: count(final, k => p.initial.has(k))}
          row.plans = p.plans.map(plan => ({at: plan.at, size: plan.keys.size, present: plan.present,
            overlap: count(plan.keys, k => final.has(k)), busy: plan.busy}))
        }
        row.sources = {}
        const bytes = row.completedBytes = {final: 0, intermediate: 0, unbound: 0, duplicate: 0}
        const hist = keys => {
          const counts = {}
          for (const key of keys) {
            const z = key.split('/')[0]
            counts[z] = (counts[z] || 0) + 1
          }
          return counts
        }
        row.levels = {initial: hist(p.initial), target: hist(final || [])}
        for (const r of p.requests) {
          if (r.aborted) ++row.aborted
          if (r.status !== 200) continue
          ++row.completed
          const k = r.key
          const duplicate = seen.has(k)
          if (duplicate) ++row.duplicates
          seen.add(k)
          if (r.afterEviction) ++row.afterEviction
          const source = r.batch ? 'batch' : r.wave === 0 ? 'preview' : r.wave !== 1 ? 'other' : r.measured ? 'measured' : 'estimate'
          const group = row.sources[source] ||= {firstMs: r.at, lastMs: r.at, final: 0, intermediate: 0, unbound: 0}
          group.lastMs = r.at
          const kind = final?.has(k) ? 'final' : p.lastBound.get(k) >= r.end ? 'intermediate' : 'unbound'
          bytes[duplicate ? 'duplicate' : kind] += r.bytes || 0
          ++group[kind]
          const finish = kind + 'EndMs'
          group[finish] = Math.max(group[finish] || 0, Math.round(r.end - p.start))
        }
        // Scoped to this one-source selection. An interrupted phase has no
        // final target, and partial transfer bytes are not observable here.
        const total = bytes.final + bytes.intermediate + bytes.unbound + bytes.duplicate
        if (total && final && !p.label.startsWith('mixed-'))
          row.unusedByteFraction = (bytes.unbound + bytes.duplicate) / total
        return row
      })
    }
  }
}

module.exports = {attachTileTrace}
