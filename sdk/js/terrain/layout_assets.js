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

function layoutKey(draw) {
  if (draw.uvPattern === 0xffffffff) return 'explicit/' + [draw.level, ...draw.id, draw.fragment, ...draw.anchor].join('/')
  if (!Number.isInteger(draw.uvPattern) || draw.uvPattern < 0 || draw.uvPattern > 7) throw Error('Invalid terrain UV pattern')
  return String(draw.uvPattern)
}

function explicitUV(pipeline, source, capture, draw) {
  if (draw.uvPattern !== 0xffffffff) throw Error('Shared terrain UV does not need sampling')
  const held = capture.retain()
  try {
    const handle = pipeline.requestCpuAsset({source, key: 'terrain/uv/' + layoutKey(draw), footprint: pipeline.core.uvQuote(),
      prepare() {
        const job = pipeline.core.sampleUV(held, draw.slot)
        return {cancel: job.cancel, promise: job.promise.then(({data}) => ({buffers: {uv: data}}))}
      }})
    handle.promise.then(() => held.release(), () => held.release())
    return handle
  } catch (error) { held.release(); throw error }
}

function planLayout(pipeline, source, shared, pattern, sampled = null) {
  const explicit = pattern === 0xffffffff
  if (explicit ? !sampled || !sampled.key.startsWith('terrain/uv/explicit/') :
      !Number.isInteger(pattern) || pattern < 0 || pattern > 7 || sampled) throw Error('Invalid terrain UV pattern')
  const name = explicit ? sampled.key.slice('terrain/uv/'.length) : String(pattern)
  return pipeline.requestCpuAsset({source, key: 'terrain/plan/' + name,
    footprint: planningQuote(explicit ? sampled.value.buffers.uv : shared.value.buffers['p' + pattern]),
    dependencies: explicit ? [shared, sampled] : [shared],
    *prepare([lease, uvLease]) {
      const buffers = lease.value.buffers
      return {buffers: {}, metadata: yield* planQuadrantLayoutSteps(uvLease ? uvLease.value.buffers.uv : buffers['p' + pattern], buffers.p4294967295)}
    }})
}

function buildLayout(pipeline, source, planned, pattern) {
  if (pattern === 0xffffffff ? !planned.key.startsWith('terrain/plan/explicit/') :
      !Number.isInteger(pattern) || pattern < 0 || pattern > 7 || planned.key !== 'terrain/plan/' + pattern)
    throw Error('Terrain layout pattern differs from its plan')
  return pipeline.requestCpuAsset({source, key: 'terrain/layout/' + planned.key.slice('terrain/plan/'.length),
    footprint: planned.value.metadata, dependencies: [planned],
    cacheWhileIdle: pattern !== 0xffffffff && pipeline.retainGeometry,
    *prepare([lease]) {
      const {triangles, splitTriangles, ...buffers} = yield* buildQuadrantLayoutSteps(lease.value.metadata)
      return {buffers, metadata: {triangles, splitTriangles}}
    }})
}

module.exports = {sharedTables, explicitUV, layoutKey, planLayout, buildLayout}
