'use strict'

// Bounded, independent caches per provider. The authenticated target URL is
// hashed, never written to disk or returned in response headers/diagnostics.
const fs = require('node:fs/promises')
const path = require('node:path')
const {createHash, randomUUID} = require('node:crypto')
const {inspectEncodedImage} = require('../sdk/js/imagery/encoded_image')
const tileLimit = 512 * 1024
const sourceNames = {'blue-marble': 'BLUE_MARBLE', 'tianditu-img-c': 'TIANDITU', 'tianditu-img-w': 'TIANDITU_W',
  'esri-world-imagery': 'ESRI', 'bing-aerial': 'BING'}
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function imageType(data) {
  if (data[0] === 255 && data[1] === 216) return 'image/jpeg'
  if (data[0] === 137 && data.toString('ascii', 1, 4) === 'PNG') return 'image/png'
}

function validImage(data, type, size) {
  try {
    const scan = inspectEncodedImage(data, {maximumBytes:tileLimit, maximumDimension:512, maximumPixels:512 ** 2,
      expectedWidth:size, expectedHeight:size})
    let result
    do { result = scan.next() } while (!result.done)
    return result.value.mimeType === type && result.value.componentBits <= 8
  } catch { return false }
}

// Cache only when the origin granted freshness. Never extend it on replay.
// Use the shorter of browser and shared lifetimes for downstream clients.
function lifetime(headers, limit, now) {
  const policy = headers['cache-control'] || ''
  if (!limit || headers['set-cookie'] || headers.vary && !/^accept-encoding$/i.test(headers.vary) ||
      /(?:^|,)\s*(?:no-store|no-cache|private)\b/i.test(policy)) return 0
  const age = Number(headers.age || 0)
  if (!Number.isFinite(age) || age < 0) return 0
  const date = Date.parse(headers.date)
  const elapsed = Math.max(age, Number.isFinite(date) ? (now - date) / 1000 : 0)
  const ages = [...policy.matchAll(/(?:^|,)\s*(?:s-maxage|max-age)\s*=\s*"?(\d+)"?\s*(?=,|$)/gi)].map(m => Number(m[1]))
  if (!ages.length && headers.expires)
    ages.push(Math.floor((Date.parse(headers.expires) - (Number.isFinite(date) ? date : now)) / 1000))
  if (!ages.length || !ages.every(Number.isSafeInteger)) return 0
  return Math.max(0, Math.floor(Math.min(limit, Math.min(...ages) - elapsed)))
}

function limits(env, id) {
  function value(key, fallback, max) {
    const name = 'TERRA_IMAGERY_' + key
    const n = Number(env[name + '_' + sourceNames[id]] ?? env[name] ?? fallback)
    if (!Number.isInteger(n) || n < 0 || n > max) throw Error('Invalid imagery cache limit ' + key)
    return n
  }
  return {memory: value('MEMORY_MIB', 16, 2048) * 1048576,
    disk: value('DISK_MIB', 128, 65536) * 1048576, ttl: value('TTL_SECONDS', 86400, 31536000)}
}

// One index per process and cache directory. Each file is committed by
// rename. Expiry and digest are in the filename, so restarts need no DB.
class TileDisk {
  constructor(dir, max, counts) {
    this.dir = dir
    this.max = max
    this.counts = counts
    this.entries = new Map()
    this.bytes = 0
    this.tail = Promise.resolve()
    this.enqueue(() => this.open())
  }
  enqueue(fn) {
    return this.tail = this.tail.then(fn).catch(() => { ++this.counts.diskErrors })
  }
  async open() {
    await fs.mkdir(this.dir, {recursive: true, mode: 0o700})
    const names = await fs.readdir(this.dir, {withFileTypes: true})
    for (const {name} of names.filter(e => e.isFile())) {
      const m = /^([0-9a-f]{64})\.(\d{13})\.(\d{1,6})\.([0-9a-f]{64})\.tile$/.exec(name)
      if (!m) continue
      const file = path.join(this.dir, name)
      const size = +m[3]
      if (!size || size > tileLimit || +m[2] <= Date.now() || this.entries.has(m[1])) {
        await fs.unlink(file)
        continue
      }
      await this.reserve(size)
      this.entries.set(m[1], {file, size, expiry: +m[2], digest: m[4]})
      this.bytes += size
    }
  }
  async remove(key) {
    const old = this.entries.get(key)
    if (!old) return
    await fs.unlink(old.file).catch(e => { if (e.code !== 'ENOENT') throw e })
    this.bytes -= old.size
    this.entries.delete(key)
  }
  async reserve(size) {
    while (this.bytes + size > this.max || this.entries.size >= 32768)
      await this.remove(this.entries.keys().next().value)
  }
  read(key, size) {
    return this.enqueue(async () => {
      const e = this.entries.get(key)
      if (!e) return
      if (e.expiry <= Date.now()) return this.remove(key)
      const stream = await fs.open(e.file,'r')
      const data = Buffer.alloc(e.size)
      let valid
      try {
        const stat = await stream.stat()
        valid = stat.isFile() && stat.size === e.size && (await stream.read(data)).bytesRead === e.size
      } finally { await stream.close() }
      if (!valid || sha(data) !== e.digest || !validImage(data,imageType(data),size)) {
        ++this.counts.diskErrors
        return this.remove(key)
      }
      this.entries.delete(key)
      this.entries.set(key, e)
      return {data, expiry:e.expiry, digest:e.digest}
    })
  }
  write(key, {data, expiry, digest}) {
    return this.enqueue(async () => {
      await this.remove(key)
      await this.reserve(data.length)
      const file = path.join(this.dir, key + '.' + expiry + '.' + data.length + '.' + digest + '.tile')
      const tmp = file + '.' + randomUUID()
      try {
        await fs.writeFile(tmp, data, {flag:'wx', mode:0o600})
        await fs.rename(tmp, file)
      } catch (e) {
        await fs.unlink(tmp).catch(() => {})
        throw e
      }
      this.entries.set(key, {file, size:data.length, expiry, digest})
      this.bytes += data.length
    })
  }
}

function tileCache(env = {}) {
  const dir = env.TERRA_IMAGERY_CACHE_DIR
  if (dir && !path.isAbsolute(dir)) throw Error('Expected an absolute imagery cache directory')
  const stores = new Map(), flights = new Map()
  const stats = {}
  for (const [id, label] of Object.entries(sourceNames)) {
    const {memory, disk, ttl} = limits(env,id)
    const counts = stats[id] = {memoryHits:0, diskHits:0, diskErrors:0, misses:0, joined:0, entries:0, bytes:0}
    const files = dir && disk && ttl ? new TileDisk(path.join(dir, label), disk, counts) : null
    const revision = env['TERRA_IMAGERY_REVISION_' + label] || env.TERRA_IMAGERY_REVISION || ''
    stores.set(id, {memory, files, ttl, counts, revision, entries:new Map()})
  }
  function forget(store, key) {
    const old = store.entries.get(key)
    if (old) {
      store.entries.delete(key)
      store.counts.bytes -= old.data.length
      --store.counts.entries
    }
  }
  function promote(store, key, item) {
    if (item.data.length > store.memory) return
    forget(store, key)
    while (store.counts.bytes + item.data.length > store.memory || store.entries.size >= 8192)
      forget(store,store.entries.keys().next().value)
    store.entries.set(key,item)
    store.counts.bytes += item.data.length
    ++store.counts.entries
  }
  async function load(store, key, fetch, controller, bypass, size) {
    const {counts, files} = store
    const current = () => !controller.signal.aborted
    const time = Date.now()
    let item = bypass ? null : store.entries.get(key), from = 'memory'
    if (item && item.expiry <= time) { forget(store, key); item = null }
    if (!item && !bypass && files) { item = await files.read(key,size); from = 'disk' }
    if (!current()) return {status:499}
    if (item && item.expiry > Date.now()) {
      ++counts[from + 'Hits']
      promote(store, key, item)
      return {status:200, ...item, cache:from, type:imageType(item.data)}
    }
    ++counts.misses
    const result = await fetch(controller.signal)
    const {status, headers, data, type} = result
    if (status !== 200 || !type || !data?.length || !current() || bypass) return result
    const ttl = lifetime(headers, store.ttl, Date.now())
    if (!ttl) return result
    // Only structurally valid tiles can enter persistent storage or a GET
    // cache. Use the exact same bounded JPEG/PNG inspection as the SDK.
    if (!validImage(data,type,size)) return {status:502,invalid:true}
    item = {data, expiry:Date.now() + 1000 * ttl, digest:sha(data)}
    promote(store, key, item)
    if (files) await files.write(key, item)
    return {status, type, ...item, cache:'miss'}
  }

  // A disconnect releases one observer. Cancel the physical request only
  // after the final GET or batch consumer has abandoned the tile.
  function read(id, url, fetch, signal, bypass = false, size = 256) {
    const store = stores.get(id)
    const key = sha(JSON.stringify([id,store.revision,store.ttl,size,url]))
    const identity = (bypass ? 'fresh:' : '') + key
    let flight = flights.get(identity)
    if (signal.aborted) return Promise.resolve({status:499})
    if (!flight) {
      const controller = new AbortController()
      flight = {controller, refs:0, done:false}
      flights.set(identity, flight)
      flight.promise = load(store,key,fetch,controller,bypass,size).catch(() => ({status:502})).finally(() => {
        flight.done = true
        if (flights.get(identity) === flight) flights.delete(identity)
      })
    } else ++store.counts.joined
    ++flight.refs
    return new Promise(resolve => {
      let done = false
      function finish(value) {
        if (done) return
        done = true
        signal.removeEventListener('abort', cancel)
        if (!--flight.refs && !flight.done) {
          flights.delete(identity)
          flight.controller.abort()
        }
        resolve(value)
      }
      const cancel = () => finish({status:499})
      signal.addEventListener('abort', cancel, {once:true})
      flight.promise.then(finish)
    })
  }
  return {read, stats, close() {
    for (const flight of flights.values()) flight.controller.abort()
    return Promise.all(Array.from(stores.values(), s => s.files?.tail))
  }}
}

module.exports = {tileCache, tileLimit, imageType, lifetime}
