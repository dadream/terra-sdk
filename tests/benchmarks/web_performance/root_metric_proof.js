'use strict'

const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const {createHash} = require('node:crypto')

const projectorName = 'sdk/js/terrain/imagery_error.js'
const arrays = {Uint8Array, Uint16Array, Uint32Array, Float32Array, Float64Array}
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const raw = value => Buffer.from(value.buffer,value.byteOffset,value.byteLength)

class UnsupportedProjector extends Error {}

function loadPackagedProjector(source) {
  // The unminified module boundaries are produced by scripts/sdk_modules.js.
  // Access only the self-contained projector, with no package initialization.
  const entries = [...source.matchAll(/^"([^"\n]+)": function \(require, module, exports\) \{\r?\n/gm)]
  const index = entries.findIndex(row=>row[1]===projectorName)
  if (index<0 || entries.filter(row=>row[1]===projectorName).length!==1)
    throw new UnsupportedProjector('No unique bundled imagery projector module')
  const current=entries[index], next=entries[index+1]
  const end=next?.index ?? source.indexOf('\n};\nconst cache = {};',current.index)
  const tail=next ? /\r?\n\},\r?\n$/ : /\r?\n\}$/
  const code=source.slice(current.index+current[0].length,end)
  if (end<0 || !tail.test(code)) throw new UnsupportedProjector('Unrecognized projector module boundary')
  const moduleSource=code.replace(tail,'')
  const module={exports:{}}
  const scope={module,exports:module.exports,Float64Array,Float32Array,Uint8Array,
    require(){throw new UnsupportedProjector('Projector module has unsupported external dependencies')}}
  vm.createContext(scope)
  try {new vm.Script(moduleSource).runInContext(scope,{timeout:1000})}
  catch (error) {throw new UnsupportedProjector('Unable to evaluate bundled projector: '+error.message)}
  if (typeof module.exports.geometryMetric!=='function')
    throw new UnsupportedProjector('Projector does not export geometryMetric')
  const compute = new vm.Script(`
    {
      const work = module.exports.geometryMetric(layout,packed)
      let next
      do { next=work.next() } while (!next.done)
      result=next.value
    }
  `)
  return {
    moduleSha256:sha(moduleSource),
    metric(layout,packed){
      scope.layout=layout
      scope.packed=packed
      try {compute.runInContext(scope,{timeout:1000})}
      catch (error) {throw new UnsupportedProjector('Unable to recompute package metric: '+error.message)}
      const metric=scope.result
      if (!(metric instanceof Float64Array) || ![28,112].includes(metric.length))
        throw new UnsupportedProjector('Package projector returned an unsupported metric type or field count')
      return metric
    }
  }
}

function archiveReader(directory) {
  const read=name=>fs.readFileSync(path.join(directory,name))
  const receiptBytes=read('receipt.json'), receipt=JSON.parse(receiptBytes)
  const cuts=read('cuts.json'), data=read('buffers.bin'), index=JSON.parse(cuts)
  const cutsSha256=sha(cuts), buffersSha256=sha(data)
  if (!receipt.usable || cutsSha256!==receipt.files?.['cuts.json'] ||
      buffersSha256!==receipt.files?.['buffers.bin'] || buffersSha256!==index.sha256)
    throw Error('Frozen geometry receipt or archive digest differs')
  const roots=index.cuts.filter(cut=>cut.root && !cut.viewRestricted)
  if (!roots.length || roots.some(cut=>!Array.isArray(cut.draws) || !cut.draws.length ||
      new Set(cut.draws.map(draw=>draw.positionKey)).size!==cut.draws.length))
    throw Error('Frozen archive has no complete unique root position membership')
  function array(key) {
    const row=Object.hasOwn(index.entries,key) && index.entries[key]
    const type=row && Object.hasOwn(arrays,row.type) && arrays[row.type]
    if (!type || !Number.isSafeInteger(row.offset) || !Number.isSafeInteger(row.bytes) ||
        row.offset<0 || row.bytes<=0 || row.offset+row.bytes>data.length ||
        row.offset%type.BYTES_PER_ELEMENT || row.bytes%type.BYTES_PER_ELEMENT)
      throw Error('Invalid frozen archive extent or type for '+key)
    const start=data.byteOffset+row.offset
    return new type(data.buffer.slice(start,start+row.bytes))
  }
  return {index,roots,array,archive:{cutsSha256,buffersSha256,receiptSha256:sha(receiptBytes),
    traceSha256:receipt.traceSha256,source:receipt.source,referenceRelease:receipt.referenceRelease??null}}
}

function buildProof({releaseDir,geometryDir,execution}) {
  if (execution!=='direct' && execution!=='worker') throw Error('Choose Direct or Worker')
  if (new Uint8Array(Uint16Array.of(1).buffer)[0]!==1) throw Error('Root projection proof requires a little-endian host')
  const manifest=JSON.parse(fs.readFileSync(path.join(releaseDir,'manifest.json'),'utf8'))
  const asset='web/'+(execution==='direct' ? 'terra_browser_bundle.js' : 'terra_worker.js')
  if (typeof manifest.id!=='string' || !manifest.id) throw Error('Invalid measured release identity')
  const expectedAssetSha=manifest.files?.[asset]
  const source=expectedAssetSha ? fs.readFileSync(path.join(releaseDir,asset)) : null
  const assetSha256=source && sha(source)
  if (source && expectedAssetSha!==assetSha256) throw Error('Packaged projector asset SHA-256 differs from its manifest')
  const {index,roots,array,archive}=archiveReader(geometryDir)
  const packageProof={id:manifest.id,execution,asset,assetSha256}
  try {
    if (!source) throw new UnsupportedProjector('Measured release does not declare the execution bundle')
    const projector=loadPackagedProjector(source.toString('utf8'))
    const entries={}, layouts=new Map()
    for (const cut of roots) for (const draw of cut.draws) {
      const key=draw.positionKey
      if (Object.hasOwn(entries,key)) continue
      const parts=key.split('/')
      if (parts.length<9 || parts[0]!=='position' || parts[1]!=='0')
        throw Error('Invalid position key for frozen root '+key)
      if (parts.at(-1)!=='16')
        throw new UnsupportedProjector('Frozen archive does not use the supported shaded position layout')
      // The position descriptor already carries its exact SDK layout key.
      const layoutKey=parts.slice(7,-1).join('/')
      let layout=layouts.get(layoutKey)
      if (!layout) {
        const fields=index.layouts[layoutKey]
        if (!fields?.uv || !fields.cells || !fields.indices) throw Error('Incomplete frozen UV/cell/index layout '+layoutKey)
        const buffers=Object.fromEntries(Object.entries(fields).map(([name,id])=>[name,array(id)]))
        if (!(buffers.uv instanceof Float32Array) || !(buffers.cells instanceof Uint8Array) ||
            !(buffers.indices instanceof Uint16Array) || buffers.indices.length%3 ||
            buffers.uv.length%2 || buffers.cells.length!==buffers.uv.length)
          throw Error('Invalid frozen UV/cell/index layout '+layoutKey)
        layout={buffers,sha256:Object.fromEntries(Object.entries(buffers).map(([name,view])=>[name,sha(raw(view))]))}
        layouts.set(layoutKey,layout)
      }
      const packed=array(key), archivedMetric=array('metric/'+key)
      if (!(packed instanceof Uint8Array) || packed.byteLength!==layout.buffers.uv.length*8)
        throw Error('Frozen shaded position extent differs from its layout for '+key)
      if (!(archivedMetric instanceof Float64Array) || ![28,112].includes(archivedMetric.length))
        throw new UnsupportedProjector('Unsupported archived projected metric type or field count')
      const metric=projector.metric(layout.buffers,packed)
      entries[key]={layoutKey,positionSha256:sha(raw(packed)),layoutSha256:layout.sha256,
        archivedMetricFields:archivedMetric.length,archivedMetricSha256:sha(raw(archivedMetric)),
        metricFields:metric.length,metricSha256:sha(raw(metric)),metricBase64:raw(metric).toString('base64')}
    }
    return {status:'available',format:'terra.frozen-root-metric-proof.v1',encoding:'float64-le-base64',
      archive,package:packageProof,projector:{module:projectorName,moduleSha256:projector.moduleSha256},entries}
  } catch(error) {
    if (!(error instanceof UnsupportedProjector)) throw error
    return {status:'unsupported',archive,package:packageProof,reason:error.message}
  }
}

if (require.main===module) {
  try {
    const [releaseDir,geometryDir,execution]=process.argv.slice(2)
    if (!releaseDir || !geometryDir) throw Error('Usage: node root_metric_proof.js RELEASE_DIR GEOMETRY_DIR direct|worker')
    console.log(JSON.stringify(buildProof({releaseDir,geometryDir,execution})))
  } catch(error) {
    console.error(error.message)
    process.exitCode=1
  }
}

module.exports = {buildProof}
