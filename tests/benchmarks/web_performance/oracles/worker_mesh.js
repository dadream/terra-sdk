'use strict'

// Measure the cost of preparing a frozen terrain cut with four shared layouts.
// This CPU experiment has no renderer, terrain requests or SDK scheduling.
const {Worker, isMainThread, parentPort} = require('worker_threads')
const {once} = require('events')
const {performance} = require('perf_hooks')
const {frozenCut} = require('./texture_density')
const {shadedVertices} = require('../../../reference/sdk/js/terrain/surface_normals')
const {geometryMetric} = require('../../../../sdk/js/terrain/imagery_error')

function finish(iterator) {
  let row
  do { row = iterator.next() } while (!row.done)
  return row.value
}
function prepare(layout, sample) {
  const data = finish(shadedVertices(layout,sample.positions,sample.dimension,sample.origin,true))
  return {data, metric:finish(geometryMetric(layout,data))}
}
if (!isMainThread) {
  let layouts
  parentPort.on('message',message => {
    if (message.layouts) { layouts=message.layouts; parentPort.postMessage(true); return }
    const rows=message.samples.map(s=>prepare(layouts[s.key],s))
    parentPort.postMessage(rows,rows.flatMap(row=>[row.data.buffer,row.metric.buffer]))
  })
}

function fixture(directory, phase) {
  const {index,cut,array}=frozenCut(directory,phase)
  const layouts={}, samples=[], expected=[]
  let duplicatedLayoutBytes=0
  for (const draw of cut.draws.filter(d=>d.visible)) {
    const key=draw.positionKey.split('/').slice(7,-1).join('/')
    if (!layouts[key]) {
      const raw=index.layouts[key]
      layouts[key]=Object.fromEntries(['uv','sources','weights','indices','cells'].map(name=>[name,array(raw[name]).slice()]))
    }
    const layout=layouts[key], packed=array(draw.positionKey)
    const vertices=new Float32Array(packed.buffer,packed.byteOffset,packed.byteLength/4)
    let count=0
    for (const id of layout.sources) count=Math.max(count,id+1)
    const dimension=(Math.sqrt(8*count+1)-3)/2
    if (!Number.isInteger(dimension)) throw Error('Incomplete triangular grid')
    const positions=new Float32Array(3*count), seen=new Set()
    for (let i=0;i<vertices.length/4;++i) for(let j=0;j<3;++j) if(layout.weights[3*i+j]===1) {
      const slot=layout.sources[3*i+j];seen.add(slot)
      positions.set(vertices.subarray(4*i,4*i+3),3*slot)
    }
    if (seen.size!==count) throw Error('Missing source position')
    const s={key,origin:draw.origin,dimension,positions}, reference=prepare(layout,s)
    if (!Buffer.from(reference.data.buffer).equals(Buffer.from(packed.buffer,packed.byteOffset,packed.byteLength)))
      throw Error('Reconstructed shaded geometry differs from frozen browser buffers')
    samples.push(s); expected.push(reference)
    duplicatedLayoutBytes+=Object.values(layout).reduce((total,v)=>total+v.byteLength,0)
  }
  return {layouts,samples,expected,duplicatedLayoutBytes}
}

async function main() {
  const [directory,phase]=process.argv.slice(2)
  const {layouts,samples,expected,duplicatedLayoutBytes}=fixture(directory,phase)
  const worker=new Worker(__filename)
  const ask=async(message,transfers=[])=>{
    const response=once(worker,'message');worker.postMessage(message,transfers);return (await response)[0]
  }
  const costs=[], bytes=v=>Buffer.from(v.buffer,v.byteOffset,v.byteLength)
  try {
    await ask({layouts})
    for (let t=0;t<4;++t) for(const mode of t%2 ? ['worker','local'] : ['local','worker']) {
      let elapsed=0, maximumHostMs=0, workMs=0
      for(let i=0;i<samples.length;i+=8) {
        const batch=samples.slice(i,i+8)
        const start=performance.now()
        let results, interrupt
        if (mode==='local') {
          results=batch.map(s=>prepare(layouts[s.key],s));interrupt=performance.now()-start
        } else {
          // The recorded samples remain immutable for the next trial. Charge
          // these synthetic outbound copies explicitly to the sender.
          const outbound=batch.map(s=>({...s,positions:s.positions.slice()}))
          const response=ask({samples:outbound},outbound.map(s=>s.positions.buffer))
          interrupt=performance.now()-start;results=await response
        }
        elapsed+=performance.now()-start;maximumHostMs=Math.max(maximumHostMs,interrupt);workMs+=interrupt
        for(let j=0;j<results.length;++j) for(const field of ['data','metric'])
          if (!bytes(results[j][field]).equals(bytes(expected[i+j][field]))) throw Error('Terrain result differs at '+(i+j))
      }
      costs.push({mode,elapsedMs:elapsed,hostWorkMs:workMs,maximumHostBatchMs:maximumHostMs})
    }
  } finally { await worker.terminate() }
  console.log(JSON.stringify({fragments:samples.length,layouts:Object.keys(layouts).length,batch:8,
    uniqueLayoutBytes:Object.values(layouts).flatMap(l=>Object.values(l)).reduce((total,v)=>total+v.byteLength,0),
    duplicatedLayoutBytes,outputBytes:expected.reduce((sum,r)=>sum+r.data.byteLength+r.metric.byteLength,0),costs},null,2))
}
if (isMainThread) main().catch(error=>{console.error(error);process.exitCode=1})
