const assert = require('assert')
const { FrameCoordinator } = require('../../sdk/js/runtime/frame_coordinator')
const { TimingSeries } = require('../../sdk/js/diagnostics/timing')

function host() {
  let now = 0, next = 0
  const frames = new Map(), draws = []
  const clock = new FrameCoordinator({
    now: () => now,
    requestFrame(callback) { const id = ++next; frames.set(id, callback); return id },
    cancelFrame(id) { frames.delete(id) },
    render() { draws.push(now); return true }
  })
  return { clock, frames, draws, advance(ms) { now += ms },
    frame(ms = 16) {
      now += ms
      const pending = Array.from(frames.values()); frames.clear()
      pending.forEach(callback => callback(now))
    } }
}

async function main() {
  const series = new TimingSeries(4)
  for (const time of [1, 2, 3, 100, 5, 6]) series.record(time)
  const stats = series.snapshot(0, true)
  assert.strictEqual(stats.count, 6)
  assert.strictEqual(stats.windowCount, 4)
  assert.strictEqual(stats.p50Ms, 5)
  assert.strictEqual(stats.p95Ms, 100)
  assert.strictEqual(stats.over50Ms, 1)
  series.record(NaN); series.record(-1)
  assert.strictEqual(series.count, 6)
  for (let i = 0; i < 10000; ++i) series.record(2)
  assert.strictEqual(series.samples.byteLength, 32, 'A long session must not grow the metric working set')
  assert.strictEqual(series.snapshot(1000).p99Ms, 2, 'Recent percentiles must age out an old stall')
  assert.strictEqual(series.maximumMs, 100, 'Lifetime evidence of the stall remains available')

  const h = host(), order = []
  h.clock.request('input', () => { order.push('input'); h.clock.markCamera(); h.clock.invalidate() })
  h.clock.request('animation', () => order.push('animation'))
  h.clock.invalidate(); h.clock.invalidate()
  h.clock.afterFrame('terrain', () => order.push('obsolete'))
  h.clock.afterFrame('terrain', () => order.push('latest terrain'))
  assert.strictEqual(h.frames.size, 1, 'All users share one host display callback')
  h.frame()
  assert.deepStrictEqual(order, ['animation', 'input'])
  assert.strictEqual(h.draws.length, 1, 'Input and camera presentation must use the same frame')
  assert.strictEqual(h.clock.snapshot(true).cameraToSubmit.count, 1)
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.deepStrictEqual(order, ['animation', 'input', 'latest terrain'])
  assert.strictEqual(h.frames.size, 0, 'An idle coordinator must not poll')

  const advance = () => {
    h.clock.invalidate()
    h.clock.request('animation', () => h.clock.invalidate())
  }
  h.clock.request('animation', advance)
  h.frame(16)
  h.frame(350)
  assert.strictEqual(h.clock.snapshot(true).continuousInterval.lastMs, 350,
    'A stall above 250ms must not disappear from the active-frame statistics')
  h.clock.invalidate(); h.frame(10000)
  assert.strictEqual(h.clock.snapshot(true).continuousInterval.lastMs, 350,
    'An idle interval must not be counted as an animation stall')

  const id = h.clock.request('input', () => { throw new Error('cancelled callback ran') })
  h.clock.cancel(id)
  h.clock.afterFrame('data', () => order.push('resumed work'))
  const late = Array.from(h.frames.values())[0]
  h.clock.setPaused(true)
  late()
  assert.strictEqual(h.frames.size, 0)
  h.clock.setPaused(false); h.frame()
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.strictEqual(order[order.length - 1], 'resumed work')

  h.clock.request('animation', () => { throw new Error('destroyed callback ran') })
  h.clock.afterFrame('destroyed', () => { throw new Error('destroyed work ran') })
  const detached = Array.from(h.frames.values())[0]
  h.clock.destroy(); detached()
  assert.strictEqual(h.frames.size, 0)
  assert.strictEqual(h.clock.snapshot().pendingWork, 0)
  console.log('Unified frame ordering, coalescing, pause/destroy and bounded percentile metrics passed')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
