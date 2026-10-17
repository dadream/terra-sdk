const {textureKeyString: tileKey} = require('../../sdk/js/core/terra_globe_common')
const {textureTileContains, parentTextureTile, descendantTextureTile, textureCellTransform} = require('../../sdk/js/imagery/terra_texture_tiles')
const surfacePlan = require('../../sdk/js/terrain/terra_surface_plan')

// The canonical cell footprint used by both display and production planning.
// A prospective texture view changes readiness only; it owns no GPU resources
// and cannot publish presentation or queue UV production.
function imageryDraws(renderer, draws, textures, presentation, handover, prepare = true, members) {
  const currentCamera = renderer.plannedCameraVersion === renderer.cameraVersion
  const quality = renderer.current.imageryPlan && renderer.current.imageryPlan.quality
  const coarsening = currentCamera && quality && quality.coarsening
  if (!currentCamera) handover.clear()
  const finer = tile => Array.from(renderer.presentedTextures.values()).filter(child =>
    child.level > tile.level && textureTileContains(tile,child))
  handover.forEach((tile,key) => {
    if (!textures.targetDesired.has(key) || !finer(tile).length) handover.delete(key)
  })
  if (currentCamera && !handover.size && quality &&
      (textures.admissionBlocked.size || coarsening && textures.blockedByCapacity) &&
      (quality.planningComplete || coarsening)) {
    const groups = new Map()
    draws.forEach(draw => {
      const key = tileKey(draw.texture)
      if (!textures.targetDesired.has(key) || !renderer.measureDraw(draw).visible || !finer(draw.texture).length) return
      const fallback = textures.presentationTileFor(draw.texture)
      if (!textures.gpuReady(tileKey(fallback))) return
      const error = renderer.measureTextureDraw(draw,fallback.level)
      const previous = groups.get(key)
      groups.set(key,{tile:draw.texture,error:Math.max(error,previous ? previous.error : 0)})
    })
    const candidate = Array.from(groups.values()).filter(group => Number.isFinite(group.error))
      .sort((a,b)=>a.error-b.error)[0]
    // One local cell uses its ready ancestor to free slots for the demanded
    // cut. Keep the precision demand alive and pin old images until submission.
    if (candidate) handover.set(tileKey(candidate.tile),candidate.tile)
  }
  const branches = new Set()
  renderer.presentedTextures.forEach(tile => {
    if (!textures.cache.has(tileKey(tile))) return
    let parent = parentTextureTile(tile)
    while (parent) {
      branches.add(tileKey(parent))
      parent = parentTextureTile(parent)
    }
  })
  const result = []
  const visited = new Set()
  draws.forEach(draw => {
    if (!renderer.terrainBoundImagery && renderer.measureDraw(draw).visible === false) return
    const source = draw.sourceTexture || draw.texture
    const visit = tile => {
      const key = tileKey(tile)
      const drawKey = `${draw.geometryKey}:${key}`
      // Several requested leaves can resolve to the same ancestor. An already
      // accepted cell contributes nothing twice, even if this draw would reject
      // its footprint. Test that before repeating geometry/region intersection.
      // Only mark after acceptance below: rejection by one draw proves nothing
      // about another source footprint. This set belongs to this invocation.
      if (visited.has(drawKey)) return
      if (!textureTileContains(source, tile) && !textureTileContains(tile, source)) return
      const measured = renderer.measureDraw(draw)
      const t = textureCellTransform(source, tile)
      if (measured.hull && !surfacePlan.intersectsCell(measured.hull, -t.offsetX / t.scale,
        -t.offsetY / t.scale, (1 - t.offsetX) / t.scale, (1 - t.offsetY) / t.scale)) return
      const loU=-t.offsetX/t.scale,hiU=(1-t.offsetX)/t.scale
      const loV=-t.offsetY/t.scale,hiV=(1-t.offsetY)/t.scale
      if (!renderer.terrainBoundImagery && measured.regions && !measured.regions.some(region => {
        const b=region.uv
        return b.maximumU>loU && b.minimumU<hiU && b.maximumV>loV && b.minimumV<hiV
      })) return
      visited.add(drawKey)
      // Error only decides whether to retain an old descendant branch. Most
      // accepted cells have no such branch; pricing their requested footprint
      // can scan many projected regions and cannot change the result here.
      if (branches.has(key) && !handover.has(key)) {
        const exact = textures.availableKeys.has(key) && textures.cache.has(key)
        const coarseReady = currentCamera &&
          textures.gpuReady(key) && renderer.measureTextureDraw(draw, tile.level) <= (renderer.options.imageryPixelError || 1.25)
        const preserve = !(currentCamera && draw.imageryCapacityCoarsened && tile.level >= draw.texture.level) &&
          renderer.measureTextureDraw(draw, tile.level) > (renderer.options.imageryPixelError || 1.25) * 0.8
        if ((!exact || preserve) && !coarseReady) {
          for (let row = 0; row < 2; ++row) for (let column = 0; column < 2; ++column) {
            visit(descendantTextureTile(tile, 1, row, column))
          }
          return
        }
      }
      result.push(Object.assign({}, draw, {
        texture: tile, sourceTexture: source,
        imageryCellScale: t.scale,
        imageryCellOffsetX: t.offsetX,
        imageryCellOffsetY: t.offsetY,
        imageryClipCell: tile.level > source.level
      }))
    }
    visit(handover.has(tileKey(draw.texture)) ? draw.texture :
      textures.presentationTileFor(draw.texture))
  })
  if (!prepare) return result
  const cells = []
  const goals = new Map(result.map(draw => [draw, renderer.presentationBridges.find(goal =>
    textureTileContains(goal, draw.texture)) || textures.get(draw.texture, false).resolvedTile]))
  presentation.setGoals(Array.from(goals.values()).filter(Boolean))
  const footprints = new Map()
  for (const draw of result) {
    if (!goals.get(draw)) continue
    if (!footprints.has(draw.geometryKey)) footprints.set(draw.geometryKey, new Set())
    footprints.get(draw.geometryKey).add(tileKey(draw.texture))
  }
  result.forEach(draw => {
    // Local production uses the global goals above, including goals contributed
    // by other meshes, but only prepares the participating mesh footprints.
    if (members && !members.has(draw.geometryKey)) return
    // Ready fallbacks can overlap even though requested cells form a cut.
    // Expand each mesh's outer footprint once. Keep every goal above: cover()
    // still splits around finer ready images and unfinished old transitions.
    const footprint = footprints.get(draw.geometryKey)
    for (let tile = parentTextureTile(draw.texture); tile; tile = parentTextureTile(tile))
      if (footprint && footprint.has(tileKey(tile))) return
    const goal = goals.get(draw)
    if (!goal) { cells.push(draw); return }
    const source = draw.sourceTexture || draw.texture
    const geometry = renderer.geometry.get(draw.geometryKey)
    const intersects = tile => {
      if (!geometry) return true
      const t = textureCellTransform(source, tile)
      return surfacePlan.intersectsCell(geometry.model.hull,
        -t.offsetX / t.scale, -t.offsetY / t.scale,
        (1 - t.offsetX) / t.scale, (1 - t.offsetY) / t.scale)
    }
    presentation.cover(draw.texture, goal, (tile, target) => {
      const t = textureCellTransform(source, tile)
      const bridge = renderer.presentationBridges.find(goal => textureTileContains(goal, tile))
      cells.push(Object.assign({}, draw, {texture: tile, imageryTarget: target,
        imageryHandover: Boolean(bridge),
        imageryCellScale: t.scale, imageryCellOffsetX: t.offsetX,
        imageryCellOffsetY: t.offsetY, imageryClipCell: tile.level > source.level}))
    }, intersects)
  })
  return cells
}

module.exports = {imageryDraws}
