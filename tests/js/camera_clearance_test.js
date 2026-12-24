'use strict'
const assert = require('node:assert/strict')
const {containsTerminalRegion, raiseEye, limitOrbitTilt, evaluatedCamera} = require('../../sdk/js/camera/camera_clearance')
const {overlapsProjection} = require('../../sdk/js/terrain/terrain_scene')
const {cameraSnapshot} = require('../../sdk/js/camera/terra_camera_snapshot')
const {PlanarViewCamera} = require('../../sdk/js/camera/view_camera')
const {LightweightViewerRuntime} = require('../../sdk/js/runtime/lightweight_viewer')

const radius = 6378000
const manifest = {radius, transform: 'cylindrical', datasetId: 'fixture',
  declaredMaximumDataLevel: 30}
const viewport = {width:880,height:517,fovRadians:Math.PI/6}
const g=2**28, h=g/2
const triangle={maximumMeters:800,corners:[[-h,0,-h],[-h,g,-h],[-h,0,h]]}
assert(containsTerminalRegion(triangle,110,20))
assert(!containsTerminalRegion(triangle,170,80), 'Bounding box alone is not a triangle proof')
assert(!containsTerminalRegion(triangle,-70,20), 'Opposite cylinder face must not match')
assert(!containsTerminalRegion({...triangle,maximumMeters:NaN},110,20))
const pose={model:'orbit',longitudeDegrees:116.5623,latitudeDegrees:40.7486,
  targetHeightMeters:0,distance:14000,tiltRadians:0,yawRadians:0}
{
  const globe = Object.assign(Object.create(LightweightViewerRuntime.prototype), {manifest, camera: {...pose}})
  const planar = Object.assign(new PlanarViewCamera(), {
    manifest: {transform:'planar', radius:0, minimumU:-200, maximumU:200, minimumV:-90, maximumV:90},
    options: {}, budget: {physicalWidth:880, physicalHeight:517}, fovRadians:viewport.fovRadians,
    defaultTiltRadians:-Math.PI/4, refresh() {}, panGround() {return false}
  })
  const view = {rangeMeters:100, headingDegrees:540, tiltDegrees:0}
  for (const camera of [globe, planar]) {
    const flat = camera === planar
    const target = x => flat ? {x, y:90} : {longitudeDegrees:x, latitudeDegrees:90}
    const from = camera.normalizeView({...view, target:target(179)})
    const to = camera.normalizeView({...view, target:{...target(-179), heightMeters:10}})
    const midway = camera.interpolateView(from, to, .5, 0)
    assert.deepEqual(midway.target, {...target(flat ? 0 : 180), heightMeters:5})
    assert.equal(midway.headingDegrees, -180)
    assert.throws(() => camera.normalizeView({...from, headingDegrees:NaN, tiltDegrees:90}),
      flat ? /View tilt is outside/ : /View heading must be finite/)
    if (flat) planar.reset()
    camera.assignView(midway)
    if (!flat) globe.camera = globe.requestedCamera
    assert.deepEqual(camera.getView(), midway)
  }
  assert.throws(() => planar.normalizeView({schema:'terra.eye-view.v1'}), /schema is unsupported/)
  planar.applyPanPixels(10, 0)
  assert(planar.camera.x > 0)
  planar.reset()
  assert.deepEqual(planar.getView().target, {x:0, y:0, heightMeters:0})
}
for(const tilt of [0,-Math.PI/4,-80*Math.PI/180]){
  const camera={...pose,distance:100,tiltRadians:tilt,targetHeightMeters:1000}
  raiseEye(camera,radius,2500)
  assert.equal(camera.targetHeightMeters,1000)
  assert(Math.abs(evaluatedCamera(manifest,camera,viewport).eyeHeightMeters-2500)<1e-6)
}
const eye={...pose,model:'eye',distance:0,targetHeightMeters:100}
raiseEye(eye,radius,802)
assert.equal(eye.targetHeightMeters,802)
assert.equal(eye.distance,0)
const old={width:880,height:517,verticalFov:Math.PI/6,model:0,longitude:116.5623,
  latitude:40.7486,range:14000,targetHeight:0,tilt:0,yaw:0}
function snapshot(p) {
  return cameraSnapshot(manifest,{...pose,distance:p.range,targetHeightMeters:p.targetHeight,
    longitudeDegrees:p.longitude,latitudeDegrees:p.latitude,tiltRadians:p.tilt,yawRadians:p.yaw},
    {width:p.width,height:p.height,fovRadians:p.verticalFov})
}
for(const change of [{range:10920},{range:17920},{yaw:.3,tilt:-Math.PI/4},{width:1000,height:600},
    {longitude:old.longitude+.004},{targetHeight:20,range:10000}]){
  const next={...old,...change}
  assert(overlapsProjection(old,next,snapshot(next),radius),JSON.stringify(change))
}
for(const change of [{longitude:old.longitude-110},{latitude:old.latitude-80},{model:1}]){
  const next={...old,...change}
  assert(!overlapsProjection(old,next,snapshot(next),radius),JSON.stringify(change))
}

const r=Object.create(LightweightViewerRuntime.prototype)
let height=null,updates=0
Object.assign(r,{options:{},manifest,fovRadians:viewport.fovRadians,camera:{...pose},samples:new Map(),
  groundDemands:{options:{enabled:true,activationHeightMeters:20000}},
  budget:{cssWidth:880,cssHeight:517,physicalWidth:880,physicalHeight:517},
  scene:{groundGrid:{sample:()=>null},queryTerrain(){throw Error('Ordinary camera requested terminal data')}},
  eyeGround:{estimate(){return {source:height===null?'reference-sphere':'rendered-surface',heightMeters:height,point:height!==null}},
    update(){++updates}}})
// Unknown ground uses a provisional reference sphere, never the previous
// eye altitude. The requested zoom is applied in this very guard call.
r.editCamera('zoom').distance=10000
const next=r.guardCamera()
assert.equal(r.camera.distance,10000)
assert(Math.abs(Math.hypot(...next.cameraPosition)-radius-10000)<1e-6)
assert.equal(r.cameraGround.constraintSource,'reference-sphere')
assert.equal(r.cameraGround.terrainHeightMeters,null)
assert(!r.cameraGround.pending)
assert(updates>0)
r.editCamera('zoom').distance=100
r.guardCamera()
assert.equal(r.camera.distance,100)
// A new resident sample can correct an actual intersection, once, without
// disguising the lift as a target elevation or replaying old zoom debt.
height=1000
r.guardCamera()
assert(Math.abs(r.camera.distance-1002)<1e-6)
assert.equal(r.camera.targetHeightMeters,0)
assert.equal(r.requestedCamera.distance,r.camera.distance)
assert.equal(r.cameraGround.constraintSource,'rendered-surface')
assert(r.cameraGround.constrained)
const corrected=r.camera.distance
r.guardCamera();assert.equal(r.camera.distance,corrected)
height=100
r.guardCamera();assert.equal(r.camera.distance,corrected,'Lower estimate replayed old zoom')
r.applyZoomScale(1.1,'reverse')
r.guardCamera();assert(Math.abs(r.camera.distance-corrected*1.1)<1e-6)
r.editCamera('zoom').distance=14000;r.guardCamera()
const anchor={x:620,y:280},ref=r.zoomReference(r.camera,anchor)
r.applyZoomScale(.8,'test',anchor);r.guardCamera()
const newRef=r.zoomReference(r.camera,anchor)
assert(Math.hypot(...newRef.point.map((n,i)=>n-ref.point[i]))<.1)
// A producer's coarse maximum is not the ordinary browsing floor.
r.manifest={...manifest,contentRevision:'fixture-rev',heightSafety:{datasetId:'fixture',contentRevision:'fixture-rev',
  bounds:[-180,-90,180,90],maximumHeightMeters:9000}}
r.replaceCamera({...pose,distance:5000});r.guardCamera()
assert.equal(r.camera.distance,5000)
assert.equal(r.cameraGround.constraintSource,'rendered-surface')
const local={...pose,longitudeDegrees:117.09897222222222,
  latitudeDegrees:36.20588888888889,distance:4202.3,tiltRadians:-Math.PI/4}
r.manifest=manifest;height=null;r.replaceCamera(local);r.guardCamera()
for(const tilt of [50,60,75,85,45,60,85,45,89.5,45]){
  r.editCamera('orbit').tiltRadians=-tilt*Math.PI/180;r.guardCamera()
  assert(Math.abs(r.camera.distance-local.distance)<1e-6,'Tilt consumed zoom distance')
  assert(Math.abs(r.camera.tiltRadians+tilt*Math.PI/180)<1e-8,'Unknown ground held a valid flatten')
  assert(!r.cameraGround.pending)
}
// Real represented terrain can still saturate the tilt, without changing
// range or hiding a deferred angle. The next pullback acts immediately.
height=100
r.editCamera('orbit').tiltRadians=-85*Math.PI/180;r.guardCamera()
assert(Math.abs(r.camera.tiltRadians+85*Math.PI/180)<1e-10)
r.editCamera('orbit').tiltRadians=-89.5*Math.PI/180;r.guardCamera()
assert(Math.abs(r.camera.tiltRadians)<89.5*Math.PI/180)
assert(Math.abs(r.camera.distance-local.distance)<1e-6)
assert(r.cameraGround.eyeHeightMeters>=102-.001)
assert.equal(r.requestedCamera.tiltRadians,r.camera.tiltRadians)
const limited=r.camera.tiltRadians
r.editCamera('orbit').tiltRadians+=Math.PI/180;r.guardCamera()
assert(r.camera.tiltRadians>limited,'Real tilt limit swallowed reverse input')
const fixed={...local,tiltRadians:-85*Math.PI/180}
assert(limitOrbitTilt(fixed,radius,1000));assert.equal(fixed.distance,local.distance)
assert(Math.abs(evaluatedCamera(manifest,fixed,viewport).eyeHeightMeters-1000)<1e-6)
assert(!limitOrbitTilt({...local},radius,5000))
const wider={...local,distance:17736.630031764627,tiltRadians:-85*Math.PI/180}
height=null;r.replaceCamera(wider);r.guardCamera()
r.editCamera('orbit').tiltRadians=-50*Math.PI/180;r.guardCamera()
r.editCamera('orbit').tiltRadians=-85*Math.PI/180;r.guardCamera()
assert(Math.abs(r.camera.tiltRadians-wider.tiltRadians)<1e-8)
r.editCamera('zoom').distance=4202.3;r.guardCamera()
assert.equal(r.camera.distance,4202.3)
r.editCamera('pan').longitudeDegrees+=.001;r.guardCamera()
assert.equal(r.camera.distance,4202.3);assert(Math.abs(r.camera.tiltRadians-wider.tiltRadians)<1e-8)
const baseRange=r.camera.distance,tickScale=Math.exp(.12)
for(const [scale,start] of [[1/tickScale,true],[1/tickScale,false],[tickScale,false],[tickScale,false]]){
  r.applyZoomScale(scale,'same burst',null,start);r.guardCamera()
}
assert(Math.abs(r.camera.distance-baseRange)<1e-5)
assert(Math.abs(r.requestedCamera.distance-baseRange)<1e-5)
// Pixel grabs use the actual cursor, at arbitrary heading/tilt. The
// reconstructed world point must follow both axes of the CSS displacement.
r.groundDemands.options.enabled = false
for (const tilt of [0,45,85]) {
  r.replaceCamera({...local,tiltRadians:-tilt*Math.PI/180,yawRadians:.65})
  r.lastFrame=r.guardCamera()
  const p={x:620,y:375}, before=r.zoomReference(r.camera,p)
  assert(before)
  r.editCamera('pan')
  r.panGround(35,24,p)
  r.lastFrame=r.guardCamera()
  const after=r.zoomReference(r.camera,{x:p.x+35,y:p.y+24})
  assert(Math.hypot(...after.point.map((v,i)=>v-before.point[i]))<.01,'Off-centre ground grab drifted')
  assert.equal(r.camera.distance,local.distance)
}
r.replaceCamera(local)
r.lastFrame=r.guardCamera()
r.editCamera('pan')
r.panGround(12,8,{x:620,y:375,gesture:1})
r.lastFrame=r.guardCamera()
const grab=r.panGrab.point.slice()
r.scene.groundGrid.sample=()=>({heightMeters:200})
r.panGround(14,-4,{x:632,y:383,gesture:1})
r.lastFrame=r.guardCamera()
assert.deepStrictEqual(r.panGrab.point,grab,'Terrain refinement moved a held grab')
assert.equal(r.panGrab.x,646)
assert.equal(r.panGrab.y,379)
r.scene.view=r.cameraInput()
r.scene.preview=()=>{throw Error('A no-op camera must not supersede the current cut')}
let receipts=0
r.interactionActive=true
r.scene.scheduleFrame=()=>{++receipts}
assert(r.previewCamera())
assert.equal(r.cameraPreviewChanged,false)
assert.equal(receipts,1,'Blocked input did not request a frame receipt')
console.log('Resident camera constraints, immediate unknown-ground input, exact terminal query geometry and anchors passed.')
