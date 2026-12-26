'use strict'

const assert = require('assert')
const scenarios = require('../../apps/miniprogram/utils/lightweight_scenarios')
const MiB = 1024 * 1024

// Deterministic controller tests. No device, SDK release, or network calls.
function fixture() {
  let time = 0, view = {target: {}}, source = 'first', restored = 0, enabled = false
  const resources = {peakCpuBytes: 48 * MiB, peakGpuBytes: 42 * MiB, peakPhysicalInFlight: 3}
  const budget = {framebufferReservedBytes: 6 * MiB, devicePixelRatio: 1.75, terrainPixelError: 1.8}
  const viewer = {
    getStatus: () => ({budget, profile: 'mini', renderer: {draws: {submitted: 2}},
      scene: viewer.getSceneState(), imageryId: source, contextLost: false}),
    getSceneState: () => ({coverage: {available: true, current: true}}),
    camera: {getView: () => view, setView(next) { view = next }, flyTo([longitudeDegrees, latitudeDegrees]) {
      view = {target: {longitudeDegrees, latitudeDegrees}}
    }, getMotionState: () => ({mode: 'idle'}), cancelAnimation() {}, orbitBy() {}, panBy() {}},
    environment: {getAtmosphere: () => ({}), setAtmosphere() {}},
    imagery: {setSource(next) { source = next.id }},
    diagnostics: {reset() {}, snapshot: () => ({resources,
      frameCoordinator: {frame: {count: 30, p95Ms: 7, maximumMs: 12}}, privateValue: 'SENTINEL'})},
    interaction: {wheel() {}}, retryFailed() {}
  }
  const controller = scenarios.controller()
  const host = {
    now: () => time, center: () => ({x: 40, y: 40}), signal: controller.signal,
    frame(callback) { queueMicrotask(() => { time += 16; callback(time) }); return 1 },
    cancelFrame() {}, firstSource: {id: 'first'}, secondSource: {id: 'second'},
    async restoreContext() { ++restored },
    fault: {enable(value) { enabled = value }, stats: () => ({sequence: enabled ? 4 : 0, serverErrors: enabled ? 1 : 0})}
  }
  return {viewer, host, controller, budget, resources, restored: () => restored, enabled: () => enabled}
}

async function main() {
  const f = fixture(), reports = {}
  for (const name of scenarios.names) {
    const report = reports[name] = await scenarios.run(f.viewer, name, f.host)
    assert.strictEqual(report.scenario, name)
    assert.strictEqual(report.maximumManagedBytes, 96 * MiB)
    assert.strictEqual(report.status, 'completed')
    assert(report.frameTiming.count > 0)
  }
  assert.strictEqual(f.enabled(), false)
  assert.strictEqual(f.restored(), 1)
  assert.strictEqual(reports.S5.sourceSwitched, true)
  assert.strictEqual(f.viewer.getStatus().imageryId, 'first')
  await assert.rejects(scenarios.run(f.viewer, 'S5', {...f.host, secondSource: f.host.firstSource}), /alternate source/)
  f.resources.peakGpuBytes++
  await assert.rejects(scenarios.run(f.viewer, 'S6', f.host), /96 MiB/)
  f.resources.peakGpuBytes--
  f.budget.devicePixelRatio = 1.76
  await assert.rejects(scenarios.run(f.viewer, 'S6', f.host), /96 MiB/)
  f.budget.devicePixelRatio = 1.75
  f.host.fault.stats = () => ({sequence: 0})
  await assert.rejects(scenarios.run(f.viewer, 'S4', f.host), /terrain request/)
  assert(!f.enabled())
  const capture = await scenarios.finishCapture(f.viewer, {scenarios: reports, execution: 'direct',
    webAssembly: 'WXWebAssembly', terrainOrigin: 'https://terrain.example', imageryOrigin: 'https://host.example?key=SENTINEL',
    async destroy() {
      await Promise.resolve()
      Object.assign(f.resources, {cpuBytes: 0, gpuBytes: 0, physicalInFlight: 0,
        physicalDecodes: 0, sources: 0, coreDrained: true})
    }})
  assert.strictEqual(capture.cleanup.coreDrained, true)
  assert.strictEqual(capture.terrainOrigin, 'https://terrain.example')
  assert.strictEqual(capture.imageryOrigin, null)
  assert.deepStrictEqual(Object.keys(capture.scenarios), scenarios.names)
  assert(!JSON.stringify(capture).includes('SENTINEL'))

  const cancelled = fixture()
  const pending = scenarios.run(cancelled.viewer, 'S1', cancelled.host)
  cancelled.controller.abort()
  await assert.rejects(pending, /cancelled/)
  const injected = scenarios.faultControl(() => assert.fail('Unexpected network access'), fn => fn())
  injected.enable(true)
  const requests = Array.from({length: 3}, () => injected.request({responseType: 'arraybuffer', url: '/patches'}))
  assert.strictEqual(injected.stats().inFlight, 3)
  for (const request of requests) request.abort()
  const results = await Promise.all(requests.map(request => request.promise))
  assert.deepStrictEqual(results.map(item => item.statusCode), [500, 404, 404])
  assert.strictEqual(injected.stats().serverErrors, 1)
  assert.strictEqual(injected.stats().gatewayErrors, 1)
  assert.strictEqual(injected.stats().missingDetails, 1)
  assert.strictEqual(injected.stats().inFlight, 0)
  console.log('Lightweight S1–S6 contracts, cancellation, device capture and managed ceiling passed')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
