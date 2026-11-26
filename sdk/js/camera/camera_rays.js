const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const subtract = (a, b) => a.map((v, i) => v - b[i])
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = a => { const n = Math.hypot(...a); return a.map(v => v / n) }

function cameraRay(snapshot, x, y, width, height, fov) {
  const v = snapshot.viewMatrix, t = Math.tan(fov / 2)
  const local = [(2 * x / width - 1) * t * width / height,
    (1 - 2 * y / height) * t, -1]
  return { origin: snapshot.cameraPosition, direction: unit([0, 1, 2].map(i =>
    v[i] * local[0] + v[4 + i] * local[1] + v[8 + i] * local[2])) }
}

function sphereHit(ray, radius) {
  const b = dot(ray.origin, ray.direction), c = dot(ray.origin, ray.origin) - radius * radius
  const d = b * b - c
  if (d < 0) return null
  const distance = -b - Math.sqrt(d)
  return distance >= 0 ? ray.origin.map((v, i) => v + distance * ray.direction[i]) : null
}

function rotateBetween(point, from, to) {
  const a = unit(from), b = unit(to), axis = cross(a, b), c = dot(a, b)
  if (c < -0.999999) return null
  const first = cross(axis, point), second = cross(axis, first)
  return point.map((v, i) => v + first[i] + second[i] / (1 + c))
}

module.exports = {dot, subtract, cameraRay, sphereHit, rotateBetween}
