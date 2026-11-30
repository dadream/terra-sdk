'use strict'

// Round each positive pixel error upward so reducing the precision never
// understates the required source level. Zero is the cleared background tag.
const encode = `
  uint tag=first+uint(quadrant), h=packHalf2x16(vec2(error,0.))&65535u;
  if(unpackHalf2x16(h).x<error) ++h;
  pixel=uvec4(tag&255u,tag>>8u,h&255u,h>>8u);`

function halfValue(code) {
  const exponent = code >> 10, fraction = code & 1023
  return exponent ? (1 + fraction / 1024) * 2 ** (exponent - 15) : fraction * 2 ** -24
}

async function read(gl, {width, height, draws, target}, draw) {
  const tags = 4 * draws.length + 1, bytes = width * height * 4
  if (tags > 65536) throw Error('Draws exceed the 16-bit feedback tag range')
  let low = 0, high = 0x7bff
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (halfValue(mid) <= target) low = mid
    else high = mid - 1
  }
  const maximum = new Uint16Array(tags), above = new Uint32Array(tags), at = new Uint32Array(tags)
  const chunk = new Uint8Array(Math.min(bytes, 8192 * 4))
  const buffer = gl.createBuffer()
  if (!buffer) throw Error('Could not create feedback pixel pack buffer')
  let fence, covered = 0
  const yieldTask = () => scheduler.postTask(() => {}, {priority:'background'})
  const timing = {colorDepthAndPackBytes:bytes * 3, reductionArrayBytes:maximum.byteLength +
    above.byteLength + at.byteLength + chunk.byteLength, drawSlices:[], readSlices:[]}
  try {
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer)
    gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ)
    // Complete the untimed resident geometry uploads before measuring feedback.
    gl.finish()
    const started = performance.now()
    let slice = started
    for (let i = 0; i < draws.length; ++i) {
      draw(draws[i], i)
      if (performance.now() - slice >= 1.25 || i + 1 === draws.length) {
        timing.drawSlices.push(performance.now() - slice)
        await yieldTask()
        slice = performance.now()
      }
    }
    const issued = performance.now()
    timing.drawWallMs = issued - started
    gl.readPixels(0, 0, width, height, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, 0)
    fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    if (!fence) throw Error('Could not fence the pixel transfer')
    gl.flush()
    timing.readCommandMs = performance.now() - issued
    for (;;) {
      const status = gl.clientWaitSync(fence, 0, 0)
      if (status === gl.WAIT_FAILED) throw Error('Feedback transfer fence failed')
      if (status !== gl.TIMEOUT_EXPIRED) break
      await new Promise(requestAnimationFrame)
    }
    timing.fenceWaitMs = performance.now() - issued - timing.readCommandMs
    for (let offset = 0; offset < bytes; offset += chunk.length) {
      const start = performance.now(), count = Math.min(chunk.length, bytes - offset)
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, offset, chunk, 0, count)
      for (let i = 0; i < count; i += 4) {
        const tag = chunk[i] + 256 * chunk[i+1]
        if (!tag) continue
        const code = chunk[i+2] + 256 * chunk[i+3]
        if (tag >= tags || !code || code >= 0x7c00) throw Error('Invalid packed feedback pixel')
        ++covered
        if (code > low) ++above[tag]
        if (code > maximum[tag]) { maximum[tag] = code; at[tag] = (offset + i) / 4 }
      }
      timing.readSlices.push(performance.now() - start)
      await yieldTask()
    }
    if (gl.getError() !== gl.NO_ERROR) throw Error('Packed pixel feedback failed')
    const visible = new Map()
    for (let tag = 1; tag < tags; ++tag) if (maximum[tag]) {
      visible.set(tag - 1, {aboveTarget:above[tag], maxPixelError:halfValue(maximum[tag]),
        maxPixel:[at[tag] % width, height - 1 - Math.floor(at[tag] / width)]})
    }
    timing.totalMs = performance.now() - started
    return {visible, covered, timing}
  } finally {
    if (fence) gl.deleteSync(fence)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    gl.deleteBuffer(buffer)
  }
}

window.packedFeedback = {encode, read}
