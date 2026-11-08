'use strict'
const assert=require('assert')
const input=require('../../testdata/benchmarks/taian-scheduling-v1.json')
require('./execution_comparison_test')
const {validate,route,commandFor}=require('./headless_scheduling/case')
const {compare,roundtrip}=require('./headless_scheduling/compare')
const {datasetIdentity}=require('./headless_scheduling/records')
const {inputSummary,memberSummary,validateNative}=require('./headless_scheduling/input_identity')
const {cameraForPose,verifySnapshot,verifyReferenceCamera}=require('./headless_scheduling/camera')
const {cameraSnapshot}=require('../../sdk/js/camera/terra_camera_snapshot')
const reference=require('../../testdata/benchmarks/taian-oblique-camera-v1.json')
const camera=cameraForPose(reference.pose)
assert(camera.tiltRadians<0,'Public orbit tilt did not use runtime assignment')
verifyReferenceCamera(input,reference.pose,reference.row)
const wrong=cameraSnapshot({transform:'cylindrical',radius:input.radiusMeters},
  {...camera,tiltRadians:-camera.tiltRadians},{...input.viewport,fovRadians:input.verticalFovRadians})
assert.throws(()=>verifySnapshot(input,reference.pose,wrong),/camera differs from the public SDK/)
const poses=route(input,'taian-nadir-roundtrip-v1',148.5)
assert.strictEqual(poses.length,33)
assert.strictEqual(new Set(poses.map(p=>p.rangeMeters)).size,17)
assert(poses.every(p=>p.headingDegrees===0&&p.tiltDegrees===0&&p.target.heightMeters===148.5))
assert.strictEqual(poses[0].rangeMeters,4*input.radiusMeters)
assert.strictEqual(poses[16].nominalLevel,16)
for(let i=0;i<16;++i)assert.strictEqual(poses[i].rangeMeters,poses[32-i].rangeMeters)
assert.throws(()=>validate({...input,maximumTopologyChanges:64}),/Unsupported/)
assert.throws(()=>validate({...input,maximumManagedBytes:2**30}),/Unsupported/)
assert.throws(()=>route(input,'taian-nadir-roundtrip-v1',NaN),/ground height/)
assert.throws(()=>commandFor({...poses[0],id:'escape\npose'}),/identity/)
assert.throws(()=>commandFor({...poses[0],tiltDegrees:90}),/command/)
const oblique=route(input,'taian-oblique-fixed-v1',148.5)
assert.strictEqual(oblique.length,10)
assert.deepStrictEqual(oblique.slice(0,5).map(p=>p.tiltDegrees),[0,45,76.3,45,0])
const row={id:'sample',status:'ready',threshold:0.01,projection:[1],view:[2],position:[3],
  targetMet:true,allKeys:['0/0/0/0/0'],visibleKeys:['0/0/0/0/0']}
assert(compare(row,row).sameSets)
assert(!compare(row,{...row,visibleKeys:[]}).sameSets)
assert(!compare(row,{...row,targetMet:false}).bothTargetsMet)
assert.throws(()=>compare(row,{...row,view:[4]}),/inputs differ/)
assert.throws(()=>compare(row,{...row,allKeys:row.allKeys.concat(row.allKeys)}),/Duplicate/)
assert(!compare(row,{...row,status:'stalled'}).bothReady)
const check=roundtrip(poses.map(p=>({...row,id:p.id})),poses)
assert.strictEqual(check.length,16)
assert(check.every(c=>c.sameSets))
const pack={fixtureSha256:'base',manifestSha256:'metadata',records:[
  {key:[2,0,-1,2],status:200,bytes:3,sha256:'a'},
  {key:[2,-1,0,2],status:404,bytes:0,sha256:null}]}
assert.strictEqual(datasetIdentity(pack),datasetIdentity({...pack,records:pack.records.slice().reverse()}))
assert.notStrictEqual(datasetIdentity(pack),datasetIdentity({...pack,records:[{...pack.records[0],sha256:'changed'},pack.records[1]]}))
const emptyInputs={schema:'terra.lod-input.v2',availableRoots:[],availableDetails:[],unavailableDetails:[],heightRanges:[]}
assert.strictEqual(inputSummary(emptyInputs).digest,'9c0fedb141221225816b0bfa0f5842bd047e86442077a1ee855f2beec4537e1a')
const consumed={...emptyInputs,availableRoots:[[0,1,-2,3],[0,1,-2,3]],
  availableDetails:[[2,1,2,3],[1,3,2,1]],heightRanges:[[0,1,-2,3,0,-0,12.5]]}
const reversed={...consumed,recordRevision:99,availableRoots:consumed.availableRoots.slice(0,1),
  availableDetails:consumed.availableDetails.slice().reverse(),heightRanges:[[0,1,-2,3,0,0,12.5]]}
assert.deepStrictEqual(inputSummary(consumed),inputSummary(reversed),'Canonical identity included order/revisions/-0')
for(const changed of [{...consumed,unavailableDetails:[[3,1,2,3]]},
  {...consumed,heightRanges:[[0,1,-2,3,0,0,13]]}])assert.notStrictEqual(inputSummary(consumed).digest,inputSummary(changed).digest)
assert.throws(()=>inputSummary({...consumed,unavailableDetails:undefined}),/Missing resource section/)
for(const heightRanges of [[[0,1,-2,3,0,NaN,13]],[[0,1,-2,3,0,14,13]],
  [[0,1,-2,3,0,0,12],[0,1,-2,3,0,0,13]]])assert.throws(()=>inputSummary({...consumed,heightRanges}),/height/)
assert.deepStrictEqual(memberSummary(['2/-1/3/-2147483648/1']),{count:1,
  digest:'12ed476bc7bad7570f2e8e5459f62fbd13c703bef6a178ab432aaa6c92d8195f'})
assert.deepStrictEqual(memberSummary([]),{count:0,digest:'5d9049d1dbf30f216952b6e7fdd2f10c1cd320d4fe73683c8e212670c73887d2'})
const observed={status:'ready',resourceInput:consumed,allKeys:['2/-1/3/4/1'],visibleKeys:['2/-1/3/4/1']}
observed.inputEvidence={schema:'terra.native-terrain-input-evidence.v1',selectionCallId:1,controllerGeneration:1,
  input:inputSummary(consumed),coreAll:memberSummary(observed.allKeys),coreVisible:memberSummary(observed.visibleKeys)}
assert(validateNative(observed).canonicalInput)
assert.throws(()=>validateNative({...observed,resourceInput:{...consumed,unavailableDetails:[[3,1,2,3]]}}),/consumed input digest/)
assert.throws(()=>validateNative({...observed,visibleKeys:[]}),/visible-cut receipt/)
console.log('Headless scheduling cases: fixed 33-stage route, oblique input, precision/budget and comparison guards passed')
