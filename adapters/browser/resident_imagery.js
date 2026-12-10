'use strict'

const snapshots = new WeakMap()

function* sameOrder(previous, next) {
  if (previous.size !== next.size) return false
  const expected = previous.values()
  let checked = 0
  for (const id of next) {
    if (expected.next().value !== id) return false
    if (++checked % 32 === 0) yield
  }
  return true
}

// Inventory is not admission. Every resident domain can be considered for
// the new projection; only the resources it actually binds are charged by
// the surface ledger (including root, shown, and target ownership).
function* residentImagery(scene, displayed) {
  const p = scene.pipeline, entries = p.gpuTextureEntries
  if(!entries)return displayed
  const {images, imageryVersion} = scene, epoch = p.surfaceEpoch
  const prefix = 'imagery/' + imageryVersion + '/', cached = new Set()
  const scanLimit = entries.size
  let scanned = 0
  for (const entry of entries) {
    const d = entry.descriptor
    if (entry.available && entry.state === 'resident' && entry.epoch === epoch &&
        (d.imageRequest?.source === images || d.imageSource === images) && d.key.startsWith(prefix))
      cached.add(d.key.slice(prefix.length))
    if (++scanned >= scanLimit) break
    if (scanned % 32 === 0) yield
  }
  // Include displayed, optional covers, idle and just-completed stage
  // textures through their single physical ledger; no duplicate pin list.
  if (scene.images !== images || scene.imageryVersion !== imageryVersion || p.surfaceEpoch !== epoch) return null
  if (!cached.size) return null
  const previous = snapshots.get(scene)
  const same = previous && previous.images === images && previous.imageryVersion === imageryVersion &&
    previous.epoch === epoch && (yield* sameOrder(previous.tiles, cached))
  if (scene.images !== images || scene.imageryVersion !== imageryVersion || p.surfaceEpoch !== epoch) return null
  const snapshot = same ? previous : {images, imageryVersion, epoch, tiles:cached}
  // Only the adapter creates and retains this set. Consumers only read it.
  snapshots.set(scene, snapshot)
  return snapshot.tiles
}

residentImagery.isSnapshot = (scene, tiles) => {
  const snapshot = snapshots.get(scene)
  return !!snapshot && snapshot.tiles === tiles && snapshot.images === scene.images &&
    snapshot.imageryVersion === scene.imageryVersion && snapshot.epoch === scene.pipeline.surfaceEpoch
}

// The centre wave is useful when it replaces an overview. If the current
// geometry already shows detail at every selected focus tile, keep that cut
// visible while pricing its final replacement.
function* focusHasDetail(shown, desired, focus) {
  if (!shown || shown.images !== desired.images || shown.viewVersion !== desired.viewVersion ||
      shown.revision !== desired.revision || shown.draws.length !== desired.draws.length) return false
  const seen = new Set()
  for (let i = 0; i < desired.draws.length; ++i) {
    const draw = desired.draws[i], current = shown.draws[i]
    if (draw.slot !== current.slot || draw.positions !== current.positions) return false
    if (draw.visible) for (let q = 0; q < draw.bindings.length; ++q) {
      const key = draw.bindings[q].texture.split('/'), tile = key.slice(2).join('/')
      if (!focus.has(tile)) continue
      const old = current.bindings[q].texture.split('/')
      if (old[0] !== key[0] || old[1] !== key[1] || Number(old[2]) < Math.min(4, Number(key[2]))) return false
      seen.add(tile)
    }
    if (i % 32 === 31) yield
  }
  return seen.size === focus.size
}

module.exports = {residentImagery, focusHasDetail}
