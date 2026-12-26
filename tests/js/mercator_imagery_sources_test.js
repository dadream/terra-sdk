'use strict'

const assert = require('assert')
const browser = require('../../adapters/browser/lightweight_viewer')
const mini = require('../../adapters/miniprogram/lightweight_viewer')
const profiles = require('../../sdk/js/imagery/terra_imagery_profiles')
const {createXyzImagerySource: xyz, createBingMapsImagerySource: bing, TerraViewer} = browser
const {ImageryGrid} = require('../../sdk/js/imagery/terra_imagery_adapter')
const {registerImageryCredits, displayedImageryCredits} = require('../../sdk/js/imagery/imagery_credits')
const {modelManifest, LightweightViewerRuntime} = require('../../sdk/js/runtime/lightweight_viewer')
const {redactSensitiveText, sanitizeDiagnosticDetail} = require('../../sdk/js/core/viewer_common')
const {providerTransport} = require('../../sdk/js/imagery/provider_transport')
const {ImageryResidencyPool} = require('../../sdk/js/imagery/imagery_residency_pool')
const {TerrainScene} = require('../../sdk/js/terrain/terrain_scene')
const {TerrainNavigation} = require('../../sdk/js/terrain/terrain_navigation')
const {bindAttribution} = require('../../adapters/browser/attribution')

function address(source, z, x, y) {
  return source.resolveTile(new ImageryGrid(source.texture).requestTile({
    level: z - source.matrixLevelOffset, column: x, row: y
  }))
}

const esri = {id: 'world', url: '/authorized/MapServer/tile/{z}/{y}/{x}', maximumLevel: 23}
function grid() {
  for (const api of [mini, profiles]) {
    assert.strictEqual(api.createXyzImagerySource, xyz)
    assert.strictEqual(api.createBingMapsImagerySource, bing)
  }
  const world = xyz({...esri, projection: 'EPSG:3857', tileSize: 512})
  assert.strictEqual(world.texture.tile_size, 512)
  assert.strictEqual(world.texture.kind, 'global-mercator')
  assert.strictEqual(world.texture.crs, 'EPSG:3857')
  assert.strictEqual(new ImageryGrid(world.texture).rootTiles().length, 1)
  assert.strictEqual(address(world, 0, 0, 0), '/authorized/MapServer/tile/0/0/0')
  assert.strictEqual(address(world, 4, -1, 5), '/authorized/MapServer/tile/4/5/15')
  assert.strictEqual(address(world, 4, 19, 5), '/authorized/MapServer/tile/4/5/3')
  assert.strictEqual(address(world, 23, 7, 9), '/authorized/MapServer/tile/23/9/7')
  assert.throws(() => address(world, 24, 7, 9))
  assert.throws(() => address(world, 4, 1, 16))
  assert.throws(() => address(world, 4, 1, -1))
  assert.throws(() => world.resolveTile({level: 1, matrix: 2, row: 1, column: 0}))
  const quad = xyz({id: 'quad', url: 'https://{s}.test.invalid/{quadkey}', subdomains: ['p0']})
  assert.strictEqual(new ImageryGrid(quad.texture).rootTiles().length, 4)
  assert.strictEqual(address(quad, 1, 0, 0), 'https://p0.test.invalid/0')
  assert.strictEqual(address(quad, 5, 1, 0), 'https://p0.test.invalid/00001')
  assert.strictEqual(address(quad, 3, 3, 5), 'https://p0.test.invalid/213')
  assert.strictEqual(address(quad, 10, 843, 388), 'https://p0.test.invalid/1321001211')
  for (const url of ['','/t/{z}/{x}','/{quadkey}/{z}','/q/{quadkey}/{unknown}',
    'https://{s}.test.invalid/{quadkey}', '//other.test/{quadkey}', '/\\other.test/{quadkey}',
    'https://user:password@other.test/{quadkey}', 'http://other.test/{quadkey}',
    'https://tiles.invalid:70000/{quadkey}', 'https:///{quadkey}', '/tiles#{quadkey}'])
    assert.throws(() => xyz({...esri, url}), url)
  for (const options of [{minimumLevel: -1}, {minimumLevel: 2}, {maximumLevel: 29},
    {minimumLevel: 1, maximumLevel: 0}, {attribution: {}}, {projection: 'EPSG:4326'},
    {origin: 'bottom-left'}, {tileSize: 300}])
    assert.throws(() => xyz({...esri, ...options}))
}

function fixture() {
  return {statusCode: 200, authenticationResultCode: 'ValidCredentials', copyright: 'Base',
    resourceSets: [{resources: []}, {resources: [{imageWidth: 256, imageHeight: 256,
      imageUrl: 'https://{subdomain}.test.invalid/{quadkey}.jpg?mkt={culture}',
      imageUrlSubdomains: ['a','b'], zoomMin: 1, zoomMax: 20, imageryProviders: [
        {attribution: 'NE', coverageAreas: [{bbox: [1, 1, 82, 179], zoomMin: 2, zoomMax: 19}]},
        {attribution: 'Date line', coverageAreas: [{bbox: [-85, 175, 85, -175], zoomMin: 1, zoomMax: 20}]},
        {attribution: 'Base', coverageAreas: []}
      ]}]}]}
}

async function official() {
  const id = 'air', controller = new AbortController(), signal = controller.signal
  const metadata = fixture()
  const source = await bing({id, culture: 'zh-Hans', signal, metadata: async input => {
    assert.strictEqual(input.signal, signal)
    return metadata
  }})
  metadata.resourceSets[1].resources[0].imageUrlSubdomains[0] = 'mutated'
  assert.strictEqual(address(source, 3, 3, 5), 'https://a.test.invalid/213.jpg?mkt=zh-Hans')
  assert.strictEqual(source.maximumLevel, 19)
  assert.strictEqual(source.matrixLevelOffset, 1)
  assert.deepStrictEqual(source.getAttributions([{level: 0, row: 0, column: 1}]), ['Base','Date line'])
  assert.deepStrictEqual(source.getAttributions([{level: 1, row: 0, column: 2}]), ['Base','NE'])
  assert.deepStrictEqual(source.getAttributions([{level: 1, row: 3, column: 1}]), ['Base'])
  for (const column of [0, 3]) {
    assert.deepStrictEqual(source.getAttributions([{level: 1, row: 2, column}]), ['Base','Date line'])
  }
  const all = Array.from({length: 16}, (_, index) => ({level: 1, row: index >> 2, column: index & 3}))
  assert.deepStrictEqual(source.getAttributions(all), ['Base','NE','Date line'])
  const old = {}, next = {}
  registerImageryCredits(old, source)
  registerImageryCredits(next, xyz({...esri, id, attribution: 'Next'}))
  const cut = {spec: {images: old}, resolved: [
    {subtiles: [{textureKey: 'imagery/0/1/0/2', previousTextureKey: 'imagery/0/0/0/0'}]},
    {visible: false, subtiles: [{textureKey: 'imagery/0/1/0/3'}]}
  ]}
  assert.deepStrictEqual(displayedImageryCredits(cut, next), ['Base','NE','Date line'])
  delete cut.resolved[0].subtiles[0].previousTextureKey
  assert.deepStrictEqual(displayedImageryCredits(cut, next), ['Base','NE'])
  cut.visible = [cut.resolved[1]]
  assert.deepStrictEqual(displayedImageryCredits(cut, next), ['Base','NE','Date line'])
  cut.visible = [cut.resolved[0]]
  const frame = {}
  const names = displayedImageryCredits(cut, next, frame)
  assert.deepStrictEqual(names, ['Base','NE'])
  assert.strictEqual(displayedImageryCredits(cut, next, frame), names)
  assert(Object.isFrozen(names))
  cut.spec.images = next
  assert.deepStrictEqual(displayedImageryCredits(cut, next), ['Next'])
  let refresh, node, removed
  const viewer = {runtime: {scene: {pipeline: {displayedCut: cut}, images: next}},
    on(name, fn) { assert.strictEqual(name, 'statechange'); refresh = fn },
    off(name, fn) { assert.strictEqual(fn, refresh); refresh = null }}
  const canvas = {parentElement: {appendChild(value) { node = value }},
    ownerDocument: {createElement() { return {style: {}, remove() { removed = true }} }}}
  const unbind = bindAttribution(viewer, {canvas})
  assert.strictEqual(node.textContent, 'Next')
  cut.spec.images = old
  refresh()
  assert.strictEqual(node.textContent, 'Base · NE')
  unbind(); assert(removed && !refresh)
  const attributionContainer = {textContent: 'prior'}
  const restore = bindAttribution(viewer, {canvas, attributionContainer})
  assert.strictEqual(attributionContainer.textContent, 'Base · NE')
  restore(); assert.strictEqual(attributionContainer.textContent, 'prior')

  for (const fields of [{imageWidth: 512}, {zoomMin: 3}, {zoomMax: 0}, {imageUrl: '/missing/{quadkey}/{x}'},
    {imageUrl: '/missing/{quadkey}/{foo}'}, {imageUrlSubdomains: []},
    {imageryProviders: [{attribution: 'Invalid', coverageAreas: [{bbox: [0, 0, 90, 90]}]}]}]) {
    const bad = fixture()
    Object.assign(bad.resourceSets[1].resources[0], fields)
    await assert.rejects(bing({id, metadata: bad}))
  }
  await assert.rejects(bing({id, metadata: {...metadata, statusCode: 401}}),
    {code: 'imagery_auth', status: 401, retryable: false})
  await assert.rejects(bing({id, metadata: {...metadata, authenticationResultCode: 'Rejected'}}),
    {code: 'imagery_auth', status: 401})
  await assert.rejects(bing({id, metadata: async () => { throw {status: 429, url: '?key=SENTINEL'} }}),
    {code: 'imagery_rate_limit', status: 429, retryable: true})
  await assert.rejects(bing({id, metadata: async () => { throw Error('discovery?key=SENTINEL') }}),
    error => error.message.includes('metadata') && !error.message.includes('SENTINEL'))
  let late
  const pending = bing({id, signal, metadata: () => new Promise(resolve => { late = resolve })})
  controller.abort()
  await assert.rejects(pending, {name: 'AbortError'})
  late(metadata)
  await assert.rejects(bing({id, signal, metadata}), {name: 'AbortError'})
}

function admission() {
  const raw = {schema: 'terra.dataset-manifest', schema_version: 1, dataset_id: 'planet',
    format_version: 1, patch_dim: 64, height_scale: 1, levels: {maximum: 0},
    transform: {kind: 'cylindrical', radius: 6378137, bounds: [[-180, -90], [180, 90]]},
    endpoints: {root: 'local:root', detail: 'local:detail'}, textures: []}
  const imagery = xyz(esri), mode = 'globe'
  const manifest = modelManifest(raw, {mode, imagery})
  assert.strictEqual(manifest.texture.kind, 'global-mercator')
  assert.throws(() => modelManifest(raw, {mode, imagery: {id: 'missing'}}))
  assert.throws(() => modelManifest(raw, {mode: 'planar', imagery}))
  const viewer = Object.assign(Object.create(TerraViewer.prototype), {mode, runtime: {
    manifest, switchImagerySource(descriptor) { this.manifest.texture = descriptor }
  }})
  const geodetic = browser.createTmsImagerySource({id: 'old', url: '/base/{z}/{x}/{y}',
    texture: {matrix_ids: ['old'], origin: 'bottom-left'}})
  viewer.imagerySource = imagery
  viewer.setImagerySource(geodetic)
  assert.strictEqual(manifest.texture.origin, 'bottom-left')
  viewer.setImagerySource(imagery)
  assert.strictEqual(manifest.texture.origin, 'top-left')
  assert(!manifest.texture.matrix_ids)
  const before = manifest.texture
  const reject = source => assert.throws(() => viewer.setImagerySource(source), {code: 'invalid_imagery_source'})
  reject({...imagery, texture: {...imagery.texture, origin: 'bottom-left'}})
  reject({...imagery, texture: {...imagery.texture, crs: 'EPSG:4326'}})
  reject({...imagery, tileScheme: 'global-geodetic'})
  reject({...imagery, resolveTile: undefined})
  reject({...imagery, texture: {...imagery.texture, url_template: 'http://other.test/{z}/{x}/{y}'}})
  assert.strictEqual(manifest.texture, before)
  viewer.mode = 'planar'
  reject(imagery)
}

function sourceGenerations() {
  const old = {identity: 'same-id'}, shown = {spec: {images: old, viewVersion: 2, achievedError: 1}}
  const scene = {
    images: old, previewVersion: 2, submitted: 1, targetPixelError: 1.25,
    navigation: {phase: 'settled', version: 2, preparedVersion: 2, metrics: {}, latest: {}},
    pipeline: {displayedCut: shown, queue: [], imageQueue: []},
    setImagerySource(descriptor, resolveTile) {
      this.images = {identity: descriptor.id}
      this.resolver = resolveTile
    }
  }
  registerImageryCredits(old, {attribution: 'Original'})
  const runtime = Object.assign(Object.create(LightweightViewerRuntime.prototype), {
    scene, profile: {name: 'desktop'}, budget: {lodThreshold: 1.25, devicePixelRatio: 1},
    debugOptions: {}, manifest: {radius: 6378137, texture: {id: old.identity}},
    tasks: {}, frameClock: {pendingState: () => ({})}, getView() {}, getTerrainState() {}, refresh() {}
  })
  const viewer = Object.assign(Object.create(TerraViewer.prototype), {mode: 'globe', runtime})
  const source = xyz({...esri, id: old.identity, attribution: 'Second'})
  viewer.setImagerySource(source)
  assert.strictEqual(viewer.getStatus().imageryAttribution, 'Original')
  const pending = scene.images
  const tile = {level: 2, matrix: 2, column: 1, row: 2}
  assert.strictEqual(scene.resolver(tile), '/authorized/MapServer/tile/2/2/1')
  viewer.setImagerySource(xyz({...esri, id: old.identity, attribution: 'Third',
    url: 'https://tiles.invalid/{z}/{x}/{y}'}))
  assert.strictEqual(scene.resolver(tile), 'https://tiles.invalid/2/1/2')
  assert.strictEqual(viewer.getStatus().imageryAttribution, 'Original')
  shown.spec.images = scene.images
  assert.strictEqual(viewer.getStatus().imageryAttribution, 'Third')
  assert.deepStrictEqual(displayedImageryCredits({spec: {images: pending}}, old), ['Second'])
  assert.strictEqual(viewer.getStatus().imageryAttribution, 'Third')
  viewer.setImagerySource(xyz({...esri, attribution: 'New id'}))
  const status = viewer.getStatus()
  assert.strictEqual(status.imageryId, old.identity)
  assert.strictEqual(status.requestedImageryId, esri.id)
  assert.strictEqual(status.imageryAttribution, 'Third')
  shown.spec.images = scene.images
  assert.strictEqual(viewer.getStatus().imageryAttribution, 'New id')
}

async function recovery() {
  let now = 0, timer = null, attempts = 0
  const tasks = {nowMs: () => now, platform: {
    setTimer(fn, delay) { assert(!timer); return timer = {fn, delay} },
    clearTimer(handle) { assert.strictEqual(handle, timer); timer = null }
  }}
  const metrics = {imageRetries: 0, imageRateLimits: 0, imageServerErrors: 0}
  const raw = {fetch() {
    ++attempts
    const reply = raw.next.shift()
    return {supportsPhysicalAbort: true, abort() {}, promise: reply instanceof Error ?
      Promise.reject(reply) : Promise.resolve(reply)}
  }}
  const service = providerTransport(raw, tasks, metrics)
  for (const error of [{status: 429, headers: {'Retry-After': '1'}}, {status: 503}, Error('offline')]) {
    raw.next = [error, {status: 200}]
    const request = service.fetch('/tile')
    await Promise.resolve()
    assert.strictEqual(timer.delay, error.status === 429 ? 1000 : 250)
    now += timer.delay; timer.fn(); timer = null
    assert.strictEqual((await request.promise).status, 200)
  }
  assert.strictEqual(metrics.imageRetries, 3)
  for (const [statuses, delays] of [
    [[502,504,200], [250,500]], [[504,502,502], [250,500]],
    [[502,503], [250]], [[503,502], [250]], [[502,403], [250]]
  ]) {
    raw.next = statuses.map(status => ({status}))
    const request = service.fetch('/tile')
    for (const delay of delays) {
      await Promise.resolve()
      await Promise.resolve()
      assert.strictEqual(timer.delay, delay)
      now += timer.delay; timer.fn(); timer = null
    }
    assert.strictEqual((await request.promise).status, statuses.at(-1))
    assert.strictEqual(raw.next.length, 0)
  }
  raw.next = [{status:502}, {status:504, headers:{'Retry-After':'45'}}]
  const backoff = service.fetch('/tile')
  await Promise.resolve()
  now += timer.delay; timer.fn(); timer = null
  assert.strictEqual((await backoff.promise).status, 504)
  raw.next = [{status: 503}]
  const pending = service.fetch('/tile')
  await Promise.resolve()
  pending.abort()
  await assert.rejects(pending.promise, {name: 'AbortError'})
  assert.strictEqual(timer, null)
  raw.next = [{status: 429, headers: {'Retry-After': '90'}}, {status: 200}]
  assert.strictEqual((await service.fetch('/tile').promise).status, 429)
  const count = attempts
  assert.strictEqual((await service.fetch('/another').promise).status, 429)
  assert.strictEqual(attempts, count)
  assert.strictEqual((await providerTransport(raw, tasks, metrics).fetch('/other-source').promise).status, 200)
}

// A 503 from the fourth required tile must not leave a blank startup (or
// the previous source) looking like a recoverable terrain capacity limit.
async function rootRecovery(switching) {
  const images = {identity:'new'}, old = {identity:'old'}, source = xyz({...esri, minimumLevel:1})
  const adapter = new ImageryGrid(source.texture), pool = new ImageryResidencyPool({
    sourceToken:images, imageryVersion:2, maximumTextureBytes:8 * 256 ** 2 * 4})
  const calls = new Map(), metrics = {imageRetries:0, imageServerErrors:0}
  const service = providerTransport({fetch(key) {
    const n = (calls.get(key) || 0) + 1
    calls.set(key,n)
    const status = key.endsWith('/1/1') && n < 3 ? 503 : 200
    return {promise:Promise.resolve({status}), supportsPhysicalAbort:true, abort() {}}
  }}, {nowMs:() => 0, platform:{setTimer:setImmediate, clearTimer:clearImmediate}}, metrics)
  const pipeline = {
    core:{onCaptureRelease:() => () => {}}, onSurfaceChange:() => () => {},
    queue:[], imageQueue:[], displayedCut:switching ? {spec:{images:old, viewVersion:1}} : null,
    admitPoolTexture({key,bytes}) {
      const request = service.fetch(key)
      return {cancel:request.abort, promise:request.promise.then(({status}) => {
        if (status !== 200) throw Object.assign(Error('unavailable'), {code:'image_http',status,retryable:true})
        return {epoch:pool.epoch,handle:{},bytes}
      })}
    }
  }
  const scene = Object.assign(Object.create(TerrainScene.prototype), {
    adapter, pipeline, images, poolSlots:new Map(), previewVersion:1, submitted:switching ? 2 : 0,
    targetPixelError:1.25, _mt:new Set(), resolveTile:source.resolveTile, _cap:() => true
  })
  const runtime = Object.assign(Object.create(LightweightViewerRuntime.prototype), {
    scene, profile:{name:'desktop'}, budget:{lodThreshold:1.25, devicePixelRatio:1},
    debugOptions:{}, manifest:{radius:6378137,texture:source.texture}, frameClock:{pendingState:() => ({})},
    options:{}, getView() {}, getTerrainState() {}, syncRegionalWarming() {}, publishState() {}
  })
  const viewer = Object.assign(Object.create(TerraViewer.prototype), {mode:'globe',runtime})
  const root = {release() {}}
  const nav = scene.navigation = new TerrainNavigation({
    pipeline, source:{}, recordUrl:assert.fail, onState:status => runtime.setStatus(status),
    async publish(capture, isRoot, work) {
      assert(isRoot)
      await scene._roots(pool,adapter,work)
      assert(pool.hasAllRoots(adapter.rootTiles()))
      pipeline.displayedCut = {spec:{images, viewVersion:1}}
      scene.submitted = 2
    }
  })
  if (switching) { nav.root = root; nav.restore = true }
  nav.converge = async (view, version, work, isRoot) => {
    nav.latest = {}
    if (isRoot) { await nav.publish(root,true,work); nav.root = root }
    return true
  }
  try {
    nav.setView({range:100},.001)
    assert.strictEqual(await nav.whenIdle(), 'failed')
    const failed = viewer.getStatus()
    assert.strictEqual(failed.scene.status,'failed')
    assert.strictEqual(failed.scene.error,'Root imagery HTTP 503')
    assert.deepStrictEqual(failed.scene.limitationReasons,['image-failure'])
    assert(!failed.scene.waitingReasons.includes('terrain-work'))
    assert.strictEqual(failed.scene.coverage.available,switching)
    if (switching) assert.strictEqual(failed.imageryId,old.identity)
    assert(nav.error.retryable)
    assert.strictEqual(metrics.imageRetries,1)
    assert.strictEqual(pool.stats().residentCount,3)
    viewer.retryFailed()
    assert.strictEqual(await nav.whenIdle(),'settled')
    const recovered = viewer.getStatus()
    assert.strictEqual(recovered.scene.error,null)
    assert(!recovered.scene.limitationReasons.includes('image-failure'))
    assert.strictEqual(recovered.imageryId,images.identity)
    assert.deepStrictEqual([...calls.values()].sort(),[1,1,1,3])
    assert.strictEqual(scene.poolSlots.size,0)
  } finally { await nav.destroy(); pool.destroy() }
}

async function main() {
  grid(); admission(); sourceGenerations(); await official(); await recovery()
  await rootRecovery(false); await rootRecovery(true)
  const details = {url: '/tile?code=SENTINEL&sig=SENTINEL&x=4', headers: {Authorization: 'Bearer SENTINEL'},
    error: {key: 'SENTINEL', cause: [{message: 'key=SENTINEL, x-api-key: SENTINEL'}]}}
  assert(!JSON.stringify(sanitizeDiagnosticDetail(details)).includes('SENTINEL'))
  assert.strictEqual(redactSensitiveText('Authorization: Bearer SENTINEL'), 'Authorization: [redacted]')
  console.log('XYZ, QuadKey, metadata, attribution, source switching, provider recovery and redaction passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
