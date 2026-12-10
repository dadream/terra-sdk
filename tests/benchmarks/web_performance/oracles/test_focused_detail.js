'use strict'

const assert = require('node:assert/strict')
global.window = {}
require('../coverage.js')
const focusedDetailTexture = window.focusedDetailTexture

const source = {}
const coarse = {texture: 'imagery/2/0/0/0'}
const key = 'imagery/2/12/190/834'
const handle = {}
const slot = {bindings: [{texture: handle}], mix: 1}
const previous = [coarse]
const draw = {bindings: [{texture: key}], previous}
const spec = {images: source, draws: [draw]}
const rootSlot = {bindings: [{texture: {}}]}
const plan = {spec, resolved: [slot], visible: [rootSlot, slot], pinnedByName: new Map()}
const entry = {handle, state: 'resident', available: true, epoch: 3, pins: new Set([plan]),
  descriptor: {imageRequest: {source}}}
plan.pinnedByName.set(key, entry)
const scene = {images: source, imageryVersion: 2, pipeline: {displayedCut: plan, surfaceEpoch: 3}}

assert.equal(focusedDetailTexture(scene, 4), key)
assert.equal(focusedDetailTexture(scene, 13), null)
plan.visible = [rootSlot]
assert.equal(focusedDetailTexture(scene, 4), null)
plan.visible.push(slot)
slot.mix = 0.8
assert.equal(focusedDetailTexture(scene, 4), null)
slot.mix = 1
draw.previous = draw.bindings
assert.equal(focusedDetailTexture(scene, 4), null)
draw.previous = previous

scene.imageryVersion = 3
assert.equal(focusedDetailTexture(scene, 4), null)
scene.imageryVersion = 2
entry.descriptor.imageRequest.source = {}
assert.equal(focusedDetailTexture(scene, 4), null)
entry.descriptor.imageRequest.source = source
entry.pins.clear()
assert.equal(focusedDetailTexture(scene, 4), null)
entry.pins.add(plan)
entry.handle = {}
assert.equal(focusedDetailTexture(scene, 4), null)
entry.handle = handle
entry.epoch = 2
assert.equal(focusedDetailTexture(scene, 4), null)
entry.epoch = 3
assert.equal(focusedDetailTexture(scene, 4), key)
console.log('Focused imagery requires a current, submitted, pinned texture on the live GPU epoch')
