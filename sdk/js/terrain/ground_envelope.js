'use strict'

// Bounds are declarations of the data producer. A horizontal sample spacing
// or a coarse fragment maximum alone cannot bound unknown wavelet residuals.
function groundEnvelope(manifest, coordinate, sample) {
  const declaration = manifest.heightSafety
  const unknown = {status: 'unknown', upperMeters: null}
  if (!declaration || !manifest.contentRevision || declaration.datasetId !== manifest.datasetId ||
      declaration.contentRevision !== manifest.contentRevision || !Array.isArray(declaration.bounds) ||
      declaration.bounds.length !== 4 || !declaration.bounds.every(Number.isFinite)) return unknown
  const [west, south, east, north] = declaration.bounds, [longitude, latitude] = coordinate
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || west < -180 || west > 180 || east < -180 || east > 180 ||
      south < -90 || north > 90 || south > north || latitude < south || latitude > north ||
      (west <= east ? longitude < west || longitude > east : longitude < west && longitude > east)) return unknown
  let upper = Number.isFinite(declaration.maximumHeightMeters) ? declaration.maximumHeightMeters : Infinity
  const bounds = declaration.descendantResidualMeters
  if (sample && sample.datasetId === manifest.datasetId && sample.contentRevision === manifest.contentRevision &&
      sample.longitude === longitude && sample.latitude === latitude && Array.isArray(bounds) &&
      Number.isInteger(sample.dataLevel) && sample.dataLevel >= 0 && sample.dataLevel < bounds.length &&
      Number.isFinite(bounds[sample.dataLevel]) && bounds[sample.dataLevel] >= 0 && Number.isFinite(sample.maximumMeters))
    upper = Math.min(upper, sample.maximumMeters + bounds[sample.dataLevel])
  if (!Number.isFinite(upper) || sample && Number.isFinite(sample.heightMeters) && sample.heightMeters > upper) return unknown
  return {status: 'bounded', upperMeters: upper, contentRevision: manifest.contentRevision}
}

function constrainDescent(previousHeight, proposedHeight, clearance, envelope) {
  if (![previousHeight, proposedHeight, clearance].every(Number.isFinite) || clearance < 0) throw Error('Invalid terrain clearance')
  if (envelope.status === 'bounded') return Math.max(proposedHeight, envelope.upperMeters + clearance)
  return Math.max(previousHeight, proposedHeight)
}

// Keep the last actual grab point for a grazing ray. Bound both the number
// of evaluations and the interval; an absent bracket never becomes a hit.
function groundIntersection(ray, interval, heightAt, radius, anchor) {
  if (!anchor || !anchor.every(Number.isFinite) || !Number.isFinite(radius) || radius <= 0) return null
  const point = t => ray.origin.map((x, i) => x + ray.direction[i] * t)
  const residual = t => {
    const p = point(t), height = heightAt(p)
    return Number.isFinite(height) ? Math.hypot(...p) - radius - height : NaN
  }
  if (interval && interval.length === 2 && interval[0] >= 0 && interval[1] > interval[0]) {
    let [lo, hi] = interval, low = residual(lo), high = residual(hi)
    if (low >= 0 && high <= 0) for (let i = 0; i < 5; ++i) {
      const t = low === high ? (lo + hi) / 2 : lo + (hi - lo) * low / (low - high), value = residual(t)
      if (!Number.isFinite(value)) break
      if (Math.abs(value) <= .01) return point(t)
      if (value > 0) { lo = t; low = value } else { hi = t; high = value }
    }
  }
  const d = ray.direction, o = ray.origin
  const a = d.reduce((sum, n) => sum + n * n, 0), b = d.reduce((sum, n, i) => sum + n * o[i], 0)
  const h = Math.hypot(...anchor), determinant = b * b - a * (o.reduce((sum, n) => sum + n * n, 0) - h * h)
  if (a > 0 && determinant >= 0) {
    const t = (-b - Math.sqrt(determinant)) / a
    if (t >= 0) return point(t)
  }
  return anchor.slice()
}

module.exports = {groundEnvelope, constrainDescent, groundIntersection}
