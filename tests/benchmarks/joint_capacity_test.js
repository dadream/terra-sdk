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
console.log('Joint capacity ownership contracts passed')
