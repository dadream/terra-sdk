// Resource readiness is independent of terrain publication and UV partitioning.
// Visible siblings become available together after upload; only the renderer's
// submitted presentation cut may decide that their predecessor can be released.
function availableImageryCut(roots, groups, previous, state) {
  const available = new Set()
  const resident = key => state.ready(key) && !state.failed(key)
  const rootsReady = roots.size > 0 && Array.from(roots.keys()).every(resident)
  if (!rootsReady) return available
  roots.forEach((tile, key) => available.add(key))
  groups.slice().sort((a, b) => a[1].values().next().value.level - b[1].values().next().value.level)
    .forEach(([parent, children]) => {
      if (!state.direct && !available.has(parent)) return
      const logical = key => previous.has(key) && !state.required(key)
      if (!Array.from(children.keys()).every(key => resident(key) || logical(key) ||
          state.direct && state.failed(key))) return
      children.forEach((tile, key) => {
        if (resident(key) || logical(key)) available.add(key)
      })
    })
  return available
}

module.exports = { availableImageryCut }
