'use strict'

// A public source id can be reused while an older cut is still on screen.
// Key credits by the token held by the cut, not by the requested source id.
const credits = new WeakMap()
const byPresentation = new WeakMap()
const empty = Object.freeze([])

function registerImageryCredits(token, source) {
  const base = source?.attribution
  credits.set(token, {names: typeof base === 'string' && base ? Object.freeze([base]) : empty,
    resolve: source?.getAttributions})
}

function displayedImageryCredits(cut, requested, presentation) {
  const source = credits.get(cut?.spec?.images || requested)
  if (!source?.resolve || !cut) return source?.names || empty
  const cached = presentation && byPresentation.get(presentation)
  if (cached?.source === source) return cached.names
  const keys = new Set()
  function collect(rows) {
    if (rows) for (const row of rows) {
      if (row?.textureKey && (row.mix !== 0 || !row.previousTextureKey)) keys.add(row.textureKey)
      if (row?.previousTextureKey && row.mix !== 1) keys.add(row.previousTextureKey)
    }
  }
  // A retained cut contains horizon patches beyond the current camera.
  // Only the renderer's submitted list reflects its latest culling pass.
  for (const draw of cut.visible || cut.resolved || []) {
    if (!cut.visible && draw.visible === false) continue
    if (draw.subtiles) collect(draw.subtiles)
    else {
      collect(draw.bindings)
      if (draw.mix !== 1) collect(draw.previous)
    }
  }
  const tiles = []
  for (const key of keys) {
    const fields = key.split('/')
    if (fields[0] === 'imagery' && fields.length === 5)
      tiles.push({level: +fields[2], row: +fields[3], column: +fields[4]})
  }
  const names = Object.freeze(Array.from(source.resolve(tiles)))
  if (presentation) byPresentation.set(presentation, {source, names})
  return names
}

module.exports = {registerImageryCredits, displayedImageryCredits}
