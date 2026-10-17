const {imageryDraws} = require('./imagery_draws')
const {textureKeyString: key} = require('../../sdk/js/core/terra_globe_common')
const {parentTextureTile, textureTileContains} = require('../../sdk/js/imagery/terra_texture_tiles')
const {ImageryPresentation} = require('../../sdk/js/imagery/terra_imagery_presentation')
const {availableImageryCut} = require('../../sdk/js/imagery/imagery_availability')

function imageryMembers(draws, children) {
  const members = new Set()
  for (const draw of draws) {
    const source = draw.sourceTexture || draw.texture
    for (const tile of children.values()) {
      if (textureTileContains(source, tile) || textureTileContains(tile, source)) {
        members.add(draw.geometryKey); break
      }
    }
  }
  return members
}

// Price the SAME canonical footprint display will use after a complete image
// group arrives. Readiness here is metadata, never a fake cache entry or GL
// handle. This private presentation cannot alter the submitted blend states.
function imageryCandidate(renderer, children) {
  const store = renderer.textures
  const ready = id => children.has(id) || store.gpuReady(id)
  const availableKeys = availableImageryCut(store.currentRoots, store.resourceGroups(), store.availableKeys, {
    ready, failed: id => store.failed.has(id), required: id => store.requiresResident(id), direct: store.directTargets})
  const resolve = tile => {
    for (let parent = tile; parent; parent = parentTextureTile(parent)) {
      const id = key(parent)
      if (ready(id) && (availableKeys.has(id) || renderer.presentedTextures.has(id))) return parent
    }
    return null
  }
  const view = {
    targetDesired: store.targetDesired, admissionBlocked: store.admissionBlocked,
    blockedByCapacity: store.blockedByCapacity, availableKeys,
    cache: {has: id => children.has(id) || store.cache.has(id)}, gpuReady: ready,
    get: tile => ({resolvedTile: resolve(tile)}),
    presentationTileFor(tile) {
      const resolved = resolve(tile)
      if (resolved) return resolved
      for (let parent = parentTextureTile(tile); parent; parent = parentTextureTile(tile)) tile = parent
      return tile
    }
  }
  const presentation = new ImageryPresentation(renderer.presentation.duration)
  presentation.cells = renderer.presentation.cells
  presentation.beginFrame(0)
  const draws = imageryDraws(renderer, renderer.renderDraws, view, presentation,
    new Map(renderer.capacityHandover || []), true, imageryMembers(renderer.renderDraws, children))
  const meshes = new Set(draws.filter(draw => draw.imageryTarget && children.has(key(draw.imageryTarget)))
    .map(draw => draw.geometryKey))
  // A mesh switches only when its complete UV footprint is ready. Include its
  // unchanged cells too; they are borrowed, not allocated or charged twice.
  return draws.filter(draw => meshes.has(draw.geometryKey))
}

module.exports = {imageryCandidate, imageryMembers}
