'use strict'

// The server publishes an immutable snapshot. A workstation with no local
// snapshot passes through the same manifest and paths from the data server.
const http = require('node:http')
const fs = require('node:fs')
const crypto = require('node:crypto')
const {fnv1a64} = require('../sdk/js/core/viewer_common')

const base = '/terra/v1/datasets/'
const route = /^\/terra\/v1\/datasets\/(globe(?:-[a-f0-9]{16})?)\/(manifest|availability\.bin|bootstrap\.bin|(?:roots|patches)(?:\/-?\d{1,10}){3})$/
const immutable = 'public, max-age=31536000, immutable'
const checksum = bytes => 'fnv1a64:' + fnv1a64(bytes)
const maxPack = 4 * 1024 * 1024

function objectResponse(body, type, policy = immutable) {
  const digest = checksum(body)
  return {code: 200, body, headers: {
    'content-type': type, 'content-length': String(body.length),
    'cache-control': policy, 'x-terra-format-version': '1', 'x-terra-checksum': digest,
    etag: '"' + digest.replace(':', '-') + '-' + body.length + '"'
  }}
}

function snapshot(prefix, databaseHash) {
  if (!prefix) return null
  if (!/^[a-f0-9]{64}$/.test(databaseHash || '')) throw Error('Expected a verified database revision')
  const read = (suffix, limit) => {
    const path = prefix + suffix
    if (fs.statSync(path).size > limit) throw Error('Oversized terrain snapshot')
    return fs.readFileSync(path)
  }
  const bytes = read('.bootstrap.bin', maxPack)
  const index = read('.availability.json', 1024 * 1024)
  const availability = JSON.parse(index)
  const max = availability.max_reconstructable_level
  if (availability.root_patch_count !== 8 || typeof availability.prefix_closed !== 'boolean' ||
      !(max === null || (Number.isInteger(max) && max >= 0 && max <= 30)) ||
      bytes.toString('ascii', 0, 4) !== 'TBT1' || bytes.readUInt32LE(4) > 4096)
    throw Error('Inconsistent terrain snapshot')
  const closed = availability.prefix_closed && availability.unreachable_count === 0 &&
    availability.missing_parent_count === 0 && max !== null
  if (availability.prefix_closed && !closed) throw Error('Missing proof of terrain closure')
  const id = 'globe-' + crypto.createHash('sha256').update(databaseHash).update(index).update(bytes).digest('hex').slice(0, 16)
  const url = base + id + '/'
  const pack = objectResponse(bytes, 'application/octet-stream')
  const summary = objectResponse(index, 'application/json')
  function manifest(raw) {
    const value = JSON.parse(raw)
    if (value.dataset_id !== 'globe' || value.patch_dim !== 64 || value.transform?.root_count !== 8 ||
        value.srs !== 'EPSG:4326' || value.format_version !== 1) throw Error('Unexpected terrain repository')
    value.content_revision = id
    value.endpoints = {root: url + 'roots/{i}/{j}/{k}', detail: url + 'patches/{i}/{j}/{k}'}
    value.bootstrap = {version: 1, url: url + 'bootstrap.bin', bytes: bytes.length, checksum: checksum(bytes)}
    value.availability = {url: url + 'availability.bin', prefix_closed: availability.prefix_closed,
      max_detail_record_level: availability.max_detail_record_level, root_patch_count: availability.root_patch_count,
      detail_patch_count: availability.detail_patch_count}
    if (max !== null) {
      value.availability.max_reconstructable_level = max
      value.availability.data_max_level = max
    }
    return objectResponse(Buffer.from(JSON.stringify(value) + '\n'),
      'application/vnd.terra.dataset+json;version=1', 'public, max-age=60, must-revalidate')
  }
  return {id, pack, summary, manifest, closed}
}

function terrainGateway(origin, upstream, {assets, onRequest, concurrency = 12, maxBytes = 16 * 1024 * 1024} = {}) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 64 ||
      !Number.isInteger(maxBytes) || maxBytes < 0 || maxBytes > 256 * 1024 * 1024)
    throw Error('Invalid terrain gateway budget')
  const agent = new http.Agent({keepAlive: true, maxSockets: concurrency, maxFreeSockets: 4})
  const cache = new Map(), pending = new Map()
  let size = 0, hits = 0, shared = 0, reads = 0, closed = false
  function drop(key) {
    const entry = cache.get(key)
    if (entry) { cache.delete(key); size -= entry.cost }
  }
  function remember(key, result) {
    const policy = result.headers['cache-control'] || ''
    const seconds = Number(/(?:^|,)\s*max-age=(\d+)/i.exec(policy)?.[1])
    if (!(result.code === 200 || result.code === 404 && result.headers['x-terra-no-descendants'] === '1') ||
        !seconds || !/\bpublic\b/i.test(policy) ||
        /no-store|private|no-cache/i.test(policy) || !result.headers['x-terra-checksum']) return
    const cost = 512 + result.body.length
    const age = Number(result.headers.age || 0)
    if (cost > maxBytes || !Number.isFinite(age) || age < 0 || age >= seconds) return
    drop(key)
    while (size + cost > maxBytes) drop(cache.keys().next().value)
    const created = Date.now() - age * 1000
    cache.set(key, {result, cost, created, expires: created + Math.min(seconds, 31536000) * 1000})
    size += cost
  }
  function send(req, res, result) {
    if (res.destroyed) return
    const headers = {...result.headers}
    const match = req.headers['if-none-match']
    const unchanged = result.code === 200 && headers.etag && match &&
      match.split(',').some(item => item.trim() === '*' || item.trim().replace(/^W\//, '') === headers.etag)
    if (unchanged || result.code === 304) delete headers['content-length']
    res.writeHead(unchanged ? 304 : result.code, headers)
    res.end(unchanged || req.method === 'HEAD' ? undefined : result.body)
  }
  function error(code) {
    return {code, headers: {'cache-control': 'no-store', 'content-type': 'application/problem+json'},
      body: Buffer.from('{"error":{"code":"terrain_gateway_error"}}\n')}
  }
  function handle(req, res) {
    const parts = route.exec(req.url)
    if (!parts) return false
    const [, dataset, path] = parts
    onRequest?.()
    if (assets) {
      if (dataset !== 'globe' && dataset !== assets.id) { send(req, res, error(404)); return true }
      if (path === 'bootstrap.bin' || path === 'availability.bin') {
        const item = path === 'bootstrap.bin' ? assets.pack : assets.summary
        send(req, res, dataset === 'globe'
          ? {...item, headers: {...item.headers, 'cache-control': 'no-cache'}} : item)
        return true
      }
    }
    const key = req.url
    const cached = cache.get(key)
    const bypass = /no-cache|no-store|max-age=0/i.test(req.headers['cache-control'] || '')
    if (!bypass && cached && cached.expires > Date.now()) {
      ++hits
      cache.delete(key)
      cache.set(key, cached)
      send(req, res, {...cached.result, headers: {...cached.result.headers,
        age: String(Math.floor((Date.now() - cached.created) / 1000))}})
      return true
    }
    if (cached) drop(key)
    // A rewritten manifest has its own validators. Only forward conditions
    // when the downstream bytes and upstream bytes are identical.
    const transform = assets && path === 'manifest'
    const condition = transform ? null : req.headers['if-none-match']
    const group = key + '\n' + (condition || '')
    let job = pending.get(group)
    if (!job) {
      if (closed || pending.size >= 256) { send(req, res, error(503)); return true }
      const headers = {accept: '*/*', 'user-agent': 'TerraTerrainGateway/1'}
      if (condition) headers['if-none-match'] = condition
      const upstreamPath = assets ? base + 'globe/' + path : key
      const request = http.get(origin + upstreamPath, {agent, headers})
      ++reads
      upstream.add(request)
      job = {clients: new Map(), request}
      pending.set(group, job)
      const timer = setTimeout(() => { finish(error(504)); request.destroy() }, 12000)
      function finish(result) {
        if (pending.get(group) !== job) return
        clearTimeout(timer)
        pending.delete(group)
        if (result) {
          remember(key, result)
          for (const [client, owner] of job.clients) send(owner, client, result)
        }
        job.clients.clear()
      }
      job.cancel = () => { finish(null); request.destroy() }
      request.on('close', () => {
        upstream.delete(request)
        if (!pending.size) agent.destroy()
        finish(error(502))
      })
      request.on('error', () => finish(error(502)))
      request.on('response', response => {
        const code = response.statusCode, h = response.headers
        const limit = path === 'bootstrap.bin' ? maxPack : path.includes('/') ? 72 * 1024 : 1024 * 1024
        const fail = () => { finish(error(502)); response.destroy() }
        response.on('error', fail)
        if (Number(h['content-length']) > limit || h['content-encoding'] ||
            ![200, 304, 400, 404, 405, 429, 500, 502, 503, 504].includes(code)) return fail()
        const chunks = []
        let length = 0
        response.on('data', chunk => {
          length += chunk.length
          if (length > limit) fail()
          else chunks.push(chunk)
        })
        response.on('end', () => {
          const body = Buffer.concat(chunks)
          if (!response.complete || (code === 200 && !length) ||
              ((code === 200 || code === 404) && h['x-terra-checksum'] &&
                checksum(body) !== h['x-terra-checksum'])) return fail()
          // A damaged pruning proof must never reach the viewer's negative
          // cache, even as a no-store HTTP response.
          if (!assets && code === 404 && dataset !== 'globe' && path.startsWith('patches/')) {
            let problem
            try { problem = JSON.parse(body) } catch { return fail() }
            const terminal = h['x-terra-no-descendants'] === '1'
            if (terminal || problem?.error?.descendants === 'none') {
              if (!terminal || !h['x-terra-checksum'] || body.length > 4096 ||
                  problem?.error?.code !== 'patch_not_found' || problem.error.descendants !== 'none') return fail()
            }
          }
          if (transform && code === 200) {
            try { finish(assets.manifest(body)) } catch { fail() }
            return
          }
          if (code === 404 && assets?.closed && dataset === assets.id && path.startsWith('patches/') &&
              body.length <= 4096) {
            let problem
            try { problem = JSON.parse(body) } catch { return fail() }
            if (problem?.error?.code === 'patch_not_found') {
              problem.error.descendants = 'none'
              const missing = objectResponse(Buffer.from(JSON.stringify(problem)), 'application/problem+json')
              missing.code = 404
              missing.headers['x-terra-no-descendants'] = '1'
              delete missing.headers.etag
              finish(missing)
              return
            }
          }
          const output = {}
          for (const name of ['cache-control', 'age', 'content-type', 'etag', 'x-terra-format-version',
            'x-terra-checksum', 'x-terra-no-descendants', 'last-modified', 'retry-after'])
            if (h[name]) output[name] = h[name]
          if (code !== 304) output['content-length'] = String(length)
          if (assets && dataset === 'globe' && path.includes('/') &&
              (code === 200 || code === 304) && /immutable/i.test(output['cache-control'] || ''))
            output['cache-control'] = 'public, max-age=60, must-revalidate'
          if (code !== 200 && code !== 304 && !(code === 404 && path.startsWith('patches/') &&
              dataset !== 'globe' && output['x-terra-no-descendants'] === '1' &&
              checksum(body) === output['x-terra-checksum'])) output['cache-control'] = 'no-store'
          finish({code, body, headers: output})
        })
      })
    } else ++shared
    if (job.clients.size >= 128) { send(req, res, error(503)); return true }
    job.clients.set(res, req)
    res.once('close', () => {
      if (job.clients.delete(res) && !job.clients.size) job.cancel()
    })
    return true
  }
  return {handle, stats: () => ({entries: cache.size, bytes: size, hits, shared, reads, pending: pending.size}),
    close() {
      closed = true
      for (const job of pending.values()) {
        for (const client of job.clients.keys()) client.destroy()
        job.cancel()
      }
      agent.destroy()
      cache.clear()
      size = 0
    }}
}
module.exports = {terrainGateway, snapshot}
