'use strict'

// Measure the actual binary. Symbol attribution covers function bodies only;
// section framing, exports, data and other metadata remain separate costs.
const fs = require('fs')
const crypto = require('crypto')

function analyze(bytes, symbolMap = '') {
  const module = new WebAssembly.Module(bytes)
  const imported = WebAssembly.Module.imports(module).filter(value => value.kind === 'function')
  const names = new Map(), exports = new Map(), functions = [], sections = []
  const sectionNames = ['custom', 'type', 'import', 'function', 'table', 'memory',
    'global', 'export', 'start', 'element', 'code', 'data', 'data-count', 'tag']
  let offset = 8
  function uint() {
    let value = 0, shift = 0, byte
    do {
      if (offset >= bytes.length || shift >= 35) throw Error('Invalid Wasm integer')
      byte = bytes[offset++]; value += (byte & 127) * 2 ** shift; shift += 7
    } while (byte & 128)
    return value
  }
  function string() {
    const count = uint(), start = offset
    offset += count
    if (offset > bytes.length) throw Error('Invalid Wasm string')
    return bytes.subarray(start, offset).toString('utf8')
  }
  for (const line of symbolMap.split(/\r?\n/)) {
    const match = /^(\d+):(.*)$/.exec(line)
    // Emscripten's map already contains readable names, with WAT hex escapes.
    if (match) names.set(Number(match[1]), match[2].replace(/\\([0-9a-f]{2})/gi,
      (_, hex) => String.fromCharCode(parseInt(hex, 16))))
  }
  while (offset < bytes.length) {
    const start = offset, id = bytes[offset++], payloadBytes = uint(), payloadStart = offset
    const end = offset + payloadBytes
    if (end > bytes.length) throw Error('Invalid Wasm section length')
    const section = {id, name: sectionNames[id] || 'unknown', offset: start,
      bytes: end - start, payloadBytes}
    if (id === 0) section.customName = string()
    if (id === 7) {
      const count = uint()
      for (let n = 0; n < count; ++n) {
        const name = string(), kind = bytes[offset++], index = uint()
        if (kind === 0) exports.set(index, [...(exports.get(index) || []), name])
      }
    }
    if (id === 10) {
      const count = uint()
      section.functions = count
      for (let n = 0; n < count; ++n) {
        const entry = offset, bodyBytes = uint(), bodyOffset = offset
        offset += bodyBytes
        functions.push({index: imported.length + n, offset: bodyOffset,
          bodyBytes, bytes: offset - entry})
      }
      if (offset !== end) throw Error('Function sizes do not cover the code section')
    }
    if (offset > end || payloadStart > end) throw Error('Section parse overflow')
    sections.push(section)
    offset = end
  }
  const rawNames = functions.map(fn => names.get(fn.index) || (exports.get(fn.index) || []).join('|') || '')
  const groups = new Map()
  function group(name) {
    if (!name) return 'unattributed'
    // Classify the owning function, not all of the types in its arguments.
    const owner = name.split('(')[0]
    if (/^(?:std::|__|operator )/.test(owner)) return 'templates-and-runtime'
    for (const [label, pattern] of [
      ['imagery-and-surface-coordination', /imagery|surface_(?:model|projection|measurement|replacement)|region_compaction|triangle_projection|frame_packet/],
      ['codec-and-height-storage', /codec::|height_storage|record_storage/],
      ['lod', /lod_|selection_context/], ['mesh', /surface_mesh|patch_surface|surface_source|texture_grid|strip_indices/],
      ['height-query', /height_(?:query|demand|session)/], ['atmosphere', /atmosphere|perez|preetham/],
      ['digest', /sha256|digest/], ['camera-and-core', /camera|coordinate_transform|grid_|wmts|payload_budget/]
    ]) if (pattern.test(owner)) return label
    if (/^terra_/.test(owner)) return 'c-abi-other'
    return 'other'
  }
  functions.forEach((fn, index) => {
    fn.name = rawNames[index] || '(unnamed)'
    fn.exports = exports.get(fn.index) || []
    fn.group = group(fn.name === '(unnamed)' ? '' : fn.name)
    const value = groups.get(fn.group) || {name: fn.group, functions: 0, codeBytes: 0}
    ++value.functions; value.codeBytes += fn.bytes; groups.set(fn.group, value)
  })
  if (8 + sections.reduce((sum, section) => sum + section.bytes, 0) !== bytes.length)
    throw Error('Section sizes do not cover the binary')
  return {schema: 'terra.wasm-size.v1', bytes: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    importedFunctions: imported.length, definedFunctions: functions.length,
    exportedFunctions: WebAssembly.Module.exports(module).filter(value => value.kind === 'function').length,
    symbolMapEntries: names.size, attribution: 'Heuristic by owning symbol; code bytes only, not total module contribution.',
    headerBytes: 8, sections, groups: [...groups.values()].sort((a, b) => b.codeBytes - a.codeBytes),
    functions: functions.sort((a, b) => b.bytes - a.bytes)}
}

if (require.main === module) {
  if (!process.argv[2]) throw Error('Usage: node scripts/analyze_wasm_size.js binary.wasm [binary.wasm.symbols]')
  const result = analyze(fs.readFileSync(process.argv[2]), process.argv[3] ? fs.readFileSync(process.argv[3], 'utf8') : '')
  process.stdout.write(JSON.stringify(result, null, 2) + '\n')
}
module.exports = {analyze}
