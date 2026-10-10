const assert = require('assert')
const scenarios = require('../../apps/site/demo/navigation_scenarios')

function fixture() {
  let now = 0, next = 0, view = { mode: 'globe', target: {longitudeDegrees: 0, latitudeDegrees: 0}, rangeMeters: 12000000 }
  const frames = new Map(), calls = []
  const signal = { aborted: false, callbacks: new Set(),
    addEventListener(type, callback) { this.callbacks.add(callback) },
    removeEventListener(type, callback) { this.callbacks.delete(callback) },
    abort() { this.aborted = true; for (const callback of this.callbacks) callback() } }
  const viewer = {
    camera: {
      getView() { return JSON.parse(JSON.stringify(view)) },
      setView(value) { view = value; calls.push('view') },
      cancelAnimation() { calls.push('cancel') },
      flyTo() { calls.push('flight') },
      startOrbit() { calls.push('orbit') }
    },
    diagnostics: { reset() { calls.push('reset') }, snapshot() { return { frames: next } } },
    getState() { return { radiusMeters: 6371000, datasetId: 'fixture', imageryId: 'fixture', view,
      budget: {physicalWidth: 640, physicalHeight: 360}, performance: {wasmMemoryBytes: 42},
      renderer: {draws: {submitted: 4}, textures: {bytes: 21}, quality: {missingCount: 0, targetMet: true, resolvedMaxPixelError: 1.2}} } }
  }
  return { viewer, frames, calls, signal, options: { durationMs: 500, signal,
    now: () => now, requestFrame(callback) { const id = ++next; frames.set(id, callback); return id },
    cancelFrame(id) { frames.delete(id) } },
    frame() { now += 100; const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(callback => callback(now)) } }
}

async function main() {
  for (const name of scenarios.names) {
    const f = fixture(), original = f.viewer.camera.getView()
    const pending = scenarios.run(f.viewer, name, f.options)
    for (let i = 0; i < 5; ++i) f.frame()
    const report = await pending
    assert.strictEqual(report.blankSamples, 0)
    assert.strictEqual(report.samples.length, 5)
    assert.strictEqual(report.maximumWasmBytes, 42)
    assert.strictEqual(report.durationMs, 500)
    assert.strictEqual(f.frames.size, 0)
    assert.strictEqual(f.signal.callbacks.size, 0)
    assert.deepStrictEqual(f.viewer.camera.getView(), original)
    assert(f.calls.includes('reset'))
    if (name === 'flight') assert(f.calls.includes('flight'))
    if (name === 'oblique') assert(f.calls.includes('orbit'))
  }
  const cancelled = fixture()
  const running = scenarios.run(cancelled.viewer, 'flight', cancelled.options)
  await assert.rejects(scenarios.run(cancelled.viewer, 'flight', cancelled.options), /already running/)
  cancelled.signal.abort()
  await assert.rejects(running, /cancelled/)
  assert.strictEqual(cancelled.frames.size, 0)
  assert.strictEqual(cancelled.signal.callbacks.size, 0)
  const failed = fixture()
  const failure = scenarios.run(failed.viewer, 'roam', failed.options)
  failed.viewer.getState = () => { throw new Error('Injected snapshot failure') }
  failed.frame()
  await assert.rejects(failure, /Injected snapshot failure/)
  assert.strictEqual(failed.frames.size, 0)
  assert.strictEqual(failed.signal.callbacks.size, 0)
  console.log('Public navigation trajectories, bounded sampling, cancellation and failure cleanup passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
