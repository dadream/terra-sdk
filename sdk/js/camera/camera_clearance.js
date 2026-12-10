'use strict'

const {cameraSnapshot} = require('./terra_camera_snapshot')
const {groundEye} = require('../terrain/ground_points')

// Same cylindrical grid as frame::height_query_grid. A certificate owns
// one terminal CBDAM triangle, not its entire longitude/latitude rectangle.
function gridPoint(longitude, latitude) {
  const g = 2 ** 28, h = g / 2, y = latitude * g / 90
  if (longitude < -90) return [-h + (longitude + 180) * g / 90, y, h]
  if (longitude < 0) return [h, y, h - (longitude + 90) * g / 90]
  if (longitude < 90) return [h - longitude * g / 90, y, -h]
  return [-h, y, -h + (longitude - 90) * g / 90]
}

const subtract = (a, b) => a.map((x, i) => x - b[i])
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0)
function containsTerminalRegion(region, longitude, latitude) {
  if (!region || !Number.isFinite(region.maximumMeters) || !Array.isArray(region.corners) ||
      region.corners.length !== 3 || !region.corners.every(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite))) return false
  const [a, b, c] = region.corners, ab = subtract(b, a), ac = subtract(c, a)
  const ap = subtract(gridPoint(longitude, latitude), a)
  const aa = dot(ab, ab), cc = dot(ac, ac), bc = dot(ab, ac), determinant = aa * cc - bc * bc
  if (!(determinant > 0)) return false
  const u = (cc * dot(ap, ab) - bc * dot(ap, ac)) / determinant
  const v = (aa * dot(ap, ac) - bc * dot(ap, ab)) / determinant
  return u >= -1e-10 && v >= -1e-10 && u + v <= 1 + 1e-10 &&
    ap.every((p, i) => Math.abs(p - u * ab[i] - v * ac[i]) <= 1e-5)
}

// Preserve the orbit pivot and solve the actual radial eye altitude.
// Changing pivot elevation instead simulates zoom in the public range
// while the eye and ground projection never move.
function raiseEye(camera, radius, height) {
  if (camera.model === 'eye') {
    camera.targetHeightMeters = Math.max(camera.targetHeightMeters, height)
    return
  }
  const a = radius + camera.targetHeightMeters, r = radius + height
  if (r <= a) return
  const cosine = Math.cos(camera.tiltRadians)
  const denominator = Math.sqrt(Math.max(0, r*r - a*a*(1-cosine*cosine))) + a*cosine
  if (denominator > 0)
    camera.distance = Math.max(camera.distance, (r-a)*(r+a)/denominator)
}

// An orientation gesture spends tilt, not zoom distance, to satisfy an
// eye altitude constraint. Return false only when even top-down at the
// requested distance cannot reach that altitude.
function limitOrbitTilt(camera, radius, height) {
  if (camera.model === 'eye' || !(camera.distance > 0)) return false
  const a = radius + camera.targetHeightMeters, d = camera.distance, r = radius + height
  if (!(a > 0)) return false
  const cosine = ((r-a)*(r+a)-d*d)/(2*a*d)
  if (cosine > 1 + 1e-12) return false
  const limit = Math.acos(Math.max(-1, Math.min(1, cosine)))
  camera.tiltRadians = Math.max(camera.tiltRadians, -limit)
  return true
}

function samePose(a, b) {
  return !!a && !!b && ['model','longitudeDegrees','latitudeDegrees','x','y',
    'targetHeightMeters','distance','yawRadians','tiltRadians'].every(key => a[key] === b[key])
}
function evaluatedCamera(manifest, camera, viewport) {
  const snapshot = cameraSnapshot(manifest, camera, viewport)
  return {...groundEye(snapshot, Math.fround(manifest.radius)), snapshot}
}

// Resident sampling consumes only this abort-signal contract. Keep
// cancellation platform-neutral (no DOM dependency in the SDK).
function clearanceCancellation() {
  const listeners = new Set(), signal = {aborted: false,
    addEventListener(type, listener) { if (type === 'abort') listeners.add(listener) },
    removeEventListener(type, listener) { if (type === 'abort') listeners.delete(listener) }}
  return {signal, abort() {
    if (signal.aborted) return
    signal.aborted = true
    for (const listener of listeners) listener()
    listeners.clear()
  }}
}

module.exports = {containsTerminalRegion, raiseEye, limitOrbitTilt, samePose, evaluatedCamera, clearanceCancellation}
