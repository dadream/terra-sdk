'use strict'

const assert = require('node:assert/strict')
const {analyzeInputLatency, summarizeNetworkWindow, TARGET_GATES} = require('./ux_streaming_common')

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
assert.equal(TARGET_GATES.tiltHorizon.peakGpuGeometryMiBMax, 30)
assert.equal(TARGET_GATES.tiltHorizon.peakGpuTotalMiBMax, 240)
console.log('UX input timing, request windows and M3 GPU thresholds passed')
