'use strict'
const assert = require('assert')
const status = require('../../apps/site/demo/viewer_status')

assert.strictEqual(status.distance(null), '—')
assert.strictEqual(status.distance(0), '0 米')
assert.strictEqual(status.distance(12345, true), '12.3 km')
assert.strictEqual(status.center({ mode: 'globe', target: {
  latitudeDegrees: -12.5, longitudeDegrees: 179.9999999
} }), '12°30′00.0″S 180°00′00.0″E')
assert.strictEqual(status.center({ mode: 'globe', position: { latitudeDegrees: 0, longitudeDegrees: -1 } }), '0°00′00.0″N 1°00′00.0″W')
assert.strictEqual(status.center({ mode: 'planar', target: { x: 12.34, y: -9.87 } }), '12.3, -9.9')
assert.strictEqual(status.center({ mode: 'globe', target: {} }), '—')

const planar = { mode: 'planar', rangeMeters: 1000, target: { x: 10, y: 20 } }
const projected = status.scale(planar, null, ([x, y]) => ({ x: x / 2, y: y / 2, visible: true }))
assert.strictEqual(projected.meters, 200)
assert.strictEqual(projected.pixels, 100)
assert.strictEqual(status.scale(planar, null, () => ({ x: 0, y: 0, visible: false })), null)
assert.strictEqual(status.scale(planar, null, () => { throw new Error('no frame') }), null)
assert.strictEqual(status.scale({ mode: 'globe', position: { longitudeDegrees: 0, latitudeDegrees: 0 } }, 6371000, () => {}), null)
const points = []
const globe = status.scale({ mode: 'globe', rangeMeters: 100000,
  target: { longitudeDegrees: 179.999, latitudeDegrees: 45, heightMeters: 100 }
}, 6371000, point => { points.push(point); return { x: points.length * 40, y: 0, visible: true } })
assert(globe && globe.meters > 0)
assert(points[1][0] >= -180 && points[1][0] <= 180)
assert(points[1][0] < 0, 'eastward projection should cross the date line')
assert.strictEqual(points[1][2], 100)
console.log('Map status formatting and projection-based scale passed')
