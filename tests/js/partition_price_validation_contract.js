const assert = require('assert')
const {PartitionGroups} = require('../reference/adapters/webgl/partition_groups')
const {ResourceCache} = require('../reference/sdk/js/resources/resource_cache')
const {ResourceLedger} = require('../reference/sdk/js/resources/resource_ledger')

module.exports = async function(Owner = PartitionGroups) {
  const results = []
  for (const count of [16,128,512]) for (const batch of [false,true]) {
    let checks=0, finish
    const ledger=new ResourceLedger(1048576)
    const r={resourceLedger:ledger,partitionGeneration:1,partitionBytes:0,partitionReservedBytes:0,
      partitionCpuBytes:0,partitionCapacityBytes:1048576,geometryPinnedKeys:new Set(),
      geometry:new ResourceCache({ledger}),options:{},textures:{},prunePartitions(){}}
    const has=r.geometryPinnedKeys.has
    r.geometryPinnedKeys.has=function(id){++checks;return has.call(this,id)}
    const groups=new Owner(r), group={generation:1,rows:new Map(),pending:new Map(),images:[],releases:[]}
    for(let id=0;id<count;++id) {
      const cell={key:'uv:'+id},geometry={key:id,partitions:new Map(batch?[]:[[cell.key,{byteSize:12}]])}
      r.geometry.set(id,geometry,0);r.geometryPinnedKeys.add(id)
      group.rows.set(id,{geometry,owner:r.geometry.entries.get(id),partitions:geometry.partitions,cells:[cell]})
    }
    if(batch)r.options.createPartitionGroupPlanTask=rows=>({
      promise:new Promise(resolve=>{finish=()=>resolve(new Map(rows.map(row=>
        [row.geometry.key,row.cells.map(cell=>({key:cell.key,bytes:12}))])))}),cancel(){}})
    groups.current=group
    try {
      const pending=groups.price(group)
      if(batch) {
        assert(finish,'Whole-group pricing never dispatched')
        assert.strictEqual(r.partitionReservedBytes,0,'Partial pricing obtained GPU destinations')
        finish()
      }
      await pending
      const visits=checks
      assert(group.pool,'A complete valid group failed admission')
      assert.strictEqual(r.partitionReservedBytes,batch?count*12:0)
      assert(visits<=4*count,'Synchronous price processing repeatedly scanned the whole group: '+
        JSON.stringify({count,batch,visits}))
      results.push({count,batch,geometryValidityVisits:visits})
    } finally {
      group.task=null;groups.clear();r.geometry.clear()
      assert.strictEqual(ledger.bytes,0,'Pricing kept ownership after teardown')
    }
  }
  // An asynchronous planner is an ownership boundary. Every owner and the
  // generation must still be current before any result can fund output.
  for(const change of ['generation','owner','partitions','paused']) {
    let finish
    const ledger=new ResourceLedger(1024),geometry={key:'mesh',partitions:new Map()}
    const r={resourceLedger:ledger,partitionGeneration:1,partitionBytes:0,partitionReservedBytes:0,
      partitionCpuBytes:0,partitionCapacityBytes:1024,geometryPinnedKeys:new Set(['mesh']),
      geometry:new ResourceCache({ledger}),textures:{},prunePartitions(){},options:{
        createPartitionGroupPlanTask:()=>({promise:new Promise(resolve=>{finish=resolve}),cancel(){}})}}
    r.geometry.set('mesh',geometry,0)
    const group={generation:1,rows:new Map([['mesh',{geometry,owner:r.geometry.entries.get('mesh'),
      partitions:geometry.partitions,cells:[{key:'uv'}]}]]),pending:new Map(),images:[],releases:[]}
    const groups=new Owner(r);groups.current=group
    try {
      const pending=groups.price(group)
      if(change==='generation')++r.partitionGeneration
      else if(change==='owner')r.geometry.set('mesh',{key:'mesh',partitions:new Map()},0)
      else if(change==='partitions')geometry.partitions=new Map()
      else r.paused=true
      finish(new Map([['mesh',[{key:'uv',bytes:12}]]]))
      await pending
      assert(!group.pool&&r.partitionReservedBytes===0,'Stale async price obtained output credit: '+change)
    } finally {group.task=null;groups.clear();r.geometry.clear();assert.strictEqual(ledger.bytes,0)}
  }
  console.log('Partition pricing: linear synchronous validation, exact group admission, stale async rejection and zero teardown',JSON.stringify(results))
  return results
}

if(require.main===module)module.exports().catch(error=>{console.error(error);process.exitCode=1})
