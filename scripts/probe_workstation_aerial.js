#!/usr/bin/env node
'use strict'

// Explicit, bounded upstream diagnosis. Run only with the operator's local
// configuration. Never print a URL, query string, body, header or exception.
const https = require('https')
const {createAgent} = require('./workstation_aerial')
const {aerialSources} = require('./workstation_aerial_sources')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

async function probe(env) {
  const sources = aerialSources(env)
  const controller = new AbortController(), sockets = new Set(), pending = new Set()
  const report = {schema:'terra.aerial-probe.v1', sources:[], requests:0}
  const cancel = () => controller.abort()
  const overall = setTimeout(cancel, 50000)
  process.once('SIGINT', cancel)
  process.once('SIGTERM', cancel)

  function read(url, maxBytes, diagnostic, agent) {
    if (controller.signal.aborted || ++report.requests > 4) throw Error('Limit')
    return new Promise((resolve, reject) => {
      const req = https.get(url, {agent, signal:controller.signal, rejectUnauthorized:true,
        headers:{'accept-encoding':'identity'}}, res => {
        const chunks = []
        diagnostic.status = res.statusCode
        diagnostic.bytes = 0
        res.on('data', data => {
          diagnostic.bytes += data.length
          if (diagnostic.bytes > maxBytes) req.destroy(Error('Size'))
          else chunks.push(data)
        })
        res.on('error', reject)
        res.on('end', () => {
          if (res.statusCode !== 200) return reject(Error('HTTP'))
          resolve({bytes:Buffer.concat(chunks), headers:res.headers})
        })
      })
      pending.add(req)
      const timer = setTimeout(() => {diagnostic.timeout = true; req.destroy(Error('Timeout'))}, 10000)
      req.once('socket', socket => {
        sockets.add(socket)
        socket.once('lookup', error => {diagnostic.resolved = !error})
        socket.once('connect', () => {diagnostic.connected = true})
        socket.once('secureConnect', () => {diagnostic.tls = socket.authorized})
        socket.once('close', () => sockets.delete(socket))
      })
      req.once('error', error => {
        if (!diagnostic.status && /^[A-Z][A-Z0-9_]{0,60}$/.test(error.code)) diagnostic.transport = error.code
        reject(error)
      })
      req.once('close', () => {pending.delete(req); clearTimeout(timer)})
    })
  }
  try {
    for (const id of ['bing-aerial','esri-world-imagery']) {
      const result = {id, configured:sources.has(id), success:false}
      report.sources.push(result)
      if (!result.configured || controller.signal.aborted) continue
      let agent
      try {
        agent = createAgent(id, env)
        const source = await sources.get(id)(async url => {
          const {bytes} = await read(url, 1048576, result.discovery = {}, agent)
          return JSON.parse(bytes.toString('utf8'))
        })
        result.kind = source.description.kind
        const {bytes, headers} = await read(source.resolve(1, 0, 0), 524288, result.tile = {}, agent)
        result.missing = /^no-tile$/i.test(headers['x-ve-tile-info']) || /^true$/i.test(headers['blank-tile'])
        const type = headers['content-type']?.split(';')[0].trim().toLowerCase()
        result.success = !result.missing && ((type === 'image/jpeg' && bytes[0] === 255 && bytes[1] === 216) ||
          (type === 'image/png' && bytes[0] === 137 && bytes.toString('ascii',1,4) === 'PNG'))
      } catch { result.stage = result.tile ? 'tile' : result.discovery ? 'discovery' : 'configuration' }
      finally { agent?.destroy() }
    }
  } finally {
    clearTimeout(overall)
    cancel()
    for (const req of pending) req.destroy()
    for (const socket of sockets) socket.destroy()
    const count = report.requests
    for (let i=0; i<100 && (sockets.size || pending.size); ++i) await delay(20)
    await delay(1000)
    report.cleanup = {sockets:sockets.size, pending:pending.size, newRequests:report.requests-count}
    process.off('SIGINT', cancel); process.off('SIGTERM', cancel)
  }
  return report
}
if (require.main === module) {
  if (process.argv.length !== 3 || process.argv[2] !== '--live') {
    console.error('Expected --live for one configured tile per provider')
    process.exitCode = 2
  } else probe(process.env).then(report => {
    console.log(JSON.stringify(report))
    if (Object.values(report.cleanup).some(Boolean) || report.sources.some(source => !source.success))
      process.exitCode = 1
  }, () => {console.error('Workstation probe failed'); process.exitCode = 1})
}
