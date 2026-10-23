'use strict'
const assert = require('assert')
const {analyze, read} = require('./joint_capacity/ownership')

const snapshot = {ledger:{bytes:100}, leases:[
  {id:0, owner:'root', bytes:10, reclaimable:true, dependencies:[]},
  {id:1, owner:'shared', bytes:20, reclaimable:false, dependencies:[0, 2]},
  {id:2, owner:'display', bytes:30, reclaimable:false, dependencies:[]},
  {id:3, owner:'retired', bytes:15, reclaimable:false, dependencies:[0]},
  {id:4, owner:'cycle', bytes:5, reclaimable:false, dependencies:[5]},
  {id:5, owner:'cycle', bytes:5, reclaimable:false, dependencies:[4]},
  {id:6, owner:'unknown', bytes:15, reclaimable:false, dependencies:[-1]}
]}
const result = analyze(snapshot)
assert.strictEqual(result.eligibleBytes, 25)
assert.strictEqual(result.remainingBytes, 75)
assert.strictEqual(result.owners.shared.remainingBytes, 20, 'A single disposable owner cannot refund a shared allocation')
assert.strictEqual(result.owners.cycle.eligibleBytes, 0, 'Cycles are not free capacity')
assert.strictEqual(result.owners.unknown.eligibleBytes, 0)
const allOwners = structuredClone(snapshot); allOwners.leases[2].reclaimable = true
assert.strictEqual(analyze(allOwners).eligibleBytes, 75)
assert.throws(() => analyze({...snapshot, ledger:{bytes:101}}), /reconcile/)
const duplicate = structuredClone(snapshot); duplicate.leases[1].id = 0
assert.throws(() => analyze(duplicate), /Invalid/)

const root = {owner:'root', bytes:7, phase:'resident', reclaimable:() => true}
const dependent = {owner:'child', bytes:9, phase:'retired', reclaimWith:() => [root]}
const runtime = {resourceLedger:{leases:new Set([root, dependent]),
  stats:() => ({bytes:16}), reclamation:{stats:() => ({attempts:0})},
  planRoom:() => {throw new Error('Diagnostic must not trigger reclamation')}},
  abi:{pending:new Map([[5, {type:'imagery-plan'}]])}}
const observed = read(runtime)
assert.deepStrictEqual(observed.rpc, ['imagery-plan'])
assert.strictEqual(analyze(observed).eligibleBytes, 16)
assert.strictEqual(root.bytes, 7)
assert.strictEqual(dependent.bytes, 9)

// The observer must not serialize or render prior multi-megabyte snapshots
// while the browser workload is timed. A pending fetch keeps main() idle.
const fs = require('fs'), path = require('path'), vm = require('vm')
let clock = 0
const writes = [], element = {set textContent(value) {writes.push(value)}}
const context = {document:{getElementById:() => element}, performance:{now:() => clock},
  fetch:() => new Promise(() => {})}
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'joint_capacity/browser.js'), 'utf8') +
  '\n globalThis.observerTest = {report, save};', context)
const observer = context.observerTest
observer.report.steps.push({id:'sample', durationMs:1, settled:true, quality:{terminal:'ready'},
  ownership:{payload:'x'.repeat(2000000)}})
observer.save()
assert(writes[0].length < 1000)
assert(!writes[0].includes('ownership'))
clock = 100; observer.save(); assert.strictEqual(writes.length, 1)
clock = 1000; observer.save(); assert.strictEqual(writes.length, 2)
observer.save(true); assert(writes[2].length > 2000000)

const {validate:validateRefund, comparePixels} = require('./joint_capacity/reclamation')
const ready = {current:true, covered:true, terrainMet:true, imageryMet:true, busy:[], reasons:[], terminal:'ready'}
const refund = {sameFrame:true, sameSets:true, samePixels:true,
  controlComparison:{changedBytes:0, changedPixels:0, maximumDifference:0},
  beforeQuality:ready, afterQuality:ready,
  beforePixels:{width:960, height:640, fnv1a32:123, sampledColorCount:4},
  afterPixels:{width:960, height:640, fnv1a32:123, sampledColorCount:4},
  stages:[{owner:'imagery-input-native', ownerBeforeBytes:100, ownerAfterBytes:30, releasedBytes:70},
    {owner:'synchronous-closure', requestedBytes:50, releasedBytes:50}]}
validateRefund(refund)
for (const mutate of [
  value => {value.sameFrame = false}, value => {value.sameSets = false},
  value => {value.samePixels = false}, value => {++value.afterPixels.fnv1a32},
  value => {value.controlComparison.changedBytes = 1},
  value => {value.beforePixels.sampledColorCount = 1},
  value => {value.afterQuality.busy = ['imagery']},
  value => {value.afterQuality.terrainMet = false},
  value => {value.afterQuality.reasons = ['terrain-budget']},
  value => {value.stages[0].ownerAfterBytes = 31},
  value => {value.stages[1].releasedBytes = 49}
]) {
  const changed = structuredClone(refund); mutate(changed)
  assert.throws(() => validateRefund(changed))
}
const sourceLimited = structuredClone(refund)
for (const key of ['beforeQuality','afterQuality'])
  sourceLimited[key] = {...ready, terminal:'data-limited', reasons:['source-level']}
validateRefund(sourceLimited)
assert.deepStrictEqual(comparePixels({bytes:Uint8Array.from([10,20,30,255,1,2,3,255])},
  {bytes:Uint8Array.from([10,40,30,255,2,2,3,255])}),
  {changedBytes:2, changedPixels:2, maximumDifference:20})
console.log('Joint capacity ownership contracts passed')
