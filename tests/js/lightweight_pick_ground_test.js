'use strict'

const assert = require('assert')
const {TerraViewer, createTmsImagerySource, projectWorld, globeWorld} = require('../../sdk/js/api/viewer_api')
const {LightweightViewerRuntime, modelManifest} = require('../../sdk/js/runtime/lightweight_viewer')
const {cameraSnapshot} = require('../../sdk/js/camera/terra_camera_snapshot')
const {pickDisplayedGround} = require('../../sdk/js/terrain/pick_ground')
const {referenceManifest, referenceTransport, noTerrain, noTerrainQuery} = require('../../sdk/js/terrain/reference_sphere')

const imagery = createTmsImagerySource({id:'test', url:'https://example.test/{z}/{x}/{y}'})
const options = {mode:'globe', terrain:false, imagery}
const manifest = modelManifest(referenceManifest(options), options)

async function run() {
  assert.strictEqual(manifest.declaredMaximumDataLevel, 0)
  assert.strictEqual(manifest.radius, 6378137)
  for (const invalid of [{mode:'planar'}, {dataset:{}}, {manifest:{}}, {manifestPath:'/a'},
    {terrainDataMaxLevel:0}, {imagery:{}}]) assert.throws(() => referenceManifest({...options, ...invalid}), /terrain: false/)
  const root1 = await referenceTransport.fetch(manifest.rootEndpoint).promise
  const root2 = await referenceTransport.fetch(manifest.rootEndpoint).promise
  assert.notStrictEqual(root1.data.buffer, root2.data.buffer)
  assert.deepStrictEqual(root1.data, new Uint8Array(require('fs').readFileSync('testdata/miniprogram/golden/globe_root_0_record.bin')))
  assert.throws(() => referenceTransport.fetch(manifest.detailEndpoint))
  assert.strictEqual(noTerrain(180, -90, 1).heightMeters, null)
  assert.strictEqual((await noTerrainQuery(0, 0, {sampleSpacingMeters: 9}, 1)).requestedSampleSpacingMeters, 9)
  await assert.rejects(noTerrainQuery(0, 0, {maximumBytes: -1}, 1))
  const abort = new AbortController(); abort.abort()
  await assert.rejects(noTerrainQuery(0, 0, {signal: abort.signal}, 1), {name:'AbortError'})
  let calls = 0
  const platform = {profile:'desktop', async manifest() { ++calls; throw Error('Unavailable service') }}
  await assert.rejects(LightweightViewerRuntime.create({mode:'globe', serviceOrigin:'https://terrain.test', imagery}, platform), /Unavailable service/)
  await assert.rejects(LightweightViewerRuntime.create({...options, imagery:null}, platform), /imagery source/)
  assert.strictEqual(calls, 1)

  // A synthetic level-zero patch cannot become a near-eye measurement.
  const close = new LightweightViewerRuntime(options, platform, manifest, {})
  const unexpected = () => { throw Error('Reference camera sampled synthetic terrain') }
  close.eyeGround = {estimate:unexpected, update:unexpected}
  close.scene = {navigation:{phase:'settled'}, groundGrid:{sample:unexpected}}
  close.camera = {distance:1, longitudeDegrees:117, latitudeDegrees:40,
    tiltRadians:0, yawRadians:0, targetHeightMeters:0}
  close.budget = {cssWidth:400, cssHeight:300, physicalWidth:800, physicalHeight:600}
  close.guardCamera()
  const state = close.getTerrainState()
  assert.strictEqual(state.constraintSource, 'reference-sphere')
  assert.strictEqual(state.requestedConstraintSource, 'reference-sphere')
  assert.strictEqual(state.terrainHeightMeters, null)
  assert.strictEqual(state.requestedTerrainHeightMeters, null)
  assert.strictEqual(state.sampling, false)
  assert(state.constrained && Math.abs(state.eyeHeightMeters-2)<1e-6)
  const grab = close.zoomReference({...close.camera, targetHeightMeters:100}, {x:200, y:150})
  assert(Math.abs(Math.hypot(...grab.point)-manifest.radius)<1e-6)

  const center = {x:200, y:150}, cut = {spec:{id:'cut', revision:17}, visible:[{}]}
  const pipeline = {surfaceEpoch:3, displayedCut: cut}
  const runtime = {options, scene:{pipeline}, manifest, fovRadians:Math.PI/6, pickGround(p){return pickDisplayedGround(this,p)}}
  const viewer = {runtime}
  const pick = p => TerraViewer.prototype.pickGround.call(viewer,p)
  assert.strictEqual(pick(center), null)
  assert.throws(() => pick({x:NaN,y:0}), {code:'invalid_screen_point'})
  for (const dpr of [1,2]) for (const lon of [179.999,-179.999]) {
    const budget = runtime.budget = {cssWidth:400, cssHeight:300, physicalWidth:400*dpr, physicalHeight:300*dpr}
    const snapshot = cameraSnapshot(manifest, {distance:30000000, longitudeDegrees:lon, latitudeDegrees:65,
      tiltRadians:0, yawRadians:.8}, {width:budget.physicalWidth, height:budget.physicalHeight, fovRadians:runtime.fovRadians})
    runtime.presented = {snapshot, id:'cut', epoch:3, budget}
    runtime.lastFrame = null
    const hit = pick(center)
    assert.strictEqual(hit.status, 'reference')
    assert.strictEqual(hit.heightMeters, 0)
    assert(Math.abs(hit.longitudeDegrees - lon) < 1e-8 && Math.abs(hit.latitudeDegrees - 65) < 1e-8)
    const other = pick({x:225.5,y:121.2})
    const back = projectWorld(globeWorld(other.coordinate, manifest.radius), snapshot, budget)
    assert(Math.hypot(back.x-225.5,back.y-121.2) < .001)
    for (const point of [{x:0,y:0},{x:-1,y:4},{x:400,y:200},{x:1,y:300}]) assert.strictEqual(pick(point), null)
    pipeline.surfaceLost = true; assert.strictEqual(pick(center), null); pipeline.surfaceLost = false
    runtime.hal = {gl:{isContextLost:()=>true}}
    assert.strictEqual(pick(center), null)
    runtime.hal = null
    cut.spec.id = 'other'; assert.strictEqual(pick(center), null); cut.spec.id = 'cut'
    ++pipeline.surfaceEpoch; assert.strictEqual(pick(center), null); --pipeline.surfaceEpoch
    runtime.budget = {...budget}; assert.strictEqual(pick(center), null)
  }
  runtime.options = {}
  runtime.manifest = {transform:'planar', minimumU:0, minimumV:0, maximumU:100, maximumV:100}
  const snapshot = cameraSnapshot(runtime.manifest, {distance:100,x:30,y:40,tiltRadians:0,yawRadians:0},
    {width:800,height:600,fovRadians:runtime.fovRadians})
  runtime.presented = {snapshot,id:'cut',epoch:3,budget:runtime.budget,projection:[]}
  cut.visible = [{bounds:[40,45,0,80,90,20]}, {bounds:[10,25,0,45,65,20]}, {subtiles:[]}]
  runtime.hal = {pickGroundDepth(f, draws, x, y) {
    assert.deepStrictEqual(draws, [cut.visible[1]])
    assert(x === 0 && y === 0)
    return 88
  }}
  assert.deepStrictEqual(pick(center), {mode:'planar',x:30,y:40,heightMeters:12,coordinate:[30,40,12],
    revision:17,status:'ready',source:'rendered-surface'})
  runtime.hal = {}
  assert.strictEqual(pick(center), null)
  viewer.destroyed = true
  assert.strictEqual(pick(center), null)
  console.log('Reference terrain and CSS frame picking passed')
}
run().catch(error => {console.error(error); process.exitCode=1})
