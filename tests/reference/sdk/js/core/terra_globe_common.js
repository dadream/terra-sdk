const common = require('../../../../../sdk/js/core/viewer_common')
const {invariant} = common
const {ResourceCache} = require('../resources/resource_cache')
const {terrainCapacityPolicy} = require('../resources/terrain_capacity_policy')

class RequestScheduler {
  constructor(maximumConcurrent) {
    this.maximumConcurrent = Math.max(1, maximumConcurrent || 1)
    this.active = new Map()
    this.queued = new Map()
    this.paused = false
    this.pumping = false
  }

  enqueue(key, start, priority, eligible) {
    const queued = {
      start,
      eligible,
      priority: Number.isFinite(Number(priority)) ? Number(priority) : 0
    }
    const active = this.active.get(key)
    if (active) {
      if (active.stale) active.restart = queued
      return
    }
    const existing = this.queued.get(key)
    if (existing) {
      this.queued.set(key, queued)
      return
    }
    this.queued.set(key, queued)
    this.pump()
  }

  cancelExcept(desired) {
    const wanted = desired || new Set()
    this.queued.forEach((value, key) => {
      if (!wanted.has(key)) {
        this.queued.delete(key)
      }
    })
    this.active.forEach((request, key) => {
      if (!wanted.has(key)) {
        request.restart = null
        if (request.stale) {
          return
        }
        request.stale = true
        if (typeof request.abort === 'function') {
          request.abort()
        }
      }
    })
  }

  clear() {
    this.cancelExcept(new Set())
    this.queued.clear()
  }

  pause() { this.paused = true; this.clear() }
  resume() { this.paused = false; this.pump() }

  stats() {
    return { active: this.active.size, queued: this.queued.size }
  }

  pump() {
    if (this.paused || this.pumping) return
    this.pumping = true
    try {
      while (!this.paused && this.active.size < this.maximumConcurrent && this.queued.size) {
        let key = null
        let next = null
        this.queued.forEach((candidate, candidateKey) => {
          // Dependencies can change after enqueueing. Wait for a real wake
          // without occupying a producer slot or polling failed admission.
          if (candidate.eligible && !candidate.eligible()) return
          if (!next || candidate.priority > next.priority) {
            key = candidateKey
            next = candidate
          }
        })
        if (!next) break
        this.queued.delete(key)
        // Starting a producer can enqueue work or cancel this request. Publish
        // its slot first so both actions observe the same current ownership.
        const request = {stale: false, abort: null, restart: null}
        this.active.set(key, request)
        let started
        try { started = next.start() }
        catch (error) {
          this.active.delete(key)
          if (request.restart) this.queued.set(key, request.restart)
          continue
        }
        request.abort = started && started.abort
        Promise.resolve(started && started.promise)
          .catch(() => undefined)
          .then(() => {
            this.active.delete(key)
            if (request.restart) this.queued.set(key, request.restart)
            this.pump()
          })
        if (request.stale && typeof request.abort === 'function') request.abort()
      }
    } finally { this.pumping = false }
  }

}

function terrainResourceBudget(dimension, budget, options) {
  invariant(Number.isInteger(dimension) && dimension > 0, 'Patch dimension is invalid')
  const vertexCount = (dimension + 1) * (dimension + 2) / 2
  const meshBytes = vertexCount * 5 * 4
  const workingBytes = Math.floor(budget.geometryCacheBytes / 2)
  // Native selection charges positions and unique UV layouts, including roots.
  // Topology has a separate safety limit; it is not a count of GPU meshes.
  invariant(workingBytes >= 32 * meshBytes, 'Terrain capacity cannot hold root coverage')
  const value = Object.assign({}, options)
  value.maximumNodeCount = value.maximumNodeCount > 0 ? value.maximumNodeCount : 65536
  value.meshBudgetBytes = workingBytes
  if (value.maximumMeshBytes === undefined)
    value.maximumMeshBytes = terrainCapacityPolicy(workingBytes).publicationBytes
  return value
}

module.exports = {...common, ResourceCache, RequestScheduler, terrainResourceBudget}
