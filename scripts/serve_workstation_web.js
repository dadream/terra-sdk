#!/usr/bin/env node
'use strict'

const fs = require('fs')
const http = require('http')
const path = require('path')
const {imageryGateway, endpoint} = require('./workstation_imagery')
const {workstationAerial} = require('./workstation_aerial')

const fixture = process.env.TERRA_LOCAL_FIXTURE_PORT
if (fixture && (!/^\d+$/.test(fixture) || +fixture < 1 || +fixture > 65535)) throw Error('Invalid fixture port')
const host = fixture ? '127.0.0.1' : process.env.HOST || '0.0.0.0'
const port = fixture ? 0 : Number(process.env.PORT || 18766)
const siteRoot = path.resolve(process.env.SITE_ROOT || 'viewer_verify_output/workstation_web/site')
const upstreamOrigin = fixture ? 'http://127.0.0.1:' + fixture : 'http://49.233.185.96'
const upstreamRequests = new Set()
const concurrency = Number(process.env.TERRA_IMAGERY_CONCURRENCY || 32)
const gateway = imageryGateway(upstreamOrigin, upstreamRequests, concurrency)
let dataRequests = 0
const aerial = workstationAerial(fixture ? {} : process.env, upstreamRequests, {dataRequests: () => dataRequests})
// Reuse TCP connections only while there is overlapping GET/HEAD work.
// Batches have separate lifetimes, so they cannot keep this pool alive.
const proxyAgent = new http.Agent({keepAlive: true, maxFreeSockets: 6})
let proxyActive = 0
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml'
}

function proxy(req, res) {
  ++dataRequests
  // Keep the upstream fixed and preserve the SDK's same-origin data routes.
  const upstream = http.request(upstreamOrigin + req.url, {
    method: req.method,
    headers: {
      accept: req.headers.accept || '*/*',
      'user-agent': 'TerraWorkstationWeb/20261006'
    },
    agent: proxyAgent
  }, response => {
    const headers = Object.assign({}, response.headers)
    delete headers.connection
    delete headers['keep-alive']
    if (req.url.startsWith(endpoint)) headers['x-terra-imagery-stream'] = '1'
    res.writeHead(response.statusCode || 502, headers)
    response.on('error', () => res.destroy())
    response.pipe(res)
  })
  upstreamRequests.add(upstream)
  ++proxyActive
  upstream.on('close', () => {
    upstreamRequests.delete(upstream)
    if (--proxyActive === 0) proxyAgent.destroy()
  })
  upstream.setTimeout(30000, () => upstream.destroy(new Error('upstream timeout')))
  upstream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end('{"error":"data_service_unavailable"}\n')
    } else res.destroy()
  })
  res.on('close', () => { if (!res.writableFinished) upstream.destroy() })
  req.on('aborted', () => upstream.destroy())
  upstream.end()
}

async function staticFile(req, res, pathname) {
  let decoded
  try { decoded = decodeURIComponent(pathname) } catch (_) {
    res.writeHead(400); res.end(); return
  }
  let file = path.resolve(siteRoot, '.' + decoded)
  if (file !== siteRoot && !file.startsWith(siteRoot + path.sep)) {
    res.writeHead(403); res.end(); return
  }
  try {
    const stat = await fs.promises.stat(file)
    if (stat.isDirectory()) file = path.join(file, 'index.html')
    const actual = await fs.promises.stat(file)
    if (!actual.isFile()) throw new Error('not a file')
    if (file === path.join(siteRoot, 'demo/globe/index.html')) {
      const sources = aerial.options(req)
      if (sources.length) {
        const page = await fs.promises.readFile(file, 'utf8')
        res.writeHead(200, {'Content-Type': types['.html'], 'Cache-Control': 'no-store'})
        res.end(req.method === 'HEAD' ? '' : page.replace('</head>',
          '<meta name="terra-local-imagery" content="' + sources.join(',') + '"></head>'))
        return
      }
    }
    res.writeHead(200, {
      'Content-Type': types[path.extname(file)] || 'application/octet-stream',
      'Content-Length': actual.size,
      'Cache-Control': 'no-store'
    })
    if (req.method === 'HEAD') res.end()
    else {
      const stream = fs.createReadStream(file)
      stream.on('error', () => res.destroy())
      res.on('close', () => stream.destroy())
      stream.pipe(res)
    }
  } catch (_) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not found\n')
  }
}

const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === endpoint + 'batch') return gateway.handle(req, res)
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405); res.end(); return
  }
  // Reject authority-form input so URL parsing can never change the upstream.
  if (!req.url.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\')) {
    res.writeHead(400); res.end(); return
  }
  let url
  try { url = new URL(req.url, 'http://localhost') } catch (_) {
    res.writeHead(400); res.end(); return
  }
  if (req.url.startsWith(aerial.root) || url.pathname.startsWith(aerial.root)) {
    if (req.url !== url.pathname) { res.writeHead(400); res.end(); return }
    return aerial.handle(req, res)
  } else if (url.pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify({ service: 'terra-sdk-web-local', status: 'ok',
      upstream: upstreamOrigin, activeUpstreamRequests: upstreamRequests.size }) + '\n')
  } else if (url.pathname === '/favicon.ico') {
    res.writeHead(204); res.end()
  } else if (url.pathname.startsWith('/terra/v1/')) {
    proxy(req, res)
  } else if (url.pathname === '/') {
    res.writeHead(302, { Location: '/demo/globe/?imagery=tianditu-img-c', 'Cache-Control': 'no-store' })
    res.end()
  } else staticFile(req, res, url.pathname)
})

function stop() {
  gateway.close()
  aerial.close()
  upstreamRequests.forEach(request => request.destroy())
  proxyAgent.destroy()
  server.close(() => process.exit(0))
  server.closeIdleConnections()
  setTimeout(() => { server.closeAllConnections(); process.exit(0) }, 5000).unref()
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
server.listen(port, host, () => console.log('[terra-sdk-web-local] ready host=' + host +
  ' port=' + server.address().port + ' upstream=' + upstreamOrigin + ' imageryConcurrency=' + concurrency + ' site=' + siteRoot))
