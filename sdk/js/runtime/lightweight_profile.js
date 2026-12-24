'use strict'

const desktopWeb = typeof TERRA_DESKTOP_WEB === 'undefined' || TERRA_DESKTOP_WEB

const MiB = 1048576
const presets = Object.freeze({
  mini: {dpr: 1.75, sse: 1.8, wasm: 36, input: 8, cpu: 48, geometry: 12, textures: 36, tiles: 96, records: 5, heights: 15, maxHorizonFragments: 48},
  mobile: {dpr: 2, sse: 1.5, wasm: 64, input: 12, cpu: 80, geometry: 24, textures: 96, tiles: 256, records: 10, heights: 26, maxHorizonFragments: 72},
  desktop: {dpr: 2, sse: 1.25, wasm: 160, input: 16, cpu: 184, geometry: 80, textures: 192, tiles: 384, records: 20, heights: 80, maxHorizonFragments: 150}
})

function cap(options, key, fallback) {
  if (options[key] === undefined) return fallback
  if (!Number.isSafeInteger(options[key]) || options[key] <= 0) throw Error('Invalid ' + key)
  return Math.min(options[key], fallback)
}

function lightweightProfile(name, options = {}) {
  if (!Object.prototype.hasOwnProperty.call(presets, name)) throw Error('Unknown terrain quality profile')
  const value = presets[name]
  const browserDesktop = desktopWeb && name === 'desktop'
  const framebufferBytes = (name === 'mini' ? 6 : name === 'mobile' ? 12 : 32) * MiB
  const baselineTotal = (value.cpu + (name === 'desktop' ? 200 : value.geometry + value.textures)) * MiB
  // Desktop GPU budget: 216 MiB shared surface (80 MiB geometry, 192 MiB
  // texture pool) + 24 MiB optional feedback = 240 MiB total GPU, preserving
  // 24 MiB input (12 MiB workspace + 12 MiB protected LRU).
  const baseDesktopTotal = (value.cpu + 216) * MiB + framebufferBytes
  const desktopSurfaceTotal = baseDesktopTotal + 24 * MiB
  const defaultTotal = browserDesktop ? desktopSurfaceTotal + 24 * MiB : baselineTotal
  const total = cap(options, 'maximumResourceBytes', defaultTotal)
  const feedbackGpu = browserDesktop ? Math.max(0, total - desktopSurfaceTotal) : 0
  const extraCpu = browserDesktop ? Math.max(0, total - baseDesktopTotal - feedbackGpu) : 0
  const cpu = Math.floor(value.cpu * MiB * Math.min(total, baselineTotal) / baselineTotal) + extraCpu
  const gpu = total - cpu - framebufferBytes
  const surfaceGpu = gpu - feedbackGpu
  const input = Math.min(value.input * MiB + Math.floor(extraCpu / 3), Math.floor(cpu / 6))
  const wasm = Math.min(value.wasm * MiB, Math.floor((cpu - input) / 65536) * 65536)
  if (wasm < 16 * MiB || gpu <= 0) throw Error('Resource budget cannot hold the initial terrain instance and framebuffer')
  const geometry = cap(options, 'maximumTerrainMeshBytes', Math.min(value.geometry * MiB, surfaceGpu))
  const textures = cap(options, 'maximumImageryBytes', Math.min(value.textures * MiB, surfaceGpu))
  const residentInput = name === 'desktop'
    ? (input >= 16 * MiB ? Math.floor(input / 2) : input >= 8 * MiB ? Math.floor(input / 4) : 0)
    : name === 'mobile'
      ? (input >= 8 * MiB ? Math.floor(input / 3) : 0)
      : (input >= 8 * MiB ? Math.floor(input / 4) : 0)
  const maximumConcurrentDecodes = name === 'desktop' ? 6 : name === 'mobile' ? 3 : 2
  // Wider HTTP/2 or sharded GET windows are opt-in. Physical requests still
  // reserve the full encoded response workspace and share the same CPU cap.
  const imageryConcurrentRequests = cap(options, 'maximumTextureRequests',
    browserDesktop && options.maximumTextureRequests !== undefined ? 48 : name === 'desktop' ? 8 : name === 'mobile' ? 6 : 4)
  const terrainConcurrentRequests = cap(options, 'maximumTerrainRequests', name === 'desktop' ? 8 : name === 'mobile' ? 4 : 3)
  const maxHorizonFragments = cap(options, 'maxHorizonFragments', value.maxHorizonFragments)
  return {name, framebufferBytes, dpr: value.dpr, sse: value.sse, maxHorizonFragments,
    core: {maximumMemoryBytes: wasm, recordBytes: Math.min(geometry, value.records * MiB, Math.floor(wasm / 5)),
      heightBytes: Math.min(geometry * 2, value.heights * MiB, Math.floor(wasm / 2)), maximumNodes: 8192},
    pipeline: {preferVisible: name === 'desktop', retainGeometry: name === 'desktop', retainTextures: name === 'desktop', maximumCpuBytes: cpu, maximumInputBytes: input,
      maximumResidentInputBytes: residentInput, maximumEntries: name === 'desktop' ? 8192 : 4096,
      maximumGpuBytes: gpu, maximumSurfaceGpuBytes: surfaceGpu, maximumGeometryBytes: geometry,
      maximumTextureBytes: textures, maximumTiles: browserDesktop ? 512 : value.tiles, maximumCpuAssets: 256,
      maximumUploadBatch: name === 'desktop' ? 16 : 4, maxHorizonFragments,
      ...(desktopWeb && name === 'desktop' ? {maximumSurfacePreparations: 16} : {}),
      maximumConcurrentDecodes, imageryConcurrentRequests, terrainConcurrentRequests,
      maximumConcurrentRequests: imageryConcurrentRequests, mipmaps: name === 'desktop'}}
}
module.exports = {lightweightProfile}
