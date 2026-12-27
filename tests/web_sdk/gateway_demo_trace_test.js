'use strict'

// Offline page context using the same GET and batch readers as the browser.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const {imageryStream} = require('../../adapters/browser/imagery_stream')
const {createBrowserTransport} = require('../../adapters/browser/transport')
const script = fs.readFileSync(require.resolve('./gateway_demo_driver'), 'utf8')

function fixture(source) {
  let clock = 0, calls = 0, reply
  const performance = {now:()=>clock, setResourceTimingBufferSize(){}, clearResourceTimings(){}, getEntriesByType:()=>[]}
  const window = {AbortController, setTimeout, clearTimeout, Worker:class {},
    fetch() {++calls; return reply()}}
  vm.runInNewContext(script + '\ninstrument(config)', {require, module:{}, window, performance, URL,
    location:new URL('http://localhost'), config:{source,limit:80,seconds:10}, addEventListener(){}})
  return {window, set(at, fn) {clock = at; reply = fn}, calls:()=>calls,
    data:()=>JSON.parse(JSON.stringify(window.__gateway.network().imagery))}
}

function stream(version, records) {
  const bytes = Buffer.concat(records.map(([index,size]) => {
    const header = Buffer.alloc(version === 1 ? 16 : 20)
    header.writeUInt16LE(index)
    header.writeUInt16LE(size ? 200 : 410,2)
    header.writeUInt32LE(size,4)
    return Buffer.concat([header,Buffer.alloc(size,7)])
  }))
  const body = new ReadableStream({start(c) {
    // Split a header, a payload and consecutive records across reads.
    for (let i = 0; i < bytes.length; i += 9) c.enqueue(bytes.subarray(i,i+9))
    c.close()
  }})
  return new Response(body, {headers:{'content-type':'application/vnd.terra.tiles-v'+version}})
}

async function check(version) {
  const grid = version === 1 ? 'img-c' : 'img-w'
  const root = '/terra/v1/imagery/tianditu/'+grid+'/'
  const a = root+(version-1)+'/0/0.jpg', b = root+'14/1234/3456.jpg', c = root+'15/3/2.jpg'
  const f = fixture('tianditu-'+grid)
  const transport = createBrowserTransport(f.window)
  const get = url => transport.fetch(url, {maxBytes:64}).promise
  const batch = imageryStream(f.window,root)
  const image = () => Promise.resolve(new Response(new Uint8Array(3)))
  f.set(10,image)
  assert.equal((await get(a)).byteLength,3)
  const emitted = []
  f.set(20,async () => stream(version,[[1,4],[3,0],[0,5],[2,2]]))
  await batch([a,b,b,c],64,(i,status,data)=>emitted.push([i,status,data.length])).promise
  assert.deepEqual(emitted,[[1,200,4],[3,410,0],[0,200,5],[2,200,2]])
  f.set(30,async () => stream(version,[[0,7]]))
  await batch([a],64,()=>{}).promise
  f.set(40,image)
  await get(c)
  await get(c)
  const r = f.data()
  assert.equal(f.calls(),5)
  assert.deepEqual([r.requests,r.tiles,r.v1,r.v2],[5,8,version===1?2:0,version===2?2:0])
  assert.deepEqual([r.minLevel,r.maxLevel,r.minMatrix,r.maxMatrix],[version-1,15,1,17-version])
  assert.deepEqual([r.uniqueKeys,r.duplicateKeys,r.withinBatchKeys,r.crossRequestKeys],[3,3,1,2])
  assert.deepEqual(r.repeats,{withinBatch:1,batchToBatch:1,batchToGet:1,getToBatch:1,getToGet:1})
  assert.deepEqual(r.crossAfter,{pending:0,success:3,failed:1,aborted:0})
  assert.deepEqual([r.successfulTiles,r.duplicateSuccesses,r.duplicateBytes,r.traceErrors],[7,4,17,0])
  assert.deepEqual([r.firstTileMs,r.lastTileMs],[10,40])
  assert.doesNotMatch(JSON.stringify(r),/1234|3456|imagery\//)

  f.window.__gateway.start()
  const held = await f.window.fetch(b)
  assert(!held.body.locked && !held.bodyUsed)
  await get(b)
  assert.equal(f.data().crossAfter.pending,1)
  f.set(50,()=>Promise.reject(Object.assign(Error(),{name:'AbortError'})))
  await assert.rejects(get(a))
  f.set(60,image)
  await get(a)
  assert.equal(f.data().crossAfter.aborted,1)
  f.window.__gateway.start()
  const reader = held.body.getReader()
  while (!(await reader.read()).done) {}
  reader.releaseLock()
  assert.equal(f.data().uniqueKeys,0)
  assert.equal(f.data().firstTileMs,null)
}

async function main() {
  await check(1)
  await check(2)
  const other = fixture('blue-marble')
  other.set(1,async () => new Response(new Uint8Array(3)))
  const response = await other.window.fetch('/terra/v1/imagery/blue-marble/0/0/0.jpg')
  assert(!Object.hasOwn(response.body,'getReader'))
  assert(!Object.hasOwn(other.data(),'uniqueKeys'))
  await response.body.cancel()
  console.log('Gateway Tianditu GET, v1/v2 streams, duplicate accounting and phase isolation verified')
}
main().catch(error => {console.error(error); process.exitCode = 1})
