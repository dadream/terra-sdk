'use strict'

const {planningQuote, planQuadrantLayoutSteps, buildQuadrantLayoutSteps} = require('./quadrant_mesh')

// Shared copies and generated layouts use the owning FramePipeline's credit
// and leases. These helpers own no scheduler, byte counters or hidden cache.
function sharedTables(pipeline, source) {
  const patterns = [0, 1, 2, 3, 4, 5, 6, 7, 0xffffffff], footprint = pipeline.core.sharedQuote(patterns)
  return pipeline.requestCpuAsset({source, key: 'terrain/shared', footprint, prepare() {
    const job = pipeline.core.sharedBuffers(patterns, footprint.workspaceBytes)
    return {cancel: () => job.cancel(), promise: job.promise.then(rows => {
      const buffers = {}
      for (const row of rows) buffers['p' + row.pattern] = row.data
      return {buffers}
    })}
  }})
}

function planLayout(pipeline, source, shared, pattern) {
  if (!Number.isInteger(pattern) || pattern < 0 || pattern > 7) throw Error('Invalid terrain UV pattern')
  return pipeline.requestCpuAsset({source, key: 'terrain/plan/' + pattern,
    footprint: planningQuote(shared.value.buffers['p' + pattern]), dependencies: [shared],
    *prepare([lease]) {
      const buffers = lease.value.buffers
      return {buffers: {}, metadata: yield* planQuadrantLayoutSteps(buffers['p' + pattern], buffers.p4294967295)}
    }})
}

function buildLayout(pipeline, source, planned, pattern) {
  if (!Number.isInteger(pattern) || pattern < 0 || pattern > 7) throw Error('Invalid terrain UV pattern')
  if (planned.key !== 'terrain/plan/' + pattern) throw Error('Terrain layout pattern differs from its plan')
  return pipeline.requestCpuAsset({source, key: 'terrain/layout/' + pattern,
    footprint: planned.value.metadata, dependencies: [planned],
    *prepare([lease]) {
      const {triangles, splitTriangles, ...buffers} = yield* buildQuadrantLayoutSteps(lease.value.metadata)
      return {buffers, metadata: {triangles, splitTriangles}}
    }})
}

module.exports = {sharedTables, planLayout, buildLayout}
