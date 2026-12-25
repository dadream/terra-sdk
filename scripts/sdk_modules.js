const fs = require('fs')
const path = require('path')

const browserExports = Object.freeze({
  viewer: 'adapters/browser/terra_viewer.js',
  transport: 'adapters/browser/browser_request.js',
  wasm: 'adapters/wasm/terra_wasm.js',
  runtime: 'adapters/wasm/terra_globe_runtime.js',
  webgl: 'adapters/webgl/terra_webgl_renderer.js',
  common: 'sdk/js/core/terra_globe_common.js',
  imagery: 'sdk/js/imagery/terra_imagery_profiles.js'
})
const workerExports = Object.freeze({ worker: 'adapters/wasm/terra_worker_host.js' })
const miniprogramEntries = Object.freeze(Object.assign({}, browserExports, {
  viewer: 'adapters/miniprogram/terra_viewer.js',
  interaction: 'adapters/miniprogram/terra_miniprogram_interaction.js',
  transport: 'adapters/miniprogram/terra_cloudbase_transport.js'
}))
const requirePattern = /require\(\s*(['"])([^'"]+)\1\s*\)/g

function moduleGraph(root, entries) {
  const modules = new Map()
  function visit(id) {
    if (modules.has(id)) return
    if (!id.startsWith('sdk/js/') && !id.startsWith('adapters/')) {
      throw new Error(`SDK module is outside library directories: ${id}`)
    }
    const source = fs.readFileSync(path.join(root, id), 'utf8')
    const dependencies = {}
    for (const match of source.matchAll(requirePattern)) {
      const request = match[2]
      if (!request.startsWith('.')) throw new Error(`Unsupported SDK dependency: ${id}: ${request}`)
      let target = path.posix.normalize(path.posix.join(path.posix.dirname(id), request))
      if (!target.endsWith('.js')) target += '.js'
      if (id.startsWith('sdk/js/') && !target.startsWith('sdk/js/')) {
        throw new Error(`Portable SDK must not depend on adapters: ${id} -> ${target}`)
      }
      dependencies[request] = target
    }
    modules.set(id, { source, dependencies })
    Object.values(dependencies).forEach(visit)
  }
  Object.values(entries).forEach(visit)
  return modules
}

function browserBundle(root, entries = browserExports) {
  const modules = moduleGraph(root, entries)
  const wrapped = Array.from(modules).sort(([a], [b]) => a.localeCompare(b)).map(([id, module]) => {
    const source = module.source.replace(requirePattern, (match, quote, request) =>
      `require(${JSON.stringify(module.dependencies[request])})`)
    return `${JSON.stringify(id)}: function (require, module, exports) {\n${source}\n}`
  }).join(',\n')
  const exports = Object.entries(entries).map(([name, id]) =>
    `${JSON.stringify(name)}: localRequire(${JSON.stringify(id)})`).join(',\n')
  return `(function (global) {\n'use strict';\nconst modules = {\n${wrapped}\n};
const cache = {};
function localRequire(id) {
  if (!Object.prototype.hasOwnProperty.call(modules, id)) throw new Error('Unknown Terra module: ' + id);
  if (!cache[id]) {
    const module = { exports: {} };
    cache[id] = module;
    modules[id](localRequire, module, module.exports);
  }
  return cache[id].exports;
}
global.TerraWebSdk = {\n${exports}\n};
})(typeof self !== 'undefined' ? self : window);\n`
}

function stripGeneratedComments(source) {
  const comments = [], parts = []
  require('acorn').parse(source, {ecmaVersion: 2020, onComment: comments})
  let cursor = 0
  for (const {value, start, end} of comments) {
    if (/^!|@preserve|@license|@cc_on/.test(value)) continue
    parts.push(source.slice(cursor, start))
    // A comment can separate tokens or contain an ASI-significant newline.
    const newlines = value.match(/[\r\n\u2028\u2029]/g)
    parts.push(newlines ? newlines.join('') : ' ')
    cursor = end
  }
  parts.push(source.slice(cursor))
  return parts.join('')
}

// Keep line numbers, all lexemes and retained comments. The lightweight
// package also removes same-line spaces at unambiguous delimiters; unlike
// a source rewrite it preserves every token and diagnostic source line.
function stripGeneratedIndentation(source) {
  const protectedRanges = []
  require('acorn').parse(source, {
    ecmaVersion: 2020, onToken: protectedRanges, onComment: protectedRanges
  })
  protectedRanges.sort((a, b) => a.start - b.start)
  const parts = [], delimiter = /^[,;:=(){}\[\]]$/
  const operator=/^[+\-*/%<>=!~&|^?]+$/,edge=/[+\-*/%<>=!~&|^?.]/
  const joinsOperator=(left,right)=>{
    const a=source.slice(left.start,left.end),b=source.slice(right.start,right.end)
    // Do not merge adjacent operators, regex delimiters or a numeric dot.
    // The complete token/line-preserving receipt below is still mandatory.
    return (operator.test(a)||operator.test(b))&&!(edge.test(a.at(-1))&&edge.test(b[0]))
  }
  let cursor = 0, previous
  for (const range of protectedRanges) {
    let gap = source.slice(cursor,range.start)
    if (/[\r\n\u2028\u2029]/.test(gap))
      gap = gap.replace(/[ \t]+(?=[\r\n\u2028\u2029])|(?<=[\r\n\u2028\u2029])[ \t]+/g,'')
    else if (!previous || previous.type?.label && range.type?.label &&
      (delimiter.test(previous.type.label) || delimiter.test(range.type.label)||joinsOperator(previous,range))) gap = ''
    parts.push(gap,source.slice(range.start,range.end))
    previous = range; cursor = range.end
  }
  parts.push(source.slice(cursor))
  const result = parts.join(''), tokens = []
  require('acorn').parse(result,{ecmaVersion:2020,onToken:tokens})
  const original = protectedRanges.filter(row=>row.type?.label)
  if (tokens.length !== original.length || tokens.some((row,i)=>
    row.type.label !== original[i].type.label ||
    result.slice(row.start,row.end) !== source.slice(original[i].start,original[i].end)))
    throw Error('Generated spacing changed the SDK lexical contract')
  return result
}

function workerBundle(root) {
  return browserBundle(root, workerExports) + 'self.TerraWebSdk.worker.install(self);\n'
}

function stageModules(root, output, platform = 'all') {
  if (!['all', 'miniprogram'].includes(platform)) throw new Error('Unknown SDK platform')
  if (path.resolve(root) === path.resolve(output)) throw new Error('SDK staging must not overwrite source')
  const allEntries = Object.assign({}, browserExports, workerExports,
    { miniprogram: miniprogramEntries.viewer,
      interaction: miniprogramEntries.interaction, transport: miniprogramEntries.transport })
  const entries = platform === 'all' ? allEntries : miniprogramEntries
  const files = Array.from(moduleGraph(root, entries).keys()).concat('sdk/js/api/terra_viewer.d.ts')
  if (platform === 'all') files.push('adapters/browser/terra_viewer.d.ts')
  // These two generated trees belong to this graph. Retire removed modules
  // for either platform without a growing list of former entry names. Wasm,
  // licenses and other separately staged assets remain outside these trees.
  const retained = new Set(files)
  function retireModules(relative) {
    const directory = path.join(output, relative)
    if (!fs.existsSync(directory)) return
    for (const name of fs.readdirSync(directory)) {
      const file = path.posix.join(relative, name), destination = path.join(output, file)
      if (fs.lstatSync(destination).isDirectory()) retireModules(file)
      else if (!retained.has(file)) fs.unlinkSync(destination)
    }
  }
  retireModules('sdk/js')
  retireModules('adapters')
  for (const file of files) {
    const destination = path.join(output, file)
    fs.mkdirSync(path.dirname(destination), { recursive: true })
    fs.copyFileSync(path.join(root, file), destination)
  }
  const version = /project\(TerraSdk VERSION ([^ )]+)/.exec(fs.readFileSync(path.join(root, 'CMakeLists.txt'), 'utf8'))[1]
  fs.writeFileSync(path.join(output, 'package.json'), JSON.stringify({
    name: '@terra/sdk', version, main: miniprogramEntries.viewer,
    browser: platform === 'all' ? browserExports.viewer : undefined,
    types: 'sdk/js/api/terra_viewer.d.ts', license: 'SEE LICENSE IN licenses/LICENSE'
  }, null, 2) + '\n')
  if (platform === 'all') fs.writeFileSync(path.join(output, 'terra_worker.js'), workerBundle(root))
  else if (fs.existsSync(path.join(output, 'terra_worker.js'))) fs.unlinkSync(path.join(output, 'terra_worker.js'))
  fs.writeFileSync(path.join(output, 'miniprogram_files.json'), JSON.stringify(
    Array.from(moduleGraph(root, miniprogramEntries).keys()), null, 2) + '\n')
  return files
}

// Give Terser an opportunity to remove unused private helpers. Restrict this
// to plain identifier exports and statically destructured imports. A namespace
// import, public entry point or computed property keeps the complete object.
function webSources(modules, entries) {
  const acorn = require('acorn')
  const publicIds = new Set(Object.values(entries))
  const imports = new Map(), objects = new Map()
  for (const [id, mod] of modules) {
    const program = acorn.parse(mod.source, {ecmaVersion: 2020})
    const known = new Set()
    for (const statement of program.body) {
      if (statement.type !== 'VariableDeclaration') continue
      for (const {id: pattern, init} of statement.declarations) {
        if (pattern.type !== 'ObjectPattern' || init?.type !== 'CallExpression' ||
            init.callee.name !== 'require' || init.arguments.length !== 1 ||
            !pattern.properties.every(p => p.type === 'Property' && !p.computed && p.key.type === 'Identifier')) continue
        const dep = mod.dependencies[init.arguments[0].value]
        if (!dep) continue
        known.add(init.start)
        if (!imports.has(dep)) imports.set(dep, new Set())
        for (const p of pattern.properties) imports.get(dep).add(p.key.name)
      }
    }
    for (const match of mod.source.matchAll(requirePattern))
      if (!known.has(match.index)) publicIds.add(mod.dependencies[match[2]])
    const expr = program.body[program.body.length - 1]?.expression
    if (expr?.type === 'AssignmentExpression' && expr.operator === '=' &&
        mod.source.slice(expr.left.start, expr.left.end) === 'module.exports' &&
        expr.right.type === 'ObjectExpression' && expr.right.properties.every(p => p.shorthand))
      objects.set(id, expr.right)
  }
  return modules.map(([id, {source}]) => {
    const obj = objects.get(id), used = imports.get(id)
    if (!obj || !used || publicIds.has(id)) return source
    const names = obj.properties.map(p => p.key.name).filter(k => used.has(k))
    return source.slice(0, obj.start) + '{' + names.join(',') + '}' + source.slice(obj.end)
  })
}

async function webBundle(root, entries = browserExports, wasmBytes = 0) {
  const terser = require('terser')
  const modules = [...moduleGraph(root, entries)].sort(([a], [b]) => a.localeCompare(b))
  const ids = new Map(modules.map(([id], i) => [id, i]))
  const sources = webSources(modules, entries)
  const projectorIdx = modules.findIndex(([id]) => id === 'sdk/js/terrain/imagery_error.js')
  const wrapped = []
  for (let i = 0; i < modules.length; ++i) {
    const [id, mod] = modules[i]
    const keepBoundary = projectorIdx >= 0 && (i === projectorIdx || i === projectorIdx + 1)
    const src = sources[i].replace(requirePattern, (match, quote, request) =>
      `require(${ids.get(mod.dependencies[request])})`)
    const result = await terser.minify(`globalThis.__m=function(require,module,exports){\n${src}\n};`, {
      compress: {passes: 3, global_defs: {TERRA_DESKTOP_WEB: true, TERRA_WEB_WASM_BYTES: wasmBytes}},
      mangle: {reserved: keepBoundary ? ['require', 'module', 'exports'] : []},
      keep_classnames: /^TerraViewer(?:Error)?$/, ecma: 2020,
      output: {comments: /^!|@preserve|@license|@cc_on/}
    })
    if (result.error) throw result.error
    const head = result.code.match(/^globalThis\.__m=function\(([^)]*)\)\{/)
    if (!head) throw Error('Unexpected module wrapper for ' + id)
    // The entire bundle runs in strict mode. A module factory inherits
    // that directive from the enclosing function.
    const body = result.code.slice(head[0].length).replace(/\}[\s;]*$/, '').replace(/^"use strict";/, '')
    const params = keepBoundary ? 'require, module, exports' : head[1]
    // These private module IDs must be non-integer keys. Object.keys keeps
    // them in graph order alongside the two named projector-proof boundaries.
    wrapped.push(keepBoundary
      ? `${JSON.stringify(id)}: function (${params}) {\n${body}\n}`
      : `m${i}(${params}){${body}}`)
  }
  const ex = Object.entries(entries).map(([name, id]) => `${JSON.stringify(name)}:r(${ids.get(id)})`).join(',')
  return `(function(global){'use strict';const modules={\n${wrapped.join(',\n')}\n};\nconst cache = {};\nconst k=Object.keys(modules);function r(i){const n=typeof i==='number'?k[i]:i;if(!Object.prototype.hasOwnProperty.call(modules,n))throw Error('Unknown Terra module: '+i);if(!cache[n]){const m={exports:{}};cache[n]=m;modules[n](r,m,m.exports)}return cache[n].exports}global.TerraWebSdk={${ex}};})(typeof self!=='undefined'?self:window);\n`
}

module.exports = {requirePattern, browserExports, workerExports, miniprogramEntries, moduleGraph,
  browserBundle, webBundle, webSources, stripGeneratedComments, stripGeneratedIndentation, workerBundle, stageModules}
