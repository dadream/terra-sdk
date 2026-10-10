// Resource readiness is independent of terrain publication and UV partitioning.
// Visible siblings become available together after upload; only the renderer's
// submitted presentation cut may decide that their predecessor can be released.
function availableImageryCut(roots, groups, previous, state) {
  const available = new Set()
  const resident = key => state.ready(key) && !state.failed(key)
  roots.forEach((tile, key) => { if (resident(key)) available.add(key) })
  groups.slice().sort((a, b) => a[1].values().next().value.level - b[1].values().next().value.level)
    .forEach(([parent, children]) => {
      // Retrying a failed neighbour must not withdraw an uploaded, previously
      // admitted tile. New siblings still enter together when their work ends.
      children.forEach((tile, key) => { if (previous.has(key) && resident(key)) available.add(key) })
      if (!state.direct && !available.has(parent) && !state.failed(parent)) return
      const logical = key => previous.has(key) && !state.required(key)
      if (!Array.from(children.keys()).every(key => resident(key) || logical(key) ||
          state.failed(key))) return
      children.forEach((tile, key) => {
        if (resident(key) || logical(key)) available.add(key)
      })
    })
  return available
}

module.exports = { availableImageryCut }
