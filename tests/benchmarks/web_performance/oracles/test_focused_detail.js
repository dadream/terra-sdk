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

// A current dynamic cut can draw several textures in a single quadrant.
// Preserve the benchmark's PNG channel order and bottom-to-top row flip.
{
  const visible = [{subtiles:[{},{}]}]
  const cut = {spec:{dynamicBindings:true, revision:8}, visible}
  const pipeline = {renderHAL:{gl:{drawingBufferWidth:2,drawingBufferHeight:2}},displayedCut:cut}
  const input = {pipeline,imageryVersion:6,frame:{logDepth:1}}
  let pixels, wrongSource=0
  global.document = {createElement:() => ({toDataURL:() => 'mask',
    getContext:() => ({createImageData:() => ({data:new Uint8Array(16)}), putImageData:im => {pixels=im.data}})})}
  window.panQualityOracle = (owner, frame, committed, withMap) => {
    assert.equal(owner,input)
    assert.equal(frame.draws,visible)
    assert.equal(frame.logDepth,1)
    assert(!committed && withMap)
    return {all:{wrongSource},levelMap:Uint8Array.of(10,8,1,255, 10,9,1,255, 0,0,0,0, 10,1,1,255)}
  }
  const observe = () => window.coverageMask(input)
  assert.throws(observe,/Missing submitted/)
  pipeline.lastPaintedCut=cut
  assert.deepEqual(observe(),{source:6,revision:8,histogram:{0:1,7:1,8:1},png:'mask'})
  assert.deepEqual([...pixels],[0,0,0,255, 1,7,255,255, 8,7,255,255, 9,7,255,255])
  wrongSource=1
  assert.throws(observe,/another imagery source/)
  delete global.document
  delete window.panQualityOracle
}
