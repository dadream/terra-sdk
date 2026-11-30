'use strict'

const MiB = 1048576
const presets = Object.freeze({
  mini: {dpr: 1.75, sse: 1.8, wasm: 36, input: 8, cpu: 48, geometry: 12, textures: 36, tiles: 96, records: 5, heights: 15},
  mobile: {dpr: 2, sse: 1.5, wasm: 64, input: 12, cpu: 80, geometry: 24, textures: 96, tiles: 256, records: 10, heights: 26},
  desktop: {dpr: 2, sse: 1.25, wasm: 160, input: 16, cpu: 184, geometry: 64, textures: 136, tiles: 384, records: 20, heights: 80}
})

function cap(options, key, fallback) {
  if (options[key] === undefined) return fallback
  if (!Number.isSafeInteger(options[key]) || options[key] <= 0) throw Error('Invalid ' + key)
  return Math.min(options[key], fallback)
}

function lightweightProfile(name, options = {}) {
  if (!Object.prototype.hasOwnProperty.call(presets, name)) throw Error('Unknown terrain quality profile')
  const value = presets[name]
  const framebufferBytes = (name === 'mini' ? 6 : name === 'mobile' ? 12 : 32) * MiB
  const defaultTotal = (value.cpu + value.geometry + value.textures) * MiB
  const total = cap(options, 'maximumResourceBytes', defaultTotal)
  const cpu = Math.floor(value.cpu * MiB * total / defaultTotal)
  const gpu = total - cpu - framebufferBytes
  const input = Math.min(value.input * MiB, Math.floor(cpu / 6))
  const wasm = Math.min(value.wasm * MiB, Math.floor((cpu - input) / 65536) * 65536)
  if (wasm < 16 * MiB || gpu <= 0) throw Error('Resource budget cannot hold the initial terrain instance and framebuffer')
  const geometry = cap(options, 'maximumTerrainMeshBytes', Math.min(value.geometry * MiB, gpu))
  const textures = cap(options, 'maximumImageryBytes', Math.min(value.textures * MiB, gpu))
  return {name, framebufferBytes, dpr: value.dpr, sse: value.sse,
    core: {maximumMemoryBytes: wasm, recordBytes: Math.min(geometry, value.records * MiB, Math.floor(wasm / 5)),
      heightBytes: Math.min(geometry * 2, value.heights * MiB, Math.floor(wasm / 2)), maximumNodes: 8192},
    pipeline: {preferVisible: name === 'desktop', retainGeometry: name === 'desktop', retainTextures: name === 'desktop', maximumCpuBytes: cpu, maximumInputBytes: input, maximumGpuBytes: gpu, maximumGeometryBytes: geometry,
      maximumTextureBytes: textures, maximumTiles: value.tiles, maximumCpuAssets: 256,
      maximumConcurrentRequests: cap(options, 'maximumTextureRequests', name === 'mini' ? 4 : 6), mipmaps: name === 'desktop'}}
}
module.exports = {lightweightProfile}
