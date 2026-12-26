const host=require('../../reference/adapters/wasm/terra_worker_host')
const {measurementFactory}=require('./measurement_production')
const {installReceiptFixture}=require('./terrain_receipt_fixture')
const prepare=options=>({...options,abi:options.abi&&installReceiptFixture(options.abi),measurementFactory})
function TerrainWorkerHost(options={}){return new host.TerrainWorkerHost(prepare(options))}
// Existing control fixtures temporarily replace handle() to isolate FIFO
// scheduling. install() and direct fixtures must observe that same prototype.
TerrainWorkerHost.prototype=host.TerrainWorkerHost.prototype
module.exports={...host,TerrainWorkerHost,
  install:(scope,options={})=>host.install(scope,prepare(options))}
