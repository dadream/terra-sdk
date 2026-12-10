'use strict'

const assert = require('assert')
const {FrameCoordinator} = require('../../sdk/js/runtime/frame_coordinator')
const {TerrainScene} = require('../../sdk/js/terrain/terrain_scene')

function display() {
  let now = 0, visibleAt = 0, id = 0
  const requests = new Map(), draws = []
  const coordinator = new FrameCoordinator({now:() => now, displayTime:() => visibleAt,
    cameraPreviewBudgetMs:8,
    requestFrame(cb) { requests.set(++id,cb); return id },
    cancelFrame(handle) { requests.delete(handle) },
    render() { draws.push({begin:now, displayAt:visibleAt}); now += .4; return true }})
  function frame(at) {
    now = visibleAt = at
    const callbacks = [...requests.values()]
    requests.clear()
    for (const cb of callbacks) cb()
  }
  coordinator.invalidate(); frame(100)
  return {coordinator, draws, frame, setClock(t) { now=t }}
}

async function verifyPresentations() {
  const good = display()
  const clock = good.coordinator
  good.setClock(101.1)
  clock.invalidate()
  clock.submitCameraPreview(() => true)
  await Promise.resolve()
  assert.deepEqual(good.draws.map(x => x.begin),[100,101.1],
    'Ready resident imagery should draw within the current display budget')
  clock.invalidate()
  clock.submitCameraPreview(() => true)
  await Promise.resolve()
  assert.equal(good.draws.length,2,'At most one ready cut may use the current display interval')
  good.frame(116.7)
  assert.equal(good.draws.length,3)
  clock.destroy()
  for (const mode of ['camera','late','cancelled','input']) {
    const host = display(), coordinator = host.coordinator
    let active = true
    host.setClock(mode==='late'?108.1:101.1)
    if (mode==='input') coordinator.request('input',() => assert.equal(host.draws.length,1))
    coordinator.invalidate()
    if (mode==='camera') coordinator.submitCameraPreview()
    else coordinator.submitCameraPreview(() => active)
    if (mode==='cancelled') active=false
    await Promise.resolve()
    assert.equal(host.draws.length,1,mode+' should use the normal display callback')
    host.frame(116.7)
    assert.equal(host.draws.length,2)
    coordinator.destroy()
  }
}

function verifyReadyCut() {
  const geometry = [{slot:1}], images = {}, version = 17
  const shown = {images, draws:[{}], groundCapture:{draws:geometry}}
  const spec = {...shown, viewVersion:version, camera:{yaw:.7}}
  const stage = {state:'ready', admission:{missingCount:0}, spec}
  const scene = Object.assign(Object.create(TerrainScene.prototype), {
    manifest:{radius:1}, preferVisible:true, images, navigation:{version}, frameTask:null,
    frame:{viewVersion:null,reusesProjection:(value,building) => value===spec&&building},
    pipeline:{displayedCut:{spec:shown},surfaceStage:stage},
    requestPresentation: callback => { scene.resumeReadyDraw=callback }
  })
  scene.scheduleFrame(true)
  assert.equal(scene.resumeReadyDraw(),true)
  scene.pipeline.surfaceStage=null
  assert.equal(scene.resumeReadyDraw(),false)
  scene.pipeline.surfaceStage=stage
  const patches = [
    [{...stage,admission:{missingCount:1}},'unfunded texture'],
    [{...stage,state:'preparing'},'pending physical work'],
    [{...stage,spec:{...spec,images:{}}},'other source'],
    [{...stage,spec:{...spec,groundCapture:{draws:[]}}},'different geometry'],
    [{...stage,spec:{...spec,fade:true}},'active blend'],
    [{...stage,spec:{...spec,viewVersion:version+1}},'different view']
  ]
  for (const [candidate,label] of patches) assert(!scene.canSubmitResidentCut(candidate),label)
}

module.exports = async function verifyResidentSurfaceSubmit() {
  await verifyPresentations()
  verifyReadyCut()
  console.log('Resident cut submission, frame budget, input order and stage replacement passed')
}
