// A native boundary proof authorizes mixing only its exact immutable old/new cut.
// Coverage roots are separate fallback owners and are never replacement members.
function surfaceIds(draws) {
  return Array.from(new Set(draws.filter(draw => !(draw.flags & 1))
    .map(draw => draw.resourceId))).sort((a, b) => a - b)
}

function bindReplacementPlan(proof, before, after) {
  if (!proof || !Array.isArray(proof.groups)) return null
  const maps = [before, after].map(surface => new Map(surface.draws
    .filter(draw => !(draw.flags & 1)).map(draw => [draw.resourceId, draw])))
  const seen = [new Set(), new Set()], result = []
  for (const group of proof.groups) {
    const bound = {before: [], after: []}
    for (const [side, name] of ['before', 'after'].entries()) {
      if (!Array.isArray(group[name])) return null
      for (const id of group[name]) {
        if (!Number.isInteger(id) || !maps[side].has(id) || seen[side].has(id)) return null
        seen[side].add(id); bound[name].push(maps[side].get(id))
      }
    }
    if (!bound.before.length && !bound.after.length) return null
    result.push(bound)
  }
  return maps.every((map, i) => map.size === seen[i].size) ? result : null
}

module.exports = {surfaceIds, bindReplacementPlan}
