'use strict'

// Compare CPU imagery plans on already captured GPU geometry. Synthetic cache,
// fault and budget conditions exercise selection branches without any requests.
const assert = require('assert')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const {frozenCut} = require('./texture_density')
const manifest = require('../../../../testdata/miniprogram/lightweight_terrain/records.json').manifest

const [baseline, candidate, geometry, ...phases] = process.argv.slice(2)
if (!baseline || !candidate || !geometry || !phases.length)
  throw Error('Usage: node compare_surface_plans.js BASELINE_CHECKOUT CANDIDATE_CHECKOUT GEOMETRY_DIR PHASE [PHASE ...]')

const roots = new Set(['0/0/0', '0/0/1'])
const digest = value => crypto.createHash('sha256').update(value).digest('hex')
function implementation(root) {
  const file = path.resolve(root, 'sdk/js/terrain/terrain_scene.js')
  return {scene: require(file).TerrainScene, sourceSha256: digest(fs.readFileSync(file)),
    geometryQuote: require(path.resolve(root, 'adapters/wasm/lightweight/core_contract')).geometryQuote,
    projection: require(path.resolve(root, 'sdk/js/terrain/imagery_error')).prepareImageryProjection}
}
const versions = [implementation(baseline), implementation(candidate)]

function measurePlan(version, frozen, layouts, metrics, options = {}) {
  const {fine = true, restricted = true, unavailable = new Set(), first = null,
    resident = roots, cap = 384, feedback = null} = options
  const {cut, snapshot} = frozen, adapter = Object.create(frozen.adapter)
  let bindCalls = 0, steps = 0
  adapter.bind = (...args) => {
    ++bindCalls
    return frozen.adapter.bind(...args)
  }
  const images = {id: 1}, view = cut.camera
  const scene = Object.assign(Object.create(version.scene.prototype), {
    adapter, snapshot, view, images, shaded: true, mipmaps: true, preferVisible: false,
    imageryProjection: version.projection && version.projection(snapshot, view), source: {id: 2},
    maximumTiles: cap, targetPixelError: 1.25, imageryVersion: 0, serial: 0,
    manifest: {radius: manifest.transform.radius}, maximumTileBytes: 65536,
    resolveTile: tile => 'fixture/' + [tile.level,tile.row,tile.column].join('/'),
    pipeline: {
      rootCut: {spec: {resources: []}}, displayedCut: {spec: {images, tiles: resident}},
      maximumGeometryBytes: 64*2**20, maximumTextureBytes: 136*2**20, maximumGpuBytes: 168*2**20,
      core: {geometryQuote: (layout, shading) => version.geometryQuote(manifest.patch_dim, layout, true, shading)},
      geometryMetric: (source, key) => metrics.get(key)
    }
  })
  const iterator = scene.build(cut, layouts, false, 1, fine, unavailable, first, restricted, cap, 1.25, feedback)
  let result
  do { result = iterator.next(); ++steps } while (!result.done)
  const plan = result.value
  // Preserve draw and resource order, quadrant UVs, prior texture bindings,
  // allocation quotes, request descriptions and quality flags.
  const contents = {
    resources: plan.resources.map(r => [r.key,r.bytes,r.workspaceBytes,r.imageRequest]),
    draws: plan.draws, tiles: [...plan.tiles], fade: plan.fade, error: plan.imageryError,
    tileLimited: plan.tileLimited, sourceLimited: plan.sourceLimited
  }
  const bindingValues = new Set()
  for (const draw of plan.draws) {
    for (const binding of draw.bindings) bindingValues.add(binding)
    if (draw.previous) for (const binding of draw.previous) bindingValues.add(binding)
  }
  return {digest: digest(JSON.stringify(contents)), bindCalls, bindingValues: bindingValues.size,
    steps, tiles: plan.tiles, draws: plan.draws.length}
}

function compare(phase) {
  const frozen = frozenCut(geometry, phase), {array, cut, index} = frozen
  const layouts = new Map()
  for (const [key, row] of Object.entries(index.layouts)) {
    const buffers = Object.fromEntries(Object.entries(row).map(([field, id]) => [field, array(id)]))
    layouts.set(key, {value: {buffers}})
  }
  const metrics = new Map(cut.draws.map(d => [d.positionKey, array('metric/' + d.positionKey)]))
  const measure = (version, options) => measurePlan(version, frozen, layouts, metrics, options)
  const ids = [...measure(versions[0]).tiles].filter(key => !roots.has(key))
  const resident = new Set([...roots, ...ids.filter((_,i) => i%3 === 0)])
  const slotCount = cut.draws.reduce((n, draw) => Math.max(n, draw.slot + 1), 0)
  const modes = [
    ['coarse', {fine: false}], ['final', {}], ['focused', {first: new Set(ids.slice(0,6))}],
    ['missing', {unavailable: new Set(ids.slice(0,3))}], ['restricted budget', {cap: 24}],
    ['all geometry', {restricted: false}], ['fixed feedback', {feedback: {errors: new Float64Array(4*slotCount).fill(8)}}]
  ]
  return modes.map(([mode, parameters]) => {
    const options = {...parameters, resident}
    const [before, after] = versions.map(v => measure(v, options))
    assert.strictEqual(after.digest, before.digest, phase + ' ' + mode + ' imagery plans differ')
    return {phase, mode, geometry: index.sha256, draws: after.draws, tiles: after.tiles.size,
      planSha256: after.digest, baselineBindCalls: before.bindCalls, candidateBindCalls: after.bindCalls,
      baselineBindingValues: before.bindingValues, candidateBindingValues: after.bindingValues,
      baselineSteps: before.steps, candidateSteps: after.steps}
  })
}

console.log(JSON.stringify({baselineSource: versions[0].sourceSha256, candidateSource: versions[1].sourceSha256,
  cases: phases.flatMap(compare)}, null, 2))
