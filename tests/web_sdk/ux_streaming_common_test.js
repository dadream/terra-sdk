'use strict'

const assert = require('node:assert/strict')
const mouseSamples = require('./mouse_samples')
const {analyzeInputLatency, summarizeNetworkWindow, TARGET_GATES} = require('./ux_streaming_common')

const move = (type, x, at, pointerId = 1) => ({type, x, y: 0, at, pointerId})
const first = move('pointerrawupdate', 3, 7)
const second = move('pointerrawupdate', 5, 9)
const coalesced = move('pointermove', 5, 13)
const fallback = move('pointermove', 7, 20)
assert.deepEqual(mouseSamples([first, second, coalesced, fallback]), [first, second, fallback])
assert.deepEqual(mouseSamples([coalesced, fallback]), [coalesced, fallback])
assert.deepEqual(mouseSamples([second, move('pointerup', 5, 10), coalesced]), [second, coalesced])
assert.equal(mouseSamples([second, move('pointermove', 5, 13, 2)]).length, 2)

const label = 'zoom'
const input = analyzeInputLatency(
  [{label, type: 'wheel', trusted: true, input: 10, at: 40}],
  [{label, input: 10, at: 41, applied: 42}],
  [{label, at: 44}], label)
assert.equal(input.allTrusted, true)
assert.equal(input.dispatchMs.p95, 30)
assert.equal(input.queueMs.p95, 1)
assert.equal(input.applyAndSubmitMs.p95, 3)
assert.equal(input.eventToSubmitMs.p95, 4)
// Browser dispatch stays inside the end-to-end latency used by the gate.
assert.equal(input.flushToSubmitMs.p95, 34)

const request = {kind: 'imagery', label, status: 200, level: 10, startAt: 4, endAt: 12, durationMs: 8}
const {windows} = summarizeNetworkWindow([
  {...request, startAt: 2, endAt: 18, durationMs: 16},
  request,
  {...request, label: 'other', endAt: 19},
  {...request, aborted: true, endAt: 20},
  {...request, endAt: 21},
  {...request, kind: 'terrain', status: 404}
], label, 10, 20, [[1, 1, 3], [2, 4, 10], [4, 7, 12], [9, 10, 15], [17, 18, 21]])
assert.deepEqual(windows.imageryTransfers, {count: 3, peak: 2, occupiedMs: 16, packedMs: 8})
assert.deepEqual(windows.imagery, {
  completed: 2, firstStartMs: -8, lastStartMs: -6, p95EndMs: 8, lastEndMs: 8, afterLastMs: 2
})
assert.equal(windows.terrain, null)
const streamed = summarizeNetworkWindow([
  {...request, batch:4, origin:100, upstreamStart:0, upstreamEnd:6, bytes:6},
  {...request, batch:4, origin:100, upstreamStart:2, upstreamEnd:5, bytes:3},
  {...request, batch:5, origin:106, status:404, upstreamStart:0, upstreamEnd:2, bytes:0},
  {...request, batch:5, status:0, aborted:true, bytes:0}
], label, 10, 20)
assert.equal(streamed.imagery200, 2)
assert.equal(streamed.imageryAborted, 1)
assert.deepEqual(streamed.windows.batch, {requests:2, tiles:4, aborted:1, errors:1, bytes:9,
  failures:{404:1}, upstream:{count:3, peak:2, occupiedMs:11, packedMs:5.5}})
const failed = summarizeNetworkWindow([0, 502, 504, 504].map(status =>
  ({...request, status, batch:4, bytes:0})), label, 10, 20)
assert.deepEqual(failed.windows.batch.failures, {0:1, 502:1, 504:2})
assert.equal(TARGET_GATES.tiltHorizon.peakGpuGeometryMiBMax, 30)
assert.equal(TARGET_GATES.tiltHorizon.peakGpuTotalMiBMax, 240)
console.log('UX input timing, request windows and M3 GPU thresholds passed')
