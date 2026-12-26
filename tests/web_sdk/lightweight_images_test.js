'use strict'

void (async function () {
  const report = {schema: 'terra.lightweight-images.v1', status: 'running', cases: [], cleanup: false}
  const api = window.TerraWebSdk
  const assert = (value, message) => { if (!value) throw Error(message) }
  const contexts = [], pipelines = [], references = []
  const base64 = buffer => {
    const bytes = new Uint8Array(buffer); let text = ''
    for (let start = 0; start < bytes.length; start += 4096)
      text += String.fromCharCode(...bytes.subarray(start, start + 4096))
    return btoa(text)
  }
  function load(image, source) {
    return new Promise((resolve, reject) => {
      image.onload = () => { image.onload = image.onerror = null; resolve(image) }
      image.onerror = () => { image.onload = image.onerror = null; reject(Error('Reference image failed')) }
      image.src = source
    })
  }
  function readTexture(gl, lease) {
    const texture = gl.createTexture(), target = gl.createFramebuffer()
    assert(texture && target, 'GL allocation failed')
    try {
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, lease.native)
      gl.bindFramebuffer(gl.FRAMEBUFFER, target)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
      const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER)
      if (complete !== gl.FRAMEBUFFER_COMPLETE)
        throw Error('Uploaded image is not renderable ' + JSON.stringify({complete, error: gl.getError(),
          kind: lease.native?.constructor?.name, width: lease.native?.width, height: lease.native?.height,
          contextLost: gl.isContextLost(), version: gl.getParameter(gl.VERSION)}))
      const pixels = new Uint8Array(lease.width * lease.height * 4)
      gl.readPixels(0, 0, lease.width, lease.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      assert(gl.getError() === gl.NO_ERROR, 'Image upload/readback failed')
      return pixels
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(target); gl.deleteTexture(texture)
      gl.finish() // Test cleanup only; this is not the production retirement policy.
    }
  }
  try {
    for (const type of ['webgl', 'webgl2']) for (const backend of ['bitmap', 'html-image-pool']) {
      const canvas = document.createElement('canvas'), gl = canvas.getContext(type, {antialias: false})
      assert(gl, type + ' unavailable'); contexts.push(gl)
      const tasks = api.tasks.createBrowserTaskRunner(canvas, {maximumSteps: 4})
      let requests = 0
      const transport = api.transport.createBrowserTransport({AbortController, setTimeout: (...args) => window.setTimeout(...args),
        clearTimeout: id => window.clearTimeout(id), fetch: (...args) => { ++requests; return window.fetch(...args) }})
      const decoder = backend === 'bitmap' ? api.browserImage.createBrowserImageDecoder(window, {maximumConcurrent: 1}) :
        api.miniImage.createMiniProgramImageDecoder({createImage: () => new Image()}, {arrayBufferToBase64: base64}, {maximumConcurrent: 1})
      let nativeFailures = 0
      const decode = decoder.decode.bind(decoder)
      decoder.decode = (...args) => {
        const job = decode(...args); job.promise.then(() => {}, () => { ++nativeFailures }); return job
      }
      const pipeline = new api.pipeline.FramePipeline({tasks, transport, imageDecoder: decoder,
        maximumConcurrentRequests: 2, maximumConcurrentDecodes: 1, maximumInputBytes: 4 * 1024 * 1024})
      pipelines.push(pipeline)
      const source = pipeline.createSource('offline-fixtures')
      const spec = {source, key: 'jpeg', url: '/tile.jpg', maxBytes: 32768,
        limits: {maximumBytes: 32768, maximumDimension: 256, maximumPixels: 65536, expectedWidth: 256, expectedHeight: 256}}
      const first = pipeline.requestImage(spec), second = pipeline.requestImage(spec)
      const [a, b] = await Promise.all([first.promise, second.promise])
      assert(a.native === b.native && requests === 1, 'Duplicate image demand created another producer')
      const pixels = readTexture(gl, a)
      const input = await pipeline.request(spec).promise
      const reference = new Image(); references.push(reference)
      await load(reference, 'data:image/jpeg;base64,' + base64(input.data.buffer.slice(input.data.byteOffset, input.data.byteOffset + input.data.byteLength)))
      const surface = document.createElement('canvas'); surface.width = surface.height = 256
      const context = surface.getContext('2d', {willReadFrequently: true}); context.drawImage(reference, 0, 0)
      const expected = context.getImageData(0, 0, 256, 256).data
      let maximumDifference = 0, differentBytes = 0
      for (let index = 0; index < pixels.length; ++index) {
        const difference = Math.abs(pixels[index] - expected[index])
        maximumDifference = Math.max(maximumDifference, difference); if (difference) ++differentBytes
      }
      assert(maximumDifference === 0, backend + ' upload differs from independent Canvas2D decoding')
      input.release(); a.release(); assert(pipeline.stats().imageLogicalDemand === 1, 'One lease released another owner')
      b.release()
      const tinySpec = {source, key: 'png', url: '/tile.png', maxBytes: 96,
        limits: {maximumBytes: 96, maximumDimension: 1, maximumPixels: 1, expectedWidth: 1, expectedHeight: 1}}
      const tiny = await pipeline.requestImage(tinySpec).promise
      assert(readTexture(gl, tiny).every(value => value === 0), 'Transparent PNG changed during native decode/upload')
      tiny.release()
      let rejected = false
      try { await pipeline.requestImage({...tinySpec, key: 'corrupt', url: '/corrupt.png'}).promise }
      catch (_) { rejected = true }
      assert(rejected && nativeFailures === 0, 'Corrupt PNG was not rejected before native decoding')
      rejected = false
      let pixelFailureAt = 'native-job', invalidLease = null
      try { invalidLease = await pipeline.requestImage({...tinySpec, key: 'invalid-jpeg', url: '/invalid.jpg'}).promise }
      catch (_) { rejected = true }
      if (backend === 'bitmap') assert(rejected && nativeFailures === 1, 'Bitmap pixel decode failure was not reported')
      else if (invalidLease) {
        // An HTML load callback can succeed while GL rejects the pixels. This
        // is a distinct upload failure; the future RenderHAL must not publish
        // its candidate texture. Native load is not a GPU upload receipt.
        assert(invalidLease.width === 1 && invalidLease.height === 1, 'Recovered image changed the admitted extent')
        try {
          assert(readTexture(gl, invalidLease).length === 4, 'Unexpected recovered image extent')
          pixelFailureAt = 'html-decoder-recovered-incomplete-jpeg'
        } catch (error) {
          pixelFailureAt = 'gl-upload-validation'
          assert(/not renderable|upload\/readback failed/.test(error.message), 'Unrelated GL failure')
          gl.getError() // Consume the expected test-injected upload error.
        }
        assert(pipeline.stats().imageResidentBytes > 4, 'Pooled image lost its work reservation')
        invalidLease.release()
      }
      const reset = await fetch('/tile.png'), resetBytes = await reset.arrayBuffer()
      await load(reference, 'data:image/png;base64,' + base64(resetBytes))
      references.pop()
      await pipeline.destroy()
      const stats = pipeline.stats(), native = decoder.stats()
      for (const name of ['inputBytes', 'physicalInFlight', 'physicalDecodes', 'imageRetirements', 'entries', 'imageEntries',
        'logicalDemand', 'imageLogicalDemand', 'internalInputDemand', 'inspectingImages']) assert(stats[name] === 0, name + ' leaked')
      assert(tasks.stats().pendingTasks === 0 && tasks.stats().pendingFrames === 0, 'TaskRunner retained callbacks')
      assert(native.ownedJobs === 0 && native.activeDecodes === 0 && native.activeDisposals === 0 && native.destroyed, 'Native jobs survived destroy')
      assert(requests === 4, 'Unexpected pipeline network request count')
      report.cases.push({type, backend, jpeg: [a.width, a.height], maximumDifference, differentBytes,
        managedPeakBytes: stats.peakInputBytes, requestCount: requests, nativeFailures, pixelFailureAt, native,
        platformScope: backend === 'bitmap' ? 'Real browser ImageBitmap' : 'Browser HTMLImageElement exercises the Mini Program adapter; this is not WX device acceptance'})
    }
    report.status = 'passed'
  } catch (error) { report.status = 'failed'; report.error = error.stack || String(error) }
  finally {
    try {
      for (const pipeline of pipelines) await pipeline.destroy()
      for (const image of references) { image.onload = image.onerror = null; image.removeAttribute('src') }
      for (const gl of contexts) { const extension = gl.getExtension('WEBGL_lose_context'); if (extension) extension.loseContext() }
      report.cleanup = pipelines.every(pipeline => pipeline.stats().inputBytes === 0)
    } catch (error) { report.status = 'failed'; report.cleanupError = error.stack || String(error) }
    document.getElementById('report').textContent = JSON.stringify(report)
    document.documentElement.dataset.terraStatus = report.status
  }
})()
