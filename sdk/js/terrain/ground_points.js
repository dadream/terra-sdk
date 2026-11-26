const {finiteNumber, invariant} = require('../core/viewer_common')

const dot = (a, b) => a.reduce((n, v, i) => n + v * b[i], 0)
const coordinate = unit => [Math.atan2(unit[0], unit[2]) * 180 / Math.PI,
  Math.asin(Math.max(-1, Math.min(1, unit[1]))) * 180 / Math.PI]
const same = (a, b) => a && b && a.u === b.u && a.v === b.v
const distance = (a, b, radius) => radius * Math.hypot(...a.unit.map((v, i) => v - b.unit[i]))

// Use the actual eye and projected viewing direction, not the orbit target.
// Great-circle projection also works across longitude seams and near poles.
function groundPoints(snapshot, radius, lookAheadMeters) {
  const length = Math.hypot(...snapshot.cameraPosition)
  const unit = snapshot.cameraPosition.map(v => v / length)
  const view = snapshot.viewMatrix
  const forward = [-view[8], -view[9], -view[10]]
  const radial = dot(unit, forward), tangent = forward.map((v, i) => v - radial * unit[i])
  const tangentLength = Math.hypot(...tangent), angle = lookAheadMeters / radius
  const ahead = tangentLength < 1e-8 ? unit : unit.map((v, i) =>
    v * Math.cos(angle) + tangent[i] / tangentLength * Math.sin(angle))
  const point = vector => { const [u, v] = coordinate(vector); return {u, v, unit: vector} }
  return {eyeHeightMeters: length - radius, eye: point(unit), front: point(ahead)}
}

function demandOptions(input = {}) {
  const options = {enabled: input.enabled !== false}
  for (const [name, fallback, maximum] of [['sampleSpacingMeters', 30, 10000],
    ['lookAheadMeters', 50, 10000], ['activationHeightMeters', 20000, 100000]]) {
    options[name] = finiteNumber(input[name] === undefined ? fallback : input[name], name)
    invariant(options[name] > 0 && options[name] <= maximum, 'Invalid terrain navigation ' + name)
  }
  return options
}

module.exports = {groundPoints, demandOptions, same, distance}
