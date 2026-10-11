// Actual PNG decoding, GPU completion, orientation and offline context recovery.
// This fixture owns no network service and closes its GL context in all paths.
window.verifyEncodedResidency = async function (sdk) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 32
  const source = document.createElement('canvas'); source.width = source.height = 256
  const context = source.getContext('2d')
  context.fillStyle = '#f02010'; context.fillRect(0,0,256,128)
  context.fillStyle = '#1030e0'; context.fillRect(0,128,256,128)
  const blob = await new Promise(resolve => source.toBlob(resolve, 'image/png'))
  const gl = canvas.getContext('webgl2', {antialias: false})
  const lose = gl.getExtension('WEBGL_lose_context')
  let renderer, requests = 0, frameBuffer
  const require = (value, message) => { if (!value) throw Error(message) }
  const until = async (predicate, message) => {
    const deadline = performance.now() + 10000
    while (performance.now() < deadline) {
      if (predicate()) return
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    throw Error(message)
  }
  const tile = {level: 0, matrix: 0, row: 0, column: 0}, key = '0/0/0/0'
  const read = texture => {
    frameBuffer = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, frameBuffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    require(gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE, 'Texture framebuffer incomplete')
    const top = new Uint8Array(4), bottom = new Uint8Array(4)
    gl.readPixels(64,64,1,1,gl.RGBA,gl.UNSIGNED_BYTE,top)
    gl.readPixels(64,192,1,1,gl.RGBA,gl.UNSIGNED_BYTE,bottom)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(frameBuffer); frameBuffer = null
    return [...top,...bottom]
  }
  try {
    require(lose, 'Context loss extension unavailable')
    renderer = new sdk.webgl.TerraWebGlRenderer(canvas, {gl, mode: 'height', managedResources: true, workerPlanning: true,
      createTextureStore: sdk.testEncoded.createTextureStore,
      textureDescriptor: {kind: 'global-geodetic', tile_size: 256}, directTextureTargets: true, prefetchTextureAncestors: false,
      textureCacheBytes: 4*1024*1024, maximumTextureEntries: 16,
      urlForTile: () => 'https://fixture.invalid/imagery.png',
      fetchTextures: async () => { ++requests; return new Response(blob, {headers: {'content-type': 'image/png'}}) }})
    const store = renderer.textures
    require(store instanceof sdk.testEncoded.EncodedTextureStore, 'Browser factory bypassed encoded residency')
    renderer.setMeshFrame({sequence: 1, coverageComplete: true,
      projectionView: new Float64Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]), cameraPosition: [0,0,2]},
    [{resourceId: 1, flags: 0, key: {level: 0, i: 0, j: 0, k: 0}, fragment: 0,
      texture: tile, origin: [0,0,0], firstIndex: 0, indexCount: 4, vertexCount: 4}],
    new Map([[1, {resourceId: 1,
      positions: new Float32Array([-1,-1,0,1,-1,0,-1,1,0,1,1,0]),
      textureUv: new Float32Array([0,0,1,0,0,1,1,1])}]]), new Uint16Array([1,0,3,2]), {modelRevision: 1})
    store.sync([{texture: tile}], [])
    await until(() => { renderer.render(false); return store.gpuReady(key) }, 'PNG did not reach GPU')
    const entry = store.cache.entries.get(key), bytes = entry.byteSize, pixels = read(entry.value.texture)
    require(pixels.join(',') === '240,32,16,255,16,48,224,255', 'Decoded orientation/color changed: '+pixels)
    require(!entry.value.image && entry.value.blob.size === blob.size, 'GPU receipt retained decoded pixels')
    require(bytes === 349524 + blob.size && !store.cache.reservedBytes, 'Encoded/GPU ownership differs from actual payload')
    renderer.presentedTextures.set(key,tile); store.refreshProtection()
    const fetched = requests
    renderer.options.fetchTextures = () => { ++requests; throw Error('Offline recovery must not request images') }
    lose.loseContext()
    await until(() => renderer.contextLost, 'Context loss event missing')
    lose.restoreContext()
    await until(() => !renderer.contextLost, 'Context did not restore')
    await until(() => { renderer.render(false); return store.gpuReady(key) }, 'Encoded image did not restore')
    require(read(entry.value.texture).join(',') === pixels.join(','), 'Restored pixels changed')
    require(!entry.value.image && entry.byteSize === bytes && requests === fetched, 'Recovery retained pixels or used HTTP')
    require(gl.getError() === gl.NO_ERROR, 'Encoded recovery produced a GL error')
    return {recovered: true, requests, encodedBytes: blob.size, residentBytes: bytes, pixels}
  } finally {
    if (frameBuffer) gl.deleteFramebuffer(frameBuffer)
    if (renderer) renderer.destroy()
    if (lose && !gl.isContextLost()) lose.loseContext()
    canvas.remove(); source.remove()
    if (renderer) require(renderer.resourceLedger.bytes === 0, 'Encoded fixture left resource ownership after teardown')
  }
}
